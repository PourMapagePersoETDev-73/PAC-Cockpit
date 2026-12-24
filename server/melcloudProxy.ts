import type {
  DayZoneArchive,
  EcodanState,
  EnergyHistoryPoint,
  MelcloudErrorEntry,
  MirrorHistoryPoint,
  OperationMode,
  RealtimeSample,
  SummerEcsDaySample,
  TariffConfig,
  WifiDiagnostics,
  ZoneControlMode,
} from '../src/shared/types.ts';
import {
  buildMirrorHistoryFromHourly,
  computeCurrentPrice,
  createInitialEcodanState,
  dissociateZones,
  interpolateCurve,
} from './ecodanEngine.ts';
import {
  buildMelcloudZoneStats,
  buildSimulationDayArchive,
  getParisEpochMs,
  mergeInternalSeriesIntoCache,
  operationModeToRegime,
  parseReportTimestamp,
  type InternalTimelinePoint,
  type LiveZoneSample,
} from './zoneStatsEngine.ts';

const MELCLOUD_HOME_CANDIDATE_URLS = [
  'https://melcloudhome.com/api/user/context',
  'https://mobile.bff.melcloudhome.com/api/user/context',
  'https://mobile.bff.melcloudhome.com/context',
  'https://melcloudhome.com/bff/context',
];
const MELCLOUD_CLASSIC_BASE = 'https://app.melcloud.com/Mitsubishi.Wifi.Client';
const ENERGY_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const INTERNAL_TEMP_REFRESH_INTERVAL_MS = 45 * 1000;
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface MelcloudCredentials {
  platform: 'melcloud_home' | 'melcloud_classic';
  username?: string;
  password?: string;
  homeSessionToken?: string;
}

export interface MelcloudSessionAuth {
  platform: 'melcloud_home' | 'melcloud_classic';
  homeBaseUrl?: string;
  contextKey?: string;
  homeAuthHeader?: string;
  homeCookieHeader?: string;
  accountLabel: string;
  deviceId: string;
  buildingId?: number;
  lastEnergySyncMs?: number;
  lastInternalSyncMs?: number;
  lastKnownOutdoorTemp?: number;
  lastEnergyData?: {
    hourlyHistory?: EnergyHistoryPoint[];
    yesterdayHourlyHistory?: EnergyHistoryPoint[];
    dailyHistory?: EnergyHistoryPoint[];
    monthlyHistory?: EnergyHistoryPoint[];
    liveOutdoorTemp?: number;
    weeklyScop?: number;
    officialOutdoorAvgByDay?: Record<string, number>;
    extraReportMaps?: ExtraReportMaps;
  };
  internalPointHistory?: InternalTimelinePoint[];
  liveZoneSamples?: LiveZoneSample[];
  backfilledSlices?: Record<string, boolean>;
  dayArchiveCache?: Record<
    string,
    {
      hourlyHistory: EnergyHistoryPoint[];
      points: InternalTimelinePoint[];
      officialOutdoorAvg?: number | null;
    }
  >;
  /** Strictly held in server RAM to auto-refresh short-lived MELCloud Home BFF cookies */
  reauthCredentials?: { username: string; password: string };
  lastReauthAttemptMs?: number;
}

export interface MelcloudUnitMeta {
  unitModel?: string;
  controllerVersion?: string;
  wifiAdapter?: string;
  flowTempEstimated?: boolean;
  powerEstimatedFromEnergy?: boolean;
  internalTempSource?: 'melcloud_report' | 'estimated';
  roomTempResolution?: 0.5 | 0.1;
}

interface CombinedReportPoint {
  x?: string;
  y?: number;
  X?: string;
  Y?: number;
}

interface CombinedReportDataset {
  id?: string;
  Id?: string;
  label?: string;
  Label?: string;
  data?: CombinedReportPoint[];
  Data?: CombinedReportPoint[];
}

interface CombinedReportBlock {
  datasets?: CombinedReportDataset[];
  Datasets?: CombinedReportDataset[];
  to?: string;
  To?: string;
  totalConsumedEnergyForPeriod?: number;
  totalProducedEnergyForPeriod?: number;
  scop?: number;
  averageOutdoorTemperature?: number;
}

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function safeNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function safeBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function buildHomeHeaders(auth: {
  homeAuthHeader?: string;
  homeCookieHeader?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json, text/plain, */*',
    'x-csrf': '1',
    'User-Agent': BROWSER_USER_AGENT,
  };
  if (auth.homeAuthHeader) headers.Authorization = auth.homeAuthHeader;
  if (auth.homeCookieHeader) headers.Cookie = auth.homeCookieHeader;
  return headers;
}

interface StoredCookie {
  name: string;
  value: string;
  domain: string;
  hostOnly: boolean;
  path: string;
}

class TransientCookieJar {
  private cookies: StoredCookie[] = [];

  storeFromResponse(requestUrl: string, res: globalThis.Response): void {
    const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawList = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
    if (!rawList || rawList.length === 0) return;

    const reqHost = new URL(requestUrl).hostname.toLowerCase();

    for (const raw of rawList) {
      const parts = raw.split(';').map((p) => p.trim());
      const first = parts[0] ?? '';
      const eqIdx = first.indexOf('=');
      if (eqIdx <= 0) continue;

      const name = first.slice(0, eqIdx).trim();
      const value = first.slice(eqIdx + 1).trim();

      let domain = reqHost;
      let hostOnly = true;
      let cookiePath = '/';
      let expired = value === '';

      for (let i = 1; i < parts.length; i++) {
        const attr = parts[i];
        const attrEq = attr.indexOf('=');
        const attrName = (attrEq >= 0 ? attr.slice(0, attrEq) : attr).trim().toLowerCase();
        const attrVal = attrEq >= 0 ? attr.slice(attrEq + 1).trim() : '';

        if (attrName === 'domain' && attrVal) {
          domain = attrVal.replace(/^\./, '').toLowerCase();
          hostOnly = false;
        } else if (attrName === 'path' && attrVal) {
          cookiePath = attrVal;
        } else if (attrName === 'max-age') {
          const secs = Number(attrVal);
          if (Number.isFinite(secs) && secs <= 0) expired = true;
        } else if (attrName === 'expires' && attrVal) {
          const ts = Date.parse(attrVal);
          if (Number.isFinite(ts) && ts <= Date.now()) expired = true;
        }
      }

      this.cookies = this.cookies.filter(
        (c) => !(c.name === name && c.domain === domain && c.path === cookiePath)
      );

      if (!expired) {
        this.cookies.push({ name, value, domain, hostOnly, path: cookiePath });
      }
    }
  }

  getHeader(targetUrl: string): string {
    const u = new URL(targetUrl);
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname || '/';

    const matched = new Map<string, string>();
    for (const c of this.cookies) {
      const domainOk = c.hostOnly
        ? host === c.domain
        : host === c.domain || host.endsWith(`.${c.domain}`);
      if (!domainOk) continue;

      const pathOk =
        c.path === '/' ||
        pathname === c.path ||
        pathname.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`);
      if (!pathOk) continue;

      matched.set(c.name, c.value);
    }

    return Array.from(matched.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(parseInt(hex, 16))
    )
    .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

function extractHtmlForm(
  html: string,
  preferredName?: string
): { action: string; method: string; inputs: Record<string, string> } | null {
  const formRegex = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let chosenAttrs = '';
  let chosenBody = '';

  let match: RegExpExecArray | null;
  while ((match = formRegex.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const body = match[2] ?? '';
    if (!chosenBody) {
      chosenAttrs = attrs;
      chosenBody = body;
    }
    if (preferredName && new RegExp(`name=["']${preferredName}["']`, 'i').test(attrs)) {
      chosenAttrs = attrs;
      chosenBody = body;
      break;
    }
  }

  if (!chosenAttrs && !chosenBody) return null;

  const actionMatch = chosenAttrs.match(/\baction\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const methodMatch = chosenAttrs.match(/\bmethod\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
  const action = decodeHtmlEntities((actionMatch?.[1] ?? actionMatch?.[2] ?? actionMatch?.[3] ?? '').trim());
  const method = (methodMatch?.[1] ?? methodMatch?.[2] ?? methodMatch?.[3] ?? 'GET').toUpperCase();

  const inputs: Record<string, string> = {};
  const inputRegex = /<input\b([^>]*)>/gi;
  let inMatch: RegExpExecArray | null;
  while ((inMatch = inputRegex.exec(chosenBody)) !== null) {
    const attrs = inMatch[1] ?? '';
    const nameMatch = attrs.match(/\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    if (!nameMatch) continue;
    const name = decodeHtmlEntities(nameMatch[1] ?? nameMatch[2] ?? nameMatch[3] ?? '');
    if (!name) continue;
    const valMatch = attrs.match(/\bvalue\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const val = decodeHtmlEntities(valMatch?.[1] ?? valMatch?.[2] ?? valMatch?.[3] ?? '');
    inputs[name] = val;
  }

  return { action, method, inputs };
}

async function loginMelcloudHomeWithCredentials(
  email: string,
  password: string
): Promise<{
  homeCookieHeader: string;
  contextData: Record<string, unknown>;
  workingContextUrl: string;
}> {
  const cleanEmail = email.trim();
  if (!cleanEmail || !password) {
    throw new Error('Identifiant et mot de passe MELCloud Home requis.');
  }

  const jar = new TransientCookieJar();
  const baseBrowserHeaders = {
    'User-Agent': BROWSER_USER_AGENT,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8',
  };

  let currentUrl = MELCLOUD_HOME_CANDIDATE_URLS[0];
  let loginHtml = '';
  let loginResStatus = 0;

  // Step 1: Follow OIDC redirect chain from melcloudhome.com -> auth.melcloudhome.com -> Amazon Cognito
  for (let hop = 0; hop < 14; hop++) {
    const cookie = jar.getHeader(currentUrl);
    const res = await fetch(currentUrl, {
      method: 'GET',
      headers: cookie ? { ...baseBrowserHeaders, Cookie: cookie } : baseBrowserHeaders,
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
    });
    jar.storeFromResponse(currentUrl, res);
    loginResStatus = res.status;

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) break;
      currentUrl = new URL(loc, currentUrl).toString();
      continue;
    }

    loginHtml = await res.text();
    break;
  }

  if (!loginHtml || loginResStatus >= 400) {
    throw new Error(
      `Impossible de joindre la page d’authentification MELCloud Home (HTTP ${loginResStatus || 502}).`
    );
  }

  if (/cf-turnstile|g-recaptcha|h-captcha/i.test(loginHtml)) {
    throw new Error(
      'MELCloud Home demande une vérification anti-bot. Utilisez la méthode avancée par cURL ci-dessous.'
    );
  }

  const signInForm = extractHtmlForm(loginHtml, 'cognitoSignInForm');
  if (!signInForm || !signInForm.inputs._csrf || !signInForm.action) {
    throw new Error(
      'Formulaire de connexion MELCloud Home non reconnu. Utilisez la méthode avancée par cURL ci-dessous.'
    );
  }

  // Step 2: Submit credentials to Amazon Cognito login form
  const postUrl = new URL(signInForm.action, currentUrl).toString();
  const payload = new URLSearchParams({
    _csrf: signInForm.inputs._csrf,
    username: cleanEmail,
    password,
    cognitoAsfData: signInForm.inputs.cognitoAsfData ?? '',
    signInSubmitButton: signInForm.inputs.signInSubmitButton ?? 'Sign in',
  });

  const postCookie = jar.getHeader(postUrl);
  let nextRes = await fetch(postUrl, {
    method: 'POST',
    headers: {
      ...baseBrowserHeaders,
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: new URL(currentUrl).origin,
      Referer: currentUrl,
      ...(postCookie ? { Cookie: postCookie } : {}),
    },
    body: payload.toString(),
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
  });
  jar.storeFromResponse(postUrl, nextRes);
  currentUrl = postUrl;

  // Step 3: Follow OIDC callback redirects and any HTML form_post auto-submit forms back to melcloudhome.com
  for (let hop = 0; hop < 20; hop++) {
    if (nextRes.status >= 300 && nextRes.status < 400) {
      const loc = nextRes.headers.get('location');
      if (!loc) break;
      currentUrl = new URL(loc, currentUrl).toString();
      const ch = jar.getHeader(currentUrl);
      nextRes = await fetch(currentUrl, {
        method: 'GET',
        headers: ch ? { ...baseBrowserHeaders, Cookie: ch } : baseBrowserHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000),
      });
      jar.storeFromResponse(currentUrl, nextRes);
      continue;
    }

    const html = await nextRes.text();
    const host = new URL(currentUrl).hostname.toLowerCase();

    if (host.includes('amazoncognito.com')) {
      const errMatch = html.match(/id=["']loginErrorMessage["'][^>]*>([\s\S]*?)<\/p>/i);
      const rawErr = errMatch
        ? decodeHtmlEntities(errMatch[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
        : '';
      if (rawErr) {
        if (/incorrect username or password|user does not exist/i.test(rawErr)) {
          throw new Error('Email ou mot de passe MELCloud Home incorrect.');
        }
        if (/attempts exceeded/i.test(rawErr)) {
          throw new Error(
            'Trop de tentatives échouées sur MELCloud Home. Patientez quelques minutes avant de réessayer.'
          );
        }
        throw new Error(`Connexion MELCloud Home refusée (${rawErr}).`);
      }

      if (/cf-turnstile|g-recaptcha|h-captcha/i.test(html)) {
        throw new Error(
          'Vérification anti-bot requise par MELCloud Home. Utilisez la méthode avancée par cURL ci-dessous.'
        );
      }

      if (/totp|mfa|verificationCode|newPassword|confirmUser/i.test(html)) {
        throw new Error(
          'Votre compte MELCloud Home demande une validation 2FA ou un changement de mot de passe. Connectez-vous d’abord sur melcloudhome.com.'
        );
      }
    }

    // Handle OIDC response_mode=form_post auto-submitting HTML forms
    const autoForm = extractHtmlForm(html);
    if (
      autoForm &&
      autoForm.method === 'POST' &&
      autoForm.action &&
      !autoForm.inputs._csrf &&
      (autoForm.inputs.code !== undefined ||
        autoForm.inputs.id_token !== undefined ||
        autoForm.inputs.state !== undefined)
    ) {
      const formTarget = new URL(autoForm.action, currentUrl).toString();
      const formCookie = jar.getHeader(formTarget);
      nextRes = await fetch(formTarget, {
        method: 'POST',
        headers: {
          ...baseBrowserHeaders,
          'Content-Type': 'application/x-www-form-urlencoded',
          Origin: new URL(currentUrl).origin,
          Referer: currentUrl,
          ...(formCookie ? { Cookie: formCookie } : {}),
        },
        body: new URLSearchParams(autoForm.inputs).toString(),
        redirect: 'manual',
        signal: AbortSignal.timeout(12_000),
      });
      jar.storeFromResponse(formTarget, nextRes);
      currentUrl = formTarget;
      continue;
    }

    if (host.endsWith('melcloudhome.com') && nextRes.ok) {
      break;
    }

    break;
  }

  // Step 4: Verify authenticated context JSON on melcloudhome.com
  let homeCookieHeader = jar.getHeader(MELCLOUD_HOME_CANDIDATE_URLS[0]);
  if (!homeCookieHeader) {
    throw new Error(
      'Authentification MELCloud Home incomplète. Vérifiez vos identifiants ou utilisez la méthode avancée par cURL.'
    );
  }

  for (const url of MELCLOUD_HOME_CANDIDATE_URLS) {
    const headers = buildHomeHeaders({ homeCookieHeader });
    const result = await fetchHomeJson<Record<string, unknown>>(url, headers, 12_000);
    if (result.data) {
      homeCookieHeader = mergeSetCookies(homeCookieHeader, result.res) ?? homeCookieHeader;
      return {
        homeCookieHeader,
        contextData: result.data,
        workingContextUrl: url,
      };
    }
  }

  throw new Error(
    'Session MELCloud Home non reconnue après connexion. Vérifiez vos identifiants ou utilisez la méthode avancée par cURL.'
  );
}

function mergeSetCookies(
  existingCookie: string | undefined,
  res: globalThis.Response
): string | undefined {
  const getSetCookieFn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookieFn === 'function' ? getSetCookieFn.call(res.headers) : [];
  if (!setCookies || setCookies.length === 0) return existingCookie;

  const cookieMap = new Map<string, string>();
  if (existingCookie) {
    for (const part of existingCookie.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        cookieMap.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim());
      }
    }
  }
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0] ?? '';
    const idx = firstPart.indexOf('=');
    if (idx > 0) {
      const k = firstPart.slice(0, idx).trim();
      const v = firstPart.slice(idx + 1).trim();
      if (v) cookieMap.set(k, v);
    }
  }
  if (cookieMap.size === 0) return existingCookie;
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchHomeJson<T>(
  url: string,
  headers: Record<string, string>,
  timeoutMs = 12_000
): Promise<{ status: number; data: T | null; res: globalThis.Response; redirectedToLogin: boolean }> {
  const res = await fetch(url, {
    method: 'GET',
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status >= 300 && res.status < 400) {
    return { status: res.status, data: null, res, redirectedToLogin: true };
  }
  if (!res.ok) {
    return { status: res.status, data: null, res, redirectedToLogin: false };
  }
  const ct = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!ct.includes('json')) {
    return { status: res.status, data: null, res, redirectedToLogin: ct.includes('html') };
  }
  const data = (await res.json()) as T;
  return { status: res.status, data, res, redirectedToLogin: false };
}

function mapHomeZoneControlMode(rawMode: string | undefined): ZoneControlMode {
  const normalized = (rawMode ?? '').toLowerCase();
  if (normalized.includes('curve')) return 'compensation_curve';
  if (normalized.includes('flow')) return 'flow_temp';
  return 'room_thermostat';
}

function mapHomeOperationMode(
  rawStatus: string | undefined,
  power: boolean,
  inStandby: boolean,
  holiday: boolean,
  forcedDhw: boolean,
  hasZone2: boolean
): OperationMode {
  if (!power) return 'off';
  if (holiday) return 'holiday';
  const normalized = (rawStatus ?? '').toLowerCase();
  if (forcedDhw || normalized.includes('hotwater') || normalized.includes('dhw')) return 'dhw';
  if (normalized.includes('defrost')) return 'defrost';
  if (inStandby || normalized.includes('stop') || normalized.includes('idle')) return 'idle';
  if (normalized.includes('heating') || normalized.includes('heat')) {
    return hasZone2 ? 'heating_both' : 'heating_z1';
  }
  return 'idle';
}

function extractMelcloudHomeCredentials(rawInput: string): {
  homeAuthHeader?: string;
  homeCookieHeader?: string;
} {
  const normalized = rawInput
    .replace(/\^\r?\n/g, ' ')
    .replace(/\\\r?\n/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim();

  if (!normalized || normalized.length < 12) {
    throw new Error('Veuillez coller la commande cURL, le Cookie ou le jeton MELCloud Home.');
  }

  let homeAuthHeader: string | undefined;
  let homeCookieHeader: string | undefined;

  if (/^curl(?:\.exe)?\s+/i.test(normalized)) {
    const cookieFlagMatch =
      normalized.match(/(?:^|\s)(?:-b|--cookie)\s+'([^']+)'/i) ??
      normalized.match(/(?:^|\s)(?:-b|--cookie)\s+"([^"]+)"/i) ??
      normalized.match(/-H\s+'cookie\s*:\s*([^']+)'/i) ??
      normalized.match(/-H\s+"cookie\s*:\s*([^"]+)"/i);
    if (cookieFlagMatch?.[1]) {
      homeCookieHeader = cookieFlagMatch[1].trim();
    }

    const authHeaderMatch =
      normalized.match(/-H\s+'authorization\s*:\s*([^']+)'/i) ??
      normalized.match(/-H\s+"authorization\s*:\s*([^"]+)"/i);
    if (authHeaderMatch?.[1]) {
      homeAuthHeader = authHeaderMatch[1].trim();
    }

    if (!homeCookieHeader && !homeAuthHeader) {
      throw new Error(
        'Commande cURL détectée mais aucun en-tête Cookie ou Authorization trouvé. Vérifiez que vous avez bien copié la requête après connexion.'
      );
    }
    return { homeAuthHeader, homeCookieHeader };
  }

  const stripped = normalized.replace(/^(authorization|cookie)\s*:\s*/i, '').trim();
  if (stripped.toLowerCase().startsWith('bearer ')) {
    homeAuthHeader = stripped;
  } else if (stripped.includes('=')) {
    homeCookieHeader = stripped;
  } else {
    homeAuthHeader = `Bearer ${stripped}`;
  }
  return { homeAuthHeader, homeCookieHeader };
}

