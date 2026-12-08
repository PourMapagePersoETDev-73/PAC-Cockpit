import type {
  EcodanState,
  EnergyHistoryPoint,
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
 * Note: For naive strings, Date.UTC on the Paris wall-clock components gives exact monotonic deltas for intervals
 * inside a 24h window without depending on the host OS timezone.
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
  }
): InternalTimelinePoint[] {
  const byKey = new Map<string, InternalTimelinePoint>();
  for (const pt of existing ?? []) {
    byKey.set(pt.tsKey, { ...pt });
  }

  const upsert = (
    pts: Array<{ x: string; y: number }> | undefined,
    field: 'flow' | 'ret' | 'flowZ1' | 'retZ1' | 'flowZ2' | 'retZ2' | 'tank' | 'roomZ1' | 'roomZ2'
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

  const all = Array.from(byKey.values()).sort((a, b) => a.tsKey.localeCompare(b.tsKey));
  if (all.length === 0) return [];
  const latestMs = all[all.length - 1].ms;
  const cutoffMs = latestMs - 48 * 3600_000;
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

function finalizeRegimeStats(params: {
  buckets: Map<
    ZoneStatRegime,
    {
      minutes: number;
      elecKwh: number;
      thermalKwh: number;
      costEur: number;
      flowSum: number;
      flowCount: number;
      deltaSum: number;
      deltaCount: number;
      cycles: number;
    }
  >;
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
      const b = buckets.get(r) ?? {
        minutes: 0,
        elecKwh: 0,
        thermalKwh: 0,
        costEur: 0,
        flowSum: 0,
        flowCount: 0,
        deltaSum: 0,
        deltaCount: 0,
        cycles: 0,
      };
      const hours = b.minutes / 60;
      const avgElecW = hours > 0 ? Math.round((b.elecKwh * 1000) / hours) : 0;
      const avgThermalW = hours > 0 ? Math.round((b.thermalKwh * 1000) / hours) : 0;
      const avgCop = b.elecKwh > 0.02 ? round2(b.thermalKwh / b.elecKwh) : 0;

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
        avgCop,
        avgFlowTemp: b.flowCount > 0 ? round1(b.flowSum / b.flowCount) : null,
        avgDeltaTK: b.deltaCount > 0 ? round1(b.deltaSum / b.deltaCount) : null,
        cycles: b.cycles,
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
    windowLabel: params.windowLabel,
    observedMinutes: Math.round(observedMinutes),
    activeMinutes: Math.round(activeMinutes),
    totalElecKwh,
    totalThermalKwh,
    totalCostEur,
    source: params.source,
    regimes,
    zones,
    timeline: params.timeline,
    recentTransitions: params.recentTransitions.slice(-20).reverse(),
  };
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
  weight: number;
  primaryFlow: number | null;
  primaryReturn: number | null;
  flowZ1: number | null;
  flowZ2: number | null;
  deltaTK: number | null;
  z1ShareHint: number;
  liveElecW?: number;
  liveThermalW?: number;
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
}): ZoneStatsSnapshot | null {
  const { hourlyHistory, tariff, dayYmd, dayLabel } = params;
  const points = dayYmd
    ? params.points.filter((p) => p.tsKey.startsWith(dayYmd))
    : params.points;
  const liveSamples = (params.liveSamples ?? []).filter(
    (s) => !dayYmd || s.tsKey.startsWith(dayYmd)
  );

  // Build lookup of hourly kWh & COP by Paris hour key (YYYY-MM-DDTHH)
  const hourlyByHourKey = new Map<string, { elec: number; thermal: number; cop: number }>();
  for (const h of hourlyHistory) {
    const dt = new Date(h.dateIso);
    if (!Number.isFinite(dt.getTime())) continue;
    const parts = getParisEpochMs(dt);
    hourlyByHourKey.set(parts.hourKey, {
      elec: h.elecPeakKwh + h.elecOffPeakKwh,
      thermal: h.thermalKwh,
      cop: h.avgCop > 0 ? h.avgCop : params.fallbackCop || 3.3,
    });
  }

  // Fallback to live session samples if report points are empty
  if (points.length < 2 && liveSamples.length === 0) {
    return null;
  }

  const classified: ClassifiedInterval[] = [];

  if (points.length >= 2) {
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const prevPt = i > 0 ? points[i - 1] : undefined;
      let dtMin = prevPt ? Math.round((pt.ms - prevPt.ms) / 60_000) : 1;
      if (!Number.isFinite(dtMin) || dtMin <= 0) dtMin = 1;
      if (dtMin > 15) dtMin = 1; // Gap between separate fetch windows: don't stretch over unobserved hours

      // Find lookback ~4..20 min earlier
      let lookback = prevPt;
      for (let j = i - 1; j >= 0; j--) {
        const ageMin = (pt.ms - points[j].ms) / 60_000;
        if (ageMin >= 4 && ageMin <= 25) {
          lookback = points[j];
          break;
        }
        if (ageMin > 25) break;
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
      const tankTrend =
        pt.tank !== undefined && lookback?.tank !== undefined
          ? round1(pt.tank - lookback.tank)
          : undefined;

      // Match nearby live sample (±2 min) when available for authoritative /context state
      const matchedLive = liveSamples.find((s) => Math.abs(s.ms - pt.ms) <= 120_000);

      let regime: ZoneStatRegime = 'idle';
      let reason = 'Veille';

      if (matchedLive) {
        regime = matchedLive.regime;
        reason = matchedLive.reason;
      } else {
        const isDhwHeating =
          pt.tank !== undefined &&
          tankTrend !== undefined &&
          tankTrend >= 0.4 &&
          pt.tank < params.targetTank + 1.5 &&
          (primaryFlow === undefined || primaryFlow >= pt.tank + 1.5);

        const hourEnergy = hourlyByHourKey.get(pt.hourKey);
        const lowHourEnergy = hourEnergy !== undefined && hourEnergy.elec < 0.08;

        const z1Delta =
          pt.flowZ1 !== undefined && pt.retZ1 !== undefined ? pt.flowZ1 - pt.retZ1 : undefined;
        const z2Delta =
          pt.flowZ2 !== undefined && pt.retZ2 !== undefined ? pt.flowZ2 - pt.retZ2 : undefined;

        const looksIdle =
          lowHourEnergy ||
          primaryFlow === undefined ||
          primaryFlow < 25.5 ||
          ((deltaT === undefined || deltaT <= 0.3) &&
            (z1Delta === undefined || z1Delta <= 0.3) &&
            (z2Delta === undefined || z2Delta <= 0.3) &&
            (flowTrend === undefined || flowTrend <= 0) &&
            primaryFlow < 32);

        if (isDhwHeating) {
          regime = 'dhw';
          reason = `Charge ballon (${pt.tank?.toFixed(1)} °C, +${tankTrend?.toFixed(1)} °C)`;
        } else if (looksIdle) {
          regime = 'idle';
          reason = 'Compresseur à l’arrêt';
        } else {
          const dissoc = dissociateZones({
            operationMode: params.hasZone2 ? 'heating_both' : 'heating_z1',
            roomZ1: pt.roomZ1 ?? params.roomZ1Fallback,
            targetZ1: params.targetZ1,
            roomZ2: pt.roomZ2 ?? params.roomZ2Fallback,
            targetZ2: params.targetZ2,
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

      // Weight active minutes by thermal ΔT (floor 1.0 so coasting heating minutes retain baseline)
      const weight = regime === 'idle' ? 0 : dtMin * Math.max(1.0, deltaT ?? 2.0);
      // Shared Z1+Z2 hydraulic attribution hint (16 radiators Z1 vs 1 radiator Z2 -> ~75% baseline + ΔT adjustment)
      const d1 =
        pt.flowZ1 !== undefined && pt.retZ1 !== undefined ? Math.max(0.5, pt.flowZ1 - pt.retZ1) : 2.0;
      const d2 =
        pt.flowZ2 !== undefined && pt.retZ2 !== undefined ? Math.max(0.5, pt.flowZ2 - pt.retZ2) : 2.0;
      const weighted1 = d1 * 3.0; // Reflect 16 radiators vs 1 radiator flow capacity
      const z1ShareHint = Math.max(0.55, Math.min(0.88, weighted1 / (weighted1 + d2)));

      classified.push({
        tsKey: pt.tsKey,
        label: pt.label,
        ms: pt.ms,
        hourKey: pt.hourKey,
        hourNum: pt.hourNum,
        dtMin,
        regime,
        reason,
        weight,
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
  } else {
    // Only liveSamples available
    for (let i = 0; i < liveSamples.length; i++) {
      const s = liveSamples[i];
      const prev = i > 0 ? liveSamples[i - 1] : undefined;
      let dtMin = prev ? Math.max(0.5, Math.min(5, (s.ms - prev.ms) / 60_000)) : 0.5;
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
        weight: s.regime === 'idle' ? 0 : dtMin * Math.max(1.0, dt ?? 2.0),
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
  }

  // Group weights & observed minutes by hour so we can allocate real combined-energy kWh without edge spikes
  const hourStats = new Map<
    string,
    { observedMin: number; activeMin: number; totalWeight: number }
  >();
  for (const c of classified) {
    const hs = hourStats.get(c.hourKey) ?? { observedMin: 0, activeMin: 0, totalWeight: 0 };
    hs.observedMin += c.dtMin;
    if (c.regime !== 'idle') {
      hs.activeMin += c.dtMin;
      hs.totalWeight += c.weight;
    }
    hourStats.set(c.hourKey, hs);
  }

  const buckets = new Map<
    ZoneStatRegime,
    {
      minutes: number;
      elecKwh: number;
      thermalKwh: number;
      costEur: number;
      flowSum: number;
      flowCount: number;
      deltaSum: number;
      deltaCount: number;
      cycles: number;
    }
  >();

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

  for (const c of classified) {
    observedMinutes += c.dtMin;
    const hs = hourStats.get(c.hourKey)!;
    const hourEnergy = hourlyByHourKey.get(c.hourKey);
    const { price } = computeCurrentPrice(tariff, c.hourNum);

    let intervalElecKwh = 0;
    let intervalThermalKwh = 0;

    if (c.regime !== 'idle') {
      if (hourEnergy && hourEnergy.elec > 0.02 && hs.totalWeight > 0) {
        // If only a fraction of the hour is in our observation window (e.g. edge hour or current hour),
        // scale the hour's kWh proportionally by observedMin/60 unless we have almost the full hour.
        const coverageRatio = hs.observedMin >= 45 ? 1 : Math.min(1, hs.observedMin / 60);
        const usableElec = hourEnergy.elec * coverageRatio;
        const usableTherm = hourEnergy.thermal * coverageRatio;
        const frac = c.weight / hs.totalWeight;
        intervalElecKwh = usableElec * frac;
        intervalThermalKwh = usableTherm * frac;
      } else if (typeof c.liveElecW === 'number' && c.liveElecW > 50) {
        intervalElecKwh = (c.liveElecW / 1000) * (c.dtMin / 60);
        intervalThermalKwh = ((c.liveThermalW ?? c.liveElecW * (params.fallbackCop || 3.2)) / 1000) * (c.dtMin / 60);
      } else {
        // Fallback rate if MELCloud combined-energy hasn't booked the current in-progress hour yet
        const estW = c.regime === 'heating_z2' ? 1150 : c.regime === 'dhw' ? 2200 : 1850;
        const cop = hourEnergy?.cop ?? params.fallbackCop ?? 3.2;
        intervalElecKwh = (estW / 1000) * (c.dtMin / 60);
        intervalThermalKwh = intervalElecKwh * cop;
      }
    }

    const intervalCost = intervalElecKwh * price;
    const intervalAvgElecW =
      c.dtMin > 0 ? Math.round((intervalElecKwh * 1000) / (c.dtMin / 60)) : 0;

    const b = buckets.get(c.regime) ?? {
      minutes: 0,
      elecKwh: 0,
      thermalKwh: 0,
      costEur: 0,
      flowSum: 0,
      flowCount: 0,
      deltaSum: 0,
      deltaCount: 0,
      cycles: 0,
    };
    b.minutes += c.dtMin;
    b.elecKwh += intervalElecKwh;
    b.thermalKwh += intervalThermalKwh;
    b.costEur += intervalCost;
    if (c.primaryFlow !== null) {
      b.flowSum += c.primaryFlow * c.dtMin;
      b.flowCount += c.dtMin;
    }
    if (c.deltaTK !== null) {
      b.deltaSum += c.deltaTK * c.dtMin;
      b.deltaCount += c.dtMin;
    }
    if (prevRegime !== c.regime) {
      b.cycles += 1;
      if (prevRegime !== null) {
        transitions.push({
          timestamp: c.tsKey,
          label: c.label,
          fromRegime: prevRegime,
          toRegime: c.regime,
          reason: c.reason,
        });
      }
    }
    buckets.set(c.regime, b);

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

    // Merge adjacent timeline points with same regime (if <= 10 min gap)
    const lastSeg = timeline[timeline.length - 1];
    if (lastSeg && lastSeg.regime === c.regime && c.dtMin <= 10) {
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

  const firstLabel = classified[0]?.label ?? formatParisHmFromKey('');
  const lastLabel = classified[classified.length - 1]?.label ?? '';
  const hoursSpan = round1(observedMinutes / 60);
  const prefix = dayLabel ? `${dayLabel} · ` : '';
  const windowLabel =
    points.length >= 2
      ? `${prefix}${firstLabel} → ${lastLabel} (${hoursSpan.toFixed(1)} h · Sondes MELCloud)`
      : `${prefix}Session en direct (${Math.round(observedMinutes)} min)`;

  return finalizeRegimeStats({
    buckets,
    observedMinutes,
    zonesSharedStats,
    zone1Name: params.zone1Name,
    zone2Name: params.zone2Name,
    windowLabel,
    source: points.length >= 2 ? 'melcloud_reports' : 'live_session',
    timeline,
    recentTransitions: transitions,
  });
}

export function buildSimulationZoneStats(
  state: EcodanState,
  day: 'today' | 'yesterday' = 'today'
): ZoneStatsSnapshot {
  const isYesterday = day === 'yesterday';
  const hourly = isYesterday
    ? state.yesterdayHourlyHistory ?? state.hourlyHistory ?? []
    : state.hourlyHistory ?? [];
  const nowParisHour = getParisEpochMs(new Date()).hourNum;
  const elapsedHourly = isYesterday
    ? hourly
    : hourly.filter((_, idx) => idx <= nowParisHour);

  const buckets = new Map<
    ZoneStatRegime,
    {
      minutes: number;
      elecKwh: number;
      thermalKwh: number;
      costEur: number;
      flowSum: number;
      flowCount: number;
      deltaSum: number;
      deltaCount: number;
      cycles: number;
    }
  >();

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

  for (let i = 0; i < elapsedHourly.length; i++) {
    const h = elapsedHourly[i];
    const elec = h.elecPeakKwh + h.elecOffPeakKwh;
    const therm = h.thermalKwh;
    const cost = h.costEur;
    const dtMin = 60;
    observedMinutes += dtMin;

    const hourNum = Number.parseInt(h.label, 10);
    const isLast = !isYesterday && i === elapsedHourly.length - 1;
    let regime: ZoneStatRegime;
    if (isLast) {
      regime = operationModeToRegime(state.operationMode);
    } else if (hourNum === 3 || hourNum === 4) {
      regime = 'dhw';
    } else if (hourNum === 14 || hourNum === 15) {
      regime = 'idle';
    } else if (hourNum === 11 || hourNum === 12 || hourNum === 16 || hourNum === 22 || hourNum === 23) {
      regime = 'heating_z2';
    } else if (hourNum >= 6 && hourNum <= 10) {
      regime = 'heating_z1';
    } else {
      regime = 'heating_both';
    }

    const effElec = regime === 'idle' ? 0.04 : elec;
    const effTherm = regime === 'idle' ? 0 : therm;
    const effCost = regime === 'idle' ? effElec * state.tariff.currentPriceEurPerKwh : cost;
    const flowEst =
      regime === 'dhw'
        ? 53
        : regime === 'idle'
        ? 23
        : regime === 'heating_z2'
        ? 44
        : 39;
    const retEst = regime === 'idle' ? 22.5 : round1(flowEst - 4.5);

    const b = buckets.get(regime) ?? {
      minutes: 0,
      elecKwh: 0,
      thermalKwh: 0,
      costEur: 0,
      flowSum: 0,
      flowCount: 0,
      deltaSum: 0,
      deltaCount: 0,
      cycles: 0,
    };
    b.minutes += dtMin;
    b.elecKwh += effElec;
    b.thermalKwh += effTherm;
    b.costEur += effCost;
    b.flowSum += flowEst * dtMin;
    b.flowCount += dtMin;
    b.deltaSum += Math.max(0, flowEst - retEst) * dtMin;
    b.deltaCount += dtMin;
    if (prevRegime !== regime) {
      b.cycles += 1;
      if (prevRegime !== null) {
        transitions.push({
          timestamp: h.dateIso,
          label: h.label,
          fromRegime: prevRegime,
          toRegime: regime,
          reason: REGIME_META[regime].label,
        });
      }
    }
    buckets.set(regime, b);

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

    const avgW = Math.round(effElec * 1000);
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

  const lastLabel = elapsedHourly[elapsedHourly.length - 1]?.label ?? '23h';
  const windowLabel = isYesterday
    ? 'Hier · 00h00 → 23h59 (Simulation locale)'
    : `Aujourd’hui · 00h00 → ${lastLabel} (Simulation locale)`;

  return finalizeRegimeStats({
    buckets,
    observedMinutes,
    zonesSharedStats,
    zone1Name: state.zone1.name,
    zone2Name: state.zone2.name,
    windowLabel,
    source: 'simulation',
    timeline,
    recentTransitions: transitions,
  });
}
