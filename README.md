<div align="center">

# kleinanzeigen-bot-ui

**A self-hosted web interface for [kleinanzeigen-bot](https://github.com/Second-Hand-Friends/kleinanzeigen-bot)**

**Manage ads** · **Run bot commands** · **Generate listings with AI** · **Track everything**

Create and edit your ads in a phone-first web app, and let AI write the title, description, category and price from a photo or a single line. Run every bot command through a job queue with live logs and schedules, and follow views, messages and sales value on one dashboard.

[![Release](https://img.shields.io/github/v/release/bkd3sign/kleinanzeigen-bot-ui?label=release)](https://github.com/bkd3sign/kleinanzeigen-bot-ui/releases/latest)
[![Docker](https://img.shields.io/badge/docker-ghcr.io-blue)](https://github.com/bkd3sign/kleinanzeigen-bot-ui/pkgs/container/kleinanzeigen-bot-ui)
[![License](https://img.shields.io/badge/license-AGPL--3.0-green)](LICENSE)

**[Try the live demo](https://demo-kleinanzeigen-bot-ui.bkd3sign.de/)**

</div>

---

## Table of Contents

- [Phone-first web app (PWA)](#phone-first-web-app-pwa)
- [Features](#features)
  - [App (PWA)](#app-pwa)
  - [Ad Management](#ad-management)
  - [Bot Control](#bot-control)
  - [Dashboard & Analytics](#dashboard--analytics)
  - [Messaging](#messaging)
  - [Users, Templates & Settings](#users-templates--settings)
- [Deployment](#deployment)
- [Development](#development)
- [Security](#security)
- [Upstream](#upstream)
- [Tested On](#tested-on)
- [License](#license)

---

## Phone-first web app (PWA)

A new design built for the phone, and the GUI installs from the browser as a web app (PWA) ([details and device support](guide/app.md)).

- **New, phone-first design** — tab bar, thumb-sized controls, light and dark mode; the same GUI on the desktop.
- **„Bot braucht dich“ on the lock screen** — MFA code or login needed? Your phone rings, one tap opens the web app.
- **Ads from the phone camera** — share photos to Kleinanzeigen Bot UI, or shoot them in the form, and finish the ad with or without AI.
- **Drafts without network** — write an ad on the train; it uploads when you are back online.
- **Number on the app icon** — unread messages and AI replies waiting for your approval at a glance.
- **Stays out of your way** — everything works in a plain browser too; installing and most app features need HTTPS.

---

## Features

### App (PWA)

- **Install** — Home screen, dock or start menu, own window and icon ([details](guide/app.md#install-the-app))
- **Notifications** — Bot needs you, failed jobs, AI replies to approve, expiring ads, new messages; quiet hours per device ([details](guide/app.md#notifications))
- **Ads from the phone** — Share photos to the app, shoot several in the form, paste a copied photo ([details](guide/app.md#ads-from-the-phone))
- **Offline drafts** — The full ad form without network, uploaded once you are back online ([details](guide/app.md#offline))
- **Photos & gallery** — Scaled to 2048 px, location data removed, HEIC converted; pinch, swipe, reorder ([details](guide/app.md#photos--gallery))
- **Works like an app** — Tab bar on phones, light/dark/system theme, asks before unsaved input is lost ([details](guide/app.md#works-like-an-app))
- **Privacy** — Notifications carry no names or message texts; offline drafts stay on the device until uploaded ([details](guide/app.md#security--privacy))
- **Requirements** — Most app features need HTTPS and a current browser ([details](guide/app.md#what-do-i-need))

### Ad Management

- **Create & edit** — Create, edit, duplicate and delete ads (YAML files)
- **Grid & table** — Cards or a sortable table; every data column toggles via „…" in the action head (grouped menu: Preis, Zeit, Versand, Aufrufe) and is reordered by dragging its head — the choice is remembered per browser; columns include price reduction room, reposts, price reductions, next due date, views trend and Kleinanzeigen's own listing order, plus days online, views per day, replies, watch rate, reply rate, KA price suggestion and price gap
- **Bulk actions** — Publish, update, delete, activate or deactivate several ads at once
- **Images** — Drag-drop upload, reorder, previews, automatic compression
- **Search, filter & sort** — Filter by status, category, shipping, price, price reduction or interval; sort by price, date, views, watchlist, distance to the minimum price, due date, last update, end date or Kleinanzeigen's own listing order, tap again to flip the direction
- **Remembered view** — The chosen filter, sort and table columns stay saved across visits; dashboard links always win
- **Category picker** — 582 categories with search and breadcrumbs
- **Ad status** — One status per ad, from "Entwurf" to "Aktiv" ([details](guide/features.md#ad-status-system))
- **Live stats & sync** — Views, watchlist, state and end date from Kleinanzeigen, refreshed in the background; "Aktualisieren" forces a sync ([details](guide/features.md#ad-management))
- **Orphan detection** — Ads no longer online show as "Verwaist"; re-published ads keep their settings ([details](guide/features.md#ad-sync--orphan-detection))
- **Reserved ads** — Ads paused on kleinanzeigen.de show as "Reserviert" and stay in place ([details](guide/features.md#ad-management))
- **Drafts to take over** — Drafts from the Kleinanzeigen app and offline drafts appear above the ad list ([details](guide/features.md#ad-management))
- **Legacy category names** — Removed category aliases (e.g. `Handy_Apple`) are rewritten to IDs automatically
- **Complete category paths** — A category that needs a sub-value (e.g. smartwatches) gets it added automatically when an ad is saved, downloaded or listed
- **Drafts on Kleinanzeigen** — Save a new ad as a draft on kleinanzeigen.de without publishing; the list marks it "KA-Entwurf" ([details](guide/features.md#ad-management))
- **Category fields from Kleinanzeigen** — For a category missing from the catalog, read its fields live and fill the choice fields ([details](guide/features.md#ad-management))
- **Old copy reminder** — After a republish that kept the old ad online, a reminder to delete it once the new one is active ([details](guide/features.md#ad-management))
- **Free-listing quota** — Goods and vehicle parts count against one limit, like on Kleinanzeigen; shown on the dashboard and before every publish, the bot never pays ([details](guide/features.md#ad-quota-free-listings))
- **Publish limit** — Optional publish protection (off by default): ads go out in blocks per time window, per account or shared, with a quota brake and a captcha stop that resumes once by itself; waiting ads start by themselves ([details](guide/features.md#publish-limit))
- **Status bar** — One bar under the navigation shows the most important publish message (pause, captcha, full quota, waiting ads) with its buttons ([details](guide/features.md#publish-limit))
- **Queue overview for admins** — Every account's waiting ads, window use, quota, next start and stops in the settings; pause or resume all ([details](guide/features.md#publish-limit))
- **AI ad generation** — From a one-line prompt or photos: title, description, category, attributes, shipping and price; Kleinanzeigen suggestions as fallback ([details](guide/features.md#ai-powered-ad-generation))
- **APR price-jump warning** — Changing the minimum price warns when the price would jump on the next repost; the bulk editor lists the affected ads
- **Counter reset** — Reset a published ad's repost and reduction counters from the Bot-Informationen card
- **Bot info panel** — Timestamps, hashes, counters, KA id and online state of an ad in one card; the status badge follows the central status rules, reset tile stays visible as "Nichts zu tun" at zero

### Bot Control

- **All bot commands** — Publish, draft, download, update, extend, reserve/activate, delete, list, status, sync-status, fields, verify, diagnose
- **Reserve per ad** — "Reservieren" / "Reservierung aufheben" in the ⋮ menu
- **Job queue** — One job at a time, the rest wait in line; cancel, repeat, live logs ([details](guide/features.md#job-queue))
- **Browser mode** — Headless, visible with live view (VNC), or Auto with a login window when needed ([details](guide/features.md#browser-mode--live-view))
- **MFA** — Enter SMS or e-mail codes in the GUI, the job resumes ([details](guide/features.md#mfa--two-factor-authentication))
- **Order form stop** — A run that reaches Kleinanzeigen's payment form ends at once; with the live view it waits for you instead ([details](guide/features.md#ad-quota-free-listings))
- **Schedules** — Recurring bot jobs from hourly to monthly or by cron, aware of the free-listing quota ([details](guide/features.md#scheduling--automation))
- **Max. ads per run** — A publish schedule can cap how many ads one run takes, in the bot's order; the rest waits for the next run
- **Duplicate & delete schedules** — Copy a schedule in one tap (the copy starts switched off); deleting asks first
- **Stalled job stop** — A job without output stops after a limit that follows the timeout factor and names the last bot message
- **Auto price reduction** — Percentage or fixed amount per repost, with a minimum price and a delay ([details](guide/features.md#auto-price-reduction))
- **Bot updates** — Update the bot from the GUI (admin); a new build is test-run first, crash hints explain failed starts
- **Browser extensions** — JavaScript fixes injected into the bot's Chrome ([details](guide/features.md#browser-extensions-cdp-injection))

### Dashboard & Analytics

- **Widget board** — „Anpassen“: a library of widgets (some in two looks) to add, size S/M/L, drag & drop and stack per user; the arrangement is saved on the server and follows you across devices ([details](guide/features.md#dashboard--analytics))
- **Sales value** — Sum of the current prices of active and reserved ads, the listed sum struck through, with online ads, watchlist, unread messages and price reductions
- **KPI tiles** — Running jobs, ads expiring soon, active price reductions, views with the change against last week
- **Work list & week plan** — "Heute bearbeiten" and "Nächste 7 Tage" with republications, price drops and end dates
- **Price projection** — Projected sales value with auto price reduction; a day opens the ads reduced on it
- **Charts & table** — Category treemap, views per weekday, conversion, job durations, top ads, status donut, per-ad table, daily totals, age vs. interest (ads gone cold), price against views, price vs. KA suggestion ([details](guide/features.md#dashboard--analytics))
- **Repost rounds** — A reposted ad's rounds with figures per round and in total; deleted ads stay listed as „Gelöscht“
- **Account & buyer times** — Your Kleinanzeigen reputation, badges and stats, plus a heatmap of when buyers write
- **Reputation over time** — Reviews and followers of your account per day, as curve, figures or weekly bars
- **Sample previews** — An empty widget shows a grey example of what it will show once data arrives

### Messaging

- **Inbox** — Conversations and chat side by side; filters "Alle", "Ungelesen", "KI-Review"
- **AI replies** — Automatic or with review (OpenRouter); edit, approve or reject before sending
- **AI mode switch** — Pill next to "Nachrichten": "Aus", "Abwesenheitsnotiz", "Review", "Automatisch"
- **Out-of-office note** — Fixed away message, once per conversation, no API key needed
- **Escalation** — Keywords and scheduling requests go to manual review
- **Reply protection** — Limits per hour and per conversation, random delays; "Limit aufheben" lifts the hourly limit ([details](guide/features.md#messaging))

### Users, Templates & Settings

- **Multi-user** — Admin and user roles, invite links, separate workspaces ([details](guide/features.md#multi-user--authentication))
- **Password change** — Signs out all other devices and removes their push subscriptions
- **Templates** — Save an ad as a template and start new ads from it ([details](guide/features.md#templates))
- **Profile** — Login, contact and ad defaults, price reduction, AI messaging, notifications, a danger zone to delete every online ad ([details](guide/features.md#account-profile))
- **Settings (admin)** — Bot defaults, browser mode, timeout factor, AI key ([details](guide/features.md#settings-global-admin-only))
- **Data storage** — How long the history stays, what each user occupies, „Verlauf löschen“ ([details](guide/features.md#settings-global-admin-only))
- **Account switch** — When another Kleinanzeigen account is seen, a dialog asks whether the history continues or starts over ([details](guide/features.md#account-profile))

---

## Deployment

Easiest: Docker with the pre-built image ([details](guide/deployment.md#option-a--docker-pre-built-image-easiest)):

```bash
mkdir kleinanzeigen-bot-ui && cd kleinanzeigen-bot-ui
curl -fsSL https://raw.githubusercontent.com/bkd3sign/kleinanzeigen-bot-ui/main/docker/docker-compose.yml -o docker-compose.yml
docker compose up -d
```

Then open `http://<your-ip>:3737/setup`: Kleinanzeigen login, contact, optional OpenRouter key ([details](guide/deployment.md#setup-all-options)).

- **Other options** — [Docker, build from source](guide/deployment.md#option-b--docker-build-from-source) · [Linux / LXC with `install.sh`](guide/deployment.md#option-c--linux--lxc-without-docker)
- **Updates** — `docker compose pull && docker compose up -d`, or `install.sh --update` ([details](guide/deployment.md#updates))

## Development

```bash
npm install        # Install dependencies
npm run dev        # Start dev server (port 3000)
npm run test       # Run unit tests
npm run build      # Production build
npm run start      # Start production server
```

Architecture, codebase map and the REST API: [guide/development.md](guide/development.md)

## Security

Designed for **trusted environments** (home network, family use): Kleinanzeigen.de credentials are stored in plain text in `config.yaml` (owner-only `0600`). JWT sessions, rate limiting and security headers are built in. Exposed beyond your network, run it behind HTTPS and set `COOKIE_SECURE=true` and `TRUSTED_PROXY_HOPS=2` ([details](guide/deployment.md#security)).

---

## Upstream

Built on [kleinanzeigen-bot](https://github.com/Second-Hand-Friends/kleinanzeigen-bot) by Second-Hand-Friends.

## Tested On

- **Synology DS720+** — Docker via Container Manager
- **Ubuntu 24.04 LTS** (VM via UTM on macOS) — one-liner install (`install.sh`)
- **Raspberry Pi 3B+** (Debian 13 Trixie arm64) — one-liner install (`install.sh`)

## License

[AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html)
