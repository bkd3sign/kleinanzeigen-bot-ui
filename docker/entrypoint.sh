#!/bin/bash
set -euo pipefail
WORKSPACE="${BOT_DIR:-/workspace}"

# Ensure workspace directories exist
mkdir -p "${WORKSPACE}/.temp" "${WORKSPACE}/bot" "${WORKSPACE}/users" 2>/dev/null || true

# Seed the bot binary from the image and keep it in step with later images: the volume bot is replaced only
# while it is still the one this entrypoint copied last (sha256 marker), so an app-updated bot is kept.
# Opt out with BOT_AUTO_SYNC=false.
# >>> bot-sync (behaviour-tested in CI with fake bots)
IMAGE_BOT="${IMAGE_BOT:-/opt/bot-default/kleinanzeigen-bot}"
VOLUME_BOT="${WORKSPACE}/bot/kleinanzeigen-bot"
SYNC_MARKER="${WORKSPACE}/bot/.image-bot-sha256"
REJECTED_MARKER="${WORKSPACE}/bot/.image-bot-rejected-sha256"
IMAGE_BOT_SHA="$(sha256sum "$IMAGE_BOT" | cut -d' ' -f1)"
# The image's bot replaces a working one only if it starts here (AVX-less CPUs die with SIGILL, exit 132);
# a rejected build is remembered until a new image ships another bot. A timeout (124) is no rejection.
sync_bot() {
  local rc=0
  if [ -f "$VOLUME_BOT" ] && [ "$(cat "$REJECTED_MARKER" 2>/dev/null || true)" = "$IMAGE_BOT_SHA" ]; then
    echo "WARNING: the bot shipped with this image stays rejected (it did not start on this machine); keeping the existing bot." >&2
    return 0
  fi
  if ! { cp "$IMAGE_BOT" "${VOLUME_BOT}.new" && chmod +x "${VOLUME_BOT}.new"; }; then
    echo "WARNING: could not copy the image's bot into ${VOLUME_BOT}; keeping the existing one." >&2
    rm -f "${VOLUME_BOT}.new" 2>/dev/null || true
    return 0
  fi
  timeout 60 "${VOLUME_BOT}.new" version >/dev/null 2>&1 || rc=$?
  if [ "$rc" != 0 ] && [ "$rc" != 124 ]; then
    if [ -f "$VOLUME_BOT" ]; then
      echo "WARNING: the bot shipped with this image does not start on this machine (exit ${rc}; 132 = CPU without AVX, see kleinanzeigen-bot#1405; fixed in bot builds from 2026-12-01 on, update via Admin → Bot-Update). Keeping the existing bot." >&2
      rm -f "${VOLUME_BOT}.new"
      echo "$IMAGE_BOT_SHA" > "$REJECTED_MARKER" 2>/dev/null || true
      return 0
    fi
    echo "WARNING: the bot shipped with this image does not start on this machine (exit ${rc}; 132 = CPU without AVX, see kleinanzeigen-bot#1405). Installing it anyway; bot jobs fail until a bot build with the fix (fixed in bot builds from 2026-12-01 on) is installed via Admin → Bot-Update." >&2
  fi
  mv -f "${VOLUME_BOT}.new" "$VOLUME_BOT"
  echo "$IMAGE_BOT_SHA" > "$SYNC_MARKER" 2>/dev/null || true
  rm -f "$REJECTED_MARKER"
}
# The app records the channel it installed last in the settings file (older versions: .temp/bot-channel.json).
bot_channel_recorded() {
  grep -Eq '"bot\.channel"[[:space:]]*:[[:space:]]*"' "${WORKSPACE}/.data/settings.json" 2>/dev/null \
    || [ -f "${WORKSPACE}/.temp/bot-channel.json" ]
}
if [ ! -f "$VOLUME_BOT" ]; then
  sync_bot
elif [ "${BOT_AUTO_SYNC:-true}" != "false" ]; then
  VOLUME_BOT_SHA="$(sha256sum "$VOLUME_BOT" | cut -d' ' -f1)"
  SYNCED_BOT_SHA="$(cat "$SYNC_MARKER" 2>/dev/null || true)"
  if [ "$VOLUME_BOT_SHA" = "$IMAGE_BOT_SHA" ]; then
    echo "$IMAGE_BOT_SHA" > "$SYNC_MARKER" 2>/dev/null || true
  elif [ "$VOLUME_BOT_SHA" = "$SYNCED_BOT_SHA" ] \
       || { [ -z "$SYNCED_BOT_SHA" ] && ! bot_channel_recorded; }; then
    echo "Updating the bot in ${VOLUME_BOT} to the version shipped with this image."
    sync_bot
  else
    echo "Keeping the bot in ${VOLUME_BOT}: it was updated in the app (Admin → Bot-Update)."
  fi
