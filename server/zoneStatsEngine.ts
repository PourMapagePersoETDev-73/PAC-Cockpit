import type {
  DayZoneArchive,
  EcodanState,
  EnergyHistoryPoint,
  HourlyZoneBreakdown,
  OperationMode,
  TariffConfig,
  ZoneAttributionSummary,
  ZoneRegimeStat,
  ZoneStatRegime,
  ZoneStatsSnapshot,
  ZoneTimelineSegment,
  ZoneTransitionEntry,
} from '../src/shared/types.ts';
import { computeCurrentPrice, dissociateZones } from './ecodanEngine.ts';

export interface InternalTimelinePoint {
  tsKey: string; // YYYY-MM-DDTHH:MM (Paris wall-clock or normalized key)
  ms: number;    // Comparable timestamp in ms
  label: string; // HH:MM
  hourKey: string; // YYYY-MM-DDTHH
  hourNum: number; // 0..23 Paris hour
  flow?: number;
  ret?: number;
  flowZ1?: number;
  retZ1?: number;
  flowZ2?: number;
  retZ2?: number;
  tank?: number;
  roomZ1?: number;
  roomZ2?: number;
  targetZ1?: number;
  targetZ2?: number;
  targetTank?: number;
}

export interface LiveZoneSample {
  ms: number;
  tsKey: string;
  label: string;
  hourKey: string;
  regime: ZoneStatRegime;
  elecW: number;
  thermalW: number;
  flowZ1?: number;
  flowZ2?: number;
  primaryFlow?: number;
  primaryReturn?: number;
  reason: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function formatParisHmFromKey(tsKey: string): string {
  const m = tsKey.match(/T(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : tsKey.slice(-5);
}

/**
 * Parse a MELCloud timestamp (Paris wall-clock naive or explicit TZ) into a Paris tsKey & comparable epoch ms.
 */
export function parseReportTimestamp(rawX: string): {
  tsKey: string;
  hourKey: string;
  hourNum: number;
  label: string;
  ms: number;
} | null {
  const hasExplicitTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawX);
  if (hasExplicitTz) {
    const dt = new Date(rawX);
    if (!Number.isFinite(dt.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Paris',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(dt);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
    const hh = String(Number(get('hour')) % 24).padStart(2, '0');
    const mm = get('minute').padStart(2, '0');
    const ymd = `${get('year')}-${get('month')}-${get('day')}`;
    return {
      tsKey: `${ymd}T${hh}:${mm}`,
      hourKey: `${ymd}T${hh}`,
      hourNum: Number(hh),
      label: `${hh}:${mm}`,
      ms: dt.getTime(),
    };
  }

  const m = rawX.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, y, mo, d, hh, mm] = m;
  const pseudoMs = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mm), 0);
  return {
    tsKey: `${y}-${mo}-${d}T${hh}:${mm}`,
    hourKey: `${y}-${mo}-${d}T${hh}`,
    hourNum: Number(hh) % 24,
    label: `${hh}:${mm}`,
    ms: pseudoMs,
  };
}

export function getParisEpochMs(date: Date = new Date()): {
  tsKey: string;
  hourKey: string;
  hourNum: number;
  label: string;
  ms: number;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  const y = Number(get('year'));
  const mo = Number(get('month'));
  const d = Number(get('day'));
  const hhNum = Number(get('hour')) % 24;
  const mmNum = Number(get('minute'));
  const hh = String(hhNum).padStart(2, '0');
  const mm = String(mmNum).padStart(2, '0');
  const ymd = `${get('year')}-${get('month')}-${get('day')}`;
  return {
    tsKey: `${ymd}T${hh}:${mm}`,
    hourKey: `${ymd}T${hh}`,
    hourNum: hhNum,
    label: `${hh}:${mm}`,
    ms: Date.UTC(y, mo - 1, d, hhNum, mmNum, 0),
  };
}

export function mergeInternalSeriesIntoCache(
  existing: InternalTimelinePoint[] | undefined,
  series: {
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
  },
  retentionHours = 72
): InternalTimelinePoint[] {
  const byKey = new Map<string, InternalTimelinePoint>();
  for (const pt of existing ?? []) {
    byKey.set(pt.tsKey, { ...pt });
  }

  const upsert = (
    pts: Array<{ x: string; y: number }> | undefined,
    field:
      | 'flow'
      | 'ret'
      | 'flowZ1'
      | 'retZ1'
      | 'flowZ2'
      | 'retZ2'
      | 'tank'
      | 'roomZ1'
      | 'roomZ2'
      | 'targetZ1'
      | 'targetZ2'
      | 'targetTank'
  ) => {
    if (!pts) return;
    for (const p of pts) {
      const parsed = parseReportTimestamp(p.x);
      if (!parsed) continue;
      const cur = byKey.get(parsed.tsKey) ?? {
        tsKey: parsed.tsKey,
        ms: parsed.ms,
        label: parsed.label,
        hourKey: parsed.hourKey,
        hourNum: parsed.hourNum,
      };
      cur[field] = round1(p.y);
      byKey.set(parsed.tsKey, cur);
    }
  };

  upsert(series.flow, 'flow');
  upsert(series.ret, 'ret');
  upsert(series.flowZ1, 'flowZ1');
  upsert(series.retZ1, 'retZ1');
  upsert(series.flowZ2, 'flowZ2');
  upsert(series.retZ2, 'retZ2');
  upsert(series.tank, 'tank');
  upsert(series.roomZ1, 'roomZ1');
  upsert(series.roomZ2, 'roomZ2');
  upsert(series.targetZ1, 'targetZ1');
  upsert(series.targetZ2, 'targetZ2');
  upsert(series.targetTank, 'targetTank');

  const all = Array.from(byKey.values()).sort((a, b) => a.tsKey.localeCompare(b.tsKey));
  if (all.length === 0) return [];
  const latestMs = all[all.length - 1].ms;
  const cutoffMs = latestMs - retentionHours * 3600_000;
  return all.filter((p) => p.ms >= cutoffMs);
}

export function operationModeToRegime(mode: OperationMode): ZoneStatRegime {
  if (mode === 'heating_z1') return 'heating_z1';
  if (mode === 'heating_z2') return 'heating_z2';
  if (mode === 'heating_both') return 'heating_both';
  if (mode === 'dhw') return 'dhw';
  if (mode === 'defrost') return 'defrost';
  return 'idle';
}

const REGIME_META: Record<ZoneStatRegime, { label: string; sublabel: string }> = {
  heating_z1: {
    label: 'Zone 1 seule · Maison',
    sublabel: '16 radiateurs (loi d’eau)',
  },
  heating_z2: {
    label: 'Zone 2 seule · Salon Suz',
    sublabel: '1 radiateur (thermostat)',
  },
  heating_both: {
    label: 'Zones 1 + 2 simultanées',
    sublabel: 'Maison + Salon Suz actives',
  },
  dhw: {
    label: 'Eau Chaude Sanitaire',
    sublabel: 'Charge ballon 300 L',
  },
  defrost: {
    label: 'Dégivrage unité ext.',
    sublabel: 'Inversion de cycle Zubadan',
  },
  idle: {
    label: 'Veille / Arrêt',
    sublabel: 'Compresseur à l’arrêt',
  },
};

interface BucketAccum {
  minutes: number;
  elecKwh: number;
  thermalKwh: number;
  costEur: number;
  peakKwh: number;
  offPeakKwh: number;
  flowSum: number;
  flowCount: number;
  maxFlow: number | null;
  deltaSum: number;
  deltaCount: number;
  outSum: number;
  outCount: number;
  cycles: number;
  cycleDurations: number[];
  minW: number | null;
  maxW: number | null;
}

function emptyBucket(): BucketAccum {
  return {
    minutes: 0,
    elecKwh: 0,
    thermalKwh: 0,
    costEur: 0,
    peakKwh: 0,
    offPeakKwh: 0,
    flowSum: 0,
    flowCount: 0,
    maxFlow: null,
    deltaSum: 0,
    deltaCount: 0,
    outSum: 0,
    outCount: 0,
    cycles: 0,
    cycleDurations: [],
    minW: null,
    maxW: null,
  };
}

function finalizeRegimeStats(params: {
  dayYmd?: string;
  buckets: Map<ZoneStatRegime, BucketAccum>;
  observedMinutes: number;
  zonesSharedStats: {
    z1SoloMin: number;
    z2SoloMin: number;
    bothMin: number;
    z1SoloElec: number;
    z1SoloTherm: number;
    z1SoloCost: number;
    z2SoloElec: number;
    z2SoloTherm: number;
    z2SoloCost: number;
    bothElec: number;
    bothTherm: number;
    bothCost: number;
    z1ShareRatioSum: number;
    z1ShareWeightSum: number;
  };
  zone1Name: string;
  zone2Name: string;
  windowLabel: string;
  source: ZoneStatsSnapshot['source'];
  outdoorAvg?: number | null;
  outdoorMin?: number | null;
  outdoorMax?: number | null;
  hourlyBreakdown?: HourlyZoneBreakdown[];
  timeline: ZoneTimelineSegment[];
  recentTransitions: ZoneTransitionEntry[];
}): ZoneStatsSnapshot {
  const { buckets, observedMinutes, zonesSharedStats } = params;

  const order: ZoneStatRegime[] = ['heating_z1', 'heating_z2', 'heating_both', 'dhw', 'defrost', 'idle'];
  const activeMinutes = order
    .filter((r) => r !== 'idle')
    .reduce((acc, r) => acc + (buckets.get(r)?.minutes ?? 0), 0);

  const regimes: ZoneRegimeStat[] = order
    .filter((r) => r !== 'defrost' || (buckets.get(r)?.minutes ?? 0) > 0)
    .map((r) => {
      const b = buckets.get(r) ?? emptyBucket();
      const hours = b.minutes / 60;
      const avgElecW = hours > 0 ? Math.round((b.elecKwh * 1000) / hours) : 0;
      const avgThermalW = hours > 0 ? Math.round((b.thermalKwh * 1000) / hours) : 0;
      const avgCop = b.elecKwh > 0.02 ? round2(b.thermalKwh / b.elecKwh) : 0;
      const totalCycleMin = b.cycleDurations.reduce((a, c) => a + c, 0);
      const avgCycleMin = b.cycleDurations.length > 0 ? Math.round(totalCycleMin / b.cycleDurations.length) : 0;
      const longestCycleMin = b.cycleDurations.length > 0 ? Math.round(Math.max(...b.cycleDurations)) : 0;
      const shortCyclesCount = b.cycleDurations.filter((d) => d < 15).length;

      return {
        regime: r,
        label: REGIME_META[r].label,
        sublabel: REGIME_META[r].sublabel,
        minutes: Math.round(b.minutes),
        pctActive:
          r === 'idle' || activeMinutes <= 0
            ? 0
            : round1((b.minutes / activeMinutes) * 100),
        pctTotal: observedMinutes > 0 ? round1((b.minutes / observedMinutes) * 100) : 0,
        elecKwh: round2(b.elecKwh),
        thermalKwh: round2(b.thermalKwh),
        costEur: round2(b.costEur),
        avgElecW,
        avgThermalW,
        minElecW: b.minW ?? 0,
        maxElecW: b.maxW ?? 0,
        avgCop,
        avgFlowTemp: b.flowCount > 0 ? round1(b.flowSum / b.flowCount) : null,
        maxFlowTemp: b.maxFlow !== null ? round1(b.maxFlow) : null,
        avgDeltaTK: b.deltaCount > 0 ? round1(b.deltaSum / b.deltaCount) : null,
        cycles: b.cycles,
        avgCycleMin,
        longestCycleMin,
        shortCyclesCount,
        peakKwh: round2(b.peakKwh),
        offPeakKwh: round2(b.offPeakKwh),
        avgOutdoorTemp: b.outCount > 0 ? round1(b.outSum / b.outCount) : null,
      };
    });

  const z1ShareOfBoth =
    zonesSharedStats.z1ShareWeightSum > 0
      ? zonesSharedStats.z1ShareRatioSum / zonesSharedStats.z1ShareWeightSum
      : 0.75;
  const z2ShareOfBoth = 1 - z1ShareOfBoth;

  const z1SharedElec = round2(zonesSharedStats.bothElec * z1ShareOfBoth);
  const z2SharedElec = round2(zonesSharedStats.bothElec * z2ShareOfBoth);
  const z1TotalElec = round2(zonesSharedStats.z1SoloElec + z1SharedElec);
  const z2TotalElec = round2(zonesSharedStats.z2SoloElec + z2SharedElec);

  const z1TotalTherm = round2(
    zonesSharedStats.z1SoloTherm + zonesSharedStats.bothTherm * z1ShareOfBoth
  );
  const z2TotalTherm = round2(
    zonesSharedStats.z2SoloTherm + zonesSharedStats.bothTherm * z2ShareOfBoth
  );
  const z1TotalCost = round2(
    zonesSharedStats.z1SoloCost + zonesSharedStats.bothCost * z1ShareOfBoth
  );
  const z2TotalCost = round2(
    zonesSharedStats.z2SoloCost + zonesSharedStats.bothCost * z2ShareOfBoth
  );

  const z1TotalMin = Math.round(zonesSharedStats.z1SoloMin + zonesSharedStats.bothMin);
  const z2TotalMin = Math.round(zonesSharedStats.z2SoloMin + zonesSharedStats.bothMin);
  const totalZoneElec = z1TotalElec + z2TotalElec;

  const zones: [ZoneAttributionSummary, ZoneAttributionSummary] = [
    {
      zoneId: 1,
      name: params.zone1Name,
      soloMinutes: Math.round(zonesSharedStats.z1SoloMin),
      sharedMinutes: Math.round(zonesSharedStats.bothMin),
      totalActiveMinutes: z1TotalMin,
      soloElecKwh: round2(zonesSharedStats.z1SoloElec),
      sharedElecKwh: z1SharedElec,
      totalElecKwh: z1TotalElec,
      totalThermalKwh: z1TotalTherm,
      totalCostEur: z1TotalCost,
      avgActiveWatts: z1TotalMin > 0 ? Math.round((z1TotalElec * 1000) / (z1TotalMin / 60)) : 0,
      sharePct: totalZoneElec > 0.01 ? round1((z1TotalElec / totalZoneElec) * 100) : 0,
    },
    {
      zoneId: 2,
      name: params.zone2Name,
      soloMinutes: Math.round(zonesSharedStats.z2SoloMin),
      sharedMinutes: Math.round(zonesSharedStats.bothMin),
      totalActiveMinutes: z2TotalMin,
      soloElecKwh: round2(zonesSharedStats.z2SoloElec),
      sharedElecKwh: z2SharedElec,
      totalElecKwh: z2TotalElec,
      totalThermalKwh: z2TotalTherm,
      totalCostEur: z2TotalCost,
      avgActiveWatts: z2TotalMin > 0 ? Math.round((z2TotalElec * 1000) / (z2TotalMin / 60)) : 0,
      sharePct: totalZoneElec > 0.01 ? round1((z2TotalElec / totalZoneElec) * 100) : 0,
    },
  ];

  const totalElecKwh = round2(regimes.reduce((a, r) => a + r.elecKwh, 0));
  const totalThermalKwh = round2(regimes.reduce((a, r) => a + r.thermalKwh, 0));
  const totalCostEur = round2(regimes.reduce((a, r) => a + r.costEur, 0));

  return {
    dayYmd: params.dayYmd,
    windowLabel: params.windowLabel,
    observedMinutes: Math.round(observedMinutes),
    activeMinutes: Math.round(activeMinutes),
    totalElecKwh,
    totalThermalKwh,
    totalCostEur,
    outdoorAvg: params.outdoorAvg ?? null,
    outdoorMin: params.outdoorMin ?? null,
    outdoorMax: params.outdoorMax ?? null,
    source: params.source,
    regimes,
    zones,
    hourlyBreakdown: params.hourlyBreakdown,
    timeline: params.timeline,
    recentTransitions: params.recentTransitions.slice(-25).reverse(),
  };
}

/**
 * Detect continuous DHW tank-charging episodes across quantized (0.5°C / 1°C step) tank curves.
 * Tank sensors jump in steps every ~5–10 minutes during a 40–60 minute ECS charge; looking at a
 * ±12-minute progression window + bridging plateaus up to 14 min captures the full cycle.
 */
function detectDhwEpisodeMask(points: InternalTimelinePoint[], targetTank: number): boolean[] {
  const n = points.length;
  const seed = new Array<boolean>(n).fill(false);

  for (let i = 0; i < n; i++) {
    const pt = points[i];
    if (pt.tank === undefined || pt.tank >= targetTank + 2.5) continue;

    const primaryFlow =
      pt.flow ??
      (pt.flowZ1 !== undefined || pt.flowZ2 !== undefined
        ? Math.max(pt.flowZ1 ?? 0, pt.flowZ2 ?? 0)
        : undefined);
    // Allow cool drawn-down tanks (e.g. 32.8°C tank with 37°C+ primary flow at charge start)
    if (primaryFlow !== undefined && primaryFlow < Math.max(34, pt.tank - 6.0)) {
      continue;
    }

    let minBehind = pt.tank;
    let earliestTank = pt.tank;
    for (let j = i - 1; j >= 0; j--) {
      const ageMin = (pt.ms - points[j].ms) / 60_000;
      if ((ageMin > 35 && j < i - 1) || ageMin > 50) break;
      const t = points[j].tank;
      if (t !== undefined) {
        if (t < minBehind) minBehind = t;
        earliestTank = t;
      }
    }

    let maxAhead = pt.tank;
    let latestTank = pt.tank;
    for (let j = i + 1; j < n; j++) {
      const aheadMin = (points[j].ms - pt.ms) / 60_000;
      if ((aheadMin > 35 && j > i + 1) || aheadMin > 50) break;
      const t = points[j].tank;
      if (t !== undefined) {
        if (t > maxAhead) maxAhead = t;
        latestTank = t;
      }
    }

    const windowSpan = maxAhead - minBehind;
    const netSlope = latestTank - earliestTank;
    const hasHydraulics = primaryFlow !== undefined;
    // Active DHW charge rises >= 0.6°C across the window (or >= 1.5°C if flow probe absent)
    if (
      (hasHydraulics && windowSpan >= 0.6 && netSlope >= 0.45) ||
      (!hasHydraulics && windowSpan >= 1.5 && netSlope >= 1.0)
    ) {
      seed[i] = true;
    }
  }

  // Bridge flat quantization plateaus or brief pauses (<= 35 min) between consecutive seed points
  const mask = [...seed];
  let lastSeedIdx = -1;
  for (let i = 0; i < n; i++) {
    if (!seed[i]) continue;
    if (lastSeedIdx >= 0) {
      const gapMin = (points[i].ms - points[lastSeedIdx].ms) / 60_000;
      const startTank = points[lastSeedIdx].tank ?? 0;
      const endTank = points[i].tank ?? 0;
      if (gapMin <= 35 && endTank >= startTank - 0.5) {
        for (let k = lastSeedIdx + 1; k < i; k++) {
          const pf =
            points[k].flow ??
            (points[k].flowZ1 !== undefined || points[k].flowZ2 !== undefined
              ? Math.max(points[k].flowZ1 ?? 0, points[k].flowZ2 ?? 0)
              : undefined);
          if (pf === undefined || pf >= 34) {
            mask[k] = true;
          }
        }
      }
    }
    lastSeedIdx = i;
  }

  return mask;
}

/**
 * Smooth 1–3 minute sensor quantization flips between heating regimes (Z1 / Z2 / Z1+Z2)
 * without suppressing DHW, defrost, or idle blocks.
 */
function smoothShortHeatingGlitches(
  items: Array<{ regime: ZoneStatRegime; dtMin: number; reason: string }>
): void {
  const isHeat = (r: ZoneStatRegime) =>
    r === 'heating_z1' || r === 'heating_z2' || r === 'heating_both';

  // Pass 1: short single-interval island (A -> B(<=3m) -> A)
  for (let i = 1; i < items.length - 1; i++) {
    if (
      items[i].dtMin <= 3 &&
      isHeat(items[i].regime) &&
      isHeat(items[i - 1].regime) &&
      items[i - 1].regime === items[i + 1].regime &&
      items[i].regime !== items[i - 1].regime
    ) {
      items[i].regime = items[i - 1].regime;
      items[i].reason = items[i - 1].reason;
    }
  }

  // Pass 2: 2-sample island (A -> B(<=3m) -> A)
  for (let i = 1; i < items.length - 2; i++) {
    if (
      items[i].dtMin + items[i + 1].dtMin <= 3 &&
      isHeat(items[i].regime) &&
      items[i].regime === items[i + 1].regime &&
      isHeat(items[i - 1].regime) &&
      items[i - 1].regime === items[i + 2].regime &&
      items[i].regime !== items[i - 1].regime
    ) {
      items[i].regime = items[i - 1].regime;
      items[i].reason = items[i - 1].reason;
      items[i + 1].regime = items[i - 1].regime;
      items[i + 1].reason = items[i - 1].reason;
    }
  }
}

/**
 * Smooth 1–3 minute false-idle dips (sensor quantization / valve changeover) flanked on both sides
 * by active heating/DHW during an active hour with real consumption.
 */
function smoothTinyIdleGlitches(
  items: Array<{
    regime: ZoneStatRegime;
    dtMin: number;
    reason: string;
    hourKey: string;
    primaryFlow: number | null;
  }>,
  hourlyByHourKey: Map<string, { elec: number; thermal: number; cop: number; outdoor: number | null }>
): void {
  const isActive = (r: ZoneStatRegime) =>
    r === 'heating_z1' || r === 'heating_z2' || r === 'heating_both' || r === 'dhw';

  for (let i = 1; i < items.length - 1; i++) {
    if (items[i].regime !== 'idle' || items[i].dtMin > 3) continue;
    const prev = items[i - 1];
    const next = items[i + 1];
    if (!isActive(prev.regime) || !isActive(next.regime)) continue;
    const hourElec = hourlyByHourKey.get(items[i].hourKey)?.elec ?? 0;
    if (hourElec < 0.15) continue;
    const flow = items[i].primaryFlow;
    if (flow !== null && flow < 25.0) continue;
    items[i].regime = prev.regime;
    items[i].reason = prev.reason;
  }
}

interface ClassifiedInterval {
  tsKey: string;
  label: string;
  ms: number;
  hourKey: string;
  hourNum: number;
  dtMin: number;
  regime: ZoneStatRegime;
  reason: string;
  elecWeight: number;
  thermWeight: number;
  primaryFlow: number | null;
  primaryReturn: number | null;
  flowZ1: number | null;
  flowZ2: number | null;
  deltaTK: number | null;
  z1ShareHint: number;
  liveElecW?: number;
  liveThermalW?: number;
}

function regimeElecLoadMultiplier(r: ZoneStatRegime): number {
  if (r === 'heating_z2') return 0.72;
  if (r === 'heating_z1') return 0.96;
  if (r === 'heating_both') return 1.24;
  if (r === 'dhw') return 1.32;
  if (r === 'defrost') return 0.9;
  return 0;
}

function regimeThermLoadMultiplier(r: ZoneStatRegime): number {
  if (r === 'heating_z2') return 0.7;
  if (r === 'heating_z1') return 0.98;
  if (r === 'heating_both') return 1.26;
  if (r === 'dhw') return 1.15;
  if (r === 'defrost') return 0.6;
  return 0;
}

export function buildMelcloudZoneStats(params: {
  points: InternalTimelinePoint[];
  liveSamples?: LiveZoneSample[];
  hourlyHistory: EnergyHistoryPoint[];
  tariff: TariffConfig;
  zone1Name: string;
  zone2Name: string;
  targetZ1: number;
  targetZ2: number;
  roomZ1Fallback: number;
  roomZ2Fallback: number;
  controlModeZ1: string;
  controlModeZ2: string;
  hasZone2: boolean;
  targetTank: number;
  fallbackCop: number;
  dayYmd?: string;
  dayLabel?: string;
  officialOutdoorAvg?: number | null;
}): ZoneStatsSnapshot | null {
  const { hourlyHistory, tariff, dayYmd, dayLabel } = params;
  const points = dayYmd
    ? params.points.filter((p) => p.tsKey.startsWith(dayYmd))
    : params.points;
  const liveSamples = (params.liveSamples ?? []).filter(
    (s) => !dayYmd || s.tsKey.startsWith(dayYmd)
  );

  // Build lookup of hourly kWh, COP, and outdoor temp by Paris hour key (YYYY-MM-DDTHH)
  const hourlyByHourKey = new Map<
    string,
    { elec: number; thermal: number; cop: number; outdoor: number | null }
  >();
  for (const h of hourlyHistory) {
    const dt = new Date(h.dateIso);
    if (!Number.isFinite(dt.getTime())) continue;
    const parts = getParisEpochMs(dt);
    hourlyByHourKey.set(parts.hourKey, {
      elec: h.elecPeakKwh + h.elecOffPeakKwh,
      thermal: h.thermalKwh,
      cop: h.avgCop > 0 ? h.avgCop : params.fallbackCop || 3.3,
      outdoor: h.avgOutdoorTemp,
    });
  }

  const outTemps = hourlyHistory
    .map((h) => h.avgOutdoorTemp)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const computedHourlyAvg =
    outTemps.length > 0 ? round1(outTemps.reduce((a, b) => a + b, 0) / outTemps.length) : null;
  const outdoorAvg =
    typeof params.officialOutdoorAvg === 'number' && Number.isFinite(params.officialOutdoorAvg)
      ? round1(params.officialOutdoorAvg)
      : computedHourlyAvg;
  const outdoorMin = outTemps.length > 0 ? round1(Math.min(...outTemps)) : null;
  const outdoorMax = outTemps.length > 0 ? round1(Math.max(...outTemps)) : null;

  const hasHourlyEnergy = hourlyHistory.some((h) => h.elecPeakKwh + h.elecOffPeakKwh > 0.01);
  if (points.length < 2 && liveSamples.length === 0 && !hasHourlyEnergy) {
    return null;
  }

  const classified: ClassifiedInterval[] = [];

  if (points.length >= 2) {
    const dhwMask = detectDhwEpisodeMask(points, params.targetTank);
    let activeTargetZ1 =
      points.find((p) => typeof p.targetZ1 === 'number')?.targetZ1 ?? params.targetZ1;
    let activeTargetZ2 =
      points.find((p) => typeof p.targetZ2 === 'number')?.targetZ2 ?? params.targetZ2;

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (typeof pt.targetZ1 === 'number') activeTargetZ1 = pt.targetZ1;
      if (typeof pt.targetZ2 === 'number') activeTargetZ2 = pt.targetZ2;
      const prevPt = i > 0 ? points[i - 1] : undefined;
      let dtMin = prevPt ? Math.round((pt.ms - prevPt.ms) / 60_000) : 1;
      if (!Number.isFinite(dtMin) || dtMin <= 0) dtMin = 1;
      if (dtMin > 30) dtMin = 5;

      let lookback = prevPt;
      for (let j = i - 1; j >= 0; j--) {
        const ageMin = (pt.ms - points[j].ms) / 60_000;
        if (ageMin >= 4 && ageMin <= 40) {
          lookback = points[j];
          break;
        }
        if (ageMin > 40) break;
      }

      const primaryFlow =
        pt.flow ??
        (pt.flowZ1 !== undefined || pt.flowZ2 !== undefined
          ? Math.max(pt.flowZ1 ?? 0, pt.flowZ2 ?? 0)
          : undefined);
      const primaryReturn =
        pt.ret ??
        (pt.retZ1 !== undefined || pt.retZ2 !== undefined
          ? Math.min(
              ...[pt.retZ1, pt.retZ2].filter((v): v is number => typeof v === 'number')
            )
          : undefined);
      const deltaT =
        primaryFlow !== undefined && primaryReturn !== undefined
          ? round1(Math.max(0, primaryFlow - primaryReturn))
          : undefined;
      const flowTrend =
        primaryFlow !== undefined && lookback?.flow !== undefined
          ? round1(primaryFlow - lookback.flow)
          : undefined;

      const matchedLive = liveSamples.find((s) => Math.abs(s.ms - pt.ms) <= 120_000);

      let regime: ZoneStatRegime = 'idle';
      let reason = 'Veille';

      if (matchedLive) {
        regime = matchedLive.regime;
        reason = matchedLive.reason;
      } else {
        const hourEnergy = hourlyByHourKey.get(pt.hourKey);
        const lowHourEnergy = hourEnergy !== undefined && hourEnergy.elec < 0.05;
        const missingFlowWithHourElec =
          primaryFlow === undefined && hourEnergy !== undefined && hourEnergy.elec >= 0.08;

        const z1Delta =
          pt.flowZ1 !== undefined && pt.retZ1 !== undefined ? pt.flowZ1 - pt.retZ1 : undefined;
        const z2Delta =
          pt.flowZ2 !== undefined && pt.retZ2 !== undefined ? pt.flowZ2 - pt.retZ2 : undefined;

        const looksIdle =
          lowHourEnergy ||
          (primaryFlow === undefined && !missingFlowWithHourElec) ||
          (primaryFlow !== undefined && primaryFlow < 25.5) ||
          (primaryFlow !== undefined &&
            (deltaT === undefined || deltaT <= 0.3) &&
            (z1Delta === undefined || z1Delta <= 0.3) &&
            (z2Delta === undefined || z2Delta <= 0.3) &&
            (flowTrend === undefined || flowTrend <= 0) &&
            primaryFlow < 32);

        if (
          dhwMask[i] &&
          !(hourEnergy !== undefined && hourEnergy.elec < 0.015 && primaryFlow !== undefined && primaryFlow < 35)
        ) {
          regime = 'dhw';
          reason = `Charge ballon ECS (${pt.tank?.toFixed(1) ?? '—'} °C)`;
        } else if (looksIdle) {
          regime = 'idle';
          reason = 'Compresseur à l’arrêt';
        } else {
          const dissoc = dissociateZones({
            operationMode: params.hasZone2 ? 'heating_both' : 'heating_z1',
            roomZ1: pt.roomZ1 ?? params.roomZ1Fallback,
            targetZ1: activeTargetZ1,
            roomZ2: pt.roomZ2 ?? params.roomZ2Fallback,
            targetZ2: activeTargetZ2,
            hasZone2: params.hasZone2,
            controlModeZ1: params.controlModeZ1,
            controlModeZ2: params.controlModeZ2,
            explicitFlowZ1: pt.flowZ1,
            prevFlowZ1: lookback?.flowZ1,
            explicitReturnZ1: pt.retZ1,
            prevReturnZ1: lookback?.retZ1,
            explicitFlowZ2: pt.flowZ2,
            prevFlowZ2: lookback?.flowZ2,
            explicitReturnZ2: pt.retZ2,
            prevReturnZ2: lookback?.retZ2,
            flowTemp: primaryFlow,
            returnTemp: primaryReturn,
            flowTempIsReal: true,
            circulatorRunning: true,
          });
          regime = operationModeToRegime(dissoc.refinedOperationMode);
          reason =
            regime === 'heating_z1'
              ? dissoc.z1Reason
              : regime === 'heating_z2'
              ? dissoc.z2Reason
              : regime === 'heating_both'
              ? `${dissoc.z1Reason} · ${dissoc.z2Reason}`
              : dissoc.z1Reason;
        }
      }

      const d1 =
        pt.flowZ1 !== undefined && pt.retZ1 !== undefined ? Math.max(0.5, pt.flowZ1 - pt.retZ1) : 2.0;
      const d2 =
        pt.flowZ2 !== undefined && pt.retZ2 !== undefined ? Math.max(0.5, pt.flowZ2 - pt.retZ2) : 2.0;
      const weighted1 = d1 * 3.0;
      const z1ShareHint = clamp(weighted1 / (weighted1 + d2), 0.55, 0.88);

      classified.push({
        tsKey: pt.tsKey,
        label: pt.label,
        ms: pt.ms,
        hourKey: pt.hourKey,
        hourNum: pt.hourNum,
        dtMin,
        regime,
        reason,
        elecWeight: 0,
        thermWeight: 0,
        primaryFlow: primaryFlow ?? null,
        primaryReturn: primaryReturn ?? null,
        flowZ1: pt.flowZ1 ?? null,
        flowZ2: pt.flowZ2 ?? null,
        deltaTK: deltaT ?? null,
        z1ShareHint,
        liveElecW: matchedLive?.elecW,
        liveThermalW: matchedLive?.thermalW,
      });
    }

    // Remove 1-2 minute heating bounce & brief sensor-idle glitches
    smoothShortHeatingGlitches(classified);
    smoothTinyIdleGlitches(classified, hourlyByHourKey);
  } else if (liveSamples.length > 0) {
    for (let i = 0; i < liveSamples.length; i++) {
      const s = liveSamples[i];
      const prev = i > 0 ? liveSamples[i - 1] : undefined;
      const dtMin = prev ? Math.max(0.5, Math.min(5, (s.ms - prev.ms) / 60_000)) : 0.5;
      const hourNum = Number(s.hourKey.slice(-2)) % 24;
      const dt =
        s.primaryFlow !== undefined && s.primaryReturn !== undefined
          ? round1(Math.max(0, s.primaryFlow - s.primaryReturn))
          : null;
      classified.push({
        tsKey: s.tsKey,
        label: s.label,
        ms: s.ms,
        hourKey: s.hourKey,
        hourNum,
        dtMin,
        regime: s.regime,
        reason: s.reason,
        elecWeight: 0,
        thermWeight: 0,
        primaryFlow: s.primaryFlow ?? null,
        primaryReturn: s.primaryReturn ?? null,
        flowZ1: s.flowZ1 ?? null,
        flowZ2: s.flowZ2 ?? null,
        deltaTK: dt,
        z1ShareHint: 0.75,
        liveElecW: s.elecW,
        liveThermalW: s.thermalW,
      });
    }
  } else {
    // Older historical day without sub-hour internal telemetry: synthesize from hourly combined-energy
    for (const h of hourlyHistory) {
      const dt = new Date(h.dateIso);
      if (!Number.isFinite(dt.getTime())) continue;
      const parts = getParisEpochMs(dt);
      const elec = h.elecPeakKwh + h.elecOffPeakKwh;
      const isIdle = elec <= 0.08;
      const reg: ZoneStatRegime = isIdle
        ? 'idle'
        : params.hasZone2
        ? 'heating_both'
        : 'heating_z1';
      classified.push({
        tsKey: parts.tsKey,
        label: h.label,
        ms: parts.ms,
        hourKey: parts.hourKey,
        hourNum: parts.hourNum,
        dtMin: 60,
        regime: reg,
        reason: isIdle ? 'Veille horaire' : 'Bilan horaire MELCloud (sans détail minute)',
        elecWeight: 0,
        thermWeight: 0,
        primaryFlow: null,
        primaryReturn: null,
        flowZ1: null,
        flowZ2: null,
        deltaTK: null,
        z1ShareHint: 0.75,
      });
    }
  }

