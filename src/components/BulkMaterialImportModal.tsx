import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { usePreferences } from '../contexts/PreferencesContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatCurrency, formatNumber } from '../lib/format';
import {
  autoDetectColumnMapping,
  buildPreparedImportRows,
  downloadSampleMaterialCsv,
  downloadSampleMaterialXlsx,
  IMPORT_FIELD_META,
  looksLikeHeaderRow,
  parseDelimitedText,
  parseSpreadsheetFile,
  type ColumnMapping,
  type ConflictStrategy,
  type ImportFieldKey,
  type ParsedSheetData,
} from '../lib/materialImport';
import { type Material, WORKSPACE_ID } from '../types/erp';

interface BulkMaterialImportModalProps {
  existingMaterials: Material[];
  onClose: () => void;
}

const CHUNK_SIZE = 100;

const IMPORT_FIELD_LABELS_EN: Record<ImportFieldKey, string> = {
  sku: 'SKU / Stock Code',
  name: 'Material Name',
  category: 'Category',
  unit: 'Unit',
  stockQty: 'Quantity / Stock',
  criticalLevel: 'Critical Level',
  unitCost: 'Unit Cost (₺)',
  supplier: 'Supplier',
  ralOrSpec: 'Spec / RAL / Dims',
};

export function BulkMaterialImportModal({
  existingMaterials,
  onClose,
}: BulkMaterialImportModalProps) {
  const { user, profile } = useAuth();
  const { lang, L } = usePreferences();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [sheet, setSheet] = useState<ParsedSheetData | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping>({
    sku: 0,
    name: 1,
    category: 2,
    unit: 3,
    stockQty: 4,
    criticalLevel: 5,
    unitCost: 6,
    supplier: 7,
    ralOrSpec: 8,
  });
  const [hasHeaderRow, setHasHeaderRow] = useState(true);
  const [conflictStrategy, setConflictStrategy] = useState<ConflictStrategy>('add_stock');
  const [recordOpeningMovement, setRecordOpeningMovement] = useState(true);
  const [deselectedIndices, setDeselectedIndices] = useState<Set<number>>(new Set());
  const [rowFilter, setRowFilter] = useState<'all' | 'ready' | 'existing' | 'errors'>('all');

  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    created: number;
    updated: number;
    skipped: number;
    movements: number;
  } | null>(null);

  const applyParsedSheet = (parsed: ParsedSheetData) => {
    if (parsed.rows.length === 0) {
      setParseError(L('Dosyada veya metinde okunabilir satır bulunamadı.', 'No readable rows found in the file or text.'));
      return;
    }
    const headerLikely = looksLikeHeaderRow(parsed.rows[0]);
    setHasHeaderRow(headerLikely);
    if (headerLikely) {
      setMapping(autoDetectColumnMapping(parsed.rows[0]));
    } else {
      setMapping({
        sku: parsed.rows[0].length > 0 ? 0 : null,
        name: parsed.rows[0].length > 1 ? 1 : null,
        category: parsed.rows[0].length > 2 ? 2 : null,
        unit: parsed.rows[0].length > 3 ? 3 : null,
        stockQty: parsed.rows[0].length > 4 ? 4 : null,
        criticalLevel: parsed.rows[0].length > 5 ? 5 : null,
        unitCost: parsed.rows[0].length > 6 ? 6 : null,
        supplier: parsed.rows[0].length > 7 ? 7 : null,
        ralOrSpec: parsed.rows[0].length > 8 ? 8 : null,
      });
    }
    setDeselectedIndices(new Set());
    setRowFilter('all');
    setParseError(null);
    setImportResult(null);
    setSheet(parsed);
  };

  const handleFileChange = async (file?: File | null) => {
    if (!file) return;
    setParsing(true);
    setParseError(null);
    try {
      const parsed = await parseSpreadsheetFile(file);
      applyParsedSheet(parsed);
    } catch (err) {
      console.error(err);
      setParseError(
        L(
          'Dosya çözümlenemedi. Lütfen geçerli bir Excel (.xlsx / .xls) veya CSV dosyası seçin.',
          'Could not parse file. Please select a valid Excel (.xlsx / .xls) or CSV file.',
        ),
      );
    } finally {
      setParsing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleParsePaste = () => {
    if (!pasteText.trim()) {
      setParseError(
        L(
          'Lütfen Excel veya tablodan kopyaladığınız satırları yapıştırın.',
          'Please paste rows copied from Excel or a spreadsheet.',
        ),
      );
      return;
    }
    const parsed = parseDelimitedText(
      pasteText,
      L('Yapıştırılan Excel / Tablo Listesi', 'Pasted Excel / Spreadsheet List'),
    );
    applyParsedSheet(parsed);
  };

  const handleFillSamplePaste = () => {
    const sampleTsv = [
      'SKU\tMalzeme Adı\tKategori\tBirim\tMiktar\tKritik Seviye\tBirim Maliyet\tTedarikçi\tÖzellik / RAL',
      'PLK-005-SYH\t5mm Parlak Siyah Pleksi Levha (205x305)\tPleksi & Akrilik\tPlaka\t16\t5\t2650\tPolicam Plastik\tRAL 9005 Parlak',
      'MDF-018-LKE\t18mm Lake Boyalı MDF Panel\tAhşap & MDF\tPlaka\t22\t8\t1420\tYıldız Entegre\tMat Lake Astarlı',
      'LED-24V-3000K\t24V 3000K Sıcak Beyaz Şerit LED (5m)\tAydınlatma & LED\tRulo\t14\t5\t440\tCata Aydınlatma\tCRI>90 IP20',
    ].join('\n');
    setPasteText(sampleTsv);
    setParseError(null);
  };

  const preparedRows = useMemo(() => {
    if (!sheet) return [];
    const base = buildPreparedImportRows(sheet, mapping, hasHeaderRow, existingMaterials);
    return base.map((r) => ({
      ...r,
      selected: r.errors.length === 0 && !deselectedIndices.has(r.rowIndex),
    }));
  }, [sheet, mapping, hasHeaderRow, existingMaterials, deselectedIndices]);

  const stats = useMemo(() => {
    let validCount = 0;
    let errorCount = 0;
    let newCount = 0;
    let existingCount = 0;
    let selectedActionable = 0;

    for (const r of preparedRows) {
      if (r.errors.length > 0) {
        errorCount++;
        continue;
      }
      validCount++;
      if (r.existingMaterial) {
        existingCount++;
        if (
          r.selected &&
          conflictStrategy !== 'skip_existing' &&
          !(conflictStrategy === 'add_stock' && r.stockQty <= 0)
        ) {
          selectedActionable++;
        }
      } else {
        newCount++;
        if (r.selected) selectedActionable++;
      }
    }
    return {
      total: preparedRows.length,
      validCount,
      errorCount,
      newCount,
      existingCount,
      selectedActionable,
    };
  }, [preparedRows, conflictStrategy]);

  const displayedRows = useMemo(() => {
    if (rowFilter === 'all') return preparedRows;
    if (rowFilter === 'errors') return preparedRows.filter((r) => r.errors.length > 0);
    if (rowFilter === 'existing') {
      return preparedRows.filter((r) => r.errors.length === 0 && Boolean(r.existingMaterial));
    }
    return preparedRows.filter((r) => r.errors.length === 0);
  }, [preparedRows, rowFilter]);

  const columnOptions = useMemo(() => {
    if (!sheet || sheet.rows.length === 0) return [];
    const firstRow = sheet.rows[0];
    return firstRow.map((cell, idx) => ({
      index: idx,
      label:
        hasHeaderRow && cell
          ? `${L('Sütun', 'Column')} ${idx + 1}: ${cell}`
          : `${L('Sütun', 'Column')} ${idx + 1} (${cell || L('boş', 'empty')})`,
    }));
  }, [sheet, hasHeaderRow, L]);

  const toggleRow = (rowIndex: number) => {
    setDeselectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(rowIndex)) next.delete(rowIndex);
      else next.add(rowIndex);
      return next;
    });
  };

  const handleSelectAllValid = (selectAll: boolean) => {
    if (selectAll) {
      setDeselectedIndices(new Set());
    } else {
      const next = new Set<number>();
      for (const r of preparedRows) {
        if (r.errors.length === 0) next.add(r.rowIndex);
      }
      setDeselectedIndices(next);
    }
  };

  const handleCommitImport = async () => {
    if (!user || importing) return;
    const validSelected = preparedRows.filter((r) => r.selected && r.errors.length === 0);
    if (validSelected.length === 0) return;

    setImporting(true);
    setParseError(null);

    const timestampPrefix = Date.now();
    const performedBy = profile?.displayName || user.email || L('Depo', 'Warehouse');

    type MaterialWriteTask =
      | {
          kind: 'create';
          materialId: string;
          row: (typeof validSelected)[number];
        }
      | {
          kind: 'add_stock';
          materialId: string;
          nextStock: number;
          row: (typeof validSelected)[number];
        }
      | {
          kind: 'update_catalog';
          materialId: string;
          row: (typeof validSelected)[number];
        };

    const tasks: MaterialWriteTask[] = [];
    let skipped = 0;

    validSelected.forEach((row, idx) => {
      if (!row.existingMaterial) {
        tasks.push({
          kind: 'create',
          materialId: `mat_${timestampPrefix}_${idx}`,
          row,
        });
      } else if (conflictStrategy === 'skip_existing') {
        skipped++;
      } else if (conflictStrategy === 'add_stock') {
        if (row.stockQty <= 0) {
          skipped++;
        } else {
          tasks.push({
            kind: 'add_stock',
            materialId: row.existingMaterial.id,
            nextStock: Math.round((row.existingMaterial.stockQty + row.stockQty) * 100) / 100,
            row,
          });
        }
      } else if (conflictStrategy === 'update_catalog') {
        tasks.push({
          kind: 'update_catalog',
          materialId: row.existingMaterial.id,
          row,
        });
      }
    });

    if (tasks.length === 0) {
      setImporting(false);
      setImportResult({ created: 0, updated: 0, skipped, movements: 0 });
      return;
    }

    let createdCount = 0;
    let updatedCount = 0;
    const movementQueue: {
      materialId: string;
      materialName: string;
      quantity: number;
      unitCost: number;
      note: string;
    }[] = [];

    try {
      // Pass 1: Commit materials in chunked batches so documents exist before Pass 2 stockMovements
      for (let i = 0; i < tasks.length; i += CHUNK_SIZE) {
        const chunk = tasks.slice(i, i + CHUNK_SIZE);
        setImportProgress(
          `${L('Malzemeler yazılıyor', 'Writing materials')} (${Math.min(i + chunk.length, tasks.length)} / ${tasks.length})...`,
        );
        const batch = writeBatch(db);

        for (const task of chunk) {
          const ref = doc(db, 'materials', task.materialId);
          if (task.kind === 'create') {
            batch.set(ref, {
              sku: task.row.sku,
              name: task.row.name,
              category: task.row.category,
              unit: task.row.unit,
              stockQty: task.row.stockQty,
              reservedQty: 0,
              criticalLevel: task.row.criticalLevel,
              unitCost: task.row.unitCost,
              supplier: task.row.supplier,
              ralOrSpec: task.row.ralOrSpec,
              workspaceId: WORKSPACE_ID,
              createdBy: user.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            createdCount++;
            if (recordOpeningMovement && task.row.stockQty > 0) {
              movementQueue.push({
                materialId: task.materialId,
                materialName: task.row.name,
                quantity: task.row.stockQty,
                unitCost: task.row.unitCost,
                note: `${L('Toplu liste ile açılış stoğu', 'Opening stock via bulk import')} (${sheet?.sourceName || L('Dış Liste', 'External List')})`.slice(0, 300),
              });
            }
          } else if (task.kind === 'add_stock') {
            // Strictly updates ONLY ['stockQty', 'updatedAt'] per firestore.rules
            batch.update(ref, {
              stockQty: task.nextStock,
              updatedAt: serverTimestamp(),
            });
            updatedCount++;
            movementQueue.push({
              materialId: task.materialId,
              materialName: task.row.existingMaterial?.name || task.row.name,
              quantity: task.row.stockQty,
              unitCost: task.row.unitCost > 0 ? task.row.unitCost : (task.row.existingMaterial?.unitCost ?? 0),
              note: `${L('Toplu liste stok girişi', 'Bulk list stock receipt')} (${sheet?.sourceName || L('Dış Liste', 'External List')})`.slice(0, 300),
            });
          } else if (task.kind === 'update_catalog') {
            // Strictly updates ONLY catalog fields per firestore.rules
            batch.update(ref, {
              name: task.row.name,
              category: task.row.category,
              unit: task.row.unit,
              criticalLevel: task.row.criticalLevel,
              unitCost: task.row.unitCost,
              supplier: task.row.supplier,
              ralOrSpec: task.row.ralOrSpec,
              updatedAt: serverTimestamp(),
            });
            updatedCount++;
          }
        }

        await batch.commit();
      }

      // Pass 2: Commit stockMovements after materials exist in Firestore
      let movementsCount = 0;
      for (let i = 0; i < movementQueue.length; i += CHUNK_SIZE) {
        const chunk = movementQueue.slice(i, i + CHUNK_SIZE);
        setImportProgress(
          `${L('Stok giriş hareketleri kaydediliyor', 'Recording stock receipt movements')} (${Math.min(i + chunk.length, movementQueue.length)} / ${movementQueue.length})...`,
        );
        const batch = writeBatch(db);
        chunk.forEach((mv, cIdx) => {
          const movId = `mov_${timestampPrefix}_${i + cIdx}`;
          batch.set(doc(db, 'stockMovements', movId), {
            materialId: mv.materialId,
            materialName: mv.materialName.slice(0, 140),
            movementType: 'giris',
            quantity: mv.quantity,
            unitCost: mv.unitCost,
            workOrderCode: '',
            note: mv.note,
            performedByName: performedBy.slice(0, 100),
            workspaceId: WORKSPACE_ID,
            createdBy: user.uid,
            createdAt: serverTimestamp(),
          });
          movementsCount++;
        });
        await batch.commit();
      }

      setImportResult({
        created: createdCount,
        updated: updatedCount,
        skipped,
        movements: movementsCount,
      });
      setImportProgress(null);
    } catch (err) {
      setImportProgress(null);
      setParseError(
        L(
          'Aktarım sırasında Firestore yazma hatası oluştu. Yetkilerinizi ve satır değerlerini kontrol edin.',
          'Firestore write error occurred during import. Please check your permissions and row values.',
        ),
      );
      handleFirestoreError(err, OperationType.WRITE, 'materials/bulk_import');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-6xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {L('Depoya Toplu Malzeme & Stok Listesi Yükle', 'Bulk Upload Material & Stock List')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {L(
                  'Excel (.xlsx / .xls), CSV dosyası yükleyin veya Excel tablonuzu doğrudan yapıştırıp önizleyin.',
                  'Upload an Excel (.xlsx / .xls) or CSV file, or paste your spreadsheet rows directly to preview.',
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg cursor-pointer disabled:opacity-40"
            aria-label={L('Kapat', 'Close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {parseError && (
            <div className="p-3.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <span>{parseError}</span>
            </div>
          )}

          {importResult && (
            <div className="p-4 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs text-emerald-900 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {L('Toplu depo aktarımı tamamlandı', 'Bulk warehouse import completed')}
                  </div>
                  <div className="mt-0.5 text-emerald-800 dark:text-emerald-300 tabular-nums">
                    {importResult.created} {L('yeni malzeme eklendi', 'new materials added')} ·{' '}
                    {importResult.updated} {L('mevcut SKU güncellendi', 'existing SKUs updated')} ·{' '}
                    {importResult.movements} {L('stok giriş hareketi işlendi', 'stock receipt movements recorded')}
                    {importResult.skipped > 0
                      ? ` · ${importResult.skipped} ${L('satır atlandı', 'row(s) skipped')}`
                      : ''}
                    .
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
              >
                {L('Depo Listesine Dön', 'Back to Inventory')}
              </button>
            </div>
          )}

          {/* STEP 1: SOURCE SELECTION */}
          {!sheet && (
            <div className="space-y-5">
              {/* Template Downloads */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl">
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {L('Hazır Şablon ile Hızlı Başlangıç', 'Quick Start with Ready Template')}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Kendi listenizdeki sütun başlıkları otomatik tanınır; dilerseniz örnek formatı da indirebilirsiniz.',
                      'Column headers in your list are auto-detected; or download a sample template.',
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadSampleMaterialXlsx}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{L('Örnek Excel (.xlsx)', 'Sample Excel (.xlsx)')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={downloadSampleMaterialCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{L('Örnek CSV (.csv)', 'Sample CSV (.csv)')}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* File Dropzone */}
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dropped = e.dataTransfer.files?.[0];
                    if (dropped) void handleFileChange(dropped);
                  }}
                  className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-6 flex flex-col items-center justify-center text-center bg-slate-50/50 dark:bg-slate-800/40 hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors min-h-[240px]"
                >
                  <Upload className="w-7 h-7 text-slate-400 dark:text-slate-500 mb-3" />
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {L('Excel veya CSV Dosyasını Sürükleyin', 'Drag & Drop Excel or CSV File')}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-xs">
                    {L(
                      'Desteklenen formatlar: .xlsx, .xls, .ods, .csv (noktalı virgül ve virgül), .tsv, .txt',
                      'Supported formats: .xlsx, .xls, .ods, .csv (semicolon & comma), .tsv, .txt',
                    )}
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.ods,.csv,.tsv,.txt"
                    onChange={(e) => void handleFileChange(e.target.files?.[0])}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={parsing}
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>
                      {parsing
                        ? L('Okunuyor...', 'Reading...')
                        : L('Bilgisayardan Dosya Seç', 'Choose File from Computer')}
                    </span>
                  </button>
                </div>

                {/* Direct Copy-Paste from Excel */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between bg-white dark:bg-slate-900 min-h-[240px]">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <ClipboardPaste className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                        <span>
                          {L(
                            'Excel / Google E-Tablo\'dan Kopyala & Yapıştır',
                            'Copy & Paste from Excel / Google Sheets',
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleFillSamplePaste}
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                      >
                        {L('Örnek Satır Doldur', 'Fill Sample Rows')}
                      </button>
                    </div>
                    <textarea
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                      rows={7}
                      placeholder={L(
                        'Excel hücrelerini seçip kopyalayın (Ctrl+C) ve buraya yapıştırın (Ctrl+V)...\nSKU\tMalzeme Adı\tKategori\tBirim\tMiktar\tKritik\tMaliyet',
                        'Select & copy cells in Excel (Ctrl+C) and paste here (Ctrl+V)...\nSKU\tMaterial Name\tCategory\tUnit\tQty\tCritical\tCost',
                      )}
                      className="w-full p-3 text-xs font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                    />
                  </div>
                  <div className="flex justify-end pt-3">
                    <button
                      type="button"
                      onClick={handleParsePaste}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                    >
                      <span>{L('Yapıştırılan Listeyi Önizle', 'Preview Pasted List')}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: MAPPING, POLICY & PREVIEW */}
          {sheet && (
            <div className="space-y-5">
              {/* Source & Options Strip */}
              <div className="p-4 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{sheet.sourceName}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                      {stats.total} {L('veri satırı', 'data row(s)')}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300 pt-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hasHeaderRow}
                        onChange={(e) => setHasHeaderRow(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600"
                      />
                      <span>{L('İlk satır sütun başlığı', 'First row is header')}</span>
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={recordOpeningMovement}
                        onChange={(e) => setRecordOpeningMovement(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600"
                      />
                      <span>
                        {L(
                          'Yeni kalem açılış stoklarını hareket defterine yaz',
                          'Record opening stock of new items in movement ledger',
                        )}
                      </span>
                    </label>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => {
                      setSheet(null);
                      setImportResult(null);
                      setParseError(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-40"
                  >
                    {L('Farklı Liste Yükle', 'Upload Different List')}
                  </button>
                </div>
              </div>

              {/* Duplicate / Existing SKU Policy */}
              <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-2.5">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {L(
                    'Depoda Aynı SKU Kayıtlıysa Nasıl İşlensin?',
                    'How Should Duplicate SKUs Already in Stock Be Handled?',
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setConflictStrategy('add_stock')}
                    className={`p-3 text-left rounded-lg border cursor-pointer transition-colors ${
                      conflictStrategy === 'add_stock'
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-semibold">
                      {L('Mevcut Stoğa Ekle (Giriş Yap)', 'Add to Existing Stock (Receive)')}
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        conflictStrategy === 'add_stock'
                          ? 'text-slate-300 dark:text-slate-700'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {L(
                        'Listedeki miktarı mevcut stoğa ekler ve stok hareketi yazar.',
                        'Adds quantity from list to current stock and logs a stock movement.',
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConflictStrategy('skip_existing')}
                    className={`p-3 text-left rounded-lg border cursor-pointer transition-colors ${
                      conflictStrategy === 'skip_existing'
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-semibold">{L('Mevcut SKU\'ları Atla', 'Skip Existing SKUs')}</div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        conflictStrategy === 'skip_existing'
                          ? 'text-slate-300 dark:text-slate-700'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {L(
                        'Sadece depoda hiç olmayan yeni SKU kalemlerini ekler.',
                        'Only inserts brand-new SKUs that do not exist in warehouse yet.',
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConflictStrategy('update_catalog')}
                    className={`p-3 text-left rounded-lg border cursor-pointer transition-colors ${
                      conflictStrategy === 'update_catalog'
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="font-semibold">
                      {L('Ad & Maliyet Bilgilerini Güncelle', 'Update Name & Cost Details')}
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        conflictStrategy === 'update_catalog'
                          ? 'text-slate-300 dark:text-slate-700'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {L(
                        'Mevcut SKU\'ların fiyat, tedarikçi ve tanımını günceller (stok sabit).',
                        'Updates price, supplier and description of existing SKUs (stock unchanged).',
                      )}
                    </div>
                  </button>
                </div>
              </div>

              {/* Column Mapping */}
              <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl space-y-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {L(
                    'Sütun Eşleştirme (Otomatik Algılandı — Gerekirse Değiştirin)',
                    'Column Mapping (Auto-Detected — Adjust if Needed)',
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-xs">
                  {IMPORT_FIELD_META.map((field) => (
                    <div key={field.key}>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                        {lang === 'en' ? IMPORT_FIELD_LABELS_EN[field.key] : field.label}
                        {field.required && <span className="text-red-600 dark:text-red-400 ml-0.5">*</span>}
                      </label>
                      <select
                        value={mapping[field.key] === null ? '' : String(mapping[field.key])}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMapping((prev) => ({
                            ...prev,
                            [field.key]: val === '' ? null : Number(val),
                          }));
                        }}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                      >
                        <option value="">— {L('Eşleştirme Yok', 'Unmapped')} —</option>
                        {columnOptions.map((col) => (
                          <option key={col.index} value={col.index}>
                            {col.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>

              {/* Preview Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => setRowFilter('all')}
                    className={`px-3 py-1.5 rounded-lg border cursor-pointer tabular-nums ${
                      rowFilter === 'all'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {L('Tümü', 'All')} ({stats.total})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowFilter('ready')}
                    className={`px-3 py-1.5 rounded-lg border cursor-pointer tabular-nums ${
                      rowFilter === 'ready'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {L('Geçerli', 'Valid')} ({stats.validCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRowFilter('existing')}
                    className={`px-3 py-1.5 rounded-lg border cursor-pointer tabular-nums ${
                      rowFilter === 'existing'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {L('Depoda Mevcut', 'In Stock')} ({stats.existingCount})
                  </button>
                  {stats.errorCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setRowFilter('errors')}
                      className={`px-3 py-1.5 rounded-lg border cursor-pointer tabular-nums ${
                        rowFilter === 'errors'
                          ? 'bg-red-700 text-white border-red-700'
                          : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                      }`}
                    >
                      {L('Hatalı', 'Errors')} ({stats.errorCount})
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => handleSelectAllValid(true)}
                    className="text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                  >
                    {L('Geçerli Tümünü Seç', 'Select All Valid')}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAllValid(false)}
                    className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 underline cursor-pointer"
                  >
                    {L('Seçimi Temizle', 'Clear Selection')}
                  </button>
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto bg-white dark:bg-slate-900">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60">
                      <th className="py-2.5 px-3 w-8"></th>
                      <th className="py-2.5 px-3 font-medium">#</th>
                      <th className="py-2.5 px-3 font-medium">SKU</th>
                      <th className="py-2.5 px-3 font-medium">{L('Malzeme & Özellik', 'Material & Spec')}</th>
                      <th className="py-2.5 px-3 font-medium">{L('Kategori / Birim', 'Category / Unit')}</th>
                      <th className="py-2.5 px-3 font-medium text-right">{L('Miktar', 'Qty')}</th>
                      <th className="py-2.5 px-3 font-medium text-right">{L('Kritik', 'Critical')}</th>
                      <th className="py-2.5 px-3 font-medium text-right">{L('Maliyet', 'Cost')}</th>
                      <th className="py-2.5 px-3 font-medium">{L('İşlem Durumu', 'Import Action')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {displayedRows.map((row) => {
                      const hasError = row.errors.length > 0;
                      let actionLabel = L('Yeni Malzeme', 'New Material');
                      let actionColor = 'text-emerald-700 dark:text-emerald-400';

                      if (hasError) {
                        actionLabel = row.errors.join(' · ');
                        actionColor = 'text-red-600 dark:text-red-400';
                      } else if (row.existingMaterial) {
                        if (conflictStrategy === 'skip_existing') {
                          actionLabel = `${L('Atlanacak (Mevcut', 'Will skip (Current')}: ${row.existingMaterial.stockQty} ${row.existingMaterial.unit})`;
                          actionColor = 'text-slate-500 dark:text-slate-400';
                        } else if (conflictStrategy === 'add_stock') {
                          actionLabel =
                            row.stockQty > 0
                              ? `${L('Stoğa', 'Stock')} +${formatNumber(row.stockQty)} ${L('eklenecek', 'added')}`
                              : L('Miktar 0 — Atlanacak', 'Qty 0 — Will skip');
                          actionColor =
                            row.stockQty > 0
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-500 dark:text-slate-400';
                        } else {
                          actionLabel = L('Tanım & Maliyet Güncelle', 'Update Name & Cost');
                          actionColor = 'text-sky-700 dark:text-sky-300';
                        }
                      }

                      return (
                        <tr
                          key={row.rowIndex}
                          className={
                            hasError
                              ? 'bg-red-50/40 dark:bg-red-950/30'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                          }
                        >
                          <td className="py-2.5 px-3">
                            <input
                              type="checkbox"
                              disabled={hasError}
                              checked={row.selected}
                              onChange={() => toggleRow(row.rowIndex)}
                              className="rounded border-slate-300 dark:border-slate-600"
                            />
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-400 dark:text-slate-500 tabular-nums">
                            {row.rowIndex}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-800 dark:text-slate-200 whitespace-nowrap">
                            {row.sku || '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {row.name || '—'}
                            </div>
                            {(row.ralOrSpec || row.supplier) && (
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {row.ralOrSpec || '-'} · {row.supplier || L('Genel Tedarik', 'General Supply')}
                              </div>
                            )}
                            {row.warnings.length > 0 && !hasError && (
                              <div className="text-[11px] text-amber-700 dark:text-amber-300 mt-0.5">
                                {row.warnings.join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                            <div>{row.category}</div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">{row.unit}</div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatNumber(row.stockQty)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {formatNumber(row.criticalLevel)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCurrency(row.unitCost)}
                          </td>
                          <td className={`py-2.5 px-3 font-medium ${actionColor}`}>
                            {actionLabel}
                          </td>
                        </tr>
                      );
                    })}
                    {displayedRows.length === 0 && (
                      <tr>
                        <td colSpan={9} className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                          {L('Seçili filtreye uygun satır bulunamadı.', 'No rows match the selected filter.')}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            {importProgress ? (
              <span className="font-medium text-slate-900 dark:text-slate-100">{importProgress}</span>
            ) : sheet ? (
              <span>
                {L('İşlenecek satır:', 'Actionable rows:')}{' '}
                <strong className="text-slate-900 dark:text-slate-100">{stats.selectedActionable}</strong> ·{' '}
                {L('Yeni SKU:', 'New SKU:')}{' '}
                <strong className="text-slate-900 dark:text-slate-100">{stats.newCount}</strong> ·{' '}
                {L('Mevcut SKU:', 'Existing SKU:')}{' '}
                <strong className="text-slate-900 dark:text-slate-100">{stats.existingCount}</strong>
              </span>
            ) : (
              <span>
                {L('Dosya seçin veya Excel satırlarını yapıştırın.', 'Select a file or paste Excel rows.')}
              </span>
            )}
          </div>
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={importing}
              className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer disabled:opacity-40"
            >
              {importResult ? L('Kapat', 'Close') : L('Vazgeç', 'Cancel')}
            </button>
            {sheet && !importResult && (
              <button
                type="button"
                disabled={importing || stats.selectedActionable === 0}
                onClick={() => void handleCommitImport()}
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                {importing
                  ? L('Aktarılıyor...', 'Importing...')
                  : `${stats.selectedActionable} ${L('Kalemi Depoya Aktar', 'Item(s) to Inventory')}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