function findHomeAtwUnit(
  data: Record<string, unknown>,
  preferredDeviceId?: string
): { unit: Record<string, unknown>; buildingName: string } | null {
  const allBuildings = [
    ...(Array.isArray(data.buildings) ? data.buildings : []),
    ...(Array.isArray(data.guestBuildings) ? data.guestBuildings : []),
  ];

  for (const b of allBuildings) {
    const building = b as Record<string, unknown>;
    const atwUnits = Array.isArray(building.airToWaterUnits)
      ? (building.airToWaterUnits as Array<Record<string, unknown>>)
      : [];
    if (atwUnits.length > 0) {
      const matched = preferredDeviceId
        ? atwUnits.find((u) => String(u.id) === preferredDeviceId) ?? atwUnits[0]
        : atwUnits[0];
      return {
        unit: matched,
        buildingName: typeof building.name === 'string' ? building.name : '',
      };
    }
  }
  return null;
}

function getParisDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  hour: number;
  ymd: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const year = Number(getPart('year'));
  const month = Number(getPart('month'));
  const day = Number(getPart('day'));
  const hour = Number(getPart('hour')) % 24;
  return {
    year,
    month,
    day,
    hour,
    ymd: `${getPart('year')}-${getPart('month')}-${getPart('day')}`,
  };
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function parisYmdHourToIso(ymd: string, hour: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const guessMs = Date.UTC(y, m - 1, d, hour, 0, 0);
  const p = getParisDateParts(new Date(guessMs));
  const [py, pm, pd] = p.ymd.split('-').map(Number);
  const parisAsUtcMs = Date.UTC(py, pm - 1, pd, p.hour, 0, 0);
  return new Date(guessMs - (parisAsUtcMs - guessMs)).toISOString();
}

function formatMelcloudUtcReportIso(date: Date): string {
  const d = new Date(date.getTime());
  d.setUTCSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:00.0000000Z`;
}

function formatMelcloudParisReportIso(date: Date, alignToHour = false): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const h = String(Number(getPart('hour')) % 24).padStart(2, '0');
  const m = alignToHour ? '00' : getPart('minute').padStart(2, '0');
  return `${getPart('year')}-${getPart('month')}-${getPart('day')}T${h}:${m}:00.0000000`;
}

function formatMelcloudActualSpaceUtc(date: Date): string {
  const d = new Date(date.getTime());
  d.setUTCSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}`;
}

function buildReportCandidateUrls(
  contextUrl: string,
  reportEndpoint: 'internaltemperatures' | 'comfort-graph' | 'combined-energy',
  query: string
): string[] {
  const u = new URL(contextUrl);
  const origin = u.origin;
  const isMobileBff = u.hostname.toLowerCase().startsWith('mobile.bff.');
  return isMobileBff
    ? [`${origin}/report/v1/${reportEndpoint}?${query}`, `${origin}/api/v1/report/${reportEndpoint}?${query}`]
    : [`${origin}/api/v1/report/${reportEndpoint}?${query}`, `${origin}/api/report/v1/${reportEndpoint}?${query}`];
}

function buildTelemetryActualUrls(contextUrl: string, unitId: string, query: string): string[] {
  const u = new URL(contextUrl);
  const origin = u.origin;
  const encodedId = encodeURIComponent(unitId);
  const isMobileBff = u.hostname.toLowerCase().startsWith('mobile.bff.');
  return isMobileBff
    ? [
        `${origin}/telemetry/actual/${encodedId}?${query}`,
        `${origin}/telemetry/telemetry/actual/${encodedId}?${query}`,
        `${origin}/api/telemetry/actual/${encodedId}?${query}`,
      ]
    : [
        `${origin}/api/telemetry/actual/${encodedId}?${query}`,
        `${origin}/api/telemetry/telemetry/actual/${encodedId}?${query}`,
      ];
}

async function fetchCombinedReport(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>,
  period: 'Daily' | 'Weekly' | 'Monthly',
  fromIso: string,
  toIso: string
): Promise<CombinedReportBlock | null> {
  const query = `unitId=${encodeURIComponent(unitId)}&period=${period}&from=${encodeURIComponent(
    fromIso
  )}&to=${encodeURIComponent(toIso)}`;
  const urls = buildReportCandidateUrls(contextUrl, 'combined-energy', query);

  for (const url of urls) {
    try {
      const { data } = await fetchHomeJson<CombinedReportBlock | CombinedReportBlock[]>(url, headers, 10_000);
      const block = Array.isArray(data) ? data[0] : data;
      if (block && Array.isArray(block.datasets ?? block.Datasets)) {
        return block;
      }
    } catch {
      // Non-fatal fallback
    }
  }
  return null;
}

function extractDatasetMap(
  block: CombinedReportBlock | null,
  datasetId: string,
  keySliceLen: number
): { map: Map<string, number>; latest?: { x: string; y: number } } {
  const map = new Map<string, number>();
  const datasets = block?.datasets ?? block?.Datasets;
  if (!block || !Array.isArray(datasets)) return { map };
  const ds = datasets.find((d) => (d.id ?? d.Id ?? '').toLowerCase() === datasetId.toLowerCase());
  const data = ds?.data ?? ds?.Data;
  if (!ds || !Array.isArray(data)) return { map };

  const tempAccum = new Map<string, { sum: number; count: number }>();
  let latest: { x: string; y: number } | undefined;
  let latestMs = -Infinity;

  for (const pt of data) {
    const px = pt?.x ?? pt?.X;
    const py = pt?.y ?? pt?.Y;
    if (typeof px !== 'string' || typeof py !== 'number' || !Number.isFinite(py)) {
      continue;
    }
    const parsed = parseReportTimestamp(px);
    const parisKey = parsed
      ? keySliceLen <= 10
        ? parsed.tsKey.slice(0, keySliceLen)
        : parsed.hourKey.slice(0, keySliceLen)
      : px.slice(0, keySliceLen);

    if (datasetId === 'outside_temperature') {
      const acc = tempAccum.get(parisKey) ?? { sum: 0, count: 0 };
      acc.sum += py;
      acc.count += 1;
      tempAccum.set(parisKey, acc);
    } else {
      map.set(parisKey, round2(py));
    }

    const ptMs = parsed?.ms ?? Date.parse(px);
    if (Number.isFinite(ptMs) ? ptMs >= latestMs : !latest || px >= latest.x) {
      if (Number.isFinite(ptMs)) latestMs = ptMs;
      latest = { x: px, y: py };
    }
  }

  if (datasetId === 'outside_temperature') {
    for (const [k, acc] of tempAccum.entries()) {
      map.set(k, round2(acc.sum / acc.count));
    }
  }
  return { map, latest };
}

function isOnExactHourStamp(iso: string): boolean {
  const match = iso.match(/T\d{2}:(\d{2}):(\d{2})/);
  if (!match) return false;
  return match[1] === '00' && match[2] === '00';
}

export function extractGenuineReportDataset(
  block: CombinedReportBlock | null,
  exactIds: string[],
  fuzzyMatchers: string[],
  options: {
    keySliceLen?: number;
    roundDecimals?: 1 | 2;
    ignoreFlat25?: boolean;
    allowHourlyFallback?: boolean;
    keepExactHourPoints?: boolean;
    excludeMatchers?: string[];
  } = {}
): {
  map: Map<string, number>;
  points: Array<{ x: string; y: number }>;
  latest?: { x: string; y: number };
  previous?: { x: string; y: number };
  lookback?: { x: string; y: number };
} {
  const keySliceLen = options.keySliceLen ?? 13;
  const roundDecimals = options.roundDecimals ?? 1;
  const ignoreFlat25 = options.ignoreFlat25 ?? true;
  const allowHourlyFallback = options.allowHourlyFallback ?? false;
  const keepExactHourPoints = options.keepExactHourPoints ?? false;
  const excludeLower = (options.excludeMatchers ?? []).map((s) => s.toLowerCase());

  const map = new Map<string, number>();
  const datasets = block?.datasets ?? block?.Datasets;
  if (!block || !Array.isArray(datasets)) return { map, points: [] };

  const exactLower = exactIds.map((s) => s.toLowerCase());
  const fuzzyLower = fuzzyMatchers.map((s) => s.toLowerCase());
  const notExcluded = (id: string, label: string) =>
    excludeLower.length === 0 || !excludeLower.some((ex) => id.includes(ex) || label.includes(ex));

  let ds = datasets.find((d) => exactLower.includes((d.id ?? d.Id ?? '').toLowerCase()));
  if (!ds && fuzzyLower.length > 0) {
    // Pass 1: exact ID or exact label match
    ds = datasets.find((d) => {
      const id = (d.id ?? d.Id ?? '').toLowerCase();
      const label = (d.label ?? d.Label ?? '').toLowerCase().trim();
      return notExcluded(id, label) && fuzzyLower.some((m) => id === m || label === m);
    });
  }
  if (!ds && fuzzyLower.length > 0) {
    // Pass 2: substring match respecting exclusions
    ds = datasets.find((d) => {
      const id = (d.id ?? d.Id ?? '').toLowerCase();
      const label = (d.label ?? d.Label ?? '').toLowerCase().trim();
      return notExcluded(id, label) && fuzzyLower.some((m) => id.includes(m) || label.includes(m));
    });
  }

  const rawData = ds?.data ?? ds?.Data;
  if (!ds || !Array.isArray(rawData)) return { map, points: [] };

  const rawTo = block.to ?? block.To;
  const echoPrefix = typeof rawTo === 'string' && rawTo.length >= 19 ? rawTo.slice(0, 19) : null;

  const nowPlus10Ms = Date.now() + 10 * 60_000;
  const parisCutoffIso = formatMelcloudParisReportIso(new Date(nowPlus10Ms), false).slice(0, 19);

  const nonEchoPoints: Array<{ x: string; y: number }> = [];
  for (const pt of rawData) {
    const px = pt?.x ?? pt?.X;
    const py = pt?.y ?? pt?.Y;
    if (typeof px !== 'string' || typeof py !== 'number' || !Number.isFinite(py)) {
      continue;
    }
    if (echoPrefix && px.slice(0, 19) === echoPrefix) {
      continue; // Strip synthetic "to" echo point (ADR-029)
    }
    const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(px);
    if (hasExplicitTz) {
      const ptMs = Date.parse(px);
      if (Number.isFinite(ptMs) && ptMs > nowPlus10Ms) {
        continue;
      }
    } else if (px.length >= 19 && px.slice(0, 19) > parisCutoffIso) {
      continue;
    }
    nonEchoPoints.push({
      x: px,
      y: roundDecimals === 1 ? round1(py) : round2(py),
    });
  }

  const subHourPoints = nonEchoPoints.filter((p) => !isOnExactHourStamp(p.x));
  const selectedPoints = keepExactHourPoints
    ? nonEchoPoints
    : subHourPoints.length > 0
    ? subHourPoints
    : allowHourlyFallback
    ? nonEchoPoints
    : [];

  if (selectedPoints.length === 0) {
    return { map, points: [] };
  }

  // Absent hardware sensors in MELCloud Home internaltemperatures often return a flat 25.0 placeholder
  if (ignoreFlat25 && selectedPoints.every((p) => Math.abs(p.y - 25) < 0.001)) {
    return { map, points: [] };
  }

  selectedPoints.sort((a, b) => a.x.localeCompare(b.x));

  for (const pt of selectedPoints) {
    const parsed = keySliceLen === 13 ? parseReportTimestamp(pt.x) : null;
    const key = parsed ? parsed.hourKey : pt.x.slice(0, keySliceLen);
    map.set(key, pt.y);
  }

  const latest = selectedPoints[selectedPoints.length - 1];
  const previous = selectedPoints.length >= 2 ? selectedPoints[selectedPoints.length - 2] : undefined;

  // Pick a lookback baseline ~4–20 minutes before latest to smooth 1-minute quantization noise
  let lookback = previous;
  const latestMs = Date.parse(latest.x);
  if (Number.isFinite(latestMs) && selectedPoints.length >= 3) {
    for (let i = selectedPoints.length - 2; i >= 0; i--) {
      const pt = selectedPoints[i];
      const ptMs = Date.parse(pt.x);
      if (!Number.isFinite(ptMs)) continue;
      const ageMs = latestMs - ptMs;
      if (ageMs >= 4 * 60_000) {
        lookback = pt;
        break;
      }
    }
  }

  return { map, points: selectedPoints, latest, previous, lookback };
}

export interface ExtraReportMaps {
  flow?: Map<string, number>;
  ret?: Map<string, number>;
  roomZ1?: Map<string, number>;
  roomZ2?: Map<string, number>;
  targetZ1?: Map<string, number>;
  targetZ2?: Map<string, number>;
  targetTank?: Map<string, number>;
  tank?: Map<string, number>;
  latestFlow?: number;
  latestReturn?: number;
  prevFlow?: number;
  prevReturn?: number;
  prevDeltaT?: number;
  latestFlowAt?: string;
  explicitFlowZ1?: number;
  prevFlowZ1?: number;
  explicitReturnZ1?: number;
  prevReturnZ1?: number;
  explicitFlowZ2?: number;
  prevFlowZ2?: number;
  explicitReturnZ2?: number;
  prevReturnZ2?: number;
  latestRoomZ1?: number;
  prevRoomZ1?: number;
  latestRoomZ1At?: string;
  latestRoomZ2?: number;
  prevRoomZ2?: number;
  latestRoomZ2At?: string;
  latestTargetZ1?: number;
  latestTargetZ1At?: string;
  latestTargetZ2?: number;
  latestTargetZ2At?: string;
  latestTargetTank?: number;
  latestTank?: number;
  latestOutdoor?: number;
  hasRealInternal?: boolean;
  seriesPoints?: {
    flow?: Array<{ x: string; y: number }>;
    ret?: Array<{ x: string; y: number }>;
    flowZ1?: Array<{ x: string; y: number }>;
    retZ1?: Array<{ x: string; y: number }>;
    flowZ2?: Array<{ x: string; y: number }>;
    retZ2?: Array<{ x: string; y: number }>;
    tank?: Array<{ x: string; y: number }>;
    roomZ1?: Array<{ x: string; y: number }>;
    roomZ2?: Array<{ x: string; y: number }>;
    targetZ1?: Array<{ x: string; y: number }>;
    targetZ2?: Array<{ x: string; y: number }>;
    targetTank?: Array<{ x: string; y: number }>;
  };
}

