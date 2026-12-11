import { useMemo } from 'react';
import {
  Activity,
  ArrowRight,
  Compass,
  Droplets,
  Flame,
  Gauge,
  PieChart,
  Thermometer,
  TrendingDown,
  Zap,
} from 'lucide-react';
import type { EcodanState, ZoneStatRegime } from '../shared/types.ts';
import {
  DEFAULT_BASELINE_PROFILE,
  DEFAULT_CUSTOM_PROFILE,
  buildOptimizerCalibration,
  buildPresetScenarios,
  inferBaselineProfileFromMirror,
} from '../../server/optimizerEngine.ts';

export type DashboardTargetTab =
  | 'realtime'
  | 'zone_stats'
  | 'optimizer'
  | 'curve'
  | 'history'
  | 'connection';

interface DashboardViewProps {
  state: EcodanState;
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

function buildSparklinePaths(values: number[], w: number, h: number): { line: string; area: string } {
  const clean = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = Math.max(0.2, max - min);
  const padY = 4;
  const plotH = h - padY * 2;
  const pts = clean.map((v, i) => {
    const x = (i / Math.max(1, clean.length - 1)) * w;
    const y = padY + plotH - ((v - min) / span) * plotH;
    return { x, y };
  });
  const line = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const area = `0,${h} ${line} ${w},${h}`;
  return { line, area };
}

export function DashboardView({ state, onNavigate }: DashboardViewProps) {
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

  // Sparkline data from real telemetry series (or hourly fallback)
  const copSeries = useMemo(() => {
    const rt = state.realtimeSeries.map((s) => s.cop).filter((c) => c > 0);
    if (rt.length >= 4) return rt.slice(-20);
    const hr = state.hourlyHistory.map((h) => h.avgCop).filter((c) => c > 0);
    return hr.length >= 2 ? hr : [dailyCop, dailyCop];
  }, [state.realtimeSeries, state.hourlyHistory, dailyCop]);

  const thermalSeries = useMemo(() => {
    const rt = state.realtimeSeries.map((s) => s.thermalKw);
    if (rt.length >= 4 && rt.some((v) => v > 0)) return rt.slice(-20);
    const hr = state.hourlyHistory.map((h) => h.thermalKwh);
    return hr.length >= 2 ? hr : [0, state.telemetry.thermalPowerW / 1000];
  }, [state.realtimeSeries, state.hourlyHistory, state.telemetry.thermalPowerW]);

  const copSpark = buildSparklinePaths(copSeries, 220, 44);
  const thermSpark = buildSparklinePaths(thermalSeries, 220, 44);

  const hourlyBars = useMemo(() => {
    if (state.hourlyHistory.length > 0) {
      return state.hourlyHistory.slice(-24).map((h) => h.elecPeakKwh + h.elecOffPeakKwh);
    }
    return new Array<number>(24).fill(0);
  }, [state.hourlyHistory]);
  const maxBarKwh = Math.max(0.4, ...hourlyBars);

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

  // Quick best scenario recommendation from live optimizerEngine
  const topSavings = useMemo(() => {
    const baseline =
      inferBaselineProfileFromMirror(state, DEFAULT_BASELINE_PROFILE) ?? DEFAULT_BASELINE_PROFILE;
    const cal = buildOptimizerCalibration({
      state,
      baseMode: state.yesterdayZoneStats ? 'yesterday' : 'today',
    });
    const list = buildPresetScenarios({
      baselineProfile: baseline,
      customProfile: DEFAULT_CUSTOM_PROFILE,
      calibration: cal,
      tariff: state.tariff,
    });
    const best = list
      .filter((s) => s.id !== 'baseline' && s.id !== 'custom')
      .sort((a, b) => a.deltaCostEur - b.deltaCostEur)[0];
    return best ?? null;
  }, [state]);

  const timeline = todayStats?.timeline ?? [];
  const totalTimelineMin = Math.max(
    1,
    timeline.reduce((a, s) => a + Math.max(1, s.minutes), 0)
  );

  return (
    <div className="space-y-6">
      {/* Row 1: 4 Visual Overview KPI Cards (matching mockup architecture) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* KPI 1: Performance globale (COP) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">
                Performance globale (COP)
              </span>
              <Gauge className="w-4 h-4 text-emerald-600 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-3xl font-mono font-semibold tabular-nums text-emerald-600">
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
            <polygon points={copSpark.area} fill="url(#dashCopGrad)" />
            <polyline
              points={copSpark.line}
              fill="none"
              stroke="#10B981"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
            <span>SCOP 14j : {state.telemetry.seasonalCop.toFixed(2)}</span>
            <span>ΔT : {state.telemetry.deltaTK.toFixed(1)} K</span>
          </div>
        </div>

        {/* KPI 2: Consommation aujourd'hui */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">
                Consommation aujourd’hui
              </span>
              <Zap className="w-4 h-4 text-sky-600 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <span className="text-3xl font-mono font-semibold tabular-nums text-sky-600">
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
              const h = Math.max(2, (val / maxBarKwh) * 36);
              const isActive = val > 0.05;
              return (
                <rect
                  key={idx}
                  x={x}
                  y={38 - h}
                  width={barW}
                  height={h}
                  rx={1.5}
                  fill={isActive ? '#0284C7' : '#CBD5E1'}
                  opacity={isActive ? 0.9 : 0.45}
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

        {/* KPI 3: Production thermique */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-500">Production thermique</span>
              <Flame className="w-4 h-4 text-amber-600 shrink-0" />
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <span className="text-3xl font-mono font-semibold tabular-nums text-amber-600">
                  {state.telemetry.dailyThermalKwh.toFixed(1)}
                </span>
                <span className="text-sm font-mono font-medium text-amber-600 ml-1">kWh</span>
              </div>
              <span className="text-base font-mono font-semibold tabular-nums text-slate-900">
                {(state.telemetry.thermalPowerW / 1000).toFixed(2)} kW
              </span>
            </div>
            <div className="text-[11px] font-mono text-amber-700 font-medium">
              Chaleur gratuite air : {state.telemetry.dailyFreeAirKwh.toFixed(1)} kWh ({freeAirPct}%)
            </div>
          </div>

          <svg viewBox="0 0 220 44" className="w-full h-11 overflow-visible" aria-hidden="true">
            <defs>
              <linearGradient id="dashThermGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
              </linearGradient>
            </defs>
            <polygon points={thermSpark.area} fill="url(#dashThermGrad)" />
            <polyline
              points={thermSpark.line}
              fill="none"
              stroke="#F59E0B"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
            <span>T° ext : {state.telemetry.outdoorTemp.toFixed(1)} °C</span>
            <span>Ballon ECS : {state.dhw.tankTemp.toFixed(1)} °C</span>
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
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-2xl sm:text-3xl font-mono font-semibold tabular-nums text-sky-600">
                {state.telemetry.electricalPowerW} W
              </span>
              <span className="text-base font-mono font-semibold tabular-nums text-amber-600">
                {(state.telemetry.thermalPowerW / 1000).toFixed(2)} kW th.
              </span>
            </div>
            <div className="text-xs font-medium text-slate-800">
              {operationModeLabel(state.operationMode)}
            </div>
          </div>

          <div className="space-y-1.5 py-1">
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500">
              <span>Modulation {state.telemetry.compressorModulationPct}%</span>
              <span>Inverter {state.telemetry.compressorFreqHz} Hz</span>
            </div>
            <svg viewBox="0 0 200 8" className="w-full h-2 rounded-full overflow-hidden" aria-hidden="true">
              <rect x={0} y={0} width={200} height={8} rx={4} fill="#E2E8F0" />
              <rect
                x={0}
                y={0}
                width={Math.max(8, Math.min(200, state.telemetry.compressorModulationPct * 2))}
                height={8}
                rx={4}
                fill="#0284C7"
              />
            </svg>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
            <span>Départ {state.zone1.flowTemp.toFixed(1)} °C</span>
            <span>
              {state.telemetry.waterPressureBar
                ? `${state.telemetry.primaryFlowLpm.toFixed(1)} L/m · ${state.telemetry.waterPressureBar.toFixed(1)} bar`
                : `Retour ${state.zone1.returnTemp.toFixed(1)} °C`}
            </span>
          </div>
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
                Essentiel des zones &amp; Ballon ECS
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Températures mesurées, consignes actives et suivi depuis 00h00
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

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                    <span>Consigne <strong className="text-slate-900">{state.zone1.targetRoomTemp.toFixed(1)} °C</strong></span>
                    <span>Ret. {state.zone1.returnTemp.toFixed(1)}°</span>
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

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                    <span>Consigne <strong className="text-slate-900">{state.zone2.targetRoomTemp.toFixed(1)} °C</strong></span>
                    <span>Ret. {state.zone2.returnTemp.toFixed(1)}°</span>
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

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-500">
                    <span>Consigne <strong className="text-slate-900">{state.dhw.targetTankTemp.toFixed(0)} °C</strong></span>
                    <span>{dhwActive ? 'Charge ECS' : 'Maintien'}</span>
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

          {/* Best Setpoint Optimization Shortcut Card */}
          {topSavings && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Compass className="w-4 h-4 text-emerald-600" />
                  Piste d’économie identifiée
                </h3>
                <button
                  type="button"
                  onClick={() => onNavigate('optimizer')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline whitespace-nowrap"
                >
                  Simuler réglages
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {topSavings.name}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 line-clamp-2">
                    {topSavings.advice}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-700">
                    <TrendingDown className="w-3.5 h-3.5" />
                    {topSavings.deltaCostEur <= -0.02
                      ? `${Math.abs(topSavings.deltaCostEur).toFixed(2)} €/j`
                      : 'Optimisé'}
                  </div>
                  {topSavings.heatingSeasonSavingsEur >= 5 && (
                    <div className="text-[11px] text-slate-500">
                      ~{topSavings.heatingSeasonSavingsEur.toFixed(0)} €/saison
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
