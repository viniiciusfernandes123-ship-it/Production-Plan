import { ChevronDown, Pencil } from 'lucide-react';
import { formatPtBrNumber } from '../utils/productionDashboardLogic';
import {
  formatPctPtBr,
  PROGRESS_FULL_MONTHS,
  PROGRESS_SHORT_MONTHS,
  type ProductProgressStageRow,
  type ProductionProgressReport,
  type ProgressGaugeSummary,
} from '../utils/productionProgressLogic';
import { ProductionProgressTrajectoryChart } from './ProductionProgressTrajectoryChart';

interface ProductionProgressViewProps {
  report: ProductionProgressReport;
  onChangeCutoffMonth: (monthIndex: number) => void;
  onOpenProjectionModal: () => void;
}

const STATUS_TONE_CLASSES: Record<ProgressGaugeSummary['statusTone'], string> = {
  on_track: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  ahead: 'text-teal-700 bg-teal-50 border-teal-200',
  behind_warn: 'text-amber-800 bg-amber-50 border-amber-200',
  behind_alert: 'text-rose-700 bg-rose-50 border-rose-200',
  neutral: 'text-slate-600 bg-slate-100 border-slate-200',
};

function DualProgressBarSvg({
  idSuffix,
  realizedPct,
  projectedPct,
  expectedPacePct,
  color,
  height = 14,
}: {
  idSuffix: string;
  realizedPct: number;
  projectedPct: number;
  expectedPacePct: number;
  color: string;
  height?: number;
}) {
  const clampedReal = Math.max(0, Math.min(100, realizedPct));
  const clampedProj = Math.max(clampedReal, Math.min(100, projectedPct));
  const stripeW = Math.max(0, clampedProj - clampedReal);
  const clampedPace = Math.max(0, Math.min(100, expectedPacePct));
  const patternId = `stripe-${idSuffix}`;

  return (
    <svg
      viewBox={`0 0 100 ${height + 6}`}
      preserveAspectRatio="none"
      className="w-full block overflow-visible"
      height={height + 6}
      aria-hidden="true"
    >
      <defs>
        <pattern
          id={patternId}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="4" height="4" fill={color} fillOpacity="0.22" />
          <line x1="0" y1="0" x2="0" y2="4" stroke={color} strokeWidth="2.1" strokeOpacity="0.72" />
        </pattern>
      </defs>

      {/* Track */}
      <rect x="0" y="3" width="100" height={height} rx="3.5" fill="#E2E8F0" />

      {/* Solid Realized */}
      {clampedReal > 0 && (
        <rect x="0" y="3" width={clampedReal} height={height} rx="3.5" fill={color} />
      )}

      {/* Striped Projected Extension */}
      {stripeW > 0 && (
        <rect
          x={clampedReal}
          y="3"
          width={stripeW}
          height={height}
          rx={clampedReal === 0 ? '3.5' : '2'}
          fill={`url(#${patternId})`}
        />
      )}

      {/* Vertical Expected Meta Pace Tick */}
      {clampedPace > 0 && (
        <line
          x1={clampedPace}
          y1="0.5"
          x2={clampedPace}
          y2={height + 5.5}
          stroke="#0F172A"
          strokeWidth="1.2"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

function GaugeCard({ gauge }: { gauge: ProgressGaugeSummary }) {
  const accentColor = gauge.stage === 'PI' ? '#0070F3' : '#0F766E';
  const topBarClass = gauge.stage === 'PI' ? 'bg-[#0070F3]' : 'bg-[#0F766E]';
  const projectedTextClass = gauge.stage === 'PI' ? 'text-[#0070F3]' : 'text-[#0F766E]';

  return (
    <article
      className="relative bg-[#F8FAFC] border border-[#E2E8F0] rounded-xl px-4 py-3.5 overflow-hidden"
      data-testid={`progress-gauge-${gauge.stage.toLowerCase()}`}
    >
      <span className={`absolute top-0 left-0 right-0 h-[3px] ${topBarClass}`} aria-hidden="true" />

      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <div className="text-[13px] font-bold text-[#0F172A]">{gauge.title}</div>
        <span
          className={`text-[11px] font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${STATUS_TONE_CLASSES[gauge.statusTone]}`}
          data-testid={`progress-status-${gauge.stage.toLowerCase()}`}
        >
          {gauge.statusLabel}
        </span>
      </div>

      {/* Main % Realized -> % Projected headline */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
        <div className="flex items-baseline gap-1.5 tabular-nums">
          <span
            className="text-[22px] font-bold tracking-[-0.4px] text-[#0F172A]"
            data-testid={`progress-realized-pct-${gauge.stage.toLowerCase()}`}
          >
            {formatPctPtBr(gauge.realizedPct)}
          </span>
          <span className="text-sm font-semibold text-slate-400">→</span>
          <span
            className={`text-[19px] font-bold tracking-[-0.3px] ${projectedTextClass}`}
            data-testid={`progress-projected-pct-${gauge.stage.toLowerCase()}`}
          >
            {formatPctPtBr(gauge.projectedPct)}
          </span>
          <span className="text-[11px] text-[#64748B] font-medium ml-1">projetado</span>
        </div>

        <span className="text-[11px] text-[#64748B] font-medium tabular-nums">
          Ritmo esperado: <strong className="text-[#334155]">{formatPctPtBr(gauge.expectedPacePct)}</strong>
        </span>
      </div>

      {/* Dual-part Progress Bar (Solid + Striped + Vertical Expected Pace Tick) */}
      <div className="mb-3">
        <DualProgressBarSvg
          idSuffix={`gauge-${gauge.stage}`}
          realizedPct={gauge.realizedPct}
          projectedPct={gauge.projectedPct}
          expectedPacePct={gauge.expectedPacePct}
          color={accentColor}
          height={14}
        />
      </div>

      {/* Footer Metrics: Realizado | + Próx. Mês | Meta Anual */}
      <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-[#E2E8F0] tabular-nums">
        <div>
          <div className="text-[10.5px] font-medium text-[#64748B]">Já realizado</div>
          <div className="text-[13px] font-bold text-[#0F172A] mt-0.5">
            {formatPtBrNumber(gauge.alreadyRealized)}
          </div>
        </div>
        <div>
          <div className="text-[10.5px] font-medium text-[#64748B]">{gauge.incrementLabel}</div>
          <div className={`text-[13px] font-bold mt-0.5 ${projectedTextClass}`}>
            +{formatPtBrNumber(gauge.projectedIncrement)}
          </div>
          {gauge.remainingCurrentMonthReposicao > 0 && (
            <div className="text-[10px] text-amber-700 font-medium">
              incl. {formatPtBrNumber(gauge.remainingCurrentMonthReposicao)} repos.
            </div>
          )}
        </div>
        <div className="text-right">
          <div className="text-[10.5px] font-medium text-[#64748B]">Meta Anual</div>
          <div className="text-[13px] font-bold text-[#0F172A] mt-0.5">
            {formatPtBrNumber(gauge.metaAnual)}
          </div>
        </div>
      </div>
    </article>
  );
}

function ProductStageLine({
  productKey,
  row,
}: {
  productKey: string;
  row: ProductProgressStageRow;
}) {
  const isPi = row.stage === 'PI';
  const isExportPa = Boolean(row.exportMarket);
  const color = isPi ? '#0070F3' : '#0F766E';
  const tagClass = isPi
    ? 'text-[#0070F3] bg-blue-50 border-blue-200'
    : 'text-[#0F766E] bg-teal-50 border-teal-200';
  const pctClass = isPi ? 'text-[#0070F3]' : 'text-[#0F766E]';

  return (
    <div
      className="grid grid-cols-[132px_minmax(140px,1.5fr)_116px_96px_96px_100px_96px] items-center gap-3 py-1.5 text-xs tabular-nums"
      data-testid={
        isExportPa
          ? `product-stage-line-${productKey}-pa-${row.subLabel.toLowerCase()}`
          : undefined
      }
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold rounded border shrink-0 ${tagClass}`}
        >
          {row.stage}
        </span>
        <span
          className={`text-[11px] truncate ${
            isExportPa ? 'font-semibold text-[#0F766E]' : 'font-medium text-[#64748B]'
          }`}
          title={row.exportKey ?? undefined}
        >
          {row.subLabel}
        </span>
      </div>

      <div className="min-w-0">
        <DualProgressBarSvg
          idSuffix={`prod-${productKey}-${row.stage}-${row.subLabel}`}
          realizedPct={row.realizedPct}
          projectedPct={row.projectedPct}
          expectedPacePct={row.expectedPacePct}
          color={color}
          height={9}
        />
      </div>

      <div className="text-right whitespace-nowrap font-semibold">
        <span className="text-[#0F172A]">{formatPctPtBr(row.realizedPct)}</span>
        <span className="text-slate-400 mx-1">→</span>
        <span className={pctClass}>{formatPctPtBr(row.projectedPct)}</span>
      </div>

      <div className="text-right font-semibold text-[#0F172A]">
        {formatPtBrNumber(row.alreadyRealized)}
      </div>

      <div className={`text-right font-semibold ${row.projectedIncrement > 0 ? pctClass : 'text-slate-400'}`}>
        {row.projectedIncrement > 0 ? `+${formatPtBrNumber(row.projectedIncrement)}` : '0'}
      </div>

      <div className="text-right font-bold text-[#0F172A]">
        {formatPtBrNumber(row.projectedTotal)}
      </div>

      <div className="text-right font-semibold text-[#475569]">
        {formatPtBrNumber(row.metaAnual)}
      </div>
    </div>
  );
}

export function ProductionProgressView({
  report,
  onChangeCutoffMonth,
  onOpenProjectionModal,
}: ProductionProgressViewProps) {
  return (
    <section
      className="bg-white border border-[#E2E8F0] rounded-xl shadow-[0_1px_2px_rgba(15,23,42,0.03)] overflow-hidden"
      data-testid="production-progress-board"
    >
      {/* Unified Board Header */}
      <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[16px] font-bold text-[#0F172A] tracking-[-0.2px]">
            Controle de Avanço — PI (HALB) &amp; PA (FERT)
          </h3>
          <p className="text-xs text-[#64748B] mt-0.5" data-testid="progress-board-subtitle">
            {report.subtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Internal Cutoff Selector */}
          <label className="relative inline-flex items-center gap-2 bg-[#F8FAFC] border border-[#CBD5E1] rounded-lg px-3 py-1.5 text-xs hover:border-slate-400 transition-colors">
            <span className="text-[#64748B] font-medium whitespace-nowrap">Corte:</span>
            <select
              aria-label="Mês de corte do controle de avanço"
              data-testid="progress-cutoff-select"
              value={report.cutoffMonthIndex}
              onChange={(e) => onChangeCutoffMonth(Number(e.target.value))}
              className="appearance-none bg-transparent pr-5 font-semibold text-[#0F172A] focus:outline-none cursor-pointer"
            >
              {PROGRESS_FULL_MONTHS.map((label, idx) => (
                <option key={idx} value={idx}>
                  {label}
                  {report.isCurrentSystemYear && idx === report.refMonthIndex ? ' (Vigente)' : ''}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[#64748B] pointer-events-none absolute right-2.5" />
          </label>

          {/* Edit Annual Plan / Projection Button */}
          <button
            type="button"
            data-testid="open-annual-projection-btn"
            onClick={onOpenProjectionModal}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-[#CBD5E1] hover:bg-slate-50 hover:border-slate-400 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <Pencil className="w-3.5 h-3.5 text-[#0070F3]" />
            Plano / Projeção Anual
          </button>
        </div>
      </div>

      {/* Top 2 Dual Gauges Side-by-Side (NO Pulmão PI -> PA strip) */}
      <div className="px-5 py-4 grid grid-cols-1 lg:grid-cols-2 gap-4 border-b border-[#E2E8F0]">
        <GaugeCard gauge={report.piGauge} />
        <GaugeCard gauge={report.paGauge} />
      </div>

      {/* Center: Annual Trajectory Chart (Jan–Dez) */}
      <div className="px-5 py-4 border-b border-[#E2E8F0]">
        <ProductionProgressTrajectoryChart report={report} />
      </div>

      {/* Bottom Integrated Block: Avanço por Produto */}
      <div className="px-5 py-4" data-testid="progress-by-product-section">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div>
            <h4 className="text-[14px] font-bold text-[#0F172A]">Avanço por Produto</h4>
            <p className="text-[11.5px] text-[#64748B]">
              Comparativo direto PI (HALB) e PA (FERT) em doses · Corte em{' '}
              {PROGRESS_SHORT_MONTHS[report.cutoffMonthIndex]}/{report.year}
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] text-[#64748B]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-[2px] bg-[#0070F3] inline-block" />
              Realizado
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-2 rounded-[2px] bg-[#0070F3]/30 border border-[#0070F3]/60 inline-block" />
              {report.incrementColumnLabel}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-[2px] h-3 bg-[#0F172A] inline-block" />
              Ritmo esperado
            </span>
          </div>
        </div>

        {report.productCards.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            Nenhum produto encontrado para os filtros selecionados.
          </div>
        ) : (
          <div className="space-y-2.5 overflow-x-auto">
            {report.productCards.map((item, idx) => (
              <div
                key={item.produto}
                data-testid={`product-progress-card-${idx}`}
                className={`border border-[#E2E8F0] rounded-lg px-4 py-2.5 min-w-[780px] transition-opacity ${
                  item.isInactive ? 'bg-slate-50/75 opacity-60' : 'bg-white'
                }`}
              >
                {/* Single aligned header per product card */}
                <div className="grid grid-cols-[132px_minmax(140px,1.5fr)_116px_96px_96px_100px_96px] items-center gap-3 pb-1.5 mb-1 border-b border-slate-100">
                  <div
                    className="text-[12.5px] font-bold text-[#0F172A] truncate"
                    title={item.produto}
                  >
                    {item.shortName}
                  </div>
                  <div className="text-[10.5px] font-semibold text-[#64748B]">Avanço</div>
                  <div className="text-[10.5px] font-semibold text-[#64748B] text-right">%</div>
                  <div className="text-[10.5px] font-semibold text-[#64748B] text-right">
                    Já Realizado
                  </div>
                  <div className="text-[10.5px] font-semibold text-[#64748B] text-right">
                    {report.incrementColumnLabel}
                  </div>
                  <div className="text-[10.5px] font-semibold text-[#64748B] text-right">
                    {report.projectedColumnLabel}
                  </div>
                  <div className="text-[10.5px] font-semibold text-[#64748B] text-right">
                    Meta Anual
                  </div>
                </div>

                {/* Aligned stage rows: PI | HALB, PA | FERT, plus product-specific PA | PY and PA | EU */}
                <div className="divide-y divide-slate-100/80">
                  <ProductStageLine productKey={`${idx}`} row={item.pi} />
                  <ProductStageLine productKey={`${idx}`} row={item.pa} />
                  {item.exportPaRows.map((expRow) => (
                    <ProductStageLine
                      key={expRow.exportKey ?? expRow.subLabel}
                      productKey={`${idx}`}
                      row={expRow}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
