import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, Edit3, Plus, Printer, RotateCcw, Save, Trash2, X } from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { usePreferences } from '../contexts/PreferencesContext';
import { formatCurrency, formatDate } from '../lib/format';
import {
  type CompanySettings,
  type Invoice,
  LOGO_ASSET_PATH,
  type Project,
  type ProjectLineItem,
} from '../types/erp';

export type QuoteVatMode = NonNullable<Project['quoteVatMode']>;

type PdfModalProps =
  | {
      mode: 'quote';
      project: Project;
      companySettings?: CompanySettings | null;
      canEdit?: boolean;
      onSaveQuote?: (payload: {
        lineItems: ProjectLineItem[];
        quoteAmount: number;
        quoteVatMode: QuoteVatMode;
      }) => Promise<void>;
      onClose: () => void;
    }
  | {
      mode: 'invoice';
      invoice: Invoice;
      project?: Project;
      companySettings?: CompanySettings | null;
      onClose: () => void;
    };

const INSTALLMENT_LABELS: Record<Invoice['installmentType'], string> = {
  pesinat: 'Sipariş Başlangıç Peşinatı',
  ara_odeme: 'Üretim Ara Hakediş Ödemesi',
  bakiye: 'Teslimat & Kurulum Bakiyesi',
  ek_is: 'Ek İş / Revizyon Bedeli',
};

const INVOICE_STATUS_LABELS: Record<Invoice['status'], string> = {
  odendi: 'ÖDENDİ',
  kismi: 'KISMİ ÖDENDİ',
  beklemede: 'ÖDEME BEKLİYOR',
  gecikmis: 'VADESİ GEÇMİŞ',
};

const DEFAULT_QUOTE_TERMS = [
  '1. Ödeme Koşulu: %50 Sipariş Onayı ile Peşinat, %50 Sevkiyat Öncesi Bakiye.',
  '2. Üretim Süreci: Numune prototip onayı sonrası seri üretim termin süresi geçerlilik kazanır.',
  '3. Opsiyonel Kurulum: Mağaza içi montaj ve İstanbul dışı nakliye detayları sevkiyat planına göre netleştirilir.',
].join('\n');

const VAT_MODE_OPTIONS: {
  id: QuoteVatMode;
  label: string;
  hint: string;
}[] = [
  {
    id: 'add_vat',
    label: '+ %20 KDV Ekle',
    hint: 'Girilen birim fiyatlar KDV hariçtir; toplam üzerine %20 KDV eklenir.',
  },
  {
    id: 'no_vat',
    label: 'KDV Hariç',
    hint: 'Teklif KDV eklenmeden net tutar üzerinden hazırlanır.',
  },
  {
    id: 'vat_included',
    label: 'Fiyat KDV Dahil',
    hint: 'Girilen tutarlara %20 KDV dahildir; KDV tutarı içinden ayrıştırılır.',
  },
];

function buildInitialQuoteLines(project: Project): ProjectLineItem[] {
  if (project.lineItems && project.lineItems.length > 0) {
    return project.lineItems.map((it) => ({ ...it }));
  }
  const qty = Math.max(1, project.quantity || 1);
  const unitPrice = Math.round((project.quoteAmount || 0) / qty);
  return [
    {
      id: 'q_1',
      name: project.title,
      description: `${project.standType} Üretimi · 8 İstasyonlu Fabrika İmalat, Kalite Kontrol & Paketleme Dahil`,
      quantity: qty,
      unit: 'Adet',
      unitPrice,
      totalPrice: qty * unitPrice,
    },
  ];
}

