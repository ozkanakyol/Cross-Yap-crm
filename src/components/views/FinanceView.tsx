import { useState } from 'react';
import { Download, FileText, Plus, X } from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { downloadCsv, formatCurrency, formatDate } from '../../lib/format';
import { generateNextInvoiceCode, type Invoice, WORKSPACE_ID } from '../../types/erp';
import { PdfDocumentModal } from '../PdfDocumentModal';

interface FinanceViewProps {
  data: ErpDataState;
  canEdit?: boolean;
}

export function FinanceView({ data, canEdit = true }: FinanceViewProps) {
  const { user } = useAuth();
  const { lang, locale, L } = usePreferences();
  const [showNew, setShowNew] = useState(false);
  const [invoicePdfTarget, setInvoicePdfTarget] = useState<Invoice | null>(null);
  const [form, setForm] = useState({
    projectId: '',
    invoiceNo: '',
    installmentType: 'pesinat' as Invoice['installmentType'],
    amount: 100000,
    dueDate: '2026-12-15',
    notes: '',
  });

  const totalBilled = data.invoices.reduce((sum, i) => sum + (i.amount || 0), 0);
  const totalCollected = data.invoices.reduce((sum, i) => sum + (i.paidAmount || 0), 0);
  const totalOverdue = data.invoices
    .filter((i) => i.status === 'gecikmis')
    .reduce((sum, i) => sum + Math.max(0, i.amount - i.paidAmount), 0);
  const totalLogisticsCost = data.workOrders.reduce((sum, wo) => {
    const carrier = wo.shippingData?.carrier;
    if (!carrier) return sum;
    return sum + (carrier.freightCost || 0) + (carrier.customsCost || 0);
  }, 0);

  const handleMarkPaid = async (inv: Invoice) => {
    try {
      await updateDoc(doc(db, 'invoices', inv.id), {
        paidAmount: inv.amount,
        status: 'odendi',
        notes: inv.notes || 'Tahsilat tamamlandı',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `invoices/${inv.id}`);
    }
  };

  const handleCreateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !form.projectId || !form.invoiceNo.trim()) return;
    const prj = data.projects.find((p) => p.id === form.projectId);
    if (!prj) return;
    const id = `inv_${Date.now()}`;
    try {
      await setDoc(doc(db, 'invoices', id), {
        invoiceNo: form.invoiceNo.trim().toUpperCase().slice(0, 40),
        projectId: prj.id,
        projectTitle: prj.title,
        brandName: prj.brandName,
        installmentType: form.installmentType,
        amount: Math.max(0, Number(form.amount) || 0),
        paidAmount: 0,
        dueDate: form.dueDate,
        status: 'beklemede',
        notes: form.notes.trim().slice(0, 400),
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setShowNew(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
    }
  };

  const handleExportFinanceCsv = () => {
    downloadCsv(
      'cross-yapi-finans-faturalar.csv',
      lang === 'en'
        ? ['Invoice No', 'Brand', 'Project', 'Type', 'Amount (TRY)', 'Paid (TRY)', 'Due Date', 'Status']
        : ['Fatura No', 'Marka', 'Proje', 'Tür', 'Tutar (TRY)', 'Ödenen (TRY)', 'Vade', 'Durum'],
      data.invoices.map((i) => [
        i.invoiceNo,
        i.brandName,
        i.projectTitle,
        i.installmentType,
        i.amount,
        i.paidAmount,
        i.dueDate,
        i.status,
      ]),
    );
  };

  const collectionRate = totalBilled ? Math.round((totalCollected / totalBilled) * 100) : 0;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Toplam Faturalanan', 'Total Billed')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totalBilled, locale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.invoices.length} {L('fatura / hakediş', 'invoices / progress claims')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Tahsil Edilen', 'Collected')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {formatCurrency(totalCollected, locale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {L('Tahsilat oranı:', 'Collection rate:')}{' '}
            {lang === 'en' ? `${collectionRate}%` : `%${collectionRate}`}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Gecikmiş Alacaklar', 'Overdue Receivables')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-red-600 dark:text-red-400 tabular-nums">
            {formatCurrency(totalOverdue, locale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {L('Vadesi geçmiş bakiye', 'Past-due balance')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Nakliye & Gümrük Gideri', 'Freight & Customs Cost')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totalLogisticsCost, locale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {L('Sevkiyat istasyonundan aktarılan', 'Synced from shipping station')}
          </div>
        </div>
      </div>

      {/* Invoices Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {L('Fatura & Ödeme Planı', 'Invoices & Payment Schedule')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {L(
                'Peşinat, ara hakediş ve mağaza teslimat bakiyelerinin takibi',
                'Tracking deposits, progress payments, and delivery balances',
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportFinanceCsv}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{L('CSV İndir', 'Export CSV')}</span>
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  if (data.projects.length > 0 && !form.projectId) {
                    setForm((f) => ({
                      ...f,
                      projectId: data.projects[0].id,
                      invoiceNo: generateNextInvoiceCode(data.invoices),
                    }));
                  } else if (!form.invoiceNo) {
                    setForm((f) => ({
                      ...f,
                      invoiceNo: generateNextInvoiceCode(data.invoices),
                    }));
                  }
                  setShowNew(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{L('Yeni Fatura Kes', 'New Invoice')}</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Fatura No', 'Invoice No')}</th>
                <th className="py-3 px-4 font-medium">{L('Marka & Proje', 'Brand & Project')}</th>
                <th className="py-3 px-4 font-medium">{L('Ödeme Türü', 'Payment Type')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Fatura Tutarı', 'Amount')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Ödenen', 'Paid')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Vade', 'Due Date')}</th>
                <th className="py-3 px-4 font-medium">{L('Durum', 'Status')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('İşlem', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.invoices.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    {inv.invoiceNo}
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {inv.brandName} · {inv.projectTitle}
                    </div>
                    {inv.notes && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{inv.notes}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {inv.installmentType === 'pesinat'
                      ? L('Peşinat', 'Deposit')
                      : inv.installmentType === 'ara_odeme'
                        ? L('Ara Hakediş', 'Progress Payment')
                        : inv.installmentType === 'bakiye'
                          ? L('Teslimat Bakiyesi', 'Final Balance')
                          : L('Ek İş', 'Additional Work')}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrency(inv.amount, locale)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {formatCurrency(inv.paidAmount, locale)}
                  </td>
                  <td className="py-3 px-4 text-right tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {formatDate(inv.dueDate, locale)}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        inv.status === 'odendi'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : inv.status === 'gecikmis'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {inv.status === 'odendi'
                        ? L('Ödendi', 'Paid')
                        : inv.status === 'gecikmis'
                          ? L('Gecikmiş', 'Overdue')
                          : inv.status === 'kismi'
                            ? L('Kısmi Ödendi', 'Partially Paid')
                            : L('Beklemede', 'Pending')}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setInvoicePdfTarget(inv)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{L('Fatura PDF', 'Invoice PDF')}</span>
                      </button>
                      {canEdit && inv.status !== 'odendi' && (
                        <button
                          type="button"
                          onClick={() => handleMarkPaid(inv)}
                          className="px-2.5 py-1 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
                        >
                          {L('Tahsil Et', 'Mark Paid')}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Project Profitability Matrix */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {L('Proje Bazlı Kârlılık Analizi', 'Project Profitability Analysis')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L(
              'Teklif tutarı, üretim maliyeti ve sevkiyat/gümrük giderleri sonrası net proje kârlılığı',
              'Net project profitability after production costs and freight/customs expenses',
            )}
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Proje', 'Project')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Teklif Tutarı', 'Quote Amount')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Üretim Maliyeti', 'Production Cost')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Nakliye & Gümrük', 'Freight & Customs')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Net Kâr', 'Net Profit')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Net Marj', 'Net Margin')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.projects.map((p) => {
                const logisticsCost = data.workOrders
                  .filter((w) => w.projectId === p.id)
                  .reduce((sum, w) => {
                    const carrier = w.shippingData?.carrier;
                    if (!carrier) return sum;
                    return sum + (carrier.freightCost || 0) + (carrier.customsCost || 0);
                  }, 0);
                const profit = (p.quoteAmount || 0) - (p.estimatedCost || 0) - logisticsCost;
                const margin = p.quoteAmount ? Math.round((profit / p.quoteAmount) * 100) : 0;
                return (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-4">
                      <span className="font-mono text-slate-500 dark:text-slate-400 mr-2">
                        {p.code}
                      </span>
                      <span className="font-medium text-slate-900 dark:text-slate-100">
                        {p.brandName} · {p.title}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(p.quoteAmount, locale)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCurrency(p.estimatedCost, locale)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {formatCurrency(logisticsCost, locale)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        profit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {formatCurrency(profit, locale)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                      {lang === 'en' ? `${margin}%` : `%${margin}`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {showNew && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateInvoice}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Yeni Fatura / Hakediş Kaydı', 'New Invoice / Payment Entry')}
              </h3>
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Proje', 'Project')}
                </label>
                <select
                  required
                  value={form.projectId}
                  onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                >
                  <option value="">{L('Proje seçin...', 'Select project...')}</option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} · {p.brandName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                    {L('Fatura No', 'Invoice No')}
                  </label>
                  <input
                    required
                    value={form.invoiceNo}
                    onChange={(e) => setForm({ ...form, invoiceNo: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                    {L('Ödeme Türü', 'Payment Type')}
                  </label>
                  <select
                    value={form.installmentType}
                    onChange={(e) =>
                      setForm({ ...form, installmentType: e.target.value as Invoice['installmentType'] })
                    }
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  >
                    <option value="pesinat">{L('Peşinat', 'Deposit')}</option>
                    <option value="ara_odeme">{L('Ara Ödeme', 'Progress Payment')}</option>
                    <option value="bakiye">{L('Bakiye', 'Final Balance')}</option>
                    <option value="ek_is">{L('Ek İş', 'Additional Work')}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                    {L('Tutar (₺)', 'Amount (TRY)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                    {L('Vade Tarihi', 'Due Date')}
                  </label>
                  <input
                    type="date"
                    value={form.dueDate}
                    onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Notlar', 'Notes')}
                </label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNew(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Faturayı Oluştur', 'Create Invoice')}
              </button>
            </div>
          </form>
        </div>
      )}
      {invoicePdfTarget && (
        <PdfDocumentModal
          mode="invoice"
          invoice={invoicePdfTarget}
          project={data.projects.find((p) => p.id === invoicePdfTarget.projectId)}
          companySettings={data.companySettings}
          onClose={() => setInvoicePdfTarget(null)}
        />
      )}
    </div>
  );
}
