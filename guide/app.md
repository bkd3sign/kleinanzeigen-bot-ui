# App (PWA)

[← README](../README.md)

- [Install the app](#install-the-app)
- [Notifications](#notifications)
- [Ads from the phone](#ads-from-the-phone)
- [Offline](#offline)
- [Photos & gallery](#photos--gallery)
- [Works like an app](#works-like-an-app)
- [Security & privacy](#security--privacy)
- [What do I need?](#what-do-i-need)

---

Put the GUI on your home screen or in your dock and it behaves like an app: it tells you when the bot needs you, you create ads from your phone's camera, and you can write a draft with no signal. Everything below is optional — the GUI works in a plain browser exactly as before.

**How to read the tables:** `✓` works on plain HTTP in your home network · `HTTPS` needs a secure address (see [What do I need?](#what-do-i-need)) · `HTTPS + app` also needs the installed app · `–` not available on that device (the alternative is named). Where your device stands is shown live under „Profil“ → „App auf diesem Gerät“ → „Funktionen auf diesem Gerät“, and in „Über“ as „App-Modus“.

## Install the app

Start Kleinanzeigen Bot UI from the home screen, the Dock or the Start menu — in its own window, without a browser bar, with its own icon (the „I<“ logo, white on orange). From the second day of use a small hint offers the installation („Installieren“ / „So geht's“); „Später“ hides it for 14 days, „Nicht mehr anzeigen“ for good.

| | Android | iPhone | Desktop Chrome / Edge | Desktop Safari |
|---|---|---|---|---|
| Install as app | HTTPS | HTTPS | HTTPS | HTTPS |
| Shortcuts on the icon: „Neue Anzeige“, „Nachrichten“, „Jobs“ (opens „Logs & Verlauf“) | HTTPS + app | – | – | – |

**Install steps**

- **Android (Chrome):** menu → „App installieren“ (or „Installieren“ in the hint card).
- **iPhone / iPad (Safari):** „Teilen“ → „Zum Home-Bildschirm“. Open Kleinanzeigen Bot UI from the home screen afterwards — notifications and the icon number only work there (iOS 16.4 or newer).
- **Desktop Chrome / Edge:** install icon in the address bar, or „Installieren“ in the hint card at the bottom right.
- **Desktop Safari (macOS):** „Ablage“ → „Zum Dock hinzufügen“.

## Notifications

„Bot braucht dich“ on the lock screen: when a bot run waits for an MFA code or a login, your phone or computer rings even when Kleinanzeigen Bot UI is closed. A tap opens „Logs & Verlauf“ with the job list. Further notifications: a failed job, a scheduled run that was skipped (full quota, ads that cost fees), an AI reply waiting for your approval, ads about to expire, new messages, a lost messaging connection. „Job abgeschlossen“ is off by default; admins also get „GUI-Update verfügbar“ (on by default) and — with several users — can switch on „Fehler und Eingriffe anderer Nutzer“.

| | Android | iPhone | Desktop Chrome / Edge | Desktop Safari |
|---|---|---|---|---|
| Notifications with the app closed | HTTPS | HTTPS + app | HTTPS | HTTPS |
| Number on the app icon (unread messages, AI replies to approve, bot needs you) | HTTPS + app (dot) | HTTPS + app | HTTPS + app | HTTPS + app, if Safari offers it |

Set it up under „Profil“ → „Benachrichtigungen“, per device: switch each kind on or off, „Ruhezeiten“ (then only MFA, login and publish stops get through; the quota pushes wait until they end), „Kontingent-Warnung“ (off by default; then „Warnen ab“ 80 / 90 / 95 / 100 % of the free ads), what the icon number counts, „Testbenachrichtigung senden“, and the list of your devices with „Entfernen“. Changes apply at once, there is no „Speichern“. When the browser renews a device's subscription on its own, that device keeps its choices (kinds, „Ruhezeiten“, „Kontingent-Warnung“, icon number).

## Ads from the phone

Take the photos, share them to Kleinanzeigen Bot UI and finish the ad: pick „Mit KI erstellen“ (when AI is set up) or „Selbst ausfüllen“ and the photos are already in the form. A share takes images only (other files are ignored) and at most 20 photos per ad. In the form, „Foto aufnehmen“ shoots several pictures in a row; a photo you copied can be pasted straight into the gallery.

| | Android | iPhone | Desktop Chrome / Edge | Desktop Safari |
|---|---|---|---|---|
| Share photos and text to Kleinanzeigen Bot UI (gallery → „Teilen“) | HTTPS + app | – (paste instead) | – | – |
| Take photos in the form | ✓ camera app, HTTPS: several shots | ✓ camera app, HTTPS: several shots | HTTPS (webcam) | HTTPS (webcam) |
| Paste a copied photo | ✓ | ✓ (hold → „Einfügen“) | ✓ | ✓ |
| Share an ad link („Teilen“ in the ad menu) | HTTPS | HTTPS | HTTPS, where the system has a share menu (else the link is copied) | HTTPS, where the system has a share menu (else the link is copied) |

## Offline

No signal on the train? „Keine Verbindung – Offline-Entwurf anlegen“ opens the ad form without a server: the same cards as „Neue Anzeige“ (offer/wanted, title, category with its attributes, price, description, shipping and package sizes, location and contact, prefix/suffix, republication and price reduction) plus photos from the camera or gallery. Only what needs the server is left out (AI and Kleinanzeigen suggestions, price comparison, fees). The category tree is loaded in the background whenever the page is opened online („Kategorien offline verfügbar ✓“); without it the category is chosen when the draft is adopted. What Kleinanzeigen still needs is listed as a hint, never as a block. Once you are online again the draft is uploaded and appears above the ad list as „Offline“, where „Übernehmen“ turns it into a normal ad with every field prefilled. Kleinanzeigen Bot UI also opens without a connection and offers „Neu laden“ when a new version is ready.

Photos missing after the upload? The draft says „N von M Fotos angekommen“ and can still be taken over.

| | Android | iPhone | Desktop Chrome / Edge | Desktop Safari |
|---|---|---|---|---|
| Offline start, offline drafts, update hint | HTTPS | HTTPS (Safari may delete drafts after about 7 days without use — installed app: no) | HTTPS | HTTPS |
| Upload with the app closed | HTTPS | – (at the next app start, or „Jetzt hochladen“) | HTTPS | – (at the next app start, or „Jetzt hochladen“) |

Logging out with drafts not yet uploaded asks whether to upload or delete them.

## Photos & gallery

Phone photos are scaled to 2048 px and re-saved as JPEG (location data removed), up to 20 per ad, one after another so many large shots don't overload the browser. HEIC is converted where the device can read it, otherwise the message asks for a JPG. Lists and cards load small preview images; the full image opens in the preview. Pinch, double-tap and swipe work in the preview, long-press reorders the gallery — and there are buttons for everything: „Vergrößern“ / „Verkleinern“ and „Nach links verschieben“ / „Nach rechts verschieben“.

| | Android | iPhone | Desktop Chrome / Edge | Desktop Safari |
|---|---|---|---|---|
| Smaller previews when the device asks for less data | ✓ | – | ✓ | – |

## Works like an app

On phones a tab bar sits at the bottom: „Anzeigen“, „Dashboard“, „+“ (new ad), „Nachrichten“, „System“ (menu).

Content stays clear of the notch and the home bar, there is no rubber-band scrolling, „Neu laden“ in the header replaces pull-to-refresh, and the status bar follows the theme switch in the header („Light-Mode“ → „Dark-Mode“ → „System“; „System“ follows the device setting live, and the browser tab icon follows the chosen theme). Leaving „Neue Anzeige“, „Anzeige bearbeiten“ or the AI page with unsaved input asks „Änderungen verwerfen?“ — also for the back gesture and for „Neu laden“ from the update hint. During a VNC login or an MFA entry the screen stays on.

| | Android | iPhone | Desktop Chrome / Edge | Desktop Safari |
|---|---|---|---|---|
| Smooth page transitions | ✓ | ✓ (iOS 18+) | ✓ | ✓ (Safari 18+) |
| Screen stays on during VNC login / MFA | HTTPS | HTTPS | HTTPS | HTTPS |
| Short vibration on success and error (touch devices that can vibrate) | ✓ | – | – | – |

## Security & privacy

- **Notifications carry no names, ad titles or message texts** — only things like „Bot braucht dich“, a bot command, or „2 ungelesene Nachrichten“. They travel encrypted through the push service of the browser vendor (Apple, Google, Microsoft or Mozilla). Admins with several users additionally see the other user's display name in „Fehler und Eingriffe anderer Nutzer“.
- **Every notification belongs to one user on one device.** Logging out switches the device's notifications off; if someone else signs in on the same device, your notifications do not reach it. Changing your password (or an admin reset) switches off the notifications of all your devices until you switch them on again — handy when a phone is lost.
- **Offline drafts stay on the device** until they are uploaded, and are invisible to other users of that device.
- **Notifications are the only app feature that contacts an outside service** — the push service of the device's browser vendor (Apple, Google, Microsoft or Mozilla). Installation, offline drafts and the photo features run entirely between your device and your server.

## What do I need?

- **HTTPS for most features.** Browsers only allow installation, notifications, offline use and the share menu on a secure address (`https://…`; `localhost` counts as secure). At home over `http://<ip>:3737` the GUI runs as before, and everything marked `✓` works; „Profil“ then explains what is missing. To get HTTPS, put Kleinanzeigen Bot UI behind a reverse proxy with a certificate (nginx, Caddy, Traefik) and set `COOKIE_SECURE=true` — see [Option A](deployment.md#option-a--docker-pre-built-image-easiest) and [Option C](deployment.md#option-c--linux--lxc-without-docker).
- **A current browser:** Chrome / Edge, Safari (iPhone with iOS 16.4 or newer for notifications). Desktop Firefox runs the GUI but cannot install it as an app.
- **Limits to know about:**
  - After a server restart, notifications about new messages only resume once you have opened „Nachrichten“ again.
  - The number on the icon updates with the next notification or when you open the app on that device — on the iPhone it stays until then.
  - A messaging-session MFA (the overlay while reading messages) sends no notification; MFA of a bot run does.
  - iPhone: no sharing photos to Kleinanzeigen Bot UI (paste them instead), no vibration, and uploads of offline drafts happen at the next app start.
- **Admins:** switching features off and the files to back up are described under [Option A](deployment.md#option-a--docker-pre-built-image-easiest) and [Option C](deployment.md#option-c--linux--lxc-without-docker).
