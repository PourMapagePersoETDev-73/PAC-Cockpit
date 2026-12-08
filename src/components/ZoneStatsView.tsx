import { useState } from 'react';
import { Activity, Clock, Download, Flame, Layers, Zap } from 'lucide-react';
import type {
  EcodanState,
  ZoneRegimeStat,
  ZoneStatRegime,
  ZoneTimelineSegment,
} from '../shared/types.ts';

interface ZoneStatsViewProps {
  state: EcodanState;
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

export function ZoneStatsView({ state }: ZoneStatsViewProps) {
  const [selectedDay, setSelectedDay] = useState<'today' | 'yesterday'>('today');
  const [selectedSegIdx, setSelectedSegIdx] = useState<number | null>(null);

  const todayStats = state.zoneStats;
  const yesterdayStats = state.yesterdayZoneStats;
  const stats = selectedDay === 'yesterday' ? yesterdayStats ?? todayStats : todayStats;

  if (!stats) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
        Collecte des données par zone en cours… Patientez quelques secondes lors du prochain
        rafraîchissement MELCloud.
      </div>
    );
  }

  const byRegime = new Map<ZoneStatRegime, ZoneRegimeStat>();
  for (const r of stats.regimes) {
    byRegime.set(r.regime, r);
  }

  const z1Stat = byRegime.get('heating_z1');
  const z2Stat = byRegime.get('heating_z2');
  const bothStat = byRegime.get('heating_both');
  const dhwStat = byRegime.get('dhw');
  const idleStat = byRegime.get('idle');

  const sourceBadge = sourceBadgeLabel(stats.source);
  const totalTimelineMin = Math.max(
    1,
    stats.timeline.reduce((acc, s) => acc + Math.max(1, s.minutes), 0)
  );
  const inspectedSeg: ZoneTimelineSegment | undefined =
    selectedSegIdx !== null && stats.timeline[selectedSegIdx]
      ? stats.timeline[selectedSegIdx]
      : stats.timeline[stats.timeline.length - 1];

  const handleExportCsv = () => {
    const headers = [
      'Régime',
      'Durée (min)',
      'Part temps actif (%)',
      'Part temps total (%)',
      'Puissance élec moy. (W)',
      'Puissance therm moy. (W)',
      'Électricité (kWh)',
      'Thermique (kWh)',
      'COP moyen',
      'Départ moy. (°C)',
      'ΔT moy. (K)',
      'Cycles',
      'Coût (€)',
    ];
    const rows = stats.regimes.map((r) => [
      r.label,
      String(r.minutes),
      r.pctActive.toFixed(1),
      r.pctTotal.toFixed(1),
      String(r.avgElecW),
      String(r.avgThermalW),
      r.elecKwh.toFixed(2),
      r.thermalKwh.toFixed(2),
      r.avgCop.toFixed(2),
      r.avgFlowTemp !== null ? r.avgFlowTemp.toFixed(1) : '',
      r.avgDeltaTK !== null ? r.avgDeltaTK.toFixed(1) : '',
      String(r.cycles),
      r.costEur.toFixed(2),
    ]);

    const zoneRows = [
      [],
      ['Attribution par zone', 'Solo (min)', 'Partagé Z1+Z2 (min)', 'Total actif (min)', 'Puissance moy. (W)', 'Élec Solo (kWh)', 'Élec Partagé (kWh)', 'Élec Total (kWh)', 'Thermique (kWh)', 'Part (%)', 'Coût (€)'],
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
    a.download = `ecodan-stats-par-zone-${selectedDay}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Precompute SVG rectangles for proportional timeline
  const svgW = 1000;
  const svgH = 44;
  let cursorX = 0;
  const segRects = stats.timeline.map((seg, idx) => {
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

  const [zone1Attr, zone2Attr] = stats.zones;
  const getRegimeMin = (snap: typeof todayStats, reg: ZoneStatRegime) =>
    snap?.regimes.find((r) => r.regime === reg)?.minutes ?? 0;

  return (
    <div className="space-y-6">
      {/* Header Summary Banner + 00h-00h Calendar Day Selector */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold text-slate-900">
                Statistiques par zone (00h00 → 00h00)
              </h2>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 text-[11px] font-medium rounded-md border ${sourceBadge.classes}`}
              >
                {sourceBadge.text}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-mono tabular-nums">
              {stats.windowLabel} · {formatDuration(stats.observedMinutes)} observées ({formatDuration(stats.activeMinutes)} actives) ·{' '}
              {stats.totalElecKwh.toFixed(2)} kWh él. ({stats.totalThermalKwh.toFixed(1)} kWh th.) ·{' '}
              {stats.totalCostEur.toFixed(2)} €
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setSelectedDay('today');
                  setSelectedSegIdx(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  selectedDay === 'today'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Aujourd’hui (depuis 00h)
              </button>
              <button
                type="button"
                disabled={!yesterdayStats}
                onClick={() => {
                  setSelectedDay('yesterday');
                  setSelectedSegIdx(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  selectedDay === 'yesterday'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : yesterdayStats
                    ? 'text-slate-600 hover:text-slate-900'
                    : 'text-slate-400 cursor-not-allowed'
                }`}
              >
                Hier (00h → 00h)
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              Exporter CSV
            </button>
          </div>
        </div>

        {todayStats && yesterdayStats && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono tabular-nums">
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Total Élec (Auj. / Hier)</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {todayStats.totalElecKwh.toFixed(1)} kWh / {yesterdayStats.totalElecKwh.toFixed(1)} kWh
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Zone 1 seule (Auj. / Hier)</div>
              <div className="font-semibold text-sky-700 mt-0.5">
                {formatDuration(getRegimeMin(todayStats, 'heating_z1'))} /{' '}
                {formatDuration(getRegimeMin(yesterdayStats, 'heating_z1'))}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Zone 2 seule (Auj. / Hier)</div>
              <div className="font-semibold text-amber-700 mt-0.5">
                {formatDuration(getRegimeMin(todayStats, 'heating_z2'))} /{' '}
                {formatDuration(getRegimeMin(yesterdayStats, 'heating_z2'))}
              </div>
            </div>
            <div className="bg-slate-50 rounded-lg px-3 py-2">
              <div className="text-[11px] font-sans text-slate-500">Zones 1 + 2 (Auj. / Hier)</div>
              <div className="font-semibold text-violet-700 mt-0.5">
                {formatDuration(getRegimeMin(todayStats, 'heating_both'))} /{' '}
                {formatDuration(getRegimeMin(yesterdayStats, 'heating_both'))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 4 Regime KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Zone 1 Solo */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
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
              {formatWatts(z1Stat?.avgElecW ?? 0)}
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
            <span>{(z1Stat?.elecKwh ?? 0).toFixed(2)} kWh él.</span>
            <span>{((z1Stat?.avgThermalW ?? 0) / 1000).toFixed(2)} kW th.</span>
            <span className="font-semibold text-slate-700">{(z1Stat?.costEur ?? 0).toFixed(2)} €</span>
          </div>
        </div>

        {/* Card 2: Zone 2 Solo */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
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
              {formatWatts(z2Stat?.avgElecW ?? 0)}
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
            <span>{(z2Stat?.elecKwh ?? 0).toFixed(2)} kWh él.</span>
            <span>{((z2Stat?.avgThermalW ?? 0) / 1000).toFixed(2)} kW th.</span>
            <span className="font-semibold text-slate-700">{(z2Stat?.costEur ?? 0).toFixed(2)} €</span>
          </div>
        </div>

        {/* Card 3: Zones 1 + 2 Both */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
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
              {formatWatts(bothStat?.avgElecW ?? 0)}
            </div>
          </div>
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
            <span>{(bothStat?.elecKwh ?? 0).toFixed(2)} kWh él.</span>
            <span>{((bothStat?.avgThermalW ?? 0) / 1000).toFixed(2)} kW th.</span>
            <span className="font-semibold text-slate-700">{(bothStat?.costEur ?? 0).toFixed(2)} €</span>
          </div>
        </div>

        {/* Card 4: ECS + Veille */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-900">
              <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block shrink-0" />
              ECS (Ballon) · Veille
            </span>
            <span className="text-[11px] font-mono tabular-nums text-slate-500">
              Veille {idleStat ? `${idleStat.pctTotal.toFixed(0)}%` : '0%'}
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
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs font-mono tabular-nums text-slate-500">
            <span>ECS {(dhwStat?.elecKwh ?? 0).toFixed(2)} kWh</span>
            <span>Veille {formatDuration(idleStat?.minutes ?? 0)}</span>
            <span className="font-semibold text-slate-700">{(dhwStat?.costEur ?? 0).toFixed(2)} €</span>
          </div>
        </div>
      </div>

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
              const isSelected = inspectedSeg && r.idx === (selectedSegIdx ?? stats.timeline.length - 1);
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
              {inspectedSeg.flowZ1 !== null && (
                <span>Z1 {inspectedSeg.flowZ1.toFixed(1)}°</span>
              )}
              {inspectedSeg.flowZ2 !== null && (
                <span>Z2 {inspectedSeg.flowZ2.toFixed(1)}°</span>
              )}
              {inspectedSeg.primaryFlow !== null && inspectedSeg.primaryReturn !== null && (
                <span>
                  Primaire {inspectedSeg.primaryFlow.toFixed(1)}° / {inspectedSeg.primaryReturn.toFixed(1)}°
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Per-Zone Net Attribution (Zone 1 vs Zone 2) */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <Layers className="w-4 h-4 text-slate-500" />
              Bilan net par zone (Solo mesuré + Partagé Z1+Z2 estimé)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Quand les deux zones chauffent ensemble, l’énergie est répartie selon le poids hydraulique (16 radiateurs Z1 vs 1 radiateur Z2, modulé par le ΔT)
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[zone1Attr, zone2Attr].map((z) => {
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

                <svg viewBox="0 0 100 6" preserveAspectRatio="none" className="w-full h-2 rounded-full bg-slate-200 overflow-hidden">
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

      {/* Detailed Comparison Table */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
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
                <th className="text-right font-medium py-2.5 px-2.5">Durée</th>
                <th className="text-right font-medium py-2.5 px-2.5">% actif</th>
                <th className="text-right font-medium py-2.5 px-2.5">Puissance élec moy.</th>
                <th className="text-right font-medium py-2.5 px-2.5">Puissance therm. moy.</th>
                <th className="text-right font-medium py-2.5 px-2.5">Élec (kWh)</th>
                <th className="text-right font-medium py-2.5 px-2.5">Therm. (kWh)</th>
                <th className="text-right font-medium py-2.5 px-2.5">COP</th>
                <th className="text-right font-medium py-2.5 px-2.5">Départ / ΔT</th>
                <th className="text-right font-medium py-2.5 px-2.5">Cycles</th>
                <th className="text-right font-medium py-2.5 pl-2.5">Coût</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {stats.regimes.map((r) => {
                const st = REGIME_STYLES[r.regime];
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
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                      {formatDuration(r.minutes)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                      {r.regime === 'idle' ? `(${r.pctTotal.toFixed(0)}%)` : `${r.pctActive.toFixed(1)}%`}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatWatts(r.avgElecW)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-amber-700 whitespace-nowrap">
                      {r.avgThermalW > 0 ? formatWatts(r.avgThermalW) : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-800">
                      {r.elecKwh.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-amber-700">
                      {r.thermalKwh.toFixed(1)}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums font-medium text-emerald-700">
                      {r.avgCop > 0 ? r.avgCop.toFixed(2) : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                      {r.avgFlowTemp !== null
                        ? `${r.avgFlowTemp.toFixed(1)}° / ${r.avgDeltaTK !== null ? `${r.avgDeltaTK.toFixed(1)}K` : '—'}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600">
                      {r.cycles}
                    </td>
                    <td className="py-2.5 pl-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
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
    </div>
  );
}
