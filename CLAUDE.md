# CLAUDE.md — Handballteck

Handballteck follows one club's handball teams from handball.net: public microsite,
Telegram bot, browser push, calendar subscription and RSS feed. It was carved out of
[Todoteck](https://github.com/Fauteck/todo) on 2026-09-28; since 2026-11-29 there is
no interface to Todoteck any more (the former `/api/*` is gone).

## Where knowledge lives

- **This repo:** code, `README.md` (setup, configuration, API, outbound connections), `DESIGN.md`
  (look of the microsite: token roles, building blocks, agent guide; values stay in the code), `.env.example`
  (the complete list of variables — every variable the code reads is in it).
- **Wiki „Handball-Verfolgung (handball.net)“ (llm-wiki):** the history and reasoning behind every
  feature — source checks, the time-zone reading, the bot's rounds, the microsite, the
  split (§8). Link to it; do not copy it here.
- **llm-wiki (Todoteck project):** cross-project knowledge, as for every Fauteck repo.
  Overview note: `handballteck`.

<!-- heimat-regel v1 -->
**Heimat-Regel (gilt für jedes Fauteck-Repo, entschieden 2026-10-07).** Wissen lebt im Todoteck-Wiki `llm-wiki`. Im Repo liegt **nur**, was im selben PR wie der Code geändert oder von einem Guard oder Test geprüft wird: README, `CLAUDE.md`, Architektur-, Muster- und Konventions-Doku, API-Vertrag, Schema, Setup, Checklisten, Mechanik der Guards und Jobs. **Konzepte, Entscheidungen, Phasenverläufe, Befund-Berichte und Wissen über fremde Dienste gehören ins Wiki** — nicht in `docs/`, nicht als Notiz ins Projekt Home Lab. **Todoteck-Inhalte außerhalb von `llm-wiki` sind keine Wissensquelle** — Aufgaben, Unteraufgaben und Notizen in anderen Projekten (auch wenn dort Vibecoding-Projekte geplant werden) sind Momentaufnahmen für Menschen. Weder Claude Code noch ein Repo noch das Wiki stützt sich auf sie oder verweist auf sie als Beleg; was dort an Wissen entsteht, wird ins Wiki übernommen. Jede Datei in `docs/` trägt in ihrer ersten Zeile `<!-- heimat: repo — ändert sich mit: <Code-Pfad oder Guard> -->`; ein Konzept, das gerade gebaut wird, trägt stattdessen `<!-- heimat: repo — in Arbeit bis: JJJJ-MM-TT -->` und zieht bis dahin ins Wiki um. Aus Code und Doku wird auf Wiki-Seiten mit `Wiki „Seitentitel“ §n` verwiesen. Prüffrage vor jeder neuen Datei in `docs/`: *Muss sie sich ändern, wenn sich der Code ändert, oder prüft sie ein Guard?* Wenn nein, ist sie eine Wiki-Seite. Der Guard dieses Repos und der Todoteck-Job `wiki_repo_check` prüfen das.
<!-- /heimat-regel -->

In this repo that leaves code, `README.md`, `CLAUDE.md`, `DESIGN.md`, `.env.example` and the operating
files with their runbook in `deploy/vps/`; there is no `docs/` folder, and concepts and
decisions go to the wiki.

## Freigabe-Klassen

Gilt für jede Sitzung in diesem Repo, auch in der Cloud. Grund und volle Fassung:
Wiki „Claude-Anweisung: Zusammenarbeit“.

- **A, ohne OK:** Lesen und Prüfen. Arbeit im eigenen Branch oder Worktree, Commits dort,
  Tests, Lint und Build, Push des Feature-Branches, PR als Entwurf.
- **B, ein OK am Ende:** Merge, Publish und Ausrollen. Schreiben ins Wiki. Änderungen an
  Todoteck-Aufgaben und in Home Assistant.
- **C, einzeln und mit Rückweg:** Löschen, Migrationen, Umzüge. Alles auf Servern und NAS.
  Senden und Veröffentlichen nach außen.
- Im Zweifel gilt die höhere Klasse. Force-Push und Push auf den Hauptzweig nie ohne OK.

## Binding rules

- **German user-facing text uses Umlauts** (ä, ö, ü, ß) — bot messages, the page,
  log lines, comments, commit messages. Identifiers stay ASCII.
- **Configuration is the environment plus the settings page `/settings`** (decided
  2026-10-13; it replaces „environment only, no settings UI“). Precedence: page >
  environment > default. Still no per-user state; the page has exactly one admin account,
  taken from the environment (`ADMIN_USER`, `ADMIN_PASSWORD`, optional `ADMIN_PORT`).
  A new variable goes into `.env.example` with its default in the same change; if it
  can be edited on the page it also goes into `src/lib/settingsRegistry.ts` (the guard
  test `settings.test.ts` keeps registry, `.env.example` and README together). Secrets
  (`TELEGRAM_BOT_TOKEN`, `VAPID_*`) and what is needed before the database
  opens (`PORT`, `DATA_DIR`, `DATABASE_PATH`, `TRUST_PROXY`, `PUBLIC_URL`, …) stay
  environment only.
- **No secrets in the repo.** Tokens come from `.env`, which is never committed.
- **Schema changes only via a new file in `drizzle/`** (`NNNN_name.sql`, idempotent:
  `CREATE TABLE IF NOT EXISTS`, guarded `ALTER`). The runner applies each file once.
- **Images only by manual dispatch** of `.github/workflows/publish.yml`. Never add an
  automatic trigger; new checks go as steps into its `quality` job, not into a second
  workflow. The tag follows the branch: a feature branch builds `:dev` (test instance on
  NAS1, rolled out by Home Assistant), `main` builds `:latest` (production, rolled out by
  hand); both also get the commit SHA tag. Try a feature as `:dev` before the merge; no
  long-lived `dev` branch. Production runs on the club's own VPS (`app.woelfe-voreifel.de`, decided
  2026-11-16; it replaces the Komodo stack on NAS1): `deploy/vps/` holds compose file,
  Caddyfile and runbook, and the server runs exactly those files. Change them here first,
  then copy them over; never edit them only on the server. Only one instance with data
  and bot token may run at a time.
