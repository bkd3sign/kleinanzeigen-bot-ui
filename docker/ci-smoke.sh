#!/usr/bin/env bash
# Runtime smoke test of a built image (start, health, setup + login, bot, bot-sync, uploads, legacy workspace migration, hard kill, shutdown); only `bot version` runs.
# Usage: ci-smoke.sh <image> [host-port]. Helpers: start_container NAME [ENV=value…], auth_token (admin JWT),
# seed_ad_with_jpg TOKEN BYTES (ad plus a JPEG of BYTES bytes; prints "<ad file> <image name>").
set -euo pipefail

IMG="${1:?usage: ci-smoke.sh <image> [host-port]}"
PORT="${2:-13737}"
NAME="kbu-smoke-$$"
BASE="http://127.0.0.1:${PORT}"
BODY_FILE="$(mktemp)"
JPG_FILE="$(mktemp)"
ADMIN_EMAIL="admin@example.invalid"
ADMIN_PASSWORD="SmokeTest123!"
# Size just under MAX_UPLOAD_SIZE (10 MiB): the multipart body (file + boundaries) exceeds the
# 10 MiB that Next buffers for middleware by default, but the file itself is accepted.
UPLOAD_NEAR_LIMIT_BYTES=10485700

WRITER=""
# Kill a process and all its descendants (the writer's curl runs two levels down, inside a command substitution).
kill_tree() {
  local child
  for child in $(pgrep -P "$1" 2>/dev/null || true); do kill_tree "$child"; done
  kill "$1" 2>/dev/null || true
}
# The loop checks the stop file before every request, so no new curl starts once it exists; then the tree is killed and swept.
stop_writer() {
  [ -n "$WRITER" ] || return 0
  touch "$WRITES_FILE.stop"
  for _ in $(seq 1 20); do kill -0 "$WRITER" 2>/dev/null || break; sleep 0.5; done
  kill_tree "$WRITER"
  sleep 0.2
  kill_tree "$WRITER"
  kill -9 "$WRITER" 2>/dev/null || true
  wait "$WRITER" 2>/dev/null || true
  WRITER=""
}
# Further INT/TERM must not interrupt the cleanup (a second Ctrl-C would skip `docker rm`).
cleanup() {
  trap '' INT TERM
  stop_writer
  docker rm -f "$NAME" "kbu-legacy-$$" >/dev/null 2>&1 || true
  rm -f "$BODY_FILE" "$JPG_FILE" "${WRITES_FILE:-}" "${WRITES_FILE:+$WRITES_FILE.stop}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
fail() {
  echo "SMOKE FAIL: $*" >&2
  echo "--- container log (last 40 lines) ---" >&2
  docker logs "$NAME" 2>&1 | tail -40 >&2 || true
  exit 1
}
ok() { echo "SMOKE OK: $*"; }

wait_healthy() {
  local healthy=0
  for _ in $(seq 1 45); do
    if curl -fsS -o /dev/null "$BASE/api/system/ping" 2>/dev/null; then healthy=1; break; fi
    sleep 2
  done
  [ "$healthy" = 1 ] || fail "health: /api/system/ping never answered"
}

start_container() {
  local name="$1"; shift
  local env_args=() kv
  for kv in "$@"; do env_args+=(-e "$kv"); done
  NAME="$name"
  # A leftover container of the same name (earlier check, aborted run) would make `docker run` fail.
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --shm-size=512m -e BOT_AUTO_SYNC=false ${env_args[@]+"${env_args[@]}"} \
    -p "127.0.0.1:${PORT}:3000" "$IMG" >/dev/null
  wait_healthy
}

# A container whose workspace starts like one of the previous release: legacy stats and last-download files, no `.data/`.
start_legacy_container() {
  NAME="$LEGACY_NAME"
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker create --name "$NAME" --shm-size=512m -e BOT_AUTO_SYNC=false -p "127.0.0.1:${PORT}:3000" "$IMG" >/dev/null
  # /workspace does not exist in a created-only container: ship the directory together with the file.
  local stage
  stage="$(mktemp -d)"
  mkdir "$stage/workspace"
  cp "$LEGACY_FIXTURE" "$stage/workspace/.ad-stats.json"
  chmod 755 "$stage/workspace"
  # COPYFILE_DISABLE and --no-xattrs keep macOS metadata out; the daemon rejects com.apple.* xattrs.
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$stage" -cf - workspace | docker cp - "$NAME:/"
  rm -rf "$stage"
  docker start "$NAME" >/dev/null
  wait_healthy
}

auth_token() {
  local login code token
  login="{\"email\":\"${ADMIN_EMAIL}\",\"password\":\"${ADMIN_PASSWORD}\"}"
  code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H 'Content-Type: application/json' -d "$login" "$BASE/api/auth/login")
  [ "$code" = 200 ] || fail "login returned HTTP $code"
  token=$(sed -n 's/.*"token":"\([^"]*\)".*/\1/p' "$BODY_FILE")
  [ -n "$token" ] || fail "login answered without a token"
  printf '%s' "$token"
}

