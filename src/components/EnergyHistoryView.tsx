import { useEffect, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Download, Loader2 } from 'lucide-react';
import type { DayZoneArchive, EcodanState, EnergyHistoryPoint } from '../shared/types.ts';

interface EnergyHistoryViewProps {
  state: EcodanState;
  onFetchDay?: (ymd: string) => Promise<DayZoneArchive>;
}

type RangeKey = 'today' | 'yesterday' | 'custom' | '14d' | '12m';

function getParisTodayYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftYmdStr(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function EnergyHistoryView({ state, onFetchDay }: EnergyHistoryViewProps) {
  const [range, setRange] = useState<RangeKey>('today');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [customYmd, setCustomYmd] = useState<string>(() => shiftYmdStr(getParisTodayYmd(), -2));
  const [customArchive, setCustomArchive] = useState<DayZoneArchive | null>(null);
  const [loadingCustom, setLoadingCustom] = useState(false);

  const todayYmd = getParisTodayYmd();
  const minYmd = shiftYmdStr(todayYmd, -30);

  useEffect(() => {
    if (range !== 'custom' || !onFetchDay) return;
    let cancelled = false;
    setLoadingCustom(true);
    onFetchDay(customYmd)
      .then((res) => {
        if (!cancelled) setCustomArchive(res);
      })
      .catch(() => {
        if (!cancelled) setCustomArchive(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingCustom(false);
      });
    return () => {
      cancelled = true;
    };
  }, [range, customYmd, onFetchDay]);

  const series: EnergyHistoryPoint[] =
    range === 'today'
      ? state.hourlyHistory
      : range === 'yesterday'
      ? state.yesterdayHourlyHistory ?? []
      : range === 'custom'
      ? customArchive?.hourlyHistory ?? []
      : range === '14d'
      ? state.dailyHistory
      : state.monthlyHistory;

  const totalHp = series.reduce((a, b) => a + b.elecPeakKwh, 0);
  const totalHc = series.reduce((a, b) => a + b.elecOffPeakKwh, 0);
  const totalElec = totalHp + totalHc;
  const totalThermal = series.reduce((a, b) => a + b.thermalKwh, 0);
  const totalCost = series.reduce((a, b) => a + b.costEur, 0);
  const meanCop = totalElec > 0 ? totalThermal / totalElec : 0;

  const yestElec = (state.yesterdayHourlyHistory ?? []).reduce(
    (a, b) => a + b.elecPeakKwh + b.elecOffPeakKwh,
    0
  );
  const yestCost = (state.yesterdayHourlyHistory ?? []).reduce((a, b) => a + b.costEur, 0);

  const handleExportCsv = () => {
    const headers = ['Période', 'Élec HP (kWh)', 'Élec HC (kWh)', 'Élec Total (kWh)', 'Thermique (kWh)', 'COP moyen', 'T° ext (°C)', 'Coût (€)'];
    const rows = series.map((p) => [
      p.label,
      p.elecPeakKwh.toFixed(2),
      p.elecOffPeakKwh.toFixed(2),
      (p.elecPeakKwh + p.elecOffPeakKwh).toFixed(2),
      p.thermalKwh.toFixed(2),
      p.avgCop.toFixed(2),
      p.avgOutdoorTemp !== null ? p.avgOutdoorTemp.toFixed(1) : '',
      p.costEur.toFixed(2),
    ]);
    const csv = [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ecodan-zubadan-${range}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Chart geometry
  const width = 820;
  const height = 240;
  const padL = 44;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxVal = Math.max(1, Math.ceil(Math.max(...series.map((p) => p.elecPeakKwh + p.elecOffPeakKwh)) * 1.2));
  const barStep = plotW / Math.max(1, series.length);
  const barW = Math.max(6, Math.min(28, barStep * 0.62));

  const activePt = hoverIdx !== null ? series[hoverIdx] : series[series.length - 1];

  const isBasePlan = state.tariff.plan === 'base';

  return (
    <div className="space-y-6">
      {/* Period Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Électricité consommée</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900 mt-1">
            {totalElec.toFixed(1)} kWh
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            {isBasePlan
              ? `Tarif Base · ${state.tariff.basePriceEur.toFixed(4)} €/kWh`
              : `HP ${totalHp.toFixed(1)} · HC ${totalHc.toFixed(1)}`}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Chaleur produite</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-amber-700 mt-1">
            {totalThermal.toFixed(1)} kWh
          </div>
          <div className="text-xs text-slate-500 font-mono tabular-nums mt-1">
            Dont {Math.max(0, totalThermal - totalElec).toFixed(1)} kWh air extérieur
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">COP moyen période</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-emerald-700 mt-1">
            {meanCop.toFixed(2)}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Rendement global Zubadan
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Coût estimé</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900 mt-1">
            {totalCost.toFixed(2)} €
          </div>
          <div className="text-xs text-slate-500 mt-1">
            Tarif actif : {state.tariff.plan.toUpperCase()}
          </div>
        </div>
      </div>

      {/* Bar Chart Panel */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'today', label: 'Aujourd’hui (00h–00h)' },
                  { id: 'yesterday', label: 'Hier (00h–00h)' },
                  { id: '14d', label: '14 jours' },
                  { id: '12m', label: '12 mois' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setRange(tab.id);
                    setHoverIdx(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    range === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {onFetchDay && (
              <div className="inline-flex items-center gap-1 border border-slate-200 rounded-lg px-1.5 py-1 bg-white">
                <button
                  type="button"
                  aria-label="Jour précédent"
                  disabled={(range === 'custom' ? customYmd : todayYmd) <= minYmd}
                  onClick={() => {
                    const base =
                      range === 'today'
                        ? todayYmd
                        : range === 'yesterday'
                        ? shiftYmdStr(todayYmd, -1)
                        : range === 'custom'
                        ? customYmd
                        : todayYmd;
                    const next = shiftYmdStr(base, -1);
                    if (next >= minYmd) {
                      setCustomYmd(next);
                      setRange('custom');
                      setHoverIdx(null);
                    }
                  }}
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
                    value={
                      range === 'today'
                        ? todayYmd
                        : range === 'yesterday'
                        ? shiftYmdStr(todayYmd, -1)
                        : customYmd
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (!val) return;
                      if (val === todayYmd) {
                        setRange('today');
                      } else if (val === shiftYmdStr(todayYmd, -1)) {
                        setRange('yesterday');
                      } else {
                        setCustomYmd(val);
                        setRange('custom');
                      }
                      setHoverIdx(null);
                    }}
                    className="text-xs font-mono bg-transparent text-slate-700 focus:outline-none"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Jour suivant"
                  disabled={range !== 'custom' && range !== 'yesterday'}
                  onClick={() => {
                    const base =
                      range === 'yesterday'
                        ? shiftYmdStr(todayYmd, -1)
                        : customYmd;
                    const next = shiftYmdStr(base, 1);
                    if (next === todayYmd) {
                      setRange('today');
                    } else if (next === shiftYmdStr(todayYmd, -1)) {
                      setRange('yesterday');
                    } else if (next < todayYmd) {
                      setCustomYmd(next);
                      setRange('custom');
                    }
                    setHoverIdx(null);
                  }}
                  className="p-1 rounded hover:bg-slate-100 text-slate-600 disabled:opacity-40"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                {loadingCustom && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 ml-0.5" />}
              </div>
            )}
          </div>

          <div className="flex items-center gap-4">
            {activePt && (
              <div className="hidden sm:flex items-center gap-3 text-xs font-mono tabular-nums text-slate-600">
                <span className="font-semibold text-slate-900">{activePt.label}</span>
                <span aria-hidden="true">·</span>
                <span>{(activePt.elecPeakKwh + activePt.elecOffPeakKwh).toFixed(2)} kWh él.</span>
                <span aria-hidden="true">·</span>
                <span>COP {activePt.avgCop.toFixed(2)}</span>
                <span aria-hidden="true">·</span>
                <span>{activePt.costEur.toFixed(2)} €</span>
              </div>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter CSV
            </button>
          </div>
        </div>

        <div className="pt-4">
          <div className="flex items-center gap-5 text-xs text-slate-600 mb-3">
            {isBasePlan ? (
              <span className="inline-flex items-center gap-2">
                <span className="w-2.5 h-2.5 bg-sky-600 rounded-xs inline-block" aria-hidden="true" />
                Électricité consommée · Tarif Base (kWh)
              </span>
            ) : (
              <>
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-2.5 bg-sky-600 rounded-xs inline-block" aria-hidden="true" />
                  Heures Pleines (kWh)
                </span>
                <span className="inline-flex items-center gap-2">
                  <span className="w-2.5 h-2.5 bg-emerald-600 rounded-xs inline-block" aria-hidden="true" />
                  Heures Creuses (kWh)
                </span>
              </>
            )}
            {range === 'today' && yestElec > 0 && (
              <span className="ml-auto font-mono tabular-nums text-slate-500">
                Hier (00h–00h) : {yestElec.toFixed(1)} kWh · {yestCost.toFixed(2)} €
              </span>
            )}
          </div>

          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto"
            role="img"
            aria-label="Historique de consommation électrique"
            onMouseLeave={() => setHoverIdx(null)}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
              const y = padT + plotH - r * plotH;
              return (
                <g key={i}>
                  <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                  <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                    {Math.round(r * maxVal)}
                  </text>
                </g>
              );
            })}

            {series.map((pt, i) => {
              const xCenter = padL + i * barStep + barStep / 2;
              const x = xCenter - barW / 2;
              const totalBarElec = pt.elecPeakKwh + pt.elecOffPeakKwh;
              const hcH = isBasePlan ? 0 : (pt.elecOffPeakKwh / maxVal) * plotH;
              const hpH = isBasePlan
                ? (totalBarElec / maxVal) * plotH
                : (pt.elecPeakKwh / maxVal) * plotH;
              const yHc = padT + plotH - hcH;
              const yHp = yHc - hpH;
              const showLabel = series.length <= 14 || i % 3 === 0;

              return (
                <g key={pt.label + i} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                  {!isBasePlan && (
                    <rect
                      x={x}
                      y={yHc}
                      width={barW}
                      height={Math.max(0, hcH)}
                      fill="#16A34A"
                      opacity={hoverIdx === i ? 1 : 0.85}
                      rx="1.5"
                    />
                  )}
                  <rect
                    x={x}
                    y={yHp}
                    width={barW}
                    height={Math.max(0, hpH)}
                    fill="#0284C7"
                    opacity={hoverIdx === i ? 1 : 0.85}
                    rx="1.5"
                  />
                  {showLabel && (
                    <text
                      x={xCenter}
                      y={height - 8}
                      textAnchor="middle"
                      className="fill-slate-500 text-[10px] font-mono"
                    >
                      {pt.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* High-density tabular ledger */}
        <div className="mt-6 border-t border-slate-200 pt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500">
                <th className="text-left font-medium py-2.5 pr-4">Période</th>
                {isBasePlan ? (
                  <th className="text-right font-medium py-2.5 px-3">Élec (kWh)</th>
                ) : (
                  <>
                    <th className="text-right font-medium py-2.5 px-3">HP (kWh)</th>
                    <th className="text-right font-medium py-2.5 px-3">HC (kWh)</th>
                  </>
                )}
                <th className="text-right font-medium py-2.5 px-3">Thermique (kWh)</th>
                <th className="text-right font-medium py-2.5 px-3">COP</th>
                <th className="text-right font-medium py-2.5 px-3">T° ext.</th>
                <th className="text-right font-medium py-2.5 pl-3">Coût</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(range === 'today' || range === 'yesterday' || range === 'custom'
                ? [...series].reverse()
                : series.slice(-10).reverse()
              ).map((pt) => (
                <tr key={pt.dateIso + pt.label} className="h-10 hover:bg-slate-50">
                  <td className="py-2 pr-4 font-medium text-slate-900">{pt.label}</td>
                  {isBasePlan ? (
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                      {(pt.elecPeakKwh + pt.elecOffPeakKwh).toFixed(2)}
                    </td>
                  ) : (
                    <>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                        {pt.elecPeakKwh.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-emerald-700">
                        {pt.elecOffPeakKwh.toFixed(2)}
                      </td>
                    </>
                  )}
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-700">
                    {pt.thermalKwh.toFixed(1)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums font-medium text-slate-900">
                    {pt.avgCop.toFixed(2)}
                  </td>
                  <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                    {pt.avgOutdoorTemp !== null ? `${pt.avgOutdoorTemp.toFixed(1)} °C` : '—'}
                  </td>
                  <td className="py-2 pl-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                    {pt.costEur.toFixed(2)} €
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
