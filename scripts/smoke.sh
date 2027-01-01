#!/usr/bin/env bash
# Isolated end-to-end smoke test. Run it with `npm run smoke`, which builds the
# app first when there is no build yet (delete .next to force a fresh build) and
# then runs, with a global firebase CLI or else the pinned one through npx
# (scripts/emulators.mjs):
#   firebase emulators:exec --config firebase.integration.json --project demo-yougrow 'bash scripts/smoke.sh'
# Starts a production server on :3099 (SMOKE_PORT moves it) against the emulator,
# seeds the demo brand, signs up (twice, to prove idempotency), loads the hosted
# page, signs in as the demo admin, creates a password account and confirms it
# with the emailed code, runs a connected-product journey through API v2, signs
# out, then tears down.
set -uo pipefail
PORT="${SMOKE_PORT:-3099}"
BASE="http://localhost:$PORT"
export ALLOW_SEED=true
export GOOGLE_CLOUD_PROJECT=demo-yougrow
# The demo brand answers on this port, and the seeded demo admin may sign in.
# newcomer@example.com is a second listed address: the password sign-up below.
export LOCAL_APP_PORT="$PORT"
export ADMIN_ALLOWED_EMAILS=admin@example.com,newcomer@example.com
export ADMIN_ALLOWED_DOMAINS=""
export ADMIN_BOOTSTRAP_TENANT_ID=ten_demo
# The demo brand has no Privacy Policy URL of its own; emails need one in the footer.
export EMAIL_DEFAULT_PRIVACY_URL=https://acme.test/privacy
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=local-demo-password
# Force the log email provider so the smoke never fires real emails and sends are
# deterministic (a real MANDRILL_API_KEY in .env.local would otherwise be used).
export MANDRILL_API_KEY=""
export RESEND_API_KEY=""
# The switches the smoke needs, given the way a deployment gives them: one SWITCHES_ON
# list, which the server turns into "true" values when it starts (src/instrumentation.ts,
# ADR-0047). Connected-product lifecycle (§11) and the API for connected products, and
# email and password sign-in: with no email provider (above) the confirmation code is
# written to the server's log, which this script reads. Ideas, for a sign-up question that takes
# several answers and one that asks for a price.
export SWITCHES_ON="LIFECYCLE_ENABLED NEXT_PUBLIC_LIFECYCLE_ENABLED API_V2_ENABLED PASSWORD_SIGNIN_ENABLED LAUNCH_IDEAS_ENABLED IDEA_OFFER_ENABLED IDEA_SIGNALS_ENABLED"
unset LIFECYCLE_ENABLED NEXT_PUBLIC_LIFECYCLE_ENABLED API_V2_ENABLED PASSWORD_SIGNIN_ENABLED LAUNCH_IDEAS_ENABLED IDEA_OFFER_ENABLED IDEA_SIGNALS_ENABLED
# Test-mode ceiling, and throwaway keys: emulator-only values, never used anywhere
# else. Requests the platform sends to a product are signed with an ephemeral key
# here (no Cloud KMS against the emulator); CONNECT_ISSUER is where its public keys
# are served.
export LIFECYCLE_MODE_CEILING=test
export CONNECT_SECRET_ENC_KEY="smoke-only-connect-key-not-a-real-secret"
export UNSUBSCRIBE_SIGNING_KEY="smoke-only-unsub-key-not-a-real-secret"
export LIFECYCLE_WORKER_SECRET="smoke-only-worker-secret"
export CONNECT_ISSUER="http://localhost:$PORT"
SERVER_LOG=/tmp/next-smoke.log

npx next start -p "$PORT" >"$SERVER_LOG" 2>&1 &
NEXT_PID=$!
trap 'kill $NEXT_PID 2>/dev/null' EXIT

for _ in $(seq 1 40); do
  curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break
  sleep 1
done

fail=0
echo "--- switches: SWITCHES_ON turned into switches when the server started ---"
grep -F "[switches] 7 on from SWITCHES_ON" "$SERVER_LOG" && echo "switches turned on ✓" || { echo "BUG: the server did not turn on the switches SWITCHES_ON lists"; fail=1; }
echo "--- seed ---"
curl -s -X POST "$BASE/api/dev/seed"; echo

echo "--- signup (new, expect 201) ---"
code=$(curl -s -o /tmp/s1.json -w "%{http_code}" -X POST "$BASE/api/waitlist/beta-launch/signup" \
  -H 'content-type: application/json' -d '{"email":"smoke@test.com"}')
echo "HTTP $code"; cat /tmp/s1.json; echo
[ "$code" = "201" ] || fail=1

echo "--- signup (same email again, expect 200 alreadyJoined) ---"
code=$(curl -s -o /tmp/s2.json -w "%{http_code}" -X POST "$BASE/api/waitlist/beta-launch/signup" \
  -H 'content-type: application/json' -d '{"email":"smoke@test.com"}')
echo "HTTP $code"; cat /tmp/s2.json; echo
[ "$code" = "200" ] || fail=1
grep -q '"alreadyJoined":true' /tmp/s2.json || fail=1

echo "--- signup (bad input, expect 400) ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/waitlist/beta-launch/signup" \
  -H 'content-type: application/json' -d '{"email":"not-an-email"}')
echo "HTTP $code"; [ "$code" = "400" ] || fail=1

echo "--- hosted page (expect 200 + waitlist name) ---"
code=$(curl -s -o /tmp/page.html -w "%{http_code}" "$BASE/waitlist/beta-launch")
echo "HTTP $code"; grep -q "Acme Beta" /tmp/page.html && echo "page renders campaign ✓" || fail=1

