import type {
  EcodanState,
  EnergyHistoryPoint,
  MelcloudErrorEntry,
  MirrorHistoryPoint,
  OperationMode,
  RealtimeSample,
  WifiDiagnostics,
  ZoneControlMode,
} from '../src/shared/types.ts';
import {
  buildMirrorHistoryFromHourly,
  dissociateZones,
  interpolateCurve,
} from './ecodanEngine.ts';

const MELCLOUD_HOME_CANDIDATE_URLS = [
  'https://melcloudhome.com/api/user/context',
  'https://mobile.bff.melcloudhome.com/api/user/context',
  'https://mobile.bff.melcloudhome.com/context',
  'https://melcloudhome.com/bff/context',
];
const MELCLOUD_CLASSIC_BASE = 'https://app.melcloud.com/Mitsubishi.Wifi.Client';
const ENERGY_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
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
  lastKnownOutdoorTemp?: number;
  lastEnergyData?: {
    hourlyHistory?: EnergyHistoryPoint[];
    dailyHistory?: EnergyHistoryPoint[];
    monthlyHistory?: EnergyHistoryPoint[];
    liveOutdoorTemp?: number;
    weeklyScop?: number;
    extraReportMaps?: ExtraReportMaps;
  };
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
}

interface CombinedReportDataset {
  id?: string;
  label?: string;
  data?: CombinedReportPoint[];
}

