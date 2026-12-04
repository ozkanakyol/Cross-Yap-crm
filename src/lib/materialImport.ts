import * as XLSX from 'xlsx';
import type { Material, MaterialCategory, MaterialUnit } from '../types/erp';

export const MATERIAL_CATEGORIES: MaterialCategory[] = [
  'Pleksi & Akrilik',
  'Ahşap & MDF',
  'Metal & Profil',
  'Aydınlatma & LED',
  'Baskı & Folyo',
  'Hırdavat & Aksesuar',
];

export const MATERIAL_UNITS: MaterialUnit[] = [
  'Plaka',
  'Metre',
  'Adet',
  'Kg',
  'Litre',
  'Rulo',
];

export type ImportFieldKey =
  | 'sku'
  | 'name'
  | 'category'
  | 'unit'
  | 'stockQty'
  | 'criticalLevel'
  | 'unitCost'
  | 'supplier'
  | 'ralOrSpec';

export const IMPORT_FIELD_META: {
  key: ImportFieldKey;
  label: string;
  required?: boolean;
}[] = [
  { key: 'sku', label: 'SKU / Stok Kodu', required: true },
  { key: 'name', label: 'Malzeme Adı', required: true },
  { key: 'category', label: 'Kategori' },
  { key: 'unit', label: 'Birim' },
  { key: 'stockQty', label: 'Miktar / Stok' },
  { key: 'criticalLevel', label: 'Kritik Seviye' },
  { key: 'unitCost', label: 'Birim Maliyet (₺)' },
  { key: 'supplier', label: 'Tedarikçi' },
  { key: 'ralOrSpec', label: 'Özellik / RAL / Ölçü' },
];

export type ColumnMapping = Record<ImportFieldKey, number | null>;

export interface ParsedSheetData {
  headers: string[];
  rows: string[][];
  sourceName: string;
}

export type ConflictStrategy = 'add_stock' | 'skip_existing' | 'update_catalog';

export interface PreparedImportRow {
  rowIndex: number;
  selected: boolean;
  sku: string;
  name: string;
  category: MaterialCategory;
  unit: MaterialUnit;
  stockQty: number;
  criticalLevel: number;
  unitCost: number;
  supplier: string;
  ralOrSpec: string;
  existingMaterial?: Material;
  inFileDuplicateSku: boolean;
  errors: string[];
  warnings: string[];
}

