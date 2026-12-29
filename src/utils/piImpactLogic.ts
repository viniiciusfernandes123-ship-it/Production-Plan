import type { PlanRow } from '../types/plan';

export type BioreactorScaleKey = '100L' | '500L' | '5000L' | '3000L';

export interface BioreactorOptionDef {
  value: string;
  code: string;
  scale: BioreactorScaleKey;
  nominalLiters: number;
  groupLabel: string;
  isPriorScale: boolean;
  isSucroseTank: boolean;
}

export const SOLUCAO_SACAROSE_LABEL = 'Solução de Sacarose';

/**
 * 16 opções oficiais de Biorreator / Escala impactada.
 */
export const BIOREACTOR_DEFINITIONS: readonly BioreactorOptionDef[] = [
  // 100L (Escala anterior)
  { value: 'BIO-01 (100L)', code: 'BIO-01', scale: '100L', nominalLiters: 100, groupLabel: '100L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-02 (100L)', code: 'BIO-02', scale: '100L', nominalLiters: 100, groupLabel: '100L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-03 (100L)', code: 'BIO-03', scale: '100L', nominalLiters: 100, groupLabel: '100L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-04 (100L)', code: 'BIO-04', scale: '100L', nominalLiters: 100, groupLabel: '100L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-05 (100L)', code: 'BIO-05', scale: '100L', nominalLiters: 100, groupLabel: '100L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  // 500L (Escala anterior)
  { value: 'BIO-06 (500L)', code: 'BIO-06', scale: '500L', nominalLiters: 500, groupLabel: '500L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-07 (500L)', code: 'BIO-07', scale: '500L', nominalLiters: 500, groupLabel: '500L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-08 (500L)', code: 'BIO-08', scale: '500L', nominalLiters: 500, groupLabel: '500L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-09 (500L)', code: 'BIO-09', scale: '500L', nominalLiters: 500, groupLabel: '500L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  { value: 'BIO-10 (500L)', code: 'BIO-10', scale: '500L', nominalLiters: 500, groupLabel: '500L (Escala anterior)', isPriorScale: true, isSucroseTank: false },
  // 5000L (Escala produtiva)
  { value: 'BIO-11 (5000L)', code: 'BIO-11', scale: '5000L', nominalLiters: 5000, groupLabel: '5000L (Produção)', isPriorScale: false, isSucroseTank: false },
  { value: 'BIO-12 (5000L)', code: 'BIO-12', scale: '5000L', nominalLiters: 5000, groupLabel: '5000L (Produção)', isPriorScale: false, isSucroseTank: false },
  { value: 'BIO-13 (5000L)', code: 'BIO-13', scale: '5000L', nominalLiters: 5000, groupLabel: '5000L (Produção)', isPriorScale: false, isSucroseTank: false },
  { value: 'BIO-14 (5000L)', code: 'BIO-14', scale: '5000L', nominalLiters: 5000, groupLabel: '5000L (Produção)', isPriorScale: false, isSucroseTank: false },
  // 3000L (Solução de Sacarose)
  { value: 'BIO-15 (3000L)', code: 'BIO-15', scale: '3000L', nominalLiters: 3000, groupLabel: '3000L (Sacarose)', isPriorScale: false, isSucroseTank: true },
  { value: 'BIO-16 (3000L)', code: 'BIO-16', scale: '3000L', nominalLiters: 3000, groupLabel: '3000L (Sacarose)', isPriorScale: false, isSucroseTank: true },
] as const;

export const BIORREATOR_ALL_16_OPTIONS: string[] = BIOREACTOR_DEFINITIONS.map((b) => b.value);

export const BIOREACTOR_OPTION_GROUPS: ReadonlyArray<{
  scale: BioreactorScaleKey;
  label: string;
  options: BioreactorOptionDef[];
}> = [
  {
    scale: '100L',
    label: '100L — Escala anterior',
    options: BIOREACTOR_DEFINITIONS.filter((b) => b.scale === '100L'),
  },
  {
    scale: '500L',
    label: '500L — Escala anterior',
    options: BIOREACTOR_DEFINITIONS.filter((b) => b.scale === '500L'),
  },
  {
    scale: '5000L',
    label: '5000L — Escala produtiva',
    options: BIOREACTOR_DEFINITIONS.filter((b) => b.scale === '5000L'),
  },
  {
    scale: '3000L',
    label: '3000L — Solução de Sacarose',
    options: BIOREACTOR_DEFINITIONS.filter((b) => b.scale === '3000L'),
  },
];

export type ImpactProductFamilyKey = 'premier' | 'dual_force' | 'soja' | 'sacarose';

/**
 * Matriz centralizada de Volume Produzido (L) por Produto × Escala do Biorreator.
 * Fácil de atualizar à medida que novas combinações (ex.: Soja ou Premier 500L) forem padronizadas.
 */
export const PRODUCED_VOLUME_MATRIX: {
  sucroseDefaultLiters: number;
  byFamilyAndScale: Partial<Record<ImpactProductFamilyKey, Partial<Record<BioreactorScaleKey, number>>>>;
  nominalByScale: Record<BioreactorScaleKey, number>;
} = {
  sucroseDefaultLiters: 1155,
  byFamilyAndScale: {
    premier: {
      '100L': 97.7,
      '5000L': 3847.7,
    },
    dual_force: {
      '100L': 97.7,
      '500L': 497.7,
      '5000L': 4497.7,
    },
    sacarose: {
      '3000L': 1155,
    },
  },
  nominalByScale: {
    '100L': 100,
    '500L': 500,
    '5000L': 5000,
    '3000L': 1155,
  },
};

export type PiImpactStatus = 'Reprovado' | 'Impactado';
export type PiImpactScaleTag = 'Escala anterior' | 'Sacarose' | null;

/**
 * Registro independente da base de Impactos PI (Gestão de Dados).
 * Permite registrar impactos/reprovações em escalas anteriores (BIO-01..BIO-10),
 * Solução de Sacarose (BIO-15/BIO-16) ou desvios avulsos em PI sem alterar
 * Planejado, Realizado ou Volume a Produzir na planilha principal.
 */
export interface PiImpactRecord {
  id: string;
  dateIso: string; // YYYY-MM-DD (data de referência para filtros de Ano/Mês/Semana)
  biorreator: string; // Obrigatório: uma das 16 opções oficiais
  produto: string; // Nome do produto ou "Solução de Sacarose"
  associatedProduct: string; // Opcional: produto associado quando produto === "Solução de Sacarose"
  volumeLitros: number; // Volume em litros (> 0, suporta decimais)
  volumeDoses: number; // Opcional: 0 quando vazio / não mapeado em doses
  tipoPerda: string; // Ex.: Contaminação / Desvio CQ, Reprovação de qualidade, etc.
  status: PiImpactStatus;
  lotePi: string; // Opcional
  ordemPi: string; // Opcional
  comentarios: string; // Opcional
  createdAtMs?: number;
  updatedAtMs?: number;
  updatedByEmail?: string;
}

export interface PiImpactDraftInput {
  dateIso: string;
  biorreator: string;
  produto: string;
  associatedProduct?: string;
  volumeLitrosRaw: string | number;
  volumeDosesRaw?: string | number;
  tipoPerda: string;
  status: PiImpactStatus;
  lotePi?: string;
  ordemPi?: string;
  comentarios?: string;
}

export interface PiImpactValidationResult {
  ok: boolean;
  error?: string;
  record?: Omit<PiImpactRecord, 'id' | 'createdAtMs' | 'updatedAtMs' | 'updatedByEmail'>;
}

function normalizeToken(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function getBioreactorDef(biorreator: string | undefined | null): BioreactorOptionDef | null {
  const raw = (biorreator ?? '').trim();
  if (!raw) return null;
  const exact = BIOREACTOR_DEFINITIONS.find((b) => b.value === raw);
  if (exact) return exact;
  const norm = normalizeToken(raw);
  const byNorm = BIOREACTOR_DEFINITIONS.find((b) => normalizeToken(b.value) === norm);
  if (byNorm) return byNorm;
  const codeMatch = /\b(BIO[\s-]?\d{1,2})\b/i.exec(raw);
  if (codeMatch) {
    const digits = codeMatch[1].replace(/\D/g, '').padStart(2, '0');
    const canonicalCode = `BIO-${digits}`;
    return BIOREACTOR_DEFINITIONS.find((b) => b.code === canonicalCode) ?? null;
  }
  return null;
}

export function isOfficialBioreactor(biorreator: string | undefined | null): boolean {
  const raw = (biorreator ?? '').trim();
  return BIORREATOR_ALL_16_OPTIONS.includes(raw);
}

export function detectImpactProductFamily(produto: string | undefined | null): ImpactProductFamilyKey | null {
  const norm = normalizeToken(produto);
  if (!norm) return null;
  if (norm.includes('sacarose') || norm.includes('sucrose')) return 'sacarose';
  if (norm.includes('dual force') || norm.includes('dualforce')) return 'dual_force';
  if (norm.includes('premier')) return 'premier';
  if (norm.includes('soja')) return 'soja';
  return null;
}

/**
 * Sugere automaticamente o Volume (L) cruzando Produto × Escala do Biorreator:
 * - 3000L (BIO-15 / BIO-16 — Solução de Sacarose): sempre sugere 1155 L
 * - Premier: 100L -> 97.7 L | 5000L -> 3847.7 L
 * - Dual Force: 100L -> 97.7 L | 500L -> 497.7 L | 5000L -> 4497.7 L
 * - Combinações ainda não mapeadas (ex.: Soja ou Premier 500L): capacidade nominal do tanque.
 */
export function getSuggestedImpactVolumeLiters(
  biorreator: string | undefined | null,
  produto: string | undefined | null,
): number | null {
  const def = getBioreactorDef(biorreator);
  if (!def) return null;

  if (def.scale === '3000L' || def.isSucroseTank) {
    return PRODUCED_VOLUME_MATRIX.sucroseDefaultLiters;
  }

  const family = detectImpactProductFamily(produto);
  if (family) {
    const mapped = PRODUCED_VOLUME_MATRIX.byFamilyAndScale[family]?.[def.scale];
    if (typeof mapped === 'number' && Number.isFinite(mapped) && mapped > 0) {
      return mapped;
    }
  }

  return PRODUCED_VOLUME_MATRIX.nominalByScale[def.scale] ?? def.nominalLiters;
}

/**
 * Classifica a tag discreta de exibição na visão PI ("Sacarose", "Escala anterior" ou null).
 */
export function resolvePiImpactScaleTag(params: {
  biorreator?: string | null;
  produto?: string | null;
  volumeLitros: number;
  volumeDoses: number;
}): PiImpactScaleTag {
  const def = getBioreactorDef(params.biorreator);
  const family = detectImpactProductFamily(params.produto);

  if (def?.isSucroseTank || def?.scale === '3000L' || family === 'sacarose') {
    return 'Sacarose';
  }
  if (def?.isPriorScale || def?.scale === '100L' || def?.scale === '500L') {
    return 'Escala anterior';
  }
  if (params.volumeLitros > 0 && params.volumeDoses <= 0) {
    return 'Escala anterior';
  }
  return null;
}

/**
 * Determina se um item de impacto em PI deve ser exibido primariamente em Litros (L)
 * (nunca exibindo "0 doses"):
 * - Escala anterior (BIO-01..BIO-10)
 * - 3000L (Solução de Sacarose / BIO-15 / BIO-16)
 * - Qualquer registro com Volume (L) > 0 e sem Doses mapeadas (volumeDoses <= 0).
 */
export function shouldDisplayImpactPrimaryInLiters(params: {
  biorreator?: string | null;
  produto?: string | null;
  volumeLitros: number;
  volumeDoses: number;
}): boolean {
  if (params.volumeDoses <= 0 && params.volumeLitros > 0) return true;
  const tag = resolvePiImpactScaleTag(params);
  return tag !== null && params.volumeLitros > 0;
}

/**
 * Converte texto numérico flexível (aceitando ponto ou vírgula decimal, e separador de milhar pt-BR)
 * em número positivo arredondado em até 2 casas decimais.
 */
export function parseImpactDecimalLiters(raw: string | number | undefined | null): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return Math.round(raw * 100) / 100;
  }
  const str = (raw ?? '').trim();
  if (!str) return null;
  const cleaned = str.replace(/\s+/g, '');

  let normalized = cleaned;
  // pt-BR with thousand dots + decimal comma: 3.847,7 -> 3847.7
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',') && !cleaned.includes('.')) {
    normalized = cleaned.replace(',', '.');
  } else if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100) / 100;
}