export function parseInternalTemperaturesBlocks(blocks: unknown[]): ExtraReportMaps {
  const extra: ExtraReportMaps = {};
  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== 'object') continue;
    const block = rawBlock as CombinedReportBlock;
    const datasets = block.datasets ?? block.Datasets;
    if (!Array.isArray(datasets)) continue;

    const flowDs = extractGenuineReportDataset(
      block,
      ['flow_temperature'],
      ['intemp_report.dataset.labels.flow_temperature', 'température départ', 'flow temperature'],
      { ignoreFlat25: true, allowHourlyFallback: true, excludeMatchers: ['zone', 'chaudi', 'boiler'] }
    );
    const retDs = extractGenuineReportDataset(
      block,
      ['return_temperature'],
      ['intemp_report.dataset.labels.return_temperature', 'température de retour', 'return temperature'],
      { ignoreFlat25: true, allowHourlyFallback: true, excludeMatchers: ['zone', 'chaudi', 'boiler'] }
    );
    const flowZ1Ds = extractGenuineReportDataset(
      block,
      [
        'flow_temperature_zone1',
        'flow_temperature_zone_1',
        'flow_temperature_z1',
        'flowtemperaturezone1',
        'zone1_flow_temperature',
      ],
      [
        'intemp_report.dataset.labels.flow_temperature_zone1',
        'intemp_report.dataset.labels.flow_temperature_zone_1',
        'température départ zone 1',
        'départ zone 1',
        'flow temperature zone 1',
      ],
      { ignoreFlat25: true, allowHourlyFallback: true }
    );
    const retZ1Ds = extractGenuineReportDataset(
      block,
      [
        'return_temperature_zone1',
        'return_temperature_zone_1',
        'return_temperature_z1',
        'returntemperaturezone1',
        'zone1_return_temperature',
      ],
      [
        'intemp_report.dataset.labels.return_temperature_zone1',
        'intemp_report.dataset.labels.return_temperature_zone_1',
        'température de retour zone 1',
        'retour zone 1',
        'return temperature zone 1',
      ],
      { ignoreFlat25: true, allowHourlyFallback: true }
    );
    const flowZ2Ds = extractGenuineReportDataset(
      block,
      [
        'flow_temperature_zone2',
        'flow_temperature_zone_2',
        'flow_temperature_z2',
        'flowtemperaturezone2',
        'zone2_flow_temperature',
      ],
      [
        'intemp_report.dataset.labels.flow_temperature_zone2',
        'intemp_report.dataset.labels.flow_temperature_zone_2',
        'température départ zone 2',
        'départ zone 2',
        'flow temperature zone 2',
      ],
      { ignoreFlat25: true, allowHourlyFallback: true }
    );
    const retZ2Ds = extractGenuineReportDataset(
      block,
      [
        'return_temperature_zone2',
        'return_temperature_zone_2',
        'return_temperature_z2',
        'returntemperaturezone2',
        'zone2_return_temperature',
      ],
      [
        'intemp_report.dataset.labels.return_temperature_zone2',
        'intemp_report.dataset.labels.return_temperature_zone_2',
        'température de retour zone 2',
        'retour zone 2',
        'return temperature zone 2',
      ],
      { ignoreFlat25: true, allowHourlyFallback: true }
    );
    const tankDs = extractGenuineReportDataset(
      block,
      ['tank_water_temperature'],
      ['tank_water_temperature', 'température du ballon'],
      { ignoreFlat25: true, allowHourlyFallback: true }
    );

    extra.seriesPoints = extra.seriesPoints ?? {};
    if (flowDs.latest !== undefined) {
      extra.flow = flowDs.map;
      extra.seriesPoints.flow = flowDs.points;
      extra.latestFlow = round1(flowDs.latest.y);
      extra.latestFlowAt = flowDs.latest.x;
      if (flowDs.previous !== undefined) {
        extra.prevFlow = round1(flowDs.previous.y);
      }
      extra.hasRealInternal = true;
    }
    if (retDs.latest !== undefined) {
      extra.ret = retDs.map;
      extra.seriesPoints.ret = retDs.points;
      extra.latestReturn = round1(retDs.latest.y);
      if (retDs.previous !== undefined) {
        extra.prevReturn = round1(retDs.previous.y);
      }
    }
    if (flowZ1Ds.latest !== undefined) {
      extra.seriesPoints.flowZ1 = flowZ1Ds.points;
      extra.explicitFlowZ1 = round1(flowZ1Ds.latest.y);
      if (flowZ1Ds.lookback !== undefined) {
        extra.prevFlowZ1 = round1(flowZ1Ds.lookback.y);
      }
      extra.hasRealInternal = true;
    }
    if (retZ1Ds.latest !== undefined) {
      extra.seriesPoints.retZ1 = retZ1Ds.points;
      extra.explicitReturnZ1 = round1(retZ1Ds.latest.y);
      if (retZ1Ds.lookback !== undefined) {
        extra.prevReturnZ1 = round1(retZ1Ds.lookback.y);
      }
      extra.hasRealInternal = true;
    }
    if (flowZ2Ds.latest !== undefined) {
      extra.seriesPoints.flowZ2 = flowZ2Ds.points;
      extra.explicitFlowZ2 = round1(flowZ2Ds.latest.y);
      if (flowZ2Ds.lookback !== undefined) {
        extra.prevFlowZ2 = round1(flowZ2Ds.lookback.y);
      }
      extra.hasRealInternal = true;
    }
    if (retZ2Ds.latest !== undefined) {
      extra.seriesPoints.retZ2 = retZ2Ds.points;
      extra.explicitReturnZ2 = round1(retZ2Ds.latest.y);
      if (retZ2Ds.lookback !== undefined) {
        extra.prevReturnZ2 = round1(retZ2Ds.lookback.y);
      }
      extra.hasRealInternal = true;
    }
    if (tankDs.latest !== undefined) {
      extra.tank = tankDs.map;
      extra.seriesPoints.tank = tankDs.points;
      extra.latestTank = round1(tankDs.latest.y);
    }
  }

  if (extra.latestFlow === undefined && (extra.explicitFlowZ1 !== undefined || extra.explicitFlowZ2 !== undefined)) {
    extra.latestFlow = Math.max(extra.explicitFlowZ1 ?? 0, extra.explicitFlowZ2 ?? 0);
  }
  if (extra.latestReturn === undefined && (extra.explicitReturnZ1 !== undefined || extra.explicitReturnZ2 !== undefined)) {
    const returns = [extra.explicitReturnZ1, extra.explicitReturnZ2].filter((v): v is number => typeof v === 'number');
    extra.latestReturn = Math.min(...returns);
  }
  if (typeof extra.prevFlow === 'number' && typeof extra.prevReturn === 'number') {
    extra.prevDeltaT = round1(Math.max(0, extra.prevFlow - extra.prevReturn));
  }
  return extra;
}

export function parseComfortGraphBlocks(blocks: unknown[], into: ExtraReportMaps = {}): ExtraReportMaps {
  for (const rawBlock of blocks) {
    if (!rawBlock || typeof rawBlock !== 'object') continue;
    const block = rawBlock as CombinedReportBlock;
    const datasets = block.datasets ?? block.Datasets;
    if (!Array.isArray(datasets)) continue;

    const rz1Ds = extractGenuineReportDataset(
      block,
      ['room_temperature_zone1'],
      ['room_temperature_zone1', 'zone 1 — température ambiante', 'zone 1 - température ambiante'],
      { ignoreFlat25: false, allowHourlyFallback: true, keepExactHourPoints: true }
    );
    const rz2Ds = extractGenuineReportDataset(
      block,
      ['room_temperature_zone2'],
      ['room_temperature_zone2', 'zone 2 : température ambiante', 'zone 2 - température ambiante'],
      { ignoreFlat25: false, allowHourlyFallback: true, keepExactHourPoints: true }
    );
    const tz1Ds = extractGenuineReportDataset(
      block,
      [
        'set_temperature_zone1',
        'set_temperature_zone_1',
        'set_room_temperature_zone1',
        'target_temperature_zone1',
        'settemperaturezone1',
        'comfort_report.dataset.labels.set_temperature_zone1',
        'comfort_report.dataset.labels.set_temperature_zone_1',
      ],
      [
        'température de consigne de la zone 1',
        'consigne de la zone 1',
        'consigne zone 1',
        'set_temperature_zone1',
        'set temperature zone 1',
        'set temperature zone1',
        'target temperature zone 1',
      ],
      {
        ignoreFlat25: false,
        allowHourlyFallback: true,
        keepExactHourPoints: true,
        excludeMatchers: ['zone 2', 'zone2', 'z2', 'ballon', 'tank'],
      }
    );
    const tz2Ds = extractGenuineReportDataset(
      block,
      [
        'set_temperature_zone2',
        'set_temperature_zone_2',
        'set_room_temperature_zone2',
        'target_temperature_zone2',
        'settemperaturezone2',
        'comfort_report.dataset.labels.set_temperature_zone2',
        'comfort_report.dataset.labels.set_temperature_zone_2',
      ],
      [
        'température de consigne de la zone 2',
        'consigne de la zone 2',
        'consigne zone 2',
        'set_temperature_zone2',
        'set temperature zone 2',
        'set temperature zone2',
        'target temperature zone 2',
      ],
      {
        ignoreFlat25: false,
        allowHourlyFallback: true,
        keepExactHourPoints: true,
        excludeMatchers: ['zone 1', 'zone1', 'z1', 'ballon', 'tank'],
      }
    );
    const tankDs = extractGenuineReportDataset(
      block,
      ['tank_water_temperature'],
      ['tank_water_temperature', 'température du ballon'],
      {
        ignoreFlat25: true,
        allowHourlyFallback: true,
        keepExactHourPoints: true,
        excludeMatchers: ['régler', 'set', 'consigne', 'target'],
      }
    );
    const tTankDs = extractGenuineReportDataset(
      block,
      [
        'set_tank_water_temperature',
        'target_tank_water_temperature',
        'settankwatertemperature',
        'comfort_report.dataset.labels.set_tank_water_temperature',
      ],
      ['régler la température du ballon', 'consigne ballon', 'set tank water temperature'],
      { ignoreFlat25: false, allowHourlyFallback: true, keepExactHourPoints: true }
    );
    const outDs = extractGenuineReportDataset(
      block,
      ['outside_temperature'],
      ['outdoor_temperature', 'outside_temperature', 'température extérieure'],
      { ignoreFlat25: false, allowHourlyFallback: true, keepExactHourPoints: true }
    );

    into.seriesPoints = into.seriesPoints ?? {};
    if (rz1Ds.latest !== undefined) {
      into.roomZ1 = rz1Ds.map;
      into.seriesPoints.roomZ1 = rz1Ds.points;
      into.latestRoomZ1 = round1(rz1Ds.latest.y);
      into.latestRoomZ1At = rz1Ds.latest.x;
      if (rz1Ds.previous !== undefined) {
        into.prevRoomZ1 = round1(rz1Ds.previous.y);
      }
    }
    if (rz2Ds.latest !== undefined) {
      into.roomZ2 = rz2Ds.map;
      into.seriesPoints.roomZ2 = rz2Ds.points;
      into.latestRoomZ2 = round1(rz2Ds.latest.y);
      into.latestRoomZ2At = rz2Ds.latest.x;
      if (rz2Ds.previous !== undefined) {
        into.prevRoomZ2 = round1(rz2Ds.previous.y);
      }
    }
    if (tz1Ds.latest !== undefined) {
      into.targetZ1 = tz1Ds.map;
      into.seriesPoints.targetZ1 = tz1Ds.points;
      into.latestTargetZ1 = round1(tz1Ds.latest.y);
      into.latestTargetZ1At = tz1Ds.latest.x;
    }
    if (tz2Ds.latest !== undefined) {
      into.targetZ2 = tz2Ds.map;
      into.seriesPoints.targetZ2 = tz2Ds.points;
      into.latestTargetZ2 = round1(tz2Ds.latest.y);
      into.latestTargetZ2At = tz2Ds.latest.x;
    }
    if (tankDs.latest !== undefined && into.latestTank === undefined) {
      into.tank = tankDs.map;
      into.seriesPoints.tank = tankDs.points;
      into.latestTank = round1(tankDs.latest.y);
    }
    if (tTankDs.latest !== undefined) {
      into.targetTank = tTankDs.map;
      into.seriesPoints.targetTank = tTankDs.points;
      into.latestTargetTank = round1(tTankDs.latest.y);
    }
    if (outDs.latest !== undefined) {
      into.latestOutdoor = round1(outDs.latest.y);
    }
  }
  return into;
}

interface ActualMeasureResponse {
  measureData?: Array<{
    deviceId?: string;
    type?: string;
    values?: Array<{ time?: string; value?: string | number }>;
  }>;
}

type ActualMeasureType =
  | 'flow_temperature'
  | 'return_temperature'
  | 'flow_temperature_zone1'
  | 'return_temperature_zone1'
  | 'flow_temperature_zone2'
  | 'return_temperature_zone2';

interface ActualMeasureResult {
  latest?: number;
  previous?: number;
  lookback?: number;
  status?: number;
}

async function fetchActualMeasureLatest(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>,
  measure: ActualMeasureType
): Promise<ActualMeasureResult> {
  const now = new Date();
  const from = new Date(now.getTime() - 4 * 3600_000);
  const query = `from=${encodeURIComponent(
    formatMelcloudActualSpaceUtc(from)
  )}&to=${encodeURIComponent(formatMelcloudActualSpaceUtc(now))}&measure=${measure}`;
  const urls = buildTelemetryActualUrls(contextUrl, unitId, query);

  let lastStatus: number | undefined;
  for (const url of urls) {
    try {
      const { data, status } = await fetchHomeJson<ActualMeasureResponse>(url, headers, 8_000);
      lastStatus = status;
      const vals = data?.measureData?.[0]?.values;
      if (!Array.isArray(vals) || vals.length === 0) continue;
      const parsed = vals
        .map((v) => ({
          time: String(v.time ?? ''),
          val: Number(v.value),
        }))
        .filter((v) => v.time && Number.isFinite(v.val))
        .sort((a, b) => a.time.localeCompare(b.time));
      if (parsed.length === 0) continue;
      if (parsed.every((p) => Math.abs(p.val - 25) < 0.001)) continue;

      const latestEntry = parsed[parsed.length - 1];
      const prevEntry = parsed.length >= 2 ? parsed[parsed.length - 2] : undefined;
      let lookbackEntry = prevEntry;
      const latestMs = Date.parse(latestEntry.time.replace(' ', 'T'));
      if (Number.isFinite(latestMs) && parsed.length >= 3) {
        for (let i = parsed.length - 2; i >= 0; i--) {
          const ptMs = Date.parse(parsed[i].time.replace(' ', 'T'));
          if (!Number.isFinite(ptMs)) continue;
          if (latestMs - ptMs >= 4 * 60_000) {
            lookbackEntry = parsed[i];
            break;
          }
        }
      }

      return {
        latest: round1(latestEntry.val),
        previous: prevEntry ? round1(prevEntry.val) : undefined,
        lookback: lookbackEntry ? round1(lookbackEntry.val) : undefined,
        status,
      };
    } catch {
      // Non-fatal fallback
    }
  }
  return { status: lastStatus };
}

