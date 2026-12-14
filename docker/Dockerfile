# Stage 1: Build
# glibc builder (Debian, like the runner): `npm ci` installs the glibc @img/sharp-* binaries, so the
# traced sharp matches the runner's libc (an alpine/musl builder would ship the musl variant).
FROM node:25-bookworm AS builder

WORKDIR /app

# Install dependencies
COPY package.json package-lock.json* ./
RUN npm ci

# Copy source
COPY src/ ./src/
COPY public/ ./public/
COPY next.config.ts tsconfig.json ./

# Build standalone output. BUILD_ID (commit sha from CI) names the service worker's caches.
ARG BUILD_ID=dev
ENV NEXT_TELEMETRY_DISABLED=1 BUILD_ID=${BUILD_ID}
RUN npm run build

# Stage 2: Runner (Debian Trixie for glibc ≥2.38 required by bot binary)
FROM node:25-bookworm AS node-source
FROM debian:trixie-slim AS runner

# Copy Node.js from official image
COPY --from=node-source /usr/local/bin/node /usr/local/bin/node

ARG TARGETARCH

# Debian ships security fixes continuously, but CI serves this layer from the build cache: without a
# changing value the image keeps old packages (e.g. a fixed nginx CVE) and the release scan fails.
# CI passes the UTC date, so the layer is rebuilt once a day; `upgrade` also refreshes the base
# image's own packages. Local builds leave it 'unknown'.
ARG APT_CACHE_BUST=unknown

# Install Chromium, curl, and fonts (upgrade on purpose: base-image security fixes between releases)
# hadolint ignore=DL3005
RUN echo "apt cache bust: ${APT_CACHE_BUST}" \
    && apt-get update && apt-get upgrade -y --no-install-recommends \
    && apt-get install -y --no-install-recommends \
    ca-certificates \
    chromium \
    curl \
    fonts-liberation \
    fonts-noto-color-emoji \
    gosu \
    matchbox-window-manager \
    nginx-light \
    procps \
    python3-websockify \
    tigervnc-standalone-server \
    x11-xserver-utils \
    && rm -rf /var/lib/apt/lists/*

# Fail the build on a Chromium that cannot start headless (Trixie's unpinned chromium once
# shipped a build that crashed with SIGTRAP at startup → "Failed to connect to browser" at runtime).
# Same flags as run_chromium_smoke in install.sh. Cross builds run under QEMU, where Chromium aborts
# ("GPU process isn't usable") regardless of the build: there only the binary is checked.
ARG BUILDPLATFORM
ARG TARGETPLATFORM
RUN chromium --version \
    && if [ -n "$BUILDPLATFORM" ] && [ -n "$TARGETPLATFORM" ] && [ "$TARGETPLATFORM" != "$BUILDPLATFORM" ]; then \
        echo "Chromium headless smoke test skipped (emulated $TARGETPLATFORM build on $BUILDPLATFORM)"; exit 0; fi \
    && out=$(timeout 30 chromium --headless --no-sandbox --disable-dev-shm-usage --disable-gpu \
        --password-store=basic --dump-dom about:blank 2>&1 || true) \
    && case "$out" in *"<html"*) echo "Chromium headless smoke test passed" ;; \
        *) echo "Chromium headless smoke test failed:"; echo "$out"; exit 1 ;; esac

# Vendor noVNC static files (avoids the novnc apt package which drags in a second Node.js)
RUN curl -fSL https://github.com/novnc/noVNC/archive/refs/tags/v1.6.0.tar.gz -o /tmp/novnc.tgz \
    && mkdir -p /usr/share/novnc \
    && tar xzf /tmp/novnc.tgz -C /usr/share/novnc --strip-components=1 \
        --exclude='*/docs' --exclude='*/tests' --exclude='*/snap' \
    && rm /tmp/novnc.tgz

