# Handballteck

![Node](https://img.shields.io/badge/node-%3E%3D26-brightgreen) ![Fastify](https://img.shields.io/badge/fastify-5-black) ![SQLite](https://img.shields.io/badge/sqlite-better--sqlite3-blue) ![License](https://img.shields.io/badge/license-MIT-lightgrey)

Follow the handball teams of one club from [handball.net](https://www.handball.net): a public
microsite in the club's colours, a Telegram bot, browser push, a calendar subscription
and an RSS feed — in one container, without an account for anyone who just wants to
know when the next match is.

This service was carved out of [Todoteck](https://github.com/Fauteck/todo) on
2026-09-28; Wiki „Handball-Verfolgung (handball.net)“ in the llm-wiki tells the story and the reasoning
behind every feature (§8 covers the split). Since 2026-11-29 there is no interface to
Todoteck any more.

## Feature overview

| Feature | What it does |
|---|---|
| Fetch | Once per calendar day: season, schedule, standings (with per-matchday history), roster, logos, opponent form. On match day: follow-up from throw-off + 45 min until the final score, then the standings, retried with growing gaps (at most six attempts a day) until they include the result; failed standings, roster or opponent fetches are retried the same day; while a match runs, the live tick fetches its events every tick and its lineup with player stats at most every 2 min. Backfill of lineups, logos, event lists and match reports in small batches per tick. |
| Microsite | `/<team-id>/` — next match with opponent profile, last result, standings with trend arrows, schedule with match timelines (every row and calendar day opens the match page), season chart, squad with player names and season scorers (as text next to the shareable images). If nothing arrived from handball.net for a team for more than 36 hours, its pages, the start page and the board say so above the next match (not in the hall monitor, and not while handball.net answers but has no schedule for the new season yet). The note about the live view appears from 24 hours before throw-off; without a scheduled match the start page points to the standings and the notifications instead. In matches the club's own teams appear under their label from `/settings` (also as opponent of another own team); bot and its calendar keep the club name. Five group boxes at the top (Herren, Damen, Jugend männlich, Jugend weiblich, Kinder) open the teams of the club; title and logo lead to the start page; a button switches the colour scheme (auto → light → dark, remembered per browser). Live countdown (to the second in the last hour), **live mode** (the page refreshes itself every 15 s while a match runs, slows down when the server asks for it and says how old its score is when updates stall, shows a silent goal toast with vibration and a full ticker with goals and the scorer — the name from the squad, otherwise the back number — plus suspensions, warnings and disqualifications; timeouts (counted 1/3 per team), missed 7 m, kick-off and half-time markers, 7 m goals, „Ausgleich“/„Führung“/runs from three goals, the own team as the club's short name („Wölfe“), a game clock that counts on for up to five minutes after the last event („ca.“), a power-play/short-handed line from the suspensions, a „Nur Tore“ filter remembered per device, and an aria-live announcement of the latest event; three tabs without script (radio buttons, `:has()`) — Ticker, Aufstellung (the own team with goals, 7 m scored/attempts and 2-minute suspensions, counted from the ticker as well so both agree) and Spielinfo (throw-off, half-time, timeouts, competition, venue with route links) — whose choice survives the refresh; the line-up already from five minutes before throw-off; for one hour after the final whistle a summary (final score, half-time, top scorers, the match in sentences, the whole ticker) in place of „Nächstes Spiel“; on the start page each live match with its latest event, two columns on wide screens; handball.net as a text link in the status line; scores read home:away throughout, the home team on the left; vibration can be switched off and, on the start page, single matches muted, both remembered per browser), a **match page** per match, valid before, during (live) and after it (`/<team-id>/spiel/<match-id>`: date and throw-off as the heading and a button for the team's notifications or, without push, its calendar before the match; score, half-time, preview or final-score image, timeline, goal sequence, scorers), schedule filter (home/away/upcoming/played) with a jump to the next match, collapsible "Team-Infos nicht verpassen" tiles ("Alle Infos nicht verpassen" on the start page) that remember their state (push bell, Telegram, `webcal://` subscription, RSS feed), goal-scorer progression chart, installable PWA, one app per team named after the team (icons, shortcuts, offline fallback of the last loaded page; an install icon with the browser's install prompt or the iOS steps, `?installieren=1` opens it directly). Style and script are separate routes with a content hash in the URL (cacheable for a year) and an ETag. No inline JavaScript (CSP). |
| Telegram bot | Match-day morning greeting (from 08:00, at least 4 h before throw-off, for chats that want announcements), announcement (lead time per chat), lineup, half-time, final score as an animated card (button „Spielseite“ opens the own match page, „handball.net“ the source), postponements, season card (no match report since 2026-11-29); commands `/spiele` `/ergebnisse` `/tabelle` `/kader` `/torjaeger` `/spieler` `/saison` `/rekorde` `/live` `/kalender` `/halle` `/erinnerung` `/modus` `/teams` `/feedback`; inline mode; groups; admin chats with `/status`, `/rundruf`, `/erledigt`. **`/teams`** lets every subscriber pick which teams of the club they follow — messages and commands are filtered accordingly. `/start` answers with a short greeting and the next step, the command list comes only with `/hilfe`. A new chat starts with no team and is asked first (with more than one team configured); chats from before keep following all. |
| Browser push | Subscriptions per team or, from the start page, for the whole club (home games only, plus a Thursday evening preview „Dieses Wochenende: N Heimspiele“ without venue). The subscriber ticks the topics (announcement with lead time, half-time, final score, changes; preview for the club); the confirmation push names them. One subscription per device. Capped by `SITE_PUSH_MAX`, same events and texts as the bot, dead subscriptions removed on 404/410/403; a win vibrates like a goal celebration. Topics are stored in `handball_site_subscription.topics` (migration 0005); rows without it fall back to the old mode. |
| Source checks | Concurrent requests for the same path are coalesced, a shared league table is fetched once per run, and the three core responses (season, matches, standings) are shape-checked with zod — a changed format fails loudly (`HandballEmptyError`) instead of producing wrong numbers. `/healthz` reports the state of the fetch (last success, failures, request counters) without error text. |
| Settings page | `/settings` (one admin account from the environment, optionally on its own port): teams, colours, fetch intervals, Telegram switches, microsite texts and switches, a status view, a change log and an `.env` export. See *Settings page*. |
| Operator alerts | Fetch failures (auth immediately, transient from the third run) and a suspected time-zone misreading go to the admin chats once per state. |

## Architecture

```text
 handball.net ──fetch (daily + match day)──▶ ┌────────────────────────────┐
                                             │ Handballteck (Fastify)     │
 Telegram ◀──webhook / sendMessage──────────▶│  SQLite (data/handballteck │
                                             │  .db, WAL)                 │
 Browsers ◀──/<team>/ (HTML, PNG, ICS, RSS)──│  sharp renders SVG → PNG   │
          ◀──Web Push (VAPID)────────────────│  scheduler every 15 min    │
                                             └────────────────────────────┘
```

All state is one SQLite file under `DATA_DIR`. Configuration is the environment plus the settings page `/settings`: what is saved there wins over the environment (see *Settings page*).

## Prerequisites

- Node.js 26 (local) or Docker
- A public `https://` address for the Telegram webhook and the microsite
- Optional: a bot token from BotFather

## Installation / Quick start

```bash
cp .env.example .env        # fill in TEAM_IDS, PUBLIC_URL, tokens
docker compose up --build   # http://localhost:3010/ — local development only
# Linux with Docker Engine, before the first start (the container runs as uid 100, gid 101):
#   mkdir -p data && sudo chown 100:101 data
```

Production runs the published image `ghcr.io/fauteck/handballteck` (see *Versioning*) on the
club's own VPS under `https://app.woelfe-voreifel.de`, behind Caddy, with Docker Compose.
Files, setup, updates, backup and rollback: [`deploy/vps/`](deploy/vps/README.md).

Local development without Docker:

```bash
npm install
npm run dev                 # tsx watch, http://localhost:3000/
npm test
```

## Reverse proxy setup

The microsite uses relative links only. To serve it under its own domain, proxy the
domain root to this container and set `SITE_URL=https://woelfe.example.de` so that
`webcal://`, the feed and the Open Graph preview point there. Team pages are then
`https://woelfe.example.de/<team-id>/`; the domain root is the start page with all teams.
Set `TRUST_PROXY` to the addresses (IP or CIDR, comma separated) of the proxies in front of the service. Empty trusts none: behind a proxy all clients then share one rate-limit bucket, so a single client can lock everyone out of the page; the service logs a warning once when it sees `X-Forwarded-For` without `TRUST_PROXY`. Never trust all: a client could forge its address with `X-Forwarded-For` and bypass every limit. A hop count is not an option — Fastify ≥ 5.12 ignores it and trusts no proxy.

## Settings page

`/settings` edits part of the configuration without a redeploy. It is off until
`ADMIN_PASSWORD` (at least 12 characters) is set; until then every address below it answers 404.

| Variable | Default | Meaning |
|---|---|---|
| `ADMIN_USER` | `admin` | Name of the single admin account. |
| `ADMIN_PASSWORD` | – (page off) | Its password, from the environment only. |
| `ADMIN_PORT` | – | Serve `/settings` on its own port instead of the public one (keep that port off the reverse proxy); the public port then no longer answers `/settings`. |

- **Precedence:** the page wins over the environment, the environment over the default. Each
  field shows its source; "Auf die Umgebung zurücksetzen" removes the saved value. A saved
  empty value hides the environment on purpose. Values live in `settings` as `cfg.<NAME>`.
- **On the page:** `TEAM_IDS`, `CLUB_TEAM_IDS`, `CLUB_NAME`, the three colours, `SYNC_INTERVAL_MS`,
  `SYNC_LIVE_INTERVAL_MS`, `TELEGRAM_INVITE_CODE`, `TELEGRAM_ADMIN_CHAT_IDS`, `BOT_AUTO_DESCRIPTION`,
  `SITE_ENABLED`, `SITE_PUSH_MAX`, `SITE_URL`, `SITE_IMPRINT_URL`, `SITE_PRIVACY_URL`,
  `SITE_PREVIEW_TOKEN`, `CLUBDESK_URL`, `CLUBDESK_TEAMS`, `SITE_PHOTOS`, `TEAM_GROUPS`, `CLUB_LOGO_TEAMS` (the last four inside the team rows of `TEAM_IDS`, which the page groups by area).
- **Environment only:** `PUBLIC_URL`, `PORT`, `TRUST_PROXY`, `DATA_DIR`, `DATABASE_PATH`, `SQLITE_JOURNAL_MODE`,
  `LOG_LEVEL`, `SITE_FRAME_ANCESTORS`, `TELEGRAM_BOT_TOKEN`, `VAPID_*` and the `ADMIN_*` account.
  The page only shows whether the secrets are set. The bot token already runs through the same lookup, so
  moving it onto the page later is a registry entry, not a rewrite.
- **Editing:** changes collect until "Speichern …" (bottom bar, Ctrl/Cmd+S), which first lists every change
  (old → new) for confirmation; they survive tab switches, "Verwerfen" drops them, leaving the page asks first.
  Fields are checked live with the server's own validators (`/settings/api/check`, nothing saved). A team id is
  looked up on handball.net (name and league, cached an hour); team rows sort by drag or ↑/↓, removing one can be
  undone, and each saved team has its own preview link. The colours show a preview and a WCAG contrast check.
  Telegram shows the invite link with a QR code, a test message to the admin chats and a picker for admin chats
  from the subscribers; the microsite tab sends a test push to the current browser (service worker
  `/settings/sw.js`, the subscription is not stored). The status tab refreshes every 30 s, waits for the result
  of "Jetzt abrufen", and the change log can be filtered, paged and restore an old value as a pending change.
- **Applying:** most values act immediately. Teams, club name and ClubDesk start a fetch; the intervals apply
  from the next tick. Every change is logged in `settings_audit` (secrets masked). "Als .env exportieren"
  gives the effective values without secrets, to copy into the server's `.env`.
- **Security:** sessions in memory (8 h, ended after 60 minutes without activity — background refreshes with
  `X-Hintergrund: 1` do not count —, lost on restart, "Überall abmelden" ends all), cookie `HttpOnly; SameSite=Strict; Path=/settings`
  (`Secure` on https), JSON-only writes with `X-CSRF-Token` and an Origin check, login limited to 5 per minute and
  per address, constant-time comparison, `no-store`, `noindex`, no inline JavaScript. Ten failed logins within
  ten minutes lock that sender (an address, for IPv6 its /64) for 15 minutes; 20 failed logins from at least five
  senders lock the login for everyone for 15 minutes. A forgotten password or
  a wrong value is repaired in the environment: remove `ADMIN_PASSWORD`/change it and redeploy; saved values
  are reset on the page or by deleting the `cfg.*` rows.

## Configuration

See `.env.example` for every variable with its default. Values saved on the settings page override these. The important ones:

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:3000` | External address of this service (webhook, page links). |
| `TEAM_IDS` | – | Team IDs from handball.net, comma separated, optionally `id=Name`. Without a name the team switcher derives one from league and team name (`1. Herren`, `mB-Jugend`). The page groups the teams in two levels — Herren · Damen · Jugend männlich · Jugend weiblich · Kinder on top, the teams of that group below — from the competition (or the name given here: `wC-Jugend`, `2. Damen`). |
| `TEAM_GROUPS` | – (read from competition and name) | Area per team when the automatic one is wrong: `96254=jungen,75796=herren` (`herren`, `frauen`, `jungen`, `maedchen`, `kinder`). Edited per team row on `/settings`. |
| `CLUB_TEAM_IDS` | – | Team IDs not in `TEAM_IDS` (e.g. a club team met as an opponent) that handball.net still lists under their original club: shown everywhere (page, images, bot) as `CLUB_NAME`. Teams in `TEAM_IDS` get the club name anyway. A trailing Roman numeral of the source name (`… II`) is kept. |
| `CLUB_NAME` | `HSG Wölfe Voreifel` | The club's name everywhere (page, push, feed, images, bot) for the own teams (`TEAM_IDS`) and for `CLUB_TEAM_IDS`, whatever handball.net calls them. A trailing Roman numeral of the source name (`… II`) is kept. |
| `CLUB_LOGO_TEAMS` | – | Team IDs whose images and page show the club logo instead of the handball.net logo (or the initials) — e.g. youth teams of a joint team listed under the partner club. The club logo is the one of the first team in `TEAM_IDS` (then `CLUB_TEAM_IDS`) not listed here that has one. Edited per team row on `/settings`. |
| `PRIMARY_COLOR` / `SECONDARY_COLOR` / `ACCENT_COLOR` | club default | Palette of images and page, `#rrggbb`. |
| `SYNC_INTERVAL_MS` | `900000` | Tick of the scheduler, minimum 5 min. |
| `SYNC_LIVE_INTERVAL_MS` | `60000` | Tick while a match is live (min 20 s, `0` = off); also polls from 5 minutes before kick-off instead of kick-off + 45 min. Each tick stores score, game clock and the latest goals; the page replaces „Nächstes Spiel“ by a live view and updates itself every 15 s. |
| `SITE_PUSH_MAX` | `2000` | Maximum number of browser push subscriptions; the subscribe route answers 503 above it. |
| `TELEGRAM_BOT_TOKEN` | – | Enables the bot. |
| `TELEGRAM_INVITE_CODE` | – | Restricts `/start` to invitees. |
| `TELEGRAM_ADMIN_CHAT_IDS` | – | Operator chats (status, broadcast, feedback, alerts). In a listed group, only members whose own ID is listed too may use the operator commands. |
| `BOT_AUTO_DESCRIPTION` | `true` | Keep the bot's profile texts in sync with standings and next match. |
| `SITE_ENABLED` | `true` | Serve the microsite. |
| `SITE_URL` | – | Root under which a proxy serves the pages. |
| `SITE_FRAME_ANCESTORS` | – (none) | https origins allowed to embed the microsite in an iframe (the club website), comma-separated, e.g. `https://woelfe-voreifel.de,https://www.woelfe-voreifel.de` (with and without `www` are two origins). Set: the CSP carries `frame-ancestors 'self' <origins>` and `X-Frame-Options` is dropped (it knows no list of origins). Empty: `frame-ancestors 'none'` plus `X-Frame-Options: SAMEORIGIN`. For testing only, a single `*` lets any site embed the microsite (`frame-ancestors *`; the service logs a warning at start) — replace it with the club's origins afterwards. A leading wildcard covers all subdomains (`https://*.example.com`). `/settings` and the Telegram webhook can never be framed. Read at start: restart the container after a change. Append `?kompakt=1` to the embedded URL: the page then drops logo and club name from its header, since the club site shows them already; `&farbe=dunkel` or `&farbe=hell` fixes the colour scheme. The block to paste into the club site, with the script that sizes the frame to its content, is under „Embedding in the club website“ below. Browsers never offer to install a page inside an iframe, so the embedded page shows an install icon that opens the full page in a new tab with `?installieren=1`; a `sandbox` on the iframe needs `allow-popups allow-popups-to-escape-sandbox` for that. The same goes for the bell: browsers block the notification permission prompt inside a foreign iframe, so there the bell opens the full page in a new tab with `?benachrichtigungen=1`, which shows the notification window right away. The club site can link to `<PUBLIC_URL>/?installieren=1` (or a team's `/<team-id>/?installieren=1`) itself: the page opens with the install window (install button in Chrome/Edge/Samsung, „Teilen → Zum Home-Bildschirm“ steps on iPhone and iPad). The installed app always starts in the full view. |
| `SITE_IMPRINT_URL` / `SITE_PRIVACY_URL` | `https://woelfevoreifel.clubdesk.com/impressum` / `…/datenschutz` | Legal notice and privacy notice linked in the footer of every page (https only): the pages of the club website. |
| `SITE_PREVIEW_TOKEN` | – (off) | Secret (≥ 32 chars) for `/<team>/?vorab=<token>`: the page then also shows what is not public yet (ClubDesk photos). Responses are `private, no-store`; the token is masked in logs. |
| `CLUBDESK_URL` / `CLUBDESK_TEAMS` | – | Club website on ClubDesk and team-id → team-page mapping (`75796=woelfe_1`), or a group on a page of group tiles such as `/spielbetrieb/kinderhandball` (`96254=kinderhandball:1000129`, the number from `c=GD…` of the group's address; such groups always count as youth). On `/settings` the page is picked from a list read from the club website (team pages and groups, cached for ten minutes); a row without a page gets the one matching, still unassigned page as a suggestion, and a row with a page but no released photo is flagged. If the club website does not answer, the field stays a text field into which the group's address can simply be pasted. Daily fetch (and right after a changed release on `/settings`) of the group photo (youth only with a released group photo) and the squad portraits (youth only when released); stored downscaled as JPEG. A page that suddenly lists nobody keeps the stored portraits and is reported to the operator the second time; a failed or empty page is retried after an hour. Always in the preview; public per `SITE_PHOTOS`. |
| `SITE_PHOTOS` | – (preview only) | Which ClubDesk photos a team shows publicly: `75796=mannschaft+spieler,96254=mannschaft` (`mannschaft` = group photo, `spieler` = portraits with names; for youth teams the only way they are fetched at all). Edited per team row on `/settings`. |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` | generated | Web push keys; generated and stored on first use. |
| `DATA_DIR` / `DATABASE_PATH` | `./data` | Where the SQLite file lives. |
| `TRUST_PROXY` | – | Proxy addresses (IP/CIDR list) whose `X-Forwarded-For` is trusted. |

### Embedding in the club website

Allow the club site in `SITE_FRAME_ANCESTORS`, then paste this block into one HTML element of
the club site — iframe, fallback link and script belong together on the same page. Replace
`https://app.woelfe-voreifel.de` (three times) with the address the microsite runs under.
`?kompakt=1` drops logo and club name, `&farbe=dunkel` (or `hell`) fixes the colour scheme
regardless of the visitor's device; both are carried along by every link inside the frame.

```html
<!-- Wölfe live: Rahmen, Ausweichlink und Skript gehören zusammen in denselben HTML-Block. -->
<iframe id="woelfe-live" src="https://app.woelfe-voreifel.de/?kompakt=1&farbe=dunkel"
  title="Wölfe live - Handball im Revier" loading="lazy"
  style="display:block;width:100%;height:1400px;border:0"></iframe>
<p style="text-align:center;font-size:.9em">Die Übersicht lädt nicht? <a href="https://app.woelfe-voreifel.de/" target="_blank" rel="noopener">Wölfe live direkt öffnen</a></p>
<script>
(function () {
  var HERKUNFT = 'https://app.woelfe-voreifel.de'; // Adresse der Microsite, ohne Pfad und ohne Schrägstrich am Ende
  var KOPF = 60; // Höhe einer fest stehenden Kopfleiste der Vereinsseite in Pixeln (ohne: 0)
  var rahmen = document.getElementById('woelfe-live');
  if (!rahmen) return;
  var seiten = 0, geplant = false;
  // Welcher Teil des Rahmens gerade zu sehen ist: Danach richten sich Fenster und Hinweise im Rahmen.
  function sicht() {
    geplant = false;
    var r = rahmen.getBoundingClientRect();
    if (rahmen.contentWindow) rahmen.contentWindow.postMessage({ quelle: 'woelfe-live', typ: 'sicht', oben: Math.max(0, KOPF - r.top), hoehe: Math.max(100, window.innerHeight - KOPF) }, HERKUNFT);
  }
  function planen() { if (!geplant) { geplant = true; requestAnimationFrame(sicht); } }
  window.addEventListener('message', function (ev) {
    var d = ev.data;
    if (ev.origin !== HERKUNFT || ev.source !== rahmen.contentWindow || !d || d.quelle !== 'woelfe-live') return;
    // Die Höhe des Inhalts: Der Rahmen wächst mit, es gibt keinen zweiten Scrollbalken.
    if (d.typ === 'hoehe' && d.hoehe > 0 && d.hoehe < 50000) rahmen.style.height = Math.ceil(d.hoehe) + 'px';
    // Eine neue Seite im Rahmen (nicht die erste): zurück zum Anfang des Rahmens, falls er oben aus dem Bild ist.
    if (d.typ === 'seite') {
      seiten += 1;
      var oben = rahmen.getBoundingClientRect().top;
      if (seiten > 1 && oben < KOPF) window.scrollTo(0, window.pageYOffset + oben - KOPF);
    }
    planen();
  });
  window.addEventListener('scroll', planen, { passive: true });
  window.addEventListener('resize', planen);
})();
</script>
```

Without the script the frame keeps its fixed height and scrolls inside; everything else works.
`src/__tests__/einbettung.e2e.ts` runs this exact block in Chromium.

## API reference

| Route | Auth | Purpose |
|---|---|---|
| `/settings`, `/settings/settings.js`, `/settings/settings.css`, `/settings/sw.js`, `/settings/vorschau`, `/settings/api/*` | admin session (except the page, its two scripts and its style) | Settings page (login, state, save, live check, change log, team lookup, invite QR code, test message and test push, sync, `.env` export, log out everywhere, redirect to the secret preview). 404 without `ADMIN_PASSWORD`. |
| `GET /healthz` | none | Liveness, version, fetch state (`sync`: last success, failures, counters — no error text). |
| `GET /`, `GET /:teamId/…` | none | Microsite (start page `/` „Wölfe live - Handball im Revier“ with home and away games of the coming weekend — in holidays the next weekend with a match —, HTML, match pages `spiel/:matchId`, `app.js`, `sw.js`, manifest, logo, fonts, `bild/*.png` for sharing and `bild/*.webp?b=800\|1200\|1600` for display, `feed.xml`, `kalender.ics` (matches last 90 minutes for Herren, Damen and A-Jugend, 75 for all others; if that changes for a team, its events get a higher SEQUENCE), `push` and `push/status` (whether the server still knows this browser's subscription); at the root `/push` for the club subscription and `/bild/wochenende.png`, the weekend's home games as a shareable image (`/bild/wochenende-vorschau.png`: the same in a fixed 1600×900, the link preview of the start page while there are home games, otherwise the logo); `/tafel/`, the next throw-offs of all teams in time order, weekdays included, with their state (running, finished, postponed, new date) and the group boxes to pick a team — `?monitor=1` turns it into a hall monitor with large type that reloads itself every minute; the start page also shows today's games, the results of the last weekend with a match, and per team place, points as plus:minus („6:4“) and the league). 404 while `SITE_ENABLED=false`. |
| `POST /telegram/webhook/:secret` | path + header secret | Telegram updates. |
| `GET /inline/:art.jpg` | HMAC signature in URL | Images for the bot's inline mode. |

## Database schema

Tables keep their Todoteck names (`handball_team_match`, `handball_standings`,
`handball_bot_*`, `handball_roster`, `handball_match_player`, `handball_match_change`,
`handball_team_logo`, `handball_site_subscription`, `handball_opponent_form`) so the
import is one-to-one, plus `clubdesk_photo` (photos from the club website), `settings` (VAPID keys, `cfg.*` values of the settings page), `settings_audit` (its change log) and `handball_bot_subscriber.team_ids`
(the per-chat team selection). Migrations are the SQL files in `drizzle/`, applied once
each and recorded in `migrations`. Some columns are kept but no longer written:
`handball_site_subscription.user_agent` (emptied by migration 0007), `report_text`, `notified_*`, `previous_fetched_at` and `last_sent_at`.

## Security aspects

- Visitors need no account and get no cookie. One protected surface: `/settings` (admin account from the
  environment, session cookie, CSRF protection; absent without `ADMIN_PASSWORD`, optionally on its own `ADMIN_PORT`).
- The webhook checks a random path and Telegram's secret header; inline images carry a
  signed, expiring URL. Rate limits on every public route: pages allow 150 open tabs
  behind one address in live mode, new images are limited per address and in total (429/503 with `Retry-After`).
- Web Push only goes to the browsers' push services (FCM, Mozilla, WNS, Apple); any
  other endpoint is refused at subscription and dropped at delivery — the server never
  sends to an address a visitor chose.
- Request logs show `/telegram/webhook/***` and `t=***` instead of the secrets.
- CSP forbids inline scripts and inline styles (no `'unsafe-inline'`); script and style are separate routes. The one
  `<style>` block is the fixed one of the error page, allowed by its hash.
- Unknown addresses and errors answer uniformly (`src/lib/fehlerSeite.ts`): a browser gets a small page with a link to
  the start page, everything else JSON. A 5xx never carries the text of the exception; it goes to the log. Logos are fetched
  through `safeFetch` with a host allowlist and stored locally, never hot-linked.
- Player names are shown for all teams, youth included — the club decided so on 2026-10-23 (there is no switch for it any more). Photos of youth teams still need the release per team (`SITE_PHOTOS`).
- Security headers on every response: CSP (scripts only from `'self'`), `nosniff`, `Referrer-Policy: no-referrer`, HSTS, COOP, `Permissions-Policy`. `security.test.ts` pins them and fails for any route that has neither its own rate limit nor a listed reason.
- The `quality` job runs `npm audit` (runtime, high+) and Trivy (lockfile vulnerabilities and committed secrets).
- The page is `noindex` and `robots.txt` disallows everything: it is for sharing, not for finding.

## Outbound connections

Every foreign host the code knows, and why. `src/__tests__/outbound.test.ts` keeps this
table against the code (it runs in `npm test`, so in the `quality` job): a host in a
string with `http://` or `https://` in `src/` or `scripts/` (tests and comments excluded),
or in one of the host allowlists (`PUSH_HOSTS_*` in `lib/ssrf.ts`, `HANDBALL_LOGO_HOSTS`
in `lib/handballNetClient.ts`), needs a row here; a row whose host is gone fails as well.

**Kind** says what happens with the host: *Connection* — the server calls it.
*Link* — the server only builds an address a person clicks later. *Identifier* — a URL
used as a name (XML namespace), never fetched. *Default* — fallback when a variable is
unset. *Browser* — allowed by the CSP, the visitor's browser loads from it (none today:
the CSP allows only `'self'`). A host with several roles lists them comma separated.

| Host | Kind | Purpose | Trigger |
|---|---|---|---|
| `api.telegram.org` | Connection | Bot API: send messages and images, set webhook, commands and profile texts | Telegram bot, only with `TELEGRAM_BOT_TOKEN` |
| `fcm.googleapis.com` | Connection | Web Push to Chrome, Opera, Samsung Internet, Brave (through `web-push`) | Push after a result or a change, only to subscribed browsers |
| `*.push.services.mozilla.com` | Connection | Web Push to Firefox | as above |
| `*.notify.windows.com` | Connection | Web Push to Edge | as above |
| `*.push.apple.com` | Connection | Web Push to Safari | as above |
| `www.handball.net` | Connection, Link | Source: token page and internal API (matches, standings, line-ups), team logos; links to team and match pages | Scheduler tick, live tick, sync button on `/settings` |
| `handball.net` | Connection | Team logos (allowlist of `safeFetchImage`) | Scheduler tick, at most ten logos per run, 30 days cached |
| `handball360.isquad.de` | Connection | Team logos (allowlist of `safeFetchImage`) | as above |
| `localhost` | Default | Fallback for `PUBLIC_URL` | only without `PUBLIC_URL` |
| `woelfevoreifel.clubdesk.com` | Link, Default | Legal notice and privacy notice of the club (`SITE_IMPRINT_URL`, `SITE_PRIVACY_URL`) | Footer of every page |
| `t.me` | Link | Deep link to the bot (invite), share target | Bot, share dialog of the page |
| `wa.me` | Link | Share target | Share dialog of the page |
| `www.facebook.com` | Link | Share target | Share dialog of the page |
| `www.linkedin.com` | Link | Share target | Share dialog of the page |
| `www.google.com` | Link | Route to the venue (Google Maps) | Match page, bot |
| `www.w3.org` | Identifier | SVG namespace of the images | Image rendering |

Not in the table, on purpose:

- **Targets the operator enters.** `CLUBDESK_URL` (the club website, e.g.
  `woelfevoreifel.clubdesk.com`) is set on `/settings` or in the environment, not in the
  code. It is fetched only through `safeFetch` with `allowHost` pinned to that one host:
  DNS resolved, every address checked, the connection bound to the checked address,
  every redirect checked again.
- **Addresses read at runtime.** Push endpoints come from visitors' browsers and are
  accepted only for the push hosts above (`isPushServiceUrl`, at subscription and at
  delivery). Logo URLs come from handball.net's answers and are fetched only from the
  logo hosts above, through `safeFetch`.
- **Inbound callers.** Only Telegram (webhook) calls this service; this service never calls Todoteck.

Adding a host: write the client (addresses from input or foreign answers through
`safeFetch`), add the row here, run `npm test -- outbound`.

## Technology stack

Node 26 · TypeScript · Fastify 5 (`@fastify/helmet`, `@fastify/rate-limit`) · better-sqlite3 + drizzle-orm ·
sharp (SVG → PNG/JPEG/GIF) · web-push · zod · vitest · esbuild.

## Project structure

```text
src/
  index.ts            entry: migrations, server, bot registration, scheduler
  server.ts           Fastify instance, CSP, rate limit, route registration
  config.ts           everything from the environment (plus saved values of the settings page)
  db/                 connection, drizzle schema, migration runner
  routes/             site.ts (microsite), telegram.ts (webhook, inline), settings.ts (/settings)
  lib/                handballNetClient, handballTeam (fetch + DB) with handballNamen, handballZeitzone,
                      handballLogos, handballStatistik,
                      handballBot (commands, update handler) with handballBotSenden (Telegram senders),
                      handballBotZustellung (delivery, log, sent-markers), handballBotInline, handballBotAntworten,
                      handballBotBasis (config, subscribers), handballBotPush (rounds), handballBotRunde (when a round
                      stops because Telegram does not answer or is too slow), versand (bot and browser push side by side),
                      handballBotTexts (pure texts + keyboards), handballBotImages (SVG),
                      handballTableImage (SVG renderer),
                      handballSite (team page) with handballSiteBasis (helpers), handballSiteLive (ticker, summary),
                      handballSiteFeeds (manifest, RSS, calendar), handballSiteDateien (images, fonts, style),
                      handballSitePages (start page, match page, board),
                      handballSiteAssets (colours, contrast tokens, dark scheme), clientDatei (reads src/client), handballSitePush,
                      settingsRegistry/settingsStore/settingsPage (settings page), fehlerSeite (404 and error answers),
                      telegramClient, webPush, safeFetch, alerts, …
  client/             what the browser gets, as real files: site.css, site-app.js, site-theme.js, site-sw.js,
                      settings.css, settings.js, settings-sw.js (linted; minified into dist/client by the build)
  __tests__/          vitest
drizzle/              SQL migrations
scripts/              build.js, design-vorschau.ts (design preview, see DESIGN.md)
assets/fonts/         Barlow, Barlow Condensed (OFL) — TTF, for the images (sharp)
assets/webfonts/      the same fonts as WOFF2 for the browser (`python -m fontTools.ttLib.woff2 compress`, lossless, no subsetting)
```

## Development

```bash
npm run dev          # watch mode
npm run typecheck
npm run lint         # oxlint with type-aware rules (.oxlintrc.json), e.g. promises nobody waits for
npm test             # vitest, test files in parallel (each its own worker and SQLite file)
npm run test:e2e     # browser tests in Chromium: microsite, live view, embedding, settings page (playwright-core; once: npx playwright-core install chromium)
npm run build        # dist/
```

## Versioning

Images are built only by the manual workflow **handballteck · Docker-Image**
(`.github/workflows/publish.yml`, `workflow_dispatch`). Its `quality` job runs
typecheck, lint, tests, browser tests, `npm audit` and a Trivy scan; the image job needs it. The tag follows the branch chosen under
„Use workflow from“:

| Dispatch on | Tags | Rolled out |
|---|---|---|
| a feature branch | `:dev` + short commit SHA | by Home Assistant to the test instance (Komodo, NAS1) |
| `main` (after the merge) | `:latest` + short commit SHA | by hand on the VPS ([`deploy/vps/`](deploy/vps/README.md#betrieb)) |

So a feature is tried as `:dev` first, then merged, then dispatched on `main`. There is no
long-lived `dev` branch. The SHA tag never moves and is the way back. `gates_only = true`
runs the checks without publishing. No git tags, no releases.

## License

MIT (`LICENSE`); the Barlow fonts are under the SIL Open Font License
(`assets/fonts/OFL.txt`). Data comes from handball.net's undocumented internal API — there
is no contract; a change there is reported to the admin chats, not prevented.