async function fetchHomeInternalAndComfortReports(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>
): Promise<ExtraReportMaps> {
  const now = new Date();
  const isMobileBff = new URL(contextUrl).hostname.toLowerCase().startsWith('mobile.bff.');
  const parisNow = getParisDateParts(now);
  const todayYmd = parisNow.ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const tomorrowYmd = shiftYmd(todayYmd, 1);

  const paris8hFromIso = formatMelcloudParisReportIso(new Date(now.getTime() - 8 * 3600_000), true);
  const paris2hFromIso = formatMelcloudParisReportIso(new Date(now.getTime() - 2 * 3600_000), true);
  const parisNextHourIso = formatMelcloudParisReportIso(new Date(now.getTime() + 3600_000), true);

  const internalQueryParis8h = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(paris8hFromIso)}&to=${encodeURIComponent(parisNextHourIso)}`;

  const internalQueryParis2h = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(paris2hFromIso)}&to=${encodeURIComponent(parisNextHourIso)}`;

  const internalQueryParisToday = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(`${todayYmd}T00:00:00.0000000`)}&to=${encodeURIComponent(
    `${tomorrowYmd}T00:00:00.0000000`
  )}`;

  const internalFromUtc = new Date(now.getTime() - 8 * 3600_000); // 8h max window per MELCloud Home ADR-023
  const internalQueryUtc8h = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(
    formatMelcloudUtcReportIso(internalFromUtc)
  )}&to=${encodeURIComponent(formatMelcloudUtcReportIso(now))}`;

  const internalQueryUtc2h = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(
    formatMelcloudUtcReportIso(new Date(now.getTime() - 2 * 3600_000))
  )}&to=${encodeURIComponent(formatMelcloudUtcReportIso(now))}`;

  const parisInternalUrls = [
    ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', internalQueryParis8h),
    ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', internalQueryParis2h),
    ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', internalQueryParisToday),
  ];
  const utcInternalUrls = [
    ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', internalQueryUtc8h),
    ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', internalQueryUtc2h),
  ];
  const internalUrls = isMobileBff
    ? [...utcInternalUrls, ...parisInternalUrls]
    : [...parisInternalUrls, ...utcInternalUrls];

  const comfortQueryParis = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(
    `${yesterdayYmd}T00:00:00.0000000`
  )}&to=${encodeURIComponent(`${tomorrowYmd}T00:00:00.0000000`)}`;

  const comfortFromUtc = new Date(now.getTime() - 48 * 3600_000);
  const comfortQueryUtc = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(
    formatMelcloudUtcReportIso(comfortFromUtc)
  )}&to=${encodeURIComponent(formatMelcloudUtcReportIso(now))}`;

  const comfortUrls = isMobileBff
    ? [
        ...buildReportCandidateUrls(contextUrl, 'comfort-graph', comfortQueryUtc),
        ...buildReportCandidateUrls(contextUrl, 'comfort-graph', comfortQueryParis),
      ]
    : [
        ...buildReportCandidateUrls(contextUrl, 'comfort-graph', comfortQueryParis),
        ...buildReportCandidateUrls(contextUrl, 'comfort-graph', comfortQueryUtc),
      ];

  let extra: ExtraReportMaps = {};
  const internalStatuses: string[] = [];
  let seenDatasetIds: string[] = [];

  for (const url of internalUrls) {
    try {
      const { data, status } = await fetchHomeJson<CombinedReportBlock | CombinedReportBlock[]>(
        url,
        headers,
        10_000
      );
      const pathTag = new URL(url).pathname;
      internalStatuses.push(`${pathTag}:${status}`);
      if (data) {
        const blocks = Array.isArray(data) ? data : [data];
        for (const b of blocks) {
          const dsList = b?.datasets ?? b?.Datasets;
          if (Array.isArray(dsList)) {
            seenDatasetIds = dsList
              .map((d) => String(d.id ?? d.Id ?? d.label ?? d.Label ?? ''))
              .filter(Boolean);
          }
        }
        extra = parseInternalTemperaturesBlocks(blocks);
        if (extra.hasRealInternal || extra.latestTank !== undefined) {
          break;
        }
      }
    } catch {
      internalStatuses.push(`${new URL(url).pathname}:err`);
    }
  }

  // Backup to /api/telemetry/actual (or mobile /telemetry/actual) for any missing primary/per-zone water series
  if (
    extra.latestFlow === undefined ||
    extra.latestReturn === undefined ||
    extra.explicitFlowZ1 === undefined ||
    extra.explicitReturnZ1 === undefined ||
    extra.explicitFlowZ2 === undefined ||
    extra.explicitReturnZ2 === undefined
  ) {
    const empty: Promise<ActualMeasureResult> = Promise.resolve({});
    const [flowActual, retActual, flowZ1Actual, retZ1Actual, flowZ2Actual, retZ2Actual] =
      await Promise.all([
        extra.latestFlow === undefined
          ? fetchActualMeasureLatest(contextUrl, unitId, headers, 'flow_temperature')
          : empty,
        extra.latestReturn === undefined
          ? fetchActualMeasureLatest(contextUrl, unitId, headers, 'return_temperature')
          : empty,
        extra.explicitFlowZ1 === undefined
          ? fetchActualMeasureLatest(contextUrl, unitId, headers, 'flow_temperature_zone1')
          : empty,
        extra.explicitReturnZ1 === undefined
          ? fetchActualMeasureLatest(contextUrl, unitId, headers, 'return_temperature_zone1')
          : empty,
        extra.explicitFlowZ2 === undefined
          ? fetchActualMeasureLatest(contextUrl, unitId, headers, 'flow_temperature_zone2')
          : empty,
        extra.explicitReturnZ2 === undefined
          ? fetchActualMeasureLatest(contextUrl, unitId, headers, 'return_temperature_zone2')
          : empty,
      ]);

    if (typeof flowActual.latest === 'number') {
      extra.latestFlow = flowActual.latest;
      extra.prevFlow = flowActual.previous;
      extra.hasRealInternal = true;
    }
    if (typeof retActual.latest === 'number') {
      extra.latestReturn = retActual.latest;
      extra.prevReturn = retActual.previous;
    }
    if (typeof flowZ1Actual.latest === 'number') {
      extra.explicitFlowZ1 = flowZ1Actual.latest;
      extra.prevFlowZ1 = flowZ1Actual.lookback ?? flowZ1Actual.previous;
      extra.hasRealInternal = true;
    }
    if (typeof retZ1Actual.latest === 'number') {
      extra.explicitReturnZ1 = retZ1Actual.latest;
      extra.prevReturnZ1 = retZ1Actual.lookback ?? retZ1Actual.previous;
      extra.hasRealInternal = true;
    }
    if (typeof flowZ2Actual.latest === 'number') {
      extra.explicitFlowZ2 = flowZ2Actual.latest;
      extra.prevFlowZ2 = flowZ2Actual.lookback ?? flowZ2Actual.previous;
      extra.hasRealInternal = true;
    }
    if (typeof retZ2Actual.latest === 'number') {
      extra.explicitReturnZ2 = retZ2Actual.latest;
      extra.prevReturnZ2 = retZ2Actual.lookback ?? retZ2Actual.previous;
      extra.hasRealInternal = true;
    }
    if (extra.latestFlow === undefined && (extra.explicitFlowZ1 !== undefined || extra.explicitFlowZ2 !== undefined)) {
      extra.latestFlow = Math.max(extra.explicitFlowZ1 ?? 0, extra.explicitFlowZ2 ?? 0);
    }
    if (extra.latestReturn === undefined && (extra.explicitReturnZ1 !== undefined || extra.explicitReturnZ2 !== undefined)) {
      const rets = [extra.explicitReturnZ1, extra.explicitReturnZ2].filter(
        (v): v is number => typeof v === 'number'
      );
      if (rets.length > 0) extra.latestReturn = Math.min(...rets);
    }
    if (typeof extra.prevFlow === 'number' && typeof extra.prevReturn === 'number') {
      extra.prevDeltaT = round1(Math.max(0, extra.prevFlow - extra.prevReturn));
    }

    if (!extra.hasRealInternal) {
      console.warn(
        `[MELCloud Home] Sondes Départ/Retour non reçues (internal: ${internalStatuses.join(
          ', '
        )}; datasets: ${seenDatasetIds.join(', ') || 'none'}; actual-flow: ${
          flowActual.status ?? 'n/a'
        })`
      );
    }
  }

  for (const url of comfortUrls) {
    try {
      const { data } = await fetchHomeJson<CombinedReportBlock | CombinedReportBlock[]>(url, headers, 10_000);
      if (data) {
        const blocks = Array.isArray(data) ? data : [data];
        parseComfortGraphBlocks(blocks, extra);
        if (
          extra.latestRoomZ1 !== undefined ||
          extra.latestRoomZ2 !== undefined ||
          extra.latestOutdoor !== undefined
        ) {
          break;
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return extra;
}

function parisYmdHourMinToUtcIso(ymd: string, hour: number, minute = 0): string {
  const baseMs = Date.parse(parisYmdHourToIso(ymd, hour));
  return formatMelcloudUtcReportIso(new Date(baseMs + minute * 60_000));
}

function countSliceHydraulicPoints(sp: ExtraReportMaps['seriesPoints'] | undefined): number {
  if (!sp) return 0;
  return (
    (sp.flow?.length ?? 0) +
    (sp.flowZ1?.length ?? 0) +
    (sp.flowZ2?.length ?? 0) +
    (sp.tank?.length ?? 0)
  );
}

async function fetchHomeInternalSliceSeries(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>,
  ymd: string,
  startHour: number,
  endHour: number,
  endMin = 0
): Promise<ExtraReportMaps['seriesPoints'] | null> {
  const pad = (n: number) => String(n).padStart(2, '0');
  const fromParis = `${ymd}T${pad(startHour)}:00:00.0000000`;
  const toParis = `${ymd}T${pad(endHour)}:${pad(endMin)}:00.0000000`;
  const fromUtc = parisYmdHourMinToUtcIso(ymd, startHour, 0);
  const toUtc = parisYmdHourMinToUtcIso(ymd, endHour, endMin);
  const isMobileBff = new URL(contextUrl).hostname.toLowerCase().startsWith('mobile.bff.');

  const parisQuery = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(fromParis)}&to=${encodeURIComponent(toParis)}`;
  const utcQuery = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(fromUtc)}&to=${encodeURIComponent(toUtc)}`;

  const urls = isMobileBff
    ? [
        ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', utcQuery),
        ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', parisQuery),
      ]
    : [
        ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', parisQuery),
        ...buildReportCandidateUrls(contextUrl, 'internaltemperatures', utcQuery),
      ];

  for (const url of urls) {
    try {
      const { data } = await fetchHomeJson<CombinedReportBlock | CombinedReportBlock[]>(
        url,
        headers,
        10_000
      );
      if (data) {
        const blocks = Array.isArray(data) ? data : [data];
        const parsed = parseInternalTemperaturesBlocks(blocks);
        if (parsed.seriesPoints && countSliceHydraulicPoints(parsed.seriesPoints) >= 3) {
          return parsed.seriesPoints;
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }
  return null;
}

async function backfillCalendarDayInternalPoints(
  auth: MelcloudSessionAuth,
  contextUrl: string,
  headers: Record<string, string>
): Promise<void> {
  if (auth.platform !== 'melcloud_home') return;
  const now = new Date();
  const parisNow = getParisDateParts(now);
  const todayYmd = parisNow.ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const cache = (auth.backfilledSlices = auth.backfilledSlices ?? {});

  // Prune keys older than 2 days
  for (const k of Object.keys(cache)) {
    if (!k.startsWith(todayYmd) && !k.startsWith(yesterdayYmd)) {
      delete cache[k];
    }
  }

  // Strictly same-day 6-hour slices avoid MELCloud midnight-crossing truncation or 8h limits
  const slicesToFetch: Array<{
    key: string;
    ymd: string;
    startHour: number;
    endHour: number;
    endMin: number;
  }> = [
    { key: `${yesterdayYmd}|00-06`, ymd: yesterdayYmd, startHour: 0, endHour: 6, endMin: 0 },
    { key: `${yesterdayYmd}|06-12`, ymd: yesterdayYmd, startHour: 6, endHour: 12, endMin: 0 },
    { key: `${yesterdayYmd}|12-18`, ymd: yesterdayYmd, startHour: 12, endHour: 18, endMin: 0 },
    { key: `${yesterdayYmd}|18-23`, ymd: yesterdayYmd, startHour: 18, endHour: 23, endMin: 59 },
  ];

  if (parisNow.hour >= 6) {
    slicesToFetch.push({
      key: `${todayYmd}|00-06`,
      ymd: todayYmd,
      startHour: 0,
      endHour: 6,
      endMin: 0,
    });
  }
  if (parisNow.hour >= 12) {
    slicesToFetch.push({
      key: `${todayYmd}|06-12`,
      ymd: todayYmd,
      startHour: 6,
      endHour: 12,
      endMin: 0,
    });
  }
  if (parisNow.hour >= 18) {
    slicesToFetch.push({
      key: `${todayYmd}|12-18`,
      ymd: todayYmd,
      startHour: 12,
      endHour: 18,
      endMin: 0,
    });
  }

  const pending = slicesToFetch.filter((s) => !cache[s.key]);
  if (pending.length === 0) return;

  // Bounded concurrency (2) avoids MELCloud Home throttling when combined-energy runs concurrently
  for (let i = 0; i < pending.length; i += 2) {
    const chunk = pending.slice(i, i + 2);
    const results = await Promise.all(
      chunk.map(async (s) => ({
        key: s.key,
        series: await fetchHomeInternalSliceSeries(
          contextUrl,
          auth.deviceId,
          headers,
          s.ymd,
          s.startHour,
          s.endHour,
          s.endMin
        ),
      }))
    );
    for (const res of results) {
      if (res.series && countSliceHydraulicPoints(res.series) >= 3) {
        auth.internalPointHistory = mergeInternalSeriesIntoCache(
          auth.internalPointHistory,
          res.series
        );
        cache[res.key] = true;
      }
    }
  }
}

async function fetchHomeCombinedTelemetry(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>
): Promise<{
  hourlyHistory?: EnergyHistoryPoint[];
  yesterdayHourlyHistory?: EnergyHistoryPoint[];
  dailyHistory?: EnergyHistoryPoint[];
  monthlyHistory?: EnergyHistoryPoint[];
  liveOutdoorTemp?: number;
  weeklyScop?: number;
  officialOutdoorAvgByDay?: Record<string, number>;
  extraReportMaps?: ExtraReportMaps;
  summerEcsDays?: SummerEcsDaySample[];
}> {
  const now = new Date();
  const parisNow = getParisDateParts(now);
  const todayYmd = parisNow.ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const tomorrowYmd = shiftYmd(todayYmd, 1);
  const fifteenDaysAgoYmd = shiftYmd(todayYmd, -14);

  const pad = (n: number) => String(n).padStart(2, '0');
  const yearStartDt = new Date(Date.UTC(parisNow.year, parisNow.month - 12, 1));
  const yearStartYmd = `${yearStartDt.getUTCFullYear()}-${pad(yearStartDt.getUTCMonth() + 1)}-01`;

  const isMobileBff = new URL(contextUrl).hostname.toLowerCase().startsWith('mobile.bff.');
  const yestFrom = isMobileBff
    ? parisYmdHourMinToUtcIso(yesterdayYmd, 0, 0)
    : `${yesterdayYmd}T00:00:00.0000000`;
  const yestTo = isMobileBff
    ? parisYmdHourMinToUtcIso(todayYmd, 0, 0)
    : `${todayYmd}T00:00:00.0000000`;
  const todayFrom = isMobileBff
    ? parisYmdHourMinToUtcIso(todayYmd, 0, 0)
    : `${todayYmd}T00:00:00.0000000`;
  const todayTo = isMobileBff
    ? parisYmdHourMinToUtcIso(tomorrowYmd, 0, 0)
    : `${tomorrowYmd}T00:00:00.0000000`;

  const [yesterdayBlock, todayBlock, weeklyBlock, monthlyBlock, extraReportMaps] = await Promise.all([
    fetchCombinedReport(contextUrl, unitId, headers, 'Daily', yestFrom, yestTo),
    fetchCombinedReport(contextUrl, unitId, headers, 'Daily', todayFrom, todayTo),
    fetchCombinedReport(
      contextUrl,
      unitId,
      headers,
      'Weekly',
      `${fifteenDaysAgoYmd}T00:00:00.0000000`,
      `${tomorrowYmd}T00:00:00.0000000`
    ),
    fetchCombinedReport(
      contextUrl,
      unitId,
      headers,
      'Monthly',
      `${yearStartYmd}T00:00:00.0000000`,
      `${tomorrowYmd}T00:00:00.0000000`
    ),
    fetchHomeInternalAndComfortReports(contextUrl, unitId, headers),
  ]);

  // Extract latest real outdoor temperature from today's (or yesterday's, comfort-graph, or weekly's) report
  const todayOut = extractDatasetMap(todayBlock, 'outside_temperature', 13);
  const yesterdayOut = extractDatasetMap(yesterdayBlock, 'outside_temperature', 13);
  const weeklyOut = extractDatasetMap(weeklyBlock, 'outside_temperature', 10);

  const officialOutdoorAvgByDay: Record<string, number> = {};
  for (const [dayKey, tempVal] of weeklyOut.map.entries()) {
    if (typeof tempVal === 'number' && Number.isFinite(tempVal)) {
      officialOutdoorAvgByDay[dayKey] = round1(tempVal);
    }
  }
  if (
    typeof yesterdayBlock?.averageOutdoorTemperature === 'number' &&
    Number.isFinite(yesterdayBlock.averageOutdoorTemperature)
  ) {
    officialOutdoorAvgByDay[yesterdayYmd] = round1(yesterdayBlock.averageOutdoorTemperature);
  }
  if (
    typeof todayBlock?.averageOutdoorTemperature === 'number' &&
    Number.isFinite(todayBlock.averageOutdoorTemperature)
  ) {
    officialOutdoorAvgByDay[todayYmd] = round1(todayBlock.averageOutdoorTemperature);
  }

  const liveOutdoorTemp =
    todayOut.latest?.y !== undefined
      ? round1(todayOut.latest.y)
      : yesterdayOut.latest?.y !== undefined
      ? round1(yesterdayOut.latest.y)
      : extraReportMaps.latestOutdoor !== undefined
      ? round1(extraReportMaps.latestOutdoor)
      : weeklyOut.latest?.y !== undefined
      ? round1(weeklyOut.latest.y)
      : undefined;

  const hourlyHistory = buildDaySlotsFromBlock(todayBlock, todayYmd, todayOut.map);
  const yesterdayHourlyHistory = buildDaySlotsFromBlock(
    yesterdayBlock,
    yesterdayYmd,
    yesterdayOut.map
  );

  // Build 15-day history (SCOP 15j)
  let dailyHistory: EnergyHistoryPoint[] | undefined;
  if (weeklyBlock) {
    const dailyConsumed = extractDatasetMap(weeklyBlock, 'interval_energy_consumed', 10).map;
    const dailyProduced = extractDatasetMap(weeklyBlock, 'interval_energy_produced', 10).map;
    const dailyOutdoor = weeklyOut.map;

    if (dailyConsumed.size > 0 || dailyProduced.size > 0) {
      dailyHistory = [];
      for (let i = 14; i >= 0; i--) {
        const ymd = shiftYmd(todayYmd, -i);
        const [y, m, d] = ymd.split('-').map(Number);
        const utcDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
        const elec = round2(dailyConsumed.get(ymd) ?? 0);
        const thermal = round2(dailyProduced.get(ymd) ?? 0);
        const cop = elec > 0.05 ? round2(thermal / elec) : 0;
        const elecHc = round2(elec * 0.4);
        const elecHp = round2(elec - elecHc);
        const outTemp = dailyOutdoor.has(ymd) ? dailyOutdoor.get(ymd)! : null;

        dailyHistory.push({
          label: `${pad(d)}/${pad(m)}`,
          dateIso: utcDate.toISOString(),
          elecPeakKwh: elecHp,
          elecOffPeakKwh: elecHc,
          thermalKwh: thermal,
          avgCop: cop,
          avgOutdoorTemp: outTemp,
          costEur: 0,
        });
      }
    }
  }

  // Build 12-month history by aggregating daily points from period=Monthly
  const monthNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sept', 'Oct', 'Nov', 'Déc'];
  let monthlyHistory: EnergyHistoryPoint[] | undefined;
  const sourceBlockForMonths = monthlyBlock ?? weeklyBlock;
  if (sourceBlockForMonths) {
    const mConsumed = extractDatasetMap(sourceBlockForMonths, 'interval_energy_consumed', 10).map;
    const mProduced = extractDatasetMap(sourceBlockForMonths, 'interval_energy_produced', 10).map;
    const mOutdoor = extractDatasetMap(sourceBlockForMonths, 'outside_temperature', 10).map;

    const monthAgg = new Map<
      string,
      { elec: number; thermal: number; outSum: number; outCount: number }
    >();

    for (const [dayKey, val] of mConsumed.entries()) {
      const ym = dayKey.slice(0, 7);
      const cur = monthAgg.get(ym) ?? { elec: 0, thermal: 0, outSum: 0, outCount: 0 };
      cur.elec += val;
      monthAgg.set(ym, cur);
    }
    for (const [dayKey, val] of mProduced.entries()) {
      const ym = dayKey.slice(0, 7);
      const cur = monthAgg.get(ym) ?? { elec: 0, thermal: 0, outSum: 0, outCount: 0 };
      cur.thermal += val;
      monthAgg.set(ym, cur);
    }
    for (const [dayKey, val] of mOutdoor.entries()) {
      const ym = dayKey.slice(0, 7);
      const cur = monthAgg.get(ym) ?? { elec: 0, thermal: 0, outSum: 0, outCount: 0 };
      cur.outSum += val;
      cur.outCount += 1;
      monthAgg.set(ym, cur);
    }

    if (monthAgg.size > 0) {
      monthlyHistory = [];
      for (let i = 11; i >= 0; i--) {
        const dt = new Date(Date.UTC(parisNow.year, parisNow.month - 1 - i, 1));
        const ym = `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`;
        const agg = monthAgg.get(ym);
        const elec = agg ? round2(agg.elec) : 0;
        const thermal = agg ? round2(agg.thermal) : 0;
        const elecHc = round2(elec * 0.4);
        const elecHp = round2(elec - elecHc);
        const avgOut = agg && agg.outCount > 0 ? round1(agg.outSum / agg.outCount) : null;
        monthlyHistory.push({
          label: monthNames[dt.getUTCMonth()],
          dateIso: dt.toISOString(),
          elecPeakKwh: elecHp,
          elecOffPeakKwh: elecHc,
          thermalKwh: thermal,
          avgCop: elec > 0.1 ? round2(thermal / elec) : 0,
          avgOutdoorTemp: avgOut,
          costEur: 0,
        });
      }
    }
  }

  let summerEcsDays: SummerEcsDaySample[] | undefined;
  if (sourceBlockForMonths) {
    const mConsumed = extractDatasetMap(sourceBlockForMonths, 'interval_energy_consumed', 10).map;
    const mProduced = extractDatasetMap(sourceBlockForMonths, 'interval_energy_produced', 10).map;
    const mOutdoor = extractDatasetMap(sourceBlockForMonths, 'outside_temperature', 10).map;
    const collected: SummerEcsDaySample[] = [];
    for (const [dayKey, rawElec] of mConsumed.entries()) {
      if (dayKey >= todayYmd) continue;
      const monthNum = Number.parseInt(dayKey.slice(5, 7), 10);
      const elec = round2(rawElec);
      const thermal = round2(mProduced.get(dayKey) ?? 0);
      if (elec < 0.2 || elec > 4.5 || thermal <= 0.3) continue;
      const ratio = thermal / elec;
      if (ratio < 1.2 || ratio > 8.5) continue;
      const out = mOutdoor.has(dayKey) ? round1(mOutdoor.get(dayKey)!) : null;
      const isSummerSeason = monthNum >= 6 && monthNum <= 9 && (out === null || out >= 13.5);
      const isWarmNoHeat = out !== null && out >= 16.5 && elec <= 3.8;
      if (isSummerSeason || isWarmNoHeat) {
        collected.push({ ymd: dayKey, elecKwh: elec, thermalKwh: thermal, outdoorAvg: out });
      }
    }
    if (collected.length > 0) {
      summerEcsDays = collected.sort((a, b) => a.ymd.localeCompare(b.ymd));
    }
  }

  return {
    hourlyHistory,
    yesterdayHourlyHistory,
    dailyHistory,
    monthlyHistory,
    liveOutdoorTemp,
    weeklyScop: typeof weeklyBlock?.scop === 'number' ? round2(weeklyBlock.scop) : undefined,
    officialOutdoorAvgByDay,
    extraReportMaps,
    summerEcsDays,
  };
}

function enrichHomeSnapshotWithEnergy(
  snapshot: Partial<EcodanState>,
  energy: {
    hourlyHistory?: EnergyHistoryPoint[];
    yesterdayHourlyHistory?: EnergyHistoryPoint[];
    dailyHistory?: EnergyHistoryPoint[];
    monthlyHistory?: EnergyHistoryPoint[];
    liveOutdoorTemp?: number;
    weeklyScop?: number;
    officialOutdoorAvgByDay?: Record<string, number>;
    extraReportMaps?: ExtraReportMaps;
    summerEcsDays?: SummerEcsDaySample[];
  },
  unit?: Record<string, unknown>
): void {
  if (energy.hourlyHistory) snapshot.hourlyHistory = energy.hourlyHistory;
  if (energy.yesterdayHourlyHistory) snapshot.yesterdayHourlyHistory = energy.yesterdayHourlyHistory;
  if (energy.dailyHistory) snapshot.dailyHistory = energy.dailyHistory;
  if (energy.monthlyHistory) snapshot.monthlyHistory = energy.monthlyHistory;
  if (energy.summerEcsDays) snapshot.summerEcsDays = energy.summerEcsDays;

  if (!snapshot.telemetry) return;

  if (typeof energy.liveOutdoorTemp === 'number' && Number.isFinite(energy.liveOutdoorTemp)) {
    snapshot.telemetry.outdoorTemp = energy.liveOutdoorTemp;
    snapshot.telemetry.flashInjectionActive =
      snapshot.operationMode !== 'off' &&
      snapshot.operationMode !== 'idle' &&
      energy.liveOutdoorTemp <= -7;

    // Recompute estimated flow/return from Zone 1 compensation curve using the real outdoor temp
    if (snapshot.zone1 && snapshot.zone1.controlMode === 'compensation_curve') {
      const isActive = snapshot.operationMode !== 'off' && snapshot.operationMode !== 'idle';
      if (isActive && snapshot.operationMode !== 'dhw') {
        const estFlow = interpolateCurve(snapshot.zone1.curve, energy.liveOutdoorTemp);
        snapshot.zone1.flowTemp = estFlow;
        snapshot.zone1.targetFlowTemp = estFlow;
        snapshot.zone1.returnTemp = Math.max(19, round1(estFlow - 4.5));
        snapshot.telemetry.deltaTK = round1(snapshot.zone1.flowTemp - snapshot.zone1.returnTemp);
      }
    }
  }

  const hourly = energy.hourlyHistory ?? [];
  const yesterdayHourly = energy.yesterdayHourlyHistory ?? [];
  const daily = energy.dailyHistory ?? [];

  const hourlyElec = round2(hourly.reduce((acc, p) => acc + p.elecPeakKwh + p.elecOffPeakKwh, 0));
  const hourlyThermal = round2(hourly.reduce((acc, p) => acc + p.thermalKwh, 0));

  const latestDay = daily[daily.length - 1];
  const latestDayElec = latestDay ? round2(latestDay.elecPeakKwh + latestDay.elecOffPeakKwh) : 0;
  const latestDayThermal = latestDay ? round2(latestDay.thermalKwh) : 0;

  const dailyElec = hourly.length > 0 ? hourlyElec : latestDayElec;
  const dailyThermal = hourly.length > 0 ? hourlyThermal : latestDayThermal;

  snapshot.telemetry.dailyElecKwh = dailyElec;
  snapshot.telemetry.dailyThermalKwh = dailyThermal;
  snapshot.telemetry.dailyFreeAirKwh = round2(Math.max(0, dailyThermal - dailyElec));

  const totalSeasonElec = daily.reduce((acc, p) => acc + p.elecPeakKwh + p.elecOffPeakKwh, 0);
  const totalSeasonThermal = daily.reduce((acc, p) => acc + p.thermalKwh, 0);
  if (typeof energy.weeklyScop === 'number' && energy.weeklyScop > 0) {
    snapshot.telemetry.seasonalCop = energy.weeklyScop;
  } else if (totalSeasonElec > 0.1) {
    snapshot.telemetry.seasonalCop = round2(totalSeasonThermal / totalSeasonElec);
  }

  const lastNonZeroHour =
    [...hourly].reverse().find((p) => p.elecPeakKwh + p.elecOffPeakKwh > 0.02) ??
    [...yesterdayHourly].reverse().find((p) => p.elecPeakKwh + p.elecOffPeakKwh > 0.02);
  const lastNonZeroDay = [...daily]
    .reverse()
    .find((p) => p.elecPeakKwh + p.elecOffPeakKwh > 0.05);

  const isRunning = snapshot.operationMode !== 'off' && snapshot.operationMode !== 'idle';

  if (isRunning) {
    const refCop =
      lastNonZeroHour?.avgCop || lastNonZeroDay?.avgCop || snapshot.telemetry.seasonalCop || 3.3;
    const estElecW = lastNonZeroHour
      ? Math.round(
          Math.max(
            450,
            Math.min(13500, (lastNonZeroHour.elecPeakKwh + lastNonZeroHour.elecOffPeakKwh) * 1000)
          )
        )
      : 1200;
    snapshot.telemetry.instantCop = round2(refCop);
    snapshot.telemetry.electricalPowerW = estElecW;
    snapshot.telemetry.thermalPowerW = Math.round(estElecW * refCop);
    if (snapshot.telemetry.backupHeaterSource !== 'melcloud') {
      if (estElecW > 7000) {
        snapshot.telemetry.backupHeaterActive = true;
        snapshot.telemetry.backupHeaterSource = 'estimated';
        snapshot.telemetry.backupHeaterDetail =
          'Puissance élec. > 7 kW (dépasse le compresseur seul)';
      } else if (
        !snapshot.telemetry.defrostActive &&
        estElecW >= 2500 &&
        refCop > 0 &&
        refCop <= 1.45
      ) {
        snapshot.telemetry.backupHeaterActive = true;
        snapshot.telemetry.backupHeaterSource = 'estimated';
        snapshot.telemetry.backupHeaterDetail =
          'COP ≤ 1,45 en chauffe (appoint électrique probable)';
      }
    }
  } else {
    snapshot.telemetry.instantCop = 0;
    snapshot.telemetry.electricalPowerW = snapshot.power ? 35 : 8;
    snapshot.telemetry.thermalPowerW = 0;
    snapshot.telemetry.compressorFreqHz = 0;
    snapshot.telemetry.compressorModulationPct = 0;
    snapshot.telemetry.primaryFlowLpm = 0;
    if (snapshot.telemetry.backupHeaterSource !== 'melcloud') {
      snapshot.telemetry.backupHeaterActive = false;
      snapshot.telemetry.backupHeaterSource = 'estimated';
      snapshot.telemetry.backupHeaterDetail = 'PAC à l’arrêt / veille';
    }
  }

  // Apply real report flow/return/room values if returned by MELCloud reports
  const extra = energy.extraReportMaps;
  const hasRealFlowReport = Boolean(
    extra &&
      (typeof extra.latestFlow === 'number' ||
        typeof extra.latestReturn === 'number' ||
        typeof extra.explicitFlowZ1 === 'number' ||
        typeof extra.explicitFlowZ2 === 'number')
  );
  const primaryFlow = extra?.latestFlow ?? snapshot.zone1?.flowTemp;
  const primaryReturn = extra?.latestReturn ?? snapshot.zone1?.returnTemp;

  if (extra) {
    if (snapshot.zone1 && typeof extra.latestFlow === 'number') {
      snapshot.zone1.flowTemp = extra.latestFlow;
      snapshot.zone1.targetFlowTemp = extra.latestFlow;
      if (snapshot.zone2) {
        snapshot.zone2.flowTemp = extra.explicitFlowZ2 ?? extra.latestFlow;
      }
    }
    if (snapshot.zone1 && typeof extra.explicitFlowZ1 === 'number') {
      snapshot.zone1.flowTemp = extra.explicitFlowZ1;
    }
    if (snapshot.zone1 && typeof extra.latestReturn === 'number') {
      snapshot.zone1.returnTemp = extra.latestReturn;
      if (snapshot.zone2) snapshot.zone2.returnTemp = extra.latestReturn;
    }
    if (snapshot.zone1 && typeof extra.explicitReturnZ1 === 'number') {
      snapshot.zone1.returnTemp = extra.explicitReturnZ1;
    }
    if (snapshot.zone2 && typeof extra.explicitFlowZ2 === 'number') {
      snapshot.zone2.flowTemp = extra.explicitFlowZ2;
      snapshot.zone2.targetFlowTemp = extra.explicitFlowZ2;
    }
    if (snapshot.zone2 && typeof extra.explicitReturnZ2 === 'number') {
      snapshot.zone2.returnTemp = extra.explicitReturnZ2;
    }
    // Use comfort-graph room temps ONLY when close to /context (captures 0.1°C precision without stale override)
    if (
      snapshot.zone1 &&
      typeof extra.latestRoomZ1 === 'number' &&
      Math.abs(extra.latestRoomZ1 - snapshot.zone1.roomTemp) <= 0.45
    ) {
      snapshot.zone1.roomTemp = extra.latestRoomZ1;
    }
    if (
      snapshot.zone2 &&
      typeof extra.latestRoomZ2 === 'number' &&
      Math.abs(extra.latestRoomZ2 - snapshot.zone2.roomTemp) <= 0.45
    ) {
      snapshot.zone2.roomTemp = extra.latestRoomZ2;
    }
    if (snapshot.dhw && typeof extra.latestTank === 'number') {
      snapshot.dhw.tankTemp = extra.latestTank;
    }
    if (typeof primaryFlow === 'number' && typeof primaryReturn === 'number') {
      snapshot.telemetry.deltaTK = round1(Math.max(0, primaryFlow - primaryReturn));
    }
  }

  // Re-run zone dissociation with full hydraulic + thermal energy + comfort-graph context.
  // Re-anchor heating_z1 / heating_z2 back to heating_both when Zone 2 is enabled so the
  // pre-report parseHomeUnitToSnapshot estimate never short-circuits real ΔT / kW / comfort trends.
  if (snapshot.zone1 && snapshot.zone2) {
    const circulatorOn =
      snapshot.telemetry.circulatorActive === true ||
      (snapshot.telemetry.deltaTK >= 1.5 && (primaryFlow ?? snapshot.zone1.flowTemp) >= 25.5) ||
      snapshot.telemetry.thermalPowerW >= 250;
    snapshot.telemetry.circulatorActive = isRunning ? circulatorOn : false;

    const unitHints = unit ? extractHomeZoneHints(unit) : undefined;
    const baseOpMode: OperationMode =
      snapshot.zone2.enabled &&
      (snapshot.operationMode === 'heating_z1' || snapshot.operationMode === 'heating_z2')
        ? 'heating_both'
        : (snapshot.operationMode ?? 'idle');

    const dissoc = dissociateZones({
      operationMode: baseOpMode,
      roomZ1: snapshot.zone1.roomTemp,
      targetZ1: snapshot.zone1.targetRoomTemp,
      roomZ2: snapshot.zone2.roomTemp,
      targetZ2: snapshot.zone2.targetRoomTemp,
      hasZone2: snapshot.zone2.enabled,
      controlModeZ1: snapshot.zone1.controlMode,
      controlModeZ2: snapshot.zone2.controlMode,
      explicitIdleZ1: unitHints?.explicitIdleZ1,
      explicitIdleZ2: unitHints?.explicitIdleZ2,
      explicitPumpZ1: unitHints?.explicitPumpZ1,
      explicitPumpZ2: unitHints?.explicitPumpZ2,
      explicitOpZone1: unitHints?.opZone1Raw,
      explicitOpZone2: unitHints?.opZone2Raw,
      explicitFlowZ1: extra?.explicitFlowZ1 ?? unitHints?.explicitFlowZ1,
      prevFlowZ1: extra?.prevFlowZ1,
      explicitReturnZ1: extra?.explicitReturnZ1,
      prevReturnZ1: extra?.prevReturnZ1,
      explicitFlowZ2: extra?.explicitFlowZ2 ?? unitHints?.explicitFlowZ2,
      prevFlowZ2: extra?.prevFlowZ2,
      explicitReturnZ2: extra?.explicitReturnZ2,
      prevReturnZ2: extra?.prevReturnZ2,
      flowTemp: primaryFlow ?? snapshot.zone1.flowTemp,
      returnTemp: primaryReturn ?? snapshot.zone1.returnTemp,
      flowTempIsReal: hasRealFlowReport || Boolean(unitHints?.hasRawContextFlow),
      prevDeltaT: extra?.prevDeltaT,
      prevRoomZ1: extra?.prevRoomZ1,
      prevRoomZ2: extra?.prevRoomZ2,
      thermalPowerW: snapshot.telemetry.thermalPowerW,
      circulatorRunning: unitHints?.explicitCirculator ?? unitHints?.explicitPumpZ2 ?? circulatorOn,
    });
    snapshot.operationMode = dissoc.refinedOperationMode;
    snapshot.zone1.activeHeating = dissoc.z1Active;
    snapshot.zone1.heatingReason = dissoc.z1Reason;
    snapshot.zone2.activeHeating = dissoc.z2Active;
    snapshot.zone2.heatingReason = dissoc.z2Reason;
  }

  if (hourly.length > 0) {
    const nowParisHour = getParisDateParts(new Date()).hour;
    const elapsedToday = hourly.filter((_, idx) => idx <= nowParisHour);
    const chartHours = elapsedToday.length > 0 ? elapsedToday : hourly;

    const flow = snapshot.zone1?.flowTemp ?? 35;
    const ret = snapshot.zone1?.returnTemp ?? 30.5;
    const fallbackOut = snapshot.telemetry.outdoorTemp;
    const samples: RealtimeSample[] = chartHours.map((h) => {
      const kw = round2(h.elecPeakKwh + h.elecOffPeakKwh);
      return {
        timestamp: h.dateIso,
        label: h.label,
        electricalKw: kw,
        thermalKw: h.thermalKwh,
        cop: h.avgCop,
        outdoorTemp: h.avgOutdoorTemp ?? fallbackOut,
        flowTemp: flow,
        returnTemp: ret,
        isOffPeak: h.elecOffPeakKwh > 0,
        costPerHour: 0,
      };
    });
    snapshot.realtimeSeries = samples;

    if (snapshot.zone1 && snapshot.zone2 && snapshot.dhw) {
      if (extra?.latestTargetZ1 !== undefined && snapshot.zone1.targetRoomTemp === 20 && unit) {
        const hasSet1 = getHomeSetting(
          unit,
          'SetTemperatureZone1',
          'TargetTemperatureZone1',
          'SetRoomTemperatureZone1',
          'setTemperatureZone1'
        );
        if (hasSet1 === undefined) {
          snapshot.zone1.targetRoomTemp = extra.latestTargetZ1;
        }
      }
      if (extra?.latestTargetZ2 !== undefined && snapshot.zone2.targetRoomTemp === 21 && unit) {
        const hasSet2 = getHomeSetting(
          unit,
          'SetTemperatureZone2',
          'TargetTemperatureZone2',
          'SetRoomTemperatureZone2',
          'setTemperatureZone2'
        );
        if (hasSet2 === undefined) {
          snapshot.zone2.targetRoomTemp = extra.latestTargetZ2;
        }
      }

      const baseMirror: MirrorHistoryPoint[] = buildMirrorHistoryFromHourly(chartHours, {
        roomZ1: snapshot.zone1.roomTemp,
        targetZ1: snapshot.zone1.targetRoomTemp,
        roomZ2: snapshot.zone2.roomTemp,
        targetZ2: snapshot.zone2.targetRoomTemp,
        tankTemp: snapshot.dhw.tankTemp,
        targetTank: snapshot.dhw.targetTankTemp,
        curveZ1: snapshot.zone1.curve,
        outdoorFallback: fallbackOut,
        activeZ1: Boolean(snapshot.zone1.activeHeating),
        activeZ2: Boolean(snapshot.zone2.activeHeating),
        opMode: snapshot.operationMode ?? 'idle',
      });

      if (extra) {
        const sortedTargetZ1Keys = extra.targetZ1 ? Array.from(extra.targetZ1.keys()).sort() : [];
        const sortedTargetZ2Keys = extra.targetZ2 ? Array.from(extra.targetZ2.keys()).sort() : [];
        const sortedTargetTankKeys = extra.targetTank ? Array.from(extra.targetTank.keys()).sort() : [];

        const lookupCarriedTarget = (
          map: Map<string, number> | undefined,
          sortedKeys: string[],
          key: string,
          fallback: number
        ): number => {
          if (!map || sortedKeys.length === 0) return fallback;
          const exact = map.get(key);
          if (exact !== undefined) return exact;
          let carried: number | undefined;
          for (const k of sortedKeys) {
            if (k <= key) carried = map.get(k);
            else break;
          }
          if (carried !== undefined) return carried;
          return map.get(sortedKeys[0]) ?? fallback;
        };

        snapshot.mirrorHistory = baseMirror.map((pt, idx) => {
          const parisParts = getParisDateParts(new Date(pt.timestamp));
          const key = `${parisParts.ymd}T${String(parisParts.hour).padStart(2, '0')}`;
          const isLast = idx === baseMirror.length - 1;
          return {
            ...pt,
            flowTemp: extra.flow?.get(key) ?? pt.flowTemp,
            returnTemp: extra.ret?.get(key) ?? pt.returnTemp,
            roomTempZ1: extra.roomZ1?.get(key) ?? pt.roomTempZ1,
            roomTempZ2: extra.roomZ2?.get(key) ?? pt.roomTempZ2,
            targetTempZ1: isLast
              ? snapshot.zone1!.targetRoomTemp
              : lookupCarriedTarget(extra.targetZ1, sortedTargetZ1Keys, key, pt.targetTempZ1),
            targetTempZ2: isLast
              ? snapshot.zone2!.targetRoomTemp
              : lookupCarriedTarget(extra.targetZ2, sortedTargetZ2Keys, key, pt.targetTempZ2),
            tankTemp: extra.tank?.get(key) ?? pt.tankTemp,
            targetTankTemp: isLast
              ? snapshot.dhw!.targetTankTemp
              : lookupCarriedTarget(extra.targetTank, sortedTargetTankKeys, key, pt.targetTankTemp),
          };
        });
      } else {
        snapshot.mirrorHistory = baseMirror;
      }
    }
  }
}

function updateSessionZoneStats(
  auth: MelcloudSessionAuth,
  snapshot: Partial<EcodanState>,
  tariff?: TariffConfig
): void {
  const seriesPoints = auth.lastEnergyData?.extraReportMaps?.seriesPoints;
  if (seriesPoints) {
    auth.internalPointHistory = mergeInternalSeriesIntoCache(
      auth.internalPointHistory,
      seriesPoints
    );
  }

  const nowParts = getParisEpochMs(new Date());
  const regime = operationModeToRegime(snapshot.operationMode ?? 'idle');
  const reason =
    regime === 'heating_z1'
      ? snapshot.zone1?.heatingReason ?? 'Zone 1 active'
      : regime === 'heating_z2'
      ? snapshot.zone2?.heatingReason ?? 'Zone 2 active'
      : regime === 'heating_both'
      ? 'Zones 1 + 2 actives'
      : regime === 'dhw'
      ? 'Production ECS'
      : 'Veille';

  const liveSample: LiveZoneSample = {
    ms: nowParts.ms,
    tsKey: nowParts.tsKey,
    label: nowParts.label,
    hourKey: nowParts.hourKey,
    regime,
    elecW: snapshot.telemetry?.electricalPowerW ?? 0,
    thermalW: snapshot.telemetry?.thermalPowerW ?? 0,
    flowZ1: snapshot.zone1?.flowTemp,
    flowZ2: snapshot.zone2?.flowTemp,
    primaryFlow:
      auth.lastEnergyData?.extraReportMaps?.latestFlow ?? snapshot.zone1?.flowTemp,
    primaryReturn:
      auth.lastEnergyData?.extraReportMaps?.latestReturn ?? snapshot.zone1?.returnTemp,
    reason,
  };

  const existingLive = auth.liveZoneSamples ?? [];
  const filtered = existingLive.filter(
    (s) => s.tsKey !== liveSample.tsKey && nowParts.ms - s.ms <= 48 * 3600_000
  );
  filtered.push(liveSample);
  filtered.sort((a, b) => a.tsKey.localeCompare(b.tsKey));
  auth.liveZoneSamples = filtered;

  const effectiveTariff = tariff ?? createInitialEcodanState().tariff;
  const todayHourly = snapshot.hourlyHistory ?? auth.lastEnergyData?.hourlyHistory ?? [];
  const yesterdayHourly =
    snapshot.yesterdayHourlyHistory ?? auth.lastEnergyData?.yesterdayHourlyHistory ?? [];
  const todayYmd = getParisDateParts(new Date()).ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);

  const commonParams = {
    points: auth.internalPointHistory ?? [],
    liveSamples: auth.liveZoneSamples,
    tariff: effectiveTariff,
    zone1Name: snapshot.zone1?.name ?? 'Zone 1 · Maison (16 radiateurs)',
    zone2Name: snapshot.zone2?.name ?? 'Zone 2 · Salon Suz (1 radiateur)',
    targetZ1: snapshot.zone1?.targetRoomTemp ?? 20,
    targetZ2: snapshot.zone2?.targetRoomTemp ?? 21,
    roomZ1Fallback: snapshot.zone1?.roomTemp ?? 20,
    roomZ2Fallback: snapshot.zone2?.roomTemp ?? 21,
    controlModeZ1: snapshot.zone1?.controlMode ?? 'compensation_curve',
    controlModeZ2: snapshot.zone2?.controlMode ?? 'room_thermostat',
    hasZone2: snapshot.zone2?.enabled ?? true,
    targetTank: snapshot.dhw?.targetTankTemp ?? 52,
    fallbackCop: snapshot.telemetry?.seasonalCop ?? 3.3,
  };

  const officialByDay = auth.lastEnergyData?.officialOutdoorAvgByDay;
  const todayStats = buildMelcloudZoneStats({
    ...commonParams,
    hourlyHistory: todayHourly,
    dayYmd: todayYmd,
    dayLabel: 'Aujourd’hui',
    officialOutdoorAvg: officialByDay?.[todayYmd] ?? null,
  });
  if (todayStats) {
    snapshot.zoneStats = todayStats;
  }

  const yesterdayStats = buildMelcloudZoneStats({
    ...commonParams,
    hourlyHistory: yesterdayHourly,
    dayYmd: yesterdayYmd,
    dayLabel: 'Hier',
    officialOutdoorAvg: officialByDay?.[yesterdayYmd] ?? null,
  });
  if (yesterdayStats) {
    snapshot.yesterdayZoneStats = yesterdayStats;
  }
}

export function recomputeAuthZoneStats(
  auth: MelcloudSessionAuth | null,
  state: EcodanState
): void {
  if (!auth || auth.platform !== 'melcloud_home') return;
  const todayYmd = getParisDateParts(new Date()).ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);

  const commonParams = {
    points: auth.internalPointHistory ?? [],
    liveSamples: auth.liveZoneSamples ?? [],
    tariff: state.tariff,
    zone1Name: state.zone1.name,
    zone2Name: state.zone2.name,
    targetZ1: state.zone1.targetRoomTemp,
    targetZ2: state.zone2.targetRoomTemp,
    roomZ1Fallback: state.zone1.roomTemp,
    roomZ2Fallback: state.zone2.roomTemp,
    controlModeZ1: state.zone1.controlMode,
    controlModeZ2: state.zone2.controlMode,
    hasZone2: state.zone2.enabled,
    targetTank: state.dhw.targetTankTemp,
    fallbackCop: state.telemetry.seasonalCop || 3.3,
  };

  const officialByDay = auth.lastEnergyData?.officialOutdoorAvgByDay;
  const todayStats = buildMelcloudZoneStats({
    ...commonParams,
    hourlyHistory: state.hourlyHistory,
    dayYmd: todayYmd,
    dayLabel: 'Aujourd’hui',
    officialOutdoorAvg: officialByDay?.[todayYmd] ?? null,
  });
  if (todayStats) {
    state.zoneStats = todayStats;
  }

  const yesterdayStats = buildMelcloudZoneStats({
    ...commonParams,
    hourlyHistory: state.yesterdayHourlyHistory ?? [],
    dayYmd: yesterdayYmd,
    dayLabel: 'Hier',
    officialOutdoorAvg: officialByDay?.[yesterdayYmd] ?? null,
  });
  if (yesterdayStats) {
    state.yesterdayZoneStats = yesterdayStats;
  }
}

function buildDaySlotsFromBlock(
  block: CombinedReportBlock | null,
  ymd: string,
  outMap: Map<string, number>,
  tariff?: TariffConfig
): EnergyHistoryPoint[] | undefined {
  if (!block) return undefined;
  const consumed = extractDatasetMap(block, 'interval_energy_consumed', 13).map;
  const produced = extractDatasetMap(block, 'interval_energy_produced', 13).map;
  if (consumed.size === 0 && produced.size === 0 && outMap.size === 0) {
    return undefined;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const slots: EnergyHistoryPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const key = `${ymd}T${pad(h)}`;
    const elec = round2(consumed.get(key) ?? 0);
    const thermal = round2(produced.get(key) ?? 0);
    const cop = elec > 0.02 ? round2(thermal / elec) : 0;
    const outTemp = outMap.has(key) ? outMap.get(key)! : null;
    let isHc = h >= 22 || h < 6;
    let costEur = 0;
    if (tariff) {
      const priceInfo = computeCurrentPrice(tariff, h);
      isHc = priceInfo.isOffPeak;
      costEur = round2(elec * priceInfo.price);
    }
    slots.push({
      label: `${pad(h)}h`,
      dateIso: parisYmdHourToIso(ymd, h),
      elecPeakKwh: isHc ? 0 : elec,
      elecOffPeakKwh: isHc ? elec : 0,
      thermalKwh: thermal,
      avgCop: cop,
      avgOutdoorTemp: outTemp,
      costEur,
    });
  }
  return slots;
}

function applyTariffToHourlySlots(
  slots: EnergyHistoryPoint[],
  tariff: TariffConfig
): EnergyHistoryPoint[] {
  return slots.map((pt, idx) => {
    const hourNum = Number.parseInt(pt.label, 10);
    const h = Number.isFinite(hourNum) ? hourNum % 24 : idx % 24;
    const { isOffPeak, price } = computeCurrentPrice(tariff, h);
    const total = round2(pt.elecPeakKwh + pt.elecOffPeakKwh);
    return {
      ...pt,
      elecPeakKwh: isOffPeak ? 0 : total,
      elecOffPeakKwh: isOffPeak ? total : 0,
      costEur: round2(total * price),
    };
  });
}

function formatFrenchDayLabel(ymd: string, todayYmd: string): string {
  if (ymd === todayYmd) return 'Aujourd’hui';
  if (ymd === shiftYmd(todayYmd, -1)) return 'Hier';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(dt);
}

async function fetchHomeComfortSliceSeries(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>,
  fromParisIso: string,
  toParisIso: string
): Promise<ExtraReportMaps['seriesPoints'] | null> {
  const query = `unitId=${encodeURIComponent(
    unitId
  )}&period=Hourly&from=${encodeURIComponent(fromParisIso)}&to=${encodeURIComponent(toParisIso)}`;
  const urls = buildReportCandidateUrls(contextUrl, 'comfort-graph', query);
  for (const url of urls) {
    try {
      const { data } = await fetchHomeJson<CombinedReportBlock | CombinedReportBlock[]>(
        url,
        headers,
        10_000
      );
      if (data) {
        const blocks = Array.isArray(data) ? data : [data];
        const parsed = parseComfortGraphBlocks(blocks);
        if (parsed.seriesPoints && (parsed.seriesPoints.roomZ1 || parsed.seriesPoints.roomZ2)) {
          return parsed.seriesPoints;
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }
  return null;
}

export async function fetchMelcloudDayArchive(
  auth: MelcloudSessionAuth | null,
  ymd: string,
  state: EcodanState
): Promise<DayZoneArchive> {
  const todayYmd = getParisDateParts(new Date()).ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const dayLabel = formatFrenchDayLabel(ymd, todayYmd);

  if (!auth || auth.platform !== 'melcloud_home') {
    return buildSimulationDayArchive(state, ymd);
  }

  if (ymd === todayYmd) {
    const todayPoints = (auth.internalPointHistory ?? []).filter((p) => p.tsKey.startsWith(todayYmd));
    const stats =
      state.zoneStats ??
      buildMelcloudZoneStats({
        points: todayPoints,
        liveSamples: auth.liveZoneSamples ?? [],
        hourlyHistory: state.hourlyHistory,
        tariff: state.tariff,
        zone1Name: state.zone1.name,
        zone2Name: state.zone2.name,
        targetZ1: state.zone1.targetRoomTemp,
        targetZ2: state.zone2.targetRoomTemp,
        roomZ1Fallback: state.zone1.roomTemp,
        roomZ2Fallback: state.zone2.roomTemp,
        controlModeZ1: state.zone1.controlMode,
        controlModeZ2: state.zone2.controlMode,
        hasZone2: state.zone2.enabled,
        targetTank: state.dhw.targetTankTemp,
        fallbackCop: state.telemetry.seasonalCop || 3.3,
        dayYmd: todayYmd,
        dayLabel,
      });
    return {
      dayYmd: todayYmd,
      label: dayLabel,
      hourlyHistory: state.hourlyHistory,
      zoneStats: stats,
    };
  }

  const cache = (auth.dayArchiveCache = auth.dayArchiveCache ?? {});
  const cached = cache[ymd];
  if (cached) {
    const pricedHourly = applyTariffToHourlySlots(cached.hourlyHistory, state.tariff);
    const stats = buildMelcloudZoneStats({
      points: cached.points,
      liveSamples: (auth.liveZoneSamples ?? []).filter((s) => s.tsKey.startsWith(ymd)),
      hourlyHistory: pricedHourly,
      tariff: state.tariff,
      zone1Name: state.zone1.name,
      zone2Name: state.zone2.name,
      targetZ1: state.zone1.targetRoomTemp,
      targetZ2: state.zone2.targetRoomTemp,
      roomZ1Fallback: state.zone1.roomTemp,
      roomZ2Fallback: state.zone2.roomTemp,
      controlModeZ1: state.zone1.controlMode,
      controlModeZ2: state.zone2.controlMode,
      hasZone2: state.zone2.enabled,
      targetTank: state.dhw.targetTankTemp,
      fallbackCop: state.telemetry.seasonalCop || 3.3,
      dayYmd: ymd,
      dayLabel,
      officialOutdoorAvg:
        cached.officialOutdoorAvg ?? auth.lastEnergyData?.officialOutdoorAvgByDay?.[ymd] ?? null,
    });
    return {
      dayYmd: ymd,
      label: dayLabel,
      hourlyHistory: pricedHourly,
      zoneStats: stats,
    };
  }

  // Fast path only if yesterday has full 4-quarter hydraulic coverage
  if (ymd === yesterdayYmd) {
    const yestPoints = (auth.internalPointHistory ?? []).filter((p) =>
      p.tsKey.startsWith(yesterdayYmd)
    );
    const hasQ1 = yestPoints.some((p) => p.hourNum < 6 && p.flow !== undefined);
    const hasQ2 = yestPoints.some((p) => p.hourNum >= 6 && p.hourNum < 12 && p.flow !== undefined);
    const hasQ3 = yestPoints.some((p) => p.hourNum >= 12 && p.hourNum < 18 && p.flow !== undefined);
    const hasQ4 = yestPoints.some((p) => p.hourNum >= 18 && p.flow !== undefined);
    const yestHourly = state.yesterdayHourlyHistory ?? [];
    if (hasQ1 && hasQ2 && hasQ3 && hasQ4 && yestHourly.length > 0 && state.yesterdayZoneStats) {
      cache[ymd] = {
        hourlyHistory: yestHourly,
        points: yestPoints,
        officialOutdoorAvg: auth.lastEnergyData?.officialOutdoorAvgByDay?.[ymd] ?? null,
      };
      return {
        dayYmd: ymd,
        label: dayLabel,
        hourlyHistory: applyTariffToHourlySlots(yestHourly, state.tariff),
        zoneStats: state.yesterdayZoneStats,
      };
    }
  }

  const headers = buildHomeHeaders(auth);
  const contextUrl = auth.homeBaseUrl ?? MELCLOUD_HOME_CANDIDATE_URLS[0];
  const nextYmd = shiftYmd(ymd, 1);
  const isMobileBff = new URL(contextUrl).hostname.toLowerCase().startsWith('mobile.bff.');
  const dayFrom = isMobileBff
    ? parisYmdHourMinToUtcIso(ymd, 0, 0)
    : `${ymd}T00:00:00.0000000`;
  const dayTo = isMobileBff
    ? parisYmdHourMinToUtcIso(nextYmd, 0, 0)
    : `${nextYmd}T00:00:00.0000000`;

  const [dayBlock, comfortSeries] = await Promise.all([
    fetchCombinedReport(
      contextUrl,
      auth.deviceId,
      headers,
      'Daily',
      dayFrom,
      dayTo
    ),
    fetchHomeComfortSliceSeries(
      contextUrl,
      auth.deviceId,
      headers,
      `${ymd}T00:00:00.0000000`,
      `${ymd}T23:59:00.0000000`
    ),
  ]);

  const [slice00, slice06] = await Promise.all([
    fetchHomeInternalSliceSeries(contextUrl, auth.deviceId, headers, ymd, 0, 6, 0),
    fetchHomeInternalSliceSeries(contextUrl, auth.deviceId, headers, ymd, 6, 12, 0),
  ]);
  const [slice12, slice18] = await Promise.all([
    fetchHomeInternalSliceSeries(contextUrl, auth.deviceId, headers, ymd, 12, 18, 0),
    fetchHomeInternalSliceSeries(contextUrl, auth.deviceId, headers, ymd, 18, 23, 59),
  ]);

  const dayOut = extractDatasetMap(dayBlock, 'outside_temperature', 13);
  const rawSlots = buildDaySlotsFromBlock(dayBlock, ymd, dayOut.map, state.tariff) ?? [];
  const officialOutdoorAvg =
    typeof dayBlock?.averageOutdoorTemperature === 'number' &&
    Number.isFinite(dayBlock.averageOutdoorTemperature)
      ? round1(dayBlock.averageOutdoorTemperature)
      : auth.lastEnergyData?.officialOutdoorAvgByDay?.[ymd] ?? null;

  let dayPoints: InternalTimelinePoint[] = [];
  for (const s of [slice00, slice06, slice12, slice18, comfortSeries]) {
    if (s) {
      dayPoints = mergeInternalSeriesIntoCache(dayPoints, s, 96);
    }
  }
  dayPoints = dayPoints.filter((p) => p.tsKey.startsWith(ymd));

  if (rawSlots.length > 0 || dayPoints.length > 0) {
    const keys = Object.keys(cache).sort();
    if (keys.length >= 31) {
      delete cache[keys[0]];
    }
    cache[ymd] = { hourlyHistory: rawSlots, points: dayPoints, officialOutdoorAvg };
  }

  const stats = buildMelcloudZoneStats({
    points: dayPoints,
    liveSamples: (auth.liveZoneSamples ?? []).filter((s) => s.tsKey.startsWith(ymd)),
    hourlyHistory: rawSlots,
    tariff: state.tariff,
    zone1Name: state.zone1.name,
    zone2Name: state.zone2.name,
    targetZ1: state.zone1.targetRoomTemp,
    targetZ2: state.zone2.targetRoomTemp,
    roomZ1Fallback: state.zone1.roomTemp,
    roomZ2Fallback: state.zone2.roomTemp,
    controlModeZ1: state.zone1.controlMode,
    controlModeZ2: state.zone2.controlMode,
    hasZone2: state.zone2.enabled,
    targetTank: state.dhw.targetTankTemp,
    fallbackCop: state.telemetry.seasonalCop || 3.3,
    dayYmd: ymd,
    dayLabel,
    officialOutdoorAvg,
  });

  return {
    dayYmd: ymd,
    label: dayLabel,
    hourlyHistory: rawSlots,
    zoneStats: stats,
  };
}

export async function fetchMelcloudMultiDayHistory(
  auth: MelcloudSessionAuth | null,
  state: EcodanState,
  days = 7
): Promise<DayZoneArchive[]> {
  const clampedDays = Math.max(2, Math.min(15, Math.round(days)));
  const todayYmd = getParisDateParts(new Date()).ymd;
  const ymds: string[] = [];
  for (let i = clampedDays - 1; i >= 0; i--) {
    ymds.push(shiftYmd(todayYmd, -i));
  }

  const results: DayZoneArchive[] = [];
  // Fetch in small pairs (concurrency = 2) to stay polite toward MELCloud Home rate limits
  for (let i = 0; i < ymds.length; i += 2) {
    const chunk = ymds.slice(i, i + 2);
    const chunkRes = await Promise.all(
      chunk.map((ymd) => fetchMelcloudDayArchive(auth, ymd, state))
    );
    results.push(...chunkRes);
  }
  return results;
}

export async function connectMelcloudAccount(
  creds: MelcloudCredentials,
  tariff?: TariffConfig
): Promise<{ auth: MelcloudSessionAuth; snapshot: Partial<EcodanState>; unitMeta?: MelcloudUnitMeta }> {
  if (creds.platform === 'melcloud_home') {
    let homeAuthHeader: string | undefined;
    let homeCookieHeader: string | undefined;
    let data: Record<string, unknown> | null = null;
    let workingContextUrl = MELCLOUD_HOME_CANDIDATE_URLS[0];
    let refreshedCookieHeader: string | undefined;

    const hasManualToken = Boolean(creds.homeSessionToken && creds.homeSessionToken.trim().length > 0);
    const hasEmailPassword = Boolean(creds.username && creds.username.trim() && creds.password);

    if (hasEmailPassword && !hasManualToken) {
      const loginResult = await loginMelcloudHomeWithCredentials(
        creds.username!,
        creds.password!
      );
      homeCookieHeader = loginResult.homeCookieHeader;
      refreshedCookieHeader = loginResult.homeCookieHeader;
      data = loginResult.contextData;
      workingContextUrl = loginResult.workingContextUrl;
    } else {
      const extracted = extractMelcloudHomeCredentials(creds.homeSessionToken ?? '');
      homeAuthHeader = extracted.homeAuthHeader;
      homeCookieHeader = extracted.homeCookieHeader;
      refreshedCookieHeader = homeCookieHeader;

      const headers = buildHomeHeaders({ homeAuthHeader, homeCookieHeader });
      let lastStatus = 0;
      let sawRedirectToLogin = false;

      for (const url of MELCLOUD_HOME_CANDIDATE_URLS) {
        const result = await fetchHomeJson<Record<string, unknown>>(url, headers, 12_000);
        lastStatus = result.status;
        if (result.redirectedToLogin) {
          sawRedirectToLogin = true;
          continue;
        }
        if (result.data) {
          refreshedCookieHeader = mergeSetCookies(refreshedCookieHeader, result.res);
          data = result.data;
          workingContextUrl = url;
          break;
        }
      }

      if (!data) {
        if (sawRedirectToLogin || lastStatus === 401 || lastStatus === 403) {
          throw new Error(
            'Session MELCloud Home expirée ou invalide. Connectez-vous avec votre email et mot de passe ou actualisez le cURL.'
          );
        }
        throw new Error(`Erreur API MELCloud Home (HTTP ${lastStatus || 502}).`);
      }
    }

    const headers = buildHomeHeaders({ homeAuthHeader, homeCookieHeader: refreshedCookieHeader });

    const found = findHomeAtwUnit(data);
    if (!found) {
      throw new Error(
        'Aucune pompe à chaleur Air-Eau (Ecodan ATW) trouvée dans ce compte MELCloud Home.'
      );
    }

    const { unit: foundUnit, buildingName } = found;
    const unitId = String(foundUnit.id ?? 'atw-home');
    const unitName = String(foundUnit.givenDisplayName ?? 'PAC Ecodan');
    const labelPrefix = buildingName ? `${buildingName} · ${unitName}` : unitName;
    const ftcNum = safeNumber(foundUnit.ftcModel, 0);
    const controllerVersion = ftcNum > 0 ? `FTC${ftcNum}` : 'FTC5 / FTC6';
    const rssi = safeNumber(foundUnit.rssi, 0);

    const snapshot = parseHomeUnitToSnapshot(foundUnit);
    const energy = await fetchHomeCombinedTelemetry(workingContextUrl, unitId, headers);
    enrichHomeSnapshotWithEnergy(snapshot, energy, foundUnit);

    const auth: MelcloudSessionAuth = {
      platform: 'melcloud_home',
      homeBaseUrl: workingContextUrl,
      homeAuthHeader,
      homeCookieHeader: refreshedCookieHeader,
      accountLabel: `${labelPrefix} · MELCloud Home (Lecture seule)`,
      deviceId: unitId,
      lastEnergySyncMs: Date.now(),
      lastInternalSyncMs: Date.now(),
      lastKnownOutdoorTemp: energy.liveOutdoorTemp,
      lastEnergyData: energy,
      ...(hasEmailPassword && !hasManualToken
        ? {
            reauthCredentials: {
              username: creds.username!.trim(),
              password: creds.password!,
            },
          }
        : {}),
    };
    await backfillCalendarDayInternalPoints(auth, workingContextUrl, headers);
    updateSessionZoneStats(auth, snapshot, tariff);

    const hasRawFlow =
      getHomeSetting(foundUnit, 'FlowTemperature', 'flowTemperature', 'FlowTemperatureZone1') !==
        undefined || Boolean(energy.extraReportMaps?.hasRealInternal);

    const z1Room = snapshot.zone1?.roomTemp ?? 20;
    const z2Room = snapshot.zone2?.roomTemp ?? 20;
    const hasTenthRoom =
      Math.abs(z1Room * 2 - Math.round(z1Room * 2)) > 0.05 ||
      Math.abs(z2Room * 2 - Math.round(z2Room * 2)) > 0.05;

    return {
      auth,
      snapshot,
      unitMeta: {
        unitModel: `Mitsubishi Ecodan Zubadan 14 kW (${unitName}) · Ballon 300 L`,
        controllerVersion,
        wifiAdapter:
          rssi !== 0
            ? `MELCloud Home · Wi-Fi ${rssi} dBm`
            : 'Adaptateur Wi-Fi MELCloud Home',
        flowTempEstimated: !hasRawFlow,
        powerEstimatedFromEnergy: true,
        internalTempSource: energy.extraReportMaps?.hasRealInternal
          ? 'melcloud_report'
          : 'estimated',
        roomTempResolution: hasTenthRoom ? 0.1 : 0.5,
      },
    };
  }

  // MELCloud Classic
  const username = (creds.username ?? '').trim();
  const password = creds.password ?? '';
  if (!username || !password) {
    throw new Error('Identifiant et mot de passe MELCloud Classic requis.');
  }

  const loginRes = await fetch(`${MELCLOUD_CLASSIC_BASE}/Login/ClientLogin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      Email: username,
      Password: password,
      Language: 7,
      AppVersion: '1.34.0.0',
      Persist: true,
      CaptchaResponse: null,
    }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!loginRes.ok) {
    throw new Error(`Échec de connexion MELCloud Classic (HTTP ${loginRes.status}).`);
  }

  const loginJson = (await loginRes.json()) as Record<string, unknown>;
  const loginData = (loginJson.LoginData ?? {}) as Record<string, unknown>;
  const contextKey = typeof loginData.ContextKey === 'string' ? loginData.ContextKey : '';
  if (!contextKey) {
    throw new Error('Identifiants MELCloud Classic refusés par Mitsubishi.');
  }

  const listRes = await fetch(`${MELCLOUD_CLASSIC_BASE}/User/ListDevices`, {
    method: 'GET',
    headers: { 'X-MitsContextKey': contextKey },
    signal: AbortSignal.timeout(12_000),
  });

  if (!listRes.ok) {
    throw new Error(`Impossible de lister les équipements MELCloud (HTTP ${listRes.status}).`);
  }

  const buildings = (await listRes.json()) as Array<Record<string, unknown>>;
  let atwDevice: Record<string, unknown> | null = null;
  let buildingId = 0;

  for (const b of buildings) {
    const structure = (b.Structure ?? {}) as Record<string, unknown>;
    const devices = Array.isArray(structure.Devices) ? structure.Devices : [];
    for (const dev of devices) {
      const d = dev as Record<string, unknown>;
      if (d.DeviceType === 1 || (d.Device && (d.Device as Record<string, unknown>).DeviceType === 1)) {
        atwDevice = d;
        buildingId = safeNumber(b.ID, 0);
        break;
      }
    }
    if (atwDevice) break;
  }

  if (!atwDevice) {
    throw new Error('Aucune unité Air-Eau (Ecodan) détectée sur ce compte MELCloud Classic.');
  }

  const inner = (atwDevice.Device ?? atwDevice) as Record<string, unknown>;
  const deviceId = String(atwDevice.DeviceID ?? inner.DeviceID ?? '');
  const auth: MelcloudSessionAuth = {
    platform: 'melcloud_classic',
    contextKey,
    accountLabel: `${username} · MELCloud Classic (Lecture seule)`,
    deviceId,
    buildingId,
  };

  const snapshot = parseClassicAtwToSnapshot(atwDevice);
  return { auth, snapshot };
}