  // Ensure every hour present in MELCloud combined-energy (hourlyHistory) is preserved
  // even if internal minute-by-minute slices had gaps (e.g. missing 16h..23h slice)
  const rawHourStats = new Map<string, { observedMin: number; activeMin: number }>();
  for (const c of classified) {
    const hs = rawHourStats.get(c.hourKey) ?? { observedMin: 0, activeMin: 0 };
    hs.observedMin += c.dtMin;
    if (c.regime !== 'idle') hs.activeMin += c.dtMin;
    rawHourStats.set(c.hourKey, hs);
  }

  for (const h of hourlyHistory) {
    const dt = new Date(h.dateIso);
    if (!Number.isFinite(dt.getTime())) continue;
    const parts = getParisEpochMs(dt);
    if (dayYmd && !parts.hourKey.startsWith(dayYmd)) continue;

    const elec = h.elecPeakKwh + h.elecOffPeakKwh;
    const existing = rawHourStats.get(parts.hourKey);
    const missingWholeHour = !existing || (existing.observedMin < 20 && existing.activeMin === 0);
    const activeElecWithAllIdle =
      existing !== undefined && existing.activeMin === 0 && elec >= 0.08;

    if (!missingWholeHour && !activeElecWithAllIdle) continue;
    if (elec <= 0.05 && existing) continue;
    if (!existing && elec <= 0.01 && h.thermalKwh <= 0.01) continue;

    // Infer whether this missing hour likely included an ECS charge across surrounding tank readings
    let fallbackRegime: ZoneStatRegime =
      elec <= 0.05 ? 'idle' : params.hasZone2 ? 'heating_both' : 'heating_z1';
    let fallbackReason =
      elec <= 0.05
        ? 'Veille horaire'
        : 'Bilan horaire MELCloud (sondes partielles sur ce créneau)';

    if (elec >= 0.35 && points.length >= 2) {
      const beforePt = [...points].reverse().find((p) => p.ms <= parts.ms && p.tank !== undefined);
      const afterPt = points.find((p) => p.ms >= parts.ms + 3600_000 && p.tank !== undefined);
      if (
        beforePt?.tank !== undefined &&
        afterPt?.tank !== undefined &&
        afterPt.tank - beforePt.tank >= 3.0 &&
        afterPt.ms - beforePt.ms <= 5 * 3600_000
      ) {
        fallbackRegime = 'dhw';
        fallbackReason = `Charge ECS déduite (+${(afterPt.tank - beforePt.tank).toFixed(1)} °C ballon)`;
      }
    }

    const fillMin = existing ? Math.max(15, 60 - existing.observedMin) : 60;
    classified.push({
      tsKey: `${parts.hourKey}:00`,
      label: h.label,
      ms: parts.ms,
      hourKey: parts.hourKey,
      hourNum: parts.hourNum,
      dtMin: fillMin,
      regime: fallbackRegime,
      reason: fallbackReason,
      elecWeight: 0,
      thermWeight: 0,
      primaryFlow: null,
      primaryReturn: null,
      flowZ1: null,
      flowZ2: null,
      deltaTK: null,
      z1ShareHint: 0.75,
    });
  }

