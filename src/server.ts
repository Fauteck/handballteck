/**
 * Der HTTP-Server — für Besucher ohne Anmeldung, ohne Sitzungen, ohne Cookies. Drei
 * öffentliche Flächen (Microsite, Telegram-Webhook, Inline-Bilder), dazu
 * `/healthz` für den Container-Healthcheck.
 *
 * Dazu kommt die Einstellungsseite `/settings` (Konto aus der Umgebung, siehe
 * `routes/settings.ts`) — aus, solange `ADMIN_PASSWORD` fehlt.
 *
 * Die CSP ist die der Microsite: Skripte nur von hier (kein Inline-JS —
 * `app.js` ist eine eigene Route), Stile ebenso (kein `style="…"` im HTML), Bilder von
 * hier oder als Data-URI. Ein Fremdziel hat die Seite nicht.
 */
import Fastify, { LogController, type FastifyInstance, type RouteOptions } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { trustProxy, version, adminPort, siteFrameAncestors } from './config';
import { siteRoutes } from './routes/site';
import { telegramRoutes } from './routes/telegram';
import { settingsRoutes } from './routes/settings';
import { ladeEinstellungen } from './lib/settingsStore';
import { setServiceLogger } from './lib/serviceLogger';
import { getBackoffSnapshot } from './lib/pollerBackoff';
import { getHandballNetStats } from './lib/handballNetClient';
import { rateLimitSchluessel } from './lib/rateLimitKey';
import { sendeNichtGefunden, fehlerAntwort, fehlerProtokolliert, FEHLERSEITE_STIL_HASH } from './lib/fehlerSeite';

/**
 * Die URL, wie sie ins Log geht: ohne das Pfadgeheimnis des Webhooks und
 * ohne die Signatur der Inline-Bilder. Beides wäre sonst im Klartext in jedem
 * Container-Log — und wer das Log liest, könnte den Webhook ansprechen.
 * Ebenso der Schlüssel der Vorschau der Seite (`vorab=`).
 */