function getHomeSetting(unit: Record<string, unknown>, ...names: string[]): string | undefined {
  const settings = unit.settings;
  for (const name of names) {
    if (Array.isArray(settings)) {
      const entry = settings.find(
        (item) =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as Record<string, unknown>).name === 'string' &&
          ((item as Record<string, unknown>).name as string).toLowerCase() === name.toLowerCase()
      ) as Record<string, unknown> | undefined;
      if (entry && entry.value !== undefined && entry.value !== null) {
        return String(entry.value);
      }
    }
    if (unit[name] !== undefined && unit[name] !== null) {
      return String(unit[name]);
    }
  }
  return undefined;
}

function parseHomeBooleanFlag(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  const norm = raw.trim().toLowerCase();
  if (norm === 'true' || norm === 'on' || norm === 'running' || norm === '1' || norm === 'active') {
    return true;
  }
  if (norm === 'false' || norm === 'off' || norm === 'stopped' || norm === 'stop' || norm === '0' || norm === 'idle') {
    return false;
  }
  return undefined;
}

function extractHomeZoneHints(unit: Record<string, unknown>) {
  const opZone1Raw = getHomeSetting(
    unit,
    'OperationStatusZone1',
    'OperationModeZone1',
    'operationStatusZone1',
    'operationModeZone1'
  );
  const opZone2Raw = getHomeSetting(
    unit,
    'OperationStatusZone2',
    'OperationModeZone2',
    'operationStatusZone2',
    'operationModeZone2'
  );

  const idleZ1Flag = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'IdleZone1',
      'InStandbyModeZone1',
      'InStandbyZone1',
      'StandbyZone1',
      'idleZone1'
    )
  );
  const prohibitZ1Flag = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'ProhibitHeatingZone1',
      'ProhibitZone1',
      'prohibitHeatingZone1',
      'prohibitZone1'
    )
  );
  const idleZ2Flag = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'IdleZone2',
      'InStandbyModeZone2',
      'InStandbyZone2',
      'StandbyZone2',
      'idleZone2'
    )
  );
  const prohibitZ2Flag = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'ProhibitHeatingZone2',
      'ProhibitZone2',
      'prohibitHeatingZone2',
      'prohibitZone2'
    )
  );

  const explicitIdleZ1 =
    prohibitZ1Flag === true ? true : idleZ1Flag !== undefined ? idleZ1Flag : prohibitZ1Flag;
  const explicitIdleZ2 =
    prohibitZ2Flag === true ? true : idleZ2Flag !== undefined ? idleZ2Flag : prohibitZ2Flag;

  const rawFlowZ1 = getHomeSetting(unit, 'FlowTemperatureZone1', 'flowTemperatureZone1');
  const rawFlowZ2 = getHomeSetting(unit, 'FlowTemperatureZone2', 'flowTemperatureZone2');
  const rawFlow = getHomeSetting(unit, 'FlowTemperature', 'flowTemperature', 'FlowTemperatureZone1');
  const rawReturn = getHomeSetting(unit, 'ReturnTemperature', 'returnTemperature', 'ReturnTemperatureZone1');

  const rawPump = getHomeSetting(
    unit,
    'WaterPump1Status',
    'WaterPumpStatus',
    'PumpStatus',
    'CirculatorStatus',
    'HeatingPump',
    'waterPump1Status',
    'pumpStatus'
  );
  const explicitCirculator = parseHomeBooleanFlag(rawPump);
  const explicitPumpZ1 = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'Zone1PumpStatus',
      'PumpStatusZone1',
      'HeatingPumpZone1',
      'CirculatorZone1',
      'WaterPump1Status',
      'zone1PumpStatus',
      'pumpStatusZone1'
    )
  );
  const explicitPumpZ2 = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'Zone2PumpStatus',
      'PumpStatusZone2',
      'HeatingPumpZone2',
      'CirculatorZone2',
      'WaterPump2Status',
      'zone2PumpStatus',
      'pumpStatusZone2'
    )
  );

  const booster1 = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'BoosterHeater1Status',
      'BoosterHeater1',
      'BackupHeater1Status',
      'boosterHeater1Status'
    )
  );
  const booster2 = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'BoosterHeater2Status',
      'BoosterHeater2',
      'BackupHeater2Status',
      'boosterHeater2Status'
    )
  );
  const boosterAny = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'BoosterHeaterStatus',
      'BackupHeaterStatus',
      'ElectricHeaterStatus',
      'AuxHeaterStatus',
      'HeaterStatus',
      'boosterHeaterStatus',
      'backupHeaterStatus',
      'electricHeaterStatus'
    )
  );
  const immersion = parseHomeBooleanFlag(
    getHomeSetting(
      unit,
      'ImmersionHeaterStatus',
      'ImmersionHeater',
      'DhwHeaterStatus',
      'immersionHeaterStatus'
    )
  );

  const heaterFlags: Array<{ label: string; value: boolean | undefined }> = [
    { label: 'Appoint 1', value: booster1 },
    { label: 'Appoint 2', value: booster2 },
    { label: 'Appoint élec.', value: boosterAny },
    { label: 'Immersion ECS', value: immersion },
  ];
  const reportedHeaters = heaterFlags.filter((h) => h.value !== undefined);
  const activeHeaters = reportedHeaters.filter((h) => h.value === true).map((h) => h.label);

  let backupHeaterActive: boolean | null = null;
  let backupHeaterSource: 'melcloud' | 'unavailable' = 'unavailable';
  let backupHeaterDetail =
    'Non remonté par MELCloud Home · suivi auto (> 7 kW élec. / COP ≤ 1,45)';

  if (reportedHeaters.length > 0) {
    backupHeaterSource = 'melcloud';
    if (activeHeaters.length > 0) {
      backupHeaterActive = true;
      backupHeaterDetail = `${activeHeaters.join(' + ')} actif (signal MELCloud)`;
    } else {
      backupHeaterActive = false;
      backupHeaterDetail = 'Inactif (signal MELCloud)';
    }
  }

  return {
    opZone1Raw,
    opZone2Raw,
    explicitIdleZ1,
    explicitIdleZ2,
    explicitFlowZ1: rawFlowZ1 !== undefined ? safeNumber(rawFlowZ1, 0) : undefined,
    explicitFlowZ2: rawFlowZ2 !== undefined ? safeNumber(rawFlowZ2, 0) : undefined,
    rawFlow,
    rawReturn,
    hasRawContextFlow: rawFlow !== undefined && rawReturn !== undefined,
    explicitCirculator,
    explicitPumpZ1,
    explicitPumpZ2,
    backupHeaterActive,
    backupHeaterSource,
    backupHeaterDetail,
  };
}

