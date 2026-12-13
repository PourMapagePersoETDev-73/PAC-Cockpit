import { useEffect, useState } from 'react';
import type { DerivedTtcTariffInfo } from '../types/pac.ts';
import type { EcodanState, TariffConfig, TariffPlanType, TempoDayColor } from '../shared/types.ts';

interface AutomationTariffViewProps {
  state: EcodanState;
  onSaveTariff: (config: Partial<TariffConfig>) => Promise<void>;
  onToggleRule: (ruleId: string, enabled: boolean) => Promise<void>;
  saving: boolean;
  readOnly: boolean;
  derivedTtc?: DerivedTtcTariffInfo | null;
  onApplyDerivedTtc?: (rateTtc: number) => Promise<void>;
}

export function AutomationTariffView({
  state,
  onSaveTariff,
  onToggleRule,
  saving,
  readOnly,
  derivedTtc,
  onApplyDerivedTtc,
}: AutomationTariffViewProps) {
  const { tariff, rules } = state;
  const [plan, setPlan] = useState<TariffPlanType>(tariff.plan);
  const [tempoColor, setTempoColor] = useState<TempoDayColor>(tariff.tempoColorToday);
  const [hpPrice, setHpPrice] = useState(String(tariff.hpPriceEur));
  const [hcPrice, setHcPrice] = useState(String(tariff.hcPriceEur));
  const [basePrice, setBasePrice] = useState(String(tariff.basePriceEur));
  const [hcStart, setHcStart] = useState(String(tariff.hcStartHour));
  const [hcEnd, setHcEnd] = useState(String(tariff.hcEndHour));

  useEffect(() => {
    setBasePrice(String(tariff.basePriceEur));
  }, [tariff.basePriceEur]);

  const handleTariffSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveTariff({
      plan,
      tempoColorToday: tempoColor,
      basePriceEur: Number(basePrice) || tariff.basePriceEur,
      hpPriceEur: Number(hpPrice) || tariff.hpPriceEur,
      hcPriceEur: Number(hcPrice) || tariff.hcPriceEur,
      hcStartHour: Number(hcStart),
      hcEndHour: Number(hcEnd),
    });
  };

  // Savings comparison vs direct electric heater (COP = 1.0)
  const directElecCostToday = state.telemetry.dailyThermalKwh * tariff.currentPriceEurPerKwh;
  const savingToday = Math.max(0, directElecCostToday - state.telemetry.dailyCostEur);

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Tariff Configurator */}
        <form
          onSubmit={handleTariffSubmit}
          className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
        >
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-lg font-semibold text-slate-900">Contrat &amp; Tarif Électrique</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tarif en cours :{' '}
              {tariff.plan === 'base'
                ? 'Tarif Base'
                : tariff.currentIsOffPeak
                ? 'Heures Creuses'
                : 'Heures Pleines'}{' '}
              ·{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-800">
                {tariff.currentPriceEurPerKwh.toFixed(4)} €/kWh TTC
              </span>
            </p>
          </div>

          {derivedTtc && derivedTtc.sampleCount > 0 && (
            <div className="rounded-lg border border-teal-200 bg-teal-50/70 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-teal-900">
                  Tarif Base TTC réel constaté (EDF)
                </span>
                <span className="font-mono font-bold text-teal-800">
                  {derivedTtc.kwhPriceTtc.toFixed(4)} €/kWh TTC
                </span>
              </div>
              <p className="text-[11px] text-teal-800/90 leading-relaxed">
                Calculé sur vos {derivedTtc.sampleCount} journées EDF réelles après déduction de l’abonnement fixe de{' '}
                <span className="font-mono font-semibold">{derivedTtc.aboDailyTtc.toFixed(2)} €/j</span> TTC
                (fourchette {(derivedTtc.minKwhPriceTtc ?? derivedTtc.kwhPriceTtc).toFixed(4)} →{' '}
                {(derivedTtc.maxKwhPriceTtc ?? derivedTtc.kwhPriceTtc).toFixed(4)} €/kWh).
              </p>
              {onApplyDerivedTtc && Math.abs(tariff.basePriceEur - derivedTtc.kwhPriceTtc) > 0.0002 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setPlan('base');
                    setBasePrice(String(derivedTtc.kwhPriceTtc));
                    void onApplyDerivedTtc(derivedTtc.kwhPriceTtc);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-md bg-teal-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-teal-800 disabled:opacity-50 transition-colors"
                >
                  Appliquer {derivedTtc.kwhPriceTtc.toFixed(4)} €/kWh TTC aux 2 modules
                </button>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">Option tarifaire EDF / Fournisseur</label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'base', label: 'Base' },
                  { id: 'hphc', label: 'HP / HC' },
                  { id: 'tempo', label: 'EDF Tempo' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPlan(opt.id)}
                  className={`py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    plan === opt.id ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {plan === 'base' && (
            <div>
              <label htmlFor="base-price" className="block text-xs font-medium text-slate-700 mb-1.5">
                Prix du kWh (€ TTC)
              </label>
              <input
                id="base-price"
                type="number"
                step="0.0001"
                min="0.05"
                max="1.5"
                value={basePrice}
                onChange={(e) => setBasePrice(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          )}

          {plan === 'hphc' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="hp-price" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Heures Pleines (€/kWh)
                  </label>
                  <input
                    id="hp-price"
                    type="number"
                    step="0.0001"
                    min="0.05"
                    max="1.5"
                    value={hpPrice}
                    onChange={(e) => setHpPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div>
                  <label htmlFor="hc-price" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Heures Creuses (€/kWh)
                  </label>
                  <input
                    id="hc-price"
                    type="number"
                    step="0.0001"
                    min="0.05"
                    max="1.5"
                    value={hcPrice}
                    onChange={(e) => setHcPrice(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="hc-start" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Début HC (heure)
                  </label>
                  <input
                    id="hc-start"
                    type="number"
                    min="0"
                    max="23"
                    value={hcStart}
                    onChange={(e) => setHcStart(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label htmlFor="hc-end" className="block text-xs font-medium text-slate-700 mb-1.5">
                    Fin HC (heure)
                  </label>
                  <input
                    id="hc-end"
                    type="number"
                    min="0"
                    max="23"
                    value={hcEnd}
                    onChange={(e) => setHcEnd(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>
          )}

          {plan === 'tempo' && (
            <div className="space-y-3">
              <label className="block text-xs font-medium text-slate-700">Couleur du jour EDF Tempo</label>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'bleu', label: 'Jour Bleu', sub: '0,161 / 0,130 €' },
                    { id: 'blanc', label: 'Jour Blanc', sub: '0,189 / 0,149 €' },
                    { id: 'rouge', label: 'Jour Rouge', sub: '0,756 / 0,157 €' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setTempoColor(c.id)}
                    className={`p-2.5 text-left rounded-lg border transition-colors ${
                      tempoColor === c.id
                        ? 'border-sky-600 bg-sky-50/60 text-slate-900'
                        : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold">{c.label}</div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">{c.sub}</div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-4">
            <div className="text-xs text-slate-600">
              Économie Zubadan / 24h :{' '}
              <span className="font-mono font-semibold tabular-nums text-emerald-700">
                +{savingToday.toFixed(2)} €
              </span>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-lg disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {saving ? 'Mise à jour…' : 'Enregistrer le tarif'}
            </button>
          </div>
        </form>

        {/* Smart Optimization Rules */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          <div className="border-b border-slate-100 pb-3 mb-4">
            <h2 className="text-lg font-semibold text-slate-900">Pilotage Automatisé &amp; Effacement</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {readOnly
                ? 'Mode analyse (lecture seule) · Les règles d’envoi de commandes vers la PAC sont verrouillées et inactives.'
                : 'Règles actives pour déplacer les cycles ECS et optimiser le SCOP selon les plages tarifaires.'}
            </p>
          </div>

          <div className="divide-y divide-slate-100">
            {rules.map((rule) => (
              <div key={rule.id} className="py-4 first:pt-0 last:pb-0 flex items-start justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className={`text-sm font-semibold ${readOnly ? 'text-slate-500' : 'text-slate-900'}`}>
                    {rule.title}
                  </div>
                  <p className="text-xs text-slate-500 leading-relaxed">{rule.description}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 pt-1">
                    <span className="font-mono tabular-nums">{rule.triggerSummary}</span>
                    <span aria-hidden="true">→</span>
                    <span className="font-medium text-slate-500">{rule.actionSummary}</span>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  disabled={readOnly}
                  aria-checked={readOnly ? false : rule.enabled}
                  aria-label={`Activer ou désactiver ${rule.title}`}
                  onClick={() => onToggleRule(rule.id, !rule.enabled)}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors ${
                    readOnly
                      ? 'bg-slate-200 opacity-50 cursor-not-allowed'
                      : rule.enabled
                      ? 'bg-sky-600 cursor-pointer'
                      : 'bg-slate-200 cursor-pointer'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      !readOnly && rule.enabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
