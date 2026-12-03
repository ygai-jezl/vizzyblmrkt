#!/usr/bin/env bash
# Deploy Vizzy, the YouGrow root agent, to Agent Runtime (a Vertex AI
# reasoningEngine) in your Google Cloud project, running as its own service
# account. Renders .agent_engine_config.json (generated, not committed), then runs
# `adk deploy agent_engine`. With AGENT_ENGINE_ID set it passes
# --agent_engine_id, so the deploy UPDATES that engine in place (a new revision in
# source mode) instead of creating a new one. (adk 2.2's CLI supports pinning via
# --agent_engine_id: it calls agent_engines.update(name=.../reasoningEngines/<id>).
# Don't switch to the Vertex SDK AdkApp path, which deploys in package_spec/pickle
# mode; the API refuses to update a source-mode engine across deployment modes.)
#
# Settings (environment variables; keep yours in a file and `source` it):
#   PROJECT                required. Your Google Cloud project id.
#   CANVAS_CALLBACK_URL    required. Your app's https origin, e.g. https://app.example.com.
#                          The agent's tools call it back (POST <url>/api/agent/...).
#   AGENT_ENGINE_ID        optional. The engine to update in place (the number at the end
#                          of .../reasoningEngines/<id>; the same as ROOT_AGENT_RESOURCE_ID
#                          in your apphosting.<env>.yaml). Unset: a NEW engine is created
#                          and its id printed, to put in your settings for next time.
#   REGION                 optional, default us-central1. Where the engine runs.
#   DISPLAY_NAME           optional, default yougrow-root.
#   AGENT_SERVICE_ACCOUNT  optional, default root-agent@$PROJECT.iam.gserviceaccount.com.
#                          infra/agent/setup.sh creates it with the roles it needs.
#   ROOT_AGENT_MODEL       optional, default gemini-3.8-flash (keep in step with
#                          DEFAULT_MODEL in model_config.py unless pinning on purpose).
#   VIZZY_STAMP_ENABLED    optional, true or false, default false. true: Vizzy stamps each
#                          model response with its version (hashes, no words), so the app
#                          can count turns by version (VIZZY_TRACE_ENABLED).
#   VIZZY_TELEMETRY_ENABLED
#                          optional, true or false, default false. true: the engine sends
#                          traces to Cloud Trace. Run `bash infra/agent/setup.sh traces <project>`
#                          first. Message text is never captured, but spans carry each chat's
#                          session id, agent names and timings.
#
# Every deploy replaces the engine's whole env with the one list below (ENV_LINES), sent
# both as the config's env_vars and as an env file kept outside this folder. Keep your
# values in your settings file: a value changed by hand in the console is lost.
#
# Usage:
#   PROJECT=my-project CANVAS_CALLBACK_URL=https://app.example.com bash agents/root_agent/deploy.sh --dry-run
#   set -a; . ./agent.env; set +a; bash agents/root_agent/deploy.sh
#   set -a; . ./agent.env; set +a; bash agents/root_agent/deploy.sh --check
#
#   --dry-run   print the engine settings, the config and the exact deploy command, then
#               exit. Nothing is written or deployed.
#   --check     read only: compare the engine AGENT_ENGINE_ID names with these settings
#               (scripts/vizzy-engine-check.ts). Nothing changes.
#
# After a deploy it prints the engine id first, then runs that same check.
# Exit codes: 0 deployed and checked; 1 the deploy failed, or --check found a problem;
# 2 a bad setting, or a refusal; 3 deployed, but the settings check failed (fix what it
# says, then run --check).
#
# It refuses to run while a .env file sits in this folder: adk deploy would upload it
# and read it as the engine's env.
#
# Prereqs (one time):
#   python3.12 -m venv agents/.venv                           # the venv lives OUTSIDE the package
#   agents/.venv/bin/pip install -r agents/requirements-deploy.txt
#   npm ci                                                    # the settings check runs with npx tsx
#   gcloud auth application-default login                     # the deploy uses ADC
#   bash infra/agent/setup.sh all <project>                   # service account + roles
#
# Notes:
#   - The package dir name (root_agent) becomes the ADK app name and MUST be a
#     valid Python identifier (no hyphens).
#   - The query endpoint warms up about 1 to 2 minutes after the deploy completes
#     (a 404 until then). The check reads the engine's settings, not its answers:
#     send one chat turn to see Vizzy answer.
set -euo pipefail

