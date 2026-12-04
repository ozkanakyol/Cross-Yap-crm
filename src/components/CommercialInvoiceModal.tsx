import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Download, Edit3, FileSpreadsheet, Printer, Save, X } from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { usePreferences } from '../contexts/PreferencesContext';
import { auth, db } from '../lib/firebase';
import { downloadCsv, formatDate } from '../lib/format';
import {
  buildDefaultExportPackingList,
  buildDefaultWorkOrderShipping,
  type CommercialInvoiceData,
  type CompanySettings,
  LOGO_ASSET_PATH,
  type PackingListLanguage,
  type Project,
  type WorkOrder,
} from '../types/erp';

interface CommercialInvoiceModalProps {
  workOrder: WorkOrder;
  project?: Project;
  brandCity?: string;
  companySettings?: CompanySettings | null;
  canSave?: boolean;
  onClose: () => void;
}

export function CommercialInvoiceModal({
  workOrder,
  project,
  brandCity,
  companySettings,
  canSave = true,
  onClose,
}: CommercialInvoiceModalProps) {
  const { profile, isAdmin } = useAuth();
  const { L } = usePreferences();
  const sheetRef = useRef<HTMLDivElement>(null);

  const defaultShipping = useMemo(
    () => buildDefaultWorkOrderShipping(workOrder, project, brandCity),
    [workOrder, project, brandCity],
  );
  const packingList = useMemo(
    () => workOrder.packingList || buildDefaultExportPackingList(workOrder, project, brandCity),
    [workOrder, project, brandCity],
  );

  const [form, setForm] = useState<CommercialInvoiceData>(() => {
    const existing = workOrder.shippingData?.commercialInvoice;
    if (existing) return { ...existing };
    return (
      defaultShipping.commercialInvoice || {
        invoiceNo: `CI-${workOrder.code}`,
        issueDate: new Date().toISOString().slice(0, 10),
        currency: 'EUR',
        exchangeRate: 37.5,
        unitPrice: 350,
        freightCharge: 750,
        insuranceCharge: 120,
        originCountry: 'TÜRKİYE / TURKEY',
        customsCertificateType: 'A.TR',
        paymentTerms: '%50 Peşinat / %50 Yükleme Öncesi',
        bankDetails: 'Garanti BBVA · TR00 0006 2000 0000 0000 0000 00',
        language: 'bilingual',
        notes: 'Kozmetik teşhir standları demonte ve korumalı ambalajlıdır.',
      }
    );
  });

  const [showEditor, setShowEditor] = useState(canSave);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [closeBlockedByError, setCloseBlockedByError] = useState(false);

  const updateFormField = (next: CommercialInvoiceData) => {
    setForm(next);
    setIsDirty(true);
    setSavedNotice(false);
    setErrorMsg(null);
    setCloseBlockedByError(false);
  };

  useEffect(() => {
    document.body.classList.add('has-print-portal');
    return () => {
      document.body.classList.remove('has-print-portal');
    };
  }, []);

  const qty = Math.max(1, Number(workOrder.quantity) || 1);
  const safeUnitPrice = Number.isFinite(Number(form.unitPrice)) ? Math.max(0, Number(form.unitPrice)) : 0;
  const safeFreight = Number.isFinite(Number(form.freightCharge)) ? Math.max(0, Number(form.freightCharge)) : 0;
  const safeInsurance = Number.isFinite(Number(form.insuranceCharge)) ? Math.max(0, Number(form.insuranceCharge)) : 0;
  const safeExchangeRate = Number.isFinite(Number(form.exchangeRate)) && Number(form.exchangeRate) > 0
    ? Number(form.exchangeRate)
    : 1;
  const goodsSubtotal = qty * safeUnitPrice;
  const grandTotal = goodsSubtotal + safeFreight + safeInsurance;

  const totalPackages = packingList.items.reduce((s, it) => s + Math.max(1, Number(it.packageCount) || 1), 0);
  const totalGrossKg = packingList.items.reduce((s, it) => s + (Number(it.grossWeightKg) || 0), 0);
  const totalNetKg = packingList.items.reduce((s, it) => s + (Number(it.netWeightKg) || 0), 0);

  const t = (tr: string, en: string) => {
    if (form.language === 'tr') return tr;
    if (form.language === 'en') return en;
    return `${tr} / ${en}`;
  };

  const fmtCur = (val: number) => {
    const safeVal = Number.isFinite(val) ? val : 0;
    const sym = form.currency === 'EUR' ? '€' : form.currency === 'USD' ? '$' : '₺';
    return `${sym}${safeVal.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const company = {
    companyName:
      companySettings?.companyName ||
      'Cross Yapı Tasarım Stand Hizmetleri İnş. ve Mob. San. Tic. Ltd. Şti.',
    address:
      companySettings?.address ||
      'Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul / TÜRKİYE',
    phone: companySettings?.phone || '+90 212 283 17 07',
    email: companySettings?.email || 'info@crossyapi.com',
    taxOffice: companySettings?.taxOffice || 'Esenyurt V.D.',
  };

  const handleSaveCloud = async (): Promise<boolean> => {
    if (!canSave) return false;
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(false);
    try {
      const baseShipping = workOrder.shippingData || defaultShipping;
      const { vehicleId, ...restCarrier } = baseShipping.carrier;
      const cleanCarrier = {
        ...restCarrier,
        ...(vehicleId ? { vehicleId: vehicleId.slice(0, 128) } : {}),
        freightCost: Math.max(0, Number(restCarrier.freightCost) || 0),
        customsCost: Math.max(0, Number(restCarrier.customsCost) || 0),
      };
      const nextShipping = {
        ...baseShipping,
        carrier: cleanCarrier,
        storeAllocations: (baseShipping.storeAllocations || []).slice(0, 30),
        photos: (baseShipping.photos || []).slice(0, 10),
        commercialInvoice: {
          ...form,
          invoiceNo: (form.invoiceNo.trim() || `CI-${workOrder.code}`).slice(0, 60),
          issueDate: (form.issueDate.trim() || new Date().toISOString().slice(0, 10)).slice(0, 32),
          unitPrice: Number.isFinite(Number(form.unitPrice)) ? Math.max(0, Number(form.unitPrice)) : 0,
          freightCharge: Number.isFinite(Number(form.freightCharge)) ? Math.max(0, Number(form.freightCharge)) : 0,
          insuranceCharge: Number.isFinite(Number(form.insuranceCharge)) ? Math.max(0, Number(form.insuranceCharge)) : 0,
          exchangeRate: Number.isFinite(Number(form.exchangeRate)) && Number(form.exchangeRate) > 0 ? Number(form.exchangeRate) : 1,
          originCountry: (form.originCountry || 'TÜRKİYE / TURKEY').trim().slice(0, 100),
          paymentTerms: (form.paymentTerms || '').trim().slice(0, 200),
          bankDetails: (form.bankDetails || '').trim().slice(0, 200),
          notes: form.notes?.trim().slice(0, 400) || '',
        },
        updatedByName: (profile?.displayName || L('Sevkiyat / Finans', 'Shipping / Finance')).slice(0, 100),
        updatedAtIso: new Date().toISOString().slice(0, 40),
      };
      try {
        await updateDoc(doc(db, 'workOrders', workOrder.id), {
          shippingData: nextShipping,
          updatedAt: serverTimestamp(),
        });
      } catch (primaryErr) {
        const pCode =
          typeof primaryErr === 'object' && primaryErr !== null && 'code' in primaryErr
            ? String((primaryErr as { code?: unknown }).code || '')
            : '';
        const pMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        if (pCode === 'permission-denied' || /permission/i.test(pMsg)) {
          const { updatedByName: _u1, updatedAtIso: _u2, ...compatShipping } = nextShipping;
          await updateDoc(doc(db, 'workOrders', workOrder.id), {
            shippingData: compatShipping,
            updatedAt: serverTimestamp(),
          });
        } else {
          throw primaryErr;
        }
      }
      setIsDirty(false);
      setCloseBlockedByError(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
      return true;
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const rawMsg = err instanceof Error ? err.message : String(err);
      const email = auth.currentUser?.email ?? 'yok';
      const verified = String(auth.currentUser?.emailVerified);
      const providers = auth.currentUser?.providerData?.map((p) => p.providerId).join(',') || 'none';
      console.error(
        'Commercial invoice save failed:',
        JSON.stringify({
          errorCode: code || null,
          error: rawMsg,
          workOrderId: workOrder.id,
          workOrderCode: workOrder.code,
          canSave,
          isAdmin,
          authInfo: {
            uid: auth.currentUser?.uid ?? null,
            email,
            emailVerified: auth.currentUser?.emailVerified ?? null,
            providers,
          },
        }),
      );
      setErrorMsg(
        code === 'permission-denied' || /permission/i.test(rawMsg)
          ? `${L('Yetki veya güvenlik kuralı nedeniyle ticari fatura buluta kaydedilemedi.', 'Could not save commercial invoice to cloud due to permissions or security rules.')} (permission-denied) [Tanı: email=${email} | verified=${verified} | provider=${providers} | isAdmin=${String(isAdmin)} | rol=${profile?.role ?? 'yok'} | st=${profile?.stationCode ?? 'yok'}]`
          : `${L('Ticari fatura buluta kaydedilemedi', 'Could not save commercial invoice to cloud')}${code ? ` (${code})` : L('. Lütfen tekrar deneyin.', '. Please try again.')}`,
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleCloseModal = async () => {
    if (canSave && isDirty) {
      const ok = await handleSaveCloud();
      if (!ok) {
        setCloseBlockedByError(true);
        return;
      }
    }
    onClose();
  };

  const handleExportCsv = () => {
    downloadCsv(
      `CrossYapi-Proforma-${workOrder.code}.csv`,
      [
        L('Fatura No', 'Invoice No'),
        L('Alıcı', 'Consignee'),
        L('GTİP', 'HS Code'),
        L('Ürün Tanımı', 'Description'),
        L('Adet', 'Qty'),
        L('Birim Fiyat', 'Unit Price'),
        L('Para Birimi', 'Currency'),
        L('Navlun', 'Freight'),
        L('Sigorta', 'Insurance'),
        L('Genel Toplam', 'Grand Total'),
      ],
      [
        [
          form.invoiceNo,
          packingList.consigneeName,
          packingList.hsCode,
          `${workOrder.projectTitle} (${workOrder.standType || 'Stand'})`,
          qty,
          safeUnitPrice,
          form.currency,
          safeFreight,
          safeInsurance,
          grandTotal.toFixed(2),
        ],
      ],
    );
  };

  const handleDownloadPdf = async () => {
    if (!sheetRef.current) return;
    setDownloading(true);
    setErrorMsg(null);
    try {
      const dataUrl = await toPng(sheetRef.current, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        skipFonts: true,
        cacheBust: true,
        width: 794,
        style: { margin: '0' },
      });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();
      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedHeight = (imgProps.height * pdfWidth) / imgProps.width;
      const fitWidth = renderedHeight > pdfHeight ? (imgProps.width * pdfHeight) / imgProps.height : pdfWidth;
      pdf.addImage(dataUrl, 'PNG', (pdfWidth - fitWidth) / 2, 0, fitWidth, Math.min(renderedHeight, pdfHeight));
      pdf.save(`CrossYapi-Ticari-Fatura-${workOrder.code}.pdf`);
    } catch (err) {
      console.error('Commercial invoice PDF failed:', err);
      setErrorMsg(L('Proforma / Ticari fatura PDF oluşturulamadı.', 'Could not generate Proforma / Commercial Invoice PDF.'));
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
              {L('Proforma / Ticari Fatura & Gümrük Taslağı', 'Proforma / Commercial Invoice & Customs Draft')} · {workOrder.code}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {packingList.consigneeName} · {L('Çeki listesi', 'Packing list')} ({L('GTİP', 'HS')} {packingList.hsCode}) {L('ve teklif ile senkronize', '& quote synced')}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowEditor((s) => !s)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                showEditor
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                  : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100'
              }`}
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{showEditor ? L('Düzenlemeyi Gizle', 'Hide Editor') : L('Bilgileri Düzenle', 'Edit Details')}</span>
            </button>

            {canSave && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveCloud()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                <span>
                  {saving
                    ? L('Kaydediliyor...', 'Saving...')
                    : savedNotice
                      ? L('Kaydedildi', 'Saved')
                      : L('Buluta Kaydet', 'Save to Cloud')}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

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
              onClick={() => void handleCloseModal()}
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg cursor-pointer"
              aria-label={L('Kapat', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Editor */}
        {showEditor && (
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs shadow-sm">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Fatura No', 'Invoice No')}
                </label>
                <input
                  value={form.invoiceNo}
                  onChange={(e) => updateFormField({ ...form, invoiceNo: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Tarih', 'Date')}
                </label>
                <input
                  type="date"
                  value={form.issueDate}
                  onChange={(e) => updateFormField({ ...form, issueDate: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Para Birimi', 'Currency')}
                </label>
                <select
                  value={form.currency}
                  onChange={(e) =>
                    updateFormField({ ...form, currency: e.target.value as CommercialInvoiceData['currency'] })
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                >
                  <option value="EUR">EUR (€)</option>
                  <option value="USD">USD ($)</option>
                  <option value="TRY">TRY (₺)</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Döviz Kuru (₺)', 'Exchange Rate (₺)')}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0.01}
                  value={form.exchangeRate}
                  onChange={(e) => updateFormField({ ...form, exchangeRate: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Birim Fiyat', 'Unit Price')} ({form.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.unitPrice}
                  onChange={(e) => updateFormField({ ...form, unitPrice: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Navlun', 'Freight')} ({form.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.freightCharge}
                  onChange={(e) => updateFormField({ ...form, freightCharge: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Sigorta', 'Insurance')} ({form.currency})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.insuranceCharge}
                  onChange={(e) => updateFormField({ ...form, insuranceCharge: Number(e.target.value) })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Dolaşım / Gümrük Belgesi', 'Movement / Customs Cert.')}
                </label>
                <select
                  value={form.customsCertificateType}
                  onChange={(e) =>
                    updateFormField({
                      ...form,
                      customsCertificateType: e.target.value as CommercialInvoiceData['customsCertificateType'],
                    })
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                >
                  <option value="A.TR">{L('A.TR (AB Gümrük Birliği)', 'A.TR (EU Customs Union)')}</option>
                  <option value="EUR.1">{L('EUR.1 Dolaşım Belgesi', 'EUR.1 Movement Certificate')}</option>
                  <option value="Menşe Şahadetnamesi">{L('Menşe Şahadetnamesi', 'Certificate of Origin')}</option>
                  <option value="Yok">{L('Yurt İçi / Belgesiz', 'Domestic / None')}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Belge Dili', 'Document Language')}
                </label>
                <select
                  value={form.language}
                  onChange={(e) =>
                    updateFormField({ ...form, language: e.target.value as PackingListLanguage })
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                >
                  <option value="bilingual">{L('Çift Dilli (TR / EN)', 'Bilingual (TR / EN)')}</option>
                  <option value="tr">{L('Sadece Türkçe', 'Turkish Only')}</option>
                  <option value="en">{L('Sadece İngilizce', 'English Only')}</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Menşe Ülke', 'Country of Origin')}
                </label>
                <input
                  value={form.originCountry}
                  onChange={(e) => updateFormField({ ...form, originCountry: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Ödeme Şartı & Banka', 'Payment Terms & Bank')}
                </label>
                <input
                  value={form.paymentTerms}
                  onChange={(e) => updateFormField({ ...form, paymentTerms: e.target.value })}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="no-print p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
            <span>{errorMsg}</span>
            {closeBlockedByError && (
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 rounded-md cursor-pointer whitespace-nowrap"
              >
                {L('Kaydetmeden Kapat', 'Close Without Saving')}
              </button>
            )}
          </div>
        )}

        {/* Official A4 Commercial Invoice Sheet */}
        <div className="overflow-x-auto pb-4 print:overflow-visible print:pb-0">
          <div
            ref={sheetRef}
            style={{ backgroundColor: '#ffffff', color: '#0f172a', width: '794px', minHeight: '1123px' }}
            className="mx-auto border border-slate-200 shadow-sm p-10 flex flex-col justify-between print:border-0 print:shadow-none"
          >
            <div className="space-y-6">
              <div className="flex items-start justify-between gap-6 pb-5 border-b-2 border-slate-900">
                <div className="flex items-start gap-4">
                  <img
                    src={LOGO_ASSET_PATH}
                    alt="Cross Yapı Tasarım"
                    className="h-16 w-16 object-contain border border-slate-200 rounded-lg p-1 bg-white shrink-0"
                  />
                  <div className="space-y-0.5 max-w-sm">
                    <div className="text-sm font-bold text-slate-900">{company.companyName}</div>
                    <div className="text-[11px] text-slate-600">{company.address}</div>
                    <div className="text-[11px] text-slate-600">
                      Tel: {company.phone} · {company.email}
                    </div>
                    <div className="text-[11px] text-slate-600">{company.taxOffice}</div>
                  </div>
                </div>
                <div className="text-right shrink-0 space-y-1">
                  <div className="text-lg font-bold tracking-tight text-slate-900 uppercase">
                    {t('TİCARİ FATURA', 'COMMERCIAL INVOICE')}
                  </div>
                  <div className="text-xs font-mono font-semibold text-slate-800">
                    {t('Fatura No', 'Invoice No')}: {form.invoiceNo}
                  </div>
                  <div className="text-[11px] text-slate-600 tabular-nums">
                    {t('Tarih', 'Date')}: {formatDate(form.issueDate)}
                  </div>
                  <div className="text-[11px] text-slate-600 font-mono">
                    {t('Çeki Listesi', 'Packing List')}: {packingList.documentNo}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t('Alıcı / İthalatçı', 'Buyer / Consignee')}
                  </div>
                  <div className="text-sm font-bold text-slate-900">{packingList.consigneeName}</div>
                  <div className="text-slate-700">{packingList.consigneeAddress || '-'}</div>
                  <div className="text-slate-700">
                    <span className="font-medium">{t('Varış', 'Destination')}:</span>{' '}
                    {packingList.destinationCountry}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    {t('Gümrük & Teslimat Şartları', 'Customs & Trade Terms')}
                  </div>
                  <div>
                    <span className="font-medium">{t('Teslim Şekli', 'Incoterms')}:</span>{' '}
                    <span className="font-mono font-bold">{packingList.incoterms}</span>
                  </div>
                  <div>
                    <span className="font-medium">{t('GTİP', 'HS Code')}:</span>{' '}
                    <span className="font-mono font-bold">{packingList.hsCode}</span>
                  </div>
                  <div>
                    <span className="font-medium">{t('Menşe', 'Origin')}:</span> {form.originCountry}
                  </div>
                  <div>
                    <span className="font-medium">{t('Dolaşım Belgesi', 'Customs Cert.')}:</span>{' '}
                    <span className="font-semibold">{form.customsCertificateType}</span>
                  </div>
                </div>
              </div>

              <table className="w-full text-left border-collapse border border-slate-200 text-xs">
                <thead>
                  <tr className="bg-slate-900 text-white">
                    <th className="py-2.5 px-3 font-medium">{t('Kod', 'Code')}</th>
                    <th className="py-2.5 px-3 font-medium">{t('Malzeme / Ürün Tanımı', 'Description of Goods')}</th>
                    <th className="py-2.5 px-3 font-medium text-center">{t('GTİP', 'HS Code')}</th>
                    <th className="py-2.5 px-3 font-medium text-right">{t('Adet', 'Qty')}</th>
                    <th className="py-2.5 px-3 font-medium text-right">{t('Birim Fiyat', 'Unit Price')}</th>
                    <th className="py-2.5 px-3 font-medium text-right">{t('Tutar', 'Amount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  <tr>
                    <td className="py-3 px-3 font-mono font-semibold">{workOrder.code}</td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900">{workOrder.projectTitle}</div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {workOrder.standType || 'Özel Kozmetik Teşhir Standı'} · {workOrder.specsSummary || ''}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-1 font-mono">
                        {totalPackages} Kap · Net: {totalNetKg.toFixed(1)} kg · Brüt: {totalGrossKg.toFixed(1)} kg
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono">{packingList.hsCode}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">{qty}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums">{fmtCur(safeUnitPrice)}</td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                      {fmtCur(goodsSubtotal)}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex justify-end">
                <div className="w-72 border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t('Mal Bedeli', 'Goods Subtotal')}</span>
                    <span className="font-mono tabular-nums font-medium">{fmtCur(goodsSubtotal)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t('Navlun', 'Freight')}</span>
                    <span className="font-mono tabular-nums">{fmtCur(safeFreight)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{t('Sigorta', 'Insurance')}</span>
                    <span className="font-mono tabular-nums">{fmtCur(safeInsurance)}</span>
                  </div>
                  <div className="pt-2 border-t border-slate-300 flex justify-between text-sm font-bold text-slate-900">
                    <span>{t('GENEL TOPLAM', 'TOTAL')} ({packingList.incoterms})</span>
                    <span className="font-mono tabular-nums">{fmtCur(grandTotal)}</span>
                  </div>
                  {form.currency !== 'TRY' && (
                    <div className="text-[10px] text-right text-slate-500 tabular-nums">
                      ≈ ₺{(grandTotal * safeExchangeRate).toLocaleString('tr-TR', { maximumFractionDigits: 0 })} (Kur: {safeExchangeRate})
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-[11px] space-y-1 text-slate-700">
                <div>
                  <span className="font-semibold text-slate-900">{t('Ödeme Şartı', 'Payment Terms')}:</span>{' '}
                  {form.paymentTerms}
                </div>
                <div>
                  <span className="font-semibold text-slate-900">{t('Banka / IBAN', 'Bank Details')}:</span>{' '}
                  <span className="font-mono">{form.bankDetails}</span>
                </div>
                {form.notes && (
                  <div>
                    <span className="font-semibold text-slate-900">{t('Beyan & Notlar', 'Declarations')}:</span>{' '}
                    {form.notes}
                  </div>
                )}
              </div>
            </div>

            <div className="pt-6 border-t border-slate-200 grid grid-cols-2 gap-8 text-xs">
              <div>
                <div className="font-semibold text-slate-900">{t('İhracatçı Kaşe & İmza', 'Exporter Stamp & Signature')}</div>
                <div className="mt-10 border-b border-slate-300" />
                <div className="text-[11px] text-slate-500 mt-1">{company.companyName}</div>
              </div>
              <div>
                <div className="font-semibold text-slate-900">{t('Gümrük / Onay', 'Customs Verification')}</div>
                <div className="mt-10 border-b border-slate-300" />
                <div className="text-[11px] text-slate-500 mt-1">{form.customsCertificateType}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
