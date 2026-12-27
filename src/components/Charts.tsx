import React, { useContext, useId, useState } from 'react';
import { motion } from 'motion/react';
import type { ComputedDay, PacModel } from '../types/pac.ts';
import {
  type DayExtraAnalysis,
  fmtShortDateFr,
  frNum,
  type SeasonEquivGazAnalysis,
  type TempProfileAnalysis,
} from '../lib/pacEngine.ts';

export const ChartExpandedContext = React.createContext(false);
function useChartExpanded() {
  return useContext(ChartExpandedContext);
}

const COLORS = {
  pac: 'var(--chart-pac, #0F766E)',
  ref: 'var(--chart-ref, #0284C7)',
  good: 'var(--chart-good, #16A34A)',
  bad: 'var(--chart-bad, #DC2626)',
  warn: 'var(--chart-warn, #D97706)',
  gaz: 'var(--chart-gaz, #EA580C)',
  navy: 'var(--chart-navy, #0F172A)',
  grid: 'var(--chart-grid, #E2E8F0)',
  axisText: 'var(--chart-axis, #64748B)',
  faint: 'var(--chart-faint, #94A3B8)',
  track: 'var(--chart-track, #E2E8F0)',
  dotStroke: 'var(--chart-dot-stroke, #FFFFFF)',
};

function niceMax(val: number, fallback = 10): number {
  if (!Number.isFinite(val) || val <= 0) return fallback;
  return val * 1.12;
}

function niceMin(val: number): number {
  if (!Number.isFinite(val) || val >= 0) return 0;
  return val * 1.12;
}

interface TooltipState {
  x: number;
  y: number;
  containerWidth?: number;
  title: string;
  lines: Array<{ label: string; value: string; color?: string }>;
}

function ChartTooltip({ tip, width }: { tip: TooltipState | null; width: number }) {
  if (!tip) return null;
  const effectiveW = tip.containerWidth ?? width;
  const isPhone = typeof window !== 'undefined' && window.innerWidth < 640;
  const metricLines = tip.lines.filter(
    (l) => l.label.toLowerCase() !== 'base' && l.value.length <= 26
  );
  const noteLines = tip.lines.filter(
    (l) => l.label.toLowerCase() === 'base' || l.value.length > 26
  );

  // Smartphone: dock full-width cleanly BELOW the chart so bars/curves remain 100% visible
  // and nothing ever clips off the left or right edge.
  if (isPhone) {
    return (
      <div className="chart-tooltip pointer-events-none mt-2 w-full rounded-xl border px-3 py-2 text-[11px] shrink-0">
        <div className="chart-tooltip-title border-b pb-1 mb-1.5 font-semibold text-[11.5px] leading-snug">
          {tip.title}
        </div>
        {metricLines.length > 0 && (
          <div className="space-y-1">
            {metricLines.map((l, idx) => (
              <div key={idx} className="flex items-center justify-between gap-3 min-w-0">
                <span className="chart-tooltip-label flex items-center gap-1.5 min-w-0 truncate">
                  {l.color && (
                    <span
                      className="inline-block h-2 w-2 rounded-xs shrink-0"
                      style={{ backgroundColor: l.color }}
                    />
                  )}
                  <span className="truncate">{l.label}</span>
                </span>
                <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap text-right shrink-0">
                  {l.value}
                </span>
              </div>
            ))}
          </div>
        )}
        {noteLines.length > 0 && (
          <div className="chart-tooltip-note mt-1.5 pt-1 border-t space-y-0.5">
            {noteLines.map((l, idx) => (
              <div key={idx} className="leading-snug">
                <span className="chart-tooltip-label text-[10px] font-medium uppercase tracking-wide mr-1.5">
                  {l.label}
                </span>
                <span className="chart-tooltip-value text-[10.5px] font-medium">
                  {l.value}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // Tablet/Desktop: floating tooltip strictly clamped within chart bounds
  const isNarrowCard = effectiveW < 340;
  const maxTipW = Math.min(308, Math.max(200, effectiveW - 16));
  const flipLeft = tip.x > effectiveW * 0.56;
  const clampedLeft = Math.max(8, Math.min(effectiveW - maxTipW - 8, tip.x + 14));
  const clampedRight = Math.max(8, Math.min(effectiveW - maxTipW - 8, effectiveW - tip.x + 14));

  return (
    <div
      className={`chart-tooltip pointer-events-none absolute z-20 rounded-xl border text-xs ${
        isNarrowCard ? 'left-1 right-1 px-2.5 py-2' : 'min-w-[210px] px-3.5 py-2.5'
      }`}
      style={
        isNarrowCard
          ? { top: 4 }
          : {
              maxWidth: maxTipW,
              top: Math.max(8, tip.y - 12),
              left: flipLeft ? undefined : clampedLeft,
              right: flipLeft ? clampedRight : undefined,
            }
      }
    >
      <div className="chart-tooltip-title border-b pb-1.5 mb-2 font-semibold text-[12px] leading-snug">
        {tip.title}
      </div>
      {metricLines.length > 0 && (
        <div className="space-y-1.5">
          {metricLines.map((l, idx) => (
            <div key={idx} className="flex items-center justify-between gap-4 min-w-0">
              <span className="chart-tooltip-label flex items-center gap-2 min-w-0 truncate">
                {l.color && (
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-xs shrink-0"
                    style={{ backgroundColor: l.color }}
                  />
                )}
                <span className="truncate">{l.label}</span>
              </span>
              <span className="chart-tooltip-value font-mono-num font-semibold whitespace-nowrap text-right shrink-0">
                {l.value}
              </span>
            </div>
          ))}
        </div>
      )}
      {noteLines.length > 0 && (
        <div className="chart-tooltip-note mt-2 pt-1.5 border-t space-y-1">
          {noteLines.map((l, idx) => (
            <div key={idx} className="space-y-0.5 leading-snug">
              <div className="chart-tooltip-label text-[10.5px] font-medium uppercase tracking-wide">
                {l.label}
              </div>
              <div className="chart-tooltip-value text-[11px] font-medium">
                {l.value}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function DayComparisonChart({
  day,
  model,
  compact = false,
  todayLabel = 'Aujourd’hui (EDF)',
}: {
  day: ComputedDay | null;
  model: PacModel;
  compact?: boolean;
  todayLabel?: string;
}) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const W = 420;
  const H = 250;
  const m = { l: 38, r: 10, t: 22, b: 30 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const hasRefs = Boolean(
    day && (day.refs.some((x) => x !== null) || day.ref_mean !== null)
  );
  const hasDepense = Boolean(day && day.depense !== null);

  if (!day || (!hasDepense && !hasRefs)) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[255px]' : compact ? 'h-[168px]' : 'h-[255px]'
        }`}
      >
        Saisissez l’énergie EDF du jour pour afficher la comparaison.
      </div>
    );
  }

  const validDays = model.days.filter((d) => d.depense !== null);
  const avgSelf =
    validDays.length > 0
      ? validDays.reduce((s, d) => s + (d.depense || 0), 0) / validDays.length
      : null;

  const items = hasRefs
    ? [
        { label: 'N-1', ref: day.refs[0] },
        { label: 'N-2', ref: day.refs[1] },
        { label: 'N-3', ref: day.refs[2] },
        { label: 'Moyenne', ref: day.ref_mean },
      ]
    : [
        { label: 'Jour saisi', ref: null },
        { label: 'Moy. période', ref: avgSelf },
      ];

  const allVals = [
    ...(hasDepense ? [day.depense!] : []),
    ...items.map((it) => it.ref).filter((x): x is number => x !== null),
  ];
  const yMax = niceMax(Math.max(...allVals), 10);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;
  const groupW = pw / items.length;
  const barW = Math.min(40, groupW * 0.36);

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div
        className={`${
          compact ? 'mb-1.5 gap-3 text-[11px]' : 'mb-2.5 gap-4 text-xs'
        } flex flex-wrap items-center text-slate-600 shrink-0`}
      >
        {hasDepense && (
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.pac }} />
            {todayLabel}
          </span>
        )}
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.ref }} />
          {hasRefs ? 'Référence (gaz + élec)' : 'Moyenne période EDF'}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={
          expanded
            ? 'w-full flex-1 min-h-0 overflow-visible'
            : compact
            ? 'w-full h-[168px] overflow-visible'
            : 'w-full h-[255px] overflow-visible'
        }
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} strokeWidth={1} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, yMax < 10 ? 1 : 0)}
              </text>
            </g>
          );
        })}

        {items.map((it, i) => {
          const cx = m.l + groupW * (i + 0.5);
          const showTodayBar = hasDepense && (hasRefs || i === 0);
          const todayH = hasDepense ? Math.max(0, yPos(0) - yPos(day.depense!)) : 0;
          const refH = it.ref !== null ? Math.max(0, yPos(0) - yPos(it.ref)) : 0;
          const pairedWithToday = hasDepense && hasRefs;

          return (
            <g
              key={it.label}
              onMouseMove={(ev) => {
                const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setTip({
                  x: ((cx - m.l) / pw) * rect.width,
                  y: 28,
                  containerWidth: rect.width,
                  title: it.label,
                  lines: [
                    ...(hasDepense
                      ? [
                          {
                            label: 'EDF du jour',
                            value: `${frNum(day.depense, 2)} €`,
                            color: COLORS.pac,
                          },
                        ]
                      : []),
                    {
                      label: hasRefs ? 'Réf. gaz+élec' : 'Moy. EDF',
                      value: it.ref !== null ? `${frNum(it.ref, 2)} €` : 'n/d',
                      color: COLORS.ref,
                    },
                  ],
                });
              }}
              className="cursor-pointer"
            >
              {showTodayBar && (
                <>
                  <rect
                    x={pairedWithToday ? cx - barW - 2 : cx - barW / 2}
                    y={yPos(day.depense!)}
                    width={barW}
                    height={todayH}
                    rx={3}
                    fill={COLORS.pac}
                  />
                  <text
                    x={pairedWithToday ? cx - barW / 2 - 2 : cx}
                    y={yPos(day.depense!) - 5}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={600}
                    fill={COLORS.pac}
                    className="font-mono-num"
                  >
                    {frNum(day.depense, 2)}
                  </text>
                </>
              )}

              {it.ref !== null ? (
                <>
                  <rect
                    x={pairedWithToday ? cx + 2 : cx - barW / 2}
                    y={yPos(it.ref)}
                    width={barW}
                    height={refH}
                    rx={3}
                    fill={COLORS.ref}
                  />
                  <text
                    x={pairedWithToday ? cx + barW / 2 + 2 : cx}
                    y={yPos(it.ref) - 5}
                    textAnchor="middle"
                    fontSize={11}
                    fill={COLORS.navy}
                    className="font-mono-num"
                  >
                    {frNum(it.ref, 2)}
                  </text>
                </>
              ) : (
                hasRefs && (
                  <text
                    x={pairedWithToday ? cx + barW / 2 + 2 : cx}
                    y={yPos(0) - 5}
                    textAnchor="middle"
                    fontSize={10}
                    fill={COLORS.faint}
                  >
                    n/d
                  </text>
                )
              )}

              <text
                x={cx}
                y={H - 8}
                textAnchor="middle"
                fontSize={11.5}
                fill={COLORS.navy}
                fontWeight={500}
              >
                {it.label}
              </text>
            </g>
          );
        })}
      </svg>
      <ChartTooltip tip={tip} width={420} />
    </div>
  );
}

export function AnnualSavingsGauge({
  value,
  target,
  fallbackSpend,
  compact = false,
}: {
  value: number | null;
  target: number;
  fallbackSpend: number;
  compact?: boolean;
}) {
  const expanded = useChartExpanded();
  const hasSavings = value !== null;
  const frac = hasSavings && target > 0 ? Math.max(0, Math.min(1, value / target)) : 0;
  const r = 74;
  const cx = 110;
  const cy = 98;
  const circ = Math.PI * r;
  const dashOffset = circ * (1 - frac);

  return (
    <div
      className={
        expanded
          ? 'flex flex-col items-center justify-center h-full py-2'
          : compact
          ? 'flex flex-col items-center justify-center'
          : 'flex flex-col items-center justify-center py-2'
      }
    >
      <svg
        viewBox="0 0 220 132"
        className={
          expanded
            ? 'w-full flex-1 min-h-0'
            : compact
            ? 'w-full max-w-[195px] h-[118px]'
            : 'w-full max-w-[240px] h-[146px]'
        }
      >
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={COLORS.track}
          strokeWidth={18}
          strokeLinecap="round"
        />
        {hasSavings && (
          <motion.path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke={frac >= 1 ? COLORS.good : value >= 0 ? COLORS.pac : COLORS.bad}
            strokeWidth={18}
            strokeLinecap="round"
            strokeDasharray={circ}
            initial={{ strokeDashoffset: circ }}
            animate={{ strokeDashoffset: dashOffset }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          />
        )}
        <text
          x={cx}
          y={cy - 14}
          textAnchor="middle"
          fontSize={22}
          fontWeight={700}
          fill={
            hasSavings
              ? value >= 0
                ? COLORS.good
                : COLORS.bad
              : COLORS.navy
          }
          className="font-mono-num"
        >
          {hasSavings ? `${frNum(value, 0, true)} €` : `${frNum(fallbackSpend, 0)} €`}
        </text>
        <text x={cx} y={cy + 8} textAnchor="middle" fontSize={11} fill={COLORS.axisText}>
          {hasSavings
            ? `objectif ${frNum(target, 0)} € (${frNum(frac * 100, 0)} %)`
            : 'EDF cumulé (réf. N-1 requise)'}
        </text>
      </svg>
    </div>
  );
}

export function CumulativeSpendChart({ model }: { model: PacModel }) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const tj = model.traj;
  const hasN1 = tj.some((t) => t.n1 > 0);
  const hasReel = tj.some((t) => t.reel !== null);

  if (!hasReel && !hasN1) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[230px]' : 'h-[230px]'
        }`}
      >
        Aucune donnée disponible sur l’année de chauffage.
      </div>
    );
  }

  const points = hasN1
    ? tj
    : model.hy_days.reduce<Array<{ date: string; n1: number; obj: number; reel: number | null }>>(
        (acc, r) => {
          const prev = acc.length ? acc[acc.length - 1].reel || 0 : 0;
          acc.push({
            date: r.date,
            n1: 0,
            obj: 0,
            reel: prev + (r.depense || 0),
          });
          return acc;
        },
        []
      );

  const W = 540;
  const H = 240;
  const m = { l: 48, r: 16, t: 20, b: 28 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const allVals = points.flatMap((p) => [p.n1, p.obj, p.reel ?? 0]);
  const yMax = niceMax(Math.max(...allVals), 100);
  const xPos = (i: number) => m.l + (points.length > 1 ? (i / (points.length - 1)) * pw : pw / 2);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;

  const buildPath = (vals: (number | null)[]) => {
    let d = '';
    let started = false;
    vals.forEach((v, i) => {
      if (v === null) return;
      const cmd = started ? 'L' : 'M';
      d += `${cmd}${xPos(i).toFixed(1)},${yPos(v).toFixed(1)} `;
      started = true;
    });
    return d;
  };

  const step = Math.max(1, Math.floor(points.length / 6));

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
        {hasN1 && (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.ref }} />
              N-1 (gaz + élec)
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="h-0.5 w-4 border-b-2 border-dashed"
                style={{ borderColor: COLORS.good }}
              />
              Objectif -{frNum(model.kpi.obj_pct * 100, 0)} %
            </span>
          </>
        )}
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.pac }} />
          Cette année (élec)
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : 'w-full h-[230px]'}
        onMouseMove={(ev) => {
          const rect = ev.currentTarget.getBoundingClientRect();
          const relX = ((ev.clientX - rect.left) / rect.width) * W;
          const idx = Math.max(
            0,
            Math.min(points.length - 1, Math.round(((relX - m.l) / pw) * (points.length - 1)))
          );
          const pt = points[idx];
          if (!pt) return;
          setTip({
            x: (xPos(idx) / W) * rect.width,
            y: 26,
            containerWidth: rect.width,
            title: fmtShortDateFr(pt.date),
            lines: [
              ...(hasN1
                ? [
                    { label: 'N-1 cumulé', value: `${frNum(pt.n1, 0)} €`, color: COLORS.ref },
                    { label: 'Objectif', value: `${frNum(pt.obj, 0)} €`, color: COLORS.good },
                  ]
                : []),
              {
                label: 'Cette année',
                value: pt.reel !== null ? `${frNum(pt.reel, 0)} €` : '–',
                color: COLORS.pac,
              },
            ],
          });
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, 0)} €
              </text>
            </g>
          );
        })}

        {hasN1 && (
          <>
            <motion.path
              d={buildPath(points.map((p) => p.n1))}
              fill="none"
              stroke={COLORS.ref}
              strokeWidth={2}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            />
            <motion.path
              d={buildPath(points.map((p) => p.obj))}
              fill="none"
              stroke={COLORS.good}
              strokeWidth={1.6}
              strokeDasharray="5 4"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.1 }}
            />
          </>
        )}
        <motion.path
          d={buildPath(points.map((p) => p.reel))}
          fill="none"
          stroke={COLORS.pac}
          strokeWidth={2.6}
          initial={{ pathLength: 0, opacity: 0.4 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        />

        {points.map((p, i) =>
          i % step === 0 || i === points.length - 1 ? (
            <text
              key={p.date}
              x={xPos(i)}
              y={H - 8}
              textAnchor="middle"
              fontSize={10}
              fill={COLORS.axisText}
            >
              {fmtShortDateFr(p.date)}
            </text>
          ) : null
        )}
      </svg>
      <ChartTooltip tip={tip} width={540} />
    </div>
  );
}

export function CumulativeSavingsChart({ model }: { model: PacModel }) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const dd = model.hy_days.filter((r) => r.cumul !== null);

  if (!dd.length) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-6 text-center text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[230px]' : 'h-[230px]'
        }`}
      >
        Importez votre fichier Excel (ou renseignez les factures N-1) pour calculer la courbe d’économie cumulée.
      </div>
    );
  }

  const W = 540;
  const H = 240;
  const m = { l: 48, r: 16, t: 20, b: 28 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const objEur = model.kpi.obj_eur;

  const vals = dd.map((r) => r.cumul!);
  const yMin = niceMin(Math.min(0, ...vals));
  const yMax = niceMax(Math.max(objEur, ...vals), 100);
  const xPos = (i: number) => m.l + (dd.length > 1 ? (i / (dd.length - 1)) * pw : pw / 2);
  const yPos = (v: number) => m.t + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;

  const lineD = dd
    .map((r, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(r.cumul!).toFixed(1)}`)
    .join(' ');
  const areaD = `${lineD} L${xPos(dd.length - 1).toFixed(1)},${yPos(0).toFixed(1)} L${xPos(0).toFixed(
    1
  )},${yPos(0).toFixed(1)} Z`;

  const step = Math.max(1, Math.floor(dd.length / 6));

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.good }} />
          Économie cumulée
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-b-2 border-dashed" style={{ borderColor: COLORS.warn }} />
          Objectif {frNum(objEur, 0)} €
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : 'w-full h-[230px]'}
        onMouseMove={(ev) => {
          const rect = ev.currentTarget.getBoundingClientRect();
          const relX = ((ev.clientX - rect.left) / rect.width) * W;
          const idx = Math.max(
            0,
            Math.min(dd.length - 1, Math.round(((relX - m.l) / pw) * (dd.length - 1)))
          );
          const r = dd[idx];
          if (!r) return;
          setTip({
            x: (xPos(idx) / W) * rect.width,
            y: 26,
            containerWidth: rect.width,
            title: fmtShortDateFr(r.date),
            lines: [
              { label: 'Économie cumulée', value: `${frNum(r.cumul, 1, true)} €`, color: COLORS.good },
              { label: 'Objectif annuel', value: `${frNum(objEur, 0)} €`, color: COLORS.warn },
            ],
          });
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMin + (yMax - yMin) * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, 0)} €
              </text>
            </g>
          );
        })}

        <motion.path
          d={areaD}
          fill={COLORS.good}
          fillOpacity={0.14}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        />
        <motion.path
          d={lineD}
          fill="none"
          stroke={COLORS.good}
          strokeWidth={2.4}
          initial={{ pathLength: 0, opacity: 0.4 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        />
        <line
          x1={m.l}
          x2={W - m.r}
          y1={yPos(objEur)}
          y2={yPos(objEur)}
          stroke={COLORS.warn}
          strokeWidth={1.6}
          strokeDasharray="5 4"
        />

        {dd.map((r, i) =>
          i % step === 0 || i === dd.length - 1 ? (
            <text
              key={r.date}
              x={xPos(i)}
              y={H - 8}
              textAnchor="middle"
              fontSize={10}
              fill={COLORS.axisText}
            >
              {fmtShortDateFr(r.date)}
            </text>
          ) : null
        )}
      </svg>
      <ChartTooltip tip={tip} width={540} />
    </div>
  );
}