export function logUrl(url: string): string {
  return url
    .replace(/^\/telegram\/webhook\/[^/?#]+/, '/telegram/webhook/***')
    .replace(/([?&]t=)[^&#]*/g, '$1***')
    .replace(/([?&]vorab=)[^&#]*/g, '$1***');
}

/**
 * Was der Browser auf dieser Seite nie braucht — Kamera, Standort, Zahlung
 * und die Werbe-Kohorten von Chrome. Helmet setzt diesen Kopf nicht.
 */
export const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()';

/** Was sich auch mit `SITE_FRAME_ANCESTORS` nie einbetten lässt: Einstellungsseite und Webhook. */
const NIE_IM_RAHMEN = /^\/(settings|telegram)(\/|\?|$)/;

/** Ab dieser Dauer steht auch eine gelungene Anfrage im Log. */
const LANGSAM_MS = 1000;

export async function buildServer(opts: { logger?: boolean | object; onRoute?: (route: RouteOptions) => void; adminOnly?: boolean } = {}): Promise<FastifyInstance> {
  // Die auf der Einstellungsseite gespeicherten Werte gehen der Umgebung vor.
  if (!opts.adminOnly) ladeEinstellungen();
  const fastify = Fastify({
    logger: opts.logger ?? {
      level: process.env.LOG_LEVEL || 'info',
      serializers: {
        req: (request: { method: string; url: string; host?: string; ip?: string; socket?: { remotePort?: number } }) => ({
          method: request.method,
          url: logUrl(request.url),
          host: request.host,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        }),
      },
    },
    // Kein Protokoll je Abruf: Am Spieltag lädt jede offene Seite alle 15 Sekunden nach, und zwei Zeilen
    // je Abruf verdrängten die Fehler- und Dienstzeilen aus dem gedeckelten Container-Log (OBS-4-109).
    // Was schiefging oder lange dauerte, schreibt der Hook darunter.
    logController: new LogController({ disableRequestLogging: true }),
    trustProxy: trustProxy(),
    bodyLimit: 256 * 1024,
  });
  fastify.addHook('onResponse', async (request, reply) => {
    if (reply.statusCode < 400 && reply.elapsedTime < LANGSAM_MS) return;
    if (fehlerProtokolliert.has(request)) return;
    request.log.info({ req: request, res: reply, responseTime: reply.elapsedTime }, reply.statusCode >= 400 ? 'Anfrage abgewiesen' : 'Anfrage langsam');
  });
  // Bricht der Besucher oder der Proxy vorher ab, läuft der Hook oben nicht: Gerade die langsamsten
  // Anfragen fehlten sonst im Log.
  const beginn = new WeakMap<object, number>();
  fastify.addHook('onRequest', async request => { beginn.set(request, performance.now()); });
  fastify.addHook('onRequestAbort', async request => {
    const dauer = performance.now() - (beginn.get(request) ?? performance.now());
    if (dauer >= LANGSAM_MS) request.log.info({ req: request, responseTime: dauer }, 'Anfrage abgebrochen');
  });
  setServiceLogger(fastify.log);
  // Eigene Antworten statt Fastifys: Ein 500 nennt dem Aufrufer nicht den Text der Ausnahme,
  // und wer einen alten Link öffnet, bekommt eine Seite mit dem Weg zur Startseite.
  fastify.setErrorHandler(fehlerAntwort);
  // Für den Rate-Limit-Audit der Tests: jede Route zeigen, die registriert wird.
  if (opts.onRoute) fastify.addHook('onRoute', opts.onRoute);

  // Der eigene Anschluss der Einstellungsseite läuft im LAN meist über http. Helmet setzt
  // `upgrade-insecure-requests` und HSTS von sich aus: Der Browser machte dann aus
  // http://<NAS>:3411/settings/settings.js ein https-Ziel, das es dort nicht gibt, und die
  // Seite bliebe bei „Lädt …“. Am öffentlichen Anschluss (https über den Proxy) bleibt beides.
  // Einbetten darf man nur die Microsite — nie den eigenen Anschluss der Einstellungsseite.
  const einbetter = opts.adminOnly ? [] : siteFrameAncestors();
  if (einbetter[0] === '*') fastify.log.warn('SITE_FRAME_ANCESTORS=* — jede fremde Seite darf die Microsite einbetten. Nur zum Testen; danach die Herkünfte der Vereinsseite eintragen.');
  await fastify.register(helmet, {
    strictTransportSecurity: opts.adminOnly ? false : undefined,
    contentSecurityPolicy: {
      directives: {
        ...(opts.adminOnly ? { upgradeInsecureRequests: null } : {}),
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        // Kein 'unsafe-inline': Stile kommen aus `site.css` und `settings.css`. Die eine Ausnahme ist
        // der feste Stilblock der Fehlerseite, über seinen Hash.
        styleSrc: ["'self'", FEHLERSEITE_STIL_HASH],
        imgSrc: ["'self'", 'data:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        manifestSrc: ["'self'"],
        workerSrc: ["'self'"],
        // Die Vereinsseite darf die Microsite einbetten (SITE_FRAME_ANCESTORS); sonst niemand.
        frameAncestors: einbetter.length === 0 ? ["'none'"] : einbetter[0] === '*' ? ['*'] : ["'self'", ...einbetter],
      },
    },
    // X-Frame-Options kennt keine Liste erlaubter Herkünfte: SAMEORIGIN sperrte die Vereinsseite
    // in Browsern aus, die den Kopf neben `frame-ancestors` noch auswerten. Ohne Liste bleibt er.
    xFrameOptions: einbetter.length > 0 ? false : undefined,
    // Die Microsite wird per Link in WhatsApp und Telegram geteilt; deren
    // Vorschau holt `og:image` über denselben Host — kein Cross-Origin-Zwang.
    crossOriginResourcePolicy: { policy: 'same-site' },
  });
  fastify.addHook('onSend', async (request, reply) => {
    reply.header('Permissions-Policy', PERMISSIONS_POLICY);
    // Einstellungsseite und Webhook bleiben auch mit SITE_FRAME_ANCESTORS ohne Rahmen (Clickjacking).
    if (einbetter.length > 0 && NIE_IM_RAHMEN.test(request.url)) {
      const csp = reply.getHeader('content-security-policy');
      if (typeof csp === 'string') reply.header('Content-Security-Policy', csp.replace(/frame-ancestors [^;]*/, "frame-ancestors 'none'"));
      reply.header('X-Frame-Options', 'DENY');
    }
  });
  // SEC-3-005: IPv6 zählt je /64 — sonst wählt, wer ein Präfix hat, für jede Anfrage eine neue Adresse.
  await fastify.register(rateLimit, { global: true, max: 300, timeWindow: '1 minute', keyGenerator: request => rateLimitSchluessel(request.ip) });

  // Unbekannte Adressen: gedrosselt wie jede Route, und dieselbe Antwort wie für eine
  // Mannschaft, die es nicht gibt.
  fastify.setNotFoundHandler({ preHandler: fastify.rateLimit({ max: 120, timeWindow: '1 minute' }) }, (request, reply) => sendeNichtGefunden(request, reply));

  // SEC-1-002: Ohne TRUST_PROXY sieht der Dienst hinter einem Reverse Proxy
  // nur dessen Adresse — dann teilen sich alle Besucher jedes Rate-Limit,
  // und ein einzelner Aufrufer sperrt die Seite für alle. Kommt ein
  // X-Forwarded-For an, obwohl kein Proxy eingetragen ist, einmal warnen.
  if (!trustProxy()) {
    let gewarnt = false;
    fastify.addHook('onRequest', async (request) => {
      if (gewarnt || request.headers['x-forwarded-for'] === undefined) return;
      gewarnt = true;
      request.log.warn({ proxy: request.ip }, 'X-Forwarded-For ohne TRUST_PROXY — alle Besucher teilen sich ein Rate-Limit. TRUST_PROXY auf die Adresse des Reverse Proxys setzen.');
    });
  }

  // Der eigene Anschluss der Einstellungsseite (ADMIN_PORT) bietet nur sie an.
  if (opts.adminOnly) {
    fastify.get('/', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (_request, reply) => reply.redirect('/settings'));
    await fastify.register(settingsRoutes);
    return fastify;
  }

  // Der Healthcheck kommt alle 30 Sekunden; mit `warn` schreibt er keine
  // Zeile pro Abruf, ein Fehler landet trotzdem im Log.
  fastify.get('/healthz', { logLevel: 'warn', config: { rateLimit: false } }, async (_request, reply) => {
    // `ok` bleibt wahr, solange der Prozess antwortet — ein Ausfall der Quelle ist
    // kein Grund, den Container neu zu starten. Wer ihn überwachen will, liest
    // `sync` (ohne Fehlertext; den zeigt nur die Einstellungsseite).
    const snapshot = getBackoffSnapshot('handball', 'team');
    const letzter = snapshot?.lastSuccessAt ?? null;
    return reply.header('Cache-Control', 'no-store').send({
      ok: true,
      ...version(),
      sync: {
        last_success_at: letzter ? new Date(letzter).toISOString() : null,
        last_success_age_s: letzter ? Math.round((Date.now() - letzter) / 1000) : null,
        consecutive_failures: snapshot?.consecutiveFailures ?? 0,
        source: getHandballNetStats(),
      },
    });
  });
  fastify.get('/robots.txt', async (_request, reply) => {
    return reply.header('Content-Type', 'text/plain; charset=utf-8').send('User-agent: *\nDisallow: /\n');
  });

  await fastify.register(telegramRoutes);
  // Mit ADMIN_PORT hängt die Einstellungsseite nur am eigenen Anschluss.
  if (adminPort() === null) await fastify.register(settingsRoutes);
  await fastify.register(siteRoutes);
  return fastify;
}
