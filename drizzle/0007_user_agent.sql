-- Push der Microsite: Die Browserkennung wurde bei jeder Anmeldung gespeichert, aber
-- nirgends gelesen. Der Dienst schreibt sie nicht mehr; hier geht der Bestand.
-- Die Spalte bleibt leer stehen, damit auch eine ältere Fassung des Dienstes mit
-- dieser Datenbank startet.

UPDATE handball_site_subscription SET user_agent = NULL WHERE user_agent IS NOT NULL;
