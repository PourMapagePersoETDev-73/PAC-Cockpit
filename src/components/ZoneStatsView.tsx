import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  Download,
  Flame,
  Layers,
  Loader2,
  PieChart,
  Thermometer,
  Zap,
} from 'lucide-react';
import type {
  DayZoneArchive,
  EcodanState,
  HourlyZoneBreakdown,
  ZoneRegimeStat,
  ZoneStatRegime,
  ZoneStatsSnapshot,
  ZoneTimelineSegment,
} from '../shared/types.ts';

interface ZoneStatsViewProps {
  state: EcodanState;
  onFetchDay?: (ymd: string) => Promise<DayZoneArchive>;
  onFetchHistory?: (days?: number) => Promise<DayZoneArchive[]>;
  onOpenOptimizer?: () => void;
}

const REGIME_STYLES: Record<
  ZoneStatRegime,
  {
    short: string;
    badgeBg: string;
    badgeText: string;
    dotBg: string;
    fillHex: string;
  }
> = {
  heating_z1: {
    short: 'Zone 1 seule',
    badgeBg: 'bg-sky-50 border-sky-200',
    badgeText: 'text-sky-800',
    dotBg: 'bg-sky-600',
    fillHex: '#0284C7',
  },
  heating_z2: {
    short: 'Zone 2 seule',
    badgeBg: 'bg-amber-50 border-amber-200',
    badgeText: 'text-amber-800',
    dotBg: 'bg-amber-500',
    fillHex: '#D97706',
  },
  heating_both: {
    short: 'Zones 1 + 2',
    badgeBg: 'bg-violet-50 border-violet-200',
    badgeText: 'text-violet-800',
    dotBg: 'bg-violet-600',
    fillHex: '#7C3AED',
  },
  dhw: {
    short: 'ECS (Ballon)',
    badgeBg: 'bg-emerald-50 border-emerald-200',
    badgeText: 'text-emerald-800',
    dotBg: 'bg-emerald-600',
    fillHex: '#059669',
  },
  defrost: {
    short: 'Dégivrage',
    badgeBg: 'bg-cyan-50 border-cyan-200',
    badgeText: 'text-cyan-800',
    dotBg: 'bg-cyan-600',
    fillHex: '#0891B2',
  },
  idle: {
    short: 'Veille / Arrêt',
    badgeBg: 'bg-slate-100 border-slate-200',
    badgeText: 'text-slate-600',
    dotBg: 'bg-slate-300',
    fillHex: '#CBD5E1',
  },
};

function getParisTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

function formatFrenchShortDate(ymd: string, todayYmd: string): string {
  if (ymd === todayYmd) return 'Aujourd’hui';
  if (ymd === shiftYmd(todayYmd, -1)) return 'Hier';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  }).format(dt);
}

