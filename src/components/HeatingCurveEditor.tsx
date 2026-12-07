import { useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import type { CurvePoint, EcodanState } from '../shared/types.ts';

interface HeatingCurveEditorProps {
  state: EcodanState;
  onSaveCurve: (zoneId: 1 | 2, curve: CurvePoint[]) => Promise<void>;
  saving: boolean;
  readOnly: boolean;
}

const PRESETS: Record<'plancher_eco' | 'plancher_confort' | 'radiateurs_zubadan', { label: string; points: CurvePoint[] }> = {
  plancher_eco: {
    label: 'Plancher basse temp. (Éco)',
    points: [
      { outdoorTemp: -15, flowTemp: 41 },
      { outdoorTemp: -7, flowTemp: 37 },
      { outdoorTemp: 0, flowTemp: 33 },
      { outdoorTemp: 7, flowTemp: 29 },
      { outdoorTemp: 15, flowTemp: 25 },
    ],
  },
  plancher_confort: {
    label: 'Plancher Standard Ecodan',
    points: [
      { outdoorTemp: -15, flowTemp: 45 },
      { outdoorTemp: -7, flowTemp: 40 },
      { outdoorTemp: 0, flowTemp: 36 },
      { outdoorTemp: 7, flowTemp: 32 },
      { outdoorTemp: 15, flowTemp: 27 },
    ],
  },
  radiateurs_zubadan: {
    label: 'Radiateurs / Grand Froid Zubadan',
    points: [
      { outdoorTemp: -15, flowTemp: 55 },
      { outdoorTemp: -7, flowTemp: 50 },
      { outdoorTemp: 0, flowTemp: 45 },
      { outdoorTemp: 7, flowTemp: 40 },
      { outdoorTemp: 15, flowTemp: 33 },
    ],
  },
};

function interpolate(curve: CurvePoint[], outdoor: number): number {
  const sorted = [...curve].sort((a, b) => a.outdoorTemp - b.outdoorTemp);
  if (outdoor <= sorted[0].outdoorTemp) return sorted[0].flowTemp;
  if (outdoor >= sorted[sorted.length - 1].outdoorTemp) return sorted[sorted.length - 1].flowTemp;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (outdoor >= a.outdoorTemp && outdoor <= b.outdoorTemp) {
      const r = (outdoor - a.outdoorTemp) / (b.outdoorTemp - a.outdoorTemp);
      return Math.round((a.flowTemp + r * (b.flowTemp - a.flowTemp)) * 10) / 10;
    }
  }
  return 35;
}

