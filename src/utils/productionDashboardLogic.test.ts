import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRODUCT_CATALOG, type PlanRow } from '../types/plan';
import { computePrevisaoLiberacaoPa, createEmptyFields } from './planLogic';
import {
  computeDashboardMetrics,
  computeNonOverlappingCalloutBoxes,
  DEFAULT_DASHBOARD_FILTERS,
  extractTankCode,
  formatPtBrLiters,
  getDashboardFilterOptions,
  isReplacementRow,
  resolveRowMarket,
} from './productionDashboardLogic';
import { SOLUCAO_SACAROSE_LABEL, type PiImpactRecord } from './piImpactLogic';

function makeRow(id: string, overrides: Partial<PlanRow>): PlanRow {
  return {
    id,
    rowOrder: 0,
    updatedAtMs: 1700000000000,
    ...createEmptyFields(),
    ...overrides,
  };
}

describe('productionDashboardLogic', () => {
  it('detects Reposição strictly when detalhesPlano STARTS with Reposição/Reposicao (case-, accent-, and leading-space-insensitive)', () => {
    assert.equal(isReplacementRow({ detalhesPlano: 'Reposição' }), true);
    assert.equal(isReplacementRow({ detalhesPlano: '   reposicao   ' }), true);
    assert.equal(isReplacementRow({ detalhesPlano: 'Reposição por contaminação' }), true);
    assert.equal(isReplacementRow({ detalhesPlano: 'Reposição lote reprovado' }), true);
    assert.equal(isReplacementRow({ detalhesPlano: 'Reposição devido a desvio de qualidade' }), true);
    assert.equal(isReplacementRow({ detalhesPlano: 'REPOSIÇÃO de lote perdido' }), true);
    // Must NOT classify as Reposição when the word appears only in the middle of the comment
    assert.equal(isReplacementRow({ detalhesPlano: 'Lote de reposição por contaminação' }), false);
    assert.equal(isReplacementRow({ detalhesPlano: 'Plano regular - reposicao futura' }), false);
    assert.equal(isReplacementRow({ detalhesPlano: 'Comentário sobre Reposição anterior' }), false);
    assert.equal(isReplacementRow({ detalhesPlano: 'Plano regular safra' }), false);
    assert.equal(isReplacementRow({ detalhesPlano: '' }), false);
  });

  it('resolves market from mixedOrderMarket, product catalog skuPaVariants, and fallback', () => {
    const mixedPy = makeRow('m1', {
      produto: 'Masterfix L Premier',
      mixedOrderMarket: 'PY',
    });
    const catalogEu = makeRow('m2', {
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      skuPi: '2000269',
      skuPa: '1000660',
    });
    const fallbackBr = makeRow('m3', {
      produto: 'Masterfix L Soja',
      skuPa: '',
    });

    assert.equal(resolveRowMarket(mixedPy, PRODUCT_CATALOG), 'Paraguai (PY)');
    assert.equal(resolveRowMarket(catalogEu, PRODUCT_CATALOG), 'Europa (EU)');
    assert.equal(resolveRowMarket(fallbackBr, PRODUCT_CATALOG), 'Nacional (BR)');
  });

  it('unifies Reprovados + Impactados without double counting linked Mixed Order batches and formats liters', () => {
    const rows: PlanRow[] = [
      // Linked Mixed Order (2 rows sharing 1 PI batch & identical PI loss) -> MUST count as 1 occurrence & 2.150 L (not 4.300 L)
      makeRow('mo1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-12 (5000L)',
        ordemPi: '00090001',
        lotePi: 'L2605-08',
        dataEnvasePi: '10/05/2026',
        planoVolumePiDoses: '30000',
        perdaPiDoses: '50000',
        perdaPiLitros: '2150',
        tipoPerdaPi: 'Contaminação',
        statusPi: 'Reprovado',
        mixedOrderGroupId: 'grp_01',
        mixedOrderDestination: 'exportacao',
        mixedOrderMarket: 'PY',
      }),
      makeRow('mo2', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-12 (5000L)',
        ordemPi: '00090001',
        lotePi: 'L2605-08',
        dataEnvasePi: '10/05/2026',
        planoVolumePiDoses: '20000',
        perdaPiDoses: '50000',
        perdaPiLitros: '2150',
        tipoPerdaPi: 'Contaminação',
        statusPi: 'Reprovado',
        mixedOrderGroupId: 'grp_01',
        mixedOrderDestination: 'nacional',
        mixedOrderMarket: 'BR',
      }),
      // Separate contamination on BIO-14
      makeRow('imp1', {
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        biorreator: 'BIO-14 (5000L)',
        ordemPi: '00090002',
        lotePi: 'L2605-11',
        dataEnvasePi: '12/05/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '28200',
        perdaPiDoses: '21800',
        perdaPiLitros: '1090',
        tipoPerdaPi: 'Contaminação',
        statusPi: 'Análise CQ',
      }),
      // Non-contamination quality failure (must appear in Tipos de perda, NOT in Tanques contaminados)
      makeRow('imp2', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-11 (5000L)',
        ordemPi: '00090003',
        lotePi: 'L2605-15',
        dataEnvasePi: '14/05/2026',
        planoVolumePiDoses: '28440',
        perdaPiDoses: '28440',
        perdaPiLitros: '1772',
        tipoPerdaPi: 'Reprovação de qualidade',
        statusPi: 'Reprovado',
      }),
    ];

    const metrics = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      DEFAULT_DASHBOARD_FILTERS,
      '2026-05-20',
    );

    // Unified KPI: 50.000 + 21.800 + 28.440 = 100.240 doses; 2.150 + 1.090 + 1.772 = 5.012 L
    assert.equal(metrics.kpis.reprovadosImpactadosDoses, 100240);
    assert.equal(metrics.kpis.reprovadosImpactadosLitros, 5012);
    assert.equal(formatPtBrLiters(metrics.kpis.reprovadosImpactadosLitros), '5.012 L');

    // Distinct occurrences = 3 (NOT 4 table rows!)
    assert.equal(metrics.principalImpacts.totalOccurrences, 3);

    // Loss types ranking: Contaminação (3.240 L, 2 occ) & Reprovação de qualidade (1.772 L, 1 occ)
    const contam = metrics.principalImpacts.lossTypes.find((x) => x.label === 'Contaminação');
    const reprov = metrics.principalImpacts.lossTypes.find(
      (x) => x.label === 'Reprovação de qualidade',
    );
    assert.ok(contam);
    assert.equal(contam.liters, 3240);
    assert.equal(contam.occurrences, 2);
    assert.ok(reprov);
    assert.equal(reprov.liters, 1772);
    assert.equal(reprov.occurrences, 1);

    // Contaminated tanks: ONLY BIO-12 (2.150 L, 1 occ) and BIO-14 (1.090 L, 1 occ) — NOT BIO-11!
    assert.equal(extractTankCode('BIO-12 (5000L)'), 'BIO-12');
    assert.equal(metrics.principalImpacts.contaminatedTanks.length, 2);
    const bio12 = metrics.principalImpacts.contaminatedTanks.find((t) => t.label === 'BIO-12');
    const bio14 = metrics.principalImpacts.contaminatedTanks.find((t) => t.label === 'BIO-14');
    assert.ok(bio12);
    assert.equal(bio12.liters, 2150);
    assert.equal(bio12.occurrences, 1);
    assert.ok(bio14);
    assert.equal(bio14.liters, 1090);
    assert.equal(bio14.occurrences, 1);
  });

  it('builds Daily (current system month cumulative rising curve, DD/MM, continuous carry-forward, null after cutoff) and Annual (Jan-Dez cumulative stopping strictly at last realized month)', () => {
    const rows: PlanRow[] = [
      makeRow('jan1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/01/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '48000',
        statusPi: 'Liberado p/ Embalo',
      }),
      makeRow('mai1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '05/05/2026',
        planoVolumePiDoses: '40000',
        volumeRealizadoPiDoses: '38000',
        statusPi: 'Liberado p/ Embalo',
      }),
      makeRow('mai1b', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/05/2026',
        planoVolumePiDoses: '10000',
        volumeRealizadoPiDoses: '12000',
        statusPi: 'Liberado p/ Embalo',
      }),
      makeRow('mai2', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '25/05/2026', // future day vs reference 2026-05-15
        planoVolumePiDoses: '30000',
        volumeRealizadoPiDoses: '0',
        statusPi: 'Envase programado',
      }),
      makeRow('nov1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '12/11/2026', // future month — must NOT lock daily view away from current system month
        planoVolumePiDoses: '60000',
        volumeRealizadoPiDoses: '0',
        statusPi: 'Envase programado',
      }),
    ];

    // Even when no month filter is chosen (and Nov future rows exist), Daily MUST anchor to current system month (May 2026)!
    const metrics = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026' },
      '2026-05-15',
    );

    // Daily cumulative view for current system month (May 2026) has all 31 calendar days
    assert.equal(metrics.dailyEvolution.year, '2026');
    assert.equal(metrics.dailyEvolution.month, '05');
    assert.equal(metrics.dailyEvolution.points.length, 31);
    assert.equal(metrics.dailyEvolution.points[0].shortLabel, '01/05');
    assert.equal(metrics.dailyEvolution.points[30].shortLabel, '31/05');
    assert.equal(metrics.dailyEvolution.lastRealizedIndex, 9); // Day 10
    assert.equal(metrics.dailyEvolution.lastRealizedDateDisplay, '10/05/2026');

    // Day 1 (before first production): cumulative planned = 0, realized = 0
    assert.equal(metrics.dailyEvolution.points[0].planned, 0);
    assert.equal(metrics.dailyEvolution.points[0].realized, 0);
    // Day 5: cumulative planned = 40.000, cumulative realized = 38.000
    assert.equal(metrics.dailyEvolution.points[4].planned, 40000);
    assert.equal(metrics.dailyEvolution.points[4].realized, 38000);
    // Day 6..9 (zero-production days BEFORE cutoff): realized MUST carry forward 38.000 without dropping or breaking!
    assert.equal(metrics.dailyEvolution.points[5].planned, 40000);
    assert.equal(metrics.dailyEvolution.points[5].realized, 38000);
    assert.equal(metrics.dailyEvolution.points[8].realized, 38000);
    // Day 10 (cutoff): cumulative planned = 50.000, cumulative realized = 50.000
    assert.equal(metrics.dailyEvolution.points[9].planned, 50000);
    assert.equal(metrics.dailyEvolution.points[9].realized, 50000);
    // Day 11..31 (after cutoff): realized MUST be null, while planned continues cumulatively to 80.000!
    assert.equal(metrics.dailyEvolution.points[10].realized, null);
    assert.equal(metrics.dailyEvolution.points[24].planned, 80000);
    assert.equal(metrics.dailyEvolution.points[24].realized, null);
    assert.equal(metrics.dailyEvolution.points[30].planned, 80000);
    assert.equal(metrics.dailyEvolution.points[30].realized, null);

    // Annual view has all 12 months Jan–Dez
    assert.equal(metrics.annualEvolution.points.length, 12);
    assert.equal(metrics.annualEvolution.cutoffMonthIndex, 4); // May (index 4)
    assert.equal(metrics.annualEvolution.lastRealizedDateDisplay, '10/05/2026');
    assert.equal(metrics.annualEvolution.points[0].monthShort, 'Jan');
    assert.equal(metrics.annualEvolution.points[0].plannedCum, 50000);
    assert.equal(metrics.annualEvolution.points[0].realizedCum, 48000);
    // Feb..Apr (zero-production months before May): realizedCum carries forward 48.000
    assert.equal(metrics.annualEvolution.points[2].realizedCum, 48000);
    // May (index 4): cumPlan = 50k + 80k = 130k; cumReal = 48k + 50k = 98k
    assert.equal(metrics.annualEvolution.points[4].plannedCum, 130000);
    assert.equal(metrics.annualEvolution.points[4].realizedCum, 98000);
    // June (index 5): realizedCum = null (stops strictly at last realized month!)
    assert.equal(metrics.annualEvolution.points[5].realizedCum, null);
    // Dec (index 11): cumPlan = 190k (includes Nov future schedule!), realizedCum = null
    assert.equal(metrics.annualEvolution.points[11].plannedCum, 190000);
    assert.equal(metrics.annualEvolution.points[11].realizedCum, null);

    // Verify annual realized stops strictly at last realized month (May) even when referenceDate is later in the year (Dec)
    const laterRef = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      DEFAULT_DASHBOARD_FILTERS,
      '2026-12-29',
    );
    assert.equal(laterRef.annualEvolution.cutoffMonthIndex, 4);
    assert.equal(laterRef.annualEvolution.points[4].realizedCum, 98000);
    assert.equal(laterRef.annualEvolution.points[5].realizedCum, null);
    assert.equal(laterRef.annualEvolution.points[11].realizedCum, null);
    assert.equal(laterRef.annualEvolution.lastRealizedDateDisplay, '10/05/2026');
    // And Daily stays anchored to current system month (Dec 2026) when Mês = "Todos"
    assert.equal(laterRef.dailyEvolution.year, '2026');
    assert.equal(laterRef.dailyEvolution.month, '12');
    assert.equal(laterRef.dailyEvolution.isCurrentSystemMonth, true);
    assert.equal(laterRef.dailyEvolution.lastRealizedIndex, -1);
    assert.equal(laterRef.dailyEvolution.lastRealizedDateDisplay, null);

    // When user explicitly filters Mês = 05 while today is Dec 2026:
    // - Daily follows the explicit month filter (May 2026, isCurrentSystemMonth = false)
    // - Annual STILL keeps all 12 months (Jan..Dez) without restricting X-axis to May!
    const explicitMay = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-12-29',
    );
    assert.equal(explicitMay.dailyEvolution.year, '2026');
    assert.equal(explicitMay.dailyEvolution.month, '05');
    assert.equal(explicitMay.dailyEvolution.isCurrentSystemMonth, false);
    assert.equal(explicitMay.dailyEvolution.points.length, 31);
    assert.equal(explicitMay.dailyEvolution.lastRealizedIndex, 9);
    assert.equal(explicitMay.dailyEvolution.points[9].realized, 50000);
    assert.equal(explicitMay.dailyEvolution.points[30].planned, 80000);
    assert.equal(explicitMay.annualEvolution.points.length, 12);
    assert.equal(explicitMay.annualEvolution.points[0].monthShort, 'Jan');
    assert.equal(explicitMay.annualEvolution.points[11].monthShort, 'Dez');
    assert.equal(explicitMay.annualEvolution.points[11].plannedCum, 190000);
    assert.equal(explicitMay.annualEvolution.cutoffMonthIndex, 4);
  });

  it('classifies Próximas Liberações into Hoje, Amanhã, and Demais 5 dias for PI (existing release formula) and PA (÷20 SH)', () => {
    // Reference date: Tuesday 2026-12-29
    // For PI: check which dataEnvasePi yields release dates on 2026-12-29 (Hoje), 2026-12-30 (Amanhã), 2027-01-04 (Demais 5 dias)
    // 2026-12-18 (Fri) + 2d = Sun 20 -> Mon 21 + 7d = Mon 28
    // 2026-12-20 (Sun) + 2d = Tue 22 + 7d = Tue 29 (Hoje!)
    assert.equal(computePrevisaoLiberacaoPa('2026-12-20'), '2026-12-29');
    // 2026-12-21 (Mon) + 2d = Wed 23 + 7d = Wed 30 (Amanhã!)
    assert.equal(computePrevisaoLiberacaoPa('2026-12-21'), '2026-12-30');
    // 2026-12-24 (Thu) + 2d = Sat 26 -> Mon 28 + 7d = Mon 2027-01-04 (Demais 5 dias! offset +6)
    assert.equal(computePrevisaoLiberacaoPa('2026-12-24'), '2027-01-04');

    const rows: PlanRow[] = [
      // PI Hoje (2 rows same product -> consolidated!)
      makeRow('r1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '2026-12-20',
        previsaoLiberacaoPa: '2026-12-29',
        planoVolumePiDoses: '1000',
        planoVolumePaDoses: '1000',
        statusPi: 'Análise CQ',
        statusPa: 'Análise CQ',
      }),
      makeRow('r2', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '2026-12-20',
        previsaoLiberacaoPa: '2026-12-29',
        planoVolumePiDoses: '347',
        planoVolumePaDoses: '347',
        statusPi: 'Análise CQ',
        statusPa: 'Análise CQ',
      }),
      // Amanhã
      makeRow('r3', {
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        dataEnvasePi: '2026-12-21',
        previsaoLiberacaoPa: '2026-12-30',
        planoVolumePiDoses: '2500',
        planoVolumePaDoses: '2500',
        statusPi: 'Análise CQ',
        statusPa: 'Em linha',
      }),
      // Demais 5 dias (2027-01-04 = +6d)
      makeRow('r4', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '2026-12-24',
        previsaoLiberacaoPa: '2027-01-04',
        planoVolumePiDoses: '2000',
        planoVolumePaDoses: '2000',
        statusPi: 'Envase programado',
        statusPa: 'Envase programado',
      }),
      // Reprovado (MUST be excluded)
      makeRow('r5', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '2026-12-20',
        previsaoLiberacaoPa: '2026-12-29',
        planoVolumePiDoses: '9999',
        planoVolumePaDoses: '9999',
        statusPi: 'Reprovado',
        statusPa: 'Reprovado',
      }),
      // Cancelado (MUST be excluded)
      makeRow('r6', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '2026-12-21',
        previsaoLiberacaoPa: '2026-12-30',
        planoVolumePiDoses: '8888',
        planoVolumePaDoses: '8888',
        statusPi: 'Envase Cancelado',
        statusPa: 'Envase Cancelado',
      }),
    ];

    const piMetrics = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      DEFAULT_DASHBOARD_FILTERS,
      '2026-12-29',
    );
    assert.equal(piMetrics.upcomingReleases.buckets[0].id, 'today');
    assert.equal(piMetrics.upcomingReleases.buckets[0].rows.length, 1);
    assert.equal(piMetrics.upcomingReleases.buckets[0].rows[0].volumeDoses, 1347);
    assert.equal(piMetrics.upcomingReleases.buckets[1].id, 'tomorrow');
    assert.equal(piMetrics.upcomingReleases.buckets[1].rows[0].volumeDoses, 2500);
    assert.equal(piMetrics.upcomingReleases.buckets[2].id, 'next5');
    assert.equal(piMetrics.upcomingReleases.buckets[2].rows[0].volumeDoses, 2000);
    assert.equal(piMetrics.upcomingReleases.totalDoses, 5847);

    const paMetrics = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PA',
      DEFAULT_DASHBOARD_FILTERS,
      '2026-12-29',
    );
    assert.equal(paMetrics.upcomingReleases.totalDoses, 5847);
    assert.equal(paMetrics.upcomingReleases.totalSh, Math.round(5847 / 20));
    assert.equal(paMetrics.upcomingReleases.buckets[1].rows[0].volumeSh, 125); // 2500 / 20 = 125 SH

    // Verify filter options still work cleanly
    const opts = getDashboardFilterOptions(rows, PRODUCT_CATALOG, 'PA');
    assert.ok(opts.years.includes('2026'));
  });

  it('preserves Volume a Produzir Regular + Reposição split and reconciles with KPI 3', () => {
    const rows: PlanRow[] = [
      makeRow('v1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/05/2026',
        planoVolumePiDoses: '100000',
        volumeRealizadoPiDoses: '52182',
        detalhesPlano: 'Plano regular',
      }),
      makeRow('v2', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '12/05/2026',
        planoVolumePiDoses: '1850',
        volumeRealizadoPiDoses: '0',
        detalhesPlano: 'Reposição lote anterior',
      }),
    ];

    const metrics = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      DEFAULT_DASHBOARD_FILTERS,
      '2026-05-15',
    );

    assert.equal(metrics.volumeToProduce.items.length, 1);
    assert.equal(metrics.volumeToProduce.items[0].saldoPlano, 47818);
    assert.equal(metrics.volumeToProduce.items[0].volumeReposicao, 1850);
    assert.equal(metrics.volumeToProduce.items[0].totalAProduzir, 49668);
    assert.equal(metrics.kpis.volumeAProduzir, 49668);
    assert.equal(metrics.kpis.saldoPlanoTotal, 47818);
    assert.equal(metrics.kpis.volumeReposicaoTotal, 1850);
  });

  it('PA mode groups Planned by Previsão de liberação (PA) and Realized by Data Realizado (PA) across different months without substituting empty dates', () => {
    const rows: PlanRow[] = [
      // Planned in September (Previsão de liberação PA), Realized in October (Data Realizado PA)
      makeRow('pa_cross', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/09/2026',
        previsaoLiberacaoPa: '25/09/2026',
        dataRealizadoPa: '05/10/2026',
        planoVolumePiDoses: '60000',
        planoVolumePaDoses: '50000',
        volumePaDoses: '48000',
        statusPa: 'Finalizado',
      }),
      // Planned in Sep, Realized has volumePaDoses but EMPTY dataRealizadoPa -> MUST NOT substitute previsaoLiberacaoPa!
      makeRow('pa_no_real_date', {
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        dataEnvasePi: '05/09/2026',
        previsaoLiberacaoPa: '18/09/2026',
        dataRealizadoPa: '',
        planoVolumePaDoses: '20000',
        volumePaDoses: '15000',
        statusPa: 'Em linha',
      }),
      // EMPTY previsaoLiberacaoPa with dataEnvasePi filled -> MUST NOT substitute dataEnvasePi!
      makeRow('pa_no_plan_date', {
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        dataEnvasePi: '12/09/2026',
        previsaoLiberacaoPa: '',
        dataRealizadoPa: '20/09/2026',
        planoVolumePaDoses: '30000',
        volumePaDoses: '10000',
        statusPa: 'Em linha',
      }),
    ];

    // September 2026 filter (current month = Sep 2026)
    const sep = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PA',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '09' },
      '2026-09-28',
    );
    // Planned in Sep: 50.000 (pa_cross) + 20.000 (pa_no_real_date) = 70.000 (pa_no_plan_date excluded!)
    assert.equal(sep.kpis.planejado, 70000);
    // Realized in Sep: ONLY 10.000 (pa_no_plan_date on 20/09/2026) — pa_cross is in Oct, pa_no_real_date has empty date!
    assert.equal(sep.kpis.realizado, 10000);
    // Cumulative daily chart totals for current month (Sep) MUST reconcile 100% with KPI cards
    assert.equal(sep.dailyEvolution.points[sep.dailyEvolution.points.length - 1].planned, 70000);
    assert.equal(sep.dailyEvolution.lastRealizedIndex, 19); // 20/09
    assert.equal(sep.dailyEvolution.points[19].realized, 10000);
    assert.equal(sep.dailyEvolution.points[20].realized, null);

    // October 2026 filter (current month = Oct 2026)
    const oct = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PA',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '10' },
      '2026-10-20',
    );
    // Planned in Oct: 0; Realized in Oct: 48.000 (pa_cross on 05/10/2026)
    assert.equal(oct.kpis.planejado, 0);
    assert.equal(oct.kpis.realizado, 48000);
    assert.equal(oct.dailyEvolution.points[oct.dailyEvolution.points.length - 1].planned, 0);
    assert.equal(oct.dailyEvolution.lastRealizedIndex, 4); // 05/10
    assert.equal(oct.dailyEvolution.points[4].realized, 48000);
    assert.equal(oct.dailyEvolution.points[5].realized, null);

    // Full year 2026 filter -> Annual chart totals MUST reconcile 100% with KPI cards
    const yr = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PA',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026' },
      '2026-10-20',
    );
    assert.equal(yr.kpis.planejado, 70000);
    assert.equal(yr.kpis.realizado, 58000); // 10.000 (Sep) + 48.000 (Oct)
    assert.equal(yr.annualEvolution.points[8].plannedMonthly, 70000); // Sep
    assert.equal(yr.annualEvolution.points[8].realizedMonthly, 10000); // Sep
    assert.equal(yr.annualEvolution.points[9].plannedMonthly, 0); // Oct
    assert.equal(yr.annualEvolution.points[9].realizedMonthly, 48000); // Oct
    assert.equal(yr.annualEvolution.points[11].plannedCum, 70000);
    assert.equal(yr.annualEvolution.points[9].realizedCum, 58000);
    assert.equal(yr.annualEvolution.points[10].realizedCum, null);
    assert.equal(yr.annualEvolution.lastRealizedDateDisplay, '05/10/2026');
  });

  it('PI mode groups BOTH Planned and Realized strictly by Data de envase (PI) without substituting empty dates', () => {
    const rows: PlanRow[] = [
      makeRow('pi_1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '28/05/2026',
        previsaoLiberacaoPa: '08/06/2026',
        dataRealizadoPa: '10/06/2026',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '47000',
      }),
      makeRow('pi_empty_date', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '',
        previsaoLiberacaoPa: '28/05/2026',
        planoVolumePiDoses: '30000',
        volumeRealizadoPiDoses: '25000',
      }),
    ];

    const may = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-29',
    );
    assert.equal(may.kpis.planejado, 50000);
    assert.equal(may.kpis.realizado, 47000);
    assert.equal(may.dailyEvolution.points[27].planned, 50000);
    assert.equal(may.dailyEvolution.points[27].realized, 47000);
    assert.equal(may.dailyEvolution.points[28].realized, null);
    assert.equal(may.dailyEvolution.points[30].planned, 50000);
    assert.equal(may.dailyEvolution.lastRealizedDateDisplay, '28/05/2026');
    assert.equal(may.annualEvolution.points[4].plannedMonthly, 50000);
    assert.equal(may.annualEvolution.points[4].realizedMonthly, 47000);
  });

  it('computes Volume a Produzir strictly as MAX(RegPlan - RegReal, 0) + MAX(RepPlan - RepReal, 0) without subtracting losses or auto-converting losses into Reposição', () => {
    const rows: PlanRow[] = [
      // Regular lot with contamination loss recorded (MUST NOT be subtracted from saldo nor added to Reposição!)
      makeRow('reg1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/05/2026',
        planoVolumePiDoses: '100000',
        volumeRealizadoPiDoses: '60000',
        perdaPiDoses: '20000',
        perdaPiLitros: '1000',
        tipoPerdaPi: 'Contaminação',
        detalhesPlano: 'Lote regular (aguardando avaliação de reposição)', // "reposição" in middle -> REGULAR!
      }),
      // Explicit Reposição lot (starts with "Reposição" with leading space)
      makeRow('rep1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '12/05/2026',
        planoVolumePiDoses: '25000',
        volumeRealizadoPiDoses: '5000',
        detalhesPlano: '  Reposição por contaminação',
      }),
    ];

    const m = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-20',
    );

    // Cards Planejado & Realizado include BOTH regular + reposição
    assert.equal(m.kpis.planejado, 125000);
    assert.equal(m.kpis.realizado, 65000);
    // Reprovados + Impactados stays tracked independently
    assert.equal(m.kpis.reprovadosImpactadosDoses, 20000);
    assert.equal(m.kpis.reprovadosImpactadosLitros, 1000);
    // Volume a Produzir:
    // Regular saldo = MAX(100.000 - 60.000, 0) = 40.000 (NOT 40.000 - 20.000!)
    // Reposição saldo = MAX(25.000 - 5.000, 0) = 20.000 (NOT 20.000 + 20.000!)
    // Total = 60.000
    assert.equal(m.volumeToProduce.items[0].saldoPlano, 40000);
    assert.equal(m.volumeToProduce.items[0].volumeReposicao, 20000);
    assert.equal(m.volumeToProduce.items[0].totalAProduzir, 60000);
    assert.equal(m.volumeToProduce.totalSaldoPlano, 40000);
    assert.equal(m.volumeToProduce.totalReposicao, 20000);
    assert.equal(m.volumeToProduce.totalGeral, 60000);
    assert.equal(m.kpis.volumeAProduzir, 60000);
  });

  it('never double-counts PI batch volumes for linked Mixed Orders or unlinked duplicate PI batch rows', () => {
    const rows: PlanRow[] = [
      // Linked Mixed Order (distributed 30k + 20k = 50k planned, 25k + 15k = 40k realized)
      makeRow('link_exp', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/05/2026',
        ordemPi: '00050001',
        lotePi: 'L5001',
        planoVolumePiDoses: '30000',
        volumeRealizadoPiDoses: '25000',
        mixedOrderGroupId: 'mix_1',
        mixedOrderDestination: 'exportacao',
        mixedOrderMarket: 'PY',
      }),
      makeRow('link_nac', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/05/2026',
        ordemPi: '00050001',
        lotePi: 'L5001',
        planoVolumePiDoses: '20000',
        volumeRealizadoPiDoses: '15000',
        mixedOrderGroupId: 'mix_1',
        mixedOrderDestination: 'nacional',
        mixedOrderMarket: 'BR',
      }),
      // Unlinked legacy duplicate rows sharing same Ordem PI + Lote PI with copied full 50k/40k
      makeRow('unlinked_1', {
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        dataEnvasePi: '11/05/2026',
        ordemPi: '00050002',
        lotePi: 'L5002',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '40000',
      }),
      makeRow('unlinked_2', {
        produto: 'MASTERFIX L DUAL FORCE (2000ML)',
        dataEnvasePi: '11/05/2026',
        ordemPi: '00050002',
        lotePi: 'L5002',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '40000',
      }),
    ];

    const m = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-20',
    );
    // Total: 50k (linked) + 50k (unlinked deduped) = 100k planned; 40k + 40k = 80k realized; 20k to produce
    assert.equal(m.kpis.planejado, 100000);
    assert.equal(m.kpis.realizado, 80000);
    assert.equal(m.kpis.volumeAProduzir, 20000);
  });

  it('builds day-by-day cumulativeEvolution starting on day 1, strictly non-decreasing, stopping realized at lastRealizedIndex while continuing planned to end of period', () => {
    const rows: PlanRow[] = [
      makeRow('c1', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '03/05/2026',
        semanaPi: '18',
        planoVolumePiDoses: '30000',
        volumeRealizadoPiDoses: '28000',
      }),
      makeRow('c2', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '10/05/2026',
        semanaPi: '19',
        planoVolumePiDoses: '40000',
        volumeRealizadoPiDoses: '35000',
      }),
      makeRow('c3', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        dataEnvasePi: '24/05/2026', // future planned day with 0 realized
        semanaPi: '21',
        planoVolumePiDoses: '50000',
        volumeRealizadoPiDoses: '0',
      }),
    ];

    const m = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-15',
    );

    const cum = m.cumulativeEvolution;
    assert.equal(cum.hasAnyData, true);
    assert.equal(cum.startDateIso, '2026-05-01');
    assert.equal(cum.endDateIso, '2026-05-31');
    assert.equal(cum.points.length, 31);
    // Last day with realized production is May 10 (index 9)
    assert.equal(cum.lastRealizedIndex, 9);

    // Strictly monotonically non-decreasing across all days
    for (let i = 1; i < cum.points.length; i += 1) {
      assert.ok(
        cum.points[i].plannedCum >= cum.points[i - 1].plannedCum,
        `plannedCum must never decrease at day ${i + 1}`,
      );
      if (cum.points[i].realizedCum !== null && cum.points[i - 1].realizedCum !== null) {
        assert.ok(
          cum.points[i].realizedCum! >= cum.points[i - 1].realizedCum!,
          `realizedCum must never decrease at day ${i + 1}`,
        );
      }
    }

    // At lastRealizedIndex (May 10): Planned = 70.000, Realized = 63.000
    assert.equal(cum.points[9].dateIso, '2026-05-10');
    assert.equal(cum.points[9].plannedCum, 70000);
    assert.equal(cum.points[9].realizedCum, 63000);

    // After May 10: Realized MUST NOT be projected artificially (null), while Planned continues to 120.000
    assert.equal(cum.points[10].realizedCum, null);
    assert.equal(cum.points[23].plannedCum, 120000); // May 24
    assert.equal(cum.points[30].plannedCum, 120000); // May 31
    assert.equal(cum.points[30].realizedCum, null);

    // Exact reconciliation with KPI cards
    assert.equal(cum.points[30].plannedCum, m.kpis.planejado);
    assert.equal(cum.points[cum.lastRealizedIndex].realizedCum, m.kpis.realizado);

    // Diário view MUST ALSO be monotonically cumulative for the current system month (May 2026)
    assert.equal(m.dailyEvolution.points[2].planned, 30000);
    assert.equal(m.dailyEvolution.points[2].realized, 28000);
    assert.equal(m.dailyEvolution.points[5].realized, 28000); // continuous across 0-production gap days
    assert.equal(m.dailyEvolution.points[9].planned, 70000);
    assert.equal(m.dailyEvolution.points[9].realized, 63000);
    assert.equal(m.dailyEvolution.points[10].planned, 70000);
    assert.equal(m.dailyEvolution.points[10].realized, null); // stops cleanly after last realized date
    assert.equal(m.dailyEvolution.points[30].planned, 120000);

    // Week filter also strictly scopes cumulativeEvolution
    const week19 = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05', week: '19' },
      '2026-05-15',
    );
    assert.equal(
      week19.cumulativeEvolution.points[week19.cumulativeEvolution.points.length - 1].plannedCum,
      40000,
    );
    assert.equal(
      week19.cumulativeEvolution.points[week19.cumulativeEvolution.lastRealizedIndex].realizedCum,
      35000,
    );
  });

  it('computeNonOverlappingCalloutBoxes prevents label overlap even on identical values, plot edges, and right-edge flip', () => {
    // Identical Y values near middle of plot
    const sameMid = computeNonOverlappingCalloutBoxes({
      anchorX: 300,
      plannedY: 120,
      realizedY: 120,
      plannedValue: 50000,
      realizedValue: 50000,
      plannedText: '50.000',
      realizedText: '50.000',
      plotLeft: 62,
      plotRight: 656,
      plotTop: 26,
      plotBottom: 218,
    });
    assert.ok(sameMid.realized);
    assert.equal(sameMid.planned.side, 'right');
    assert.ok(
      sameMid.realized.y >= sameMid.planned.y + sameMid.planned.height + 5,
      'Boxes must have clear vertical gap without overlapping',
    );

    // Near right edge of chart -> must flip to left side and stay inside plot bounds
    const rightEdge = computeNonOverlappingCalloutBoxes({
      anchorX: 650,
      plannedY: 30,
      realizedY: 32,
      plannedValue: 400000,
      realizedValue: 398000,
      plannedText: '400.000',
      realizedText: '398.000',
      plotLeft: 62,
      plotRight: 656,
      plotTop: 26,
      plotBottom: 218,
    });
    assert.ok(rightEdge.realized);
    assert.equal(rightEdge.planned.side, 'left');
    assert.ok(rightEdge.planned.x + rightEdge.planned.width <= 656);
    assert.ok(rightEdge.realized.y >= rightEdge.planned.y + rightEdge.planned.height + 5);
  });

  it('merges standalone PI impacts (prior scales & sucrose) in PI mode only without altering Planejado, Realizado, or Volume a Produzir', () => {
    const rows: PlanRow[] = [
      makeRow('plan_ok', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-11 (5000L)',
        dataEnvasePi: '2026-05-10',
        previsaoLiberacaoPa: '2026-05-20',
        planoVolumePiDoses: '50027',
        volumeRealizadoPiDoses: '40000',
        statusPi: 'Liberado p/ Embalo',
      }),
      makeRow('plan_reprov', {
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        biorreator: 'BIO-12 (5000L)',
        lotePi: 'LOTE-5000',
        dataEnvasePi: '2026-05-12',
        previsaoLiberacaoPa: '2026-05-22',
        planoVolumePiDoses: '50027',
        volumeRealizadoPiDoses: '0',
        perdaPiDoses: '50027',
        perdaPiLitros: '3847.7',
        tipoPerdaPi: 'Contaminação / Desvio CQ',
        statusPi: 'Reprovado',
      }),
    ];

    const standaloneImpacts: PiImpactRecord[] = [
      {
        id: 'imp_prior_100',
        dateIso: '2026-05-14',
        biorreator: 'BIO-04 (100L)',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        associatedProduct: '',
        volumeLitros: 97.7,
        volumeDoses: 0,
        tipoPerda: 'Contaminação / Desvio CQ',
        status: 'Impactado',
        lotePi: '',
        ordemPi: '',
        comentarios: 'Desvio em inóculo 100L',
      },
      {
        id: 'imp_sucrose_3000',
        dateIso: '2026-05-15',
        biorreator: 'BIO-15 (3000L)',
        produto: SOLUCAO_SACAROSE_LABEL,
        associatedProduct: 'MASTERFIX L PREMIER (2000 ML)',
        volumeLitros: 1155,
        volumeDoses: 0,
        tipoPerda: 'Contaminação / Desvio CQ',
        status: 'Reprovado',
        lotePi: 'SAC-015',
        ordemPi: '',
        comentarios: 'Contaminação em tanque de sacarose',
      },
    ];

    const basePi = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-20',
      [],
    );
    const withImpactsPi = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-20',
      standaloneImpacts,
    );

    // Core production KPIs and curves MUST remain 100% unchanged
    assert.equal(withImpactsPi.kpis.planejado, basePi.kpis.planejado);
    assert.equal(withImpactsPi.kpis.realizado, basePi.kpis.realizado);
    assert.equal(withImpactsPi.kpis.volumeAProduzir, basePi.kpis.volumeAProduzir);
    assert.deepEqual(withImpactsPi.dailyEvolution, basePi.dailyEvolution);
    assert.deepEqual(withImpactsPi.annualEvolution, basePi.annualEvolution);
    assert.deepEqual(withImpactsPi.upcomingReleases, basePi.upcomingReleases);

    // Reprovados + Impactados KPIs reflect standalone liters + complement without doses
    assert.equal(withImpactsPi.kpis.reprovadosImpactadosDoses, 50027);
    assert.equal(withImpactsPi.kpis.reprovadosImpactadosLitros, 5100.4); // 3847.7 + 97.7 + 1155
    assert.equal(withImpactsPi.kpis.reprovadosImpactadosSemDosesLitros, 1252.7); // 97.7 + 1155
    assert.equal(formatPtBrLiters(withImpactsPi.kpis.reprovadosImpactadosSemDosesLitros), '1.252,7 L');

    // Quality items carry full bioreactor, scaleTag, and displayPrimaryInLiters
    assert.equal(withImpactsPi.principalImpacts.allItems.length, 3);
    const priorItem = withImpactsPi.principalImpacts.allItems.find((i) => i.tankCode === 'BIO-04');
    assert.ok(priorItem);
    assert.equal(priorItem.bioreactor, 'BIO-04 (100L)');
    assert.equal(priorItem.scaleTag, 'Escala anterior');
    assert.equal(priorItem.displayPrimaryInLiters, true);
    assert.equal(priorItem.volumeDoses, 0);

    const sucroseItem = withImpactsPi.principalImpacts.allItems.find((i) => i.tankCode === 'BIO-15');
    assert.ok(sucroseItem);
    assert.equal(sucroseItem.bioreactor, 'BIO-15 (3000L)');
    assert.equal(sucroseItem.scaleTag, 'Sacarose');
    assert.equal(sucroseItem.displayPrimaryInLiters, true);
    assert.equal(sucroseItem.associatedProduct, 'MASTERFIX L PREMIER (2000 ML)');

    // PA mode MUST NOT include standalone PI impacts
    const paMetrics = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PA',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05' },
      '2026-05-20',
      standaloneImpacts,
    );
    assert.equal(paMetrics.principalImpacts.allItems.length, 0);
    assert.equal(paMetrics.kpis.reprovadosImpactadosSemDosesLitros, 0);

    // Filter options expose Solução de Sacarose in PI mode and product filter isolates it
    const piFilterOpts = getDashboardFilterOptions(rows, PRODUCT_CATALOG, 'PI', standaloneImpacts);
    assert.ok(piFilterOpts.products.includes(SOLUCAO_SACAROSE_LABEL));
    const sucroseFiltered = computeDashboardMetrics(
      rows,
      PRODUCT_CATALOG,
      'PI',
      { ...DEFAULT_DASHBOARD_FILTERS, year: '2026', month: '05', product: SOLUCAO_SACAROSE_LABEL },
      '2026-05-20',
      standaloneImpacts,
    );
    assert.equal(sucroseFiltered.principalImpacts.allItems.length, 1);
    assert.equal(sucroseFiltered.kpis.reprovadosImpactadosLitros, 1155);
    assert.equal(sucroseFiltered.kpis.reprovadosImpactadosDoses, 0);
  });
});
