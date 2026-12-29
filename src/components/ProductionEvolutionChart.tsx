import { useEffect, useState, type MouseEvent } from 'react';
import {
  computeNonOverlappingCalloutBoxes,
  formatPtBrNumber,
  type AnnualEvolutionSeries,
  type DailyEvolutionSeries,
  type EvolutionGranularity,
} from '../utils/productionDashboardLogic';

interface ProductionEvolutionChartProps {
  granularity: EvolutionGranularity;
  dailySeries: DailyEvolutionSeries;
  annualSeries: AnnualEvolutionSeries;
}

interface UnifiedEvolutionPoint {
  key: string;
  xLabel: string;
  tooltipTitle: string;
  cutoffBadgePrefix: string;
  plannedCum: number;
  realizedCum: number | null;
}

const PLANNED_COLOR = '#0070F3';
const REALIZED_COLOR = '#0A2540';

function formatAxisTick(val: number): string {
  if (val <= 0) return '0';
  if (val >= 1_000_000) {
    return `${(val / 1_000_000).toFixed(1).replace('.', ',')}M`;
  }
  if (val >= 10_000) {
    return formatPtBrNumber(Math.round(val / 1000) * 1000);
  }
  return formatPtBrNumber(Math.round(val));
}

function buildDailyXTicks(
  points: UnifiedEvolutionPoint[],
): Array<{ idx: number; label: string }> {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [{ idx: 0, label: points[0].xLabel }];

  const step = 5;
  const ticks: Array<{ idx: number; label: string }> = [];
  for (let i = 0; i < n; i += 1) {
    if (i === 0 || i === n - 1 || (i % step === 0 && n - 1 - i >= 3)) {
      ticks.push({ idx: i, label: points[i].xLabel });
    }
  }
  return ticks;
}