  classified.sort((a, b) => a.ms - b.ms || a.tsKey.localeCompare(b.tsKey));

  // Assign smooth physical weights after regime smoothing & hour backfill
  for (const c of classified) {
    if (c.regime === 'idle') {
      c.elecWeight = 0;
      c.thermWeight = 0;
    } else {
      const clampedDelta = clamp(c.deltaTK ?? 3.5, 1.5, 6.5);
      c.elecWeight = c.dtMin * regimeElecLoadMultiplier(c.regime) * Math.sqrt(clampedDelta);
      c.thermWeight = c.dtMin * regimeThermLoadMultiplier(c.regime) * clamp(c.deltaTK ?? 3.5, 1.5, 8.0);
    }
  }

  // Group weights & observed minutes by hour so we allocate combined-energy kWh accurately
  const hourStats = new Map<
    string,
    { observedMin: number; activeMin: number; totalElecWeight: number; totalThermWeight: number }
  >();
  for (const c of classified) {
    const hs = hourStats.get(c.hourKey) ?? {
      observedMin: 0,
      activeMin: 0,
      totalElecWeight: 0,
      totalThermWeight: 0,
    };
    hs.observedMin += c.dtMin;
    if (c.regime !== 'idle') {
      hs.activeMin += c.dtMin;
      hs.totalElecWeight += c.elecWeight;
      hs.totalThermWeight += c.thermWeight;
    }
    hourStats.set(c.hourKey, hs);
  }

