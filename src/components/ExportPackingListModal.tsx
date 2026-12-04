import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { doc, getDocFromServer, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { getStoredAppLang, usePreferences } from '../contexts/PreferencesContext';
import { auth, db } from '../lib/firebase';
import { downloadCsv, formatDate } from '../lib/format';
import {
  buildDefaultExportPackingList,
  type CompanySettings,
  LOGO_ASSET_PATH,
  type PackingListData,
  type PackingListIncoterms,
  type PackingListItem,
  type PackingListLanguage,
  type PackingListPackageType,
  type PackingListTransportMode,
  type Project,
  type WorkOrder,
} from '../types/erp';

interface ExportPackingListModalProps {
  workOrder: WorkOrder;
  project?: Project;
  brandCity?: string;
  companySettings?: CompanySettings | null;
  canSave?: boolean;
  onClose: () => void;
}

const PACKAGE_TYPES: PackingListPackageType[] = [
  'Euro Palet (ISPM-15)',
  'Ahşap Sandık (ISPM-15)',
  'İhracat Kolisi',
  'Rulo / Tüp',
];

const PACKAGE_TYPE_EN: Record<PackingListPackageType, string> = {
  'Euro Palet (ISPM-15)': 'Euro Pallet (ISPM-15)',
  'Ahşap Sandık (ISPM-15)': 'Wooden Crate (ISPM-15)',
  'İhracat Kolisi': 'Export Carton',
  'Rulo / Tüp': 'Roll / Tube',
};

const INCOTERMS_LIST: PackingListIncoterms[] = ['EXW', 'FCA', 'FOB', 'CIF', 'CFR', 'DAP', 'DDP'];

const TRANSPORT_MODES: PackingListTransportMode[] = [
  'Karayolu (TIR)',
  'Deniz Yolu (Konteyner)',
  'Hava Kargo',
  'Kurye / Parsiyel',
];

const TRANSPORT_MODE_EN: Record<PackingListTransportMode, string> = {
  'Karayolu (TIR)': 'Road Freight (Truck)',
  'Deniz Yolu (Konteyner)': 'Sea Freight (Container)',
  'Hava Kargo': 'Air Freight',
  'Kurye / Parsiyel': 'Courier / LTL',
};

function calcRowVolumeM3(item: PackingListItem): number {
  const pkgCount = Math.max(1, Number(item.packageCount) || 1);
  const l = Math.max(0, Number(item.lengthCm) || 0);
  const w = Math.max(0, Number(item.widthCm) || 0);
  const h = Math.max(0, Number(item.heightCm) || 0);
  return ((l * w * h) / 1_000_000) * pkgCount;
}

function estimatePackingRowHeight(
  item: PackingListItem,
  language: PackingListLanguage,
): number {
  const typeText = language === 'en' ? PACKAGE_TYPE_EN[item.packageType] : item.packageType;
  const descLen = Math.max(1, (item.description || '').trim().length);
  const descLines = Math.max(1, Math.ceil(descLen / 25));
  const typeLines = Math.max(1, Math.ceil(typeText.length / 17));
  const pkgLines = Math.max(1, Math.ceil((item.packageNo || '').trim().length / 9));
  const lines = Math.max(descLines, typeLines, pkgLines);
  return 16 + lines * 14;
}

function toFiniteNonNeg(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

export function paginatePackingListItems(
  items: PackingListItem[],
  language: PackingListLanguage,
  ispm15Certified: boolean,
  notes?: string,
): PackingListItem[][] {
  if (items.length === 0) return [[]];

  const notesText = notes?.trim() || '';
  const hasIspm = Boolean(ispm15Certified);
  const declHeight =
    hasIspm || notesText
      ? 44 +
        (hasIspm ? 28 : 0) +
        (notesText ? Math.max(1, Math.ceil(notesText.length / 85)) * 14 + 6 : 0)
      : 0;
  // Grand total (~34px) + 5 KPI cards (~64px) + Signature block (~124px) + gaps (~52px)
  const summaryReserve = 274 + declHeight;

  const FIRST_PAGE_ROWS_ONLY = 695;
  const CONT_PAGE_ROWS_ONLY = 885;

  const pages: PackingListItem[][] = [];
  let cursor = 0;

  while (cursor < items.length) {
    const isFirst = pages.length === 0;
    const maxRowsOnly = isFirst ? FIRST_PAGE_ROWS_ONLY : CONT_PAGE_ROWS_ONLY;
    const maxWithSummary = Math.max(160, maxRowsOnly - summaryReserve);

    const chunk: PackingListItem[] = [];
    let accHeight = 0;

    while (cursor < items.length) {
      const nextItem = items[cursor];
      const rowH = estimatePackingRowHeight(nextItem, language);
      if (chunk.length > 0 && accHeight + rowH > maxRowsOnly) {
        break;
      }
      chunk.push(nextItem);
      accHeight += rowH;
      cursor += 1;
    }

    // If we reached the very last item, verify whether the summary block also fits on this page.
    // If not, move a couple of rows to the next page so the final page is never an empty summary-only page.
    if (cursor === items.length && accHeight > maxWithSummary && chunk.length > 1) {
      const moveCount = Math.min(2, chunk.length - 1);
      chunk.splice(chunk.length - moveCount, moveCount);
      cursor -= moveCount;
    }

    pages.push(chunk);
  }

  return pages;
}

export function buildCleanPackingListPayload(
  draft: PackingListData,
  workOrder: Pick<WorkOrder, 'code' | 'brandName' | 'projectTitle'>,
  updatedByName?: string,
): PackingListData {
  const safeIssueDate = (draft.issueDate || '').trim();
  const safeIncoterms = INCOTERMS_LIST.includes(draft.incoterms) ? draft.incoterms : 'EXW';
  const safeTransportMode = TRANSPORT_MODES.includes(draft.transportMode)
    ? draft.transportMode
    : 'Karayolu (TIR)';
  const safeLanguage: PackingListLanguage =
    draft.language === 'tr' || draft.language === 'en' || draft.language === 'bilingual'
      ? draft.language
      : 'bilingual';

  const consigneeAddress = (draft.consigneeAddress || '').trim().slice(0, 240);
  const carrierOrPlate = (draft.carrierOrPlate || '').trim().slice(0, 120);
  const notes = (draft.notes || '').trim().slice(0, 500);
  const cleanUpdatedByName = (updatedByName || '').trim().slice(0, 100);

  return {
    documentNo: ((draft.documentNo || '').trim() || `PL-${workOrder.code || 'DOC'}`).slice(0, 60),
    issueDate: (
      safeIssueDate.length >= 4 ? safeIssueDate : new Date().toISOString().slice(0, 10)
    ).slice(0, 32),
    consigneeName: ((draft.consigneeName || '').trim() || workOrder.brandName || 'Müşteri').slice(0, 140),
    ...(consigneeAddress ? { consigneeAddress } : {}),
    destinationCountry: ((draft.destinationCountry || '').trim() || 'İhracat / Export').slice(0, 100),
    incoterms: safeIncoterms,
    transportMode: safeTransportMode,
    hsCode: (draft.hsCode || '').trim().slice(0, 40),
    ...(carrierOrPlate ? { carrierOrPlate } : {}),
    ispm15Certified: Boolean(draft.ispm15Certified),
    language: safeLanguage,
    ...(notes ? { notes } : {}),
    ...(cleanUpdatedByName ? { updatedByName: cleanUpdatedByName } : {}),
    items: draft.items.slice(0, 30).map((it, idx) => ({
      id: (it.id || `row_${idx + 1}`).slice(0, 60),
      packageNo: ((it.packageNo || '').trim() || `PLT-${String(idx + 1).padStart(2, '0')}`).slice(0, 40),
      packageType: PACKAGE_TYPES.includes(it.packageType)
        ? it.packageType
        : 'Euro Palet (ISPM-15)',
      packageCount: Math.max(1, Math.round(toFiniteNonNeg(it.packageCount, 1))),
      description: ((it.description || '').trim() || workOrder.projectTitle || 'Teşhir Standı').slice(0, 220),
      unitQty: toFiniteNonNeg(it.unitQty, 0),
      lengthCm: toFiniteNonNeg(it.lengthCm, 0),
      widthCm: toFiniteNonNeg(it.widthCm, 0),
      heightCm: toFiniteNonNeg(it.heightCm, 0),
      netWeightKg: toFiniteNonNeg(it.netWeightKg, 0),
      grossWeightKg: toFiniteNonNeg(it.grossWeightKg, 0),
    })),
  };
}

export function formatPackingListSaveError(err: unknown): string {
  const isEn = getStoredAppLang() === 'en';
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const message = err instanceof Error ? err.message : String(err || '');

  if (code === 'permission-denied' || /permission/i.test(message)) {
    return isEn
      ? 'Packing list could not be saved to the cloud due to permissions or security rules. Please check your session and edit permissions. (permission-denied)'
      : 'Yetki veya güvenlik kuralı nedeniyle çeki listesi buluta kaydedilemedi. Lütfen oturumunuzu ve düzenleme yetkinizi kontrol edin. (permission-denied)';
  }
  if (code === 'unauthenticated') {
    return isEn
      ? 'Your session appears to have expired. Please sign out and sign back in, then try again. (unauthenticated)'
      : 'Oturum süresi dolmuş görünüyor. Lütfen çıkış yapıp tekrar giriş yaptıktan sonra yeniden deneyin. (unauthenticated)';
  }
  if (code === 'not-found') {
    return isEn
      ? 'Related work order record was not found in the cloud. Refresh the page and try again. (not-found)'
      : 'İlgili iş emri kaydı bulutta bulunamadı. Sayfayı yenileyip tekrar deneyin. (not-found)';
  }
  if (code === 'invalid-argument') {
    return isEn
      ? 'An invalid value was detected in packing list fields. Please check your entries. (invalid-argument)'
      : 'Çeki listesi alanlarında geçersiz bir değer tespit edildi. Lütfen girdiğiniz alanları kontrol edin. (invalid-argument)';
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return isEn
      ? 'Cloud server is currently unreachable. Please check your connection and try again.'
      : 'Bulut sunucusuna şu an ulaşılamıyor. Bağlantınızı kontrol edip tekrar deneyin.';
  }
  const suffix = code || message.slice(0, 80);
  if (isEn) {
    return suffix
      ? `Packing list could not be saved to the cloud (${suffix}).`
      : 'Packing list could not be saved to the cloud. Please try again.';
  }
  return suffix
    ? `Çeki listesi buluta kaydedilemedi (${suffix}).`
    : 'Çeki listesi buluta kaydedilemedi. Lütfen tekrar deneyin.';
}

export function ExportPackingListModal({
  workOrder,
  project,
  brandCity,
  companySettings,
  canSave = true,
  onClose,
}: ExportPackingListModalProps) {
  const { profile, isAdmin } = useAuth();
  const { L } = usePreferences();
  const pageRefs = useRef<(HTMLDivElement | null)[]>([]);

  const [form, setForm] = useState<PackingListData>(() =>
    workOrder.packingList
      ? {
          ...workOrder.packingList,
          items: workOrder.packingList.items.map((it) => ({ ...it })),
        }
      : buildDefaultExportPackingList(workOrder, project, brandCity),
  );
  const [showEditor, setShowEditor] = useState(canSave);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<'saved' | 'error' | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [closeBlockedByError, setCloseBlockedByError] = useState(false);

  const workOrderRef = useRef(workOrder);
  workOrderRef.current = workOrder;
  const latestFormRef = useRef<PackingListData>(form);
  latestFormRef.current = form;
  const dirtyVersionRef = useRef(0);
  const savedVersionRef = useRef(0);
  const inFlightSaveRef = useRef<Promise<boolean> | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  // Sync external Firestore updates only when there are no local pending edits
  useEffect(() => {
    if (
      workOrder.packingList &&
      !isDirty &&
      dirtyVersionRef.current === savedVersionRef.current &&
      !inFlightSaveRef.current
    ) {
      const synced: PackingListData = {
        ...workOrder.packingList,
        items: workOrder.packingList.items.map((it) => ({ ...it })),
      };
      latestFormRef.current = synced;
      setForm(synced);
    }
  }, [workOrder.packingList, isDirty]);

  const updateForm = useCallback(
    (next: PackingListData | ((prev: PackingListData) => PackingListData)) => {
      dirtyVersionRef.current += 1;
      setForm((prev) => {
        const computed = typeof next === 'function' ? next(prev) : next;
        latestFormRef.current = computed;
        return computed;
      });
      setIsDirty(true);
      setSavedNotice(false);
      setSaveFeedback(null);
      setErrorMsg(null);
      setCloseBlockedByError(false);
    },
    [],
  );

  useEffect(() => {
    document.body.classList.add('has-print-portal');
    return () => {
      document.body.classList.remove('has-print-portal');
    };
  }, []);

  const totals = useMemo(() => {
    return form.items.reduce(
      (acc, item) => {
        const pkg = Math.max(1, Number(item.packageCount) || 1);
        const qty = Math.max(0, Number(item.unitQty) || 0);
        const net = Math.max(0, Number(item.netWeightKg) || 0);
        const gross = Math.max(0, Number(item.grossWeightKg) || 0);
        const vol = calcRowVolumeM3(item);
        return {
          packages: acc.packages + pkg,
          units: acc.units + qty,
          netKg: acc.netKg + net,
          grossKg: acc.grossKg + gross,
          volumeM3: acc.volumeM3 + vol,
        };
      },
      { packages: 0, units: 0, netKg: 0, grossKg: 0, volumeM3: 0 },
    );
  }, [form.items]);

  const paginatedPages = useMemo(
    () =>
      paginatePackingListItems(
        form.items,
        form.language,
        form.ispm15Certified,
        form.notes,
      ),
    [form.items, form.language, form.ispm15Certified, form.notes],
  );

  const company = {
    companyName:
      companySettings?.companyName ||
      'Cross Yapı Tasarım Stand Hizmetleri İnş. ve Mob. San. Tic. Ltd. Şti.',
    address:
      companySettings?.address ||
      'Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul / TÜRKİYE',
    phone: companySettings?.phone || '+90 212 283 17 07',
    email: companySettings?.email || 'info@crossyapi.com',
    website: companySettings?.website || 'https://crossyapi.com',
    taxOffice: companySettings?.taxOffice || 'Esenyurt V.D.',
  };

  const t = (tr: string, en: string) => {
    if (form.language === 'tr') return tr;
    if (form.language === 'en') return en;
    return `${tr} / ${en}`;
  };

  const handleResetAuto = () => {
    updateForm(buildDefaultExportPackingList(workOrder, project, brandCity));
  };

  const handleAddRow = () => {
    if (form.items.length >= 30) return;
    const nextNum = totals.packages + 1;
    updateForm((prev) => ({
      ...prev,
      items: [
        ...prev.items,
        {
          id: `row_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
          packageNo: `PLT-${String(nextNum).padStart(2, '0')}`,
          packageType: 'İhracat Kolisi',
          packageCount: 1,
          description: 'Ek Ambalaj / Aksesuar Kolisi',
          unitQty: 1,
          lengthCm: 80,
          widthCm: 60,
          heightCm: 60,
          netWeightKg: 12,
          grossWeightKg: 14,
        },
      ],
    }));
  };

  const handleUpdateRow = (id: string, patch: Partial<PackingListItem>) => {
    updateForm((prev) => ({
      ...prev,
      items: prev.items.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    }));
  };

  const handleRemoveRow = (id: string) => {
    if (form.items.length <= 1) return;
    updateForm((prev) => ({
      ...prev,
      items: prev.items.filter((row) => row.id !== id),
    }));
  };

  const persistPackingListToCloud = useCallback(
    async (explicitDraft?: PackingListData): Promise<boolean> => {
      if (!canSave) return false;
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      while (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
        if (dirtyVersionRef.current === savedVersionRef.current && !explicitDraft) {
          return true;
        }
      }

      const runSave = async (): Promise<boolean> => {
        setSaving(true);
        setErrorMsg(null);
        setSavedNotice(false);
        setSaveFeedback(null);
        try {
          // Loop until the latest edit version is persisted cleanly
          while (true) {
            const targetVersion = dirtyVersionRef.current;
            const currentOrder = workOrderRef.current;
            const draft =
              explicitDraft && targetVersion === savedVersionRef.current
                ? explicitDraft
                : latestFormRef.current;
            if (!draft || draft.items.length === 0) return false;

            const cleanPayload = buildCleanPackingListPayload(
              draft,
              currentOrder,
              profile?.displayName || 'Sevkiyat Ekibi',
            );

            try {
              await updateDoc(doc(db, 'workOrders', currentOrder.id), {
                packingList: cleanPayload,
                updatedAt: serverTimestamp(),
              });
            } catch (primaryErr) {
              const isPermErr = (e: unknown): boolean => {
                const c =
                  typeof e === 'object' && e !== null && 'code' in e
                    ? String((e as { code?: unknown }).code || '')
                    : '';
                const m = e instanceof Error ? e.message : String(e);
                return c === 'permission-denied' || /permission/i.test(m);
              };
              if (!isPermErr(primaryErr)) {
                throw primaryErr;
              }

              const { updatedByName: _ignoredUpdatedBy, ...compatNoUpdatedBy } = cleanPayload;
              const legacy13Keys = {
                documentNo: cleanPayload.documentNo,
                issueDate: cleanPayload.issueDate,
                consigneeName: cleanPayload.consigneeName,
                consigneeAddress: cleanPayload.consigneeAddress ?? '',
                destinationCountry: cleanPayload.destinationCountry,
                incoterms: cleanPayload.incoterms,
                transportMode: cleanPayload.transportMode,
                hsCode: cleanPayload.hsCode,
                carrierOrPlate: cleanPayload.carrierOrPlate ?? '',
                ispm15Certified: cleanPayload.ispm15Certified,
                language: cleanPayload.language,
                notes: cleanPayload.notes ?? '',
                items: cleanPayload.items,
              };
              const minimal10Keys = {
                documentNo: cleanPayload.documentNo,
                issueDate: cleanPayload.issueDate,
                consigneeName: cleanPayload.consigneeName,
                destinationCountry: cleanPayload.destinationCountry,
                incoterms: cleanPayload.incoterms,
                transportMode: cleanPayload.transportMode,
                hsCode: cleanPayload.hsCode,
                ispm15Certified: cleanPayload.ispm15Certified,
                language: cleanPayload.language,
                items: cleanPayload.items,
              };

              let savedViaCompat = false;
              const candidates = [compatNoUpdatedBy, legacy13Keys, minimal10Keys];
              for (const candidate of candidates) {
                try {
                  await updateDoc(doc(db, 'workOrders', currentOrder.id), {
                    packingList: candidate,
                    updatedAt: serverTimestamp(),
                  });
                  savedViaCompat = true;
                  break;
                } catch (compatErr) {
                  if (!isPermErr(compatErr)) {
                    throw compatErr;
                  }
                }
              }
              if (!savedViaCompat) {
                throw primaryErr;
              }
            }

            savedVersionRef.current = targetVersion;
            if (dirtyVersionRef.current === targetVersion) {
              setIsDirty(false);
              setCloseBlockedByError(false);
              setSavedNotice(true);
              setSaveFeedback('saved');
              setTimeout(() => setSavedNotice(false), 3000);
              return true;
            }
            // Otherwise loop once more to flush edits made while updateDoc was in flight
          }
        } catch (err) {
          const currentOrder = workOrderRef.current;
          const errCode =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code || '')
              : '';
          const rawMessage = err instanceof Error ? err.message : String(err);

          let serverProbe = 'yok';
          let adminProbe = 'yok';
          let ruleProbe = '';
          let tokenProbe = '';
          if (errCode === 'permission-denied' || /permission/i.test(rawMessage)) {
            if (auth.currentUser) {
              try {
                const tok = await auth.currentUser.getIdTokenResult();
                const fbClaim = tok.claims.firebase as { sign_in_provider?: string } | undefined;
                tokenProbe = `tokEmail=${String(tok.claims.email || 'yok')},tokVer=${String(tok.claims.email_verified)},tokProv=${String(fbClaim?.sign_in_provider || 'yok')}`;
              } catch {
                tokenProbe = 'tokErr';
              }
            }
            try {
              const woSnap = await getDocFromServer(doc(db, 'workOrders', currentOrder.id));
              if (woSnap.exists()) {
                const d = woSnap.data() as Record<string, unknown>;
                serverProbe = `var(st=${String(d.currentStation)},owner=${d.createdBy === auth.currentUser?.uid ? 'ayni' : 'farkli'},cAt=${d.createdAt ? 'var' : 'yok'},sd=${d.shippingData ? 'var' : 'yok'},pl=${'packingList' in d ? 'var' : 'yok'})`;

                const issues: string[] = [];
                const reqWoKeys = [
                  'code',
                  'projectId',
                  'projectTitle',
                  'brandName',
                  'quantity',
                  'currentStation',
                  'stationStatus',
                  'completedStations',
                  'priority',
                  'deadline',
                  'workspaceId',
                  'createdBy',
                  'createdAt',
                ];
                const allowedWoKeys = new Set([
                  ...reqWoKeys,
                  'brandId',
                  'standType',
                  'stationProgress',
                  'assignedTeam',
                  'specsSummary',
                  'wastageNotes',
                  'packingList',
                  'shippingData',
                  'clientUids',
                  'updatedAt',
                ]);
                for (const k of reqWoKeys) {
                  if (!(k in d)) issues.push(`eksik:${k}`);
                }
                for (const k of Object.keys(d)) {
                  if (!allowedWoKeys.has(k)) issues.push(`fazla:${k}`);
                }
                if (typeof d.projectId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(d.projectId)) {
                  issues.push(`bad:projectId(${String(d.projectId)})`);
                }
                if (typeof d.createdBy !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(d.createdBy)) {
                  issues.push(`bad:createdBy(${String(d.createdBy)})`);
                }
                if (d.workspaceId !== 'cross-yapi-main') {
                  issues.push(`bad:ws(${String(d.workspaceId)})`);
                }
                if ('brandId' in d && (typeof d.brandId !== 'string' || d.brandId.length > 128)) {
                  issues.push(`bad:brandId(${typeof d.brandId})`);
                }
                if ('standType' in d && (typeof d.standType !== 'string' || d.standType.length > 80)) {
                  issues.push(`bad:standType(${typeof d.standType})`);
                }
                if ('specsSummary' in d && (typeof d.specsSummary !== 'string' || d.specsSummary.length > 500)) {
                  issues.push(`bad:specs(${typeof d.specsSummary}:${String(d.specsSummary).length})`);
                }
                if ('assignedTeam' in d && (typeof d.assignedTeam !== 'string' || d.assignedTeam.length > 100)) {
                  issues.push(`bad:team(${typeof d.assignedTeam}:${String(d.assignedTeam).length})`);
                }
                if ('wastageNotes' in d && (typeof d.wastageNotes !== 'string' || d.wastageNotes.length > 500)) {
                  issues.push(`bad:wastage(${typeof d.wastageNotes}:${String(d.wastageNotes).length})`);
                }
                if ('stationProgress' in d) {
                  const sp = d.stationProgress;
                  const validSpKeys = new Set([
                    'ahsap_cnc',
                    'metal_cnc',
                    'cnc_metal',
                    'pleksi',
                    'baski',
                    'elektrik',
                    'boyahane',
                    'kalite',
                    'sevkiyat',
                  ]);
                  const validSpVals = new Set(['pasif', 'bekliyor', 'islemde', 'tamamlandi', 'sorun_var']);
                  if (!sp || typeof sp !== 'object' || Array.isArray(sp)) {
                    issues.push('bad:stationProgress(notMap)');
                  } else {
                    for (const [sk, sv] of Object.entries(sp as Record<string, unknown>)) {
                      if (!validSpKeys.has(sk)) issues.push(`bad:spKey(${sk})`);
                      if (typeof sv !== 'string' || !validSpVals.has(sv)) {
                        issues.push(`bad:spVal(${sk}=${String(sv)})`);
                      }
                    }
                  }
                }
                if ('clientUids' in d) {
                  if (!Array.isArray(d.clientUids) || d.clientUids.length > 20) {
                    issues.push('bad:clientUids');
                  }
                }
                const validStations = new Set([
                  'ahsap_cnc',
                  'metal_cnc',
                  'cnc_metal',
                  'pleksi',
                  'boyahane',
                  'baski',
                  'elektrik',
                  'kalite',
                  'sevkiyat',
                  'tamamlandi',
                ]);
                const validStatuses = new Set(['bekliyor', 'islemde', 'tamamlandi', 'sorun_var']);
                const validPriorities = new Set(['normal', 'yuksek', 'acil']);
                if (typeof d.code !== 'string' || d.code.length < 2 || d.code.length > 40) {
                  issues.push(`bad:code(${String(d.code)})`);
                }
                if (typeof d.projectTitle !== 'string' || d.projectTitle.length < 1 || d.projectTitle.length > 160) {
                  issues.push(`bad:projectTitle(${typeof d.projectTitle}:${String(d.projectTitle).length})`);
                }
                if (typeof d.brandName !== 'string' || d.brandName.length < 1 || d.brandName.length > 120) {
                  issues.push(`bad:brandName(${typeof d.brandName}:${String(d.brandName).length})`);
                }
                if (typeof d.quantity !== 'number' || !Number.isFinite(d.quantity) || d.quantity < 1 || d.quantity > 100000) {
                  issues.push(`bad:quantity(${String(d.quantity)})`);
                }
                if (typeof d.currentStation !== 'string' || !validStations.has(d.currentStation)) {
                  issues.push(`bad:currentStation(${String(d.currentStation)})`);
                }
                if (typeof d.stationStatus !== 'string' || !validStatuses.has(d.stationStatus)) {
                  issues.push(`bad:stationStatus(${String(d.stationStatus)})`);
                }
                if (
                  !Array.isArray(d.completedStations) ||
                  d.completedStations.length > 10 ||
                  (d.completedStations.length > 0 && typeof d.completedStations[0] !== 'string')
                ) {
                  issues.push(`bad:completedStations(${JSON.stringify(d.completedStations)})`);
                }
                if (typeof d.priority !== 'string' || !validPriorities.has(d.priority)) {
                  issues.push(`bad:priority(${String(d.priority)})`);
                }
                if (typeof d.deadline !== 'string' || d.deadline.length < 4 || d.deadline.length > 32) {
                  issues.push(`bad:deadline(${String(d.deadline)})`);
                }
                if (!d.createdAt || typeof (d.createdAt as { toMillis?: unknown }).toMillis !== 'function') {
                  issues.push(`bad:createdAt(${typeof d.createdAt})`);
                }
                const cleanCheck = buildCleanPackingListPayload(
                  latestFormRef.current,
                  currentOrder,
                  profile?.displayName || 'Sevkiyat Ekibi',
                );
                if (!cleanCheck.documentNo || cleanCheck.documentNo.length > 60) issues.push('pl:docNo');
                if (!cleanCheck.issueDate || cleanCheck.issueDate.length < 4 || cleanCheck.issueDate.length > 32) {
                  issues.push(`pl:date(${cleanCheck.issueDate})`);
                }
                if (!cleanCheck.consigneeName || cleanCheck.consigneeName.length > 140) issues.push('pl:consignee');
                if (
                  cleanCheck.consigneeAddress !== undefined &&
                  (typeof cleanCheck.consigneeAddress !== 'string' || cleanCheck.consigneeAddress.length > 240)
                ) {
                  issues.push('pl:addr');
                }
                if (typeof cleanCheck.destinationCountry !== 'string' || cleanCheck.destinationCountry.length > 100) issues.push('pl:dest');
                if (!INCOTERMS_LIST.includes(cleanCheck.incoterms)) issues.push(`pl:inc(${String(cleanCheck.incoterms)})`);
                if (!TRANSPORT_MODES.includes(cleanCheck.transportMode)) issues.push(`pl:tm(${String(cleanCheck.transportMode)})`);
                if (typeof cleanCheck.hsCode !== 'string' || cleanCheck.hsCode.length > 40) issues.push('pl:hs');
                if (
                  cleanCheck.carrierOrPlate !== undefined &&
                  (typeof cleanCheck.carrierOrPlate !== 'string' || cleanCheck.carrierOrPlate.length > 120)
                ) {
                  issues.push('pl:plate');
                }
                if (typeof cleanCheck.ispm15Certified !== 'boolean') issues.push('pl:ispm');
                if (!['bilingual', 'tr', 'en'].includes(cleanCheck.language)) issues.push(`pl:lang(${String(cleanCheck.language)})`);
                if (
                  cleanCheck.notes !== undefined &&
                  (typeof cleanCheck.notes !== 'string' || cleanCheck.notes.length > 500)
                ) {
                  issues.push('pl:notes');
                }
                if (
                  cleanCheck.updatedByName !== undefined &&
                  (typeof cleanCheck.updatedByName !== 'string' || cleanCheck.updatedByName.length > 100)
                ) {
                  issues.push('pl:updBy');
                }
                if (cleanCheck.items.length < 1 || cleanCheck.items.length > 30 || typeof cleanCheck.items[0] !== 'object') issues.push('pl:items');

                let minWriteProbe = 'not_run';
                try {
                  await updateDoc(doc(db, 'workOrders', currentOrder.id), {
                    updatedAt: serverTimestamp(),
                  });
                  minWriteProbe = 'minWrite_OK';
                } catch (minErr) {
                  const mCode =
                    typeof minErr === 'object' && minErr !== null && 'code' in minErr
                      ? String((minErr as { code?: unknown }).code || '')
                      : 'err';
                  minWriteProbe = `minWrite_FAIL(${mCode})`;
                }
                let rulesSyncProbe = 'not_run';
                try {
                  await getDocFromServer(doc(db, 'test', 'connection'));
                  rulesSyncProbe = 'rulesSync_OK';
                } catch (rsErr) {
                  const rCode =
                    typeof rsErr === 'object' && rsErr !== null && 'code' in rsErr
                      ? String((rsErr as { code?: unknown }).code || '')
                      : 'err';
                  rulesSyncProbe = `rulesSync_${rCode}`;
                }
                const plDump = `plKeys=[${Object.keys(cleanCheck).join(',')}],doc=${cleanCheck.documentNo.length},dt=${cleanCheck.issueDate},cName=${cleanCheck.consigneeName.length},dest=${cleanCheck.destinationCountry.length},inc=${cleanCheck.incoterms},tm=${cleanCheck.transportMode},hs=${cleanCheck.hsCode.length},lang=${cleanCheck.language},notes=${(cleanCheck.notes || '').length},upd=${(cleanCheck.updatedByName || '').length},ispm=${typeof cleanCheck.ispm15Certified},cnt=${cleanCheck.items.length},compat4=fail,${rulesSyncProbe}`;
                issues.push(minWriteProbe);
                issues.push(plDump);
                ruleProbe = issues.join(',');
              } else {
                serverProbe = 'dokuman_yok';
              }
            } catch (probeErr) {
              const pCode =
                typeof probeErr === 'object' && probeErr !== null && 'code' in probeErr
                  ? String((probeErr as { code?: unknown }).code || '')
                  : 'hata';
              serverProbe = `okuma_red(${pCode})`;
            }
            if (auth.currentUser?.uid) {
              try {
                const admSnap = await getDocFromServer(doc(db, 'admins', auth.currentUser.uid));
                adminProbe = admSnap.exists() ? 'var' : 'yok';
              } catch (admErr) {
                const aCode =
                  typeof admErr === 'object' && admErr !== null && 'code' in admErr
                    ? String((admErr as { code?: unknown }).code || '')
                    : 'hata';
                adminProbe = `okuma_red(${aCode})`;
              }
            }
          }

          const diag = {
            errorCode: errCode || null,
            error: rawMessage,
            workOrderId: currentOrder.id,
            workOrderCode: currentOrder.code,
            canSave,
            isAdmin,
            adminProbe,
            serverProbe,
            ruleProbe,
            tokenProbe,
            authInfo: {
              uid: auth.currentUser?.uid ?? null,
              email: auth.currentUser?.email ?? null,
              emailVerified: auth.currentUser?.emailVerified ?? null,
              providers:
                auth.currentUser?.providerData?.map((p) => p.providerId) || [],
            },
            profileInfo: profile
              ? {
                  role: profile.role,
                  userType: profile.userType,
                  stationCode: profile.stationCode,
                  active: profile.active,
                  permissions: profile.permissions,
                }
              : null,
            itemCount: latestFormRef.current.items.length,
          };
          console.error('Packing list save failed:', JSON.stringify(diag));
          setSaveFeedback('error');
          const baseMsg = formatPackingListSaveError(err);
          if (errCode === 'permission-denied' || /permission/i.test(rawMessage)) {
            const providers = diag.authInfo.providers.join(',') || 'none';
            const prodPerm = profile?.permissions?.production ?? 'yok';
            const stPerm = profile?.permissions?.stations ?? 'yok';
            setErrorMsg(
              `${baseMsg} [Tanı: email=${diag.authInfo.email ?? 'yok'} | verified=${String(diag.authInfo.emailVerified)} | provider=${providers} | isAdmin=${String(isAdmin)} | adminDoc=${adminProbe} | rol=${profile?.role ?? 'yok'} | active=${String(profile?.active)} | st=${profile?.stationCode ?? 'yok'} | prod=${prodPerm}/st=${stPerm} | wo=${serverProbe} | rule=${ruleProbe || 'n/a'} | ${tokenProbe || 'noTok'}]`,
            );
          } else {
            setErrorMsg(baseMsg);
          }
          return false;
        } finally {
          setSaving(false);
        }
      };

      const promise = runSave().finally(() => {
        if (inFlightSaveRef.current === promise) {
          inFlightSaveRef.current = null;
        }
      });
      inFlightSaveRef.current = promise;
      return promise;
    },
    [canSave, isAdmin, profile, workOrder.id],
  );

  // Auto-save edited packing list fields & rows after a short pause so changes are never lost
  useEffect(() => {
    if (
      !isDirty ||
      !canSave ||
      closeBlockedByError ||
      saveFeedback === 'error' ||
      form.items.length === 0
    ) {
      return;
    }
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    const timer = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistPackingListToCloud();
    }, 650);
    autoSaveTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (autoSaveTimerRef.current === timer) {
        autoSaveTimerRef.current = null;
      }
    };
  }, [isDirty, canSave, closeBlockedByError, saveFeedback, form, persistPackingListToCloud]);

  const handleSaveCloud = async () => {
    await persistPackingListToCloud(latestFormRef.current);
  };

  const handleCloseModal = async () => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    while (inFlightSaveRef.current) {
      await inFlightSaveRef.current;
    }
    if (
      canSave &&
      latestFormRef.current.items.length > 0 &&
      (isDirty || dirtyVersionRef.current > savedVersionRef.current)
    ) {
      const ok = await persistPackingListToCloud(latestFormRef.current);
      if (!ok) {
        setCloseBlockedByError(true);
        return;
      }
    }
    onClose();
  };

  const handleExportCsv = () => {
    downloadCsv(
      `CrossYapi-Ceki-Listesi-${workOrder.code}.csv`,
      [
        'Kap No / Package No',
        'Kap Tipi / Type',
        'Kap Adedi / Pkgs',
        'Malzeme Tanımı / Description',
        'Ürün Adedi / Qty',
        'En (cm)',
        'Boy (cm)',
        'Yükseklik (cm)',
        'Hacim (m3)',
        'Net (kg)',
        'Brüt (kg)',
      ],
      form.items.map((it) => [
        it.packageNo,
        it.packageType,
        it.packageCount,
        it.description,
        it.unitQty,
        it.lengthCm,
        it.widthCm,
        it.heightCm,
        calcRowVolumeM3(it).toFixed(3),
        it.netWeightKg,
        it.grossWeightKg,
      ]),
    );
  };

  const handleDownloadPdf = async () => {
    const activePages = pageRefs.current.slice(0, paginatedPages.length).filter(Boolean) as HTMLDivElement[];
    if (activePages.length === 0) return;
    setDownloading(true);
    setErrorMsg(null);
    try {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      if (
        canSave &&
        latestFormRef.current.items.length > 0 &&
        (isDirty || dirtyVersionRef.current > savedVersionRef.current)
      ) {
        await persistPackingListToCloud(latestFormRef.current);
      }
      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pdfWidth = pdf.internal.pageSize.getWidth();
      const pdfHeight = pdf.internal.pageSize.getHeight();

      for (let i = 0; i < activePages.length; i += 1) {
        const pageEl = activePages[i];
        const dataUrl = await toPng(pageEl, {
          pixelRatio: 2,
          backgroundColor: '#ffffff',
          skipFonts: true,
          cacheBust: true,
          width: 794,
          style: {
            margin: '0',
          },
        });

        if (i > 0) {
          pdf.addPage('a4', 'portrait');
        }

        const imgProps = pdf.getImageProperties(dataUrl);
        const renderedHeight = (imgProps.height * pdfWidth) / imgProps.width;

        if (renderedHeight <= pdfHeight) {
          pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, renderedHeight);
        } else {
          const fitWidth = (imgProps.width * pdfHeight) / imgProps.height;
          const offsetX = (pdfWidth - fitWidth) / 2;
          pdf.addImage(dataUrl, 'PNG', offsetX, 0, fitWidth, pdfHeight);
        }
      }

      pdf.save(`CrossYapi-Ceki-Listesi-${workOrder.code}.pdf`);
    } catch (err) {
      console.error('Packing list PDF generation failed:', err);
      setErrorMsg(
        L(
          'Çeki listesi PDF dosyası oluşturulurken bir hata oluştu.',
          'An error occurred while generating the packing list PDF.',
        ),
      );
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-3 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="max-w-[920px] mx-auto space-y-4 print:max-w-none print:space-y-0">
        {/* Top Action Toolbar (Hidden when printing) */}
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 sticky top-2 z-10 shadow-sm">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {L('İhracat Çeki Listesi', 'Export Packing List')} · {workOrder.code}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {workOrder.brandName} · {workOrder.quantity} {L('adet', 'pcs')} · {paginatedPages.length}{' '}
              {L('A4 Sayfa · Otomatik kap, ağırlık ve m³ hesabı', 'A4 Pages · Auto package, weight & m³ calculation')}
              {canSave && saving && (
                <span className="ml-2 text-amber-700 dark:text-amber-400 font-medium">
                  · {L('Kaydediliyor...', 'Saving...')}
                </span>
              )}
              {canSave && !saving && saveFeedback === 'saved' && !isDirty && (
                <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-medium">
                  · {L('Buluta kaydedildi', 'Saved to cloud')}
                </span>
              )}
              {canSave && saveFeedback === 'error' && (
                <span className="ml-2 text-red-600 dark:text-red-400 font-medium">
                  · {L('Kayıt hatası', 'Save error')}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canSave && (
              <button
                type="button"
                onClick={() => setShowEditor((s) => !s)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap ${
                  showEditor
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
                }`}
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>
                  {showEditor
                    ? L('Düzenlemeyi Gizle', 'Hide Editor')
                    : L('Bilgileri Düzenle', 'Edit Details')}
                </span>
              </button>
            )}

            {canSave && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveCloud()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>CSV</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                if (inFlightSaveRef.current) {
                  await inFlightSaveRef.current;
                }
                if (
                  canSave &&
                  latestFormRef.current.items.length > 0 &&
                  (isDirty || dirtyVersionRef.current > savedVersionRef.current)
                ) {
                  await persistPackingListToCloud(latestFormRef.current);
                }
                window.print();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{L('Yazdır', 'Print')}</span>
            </button>

            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownloadPdf()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {downloading ? L('Hazırlanıyor...', 'Preparing...') : L('PDF İndir', 'Download PDF')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleCloseModal()}
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
              aria-label={L('Kapat', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Interactive Packing List Editor (Hidden in PDF & Print) */}
        {showEditor && (
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {L('İhracat Sevkiyat & Ambalaj Detayları', 'Export Shipment & Packaging Details')}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  {L(
                    'Stand tipi ve adede göre otomatik hesaplanan koli/palet, brüt/net kg ve m³ bilgilerini düzenleyebilirsiniz.',
                    'You can edit the box/pallet, gross/net kg and m³ figures auto-calculated from stand type and quantity.',
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={form.language}
                  onChange={(e) =>
                    updateForm((prev) => ({
                      ...prev,
                      language: e.target.value as PackingListLanguage,
                    }))
                  }
                  className="px-2.5 py-1 text-[11px] border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950 font-medium text-slate-700 dark:text-slate-200"
                >
                  <option value="bilingual">{L('Çift Dilli (TR / EN)', 'Bilingual (TR / EN)')}</option>
                  <option value="tr">{L('Sadece Türkçe', 'Turkish Only')}</option>
                  <option value="en">{L('Sadece İngilizce', 'Only English')}</option>
                </select>
                <button
                  type="button"
                  onClick={handleResetAuto}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{L('Otomatik Hesapla', 'Auto Calculate')}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Belge No', 'Document No')}
                </label>
                <input
                  value={form.documentNo}
                  onChange={(e) =>
                    updateForm((prev) => ({ ...prev, documentNo: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Düzenleme Tarihi', 'Issue Date')}
                </label>
                <input
                  type="date"
                  value={form.issueDate}
                  onChange={(e) =>
                    updateForm((prev) => ({ ...prev, issueDate: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Teslim Şekli (Incoterms)', 'Incoterms')}
                </label>
                <select
                  value={form.incoterms}
                  onChange={(e) =>
                    updateForm((prev) => ({
                      ...prev,
                      incoterms: e.target.value as PackingListIncoterms,
                    }))
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {INCOTERMS_LIST.map((inc) => (
                    <option key={inc} value={inc}>
                      {inc}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('GTİP / HS Code', 'HS Code')}
                </label>
                <input
                  value={form.hsCode}
                  onChange={(e) => updateForm((prev) => ({ ...prev, hsCode: e.target.value }))}
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                  placeholder="9403.60.90"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Alıcı Firma / Marka', 'Consignee / Brand')}
                </label>
                <input
                  value={form.consigneeName}
                  onChange={(e) =>
                    updateForm((prev) => ({ ...prev, consigneeName: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Varış Ülkesi / Liman', 'Destination Country / Port')}
                </label>
                <input
                  value={form.destinationCountry}
                  onChange={(e) =>
                    updateForm((prev) => ({ ...prev, destinationCountry: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                  placeholder={L('Örn: Almanya / Hamburg', 'e.g. Germany / Hamburg')}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Taşıma Modu', 'Transport Mode')}
                </label>
                <select
                  value={form.transportMode}
                  onChange={(e) =>
                    updateForm((prev) => ({
                      ...prev,
                      transportMode: e.target.value as PackingListTransportMode,
                    }))
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {TRANSPORT_MODES.map((tm) => (
                    <option key={tm} value={tm}>
                      {L(tm, TRANSPORT_MODE_EN[tm])}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Plaka / Konteyner / AWB', 'Plate / Container / AWB')}
                </label>
                <input
                  value={form.carrierOrPlate || ''}
                  onChange={(e) =>
                    updateForm((prev) => ({ ...prev, carrierOrPlate: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                  placeholder="34 ABC 123 / MSKU..."
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Alıcı Teslimat Adresi / Mağaza Grubu', 'Consignee Delivery Address / Store Group')}
                </label>
                <input
                  value={form.consigneeAddress || ''}
                  onChange={(e) =>
                    updateForm((prev) => ({ ...prev, consigneeAddress: e.target.value }))
                  }
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                  placeholder={L('Teslimat adresi veya depo bilgisi...', 'Delivery address or warehouse details...')}
                />
              </div>

              <div className="sm:col-span-2 flex items-end pb-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-800 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={form.ispm15Certified}
                    onChange={(e) =>
                      updateForm((prev) => ({ ...prev, ispm15Certified: e.target.checked }))
                    }
                    className="w-4 h-4 accent-slate-900 dark:accent-slate-100"
                  />
                  <span>
                    {L(
                      'ISPM-15 Isıl İşlem Damgalı İhracat Paleti / Sandığı Onayı Ekle',
                      'Include ISPM-15 Heat-Treated Export Pallet / Crate Certification',
                    )}
                  </span>
                </label>
              </div>
            </div>

            {/* Editable Rows Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {L('Kap / Palet Satırları', 'Package / Pallet Rows')} ({form.items.length}/30)
                </div>
                <button
                  type="button"
                  disabled={form.items.length >= 30}
                  onClick={handleAddRow}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>{L('Yeni Kap / Palet Satırı', 'New Package / Pallet Row')}</span>
                </button>
              </div>

              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300">
                      <th className="py-2 px-2">{L('Kap No', 'Pkg No')}</th>
                      <th className="py-2 px-2">{L('Kap Tipi', 'Pkg Type')}</th>
                      <th className="py-2 px-2 w-16">{L('Kap Ad.', 'Pkgs')}</th>
                      <th className="py-2 px-2 min-w-[180px]">{L('Ürün / İçerik Tanımı', 'Item / Content Description')}</th>
                      <th className="py-2 px-2 w-16">{L('Adet', 'Qty')}</th>
                      <th className="py-2 px-2 w-14">{L('En(cm)', 'L(cm)')}</th>
                      <th className="py-2 px-2 w-14">{L('Boy(cm)', 'W(cm)')}</th>
                      <th className="py-2 px-2 w-14">{L('Yük(cm)', 'H(cm)')}</th>
                      <th className="py-2 px-2 w-16">{L('Net(kg)', 'Net(kg)')}</th>
                      <th className="py-2 px-2 w-16">{L('Brüt(kg)', 'Gross(kg)')}</th>
                      <th className="py-2 px-2 text-right">m³</th>
                      <th className="py-2 px-1"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {form.items.map((row) => (
                      <tr key={row.id}>
                        <td className="p-1.5">
                          <input
                            value={row.packageNo}
                            onChange={(e) => handleUpdateRow(row.id, { packageNo: e.target.value })}
                            className="w-20 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <select
                            value={row.packageType}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                packageType: e.target.value as PackingListPackageType,
                              })
                            }
                            className="px-1.5 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                          >
                            {PACKAGE_TYPES.map((pt) => (
                              <option key={pt} value={pt}>
                                {L(pt, PACKAGE_TYPE_EN[pt])}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={1}
                            value={row.packageCount}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                packageCount: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-14 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            value={row.description}
                            onChange={(e) =>
                              handleUpdateRow(row.id, { description: e.target.value })
                            }
                            className="w-full px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={0}
                            value={row.unitQty}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                unitQty: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-14 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={0}
                            value={row.lengthCm}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                lengthCm: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-14 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={0}
                            value={row.widthCm}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                widthCm: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-14 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            min={0}
                            value={row.heightCm}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                heightCm: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-14 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.1"
                            min={0}
                            value={row.netWeightKg}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                netWeightKg: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-16 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5">
                          <input
                            type="number"
                            step="0.1"
                            min={0}
                            value={row.grossWeightKg}
                            onChange={(e) =>
                              handleUpdateRow(row.id, {
                                grossWeightKg: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-16 px-1.5 py-1 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                          />
                        </td>
                        <td className="p-1.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {calcRowVolumeM3(row).toFixed(2)}
                        </td>
                        <td className="p-1 text-center">
                          {form.items.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveRow(row.id)}
                              className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              title={L('Satırı Sil', 'Delete Row')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                {L('Gümrük / Ambalaj & Yükleme Notu', 'Customs / Packaging & Loading Note')}
              </label>
              <textarea
                rows={2}
                maxLength={500}
                value={form.notes || ''}
                onChange={(e) => updateForm((prev) => ({ ...prev, notes: e.target.value }))}
                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs"
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="no-print p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
            <span>{errorMsg}</span>
            {closeBlockedByError && (
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 rounded-md cursor-pointer whitespace-nowrap"
              >
                {L('Kaydetmeden Kapat', 'Close Without Saving')}
              </button>
            )}
          </div>
        )}

        {/* OFFICIAL MULTI-PAGE A4 PACKING LIST SHEETS */}
        <div className="overflow-x-auto pb-4 space-y-6 print:overflow-visible print:pb-0 print:space-y-0">
          {paginatedPages.map((pageItems, pageIndex) => {
            const isFirstPage = pageIndex === 0;
            const isLastPage = pageIndex === paginatedPages.length - 1;
            const totalPages = paginatedPages.length;

            return (
              <div
                key={pageIndex}
                ref={(el) => {
                  pageRefs.current[pageIndex] = el;
                }}
                style={{
                  backgroundColor: '#ffffff',
                  color: '#0f172a',
                  width: '794px',
                  minHeight: '1123px',
                }}
                className={`mx-auto border border-slate-200 shadow-sm px-7 py-7 flex flex-col justify-between print:border-0 print:shadow-none ${
                  !isLastPage ? 'print:break-after-page' : ''
                }`}
              >
                <div className="space-y-4 min-w-0">
                  {isFirstPage ? (
                    <>
                      {/* Page 1 Official Header */}
                      <div className="flex items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
                        <div className="flex items-start gap-3 flex-1 min-w-0">
                          <img
                            src={LOGO_ASSET_PATH}
                            alt="Cross Yapı Tasarım"
                            className="h-14 w-14 object-contain border border-slate-200 rounded-lg p-1 bg-white shrink-0"
                          />
                          <div className="space-y-0.5 min-w-0">
                            <div className="text-[13px] font-bold text-slate-900 leading-tight">
                              {company.companyName}
                            </div>
                            <div className="text-[10px] text-slate-600 leading-snug">
                              {company.address}
                            </div>
                            <div className="text-[10px] text-slate-600">
                              Tel: {company.phone} · {company.email}
                            </div>
                            <div className="text-[10px] text-slate-600">
                              {company.website} · {company.taxOffice}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0 w-[250px] space-y-0.5">
                          <div className="text-[15px] font-bold tracking-tight text-slate-900 uppercase leading-tight">
                            {form.language === 'tr'
                              ? 'İHRACAT ÇEKİ LİSTESİ'
                              : form.language === 'en'
                                ? 'PACKING LIST'
                                : 'ÇEKİ LİSTESİ / PACKING LIST'}
                          </div>
                          <div className="text-[11px] font-mono font-semibold text-slate-800">
                            {t('Belge No', 'Doc No')}: {form.documentNo}
                          </div>
                          <div className="text-[10px] text-slate-600 tabular-nums">
                            {t('Tarih', 'Date')}: {formatDate(form.issueDate)}
                          </div>
                          <div className="text-[10px] text-slate-600 font-mono">
                            {t('İş Emri', 'Work Order')}: {workOrder.code}
                          </div>
                          {totalPages > 1 && (
                            <div className="text-[10px] font-mono font-semibold text-slate-700 pt-0.5">
                              {t('Sayfa', 'Page')} {pageIndex + 1} / {totalPages}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Shipper / Consignee & Customs Metadata */}
                      <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-[11px]">
                        <div className="space-y-1 min-w-0">
                          <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-500">
                            {t('Alıcı / Marka', 'Consignee / Buyer')}
                          </div>
                          <div className="text-[13px] font-bold text-slate-900 truncate">
                            {form.consigneeName}
                          </div>
                          {form.consigneeAddress && (
                            <div className="text-slate-700 break-words">{form.consigneeAddress}</div>
                          )}
                          <div className="text-slate-700">
                            <span className="font-medium">{t('Varış', 'Destination')}:</span>{' '}
                            {form.destinationCountry}
                          </div>
                          <div className="text-slate-700 break-words">
                            <span className="font-medium">{t('Proje', 'Project')}:</span>{' '}
                            {workOrder.projectTitle}
                          </div>
                        </div>

                        <div className="space-y-1 min-w-0">
                          <div className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-500">
                            {t('Gümrük & Lojistik Bilgileri', 'Customs & Logistics')}
                          </div>
                          <div className="text-slate-700">
                            <span className="font-medium">{t('Teslim Şekli', 'Incoterms')}:</span>{' '}
                            <span className="font-mono font-semibold text-slate-900">
                              {form.incoterms}
                            </span>
                          </div>
                          <div className="text-slate-700 break-words">
                            <span className="font-medium">{t('Taşıma', 'Transport')}:</span>{' '}
                            {form.language === 'en'
                              ? TRANSPORT_MODE_EN[form.transportMode]
                              : form.language === 'tr'
                                ? form.transportMode
                                : `${form.transportMode} (${TRANSPORT_MODE_EN[form.transportMode]})`}
                          </div>
                          <div className="text-slate-700">
                            <span className="font-medium">{t('GTİP', 'HS Code')}:</span>{' '}
                            <span className="font-mono font-semibold text-slate-900">
                              {form.hsCode || '-'}
                            </span>
                          </div>
                          {form.carrierOrPlate && (
                            <div className="text-slate-700">
                              <span className="font-medium">
                                {t('Araç / Konteyner', 'Plate / Container')}:
                              </span>{' '}
                              <span className="font-mono">{form.carrierOrPlate}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </>
                  ) : (
                    /* Continuation Page Compact Header */
                    <div className="flex items-center justify-between gap-4 pb-3 border-b-2 border-slate-900">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={LOGO_ASSET_PATH}
                          alt="Cross Yapı Tasarım"
                          className="h-9 w-9 object-contain border border-slate-200 rounded-md p-0.5 bg-white shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {company.companyName}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {form.consigneeName} · {workOrder.projectTitle}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-xs font-bold text-slate-900 uppercase">
                          {form.language === 'tr'
                            ? 'İHRACAT ÇEKİ LİSTESİ (DEVAM)'
                            : form.language === 'en'
                              ? 'PACKING LIST (CONT.)'
                              : 'ÇEKİ LİSTESİ / PACKING LIST'}
                        </div>
                        <div className="text-[10px] font-mono text-slate-600">
                          {form.documentNo} · {workOrder.code} · {t('Sayfa', 'Page')} {pageIndex + 1} /{' '}
                          {totalPages}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Line Items Table (Fixed Widths = 100% of 738px content width) */}
                  <div className="space-y-1.5">
                    {isFirstPage && (
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        {t('Kap & Ambalaj Detay Tablosu', 'Package & Weight Breakdown')}
                      </div>
                    )}
                    <table className="w-full table-fixed text-left border-collapse border border-slate-200 text-[10px]">
                      <colgroup>
                        <col style={{ width: '9%' }} />
                        <col style={{ width: '16%' }} />
                        <col style={{ width: '6%' }} />
                        <col style={{ width: '25%' }} />
                        <col style={{ width: '7%' }} />
                        <col style={{ width: '12%' }} />
                        <col style={{ width: '8%' }} />
                        <col style={{ width: '9%' }} />
                        <col style={{ width: '8%' }} />
                      </colgroup>
                      <thead>
                        <tr className="bg-slate-900 text-white">
                          <th className="py-2 px-1.5 font-medium leading-tight">
                            {t('Kap No', 'Pkg No')}
                          </th>
                          <th className="py-2 px-1.5 font-medium leading-tight">
                            {t('Ambalaj', 'Package Type')}
                          </th>
                          <th className="py-2 px-1 font-medium text-center leading-tight">
                            {t('Kap', 'Pkgs')}
                          </th>
                          <th className="py-2 px-1.5 font-medium leading-tight">
                            {t('Malzeme Tanımı', 'Description')}
                          </th>
                          <th className="py-2 px-1 font-medium text-right leading-tight">
                            {t('Adet', 'Qty')}
                          </th>
                          <th className="py-2 px-1 font-medium text-center leading-tight">
                            {t('Ölçü (cm)', 'Dims (cm)')}
                          </th>
                          <th className="py-2 px-1 font-medium text-right leading-tight">
                            {t('Net (kg)', 'Net (kg)')}
                          </th>
                          <th className="py-2 px-1 font-medium text-right leading-tight">
                            {t('Brüt (kg)', 'Gross (kg)')}
                          </th>
                          <th className="py-2 px-1.5 font-medium text-right leading-tight">
                            {t('Hacim', 'Vol.')}
                            <div className="text-[9px] font-normal opacity-80">m³</div>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {pageItems.map((item) => {
                          const typeLabel =
                            form.language === 'en'
                              ? PACKAGE_TYPE_EN[item.packageType]
                              : item.packageType;
                          return (
                            <tr key={item.id}>
                              <td className="py-2 px-1.5 font-mono font-semibold text-slate-900 break-words align-top">
                                {item.packageNo}
                              </td>
                              <td className="py-2 px-1.5 text-slate-700 leading-snug break-words align-top">
                                {typeLabel}
                              </td>
                              <td className="py-2 px-1 text-center font-mono tabular-nums font-semibold align-top">
                                {item.packageCount}
                              </td>
                              <td className="py-2 px-1.5 text-slate-800 leading-snug break-words align-top">
                                {item.description}
                              </td>
                              <td className="py-2 px-1 text-right font-mono tabular-nums align-top">
                                {item.unitQty}
                              </td>
                              <td className="py-2 px-1 text-center font-mono tabular-nums text-slate-700 break-words align-top">
                                {item.lengthCm}×{item.widthCm}×{item.heightCm}
                              </td>
                              <td className="py-2 px-1 text-right font-mono tabular-nums align-top">
                                {item.netWeightKg.toFixed(1)}
                              </td>
                              <td className="py-2 px-1 text-right font-mono tabular-nums font-semibold text-slate-900 align-top">
                                {item.grossWeightKg.toFixed(1)}
                              </td>
                              <td className="py-2 px-1.5 text-right font-mono tabular-nums align-top">
                                {calcRowVolumeM3(item).toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      {isLastPage && (
                        <tfoot>
                          <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                            <td className="py-2 px-1.5" colSpan={2}>
                              {t('GENEL TOPLAM', 'GRAND TOTAL')}
                            </td>
                            <td className="py-2 px-1 text-center font-mono tabular-nums">
                              {totals.packages}
                            </td>
                            <td className="py-2 px-1.5 text-slate-600 font-normal">
                              {t('Toplam Kap & Adet', 'Total Packages & Units')}
                            </td>
                            <td className="py-2 px-1 text-right font-mono tabular-nums">
                              {totals.units}
                            </td>
                            <td className="py-2 px-1 text-center">—</td>
                            <td className="py-2 px-1 text-right font-mono tabular-nums">
                              {totals.netKg.toFixed(1)}
                            </td>
                            <td className="py-2 px-1 text-right font-mono tabular-nums">
                              {totals.grossKg.toFixed(1)}
                            </td>
                            <td className="py-2 px-1.5 text-right font-mono tabular-nums">
                              {totals.volumeM3.toFixed(2)}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>

                  {/* Summary, Declarations & Signatures ONLY on Last Page */}
                  {isLastPage && (
                    <>
                      {/* Totals KPI Summary Strip */}
                      <div className="grid grid-cols-5 gap-2 text-center">
                        <div className="border border-slate-200 rounded-lg p-2 bg-slate-50 min-w-0">
                          <div className="text-[9.5px] leading-tight text-slate-500">
                            {t('Toplam Kap', 'Total Pkgs')}
                          </div>
                          <div className="text-[13px] font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                            {totals.packages}
                          </div>
                        </div>
                        <div className="border border-slate-200 rounded-lg p-2 bg-slate-50 min-w-0">
                          <div className="text-[9.5px] leading-tight text-slate-500">
                            {t('Toplam Ürün', 'Total Units')}
                          </div>
                          <div className="text-[13px] font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                            {totals.units}
                          </div>
                        </div>
                        <div className="border border-slate-200 rounded-lg p-2 bg-slate-50 min-w-0">
                          <div className="text-[9.5px] leading-tight text-slate-500">
                            {t('Net Ağırlık', 'Net Weight')}
                          </div>
                          <div className="text-[13px] font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                            {totals.netKg.toFixed(1)} kg
                          </div>
                        </div>
                        <div className="border border-slate-200 rounded-lg p-2 bg-slate-900 text-white min-w-0">
                          <div className="text-[9.5px] leading-tight text-slate-300">
                            {t('Brüt Ağırlık', 'Gross Weight')}
                          </div>
                          <div className="text-[13px] font-mono font-bold mt-0.5 tabular-nums">
                            {totals.grossKg.toFixed(1)} kg
                          </div>
                        </div>
                        <div className="border border-slate-200 rounded-lg p-2 bg-slate-50 min-w-0">
                          <div className="text-[9.5px] leading-tight text-slate-500">
                            {t('Toplam Hacim', 'Total Vol.')}
                          </div>
                          <div className="text-[13px] font-mono font-bold text-slate-900 mt-0.5 tabular-nums">
                            {totals.volumeM3.toFixed(2)} m³
                          </div>
                        </div>
                      </div>

                      {/* Export Declarations & Notes */}
                      {(form.ispm15Certified || (form.notes && form.notes.trim())) && (
                        <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-[10.5px] text-slate-700 space-y-1">
                          <div className="font-semibold text-slate-900 text-[11px]">
                            {t('Ambalaj & Gümrük Beyanı', 'Packaging & Customs Declaration')}
                          </div>
                          {form.ispm15Certified && (
                            <div className="font-medium text-emerald-800">
                              ✓{' '}
                              {t(
                                'Bu sevkiyatta kullanılan tüm ahşap palet ve sandıklar ISPM-15 ısıl işlem standardına uygundur.',
                                'All wooden pallets and crates used in this shipment comply with ISPM-15 heat-treatment standards.',
                              )}
                            </div>
                          )}
                          {form.notes && form.notes.trim() && (
                            <div className="break-words">{form.notes.trim()}</div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                {/* Page Footer (Continuation indicator or Final Signatures) */}
                {isLastPage ? (
                  <div className="pt-5 mt-5 border-t border-slate-200 space-y-3">
                    <div className="grid grid-cols-2 gap-6 text-xs">
                      <div className="border border-slate-200 rounded-lg p-3.5 h-24 flex flex-col justify-between">
                        <div className="text-[11px] font-semibold text-slate-900">
                          {t('GÖNDERİCİ KAŞE & İMZA', 'SHIPPER STAMP & SIGNATURE')}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Cross Yapı Tasarım · {formatDate(form.issueDate)}
                        </div>
                      </div>
                      <div className="border border-slate-200 rounded-lg p-3.5 h-24 flex flex-col justify-between">
                        <div className="text-[11px] font-semibold text-slate-900">
                          {t('SEVKİYAT / NAKLİYE TESLİM ONAYI', 'CARRIER / RECEIVER ACKNOWLEDGMENT')}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {t('Tarih / Ad Soyad / İmza', 'Date / Full Name / Signature')}
                        </div>
                      </div>
                    </div>
                    {totalPages > 1 && (
                      <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                        <span>
                          {form.documentNo} · {workOrder.code}
                        </span>
                        <span>
                          {t('Sayfa', 'Page')} {pageIndex + 1} / {totalPages}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="pt-3 mt-4 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500 font-mono">
                    <span>
                      {t(
                        'Devamı sonraki sayfada yer almaktadır...',
                        'Continued on next page...',
                      )}
                    </span>
                    <span>
                      {t('Sayfa', 'Page')} {pageIndex + 1} / {totalPages}
                    </span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
