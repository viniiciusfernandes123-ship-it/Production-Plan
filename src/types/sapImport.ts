export type SapFieldKey = 'ordem' | 'material' | 'textoBreve' | 'qtdFornecida' | 'unidadeMedida';

export interface SapRawRow {
  sourceRowNumber: number; // 1-based Excel row number
  ordem: string;
  material: string;
  textoBreve: string;
  qtdFornecida: string;
  qtdFornecidaCellType?: 'n' | 's' | 'other';
  qtdFornecidaNumeric?: number;
  unidadeMedida: string;
}

export interface SapParsedWorkbook {
  fileName: string;
  sheetName: string;
  headerRowNumber: number;
  resolvedColumns: Partial<Record<SapFieldKey, { columnIndex: number; headerLabel: string }>>;
  missingRequiredHeaders: string[];
  rows: SapRawRow[];
}

export type SapValidationStatus =
  | 'ready_to_update'
  | 'unchanged'
  | 'not_found'
  | 'inconsistency'
  | 'duplicate_ignored';

export type SapCheckState = 'approved' | 'review' | 'mismatch' | 'pending';

export type SapValidationResult =
  | 'APROVADO'
  | 'DIVERGÊNCIA DE ORDEM'
  | 'DIVERGÊNCIA DE SKU'
  | 'DIVERGÊNCIA DE PRODUTO'
  | 'ORDEM MISTA'
  | 'REVISÃO NECESSÁRIA'
  | 'DIVERGÊNCIA';

export type SapTone = 'green' | 'yellow' | 'red';

export type SapInconsistencyCode =
  | 'sku_mismatch'
  | 'product_mismatch'
  | 'duplicate_conflict'
  | 'invalid_quantity'
  | 'empty_quantity'
  | 'ambiguous_quantity'
  | 'incompatible_unit'
  | 'ambiguous_base_match'
  | 'missing_order'
  | 'missing_sku'
  | 'missing_product';

export interface SapCrossChecks {
  ordem: SapCheckState;
  sku: SapCheckState;
  produto: SapCheckState;
}

export interface SapMixedOrderDistribution {
  groupId: string;
  exportRowId: string;
  nationalRowId: string;
  exportMarket: string;
  plannedExportDoses: string;
  plannedNationalDoses: string;
  plannedTotalDoses: string;
  currentExportVolume: string;
  currentNationalVolume: string;
  newExportVolume: string;
  newNationalVolume: string;
  exportCurrentStatusPi: string;
  nationalCurrentStatusPi: string;
  exportNewStatusPi: string;
  nationalNewStatusPi: string;
  exportShouldUpdateStatusPi: boolean;
  nationalShouldUpdateStatusPi: boolean;
  exceededPlannedTotal: boolean;
}

export interface SapPreviewItem {
  sourceRowNumber: number;
  ordem: string;
  material: string;
  textoBreve: string;
  appOrdemPi: string;
  appSkuPi: string;
  appProduto: string;
  matchedViaAlias: boolean;
  matchedRowCount: number;
  qtdFornecidaRaw: string;
  unidadeMedida: string;
  normalizedQuantity: string; // digits/comma without thousand dots, or ''
  matchedRowId: string | null;
  currentVolume: string;
  newVolume: string;
  currentStatusPi: string;
  newStatusPi: string;
  shouldUpdateStatusPi: boolean;
  status: SapValidationStatus;
  validationResult: SapValidationResult;
  tone: SapTone;
  checks: SapCrossChecks;
  inconsistencyCode?: SapInconsistencyCode;
  statusMessage: string;
  mixedOrderDistribution?: SapMixedOrderDistribution;
}

export interface SapImportSummary {
  totalSapRows: number;
  matchedInBase: number;
  readyToUpdate: number;
  unchangedCount: number;
  mixedOrderCount: number;
  reviewCount: number;
  notFoundCount: number;
  inconsistencyCount: number;
  divergenceCount: number;
  duplicateIgnoredCount: number;
}

export interface SapImportPreview {
  items: SapPreviewItem[];
  inconsistencies: SapPreviewItem[];
  reviewItems: SapPreviewItem[];
  summary: SapImportSummary;
}

export interface SapImportAuditChange {
  rowId: string;
  ordemPi: string;
  skuPi: string;
  produto: string;
  previousValue: string;
  newValue: string;
  previousStatusPi?: string;
  newStatusPi?: string;
}

export interface SapImportHistoryRecord {
  id: string;
  fileName: string;
  importedAtIso: string;
  importedAtMs: number;
  userEmail: string;
  userName: string;
  totalSapRows: number;
  matchedInBase: number;
  updatedCount: number;
  unchangedCount: number;
  notFoundCount: number;
  inconsistencyCount: number;
  changes: SapImportAuditChange[];
}

export interface SapVolumeUpdateOp {
  rowId: string;
  newVolumeRealizadoPiDoses: string;
  shouldUpdateStatusPi: boolean;
  newStatusPi: string;
  change: SapImportAuditChange;
}