echo "--- unknown campaign (expect 404) ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/waitlist/nope/signup" \
  -H 'content-type: application/json' -d '{"email":"x@y.com"}')
echo "HTTP $code"; [ "$code" = "404" ] || fail=1

echo "--- embed.js loader (expect 200 + js content-type + loader body) ---"
code=$(curl -s -o /tmp/embed.js -w "%{http_code}" -D /tmp/embedjs.hdr "$BASE/embed.js")
echo "HTTP $code"; [ "$code" = "200" ] || fail=1
grep -qi "content-type: text/javascript" /tmp/embedjs.hdr || { echo "embed.js wrong content-type"; fail=1; }
grep -q "vizzybl:resize" /tmp/embed.js || { echo "embed.js missing loader body"; fail=1; }

echo "--- embed page WIDGET_2 (expect 200 + campaign name) ---"
code=$(curl -s -o /tmp/embed.html -w "%{http_code}" -D /tmp/embed.hdr "$BASE/embed/beta-launch?type=WIDGET_2")
echo "HTTP $code"; [ "$code" = "200" ] || fail=1
grep -q "Acme Beta" /tmp/embed.html && echo "embed renders campaign ✓" || fail=1

echo "--- embed is framable: frame-ancestors * AND no X-Frame-Options ---"
grep -Fqi "frame-ancestors *" /tmp/embed.hdr && echo "frame-ancestors * ✓" || { echo "embed not framable"; fail=1; }
if grep -qi "x-frame-options" /tmp/embed.hdr; then echo "BUG: embed has X-Frame-Options"; fail=1; fi

echo "--- non-embed route still deny-framed (regression on the header split) ---"
curl -s -o /dev/null -D /tmp/host.hdr "$BASE/waitlist/beta-launch"
grep -qi "x-frame-options: deny" /tmp/host.hdr && echo "hosted page deny-framed ✓" || { echo "BUG: global frame headers lost"; fail=1; }

echo "--- embed signup works same-origin (expect 201) ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/waitlist/beta-launch/signup" \
  -H 'content-type: application/json' -d '{"email":"embed-smoke@test.com"}')
echo "HTTP $code"; [ "$code" = "201" ] || fail=1

echo "--- referral: B joins via A's token (expect 201) ---"
REF=$(sed -n 's/.*"referralToken":"\([A-Z0-9]*\)".*/\1/p' /tmp/s1.json | head -1)
echo "referrer token: $REF"
code=$(curl -s -o /tmp/b.json -w "%{http_code}" -X POST "$BASE/api/waitlist/beta-launch/signup" \
  -H 'content-type: application/json' -d "{\"email\":\"referred@test.com\",\"referredBySignupToken\":\"$REF\"}")
echo "HTTP $code"; [ "$code" = "201" ] || fail=1

echo "--- leaderboard (expect referrer with 1 referral, PII masked) ---"
curl -s "$BASE/api/waitlist/beta-launch/leaderboard" -o /tmp/lb.json
cat /tmp/lb.json; echo
grep -q '"amount_referred":1' /tmp/lb.json || fail=1
if grep -q 'smoke@test.com' /tmp/lb.json; then echo "PII LEAK in leaderboard"; fail=1; fi

echo "--- leaderboard cache header (expect s-maxage) ---"
curl -s -D - -o /dev/null "$BASE/api/waitlist/beta-launch/leaderboard" | grep -i "cache-control" || fail=1

echo "--- double opt-in: referrer R joins beta-verify (expect needsVerification) ---"
R=$(curl -s -X POST "$BASE/api/waitlist/beta-verify/signup" -H 'content-type: application/json' -d '{"email":"verify-r@test.com"}')
echo "$R"
RVT=$(echo "$R" | sed -n 's/.*"_devVerificationToken":"\([^"]*\)".*/\1/p')
RREF=$(echo "$R" | sed -n 's/.*"referralToken":"\([A-Z0-9]*\)".*/\1/p')
echo "$R" | grep -q '"needsVerification":true' || fail=1
[ -n "$RVT" ] || { echo "no verification token"; fail=1; }

echo "--- verify R (expect redirect; Location carries verified=1 AND rt=<referralToken>) ---"
code=$(curl -s -o /dev/null -D /tmp/verify.hdr -w "%{http_code}" "$BASE/api/waitlist/beta-verify/verify?token=$RVT")
echo "HTTP $code"; case "$code" in 30[12378]) ;; *) fail=1;; esac
RLOC=$(sed -n 's/^[Ll]ocation: //p' /tmp/verify.hdr | tr -d '\r')
echo "redirect Location: $RLOC"
echo "$RLOC" | grep -q 'verified=1' || { echo "BUG: verify redirect missing verified=1"; fail=1; }
echo "$RLOC" | grep -q "rt=$RREF" || { echo "BUG: verify redirect missing rt=<referralToken>"; fail=1; }

echo "--- post-verification page renders the FULL payoff (share/referral), not a blank join form ---"
curl -s -o /tmp/postverify.html "$BASE/waitlist/beta-verify?verified=1&rt=$RREF"
grep -q "Email confirmed" /tmp/postverify.html || { echo "BUG: post-verify missing confirmation banner"; fail=1; }
grep -q "Refer friends to move up the list." /tmp/postverify.html && echo "post-verify share payoff ✓" || { echo "BUG: post-verify missing share payoff"; fail=1; }
# The button's rendered text: the bare words also sit in the page's message catalogue.
if grep -q ">Join the waitlist<" /tmp/postverify.html; then echo "BUG: post-verify still shows the blank join form"; fail=1; fi

