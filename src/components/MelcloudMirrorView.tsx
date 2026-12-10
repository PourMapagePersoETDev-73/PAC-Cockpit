import { useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Droplets,
  Flame,
  Info,
  Lock,
  Minus,
  Plus,
  Thermometer,
  Wifi,
  WifiOff,
  ZoomIn,
} from 'lucide-react';
import type { EcodanState, MirrorHistoryPoint } from '../shared/types.ts';

export type MirrorSectionTab =
  | 'mirror_overview'
  | 'mirror_comfort'
  | 'mirror_internal'
  | 'mirror_energy'
  | 'mirror_wifi'
  | 'mirror_errors';

interface MelcloudMirrorViewProps {
  state: EcodanState;
  activeSection: MirrorSectionTab;
  onSelectSection: (section: MirrorSectionTab) => void;
}

const SECTION_PILLS: Array<{ id: MirrorSectionTab; label: string }> = [
  { id: 'mirror_overview', label: 'Vue générale' },
  { id: 'mirror_comfort', label: 'Graphique de confort' },
  { id: 'mirror_internal', label: 'Températures internes' },
  { id: 'mirror_energy', label: 'Énergie & COP' },
  { id: 'mirror_wifi', label: 'Signal Wi-Fi' },
  { id: 'mirror_errors', label: 'Journal d’erreurs' },
];

function buildFallbackMirrorHistory(state: EcodanState): MirrorHistoryPoint[] {
  if (state.mirrorHistory && state.mirrorHistory.length > 0) {
    return state.mirrorHistory;
  }
  return state.hourlyHistory.map((pt, idx) => {
    const out = pt.avgOutdoorTemp ?? state.telemetry.outdoorTemp;
    const isLast = idx === state.hourlyHistory.length - 1;
    const totalElec = pt.elecPeakKwh + pt.elecOffPeakKwh;
    const isHeating = totalElec > 0.12;
    return {
      timestamp: pt.dateIso,
      label: pt.label,
      roomTempZ1: state.zone1.roomTemp,
      targetTempZ1: state.zone1.targetRoomTemp,
      roomTempZ2: state.zone2.roomTemp,
      targetTempZ2: state.zone2.targetRoomTemp,
      tankTemp: state.dhw.tankTemp,
      targetTankTemp: state.dhw.targetTankTemp,
      flowTemp: isLast ? state.zone1.flowTemp : isHeating ? 42 : 23,
      returnTemp: isLast ? state.zone1.returnTemp : isHeating ? 37.5 : 22,
      outdoorTemp: out,
      mode: isHeating ? 'heating' : 'idle',
      activeZone: isHeating
        ? state.zone1.activeHeating && state.zone2.activeHeating
          ? 'both'
          : state.zone2.activeHeating
          ? 'z2'
          : 'z1'
        : 'none',
    };
  });
}

