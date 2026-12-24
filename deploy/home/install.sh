#!/bin/bash
# Installs or updates Qotion with Pocket ID on this Mac, for your own tailnet only. Safe to run again: it keeps the
# secrets, addresses and data it made before. Nothing is opened to the internet, and nothing already served by
# Tailscale is changed. See README.md in this folder.
set -euo pipefail
umask 077
cd "$(dirname "$0")"

ENV_FILE=.env
PID_ENV=pocket-id.env
IMAGE=qotion:home

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
stop() { printf '\n\033[31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }

get() { [ -f "$1" ] && sed -n "s/^$2=//p" "$1" | head -n 1 || true; }
# put FILE KEY VALUE: replaces the line, or adds it. Values hold no newlines.
put() {
  local tmp; tmp=$(mktemp "$1.XXXXXX")
  KEY=$2 VALUE=$3 awk 'BEGIN { k = ENVIRON["KEY"]; v = ENVIRON["VALUE"] }
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next } { print }
    END { if (!done) print k "=" v }' "$1" > "$tmp"
  chmod 600 "$tmp"; mv "$tmp" "$1"
}
secret() { openssl rand -hex 32; }
# Reads JSON on stdin with the Node in our own image, so the Mac needs neither Node nor jq.
json() { docker run --rm -i --network none "$IMAGE" node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const v=(j=>$1)(JSON.parse(s||'{}'));process.stdout.write(v==null?'':String(v))})"; }
wait_for() { local i; for i in $(seq 1 "$2"); do : "$i"; curl -fsS -o /dev/null --max-time 5 "$1" 2>/dev/null && return 0; sleep 2; done; return 1; }
listening() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }

say "Checking this Mac"
command -v docker >/dev/null || stop "docker is not installed. Open OrbStack once, then run this again."
docker info >/dev/null 2>&1 || stop "Docker is not running. Start OrbStack, then run this again."
docker compose version >/dev/null 2>&1 || stop "docker compose is missing. Update OrbStack, then run this again."
TS=$(command -v tailscale || true)
[ -n "$TS" ] || TS=/Applications/Tailscale.app/Contents/MacOS/Tailscale
[ -x "$TS" ] || stop "Tailscale is not installed on this Mac."
"$TS" status >/dev/null 2>&1 || stop "Tailscale is not connected. Turn it on, then run this again."
free_gb=$(( $(df -Pk "$HOME" | awk 'NR == 2 { print $4 }') / 1048576 ))
[ "$free_gb" -ge 10 ] || stop "Only ${free_gb} GB free. Building needs about 10 GB for a while; most of it can be freed afterwards."
echo "Docker and Tailscale are ready, with ${free_gb} GB free."

say "Building Qotion (this takes a few minutes the first time)"
docker build -t "$IMAGE" ../.. || stop "The build failed; the reason is above. Over SSH, a \"keychain\" error means: run this in Terminal on the Mac itself."

say "Finding this Mac's Tailscale address"
status=$("$TS" status --json)
domain=$(printf '%s' "$status" | json '(j.CertDomains||[])[0]')
[ -n "$domain" ] || stop "Turn on MagicDNS and HTTPS Certificates at https://login.tailscale.com/admin/dns, then run this again."
served=$("$TS" serve status --json 2>/dev/null || echo '{}')
taken=" $(printf '%s' "$served" | json "[...Object.keys(j.TCP||{}),...Object.values(j.Foreground||{}).flatMap(f=>Object.keys(f.TCP||{}))].join(' ')") "
# Host ports that any container asks for, running or not: one that is stopped now may want its port back later.
claimed=" $(docker ps -aq | xargs docker inspect --format '{{range .HostConfig.PortBindings}}{{range .}}{{.HostPort}} {{end}}{{end}}' 2>/dev/null | tr '\n' ' ' || true) "
pick_https() { local p; for p in 443 8443 10000 8444 8445; do case "$taken" in *" $p "*) ;; *) echo "$p"; return ;; esac; done; return 1; }
pick_local() { local p; for p in $(seq "$1" $(($1 + 20))); do case "$claimed" in *" $p "*) continue ;; esac; listening "$p" || { echo "$p"; return; }; done; return 1; }
address() { [ "$1" = 443 ] && echo "https://$domain" || echo "https://$domain:$1"; }

[ -f "$ENV_FILE" ] || docker run --rm --network none "$IMAGE" sh -c 'cp -r setup /tmp/s && node /tmp/s/scripts/setup-env.ts --dir /tmp >&2 && cat /tmp/.env' > "$ENV_FILE.new" 2>/dev/null || stop "Could not write $ENV_FILE."
[ ! -f "$ENV_FILE.new" ] || { chmod 600 "$ENV_FILE.new"; mv "$ENV_FILE.new" "$ENV_FILE"; }

if [ -z "$(get $ENV_FILE HOME_HTTPS_PORT)" ]; then
  port=$(pick_https) || stop "No free HTTPS port in tailscale serve."
  put $ENV_FILE APP_URL "$(address "$port")"
  put $ENV_FILE APP_PORT "$(pick_local 3000)"
  files="$HOME/qotion-data/files"; mkdir -p "$files"
  put $ENV_FILE QOTION_FILES_DIR "$files"
  put $ENV_FILE HOME_HTTPS_PORT "$port"
