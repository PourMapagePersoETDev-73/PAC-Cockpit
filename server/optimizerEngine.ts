import type {
  DayZoneArchive,
  EcodanState,
  EnergyHistoryPoint,
  SavedCustomScenario,
  SetpointProfile,
  TariffConfig,
  VirtualScenarioHourlyPoint,
  VirtualScenarioResult,
  ZoneStatRegime,
  ZoneStatsSnapshot,
} from '../src/shared/types.ts';
import { computeCurrentPrice } from './ecodanEngine.ts';

export type OptimizerBaseMode = 'today' | 'yesterday' | 'week_avg';

export interface ConsolidatedRegimeBreakdown {
  z1ElecKwh: number;
  z1Min: number;
  z1CostEur: number;
  z2ElecKwh: number;
  z2Min: number;
  z2CostEur: number;
  bothElecKwh: number;
  bothMin: number;
  bothCostEur: number;
  dhwElecKwh: number;
  dhwMin: number;
  dhwCostEur: number;
  idleMin: number;
  totalElecKwh: number;
  totalThermalKwh: number;
  totalCostEur: number;
  avgCop: number;
  outdoorAvg: number | null;
  observedHours: number;
}

export interface OptimizerCalibration {
  baseMode: OptimizerBaseMode;
  baseLabel: string;
  calibrationDays: number;
  calibrationHours: number;
  sourceLabel: string;
  outdoorAvg: number;
  measuredOutdoorAvg: number;
  isOutdoorSimulated: boolean;
  measuredCop: number;
  z1WeightShare: number;
  z2WeightShare: number;
  z2SoloShare: number;
  dhwShare: number;
  morningSurgeFactor: number;
  hourlyObservedElec: number[];
  hourlyOutdoorTemp: number[];
  hourlyDhwElec: number[];
  hourlyZ1Share: number[];
  hourlyZ2Share: number[];
  hourlyBothShare: number[];
}

export interface AnticipationInsight {
  id: string;
  category: 'z2_solo' | 'night_setback' | 'tariff_hc' | 'curve_tuning' | 'ecs_timing';
  title: string;
  summary: string;
  impactLabel: string;
  tone: 'positive' | 'warning' | 'neutral';
}

export const DEFAULT_BASELINE_PROFILE: SetpointProfile = {
  z1DayTemp: 20.0,
  z1NightTemp: 18.5,
  z2DayTemp: 22.0,
  z2NightTemp: 21.0,
  dayStartHour: 6.5,
  z2DayStartHour: 7.5,
  nightStartHour: 22,
};

export const DEFAULT_CUSTOM_PROFILE: SetpointProfile = {
  z1DayTemp: 20.0,
  z1NightTemp: 19.0,
  z2DayTemp: 21.0,
  z2NightTemp: 20.5,
  dayStartHour: 6.5,
  z2DayStartHour: 7.5,
  nightStartHour: 22,
};