function parseHomeUnitToSnapshot(
  unit: Record<string, unknown>,
  fallbackOutdoorTemp?: number
): Partial<EcodanState> {
  const capabilities = (
    typeof unit.capabilities === 'object' && unit.capabilities !== null
      ? unit.capabilities
      : {}
  ) as Record<string, unknown>;

  const powerRaw = getHomeSetting(unit, 'Power');
  const power = powerRaw ? powerRaw.toLowerCase() !== 'false' : true;
  const inStandby = (getHomeSetting(unit, 'InStandbyMode') ?? '').toLowerCase() === 'true';
  const setTempZ1 = safeNumber(
    getHomeSetting(
      unit,
      'SetTemperatureZone1',
      'TargetTemperatureZone1',
      'SetRoomTemperatureZone1',
      'RoomTemperatureSetpointZone1',
      'setTemperatureZone1',
      'targetTemperatureZone1'
    ),
    20
  );
  const roomZ1 = safeNumber(getHomeSetting(unit, 'RoomTemperatureZone1', 'roomTemperatureZone1'), 20);
  const setTempZ2Raw = getHomeSetting(
    unit,
    'SetTemperatureZone2',
    'TargetTemperatureZone2',
    'SetRoomTemperatureZone2',
    'RoomTemperatureSetpointZone2',
    'setTemperatureZone2',
    'targetTemperatureZone2'
  );
  const roomZ2Raw = getHomeSetting(unit, 'RoomTemperatureZone2', 'roomTemperatureZone2');
  const hasZone2Setting = (getHomeSetting(unit, 'HasZone2') ?? '').toLowerCase();
  const hasZone2 =
    Boolean(capabilities.hasZone2) ||
    hasZone2Setting === 'full' ||
    hasZone2Setting === 'true' ||
    setTempZ2Raw !== undefined ||
    roomZ2Raw !== undefined;
  const setTempZ2 = safeNumber(setTempZ2Raw, 21);
  const roomZ2 = safeNumber(roomZ2Raw, 21);
  const setTank = safeNumber(
    getHomeSetting(unit, 'SetTankWaterTemperature', 'TargetTankWaterTemperature', 'setTankWaterTemperature'),
    52
  );
  const tankTemp = safeNumber(getHomeSetting(unit, 'TankWaterTemperature', 'tankWaterTemperature'), 48);
  const forcedDhw = (getHomeSetting(unit, 'ForcedHotWaterMode', 'forcedHotWaterMode') ?? '').toLowerCase() === 'true';
  const holiday = (getHomeSetting(unit, 'HolidayMode', 'holidayMode') ?? '').toLowerCase() === 'true';

  const contextOutdoor = safeNumber(getHomeSetting(unit, 'OutdoorTemperature', 'outdoorTemperature'), 0);
  // Keep precise outdoor temperature from combined-energy report when /context returns static 0
  const outdoor =
    fallbackOutdoorTemp !== undefined && contextOutdoor === 0 ? fallbackOutdoorTemp : contextOutdoor;

  const opModeRaw = getHomeSetting(unit, 'OperationMode', 'OperationStatus', 'operationStatus');
  const hints = extractHomeZoneHints(unit);
  const {
    opZone1Raw,
    opZone2Raw,
    explicitIdleZ1,
    explicitIdleZ2,
    explicitFlowZ1,
    explicitFlowZ2,
    rawFlow,
    rawReturn,
    hasRawContextFlow,
    explicitCirculator,
    explicitPumpZ1,
    explicitPumpZ2,
    backupHeaterActive,
    backupHeaterSource,
    backupHeaterDetail,
  } = hints;

  const controlModeZ1 = mapHomeZoneControlMode(opZone1Raw);
  const controlModeZ2 = mapHomeZoneControlMode(opZone2Raw);
  const rawOperationMode = mapHomeOperationMode(
    opModeRaw,
    power,
    inStandby,
    holiday,
    forcedDhw,
    hasZone2
  );

  const rawPressure = getHomeSetting(
    unit,
    'WaterPressure',
    'SystemPressure',
    'CircuitPressure',
    'Pressure',
    'waterPressure',
    'systemPressure'
  );
  const waterPressureBar =
    rawPressure !== undefined ? round2(safeNumber(rawPressure, 0)) : null;

  const z1Curve = [
    { outdoorTemp: -15, flowTemp: 52 },
    { outdoorTemp: -7, flowTemp: 47 },
    { outdoorTemp: 0, flowTemp: 42 },
    { outdoorTemp: 7, flowTemp: 37 },
    { outdoorTemp: 15, flowTemp: 30 },
  ];
  const z2Curve = [
    { outdoorTemp: -15, flowTemp: 55 },
    { outdoorTemp: -7, flowTemp: 50 },
    { outdoorTemp: 0, flowTemp: 45 },
    { outdoorTemp: 7, flowTemp: 40 },
    { outdoorTemp: 15, flowTemp: 33 },
  ];

  const isRawRunning = rawOperationMode !== 'off' && rawOperationMode !== 'idle';
  const estimatedFlow =
    rawOperationMode === 'dhw'
      ? Math.max(50, round1(tankTemp + 5.5))
      : isRawRunning
      ? interpolateCurve(z1Curve, outdoor)
      : 22.0;
  const flowTemp = rawFlow !== undefined ? safeNumber(rawFlow, estimatedFlow) : estimatedFlow;

  const defaultReturn = Math.max(19, round1(flowTemp - (isRawRunning ? 4.5 : 0.5)));
  const returnTemp = rawReturn !== undefined ? safeNumber(rawReturn, defaultReturn) : defaultReturn;

  const dissoc = dissociateZones({
    operationMode: rawOperationMode,
    roomZ1,
    targetZ1: setTempZ1,
    roomZ2,
    targetZ2: setTempZ2,
    hasZone2,
    controlModeZ1,
    controlModeZ2,
    explicitIdleZ1,
    explicitIdleZ2,
    explicitPumpZ1,
    explicitPumpZ2,
    explicitFlowZ1,
    explicitFlowZ2,
    explicitOpZone1: opZone1Raw,
    explicitOpZone2: opZone2Raw,
    flowTemp,
    returnTemp,
    flowTempIsReal: hasRawContextFlow,
    circulatorRunning: explicitCirculator ?? explicitPumpZ2 ?? isRawRunning,
  });
  const operationMode = dissoc.refinedOperationMode;
  const isActive = operationMode !== 'off' && operationMode !== 'idle';
  const circulatorActive = explicitCirculator ?? isActive;

  // Wi-Fi diagnostics from MELCloud Home unit
  const rawRssi = safeNumber(unit.rssi ?? getHomeSetting(unit, 'Rssi', 'WifiSignalStrength'), -60);
  const rssiDbm = rawRssi === 0 ? -60 : rawRssi > 0 ? -rawRssi : rawRssi;
  const qualityPct = Math.max(0, Math.min(100, Math.round((rssiDbm + 100) * 2)));
  const qualityLabel =
    qualityPct >= 75
      ? 'Excellent'
      : qualityPct >= 55
      ? 'Bon'
      : qualityPct >= 35
      ? 'Moyen'
      : 'Faible';
  const wifi: WifiDiagnostics = {
    rssiDbm,
    qualityPct,
    qualityLabel,
    adapterModel:
      rssiDbm !== 0 ? `MAC-597IF-E · Wi-Fi ${rssiDbm} dBm` : 'Adaptateur Wi-Fi MELCloud Home',
    lastCommunicationAt: String(
      unit.lastTimeCommunication ?? unit.lastCommunication ?? new Date().toISOString()
    ),
    online: unit.isConnected !== false && unit.connected !== false,
  };

  // Error log extraction from MELCloud Home unit
  const isInError =
    Boolean(unit.isInError) ||
    (getHomeSetting(unit, 'IsInError', 'hasError') ?? '').toLowerCase() === 'true';
  const errCode = String(
    unit.errorCode ?? getHomeSetting(unit, 'ErrorCode', 'errorCode') ?? ''
  ).trim();
  const errMsg = String(
    unit.errorMessage ?? getHomeSetting(unit, 'ErrorMessage', 'errorMessage') ?? ''
  ).trim();

  const errorLog: MelcloudErrorEntry[] = [];
  if (isInError || (errCode && errCode !== '0' && errCode !== '8000') || errMsg) {
    errorLog.push({
      timestamp: new Date().toISOString(),
      code: errCode || 'ERR',
      severity: 'error',
      message: errMsg || `Défaut signalé par la PAC (Code ${errCode || 'inconnu'}).`,
    });
  }
  errorLog.push({
    timestamp: wifi.lastCommunicationAt,
    code: 'OK',
    severity: 'info',
    message: isInError
      ? 'Surveillance active des alertes MELCloud Home.'
      : 'Aucun défaut FTC ni erreur de communication détecté.',
  });

  return {
    power,
    holidayMode: holiday,
    operationMode,
    zone1: {
      id: 1,
      name: 'Zone 1 · Maison (16 radiateurs)',
      enabled: true,
      emitterType: 'radiateurs',
      roomTemp: roomZ1,
      targetRoomTemp: setTempZ1,
      flowTemp,
      targetFlowTemp: flowTemp,
      returnTemp,
      controlMode: controlModeZ1,
      curve: z1Curve,
      activeHeating: dissoc.z1Active,
      heatingReason: dissoc.z1Reason,
    },
    zone2: {
      id: 2,
      name: 'Zone 2 · Salon Suz (1 radiateur)',
      enabled: hasZone2,
      emitterType: 'radiateurs',
      roomTemp: roomZ2,
      targetRoomTemp: setTempZ2,
      flowTemp,
      targetFlowTemp: flowTemp,
      returnTemp,
      controlMode: controlModeZ2,
      curve: z2Curve,
      activeHeating: dissoc.z2Active,
      heatingReason: dissoc.z2Reason,
    },
    dhw: {
      tankTemp,
      targetTankTemp: setTank,
      mode: 'normal',
      forcedBoost: forcedDhw,
      tankVolumeLiters: safeNumber(
        getHomeSetting(unit, 'TankVolume', 'tankVolume', 'TankSize'),
        300
      ),
      legionellaNextAt: 'Planifié FTC',
    },
    telemetry: {
      outdoorTemp: outdoor,
      deltaTK: round1(Math.max(0, flowTemp - returnTemp)),
      electricalPowerW: isActive ? 1200 : power ? 35 : 8,
      thermalPowerW: isActive ? 4300 : 0,
      instantCop: isActive ? 3.58 : 0,
      seasonalCop: 3.4,
      compressorFreqHz: isActive ? 42 : 0,
      compressorModulationPct: isActive ? 45 : 0,
      flashInjectionActive: isActive && outdoor <= -7,
      defrostActive: operationMode === 'defrost',
      primaryFlowLpm: isActive ? 15.8 : 0,
      silentMode: false,
      dailyElecKwh: 0,
      dailyThermalKwh: 0,
      dailyCostEur: 0,
      monthlyProjectedEur: 0,
      dailyFreeAirKwh: 0,
      waterPressureBar,
      circulatorActive,
      backupHeaterActive,
      backupHeaterSource,
      backupHeaterDetail,
    },
    wifi,
    errorLog,
  };
}

