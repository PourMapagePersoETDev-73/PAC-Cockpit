import {
  ComputedDay,
  DayEntry,
  DerivedTtcTariffInfo,
  EntriesMap,
  FieldKey,
  GoalPeriod,
  KPI,
  MonthlySummary,
  PacModel,
  ReferenceData,
  TrajectoryPoint,
  VerdictType,
} from '../types/pac.ts';
import { FIELDS } from '../data/initialData.ts';

export function parseIsoDate(iso: string): { y: number; m: number; d: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

export function toIso(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function addDaysIso(iso: string, delta: number): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  const dt = new Date(Date.UTC(p.y, p.m - 1, p.d + delta));
  return toIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function diffDaysIso(startIso: string, endIso: string): number {
  const a = parseIsoDate(startIso);
  const b = parseIsoDate(endIso);
  if (!a || !b) return 0;
  const msA = Date.UTC(a.y, a.m - 1, a.d);
  const msB = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((msB - msA) / 86400000);
}

export function edateIso(iso: string, months: number): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  const totalMonths = p.y * 12 + (p.m - 1) + months;
  const y = Math.floor(totalMonths / 12);
  const m = (totalMonths % 12) + 1;
  const maxD = daysInMonth(y, m);
  return toIso(y, m, Math.min(p.d, maxD));
}

export function todayIso(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '01';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function yesterdayIso(): string {
  return addDaysIso(todayIso(), -1);
}

export function fmtDateFr(iso: string): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}/${p.y}`;
}

export function fmtShortDateFr(iso: string): string {
  const p = parseIsoDate(iso);
  if (!p) return iso;
  return `${String(p.d).padStart(2, '0')}/${String(p.m).padStart(2, '0')}`;
}

export function fmtMonthFr(y: number, m: number): string {
  return `${String(m).padStart(2, '0')}/${y}`;
}

export function frNum(x: number | null | undefined, n = 2, signed = false): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '–';
  const absFormatted = Math.abs(x).toLocaleString('fr-FR', {
    minimumFractionDigits: n,
    maximumFractionDigits: n,
  });
  if (signed) {
    if (x > 0) return `+${absFormatted}`;
    if (x < 0) return `-${absFormatted}`;
  } else if (x < 0) {
    return `-${absFormatted}`;
  }
  return absFormatted;
}

export function parseFrFloat(v: unknown): number | null {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim().replace(/\s+/g, '').replace(',', '.');
  if (!s) return null;
  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

export function toDateIso(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return toIso(v.getFullYear(), v.getMonth() + 1, v.getDate());
  }
  if (typeof v === 'number' && Number.isFinite(v) && v > 20000 && v < 80000) {
    const ms = Date.UTC(1899, 11, 30) + Math.round(v) * 86400000;
    const dt = new Date(ms);
    return toIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }
  if (typeof v === 'string') {
    const s = v.trim();
    const frMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (frMatch) {
      return toIso(Number(frMatch[3]), Number(frMatch[2]), Number(frMatch[1]));
    }
    const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
    if (isoMatch) {
      return toIso(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    }
  }
  return null;
}

export function mergeEntries(
  base: EntriesMap,
  incoming: EntriesMap,
  overwrite = false
): EntriesMap {
  const out: EntriesMap = {};
  for (const [k, v] of Object.entries(base)) {
    out[k] = { ...v };
  }
  for (const [k, v] of Object.entries(incoming)) {
    const cur: Partial<DayEntry> = out[k] ? { ...out[k] } : {};
    for (const f of FIELDS) {
      const val = v[f];
      if (val !== null && val !== undefined && (overwrite || cur[f] === null || cur[f] === undefined)) {
        (cur as Record<FieldKey, unknown>)[f] = val;
      } else if (!(f in cur)) {
        (cur as Record<FieldKey, unknown>)[f] = val ?? null;
      }
    }
    out[k] = cur as DayEntry;
  }
  return out;
}

/**
 * Calcule automatiquement le prix réel TTC du kWh (EDF Tarif de Base) à partir des
 * journées saisies (EDF € TTC - abonnement fixe €/j) / EDF kWh.
 */
export function deriveRealTtcTariff(
  entries: EntriesMap,
  aboDailyTtc = 0.96,
  fallbackKwhPrice = 0.1846
): DerivedTtcTariffInfo {
  const safeAbo = Number.isFinite(aboDailyTtc) && aboDailyTtc >= 0 ? aboDailyTtc : 0.96;
  const pairs: Array<{ date: string; kwh: number; eur: number }> = [];

  for (const date of Object.keys(entries).sort()) {
    const e = entries[date];
    if (
      e &&
      e.edf_kwh !== null &&
      e.edf_eur !== null &&
      Number.isFinite(e.edf_kwh) &&
      Number.isFinite(e.edf_eur) &&
      e.edf_kwh >= 2 &&
      e.edf_eur > 0.2
    ) {
      pairs.push({ date, kwh: e.edf_kwh, eur: e.edf_eur });
    }
  }

  if (pairs.length === 0) {
    return {
      aboDailyTtc: safeAbo,
      kwhPriceTtc: fallbackKwhPrice,
      latestKwhPriceTtc: null,
      minKwhPriceTtc: null,
      maxKwhPriceTtc: null,
      sampleCount: 0,
      latestDate: null,
      autoCalibratedBoth: false,
    };
  }

  const recentPairs = pairs.slice(-20);
  const round4 = (n: number) => Math.round(n * 10000) / 10000;
  const round2 = (n: number) => Math.round(n * 100) / 100;

  let calibratedAbo = safeAbo;
  let regressedSlope: number | null = null;
  let autoCalibratedBoth = false;

  // Prefer the most recent 14 days for 2-parameter fit (captures current contract & month abo)
  const fitSlice = pairs.slice(-14);
  if (fitSlice.length >= 5) {
    const kwhs = fitSlice.map((p) => p.kwh);
    const spread = Math.max(...kwhs) - Math.min(...kwhs);
    if (spread >= 6) {
      const n = fitSlice.length;
      const mx = fitSlice.reduce((s, p) => s + p.kwh, 0) / n;
      const my = fitSlice.reduce((s, p) => s + p.eur, 0) / n;
      const num = fitSlice.reduce((s, p) => s + (p.kwh - mx) * (p.eur - my), 0);
      const den = fitSlice.reduce((s, p) => s + (p.kwh - mx) ** 2, 0);
      if (den > 0) {
        const slope = num / den;
        const intercept = my - slope * mx;
        const meanAbsErr =
          fitSlice.reduce((s, p) => s + Math.abs(p.kwh * slope + intercept - p.eur), 0) / n;
        if (slope >= 0.08 && slope <= 0.8 && intercept >= 0.1 && intercept <= 4.0 && meanAbsErr <= 0.12) {
          calibratedAbo = round2(intercept);
          regressedSlope = round4(slope);
          autoCalibratedBoth = true;
        }
      }
    }
  }

  const rows = recentPairs
    .map((p) => ({
      date: p.date,
      rate: (p.eur - calibratedAbo) / p.kwh,
    }))
    .filter((r) => r.rate > 0.05 && r.rate < 1.2);

  if (rows.length === 0) {
    return {
      aboDailyTtc: calibratedAbo,
      kwhPriceTtc: regressedSlope ?? fallbackKwhPrice,
      latestKwhPriceTtc: null,
      minKwhPriceTtc: null,
      maxKwhPriceTtc: null,
      sampleCount: 0,
      latestDate: null,
      autoCalibratedBoth,
    };
  }

  const sortedRates = rows.map((r) => r.rate).sort((a, b) => a - b);
  const median = sortedRates[Math.floor(sortedRates.length / 2)];
  const latest = rows[rows.length - 1];

  return {
    aboDailyTtc: calibratedAbo,
    kwhPriceTtc: regressedSlope ?? round4(median),
    latestKwhPriceTtc: round4(latest.rate),
    minKwhPriceTtc: round4(sortedRates[0]),
    maxKwhPriceTtc: round4(sortedRates[sortedRates.length - 1]),
    sampleCount: rows.length,
    latestDate: latest.date,
    autoCalibratedBoth,
  };
}

function mean(xs: number[]): number | null {
  if (!xs.length) return null;
  let sum = 0;
  for (const x of xs) sum += x;
  return sum / xs.length;
}

export function winAvg(series: Record<string, number>, centerIso: string, w: number): number | null {
  const vals: number[] = [];
  for (let i = -w; i <= w; i++) {
    const c = addDaysIso(centerIso, i);
    if (c in series && Number.isFinite(series[c])) {
      vals.push(series[c]);
    }
  }
  return mean(vals);
}

export function heatingYear(iso: string): [string, string] {
  const p = parseIsoDate(iso);
  if (!p) return ['2026-09-15', '2027-09-14'];
  const y = p.m > 9 || (p.m === 9 && p.d >= 15) ? p.y : p.y - 1;
  return [toIso(y, 9, 15), toIso(y + 1, 9, 14)];
}

export function computeDay(ref: ReferenceData, dIso: string, e: DayEntry): ComputedDay {
  const P = ref.params;
  const w = Math.round(P.fen);
  let depense: number | null = null;
  if (e.edf_eur !== null && e.edf_eur !== undefined) {
    depense = e.edf_eur;
  } else if (e.edf_kwh !== null && e.edf_kwh !== undefined) {
    depense = e.edf_kwh * P.pe + P.abo;
  }

  const cop =
    e.pac_prod !== null && e.pac_conso !== null && e.pac_conso > 0
      ? e.pac_prod / e.pac_conso
      : null;

  const hors_pac =
    e.edf_kwh !== null && e.pac_conso !== null ? e.edf_kwh - e.pac_conso : null;

  const elec_k: (number | null)[] = [];
  const tot_k: (number | null)[] = [];
  for (const k of [1, 2, 3]) {
    const c = edateIso(dIso, -12 * k);
    const el = winAvg(ref.enedis, c, w);
    const gz = winAvg(ref.gaz, c, w);
    elec_k.push(el);
    tot_k.push(
      el !== null && gz !== null ? el * P.pe + P.abo + gz * P.pg + P.abg : null
    );
  }

  const n1_real = ref.n1_total[edateIso(dIso, -12)] ?? null;
  const refs: [number | null, number | null, number | null] = [
    n1_real !== null ? n1_real : tot_k[0],
    tot_k[1],
    tot_k[2],
  ];

  if (refs[0] === null && ref.year_n1) {
    const p = parseIsoDate(dIso);
    if (p) {
      const order = [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9];
      const idx = order.indexOf(p.m);
      if (idx >= 0) {
        const g = ref.year_n1.gaz[idx];
        const el = ref.year_n1.elec[idx];
        if (g !== null && el !== null) {
          refs[0] = (g + el) / daysInMonth(p.y, p.m);
        }
      }
    }
  }

  const ok = refs.filter((x): x is number => x !== null);
  const oke = elec_k.filter((x): x is number => x !== null);
  const ref_n1 = refs[0];
  const ref_mean = mean(ok);
  const elec_ref_kwh = mean(oke);

  const pooled: number[] = [];
  for (const k of [1, 2, 3]) {
    const base = edateIso(dIso, -12 * k);
    for (let i = -w; i <= w; i++) {
      const c = addDaysIso(base, i);
      if (c in ref.meteo) pooled.push(ref.meteo[c]);
    }
  }
  const temp_ref = mean(pooled);

  const eco_n1 = depense !== null && ref_n1 !== null ? ref_n1 - depense : null;
  const benef_n1 = eco_n1 !== null && ref_n1 ? 1 - depense! / ref_n1 : null;
  const eco_mean = depense !== null && ref_mean !== null ? ref_mean - depense : null;
  const benef_mean = eco_mean !== null && ref_mean ? 1 - depense! / ref_mean : null;

  const base = benef_mean !== null ? benef_mean : benef_n1;
  let verdict: VerdictType = '';
  if (base !== null) {
    if (base > P.tol) verdict = "Moins cher que d'habitude";
    else if (base < -P.tol) verdict = "Plus cher que d'habitude";
    else verdict = 'Dans la moyenne';
  }

  return {
    date: dIso,
    entry: e,
    depense,
    total: depense,
    cop,
    hors_pac,
    refs,
    ref_n1,
    ref_mean,
    elec_ref_kwh,
    temp_ref,
    eco_n1,
    benef_n1,
    eco_mean,
    benef_mean,
    verdict,
    cumul: null,
  };
}

const EMPTY_DAY_ENTRY: DayEntry = {
  temp: null,
  pac_conso: null,
  pac_prod: null,
  cop_aff: null,
  edf_kwh: null,
  edf_eur: null,
  gaz_kwh: null,
  remarque: null,
};

export interface DayHistoricalReference {
  date: string;
  n1Date: string;
  computed: ComputedDay;
  n1TotalEur: number | null;
  n1TotalIsExact: boolean;
  n1ElecKwh: number | null;
  n1GazKwh: number | null;
  n1Temp: number | null;
  targetEur: number | null;
}

export function getDayHistoricalReference(
  ref: ReferenceData,
  dIso: string
): DayHistoricalReference {
  const n1Date = edateIso(dIso, -12);
  const computed = computeDay(ref, dIso, EMPTY_DAY_ENTRY);
  const exactTotal = ref.n1_total[n1Date];
  const n1TotalIsExact =
    exactTotal !== undefined && exactTotal !== null && Number.isFinite(exactTotal);
  const n1TotalEur = n1TotalIsExact ? exactTotal : computed.ref_n1;
  const exactElec = ref.enedis[n1Date];
  const n1ElecKwh =
    exactElec !== undefined && exactElec !== null && Number.isFinite(exactElec)
      ? exactElec
      : null;
  const exactGaz = ref.gaz[n1Date];
  const n1GazKwh =
    exactGaz !== undefined && exactGaz !== null && Number.isFinite(exactGaz)
      ? exactGaz
      : null;
  const exactTemp = ref.meteo[n1Date];
  const n1Temp =
    exactTemp !== undefined && exactTemp !== null && Number.isFinite(exactTemp)
      ? exactTemp
      : null;

  const baselineEur = n1TotalEur ?? computed.ref_mean;
  const targetEur =
    baselineEur !== null ? baselineEur * (1 - ref.params.obj_pct) : null;

  return {
    date: dIso,
    n1Date,
    computed,
    n1TotalEur,
    n1TotalIsExact,
    n1ElecKwh,
    n1GazKwh,
    n1Temp,
    targetEur,
  };
}

export function n1ForCurve(ref: ReferenceData, dIso: string): number | null {
  const v = ref.n1_total[edateIso(dIso, -12)];
  if (v !== undefined && v !== null) return v;
  const yn = ref.year_n1;
  const p = parseIsoDate(dIso);
  if (yn && p) {
    const order = [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const idx = order.indexOf(p.m);
    if (idx >= 0) {
      const g = yn.gaz[idx];
      const e = yn.elec[idx];
      if (g !== null && e !== null) {
        return (g + e) / daysInMonth(p.y, p.m);
      }
    }
  }
  const P = ref.params;
  const w = Math.round(P.fen);
  const c = edateIso(dIso, -12);
  const el = winAvg(ref.enedis, c, w);
  const gz = winAvg(ref.gaz, c, w);
  return el !== null && gz !== null ? el * P.pe + P.abo + gz * P.pg + P.abg : null;
}

export function buildModel(ref: ReferenceData, entries: EntriesMap): PacModel {
  const P = ref.params;
  const sortedKeys = Object.keys(entries).sort();
  const days = sortedKeys.map((k) => computeDay(ref, k, entries[k]));
  const dj = days.filter((r) => r.depense !== null);
  const last = dj.length ? dj[dj.length - 1] : null;
  const [hy0, hy1] = heatingYear(last ? last.date : todayIso());
  const hy = dj.filter((r) => r.date >= hy0 && r.date <= hy1);
  const elig = hy.filter((r) => r.eco_n1 !== null);

  let cum = 0;
  for (const r of elig) {
    cum += r.eco_n1!;
    r.cumul = cum;
  }

  const lastParsed = last ? parseIsoDate(last.date) : null;
  const em = lastParsed
    ? elig.filter((r) => {
        const p = parseIsoDate(r.date);
        return p && p.y === lastParsed.y && p.m === lastParsed.m;
      })
    : [];
  const lastday = last && last.eco_n1 !== null ? last : null;

  const groups = new Map<string, { y: number; m: number; rs: ComputedDay[] }>();
  for (const r of hy) {
    const p = parseIsoDate(r.date);
    if (!p) continue;
    const key = `${p.y}-${String(p.m).padStart(2, '0')}`;
    if (!groups.has(key)) groups.set(key, { y: p.y, m: p.m, rs: [] });
    groups.get(key)!.rs.push(r);
  }

  const months: MonthlySummary[] = [];
  for (const { y, m, rs } of Array.from(groups.values()).sort((a, b) =>
    a.y !== b.y ? a.y - b.y : a.m - b.m
  )) {
    const allN1 = rs.every((x) => x.ref_n1 !== null);
    const allMean = rs.every((x) => x.ref_mean !== null);
    const n1 = allN1 ? rs.reduce((s, x) => s + x.ref_n1!, 0) : null;
    const mm = allMean ? rs.reduce((s, x) => s + x.ref_mean!, 0) : null;
    const reel = rs.reduce((s, x) => s + x.depense!, 0);

    const both = rs.filter(
      (x) => x.entry.pac_conso !== null && x.entry.pac_prod !== null
    );
    const conso = both.reduce((s, x) => s + (x.entry.pac_conso || 0), 0);
    const prod = both.reduce((s, x) => s + (x.entry.pac_prod || 0), 0);

    const jm = daysInMonth(y, m);
    const jmPrec = daysInMonth(y - 1, m);
    let n1FullSum = 0;
    let hasFull = true;
    for (let d = 1; d <= jmPrec; d++) {
      const v = ref.n1_total[toIso(y - 1, m, d)];
      if (v === undefined || v === null) {
        hasFull = false;
        break;
      }
      n1FullSum += v;
    }

    months.push({
      label: fmtMonthFr(y, m),
      y,
      m,
      jours: rs.length,
      jours_mois: jm,
      partiel: rs.length < jm,
      ref_n1_full: hasFull ? n1FullSum : null,
      reel,
      total: reel,
      ref_n1: n1,
      ref_mean: mm,
      eco: n1 !== null ? n1 - reel : null,
      pct_n1: n1 ? 1 - reel / n1 : null,
      cop: conso > 0 ? prod / conso : null,
    });
  }

  const traj: TrajectoryPoint[] = [];
  const entered = new Map<string, ComputedDay>();
  for (const r of hy) entered.set(r.date, r);
  const lastD = last ? last.date : null;
  const firstD = hy.length ? hy[0].date : null;
  const totalDays = diffDaysIso(hy0, hy1);

  let cn = 0;
  let cr = 0;
  for (let i = 0; i <= totalDays; i++) {
    const d = addDaysIso(hy0, i);
    const n1d =
      lastD && d <= lastD
        ? ref.n1_total[edateIso(d, -12)] ?? n1ForCurve(ref, d)
        : n1ForCurve(ref, d);

    if (lastD && d <= lastD) {
      const r = entered.get(d);
      if (r && n1d !== null && r.depense !== null) {
        cn += n1d;
        cr += r.depense;
      } else if (r && n1d === null && r.depense !== null) {
        cr += r.depense;
      }
    } else if (n1d !== null) {
      cn += n1d;
    }

    traj.push({
      date: d,
      n1: cn,
      obj: cn * (1 - P.obj_pct),
      reel: firstD && lastD && firstD <= d && d <= lastD ? cr : null,
    });
  }

  const cops = days
    .filter((r) => r.cop !== null && r.date >= P.start)
    .map((r) => r.cop!);

  const kpi: KPI = {
    jours: hy.length,
    hy0,
    hy1,
    eco_cumul: elig.length ? cum : null,
    eco_mois: em.length ? em.reduce((s, r) => s + r.eco_n1!, 0) : null,
    eco_jour: lastday ? lastday.eco_n1 : null,
    benef_cumul: mean(elig.map((r) => r.benef_n1!).filter((x) => x !== null)),
    benef_mois: mean(em.map((r) => r.benef_n1!).filter((x) => x !== null)),
    benef_jour: lastday ? lastday.benef_n1 : null,
    obj_eur: P.obj_eur,
    obj_pct: P.obj_pct,
    cop_moyen: mean(cops),
    cop_rentab: P.pe / (P.pg / P.rend),
    cop_cible: P.cop_cible,
    mois: months.length ? months[months.length - 1] : null,
  };

  return {
    days,
    hy_days: hy,
    months,
    kpi,
    last,
    params: P,
    year_n1: ref.year_n1,
    traj,
  };
}

export function parseEcsCycles(remarque: string | null | undefined): string | null {
  if (!remarque) return null;
  const m = /cycles?\s*ecs\s*:\s*([0-9+]+)/i.exec(remarque);
  if (m) return m[1];
  if (/^\d+$/.test(remarque.trim())) return remarque.trim();
  return null;
}

export function hasN1References(ref: ReferenceData): boolean {
  return (
    Object.keys(ref.n1_total).length > 0 ||
    Object.keys(ref.enedis).length > 0 ||
    ref.year_n1 !== null
  );
}

export interface ThermalModel {
  sampleSize: number;
  baseEurPerDay: number;
  slopeEurPerDju: number;
  djuBase: number;
  copMild: number | null;
  copCool: number | null;
}

export interface PeriodBudgetAnalysis {
  period: GoalPeriod;
  periodLabel: string;
  daysEnteredEur: number;
  totalPeriodDays: number;
  actualEur: number;
  n1SameDaysEur: number | null;
  n1SameDaysMatchedActualEur: number | null;
  n1FullPeriodEur: number | null;
  savingsSameDaysEur: number | null;
  savingsSameDaysPct: number | null;
  avgTempActual: number | null;
  avgTempRef: number | null;
  deltaTemp: number | null;
  djuActualSum: number | null;
  djuRefSum: number | null;
  climateNormalizedEur: number | null;
  climateNormalizedSavingsEur: number | null;
  climateNormalizedSavingsPct: number | null;
  projectedEur: number | null;
  projectionMethod: 'meteo' | 'saison_n1' | 'prorata' | null;
  projectionHint: string | null;
  recommendedBudgetEur: number | null;
  thermalModel: ThermalModel | null;
}

const DJU_BASE_C = 18;

function djuOf(tempC: number): number {
  return Math.max(0, DJU_BASE_C - tempC);
}

function refTempForDay(ref: ReferenceData, dIso: string): number | null {
  const w = Math.round(ref.params.fen);
  const pooled: number[] = [];
  for (const k of [1, 2, 3]) {
    const base = edateIso(dIso, -12 * k);
    for (let i = -w; i <= w; i++) {
      const c = addDaysIso(base, i);
      if (c in ref.meteo && Number.isFinite(ref.meteo[c])) {
        pooled.push(ref.meteo[c]);
      }
    }
  }
  return mean(pooled);
}

export function fitThermalModel(days: ComputedDay[], ref: ReferenceData): ThermalModel | null {
  const valid = days.filter(
    (d) =>
      d.entry.temp !== null &&
      d.depense !== null &&
      Number.isFinite(d.entry.temp) &&
      Number.isFinite(d.depense)
  );

  const copMildList = days
    .filter((d) => d.entry.temp !== null && d.entry.temp >= 12 && d.cop !== null)
    .map((d) => d.cop!);
  const copCoolList = days
    .filter((d) => d.entry.temp !== null && d.entry.temp < 12 && d.cop !== null)
    .map((d) => d.cop!);

  if (valid.length < 6) {
    return null;
  }

  const xs = valid.map((d) => djuOf(d.entry.temp!));
  const ys = valid.map((d) => d.depense!);
  const meanX = mean(xs)!;
  const meanY = mean(ys)!;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX;
    sxx += dx * dx;
    sxy += dx * (ys[i] - meanY);
  }

  const horsPacEst = days
    .filter((d) => d.hors_pac !== null && d.hors_pac >= 0)
    .map((d) => d.hors_pac! * ref.params.pe + ref.params.abo);
  const warmDaysSpend = valid
    .filter((d) => d.entry.temp! >= 17)
    .map((d) => d.depense!);
  const fallbackBase =
    mean(horsPacEst) ??
    mean(warmDaysSpend) ??
    Math.min(meanY * 0.6, Math.min(...ys));
  const clampedFallbackBase = Math.max(0.5, Math.min(meanY * 0.85, fallbackBase));

  let slope = sxx > 4 ? sxy / sxx : 0;
  let intercept = meanY - slope * meanX;

  if (slope <= 0.05 || intercept < 0.2) {
    intercept = clampedFallbackBase;
    slope = meanX > 0.4 ? Math.max(0.05, (meanY - intercept) / meanX) : 0.25;
  }

  return {
    sampleSize: valid.length,
    baseEurPerDay: Math.max(0, intercept),
    slopeEurPerDju: Math.max(0.05, Math.min(4.5, slope)),
    djuBase: DJU_BASE_C,
    copMild: mean(copMildList),
    copCool: mean(copCoolList),
  };
}

export function analyzePeriodBudget(
  model: PacModel,
  ref: ReferenceData,
  period: GoalPeriod,
  selectedYm: string
): PeriodBudgetAnalysis {
  const k = model.kpi;
  const thermalModel = fitThermalModel(model.days, ref);

  let scopeDays: ComputedDay[] = [];
  let periodDates: string[] = [];
  let periodLabel = '';

  if (period === 'annual') {
    scopeDays = model.days.filter((d) => d.date >= k.hy0 && d.date <= k.hy1);
    const total = diffDaysIso(k.hy0, k.hy1) + 1;
    for (let i = 0; i < total; i++) {
      periodDates.push(addDaysIso(k.hy0, i));
    }
    periodLabel = `${fmtDateFr(k.hy0)} – ${fmtDateFr(k.hy1)}`;
  } else {
    scopeDays = model.days.filter((d) => d.date.startsWith(selectedYm));
    const [yStr, mStr] = selectedYm.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    if (y && m) {
      const dim = daysInMonth(y, m);
      for (let day = 1; day <= dim; day++) {
        periodDates.push(toIso(y, m, day));
      }
      periodLabel = `${String(m).padStart(2, '0')}/${y}`;
    } else {
      periodLabel = selectedYm;
    }
  }

  const totalPeriodDays = periodDates.length || (period === 'annual' ? 365 : 30);
  const daysWithSpend = scopeDays.filter((d) => d.depense !== null);
  const spendByDate = new Map<string, ComputedDay>();
  for (const d of daysWithSpend) spendByDate.set(d.date, d);

  const actualEur = daysWithSpend.reduce((s, d) => s + d.depense!, 0);

  const matchedN1 = daysWithSpend.filter((d) => d.ref_n1 !== null);
  const n1SameDaysEur =
    matchedN1.length > 0 ? matchedN1.reduce((s, d) => s + d.ref_n1!, 0) : null;
  const n1SameDaysMatchedActualEur =
    matchedN1.length > 0 ? matchedN1.reduce((s, d) => s + d.depense!, 0) : null;

  const savingsSameDaysEur =
    n1SameDaysEur !== null && n1SameDaysMatchedActualEur !== null
      ? n1SameDaysEur - n1SameDaysMatchedActualEur
      : null;
  const savingsSameDaysPct =
    n1SameDaysEur !== null && n1SameDaysEur > 0 && n1SameDaysMatchedActualEur !== null
      ? 1 - n1SameDaysMatchedActualEur / n1SameDaysEur
      : null;

  let n1FullSum = 0;
  let n1FullCount = 0;
  for (const dIso of periodDates) {
    const v = n1ForCurve(ref, dIso);
    if (v !== null && Number.isFinite(v)) {
      n1FullSum += v;
      n1FullCount += 1;
    }
  }
  const hasFullN1 =
    period === 'annual'
      ? n1FullCount >= 300
      : periodDates.length > 0 && n1FullCount === periodDates.length;
  const n1FullPeriodEur = hasFullN1 ? n1FullSum : null;

  const recommendedBudgetEur =
    n1FullPeriodEur !== null
      ? Math.max(1, Math.round(n1FullPeriodEur * (1 - k.obj_pct)))
      : null;

  const tempDays = scopeDays.filter((d) => d.entry.temp !== null);
  const avgTempActual = tempDays.length
    ? mean(tempDays.map((d) => d.entry.temp!))
    : null;

  const tempPairs = scopeDays.filter(
    (d) => d.entry.temp !== null && d.temp_ref !== null
  );
  const avgTempRef = tempPairs.length
    ? mean(tempPairs.map((d) => d.temp_ref!))
    : null;
  const avgTempActualPairs = tempPairs.length
    ? mean(tempPairs.map((d) => d.entry.temp!))
    : null;
  const deltaTemp =
    avgTempActualPairs !== null && avgTempRef !== null
      ? avgTempActualPairs - avgTempRef
      : null;

  const djuActualSum = tempPairs.length
    ? tempPairs.reduce((s, d) => s + djuOf(d.entry.temp!), 0)
    : null;
  const djuRefSum = tempPairs.length
    ? tempPairs.reduce((s, d) => s + djuOf(d.temp_ref!), 0)
    : null;

  let climateNormalizedEur: number | null = null;
  let climateNormalizedSavingsEur: number | null = null;
  let climateNormalizedSavingsPct: number | null = null;

  if (tempPairs.length >= 3 && daysWithSpend.length > 0 && thermalModel) {
    let normTotal = 0;
    let normMatched = 0;
    let pairSpendCount = 0;

    for (const d of daysWithSpend) {
      let adj = d.depense!;
      if (d.entry.temp !== null && d.temp_ref !== null) {
        pairSpendCount += 1;
        const deltaDju = djuOf(d.temp_ref) - djuOf(d.entry.temp);
        adj = Math.max(0.5, d.depense! + thermalModel.slopeEurPerDju * deltaDju);
      }
      normTotal += adj;
      if (d.ref_n1 !== null) {
        normMatched += adj;
      }
    }

    if (pairSpendCount >= 3) {
      climateNormalizedEur = normTotal;
      if (n1SameDaysEur !== null && n1SameDaysEur > 0) {
        climateNormalizedSavingsEur = n1SameDaysEur - normMatched;
        climateNormalizedSavingsPct = 1 - normMatched / n1SameDaysEur;
      }
    }
  }

  let projectedEur: number | null = null;
  let projectionMethod: PeriodBudgetAnalysis['projectionMethod'] = null;
  let projectionHint: string | null = null;

  if (daysWithSpend.length > 0) {
    const missingDates = periodDates.filter((dIso) => !spendByDate.has(dIso));

    if (missingDates.length === 0) {
      projectedEur = actualEur;
      projectionMethod = n1FullPeriodEur !== null ? 'saison_n1' : 'prorata';
      projectionHint = 'Période complète saisie';
    } else if (
      period === 'annual' &&
      n1FullPeriodEur !== null &&
      n1SameDaysEur !== null &&
      n1SameDaysEur > 0 &&
      n1SameDaysMatchedActualEur !== null
    ) {
      const ratioVsN1 = n1SameDaysMatchedActualEur / n1SameDaysEur;
      const remainingN1 = Math.max(0, n1FullPeriodEur - n1SameDaysEur);
      projectedEur = actualEur + remainingN1 * ratioVsN1;
      projectionMethod = 'saison_n1';
      projectionHint =
        "Basée sur la courbe saisonnière N-1 (intègre le poids réel de l'hiver)";
    } else if (period === 'monthly' && thermalModel) {
      let missingEst = 0;
      let meteoHits = 0;
      for (const dIso of missingDates) {
        const tRef = refTempForDay(ref, dIso);
        if (tRef !== null) {
          meteoHits += 1;
          missingEst +=
            thermalModel.baseEurPerDay +
            thermalModel.slopeEurPerDju * djuOf(tRef);
        }
      }
      if (meteoHits >= Math.max(1, Math.floor(missingDates.length * 0.6))) {
        const avgMissingEst = missingEst / meteoHits;
        projectedEur = actualEur + avgMissingEst * missingDates.length;
        projectionMethod = 'meteo';
        projectionHint =
          'Extrapolée avec votre sensibilité €/DJU et les températures historiques';
      } else if (
        n1FullPeriodEur !== null &&
        n1SameDaysEur !== null &&
        n1SameDaysEur > 0 &&
        n1SameDaysMatchedActualEur !== null
      ) {
        const ratioVsN1 = n1SameDaysMatchedActualEur / n1SameDaysEur;
        const remainingN1 = Math.max(0, n1FullPeriodEur - n1SameDaysEur);
        projectedEur = actualEur + remainingN1 * ratioVsN1;
        projectionMethod = 'saison_n1';
        projectionHint = 'Extrapolée selon le profil N-1 des jours restants du mois';
      } else {
        projectedEur = (actualEur / daysWithSpend.length) * totalPeriodDays;
        projectionMethod = 'prorata';
        projectionHint =
          'Prorata du rythme journalier (importez N-1/météo pour affiner)';
      }
    } else if (
      n1FullPeriodEur !== null &&
      n1SameDaysEur !== null &&
      n1SameDaysEur > 0 &&
      n1SameDaysMatchedActualEur !== null
    ) {
      const ratioVsN1 = n1SameDaysMatchedActualEur / n1SameDaysEur;
      const remainingN1 = Math.max(0, n1FullPeriodEur - n1SameDaysEur);
      projectedEur = actualEur + remainingN1 * ratioVsN1;
      projectionMethod = 'saison_n1';
      projectionHint = 'Extrapolée selon le profil saisonnier N-1';
    } else {
      projectedEur = (actualEur / daysWithSpend.length) * totalPeriodDays;
      projectionMethod = 'prorata';
      projectionHint =
        period === 'annual'
          ? "Prorata brut (l'hiver pèse plus lourd — importez N-1 pour extrapoler par saison)"
          : 'Prorata du rythme actuel sur le mois';
    }
  }

  return {
    period,
    periodLabel,
    daysEnteredEur: daysWithSpend.length,
    totalPeriodDays,
    actualEur,
    n1SameDaysEur,
    n1SameDaysMatchedActualEur,
    n1FullPeriodEur,
    savingsSameDaysEur,
    savingsSameDaysPct,
    avgTempActual,
    avgTempRef,
    deltaTemp,
    djuActualSum,
    djuRefSum,
    climateNormalizedEur,
    climateNormalizedSavingsEur,
    climateNormalizedSavingsPct,
    projectedEur,
    projectionMethod,
    projectionHint,
    recommendedBudgetEur,
    thermalModel,
  };
}

export function getLatestEnteredDate(entries: EntriesMap): string | null {
  const keys = Object.keys(entries).sort();
  if (!keys.length) return null;
  for (let i = keys.length - 1; i >= 0; i--) {
    const e = entries[keys[i]];
    if (
      e &&
      ((e.edf_kwh !== null && e.edf_kwh !== undefined) ||
        (e.edf_eur !== null && e.edf_eur !== undefined))
    ) {
      return keys[i];
    }
  }
  for (let i = keys.length - 1; i >= 0; i--) {
    const e = entries[keys[i]];
    if (
      e &&
      FIELDS.some((k) => e[k] !== null && e[k] !== undefined && e[k] !== '')
    ) {
      return keys[i];
    }
  }
  return keys[keys.length - 1];
}

export interface DayExtraAnalysis {
  ready: boolean;
  reason?: string;
  tempToday: number | null;
  depenseToday: number | null;
  aboTtc: number;
  varTodayEur: number | null;
  effectiveKwhRate: number | null;
  histMatchedEur: number | null;
  histMatchedCount: number;
  histMatchedAvgTemp: number | null;
  histMatchedLabel: string | null;
  histMatchedSource: 'N-1' | 'avant PAC' | null;
  n1RefEur: number | null;
  tempN1Ref: number | null;
  n1AdjustedEur: number | null;
  extrapSourceLabel: string | null;
}

interface PrePacArchivePoint {
  date: string;
  temp: number;
  cost: number;
  gazKwh: number | null;
  isN1: boolean;
  isHeated: boolean;
}

function buildPrePacArchive(
  ref: ReferenceData,
  anchorDate: string,
  safeAbo: number
): {
  histPoints: PrePacArchivePoint[];
  n1Points: PrePacArchivePoint[];
  warmBaseEur: number;
  ecsGazKwh: number;
  minPrePacFloor: number;
} {
  const P = ref.params;
  const n1Start = P.start ? edateIso(P.start, -12) : addDaysIso(anchorDate, -365);
  const rawRows: Array<{
    date: string;
    temp: number;
    n1Cost: number | null;
    rawCost: number | null;
    gazKwh: number | null;
    isN1: boolean;
  }> = [];
  const deltas: number[] = [];

  for (const [dIso, t] of Object.entries(ref.meteo)) {
    if (!Number.isFinite(t)) continue;
    if (P.start && dIso >= P.start) continue;

    const n1Cost =
      dIso in ref.n1_total && Number.isFinite(ref.n1_total[dIso])
        ? ref.n1_total[dIso]
        : null;
    const rawCost =
      dIso in ref.enedis &&
      dIso in ref.gaz &&
      Number.isFinite(ref.enedis[dIso]) &&
      Number.isFinite(ref.gaz[dIso])
        ? ref.enedis[dIso] * P.pe + P.abo + ref.gaz[dIso] * P.pg + P.abg
        : null;

    if (n1Cost === null && rawCost === null) continue;

    const gazKwh =
      dIso in ref.gaz && Number.isFinite(ref.gaz[dIso]) ? ref.gaz[dIso] : null;
    const isN1 = P.start ? dIso >= n1Start && dIso < P.start : dIso in ref.n1_total;

    if (isN1 && n1Cost !== null && rawCost !== null) {
      deltas.push(n1Cost - rawCost);
    }
    rawRows.push({ date: dIso, temp: t, n1Cost, rawCost, gazKwh, isN1 });
  }

  let n1TariffDelta = 0;
  if (deltas.length >= 10) {
    const sorted = [...deltas].sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    if (Math.abs(med) > 0.05 && Math.abs(med) < 5) {
      n1TariffDelta = med;
    }
  }

  const minPrePacFloor = safeAbo + P.abg;
  const prelim = rawRows.map((r) => ({
    date: r.date,
    temp: r.temp,
    cost:
      r.n1Cost !== null
        ? r.n1Cost
        : Math.max(minPrePacFloor, r.rawCost! + n1TariffDelta),
    gazKwh: r.gazKwh,
    isN1: r.isN1,
  }));

  const n1Prelim = prelim.filter((p) => p.isN1);
  const basePool = n1Prelim.length >= 20 ? n1Prelim : prelim;
  const warmPool = basePool.filter((p) => p.temp >= 18.0);
  const warmCostsSorted = warmPool.map((p) => p.cost).sort((a, b) => a - b);
  const warmBaseEur = warmCostsSorted.length
    ? warmCostsSorted[Math.floor(warmCostsSorted.length / 2)]
    : minPrePacFloor + 2.5;

  const warmGazSorted = warmPool
    .filter((p) => p.gazKwh !== null)
    .map((p) => p.gazKwh!)
    .sort((a, b) => a - b);
  const ecsGazKwh = warmGazSorted.length
    ? warmGazSorted[Math.floor(warmGazSorted.length / 2)]
    : 2.0;

  const histPoints: PrePacArchivePoint[] = prelim.map((p) => {
    let isHeated = false;
    if (p.temp <= 9.0) {
      isHeated = true;
    } else if (p.temp <= 16.5) {
      if (p.gazKwh !== null) {
        isHeated = p.gazKwh > Math.max(4.5, ecsGazKwh + 2.5);
      } else {
        const m = Number(p.date.slice(5, 7));
        if (m >= 6 && m <= 8) isHeated = false;
        else if (m === 5 || m === 9) isHeated = p.cost > warmBaseEur + 1.2;
        else isHeated = true;
      }
    }
    return { ...p, isHeated };
  });

  return {
    histPoints,
    n1Points: histPoints.filter((p) => p.isN1),
    warmBaseEur,
    ecsGazKwh,
    minPrePacFloor,
  };
}

export function computeDayExtra(
  ref: ReferenceData,
  _model: PacModel,
  selectedDate: string,
  entry: DayEntry | undefined,
  computed: ComputedDay | null,
  aboTtc = 0.96
): DayExtraAnalysis {
  const safeAbo = Number.isFinite(aboTtc) && aboTtc >= 0 ? aboTtc : 0.96;
  const tempToday = entry?.temp ?? null;
  const depenseToday = computed?.depense ?? null;

  if (tempToday === null || depenseToday === null) {
    return {
      ready: false,
      reason:
        depenseToday === null
          ? 'Renseignez la consommation ou dépense EDF du jour pour afficher Extra.'
          : 'Renseignez la température extérieure du jour pour comparer à température équivalente.',
      tempToday,
      depenseToday,
      aboTtc: safeAbo,
      varTodayEur: null,
      effectiveKwhRate: null,
      histMatchedEur: null,
      histMatchedCount: 0,
      histMatchedAvgTemp: null,
      histMatchedLabel: null,
      histMatchedSource: null,
      n1RefEur: null,
      tempN1Ref: null,
      n1AdjustedEur: null,
      extrapSourceLabel: null,
    };
  }

  const P = ref.params;
  const varTodayEur = Math.max(0, depenseToday - safeAbo);
  const effectiveKwhRate =
    entry?.edf_kwh !== null && entry?.edf_kwh !== undefined && entry.edf_kwh > 0
      ? varTodayEur / entry.edf_kwh
      : null;

  const { histPoints, n1Points, minPrePacFloor } = buildPrePacArchive(
    ref,
    selectedDate,
    safeAbo
  );

  const filterPool = (pool: PrePacArchivePoint[]) => {
    if (tempToday > 16.5) return pool;
    const heated = pool.filter((p) => p.isHeated);
    return heated.length >= 6 ? heated : pool;
  };
  const n1MatchPool = filterPool(n1Points);
  const allMatchPool = filterPool(histPoints);

  const c1 = edateIso(selectedDate, -12);
  const pickClosest = (pool: PrePacArchivePoint[], tolerances: number[]) => {
    for (const tol of tolerances) {
      const hits = pool.filter((p) => Math.abs(p.temp - tempToday) <= tol);
      if (hits.length > 0) return hits;
    }
    if (pool.length === 0) return [];
    const sorted = [...pool].sort((a, b) => {
      const dt = Math.abs(a.temp - tempToday) - Math.abs(b.temp - tempToday);
      if (Math.abs(dt) > 1e-6) return dt;
      return Math.abs(diffDaysIso(c1, a.date)) - Math.abs(diffDaysIso(c1, b.date));
    });
    return [sorted[0]];
  };

  let matched = n1MatchPool.filter((p) => Math.abs(p.temp - tempToday) <= 0.5);
  let histMatchedSource: 'N-1' | 'avant PAC' | null = matched.length > 0 ? 'N-1' : null;
  if (matched.length < 2) {
    const allTight = allMatchPool.filter((p) => Math.abs(p.temp - tempToday) <= 0.5);
    if (allTight.length >= 2) {
      matched = allTight;
      histMatchedSource = 'avant PAC';
    }
  }
  if (matched.length === 0) {
    matched = pickClosest(n1MatchPool, [0.8, 1.2]);
    histMatchedSource = matched.length > 0 ? 'N-1' : null;
  }
  if (matched.length === 0) {
    matched = pickClosest(allMatchPool, [0.8, 1.5]);
    histMatchedSource = matched.length > 0 ? 'avant PAC' : null;
  }

  const histMatchedEur = matched.length ? mean(matched.map((p) => p.cost)) : null;
  const histMatchedAvgTemp = matched.length ? mean(matched.map((p) => p.temp)) : null;
  const histMatchedCount = matched.length;
  let histMatchedLabel: string | null = null;
  if (matched.length === 1 && histMatchedSource) {
    histMatchedLabel = `Journée ${histMatchedSource} du ${fmtDateFr(matched[0].date)} (${frNum(matched[0].temp, 1)} °C)`;
  } else if (matched.length > 1 && histMatchedSource) {
    histMatchedLabel = `Moy. de ${matched.length} j ${histMatchedSource} à ~${frNum(histMatchedAvgTemp, 1)} °C`;
  }

  const n1ColdCount = n1Points.filter((p) => p.temp <= 4).length;
  const slopePoolBase =
    n1Points.length >= 30 && n1ColdCount >= 6 ? n1Points : histPoints;
  const slopePoolHeated = slopePoolBase.filter((p) => p.temp > 16.5 || p.isHeated);
  const slopePool = slopePoolHeated.length >= 20 ? slopePoolHeated : slopePoolBase;

  let histBase: number | null = null;
  let histSlopePerDju: number | null = null;
  if (slopePool.length >= 8) {
    const xs = slopePool.map((p) => djuOf(p.temp));
    const ys = slopePool.map((p) => p.cost);
    const meanX = mean(xs)!;
    const meanY = mean(ys)!;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - meanX;
      sxx += dx * dx;
      sxy += dx * (ys[i] - meanY);
    }
    if (sxx > 4) {
      const slope = sxy / sxx;
      if (slope > 0.02) {
        histSlopePerDju = Math.min(5, slope);
        histBase = Math.max(0, meanY - histSlopePerDju * meanX);
      }
    }
  }

  const w = Math.round(P.fen);
  const tempN1Ref =
    winAvg(ref.meteo, c1, w) ??
    (c1 in ref.meteo && Number.isFinite(ref.meteo[c1]) ? ref.meteo[c1] : null) ??
    computed?.temp_ref ??
    null;

  const n1RefEur = computed?.ref_n1 ?? null;
  const djuToday = djuOf(tempToday);

  let n1AdjustedEur: number | null = null;
  let extrapSourceLabel: string | null = null;
  if (n1RefEur !== null && tempN1Ref !== null && histSlopePerDju !== null) {
    n1AdjustedEur = Math.max(
      minPrePacFloor,
      n1RefEur + histSlopePerDju * (djuToday - djuOf(tempN1Ref))
    );
    extrapSourceLabel = `Réf. N-1 (${frNum(n1RefEur, 2)} € à ${frNum(tempN1Ref, 1)} °C) ramenée à ${frNum(tempToday, 1)} °C`;
  } else if (
    computed?.ref_mean !== null &&
    computed?.ref_mean !== undefined &&
    computed?.temp_ref !== null &&
    histSlopePerDju !== null
  ) {
    n1AdjustedEur = Math.max(
      minPrePacFloor,
      computed.ref_mean + histSlopePerDju * (djuToday - djuOf(computed.temp_ref))
    );
    extrapSourceLabel = `Réf. N-1/2/3 (${frNum(computed.ref_mean, 2)} € à ${frNum(computed.temp_ref, 1)} °C) ramenée à ${frNum(tempToday, 1)} °C`;
  } else if (histBase !== null && histSlopePerDju !== null) {
    n1AdjustedEur = Math.max(minPrePacFloor, histBase + histSlopePerDju * djuToday);
    extrapSourceLabel = `Extrapolation thermique avant PAC à ${frNum(tempToday, 1)} °C`;
  }

  return {
    ready: true,
    tempToday,
    depenseToday,
    aboTtc: safeAbo,
    varTodayEur,
    effectiveKwhRate,
    histMatchedEur,
    histMatchedCount,
    histMatchedAvgTemp,
    histMatchedLabel,
    histMatchedSource,
    n1RefEur,
    tempN1Ref,
    n1AdjustedEur,
    extrapSourceLabel,
  };
}

export interface SeasonEquivGazPoint {
  date: string;
  temp: number;
  reelEur: number;
  gazEquivEur: number;
  gazEquivKwh: number | null;
  diffEur: number;
  ecoEur: number;
  cumulReelEur: number;
  cumulGazEquivEur: number;
  cumulEcoEur: number;
}

export interface SeasonEquivGazAnalysis {
  ready: boolean;
  reason?: string;
  sinceIso: string;
  daysTotal: number;
  daysCompared: number;
  daysCheaper: number;
  avgTemp: number | null;
  totalReelEur: number;
  totalGazEquivEur: number;
  totalEcoEur: number;
  totalEcoPct: number | null;
  totalGazEquivKwh: number | null;
  histSampleSize: number;
  points: SeasonEquivGazPoint[];
}

export function computeSeasonEquivGaz(
  ref: ReferenceData,
  model: PacModel,
  sinceIso = '2026-09-15',
  aboTtc = 0.96
): SeasonEquivGazAnalysis {
  const safeAbo = Number.isFinite(aboTtc) && aboTtc >= 0 ? aboTtc : 0.96;
  const effectiveSince = sinceIso || '2026-09-15';

  const seasonDays = model.days.filter(
    (d) => d.date >= effectiveSince && d.depense !== null && Number.isFinite(d.depense)
  );

  const { histPoints, n1Points, minPrePacFloor } = buildPrePacArchive(
    ref,
    effectiveSince,
    safeAbo
  );

  if (histPoints.length === 0) {
    return {
      ready: false,
      reason:
        'Importez vos archives météo et gaz (Excel) pour calculer l’équivalent gaz à température équivalente.',
      sinceIso: effectiveSince,
      daysTotal: seasonDays.length,
      daysCompared: 0,
      daysCheaper: 0,
      avgTemp: null,
      totalReelEur: 0,
      totalGazEquivEur: 0,
      totalEcoEur: 0,
      totalEcoPct: null,
      totalGazEquivKwh: null,
      histSampleSize: 0,
      points: [],
    };
  }

  const fitDju = (
    pts: Array<{ temp: number; val: number }>
  ): { base: number; slope: number } | null => {
    if (pts.length < 8) return null;
    const xs = pts.map((p) => djuOf(p.temp));
    const ys = pts.map((p) => p.val);
    const meanX = mean(xs)!;
    const meanY = mean(ys)!;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - meanX;
      sxx += dx * dx;
      sxy += dx * (ys[i] - meanY);
    }
    if (sxx <= 4) return null;
    const slope = sxy / sxx;
    if (slope <= 0.02) return null;
    const clampedSlope = Math.min(20, slope);
    const base = Math.max(0, meanY - clampedSlope * meanX);
    return { base, slope: clampedSlope };
  };

  const n1ColdCount = n1Points.filter((p) => p.temp <= 4).length;
  const slopeBase =
    n1Points.length >= 30 && n1ColdCount >= 6 ? n1Points : histPoints;
  const slopeHeated = slopeBase.filter((p) => p.temp > 16.5 || p.isHeated);
  const slopePool = slopeHeated.length >= 20 ? slopeHeated : slopeBase;

  const costDjuModel = fitDju(slopePool.map((p) => ({ temp: p.temp, val: p.cost })));
  const gazKwhPool = histPoints.filter(
    (p) => p.gazKwh !== null && (p.temp > 16.5 || p.isHeated)
  );
  const gazKwhDjuModel = fitDju(
    (gazKwhPool.length >= 20
      ? gazKwhPool
      : histPoints.filter((p) => p.gazKwh !== null)
    ).map((p) => ({ temp: p.temp, val: p.gazKwh! }))
  );

  const estimateAtTemp = (temp: number): { eur: number | null; kwh: number | null } => {
    const weightedAvg = (
      hits: PrePacArchivePoint[],
      scale: number,
      preferN1: boolean
    ): { eur: number; kwh: number | null } => {
      let sumW = 0;
      let sumEur = 0;
      let sumWKwh = 0;
      let sumKwh = 0;
      for (const p of hits) {
        const distW = Math.max(0.08, 1 - Math.abs(p.temp - temp) / scale);
        const w = distW * (preferN1 && p.isN1 ? 1.35 : 1);
        sumW += w;
        sumEur += w * p.cost;
        if (p.gazKwh !== null) {
          sumWKwh += w;
          sumKwh += w * p.gazKwh;
        }
      }
      return {
        eur: sumEur / sumW,
        kwh: sumWKwh > 0 ? sumKwh / sumWKwh : null,
      };
    };

    const filterTempPool = (pool: PrePacArchivePoint[]) => {
      if (temp > 16.5) return pool;
      const heated = pool.filter((p) => p.isHeated);
      return heated.length >= 6 ? heated : pool;
    };
    const n1Pool = filterTempPool(n1Points);
    const allPool = filterTempPool(histPoints);

    const n1Tight = n1Pool.filter((p) => Math.abs(p.temp - temp) <= 0.8);
    if (n1Tight.length >= 3) {
      return weightedAvg(n1Tight, 1.2, false);
    }

    const allMid = allPool.filter((p) => Math.abs(p.temp - temp) <= 1.0);
    if (allMid.length >= 3) {
      return weightedAvg(allMid, 1.4, true);
    }

    const allWide = allPool.filter((p) => Math.abs(p.temp - temp) <= 1.8);
    if (allWide.length >= 2) {
      return weightedAvg(allWide, 2.2, true);
    }

    const dju = djuOf(temp);
    const eur = costDjuModel
      ? Math.max(minPrePacFloor, costDjuModel.base + costDjuModel.slope * dju)
      : allWide.length === 1
      ? allWide[0].cost
      : null;
    const kwh = gazKwhDjuModel
      ? Math.max(0, gazKwhDjuModel.base + gazKwhDjuModel.slope * dju)
      : null;
    return { eur, kwh };
  };

  const points: SeasonEquivGazPoint[] = [];
  let cumulReel = 0;
  let cumulGaz = 0;
  let totalKwh = 0;
  let kwhDays = 0;
  let daysCheaper = 0;

  for (const d of seasonDays) {
    if (d.entry.temp === null || !Number.isFinite(d.entry.temp)) continue;
    const est = estimateAtTemp(d.entry.temp);
    if (est.eur === null || !Number.isFinite(est.eur)) continue;

    const reelEur = d.depense!;
    const gazEquivEur = est.eur;
    const diffEur = reelEur - gazEquivEur;
    const ecoEur = gazEquivEur - reelEur;

    if (reelEur <= gazEquivEur) daysCheaper++;
    cumulReel += reelEur;
    cumulGaz += gazEquivEur;
    if (est.kwh !== null) {
      totalKwh += est.kwh;
      kwhDays++;
    }

    points.push({
      date: d.date,
      temp: d.entry.temp,
      reelEur,
      gazEquivEur,
      gazEquivKwh: est.kwh,
      diffEur,
      ecoEur,
      cumulReelEur: cumulReel,
      cumulGazEquivEur: cumulGaz,
      cumulEcoEur: cumulGaz - cumulReel,
    });
  }

  if (points.length === 0) {
    return {
      ready: false,
      reason:
        'Renseignez la température extérieure et la dépense EDF sur vos journées depuis le 15/09 pour tracer le comparatif à température équivalente.',
      sinceIso: effectiveSince,
      daysTotal: seasonDays.length,
      daysCompared: 0,
      daysCheaper: 0,
      avgTemp: null,
      totalReelEur: 0,
      totalGazEquivEur: 0,
      totalEcoEur: 0,
      totalEcoPct: null,
      totalGazEquivKwh: null,
      histSampleSize: histPoints.length,
      points: [],
    };
  }

  const totalEcoEur = cumulGaz - cumulReel;
  return {
    ready: true,
    sinceIso: effectiveSince,
    daysTotal: seasonDays.length,
    daysCompared: points.length,
    daysCheaper,
    avgTemp: mean(points.map((p) => p.temp)),
    totalReelEur: cumulReel,
    totalGazEquivEur: cumulGaz,
    totalEcoEur,
    totalEcoPct: cumulGaz > 0 ? totalEcoEur / cumulGaz : null,
    totalGazEquivKwh: kwhDays === points.length ? totalKwh : null,
    histSampleSize: histPoints.length,
    points,
  };
}

export interface TempProfilePoint {
  temp: number;
  pacEur: number;
  gazEur: number;
  ecoEur: number;
  copEst: number | null;
  obsCount: number;
  obsAvgEur: number | null;
}

export interface TempProfileObsDot {
  date: string;
  temp: number;
  eur: number;
  cop: number | null;
}

export interface TempProfileAnalysis {
  ready: boolean;
  reason?: string;
  pacSampleCount: number;
  histSampleCount: number;
  minObservedTemp: number | null;
  maxObservedTemp: number | null;
  points: TempProfilePoint[];
  obsDots: TempProfileObsDot[];
  bestEuroZone: { minTemp: number; maxTemp: number; peakTemp: number; peakEcoEur: number } | null;
  bestCopTemp: { temp: number; cop: number } | null;
  breakEvenTemp: number | null;
  atMinus10: TempProfilePoint | null;
  atMinus15: TempProfilePoint | null;
  usesPhysicalCopModel: boolean;
}

export function computeTempProfileCurve(
  ref: ReferenceData,
  model: PacModel,
  aboTtc = 0.96
): TempProfileAnalysis {
  const safeAbo = Number.isFinite(aboTtc) && aboTtc >= 0 ? aboTtc : 0.96;
  const P = ref.params;

  const entered = model.days.filter(
    (d) =>
      d.entry.temp !== null &&
      d.depense !== null &&
      Number.isFinite(d.entry.temp) &&
      Number.isFinite(d.depense)
  );

  const { histPoints, n1Points, warmBaseEur, minPrePacFloor: minGazFloor } =
    buildPrePacArchive(ref, todayIso(), safeAbo);

  if (entered.length < 5 || histPoints.length < 8) {
    return {
      ready: false,
      reason:
        entered.length < 5
          ? 'Saisissez au moins 5 journées (température + EDF) pour calibrer le profil selon la température.'
          : 'Importez vos archives météo et gaz pour comparer le profil PAC au gaz de -15 °C à +20 °C.',
      pacSampleCount: entered.length,
      histSampleCount: histPoints.length,
      minObservedTemp: null,
      maxObservedTemp: null,
      points: [],
      obsDots: [],
      bestEuroZone: null,
      bestCopTemp: null,
      breakEvenTemp: null,
      atMinus10: null,
      atMinus15: null,
      usesPhysicalCopModel: false,
    };
  }

  const fitWeightedLinear = (
    xs: number[],
    ys: number[],
    ws?: number[]
  ): { base: number; slope: number } | null => {
    if (xs.length < 3) return null;
    let sw = 0;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < xs.length; i++) {
      const w = ws ? ws[i] : 1;
      if (w <= 0) continue;
      sw += w;
      sx += w * xs[i];
      sy += w * ys[i];
    }
    if (sw <= 1e-9) return null;
    const mx = sx / sw;
    const my = sy / sw;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      const w = ws ? ws[i] : 1;
      if (w <= 0) continue;
      const dx = xs[i] - mx;
      sxx += w * dx * dx;
      sxy += w * dx * (ys[i] - my);
    }
    if (sxx <= 1e-6) return null;
    const slope = sxy / sxx;
    return { base: my - slope * mx, slope };
  };

  const loessPredict = (
    pts: Array<{ x: number; y: number; boost?: number }>,
    targetX: number,
    baseBw = 1.7
  ): number | null => {
    if (pts.length === 0) return null;
    for (const bw of [baseBw, baseBw * 1.6, baseBw * 2.5]) {
      const ws = pts.map((p) => {
        const d = (p.x - targetX) / bw;
        const g = Math.exp(-0.5 * d * d);
        return g > 0.01 ? g * (p.boost ?? 1) : 0;
      });
      const sumW = ws.reduce((s, w) => s + w, 0);
      const countActive = ws.filter((w) => w > 0.15).length;
      if (sumW >= 1.4 && countActive >= 2) {
        let mx = 0;
        let sy = 0;
        for (let i = 0; i < pts.length; i++) {
          mx += ws[i] * (pts[i].x - targetX);
          sy += ws[i] * pts[i].y;
        }
        mx /= sumW;
        let varX = 0;
        for (let i = 0; i < pts.length; i++) {
          const dx = pts[i].x - targetX - mx;
          varX += ws[i] * dx * dx;
        }
        varX /= sumW;
        if (varX >= 0.45 && countActive >= 3) {
          const fit = fitWeightedLinear(
            pts.map((p) => p.x - targetX),
            pts.map((p) => p.y),
            ws
          );
          if (fit) return fit.base;
        }
        return sy / sumW;
      }
    }
    const sorted = [...pts].sort((a, b) => Math.abs(a.x - targetX) - Math.abs(b.x - targetX));
    return mean(sorted.slice(0, Math.min(3, sorted.length)).map((p) => p.y));
  };

  const n1HeatedPts = n1Points.filter((p) => p.isHeated);
  const allHeatedPts = histPoints.filter((p) => p.isHeated);
  const activeAllPts =
    allHeatedPts.length >= 12
      ? allHeatedPts
      : histPoints.filter((p) => p.temp <= 15.5);
  const activeN1Pts =
    n1HeatedPts.length >= 12
      ? n1HeatedPts
      : n1Points.filter((p) => p.temp <= 15.5);

  const n1ColdCount = activeN1Pts.filter((p) => p.temp <= 3.5).length;
  const n23Boost = n1Points.length < 30 || n1ColdCount < 6 ? 1.1 : 0.45;
  const fitGazPool = activeAllPts.length >= 12 ? activeAllPts : activeN1Pts;
  const fitGazWeights = fitGazPool.map((p) => (p.isN1 ? 1.8 : n23Boost));

  const gazLinFit = fitWeightedLinear(
    fitGazPool.map((p) => p.temp),
    fitGazPool.map((p) => p.cost),
    fitGazWeights
  );
  const gazLinSlope = gazLinFit
    ? Math.min(-0.2, Math.max(-2.5, gazLinFit.slope))
    : -0.68;

  let wSum = 0;
  let wTemp = 0;
  let wCost = 0;
  for (let i = 0; i < fitGazPool.length; i++) {
    const w = fitGazWeights[i];
    wSum += w;
    wTemp += w * fitGazPool[i].temp;
    wCost += w * fitGazPool[i].cost;
  }
  const gazLinBase =
    wSum > 0
      ? wCost / wSum - gazLinSlope * (wTemp / wSum)
      : warmBaseEur - gazLinSlope * 18;

  const n1LoessPts = activeN1Pts.map((p) => ({ x: p.temp, y: p.cost }));
  const allLoessPts = activeAllPts.map((p) => ({
    x: p.temp,
    y: p.cost,
    boost: p.isN1 ? 1.8 : 1.0,
  }));

  const gazRawByTemp = new Map<number, number>();
  for (let t = -15; t <= 20; t++) {
    if (t >= 18) {
      gazRawByTemp.set(t, Math.max(minGazFloor, warmBaseEur));
      continue;
    }

    const linVal = Math.max(minGazFloor, warmBaseEur, gazLinBase + gazLinSlope * t);
    if (t === 17) {
      const prev16 = gazRawByTemp.get(16) ?? linVal;
      const mid17 = 0.5 * prev16 + 0.5 * Math.max(minGazFloor, warmBaseEur);
      gazRawByTemp.set(
        t,
        Math.max(minGazFloor, warmBaseEur, 0.55 * linVal + 0.45 * mid17)
      );
      continue;
    }

    const n1Near = activeN1Pts.filter((p) => Math.abs(p.temp - t) <= 2.0);
    const allNear = activeAllPts.filter((p) => Math.abs(p.temp - t) <= 2.0);

    if (n1Near.length >= 5) {
      const loessVal = loessPredict(n1LoessPts, t, 2.2);
      if (loessVal !== null) {
        const wLoess = Math.min(0.65, (n1Near.length - 3) * 0.08);
        gazRawByTemp.set(
          t,
          Math.max(minGazFloor, warmBaseEur, wLoess * loessVal + (1 - wLoess) * linVal)
        );
        continue;
      }
    } else if (allNear.length >= 4) {
      const loessVal = loessPredict(allLoessPts, t, 2.2);
      if (loessVal !== null) {
        const wLoess = Math.min(0.6, (allNear.length - 2) * 0.08);
        gazRawByTemp.set(
          t,
          Math.max(minGazFloor, warmBaseEur, wLoess * loessVal + (1 - wLoess) * linVal)
        );
        continue;
      }
    }
    gazRawByTemp.set(t, linVal);
  }

  for (let t = 17; t >= -15; t--) {
    const cur = gazRawByTemp.get(t)!;
    const warmer = gazRawByTemp.get(t + 1)!;
    if (cur < warmer) {
      gazRawByTemp.set(t, warmer);
    }
  }

  const estimateGazEur = (temp: number): number => {
    const rounded = Math.round(temp);
    if (gazRawByTemp.has(rounded)) return gazRawByTemp.get(rounded)!;
    return Math.max(minGazFloor, warmBaseEur, gazLinBase + gazLinSlope * temp);
  };

  const tempsObs = entered.map((d) => d.entry.temp!);
  const minObservedTemp = Math.min(...tempsObs);
  const maxObservedTemp = Math.max(...tempsObs);

  const pacLoessPts = entered.map((d) => ({ x: d.entry.temp!, y: d.depense! }));

  const kwhRates = entered
    .filter((d) => d.entry.edf_kwh !== null && d.entry.edf_kwh > 0 && d.depense! > safeAbo)
    .map((d) => (d.depense! - safeAbo) / d.entry.edf_kwh!)
    .sort((a, b) => a - b);
  const kwhRate = kwhRates.length ? kwhRates[Math.floor(kwhRates.length / 2)] : P.pe;

  const heatingDays = entered.filter(
    (d) =>
      d.entry.temp! <= 13.5 &&
      d.cop !== null &&
      Number.isFinite(d.cop) &&
      d.cop > 1.15 &&
      d.cop < 10 &&
      (d.entry.pac_conso ?? 0) >= 4 &&
      (d.entry.pac_prod ?? 0) >= 20
  );

  const qFit =
    heatingDays.length >= 4
      ? fitWeightedLinear(
          heatingDays.map((d) => d.entry.temp!),
          heatingDays.map((d) => d.entry.pac_prod!)
        )
      : null;

  const qSlopePerDeg = qFit ? Math.max(2.0, Math.min(18, -qFit.slope)) : 6.8;
  const qAtAnchor =
    qFit && heatingDays.length >= 4
      ? Math.max(30, qFit.base + qFit.slope * minObservedTemp)
      : Math.max(40, (18 - minObservedTemp) * 6.8);

  const copFit =
    heatingDays.length >= 4
      ? fitWeightedLinear(
          heatingDays.map((d) => d.entry.temp!),
          heatingDays.map((d) => Math.log(d.cop! - 1))
        )
      : null;

  let copAlpha = 0.46;
  let copBeta = 0.095;
  if (copFit && heatingDays.length >= 4) {
    const meanT = mean(heatingDays.map((d) => d.entry.temp!))!;
    const meanLog = mean(heatingDays.map((d) => Math.log(d.cop! - 1)))!;
    copBeta = Math.max(0.065, Math.min(0.15, copFit.slope));
    copAlpha = meanLog - copBeta * meanT;
  }

  const usesPhysicalCopModel = heatingDays.length >= 4;

  const estimateCop = (temp: number): number | null => {
    if (!usesPhysicalCopModel) return null;
    const raw = 1.0 + Math.exp(copAlpha + copBeta * temp);
    return Math.max(1.15, Math.min(7.0, raw));
  };

  const anchorEmpPac =
    loessPredict(pacLoessPts, minObservedTemp, 1.5) ??
    mean(
      entered
        .filter((d) => d.entry.temp! <= minObservedTemp + 1.5)
        .map((d) => d.depense!)
    ) ??
    safeAbo + 8;

  const pacAnchorConso = usesPhysicalCopModel
    ? qAtAnchor / estimateCop(minObservedTemp)!
    : 0;

  const coldEntered = entered.filter((d) => d.entry.temp! <= 12);
  const coldCostFit =
    coldEntered.length >= 4
      ? fitWeightedLinear(
          coldEntered.map((d) => d.entry.temp!),
          coldEntered.map((d) => d.depense!)
        )
      : null;
  const fallbackColdSlopePerDeg = coldCostFit
    ? Math.max(0.55, Math.min(2.5, -coldCostFit.slope))
    : 0.95;

  const estimatePacEur = (temp: number): number => {
    if (temp >= minObservedTemp) {
      const emp = loessPredict(pacLoessPts, temp, 1.6);
      return Math.max(safeAbo, emp ?? anchorEmpPac);
    }

    if (usesPhysicalCopModel) {
      const qT = Math.max(qAtAnchor, qAtAnchor + qSlopePerDeg * (minObservedTemp - temp));
      const copT = estimateCop(temp)!;
      const consoT = qT / copT;
      const deltaKwh = Math.max(0, consoT - pacAnchorConso);
      return anchorEmpPac + deltaKwh * kwhRate;
    }

    const dt = minObservedTemp - temp;
    return anchorEmpPac + fallbackColdSlopePerDeg * dt * (1 + 0.025 * dt);
  };

  const points: TempProfilePoint[] = [];
  for (let t = -15; t <= 20; t++) {
    const pacEur = estimatePacEur(t);
    const gazEur = estimateGazEur(t);
    const ecoEur = gazEur - pacEur;
    const copEst = estimateCop(t);

    const nearbyObs = entered.filter((d) => Math.abs(d.entry.temp! - t) <= 0.6);
    points.push({
      temp: t,
      pacEur,
      gazEur,
      ecoEur,
      copEst,
      obsCount: nearbyObs.length,
      obsAvgEur: nearbyObs.length ? mean(nearbyObs.map((d) => d.depense!)) : null,
    });
  }

  const obsDots: TempProfileObsDot[] = entered.map((d) => ({
    date: d.date,
    temp: d.entry.temp!,
    eur: d.depense!,
    cop: d.cop,
  }));

  let bestIdx = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].ecoEur > points[bestIdx].ecoEur) bestIdx = i;
  }
  const peakPt = points[bestIdx];
  let bestEuroZone: TempProfileAnalysis['bestEuroZone'] = null;
  if (peakPt && peakPt.ecoEur > 0) {
    const thresh = peakPt.ecoEur * 0.78;
    let lo = bestIdx;
    let hi = bestIdx;
    while (lo > 0 && points[lo - 1].ecoEur >= thresh) lo--;
    while (hi < points.length - 1 && points[hi + 1].ecoEur >= thresh) hi++;
    bestEuroZone = {
      minTemp: points[lo].temp,
      maxTemp: points[hi].temp,
      peakTemp: peakPt.temp,
      peakEcoEur: peakPt.ecoEur,
    };
  }

  const heatedWithCop = points.filter((p) => p.temp <= 14 && p.copEst !== null);
  const bestCopPt = heatedWithCop.length
    ? heatedWithCop.reduce((a, b) => (b.copEst! > a.copEst! ? b : a))
    : null;

  let breakEvenTemp: number | null = null;
  for (let i = points.length - 2; i >= 0; i--) {
    const pHi = points[i + 1];
    const pLo = points[i];
    if (pHi.ecoEur >= 0 && pLo.ecoEur < 0) {
      const frac = pHi.ecoEur / (pHi.ecoEur - pLo.ecoEur || 1);
      breakEvenTemp = pHi.temp - frac;
      break;
    }
  }

  return {
    ready: true,
    pacSampleCount: entered.length,
    histSampleCount: histPoints.length,
    minObservedTemp,
    maxObservedTemp,
    points,
    obsDots,
    bestEuroZone,
    bestCopTemp: bestCopPt ? { temp: bestCopPt.temp, cop: bestCopPt.copEst! } : null,
    breakEvenTemp,
    atMinus10: points.find((p) => p.temp === -10) ?? null,
    atMinus15: points.find((p) => p.temp === -15) ?? null,
    usesPhysicalCopModel,
  };
}

export interface PacAtN1TempBucket {
  key: 'day' | 'week' | 'month' | 'season';
  label: string;
  sub: string;
  daysCount: number;
  actualEur: number;
  atN1Eur: number;
  deltaEur: number; // atN1Eur - actualEur (> 0 means would have spent MORE at N-1 temp)
  deltaPct: number | null;
  n1GazElecEur: number | null; // actual N-1 bill (gas + elec TTC) on same days
  n1DaysCount: number;
  n1EcoEur: number | null; // n1GazElecEur - atN1Eur (same-temp savings vs N-1)
  n1EcoPct: number | null;
  actualKwh: number | null;
  atN1Kwh: number | null;
  deltaKwh: number | null;
  avgTempActual: number | null;
  avgTempN1: number | null;
  deltaTemp: number | null; // avgTempActual - avgTempN1 (> 0 means this year is warmer)
}

export interface PacAtN1TempAnalysis {
  ready: boolean;
  reason?: string;
  sinceIso: string;
  latestDate: string | null;
  slopeEurPerDju: number | null;
  slopeKwhPerDju: number | null;
  buckets: PacAtN1TempBucket[];
}

const MONTH_SHORT_FR_N1 = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];

export function computePacAtN1Temp(
  ref: ReferenceData,
  model: PacModel,
  sinceIso = '2026-09-15',
  aboTtc = 0.96
): PacAtN1TempAnalysis {
  const effectiveSince = sinceIso || '2026-09-15';
  const safeAbo = Number.isFinite(aboTtc) && aboTtc >= 0 ? aboTtc : 0.96;
  const thermalModel = fitThermalModel(model.days, ref);

  if (!thermalModel) {
    return {
      ready: false,
      reason: 'Saisissez au moins 6 journées avec température et dépense EDF pour calculer cette estimation.',
      sinceIso: effectiveSince,
      latestDate: null,
      slopeEurPerDju: null,
      slopeKwhPerDju: null,
      buckets: [],
    };
  }

  const slopeEurPerDju = thermalModel.slopeEurPerDju;

  // Fit kWh / DJU sensitivity from actual entered days (fallback to €/DJU ÷ price)
  const kwhValid = model.days.filter(
    (d) =>
      d.entry.temp !== null &&
      Number.isFinite(d.entry.temp) &&
      d.entry.edf_kwh !== null &&
      Number.isFinite(d.entry.edf_kwh)
  );
  const peFallback = ref.params.pe > 0 ? ref.params.pe : 0.1846;
  let slopeKwhPerDju = Math.max(0.2, Math.min(25, slopeEurPerDju / peFallback));
  if (kwhValid.length >= 6) {
    const xs = kwhValid.map((d) => djuOf(d.entry.temp!));
    const ys = kwhValid.map((d) => d.entry.edf_kwh!);
    const meanX = mean(xs)!;
    const meanY = mean(ys)!;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - meanX;
      sxx += dx * dx;
      sxy += dx * (ys[i] - meanY);
    }
    if (sxx > 4) {
      const s = sxy / sxx;
      if (s > 0.15) {
        slopeKwhPerDju = Math.max(0.2, Math.min(25, s));
      }
    }
  }

  interface MatchedDay {
    date: string;
    actualEur: number;
    atN1Eur: number;
    refN1Eur: number | null;
    actualKwh: number | null;
    atN1Kwh: number | null;
    tempActual: number;
    tempN1: number;
  }

  const w = Math.round(ref.params.fen);
  const matched: MatchedDay[] = [];
  for (const d of model.days) {
    if (
      d.depense === null ||
      !Number.isFinite(d.depense) ||
      d.entry.temp === null ||
      !Number.isFinite(d.entry.temp)
    ) {
      continue;
    }
    const c1 = edateIso(d.date, -12);
    const tempN1 =
      (c1 in ref.meteo && Number.isFinite(ref.meteo[c1]) ? ref.meteo[c1] : null) ??
      winAvg(ref.meteo, c1, w) ??
      d.temp_ref;
    if (tempN1 === null || !Number.isFinite(tempN1)) continue;

    const deltaDju = djuOf(tempN1) - djuOf(d.entry.temp);
    const atN1Eur = Math.max(safeAbo, d.depense + slopeEurPerDju * deltaDju);
    const refN1Eur = d.ref_n1 !== null && Number.isFinite(d.ref_n1) ? d.ref_n1 : null;
    const actualKwh =
      d.entry.edf_kwh !== null && Number.isFinite(d.entry.edf_kwh)
        ? d.entry.edf_kwh
        : null;
    const atN1Kwh =
      actualKwh !== null
        ? Math.max(0, actualKwh + slopeKwhPerDju * deltaDju)
        : null;

    matched.push({
      date: d.date,
      actualEur: d.depense,
      atN1Eur,
      refN1Eur,
      actualKwh,
      atN1Kwh,
      tempActual: d.entry.temp,
      tempN1,
    });
  }

  if (matched.length === 0) {
    return {
      ready: false,
      reason: 'Importez les températures météo N-1 pour estimer votre consommation à météo N-1.',
      sinceIso: effectiveSince,
      latestDate: null,
      slopeEurPerDju,
      slopeKwhPerDju,
      buckets: [],
    };
  }

  matched.sort((a, b) => a.date.localeCompare(b.date));
  const latestDate = matched[matched.length - 1].date;
  const weekStart = addDaysIso(latestDate, -6);
  const latestYm = latestDate.slice(0, 7);
  const monthIdx = Math.max(0, Math.min(11, Number.parseInt(latestDate.slice(5, 7), 10) - 1));

  const buildBucket = (
    key: PacAtN1TempBucket['key'],
    label: string,
    sub: string,
    items: MatchedDay[]
  ): PacAtN1TempBucket => {
    const actualEur = items.reduce((s, x) => s + x.actualEur, 0);
    const atN1Eur = items.reduce((s, x) => s + x.atN1Eur, 0);
    const deltaEur = atN1Eur - actualEur;
    const deltaPct = actualEur > 0 ? (deltaEur / actualEur) * 100 : null;
    const n1Items = items.filter((x) => x.refN1Eur !== null);
    const n1GazElecEur =
      n1Items.length > 0 ? n1Items.reduce((s, x) => s + x.refN1Eur!, 0) : null;
    const n1CompareAtN1Eur =
      n1Items.length > 0 ? n1Items.reduce((s, x) => s + x.atN1Eur, 0) : null;
    const n1EcoEur =
      n1GazElecEur !== null && n1CompareAtN1Eur !== null
        ? n1GazElecEur - n1CompareAtN1Eur
        : null;
    const n1EcoPct =
      n1EcoEur !== null && n1GazElecEur !== null && n1GazElecEur > 0
        ? (n1EcoEur / n1GazElecEur) * 100
        : null;
    const kwhItems = items.filter((x) => x.actualKwh !== null && x.atN1Kwh !== null);
    const actualKwh = kwhItems.length > 0 ? kwhItems.reduce((s, x) => s + x.actualKwh!, 0) : null;
    const atN1Kwh = kwhItems.length > 0 ? kwhItems.reduce((s, x) => s + x.atN1Kwh!, 0) : null;
    const deltaKwh = actualKwh !== null && atN1Kwh !== null ? atN1Kwh - actualKwh : null;
    const avgTempActual = items.length > 0 ? mean(items.map((x) => x.tempActual)) : null;
    const avgTempN1 = items.length > 0 ? mean(items.map((x) => x.tempN1)) : null;
    const deltaTemp =
      avgTempActual !== null && avgTempN1 !== null ? avgTempActual - avgTempN1 : null;

    return {
      key,
      label,
      sub,
      daysCount: items.length,
      actualEur,
      atN1Eur,
      deltaEur,
      deltaPct,
      n1GazElecEur,
      n1DaysCount: n1Items.length,
      n1EcoEur,
      n1EcoPct,
      actualKwh,
      atN1Kwh,
      deltaKwh,
      avgTempActual,
      avgTempN1,
      deltaTemp,
    };
  };

  const dayItems = [matched[matched.length - 1]];
  const weekItems = matched.filter((x) => x.date >= weekStart && x.date <= latestDate);
  const monthItems = matched.filter((x) => x.date.slice(0, 7) === latestYm);
  const seasonItems = matched.filter((x) => x.date >= effectiveSince);

  const buckets: PacAtN1TempBucket[] = [
    buildBucket('day', 'Jour', fmtShortDateFr(latestDate), dayItems),
    buildBucket('week', 'Semaine', `${weekItems.length} j`, weekItems),
    buildBucket(
      'month',
      'Mois',
      `${MONTH_SHORT_FR_N1[monthIdx]} · ${monthItems.length} j`,
      monthItems
    ),
    buildBucket(
      'season',
      `Depuis ${fmtShortDateFr(effectiveSince)}`,
      `${seasonItems.length} j`,
      seasonItems
    ),
  ];

  return {
    ready: true,
    sinceIso: effectiveSince,
    latestDate,
    slopeEurPerDju,
    slopeKwhPerDju,
    buckets,
  };
}

