import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { QRCodeSVG } from 'qrcode.react';
import { usePreferences } from '../contexts/PreferencesContext';
import { formatDate } from '../lib/format';
import {
  buildDefaultExportPackingList,
  type CompanySettings,
  LOGO_ASSET_PATH,
  type Project,
  type WorkOrder,
} from '../types/erp';

interface ShippingLabelModalProps {
  workOrder: WorkOrder;
  project?: Project;
  brandCity?: string;
  companySettings?: CompanySettings | null;
  onClose: () => void;
}

export interface ExpandedLabel {
  seq: number;
  total: number;
  packageCode: string;
  packageType: string;
  description: string;
  dimsCm: string;
  grossPerPkgKg: number;
  netPerPkgKg: number;
}

export function expandShippingLabels(packingList: {
  items: {
    packageNo: string;
    packageType: string;
    packageCount: number;
    description: string;
    lengthCm: number;
    widthCm: number;
    heightCm: number;
    netWeightKg: number;
    grossWeightKg: number;
  }[];
}): ExpandedLabel[] {
  const totalPkgs = packingList.items.reduce(
    (s, it) => s + Math.max(1, Number(it.packageCount) || 1),
    0,
  );
  const list: ExpandedLabel[] = [];
  let counter = 0;
  for (const item of packingList.items) {
    const cnt = Math.max(1, Number(item.packageCount) || 1);
    const grossEach = Math.round(((Number(item.grossWeightKg) || 0) / cnt) * 10) / 10;
    const netEach = Math.round(((Number(item.netWeightKg) || 0) / cnt) * 10) / 10;
    for (let i = 0; i < cnt; i += 1) {
      counter += 1;
      list.push({
        seq: counter,
        total: totalPkgs,
        packageCode:
          cnt === 1
            ? item.packageNo
            : `${item.packageNo.split('/')[0].trim()}-${String(counter).padStart(2, '0')}`,
        packageType: item.packageType,
        description: item.description,
        dimsCm: `${item.lengthCm}×${item.widthCm}×${item.heightCm} cm`,
        grossPerPkgKg: grossEach,
        netPerPkgKg: netEach,
      });
    }
  }
  return list;
}

export function chunkShippingLabels(
  labels: ExpandedLabel[],
  layoutMode: 'a4_grid' | 'thermal_10x15',
): ExpandedLabel[][] {
  const perPage = layoutMode === 'thermal_10x15' ? 1 : 4;
  const pages: ExpandedLabel[][] = [];
  for (let i = 0; i < labels.length; i += perPage) {
    pages.push(labels.slice(i, i + perPage));
  }
  return pages.length > 0 ? pages : [[]];
}