echo "--- post-verification with a bogus rt falls back to the plain confirmed page (no payoff) ---"
curl -s -o /tmp/postverify_bad.html "$BASE/waitlist/beta-verify?verified=1&rt=NOTAREALTOKEN"
grep -q "Email confirmed" /tmp/postverify_bad.html || { echo "BUG: bogus-rt page missing banner"; fail=1; }
grep -q ">Join the waitlist<" /tmp/postverify_bad.html && echo "bogus-rt falls back to join form ✓" || { echo "BUG: bogus rt did not fall back safely"; fail=1; }

echo "--- E joins via R's link (unverified) — R must NOT be credited yet ---"
E=$(curl -s -X POST "$BASE/api/waitlist/beta-verify/signup" -H 'content-type: application/json' -d "{\"email\":\"verify-e@test.com\",\"referredBySignupToken\":\"$RREF\"}")
EVT=$(echo "$E" | sed -n 's/.*"_devVerificationToken":"\([^"]*\)".*/\1/p')
if curl -s "$BASE/api/waitlist/beta-verify/leaderboard" | grep -q '"amount_referred"'; then
  echo "BUG: referrer credited before referee verified"; fail=1
else echo "referrer not credited pre-verification ✓"; fi

echo "--- verify E → referrer R now credited ---"
curl -s -o /dev/null -w "verify HTTP %{http_code}\n" "$BASE/api/waitlist/beta-verify/verify?token=$EVT"
LB=$(curl -s "$BASE/api/waitlist/beta-verify/leaderboard"); echo "$LB"
echo "$LB" | grep -q '"amount_referred":1' || fail=1

echo "--- admin: sign in via Auth emulator → session cookie ---"
AUTH_HOST="${FIREBASE_AUTH_EMULATOR_HOST:-127.0.0.1:9199}"
ID=$(curl -s -X POST "http://$AUTH_HOST/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo" \
  -H 'content-type: application/json' \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\",\"returnSecureToken\":true}" \
  | sed -n 's/.*"idToken":"\([^"]*\)".*/\1/p')
[ -n "$ID" ] && echo "got idToken (len ${#ID})" || { echo "no idToken from auth emulator"; fail=1; }
curl -s -c /tmp/cj.txt -o /tmp/sess.json -w "session HTTP %{http_code}\n" -X POST "$BASE/api/auth/session" \
  -H 'content-type: application/json' -d "{\"idToken\":\"$ID\"}"
grep -q '"ok":true' /tmp/sess.json || fail=1
# The names of the cookies curl holds, never their values.
cookie_names() { awk -F'\t' 'NF==7 {print $6}' /tmp/cj.txt | sort | tr '\n' ' '; }

echo "--- admin: the session has the name only this host can set (ADR-0052) ---"
echo "cookies: $(cookie_names)"
[ "$(cookie_names)" = "__Host-session " ] && echo "name ✓" || { echo "BUG: expected __Host-session and nothing else"; fail=1; }

echo "--- admin: a sign in sent from another site is refused, with no cookie (expect 403) ---"
code=$(curl -s -D /tmp/other_head.txt -o /dev/null -w "%{http_code}" -X POST "$BASE/api/auth/session" \
  -H 'content-type: application/json' -H 'origin: https://elsewhere.example' -d "{\"idToken\":\"$ID\"}")
echo "HTTP $code"; { [ "$code" = "403" ] && ! grep -qi '^set-cookie:' /tmp/other_head.txt; } || { echo "BUG: another site could sign a visitor in"; fail=1; }

echo "--- admin: dashboard loads with session (expect 200 + 'Signups') ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/dash.html -w "%{http_code}" "$BASE/admin/signups")
echo "HTTP $code"; { [ "$code" = "200" ] && grep -q "Signups" /tmp/dash.html; } && echo "dashboard ✓" || fail=1

echo "--- admin: dashboard WITHOUT session redirects to /login (expect 3xx) ---"
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/admin/signups")
echo "HTTP $code (redirect)"; case "$code" in 30[1278]) ;; *) fail=1;; esac

echo "--- admin: action WITHOUT session is 401 ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/admin/signups/action" \
  -H 'content-type: application/json' -d '{"action":"delete","ids":["x"]}')
echo "HTTP $code"; [ "$code" = "401" ] || fail=1

# --- Password sign-up: create, refused until confirmed, code, confirm, in --------
# Against the Auth emulator's REST API, as the browser does it: the password goes
# to Identity Platform only. Our server sees ID tokens and the 6-digit code.
NEW_EMAIL=newcomer@example.com
NEW_PASSWORD="smoke-only-password-not-a-real-one"
NEW_REFRESH=""
# A fresh ID token from the refresh token, as getIdToken(true) gets one in the browser.
refresh_id() {
  curl -s -X POST "http://$AUTH_HOST/securetoken.googleapis.com/v1/token?key=demo" \
    -H 'content-type: application/x-www-form-urlencoded' \
    -d grant_type=refresh_token --data-urlencode "refresh_token=$NEW_REFRESH" -o /tmp/pw_refresh.json
  node -e 'console.log(require("/tmp/pw_refresh.json").id_token || "")' 2>/dev/null
}