function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem} min`;
  return `${h}h ${String(rem).padStart(2, '0')}m`;
}

function formatWatts(w: number): string {
  if (w <= 0) return '0 W';
  return `${Math.round(w).toLocaleString('fr-FR')} W`;
}

function sourceBadgeLabel(source: 'melcloud_reports' | 'live_session' | 'simulation'): {
  text: string;
  classes: string;
} {
  if (source === 'melcloud_reports') {
    return {
      text: 'Sondes MELCloud Home (minute par minute)',
      classes: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    };
  }
  if (source === 'live_session') {
    return {
      text: 'Échantillons en direct (session active)',
      classes: 'bg-sky-50 text-sky-800 border-sky-200',
    };
  }
  return {
    text: 'Simulation locale (24h)',
    classes: 'bg-amber-50 text-amber-800 border-amber-200',
  };
}

interface PieRegimeSliceInput {
  regime: ZoneStatRegime;
  label: string;
  elecKwh: number;
  costEur: number;
  minutes: number;
}

function RegimePieBreakdown({
  title,
  subtitle,
  slices,
  metric,
  onChangeMetric,
  hoverRegime,
  onHoverRegime,
}: {
  title: string;
  subtitle: string;
  slices: PieRegimeSliceInput[];
  metric: 'kwh' | 'cost' | 'minutes';
  onChangeMetric: (m: 'kwh' | 'cost' | 'minutes') => void;
  hoverRegime: ZoneStatRegime | null;
  onHoverRegime: (r: ZoneStatRegime | null) => void;
}) {
  const getVal = (s: PieRegimeSliceInput) =>
    metric === 'kwh' ? s.elecKwh : metric === 'cost' ? s.costEur : s.minutes;

  const nonZero = slices.filter((s) => getVal(s) > 0.001);
  const totalVal = nonZero.reduce((acc, s) => acc + getVal(s), 0);

  const cx = 110;
  const cy = 110;
  const rInner = 42;
  const rOuterBase = 88;
  const rOuterHover = 94;

  let curAngle = -Math.PI / 2;
  const arcs = nonZero.map((s) => {
    const val = getVal(s);
    const frac = totalVal > 0 ? val / totalVal : 0;
    const sweep = frac * Math.PI * 2;
    const a0 = curAngle;
    const a1 = curAngle + sweep;
    curAngle = a1;

    const isHover = hoverRegime === s.regime;
    const rO = isHover ? rOuterHover : rOuterBase;
    const largeArc = sweep > Math.PI ? 1 : 0;

    const x1o = cx + rO * Math.cos(a0);
    const y1o = cy + rO * Math.sin(a0);
    const x2o = cx + rO * Math.cos(a1);
    const y2o = cy + rO * Math.sin(a1);
    const x1i = cx + rInner * Math.cos(a1);
    const y1i = cy + rInner * Math.sin(a1);
    const x2i = cx + rInner * Math.cos(a0);
    const y2i = cy + rInner * Math.sin(a0);

    const midAngle = (a0 + a1) / 2;
    const rLabel = (rO + rInner) / 2;
    const lx = cx + rLabel * Math.cos(midAngle);
    const ly = cy + rLabel * Math.sin(midAngle);

    const path = `M ${x1o.toFixed(2)} ${y1o.toFixed(2)} A ${rO} ${rO} 0 ${largeArc} 1 ${x2o.toFixed(2)} ${y2o.toFixed(2)} L ${x1i.toFixed(2)} ${y1i.toFixed(2)} A ${rInner} ${rInner} 0 ${largeArc} 0 ${x2i.toFixed(2)} ${y2i.toFixed(2)} Z`;

    return {
      ...s,
      val,
      pct: frac * 100,
      path,
      lx,
      ly,
      fillHex: REGIME_STYLES[s.regime].fillHex,
    };
  });

  const activeSlice = hoverRegime ? arcs.find((a) => a.regime === hoverRegime) ?? null : null;

  const formatMetricVal = (v: number) =>
    metric === 'kwh'
      ? `${v.toFixed(2)} kWh`
      : metric === 'cost'
      ? `${v.toFixed(2)} €`
      : formatDuration(v);

  const heatingTotal = slices
    .filter((s) => s.regime === 'heating_z1' || s.regime === 'heating_z2' || s.regime === 'heating_both')
    .reduce((acc, s) => acc + getVal(s), 0);
  const dhwTotal = slices
    .filter((s) => s.regime === 'dhw')
    .reduce((acc, s) => acc + getVal(s), 0);
  const heatingPct = totalVal > 0 ? (heatingTotal / totalVal) * 100 : 0;
  const dhwPct = totalVal > 0 ? (dhwTotal / totalVal) * 100 : 0;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <PieChart className="w-4 h-4 text-slate-500" />
            {title}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          {(
            [
              { id: 'kwh', label: 'Énergie (kWh)' },
              { id: 'cost', label: 'Coût (€)' },
              { id: 'minutes', label: 'Temps actif' },
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => onChangeMetric(m.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                metric === m.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {totalVal <= 0.001 ? (
        <div className="py-8 text-center text-xs text-slate-500">
          Aucune consommation active enregistrée sur cette période.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          {/* Interactive SVG Camembert */}
          <div className="lg:col-span-5 flex flex-col items-center justify-center">
            <svg
              viewBox="0 0 220 220"
              className="w-56 h-56 sm:w-60 sm:h-60 select-none"
              role="img"
              aria-label={title}
              onMouseLeave={() => onHoverRegime(null)}
            >
              {arcs.length === 1 ? (
                <g
                  className="cursor-pointer"
                  onMouseEnter={() => onHoverRegime(arcs[0].regime)}
                  onClick={() =>
                    onHoverRegime(hoverRegime === arcs[0].regime ? null : arcs[0].regime)
                  }
                >
                  <circle
                    cx={cx}
                    cy={cy}
                    r={(rOuterBase + rInner) / 2}
                    fill="none"
                    stroke={arcs[0].fillHex}
                    strokeWidth={rOuterBase - rInner}
                  />
                  <text
                    x={cx}
                    y={cy - rInner - 20}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="fill-white text-[11px] font-mono font-semibold pointer-events-none"
                  >
                    100%
                  </text>
                </g>
              ) : (
                arcs.map((a) => {
                  const dimmed = hoverRegime !== null && hoverRegime !== a.regime;
                  return (
                    <g
                      key={a.regime}
                      className="cursor-pointer transition-opacity"
                      opacity={dimmed ? 0.45 : 1}
                      onMouseEnter={() => onHoverRegime(a.regime)}
                      onClick={() => onHoverRegime(hoverRegime === a.regime ? null : a.regime)}
                    >
                      <path
                        d={a.path}
                        fill={a.fillHex}
                        stroke="#FFFFFF"
                        strokeWidth={2}
                      />
                      {a.pct >= 7 && (
                        <text
                          x={a.lx}
                          y={a.ly}
                          textAnchor="middle"
                          dominantBaseline="central"
                          className="fill-white text-[11px] font-mono font-semibold pointer-events-none"
                        >
                          {a.pct.toFixed(0)}%
                        </text>
                      )}
                    </g>
                  );
                })
              )}

              {/* Center readout */}
              <text
                x={cx}
                y={cy - 10}
                textAnchor="middle"
                className="fill-slate-500 text-[10px] font-sans font-medium"
              >
                {activeSlice ? activeSlice.label : 'Total actif'}
              </text>
              <text
                x={cx}
                y={cy + 7}
                textAnchor="middle"
                className="fill-slate-900 text-[13px] font-mono font-bold"
              >
                {activeSlice ? `${activeSlice.pct.toFixed(1)}%` : formatMetricVal(totalVal)}
              </text>
              {activeSlice && (
                <text
                  x={cx}
                  y={cy + 22}
                  textAnchor="middle"
                  className="fill-slate-600 text-[10px] font-mono"
                >
                  {formatMetricVal(activeSlice.val)}
                </text>
              )}
            </svg>
          </div>

          {/* Tabular Share Breakdown */}
          <div className="lg:col-span-7 space-y-3">
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] text-slate-500">
                    <th className="text-left font-medium py-2 pr-3">Régime</th>
                    <th className="text-right font-medium py-2 px-2">Quote-part</th>
                    <th className="text-right font-medium py-2 px-2">Élec.</th>
                    <th className="text-right font-medium py-2 px-2">Durée</th>
                    <th className="text-right font-medium py-2 pl-2">Coût</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {slices.map((s) => {
                    const val = getVal(s);
                    const pct = totalVal > 0 ? (val / totalVal) * 100 : 0;
                    const st = REGIME_STYLES[s.regime];
                    const isHover = hoverRegime === s.regime;
                    return (
                      <tr
                        key={s.regime}
                        onMouseEnter={() => onHoverRegime(s.regime)}
                        onMouseLeave={() => onHoverRegime(null)}
                        onClick={() => onHoverRegime(isHover ? null : s.regime)}
                        className={`cursor-pointer transition-colors ${
                          isHover ? 'bg-slate-100/80' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${st.dotBg}`} />
                            <span className="font-medium text-slate-900 whitespace-nowrap">
                              {s.label}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                          {pct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {s.elecKwh.toFixed(2)} kWh
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatDuration(s.minutes)}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono font-semibold tabular-nums text-slate-800 whitespace-nowrap">
                          {s.costEur.toFixed(2)} €
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums text-slate-600">
              <span>
                Chauffage (Z1 + Z2 + Z1+2) :{' '}
                <strong className="text-slate-900">{heatingPct.toFixed(1)}%</strong> ({formatMetricVal(heatingTotal)})
              </span>
              <span>
                ECS Ballon : <strong className="text-emerald-700">{dhwPct.toFixed(1)}%</strong> ({formatMetricVal(dhwTotal)})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ZoneStatsView({ state, onFetchDay, onFetchHistory, onOpenOptimizer }: ZoneStatsViewProps) {
  const todayYmd = getParisTodayYmd();
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const minYmd = shiftYmd(todayYmd, -30);

  const [viewMode, setViewMode] = useState<'day' | 'week'>('day');
  const [selectedYmd, setSelectedYmd] = useState<string>(todayYmd);
  const [selectedSegIdx, setSelectedSegIdx] = useState<number | null>(null);
  const [hoverHourIdx, setHoverHourIdx] = useState<number | null>(null);

  const [dayCache, setDayCache] = useState<Record<string, DayZoneArchive>>({});
  const [dayLoading, setDayLoading] = useState(false);
  const [dayError, setDayError] = useState<string | null>(null);

  const [weekHistory, setWeekHistory] = useState<DayZoneArchive[] | null>(null);
  const [weekLoading, setWeekLoading] = useState(false);
  const [weekError, setWeekError] = useState<string | null>(null);
  const [weekMetric, setWeekMetric] = useState<'kwh' | 'hours'>('kwh');
  const [hoverWeekIdx, setHoverWeekIdx] = useState<number | null>(null);
  const [pieMetric, setPieMetric] = useState<'kwh' | 'cost' | 'minutes'>('kwh');
  const [hoverPieRegime, setHoverPieRegime] = useState<ZoneStatRegime | null>(null);

  const tariffKey = `${state.tariff.plan}|${state.tariff.basePriceEur}|${state.tariff.hpPriceEur}|${state.tariff.hcPriceEur}|${state.tariff.hcStartHour}|${state.tariff.hcEndHour}|${state.tariff.tempoColorToday}|${state.connection.source}`;

  useEffect(() => {
    setDayCache({});
    setWeekHistory(null);
  }, [tariffKey]);

  // Fetch custom day when selectedYmd is older than yesterday (or missing)
  useEffect(() => {
    if (viewMode !== 'day') return;
    if (selectedYmd === todayYmd && state.zoneStats) {
      setDayError(null);
      return;
    }
    if (selectedYmd === yesterdayYmd && state.yesterdayZoneStats) {
      setDayError(null);
      return;
    }
    if (dayCache[selectedYmd]) {
      setDayError(null);
      return;
    }
    if (!onFetchDay) return;

    let cancelled = false;
    setDayLoading(true);
    setDayError(null);
    onFetchDay(selectedYmd)
      .then((archive) => {
        if (cancelled) return;
        setDayCache((prev) => ({ ...prev, [selectedYmd]: archive }));
      })
      .catch((err) => {
        if (cancelled) return;
        setDayError(
          err instanceof Error ? err.message : 'Impossible de charger cette journée.'
        );
      })
      .finally(() => {
        if (!cancelled) setDayLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    viewMode,
    selectedYmd,
    todayYmd,
    yesterdayYmd,
    state.zoneStats,
    state.yesterdayZoneStats,
    dayCache,
    onFetchDay,
  ]);

  // Fetch 7-day history when switching to Bilan 7 jours
  useEffect(() => {
    if (viewMode !== 'week' || weekHistory || !onFetchHistory) return;
    let cancelled = false;
    setWeekLoading(true);
    setWeekError(null);
    onFetchHistory(7)
      .then((days) => {
        if (!cancelled) setWeekHistory(days);
      })
      .catch((err) => {
        if (!cancelled) {
          setWeekError(
            err instanceof Error ? err.message : 'Erreur chargement du bilan 7 jours.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setWeekLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [viewMode, weekHistory, onFetchHistory]);

  const stats: ZoneStatsSnapshot | undefined | null = useMemo(() => {
    if (selectedYmd === todayYmd) return state.zoneStats;
    if (selectedYmd === yesterdayYmd && state.yesterdayZoneStats) return state.yesterdayZoneStats;
    return dayCache[selectedYmd]?.zoneStats ?? null;
  }, [selectedYmd, todayYmd, yesterdayYmd, state.zoneStats, state.yesterdayZoneStats, dayCache]);

  const selectDate = (ymd: string) => {
    if (ymd < minYmd || ymd > todayYmd) return;
    setViewMode('day');
    setSelectedYmd(ymd);
    setSelectedSegIdx(null);
    setHoverHourIdx(null);
  };

  if (viewMode === 'day' && !stats && !dayLoading && !dayError) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
        Collecte des données par zone en cours… Patientez quelques secondes lors du prochain
        rafraîchissement MELCloud.
      </div>
    );
  }

  const getRegimeMin = (snap: ZoneStatsSnapshot | null | undefined, reg: ZoneStatRegime) =>
    snap?.regimes.find((r) => r.regime === reg)?.minutes ?? 0;

  const getRegimeKwh = (snap: ZoneStatsSnapshot | null | undefined, reg: ZoneStatRegime) =>
    snap?.regimes.find((r) => r.regime === reg)?.elecKwh ?? 0;

  const handleExportCsv = () => {
    if (!stats) return;
    const headers = [
      'Régime',
      'Durée (min)',
      'Part temps actif (%)',
      'Part temps total (%)',
      'Puissance élec min (W)',
      'Puissance élec moy. (W)',
      'Puissance élec max (W)',
      'Puissance therm moy. (W)',
      'Électricité (kWh)',
      'HP (kWh)',
      'HC (kWh)',
      'Thermique (kWh)',
      'COP moyen',
      'T° ext moy. (°C)',
      'Départ moy. (°C)',
      'Départ max (°C)',
      'ΔT moy. (K)',
      'Cycles',
      'Durée moy. cycle (min)',
      'Max cycle (min)',
      'Courts cycles <15m',
      'Coût (€)',
    ];
    const rows = stats.regimes.map((r) => [
      r.label,
      String(r.minutes),
      r.pctActive.toFixed(1),
      r.pctTotal.toFixed(1),
      String(r.minElecW ?? 0),
      String(r.avgElecW),
      String(r.maxElecW ?? 0),
      String(r.avgThermalW),
      r.elecKwh.toFixed(2),
      (r.peakKwh ?? 0).toFixed(2),
      (r.offPeakKwh ?? 0).toFixed(2),
      r.thermalKwh.toFixed(2),
      r.avgCop.toFixed(2),
      r.avgOutdoorTemp !== null && r.avgOutdoorTemp !== undefined ? r.avgOutdoorTemp.toFixed(1) : '',
      r.avgFlowTemp !== null ? r.avgFlowTemp.toFixed(1) : '',
      r.maxFlowTemp !== null && r.maxFlowTemp !== undefined ? r.maxFlowTemp.toFixed(1) : '',
      r.avgDeltaTK !== null ? r.avgDeltaTK.toFixed(1) : '',
      String(r.cycles),
      String(r.avgCycleMin ?? 0),
      String(r.longestCycleMin ?? 0),
      String(r.shortCyclesCount ?? 0),
      r.costEur.toFixed(2),
    ]);

    const zoneRows = [
      [],
      [
        'Attribution par zone',
        'Solo (min)',
        'Partagé Z1+Z2 (min)',
        'Total actif (min)',
        'Puissance moy. (W)',
        'Élec Solo (kWh)',
        'Élec Partagé (kWh)',
        'Élec Total (kWh)',
        'Thermique (kWh)',
        'Part (%)',
        'Coût (€)',
      ],
      ...stats.zones.map((z) => [
        z.name,
        String(z.soloMinutes),
        String(z.sharedMinutes),
        String(z.totalActiveMinutes),
        String(z.avgActiveWatts),
        z.soloElecKwh.toFixed(2),
        z.sharedElecKwh.toFixed(2),
        z.totalElecKwh.toFixed(2),
        z.totalThermalKwh.toFixed(2),
        z.sharePct.toFixed(1),
        z.totalCostEur.toFixed(2),
      ]),
    ];

    const csv = [
      headers.join(';'),
      ...rows.map((r) => r.join(';')),
      ...zoneRows.map((r) => r.join(';')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ecodan-stats-par-zone-${selectedYmd}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Precompute regime lookups for day view
  const byRegime = new Map<ZoneStatRegime, ZoneRegimeStat>();
  for (const r of stats?.regimes ?? []) {
    byRegime.set(r.regime, r);
  }
  const z1Stat = byRegime.get('heating_z1');
  const z2Stat = byRegime.get('heating_z2');
  const bothStat = byRegime.get('heating_both');
  const dhwStat = byRegime.get('dhw');
  const idleStat = byRegime.get('idle');

  const sourceBadge = sourceBadgeLabel(stats?.source ?? 'melcloud_reports');
  const totalTimelineMin = Math.max(
    1,
    (stats?.timeline ?? []).reduce((acc, s) => acc + Math.max(1, s.minutes), 0)
  );
  const inspectedSeg: ZoneTimelineSegment | undefined =
    stats && stats.timeline.length > 0
      ? selectedSegIdx !== null && stats.timeline[selectedSegIdx]
        ? stats.timeline[selectedSegIdx]
        : stats.timeline[stats.timeline.length - 1]
      : undefined;

  const svgW = 1000;
  const svgH = 44;
  let cursorX = 0;
  const segRects = (stats?.timeline ?? []).map((seg, idx) => {
    const segW = (Math.max(1, seg.minutes) / totalTimelineMin) * svgW;
    const rect = {
      idx,
      x: cursorX,
      w: Math.max(2, segW),
      seg,
    };
    cursorX += segW;
    return rect;
  });

  const hourlyBreakdown: HourlyZoneBreakdown[] = stats?.hourlyBreakdown ?? [];
  const maxHourKwh = Math.max(0.5, ...hourlyBreakdown.map((h) => h.totalKwh));
  const inspectedHour: HourlyZoneBreakdown | undefined =
    hourlyBreakdown.length > 0
      ? hoverHourIdx !== null && hourlyBreakdown[hoverHourIdx]
        ? hourlyBreakdown[hoverHourIdx]
        : [...hourlyBreakdown].reverse().find((h) => h.totalKwh > 0) ?? hourlyBreakdown[0]
      : undefined;

  const totalHpKwh = (stats?.regimes ?? []).reduce((a, r) => a + (r.peakKwh ?? 0), 0);
  const totalHcKwh = (stats?.regimes ?? []).reduce((a, r) => a + (r.offPeakKwh ?? 0), 0);
  const totalDayCop =
    stats && stats.totalElecKwh > 0.05 ? stats.totalThermalKwh / stats.totalElecKwh : 0;

  // Week summary metrics
  const weekTotals = useMemo(() => {
    if (!weekHistory || weekHistory.length === 0) return null;
    let activeMin = 0;
    let z1Min = 0;
    let z2Min = 0;
    let bothMin = 0;
    let dhwMin = 0;
    let totalElec = 0;
    let totalTherm = 0;
    let totalCost = 0;
    let totalCycles = 0;
    let outSum = 0;
    let outCnt = 0;
    let z1NetElec = 0;
    let z2NetElec = 0;

    let z1Elec = 0;
    let z2Elec = 0;
    let bothElec = 0;
    let dhwElec = 0;
    let z1Cost = 0;
    let z2Cost = 0;
    let bothCost = 0;
    let dhwCost = 0;

    for (const d of weekHistory) {
      const s = d.zoneStats;
      if (!s) continue;
      activeMin += s.activeMinutes;
      z1Min += getRegimeMin(s, 'heating_z1');
      z2Min += getRegimeMin(s, 'heating_z2');
      bothMin += getRegimeMin(s, 'heating_both');
      dhwMin += getRegimeMin(s, 'dhw');
      z1Elec += getRegimeKwh(s, 'heating_z1');
      z2Elec += getRegimeKwh(s, 'heating_z2');
      bothElec += getRegimeKwh(s, 'heating_both');
      dhwElec += getRegimeKwh(s, 'dhw');
      z1Cost += s.regimes.find((r) => r.regime === 'heating_z1')?.costEur ?? 0;
      z2Cost += s.regimes.find((r) => r.regime === 'heating_z2')?.costEur ?? 0;
      bothCost += s.regimes.find((r) => r.regime === 'heating_both')?.costEur ?? 0;
      dhwCost += s.regimes.find((r) => r.regime === 'dhw')?.costEur ?? 0;
      totalElec += s.totalElecKwh;
      totalTherm += s.totalThermalKwh;
      totalCost += s.totalCostEur;
      totalCycles += s.regimes
        .filter((r) => r.regime !== 'idle')
        .reduce((a, r) => a + r.cycles, 0);
      if (typeof s.outdoorAvg === 'number') {
        outSum += s.outdoorAvg;
        outCnt += 1;
      }
      z1NetElec += s.zones[0]?.totalElecKwh ?? 0;
      z2NetElec += s.zones[1]?.totalElecKwh ?? 0;
    }
    const avgCop = totalElec > 0.1 ? totalTherm / totalElec : 0;
    const netSum = z1NetElec + z2NetElec;
    return {
      activeMin,
      z1Min,
      z2Min,
      bothMin,
      dhwMin,
      z1Elec,
      z2Elec,
      bothElec,
      dhwElec,
      z1Cost,
      z2Cost,
      bothCost,
      dhwCost,
      totalElec,
      totalTherm,
      totalCost,
      totalCycles,
      avgCop,
      outdoorAvg: outCnt > 0 ? outSum / outCnt : null,
      z1SharePct: netSum > 0.1 ? (z1NetElec / netSum) * 100 : 0,
      z2SharePct: netSum > 0.1 ? (z2NetElec / netSum) * 100 : 0,
    };
  }, [weekHistory]);

  return (
    <div className="space-y-6">
      {/* Header Summary Banner + Calendar Navigation + 7-Day Toggle */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900">
                Statistiques par zone (00h00 → 00h00)
              </h2>
              {viewMode === 'day' && stats && (
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-medium rounded-md border ${sourceBadge.classes}`}
                >
                  {sourceBadge.text}
                </span>
              )}
              {viewMode === 'week' && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-[11px] font-medium rounded-md border bg-sky-50 text-sky-800 border-sky-200">
                  Comparatif glissant sur 7 jours
                </span>
              )}
            </div>

            {viewMode === 'day' && stats && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
                <span>{stats.windowLabel}</span>
                <span>·</span>
                <span>
                  {formatDuration(stats.observedMinutes)} obs. ({formatDuration(stats.activeMinutes)} actives)
                </span>
                <span>·</span>
                <span>
                  {stats.totalElecKwh.toFixed(2)} kWh él. ({stats.totalThermalKwh.toFixed(1)} kWh th. · COP{' '}
                  {totalDayCop > 0 ? totalDayCop.toFixed(2) : '—'})
                </span>
                <span>·</span>
                <span className="font-semibold text-slate-800">{stats.totalCostEur.toFixed(2)} €</span>
              </div>
            )}

            {viewMode === 'day' && stats && (
              <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-mono tabular-nums text-slate-600">
                {stats.outdoorAvg !== null && stats.outdoorAvg !== undefined && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    <Thermometer className="w-3 h-3 text-slate-500" />
                    T° ext. moy {stats.outdoorAvg.toFixed(1)} °C
                    {stats.outdoorMin !== null &&
                      stats.outdoorMin !== undefined &&
                      stats.outdoorMax !== null &&
                      stats.outdoorMax !== undefined && (
                        <span className="text-slate-500">
                          ({stats.outdoorMin.toFixed(1)}° / {stats.outdoorMax.toFixed(1)}°)
                        </span>
                      )}
                  </span>
                )}
                {state.tariff.plan !== 'base' && (
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    HP {totalHpKwh.toFixed(2)} kWh · HC {totalHcKwh.toFixed(2)} kWh
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Date Navigation Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {[
                { ymd: todayYmd, label: 'Aujourd’hui' },
                { ymd: yesterdayYmd, label: 'Hier' },
                { ymd: shiftYmd(todayYmd, -2), label: 'J-2' },
                { ymd: shiftYmd(todayYmd, -3), label: 'J-3' },
              ].map((preset) => (
                <button
                  key={preset.ymd}
                  type="button"
                  onClick={() => selectDate(preset.ymd)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    viewMode === 'day' && selectedYmd === preset.ymd
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* < Date > Picker */}
            <div className="inline-flex items-center gap-1 border border-slate-200 rounded-lg px-1.5 py-1 bg-white">
              <button
                type="button"
                aria-label="Jour précédent"
                disabled={selectedYmd <= minYmd}
                onClick={() => selectDate(shiftYmd(selectedYmd, -1))}
                className="p-1 rounded hover:bg-slate-100 text-slate-600 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 px-1">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="date"
                  min={minYmd}
                  max={todayYmd}
                  value={selectedYmd}
                  onChange={(e) => {
                    if (e.target.value) selectDate(e.target.value);
                  }}
                  className="text-xs font-mono bg-transparent text-slate-700 focus:outline-none"
                />
              </label>
              <button
                type="button"
                aria-label="Jour suivant"
                disabled={selectedYmd >= todayYmd}
                onClick={() => selectDate(shiftYmd(selectedYmd, 1))}
                className="p-1 rounded hover:bg-slate-100 text-slate-600 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {onFetchHistory && (
              <button
                type="button"
                onClick={() => setViewMode(viewMode === 'week' ? 'day' : 'week')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === 'week'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Bilan 7 jours
              </button>
            )}

            {onOpenOptimizer && (
              <button
                type="button"
                onClick={onOpenOptimizer}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-sky-800 bg-sky-50 border border-sky-200 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Compass className="w-3.5 h-3.5" />
                Simuler réglages
              </button>
            )}

            {viewMode === 'day' && stats && (
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                CSV
              </button>
            )}
          </div>
        </div>

        {/* Today vs Yesterday quick strip when viewing Today or Yesterday */}
        {viewMode === 'day' && state.zoneStats && state.yesterdayZoneStats && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs font-mono tabular-nums">
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Total Élec (Auj. / Hier)</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {state.zoneStats.totalElecKwh.toFixed(1)} / {state.yesterdayZoneStats.totalElecKwh.toFixed(1)} kWh
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Zone 1 seule (Auj. / Hier)</div>
              <div className="font-semibold text-sky-700 mt-0.5">
                {formatDuration(getRegimeMin(state.zoneStats, 'heating_z1'))} /{' '}
                {formatDuration(getRegimeMin(state.yesterdayZoneStats, 'heating_z1'))}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Zone 2 seule (Auj. / Hier)</div>
              <div className="font-semibold text-amber-700 mt-0.5">
                {formatDuration(getRegimeMin(state.zoneStats, 'heating_z2'))} /{' '}
                {formatDuration(getRegimeMin(state.yesterdayZoneStats, 'heating_z2'))}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Zones 1 + 2 (Auj. / Hier)</div>
              <div className="font-semibold text-violet-700 mt-0.5">
                {formatDuration(getRegimeMin(state.zoneStats, 'heating_both'))} /{' '}
                {formatDuration(getRegimeMin(state.yesterdayZoneStats, 'heating_both'))}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2 col-span-2 sm:col-span-1">
              <div className="text-[11px] font-sans text-slate-500">ECS Ballon (Auj. / Hier)</div>
              <div className="font-semibold text-emerald-700 mt-0.5">
                {formatDuration(getRegimeMin(state.zoneStats, 'dhw'))} /{' '}
                {formatDuration(getRegimeMin(state.yesterdayZoneStats, 'dhw'))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 7-DAY MULTI-DAY VIEW */}
      {viewMode === 'week' && (
        <div className="space-y-6">
          {weekLoading && (
            <div className="bg-white border border-slate-200 rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
              Chargement et analyse minute par minute des 7 derniers jours…
            </div>
          )}

          {weekError && (
            <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700">
              {weekError}
            </div>
          )}

          {!weekLoading && weekHistory && weekTotals && (
            <>
              <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs text-slate-500 leading-tight">Conso totale (7j)</div>
                  <div className="text-lg sm:text-2xl font-mono font-semibold tabular-nums text-slate-900 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {weekTotals.totalElec.toFixed(1)} kWh
                  </div>
                  <div className="text-[10.5px] sm:text-xs font-mono text-slate-500 mt-1 sm:mt-1.5 leading-snug">
                    {weekTotals.totalCost.toFixed(2)} € · {weekTotals.totalTherm.toFixed(0)} kWh th.
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs text-slate-500 leading-tight">Temps actif (7j)</div>
                  <div className="text-lg sm:text-2xl font-mono font-semibold tabular-nums text-slate-900 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {formatDuration(weekTotals.activeMin)}
                  </div>
                  <div className="text-[10.5px] sm:text-xs font-mono text-slate-500 mt-1 sm:mt-1.5 leading-snug">
                    {weekTotals.totalCycles} cycles · ECS {formatDuration(weekTotals.dhwMin)}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs text-slate-500 leading-tight">SCOP 7j &amp; Météo</div>
                  <div className="text-lg sm:text-2xl font-mono font-semibold tabular-nums text-emerald-700 mt-1 sm:mt-1.5 whitespace-nowrap">
                    {weekTotals.avgCop > 0 ? weekTotals.avgCop.toFixed(2) : '—'}
                  </div>
                  <div className="text-[10.5px] sm:text-xs font-mono text-slate-500 mt-1 sm:mt-1.5 leading-snug">
                    T° ext moy.{' '}
                    {weekTotals.outdoorAvg !== null
                      ? `${weekTotals.outdoorAvg.toFixed(1)} °C`
                      : '—'}
                  </div>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-5 min-w-0">
                  <div className="text-[11px] sm:text-xs text-slate-500 leading-tight">Part chauffage (7j)</div>
                  <div className="text-base sm:text-xl font-mono font-semibold tabular-nums text-slate-900 mt-1 sm:mt-1.5 whitespace-nowrap">
                    <span className="text-sky-700">Z1 {weekTotals.z1SharePct.toFixed(0)}%</span>
                    <span className="text-slate-300 mx-1 sm:mx-2">/</span>
                    <span className="text-amber-700">Z2 {weekTotals.z2SharePct.toFixed(0)}%</span>
                  </div>
                  <div className="text-[10.5px] sm:text-xs font-mono text-slate-500 mt-1 sm:mt-1.5 leading-snug">
                    Z1 {formatDuration(weekTotals.z1Min)} · Z2 {formatDuration(weekTotals.z2Min)} · Duo {formatDuration(weekTotals.bothMin)}
                  </div>
                </div>
              </div>

              <RegimePieBreakdown
                title="Quote-part sur 7 jours (Zones 1, 2, Les 2 & ECS)"
                subtitle="Répartition cumulée sur la semaine glissante entre Zone 1 seule, Zone 2 seule, Zones 1+2 et Ballon ECS"
                metric={pieMetric}
                onChangeMetric={setPieMetric}
                hoverRegime={hoverPieRegime}
                onHoverRegime={setHoverPieRegime}
                slices={[
                  {
                    regime: 'heating_z1',
                    label: 'Zone 1 seule · Maison',
                    elecKwh: weekTotals.z1Elec,
                    costEur: weekTotals.z1Cost,
                    minutes: weekTotals.z1Min,
                  },
                  {
                    regime: 'heating_z2',
                    label: 'Zone 2 seule · Salon Suz',
                    elecKwh: weekTotals.z2Elec,
                    costEur: weekTotals.z2Cost,
                    minutes: weekTotals.z2Min,
                  },
                  {
                    regime: 'heating_both',
                    label: 'Zones 1 + 2 simultanées',
                    elecKwh: weekTotals.bothElec,
                    costEur: weekTotals.bothCost,
                    minutes: weekTotals.bothMin,
                  },
                  {
                    regime: 'dhw',
                    label: 'ECS (Ballon)',
                    elecKwh: weekTotals.dhwElec,
                    costEur: weekTotals.dhwCost,
                    minutes: weekTotals.dhwMin,
                  },
                ]}
              />

              {/* 7-day stacked bar chart */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Comparatif journalier par régime (7 derniers jours)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Cliquez sur une journée pour ouvrir sa chronologie détaillée
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setWeekMetric('kwh')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                        weekMetric === 'kwh'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      Énergie (kWh)
                    </button>
                    <button
                      type="button"
                      onClick={() => setWeekMetric('hours')}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                        weekMetric === 'hours'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      Durée (heures)
                    </button>
                  </div>
                </div>

                {(() => {
                  const wW = 760;
                  const wH = 220;
                  const padL = 42;
                  const padR = 16;
                  const padT = 16;
                  const padB = 30;
                  const pW = wW - padL - padR;
                  const pH = wH - padT - padB;
                  const maxBar = Math.max(
                    1,
                    ...weekHistory.map((d) => {
                      const s = d.zoneStats;
                      if (!s) return 0;
                      if (weekMetric === 'kwh') {
                        return (
                          getRegimeKwh(s, 'heating_z1') +
                          getRegimeKwh(s, 'heating_z2') +
                          getRegimeKwh(s, 'heating_both') +
                          getRegimeKwh(s, 'dhw')
                        );
                      }
                      return (
                        (getRegimeMin(s, 'heating_z1') +
                          getRegimeMin(s, 'heating_z2') +
                          getRegimeMin(s, 'heating_both') +
                          getRegimeMin(s, 'dhw')) /
                        60
                      );
                    })
                  );
                  const step = pW / Math.max(1, weekHistory.length);
                  const bW = Math.min(48, step * 0.56);

                  return (
                    <svg
                      viewBox={`0 0 ${wW} ${wH}`}
                      className="w-full h-auto"
                      role="img"
                      aria-label="Historique sur 7 jours par zone"
                      onMouseLeave={() => setHoverWeekIdx(null)}
                    >
                      {[0, 0.25, 0.5, 0.75, 1].map((r, idx) => {
                        const y = padT + pH - r * pH;
                        return (
                          <g key={idx}>
                            <line
                              x1={padL}
                              y1={y}
                              x2={wW - padR}
                              y2={y}
                              stroke="#E2E8F0"
                              strokeWidth="1"
                            />
                            <text
                              x={padL - 8}
                              y={y + 4}
                              textAnchor="end"
                              className="fill-slate-400 text-[10px] font-mono"
                            >
                              {Math.round(r * maxBar)}
                              {weekMetric === 'hours' ? 'h' : ''}
                            </text>
                          </g>
                        );
                      })}
                      {weekHistory.map((d, i) => {
                        const s = d.zoneStats;
                        const vZ1 =
                          weekMetric === 'kwh'
                            ? getRegimeKwh(s, 'heating_z1')
                            : getRegimeMin(s, 'heating_z1') / 60;
                        const vZ2 =
                          weekMetric === 'kwh'
                            ? getRegimeKwh(s, 'heating_z2')
                            : getRegimeMin(s, 'heating_z2') / 60;
                        const vBoth =
                          weekMetric === 'kwh'
                            ? getRegimeKwh(s, 'heating_both')
                            : getRegimeMin(s, 'heating_both') / 60;
                        const vDhw =
                          weekMetric === 'kwh'
                            ? getRegimeKwh(s, 'dhw')
                            : getRegimeMin(s, 'dhw') / 60;

                        const segments = [
                          { val: vZ1, fill: '#0284C7' },
                          { val: vZ2, fill: '#D97706' },
                          { val: vBoth, fill: '#7C3AED' },
                          { val: vDhw, fill: '#059669' },
                        ];
                        const xc = padL + i * step + step / 2;
                        const x = xc - bW / 2;
                        let curY = padT + pH;

                        return (
                          <g
                            key={d.dayYmd}
                            className="cursor-pointer"
                            onMouseEnter={() => setHoverWeekIdx(i)}
                            onClick={() => selectDate(d.dayYmd)}
                          >
                            {segments.map((seg, si) => {
                              const h = (seg.val / maxBar) * pH;
                              curY -= h;
                              return (
                                <rect
                                  key={si}
                                  x={x}
                                  y={curY}
                                  width={bW}
                                  height={Math.max(0, h)}
                                  fill={seg.fill}
                                  opacity={hoverWeekIdx === null || hoverWeekIdx === i ? 0.92 : 0.6}
                                />
                              );
                            })}
                            <text
                              x={xc}
                              y={wH - 8}
                              textAnchor="middle"
                              className="fill-slate-600 text-[10px] font-mono"
                            >
                              {formatFrenchShortDate(d.dayYmd, todayYmd)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}

                {/* Legend */}
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 pt-1">
                  {(['heating_z1', 'heating_z2', 'heating_both', 'dhw'] as ZoneStatRegime[]).map(
                    (reg) => (
                      <span key={reg} className="inline-flex items-center gap-1.5">
                        <span className={`w-2.5 h-2.5 rounded-xs inline-block ${REGIME_STYLES[reg].dotBg}`} />
                        {REGIME_STYLES[reg].short}
                      </span>
                    )
                  )}
                </div>
              </div>

              {/* 7-day table */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="text-left font-medium py-2.5 pr-4">Journée (00h→00h)</th>
                      <th className="text-right font-medium py-2.5 px-2.5">T° ext.</th>
                      <th className="text-right font-medium py-2.5 px-2.5">Actif</th>
                      <th className="text-right font-medium py-2.5 px-2.5 text-sky-700">Zone 1</th>
                      <th className="text-right font-medium py-2.5 px-2.5 text-amber-700">Zone 2</th>
                      <th className="text-right font-medium py-2.5 px-2.5 text-violet-700">Z1 + Z2</th>
                      <th className="text-right font-medium py-2.5 px-2.5 text-emerald-700">ECS</th>
                      <th className="text-right font-medium py-2.5 px-2.5">Élec (kWh)</th>
                      <th className="text-right font-medium py-2.5 px-2.5">COP</th>
                      <th className="text-right font-medium py-2.5 pl-2.5">Coût</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {[...weekHistory].reverse().map((d) => {
                      const s = d.zoneStats;
                      const cop =
                        s && s.totalElecKwh > 0.05 ? s.totalThermalKwh / s.totalElecKwh : 0;
                      return (
                        <tr
                          key={d.dayYmd}
                          onClick={() => selectDate(d.dayYmd)}
                          className="hover:bg-slate-50 cursor-pointer"
                        >
                          <td className="py-2.5 pr-4 font-medium text-slate-900 whitespace-nowrap">
                            {formatFrenchShortDate(d.dayYmd, todayYmd)}{' '}
                            <span className="text-xs font-mono text-slate-400">{d.dayYmd}</span>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                            {s?.outdoorAvg !== null && s?.outdoorAvg !== undefined
                              ? `${s.outdoorAvg.toFixed(1)}°`
                              : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {s ? formatDuration(s.activeMinutes) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-sky-700 whitespace-nowrap">
                            {s ? formatDuration(getRegimeMin(s, 'heating_z1')) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                            {s ? formatDuration(getRegimeMin(s, 'heating_z2')) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-violet-700 whitespace-nowrap">
                            {s ? formatDuration(getRegimeMin(s, 'heating_both')) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-emerald-700 whitespace-nowrap">
                            {s ? formatDuration(getRegimeMin(s, 'dhw')) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                            {s ? s.totalElecKwh.toFixed(2) : '—'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-emerald-700">
                            {cop > 0 ? cop.toFixed(2) : '—'}
                          </td>
                          <td className="py-2.5 pl-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {s ? `${s.totalCostEur.toFixed(2)} €` : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* SINGLE-DAY LOADING / ERROR STATES */}
      {viewMode === 'day' && dayLoading && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
          Chargement des sondes MELCloud pour le {selectedYmd}…
        </div>
      )}

      {viewMode === 'day' && dayError && !dayLoading && (
        <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-xs text-red-700">
          {dayError}
        </div>
      )}

      {/* SINGLE-DAY FULL ANALYTICS */}
      {viewMode === 'day' && !dayLoading && stats && (
        <>
          {/* 4 Enriched Regime KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Card 1: Zone 1 Solo */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-sky-900">
                  <span className="w-2.5 h-2.5 rounded-xs bg-sky-600 inline-block shrink-0" />
                  Zone 1 seule · Maison
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {z1Stat ? `${z1Stat.pctActive.toFixed(1)}% actif` : '0%'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {formatDuration(z1Stat?.minutes ?? 0)}
                </div>
                <div className="text-sm font-mono font-semibold tabular-nums text-sky-700">
                  {formatWatts(z1Stat?.avgElecW ?? 0)} moy.
                </div>
              </div>
              <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between gap-2">
                <span>
                  {z1Stat?.cycles ?? 0} cycle(s)
                  {z1Stat?.avgCycleMin ? ` · moy ${z1Stat.avgCycleMin}m` : ''}
                </span>
                {z1Stat?.maxElecW ? <span>pic {formatWatts(z1Stat.maxElecW)}</span> : null}
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
                <span className="font-semibold text-slate-800">{(z1Stat?.elecKwh ?? 0).toFixed(2)} kWh él.</span>
                <span>{((z1Stat?.avgThermalW ?? 0) / 1000).toFixed(2)} kW th.</span>
                <span className="font-semibold text-slate-700">{(z1Stat?.costEur ?? 0).toFixed(2)} €</span>
              </div>
            </div>

            {/* Card 2: Zone 2 Solo */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-amber-900">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block shrink-0" />
                  Zone 2 seule · Salon Suz
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {z2Stat ? `${z2Stat.pctActive.toFixed(1)}% actif` : '0%'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {formatDuration(z2Stat?.minutes ?? 0)}
                </div>
                <div className="text-sm font-mono font-semibold tabular-nums text-amber-700">
                  {formatWatts(z2Stat?.avgElecW ?? 0)} moy.
                </div>
              </div>
              <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between gap-2">
                <span>
                  {z2Stat?.cycles ?? 0} cycle(s)
                  {z2Stat?.avgCycleMin ? ` · moy ${z2Stat.avgCycleMin}m` : ''}
                </span>
                {z2Stat?.maxElecW ? <span>pic {formatWatts(z2Stat.maxElecW)}</span> : null}
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
                <span className="font-semibold text-slate-800">{(z2Stat?.elecKwh ?? 0).toFixed(2)} kWh él.</span>
                <span>{((z2Stat?.avgThermalW ?? 0) / 1000).toFixed(2)} kW th.</span>
                <span className="font-semibold text-slate-700">{(z2Stat?.costEur ?? 0).toFixed(2)} €</span>
              </div>
            </div>

            {/* Card 3: Zones 1 + 2 Both */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-violet-900">
                  <span className="w-2.5 h-2.5 rounded-xs bg-violet-600 inline-block shrink-0" />
                  Zones 1 + 2 simultanées
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {bothStat ? `${bothStat.pctActive.toFixed(1)}% actif` : '0%'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {formatDuration(bothStat?.minutes ?? 0)}
                </div>
                <div className="text-sm font-mono font-semibold tabular-nums text-violet-700">
                  {formatWatts(bothStat?.avgElecW ?? 0)} moy.
                </div>
              </div>
              <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between gap-2">
                <span>
                  {bothStat?.cycles ?? 0} cycle(s)
                  {bothStat?.avgCycleMin ? ` · moy ${bothStat.avgCycleMin}m` : ''}
                </span>
                {bothStat?.maxElecW ? <span>pic {formatWatts(bothStat.maxElecW)}</span> : null}
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
                <span className="font-semibold text-slate-800">{(bothStat?.elecKwh ?? 0).toFixed(2)} kWh él.</span>
                <span>{((bothStat?.avgThermalW ?? 0) / 1000).toFixed(2)} kW th.</span>
                <span className="font-semibold text-slate-700">{(bothStat?.costEur ?? 0).toFixed(2)} €</span>
              </div>
            </div>

            {/* Card 4: ECS + Veille */}
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-900">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block shrink-0" />
                  ECS (Ballon) · Veille
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  Veille {idleStat ? `${idleStat.pctTotal.toFixed(0)}% / 24h` : '0%'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900">
                  {formatDuration(dhwStat?.minutes ?? 0)}
                </div>
                <div className="text-sm font-mono font-semibold tabular-nums text-emerald-700">
                  {formatWatts(dhwStat?.avgElecW ?? 0)}
                </div>
              </div>
              <div className="text-[11px] font-mono text-slate-500 flex items-center justify-between gap-2">
                <span>
                  {dhwStat?.cycles ?? 0} charge(s)
                  {dhwStat?.longestCycleMin ? ` · max ${dhwStat.longestCycleMin}m` : ''}
                </span>
                {dhwStat?.maxFlowTemp ? <span>départ max {dhwStat.maxFlowTemp.toFixed(1)}°</span> : null}
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
                <span>ECS {(dhwStat?.elecKwh ?? 0).toFixed(2)} kWh</span>
                <span>Veille {formatDuration(idleStat?.minutes ?? 0)}</span>
                <span className="font-semibold text-slate-700">{(dhwStat?.costEur ?? 0).toFixed(2)} €</span>
              </div>
            </div>
          </div>

          {/* Daily Camembert / Quote-part Breakdown */}
          <RegimePieBreakdown
            title={`Quote-part journalière · ${formatFrenchShortDate(selectedYmd, todayYmd)}`}
            subtitle="Part de Zone 1 seule, Zone 2 seule, Zones 1+2 et ECS sur la consommation et le temps actif de la journée"
            metric={pieMetric}
            onChangeMetric={setPieMetric}
            hoverRegime={hoverPieRegime}
            onHoverRegime={setHoverPieRegime}
            slices={[
              {
                regime: 'heating_z1',
                label: 'Zone 1 seule · Maison',
                elecKwh: z1Stat?.elecKwh ?? 0,
                costEur: z1Stat?.costEur ?? 0,
                minutes: z1Stat?.minutes ?? 0,
              },
              {
                regime: 'heating_z2',
                label: 'Zone 2 seule · Salon Suz',
                elecKwh: z2Stat?.elecKwh ?? 0,
                costEur: z2Stat?.costEur ?? 0,
                minutes: z2Stat?.minutes ?? 0,
              },
              {
                regime: 'heating_both',
                label: 'Zones 1 + 2 simultanées',
                elecKwh: bothStat?.elecKwh ?? 0,
                costEur: bothStat?.costEur ?? 0,
                minutes: bothStat?.minutes ?? 0,
              },
              {
                regime: 'dhw',
                label: 'ECS (Ballon)',
                elecKwh: dhwStat?.elecKwh ?? 0,
                costEur: dhwStat?.costEur ?? 0,
                minutes: dhwStat?.minutes ?? 0,
              },
              ...(() => {
                const defStat = byRegime.get('defrost');
                if (!defStat || (defStat.elecKwh <= 0.01 && defStat.minutes <= 0)) return [];
                return [
                  {
                    regime: 'defrost' as ZoneStatRegime,
                    label: 'Dégivrage unité ext.',
                    elecKwh: defStat.elecKwh,
                    costEur: defStat.costEur,
                    minutes: defStat.minutes,
                  },
                ];
              })(),
            ]}
          />

          {/* Interactive Minute-by-Minute / Hourly Activity Timeline */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-slate-500" />
                  Chronologie des régimes de chauffe
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Survolez ou touchez un bloc pour inspecter la plage horaire, la puissance moyenne et les départs d’eau
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                {(['heating_z1', 'heating_z2', 'heating_both', 'dhw', 'idle'] as ZoneStatRegime[]).map(
                  (reg) => (
                    <span key={reg} className="inline-flex items-center gap-1.5">
                      <span className={`w-2.5 h-2.5 rounded-xs inline-block ${REGIME_STYLES[reg].dotBg}`} />
                      {REGIME_STYLES[reg].short}
                    </span>
                  )
                )}
              </div>
            </div>

            <div className="space-y-2">
              <svg
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full h-11 rounded-lg overflow-hidden border border-slate-200 bg-slate-50"
                role="img"
                aria-label="Chronologie des zones actives"
              >
                {segRects.map((r) => {
                  const isSelected =
                    inspectedSeg && r.idx === (selectedSegIdx ?? stats.timeline.length - 1);
                  return (
                    <rect
                      key={`${r.seg.startIso}-${r.idx}`}
                      x={r.x}
                      y={0}
                      width={r.w}
                      height={svgH}
                      fill={REGIME_STYLES[r.seg.regime].fillHex}
                      opacity={selectedSegIdx === null || isSelected ? 1 : 0.72}
                      className="cursor-pointer transition-opacity"
                      onMouseEnter={() => setSelectedSegIdx(r.idx)}
                      onClick={() => setSelectedSegIdx(r.idx)}
                    />
                  );
                })}
              </svg>

              {stats.timeline.length > 0 && (
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                  <span>{stats.timeline[0].startLabel}</span>
                  <span>
                    {stats.timeline[Math.floor(stats.timeline.length / 2)]?.startLabel ?? ''}
                  </span>
                  <span>{stats.timeline[stats.timeline.length - 1].endLabel}</span>
                </div>
              )}
            </div>

            {inspectedSeg && (
              <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`px-2 py-0.5 rounded border font-semibold ${REGIME_STYLES[inspectedSeg.regime].badgeBg} ${REGIME_STYLES[inspectedSeg.regime].badgeText}`}
                  >
                    {REGIME_STYLES[inspectedSeg.regime].short}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {inspectedSeg.startLabel} → {inspectedSeg.endLabel} ({formatDuration(inspectedSeg.minutes)})
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-slate-600">
                  <span>
                    Puissance moy. <strong className="text-slate-900">{formatWatts(inspectedSeg.avgElecW)}</strong>
                  </span>
                  <span>
                    Énergie <strong className="text-slate-900">{inspectedSeg.elecKwh.toFixed(2)} kWh</strong>
                  </span>
                  {inspectedSeg.flowZ1 !== null && <span>Z1 {inspectedSeg.flowZ1.toFixed(1)}°</span>}
                  {inspectedSeg.flowZ2 !== null && <span>Z2 {inspectedSeg.flowZ2.toFixed(1)}°</span>}
                  {inspectedSeg.primaryFlow !== null && inspectedSeg.primaryReturn !== null && (
                    <span>
                      Primaire {inspectedSeg.primaryFlow.toFixed(1)}° / {inspectedSeg.primaryReturn.toFixed(1)}°
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 24-Hour Stacked Zone Breakdown (00h -> 23h) */}
          {hourlyBreakdown.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <BarChart3 className="w-4 h-4 text-slate-500" />
                    Consommation heure par heure par zone (00h → 23h)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Survolez ou touchez une barre horaire pour voir les kWh, Watts moyens et minutes par régime
                  </p>
                </div>
                {inspectedHour && (
                  <div className="text-xs font-mono tabular-nums text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-slate-900">{inspectedHour.label}</span>
                    <span>{inspectedHour.totalKwh.toFixed(2)} kWh</span>
                    <span>{formatWatts(inspectedHour.avgElecW)}</span>
                    {inspectedHour.z1Min > 0 && <span className="text-sky-700">Z1 {inspectedHour.z1Min}m</span>}
                    {inspectedHour.z2Min > 0 && <span className="text-amber-700">Z2 {inspectedHour.z2Min}m</span>}
                    {inspectedHour.bothMin > 0 && <span className="text-violet-700">Z1+2 {inspectedHour.bothMin}m</span>}
                    {inspectedHour.dhwMin > 0 && <span className="text-emerald-700">ECS {inspectedHour.dhwMin}m</span>}
                  </div>
                )}
              </div>

              {(() => {
                const hW = 860;
                const hH = 190;
                const pL = 38;
                const pR = 12;
                const pT = 14;
                const pB = 26;
                const plotW = hW - pL - pR;
                const plotH = hH - pT - pB;
                const step = plotW / Math.max(1, hourlyBreakdown.length);
                const barW = Math.max(8, Math.min(24, step * 0.64));

                return (
                  <svg
                    viewBox={`0 0 ${hW} ${hH}`}
                    className="w-full h-auto"
                    role="img"
                    aria-label="Consommation horaire par zone"
                    onMouseLeave={() => setHoverHourIdx(null)}
                  >
                    {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
                      const y = pT + plotH - r * plotH;
                      return (
                        <g key={i}>
                          <line x1={pL} y1={y} x2={hW - pR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                          <text
                            x={pL - 6}
                            y={y + 4}
                            textAnchor="end"
                            className="fill-slate-400 text-[10px] font-mono"
                          >
                            {(r * maxHourKwh).toFixed(1)}
                          </text>
                        </g>
                      );
                    })}
                    {hourlyBreakdown.map((hb, idx) => {
                      const xc = pL + idx * step + step / 2;
                      const x = xc - barW / 2;
                      const parts = [
                        { val: hb.z1Kwh, fill: '#0284C7' },
                        { val: hb.z2Kwh, fill: '#D97706' },
                        { val: hb.bothKwh, fill: '#7C3AED' },
                        { val: hb.dhwKwh, fill: '#059669' },
                      ];
                      let curY = pT + plotH;
                      return (
                        <g
                          key={hb.hour}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoverHourIdx(idx)}
                          onClick={() => setHoverHourIdx(idx)}
                        >
                          <rect
                            x={x - 2}
                            y={pT}
                            width={barW + 4}
                            height={plotH}
                            fill="transparent"
                          />
                          {parts.map((pt, pi) => {
                            const bh = (pt.val / maxHourKwh) * plotH;
                            curY -= bh;
                            return (
                              <rect
                                key={pi}
                                x={x}
                                y={curY}
                                width={barW}
                                height={Math.max(0, bh)}
                                fill={pt.fill}
                                opacity={hoverHourIdx === null || hoverHourIdx === idx ? 0.92 : 0.6}
                              />
                            );
                          })}
                          {idx % 2 === 0 && (
                            <text
                              x={xc}
                              y={hH - 6}
                              textAnchor="middle"
                              className="fill-slate-500 text-[10px] font-mono"
                            >
                              {hb.label}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </svg>
                );
              })()}
            </div>
          )}

          {/* Per-Zone Net Attribution (Zone 1 vs Zone 2) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-slate-500" />
                Bilan net par zone (Solo mesuré + Partagé Z1+Z2 estimé)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Quand les deux zones chauffent ensemble, l’énergie est répartie selon le poids hydraulique (16 radiateurs Z1 vs 1 radiateur Z2, modulé par le ΔT)
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {stats.zones.map((z) => {
                const isZ1 = z.zoneId === 1;
                const accentText = isZ1 ? 'text-sky-700' : 'text-amber-700';
                const fillHex = isZ1 ? '#0284C7' : '#D97706';
                return (
                  <div
                    key={z.zoneId}
                    className="border border-slate-200 rounded-xl p-4 space-y-3 bg-slate-50/50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-sm text-slate-900 truncate">{z.name}</div>
                      <span className={`text-sm font-mono font-semibold tabular-nums ${accentText}`}>
                        {z.sharePct.toFixed(1)} % du chauffage
                      </span>
                    </div>

                    <svg
                      viewBox="0 0 100 6"
                      preserveAspectRatio="none"
                      className="w-full h-2 rounded-full bg-slate-200 overflow-hidden"
                    >
                      <rect x={0} y={0} width={Math.max(0, Math.min(100, z.sharePct))} height={6} fill={fillHex} />
                    </svg>

                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div>
                        <div className="text-[11px] text-slate-500">Temps actif total</div>
                        <div className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                          {formatDuration(z.totalActiveMinutes)}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {formatDuration(z.soloMinutes)} solo · {formatDuration(z.sharedMinutes)} duo
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">Puissance moy.</div>
                        <div className={`text-sm font-mono font-semibold tabular-nums ${accentText}`}>
                          {formatWatts(z.avgActiveWatts)}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {z.totalThermalKwh.toFixed(1)} kWh th.
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-slate-500">Élec &amp; Coût</div>
                        <div className="text-sm font-mono font-semibold tabular-nums text-slate-900">
                          {z.totalElecKwh.toFixed(2)} kWh
                        </div>
                        <div className="text-[11px] font-mono text-slate-600 font-semibold">
                          {z.totalCostEur.toFixed(2)} €
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between text-[11px] font-mono text-slate-500">
                      <span>Solo mesuré : {z.soloElecKwh.toFixed(2)} kWh</span>
                      <span>Partagé Z1+Z2 est. : {z.sharedElecKwh.toFixed(2)} kWh</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Enriched Detailed Comparison Table */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Zap className="w-4 h-4 text-slate-500" />
                Détail comparatif par régime de fonctionnement
              </h3>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                Tarif actif : {state.tariff.currentPriceEurPerKwh.toFixed(4)} €/kWh
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
                    <th className="text-left font-medium py-2.5 pr-4">Régime</th>
                    <th className="text-right font-medium py-2.5 px-2">Durée</th>
                    <th className="text-right font-medium py-2.5 px-2">% actif</th>
                    <th className="text-right font-medium py-2.5 px-2">Puiss. moy (min–max)</th>
                    <th className="text-right font-medium py-2.5 px-2">Cycles (moy / max)</th>
                    <th className="text-right font-medium py-2.5 px-2">Élec (HP / HC)</th>
                    <th className="text-right font-medium py-2.5 px-2">Therm.</th>
                    <th className="text-right font-medium py-2.5 px-2">COP</th>
                    <th className="text-right font-medium py-2.5 px-2">T° ext</th>
                    <th className="text-right font-medium py-2.5 px-2">Départ (max) / ΔT</th>
                    <th className="text-right font-medium py-2.5 pl-2">Coût</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.regimes.map((r) => {
                    const st = REGIME_STYLES[r.regime];
                    const shortCount = r.shortCyclesCount ?? 0;
                    return (
                      <tr key={r.regime} className="hover:bg-slate-50">
                        <td className="py-2.5 pr-4">
                          <div className="flex items-center gap-2">
                            <span className={`w-2.5 h-2.5 rounded-xs shrink-0 ${st.dotBg}`} />
                            <div>
                              <div className="font-medium text-slate-900 whitespace-nowrap">{r.label}</div>
                              <div className="text-[11px] text-slate-500">{r.sublabel}</div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatDuration(r.minutes)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600">
                          {r.regime === 'idle' ? `(${r.pctTotal.toFixed(0)}%)` : `${r.pctActive.toFixed(1)}%`}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{formatWatts(r.avgElecW)}</div>
                          {r.regime !== 'idle' && (r.maxElecW ?? 0) > 0 && (
                            <div className="text-[10px] text-slate-500">
                              {r.minElecW ?? 0}–{r.maxElecW} W
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-800">
                            {r.cycles}
                            {r.avgCycleMin ? (
                              <span className="text-xs text-slate-500">
                                {' '}
                                ({r.avgCycleMin}m / {r.longestCycleMin ?? r.avgCycleMin}m)
                              </span>
                            ) : null}
                          </div>
                          {r.regime !== 'idle' && shortCount > 0 && (
                            <div className="text-[10px] text-amber-700 font-medium">
                              {shortCount} court(s) &lt;15m
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                          <div className="text-slate-900 font-medium">{r.elecKwh.toFixed(2)} kWh</div>
                          {state.tariff.plan !== 'base' && r.elecKwh > 0 && (
                            <div className="text-[10px] text-slate-500">
                              {(r.peakKwh ?? 0).toFixed(1)} / {(r.offPeakKwh ?? 0).toFixed(1)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                          {r.thermalKwh.toFixed(1)} kWh
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums font-medium text-emerald-700">
                          {r.avgCop > 0 ? r.avgCop.toFixed(2) : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600">
                          {r.avgOutdoorTemp !== null && r.avgOutdoorTemp !== undefined
                            ? `${r.avgOutdoorTemp.toFixed(1)}°`
                            : '—'}
                        </td>
                        <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {r.avgFlowTemp !== null ? (
                            <div>
                              <span>{r.avgFlowTemp.toFixed(1)}°</span>
                              {r.maxFlowTemp ? (
                                <span className="text-[10px] text-slate-400"> ({r.maxFlowTemp.toFixed(0)}°)</span>
                              ) : null}
                              <span> / {r.avgDeltaTK !== null ? `${r.avgDeltaTK.toFixed(1)}K` : '—'}</span>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {r.costEur.toFixed(2)} €
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Recent Transitions Audit Ledger */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <Activity className="w-4 h-4 text-slate-500" />
                Journal des basculements récents (contrôle Z1 / Z2 / Z1+Z2 / ECS)
              </h3>
              <span className="text-xs text-slate-500">
                {stats.recentTransitions.length} transition(s) récente(s)
              </span>
            </div>

            {stats.recentTransitions.length === 0 ? (
              <div className="text-xs text-slate-500 py-2">
                Aucune transition détectée sur la fenêtre observée.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {stats.recentTransitions.map((tr, i) => (
                  <div
                    key={`${tr.timestamp}-${i}`}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums w-12">
                        {tr.label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-medium ${REGIME_STYLES[tr.fromRegime].badgeBg} ${REGIME_STYLES[tr.fromRegime].badgeText}`}
                      >
                        {REGIME_STYLES[tr.fromRegime].short}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        →
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded border font-semibold ${REGIME_STYLES[tr.toRegime].badgeBg} ${REGIME_STYLES[tr.toRegime].badgeText}`}
                      >
                        {REGIME_STYLES[tr.toRegime].short}
                      </span>
                    </div>
                    <span className="text-slate-600 truncate max-w-full sm:max-w-md flex items-center gap-1.5">
                      <Flame className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      {tr.reason}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