seed_ad_with_jpg() {
  local token="$1" bytes="$2" ad ad_file code
  # One title per call (size included): several seeded ads must not collide on the same file name.
  ad="{\"type\":\"OFFER\",\"title\":\"Smoke upload limit ad ${bytes}\",\"description\":\"Created by ci-smoke.sh to check uploads.\",\"category\":\"130/283/entlaufen\",\"price\":50,\"price_type\":\"FIXED\",\"shipping_type\":\"PICKUP\",\"contact_name\":\"Smoke\",\"contact_zipcode\":\"10115\",\"contact_location\":\"Berlin\"}"
  code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $token" -H 'Content-Type: application/json' -d "$ad" "$BASE/api/ads")
  [ "$code" = 200 ] || fail "ad creation returned HTTP $code: $(head -c 300 "$BODY_FILE")"
  ad_file=$(sed -n 's/.*"file":"\([^"]*\)".*/\1/p' "$BODY_FILE")
  [ -n "$ad_file" ] || fail "ad creation answered without a file"
  # Valid JPEG signature, then random bytes (the route checks magic bytes only).
  { printf '\xff\xd8\xff\xe0'; head -c "$((bytes - 4))" /dev/urandom; } > "$JPG_FILE"
  code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $token" \
    -F "files=@${JPG_FILE};filename=big.jpg;type=image/jpeg" "$BASE/api/images/upload?file=${ad_file//\//%2F}")
  [ "$code" = 200 ] || fail "image upload of ${bytes} bytes returned HTTP $code: $(head -c 300 "$BODY_FILE")"
  grep -q '"uploaded":\["big.jpg"\]' "$BODY_FILE" || fail "image upload did not store big.jpg: $(head -c 300 "$BODY_FILE")"
  echo "$ad_file big.jpg"
}

start_container "$NAME"
ok "health"

setup="{\"username\":\"smoke@example.invalid\",\"password\":\"placeholder-not-used\",\"email\":\"${ADMIN_EMAIL}\",\"web_password\":\"${ADMIN_PASSWORD}\"}"
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H 'Content-Type: application/json' -d "$setup" "$BASE/api/system/setup")
[ "$code" = 200 ] || fail "first setup returned HTTP $code"
TOKEN="$(auth_token)"
ok "first setup + login"

docker exec "$NAME" /workspace/bot/kleinanzeigen-bot version >/dev/null || fail "bundled bot does not run"
docker exec "$NAME" test -s /workspace/bot/.image-bot-sha256 || fail "bot sync marker missing"
ok "bundled bot + sync marker"

# Upload limits: nginx (client_max_body_size) and Next's middleware body buffer must both pass big bodies.
# Unauthenticated bodies of 5 and 12 MB reach the route (401), not nginx's 413 (its default is 1 MB).
for mb in 5 12; do
  head -c "$((mb * 1024 * 1024))" /dev/zero > "$JPG_FILE"
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/octet-stream' \
    --data-binary "@${JPG_FILE}" "$BASE/api/images/upload?file=x")
  [ "$code" = 401 ] || fail "unauthenticated ${mb} MB upload returned HTTP $code (expected 401 from the app, not 413 from nginx)"
