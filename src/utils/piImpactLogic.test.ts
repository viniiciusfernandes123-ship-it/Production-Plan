import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BIORREATOR_ALL_16_OPTIONS,
  BIOREACTOR_OPTION_GROUPS,
  PRODUCED_VOLUME_MATRIX,
  SOLUCAO_SACAROSE_LABEL,
  getSuggestedImpactVolumeLiters,
  isOfficialBioreactor,
  parseImpactDecimalLiters,
  parseImpactOptionalDoses,
  resolvePiImpactScaleTag,
  shouldDisplayImpactPrimaryInLiters,
  validatePiImpactDraft,
} from './piImpactLogic';

describe('piImpactLogic — 16 official bioreactors & volume matrix', () => {
  it('exposes exactly the 16 official bioreactor/scale options across 4 groups', () => {
    assert.equal(BIORREATOR_ALL_16_OPTIONS.length, 16);
    assert.deepEqual(BIORREATOR_ALL_16_OPTIONS, [
      'BIO-01 (100L)',
      'BIO-02 (100L)',
      'BIO-03 (100L)',
      'BIO-04 (100L)',
      'BIO-05 (100L)',
      'BIO-06 (500L)',
      'BIO-07 (500L)',
      'BIO-08 (500L)',
      'BIO-09 (500L)',
      'BIO-10 (500L)',
      'BIO-11 (5000L)',
      'BIO-12 (5000L)',
      'BIO-13 (5000L)',
      'BIO-14 (5000L)',
      'BIO-15 (3000L)',
      'BIO-16 (3000L)',
    ]);
    assert.equal(BIOREACTOR_OPTION_GROUPS.length, 4);
    assert.equal(isOfficialBioreactor('BIO-04 (100L)'), true);
    assert.equal(isOfficialBioreactor('BIO-16 (3000L)'), true);
    assert.equal(isOfficialBioreactor('BIO-99 (999L)'), false);
  });

  it('auto-suggests exact produced volumes from the Produto x Escala matrix', () => {
    // 3000L (BIO-15 / BIO-16 — Solução de Sacarose) -> 1155 L
    assert.equal(getSuggestedImpactVolumeLiters('BIO-15 (3000L)', SOLUCAO_SACAROSE_LABEL), 1155);
    assert.equal(getSuggestedImpactVolumeLiters('BIO-16 (3000L)', ''), 1155);
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-15 (3000L)', 'MASTERFIX L PREMIER (2000 ML)'),
      1155,
    );

    // Premier: 100L -> 97.7 L; 5000L -> 3847.7 L
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-01 (100L)', 'MASTERFIX L PREMIER (2000 ML)'),
      97.7,
    );
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-11 (5000L)', 'MASTERFIX L PREMIER (2000 ML)'),
      3847.7,
    );

    // Dual Force: 100L -> 97.7 L; 500L -> 497.7 L; 5000L -> 4497.7 L
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-04 (100L)', 'MASTERFIX L DUAL FORCE (2000ML)'),
      97.7,
    );
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-08 (500L)', 'MASTERFIX L DUAL FORCE (2000ML)'),
      497.7,
    );
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-12 (5000L)', 'MASTERFIX L DUAL FORCE (2000ML)'),
      4497.7,
    );

    // Unmapped combos fall back to nominal capacity (100, 500, 5000)
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-06 (500L)', 'MASTERFIX L PREMIER (2000 ML)'),
      500,
    );
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-02 (100L)', 'MASTERFIX L SOJA'),
      100,
    );
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-07 (500L)', 'MASTERFIX L SOJA'),
      500,
    );
    assert.equal(
      getSuggestedImpactVolumeLiters('BIO-13 (5000L)', 'MASTERFIX L SOJA'),
      5000,
    );
    assert.equal(PRODUCED_VOLUME_MATRIX.sucroseDefaultLiters, 1155);
  });

  it('parses decimal liters (pt-BR & dot) and optional doses cleanly', () => {
    assert.equal(parseImpactDecimalLiters('97,7'), 97.7);
    assert.equal(parseImpactDecimalLiters('97.7'), 97.7);
    assert.equal(parseImpactDecimalLiters('3.847,7'), 3847.7);
    assert.equal(parseImpactDecimalLiters('1.155'), 1155);
    assert.equal(parseImpactDecimalLiters(''), null);
    assert.equal(parseImpactOptionalDoses(''), 0);
    assert.equal(parseImpactOptionalDoses('0'), 0);
    assert.equal(parseImpactOptionalDoses('12.500'), 12500);
  });

  it('validates PI impact drafts accepting empty/0 doses for prior scales and sucrose', () => {
    const priorScale = validatePiImpactDraft({
      dateIso: '2026-04-10',
      biorreator: 'BIO-04 (100L)',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      volumeLitrosRaw: '97,7',
      volumeDosesRaw: '',
      tipoPerda: 'Contaminação / Desvio CQ',
      status: 'Impactado',
    });
    assert.equal(priorScale.ok, true);
    assert.equal(priorScale.record?.volumeLitros, 97.7);
    assert.equal(priorScale.record?.volumeDoses, 0);

    const sucrose = validatePiImpactDraft({
      dateIso: '2026-04-11',
      biorreator: 'BIO-15 (3000L)',
      produto: '',
      associatedProduct: 'MASTERFIX L PREMIER (2000 ML)',
      volumeLitrosRaw: '1155',
      volumeDosesRaw: '0',
      tipoPerda: 'Contaminação / Desvio CQ',
      status: 'Reprovado',
    });
    assert.equal(sucrose.ok, true);
    assert.equal(sucrose.record?.produto, SOLUCAO_SACAROSE_LABEL);
    assert.equal(sucrose.record?.associatedProduct, 'MASTERFIX L PREMIER (2000 ML)');
    assert.equal(sucrose.record?.volumeLitros, 1155);
    assert.equal(sucrose.record?.volumeDoses, 0);

    const missingBio = validatePiImpactDraft({
      dateIso: '2026-04-11',
      biorreator: '',
      produto: 'MASTERFIX L PREMIER (2000 ML)',
      volumeLitrosRaw: '97.7',
      tipoPerda: 'Contaminação / Desvio CQ',
      status: 'Impactado',
    });
    assert.equal(missingBio.ok, false);
  });

  it('assigns discrete scale tags and primary-liters display rules', () => {
    assert.equal(
      resolvePiImpactScaleTag({
        biorreator: 'BIO-04 (100L)',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumeLitros: 97.7,
        volumeDoses: 0,
      }),
      'Escala anterior',
    );
    assert.equal(
      resolvePiImpactScaleTag({
        biorreator: 'BIO-15 (3000L)',
        produto: SOLUCAO_SACAROSE_LABEL,
        volumeLitros: 1155,
        volumeDoses: 0,
      }),
      'Sacarose',
    );
    assert.equal(
      resolvePiImpactScaleTag({
        biorreator: 'BIO-11 (5000L)',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumeLitros: 3847.7,
        volumeDoses: 50027,
      }),
      null,
    );
    assert.equal(
      shouldDisplayImpactPrimaryInLiters({
        biorreator: 'BIO-04 (100L)',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumeLitros: 97.7,
        volumeDoses: 0,
      }),
      true,
    );
    assert.equal(
      shouldDisplayImpactPrimaryInLiters({
        biorreator: 'BIO-11 (5000L)',
        produto: 'MASTERFIX L PREMIER (2000 ML)',
        volumeLitros: 3847.7,
        volumeDoses: 50027,
      }),
      false,
    );
  });
});