  const buckets = new Map<ZoneStatRegime, BucketAccum>();
  const hourlyMap = new Map<
    number,
    { z1Kwh: number; z2Kwh: number; bothKwh: number; dhwKwh: number; z1Min: number; z2Min: number; bothMin: number; dhwMin: number; idleMin: number }
  >();
  for (let h = 0; h < 24; h++) {
    hourlyMap.set(h, {
      z1Kwh: 0,
      z2Kwh: 0,
      bothKwh: 0,
      dhwKwh: 0,
      z1Min: 0,
      z2Min: 0,
      bothMin: 0,
      dhwMin: 0,
      idleMin: 0,
    });
  }

  const zonesSharedStats = {
    z1SoloMin: 0,
    z2SoloMin: 0,
    bothMin: 0,
    z1SoloElec: 0,
    z1SoloTherm: 0,
    z1SoloCost: 0,
    z2SoloElec: 0,
    z2SoloTherm: 0,
    z2SoloCost: 0,
    bothElec: 0,
    bothTherm: 0,
    bothCost: 0,
    z1ShareRatioSum: 0,
    z1ShareWeightSum: 0,
  };

  const timeline: ZoneTimelineSegment[] = [];
  const transitions: ZoneTransitionEntry[] = [];
  let prevRegime: ZoneStatRegime | null = null;
  let currentCycleMin = 0;
  let observedMinutes = 0;

