import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Compass,
  Droplets,
  Flame,
  Gauge,
  Loader2,
  Lock,
  Minus,
  PieChart,
  Plus,
  SlidersHorizontal,
  Target,
  Thermometer,
  TrendingDown,
  TrendingUp,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import type { DayZoneArchive, EcodanState, ZoneStatRegime } from '../shared/types.ts';
import type {
  ComputedDay,
  ConsumptionGoals,
  DayEntry,
  EntriesMap,
  GoalMetric,
  GoalPeriod,
  PacModel,
  ReferenceData,
} from '../types/pac.ts';
import {
  addDaysIso,
  analyzePeriodBudget,
  computeDay,
  computeDayExtra,
  computePacAtN1Temp,
  computeSeasonEquivGaz,
  daysInMonth,
  diffDaysIso,
  edateIso,
  fmtDateFr,
  fmtShortDateFr,
  frNum,
  parseFrFloat,
  yesterdayIso,
} from '../lib/pacEngine.ts';
import {
  archivesToRecordInputs,
  computeRegimeCopCards,
  getParisTodayYmd,
  getParisYesterdayYmd,
  getRegimeCopStorageKey,
  loadRegimeCopHistory,
  mergeSnapshotsIntoRegimeHistory,
  saveRegimeCopHistory,
  type DailyRegimeRecord,
} from '../lib/regimeCop.ts';
import { RealtimePowerChart } from './RealtimePowerChart.tsx';
import {
  AnnualSavingsGauge,
  ConsumptionGauge,
  DayComparisonChart,
  ExtraComparisonChart,
  HeatingYearChart,
  type PacPowerMarker,
  PacPowerTachometer,
  SeasonEquivGazChart,
  TempBandPerfChart,
} from './Charts.tsx';
import { ChartZoomButton, ChartZoomModal } from './ChartZoomModal.tsx';

export type DashboardTargetTab =
  | 'realtime'
  | 'zone_stats'
  | 'optimizer'
  | 'curve'
  | 'history'
  | 'connection'
  | 'suivi_entry'
  | 'suivi_dashboard'
  | 'suivi_journal'
  | 'mirror_overview'
  | 'mirror_wifi'
  | 'mirror_errors';

interface DashboardViewProps {
  state: EcodanState;
  suiviModel: PacModel;
  entries: EntriesMap;
  reference: ReferenceData;
  consumptionGoals: ConsumptionGoals;
  hasN1Ref: boolean;
  entriesCount: number;
  latestEntryDate?: string | null;
  cloudConfigured?: boolean;
  cloudConnected?: boolean;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudError?: string | null;
  onConnectCloud?: () => Promise<void>;
  onSelectSuiviDate?: (iso: string) => void;
  onFetchZoneHistory?: (days?: number) => Promise<DayZoneArchive[]>;
  onNavigate: (tab: DashboardTargetTab) => void;
}

const REGIME_COLORS: Record<ZoneStatRegime, { label: string; hex: string; dot: string }> = {
  heating_z1: { label: 'Zone 1 seule', hex: '#0284C7', dot: 'bg-sky-600' },
  heating_z2: { label: 'Zone 2 seule', hex: '#D97706', dot: 'bg-amber-500' },
  heating_both: { label: 'Zones 1 + 2', hex: '#7C3AED', dot: 'bg-violet-600' },
  dhw: { label: 'ECS Ballon', hex: '#059669', dot: 'bg-emerald-600' },
  defrost: { label: 'Dégivrage', hex: '#E11D48', dot: 'bg-rose-600' },
  idle: { label: 'Veille', hex: '#CBD5E1', dot: 'bg-slate-300' },
};

function operationModeLabel(mode: EcodanState['operationMode']): string {
  switch (mode) {
    case 'heating_z1':
      return 'Chauffage Zone 1';
    case 'heating_z2':
      return 'Chauffage Zone 2';
    case 'heating_both':
      return 'Chauffage Z1 + Z2';
    case 'dhw':
      return 'Production ECS';
    case 'defrost':
      return 'Dégivrage';
    case 'holiday':
      return 'Mode Vacances';
    case 'off':
      return 'Arrêt';
    default:
      return 'Veille';
  }
}

function getParisCurrentClock(): { hour: number; minute: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date());
    const h = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '', 10);
    const m = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '', 10);
    return {
      hour: Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : new Date().getHours(),
      minute: Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : new Date().getMinutes(),
    };
  } catch {
    const now = new Date();
    return { hour: now.getHours(), minute: now.getMinutes() };
  }
}

interface ProgressiveSparkline {
  elapsedLine: string;
  elapsedArea: string;
  remainingLine: string;
  lastX: number;
  lastY: number;
  baseY: number;
}

function buildProgressiveDaySparkline(
  values24: number[],
  cutoffIdx: number,
  w: number,
  h: number,
  opts?: { zeroAsFloor?: boolean }
): ProgressiveSparkline {
  const slots = new Array<number>(24).fill(0).map((_, i) => values24[i] ?? 0);
  const safeCutoff = Math.max(0, Math.min(23, cutoffIdx));
  const padY = 4;
  const plotH = h - padY * 2;
  const baseY = h - padY;

  const elapsed = slots.slice(0, safeCutoff + 1);
  const nonZeroElapsed = elapsed.filter((v) => v > 0);
  const minVal = opts?.zeroAsFloor
    ? 0
    : nonZeroElapsed.length > 0
    ? Math.max(0, Math.min(...nonZeroElapsed) * 0.75)
    : 0;
  const maxVal = Math.max(minVal + 0.5, ...elapsed);
  const span = Math.max(0.25, maxVal - minVal);

  const pts = elapsed.map((v, i) => {
    const x = (i / 23) * w;
    const y = v <= 0 && !opts?.zeroAsFloor ? baseY : padY + plotH - ((v - minVal) / span) * plotH;
    return { x, y };
  });

  const lastPt = pts[pts.length - 1] ?? { x: 0, y: baseY };
  const elapsedLine =
    pts.length >= 2
      ? pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      : `0,${lastPt.y.toFixed(1)} ${Math.max(4, lastPt.x).toFixed(1)},${lastPt.y.toFixed(1)}`;
  const elapsedArea = `0,${baseY} ${elapsedLine} ${lastPt.x.toFixed(1)},${baseY}`;

  const remPts: string[] = [];
  for (let i = safeCutoff; i < 24; i++) {
    const x = (i / 23) * w;
    remPts.push(`${x.toFixed(1)},${baseY.toFixed(1)}`);
  }
  const remainingLine = remPts.join(' ');

  return {
    elapsedLine,
    elapsedArea,
    remainingLine,
    lastX: lastPt.x,
    lastY: lastPt.y,
    baseY,
  };
}

const GOAL_METRIC_META: Record<
  GoalMetric,
  { label: string; short: string; unit: string }
> = {
  pac_kwh: { label: 'Part PAC', short: 'PAC (kWh)', unit: 'kWh' },
  edf_kwh: { label: 'Élec. maison (EDF)', short: 'Maison (kWh)', unit: 'kWh' },
  edf_eur: { label: 'Dépense EDF (facture)', short: 'Dépense (€)', unit: '€' },
};