DRY_RUN=0
CHECK_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --dry-run) DRY_RUN=1 ;;
    --check) CHECK_ONLY=1 ;;
    -h|--help) sed -n '2,/^set -euo pipefail$/p' "$0" | sed '$d'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

fail() { echo "$1" >&2; exit 2; }

[ "$DRY_RUN" = "0" ] || [ "$CHECK_ONLY" = "0" ] || fail "Use --dry-run or --check, not both."

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

# adk deploy uploads this whole folder and, with no env file of its own, reads a .env
# here as the engine's env. The settings come only from the list below, so refuse.
if [ "$CHECK_ONLY" = "0" ] && [ -e "$SCRIPT_DIR/.env" ]; then
  fail "Refusing to deploy: there is a .env file in $SCRIPT_DIR. adk deploy would upload it and use it as the engine's settings. Move it out of this folder (this script sends every setting itself), then run this again."
fi

PROJECT="${PROJECT:-}"
REGION="${REGION:-us-central1}"
DISPLAY_NAME="${DISPLAY_NAME:-yougrow-root}"
CANVAS_CALLBACK_URL="${CANVAS_CALLBACK_URL:-}"
AGENT_ENGINE_ID="${AGENT_ENGINE_ID:-}"
ROOT_AGENT_MODEL="${ROOT_AGENT_MODEL:-gemini-3.8-flash}"
VIZZY_STAMP_ENABLED="${VIZZY_STAMP_ENABLED:-false}"
VIZZY_TELEMETRY_ENABLED="${VIZZY_TELEMETRY_ENABLED:-false}"