echo "--- password sign-up: create the account on the Auth emulator ---"
curl -s -o /tmp/pw_signup.json -X POST "http://$AUTH_HOST/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo" \
  -H 'content-type: application/json' \
  -d "{\"email\":\"$NEW_EMAIL\",\"password\":\"$NEW_PASSWORD\",\"returnSecureToken\":true}"
NEW_ID=$(node -e 'console.log(require("/tmp/pw_signup.json").idToken || "")' 2>/dev/null)
NEW_REFRESH=$(node -e 'console.log(require("/tmp/pw_signup.json").refreshToken || "")' 2>/dev/null)
{ [ -n "$NEW_ID" ] && [ -n "$NEW_REFRESH" ]; } && echo "account created ✓" \
  || { echo "BUG: the emulator didn't create the account"; head -c 300 /tmp/pw_signup.json; echo; fail=1; }

echo "--- password sign-up: the door refuses it until the email is confirmed (expect 403 email_not_verified) ---"
code=$(curl -s -o /tmp/pw_sess1.json -w "%{http_code}" -X POST "$BASE/api/auth/session" \
  -H 'content-type: application/json' -d "{\"idToken\":\"$NEW_ID\"}")
echo "HTTP $code"; cat /tmp/pw_sess1.json; echo
{ [ "$code" = "403" ] && grep -q '"error":"email_not_verified"' /tmp/pw_sess1.json; } || fail=1

echo "--- password sign-up: send the code (expect 200) ---"
code=$(curl -s -o /tmp/pw_send.json -w "%{http_code}" -X POST "$BASE/api/auth/email-code" \
  -H 'content-type: application/json' -H "origin: $BASE" -d "{\"idToken\":\"$NEW_ID\"}")
echo "HTTP $code"; cat /tmp/pw_send.json; echo
{ [ "$code" = "200" ] && grep -q '"ok":true' /tmp/pw_send.json; } || fail=1

echo "--- password sign-up: read the code from the server's log (no email provider) ---"
CODE=""
for _ in $(seq 1 10); do
  CODE=$(sed -n "s/.*\[email:log\] to=$NEW_EMAIL subject=\"\([0-9]\{6\}\) is your YouGrow code\".*/\1/p" "$SERVER_LOG" | tail -1)
  [ -n "$CODE" ] && break
  sleep 1
done
[ -n "$CODE" ] && echo "code found in the server log ✓" \
  || { echo "BUG: no code for $NEW_EMAIL in the server log"; grep -n "email:log" "$SERVER_LOG" | tail -3; fail=1; }

echo "--- password sign-up: a wrong code is refused (expect 400 code_wrong) ---"
WRONG=000000; [ "$CODE" = "$WRONG" ] && WRONG=111111
code=$(curl -s -o /tmp/pw_wrong.json -w "%{http_code}" -X PUT "$BASE/api/auth/email-code" \
  -H 'content-type: application/json' -H "origin: $BASE" -d "{\"idToken\":\"$NEW_ID\",\"code\":\"$WRONG\"}")
echo "HTTP $code"; cat /tmp/pw_wrong.json; echo
{ [ "$code" = "400" ] && grep -q '"error":"code_wrong"' /tmp/pw_wrong.json; } || fail=1

echo "--- password sign-up: the right code confirms the email (expect 200) ---"
code=$(curl -s -o /tmp/pw_check.json -w "%{http_code}" -X PUT "$BASE/api/auth/email-code" \
  -H 'content-type: application/json' -H "origin: $BASE" -d "{\"idToken\":\"$NEW_ID\",\"code\":\"$CODE\"}")
echo "HTTP $code"; cat /tmp/pw_check.json; echo
{ [ "$code" = "200" ] && grep -q '"ok":true' /tmp/pw_check.json; } || fail=1

echo "--- password sign-up: the door, with a refreshed token (expect needsRefresh, then ok) ---"
NEW_ID=$(refresh_id)
[ -n "$NEW_ID" ] || { echo "BUG: the emulator didn't refresh the token"; head -c 300 /tmp/pw_refresh.json; echo; fail=1; }
code=$(curl -s -o /tmp/pw_sess2.json -w "%{http_code}" -X POST "$BASE/api/auth/session" \
  -H 'content-type: application/json' -d "{\"idToken\":\"$NEW_ID\"}")
echo "HTTP $code"; cat /tmp/pw_sess2.json; echo
{ [ "$code" = "200" ] && grep -q '"needsRefresh":true' /tmp/pw_sess2.json; } || fail=1
NEW_ID=$(refresh_id)
code=$(curl -s -c /tmp/pw_cj.txt -o /tmp/pw_sess3.json -w "%{http_code}" -X POST "$BASE/api/auth/session" \
  -H 'content-type: application/json' -d "{\"idToken\":\"$NEW_ID\"}")
echo "HTTP $code"; cat /tmp/pw_sess3.json; echo
{ [ "$code" = "200" ] && grep -q '"ok":true' /tmp/pw_sess3.json; } || fail=1

echo "--- password sign-up: the new admin's session opens the dashboard (expect 200 + 'Signups') ---"
code=$(curl -s -b /tmp/pw_cj.txt -o /tmp/pw_dash.html -w "%{http_code}" "$BASE/admin/signups")
echo "HTTP $code"; { [ "$code" = "200" ] && grep -q "Signups" /tmp/pw_dash.html; } && echo "signed in with a password ✓" || fail=1

