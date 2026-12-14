# Development & API

[← README](../README.md)

- [Development](#development)
  - [Architecture](#architecture)
  - [Codebase](#codebase)
- [API](#api)

---

## Development

```bash
npm install        # Install dependencies
npm run dev        # Start dev server (port 3000)
npm run test       # Run unit tests
npm run build      # Production build
npm run start      # Start production server
```

---

### Architecture

```
+----------------------------------------------------------------------+
| Docker Container  (Debian Trixie + Node.js 22 + Chromium)            |
| arch-matched build: linux/amd64 or linux/arm64                       |
+----------------------------------------------------------------------+
|                                                                      |
| nginx  :3000   single same-origin entrypoint (foreground)            |
|   /             ->  Next.js app          :3001                       |
|   /bot-browser/ ->  websockify  :6080  ->  noVNC + Xvnc              |
|                                                                      |
| Next.js 15 (standalone)  :3001                                       |
|   React 19 UI / TanStack Query / CSS Modules                         |
|   API Routes:                                                        |
|     /api/ads       ->  YAML CRUD                                     |
|     /api/bot       ->  Bot Job Queue (FIFO, single concurrency)      |
|     /api/messages  ->  Messaging Gateway (responder + prompts)       |
|     /api/auth      ->  JWT Auth                                      |
|                                                                      |
| Bot Job Queue                                                        |
|   -> kleinanzeigen-bot (child process)                               |
|        -> Chromium  (headless  OR  visible via VNC)                  |
|             -> CDP Scripts (extensions/)                             |
|        -> Post-Job Hooks (orphan detection, settings migration)      |
|                                                                      |
| VNC stack (visible / manual-login mode, on demand per workspace)     |
|   Xvnc  ->  websockify :6080  ->  noVNC  ->  /bot-browser/           |
|                                                                      |
+----------------------------------------------------------------------+
| /workspace  (volume mount)                                           |
|   ads/             Ad YAML files                                     |
|   bot/             Bot binary (matches container arch)               |
|   config.yaml      Bot login + settings                              |
|   extensions/      Injected browser scripts                          |
|   extensions.yaml  CDP script config                                 |
|   schedules.yaml   Cron automation                                   |
|   users/           Per-user workspaces (.temp: VNC tokens, profile)  |
|   users.yaml       App users, roles & JWT secret                     |
+----------------------------------------------------------------------+
```

#### Components

- **Reverse proxy** — nginx on port 3000 is the single same-origin entrypoint: it proxies the Next.js app (internal port 3001) and exposes noVNC under `/bot-browser/`
- **Frontend + Backend** — Next.js 15 App Router: React UI and API routes in a single process
- **Bot** — [kleinanzeigen-bot](https://github.com/Second-Hand-Friends/kleinanzeigen-bot) binary, spawned as async child process
- **Browser** — Chromium for interacting with kleinanzeigen.de (one instance at a time); runs headless or, in visible mode, as the bot's own window on a VNC display (a separate login browser on the same display handles manual login)
- **VNC stack** — Xvnc + websockify + noVNC let the GUI embed an in-browser session for manual Kleinanzeigen login; per-workspace instances spawned on demand
- **Messaging** — Gateway polls and answers buyer messages (responder + prompt templates) via `/api/messages`
- **CDP Scripts** — JavaScript fixes injected via Chrome DevTools Protocol for site compatibility
- **Data** — YAML files for ads, config, templates, schedules — organized in per-user workspaces
- **Process management** — Process groups for clean bot + chromium cleanup, orphaned process detection

#### Data Flow

```
User Action (UI)
  → API Route (validation + auth)
    → Bot Queue (FIFO, single concurrency)
      → Bot Process (Chromium + kleinanzeigen.de)
        → YAML files updated
          → Post-job hooks (orphan detection, migration)
            → Next job starts
```

#### Ad Sync Pipeline

```
Every bot run with Chrome (login detected)
  → fetchAdStats() → .ad-stats.json updated (views, watchlist, state, expires)
  → syncOnlineIdsFromApi() → .last_download_all.json updated
  → paused (reserved) ads → active: false in local YAML, folder stays (no archiving)
  → un-paused ads → active: true restored in local YAML
  → GET /api/ads reads JSON → computes is_orphaned per ad; "Reserviert" comes from the stats state

download --ads=all additionally
  → Hook scans downloaded-ads/ → collects online IDs
  → Orphans with title+category match → migrate settings, delete old file
  → Orphans without match → set active: false, archive folder
  → GET /api/ads → UI displays "Verwaist" badge + grayscale
```

---


### Codebase

```
kleinanzeigen-bot-ui/
├── src/
│   ├── app/                    # Next.js App Router
│   │   ├── (app)/              # Authenticated pages
│   │   │   ├── dashboard/      #   Statistics, charts, calendar
│   │   │   ├── ads/            #   Ad management (CRUD, AI, edit)
│   │   │   ├── bot/            #   Bot control panel
│   │   │   ├── jobs/           #   Job history & tracking
│   │   │   ├── templates/      #   Template management
│   │   │   ├── automation/     #   Cron schedule management
│   │   │   ├── messages/       #   Messaging inbox & chat
│   │   │   ├── logs/           #   Bot log viewer
│   │   │   ├── admin/          #   User & invite management
│   │   │   ├── account/        #   Per-user profile (login, contact, ad defaults, APR, AI messaging)
│   │   │   └── settings/       #   Global admin settings (publishing, browser mode, OpenRouter key)
│   │   ├── (auth)/             # Login & registration
│   │   └── api/                # API route handlers
│   ├── components/             # React components (feature-grouped)
│   ├── contexts/               # React contexts (Auth, QueryProvider)
│   ├── hooks/                  # Custom React hooks (useSort, useAds, etc.)
│   ├── lib/                    # Server-side utilities
│   │   ├── ads/                #   Category attributes, pricing, status
│   │   ├── api/                #   Error handling, rate limiting
│   │   ├── auth/               #   JWT middleware, bcrypt, rate limiter
│   │   ├── bot/                #   Job queue, runner, hooks, scheduler
│   │   ├── browser/            #   CDP client, stealth, login automation
│   │   ├── fs/                 #   Workspace path resolution
│   │   ├── images/             #   Upload, resize, resolve
│   │   ├── ka/                 #   Kleinanzeigen management API client
│   │   ├── messaging/          #   Gateway API, AI responder, prompts
│   │   ├── security/           #   Input validation
│   │   ├── stats/              #   Ad stats fetch & sync (views, watchlist, expiry)
│   │   ├── vnc/                #   VNC lifecycle (Xvnc/noVNC spawn, tokens)
│   │   └── yaml/               #   YAML read/write, config, users
│   ├── styles/                 # Global SCSS & CSS Modules
│   ├── types/                  # TypeScript definitions
│   └── validation/             # Zod schemas
├── docker/                     # Docker deployment
│   ├── Dockerfile              #   Multi-stage build (Node.js + Chromium + Bot + VNC stack)
│   ├── docker-compose.yml      #   Container config (ports, volumes, resources)
│   ├── entrypoint.sh           #   Container startup (nginx + websockify + Next.js)
│   ├── nginx.conf              #   Same-origin proxy: app on 3001, noVNC on /bot-browser/
│   ├── config.example.yaml     #   Example configuration
│   └── build.sh                #   Export script for NAS/server deployment
├── extensions.yaml              # CDP script injection config (enable/disable fixes)
├── extensions/                  # Injected browser scripts (workarounds for bot bugs)
│   └── shipping-dialog-fix.js   #   Fixes shipping dialog selectors after site redesign
└── config.yaml                 # Bot config (gitignored, auto-generated on setup)
```

---

## API

122 REST endpoints across 94 route handlers under `/api/`, covering:

- **Ads** — CRUD, duplicate, AI generation, category/price/attribute suggestions, templates, imported app drafts, category fields read by the bot's `fields` (`GET /api/ads/category-fields?category=`, per workspace), reminders for old copies a republish kept online (`GET /api/ads/retained-old-ads`)
- **Bot** — Publish, draft, download, update, extend, reserve, activate, delete, list, status, sync-status, fields (`--category=`), verify, diagnose, version, MFA, login window (VNC), „Kleinanzeigen-Login zurücksetzen“ (`POST /api/bot/login-reset`) and deleting every online ad of the own account (`POST /api/bot/delete-online-all`, body `confirm: "ALLE LÖSCHEN"`, 409 for bots without `--ads=online-all`)
- **Messaging** — Conversations, AI auto-responder, CDN image proxy
- **Images** — Upload, list, reorder, delete, thumbnails (`w` on `GET /api/images/file`)
- **Jobs** — Queue status, cancel, repeat, `GET /api/jobs?mine=1` (only your own jobs, also as admin), `GET /api/jobs?summary=1` (list without log output)
- **Stats** — Per-ad live KA stats (visitors, watchlist, expiry) and per-day totals across all ads (`daily` on `GET /api/stats`)
- **Dashboard** — The user's widget arrangement: `GET /api/dashboard/layout` (the stored one or the standard one) and `PUT /api/dashboard/layout` (stored normalized: unknown ids, a second look of a family and sizes a widget does not offer go, a former id becomes its renamed widget), per user in `.dashboard-layout.json`
- **Schedules** — Cron automation CRUD
- **Auth** — JWT login with persistent sessions (15 min access token + 30 day httpOnly refresh cookie), registration, password reset, invite system
- **Admin** — User management, invite management, messaging overview
- **System** — Health, setup wizard, config, locations, compatibility, `GET /api/system/pwa-config` (app kill switch, public)
- **Notifications** — `/api/push/*`: public key, devices and per-device settings, test notification
- **Offline drafts** — `/api/offline-drafts/*`: upload and list drafts created on a device; `draft.json` carries every ad field (type, category and attributes, price, shipping, contact, prefix/suffix, interval, price reduction), validated by `offlineDraftMetaSchema`
- **Logs** — Merged bot output of all users (admin only), polled by the live log view