export function formatHourHalf(value: number): string {
  const norm = ((value % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.round((norm - h) * 60);
  return `${String(h).padStart(2, '0')}h${m >= 30 ? '30' : ''}`;
}

export function inferBaselineProfileFromMirror(
  state: EcodanState,
  fallback: SetpointProfile = DEFAULT_BASELINE_PROFILE
): SetpointProfile | null {
  if (state.connection.source !== 'melcloud_home') return null;
  const hist = state.mirrorHistory;
  if (!hist || hist.length < 8) return null;

  const points = hist
    .map((pt) => {
      const parsed = Number.parseInt(pt.label, 10);
      const hour = Number.isFinite(parsed) ? parsed % 24 : 0;
      return { hour, z1: pt.targetTempZ1, z2: pt.targetTempZ2 };
    })
    .sort((a, b) => a.hour - b.hour);

  const z1Vals = points.map((p) => p.z1);
  const z2Vals = points.map((p) => p.z2);
  const z1Min = Math.min(...z1Vals);
  const z1Max = Math.max(...z1Vals);
  const z2Min = Math.min(...z2Vals);
  const z2Max = Math.max(...z2Vals);

  // Need variation across the day to distinguish day vs night reliably
  if (z1Max - z1Min < 0.4 && z2Max - z2Min < 0.4) {
    return null;
  }

  const dayMidZ1 = (z1Min + z1Max) / 2;
  const dayMidZ2 = (z2Min + z2Max) / 2;
  const z1DayStart = points.find((p) => p.hour >= 4 && p.hour <= 11 && p.z1 >= dayMidZ1)?.hour;
  const z2DayStart = points.find((p) => p.hour >= 4 && p.hour <= 12 && p.z2 >= dayMidZ2)?.hour;
  const z1NightStart = points.find((p) => p.hour >= 19 && p.z1 <= dayMidZ1)?.hour;

  const nightPtsZ1 = points.filter((p) => p.hour < 5 || p.hour >= 22).map((p) => p.z1);
  const dayPtsZ1 = points.filter((p) => p.hour >= 8 && p.hour < 21).map((p) => p.z1);
  const nightPtsZ2 = points.filter((p) => p.hour < 6 || p.hour >= 22).map((p) => p.z2);
  const dayPtsZ2 = points.filter((p) => p.hour >= 9 && p.hour < 21).map((p) => p.z2);

  const median = (arr: number[], fb: number) => {
    if (arr.length === 0) return fb;
    const s = [...arr].sort((a, b) => a - b);
    return round1(s[Math.floor(s.length / 2)]);
  };

  return {
    z1DayTemp: dayPtsZ1.length > 0 ? median(dayPtsZ1, fallback.z1DayTemp) : round1(z1Max),
    z1NightTemp: nightPtsZ1.length > 0 ? median(nightPtsZ1, fallback.z1NightTemp) : round1(z1Min),
    z2DayTemp: dayPtsZ2.length > 0 ? median(dayPtsZ2, fallback.z2DayTemp) : round1(z2Max),
    z2NightTemp: nightPtsZ2.length > 0 ? median(nightPtsZ2, fallback.z2NightTemp) : round1(z2Min),
    dayStartHour: z1DayStart !== undefined ? (z1DayStart === 6 ? 6.5 : z1DayStart) : fallback.dayStartHour,
    z2DayStartHour:
      z2DayStart !== undefined ? (z2DayStart === 7 ? 7.5 : z2DayStart) : fallback.z2DayStartHour ?? fallback.dayStartHour,
    nightStartHour: z1NightStart ?? fallback.nightStartHour,
  };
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

function getZoneDayFrac(hour: number, startRaw: number, endRaw: number): number {
  const start = ((startRaw % 24) + 24) % 24;
  const end = ((endRaw % 24) + 24) % 24;
  const h0 = hour;
  const h1 = hour + 1;

  if (start < end) {
    const overlap = Math.max(0, Math.min(h1, end) - Math.max(h0, start));
    return clamp(overlap, 0, 1);
  }
  const o1 = Math.max(0, h1 - Math.max(h0, start));
  const o2 = Math.max(0, Math.min(h1, end) - h0);
  return clamp(o1 + o2, 0, 1);
}

function isDayHour(hour: number, profile: SetpointProfile): boolean {
  return getZoneDayFrac(hour, profile.dayStartHour, profile.nightStartHour) >= 0.5;
}

function isRecoveryHour(hour: number, profile: SetpointProfile): boolean {
  const startFloor = Math.floor(((profile.dayStartHour % 24) + 24) % 24);
  const diff = (hour - startFloor + 24) % 24;
  return diff >= 0 && diff < 2;
}

function getRegimeEntry(snap: ZoneStatsSnapshot | null | undefined, reg: ZoneStatRegime) {
  return snap?.regimes.find((r) => r.regime === reg);
}

/**
 * Summarize Zone 1 solo, Zone 2 solo, Zones 1+2, and ECS cleanly from a ZoneStatsSnapshot
 * or averaged over a multi-day archive list.
 */
export function summarizeConsolidatedRegimes(
  snapshots: Array<ZoneStatsSnapshot | null | undefined>
): ConsolidatedRegimeBreakdown | null {
  const valid = snapshots.filter((s): s is ZoneStatsSnapshot => Boolean(s));
  if (valid.length === 0) return null;

  const n = valid.length;
  let z1Elec = 0;
  let z1Min = 0;
  let z1Cost = 0;
  let z2Elec = 0;
  let z2Min = 0;
  let z2Cost = 0;
  let bothElec = 0;
  let bothMin = 0;
  let bothCost = 0;
  let dhwElec = 0;
  let dhwMin = 0;
  let dhwCost = 0;
  let idleMin = 0;
  let totalElec = 0;
  let totalTherm = 0;
  let totalCost = 0;
  let outSum = 0;
  let outCnt = 0;
  let obsMin = 0;

  for (const snap of valid) {
    const rZ1 = getRegimeEntry(snap, 'heating_z1');
    const rZ2 = getRegimeEntry(snap, 'heating_z2');
    const rBoth = getRegimeEntry(snap, 'heating_both');
    const rDhw = getRegimeEntry(snap, 'dhw');
    const rIdle = getRegimeEntry(snap, 'idle');

    z1Elec += rZ1?.elecKwh ?? 0;
    z1Min += rZ1?.minutes ?? 0;
    z1Cost += rZ1?.costEur ?? 0;

    z2Elec += rZ2?.elecKwh ?? 0;
    z2Min += rZ2?.minutes ?? 0;
    z2Cost += rZ2?.costEur ?? 0;

    bothElec += rBoth?.elecKwh ?? 0;
    bothMin += rBoth?.minutes ?? 0;
    bothCost += rBoth?.costEur ?? 0;

    dhwElec += rDhw?.elecKwh ?? 0;
    dhwMin += rDhw?.minutes ?? 0;
    dhwCost += rDhw?.costEur ?? 0;

    idleMin += rIdle?.minutes ?? 0;
    totalElec += snap.totalElecKwh;
    totalTherm += snap.totalThermalKwh;
    totalCost += snap.totalCostEur;
    obsMin += snap.observedMinutes;

    if (typeof snap.outdoorAvg === 'number' && Number.isFinite(snap.outdoorAvg)) {
      outSum += snap.outdoorAvg;
      outCnt += 1;
    }
  }

  return {
    z1ElecKwh: round2(z1Elec / n),
    z1Min: Math.round(z1Min / n),
    z1CostEur: round2(z1Cost / n),
    z2ElecKwh: round2(z2Elec / n),
    z2Min: Math.round(z2Min / n),
    z2CostEur: round2(z2Cost / n),
    bothElecKwh: round2(bothElec / n),
    bothMin: Math.round(bothMin / n),
    bothCostEur: round2(bothCost / n),
    dhwElecKwh: round2(dhwElec / n),
    dhwMin: Math.round(dhwMin / n),
    dhwCostEur: round2(dhwCost / n),
    idleMin: Math.round(idleMin / n),
    totalElecKwh: round2(totalElec / n),
    totalThermalKwh: round2(totalTherm / n),
    totalCostEur: round2(totalCost / n),
    avgCop: totalElec > 0.05 ? round2(totalTherm / totalElec) : 0,
    outdoorAvg: outCnt > 0 ? round1(outSum / outCnt) : null,
    observedHours: round1(obsMin / n / 60),
  };
}

function buildHourlySlotVectors(
  hourlyList: EnergyHistoryPoint[][],
  zoneStatsList: Array<ZoneStatsSnapshot | null | undefined>,
  fallbackOutTemp: number
): {
  hourlyObservedElec: number[];
  hourlyOutdoorTemp: number[];
  hourlyDhwElec: number[];
  hourlyZ1Share: number[];
  hourlyZ2Share: number[];
  hourlyBothShare: number[];
} {
  const elecSum = new Array<number>(24).fill(0);
  const elecCnt = new Array<number>(24).fill(0);
  const outSum = new Array<number>(24).fill(0);
  const outCnt = new Array<number>(24).fill(0);
  const dhwSum = new Array<number>(24).fill(0);
  const z1Sum = new Array<number>(24).fill(0);
  const z2Sum = new Array<number>(24).fill(0);
  const bothSum = new Array<number>(24).fill(0);
  const bdCnt = new Array<number>(24).fill(0);

  for (const hArr of hourlyList) {
    for (let i = 0; i < hArr.length; i++) {
      const pt = hArr[i];
      const h = Number.parseInt(pt.label, 10);
      const hr = Number.isFinite(h) ? ((h % 24) + 24) % 24 : i % 24;
      const tot = pt.elecPeakKwh + pt.elecOffPeakKwh;
      elecSum[hr] += tot;
      elecCnt[hr] += 1;
      if (typeof pt.avgOutdoorTemp === 'number' && Number.isFinite(pt.avgOutdoorTemp)) {
        outSum[hr] += pt.avgOutdoorTemp;
        outCnt[hr] += 1;
      }
    }
  }

  for (const zs of zoneStatsList) {
    if (!zs?.hourlyBreakdown) continue;
    for (const hb of zs.hourlyBreakdown) {
      const hr = ((hb.hour % 24) + 24) % 24;
      const tot = Math.max(0.01, hb.z1Kwh + hb.z2Kwh + hb.bothKwh + hb.dhwKwh);
      if (hb.totalKwh > 0.01) {
        dhwSum[hr] += hb.dhwKwh / tot;
        z1Sum[hr] += hb.z1Kwh / tot;
        z2Sum[hr] += hb.z2Kwh / tot;
        bothSum[hr] += hb.bothKwh / tot;
        bdCnt[hr] += 1;
      }
    }
  }

  const hourlyObservedElec = new Array<number>(24).fill(0);
  const hourlyOutdoorTemp = new Array<number>(24).fill(fallbackOutTemp);
  const hourlyDhwElec = new Array<number>(24).fill(0);
  const hourlyZ1Share = new Array<number>(24).fill(0.25);
  const hourlyZ2Share = new Array<number>(24).fill(0.2);
  const hourlyBothShare = new Array<number>(24).fill(0.55);

  // Fill average hourly pattern for missing future hours in today mode using past hours
  const validHours = elecSum.filter((_, idx) => elecCnt[idx] > 0 && elecSum[idx] > 0.01);
  const avgActiveHourElec =
    validHours.length > 0 ? validHours.reduce((a, b) => a + b, 0) / validHours.length : 1.1;

  for (let h = 0; h < 24; h++) {
    const rawElec = elecCnt[h] > 0 ? elecSum[h] / elecCnt[h] : avgActiveHourElec;
    hourlyObservedElec[h] = round2(rawElec);
    hourlyOutdoorTemp[h] =
      outCnt[h] > 0
        ? round1(outSum[h] / outCnt[h])
        : round1(fallbackOutTemp + Math.sin(((h - 7) / 24) * Math.PI * 2) * 1.8);

    if (bdCnt[h] > 0) {
      const dhwS = dhwSum[h] / bdCnt[h];
      const z1S = z1Sum[h] / bdCnt[h];
      const z2S = z2Sum[h] / bdCnt[h];
      const bS = bothSum[h] / bdCnt[h];
      hourlyDhwElec[h] = round2(rawElec * dhwS);
      const heatSum = Math.max(0.01, z1S + z2S + bS);
      hourlyZ1Share[h] = z1S / heatSum;
      hourlyZ2Share[h] = z2S / heatSum;
      hourlyBothShare[h] = bS / heatSum;
    } else {
      hourlyDhwElec[h] = 0;
      hourlyZ1Share[h] = 0.25;
      hourlyZ2Share[h] = 0.22;
      hourlyBothShare[h] = 0.53;
    }
  }

  return {
    hourlyObservedElec,
    hourlyOutdoorTemp,
    hourlyDhwElec,
    hourlyZ1Share,
    hourlyZ2Share,
    hourlyBothShare,
  };
}

/**
 * Calibrate the thermal & hydraulic response model directly from MELCloud telemetry and history.
 * Continuously refines Z1/Z2 load weights, outdoor temperature curves, COP, and morning reheat surge.
 */
export function buildOptimizerCalibration(params: {
  state: EcodanState;
  weekHistory?: DayZoneArchive[] | null;
  baseMode: OptimizerBaseMode;
  simulatedOutdoorAvg?: number | null;
}): OptimizerCalibration {
  const { state, weekHistory, baseMode, simulatedOutdoorAvg } = params;
  const validWeek = (weekHistory ?? []).filter(
    (d) =>
      d.zoneStats &&
      d.zoneStats.totalElecKwh > 0.5 &&
      d.hourlyHistory.some((h) => h.elecPeakKwh + h.elecOffPeakKwh > 0.05)
  );

  // Learn long-term parameters across all available real days
  const calibrationSnapshots =
    validWeek.length > 0
      ? validWeek.map((d) => d.zoneStats)
      : [state.yesterdayZoneStats, state.zoneStats];
  const longTermSummary = summarizeConsolidatedRegimes(calibrationSnapshots);

  let targetHourlyLists: EnergyHistoryPoint[][] = [];
  let targetStatsList: Array<ZoneStatsSnapshot | null | undefined> = [];
  let baseLabel = 'Hier (24h complètes)';

  if (baseMode === 'week_avg' && validWeek.length > 0) {
    targetHourlyLists = validWeek.map((d) => d.hourlyHistory);
    targetStatsList = validWeek.map((d) => d.zoneStats);
    baseLabel = `Moyenne ${validWeek.length} jours réels`;
  } else if (baseMode === 'today' && state.zoneStats && state.hourlyHistory.length > 0) {
    // Use completed elapsed hours + Yesterday fill for remaining hours if today is partial
    const yest = state.yesterdayHourlyHistory ?? [];
    const mergedToday = state.hourlyHistory.map((h, idx) => {
      const e = h.elecPeakKwh + h.elecOffPeakKwh;
      if (e > 0.01) return h;
      const fallback = yest[idx];
      return fallback && fallback.elecPeakKwh + fallback.elecOffPeakKwh > 0.01 ? fallback : h;
    });
    targetHourlyLists = [mergedToday];
    targetStatsList = [state.zoneStats ?? state.yesterdayZoneStats];
    baseLabel = 'Aujourd’hui (complété par tendance Hier)';
  } else if (state.yesterdayHourlyHistory && state.yesterdayHourlyHistory.length > 0) {
    targetHourlyLists = [state.yesterdayHourlyHistory];
    targetStatsList = [state.yesterdayZoneStats ?? state.zoneStats];
    baseLabel = 'Hier (24h réelles MELCloud)';
  } else {
    targetHourlyLists = [state.hourlyHistory];
    targetStatsList = [state.zoneStats];
    baseLabel = 'Journée courante';
  }

  const baseSummary = summarizeConsolidatedRegimes(targetStatsList) ?? longTermSummary;
  const vectors = buildHourlySlotVectors(
    targetHourlyLists,
    targetStatsList,
    state.telemetry.outdoorTemp
  );

  const rawAvgOut =
    vectors.hourlyOutdoorTemp.reduce((a, b) => a + b, 0) / vectors.hourlyOutdoorTemp.length;
  const rawMeasuredCop = clamp(
    baseSummary?.avgCop && baseSummary.avgCop > 1.2
      ? baseSummary.avgCop
      : state.telemetry.seasonalCop || 3.4,
    1.8,
    5.2
  );

  // Apply outdoor temperature weather scenario shift if requested
  const isOutdoorSimulated =
    typeof simulatedOutdoorAvg === 'number' &&
    Number.isFinite(simulatedOutdoorAvg) &&
    Math.abs(simulatedOutdoorAvg - rawAvgOut) >= 0.05;
  const outdoorShift = isOutdoorSimulated ? simulatedOutdoorAvg - rawAvgOut : 0;

  let effectiveAvgOut = rawAvgOut;
  let effectiveCop = rawMeasuredCop;
  if (isOutdoorSimulated) {
    const avgIndoorRef = 20.0;
    let copAcc = 0;
    for (let h = 0; h < 24; h++) {
      const tMeas = vectors.hourlyOutdoorTemp[h];
      const tSim = clamp(round1(tMeas + outdoorShift), -15, 22);
      vectors.hourlyOutdoorTemp[h] = tSim;

      const dhwH = Math.min(vectors.hourlyObservedElec[h], vectors.hourlyDhwElec[h]);
      const spaceH = Math.max(0, vectors.hourlyObservedElec[h] - dhwH);
      const dtMeas = Math.max(3.0, avgIndoorRef - tMeas);
      const dtSim = Math.max(1.2, avgIndoorRef - tSim);
      const loadRatio = tSim >= avgIndoorRef - 1.0 ? 0.15 : clamp(dtSim / dtMeas, 0.2, 2.5);
      // Zubadan COP drops ~2.2%/°C colder outdoor temp and gains ~2.0%/°C warmer outdoor temp
      const copFactor = clamp(1 + (tSim - tMeas) * 0.022, 0.62, 1.32);
      const simSpaceElec = spaceH * (loadRatio / copFactor);
      const simDhwElec = dhwH / clamp(1 + (tSim - tMeas) * 0.014, 0.72, 1.22);

      vectors.hourlyDhwElec[h] = round2(simDhwElec);
      vectors.hourlyObservedElec[h] = round2(simSpaceElec + simDhwElec);
      copAcc += clamp(rawMeasuredCop * copFactor, 1.6, 5.4);
    }
    effectiveAvgOut =
      vectors.hourlyOutdoorTemp.reduce((a, b) => a + b, 0) / vectors.hourlyOutdoorTemp.length;
    effectiveCop = copAcc / 24;
  }

  // Measure real Z1 vs Z2 hydraulic balance from active zones
  const z1ElecRef =
    (longTermSummary?.z1ElecKwh ?? 5) + (longTermSummary?.bothElecKwh ?? 15) * 0.76;
  const z2ElecRef =
    (longTermSummary?.z2ElecKwh ?? 4) + (longTermSummary?.bothElecKwh ?? 15) * 0.24;
  const totalHeatRef = Math.max(0.5, z1ElecRef + z2ElecRef);

  const z1WeightShare = clamp(z1ElecRef / totalHeatRef, 0.58, 0.85);
  const z2WeightShare = round2(1 - z1WeightShare);

  const totalDayElec = Math.max(1, baseSummary?.totalElecKwh ?? 25);
  const z2SoloShare = clamp((longTermSummary?.z2ElecKwh ?? 4) / totalDayElec, 0, 0.45);
  const dhwShare = clamp((longTermSummary?.dhwElecKwh ?? 2.5) / totalDayElec, 0, 0.4);

  // Measure actual morning recovery surge (06h-09h vs 00h-05h heating load)
  const nightElec =
    vectors.hourlyObservedElec.slice(0, 6).reduce((a, b) => a + b, 0) / 6;
  const morningElec =
    vectors.hourlyObservedElec.slice(6, 10).reduce((a, b) => a + b, 0) / 4;
  const morningSurgeFactor =
    nightElec > 0.15 ? clamp(morningElec / nightElec, 1.0, 2.3) : 1.35;

  const calDays = Math.max(
    validWeek.length,
    state.yesterdayZoneStats ? 2 : state.zoneStats ? 1 : 1
  );
  const calHours = Math.round(
    (validWeek.length > 0
      ? validWeek.reduce((acc, d) => acc + (d.zoneStats?.observedMinutes ?? 0) / 60, 0)
      : baseSummary?.observedHours ?? 24)
  );

  const isReal = state.connection.source !== 'simulation';
  const sourceLabel = isReal
    ? `Calibré sur ${calDays} jour(s) / ${calHours}h de relevés MELCloud réels`
    : `Calibré sur ${calDays} jour(s) de simulation locale`;

  return {
    baseMode,
    baseLabel,
    calibrationDays: calDays,
    calibrationHours: calHours,
    sourceLabel,
    outdoorAvg: round1(effectiveAvgOut),
    measuredOutdoorAvg: round1(rawAvgOut),
    isOutdoorSimulated,
    measuredCop: round2(effectiveCop),
    z1WeightShare: round2(z1WeightShare),
    z2WeightShare,
    z2SoloShare: round2(z2SoloShare),
    dhwShare: round2(dhwShare),
    morningSurgeFactor: round2(morningSurgeFactor),
    ...vectors,
  };
}

/**
 * Simulate one candidate SetpointProfile relative to the user's calibrated baseline profile.
 * Models:
 * 1. Degree-hour conductive thermal load ratio: (T_target - T_ext) / (T_base - T_ext)
 * 2. Night setback thermal mass carryover + morning reheat recovery & flow-temp COP penalty (~2.4%/°C)
 * 3. Single-radiator Zone 2 solo inefficiency penalty when Z2 target exceeds Z1 by >= 1.5°C
 * 4. Exact HP/HC hourly tariff weighting
 */
export function simulateVirtualScenario(params: {
  id: string;
  name: string;
  description: string;
  profile: SetpointProfile;
  baselineProfile: SetpointProfile;
  calibration: OptimizerCalibration;
  tariff: TariffConfig;
  baselineResult?: VirtualScenarioResult;
}): VirtualScenarioResult {
  const { id, name, description, profile, baselineProfile, calibration, tariff, baselineResult } =
    params;

  const baseZ1Drop = Math.max(0, baselineProfile.z1DayTemp - baselineProfile.z1NightTemp);
  const candZ1Drop = Math.max(0, profile.z1DayTemp - profile.z1NightTemp);
  const baseZ2Drop = Math.max(0, baselineProfile.z2DayTemp - baselineProfile.z2NightTemp);
  const candZ2Drop = Math.max(0, profile.z2DayTemp - profile.z2NightTemp);

  // Differential spread between Z2 and Z1 drives inefficient 1-radiator "Zone 2 seule" operation
  const baseSpreadDay = Math.max(0, baselineProfile.z2DayTemp - baselineProfile.z1DayTemp);
  const candSpreadDay = Math.max(0, profile.z2DayTemp - profile.z1DayTemp);
  const baseSpreadNight = Math.max(0, baselineProfile.z2NightTemp - baselineProfile.z1NightTemp);
  const candSpreadNight = Math.max(0, profile.z2NightTemp - profile.z1NightTemp);

  // Pass 1: Compute steady-state conductive demand shift per hour and total night energy delta
  interface Pass1Hour {
    h: number;
    obsElec: number;
    dhwH: number;
    spaceElec: number;
    tOut: number;
    isDay: boolean;
    isRecovery: boolean;
    baseZ1Target: number;
    baseZ2Target: number;
    candZ1Target: number;
    candZ2Target: number;
    z1HourFrac: number;
    z2HourFrac: number;
    z1ShareH: number;
    z2ShareH: number;
    bothShareH: number;
    z1ThermalRatio: number;
    z2ThermalRatio: number;
    spreadDelta: number;
  }

  const hoursPass1: Pass1Hour[] = [];
  let extraNightZ1ElecKwh = 0;
  let extraNightZ2ElecKwh = 0;
  let totalRecoveryZ1BaseElec = 0;
  let totalRecoveryZ2BaseElec = 0;

  for (let h = 0; h < 24; h++) {
    const obsElec = calibration.hourlyObservedElec[h] ?? 0;
    const dhwH = Math.min(obsElec, calibration.hourlyDhwElec[h] ?? 0);
    const spaceElec = Math.max(0, obsElec - dhwH);
    const tOut = calibration.hourlyOutdoorTemp[h] ?? calibration.outdoorAvg;

    const baseZ1DayFrac = getZoneDayFrac(
      h,
      baselineProfile.dayStartHour,
      baselineProfile.nightStartHour
    );
    const baseZ2DayFrac = getZoneDayFrac(
      h,
      baselineProfile.z2DayStartHour ?? baselineProfile.dayStartHour,
      baselineProfile.nightStartHour
    );
    const baseZ1Target =
      baselineProfile.z1NightTemp +
      (baselineProfile.z1DayTemp - baselineProfile.z1NightTemp) * baseZ1DayFrac;
    const baseZ2Target =
      baselineProfile.z2NightTemp +
      (baselineProfile.z2DayTemp - baselineProfile.z2NightTemp) * baseZ2DayFrac;

    const candZ1DayFrac = getZoneDayFrac(h, profile.dayStartHour, profile.nightStartHour);
    const candZ2DayFrac = getZoneDayFrac(
      h,
      profile.z2DayStartHour ?? profile.dayStartHour,
      profile.nightStartHour
    );
    const isDay = candZ1DayFrac >= 0.5 || candZ2DayFrac >= 0.5;
    const isRec = !isDay ? false : isRecoveryHour(h, profile);
    const candZ1Target =
      profile.z1NightTemp + (profile.z1DayTemp - profile.z1NightTemp) * candZ1DayFrac;
    const candZ2Target =
      profile.z2NightTemp + (profile.z2DayTemp - profile.z2NightTemp) * candZ2DayFrac;

    const dtBaseZ1 = Math.max(3.0, baseZ1Target - tOut);
    const dtCandZ1 = Math.max(3.0, candZ1Target - tOut);
    const dtBaseZ2 = Math.max(3.0, baseZ2Target - tOut);
    const dtCandZ2 = Math.max(3.0, candZ2Target - tOut);

    const z1ThermalRatio = 1 + (dtCandZ1 / dtBaseZ1 - 1) * 0.88;
    const z2ThermalRatio = 1 + (dtCandZ2 / dtBaseZ2 - 1) * 0.90;

    const z1ShareH = calibration.hourlyZ1Share[h] ?? 0.25;
    const z2ShareH = calibration.hourlyZ2Share[h] ?? 0.2;
    const bothShareH = calibration.hourlyBothShare[h] ?? 0.55;
    const z1HourFrac = clamp(z1ShareH + bothShareH * calibration.z1WeightShare, 0.25, 0.92);
    const z2HourFrac = 1 - z1HourFrac;

    const baseSpread = isDayHour(h, baselineProfile) ? baseSpreadDay : baseSpreadNight;
    const candSpread = isDay ? candSpreadDay : candSpreadNight;
    const spreadDelta = candSpread - baseSpread;

    if (!isDay) {
      extraNightZ1ElecKwh += spaceElec * z1HourFrac * (z1ThermalRatio - 1);
      extraNightZ2ElecKwh += spaceElec * z2HourFrac * (z2ThermalRatio - 1);
    } else if (isRec) {
      totalRecoveryZ1BaseElec += spaceElec * z1HourFrac;
      totalRecoveryZ2BaseElec += spaceElec * z2HourFrac;
    }

    hoursPass1.push({
      h,
      obsElec,
      dhwH,
      spaceElec,
      tOut,
      isDay,
      isRecovery: isRec,
      baseZ1Target,
      baseZ2Target,
      candZ1Target,
      candZ2Target,
      z1HourFrac,
      z2HourFrac,
      z1ShareH,
      z2ShareH,
      bothShareH,
      z1ThermalRatio,
      z2ThermalRatio,
      spreadDelta,
    });
  }

  // First-Law conservation: raising night temp stores heat overnight; at most ~62% of that extra
  // night heat offsets morning recovery (the remaining ~38% is lost through walls overnight).
  // Conversely, lowering night temp saves overnight but costs ~62% of that in morning reheat.
  const z1MorningCarryoverElec = -extraNightZ1ElecKwh * 0.62;
  const z2MorningCarryoverElec = -extraNightZ2ElecKwh * 0.55;

  let totalElec = 0;
  let totalTherm = 0;
  let totalCost = 0;

  let z1SoloElec = 0;
  let z2SoloElec = 0;
  let bothElec = 0;
  let dhwElec = 0;

  const hourlyComparison: VirtualScenarioHourlyPoint[] = [];

  for (const hp of hoursPass1) {
    const {
      h,
      obsElec,
      dhwH,
      spaceElec,
      tOut,
      isRecovery,
      baseZ1Target,
      baseZ2Target,
      candZ1Target,
      candZ2Target,
      z1HourFrac,
      z2HourFrac,
      z1ShareH,
      z2ShareH,
      bothShareH,
      z1ThermalRatio,
      z2ThermalRatio,
      spreadDelta,
    } = hp;

    let z1CarryoverKwh = 0;
    let z2CarryoverKwh = 0;
    let morningCopBonus = 1.0;

    if (isRecovery) {
      const z1RecShare =
        totalRecoveryZ1BaseElec > 0.05
          ? (spaceElec * z1HourFrac) / totalRecoveryZ1BaseElec
          : 0.5;
      const z2RecShare =
        totalRecoveryZ2BaseElec > 0.05
          ? (spaceElec * z2HourFrac) / totalRecoveryZ2BaseElec
          : 0.5;
      z1CarryoverKwh = z1MorningCarryoverElec * z1RecShare;
      z2CarryoverKwh = z2MorningCarryoverElec * z2RecShare;
      // Smaller night setback softens the peak water law flow temp during the 2h morning ramp (~1.0% COP/°C)
      const deltaDropZ1 = candZ1Drop - baseZ1Drop;
      morningCopBonus = clamp(1 - deltaDropZ1 * 0.01, 0.96, 1.03);
    }

    // Flow-temperature & single-radiator COP shift
    const meanTempShift =
      (candZ1Target - baseZ1Target) * z1HourFrac + (candZ2Target - baseZ2Target) * z2HourFrac;
    const copModFromTemp = clamp(1 - meanTempShift * 0.022, 0.87, 1.11);
    const soloPenaltyMod = clamp(
      1 - spreadDelta * (0.045 * z2ShareH + 0.015 * calibration.z2SoloShare),
      0.88,
      1.12
    );
    const combinedCopFactor = copModFromTemp * soloPenaltyMod;

    const baseZ1Space = spaceElec * z1HourFrac;
    const baseZ2Space = spaceElec * z2HourFrac;
    const candZ1Space = Math.max(0.02, (baseZ1Space * z1ThermalRatio + z1CarryoverKwh) / morningCopBonus);
    const candZ2Space = Math.max(0.02, baseZ2Space * z2ThermalRatio + z2CarryoverKwh);

    const candSpaceElec = Math.max(0, (candZ1Space + candZ2Space) / combinedCopFactor);

    // Rebalance regime split according to Z2-Z1 spread change
    const z2ShiftRatio = clamp(1 + spreadDelta * 0.28, 0.15, 1.85);
    const newZ2Solo = z2ShareH * z2ShiftRatio;
    const shiftedToBoth = z2ShareH - newZ2Solo;
    const newBoth = Math.max(0.05, bothShareH + shiftedToBoth * 0.65);
    const newZ1Solo = Math.max(0.05, z1ShareH + shiftedToBoth * 0.35);
    const normSum = Math.max(0.01, newZ1Solo + newZ2Solo + newBoth);

    z1SoloElec += candSpaceElec * (newZ1Solo / normSum);
    z2SoloElec += candSpaceElec * (newZ2Solo / normSum);
    bothElec += candSpaceElec * (newBoth / normSum);
    dhwElec += dhwH;

    const candTotalElec = candSpaceElec + dhwH;
    const { price } = computeCurrentPrice(tariff, h);
    const candCost = candTotalElec * price;
    const baseCost = obsElec * price;

    const hourCop = clamp(
      calibration.measuredCop *
        combinedCopFactor *
        (1 + (tOut - calibration.outdoorAvg) * 0.018),
      1.7,
      5.2
    );

    totalElec += candTotalElec;
    totalTherm += candSpaceElec * hourCop + dhwH * Math.max(2.1, hourCop - 0.65);
    totalCost += candCost;

    const baseElecPoint = baselineResult?.hourlyComparison[h]?.scenarioElecKwh ?? obsElec;
    const baseCostPoint = baselineResult?.hourlyComparison[h]?.scenarioCostEur ?? baseCost;

    hourlyComparison.push({
      hour: h,
      label: `${String(h).padStart(2, '0')}h`,
      baselineElecKwh: round2(baseElecPoint),
      scenarioElecKwh: round2(candTotalElec),
      baselineCostEur: round2(baseCostPoint),
      scenarioCostEur: round2(candCost),
    });
  }

  const dailyElecKwh = round2(totalElec);
  const dailyThermalKwh = round2(totalTherm);
  const dailyCostEur = round2(totalCost);
  const avgCop = totalElec > 0.05 ? round2(totalTherm / totalElec) : calibration.measuredCop;

  const refElec = baselineResult ? baselineResult.dailyElecKwh : dailyElecKwh;
  const refCost = baselineResult ? baselineResult.dailyCostEur : dailyCostEur;
  const deltaElecKwh = round2(dailyElecKwh - refElec);
  const deltaCostEur = round2(dailyCostEur - refCost);
  const deltaPct = refElec > 0.1 ? round1((deltaElecKwh / refElec) * 100) : 0;

  const sumTot = Math.max(0.01, z1SoloElec + z2SoloElec + bothElec + dhwElec);
  const spreadReduction = Math.max(0, baseSpreadDay - candSpreadDay + (baseSpreadNight - candSpreadNight) * 0.5);
  const setbackSmoothing = Math.max(0, baseZ1Drop - candZ1Drop);
  const shortCycleGainPct = clamp(
    Math.round(spreadReduction * 16 + setbackSmoothing * 6 - Math.max(0, candSpreadDay - baseSpreadDay) * 14),
    -30,
    65
  );

  const z2SpreadReduced = candSpreadDay < baseSpreadDay - 0.2 || candSpreadNight < baseSpreadNight - 0.2;
  const z1NightRaised = profile.z1NightTemp > baselineProfile.z1NightTemp + 0.1;

  const isBaseTariff = tariff.plan === 'base';
  const baseUnitPrice = tariff.basePriceEur || tariff.currentPriceEurPerKwh || 0.2516;
  const seasonEur = Math.round(Math.abs(deltaCostEur) * 150);

  let advice = 'Réglage de référence actuellement actif sur votre pompe à chaleur.';
  if (id !== 'baseline') {
    if (deltaCostEur <= -0.04) {
      advice = z2SpreadReduced
        ? `Économie estimée de ${Math.abs(deltaCostEur).toFixed(2)} €/j (${Math.abs(deltaElecKwh).toFixed(1)} kWh/j · ~${seasonEur} €/saison) grâce à moins de cycles isolés en Zone 2.`
        : `Économie estimée de ${Math.abs(deltaCostEur).toFixed(2)} €/j (${Math.abs(deltaElecKwh).toFixed(1)} kWh/j · ~${seasonEur} €/saison) grâce à une consigne moyenne plus basse et un meilleur COP.`;
    } else if (deltaCostEur >= 0.04) {
      advice = z1NightRaised && !z2SpreadReduced
        ? isBaseTariff
          ? `Surcoût de +${deltaCostEur.toFixed(2)} €/j (+${deltaElecKwh.toFixed(1)} kWh/j · ~+${seasonEur} €/saison) : en Tarif Base (${baseUnitPrice.toFixed(4)} €/kWh 24h/24), le maintien plus chaud la nuit augmente les déperditions.`
          : `Surcoût de +${deltaCostEur.toFixed(2)} €/j (+${deltaElecKwh.toFixed(1)} kWh/j) : le maintien nocturne plus chaud (HC) compense une partie du pic à 06h, mais augmente la déperdition sur 8h.`
        : `Surcoût estimé de +${deltaCostEur.toFixed(2)} €/j (+${deltaElecKwh.toFixed(1)} kWh/j · ~+${seasonEur} €/saison) lié à une température moyenne intérieure plus élevée.`;
    } else {
      advice = z1NightRaised
        ? isBaseTariff
          ? `Bilan quasi neutre (${deltaCostEur >= 0 ? '+' : ''}${deltaCostEur.toFixed(2)} €/j) : en Tarif Base 24h/24, la baisse de relance matinale compense la chauffe nocturne.`
          : `Bilan quasi neutre (${deltaCostEur >= 0 ? '+' : ''}${deltaCostEur.toFixed(2)} €/j) : l’énergie ajoutée la nuit en Heures Creuses réduit la pointe de relance matinale.`
        : `Impact quasi neutre (${deltaCostEur >= 0 ? '+' : ''}${deltaCostEur.toFixed(2)} €/j), avec plus de stabilité hydraulique.`;
    }
  }

  return {
    id,
    name,
    description,
    profile,
    dailyElecKwh,
    dailyThermalKwh,
    dailyCostEur,
    avgCop,
    deltaElecKwh,
    deltaCostEur,
    deltaPct,
    monthlyCostEur: round2(dailyCostEur * 30),
    heatingSeasonSavingsEur: round2(-deltaCostEur * 150),
    z1SoloPct: round1((z1SoloElec / sumTot) * 100),
    z2SoloPct: round1((z2SoloElec / sumTot) * 100),
    bothPct: round1((bothElec / sumTot) * 100),
    dhwPct: round1((dhwElec / sumTot) * 100),
    estimatedShortCyclesReductionPct: shortCycleGainPct,
    hourlyComparison,
    advice,
  };
}

export function buildPresetScenarios(params: {
  baselineProfile: SetpointProfile;
  customProfile: SetpointProfile;
  customName?: string;
  savedScenarios?: SavedCustomScenario[];
  calibration: OptimizerCalibration;
  tariff: TariffConfig;
}): VirtualScenarioResult[] {
  const { baselineProfile, customProfile, customName, savedScenarios, calibration, tariff } = params;

  const baseline = simulateVirtualScenario({
    id: 'baseline',
    name: 'Réglage actuel (Référence)',
    description: `Z1 ${baselineProfile.z1DayTemp.toFixed(1)}° / ${baselineProfile.z1NightTemp.toFixed(1)}° · Z2 ${baselineProfile.z2DayTemp.toFixed(1)}° / ${baselineProfile.z2NightTemp.toFixed(1)}°`,
    profile: baselineProfile,
    baselineProfile,
    calibration,
    tariff,
  });

  const defs: Array<{
    id: string;
    name: string;
    description: string;
    profile: SetpointProfile;
    isCustomSaved?: boolean;
  }> = [
    {
      id: 'z2_always_22',
      name: 'Zone 2 toujours à 22 °C',
      description: `Z1 ${baselineProfile.z1DayTemp.toFixed(1)}°/${baselineProfile.z1NightTemp.toFixed(1)}° · Z2 22.0° jour & nuit`,
      profile: {
        ...baselineProfile,
        z2DayTemp: 22.0,
        z2NightTemp: 22.0,
      },
    },
    {
      id: 'z2_always_21',
      name: 'Zone 2 toujours à 21 °C',
      description: `Z1 ${baselineProfile.z1DayTemp.toFixed(1)}°/${baselineProfile.z1NightTemp.toFixed(1)}° · Z2 21.0° jour & nuit`,
      profile: {
        ...baselineProfile,
        z2DayTemp: 21.0,
        z2NightTemp: 21.0,
      },
    },
    {
      id: 'z1_night_19_z2_21',
      name: 'Zone 1 à 19 °C nuit + Z2 21 °C',
      description: `Réduit la relance 06h–09h (Z1 ${baselineProfile.z1DayTemp.toFixed(1)}°/19.0° · Z2 21.0°/20.5°)`,
      profile: {
        ...baselineProfile,
        z1NightTemp: 19.0,
        z2DayTemp: 21.0,
        z2NightTemp: 20.5,
      },
    },
    {
      id: 'equalized_20_19',
      name: 'Zones 1 & 2 alignées (20° / 19°)',
      description: 'Supprime les cycles isolés sur 1 radiateur en synchronisant Z1 et Z2',
      profile: {
        ...baselineProfile,
        z1DayTemp: 20.0,
        z1NightTemp: 19.0,
        z2DayTemp: 20.0,
        z2NightTemp: 19.0,
      },
    },
    ...(savedScenarios ?? []).map((sc) => ({
      id: sc.id,
      name: sc.name,
      description: `Perso enregistré · Z1 ${sc.profile.z1DayTemp.toFixed(1)}°/${sc.profile.z1NightTemp.toFixed(1)}° · Z2 ${sc.profile.z2DayTemp.toFixed(1)}°/${sc.profile.z2NightTemp.toFixed(1)}°`,
      profile: sc.profile,
      isCustomSaved: true,
    })),
    {
      id: 'custom',
      name: customName?.trim() ? `Test en direct : ${customName.trim()}` : 'Mon test en direct',
      description: `Z1 ${customProfile.z1DayTemp.toFixed(1)}°/${customProfile.z1NightTemp.toFixed(1)}° · Z2 ${customProfile.z2DayTemp.toFixed(1)}°/${customProfile.z2NightTemp.toFixed(1)}°`,
      profile: customProfile,
    },
  ];

  return [
    baseline,
    ...defs.map((d) => ({
      ...simulateVirtualScenario({
        id: d.id,
        name: d.name,
        description: d.description,
        profile: d.profile,
        baselineProfile,
        calibration,
        tariff,
        baselineResult: baseline,
      }),
      isCustomSaved: d.isCustomSaved,
    })),
  ];
}

export function buildAnticipationInsights(params: {
  calibration: OptimizerCalibration;
  scenarios: VirtualScenarioResult[];
  baselineProfile: SetpointProfile;
  tariff: TariffConfig;
  summary: ConsolidatedRegimeBreakdown | null;
}): AnticipationInsight[] {
  const { calibration, scenarios, baselineProfile, tariff, summary } = params;
  const insights: AnticipationInsight[] = [];

  const isBaseTariff = tariff.plan === 'base';
  const unitPrice =
    (isBaseTariff ? tariff.basePriceEur : tariff.currentPriceEurPerKwh) || 0.2516;

  const baseline = scenarios[0];
  const z2Min = summary?.z2Min ?? 0;
  const z2Hours = z2Min / 60;
  const z2_21 = scenarios.find((s) => s.id === 'z2_always_21');
  const eq = scenarios.find((s) => s.id === 'equalized_20_19');

  // Simulate pure Z1 night = 19.0°C (without altering Z2) and global -0.5°C setpoint shift
  const simZ1Night19 = simulateVirtualScenario({
    id: '_insight_z1_19',
    name: 'Z1 19 °C nuit',
    description: '',
    profile: { ...baselineProfile, z1NightTemp: 19.0 },
    baselineProfile,
    calibration,
    tariff,
    baselineResult: baseline,
  });

  const simMinusHalf = simulateVirtualScenario({
    id: '_insight_minus_half',
    name: '-0.5 °C global',
    description: '',
    profile: {
      ...baselineProfile,
      z1DayTemp: round1(baselineProfile.z1DayTemp - 0.5),
      z1NightTemp: round1(baselineProfile.z1NightTemp - 0.5),
      z2DayTemp: round1(baselineProfile.z2DayTemp - 0.5),
      z2NightTemp: round1(baselineProfile.z2NightTemp - 0.5),
    },
    baselineProfile,
    calibration,
    tariff,
    baselineResult: baseline,
  });

  const fmtGainBadge = (deltaCostEur: number, deltaKwh: number) => {
    const season = Math.round(Math.abs(deltaCostEur) * 150);
    if (deltaCostEur <= -0.02) {
      return `Gagne ${Math.abs(deltaCostEur).toFixed(2)} €/j (~${season} €/saison · ${deltaKwh.toFixed(1)} kWh/j)`;
    }
    if (deltaCostEur >= 0.02) {
      return `Coûte +${deltaCostEur.toFixed(2)} €/j (~+${season} €/saison · +${deltaKwh.toFixed(1)} kWh/j)`;
    }
    return `Neutre (~0.00 €/j)`;
  };

  // 1. Zone 2 isolated 1-radiator runs
  const z2Best =
    eq && z2_21
      ? eq.deltaCostEur < z2_21.deltaCostEur
        ? eq
        : z2_21
      : eq ?? z2_21;

  if (z2Hours >= 1.2 || calibration.z2SoloShare >= 0.1) {
    const z2Kwh = summary?.z2ElecKwh ?? 0;
    const z2Cost = summary?.z2CostEur ?? z2Kwh * unitPrice;
    const gainEq = eq ? Math.abs(Math.min(0, eq.deltaCostEur)) : 0;
    const gainZ2_21 = z2_21 ? Math.abs(Math.min(0, z2_21.deltaCostEur)) : 0;
    insights.push({
      id: 'z2-solo',
      category: 'z2_solo',
      title: 'Zone 2 seule (1 radiateur) face à la Zubadan 14 kW',
      summary: `Salon Suz a fonctionné seul ${z2Hours.toFixed(1)} h (${z2Kwh.toFixed(1)} kWh · ${z2Cost.toFixed(2)} €/j, soit ${(calibration.z2SoloShare * 100).toFixed(0)}% de l’élec). Passer Z2 à 21 °C économise ${gainZ2_21.toFixed(2)} €/j (~${Math.round(gainZ2_21 * 150)} €/saison) et l’aligner sur Z1 économise ${gainEq.toFixed(2)} €/j (~${Math.round(gainEq * 150)} €/saison).`,
      impactLabel: z2Best ? fmtGainBadge(z2Best.deltaCostEur, z2Best.deltaElecKwh) : 'Cycles Z2',
      tone: 'warning',
    });
  } else {
    insights.push({
      id: 'z2-solo',
      category: 'z2_solo',
      title: 'Équilibre hydraulique Zone 1 / Zone 2 maîtrisé',
      summary: `La part de Zone 2 seule reste faible (${z2Hours.toFixed(1)} h). Les 16 radiateurs de Zone 1 absorbent l’essentiel de la puissance, évitant les cycles courts coûteux.`,
      impactLabel: z2_21 ? fmtGainBadge(z2_21.deltaCostEur, z2_21.deltaElecKwh) : 'Équilibré',
      tone: 'positive',
    });
  }

  // 2. Night setback & morning cold-hour surge (100% Base-tariff aware!)
  const setback = baselineProfile.z1DayTemp - baselineProfile.z1NightTemp;
  const morningColdOut = Math.min(...calibration.hourlyOutdoorTemp.slice(4, 9));
  const afternoonMaxOut = Math.max(...calibration.hourlyOutdoorTemp.slice(12, 17));
  insights.push({
    id: 'night-setback',
    category: 'night_setback',
    title: `Relance matinale à ${formatHourHalf(baselineProfile.dayStartHour)} (air ext. ${morningColdOut.toFixed(1)} °C)`,
    summary: isBaseTariff
      ? `En Tarif Base (${unitPrice.toFixed(4)} €/kWh 24h/24), décaler vers la nuit n’apporte pas de gain tarifaire. ${
          calibration.morningSurgeFactor > 1.05
            ? `Mais la relance à ${formatHourHalf(baselineProfile.dayStartHour)} génère un pic ×${calibration.morningSurgeFactor.toFixed(2)} au moment le plus froid (${morningColdOut.toFixed(1)} °C).`
            : `La relance de ${formatHourHalf(baselineProfile.dayStartHour)} intervient au moment le plus froid (${morningColdOut.toFixed(1)} °C ext).`
        } Passer Z1 à 19.0 °C la nuit (${simZ1Night19.deltaCostEur <= 0 ? 'économie' : 'surcoût'} ${Math.abs(simZ1Night19.deltaCostEur).toFixed(2)} €/j) lisse la température d’eau.`
      : `La relance de ${formatHourHalf(baselineProfile.dayStartHour)}–09h génère un pic ×${calibration.morningSurgeFactor.toFixed(2)} en Heures Pleines. Tester 19.0 °C la nuit ou anticiper de 30 min en Heures Creuses réduit l’appel HP.`,
    impactLabel: `Z1 19 °C nuit : ${fmtGainBadge(simZ1Night19.deltaCostEur, simZ1Night19.deltaElecKwh)}`,
    tone: calibration.morningSurgeFactor >= 1.35 && setback >= 1.2 ? 'warning' : 'neutral',
  });

  // 3. Primary lever in Tarif Base vs HP/HC
  if (isBaseTariff) {
    const halfGain = Math.max(0, -simMinusHalf.deltaCostEur);
    const halfKwh = Math.max(0, -simMinusHalf.deltaElecKwh);
    insights.push({
      id: 'curve-tuning',
      category: 'curve_tuning',
      title: 'Piste n°1 en Tarif Base : -0.5 °C global (ou -1.5 °C sur loi d’eau)',
      summary: `Votre kWh coûtant ${unitPrice.toFixed(4)} € à toute heure, seul le volume de kWh consommés compte. Baisser les consignes de 0.5 °C (ou adoucir la loi d’eau de 1.5 °C) réduit les déperditions et améliore le COP de +1.1%, économisant ${halfKwh.toFixed(1)} kWh/j.`,
      impactLabel: `Gagne ${halfGain.toFixed(2)} €/j (~${Math.round(halfGain * 150)} €/saison)`,
      tone: 'positive',
    });
  } else {
    const preheatStart = (tariff.hcEndHour + 23) % 24;
    const hcRatioPct = Math.round((1 - tariff.hcPriceEur / Math.max(0.01, tariff.hpPriceEur)) * 100);
    insights.push({
      id: 'tariff-hc',
      category: 'tariff_hc',
      title: 'Anticipation Heures Creuses avant la relance matin',
      summary: `Vos HC s’achèvent à ${String(tariff.hcEndHour).padStart(
        2,
        '0'
      )}h00 (${tariff.hcPriceEur.toFixed(3)} €/kWh vs ${tariff.hpPriceEur.toFixed(
        3
      )} €/kWh en HP). Démarrer la remontée Z1 dès ${String(preheatStart).padStart(
        2,
        '0'
      )}h00 en HC réduit la facture du pic HP matinal.`,
      impactLabel: `Écart HP/HC ${hcRatioPct}%`,
      tone: 'positive',
    });
  }

  // 4. ECS timing: warm afternoon COP vs cold morning air (quantified!)
  const dhwKwh = summary?.dhwElecKwh ?? 0;
  const refDhwKwh = dhwKwh > 0.2 ? dhwKwh : 2.4;
  const dtWarm = Math.max(2.0, afternoonMaxOut - morningColdOut);
  const ecsCopGainFrac = clamp(dtWarm * 0.022, 0.05, 0.14);
  const ecsSavedKwh = round2(refDhwKwh * ecsCopGainFrac);
  const ecsSavedEur = round2(ecsSavedKwh * unitPrice);
  const ecsSeasonEur = Math.round(ecsSavedEur * 150);

  insights.push({
    id: 'ecs-timing',
    category: 'ecs_timing',
    title: isBaseTariff
      ? 'Chauffer l’ECS l’après-midi (13h30–16h) plutôt qu’à l’aube'
      : 'Créneau ECS & récupération par T° extérieure',
    summary: isBaseTariff
      ? `En Tarif Base (prix unique 24h/24), évitez la charge ballon au petit matin (${morningColdOut.toFixed(1)} °C). Programmer l’ECS vers 14h–16h (${afternoonMaxOut.toFixed(1)} °C ext, +${dtWarm.toFixed(1)} °C) augmente le COP d’environ ${Math.round(ecsCopGainFrac * 100)}%${dhwKwh > 0.2 ? ` sur vos ${dhwKwh.toFixed(1)} kWh/j d’ECS` : ' (estimé sur 2.4 kWh/j)'}.`
      : `L’ECS consomme en moyenne ${dhwKwh.toFixed(2)} kWh/j (${Math.round(summary?.dhwMin ?? 0)} min). Programmer la charge en fin de nuit HC (${String(
          (tariff.hcEndHour + 22) % 24
        ).padStart(2, '0')}h–${String(tariff.hcEndHour).padStart(2, '0')}h) ou l’après-midi doux maximise le COP ballon.`,
    impactLabel: `Gagne ${ecsSavedEur.toFixed(2)} €/j (~${ecsSeasonEur} €/saison · -${ecsSavedKwh.toFixed(2)} kWh/j)`,
    tone: 'positive',
  });

  return insights;
}