echo "--- admin: offboard a signup (expect updated:1) ---"
SID="sig_$(printf 'beta-launch\nreferred@test.com' | shasum -a 256 | cut -c1-40)"
curl -s -b /tmp/cj.txt -o /tmp/act.json -w "action HTTP %{http_code}\n" -X POST "$BASE/api/admin/signups/action" \
  -H 'content-type: application/json' -d "{\"action\":\"offboard\",\"ids\":[\"$SID\"]}"
cat /tmp/act.json; echo
grep -q '"updated":1' /tmp/act.json || fail=1

echo "--- admin: offboarded directory tab shows the offboarded user; active hides it ---"
curl -s -b /tmp/cj.txt -o /tmp/off.html "$BASE/admin/launches/beta-launch/signups?status=offboarded"
grep -q "referred@test.com" /tmp/off.html && echo "offboarded tab ✓" || { echo "BUG: offboarded user missing from directory"; fail=1; }
curl -s -b /tmp/cj.txt -o /tmp/active.html "$BASE/admin/launches/beta-launch/signups"
if grep -q "referred@test.com" /tmp/active.html; then echo "BUG: offboarded user still in active list"; fail=1; else echo "active tab clean ✓"; fi

echo "--- admin: per-launch signups shows a Rank column ---"
grep -q ">Rank<" /tmp/active.html && echo "rank column ✓" || { echo "BUG: no rank column"; fail=1; }

echo "--- admin: move_to_top a verified signup (expect ok + rank 1) ---"
MID="sig_$(printf 'beta-launch\nembed-smoke@test.com' | shasum -a 256 | cut -c1-40)"
curl -s -b /tmp/cj.txt -o /tmp/move.json -w "move HTTP %{http_code}\n" -X POST "$BASE/api/admin/signups/action" \
  -H 'content-type: application/json' -d "{\"action\":\"move_to_top\",\"id\":\"$MID\",\"campaignId\":\"beta-launch\"}"
cat /tmp/move.json; echo
{ grep -q '"ok":true' /tmp/move.json && grep -q '"rank":1' /tmp/move.json; } || { echo "BUG: move_to_top failed"; fail=1; }

echo "--- move is queue-only: public leaderboard (by referrals) is unchanged ---"
curl -s "$BASE/api/waitlist/beta-launch/leaderboard" -o /tmp/lb2.json
grep -q '"amount_referred":1' /tmp/lb2.json && echo "leaderboard unchanged ✓" || { echo "BUG: move leaked into leaderboard"; fail=1; }

# --- Campaign settings (PUT) -------------------------------------------------
# A full, strict CampaignSettings payload (the route rejects partials/unknowns).
cat > /tmp/campaign_put.json <<'JSON'
{
  "waitlistName": "Acme Beta (Updated)",
  "waitlistUrlLocation": null,
  "spotsToMoveUponReferral": 15,
  "usesFirstnameLastname": false,
  "usesLeaderboard": true,
  "usesSignupVerification": false,
  "hideCounts": false,
  "removeWidgetHeaders": false,
  "requiredContactDetail": "EMAIL",
  "questions": [
    { "question_value": "What will you use Acme for?", "optional": true, "answer_value": null },
    { "question_value": "Which treats would you buy?", "optional": true, "answer_value": ["Biscuits", "Chews", "Bones"], "ask": "several" },
    { "question_value": "What would you pay for a box?", "optional": true, "answer_value": null, "ask": "price", "currency": "GBP", "amounts": [800, 1250] }
  ],
  "twitterMessage": "I just joined the Acme waitlist!",
  "sendEmailCongratulationsOnReferral": true,
  "leaderboardLength": 5,
  "offboardingEmail": { "enabled": true, "subject": "Off the {{waitlist_name}} list 🎉", "body": "Hi {{first_name}}, you are off the waitlist!" },
  "configurationStyleJson": { "widgetButtonColor": "#111827", "socialLinks": { "twitter": "https://x.com/example" } }
}
JSON

echo "--- admin: campaign PUT WITHOUT session is 401 ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X PUT "$BASE/api/admin/campaigns/beta-launch" \
  -H 'content-type: application/json' -d @/tmp/campaign_put.json)
echo "HTTP $code"; [ "$code" = "401" ] || fail=1

echo "--- admin: campaign PUT invalid body (expect 400) ---"
code=$(curl -s -b /tmp/cj.txt -o /dev/null -w "%{http_code}" -X PUT "$BASE/api/admin/campaigns/beta-launch" \
  -H 'content-type: application/json' -d '{"nope":1}')
echo "HTTP $code"; [ "$code" = "400" ] || fail=1

echo "--- admin: campaign PUT unknown campaign (expect 404) ---"
code=$(curl -s -b /tmp/cj.txt -o /dev/null -w "%{http_code}" -X PUT "$BASE/api/admin/campaigns/does-not-exist" \
  -H 'content-type: application/json' -d @/tmp/campaign_put.json)
echo "HTTP $code"; [ "$code" = "404" ] || fail=1

echo "--- admin: campaign PUT valid (expect ok:true) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/put.json -w "%{http_code}" -X PUT "$BASE/api/admin/campaigns/beta-launch" \
  -H 'content-type: application/json' -d @/tmp/campaign_put.json)
echo "HTTP $code"; cat /tmp/put.json; echo
{ [ "$code" = "200" ] && grep -q '"ok":true' /tmp/put.json; } || fail=1

echo "--- campaign update persisted: admin settings page shows new name ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/settings.html -w "%{http_code}" "$BASE/admin/settings/beta-launch")
echo "HTTP $code"; { [ "$code" = "200" ] && grep -q "Acme Beta (Updated)" /tmp/settings.html; } && echo "persisted ✓" || fail=1