interface CombinedReportBlock {
  datasets?: CombinedReportDataset[];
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

async function fetchCombinedReport(
  origin: string,
  unitId: string,
  headers: Record<string, string>,
  period: 'Daily' | 'Weekly' | 'Monthly',
  fromIso: string,
  toIso: string
): Promise<CombinedReportBlock | null> {
  const url = `${origin}/api/v1/report/combined-energy?unitId=${encodeURIComponent(
    unitId
  )}&period=${period}&from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}`;

  try {
    const { data } = await fetchHomeJson<CombinedReportBlock[]>(url, headers, 10_000);
    if (Array.isArray(data) && data.length > 0) {
      return data[0];
    }
  } catch {
    // Non-fatal fallback
  }
  return null;
}

function extractDatasetMap(
  block: CombinedReportBlock | null,
  datasetId: string,
  keySliceLen: number
): { map: Map<string, number>; latest?: { x: string; y: number } } {
  const map = new Map<string, number>();
  if (!block || !Array.isArray(block.datasets)) return { map };
  const ds = block.datasets.find((d) => (d.id ?? '').toLowerCase() === datasetId.toLowerCase());
  if (!ds || !Array.isArray(ds.data)) return { map };

  let latest: { x: string; y: number } | undefined;
  for (const pt of ds.data) {
    if (!pt || typeof pt.x !== 'string' || typeof pt.y !== 'number' || !Number.isFinite(pt.y)) {
      continue;
    }
    const key = pt.x.slice(0, keySliceLen);
    if (datasetId === 'outside_temperature') {
      map.set(key, round1(pt.y));
    } else {
      map.set(key, round2(pt.y));
    }
    if (!latest || pt.x >= latest.x) {
      latest = { x: pt.x, y: pt.y };
    }
  }
  return { map, latest };
}

function extractFlexibleDatasetMap(
  block: CombinedReportBlock | null,
  matchers: string[],
  keySliceLen: number,
  roundDecimals: 1 | 2 = 1
): { map: Map<string, number>; latest?: { x: string; y: number } } {
  const map = new Map<string, number>();
  if (!block || !Array.isArray(block.datasets)) return { map };

  const ds = block.datasets.find((d) => {
    const id = (d.id ?? '').toLowerCase();
    const label = (d.label ?? '').toLowerCase();
    return matchers.some((m) => id === m || id.includes(m) || label.includes(m));
  });
  if (!ds || !Array.isArray(ds.data)) return { map };

  let latest: { x: string; y: number } | undefined;
  for (const pt of ds.data) {
    if (!pt || typeof pt.x !== 'string' || typeof pt.y !== 'number' || !Number.isFinite(pt.y)) {
      continue;
    }
    const key = pt.x.slice(0, keySliceLen);
    map.set(key, roundDecimals === 1 ? round1(pt.y) : round2(pt.y));
    if (!latest || pt.x >= latest.x) {
      latest = { x: pt.x, y: pt.y };
    }
  }
  return { map, latest };
}

interface ExtraReportMaps {
  flow?: Map<string, number>;
  ret?: Map<string, number>;
  roomZ1?: Map<string, number>;
  roomZ2?: Map<string, number>;
  tank?: Map<string, number>;
  latestFlow?: number;
  latestReturn?: number;
  latestRoomZ1?: number;
  latestRoomZ2?: number;
  latestTank?: number;
  hasRealInternal?: boolean;
}

async function fetchHomeCombinedTelemetry(
  contextUrl: string,
  unitId: string,
  headers: Record<string, string>
): Promise<{
  hourlyHistory?: EnergyHistoryPoint[];
  dailyHistory?: EnergyHistoryPoint[];
  monthlyHistory?: EnergyHistoryPoint[];
  liveOutdoorTemp?: number;
  weeklyScop?: number;
  extraReportMaps?: ExtraReportMaps;
}> {
  const origin = new URL(contextUrl).origin;
  const now = new Date();
  const parisNow = getParisDateParts(now);
  const todayYmd = parisNow.ymd;
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const tomorrowYmd = shiftYmd(todayYmd, 1);
  const twoWeeksAgoYmd = shiftYmd(todayYmd, -13);

  const pad = (n: number) => String(n).padStart(2, '0');
  const yearStartDt = new Date(Date.UTC(parisNow.year, parisNow.month - 12, 1));
  const yearStartYmd = `${yearStartDt.getUTCFullYear()}-${pad(yearStartDt.getUTCMonth() + 1)}-01`;

  const [yesterdayBlock, todayBlock, weeklyBlock, monthlyBlock] = await Promise.all([
    fetchCombinedReport(
      origin,
      unitId,
      headers,
      'Daily',
      `${yesterdayYmd}T00:00:00.0000000`,
      `${todayYmd}T00:00:00.0000000`
    ),
    fetchCombinedReport(
      origin,
      unitId,
      headers,
      'Daily',
      `${todayYmd}T00:00:00.0000000`,
      `${tomorrowYmd}T00:00:00.0000000`
    ),
    fetchCombinedReport(
      origin,
      unitId,
      headers,
      'Weekly',
      `${twoWeeksAgoYmd}T00:00:00.0000000`,
      `${tomorrowYmd}T00:00:00.0000000`
    ),
    fetchCombinedReport(
      origin,
      unitId,
      headers,
      'Monthly',
      `${yearStartYmd}T00:00:00.0000000`,
      `${tomorrowYmd}T00:00:00.0000000`
    ),
  ]);

  // Extract latest real outdoor temperature from today's (or yesterday's or weekly's) combined report
  const todayOut = extractDatasetMap(todayBlock, 'outside_temperature', 13);
  const yesterdayOut = extractDatasetMap(yesterdayBlock, 'outside_temperature', 13);
  const weeklyOut = extractDatasetMap(weeklyBlock, 'outside_temperature', 10);

  const liveOutdoorTemp =
    todayOut.latest?.y !== undefined
      ? round1(todayOut.latest.y)
      : yesterdayOut.latest?.y !== undefined
      ? round1(yesterdayOut.latest.y)
      : weeklyOut.latest?.y !== undefined
      ? round1(weeklyOut.latest.y)
      : undefined;

  // Build rolling 24-hour history (Paris local time)
  let hourlyHistory: EnergyHistoryPoint[] | undefined;
  if (todayBlock || yesterdayBlock) {
    const hourlyConsumed = new Map<string, number>([
      ...extractDatasetMap(yesterdayBlock, 'interval_energy_consumed', 13).map,
      ...extractDatasetMap(todayBlock, 'interval_energy_consumed', 13).map,
    ]);
    const hourlyProduced = new Map<string, number>([
      ...extractDatasetMap(yesterdayBlock, 'interval_energy_produced', 13).map,
      ...extractDatasetMap(todayBlock, 'interval_energy_produced', 13).map,
    ]);
    const hourlyOutdoor = new Map<string, number>([
      ...yesterdayOut.map,
      ...todayOut.map,
    ]);

    if (hourlyConsumed.size > 0 || hourlyProduced.size > 0 || hourlyOutdoor.size > 0) {
      hourlyHistory = [];
      for (let i = 23; i >= 0; i--) {
        const slotDate = new Date(now.getTime() - i * 3600_000);
        const slotParis = getParisDateParts(slotDate);
        const key = `${slotParis.ymd}T${pad(slotParis.hour)}`;
        const elec = round2(hourlyConsumed.get(key) ?? 0);
        const thermal = round2(hourlyProduced.get(key) ?? 0);
        const cop = elec > 0.02 ? round2(thermal / elec) : 0;
        const outTemp = hourlyOutdoor.has(key) ? hourlyOutdoor.get(key)! : null;
        const isHc = slotParis.hour >= 22 || slotParis.hour < 6;
        // Store a timestamp whose Paris hour matches slotParis.hour
        const isoSlot = new Date(slotDate);
        isoSlot.setUTCMinutes(0, 0, 0);

        hourlyHistory.push({
          label: `${pad(slotParis.hour)}h`,
          dateIso: isoSlot.toISOString(),
          elecPeakKwh: isHc ? 0 : elec,
          elecOffPeakKwh: isHc ? elec : 0,
          thermalKwh: thermal,
          avgCop: cop,
          avgOutdoorTemp: outTemp,
          costEur: 0,
        });
      }
    }
  }

  // Build 14-day history
  let dailyHistory: EnergyHistoryPoint[] | undefined;
  if (weeklyBlock) {
    const dailyConsumed = extractDatasetMap(weeklyBlock, 'interval_energy_consumed', 10).map;
    const dailyProduced = extractDatasetMap(weeklyBlock, 'interval_energy_produced', 10).map;
    const dailyOutdoor = weeklyOut.map;

    if (dailyConsumed.size > 0 || dailyProduced.size > 0) {
      dailyHistory = [];
      for (let i = 13; i >= 0; i--) {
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

  // Optional probe for MELCloud Home internal/comfort temperature report datasets (non-fatal)
  const extraReportMaps: ExtraReportMaps = {};

  try {
    const qRange = `unitId=${encodeURIComponent(unitId)}&period=Daily&from=${encodeURIComponent(`${yesterdayYmd}T00:00:00.0000000`)}&to=${encodeURIComponent(`${tomorrowYmd}T00:00:00.0000000`)}`;
    const candidatePaths = [
      `/api/v1/report/internal-temperature?${qRange}`,
      `/api/v1/report/internal-temperatures?${qRange}`,
      `/api/v1/report/comfort?${qRange}`,
      `/api/v1/report/comfort-report?${qRange}`,
      `/api/v1/report/trendsummary?${qRange}`,
      `/api/report/v1/trendsummary?${qRange}`,
      `/api/telemetry/actual/${encodeURIComponent(unitId)}`,
    ];
    const extraRes = await Promise.allSettled(
      candidatePaths.map((p) => fetchHomeJson<CombinedReportBlock | CombinedReportBlock[]>(`${origin}${p}`, headers, 4_000))
    );
    for (const r of extraRes) {
      if (r.status !== 'fulfilled' || !r.value.data) continue;
      const raw = r.value.data;
      const blocks = Array.isArray(raw) ? raw : [raw];
      for (const block of blocks) {
        if (!block || !Array.isArray(block.datasets)) continue;
        const flowDs = extractFlexibleDatasetMap(block, ['flow_temperature', 'flowtemperature', 'température départ'], 13, 1);
        const retDs = extractFlexibleDatasetMap(block, ['return_temperature', 'returntemperature', 'température de retour'], 13, 1);
        const rz1Ds = extractFlexibleDatasetMap(block, ['room_temperature_zone1', 'roomtemperaturezone1', 'zone 1 — température ambiante', 'zone 1 - température ambiante'], 13, 1);
        const rz2Ds = extractFlexibleDatasetMap(block, ['room_temperature_zone2', 'roomtemperaturezone2', 'zone 2 : température ambiante', 'zone 2 - température ambiante'], 13, 1);
        const tankDs = extractFlexibleDatasetMap(block, ['tank_water_temperature', 'tankwatertemperature', 'température du ballon'], 13, 1);

        if (flowDs.map.size > 0) {
          extraReportMaps.flow = flowDs.map;
          extraReportMaps.latestFlow = flowDs.latest ? round1(flowDs.latest.y) : undefined;
          extraReportMaps.hasRealInternal = true;
        }
        if (retDs.map.size > 0) {
          extraReportMaps.ret = retDs.map;
          extraReportMaps.latestReturn = retDs.latest ? round1(retDs.latest.y) : undefined;
        }
        if (rz1Ds.map.size > 0) {
          extraReportMaps.roomZ1 = rz1Ds.map;
          extraReportMaps.latestRoomZ1 = rz1Ds.latest ? round1(rz1Ds.latest.y) : undefined;
        }
        if (rz2Ds.map.size > 0) {
          extraReportMaps.roomZ2 = rz2Ds.map;
          extraReportMaps.latestRoomZ2 = rz2Ds.latest ? round1(rz2Ds.latest.y) : undefined;
        }
        if (tankDs.map.size > 0) {
          extraReportMaps.tank = tankDs.map;
          extraReportMaps.latestTank = tankDs.latest ? round1(tankDs.latest.y) : undefined;
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }

  return {
    hourlyHistory,
    dailyHistory,
    monthlyHistory,
    liveOutdoorTemp,
    weeklyScop: typeof weeklyBlock?.scop === 'number' ? round2(weeklyBlock.scop) : undefined,
    extraReportMaps,
  };
}

function enrichHomeSnapshotWithEnergy(
  snapshot: Partial<EcodanState>,
  energy: {
    hourlyHistory?: EnergyHistoryPoint[];
    dailyHistory?: EnergyHistoryPoint[];
    monthlyHistory?: EnergyHistoryPoint[];
    liveOutdoorTemp?: number;
    weeklyScop?: number;
    extraReportMaps?: ExtraReportMaps;
  }
): void {
  if (energy.hourlyHistory) snapshot.hourlyHistory = energy.hourlyHistory;
  if (energy.dailyHistory) snapshot.dailyHistory = energy.dailyHistory;
  if (energy.monthlyHistory) snapshot.monthlyHistory = energy.monthlyHistory;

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
  const daily = energy.dailyHistory ?? [];

  const hourlyElec = round2(hourly.reduce((acc, p) => acc + p.elecPeakKwh + p.elecOffPeakKwh, 0));
  const hourlyThermal = round2(hourly.reduce((acc, p) => acc + p.thermalKwh, 0));

  const latestDay = daily[daily.length - 1];
  const latestDayElec = latestDay ? round2(latestDay.elecPeakKwh + latestDay.elecOffPeakKwh) : 0;
  const latestDayThermal = latestDay ? round2(latestDay.thermalKwh) : 0;

  const dailyElec = hourlyElec > 0 ? hourlyElec : latestDayElec;
  const dailyThermal = hourlyThermal > 0 ? hourlyThermal : latestDayThermal;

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

  const lastNonZeroHour = [...hourly]
    .reverse()
    .find((p) => p.elecPeakKwh + p.elecOffPeakKwh > 0.02);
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
            Math.min(4500, (lastNonZeroHour.elecPeakKwh + lastNonZeroHour.elecOffPeakKwh) * 1000)
          )
        )
      : 1200;
    snapshot.telemetry.instantCop = round2(refCop);
    snapshot.telemetry.electricalPowerW = estElecW;
    snapshot.telemetry.thermalPowerW = Math.round(estElecW * refCop);
  } else {
    snapshot.telemetry.instantCop = 0;
    snapshot.telemetry.electricalPowerW = snapshot.power ? 35 : 8;
    snapshot.telemetry.thermalPowerW = 0;
    snapshot.telemetry.compressorFreqHz = 0;
    snapshot.telemetry.compressorModulationPct = 0;
    snapshot.telemetry.primaryFlowLpm = 0;
  }

  // Apply real report flow/return/room values if returned by MELCloud reports
  const extra = energy.extraReportMaps;
  if (extra) {
    if (snapshot.zone1 && typeof extra.latestFlow === 'number') {
      snapshot.zone1.flowTemp = extra.latestFlow;
      snapshot.zone1.targetFlowTemp = extra.latestFlow;
      if (snapshot.zone2) snapshot.zone2.flowTemp = extra.latestFlow;
    }
    if (snapshot.zone1 && typeof extra.latestReturn === 'number') {
      snapshot.zone1.returnTemp = extra.latestReturn;
      if (snapshot.zone2) snapshot.zone2.returnTemp = extra.latestReturn;
    }
    if (snapshot.zone1 && typeof extra.latestRoomZ1 === 'number') {
      snapshot.zone1.roomTemp = extra.latestRoomZ1;
    }
    if (snapshot.zone2 && typeof extra.latestRoomZ2 === 'number') {
      snapshot.zone2.roomTemp = extra.latestRoomZ2;
    }
    if (snapshot.dhw && typeof extra.latestTank === 'number') {
      snapshot.dhw.tankTemp = extra.latestTank;
    }
    if (snapshot.zone1) {
      snapshot.telemetry.deltaTK = round1(Math.max(0, snapshot.zone1.flowTemp - snapshot.zone1.returnTemp));
    }
  }

  // Re-run zone dissociation with full hydraulic + thermal energy context
  if (snapshot.zone1 && snapshot.zone2) {
    const circulatorOn =
      snapshot.telemetry.circulatorActive === true ||
      (snapshot.telemetry.deltaTK >= 1.5 && snapshot.zone1.flowTemp >= 27) ||
      snapshot.telemetry.thermalPowerW >= 250;
    snapshot.telemetry.circulatorActive = isRunning ? circulatorOn : false;

    const dissoc = dissociateZones({
      operationMode: snapshot.operationMode ?? 'idle',
      roomZ1: snapshot.zone1.roomTemp,
      targetZ1: snapshot.zone1.targetRoomTemp,
      roomZ2: snapshot.zone2.roomTemp,
      targetZ2: snapshot.zone2.targetRoomTemp,
      hasZone2: snapshot.zone2.enabled,
      controlModeZ1: snapshot.zone1.controlMode,
      controlModeZ2: snapshot.zone2.controlMode,
      flowTemp: snapshot.zone1.flowTemp,
      returnTemp: snapshot.zone1.returnTemp,
      thermalPowerW: snapshot.telemetry.thermalPowerW,
      circulatorRunning: circulatorOn,
    });
    snapshot.operationMode = dissoc.refinedOperationMode;
    snapshot.zone1.activeHeating = dissoc.z1Active;
    snapshot.zone1.heatingReason = dissoc.z1Reason;
    snapshot.zone2.activeHeating = dissoc.z2Active;
    snapshot.zone2.heatingReason = dissoc.z2Reason;
  }

  if (hourly.length > 0) {
    const flow = snapshot.zone1?.flowTemp ?? 35;
    const ret = snapshot.zone1?.returnTemp ?? 30.5;
    const fallbackOut = snapshot.telemetry.outdoorTemp;
    const samples: RealtimeSample[] = hourly.map((h) => {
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
      const baseMirror: MirrorHistoryPoint[] = buildMirrorHistoryFromHourly(hourly, {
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
        snapshot.mirrorHistory = baseMirror.map((pt) => {
          const parisParts = getParisDateParts(new Date(pt.timestamp));
          const key = `${parisParts.ymd}T${String(parisParts.hour).padStart(2, '0')}`;
          return {
            ...pt,
            flowTemp: extra.flow?.get(key) ?? pt.flowTemp,
            returnTemp: extra.ret?.get(key) ?? pt.returnTemp,
            roomTempZ1: extra.roomZ1?.get(key) ?? pt.roomTempZ1,
            roomTempZ2: extra.roomZ2?.get(key) ?? pt.roomTempZ2,
            tankTemp: extra.tank?.get(key) ?? pt.tankTemp,
          };
        });
      } else {
        snapshot.mirrorHistory = baseMirror;
      }
    }
  }
}

export async function connectMelcloudAccount(
  creds: MelcloudCredentials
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
    enrichHomeSnapshotWithEnergy(snapshot, energy);

    const auth: MelcloudSessionAuth = {
      platform: 'melcloud_home',
      homeBaseUrl: workingContextUrl,
      homeAuthHeader,
      homeCookieHeader: refreshedCookieHeader,
      accountLabel: `${labelPrefix} · MELCloud Home (Lecture seule)`,
      deviceId: unitId,
      lastEnergySyncMs: Date.now(),
      lastKnownOutdoorTemp: energy.liveOutdoorTemp,
      lastEnergyData: energy,
    };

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
  const setTempZ1 = safeNumber(getHomeSetting(unit, 'SetTemperatureZone1', 'setTemperatureZone1'), 20);
  const roomZ1 = safeNumber(getHomeSetting(unit, 'RoomTemperatureZone1', 'roomTemperatureZone1'), 20);
  const setTempZ2Raw = getHomeSetting(unit, 'SetTemperatureZone2', 'setTemperatureZone2');
  const roomZ2Raw = getHomeSetting(unit, 'RoomTemperatureZone2', 'roomTemperatureZone2');
  const hasZone2Setting = (getHomeSetting(unit, 'HasZone2') ?? '').toLowerCase();
  const hasZone2 =
    Boolean(capabilities.hasZone2) ||
    hasZone2Setting === 'full' ||
    hasZone2Setting === 'true' ||
    setTempZ2Raw !== undefined ||
    roomZ2Raw !== undefined;
  const setTempZ2 = safeNumber(setTempZ2Raw, 20);
  const roomZ2 = safeNumber(roomZ2Raw, 20);
  const setTank = safeNumber(getHomeSetting(unit, 'SetTankWaterTemperature', 'setTankWaterTemperature'), 50);
  const tankTemp = safeNumber(getHomeSetting(unit, 'TankWaterTemperature', 'tankWaterTemperature'), 48);
  const forcedDhw = (getHomeSetting(unit, 'ForcedHotWaterMode', 'forcedHotWaterMode') ?? '').toLowerCase() === 'true';
  const holiday = (getHomeSetting(unit, 'HolidayMode', 'holidayMode') ?? '').toLowerCase() === 'true';

  const contextOutdoor = safeNumber(getHomeSetting(unit, 'OutdoorTemperature', 'outdoorTemperature'), 0);
  // Keep precise outdoor temperature from combined-energy report when /context returns static 0
  const outdoor =
    fallbackOutdoorTemp !== undefined && contextOutdoor === 0 ? fallbackOutdoorTemp : contextOutdoor;

  const opModeRaw = getHomeSetting(unit, 'OperationMode', 'OperationStatus', 'operationStatus');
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

  const idleZ1Raw = getHomeSetting(unit, 'IdleZone1', 'InStandbyModeZone1', 'idleZone1');
  const idleZ2Raw = getHomeSetting(unit, 'IdleZone2', 'InStandbyModeZone2', 'idleZone2');
  const explicitIdleZ1 =
    idleZ1Raw !== undefined ? idleZ1Raw.toLowerCase() === 'true' : undefined;
  const explicitIdleZ2 =
    idleZ2Raw !== undefined ? idleZ2Raw.toLowerCase() === 'true' : undefined;

  const rawFlowZ1 = getHomeSetting(unit, 'FlowTemperatureZone1', 'flowTemperatureZone1');
  const rawFlowZ2 = getHomeSetting(unit, 'FlowTemperatureZone2', 'flowTemperatureZone2');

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
  const parsePumpFlag = (raw: string | undefined): boolean | undefined => {
    if (raw === undefined) return undefined;
    const norm = raw.toLowerCase();
    if (norm === 'true' || norm === 'on' || norm === 'running' || norm === '1' || norm === 'active') {
      return true;
    }
    if (norm === 'false' || norm === 'off' || norm === 'stopped' || norm === 'stop' || norm === '0' || norm === 'idle') {
      return false;
    }
    return undefined;
  };
  const explicitCirculator = parsePumpFlag(rawPump);
  const explicitPumpZ1 = parsePumpFlag(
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
  const explicitPumpZ2 = parsePumpFlag(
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
  const rawFlow = getHomeSetting(unit, 'FlowTemperature', 'flowTemperature', 'FlowTemperatureZone1');
  const estimatedFlow =
    rawOperationMode === 'dhw'
      ? Math.max(50, round1(tankTemp + 5.5))
      : isRawRunning
      ? interpolateCurve(z1Curve, outdoor)
      : 22.0;
  const flowTemp = rawFlow !== undefined ? safeNumber(rawFlow, estimatedFlow) : estimatedFlow;

  const rawReturn = getHomeSetting(unit, 'ReturnTemperature', 'returnTemperature', 'ReturnTemperatureZone1');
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
    explicitFlowZ1: rawFlowZ1 !== undefined ? safeNumber(rawFlowZ1, 0) : undefined,
    explicitFlowZ2: rawFlowZ2 !== undefined ? safeNumber(rawFlowZ2, 0) : undefined,
    explicitOpZone1: opZone1Raw,
    explicitOpZone2: opZone2Raw,
    flowTemp,
    returnTemp,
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
  const setZ1 = safeNumber(d.SetTemperatureZone1, 21.0);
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
    },
  };
}

export async function refreshMelcloudState(
  auth: MelcloudSessionAuth
): Promise<Partial<EcodanState>> {
  if (auth.platform === 'melcloud_home') {
    const headers = buildHomeHeaders(auth);
    const contextUrl = auth.homeBaseUrl ?? MELCLOUD_HOME_CANDIDATE_URLS[0];
    const result = await fetchHomeJson<Record<string, unknown>>(contextUrl, headers, 10_000);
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
      const energy = await fetchHomeCombinedTelemetry(contextUrl, auth.deviceId, headers);
      if (typeof energy.liveOutdoorTemp === 'number') {
        auth.lastKnownOutdoorTemp = energy.liveOutdoorTemp;
      }
      auth.lastEnergyData = energy;
      enrichHomeSnapshotWithEnergy(snapshot, energy);
    } else if (auth.lastEnergyData) {
      enrichHomeSnapshotWithEnergy(snapshot, auth.lastEnergyData);
    }
    return snapshot;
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
        return parseClassicAtwToSnapshot(d);
      }
    }
  }
  throw new Error('Appareil MELCloud Classic introuvable.');
}
