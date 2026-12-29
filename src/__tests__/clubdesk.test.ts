import { describe, it, expect, beforeAll, vi } from 'vitest';
import { eq } from 'drizzle-orm';

/**
 * Die Vereinsseite bei ClubDesk: Übersicht und Teamseite lesen. Die Vorlagen
 * hier sind nachgebaut (Aufbau wie am 01.10.2026), nicht kopiert — keine
 * echten Namen im Repo.
 */


// Kein Netz im Test: die Vereinsseite kommt aus den Vorlagen unten.
const netz = vi.hoisted(() => ({ seiten: new Map<string, string>(), bild: Buffer.alloc(0) }));
vi.mock('../lib/safeFetch', () => ({
  safeFetchHtml: async (url: string) => {
    const u = new URL(url);
    const pfad = u.pathname;
    const seite = netz.seiten.get(pfad + u.search) ?? netz.seiten.get(pfad);
    if (seite === undefined) throw new Error(`nicht da: ${pfad}`);
    return seite;
  },
  safeFetchImage: async () => ({ buffer: netz.bild, contentType: 'image/png' }),
}));

let cd: typeof import('../lib/clubdesk');

beforeAll(async () => {
  const { runMigrations } = await import('../db/migrate');
  runMigrations();
  netz.bild = await (await import('sharp')).default({ create: { width: 8, height: 8, channels: 3, background: '#888' } }).png().toBuffer();
  cd = await import('../lib/clubdesk');
});

const UEBERSICHT = `
<base href="/clubdesk/"/>
<div class="cd-image-block">
<a href="https://verein.clubdesk.com/spielbetrieb/teams-und-tabellen/woelfe_1"><img class="cd-image-contain"src="fileservlet?type=image&amp;id=1000871&amp;s=djEtAbc_123-x=" alt="" /><div class="cd-image-caption-container"><p class="cd-image-caption">W&ouml;lfe I</p></div></a></div>
<div class="cd-image-block">
<a href="https://verein.clubdesk.com/spielbetrieb/teams-und-tabellen/woelfe_b"><img class="cd-image-contain"src="fileservlet?type=image&amp;id=1000902&amp;s=djEtDef_456-y=" alt="" /><div class="cd-image-caption-container"><p class="cd-image-caption">B-Jugend (2010/2011)</p></div></a></div>
<a href="https://verein.clubdesk.com/spielbetrieb/teams-und-tabellen/fremd"><img src="https://anderswo.example/bild.png" alt="" /></a>
<img alt="Sponsor" class="cd-image-cover" src="fileservlet?type=image&amp;id=1000092&amp;s=djEtSponsor="/>
`;

const kachel = (contact: string, name: string, bild: string | null, position: string | null) => `
    <div tabindex="0" class="cd-tile-v-box cd-tile-width-4"  >
        <span class="cd-back-anchor" id="contactlistblock-null-contact-${contact}"></span>
        ${bild ? `<div class="cd-image-wrapper-1"><div class="cd-image-content "><img class="cd-zoom cd-image-cover"
                     src="fileservlet?type=image&amp;id=${bild}&amp;s=djEtSig${bild}=&amp;imageFormat=_1024x1024"
                     alt="Kontaktfoto"/></div></div>` : ''}
        <div class="cd-tile-v-main-area" >
            <div class="cd-tile-v-main-heading">${name}</div>
            <div class="cd-tile-v-main-subheading"></div>
        </div>
        <div class="cd-tile-v-detail-area"><ul>
            ${position ? `<li><div class="cd-tile-v-detail-label">Position</div>
                    <div class="cd-tile-v-detail-value">${position}</div></li>` : ''}
        </ul></div>
    </div>`;

const TEAMSEITE = `
<h2>Wölfe I</h2>
<h3>Trainer(in)</h3>
<div class="cd-tile-container">${kachel('2001', 'Trainer Eins', '3001', 'Trainer')}</div>
<h3>Spieler(in)</h3>
<div class="cd-tile-container">${kachel('2002', 'Spieler M&uuml;ller', '3002', 'Rückraum links')}${kachel('2003', 'Ohne Foto', null, null)}</div>
<h3>Torwart</h3>
<div class="cd-tile-container">${kachel('2004', 'Torwart Eins', '3004', 'Torwart')}</div>
<h3>Die nächsten Spiele</h3>
<div>Widget</div>
`;

