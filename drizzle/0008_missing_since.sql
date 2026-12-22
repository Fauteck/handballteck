-- Seit wann ein noch nicht gespieltes Spiel im Spielplan der Quelle fehlt. Fehlt es auch bei
-- einem späteren vollständigen Abruf, gilt es als abgesetzt; taucht es wieder auf, wird der
-- Wert geleert. Die Datei läuft genau einmal (Runner), ein zweites ADD COLUMN gibt es nicht.

ALTER TABLE handball_team_match ADD COLUMN missing_since TEXT;
