export type PlanFieldKey =
  | 'skuPi'
  | 'biorreator'
  | 'produto'
  | 'planoDemandaPiDoses'
  | 'planoDemandaPiSh'
  | 'planoVolumePiDoses'
  | 'planoVolumePiSache'
  | 'volumeRealizadoPiDoses'
  | 'semanaPi'
  | 'dataEnvasePi'
  | 'ordemPi'
  | 'lotePi'
  | 'maquinaEnvase'
  | 'statusPi'
  | 'skuPa'
  | 'shsRealizadosPi'
  | 'planoDemandaPaDoses'
  | 'planoVolumePaDoses'
  | 'semanaPa'
  | 'previsaoLiberacaoPa'
  | 'dataRealizadoPa'
  | 'ordemPa'
  | 'lotePa'
  | 'volumePaDoses'
  | 'volumePaSh'
  | 'volumePaL'
  | 'statusPa'
  | 'detalhesPlano'
  | 'perdaPiLitros'
  | 'perdaPiDoses'
  | 'biorreatorImpactadoPi'
  | 'tipoPerdaPi'
  | 'comentariosPi'
  | 'perdaPaLitros'
  | 'perdaPaDoses'
  | 'tipoPerdaPa'
  | 'comentariosPa';

export type PlanColumnKind = 'text' | 'code' | 'number' | 'date' | 'status' | 'longtext';

/** Subtle visual tint only for column header band (keeps one continuous horizontal table). */
export type PlanColumnTone = 'pi' | 'pa' | 'loss_pi' | 'loss_pa';

export interface PlanColumnDef {
  index: number; // 1..37
  key: PlanFieldKey;
  label: string;
  kind: PlanColumnKind;
  tone: PlanColumnTone;
  defaultWidth: number;
  maxLength: number;
  align: 'left' | 'right';
  preserveLeadingZeros?: boolean;
  suggestions?: string[];
  placeholder?: string;
}

export const DEFAULT_STATUS_PI = 'Envase programado';
export const DEFAULT_STATUS_PA = 'Envase programado';
export const DEFAULT_MAQUINA_ENVASE = 'Quality';

export const STATUS_PI_OPTIONS = [
  'Envase programado',
  'Análise CQ',
  'Liberado p/ Embalo',
  'Reprovado',
  'Envase Cancelado',
];

export const STATUS_PA_OPTIONS = [
  'Envase programado',
  'Análise CQ',
  'Reprovado',
  'Em linha',
  'Finalizado',
  'Envase Cancelado',
];

export const BIORREATOR_OPTIONS = [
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
];

export const MAQUINA_ENVASE_OPTIONS = ['Quality'];

export const TIPO_PERDA_OPTIONS = [
  'Perda de processo',
  'Quebra de frasco/sachê',
  'Falha de envase',
  'Contaminação / Desvio CQ',
  'Ajuste de máquina',
  'Amostra de controle',
  'Falta de insumo',
  'Reprocesso',
  'Outro',
];

export interface ProductSkuPaVariant {
  market: string;
  skuPa: string;
}

export interface ProductCatalogEntry {
  id: string;
  name: string;
  skuPi: string;
  skuPaNacional: string;
  skuPaVariants: ProductSkuPaVariant[];
  volumePadraoPi: string;
  sapAliases?: string[];
  isSystemDefault?: boolean;
}