function ZoneSummaryCard({
  title,
  subtitle,
  active,
  reason,
  currentTemp,
  targetTemp,
  controlMode,
  flowTemp,
  isFlowEstimated,
  tempLabel = 'Température actuelle',
  unitStep = 0.5,
}: {
  title: string;
  subtitle: string;
  active: boolean;
  reason: string;
  currentTemp: number;
  targetTemp: number;
  controlMode?: string;
  flowTemp?: number;
  isFlowEstimated?: boolean;
  tempLabel?: string;
  unitStep?: number;
}) {
  const diff = Math.round((currentTemp - targetTemp) * 10) / 10;
  const diffText =
    diff > 0
      ? `+${diff.toFixed(1)} °C au-dessus`
      : diff < 0
      ? `${diff.toFixed(1)} °C sous consigne`
      : 'À la consigne exacte';

  return (
    <div
      className={`bg-white rounded-xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
        active ? 'border-amber-300 ring-1 ring-amber-400/25' : 'border-slate-200'
      }`}
    >
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 truncate">{title}</h3>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{subtitle}</p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold shrink-0 whitespace-nowrap ${
              active
                ? 'bg-amber-100 text-amber-900'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            <Flame className={`w-3.5 h-3.5 ${active ? 'text-amber-600' : 'text-slate-400'}`} />
            {active ? 'Chauffe active' : 'En veille'}
          </span>
        </div>

        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-2">
          {reason}
        </div>
      </div>

      {/* Prominent Current Temperature */}
      <div className="py-1 flex items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">{tempLabel}</div>
          <div className="text-4xl font-mono font-bold tabular-nums text-slate-900 tracking-tight mt-1">
            {currentTemp.toFixed(1)} <span className="text-xl font-medium text-slate-500">°C</span>
          </div>
          <div
            className={`text-xs font-mono tabular-nums mt-1 ${
              diff < 0 ? 'text-amber-700 font-medium' : 'text-emerald-700'
            }`}
          >
            {diffText}
          </div>
        </div>

        {flowTemp !== undefined && (
          <div className="text-right">
            <div className="text-[11px] text-slate-500">
              Départ eau{isFlowEstimated ? ' (est.)' : ''}
            </div>
            <div className="text-base font-mono font-semibold tabular-nums text-sky-700 mt-0.5">
              {flowTemp.toFixed(1)} °C
            </div>
            {controlMode && (
              <div className="text-[11px] text-slate-400 mt-0.5">{controlMode}</div>
            )}
          </div>
        )}
      </div>

      {/* Compact Read-Only Consigne Stepper (Replaces giant wheel) */}
      <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-slate-600 flex items-center gap-1">
            <span>Consigne</span>
            <Lock className="w-3 h-3 text-slate-400" />
          </div>
          <div className="text-[11px] text-slate-400">Lecture seule</div>
        </div>
        <div className="inline-flex items-center gap-2">
          <button
            type="button"
            disabled
            aria-label={`Diminuer consigne ${title} (désactivé en lecture seule)`}
            title={`-${unitStep} °C · Verrouillé en lecture seule`}
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
          >
            <Minus className="w-4 h-4" />
          </button>
          <span className="w-16 text-center font-mono tabular-nums text-base font-semibold text-slate-700">
            {unitStep >= 1 ? `${targetTemp.toFixed(0)} °C` : `${targetTemp.toFixed(1)} °C`}
          </span>
          <button
            type="button"
            disabled
            aria-label={`Augmenter consigne ${title} (désactivé en lecture seule)`}
            title={`+${unitStep} °C · Verrouillé en lecture seule`}
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function MelcloudMirrorView({
  state,
  activeSection,
  onSelectSection,
}: MelcloudMirrorViewProps) {
  const mirrorSeries = useMemo(() => buildFallbackMirrorHistory(state), [state]);

  // Comfort chart state
  const [comfortZoom, setComfortZoom] = useState<'indoor' | 'full'>('indoor');
  const [comfortHover, setComfortHover] = useState<number | null>(null);
  const [showComfort, setShowComfort] = useState({
    z1Room: true,
    z1Target: true,
    z2Room: true,
    z2Target: true,
    tank: false,
    outdoor: false,
  });

  // Internal temps chart state
  const [internalHover, setInternalHover] = useState<number | null>(null);
  const [showInternal, setShowInternal] = useState({
    flow: true,
    ret: true,
    tank: true,
    outdoor: true,
  });

  // Mirror Energy chart state
  const [energyRange, setEnergyRange] = useState<'today' | 'yesterday' | '14d' | '12m'>('today');
  const [showEnergyOutdoor, setShowEnergyOutdoor] = useState(true);
  const [energyHover, setEnergyHover] = useState<number | null>(null);

  const accountTitle =
    state.connection.source === 'simulation'
      ? 'La biolle · Pac (Simulation)'
      : state.connection.accountLabel.split(' · MELCloud')[0];

  const z1Active = Boolean(state.zone1.activeHeating);
  const z2Active = Boolean(state.zone2.activeHeating);
  const dhwActive = state.operationMode === 'dhw';

  const globalSummaryText = !state.power
    ? 'Système arrêté'
    : state.holidayMode
    ? 'Mode Hors-gel / Vacances'
    : dhwActive
    ? 'Production Eau Chaude Sanitaire en cours'
    : z1Active && z2Active
    ? 'Chauffage actif sur Zone 1 et Zone 2'
    : z2Active && !z1Active
    ? 'Dissociation active : seule la Zone 2 (Salon Suz) demande de la chaleur'
    : z1Active && !z2Active
    ? 'Dissociation active : seule la Zone 1 (Maison) demande de la chaleur'
    : 'En veille · Consignes atteintes sur les deux zones';

  const wifi = state.wifi ?? {
    rssiDbm: -61,
    qualityPct: 78,
    qualityLabel: 'Excellent',
    adapterModel: state.connection.wifiAdapter,
    lastCommunicationAt: state.connection.lastSyncAt,
    online: state.connection.connected,
  };

  const errorLog = state.errorLog ?? [
    {
      timestamp: state.connection.lastSyncAt,
      code: 'OK',
      severity: 'info',
      message: 'Aucun défaut FTC ni anomalie détectée.',
    },
  ];
  const hasActiveError = errorLog.some((e) => e.severity === 'error');

  return (
    <div className="space-y-6">
      {/* Mirror Header + Quick Sub-Navigation */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-500">Miroir MELCloud Home revu · Lecture seule</div>
            <h2 className="text-lg font-bold text-slate-900 mt-0.5">{accountTitle}</h2>
            <p className="text-xs text-slate-600 mt-0.5">{globalSummaryText}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums">
            <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700">
              T° ext {state.telemetry.outdoorTemp.toFixed(1)} °C
            </span>
            <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 inline-flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5 text-emerald-600" />
              {wifi.rssiDbm} dBm ({wifi.qualityLabel})
            </span>
            <span className="px-2.5 py-1 rounded-md bg-slate-100 text-slate-700 inline-flex items-center gap-1">
              <Lock className="w-3 h-3" />
              Lecture seule
            </span>
          </div>
        </div>

        {/* Quick horizontal tabs mirroring sidebar shortcuts */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
          {SECTION_PILLS.map((pill) => {
            const active = activeSection === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => onSelectSection(pill.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white theme-nav-active'
                    : 'bg-slate-100 text-slate-600 hover:text-slate-900'
                }`}
              >
                {pill.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. VUE GÉNÉRALE : Z1 + Z2 + ECS ON SAME SCREEN WITH DISSOCIATION */}
      {activeSection === 'mirror_overview' && (
        <div className="space-y-6">
          {/* Dissociation & Hydraulic Confirmation Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">
                {state.connection.source === 'simulation'
                  ? 'Circulateurs Z1 / Z2'
                  : 'Distribution Z1 / Z2 (inférée)'}
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-1">
                {dhwActive
                  ? 'Priorité ballon ECS'
                  : z1Active && z2Active
                  ? 'Z1 + Z2 actives'
                  : z2Active
                  ? 'Z2 seule présumée active'
                  : z1Active
                  ? 'Z1 seule présumée active'
                  : 'À l’arrêt / veille'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {state.connection.source === 'simulation'
                  ? `Débit ${state.telemetry.primaryFlowLpm > 0 ? `${state.telemetry.primaryFlowLpm.toFixed(1)} L/min` : '—'}`
                  : 'Circulateurs non exposés par MELCloud'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">
                Départ / Retour{' '}
                {state.connection.internalTempSource === 'melcloud_report' || !state.connection.flowTempEstimated
                  ? '(MELCloud)'
                  : '(estimées)'}
              </div>
              {Math.abs(state.zone1.flowTemp - state.zone2.flowTemp) >= 0.3 ||
              Math.abs(state.zone1.returnTemp - state.zone2.returnTemp) >= 0.3 ? (
                <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 mt-1 space-y-0.5">
                  <div>
                    Z1 : {state.zone1.flowTemp.toFixed(1)}° → {state.zone1.returnTemp.toFixed(1)}°
                  </div>
                  <div>
                    Z2 : {state.zone2.flowTemp.toFixed(1)}° → {state.zone2.returnTemp.toFixed(1)}°
                  </div>
                </div>
              ) : (
                <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-1">
                  {state.zone1.flowTemp.toFixed(1)}° → {state.zone1.returnTemp.toFixed(1)}°
                </div>
              )}
              <div className="text-[11px] font-mono text-sky-700 mt-0.5">
                ΔT primaire : {state.telemetry.deltaTK.toFixed(1)} K
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">Pression hydraulique</div>
              <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-1">
                {typeof state.telemetry.waterPressureBar === 'number'
                  ? `${state.telemetry.waterPressureBar.toFixed(2)} bar`
                  : 'Non remontée'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {typeof state.telemetry.waterPressureBar === 'number'
                  ? 'Capteur circuit primaire'
                  : 'Absente de l’API MELCloud Home'}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-3.5">
              <div className="text-[11px] text-slate-500">Précision sondes ambiance</div>
              <div className="text-sm font-mono font-semibold text-slate-900 mt-1">
                Pas de {state.connection.roomTempResolution === 0.1 ? '0,1 °C' : '0,5 °C'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {state.connection.roomTempResolution === 0.1
                  ? 'Décimales fines actives'
                  : 'Arrondi natif thermostat FTC / MELCloud'}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-2.5 text-slate-600">
              <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <span>
                <strong>Dissociation hydraulique :</strong> l’analyse exploite en priorité les sondes <strong>Départ / Retour Zone 1 &amp; Zone 2</strong> (ΔT et dynamique de montée/baisse par boucle) issues des rapports MELCloud Home, croisées avec le ΔT primaire, la puissance et les consignes.
              </span>
            </div>
            <span className="font-mono tabular-nums text-slate-700 font-semibold shrink-0">
              {z1Active && z2Active
                ? 'Z1 + Z2 actives'
                : z2Active
                ? 'Zone 2 seule active'
                : z1Active
                ? 'Zone 1 seule active'
                : dhwActive
                ? 'ECS actif'
                : 'Aucune chauffe'}
            </span>
          </div>

          {/* All 3 circuits on the SAME screen */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-stretch">
            <ZoneSummaryCard
              title="Zone 1 · Maison"
              subtitle="16 radiateurs"
              active={z1Active}
              reason={state.zone1.heatingReason ?? (z1Active ? 'Chauffe active' : 'En veille')}
              currentTemp={state.zone1.roomTemp}
              targetTemp={state.zone1.targetRoomTemp}
              controlMode={
                state.zone1.controlMode === 'compensation_curve'
                  ? 'Loi d’eau'
                  : 'Thermostat ambiance'
              }
              flowTemp={state.zone1.flowTemp}
              isFlowEstimated={state.connection.flowTempEstimated}
            />

            <ZoneSummaryCard
              title="Zone 2 · Salon Suz"
              subtitle={state.zone2.enabled ? '1 radiateur' : 'Zone désactivée'}
              active={z2Active}
              reason={state.zone2.heatingReason ?? (z2Active ? 'Chauffe active' : 'En veille')}
              currentTemp={state.zone2.roomTemp}
              targetTemp={state.zone2.targetRoomTemp}
              controlMode={
                state.zone2.controlMode === 'compensation_curve'
                  ? 'Loi d’eau'
                  : 'Thermostat ambiance'
              }
              flowTemp={state.zone2.flowTemp}
              isFlowEstimated={state.connection.flowTempEstimated}
            />

            <ZoneSummaryCard
              title="Eau Chaude Sanitaire"
              subtitle={`Ballon ${state.dhw.tankVolumeLiters} L · Mode ${state.dhw.mode === 'eco' ? 'Éco' : 'Normal'}`}
              active={dhwActive}
              reason={
                dhwActive
                  ? 'Chauffe du ballon 300 L en cours'
                  : state.dhw.forcedBoost
                  ? 'Boost ECS programmé'
                  : 'Inactif · Température ballon maintenue'
              }
              currentTemp={state.dhw.tankTemp}
              targetTemp={state.dhw.targetTankTemp}
              tempLabel="Température ballon"
              unitStep={1}
            />
          </div>

          {/* Direct access cards to Reports, Wi-Fi, Errors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <button
              type="button"
              onClick={() => onSelectSection('mirror_comfort')}
              className="bg-white border border-slate-200 hover:border-sky-500 rounded-xl p-4 text-left transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Graphique de confort</span>
                <Activity className="w-4 h-4 text-sky-600" />
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-2">
                {state.zone1.roomTemp.toFixed(1)}° / {state.zone2.roomTemp.toFixed(1)}°
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Courbes ambiantes zoomées</div>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('mirror_internal')}
              className="bg-white border border-slate-200 hover:border-sky-500 rounded-xl p-4 text-left transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Températures internes</span>
                <Thermometer className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-2">
                Départ {state.zone1.flowTemp.toFixed(1)} °C
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Retour {state.zone1.returnTemp.toFixed(1)} °C · ΔT {state.telemetry.deltaTK.toFixed(1)} K
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('mirror_energy')}
              className="bg-white border border-slate-200 hover:border-sky-500 rounded-xl p-4 text-left transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Énergie &amp; COP</span>
                <BarChart3 className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-2">
                {state.telemetry.dailyElecKwh.toFixed(1)} kWh (depuis 00h)
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                SCOP {state.telemetry.seasonalCop.toFixed(2)} · {state.telemetry.dailyCostEur.toFixed(2)} €
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('mirror_wifi')}
              className="bg-white border border-slate-200 hover:border-sky-500 rounded-xl p-4 text-left transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Signal Wi-Fi</span>
                <Wifi className="w-4 h-4 text-emerald-600" />
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-2">
                {wifi.qualityPct}% · {wifi.qualityLabel}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5 font-mono">{wifi.rssiDbm} dBm</div>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('mirror_errors')}
              className="bg-white border border-slate-200 hover:border-sky-500 rounded-xl p-4 text-left transition-colors"
            >
              <div className="flex items-center justify-between text-xs text-slate-500">
                <span>Journal d’erreurs</span>
                {hasActiveError ? (
                  <AlertTriangle className="w-4 h-4 text-red-600" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                )}
              </div>
              <div className="text-sm font-semibold text-slate-900 mt-2">
                {hasActiveError ? 'Défaut signalé' : 'Aucun défaut'}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">Contrôle FTC en direct</div>
            </button>
          </div>
        </div>
      )}

      {/* 2. GRAPHIQUE DE CONFORT (Clair, zoomable, courbes activables) */}
      {activeSection === 'mirror_comfort' && (
        <ComfortChartPanel
          series={mirrorSeries}
          zoom={comfortZoom}
          setZoom={setComfortZoom}
          visible={showComfort}
          setVisible={setShowComfort}
          hoverIdx={comfortHover}
          setHoverIdx={setComfortHover}
        />
      )}

      {/* 3. TEMPÉRATURES INTERNES */}
      {activeSection === 'mirror_internal' && (
        <InternalTempsPanel
          series={mirrorSeries}
          visible={showInternal}
          setVisible={setShowInternal}
          hoverIdx={internalHover}
          setHoverIdx={setInternalHover}
          isEstimated={state.connection.internalTempSource !== 'melcloud_report'}
        />
      )}

      {/* 4. ÉNERGIE & COP */}
      {activeSection === 'mirror_energy' && (
        <MirrorEnergyPanel
          state={state}
          range={energyRange}
          setRange={setEnergyRange}
          showOutdoor={showEnergyOutdoor}
          setShowOutdoor={setShowEnergyOutdoor}
          hoverIdx={energyHover}
          setHoverIdx={setEnergyHover}
        />
      )}

      {/* 5. SIGNAL WI-FI */}
      {activeSection === 'mirror_wifi' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Qualité du signal Wi-Fi</h3>
                <p className="text-xs text-slate-500 mt-0.5">{wifi.adapterModel}</p>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-semibold ${
                  wifi.online
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-red-100 text-red-800'
                }`}
              >
                {wifi.online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
                {wifi.online ? 'En ligne' : 'Hors ligne'}
              </span>
            </div>

            <div className="flex items-end justify-between gap-6">
              <div>
                <div className="text-xs text-slate-500">Puissance du signal</div>
                <div className="text-4xl font-mono font-bold tabular-nums text-slate-900 mt-1">
                  {wifi.rssiDbm} <span className="text-lg font-medium text-slate-500">dBm</span>
                </div>
                <div className="text-xs font-medium text-emerald-700 mt-1">
                  {wifi.qualityPct}% · Qualité {wifi.qualityLabel}
                </div>
              </div>

              {/* 5-bar signal visualizer */}
              <div className="flex items-end gap-1.5 h-16 px-2" aria-label={`Signal ${wifi.qualityPct}%`}>
                {[20, 40, 60, 80, 95].map((threshold, idx) => {
                  const activeBar = wifi.qualityPct >= threshold - 10;
                  return (
                    <div
                      key={threshold}
                      className={`w-3 rounded-t-sm transition-colors ${
                        activeBar ? 'bg-emerald-600' : 'bg-slate-200'
                      }`}
                      style={{ height: `${(idx + 1) * 20}%` }}
                    />
                  );
                })}
              </div>
            </div>

            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all"
                style={{ width: `${wifi.qualityPct}%` }}
              />
            </div>

            <div className="grid grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-xs">
              <div>
                <div className="text-slate-500">Dernière synchro</div>
                <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                  {new Date(wifi.lastCommunicationAt).toLocaleString('fr-FR')}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Intervalle lecture</div>
                <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                  Toutes les {state.connection.pollingIntervalSec} s
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Échelle de réception MELCloud</h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              L’interface Wi-Fi Mitsubishi MAC-597IF-E fonctionne sur la bande 2,4 GHz. Une réception supérieure à -75 dBm garantit des relevés horaires complets sans perte de points.
            </p>
            <div className="divide-y divide-slate-100 text-xs">
              {[
                { range: '-30 à -60 dBm', label: 'Excellent', desc: 'Liaison directe très stable' },
                { range: '-61 à -70 dBm', label: 'Bon', desc: 'Aucune perte de données attendue' },
                { range: '-71 à -80 dBm', label: 'Moyen', desc: 'Répéteur 2,4 GHz conseillé si coupures' },
                { range: 'Inférieur à -80 dBm', label: 'Faible', desc: 'Risque de micro-déconnexions cloud' },
              ].map((row) => (
                <div key={row.range} className="py-2.5 flex items-center justify-between gap-4">
                  <span className="font-mono font-semibold text-slate-900">{row.range}</span>
                  <span className="font-semibold text-slate-700">{row.label}</span>
                  <span className="text-slate-500 text-right">{row.desc}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 6. JOURNAL D'ERREURS */}
      {activeSection === 'mirror_errors' && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3">
              {hasActiveError ? (
                <AlertTriangle className="w-6 h-6 text-red-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
              )}
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {hasActiveError ? 'Défaut signalé sur la pompe à chaleur' : 'Système sain · 0 défaut actif'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  État remonté en direct par le régulateur {state.connection.controllerVersion} via MELCloud Home
                </p>
              </div>
            </div>
            <span className="text-xs font-mono text-slate-500">
              Vérifié à {new Date(state.connection.lastSyncAt).toLocaleTimeString('fr-FR')}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="text-left font-medium py-2.5 pr-4">Date / Heure</th>
                  <th className="text-left font-medium py-2.5 px-3">Code</th>
                  <th className="text-left font-medium py-2.5 px-3">Statut</th>
                  <th className="text-left font-medium py-2.5 pl-3">Détail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {errorLog.map((entry, idx) => (
                  <tr key={entry.code + idx} className="h-11">
                    <td className="py-2 pr-4 font-mono text-xs tabular-nums text-slate-600 whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleString('fr-FR')}
                    </td>
                    <td className="py-2 px-3 font-mono text-xs font-semibold text-slate-900">
                      {entry.code}
                    </td>
                    <td className="py-2 px-3 text-xs">
                      <span
                        className={`px-2 py-0.5 rounded font-medium ${
                          entry.severity === 'error'
                            ? 'bg-red-100 text-red-800'
                            : entry.severity === 'warning'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {entry.severity === 'error'
                          ? 'Erreur'
                          : entry.severity === 'warning'
                          ? 'Alerte'
                          : 'Normal'}
                      </span>
                    </td>
                    <td className="py-2 pl-3 text-xs text-slate-700">{entry.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

function ComfortChartPanel({
  series,
  zoom,
  setZoom,
  visible,
  setVisible,
  hoverIdx,
  setHoverIdx,
}: {
  series: MirrorHistoryPoint[];
  zoom: 'indoor' | 'full';
  setZoom: (z: 'indoor' | 'full') => void;
  visible: {
    z1Room: boolean;
    z1Target: boolean;
    z2Room: boolean;
    z2Target: boolean;
    tank: boolean;
    outdoor: boolean;
  };
  setVisible: Dispatch<
    SetStateAction<{
      z1Room: boolean;
      z1Target: boolean;
      z2Room: boolean;
      z2Target: boolean;
      tank: boolean;
      outdoor: boolean;
    }>
  >;
  hoverIdx: number | null;
  setHoverIdx: (i: number | null) => void;
}) {
  const effectiveVisible = {
    ...visible,
    tank: zoom === 'full' ? visible.tank : false,
    outdoor: zoom === 'full' ? visible.outdoor : false,
  };

  const vals: number[] = [];
  for (const pt of series) {
    if (effectiveVisible.z1Room) vals.push(pt.roomTempZ1);
    if (effectiveVisible.z1Target) vals.push(pt.targetTempZ1);
    if (effectiveVisible.z2Room) vals.push(pt.roomTempZ2);
    if (effectiveVisible.z2Target) vals.push(pt.targetTempZ2);
    if (effectiveVisible.tank) vals.push(pt.tankTemp);
    if (effectiveVisible.outdoor) vals.push(pt.outdoorTemp);
  }
  const rawMin = vals.length > 0 ? Math.min(...vals) : 16;
  const rawMax = vals.length > 0 ? Math.max(...vals) : 24;
  const yMin = zoom === 'indoor' ? Math.floor(rawMin - 1) : Math.floor(Math.min(rawMin - 2, -2));
  const yMax = zoom === 'indoor' ? Math.ceil(rawMax + 1) : Math.ceil(rawMax + 2);
  const ySpan = Math.max(2, yMax - yMin);

  const W = 860;
  const H = 270;
  const padL = 46;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const getX = (i: number) => padL + (series.length <= 1 ? 0 : (i / (series.length - 1)) * plotW);
  const getY = (v: number) => padT + plotH - ((v - yMin) / ySpan) * plotH;

  const buildPath = (fn: (pt: MirrorHistoryPoint) => number) =>
    series.map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(fn(p)).toFixed(1)}`).join(' ');

  const buildStepPath = (fn: (pt: MirrorHistoryPoint) => number) =>
    series
      .map((p, i) => {
        const x = getX(i).toFixed(1);
        const y = getY(fn(p)).toFixed(1);
        return i === 0 ? `M ${x} ${y}` : `H ${x} V ${y}`;
      })
      .join(' ');

  const activeIdx = hoverIdx !== null ? hoverIdx : series.length - 1;
  const activePt = series[activeIdx];

  const handleZoomChange = (next: 'indoor' | 'full') => {
    setZoom(next);
    if (next === 'full') {
      setVisible((v) => ({ ...v, tank: true, outdoor: true }));
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Graphique de confort (Aujourd’hui · depuis 00h00)</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Activez ou masquez chaque courbe et passez en mode Zoom Ambiance pour lire facilement les écarts à la consigne.
          </p>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => handleZoomChange('indoor')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              zoom === 'indoor' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <ZoomIn className="w-3.5 h-3.5" />
            Zoom Ambiance
          </button>
          <button
            type="button"
            onClick={() => handleZoomChange('full')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              zoom === 'full' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Vue complète (Ext + Ballon)
          </button>
        </div>
      </div>

      {/* Toggleable curve legend */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {[
          { key: 'z1Room', label: 'Z1 Maison (amb.)', color: '#EA580C', dashed: false },
          { key: 'z1Target', label: 'Z1 Consigne', color: '#16A34A', dashed: true },
          { key: 'z2Room', label: 'Z2 Salon Suz (amb.)', color: '#0284C7', dashed: false },
          { key: 'z2Target', label: 'Z2 Consigne', color: '#6366F1', dashed: true },
          ...(zoom === 'full'
            ? [
                { key: 'tank', label: 'Ballon ECS', color: '#D97706', dashed: false },
                { key: 'outdoor', label: 'T° Extérieure', color: '#64748B', dashed: false },
              ]
            : []),
        ].map((item) => {
          const on = effectiveVisible[item.key as keyof typeof effectiveVisible];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() =>
                setVisible((prev) => ({
                  ...prev,
                  [item.key]: !prev[item.key as keyof typeof prev],
                }))
              }
              className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border transition-opacity ${
                on
                  ? 'border-slate-200 bg-slate-50 text-slate-800 font-medium'
                  : 'border-slate-200 bg-white text-slate-400 opacity-55 line-through'
              }`}
            >
              <span
                className="w-3 h-0.5 inline-block"
                style={{
                  backgroundColor: item.color,
                  borderTop: item.dashed ? `2px dashed ${item.color}` : undefined,
                }}
              />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Live readout bar */}
      {activePt && (
        <div className="bg-slate-50 border border-slate-100 rounded-lg px-3.5 py-2 flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
          <span className="font-semibold text-slate-900">{activePt.label}</span>
          <span className="text-orange-700">
            Z1: {activePt.roomTempZ1.toFixed(1)}° / {activePt.targetTempZ1.toFixed(1)}°
          </span>
          <span className="text-sky-700">
            Z2: {activePt.roomTempZ2.toFixed(1)}° / {activePt.targetTempZ2.toFixed(1)}°
          </span>
          <span className="text-amber-700">Ballon: {activePt.tankTemp.toFixed(1)}°</span>
          <span className="text-slate-600">Ext: {activePt.outdoorTemp.toFixed(1)}°</span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label="Graphique de confort des zones"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {/* Subtle operating mode background bands */}
        {series.map((pt, i) => {
          if (i === series.length - 1 || pt.mode === 'idle' || pt.mode === 'off') return null;
          const x1 = getX(i);
          const x2 = getX(i + 1);
          return (
            <rect
              key={`bg-${i}`}
              x={x1}
              y={padT}
              width={Math.max(1, x2 - x1)}
              height={plotH}
              fill={pt.mode === 'dhw' ? '#FEF3C7' : '#FFEDD5'}
              opacity={0.35}
            />
          );
        })}

        {/* Horizontal grid */}
        {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
          const val = yMin + r * ySpan;
          const y = padT + plotH - r * plotH;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {val.toFixed(0)}°
              </text>
            </g>
          );
        })}

        {series.map((pt, i) =>
          i % 3 === 0 || i === series.length - 1 ? (
            <text
              key={`xl-${i}`}
              x={getX(i)}
              y={H - 8}
              textAnchor="middle"
              className="fill-slate-400 text-[10px] font-mono"
            >
              {pt.label}
            </text>
          ) : null
        )}

        {effectiveVisible.outdoor && (
          <path d={buildPath((p) => p.outdoorTemp)} fill="none" stroke="#64748B" strokeWidth="2" />
        )}
        {effectiveVisible.tank && (
          <path d={buildPath((p) => p.tankTemp)} fill="none" stroke="#D97706" strokeWidth="2" />
        )}
        {effectiveVisible.z1Target && (
          <path
            d={buildStepPath((p) => p.targetTempZ1)}
            fill="none"
            stroke="#16A34A"
            strokeWidth="1.8"
            strokeDasharray="5 4"
          />
        )}
        {effectiveVisible.z2Target && (
          <path
            d={buildStepPath((p) => p.targetTempZ2)}
            fill="none"
            stroke="#6366F1"
            strokeWidth="1.8"
            strokeDasharray="5 4"
          />
        )}
        {effectiveVisible.z1Room && (
          <path d={buildPath((p) => p.roomTempZ1)} fill="none" stroke="#EA580C" strokeWidth="2.5" />
        )}
        {effectiveVisible.z2Room && (
          <path d={buildPath((p) => p.roomTempZ2)} fill="none" stroke="#0284C7" strokeWidth="2.5" />
        )}

        {activePt && (
          <line
            x1={getX(activeIdx)}
            y1={padT}
            x2={getX(activeIdx)}
            y2={padT + plotH}
            stroke="#94A3B8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {series.map((_pt, i) => {
          const colW = plotW / Math.max(1, series.length - 1);
          return (
            <rect
              key={`hit-c-${i}`}
              x={Math.max(padL, getX(i) - colW / 2)}
              y={padT}
              width={colW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
            />
          );
        })}
      </svg>
    </div>
  );
}

function InternalTempsPanel({
  series,
  visible,
  setVisible,
  hoverIdx,
  setHoverIdx,
  isEstimated,
}: {
  series: MirrorHistoryPoint[];
  visible: { flow: boolean; ret: boolean; tank: boolean; outdoor: boolean };
  setVisible: Dispatch<
    SetStateAction<{ flow: boolean; ret: boolean; tank: boolean; outdoor: boolean }>
  >;
  hoverIdx: number | null;
  setHoverIdx: (i: number | null) => void;
  isEstimated: boolean;
}) {
  const vals: number[] = [];
  for (const p of series) {
    if (visible.flow) vals.push(p.flowTemp);
    if (visible.ret) vals.push(p.returnTemp);
    if (visible.tank) vals.push(p.tankTemp);
    if (visible.outdoor) vals.push(p.outdoorTemp);
  }
  const yMin = Math.floor((vals.length > 0 ? Math.min(...vals) : 0) - 2);
  const yMax = Math.ceil((vals.length > 0 ? Math.max(...vals) : 60) + 2);
  const ySpan = Math.max(5, yMax - yMin);

  const W = 860;
  const H = 270;
  const padL = 46;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const getX = (i: number) => padL + (series.length <= 1 ? 0 : (i / (series.length - 1)) * plotW);
  const getY = (v: number) => padT + plotH - ((v - yMin) / ySpan) * plotH;
  const buildPath = (fn: (pt: MirrorHistoryPoint) => number) =>
    series.map((p, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(fn(p)).toFixed(1)}`).join(' ');

  const activeIdx = hoverIdx !== null ? hoverIdx : series.length - 1;
  const activePt = series[activeIdx];

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">Températures internes du circuit hydraulique</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {isEstimated
              ? 'Départ / Retour estimés d’après votre loi d’eau · Ballon ECS et T° extérieure réels MELCloud Home.'
              : 'Mesures directes MELCloud Home (Départ, Retour, Ballon ECS et T° extérieure).'}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs">
        {[
          { key: 'flow', label: 'Température départ', color: '#DC2626' },
          { key: 'ret', label: 'Température retour', color: '#2563EB' },
          { key: 'tank', label: 'Ballon ECS', color: '#D97706' },
          { key: 'outdoor', label: 'T° Extérieure', color: '#64748B' },
        ].map((item) => {
          const on = visible[item.key as keyof typeof visible];
          return (
            <button
              key={item.key}
              type="button"
              onClick={() =>
                setVisible((prev) => ({
                  ...prev,
                  [item.key]: !prev[item.key as keyof typeof prev],
                }))
              }
              className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-md border ${
                on
                  ? 'border-slate-200 bg-slate-50 text-slate-800 font-medium'
                  : 'border-slate-200 bg-white text-slate-400 opacity-55 line-through'
              }`}
            >
              <span className="w-3 h-0.5 inline-block" style={{ backgroundColor: item.color }} />
              {item.label}
            </button>
          );
        })}
      </div>

      {activePt && (
        <div className="bg-slate-50 border border-slate-100 rounded-lg px-3.5 py-2 flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
          <span className="font-semibold text-slate-900">{activePt.label}</span>
          <span className="text-red-600">Départ: {activePt.flowTemp.toFixed(1)} °C</span>
          <span className="text-blue-600">Retour: {activePt.returnTemp.toFixed(1)} °C</span>
          <span className="text-slate-700">
            ΔT: {Math.max(0, activePt.flowTemp - activePt.returnTemp).toFixed(1)} K
          </span>
          <span className="text-amber-700">Ballon: {activePt.tankTemp.toFixed(1)} °C</span>
          <span className="text-slate-600">Ext: {activePt.outdoorTemp.toFixed(1)} °C</span>
        </div>
      )}

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label="Courbes de températures internes"
        onMouseLeave={() => setHoverIdx(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
          const val = yMin + r * ySpan;
          const y = padT + plotH - r * plotH;
          return (
            <g key={i}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                {val.toFixed(0)}°
              </text>
            </g>
          );
        })}

        {series.map((pt, i) =>
          i % 3 === 0 || i === series.length - 1 ? (
            <text
              key={`xi-${i}`}
              x={getX(i)}
              y={H - 8}
              textAnchor="middle"
              className="fill-slate-400 text-[10px] font-mono"
            >
              {pt.label}
            </text>
          ) : null
        )}

        {visible.outdoor && (
          <path d={buildPath((p) => p.outdoorTemp)} fill="none" stroke="#64748B" strokeWidth="2" />
        )}
        {visible.tank && (
          <path d={buildPath((p) => p.tankTemp)} fill="none" stroke="#D97706" strokeWidth="2" />
        )}
        {visible.ret && (
          <path d={buildPath((p) => p.returnTemp)} fill="none" stroke="#2563EB" strokeWidth="2.4" />
        )}
        {visible.flow && (
          <path d={buildPath((p) => p.flowTemp)} fill="none" stroke="#DC2626" strokeWidth="2.5" />
        )}

        {activePt && (
          <line
            x1={getX(activeIdx)}
            y1={padT}
            x2={getX(activeIdx)}
            y2={padT + plotH}
            stroke="#94A3B8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
        )}

        {series.map((_pt, i) => {
          const colW = plotW / Math.max(1, series.length - 1);
          return (
            <rect
              key={`hit-i-${i}`}
              x={Math.max(padL, getX(i) - colW / 2)}
              y={padT}
              width={colW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(i)}
            />
          );
        })}
      </svg>
    </div>
  );
}

function MirrorEnergyPanel({
  state,
  range,
  setRange,
  showOutdoor,
  setShowOutdoor,
  hoverIdx,
  setHoverIdx,
}: {
  state: EcodanState;
  range: 'today' | 'yesterday' | '14d' | '12m';
  setRange: (r: 'today' | 'yesterday' | '14d' | '12m') => void;
  showOutdoor: boolean;
  setShowOutdoor: (v: boolean) => void;
  hoverIdx: number | null;
  setHoverIdx: (i: number | null) => void;
}) {
  const series =
    range === 'today'
      ? state.hourlyHistory
      : range === 'yesterday'
      ? state.yesterdayHourlyHistory ?? []
      : range === '14d'
      ? state.dailyHistory
      : state.monthlyHistory;

  const totalElec = series.reduce((a, b) => a + b.elecPeakKwh + b.elecOffPeakKwh, 0);
  const totalThermal = series.reduce((a, b) => a + b.thermalKwh, 0);
  const totalCost = series.reduce((a, b) => a + b.costEur, 0);
  const meanCop = totalElec > 0 ? totalThermal / totalElec : 0;

  const W = 860;
  const H = 270;
  const padL = 48;
  const padR = 44;
  const padT = 20;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxKwh = Math.max(2, Math.ceil(Math.max(...series.map((p) => p.thermalKwh)) * 1.15));
  const maxCop = 6;
  const step = plotW / Math.max(1, series.length);
  const subW = Math.max(3, Math.min(12, step * 0.34));

  const activeIdx = hoverIdx !== null ? hoverIdx : series.length - 1;
  const activePt = series[activeIdx];

  const copPath = series
    .map((pt, i) => {
      const cx = padL + i * step + step / 2;
      const cy = padT + plotH - (Math.min(maxCop, pt.avgCop) / maxCop) * plotH;
      return `${i === 0 ? 'M' : 'L'} ${cx.toFixed(1)} ${cy.toFixed(1)}`;
    })
    .join(' ');

  const outdoorPoints = series
    .map((pt, i) => ({
      i,
      temp: pt.avgOutdoorTemp,
    }))
    .filter((p): p is { i: number; temp: number } => typeof p.temp === 'number');
  const outMin = outdoorPoints.length > 0 ? Math.min(-5, Math.floor(Math.min(...outdoorPoints.map((p) => p.temp)) - 2)) : -5;
  const outMax = outdoorPoints.length > 0 ? Math.max(20, Math.ceil(Math.max(...outdoorPoints.map((p) => p.temp)) + 2)) : 25;
  const outSpan = Math.max(5, outMax - outMin);
  const outdoorPath = outdoorPoints
    .map((p, idx) => {
      const cx = padL + p.i * step + step / 2;
      const cy = padT + plotH - ((p.temp - outMin) / outSpan) * plotH;
      return `${idx === 0 ? 'M' : 'L'} ${cx.toFixed(1)} ${cy.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Énergie consommée</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-orange-600 mt-1">
            {totalElec.toFixed(1)} kWh
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Énergie produite</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-red-600 mt-1">
            {totalThermal.toFixed(1)} kWh
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">COP pour la période</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-sky-600 mt-1">
            {meanCop.toFixed(2)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Coût ({state.tariff.plan.toUpperCase()})</div>
          <div className="text-2xl font-mono font-semibold tabular-nums text-slate-900 mt-1">
            {totalCost.toFixed(2)} €
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(
              [
                { id: 'today', label: 'Aujourd’hui (00h–00h)' },
                { id: 'yesterday', label: 'Hier (00h–00h)' },
                { id: '14d', label: 'Semaine (14j)' },
                { id: '12m', label: 'Mois (12m)' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setRange(tab.id);
                  setHoverIdx(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  range === tab.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowOutdoor(!showOutdoor)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              showOutdoor
                ? 'border-sky-600 bg-sky-50 text-sky-900'
                : 'border-slate-200 text-slate-600'
            }`}
          >
            <Droplets className="w-3.5 h-3.5 inline mr-1.5" />
            {showOutdoor ? 'T° extérieure affichée' : 'Afficher T° extérieure'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-orange-500 inline-block" />
            Consommation élec. (kWh)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-red-600 inline-block" />
            Production thermique (kWh)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-sky-500 inline-block" />
            COP (axe droit)
          </span>
          {showOutdoor && (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-slate-500 inline-block" />
              T° extérieure (°C)
            </span>
          )}
        </div>

        {activePt && (
          <div className="bg-slate-50 border border-slate-100 rounded-lg px-3.5 py-2 flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
            <span className="font-semibold text-slate-900">{activePt.label}</span>
            <span className="text-orange-600">
              Conso: {(activePt.elecPeakKwh + activePt.elecOffPeakKwh).toFixed(2)} kWh
            </span>
            <span className="text-red-600">Prod: {activePt.thermalKwh.toFixed(2)} kWh</span>
            <span className="text-sky-600">COP: {activePt.avgCop.toFixed(2)}</span>
            {showOutdoor && activePt.avgOutdoorTemp !== null && (
              <span className="text-slate-600">Ext: {activePt.avgOutdoorTemp.toFixed(1)} °C</span>
            )}
          </div>
        )}

        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto select-none"
          role="img"
          aria-label="Graphique Énergie et COP MELCloud"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((r, i) => {
            const y = padT + plotH - r * plotH;
            return (
              <g key={i}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                <text x={padL - 8} y={y + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                  {Math.round(r * maxKwh)} kWh
                </text>
                <text x={W - padR + 8} y={y + 4} textAnchor="start" className="fill-sky-600 text-[10px] font-mono">
                  {(r * maxCop).toFixed(1)}
                </text>
              </g>
            );
          })}

          {series.map((pt, i) => {
            const center = padL + i * step + step / 2;
            const elec = pt.elecPeakKwh + pt.elecOffPeakKwh;
            const elecH = (elec / maxKwh) * plotH;
            const thermH = (pt.thermalKwh / maxKwh) * plotH;
            const showLabel = series.length <= 14 || i % 3 === 0;
            return (
              <g key={pt.label + i} onMouseEnter={() => setHoverIdx(i)} className="cursor-pointer">
                <rect
                  x={center - subW - 1}
                  y={padT + plotH - elecH}
                  width={subW}
                  height={Math.max(0, elecH)}
                  fill="#F97316"
                  opacity={hoverIdx === i ? 1 : 0.88}
                  rx="1"
                />
                <rect
                  x={center + 1}
                  y={padT + plotH - thermH}
                  width={subW}
                  height={Math.max(0, thermH)}
                  fill="#DC2626"
                  opacity={hoverIdx === i ? 1 : 0.88}
                  rx="1"
                />
                {showLabel && (
                  <text
                    x={center}
                    y={H - 8}
                    textAnchor="middle"
                    className="fill-slate-500 text-[10px] font-mono"
                  >
                    {pt.label}
                  </text>
                )}
              </g>
            );
          })}

          {showOutdoor && outdoorPath && (
            <path
              d={outdoorPath}
              fill="none"
              stroke="#64748B"
              strokeWidth="1.8"
              strokeDasharray="4 3"
            />
          )}

          <path d={copPath} fill="none" stroke="#0EA5E9" strokeWidth="2.4" />
          {series.map((pt, i) => {
            const cx = padL + i * step + step / 2;
            const cy = padT + plotH - (Math.min(maxCop, pt.avgCop) / maxCop) * plotH;
            return (
              <circle
                key={`cop-${i}`}
                cx={cx}
                cy={cy}
                r={hoverIdx === i ? 4.5 : 3}
                fill="#0EA5E9"
                stroke="#FFFFFF"
                strokeWidth="1.2"
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
