/**
 * Wie eine Mannschaft heißt, wenn sie zum Verein gehört — aus `handballTeam.ts`
 * gelöst, damit Abruf und Auswertungen (`handballStatistik.ts`) denselben Namen
 * nutzen, ohne einander zu brauchen.
 */
import { teamIds as configTeamIds, clubName, clubTeamIds } from '../config';

/**
 * Wie die Mannschaft mit dieser ID angezeigt wird: Ist sie eine eigene
 * (`TEAM_IDS`) oder steht sie in `CLUB_TEAM_IDS`, heißt sie `CLUB_NAME` —
 * auch wenn handball.net sie anders schreibt („HSG …") oder noch unter dem
 * Namen ihres Stammvereins führt. Eine römische Ziffer am Ende des
 * Quellnamens („… II") bleibt erhalten, sie unterscheidet die Mannschaften
 * eines Vereins. Alle anderen Namen bleiben, wie die Quelle sie schreibt.
 */
export function anzeigeName(teamId: string | number, quellname: string): string {
  const id = String(teamId);
  if (!clubTeamIds().has(id) && !configTeamIds().includes(id)) return quellname;
  return vereinsName(quellname);
}

/** Der eingestellte Vereinsname (`CLUB_NAME`), mit der Mannschaftsnummer der Quelle („… II"). */
export function vereinsName(quellname: string): string {
  const zusatz = /\s(II|III|IV|V|VI|VII|VIII|IX|X)$/.exec(quellname.trim())?.[1];
  return zusatz ? `${clubName()} ${zusatz}` : clubName();
}
