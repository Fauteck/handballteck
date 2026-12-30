# Handballteck auf dem VPS der Wölfe Voreifel

Eigenständiger Betrieb auf dem IONOS-VPS des Vereins (VPS 1-2-60, Ubuntu 24.04,
`217.160.74.3`) unter **`https://app.woelfe-voreifel.de`**. Kein Komodo, kein Homelab:
Caddy holt das Zertifikat, Docker Compose betreibt beide Container.

| Datei | Zweck |
|---|---|
| `docker-compose.yml` | Dienst und Caddy, gehärtet |
| `Caddyfile` | TLS (Let's Encrypt) und Weiterleitung an den Dienst |
| `.env.example` | Vorlage für `/opt/handballteck/.env` |
| `backup.sh` | Tägliche Sicherung der SQLite-Datei, 14 Tage |

Auf dem Server liegt alles unter `/opt/handballteck` (`docker-compose.yml`, `Caddyfile`,
`backup.sh`, `.env`, `data/`, `backup/`).

**Grundregel:** Es läuft immer nur **eine** Instanz mit Daten und
Bot-Token. Zwei Instanzen mit demselben Token holen sich gegenseitig den Webhook weg und
schicken Meldungen doppelt. Eine kopierte Datenbank in einem Probelauf verschickt echte
Push-Nachrichten.

---

## Phase A: Server einrichten (ca. 1–2 h)

1. **IONOS-Firewall** (Cloud Panel → Netzwerk → Firewall-Richtlinien): eingehend nur
   TCP 22 (am besten nur von der eigenen IP), TCP 80, TCP 443 und UDP 443. Docker umgeht
   `ufw`, deshalb ist die IONOS-Firewall die maßgebliche.
2. **SSH:** eigenen Schlüssel in `~/.ssh/authorized_keys` hinterlegen. Die Anmeldung per
   Passwort bleibt an (entschieden 2026-11-16); gegen Durchprobieren sperrt `fail2ban`
   (Schritt 3) Adressen nach wiederholten Fehlversuchen.
3. **Grundpakete, fail2ban und automatische Sicherheitsupdates:**
   ```bash
   apt update && apt -y upgrade
   apt -y install unattended-upgrades fail2ban sqlite3 ca-certificates curl
   systemctl is-enabled unattended-upgrades fail2ban   # beide „enabled“
   ```
4. **Docker Engine** aus dem offiziellen Repository (docs.docker.com → Install → Ubuntu),
   samt `docker-compose-plugin`. Prüfen: `docker compose version`.
5. **Ordner und Dateien:** auf dem Server `mkdir -p /opt/handballteck`, dann vom eigenen
   Rechner aus dem Repo:
   ```bash
   scp deploy/vps/docker-compose.yml deploy/vps/Caddyfile deploy/vps/backup.sh deploy/vps/.env.example root@217.160.74.3:/opt/handballteck/
   ```
   Auf dem Server: `cd /opt/handballteck && cp .env.example .env && chmod 600 .env && chmod +x backup.sh`.
6. **Datenordner mit dem Besitzer aus dem Image** (der Container läuft als `appuser` und
   darf nur nach `/data` schreiben):
   ```bash
   docker pull ghcr.io/fauteck/handballteck:latest
   docker run --rm --entrypoint id ghcr.io/fauteck/handballteck:latest   # uid=100(appuser) gid=101(appgroup)
   mkdir -p data && chown 100:101 data
   ```
7. **DNS** beim Anbieter von `woelfe-voreifel.de`: `A`-Eintrag `app` → `217.160.74.3`
   (TTL 300). Ohne ihn bekommt Caddy kein Zertifikat.
8. **Probelauf mit leerem `data/` und ohne Bot:** In `.env` `SITE_DOMAIN`, `ACME_EMAIL`,
   `PUBLIC_URL` und `TEAM_IDS` setzen, `TELEGRAM_BOT_TOKEN`
   **leer** lassen. Dann:
   ```bash
   docker compose up -d && docker compose logs -f
   ```
   Prüfen: `https://app.woelfe-voreifel.de/healthz` antwortet, das Zertifikat stimmt, die
   Mannschaftsseite lädt. Danach aufräumen, sonst wird die Test-Datenbank zur echten:
   ```bash
   docker compose down && rm -rf data/* && ls -la data
   ```
   Danach `TELEGRAM_BOT_TOKEN` in `.env` eintragen und mit `docker compose up -d` starten.

## Alte Domain

Bis Ende 2026 lief der Dienst unter `handball.fauteck.eu`. Der NPM auf MINT leitet die alte
Domain mit 301 und erhaltenem Pfad auf `app.woelfe-voreifel.de` um. Für bestehende Anmeldungen
heißt das:

- *Telegram:* nichts. Abonnenten liegen in der Datenbank, der Webhook zieht beim Start um.
- *Browser-Push:* Bestehende Anmeldungen bekommen weiter Nachrichten, weil das VAPID-Paar
  mit der Datenbank umzieht. Ein Klick öffnet die neue Domain. Abmelden oder neu anmelden
  geht nur noch auf der neuen Domain, denn der Browser bindet die Anmeldung an die alte.
- *Kalender und RSS:* laufen über die 301-Umleitung weiter. Die Umleitung bleibt so lange
  stehen, bis keine Abrufe der alten Domain mehr im NPM-Log auftauchen.

## Betrieb

- **Weg einer Änderung:** Feature-Branch per Dispatch (`handballteck · Docker-Image`) als `:dev`
  bauen; Home Assistant rollt es auf die Testinstanz (NAS1) aus. Dort prüfen, dann mergen
  und den Dispatch auf `main` starten: Er baut `:latest` und den SHA-Tag. Home Assistant
  meldet ihn nur, ausgerollt wird hier von Hand.
- **Update** nach dem Dispatch auf `main`:
  ```bash
  cd /opt/handballteck && docker compose pull && docker compose up -d && docker image prune -f
  ```
  Danach `/healthz` prüfen: `sha` muss der SHA des Dispatches sein.
- **Rückweg auf einen älteren Stand:** in `.env` `IMAGE_TAG=<sha>` setzen (die sieben
  Zeichen aus dem Dispatch oder `ghcr.io/fauteck/handballteck` → Packages), dann
  `docker compose up -d`. Zurück auf den laufenden Stand: Zeile entfernen, `docker compose
  pull && docker compose up -d`. Ein Rückweg über ein Datenbank-Schema hinweg geht nur mit
  der Sicherung von vorher.
- **Sicherung:** `crontab -e` → `15 3 * * * /opt/handballteck/backup.sh`. Die Dateien
  liegen auf demselben Server. Mindestens eine Kopie gehört woandershin (IONOS-Backup oder
  regelmäßig abholen).
- **Logs:** `docker compose logs --tail 200 handballteck`.
- **Einstellungsseite:** öffentlich unter `https://app.woelfe-voreifel.de/settings`, Login
  mit `ADMIN_USER`/`ADMIN_PASSWORD` aus `.env`. Das Passwort lang und zufällig halten
  (`openssl rand -base64 24`); die Anmeldung ist pro Absender gedrosselt.
