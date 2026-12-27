import { useState } from 'react';
import type { RealtimeSample } from '../shared/types.ts';

interface RealtimePowerChartProps {
  samples: RealtimeSample[];
  compact?: boolean;
}

export function RealtimePowerChart({ samples, compact = false }: RealtimePowerChartProps) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  if (samples.length === 0) {
    return (
      <div className={`${compact ? 'h-40' : 'h-64'} flex items-center justify-center text-sm text-slate-500`}>
        Aucune donnée temps réel disponible.
      </div>
    );
  }

  const width = 820;
  const height = 250;
  const padLeft = 44;
  const padRight = 18;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const maxKw = Math.max(
    4,
    Math.ceil(Math.max(...samples.map((s) => Math.max(s.thermalKw, s.electricalKw))) * 1.15)
  );

  const getX = (index: number) =>
    padLeft + (samples.length === 1 ? 0 : (index / (samples.length - 1)) * plotW);
  const getY = (kw: number) => padTop + plotH - (kw / maxKw) * plotH;

  const thermalPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(s.thermalKw).toFixed(1)}`)
    .join(' ');
  const thermalArea = `${thermalPath} L ${getX(samples.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${getX(0).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const elecPath = samples
    .map((s, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(s.electricalKw).toFixed(1)}`)
    .join(' ');
  const elecArea = `${elecPath} L ${getX(samples.length - 1).toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${getX(0).toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((r) => ({
    y: padTop + plotH - r * plotH,
    label: (r * maxKw).toFixed(1),
  }));

  const activeIndex = hoverIndex !== null ? hoverIndex : samples.length - 1;
  const activeSample = samples[activeIndex];

  return (
    <div className={compact ? 'space-y-2' : 'space-y-4'}>
      <div
        className={`flex flex-wrap items-baseline justify-between border-b border-slate-100 ${
          compact ? 'gap-x-3 gap-y-1 pb-2' : 'gap-4 pb-3'
        }`}
      >
        <div
          className={`flex flex-wrap items-center text-slate-600 ${
            compact ? 'gap-x-3 gap-y-1 text-[11px]' : 'gap-5 text-xs'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 whitespace-nowrap">
            <span className="w-3 h-0.5 bg-amber-600 inline-block" aria-hidden="true" />
            {compact ? 'Thermique (kW th)' : 'Puissance thermique produite (kW th)'}
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-900 whitespace-nowrap">
            <span className="w-3 h-0.5 bg-sky-600 inline-block" aria-hidden="true" />
            {compact ? 'Électrique (kW él.)' : 'Puissance électrique absorbée (kW él.)'}
          </span>
        </div>
        <div
          className={`flex flex-wrap items-center font-mono tabular-nums text-slate-700 ${
            compact ? 'gap-x-1.5 gap-y-0.5 text-[11px]' : 'gap-x-3 gap-y-1 text-xs'
          }`}
        >
          <span>{activeSample.label}</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-sky-700 font-semibold">{activeSample.electricalKw.toFixed(2)} kW él.</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-amber-700 font-semibold">{activeSample.thermalKw.toFixed(2)} kW th</span>
          <span aria-hidden="true" className="text-slate-300">·</span>
          <span className="text-emerald-700 font-semibold">COP {activeSample.cop.toFixed(2)}</span>
        </div>
      </div>

      <div className="relative w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto select-none"
          role="img"
          aria-label="Courbe temps réel des puissances électrique et thermique"
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id="thermalFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#D97706" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#D97706" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="elecFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0284C7" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0284C7" stopOpacity="0.02" />
            </linearGradient>
          </defs>

          {/* Off-peak background bands */}
          {samples.map((s, i) => {
            if (!s.isOffPeak || i === samples.length - 1) return null;
            const x1 = getX(i);
            const x2 = getX(i + 1);
            return (
              <rect
                key={`hc-${i}`}
                x={x1}
                y={padTop}
                width={Math.max(1, x2 - x1)}
                height={plotH}
                fill="#E0F2FE"
                opacity={0.45}
              />
            );
          })}

          {/* Horizontal grid lines */}
          {gridLines.map((g, idx) => (
            <g key={idx}>
              <line
                x1={padLeft}
                y1={g.y}
                x2={width - padRight}
                y2={g.y}
                stroke="#E2E8F0"
                strokeWidth="1"
              />
              <text
                x={padLeft - 8}
                y={g.y + 4}
                textAnchor="end"
                className="fill-slate-400 text-[10px] font-mono tabular-nums"
              >
                {g.label}
              </text>
            </g>
          ))}

          {/* X-axis timestamps */}
          {[0, Math.floor(samples.length / 3), Math.floor((samples.length * 2) / 3), samples.length - 1].map((idx) => (
            <text
              key={`xlab-${idx}`}
              x={getX(idx)}
              y={height - 8}
              textAnchor={idx === 0 ? 'start' : idx === samples.length - 1 ? 'end' : 'middle'}
              className="fill-slate-400 text-[10px] font-mono tabular-nums"
            >
              {samples[idx]?.label}
            </text>
          ))}

          {/* Area & curves */}
          <path d={thermalArea} fill="url(#thermalFill)" />
          <path d={elecArea} fill="url(#elecFill)" />
          <path
            d={thermalPath}
            fill="none"
            stroke="#D97706"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <path
            d={elecPath}
            fill="none"
            stroke="#0284C7"
            strokeWidth="2.2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Active hover vertical hairline and markers */}
          <line
            x1={getX(activeIndex)}
            y1={padTop}
            x2={getX(activeIndex)}
            y2={padTop + plotH}
            stroke="#94A3B8"
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <circle
            cx={getX(activeIndex)}
            cy={getY(activeSample.thermalKw)}
            r="4"
            fill="#D97706"
            stroke="#FFFFFF"
            strokeWidth="1.5"
          />
          <circle
            cx={getX(activeIndex)}
            cy={getY(activeSample.electricalKw)}
            r="4"
            fill="#0284C7"
            stroke="#FFFFFF"
            strokeWidth="1.5"
          />

          {/* Invisible hover columns */}
          {samples.map((_s, i) => {
            const colW = plotW / Math.max(1, samples.length - 1);
            return (
              <rect
                key={`hit-${i}`}
                x={Math.max(padLeft, getX(i) - colW / 2)}
                y={padTop}
                width={colW}
                height={plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIndex(i)}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
