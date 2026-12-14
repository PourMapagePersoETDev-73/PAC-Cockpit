import type { EcodanState } from '../shared/types.ts';

interface ThermodynamicFlowCardProps {
  state: EcodanState;
}

const MODE_LABELS: Record<EcodanState['operationMode'], string> = {
  heating_z1: 'Chauffage Zone 1 actif',
  heating_z2: 'Chauffage Zone 2 actif',
  heating_both: 'Chauffage Zones 1 & 2',
  dhw: 'Production Eau Chaude Sanitaire',
  defrost: 'Cycle dégivrage Zubadan',
  idle: 'En veille · Consigne atteinte',
  off: 'Système arrêté',
  holiday: 'Mode Hors-gel / Vacances',
};

export function ThermodynamicFlowCard({ state }: ThermodynamicFlowCardProps) {
  const { telemetry, zone1, zone2, dhw, operationMode } = state;
  const active = operationMode !== 'off' && operationMode !== 'idle';

  return (
    <section
      aria-label="Synoptique thermodynamique Zubadan"
      className="keep-dark-card bg-slate-900 text-slate-100 rounded-xl border border-slate-800 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-white">
            Circuit Thermodynamique &amp; Hydraulique
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            {MODE_LABELS[operationMode]} · {state.connection.unitModel}
          </p>
        </div>
        <div className="text-right font-mono tabular-nums text-xs text-slate-300">
          <span>
            Circulateur{' '}
            <strong className={telemetry.circulatorActive ?? active ? 'text-emerald-400' : 'text-slate-400'}>
              {telemetry.circulatorActive ?? active ? 'En route' : 'Arrêt'}
            </strong>
          </span>
          <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
          <span>Débit {telemetry.primaryFlowLpm.toFixed(1)} L/min</span>
          {typeof telemetry.waterPressureBar === 'number' && (
            <>
              <span className="mx-2 text-slate-600" aria-hidden="true">·</span>
              <span>{telemetry.waterPressureBar.toFixed(2)} bar</span>
            </>
          )}
        </div>
      </div>

      {/* 3-Stage Thermodynamic Chain */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-5 items-stretch">
        {/* Stage 1: Outdoor Unit Zubadan */}
        <div className="flex flex-col justify-between border border-slate-800 bg-slate-950/60 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Groupe Extérieur Zubadan</span>
            <span className="text-xs font-mono tabular-nums text-sky-400">
              {telemetry.flashInjectionActive ? 'Flash Injection Actif' : 'Inverter R32'}
            </span>
          </div>
          <div className="my-4 grid grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-slate-400">T° Extérieure</div>
              <div className="text-2xl font-mono font-semibold tabular-nums text-white mt-0.5">
                {telemetry.outdoorTemp.toFixed(1)} °C
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Modulation</div>
              <div className="text-2xl font-mono font-semibold tabular-nums text-sky-400 mt-0.5">
                {telemetry.compressorModulationPct}%
              </div>
            </div>
          </div>
          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
            <span>Élec. absorbée</span>
            <span className="text-slate-200 font-medium">{telemetry.electricalPowerW} W</span>
          </div>
        </div>

        {/* Stage 2: Hydrobox Ecodan Exchange */}
        <div className="flex flex-col justify-between border border-slate-800 bg-slate-950/60 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Module Hydraulique Ecodan</span>
            <span
              className={`text-xs font-mono tabular-nums ${
                active ? 'text-emerald-400' : 'text-slate-500'
              }`}
            >
              {active ? `COP ${telemetry.instantCop.toFixed(2)}` : 'Standby'}
            </span>
          </div>
          <div className="my-4 grid grid-cols-3 gap-3">
            <div>
              <div className="text-xs text-slate-400">Départ eau</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-amber-400 mt-0.5">
                {zone1.flowTemp.toFixed(1)}°
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Retour eau</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-sky-300 mt-0.5">
                {zone1.returnTemp.toFixed(1)}°
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-400">Delta T</div>
              <div className="text-xl font-mono font-semibold tabular-nums text-white mt-0.5">
                {telemetry.deltaTK.toFixed(1)} K
              </div>
            </div>
          </div>
          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
            <span>
              {typeof telemetry.waterPressureBar === 'number'
                ? `Pression ${telemetry.waterPressureBar.toFixed(2)} bar`
                : 'Pression : manomètre local'}
            </span>
            <span className="text-amber-300 font-medium">{telemetry.thermalPowerW} W</span>
          </div>
        </div>

        {/* Stage 3: Emitters & DHW */}
        <div className="flex flex-col justify-between border border-slate-800 bg-slate-950/60 rounded-lg p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">Distribution &amp; Ballon ECS</span>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {dhw.tankVolumeLiters} L
            </span>
          </div>
          <div className="my-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-300 truncate">{zone1.name}</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                    zone1.activeHeating
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {zone1.activeHeating ? 'Actif' : 'Arrêt'}
                </span>
              </div>
              <span className="font-mono tabular-nums text-white font-medium shrink-0">
                {zone1.roomTemp.toFixed(1)} °C / {zone1.targetRoomTemp.toFixed(1)} °C
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-300 truncate">{zone2.name}</span>
                {zone2.enabled && (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                      zone2.activeHeating
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {zone2.activeHeating ? 'Actif' : 'Arrêt'}
                  </span>
                )}
              </div>
              <span className="font-mono tabular-nums text-slate-200 font-medium shrink-0">
                {zone2.enabled
                  ? `${zone2.roomTemp.toFixed(1)} °C / ${zone2.targetRoomTemp.toFixed(1)} °C`
                  : 'Désactivée'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-slate-300 truncate">Ballon Eau Chaude</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                    operationMode === 'dhw' || dhw.forcedBoost
                      ? 'bg-amber-500/20 text-amber-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {operationMode === 'dhw' || dhw.forcedBoost ? 'Actif' : 'Arrêt'}
                </span>
              </div>
              <span className="font-mono tabular-nums text-slate-200 font-medium shrink-0">
                {dhw.tankTemp.toFixed(1)} °C / {dhw.targetTankTemp.toFixed(0)} °C
              </span>
            </div>
          </div>
          <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-400 font-mono tabular-nums">
            <span>Énergie gratuite air (jour)</span>
            <span className="text-emerald-400 font-medium">{telemetry.dailyFreeAirKwh.toFixed(1)} kWh</span>
          </div>
        </div>
      </div>
    </section>
  );
}
