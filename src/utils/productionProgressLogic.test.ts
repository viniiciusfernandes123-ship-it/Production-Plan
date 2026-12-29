import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_CATALOG, type PlanRow } from '../types/plan';
import { createEmptyFields } from './planLogic';
import {
  computeNonOverlappingVerticalSlots,
  computeProductionProgressReport,
  containsReposicaoText,
  type AnnualProjectionYearStore,
} from './productionProgressLogic';

function makeRow(id: string, overrides: Partial<PlanRow>): PlanRow {
  return {
    id,
    rowOrder: 0,
    updatedAtMs: 1700000000000,
    ...createEmptyFields(),
    ...overrides,
  };
}

describe('productionProgressLogic (Controle de Avanço — PI & PA)', () => {
  it('identifies Reposição in Detalhes de Plano case-insensitively and accent-tolerantly', () => {
    assert.equal(containsReposicaoText('Reposição de lote'), true);
    assert.equal(containsReposicaoText('lote de reposicao urgente'), true);
    assert.equal(containsReposicaoText('REPOSIÇÃO CQ'), true);
    assert.equal(containsReposicaoText('Plano regular safra'), false);
    assert.equal(containsReposicaoText(''), false);
  });

  it('computes PI (dataEnvasePi) and PA (dataRealizadoPa) realized excluding Reprovado, revises current month without deducting Impactados, and pulls future months from base + manual annual projection', () => {
    const premier = 'MASTERFIX L PREMIER (2000 ML)';
    const dual = 'MASTERFIX L DUAL FORCE (2000ML)';

    const rows: PlanRow[] = [
      // Past month (Jan 2026): Realized PI = 50k, Realized PA = 45k
      makeRow('r_jan', {
        produto: premier,
        dataEnvasePi: '10/01/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '50000',
        statusPi: 'Liberado p/ Embalo',
        previsaoLiberacaoPa: '19/01/2026',
        dataRealizadoPa: '20/01/2026',
        planoVolumePaDoses: '50000',
        volumePaDoses: '45000',
        statusPa: 'Finalizado',
      }),
      // Past month Reprovado -> MUST be excluded from realized AND planned progress
      makeRow('r_jan_rep', {
        produto: premier,
        dataEnvasePi: '15/01/2026',
        planoVolumePiDoses: '20000',
        volumeRealizadoPiDoses: '20000',
        statusPi: 'Reprovado',
        previsaoLiberacaoPa: '25/01/2026',
        dataRealizadoPa: '25/01/2026',
        planoVolumePaDoses: '20000',
        volumePaDoses: '20000',
        statusPa: 'Reprovado',
      }),
      // Current system month (May 2026 — ref = 2026-05-15):
      // Row A: already realized (PI 40k, PA 35k) -> does NOT count in "remaining"
      makeRow('r_may_done', {
        produto: premier,
        dataEnvasePi: '05/05/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '40000',
        statusPi: 'Liberado p/ Embalo',
        previsaoLiberacaoPa: '12/05/2026',
        dataRealizadoPa: '13/05/2026',
        planoVolumePaDoses: '40000',
        volumePaDoses: '35000',
        statusPa: 'Finalizado',
      }),
      // Row B: scheduled in current month with NO realized yet AND an impact recorded (perdaPiDoses = 5000)
      // MUST count full 30.000 in remaining WITHOUT deducting impactados!
      makeRow('r_may_pending_impact', {
        produto: premier,
        dataEnvasePi: '20/05/2026',
        planoVolumePiDoses: '30000',
        volumeRealizadoPiDoses: '0',
        perdaPiDoses: '5000',
        tipoPerdaPi: 'Ajuste de máquina',
        statusPi: 'Análise CQ',
        previsaoLiberacaoPa: '28/05/2026',
        dataRealizadoPa: '',
        planoVolumePaDoses: '25000',
        volumePaDoses: '0',
        statusPa: 'Envase programado',
      }),
      // Row C: Reposição in current month with NO realized yet (10.000 doses)
      makeRow('r_may_reposicao', {
        produto: premier,
        dataEnvasePi: '22/05/2026',
        planoVolumePiDoses: '10000',
        volumeRealizadoPiDoses: '',
        statusPi: 'Envase programado',
        previsaoLiberacaoPa: '29/05/2026',
        planoVolumePaDoses: '10000',
        volumePaDoses: '',
        statusPa: 'Envase programado',
        detalhesPlano: 'Lote de reposicao por desvio anterior',
      }),
      // Row D: Reprovado in current month without realized -> MUST be excluded from remaining!
      makeRow('r_may_reprov', {
        produto: premier,
        dataEnvasePi: '24/05/2026',
        planoVolumePiDoses: '15000',
        volumeRealizadoPiDoses: '0',
        statusPi: 'Reprovado',
      }),
      // Next month (Jun 2026): detailed plan already in base (PI 60k, PA 55k)
      makeRow('r_jun_base', {
        produto: premier,
        dataEnvasePi: '10/06/2026',
        planoVolumePiDoses: '60000',
        statusPi: 'Envase programado',
        previsaoLiberacaoPa: '18/06/2026',
        planoVolumePaDoses: '55000',
        statusPa: 'Envase programado',
      }),
    ];

    // Manual Annual Projection for future months without detailed base plan (Jul & Ago)
    const projectionStore: AnnualProjectionYearStore = {
      year: '2026',
      PI: {
        [premier]: [null, null, null, null, null, null, 100000, 100000, null, null, null, null],
      },
      PA: {
        [premier]: [null, null, null, null, null, null, 90000, 90000, null, null, null, null],
      },
    };

    const report = computeProductionProgressReport({
      rows,
      products: PRODUCT_CATALOG,
      filters: { year: '', product: '', market: '' },
      projectionStore,
      referenceDateIso: '2026-05-15',
    });

    // Defaults to current system year (2026) and current system month (May = index 4)
    assert.equal(report.year, '2026');
    assert.equal(report.cutoffMonthIndex, 4);
    assert.equal(report.projectedMonthIndex, 5); // Jun
    assert.equal(report.trajectory.length, 12);

    // PI checks:
    // Already realized up to May: 50k (Jan) + 40k (May) = 90k (Reprovado 20k excluded!)
    assert.equal(report.piGauge.alreadyRealized, 90000);
    // Current month remaining (May): 30k (impacted not deducted!) + 10k (reposição) = 40k (reprovado 15k excluded!)
    assert.equal(report.piGauge.remainingCurrentMonth, 40000);
    assert.equal(report.piGauge.remainingCurrentMonthReposicao, 10000);
    // Next month (Jun): 60k pulled automatically from base!
    assert.equal(report.piGauge.nextMonthProjected, 60000);
    assert.equal(report.piGauge.projectedIncrement, 100000); // 40k + 60k
    assert.equal(report.piGauge.projectedTotal, 190000); // 90k + 100k
    // Meta Anual PI = 50k (Jan) + 80k (May revised = 40k real + 40k rem) + 60k (Jun base) + 100k (Jul manual) + 100k (Ago manual) = 390k
    assert.equal(report.piGauge.metaAnual, 390000);
    assert.equal(Math.round(report.piGauge.realizedPct * 10) / 10, 23.1); // 90/390
    assert.equal(Math.round(report.piGauge.projectedPct * 10) / 10, 48.7); // 190/390
    // Expected meta pace up to Jun = (50 + 80 + 60) / 390 = 190 / 390 = 48.7% -> "No alvo da meta"!
    assert.equal(report.piGauge.statusLabel, 'No alvo da meta');
    assert.equal(report.piGauge.statusTone, 'on_track');

    // PA checks:
    // Already realized up to May: 45k (Jan) + 35k (May) = 80k
    assert.equal(report.paGauge.alreadyRealized, 80000);
    // Remaining May PA: 25k + 10k = 35k (incl. 10k reposição)
    assert.equal(report.paGauge.remainingCurrentMonth, 35000);
    assert.equal(report.paGauge.remainingCurrentMonthReposicao, 10000);
    // Next month Jun PA: 55k from base
    assert.equal(report.paGauge.nextMonthProjected, 55000);
    assert.equal(report.paGauge.projectedTotal, 170000); // 80k + 90k
    // Meta Anual PA = 50k (Jan) + 70k (May revised = 35k + 35k) + 55k (Jun) + 90k (Jul) + 90k (Ago) = 355k
    assert.equal(report.paGauge.metaAnual, 355000);

    // Product cards: Premier is active (first), Dual Force is 0% -> 0% (inactive, sorted last)
    assert.equal(report.productCards.length, 2);
    assert.equal(report.productCards[0].produto, premier);
    assert.equal(report.productCards[0].isInactive, false);
    assert.equal(report.productCards[1].produto, dual);
    assert.equal(report.productCards[1].isInactive, true);

    // Trajectory always has 12 months; realized stops at cutoff (index 4), projection at index 5
    assert.equal(report.trajectory[4].piRealizedCum, 90000);
    assert.equal(report.trajectory[5].piRealizedCum, null);
    assert.equal(report.trajectory[5].piProjectedCum, 190000);
    assert.equal(report.trajectory[11].piMetaCum, 390000);
    assert.equal(Math.round(report.trajectory[11].piMetaPct), 100);
  });

  it('handles December closing cleanly (cutoff = index 11) and filters dynamically by Product & Market', () => {
    const premier = 'MASTERFIX L PREMIER (2000 ML)';
    const dual = 'MASTERFIX L DUAL FORCE (2000ML)';

    const rows: PlanRow[] = [
      makeRow('dec_py', {
        produto: premier,
        dataEnvasePi: '10/12/2026',
        planoVolumePiDoses: '60000',
        volumeRealizadoPiDoses: '60000',
        mixedOrderMarket: 'PY',
        previsaoLiberacaoPa: '18/12/2026',
        dataRealizadoPa: '18/12/2026',
        planoVolumePaDoses: '60000',
        volumePaDoses: '58000',
      }),
      makeRow('dec_py_rem', {
        produto: premier,
        dataEnvasePi: '30/12/2026',
        planoVolumePiDoses: '40000',
        volumeRealizadoPiDoses: '0',
        mixedOrderMarket: 'PY',
        previsaoLiberacaoPa: '31/12/2026',
        planoVolumePaDoses: '40000',
        volumePaDoses: '0',
      }),
      makeRow('dec_br', {
        produto: dual,
        dataEnvasePi: '12/12/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '50000',
        mixedOrderMarket: 'BR',
      }),
    ];

    // Filter strictly by Market = Paraguai (PY) on reference date 2026-12-29
    const pyReport = computeProductionProgressReport({
      rows,
      products: PRODUCT_CATALOG,
      filters: { year: '2026', product: '', market: 'Paraguai (PY)' },
      projectionStore: null,
      referenceDateIso: '2026-12-29',
    });

    assert.equal(pyReport.isDecemberClosing, true);
    assert.equal(pyReport.cutoffMonthIndex, 11);
    assert.equal(pyReport.projectedMonthIndex, 11);
    assert.equal(pyReport.incrementColumnLabel, '+ Fech. Dez');
    assert.equal(pyReport.piGauge.alreadyRealized, 60000);
    assert.equal(pyReport.piGauge.projectedIncrement, 40000);
    assert.equal(pyReport.piGauge.projectedTotal, 100000);
    assert.equal(pyReport.piGauge.metaAnual, 100000);
    // Only Premier belongs to Paraguai (PY)
    assert.equal(pyReport.productCards.length, 1);
    assert.equal(pyReport.productCards[0].produto, premier);
  });

  it('computeNonOverlappingVerticalSlots prevents PI/PA floating badges from ever overlapping', () => {
    const slots = computeNonOverlappingVerticalSlots(
      [
        { id: 'pi', targetY: 140, height: 22 },
        { id: 'pa', targetY: 140, height: 22 },
      ],
      40,
      260,
      6,
    );
    assert.equal(slots.length, 2);
    assert.ok(
      slots[1].y >= slots[0].y + slots[0].height + 6,
      'Stacked badges must preserve at least 6px vertical separation',
    );

    // Near bottom boundary: must stay inside maxY without overlapping
    const bottomSlots = computeNonOverlappingVerticalSlots(
      [
        { id: 'pi', targetY: 255, height: 22 },
        { id: 'pa', targetY: 258, height: 22 },
      ],
      40,
      260,
      6,
    );
    assert.ok(bottomSlots[1].y + bottomSlots[1].height <= 260);
    assert.ok(bottomSlots[1].y >= bottomSlots[0].y + bottomSlots[0].height + 6);
  });
});