export const PRODUCT_CATALOG: ProductCatalogEntry[] = [
  {
    id: 'prod_masterfix_premier',
    name: 'MASTERFIX L PREMIER (2000 ML)',
    skuPi: '2000269',
    skuPaNacional: '1000613',
    skuPaVariants: [
      { market: 'Nacional', skuPa: '1000613' },
      { market: 'Paraguai', skuPa: '1000636' },
      { market: 'Europa', skuPa: '1000660' },
    ],
    volumePadraoPi: '50027',
    sapAliases: [
      'MASTERFIX L PREMIER 2000 ML',
      'MASTERFIX L PREMIER (2000ML)',
      'MASTERFIX L PREMIER 2000ML',
    ],
    isSystemDefault: true,
  },
  {
    id: 'prod_masterfix_dual_force',
    name: 'MASTERFIX L DUAL FORCE (2000ML)',
    skuPi: '2000268',
    skuPaNacional: '1000617',
    skuPaVariants: [
      { market: 'Nacional', skuPa: '1000617' },
      { market: 'Paraguai', skuPa: '1000622' },
    ],
    volumePadraoPi: '49954',
    sapAliases: [
      'MASTERFIX L DUAL FORCE 2000ML',
      'MASTERFIX L DUAL FORCE (2000 ML)',
      'MASTERFIX L DUAL FORCE 2000 ML',
    ],
    isSystemDefault: true,
  },
];

export const DOSE_TO_SH_CONVERSIONS: Partial<Record<PlanFieldKey, PlanFieldKey>> = {
  planoDemandaPiDoses: 'planoDemandaPiSh',
  planoVolumePiDoses: 'planoVolumePiSache',
  volumeRealizadoPiDoses: 'shsRealizadosPi',
  volumePaDoses: 'volumePaSh',
};

/**
 * Exatamente as 37 colunas obrigatórias na sequência oficial especificada.
 * Os valores de maxLength correspondem exatamente a firebase-blueprint.json e firestore.rules.
 */