export function parseImpactOptionalDoses(raw: string | number | undefined | null): number {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return Math.round(raw);
  }
  const str = (raw ?? '').trim();
  if (!str) return 0;
  const cleaned = str.replace(/\s+/g, '').replace(/\./g, '').replace(',', '.');
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) return 0;
  return Math.round(parsed);
}

export function formatInputDecimalValue(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  const rounded = Math.round(value * 100) / 100;
  return String(rounded);
}

export function validatePiImpactDraft(input: PiImpactDraftInput): PiImpactValidationResult {
  const dateIso = (input.dateIso ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) {
    return { ok: false, error: 'Informe uma data válida para o impacto em PI.' };
  }

  const rawBio = (input.biorreator ?? '').trim();
  const bioDef = getBioreactorDef(rawBio);
  if (!bioDef || !isOfficialBioreactor(bioDef.value)) {
    return {
      ok: false,
      error: 'Selecione o Biorreator / Escala impactada na lista suspensa oficial.',
    };
  }

  const rawProduto = (input.produto ?? '').trim();
  const produto = rawProduto || (bioDef.isSucroseTank ? SOLUCAO_SACAROSE_LABEL : '');
  if (!produto) {
    return {
      ok: false,
      error: 'Selecione o Produto ou identifique como "Solução de Sacarose".',
    };
  }

  const volumeLitros = parseImpactDecimalLiters(input.volumeLitrosRaw);
  if (volumeLitros === null || volumeLitros <= 0) {
    return {
      ok: false,
      error: 'Informe o Volume (L) maior que zero (ex.: 97,7 ou 1155).',
    };
  }

  const volumeDoses = parseImpactOptionalDoses(input.volumeDosesRaw);
  const status: PiImpactStatus = input.status === 'Reprovado' ? 'Reprovado' : 'Impactado';
  const tipoPerda = (input.tipoPerda ?? '').trim().slice(0, 160) || (
    status === 'Reprovado' ? 'Reprovação de qualidade' : 'Contaminação / Desvio CQ'
  );
  const associatedProduct =
    produto === SOLUCAO_SACAROSE_LABEL
      ? (input.associatedProduct ?? '').trim().slice(0, 240)
      : '';

  return {
    ok: true,
    record: {
      dateIso,
      biorreator: bioDef.value,
      produto: produto.slice(0, 240),
      associatedProduct,
      volumeLitros,
      volumeDoses,
      tipoPerda,
      status,
      lotePi: (input.lotePi ?? '').trim().slice(0, 120),
      ordemPi: (input.ordemPi ?? '').trim().slice(0, 120),
      comentarios: (input.comentarios ?? '').trim().slice(0, 2000),
    },
  };
}

export function generatePiImpactId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `piimp_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

/**
 * Identifica linhas da planilha principal (36 colunas) que possuem impacto ou reprovação em PI,
 * para exibição integrada na visão de Gestão de Dados → Impactos PI.
 */
export function hasPlanRowPiImpact(row: PlanRow): boolean {
  const statusNorm = normalizeToken(row.statusPi);
  if (statusNorm === 'envase cancelado') return false;
  if (statusNorm === 'reprovado') return true;
  const litros = parseImpactDecimalLiters(row.perdaPiLitros) ?? 0;
  const doses = parseImpactOptionalDoses(row.perdaPiDoses);
  const tipo = (row.tipoPerdaPi ?? '').trim();
  const com = normalizeToken(row.comentariosPi);
  return litros > 0 || doses > 0 || tipo.length > 0 || com.includes('impact');
}
