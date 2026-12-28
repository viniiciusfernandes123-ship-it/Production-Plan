export type SapPaFieldKey =
  | 'ordem'
  | 'lote'
  | 'material'
  | 'textoBreve'
  | 'quantidadeOrdem'
  | 'qtdFornecida'
  | 'unidadeMedida'
  | 'dataRealFim';

export interface SapPaRawRow {
  sourceRowNumber: number; // 1-based Excel row number
  ordem: string;
  lote: string;
  material: string;
  textoBreve: string;
  quantidadeOrdem: string; // referência apenas — nunca utilizado nos cálculos
  qtdFornecida: string;
  qtdFornecidaCellType?: 'n' | 's' | 'other';
  qtdFornecidaNumeric?: number;
  unidadeMedida: string;
  dataRealFim?: string;
  dataRealFimCellType?: 'n' | 's' | 'd' | 'other';
  dataRealFimNumeric?: number;
}

export interface SapPaParsedWorkbook {
  fileName: string;
  sheetName: string;
  headerRowNumber: number;
  resolvedColumns: Partial<Record<SapPaFieldKey, { columnIndex: number; headerLabel: string }>>;
  missingRequiredHeaders: string[];
  skippedTotalRowsCount: number;
  rows: SapPaRawRow[];
}

export type SapPaValidationStatus =
  | 'validado'
  | 'divergencia'
  | 'nao_localizado'
  | 'sem_alteracao';

export type SapPaTone = 'green' | 'red' | 'amber' | 'slate';

export type SapPaCheckState = 'approved' | 'review' | 'mismatch' | 'pending';

export type SapPaDateParseStatus = 'valid' | 'empty' | 'invalid';

export type SapPaInconsistencyCode =
  | 'missing_order'
  | 'missing_sku'
  | 'missing_product'
  | 'sku_mismatch'
  | 'product_mismatch'
  | 'duplicate_conflict'
  | 'duplicate_identical'
  | 'ambiguous_base_match'
  | 'incompatible_unit'
  | 'empty_quantity'
  | 'invalid_quantity'
  | 'ambiguous_quantity';

export interface SapPaCrossChecks {
  ordem: SapPaCheckState;
  sku: SapPaCheckState;
  produto: SapPaCheckState;
  unidade: SapPaCheckState;
  data: SapPaCheckState;
}

export interface SapPaPreviewItem {
  sourceRowNumber: number;
  ordem: string;
  lote: string;
  material: string;
  textoBreve: string;
  quantidadeOrdemRef: string;
  qtdFornecidaRaw: string;
  unidadeMedida: string;
  dataRealFimRaw: string;
  dataRealFimStatus: SapPaDateParseStatus;
  dataRealFimIso: string;
  dataRealFimDisplay: string;
  appOrdemPa: string;
  appLotePa: string;
  appSkuPa: string;
  appProduto: string;
  matchedRowId: string | null;
  matchedRowCount: number;
  matchedViaAlias: boolean;
  currentSh: string;
  currentDoses: string;
  currentL: string;
  currentDataRealizadoPa: string;
  currentStatusPa: string;
  newSh: string;
  newDoses: string;
  newL: string;
  newDataRealizadoPa: string;
  newStatusPa: string;
  shouldUpdateDate: boolean;
  shouldUpdateStatusPa: boolean;
  status: SapPaValidationStatus;
  statusLabel: 'Validado' | 'Divergência' | 'Não localizado' | 'Sem alteração';
  tone: SapPaTone;
  checks: SapPaCrossChecks;
  inconsistencyCode?: SapPaInconsistencyCode;
  statusMessage: string;
}

export interface SapPaImportSummary {
  totalOrdersAnalyzed: number;
  validatedCount: number;
  divergenceCount: number;
  notFoundCount: number;
  unchangedCount: number;
}

export interface SapPaImportPreview {
  items: SapPaPreviewItem[];
  pendingItems: SapPaPreviewItem[];
  summary: SapPaImportSummary;
}

export interface SapPaImportAuditChange {
  rowId: string;
  ordemPa: string;
  skuPa: string;
  produto: string;
  previousSh: string;
  newSh: string;
  previousDoses: string;
  newDoses: string;
  previousL: string;
  newL: string;
  previousDataRealizadoPa: string;
  newDataRealizadoPa: string;
  previousStatusPa?: string;
  newStatusPa?: string;
}

export interface SapPaImportHistoryRecord {
  id: string;
  fileName: string;
  importedAtIso: string;
  importedAtMs: number;
  userEmail: string;
  userName: string;
  totalSapRows: number;
  validatedCount: number;
  updatedCount: number;
  unchangedCount: number;
  notFoundCount: number;
  divergenceCount: number;
  changes: SapPaImportAuditChange[];
}

export interface SapPaVolumeUpdateOp {
  rowId: string;
  newVolumePaSh: string;
  newVolumePaDoses: string;
  newVolumePaL: string;
  shouldUpdateDate: boolean;
  newDataRealizadoPa: string;
  shouldUpdateStatusPa: boolean;
  newStatusPa: string;
  change: SapPaImportAuditChange;
}
