import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  CheckCircle2,
  Compass,
  Flame,
  Info,
  Layers,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sliders,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  DayZoneArchive,
  EcodanState,
  SetpointProfile,
  VirtualScenarioResult,
} from '../shared/types.ts';
import {
  DEFAULT_BASELINE_PROFILE,
  DEFAULT_CUSTOM_PROFILE,
  buildAnticipationInsights,
  buildOptimizerCalibration,
  buildPresetScenarios,
  formatHourHalf,
  inferBaselineProfileFromMirror,
  summarizeConsolidatedRegimes,
  type OptimizerBaseMode,
} from '../../server/optimizerEngine.ts';

interface SetpointSimulatorViewProps {
  state: EcodanState;
  onFetchHistory?: (days?: number) => Promise<DayZoneArchive[]>;
}

const BASELINE_STORAGE_KEY = 'ecodan_optimizer_baseline_v2';
const BASELINE_MANUAL_KEY = 'ecodan_optimizer_baseline_manual_v2';
const CUSTOM_STORAGE_KEY = 'ecodan_optimizer_custom_v2';

function loadStoredProfile(key: string, fallback: SetpointProfile): SetpointProfile {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SetpointProfile>;
    if (
      typeof parsed.z1DayTemp === 'number' &&
      typeof parsed.z1NightTemp === 'number' &&
      typeof parsed.z2DayTemp === 'number' &&
      typeof parsed.z2NightTemp === 'number'
    ) {
      return {
        z1DayTemp: parsed.z1DayTemp,
        z1NightTemp: parsed.z1NightTemp,
        z2DayTemp: parsed.z2DayTemp,
        z2NightTemp: parsed.z2NightTemp,
        dayStartHour:
          typeof parsed.dayStartHour === 'number' ? parsed.dayStartHour : fallback.dayStartHour,
        z2DayStartHour:
          typeof parsed.z2DayStartHour === 'number'
            ? parsed.z2DayStartHour
            : fallback.z2DayStartHour,
        nightStartHour:
          typeof parsed.nightStartHour === 'number'
            ? parsed.nightStartHour
            : fallback.nightStartHour,
      };
    }
  } catch {
    // ignore
  }
  return fallback;
}

