import {
  Droplets,
  Flame,
  Gauge,
  LayoutGrid,
  Palette,
  RefreshCw,
  Thermometer,
  TrendingDown,
  Zap,
} from 'lucide-react';
import type { EcodanState, ThemeId } from '../shared/types.ts';
import type { PacModel } from '../types/pac.ts';
import { fmtDateFr, frNum } from '../lib/pacEngine.ts';

interface LightDashboardViewProps {
  state: EcodanState;
  suiviModel: PacModel;
  theme: ThemeId;
  onCycleTheme: () => void;
  onRefresh: () => void;
  syncing: boolean;
  onOpenFullVersion?: () => void;
}

function getStatusPill(state: EcodanState): {
  label: string;
  badgeClass: string;
  flameActive: boolean;
} {
  if (!state.power || state.operationMode === 'off') {
    return {
      label: 'Arrêt',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      flameActive: false,
    };
  }
  switch (state.operationMode) {
    case 'dhw':
      return {
        label: 'Chauffe Eau Chaude (ECS)',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        flameActive: true,
      };
    case 'heating_both':
      return {
        label: 'Chauffe Zones 1 + 2',
        badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
        flameActive: true,
      };
    case 'heating_z1':
      return {
        label: 'Chauffe Zone 1',
        badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
        flameActive: true,
      };
    case 'heating_z2':
      return {
        label: 'Chauffe Zone 2',
        badgeClass: 'bg-amber-50 text-amber-900 border-amber-200',
        flameActive: true,
      };
    case 'defrost':
      return {
        label: 'Dégivrage',
        badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
        flameActive: false,
      };
    default:
      return {
        label: 'En veille',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
        flameActive: false,
      };
  }
}