  for (let idx = 0; idx < classified.length; idx++) {
    const c = classified[idx];
    observedMinutes += c.dtMin;
    const hs = hourStats.get(c.hourKey)!;
    const hourEnergy = hourlyByHourKey.get(c.hourKey);
    const { isOffPeak, price } = computeCurrentPrice(tariff, c.hourNum);

    let intervalElecKwh = 0;
    let intervalThermalKwh = 0;

    if (c.regime !== 'idle') {
      if (hourEnergy && hourEnergy.elec > 0.02 && hs.totalElecWeight > 0) {
        const usableElec = hourEnergy.elec;
        const usableTherm = hourEnergy.thermal;
        intervalElecKwh = usableElec * (c.elecWeight / hs.totalElecWeight);
        intervalThermalKwh =
          hs.totalThermWeight > 0
            ? usableTherm * (c.thermWeight / hs.totalThermWeight)
            : usableTherm * (c.elecWeight / hs.totalElecWeight);
      } else if (typeof c.liveElecW === 'number' && c.liveElecW > 50) {
        intervalElecKwh = (c.liveElecW / 1000) * (c.dtMin / 60);
        intervalThermalKwh =
          ((c.liveThermalW ?? c.liveElecW * (params.fallbackCop || 3.2)) / 1000) * (c.dtMin / 60);
      } else {
        const estW =
          c.regime === 'heating_z2'
            ? 1250
            : c.regime === 'dhw'
            ? 2350
            : c.regime === 'heating_both'
            ? 2300
            : 1800;
        const cop = hourEnergy?.cop ?? params.fallbackCop ?? 3.2;
        intervalElecKwh = (estW / 1000) * (c.dtMin / 60);
        intervalThermalKwh = intervalElecKwh * cop;
      }
    }

    const intervalCost = intervalElecKwh * price;
    const intervalAvgElecW =
      c.dtMin > 0 ? Math.round((intervalElecKwh * 1000) / (c.dtMin / 60)) : 0;

    const b = buckets.get(c.regime) ?? emptyBucket();
    b.minutes += c.dtMin;
    b.elecKwh += intervalElecKwh;
    b.thermalKwh += intervalThermalKwh;
    b.costEur += intervalCost;
    if (isOffPeak) b.offPeakKwh += intervalElecKwh;
    else b.peakKwh += intervalElecKwh;

    if (c.regime !== 'idle' && intervalAvgElecW > 50) {
      b.minW = b.minW === null ? intervalAvgElecW : Math.min(b.minW, intervalAvgElecW);
      b.maxW = b.maxW === null ? intervalAvgElecW : Math.max(b.maxW, intervalAvgElecW);
    }

    if (c.primaryFlow !== null) {
      b.flowSum += c.primaryFlow * c.dtMin;
      b.flowCount += c.dtMin;
      b.maxFlow = b.maxFlow === null ? c.primaryFlow : Math.max(b.maxFlow, c.primaryFlow);
    }
    if (c.deltaTK !== null) {
      b.deltaSum += c.deltaTK * c.dtMin;
      b.deltaCount += c.dtMin;
    }
    if (hourEnergy && typeof hourEnergy.outdoor === 'number') {
      b.outSum += hourEnergy.outdoor * c.dtMin;
      b.outCount += c.dtMin;
    }

    if (prevRegime !== c.regime) {
      if (prevRegime !== null && currentCycleMin > 0) {
        const prevB = buckets.get(prevRegime);
        if (prevB) prevB.cycleDurations.push(currentCycleMin);
      }
      b.cycles += 1;
      currentCycleMin = c.dtMin;
      if (prevRegime !== null) {
        transitions.push({
          timestamp: c.tsKey,
          label: c.label,
          fromRegime: prevRegime,
          toRegime: c.regime,
          reason: c.reason,
        });
      }
    } else {
      currentCycleMin += c.dtMin;
    }
    buckets.set(c.regime, b);

    const hb = hourlyMap.get(c.hourNum);
    if (hb) {
      if (c.regime === 'heating_z1') {
        hb.z1Kwh += intervalElecKwh;
        hb.z1Min += c.dtMin;
      } else if (c.regime === 'heating_z2') {
        hb.z2Kwh += intervalElecKwh;
        hb.z2Min += c.dtMin;
      } else if (c.regime === 'heating_both') {
        hb.bothKwh += intervalElecKwh;
        hb.bothMin += c.dtMin;
      } else if (c.regime === 'dhw') {
        hb.dhwKwh += intervalElecKwh;
        hb.dhwMin += c.dtMin;
      } else {
        hb.idleMin += c.dtMin;
      }
    }

    if (c.regime === 'heating_z1') {
      zonesSharedStats.z1SoloMin += c.dtMin;
      zonesSharedStats.z1SoloElec += intervalElecKwh;
      zonesSharedStats.z1SoloTherm += intervalThermalKwh;
      zonesSharedStats.z1SoloCost += intervalCost;
    } else if (c.regime === 'heating_z2') {
      zonesSharedStats.z2SoloMin += c.dtMin;
      zonesSharedStats.z2SoloElec += intervalElecKwh;
      zonesSharedStats.z2SoloTherm += intervalThermalKwh;
      zonesSharedStats.z2SoloCost += intervalCost;
    } else if (c.regime === 'heating_both') {
      zonesSharedStats.bothMin += c.dtMin;
      zonesSharedStats.bothElec += intervalElecKwh;
      zonesSharedStats.bothTherm += intervalThermalKwh;
      zonesSharedStats.bothCost += intervalCost;
      zonesSharedStats.z1ShareRatioSum += c.z1ShareHint * c.dtMin;
      zonesSharedStats.z1ShareWeightSum += c.dtMin;
    }

    const lastSeg = timeline[timeline.length - 1];
    if (lastSeg && lastSeg.regime === c.regime && c.dtMin <= 30) {
      const nextMin = lastSeg.minutes + c.dtMin;
      const nextElec = lastSeg.elecKwh + intervalElecKwh;
      lastSeg.endIso = c.tsKey;
      lastSeg.endLabel = c.label;
      lastSeg.minutes = nextMin;
      lastSeg.elecKwh = round2(nextElec);
      lastSeg.avgElecW = nextMin > 0 ? Math.round((nextElec * 1000) / (nextMin / 60)) : 0;
      lastSeg.flowZ1 = c.flowZ1 ?? lastSeg.flowZ1;
      lastSeg.flowZ2 = c.flowZ2 ?? lastSeg.flowZ2;
      lastSeg.primaryFlow = c.primaryFlow ?? lastSeg.primaryFlow;
      lastSeg.primaryReturn = c.primaryReturn ?? lastSeg.primaryReturn;
    } else {
      timeline.push({
        startIso: c.tsKey,
        endIso: c.tsKey,
        startLabel: c.label,
        endLabel: c.label,
        regime: c.regime,
        minutes: c.dtMin,
        avgElecW: intervalAvgElecW,
        elecKwh: round2(intervalElecKwh),
        flowZ1: c.flowZ1,
        flowZ2: c.flowZ2,
        primaryFlow: c.primaryFlow,
        primaryReturn: c.primaryReturn,
      });
    }

    prevRegime = c.regime;
  }

