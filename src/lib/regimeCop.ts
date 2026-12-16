import type {
  DayZoneArchive,
  EcodanState,
  ZoneStatRegime,
  ZoneStatsSnapshot,
} from '../shared/types.ts';
import type { EntriesMap } from '../types/pac.ts';

export type TrackedCopRegime = 'heating_z1' | 'heating_z2' | 'heating_both' | 'dhw';

export interface RegimeEnergyBucket {
  elecKwh: number;
  thermalKwh: number;
  minutes: number;
}

export interface DailyRegimeRecord {
  dayYmd: string;
  outdoorAvg: number | null;
  isHeatingDay: boolean;
  regimes: Record<TrackedCopRegime, RegimeEnergyBucket>;
}

export interface RegimeCopCardSummary {
  regime: TrackedCopRegime;
  shortTitle: string;
  subtitle: string;
  dotCls: string;
  accentHex: string;
  todayCop: number | null;
  todayMinutes: number;
  todayElecKwh: number;
  winterCop: number | null;
  winterDays: number;
  winterElecKwh: number;
  summerCop: number | null;
  summerDays: number;
  summerLabel: string;
  summerSourceNote: string;
}

const STORAGE_PREFIX = 'pac_regime_cop_daily_v1:';
const TRACKED_REGIMES: TrackedCopRegime[] = [
  'heating_z1',
  'heating_z2',
  'heating_both',
  'dhw',
];