fi
# <<< bot-sync

# Fix ownership so botuser can read/write workspace files.
# Log a warning if chown fails (e.g. user namespace remapping, NAS restrictions).
if ! chown -R botuser:botuser "${WORKSPACE}" 2>/dev/null; then
  echo "WARNING: Could not chown ${WORKSPACE} to botuser." >&2
  echo "  Falling back to chmod 777. To fix, ensure the host directory" >&2
  echo "  is owned by UID $(id -u botuser):GID $(id -g botuser)," >&2
  echo "  or rebuild with --build-arg PUID=\$(id -u) PGID=\$(id -g)." >&2
  chmod -R 777 "${WORKSPACE}" 2>/dev/null || true
fi

# Remove stale browser lock/cache files after crashes while keeping cookies/session (no repeated MFA), for the bot and
# messaging profiles. Keep the list in step with LOCK_FILES + STALE_CACHE_DIRS in src/lib/bot/browser-cleanup.ts.
for PROFILE in browser-profile messaging-profile; do
  find "${WORKSPACE}" -path "*/${PROFILE}/SingletonLock" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/SingletonCookie" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/SingletonSocket" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/DevToolsActivePort" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/CrashpadMetrics-active.pma" -delete 2>/dev/null || true
  # Session-restore files of a hard-killed container push the next Chromium into restore mode (connection refused on
  # the first bot run); they hold no login state, so they are deleted on every boot.
  find "${WORKSPACE}" -path "*/${PROFILE}/Default/Current Session" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/Default/Current Tabs" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/Default/Last Session" -delete 2>/dev/null || true
  find "${WORKSPACE}" -path "*/${PROFILE}/Default/Last Tabs" -delete 2>/dev/null || true
  # Current Chromium keeps the tab list in Default/Sessions/ (the names above are older builds).
  find "${WORKSPACE}" -type d -path "*/${PROFILE}/Default/Sessions" -exec rm -rf {} + 2>/dev/null || true
  find "${WORKSPACE}" -type d -path "*/${PROFILE}/Default/GPUCache" -exec rm -rf {} + 2>/dev/null || true
  find "${WORKSPACE}" -type d -path "*/${PROFILE}/Default/Cache" -exec rm -rf {} + 2>/dev/null || true
  find "${WORKSPACE}" -type d -path "*/${PROFILE}/Default/Code Cache" -exec rm -rf {} + 2>/dev/null || true
  find "${WORKSPACE}" -type d -path "*/${PROFILE}/Default/DawnCache" -exec rm -rf {} + 2>/dev/null || true
done

# websockify token dir (multi-user VNC routing via TokenFile)
mkdir -p "${WORKSPACE}/.temp/vnc-tokens"
# Remove stale token files from any previous run — no live VNC sessions exist yet on a fresh start.
rm -f "${WORKSPACE}"/.temp/vnc-tokens/* 2>/dev/null || true
chown botuser:botuser "${WORKSPACE}/.temp/vnc-tokens" 2>/dev/null || true

# Shared websockify: serves noVNC statics and routes ?token=<ws> to that workspace's Xvnc (spawned on demand).
# Started via python3 -m websockify, bound to loopback only (nginx fronts it).
gosu botuser python3 -m websockify --web=/usr/share/novnc --token-plugin TokenFile --token-source "${WORKSPACE}/.temp/vnc-tokens" 127.0.0.1:6080 &
WEBSOCKIFY_PID=$!

# Next.js app on internal port 3001 (nginx fronts port 3000).
gosu botuser env PORT=3001 HOSTNAME=127.0.0.1 "$@" &
APP_PID=$!

# nginx (same-origin entrypoint). Backgrounded so this script stays PID 1 and can
# forward SIGTERM to every service on shutdown — see term_handler below.
nginx -c /etc/nginx/nginx.conf -g 'daemon off;' &
NGINX_PID=$!

# Graceful shutdown: on SIGTERM forward TERM to the app first so Node tears down its Xvnc/Chromium children
# and leaves no stale SingletonLock/DevToolsActivePort, then stop nginx + websockify.
term_handler() {
  kill -TERM "$APP_PID" 2>/dev/null || true
  wait "$APP_PID" 2>/dev/null || true
  kill -TERM "$NGINX_PID" "$WEBSOCKIFY_PID" 2>/dev/null || true
  exit 0
}
trap term_handler TERM INT

# Keep the container alive until any service exits or a signal arrives, then shut the rest down cleanly.
wait -n "$APP_PID" "$NGINX_PID" "$WEBSOCKIFY_PID" || true
term_handler