  // Close final cycle duration
  if (prevRegime !== null && currentCycleMin > 0) {
    const lastB = buckets.get(prevRegime);
    if (lastB) lastB.cycleDurations.push(currentCycleMin);
  }

  const hourlyBreakdown: HourlyZoneBreakdown[] = Array.from(hourlyMap.entries()).map(([hour, hb]) => {
    const tot = round2(hb.z1Kwh + hb.z2Kwh + hb.bothKwh + hb.dhwKwh);
    const activeMin = hb.z1Min + hb.z2Min + hb.bothMin + hb.dhwMin;
    const totalMin = activeMin + hb.idleMin;
    const dominantRegime: ZoneStatRegime =
      activeMin === 0
        ? 'idle'
        : hb.dhwMin >= Math.max(hb.z1Min, hb.z2Min, hb.bothMin)
        ? 'dhw'
        : hb.bothMin >= Math.max(hb.z1Min, hb.z2Min)
        ? 'heating_both'
        : hb.z2Min > hb.z1Min
        ? 'heating_z2'
        : 'heating_z1';

    return {
      hour,
      label: `${String(hour).padStart(2, '0')}h`,
      z1Kwh: round2(hb.z1Kwh),
      z2Kwh: round2(hb.z2Kwh),
      bothKwh: round2(hb.bothKwh),
      dhwKwh: round2(hb.dhwKwh),
      totalKwh: tot,
      avgElecW: totalMin > 0 ? Math.round((tot * 1000) / Math.max(1 / 60, totalMin / 60)) : 0,
      dominantRegime,
      z1Min: Math.round(hb.z1Min),
      z2Min: Math.round(hb.z2Min),
      bothMin: Math.round(hb.bothMin),
      dhwMin: Math.round(hb.dhwMin),
      idleMin: Math.round(hb.idleMin),
    };
  });

