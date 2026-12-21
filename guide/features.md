# Features in detail

[← README](../README.md)

- [Ad Management](#ad-management)
  - [Ad Status System](#ad-status-system)
  - [Ad Sync & Orphan Detection](#ad-sync--orphan-detection)
  - [Ad Quota (free listings)](#ad-quota-free-listings)
  - [AI-Powered Ad Generation](#ai-powered-ad-generation)
- [Bot Control](#bot-control)
  - [Job Queue](#job-queue)
  - [Browser Mode & Live View](#browser-mode--live-view)
  - [MFA / Two-Factor Authentication](#mfa--two-factor-authentication)
  - [Scheduling & Automation](#scheduling--automation)
  - [Auto Price Reduction](#auto-price-reduction)
- [Multi-User & Authentication](#multi-user--authentication)
- [Templates](#templates)
- [Dashboard & Analytics](#dashboard--analytics)
- [Messaging](#messaging)
- [Account (Profile)](#account-profile)
- [Settings (Global, admin only)](#settings-global-admin-only)
- [Browser Extensions (CDP Injection)](#browser-extensions-cdp-injection)

---

## Ad Management

- **Full CRUD** — Create, edit, duplicate, and delete ad listings via YAML
- **Grid & Table views** — Toggle between card layout and sortable table; table has sticky title/action columns, scroll shadows, and columns for APR status, visitors, watchlist, and expiry date. A "…" behind the "Aktion" head opens a checkbox menu that hides or shows every data column (title and action stay); the entries are grouped (Preis, Zeit, Versand, Aufrufe), the last visible column cannot be hidden, columns are reordered by dragging their heads, and both choices are saved per browser. Beyond the long-standing columns it offers: "Senkbar" (price minus the APR minimum), "Reposts", "Senkungen" (how often APR lowered the price), "Fällig" (next republication date), "Aufrufe-Trend" (views gained since the previous recorded day, computed server-side), and "Geändert" (position in Kleinanzeigen's own listing order), plus the performance columns "Tage online", "Aufrufe/Tag", "Nachrichten", "Merkrate", "Anfragequote", "KA-Vorschlag" (Kleinanzeigen's recommended price) and "Abstand" (own price versus the recommendation, colored badge)
- **Bulk actions** — Select multiple ads for publish, delete, update, activate, or deactivate in one operation
- **Image management** — Drag-drop upload, reorder, preview thumbnails, automatic Sharp compression
- **Search, filter & sort** — Search titles and categories; filter by status, category, shipping, price, price reduction or interval. Sort by price, date, views, watchlist, distance to the minimum price, due date, last update, end date, or Kleinanzeigen's own listing order (the position from the last sync, "zuletzt geändert oben"; ads without a KA listing sort last). The chosen filter, sort and table columns stay saved across visits; URL links always win
- **Category picker** — Hierarchical browser with 582 categories, search, and breadcrumb navigation
- **Live stats** — Visitor count, watchlist count, state and expiry date fetched live from the KA management API after every bot run, including `verify`/`status` (which never log in), so an ad extended directly on kleinanzeigen.de shows its new end date. The job log reports the result, or that the saved KA session expired
- **Live sync** — The dashboard shows "Stand vor N Min · Aktualisieren". Stale data refreshes itself in the background (at most every 15 min, never while a bot job runs); "Aktualisieren" forces one sync, and a refusal by Kleinanzeigen never locks it. While a bot run or the login window holds the browser, the line says "Abgleich folgt, sobald der Browser frei ist" and the sync runs as soon as the browser is free. End dates without a live value from Kleinanzeigen carry "(geschätzt)"
- **Manual sync** — "Aktualisieren" runs at most once a minute per workspace
- **Reserved detection** — Ads paused on kleinanzeigen.de (`state: paused`, e.g. via the bot's `reserve`) are marked `active: false` locally (the bot then leaves them alone) and shown as "Reserviert"; they stay in `ads/`/`downloaded-ads/` instead of moving to `archive/`. Lifting the reservation restores `active: true` only once the bot confirms it — otherwise the ad is set back to reserved. A title containing "reserviert" no longer counts as reserved — the status badge shows a hint to reserve it on KA instead
- **Drafts from the app** — Bot command `download --ads=drafts` (bot ≥ #1382) fetches drafts started online, e.g. in the Kleinanzeigen app, into `<download.dir>/drafts/<id>/*.yaml.draft`. They are listed above the ad list under "Entwürfe zum Übernehmen" (badge "App", together with the offline drafts a device uploaded, badge "Offline" — stored under `<workspace>/.offline-drafts/<id>/`, kept until adopted or deleted): "Übernehmen" opens the new-ad form prefilled with text and photos, saving turns it into a regular local draft in `ads/` (an adopted offline draft is deleted once the ad and all its photos are saved); "Verwerfen"/"Löschen" drops it. The draft folder of an app draft stays behind with a marker, so the next import does not fetch the same draft again (the draft itself stays in the account). The option only appears when the installed bot supports it
- **Legacy category names** — Ads still using one of the 145 category aliases the bot removed in #1397 (e.g. `Handy_Apple`) are rewritten to the category ID when the ad list loads, with a notice; names you define yourself under `categories:` in `config.yaml` are left alone
- **Drafts on Kleinanzeigen** — "Als Entwurf zu Kleinanzeigen" in the ⋮ menu of a new ad runs the bot's `draft` (bot ≥ #1400): the ad is saved as a draft on kleinanzeigen.de without publishing and gets the badge "KA-Entwurf <Tag>". A second run creates a second draft, so the menu asks first, and a run over all new ads (bot panel, "Wiederholen") skips ads already saved as a draft; after the ad is published the job log reminds you to delete the draft on Kleinanzeigen
- **Status from `sync-status`** — The bot's `sync-status` (bot ≥ #1412) writes `online_state` and `expires_on` into the ad files. As long as the app's own sync has never run in the workspace, badges, filters and menus use these values; the badge tooltip says "Laut letztem sync-status-Lauf"
- **Category fields from Kleinanzeigen** — For a category the catalog lacks, the ad form offers "Merkmale von Kleinanzeigen laden" (bot `fields`, ≥ #1402). It runs as a normal queued bot job; choice fields can then be set, free-text fields are shown for information. The result is kept per workspace in the dataset `category-fields` (`.data/`)
- **Old copy after a republish** — With `delete_old_ads: AFTER_PUBLISH` the bot (≥ #1408) keeps the old ad until the new one is confirmed active. The job dialog says so, and the dashboard and the ad list remind you to delete the old copy once the new ad is active (until Kleinanzeigen no longer lists it)
- **Category without shipping** — An ad with shipping in a category that offers none shows "Unvollständig" with the reason and a "Versand entfernen" fix (the newest bot rejects such ads)
- **APR price-jump warning** — When a published ad's price already sits at its minimum, the bot keeps counting reductions without lowering it further. Changing the minimum price then warns what the next repost will set (all counted reductions replay against the new minimum at once); a single normal step stays silent. Raising the minimum above the current price warns that the price goes UP. The reduction preview marks when the floor was reached and how many reposts ran without a reduction, and offers the counter reset. Changing strategy or amount in the same edit shows that the next repost replays the count with the new values
- **Bot info panel** — The Bot-Informationen card shows every bot-managed field of a published ad: timestamps, both hashes, both counters, the KA id and the end date. The status badge in its header follows the central status rules (paused = "Reserviert"); with an id but no `sync-status` run it says "Status unbekannt", and drafts without an id show no badge. At zero counters the reset tile stays visible as "Nichts zu tun"
- **Counter reset** — "Zähler auf 0 setzen" in the Bot-Informationen card of a published ad resets the repost and/or reduction counters (typed confirmation). After a reset the next publish computes the price from the base price again (one step below it), so the price may rise

### Ad Status System

Each ad has exactly one status, determined by priority:

| Priority | Status | Badge | Condition |
|----------|--------|-------|-----------|
| 1 | **Entwurf** | `muted` (gray) | No kleinanzeigen.de ID and not archived (never published) |
| 2 | **Reserviert** | `reserved` (violet) | KA state is `paused` |
| 3 | **Verwaist** | `warning` (orange) | Has ID but no longer found online (grayscale image) |
| 4 | **Veraltet** | `warning` (orange) | Category, attribute or value no longer in the Kleinanzeigen catalog |
| 5 | **Unvollständig** | `warning` (orange) | A required field of the category is empty |
| 6 | **Inaktiv** | `danger` (red) | Manually deactivated, automatically deactivated, or archived |
| 7 | **Abgelaufen** | `danger` (red) | End date passed (live from Kleinanzeigen, otherwise 60 days after publishing) |
| 8 | **Läuft bald ab** | `warning` (orange) | Ends within 7 days |
| 9 | **Geändert** | `info` (blue) | Content hash differs from stored hash |
| 10 | **Aktiv** | `success` (green) | Published and active |

When a higher status wins (e.g. an outdated „Entwurf“), „Veraltet“ or „Unvollständig“ shows as a second small badge.

An extra `warning` badge **Versand prüfen** marks ads the bot downloaded without a predefined shipping option (bot ≥ #1346: direct purchase switched off, shipping costs kept). The GUI reads the bot's per-ad warning after `download`; ads whose local shipping option was restored by the sync are not flagged. The badge disappears once the ad's shipping settings are saved.

### Ad Sync & Orphan Detection

After every bot run that uses Chrome (login required), the system automatically:

1. **Fetches online state** — Queries the KA management API (`m-meine-anzeigen-verwalten.json`) for all pages in parallel
2. **Syncs online IDs** — Writes the current set of online IDs to the setting `download.lastAll` (`.data/settings.json`)
3. **Syncs reserved state** — Ads with `state: paused` on KA get `active: false` in the local YAML (they are not archived; reserved ads archived by older versions are moved back); un-paused ads get `active: true` restored
4. **Detects orphans** — Any local ad with an ID not in the online set is shown as "Verwaist"

After a successful `download --ads=all`, the system additionally (if the bot reports failed ads in its `FERTIG:`/`DONE:` summary, step 7 is skipped and the previous online IDs are kept, so a failed download never marks a still-online ad as orphaned):

5. **Migrates settings** — If an orphaned ad has a title+category match in the new downloads (re-published with new ID), user settings are transferred:
   - `auto_price_reduction`, `republication_interval`, `description_prefix/suffix`, `repost_count`/`price_reduction_count` (when > 0), `updated_on`
   - Shipping (`shipping_type`, `shipping_costs`, `shipping_options`, `sell_directly`) only when the bot could not read it from the ad's edit form; with bot ≥ #1399 the selection read from kleinanzeigen.de wins, so shipping changed online is not reset to the local state
   - `content_hash` is NOT migrated
6. **Removes duplicates** — The old orphaned file is deleted after successful migration
7. **Deactivates remaining orphans** — Ads without a match are set to `active: false`. Ads the KA management API listed as online during the same run are never treated as orphans, even if the bot did not download them (e.g. older bots stopped after 10 overview pages); the job log names them

This ensures local state always matches what's online — no manual cleanup needed.

### Ad Quota (free listings)

Kleinanzeigen allows 100 new ads per 30 days in goods (incl. vehicle parts, services and jobs) before it charges 1,99 € per ad. The app reads the count from the sync and shows it before the bot hits the order form:

- **One shared count** — Kleinanzeigen counts goods and vehicle parts together (96 + 4 = 100 already asks for payment): the card shows the sum ("100 von ca. 100 · Waren & Fahrzeugzubehör") with the split below ("Waren 96 + Fahrzeugzubehör 4"); cars, vehicles and real estate have their own limits and stay separate rows
- **Dashboard card & status bar** — "48 von ca. 100" with a colored bar; from 90 % a status bar under the header, at 100 % a stop bar
- **Hiding the bar** — "Ausblenden" hides the blue bar for 24 hours, and the red stop bar for 24 hours only while the publish protection is on (the two are hidden separately, a hidden blue bar never hides the red one); a red bar that carries a stopped publish queue cannot be hidden
- **Publish dialog** — From 80 % every publish (form, bulk, ⋮ menu, bot commands, "Wiederholen") shows the numbers and syncs first when they are older than 2 minutes; the source line names the split. Buttons: "Abbrechen" first, the step that goes on last
- **Partial publish** — When only some ads are free, "N veröffentlichen" starts exactly those (selected ads first, then the list order); "Rest einreihen" puts the rest in the [publish queue](#publish-limit) instead, the bot never pays
- **Server-side stop** — `POST /api/bot/publish` answers `409 quota_full` when a run would cross the limit; scheduled runs go through the [publish queue](#publish-limit), whose quota brake holds them instead
- **Order form** — If Kleinanzeigen still shows its payment form, a headless run ends at once with "[Kontingent] Kleinanzeigen verlangt eine Bezahlung – Lauf beendet" and the quota is synced again; a run in the live view (VNC) pauses with "Bezahlung verlangt", so you can pay there yourself or cancel

### Publish limit

Admins limit how many ads go online per time window; the rest waits in a queue and starts by itself. Settings → „Veröffentlichungs-Limit“:

- **Switch** — „Veröffentlichungs-Schutz“ is off by default (also on existing installs): ads publish at once, with no limit, no quota brake, no pauses or stops, no queue notices, and the old „Trotzdem versuchen“ / „Trotzdem starten“ dialogs. Schedules then read their cron in the server's time zone; with the switch on they use Europe/Berlin
- **Defaults** — Protection off, no limit, window 3 h, „Jedes Konto einzeln“, „Sobald 1 Platz frei“, captcha „Nach 6 h“
- **Settings** — With the switch on: „Anzeigen pro Zeitfenster“ (or no limit), „Zeitfenster“ (hours), „Limit gilt für“ (all accounts together or each account alone, multi-user only), „Wieder veröffentlichen ab Kontingent“ and „Nach Captcha automatisch fortsetzen“; the „Aktuell“ line sums it up. A warning appears while the bot's `captcha.auto_restart` is on: it restarts the same command and republishes ads already online in that run, and bypasses the limit
- **Queue** — Every publish (form, bulk, ⋮ menu, bot commands, schedule) over the limit queues the remaining ads; a batch starts when the window has room, and a stopped or cancelled queue never starts on its own
- **Status bar** — One bar under the navigation on every page shows one message, in this order: admin pause, stop, queue quota stop, unknown quota, full quota (red), then „N Anzeigen warten · nächster Start HH:MM“ (with the quota numbers while the blue 90 % warning applies); waiting has only „Warteschlange leeren“, admins also get „Alle jetzt (Limit ignorieren)“, and a hidden blue or red bar gives way to the next message
- **Admin overview** — Settings shows every account (running first, then by next start, stopped last): status (running, in the bot queue, waiting for an MFA code, waiting, or a stop with the captcha auto time), waiting ads, slots used in the window (published plus running), general quota and next start; a line above names the shared window („12 von 20 genutzt · frei ab HH:MM“) or the per-account rule; „Fortsetzen“ per account, „Alle anhalten“, „Alle fortsetzen“; counts and times only, never ad titles
- **Ad badge & menu** — A waiting ad shows „Wartet · HH:MM“ (list, grid, editor header; the tooltip says why it waits), the „Wartet“ filter lists them, and „Aus Warteschlange nehmen“ in the ⋮ menu removes one
- **Stops** — The status bar shows a pause: captcha, a cancelled job, or a failure (login needed, Kleinanzeigen asks for a payment, three runs in a row without success) with „Jetzt fortsetzen“; a full quota says when the queue goes on and offers „Jetzt prüfen“ (re-reads the quota, the queue goes on at the chosen share) and „Warteschlange leeren“. None of these can be hidden. With „Alle Konten zusammen“ a captcha holds every account; each user resumes only their own account, the admin can resume all
- **Captcha pause** — After a captcha the queue goes on once by itself after 6, 12 or 24 h (or never): „Captcha erkannt – geht um HH:MM automatisch weiter“; a second captcha after that stops it for good until „Jetzt fortsetzen“
- **Skipped runs** — A scheduled run the queue left out shows as grey `skipped` badge, with the „Übersprungen“ history filter, the job pill and the schedule tooltip naming it; the schedule card names the next queue start
- **Notifications** — Pushes when a captcha or a failure stops the queue (they bypass quiet hours) and when the quota stop starts and ends (they wait for the end of quiet hours, then only the latest state is sent, and a stop that no longer holds is dropped); in shared scope the owner of every account a captcha holds is told, once per captcha. „Kontingent-Warnung“ (per device, off by default, 80 / 90 / 95 / 100 %) tells once when that share of the free ads is used and again after the usage fell below it
- **Outdated ads** — With the switch on, the check before a publish says „Ohne diese Anzeige(n) starten“ when every listed ad is left out of the run

### AI-Powered Ad Generation

- **Quick create** — One-line prompt above the ad list („Mit KI erstellen, z. B. „iPhone 14, 128 GB, 400 €““), optionally with photos; Enter generates the ad
- **Vision analysis** — Upload product photos, AI extracts details and generates a complete listing
- **Text generation** — Title (max 65 chars), structured description with bullet points, price estimation
- **Category auto-selection** — AI picks the best matching category from 582 categories
- **Kleinanzeigen category suggestions** — If the AI fails or is not configured, Kleinanzeigen's own category suggestions fill in: as a fallback after a failed AI run and while typing a title without AI
- **Attribute suggestions** — AI fills special attributes (color, size, condition) based on category and description
- **Shipping suggestions** — Carrier and cost recommendations based on item size
- **Price estimation** — Condition-based pricing derived from image analysis
- **Provider** — OpenRouter API (GPT-4.1-nano for text, GPT-4.1-mini for vision)

## Bot Control

- **All CLI commands** — Publish, draft, download (new, all, IDs, app drafts), update, extend, reserve/activate, delete, list, status, sync-status, fields, verify, diagnose
- **Per-ad results** — delete, extend, reserve, activate and sync-status report each ad; a run where some ads failed ends as "completed with errors", and the job dialog lists the failed and skipped ads with the reason (e.g. "Nicht in deinem Kleinanzeigen-Konto")
- **Reserve / lift reservation** — Per ad from the ⋮ menu: "Reservieren" for active listings, "Reservierung aufheben" for reserved ones (keeps ID, age and views). Reserved ads hide the publish/update/activate actions — the bot skips them anyway. Bot-panel runs with `--ads=all` (reserve, activate, delete, extend) ask for confirmation
- **Live logs** — The log view refreshes automatically every few seconds; the merged log of all users is admin-only
- **Job management** — Cancel running/queued jobs, repeat completed jobs with one click; at most 5 waiting jobs per user (more are refused with HTTP 429)
- **Bot self-update** — Update the bot binary directly from the UI (admin only), stable or preview channel; a new binary is test-run before it replaces the working one
- **Version info** — About modal shows GUI version, bot version, and GitHub release details; context-sensitive button guides through update vs. compatibility check
- **Compatibility mode** — With a bot older than `d211ca4`, "Über" says so: inactive ads are activated briefly for actions by ID; updating the bot ends the mode
- **Crash hints** — A bot that dies at start (e.g. exit code 132 on CPUs without AVX) is explained in the job dialog instead of an empty log

### Job Queue

The bot uses a **single-concurrency FIFO queue** — only one job runs at a time, additional jobs wait with a visible queue position. This is intentional:

- Each job opens a **Chromium browser** (headless by default — see Browser Mode below) and logs into kleinanzeigen.de
- Parallel sessions would cause login conflicts, browser crashes, and YAML write races
- After each job completes, **post-job hooks** run automatically (orphan detection, duplicate migration)
- The next job starts only after hooks finish

Each job has one of eight states, shown in the job list and pill:

| Status | When it occurs |
|--------|----------------|
| `queued` | Waiting in the FIFO queue (shows position, e.g. `queued (#2)`) |
| `running` | Currently executing |
| `completed` | Finished successfully |
| `completed with errors` | Finished, but some ads failed |
| `failed` | Aborted with an error |
| `login required` | Hit a login wall and could not log in automatically |
| `mfa required` | Kleinanzeigen.de requested an SMS/email code — awaiting input |
| `waiting for login` | Paused at a manual-login step (visible/VNC mode) — awaiting the user to sign in, then the job resumes |

"Logs & Verlauf" sums the jobs up in four tiles ("Aufträge", "Erfolgreich", "Fehler", "Letzter Lauf"); the filter "Aktion nötig" lists the jobs waiting for you (MFA code, login). A job opens its output in the same coloured terminal as the log.

### Browser Mode & Live View

Set how the bot's browser runs under **Settings → Browser**:

- **Auto** (default) — runs headless; if a login is required, a one-time **manual login window** (embedded noVNC) opens automatically, then the job re-runs. If Kleinanzeigen turns the headless browser away, the job is retried visibly once and Auto starts visible for the next 7 days
- **Always headless** — no login fallback; a login wall fails the job
- **Always visible (VNC)** — the bot opens its own visible Chromium on the VNC display, which you can **watch live** via "Chrome öffnen" while it works (image uploads and window sizing work as in a normal browser)

The login window auto-stops after 10 min idle in Auto mode (or via "Beenden"); in visible mode only the display stays up between jobs. Login sessions persist across runs via the refresh token, so re-login is rarely needed.

- **Login loop self-heal** — If Kleinanzeigen sends the login window into a redirect loop, the app resets the login data once and reloads the start page; if it still loops, the window says so. **Kleinanzeigen-Login zurücksetzen** (Settings and the login window) does the same by hand

> **Security note:** the noVNC stream (`/bot-browser/`) is guarded by a per-session random token in its URL, not by the app's JWT. The token is same-origin and short-lived — but on a **shared multi-user** instance, run behind HTTPS so the token can't be intercepted.

### MFA / Two-Factor Authentication

- **Automatic detection** — Bot detects when kleinanzeigen.de requires SMS or email verification
- **In-app MFA flow** — Banner notification + overlay modal for code submission
- **Session continuity** — Bot pauses at MFA prompt, resumes after code entry
- **Job status tracking** — Dedicated `mfa_required` state visible in job list and pill

### Scheduling & Automation

- **Cron-based schedules** — Create recurring bot jobs with cron expressions
- **Schedule builder** — Every X hours, daily, weekly, every X days, monthly, or a custom cron expression, with a time picker
- **All commands** — Schedule any bot command (publish, download, update, extend, verify); commands and flags are allowlisted (`--ads=…`, `--verbose`, `--force`/`--keep-old` for publish only)
- **Status tracking** — Last run, last status, next scheduled execution
- **Automation page** — "Automatisierung" shows "Aktive Zeitpläne", "Nächster Lauf", "Letzter Lauf" and "Fehlgeschlagen"; bot commands run one after another (max. 1 at a time)
- **Enable/disable** — Toggle schedules without deleting them
- **Quota-aware** — A scheduled `publish` at a full quota is skipped (with a log line and a warning job) or, when other categories have ads, narrowed to those; quota numbers older than 24 h are not trusted

### Auto Price Reduction

Automatically lower prices on each republication cycle:

- **Strategies** — Percentage-based (e.g., -10% per repost) or fixed amount (e.g., -15 EUR per repost)
- **Minimum price floor** — Price never drops below configured minimum (required when enabled)
- **Delay options** — Start reduction after N reposts or N days since first publication
- **Rounding** — All prices rounded to whole euros (commercial rounding, ROUND_HALF_UP)
- **Live preview** — Compact chip view or full timeline showing dates, repost numbers, and calculated prices
- **Validation warnings** — Alerts when reduction is ineffective due to rounding or config issues


## Multi-User & Authentication

- **JWT-based auth** — 15-minute access tokens + httpOnly refresh cookies; silent renewal keeps sessions alive without re-login
- **"Stay signed in"** — Optional 30-day persistent session via httpOnly refresh cookie; without it the session ends when the browser closes
- **Role system** — Admin (full access) and User (personal workspace only)
- **Workspace isolation** — Each user gets their own ads, config, templates, schedules, and browser profile
- **Invite system** — Admin generates invite links (7-day expiry) for registration
- **User management** — Admin can edit roles, reset passwords, delete users
- **Password change** — Signs out all other devices and removes their push subscriptions
- **Rate limiting** — Login, registration, and setup endpoints are rate-limited per client IP (taken from the `X-Forwarded-For` entry added by the bundled nginx; behind an extra reverse proxy set `TRUSTED_PROXY_HOPS=2`, otherwise all clients share one limit). `TRUSTED_PROXY_HOPS=0` (app without nginx in front, set only by the install script's emergency fallback) is not supported for normal operation: the app then cannot see client IPs, so all clients share one limit and failed logins from anyone can lock everyone out for a while — keep a proxy in front
- **Security headers** — CSP (incl. `base-uri`, `form-action`, `object-src`), HSTS, X-Frame-Options, Cross-Origin-Resource-Policy; no server or framework version in the response headers

## Templates

- **Save as template** — Turn any ad into a reusable template with one click
- **Template CRUD** — Create, edit, delete templates with slug-based naming
- **Quick creation** — Create new ads pre-filled from template values (title, description, category, price, shipping)

## Dashboard & Analytics

- **Widget board** — „Anpassen“ arranges the dashboard per user: a library with one card per widget (some in two looks), sizes S/M/L (the size decides what a widget shows on every device, a narrow cell only rearranges it), drag & drop, ↑/↓, two widgets stacked in one cell and „Zurücksetzen“ to the standard arrangement; stored on the server, so it follows the user across devices
- **Sales value** — Sum of the current prices of the active and reserved ads (drafts, orphaned, deactivated and expired ads stay out; a note says how many), with the sum of the listed prices struck through when price reductions lowered it; a hint counter and live counts: online (from the last sync, "–" without one; opens the ad list with the same number), watchlist, unread messages, active price reductions
- **KPI tiles** — Jobs running or waiting (jobs per day, last 7 days), expiring within 7 days (expiries per day ahead), active price reductions with the average drop below the original price, and total views (views per day, change versus the previous 7 days)
- **Heute bearbeiten** — Work list of ads that need attention next, each linking to the editor
- **Nächste 7 Tage** — Week plan of republications, price reductions and expiry dates; a day opens a dialog with all its ads (inactive ads excluded)
- **Preisprojektion** — Projected sales value of the ads with auto price reduction over a selectable number of days; arrow keys step through the single days
- **Charts** — Category treemap by value, views per weekday, conversion bars (views → watchlist → inquiries), average bot job duration per command, top ads by views, category counts, status donut
- **Daily totals** — "Aufrufe, Merkliste, Nachrichten" per day over the last 30 days, as a chart or stacked bars
- **Alter gegen Interesse** — Every ad a point: age against interest; red marks ads with no movement for 7 days
- **Preis gegen Aufrufe** — Every ad a point: price against views per day; red marks expensive ads hardly viewed
- **Preis gegenüber Kleinanzeigen-Vorschlag** — How far each ad's price sits above or below Kleinanzeigen's recommendation
- **Kontingent** — Free-listing quota card (see [Ad Quota](#ad-quota-free-listings))
- **Anzeigen auf Kleinanzeigen** — Per-ad status, views and runtime in a sortable, searchable table; a row opens the last 14 days
- **Repost rounds** — An ad that was reposted shows an "N×" badge with the figures summed over all its rounds. Tapping its row opens a round table above the 14-day list: one line per round with its period (the open round as "(online)") and its Nachr., Aufrufe and Merkliste, then a bold "Gesamt" line. Each reposted id counts from 0, so the rounds are listed separately and added up. Ads that are gone for good stay in the table with their last title and the badge „Gelöscht“; if they were reposted, their row opens the round table too (no 14-day list)
- **Repost line in the 14-day list** — The list follows the ad across its reposts (the days of the old ids included, newest round wins on a shared day). A full-width line „neu eingestellt“ marks the day of each repost; the counters start at 0 again after it. Narrow cells show the short form and short column heads; the round table and the 14-day list share the width and columns of the visible table
- **Top Anzeigen with deleted ads** — Ads that are gone for good are ranked by their chain's views with their last title, a muted bar and the badge „Gelöscht“ under the title (no link); they are matched by ad id, never by title
- **Dein Konto bei Kleinanzeigen** — Reputation with stars and review count, TOP badge, tiles for ads, online, reply rate and reply speed, personal badges as star pills, member since and followers in the footer; without service reviews the rating shows a dash and "Keine Bewertungen" instead of zero stars
- **Ruf über die Zeit** — Reviews and followers of your Kleinanzeigen account, one value per day, in three looks (curve, figures, weekly bars; S/M/L, range selectable); the history grows from the day the app first reads the profile
- **Wann schreiben Käufer?** — Heatmap of buyer-sent message times by weekday and three-hour slot, the busiest day and time underneath

KPI tiles, price projection and charts count the same ads as the sales value; the work list, week plan and status donut show every ad.

## Messaging

- **Inbox** — Conversation list and chat side by side (mobile-optimized); filters "Alle", "Ungelesen", "KI-Review"; ad photo and ad menu per conversation
- **Real-time chat** — Send and receive messages with optimistic rendering (instant feedback)
- **AI auto-responder** — Automatic or review-mode reply generation via LLM (OpenRouter)
- **AI mode switch** — Pill next to "Nachrichten" in the header: "Aus", "Abwesenheitsnotiz", "Review", "Automatisch"
- **Out-of-office note** — Fixed away message sent once per conversation while you're on vacation (no API key required)
- **AI message tracking** — AI-sent messages shown with purple bubble and icon to distinguish from manual messages
- **Escalation detection** — Custom keywords (in any unanswered buyer message, not only the last one) and scheduling requests trigger manual review
- **Escalation keywords** — Separate several with a comma or a line break; upper and lower case do not matter
- **While the browser is busy** — During a bot run or with the login window open the inbox shows "Messaging nicht verfügbar" and loads by itself afterwards; "Login-Fenster schließen" ends the login window
- **Pending review** — Edit, approve, or reject AI-generated replies before sending
- **Anti-bot detection** — Random response delays (30–120s) and poll jitter (20–35s)
- **Reply protection** — Limits for automatic replies (default 30 per hour and 10 per conversation), automatic re-login off by default and capped at 3 logins per day; the responder pauses when a limit is hit, "Limit aufheben" lifts the hourly limit

## Account (Profile)

Per-user settings (each user in multi-user mode has their own):

- **Login credentials** — kleinanzeigen.de username/password
- **Contact defaults** — Name, phone, address, zip/location with PLZ autocomplete
- **Ad defaults** — Type, price type, shipping type, direct sell
- **Republication & price reduction** — Repost interval (default: 7 days) and auto price reduction
- **Description prefix/suffix** — Text prepended/appended to all ad descriptions
- **AI messaging** — Mode (off / out-of-office / review / auto), out-of-office note, escalation keywords, availability, personality, custom rules
- **Notifications** — Saved at once, per device: kinds of notifications, quiet hours, icon number, device list — see [App (PWA)](app.md#app-pwa)
- **App on this device** — Installation status, offline drafts, storage and the feature list of this device (✓ / ✗ with reason)
- **Datenspeicher** — Shows how much space your own history occupies and deletes it with „Verlauf löschen“ (typed confirmation; ads and settings stay)
- **Other Kleinanzeigen account** — When another account is seen, a dialog asks whether the stored history continues with the new account („Fortsetzen“), starts empty („Neu beginnen“, asks again because it deletes the history) or waits („Später“); the history is paused until you decide
- **Danger zone** — Deletes every ad your Kleinanzeigen account lists online, also ads without a local file (bot ≥ #1414, `delete --ads=online-all`); only after typing „ALLE LÖSCHEN“. Local ad files stay; the deleted ads then show as "Verwaist"

## Settings (Global, admin only)

Bot-wide settings that apply to all workspaces:

- **Publishing / deleting / download** — Default behavior for the `publish`, `delete`, and `download` commands
- **Browser mode** — Auto / always headless / always visible (VNC) — see [Browser Mode & Live View](#browser-mode--live-view). Changing the mode resets what Auto has learned
- **Timeout factor** — Multiplier for the bot's timeouts on slow hosts
- **AI** — OpenRouter API key with the model choice beside it, and prompt templates for AI ad generation (shared across all workspaces). An empty answer from a model with thinking mode is retried once with more room; otherwise the error asks for a model without it
- **Datenspeicher** — How long each kind of history stays (retention periods), what every user occupies, „Jetzt aufräumen“ and „Verlauf löschen“ per user or for all users (typed confirmation). The daily cleanup runs at 03:30. Under „Über“ the app warns about low disk space (< 500 MB) and about store problems (unfinished hand-over of old files, damaged data, failed writes, unreliable file locks)



## Browser Extensions (CDP Injection)

Chrome extensions don't work with the bot's automation library (nodriver sets `--test-type` which disables extension loading). As a workaround, JavaScript fixes are injected directly via Chrome DevTools Protocol.

**How it works:** When the bot starts Chrome, the runner detects the CDP WebSocket port from the bot output and injects all enabled scripts via `Page.addScriptToEvaluateOnNewDocument`. Scripts run on every page navigation automatically.

**Configuration** (`extensions.yaml`):
```yaml
extensions:
  - name: Shipping Dialog Fix
    file: shipping-dialog-fix.js
    enabled: true        # set to false to disable
    description: Fixes shipping dialog selectors
```

**Adding a new script:** Place a `.js` file in `extensions/` and add an entry to `extensions.yaml`. **Removing:** Delete the entry and the file, or set `enabled: false`.

If `extensions.yaml` or the `extensions/` directory don't exist, the system is completely inactive and the bot runs normally.