export function MonthlySavingsChart({ model }: { model: PacModel }) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const em = model.months.filter((m) => m.eco !== null);
  const useSavings = em.length > 0;
  const rows = useSavings ? em : model.months;

  if (!rows.length) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[230px]' : 'h-[230px]'
        }`}
      >
        Aucun mois saisi sur l’année de chauffage.
      </div>
    );
  }

  const W = 540;
  const H = 240;
  const m = { l: 48, r: 16, t: 22, b: 36 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const vals = rows.map((r) => (useSavings ? r.eco! : r.reel));
  const yMin = niceMin(Math.min(0, ...vals));
  const yMax = niceMax(Math.max(0, ...vals), 20);
  const yPos = (v: number) => m.t + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;
  const groupW = pw / rows.length;
  const barW = Math.min(48, groupW * 0.62);

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
        {useSavings ? (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.good }} />
              Gain mensuel
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.bad }} />
              Surcoût
            </span>
          </>
        ) : (
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.pac }} />
            Dépense EDF mensuelle (réf. N-1 non importée)
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : 'w-full h-[230px]'}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMin + (yMax - yMin) * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, 0)} €
              </text>
            </g>
          );
        })}

        <line x1={m.l} x2={W - m.r} y1={yPos(0)} y2={yPos(0)} stroke={COLORS.faint} strokeWidth={1} />

        {rows.map((r, i) => {
          const v = useSavings ? r.eco! : r.reel;
          const cx = m.l + groupW * (i + 0.5);
          const y0 = yPos(0);
          const yv = yPos(v);
          const color = useSavings ? (v >= 0 ? COLORS.good : COLORS.bad) : COLORS.pac;

          return (
            <g
              key={r.label}
              className="cursor-pointer"
              onMouseMove={(ev) => {
                const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setTip({
                  x: (cx / W) * rect.width,
                  y: 26,
                  containerWidth: rect.width,
                  title: `${r.label} (${r.jours}/${r.jours_mois} j)`,
                  lines: [
                    { label: 'Dépense EDF', value: `${frNum(r.reel, 1)} €`, color: COLORS.pac },
                    ...(r.ref_n1 !== null
                      ? [{ label: 'Réf. N-1', value: `${frNum(r.ref_n1, 1)} €`, color: COLORS.ref }]
                      : []),
                    ...(r.eco !== null
                      ? [{ label: 'Économie', value: `${frNum(r.eco, 1, true)} €`, color }]
                      : []),
                  ],
                });
              }}
            >
              <motion.rect
                x={cx - barW / 2}
                y={Math.min(y0, yv)}
                width={barW}
                height={Math.max(2, Math.abs(yv - y0))}
                rx={3}
                fill={color}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                style={{ transformOrigin: `${cx}px ${y0}px` }}
                transition={{ duration: 0.32, delay: Math.min(i * 0.03, 0.2), ease: [0.16, 1, 0.3, 1] }}
              />
              <text
                x={cx}
                y={v >= 0 ? yv - 5 : yv + 12}
                textAnchor="middle"
                fontSize={10}
                fontWeight={600}
                fill={COLORS.navy}
                className="font-mono-num"
              >
                {useSavings ? `${frNum(v, 0, true)} €` : `${frNum(v, 0)} €`}
              </text>
              <text x={cx} y={H - 18} textAnchor="middle" fontSize={10} fill={COLORS.navy}>
                {r.label}
              </text>
              {r.partiel && (
                <text x={cx} y={H - 6} textAnchor="middle" fontSize={9} fill={COLORS.axisText}>
                  {r.jours}/{r.jours_mois} j
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <ChartTooltip tip={tip} width={540} />
    </div>
  );
}

export function HeatingYearChart({
  model,
  compact = false,
}: {
  model: PacModel;
  compact?: boolean;
}) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const yn = model.year_n1;
  if (!yn) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-6 text-center text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[230px]' : compact ? 'h-[175px]' : 'h-[230px]'
        }`}
      >
        Tableau mensuel « Ref N-1 » non renseigné. Importez votre fichier Excel ou saisissez vos factures N-1 dans Paramètres.
      </div>
    );
  }

  const order = [10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  const hy0Year = Number(model.kpi.hy0.slice(0, 4));
  const monthly = new Map<number, number>();
  for (const m of model.months) {
    if (!(m.y === hy0Year && m.m === 9)) {
      monthly.set(m.m, m.reel);
    }
  }

  const W = 540;
  const H = 240;
  const m = { l: 48, r: 14, t: 20, b: 28 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const totals = yn.labels.map((_, i) => (yn.gaz[i] || 0) + (yn.elec[i] || 0));
  const pacVals = order.map((mn) => monthly.get(mn) ?? null);
  const allVals = [
    ...totals,
    ...pacVals.filter((x): x is number => x !== null),
  ];
  const yMax = niceMax(Math.max(...allVals), 50);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;
  const groupW = pw / 12;
  const barW = Math.min(14, groupW * 0.34);

  const buildLine = (vals: (number | null)[]) => {
    let d = '';
    let started = false;
    vals.forEach((v, i) => {
      if (v === null) return;
      const cx = m.l + groupW * (i + 0.5);
      d += `${started ? 'L' : 'M'}${cx.toFixed(1)},${yPos(v).toFixed(1)} `;
      started = true;
    });
    return d;
  };

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.gaz }} />
          Gaz N-1
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.ref }} />
          Élec N-1
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.navy }} />
          Total N-1
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.pac }} />
          Élec PAC (réel)
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : compact ? 'w-full h-[175px]' : 'w-full h-[230px]'}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, 0)} €
              </text>
            </g>
          );
        })}

        {yn.labels.map((lab, i) => {
          const cx = m.l + groupW * (i + 0.5);
          const g = yn.gaz[i] || 0;
          const e = yn.elec[i] || 0;
          const p = pacVals[i];

          return (
            <g
              key={lab}
              className="cursor-pointer"
              onMouseMove={(ev) => {
                const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setTip({
                  x: (cx / W) * rect.width,
                  y: 26,
                  containerWidth: rect.width,
                  title: lab,
                  lines: [
                    { label: 'Gaz N-1', value: `${frNum(g, 0)} €`, color: COLORS.gaz },
                    { label: 'Élec N-1', value: `${frNum(e, 0)} €`, color: COLORS.ref },
                    { label: 'Total N-1', value: `${frNum(g + e, 0)} €`, color: COLORS.navy },
                    {
                      label: 'Élec PAC (réel)',
                      value: p !== null ? `${frNum(p, 0)} €` : '–',
                      color: COLORS.pac,
                    },
                  ],
                });
              }}
            >
              <motion.rect
                x={cx - barW - 1}
                y={yPos(g)}
                width={barW}
                height={Math.max(0, yPos(0) - yPos(g))}
                rx={2}
                fill={COLORS.gaz}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                style={{ transformOrigin: `${cx - barW * 0.5 - 1}px ${yPos(0)}px` }}
                transition={{ duration: 0.35, delay: Math.min(i * 0.02, 0.25), ease: [0.16, 1, 0.3, 1] }}
              />
              <motion.rect
                x={cx + 1}
                y={yPos(e)}
                width={barW}
                height={Math.max(0, yPos(0) - yPos(e))}
                rx={2}
                fill={COLORS.ref}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                style={{ transformOrigin: `${cx + 1 + barW * 0.5}px ${yPos(0)}px` }}
                transition={{ duration: 0.35, delay: Math.min(i * 0.02 + 0.03, 0.28), ease: [0.16, 1, 0.3, 1] }}
              />
              <text x={cx} y={H - 8} textAnchor="middle" fontSize={10} fill={COLORS.axisText}>
                {lab}
              </text>
            </g>
          );
        })}

        <motion.path
          d={buildLine(totals)}
          fill="none"
          stroke={COLORS.navy}
          strokeWidth={1.6}
          initial={{ pathLength: 0, opacity: 0.4 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        />
        <motion.path
          d={buildLine(pacVals)}
          fill="none"
          stroke={COLORS.pac}
          strokeWidth={2.5}
          initial={{ pathLength: 0, opacity: 0.4 }}
          animate={{ pathLength: 1, opacity: 1 }}
          transition={{ duration: 0.45, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
        />

        {pacVals.map((v, i) =>
          v !== null ? (
            <circle
              key={i}
              cx={m.l + groupW * (i + 0.5)}
              cy={yPos(v)}
              r={3.5}
              fill={COLORS.pac}
              stroke={COLORS.dotStroke}
              strokeWidth={1.2}
            />
          ) : null
        )}
      </svg>
      <ChartTooltip tip={tip} width={540} />
    </div>
  );
}

export function DailySpendChart({ model }: { model: PacModel }) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const dk = model.hy_days.filter((r) => r.depense !== null).slice(-60);

  if (!dk.length) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[230px]' : 'h-[230px]'
        }`}
      >
        Aucune dépense EDF saisie.
      </div>
    );
  }

  const W = 540;
  const H = 240;
  const m = { l: 42, r: 14, t: 20, b: 28 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const objPct = model.kpi.obj_pct;

  const allVals = dk.flatMap((r) => [r.depense!, r.ref_n1 ?? 0]);
  const yMax = niceMax(Math.max(...allVals), 10);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;
  const slotW = pw / dk.length;
  const barW = Math.max(2.5, slotW * 0.65);

  const hasN1 = dk.some((r) => r.ref_n1 !== null);
  const buildLine = (vals: (number | null)[]) => {
    let d = '';
    let started = false;
    vals.forEach((v, i) => {
      if (v === null) return;
      const cx = m.l + slotW * (i + 0.5);
      d += `${started ? 'L' : 'M'}${cx.toFixed(1)},${yPos(v).toFixed(1)} `;
      started = true;
    });
    return d;
  };

  const step = Math.max(1, Math.floor(dk.length / 7));

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.pac }} />
          EDF du jour
        </span>
        {hasN1 && (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.ref }} />
              N-1 (gaz + élec)
            </span>
            <span className="flex items-center gap-1.5">
              <span
                className="h-0.5 w-4 border-b-2 border-dashed"
                style={{ borderColor: COLORS.good }}
              />
              Objectif -{frNum(objPct * 100, 0)} %
            </span>
          </>
        )}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : 'w-full h-[230px]'}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, yMax < 10 ? 1 : 0)} €
              </text>
            </g>
          );
        })}

        {dk.map((r, i) => {
          const cx = m.l + slotW * (i + 0.5);
          return (
            <g
              key={r.date}
              className="cursor-pointer"
              onMouseMove={(ev) => {
                const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setTip({
                  x: (cx / W) * rect.width,
                  y: 26,
                  containerWidth: rect.width,
                  title: fmtShortDateFr(r.date),
                  lines: [
                    { label: 'EDF du jour', value: `${frNum(r.depense, 2)} €`, color: COLORS.pac },
                    ...(r.ref_n1 !== null
                      ? [
                          { label: 'N-1 (gaz+élec)', value: `${frNum(r.ref_n1, 2)} €`, color: COLORS.ref },
                          {
                            label: 'Objectif',
                            value: `${frNum(r.ref_n1 * (1 - objPct), 2)} €`,
                            color: COLORS.good,
                          },
                        ]
                      : []),
                  ],
                });
              }}
            >
              <motion.rect
                x={cx - barW / 2}
                y={yPos(r.depense!)}
                width={barW}
                height={Math.max(1, yPos(0) - yPos(r.depense!))}
                rx={1.5}
                fill={COLORS.pac}
                fillOpacity={0.85}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                style={{ transformOrigin: `${cx}px ${yPos(0)}px` }}
                transition={{ duration: 0.28, delay: Math.min(i * 0.004, 0.2), ease: [0.16, 1, 0.3, 1] }}
              />
              {(i % step === 0 || i === dk.length - 1) && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize={10} fill={COLORS.axisText}>
                  {fmtShortDateFr(r.date)}
                </text>
              )}
            </g>
          );
        })}

        {hasN1 && (
          <>
            <path d={buildLine(dk.map((r) => r.ref_n1))} fill="none" stroke={COLORS.ref} strokeWidth={1.8} />
            <path
              d={buildLine(dk.map((r) => (r.ref_n1 !== null ? r.ref_n1 * (1 - objPct) : null)))}
              fill="none"
              stroke={COLORS.good}
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          </>
        )}
      </svg>
      <ChartTooltip tip={tip} width={540} />
    </div>
  );
}

export function CopChart({ model }: { model: PacModel }) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const dc = model.days.filter((r) => r.cop !== null).slice(-60);

  if (!dc.length) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[230px]' : 'h-[230px]'
        }`}
      >
        Aucune mesure PAC conso/produite saisie.
      </div>
    );
  }

  const W = 540;
  const H = 240;
  const m = { l: 38, r: 14, t: 20, b: 28 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const { cop_rentab, cop_cible } = model.kpi;
  const allVals = [
    cop_rentab,
    cop_cible,
    ...dc.flatMap((r) => [r.cop!, r.entry.cop_aff ?? 0]),
  ];
  const yMax = niceMax(Math.max(...allVals), 6);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;
  const slotW = pw / dc.length;
  const barW = Math.max(2.5, slotW * 0.62);
  const step = Math.max(1, Math.floor(dc.length / 7));

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.ref }} />
          COP réel
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: COLORS.bad }} />
          COP affiché
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-b-2 border-dashed" style={{ borderColor: COLORS.warn }} />
          Rentabilité gaz ({frNum(cop_rentab, 2)})
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 border-b-2 border-dotted" style={{ borderColor: COLORS.good }} />
          Cible ({frNum(cop_cible, 2)})
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : 'w-full h-[230px]'}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, 1)}
              </text>
            </g>
          );
        })}

        {dc.map((r, i) => {
          const cx = m.l + slotW * (i + 0.5);
          const aff = r.entry.cop_aff;

          return (
            <g
              key={r.date}
              className="cursor-pointer"
              onMouseMove={(ev) => {
                const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setTip({
                  x: (cx / W) * rect.width,
                  y: 26,
                  containerWidth: rect.width,
                  title: fmtShortDateFr(r.date),
                  lines: [
                    { label: 'COP réel', value: frNum(r.cop, 2), color: COLORS.ref },
                    {
                      label: 'COP affiché',
                      value: aff !== null ? frNum(aff, 2) : '–',
                      color: COLORS.bad,
                    },
                    ...(r.entry.temp !== null
                      ? [{ label: 'Température', value: `${frNum(r.entry.temp, 1)} °C` }]
                      : []),
                  ],
                });
              }}
            >
              <motion.rect
                x={cx - barW / 2}
                y={yPos(r.cop!)}
                width={barW}
                height={Math.max(1, yPos(0) - yPos(r.cop!))}
                rx={1.5}
                fill={COLORS.ref}
                fillOpacity={0.85}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                style={{ transformOrigin: `${cx}px ${yPos(0)}px` }}
                transition={{ duration: 0.28, delay: Math.min(i * 0.004, 0.2), ease: [0.16, 1, 0.3, 1] }}
              />
              {aff !== null && (
                <circle cx={cx} cy={yPos(aff)} r={2.8} fill={COLORS.bad} stroke={COLORS.dotStroke} strokeWidth={0.8} />
              )}
              {(i % step === 0 || i === dc.length - 1) && (
                <text x={cx} y={H - 8} textAnchor="middle" fontSize={10} fill={COLORS.axisText}>
                  {fmtShortDateFr(r.date)}
                </text>
              )}
            </g>
          );
        })}

        <line
          x1={m.l}
          x2={W - m.r}
          y1={yPos(cop_rentab)}
          y2={yPos(cop_rentab)}
          stroke={COLORS.warn}
          strokeWidth={1.5}
          strokeDasharray="4 4"
        />
        <line
          x1={m.l}
          x2={W - m.r}
          y1={yPos(cop_cible)}
          y2={yPos(cop_cible)}
          stroke={COLORS.good}
          strokeWidth={1.5}
          strokeDasharray="2 3"
        />
      </svg>
      <ChartTooltip tip={tip} width={540} />
    </div>
  );
}