  const firstLabel = classified[0]?.label ?? formatParisHmFromKey('');
  const lastLabel = classified[classified.length - 1]?.label ?? '';
  const hoursSpan = round1(observedMinutes / 60);
  const prefix = dayLabel ? `${dayLabel} · ` : '';
  const windowLabel =
    points.length >= 2
      ? `${prefix}${firstLabel} → ${lastLabel} (${hoursSpan.toFixed(1)} h · Sondes MELCloud)`
      : liveSamples.length > 0
      ? `${prefix}Session en direct (${Math.round(observedMinutes)} min)`
      : `${prefix}${firstLabel} → ${lastLabel} (Données horaires MELCloud)`;

  return finalizeRegimeStats({
    dayYmd,
    buckets,
    observedMinutes,
    zonesSharedStats,
    zone1Name: params.zone1Name,
    zone2Name: params.zone2Name,
    windowLabel,
    source: points.length >= 2 ? 'melcloud_reports' : 'live_session',
    outdoorAvg,
    outdoorMin,
    outdoorMax,
    hourlyBreakdown,
    timeline,
    recentTransitions: transitions,
  });
}

export function buildSimulationZoneStats(
  state: EcodanState,
  day: 'today' | 'yesterday' = 'today',
  customYmd?: string,
  customHourly?: EnergyHistoryPoint[]
): ZoneStatsSnapshot {
  const isYesterday = day === 'yesterday';
  const hourly = customHourly
    ? customHourly
    : isYesterday
    ? state.yesterdayHourlyHistory ?? state.hourlyHistory ?? []
    : state.hourlyHistory ?? [];
  const nowParis = getParisEpochMs(new Date());
  const todayYmd = nowParis.tsKey.slice(0, 10);
  const isCustomPast = Boolean(customYmd && customYmd !== todayYmd);
  const elapsedHourly =
    isYesterday || isCustomPast
      ? hourly
      : hourly.filter((_, idx) => idx <= nowParis.hourNum);

  const buckets = new Map<ZoneStatRegime, BucketAccum>();
  const hourlyBreakdown: HourlyZoneBreakdown[] = [];
  const zonesSharedStats = {
    z1SoloMin: 0,
    z2SoloMin: 0,
    bothMin: 0,
    z1SoloElec: 0,
    z1SoloTherm: 0,
    z1SoloCost: 0,
    z2SoloElec: 0,
    z2SoloTherm: 0,
    z2SoloCost: 0,
    bothElec: 0,
    bothTherm: 0,
    bothCost: 0,
    z1ShareRatioSum: 0,
    z1ShareWeightSum: 0,
  };

  const timeline: ZoneTimelineSegment[] = [];
  const transitions: ZoneTransitionEntry[] = [];
  let prevRegime: ZoneStatRegime | null = null;
  let observedMinutes = 0;

  const daySeed = customYmd
    ? customYmd.split('-').reduce((a, p) => a + Number(p), 0)
    : isYesterday
    ? 7
    : 0;

  for (let i = 0; i < elapsedHourly.length; i++) {
    const h = elapsedHourly[i];
    const elec = h.elecPeakKwh + h.elecOffPeakKwh;
    const therm = h.thermalKwh;
    const cost = h.costEur;
    const dtMin = 60;
    observedMinutes += dtMin;

    const hourNum = Number.parseInt(h.label, 10);
    const isLast = !isYesterday && !isCustomPast && i === elapsedHourly.length - 1;
    let regime: ZoneStatRegime;
    if (isLast) {
      regime = operationModeToRegime(state.operationMode);
    } else if (hourNum === 3 || hourNum === 4) {
      regime = 'dhw';
    } else if (hourNum === 14 || hourNum === 15) {
      regime = 'idle';
    } else if ((hourNum + daySeed) % 5 === 1 || hourNum === 11 || hourNum === 12 || hourNum === 22) {
      regime = 'heating_z2';
    } else if ((hourNum >= 6 && hourNum <= 10) || (hourNum + daySeed) % 4 === 2) {
      regime = 'heating_z1';
    } else {
      regime = 'heating_both';
    }

    const effElec = regime === 'idle' ? 0.04 : elec;
    const effTherm = regime === 'idle' ? 0 : therm;
    const effCost = regime === 'idle' ? effElec * state.tariff.currentPriceEurPerKwh : cost;
    const { isOffPeak } = computeCurrentPrice(state.tariff, hourNum);
    const flowEst =
      regime === 'dhw' ? 53 : regime === 'idle' ? 23 : regime === 'heating_z2' ? 44 : 39;
    const retEst = regime === 'idle' ? 22.5 : round1(flowEst - 4.5);
    const avgW = Math.round(effElec * 1000);

    const b = buckets.get(regime) ?? emptyBucket();
    b.minutes += dtMin;
    b.elecKwh += effElec;
    b.thermalKwh += effTherm;
    b.costEur += effCost;
    if (isOffPeak) b.offPeakKwh += effElec;
    else b.peakKwh += effElec;
    if (regime !== 'idle') {
      b.minW = b.minW === null ? avgW : Math.min(b.minW, avgW);
      b.maxW = b.maxW === null ? avgW : Math.max(b.maxW, avgW);
    }
    b.flowSum += flowEst * dtMin;
    b.flowCount += dtMin;
    b.maxFlow = b.maxFlow === null ? flowEst : Math.max(b.maxFlow, flowEst);
    b.deltaSum += Math.max(0, flowEst - retEst) * dtMin;
    b.deltaCount += dtMin;
    if (typeof h.avgOutdoorTemp === 'number') {
      b.outSum += h.avgOutdoorTemp * dtMin;
      b.outCount += dtMin;
    }

    if (prevRegime !== regime) {
      if (prevRegime !== null) {
        const pb = buckets.get(prevRegime);
        if (pb && pb.cycleDurations.length < pb.cycles) {
          pb.cycleDurations.push(dtMin);
        }
      }
      b.cycles += 1;
      b.cycleDurations.push(dtMin);
      if (prevRegime !== null) {
        transitions.push({
          timestamp: h.dateIso,
          label: h.label,
          fromRegime: prevRegime,
          toRegime: regime,
          reason: REGIME_META[regime].label,
        });
      }
    } else if (b.cycleDurations.length > 0) {
      b.cycleDurations[b.cycleDurations.length - 1] += dtMin;
    }
    buckets.set(regime, b);

    hourlyBreakdown.push({
      hour: hourNum,
      label: h.label,
      z1Kwh: regime === 'heating_z1' ? round2(effElec) : 0,
      z2Kwh: regime === 'heating_z2' ? round2(effElec) : 0,
      bothKwh: regime === 'heating_both' ? round2(effElec) : 0,
      dhwKwh: regime === 'dhw' ? round2(effElec) : 0,
      totalKwh: regime === 'idle' ? 0 : round2(effElec),
      avgElecW: regime === 'idle' ? 0 : avgW,
      dominantRegime: regime,
      z1Min: regime === 'heating_z1' ? 60 : 0,
      z2Min: regime === 'heating_z2' ? 60 : 0,
      bothMin: regime === 'heating_both' ? 60 : 0,
      dhwMin: regime === 'dhw' ? 60 : 0,
      idleMin: regime === 'idle' ? 60 : 0,
    });

    if (regime === 'heating_z1') {
      zonesSharedStats.z1SoloMin += dtMin;
      zonesSharedStats.z1SoloElec += effElec;
      zonesSharedStats.z1SoloTherm += effTherm;
      zonesSharedStats.z1SoloCost += effCost;
    } else if (regime === 'heating_z2') {
      zonesSharedStats.z2SoloMin += dtMin;
      zonesSharedStats.z2SoloElec += effElec;
      zonesSharedStats.z2SoloTherm += effTherm;
      zonesSharedStats.z2SoloCost += effCost;
    } else if (regime === 'heating_both') {
      zonesSharedStats.bothMin += dtMin;
      zonesSharedStats.bothElec += effElec;
      zonesSharedStats.bothTherm += effTherm;
      zonesSharedStats.bothCost += effCost;
      zonesSharedStats.z1ShareRatioSum += 0.75 * dtMin;
      zonesSharedStats.z1ShareWeightSum += dtMin;
    }

    const lastSeg = timeline[timeline.length - 1];
    if (lastSeg && lastSeg.regime === regime) {
      lastSeg.endIso = h.dateIso;
      lastSeg.endLabel = h.label;
      lastSeg.minutes += dtMin;
      lastSeg.elecKwh = round2(lastSeg.elecKwh + effElec);
      lastSeg.avgElecW = Math.round((lastSeg.elecKwh * 1000) / (lastSeg.minutes / 60));
    } else {
      timeline.push({
        startIso: h.dateIso,
        endIso: h.dateIso,
        startLabel: h.label,
        endLabel: h.label,
        regime,
        minutes: dtMin,
        avgElecW: avgW,
        elecKwh: round2(effElec),
        flowZ1: flowEst,
        flowZ2: state.zone2.flowTemp,
        primaryFlow: flowEst,
        primaryReturn: retEst,
      });
    }
    prevRegime = regime;
  }

  for (let h = elapsedHourly.length; h < 24; h++) {
    hourlyBreakdown.push({
      hour: h,
      label: `${String(h).padStart(2, '0')}h`,
      z1Kwh: 0,
      z2Kwh: 0,
      bothKwh: 0,
      dhwKwh: 0,
      totalKwh: 0,
      avgElecW: 0,
      dominantRegime: 'idle',
      z1Min: 0,
      z2Min: 0,
      bothMin: 0,
      dhwMin: 0,
      idleMin: 0,
    });
  }

  const outTemps = elapsedHourly
    .map((h) => h.avgOutdoorTemp)
    .filter((v): v is number => typeof v === 'number');
  const lastLabel = elapsedHourly[elapsedHourly.length - 1]?.label ?? '23h';
  const windowLabel = customYmd
    ? `${customYmd} · 00h00 → 23h59 (Simulation locale)`
    : isYesterday
    ? 'Hier · 00h00 → 23h59 (Simulation locale)'
    : `Aujourd’hui · 00h00 → ${lastLabel} (Simulation locale)`;

  return finalizeRegimeStats({
    dayYmd: customYmd ?? todayYmd,
    buckets,
    observedMinutes,
    zonesSharedStats,
    zone1Name: state.zone1.name,
    zone2Name: state.zone2.name,
    windowLabel,
    source: 'simulation',
    outdoorAvg:
      outTemps.length > 0 ? round1(outTemps.reduce((a, b) => a + b, 0) / outTemps.length) : null,
    outdoorMin: outTemps.length > 0 ? round1(Math.min(...outTemps)) : null,
    outdoorMax: outTemps.length > 0 ? round1(Math.max(...outTemps)) : null,
    hourlyBreakdown,
    timeline,
    recentTransitions: transitions,
  });
}