function normalizeHeaderText(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parseTurkishNumber(raw: string | number | null | undefined, fallback = 0): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : fallback;
  }
  const cleaned = String(raw ?? '')
    .replace(/[₺$€]/g, '')
    .replace(/\b(tl|try|eur|usd)\b/gi, '')
    .replace(/\s+/g, '')
    .trim();

  if (!cleaned) return fallback;

  // Handle formats like "1.250,50" (TR) vs "1,250.50" (US) vs "1250,5" vs "12.500"
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');

  let normalized = cleaned;
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      // TR format: 1.250,50
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      // US format: 1,250.50
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (lastComma > -1) {
    // Only comma present: treat as decimal if <=2 trailing digits or single comma, else thousands
    const parts = cleaned.split(',');
    if (parts.length === 2 && parts[1].length !== 3) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length === 3 && Number(parts[0]) === 0) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else if (parts.length === 2 && parts[1].length <= 2) {
      normalized = `${parts[0]}.${parts[1]}`;
    } else {
      normalized = cleaned.replace(/,/g, '.');
    }
  } else if (lastDot > -1) {
    const parts = cleaned.split('.');
    // If multiple dots like 1.250.000 -> strip dots
    if (parts.length > 2) {
      normalized = cleaned.replace(/\./g, '');
    } else if (parts.length === 2 && parts[1].length === 3 && Number(parts[0]) >= 1) {
      // Ambiguous "12.500" in Turkish spreadsheets usually means 12500
      normalized = cleaned.replace(/\./g, '');
    }
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function normalizeMaterialCategory(
  raw: string,
  materialName = '',
): { category: MaterialCategory; defaulted: boolean } {
  const norm = normalizeHeaderText(raw);
  const combined = normalizeHeaderText(`${raw} ${materialName}`);

  if (norm) {
    const exact = MATERIAL_CATEGORIES.find((c) => normalizeHeaderText(c) === norm);
    if (exact) return { category: exact, defaulted: false };
  }

  if (/pleksi|akrilik|pmma|polikarbon|petg|seffaf/.test(norm)) {
    return { category: 'Pleksi & Akrilik', defaulted: false };
  }
  if (/ahsap|mdf|sunta|kontra|kavak|lam|osb/.test(norm)) {
    return { category: 'Ahşap & MDF', defaulted: false };
  }
  if (/metal|profil|sac|dkp|aluminyum|demir|celik|paslanmaz|krom/.test(norm)) {
    return { category: 'Metal & Profil', defaulted: false };
  }
  if (/led|aydinlatma|trafo|adaptor|elektrik|kablo|driver|serit|kelvin/.test(norm)) {
    return { category: 'Aydınlatma & LED', defaulted: false };
  }
  if (/baski|folyo|vinil|uv|serigraf|etiket|magnet|kumas|lightbox/.test(norm)) {
    return { category: 'Baskı & Folyo', defaulted: false };
  }
  if (/hirdavat|aksesuar|vida|mentese|kilit|teker|ambalaj|kosebent|bant|tutkal|boya|tiner/.test(norm)) {
    return { category: 'Hırdavat & Aksesuar', defaulted: false };
  }

  // Fallback by material name keywords when category column is empty/unmapped
  if (/pleksi|akrilik|pmma/.test(combined)) return { category: 'Pleksi & Akrilik', defaulted: !norm };
  if (/mdf|sunta|ahsap|kontra/.test(combined)) return { category: 'Ahşap & MDF', defaulted: !norm };
  if (/profil|dkp|sac|aluminyum|metal/.test(combined)) return { category: 'Metal & Profil', defaulted: !norm };
  if (/led|trafo|kablo|adaptor/.test(combined)) return { category: 'Aydınlatma & LED', defaulted: !norm };
  if (/folyo|baski|vinil|magnet/.test(combined)) return { category: 'Baskı & Folyo', defaulted: !norm };

  return { category: 'Hırdavat & Aksesuar', defaulted: Boolean(norm) };
}

export function normalizeMaterialUnit(raw: string): { unit: MaterialUnit; defaulted: boolean } {
  const norm = normalizeHeaderText(raw);
  if (!norm) return { unit: 'Adet', defaulted: false };

  const exact = MATERIAL_UNITS.find((u) => normalizeHeaderText(u) === norm);
  if (exact) return { unit: exact, defaulted: false };

  if (/^(plaka|tabaka|levha|sheet|plk)$/.test(norm)) return { unit: 'Plaka', defaulted: false };
  if (/^(m|mt|mtr|metre|meter|metretul)$/.test(norm)) return { unit: 'Metre', defaulted: false };
  if (/^(ad|adt|adet|pcs|pc|unit|takim|set|paket|kutu)$/.test(norm)) {
    return { unit: 'Adet', defaulted: false };
  }
  if (/^(kg|kilo|kilogram|kgs)$/.test(norm)) return { unit: 'Kg', defaulted: false };
  if (/^(lt|l|litre|liter|ltr)$/.test(norm)) return { unit: 'Litre', defaulted: false };
  if (/^(rulo|roll|top|rl)$/.test(norm)) return { unit: 'Rulo', defaulted: false };

  return { unit: 'Adet', defaulted: true };
}

function detectDelimiter(lines: string[]): '\t' | ';' | ',' {
  const sample = lines.slice(0, 6);
  const candidates: ('\t' | ';' | ',')[] = ['\t', ';', ','];
  let best: '\t' | ';' | ',' = ';';
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sample.map((line) => {
      let inQuotes = false;
      let hits = 0;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === delim && !inQuotes) hits++;
      }
      return hits;
    });
    const nonZero = counts.filter((c) => c > 0);
    if (nonZero.length === 0) continue;
    const total = nonZero.reduce((a, b) => a + b, 0);
    // Prefer tab if pasted from Excel, else highest consistent delimiter count
    const score = delim === '\t' ? total * 1.25 : total;
    if (score > bestScore) {
      bestScore = score;
      best = delim;
    }
  }

  return best;
}

function splitCsvLines(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const cleanText = text.replace(/^\uFEFF/, '');

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if (ch === '\r' && next === '\n') {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      currentRow.push(currentField.trim());
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell !== ''));
}

export function parseDelimitedText(text: string, sourceName = 'Yapıştırılan Liste'): ParsedSheetData {
  const rawLines = text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\n|\r/)
    .filter((l) => l.trim().length > 0);
  if (rawLines.length === 0) {
    return { headers: [], rows: [], sourceName };
  }

  const delimiter = detectDelimiter(rawLines);
  const matrix = splitCsvLines(text, delimiter);
  if (matrix.length === 0) {
    return { headers: [], rows: [], sourceName };
  }

  const colCount = Math.max(...matrix.map((r) => r.length));
  const padded = matrix.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return copy;
  });

  return {
    headers: padded[0],
    rows: padded,
    sourceName,
  };
}

function decodeTextBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('windows-1254').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export async function parseSpreadsheetFile(file: File): Promise<ParsedSheetData> {
  const lower = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();

  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const text = decodeTextBuffer(buffer);
    return parseDelimitedText(text, file.name);
  }

  const workbook = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = workbook.SheetNames.find((name) => {
    const ws = workbook.Sheets[name];
    return ws && ws['!ref'];
  }) || workbook.SheetNames[0];

  if (!firstSheetName) {
    return { headers: [], rows: [], sourceName: file.name };
  }

  const sheet = workbook.Sheets[firstSheetName];
  const rawMatrix = XLSX.utils.sheet_to_json<(string | number | boolean | null)[]>(sheet, {
    header: 1,
    raw: true,
    defval: '',
  });

  const nonEmpty = rawMatrix
    .map((row) =>
      row.map((cell) => {
        if (cell === null || cell === undefined) return '';
        if (typeof cell === 'number') return String(cell);
        return String(cell).trim();
      }),
    )
    .filter((row) => row.some((c) => c !== ''));

  if (nonEmpty.length === 0) {
    return { headers: [], rows: [], sourceName: file.name };
  }

  const colCount = Math.max(...nonEmpty.map((r) => r.length));
  const padded = nonEmpty.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return copy;
  });

  return {
    headers: padded[0],
    rows: padded,
    sourceName: `${file.name} (${firstSheetName})`,
  };
}

export function looksLikeHeaderRow(row: string[]): boolean {
  const joined = row.map(normalizeHeaderText).join(' ');
  const headerKeywords = [
    'sku',
    'stok kodu',
    'malzeme',
    'urun',
    'kategori',
    'birim',
    'miktar',
    'adet',
    'maliyet',
    'fiyat',
    'tedarikci',
    'kritik',
    'ral',
    'ozellik',
  ];
  const hits = headerKeywords.filter((kw) => joined.includes(kw)).length;
  return hits >= 2;
}

export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const normHeaders = headers.map(normalizeHeaderText);
  const used = new Set<number>();

  const findMatch = (patterns: RegExp[]): number | null => {
    for (const pattern of patterns) {
      const idx = normHeaders.findIndex((h, i) => !used.has(i) && h && pattern.test(h));
      if (idx !== -1) {
        used.add(idx);
        return idx;
      }
    }
    return null;
  };

  return {
    sku: findMatch([/^sku$/, /stok kodu/, /malzeme kodu/, /urun kodu/, /^kod$/, /barkod/, /\bsku\b/]),
    name: findMatch([
      /malzeme adi/,
      /urun adi/,
      /stok adi/,
      /^malzeme$/,
      /^aciklama$/,
      /^tanim$/,
      /\bname\b/,
      /adi$/,
    ]),
    category: findMatch([/^kategori$/, /malzeme grubu/, /^grup$/, /category/]),
    unit: findMatch([/^birim$/, /olcu birimi/, /^unit$/, /^uom$/]),
    stockQty: findMatch([
      /acilis stok/,
      /fiziki stok/,
      /^stok$/,
      /stok miktari/,
      /^miktar$/,
      /^adet$/,
      /bakiye/,
      /quantity/,
      /^qty$/,
    ]),
    criticalLevel: findMatch([/kritik/, /min stok/, /minimum/, /esik/, /guvenlik/]),
    unitCost: findMatch([/birim maliyet/, /birim fiyat/, /alis fiyat/, /maliyet/, /fiyat/, /cost/, /price/]),
    supplier: findMatch([/tedarikci/, /firma/, /satici/, /supplier/, /vendor/]),
    ralOrSpec: findMatch([/ral/, /teknik/, /ozellik/, /ebat/, /olcu/, /spec/, /kalinlik/, /renk/]),
  };
}