function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} min`;
  return `${h}h ${String(rem).padStart(2, '0')}m`;
}

function TempStepper({
  label,
  value,
  min = 15,
  max = 25,
  step = 0.5,
  suffix = '°C',
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  onChange: (next: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
      <span className="text-[11px] font-semibold text-slate-600">{label}</span>
      <div className="flex items-center justify-between gap-1.5">
        <button
          type="button"
          onClick={() => onChange(Math.max(min, Math.round((value - step) * 10) / 10))}
          disabled={value <= min}
          aria-label={`Diminuer ${label}`}
          className="w-8 h-8 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className="text-center font-mono text-sm font-semibold tabular-nums text-slate-900">
          {suffix === 'h'
            ? formatHourHalf(value)
            : `${step < 1 ? value.toFixed(1) : String(value).padStart(2, '0')} ${suffix}`}
        </span>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, Math.round((value + step) * 10) / 10))}
          disabled={value >= max}
          aria-label={`Augmenter ${label}`}
          className="w-8 h-8 inline-flex items-center justify-center rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40"
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function SetpointSimulatorView({ state, onFetchHistory }: SetpointSimulatorViewProps) {
  const [baseMode, setBaseMode] = useState<OptimizerBaseMode>('yesterday');
  const [weekHistory, setWeekHistory] = useState<DayZoneArchive[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [baselineProfile, setBaselineProfile] = useState<SetpointProfile>(() =>
    loadStoredProfile(BASELINE_STORAGE_KEY, DEFAULT_BASELINE_PROFILE)
  );
  const [baselineManual, setBaselineManual] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(BASELINE_MANUAL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [customProfile, setCustomProfile] = useState<SetpointProfile>(() =>
    loadStoredProfile(CUSTOM_STORAGE_KEY, DEFAULT_CUSTOM_PROFILE)
  );
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>('z2_always_21');
  const [hoverHourIdx, setHoverHourIdx] = useState<number | null>(null);
  const [editBaselineOpen, setEditBaselineOpen] = useState(false);

  const observedMelcloudBaseline = useMemo(
    () => inferBaselineProfileFromMirror(state, DEFAULT_BASELINE_PROFILE),
    [state]
  );

  useEffect(() => {
    if (!baselineManual && observedMelcloudBaseline) {
      setBaselineProfile(observedMelcloudBaseline);
    }
  }, [baselineManual, observedMelcloudBaseline]);

  useEffect(() => {
    try {
      window.localStorage.setItem(BASELINE_STORAGE_KEY, JSON.stringify(baselineProfile));
      window.localStorage.setItem(BASELINE_MANUAL_KEY, baselineManual ? '1' : '0');
    } catch {
      // ignore
    }
  }, [baselineProfile, baselineManual]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CUSTOM_STORAGE_KEY, JSON.stringify(customProfile));
    } catch {
      // ignore
    }
  }, [customProfile]);

  const tariffKey = `${state.tariff.plan}|${state.tariff.basePriceEur}|${state.tariff.hpPriceEur}|${state.tariff.hcPriceEur}|${state.connection.source}`;

  useEffect(() => {
    if (!onFetchHistory) return;
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    onFetchHistory(7)
      .then((days) => {
        if (!cancelled) setWeekHistory(days);
      })
      .catch((err) => {
        if (!cancelled) {
          setHistoryError(
            err instanceof Error ? err.message : 'Chargement multi-jours indisponible.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onFetchHistory, tariffKey, refreshNonce]);

  const consolidated = useMemo(() => {
    if (baseMode === 'week_avg' && weekHistory && weekHistory.length > 0) {
      return summarizeConsolidatedRegimes(weekHistory.map((d) => d.zoneStats));
    }
    if (baseMode === 'today') {
      return summarizeConsolidatedRegimes([state.zoneStats]);
    }
    return summarizeConsolidatedRegimes([state.yesterdayZoneStats ?? state.zoneStats]);
  }, [baseMode, weekHistory, state.zoneStats, state.yesterdayZoneStats]);

  const calibration = useMemo(
    () =>
      buildOptimizerCalibration({
        state,
        weekHistory,
        baseMode,
      }),
    [state, weekHistory, baseMode]
  );

  const scenarios: VirtualScenarioResult[] = useMemo(
    () =>
      buildPresetScenarios({
        baselineProfile,
        customProfile,
        calibration,
        tariff: state.tariff,
      }),
    [baselineProfile, customProfile, calibration, state.tariff]
  );

  const baselineScenario = scenarios[0];
  const selectedScenario =
    scenarios.find((s) => s.id === selectedScenarioId) ?? scenarios[2] ?? baselineScenario;

  const insights = useMemo(
    () =>
      buildAnticipationInsights({
        calibration,
        scenarios,
        baselineProfile,
        tariff: state.tariff,
        summary: consolidated,
      }),
    [calibration, scenarios, baselineProfile, state.tariff, consolidated]
  );

  const maxChartKwh = Math.max(
    0.5,
    ...selectedScenario.hourlyComparison.map((p) =>
      Math.max(p.baselineElecKwh, p.scenarioElecKwh)
    )
  );
  const inspectedHour =
    selectedScenario.hourlyComparison[
      hoverHourIdx !== null ? hoverHourIdx : 7
    ] ?? selectedScenario.hourlyComparison[0];

  const totalRegimeKwh = Math.max(
    0.01,
    (consolidated?.z1ElecKwh ?? 0) +
      (consolidated?.z2ElecKwh ?? 0) +
      (consolidated?.bothElecKwh ?? 0) +
      (consolidated?.dhwElecKwh ?? 0)
  );

  return (
    <div className="space-y-6">
      {/* Top Header: Calibration Status & Period Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                <Compass className="w-4 h-4 text-sky-600" />
                Suivi consolidé &amp; Simulateur de consignes
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] font-medium rounded-md border bg-emerald-50 text-emerald-800 border-emerald-200">
                <Sparkles className="w-3 h-3" />
                {calibration.sourceLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              Comparez la consommation réelle par régime (Z1, Z2, Z1+2, ECS) avec des réglages
              virtuels calibrés en continu sur vos relevés MELCloud.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'today', label: 'Aujourd’hui' },
                  { id: 'yesterday', label: 'Hier (24h)' },
                  { id: 'week_avg', label: 'Moyenne 7 jours' },
                ] as Array<{ id: OptimizerBaseMode; label: string }>
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setBaseMode(m.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    baseMode === m.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {onFetchHistory && (
              <button
                type="button"
                onClick={() => setRefreshNonce((n) => n + 1)}
                disabled={historyLoading}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {historyLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Recalibrer
              </button>
            )}
          </div>
        </div>

        {historyError && (
          <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            Calibration multi-jours partielle ({historyError}) · repli sur les relevés du jour/hier.
          </div>
        )}

        {/* Consolidated 4-Regime Consumption Breakdown */}
        {consolidated && (
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-500" />
                Répartition mesurée ({calibration.baseLabel})
              </span>
              <span className="font-mono tabular-nums text-slate-600">
                Total {consolidated.totalElecKwh.toFixed(1)} kWh él. ·{' '}
                {consolidated.totalCostEur.toFixed(2)} € · COP {consolidated.avgCop.toFixed(2)} ·
                T° ext {calibration.outdoorAvg.toFixed(1)} °C
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {[
                {
                  title: 'Zone 1 seule · Maison',
                  kwh: consolidated.z1ElecKwh,
                  min: consolidated.z1Min,
                  cost: consolidated.z1CostEur,
                  dot: 'bg-sky-600',
                  accent: 'text-sky-700',
                },
                {
                  title: 'Zone 2 seule · Salon Suz',
                  kwh: consolidated.z2ElecKwh,
                  min: consolidated.z2Min,
                  cost: consolidated.z2CostEur,
                  dot: 'bg-amber-500',
                  accent: 'text-amber-700',
                },
                {
                  title: 'Zones 1 + 2 simultanées',
                  kwh: consolidated.bothElecKwh,
                  min: consolidated.bothMin,
                  cost: consolidated.bothCostEur,
                  dot: 'bg-violet-600',
                  accent: 'text-violet-700',
                },
                {
                  title: 'ECS (Ballon 300 L)',
                  kwh: consolidated.dhwElecKwh,
                  min: consolidated.dhwMin,
                  cost: consolidated.dhwCostEur,
                  dot: 'bg-emerald-600',
                  accent: 'text-emerald-700',
                },
              ].map((card) => {
                const pct = (card.kwh / totalRegimeKwh) * 100;
                return (
                  <div
                    key={card.title}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 truncate">
                        <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${card.dot}`} />
                        {card.title}
                      </span>
                      <span className={`text-xs font-mono font-semibold tabular-nums ${card.accent}`}>
                        {pct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-lg font-mono font-semibold tabular-nums text-slate-900">
                        {card.kwh.toFixed(2)} kWh
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-600">
                        {card.cost.toFixed(2)} €
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between">
                      <span>Durée : {formatDuration(card.min)}</span>
                      <span>
                        {card.min > 0
                          ? `${Math.round((card.kwh * 1000) / (card.min / 60))} W moy.`
                          : '0 W'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Baseline Profile + Custom Scenario Controls */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Baseline & Custom Virtual Sliders */}
        <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Sliders className="w-4 h-4 text-sky-600" />
                Consignes de référence &amp; Scénario perso
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Base actuelle : Z1 {baselineProfile.z1DayTemp.toFixed(1)}°/{baselineProfile.z1NightTemp.toFixed(1)}° ({formatHourHalf(baselineProfile.dayStartHour)}–{formatHourHalf(baselineProfile.nightStartHour)}) · Z2 {baselineProfile.z2DayTemp.toFixed(1)}°/{baselineProfile.z2NightTemp.toFixed(1)}° ({formatHourHalf(baselineProfile.z2DayStartHour ?? baselineProfile.dayStartHour)}–{formatHourHalf(baselineProfile.nightStartHour)})
              </p>
            </div>
            <button
              type="button"
              onClick={() => setEditBaselineOpen((v) => !v)}
              className="text-xs font-medium text-sky-700 hover:underline whitespace-nowrap shrink-0"
            >
              {editBaselineOpen ? 'Masquer base' : 'Modifier base'}
            </button>
          </div>

          {editBaselineOpen && (
            <div className="bg-sky-50/70 border border-sky-200 rounded-lg p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-sky-900">
                  Vos consignes réelles actuelles (Référence)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setBaselineManual(false);
                    setBaselineProfile(observedMelcloudBaseline ?? DEFAULT_BASELINE_PROFILE);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-800 hover:underline"
                >
                  <RotateCcw className="w-3 h-3" />
                  {observedMelcloudBaseline ? 'Synchro MELCloud' : '20°/18.5° & 22°/21°'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <TempStepper
                  label="Z1 Jour"
                  value={baselineProfile.z1DayTemp}
                  onChange={(v) => {
                    setBaselineManual(true);
                    setBaselineProfile((p) => ({ ...p, z1DayTemp: v }));
                  }}
                />
                <TempStepper
                  label="Z1 Nuit"
                  value={baselineProfile.z1NightTemp}
                  onChange={(v) => {
                    setBaselineManual(true);
                    setBaselineProfile((p) => ({ ...p, z1NightTemp: v }));
                  }}
                />
                <TempStepper
                  label="Z2 Jour"
                  value={baselineProfile.z2DayTemp}
                  onChange={(v) => {
                    setBaselineManual(true);
                    setBaselineProfile((p) => ({ ...p, z2DayTemp: v }));
                  }}
                />
                <TempStepper
                  label="Z2 Nuit"
                  value={baselineProfile.z2NightTemp}
                  onChange={(v) => {
                    setBaselineManual(true);
                    setBaselineProfile((p) => ({ ...p, z2NightTemp: v }));
                  }}
                />
              </div>
            </div>
          )}

          {/* Custom Virtual Scenario Editor */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800">
                Tester un réglage virtuel personnalisé
              </span>
              <button
                type="button"
                onClick={() => {
                  setCustomProfile(DEFAULT_CUSTOM_PROFILE);
                  setSelectedScenarioId('custom');
                }}
                className="text-[11px] font-medium text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                Réinit.
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <TempStepper
                label="Zone 1 · Jour"
                value={customProfile.z1DayTemp}
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, z1DayTemp: v }));
                  setSelectedScenarioId('custom');
                }}
              />
              <TempStepper
                label="Zone 1 · Nuit"
                value={customProfile.z1NightTemp}
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, z1NightTemp: v }));
                  setSelectedScenarioId('custom');
                }}
              />
              <TempStepper
                label="Zone 2 · Jour"
                value={customProfile.z2DayTemp}
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, z2DayTemp: v }));
                  setSelectedScenarioId('custom');
                }}
              />
              <TempStepper
                label="Zone 2 · Nuit"
                value={customProfile.z2NightTemp}
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, z2NightTemp: v }));
                  setSelectedScenarioId('custom');
                }}
              />
              <TempStepper
                label="Passage Jour Z1"
                value={customProfile.dayStartHour}
                min={4}
                max={10}
                step={0.5}
                suffix="h"
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, dayStartHour: v }));
                  setSelectedScenarioId('custom');
                }}
              />
              <TempStepper
                label="Passage Jour Z2"
                value={customProfile.z2DayStartHour ?? customProfile.dayStartHour}
                min={4}
                max={11}
                step={0.5}
                suffix="h"
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, z2DayStartHour: v }));
                  setSelectedScenarioId('custom');
                }}
              />
              <TempStepper
                label="Passage Nuit"
                value={customProfile.nightStartHour}
                min={19}
                max={23}
                step={0.5}
                suffix="h"
                onChange={(v) => {
                  setCustomProfile((p) => ({ ...p, nightStartHour: v }));
                  setSelectedScenarioId('custom');
                }}
              />
            </div>

            <button
              type="button"
              onClick={() => setSelectedScenarioId('custom')}
              className={`w-full py-2 px-3 rounded-lg text-xs font-semibold border transition-colors ${
                selectedScenarioId === 'custom'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              Afficher « Mon scénario personnalisé » sur le graphique
            </button>
          </div>
        </div>

        {/* Right: 24-Hour Comparison Chart (Baseline vs Selected Virtual Scenario) */}
        <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-sky-600" />
                Projection 24h : {selectedScenario.name}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">{selectedScenario.advice}</p>
            </div>
            <div className="flex items-center gap-2 text-xs font-mono tabular-nums">
              <span
                className={`px-2.5 py-1 rounded-lg border font-semibold ${
                  selectedScenario.deltaCostEur <= -0.05
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : selectedScenario.deltaCostEur >= 0.05
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-slate-100 text-slate-700 border-slate-200'
                }`}
              >
                {selectedScenario.deltaElecKwh > 0 ? '+' : ''}
                {selectedScenario.deltaElecKwh.toFixed(1)} kWh/j ·{' '}
                {selectedScenario.deltaCostEur > 0 ? '+' : ''}
                {selectedScenario.deltaCostEur.toFixed(2)} €/j
              </span>
            </div>
          </div>

          {selectedScenario.id !== 'baseline' && (() => {
            const dStart = selectedScenario.profile.dayStartHour;
            const dFloor = Math.floor(dStart);
            const nStart = selectedScenario.profile.nightStartHour;
            let nightDelta = 0;
            let nightCost = 0;
            let morningDelta = 0;
            let morningCost = 0;
            let dayDelta = 0;
            let dayCost = 0;

            for (const pt of selectedScenario.hourlyComparison) {
              const dk = pt.scenarioElecKwh - pt.baselineElecKwh;
              const dc = pt.scenarioCostEur - pt.baselineCostEur;
              const isDay =
                dStart < nStart
                  ? pt.hour >= dFloor && pt.hour < nStart
                  : pt.hour >= dFloor || pt.hour < nStart;
              const recDiff = (pt.hour - dFloor + 24) % 24;
              if (!isDay) {
                nightDelta += dk;
                nightCost += dc;
              } else if (recDiff >= 0 && recDiff < 2) {
                morningDelta += dk;
                morningCost += dc;
              } else {
                dayDelta += dk;
                dayCost += dc;
              }
            }
            const fmtK = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} kWh`;
            const fmtC = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)} €`;
            const mEnd = (dStart + 2) % 24;

            return (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <div className="text-[11px] font-sans text-slate-500">
                    Nuit ({formatHourHalf(nStart)}–{formatHourHalf(dStart)})
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {fmtK(nightDelta)} · {fmtC(nightCost)}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <div className="text-[11px] font-sans text-slate-500">
                    Relance ({formatHourHalf(dStart)}–{formatHourHalf(mEnd)})
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {fmtK(morningDelta)} · {fmtC(morningCost)}
                  </div>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                  <div className="text-[11px] font-sans text-slate-500">
                    Reste journée ({formatHourHalf(mEnd)}–{formatHourHalf(nStart)})
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {fmtK(dayDelta)} · {fmtC(dayCost)}
                  </div>
                </div>
              </div>
            );
          })()}

          {inspectedHour && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums">
              <span className="font-semibold text-slate-900">
                Créneau {inspectedHour.label} (T° ext {calibration.hourlyOutdoorTemp[inspectedHour.hour]?.toFixed(1)} °C)
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-slate-600">
                  Réel : <strong>{inspectedHour.baselineElecKwh.toFixed(2)} kWh</strong> (
                  {inspectedHour.baselineCostEur.toFixed(2)} €)
                </span>
                <span className="text-sky-700">
                  Virtuel : <strong>{inspectedHour.scenarioElecKwh.toFixed(2)} kWh</strong> (
                  {inspectedHour.scenarioCostEur.toFixed(2)} €)
                </span>
              </div>
            </div>
          )}

          {(() => {
            const w = 780;
            const h = 210;
            const pL = 38;
            const pR = 14;
            const pT = 16;
            const pB = 26;
            const plotW = w - pL - pR;
            const plotH = h - pT - pB;
            const step = plotW / 24;
            const barW = Math.max(7, step * 0.48);

            const scenarioPoints = selectedScenario.hourlyComparison
              .map((pt, idx) => {
                const x = pL + idx * step + step / 2;
                const y = pT + plotH - (pt.scenarioElecKwh / maxChartKwh) * plotH;
                return `${x.toFixed(1)},${y.toFixed(1)}`;
              })
              .join(' ');

            return (
              <svg
                viewBox={`0 0 ${w} ${h}`}
                className="w-full h-auto"
                role="img"
                aria-label="Comparatif horaire réel versus scénario virtuel"
                onMouseLeave={() => setHoverHourIdx(null)}
              >
                {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
                  const y = pT + plotH - r * plotH;
                  return (
                    <g key={i}>
                      <line x1={pL} y1={y} x2={w - pR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                      <text
                        x={pL - 6}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-slate-400 text-[10px] font-mono"
                      >
                        {(r * maxChartKwh).toFixed(1)}
                      </text>
                    </g>
                  );
                })}

                {selectedScenario.hourlyComparison.map((pt, idx) => {
                  const xc = pL + idx * step + step / 2;
                  const x = xc - barW / 2;
                  const bh = (pt.baselineElecKwh / maxChartKwh) * plotH;
                  const sy = pT + plotH - (pt.scenarioElecKwh / maxChartKwh) * plotH;
                  const isHover = hoverHourIdx === idx;
                  return (
                    <g
                      key={pt.hour}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoverHourIdx(idx)}
                      onClick={() => setHoverHourIdx(idx)}
                    >
                      <rect x={x - 4} y={pT} width={barW + 8} height={plotH} fill="transparent" />
                      <rect
                        x={x}
                        y={pT + plotH - bh}
                        width={barW}
                        height={Math.max(0, bh)}
                        rx={2}
                        fill="#CBD5E1"
                        opacity={isHover ? 1 : 0.75}
                      />
                      <circle
                        cx={xc}
                        cy={sy}
                        r={isHover ? 4.5 : 3}
                        fill={selectedScenario.deltaElecKwh <= 0 ? '#059669' : '#0284C7'}
                        stroke="#FFFFFF"
                        strokeWidth={1.5}
                      />
                      {idx % 2 === 0 && (
                        <text
                          x={xc}
                          y={h - 6}
                          textAnchor="middle"
                          className="fill-slate-500 text-[10px] font-mono"
                        >
                          {pt.label}
                        </text>
                      )}
                    </g>
                  );
                })}

                <polyline
                  fill="none"
                  stroke={selectedScenario.deltaElecKwh <= 0 ? '#059669' : '#0284C7'}
                  strokeWidth={2.25}
                  points={scenarioPoints}
                />
              </svg>
            );
          })()}

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 pt-1">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-xs bg-slate-300 inline-block" />
                Référence mesurée
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-3 h-1 inline-block rounded ${
                    selectedScenario.deltaElecKwh <= 0 ? 'bg-emerald-600' : 'bg-sky-600'
                  }`}
                />
                Scénario virtuel sélectionné
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-500">
              COP simulé : {selectedScenario.avgCop.toFixed(2)} (vs {baselineScenario.avgCop.toFixed(2)})
            </span>
          </div>
        </div>
      </div>

      {/* Scenario Comparison Cards + Full Comparative Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Activity className="w-4 h-4 text-slate-500" />
              Comparatif des réglages virtuels (cliquez sur un scénario pour l’inspecter)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Chaque scénario intègre la loi d’eau, le coût de relance matinale, les Heures Creuses et l’impact des cycles courts Zone 2.
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="text-left font-medium py-2.5 pr-4">Scénario</th>
                <th className="text-right font-medium py-2.5 px-2.5">Z1 / Z2</th>
                <th className="text-right font-medium py-2.5 px-2.5">Élec / jour</th>
                <th className="text-right font-medium py-2.5 px-2.5">Écart vs Actuel</th>
                <th className="text-right font-medium py-2.5 px-2.5">Coût / jour</th>
                <th className="text-right font-medium py-2.5 px-2.5">COP est.</th>
                <th className="text-right font-medium py-2.5 px-2.5">Cycles courts Z2</th>
                <th className="text-right font-medium py-2.5 pl-2.5">Impact saison (150j)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {scenarios.map((sc) => {
                const isSelected = sc.id === selectedScenario.id;
                const isBaseline = sc.id === 'baseline';
                const isSaving = sc.deltaCostEur <= -0.04;
                const isCosting = sc.deltaCostEur >= 0.04;
                return (
                  <tr
                    key={sc.id}
                    onClick={() => setSelectedScenarioId(sc.id)}
                    className={`cursor-pointer transition-colors ${
                      isSelected ? 'bg-sky-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-3 pr-4">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            isSelected
                              ? 'bg-sky-600'
                              : isSaving
                              ? 'bg-emerald-500'
                              : 'bg-slate-300'
                          }`}
                        />
                        <div>
                          <div className="font-semibold text-slate-900 whitespace-nowrap">
                            {sc.name}
                          </div>
                          <div className="text-[11px] text-slate-500">{sc.description}</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono text-xs text-slate-600 whitespace-nowrap">
                      <div>
                        Z1 {sc.profile.z1DayTemp.toFixed(1)}°/{sc.profile.z1NightTemp.toFixed(1)}°
                      </div>
                      <div>
                        Z2 {sc.profile.z2DayTemp.toFixed(1)}°/{sc.profile.z2NightTemp.toFixed(1)}°
                      </div>
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {sc.dailyElecKwh.toFixed(1)} kWh
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      {isBaseline ? (
                        <span className="text-slate-400">Référence</span>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            isSaving
                              ? 'text-emerald-700'
                              : isCosting
                              ? 'text-amber-700'
                              : 'text-slate-600'
                          }`}
                        >
                          {isSaving ? (
                            <TrendingDown className="w-3.5 h-3.5" />
                          ) : isCosting ? (
                            <TrendingUp className="w-3.5 h-3.5" />
                          ) : null}
                          {sc.deltaElecKwh > 0 ? '+' : ''}
                          {sc.deltaElecKwh.toFixed(1)} kWh ({sc.deltaPct > 0 ? '+' : ''}
                          {sc.deltaPct.toFixed(1)}%)
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {sc.dailyCostEur.toFixed(2)} €
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono tabular-nums text-emerald-700 font-medium">
                      {sc.avgCop.toFixed(2)}
                    </td>
                    <td className="py-3 px-2.5 text-right font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {isBaseline
                        ? '—'
                        : sc.estimatedShortCyclesReductionPct > 0
                        ? `-${sc.estimatedShortCyclesReductionPct}%`
                        : sc.estimatedShortCyclesReductionPct < 0
                        ? `+${Math.abs(sc.estimatedShortCyclesReductionPct)}%`
                        : '0%'}
                    </td>
                    <td className="py-3 pl-2.5 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                      {isBaseline ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <span
                          className={
                            sc.heatingSeasonSavingsEur >= 5
                              ? 'text-emerald-700'
                              : sc.heatingSeasonSavingsEur <= -5
                              ? 'text-amber-700'
                              : 'text-slate-600'
                          }
                        >
                          {sc.heatingSeasonSavingsEur >= 0 ? '+' : ''}
                          {sc.heatingSeasonSavingsEur.toFixed(0)} €
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Continuous Anticipation & Tuning Insights */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Flame className="w-4 h-4 text-amber-600" />
            Pistes d’anticipation &amp; d’optimisation (mises à jour avec vos relevés)
          </h3>
          <span className="text-xs text-slate-500">
            Part Z1 {Math.round(calibration.z1WeightShare * 100)}% / Z2{' '}
            {Math.round(calibration.z2WeightShare * 100)}%
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {insights.map((ins) => {
            const borderCls =
              ins.tone === 'positive'
                ? 'border-emerald-200 bg-emerald-50/50'
                : ins.tone === 'warning'
                ? 'border-amber-200 bg-amber-50/50'
                : 'border-slate-200 bg-slate-50/60';
            return (
              <div key={ins.id} className={`border rounded-xl p-4 space-y-2 ${borderCls}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    {ins.tone === 'positive' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <Info className="w-4 h-4 text-sky-600 shrink-0" />
                    )}
                    <span>{ins.title}</span>
                  </div>
                  <span className="text-[11px] font-mono font-semibold text-slate-700 bg-white border border-slate-200 rounded px-2 py-0.5 whitespace-nowrap shrink-0">
                    {ins.impactLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">{ins.summary}</p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
