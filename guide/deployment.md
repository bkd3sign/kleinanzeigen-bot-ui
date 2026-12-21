# Deployment

[← README](../README.md)

- [Option A — Docker, pre-built image (easiest)](#option-a--docker-pre-built-image-easiest)
- [Option B — Docker, build from source](#option-b--docker-build-from-source)
- [Option C — Linux / LXC without Docker](#option-c--linux--lxc-without-docker)
- [Setup (all options)](#setup-all-options)
- [Updates](#updates)
- [Security](#security)

---

## Option A — Docker, pre-built image (easiest)

No clone required. Download only the `docker-compose.yml` and start:

```bash
mkdir kleinanzeigen-bot-ui && cd kleinanzeigen-bot-ui
curl -fsSL https://raw.githubusercontent.com/bkd3sign/kleinanzeigen-bot-ui/main/docker/docker-compose.yml -o docker-compose.yml
docker compose up -d
```

Docker pulls the pre-built image from [GitHub Container Registry](https://github.com/bkd3sign/kleinanzeigen-bot-ui/pkgs/container/kleinanzeigen-bot-ui) automatically. No build step needed.

The image is multi-arch (`linux/amd64` + `linux/arm64`) — Docker pulls the variant matching your host automatically, so the same `docker-compose.yml` works on x86 servers, Apple Silicon, and 64-bit ARM devices (Raspberry Pi 4/5, ARM NAS) alike.

Local/LAN mode (HTTP) is the default — no configuration needed. Only set `COOKIE_SECURE=true` in the compose file if you're running behind an HTTPS reverse proxy (nginx, Caddy, Traefik); with such a proxy in front, also set `TRUSTED_PROXY_HOPS=2` so rate limits see the real client IP.

**Installed app (optional, in the compose `environment:`):**

| Variable | Default | Effect |
|----------|---------|--------|
| `PUSH_DISABLED` | *(unset)* | `true` (or `1`) switches notifications off for every user — the „Benachrichtigungen“ section under „Profil“ disappears, and Kleinanzeigen Bot UI stops the background checks that exist only for notifications (new messages, expiring ads, lost messaging connection, GUI updates): they send nothing and ask neither Kleinanzeigen nor GitHub |
| `PUSH_VAPID_SUBJECT` | this project's GitHub URL | Contact (`mailto:you@example.com` or an `https://` address) that the push service of the browser vendor (Apple, Google, Microsoft, Mozilla) receives with each notification |
| `PWA_DISABLED` | *(unset)* | `true` or `1` (any case) turns the app features off again (offline start, update hint, share target, notifications); devices remove their local copy and their notification subscription the next time they open the app, the GUI keeps working in the browser |

With the install script (Option C) none of these is set. Add them as a systemd drop-in — `sudo systemctl edit kleinanzeigen-bot-ui`, then under `[Service]` one `Environment=PWA_DISABLED=true` line per variable and `sudo systemctl restart kleinanzeigen-bot-ui`. A hand-edited unit file would be overwritten by `install.sh --update`, a drop-in is kept.

---

## Option B — Docker, build from source

Clone the repo, build the image locally, and deploy to your server:

```bash
# On your local machine
./docker/build.sh
rsync -av docker/export/ user@server:/path/to/kleinanzeigen-bot-ui/

# On the server
docker compose up -d --build
```

Use this if you want to customize the Dockerfile or pin a specific bot version:

```bash
docker compose up -d --build --build-arg BOT_RELEASE=2025-05-15
```

**Container resources:**

| Resource | Value |
|----------|-------|
| Memory limit | 2 GB |
| Shared memory | 512 MB (required for Chromium) |
| tmpfs | 1 GB (`/tmp` scratch space) |
| Port mapping | `3737` (host) → `3000` (container, nginx) |
| Volume | `.:/workspace` — config, ads, bot binary, user data |

**VNC login stack:** The image includes nginx, websockify, noVNC, Xvnc (TigerVNC) and `xrandr` (x11-xserver-utils). Port 3000 inside the container is served by nginx, which proxies the Next.js app (internal port 3001) and exposes noVNC same-origin under `/bot-browser/`. This allows the GUI to open an in-browser VNC session for manual Kleinanzeigen login without leaving the app. Per-workspace Xvnc displays and login browsers are spawned on demand — nothing runs unless a VNC login or a visible job is triggered. A visible job stops the login browser (its session is kept) and opens the bot's own Chromium on the same display. Before that, `xrandr` restores a desktop-sized display (1280×800): the login window shrinks it, and below 768 px Kleinanzeigen serves its mobile layout, where the bot's login navigation times out.

---

## Option C — Linux / LXC without Docker

A one-line installer — no clone required. It downloads the app, installs Node.js, Chromium, and the bot binary, then sets up a systemd service. No Docker required.

**Supported systems:**

| OS | Version | Notes |
|----|---------|-------|
| Debian | 13 (Trixie) or newer | ⚠️ Debian 12 (Bookworm) **not** supported — glibc too old |
| Ubuntu | 24.04 LTS or newer | ⚠️ Ubuntu 22.04 **not** supported |
| Arch Linux | rolling | ⚠️ Best-effort — stock nginx doesn't auto-load `conf.d/`, so the VNC proxy needs a manual `include` |

**Architectures:** `x86_64` (amd64), `aarch64` (arm64 — Raspberry Pi 3B+, 4, 5)

**Requirements:**

| Resource | Minimum | Notes |
|----------|---------|-------|
| Disk space | ~2 GB free | Node.js build output + bot binary |
| RAM | ~2 GB | Next.js build requires ~1.5 GB — add swap if less |

> **Raspberry Pi:** Must run a 64-bit OS. 32-bit Raspberry Pi OS is not supported.

> **Proxmox LXC:** If using an unprivileged container, add `lxc.apparmor.profile: unconfined` to `/etc/pve/lxc/<ID>.conf` on the host and restart the container before running the installer.

```bash
curl -fsSL https://raw.githubusercontent.com/bkd3sign/kleinanzeigen-bot-ui/main/install.sh -o /tmp/install.sh
sudo bash /tmp/install.sh
```

The installer guides you through all settings interactively. For non-interactive use, pass defaults via environment variables:

```bash
sudo INSTALL_DIR=/opt/kleinanzeigen-bot-ui \
     WORKSPACE_DIR=/opt/workspace \
     PORT=3737 \
     SERVICE_USER=botuser \
     BOT_RELEASE=latest \
     bash /tmp/install.sh --yes
```

**Environment variables:**

| Variable | Default | Description |
|----------|---------|-------------|
| `INSTALL_DIR` | `/opt/kleinanzeigen-bot-ui` | App source + Next.js build output |
| `WORKSPACE_DIR` | `/opt/workspace` | Config, ads, bot binary, user data |
| `PORT` | `3737` | Web interface port |
| `SERVICE_USER` | `botuser` | User the systemd service runs as (`botuser` recommended, or `root` or custom) |
| `BOT_RELEASE` | `latest` | Bot binary release tag (e.g. `2026+fd3bf64`) |
| `COOKIE_SECURE` | *(unset)* | Set to `true` only if running behind an HTTPS reverse proxy |

**Workspace layout after installation:**

```
$WORKSPACE_DIR/              (default: /opt/workspace)
├── bot/
│   └── kleinanzeigen-bot    Bot binary (auto-downloaded)
├── ads/                     Ad YAML files
├── users/                   Per-user workspaces (multi-user mode)
├── .temp/                   Temporary bot files
└── config.yaml              Bot config — auto-created from template, fill in via /setup
```

These additional files are created automatically by the app on first use:

```
$WORKSPACE_DIR/
├── users.yaml               App users, roles & JWT secret
├── schedules.yaml           Cron automation config
├── extensions.yaml          CDP script injection config
├── extensions/              Injected browser scripts
├── .data/                   Everything the app stores: settings.json, datasets (ad history by month, reputation, quota, bot runs …),
│                            migration.json (journal of the hand-over from the older files), shared data like the publish log and push keys
│                            (in multi-user mode each `users/<id>/` has its own `.data/`; the installation root keeps only the shared part)
├── .offline-drafts/         Offline drafts uploaded from devices, until adopted or deleted (also per user)
└── .cache/                  Image thumbnails, rebuilt on demand (optional in a backup)
```

The files of earlier versions (`.ad-stats.json`, `.dashboard-layout.json`, `.push-*.json`, `.last_download_all.json`, `.temp/publish-queue.json` …) are copied into `.data/` on the first start. Four of them (`.temp/publish-queue.json`, the publish log, the pending replacements and the messaging protection file) stay current: the app writes them again on every change so a rollback to 3.2.x finds the live state, and they must be kept until the release that removes this. The others stay untouched as a backup and can be deleted once the update proved itself. For a backup, take `.data/` together with `config.yaml`, `users.yaml`, `ads/`, `downloaded-ads/` and `users/`.

Settings → Datenspeicher (administrators) sets how long the history stays and shows what each user occupies; normal users see their own size and can delete their own history under Profil → Datenspeicher. The app warns under „Über“ when less than 500 MB of disk space is free and deletes nothing beyond the chosen periods.

**VNC/nginx stack:**

nginx fronts your chosen port as a same-origin proxy: `/` → the app (loopback `127.0.0.1:3001`), `/bot-browser/` → websockify (`127.0.0.1:6080`) for noVNC. A `kleinanzeigen-bot-vnc.service` runs websockify; Xvnc/Chromium start on demand — same **manual login window** and visible bot runs as Docker, nothing runs until a login or a visible job is triggered.

Behind your own reverse proxy (Caddy/Traefik) with `COOKIE_SECURE=true`, point it at that same port — nginx listens there and forwards `X-Forwarded-For`. Set `TRUSTED_PROXY_HOPS=2` (environment of the install, e.g. `TRUSTED_PROXY_HOPS=2 sudo -E bash install.sh --update`) so rate limits see the real client IP.

**Service management:**

```bash
systemctl status kleinanzeigen-bot-ui      # app status
systemctl status kleinanzeigen-bot-vnc     # VNC/websockify status
journalctl -u kleinanzeigen-bot-ui -f      # live app logs
systemctl restart kleinanzeigen-bot-ui     # restart app
```

**Uninstall:**

```bash
sudo bash /opt/kleinanzeigen-bot-ui/install.sh --uninstall
```

Removes both services, the nginx site and the app directory. The workspace (ads, images, config, login) and the service user are deleted only if you confirm each with `y`; with `--yes` both are kept. Node.js, Chromium, nginx and noVNC stay installed. Without a terminal (e.g. piped through `curl`) the uninstall runs only with an explicit `--yes`.

---

## Setup (all options)

After starting via any option, open `http://<your-ip>:3737/setup` and complete:

1. **Credentials** — Kleinanzeigen.de email + password
2. **Contact** — Name, ZIP code, city
3. **AI** *(optional)* — OpenRouter API key for AI-powered ad generation

## Updates

| Method | How to update |
|--------|---------------|
| Docker (pre-built) | `docker compose pull && docker compose up -d`. If the new image's bot does not start on this CPU (e.g. an older build that needed AVX; fixed since the bot of 01.12.2026), the container keeps the working bot and logs a warning; `BOT_AUTO_SYNC=false` keeps the bot untouched. |
| Docker (from source) | Re-run `build.sh`, redeploy, `docker compose up -d --build` |
| Linux / install.sh | `sudo bash /opt/kleinanzeigen-bot-ui/install.sh --update` (~3 min). Also refreshes the app's system packages (Chromium, nginx, Node.js, VNC): each is backed up first and restored if a runtime check fails afterwards; skip with `KA_SKIP_SYSTEM_PACKAGES=1`. First upgrade onto the VNC release only: `curl -fsSL https://raw.githubusercontent.com/bkd3sign/kleinanzeigen-bot-ui/main/install.sh -o /tmp/install.sh && sudo bash /tmp/install.sh --update`. |
| Bot binary only | Admin → Bot-Update in the web UI |

## Security

Designed for **trusted environments** (home network, family use). Kleinanzeigen.de credentials are stored in plain text in `config.yaml` — only deploy for users you trust. `config.yaml`, `users.yaml` and the merged bot config are written owner-only (`0600`), and `${VAR}` placeholders for the login are reserved for admins. JWT auth (15 min access tokens + 30 day httpOnly refresh cookies), rate limiting, and security headers (CSP, HSTS, X-Frame-Options) are built in. Use a reverse proxy with HTTPS if exposed beyond localhost, and set `COOKIE_SECURE=true` (plus `TRUSTED_PROXY_HOPS=2`) in your deployment config.

Since the bot of 01.12.2026 (#1426) the bot creates new config, ad and state files owner-only (`0600`) and keeps the mode, owner and group of files it rewrites; the app keeps them too when it rewrites an ad file (new ad files it creates get the default mode). A workspace on SMB/NFS that another UID must read (e.g. a backup user) needs group access set on the share or the files, not only the folder.
