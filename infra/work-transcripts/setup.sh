#!/usr/bin/env bash
#
# Provision the private buckets that keep coding session transcripts (K's Work slice, decisions
# S10 to S12): one a region, in the same place as that region's Firestore database, so a
# transcript never leaves its brand's region. See src/lib/tenant/workTranscripts.ts.
#
# Each bucket:
#   - <project>-yougrow-work-us in US, -eu in EU, -asia in asia-southeast1, for each region whose
#     database exists ((default), signups-eu, signups-asia);
#   - private: uniform bucket level access and public access prevention;
#   - soft delete off, so Remove and an organisation's erase are final at once;
#   - one lifecycle rule (lifecycle.json): delete each part 180 days after it was written;
#   - the App Hosting runtime service account granted roles/storage.objectUser on it, and no other
#     role. Nothing signs a URL, so no Token Creator role is needed.
#
# Usage:
#   ./setup.sh provision <project>   # create the buckets and their settings (asks first)
#   ./setup.sh verify    <project>   # read each bucket back: read only
#
#   <project> is your Google Cloud project id. Then set WORK_TRANSCRIPT_BUCKET_US, _EU and _ASIA in
#   your apphosting.<env>.yaml to the names it prints, roll out, and turn on
#   WORK_TRANSCRIPTS_ENABLED. npm run selfhost's addon:work-transcripts does all of it.

set -euo pipefail

CMD="${1:-help}"
PROJECT="${2:-}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

case "${CMD}" in
  provision|verify)
    if [ -z "${PROJECT}" ]; then
      echo "Usage: $0 ${CMD} <project>" >&2
      exit 2
    fi
    ;;
esac

RUNTIME_SA="firebase-app-hosting-compute@${PROJECT}.iam.gserviceaccount.com"

# region suffix, Cloud Storage location, the Firestore database it sits beside
REGIONS=(
  "us US (default)"
  "eu EU signups-eu"
  "asia asia-southeast1 signups-asia"
)

has_database() {
  gcloud firestore databases describe --database="$1" --project="${PROJECT}" >/dev/null 2>&1
}

provision() {
  echo "==> This creates transcript buckets in project ${PROJECT}:"
  for r in "${REGIONS[@]}"; do
    set -- ${r}
    if has_database "$3"; then echo "    gs://${PROJECT}-yougrow-work-$1 in $2"; fi
  done
  read -r -p "    Type the project id to go ahead: " confirm
  if [[ "${confirm}" != "${PROJECT}" ]]; then
    echo "    Stopped. Nothing changed."
    exit 1
  fi
  for r in "${REGIONS[@]}"; do
    set -- ${r}
    local suffix="$1" location="$2" database="$3"
    local gsuri="gs://${PROJECT}-yougrow-work-${suffix}"
    if ! has_database "${database}"; then
      echo "==> Skipping ${suffix}: no ${database} database in ${PROJECT}"
      continue
    fi
    echo "==> ${gsuri} in ${location}"
    if gcloud storage buckets describe "${gsuri}" --project="${PROJECT}" >/dev/null 2>&1; then
      echo "    bucket already exists, skipping create"
    else
      gcloud storage buckets create "${gsuri}" \
        --project="${PROJECT}" \
        --location="${location}" \
        --uniform-bucket-level-access \
        --public-access-prevention
    fi
    echo "    soft delete off"
    gcloud storage buckets update "${gsuri}" --project="${PROJECT}" --clear-soft-delete
    echo "    lifecycle: delete at 180 days"
    gcloud storage buckets update "${gsuri}" --project="${PROJECT}" --lifecycle-file="${HERE}/lifecycle.json"
    echo "    granting ${RUNTIME_SA} roles/storage.objectUser"
    gcloud storage buckets add-iam-policy-binding "${gsuri}" \
      --project="${PROJECT}" \
      --member="serviceAccount:${RUNTIME_SA}" \
      --role="roles/storage.objectUser" >/dev/null
  done
  echo "==> Done. Set in apphosting.<env>.yaml:"
  for r in "${REGIONS[@]}"; do
    set -- ${r}
    if has_database "$3"; then echo "    WORK_TRANSCRIPT_BUCKET_$(echo "$1" | tr '[:lower:]' '[:upper:]'): ${PROJECT}-yougrow-work-$1"; fi
  done
}

verify() {
  for r in "${REGIONS[@]}"; do
    set -- ${r}
    local gsuri="gs://${PROJECT}-yougrow-work-$1"
    echo "==> ${gsuri}"
    if ! gcloud storage buckets describe "${gsuri}" --project="${PROJECT}" \
      --format="yaml(name,location,uniform_bucket_level_access,public_access_prevention,soft_delete_policy,lifecycle_config)" 2>/dev/null; then
      echo "    (not there)"
      continue
    fi
    # The runtime account's roles on the bucket (get-iam-policy takes no --filter, so grep the rows).
    gcloud storage buckets get-iam-policy "${gsuri}" --project="${PROJECT}" \
      --flatten="bindings[].members" --format="csv[no-heading](bindings.role,bindings.members)" \
      | grep ",serviceAccount:${RUNTIME_SA}\$" | cut -d, -f1 || true
  done
}

case "${CMD}" in
  provision) provision ;;
  verify) verify ;;
  *)
    sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'
    exit 1
    ;;
esac