export function ConsumptionGauge({
  actual,
  target,
  secondaryTarget,
  secondaryLabel = 'N-1',
  unit,
  label,
  periodLabel,
  daysCount,
  totalPeriodDays,
  projectedOverride,
  projectionLabel,
  compact = false,
}: {
  actual: number;
  target: number;
  secondaryTarget?: number | null;
  secondaryLabel?: string;
  unit: string;
  label: string;
  periodLabel: string;
  daysCount: number;
  totalPeriodDays: number;
  projectedOverride?: number | null;
  projectionLabel?: string | null;
  compact?: boolean;
}) {
  const expanded = useChartExpanded();
  const warnClipId = useId();
  const safeTarget = target > 0 ? target : 1;
  const hasSecondary =
    secondaryTarget !== null &&
    secondaryTarget !== undefined &&
    Number.isFinite(secondaryTarget) &&
    secondaryTarget > 0 &&
    Math.abs(secondaryTarget - safeTarget) >= 1;

  const lowCap = hasSecondary ? Math.min(safeTarget, secondaryTarget!) : safeTarget;
  const highCap = hasSecondary ? Math.max(safeTarget, secondaryTarget!) : safeTarget;
  const scaleMax = highCap;

  const rawRatio = actual / safeTarget;
  const pct = rawRatio * 100;
  const clampedFrac = Math.max(0, Math.min(1, actual / scaleMax));

  const status: 'ok' | 'warn' | 'over' = hasSecondary
    ? actual > highCap
      ? 'over'
      : actual > lowCap
      ? 'warn'
      : 'ok'
    : rawRatio > 1
    ? 'over'
    : rawRatio >= 0.8
    ? 'warn'
    : 'ok';

  const strokeColor =
    status === 'over'
      ? COLORS.bad
      : status === 'warn'
      ? COLORS.warn
      : COLORS.good;

  const statusText = hasSecondary
    ? secondaryTarget! > safeTarget
      ? actual > secondaryTarget!
        ? `Plafond ${secondaryLabel} dépassé (${frNum((actual / secondaryTarget!) * 100, 0)} %)`
        : actual > safeTarget
        ? `Objectif ${frNum(safeTarget, 0)} ${unit} dépassé · sous ${secondaryLabel}`
        : `Dans l’objectif (${frNum(pct, 1)} %)`
      : actual > safeTarget
      ? `Objectif dépassé (${frNum(pct, 1)} %)`
      : actual > secondaryTarget!
      ? `${secondaryLabel} dépassé · sous objectif`
      : `Sous ${secondaryLabel} (${frNum((actual / secondaryTarget!) * 100, 1)} %)`
    : status === 'over'
    ? `Objectif dépassé (${frNum(pct, 1)} %)`
    : status === 'warn'
    ? `Proche du plafond (${frNum(pct, 1)} %)`
    : `Dans l’objectif (${frNum(pct, 1)} %)`;

  const statusClass =
    status === 'over'
      ? 'text-red-700'
      : status === 'warn'
      ? 'text-amber-700'
      : 'text-emerald-700';

  const r = 90;
  const cx = 150;
  const cy = 128;
  const circ = Math.PI * r;
  const dashOffset = circ * (1 - clampedFrac);

  const ptAt = (frac: number, radius: number) => {
    const rad = Math.PI * (1 - frac);
    return {
      x: cx + radius * Math.cos(rad),
      y: cy - radius * Math.sin(rad),
    };
  };

  const markerFrac = hasSecondary ? lowCap / scaleMax : 0.8;
  const markerIn = ptAt(markerFrac, r - 11);
  const markerOut = ptAt(markerFrac, r + 11);
  const markerLbl = ptAt(markerFrac, r + 20);
  const markerAnchor: 'start' | 'middle' | 'end' =
    markerFrac < 0.36 ? 'end' : markerFrac > 0.64 ? 'start' : 'middle';

  const clipR = 220;
  const clipStart = ptAt(markerFrac, clipR);
  const clipEndX = cx + clipR;

  const decimals = unit === '€' ? 2 : 1;
  const remaining = safeTarget - actual;
  const remainingSecondary = hasSecondary ? secondaryTarget! - actual : null;
  const dailyAvg = daysCount > 0 ? actual / daysCount : null;
  const projected =
    projectedOverride !== undefined
      ? projectedOverride
      : dailyAvg !== null && totalPeriodDays > 0
      ? dailyAvg * totalPeriodDays
      : null;

  const projColorClass =
    projected === null
      ? 'text-slate-900'
      : projected > highCap
      ? 'text-red-700'
      : hasSecondary && projected > lowCap
      ? 'text-amber-700'
      : 'text-slate-900';

  return (
    <div
      className={
        expanded
          ? 'flex flex-col items-center h-full justify-between'
          : 'flex flex-col items-center'
      }
    >
      <div className="text-center mb-1 shrink-0">
        <div className="text-xs font-medium text-slate-500">
          {label} · {periodLabel}
        </div>
        <div className={`mt-0.5 text-xs font-semibold ${statusClass}`}>
          {statusText}
        </div>
      </div>

      <svg
        viewBox="0 0 300 166"
        className={
          expanded
            ? 'w-full flex-1 min-h-0'
            : compact
            ? 'w-full max-w-[260px] h-[142px]'
            : 'w-full max-w-[320px] h-[178px]'
        }
      >
        {hasSecondary && markerFrac < 0.99 && (
          <defs>
            <clipPath id={warnClipId}>
              <path
                d={`M ${cx} ${cy} L ${clipStart.x} ${clipStart.y} A ${clipR} ${clipR} 0 0 1 ${clipEndX} ${cy} L ${clipEndX} ${cy + 30} L ${cx} ${cy + 30} Z`}
              />
            </clipPath>
          </defs>
        )}

        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={COLORS.track}
          strokeWidth={18}
          strokeLinecap="round"
        />

        {hasSecondary && markerFrac < 0.99 && (
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
            fill="none"
            stroke={COLORS.warn}
            strokeOpacity={0.22}
            strokeWidth={18}
            strokeLinecap="round"
            clipPath={`url(#${warnClipId})`}
          />
        )}

        <motion.path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={strokeColor}
          strokeWidth={18}
          strokeLinecap="round"
          strokeDasharray={circ}
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: dashOffset }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        />

        <line
          x1={markerIn.x}
          y1={markerIn.y}
          x2={markerOut.x}
          y2={markerOut.y}
          stroke={hasSecondary ? COLORS.navy : COLORS.faint}
          strokeWidth={hasSecondary ? 2.2 : 1.5}
          strokeDasharray={hasSecondary ? undefined : '2 2'}
        />

        {hasSecondary && (
          <text
            x={markerLbl.x}
            y={Math.min(markerLbl.y, cy - 12)}
            textAnchor={markerAnchor}
            fontSize={10.5}
            fontWeight={600}
            fill={COLORS.navy}
            className="font-mono-num"
          >
            {frNum(lowCap, 0)} {unit}
          </text>
        )}

        <motion.g
          initial={{ rotate: 0 }}
          animate={{ rotate: clampedFrac * 180 }}
          style={{ transformOrigin: `${cx}px ${cy}px` }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        >
          <circle
            cx={cx - r}
            cy={cy}
            r={5.5}
            fill={COLORS.dotStroke}
            stroke={strokeColor}
            strokeWidth={3}
          />
        </motion.g>

        <text
          x={cx}
          y={hasSecondary ? cy - 26 : cy - 22}
          textAnchor="middle"
          fontSize={24}
          fontWeight={700}
          fill={COLORS.navy}
          className="font-mono-num"
        >
          {frNum(actual, decimals)} {unit}
        </text>
        <text
          x={cx}
          y={hasSecondary ? cy - 4 : cy + 2}
          textAnchor="middle"
          fontSize={11.5}
          fill={COLORS.axisText}
          className="font-mono-num"
        >
          sur {frNum(safeTarget, 0)} {unit} ({frNum(pct, 0)} %)
        </text>
        {hasSecondary && (
          <text
            x={cx}
            y={cy + 12}
            textAnchor="middle"
            fontSize={10}
            fill={COLORS.faint}
            className="font-mono-num"
          >
            plafond {secondaryLabel} : {frNum(secondaryTarget!, 0)} {unit}
          </text>
        )}

        <text x={cx - r} y={cy + 22} textAnchor="middle" fontSize={10} fill={COLORS.faint} className="font-mono-num">
          0
        </text>
        {!hasSecondary && (
          <text x={cx} y={cy - r - 14} textAnchor="middle" fontSize={10} fill={COLORS.faint} className="font-mono-num">
            50 %
          </text>
        )}
        <text x={cx + r} y={cy + 22} textAnchor="middle" fontSize={10} fill={COLORS.faint} className="font-mono-num">
          {frNum(highCap, 0)} {unit}
        </text>
      </svg>

      <div className="w-full grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 text-center">
        <div>
          <div className="text-[11px] text-slate-500 whitespace-nowrap">
            {remaining >= 0
              ? hasSecondary
                ? `Marge (${frNum(safeTarget, 0)} ${unit})`
                : 'Marge restante'
              : 'Dépassement'}
          </div>
          <div
            className={`mt-0.5 text-sm font-semibold font-mono-num whitespace-nowrap ${
              remaining >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {remaining >= 0
              ? `${frNum(remaining, decimals)} ${unit}`
              : `+${frNum(Math.abs(remaining), decimals)} ${unit}`}
          </div>
          {remainingSecondary !== null && (
            <div className="mt-0.5 text-[10px] font-mono-num text-slate-500 whitespace-nowrap">
              {secondaryLabel} :{' '}
              {remainingSecondary >= 0
                ? `${frNum(remainingSecondary, decimals)} ${unit}`
                : `+${frNum(Math.abs(remainingSecondary), decimals)} ${unit}`}
            </div>
          )}
        </div>
        <div>
          <div className="text-[11px] text-slate-500 whitespace-nowrap">Moyenne / jour</div>
          <div className="mt-0.5 text-sm font-semibold font-mono-num text-slate-900 whitespace-nowrap">
            {dailyAvg !== null ? `${frNum(dailyAvg, unit === '€' ? 2 : 1)} ${unit}` : '–'}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500 whitespace-nowrap">
            {projectionLabel || 'Projection période'}
          </div>
          <div className={`mt-0.5 text-sm font-semibold font-mono-num whitespace-nowrap ${projColorClass}`}>
            {projected !== null ? `${frNum(projected, 0)} ${unit}` : '–'}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PacShareHalfGauge({
  title,
  subtitle,
  pacEur,
  totalEur,
  pacKwh,
  totalKwh,
  perDaySuffix = false,
  accentColor = COLORS.ref,
}: {
  title: string;
  subtitle: string;
  pacEur: number;
  totalEur: number;
  pacKwh: number | null;
  totalKwh: number | null;
  perDaySuffix?: boolean;
  accentColor?: string;
}) {
  const safeTotal = totalEur > 0 ? totalEur : 0;
  const pct = safeTotal > 0 ? Math.min(100, Math.max(0, (pacEur / safeTotal) * 100)) : 0;
  const frac = pct / 100;

  const r = 68;
  const cx = 110;
  const cy = 96;
  const circ = Math.PI * r;
  const dashOffset = circ * (1 - frac);

  const suffix = perDaySuffix ? '/j' : '';
  const horsPacKwh =
    pacKwh !== null && totalKwh !== null ? Math.max(0, totalKwh - pacKwh) : null;
  const energyPct =
    pacKwh !== null && totalKwh !== null && totalKwh > 0
      ? Math.min(100, Math.max(0, (pacKwh / totalKwh) * 100))
      : null;

  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50/80 px-3.5 py-3 flex flex-col items-center">
      <div className="text-center mb-0.5">
        <div className="text-xs font-semibold text-slate-800 whitespace-nowrap">
          {title}
        </div>
        <div className="text-[11px] font-mono-num text-slate-500 whitespace-nowrap">
          {subtitle}
        </div>
      </div>

      <svg viewBox="0 0 220 120" className="w-full max-w-[205px] h-[112px]">
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={COLORS.track}
          strokeWidth={14}
          strokeLinecap="round"
        />

        <motion.path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={accentColor}
          strokeWidth={14}
          strokeLinecap="round"
          strokeDasharray={circ}
          initial={{ strokeDashoffset: circ }}
          animate={{ strokeDashoffset: dashOffset }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        />

        <motion.g
          initial={{ rotate: 0 }}
          animate={{ rotate: frac * 180 }}
          style={{ transformOrigin: `${cx}px ${cy}px` }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        >
          <circle
            cx={cx - r}
            cy={cy}
            r={4.5}
            fill={COLORS.dotStroke}
            stroke={accentColor}
            strokeWidth={2.5}
          />
        </motion.g>

        <text
          x={cx}
          y={cy - 20}
          textAnchor="middle"
          fontSize={21}
          fontWeight={700}
          fill={COLORS.navy}
          className="font-mono-num"
        >
          {frNum(pct, 1)} %
        </text>
        <text
          x={cx}
          y={cy - 1}
          textAnchor="middle"
          fontSize={10.5}
          fill={COLORS.axisText}
          className="font-mono-num"
        >
          {frNum(pacEur, 2)} €{suffix} / {frNum(safeTotal, 2)} €{suffix}
        </text>

        <text
          x={cx - r}
          y={cy + 17}
          textAnchor="middle"
          fontSize={9.5}
          fill={COLORS.faint}
          className="font-mono-num"
        >
          0 %
        </text>
        <text
          x={cx + r}
          y={cy + 17}
          textAnchor="middle"
          fontSize={9.5}
          fill={COLORS.faint}
          className="font-mono-num"
        >
          100 %
        </text>
      </svg>

      <div className="w-full pt-2 border-t border-slate-200/70 text-center space-y-0.5 text-[11px] font-mono-num">
        {pacKwh !== null && totalKwh !== null ? (
          <>
            <div className="text-slate-700 whitespace-nowrap">
              PAC <strong className="text-slate-900">{frNum(pacKwh, 1)}</strong> · Hors PAC{' '}
              <strong className="text-slate-900">{frNum(horsPacKwh, 1)}</strong> kWh{suffix}
            </div>
            {energyPct !== null && (
              <div className="text-[10.5px] text-slate-500 whitespace-nowrap">
                {frNum(energyPct, 1)} % des {frNum(totalKwh, 1)} kWh{suffix}
              </div>
            )}
          </>
        ) : (
          <div className="text-slate-500">Part de la PAC dans la facture</div>
        )}
      </div>
    </div>
  );
}

export function ExtraComparisonChart({
  extra,
  compact = false,
  todayLabel = 'Aujourd’hui',
}: {
  extra: DayExtraAnalysis;
  compact?: boolean;
  todayLabel?: string;
}) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);

  if (!extra.ready || extra.depenseToday === null) {
    return null;
  }

  interface ExtraBar {
    key: string;
    label: string;
    sub: string;
    value: number;
    color: string;
    detail: string;
    isPrimaryRef?: boolean;
  }

  const tLabel = `${frNum(extra.tempToday, 1)} °C`;
  const bars: ExtraBar[] = [
    {
      key: 'today',
      label: todayLabel,
      sub: tLabel,
      value: extra.depenseToday,
      color: COLORS.pac,
      detail: `Abo ${frNum(extra.aboTtc, 2)} € + conso ${frNum(extra.varTodayEur, 2)} €`,
    },
  ];

  if (extra.histMatchedEur !== null) {
    bars.push({
      key: 'hist',
      label: `Jour à ~${frNum(extra.histMatchedAvgTemp ?? extra.tempToday, 1)}°`,
      sub:
        extra.histMatchedCount === 1
          ? `1 j ${extra.histMatchedSource || 'N-1'}`
          : `${extra.histMatchedCount} j ${extra.histMatchedSource || 'N-1'}`,
      value: extra.histMatchedEur,
      color: COLORS.gaz,
      detail: `${extra.histMatchedLabel || `Journée à ~${tLabel}`} · réf. T° égale`,
      isPrimaryRef: true,
    });
  }

  if (extra.n1AdjustedEur !== null) {
    bars.push({
      key: 'n1adj',
      label: 'N-1 corrigé T°',
      sub:
        extra.tempN1Ref !== null
          ? `${frNum(extra.tempN1Ref, 1)}→${frNum(extra.tempToday, 1)}°`
          : tLabel,
      value: extra.n1AdjustedEur,
      color: COLORS.ref,
      detail: extra.extrapSourceLabel || `Date calendaire N-1 corrigée à ${tLabel}`,
    });
  }

  const W = 400;
  const H = 210;
  const m = { l: 40, r: 10, t: 22, b: 36 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const yMax = niceMax(Math.max(...bars.map((b) => b.value)), 10);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;
  const groupW = pw / bars.length;
  const barW = Math.min(58, groupW * 0.56);

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => setTip(null)}
    >
      <div
        className={`${
          compact ? 'mb-1.5 gap-x-2.5 text-[11px]' : 'mb-2 gap-x-4 text-xs'
        } flex flex-wrap items-center gap-y-1 text-slate-600 shrink-0`}
      >
        {bars.map((b) => (
          <span
            key={b.key}
            className={`flex items-center gap-1.5 ${
              b.isPrimaryRef ? 'font-semibold text-slate-800' : ''
            }`}
          >
            <span className="h-2.5 w-2.5 rounded-xs shrink-0" style={{ backgroundColor: b.color }} />
            {b.label}
          </span>
        ))}
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={
          expanded
            ? 'w-full flex-1 min-h-0 overflow-visible'
            : compact
            ? 'w-full h-[185px] overflow-visible'
            : 'w-full h-[220px] overflow-visible'
        }
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} strokeWidth={1} />
              <text
                x={m.l - 5}
                y={y + 3.5}
                textAnchor="end"
                fontSize={10.5}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, yMax < 10 ? 1 : 0)} €
              </text>
            </g>
          );
        })}

        {bars.map((b, i) => {
          const cx = m.l + groupW * (i + 0.5);
          const barH = Math.max(0, yPos(0) - yPos(b.value));
          const diff = extra.depenseToday! - b.value;
          const pct = b.value > 0 ? (diff / b.value) * 100 : null;

          return (
            <g
              key={b.key}
              className="cursor-pointer"
              onMouseMove={(ev) => {
                const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                if (!rect) return;
                setTip({
                  x: ((cx - m.l) / pw) * rect.width,
                  y: 26,
                  containerWidth: rect.width,
                  title: `${b.label} (${b.sub})`,
                  lines: [
                    { label: 'Montant TTC', value: `${frNum(b.value, 2)} €`, color: b.color },
                    ...(b.key !== 'today' && pct !== null
                      ? [
                          {
                            label: todayLabel === 'Aujourd’hui' ? 'Écart aujourd’hui' : 'Écart vs réf.',
                            value: `${frNum(diff, 2, true)} € (${frNum(pct, 0, true)} %)`,
                            color: diff <= 0 ? COLORS.good : COLORS.bad,
                          },
                        ]
                      : []),
                    { label: 'Base', value: b.detail },
                  ],
                });
              }}
            >
              <motion.rect
                x={cx - barW / 2}
                y={yPos(b.value)}
                width={barW}
                height={barH}
                rx={5}
                fill={b.color}
                initial={{ opacity: 0, scaleY: 0 }}
                animate={{ opacity: 1, scaleY: 1 }}
                style={{ transformOrigin: `${cx}px ${yPos(0)}px` }}
                transition={{ duration: 0.32, delay: i * 0.04, ease: [0.16, 1, 0.3, 1] }}
              />
              <text
                x={cx}
                y={yPos(b.value) - 6}
                textAnchor="middle"
                fontSize={12.5}
                fontWeight={700}
                fill={b.key === 'today' ? COLORS.pac : COLORS.navy}
                className="font-mono-num"
              >
                {frNum(b.value, 2)} €
              </text>
              <text
                x={cx}
                y={H - 18}
                textAnchor="middle"
                fontSize={11.5}
                fontWeight={600}
                fill={COLORS.navy}
              >
                {b.label}
              </text>
              <text
                x={cx}
                y={H - 4}
                textAnchor="middle"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {b.sub}
              </text>
            </g>
          );
        })}
      </svg>
      <ChartTooltip tip={tip} width={400} />
    </div>
  );
}

export function SeasonEquivGazChart({
  analysis,
  defaultMode = 'daily',
  compact = false,
}: {
  analysis: SeasonEquivGazAnalysis;
  defaultMode?: 'daily' | 'cumul';
  compact?: boolean;
}) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [mode, setMode] = useState<'daily' | 'cumul'>(defaultMode);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!analysis.ready || analysis.points.length === 0) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-6 text-center text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[240px]' : compact ? 'h-[175px]' : 'h-[240px]'
        }`}
      >
        {analysis.reason || 'Données insuffisantes pour le comparatif équivalent gaz.'}
      </div>
    );
  }

  const pts = analysis.points;
  const W = 580;
  const H = 250;
  const m = { l: 48, r: 16, t: 22, b: 30 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const isDaily = mode === 'daily';
  const allVals = isDaily
    ? pts.flatMap((p) => [p.reelEur, p.gazEquivEur])
    : pts.flatMap((p) => [p.cumulReelEur, p.cumulGazEquivEur]);
  const yMax = niceMax(Math.max(...allVals), isDaily ? 10 : 100);
  const yPos = (v: number) => m.t + ph - (v / yMax) * ph;

  const slotW = pw / pts.length;
  const barW = Math.max(2, Math.min(12, slotW * 0.62));
  const xPos = (i: number) =>
    isDaily
      ? m.l + slotW * (i + 0.5)
      : m.l + (pts.length > 1 ? (i / (pts.length - 1)) * pw : pw / 2);

  const buildPath = (vals: number[]) =>
    vals
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${xPos(i).toFixed(1)},${yPos(v).toFixed(1)}`)
      .join(' ');

  const gazLineD = buildPath(
    pts.map((p) => (isDaily ? p.gazEquivEur : p.cumulGazEquivEur))
  );
  const reelLineD = !isDaily
    ? buildPath(pts.map((p) => p.cumulReelEur))
    : '';

  const ribbonD = !isDaily
    ? `${gazLineD} ${[...pts]
        .reverse()
        .map((p, ri) => {
          const idx = pts.length - 1 - ri;
          return `L${xPos(idx).toFixed(1)},${yPos(p.cumulReelEur).toFixed(1)}`;
        })
        .join(' ')} Z`
    : '';

  const step = Math.max(1, Math.floor(pts.length / 7));

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => {
        setTip(null);
        setHoverIdx(null);
      }}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <span className="flex items-center gap-1.5">
            {isDaily ? (
              <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.pac }} />
            ) : (
              <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.pac }} />
            )}
            Réel PAC (EDF)
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.gaz }} />
            Équivalent gaz à même T°
          </span>
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => setMode('daily')}
            className={`rounded-md px-2.5 py-1 transition ${
              isDaily
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Jour par jour
          </button>
          <button
            type="button"
            onClick={() => setMode('cumul')}
            className={`rounded-md px-2.5 py-1 transition ${
              !isDaily
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Cumul depuis 15/09
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : compact ? 'w-full h-[175px]' : 'w-full h-[245px]'}
        onMouseMove={(ev) => {
          const rect = ev.currentTarget.getBoundingClientRect();
          const relX = ((ev.clientX - rect.left) / rect.width) * W;
          const idx = isDaily
            ? Math.max(0, Math.min(pts.length - 1, Math.floor((relX - m.l) / slotW)))
            : Math.max(
                0,
                Math.min(pts.length - 1, Math.round(((relX - m.l) / pw) * (pts.length - 1)))
              );
          const p = pts[idx];
          if (!p) return;
          setHoverIdx(idx);

          const dailyPct = p.gazEquivEur > 0 ? (p.diffEur / p.gazEquivEur) * 100 : null;
          const cumulDiff = p.cumulReelEur - p.cumulGazEquivEur;
          const cumulPct =
            p.cumulGazEquivEur > 0 ? (cumulDiff / p.cumulGazEquivEur) * 100 : null;

          setTip({
            x: (xPos(idx) / W) * rect.width,
            y: 26,
            containerWidth: rect.width,
            title: `${fmtShortDateFr(p.date)} · ${frNum(p.temp, 1)} °C`,
            lines: isDaily
              ? [
                  { label: 'Réel PAC (EDF)', value: `${frNum(p.reelEur, 2)} €`, color: COLORS.pac },
                  {
                    label: `Équiv. gaz (${frNum(p.temp, 1)} °C)`,
                    value: `${frNum(p.gazEquivEur, 2)} €`,
                    color: COLORS.gaz,
                  },
                  {
                    label: 'Écart du jour',
                    value: `${frNum(p.diffEur, 2, true)} €${
                      dailyPct !== null ? ` (${frNum(dailyPct, 0, true)} %)` : ''
                    }`,
                    color: p.diffEur <= 0 ? COLORS.good : COLORS.bad,
                  },
                  ...(p.gazEquivKwh !== null
                    ? [{ label: 'Équiv. gaz estimé', value: `~${frNum(p.gazEquivKwh, 0)} kWh` }]
                    : []),
                ]
              : [
                  {
                    label: 'Cumul équiv. gaz',
                    value: `${frNum(p.cumulGazEquivEur, 1)} €`,
                    color: COLORS.gaz,
                  },
                  {
                    label: 'Cumul réel PAC',
                    value: `${frNum(p.cumulReelEur, 1)} €`,
                    color: COLORS.pac,
                  },
                  {
                    label: 'Économie à météo égale',
                    value: `${frNum(p.cumulEcoEur, 1, true)} €${
                      cumulPct !== null ? ` (${frNum(cumulPct, 0, true)} %)` : ''
                    }`,
                    color: p.cumulEcoEur >= 0 ? COLORS.good : COLORS.bad,
                  },
                ],
          });
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMax * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, yMax < 10 ? 1 : 0)} €
              </text>
            </g>
          );
        })}

        {isDaily ? (
          <>
            {pts.map((p, i) => {
              const cx = xPos(i);
              const isHover = hoverIdx === i;
              return (
                <g key={p.date}>
                  <motion.rect
                    x={cx - barW / 2}
                    y={yPos(p.reelEur)}
                    width={barW}
                    height={Math.max(1, yPos(0) - yPos(p.reelEur))}
                    rx={1.5}
                    fill={COLORS.pac}
                    fillOpacity={isHover ? 1 : 0.82}
                    initial={{ opacity: 0, scaleY: 0 }}
                    animate={{ opacity: 1, scaleY: 1 }}
                    style={{ transformOrigin: `${cx}px ${yPos(0)}px` }}
                    transition={{
                      duration: 0.28,
                      delay: Math.min(i * 0.003, 0.18),
                      ease: [0.16, 1, 0.3, 1],
                    }}
                  />
                  {((i % step === 0 && pts.length - 1 - i >= Math.max(4, Math.ceil(step * 0.55))) ||
                    i === pts.length - 1) && (
                    <text x={cx} y={H - 8} textAnchor="middle" fontSize={10} fill={COLORS.axisText}>
                      {fmtShortDateFr(p.date)}
                    </text>
                  )}
                </g>
              );
            })}
            <motion.path
              d={gazLineD}
              fill="none"
              stroke={COLORS.gaz}
              strokeWidth={2}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
            />
          </>
        ) : (
          <>
            {ribbonD && (
              <motion.path
                d={ribbonD}
                fill={analysis.totalEcoEur >= 0 ? COLORS.good : COLORS.bad}
                fillOpacity={0.12}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ duration: 0.35 }}
              />
            )}
            <motion.path
              d={gazLineD}
              fill="none"
              stroke={COLORS.gaz}
              strokeWidth={2.2}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
            />
            <motion.path
              d={reelLineD}
              fill="none"
              stroke={COLORS.pac}
              strokeWidth={2.5}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.45, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
            />
            {pts.map((p, i) =>
              (i % step === 0 && pts.length - 1 - i >= Math.max(4, Math.ceil(step * 0.55))) ||
              i === pts.length - 1 ? (
                <text
                  key={p.date}
                  x={xPos(i)}
                  y={H - 8}
                  textAnchor="middle"
                  fontSize={10}
                  fill={COLORS.axisText}
                >
                  {fmtShortDateFr(p.date)}
                </text>
              ) : null
            )}
          </>
        )}

        {hoverIdx !== null && pts[hoverIdx] && (
          <g className="pointer-events-none">
            <line
              x1={xPos(hoverIdx)}
              x2={xPos(hoverIdx)}
              y1={m.t}
              y2={H - m.b}
              stroke={COLORS.faint}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <circle
              cx={xPos(hoverIdx)}
              cy={yPos(
                isDaily ? pts[hoverIdx].gazEquivEur : pts[hoverIdx].cumulGazEquivEur
              )}
              r={3.5}
              fill={COLORS.gaz}
              stroke={COLORS.dotStroke}
              strokeWidth={1.2}
            />
            {!isDaily && (
              <circle
                cx={xPos(hoverIdx)}
                cy={yPos(pts[hoverIdx].cumulReelEur)}
                r={3.5}
                fill={COLORS.pac}
                stroke={COLORS.dotStroke}
                strokeWidth={1.2}
              />
            )}
          </g>
        )}
      </svg>
      <ChartTooltip tip={tip} width={W} />
    </div>
  );
}

export function TempProfileChart({ analysis }: { analysis: TempProfileAnalysis }) {
  const expanded = useChartExpanded();
  const [tip, setTip] = useState<TooltipState | null>(null);
  const [mode, setMode] = useState<'costs' | 'gain'>('costs');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!analysis.ready || analysis.points.length === 0) {
    return (
      <div
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-6 text-center text-sm text-slate-500 ${
          expanded ? 'h-full min-h-[245px]' : 'h-[245px]'
        }`}
      >
        {analysis.reason || 'Données insuffisantes pour tracer le profil par température.'}
      </div>
    );
  }

  const pts = analysis.points;
  const W = 580;
  const H = 255;
  const m = { l: 48, r: 16, t: 24, b: 30 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const isCosts = mode === 'costs';
  const xMin = pts[0].temp;
  const xMax = pts[pts.length - 1].temp;
  const xPosTemp = (t: number) => m.l + ((t - xMin) / (xMax - xMin || 1)) * pw;

  const allVals = isCosts
    ? [
        ...pts.flatMap((p) => [p.pacEur, p.gazEur]),
        ...analysis.obsDots.filter((d) => d.temp >= xMin && d.temp <= xMax).map((d) => d.eur),
      ]
    : pts.map((p) => p.ecoEur);

  const yMin = isCosts ? 0 : niceMin(Math.min(0, ...allVals));
  const yMax = niceMax(Math.max(isCosts ? 10 : 2, ...allVals), isCosts ? 15 : 6);
  const yPos = (v: number) => m.t + ph - ((v - yMin) / (yMax - yMin || 1)) * ph;

  const buildPath = (vals: number[]) =>
    vals
      .map((v, i) => `${i === 0 ? 'M' : 'L'}${xPosTemp(pts[i].temp).toFixed(1)},${yPos(v).toFixed(1)}`)
      .join(' ');

  const gazD = isCosts ? buildPath(pts.map((p) => p.gazEur)) : '';
  const pacD = isCosts ? buildPath(pts.map((p) => p.pacEur)) : '';

  const minObs = analysis.minObservedTemp;
  const extrapEndX =
    minObs !== null && minObs > xMin ? Math.min(W - m.r, xPosTemp(minObs)) : null;

  const slotW = pw / pts.length;
  const barW = Math.max(4, slotW * 0.66);
  const ticks = [-15, -10, -5, 0, 5, 10, 15, 20];

  return (
    <div
      className={expanded ? 'relative select-none h-full flex flex-col' : 'relative select-none'}
      onMouseLeave={() => {
        setTip(null);
        setHoverIdx(null);
      }}
    >
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          {isCosts ? (
            <>
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.pac }} />
                PAC estimée (€/j)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-4" style={{ backgroundColor: COLORS.gaz }} />
                Réf. N-1 gaz + élec (€/j)
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full opacity-75"
                  style={{ backgroundColor: COLORS.pac }}
                />
                Jours réels ({analysis.pacSampleCount})
              </span>
            </>
          ) : (
            <>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.good }} />
                Économie PAC (€/j)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs" style={{ backgroundColor: COLORS.bad }} />
                Gaz plus avantageux
              </span>
            </>
          )}
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => setMode('costs')}
            className={`rounded-md px-2.5 py-1 transition ${
              isCosts
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Coût PAC vs Gaz
          </button>
          <button
            type="button"
            onClick={() => setMode('gain')}
            className={`rounded-md px-2.5 py-1 transition ${
              !isCosts
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Gain / Perte (€/j)
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className={expanded ? 'w-full flex-1 min-h-0' : 'w-full h-[250px]'}
        onMouseMove={(ev) => {
          const rect = ev.currentTarget.getBoundingClientRect();
          const relX = ((ev.clientX - rect.left) / rect.width) * W;
          const idx = Math.max(
            0,
            Math.min(pts.length - 1, Math.round(((relX - m.l) / pw) * (pts.length - 1)))
          );
          const p = pts[idx];
          if (!p) return;
          setHoverIdx(idx);

          const isExtrap = minObs !== null && p.temp < minObs;
          const pct = p.gazEur > 0 ? (p.ecoEur / p.gazEur) * 100 : null;

          setTip({
            x: (xPosTemp(p.temp) / W) * rect.width,
            y: 26,
            containerWidth: rect.width,
            title: `${p.temp} °C${isExtrap ? ' (extrapolé)' : ''}`,
            lines: [
              {
                label: 'PAC estimée',
                value: `${frNum(p.pacEur, 2)} €/j${
                  p.copEst !== null ? ` · COP ${frNum(p.copEst, 2)}` : ''
                }`,
                color: COLORS.pac,
              },
              { label: 'Réf. N-1 (gaz+élec)', value: `${frNum(p.gazEur, 2)} €/j`, color: COLORS.gaz },
              {
                label: p.ecoEur >= 0 ? 'Gain PAC' : 'Surcoût PAC',
                value: `${frNum(p.ecoEur, 2, true)} €/j${
                  pct !== null ? ` (${frNum(-pct, 0, true)} %)` : ''
                }`,
                color: p.ecoEur >= 0 ? COLORS.good : COLORS.bad,
              },
              ...(p.obsCount > 0 && p.obsAvgEur !== null
                ? [
                    {
                      label: `Observé (${p.obsCount} j)`,
                      value: `${frNum(p.obsAvgEur, 2)} €/j`,
                    },
                  ]
                : []),
            ],
          });
        }}
      >
        {extrapEndX !== null && extrapEndX > m.l + 6 && (
          <g>
            <rect
              x={m.l}
              y={m.t}
              width={extrapEndX - m.l}
              height={ph}
              fill={COLORS.faint}
              fillOpacity={0.08}
            />
            <line
              x1={extrapEndX}
              x2={extrapEndX}
              y1={m.t}
              y2={H - m.b}
              stroke={COLORS.faint}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            <text
              x={m.l + 6}
              y={m.t + 12}
              fontSize={9.5}
              fill={COLORS.axisText}
            >
              Extrapolation grand froid (&lt; {frNum(minObs, 1)} °C)
            </text>
          </g>
        )}

        {[0, 0.25, 0.5, 0.75, 1].map((t, idx) => {
          const val = yMin + (yMax - yMin) * t;
          const y = yPos(val);
          return (
            <g key={idx}>
              <line x1={m.l} x2={W - m.r} y1={y} y2={y} stroke={COLORS.grid} />
              <text
                x={m.l - 6}
                y={y + 3}
                textAnchor="end"
                fontSize={10}
                fill={COLORS.axisText}
                className="font-mono-num"
              >
                {frNum(val, yMax - yMin < 10 ? 1 : 0)} €
              </text>
            </g>
          );
        })}

        {!isCosts && (
          <line x1={m.l} x2={W - m.r} y1={yPos(0)} y2={yPos(0)} stroke={COLORS.faint} strokeWidth={1.2} />
        )}

        {analysis.breakEvenTemp !== null &&
          analysis.breakEvenTemp >= xMin &&
          analysis.breakEvenTemp <= xMax && (
            <g>
              <line
                x1={xPosTemp(analysis.breakEvenTemp)}
                x2={xPosTemp(analysis.breakEvenTemp)}
                y1={m.t}
                y2={H - m.b}
                stroke={COLORS.warn}
                strokeWidth={1.2}
                strokeDasharray="4 3"
              />
              <text
                x={xPosTemp(analysis.breakEvenTemp) + 4}
                y={H - m.b - 6}
                fontSize={9.5}
                fontWeight={600}
                fill={COLORS.warn}
                className="font-mono-num"
              >
                Bascule ~{frNum(analysis.breakEvenTemp, 1)} °C
              </text>
            </g>
          )}

        {isCosts ? (
          <>
            {analysis.obsDots
              .filter((d) => d.temp >= xMin && d.temp <= xMax)
              .map((d) => (
                <circle
                  key={d.date}
                  cx={xPosTemp(d.temp)}
                  cy={yPos(d.eur)}
                  r={2.5}
                  fill={COLORS.pac}
                  fillOpacity={0.42}
                />
              ))}
            <motion.path
              d={gazD}
              fill="none"
              stroke={COLORS.gaz}
              strokeWidth={2.2}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            />
            <motion.path
              d={pacD}
              fill="none"
              stroke={COLORS.pac}
              strokeWidth={2.6}
              initial={{ pathLength: 0, opacity: 0.4 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.45, delay: 0.05, ease: [0.16, 1, 0.3, 1] }}
            />
          </>
        ) : (
          <>
            {pts.map((p, i) => {
              const cx = xPosTemp(p.temp);
              const y0 = yPos(0);
              const yv = yPos(p.ecoEur);
              const color = p.ecoEur >= 0 ? COLORS.good : COLORS.bad;
              return (
                <motion.rect
                  key={p.temp}
                  x={cx - barW / 2}
                  y={Math.min(y0, yv)}
                  width={barW}
                  height={Math.max(1.5, Math.abs(yv - y0))}
                  rx={1.5}
                  fill={color}
                  fillOpacity={hoverIdx === i ? 1 : 0.82}
                  initial={{ opacity: 0, scaleY: 0 }}
                  animate={{ opacity: 1, scaleY: 1 }}
                  style={{ transformOrigin: `${cx}px ${y0}px` }}
                  transition={{
                    duration: 0.28,
                    delay: Math.min(i * 0.006, 0.18),
                    ease: [0.16, 1, 0.3, 1],
                  }}
                />
              );
            })}
          </>
        )}

        {ticks.map((t) => (
          <text
            key={t}
            x={xPosTemp(t)}
            y={H - 8}
            textAnchor="middle"
            fontSize={10}
            fill={COLORS.axisText}
            className="font-mono-num"
          >
            {t > 0 ? `+${t}°` : `${t}°`}
          </text>
        ))}

        {hoverIdx !== null && pts[hoverIdx] && (
          <g className="pointer-events-none">
            <line
              x1={xPosTemp(pts[hoverIdx].temp)}
              x2={xPosTemp(pts[hoverIdx].temp)}
              y1={m.t}
              y2={H - m.b}
              stroke={COLORS.faint}
              strokeWidth={1}
              strokeDasharray="3 3"
            />
            {isCosts && (
              <>
                <circle
                  cx={xPosTemp(pts[hoverIdx].temp)}
                  cy={yPos(pts[hoverIdx].gazEur)}
                  r={3.5}
                  fill={COLORS.gaz}
                  stroke={COLORS.dotStroke}
                  strokeWidth={1.2}
                />
                <circle
                  cx={xPosTemp(pts[hoverIdx].temp)}
                  cy={yPos(pts[hoverIdx].pacEur)}
                  r={3.5}
                  fill={COLORS.pac}
                  stroke={COLORS.dotStroke}
                  strokeWidth={1.2}
                />
              </>
            )}
          </g>
        )}
      </svg>
      <ChartTooltip tip={tip} width={W} />
    </div>
  );
}