export function LightDashboardView({
  state,
  suiviModel,
  theme,
  onCycleTheme,
  onRefresh,
  syncing,
  onOpenFullVersion,
}: LightDashboardViewProps) {
  const status = getStatusPill(state);
  const connected = state.connection.connected && state.connection.source !== 'simulation';
  const z1Heating =
    state.zone1.activeHeating ??
    (state.operationMode === 'heating_z1' || state.operationMode === 'heating_both');
  const z2Heating =
    state.zone2.activeHeating ??
    (state.operationMode === 'heating_z2' || state.operationMode === 'heating_both');
  const dhwHeating = state.operationMode === 'dhw' || state.dhw.forcedBoost;

  const dailyCop =
    state.telemetry.dailyElecKwh > 0.1
      ? state.telemetry.dailyThermalKwh / state.telemetry.dailyElecKwh
      : state.telemetry.instantCop || state.telemetry.seasonalCop;

  const syncTime = state.connection.lastSyncAt
    ? new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'Europe/Paris',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(state.connection.lastSyncAt))
    : '–';

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 theme-shell">
      <div className="max-w-3xl mx-auto px-4 py-5 sm:py-8 space-y-5">
        {/* En-tête compact mobile-first */}
        <header className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 shadow-xs">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-600 to-teal-600 text-white font-bold text-sm">
                PAC
              </span>
              <div>
                <h1 className="text-base font-bold text-slate-900 leading-tight">
                  Maison · Chauffage Zubadan
                </h1>
                <p className="text-[11px] font-mono tabular-nums text-slate-500">
                  {connected ? `En direct MELCloud · ${syncTime}` : `Aperçu simulation · ${syncTime}`}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${status.badgeClass}`}
            >
              {status.flameActive && <Flame className="w-3.5 h-3.5 text-amber-600 animate-pulse" />}
              {status.label}
            </span>
            <button
              type="button"
              onClick={onCycleTheme}
              title={`Thème : ${theme}`}
              aria-label="Changer de thème"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            >
              <Palette className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={syncing}
              aria-label="Actualiser"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
            >
              <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        {/* Bandeau Température Extérieure + Conso Aujourd'hui */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Extérieur</span>
              <Thermometer className="w-4 h-4 text-sky-600" />
            </div>
            <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-sky-700">
              {state.telemetry.outdoorTemp.toFixed(1)} °C
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono">
              Départ {state.zone1.flowTemp.toFixed(1)} °C
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Aujourd’hui</span>
              <Zap className="w-4 h-4 text-amber-600" />
            </div>
            <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-slate-900">
              {state.telemetry.dailyElecKwh.toFixed(1)} kWh
            </div>
            <div className="mt-1 text-[11px] font-semibold text-amber-700 font-mono">
              {state.telemetry.dailyCostEur.toFixed(2)} € (PAC seule)
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Rendement COP</span>
              <Gauge className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-emerald-700">
              {dailyCop > 0 ? dailyCop.toFixed(2) : '—'}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono">
              SCOP 15j {state.telemetry.seasonalCop.toFixed(2)}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Puissance instant.</span>
              <Flame className="w-4 h-4 text-orange-600" />
            </div>
            <div className="mt-1.5 text-2xl font-mono font-bold tabular-nums text-slate-900">
              {(state.telemetry.thermalPowerW / 1000).toFixed(1)} kW
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono">
              Élec {(state.telemetry.electricalPowerW / 1000).toFixed(2)} kW
            </div>
          </div>
        </div>

        {/* Cartes visuelles Zones & Eau Chaude avec flamme active */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          {/* Zone 1 */}
          <div
            className={`rounded-2xl border p-5 transition-colors ${
              z1Heating
                ? 'border-amber-300 bg-amber-50/40'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900">{state.zone1.name}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  z1Heating
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {z1Heating && <Flame className="w-3.5 h-3.5 text-amber-600 animate-pulse" />}
                {z1Heating ? 'Chauffe' : 'Veille'}
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-3xl font-mono font-bold tabular-nums text-slate-900">
                {state.zone1.roomTemp.toFixed(1)} °C
              </span>
              <span className="text-xs font-mono text-slate-500">
                Consigne {state.zone1.targetRoomTemp.toFixed(1)} °C
              </span>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] font-mono text-slate-500 flex justify-between">
              <span>Départ {state.zone1.flowTemp.toFixed(1)} °C</span>
              <span>Retour {state.zone1.returnTemp.toFixed(1)} °C</span>
            </div>
          </div>

          {/* Zone 2 */}
          <div
            className={`rounded-2xl border p-5 transition-colors ${
              z2Heating
                ? 'border-amber-300 bg-amber-50/40'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900">{state.zone2.name}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  z2Heating
                    ? 'bg-amber-100 text-amber-900'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {z2Heating && <Flame className="w-3.5 h-3.5 text-amber-600 animate-pulse" />}
                {!state.zone2.enabled ? 'Arrêtée' : z2Heating ? 'Chauffe' : 'Veille'}
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-3xl font-mono font-bold tabular-nums text-slate-900">
                {state.zone2.roomTemp.toFixed(1)} °C
              </span>
              <span className="text-xs font-mono text-slate-500">
                Consigne {state.zone2.targetRoomTemp.toFixed(1)} °C
              </span>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] font-mono text-slate-500 flex justify-between">
              <span>Départ {state.zone2.flowTemp.toFixed(1)} °C</span>
              <span>{state.zone2.emitterType === 'radiateurs' ? 'Radiateurs' : 'Plancher'}</span>
            </div>
          </div>

          {/* ECS Ballon */}
          <div
            className={`rounded-2xl border p-5 transition-colors ${
              dhwHeating
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-slate-200 bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Droplets className="w-4 h-4 text-emerald-600" />
                Eau Chaude (ECS)
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  dhwHeating
                    ? 'bg-emerald-100 text-emerald-900'
                    : 'bg-slate-100 text-slate-500'
                }`}
              >
                {dhwHeating && <Flame className="w-3.5 h-3.5 text-emerald-600 animate-pulse" />}
                {dhwHeating ? 'Chauffe' : 'Prêt'}
              </span>
            </div>
            <div className="mt-3 flex items-baseline justify-between">
              <span className="text-3xl font-mono font-bold tabular-nums text-slate-900">
                {state.dhw.tankTemp.toFixed(1)} °C
              </span>
              <span className="text-xs font-mono text-slate-500">
                Cible {state.dhw.targetTankTemp.toFixed(0)} °C
              </span>
            </div>
            <div className="mt-3 pt-2.5 border-t border-slate-100 text-[11px] font-mono text-slate-500 flex justify-between">
              <span>Ballon {state.dhw.tankVolumeLiters} L</span>
              <span>Mode {state.dhw.mode === 'eco' ? 'Éco' : 'Normal'}</span>
            </div>
          </div>
        </div>

        {/* Résumé Suivi PAC & Économies N-1 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-emerald-600" />
              Bilan Économies PAC vs Ancien Chauffage (N-1)
            </h2>
            {suiviModel.last && (
              <span className="text-[11px] font-mono text-slate-500">
                Dernier jour : {fmtDateFr(suiviModel.last.date)}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
              <div className="text-[11px] text-slate-500">Économie cumulée</div>
              <div
                className={`mt-1 text-lg font-mono font-bold ${
                  suiviModel.kpi.eco_cumul === null
                    ? 'text-slate-900'
                    : suiviModel.kpi.eco_cumul >= 0
                    ? 'text-emerald-700'
                    : 'text-red-700'
                }`}
              >
                {suiviModel.kpi.eco_cumul !== null
                  ? `${frNum(suiviModel.kpi.eco_cumul, 0, true)} €`
                  : '–'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
              <div className="text-[11px] text-slate-500">Gain %</div>
              <div
                className={`mt-1 text-lg font-mono font-bold ${
                  suiviModel.kpi.benef_cumul === null
                    ? 'text-slate-900'
                    : suiviModel.kpi.benef_cumul >= 0
                    ? 'text-emerald-700'
                    : 'text-red-700'
                }`}
              >
                {suiviModel.kpi.benef_cumul !== null
                  ? `${frNum(suiviModel.kpi.benef_cumul * 100, 0, true)} %`
                  : '–'}
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-100 p-3">
              <div className="text-[11px] text-slate-500">COP moyen réel</div>
              <div className="mt-1 text-lg font-mono font-bold text-slate-900">
                {frNum(suiviModel.kpi.cop_moyen, 2)}
              </div>
            </div>
          </div>
        </section>

        {onOpenFullVersion && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={onOpenFullVersion}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 shadow-xs transition-colors"
            >
              <LayoutGrid className="w-4 h-4 text-sky-600" />
              Ouvrir la version complète (tous les graphiques &amp; suivi)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
