export type EnedisGatewayProvider = 'conso_api' | 'myelectricaldata';

export interface EnedisDailyPoint {
  date: string; // YYYY-MM-DD
  kwh: number; // kWh rounded to 2 decimals
}

export interface EnedisDailyFetchResult {
  provider: EnedisGatewayProvider;
  prm: string;
  startDate: string;
  endDate: string;
  points: EnedisDailyPoint[];
  unitDetected: 'Wh' | 'kWh';
}

const PRM_REGEX = /^\d{14}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addDaysIsoUtc(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map((v) => Number.parseInt(v, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function parisTodayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function toNumeric(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const n = Number.parseFloat(raw.replace(',', '.').trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function extractDateYmd(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

export function parseEnedisDailyPayload(raw: unknown): {
  points: EnedisDailyPoint[];
  unitDetected: 'Wh' | 'kWh';
} {
  if (!raw || typeof raw !== 'object') {
    return { points: [], unitDetected: 'Wh' };
  }

  const root = raw as Record<string, unknown>;
  const byDate = new Map<string, number>();
  let unitDetected: 'Wh' | 'kWh' = 'Wh';

  // Format 1: Enedis Mesure Synchrone V2 -> grandeur[].points[]
  if (Array.isArray(root.grandeur)) {
    const list = root.grandeur as Array<Record<string, unknown>>;
    const preferred =
      list.find((g) => {
        const gm = String(g.grandeurMetier ?? '').toUpperCase();
        const gp = String(g.grandeurPhysique ?? '').toUpperCase();
        return gm.includes('CONS') && (gp === 'EA' || gp === '' || gp.includes('E'));
      }) ?? list[0];

    if (preferred && Array.isArray(preferred.points)) {
      const unitStr = String(preferred.unite ?? preferred.unit ?? 'Wh').toLowerCase();
      const isKwh = unitStr === 'kwh';
      unitDetected = isKwh ? 'kWh' : 'Wh';
      for (const pt of preferred.points as Array<Record<string, unknown>>) {
        const d = extractDateYmd(pt.d ?? pt.date ?? pt.horodate);
        const v = toNumeric(pt.v ?? pt.value ?? pt.valeur);
        if (d && v !== null && v >= 0) {
          byDate.set(d, round2(isKwh ? v : v / 1000));
        }
      }
    }
  }

  // Format 2: Enedis DataConnect / MyElectricalData -> meter_reading.interval_reading[] or interval_reading[]
  if (byDate.size === 0) {
    const meterReading =
      root.meter_reading && typeof root.meter_reading === 'object'
        ? (root.meter_reading as Record<string, unknown>)
        : root;
    const interval = Array.isArray(meterReading.interval_reading)
      ? (meterReading.interval_reading as Array<Record<string, unknown>>)
      : Array.isArray(root.interval_reading)
      ? (root.interval_reading as Array<Record<string, unknown>>)
      : null;

    if (interval) {
      const readingType =
        meterReading.reading_type && typeof meterReading.reading_type === 'object'
          ? (meterReading.reading_type as Record<string, unknown>)
          : null;
      const unitStr = String(readingType?.unit ?? meterReading.unit ?? 'Wh').toLowerCase();
      const isKwh = unitStr === 'kwh';
      unitDetected = isKwh ? 'kWh' : 'Wh';
      for (const pt of interval) {
        const d = extractDateYmd(pt.date ?? pt.d ?? pt.horodate);
        const v = toNumeric(pt.value ?? pt.v ?? pt.valeur);
        if (d && v !== null && v >= 0) {
          byDate.set(d, round2(isKwh ? v : v / 1000));
        }
      }
    }
  }

  // Format 3: Generic array fallback (`points` / `data`)
  if (byDate.size === 0) {
    const arr = Array.isArray(root.points)
      ? (root.points as Array<Record<string, unknown>>)
      : Array.isArray(root.data)
      ? (root.data as Array<Record<string, unknown>>)
      : [];
    for (const pt of arr) {
      const d = extractDateYmd(pt.date ?? pt.d);
      const kwhRaw = toNumeric(pt.kwh);
      const valRaw = toNumeric(pt.v ?? pt.value ?? pt.valeur);
      if (d && kwhRaw !== null && kwhRaw >= 0) {
        unitDetected = 'kWh';
        byDate.set(d, round2(kwhRaw));
      } else if (d && valRaw !== null && valRaw >= 0) {
        byDate.set(d, round2(valRaw / 1000));
      }
    }
  }

  const points = Array.from(byDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, kwh]) => ({ date, kwh }));

  return { points, unitDetected };
}

export async function fetchEnedisDailyConsumption(params: {
  provider: EnedisGatewayProvider;
  prm: string;
  token: string;
  startDate: string;
  endDate: string;
}): Promise<EnedisDailyFetchResult> {
  const cleanPrm = params.prm.replace(/\s+/g, '');
  const cleanToken = params.token.trim();

  if (!PRM_REGEX.test(cleanPrm)) {
    throw new Error('Le numéro PRM (PDL) Enedis doit contenir exactement 14 chiffres.');
  }
  if (!cleanToken || cleanToken.length > 512) {
    throw new Error('Le jeton d’accès Enedis est requis.');
  }
  if (!ISO_DATE_REGEX.test(params.startDate) || !ISO_DATE_REGEX.test(params.endDate)) {
    throw new Error('Dates de début/fin invalides (format YYYY-MM-DD attendu).');
  }
  if (params.startDate > params.endDate) {
    throw new Error('La date de début doit être antérieure à la date de fin.');
  }

  const todayIso = parisTodayIso();
  const clampedEnd = params.endDate >= todayIso ? addDaysIsoUtc(todayIso, -1) : params.endDate;
  const effectiveStart = params.startDate > clampedEnd ? clampedEnd : params.startDate;
  // Query end = +1 day up to Paris today so exclusive-end Enedis endpoints include clampedEnd
  const apiEnd = addDaysIsoUtc(clampedEnd, 1) <= todayIso ? addDaysIsoUtc(clampedEnd, 1) : todayIso;

  let url: string;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'User-Agent': 'PAC-Cockpit/1.1',
  };

  if (params.provider === 'conso_api') {
    const search = new URLSearchParams({
      pointId: cleanPrm,
      dateDebut: effectiveStart,
      dateFin: apiEnd,
    });
    url = `https://conso.boris.sh/api/consommation_quotidienne?${search.toString()}`;
    headers.Authorization = cleanToken.toLowerCase().startsWith('bearer ')
      ? cleanToken
      : `Bearer ${cleanToken}`;
  } else if (params.provider === 'myelectricaldata') {
    url = `https://www.myelectricaldata.fr/daily_consumption/${cleanPrm}/start/${effectiveStart}/end/${apiEnd}`;
    headers.Authorization = cleanToken;
  } else {
    throw new Error('Passerelle Enedis non prise en charge.');
  }

  const res = await fetch(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(15_000),
  });

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const apiErrMsg =
      parsed && typeof parsed === 'object'
        ? String(
            (parsed as Record<string, unknown>).error_description ??
              (parsed as Record<string, unknown>).message ??
              (parsed as Record<string, unknown>).error ??
              (parsed as Record<string, unknown>).detail ??
              ''
          ).trim()
        : '';

    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Jeton Enedis refusé (${res.status}). Vérifiez votre token et que le partage de données est activé pour le PRM ${cleanPrm}.`
      );
    }
    if (res.status === 404) {
      throw new Error(
        `Aucune donnée publiée par Enedis pour le PRM ${cleanPrm} sur cette période (${effectiveStart} → ${clampedEnd}).`
      );
    }
    if (res.status === 429) {
      throw new Error(
        'Quota de requêtes de la passerelle Enedis momentanément atteint. Patientez quelques minutes.'
      );
    }
    throw new Error(
      apiErrMsg
        ? `Erreur passerelle Enedis (${res.status}) : ${apiErrMsg}`
        : `Erreur passerelle Enedis (HTTP ${res.status}).`
    );
  }

  const { points, unitDetected } = parseEnedisDailyPayload(parsed);
  const filteredPoints = points.filter(
    (p) => p.date >= effectiveStart && p.date <= clampedEnd
  );

  return {
    provider: params.provider,
    prm: cleanPrm,
    startDate: effectiveStart,
    endDate: clampedEnd,
    points: filteredPoints,
    unitDetected,
  };
}