export interface PacPowerMarker {
  key: 'today' | 'week' | 'month' | 'season';
  label: string;
  shortLabel: string;
  detail: string;
  avgKw: number | null;
  pct: number | null;
  maxKw?: number | null;
  maxPct?: number | null;
  maxLabel?: string;
  totalKwh: number | null;
  hours: number;
  color: string;
}

export function PacPowerTachometer({
  instantKw,
  instantPct,
  maxPowerKw = 14,
  primaryThresholdKw,
  primaryThresholdLabel = 'Comp.',
  warnThresholdKw,
  showKwEndpoints = false,
  markers,
  hoveredKey: controlledHoveredKey,
  onHoverKeyChange,
}: {
  instantKw: number;
  instantPct: number;
  maxPowerKw?: number;
  primaryThresholdKw?: number;
  primaryThresholdLabel?: string;
  warnThresholdKw?: number;
  showKwEndpoints?: boolean;
  markers: PacPowerMarker[];
  modelLabel?: string;
  hoveredKey?: string | null;
  onHoverKeyChange?: (key: string | null) => void;
}) {
  const expanded = useChartExpanded();
  const [internalHoveredKey, setInternalHoveredKey] = useState<string | null>(null);
  const hoveredKey = controlledHoveredKey !== undefined ? controlledHoveredKey : internalHoveredKey;
  const setHoveredKey = (k: string | null) => {
    setInternalHoveredKey(k);
    onHoverKeyChange?.(k);
  };

  const rOuter = 116;
  const rTrack = 96;
  const rTicksOuter = 106;
  const rTicksInner = 86;
  const cx = 160;
  const cy = 145;
  const startDeg = 140;
  const sweepDeg = 260;

  const pctToDeg = (pct: number) =>
    startDeg + (Math.max(0, Math.min(100, pct)) / 100) * sweepDeg;

  const polar = (deg: number, r: number) => {
    const rad = (deg * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  };

  const arcPath = (p0: number, p1: number, r: number) => {
    const a0 = pctToDeg(p0);
    const a1 = pctToDeg(p1);
    const s = polar(a0, r);
    const e = polar(a1, r);
    const largeArc = Math.abs(a1 - a0) > 180 ? 1 : 0;
    return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
  };

  const hasDoubleMax =
    typeof primaryThresholdKw === 'number' &&
    primaryThresholdKw > 0 &&
    primaryThresholdKw < maxPowerKw;

  const redStartPct = hasDoubleMax ? (primaryThresholdKw / maxPowerKw) * 100 : 80;
  const amberStartPct =
    typeof warnThresholdKw === 'number' && warnThresholdKw > 0 && warnThresholdKw < maxPowerKw
      ? (warnThresholdKw / maxPowerKw) * 100
      : hasDoubleMax
      ? Math.max(0, redStartPct - 15.4)
      : 50;

  const clampedInstant = Math.max(0, Math.min(100, instantPct));
  const needleDeg = pctToDeg(clampedInstant);
  const needleTip = polar(needleDeg, rTrack - 8);
  const needleBack = polar(needleDeg + 180, 17);
  const needleLeft = polar(needleDeg - 90, 5.5);
  const needleRight = polar(needleDeg + 90, 5.5);

  const zoneColor =
    instantPct >= redStartPct
      ? '#EF4444'
      : instantPct >= amberStartPct
      ? '#F59E0B'
      : '#10B981';

  const majorTicks = [0, 25, 50, 75, 100];
  const minorTicks: number[] = [];
  for (let p = 0; p <= 100; p += 5) {
    if (!majorTicks.includes(p)) minorTicks.push(p);
  }

  // Pool solid average pins AND dashed peak-hold (max) pins into one collision-avoidance solver
  type DialPin = {
    id: string;
    key: PacPowerMarker['key'];
    kind: 'avg' | 'max';
    clamped: number;
    color: string;
    level: number;
    radius: number;
  };

  const rawPins: Array<Omit<DialPin, 'level' | 'radius'>> = [];
  for (const m of markers) {
    if (m.pct !== null && Number.isFinite(m.pct)) {
      rawPins.push({
        id: `${m.key}-avg`,
        key: m.key,
        kind: 'avg',
        clamped: Math.max(0, Math.min(100, m.pct)),
        color: m.color,
      });
    }
    if (typeof m.maxPct === 'number' && Number.isFinite(m.maxPct) && m.maxPct > 0) {
      rawPins.push({
        id: `${m.key}-max`,
        key: m.key,
        kind: 'max',
        clamped: Math.max(0, Math.min(100, m.maxPct)),
        color: m.color,
      });
    }
  }
  rawPins.sort((a, b) => a.clamped - b.clamped || (a.kind === 'avg' ? -1 : 1));

  const assignedPins: DialPin[] = [];
  for (const p of rawPins) {
    const usedLevels = new Set<number>();
    for (const prev of assignedPins) {
      if (Math.abs(p.clamped - prev.clamped) < 6.8) {
        usedLevels.add(prev.level);
      }
    }
    let level = 0;
    while (usedLevels.has(level)) level++;
    assignedPins.push({ ...p, level, radius: rOuter + level * 14 });
  }

  const end0 = polar(pctToDeg(0), rTrack);
  const end100 = polar(pctToDeg(100), rTrack);

  // Double-max threshold geometry (e.g. 7 kW compressor max on 13 kW scale)
  const thDeg = hasDoubleMax ? pctToDeg(redStartPct) : 0;
  const thInner = hasDoubleMax ? polar(thDeg, rTicksInner - 4) : null;
  const thOuter = hasDoubleMax ? polar(thDeg, rOuter + 6) : null;
  const thLabel = hasDoubleMax ? polar(thDeg, rOuter + 18) : null;

  // Tightly fit the SVG viewBox to the outer arc, bottom labels, threshold badge, and all pins
  let vbMinX = cx - rOuter - 8;
  let vbMaxX = cx + rOuter + 8;
  let vbMinY = cy - rOuter - 8;
  let vbMaxY = Math.max(end0.y + 27, cy + 80);
  if (thLabel) {
    vbMinY = Math.min(vbMinY, thLabel.y - 10);
    vbMaxX = Math.max(vbMaxX, thLabel.x + 26);
    vbMinX = Math.min(vbMinX, thLabel.x - 26);
  }
  for (const p of assignedPins) {
    const pin = polar(pctToDeg(p.clamped), p.radius);
    vbMinX = Math.min(vbMinX, pin.x - 11);
    vbMaxX = Math.max(vbMaxX, pin.x + 11);
    vbMinY = Math.min(vbMinY, pin.y - 11);
    vbMaxY = Math.max(vbMaxY, pin.y + 11);
  }
  const vbW = vbMaxX - vbMinX;
  const vbH = vbMaxY - vbMinY;

  const primaryPct = hasDoubleMax ? (instantKw / primaryThresholdKw) * 100 : null;

  return (
    <div
      className="relative w-full flex flex-col items-center"
      onMouseLeave={() => setHoveredKey(null)}
    >
      <svg
        viewBox={`${vbMinX.toFixed(1)} ${vbMinY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`}
        className={`w-full h-auto overflow-visible ${expanded ? 'max-w-[480px]' : 'max-w-[380px]'}`}
        role="img"
        aria-label={`Compte-tours de charge PAC : ${frNum(instantPct, 1)} % de ${maxPowerKw} kW`}
      >
        {/* Outer color-coded zone band */}
        <path
          d={arcPath(0, amberStartPct, rOuter)}
          fill="none"
          stroke="#10B981"
          strokeOpacity={0.35}
          strokeWidth={4}
        />
        <path
          d={arcPath(amberStartPct, redStartPct, rOuter)}
          fill="none"
          stroke="#F59E0B"
          strokeOpacity={0.38}
          strokeWidth={4}
        />
        <path
          d={arcPath(redStartPct, 100, rOuter)}
          fill="none"
          stroke="#EF4444"
          strokeOpacity={0.48}
          strokeWidth={4}
        />

        {/* Main tachometer track */}
        <path
          d={arcPath(0, 100, rTrack)}
          fill="none"
          stroke={COLORS.track}
          strokeWidth={16}
          strokeLinecap="round"
        />

        {/* Subtle tint on the electric-backup zone of the track */}
        {hasDoubleMax && (
          <path
            d={arcPath(redStartPct, 100, rTrack)}
            fill="none"
            stroke="#EF4444"
            strokeOpacity={0.14}
            strokeWidth={16}
            strokeLinecap="round"
          />
        )}

        {/* Active instantaneous load sweep (solid zone color matching needle) */}
        {clampedInstant > 0.3 && (
          <path
            d={arcPath(0, clampedInstant, rTrack)}
            fill="none"
            stroke={zoneColor}
            strokeWidth={16}
            strokeLinecap="round"
            style={{ transition: 'd 380ms ease-out' }}
          />
        )}

        {/* Minor ticks */}
        {minorTicks.map((p) => {
          const deg = pctToDeg(p);
          const a = polar(deg, rTicksOuter - 1);
          const b = polar(deg, rTicksOuter - 6);
          return (
            <line
              key={p}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={COLORS.faint}
              strokeOpacity={0.42}
              strokeWidth={1.1}
              strokeLinecap="round"
            />
          );
        })}

        {/* Major ticks + well-separated labels */}
        {majorTicks.map((p) => {
          const deg = pctToDeg(p);
          const a = polar(deg, rTicksOuter);
          const b = polar(deg, rTicksInner);
          const showInside = p !== 0 && p !== 100 && (!hasDoubleMax || Math.abs(p - redStartPct) > 8);
          const lbl = polar(deg, rTicksInner - 14);
          return (
            <g key={p}>
              <line
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={COLORS.axisText}
                strokeWidth={2}
                strokeLinecap="round"
              />
              {showInside && (
                <text
                  x={lbl.x}
                  y={lbl.y + 3.5}
                  textAnchor="middle"
                  fontSize={10}
                  fill={COLORS.axisText}
                  className="font-mono-num"
                >
                  {p}%
                </text>
              )}
            </g>
          );
        })}

        {/* Double-max threshold divider (e.g. 7 kW compressor max before electric backup) */}
        {hasDoubleMax && thInner && thOuter && thLabel && (
          <g>
            <line
              x1={thInner.x}
              y1={thInner.y}
              x2={thOuter.x}
              y2={thOuter.y}
              stroke="#F59E0B"
              strokeWidth={2.2}
              strokeDasharray="3.5 2.5"
              strokeLinecap="round"
            />
            <text
              x={thLabel.x}
              y={thLabel.y}
              textAnchor="middle"
              fontSize={9}
              fontWeight={700}
              fill="#F59E0B"
              className="font-mono-num"
            >
              {frNum(primaryThresholdKw, 0)} kW {primaryThresholdLabel}
            </text>
          </g>
        )}

        {/* 0% / 100% (or kW) labels cleanly below the track endpoints (never colliding with readout) */}
        <text
          x={end0.x - 4}
          y={end0.y + 24}
          textAnchor="middle"
          fontSize={10}
          fontWeight={600}
          fill={COLORS.axisText}
          className="font-mono-num"
        >
          {hasDoubleMax || showKwEndpoints ? '0 kW' : '0%'}
        </text>
        <text
          x={end100.x + 4}
          y={end100.y + 24}
          textAnchor="middle"
          fontSize={10}
          fontWeight={600}
          fill={hasDoubleMax ? '#F87171' : COLORS.axisText}
          className="font-mono-num"
        >
          {hasDoubleMax || showKwEndpoints ? `${frNum(maxPowerKw, 0)} kW` : '100%'}
        </text>

        {/* Dashed peak-hold (max reached) markers rendered behind solid averages */}
        {assignedPins
          .filter((p) => p.kind === 'max')
          .map((p) => {
            const deg = pctToDeg(p.clamped);
            const pin = polar(deg, p.radius);
            const inner = polar(deg, rTrack - 8);
            const isHovered = hoveredKey === p.key;
            const isDimmed = hoveredKey !== null && hoveredKey !== p.key;
            return (
              <g
                key={p.id}
                className="cursor-pointer"
                opacity={isDimmed ? 0.25 : 0.95}
                onMouseEnter={() => setHoveredKey(p.key)}
                onMouseMove={() => setHoveredKey(p.key)}
              >
                <line
                  x1={inner.x}
                  y1={inner.y}
                  x2={pin.x}
                  y2={pin.y}
                  stroke={COLORS.dotStroke}
                  strokeWidth={isHovered ? 4.4 : 3.4}
                  strokeDasharray="3.5 3"
                  strokeLinecap="round"
                />
                <line
                  x1={inner.x}
                  y1={inner.y}
                  x2={pin.x}
                  y2={pin.y}
                  stroke={p.color}
                  strokeWidth={isHovered ? 2.6 : 1.9}
                  strokeDasharray="3.5 3"
                  strokeLinecap="round"
                />
                <circle
                  cx={pin.x}
                  cy={pin.y}
                  r={isHovered ? 6.6 : 5}
                  fill={COLORS.navy}
                  stroke={p.color}
                  strokeWidth={isHovered ? 2.6 : 2.1}
                />
                <circle cx={pin.x} cy={pin.y} r={12} fill="transparent" />
              </g>
            );
          })}

        {/* Solid period average marker stems & high-contrast pins */}
        {assignedPins
          .filter((p) => p.kind === 'avg')
          .map((p) => {
            const deg = pctToDeg(p.clamped);
            const pin = polar(deg, p.radius);
            const inner = polar(deg, rTrack - 8);
            const isHovered = hoveredKey === p.key;
            const isDimmed = hoveredKey !== null && hoveredKey !== p.key;
            return (
              <g
                key={p.id}
                className="cursor-pointer"
                opacity={isDimmed ? 0.35 : 1}
                onMouseEnter={() => setHoveredKey(p.key)}
                onMouseMove={() => setHoveredKey(p.key)}
              >
                <line
                  x1={inner.x}
                  y1={inner.y}
                  x2={pin.x}
                  y2={pin.y}
                  stroke={COLORS.dotStroke}
                  strokeWidth={isHovered ? 5 : 4}
                  strokeLinecap="round"
                />
                <line
                  x1={inner.x}
                  y1={inner.y}
                  x2={pin.x}
                  y2={pin.y}
                  stroke={p.color}
                  strokeWidth={isHovered ? 3 : 2.3}
                  strokeLinecap="round"
                />
                <circle
                  cx={pin.x}
                  cy={pin.y}
                  r={isHovered ? 8.2 : 6.4}
                  fill={p.color}
                  stroke={COLORS.dotStroke}
                  strokeWidth={2.2}
                />
                <circle cx={pin.x} cy={pin.y} r={13} fill="transparent" />
              </g>
            );
          })}

        {/* Tapered tachometer needle */}
        <g
          className="cursor-pointer"
          onMouseEnter={() => setHoveredKey('instant')}
          onMouseMove={() => setHoveredKey('instant')}
        >
          <polygon
            points={`${needleTip.x.toFixed(1)},${needleTip.y.toFixed(1)} ${needleLeft.x.toFixed(1)},${needleLeft.y.toFixed(1)} ${needleBack.x.toFixed(1)},${needleBack.y.toFixed(1)} ${needleRight.x.toFixed(1)},${needleRight.y.toFixed(1)}`}
            fill={zoneColor}
            opacity={0.96}
          />
          <circle
            cx={cx}
            cy={cy}
            r={9}
            fill={COLORS.navy}
            stroke={COLORS.dotStroke}
            strokeWidth={2.2}
          />
          <circle cx={cx} cy={cy} r={3.4} fill={zoneColor} />
        </g>

        {/* Central digital readout (short, crisp, well inside the dial mouth) */}
        <text
          x={cx}
          y={cy + 36}
          textAnchor="middle"
          fontSize={29}
          fontWeight={700}
          fill={zoneColor}
          className="font-mono-num"
        >
          {frNum(hasDoubleMax && primaryPct !== null ? Math.min(999, primaryPct) : instantPct, 1)} %
        </text>
        <text
          x={cx}
          y={cy + 56}
          textAnchor="middle"
          fontSize={12}
          fontWeight={600}
          fill={COLORS.navy}
          className="font-mono-num"
        >
          {hasDoubleMax
            ? `${frNum(instantKw, 2)} / ${frNum(primaryThresholdKw, 0)} kW`
            : `${frNum(instantKw, 2)} / ${frNum(maxPowerKw, 0)} kW`}
        </text>
        <text
          x={cx}
          y={cy + 72}
          textAnchor="middle"
          fontSize={9.5}
          fill={hasDoubleMax && instantKw > primaryThresholdKw ? '#F87171' : COLORS.axisText}
        >
          {hasDoubleMax && instantKw > primaryThresholdKw
            ? 'Appoint > 7 kW'
            : 'Instantané'}
        </text>
      </svg>
    </div>
  );
}

export function DailyGainsBarChart({
  model,
  selectedDate,
  onSelectDate,
  compact = false,
}: {
  model: PacModel;
  selectedDate?: string;
  onSelectDate?: (iso: string) => void;
  compact?: boolean;
}) {
  const expanded = useChartExpanded();
  const hasAnyN1 = model.days.some((d) => d.depense !== null && d.eco_n1 !== null);
  const [refMode, setRefMode] = useState<'n1' | 'mean'>(hasAnyN1 ? 'n1' : 'mean');
  const [horizon, setHorizon] = useState<15 | 30 | 0>(30);
  const [tip, setTip] = useState<TooltipState | null>(null);

  const effectiveRefMode: 'n1' | 'mean' =
    refMode === 'n1' && !hasAnyN1 ? 'mean' : refMode;

  const allPts = model.days.filter((d) => {
    if (d.depense === null) return false;
    const val = effectiveRefMode === 'n1' ? d.eco_n1 : d.eco_mean;
    return val !== null && Number.isFinite(val);
  });

  const pts = horizon > 0 ? allPts.slice(-horizon) : allPts;

  if (!pts.length) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 text-center text-xs text-slate-500">
        Aucun gain journalier calculable pour le moment (saisies EDF + références N-1 requises).
      </div>
    );
  }

  const values = pts.map((d) => (effectiveRefMode === 'n1' ? d.eco_n1! : d.eco_mean!));
  const totalGain = values.reduce((s, v) => s + v, 0);
  const avgGain = totalGain / values.length;
  const winningDays = values.filter((v) => v >= 0).length;

  const maxV = Math.max(2, ...values.map((v) => (v > 0 ? v : 0))) * 1.16;
  const minV = Math.min(-1, ...values.map((v) => (v < 0 ? v : 0))) * 1.16;

  const W = expanded ? 720 : 460;
  const H = expanded ? 320 : compact ? 205 : 230;
  const m = { t: 18, r: 10, b: 30, l: 44 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;

  const yPos = (v: number) => m.t + ((maxV - v) / (maxV - minV || 1)) * ph;
  const zeroY = yPos(0);
  const step = pw / pts.length;
  const barW = Math.max(3, Math.min(24, step * 0.72));

  const yTicks = [maxV / 1.16, (maxV / 1.16) * 0.5, 0, (minV / 1.16) * 0.5, minV / 1.16].filter(
    (v, idx, arr) =>
      Math.abs(v) < 0.01 ? idx === 2 : arr.findIndex((o) => Math.abs(o - v) < 0.3) === idx
  );
  const labelEvery = Math.max(1, Math.ceil(pts.length / (expanded ? 14 : 6)));

  return (
    <div className="space-y-3">
      {/* Controls row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
          <button
            type="button"
            disabled={!hasAnyN1}
            onClick={() => setRefMode('n1')}
            className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap disabled:opacity-40 ${
              effectiveRefMode === 'n1'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            vs N-1
          </button>
          <button
            type="button"
            onClick={() => setRefMode('mean')}
            className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
              effectiveRefMode === 'mean'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            vs moy.
          </button>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
          {([15, 30, 0] as const).map((h) => (
            <button
              key={h}
              type="button"
              onClick={() => setHorizon(h)}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                horizon === h
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {h === 0 ? 'Tout' : `${h} j`}
            </button>
          ))}
        </div>
      </div>

      {/* Compact summary stats */}
      <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px]">
        <div className="min-w-0">
          <div className="text-slate-500 truncate">Cumul ({pts.length} j)</div>
          <div
            className={`font-mono-num font-bold truncate ${
              totalGain >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {frNum(totalGain, 2, true)} €
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-slate-500 truncate">Jours gagnants</div>
          <div className="font-mono-num font-bold text-slate-900 truncate">
            {winningDays}/{pts.length} j
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-slate-500 truncate">Moy. / jour</div>
          <div
            className={`font-mono-num font-bold truncate ${
              avgGain >= 0 ? 'text-emerald-700' : 'text-red-700'
            }`}
          >
            {frNum(avgGain, 2, true)} €
          </div>
        </div>
      </div>

      {/* SVG Diverging Bar Chart */}
      <div className="relative w-full" onMouseLeave={() => setTip(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto overflow-visible"
          role="img"
          aria-label="Diagramme bâton des gains jour par jour en euros"
        >
          {yTicks.map((tv, idx) => {
            const y = yPos(tv);
            const isZero = Math.abs(tv) < 0.01;
            return (
              <g key={idx}>
                <line
                  x1={m.l}
                  x2={W - m.r}
                  y1={y}
                  y2={y}
                  stroke={isZero ? COLORS.axisText : COLORS.grid}
                  strokeWidth={isZero ? 1.2 : 1}
                  strokeOpacity={isZero ? 0.65 : 1}
                />
                <text
                  x={m.l - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={9.5}
                  fill={COLORS.axisText}
                  className="font-mono-num"
                >
                  {frNum(tv, 0, tv > 0)} €
                </text>
              </g>
            );
          })}

          {pts.map((d, i) => {
            const val = effectiveRefMode === 'n1' ? d.eco_n1! : d.eco_mean!;
            const refVal = effectiveRefMode === 'n1' ? d.ref_n1 : d.ref_mean;
            const pct = refVal && refVal > 0 ? (val / refVal) * 100 : null;
            const cx = m.l + step * i + step / 2;
            const topY = val >= 0 ? yPos(val) : zeroY;
            const barH = Math.max(2, Math.abs(yPos(val) - zeroY));
            const isSelected = Boolean(selectedDate && d.date === selectedDate);
            const showLabel = i % labelEvery === 0 || i === pts.length - 1;

            return (
              <g
                key={d.date}
                className={onSelectDate ? 'cursor-pointer' : ''}
                onClick={() => onSelectDate?.(d.date)}
                onMouseMove={(ev) => {
                  const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
                  if (!rect) return;
                  setTip({
                    x: (cx / W) * rect.width,
                    y: 16,
                    containerWidth: rect.width,
                    title: `${fmtShortDateFr(d.date)} (${d.date.slice(0, 4)})`,
                    lines: [
                      {
                        label: effectiveRefMode === 'n1' ? 'Gain vs N-1' : 'Gain vs moy.',
                        value: `${frNum(val, 2, true)} €${pct !== null ? ` (${frNum(pct, 0, true)} %)` : ''}`,
                        color: val >= 0 ? COLORS.good : COLORS.bad,
                      },
                      { label: 'Dépense EDF', value: `${frNum(d.depense, 2)} €` },
                      ...(refVal !== null
                        ? [{ label: effectiveRefMode === 'n1' ? 'Réf. N-1' : 'Réf. moy.', value: `${frNum(refVal, 2)} €` }]
                        : []),
                      ...(d.entry.temp !== null
                        ? [{ label: 'T° ext.', value: `${frNum(d.entry.temp, 1)} °C` }]
                        : []),
                    ],
                  });
                }}
              >
                {/* Invisible wider hit target for easy hover/click */}
                <rect x={cx - step / 2} y={m.t} width={step} height={ph} fill="transparent" />
                <motion.rect
                  x={cx - barW / 2}
                  y={topY}
                  width={barW}
                  height={barH}
                  rx={Math.min(3, barW / 3)}
                  fill={val >= 0 ? COLORS.good : COLORS.bad}
                  fillOpacity={isSelected ? 1 : 0.82}
                  stroke={isSelected ? COLORS.ref : 'none'}
                  strokeWidth={isSelected ? 2 : 0}
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                  transition={{ duration: 0.25, delay: Math.min(0.25, i * 0.008) }}
                />
                {isSelected && (
                  <circle cx={cx} cy={H - 18} r={2.8} fill={COLORS.ref} />
                )}
                {showLabel && (
                  <text
                    x={cx}
                    y={H - 6}
                    textAnchor="middle"
                    fontSize={9}
                    fontWeight={isSelected ? 700 : 400}
                    fill={isSelected ? COLORS.ref : COLORS.axisText}
                    className="font-mono-num"
                  >
                    {fmtShortDateFr(d.date)}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        <ChartTooltip tip={tip} width={W} />
      </div>
    </div>
  );
}

interface TempBandDef {
  id: string;
  label: string;
  shortLabel: string;
  hint: string;
  min: number;
  max: number;
  match: (t: number) => boolean;
}

const TEMP_BANDS: TempBandDef[] = [
  { id: 'lt0', label: '< 0 °C', shortLabel: '< 0°', hint: 'Gel · très froid', min: -20, max: 0, match: (t) => t < 0 },
  { id: '0_4', label: '0 → 4 °C', shortLabel: '0–4°', hint: 'Froid humide · dégivrage', min: 0, max: 4, match: (t) => t >= 0 && t < 4 },
  { id: '4_8', label: '4 → 8 °C', shortLabel: '4–8°', hint: 'Frais · cœur d’hiver', min: 4, max: 8, match: (t) => t >= 4 && t < 8 },
  { id: '8_12', label: '8 → 12 °C', shortLabel: '8–12°', hint: 'Doux · mi-saison', min: 8, max: 12, match: (t) => t >= 8 && t < 12 },
  { id: '12_16', label: '12 → 16 °C', shortLabel: '12–16°', hint: 'Tempéré · chauf. léger', min: 12, max: 16, match: (t) => t >= 12 && t < 16 },
  { id: 'ge16', label: '≥ 16 °C', shortLabel: '≥ 16°', hint: 'Douceur · ECS maj.', min: 16, max: 35, match: (t) => t >= 16 },
];

export function TempBandPerfChart({
  model,
  compact = false,
}: {
  model: PacModel;
  compact?: boolean;
}) {
  const expanded = useChartExpanded();
  const [metric, setMetric] = useState<'cop' | 'eur' | 'kwh' | 'gain'>('cop');
  const [tip, setTip] = useState<TooltipState | null>(null);

  const buckets = TEMP_BANDS.map((band) => {
    const items = model.days.filter(
      (d) => d.entry.temp !== null && Number.isFinite(d.entry.temp) && band.match(d.entry.temp)
    );
    const n = items.length;
    const avgTemp = n ? items.reduce((s, d) => s + d.entry.temp!, 0) / n : null;

    const pacItems = items.filter(
      (d) =>
        d.entry.pac_conso !== null &&
        d.entry.pac_prod !== null &&
        d.entry.pac_conso > 0 &&
        d.entry.pac_prod >= 0
    );
    const sumConso = pacItems.reduce((s, d) => s + d.entry.pac_conso!, 0);
    const sumProd = pacItems.reduce((s, d) => s + d.entry.pac_prod!, 0);
    const weightedCop = sumConso > 0 ? sumProd / sumConso : null;
    const avgConsoKwh = pacItems.length ? sumConso / pacItems.length : null;
    const avgProdKwh = pacItems.length ? sumProd / pacItems.length : null;
    const avgLoadPct = avgProdKwh !== null ? (avgProdKwh / 24 / 14) * 100 : null;

    const eurItems = items.filter((d) => d.depense !== null);
    const avgSpend = eurItems.length
      ? eurItems.reduce((s, d) => s + d.depense!, 0) / eurItems.length
      : null;

    const refItems = items.filter((d) => d.depense !== null && d.ref_n1 !== null);
    const avgRefN1 = refItems.length
      ? refItems.reduce((s, d) => s + d.ref_n1!, 0) / refItems.length
      : null;
    const avgGain = refItems.length
      ? refItems.reduce((s, d) => s + (d.eco_n1 ?? d.ref_n1! - d.depense!), 0) / refItems.length
      : null;

    return {
      ...band,
      days: n,
      pacDays: pacItems.length,
      eurDays: eurItems.length,
      refDays: refItems.length,
      avgTemp,
      weightedCop,
      avgConsoKwh,
      avgProdKwh,
      avgLoadPct,
      avgSpend,
      avgRefN1,
      avgGain,
    };
  });

  const totalDays = buckets.reduce((s, b) => s + b.days, 0);
  if (totalDays === 0) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/50 px-4 text-center text-xs text-slate-500">
        Aucune donnée avec température extérieure renseignée pour calculer les tranches.
      </div>
    );
  }

  const copRentab = model.kpi.cop_rentab > 0 ? model.kpi.cop_rentab : 2.5;
  const copCible = model.kpi.cop_cible > 0 ? model.kpi.cop_cible : 3.57;

  const bestCopBucket = buckets
    .filter((b) => b.weightedCop !== null && b.pacDays >= 1)
    .sort((a, b) => (b.weightedCop ?? 0) - (a.weightedCop ?? 0))[0];
  const topFreqBucket = [...buckets].sort((a, b) => b.days - a.days)[0];
  const coldItems = model.days.filter(
    (d) => d.entry.temp !== null && d.entry.temp < 8 && d.eco_n1 !== null
  );
  const coldAvgGain = coldItems.length
    ? coldItems.reduce((s, d) => s + d.eco_n1!, 0) / coldItems.length
    : null;

  const hasAnyRef = buckets.some((b) => b.avgRefN1 !== null);
  const hasAnyKwh = buckets.some((b) => b.avgProdKwh !== null);

  const W = expanded ? 720 : compact ? 470 : 620;
  const H = expanded ? 320 : compact ? 220 : 250;
  const m = { t: 24, r: 12, b: 42, l: 44 };
  const pw = W - m.l - m.r;
  const ph = H - m.t - m.b;
  const step = pw / buckets.length;

  let maxV = 5;
  let minV = 0;
  if (metric === 'cop') {
    const vals = buckets.map((b) => b.weightedCop ?? 0);
    maxV = Math.max(copCible * 1.15, ...vals, 4.5) * 1.14;
    minV = 0;
  } else if (metric === 'eur') {
    const vals = buckets.flatMap((b) => [b.avgSpend ?? 0, b.avgRefN1 ?? 0]);
    maxV = Math.max(5, ...vals) * 1.18;
    minV = 0;
  } else if (metric === 'kwh') {
    const vals = buckets.flatMap((b) => [b.avgConsoKwh ?? 0, b.avgProdKwh ?? 0]);
    maxV = Math.max(10, ...vals) * 1.18;
    minV = 0;
  } else {
    const vals = buckets.map((b) => b.avgGain ?? 0);
    maxV = Math.max(2, ...vals.filter((v) => v > 0)) * 1.22;
    minV = Math.min(-1, ...vals.filter((v) => v < 0)) * 1.22;
  }

  const yPos = (v: number) => m.t + ((maxV - v) / (maxV - minV || 1)) * ph;
  const zeroY = yPos(0);

  const yTickCount = 4;
  const yTicks = Array.from({ length: yTickCount + 1 }, (_, idx) => {
    if (metric === 'gain') {
      return minV + ((maxV - minV) * idx) / yTickCount;
    }
    return (maxV * idx) / yTickCount;
  });

  const formatTick = (v: number) => {
    if (metric === 'cop') return frNum(v, 1);
    if (metric === 'kwh') return `${frNum(v, 0)}`;
    return `${frNum(v, 0, metric === 'gain' && v > 0)} €`;
  };

  return (
    <div className="space-y-3">
      {/* Metric switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px]">
          {(
            [
              { id: 'cop', label: 'COP' },
              { id: 'eur', label: '€/j vs N-1', disabled: !hasAnyRef && !buckets.some((b) => b.avgSpend !== null) },
              { id: 'kwh', label: 'kWh/j PAC', disabled: !hasAnyKwh },
              { id: 'gain', label: 'Gain €/j', disabled: !hasAnyRef },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={'disabled' in opt && opt.disabled}
              onClick={() => setMetric(opt.id)}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors whitespace-nowrap disabled:opacity-40 ${
                metric === opt.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Inline mini-legend */}
        <div className="flex flex-wrap items-center gap-2.5 text-[10.5px] text-slate-500">
          {metric === 'cop' && (
            <>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs bg-emerald-500" />≥ cible ({frNum(copCible, 1)})
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs bg-sky-500" />≥ gaz ({frNum(copRentab, 1)})
              </span>
            </>
          )}
          {metric === 'eur' && (
            <>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs" style={{ backgroundColor: COLORS.pac }} />PAC EDF
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs" style={{ backgroundColor: COLORS.gaz }} />Réf. N-1
              </span>
            </>
          )}
          {metric === 'kwh' && (
            <>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs" style={{ backgroundColor: COLORS.ref }} />Élec. PAC
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs" style={{ backgroundColor: COLORS.warn }} />Chaleur prod.
              </span>
            </>
          )}
          {metric === 'gain' && (
            <>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs bg-emerald-500" />Économie
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block w-2 h-2 rounded-xs bg-red-500" />Surcoût
              </span>
            </>
          )}
        </div>
      </div>

      {/* Compact insights row */}
      <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px]">
        <div className="min-w-0">
          <div className="text-slate-500 truncate">Meilleur COP</div>
          <div className="font-mono-num font-bold text-emerald-700 truncate">
            {bestCopBucket
              ? `${frNum(bestCopBucket.weightedCop, 2)} (${bestCopBucket.shortLabel})`
              : '—'}
          </div>
        </div>
        <div className="min-w-0">
          <div className="text-slate-500 truncate">+ fréquente</div>
          <div className="font-mono-num font-bold text-slate-900 truncate">
            {topFreqBucket ? `${topFreqBucket.shortLabel} (${topFreqBucket.days} j)` : '—'}
          </div>
        </div>
        <div className="min-w-0 text-right">
          <div className="text-slate-500 truncate">Gain moy. &lt; 8°</div>
          <div
            className={`font-mono-num font-bold truncate ${
              coldAvgGain === null
                ? 'text-slate-400'
                : coldAvgGain >= 0
                ? 'text-emerald-700'
                : 'text-red-700'
            }`}
          >
            {coldAvgGain !== null ? `${frNum(coldAvgGain, 2, true)} €/j` : '—'}
          </div>
        </div>
      </div>

      {/* SVG chart */}
      <div className="relative w-full" onMouseLeave={() => setTip(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-auto overflow-visible"
          role="img"
          aria-label="Performances de la PAC par tranche de température extérieure"
        >
          {yTicks.map((tv, idx) => {
            const y = yPos(tv);
            const isZero = Math.abs(tv) < 0.01;
            return (
              <g key={idx}>
                <line
                  x1={m.l}
                  x2={W - m.r}
                  y1={y}
                  y2={y}
                  stroke={isZero ? COLORS.axisText : COLORS.grid}
                  strokeWidth={isZero ? 1.2 : 1}
                  strokeOpacity={isZero ? 0.65 : 1}
                />
                <text
                  x={m.l - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize={9.5}
                  fill={COLORS.axisText}
                  className="font-mono-num"
                >
                  {formatTick(tv)}
                </text>
              </g>
            );
          })}

          {/* Reference dashed threshold lines for COP */}
          {metric === 'cop' && (
            <>
              <line
                x1={m.l}
                x2={W - m.r}
                y1={yPos(copRentab)}
                y2={yPos(copRentab)}
                stroke={COLORS.gaz}
                strokeWidth={1.3}
                strokeDasharray="4 3"
              />
              <text
                x={W - m.r - 2}
                y={yPos(copRentab) - 3}
                textAnchor="end"
                fontSize={8.5}
                fill={COLORS.gaz}
                className="font-mono-num"
              >
                Gaz {frNum(copRentab, 2)}
              </text>
            </>
          )}

          {buckets.map((b, i) => {
            const cx = m.l + step * i + step / 2;
            const singleW = Math.max(14, Math.min(42, step * 0.58));
            const pairW = Math.max(9, Math.min(24, step * 0.34));
            const pairGap = 3;

            const showTooltip = (ev: React.MouseEvent<SVGGElement>) => {
              const rect = ev.currentTarget.ownerSVGElement?.getBoundingClientRect();
              if (!rect) return;
              setTip({
                x: (cx / W) * rect.width,
                y: 16,
                containerWidth: rect.width,
                title: `${b.label} · ${b.days} j${b.avgTemp !== null ? ` (moy. ${frNum(b.avgTemp, 1)} °C)` : ''}`,
                lines:
                  b.days === 0
                    ? [{ label: 'Base', value: `Aucune journée mesurée dans cette tranche (${b.hint})` }]
                    : [
                        ...(b.weightedCop !== null
                          ? [
                              {
                                label: 'COP pondéré',
                                value: frNum(b.weightedCop, 2),
                                color:
                                  b.weightedCop >= copCible
                                    ? COLORS.good
                                    : b.weightedCop >= copRentab
                                    ? COLORS.ref
                                    : COLORS.bad,
                              },
                            ]
                          : []),
                        ...(b.avgConsoKwh !== null && b.avgProdKwh !== null
                          ? [
                              {
                                label: 'PAC moy./j',
                                value: `${frNum(b.avgConsoKwh, 1)} → ${frNum(b.avgProdKwh, 1)} kWh`,
                              },
                            ]
                          : []),
                        ...(b.avgSpend !== null
                          ? [{ label: 'Dépense EDF', value: `${frNum(b.avgSpend, 2)} €/j` }]
                          : []),
                        ...(b.avgRefN1 !== null
                          ? [{ label: 'Réf. N-1', value: `${frNum(b.avgRefN1, 2)} €/j` }]
                          : []),
                        ...(b.avgGain !== null
                          ? [
                              {
                                label: 'Gain vs N-1',
                                value: `${frNum(b.avgGain, 2, true)} €/j`,
                                color: b.avgGain >= 0 ? COLORS.good : COLORS.bad,
                              },
                            ]
                          : []),
                        ...(b.avgLoadPct !== null
                          ? [{ label: 'Charge 14 kW', value: `${frNum(b.avgLoadPct, 1)} %` }]
                          : []),
                        { label: 'Base', value: b.hint },
                      ],
              });
            };

            return (
              <g
                key={b.id}
                className="cursor-pointer"
                onMouseMove={showTooltip}
              >
                {/* Invisible wider hit zone */}
                <rect x={cx - step / 2} y={m.t} width={step} height={ph} fill="transparent" />

                {b.days === 0 ? (
                  <rect
                    x={cx - singleW / 2}
                    y={zeroY - 12}
                    width={singleW}
                    height={12}
                    rx={3}
                    fill="none"
                    stroke={COLORS.faint}
                    strokeOpacity={0.45}
                    strokeDasharray="3 2"
                  />
                ) : metric === 'cop' && b.weightedCop !== null ? (
                  <>
                    <motion.rect
                      x={cx - singleW / 2}
                      y={yPos(b.weightedCop)}
                      width={singleW}
                      height={Math.max(2, zeroY - yPos(b.weightedCop))}
                      rx={4}
                      fill={
                        b.weightedCop >= copCible
                          ? COLORS.good
                          : b.weightedCop >= copRentab
                          ? COLORS.ref
                          : COLORS.bad
                      }
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                      transition={{ duration: 0.28, delay: i * 0.03 }}
                    />
                    <text
                      x={cx}
                      y={yPos(b.weightedCop) - 5}
                      textAnchor="middle"
                      fontSize={9.5}
                      fontWeight={700}
                      fill={COLORS.navy}
                      className="font-mono-num"
                    >
                      {frNum(b.weightedCop, 2)}
                    </text>
                  </>
                ) : metric === 'eur' ? (
                  <>
                    {b.avgSpend !== null && (
                      <>
                        <motion.rect
                          x={cx - pairW - pairGap / 2}
                          y={yPos(b.avgSpend)}
                          width={pairW}
                          height={Math.max(2, zeroY - yPos(b.avgSpend))}
                          rx={3}
                          fill={COLORS.pac}
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                          transition={{ duration: 0.28, delay: i * 0.03 }}
                        />
                        <text
                          x={cx - pairW / 2 - pairGap / 2}
                          y={yPos(b.avgSpend) - 4}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontWeight={600}
                          fill={COLORS.pac}
                          className="font-mono-num"
                        >
                          {frNum(b.avgSpend, 1)}
                        </text>
                      </>
                    )}
                    {b.avgRefN1 !== null && (
                      <>
                        <motion.rect
                          x={cx + pairGap / 2}
                          y={yPos(b.avgRefN1)}
                          width={pairW}
                          height={Math.max(2, zeroY - yPos(b.avgRefN1))}
                          rx={3}
                          fill={COLORS.gaz}
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                          transition={{ duration: 0.28, delay: i * 0.03 + 0.04 }}
                        />
                        <text
                          x={cx + pairW / 2 + pairGap / 2}
                          y={yPos(b.avgRefN1) - 4}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontWeight={600}
                          fill={COLORS.gaz}
                          className="font-mono-num"
                        >
                          {frNum(b.avgRefN1, 1)}
                        </text>
                      </>
                    )}
                  </>
                ) : metric === 'kwh' ? (
                  <>
                    {b.avgConsoKwh !== null && (
                      <>
                        <motion.rect
                          x={cx - pairW - pairGap / 2}
                          y={yPos(b.avgConsoKwh)}
                          width={pairW}
                          height={Math.max(2, zeroY - yPos(b.avgConsoKwh))}
                          rx={3}
                          fill={COLORS.ref}
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                          transition={{ duration: 0.28, delay: i * 0.03 }}
                        />
                        <text
                          x={cx - pairW / 2 - pairGap / 2}
                          y={yPos(b.avgConsoKwh) - 4}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontWeight={600}
                          fill={COLORS.ref}
                          className="font-mono-num"
                        >
                          {frNum(b.avgConsoKwh, 0)}
                        </text>
                      </>
                    )}
                    {b.avgProdKwh !== null && (
                      <>
                        <motion.rect
                          x={cx + pairGap / 2}
                          y={yPos(b.avgProdKwh)}
                          width={pairW}
                          height={Math.max(2, zeroY - yPos(b.avgProdKwh))}
                          rx={3}
                          fill={COLORS.warn}
                          initial={{ scaleY: 0 }}
                          animate={{ scaleY: 1 }}
                          style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                          transition={{ duration: 0.28, delay: i * 0.03 + 0.04 }}
                        />
                        <text
                          x={cx + pairW / 2 + pairGap / 2}
                          y={yPos(b.avgProdKwh) - 4}
                          textAnchor="middle"
                          fontSize={8.5}
                          fontWeight={600}
                          fill={COLORS.warn}
                          className="font-mono-num"
                        >
                          {frNum(b.avgProdKwh, 0)}
                        </text>
                      </>
                    )}
                  </>
                ) : metric === 'gain' && b.avgGain !== null ? (
                  <>
                    <motion.rect
                      x={cx - singleW / 2}
                      y={b.avgGain >= 0 ? yPos(b.avgGain) : zeroY}
                      width={singleW}
                      height={Math.max(2, Math.abs(yPos(b.avgGain) - zeroY))}
                      rx={4}
                      fill={b.avgGain >= 0 ? COLORS.good : COLORS.bad}
                      initial={{ scaleY: 0 }}
                      animate={{ scaleY: 1 }}
                      style={{ transformOrigin: `${cx}px ${zeroY}px` }}
                      transition={{ duration: 0.28, delay: i * 0.03 }}
                    />
                    <text
                      x={cx}
                      y={b.avgGain >= 0 ? yPos(b.avgGain) - 5 : yPos(b.avgGain) + 11}
                      textAnchor="middle"
                      fontSize={9}
                      fontWeight={700}
                      fill={b.avgGain >= 0 ? COLORS.good : COLORS.bad}
                      className="font-mono-num"
                    >
                      {frNum(b.avgGain, 1, true)}€
                    </text>
                  </>
                ) : null}

                {/* X-axis band label + day count */}
                <text
                  x={cx}
                  y={H - 20}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={b.days > 0 ? 600 : 400}
                  fill={b.days > 0 ? COLORS.navy : COLORS.faint}
                  className="font-mono-num"
                >
                  {b.shortLabel}
                </text>
                <text
                  x={cx}
                  y={H - 7}
                  textAnchor="middle"
                  fontSize={8.8}
                  fill={COLORS.axisText}
                  className="font-mono-num"
                >
                  {b.days} j
                </text>
              </g>
            );
          })}
        </svg>
        <ChartTooltip tip={tip} width={W} />
      </div>
    </div>
  );
}


