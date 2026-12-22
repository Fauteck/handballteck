-- Wie oft sich an einem Spiel etwas geändert hat, das im Kalender steht (Termin, Halle, Namen,
-- verschoben oder abgesetzt): die SEQUENCE der Kalenderdatei. Kalender übernehmen beim erneuten
-- Import nur höhere Nummern.

ALTER TABLE handball_team_match ADD COLUMN ics_sequence INTEGER NOT NULL DEFAULT 0;