# Download kleinanzeigen-bot binary into a user-writable location
# so the in-app self-update (POST /api/bot/update-bot) can replace it at runtime.
# Intentionally the rolling 'latest' tag: the app is meant to always ship the newest bot (and
# supports in-app bot updates via Admin → Bot-Update). Trade-off: rebuilds are NOT reproducible —
# identical source on different days can embed different bot binaries. Override at build time
# (--build-arg BOT_RELEASE=<dated-tag>) if a deterministic, pinned build is required.
# Resolved via the public GitHub API, which returns the asset URL and the SHA256 digest
# GitHub computed for it (releases ship no .sha256 file); the build fails on a mismatch.
ARG BOT_RELEASE=latest
# Digests of the release's linux assets, passed by CI. The 'latest' URL never changes, so without
# this a cached layer would keep shipping an old bot; a new release changes this value and busts
# the cache. Local builds leave it 'unknown' (no effect on what gets downloaded).
ARG BOT_RELEASE_DIGESTS=unknown
# Per-arch digests of the bundled bot, exposed as image labels so an external
# watcher can compare the published image against the latest upstream release
# without running the container. 'unknown' for local builds or pipelines that
# do not pass them.
ARG BOT_SHA256_AMD64=unknown
ARG BOT_SHA256_ARM64=unknown
# Optional build secret "github_token" (CI passes GITHUB_TOKEN): anonymous API calls share a small
# per-IP limit and fail with 403 on busy runners. Never stored in the image; without it nothing changes.
RUN --mount=type=secret,id=github_token \
    set -- && if [ -s /run/secrets/github_token ]; then set -- -H "Authorization: Bearer $(cat /run/secrets/github_token)"; fi \
    && echo "Bot release digests: ${BOT_RELEASE_DIGESTS}" \
    && mkdir -p /opt/bot-default \
    && ASSET="kleinanzeigen-bot-linux-${TARGETARCH}" \
    && curl -fsSL --retry 3 --retry-delay 5 "$@" -H 'Accept: application/vnd.github+json' -o /tmp/release.json \
       "https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/tags/${BOT_RELEASE}" \
    && URL_SHA=$(node -e 'const a=JSON.parse(require("fs").readFileSync(0,"utf8")).assets?.find((x)=>x.name===process.argv[1]);const m=/^sha256:([0-9a-f]{64})$/.exec(a?.digest??"");if(!m||!a.url.startsWith("https://api.github.com/repos/Second-Hand-Friends/kleinanzeigen-bot/releases/assets/"))process.exit(1);console.log(a.url,m[1])' "$ASSET" < /tmp/release.json) \
    && curl -fSL --retry 3 --retry-delay 5 "$@" -H 'Accept: application/octet-stream' -o /opt/bot-default/kleinanzeigen-bot "${URL_SHA% *}" \
    && echo "${URL_SHA#* }  /opt/bot-default/kleinanzeigen-bot" | sha256sum -c - \
    && rm /tmp/release.json \
    && chmod +x /opt/bot-default/kleinanzeigen-bot \
    && /opt/bot-default/kleinanzeigen-bot version

# Create non-root user with fixed UID/GID (Chromium refuses to run as root).
# Deterministic IDs prevent permission issues when rebuilding the image
# while volume data from a previous build persists.
ARG PUID=1000
ARG PGID=1000
RUN groupadd -g ${PGID} botuser && useradd -u ${PUID} -g botuser -m -s /bin/bash botuser

WORKDIR /app

# Copy standalone build output
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public

# Copy ws package (serverExternalPackages requires it at runtime)
COPY --from=builder /app/node_modules/ws ./node_modules/ws

# sharp (thumbnails) loads its platform binary by a computed name, which the standalone tracer can
# miss: copy the package (with its own semver), its libvips/binary scope and detect-libc explicitly.
COPY --from=builder /app/node_modules/sharp ./node_modules/sharp
COPY --from=builder /app/node_modules/@img ./node_modules/@img
COPY --from=builder /app/node_modules/detect-libc ./node_modules/detect-libc

# Set ownership (/workspace is provided by volume mount at runtime)
RUN chown -R botuser:botuser /app

# Environment
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV BOT_DIR=/workspace
ENV BOT_CMD=/workspace/bot/kleinanzeigen-bot
ENV PORT=3001

EXPOSE 3000

# files are copied at the build-context root (NAS export is flat; CI/compose stage them
# via the "Prepare Docker context" cp step)
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# nginx config: same-origin proxy (port 3000 → app on 3001 + noVNC on /bot-browser/)
COPY nginx.conf /etc/nginx/nginx.conf


# Which upstream bot build this image bundles (see ARG BOT_SHA256_* above).
LABEL bot.sha256.amd64="${BOT_SHA256_AMD64}" \
      bot.sha256.arm64="${BOT_SHA256_ARM64}"

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -f http://localhost:3000/api/system/ping || exit 1

# Starts as root on purpose: entrypoint.sh prepares nginx and the workspace, then runs the app and
# websockify as botuser via gosu.
# nosemgrep: dockerfile.security.missing-user-entrypoint.missing-user-entrypoint
ENTRYPOINT ["/entrypoint.sh"]
# nosemgrep: dockerfile.security.missing-user.missing-user
CMD ["node", "server.js"]
