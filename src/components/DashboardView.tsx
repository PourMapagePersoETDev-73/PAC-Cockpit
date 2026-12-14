import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BarChart3,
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
  Thermometer,
  Zap,
} from 'lucide-react';
import type { EcodanState, ZoneStatRegime } from '../shared/types.ts';
import type { PacModel } from '../types/pac.ts';
import { fmtDateFr, frNum } from '../lib/pacEngine.ts';
import { RealtimePowerChart } from './RealtimePowerChart.tsx';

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
  hasN1Ref: boolean;
  entriesCount: number;
  latestEntryDate?: string | null;
  cloudConfigured?: boolean;
  cloudConnected?: boolean;
  cloudUserEmail?: string | null;
  cloudSyncing?: boolean;
  cloudError?: string | null;
  onConnectCloud?: () => Promise<void>;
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

function getParisCurrentHour(): number {
  try {
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      hour12: false,
    }).format(new Date());
    const h = Number.parseInt(hourStr, 10);
    return Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : new Date().getHours();
  } catch {
    return new Date().getHours();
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

export function DashboardView({
  state,
  suiviModel,
  hasN1Ref,
  entriesCount,
  latestEntryDate = null,
  cloudConfigured = false,
  cloudConnected = false,
  cloudUserEmail = null,
  cloudSyncing = false,
  cloudError = null,
  onConnectCloud,
  onNavigate,
}: DashboardViewProps) {
  const dailyCop =
    state.telemetry.dailyElecKwh > 0.1
      ? state.telemetry.dailyThermalKwh / state.telemetry.dailyElecKwh
      : state.telemetry.instantCop || state.telemetry.seasonalCop;

  const yestHourly = state.yesterdayHourlyHistory ?? [];
  const yestElec = yestHourly.reduce((a, p) => a + p.elecPeakKwh + p.elecOffPeakKwh, 0);
  const yestTherm = yestHourly.reduce((a, p) => a + p.thermalKwh, 0);
  const yestCost = yestHourly.reduce((a, p) => a + p.costEur, 0);
  const yestCop = yestElec > 0.1 ? yestTherm / yestElec : 0;
  const copDelta = yestCop > 0 && dailyCop > 0 ? dailyCop - yestCop : 0;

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

  const currentParisHour = getParisCurrentHour();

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

  const yesterdaySlots24 = useMemo(() => {
    const slots = new Array<EcodanState['hourlyHistory'][number] | null>(24).fill(null);
    yestHourly.forEach((pt, idx) => {
      const parsed = Number.parseInt(pt.label, 10);
      const h = Number.isFinite(parsed) && parsed >= 0 && parsed < 24 ? parsed : idx % 24;
      slots[h] = pt;
    });
    return slots;
  }, [yestHourly]);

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
  // Count true compressor ON/OFF short cycles (< 15 min between idle phases), ignoring zone switches (Z1 <-> Z1+Z2) while compressor stays running
  let trueShortCycles = 0;
  let activeRunMin = 0;
  let activeRunClosed = false;
  for (let i = 0; i < timeline.length; i++) {
    const seg = timeline[i];
    if (seg.regime !== 'idle') {
      activeRunMin += seg.minutes;
      activeRunClosed = false;
    } else if (activeRunMin > 0) {
      if (activeRunMin < 15) trueShortCycles += 1;
      activeRunMin = 0;
      activeRunClosed = true;
    }
  }
  // Note: an ongoing run at the tail (activeRunClosed === false) is still running, not a finished short cycle
  void activeRunClosed;

  const pacHealth =
    hasError || isWifiOffline
      ? {
          label: 'Pas bon',
          textCls: 'text-red-600',
          dotCls: 'bg-red-500',
          barHex: '#EF4444',
          title: 'Défaut FTC ou perte de liaison détectée sur la PAC',
        }
      : hasWarning || trueShortCycles >= 6 || (dailyCop > 0.1 && dailyCop < 2.2)
      ? {
          label: 'Moyen',
          textCls: 'text-amber-600',
          dotCls: 'bg-amber-500',
          barHex: '#F59E0B',
          title: 'Avertissement, courts-cycles compresseur fréquents ou rendement modéré',
        }
      : {
          label: 'Excellent',
          textCls: 'text-emerald-600',
          dotCls: 'bg-emerald-500',
          barHex: '#10B981',
          title: '0 défaut FTC, fonctionnement continu et sain',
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

  return (
    <div className="space-y-6">
      {/* Row 1: KPI 1 (Performance) + Grouped Conso/Prod Bubble + KPI Puissance */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Grouped KPI 1+2 Bubble: Consommation aujourd'hui + Production thermique aujourd'hui */}
        <div className="sm:col-span-2 xl:col-span-2 bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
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

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
              <span>
                Hier : {yestElec > 0 ? `${yestElec.toFixed(1)} kWh (${yestCost.toFixed(2)} €)` : '—'}
              </span>
              <span>~{state.telemetry.monthlyProjectedEur.toFixed(0)} €/m</span>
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

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
              <span>Hier : {yestTherm > 0 ? `${yestTherm.toFixed(1)} kWh` : '—'}</span>
              <span>
                Gain air :{' '}
                {(
                  state.telemetry.dailyFreeAirKwh * state.tariff.currentPriceEurPerKwh
                ).toFixed(2)}{' '}
                €
              </span>
            </div>
          </div>
        </div>

        {/* KPI 3: Performance aujourd'hui (COP) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">
                Performance aujourd’hui (COP)
              </span>
              <Gauge className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[26px] 2xl:text-3xl font-mono font-semibold tabular-nums text-emerald-600">
                {dailyCop > 0 ? dailyCop.toFixed(2) : '—'}
              </span>
              {yestCop > 0 && (
                <span
                  className={`text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md ${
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
          </div>

          <svg viewBox="0 0 220 44" className="w-full h-11 overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id="dashCopGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
              </linearGradient>
            </defs>
            {copSpark.remainingLine && (
              <polyline
                points={copSpark.remainingLine}
                fill="none"
                stroke="#94A3B8"
                strokeOpacity="0.55"
                strokeWidth="2"
                strokeDasharray="4 3"
                strokeLinecap="round"
              />
            )}
            <polygon points={copSpark.elapsedArea} fill="url(#dashCopGrad)" />
            <polyline
              points={copSpark.elapsedLine}
              fill="none"
              stroke="#10B981"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle
              cx={copSpark.lastX}
              cy={copSpark.lastY}
              r="3"
              fill="#10B981"
              stroke="var(--chart-dot-stroke)"
              strokeWidth="1.2"
            />
          </svg>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
            <span>SCOP 14j : {state.telemetry.seasonalCop.toFixed(2)}</span>
            <span title="Écart entre température Départ et Retour d’eau (1 K = 1 °C d’écart)">
              ΔT : {state.telemetry.deltaTK.toFixed(1)} K
            </span>
          </div>
        </div>

        {/* KPI 4: Puissance active instantanée */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">
                Puissance active instantanée
              </span>
              <Activity className="w-4 h-4 text-sky-600 shrink-0" />
            </div>
            <div className="flex items-center justify-between gap-1.5 whitespace-nowrap">
              <div className="flex items-baseline">
                <span className="text-[26px] 2xl:text-3xl font-mono font-semibold tabular-nums text-sky-600">
                  {(state.telemetry.electricalPowerW / 1000).toFixed(2)}
                </span>
                <span className="text-sm font-mono font-medium text-sky-600 ml-0.5">kW</span>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
              <div className="flex items-baseline">
                <span className="text-[26px] 2xl:text-3xl font-mono font-semibold tabular-nums text-amber-600">
                  {(state.telemetry.thermalPowerW / 1000).toFixed(2)}
                </span>
                <span className="text-sm font-mono font-medium text-amber-600 ml-0.5">kW</span>
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono font-semibold tabular-nums text-emerald-600">
                COP instantané :{' '}
                {state.telemetry.instantCop > 0 ? state.telemetry.instantCop.toFixed(2) : '—'}
              </span>
              <span className="text-[11px] font-medium text-slate-700 truncate">
                {operationModeLabel(state.operationMode)}
              </span>
            </div>
          </div>

          <div className="space-y-1.5 py-1">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
              <span className="text-slate-500">
                Activité{' '}
                {observedMinutes > 0
                  ? `${activeDayPct}% (${activeHoursInt}h${String(activeMinsRem).padStart(2, '0')})`
                  : '—'}
              </span>
              <span
                title={pacHealth.title}
                className={`inline-flex items-center gap-1.5 font-sans font-semibold ${pacHealth.textCls}`}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${pacHealth.dotCls}`} />
                Santé PAC : {pacHealth.label}
              </span>
            </div>
            <svg viewBox="0 0 200 8" className="w-full h-2 rounded-full overflow-hidden" aria-hidden="true">
              <rect x={0} y={0} width={200} height={8} rx={4} fill="#E2E8F0" />
              <rect
                x={0}
                y={0}
                width={observedMinutes > 0 ? Math.max(activeDayPct > 0 ? 6 : 0, Math.min(200, activeDayPct * 2)) : 0}
                height={8}
                rx={4}
                fill={pacHealth.barHex}
              />
            </svg>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('mirror_wifi')}
            title="Ouvrir le diagnostic signal Wi-Fi"
            className="w-full pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 hover:opacity-85 transition-opacity"
          >
            <span className={`inline-flex items-center gap-1.5 font-sans font-semibold ${wifiTone.textCls}`}>
              <svg viewBox="0 0 20 14" className="w-4 h-3.5 shrink-0" aria-hidden="true">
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

      {/* Row 2: Essentiel des Zones + Chronologie + Quote-part & Recommandation */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 7 cols: Zones & Ballon ECS + Chronologie du jour */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Thermometer className="w-4 h-4 text-sky-600" />
                Essentiel des zones &amp; Ballon ECS aujourd’hui
              </h2>
            </div>
            <div className="flex items-center gap-3">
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
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Zone 1 */}
                <div
                  className={`border rounded-xl p-3.5 space-y-2.5 transition-colors ${
                    z1Active
                      ? 'bg-amber-50/40 border-amber-300'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {state.zone1.name}
                      </div>
                      <div className="text-[11px] text-slate-500">16 radiateurs</div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                        z1Active
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      <Flame className={`w-3 h-3 ${z1Active ? 'text-amber-600' : 'opacity-50'}`} />
                      {z1Active ? 'Chauffe active' : 'En veille'}
                    </span>
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                        {state.zone1.roomTemp.toFixed(1)} <span className="text-sm font-normal text-slate-500">°C</span>
                      </div>
                      <div className={`text-[11px] font-mono font-medium mt-0.5 ${z1Delta.cls}`}>
                        {z1Delta.text}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-[10px] font-sans text-slate-500">Départ eau</div>
                      <div className="text-xs font-semibold text-sky-600">
                        {state.zone1.flowTemp.toFixed(1)} °C
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums text-slate-500">
                    <div
                      className="inline-flex items-center gap-1"
                      title="Consigne verrouillée en lecture seule"
                    >
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        aria-label={`Baisser consigne ${state.zone1.name} (verrouillé)`}
                        className="w-6 h-6 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-semibold text-slate-900 px-0.5 whitespace-nowrap">
                        {state.zone1.targetRoomTemp.toFixed(1)} °C
                      </span>
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        aria-label={`Augmenter consigne ${state.zone1.name} (verrouillé)`}
                        className="w-6 h-6 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="whitespace-nowrap">Ret. {state.zone1.returnTemp.toFixed(1)}°</span>
                  </div>
                </div>

                {/* Zone 2 */}
                <div
                  className={`border rounded-xl p-3.5 space-y-2.5 transition-colors ${
                    z2Active
                      ? 'bg-amber-50/40 border-amber-300'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {state.zone2.name}
                      </div>
                      <div className="text-[11px] text-slate-500">1 radiateur</div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                        z2Active
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      <Flame className={`w-3 h-3 ${z2Active ? 'text-amber-600' : 'opacity-50'}`} />
                      {z2Active ? 'Chauffe active' : 'En veille'}
                    </span>
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                        {state.zone2.roomTemp.toFixed(1)} <span className="text-sm font-normal text-slate-500">°C</span>
                      </div>
                      <div className={`text-[11px] font-mono font-medium mt-0.5 ${z2Delta.cls}`}>
                        {z2Delta.text}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-[10px] font-sans text-slate-500">Départ eau</div>
                      <div className="text-xs font-semibold text-sky-600">
                        {state.zone2.flowTemp.toFixed(1)} °C
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums text-slate-500">
                    <div
                      className="inline-flex items-center gap-1"
                      title="Consigne verrouillée en lecture seule"
                    >
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        aria-label={`Baisser consigne ${state.zone2.name} (verrouillé)`}
                        className="w-6 h-6 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-semibold text-slate-900 px-0.5 whitespace-nowrap">
                        {state.zone2.targetRoomTemp.toFixed(1)} °C
                      </span>
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        aria-label={`Augmenter consigne ${state.zone2.name} (verrouillé)`}
                        className="w-6 h-6 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="whitespace-nowrap">Ret. {state.zone2.returnTemp.toFixed(1)}°</span>
                  </div>
                </div>

                {/* Eau Chaude Sanitaire */}
                <div
                  className={`border rounded-xl p-3.5 space-y-2.5 transition-colors ${
                    dhwActive
                      ? 'bg-amber-50/40 border-amber-300'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 flex items-center gap-1 truncate">
                        <Droplets className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        Eau Chaude Sanitaire
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Ballon {state.dhw.tankVolumeLiters} L · {state.dhw.mode === 'eco' ? 'Éco' : 'Normal'}
                      </div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${
                        dhwActive
                          ? 'bg-amber-100 text-amber-900'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      <Flame className={`w-3 h-3 ${dhwActive ? 'text-amber-600' : 'opacity-50'}`} />
                      {dhwActive ? 'Chauffe active' : 'En veille'}
                    </span>
                  </div>

                  <div className="flex items-end justify-between gap-2">
                    <div>
                      <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                        {state.dhw.tankTemp.toFixed(1)} <span className="text-sm font-normal text-slate-500">°C</span>
                      </div>
                      <div className={`text-[11px] font-mono font-medium mt-0.5 ${dhwDelta.cls}`}>
                        {dhwDelta.text}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <div className="text-[10px] font-sans text-slate-500">Boost</div>
                      <div className="text-xs font-semibold text-slate-700">
                        {state.dhw.forcedBoost ? 'Actif' : 'Auto'}
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-1.5 text-[11px] font-mono tabular-nums text-slate-500">
                    <div
                      className="inline-flex items-center gap-1"
                      title="Consigne ECS verrouillée en lecture seule"
                    >
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        aria-label="Baisser consigne ballon ECS (verrouillé)"
                        className="w-6 h-6 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="font-semibold text-slate-900 px-0.5 whitespace-nowrap">
                        {state.dhw.targetTankTemp.toFixed(0)} °C
                      </span>
                      <button
                        type="button"
                        disabled
                        aria-disabled="true"
                        aria-label="Augmenter consigne ballon ECS (verrouillé)"
                        className="w-6 h-6 inline-flex items-center justify-center rounded border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <span className="whitespace-nowrap">{dhwActive ? 'Charge ECS' : 'Maintien'}</span>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Mini timeline 00h -> now */}
          <div className="pt-2 border-t border-slate-100 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800">
                Chronologie du jour (00h00 → maintenant)
              </span>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                {(['heating_z1', 'heating_z2', 'heating_both', 'dhw', 'idle'] as ZoneStatRegime[]).map(
                  (r) => (
                    <span key={r} className="inline-flex items-center gap-1">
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
                  viewBox="0 0 800 28"
                  className="w-full h-7 rounded-md overflow-hidden border border-slate-200 bg-slate-100"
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
                          height={28}
                          fill={REGIME_COLORS[seg.regime]?.hex ?? '#CBD5E1'}
                        />
                      );
                    });
                  })()}
                </svg>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>{timeline[0].startLabel}</span>
                  <span>{timeline[Math.floor(timeline.length / 2)]?.startLabel ?? ''}</span>
                  <span>{timeline[timeline.length - 1].endLabel}</span>
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 py-2">
                Chronologie disponible après réception des premiers intervalles du jour.
              </div>
            )}
          </div>
        </div>

        {/* Right 5 cols: Quote-part Donut + Best Optimization Insight */}
        <div className="xl:col-span-5 space-y-4">
          {/* Quote-part Compact Card */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <PieChart className="w-4 h-4 text-sky-600" />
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

            <div className="flex flex-col sm:flex-row items-center gap-5">
              {/* Compact Donut */}
              <svg viewBox="0 0 140 140" className="w-32 h-32 shrink-0" role="img" aria-label="Quote-part du jour">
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

              <div className="flex-1 w-full space-y-2 text-xs">
                {pieSlices.map((s) => {
                  const pct = totalPieKwh > 0.01 ? (s.kwh / totalPieKwh) * 100 : 0;
                  return (
                    <div
                      key={s.regime}
                      className="flex items-center justify-between gap-2 font-mono tabular-nums"
                    >
                      <span className="inline-flex items-center gap-1.5 font-sans text-slate-700 truncate">
                        <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${s.dot}`} />
                        {s.label}
                      </span>
                      <span className="text-slate-900 font-semibold whitespace-nowrap">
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
            className="w-full bg-white border border-slate-200 hover:border-sky-300 rounded-xl p-4 sm:p-5 flex items-center justify-between gap-3 text-left transition-colors group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-9 h-9 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
                <Compass className="w-4 h-4 text-emerald-600" />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  Scénarios, réglages &amp; pistes d’économies
                </div>
                <div className="text-xs text-slate-500 truncate">
                  Simuler vos consignes et comparer l’impact €/jour
                </div>
              </div>
            </div>
            <ArrowRight className="w-4 h-4 text-sky-700 shrink-0 transition-transform group-hover:translate-x-0.5" />
          </button>
        </div>
      </div>

      {/* Row 3: Suivi en temps réel · Puissance électrique & thermique */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Activity className="w-4 h-4 text-sky-600" />
              Suivi en temps réel · Puissance électrique &amp; thermique
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Échantillonnage continu toutes les {state.connection.pollingIntervalSec} secondes ·{' '}
              {state.tariff.plan === 'base'
                ? `Tarif Base (${state.tariff.basePriceEur.toFixed(4)} €/kWh)`
                : 'Les zones bleutées indiquent les Heures Creuses'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('realtime')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
          >
            Ouvrir Temps réel
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <RealtimePowerChart samples={state.realtimeSeries} />
      </div>

      {/* Row 4: Température extérieure (Aujourd'hui vs Hier) + Synthèse Suivi PAC & Économies N-1 */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Température extérieure : Aujourd'hui vs Hier */}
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

          const allVals = [...todayVals, ...yestVals, state.telemetry.outdoorTemp];
          const rawMin = allVals.length > 0 ? Math.min(...allVals) : 0;
          const rawMax = allVals.length > 0 ? Math.max(...allVals) : 10;
          const yMin = Math.floor(rawMin - 1);
          const yMax = Math.max(yMin + 4, Math.ceil(rawMax + 1));
          const yMid = Math.round((yMin + yMax) / 2);

          const svgW = 520;
          const svgH = 148;
          const padL = 36;
          const padR = 12;
          const padT = 12;
          const padB = 24;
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
          const lastTodayPt = todayRuns.length > 0 ? todayRuns[todayRuns.length - 1].pts.slice(-1)[0] : null;

          const activeHour = hoveredOutHour;
          const activeTodayVal = activeHour !== null ? todayOut24[activeHour] : null;
          const activeYestVal = activeHour !== null ? yestOut24[activeHour] : null;
          const activeHourDelta =
            activeTodayVal !== null && activeYestVal !== null
              ? activeTodayVal - activeYestVal
              : null;

          return (
            <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-500 shrink-0" />
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                        <Thermometer className="w-4 h-4 text-sky-600" />
                        Température extérieure · Aujourd’hui vs Hier
                      </h2>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600 shrink-0">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0.5 bg-sky-500 rounded-full" />
                      Aujourd’hui
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 h-0 border-t-2 border-dashed border-slate-400" />
                      Hier
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-0.5">
                    <div className="text-[11px] font-semibold text-slate-500">Actuelle</div>
                    <div className="text-xl font-mono font-semibold tabular-nums text-sky-600">
                      {state.telemetry.outdoorTemp.toFixed(1)} °C
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {deltaNowVsYest !== null
                        ? `${deltaNowVsYest >= 0 ? '+' : ''}${deltaNowVsYest.toFixed(1)}° vs hier ${String(currentParisHour).padStart(2, '0')}h`
                        : 'En direct'}
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-0.5">
                    <div className="text-[11px] font-semibold text-slate-500">Moy. aujourd’hui</div>
                    <div className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                      {todayAvg.toFixed(1)} °C
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {todayMin.toFixed(1)}° / {todayMax.toFixed(1)}°
                    </div>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-0.5">
                    <div className="text-[11px] font-semibold text-slate-500">Moy. hier</div>
                    <div className="text-xl font-mono font-semibold tabular-nums text-slate-600">
                      {yestAvg !== null ? `${yestAvg.toFixed(1)} °C` : '—'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">
                      {yestMin !== null && yestMax !== null
                        ? `${yestMin.toFixed(1)}° / ${yestMax.toFixed(1)}°`
                        : 'Indisponible'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="h-5 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                    {activeHour !== null ? (
                      <>
                        <span className="font-semibold text-slate-800">
                          {String(activeHour).padStart(2, '0')}h00 :{' '}
                          <span className="text-sky-600">
                            Auj. {activeTodayVal !== null ? `${activeTodayVal.toFixed(1)} °C` : '—'}
                          </span>
                          {' · '}
                          <span className="text-slate-500">
                            Hier {activeYestVal !== null ? `${activeYestVal.toFixed(1)} °C` : '—'}
                          </span>
                        </span>
                        {activeHourDelta !== null && (
                          <span
                            className={
                              activeHourDelta >= 0 ? 'text-amber-600 font-semibold' : 'text-sky-600 font-semibold'
                            }
                          >
                            {activeHourDelta >= 0 ? '+' : ''}
                            {activeHourDelta.toFixed(1)} °C vs hier
                          </span>
                        )}
                      </>
                    ) : (
                      <span>Survolez ou touchez une heure pour comparer aujourd’hui et hier</span>
                    )}
                  </div>

                  <svg
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="w-full h-36 select-none overflow-visible"
                    role="img"
                    aria-label="Comparaison des températures extérieures aujourd’hui et hier"
                    onMouseLeave={() => setHoveredOutHour(null)}
                  >
                    <defs>
                      <linearGradient id="dashOutTodayGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.24" />
                        <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
                      </linearGradient>
                    </defs>

                    {/* Horizontal temperature grid lines */}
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
                            x={padL - 6}
                            y={y + 3.5}
                            textAnchor="end"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {tVal}°
                          </text>
                        </g>
                      );
                    })}

                    {/* 0°C freezing line if inside range */}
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

                    {/* X axis hour labels */}
                    {[0, 6, 12, 18, 23].map((hTick) => (
                      <text
                        key={hTick}
                        x={xForHour(hTick)}
                        y={svgH - 4}
                        textAnchor={hTick === 0 ? 'start' : hTick === 23 ? 'end' : 'middle'}
                        className="fill-slate-400 text-[10px] font-mono"
                      >
                        {String(hTick).padStart(2, '0')}h
                      </text>
                    ))}

                    {/* Current hour marker */}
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

                    {/* Yesterday curve (full 24h dashed grey) */}
                    {yestRuns.map((run, idx) => (
                      <polyline
                        key={`y-${idx}`}
                        points={run.line}
                        fill="none"
                        stroke="#94A3B8"
                        strokeWidth="1.9"
                        strokeDasharray="4 3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}

                    {/* Today curve + area */}
                    {todayRuns.map((run, idx) => (
                      <g key={`t-${idx}`}>
                        <polygon points={run.area} fill="url(#dashOutTodayGrad)" />
                        <polyline
                          points={run.line}
                          fill="none"
                          stroke="#0EA5E9"
                          strokeWidth="2.4"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </g>
                    ))}

                    {/* Live dot on current hour */}
                    {lastTodayPt && activeHour === null && (
                      <circle
                        cx={lastTodayPt.x}
                        cy={lastTodayPt.y}
                        r="3.5"
                        fill="#0EA5E9"
                        stroke="var(--chart-dot-stroke)"
                        strokeWidth="1.4"
                      />
                    )}

                    {/* Active hover indicator */}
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
                        {activeYestVal !== null && (
                          <circle
                            cx={xForHour(activeHour)}
                            cy={yForTemp(activeYestVal)}
                            r="3.5"
                            fill="#94A3B8"
                            stroke="var(--chart-dot-stroke)"
                            strokeWidth="1.3"
                          />
                        )}
                        {activeTodayVal !== null && (
                          <circle
                            cx={xForHour(activeHour)}
                            cy={yForTemp(activeTodayVal)}
                            r="4"
                            fill="#0EA5E9"
                            stroke="var(--chart-dot-stroke)"
                            strokeWidth="1.5"
                          />
                        )}
                      </g>
                    )}

                    {/* Hover/touch hit zones for all 24 hours */}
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
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-600 font-mono tabular-nums">
                  {yestAvg !== null
                    ? `Écart moyen : ${todayAvg - yestAvg >= 0 ? '+' : ''}${(todayAvg - yestAvg).toFixed(1)} °C vs hier`
                    : 'Comparaison complète dès réception de la journée J-1'}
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

        {/* Synthèse Suivi PAC & Économies N-1 */}
        {(() => {
          const { kpi, last } = suiviModel;
          const totalPacKwh = suiviModel.days.reduce(
            (acc, d) => acc + (d.entry.pac_conso ?? 0),
            0
          );
          const totalEdfEur = suiviModel.days.reduce(
            (acc, d) => acc + (d.depense ?? 0),
            0
          );
          const ecoPositive = (kpi.eco_cumul ?? 0) >= 0;
          const mois = kpi.mois;

          return (
            <div className="xl:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                        <BarChart3 className="w-4 h-4 text-emerald-600" />
                        Suivi PAC &amp; Économies N-1
                      </h2>
                      <p className="text-xs text-slate-500">
                        {entriesCount} journée(s) suivie(s) · Tarif Base{' '}
                        {suiviModel.params.pe.toFixed(4)} €/kWh
                        {cloudConnected && cloudUserEmail ? ` · Cloud ${cloudUserEmail}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => onNavigate('suivi_entry')}
                      className="text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                    >
                      Saisie J-1
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('suivi_dashboard')}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                    >
                      Ouvrir Suivi N-1
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {cloudConfigured &&
                  !cloudConnected &&
                  onConnectCloud &&
                  (!hasN1Ref || (latestEntryDate && latestEntryDate <= '2026-11-18')) && (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                      <span className="leading-snug">
                        Données locales au <strong>{latestEntryDate ? fmtDateFr(latestEntryDate) : '18/11/2026'}</strong> · récupérez vos relevés à jour via Google Firebase.
                      </span>
                      <button
                        type="button"
                        disabled={cloudSyncing}
                        onClick={() => void onConnectCloud()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                      >
                        {cloudSyncing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Cloud className="w-3.5 h-3.5" />
                        )}
                        Synchroniser Google
                      </button>
                    </div>
                  )}

                {cloudError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">
                    {cloudError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* KPI 1: Économie cumulée vs N-1 ou Total PAC */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {hasN1Ref ? 'Économie cumulée N-1' : 'Dépense PAC cumulée'}
                    </div>
                    <div
                      className={`text-xl font-mono font-semibold tabular-nums ${
                        hasN1Ref
                          ? ecoPositive
                            ? 'text-emerald-600'
                            : 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {hasN1Ref
                        ? `${frNum(kpi.eco_cumul, 0, true)} €`
                        : `${frNum(totalEdfEur, 0)} €`}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {hasN1Ref
                        ? kpi.benef_cumul !== null
                          ? `${frNum(kpi.benef_cumul * 100, 1, true)} % vs N-1`
                          : 'En attente de relevés'
                        : `${frNum(totalPacKwh, 0)} kWh PAC`}
                    </div>
                  </div>

                  {/* KPI 2: COP moyen réel saison */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">
                      COP moyen réel
                    </div>
                    <div className="text-xl font-mono font-semibold tabular-nums text-sky-600">
                      {kpi.cop_moyen !== null ? frNum(kpi.cop_moyen, 2) : '—'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      Cible {kpi.cop_cible.toFixed(1)} · Seuil {kpi.cop_rentab.toFixed(2)}
                    </div>
                  </div>

                  {/* KPI 3: Mois en cours */}
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {mois ? `Mois ${mois.label}` : 'Dernier mois'}
                    </div>
                    <div className="text-xl font-mono font-semibold tabular-nums text-slate-900">
                      {mois ? `${frNum(mois.reel, 0)} €` : '—'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {mois
                        ? hasN1Ref && mois.eco !== null
                          ? `${frNum(mois.eco, 0, true)} € (${mois.jours} j)`
                          : `${mois.jours}/${mois.jours_mois} j saisis`
                        : 'Aucune saisie'}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                {last ? (
                  <div className="flex flex-wrap items-center gap-2 text-slate-600 font-mono tabular-nums">
                    <span className="font-sans font-semibold text-slate-800">
                      Dernier relevé ({fmtDateFr(last.date)}) :
                    </span>
                    <span>
                      {last.entry.temp !== null ? `${frNum(last.entry.temp, 1)} °C` : '—'} ·{' '}
                      {last.depense !== null ? `${frNum(last.depense, 2)} €` : '—'}
                    </span>
                    {last.verdict && (
                      <span
                        className={`font-sans text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                          last.verdict === "Moins cher que d'habitude"
                            ? 'bg-emerald-100 text-emerald-800'
                            : last.verdict === "Plus cher que d'habitude"
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {last.verdict}
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-slate-500">
                    Aucune journée saisie dans le journal pour l’instant.
                  </span>
                )}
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
      </div>
    </div>
  );
}