fi
taken="$taken$(get $ENV_FILE HOME_HTTPS_PORT) "
if [ -z "$(get $ENV_FILE POCKET_ID_HTTPS_PORT)" ]; then
  port=$(pick_https) || stop "No free HTTPS port in tailscale serve."
  put $ENV_FILE OIDC_ISSUER "$(address "$port")"
  put $ENV_FILE OIDC_NAME "Pocket ID"
  put $ENV_FILE POCKET_ID_PORT "$(pick_local 1411)"
  put $ENV_FILE POCKET_ID_HTTPS_PORT "$port"
fi
APP_URL=$(get $ENV_FILE APP_URL); ISSUER=$(get $ENV_FILE OIDC_ISSUER)
case "$APP_URL" in "https://$domain"|"https://$domain":*) ;; *) stop "This Mac's Tailscale name is now $domain, but Qotion was set up as $APP_URL. Passkeys belong to a name: change it back in Tailscale." ;; esac

if [ ! -f "$PID_ENV" ]; then
  : > "$PID_ENV"; chmod 600 "$PID_ENV"
  put "$PID_ENV" ENCRYPTION_KEY "$(openssl rand -base64 32)"
  put "$PID_ENV" ANALYTICS_DISABLED true
fi

serve() { "$TS" serve --bg --https="$1" "http://127.0.0.1:$2" >/dev/null || stop "tailscale serve failed; the reason is above."; }

say "Starting the login server at $ISSUER"
if [ -z "$(get $ENV_FILE OIDC_CLIENT_SECRET)" ]; then put "$PID_ENV" STATIC_API_KEY "$(secret)"; fi
docker compose up -d pocket-id
serve "$(get $ENV_FILE POCKET_ID_HTTPS_PORT)" "$(get $ENV_FILE POCKET_ID_PORT)"
local_id="http://127.0.0.1:$(get $ENV_FILE POCKET_ID_PORT)"
wait_for "$local_id/healthz" 45 || stop "Pocket ID did not start. See: docker compose logs pocket-id"

if [ -z "$(get $ENV_FILE OIDC_CLIENT_SECRET)" ]; then
  body="{\"id\":\"qotion\",\"name\":\"Qotion\",\"callbackURLs\":[\"$APP_URL/api/auth/callback/oidc\"],\"pkceEnabled\":true,\"skipConsent\":true,\"launchURL\":\"$APP_URL\"}"
  key="X-API-Key: $(get "$PID_ENV" STATIC_API_KEY)"
  # A run that broke off half-way may have left a client whose secret nobody has: start that one over.
  curl -sS -o /dev/null -X DELETE -H @- "$local_id/api/admin/clients/qotion" <<< "$key" || true
  created=$(curl -fsS -X POST -H @- -H 'Content-Type: application/json' -d "$body" "$local_id/api/admin/clients" <<< "$key") || stop "Pocket ID refused to add Qotion. See: docker compose logs pocket-id"
  client_secret=$(printf '%s' "$created" | json 'j.createdSecret&&j.createdSecret.secret')
  [ -n "$client_secret" ] || stop "Pocket ID gave no client secret."
  put $ENV_FILE OIDC_CLIENT_ID qotion
  put $ENV_FILE OIDC_CLIENT_SECRET "$client_secret"
fi
if [ -n "$(get "$PID_ENV" STATIC_API_KEY)" ]; then
  # The admin key was for this setup only.
  grep -v '^STATIC_API_KEY=' "$PID_ENV" > "$PID_ENV.new"; chmod 600 "$PID_ENV.new"; mv "$PID_ENV.new" "$PID_ENV"
  docker compose up -d --force-recreate pocket-id
  wait_for "$local_id/healthz" 45 || stop "Pocket ID did not come back. See: docker compose logs pocket-id"
fi

say "Starting Qotion at $APP_URL"
docker compose up -d
serve "$(get $ENV_FILE HOME_HTTPS_PORT)" "$(get $ENV_FILE APP_PORT)"
wait_for "http://127.0.0.1:$(get $ENV_FILE APP_PORT)/readyz" 60 || stop "Qotion did not start. See: docker compose logs app"

say "Checking the way in"
# The first request makes Tailscale fetch the certificate, which can take a minute.
wait_for "$ISSUER/healthz" 45 || stop "$ISSUER does not open on this Mac. Is \"Use Tailscale DNS settings\" on? Try the address on another device in your tailnet."
wait_for "$APP_URL/readyz" 45 || stop "$APP_URL does not open on this Mac."
docker compose exec -T app node -e 'fetch(process.env.OIDC_ISSUER + "/.well-known/openid-configuration", { signal: AbortSignal.timeout(15000) }).then((r) => process.exit(r.ok ? 0 : 1), (e) => { console.error(String(e.cause ?? e)); process.exit(1); })' ||
  stop "Both addresses work, but the Qotion container cannot open $ISSUER, so signing in would fail. Nothing is lost: send the line above to whoever helps you with this."

cat <<DONE

Everything is running.

  1. Make your login (do this now: the first person to open it becomes the admin):
       $ISSUER/signup/setup
  2. Mark your email as verified, which Pocket ID skips for the first person only. Change your email to
     temp@example.com and save, then change it back and save (no mail is sent):
       $ISSUER/settings/account
  3. Open Qotion and choose "Continue with Pocket ID":
       $APP_URL

To free the space the build used:  docker builder prune   (it asks first, and clears other projects' build cache too)
DONE