function parseClassicAtwToSnapshot(deviceWrapper: Record<string, unknown>): Partial<EcodanState> {
  const d = (deviceWrapper.Device ?? deviceWrapper) as Record<string, unknown>;
  const power = safeBoolean(d.Power, true);
  const holiday = safeBoolean(d.HolidayMode, false);
  const roomZ1 = safeNumber(d.RoomTemperatureZone1, 20.5);
  const setZ1 = safeNumber(d.SetTemperatureZone1, 20.0);
  const flowTemp = safeNumber(d.FlowTemperature, 35.0);
  const returnTemp = safeNumber(d.ReturnTemperature, 30.2);
  const outdoorTemp = safeNumber(d.OutdoorTemperature, 4.5);
  const tankTemp = safeNumber(d.TankWaterTemperature, 48.0);
  const setTank = safeNumber(d.SetTankWaterTemperature, 50.0);
  const forcedDhw = safeBoolean(d.ForcedHotWaterMode, false);
  const ecoDhw = safeBoolean(d.EcoHotWater, false);
  const elecConsumed = safeNumber(d.CurrentEnergyConsumed, 0);
  const heatProduced = safeNumber(d.CurrentEnergyProduced, 0);

  const opCode = safeNumber(d.OperationMode, 0);
  let opMode: OperationMode = 'idle';
  if (!power) opMode = 'off';
  else if (holiday) opMode = 'holiday';
  else if (opCode === 1) opMode = 'dhw';
  else if (opCode === 2) opMode = 'heating_z1';
  else if (opCode === 6) opMode = 'defrost';

  const instantCop = elecConsumed > 0 ? round2(heatProduced / elecConsumed) : 0;

  const hasClassicBoosterFlags =
    d.BoosterHeater1Status !== undefined ||
    d.BoosterHeater2Status !== undefined ||
    d.ImmersionHeaterStatus !== undefined;
  const classicBoosterNames: string[] = [];
  if (safeBoolean(d.BoosterHeater1Status, false)) classicBoosterNames.push('Appoint 1');
  if (safeBoolean(d.BoosterHeater2Status, false)) classicBoosterNames.push('Appoint 2');
  if (safeBoolean(d.ImmersionHeaterStatus, false)) classicBoosterNames.push('Immersion ECS');
  const classicBackupActive = hasClassicBoosterFlags ? classicBoosterNames.length > 0 : null;
  const classicBackupSource: 'melcloud' | 'unavailable' = hasClassicBoosterFlags
    ? 'melcloud'
    : 'unavailable';
  const classicBackupDetail = hasClassicBoosterFlags
    ? classicBoosterNames.length > 0
      ? `${classicBoosterNames.join(' + ')} actif (signal MELCloud)`
      : 'Inactif (signal MELCloud)'
    : 'Non remonté · suivi auto (> 7 kW élec. / COP ≤ 1,45)';

  return {
    power,
    holidayMode: holiday,
    operationMode: opMode,
    zone1: {
      id: 1,
      name: 'Zone 1 · Maison (16 radiateurs)',
      enabled: true,
      emitterType: 'radiateurs',
      roomTemp: roomZ1,
      targetRoomTemp: setZ1,
      flowTemp,
      targetFlowTemp: safeNumber(d.SetHeatFlowTemperatureZone1, flowTemp),
      returnTemp,
      controlMode: 'room_thermostat',
      curve: [
        { outdoorTemp: -15, flowTemp: 52 },
        { outdoorTemp: -7, flowTemp: 47 },
        { outdoorTemp: 0, flowTemp: 42 },
        { outdoorTemp: 7, flowTemp: 37 },
        { outdoorTemp: 15, flowTemp: 30 },
      ],
    },
    dhw: {
      tankTemp,
      targetTankTemp: setTank,
      mode: ecoDhw ? 'eco' : 'normal',
      forcedBoost: forcedDhw,
      tankVolumeLiters: 300,
      legionellaNextAt: 'Planifié FTC',
    },
    telemetry: {
      electricalPowerW: Math.round(elecConsumed * 1000),
      thermalPowerW: Math.round(heatProduced * 1000),
      instantCop,
      seasonalCop: instantCop || 3.9,
      compressorFreqHz: safeNumber(d.CompressorFrequency, power ? 44 : 0),
      compressorModulationPct: power ? 50 : 0,
      flashInjectionActive: outdoorTemp <= -7,
      defrostActive: opMode === 'defrost',
      primaryFlowLpm: power ? 16.0 : 0,
      outdoorTemp,
      deltaTK: round1(flowTemp - returnTemp),
      silentMode: false,
      dailyElecKwh: elecConsumed,
      dailyThermalKwh: heatProduced,
      dailyCostEur: 0,
      monthlyProjectedEur: 0,
      dailyFreeAirKwh: Math.max(0, heatProduced - elecConsumed),
      backupHeaterActive: classicBackupActive,
      backupHeaterSource: classicBackupSource,
      backupHeaterDetail: classicBackupDetail,
    },
  };
}