export function buildSimulationDayArchive(state: EcodanState, ymd: string): DayZoneArchive {
  const [y, m, d] = ymd.split('-').map(Number);
  const baseTemp = 3.5 + Math.sin((d + m * 3) * 0.65) * 3.0;
  const hourlyHistory: EnergyHistoryPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const { isOffPeak, price } = computeCurrentPrice(state.tariff, h);
    const out = round1(baseTemp + Math.sin(((h - 6) / 24) * Math.PI * 2) * 2.8);
    const dhw = h === 3 || h === 4;
    const elec = round2(dhw ? 2.1 : clamp(1.75 - out * 0.085, 0.52, 2.85));
    const cop = round2(clamp(4.1 + out * 0.08 - (dhw ? 0.8 : 0), 2.1, 4.9));
    const thermal = round2(elec * cop);
    const dt = new Date(Date.UTC(y, m - 1, d, h, 0, 0));
    hourlyHistory.push({
      label: `${String(h).padStart(2, '0')}h`,
      dateIso: dt.toISOString(),
      elecPeakKwh: isOffPeak ? 0 : elec,
      elecOffPeakKwh: isOffPeak ? elec : 0,
      thermalKwh: thermal,
      avgCop: cop,
      avgOutdoorTemp: out,
      costEur: round2(elec * price),
    });
  }
  const zoneStats = buildSimulationZoneStats(state, 'yesterday', ymd, hourlyHistory);
  return {
    dayYmd: ymd,
    label: `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`,
    hourlyHistory,
    zoneStats,
  };
}