// Eine Seite mit Gruppenkacheln wie /spielbetrieb/kinderhandball (Aufbau wie am 18.11.2026).
const gruppenKachel = (gruppe: string, name: string, bild: string | null) => `
<div tabindex="0" class="cd-tile-v-box cd-tile-width-3" onclick="window.location.href='/spielbetrieb/kinderhandball?b=1000223&c=GD${gruppe}&s=djEtSeite${gruppe}='" style="cursor:pointer;">
  <span class="cd-back-anchor" id="grouplistblock-1000223-group-${gruppe}"></span>
  <div class="cd-image-wrapper-4_3"><div class="cd-image-content ">
    <img class="cd-zoom cd-image-cover" src="${bild ? `fileservlet?type=image&amp;id=${bild}&amp;s=djEtG${bild}=` : 'webpage/images/group/placeholder-group.png'}" alt="Gruppenfoto"/>
  </div></div>
  <div class="cd-tile-v-main-area" ><div class="cd-tile-v-main-heading">${name}</div></div>
  <div class="cd-tile-v-detail-area tinyMceContent cd-value-html"></div>
</div>`;

const KINDERHANDBALL = `
<h2>Ort A</h2>
<div class="cd-grouplist-tile-v cd-tile-v"><div class="cd-tile-container">
${gruppenKachel('1000129', 'RTV D-Jugend 1 (2014/2015)', '1001003')}
${gruppenKachel('1000130', 'RTV Minis', null)}
<div tabindex="0" class="cd-tile-v-box" onclick="window.location.href='https://anderswo.example/spielbetrieb/kinderhandball?c=GD1000131'"><div class="cd-tile-v-main-heading">Fremd</div></div>
</div></div>`;

const kontaktKachel = (contact: string, name: string, rolle: string, bild: string | null) => `
    <div tabindex="0" class="cd-tile-v-box cd-tile-width-4"  >
        <span class="cd-back-anchor" id="contactlistblock-1000223-contact-${contact}"></span>
        <div class="cd-image-wrapper-3_4"><div class="cd-image-content ">
            <img class="cd-zoom cd-image-cover"
                 src="${bild ? `fileservlet?type=image&amp;id=${bild}&amp;s=djEtK${bild}=&amp;imageFormat=_1024x1024` : 'webpage/images/contact/placeholder-male.png'}"
                 alt="Kontaktfoto"/>
        </div></div>
        <div class="cd-tile-v-main-area" style="flex-grow:1;">
            <div class="cd-tile-v-main-heading">${name}</div>
            <div class="cd-tile-v-main-subheading">${rolle}</div>
        </div>
    </div>`;

const GRUPPENDETAIL = `
<div class="cd-group-detail">
  <h1>RTV D-Jugend 1 (2014/2015)</h1>
  <a href="fileservlet?type=image&amp;id=1001003&amp;s=djEtG1001003=&amp;imageFormat=_2048x2048"><img class="cd-group-image" alt="Gruppenfoto" src="fileservlet?type=image&amp;id=1001003&amp;s=djEtG1001003=&amp;imageFormat=_1024x1024"></a>
  <div class="cd-group-contact-list m12">
    <h2>Kontakte</h2>
    <div class="cd-contactlist-tile-v cd-tile-v"><div class="cd-tile-container">
    ${kontaktKachel('5001', 'Trainer A', 'Trainer(in)', '6001')}
    ${kontaktKachel('5002', 'Kind B', 'Spieler(in)', null)}
    ${kontaktKachel('5003', 'Kind C', 'Spieler(in)', '6003')}
    </div></div>
  </div>
</div>`;