# Validate every value before it is interpolated into the JSON config below: a
# value with a quote or newline would otherwise inject malformed JSON.
# scripts/lib/vizzyEngineEnv.ts (DEPLOY_PATTERNS) keeps the same patterns, and its test
# reads this file to keep them equal.
[ -n "$PROJECT" ] || fail "Set PROJECT to your Google Cloud project id, e.g. PROJECT=my-project bash $0 --dry-run"
[[ "$PROJECT" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] || fail "Refusing to deploy: invalid Google Cloud project id '$PROJECT'"
[ -n "$CANVAS_CALLBACK_URL" ] || fail "Set CANVAS_CALLBACK_URL to your app's https origin, e.g. CANVAS_CALLBACK_URL=https://app.example.com"
CANVAS_CALLBACK_URL="${CANVAS_CALLBACK_URL%/}"
[[ "$CANVAS_CALLBACK_URL" =~ ^https://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] || fail "CANVAS_CALLBACK_URL must be an https origin with no path (got '$CANVAS_CALLBACK_URL')"
[[ "$REGION" =~ ^[a-z]+-[a-z]+[0-9]+$ ]] || fail "REGION must be a Google Cloud region, e.g. us-central1 (got '$REGION')"
[[ "$DISPLAY_NAME" =~ ^[A-Za-z0-9][A-Za-z0-9_.\ -]{0,62}$ ]] || fail "DISPLAY_NAME may use letters, digits, spaces, dots, dashes and underscores (got '$DISPLAY_NAME')"
[ -z "$AGENT_ENGINE_ID" ] || [[ "$AGENT_ENGINE_ID" =~ ^[0-9]{1,30}$ ]] || fail "AGENT_ENGINE_ID must be the number at the end of .../reasoningEngines/<id> (got '$AGENT_ENGINE_ID')"
[[ "$ROOT_AGENT_MODEL" =~ ^[A-Za-z0-9._-]+$ ]] || fail "ROOT_AGENT_MODEL must be a model id (got '$ROOT_AGENT_MODEL')"
[[ "$VIZZY_STAMP_ENABLED" =~ ^(true|false)$ ]] || fail "VIZZY_STAMP_ENABLED must be true or false (got '$VIZZY_STAMP_ENABLED')"
[[ "$VIZZY_TELEMETRY_ENABLED" =~ ^(true|false)$ ]] || fail "VIZZY_TELEMETRY_ENABLED must be true or false (got '$VIZZY_TELEMETRY_ENABLED')"
SA="${AGENT_SERVICE_ACCOUNT:-root-agent@${PROJECT}.iam.gserviceaccount.com}"
[[ "$SA" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$ ]] || fail "AGENT_SERVICE_ACCOUNT must be a service account email (got '$SA')"

# The settings check runs with the repo's Node tools: refuse before deploying when they
# are missing, rather than deploy and then fail the check.
need_check_tools() {
  if [ ! -x "$REPO_ROOT/node_modules/.bin/tsx" ] || ! (cd "$REPO_ROOT" && npx --no-install tsx --version >/dev/null 2>&1); then
    fail "The settings check needs the repo's Node tools, and npx tsx can't run here: run npm ci first (in $REPO_ROOT), then this again."
  fi
}

# The read-only settings check (scripts/vizzy-engine-check.ts) for engine $1. It reads the
# engine and, with telemetry on, whether the Telemetry API is on, and changes nothing.
run_check() {
  (cd "$REPO_ROOT" && npx --no-install tsx scripts/vizzy-engine-check.ts \
    --project "$PROJECT" --region "$REGION" --engine "$1" \
    --callback "$CANVAS_CALLBACK_URL" --model "$ROOT_AGENT_MODEL" \
    --stamp "$VIZZY_STAMP_ENABLED" --telemetry "$VIZZY_TELEMETRY_ENABLED" \
    --service-account "$SA")
}

# The command that runs the check again on engine $1 with these same settings.
check_again() {
  local sa_part=""
  [ -z "${AGENT_SERVICE_ACCOUNT:-}" ] || sa_part=" AGENT_SERVICE_ACCOUNT=$SA"
  echo "AGENT_ENGINE_ID=$1 PROJECT=$PROJECT REGION=$REGION CANVAS_CALLBACK_URL=$CANVAS_CALLBACK_URL ROOT_AGENT_MODEL=$ROOT_AGENT_MODEL VIZZY_STAMP_ENABLED=$VIZZY_STAMP_ENABLED VIZZY_TELEMETRY_ENABLED=$VIZZY_TELEMETRY_ENABLED${sa_part} bash agents/root_agent/deploy.sh --check"
}

if [ "$CHECK_ONLY" = "1" ]; then
  [ -n "$AGENT_ENGINE_ID" ] || fail "--check needs AGENT_ENGINE_ID, the engine to read (the number at the end of .../reasoningEngines/<id>)."
  need_check_tools
  echo "Checking engine $AGENT_ENGINE_ID (read only): project=$PROJECT region=$REGION stamp=$VIZZY_STAMP_ENABLED telemetry=$VIZZY_TELEMETRY_ENABLED"
  if run_check "$AGENT_ENGINE_ID"; then
    exit 0
  fi
  exit 1
fi

VENV="$SCRIPT_DIR/../.venv"
if [ -x "$VENV/bin/python" ]; then
  ADK=("$VENV/bin/python" "$VENV/bin/adk")   # run adk via the venv python (its own shebang is stale)
elif [ -d "$VENV" ] && [ "$DRY_RUN" = "0" ]; then
  # A venv copied from another path, or whose Python was uninstalled, has no
  # interpreter: say so instead of silently using whatever adk is on PATH.
  echo "agents/.venv has no working Python. Recreate it:" >&2
  echo "  rm -rf agents/.venv && python3.12 -m venv agents/.venv && agents/.venv/bin/pip install -r agents/requirements-deploy.txt" >&2
  exit 1
else
  ADK=(adk)
fi

# The engine's settings: ONE list, sent as the config's env_vars and as the env file
# (--env_file). Agent Runtime REJECTS env vars with an empty value ("Required field is
# not set"), so every value here is non-empty.
#   AGENT_PROJECT_ID: inside Agent Runtime, GOOGLE_CLOUD_PROJECT is the project
#   NUMBER; _project_fix.py swaps in this id before google-auth reads it.
#   ROOT_AGENT_MODEL: the deploy-time model for the ADK agents; wins at runtime.
#   VIZZY_STAMP_ENABLED: turn_stamp.py stamps Vizzy's version only on exactly true.
#   GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY: adk reads it from the env file; true makes
#   the engine export traces (adk adds --otel_to_cloud to the container itself, so this
#   script never passes that flag).
#   The two capture settings are always false: no message text goes into a span or a log.
ENV_LINES="$(cat <<EOF
GOOGLE_GENAI_USE_VERTEXAI=1
GOOGLE_CLOUD_LOCATION=global
ROOT_AGENT_MODEL=${ROOT_AGENT_MODEL}
CANVAS_CALLBACK_URL=${CANVAS_CALLBACK_URL}
AGENT_PROJECT_ID=${PROJECT}
VIZZY_STAMP_ENABLED=${VIZZY_STAMP_ENABLED}
GOOGLE_CLOUD_AGENT_ENGINE_ENABLE_TELEMETRY=${VIZZY_TELEMETRY_ENABLED}
ADK_CAPTURE_MESSAGE_CONTENT_IN_SPANS=false
OTEL_INSTRUMENTATION_GENAI_CAPTURE_MESSAGE_CONTENT=false
EOF
)"

# The same list as the config's env_vars, one "KEY": "VALUE" pair a line.
NL=$'\n'
ENV_JSON=""
while IFS= read -r line; do
  [ -n "$line" ] || continue
  [ -n "${line#*=}" ] || fail "Refusing to deploy: ${line%%=*} has no value."
  [ -z "$ENV_JSON" ] || ENV_JSON="${ENV_JSON},${NL}"
  ENV_JSON="${ENV_JSON}    \"${line%%=*}\": \"${line#*=}\""
done <<EOF
$ENV_LINES
EOF

CONFIG="$(cat <<EOF
{
  "identity_type": "SERVICE_ACCOUNT",
  "service_account": "${SA}",
  "env_vars": {
${ENV_JSON}
  }
}
EOF
)"

# The env file lives in the temp folder, never in this folder (adk would upload it).
TMP_BASE="${TMPDIR:-/tmp}"
ENV_FILE_TEMPLATE="${TMP_BASE%/}/yougrow-vizzy-env.XXXXXX"
case "$ENV_FILE_TEMPLATE" in
  "$SCRIPT_DIR"/*) fail "TMPDIR is inside $SCRIPT_DIR, so the env file would be uploaded. Point TMPDIR somewhere else." ;;
esac
if [ "$DRY_RUN" = "1" ]; then
  ENV_FILE="$ENV_FILE_TEMPLATE"
else
  need_check_tools
  ENV_FILE="$(mktemp "$ENV_FILE_TEMPLATE")"
  # adk prints "Deploy failed: ..." but still exits 0, so the output is kept to check.
  DEPLOY_LOG="$(mktemp)" || { rm -f "$ENV_FILE"; exit 1; }
  trap 'rm -f "$DEPLOY_LOG" "$ENV_FILE"' EXIT
fi

# --agent_engine_id pins the target: set => UPDATE that engine in place; unset
# => the CLI creates a new one. Built as a bash array so the flag is omitted
# entirely (not passed empty) when creating.
PIN_FLAG=()
if [ -n "$AGENT_ENGINE_ID" ]; then
  PIN_FLAG=(--agent_engine_id="$AGENT_ENGINE_ID")
fi
CMD=("${ADK[@]}" deploy agent_engine
  --project="$PROJECT"
  --region="$REGION"
  --display_name="$DISPLAY_NAME"
  --env_file="$ENV_FILE")
# Guard the expansion: macOS bash 3.2 with `set -u` treats an empty array as unbound.
if [ ${#PIN_FLAG[@]} -gt 0 ]; then
  CMD+=("${PIN_FLAG[@]}")
fi
CMD+=("$SCRIPT_DIR")

if [ -n "$AGENT_ENGINE_ID" ]; then
  echo "Deploying root agent (UPDATE id=$AGENT_ENGINE_ID): project=$PROJECT region=$REGION display=$DISPLAY_NAME sa=$SA stamp=$VIZZY_STAMP_ENABLED telemetry=$VIZZY_TELEMETRY_ENABLED"
else
  echo "Deploying root agent (CREATE new engine): project=$PROJECT region=$REGION display=$DISPLAY_NAME sa=$SA stamp=$VIZZY_STAMP_ENABLED telemetry=$VIZZY_TELEMETRY_ENABLED"
fi

if [ "$DRY_RUN" = "1" ]; then
  echo
  echo "Dry run: nothing written or deployed."
  echo "Engine settings (one list: the env file and the config's env_vars):"
  printf '%s\n' "$ENV_LINES" | sed 's/^/  /'
  echo
  echo "$SCRIPT_DIR/.agent_engine_config.json would be:"
  echo "$CONFIG"
  echo "Command (the env file is a new temp file, removed after the deploy):"
  printf '%q ' "${CMD[@]}"
  echo
  echo "After the deploy: the engine id, then the read-only settings check (scripts/vizzy-engine-check.ts)."
  exit 0
fi

printf '%s\n' "$CONFIG" > "$SCRIPT_DIR/.agent_engine_config.json"
printf '%s\n' "$ENV_LINES" > "$ENV_FILE"
echo

"${CMD[@]}" 2>&1 | tee "$DEPLOY_LOG"

echo
if ! grep -q "Deployed to Agent Platform" "$DEPLOY_LOG"; then
  echo "Deploy FAILED (see the output above): the engine was not updated." >&2
  exit 1
fi
# The id comes first, so it is always printed, even when the check after it fails.
CHECK_ID="$AGENT_ENGINE_ID"
if [ -z "$AGENT_ENGINE_ID" ]; then
  NEW_ID="$(grep -oE 'reasoningEngines/[0-9]+' "$DEPLOY_LOG" | tail -n 1 | cut -d/ -f2 || true)"
  if [ -n "$NEW_ID" ]; then
    echo "NEW engine created. Put its id in your settings so the next deploy updates it in place:"
    echo "  AGENT_ENGINE_ID=$NEW_ID              (for this script)"
    echo "  ROOT_AGENT_RESOURCE_ID: \"$NEW_ID\"   (apphosting.<env>.yaml, then roll out the app)"
    CHECK_ID="$NEW_ID"
  else
    echo "NEW engine created. Copy the reasoningEngines/<ID> tail above into AGENT_ENGINE_ID"
    echo "(for this script) and ROOT_AGENT_RESOURCE_ID (apphosting.<env>.yaml)."
  fi
fi
echo "The App Hosting runtime service account needs the reasoningEngineInvoker custom role"
echo "(aiplatform.reasoningEngines.query + .get) to call :streamQuery. infra/agent/setup.sh grants it."
echo

if [ -z "$CHECK_ID" ]; then
  echo "Vizzy was deployed, but its settings check failed (see above): no engine id was found to check." >&2
  echo "Once you have the id: $(check_again "<id>")" >&2
  exit 3
fi
echo "Checking the engine's settings (read only):"
if ! run_check "$CHECK_ID"; then
  echo "Vizzy was deployed, but its settings check failed (see above)." >&2
  echo "Fix what it says, then check again: $(check_again "$CHECK_ID")" >&2
  exit 3
fi