done
ok "nginx passes 5 MB and 12 MB bodies (401 from the app)"

# Authenticated, just under the per-file cap: multipart body > 10 MiB must arrive byte-identical, not truncated.
seeded="$(seed_ad_with_jpg "$TOKEN" "$UPLOAD_NEAR_LIMIT_BYTES")"
read -r UP_AD UP_NAME <<<"$seeded"
# seed_ad_with_jpg leaves the uploaded bytes in $JPG_FILE.
want=$(shasum -a 256 "$JPG_FILE" | cut -d' ' -f1)
got=$(docker exec "$NAME" sha256sum "/workspace/$(dirname "$UP_AD")/$UP_NAME" | cut -d' ' -f1)
[ "$want" = "$got" ] || fail "stored upload differs (sent $want, stored $got): middleware truncated the body"
ok "authenticated ${UPLOAD_NEAR_LIMIT_BYTES}-byte upload stored byte-identical"

# Over the per-file cap: only that file lands in `rejected`, the request itself succeeds (HTTP 200, not 413).
OVERSIZE_BYTES=11534336
{ printf '\xff\xd8\xff\xe0'; head -c "$((OVERSIZE_BYTES - 4))" /dev/urandom; } > "$JPG_FILE"
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" \
  -F "files=@${JPG_FILE};filename=huge.jpg;type=image/jpeg" "$BASE/api/images/upload?file=${UP_AD//\//%2F}")
[ "$code" = 200 ] || fail "11 MB upload returned HTTP $code instead of a per-file rejection"
grep -q '"rejected":\[{"name":"huge.jpg"' "$BODY_FILE" || fail "11 MB upload was not listed in rejected: $(head -c 300 "$BODY_FILE")"
if grep -q '"uploaded":\["huge.jpg"' "$BODY_FILE"; then fail "11 MB upload was stored"; fi
ok "11 MB upload lands in rejected (HTTP 200)"

# Thumbnails: sharp/libvips must load in the runner image (Debian, standalone output, pruned deps).
# The seeded upload is random bytes (not decodable), so a real JPEG is written into the ad folder with the
# image's own sharp first; that alone proves the binary loads. w=320 must then answer a smaller JPEG.
thumb_name="thumb-src.jpg"
docker exec -u botuser -w /app -e "OUT=/workspace/$(dirname "$UP_AD")/$thumb_name" "$NAME" node -e \
  "require('sharp')({create:{width:2400,height:1600,channels:3,background:'#336699',noise:{type:'gaussian',mean:128,sigma:60}}}).jpeg({quality:90}).toFile(process.env.OUT).catch(e=>{console.error(e);process.exit(1)})" \
  >/dev/null || fail "sharp does not load in the runner image"
orig_size=$(docker exec "$NAME" stat -c %s "/workspace/$(dirname "$UP_AD")/$thumb_name")
thumb_url="$BASE/api/images/file?file=${UP_AD//\//%2F}&name=${thumb_name}&w=320"
code=$(curl -s -o "$BODY_FILE" -D "$BODY_FILE.h" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$thumb_url")
[ "$code" = 200 ] || { rm -f "$BODY_FILE.h"; fail "thumbnail request returned HTTP $code"; }
grep -qi '^content-type: image/jpeg' "$BODY_FILE.h" || { rm -f "$BODY_FILE.h"; fail "thumbnail is not image/jpeg"; }
rm -f "$BODY_FILE.h"
thumb_size=$(wc -c < "$BODY_FILE" | tr -d ' ')
[ "$thumb_size" -gt 0 ] && [ "$thumb_size" -lt "$orig_size" ] || fail "thumbnail (${thumb_size} bytes) is not smaller than the original (${orig_size} bytes)"
docker exec "$NAME" sh -c 'ls /workspace/.cache/thumbs/*.jpg >/dev/null 2>&1' || fail "thumbnail cache file missing in /workspace/.cache/thumbs"
ok "thumbnail w=320 is image/jpeg and smaller (${thumb_size} < ${orig_size} bytes)"

# PWA kill switch: PWA_DISABLED is read per request, so the same image serves the worker or its self-destroying twin.
sw_main=$(curl -fsS "$BASE/sw.js?build=smoke") || fail "/sw.js not served"
grep -q 'static-' <<<"$sw_main" || fail "/sw.js is not the main worker (no build cache name)"
if grep -q 'unregister' <<<"$sw_main"; then fail "/sw.js contains the kill script although PWA_DISABLED is unset"; fi
curl -fsS "$BASE/api/system/pwa-config" > "$BODY_FILE" || fail "pwa-config not served"
grep -q '"disabled":false' "$BODY_FILE" || fail "pwa-config should report disabled:false"
ok "/sw.js serves the main worker"
start_container "$NAME" PWA_DISABLED=true
sw_kill=$(curl -fsS "$BASE/sw.js?build=smoke") || fail "/sw.js not served with PWA_DISABLED=true"
grep -q 'unregister' <<<"$sw_kill" || fail "/sw.js does not contain the kill script with PWA_DISABLED=true"
curl -fsS "$BASE/api/system/pwa-config" > "$BODY_FILE" || fail "pwa-config not served with PWA_DISABLED=true"
grep -q '"disabled":true' "$BODY_FILE" || fail "pwa-config should report disabled:true"
ok "PWA_DISABLED=true serves the self-destroying worker"

# Storage migration: a workspace of the previous release (legacy files, no `.data/`) must migrate on start, keep its legacy
# files, and survive a hard kill in the middle of writes.
docker rm -f "$NAME" >/dev/null 2>&1 || true
LEGACY_NAME="kbu-legacy-$$"
LEGACY_FIXTURE="$(cd "$(dirname "$0")" && pwd)/../src/lib/store/__tests__/fixtures/legacy/ad-stats.json"
[ -s "$LEGACY_FIXTURE" ] || fail "legacy stats fixture missing: $LEGACY_FIXTURE"
start_legacy_container
journal_ready=0
for _ in $(seq 1 30); do
  if docker exec "$NAME" test -s /workspace/.data/migration.json 2>/dev/null; then journal_ready=1; break; fi
  sleep 1
done
[ "$journal_ready" = 1 ] || fail "migration journal /workspace/.data/migration.json never appeared"
docker exec "$NAME" node -e "const j=require('/workspace/.data/migration.json');const r=j.datasets['ad-stats'];process.exit(r&&r.status==='done'?0:1)" \
  || fail "ad-stats was not migrated from the legacy file: $(docker exec "$NAME" cat /workspace/.data/migration.json | head -c 600)"
want=$(shasum -a 256 "$LEGACY_FIXTURE" | cut -d' ' -f1)
got=$(docker exec "$NAME" sha256sum /workspace/.ad-stats.json | cut -d' ' -f1)
[ "$want" = "$got" ] || fail "the legacy stats file was changed by the migration"
docker exec "$NAME" test -s /workspace/.data/ad-stats/current.json || fail "ad-stats/current.json missing after the migration"
ok "legacy workspace migrates, legacy file untouched"

code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H 'Content-Type: application/json' -d "$setup" "$BASE/api/system/setup")
[ "$code" = 200 ] || fail "setup on the legacy workspace returned HTTP $code"
TOKEN="$(auth_token)"
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/data/ad-stats/current")
[ "$code" = 200 ] || fail "ad-stats/current answered HTTP $code on the migrated workspace"
grep -q '"ads":{"' "$BODY_FILE" || fail "ad-stats/current holds no ads after the migration: $(head -c 300 "$BODY_FILE")"
ok "migrated history is served"

# Hard kill while the app writes settings (what a sync does too): atomic files stay whole, no leftovers, nothing quarantined.
WRITES_FILE="$(mktemp)"
WRITER_TARGET="$NAME"
(
  trap 'exit 0' TERM
  i=0
  # Bounded: at most 4000 writes, and it ends as soon as the container is no longer running.
  while [ "$i" -lt 4000 ]; do
    [ -e "$WRITES_FILE.stop" ] && break
    i=$((i + 1))
    if [ $((i % 10)) = 0 ] && [ "$(docker inspect -f '{{.State.Running}}' "$WRITER_TARGET" 2>/dev/null)" != true ]; then break; fi
    code=$(curl -s --connect-timeout 2 --max-time 5 -o /dev/null -w '%{http_code}' -X PATCH -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
      -d "{\"key\":\"quotaBar.hiddenUntil\",\"value\":$((1800000000000 + i))}" "$BASE/api/settings") || code=000
    [ "$code" = 200 ] && echo . >> "$WRITES_FILE"
  done
) &
WRITER=$!
# Kill only once enough writes are confirmed, so the kill really lands in a stream of writes.
for _ in $(seq 1 60); do
  [ "$(wc -l < "$WRITES_FILE" | tr -d ' ')" -ge 20 ] && break
  sleep 0.5
done
[ "$(wc -l < "$WRITES_FILE" | tr -d ' ')" -ge 20 ] || { stop_writer; fail "fewer than 20 settings writes were confirmed before the kill"; }
docker kill "$NAME" >/dev/null
stop_writer
rm -f "$WRITES_FILE"
docker start "$NAME" >/dev/null
wait_healthy
TOKEN="$(auth_token)"
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/settings")
[ "$code" = 200 ] || fail "settings unreadable after the kill (HTTP $code)"
grep -q '"quotaBar.hiddenUntil":{"value":18' "$BODY_FILE" || fail "the written setting is gone after the kill: $(head -c 300 "$BODY_FILE")"
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/data/ad-stats/current")
[ "$code" = 200 ] || fail "ad-stats/current unreadable after the kill (HTTP $code)"
# Integrity: every JSON file under .data parses and nothing was quarantined. A .tmp younger than 60 s may remain (kept on purpose).
docker exec "$NAME" node -e "
const fs=require('fs'),path=require('path');const bad=[];
(function walk(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=path.join(d,e.name);
if(e.isDirectory())walk(f);else if(e.name.endsWith('.json')){try{JSON.parse(fs.readFileSync(f,'utf8'))}catch{bad.push(f)}}}})('/workspace/.data');
if(bad.length){console.error(bad.join(' '));process.exit(1)}" || fail "a JSON file under /workspace/.data does not parse after the kill"
if docker exec "$NAME" test -d /workspace/.data/broken; then fail "a file was quarantined after the kill: $(docker exec "$NAME" ls /workspace/.data/broken)"; fi
# Age any leftover past the stale threshold, restart: the startup cleanup must remove it and the data must still read.
docker exec "$NAME" sh -c "find /workspace -path '*/.data/*' -name '*.tmp' -exec touch -d '5 minutes ago' {} +"
docker restart -t 15 "$NAME" >/dev/null
wait_healthy
TOKEN="$(auth_token)"
if docker exec "$NAME" sh -c 'find /workspace -path "*/.data/*" -name "*.tmp" | grep -q .'; then fail "a stale .tmp file survived the restart"; fi
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/settings")
[ "$code" = 200 ] || fail "settings unreadable after the restart (HTTP $code)"
grep -q '"quotaBar.hiddenUntil":{"value":18' "$BODY_FILE" || fail "the written setting is gone after the restart: $(head -c 300 "$BODY_FILE")"
code=$(curl -s -o "$BODY_FILE" -w '%{http_code}' -H "Authorization: Bearer $TOKEN" "$BASE/api/data/ad-stats/current")
[ "$code" = 200 ] || fail "ad-stats/current unreadable after the restart (HTTP $code)"
ok "docker kill during writes leaves settings and history whole"
docker rm -f "$NAME" >/dev/null 2>&1 || true
NAME="kbu-smoke-$$"
# The shutdown check below needs a fresh, plain container again.
start_container "$NAME"

t0=$(date +%s)
docker stop -t 15 "$NAME" >/dev/null
elapsed=$(( $(date +%s) - t0 ))
[ "$elapsed" -lt 12 ] || fail "shutdown took ${elapsed}s (services ignored SIGTERM)"
ok "graceful shutdown (${elapsed}s)"