export const PLAN_COLUMNS: PlanColumnDef[] = [
  { index: 1, key: 'skuPi', label: 'SKU PI', kind: 'code', tone: 'pi', defaultWidth: 120, maxLength: 120, align: 'left', preserveLeadingZeros: true },
  { index: 2, key: 'biorreator', label: 'Biorreator', kind: 'text', tone: 'pi', defaultWidth: 142, maxLength: 120, align: 'left' },
  { index: 3, key: 'produto', label: 'Produto', kind: 'text', tone: 'pi', defaultWidth: 210, maxLength: 240, align: 'left' },
  { index: 4, key: 'planoDemandaPiDoses', label: 'Plano Demanda PI (Doses)', kind: 'number', tone: 'pi', defaultWidth: 165, maxLength: 64, align: 'right' },
  { index: 5, key: 'planoDemandaPiSh', label: 'Plano Demanda PI (SH)', kind: 'number', tone: 'pi', defaultWidth: 155, maxLength: 64, align: 'right' },
  { index: 6, key: 'planoVolumePiDoses', label: 'Plano Volume PI (Doses)', kind: 'number', tone: 'pi', defaultWidth: 165, maxLength: 64, align: 'right' },
  { index: 7, key: 'planoVolumePiSache', label: 'Plano Volume PI (Sachê)', kind: 'number', tone: 'pi', defaultWidth: 165, maxLength: 64, align: 'right' },
  { index: 8, key: 'volumeRealizadoPiDoses', label: 'Volume realizado PI (Doses)', kind: 'number', tone: 'pi', defaultWidth: 175, maxLength: 64, align: 'right' },
  { index: 9, key: 'semanaPi', label: 'Semana (PI)', kind: 'code', tone: 'pi', defaultWidth: 105, maxLength: 64, align: 'left', placeholder: '11' },
  { index: 10, key: 'dataEnvasePi', label: 'Data de envase (PI)', kind: 'date', tone: 'pi', defaultWidth: 145, maxLength: 32, align: 'left' },
  { index: 11, key: 'ordemPi', label: 'Ordem (PI)', kind: 'code', tone: 'pi', defaultWidth: 125, maxLength: 120, align: 'left', preserveLeadingZeros: true },
  { index: 12, key: 'lotePi', label: 'Lote (PI)', kind: 'code', tone: 'pi', defaultWidth: 125, maxLength: 120, align: 'left', preserveLeadingZeros: true },
  { index: 13, key: 'maquinaEnvase', label: 'Máquina de Envase', kind: 'text', tone: 'pi', defaultWidth: 150, maxLength: 120, align: 'left' },
  { index: 14, key: 'statusPi', label: 'Status PI', kind: 'status', tone: 'pi', defaultWidth: 175, maxLength: 80, align: 'left', suggestions: STATUS_PI_OPTIONS },
  { index: 15, key: 'skuPa', label: 'SKU PA', kind: 'code', tone: 'pa', defaultWidth: 120, maxLength: 120, align: 'left', preserveLeadingZeros: true },
  { index: 16, key: 'shsRealizadosPi', label: "SH's Realizados (PI)", kind: 'number', tone: 'pa', defaultWidth: 145, maxLength: 64, align: 'right' },
  { index: 17, key: 'planoDemandaPaDoses', label: 'Plano Demanda PA (Doses)', kind: 'number', tone: 'pa', defaultWidth: 170, maxLength: 64, align: 'right' },
  { index: 18, key: 'planoVolumePaDoses', label: 'Plano Volume PA (Doses)', kind: 'number', tone: 'pa', defaultWidth: 170, maxLength: 64, align: 'right' },
  { index: 19, key: 'semanaPa', label: 'Semana (PA)', kind: 'code', tone: 'pa', defaultWidth: 105, maxLength: 64, align: 'left', placeholder: '12' },
  { index: 20, key: 'previsaoLiberacaoPa', label: 'Previsão de liberação (PA)', kind: 'date', tone: 'pa', defaultWidth: 175, maxLength: 32, align: 'left' },
  { index: 21, key: 'dataRealizadoPa', label: 'Data Realizado (PA)', kind: 'date', tone: 'pa', defaultWidth: 150, maxLength: 32, align: 'left' },
  { index: 22, key: 'ordemPa', label: 'Ordem (PA)', kind: 'code', tone: 'pa', defaultWidth: 125, maxLength: 120, align: 'left', preserveLeadingZeros: true },
  { index: 23, key: 'lotePa', label: 'Lote (PA)', kind: 'code', tone: 'pa', defaultWidth: 125, maxLength: 120, align: 'left', preserveLeadingZeros: true },
  { index: 24, key: 'volumePaDoses', label: 'Volume PA (Doses)', kind: 'number', tone: 'pa', defaultWidth: 145, maxLength: 64, align: 'right' },
  { index: 25, key: 'volumePaSh', label: 'Volume PA (SH)', kind: 'number', tone: 'pa', defaultWidth: 130, maxLength: 64, align: 'right' },
  { index: 26, key: 'volumePaL', label: 'Volume PA (L)', kind: 'number', tone: 'pa', defaultWidth: 125, maxLength: 64, align: 'right' },
  { index: 27, key: 'statusPa', label: 'Status PA', kind: 'status', tone: 'pa', defaultWidth: 175, maxLength: 80, align: 'left', suggestions: STATUS_PA_OPTIONS },
  { index: 28, key: 'detalhesPlano', label: 'Detalhes de plano', kind: 'longtext', tone: 'pa', defaultWidth: 230, maxLength: 2000, align: 'left' },
  { index: 29, key: 'perdaPiLitros', label: 'Volumes (Litros) (PI)', kind: 'number', tone: 'loss_pi', defaultWidth: 155, maxLength: 64, align: 'right' },
  { index: 30, key: 'perdaPiDoses', label: 'Volume (Doses) (PI)', kind: 'number', tone: 'loss_pi', defaultWidth: 150, maxLength: 64, align: 'right' },
  { index: 31, key: 'biorreatorImpactadoPi', label: 'Biorreator / Escala impactada', kind: 'text', tone: 'loss_pi', defaultWidth: 195, maxLength: 120, align: 'left' },
  { index: 32, key: 'tipoPerdaPi', label: 'Tipo de perda (PI)', kind: 'text', tone: 'loss_pi', defaultWidth: 170, maxLength: 160, align: 'left', suggestions: TIPO_PERDA_OPTIONS },
  { index: 33, key: 'comentariosPi', label: 'Comentários (PI)', kind: 'longtext', tone: 'loss_pi', defaultWidth: 220, maxLength: 2000, align: 'left' },
  { index: 34, key: 'perdaPaLitros', label: 'Volumes (Litros) (PA)', kind: 'number', tone: 'loss_pa', defaultWidth: 155, maxLength: 64, align: 'right' },
  { index: 35, key: 'perdaPaDoses', label: 'Volume (Doses) (PA)', kind: 'number', tone: 'loss_pa', defaultWidth: 150, maxLength: 64, align: 'right' },
  { index: 36, key: 'tipoPerdaPa', label: 'Tipo de perda (PA)', kind: 'text', tone: 'loss_pa', defaultWidth: 170, maxLength: 160, align: 'left', suggestions: TIPO_PERDA_OPTIONS },
  { index: 37, key: 'comentariosPa', label: 'Comentários (PA)', kind: 'longtext', tone: 'loss_pa', defaultWidth: 220, maxLength: 2000, align: 'left' },
];