echo "--- sign up with several answers and a price (expect both ticks kept, and the price as an amount) ---"
curl -s -o /tmp/asked.json -w "signup HTTP %{http_code}\n" -X POST "$BASE/api/waitlist/beta-launch/signup" -H 'content-type: application/json' \
  -d '{"email":"asked-smoke@test.com","answers":[{"question_value":"Which treats would you buy?","answer_value":"Biscuits"},{"question_value":"Which treats would you buy?","answer_value":"Bones"},{"question_value":"What would you pay for a box?","answer_value":"£12.50"}]}'
QID="sig_$(printf 'beta-launch\nasked-smoke@test.com' | shasum -a 256 | cut -c1-40)"
curl -s -H "Authorization: Bearer owner" -o /tmp/asked_doc.json \
  "http://${FIRESTORE_EMULATOR_HOST}/v1/projects/${GOOGLE_CLOUD_PROJECT}/databases/(default)/documents/signups/${QID}"
node -e '
  const rows = (require("/tmp/asked_doc.json").fields?.answers?.arrayValue?.values ?? []).map((v) => v.mapValue.fields);
  const of = (q) => rows.filter((r) => r.question_value.stringValue === q);
  const ticks = of("Which treats would you buy?").map((r) => r.answer_value.stringValue).join();
  const price = of("What would you pay for a box?")[0];
  console.log("ticks=" + ticks + " price=" + price?.amount?.integerValue + " " + price?.currency?.stringValue);
  if (ticks !== "Biscuits,Bones" || price?.amount?.integerValue !== "1250" || price?.currency?.stringValue !== "GBP" || !rows.every((r) => r.question_id?.stringValue)) process.exit(1);
  console.log("answers kept ✓");
' || { echo "BUG: the answers were not kept as asked"; head -c 600 /tmp/asked_doc.json; echo; fail=1; }

echo "--- a price that is not one of those offered is refused (expect 400) ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/waitlist/beta-launch/signup" -H 'content-type: application/json' \
  -d '{"email":"asked-smoke2@test.com","answers":[{"question_value":"What would you pay for a box?","answer_value":"£1"}]}')
echo "HTTP $code"; [ "$code" = "400" ] || fail=1

echo "--- admin: settings list renders (expect 'Campaign settings') ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/settings_list.html -w "%{http_code}" "$BASE/admin/settings")
echo "HTTP $code"; { [ "$code" = "200" ] && grep -q "Campaign settings" /tmp/settings_list.html; } && echo "list ✓" || fail=1

# --- Offboarding lifecycle email (offboardingEmail was enabled by the PUT above) ---
echo "--- offboarding email: sign up a fresh user, offboard, drain the worker ---"
curl -s -o /dev/null -w "signup HTTP %{http_code}\n" -X POST "$BASE/api/waitlist/beta-launch/signup" \
  -H 'content-type: application/json' -d '{"email":"offb-smoke@test.com","firstName":"Off"}'
OID="sig_$(printf 'beta-launch\noffb-smoke@test.com' | shasum -a 256 | cut -c1-40)"
curl -s -b /tmp/cj.txt -o /tmp/offact.json -w "offboard HTTP %{http_code}\n" -X POST "$BASE/api/admin/signups/action" \
  -H 'content-type: application/json' -d "{\"action\":\"offboard\",\"ids\":[\"$OID\"]}"
grep -q '"updated":1' /tmp/offact.json || fail=1

curl -s -b /tmp/cj.txt -o /tmp/proc.json -w "worker HTTP %{http_code}\n" -X POST "$BASE/api/admin/email/jobs/process"
cat /tmp/proc.json; echo
grep -q '"ok":true' /tmp/proc.json || fail=1

# Offboarded user RETAINED in the CRM, flagged offboarded (B2) — via the CRM API.
echo "--- offboard retains the CRM contact, flagged offboarded ---"
CID="ct_$(printf 'ten_demo\noffb-smoke@test.com' | shasum -a 256 | cut -c1-40)"
curl -s -b /tmp/cj.txt -o /tmp/contact.json "$BASE/api/admin/crm/contacts/$CID"
grep -q '"status":"offboarded"' /tmp/contact.json && echo "contact retained + offboarded ✓" \
  || { echo "BUG: CRM contact not retained/offboarded"; head -c 400 /tmp/contact.json; echo; fail=1; }

# Lifecycle job processed + sent — read it from the emulator (us → (default) db).
# emailSentAt is only written after a successful send, so its presence proves it.
echo "--- offboarding email: lifecycle job processed + sent ---"
FS="http://${FIRESTORE_EMULATOR_HOST}/v1/projects/${GOOGLE_CLOUD_PROJECT}/databases/(default)/documents"
curl -s -H "Authorization: Bearer owner" "$FS/email_jobs/offboard:${OID}" -o /tmp/job.json
node -e '
  let j; try { j = require("/tmp/job.json"); } catch (e) { console.error("no job doc"); process.exit(1); }
  const f = j.fields || {};
  const status = (f.status || {}).stringValue;
  const sent = (f.emailSentAt || {}).stringValue;
  console.log("lifecycle status=" + status + " emailSentAt=" + sent);
  if (status !== "done" || !sent) process.exit(1);
  console.log("offboarding email sent ✓");
' || { echo "BUG: offboarding lifecycle job not sent"; head -c 400 /tmp/job.json; echo; fail=1; }