describe('ClubDesk lesen', () => {
  it('liest Gruppenkacheln samt signierter Detailseite — nur Detailseiten derselben Seite', () => {
    expect(cd.parseGruppenkacheln(KINDERHANDBALL, 'kinderhandball')).toEqual([
      { groupId: '1000129', name: 'RTV D-Jugend 1 (2014/2015)', detailPfad: '/spielbetrieb/kinderhandball?b=1000223&c=GD1000129&s=djEtSeite1000129=', imageId: '1001003', signature: 'djEtG1001003=' },
      { groupId: '1000130', name: 'RTV Minis', detailPfad: '/spielbetrieb/kinderhandball?b=1000223&c=GD1000130&s=djEtSeite1000130=', imageId: null, signature: null, platzhalter: true },
    ]);
    expect(cd.parseGruppenkacheln(KINDERHANDBALL, 'andere-seite')).toEqual([]);
  });

  it('liest die Kontakte der Gruppen-Detailseite mit der Rolle als Abschnitt', () => {
    expect(cd.parseGruppendetail(GRUPPENDETAIL).map(p => [p.contactId, p.name, p.section, p.position, p.imageId, p.signature])).toEqual([
      ['5001', 'Trainer A', 'Trainer(in)', null, '6001', 'djEtK6001='],
      ['5002', 'Kind B', 'Spieler(in)', null, null, null],
      ['5003', 'Kind C', 'Spieler(in)', null, '6003', 'djEtK6003='],
    ]);
  });

  it('ordnet in der Übersicht je Teamseite Gruppenbild und Bildunterschrift zu — nur Bilder von ClubDesk', () => {
    expect(cd.parseUebersicht(UEBERSICHT)).toEqual([
      { slug: 'woelfe_1', caption: 'Wölfe I', imageId: '1000871', signature: 'djEtAbc_123-x=' },
      { slug: 'woelfe_b', caption: 'B-Jugend (2010/2011)', imageId: '1000902', signature: 'djEtDef_456-y=' },
    ]);
  });

  it('liest die Kacheln der Teamseite samt Abschnitt und Position — auch ohne Foto', () => {
    const leute = cd.parseTeamseite(TEAMSEITE);
    expect(leute.map(p => [p.contactId, p.name, p.section, p.position, p.imageId])).toEqual([
      ['2001', 'Trainer Eins', 'Trainer(in)', 'Trainer', '3001'],
      ['2002', 'Spieler Müller', 'Spieler(in)', 'Rückraum links', '3002'],
      ['2003', 'Ohne Foto', 'Spieler(in)', null, null],
      ['2004', 'Torwart Eins', 'Torwart', 'Torwart', '3004'],
    ]);
    expect(leute[1].signature).toBe('djEtSig3002=');
  });

  it('erkennt Jugendmannschaften am Namen oder an der Bildunterschrift', () => {
    expect(cd.istJugend('mB-Jugend')).toBe(true);
    expect(cd.istJugend('2. Herren', 'A-Jugend (2008/2009)')).toBe(true);
    expect(cd.istJugend('2. Herren', 'Wölfe U23')).toBe(false);
  });

  it('nennt für die Einstellungsseite die Teamseiten und die Gruppen zur Auswahl', async () => {
    delete process.env.CLUBDESK_URL; delete process.env.CLUBDESK_TEAMS;
    cd.__resetClubdeskForTests();
    expect(await cd.clubdeskSeiten()).toEqual([]);
    process.env.CLUBDESK_URL = 'https://verein.clubdesk.com';
    try {
      // Keine Seite antwortet: ein Fehler, keine leere Liste.
      netz.seiten.clear();
      await expect(cd.clubdeskSeiten()).rejects.toThrow();
      // Fehlt nur die Übersicht, bleibt der Kinderhandball.
      netz.seiten.set('/spielbetrieb/kinderhandball', KINDERHANDBALL);
      expect((await cd.clubdeskSeiten()).map(s => s.verweis)).toEqual(['kinderhandball:1000129', 'kinderhandball:1000130']);
      cd.__resetClubdeskForTests();
      netz.seiten.set('/spielbetrieb/teams-und-tabellen', UEBERSICHT);
      expect(await cd.clubdeskSeiten()).toEqual([
        { verweis: 'woelfe_1', name: 'Wölfe I', gruppe: 'Mannschaften' },
        { verweis: 'woelfe_b', name: 'B-Jugend (2010/2011)', gruppe: 'Mannschaften' },
        { verweis: 'kinderhandball:1000129', name: 'RTV D-Jugend 1 (2014/2015)', gruppe: 'Kinderhandball' },
        { verweis: 'kinderhandball:1000130', name: 'RTV Minis', gruppe: 'Kinderhandball' },
      ]);
      // Zehn Minuten zwischengespeichert: Die Vereinsseite wird nicht je Aufruf gefragt.
      netz.seiten.clear();
      expect(await cd.clubdeskSeiten()).toHaveLength(4);
    } finally {
      netz.seiten.clear();
      cd.__resetClubdeskForTests();
      delete process.env.CLUBDESK_URL;
    }
  });

  it('holt ohne Konfiguration nichts', async () => {
    delete process.env.CLUBDESK_URL; delete process.env.CLUBDESK_TEAMS;
    expect((await cd.clubdeskHolen(new Map())).status).toBe('aus');
    process.env.CLUBDESK_URL = 'http://unsicher.example';
    process.env.CLUBDESK_TEAMS = '75796=woelfe_2';
    // Nur https und nur die Wurzel — sonst gilt die Adresse als nicht gesetzt.
    expect((await cd.clubdeskHolen(new Map())).status).toBe('aus');
    delete process.env.CLUBDESK_URL; delete process.env.CLUBDESK_TEAMS;
  });

  it('holt Porträts der Jugend nur mit freigegebenen Spielerbildern — und räumt sie ohne Freigabe weg', async () => {
    const pfad = '/spielbetrieb/teams-und-tabellen';
    netz.seiten.set(pfad, UEBERSICHT);
    netz.seiten.set(`${pfad}/woelfe_b`, TEAMSEITE);
    process.env.CLUBDESK_URL = 'https://verein.clubdesk.com';
    process.env.CLUBDESK_TEAMS = '96254=woelfe_b';
    const jugend = new Map([['96254', 'B-Jugend']]);
    const { db } = await import('../db');
    const { clubdesk_photo } = await import('../db/schema');
    const gespeichert = () => db.select({ id: clubdesk_photo.id }).from(clubdesk_photo).all().map(r => r.id).sort();
    try {
      process.env.SITE_PHOTOS = '96254=mannschaft';
      expect((await cd.clubdeskHolen(jugend, true)).status).toBe('ok');
      expect(gespeichert()).toEqual(['96254:gruppe']);
      process.env.SITE_PHOTOS = '96254=mannschaft+spieler';
      await cd.clubdeskHolen(jugend, true);
      expect(gespeichert()).toEqual(['96254:gruppe', '96254:person:2001', '96254:person:2002', '96254:person:2004']);
      // Nur noch Spielerbilder frei: das Gruppenbild der Jugend wird nicht mehr vorgehalten.
      process.env.SITE_PHOTOS = '96254=spieler';
      await cd.clubdeskHolen(jugend, true);
      expect(gespeichert()).toEqual(['96254:person:2001', '96254:person:2002', '96254:person:2004']);
      process.env.SITE_PHOTOS = '96254=mannschaft';
      await cd.clubdeskHolen(jugend, true);
      expect(gespeichert()).toEqual(['96254:gruppe']);
    } finally {
      db.delete(clubdesk_photo).run();
      delete process.env.CLUBDESK_URL; delete process.env.CLUBDESK_TEAMS; delete process.env.SITE_PHOTOS;
    }
  });

  it('behandelt eine Mannschaft ohne Eintrag in der Übersicht wie Jugend, außer sie ist eindeutig erwachsen (COM-2-301)', async () => {
    const pfad = '/spielbetrieb/teams-und-tabellen';
    netz.seiten.set(pfad, '<html></html>');
    netz.seiten.set(`${pfad}/woelfe_b`, TEAMSEITE);
    process.env.CLUBDESK_URL = 'https://verein.clubdesk.com';
    process.env.CLUBDESK_TEAMS = '96254=woelfe_b';
    const { db } = await import('../db');
    const { clubdesk_photo } = await import('../db/schema');
    const gespeichert = () => db.select({ id: clubdesk_photo.id }).from(clubdesk_photo).all().length;
    try {
      await cd.clubdeskHolen(new Map([['96254', 'wC']]), true);
      expect(gespeichert()).toBe(0);
      await cd.clubdeskHolen(new Map([['96254', 'Herren 1']]), true);
      expect(gespeichert()).toBeGreaterThan(0);
    } finally {
      db.delete(clubdesk_photo).run();
      netz.seiten.clear();
      cd.__resetClubdeskForTests();
      delete process.env.CLUBDESK_URL; delete process.env.CLUBDESK_TEAMS;
    }
  });

  it('behält Porträts, wenn die Seite plötzlich niemanden nennt, meldet es und versucht es früher wieder (ARC-4-108)', async () => {
    const pfad = '/spielbetrieb/teams-und-tabellen';
    netz.seiten.clear();
    netz.seiten.set(pfad, UEBERSICHT);
    netz.seiten.set(`${pfad}/woelfe_1`, TEAMSEITE);
    Object.assign(process.env, { CLUBDESK_URL: 'https://verein.clubdesk.com', CLUBDESK_TEAMS: '75796=woelfe_1', TELEGRAM_BOT_TOKEN: '1:test', TELEGRAM_ADMIN_CHAT_IDS: '4711' });
    const echt = global.fetch;
    const gemeldet: string[] = [];
    global.fetch = (async (_u: string, init: RequestInit) => { gemeldet.push(String(init.body)); return new Response('{"ok":true,"result":{"message_id":1}}'); }) as unknown as typeof fetch;
    const { db } = await import('../db');
    const { clubdesk_photo } = await import('../db/schema');
    const personen = () => db.select({ id: clubdesk_photo.id }).from(clubdesk_photo).all().map(r => r.id).filter(id => id.includes(':person:')).sort();
    const namen = new Map([['75796', 'Herren 1']]);
    const STUNDE = 60 * 60 * 1000;
    let uhr = Date.parse('2027-02-01T06:00:00Z');
    const lauf = async (nachStunden: number) => { uhr += nachStunden * STUNDE; return (await cd.clubdeskHolen(namen, false, uhr)).status; };
    cd.__resetClubdeskForTests();
    try {
      expect(await lauf(0)).toBe('ok');
      expect(personen()).toHaveLength(3);
      expect(await lauf(19)).toBe('nicht_faellig');

      netz.seiten.set(`${pfad}/woelfe_1`, '<h2>Neuer Aufbau</h2>');
      expect(await lauf(1)).toBe('ok');
      expect(personen()).toHaveLength(3);
      expect(gemeldet).toHaveLength(0);
      // Nach einer Stunde wieder, dann nach zweien.
      expect(await lauf(0.9)).toBe('nicht_faellig');
      expect(await lauf(0.1)).toBe('ok');
      await vi.waitFor(() => expect(gemeldet).toHaveLength(1));
      expect(gemeldet[0]).toContain('Herren 1');
      expect(await lauf(1.9)).toBe('nicht_faellig');
      expect(await lauf(0.1)).toBe('ok');
      expect(personen()).toHaveLength(3);
      expect(gemeldet).toHaveLength(1);

      // Nimmt jemand nur sein Bild weg, verschwindet es wie bisher, und der normale Abstand gilt wieder.
      netz.seiten.set(`${pfad}/woelfe_1`, `<h3>Spieler(in)</h3>${kachel('2001', 'Trainer Eins', '3001', null)}${kachel('2002', 'Spieler', null, null)}`);
      expect(await lauf(4)).toBe('ok');
      expect(personen()).toEqual(['75796:person:2001']);
      expect(await lauf(19)).toBe('nicht_faellig');

      // Fällt die Seite aus, ebenfalls früher wieder.
      netz.seiten.delete(`${pfad}/woelfe_1`);
      expect(await lauf(1)).toBe('ok');
      expect(await lauf(1)).toBe('ok');
      expect(personen()).toEqual(['75796:person:2001']);

      // Andere Seite zugeordnet, die noch niemanden nennt: Die Porträts der alten gehen.
      process.env.CLUBDESK_TEAMS = '75796=woelfe_2';
      netz.seiten.set(`${pfad}/woelfe_2`, '<h2>Leer</h2>');
      expect(await lauf(20)).toBe('ok');
      expect(personen()).toEqual([]);

      // Die letzte Zuordnung gelöscht: Es bleibt nichts liegen.
      process.env.CLUBDESK_TEAMS = '75796=woelfe_1';
      netz.seiten.set(`${pfad}/woelfe_1`, TEAMSEITE);
      expect(await lauf(20)).toBe('ok');
      expect(personen()).toHaveLength(3);
      delete process.env.CLUBDESK_TEAMS;
      expect(await lauf(0)).toBe('aus');
      expect(db.select({ id: clubdesk_photo.id }).from(clubdesk_photo).all()).toEqual([]);
    } finally {
      global.fetch = echt;
      db.delete(clubdesk_photo).run();
      cd.__resetClubdeskForTests();
      for (const k of ['CLUBDESK_URL', 'CLUBDESK_TEAMS', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_ADMIN_CHAT_IDS']) delete process.env[k];
    }
  });

  it('entfernt nach einer geänderten Zuordnung auch das Gruppenbild der alten Seite', async () => {
    netz.seiten.clear();
    netz.seiten.set('/spielbetrieb/teams-und-tabellen', UEBERSICHT);
    netz.seiten.set('/spielbetrieb/teams-und-tabellen/woelfe_1', TEAMSEITE);
    netz.seiten.set('/spielbetrieb/kinderhandball', KINDERHANDBALL);
    Object.assign(process.env, { CLUBDESK_URL: 'https://verein.clubdesk.com', CLUBDESK_TEAMS: '75796=woelfe_1', SITE_PHOTOS: '75796=mannschaft' });
    const { db } = await import('../db');
    const { clubdesk_photo } = await import('../db/schema');
    const zeilen = () => db.select({ id: clubdesk_photo.id, k: clubdesk_photo.source_key }).from(clubdesk_photo).all();
    const lauf = () => cd.clubdeskHolen(new Map([['75796', 'Herren 1']]), true);
    try {
      expect((await lauf()).geladen).toBe(4);
      // Zeilen von früher kennen die Seite nicht: Sie bekommen sie, ohne neu geladen zu werden.
      for (const z of zeilen()) db.update(clubdesk_photo).set({ source_key: z.k.split('|')[1] }).where(eq(clubdesk_photo.id, z.id)).run();
      expect((await lauf()).geladen).toBe(0);
      expect(zeilen().every(z => z.k.startsWith('woelfe_1|'))).toBe(true);
      // „RTV Minis“ zeigt den Platzhalter; die Zeile der alten Seite geht.
      process.env.CLUBDESK_TEAMS = '75796=kinderhandball:1000130';
      expect((await lauf()).status).toBe('ok');
      expect(zeilen()).toEqual([]);
    } finally {
      db.delete(clubdesk_photo).run();
      for (const k of ['CLUBDESK_URL', 'CLUBDESK_TEAMS', 'SITE_PHOTOS']) delete process.env[k];
    }
  });

  /** Zwei Läufe mit Freigabe und gespeichertem Gruppenbild, dann die geänderte Seite. */
  async function mitGruppenbild(
    zuordnung: string,
    seiten: Record<string, string>,
    test: (h: { lauf: () => Promise<unknown>; bilder: () => string[]; gemeldet: string[] }) => Promise<void>,
  ): Promise<void> {
    const [teamId] = zuordnung.split('=');
    netz.seiten.clear();
    for (const [p, html] of Object.entries(seiten)) netz.seiten.set(p, html);
    Object.assign(process.env, { CLUBDESK_URL: 'https://verein.clubdesk.com', CLUBDESK_TEAMS: zuordnung, SITE_PHOTOS: `${teamId}=mannschaft`, TELEGRAM_BOT_TOKEN: '1:test', TELEGRAM_ADMIN_CHAT_IDS: '4711' });
    const echt = global.fetch;
    const gemeldet: string[] = [];
    global.fetch = (async (_u: string, init: RequestInit) => { gemeldet.push(String(init.body)); return new Response('{"ok":true,"result":{"message_id":1}}'); }) as unknown as typeof fetch;
    const { db } = await import('../db');
    const { clubdesk_photo } = await import('../db/schema');
    const bilder = () => db.select({ id: clubdesk_photo.id }).from(clubdesk_photo).all().map(r => r.id).filter(id => id.endsWith(':gruppe'));
    const lauf = () => cd.clubdeskHolen(new Map([[teamId, 'Herren 1']]), true);
    cd.__resetClubdeskForTests();
    try {
      await lauf();
      expect(bilder()).toEqual([`${teamId}:gruppe`]);
      await test({ lauf, bilder, gemeldet });
    } finally {
      global.fetch = echt;
      db.delete(clubdesk_photo).run();
      cd.__resetClubdeskForTests();
      for (const k of ['CLUBDESK_URL', 'CLUBDESK_TEAMS', 'SITE_PHOTOS', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_ADMIN_CHAT_IDS']) delete process.env[k];
    }
  }

  const KINDER_PFAD = '/spielbetrieb/kinderhandball';

  it('löscht das Gruppenbild, sobald die Kachel den Platzhalter zeigt (COM-1-300)', async () => {
    await mitGruppenbild('101234=kinderhandball:1000129', { [KINDER_PFAD]: KINDERHANDBALL }, async ({ lauf, bilder, gemeldet }) => {
      netz.seiten.set(KINDER_PFAD, gruppenKachel('1000129', 'RTV D-Jugend 1', null));
      await lauf();
      expect(bilder()).toEqual([]);
      expect(gemeldet).toEqual([]);
    });
  });

  it('behält das Gruppenbild bei fehlender Kachel oder unlesbarem Bild und meldet es beim zweiten Mal (COM-1-300)', async () => {
    await mitGruppenbild('101234=kinderhandball:1000129', { [KINDER_PFAD]: KINDERHANDBALL }, async ({ lauf, bilder, gemeldet }) => {
      netz.seiten.set(KINDER_PFAD, '<h2>Neuer Aufbau</h2>');
      await lauf();
      expect(bilder()).toHaveLength(1);
      expect(gemeldet).toHaveLength(0);
      netz.seiten.set(KINDER_PFAD, gruppenKachel('1000129', 'RTV D-Jugend 1', '1001003').replace('fileservlet?', 'neuerweg?'));
      await lauf();
      expect(bilder()).toHaveLength(1);
      await vi.waitFor(() => expect(gemeldet).toHaveLength(1));
      expect(gemeldet[0]).toContain('Herren 1');
    });
  });

  const TEAMS_UEBERSICHT = '/spielbetrieb/teams-und-tabellen';
  const teamseiten = { [TEAMS_UEBERSICHT]: UEBERSICHT, [`${TEAMS_UEBERSICHT}/woelfe_1`]: TEAMSEITE };

  it('behält das Gruppenbild ohne Übersichtseintrag und meldet es beim zweiten Mal (COM-1-300)', async () => {
    await mitGruppenbild('75796=woelfe_1', teamseiten, async ({ lauf, bilder, gemeldet }) => {
      netz.seiten.set(TEAMS_UEBERSICHT, '<html></html>');
      await lauf();
      expect(bilder()).toEqual(['75796:gruppe']);
      expect(gemeldet).toHaveLength(0);
      await lauf();
      await vi.waitFor(() => expect(gemeldet).toHaveLength(1));
      expect(bilder()).toEqual(['75796:gruppe']);
    });
  });

  it('löscht das Gruppenbild, wenn die Übersicht den Platzhalter zeigt (COM-1-300)', async () => {
    await mitGruppenbild('75796=woelfe_1', teamseiten, async ({ lauf, bilder }) => {
      netz.seiten.set(TEAMS_UEBERSICHT, '<a href="https://verein.clubdesk.com/spielbetrieb/teams-und-tabellen/woelfe_1"><img class="cd-image-contain" src="webpage/images/group/placeholder-group.png" alt="" /></a>');
      await lauf();
      expect(bilder()).toEqual([]);
    });
  });

  it('holt eine Gruppe vom Kinderhandball — immer als Jugend, ohne die Übersicht „Teams & Tabellen“', async () => {
    netz.seiten.clear();
    netz.seiten.set('/spielbetrieb/kinderhandball', KINDERHANDBALL);
    netz.seiten.set('/spielbetrieb/kinderhandball?b=1000223&c=GD1000129&s=djEtSeite1000129=', GRUPPENDETAIL);
    process.env.CLUBDESK_URL = 'https://verein.clubdesk.com';
    process.env.CLUBDESK_TEAMS = '101234=kinderhandball:1000129';
    // Ein Name ohne „Jugend“: zählt trotzdem als Jugend.
    const namen = new Map([['101234', 'Minis']]);
    const { db } = await import('../db');
    const { clubdesk_photo } = await import('../db/schema');
    const gespeichert = () => db.select({ id: clubdesk_photo.id }).from(clubdesk_photo).all().map(r => r.id).sort();
    try {
      delete process.env.SITE_PHOTOS;
      expect((await cd.clubdeskHolen(namen, true)).status).toBe('ok');
      expect(gespeichert()).toEqual([]);
      process.env.SITE_PHOTOS = '101234=mannschaft';
      expect((await cd.clubdeskHolen(namen, true)).status).toBe('ok');
      expect(gespeichert()).toEqual(['101234:gruppe']);
      process.env.SITE_PHOTOS = '101234=mannschaft+spieler';
      await cd.clubdeskHolen(namen, true);
      expect(gespeichert()).toEqual(['101234:gruppe', '101234:person:5001', '101234:person:5003']);
      expect(cd.portraits('101234').map(p => [p.name, p.section])).toEqual([['Trainer A', 'Trainer(in)'], ['Kind C', 'Spieler(in)']]);
    } finally {
      db.delete(clubdesk_photo).run();
      delete process.env.CLUBDESK_URL; delete process.env.CLUBDESK_TEAMS; delete process.env.SITE_PHOTOS;
    }
  });
});
