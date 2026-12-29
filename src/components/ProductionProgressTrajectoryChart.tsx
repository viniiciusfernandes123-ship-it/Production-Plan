import { useState, type MouseEvent } from 'react';
import { formatPtBrNumber } from '../utils/productionDashboardLogic';
import {
  computeNonOverlappingVerticalSlots,
  formatCompactDoses,
  formatPctPtBr,
  type ProductionProgressReport,
} from '../utils/productionProgressLogic';

interface ProductionProgressTrajectoryChartProps {
  report: ProductionProgressReport;
}

const PI_COLOR = '#0070F3';
const PA_COLOR = '#0F766E';

export function ProductionProgressTrajectoryChart({
  report,
}: ProductionProgressTrajectoryChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const {
    trajectory,
    cutoffMonthIndex,
    projectedMonthIndex,
    isDecemberClosing,
    maxChartPct,
    piGauge,
    paGauge,
    year,
  } = report;

  const hasAnyMetaOrRealized =
    piGauge.metaAnual > 0 ||
    paGauge.metaAnual > 0 ||
    piGauge.alreadyRealized > 0 ||
    paGauge.alreadyRealized > 0;

  if (!hasAnyMetaOrRealized) {
    return (
      <div
        className="flex flex-col items-center justify-center h-[270px] text-center px-4"
        data-testid="progress-trajectory-empty"
      >
        <p className="text-sm font-medium text-slate-600">
          Sem dados de meta ou produção registrada para a trajetória anual de {year}.
        </p>
        <p className="text-xs text-slate-400 mt-1">
          Clique em &ldquo;Plano / Projeção Anual&rdquo; acima para lançar a projeção inicial de Jan
          a Dez ou ajuste os filtros.
        </p>
      </div>
    );
  }

  const w = 960;
  const h = 304;
  const padL = 52;
  const padR = 136; // Dedicated space on right for December 100% Meta labels (PI + PA)
  const padT = 32;
  const padB = 34;
  const cw = w - padL - padR;
  const ch = h - padT - padB;
  const y0 = padT + ch;

  const scaleMax = Math.max(100, Math.ceil((maxChartPct * 1.08) / 10) * 10);
  const xForMonth = (mIdx: number) => padL + (mIdx / 11) * cw;
  const yForPct = (pct: number) => y0 - (Math.max(0, pct) / scaleMax) * ch;

  // Build polyline strings for Meta Anual (soft dashed Jan-Dez)
  const piMetaPath = trajectory
    .map((pt, i) => `${xForMonth(i).toFixed(1)},${yForPct(pt.piMetaPct).toFixed(1)}`)
    .join(' ');
  const paMetaPath = trajectory
    .map((pt, i) => `${xForMonth(i).toFixed(1)},${yForPct(pt.paMetaPct).toFixed(1)}`)
    .join(' ');

  // Build polyline strings for Realized (solid Jan..cutoff)
  const piRealPts = trajectory
    .filter((pt) => pt.piRealizedPct !== null)
    .map((pt) => ({
      idx: pt.monthIndex,
      x: xForMonth(pt.monthIndex),
      y: yForPct(pt.piRealizedPct!),
    }));
  const paRealPts = trajectory
    .filter((pt) => pt.paRealizedPct !== null)
    .map((pt) => ({
      idx: pt.monthIndex,
      x: xForMonth(pt.monthIndex),
      y: yForPct(pt.paRealizedPct!),
    }));

  const piRealPath = piRealPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const paRealPath = paRealPts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // Coordinates at Cutoff & Projection anchor
  const cutoffX = xForMonth(cutoffMonthIndex);
  const projX = xForMonth(projectedMonthIndex);
  const decX = xForMonth(11);

  const piCutY = yForPct(piGauge.realizedPct);
  const paCutY = yForPct(paGauge.realizedPct);
  const piProjY = yForPct(piGauge.projectedPct);
  const paProjY = yForPct(paGauge.projectedPct);

  const hasPiLine = piGauge.metaAnual > 0 || piGauge.alreadyRealized > 0;
  const hasPaLine = paGauge.metaAnual > 0 || paGauge.alreadyRealized > 0;

  // Floating Realized badges (LEFT of cutoff line, or RIGHT if cutoff is Jan)
  const badgeH = 22;
  const realBadgeSide: 'left' | 'right' = cutoffMonthIndex === 0 ? 'right' : 'left';
  const piRealLabel = `PI ${formatPctPtBr(piGauge.realizedPct)} · ${formatCompactDoses(piGauge.alreadyRealized)}`;
  const paRealLabel = `PA ${formatPctPtBr(paGauge.realizedPct)} · ${formatCompactDoses(paGauge.alreadyRealized)}`;

  const realSlotInputs = [
    ...(hasPiLine ? [{ id: 'pi', targetY: piCutY, height: badgeH }] : []),
    ...(hasPaLine ? [{ id: 'pa', targetY: paCutY, height: badgeH }] : []),
  ];
  const realSlots = computeNonOverlappingVerticalSlots(realSlotInputs, padT + 18, y0 - 4, 6);
  const piRealSlot = realSlots.find((s) => s.id === 'pi');
  const paRealSlot = realSlots.find((s) => s.id === 'pa');

  const measureBadgeW = (text: string) => Math.max(96, Math.ceil(text.length * 6.0) + 16);
  const piRealW = measureBadgeW(piRealLabel);
  const paRealW = measureBadgeW(paRealLabel);
  const getRealBadgeX = (bw: number) =>
    realBadgeSide === 'left'
      ? Math.max(padL + 2, cutoffX - bw - 10)
      : Math.min(padL + cw - bw - 2, cutoffX + 10);

  // Floating Projected badges (RIGHT of projection line, or cleanly stacked if December closing)
  const piProjLabel = `PI ${formatPctPtBr(piGauge.projectedPct)} · ${formatCompactDoses(piGauge.projectedTotal)}`;
  const paProjLabel = `PA ${formatPctPtBr(paGauge.projectedPct)} · ${formatCompactDoses(paGauge.projectedTotal)}`;
  const piProjW = measureBadgeW(piProjLabel);
  const paProjW = measureBadgeW(paProjLabel);

  const projSlotInputs = [
    ...(hasPiLine ? [{ id: 'pi', targetY: piProjY, height: badgeH }] : []),
    ...(hasPaLine ? [{ id: 'pa', targetY: paProjY, height: badgeH }] : []),
  ];
  const projSlots = computeNonOverlappingVerticalSlots(projSlotInputs, padT + 18, y0 - 4, 6);
  const piProjSlot = projSlots.find((s) => s.id === 'pi');
  const paProjSlot = projSlots.find((s) => s.id === 'pa');

  const getProjBadgeX = (bw: number) => {
    if (isDecemberClosing) {
      // Place in right margin beside December
      return Math.min(w - bw - 4, decX + 10);
    }
    const rightSpace = w - 6 - (projX + 10);
    if (bw <= rightSpace) return projX + 10;
    return Math.max(padL + 2, projX - bw - 10);
  };

  // December Meta Anual labels (100% Meta volume) — placed in right margin when cutoff < 11
  const decMetaSlots = !isDecemberClosing
    ? computeNonOverlappingVerticalSlots(
        [
          ...(piGauge.metaAnual > 0
            ? [{ id: 'pi_meta', targetY: yForPct(100) - 10, height: 19 }]
            : []),
          ...(paGauge.metaAnual > 0
            ? [{ id: 'pa_meta', targetY: yForPct(100) + 12, height: 19 }]
            : []),
        ],
        padT + 4,
        y0 - 4,
        4,
      )
    : [];
  const piDecMetaSlot = decMetaSlots.find((s) => s.id === 'pi_meta');
  const paDecMetaSlot = decMetaSlots.find((s) => s.id === 'pa_meta');

  // Top guide badges for Cutoff & Projection lines
  const cutoffTopText = `Corte: ${report.cutoffMonthShort}`;
  const cutoffTopW = Math.max(66, Math.ceil(cutoffTopText.length * 6.0) + 14);
  const cutoffTopX = Math.max(padL, Math.min(padL + cw - cutoffTopW, cutoffX - cutoffTopW / 2));

  const projTopText = `Proj.: ${report.projectedMonthShort}`;
  const projTopW = Math.max(64, Math.ceil(projTopText.length * 6.0) + 14);
  let projTopX = Math.max(padL, Math.min(w - projTopW - 4, projX - projTopW / 2));
  if (!isDecemberClosing && projTopX < cutoffTopX + cutoffTopW + 6) {
    projTopX = cutoffTopX + cutoffTopW + 6;
  }

  // Y-axis ticks (0%, 25%, 50%, 75%, 100%, and scaleMax if > 100%)
  const yTickValues =
    scaleMax <= 100
      ? [0, 25, 50, 75, 100]
      : [0, 25, 50, 75, 100, scaleMax];

  const hovered = hoverIdx !== null && hoverIdx >= 0 && hoverIdx < 12 ? trajectory[hoverIdx] : null;
  const tooltipOnLeft = hoverIdx !== null && hoverIdx >= 6;

  const handleMouseMove = (e: MouseEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverIdx(Math.round(relX * 11));
  };

  return (
    <div
      className="relative select-none"
      data-testid="progress-trajectory-chart"
      onMouseLeave={() => setHoverIdx(null)}
    >
      {/* Chart Header + Legend */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div>
          <h4 className="text-[14px] font-bold text-[#0F172A]">
            Trajetória Anual × Meta (Jan–Dez) — Avanço (%) e Volume
          </h4>
          <p className="text-[11.5px] text-[#64748B]">
            Linha sólida até o corte ({report.cutoffMonthShort}) · tracejado destacado para{' '}
            {isDecemberClosing ? 'fechamento de Dez' : `projeção (${report.projectedMonthShort})`}{' '}
            · curva tracejada suave = Meta Anual (100%)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[#475569] font-medium">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-[3px] rounded-full bg-[#0070F3] inline-block" />
            PI (HALB) Realizado / Proj.
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-[3px] rounded-full bg-[#0F766E] inline-block" />
            PA (FERT) Realizado / Proj.
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 border-t-2 border-dashed border-slate-400 inline-block" />
            Meta Anual (Jan–Dez)
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`Trajetória anual de avanço PI e PA de Janeiro a Dezembro de ${year}`}
      >
        <defs>
          <filter id="prog-badge-shadow" x="-15%" y="-15%" width="130%" height="140%">
            <feDropShadow
              dx="0"
              dy="1.5"
              stdDeviation="1.6"
              floodColor="#0F172A"
              floodOpacity="0.14"
            />
          </filter>
        </defs>

        {/* Horizontal Gridlines & Y-axis % labels */}
        {yTickValues.map((pct) => {
          const y = yForPct(pct);
          const isHundred = pct === 100;
          return (
            <g key={pct}>
              <line
                x1={padL}
                y1={y}
                x2={padL + cw}
                y2={y}
                stroke={isHundred ? '#94A3B8' : '#E2E8F0'}
                strokeWidth={isHundred ? '1.15' : '1'}
                strokeDasharray={isHundred ? '4 3' : '3 3'}
              />
              <text
                x={padL - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize="10.5"
                fontWeight={isHundred ? '700' : '500'}
                fill={isHundred ? '#334155' : '#64748B'}
                className="tabular-nums"
              >
                {pct}%
              </text>
            </g>
          );
        })}

        {/* Soft Dashed Annual Meta Curves (Jan-Dez) for BOTH PI and PA */}
        {piGauge.metaAnual > 0 && (
          <polyline
            fill="none"
            stroke={PI_COLOR}
            strokeOpacity="0.38"
            strokeWidth="1.9"
            strokeDasharray="4 4"
            strokeLinejoin="round"
            points={piMetaPath}
          />
        )}
        {paGauge.metaAnual > 0 && (
          <polyline
            fill="none"
            stroke={PA_COLOR}
            strokeOpacity="0.4"
            strokeWidth="1.9"
            strokeDasharray="4 4"
            strokeLinejoin="round"
            points={paMetaPath}
          />
        )}

        {/* Solid Realized Lines (Jan..Cutoff) for BOTH PI and PA */}
        {hasPiLine && piRealPts.length > 1 && (
          <polyline
            fill="none"
            stroke={PI_COLOR}
            strokeWidth="2.9"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={piRealPath}
          />
        )}
        {hasPaLine && paRealPts.length > 1 && (
          <polyline
            fill="none"
            stroke={PA_COLOR}
            strokeWidth="2.9"
            strokeLinejoin="round"
            strokeLinecap="round"
            points={paRealPath}
          />
        )}

        {/* Highlighted Dashed Projection Segments (Cutoff -> Next Month, or Dec Closing step) */}
        {hasPiLine && (
          <line
            x1={cutoffX}
            y1={piCutY}
            x2={projX}
            y2={piProjY}
            stroke={PI_COLOR}
            strokeWidth="2.8"
            strokeDasharray="6 4"
            strokeLinecap="round"
          />
        )}
        {hasPaLine && (
          <line
            x1={cutoffX}
            y1={paCutY}
            x2={projX}
            y2={paProjY}
            stroke={PA_COLOR}
            strokeWidth="2.8"
            strokeDasharray="6 4"
            strokeLinecap="round"
          />
        )}

        {/* Vertical Dashed Cutoff Guide Line + Top Tag */}
        <g data-testid="trajectory-cutoff-line">
          <line
            x1={cutoffX}
            y1={padT + 14}
            x2={cutoffX}
            y2={y0}
            stroke="#475569"
            strokeWidth="1.25"
            strokeDasharray="3.5 3"
          />
          <rect
            x={cutoffTopX}
            y={padT - 6}
            width={cutoffTopW}
            height={18}
            rx="4"
            fill="#F8FAFC"
            stroke="#CBD5E1"
            strokeWidth="1"
          />
          <text
            x={cutoffTopX + cutoffTopW / 2}
            y={padT + 6.5}
            textAnchor="middle"
            fontSize="10"
            fontWeight="700"
            fill="#334155"
          >
            {cutoffTopText}
          </text>
        </g>

        {/* Vertical Dashed Projection Guide Line + Top Tag (when next month > cutoff) */}
        {!isDecemberClosing && (
          <g data-testid="trajectory-projection-line">
            <line
              x1={projX}
              y1={padT + 14}
              x2={projX}
              y2={y0}
              stroke="#64748B"
              strokeWidth="1.15"
              strokeDasharray="3 3"
            />
            <rect
              x={projTopX}
              y={padT - 6}
              width={projTopW}
              height={18}
              rx="4"
              fill="#EFF6FF"
              stroke="#BFDBFE"
              strokeWidth="1"
            />
            <text
              x={projTopX + projTopW / 2}
              y={padT + 6.5}
              textAnchor="middle"
              fontSize="10"
              fontWeight="700"
              fill="#1D4ED8"
            >
              {projTopText}
            </text>
          </g>
        )}

        {/* Cutoff Highlight Dots */}
        {hasPiLine && (
          <circle
            cx={cutoffX}
            cy={piCutY}
            r="4.8"
            fill={PI_COLOR}
            stroke="#FFFFFF"
            strokeWidth="2"
          />
        )}
        {hasPaLine && (
          <circle
            cx={cutoffX}
            cy={paCutY}
            r="4.8"
            fill={PA_COLOR}
            stroke="#FFFFFF"
            strokeWidth="2"
          />
        )}

        {/* Projection Highlight Dots (white hollow center with thick colored ring) */}
        {hasPiLine && (
          <circle
            cx={projX}
            cy={piProjY}
            r="5"
            fill="#FFFFFF"
            stroke={PI_COLOR}
            strokeWidth="2.6"
          />
        )}
        {hasPaLine && (
          <circle
            cx={projX}
            cy={paProjY}
            r="5"
            fill="#FFFFFF"
            stroke={PA_COLOR}
            strokeWidth="2.6"
          />
        )}

        {/* Floating Realized Badges (% + Volume) to the LEFT of Cutoff (non-overlapping) */}
        {piRealSlot && (
          <g filter="url(#prog-badge-shadow)" data-testid="trajectory-badge-pi-real">
            {Math.abs(piRealSlot.centerY - piCutY) > 4 && (
              <line
                x1={cutoffX}
                y1={piCutY}
                x2={
                  realBadgeSide === 'left'
                    ? getRealBadgeX(piRealW) + piRealW
                    : getRealBadgeX(piRealW)
                }
                y2={piRealSlot.centerY}
                stroke={PI_COLOR}
                strokeWidth="1.1"
                strokeOpacity="0.5"
              />
            )}
            <rect
              x={getRealBadgeX(piRealW)}
              y={piRealSlot.y}
              width={piRealW}
              height={piRealSlot.height}
              rx="5"
              fill={PI_COLOR}
            />
            <text
              x={getRealBadgeX(piRealW) + piRealW / 2}
              y={piRealSlot.centerY + 3.8}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#FFFFFF"
              className="tabular-nums"
            >
              {piRealLabel}
            </text>
          </g>
        )}

        {paRealSlot && (
          <g filter="url(#prog-badge-shadow)" data-testid="trajectory-badge-pa-real">
            {Math.abs(paRealSlot.centerY - paCutY) > 4 && (
              <line
                x1={cutoffX}
                y1={paCutY}
                x2={
                  realBadgeSide === 'left'
                    ? getRealBadgeX(paRealW) + paRealW
                    : getRealBadgeX(paRealW)
                }
                y2={paRealSlot.centerY}
                stroke={PA_COLOR}
                strokeWidth="1.1"
                strokeOpacity="0.5"
              />
            )}
            <rect
              x={getRealBadgeX(paRealW)}
              y={paRealSlot.y}
              width={paRealW}
              height={paRealSlot.height}
              rx="5"
              fill={PA_COLOR}
            />
            <text
              x={getRealBadgeX(paRealW) + paRealW / 2}
              y={paRealSlot.centerY + 3.8}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#FFFFFF"
              className="tabular-nums"
            >
              {paRealLabel}
            </text>
          </g>
        )}

        {/* Floating Projected Badges (% + Volume) to the RIGHT of Projection (non-overlapping) */}
        {piProjSlot && (
          <g filter="url(#prog-badge-shadow)" data-testid="trajectory-badge-pi-proj">
            {Math.abs(piProjSlot.centerY - piProjY) > 4 && (
              <line
                x1={projX}
                y1={piProjY}
                x2={getProjBadgeX(piProjW)}
                y2={piProjSlot.centerY}
                stroke={PI_COLOR}
                strokeWidth="1.1"
                strokeOpacity="0.55"
                strokeDasharray="2.5 2"
              />
            )}
            <rect
              x={getProjBadgeX(piProjW)}
              y={piProjSlot.y}
              width={piProjW}
              height={piProjSlot.height}
              rx="5"
              fill="#EFF6FF"
              stroke={PI_COLOR}
              strokeWidth="1.35"
            />
            <text
              x={getProjBadgeX(piProjW) + piProjW / 2}
              y={piProjSlot.centerY + 3.8}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#0052B4"
              className="tabular-nums"
            >
              {piProjLabel}
            </text>
          </g>
        )}

        {paProjSlot && (
          <g filter="url(#prog-badge-shadow)" data-testid="trajectory-badge-pa-proj">
            {Math.abs(paProjSlot.centerY - paProjY) > 4 && (
              <line
                x1={projX}
                y1={paProjY}
                x2={getProjBadgeX(paProjW)}
                y2={paProjSlot.centerY}
                stroke={PA_COLOR}
                strokeWidth="1.1"
                strokeOpacity="0.55"
                strokeDasharray="2.5 2"
              />
            )}
            <rect
              x={getProjBadgeX(paProjW)}
              y={paProjSlot.y}
              width={paProjW}
              height={paProjSlot.height}
              rx="5"
              fill="#F0FDFA"
              stroke={PA_COLOR}
              strokeWidth="1.35"
            />
            <text
              x={getProjBadgeX(paProjW) + paProjW / 2}
              y={paProjSlot.centerY + 3.8}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="700"
              fill="#115E59"
              className="tabular-nums"
            >
              {paProjLabel}
            </text>
          </g>
        )}

        {/* December 100% Meta Anual End Labels (PI & PA volume at 100%) */}
        {!isDecemberClosing && piDecMetaSlot && (
          <g>
            <circle cx={decX} cy={yForPct(100)} r="3.2" fill={PI_COLOR} fillOpacity="0.6" />
            <text
              x={decX + 8}
              y={piDecMetaSlot.centerY + 3.5}
              textAnchor="start"
              fontSize="10"
              fontWeight="700"
              fill={PI_COLOR}
              className="tabular-nums"
            >
              PI 100% · {formatCompactDoses(piGauge.metaAnual)}
            </text>
          </g>
        )}
        {!isDecemberClosing && paDecMetaSlot && (
          <g>
            <circle cx={decX} cy={yForPct(100)} r="3.2" fill={PA_COLOR} fillOpacity="0.6" />
            <text
              x={decX + 8}
              y={paDecMetaSlot.centerY + 3.5}
              textAnchor="start"
              fontSize="10"
              fontWeight="700"
              fill={PA_COLOR}
              className="tabular-nums"
            >
              PA 100% · {formatCompactDoses(paGauge.metaAnual)}
            </text>
          </g>
        )}

        {/* Hover Vertical Hairline & Active Dots */}
        {hovered && hoverIdx !== null && (
          <g pointerEvents="none">
            <line
              x1={xForMonth(hoverIdx)}
              y1={padT + 14}
              x2={xForMonth(hoverIdx)}
              y2={y0}
              stroke="#94A3B8"
              strokeWidth="1.2"
              strokeDasharray="2 2"
            />
            {hovered.piRealizedPct !== null && (
              <circle
                cx={xForMonth(hoverIdx)}
                cy={yForPct(hovered.piRealizedPct)}
                r="4.5"
                fill={PI_COLOR}
                stroke="#FFFFFF"
                strokeWidth="1.6"
              />
            )}
            {hovered.paRealizedPct !== null && (
              <circle
                cx={xForMonth(hoverIdx)}
                cy={yForPct(hovered.paRealizedPct)}
                r="4.5"
                fill={PA_COLOR}
                stroke="#FFFFFF"
                strokeWidth="1.6"
              />
            )}
          </g>
        )}

        {/* Full-plot Mouse Hover Surface */}
        <rect
          x={padL}
          y={padT}
          width={cw}
          height={ch}
          fill="transparent"
          className="cursor-crosshair"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIdx(null)}
        />

        {/* X-axis 12 Months (Jan..Dez) */}
        {trajectory.map((pt, idx) => {
          const isCutoff = idx === cutoffMonthIndex;
          const isProj = !isDecemberClosing && idx === projectedMonthIndex;
          const isHovered = hoverIdx === idx;
          return (
            <text
              key={pt.monthValue}
              x={xForMonth(idx)}
              y={h - 10}
              textAnchor="middle"
              fontSize="11"
              fontWeight={isHovered || isCutoff || isProj ? '700' : '500'}
              fill={
                isHovered
                  ? '#0F172A'
                  : isCutoff
                    ? '#0F172A'
                    : isProj
                      ? '#1D4ED8'
                      : '#64748B'
              }
            >
              {pt.monthShort}
            </text>
          );
        })}
      </svg>

      {/* Complete Interactive Hover Tooltip */}
      {hovered && (
        <div
          data-testid="trajectory-hover-tooltip"
          className={`pointer-events-none absolute top-14 ${
            tooltipOnLeft ? 'left-14' : 'right-6'
          } bg-slate-900/95 text-white text-[11.5px] rounded-lg px-3.5 py-2.5 shadow-xl border border-slate-700/80 tabular-nums z-20 min-w-[260px]`}
        >
          <div className="font-semibold text-slate-100 pb-1.5 mb-1.5 border-b border-slate-700/80 flex items-center justify-between gap-3">
            <span>
              {hovered.monthFull}/{year}
            </span>
            <span className="text-[10.5px] font-medium text-slate-400">
              {hovered.monthIndex <= cutoffMonthIndex
                ? 'Realizado'
                : hovered.monthIndex === projectedMonthIndex
                  ? 'Projeção'
                  : 'Meta acumulada'}
            </span>
          </div>

          {/* PI section */}
          <div className="mb-2">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-sky-300 font-semibold">
                <span className="w-2 h-2 rounded-[2px] bg-[#0070F3] inline-block" />
                PI (HALB)
              </span>
              <span className="font-bold text-white">
                {hovered.piProjectedPct !== null
                  ? `${formatPctPtBr(hovered.piProjectedPct)} · ${formatPtBrNumber(hovered.piProjectedCum ?? 0)} doses`
                  : hovered.piRealizedPct !== null
                    ? `${formatPctPtBr(hovered.piRealizedPct)} · ${formatPtBrNumber(hovered.piRealizedCum ?? 0)} doses`
                    : '—'}
              </span>
            </div>
            {hovered.piRealizedPct !== null && hovered.piProjectedPct !== null && (
              <div className="flex items-center justify-between text-[10.5px] text-slate-300 pl-3.5 mt-0.5">
                <span>Já realizado até corte:</span>
                <span>
                  {formatPctPtBr(hovered.piRealizedPct)} ·{' '}
                  {formatPtBrNumber(hovered.piRealizedCum ?? 0)} doses
                </span>
              </div>
            )}
            <div className="flex items-center justify-between text-[10.5px] text-slate-400 pl-3.5 mt-0.5">
              <span>Meta acumulada:</span>
              <span>
                {formatPctPtBr(hovered.piMetaPct)} · {formatPtBrNumber(hovered.piMetaCum)} doses
              </span>
            </div>
          </div>

          {/* PA section */}
          <div className="pt-1.5 border-t border-slate-700/60">
            <div className="flex items-center justify-between gap-3">
              <span className="inline-flex items-center gap-1.5 text-teal-300 font-semibold">
                <span className="w-2 h-2 rounded-[2px] bg-[#0F766E] inline-block" />
                PA (FERT)
              </span>
              <span className="font-bold text-white">
                {hovered.paProjectedPct !== null
                  ? `${formatPctPtBr(hovered.paProjectedPct)} · ${formatPtBrNumber(hovered.paProjectedCum ?? 0)} doses`
                  : hovered.paRealizedPct !== null
                    ? `${formatPctPtBr(hovered.paRealizedPct)} · ${formatPtBrNumber(hovered.paRealizedCum ?? 0)} doses`
                    : '—'}
              </span>
            </div>
            {hovered.paRealizedPct !== null && hovered.paProjectedPct !== null && (
              <div className="flex items-center justify-between text-[10.5px] text-slate-300 pl-3.5 mt-0.5">
                <span>Já realizado até corte:</span>
                <span>
                  {formatPctPtBr(hovered.paRealizedPct)} ·{' '}
                  {formatPtBrNumber(hovered.paRealizedCum ?? 0)} doses
                </span>
              </div>
            )}
            <div className="flex items-center justify-between text-[10.5px] text-slate-400 pl-3.5 mt-0.5">
              <span>Meta acumulada:</span>
              <span>
                {formatPctPtBr(hovered.paMetaPct)} · {formatPtBrNumber(hovered.paMetaCum)} doses
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
