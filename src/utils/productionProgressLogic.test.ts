import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_CATALOG, type PlanRow } from '../types/plan';
import { createEmptyFields } from './planLogic';
import {
  computeNonOverlappingVerticalSlots,
  computeProductionProgressReport,
  containsReposicaoText,
  detectExportMarketFromText,
  DUAL_FORCE_PY_KEY,
  PREMIER_EU_KEY,
  PREMIER_PY_KEY,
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

  it('detects PY and EU tokens from product text without false positives', () => {
    assert.equal(detectExportMarketFromText('MASTERFIX L PREMIER (2000 ML) PY'), 'PY');
    assert.equal(detectExportMarketFromText('MASTERFIX L DUAL FORCE (2000ML) PY'), 'PY');
    assert.equal(detectExportMarketFromText('MASTERFIX L PREMIER (2.000 ML) EU'), 'EU');
    assert.equal(detectExportMarketFromText('PRODUTO NEUTRO 2000ML'), null);
    assert.equal(detectExportMarketFromText('MASTERFIX L PREMIER (2000 ML)'), null);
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
    assert.equal(report.piGauge.alreadyRealized, 90000);
    assert.equal(report.piGauge.remainingCurrentMonth, 40000);
    assert.equal(report.piGauge.remainingCurrentMonthReposicao, 10000);
    assert.equal(report.piGauge.nextMonthProjected, 60000);
    assert.equal(report.piGauge.projectedIncrement, 100000);
    assert.equal(report.piGauge.projectedTotal, 190000);
    assert.equal(report.piGauge.metaAnual, 390000);
    assert.equal(Math.round(report.piGauge.realizedPct * 10) / 10, 23.1);
    assert.equal(Math.round(report.piGauge.projectedPct * 10) / 10, 48.7);
    assert.equal(report.piGauge.statusLabel, 'No alvo da meta');
    assert.equal(report.piGauge.statusTone, 'on_track');

    // PA checks:
    assert.equal(report.paGauge.alreadyRealized, 80000);
    assert.equal(report.paGauge.remainingCurrentMonth, 35000);
    assert.equal(report.paGauge.remainingCurrentMonthReposicao, 10000);
    assert.equal(report.paGauge.nextMonthProjected, 55000);
    assert.equal(report.paGauge.projectedTotal, 170000);
    assert.equal(report.paGauge.metaAnual, 355000);

    // Product cards: 2 parent cards (no generic Exportação cards); Premier has [PY, EU], Dual Force has [PY]
    assert.equal(report.productCards.length, 2);
    assert.equal(report.productCards[0].produto, premier);
    assert.equal(report.productCards[0].isInactive, false);
    assert.deepEqual(
      report.productCards[0].exportPaRows.map((r) => r.subLabel),
      ['PY', 'EU'],
    );
    assert.equal(report.productCards[1].produto, dual);
    assert.equal(report.productCards[1].isInactive, true);
    assert.deepEqual(
      report.productCards[1].exportPaRows.map((r) => r.subLabel),
      ['PY'],
    );

    // Trajectory always has 12 months; realized stops at cutoff (index 4), projection at index 5
    assert.equal(report.trajectory[4].piRealizedCum, 90000);
    assert.equal(report.trajectory[5].piRealizedCum, null);
    assert.equal(report.trajectory[5].piProjectedCum, 190000);
    assert.equal(report.trajectory[11].piMetaCum, 390000);
    assert.equal(Math.round(report.trajectory[11].piMetaPct), 100);
  });

  it('embeds Premier PY, Premier EU, and Dual Force PY inside their parent cards (Soja stays PI+PA only), excludes PY/EU from regular PA, and shows exact 3 lines in PA modal only', () => {
    const premier = 'MASTERFIX L PREMIER (2000 ML)';
    const dual = 'MASTERFIX L DUAL FORCE (2000ML)';
    const soja = 'MASTERFIX L SOJA';

    const rows: PlanRow[] = [
      // Soja (regular PI + PA only)
      makeRow('soja_reg', {
        produto: soja,
        dataEnvasePi: '05/04/2026',
        planoVolumePiDoses: '20000',
        volumeRealizadoPiDoses: '20000',
        previsaoLiberacaoPa: '15/04/2026',
        dataRealizadoPa: '15/04/2026',
        planoVolumePaDoses: '18000',
        volumePaDoses: '18000',
      }),
      // Premier regular (BR): PI 50k, PA 40k
      makeRow('prem_reg', {
        produto: premier,
        skuPa: '1000613',
        dataEnvasePi: '08/04/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '50000',
        previsaoLiberacaoPa: '18/04/2026',
        dataRealizadoPa: '18/04/2026',
        planoVolumePaDoses: '40000',
        volumePaDoses: '40000',
      }),
      // Premier PY via explicit product name -> PA 25k realized (Apr) + 10k remaining (May)
      makeRow('prem_py_1', {
        produto: PREMIER_PY_KEY,
        previsaoLiberacaoPa: '20/04/2026',
        dataRealizadoPa: '20/04/2026',
        planoVolumePaDoses: '25000',
        volumePaDoses: '25000',
      }),
      makeRow('prem_py_2', {
        produto: premier,
        mixedOrderMarket: 'PY',
        previsaoLiberacaoPa: '20/05/2026',
        planoVolumePaDoses: '10000',
        volumePaDoses: '0',
      }),
      // Premier EU via product name (2.000 ML) EU -> PA 20k realized (Apr)
      makeRow('prem_eu', {
        produto: PREMIER_EU_KEY,
        previsaoLiberacaoPa: '22/04/2026',
        dataRealizadoPa: '22/04/2026',
        planoVolumePaDoses: '20000',
        volumePaDoses: '20000',
      }),
      // Dual Force regular (BR): PI 30k, PA 28k
      makeRow('dual_reg', {
        produto: dual,
        skuPa: '1000617',
        dataEnvasePi: '09/04/2026',
        planoVolumePiDoses: '30000',
        volumeRealizadoPiDoses: '30000',
        previsaoLiberacaoPa: '19/04/2026',
        dataRealizadoPa: '19/04/2026',
        planoVolumePaDoses: '28000',
        volumePaDoses: '28000',
      }),
      // Dual Force PY via product name -> PA 12k realized (Apr)
      makeRow('dual_py', {
        produto: DUAL_FORCE_PY_KEY,
        previsaoLiberacaoPa: '24/04/2026',
        dataRealizadoPa: '24/04/2026',
        planoVolumePaDoses: '12000',
        volumePaDoses: '12000',
      }),
    ];

    // Manual projections in PA modal for Dual Force PY (Jun = 15k), Premier PY (Jun = 30k), Premier EU (Jun = 18k)
    // Plus legacy generic keys that MUST be ignored cleanly!
    const projectionStore: AnnualProjectionYearStore = {
      year: '2026',
      PI: {},
      PA: {
        [DUAL_FORCE_PY_KEY]: [null, null, null, null, null, 15000, null, null, null, null, null, null],
        [PREMIER_PY_KEY]: [null, null, null, null, null, 30000, null, null, null, null, null, null],
        [PREMIER_EU_KEY]: [null, null, null, null, null, 18000, null, null, null, null, null, null],
        'Exportação — PY (Paraguai)': [100000, null, null, null, null, null, null, null, null, null, null, null],
      },
    };

    const report = computeProductionProgressReport({
      rows,
      products: PRODUCT_CATALOG,
      filters: { year: '2026', product: '', market: '' },
      projectionStore,
      referenceDateIso: '2026-05-10',
    });

    // Only 3 parent cards (Premier, Dual Force, Soja) — NO generic Exportação cards and NO ghost PY/EU cards!
    assert.equal(report.productCards.length, 3);
    const byName = new Map(report.productCards.map((c) => [c.produto, c]));

    const sojaCard = byName.get(soja)!;
    const premierCard = byName.get(premier)!;
    const dualCard = byName.get(dual)!;

    // Soja: only PI | HALB and PA | FERT
    assert.equal(sojaCard.exportPaRows.length, 0);
    assert.equal(sojaCard.pi.alreadyRealized, 20000);
    assert.equal(sojaCard.pa.alreadyRealized, 18000);

    // Premier: PI | HALB (50k), PA | FERT regular (40k ONLY — PY & EU excluded!), PA | PY (25k real + 10k rem + 30k Jun = 65k), PA | EU (20k real + 18k Jun = 38k)
    assert.equal(premierCard.pi.alreadyRealized, 50000);
    assert.equal(premierCard.pa.alreadyRealized, 40000);
    assert.equal(premierCard.pa.metaAnual, 40000);
    assert.deepEqual(
      premierCard.exportPaRows.map((r) => r.subLabel),
      ['PY', 'EU'],
    );
    const premPy = premierCard.exportPaRows[0];
    const premEu = premierCard.exportPaRows[1];
    assert.equal(premPy.alreadyRealized, 25000);
    assert.equal(premPy.projectedTotal, 65000);
    assert.equal(premPy.metaAnual, 65000);
    assert.equal(premEu.alreadyRealized, 20000);
    assert.equal(premEu.projectedTotal, 38000);
    assert.equal(premEu.metaAnual, 38000);

    // Dual Force: PI | HALB (30k), PA | FERT regular (28k ONLY), PA | PY (12k real + 15k Jun = 27k)
    assert.equal(dualCard.pi.alreadyRealized, 30000);
    assert.equal(dualCard.pa.alreadyRealized, 28000);
    assert.equal(dualCard.pa.metaAnual, 28000);
    assert.deepEqual(
      dualCard.exportPaRows.map((r) => r.subLabel),
      ['PY'],
    );
    assert.equal(dualCard.exportPaRows[0].alreadyRealized, 12000);
    assert.equal(dualCard.exportPaRows[0].projectedTotal, 27000);
    assert.equal(dualCard.exportPaRows[0].metaAnual, 27000);

    // Top PA gauge sums ALL PA (Soja 18k + Premier 40k + Dual Force 28k + Premier PY 25k/65k + Premier EU 20k/38k + Dual Force PY 12k/27k)
    assert.equal(report.paGauge.alreadyRealized, 18000 + 40000 + 28000 + 25000 + 20000 + 12000);
    assert.equal(report.paGauge.metaAnual, 18000 + 40000 + 28000 + 65000 + 38000 + 27000);

    // Modal matrices:
    // PI tab: ONLY regular domestic products (Dual Force, Premier, Soja)
    const piModalShort = report.modalMatrices.PI.products.map((p) => p.shortName);
    assert.deepEqual(piModalShort, ['Dual Force', 'Premier', 'Soja']);
    // PA tab: regular domestic products + Dual Force PY, Premier PY, Premier EU (no legacy generic Exportação!)
    const paModalShort = report.modalMatrices.PA.products.map((p) => p.shortName);
    assert.deepEqual(paModalShort, [
      'Dual Force',
      'Premier',
      'Soja',
      'Dual Force PY',
      'Premier PY',
      'Premier EU',
    ]);
    assert.equal(report.modalMatrices.PA.grandTotalMeta, report.paGauge.metaAnual);
  });

  it('handles December closing cleanly (cutoff = index 11) and filters dynamically by Product', () => {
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

    // Filter strictly by Product = Premier on reference date 2026-12-29
    const premierReport = computeProductionProgressReport({
      rows,
      products: PRODUCT_CATALOG,
      filters: { year: '2026', product: premier, market: '' },
      projectionStore: null,
      referenceDateIso: '2026-12-29',
    });

    assert.equal(premierReport.isDecemberClosing, true);
    assert.equal(premierReport.cutoffMonthIndex, 11);
    assert.equal(premierReport.projectedMonthIndex, 11);
    assert.equal(premierReport.incrementColumnLabel, '+ Fech. Dez');
    assert.equal(premierReport.piGauge.alreadyRealized, 60000);
    assert.equal(premierReport.piGauge.projectedIncrement, 40000);
    assert.equal(premierReport.piGauge.projectedTotal, 100000);
    assert.equal(premierReport.piGauge.metaAnual, 100000);
    // PA gauge captures Premier's PY PA rows (58k realized + 40k remaining = 98k)
    assert.equal(premierReport.paGauge.alreadyRealized, 58000);
    assert.equal(premierReport.paGauge.projectedIncrement, 40000);
    assert.equal(premierReport.paGauge.projectedTotal, 98000);
    // Single Premier card embeds PA | PY (58k real, 98k proj) and PA | EU (0)
    assert.equal(premierReport.productCards.length, 1);
    assert.equal(premierReport.productCards[0].produto, premier);
    assert.equal(premierReport.productCards[0].pa.alreadyRealized, 0);
    assert.equal(premierReport.productCards[0].exportPaRows[0].subLabel, 'PY');
    assert.equal(premierReport.productCards[0].exportPaRows[0].alreadyRealized, 58000);
    assert.equal(premierReport.productCards[0].exportPaRows[0].projectedTotal, 98000);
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