export function DashboardView({
  state,
  suiviModel,
  entries,
  reference,
  consumptionGoals,
  hasN1Ref,
  entriesCount,
  latestEntryDate = null,
  cloudConfigured = false,
  cloudConnected = false,
  cloudUserEmail = null,
  cloudSyncing = false,
  cloudError = null,
  onConnectCloud,
  onSelectSuiviDate,
  onFetchZoneHistory,
  onNavigate,
}: DashboardViewProps) {
  const regimeStorageKey = getRegimeCopStorageKey(state);
  const [regimeDailyMap, setRegimeDailyMap] = useState<Record<string, DailyRegimeRecord>>(() =>
    loadRegimeCopHistory(regimeStorageKey)
  );
  const warmedRegimeScopeRef = useRef<string | null>(null);

  useEffect(() => {
    setRegimeDailyMap(loadRegimeCopHistory(regimeStorageKey));
  }, [regimeStorageKey]);

  useEffect(() => {
    const todayYmd = getParisTodayYmd();
    const yesterdayYmd = getParisYesterdayYmd();
    setRegimeDailyMap((prev) => {
      const merged = mergeSnapshotsIntoRegimeHistory(prev, [
        { snap: state.yesterdayZoneStats, fallbackYmd: yesterdayYmd },
        { snap: state.zoneStats, fallbackYmd: todayYmd },
      ]);
      if (merged === prev) return prev;
      return saveRegimeCopHistory(regimeStorageKey, merged);
    });
  }, [regimeStorageKey, state.zoneStats, state.yesterdayZoneStats]);

  useEffect(() => {
    if (!onFetchZoneHistory) return;
    const scopeToken = `${regimeStorageKey}|${state.connection.connected ? '1' : '0'}`;
    if (warmedRegimeScopeRef.current === scopeToken) return;
    warmedRegimeScopeRef.current = scopeToken;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      onFetchZoneHistory(15)
        .then((days) => {
          if (cancelled || !days.length) return;
          setRegimeDailyMap((prev) => {
            const merged = mergeSnapshotsIntoRegimeHistory(prev, archivesToRecordInputs(days));
            if (merged === prev) return prev;
            return saveRegimeCopHistory(regimeStorageKey, merged);
          });
        })
        .catch(() => {
          // Non-fatal background warmup
        });
    }, 800);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [onFetchZoneHistory, regimeStorageKey, state.connection.connected]);

  const regimeCopSummary = useMemo(
    () =>
      computeRegimeCopCards({
        state,
        entries,
        cachedDays: regimeDailyMap,
      }),
    [state, entries, regimeDailyMap]
  );

  const dailyCop =
    state.telemetry.dailyElecKwh > 0.1
      ? state.telemetry.dailyThermalKwh / state.telemetry.dailyElecKwh
      : state.telemetry.instantCop || state.telemetry.seasonalCop;

  const { hour: currentParisHour, minute: currentParisMinute } = getParisCurrentClock();
  const currentParisTimeLabel = `${String(currentParisHour).padStart(2, '0')}h${String(
    currentParisMinute
  ).padStart(2, '0')}`;

  const yestHourly = state.yesterdayHourlyHistory ?? [];
  const yesterdaySlots24 = useMemo(() => {
    const slots = new Array<EcodanState['hourlyHistory'][number] | null>(24).fill(null);
    yestHourly.forEach((pt, idx) => {
      const parsed = Number.parseInt(pt.label, 10);
      const h = Number.isFinite(parsed) && parsed >= 0 && parsed < 24 ? parsed : idx % 24;
      slots[h] = pt;
    });
    return slots;
  }, [yestHourly]);

  const yestFullElec = yestHourly.reduce((a, p) => a + p.elecPeakKwh + p.elecOffPeakKwh, 0);
  const yestFullTherm = yestHourly.reduce((a, p) => a + p.thermalKwh, 0);
  const yestFullCost = yestHourly.reduce((a, p) => a + p.costEur, 0);
  const yestFullCop = yestFullElec > 0.1 ? yestFullTherm / yestFullElec : 0;

  const { yestSameHourElec, yestSameHourTherm, yestSameHourCost } = useMemo(() => {
    const curHourWeight = Math.min(1, Math.max(0, currentParisMinute / 60));
    let elec = 0;
    let therm = 0;
    let cost = 0;
    for (let h = 0; h <= currentParisHour; h++) {
      const pt = yesterdaySlots24[h];
      if (!pt) continue;
      const w = h < currentParisHour ? 1 : curHourWeight;
      elec += (pt.elecPeakKwh + pt.elecOffPeakKwh) * w;
      therm += pt.thermalKwh * w;
      cost += pt.costEur * w;
    }
    return {
      yestSameHourElec: elec,
      yestSameHourTherm: therm,
      yestSameHourCost: cost,
    };
  }, [yesterdaySlots24, currentParisHour, currentParisMinute]);

  const yestSameHourCop =
    yestSameHourElec > 0.1 ? yestSameHourTherm / yestSameHourElec : yestFullCop;
  const copDelta = yestSameHourCop > 0 && dailyCop > 0 ? dailyCop - yestSameHourCop : 0;

  const freeAirPct =
    state.telemetry.dailyThermalKwh > 0.1
      ? Math.max(
          0,
          Math.min(
            90,
            Math.round((state.telemetry.dailyFreeAirKwh / state.telemetry.dailyThermalKwh) * 100)
          )
        )
      : 0;

  const hourlySlots24 = useMemo(() => {
    const slots = new Array<EcodanState['hourlyHistory'][number] | null>(24).fill(null);
    state.hourlyHistory.forEach((pt, idx) => {
      const parsed = Number.parseInt(pt.label, 10);
      const h = Number.isFinite(parsed) && parsed >= 0 && parsed < 24 ? parsed : idx % 24;
      slots[h] = pt;
    });
    return slots;
  }, [state.hourlyHistory]);

  const copValues24 = useMemo(() => {
    return hourlySlots24.map((pt, h) => {
      if (pt && pt.avgCop > 0) return pt.avgCop;
      if (h === currentParisHour && dailyCop > 0) return dailyCop;
      return 0;
    });
  }, [hourlySlots24, currentParisHour, dailyCop]);

  const thermValues24 = useMemo(() => {
    return hourlySlots24.map((pt) => (pt ? pt.thermalKwh : 0));
  }, [hourlySlots24]);

  const copSpark = buildProgressiveDaySparkline(copValues24, currentParisHour, 220, 44, {
    zeroAsFloor: false,
  });
  const thermSpark = buildProgressiveDaySparkline(thermValues24, currentParisHour, 220, 44, {
    zeroAsFloor: true,
  });

  const hourlyBars = useMemo(() => {
    return hourlySlots24.map((h) => (h ? h.elecPeakKwh + h.elecOffPeakKwh : 0));
  }, [hourlySlots24]);
  const maxBarKwh = Math.max(0.4, ...hourlyBars);

  const [hoveredOutHour, setHoveredOutHour] = useState<number | null>(null);

  const fillOutdoorGaps = (raw: Array<number | null>, maxIdx: number): Array<number | null> => {
    const out = raw.slice();
    const limit = Math.min(23, Math.max(0, maxIdx));
    const hasAny = out.slice(0, limit + 1).some((v) => v !== null);
    if (!hasAny) return out;

    for (let h = 0; h <= limit; h++) {
      if (out[h] !== null) continue;
      let prevH: number | null = null;
      for (let p = h - 1; p >= 0; p--) {
        if (out[p] !== null) {
          prevH = p;
          break;
        }
      }
      let nextH: number | null = null;
      for (let n = h + 1; n <= limit; n++) {
        if (out[n] !== null) {
          nextH = n;
          break;
        }
      }
      if (prevH !== null && nextH !== null) {
        const prevV = out[prevH]!;
        const nextV = out[nextH]!;
        out[h] = Math.round((prevV + ((h - prevH) / (nextH - prevH)) * (nextV - prevV)) * 10) / 10;
      } else if (prevH !== null && h - prevH <= 2) {
        out[h] = out[prevH];
      } else if (nextH !== null && nextH - h <= 2) {
        out[h] = out[nextH];
      }
    }
    return out;
  };

  const todayOut24 = useMemo(() => {
    const raw = hourlySlots24.map((pt, h) => {
      if (h > currentParisHour) return null;
      if (pt && typeof pt.avgOutdoorTemp === 'number' && Number.isFinite(pt.avgOutdoorTemp)) {
        return pt.avgOutdoorTemp;
      }
      if (h === currentParisHour) return state.telemetry.outdoorTemp;
      return null;
    });
    return fillOutdoorGaps(raw, currentParisHour);
  }, [hourlySlots24, currentParisHour, state.telemetry.outdoorTemp]);

  const yestOut24 = useMemo(() => {
    const raw = yesterdaySlots24.map((pt) =>
      pt && typeof pt.avgOutdoorTemp === 'number' && Number.isFinite(pt.avgOutdoorTemp)
        ? pt.avgOutdoorTemp
        : null
    );
    return fillOutdoorGaps(raw, 23);
  }, [yesterdaySlots24]);

  // --- La Biolle (73410) weather forecast ---
  const [weatherForecast, setWeatherForecast] = useState<{
    city: string;
    dateIso: string;
    hourlyTemps: Array<number | null>;
    tempMin: number | null;
    tempMax: number | null;
    futureDays: Array<{
      dateIso: string;
      tempMin: number | null;
      tempMax: number | null;
      tempMean: number | null;
      hourlyTemps: Array<number | null>;
    }>;
    n1Day?: {
      dateIso: string;
      hourlyTemps: Array<number | null>;
      tempMin: number | null;
      tempMax: number | null;
      tempMean: number | null;
    } | null;
    fetchedAt: string;
    stale?: boolean;
  } | null>(null);
  const [recapOffset, setRecapOffset] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const loadWeather = async () => {
      try {
        const res = await fetch('/api/weather/la-biolle');
        if (!res.ok) return;
        const data = (await res.json()) as {
          city?: string;
          dateIso?: string;
          hourlyTemps?: Array<number | null>;
          tempMin?: number | null;
          tempMax?: number | null;
          futureDays?: Array<{
            dateIso?: string;
            tempMin?: number | null;
            tempMax?: number | null;
            tempMean?: number | null;
            hourlyTemps?: Array<number | null>;
          }>;
          n1Day?: {
            dateIso?: string;
            hourlyTemps?: Array<number | null>;
            tempMin?: number | null;
            tempMax?: number | null;
            tempMean?: number | null;
          } | null;
          fetchedAt?: string;
          stale?: boolean;
        };
        if (cancelled || !Array.isArray(data.hourlyTemps)) return;
        setWeatherForecast({
          city: data.city || 'La Biolle (73410)',
          dateIso: data.dateIso || getParisTodayYmd(),
          hourlyTemps: data.hourlyTemps,
          tempMin: typeof data.tempMin === 'number' ? data.tempMin : null,
          tempMax: typeof data.tempMax === 'number' ? data.tempMax : null,
          futureDays: Array.isArray(data.futureDays)
            ? data.futureDays
                .filter((d): d is NonNullable<typeof d> & { dateIso: string } => typeof d?.dateIso === 'string')
                .map((d) => ({
                  dateIso: d.dateIso,
                  tempMin: typeof d.tempMin === 'number' ? d.tempMin : null,
                  tempMax: typeof d.tempMax === 'number' ? d.tempMax : null,
                  tempMean: typeof d.tempMean === 'number' ? d.tempMean : null,
                  hourlyTemps: Array.isArray(d.hourlyTemps) ? d.hourlyTemps : new Array(24).fill(null),
                }))
            : [],
          n1Day:
            data.n1Day && typeof data.n1Day.dateIso === 'string' && Array.isArray(data.n1Day.hourlyTemps)
              ? {
                  dateIso: data.n1Day.dateIso,
                  hourlyTemps: data.n1Day.hourlyTemps,
                  tempMin: typeof data.n1Day.tempMin === 'number' ? data.n1Day.tempMin : null,
                  tempMax: typeof data.n1Day.tempMax === 'number' ? data.n1Day.tempMax : null,
                  tempMean: typeof data.n1Day.tempMean === 'number' ? data.n1Day.tempMean : null,
                }
              : null,
          fetchedAt: data.fetchedAt || new Date().toISOString(),
          stale: data.stale,
        });
      } catch {
        // Silently keep observed-only view if offline
      }
    };
    void loadWeather();
    const timer = window.setInterval(() => void loadWeather(), 20 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const forecastOut24 = useMemo<Array<number | null>>(() => {
    const todayYmd = getParisTodayYmd();
    if (!weatherForecast || weatherForecast.dateIso !== todayYmd) {
      return new Array(24).fill(null);
    }
    return Array.from({ length: 24 }, (_, h) => {
      const v = weatherForecast.hourlyTemps[h];
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    });
  }, [weatherForecast]);

  const n1OutData = useMemo(() => {
    const todayYmd = getParisTodayYmd();
    const n1Iso = edateIso(todayYmd, -12);
    if (weatherForecast?.n1Day && weatherForecast.n1Day.dateIso === n1Iso) {
      const hourly = Array.from({ length: 24 }, (_, h) => {
        const v = weatherForecast.n1Day!.hourlyTemps[h];
        return typeof v === 'number' && Number.isFinite(v) ? v : null;
      });
      if (hourly.some((v) => v !== null)) {
        return {
          dateIso: n1Iso,
          hourly,
          tempMean: weatherForecast.n1Day.tempMean,
          tempMin: weatherForecast.n1Day.tempMin,
          tempMax: weatherForecast.n1Day.tempMax,
          isFlatFallback: false,
        };
      }
    }
    const excelMean =
      n1Iso in reference.meteo && Number.isFinite(reference.meteo[n1Iso])
        ? reference.meteo[n1Iso]
        : null;
    if (excelMean !== null) {
      return {
        dateIso: n1Iso,
        hourly: new Array<number | null>(24).fill(Math.round(excelMean * 10) / 10),
        tempMean: Math.round(excelMean * 10) / 10,
        tempMin: null,
        tempMax: null,
        isFlatFallback: true,
      };
    }
    return null;
  }, [weatherForecast, reference.meteo]);

  // --- Summer pool pump configuration (persisted in localStorage) ---
  const POOL_KEY = 'ecodan_pool_pump_config_v1';
  const [poolCfg, setPoolCfg] = useState<{
    enabled: boolean;
    powerW: number;
    startHour: number;
    endHour: number;
    activeStartMonth: number;
    activeEndMonth: number;
  }>(() => {
    const defaults = {
      enabled: true,
      powerW: 800,
      startHour: 9,
      endHour: 17,
      activeStartMonth: 5,
      activeEndMonth: 9,
    };
    try {
      const raw = window.localStorage.getItem(POOL_KEY);
      if (raw) {
        const p = JSON.parse(raw) as Partial<typeof defaults>;
        return {
          enabled: typeof p.enabled === 'boolean' ? p.enabled : defaults.enabled,
          powerW:
            typeof p.powerW === 'number' && Number.isFinite(p.powerW) && p.powerW >= 0
              ? Math.round(p.powerW)
              : defaults.powerW,
          startHour:
            typeof p.startHour === 'number' && p.startHour >= 0 && p.startHour <= 23
              ? Math.floor(p.startHour)
              : defaults.startHour,
          endHour:
            typeof p.endHour === 'number' && p.endHour >= 0 && p.endHour <= 23
              ? Math.floor(p.endHour)
              : defaults.endHour,
          activeStartMonth:
            typeof p.activeStartMonth === 'number' &&
            p.activeStartMonth >= 1 &&
            p.activeStartMonth <= 12
              ? Math.floor(p.activeStartMonth)
              : defaults.activeStartMonth,
          activeEndMonth:
            typeof p.activeEndMonth === 'number' &&
            p.activeEndMonth >= 1 &&
            p.activeEndMonth <= 12
              ? Math.floor(p.activeEndMonth)
              : defaults.activeEndMonth,
        };
      }
    } catch {
      // ignore storage errors
    }
    return defaults;
  });
  const [showPoolModal, setShowPoolModal] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(POOL_KEY, JSON.stringify(poolCfg));
    } catch {
      // ignore storage errors
    }
  }, [poolCfg]);

  const poolRunsAtHour = (h: number) => {
    if (poolCfg.startHour === poolCfg.endHour) return false;
    if (poolCfg.startHour < poolCfg.endHour) {
      return h >= poolCfg.startHour && h < poolCfg.endHour;
    }
    return h >= poolCfg.startHour || h < poolCfg.endHour;
  };
  const poolDailyHours =
    poolCfg.startHour === poolCfg.endHour
      ? 0
      : poolCfg.startHour < poolCfg.endHour
      ? poolCfg.endHour - poolCfg.startHour
      : 24 - poolCfg.startHour + poolCfg.endHour;
  const currentParisMonth = Number.parseInt(getParisTodayYmd().slice(5, 7), 10) || 12;
  const poolMonthActive =
    poolCfg.activeStartMonth <= poolCfg.activeEndMonth
      ? currentParisMonth >= poolCfg.activeStartMonth &&
        currentParisMonth <= poolCfg.activeEndMonth
      : currentParisMonth >= poolCfg.activeStartMonth ||
        currentParisMonth <= poolCfg.activeEndMonth;
  const poolActiveToday = poolCfg.enabled && poolMonthActive && poolCfg.powerW > 0 && poolDailyHours > 0;
  const poolDailyKwhCfg = poolCfg.enabled ? (poolCfg.powerW / 1000) * poolDailyHours : 0;
  const poolTodayKwh = poolActiveToday ? poolDailyKwhCfg : 0;

  // Today's pie breakdown from zoneStats
  const todayStats = state.zoneStats;
  const pieSlices = useMemo(() => {
    const regs: ZoneStatRegime[] = ['heating_z1', 'heating_z2', 'heating_both', 'dhw'];
    return regs.map((r) => {
      const found = todayStats?.regimes.find((x) => x.regime === r);
      return {
        regime: r,
        label: REGIME_COLORS[r].label,
        hex: REGIME_COLORS[r].hex,
        dot: REGIME_COLORS[r].dot,
        kwh: found?.elecKwh ?? 0,
        cost: found?.costEur ?? 0,
        min: found?.minutes ?? 0,
      };
    });
  }, [todayStats]);

  const totalPieKwh = pieSlices.reduce((a, s) => a + s.kwh, 0);
  const nonZeroPie = pieSlices.filter((s) => s.kwh > 0.01);

  const timeline = todayStats?.timeline ?? [];
  const totalTimelineMin = Math.max(
    1,
    timeline.reduce((a, s) => a + Math.max(1, s.minutes), 0)
  );

  const activeMinutes = todayStats?.activeMinutes ?? 0;
  const observedMinutes = todayStats?.observedMinutes ?? 0;
  const activeDayPct =
    observedMinutes > 0 ? Math.min(100, Math.round((activeMinutes / observedMinutes) * 100)) : 0;
  const activeHoursInt = Math.floor(activeMinutes / 60);
  const activeMinsRem = Math.round(activeMinutes % 60);

  const errors = state.errorLog ?? [];
  const hasError = errors.some((e) => e.severity === 'error');
  const hasWarning = errors.some((e) => e.severity === 'warning');
  const wifi = state.wifi;
  const isWifiOffline = Boolean(state.connection.connected && wifi && !wifi.online);
  // Count true compressor ON/OFF short cycles (< 15 min active run separated by >= 5 min idle stops).
  // Brief < 5 min idle dips (valve changeover, defrost pause, telemetry jitter) do not split a continuous run.
  let trueShortCycles = 0;
  let activeRunMin = 0;
  for (let i = 0; i < timeline.length; i++) {
    const seg = timeline[i];
    if (seg.regime !== 'idle') {
      activeRunMin += seg.minutes;
    } else if (seg.minutes >= 5) {
      if (activeRunMin > 0 && activeRunMin < 15) {
        trueShortCycles += 1;
      }
      activeRunMin = 0;
    }
  }

  const mediumReasons: string[] = [];
  if (hasWarning) mediumReasons.push('avertissement MELCloud');
  if (trueShortCycles >= 6) mediumReasons.push(`${trueShortCycles} courts-cycles (< 15 min)`);
  if (dailyCop > 0.1 && dailyCop < 2.2) mediumReasons.push(`COP jour modéré (${dailyCop.toFixed(2)})`);

  const pacHealth =
    hasError || isWifiOffline
      ? {
          label: 'Pas bon',
          textCls: 'text-red-600',
          dotCls: 'bg-red-500',
          barHex: '#EF4444',
          title: isWifiOffline
            ? 'Perte de liaison Wi-Fi MELCloud détectée sur la PAC'
            : 'Défaut FTC signalé par la PAC',
        }
      : mediumReasons.length > 0
      ? {
          label: 'Moyen',
          textCls: 'text-amber-600',
          dotCls: 'bg-amber-500',
          barHex: '#F59E0B',
          title: `Santé moyenne : ${mediumReasons.join(' · ')}`,
        }
      : {
          label: 'Excellent',
          textCls: 'text-emerald-600',
          dotCls: 'bg-emerald-500',
          barHex: '#10B981',
          title: `0 défaut FTC · fonctionnement continu et sain (${trueShortCycles} court-cycle${
            trueShortCycles > 1 ? 's' : ''
          } < 15 min · COP ${dailyCop > 0 ? dailyCop.toFixed(2) : '—'})`,
        };

  const wifiBarsActive = !wifi || !wifi.online
    ? 0
    : wifi.qualityPct >= 75
    ? 5
    : wifi.qualityPct >= 55
    ? 4
    : wifi.qualityPct >= 35
    ? 3
    : 1;

  const wifiTone =
    !wifi || !wifi.online || wifi.qualityPct < 35
      ? {
          label: wifi && !wifi.online ? 'Hors ligne' : wifi?.qualityLabel ?? 'Faible',
          textCls: 'text-red-600',
          hex: '#EF4444',
        }
      : wifi.qualityPct >= 75
      ? {
          label: wifi.qualityLabel,
          textCls: 'text-emerald-600',
          hex: '#10B981',
        }
      : {
          label: wifi.qualityLabel,
          textCls: 'text-amber-600',
          hex: '#F59E0B',
        };

  // --- Suivi PAC & N-1 indicators integrated into Dashboard ---
  const [dayCompMode, setDayCompMode] = useState<'extra' | 'refs'>('extra');
  const [recapCompMode, setRecapCompMode] = useState<'extra' | 'refs'>('extra');
  const [hoveredRecapBar, setHoveredRecapBar] = useState<string | null>(null);
  const [goalPeriod, setGoalPeriod] = useState<GoalPeriod>('monthly');
  const [goalMetric, setGoalMetric] = useState<GoalMetric>('edf_eur');
  const [zoomedChart, setZoomedChart] = useState<
    | 'day_extra'
    | 'day_comp'
    | 'annual_gauge'
    | 'budget_gauge'
    | 'season_gaz'
    | 'heating_year'
    | 'power_tach'
    | 'temp_bands'
    | null
  >(null);
  const [hoveredTachKey, setHoveredTachKey] = useState<string | null>(null);
  const [tachMode, setTachMode] = useState<'elec_pac' | 'elec_total' | 'therm'>('elec_pac');

  const extraAboTtc = useMemo(() => {
    try {
      const raw = window.localStorage.getItem('suivi_pac_extra_abo_ttc_v1');
      if (raw) {
        const parsed = parseFrFloat(raw);
        if (parsed !== null && parsed >= 0) return parsed;
      }
    } catch {
      // ignore
    }
    return reference.params.abo > 0 ? reference.params.abo : 0.96;
  }, [reference.params.abo]);

  const yestIso = yesterdayIso();
  const yestEntry = entries[yestIso];
  const yestHasEdf = Boolean(
    yestEntry && (yestEntry.edf_kwh !== null || yestEntry.edf_eur !== null)
  );
  const yestHasPacOnly = Boolean(
    yestEntry &&
      !yestHasEdf &&
      (yestEntry.pac_conso !== null || yestEntry.pac_prod !== null || yestEntry.temp !== null)
  );

  const verdictDay = useMemo(() => {
    if (yestHasEdf) {
      const match = suiviModel.days.find((d) => d.date === yestIso && d.depense !== null);
      if (match) return match;
    }
    return suiviModel.last;
  }, [yestHasEdf, yestIso, suiviModel.days, suiviModel.last]);

  const verdictDayExtra = useMemo(() => {
    if (!verdictDay || verdictDay.depense === null) return null;
    return computeDayExtra(
      reference,
      suiviModel,
      verdictDay.date,
      verdictDay.entry,
      verdictDay,
      extraAboTtc
    );
  }, [reference, suiviModel, verdictDay, extraAboTtc]);

  const monthOptions = useMemo(() => {
    const map = new Map<string, { ym: string; label: string; y: number; m: number }>();
    for (const d of suiviModel.days) {
      const ym = d.date.slice(0, 7);
      if (!map.has(ym)) {
        const [yStr, mStr] = ym.split('-');
        map.set(ym, {
          ym,
          label: `${mStr}/${yStr}`,
          y: Number(yStr),
          m: Number(mStr),
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.ym.localeCompare(a.ym));
  }, [suiviModel.days]);

  const [selectedYm, setSelectedYm] = useState<string>(() =>
    monthOptions.length ? monthOptions[0].ym : '2026-12'
  );
  const userPickedMonthRef = useRef(false);

  useEffect(() => {
    if (!monthOptions.length) return;
    if (!userPickedMonthRef.current || !monthOptions.some((o) => o.ym === selectedYm)) {
      setSelectedYm(monthOptions[0].ym);
    }
  }, [monthOptions, selectedYm]);

  const getGoalTarget = (period: GoalPeriod, metric: GoalMetric, ym: string): number => {
    if (period === 'annual') return consumptionGoals.annual[metric];
    const override = consumptionGoals.monthly.byMonth?.[ym]?.[metric];
    return override !== undefined ? override : consumptionGoals.monthly[metric];
  };

  const budgetAnalysis = useMemo(
    () => analyzePeriodBudget(suiviModel, reference, goalPeriod, selectedYm),
    [suiviModel, reference, goalPeriod, selectedYm]
  );

  const secondaryEuroTarget = useMemo(() => {
    if (goalMetric !== 'edf_eur' || budgetAnalysis.n1FullPeriodEur === null) return null;
    return Math.round(budgetAnalysis.n1FullPeriodEur);
  }, [goalMetric, budgetAnalysis.n1FullPeriodEur]);

  const periodStats = useMemo(() => {
    const scopeDays =
      goalPeriod === 'annual'
        ? suiviModel.days.filter(
            (d) => d.date >= suiviModel.kpi.hy0 && d.date <= suiviModel.kpi.hy1
          )
        : suiviModel.days.filter((d) => d.date.startsWith(selectedYm));

    const pacKwh = scopeDays.reduce((s, d) => s + (d.entry.pac_conso || 0), 0);
    const edfKwh = scopeDays.reduce((s, d) => s + (d.entry.edf_kwh || 0), 0);
    const edfEur = scopeDays.reduce((s, d) => s + (d.depense || 0), 0);

    const pacDays = scopeDays.filter((d) => d.entry.pac_conso !== null).length;
    const edfDays = scopeDays.filter((d) => d.entry.edf_kwh !== null).length;
    const eurDays = scopeDays.filter((d) => d.depense !== null).length;

    let totalPeriodDays = 365;
    if (goalPeriod === 'annual') {
      totalPeriodDays = diffDaysIso(suiviModel.kpi.hy0, suiviModel.kpi.hy1) + 1;
    } else {
      const [yStr, mStr] = selectedYm.split('-');
      const y = Number(yStr);
      const m = Number(mStr);
      if (y && m) totalPeriodDays = daysInMonth(y, m);
    }

    const periodLabel =
      goalPeriod === 'annual'
        ? `${fmtDateFr(suiviModel.kpi.hy0)} – ${fmtDateFr(suiviModel.kpi.hy1)}`
        : monthOptions.find((o) => o.ym === selectedYm)?.label || selectedYm;

    return {
      pac_kwh: { actual: pacKwh, days: pacDays },
      edf_kwh: { actual: edfKwh, days: edfDays },
      edf_eur: { actual: edfEur, days: eurDays },
      totalPeriodDays,
      periodLabel,
    };
  }, [goalPeriod, selectedYm, suiviModel.days, suiviModel.kpi.hy0, suiviModel.kpi.hy1, monthOptions]);

  const seasonEquivGaz = useMemo(() => {
    const sinceIso = suiviModel.kpi.hy0 || '2026-09-15';
    return computeSeasonEquivGaz(reference, suiviModel, sinceIso, extraAboTtc);
  }, [reference, suiviModel, extraAboTtc]);

  const pacAtN1Temp = useMemo(() => {
    const sinceIso = suiviModel.kpi.hy0 || '2026-09-15';
    return computePacAtN1Temp(reference, suiviModel, sinceIso, extraAboTtc);
  }, [reference, suiviModel, extraAboTtc]);

  const seasonTotals = useMemo(() => {
    const jours = suiviModel.months.reduce((s, m) => s + m.jours, 0);
    const reel = suiviModel.months.reduce((s, m) => s + m.reel, 0);
    const n1Eligible = suiviModel.months.filter((m) => m.ref_n1 !== null);
    const refN1 = n1Eligible.length
      ? n1Eligible.reduce((s, m) => s + (m.ref_n1 || 0), 0)
      : null;
    const eco = n1Eligible.length
      ? n1Eligible.reduce((s, m) => s + (m.eco || 0), 0)
      : null;
    const pctN1 = refN1 && eco !== null ? eco / refN1 : null;
    const pacKwh = suiviModel.hy_days.reduce((s, d) => s + (d.entry.pac_conso || 0), 0);
    const pacProd = suiviModel.hy_days.reduce((s, d) => s + (d.entry.pac_prod || 0), 0);
    const totalSpend = suiviModel.hy_days.reduce((s, d) => s + (d.depense || 0), 0);
    return { jours, reel, refN1, eco, pctN1, pacKwh, pacProd, totalSpend };
  }, [suiviModel.months, suiviModel.hy_days]);

  const backupHeaterStatus = useMemo(() => {
    const elecKw = Math.max(0, state.telemetry.electricalPowerW / 1000);
    const cop = state.telemetry.instantCop;
    const isRunning = state.operationMode !== 'off' && state.operationMode !== 'idle';
    if (state.telemetry.backupHeaterSource === 'melcloud') {
      return {
        state: state.telemetry.backupHeaterActive ? 'active' : 'inactive',
        label: state.telemetry.backupHeaterActive ? 'Appoint actif' : 'Appoint inactif',
        detail:
          state.telemetry.backupHeaterDetail ||
          (state.telemetry.backupHeaterActive ? 'Signal MELCloud actif' : 'Signal MELCloud inactif'),
      } as const;
    }
    if (elecKw > 7.0) {
      return {
        state: 'active',
        label: 'Appoint probable',
        detail: `Puissance élec. ${frNum(elecKw, 2)} kW > 7 kW (dépasse le compresseur seul)`,
      } as const;
    }
    if (isRunning && !state.telemetry.defrostActive && elecKw >= 2.5 && cop > 0 && cop <= 1.45) {
      return {
        state: 'suspected',
        label: 'Appoint suspecté',
        detail: `COP ${frNum(cop, 2)} proche de 1 à ${frNum(elecKw, 2)} kW`,
      } as const;
    }
    if (!isRunning) {
      return {
        state: 'inactive',
        label: 'Appoint arrêté',
        detail: 'PAC en veille / arrêt',
      } as const;
    }
    return {
      state: 'unavailable',
      label: 'Appoint non remonté',
      detail:
        state.telemetry.backupHeaterDetail ||
        'MELCloud Home ne fournit pas le contacteur · alerte auto > 7 kW ou COP ≤ 1,45',
    } as const;
  }, [
    state.operationMode,
    state.telemetry.electricalPowerW,
    state.telemetry.instantCop,
    state.telemetry.defrostActive,
    state.telemetry.backupHeaterActive,
    state.telemetry.backupHeaterSource,
    state.telemetry.backupHeaterDetail,
  ]);

  const powerLoadStats = useMemo(() => {
    const isElec = tachMode !== 'therm';
    const isDoubleMax = tachMode === 'elec_total';
    const MAX_POWER_KW = isDoubleMax ? 13 : isElec ? 7 : 14;
    const PRIMARY_MAX_KW = isDoubleMax ? 7 : undefined;
    const instantKw = Math.max(
      0,
      (isElec ? state.telemetry.electricalPowerW : state.telemetry.thermalPowerW) / 1000
    );
    const instantPct = (instantKw / MAX_POWER_KW) * 100;

    const todayYmd = getParisTodayYmd();
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(state.connection?.lastSyncAt || Date.now()));
    const hhRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? '12');
    const mmRaw = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const hoursToday = Math.max(0.25, Math.min(24, (hhRaw === 24 ? 0 : hhRaw) + mmRaw / 60));

    const liveTodayKwh = Math.max(
      0,
      (isElec ? state.telemetry.dailyElecKwh : state.telemetry.dailyThermalKwh) || 0
    );
    const dayAvgKw = liveTodayKwh / hoursToday;
    const dayPct = (dayAvgKw / MAX_POWER_KW) * 100;

    const weekStartYmd = addDaysIso(todayYmd, -6);
    const monthPrefix = todayYmd.slice(0, 7);
    const seasonStartYmd = reference.params.start || '2026-09-18';

    const peakFromHourly = (pts: EcodanState['hourlyHistory'] | undefined, prefix: string) => {
      let bestKw = 0;
      let bestLabel = '';
      for (const p of pts ?? []) {
        const kw = isElec
          ? Math.max(0, (p.elecPeakKwh || 0) + (p.elecOffPeakKwh || 0))
          : Math.max(0, p.thermalKwh || 0);
        if (kw > bestKw) {
          bestKw = kw;
          bestLabel = `${prefix}${p.label ? ` ${p.label}` : ''}`.trim();
        }
      }
      return { kw: bestKw, label: bestLabel };
    };

    const todayHourlyPeak = peakFromHourly(state.hourlyHistory, 'Pic');
    const todayPeak =
      instantKw >= todayHourlyPeak.kw
        ? { kw: instantKw, label: 'Pic live' }
        : todayHourlyPeak;

    const yestYmd = addDaysIso(todayYmd, -1);
    const yestPeak = peakFromHourly(state.yesterdayHourlyHistory, 'Pic hier');

    const buildPeriod = (
      startIso: string,
      onlyMonthPrefix?: string
    ): {
      avgKw: number | null;
      pct: number | null;
      maxKw: number | null;
      maxPct: number | null;
      maxLabel: string;
      totalKwh: number;
      hours: number;
      days: number;
    } => {
      const completed = suiviModel.days.filter((d) => {
        if (d.date >= todayYmd || d.date < startIso) return false;
        if (onlyMonthPrefix && !d.date.startsWith(onlyMonthPrefix)) return false;
        const val = isElec ? d.entry.pac_conso : d.entry.pac_prod;
        return val !== null && val >= 0;
      });
      const completedKwh = completed.reduce(
        (s, d) => s + ((isElec ? d.entry.pac_conso : d.entry.pac_prod) || 0),
        0
      );
      const completedHours = completed.length * 24;
      const totalKwh = completedKwh + liveTodayKwh;
      const totalHours = completedHours + hoursToday;

      let bestMaxKw = todayPeak.kw;
      let bestMaxLabel = todayPeak.label;
      const yestInPeriod =
        yestYmd >= startIso && (!onlyMonthPrefix || yestYmd.startsWith(onlyMonthPrefix));
      if (yestInPeriod && yestPeak.kw > bestMaxKw) {
        bestMaxKw = yestPeak.kw;
        bestMaxLabel = yestPeak.label;
      }
      for (const d of completed) {
        const val = (isElec ? d.entry.pac_conso : d.entry.pac_prod) || 0;
        const dayAvgKw = val / 24;
        if (dayAvgKw > bestMaxKw) {
          bestMaxKw = dayAvgKw;
          bestMaxLabel = `Moy. max ${fmtShortDateFr(d.date)}`;
        }
      }

      if (totalHours <= 0) {
        return {
          avgKw: null,
          pct: null,
          maxKw: null,
          maxPct: null,
          maxLabel: '',
          totalKwh: 0,
          hours: 0,
          days: 0,
        };
      }
      const avgKw = totalKwh / totalHours;
      return {
        avgKw,
        pct: (avgKw / MAX_POWER_KW) * 100,
        maxKw: bestMaxKw > 0 ? bestMaxKw : null,
        maxPct: bestMaxKw > 0 ? (bestMaxKw / MAX_POWER_KW) * 100 : null,
        maxLabel: bestMaxLabel,
        totalKwh,
        hours: totalHours,
        days: completed.length + 1,
      };
    };

    const week = buildPeriod(weekStartYmd);
    const month = buildPeriod(`${monthPrefix}-01`, monthPrefix);
    const season = buildPeriod(seasonStartYmd);

    const hInt = Math.floor(hoursToday);
    const mRem = Math.round((hoursToday - hInt) * 60);
    const todayDetail = `00h → ${String(hInt).padStart(2, '0')}h${String(mRem).padStart(2, '0')}`;

    const markers: PacPowerMarker[] = [
      {
        key: 'today',
        label: 'Journée (depuis minuit)',
        shortLabel: 'Journée',
        detail: todayDetail,
        avgKw: dayAvgKw,
        pct: dayPct,
        maxKw: todayPeak.kw > 0 ? todayPeak.kw : null,
        maxPct: todayPeak.kw > 0 ? (todayPeak.kw / MAX_POWER_KW) * 100 : null,
        maxLabel: todayPeak.label,
        totalKwh: liveTodayKwh,
        hours: hoursToday,
        color: '#38BDF8',
      },
      {
        key: 'week',
        label: 'Semaine (7 j)',
        shortLabel: 'Semaine',
        detail: `${week.days} j glissants`,
        avgKw: week.avgKw,
        pct: week.pct,
        maxKw: week.maxKw,
        maxPct: week.maxPct,
        maxLabel: week.maxLabel,
        totalKwh: week.totalKwh,
        hours: week.hours,
        color: '#A78BFA',
      },
      {
        key: 'month',
        label: 'Mois en cours',
        shortLabel: 'Mois',
        detail: `${month.days} j · ${monthPrefix.slice(5)}/${monthPrefix.slice(0, 4)}`,
        avgKw: month.avgKw,
        pct: month.pct,
        maxKw: month.maxKw,
        maxPct: month.maxPct,
        maxLabel: month.maxLabel,
        totalKwh: month.totalKwh,
        hours: month.hours,
        color: '#F59E0B',
      },
      {
        key: 'season',
        label: `Depuis ${fmtShortDateFr(seasonStartYmd)}`,
        shortLabel: `Depuis ${fmtShortDateFr(seasonStartYmd)}`,
        detail: `${season.days} j cumulés`,
        avgKw: season.avgKw,
        pct: season.pct,
        maxKw: season.maxKw,
        maxPct: season.maxPct,
        maxLabel: season.maxLabel,
        totalKwh: season.totalKwh,
        hours: season.hours,
        color: '#A3E635',
      },
    ];

    return {
      mode: tachMode,
      maxPowerKw: MAX_POWER_KW,
      primaryThresholdKw: PRIMARY_MAX_KW,
      warnThresholdKw: isElec ? 5 : undefined,
      showKwEndpoints: isElec,
      instantKw,
      instantPct,
      markers,
      seasonStartLabel: fmtShortDateFr(seasonStartYmd),
    };
  }, [
    tachMode,
    state.telemetry.electricalPowerW,
    state.telemetry.dailyElecKwh,
    state.telemetry.thermalPowerW,
    state.telemetry.dailyThermalKwh,
    state.hourlyHistory,
    state.yesterdayHourlyHistory,
    state.connection?.lastSyncAt,
    suiviModel.days,
    reference.params.start,
  ]);

  // 24h extrapolated forecast for PAC + household general electricity + summer pool pump
  const dayForecast = useMemo(() => {
    const obsElec = Math.max(0, state.telemetry.dailyElecKwh || 0);
    const obsTherm = Math.max(0, state.telemetry.dailyThermalKwh || 0);
    const obsCost = Math.max(0, state.telemetry.dailyCostEur || 0);
    const elapsedHours = Math.max(0.5, Math.min(24, currentParisHour + currentParisMinute / 60));

    const priceForHour = (h: number): number => {
      const t = state.tariff;
      if (t.plan === 'base') return t.basePriceEur;
      const isOffPeak =
        t.hcStartHour < t.hcEndHour
          ? h >= t.hcStartHour && h < t.hcEndHour
          : h >= t.hcStartHour || h < t.hcEndHour;
      if (t.plan === 'hphc') return isOffPeak ? t.hcPriceEur : t.hpPriceEur;
      if (t.tempoColorToday === 'rouge') return isOffPeak ? t.tempoRougeHcEur : t.tempoRougeHpEur;
      if (t.tempoColorToday === 'blanc') return isOffPeak ? t.tempoBlancHcEur : t.tempoBlancHpEur;
      return isOffPeak ? t.tempoBleuHcEur : t.tempoBleuHpEur;
    };

    const validPacDays = suiviModel.days.filter(
      (d) => d.entry.temp !== null && d.entry.pac_conso !== null && d.entry.pac_conso >= 0
    );
    const mildDays = validPacDays.filter((d) => (d.entry.temp ?? 0) >= 16);
    const ecsDailyElec =
      mildDays.length >= 2
        ? mildDays.reduce((s, d) => s + (d.entry.pac_conso || 0), 0) / mildDays.length
        : 2.0;
    const ecsDaysWithProd = mildDays.filter((d) => d.entry.pac_prod !== null && (d.entry.pac_conso || 0) > 0);
    const ecsCop =
      ecsDaysWithProd.length >= 1
        ? ecsDaysWithProd.reduce((s, d) => s + (d.entry.pac_prod || 0), 0) /
          Math.max(0.1, ecsDaysWithProd.reduce((s, d) => s + (d.entry.pac_conso || 0), 0))
        : 2.8;

    const heatDays = validPacDays.filter((d) => (d.entry.temp ?? 0) < 16);
    let regA = 32;
    let regB = -1.6;
    let hasReg = false;
    if (heatDays.length >= 3) {
      const n = heatDays.length;
      const sumX = heatDays.reduce((s, d) => s + d.entry.temp!, 0);
      const sumY = heatDays.reduce((s, d) => s + d.entry.pac_conso!, 0);
      const meanX = sumX / n;
      const meanY = sumY / n;
      let num = 0;
      let den = 0;
      for (const d of heatDays) {
        const dx = d.entry.temp! - meanX;
        num += dx * (d.entry.pac_conso! - meanY);
        den += dx * dx;
      }
      if (den > 2) {
        regB = Math.min(-0.2, Math.max(-4.5, num / den));
        regA = meanY - regB * meanX;
        hasReg = true;
      }
    }

    const basePacElecForTemp = (tempC: number): number => {
      if (tempC >= 16) return ecsDailyElec / 24;
      if (!hasReg) return Math.max(ecsDailyElec / 24, obsElec / elapsedHours);
      const predDaily = Math.max(ecsDailyElec, Math.min(90, regA + regB * tempC));
      return predDaily / 24;
    };

    const copForTemp = (tempC: number): number => {
      const near = validPacDays.filter(
        (d) =>
          d.entry.temp !== null &&
          Math.abs(d.entry.temp - tempC) <= 2.5 &&
          d.entry.pac_prod !== null &&
          (d.entry.pac_conso || 0) > 0.2
      );
      if (near.length >= 2) {
        const sumP = near.reduce((s, d) => s + (d.entry.pac_prod || 0), 0);
        const sumC = near.reduce((s, d) => s + (d.entry.pac_conso || 0), 0);
        if (sumC > 0.1) return Math.max(1.5, Math.min(5.5, sumP / sumC));
      }
      return dailyCop > 0 ? dailyCop : state.telemetry.seasonalCop || 3.2;
    };

    // Calibrate historical model slightly toward today's actual observed pace
    let modelElapsedSum = 0;
    for (let h = 0; h <= currentParisHour; h++) {
      const w = h < currentParisHour ? 1 : Math.max(0.05, currentParisMinute / 60);
      const tObs = todayOut24[h] ?? state.telemetry.outdoorTemp;
      modelElapsedSum += basePacElecForTemp(tObs) * w;
    }
    const rawRatio = modelElapsedSum > 0.2 ? obsElec / modelElapsedSum : 1;
    const confidence = Math.min(1, elapsedHours / 8);
    const calibFactor = 1 + (Math.max(0.65, Math.min(1.45, rawRatio)) - 1) * confidence;

    let remPacElec = 0;
    let remPacTherm = 0;
    let remPacCost = 0;
    let hasWeatherRem = false;
    let summerEcsOnlyHours = 0;

    for (let h = currentParisHour; h < 24; h++) {
      const w = h === currentParisHour ? Math.max(0, 1 - currentParisMinute / 60) : 1;
      if (w <= 0.01) continue;
      const fcTemp = forecastOut24[h];
      if (fcTemp !== null) hasWeatherRem = true;
      const tH = fcTemp ?? state.telemetry.outdoorTemp;
      const isSummerPoolHour = poolActiveToday && poolRunsAtHour(h) && tH >= 12;
      const isWarmHour = tH >= 16;
      if (isSummerPoolHour || isWarmHour) summerEcsOnlyHours += w;

      const hourElec =
        isWarmHour || isSummerPoolHour
          ? (ecsDailyElec / 24) * w
          : Math.max(ecsDailyElec / 24, Math.min(6.5, basePacElecForTemp(tH) * calibFactor)) * w;
      const hourCop = isWarmHour || isSummerPoolHour ? ecsCop : copForTemp(tH);
      remPacElec += hourElec;
      remPacTherm += hourElec * hourCop;
      remPacCost += hourElec * priceForHour(h);
    }

    const pacElec24h = obsElec + remPacElec;
    const pacTherm24h = obsTherm + remPacTherm;
    const pacCost24h = obsCost + remPacCost;
    const pacCop24h = pacElec24h > 0.1 ? pacTherm24h / pacElec24h : dailyCop;

    // General household non-PAC baseline from real EDF history (recent same-season preferred)
    const edfDays = suiviModel.days
      .filter(
        (d) =>
          d.entry.edf_kwh !== null &&
          d.entry.pac_conso !== null &&
          d.entry.edf_kwh >= d.entry.pac_conso
      )
      .sort((a, b) => b.date.localeCompare(a.date));
    const currentIsWarm = (weatherForecast?.tempMax ?? state.telemetry.outdoorTemp) >= 16;
    const seasonEdfDays = edfDays.filter((d) =>
      currentIsWarm ? (d.entry.temp ?? 0) >= 14 : (d.entry.temp ?? 0) < 14
    );
    const poolBase = (seasonEdfDays.length >= 4 ? seasonEdfDays : edfDays).slice(0, 21);
    const usedEdfHistory = poolBase.length > 0;
    const maisonBaseKwh = usedEdfHistory
      ? poolBase.reduce(
          (s, d) => s + Math.max(0, (d.entry.edf_kwh || 0) - (d.entry.pac_conso || 0)),
          0
        ) / poolBase.length
      : 11.5;

    let avgTariffSum = 0;
    for (let h = 0; h < 24; h++) avgTariffSum += priceForHour(h);
    const avgTariff = avgTariffSum / 24;

    const totalElec24h = pacElec24h + maisonBaseKwh + poolTodayKwh;
    const totalCost24h = pacCost24h + (maisonBaseKwh + poolTodayKwh) * avgTariff;
    const pacSharePct = totalElec24h > 0 ? Math.round((pacElec24h / totalElec24h) * 100) : 0;
    const poolSharePct =
      totalElec24h > 0 && poolTodayKwh > 0
        ? Math.max(1, Math.round((poolTodayKwh / totalElec24h) * 100))
        : 0;
    const maisonSharePct = Math.max(0, 100 - pacSharePct - poolSharePct);

    return {
      pacElec24h,
      pacTherm24h,
      pacCost24h,
      pacCop24h,
      maisonBaseKwh,
      poolTodayKwh,
      totalElec24h,
      totalCost24h,
      pacSharePct,
      maisonSharePct,
      poolSharePct,
      hasWeatherRem,
      summerEcsOnlyHours,
      usedEdfHistory,
      avgTariff,
      ecsDailyElec,
      ecsCop,
      basePacElecForTemp,
      copForTemp,
      priceForHour,
    };
  }, [
    state.telemetry.dailyElecKwh,
    state.telemetry.dailyThermalKwh,
    state.telemetry.dailyCostEur,
    state.telemetry.outdoorTemp,
    state.telemetry.seasonalCop,
    state.tariff,
    currentParisHour,
    currentParisMinute,
    todayOut24,
    forecastOut24,
    weatherForecast?.tempMax,
    suiviModel.days,
    dailyCop,
    poolActiveToday,
    poolTodayKwh,
    poolCfg.startHour,
    poolCfg.endHour,
  ]);

  // Recap card: "Aujourd’hui (EDF) vs références (€)" with past/future navigation
  const maxFutureOffset = Math.max(0, Math.min(6, weatherForecast?.futureDays.length ?? 0));
  const minPastOffset = useMemo(() => {
    const todayIso = getParisTodayYmd();
    const diff = diffDaysIso(todayIso, reference.params.start);
    return Math.min(-7, Math.max(-180, -Math.max(1, diff)));
  }, [reference.params.start]);

  const recapDayData = useMemo(() => {
    const todayIso = getParisTodayYmd();
    const safeOffset = Math.max(minPastOffset, Math.min(maxFutureOffset, recapOffset));
    const targetIso = addDaysIso(todayIso, safeOffset);

    const makeEmptyEntry = (): DayEntry => ({
      temp: null,
      pac_conso: null,
      pac_prod: null,
      cop_aff: null,
      edf_kwh: null,
      edf_eur: null,
      gaz_kwh: null,
      remarque: null,
    });

    let title = 'Aujourd’hui (EDF) vs réf.';
    let legendLabel = 'Jour J (extrap.)';
    let badgeText = 'Extrap. 24h';
    let badgeTone: 'sky' | 'amber' | 'slate' = 'sky';
    let computed: ComputedDay;
    let isProjected = false;
    let displayTemp: number | null = null;

    if (safeOffset === 0) {
      const validTodayTemps = todayOut24
        .map((t, h) => (h <= currentParisHour ? t : forecastOut24[h] ?? t))
        .filter((x): x is number => x !== null && Number.isFinite(x));
      displayTemp =
        validTodayTemps.length > 0
          ? validTodayTemps.reduce((s, v) => s + v, 0) / validTodayTemps.length
          : state.telemetry.outdoorTemp;
      const extrapEntry: DayEntry = {
        temp: displayTemp,
        pac_conso: dayForecast.pacElec24h,
        pac_prod: dayForecast.pacTherm24h,
        cop_aff: dayForecast.pacCop24h,
        edf_kwh: dayForecast.totalElec24h,
        edf_eur: dayForecast.totalCost24h + reference.params.abo,
        gaz_kwh: null,
        remarque: null,
      };
      computed = computeDay(reference, targetIso, extrapEntry);
      isProjected = true;
      badgeText = dayForecast.hasWeatherRem ? 'Extrap. 24h · Météo' : 'Extrap. 24h';
      badgeTone = 'sky';
    } else if (safeOffset > 0) {
      const fw = weatherForecast?.futureDays.find((d) => d.dateIso === targetIso) ?? null;
      const targetMonth = Number.parseInt(targetIso.slice(5, 7), 10);
      const poolMonthOn =
        poolCfg.activeStartMonth <= poolCfg.activeEndMonth
          ? targetMonth >= poolCfg.activeStartMonth && targetMonth <= poolCfg.activeEndMonth
          : targetMonth >= poolCfg.activeStartMonth || targetMonth <= poolCfg.activeEndMonth;
      const futurePoolActive =
        poolCfg.enabled && poolMonthOn && poolCfg.powerW > 0 && poolDailyHours > 0;
      const futurePoolKwh = futurePoolActive ? (poolCfg.powerW / 1000) * poolDailyHours : 0;

      if (fw) {
        const fallbackT = fw.tempMean ?? state.telemetry.outdoorTemp;
        let pacElec = 0;
        let pacTherm = 0;
        let pacCost = 0;
        for (let h = 0; h < 24; h++) {
          const tH = fw.hourlyTemps[h] ?? fallbackT;
          const isPoolH = futurePoolActive && poolRunsAtHour(h) && tH >= 12;
          const isWarmH = tH >= 16;
          const hElec =
            isWarmH || isPoolH
              ? dayForecast.ecsDailyElec / 24
              : Math.max(dayForecast.ecsDailyElec / 24, Math.min(6.5, dayForecast.basePacElecForTemp(tH)));
          const hCop = isWarmH || isPoolH ? dayForecast.ecsCop : dayForecast.copForTemp(tH);
          pacElec += hElec;
          pacTherm += hElec * hCop;
          pacCost += hElec * dayForecast.priceForHour(h);
        }
        const totalElec = pacElec + dayForecast.maisonBaseKwh + futurePoolKwh;
        const totalCost = pacCost + (dayForecast.maisonBaseKwh + futurePoolKwh) * dayForecast.avgTariff;
        displayTemp = fw.tempMean;
        const predEntry: DayEntry = {
          temp: displayTemp,
          pac_conso: pacElec,
          pac_prod: pacTherm,
          cop_aff: pacElec > 0.1 ? pacTherm / pacElec : null,
          edf_kwh: totalElec,
          edf_eur: totalCost + reference.params.abo,
          gaz_kwh: null,
          remarque: null,
        };
        computed = computeDay(reference, targetIso, predEntry);
      } else {
        computed = computeDay(reference, targetIso, makeEmptyEntry());
      }
      isProjected = true;
      title = safeOffset === 1 ? 'Demain (prév.) vs réf.' : `J+${safeOffset} (prév.) vs réf.`;
      legendLabel = `J+${safeOffset} (prév.)`;
      badgeText = fw ? 'Prévision météo' : 'Réf. seule';
      badgeTone = 'amber';
    } else {
      const existing = suiviModel.days.find((d) => d.date === targetIso);
      const rawEntry = entries[targetIso] ?? makeEmptyEntry();
      computed = existing ?? computeDay(reference, targetIso, rawEntry);
      displayTemp = computed.entry.temp;
      title = safeOffset === -1 ? 'Hier (EDF) vs réf.' : `${fmtShortDateFr(targetIso)} vs réf.`;
      legendLabel = 'Réel (EDF)';
      badgeText = computed.depense !== null ? 'Relevé réel' : 'Sans saisie EDF';
      badgeTone = 'slate';
    }

    const refBaseline = computed.ref_mean ?? computed.ref_n1;
    const deltaEur =
      computed.depense !== null && refBaseline !== null ? refBaseline - computed.depense : null;
    const deltaPct =
      deltaEur !== null && refBaseline && refBaseline > 0 ? (deltaEur / refBaseline) * 100 : null;

    const extra =
      computed.depense !== null && computed.entry.temp !== null
        ? computeDayExtra(reference, suiviModel, targetIso, computed.entry, computed, extraAboTtc)
        : null;
    const extraBaseline =
      extra && extra.ready ? extra.histMatchedEur ?? extra.n1AdjustedEur : null;
    const extraDeltaEur =
      computed.depense !== null && extraBaseline !== null ? extraBaseline - computed.depense : null;
    const extraDeltaPct =
      extraDeltaEur !== null && extraBaseline && extraBaseline > 0
        ? (extraDeltaEur / extraBaseline) * 100
        : null;

    return {
      offset: safeOffset,
      dateIso: targetIso,
      title,
      legendLabel,
      badgeText,
      badgeTone,
      computed,
      isProjected,
      displayTemp,
      refBaseline,
      deltaEur,
      deltaPct,
      extra,
      extraBaseline,
      extraDeltaEur,
      extraDeltaPct,
    };
  }, [
    recapOffset,
    minPastOffset,
    maxFutureOffset,
    todayOut24,
    forecastOut24,
    currentParisHour,
    state.telemetry.outdoorTemp,
    dayForecast,
    reference,
    suiviModel,
    extraAboTtc,
    weatherForecast?.futureDays,
    poolCfg.activeStartMonth,
    poolCfg.activeEndMonth,
    poolCfg.enabled,
    poolCfg.powerW,
    poolCfg.startHour,
    poolCfg.endHour,
    poolDailyHours,
    entries,
  ]);

  return (
    <div className="space-y-6">
      {/* Row 1: KPI 1 (Performance) + Grouped Conso/Prod Bubble + KPI Puissance */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Grouped KPI 1+2 Bubble: Consommation aujourd'hui + Production thermique aujourd'hui + Prévision 24h pleine largeur */}
        <div className="sm:col-span-2 xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Left half: Consommation aujourd'hui */}
            <div className="flex flex-col justify-between gap-3 md:pr-6 md:border-r md:border-slate-100">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-500">
                    Consommation aujourd’hui
                  </span>
                  <Zap className="w-4 h-4 text-sky-600 shrink-0" />
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline">
                    <span className="text-[26px] 2xl:text-3xl font-mono font-semibold tabular-nums text-sky-600">
                      {state.telemetry.dailyElecKwh.toFixed(1)}
                    </span>
                    <span className="text-sm font-mono font-medium text-sky-600 ml-1">kWh</span>
                  </div>
                  <span className="text-lg font-mono font-semibold tabular-nums text-slate-900">
                    {state.telemetry.dailyCostEur.toFixed(2)} €
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-500">
                  {state.tariff.plan === 'base'
                    ? `Tarif Base (${state.tariff.basePriceEur.toFixed(4)} €/kWh)`
                    : state.tariff.currentIsOffPeak
                    ? `Heures Creuses (${state.tariff.hcPriceEur.toFixed(4)} €/kWh)`
                    : `Heures Pleines (${state.tariff.hpPriceEur.toFixed(4)} €/kWh)`}
                </div>
              </div>

              <svg viewBox="0 0 220 40" className="w-full h-10" aria-hidden="true">
                {hourlyBars.map((val, idx) => {
                  const barW = 220 / 24 - 2;
                  const x = idx * (220 / 24) + 1;
                  const isElapsed = idx <= currentParisHour;
                  const isActive = isElapsed && val > 0.05;
                  const h = isElapsed ? Math.max(2, (val / maxBarKwh) * 36) : 2;
                  return (
                    <rect
                      key={idx}
                      x={x}
                      y={38 - h}
                      width={barW}
                      height={h}
                      rx={1.5}
                      fill={isActive ? '#0284C7' : '#94A3B8'}
                      opacity={isActive ? 0.92 : isElapsed ? 0.35 : 0.4}
                    />
                  );
                })}
              </svg>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
                <span
                  className="whitespace-nowrap truncate"
                  title={
                    yestFullElec > 0
                      ? `Hier à la même heure (00h00 → ${currentParisTimeLabel}) : ${yestSameHourElec.toFixed(1)} kWh (${yestSameHourCost.toFixed(2)} €) · Journée complète hier : ${yestFullElec.toFixed(1)} kWh (${yestFullCost.toFixed(2)} €)`
                      : undefined
                  }
                >
                  Hier {currentParisTimeLabel} :{' '}
                  {yestSameHourElec > 0 || yestFullElec > 0
                    ? `${yestSameHourElec.toFixed(1)} kWh (${yestSameHourCost.toFixed(2)} €)`
                    : '—'}
                </span>
                <span className="whitespace-nowrap shrink-0">
                  ~{state.telemetry.monthlyProjectedEur.toFixed(0)} €/m
                </span>
              </div>
            </div>

            {/* Right half: Production thermique aujourd'hui */}
            <div className="flex flex-col justify-between gap-3 pt-4 border-t border-slate-100 md:pt-0 md:border-t-0">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-500">
                    Production thermique aujourd’hui
                  </span>
                  <Flame className="w-4 h-4 text-amber-600 shrink-0" />
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline">
                    <span className="text-[26px] 2xl:text-3xl font-mono font-semibold tabular-nums text-amber-600">
                      {state.telemetry.dailyThermalKwh.toFixed(1)}
                    </span>
                    <span className="text-sm font-mono font-medium text-amber-600 ml-1">kWh</span>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-amber-700 font-medium">
                  Chaleur gratuite air : {state.telemetry.dailyFreeAirKwh.toFixed(1)} kWh ({freeAirPct}%)
                </div>
              </div>

              <svg viewBox="0 0 220 44" className="w-full h-11 overflow-visible" aria-hidden="true">
                <defs>
                  <linearGradient id="dashThermGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.3" />
                    <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {thermSpark.remainingLine && (
                  <polyline
                    points={thermSpark.remainingLine}
                    fill="none"
                    stroke="#94A3B8"
                    strokeOpacity="0.55"
                    strokeWidth="2"
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                  />
                )}
                <polygon points={thermSpark.elapsedArea} fill="url(#dashThermGrad)" />
                <polyline
                  points={thermSpark.elapsedLine}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={thermSpark.lastX}
                  cy={thermSpark.lastY}
                  r="3"
                  fill="#F59E0B"
                  stroke="var(--chart-dot-stroke)"
                  strokeWidth="1.2"
                />
              </svg>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500">
                <span
                  className="whitespace-nowrap truncate"
                  title={
                    yestFullTherm > 0
                      ? `Hier à la même heure (00h00 → ${currentParisTimeLabel}) : ${yestSameHourTherm.toFixed(1)} kWh · Journée complète hier : ${yestFullTherm.toFixed(1)} kWh`
                      : undefined
                  }
                >
                  Hier {currentParisTimeLabel} :{' '}
                  {yestSameHourTherm > 0 || yestFullTherm > 0
                    ? `${yestSameHourTherm.toFixed(1)} kWh`
                    : '—'}
                </span>
                <span className="whitespace-nowrap shrink-0">
                  Gain air :{' '}
                  {(
                    state.telemetry.dailyFreeAirKwh * state.tariff.currentPriceEurPerKwh
                  ).toFixed(2)}{' '}
                  €
                </span>
              </div>
            </div>
          </div>

          {/* Full-width 24h forecast strip (spans both Consommation & Production thermique) */}
          {(() => {
            const mNames = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
            const poolSeasonTxt = `${mNames[(poolCfg.activeStartMonth - 1) % 12]}–${mNames[(poolCfg.activeEndMonth - 1) % 12]}`;
            return (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="font-semibold text-slate-800 whitespace-nowrap">
                      Prévision 24h (00h → minuit)
                    </span>
                    <span
                      className={`text-[10px] font-medium whitespace-nowrap ${
                        dayForecast.hasWeatherRem ? 'text-amber-600' : 'text-slate-500'
                      }`}
                      title="Passé : relevés sonde extérieure MELCloud · Reste du jour : prévision horaire Open-Meteo (La Biolle 73410)"
                    >
                      · {dayForecast.hasWeatherRem ? 'Open-Meteo La Biolle' : 'sur relevés PAC'}
                    </span>
                  </div>

                  {/* Always-visible pool pump status button */}
                  <button
                    type="button"
                    onClick={() => setShowPoolModal(true)}
                    title={
                      poolActiveToday
                        ? `Pompe piscine comptée dans la prévision (+${frNum(poolTodayKwh, 1)} kWh · ${poolDailyHours} h à ${poolCfg.powerW} W). Cliquez pour régler.`
                        : !poolCfg.enabled
                        ? 'Pompe piscine désactivée. Cliquez pour activer/régler.'
                        : `Pompe piscine actuellement arrêtée (programmée active ${poolSeasonTxt}, ${poolCfg.powerW} W). Cliquez pour régler.`
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      poolActiveToday
                        ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-500 font-semibold'
                        : 'border-slate-200/80 bg-white text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        poolActiveToday ? 'bg-cyan-400' : 'bg-slate-400'
                      }`}
                    />
                    {poolActiveToday
                      ? `Piscine ON (+${frNum(poolTodayKwh, 1)} kWh)`
                      : !poolCfg.enabled
                      ? 'Piscine désactivée'
                      : `Piscine OFF · active ${poolSeasonTxt}`}
                    <SlidersHorizontal className="w-2.5 h-2.5 opacity-75 shrink-0" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 flex flex-col gap-0.5 min-w-0">
                    <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                      PAC élec.
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-sky-600 whitespace-nowrap">
                      {frNum(dayForecast.pacElec24h, 1)} kWh · {frNum(dayForecast.pacCost24h, 2)} €
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 flex flex-col gap-0.5 min-w-0">
                    <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                      Therm. / COP
                    </span>
                    <span className="font-mono text-xs font-semibold tabular-nums text-amber-600 whitespace-nowrap">
                      ~{frNum(dayForecast.pacTherm24h, 0)} kWh · {frNum(dayForecast.pacCop24h, 2)}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-200/70 bg-white px-2.5 py-1.5 flex flex-col gap-0.5 min-w-0">
                    <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                      Général élec. (TTC)
                    </span>
                    <span
                      title={`Total 24h TTC abonnement élec. inclus (+${frNum(reference.params.abo, 2)} €/j)`}
                      className="font-mono text-xs font-semibold tabular-nums text-slate-900 whitespace-nowrap"
                    >
                      ~{frNum(dayForecast.totalElec24h, 1)} kWh · ~{frNum(dayForecast.totalCost24h + reference.params.abo, 2)} €
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <div className="flex-1 min-w-[140px] h-1.5 rounded-full overflow-hidden flex bg-slate-200/80">
                    <div
                      className="h-full bg-sky-500"
                      style={{ width: `${dayForecast.pacSharePct}%` }}
                      title={`PAC : ${dayForecast.pacSharePct} % (${frNum(dayForecast.pacElec24h, 1)} kWh)`}
                    />
                    {dayForecast.poolSharePct > 0 && (
                      <div
                        className="h-full bg-cyan-400"
                        style={{ width: `${dayForecast.poolSharePct}%` }}
                        title={`Piscine : ${dayForecast.poolSharePct} % (${frNum(dayForecast.poolTodayKwh, 1)} kWh)`}
                      />
                    )}
                    <div
                      className="h-full bg-slate-400/75"
                      style={{ width: `${dayForecast.maisonSharePct}%` }}
                      title={`Maison hors PAC : ${dayForecast.maisonSharePct} % (${frNum(dayForecast.maisonBaseKwh, 1)} kWh)`}
                    />
                  </div>
                  <div className="flex items-center gap-2.5 text-[10.5px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-sky-500" />
                      PAC {dayForecast.pacSharePct}%
                    </span>
                    {dayForecast.poolSharePct > 0 && (
                      <span className="inline-flex items-center gap-1 text-cyan-500 font-semibold">
                        <span className="w-2 h-2 rounded-xs bg-cyan-400" />
                        Pisc. {dayForecast.poolSharePct}%
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1">
                      <span className="w-2 h-2 rounded-xs bg-slate-400/75" />
                      Maison {dayForecast.maisonSharePct}%
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        {/* Column 3: Stacked compact Performance (COP) + Puissance active instantanée */}
        <div className="flex flex-col gap-3 min-w-0">
          {/* KPI 3 (compact 1/2 height): Performance aujourd'hui (COP) */}
          <div className="flex-1 bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col justify-between gap-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-500 truncate">
                Performance aujourd’hui (COP)
              </span>
              <Gauge className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            </div>

            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl font-mono font-semibold tabular-nums text-emerald-600 leading-none">
                {dailyCop > 0 ? dailyCop.toFixed(2) : '—'}
              </span>
              {yestSameHourCop > 0 && (
                <span
                  title={`COP hier à ${currentParisTimeLabel} : ${yestSameHourCop.toFixed(2)} (journée complète hier : ${yestFullCop.toFixed(2)})`}
                  className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded whitespace-nowrap ${
                    copDelta >= 0
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {copDelta >= 0 ? '+' : ''}
                  {copDelta.toFixed(2)} vs hier
                </span>
              )}
            </div>

            <svg viewBox="0 0 220 30" className="w-full h-7 overflow-visible" aria-hidden="true">
              <defs>
                <linearGradient id="dashCopGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
                </linearGradient>
              </defs>
              <g transform="scale(1, 0.68)">
                {copSpark.remainingLine && (
                  <polyline
                    points={copSpark.remainingLine}
                    fill="none"
                    stroke="#94A3B8"
                    strokeOpacity="0.55"
                    strokeWidth="2.4"
                    strokeDasharray="4 3"
                    strokeLinecap="round"
                  />
                )}
                <polygon points={copSpark.elapsedArea} fill="url(#dashCopGrad)" />
                <polyline
                  points={copSpark.elapsedLine}
                  fill="none"
                  stroke="#10B981"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <circle
                  cx={copSpark.lastX}
                  cy={copSpark.lastY}
                  r="3.2"
                  fill="#10B981"
                  stroke="var(--chart-dot-stroke)"
                  strokeWidth="1.2"
                />
              </g>
            </svg>

            <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10.5px] font-mono tabular-nums text-slate-500">
              <span title="SCOP glissant sur les 15 derniers jours">
                SCOP 15j : {state.telemetry.seasonalCop.toFixed(2)}
              </span>
              <span title="Écart entre température Départ et Retour d’eau (1 K = 1 °C d’écart)">
                ΔT : {state.telemetry.deltaTK.toFixed(1)} K
              </span>
            </div>
          </div>

          {/* KPI 4 (compact 1/2 height): Puissance active instantanée */}
          <div className="flex-1 bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col justify-between gap-1.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-500 truncate">
                Puissance active instantanée
              </span>
              <Activity className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            </div>

            <div className="flex items-center justify-between gap-1 whitespace-nowrap">
              <div className="flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-sky-600 leading-none">
                  {(state.telemetry.electricalPowerW / 1000).toFixed(2)}
                </span>
                <span className="text-xs font-mono font-medium text-sky-600 ml-0.5">kW</span>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <div className="flex items-baseline">
                <span className="text-xl font-mono font-semibold tabular-nums text-amber-600 leading-none">
                  {(state.telemetry.thermalPowerW / 1000).toFixed(2)}
                </span>
                <span className="text-xs font-mono font-medium text-amber-600 ml-0.5">kW</span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="font-mono font-semibold tabular-nums text-emerald-600 whitespace-nowrap">
                COP inst. : {state.telemetry.instantCop > 0 ? state.telemetry.instantCop.toFixed(2) : '—'}
              </span>
              <span className="font-medium text-slate-700 truncate">
                {operationModeLabel(state.operationMode)}
              </span>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums">
                <span className="text-slate-500 whitespace-nowrap">
                  Act. {observedMinutes > 0 ? `${activeDayPct}% (${activeHoursInt}h${String(activeMinsRem).padStart(2, '0')})` : '—'}
                </span>
                <span
                  title={pacHealth.title}
                  className={`inline-flex items-center gap-1 font-sans font-semibold whitespace-nowrap ${pacHealth.textCls}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${pacHealth.dotCls}`} />
                  {pacHealth.label}
                </span>
              </div>
              <svg viewBox="0 0 200 6" className="w-full h-1.5 rounded-full overflow-hidden" aria-hidden="true">
                <rect x={0} y={0} width={200} height={6} rx={3} fill="#E2E8F0" />
                <rect
                  x={0}
                  y={0}
                  width={observedMinutes > 0 ? Math.max(activeDayPct > 0 ? 6 : 0, Math.min(200, activeDayPct * 2)) : 0}
                  height={6}
                  rx={3}
                  fill={pacHealth.barHex}
                />
              </svg>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('mirror_wifi')}
              title="Ouvrir le diagnostic signal Wi-Fi"
              className="w-full pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums text-slate-500 hover:opacity-85 transition-opacity"
            >
              <span className={`inline-flex items-center gap-1 font-sans font-semibold ${wifiTone.textCls}`}>
                <svg viewBox="0 0 20 14" className="w-3.5 h-3 shrink-0" aria-hidden="true">
                  {[4, 6.5, 9, 11.5, 14].map((barH, idx) => (
                    <rect
                      key={idx}
                      x={idx * 4}
                      y={14 - barH}
                      width={2.6}
                      height={barH}
                      rx={0.8}
                      fill={idx < wifiBarsActive ? wifiTone.hex : '#64748B'}
                      opacity={idx < wifiBarsActive ? 1 : 0.3}
                    />
                  ))}
                </svg>
                Wi-Fi {wifiTone.label}
              </span>
              <span>
                {wifi ? `${wifi.rssiDbm} dBm · ${wifi.qualityPct}%` : 'Non mesuré'}
              </span>
            </button>
          </div>
        </div>

        {/* Column 4: Aujourd’hui (EDF) vs références (€) with past/future navigation */}
        {(() => {
          const dep = recapDayData.computed.depense;
          const extra = recapDayData.extra;
          const hasRecapExtra = Boolean(
            extra?.ready && (extra.histMatchedEur !== null || extra.n1AdjustedEur !== null)
          );
          const effectiveRecapMode =
            recapCompMode === 'extra' && hasRecapExtra ? 'extra' : 'refs';

          // Always compute both gain baselines: raw calendar N-1 (fallback Moy.) & equal-T° (~T°)
          const calRefValue = recapDayData.computed.ref_n1 ?? recapDayData.computed.ref_mean;
          const calRefLabel =
            recapDayData.computed.ref_n1 !== null ? 'vs N-1' : 'vs moy.';
          const calRefSub =
            recapDayData.computed.ref_n1 !== null
              ? `${frNum(recapDayData.computed.ref_n1, 2)} €${
                  extra?.tempN1Ref !== null && extra?.tempN1Ref !== undefined
                    ? ` · ${frNum(extra.tempN1Ref, 1)}°`
                    : ''
                }`
              : recapDayData.computed.ref_mean !== null
              ? `${frNum(recapDayData.computed.ref_mean, 2)} € · moy.`
              : '—';
          const calGainEur = dep !== null && calRefValue !== null ? calRefValue - dep : null;
          const calGainPct =
            calGainEur !== null && calRefValue && calRefValue > 0
              ? (calGainEur / calRefValue) * 100
              : null;

          const tempRefValue = extra?.histMatchedEur ?? extra?.n1AdjustedEur ?? null;
          const tempRefTempLabel =
            extra && extra.histMatchedEur !== null
              ? `~${frNum(extra.histMatchedAvgTemp ?? extra.tempToday, 1)}°`
              : extra?.tempToday !== undefined
              ? `${frNum(extra.tempToday, 1)}°`
              : '';
          const tempRefLabel =
            extra && extra.histMatchedEur !== null ? `vs ${tempRefTempLabel}` : 'vs N-1 cor.';
          const tempRefSub =
            extra && extra.histMatchedEur !== null
              ? `${frNum(extra.histMatchedEur, 2)} € · ${extra.histMatchedCount} j ${
                  extra.histMatchedSource || 'N-1'
                }`
              : extra && extra.n1AdjustedEur !== null
              ? `${frNum(extra.n1AdjustedEur, 2)} € · cor.`
              : '—';
          const tempGainEur = dep !== null && tempRefValue !== null ? tempRefValue - dep : null;
          const tempGainPct =
            tempGainEur !== null && tempRefValue && tempRefValue > 0
              ? (tempGainEur / tempRefValue) * 100
              : null;

          interface RecapBar {
            key: string;
            label: string;
            sub: string;
            value: number;
            barClass: string;
            valueClass: string;
            detail: string;
            bold?: boolean;
          }

          const shortTodayLabel =
            recapDayData.offset === 0
              ? 'Jour J'
              : recapDayData.offset > 0
              ? `J+${recapDayData.offset}`
              : 'Réel';
          const todayTempSub =
            recapDayData.displayTemp !== null ? `${frNum(recapDayData.displayTemp, 1)}°` : '—';

          const bars: RecapBar[] = [];
          if (effectiveRecapMode === 'extra' && extra) {
            if (dep !== null) {
              bars.push({
                key: 'today',
                label: shortTodayLabel,
                sub: todayTempSub,
                value: dep,
                barClass: 'bg-teal-400',
                valueClass: 'text-teal-600',
                detail: `${recapDayData.legendLabel} : ${frNum(dep, 2)} € TTC (abo incl.)`,
                bold: true,
              });
            }
            if (extra.histMatchedEur !== null) {
              bars.push({
                key: 'hist',
                label: `~${frNum(extra.histMatchedAvgTemp ?? extra.tempToday, 1)}°`,
                sub: `${extra.histMatchedCount} j ${extra.histMatchedSource || 'N-1'}`,
                value: extra.histMatchedEur,
                barClass: 'bg-orange-400',
                valueClass: 'text-slate-900',
                detail:
                  extra.histMatchedLabel ||
                  `Moy. de ${extra.histMatchedCount} j à température égale`,
                bold: true,
              });
            }
            if (extra.n1AdjustedEur !== null) {
              bars.push({
                key: 'n1adj',
                label: 'N-1 cor.',
                sub:
                  extra.tempN1Ref !== null
                    ? `${frNum(extra.tempN1Ref, 1)}→${frNum(extra.tempToday, 1)}°`
                    : todayTempSub,
                value: extra.n1AdjustedEur,
                barClass: 'bg-sky-400',
                valueClass: 'text-slate-900',
                detail:
                  extra.extrapSourceLabel || 'Date calendaire N-1 corrigée à température égale',
              });
            }
            if (recapDayData.computed.ref_n1 !== null) {
              bars.push({
                key: 'n1',
                label: 'N-1',
                sub:
                  extra.tempN1Ref !== null ? `${frNum(extra.tempN1Ref, 1)}°` : 'Brut',
                value: recapDayData.computed.ref_n1,
                barClass: 'bg-indigo-400',
                valueClass: 'text-slate-900',
                detail: `Même date N-1 (gaz + élec. TTC)${
                  extra.tempN1Ref !== null ? ` à ${frNum(extra.tempN1Ref, 1)} °C` : ''
                }`,
              });
            }
          } else {
            if (dep !== null) {
              bars.push({
                key: 'today',
                label: shortTodayLabel,
                sub: todayTempSub,
                value: dep,
                barClass: 'bg-teal-400',
                valueClass: 'text-teal-600',
                detail: `${recapDayData.legendLabel} : ${frNum(dep, 2)} € TTC (abo incl.)`,
                bold: true,
              });
            }
            const refItems: Array<{ k: string; l: string; v: number | null; c: string; d: string }> = [
              {
                k: 'n1',
                l: 'N-1',
                v: recapDayData.computed.refs[0],
                c: 'bg-indigo-400',
                d: 'Même date N-1 (gaz + élec. TTC)',
              },
              {
                k: 'n2',
                l: 'N-2',
                v: recapDayData.computed.refs[1],
                c: 'bg-sky-400',
                d: 'Même date N-2 (gaz + élec. TTC)',
              },
              {
                k: 'n3',
                l: 'N-3',
                v: recapDayData.computed.refs[2],
                c: 'bg-sky-400',
                d: 'Même date N-3 (gaz + élec. TTC)',
              },
              {
                k: 'mean',
                l: 'Moy.',
                v: recapDayData.computed.ref_mean,
                c: 'bg-orange-400',
                d: 'Moyenne des années de référence',
              },
            ];
            for (const it of refItems) {
              if (it.v !== null) {
                bars.push({
                  key: it.k,
                  label: it.l,
                  sub: 'Réf.',
                  value: it.v,
                  barClass: it.c,
                  valueClass: 'text-slate-900',
                  detail: it.d,
                  bold: it.k === 'n1' || it.k === 'mean',
                });
              }
            }
          }

          const maxVal = Math.max(
            1,
            ...bars.map((b) => b.value)
          );
          const scaleMax = Math.ceil((maxVal * 1.12) / 5) * 5;
          const activeBar = hoveredRecapBar
            ? bars.find((b) => b.key === hoveredRecapBar) ?? null
            : null;

          return (
            <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-2.5 min-w-0">
              {/* Row 1: Title + Prev/Today/Next */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className="text-xs font-semibold text-slate-900 truncate"
                    title={recapDayData.title}
                  >
                    {recapDayData.title}
                  </span>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setRecapOffset((v) => Math.max(minPastOffset, v - 1))}
                      disabled={recapDayData.offset <= minPastOffset}
                      aria-label="Jour précédent"
                      title="Jour précédent"
                      className="p-1 rounded-md border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    {recapDayData.offset !== 0 && (
                      <button
                        type="button"
                        onClick={() => setRecapOffset(0)}
                        title="Revenir à aujourd’hui (extrapolation)"
                        className="px-1.5 py-0.5 rounded-md border border-sky-200 bg-sky-50 text-[10px] font-mono font-semibold text-sky-700 hover:bg-sky-100 transition-colors"
                      >
                        J
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setRecapOffset((v) => Math.min(maxFutureOffset, v + 1))}
                      disabled={recapDayData.offset >= maxFutureOffset}
                      aria-label="Jour suivant"
                      title={
                        maxFutureOffset > 0
                          ? 'Jour suivant (prévision météo)'
                          : 'Prévisions météo indisponibles'
                      }
                      className="p-1 rounded-md border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Row 2: Date + badge + toggle */}
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 text-[10.5px] min-w-0">
                    <span className="font-mono text-slate-600 whitespace-nowrap">
                      {fmtShortDateFr(recapDayData.dateIso)}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold whitespace-nowrap ${
                        recapDayData.badgeTone === 'sky'
                          ? 'bg-sky-50 text-sky-700'
                          : recapDayData.badgeTone === 'amber'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {recapDayData.badgeText}
                    </span>
                  </div>
                  {hasRecapExtra && (
                    <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-[10px] font-medium shrink-0">
                      <button
                        type="button"
                        onClick={() => setRecapCompMode('extra')}
                        className={`rounded px-1.5 py-0.5 transition whitespace-nowrap ${
                          effectiveRecapMode === 'extra'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        À T° =
                      </button>
                      <button
                        type="button"
                        onClick={() => setRecapCompMode('refs')}
                        className={`rounded px-1.5 py-0.5 transition whitespace-nowrap ${
                          effectiveRecapMode === 'refs'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        N-1/2/3
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Gain summary strip: BOTH N-1 AND same-T° always visible */}
              <div className="grid grid-cols-2 gap-1.5">
                <div
                  title={`Gain estimé par rapport à la référence calendaire ${
                    recapDayData.computed.ref_n1 !== null ? 'N-1' : 'moyenne N-1/2/3'
                  } (TTC, abonnement inclus)`}
                  className={`rounded-lg border px-2 py-1.5 min-w-0 ${
                    calGainEur === null
                      ? 'border-slate-200 bg-slate-50'
                      : calGainEur >= 0
                      ? 'border-emerald-200 bg-emerald-50'
                      : 'border-amber-200 bg-amber-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[10px] text-slate-600">
                    <span className="font-semibold truncate">{calRefLabel}</span>
                    {calGainPct !== null && (
                      <span
                        className={`font-mono font-semibold tabular-nums shrink-0 ${
                          calGainEur! >= 0 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {calGainEur! >= 0 ? '−' : '+'}
                        {Math.round(Math.abs(calGainPct))}%
                      </span>
                    )}
                  </div>
                  <div
                    className={`font-mono text-sm font-bold tabular-nums leading-tight mt-0.5 ${
                      calGainEur === null
                        ? 'text-slate-500'
                        : calGainEur >= 0
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {calGainEur !== null
                      ? `${calGainEur >= 0 ? '−' : '+'}${frNum(Math.abs(calGainEur), 2)} €`
                      : '—'}
                  </div>
                  <div className="text-[9.5px] font-mono text-slate-500 truncate mt-0.5">
                    {calRefSub}
                  </div>
                </div>

                <div
                  title="Gain estimé à température extérieure égale (TTC, abonnement inclus)"
                  className={`rounded-lg border px-2 py-1.5 min-w-0 ${
                    tempGainEur === null
                      ? 'border-slate-200 bg-slate-50'
                      : tempGainEur >= 0
                      ? 'border-emerald-200 bg-emerald-50'
                      : 'border-amber-200 bg-amber-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[10px] text-slate-600">
                    <span className="font-semibold truncate">{tempRefLabel}</span>
                    {tempGainPct !== null && (
                      <span
                        className={`font-mono font-semibold tabular-nums shrink-0 ${
                          tempGainEur! >= 0 ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {tempGainEur! >= 0 ? '−' : '+'}
                        {Math.round(Math.abs(tempGainPct))}%
                      </span>
                    )}
                  </div>
                  <div
                    className={`font-mono text-sm font-bold tabular-nums leading-tight mt-0.5 ${
                      tempGainEur === null
                        ? 'text-slate-500'
                        : tempGainEur >= 0
                        ? 'text-emerald-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {tempGainEur !== null
                      ? `${tempGainEur >= 0 ? '−' : '+'}${frNum(Math.abs(tempGainEur), 2)} €`
                      : '—'}
                  </div>
                  <div className="text-[9.5px] font-mono text-slate-500 truncate mt-0.5">
                    {tempRefSub}
                  </div>
                </div>
              </div>

              {/* Full-height crisp HTML/CSS bar chart (no SVG shrinking, zero wasted space) */}
              {bars.length > 0 ? (
                <div
                  className="flex-1 min-h-[188px] flex flex-col justify-end pt-1"
                  onMouseLeave={() => setHoveredRecapBar(null)}
                >
                  <div className="relative flex-1 min-h-[156px]">
                    <div className="absolute inset-0 flex items-end gap-2 px-1 pt-6 border-b border-slate-200">
                      {/* Subtle horizontal gridlines */}
                      {[0.25, 0.5, 0.75, 1].map((frac) => (
                        <div
                          key={frac}
                          className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-100"
                          style={{ bottom: `${frac * 82}%` }}
                        />
                      ))}
                      {bars.map((b) => {
                        const pctH = Math.max(8, Math.min(82, (b.value / scaleMax) * 82));
                        const isHovered = hoveredRecapBar === b.key;
                        const diff = dep !== null ? dep - b.value : null;
                        return (
                          <div
                            key={b.key}
                            onMouseEnter={() => setHoveredRecapBar(b.key)}
                            title={`${b.label} (${b.sub}) : ${frNum(b.value, 2)} € · ${b.detail}${
                              b.key !== 'today' && diff !== null
                                ? ` · Écart ${frNum(diff, 2, true)} €`
                                : ''
                            }`}
                            className="relative z-10 flex-1 h-full flex flex-col items-center justify-end gap-1 min-w-0 cursor-pointer"
                          >
                            <span
                              className={`font-mono text-[11px] font-bold tabular-nums leading-none whitespace-nowrap ${b.valueClass}`}
                            >
                              {frNum(b.value, 2)} €
                            </span>
                            <div
                              className={`w-full max-w-[46px] rounded-t-md transition-all duration-300 ${
                                b.barClass
                              } ${isHovered ? 'brightness-110 opacity-100' : 'opacity-95'}`}
                              style={{ height: `${pctH}%` }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* X labels */}
                  <div className="flex items-start gap-2 px-1 pt-1.5">
                    {bars.map((b) => (
                      <div key={b.key} className="flex-1 min-w-0 text-center">
                        <div
                          className={`text-[10.5px] leading-tight truncate ${
                            b.bold ? 'font-bold text-slate-900' : 'font-semibold text-slate-700'
                          }`}
                        >
                          {b.label}
                        </div>
                        <div className="font-mono text-[9.5px] text-slate-500 leading-tight truncate mt-0.5">
                          {b.sub}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Hover info line (zero overlap, fixed 1-line slot) */}
                  <div className="mt-1 min-h-[14px] text-[10px] text-slate-500 truncate text-center">
                    {activeBar
                      ? `${activeBar.detail}${
                          activeBar.key !== 'today' && dep !== null
                            ? ` · ${frNum(dep - activeBar.value, 2, true)} €`
                            : ''
                        }`
                      : effectiveRecapMode === 'extra'
                      ? 'Survolez une barre pour voir le détail'
                      : 'Comparaison calendaire directe (TTC)'}
                  </div>
                </div>
              ) : (
                <div className="flex-1 min-h-[148px] flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50 text-xs text-slate-500 px-3 text-center">
                  Saisissez l’énergie EDF du jour pour afficher la comparaison.
                </div>
              )}

              {/* Footer */}
              <button
                type="button"
                onClick={() => {
                  if (recapDayData.offset <= 0) onSelectSuiviDate?.(recapDayData.dateIso);
                  onNavigate('suivi_entry');
                }}
                title={`Abonnement élec. inclus (+${frNum(
                  reference.params.abo,
                  2
                )} €/j) pour comparer à coût égal aux références gaz + élec. Cliquez pour ouvrir la saisie.`}
                className="w-full pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2 text-[10.5px] font-mono tabular-nums text-slate-500 hover:text-slate-900 transition-colors"
              >
                <span className="truncate">
                  EDF{' '}
                  <span className="font-semibold text-sky-600">
                    {dep !== null
                      ? `${recapDayData.isProjected ? '~' : ''}${frNum(dep, 2)} €`
                      : '—'}
                  </span>
                  {recapDayData.displayTemp !== null
                    ? ` · ${frNum(recapDayData.displayTemp, 1)}°`
                    : ''}
                </span>
                {reference.params.abo > 0 && (
                  <span className="text-[10px] text-slate-500 whitespace-nowrap shrink-0">
                    TTC (abo incl.)
                  </span>
                )}
              </button>
            </div>
          );
        })()}
      </div>

      {/* Row 1.25: Comparatif simple en barres — PAC vs l'année dernière (extrapolée à T° de N-1) */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Thermometer className="w-4 h-4 text-sky-600 shrink-0" />
            <h2 className="text-xs sm:text-sm font-semibold text-slate-900 leading-tight">
              PAC vs l’année dernière (à T° de N-1)
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-600">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-2.5 w-2.5 rounded-xs bg-teal-400 shrink-0" />
              PAC réelle
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-2.5 w-2.5 rounded-xs bg-sky-400 shrink-0" />
              PAC à T° N-1
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="h-2.5 w-2.5 rounded-xs bg-indigo-400 shrink-0" />
              Réel N-1 (gaz+élec)
            </span>
          </div>
        </div>

        {pacAtN1Temp.ready ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {pacAtN1Temp.buckets.map((b) => {
              const fmtEur = (v: number) =>
                `${frNum(v, Math.abs(v) >= 100 ? 0 : 2)} €`;
              const bars: Array<{
                key: string;
                label: string;
                value: number;
                barClass: string;
                valueClass: string;
                tip: string;
              }> = [
                {
                  key: 'pac',
                  label: 'PAC',
                  value: b.actualEur,
                  barClass: 'bg-teal-400',
                  valueClass: 'text-teal-600',
                  tip: `Conso réelle cette année : ${frNum(b.actualEur, 2)} € TTC${
                    b.actualKwh !== null
                      ? ` (${frNum(b.actualKwh, b.actualKwh >= 100 ? 0 : 1)} kWh)`
                      : ''
                  }`,
                },
                {
                  key: 'pac_n1',
                  label: 'PAC N-1',
                  value: b.atN1Eur,
                  barClass: 'bg-sky-400',
                  valueClass: 'text-sky-600',
                  tip: `PAC extrapolée aux températures de N-1 : ${frNum(b.atN1Eur, 2)} € TTC${
                    b.atN1Kwh !== null
                      ? ` (${frNum(b.atN1Kwh, b.atN1Kwh >= 100 ? 0 : 1)} kWh)`
                      : ''
                  } · ${b.deltaEur >= 0 ? '+' : '−'}${frNum(
                    Math.abs(b.deltaEur),
                    2
                  )} € vs cette année`,
                },
              ];
              if (b.n1GazElecEur !== null) {
                bars.push({
                  key: 'n1',
                  label: 'Réel N-1',
                  value: b.n1GazElecEur,
                  barClass: 'bg-indigo-400',
                  valueClass: 'text-slate-900',
                  tip: `Facture réelle N-1 (gaz + élec. TTC) sur ${b.n1DaysCount} j : ${frNum(
                    b.n1GazElecEur,
                    2
                  )} €`,
                });
              }

              const maxVal = Math.max(1, ...bars.map((x) => x.value));
              const ecoPctRounded =
                b.n1EcoPct !== null ? Math.round(Math.abs(b.n1EcoPct)) : null;

              return (
                <div
                  key={b.key}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 flex flex-col gap-2 min-w-0"
                >
                  {/* Header: Period + equal-temp gain vs real N-1 */}
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-baseline gap-1.5 min-w-0">
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {b.label}
                      </span>
                      <span className="text-[10px] font-mono text-slate-500 whitespace-nowrap shrink-0">
                        {b.sub}
                      </span>
                    </div>
                    {b.n1EcoEur !== null && (
                      <span
                        title="Gain estimé avec la PAC face au réel N-1 à température identique (N-1)"
                        className={`font-mono text-[10px] font-semibold tabular-nums px-1.5 py-0.5 rounded whitespace-nowrap shrink-0 ${
                          b.n1EcoEur >= 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {b.n1EcoEur >= 0 ? '−' : '+'}
                        {fmtEur(Math.abs(b.n1EcoEur))}
                        {ecoPctRounded !== null && ecoPctRounded > 0
                          ? ` (${b.n1EcoEur >= 0 ? '−' : '+'}${ecoPctRounded}%)`
                          : ''}
                      </span>
                    )}
                  </div>

                  {/* Simple 3-bar visual chart */}
                  <div className="relative h-[116px]">
                    <div className="absolute inset-0 flex items-end gap-2.5 px-1 pt-5 border-b border-slate-200">
                      <div
                        className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-200/70"
                        style={{ bottom: '40%' }}
                      />
                      <div
                        className="pointer-events-none absolute inset-x-0 border-t border-dashed border-slate-200/70"
                        style={{ bottom: '78%' }}
                      />
                      {bars.map((bar) => {
                        const pctH = Math.max(8, Math.min(78, (bar.value / maxVal) * 78));
                        return (
                          <div
                            key={bar.key}
                            title={bar.tip}
                            className="relative z-10 flex-1 h-full flex flex-col items-center justify-end gap-1 min-w-0 cursor-default"
                          >
                            <span
                              className={`font-mono text-[10.5px] font-bold tabular-nums leading-none whitespace-nowrap ${bar.valueClass}`}
                            >
                              {fmtEur(bar.value)}
                            </span>
                            <div
                              className={`w-full max-w-[40px] rounded-t-md transition-all duration-300 ${bar.barClass}`}
                              style={{ height: `${pctH}%` }}
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* X labels */}
                  <div className="flex items-center gap-2.5 px-1 -mt-1">
                    {bars.map((bar) => (
                      <span
                        key={bar.key}
                        className="flex-1 text-center text-[10px] font-medium text-slate-600 truncate"
                      >
                        {bar.label}
                      </span>
                    ))}
                  </div>

                  {/* Single clear temperature context line */}
                  {b.avgTempActual !== null && b.avgTempN1 !== null && (
                    <div
                      title="Température moyenne extérieure : cette année vs même période N-1"
                      className="text-[10px] font-mono tabular-nums text-slate-500 text-center pt-1 border-t border-slate-200/80 whitespace-nowrap truncate"
                    >
                      T° {frNum(b.avgTempActual, 1)}° vs {frNum(b.avgTempN1, 1)}° en N-1
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
            {pacAtN1Temp.reason ||
              'Importez les températures météo N-1 pour afficher ce comparatif.'}
          </div>
        )}
      </div>

      {/* Row 1.5: Indicateurs COP par régime (Z1, Z2, Z1+2, ECS) — Aujourd'hui, Moy. Hiver (chauffage), Moy. Été (hors chauffage) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <Gauge className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>COP par régime · Aujourd’hui &amp; Moyennes Hiver / Été</span>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-slate-500">
            <span className="hidden sm:inline font-mono tabular-nums">
              Hiver (chauffage) : {regimeCopSummary.winterDaysCount} j · Été (hors chauf.) :{' '}
              {regimeCopSummary.summerDaysCount} j
            </span>
            <button
              type="button"
              onClick={() => onNavigate('zone_stats')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
            >
              Détail par zone
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          {regimeCopSummary.cards.map((card) => {
            const hInt = Math.floor(card.todayMinutes / 60);
            const mRem = Math.round(card.todayMinutes % 60);
            const durText =
              card.todayMinutes > 0
                ? hInt > 0
                  ? `${hInt}h${String(mRem).padStart(2, '0')}`
                  : `${mRem} min`
                : null;
            const copColorCls = (val: number | null) =>
              val === null
                ? 'text-slate-400'
                : val >= 3.5
                ? 'text-emerald-600'
                : val >= 2.6
                ? 'text-sky-600'
                : 'text-amber-600';

            return (
              <div
                key={card.regime}
                className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col justify-between gap-2.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`w-2 h-2 rounded-xs shrink-0 ${card.dotCls}`} />
                    <span className="text-xs font-semibold text-slate-900 whitespace-nowrap">
                      {card.shortTitle}
                    </span>
                  </div>
                  <span className="text-[10.5px] text-slate-500 truncate text-right min-w-0">
                    {card.subtitle}
                  </span>
                </div>

                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
                  <div className="flex items-baseline gap-1.5 shrink-0">
                    <span
                      className={`text-2xl font-mono font-semibold tabular-nums whitespace-nowrap leading-none ${copColorCls(
                        card.todayCop
                      )}`}
                    >
                      {card.todayCop !== null ? card.todayCop.toFixed(2) : '—'}
                    </span>
                    <span className="text-[10.5px] font-medium text-slate-500 whitespace-nowrap">
                      Auj.
                    </span>
                  </div>
                  <span className="text-[10.5px] font-mono tabular-nums text-slate-500 whitespace-nowrap">
                    {durText
                      ? `${durText} · ${card.todayElecKwh.toFixed(1)} kWh`
                      : 'Inactif auj.'}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-100 grid grid-cols-2 gap-2">
                  <div
                    className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1 min-w-0"
                    title={
                      card.winterDays > 0
                        ? `Moyenne Hiver (jours avec chauffage) : ${card.winterCop?.toFixed(2)} sur ${card.winterDays} j (${card.winterElecKwh.toFixed(1)} kWh)`
                        : 'Aucune journée d’hiver observée pour ce régime'
                    }
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500">
                      <span className="truncate">Moy. Hiver</span>
                      {card.winterDays > 0 && (
                        <span className="font-mono text-[9.5px] text-slate-400 shrink-0">
                          {card.winterDays}j
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${copColorCls(
                        card.winterCop
                      )}`}
                    >
                      {card.winterCop !== null ? card.winterCop.toFixed(2) : '—'}
                    </div>
                  </div>

                  <div
                    className="bg-slate-50 border border-slate-200/80 rounded-lg px-2 py-1 min-w-0"
                    title={card.summerSourceNote}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] text-slate-500">
                      <span className="truncate">Moy. Été</span>
                      {card.summerDays > 0 && (
                        <span className="font-mono text-[9.5px] text-slate-400 shrink-0">
                          {card.summerDays}j
                        </span>
                      )}
                    </div>
                    <div
                      className={`text-xs font-mono font-semibold tabular-nums truncate ${
                        card.regime === 'dhw'
                          ? copColorCls(card.summerCop)
                          : 'text-slate-400 font-sans font-medium text-[10.5px]'
                      }`}
                    >
                      {card.summerLabel}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Row 1.75: Compte-tours (50%) + Performances par tranche de température (50%) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left 6 cols: Compte-tours de charge PAC (Élec. 7 kW PAC seule par défaut / +Appoint 13 / Therm. 14 kW) */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-3.5 sm:p-4 flex flex-col gap-2.5">
          <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Gauge className="w-4 h-4 text-amber-500 shrink-0" />
                {tachMode === 'elec_pac'
                  ? 'Charge PAC · Élec. seule (7 kW)'
                  : tachMode === 'elec_total'
                  ? 'Charge PAC · Élec. (7 / 13 kW)'
                  : 'Charge PAC · Thermique (14 kW)'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {tachMode === 'elec_pac'
                  ? 'Compresseur seul ~7 kW max · PUZ-SHWM140VAA (hors appoint 6 kW)'
                  : tachMode === 'elec_total'
                  ? 'Compresseur ~7 kW + appoint électrique 6 kW (13 kW max)'
                  : 'Puissance calorifique nominale 14 kW (pic 15,8 kW · R32)'}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
                {(
                  [
                    { id: 'elec_pac', label: 'Élec. 7' },
                    { id: 'elec_total', label: '+Appoint' },
                    { id: 'therm', label: 'Therm.' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTachMode(opt.id)}
                    className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                      tachMode === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <ChartZoomButton
                onClick={() => setZoomedChart('power_tach')}
                title="Agrandir le compte-tours de charge PAC"
              />
            </div>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-[minmax(0,1.35fr)_minmax(215px,1fr)] gap-3 sm:gap-4 items-center"
            onMouseLeave={() => setHoveredTachKey(null)}
          >
            {/* Dial */}
            <div className="flex justify-center min-w-0">
              <PacPowerTachometer
                instantKw={powerLoadStats.instantKw}
                instantPct={powerLoadStats.instantPct}
                maxPowerKw={powerLoadStats.maxPowerKw}
                primaryThresholdKw={powerLoadStats.primaryThresholdKw}
                warnThresholdKw={powerLoadStats.warnThresholdKw}
                showKwEndpoints={powerLoadStats.showKwEndpoints}
                markers={powerLoadStats.markers}
                hoveredKey={hoveredTachKey}
                onHoverKeyChange={setHoveredTachKey}
              />
            </div>

            {/* Compact side legend + non-obscuring hover detail popup */}
            <div className="relative flex flex-col justify-center gap-1.5 min-w-0">
              {powerLoadStats.markers.map((m) => {
                const isActive = hoveredTachKey === m.key;
                const displayPct =
                  m.avgKw !== null && powerLoadStats.primaryThresholdKw
                    ? (m.avgKw / powerLoadStats.primaryThresholdKw) * 100
                    : m.pct;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onMouseEnter={() => setHoveredTachKey(m.key)}
                    onFocus={() => setHoveredTachKey(m.key)}
                    className={`w-full text-left rounded-lg border px-2.5 py-1.5 transition-colors flex items-center justify-between gap-2 ${
                      isActive
                        ? 'border-sky-400/70 bg-slate-100'
                        : 'border-slate-200/70 bg-slate-50/60 hover:bg-slate-100/80'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 whitespace-nowrap min-w-0">
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/15"
                        style={{ backgroundColor: m.color }}
                      />
                      <span className="truncate">{m.shortLabel}</span>
                    </span>
                    <span className="font-mono-num text-xs font-bold text-slate-900 whitespace-nowrap">
                      {displayPct !== null ? `${frNum(displayPct, 1)} %` : '—'}
                    </span>
                  </button>
                );
              })}

              {/* Honest electric backup heater status indicator (dark-mode safe contrast) */}
              <div
                title={backupHeaterStatus.detail}
                className={`rounded-lg border px-2.5 py-1 text-[11px] flex items-center justify-between gap-2 ${
                  backupHeaterStatus.state === 'active'
                    ? 'border-red-400/60 bg-red-500/10 text-red-400 font-semibold'
                    : backupHeaterStatus.state === 'suspected'
                    ? 'border-amber-400/60 bg-amber-500/10 text-amber-400 font-semibold'
                    : 'border-slate-200/70 bg-slate-50/60 text-slate-600'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 truncate">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      backupHeaterStatus.state === 'active'
                        ? 'bg-red-500'
                        : backupHeaterStatus.state === 'suspected'
                        ? 'bg-amber-500'
                        : backupHeaterStatus.state === 'inactive'
                        ? 'bg-emerald-500'
                        : 'bg-slate-400'
                    }`}
                  />
                  <span className="truncate">{backupHeaterStatus.label}</span>
                </span>
                <span className="font-mono-num text-[10px] opacity-85 shrink-0">6 kW</span>
              </div>

              {/* Fixed-height hover popup slot (zero layout jump on hover) */}
              <div className="h-[154px] shrink-0 overflow-hidden">
                {(() => {
                  const activeMarker =
                    hoveredTachKey && hoveredTachKey !== 'instant'
                      ? powerLoadStats.markers.find((m) => m.key === hoveredTachKey)
                      : null;
                  const isElecMode = tachMode !== 'therm';
                  const unitEnergyLabel = isElecMode ? 'Élec. conso.' : 'Énergie prod.';
                  if (hoveredTachKey === 'instant') {
                    const zoneHex = isElecMode
                      ? powerLoadStats.instantKw >= 7
                        ? '#EF4444'
                        : powerLoadStats.instantKw >= 5
                        ? '#F59E0B'
                        : '#10B981'
                      : powerLoadStats.instantPct >= 80
                      ? '#EF4444'
                      : powerLoadStats.instantPct >= 50
                      ? '#F59E0B'
                      : '#10B981';
                    return (
                      <div className="chart-tooltip h-full rounded-xl border px-3 py-2 text-xs flex flex-col justify-between">
                        <div>
                          <div className="chart-tooltip-title border-b pb-1 mb-1.5 font-semibold text-[11.5px]">
                            {isElecMode ? 'Puissance élec. instantanée' : 'Puissance thermique instant.'}
                          </div>
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-3">
                              <span className="chart-tooltip-label whitespace-nowrap flex items-center gap-1.5">
                                <span
                                  className="w-2 h-2 rounded-xs shrink-0"
                                  style={{ backgroundColor: zoneHex }}
                                />
                                Puissance
                              </span>
                              <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                {frNum(powerLoadStats.instantKw, 2)} kW
                              </span>
                            </div>
                            {isElecMode ? (
                              <>
                                <div className="flex items-center justify-between gap-3">
                                  <span className="chart-tooltip-label whitespace-nowrap">Sur 7 kW (comp.)</span>
                                  <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                    {frNum((powerLoadStats.instantKw / 7) * 100, 1)} %
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-3">
                                  <span className="chart-tooltip-label whitespace-nowrap">Sur 13 kW (total)</span>
                                  <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                    {frNum((powerLoadStats.instantKw / 13) * 100, 1)} %
                                  </span>
                                </div>
                              </>
                            ) : (
                              <div className="flex items-center justify-between gap-3">
                                <span className="chart-tooltip-label whitespace-nowrap">Sur 14 kW th.</span>
                                <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                  {frNum(powerLoadStats.instantPct, 1)} %
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="chart-tooltip-note pt-1 border-t text-[10.5px] chart-tooltip-label">
                          Aiguille en direct
                        </div>
                      </div>
                    );
                  }
                  if (activeMarker) {
                    return (
                      <div className="chart-tooltip h-full rounded-xl border px-3 py-2 text-xs flex flex-col justify-between">
                        <div>
                          <div className="chart-tooltip-title border-b pb-1 mb-1.5 font-semibold text-[11.5px] truncate">
                            {activeMarker.label}
                          </div>
                          <div className="space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="chart-tooltip-label whitespace-nowrap flex items-center gap-1.5">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: activeMarker.color }}
                                />
                                Moy.
                              </span>
                              <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                {frNum(activeMarker.avgKw, 2)} kW · {frNum(isElecMode && activeMarker.avgKw !== null ? (activeMarker.avgKw / 7) * 100 : activeMarker.pct, 1)} %
                              </span>
                            </div>
                            {activeMarker.maxKw !== null && activeMarker.maxKw !== undefined && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="chart-tooltip-label whitespace-nowrap flex items-center gap-1.5">
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0 border-2"
                                    style={{ borderColor: activeMarker.color }}
                                  />
                                  Max
                                </span>
                                <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                  {frNum(activeMarker.maxKw, 2)} kW · {frNum(isElecMode ? (activeMarker.maxKw / 7) * 100 : activeMarker.maxPct, 1)} %
                                </span>
                              </div>
                            )}
                            {activeMarker.totalKwh !== null && (
                              <div className="flex items-center justify-between gap-3">
                                <span className="chart-tooltip-label whitespace-nowrap">{unitEnergyLabel}</span>
                                <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap">
                                  {frNum(activeMarker.totalKwh, 1)} kWh
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="chart-tooltip-note pt-1 border-t text-[10.5px] chart-tooltip-label truncate">
                          {activeMarker.maxLabel ? `${activeMarker.maxLabel} · ` : ''}
                          {activeMarker.detail}
                        </div>
                      </div>
                    );
                  }
                  return (
                    <div className="h-full rounded-xl border border-dashed border-slate-200/70 px-3 py-2 text-[11px] text-slate-400 flex flex-col items-center justify-center gap-1.5 text-center">
                      <span>Survolez un curseur ou l’aiguille</span>
                      <span className="inline-flex items-center gap-3 text-[10.5px] opacity-85">
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-slate-400 inline-block" />
                          Moy.
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full border border-slate-400 inline-block" />
                          Max (pointillé)
                        </span>
                      </span>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>

        {/* Right 6 cols: Performances par tranches de température significatives */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Thermometer className="w-4 h-4 text-sky-600 shrink-0" />
                Performances par tranche de T°
              </h2>
              <p className="text-xs text-slate-500 truncate">
                COP pondéré, €/j vs N-1, kWh/j et gain (gel → douceur)
              </p>
            </div>
            <ChartZoomButton
              onClick={() => setZoomedChart('temp_bands')}
              title="Agrandir le graphique par tranches de température"
            />
          </div>
          <TempBandPerfChart model={suiviModel} compact />
        </div>
      </div>

      {/* Row 2: Left 50% (Essentiel + Quote-part & Scénarios) | Right 50% (Température extérieure demi-hauteur + Suivi en temps réel demi-largeur) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* Left 6 cols: Essentiel des zones + Quote-part & Scénarios */}
        <div className="xl:col-span-6 flex flex-col gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Thermometer className="w-4 h-4 text-sky-600 shrink-0" />
                Essentiel des zones &amp; Ballon ECS aujourd’hui
              </h2>
              <div className="flex items-center gap-2.5 shrink-0">
                <span
                  title="Commandes vers la PAC verrouillées pour analyse seule"
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400"
                >
                  <Lock className="w-3 h-3" />
                  Lecture seule
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('realtime')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
                >
                  Ouvrir Temps réel
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {(() => {
              const z1Active = Boolean(
                state.zone1.activeHeating ||
                  state.operationMode === 'heating_z1' ||
                  state.operationMode === 'heating_both'
              );
              const z2Active = Boolean(
                state.zone2.activeHeating ||
                  state.operationMode === 'heating_z2' ||
                  state.operationMode === 'heating_both'
              );
              const dhwActive = state.operationMode === 'dhw' || state.dhw.forcedBoost;

              const formatDelta = (meas: number, target: number) => {
                const diff = Math.round((meas - target) * 10) / 10;
                if (Math.abs(diff) < 0.05) return { text: 'À consigne', cls: 'text-emerald-600' };
                if (diff < 0) return { text: `${diff.toFixed(1)} °C sous consigne`, cls: 'text-amber-600' };
                return { text: `+${diff.toFixed(1)} °C sur consigne`, cls: 'text-emerald-600' };
              };

              const z1Delta = formatDelta(state.zone1.roomTemp, state.zone1.targetRoomTemp);
              const z2Delta = formatDelta(state.zone2.roomTemp, state.zone2.targetRoomTemp);
              const dhwDelta = formatDelta(state.dhw.tankTemp, state.dhw.targetTankTemp);

              return (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {/* Zone 1 */}
                  <div
                    className={`border rounded-xl p-2.5 space-y-2 transition-colors overflow-hidden ${
                      z1Active
                        ? 'bg-amber-50/40 border-amber-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-semibold text-slate-900 truncate">
                          {state.zone1.name}
                        </div>
                        <div className="text-[10.5px] text-slate-500">16 radiateurs</div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ${
                          z1Active
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        <Flame className={`w-2.5 h-2.5 ${z1Active ? 'text-amber-600' : 'opacity-50'}`} />
                        {z1Active ? 'Chauffe' : 'Veille'}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="min-w-0 text-[19px] font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {state.zone1.roomTemp.toFixed(1)} <span className="text-xs font-normal text-slate-500">°C</span>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0 leading-tight">
                          <div className="text-[9.5px] font-sans text-slate-500">Départ</div>
                          <div className="text-[11px] font-semibold text-sky-600 whitespace-nowrap">
                            {state.zone1.flowTemp.toFixed(1)} °C
                          </div>
                        </div>
                      </div>
                      <div className={`text-[10.5px] font-mono font-medium truncate ${z1Delta.cls}`}>
                        {z1Delta.text}
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-slate-200/70 flex items-center justify-between gap-1 text-[10.5px] font-mono tabular-nums text-slate-500">
                      <div
                        className="inline-flex items-center gap-0.5"
                        title="Consigne verrouillée en lecture seule"
                      >
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          aria-label={`Baisser consigne ${state.zone1.name} (verrouillé)`}
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <span className="font-semibold text-slate-900 px-0.5 whitespace-nowrap">
                          {state.zone1.targetRoomTemp.toFixed(1)} °C
                        </span>
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          aria-label={`Augmenter consigne ${state.zone1.name} (verrouillé)`}
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>
                      <span className="text-[10px] whitespace-nowrap">Ret.{state.zone1.returnTemp.toFixed(1)}°</span>
                    </div>
                  </div>

                  {/* Zone 2 */}
                  <div
                    className={`border rounded-xl p-2.5 space-y-2 transition-colors overflow-hidden ${
                      z2Active
                        ? 'bg-amber-50/40 border-amber-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-semibold text-slate-900 truncate">
                          {state.zone2.name}
                        </div>
                        <div className="text-[10.5px] text-slate-500">1 radiateur</div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ${
                          z2Active
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        <Flame className={`w-2.5 h-2.5 ${z2Active ? 'text-amber-600' : 'opacity-50'}`} />
                        {z2Active ? 'Chauffe' : 'Veille'}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="min-w-0 text-[19px] font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {state.zone2.roomTemp.toFixed(1)} <span className="text-xs font-normal text-slate-500">°C</span>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0 leading-tight">
                          <div className="text-[9.5px] font-sans text-slate-500">Départ</div>
                          <div className="text-[11px] font-semibold text-sky-600 whitespace-nowrap">
                            {state.zone2.flowTemp.toFixed(1)} °C
                          </div>
                        </div>
                      </div>
                      <div className={`text-[10.5px] font-mono font-medium truncate ${z2Delta.cls}`}>
                        {z2Delta.text}
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-slate-200/70 flex items-center justify-between gap-1 text-[10.5px] font-mono tabular-nums text-slate-500">
                      <div
                        className="inline-flex items-center gap-0.5"
                        title="Consigne verrouillée en lecture seule"
                      >
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          aria-label={`Baisser consigne ${state.zone2.name} (verrouillé)`}
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <span className="font-semibold text-slate-900 px-0.5 whitespace-nowrap">
                          {state.zone2.targetRoomTemp.toFixed(1)} °C
                        </span>
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          aria-label={`Augmenter consigne ${state.zone2.name} (verrouillé)`}
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>
                      <span className="text-[10px] whitespace-nowrap">Ret.{state.zone2.returnTemp.toFixed(1)}°</span>
                    </div>
                  </div>

                  {/* Eau Chaude Sanitaire */}
                  <div
                    className={`border rounded-xl p-2.5 space-y-2 transition-colors overflow-hidden ${
                      dhwActive
                        ? 'bg-amber-50/40 border-amber-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-semibold text-slate-900 flex items-center gap-1 truncate">
                          <Droplets className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span className="truncate">Eau Chaude (ECS)</span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 whitespace-nowrap">
                          {state.dhw.tankVolumeLiters} L · {state.dhw.mode === 'eco' ? 'Éco' : 'Normal'}
                        </div>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[9.5px] font-semibold px-1.5 py-0.5 rounded-md shrink-0 ${
                          dhwActive
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        <Flame className={`w-2.5 h-2.5 ${dhwActive ? 'text-amber-600' : 'opacity-50'}`} />
                        {dhwActive ? 'Chauffe' : 'Veille'}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="min-w-0 text-[19px] font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {state.dhw.tankTemp.toFixed(1)} <span className="text-xs font-normal text-slate-500">°C</span>
                        </div>
                        <div
                          className="text-right font-mono tabular-nums shrink-0 leading-tight"
                          title="Auto : maintien selon le planning FTC ; Boost actif : eau chaude forcée"
                        >
                          <div className="text-[9.5px] font-sans text-slate-500">Mode</div>
                          <div className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                            {state.dhw.forcedBoost ? 'Boost actif' : 'Auto'}
                          </div>
                        </div>
                      </div>
                      <div className={`text-[10.5px] font-mono font-medium truncate ${dhwDelta.cls}`}>
                        {dhwDelta.text}
                      </div>
                    </div>

                    <div className="pt-1.5 border-t border-slate-200/70 flex items-center justify-between gap-1 text-[10.5px] font-mono tabular-nums text-slate-500">
                      <div
                        className="inline-flex items-center gap-0.5"
                        title="Consigne ECS verrouillée en lecture seule"
                      >
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          aria-label="Baisser consigne ballon ECS (verrouillé)"
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <span className="font-semibold text-slate-900 px-0.5 whitespace-nowrap">
                          {state.dhw.targetTankTemp.toFixed(0)} °C
                        </span>
                        <button
                          type="button"
                          disabled
                          aria-disabled="true"
                          aria-label="Augmenter consigne ballon ECS (verrouillé)"
                          className="w-5 h-5 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>
                      <span className="text-[10px] whitespace-nowrap">{dhwActive ? 'Charge ECS' : 'Maintien'}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Mini timeline 00h -> now */}
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  Chronologie du jour (00h00 → maintenant)
                </span>
                <div className="flex flex-wrap items-center gap-2.5 text-[10.5px] text-slate-500">
                  {(['heating_z1', 'heating_z2', 'heating_both', 'dhw', 'idle'] as ZoneStatRegime[]).map(
                    (r) => (
                      <span key={r} className="inline-flex items-center gap-1 whitespace-nowrap">
                        <span className={`w-2 h-2 rounded-xs ${REGIME_COLORS[r].dot}`} />
                        {REGIME_COLORS[r].label}
                      </span>
                    )
                  )}
                </div>
              </div>

              {timeline.length > 0 ? (
                <>
                  <svg
                    viewBox="0 0 800 26"
                    className="w-full h-6 rounded-md overflow-hidden border border-slate-200 bg-slate-100"
                    role="img"
                    aria-label="Chronologie simplifiée de la journée"
                  >
                    {(() => {
                      let cx = 0;
                      return timeline.map((seg, idx) => {
                        const w = (Math.max(1, seg.minutes) / totalTimelineMin) * 800;
                        const x = cx;
                        cx += w;
                        return (
                          <rect
                            key={`${seg.startIso}-${idx}`}
                            x={x}
                            y={0}
                            width={Math.max(1.5, w)}
                            height={26}
                            fill={REGIME_COLORS[seg.regime]?.hex ?? '#CBD5E1'}
                          />
                        );
                      });
                    })()}
                  </svg>
                  <div className="flex items-center justify-between text-[10.5px] font-mono text-slate-400">
                    <span>{timeline[0].startLabel}</span>
                    <span>{timeline[Math.floor(timeline.length / 2)]?.startLabel ?? ''}</span>
                    <span>{timeline[timeline.length - 1].endLabel}</span>
                  </div>
                </>
              ) : (
                <div className="text-xs text-slate-500 py-1.5">
                  Chronologie disponible après réception des premiers intervalles du jour.
                </div>
              )}
            </div>
          </div>

          {/* Quote-part du jour + Scénarios, réglages & pistes d'économies below Essentiel */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-stretch">
            {/* Quote-part Compact Card */}
            <div className="md:col-span-7 bg-white border border-slate-200 rounded-xl p-4 space-y-3 flex flex-col justify-between">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <PieChart className="w-4 h-4 text-sky-600 shrink-0" />
                  Quote-part du jour
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('zone_stats')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
                >
                  Camembert &amp; 7j
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-3.5 my-auto">
                <svg viewBox="0 0 140 140" className="w-20 h-20 shrink-0" role="img" aria-label="Quote-part du jour">
                  {nonZeroPie.length === 0 ? (
                    <circle
                      cx="70"
                      cy="70"
                      r="46"
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="22"
                    />
                  ) : nonZeroPie.length === 1 ? (
                    <circle
                      cx="70"
                      cy="70"
                      r="46"
                      fill="none"
                      stroke={nonZeroPie[0].hex}
                      strokeWidth="22"
                    />
                  ) : (
                    (() => {
                      let angle = -Math.PI / 2;
                      return nonZeroPie.map((s) => {
                        const sweep = (s.kwh / totalPieKwh) * Math.PI * 2;
                        const a0 = angle;
                        const a1 = angle + sweep;
                        angle = a1;
                        const rO = 58;
                        const rI = 34;
                        const large = sweep > Math.PI ? 1 : 0;
                        const x1o = 70 + rO * Math.cos(a0);
                        const y1o = 70 + rO * Math.sin(a0);
                        const x2o = 70 + rO * Math.cos(a1);
                        const y2o = 70 + rO * Math.sin(a1);
                        const x1i = 70 + rI * Math.cos(a1);
                        const y1i = 70 + rI * Math.sin(a1);
                        const x2i = 70 + rI * Math.cos(a0);
                        const y2i = 70 + rI * Math.sin(a0);
                        const d = `M ${x1o.toFixed(1)} ${y1o.toFixed(1)} A ${rO} ${rO} 0 ${large} 1 ${x2o.toFixed(1)} ${y2o.toFixed(1)} L ${x1i.toFixed(1)} ${y1i.toFixed(1)} A ${rI} ${rI} 0 ${large} 0 ${x2i.toFixed(1)} ${y2i.toFixed(1)} Z`;
                        return (
                          <path key={s.regime} d={d} fill={s.hex} stroke="#FFFFFF" strokeWidth="1.5" />
                        );
                      });
                    })()
                  )}
                  <text
                    x="70"
                    y="66"
                    textAnchor="middle"
                    className="fill-slate-900 text-sm font-mono font-semibold"
                  >
                    {totalPieKwh.toFixed(1)}
                  </text>
                  <text
                    x="70"
                    y="81"
                    textAnchor="middle"
                    className="fill-slate-400 text-[10px] font-mono"
                  >
                    kWh
                  </text>
                </svg>

                <div className="flex-1 w-full space-y-1 text-[11.5px] min-w-0">
                  {pieSlices.map((s) => {
                    const pct = totalPieKwh > 0.01 ? (s.kwh / totalPieKwh) * 100 : 0;
                    return (
                      <div
                        key={s.regime}
                        className="flex items-center justify-between gap-1.5 font-mono tabular-nums"
                      >
                        <span className="inline-flex items-center gap-1.5 font-sans text-slate-700 truncate">
                          <span className={`w-2 h-2 rounded-xs shrink-0 ${s.dot}`} />
                          {s.label}
                        </span>
                        <span className="text-slate-900 font-semibold whitespace-nowrap shrink-0">
                          {pct.toFixed(0)}% · {s.kwh.toFixed(1)} kWh
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Shortcut card to Scénarios, réglages & pistes d'économies */}
            <button
              type="button"
              onClick={() => onNavigate('optimizer')}
              className="md:col-span-5 w-full h-full bg-white border border-slate-200 hover:border-sky-300 rounded-xl p-4 flex flex-col justify-between gap-2.5 text-left transition-colors group"
            >
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                  <Compass className="w-4 h-4 text-emerald-600" />
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 whitespace-nowrap">
                  Ouvrir
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </div>
              <div className="space-y-1">
                <div className="text-xs sm:text-[13px] font-semibold text-slate-900 leading-snug">
                  Scénarios, réglages &amp; pistes d’économies
                </div>
                <div className="text-[11.5px] text-slate-500 leading-snug">
                  Simuler vos consignes et comparer l’impact €/jour
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Right 6 cols (moitié de page): Température extérieure (réduite de moitié en hauteur) + Suivi en temps réel */}
        <div className="xl:col-span-6 flex flex-col gap-4">
          {/* Température extérieure : Aujourd'hui vs Hier — compact (demi-hauteur) */}
          {(() => {
            const todayVals = todayOut24.filter((v): v is number => v !== null);
            const yestVals = yestOut24.filter((v): v is number => v !== null);
            const todayAvg =
              typeof todayStats?.outdoorAvg === 'number'
                ? todayStats.outdoorAvg
                : todayVals.length > 0
                ? todayVals.reduce((a, b) => a + b, 0) / todayVals.length
                : state.telemetry.outdoorTemp;
            const todayMin =
              typeof todayStats?.outdoorMin === 'number'
                ? todayStats.outdoorMin
                : todayVals.length > 0
                ? Math.min(...todayVals)
                : state.telemetry.outdoorTemp;
            const todayMax =
              typeof todayStats?.outdoorMax === 'number'
                ? todayStats.outdoorMax
                : todayVals.length > 0
                ? Math.max(...todayVals)
                : state.telemetry.outdoorTemp;

            const yestStats = state.yesterdayZoneStats;
            const yestAvg =
              typeof yestStats?.outdoorAvg === 'number'
                ? yestStats.outdoorAvg
                : yestVals.length > 0
                ? yestVals.reduce((a, b) => a + b, 0) / yestVals.length
                : null;
            const yestMin =
              typeof yestStats?.outdoorMin === 'number'
                ? yestStats.outdoorMin
                : yestVals.length > 0
                ? Math.min(...yestVals)
                : null;
            const yestMax =
              typeof yestStats?.outdoorMax === 'number'
                ? yestStats.outdoorMax
                : yestVals.length > 0
                ? Math.max(...yestVals)
                : null;

            const yestSameHour = yestOut24[currentParisHour];
            const deltaNowVsYest =
              yestSameHour !== null ? state.telemetry.outdoorTemp - yestSameHour : null;

            const forecastSeries24 = Array.from({ length: 24 }, (_, h) => {
              if (h < currentParisHour) return null;
              if (h === currentParisHour) return state.telemetry.outdoorTemp;
              return forecastOut24[h];
            });
            const n1Out24 = n1OutData?.hourly ?? new Array<number | null>(24).fill(null);
            const n1Vals = n1Out24.filter((v): v is number => v !== null);
            const n1Avg =
              n1OutData?.tempMean !== null && n1OutData?.tempMean !== undefined
                ? n1OutData.tempMean
                : n1Vals.length > 0
                ? n1Vals.reduce((a, b) => a + b, 0) / n1Vals.length
                : null;
            const forecastVals = forecastSeries24.filter((v): v is number => v !== null);
            const allVals = [
              ...todayVals,
              ...yestVals,
              ...n1Vals,
              ...forecastVals,
              state.telemetry.outdoorTemp,
            ];
            const rawMin = allVals.length > 0 ? Math.min(...allVals) : 0;
            const rawMax = allVals.length > 0 ? Math.max(...allVals) : 10;
            const yMin = Math.floor(rawMin - 1);
            const yMax = Math.max(yMin + 4, Math.ceil(rawMax + 1));
            const yMid = Math.round((yMin + yMax) / 2);

            const svgW = 540;
            const svgH = 104;
            const padL = 32;
            const padR = 10;
            const padT = 8;
            const padB = 18;
            const plotW = svgW - padL - padR;
            const plotH = svgH - padT - padB;
            const baseY = padT + plotH;

            const xForHour = (h: number) => padL + (h / 23) * plotW;
            const yForTemp = (t: number) => padT + plotH - ((t - yMin) / (yMax - yMin)) * plotH;

            const buildRuns = (arr: (number | null)[]) => {
              const runs: Array<{ line: string; area: string; pts: Array<{ h: number; x: number; y: number; v: number }> }> = [];
              let cur: Array<{ h: number; x: number; y: number; v: number }> = [];
              const flush = () => {
                if (cur.length === 0) return;
                const line =
                  cur.length >= 2
                    ? cur.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
                    : `${cur[0].x.toFixed(1)},${cur[0].y.toFixed(1)} ${(cur[0].x + 3).toFixed(1)},${cur[0].y.toFixed(1)}`;
                const first = cur[0];
                const last = cur[cur.length - 1];
                const area = `${first.x.toFixed(1)},${baseY.toFixed(1)} ${line} ${last.x.toFixed(1)},${baseY.toFixed(1)}`;
                runs.push({ line, area, pts: cur });
                cur = [];
              };
              arr.forEach((v, h) => {
                if (v !== null && Number.isFinite(v)) {
                  cur.push({ h, x: xForHour(h), y: yForTemp(v), v });
                } else {
                  flush();
                }
              });
              flush();
              return runs;
            };

            const todayRuns = buildRuns(todayOut24);
            const yestRuns = buildRuns(yestOut24);
            const n1Runs = buildRuns(n1Out24);
            const hasN1Line = n1Runs.length > 0;
            const forecastRuns = buildRuns(forecastSeries24);
            const hasForecastLine = forecastRuns.some((r) => r.pts.length >= 2);
            const lastTodayPt = todayRuns.length > 0 ? todayRuns[todayRuns.length - 1].pts.slice(-1)[0] : null;

            const activeHour = hoveredOutHour;
            const activeTodayVal = activeHour !== null ? todayOut24[activeHour] : null;
            const activeForecastVal =
              activeHour !== null && activeHour > currentParisHour ? forecastOut24[activeHour] : null;
            const activeYestVal = activeHour !== null ? yestOut24[activeHour] : null;
            const activeN1Val = activeHour !== null ? n1Out24[activeHour] : null;
            const activeCompareVal = activeTodayVal ?? activeForecastVal;
            const activeHourDelta =
              activeCompareVal !== null && activeYestVal !== null
                ? activeCompareVal - activeYestVal
                : null;
            const activeHourDeltaN1 =
              activeCompareVal !== null && activeN1Val !== null
                ? activeCompareVal - activeN1Val
                : null;

            return (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                    <Thermometer className="w-4 h-4 text-sky-600 shrink-0" />
                    <span>Température extérieure · Auj. / Hier / N-1</span>
                  </h2>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-medium text-slate-600">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="w-3 h-0.5 bg-sky-500 rounded-full" />
                      Aujourd’hui
                    </span>
                    {hasForecastLine && (
                      <span
                        className="inline-flex items-center gap-1.5 whitespace-nowrap"
                        title={`Prévision horaire ${weatherForecast?.city || 'La Biolle'} (Open-Meteo)`}
                      >
                        <span className="w-3 h-0 border-t-2 border-dashed border-amber-500" />
                        Prévu La Biolle
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="w-3 h-0 border-t-2 border-dashed border-slate-400" />
                      Hier
                    </span>
                    {hasN1Line && (
                      <span
                        className="inline-flex items-center gap-1.5 whitespace-nowrap"
                        title={
                          n1OutData?.isFlatFallback
                            ? `Moyenne journalière N-1 (${fmtShortDateFr(n1OutData.dateIso)})`
                            : `Températures horaires N-1 (${fmtShortDateFr(n1OutData!.dateIso)} · Open-Meteo)`
                        }
                      >
                        <span className="w-3 h-0 border-t-2 border-dashed border-indigo-400" />
                        N-1
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-baseline justify-between gap-2 sm:flex-col sm:items-start sm:gap-0.5 lg:flex-row lg:items-baseline lg:justify-between min-w-0">
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold text-slate-500 whitespace-nowrap">Actuelle</div>
                      <div className="text-[10px] font-mono text-slate-500 whitespace-nowrap truncate">
                        {deltaNowVsYest !== null
                          ? `${deltaNowVsYest >= 0 ? '+' : ''}${deltaNowVsYest.toFixed(1)}° vs ${String(currentParisHour).padStart(2, '0')}h`
                          : 'Direct'}
                      </div>
                    </div>
                    <div className="text-base sm:text-lg font-mono font-semibold tabular-nums text-sky-600 whitespace-nowrap shrink-0">
                      {state.telemetry.outdoorTemp.toFixed(1)} °C
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-baseline justify-between gap-2 sm:flex-col sm:items-start sm:gap-0.5 lg:flex-row lg:items-baseline lg:justify-between min-w-0">
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold text-slate-500 whitespace-nowrap">Moy. auj.</div>
                      <div className="text-[10px] font-mono text-slate-500 whitespace-nowrap truncate">
                        {weatherForecast?.tempMin !== null &&
                        weatherForecast?.tempMin !== undefined &&
                        weatherForecast?.tempMax !== null &&
                        weatherForecast?.tempMax !== undefined
                          ? `Prév. ${weatherForecast.tempMin.toFixed(0)}°/${weatherForecast.tempMax.toFixed(0)}°`
                          : `${todayMin.toFixed(1)}° / ${todayMax.toFixed(1)}°`}
                      </div>
                    </div>
                    <div className="text-base sm:text-lg font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                      {todayAvg.toFixed(1)} °C
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 flex items-baseline justify-between gap-2 sm:flex-col sm:items-start sm:gap-0.5 lg:flex-row lg:items-baseline lg:justify-between min-w-0">
                    <div className="min-w-0">
                      <div className="text-[10.5px] font-semibold text-slate-500 whitespace-nowrap">Moy. hier</div>
                      <div className="text-[10px] font-mono text-slate-500 whitespace-nowrap truncate">
                        {yestMin !== null && yestMax !== null
                          ? `${yestMin.toFixed(1)}° / ${yestMax.toFixed(1)}°`
                          : '—'}
                      </div>
                    </div>
                    <div className="text-base sm:text-lg font-mono font-semibold tabular-nums text-slate-600 whitespace-nowrap shrink-0">
                      {yestAvg !== null ? `${yestAvg.toFixed(1)} °C` : '—'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="h-4 flex items-center justify-between text-[10.5px] font-mono tabular-nums text-slate-500">
                    {activeHour !== null ? (
                      <>
                        <span className="font-semibold text-slate-800 whitespace-nowrap truncate">
                          {String(activeHour).padStart(2, '0')}h00 :{' '}
                          {activeForecastVal !== null ? (
                            <span className="text-amber-600">
                              Prév. {activeForecastVal.toFixed(1)}°
                            </span>
                          ) : (
                            <span className="text-sky-600">
                              Auj. {activeTodayVal !== null ? `${activeTodayVal.toFixed(1)}°` : '—'}
                            </span>
                          )}
                          {' · '}
                          <span className="text-slate-500">
                            Hier {activeYestVal !== null ? `${activeYestVal.toFixed(1)}°` : '—'}
                          </span>
                          {hasN1Line && (
                            <>
                              {' · '}
                              <span className="text-indigo-400">
                                N-1 {activeN1Val !== null ? `${activeN1Val.toFixed(1)}°` : '—'}
                              </span>
                            </>
                          )}
                        </span>
                        {(activeHourDeltaN1 !== null || activeHourDelta !== null) && (
                          <span className="whitespace-nowrap shrink-0 font-semibold">
                            {activeHourDeltaN1 !== null ? (
                              <span className={activeHourDeltaN1 >= 0 ? 'text-amber-600' : 'text-sky-600'}>
                                {activeHourDeltaN1 >= 0 ? '+' : ''}
                                {activeHourDeltaN1.toFixed(1)}° vs N-1
                              </span>
                            ) : (
                              <span className={activeHourDelta! >= 0 ? 'text-amber-600' : 'text-sky-600'}>
                                {activeHourDelta! >= 0 ? '+' : ''}
                                {activeHourDelta!.toFixed(1)}° vs hier
                              </span>
                            )}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="truncate">
                        {hasForecastLine
                          ? hasN1Line
                            ? 'Survolez une heure · ambre = prévu · violet = N-1'
                            : 'Survolez une heure · pointillé ambre = prévision La Biolle'
                          : 'Survolez une heure pour comparer aujourd’hui, hier et N-1'}
                      </span>
                    )}
                  </div>

                  <svg
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="w-full h-[94px] select-none overflow-visible"
                    role="img"
                    aria-label="Comparaison des températures extérieures aujourd’hui, prévision La Biolle et hier"
                    onMouseLeave={() => setHoveredOutHour(null)}
                  >
                    <defs>
                      <linearGradient id="dashOutTodayGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.24" />
                        <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
                      </linearGradient>
                    </defs>

                    {[yMin, yMid, yMax].map((tVal) => {
                      const y = yForTemp(tVal);
                      return (
                        <g key={tVal}>
                          <line
                            x1={padL}
                            y1={y}
                            x2={svgW - padR}
                            y2={y}
                            stroke="var(--chart-grid)"
                            strokeWidth="1"
                            strokeDasharray="3 3"
                          />
                          <text
                            x={padL - 5}
                            y={y + 3.5}
                            textAnchor="end"
                            className="fill-slate-400 text-[9.5px] font-mono"
                          >
                            {tVal}°
                          </text>
                        </g>
                      );
                    })}

                    {yMin < 0 && yMax > 0 && yMid !== 0 && (
                      <line
                        x1={padL}
                        y1={yForTemp(0)}
                        x2={svgW - padR}
                        y2={yForTemp(0)}
                        stroke="#38BDF8"
                        strokeOpacity="0.35"
                        strokeWidth="1"
                        strokeDasharray="2 2"
                      />
                    )}

                    {[0, 6, 12, 18, 23].map((hTick) => (
                      <text
                        key={hTick}
                        x={xForHour(hTick)}
                        y={svgH - 3}
                        textAnchor={hTick === 0 ? 'start' : hTick === 23 ? 'end' : 'middle'}
                        className="fill-slate-400 text-[9.5px] font-mono"
                      >
                        {String(hTick).padStart(2, '0')}h
                      </text>
                    ))}

                    {currentParisHour < 23 && (
                      <line
                        x1={xForHour(currentParisHour)}
                        y1={padT}
                        x2={xForHour(currentParisHour)}
                        y2={baseY}
                        stroke="#0EA5E9"
                        strokeOpacity="0.25"
                        strokeWidth="1"
                        strokeDasharray="2 2"
                      />
                    )}

                    {n1Runs.map((run, idx) => (
                      <polyline
                        key={`n1-${idx}`}
                        points={run.line}
                        fill="none"
                        stroke="#818CF8"
                        strokeWidth="1.8"
                        strokeDasharray="5 3"
                        strokeOpacity="0.92"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}

                    {yestRuns.map((run, idx) => (
                      <polyline
                        key={`y-${idx}`}
                        points={run.line}
                        fill="none"
                        stroke="#94A3B8"
                        strokeWidth="1.8"
                        strokeDasharray="4 3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}

                    {hasForecastLine &&
                      forecastRuns.map((run, idx) => (
                        <polyline
                          key={`f-${idx}`}
                          points={run.line}
                          fill="none"
                          stroke="#F59E0B"
                          strokeWidth="2.1"
                          strokeDasharray="4 3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      ))}

                    {todayRuns.map((run, idx) => (
                      <g key={`t-${idx}`}>
                        <polygon points={run.area} fill="url(#dashOutTodayGrad)" />
                        <polyline
                          points={run.line}
                          fill="none"
                          stroke="#0EA5E9"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </g>
                    ))}

                    {lastTodayPt && activeHour === null && (
                      <circle
                        cx={lastTodayPt.x}
                        cy={lastTodayPt.y}
                        r="3"
                        fill="#0EA5E9"
                        stroke="var(--chart-dot-stroke)"
                        strokeWidth="1.2"
                      />
                    )}

                    {activeHour !== null && (
                      <g pointerEvents="none">
                        <line
                          x1={xForHour(activeHour)}
                          y1={padT}
                          x2={xForHour(activeHour)}
                          y2={baseY}
                          stroke="var(--chart-axis)"
                          strokeOpacity="0.45"
                          strokeWidth="1"
                        />
                        {activeN1Val !== null && (
                          <circle
                            cx={xForHour(activeHour)}
                            cy={yForTemp(activeN1Val)}
                            r="3"
                            fill="#818CF8"
                            stroke="var(--chart-dot-stroke)"
                            strokeWidth="1.2"
                          />
                        )}
                        {activeYestVal !== null && (
                          <circle
                            cx={xForHour(activeHour)}
                            cy={yForTemp(activeYestVal)}
                            r="3"
                            fill="#94A3B8"
                            stroke="var(--chart-dot-stroke)"
                            strokeWidth="1.2"
                          />
                        )}
                        {activeForecastVal !== null && (
                          <circle
                            cx={xForHour(activeHour)}
                            cy={yForTemp(activeForecastVal)}
                            r="3.4"
                            fill="#F59E0B"
                            stroke="var(--chart-dot-stroke)"
                            strokeWidth="1.3"
                          />
                        )}
                        {activeTodayVal !== null && (
                          <circle
                            cx={xForHour(activeHour)}
                            cy={yForTemp(activeTodayVal)}
                            r="3.5"
                            fill="#0EA5E9"
                            stroke="var(--chart-dot-stroke)"
                            strokeWidth="1.4"
                          />
                        )}
                      </g>
                    )}

                    {Array.from({ length: 24 }, (_, h) => {
                      const sliceW = plotW / 24;
                      const x = padL + h * sliceW;
                      return (
                        <rect
                          key={h}
                          x={x}
                          y={padT}
                          width={sliceW}
                          height={plotH}
                          fill="transparent"
                          className="cursor-crosshair"
                          onMouseEnter={() => setHoveredOutHour(h)}
                          onClick={() => setHoveredOutHour((prev) => (prev === h ? null : h))}
                        />
                      );
                    })}
                  </svg>
                </div>

                <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
                  <span className="text-slate-600 font-mono tabular-nums">
                    {yestAvg !== null
                      ? `Écart moy. : ${todayAvg - yestAvg >= 0 ? '+' : ''}${(
                          todayAvg - yestAvg
                        ).toFixed(1)}° vs hier`
                      : 'Comparaison complète dès J-1'}
                    {n1Avg !== null && (
                      <>
                        {' · '}
                        <span className="text-indigo-400">
                          {todayAvg - n1Avg >= 0 ? '+' : ''}
                          {(todayAvg - n1Avg).toFixed(1)}° vs N-1 ({n1Avg.toFixed(1)}°)
                        </span>
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigate('history')}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap shrink-0"
                  >
                    Historique complet
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Suivi en temps réel · Puissance électrique & thermique (moitié de page en largeur, ratio hauteur/largeur conservé) */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-sky-600 shrink-0" />
                  Suivi en temps réel · Puissance électrique &amp; thermique
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                  Toutes les {state.connection.pollingIntervalSec}s ·{' '}
                  {state.tariff.plan === 'base'
                    ? `Tarif Base (${state.tariff.basePriceEur.toFixed(4)} €/kWh)`
                    : 'Zones bleutées = Heures Creuses'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('realtime')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap shrink-0"
              >
                Ouvrir Temps réel
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <RealtimePowerChart samples={state.realtimeSeries} compact />
          </div>
        </div>
      </div>

      {/* Row 3: Résumés compacts Saisie & J-1 (50%) + Objectifs annuels (50%) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Left 6 cols: Saisie & J-1 · Verdict & Comparatif (résumé compact) */}
        {(() => {
          const effectiveCompMode =
            dayCompMode === 'extra' && verdictDayExtra?.ready ? 'extra' : 'refs';
          const verdictColor =
            verdictDay?.verdict === "Moins cher que d'habitude"
              ? 'bg-emerald-100 text-emerald-800'
              : verdictDay?.verdict === "Plus cher que d'habitude"
              ? 'bg-red-100 text-red-700'
              : 'bg-amber-100 text-amber-900';
          const VerdictIcon =
            verdictDay?.verdict === "Moins cher que d'habitude"
              ? TrendingDown
              : verdictDay?.verdict === "Plus cher que d'habitude"
              ? TrendingUp
              : Minus;

          return (
            <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                    <div className="min-w-0">
                      <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <CalendarPlus className="w-4 h-4 text-emerald-600 shrink-0" />
                        Saisie &amp; J-1 · Verdict &amp; Comparatif
                      </h2>
                      <p className="text-xs text-slate-500 truncate">
                        {yestHasEdf
                          ? `Hier (${fmtDateFr(yestIso)}) complet`
                          : yestHasPacOnly
                          ? `Hier (${fmtDateFr(yestIso)}) PAC seul · EDF à saisir`
                          : `Hier (${fmtDateFr(yestIso)}) non saisi`}
                        {verdictDay ? ` · Relevé du ${fmtDateFr(verdictDay.date)}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {verdictDay?.verdict && (
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md whitespace-nowrap ${verdictColor}`}
                      >
                        <VerdictIcon className="w-3 h-3 shrink-0" />
                        {verdictDay.verdict}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        onSelectSuiviDate?.(yestIso);
                        onNavigate('suivi_entry');
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                        !yestHasEdf
                          ? 'bg-sky-700 text-white hover:bg-sky-800'
                          : 'border border-slate-200 text-emerald-700 hover:bg-slate-50'
                      }`}
                    >
                      {!yestHasEdf ? 'Compléter J-1' : 'Saisie & J-1'}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {cloudConfigured &&
                  !cloudConnected &&
                  onConnectCloud &&
                  (!hasN1Ref || (latestEntryDate && latestEntryDate <= '2026-11-18')) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                      <span className="leading-snug">
                        Local au <strong>{latestEntryDate ? fmtDateFr(latestEntryDate) : '18/11/2026'}</strong> · synchronisez Firebase.
                      </span>
                      <button
                        type="button"
                        disabled={cloudSyncing}
                        onClick={() => void onConnectCloud()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-2 py-1 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                      >
                        {cloudSyncing ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Cloud className="w-3 h-3" />
                        )}
                        Synchroniser
                      </button>
                    </div>
                  )}

                {cloudError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-[11px] text-red-700">
                    {cloudError}
                  </div>
                )}

                {verdictDay ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-center">
                    <div className="sm:col-span-5 space-y-1.5">
                      <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-600 whitespace-nowrap">Dépense EDF</div>
                          <div
                            className={`text-[10.5px] font-mono whitespace-nowrap truncate ${
                              verdictDay.eco_n1 === null
                                ? 'text-slate-500'
                                : verdictDay.eco_n1 >= 0
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }`}
                          >
                            {verdictDay.eco_n1 !== null
                              ? `${frNum(-verdictDay.eco_n1, 2, true)} € vs N-1`
                              : `${verdictDay.entry.edf_kwh !== null ? `${frNum(verdictDay.entry.edf_kwh, 1)} kWh` : '—'}`}
                          </div>
                        </div>
                        <div className="text-base font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                          {frNum(verdictDay.depense, 2)} €
                        </div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-600 whitespace-nowrap">Réf. N-1</div>
                          <div
                            className={`text-[10.5px] font-mono whitespace-nowrap truncate ${
                              verdictDay.benef_n1 === null
                                ? 'text-slate-500'
                                : verdictDay.benef_n1 >= 0
                                ? 'text-emerald-700'
                                : 'text-red-700'
                            }`}
                          >
                            {verdictDay.benef_n1 !== null
                              ? `${frNum(-verdictDay.benef_n1 * 100, 0, true)} % vs N-1`
                              : 'Gaz + élec'}
                          </div>
                        </div>
                        <div className="text-base font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap shrink-0">
                          {verdictDay.ref_n1 !== null ? `${frNum(verdictDay.ref_n1, 2)} €` : '—'}
                        </div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-600 whitespace-nowrap">COP réel</div>
                          <div className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap truncate">
                            Cible {frNum(reference.params.cop_cible, 1)} · Gaz {frNum(suiviModel.kpi.cop_rentab, 2)}
                          </div>
                        </div>
                        <div
                          className={`text-base font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                            verdictDay.cop === null
                              ? 'text-slate-400'
                              : verdictDay.cop >= reference.params.cop_cible
                              ? 'text-emerald-600'
                              : verdictDay.cop >= suiviModel.kpi.cop_rentab
                              ? 'text-amber-600'
                              : 'text-red-600'
                          }`}
                        >
                          {frNum(verdictDay.cop, 2)}
                        </div>
                      </div>

                      <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-600 whitespace-nowrap">T° ext.</div>
                          <div className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap truncate">
                            {verdictDay.temp_ref !== null
                              ? `Hab. ${frNum(verdictDay.temp_ref, 1)} °C`
                              : 'Moy. jour'}
                          </div>
                        </div>
                        <div className="text-base font-mono font-semibold tabular-nums text-sky-600 whitespace-nowrap shrink-0">
                          {verdictDay.entry.temp !== null ? `${frNum(verdictDay.entry.temp, 1)} °C` : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="sm:col-span-7 space-y-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-semibold text-slate-700 truncate">
                          {effectiveCompMode === 'extra' && verdictDayExtra?.ready
                            ? `À ${frNum(verdictDayExtra.tempToday, 1)} °C (€ TTC)`
                            : 'EDF vs références (€)'}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          {verdictDayExtra?.ready && (
                            <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[10.5px] font-medium">
                              <button
                                type="button"
                                onClick={() => setDayCompMode('extra')}
                                className={`rounded px-1.5 py-0.5 transition whitespace-nowrap ${
                                  effectiveCompMode === 'extra'
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-500 hover:text-slate-800'
                                }`}
                              >
                                À T° =
                              </button>
                              <button
                                type="button"
                                onClick={() => setDayCompMode('refs')}
                                className={`rounded px-1.5 py-0.5 transition whitespace-nowrap ${
                                  effectiveCompMode === 'refs'
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-500 hover:text-slate-800'
                                }`}
                              >
                                N-1/2/3
                              </button>
                            </div>
                          )}
                          <ChartZoomButton
                            onClick={() =>
                              setZoomedChart(
                                effectiveCompMode === 'extra' && verdictDayExtra?.ready
                                  ? 'day_extra'
                                  : 'day_comp'
                              )
                            }
                          />
                        </div>
                      </div>

                      {effectiveCompMode === 'extra' && verdictDayExtra?.ready ? (
                        <ExtraComparisonChart extra={verdictDayExtra} compact />
                      ) : (
                        <DayComparisonChart day={verdictDay} model={suiviModel} compact />
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
                    Aucune journée avec énergie EDF saisie pour l’instant.
                  </div>
                )}
              </div>

              <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 font-mono tabular-nums whitespace-nowrap">
                  {entriesCount} journée(s) · {suiviModel.params.pe.toFixed(4)} €/kWh
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('suivi_journal')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap shrink-0"
                >
                  Journal complet
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })()}

        {/* Right 6 cols: Objectifs · Économies & Bénéfice N-1 (résumé compact) */}
        {(() => {
          const k = suiviModel.kpi;
          const ecoProgress =
            k.eco_cumul !== null && k.obj_eur > 0
              ? Math.max(0, Math.min(100, (k.eco_cumul / k.obj_eur) * 100))
              : 0;
          const benProgress =
            k.benef_cumul !== null && k.obj_pct > 0
              ? Math.max(0, Math.min(100, (k.benef_cumul / k.obj_pct) * 100))
              : 0;

          return (
            <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                      <Target className="w-4 h-4 text-emerald-600 shrink-0" />
                      Objectifs · Économies &amp; Bénéfice N-1
                    </h2>
                    <p className="text-xs text-slate-500">
                      Gain annuel € et % vs année N-1
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <ChartZoomButton
                      onClick={() => setZoomedChart('annual_gauge')}
                      title="Agrandir la jauge objectif annuel"
                    />
                    <button
                      type="button"
                      onClick={() => onNavigate('suivi_dashboard')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                    >
                      Suivi N-1
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-5">
                    <AnnualSavingsGauge
                      value={k.eco_cumul}
                      target={k.obj_eur}
                      fallbackSpend={seasonTotals.totalSpend}
                      compact
                    />
                  </div>

                  <div className="sm:col-span-7 space-y-2.5">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                          Économie cumulée vs N-1
                        </span>
                        <span
                          className={`text-lg font-mono font-semibold tabular-nums whitespace-nowrap ${
                            k.eco_cumul === null
                              ? 'text-slate-900'
                              : k.eco_cumul >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {k.eco_cumul !== null
                            ? `${frNum(k.eco_cumul, 0, true)} €`
                            : `${frNum(seasonTotals.totalSpend, 0)} €`}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 whitespace-nowrap">
                        <span>
                          Mois : {k.eco_mois !== null ? `${frNum(k.eco_mois, 0, true)} €` : '–'} · Jour :{' '}
                          {k.eco_jour !== null ? `${frNum(k.eco_jour, 2, true)} €` : '–'}
                        </span>
                        <span>Obj. {frNum(k.obj_eur, 0)} €</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all"
                          style={{ width: `${ecoProgress}%` }}
                        />
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-600 whitespace-nowrap">
                          Bénéfice vs N-1
                        </span>
                        <span
                          className={`text-lg font-mono font-semibold tabular-nums whitespace-nowrap ${
                            k.benef_cumul === null
                              ? 'text-slate-900'
                              : k.benef_cumul >= 0
                              ? 'text-emerald-700'
                              : 'text-red-700'
                          }`}
                        >
                          {k.benef_cumul !== null ? `${frNum(k.benef_cumul * 100, 0, true)} %` : '–'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500 whitespace-nowrap">
                        <span>
                          Mois : {k.benef_mois !== null ? `${frNum(k.benef_mois * 100, 0, true)} %` : '–'} · Jour :{' '}
                          {k.benef_jour !== null ? `${frNum(k.benef_jour * 100, 0, true)} %` : '–'}
                        </span>
                        <span>Obj. -{frNum(k.obj_pct * 100, 0)} %</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full bg-teal-700 transition-all"
                          style={{ width: `${benProgress}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="whitespace-nowrap">Saison : {fmtDateFr(k.hy0)} → {fmtDateFr(k.hy1)}</span>
                <button
                  type="button"
                  onClick={() => onNavigate('suivi_dashboard')}
                  className="font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                >
                  Ajuster les plafonds →
                </button>
              </div>
            </div>
          );
        })()}
      </div>

      {/* Row 4: Objectifs & comparatifs · Budget € par période (bandeau compact 3 colonnes) */}
      {(() => {
        const activeTarget = getGoalTarget(goalPeriod, goalMetric, selectedYm);
        const activeActual = periodStats[goalMetric].actual;
        const activeDays = periodStats[goalMetric].days;

        return (
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-teal-700 shrink-0" />
                  Objectifs &amp; comparatifs · Budget € par période
                </h2>
                <p className="text-xs text-slate-500">
                  Budget mensuel / annuel vs N-1, projection météo et correction DJU
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setGoalPeriod('monthly')}
                    className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                      goalPeriod === 'monthly'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Mensuel
                  </button>
                  <button
                    type="button"
                    onClick={() => setGoalPeriod('annual')}
                    className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                      goalPeriod === 'annual'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Annuel
                  </button>
                </div>

                {goalPeriod === 'monthly' && monthOptions.length > 0 && (
                  <select
                    value={selectedYm}
                    onChange={(ev) => {
                      userPickedMonthRef.current = true;
                      setSelectedYm(ev.target.value);
                    }}
                    aria-label="Mois de référence"
                    className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs font-mono-num font-medium text-slate-800 focus:border-teal-700 focus:outline-none"
                  >
                    {monthOptions.map((o) => (
                      <option key={o.ym} value={o.ym}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                )}

                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11px]">
                  {(['edf_eur', 'edf_kwh', 'pac_kwh'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setGoalMetric(m)}
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                        goalMetric === m
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {GOAL_METRIC_META[m].short}
                    </button>
                  ))}
                </div>

                <ChartZoomButton
                  onClick={() => setZoomedChart('budget_gauge')}
                  title="Agrandir la jauge budget"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
              {/* Col 1: Jauge compacte */}
              <div className="lg:col-span-4">
                <ConsumptionGauge
                  actual={activeActual}
                  target={activeTarget}
                  secondaryTarget={secondaryEuroTarget}
                  secondaryLabel="N-1"
                  unit={GOAL_METRIC_META[goalMetric].unit}
                  label={GOAL_METRIC_META[goalMetric].label}
                  periodLabel={periodStats.periodLabel}
                  daysCount={activeDays}
                  totalPeriodDays={periodStats.totalPeriodDays}
                  projectedOverride={
                    goalMetric === 'edf_eur' ? budgetAnalysis.projectedEur : undefined
                  }
                  projectionLabel={
                    goalMetric === 'edf_eur'
                      ? budgetAnalysis.projectionMethod === 'meteo'
                        ? 'Proj. météo'
                        : budgetAnalysis.projectionMethod === 'saison_n1'
                        ? 'Proj. N-1'
                        : 'Proj. prorata'
                      : undefined
                  }
                  compact
                />
              </div>

              {/* Col 2: Comparatif & effet T° (DJU) */}
              <div className="lg:col-span-4 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5 whitespace-nowrap">
                    <Thermometer className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    Comparatif &amp; effet T° ({periodStats.periodLabel})
                  </span>
                  {budgetAnalysis.deltaTemp !== null && (
                    <span
                      className={`text-[11px] font-semibold font-mono-num whitespace-nowrap ${
                        budgetAnalysis.deltaTemp >= 0 ? 'text-amber-700' : 'text-sky-700'
                      }`}
                    >
                      {frNum(budgetAnalysis.deltaTemp, 1, true)} °C{' '}
                      {budgetAnalysis.deltaTemp >= 0 ? 'plus doux' : 'plus froid'}
                    </span>
                  )}
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500 whitespace-nowrap">Payé réel vs N-1</div>
                    {budgetAnalysis.n1SameDaysEur !== null ? (
                      <div
                        className={`text-[11px] font-mono-num font-medium whitespace-nowrap ${
                          (budgetAnalysis.savingsSameDaysEur ?? 0) >= 0
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        Éco. : {frNum(budgetAnalysis.savingsSameDaysEur, 1, true)} € (
                        {budgetAnalysis.savingsSameDaysPct !== null
                          ? `${frNum(budgetAnalysis.savingsSameDaysPct * 100, 0, true)} %`
                          : '–'}
                        )
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500 whitespace-nowrap">Saisie en cours</div>
                    )}
                  </div>
                  <div className="font-mono-num font-semibold text-slate-900 whitespace-nowrap shrink-0">
                    {budgetAnalysis.n1SameDaysEur !== null ? (
                      <>
                        {frNum(budgetAnalysis.n1SameDaysMatchedActualEur, 1)} €{' '}
                        <span className="font-normal text-slate-400">/</span>{' '}
                        {frNum(budgetAnalysis.n1SameDaysEur, 1)} €
                      </>
                    ) : (
                      `${frNum(budgetAnalysis.actualEur, 2)} €`
                    )}
                  </div>
                </div>

                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-500 whitespace-nowrap">À météo N-1 (DJU)</div>
                    {budgetAnalysis.avgTempActual !== null ? (
                      budgetAnalysis.climateNormalizedEur !== null ? (
                        <div className="text-[11px] font-mono-num text-slate-700 whitespace-nowrap">
                          Équiv. : <strong>{frNum(budgetAnalysis.climateNormalizedEur, 0)} €</strong>
                          {budgetAnalysis.climateNormalizedSavingsPct !== null && (
                            <span
                              className={
                                budgetAnalysis.climateNormalizedSavingsPct >= 0
                                  ? ' text-emerald-700 font-medium'
                                  : ' text-red-700 font-medium'
                              }
                            >
                              {' '}
                              ({frNum(budgetAnalysis.climateNormalizedSavingsPct * 100, 0, true)} %)
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="text-[11px] text-slate-500 whitespace-nowrap">DJU en cours</div>
                      )
                    ) : (
                      <div className="text-[11px] text-slate-500 whitespace-nowrap">Pas de T° saisie</div>
                    )}
                  </div>
                  <div className="font-mono-num font-semibold text-slate-900 whitespace-nowrap shrink-0 text-right">
                    {budgetAnalysis.avgTempActual !== null ? (
                      <>
                        {frNum(budgetAnalysis.avgTempActual, 1)} °C
                        {budgetAnalysis.avgTempRef !== null && (
                          <span className="text-[11px] font-normal text-slate-500">
                            {' '}
                            (N-1 {frNum(budgetAnalysis.avgTempRef, 1)}°)
                          </span>
                        )}
                      </>
                    ) : (
                      '—'
                    )}
                  </div>
                </div>

                {goalMetric === 'edf_eur' && budgetAnalysis.n1FullPeriodEur !== null && (
                  <div className="text-[11px] font-mono-num text-slate-500 flex items-center justify-between gap-2 px-1">
                    <span className="whitespace-nowrap">
                      Extrapolation ({budgetAnalysis.daysEnteredEur}/{budgetAnalysis.totalPeriodDays} j)
                    </span>
                    <span className="whitespace-nowrap">
                      N-1 complet : <strong className="text-slate-800">{frNum(budgetAnalysis.n1FullPeriodEur, 0)} €</strong>
                    </span>
                  </div>
                )}
              </div>

              {/* Col 3: Vue d'ensemble des objectifs */}
              <div className="lg:col-span-4 space-y-1.5">
                <div className="text-xs font-semibold text-slate-700">
                  Vue d’ensemble ({periodStats.periodLabel})
                </div>
                {(['edf_eur', 'edf_kwh', 'pac_kwh'] as const).map((m) => {
                  const meta = GOAL_METRIC_META[m];
                  const act = periodStats[m].actual;
                  const explicitMonthlyOverride =
                    goalPeriod === 'monthly'
                      ? consumptionGoals.monthly.byMonth?.[selectedYm]?.[m]
                      : undefined;
                  const hasExplicitTarget =
                    goalPeriod === 'annual' || explicitMonthlyOverride !== undefined;
                  const eurTgt = getGoalTarget(goalPeriod, 'edf_eur', selectedYm);
                  const pe = suiviModel.params.pe > 0 ? suiviModel.params.pe : 0.1846;
                  const abo = suiviModel.params.abo >= 0 ? suiviModel.params.abo : 0.96;
                  const derivedEdfKwh =
                    m === 'edf_kwh' && !hasExplicitTarget && eurTgt > 0
                      ? Math.max(
                          1,
                          Math.round((eurTgt - abo * periodStats.totalPeriodDays) / pe)
                        )
                      : null;
                  const isPacShareMode = m === 'pac_kwh' && !hasExplicitTarget;
                  const edfTotalActual = periodStats.edf_kwh.actual;
                  const pacSharePct =
                    edfTotalActual > 0
                      ? Math.min(100, Math.max(0, (act / edfTotalActual) * 100))
                      : 0;

                  const tgt =
                    derivedEdfKwh !== null
                      ? derivedEdfKwh
                      : getGoalTarget(goalPeriod, m, selectedYm);
                  const secTgt =
                    m === 'edf_eur' && budgetAnalysis.n1FullPeriodEur !== null
                      ? Math.round(budgetAnalysis.n1FullPeriodEur)
                      : null;
                  const hasSec =
                    secTgt !== null && secTgt > 0 && Math.abs(secTgt - tgt) >= 1;
                  const scaleMax = hasSec ? Math.max(tgt, secTgt!) : tgt;
                  const ratio = tgt > 0 ? act / tgt : 0;
                  const pct = isPacShareMode
                    ? pacSharePct
                    : scaleMax > 0
                    ? Math.min(100, Math.max(0, (act / scaleMax) * 100))
                    : 0;
                  const markerPct =
                    hasSec && scaleMax > 0
                      ? Math.min(100, Math.max(0, (Math.min(tgt, secTgt!) / scaleMax) * 100))
                      : null;
                  const barColor = isPacShareMode
                    ? 'bg-sky-500'
                    : hasSec
                    ? act > Math.max(tgt, secTgt!)
                      ? 'bg-red-600'
                      : act > Math.min(tgt, secTgt!)
                      ? 'bg-amber-500'
                      : 'bg-emerald-600'
                    : ratio > 1
                    ? 'bg-red-600'
                    : ratio >= 0.8
                    ? 'bg-amber-500'
                    : 'bg-emerald-600';
                  const isSelected = goalMetric === m;

                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setGoalMetric(m)}
                      className={`w-full text-left rounded-lg px-2.5 py-1.5 transition-colors ${
                        isSelected ? 'bg-slate-100/90' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11.5px] mb-1">
                        <span
                          className={`font-medium whitespace-nowrap ${
                            isSelected ? 'text-slate-900' : 'text-slate-700'
                          }`}
                        >
                          {meta.label}
                          {derivedEdfKwh !== null && (
                            <span className="ml-1.5 text-[10px] font-normal text-slate-500">
                              éq. budget
                            </span>
                          )}
                        </span>
                        <span className="font-mono-num text-slate-700 whitespace-nowrap">
                          {isPacShareMode ? (
                            <>
                              <strong className="text-slate-900">{frNum(act, 0)}</strong> kWh{' '}
                              <span className="text-slate-500">
                                {edfTotalActual > 0
                                  ? `(${frNum(pacSharePct, 0)} % de la maison)`
                                  : '(sans total EDF)'}
                              </span>
                            </>
                          ) : (
                            <>
                              <strong className="text-slate-900">
                                {frNum(act, m === 'edf_eur' ? 2 : 0)}
                              </strong>{' '}
                              / {derivedEdfKwh !== null ? '~' : ''}
                              {frNum(tgt, 0)} {meta.unit}
                              {hasSec ? ` · N-1 ${frNum(secTgt!, 0)} ${meta.unit}` : ''}{' '}
                              <span className="text-slate-500">({frNum(ratio * 100, 0)} %)</span>
                            </>
                          )}
                        </span>
                      </div>
                      <div className="relative h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full transition-all ${barColor}`}
                          style={{ width: `${pct}%` }}
                        />
                        {!isPacShareMode &&
                          markerPct !== null &&
                          markerPct > 2 &&
                          markerPct < 98 && (
                            <span
                              aria-hidden="true"
                              className="absolute top-0 bottom-0 w-0.5 bg-slate-700/80"
                              style={{ left: `${markerPct}%` }}
                            />
                          )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Row 5: Depuis le 15/09 (50%) + 4. Année de chauffage (50%) — résumés compacts */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Depuis 15/09 */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <Flame className="w-4 h-4 text-amber-600 shrink-0" />
                  Depuis le {fmtDateFr(seasonEquivGaz.sinceIso)} · Réel PAC vs équivalent gaz
                </h2>
                <p className="text-xs text-slate-500">
                  Comparatif à température réelle de chaque journée
                </p>
              </div>
              <ChartZoomButton
                onClick={() => setZoomedChart('season_gaz')}
                title="Agrandir le suivi depuis le 15/09"
              />
            </div>

            {seasonEquivGaz.ready ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-0.5 min-w-0">
                    <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                      Réel PAC ({seasonEquivGaz.daysCompared} j)
                    </div>
                    <div className="text-base font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {frNum(seasonEquivGaz.totalReelEur, 2)} €
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap">
                      Moy. {frNum(seasonEquivGaz.avgTemp, 1)} °C
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-0.5 min-w-0">
                    <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                      Équivalent gaz
                    </div>
                    <div className="text-base font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {frNum(seasonEquivGaz.totalGazEquivEur, 2)} €
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap">
                      {seasonEquivGaz.daysCheaper}/{seasonEquivGaz.daysCompared} j gagnants
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-0.5 min-w-0">
                    <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                      Éco. météo égale
                    </div>
                    <div
                      className={`text-base font-mono font-semibold tabular-nums whitespace-nowrap ${
                        seasonEquivGaz.totalEcoEur >= 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {frNum(seasonEquivGaz.totalEcoEur, 2, true)} €
                    </div>
                    {seasonEquivGaz.totalEcoPct !== null && (
                      <div
                        className={`text-[10.5px] font-mono font-medium whitespace-nowrap ${
                          seasonEquivGaz.totalEcoEur >= 0 ? 'text-emerald-700' : 'text-red-700'
                        }`}
                      >
                        {frNum(-seasonEquivGaz.totalEcoPct * 100, 1, true)} % vs gaz
                      </div>
                    )}
                  </div>
                </div>

                <SeasonEquivGazChart analysis={seasonEquivGaz} compact />
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-center text-xs text-slate-500">
                {seasonEquivGaz.reason ||
                  'Importez vos archives météo et gaz pour afficher le cumul depuis le 15/09.'}
              </div>
            )}
          </div>

          <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="whitespace-nowrap">Abo TTC : {frNum(extraAboTtc, 2)} €/j</span>
            <button
              type="button"
              onClick={() => {
                onSelectSuiviDate?.(yestIso);
                onNavigate('suivi_entry');
              }}
              className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline whitespace-nowrap"
            >
              Analyse complète Saisie &amp; J-1
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* 4. Année de chauffage : N-1 gaz, élec et PAC (€) */}
        <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-3">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-teal-700 shrink-0" />
                  4. Année de chauffage : N-1 gaz, élec et PAC (€)
                </h2>
                <p className="text-xs text-slate-500">
                  {suiviModel.kpi.jours} j saisis · {fmtDateFr(suiviModel.kpi.hy0)} →{' '}
                  {fmtDateFr(suiviModel.kpi.hy1)} · COP moy.{' '}
                  <strong className="font-mono-num text-slate-800">
                    {frNum(suiviModel.kpi.cop_moyen, 2)}
                  </strong>
                </p>
              </div>
              <ChartZoomButton
                onClick={() => setZoomedChart('heating_year')}
                title="Agrandir l'année de chauffage"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-0.5 min-w-0">
                <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">Total PAC (EDF)</div>
                <div className="text-base font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                  {frNum(seasonTotals.reel, 0)} €
                </div>
                <div className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap truncate">
                  {frNum(seasonTotals.pacKwh, 0)} → {frNum(seasonTotals.pacProd, 0)} kWh
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-0.5 min-w-0">
                <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                  Réf. N-1
                </div>
                <div className="text-base font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                  {seasonTotals.refN1 !== null ? `${frNum(seasonTotals.refN1, 0)} €` : '—'}
                </div>
                <div className="text-[10.5px] font-mono text-slate-500 whitespace-nowrap">
                  {suiviModel.months.length} mois suivi(s)
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 space-y-0.5 min-w-0">
                <div className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">Économie saison</div>
                <div
                  className={`text-base font-mono font-semibold tabular-nums whitespace-nowrap ${
                    seasonTotals.eco === null
                      ? 'text-slate-900'
                      : seasonTotals.eco >= 0
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {seasonTotals.eco !== null ? `${frNum(seasonTotals.eco, 0, true)} €` : '—'}
                </div>
                <div
                  className={`text-[10.5px] font-mono font-medium whitespace-nowrap ${
                    seasonTotals.pctN1 === null
                      ? 'text-slate-500'
                      : seasonTotals.pctN1 >= 0
                      ? 'text-emerald-700'
                      : 'text-red-700'
                  }`}
                >
                  {seasonTotals.pctN1 !== null
                    ? `${frNum(seasonTotals.pctN1 * 100, 0, true)} % vs N-1`
                    : 'En attente N-1'}
                </div>
              </div>
            </div>

            <HeatingYearChart model={suiviModel} compact />
          </div>

          <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-500 font-mono tabular-nums whitespace-nowrap truncate">
              {suiviModel.last
                ? `Dernier : ${fmtDateFr(suiviModel.last.date)} (${frNum(suiviModel.last.depense, 2)} €)`
                : 'Aucune saisie'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('suivi_dashboard')}
              className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline whitespace-nowrap shrink-0"
            >
              Tous les graphiques N-1
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      <ChartZoomModal
        open={zoomedChart !== null}
        onClose={() => setZoomedChart(null)}
        title={
          zoomedChart === 'day_extra' && verdictDayExtra?.ready
            ? `Comparatif à ${frNum(verdictDayExtra.tempToday, 1)} °C (€ TTC)${verdictDay ? ` — ${fmtDateFr(verdictDay.date)}` : ''}`
            : zoomedChart === 'day_comp'
            ? `Jour (EDF) vs références (€)${verdictDay ? ` — ${fmtDateFr(verdictDay.date)}` : ''}`
            : zoomedChart === 'annual_gauge'
            ? 'Objectif économies de l’année'
            : zoomedChart === 'budget_gauge'
            ? `Budget & objectif — ${GOAL_METRIC_META[goalMetric].label} (${periodStats.periodLabel})`
            : zoomedChart === 'season_gaz'
            ? `Depuis le ${fmtDateFr(seasonEquivGaz.sinceIso)} — Réel PAC vs équivalent gaz`
            : zoomedChart === 'heating_year'
            ? '4. Année de chauffage : N-1 gaz, élec et PAC (€)'
            : zoomedChart === 'power_tach'
            ? 'Charge de puissance PAC · PUZ-SHWM140VAA (14 kW max)'
            : zoomedChart === 'temp_bands'
            ? 'Performances par tranche de température extérieure'
            : ''
        }
      >
        {zoomedChart === 'day_extra' && verdictDayExtra?.ready && (
          <ExtraComparisonChart extra={verdictDayExtra} />
        )}
        {zoomedChart === 'day_comp' && (
          <DayComparisonChart day={verdictDay} model={suiviModel} />
        )}
        {zoomedChart === 'annual_gauge' && (
          <AnnualSavingsGauge
            value={suiviModel.kpi.eco_cumul}
            target={suiviModel.kpi.obj_eur}
            fallbackSpend={seasonTotals.totalSpend}
          />
        )}
        {zoomedChart === 'budget_gauge' && (
          <ConsumptionGauge
            actual={periodStats[goalMetric].actual}
            target={getGoalTarget(goalPeriod, goalMetric, selectedYm)}
            secondaryTarget={secondaryEuroTarget}
            secondaryLabel="N-1"
            unit={GOAL_METRIC_META[goalMetric].unit}
            label={GOAL_METRIC_META[goalMetric].label}
            periodLabel={periodStats.periodLabel}
            daysCount={periodStats[goalMetric].days}
            totalPeriodDays={periodStats.totalPeriodDays}
            projectedOverride={
              goalMetric === 'edf_eur' ? budgetAnalysis.projectedEur : undefined
            }
            projectionLabel={
              goalMetric === 'edf_eur'
                ? budgetAnalysis.projectionMethod === 'meteo'
                  ? 'Proj. météo'
                  : budgetAnalysis.projectionMethod === 'saison_n1'
                  ? 'Proj. saison N-1'
                  : 'Proj. prorata'
                : undefined
            }
          />
        )}
        {zoomedChart === 'season_gaz' && seasonEquivGaz.ready && (
          <SeasonEquivGazChart analysis={seasonEquivGaz} />
        )}
        {zoomedChart === 'heating_year' && <HeatingYearChart model={suiviModel} />}
        {zoomedChart === 'temp_bands' && <TempBandPerfChart model={suiviModel} />}
        {zoomedChart === 'power_tach' && (
          <div className="flex flex-col items-center gap-4">
            <PacPowerTachometer
              instantKw={powerLoadStats.instantKw}
              instantPct={powerLoadStats.instantPct}
              maxPowerKw={powerLoadStats.maxPowerKw}
              primaryThresholdKw={powerLoadStats.primaryThresholdKw}
              warnThresholdKw={powerLoadStats.warnThresholdKw}
              showKwEndpoints={powerLoadStats.showKwEndpoints}
              markers={powerLoadStats.markers}
              modelLabel="PUZ-SHWM140VAA"
            />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 w-full text-xs">
              {powerLoadStats.markers.map((m) => {
                const displayPct =
                  m.avgKw !== null && powerLoadStats.primaryThresholdKw
                    ? (m.avgKw / powerLoadStats.primaryThresholdKw) * 100
                    : m.pct;
                return (
                  <div
                    key={m.key}
                    className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center"
                  >
                    <div className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: m.color }}
                      />
                      {m.shortLabel}
                    </div>
                    <div className="mt-0.5 text-lg font-mono font-bold text-slate-900">
                      {displayPct !== null ? `${frNum(displayPct, 1)} %` : '—'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {m.avgKw !== null ? `${frNum(m.avgKw, 2)} kW moy.` : '—'}
                    </div>
                    {m.maxKw !== null && m.maxKw !== undefined && (
                      <div className="text-[10.5px] font-mono text-slate-500/80">
                        Max : {frNum(m.maxKw, 2)} kW
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </ChartZoomModal>

      {/* Modal de réglage de la pompe à piscine (été) */}
      {showPoolModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
          onClick={() => setShowPoolModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-2 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Waves className="w-4 h-4 text-cyan-500 shrink-0" />
                  Pompe à piscine (prévision été)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Ajuste le prévisionnel électrique 24h et la part ECS seule
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPoolModal(false)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                aria-label="Fermer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 cursor-pointer">
                <span className="font-medium text-slate-800">Activer la prise en compte piscine</span>
                <input
                  type="checkbox"
                  checked={poolCfg.enabled}
                  onChange={(e) => setPoolCfg((prev) => ({ ...prev, enabled: e.target.checked }))}
                  className="h-4 w-4 accent-cyan-500"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Puissance (W)</span>
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step={50}
                    value={poolCfg.powerW}
                    onChange={(e) =>
                      setPoolCfg((prev) => ({
                        ...prev,
                        powerW: Math.max(0, Math.min(5000, Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  />
                </label>

                <div className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 flex flex-col justify-center">
                  <span className="text-[10.5px] text-slate-500">Impact / jour actif</span>
                  <span className="font-mono font-semibold text-cyan-600">
                    {frNum(poolDailyKwhCfg, 1)} kWh · {frNum(poolDailyKwhCfg * dayForecast.avgTariff, 2)} €
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Heure début</span>
                  <select
                    value={poolCfg.startHour}
                    onChange={(e) =>
                      setPoolCfg((prev) => ({ ...prev, startHour: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}h00
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Heure fin</span>
                  <select
                    value={poolCfg.endHour}
                    onChange={(e) =>
                      setPoolCfg((prev) => ({ ...prev, endHour: Number(e.target.value) }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-slate-900"
                  >
                    {Array.from({ length: 24 }, (_, h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}h00
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Mois début (été)</span>
                  <select
                    value={poolCfg.activeStartMonth}
                    onChange={(e) =>
                      setPoolCfg((prev) => ({
                        ...prev,
                        activeStartMonth: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    {['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'].map(
                      (mName, idx) => (
                        <option key={mName} value={idx + 1}>
                          {mName}
                        </option>
                      )
                    )}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-600">Mois fin (été)</span>
                  <select
                    value={poolCfg.activeEndMonth}
                    onChange={(e) =>
                      setPoolCfg((prev) => ({
                        ...prev,
                        activeEndMonth: Number(e.target.value),
                      }))
                    }
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-900"
                  >
                    {['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'].map(
                      (mName, idx) => (
                        <option key={mName} value={idx + 1}>
                          {mName}
                        </option>
                      )
                    )}
                  </select>
                </label>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 space-y-1">
                <div className="flex items-center justify-between font-medium text-slate-800">
                  <span>Statut aujourd’hui</span>
                  <span className={poolActiveToday ? 'text-cyan-600' : 'text-slate-500'}>
                    {poolActiveToday
                      ? `Active (${poolDailyHours} h · +${frNum(poolTodayKwh, 1)} kWh)`
                      : 'Arrêtée (hors plage / saison)'}
                  </span>
                </div>
                <p className="text-[10.5px] leading-snug text-slate-500">
                  Lorsque la pompe fonctionne par temps doux (≥ 12 °C), la prévision PAC réduit le chauffage et conserve principalement l’ECS.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowPoolModal(false)}
                className="rounded-lg bg-sky-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