# --- Connected-product lifecycle: connect → events → context → send (§11) ------
echo "--- lifecycle: create a Sandbox connection (expect 201 + secret shown once) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/conn.json -w "%{http_code}" -X POST "$BASE/api/admin/connections" \
  -H 'content-type: application/json' -d '{"name":"Smoke Sandbox","kind":"sandbox"}')
echo "HTTP $code"; [ "$code" = "201" ] || { head -c 300 /tmp/conn.json; echo; fail=1; }
CONN_ID=$(node -e 'console.log(require("/tmp/conn.json").connection.id)' 2>/dev/null)
KEY_ID=$(node -e 'console.log(require("/tmp/conn.json").connection.keyId)' 2>/dev/null)
SECRET=$(node -e 'console.log(require("/tmp/conn.json").secret)' 2>/dev/null); export SECRET
SBX_USER=$(node -e 'console.log(require("/tmp/conn.json").connection.sandbox.users[0].userId)' 2>/dev/null)
[ -n "$CONN_ID" ] && [ -n "$SECRET" ] && echo "connection $CONN_ID, test user $SBX_USER ✓" || fail=1

echo "--- lifecycle: the secret is never returned again ---"
curl -s -b /tmp/cj.txt -o /tmp/conn_get.json "$BASE/api/admin/connections/$CONN_ID"
if grep -q '"secret"' /tmp/conn_get.json; then echo "BUG: secret re-exposed"; fail=1; else echo "secret shown once ✓"; fi

# API v2: the product authenticates with HTTP Basic (key id : secret) and sends
# each user's state with PATCH and milestones as events.
V2_AUTH="Authorization: Basic $(printf '%s:%s' "$KEY_ID" "$SECRET" | base64 | tr -d '\n')"

echo "--- lifecycle: API v2 without credentials is refused (expect 401) ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/v2/users/$SBX_USER/events" \
  -H 'content-type: application/json' -d '{"event":"report.exported"}')
echo "HTTP $code"; [ "$code" = "401" ] || fail=1

echo "--- lifecycle: the product sends the sign-up as state (expect 200 applied) ---"
NOW=$(node -e 'console.log(new Date().toISOString())')
code=$(curl -s -o /tmp/patch_user.json -w "%{http_code}" -X PATCH "$BASE/api/v2/users/$SBX_USER" \
  -H 'content-type: application/json' -H "$V2_AUTH" \
  -d "{\"email\":\"$ADMIN_EMAIL\",\"firstName\":\"Smoke\",\"timezone\":\"Europe/London\",\"consent\":\"consent\",\"signedUpAt\":\"$NOW\"}")
echo "HTTP $code"; head -c 300 /tmp/patch_user.json; echo
{ [ "$code" = "200" ] && grep -q '"applied":true' /tmp/patch_user.json; } || fail=1

echo "--- lifecycle: an event with an idempotency key is recorded once ---"
code=$(curl -s -o /tmp/ev1.json -w "%{http_code}" -X POST "$BASE/api/v2/users/$SBX_USER/events" \
  -H 'content-type: application/json' -H "$V2_AUTH" -d '{"event":"report.exported","idempotencyKey":"smoke-ev-1"}')
echo "HTTP $code"; cat /tmp/ev1.json; echo
{ [ "$code" = "200" ] && grep -q '"recorded":true' /tmp/ev1.json; } || fail=1
curl -s -o /tmp/ev2.json -X POST "$BASE/api/v2/users/$SBX_USER/events" \
  -H 'content-type: application/json' -H "$V2_AUTH" -d '{"event":"report.exported","idempotencyKey":"smoke-ev-1"}'
grep -q '"duplicate":true' /tmp/ev2.json && echo "idempotent ✓" || { echo "BUG: replay not deduplicated"; cat /tmp/ev2.json; fail=1; }

echo "--- lifecycle: context pull — the platform signs, the sandbox verifies (expect ok) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/ctx.json -w "%{http_code}" -X POST "$BASE/api/admin/connections/$CONN_ID/test-context" \
  -H 'content-type: application/json' -d "{\"userId\":\"$SBX_USER\"}")
echo "HTTP $code"; head -c 200 /tmp/ctx.json; echo
{ [ "$code" = "200" ] && grep -q '"steps"' /tmp/ctx.json; } || { echo "BUG: context pull failed"; fail=1; }

echo "--- lifecycle: the platform's public keys are published ---"
curl -s -o /tmp/jwks.json -w "jwks HTTP %{http_code}\n" "$BASE/.well-known/jwks.json"
node -e '
  const j = require("/tmp/jwks.json");
  if (!Array.isArray(j.keys) || !j.keys.length) { console.error("no keys published"); process.exit(1); }
  const k = j.keys[0];
  if (k.kty !== "EC" || k.crv !== "P-256" || k.alg !== "ES256" || !k.kid || k.d) process.exit(1);
  console.log("jwks publishes " + j.keys.length + " public key(s) ✓");
' || { echo "BUG: jwks wrong"; head -c 300 /tmp/jwks.json; echo; fail=1; }

echo "--- lifecycle: create a journey from the onboarding template (expect 201) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/journey.json -w "%{http_code}" -X POST "$BASE/api/admin/lifecycle/journeys" \
  -H 'content-type: application/json' -d "{\"name\":\"Smoke onboarding\",\"connectionId\":\"$CONN_ID\"}")
echo "HTTP $code"; [ "$code" = "201" ] || { head -c 300 /tmp/journey.json; echo; fail=1; }
JID=$(node -e 'const j=require("/tmp/journey.json"); console.log((j.journey||j).id)' 2>/dev/null)
[ -n "$JID" ] && echo "journey $JID ✓" || fail=1