export function buildPreparedImportRows(
  sheet: ParsedSheetData,
  mapping: ColumnMapping,
  hasHeaderRow: boolean,
  existingMaterials: Material[],
): PreparedImportRow[] {
  const dataRows = hasHeaderRow ? sheet.rows.slice(1) : sheet.rows;
  const existingBySku = new Map<string, Material>();
  for (const m of existingMaterials) {
    existingBySku.set(m.sku.trim().toUpperCase(), m);
  }

  const seenSkus = new Set<string>();

  return dataRows.map((cells, idx) => {
    const readCell = (key: ImportFieldKey): string => {
      const col = mapping[key];
      if (col === null || col < 0 || col >= cells.length) return '';
      return String(cells[col] ?? '').trim();
    };

    const rawSku = readCell('sku').toUpperCase().slice(0, 40);
    const rawName = readCell('name').slice(0, 140);
    const rawCat = readCell('category');
    const rawUnit = readCell('unit');
    const rawStock = readCell('stockQty');
    const rawCritical = readCell('criticalLevel');
    const rawCost = readCell('unitCost');
    const rawSupplier = readCell('supplier').slice(0, 100);
    const rawSpec = readCell('ralOrSpec').slice(0, 100);

    const { category, defaulted: catDefaulted } = normalizeMaterialCategory(rawCat, rawName);
    const { unit, defaulted: unitDefaulted } = normalizeMaterialUnit(rawUnit);

    const stockQty = Math.max(0, Math.round(parseTurkishNumber(rawStock, 0) * 100) / 100);
    const criticalLevel = Math.max(0, Math.round(parseTurkishNumber(rawCritical, 5) * 100) / 100);
    const unitCost = Math.max(0, Math.round(parseTurkishNumber(rawCost, 0) * 100) / 100);

    const errors: string[] = [];
    const warnings: string[] = [];

    if (rawSku.length < 2) {
      errors.push('SKU en az 2 karakter olmalıdır');
    }
    if (rawName.length < 2) {
      errors.push('Malzeme adı en az 2 karakter olmalıdır');
    }

    const inFileDuplicateSku = Boolean(rawSku && seenSkus.has(rawSku));
    if (rawSku) {
      if (inFileDuplicateSku) {
        errors.push('Liste içinde mükerrer SKU');
      }
      seenSkus.add(rawSku);
    }

    if (catDefaulted) {
      warnings.push(`Kategori "${category}" olarak eşleştirildi`);
    }
    if (unitDefaulted) {
      warnings.push(`Birim "Adet" olarak varsayıldı`);
    }
    if (rawStock !== '' && Number.isNaN(Number(parseTurkishNumber(rawStock, Number.NaN)))) {
      warnings.push('Stok değeri okunamadı (0 alındı)');
    }

    const existingMaterial = rawSku ? existingBySku.get(rawSku) : undefined;

    return {
      rowIndex: hasHeaderRow ? idx + 2 : idx + 1,
      selected: errors.length === 0,
      sku: rawSku,
      name: rawName,
      category,
      unit,
      stockQty,
      criticalLevel,
      unitCost,
      supplier: rawSupplier,
      ralOrSpec: rawSpec,
      existingMaterial,
      inFileDuplicateSku,
      errors,
      warnings,
    };
  });
}

const SAMPLE_ROWS = [
  ['SKU', 'Malzeme Adı', 'Kategori', 'Birim', 'Miktar', 'Kritik Seviye', 'Birim Maliyet', 'Tedarikçi', 'Özellik / RAL'],
  ['PLK-003-BYZ', '3mm Opak Beyaz Pleksi Levha (205x305)', 'Pleksi & Akrilik', 'Plaka', '24', '8', '1850', 'Policam Plastik', '205x305cm Parlak Beyaz'],
  ['MDF-018-HAM', '18mm Ham MDF Levha (210x280)', 'Ahşap & MDF', 'Plaka', '40', '15', '940', 'Yıldız Entegre', '18mm E1 Standart'],
  ['PRF-3030-DKP', '30x30x1.5mm DKP Kutu Profil (6m)', 'Metal & Profil', 'Metre', '180', '60', '115', 'Borusan Metal', 'RAL 9005 Elektrostatik Uygun'],
  ['LED-24V-4000K', '24V 120 LED/m Gün Işığı Şerit LED (5m)', 'Aydınlatma & LED', 'Rulo', '18', '6', '420', 'Cata Aydınlatma', '4000K IP20 CRI>90'],
  ['FLY-CST-ORJ', 'Oracal 651 Parlak Siyah Folyo (126cm)', 'Baskı & Folyo', 'Metre', '50', '20', '165', 'İstanbul Reklam', '126cm En · Siyah Mat'],
  ['HRD-MNT-FRN', 'Frenli Gizli Menteşe Takımı', 'Hırdavat & Aksesuar', 'Adet', '250', '50', '48', 'Samet Hırdavat', '110° Yumuşak Kapanış'],
];

export function downloadSampleMaterialCsv(): void {
  const csv = SAMPLE_ROWS.map((row) =>
    row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(';'),
  ).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cross-yapi-depo-ornek-liste.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadSampleMaterialXlsx(): void {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(SAMPLE_ROWS);
  ws['!cols'] = [
    { wch: 16 },
    { wch: 38 },
    { wch: 20 },
    { wch: 10 },
    { wch: 10 },
    { wch: 14 },
    { wch: 14 },
    { wch: 22 },
    { wch: 28 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Depo Malzeme Listesi');
  XLSX.writeFile(wb, 'cross-yapi-depo-ornek-liste.xlsx');
}