- **Blockierte Updates sperren, nicht nur aufschieben.** Kann ein Renovate-Update nicht
  übernommen werden, weil ein anderes Paket es noch nicht erlaubt (Peer-Bereich, Laufzeit),
  bekommt es in `renovate.json` eine Regel mit `allowedVersions`, deren `description` den
  Blocker, das Prüfdatum und die Bedingung fürs Entfernen nennt. `dependencyDashboardHeader`
  führt dieselben Fälle im Kopf des Dashboards. Keine Freigabe per Häkchen für etwas, das
  nicht grün werden kann. Am PR läuft hier kein CI: Ein Renovate-PR wird erst gemergt nach
  grünem Dispatch der Prüfungen auf seinem Branch (`publish.yml` mit `gates_only = true`).
- **Every foreign host has a row in README → „Outbound connections“** (kind, purpose,
  trigger). `outbound.test.ts` fails on a host in the code without a row and on a row
  without a host. Addresses from input or from foreign answers go through `safeFetch`.
- **OWASP applies**: the microsite, the webhook and the inline images are public.
  Every public route keeps its rate limit and its reason to be open; no inline
  JavaScript (CSP). `/settings` is the one place with a login and a cookie: it stays
  off without `ADMIN_PASSWORD`, writes only with CSRF token and Origin check, never sends
  secrets back to the browser and never logs values.

## Verification

```bash
npm ci
npm run typecheck
npm run lint      # oxlint with type-aware rules (.oxlintrc.json)
npm test          # test files run in parallel, each in its own worker with its own database
npm run test:e2e  # browser tests in Chromium: microsite, live view, embedding, settings page (after npx playwright-core install chromium)
```

Run the test file that covers a change; run the whole suite when behaviour is removed
(a call path deleted, a trigger dropped) — the tests that break are elsewhere.