export function getRegimeCopStorageKey(state: EcodanState): string {
  if (state.connection.source === 'simulation') {
    return `${STORAGE_PREFIX}sim`;
  }
  const cleanId = (state.connection.deviceId || 'melcloud').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${STORAGE_PREFIX}${state.connection.source}:${cleanId}`;
}

export function getParisTodayYmd(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function getParisYesterdayYmd(): string {
  const today = getParisTodayYmd();
  const [y, m, d] = today.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

export function snapshotToDailyRegimeRecord(
  snap: ZoneStatsSnapshot | null | undefined,
  fallbackYmd?: string
): DailyRegimeRecord | null {
  if (!snap) return null;
  const dayYmd = snap.dayYmd || fallbackYmd;
  if (!dayYmd || !/^\d{4}-\d{2}-\d{2}$/.test(dayYmd)) return null;
  if (snap.observedMinutes < 30 && snap.totalElecKwh < 0.05) return null;

  const findRegime = (r: ZoneStatRegime): RegimeEnergyBucket => {
    const found = snap.regimes.find((item) => item.regime === r);
    return {
      elecKwh: found?.elecKwh ?? 0,
      thermalKwh: found?.thermalKwh ?? 0,
      minutes: found?.minutes ?? 0,
    };
  };

  const regimes: Record<TrackedCopRegime, RegimeEnergyBucket> = {
    heating_z1: findRegime('heating_z1'),
    heating_z2: findRegime('heating_z2'),
    heating_both: findRegime('heating_both'),
    dhw: findRegime('dhw'),
  };

  const heatingMin =
    regimes.heating_z1.minutes + regimes.heating_z2.minutes + regimes.heating_both.minutes;
  const heatingElec =
    regimes.heating_z1.elecKwh + regimes.heating_z2.elecKwh + regimes.heating_both.elecKwh;
  const isHeatingDay = heatingMin >= 15 || heatingElec >= 0.3;

  return {
    dayYmd,
    outdoorAvg: typeof snap.outdoorAvg === 'number' ? snap.outdoorAvg : null,
    isHeatingDay,
    regimes,
  };
}

export function loadRegimeCopHistory(storageKey: string): Record<string, DailyRegimeRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, DailyRegimeRecord>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, DailyRegimeRecord> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (
        /^\d{4}-\d{2}-\d{2}$/.test(k) &&
        v &&
        typeof v === 'object' &&
        v.regimes &&
        typeof v.isHeatingDay === 'boolean'
      ) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveRegimeCopHistory(
  storageKey: string,
  map: Record<string, DailyRegimeRecord>
): Record<string, DailyRegimeRecord> {
  const sortedKeys = Object.keys(map).sort().slice(-420);
  const trimmed: Record<string, DailyRegimeRecord> = {};
  for (const k of sortedKeys) {
    trimmed[k] = map[k];
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(trimmed));
    } catch {
      // ignore quota errors
    }
  }
  return trimmed;
}

export function mergeSnapshotsIntoRegimeHistory(
  existing: Record<string, DailyRegimeRecord>,
  archives: Array<{ snap: ZoneStatsSnapshot | null | undefined; fallbackYmd?: string }>
): Record<string, DailyRegimeRecord> {
  let changed = false;
  const next: Record<string, DailyRegimeRecord> = { ...existing };
  for (const { snap, fallbackYmd } of archives) {
    const rec = snapshotToDailyRegimeRecord(snap, fallbackYmd);
    if (!rec) continue;
    const prev = next[rec.dayYmd];
    const prevTotal = prev
      ? TRACKED_REGIMES.reduce((s, r) => s + prev.regimes[r].elecKwh, 0)
      : -1;
    const nextTotal = TRACKED_REGIMES.reduce((s, r) => s + rec.regimes[r].elecKwh, 0);
    // Always keep the freshest/richest record for the day
    if (
      !prev ||
      rec.dayYmd === getParisTodayYmd() ||
      Math.abs(nextTotal - prevTotal) > 0.02 ||
      nextTotal >= prevTotal
    ) {
      next[rec.dayYmd] = rec;
      changed = true;
    }
  }
  return changed ? next : existing;
}

export function archivesToRecordInputs(
  days: DayZoneArchive[]
): Array<{ snap: ZoneStatsSnapshot | null | undefined; fallbackYmd?: string }> {
  return days.map((d) => ({ snap: d.zoneStats, fallbackYmd: d.dayYmd }));
}

const REGIME_CARD_META: Record<
  TrackedCopRegime,
  { shortTitle: string; subtitle: string; dotCls: string; accentHex: string }
> = {
  heating_z1: {
    shortTitle: 'COP Z1',
    subtitle: 'Zone 1 · Maison',
    dotCls: 'bg-sky-600',
    accentHex: '#0284C7',
  },
  heating_z2: {
    shortTitle: 'COP Z2',
    subtitle: 'Zone 2 · Salon Suz',
    dotCls: 'bg-amber-500',
    accentHex: '#D97706',
  },
  heating_both: {
    shortTitle: 'COP Z1+2',
    subtitle: 'Zones simultanées',
    dotCls: 'bg-violet-600',
    accentHex: '#7C3AED',
  },
  dhw: {
    shortTitle: 'COP ECS',
    subtitle: 'Ballon 300 L',
    dotCls: 'bg-emerald-600',
    accentHex: '#059669',
  },
};

export function computeRegimeCopCards(params: {
  state: EcodanState;
  entries: EntriesMap;
  cachedDays: Record<string, DailyRegimeRecord>;
}): {
  cards: RegimeCopCardSummary[];
  winterDaysCount: number;
  summerDaysCount: number;
} {
  const { state, entries, cachedDays } = params;
  const todayYmd = getParisTodayYmd();
  const yesterdayYmd = getParisYesterdayYmd();

  // Merge live today + yesterday snapshots into a local working map
  const workingDays = mergeSnapshotsIntoRegimeHistory(cachedDays, [
    { snap: state.yesterdayZoneStats, fallbackYmd: yesterdayYmd },
    { snap: state.zoneStats, fallbackYmd: todayYmd },
  ]);

  const allRecords = Object.values(workingDays).sort((a, b) => a.dayYmd.localeCompare(b.dayYmd));
  const winterRecords = allRecords.filter((r) => r.isHeatingDay);
  const summerZoneRecords = allRecords.filter(
    (r) => !r.isHeatingDay && r.regimes.dhw.elecKwh >= 0.1
  );

  // Build deduplicated Summer (non-heating) ECS days:
  // 1) Non-heating days from zoneStats (MELCloud live / history)
  // 2) Non-heating days from MELCloud 12-month monthlyBlock (state.summerEcsDays)
  // 3) Non-heating ECS days from Suivi PAC entries (pre-heating Sept / warm days >= 16°C)
  const summerEcsByYmd = new Map<string, { elecKwh: number; thermalKwh: number; src: string }>();
  for (const r of summerZoneRecords) {
    summerEcsByYmd.set(r.dayYmd, {
      elecKwh: r.regimes.dhw.elecKwh,
      thermalKwh: r.regimes.dhw.thermalKwh,
      src: 'MELCloud zones',
    });
  }

  for (const s of state.summerEcsDays ?? []) {
    if (!summerEcsByYmd.has(s.ymd) && !workingDays[s.ymd]?.isHeatingDay) {
      summerEcsByYmd.set(s.ymd, {
        elecKwh: s.elecKwh,
        thermalKwh: s.thermalKwh,
        src: 'MELCloud 12m',
      });
    }
  }

  if (state.connection.source !== 'simulation') {
    for (const [ymd, e] of Object.entries(entries)) {
      if (summerEcsByYmd.has(ymd) || workingDays[ymd]?.isHeatingDay) continue;
      if (
        e.pac_conso === null ||
        e.pac_prod === null ||
        e.pac_conso < 0.2 ||
        e.pac_conso > 3.8 ||
        e.pac_prod < 0.5
      ) {
        continue;
      }
      const cop = e.pac_prod / e.pac_conso;
      if (cop < 1.2 || cop > 8.5) continue;
      const remark = (e.remarque ?? '').toLowerCase();
      if (remark.includes('mise en route')) continue;
      const monthNum = Number.parseInt(ymd.slice(5, 7), 10);
      const isSummerMonth = monthNum >= 6 && monthNum <= 9;
      const isWarmDay = e.temp !== null && e.temp >= 16.0;
      if (isSummerMonth || isWarmDay) {
        summerEcsByYmd.set(ymd, {
          elecKwh: e.pac_conso,
          thermalKwh: e.pac_prod,
          src: 'Journal Suivi PAC',
        });
      }
    }
  }

  let summerDhwElec = 0;
  let summerDhwThermal = 0;
  const summerSources = new Set<string>();
  for (const v of summerEcsByYmd.values()) {
    summerDhwElec += v.elecKwh;
    summerDhwThermal += v.thermalKwh;
    summerSources.add(v.src);
  }
  let summerDhwDays = summerEcsByYmd.size;

  // Fallback in simulation preview from summer monthlyHistory (Juin-Août)
  if (summerDhwDays === 0 && state.connection.source === 'simulation') {
    const summerMonths = state.monthlyHistory.filter((m) =>
      ['Juin', 'Juil', 'Août'].includes(m.label)
    );
    for (const m of summerMonths) {
      const e = m.elecPeakKwh + m.elecOffPeakKwh;
      if (e > 0.5 && m.thermalKwh > 0.5) {
        summerDhwElec += e;
        summerDhwThermal += m.thermalKwh;
        summerDhwDays += 30;
      }
    }
    if (summerDhwDays > 0) summerSources.add('Simulation été');
  }

  const cards: RegimeCopCardSummary[] = TRACKED_REGIMES.map((regime) => {
    const meta = REGIME_CARD_META[regime];
    const todayStat = state.zoneStats?.regimes.find((r) => r.regime === regime);
    const todayElecKwh = todayStat?.elecKwh ?? 0;
    const todayMinutes = todayStat?.minutes ?? 0;
    const todayCop =
      todayStat && todayStat.elecKwh > 0.02 && todayStat.avgCop > 0
        ? todayStat.avgCop
        : null;

    let winterElec = 0;
    let winterTherm = 0;
    let winterRegimeDays = 0;
    for (const rec of winterRecords) {
      const b = rec.regimes[regime];
      if (b.elecKwh > 0.02 || b.minutes >= 5) {
        winterElec += b.elecKwh;
        winterTherm += b.thermalKwh;
        winterRegimeDays += 1;
      }
    }
    const winterCop = winterElec > 0.05 ? winterTherm / winterElec : null;

    if (regime === 'dhw') {
      const summerCop = summerDhwElec > 0.05 ? summerDhwThermal / summerDhwElec : null;
      return {
        regime,
        ...meta,
        todayCop,
        todayMinutes,
        todayElecKwh,
        winterCop,
        winterDays: winterRegimeDays,
        winterElecKwh: winterElec,
        summerCop,
        summerDays: summerDhwDays,
        summerLabel: summerCop !== null ? summerCop.toFixed(2) : '—',
        summerSourceNote:
          summerDhwDays > 0
            ? `Moyenne hors chauffage (${summerDhwDays} j · ${Array.from(summerSources).join(' + ')})`
            : 'Aucune journée été (sans chauffage) enregistrée',
      };
    }

    return {
      regime,
      ...meta,
      todayCop,
      todayMinutes,
      todayElecKwh,
      winterCop,
      winterDays: winterRegimeDays,
      winterElecKwh: winterElec,
      summerCop: null,
      summerDays: 0,
      summerLabel: 'Hors chauf.',
      summerSourceNote: 'Régime de chauffage arrêté en été (sans chauffage)',
    };
  });

  return {
    cards,
    winterDaysCount: winterRecords.length,
    summerDaysCount: summerDhwDays,
  };
}
