import { useMemo, useState } from 'react';
import { CheckCircle2, Plus, X } from 'lucide-react';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import { getLocalizedStationLabel } from '../../i18n/erpLabels';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  deriveProjectStageFromWorkOrders,
  deriveWorkOrderAggregate,
  getWorkOrderStationProgress,
  MANUFACTURING_STATION_CODES,
  normalizeProjectStage,
  type StationStepStatus,
  WORKSPACE_ID,
} from '../../types/erp';

interface QualityViewProps {
  data: ErpDataState;
  canEdit?: boolean;
}

export function QualityView({ data, canEdit = true }: QualityViewProps) {
  const { user, profile } = useAuth();
  const { lang, L } = usePreferences();
  const [showNew, setShowNew] = useState(false);
  const [woId, setWoId] = useState('');
  const [result, setResult] = useState<'gecti' | 'revizyon' | 'red'>('gecti');
  const [checks, setChecks] = useState({
    ledTest: true,
    acrylicJoints: true,
    surfaceFinish: true,
    testerFit: true,
    uvPrint: true,
    packaging: true,
  });
  const [defectNotes, setDefectNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const passedCount = data.qcReports.filter((q) => q.result === 'gecti').length;
  const revisionCount = data.qcReports.filter((q) => q.result !== 'gecti').length;
  const passRate = data.qcReports.length
    ? Math.round((passedCount / data.qcReports.length) * 100)
    : 0;

  const sortedWorkOrders = useMemo(() => {
    const rank = (wo: (typeof data.workOrders)[number]) => {
      const p = getWorkOrderStationProgress(wo);
      if (p.kalite === 'sorun_var') return 0;
      if (p.kalite === 'bekliyor' || p.kalite === 'islemde') return 1;
      if (wo.currentStation !== 'tamamlandi') return 2;
      return 3;
    };
    return [...data.workOrders].sort((a, b) => rank(a) - rank(b));
  }, [data.workOrders]);

  const handleCreateQc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !woId || saving) return;
    const wo = data.workOrders.find((w) => w.id === woId);
    if (!wo) return;
    const id = `qc_${Date.now()}`;
    const trimmedNotes = defectNotes.trim().slice(0, 600);

    setSaving(true);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'qcReports', id), {
        workOrderId: wo.id,
        workOrderCode: wo.code,
        projectTitle: wo.projectTitle,
        brandName: wo.brandName,
        inspectorName: profile?.displayName || 'Kalite Kontrol',
        result,
        ...checks,
        defectNotes: trimmedNotes,
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const curProgress = getWorkOrderStationProgress(wo);
      const nextProgress: Record<keyof typeof curProgress, StationStepStatus> = {
        ...curProgress,
      };
      let updatedWoSnapshot = wo;

      if (wo.currentStation !== 'tamamlandi') {
        if (result === 'gecti') {
          nextProgress.kalite = 'tamamlandi';
          const anyMfgStillOpen = MANUFACTURING_STATION_CODES.some(
            (code) =>
              nextProgress[code] === 'bekliyor' ||
              nextProgress[code] === 'islemde' ||
              nextProgress[code] === 'sorun_var',
          );
          if (!anyMfgStillOpen && nextProgress.sevkiyat === 'pasif') {
            nextProgress.sevkiyat = 'bekliyor';
          }
        } else {
          nextProgress.kalite = 'sorun_var';
        }

        const agg = deriveWorkOrderAggregate(nextProgress);
        const nextWastage =
          result === 'gecti'
            ? agg.stationStatus === 'sorun_var'
              ? wo.wastageNotes || ''
              : ''
            : trimmedNotes.slice(0, 500) ||
              (result === 'red' ? 'KK reddi — revizyon gerekli' : 'KK revizyon talebi');

        batch.update(doc(db, 'workOrders', wo.id), {
          stationProgress: nextProgress,
          currentStation: agg.currentStation,
          stationStatus: agg.stationStatus,
          completedStations: agg.completedStations,
          wastageNotes: nextWastage,
          updatedAt: serverTimestamp(),
        });

        updatedWoSnapshot = {
          ...wo,
          stationProgress: nextProgress,
          currentStation: agg.currentStation,
          stationStatus: agg.stationStatus,
          completedStations: agg.completedStations,
          wastageNotes: nextWastage,
        };
      }

      await batch.commit();

      const project = data.projects.find((p) => p.id === wo.projectId);
      if (project) {
        const siblingWos = data.workOrders
          .map((item) => (item.id === wo.id ? updatedWoSnapshot : item))
          .filter((item) => item.projectId === project.id);
        const nextStage = deriveProjectStageFromWorkOrders(
          project,
          siblingWos,
          data.dispatchLots,
        );
        if (nextStage !== normalizeProjectStage(project.stage)) {
          try {
            await updateDoc(doc(db, 'projects', project.id), {
              stage: nextStage,
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Best-effort project stage sync
          }
        }
      }

      setShowNew(false);
      setDefectNotes('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `qcReports/${id}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Toplam KK Denetimi', 'Total QC Inspections')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
            {data.qcReports.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {L('Sevkiyat öncesi ve numune testleri', 'Pre-shipment and sample tests')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('İlk Seferde Onay Oranı', 'First-Pass Yield')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {lang === 'en' ? `${passRate}%` : `%${passRate}`}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {passedCount} {L('onaylı parti', 'approved batches')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Revizyon / Hata Kaydı', 'Revision / Defect Records')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-amber-700 dark:text-amber-400 tabular-nums">
            {revisionCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {L('Atölyeye geri dönen düzeltmeler', 'Corrections returned to workshop')}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          {L(
            'Kozmetik Stand 6 Nokta Kalite Kontrol Raporları',
            'Cosmetic Stand 6-Point Quality Control Reports',
          )}
        </h2>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              if (sortedWorkOrders.length > 0 && !woId) {
                setWoId(sortedWorkOrders[0].id);
              }
              setShowNew(true);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{L('Yeni KK Raporu Kaydet', 'Log New QC Report')}</span>
          </button>
        )}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
              <th className="py-3 px-4 font-medium">{L('İş Emri', 'Work Order')}</th>
              <th className="py-3 px-4 font-medium">{L('Marka & Proje', 'Brand & Project')}</th>
              <th className="py-3 px-3 font-medium text-center">LED</th>
              <th className="py-3 px-3 font-medium text-center">{L('Pleksi', 'Acrylic')}</th>
              <th className="py-3 px-3 font-medium text-center">{L('Lake/RAL', 'Finish/RAL')}</th>
              <th className="py-3 px-3 font-medium text-center">Tester</th>
              <th className="py-3 px-3 font-medium text-center">{L('UV Baskı', 'UV Print')}</th>
              <th className="py-3 px-3 font-medium text-center">{L('Ambalaj', 'Packaging')}</th>
              <th className="py-3 px-4 font-medium">{L('Sonuç & Not', 'Result & Notes')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {data.qcReports.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-slate-400 dark:text-slate-500">
                  {L('Henüz kayıtlı kalite kontrol raporu bulunmuyor.', 'No quality control reports logged yet.')}
                </td>
              </tr>
            ) : (
              data.qcReports.map((q) => (
                <tr key={q.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3.5 px-4 font-mono text-slate-700 dark:text-slate-200 whitespace-nowrap">
                    {q.workOrderCode}
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {q.brandName} · {q.projectTitle}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {L('Denetçi:', 'Inspector:')} {q.inspectorName}
                    </div>
                  </td>
                  {[q.ledTest, q.acrylicJoints, q.surfaceFinish, q.testerFit, q.uvPrint, q.packaging].map(
                    (ok, idx) => (
                      <td key={idx} className="py-3.5 px-3 text-center">
                        {ok ? (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mx-auto" />
                        ) : (
                          <span className="text-red-600 dark:text-red-400 font-semibold">
                            {L('Hata', 'Fail')}
                          </span>
                        )}
                      </td>
                    ),
                  )}
                  <td className="py-3.5 px-4 max-w-xs">
                    <div
                      className={`font-semibold ${
                        q.result === 'gecti'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : q.result === 'revizyon'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {q.result === 'gecti'
                        ? L('Onaylandı', 'Approved')
                        : q.result === 'revizyon'
                          ? L('Revizyon Gerekli', 'Revision Required')
                          : L('Red', 'Rejected')}
                    </div>
                    {q.defectNotes && (
                      <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                        {q.defectNotes}
                      </div>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {showNew && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateQc}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Yeni Kalite Kontrol Kaydı', 'New Quality Control Inspection')}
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
                  {L('İş Emri', 'Work Order')}
                </label>
                <select
                  required
                  value={woId}
                  onChange={(e) => setWoId(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                >
                  <option value="">{L('İş emri seçin...', 'Select work order...')}</option>
                  {sortedWorkOrders.map((w) => {
                    const p = getWorkOrderStationProgress(w);
                    const tag =
                      p.kalite === 'sorun_var'
                        ? L('KK Sorun / Revizyon', 'QC Issue / Revision')
                        : p.kalite === 'bekliyor' || p.kalite === 'islemde'
                          ? L('KK Bekliyor', 'Pending QC')
                          : getLocalizedStationLabel(w.currentStation, lang);
                    return (
                      <option key={w.id} value={w.id}>
                        {w.code} · {w.brandName} ({tag})
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { key: 'ledTest', label: L('LED Yanma Testi', 'LED Burn-in Test') },
                  { key: 'acrylicJoints', label: L('Pleksi Polisaj', 'Acrylic Polishing') },
                  { key: 'surfaceFinish', label: L('Lake / RAL Yüzey', 'Lacquer / RAL Finish') },
                  { key: 'testerFit', label: L('Tester Yuva Ölçüsü', 'Tester Slot Fit') },
                  { key: 'uvPrint', label: L('UV Baskı Netliği', 'UV Print Clarity') },
                  { key: 'packaging', label: L('Köşe Ambalaj', 'Corner Packaging') },
                ].map((c) => (
                  <label
                    key={c.key}
                    className="flex items-center gap-2 p-2 border border-slate-200 dark:border-slate-700 dark:bg-slate-800/50 rounded-lg cursor-pointer text-slate-800 dark:text-slate-200"
                  >
                    <input
                      type="checkbox"
                      checked={checks[c.key as keyof typeof checks]}
                      onChange={(e) => setChecks({ ...checks, [c.key]: e.target.checked })}
                      className="accent-slate-900 dark:accent-slate-100"
                    />
                    <span>{c.label}</span>
                  </label>
                ))}
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Sonuç Kararı', 'Inspection Verdict')}
                </label>
                <select
                  value={result}
                  onChange={(e) => setResult(e.target.value as typeof result)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                >
                  <option value="gecti">
                    {L(
                      'Onaylandı (Üretim Tamam · Sevkiyat & Filoya Aktar)',
                      'Approved (Production Done · Transfer to Shipping & Fleet)',
                    )}
                  </option>
                  <option value="revizyon">
                    {L('Revizyon Gerekli (KK Sorun Bildir)', 'Revision Required (Flag QC Issue)')}
                  </option>
                  <option value="red">
                    {L('Red (KK Sorun Bildir)', 'Rejected (Flag QC Issue)')}
                  </option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Ölçüm / Hata Notları', 'Measurement / Defect Notes')}
                </label>
                <textarea
                  rows={2}
                  value={defectNotes}
                  onChange={(e) => setDefectNotes(e.target.value)}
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
                disabled={saving}
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
              >
                {saving
                  ? L('Kaydediliyor...', 'Saving...')
                  : L('Raporu Kaydet & İş Emrini Güncelle', 'Save Report & Update Work Order')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
