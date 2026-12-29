#!/bin/sh
# Tägliche Sicherung der SQLite-Datenbank auf dem VPS (Cron, siehe README.md).
# sqlite3 ".backup" liest im laufenden Betrieb einen stimmigen Stand, auch mit
# WAL — kein Stoppen des Containers nötig. Behalten werden 14 Tage.
set -eu
# Die Sicherung enthält Abonnenten und Push-Anmeldungen: nur für root lesbar.
umask 077

BASIS=/opt/handballteck
ZIEL="$BASIS/backup"
DB="$BASIS/data/handballteck.db"
DATEI="$ZIEL/handballteck-$(date +%F).db"

# Ohne diese Prüfung legt sqlite3 eine leere Datenbank an und „sichert“ sie, und nach 14 Tagen
# wären die echten Stände gelöscht. `-readonly` legt nie eine Datei an.
[ -s "$DB" ] || { echo "Datenbank $DB fehlt oder ist leer" >&2; exit 1; }
mkdir -p "$ZIEL"
sqlite3 -readonly "$DB" ".backup '$DATEI'"
ergebnis=$(sqlite3 "$DATEI" "PRAGMA integrity_check;")
if [ "$ergebnis" != "ok" ]; then
  echo "Sicherung $DATEI ist beschädigt: $ergebnis" >&2
  exit 1
fi
gzip -f "$DATEI"
find "$ZIEL" -name 'handballteck-*.db.gz' -mtime +14 -delete