echo "--- lifecycle: test mode only, then publish (expect a version) ---"
curl -s -b /tmp/cj.txt -o /tmp/patch.json -w "patch HTTP %{http_code}\n" -X PATCH "$BASE/api/admin/lifecycle/journeys/$JID" \
  -H 'content-type: application/json' -d '{"deliveryMode":"test"}'
code=$(curl -s -b /tmp/cj.txt -o /tmp/publish.json -w "%{http_code}" -X POST "$BASE/api/admin/lifecycle/journeys/$JID/publish")
echo "HTTP $code"; head -c 200 /tmp/publish.json; echo
{ [ "$code" = "200" ] && grep -q '"version"' /tmp/publish.json; } || { echo "BUG: publish failed"; fail=1; }

echo "--- lifecycle: enrol the test user by hand (expect 201) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/enrol.json -w "%{http_code}" -X POST "$BASE/api/admin/lifecycle/journeys/$JID/enrolments" \
  -H 'content-type: application/json' -d "{\"userId\":\"$SBX_USER\"}")
echo "HTTP $code"; cat /tmp/enrol.json; echo
[ "$code" = "201" ] || fail=1
ENR_ID=$(node -e 'console.log(require("/tmp/enrol.json").enrolmentId || "")' 2>/dev/null)

echo "--- lifecycle: the tick without the worker secret is refused ---"
code=$(curl -s -o /dev/null -w "%{http_code}" -X POST "$BASE/api/admin/lifecycle/tick" -H 'x-worker-secret: wrong')
echo "HTTP $code"; case "$code" in 401|403|404) ;; *) echo "BUG: tick accepted a bad secret"; fail=1;; esac

echo "--- lifecycle: run the enrolment's next step now (the welcome email) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/runnow.json -w "%{http_code}" -X POST "$BASE/api/admin/lifecycle/enrolments/$ENR_ID/run-now")
echo "HTTP $code"; cat /tmp/runnow.json; echo
[ "$code" = "200" ] || fail=1

echo "--- lifecycle: the scheduler tick runs with the worker secret ---"
code=$(curl -s -o /tmp/tick.json -w "%{http_code}" -X POST "$BASE/api/admin/lifecycle/tick" \
  -H "x-worker-secret: $LIFECYCLE_WORKER_SECRET")
echo "HTTP $code"; cat /tmp/tick.json; echo
{ [ "$code" = "200" ] && grep -q '"ok":true' /tmp/tick.json; } || fail=1

echo "--- lifecycle: the enrolment advanced and a send was logged ---"
curl -s -b /tmp/cj.txt -o /tmp/enrolments.json "$BASE/api/admin/lifecycle/journeys/$JID/enrolments"
node -e '
  const e = (require("/tmp/enrolments.json").enrolments || [])[0];
  if (!e) { console.error("no enrolment"); process.exit(1); }
  console.log("enrolment status=" + e.status + " sentItems=" + JSON.stringify(e.sentItems || []) + " cursor=" + e.cursor);
  if (!(e.sentItems || []).length) { console.error("nothing sent"); process.exit(1); }
  console.log("lifecycle send recorded ✓");
' || { echo "BUG: enrolment did not advance / nothing sent"; head -c 600 /tmp/enrolments.json; echo; fail=1; }

echo "--- lifecycle: a signed webhook reaches the sandbox receiver (platform → product) ---"
code=$(curl -s -b /tmp/cj.txt -o /tmp/testwh.json -w "%{http_code}" -X POST "$BASE/api/admin/connections/$CONN_ID/test-webhook")
echo "HTTP $code"; head -c 200 /tmp/testwh.json; echo
[ "$code" = "200" ] || fail=1
curl -s -b /tmp/cj.txt -o /tmp/conn_after.json "$BASE/api/admin/connections/$CONN_ID"
node -e '
  const c = require("/tmp/conn_after.json").connection;
  const inbox = (c.sandbox && c.sandbox.webhookInbox) || [];
  console.log("webhook inbox: " + inbox.length + (inbox[0] ? " (" + inbox[0].type + ")" : ""));
  if (!inbox.length) process.exit(1);
  console.log("signed webhook verified by the sandbox ✓");
' || { echo "BUG: the sandbox did not accept the signed webhook"; fail=1; }

# Last, since everything above needs the session. curl ignores a clear a browser would ignore too
# (a __Host- cookie cleared without Secure), so this fails if signing out leaves anyone signed in.
echo "--- admin: signing out clears the cookie, and the dashboard asks for a sign in ---"
code=$(curl -s -b /tmp/cj.txt -c /tmp/cj.txt -o /tmp/signout.json -w "%{http_code}" -X DELETE "$BASE/api/auth/session")
echo "sign out HTTP $code"; { [ "$code" = "200" ] && grep -q '"ok":true' /tmp/signout.json; } || fail=1
[ -z "$(cookie_names)" ] && echo "cookies cleared ✓" || { echo "BUG: still held after signing out: $(cookie_names)"; fail=1; }
code=$(curl -s -b /tmp/cj.txt -o /dev/null -w "%{http_code}" "$BASE/admin/signups")
echo "dashboard HTTP $code (redirect)"; case "$code" in 30[1278]) ;; *) echo "BUG: still signed in after signing out"; fail=1;; esac

echo "==== SMOKE $([ $fail -eq 0 ] && echo PASS || echo FAIL) ===="
exit $fail