function sanitizeQuoteLinesForSave(
  lines: ProjectLineItem[],
  fallbackTitle: string,
): ProjectLineItem[] {
  return lines
    .filter(
      (it) =>
        it.name.trim().length > 0 ||
        Number(it.unitPrice) > 0 ||
        (it.description || '').trim().length > 0,
    )
    .slice(0, 50)
    .map((it, idx) => {
      const qty = Math.max(0.01, Number(it.quantity) || 1);
      const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
      return {
        id: it.id || `q_${Date.now()}_${idx}`,
        name: (it.name.trim() || fallbackTitle || `Kalem #${idx + 1}`).slice(0, 140),
        description: (it.description || '').trim().slice(0, 240),
        quantity: qty,
        unit: (it.unit || 'Adet').trim().slice(0, 30) || 'Adet',
        unitPrice,
        totalPrice: Math.round(qty * unitPrice * 100) / 100,
      };
    });
}

export function PdfDocumentModal(props: PdfModalProps) {
  const { L } = usePreferences();
  const sheetRef = useRef<HTMLDivElement>(null);
  const canEditQuote = props.mode === 'quote' && Boolean(props.canEdit);
  const onSaveQuoteProp = props.mode === 'quote' ? props.onSaveQuote : undefined;

  const [downloading, setDownloading] = useState(false);
  const [vatMode, setVatMode] = useState<QuoteVatMode>(
    props.mode === 'quote' ? props.project.quoteVatMode || 'add_vat' : 'add_vat',
  );
  const [showEditor, setShowEditor] = useState(canEditQuote);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [savingQuote, setSavingQuote] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<'saved' | 'error' | null>(null);

  const defaultServiceTitle =
    props.mode === 'quote' ? props.project.title : props.invoice.projectTitle;
  const defaultServiceDesc =
    props.mode === 'quote'
      ? `${props.project.standType} Üretimi · 8 İstasyonlu Fabrika İmalat, Kalite Kontrol & Paketleme Dahil`
      : `${INSTALLMENT_LABELS[props.invoice.installmentType]}${props.invoice.notes ? ` · ${props.invoice.notes}` : ''}`;
  const defaultTerms =
    props.mode === 'quote'
      ? DEFAULT_QUOTE_TERMS
      : [
          `1. Ödemelerinizi fatura numarası (${props.invoice.invoiceNo}) açıklaması ile kurumsal banka hesaplarımıza yapabilirsiniz.`,
          '2. Bu belge Cross Yapı Tasarım ERP sistemi üzerinden üretilmiş resmi hakediş / fatura özet formudur.',
        ].join('\n');

  const [serviceTitle, setServiceTitle] = useState(defaultServiceTitle);
  const [serviceDescription, setServiceDescription] = useState(defaultServiceDesc);
  const [quoteLines, setQuoteLines] = useState<ProjectLineItem[]>(() =>
    props.mode === 'quote' ? buildInitialQuoteLines(props.project) : [],
  );
  const [commercialTerms, setCommercialTerms] = useState(defaultTerms);

  useEffect(() => {
    document.body.classList.add('has-print-portal');
    return () => {
      document.body.classList.remove('has-print-portal');
    };
  }, []);

  const persistQuoteToCloud = useCallback(
    async (linesToSave: ProjectLineItem[], modeToSave: QuoteVatMode) => {
      if (props.mode !== 'quote' || !props.canEdit || !onSaveQuoteProp) return;
      const cleanLines = sanitizeQuoteLinesForSave(linesToSave, props.project.title);
      const rawTotal = cleanLines.reduce(
        (sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0),
        0,
      );
      const netQuoteAmount =
        modeToSave === 'vat_included' ? Math.round(rawTotal / 1.2) : Math.round(rawTotal);

      setSavingQuote(true);
      setSaveFeedback(null);
      try {
        await onSaveQuoteProp({
          lineItems: cleanLines,
          quoteAmount: netQuoteAmount,
          quoteVatMode: modeToSave,
        });
        setIsDirty(false);
        setSaveFeedback('saved');
      } catch (err) {
        console.error('Teklif kaydedilemedi:', err);
        setSaveFeedback('error');
      } finally {
        setSavingQuote(false);
      }
    },
    [props, onSaveQuoteProp],
  );

  // Auto-save edited quote lines & VAT mode after short pause so prices are never lost
  useEffect(() => {
    if (!isDirty || !canEditQuote || props.mode !== 'quote' || !onSaveQuoteProp) return;
    const timer = window.setTimeout(() => {
      void persistQuoteToCloud(quoteLines, vatMode);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [isDirty, canEditQuote, props.mode, onSaveQuoteProp, quoteLines, vatMode, persistQuoteToCloud]);

  const handleCloseModal = async () => {
    if (isDirty && canEditQuote && props.mode === 'quote' && onSaveQuoteProp) {
      await persistQuoteToCloud(quoteLines, vatMode);
    }
    props.onClose();
  };

  const handleResetTexts = () => {
    setServiceTitle(defaultServiceTitle);
    setServiceDescription(defaultServiceDesc);
    if (props.mode === 'quote') {
      setQuoteLines(buildInitialQuoteLines(props.project));
      setVatMode(props.project.quoteVatMode || 'add_vat');
      setIsDirty(false);
    }
    setCommercialTerms(defaultTerms);
  };

  const company = {
    companyName:
      props.companySettings?.companyName ||
      'Cross Yapı Tasarım Stand Hizmetleri İnş. ve Mob. San. Tic. Ltd. Şti.',
    address:
      props.companySettings?.address ||
      'Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul',
    phone: props.companySettings?.phone || '+90 212 283 17 07',
    email: props.companySettings?.email || 'info@crossyapi.com',
    website: props.companySettings?.website || 'https://crossyapi.com',
    taxOffice: props.companySettings?.taxOffice || 'Esenyurt V.D.',
  };

  const today = new Date();
  const todayStr = today.toISOString().slice(0, 10);
  const validityDate = new Date(today.getTime() + 15 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const rawBaseAmount =
    props.mode === 'quote'
      ? quoteLines.reduce(
          (sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0),
          0,
        )
      : props.invoice.amount || 0;

  const netSubtotal =
    vatMode === 'vat_included' ? Math.round(rawBaseAmount / 1.2) : Math.round(rawBaseAmount);
  const vatAmount =
    vatMode === 'no_vat'
      ? 0
      : vatMode === 'vat_included'
        ? Math.round(rawBaseAmount) - netSubtotal
        : Math.round(netSubtotal * 0.2);
  const grandTotal = netSubtotal + vatAmount;

  const fileName =
    props.mode === 'quote'
      ? `CrossYapi-Fiyat-Teklif-Formu-${props.project.code}.pdf`
      : `CrossYapi-Fatura-Formu-${props.invoice.invoiceNo}.pdf`;

  const termLines = commercialTerms
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setDownloading(true);
    setPdfError(null);
    try {
      if (isDirty && canEditQuote && props.mode === 'quote' && props.onSaveQuote) {
        await persistQuoteToCloud(quoteLines, vatMode);
      }

      const dataUrl = await toPng(sheetRef.current, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        skipFonts: true,
        cacheBust: true,
      });

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedHeight = (imgProps.height * pdfWidth) / imgProps.width;

      if (renderedHeight <= pdfHeight) {
        pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, renderedHeight);
      } else {
        const fitWidth = (imgProps.width * pdfHeight) / imgProps.height;
        const offsetX = (pdfWidth - fitWidth) / 2;
        pdf.addImage(dataUrl, 'PNG', offsetX, 0, fitWidth, pdfHeight);
      }

      pdf.save(fileName);
    } catch (err) {
      console.error('PDF generation failed:', err);
      setPdfError(
        L(
          'PDF dosyası oluşturulurken bir hata oluştu. Lütfen tekrar deneyin.',
          'An error occurred while generating the PDF file. Please try again.',
        ),
      );
    } finally {
      setDownloading(false);
    }
  };

  const vatOptionsLocalized = [
    {
      id: 'add_vat' as QuoteVatMode,
      label: L('+ %20 KDV Ekle', '+ 20% VAT'),
      hint: L(
        'Girilen birim fiyatlar KDV hariçtir; toplam üzerine %20 KDV eklenir.',
        'Entered unit prices exclude VAT; 20% VAT is added on top of the subtotal.',
      ),
    },
    {
      id: 'no_vat' as QuoteVatMode,
      label: L('KDV Hariç', 'Excl. VAT'),
      hint: L(
        'Teklif KDV eklenmeden net tutar üzerinden hazırlanır.',
        'Quote is prepared on net amount without adding VAT.',
      ),
    },
    {
      id: 'vat_included' as QuoteVatMode,
      label: L('Fiyat KDV Dahil', 'Incl. 20% VAT'),
      hint: L(
        'Girilen tutarlara %20 KDV dahildir; KDV tutarı içinden ayrıştırılır.',
        'Entered amounts include 20% VAT; VAT portion is extracted automatically.',
      ),
    },
  ];
  const activeVatMeta = vatOptionsLocalized.find((o) => o.id === vatMode) || vatOptionsLocalized[0];

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-3 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="max-w-[840px] mx-auto space-y-4 print:max-w-none print:space-y-0">
        {/* Top Action Toolbar (Hidden when printing) */}
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-col gap-3 sticky top-2 z-10 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {props.mode === 'quote'
                  ? `${L('Fiyat Teklif Formu Önizleme', 'Price Quote Form Preview')} · ${props.project.code}`
                  : `${L('Fatura Formu Önizleme', 'Invoice Form Preview')} · ${props.invoice.invoiceNo}`}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('A4 baskıya ve resmi PDF çıktısına hazır format', 'Ready for A4 print and official PDF export')}
                {canEditQuote && savingQuote && (
                  <span className="ml-2 text-amber-700 dark:text-amber-300 font-medium">
                    · {L('Kaydediliyor...', 'Saving...')}
                  </span>
                )}
                {canEditQuote && !savingQuote && saveFeedback === 'saved' && !isDirty && (
                  <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-medium">
                    · {L('Buluta kaydedildi', 'Saved to cloud')}
                  </span>
                )}
                {canEditQuote && saveFeedback === 'error' && (
                  <span className="ml-2 text-red-600 dark:text-red-400 font-medium">
                    · {L('Kayıt hatası', 'Save error')}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {(props.mode === 'invoice' || canEditQuote) && (
                <button
                  type="button"
                  onClick={() => setShowEditor((s) => !s)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                    showEditor
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                      : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>
                    {showEditor
                      ? L('Düzenlemeyi Gizle', 'Hide Editor')
                      : L('Fiyat & Metin Düzenle', 'Edit Prices & Text')}
                  </span>
                </button>
              )}

              {canEditQuote && props.mode === 'quote' && props.onSaveQuote && (
                <button
                  type="button"
                  disabled={savingQuote}
                  onClick={() => void persistQuoteToCloud(quoteLines, vatMode)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-60 ${
                    isDirty
                      ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {saveFeedback === 'saved' && !isDirty ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {savingQuote
                      ? L('Kaydediliyor...', 'Saving...')
                      : isDirty
                        ? L('Teklifi Kaydet', 'Save Quote')
                        : L('Kaydedildi', 'Saved')}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{L('Yazdır', 'Print')}</span>
              </button>

              <button
                type="button"
                disabled={downloading}
                onClick={handleDownloadPdf}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloading ? L('PDF Hazırlanıyor...', 'Preparing PDF...') : L('PDF İndir', 'Download PDF')}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleCloseModal()}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg cursor-pointer"
                aria-label={L('Kapat', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Explicit VAT Calculation Mode Selector */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-xs">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {vatOptionsLocalized.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setVatMode(opt.id);
                    if (canEditQuote) setIsDirty(true);
                  }}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    vatMode === opt.id
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">{activeVatMeta.hint}</span>
          </div>
        </div>

        {/* Live Text Editor Panel (Hidden in PDF & Print) */}
        {showEditor && (
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-sm">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {props.mode === 'quote'
                    ? L('Teklif Satırlarını & Fiyatları Düzenle', 'Edit Quote Lines & Prices')
                    : L('PDF Öncesi Fatura Metinlerini Özelleştir', 'Customize Invoice Texts Before PDF')}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {props.mode === 'quote'
                    ? L(
                        'Girdiğiniz fiyatlar otomatik olarak projeye kaydedilir ve A4 teklif formuna anında yansır.',
                        'Entered prices are automatically saved to the project and reflected immediately on the A4 quote.',
                      )
                    : L(
                        'Burada yaptığınız değişiklikler aşağıdaki belge önizlemesine ve indirilen PDF dosyasına anında yansır.',
                        'Changes made here appear immediately in the document preview below and in the downloaded PDF.',
                      )}
                </div>
              </div>
              <button
                type="button"
                onClick={handleResetTexts}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{L('Varsayılana Dön', 'Reset to Default')}</span>
              </button>
            </div>

            {props.mode === 'quote' ? (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    {L('Teklif Kalemleri', 'Quote Items')} (
                    {vatMode === 'vat_included'
                      ? L('Birim Fiyat: KDV Dahil', 'Unit Price: VAT Included')
                      : L('Birim Fiyat: KDV Hariç', 'Unit Price: VAT Excluded')}
                    )
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setQuoteLines((prev) => [
                        ...prev,
                        {
                          id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                          name: '',
                          description: '',
                          quantity: 1,
                          unit: 'Adet',
                          unitPrice: 0,
                          totalPrice: 0,
                        },
                      ]);
                      setIsDirty(true);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{L('Satır Ekle', 'Add Line')}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {quoteLines.map((line, idx) => (
                    <div
                      key={line.id}
                      className="p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                        <div className="sm:col-span-5">
                          <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                            {L('Ürün / Hizmet Adı', 'Product / Service Name')}
                          </label>
                          <input
                            value={line.name}
                            onChange={(e) => {
                              setQuoteLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id ? { ...l, name: e.target.value } : l,
                                ),
                              );
                              setIsDirty(true);
                            }}
                            placeholder={L(
                              `Kalem ${idx + 1} ürün / hizmet adı...`,
                              `Item ${idx + 1} product / service name...`,
                            )}
                            className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                            {L('Miktar', 'Quantity')}
                          </label>
                          <input
                            type="number"
                            min={0.01}
                            step="any"
                            value={line.quantity}
                            onChange={(e) => {
                              setQuoteLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id
                                    ? { ...l, quantity: Number(e.target.value) }
                                    : l,
                                ),
                              );
                              setIsDirty(true);
                            }}
                            placeholder={L('Miktar', 'Qty')}
                            className="w-full px-2 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                            {L('Birim', 'Unit')}
                          </label>
                          <select
                            value={line.unit || 'Adet'}
                            onChange={(e) => {
                              setQuoteLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id ? { ...l, unit: e.target.value } : l,
                                ),
                              );
                              setIsDirty(true);
                            }}
                            className="w-full px-2 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                          >
                            {[
                              { value: 'Adet', label: L('Adet', 'Pcs') },
                              { value: 'Set', label: L('Set', 'Set') },
                              { value: 'Kalem', label: L('Kalem', 'Line') },
                              { value: 'm²', label: 'm²' },
                              { value: 'Hizmet', label: L('Hizmet', 'Service') },
                            ].map((u) => (
                              <option key={u.value} value={u.value}>
                                {u.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                            {vatMode === 'vat_included'
                              ? L('Fiyat (KDV Dahil)', 'Price (VAT Incl.)')
                              : L('Birim Fiyat (₺)', 'Unit Price (₺)')}
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={line.unitPrice}
                            onChange={(e) => {
                              setQuoteLines((prev) =>
                                prev.map((l) =>
                                  l.id === line.id
                                    ? { ...l, unitPrice: Number(e.target.value) }
                                    : l,
                                ),
                              );
                              setIsDirty(true);
                            }}
                            placeholder={L('Birim Fiyat', 'Unit Price')}
                            className="w-full px-2 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div className="sm:col-span-1 flex justify-end pt-3">
                          {quoteLines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                setQuoteLines((prev) => prev.filter((l) => l.id !== line.id));
                                setIsDirty(true);
                              }}
                              className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              title={L('Satırı Sil', 'Delete Line')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        value={line.description || ''}
                        onChange={(e) => {
                          setQuoteLines((prev) =>
                            prev.map((l) =>
                              l.id === line.id ? { ...l, description: e.target.value } : l,
                            ),
                          );
                          setIsDirty(true);
                        }}
                        placeholder={L('Opsiyonel kalem açıklaması...', 'Optional line description...')}
                        className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-[11px]"
                      />
                    </div>
                  ))}
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L(
                      'Ticari Şartlar & Teslimat Koşulları (Her satır ayrı madde olarak basılır)',
                      'Commercial & Delivery Terms (Each line prints as a separate clause)',
                    )}
                  </label>
                  <textarea
                    rows={3}
                    value={commercialTerms}
                    onChange={(e) => setCommercialTerms(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs leading-relaxed"
                  />
                </div>

                {canEditQuote && props.onSaveQuote && (
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={savingQuote}
                      onClick={() => void persistQuoteToCloud(quoteLines, vatMode)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-60 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>
                        {savingQuote
                          ? L('Kaydediliyor...', 'Saving...')
                          : L('Fiyatları Projeye Kaydet', 'Save Prices to Project')}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Fatura Kalem Başlığı', 'Invoice Line Title')}
                  </label>
                  <input
                    value={serviceTitle}
                    onChange={(e) => setServiceTitle(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Hizmet / Ürün Açıklaması', 'Service / Product Description')}
                  </label>
                  <input
                    value={serviceDescription}
                    onChange={(e) => setServiceDescription(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Ödeme & Banka Bilgilendirmesi', 'Payment & Bank Information')}
                  </label>
                  <textarea
                    rows={3}
                    value={commercialTerms}
                    onChange={(e) => setCommercialTerms(e.target.value)}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs leading-relaxed"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {pdfError && (
          <div className="no-print p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg text-xs text-red-700 dark:text-red-300">
            {pdfError}
          </div>
        )}

        {/* A4 Sheet Wrapper */}
        <div className="overflow-x-auto pb-4 print:overflow-visible print:pb-0">
          <div
            ref={sheetRef}
            style={{ backgroundColor: '#ffffff', color: '#0f172a', width: '794px', minHeight: '1123px' }}
            className="mx-auto border border-slate-200 shadow-sm p-10 flex flex-col justify-between print:border-0 print:shadow-none"
          >
            <div className="space-y-6">
              {/* Document Header */}
              <div className="flex items-start justify-between gap-6 pb-5 border-b-2 border-slate-900">
                <div className="flex items-start gap-4">
                  <img
                    src={LOGO_ASSET_PATH}
                    alt="Cross Yapı Tasarım"
                    className="h-16 w-16 object-contain border border-slate-200 rounded-lg p-1 bg-white shrink-0"
                  />
                  <div className="space-y-0.5 max-w-sm">
                    <div className="text-sm font-bold text-slate-900 leading-tight">
                      {company.companyName}
                    </div>
                    <div className="text-[11px] text-slate-600">{company.address}</div>
                    <div className="text-[11px] text-slate-600">
                      Tel: {company.phone} · {company.email}
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {company.website} · Vergi Dairesi: {company.taxOffice}
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-1">
                  <div className="text-lg font-bold tracking-tight text-slate-900">
                    {props.mode === 'quote' ? 'FİYAT TEKLİF FORMU' : 'FATURA FORMU'}
                  </div>
                  <div className="text-xs font-mono font-semibold text-slate-800">
                    {props.mode === 'quote'
                      ? `Belge No: TKL-${props.project.code}`
                      : `Fatura No: ${props.invoice.invoiceNo}`}
                  </div>
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    Düzenleme Tarihi: {formatDate(todayStr)}
                  </div>
                  {props.mode === 'quote' ? (
                    <div className="text-[11px] text-slate-600 tabular-nums">
                      Geçerlilik Tarihi: {formatDate(validityDate)}
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-600 tabular-nums">
                      Vade Tarihi: {formatDate(props.invoice.dueDate)}
                    </div>
                  )}
                </div>
              </div>

              {/* Client & Document Metadata Grid */}
              {props.mode === 'quote' ? (
                <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Müşteri / Marka Bilgileri
                    </div>
                    <div className="text-sm font-bold text-slate-900">{props.project.brandName}</div>
                    <div className="text-slate-700">
                      Mağaza / Zincir: {props.project.storeChain || 'Kurumsal Mağaza Ağı'}
                    </div>
                    <div className="text-slate-700">Proje Kodu: {props.project.code}</div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Üretim & Termin Özeti
                    </div>
                    <div className="text-slate-800 font-medium">{props.project.title}</div>
                    <div className="text-slate-700 tabular-nums">
                      Stand Tipi: {props.project.standType} · Miktar: {props.project.quantity} Adet
                    </div>
                    <div className="text-slate-700 tabular-nums">
                      Hedef Termin: {formatDate(props.project.deadline)}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Sayın / Müşteri Marka
                    </div>
                    <div className="text-sm font-bold text-slate-900">{props.invoice.brandName}</div>
                    <div className="text-slate-700">İlgili Proje: {props.invoice.projectTitle}</div>
                    {props.project && (
                      <div className="text-slate-700">
                        Proje Kodu: {props.project.code} · {props.project.standType} (
                        {props.project.quantity} Adet)
                      </div>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      Ödeme & Tahsilat Bilgisi
                    </div>
                    <div className="text-slate-800 font-medium">
                      {INSTALLMENT_LABELS[props.invoice.installmentType]}
                    </div>
                    <div className="text-slate-700">
                      Durum:{' '}
                      <span className="font-semibold text-slate-900">
                        {INVOICE_STATUS_LABELS[props.invoice.status]}
                      </span>
                    </div>
                    <div className="text-slate-700 tabular-nums">
                      Ödenen Tutar: {formatCurrency(props.invoice.paidAmount)}
                    </div>
                  </div>
                </div>
              )}

              {/* Financial Line Items Table */}
              <div className="space-y-2">
                <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  {props.mode === 'quote' ? 'Teklif Kalemleri' : 'Fatura / Hakediş Kalemleri'}
                </div>
                <table className="w-full text-left border-collapse border border-slate-200 text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-white">
                      <th className="py-2.5 px-3 font-medium w-10">#</th>
                      <th className="py-2.5 px-3 font-medium">Hizmet / Ürün Açıklaması</th>
                      <th className="py-2.5 px-3 font-medium text-right w-24">Miktar</th>
                      <th className="py-2.5 px-3 font-medium text-right w-32">Birim Fiyat</th>
                      <th className="py-2.5 px-3 font-medium text-right w-32">Tutar (Net)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {props.mode === 'quote' ? (
                      quoteLines.map((line, idx) => {
                        const qty = Math.max(0.01, Number(line.quantity) || 1);
                        const rawUnit = Number(line.unitPrice) || 0;
                        const rawLineTotal = qty * rawUnit;
                        const netUnit =
                          vatMode === 'vat_included' ? Math.round(rawUnit / 1.2) : rawUnit;
                        const netLineTotal =
                          vatMode === 'vat_included'
                            ? Math.round(rawLineTotal / 1.2)
                            : Math.round(rawLineTotal);
                        return (
                          <tr key={line.id}>
                            <td className="py-3 px-3 font-mono text-slate-600">{idx + 1}</td>
                            <td className="py-3 px-3">
                              <div className="font-semibold text-slate-900">
                                {line.name || props.project.title}
                              </div>
                              {line.description?.trim() && (
                                <div className="text-[11px] text-slate-600 mt-0.5">
                                  {line.description.trim()}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">
                              {qty} {line.unit || 'Adet'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums">
                              {formatCurrency(netUnit)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {formatCurrency(netLineTotal)}
                            </td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td className="py-3 px-3 font-mono text-slate-600">1</td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900">
                            {serviceTitle || props.invoice.projectTitle}
                          </div>
                          {serviceDescription.trim() && (
                            <div className="text-[11px] text-slate-600 mt-0.5">
                              {serviceDescription.trim()}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">1 Kalem</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          {formatCurrency(netSubtotal)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatCurrency(netSubtotal)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Financial Totals Block */}
              <div className="flex justify-end">
                <div className="w-80 border border-slate-200 rounded-lg overflow-hidden text-xs">
                  <div className="flex items-center justify-between px-4 py-2 bg-slate-50 border-b border-slate-200">
                    <span className="text-slate-600">Ara Toplam (KDV Hariç)</span>
                    <span className="font-mono tabular-nums font-medium text-slate-900">
                      {formatCurrency(netSubtotal)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2 bg-slate-50 border-b border-slate-200">
                    <span className="text-slate-600">
                      {vatMode === 'no_vat' ? 'KDV' : 'KDV (%20)'}
                    </span>
                    <span className="font-mono tabular-nums font-medium text-slate-900">
                      {vatMode === 'no_vat' ? 'Hariç' : formatCurrency(vatAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-2.5 bg-slate-900 text-white">
                    <span className="font-semibold">
                      {vatMode === 'no_vat'
                        ? 'GENEL TOPLAM (KDV HARİÇ)'
                        : 'GENEL TOPLAM (KDV DAHİL)'}
                    </span>
                    <span className="font-mono tabular-nums font-bold text-sm">
                      {formatCurrency(grandTotal)}
                    </span>
                  </div>
                  {props.mode === 'invoice' && (
                    <div className="flex items-center justify-between px-4 py-2 bg-white border-t border-slate-200">
                      <span className="text-slate-600">Tahsil Edilen / Kalan Bakiye</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {formatCurrency(props.invoice.paidAmount)} /{' '}
                        {formatCurrency(Math.max(0, rawBaseAmount - props.invoice.paidAmount))}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Terms & Notes */}
              {termLines.length > 0 && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 text-[11px] text-slate-700 space-y-1">
                  <div className="font-semibold text-slate-900 text-xs mb-1">
                    {props.mode === 'quote'
                      ? 'Ticari Şartlar & Teslimat Koşulları'
                      : 'Ödeme & Banka Bilgilendirmesi'}
                  </div>
                  {termLines.map((line, i) => (
                    <div key={i}>{line}</div>
                  ))}
                </div>
              )}
            </div>

            {/* Bottom Signature Blocks */}
            <div className="pt-8 mt-8 border-t border-slate-200 grid grid-cols-2 gap-8 text-xs">
              <div className="border border-slate-200 rounded-lg p-4 h-28 flex flex-col justify-between">
                <div className="font-semibold text-slate-900">
                  CROSS YAPI TASARIM · YETKİLİ KAŞE & İMZA
                </div>
                <div className="text-[11px] text-slate-500">
                  Osmangazi Mah. Esenyurt / İstanbul · {formatDate(todayStr)}
                </div>
              </div>
              <div className="border border-slate-200 rounded-lg p-4 h-28 flex flex-col justify-between">
                <div className="font-semibold text-slate-900">
                  {props.mode === 'quote'
                    ? `MÜŞTERİ ONAYI · ${props.project.brandName.toUpperCase()}`
                    : `TESLİM ALAN / CARİ HESAP · ${props.invoice.brandName.toUpperCase()}`}
                </div>
                <div className="text-[11px] text-slate-500">Tarih / Yetkili Ad Soyad / İmza</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