export async function refreshMelcloudState(
  auth: MelcloudSessionAuth,
  tariff?: TariffConfig
): Promise<{ snapshot: Partial<EcodanState>; unitMeta?: MelcloudUnitMeta }> {
  if (auth.platform === 'melcloud_home') {
    let headers = buildHomeHeaders(auth);
    let contextUrl = auth.homeBaseUrl ?? MELCLOUD_HOME_CANDIDATE_URLS[0];
    let result = await fetchHomeJson<Record<string, unknown>>(contextUrl, headers, 10_000);
    if (
      (result.redirectedToLogin || result.status === 401 || result.status === 403) &&
      auth.reauthCredentials &&
      (!auth.lastReauthAttemptMs || Date.now() - auth.lastReauthAttemptMs >= 60_000)
    ) {
      auth.lastReauthAttemptMs = Date.now();
      try {
        const relogin = await loginMelcloudHomeWithCredentials(
          auth.reauthCredentials.username,
          auth.reauthCredentials.password
        );
        auth.homeCookieHeader = relogin.homeCookieHeader;
        auth.homeBaseUrl = relogin.workingContextUrl;
        contextUrl = relogin.workingContextUrl;
        headers = buildHomeHeaders(auth);
        result = await fetchHomeJson<Record<string, unknown>>(contextUrl, headers, 10_000);
      } catch {
        // Fall through to standard expiration error
      }
    }
    if (result.redirectedToLogin || result.status === 401 || result.status === 403) {
      throw new Error(
        'Session MELCloud Home expirée. Reconnectez-vous dans l’onglet Connexion MELCloud.'
      );
    }
    if (!result.data) {
      throw new Error(`Erreur synchronisation MELCloud Home (HTTP ${result.status}).`);
    }
    auth.homeCookieHeader = mergeSetCookies(auth.homeCookieHeader, result.res);

    const found = findHomeAtwUnit(result.data, auth.deviceId);
    if (!found) {
      throw new Error('Unité Ecodan introuvable lors de la synchronisation MELCloud Home.');
    }

    const snapshot = parseHomeUnitToSnapshot(found.unit, auth.lastKnownOutdoorTemp);
    const nowMs = Date.now();
    if (!auth.lastEnergySyncMs || nowMs - auth.lastEnergySyncMs >= ENERGY_REFRESH_INTERVAL_MS) {
      auth.lastEnergySyncMs = nowMs;
      auth.lastInternalSyncMs = nowMs;
      const energy = await fetchHomeCombinedTelemetry(contextUrl, auth.deviceId, headers);
      if (typeof energy.liveOutdoorTemp === 'number') {
        auth.lastKnownOutdoorTemp = energy.liveOutdoorTemp;
      }
      auth.lastEnergyData = energy;
      enrichHomeSnapshotWithEnergy(snapshot, energy, found.unit);
      await backfillCalendarDayInternalPoints(auth, contextUrl, headers);
    } else {
      if (
        !auth.lastInternalSyncMs ||
        nowMs - auth.lastInternalSyncMs >= INTERNAL_TEMP_REFRESH_INTERVAL_MS
      ) {
        auth.lastInternalSyncMs = nowMs;
        try {
          const freshExtra = await fetchHomeInternalAndComfortReports(
            contextUrl,
            auth.deviceId,
            headers
          );
          if (
            freshExtra.hasRealInternal ||
            freshExtra.latestRoomZ1 !== undefined ||
            freshExtra.latestRoomZ2 !== undefined ||
            freshExtra.latestOutdoor !== undefined
          ) {
            auth.lastEnergyData = {
              ...(auth.lastEnergyData ?? {}),
              extraReportMaps: freshExtra,
              liveOutdoorTemp:
                auth.lastEnergyData?.liveOutdoorTemp ?? freshExtra.latestOutdoor,
            };
          }
        } catch {
          // Keep cached extraReportMaps on transient error
        }
        await backfillCalendarDayInternalPoints(auth, contextUrl, headers);
      }
      if (auth.lastEnergyData) {
        enrichHomeSnapshotWithEnergy(snapshot, auth.lastEnergyData, found.unit);
      }
    }

    updateSessionZoneStats(auth, snapshot, tariff);

    const hasRawFlow =
      getHomeSetting(found.unit, 'FlowTemperature', 'flowTemperature', 'FlowTemperatureZone1') !==
        undefined || Boolean(auth.lastEnergyData?.extraReportMaps?.hasRealInternal);
    const z1Room = snapshot.zone1?.roomTemp ?? 20;
    const z2Room = snapshot.zone2?.roomTemp ?? 20;
    const hasTenthRoom =
      Math.abs(z1Room * 2 - Math.round(z1Room * 2)) > 0.05 ||
      Math.abs(z2Room * 2 - Math.round(z2Room * 2)) > 0.05;

    return {
      snapshot,
      unitMeta: {
        flowTempEstimated: !hasRawFlow,
        internalTempSource: auth.lastEnergyData?.extraReportMaps?.hasRealInternal
          ? 'melcloud_report'
          : 'estimated',
        roomTempResolution: hasTenthRoom ? 0.1 : 0.5,
      },
    };
  }

  // MELCloud Classic refresh
  const res = await fetch(`${MELCLOUD_CLASSIC_BASE}/User/ListDevices`, {
    method: 'GET',
    headers: { 'X-MitsContextKey': auth.contextKey ?? '' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Erreur synchronisation MELCloud Classic (HTTP ${res.status}).`);
  }
  const buildings = (await res.json()) as Array<Record<string, unknown>>;
  for (const b of buildings) {
    const structure = (b.Structure ?? {}) as Record<string, unknown>;
    const devices = Array.isArray(structure.Devices) ? structure.Devices : [];
    for (const dev of devices) {
      const d = dev as Record<string, unknown>;
      if (String(d.DeviceID) === auth.deviceId) {
        return { snapshot: parseClassicAtwToSnapshot(d) };
      }
    }
  }
  throw new Error('Appareil MELCloud Classic introuvable.');
}