export const PLAN_COLUMN_KEYS: PlanFieldKey[] = PLAN_COLUMNS.map((c) => c.key);

export const PLAN_COLUMN_MAP: Record<PlanFieldKey, PlanColumnDef> = PLAN_COLUMNS.reduce(
  (acc, col) => {
    acc[col.key] = col;
    return acc;
  },
  {} as Record<PlanFieldKey, PlanColumnDef>,
);

export type PlanRowFields = Record<PlanFieldKey, string>;

export type MixedOrderDestination = 'exportacao' | 'nacional';
export type MixedOrderExportMarket = 'PY' | 'EU';
export type MixedOrderMarket = 'PY' | 'EU' | 'BR';

/**
 * Internal metadata persisted alongside PlanRow in Firestore (never exposed as visible columns).
 * Empty string values indicate an unlinked/standard row.
 */
export interface MixedOrderMetadata {
  mixedOrderGroupId?: string;
  mixedOrderDestination?: MixedOrderDestination | '';
  mixedOrderMarket?: MixedOrderMarket | '';
  mixedOrderTotalPiDoses?: string;
}

export type PlanRowUpdatePatch = Partial<PlanRowFields> & Partial<MixedOrderMetadata>;

export interface PlanRow extends PlanRowFields, MixedOrderMetadata {
  id: string;
  rowOrder: number;
  createdAtMs?: number;
  updatedAtMs?: number;
  updatedByEmail?: string;
}

export type SortDirection = 'asc' | 'desc';

export interface SortConfig {
  key: PlanFieldKey;
  direction: SortDirection;
}

export interface ColumnFilter {
  search?: string;
  selectedValues?: string[]; // when undefined, no discrete selection filter is active
}

export type ColumnFilters = Partial<Record<PlanFieldKey, ColumnFilter>>;

export type MatchKeyStrategy =
  | 'ordemPi_skuPi_skuPa'
  | 'ordemPi_lotePi'
  | 'ordemPa_lotePa'
  | 'ordemPi_only'
  | 'always_new';

export interface ImportOptions {
  matchStrategy: MatchKeyStrategy;
  overwriteWithBlanks: boolean;
}

export interface ImportPreviewItem {
  action: 'create' | 'update' | 'skip';
  defaultAction?: 'create' | 'update' | 'skip';
  existingRowId?: string;
  matchedKey?: string;
  incoming: Partial<PlanRowFields>;
  merged: PlanRowFields;
  changedFields: PlanFieldKey[];
  sourceRowIndex: number;
  isMixedOrder?: boolean;
  isDuplicateInFile?: boolean;
  validationWarnings?: string[];
}

export interface ImportPreviewSummary {
  items: ImportPreviewItem[];
  toCreate: number;
  toUpdate: number;
  toSkip: number;
  duplicateCount: number;
  mixedOrderCount: number;
  warningCount: number;
}