export function ProductionEvolutionChart({
  granularity,
  dailySeries,
  annualSeries,
}: ProductionEvolutionChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoverIdx(null);
  }, [granularity]);

  const isDaily = granularity === 'diario';

  const points: UnifiedEvolutionPoint[] = isDaily
    ? dailySeries.points.map((p) => ({
        key: p.dateIso,
        xLabel: p.shortLabel,
        tooltipTitle: p.dateDisplay,
        cutoffBadgePrefix: p.shortLabel,
        plannedCum: p.planned,
        realizedCum: p.realized,
      }))
    : annualSeries.points.map((p) => ({
        key: `${annualSeries.year}-${p.monthValue}`,
        xLabel: p.monthShort,
        tooltipTitle: `${p.monthFull}/${annualSeries.year}`,
        cutoffBadgePrefix: p.monthShort,
        plannedCum: p.plannedCum,
        realizedCum: p.realizedCum,
      }));

  const cutoffIdx = isDaily ? dailySeries.lastRealizedIndex : annualSeries.cutoffMonthIndex;
  const maxValue = isDaily ? dailySeries.maxValue : annualSeries.maxValue;
  const hasAnyData = isDaily ? dailySeries.hasAnyData : annualSeries.hasAnyData;
  const lastRealizedDateDisplay = isDaily
    ? dailySeries.lastRealizedDateDisplay
    : annualSeries.lastRealizedDateDisplay;

  const subheaderLeftPrefix = isDaily
    ? dailySeries.isCurrentSystemMonth
      ? 'Mês vigente:'
      : 'Mês filtrado:'
    : 'Acumulado no ano:';
  const subheaderLeftValue = isDaily ? dailySeries.monthLabel : annualSeries.year;

  if (!hasAnyData || points.length === 0) {
    return (
      <div
        className="select-none"
        data-testid={isDaily ? 'evolution-daily-chart' : 'evolution-annual-chart'}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-medium text-[#64748B] mb-1">
          <span>
            {subheaderLeftPrefix}{' '}
            <span className="font-semibold text-[#334155]">{subheaderLeftValue}</span>
          </span>
          <span
            className="text-[11px] font-medium text-[#475569] tabular-nums"
            data-testid="evolution-last-realized-summary"
          >
            Último realizado: <strong className="text-[#0A2540]">—</strong>
          </span>
        </div>

        <div className="flex flex-col items-center justify-center h-[232px] text-center px-4">
          <p className="text-sm font-medium text-slate-600">
            {isDaily
              ? `Sem programação ou produção registrada no mês vigente (${dailySeries.monthLabel}).`
              : `Sem programação ou produção registrada no ano de ${annualSeries.year}.`}
          </p>
          <p className="text-xs text-slate-400 mt-1">
            Ajuste os filtros acima ou alterne entre Diário e Acumulado para visualizar a curva.
          </p>
        </div>
      </div>
    );
  }

  const w = 680;
  const h = 248;
  const padL = 62;
  const padR = 24;
  const padT = 28;
  const padB = 30;
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  const y0 = padT + ch;

  const scaleMax = Math.max(maxValue * 1.16, 10);
  const xForIdx = (idx: number) =>
    points.length <= 1 ? padL + cw / 2 : padL + (idx / (points.length - 1)) * cw;
  const yForVal = (v: number) => y0 - (v / scaleMax) * ch;

  const planPath = points
    .map((p, i) => `${xForIdx(i).toFixed(1)},${yForVal(p.plannedCum).toFixed(1)}`)
    .join(' ');

  const realPoints = points
    .map((p, i) =>
      p.realizedCum !== null
        ? { idx: i, x: xForIdx(i), y: yForVal(p.realizedCum), val: p.realizedCum }
        : null,
    )
    .filter((v): v is { idx: number; x: number; y: number; val: number } => v !== null);

  const realPath = realPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  const lastPlanIdx = points.length - 1;
  const lastPlanDot = {
    x: xForIdx(lastPlanIdx),
    y: yForVal(points[lastPlanIdx].plannedCum),
  };

  const hasRealizedCutoff =
    cutoffIdx >= 0 && cutoffIdx < points.length && points[cutoffIdx].realizedCum !== null;

  // Permanent cutoff anchor (or end of planned curve when no realized data exists yet)
  const focusIdx = hasRealizedCutoff ? cutoffIdx : lastPlanIdx;
  const focusPoint = points[focusIdx];
  const focusX = xForIdx(focusIdx);
  const focusPlanY = yForVal(focusPoint.plannedCum);
  const focusRealY =
    hasRealizedCutoff && focusPoint.realizedCum !== null
      ? yForVal(focusPoint.realizedCum)
      : null;

  const planCalloutText = formatPtBrNumber(focusPoint.plannedCum);
  const realCalloutText =
    hasRealizedCutoff && focusPoint.realizedCum !== null
      ? formatPtBrNumber(focusPoint.realizedCum)
      : null;

  const callouts = computeNonOverlappingCalloutBoxes({
    anchorX: focusX,
    plannedY: focusPlanY,
    realizedY: focusRealY,
    plannedValue: focusPoint.plannedCum,
    realizedValue: hasRealizedCutoff ? focusPoint.realizedCum : null,
    plannedText: planCalloutText,
    realizedText: realCalloutText,
    plotLeft: padL,
    plotRight: padL + cw,
    plotTop: padT + 14,
    plotBottom: y0,
  });

  const cutoffBadgeText = hasRealizedCutoff
    ? `${focusPoint.cutoffBadgePrefix} • Último realizado`
    : null;
  const cutoffBadgeW = cutoffBadgeText
    ? Math.max(92, Math.ceil(cutoffBadgeText.length * 6.0) + 16)
    : 0;
  const cutoffBadgeX = Math.max(
    padL,
    Math.min(padL + cw - cutoffBadgeW, focusX - cutoffBadgeW / 2),
  );

  const xTicks = isDaily
    ? buildDailyXTicks(points)
    : points.map((p, idx) => ({ idx, label: p.xLabel }));

  const safeHoverIdx =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < points.length ? hoverIdx : null;
  const hovered = safeHoverIdx !== null ? points[safeHoverIdx] : null;
  const tooltipOnLeft = safeHoverIdx !== null && safeHoverIdx > points.length * 0.55;

  const handleSvgMouseMove = (e: MouseEvent<SVGRectElement>) => {
    if (points.length <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const idx = points.length <= 1 ? 0 : Math.round(relX * (points.length - 1));
    setHoverIdx(idx);
  };

  return (
    <div
      className="relative select-none"
      data-testid={isDaily ? 'evolution-daily-chart' : 'evolution-annual-chart'}
      onMouseLeave={() => setHoverIdx(null)}
    >
      {/* Subheader */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-medium text-[#64748B] mb-1">
        <span data-testid="evolution-subheader-period">
          {subheaderLeftPrefix}{' '}
          <span className="font-semibold text-[#334155]">{subheaderLeftValue}</span>
        </span>
        <span
          className="text-[11px] font-medium text-[#475569] tabular-nums"
          data-testid="evolution-last-realized-summary"
        >
          Último realizado:{' '}
          <strong className="text-[#0A2540]">{lastRealizedDateDisplay ?? '—'}</strong>
        </span>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block"
        role="img"
        aria-label={
          isDaily
            ? `Gráfico de evolução acumulada diária no mês vigente ${dailySeries.monthLabel}`
            : `Gráfico de evolução acumulada anual de ${annualSeries.year}`
        }
      >
        <defs>
          <filter id="pcp-callout-shadow" x="-15%" y="-15%" width="130%" height="140%">
            <feDropShadow
              dx="0"
              dy="1.5"
              stdDeviation="1.8"
              floodColor="#0F172A"
              floodOpacity="0.18"
            />
          </filter>
        </defs>

        {/* Horizontal dashed gridlines & Y-axis labels */}
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const y = y0 - ch * f;
          return (
            <g key={f}>
              <line
                x1={padL}
                y1={y}
                x2={padL + cw}
                y2={y}
                stroke="#E2E8F0"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="10.5"
                fill="#64748B"
                className="tabular-nums"
              >
                {formatAxisTick(scaleMax * f)}
              </text>
            </g>
          );
        })}

        {/* Planejado Acumulado Line (#0070F3 — monotonically rising to end of month/year) */}
        {points.length > 1 && (
          <polyline
            fill="none"
            stroke={PLANNED_COLOR}
            strokeWidth="2.6"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={planPath}
          />
        )}
        <circle
          cx={lastPlanDot.x}
          cy={lastPlanDot.y}
          r="3.8"
          fill={PLANNED_COLOR}
          stroke="#FFFFFF"
          strokeWidth="1.5"
        />

        {/* Realizado Acumulado Line (#0A2540 — monotonically rising up to last realized cutoff, null after) */}
        {realPoints.length > 1 && (
          <polyline
            fill="none"
            stroke={REALIZED_COLOR}
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={realPath}
          />
        )}

        {/* Permanent vertical dashed line + top badge at the last realized cutoff */}
        {hasRealizedCutoff && cutoffBadgeText && (
          <g data-testid="evolution-cutoff-marker">
            <line
              x1={focusX}
              y1={padT + 14}
              x2={focusX}
              y2={y0}
              stroke="#64748B"
              strokeWidth="1.25"
              strokeDasharray="3 3"
            />
            <rect
              x={cutoffBadgeX}
              y={padT - 6}
              width={cutoffBadgeW}
              height={18}
              rx="5"
              fill="#F8FAFC"
              stroke="#CBD5E1"
              strokeWidth="1"
            />
            <text
              x={cutoffBadgeX + cutoffBadgeW / 2}
              y={padT + 6.5}
              textAnchor="middle"
              fontSize="10"
              fontWeight="600"
              fill="#334155"
              className="tabular-nums"
            >
              {cutoffBadgeText}
            </text>
          </g>
        )}

        {/* Subtle leader ticks when a callout box shifts vertically to avoid overlap */}
        {Math.abs(callouts.planned.centerY - focusPlanY) > 4 && (
          <line
            x1={focusX}
            y1={focusPlanY}
            x2={
              callouts.planned.side === 'right'
                ? callouts.planned.x
                : callouts.planned.x + callouts.planned.width
            }
            y2={callouts.planned.centerY}
            stroke={PLANNED_COLOR}
            strokeWidth="1.2"
            strokeOpacity="0.55"
          />
        )}
        {callouts.realized &&
          focusRealY !== null &&
          Math.abs(callouts.realized.centerY - focusRealY) > 4 && (
            <line
              x1={focusX}
              y1={focusRealY}
              x2={
                callouts.realized.side === 'right'
                  ? callouts.realized.x
                  : callouts.realized.x + callouts.realized.width
              }
              y2={callouts.realized.centerY}
              stroke={REALIZED_COLOR}
              strokeWidth="1.2"
              strokeOpacity="0.55"
            />
          )}

        {/* Highlighted dots at the cutoff (or end of planned curve if no realized yet) */}
        <circle
          cx={focusX}
          cy={focusPlanY}
          r="5"
          fill={PLANNED_COLOR}
          stroke="#FFFFFF"
          strokeWidth="2"
        />
        {focusRealY !== null && (
          <circle
            cx={focusX}
            cy={focusRealY}
            r="5.2"
            fill={REALIZED_COLOR}
            stroke="#FFFFFF"
            strokeWidth="2"
          />
        )}

        {/* Floating non-overlapping colored value badges at the cutoff */}
        <g filter="url(#pcp-callout-shadow)" data-testid="callout-planned-box">
          <rect
            x={callouts.planned.x}
            y={callouts.planned.y}
            width={callouts.planned.width}
            height={callouts.planned.height}
            rx="6"
            fill={PLANNED_COLOR}
          />
          <text
            x={callouts.planned.x + callouts.planned.width / 2}
            y={callouts.planned.centerY + 4}
            textAnchor="middle"
            fontSize="11.5"
            fontWeight="700"
            fill="#FFFFFF"
            className="tabular-nums"
          >
            {planCalloutText}
          </text>
        </g>

        {callouts.realized && realCalloutText !== null && (
          <g filter="url(#pcp-callout-shadow)" data-testid="callout-realized-box">
            <rect
              x={callouts.realized.x}
              y={callouts.realized.y}
              width={callouts.realized.width}
              height={callouts.realized.height}
              rx="6"
              fill={REALIZED_COLOR}
            />
            <text
              x={callouts.realized.x + callouts.realized.width / 2}
              y={callouts.realized.centerY + 4}
              textAnchor="middle"
              fontSize="11.5"
              fontWeight="700"
              fill="#FFFFFF"
              className="tabular-nums"
            >
              {realCalloutText}
            </text>
          </g>
        )}

        {/* Interactive hover hairline & point indicators */}
        {hovered && safeHoverIdx !== null && (
          <g pointerEvents="none">
            {(!hasRealizedCutoff || safeHoverIdx !== focusIdx) && (
              <line
                x1={xForIdx(safeHoverIdx)}
                y1={padT + 14}
                x2={xForIdx(safeHoverIdx)}
                y2={y0}
                stroke="#94A3B8"
                strokeWidth="1.15"
                strokeDasharray="2.5 2.5"
              />
            )}
            <circle
              cx={xForIdx(safeHoverIdx)}
              cy={yForVal(hovered.plannedCum)}
              r="4.6"
              fill={PLANNED_COLOR}
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
            {hovered.realizedCum !== null && (
              <circle
                cx={xForIdx(safeHoverIdx)}
                cy={yForVal(hovered.realizedCum)}
                r="4.8"
                fill={REALIZED_COLOR}
                stroke="#FFFFFF"
                strokeWidth="1.8"
              />
            )}
          </g>
        )}

        {/* Smooth full-plot hover capture surface */}
        <rect
          x={padL}
          y={padT}
          width={cw}
          height={ch}
          fill="transparent"
          className="cursor-crosshair"
          onMouseMove={handleSvgMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        />

        {/* X-axis ticks */}
        {xTicks.map(({ idx, label }) => {
          const isHighlightedTick =
            safeHoverIdx === idx || (safeHoverIdx === null && hasRealizedCutoff && idx === focusIdx);
          return (
            <text
              key={`${idx}-${label}`}
              x={xForIdx(idx)}
              y={h - 8}
              textAnchor={
                idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle'
              }
              fontSize="10.5"
              fontWeight={isHighlightedTick ? '700' : '500'}
              fill={isHighlightedTick ? '#0F172A' : '#64748B'}
              className="tabular-nums"
            >
              {label}
            </text>
          );
        })}
      </svg>

      {/* Interactive hover tooltip showing Planejado acumulado & Realizado acumulado (or "—" after cutoff) */}
      {hovered && (
        <div
          data-testid="evolution-hover-tooltip"
          className={`pointer-events-none absolute top-9 ${
            tooltipOnLeft ? 'left-16' : 'right-4'
          } bg-slate-900/95 text-white text-[11.5px] rounded-lg px-3 py-2 shadow-lg border border-slate-700/80 tabular-nums z-10 min-w-[196px]`}
        >
          <div className="font-semibold text-slate-100 mb-1.5 pb-1 border-b border-slate-700/70">
            {hovered.tooltipTitle}
          </div>
          <div className="flex items-center justify-between gap-4 mb-1">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <span className="w-2 h-2 rounded-[2px] inline-block shrink-0 bg-[#0070F3]" />
              Planejado acumulado
            </span>
            <span className="font-bold text-white">
              {formatPtBrNumber(hovered.plannedCum)} doses
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <span className="w-2 h-2 rounded-[2px] inline-block shrink-0 border border-slate-400/50 bg-[#0A2540]" />
              Realizado acumulado
            </span>
            <span className="font-bold text-white">
              {hovered.realizedCum !== null
                ? `${formatPtBrNumber(hovered.realizedCum)} doses`
                : '—'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
