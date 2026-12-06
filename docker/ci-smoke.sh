#!/usr/bin/env bash
# Runtime smoke test of a built image (start, health, setup + login, bot, bot-sync, uploads, shutdown); only `bot version` runs.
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

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -f "$BODY_FILE" "$JPG_FILE"; }
trap cleanup EXIT
fail() {
  echo "SMOKE FAIL: $*" >&2
  echo "--- container log (last 40 lines) ---" >&2
  docker logs "$NAME" 2>&1 | tail -40 >&2 || true
  exit 1
}
ok() { echo "SMOKE OK: $*"; }

start_container() {
  local name="$1"; shift
  local env_args=() kv
  for kv in "$@"; do env_args+=(-e "$kv"); done
  NAME="$name"
  # A leftover container of the same name (earlier check, aborted run) would make `docker run` fail.
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  docker run -d --name "$NAME" --shm-size=512m -e BOT_AUTO_SYNC=false ${env_args[@]+"${env_args[@]}"} \
    -p "127.0.0.1:${PORT}:3000" "$IMG" >/dev/null
  local healthy=0
  for _ in $(seq 1 45); do
    if curl -fsS -o /dev/null "$BASE/api/system/ping" 2>/dev/null; then healthy=1; break; fi
    sleep 2
  done
  [ "$healthy" = 1 ] || fail "health: /api/system/ping never answered"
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
# The shutdown check below needs a fresh, plain container again.
start_container "$NAME"

t0=$(date +%s)
docker stop -t 15 "$NAME" >/dev/null
elapsed=$(( $(date +%s) - t0 ))
[ "$elapsed" -lt 12 ] || fail "shutdown took ${elapsed}s (services ignored SIGTERM)"
ok "graceful shutdown (${elapsed}s)"