export function ShippingLabelModal({
  workOrder,
  project,
  brandCity,
  companySettings,
  onClose,
}: ShippingLabelModalProps) {
  const { L } = usePreferences();
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [layoutMode, setLayoutMode] = useState<'a4_grid' | 'thermal_10x15'>('a4_grid');
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    document.body.classList.add('has-print-portal');
    return () => {
      document.body.classList.remove('has-print-portal');
    };
  }, []);

  const packingList = useMemo(
    () => workOrder.packingList || buildDefaultExportPackingList(workOrder, project, brandCity),
    [workOrder, project, brandCity],
  );

  const labels = useMemo(() => expandShippingLabels(packingList), [packingList]);
  const labelPages = useMemo(
    () => chunkShippingLabels(labels, layoutMode),
    [labels, layoutMode],
  );

  const companyName = companySettings?.companyName || 'Cross Yapı Tasarım Ltd. Şti.';
  const trackingNo = workOrder.shippingData?.carrier?.trackingNumber || `TRK-${workOrder.code}`;
  const isFragile = Boolean(
    project?.acrylicSpec || project?.ledSpec || /pleksi|led|ayna|cam/i.test(workOrder.specsSummary || ''),
  );

  const handleDownloadPdf = async () => {
    const activePages = pageRefs.current.slice(0, labelPages.length).filter(Boolean) as HTMLDivElement[];
    if (activePages.length === 0) return;
    setDownloading(true);
    setErrorMsg(null);
    try {
      const targetWidth = layoutMode === 'thermal_10x15' ? 420 : 794;
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: layoutMode === 'thermal_10x15' ? [100, 150] : 'a4',
      });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      for (let i = 0; i < activePages.length; i += 1) {
        const dataUrl = await toPng(activePages[i], {
          pixelRatio: 2,
          backgroundColor: '#ffffff',
          skipFonts: true,
          cacheBust: true,
          width: targetWidth,
          style: { margin: '0' },
        });
        if (i > 0) {
          pdf.addPage(layoutMode === 'thermal_10x15' ? [100, 150] : 'a4', 'portrait');
        }
        const imgProps = pdf.getImageProperties(dataUrl);
        const renderedHeight = (imgProps.height * pdfWidth) / imgProps.width;
        const fitHeight = Math.min(renderedHeight, pdfHeight);
        const fitWidth =
          renderedHeight > pdfHeight ? (imgProps.width * pdfHeight) / imgProps.height : pdfWidth;
        pdf.addImage(dataUrl, 'PNG', (pdfWidth - fitWidth) / 2, 0, fitWidth, fitHeight);
      }

      pdf.save(`CrossYapi-Koli-Etiket-${workOrder.code}.pdf`);
    } catch (err) {
      console.error('Shipping label PDF failed:', err);
      setErrorMsg(
        L(
          'Koli etiket PDF dosyası oluşturulurken hata oluştu.',
          'Failed to generate shipping label PDF.',
        ),
      );
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-3 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="max-w-[920px] mx-auto space-y-4 print:max-w-none print:space-y-0">
        {/* Toolbar */}
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 sticky top-2 z-10 shadow-sm">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {L('Koli & Palet Barkod / Shipping Mark Etiketleri', 'Box & Pallet Barcode / Shipping Mark Labels')} · {workOrder.code}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {L('Toplam', 'Total')} {labels.length} {L('kap etiketi', 'package labels')} (1/{labels.length} – {labels.length}/{labels.length}) · {labelPages.length} {L('sayfa', 'page(s)')}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={layoutMode}
              onChange={(e) => setLayoutMode(e.target.value as 'a4_grid' | 'thermal_10x15')}
              className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="a4_grid">{L('A4 Sayfa (2×2 Etiket Düzeni)', 'A4 Page (2×2 Label Grid)')}</option>
              <option value="thermal_10x15">{L('10×15 cm Termal Barkod Çıktısı', '10×15 cm Thermal Barcode Output')}</option>
            </select>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{L('Yazdır', 'Print')}</span>
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{downloading ? L('Hazırlanıyor...', 'Preparing...') : L('PDF İndir', 'Download PDF')}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg cursor-pointer"
              aria-label={L('Kapat', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="no-print p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        {/* Paginated Label Sheets */}
        <div className="overflow-x-auto pb-4 space-y-6 print:overflow-visible print:pb-0 print:space-y-0">
          {labelPages.map((pageLabels, pageIndex) => {
            const isLastPage = pageIndex === labelPages.length - 1;
            return (
              <div
                key={pageIndex}
                ref={(el) => {
                  pageRefs.current[pageIndex] = el;
                }}
                style={{
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  width: layoutMode === 'thermal_10x15' ? '420px' : '794px',
                }}
                className={`mx-auto p-5 border border-slate-200 shadow-sm print:border-0 print:shadow-none ${
                  layoutMode === 'a4_grid' ? 'grid grid-cols-2 gap-4' : 'space-y-4'
                } ${!isLastPage ? 'print:break-after-page' : ''}`}
              >
                {pageLabels.map((lbl) => (
                  <div
                    key={lbl.seq}
                    className="border-2 border-slate-900 rounded-lg p-4 flex flex-col justify-between bg-white break-inside-avoid"
                    style={{ minHeight: layoutMode === 'thermal_10x15' ? '520px' : '360px' }}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2 pb-2 border-b-2 border-slate-900">
                        <div className="flex items-center gap-2 min-w-0">
                          <img
                            src={LOGO_ASSET_PATH}
                            alt="Cross Yapı"
                            className="w-9 h-9 object-contain border border-slate-200 rounded p-0.5 bg-white shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-slate-900 truncate">
                              {companyName}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {workOrder.code} · {trackingNo}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold">
                            KAP / PKG
                          </div>
                          <div className="text-xl font-mono font-extrabold text-slate-900 leading-none tabular-nums">
                            {lbl.seq} / {lbl.total}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                          ALICI / CONSIGNEE
                        </div>
                        <div className="text-sm font-bold text-slate-900 leading-tight">
                          {packingList.consigneeName}
                        </div>
                        <div className="text-[11px] text-slate-700 leading-snug">
                          {packingList.consigneeAddress || project?.storeChain || 'Mağaza / Depo Teslim'}
                        </div>
                        <div className="text-[11px] font-semibold text-slate-900">
                          Varış: {packingList.destinationCountry} · {packingList.incoterms}
                        </div>
                      </div>

                      <div className="p-2 bg-slate-50 border border-slate-200 rounded text-[11px] space-y-0.5">
                        <div className="font-semibold text-slate-900 truncate">
                          {workOrder.projectTitle}
                        </div>
                        <div className="text-slate-600 line-clamp-2">{lbl.description}</div>
                      </div>
                    </div>

                    <div className="pt-2.5 mt-2 border-t border-slate-300 flex items-end justify-between gap-3">
                      <div className="space-y-1 text-[11px] flex-1 min-w-0">
                        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono">
                          <div>
                            <span className="text-slate-500">Kap: </span>
                            <span className="font-bold">{lbl.packageCode}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Tip: </span>
                            <span className="font-semibold">{lbl.packageType.split(' ')[0]}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Brüt: </span>
                            <span className="font-bold tabular-nums">{lbl.grossPerPkgKg} kg</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Net: </span>
                            <span className="tabular-nums">{lbl.netPerPkgKg} kg</span>
                          </div>
                        </div>
                        <div className="text-[10px] font-mono text-slate-600">
                          Ölçü: {lbl.dimsCm} · Tarih: {formatDate(packingList.issueDate)}
                        </div>

                        {/* Handling Symbols */}
                        <div className="flex items-center gap-2 pt-1 text-[10px] font-semibold text-slate-800">
                          {isFragile && (
                            <span className="px-1.5 py-0.5 border border-slate-800 rounded">
                              KIRILIR / FRAGILE
                            </span>
                          )}
                          <span className="px-1.5 py-0.5 border border-slate-800 rounded">
                            ↑ DİK TUTUNUZ
                          </span>
                          <span className="px-1.5 py-0.5 border border-slate-800 rounded">
                            KURU TUTUNUZ
                          </span>
                        </div>
                      </div>

                      <div className="p-1.5 border border-slate-300 rounded bg-white shrink-0">
                        <QRCodeSVG
                          value={`${workOrder.code}|${lbl.seq}/${lbl.total}|${packingList.consigneeName}|${trackingNo}`}
                          size={72}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