export function HeatingCurveEditor({ state, onSaveCurve, saving, readOnly }: HeatingCurveEditorProps) {
  const [selectedZone, setSelectedZone] = useState<1 | 2>(1);
  const currentCurve = selectedZone === 1 ? state.zone1.curve : state.zone2.curve;
  const [draft, setDraft] = useState<CurvePoint[]>(currentCurve);
  const [dirty, setDirty] = useState(false);

  const handleZoneSwitch = (z: 1 | 2) => {
    setSelectedZone(z);
    setDraft(z === 1 ? state.zone1.curve : state.zone2.curve);
    setDirty(false);
  };

  const adjustFlow = (index: number, delta: number) => {
    setDraft((prev) =>
      prev.map((pt, idx) =>
        idx === index
          ? { ...pt, flowTemp: Math.max(20, Math.min(60, Math.round((pt.flowTemp + delta) * 10) / 10)) }
          : pt
      )
    );
    setDirty(true);
  };

  const applyPreset = (key: keyof typeof PRESETS) => {
    setDraft(PRESETS[key].points);
    setDirty(true);
  };

  const resetDraft = () => {
    setDraft(currentCurve);
    setDirty(false);
  };

  const handleSave = async () => {
    await onSaveCurve(selectedZone, draft);
    setDirty(false);
  };

  const width = 640;
  const height = 270;
  const padL = 48;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const minOut = -16;
  const maxOut = 16;
  const minFlow = 20;
  const maxFlow = 60;

  const toX = (tOut: number) => padL + ((tOut - minOut) / (maxOut - minOut)) * plotW;
  const toY = (tFlow: number) => padT + plotH - ((tFlow - minFlow) / (maxFlow - minFlow)) * plotH;

  const sortedDraft = [...draft].sort((a, b) => a.outdoorTemp - b.outdoorTemp);
  const curvePath = sortedDraft
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.outdoorTemp).toFixed(1)} ${toY(pt.flowTemp).toFixed(1)}`)
    .join(' ');

  const liveOut = state.telemetry.outdoorTemp;
  const liveFlowTarget = interpolate(sortedDraft, liveOut);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              Loi d’eau (Courbe de compensation climatique)
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              {readOnly
                ? 'Mode analyse (lecture seule) · Consultation des consignes de départ selon la température extérieure.'
                : 'Ajuste la température de départ d’eau selon la température extérieure pour maximiser le COP Zubadan.'}
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => handleZoneSwitch(1)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                selectedZone === 1
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {state.zone1.name}
            </button>
            <button
              type="button"
              onClick={() => handleZoneSwitch(2)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                selectedZone === 2
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {state.zone2.name}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-5 items-start">
          {/* Interactive SVG Curve */}
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 mb-3">
              <span>Point de fonctionnement actuel :</span>
              <span className="font-mono tabular-nums text-slate-900 font-semibold">
                T° ext {liveOut.toFixed(1)} °C → Départ cible {liveFlowTarget.toFixed(1)} °C
              </span>
            </div>

            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="w-full h-auto border border-slate-100 rounded-lg bg-slate-50/50"
              role="img"
              aria-label="Graphique de la loi d'eau"
            >
              {[25, 30, 35, 40, 45, 50, 55].map((f) => (
                <g key={f}>
                  <line x1={padL} y1={toY(f)} x2={width - padR} y2={toY(f)} stroke="#E2E8F0" strokeWidth="1" />
                  <text x={padL - 8} y={toY(f) + 4} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                    {f}°
                  </text>
                </g>
              ))}
              {[-15, -10, -5, 0, 5, 10, 15].map((o) => (
                <g key={o}>
                  <line x1={toX(o)} y1={padT} x2={toX(o)} y2={padT + plotH} stroke="#E2E8F0" strokeWidth="1" />
                  <text x={toX(o)} y={height - 10} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono">
                    {o}°
                  </text>
                </g>
              ))}

              <path d={curvePath} fill="none" stroke="#0284C7" strokeWidth="2.5" strokeLinejoin="round" />

              {sortedDraft.map((pt, i) => (
                <g key={i}>
                  <circle
                    cx={toX(pt.outdoorTemp)}
                    cy={toY(pt.flowTemp)}
                    r="5"
                    fill="#FFFFFF"
                    stroke="#0284C7"
                    strokeWidth="2.5"
                  />
                  <text
                    x={toX(pt.outdoorTemp)}
                    y={toY(pt.flowTemp) - 10}
                    textAnchor="middle"
                    className="fill-slate-700 text-[10px] font-mono font-semibold"
                  >
                    {pt.flowTemp}°
                  </text>
                </g>
              ))}

              {/* Current Outdoor Operating Point */}
              <line
                x1={toX(liveOut)}
                y1={padT}
                x2={toX(liveOut)}
                y2={padT + plotH}
                stroke="#D97706"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <circle
                cx={toX(liveOut)}
                cy={toY(liveFlowTarget)}
                r="6"
                fill="#D97706"
                stroke="#FFFFFF"
                strokeWidth="2"
              />
            </svg>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 mr-1">Profils rapides :</span>
              {(Object.keys(PRESETS) as Array<keyof typeof PRESETS>).map((key) => (
                <button
                  key={key}
                  type="button"
                  disabled={readOnly}
                  onClick={() => applyPreset(key)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    readOnly
                      ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                      : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                  }`}
                >
                  {PRESETS[key].label}
                </button>
              ))}
            </div>
          </div>

          {/* 5-Point Stepper Table */}
          <div className="lg:col-span-5 border border-slate-200 rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="text-left font-medium px-4 py-2.5">T° Extérieure</th>
                  <th className="text-right font-medium px-4 py-2.5">Départ d’eau cible</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {draft.map((pt, idx) => (
                  <tr key={pt.outdoorTemp} className="h-11 hover:bg-slate-50/70">
                    <td className="px-4 font-mono tabular-nums text-slate-700 font-medium">
                      {pt.outdoorTemp > 0 ? `+${pt.outdoorTemp}` : pt.outdoorTemp} °C
                    </td>
                    <td className="px-4 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => adjustFlow(idx, -0.5)}
                          aria-label={`Diminuer départ pour ${pt.outdoorTemp}°C`}
                          className={`w-8 h-8 inline-flex items-center justify-center rounded-md border transition-colors ${
                            readOnly
                              ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-16 text-center font-mono tabular-nums font-semibold text-slate-900">
                          {pt.flowTemp.toFixed(1)} °C
                        </span>
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => adjustFlow(idx, 0.5)}
                          aria-label={`Augmenter départ pour ${pt.outdoorTemp}°C`}
                          className={`w-8 h-8 inline-flex items-center justify-center rounded-md border transition-colors ${
                            readOnly
                              ? 'border-slate-200 bg-slate-100 text-slate-300 cursor-not-allowed'
                              : 'border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={resetDraft}
                disabled={readOnly || !dirty || saving}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-400 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={readOnly || !dirty || saving}
                className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  readOnly
                    ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                    : 'text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-40'
                }`}
              >
                {readOnly ? 'Lecture seule' : saving ? 'Enregistrement…' : 'Appliquer la loi d’eau'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
