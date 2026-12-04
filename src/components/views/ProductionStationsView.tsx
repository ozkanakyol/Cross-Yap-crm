import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardList,
  FileCode2,
  Play,
  Plus,
  Printer,
  QrCode,
  RotateCcw,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import {
  getLocalizedProductionStations,
  getLocalizedStandType,
  getLocalizedStationLabel,
} from '../../i18n/erpLabels';
import type { ErpDataState } from '../../hooks/useErpData';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatDate } from '../../lib/format';
import { resetAndSeedWorkOrders } from '../../lib/seedData';
import { ProjectAttachmentsPanel } from '../ProjectAttachmentsPanel';
import {
  deriveProjectStageFromWorkOrders,
  deriveWorkOrderAggregate,
  generateNextWorkOrderCode,
  getWorkOrderStationProgress,
  MANUFACTURING_STATION_CODES,
  normalizeProjectStage,
  PRODUCTION_STATIONS,
  type Project,
  type ProjectAttachment,
  type StationCode,
  type StationFilterCode,
  STATIONS,
  type StationStepStatus,
  type WorkOrder,
  WORKSPACE_ID,
} from '../../types/erp';

interface ProductionStationsViewProps {
  data: ErpDataState;
  mode: 'matrix' | 'kiosk';
  initialStation?: StationCode;
  canEdit?: boolean;
  assignedStation?: StationFilterCode;
  onModeChange: (mode: 'matrix' | 'kiosk') => void;
}

export function ProductionStationsView({
  data,
  mode,
  initialStation = 'ahsap_cnc',
  canEdit = true,
  assignedStation = 'all',
  onModeChange,
}: ProductionStationsViewProps) {
  const { user, profile, isAdmin, canEdit: canEditAuth, canView: canViewAuth } = useAuth();
  const { lang, L } = usePreferences();
  const localizedProductionStations = getLocalizedProductionStations(lang);
  const effectiveAssignedStation: StationFilterCode = isAdmin
    ? 'all'
    : (assignedStation as string) === 'cnc_metal'
      ? 'ahsap_cnc'
      : assignedStation;
  const isDepartmentScoped = !isAdmin && effectiveAssignedStation !== 'all';
  const visibleStations = isDepartmentScoped
    ? localizedProductionStations.filter((s) => s.code === effectiveAssignedStation)
    : localizedProductionStations;

  const safeInitialStation: StationCode = isDepartmentScoped
    ? effectiveAssignedStation === 'sevkiyat'
      ? 'ahsap_cnc'
      : (effectiveAssignedStation as StationCode)
    : initialStation === 'sevkiyat'
      ? 'ahsap_cnc'
      : initialStation;
  const [activeStation, setActiveStation] = useState<StationCode>(safeInitialStation);

  const canPlanProduction = canEdit && canEditAuth('production') && !isDepartmentScoped;
  const canOperateActiveStation =
    canEdit &&
    effectiveAssignedStation !== 'sevkiyat' &&
    (effectiveAssignedStation === 'all' || effectiveAssignedStation === activeStation);

  useEffect(() => {
    if (isDepartmentScoped) {
      if (effectiveAssignedStation !== 'sevkiyat') {
        setActiveStation(effectiveAssignedStation as StationCode);
      }
      return;
    }
    setActiveStation(initialStation === 'sevkiyat' ? 'ahsap_cnc' : initialStation);
  }, [initialStation, isDepartmentScoped, effectiveAssignedStation]);
  const [qrSearch, setQrSearch] = useState('');
  const [issueTarget, setIssueTarget] = useState<WorkOrder | null>(null);
  const [issueText, setIssueText] = useState('');
  const [qrModalOrder, setQrModalOrder] = useState<WorkOrder | null>(null);
  const [docsModalOrder, setDocsModalOrder] = useState<WorkOrder | null>(null);
  const [confirmAdvanceTarget, setConfirmAdvanceTarget] = useState<{
    wo: WorkOrder;
    station: StationCode;
  } | null>(null);
  const [advanceBusy, setAdvanceBusy] = useState(false);
  const [qcTarget, setQcTarget] = useState<WorkOrder | null>(null);
  const [qcChecks, setQcChecks] = useState({
    ledTest: true,
    acrylicJoints: true,
    surfaceFinish: true,
    testerFit: true,
    uvPrint: true,
    packaging: true,
    defectNotes: '',
  });

  // Production Planning Queue (Projects approved in Tasarım & Teklif awaiting planning & technical files)
  const planningProjects = data.projects.filter(
    (p) => normalizeProjectStage(p.stage) === 'planlama',
  );
  const planningProjectIdsKey = planningProjects
    .map((p) => p.id)
    .sort()
    .join('|');
  const [projectAttachmentsMap, setProjectAttachmentsMap] = useState<
    Record<string, ProjectAttachment[]>
  >({});
  const [stationDrafts, setStationDrafts] = useState<Record<string, StationCode[]>>({});
  const [notesDrafts, setNotesDrafts] = useState<Record<string, string>>({});
  const [planBusyId, setPlanBusyId] = useState<string | null>(null);
  const [planSavedId, setPlanSavedId] = useState<string | null>(null);
  const [planDocsProject, setPlanDocsProject] = useState<Project | null>(null);
  const [finalApproveTarget, setFinalApproveTarget] = useState<{
    project: Project;
    stations: StationCode[];
    planningNotes: string;
    prodFiles: ProjectAttachment[];
  } | null>(null);
  const [finalConfirmChecked, setFinalConfirmChecked] = useState(false);
  const [finalApproveBusy, setFinalApproveBusy] = useState(false);
  const [confirmResetMatrixWo, setConfirmResetMatrixWo] = useState(false);
  const [resetMatrixBusy, setResetMatrixBusy] = useState(false);
  const [resetMatrixMessage, setResetMatrixMessage] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'matrix' || !planningProjectIdsKey) {
      setProjectAttachmentsMap({});
      return;
    }
    const ids = planningProjectIdsKey.split('|').filter(Boolean);
    const unsubs = ids.map((projectId) => {
      const q = query(
        collection(db, 'projects', projectId, 'attachments'),
        where('workspaceId', '==', WORKSPACE_ID),
      );
      return onSnapshot(
        q,
        (snap) => {
          const items = snap.docs.map(
            (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as ProjectAttachment,
          );
          setProjectAttachmentsMap((prev) => ({ ...prev, [projectId]: items }));
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, `projects/${projectId}/attachments`);
        },
      );
    });
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [mode, planningProjectIdsKey]);

  const getDraftStations = (project: Project): StationCode[] => {
    if (stationDrafts[project.id]) return stationDrafts[project.id];
    if (project.plannedStations && project.plannedStations.length > 0) {
      return project.plannedStations.filter((c) => c !== 'sevkiyat');
    }
    return [...MANUFACTURING_STATION_CODES];
  };

  const getDraftNotes = (project: Project): string => {
    if (notesDrafts[project.id] !== undefined) return notesDrafts[project.id];
    return project.planningNotes || '';
  };

  const toggleDraftStation = (project: Project, code: StationCode) => {
    const current = getDraftStations(project);
    const next = current.includes(code)
      ? current.filter((c) => c !== code)
      : [...current, code];
    setStationDrafts((prev) => ({ ...prev, [project.id]: next }));
  };

  const setDraftStationPreset = (project: Project, preset: 'mfg' | 'all') => {
    const next =
      preset === 'mfg'
        ? [...MANUFACTURING_STATION_CODES]
        : PRODUCTION_STATIONS.map((s) => s.code);
    setStationDrafts((prev) => ({ ...prev, [project.id]: next }));
  };

  const handleSaveProjectPlan = async (project: Project) => {
    if (!canPlanProduction || !user) return;
    const stations = getDraftStations(project);
    if (stations.length === 0) return;
    const planningNotes = getDraftNotes(project).trim().slice(0, 1000);
    setPlanBusyId(project.id);
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        plannedStations: stations,
        planningNotes,
        plannedBy: (profile?.displayName || user.displayName || 'Üretim Planlama').slice(0, 100),
        plannedAtIso: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });
      setPlanSavedId(project.id);
      setTimeout(() => {
        setPlanSavedId((curr) => (curr === project.id ? null : curr));
      }, 2500);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
    } finally {
      setPlanBusyId(null);
    }
  };

  const handleConfirmFinalApproval = async () => {
    if (
      !finalApproveTarget ||
      !user ||
      !canPlanProduction ||
      !finalConfirmChecked ||
      finalApproveTarget.prodFiles.length === 0 ||
      finalApproveTarget.stations.length === 0
    ) {
      return;
    }
    const { project, stations, planningNotes } = finalApproveTarget;
    const stationProgress = {} as Record<StationCode, StationStepStatus>;
    for (const st of STATIONS) {
      stationProgress[st.code] = stations.includes(st.code) ? 'bekliyor' : 'pasif';
    }
    const agg = deriveWorkOrderAggregate(stationProgress);
    const woId = `wo_${Date.now()}`;
    const woCode = generateNextWorkOrderCode(data.workOrders);
    const specsSummary = [
      planningNotes.trim(),
      project.designNotes?.trim(),
      project.ralCode ? `RAL: ${project.ralCode}` : '',
    ]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 500);

    const plannerName = (profile?.displayName || user.displayName || 'Üretim Planlama').slice(
      0,
      100,
    );
    const nowIso = new Date().toISOString();

    const brand = data.brands.find((b) => b.id === project.brandId);
    const mergedClientUids = Array.from(
      new Set([...(brand?.clientUids || []), ...(project.clientUids || [])]),
    );

    setFinalApproveBusy(true);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'workOrders', woId), {
        code: woCode,
        projectId: project.id,
        projectTitle: project.title.slice(0, 160),
        brandId: project.brandId,
        brandName: project.brandName.slice(0, 120),
        standType: (project.standType || '').slice(0, 80),
        quantity: project.quantity,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        stationProgress,
        priority: project.priority,
        deadline: project.deadline,
        assignedTeam: 'Üretim Planlama Onaylı',
        specsSummary,
        wastageNotes: '',
        clientUids: mergedClientUids,
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'projects', project.id), {
        stage: 'uretim',
        plannedStations: stations,
        planningNotes: planningNotes.trim().slice(0, 1000),
        plannedBy: (project.plannedBy || plannerName).slice(0, 100),
        plannedAtIso: project.plannedAtIso || nowIso,
        planApprovedBy: plannerName,
        planApprovedAtIso: nowIso,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setFinalApproveTarget(null);
      setFinalConfirmChecked(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `projects/${project.id}`);
    } finally {
      setFinalApproveBusy(false);
    }
  };

  const isStationActive = (status: StationStepStatus) =>
    status === 'bekliyor' || status === 'islemde' || status === 'sorun_var';

  const departmentWorkOrders = isDepartmentScoped
    ? effectiveAssignedStation === 'sevkiyat'
      ? []
      : data.workOrders.filter((w) =>
          isStationActive(
            getWorkOrderStationProgress(w)[effectiveAssignedStation as StationCode],
          ),
        )
    : data.workOrders;

  const filteredOrders = departmentWorkOrders.filter(
    (w) =>
      w.code.toLowerCase().includes(qrSearch.toLowerCase()) ||
      w.brandName.toLowerCase().includes(qrSearch.toLowerCase()) ||
      w.projectTitle.toLowerCase().includes(qrSearch.toLowerCase()),
  );

  const stationQueue =
    isDepartmentScoped && effectiveAssignedStation === 'sevkiyat'
      ? []
      : filteredOrders.filter((w) => {
          const progress = getWorkOrderStationProgress(w);
          return isStationActive(progress[activeStation]);
        });

  const computeCompletedProgress = (
    wo: WorkOrder,
    station: StationCode,
  ): {
    nextProgress: Record<StationCode, StationStepStatus>;
    unlockedLabels: string[];
  } => {
    const hasExplicitParallel = Boolean(
      wo.stationProgress && Object.keys(wo.stationProgress).length > 0,
    );
    const nextProgress = { ...getWorkOrderStationProgress(wo), [station]: 'tamamlandi' as const };
    const unlockedLabels: string[] = [];

    if (hasExplicitParallel) {
      if (MANUFACTURING_STATION_CODES.includes(station)) {
        const anyMfgStillOpen = MANUFACTURING_STATION_CODES.some((code) =>
          isStationActive(nextProgress[code]),
        );
        if (!anyMfgStillOpen && nextProgress.kalite === 'pasif') {
          nextProgress.kalite = 'bekliyor';
          unlockedLabels.push(L('7. Ön Kurulum & Kalite Kontrol', '7. Pre-Assembly & QC'));
        }
      } else if (station === 'kalite' && nextProgress.sevkiyat === 'pasif') {
        const anyMfgStillOpen = MANUFACTURING_STATION_CODES.some((code) =>
          isStationActive(nextProgress[code]),
        );
        if (!anyMfgStillOpen) {
          // Hand off silently to the dedicated Sevkiyat & Filo module
          nextProgress.sevkiyat = 'bekliyor';
        }
      }
    } else {
      const idx = PRODUCTION_STATIONS.findIndex((s) => s.code === station);
      if (idx >= 0 && idx < PRODUCTION_STATIONS.length - 1) {
        const nextSt = localizedProductionStations[idx + 1];
        if (nextSt && nextProgress[nextSt.code] === 'pasif') {
          nextProgress[nextSt.code] = 'bekliyor';
          unlockedLabels.push(nextSt.label);
        }
      } else if (station === 'kalite' && nextProgress.sevkiyat === 'pasif') {
        nextProgress.sevkiyat = 'bekliyor';
      }
    }

    return { nextProgress, unlockedLabels };
  };

  const handleStartStation = async (wo: WorkOrder, station: StationCode) => {
    const nextProgress = {
      ...getWorkOrderStationProgress(wo),
      [station]: 'islemde' as StationStepStatus,
    };
    const agg = deriveWorkOrderAggregate(nextProgress);
    try {
      await updateDoc(doc(db, 'workOrders', wo.id), {
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        wastageNotes: wo.wastageNotes || '',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrders/${wo.id}`);
    }
  };

  const handleCompleteAndAdvance = (wo: WorkOrder, station: StationCode) => {
    if (station === 'kalite') {
      setQcTarget(wo);
      return;
    }
    setConfirmAdvanceTarget({ wo, station });
  };

  const getCompletionOutcomeLabel = (wo: WorkOrder, station: StationCode) => {
    const { nextProgress, unlockedLabels } = computeCompletedProgress(wo, station);
    if (unlockedLabels.length > 0) {
      return `${unlockedLabels.join(', ')} ${L('Aktifleştirilecek', 'Will Activate')}`;
    }
    const anyProdOpen = PRODUCTION_STATIONS.some((s) => isStationActive(nextProgress[s.code]));
    if (!anyProdOpen) {
      return L('Üretim & KK Tamamlandı (Sevkiyata Hazır)', 'Production & QC Done (Ready to Ship)');
    }
    return `${localizedProductionStations.find((s) => s.code === station)?.shortLabel || station} ${L('Tamamlandı', 'Completed')}`;
  };

  const completeStationOnOrder = async (wo: WorkOrder, station: StationCode) => {
    const { nextProgress } = computeCompletedProgress(wo, station);
    const agg = deriveWorkOrderAggregate(nextProgress);
    const nextWastageNotes = agg.stationStatus === 'sorun_var' ? wo.wastageNotes || '' : '';

    setAdvanceBusy(true);
    try {
      await updateDoc(doc(db, 'workOrders', wo.id), {
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        wastageNotes: nextWastageNotes,
        updatedAt: serverTimestamp(),
      });

      const updatedWo: WorkOrder = {
        ...wo,
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        wastageNotes: nextWastageNotes,
      };
      const project = data.projects.find((p) => p.id === wo.projectId);
      if (project) {
        const siblingWos = data.workOrders
          .map((item) => (item.id === wo.id ? updatedWo : item))
          .filter((item) => item.projectId === project.id);
        const nextStage = deriveProjectStageFromWorkOrders(
          project,
          siblingWos,
          data.dispatchLots,
        );
        if (nextStage !== normalizeProjectStage(project.stage)) {
          try {
            await updateDoc(doc(db, 'projects', wo.projectId), {
              stage: nextStage,
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Stage sync is best-effort for station operators without CRM access
          }
        }
      }
      setConfirmAdvanceTarget(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrders/${wo.id}`);
    } finally {
      setAdvanceBusy(false);
    }
  };

  const handleActivateStationInMatrix = async (wo: WorkOrder, station: StationCode) => {
    if (!canEdit || assignedStation !== 'all' || wo.currentStation === 'tamamlandi') return;
    const currentProgress = getWorkOrderStationProgress(wo);
    if (currentProgress[station] !== 'pasif') return;
    const nextProgress = {
      ...currentProgress,
      [station]: 'bekliyor' as StationStepStatus,
    };
    const agg = deriveWorkOrderAggregate(nextProgress);
    try {
      await updateDoc(doc(db, 'workOrders', wo.id), {
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrders/${wo.id}`);
    }
  };

  const handleReportIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueTarget || !issueText.trim()) return;
    const nextProgress = {
      ...getWorkOrderStationProgress(issueTarget),
      [activeStation]: 'sorun_var' as StationStepStatus,
    };
    const agg = deriveWorkOrderAggregate(nextProgress);
    try {
      await updateDoc(doc(db, 'workOrders', issueTarget.id), {
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        wastageNotes: issueText.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });
      setIssueTarget(null);
      setIssueText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrders/${issueTarget.id}`);
    }
  };

  const handleSubmitStationQc = async (result: 'gecti' | 'revizyon') => {
    if (!qcTarget || !user) return;
    const qcId = `qc_${Date.now()}`;
    try {
      await setDoc(doc(db, 'qcReports', qcId), {
        workOrderId: qcTarget.id,
        workOrderCode: qcTarget.code,
        projectTitle: qcTarget.projectTitle,
        brandName: qcTarget.brandName,
        inspectorName: profile?.displayName || 'Atölye KK Ekibi',
        result,
        ledTest: qcChecks.ledTest,
        acrylicJoints: qcChecks.acrylicJoints,
        surfaceFinish: qcChecks.surfaceFinish,
        testerFit: qcChecks.testerFit,
        uvPrint: qcChecks.uvPrint,
        packaging: qcChecks.packaging,
        defectNotes: qcChecks.defectNotes.trim().slice(0, 600),
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (result === 'gecti') {
        await completeStationOnOrder(qcTarget, 'kalite');
      } else {
        const nextProgress = {
          ...getWorkOrderStationProgress(qcTarget),
          kalite: 'sorun_var' as StationStepStatus,
        };
        const agg = deriveWorkOrderAggregate(nextProgress);
        await updateDoc(doc(db, 'workOrders', qcTarget.id), {
          stationProgress: nextProgress,
          currentStation: agg.currentStation,
          stationStatus: agg.stationStatus,
          completedStations: agg.completedStations,
          wastageNotes: qcChecks.defectNotes.trim().slice(0, 500) || 'KK revizyon talebi',
          updatedAt: serverTimestamp(),
        });
      }
      setQcTarget(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `qcReports/${qcId}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg self-start">
          {canViewAuth('production') && !isDepartmentScoped && (
            <button
              type="button"
              onClick={() => onModeChange('matrix')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                mode === 'matrix'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {L(`Üretim Takip Matrisi (${departmentWorkOrders.length})`, `Production Matrix (${departmentWorkOrders.length})`)}
            </button>
          )}
          <button
            type="button"
            onClick={() => onModeChange('kiosk')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              mode === 'kiosk'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {L('Üretim İstasyonları (Atölye Tablet)', 'Production Stations (Workshop Kiosk)')}
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={qrSearch}
            onChange={(e) => setQrSearch(e.target.value)}
            placeholder={L('QR / İş emri kodu (WO-2026)...', 'QR / Work order code (WO-2026)...')}
            className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 w-64 font-mono"
          />
        </div>
      </div>

      {/* MODE 1: PLANNING QUEUE & 8-STATION MATRIX */}
      {mode === 'matrix' && (
        <div className="space-y-6 no-print">
          {/* PRODUCTION PLANNING QUEUE & FINAL APPROVAL GATE */}
          {!isDepartmentScoped && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg shrink-0 mt-0.5">
                  <ClipboardList className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {L(`Üretim Planlama Kuyruğu & Son Onay (${planningProjects.length})`, `Production Planning Queue & Final Approval (${planningProjects.length})`)}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Tasarım & Teklif onayı alan projeler burada planlanır. Teknik çizim & üretim dosyaları yüklendikten sonra son onay verilerek üretim istasyonlarına aktarılır.',
                      'Projects approved in Design & Quote are planned here. Once technical drawings & production files are uploaded, final sign-off releases them to workshop stations.',
                    )}
                  </p>
                </div>
              </div>
              {planningProjects.length > 0 && (
                <div className="text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 px-3 py-1.5 rounded-lg whitespace-nowrap self-start sm:self-center">
                  {L(`${planningProjects.length} Proje Üretim Onayı Bekliyor`, `${planningProjects.length} Projects Awaiting Release`)}
                </div>
              )}
            </div>

            {planningProjects.length === 0 ? (
              <div className="px-5 py-6 text-xs text-slate-500 dark:text-slate-400">
                {L(
                  'Şu anda Üretim Planlama aşamasında bekleyen proje bulunmuyor. CRM & Projeler ekranından Tasarım & Teklif onayı alan işler otomatik olarak buraya düşer.',
                  'No projects currently waiting in Production Planning. Projects approved in Design & Quote from CRM & Projects automatically appear here.',
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {planningProjects.map((project) => {
                  const attachments = projectAttachmentsMap[project.id] || [];
                  const prodFiles = attachments.filter(
                    (a) => a.category === 'production_files',
                  );
                  const designFiles = attachments.filter(
                    (a) => a.category === 'client_designs',
                  );
                  const selectedStations = getDraftStations(project);
                  const notes = getDraftNotes(project);
                  const hasExistingWo = data.workOrders.some(
                    (w) => w.projectId === project.id,
                  );
                  const isBusy = planBusyId === project.id;
                  const isSaved = planSavedId === project.id;
                  const canFinalApprove =
                    canPlanProduction &&
                    prodFiles.length > 0 &&
                    selectedStations.length > 0 &&
                    !hasExistingWo;

                  return (
                    <div key={project.id} className="p-5 space-y-4">
                      {/* Header Row */}
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                              {project.code}
                            </span>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {project.brandName}
                            </span>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="text-slate-600 dark:text-slate-400">
                              {getLocalizedStandType(project.standType, lang)}
                            </span>
                            {project.priority === 'acil' && (
                              <span className="px-2 py-0.5 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 rounded text-[11px] font-semibold">
                                {L('Acil Termin', 'Urgent Deadline')}
                              </span>
                            )}
                            {project.plannedAtIso && (
                              <span className="px-2 py-0.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 rounded text-[11px] font-medium">
                                {L('Plan Kayıtlı', 'Plan Saved')} ({project.plannedBy || L('Planlama', 'Planning')})
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {project.title}
                          </h3>
                          <div className="text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                            <span>
                              {L('Adet:', 'Qty:')}{' '}
                              <strong className="text-slate-800 dark:text-slate-200">{project.quantity}</strong>
                            </span>
                            <span>
                              {L('Termin:', 'Deadline:')}{' '}
                              <strong className="text-slate-800 dark:text-slate-200">
                                {formatDate(project.deadline)}
                              </strong>
                            </span>
                            {project.storeChain && (
                              <span>
                                {L('Lokasyon:', 'Location:')} {project.storeChain}
                              </span>
                            )}
                            {designFiles.length > 0 && (
                              <span>
                                {L('Tasarım Render:', 'Design Renders:')} {designFiles.length} {L('dosya', 'files')}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Technical File Readiness & Action */}
                        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                          <div
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${
                              prodFiles.length > 0
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                            }`}
                          >
                            <FileCode2 className="w-3.5 h-3.5" />
                            <span>
                              {prodFiles.length > 0
                                ? L(`Üretim Dosyası Hazır (${prodFiles.length} dosya)`, `Production Files Ready (${prodFiles.length})`)
                                : L('Üretim Dosyası Eksik (3. Alan)', 'Missing Production Files (Sec. 3)')}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPlanDocsProject(project)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>{L('Üretim Dosyası Yükle / Gör', 'Upload / View Production Files')}</span>
                          </button>
                        </div>
                      </div>

                      {/* Parallel Stations & Planning Notes */}
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2">
                        <div className="lg:col-span-7 space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                              {L('Hedef Üretim İstasyonları (Eş Zamanlı Başlatılacaklar)', 'Target Production Stations (Concurrent Launch)')}
                            </span>
                            {canPlanProduction && (
                              <div className="flex items-center gap-2 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setDraftStationPreset(project, 'mfg')}
                                  className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline cursor-pointer"
                                >
                                  {L('1-6 Eş Zamanlı', '1-6 Concurrent')}
                                </button>
                                <span className="text-slate-300 dark:text-slate-600">·</span>
                                <button
                                  type="button"
                                  onClick={() => setDraftStationPreset(project, 'all')}
                                  className="text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline cursor-pointer"
                                >
                                  {L('1-7 Tümü (İmalat + KK)', '1-7 All (Mfg + QC)')}
                                </button>
                              </div>
                            )}
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                            {localizedProductionStations.map((s) => {
                              const checked = selectedStations.includes(s.code);
                              return (
                                <button
                                  key={s.code}
                                  type="button"
                                  disabled={!canPlanProduction}
                                  onClick={() => toggleDraftStation(project, s.code)}
                                  className={`px-2.5 py-2 rounded-lg border text-[11px] font-medium text-left flex items-center gap-1.5 transition-colors ${
                                    checked
                                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                                  } ${canPlanProduction ? 'cursor-pointer' : 'opacity-70 cursor-not-allowed'}`}
                                >
                                  <span
                                    className={`w-3.5 h-3.5 rounded-xs border flex items-center justify-center shrink-0 ${
                                      checked
                                        ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border-white dark:border-slate-950'
                                        : 'border-slate-300 dark:border-slate-600'
                                    }`}
                                  >
                                    {checked && <Check className="w-2.5 h-2.5" />}
                                  </span>
                                  <span className="truncate">
                                    {s.order}. {s.shortLabel}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="lg:col-span-5 flex flex-col justify-between gap-2">
                          <div>
                            <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 mb-1.5">
                              {L('Üretim Planlama & Atölye Talimatı', 'Production Planning & Workshop Instructions')}
                            </label>
                            <textarea
                              rows={2}
                              disabled={!canPlanProduction}
                              value={notes}
                              onChange={(e) =>
                                setNotesDrafts((prev) => ({
                                  ...prev,
                                  [project.id]: e.target.value,
                                }))
                              }
                              className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 disabled:bg-slate-50 dark:disabled:bg-slate-800/60"
                              placeholder={L(
                                'Örn: Kesim önceliği gövde MDF, RAL 9003 lake kuruma sonrası elektrik montajı...',
                                'e.g. Priority cutting on MDF body, electrical assembly after RAL 9003 lacquer curing...',
                              )}
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              disabled={!canPlanProduction || isBusy || selectedStations.length === 0}
                              onClick={() => void handleSaveProjectPlan(project)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              {isSaved ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                                  <span className="text-emerald-800 dark:text-emerald-300">
                                    {L('Plan Kaydedildi', 'Plan Saved')}
                                  </span>
                                </>
                              ) : (
                                <span>{isBusy ? L('Kaydediliyor...', 'Saving...') : L('Planı Kaydet', 'Save Plan')}</span>
                              )}
                            </button>

                            <button
                              type="button"
                              disabled={!canFinalApprove}
                              onClick={() => {
                                setFinalConfirmChecked(false);
                                setFinalApproveTarget({
                                  project,
                                  stations: selectedStations,
                                  planningNotes: notes,
                                  prodFiles,
                                });
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-4 h-4" />
                              <span>{L('Son Onay Ver & Üretim İstasyonlarına Geçir', 'Final Sign-off & Release to Stations')}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {prodFiles.length === 0 && (
                        <div className="text-[11px] text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2">
                          {L(
                            'Son onay butonu kilitli: İstasyonlara aktarmadan önce yukarıdaki Üretim Dosyası Yükle / Gör butonundan 3. Teknik Çizim & Üretim Dosyaları alanına en az 1 üretim dosyası (DXF, DWG, PDF vb.) veya bulut linki yüklenmelidir.',
                            'Final sign-off is locked: Upload at least 1 production file (DXF, DWG, PDF, etc.) or cloud link into Section 3 (Technical Drawings & Production Files) via Upload / View Production Files above.',
                          )}
                        </div>
                      )}
                      {hasExistingWo && (
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2">
                          {L(
                            'Bu proje için daha önce oluşturulmuş iş emri bulunuyor.',
                            'A work order has already been created for this project.',
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
          )}

          {/* 8-STATION PRODUCTION TRACKING MATRIX */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            {isAdmin && (
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {L('Toplam', 'Total')}{' '}
                  <strong className="font-semibold text-slate-900 dark:text-slate-100">{data.workOrders.length}</strong>{' '}
                  {L('iş emri listeleniyor', 'work orders listed')}
                  {resetMatrixMessage && (
                    <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-medium">· {resetMatrixMessage}</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {confirmResetMatrixWo ? (
                    <>
                      <button
                        type="button"
                        disabled={resetMatrixBusy}
                        onClick={async () => {
                          if (!user) return;
                          setResetMatrixBusy(true);
                          setResetMatrixMessage(null);
                          try {
                            const res = await resetAndSeedWorkOrders(user.uid);
                            setConfirmResetMatrixWo(false);
                            setResetMatrixMessage(
                              L(
                                `${res.deletedWorkOrders} eski iş emri sıfırlandı, ${res.addedWorkOrders} yeni örnek iş emri yüklendi.`,
                                `${res.deletedWorkOrders} old work orders cleared, ${res.addedWorkOrders} sample work orders loaded.`,
                              ),
                            );
                          } catch (err) {
                            setResetMatrixMessage(
                              err instanceof Error
                                ? err.message
                                : L('İş emirleri sıfırlanırken bir hata oluştu.', 'Failed to reset work orders.'),
                            );
                          } finally {
                            setResetMatrixBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {resetMatrixBusy
                            ? L('Sıfırlanıyor & 25 İş Yükleniyor...', 'Resetting & Loading 25 Orders...')
                            : L(`Onayla (${data.workOrders.length} Sil · 25 Yükle)`, `Confirm (Delete ${data.workOrders.length} · Load 25)`)}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={resetMatrixBusy}
                        onClick={() => setConfirmResetMatrixWo(false)}
                        className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        {L('Vazgeç', 'Cancel')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={resetMatrixBusy}
                      onClick={() => setConfirmResetMatrixWo(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{L('Örnek İş Emirlerini Sıfırla & 25 İş Yükle', 'Reset Sample Work Orders & Load 25')}</span>
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('İş Emri & Marka', 'Work Order & Brand')}</th>
                <th className="py-3 px-3 font-medium text-right">{L('Adet', 'Qty')}</th>
                {visibleStations.map((s) => (
                  <th key={s.code} className="py-3 px-2 font-medium text-center whitespace-nowrap">
                    {s.shortLabel}
                  </th>
                ))}
                <th className="py-3 px-4 font-medium text-right">{L('Termin & QR', 'Deadline & QR')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {filteredOrders.map((wo) => {
                const progress = getWorkOrderStationProgress(wo);
                const prodDone = !PRODUCTION_STATIONS.some((s) => isStationActive(progress[s.code]));
                return (
                  <tr key={wo.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                    <td className="py-3.5 px-4 min-w-[240px]">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{wo.code}</span>
                        {wo.priority === 'acil' && (
                          <span className="text-[11px] font-medium text-red-600 dark:text-red-400">
                            · {L('Acil', 'Urgent')}
                          </span>
                        )}
                        {prodDone && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                            · {L('Üretim Tamam', 'Production Done')}
                          </span>
                        )}
                      </div>
                      <div className="font-medium text-slate-800 dark:text-slate-200 mt-0.5">
                        {wo.brandName} · {wo.projectTitle}
                      </div>
                      {wo.stationStatus === 'sorun_var' && wo.wastageNotes && (
                        <div className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                          {L('Uyarı:', 'Alert:')} {wo.wastageNotes}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                      {wo.quantity}
                    </td>
                    {visibleStations.map((s) => {
                      const st = progress[s.code];
                      return (
                        <td key={s.code} className="py-3.5 px-2 text-center">
                          {st === 'tamamlandi' ? (
                            <span
                              title={L('Tamamlandı', 'Completed')}
                              className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 font-medium"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          ) : st === 'bekliyor' || st === 'islemde' || st === 'sorun_var' ? (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveStation(s.code);
                                onModeChange('kiosk');
                              }}
                              className={`inline-flex items-center justify-center px-2 py-1 rounded-md text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                                st === 'sorun_var'
                                  ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800'
                                  : st === 'islemde'
                                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800'
                              }`}
                            >
                              {st === 'sorun_var'
                                ? L('Sorun', 'Issue')
                                : st === 'islemde'
                                  ? L('Devam', 'Active')
                                  : L('Sırada', 'Queued')}
                            </button>
                          ) : canEdit && assignedStation === 'all' && wo.currentStation !== 'tamamlandi' ? (
                            <button
                              type="button"
                              onClick={() => void handleActivateStationInMatrix(wo, s.code)}
                              title={L(
                                `${s.shortLabel} istasyonunu bu iş için eş zamanlı başlat`,
                                `Start ${s.shortLabel} concurrently for this job`,
                              )}
                              className="inline-flex items-center justify-center w-6 h-6 rounded-md text-slate-300 dark:text-slate-600 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          ) : (
                            <span className="text-slate-300 dark:text-slate-700">—</span>
                          )}
                        </td>
                      );
                    })}
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="tabular-nums text-slate-700 dark:text-slate-300">{formatDate(wo.deadline)}</div>
                      <div className="flex items-center justify-end gap-2 mt-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setDocsModalOrder(wo)}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                        >
                          <FileCode2 className="w-3.5 h-3.5" />
                          <span>{L('Çizimler', 'Drawings')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setQrModalOrder(wo)}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>{L('QR Fişi', 'QR Card')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {filteredOrders.length === 0 && (
            <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {L(
                'Eşleşen iş emri bulunamadı. Üretim Planlama kuyruğundan son onay vererek iş emri başlatabilirsiniz.',
                'No matching work orders found. You can release a work order via Final Sign-off in the Production Planning queue.',
              )}
            </div>
          )}
            </div>
          </div>
        </div>
      )}

      {/* MODE 2: SHOP-FLOOR STATION KIOSK SCREENS */}
      {mode === 'kiosk' && (
        <div className="space-y-5 no-print">
          {/* Station Selector Bar (Department supervisors only see their own assigned station) */}
          {visibleStations.length > 0 && (
            <div
              className={
                isDepartmentScoped
                  ? 'grid grid-cols-1 sm:max-w-xs gap-2'
                  : 'grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2'
              }
            >
              {visibleStations.map((s) => {
                const count = departmentWorkOrders.filter((w) =>
                  isStationActive(getWorkOrderStationProgress(w)[s.code]),
                ).length;
                const active = activeStation === s.code;
                return (
                  <button
                    key={s.code}
                    type="button"
                    onClick={() => {
                      if (!isDepartmentScoped) {
                        setActiveStation(s.code);
                      }
                    }}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      isDepartmentScoped ? 'cursor-default' : 'cursor-pointer'
                    } ${
                      active
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                        : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono opacity-75">0{s.order}</span>
                      <span className="font-mono font-semibold tabular-nums">{count}</span>
                    </div>
                    <div className="text-xs font-semibold mt-1 truncate">{s.shortLabel}</div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Active Station Header */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              {isDepartmentScoped && effectiveAssignedStation === 'sevkiyat' ? (
                <>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {L('8. Sevkiyat Departmanı', '8. Shipping Department')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {L(
                      'Hesabınız yalnızca Sevkiyat istasyonuna atanmıştır; diğer üretim istasyonlarına ait işler gizlenmiştir.',
                      'Your account is assigned exclusively to the Shipping station; jobs from other production stations are hidden.',
                    )}
                  </p>
                </>
              ) : (
                <>
                  <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                    {localizedProductionStations.find((s) => s.code === activeStation)?.label}{' '}
                    {L('İstasyon Ekranı', 'Station Screen')}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {localizedProductionStations.find((s) => s.code === activeStation)?.description}
                  </p>
                  {isDepartmentScoped && (
                    <p className="text-xs font-medium text-slate-700 dark:text-slate-300 mt-1.5">
                      {L(
                        'Departman Filtresi Aktif: Yalnızca kendi departmanınıza ait işler listelenmektedir.',
                        'Department Filter Active: Only work orders assigned to your department are listed.',
                      )}
                    </p>
                  )}
                  {!canOperateActiveStation && (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400 mt-1.5">
                      {L(
                        'Bu istasyonda müdahale yetkiniz bulunmuyor (Yalnızca görüntüleme',
                        'You do not have edit access on this station (View only',
                      )}
                      {effectiveAssignedStation !== 'all'
                        ? ` · ${L('Yetkili İstasyon:', 'Assigned Station:')} ${getLocalizedStationLabel(
                            effectiveAssignedStation,
                            lang,
                          )}`
                        : ''}
                      ).
                    </p>
                  )}
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                {L(`Kuyrukta ${stationQueue.length} İş Emri`, `${stationQueue.length} Work Orders in Queue`)}
              </div>
            </div>
          </div>

          {/* Touch-Friendly Station Work Order Cards */}
          {stationQueue.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-sm text-slate-500 dark:text-slate-400">
              {isDepartmentScoped && effectiveAssignedStation === 'sevkiyat'
                ? L(
                    'Bu ekranda görüntülenecek üretim istasyonu işi bulunmuyor.',
                    'No production station jobs to display on this screen.',
                  )
                : L(
                    'Bu istasyonda şu anda bekleyen veya devam eden iş emri bulunmuyor.',
                    'No pending or active work orders at this station right now.',
                  )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {stationQueue.map((wo) => {
                const progress = getWorkOrderStationProgress(wo);
                const myStatus = progress[activeStation];
                const activeSiblings = localizedProductionStations.filter(
                  (s) => progress[s.code] !== 'pasif',
                );

                return (
                  <div
                    key={wo.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{wo.code}</span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span
                            className={`font-semibold ${
                              myStatus === 'sorun_var'
                                ? 'text-red-600 dark:text-red-400'
                                : myStatus === 'islemde'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {myStatus === 'sorun_var'
                              ? L('Sorun / Revizyon Bekliyor', 'Issue / Revision Pending')
                              : myStatus === 'islemde'
                                ? L('İstasyonda Devam Ediyor', 'In Progress at Station')
                                : L('Başlamaya Hazır', 'Ready to Start')}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {wo.brandName} · {wo.projectTitle}
                        </h3>
                        <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                          {L('Miktar:', 'Qty:')}{' '}
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {wo.quantity} {L('adet', 'pcs')}
                          </span>
                          <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                          {L('Termin:', 'Deadline:')}{' '}
                          <span className="font-semibold text-slate-900 dark:text-slate-100">{formatDate(wo.deadline)}</span>
                        </div>
                        {wo.specsSummary && (
                          <div className="text-xs text-slate-600 dark:text-slate-400 pt-1">{wo.specsSummary}</div>
                        )}
                        {wo.wastageNotes && (
                          <div className="p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300 mt-2">
                            <span className="font-semibold">{L('Not / Fire:', 'Note / Scrap:')} </span>
                            {wo.wastageNotes}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setQrModalOrder(wo)}
                          className="p-2 bg-white border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 cursor-pointer"
                          title={L('QR İş Emri Kartı', 'QR Work Order Card')}
                        >
                          <QRCodeSVG value={wo.code} size={52} />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDocsModalOrder(wo)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded cursor-pointer whitespace-nowrap"
                        >
                          <FileCode2 className="w-3 h-3" />
                          <span>{L('Teknik Çizim', 'Drawings')}</span>
                        </button>
                      </div>
                    </div>

                    {/* Parallel Stations Status Strip */}
                    {!isDepartmentScoped && activeSiblings.length > 1 && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-1.5">
                          {L('Projedeki Diğer Eş Zamanlı İstasyonlar', 'Other Concurrent Stations on Project')}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {activeSiblings.map((s) => {
                            const st = progress[s.code];
                            const badgeCls =
                              st === 'tamamlandi'
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : st === 'islemde'
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                                  : st === 'sorun_var'
                                    ? 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800'
                                    : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800';
                            const stTxt =
                              st === 'tamamlandi'
                                ? L('Tamam', 'Done')
                                : st === 'islemde'
                                  ? L('Devam', 'Active')
                                  : st === 'sorun_var'
                                    ? L('Sorun', 'Issue')
                                    : L('Sırada', 'Queued');
                            return (
                              <span
                                key={s.code}
                                className={`px-2 py-0.5 text-[10px] font-medium border rounded ${badgeCls}`}
                              >
                                {s.shortLabel}: {stTxt}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Large Touch-Friendly Operator Actions (>=44px height) */}
                    {canOperateActiveStation && (
                      <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2.5">
                        {myStatus !== 'islemde' && (
                          <button
                            type="button"
                            onClick={() => void handleStartStation(wo, activeStation)}
                            className="inline-flex items-center gap-2 px-4 py-3 text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap min-h-[44px]"
                          >
                            <Play className="w-4 h-4" />
                            <span>{L('İşe Başla (Devam Ediyor)', 'Start Work (In Progress)')}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleCompleteAndAdvance(wo, activeStation)}
                          className="inline-flex items-center gap-2 px-4 py-3 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 cursor-pointer whitespace-nowrap min-h-[44px]"
                        >
                          <Check className="w-4 h-4" />
                          <span>
                            {activeStation === 'kalite'
                              ? L('KK Formunu Aç & Onayla', 'Open QC Form & Approve')
                              : L('İstasyonu Tamamla', 'Complete Station')}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setIssueTarget(wo);
                            setIssueText(wo.wastageNotes || '');
                          }}
                          className="inline-flex items-center gap-1.5 px-3.5 py-3 text-xs font-medium text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-950/80 border border-red-200 dark:border-red-800 rounded-lg cursor-pointer whitespace-nowrap min-h-[44px]"
                        >
                          <AlertTriangle className="w-4 h-4" />
                          <span>{L('Fire / Sorun Bildir', 'Report Scrap / Issue')}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* CONFIRM COMPLETE STATION MODAL */}
      {confirmAdvanceTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('İstasyon Tamamlama Onayı', 'Station Completion Confirmation')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {L(
                    'Yanlışlıkla tamamlandı işaretlenmesini önlemek için işlemi onaylayın.',
                    'Confirm to prevent accidentally marking the station as complete.',
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={advanceBusy}
                onClick={() => setConfirmAdvanceTarget(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  {confirmAdvanceTarget.wo.code}
                </span>
                <span className="font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  {confirmAdvanceTarget.wo.quantity} {L('adet', 'pcs')}
                </span>
              </div>
              <div className="font-medium text-slate-900 dark:text-slate-100">
                {confirmAdvanceTarget.wo.brandName} · {confirmAdvanceTarget.wo.projectTitle}
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 flex items-center gap-2 text-slate-700 dark:text-slate-300 flex-wrap">
                <span className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded font-medium">
                  {localizedProductionStations.find((s) => s.code === confirmAdvanceTarget.station)?.label ||
                    confirmAdvanceTarget.station}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="px-2 py-1 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded font-semibold">
                  {getCompletionOutcomeLabel(
                    confirmAdvanceTarget.wo,
                    confirmAdvanceTarget.station,
                  )}
                </span>
              </div>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {L(
                'Onayladığınızda bu istasyondaki çalışma Tamamlandı olarak kaydedilecektir. Projede eş zamanlı çalışan diğer istasyonlar kendi ekranlarında devam etmeye devam eder.',
                'Once confirmed, this station will be marked Completed. Other concurrent stations on the project will continue independently.',
              )}
            </p>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={advanceBusy}
                onClick={() => setConfirmAdvanceTarget(null)}
                className="px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer min-h-[44px]"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={advanceBusy}
                onClick={() =>
                  void completeStationOnOrder(
                    confirmAdvanceTarget.wo,
                    confirmAdvanceTarget.station,
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60 cursor-pointer min-h-[44px]"
              >
                <Check className="w-4 h-4" />
                <span>
                  {advanceBusy ? L('Kaydediliyor...', 'Saving...') : L('Evet, İstasyonu Tamamla', 'Yes, Complete Station')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TECHNICAL DRAWINGS & FILES MODAL FOR STATION */}
      {docsModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Teknik Çizimler & Proje Dosyaları', 'Technical Drawings & Project Files')} ({docsModalOrder.code})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {docsModalOrder.brandName} · {docsModalOrder.projectTitle}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDocsModalOrder(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ProjectAttachmentsPanel
              projectId={docsModalOrder.projectId}
              brandId={docsModalOrder.brandId || 'pending'}
              clientUids={docsModalOrder.clientUids || []}
              visibleCategories={['production_files', 'client_designs', 'client_requests']}
              uploadableCategories={canEdit && assignedStation === 'all' ? ['production_files'] : []}
              allowDelete={false}
              compact
            />
          </div>
        </div>
      )}

      {/* PLANNING TECHNICAL FILES MODAL */}
      {planDocsProject && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Üretim Dosyaları & Teknik Çizimler', 'Production Files & Technical Drawings')} ({planDocsProject.code})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {planDocsProject.brandName} · {planDocsProject.title}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlanDocsProject(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <ProjectAttachmentsPanel
              projectId={planDocsProject.id}
              brandId={planDocsProject.brandId}
              clientUids={planDocsProject.clientUids || []}
              visibleCategories={['production_files', 'client_designs', 'client_requests']}
              uploadableCategories={canPlanProduction ? ['production_files', 'client_designs'] : []}
              allowDelete={canPlanProduction}
              compact
            />
          </div>
        </div>
      )}

      {/* FINAL APPROVAL GATE MODAL BEFORE RELEASING TO STATIONS */}
      {finalApproveTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Son Üretim Onayı & İstasyonlara Aktarım', 'Final Production Sign-off & Station Release')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {L(
                    'Üretim planı ve teknik dosyalar doğrulandıktan sonra iş emri atölye istasyonlarına açılacaktır.',
                    'Once the production plan and technical files are verified, the work order will be released to workshop stations.',
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={finalApproveBusy}
                onClick={() => setFinalApproveTarget(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                  {finalApproveTarget.project.code}
                </span>
                <span className="font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                  {finalApproveTarget.project.quantity} {L('adet', 'pcs')} · {L('Termin:', 'Deadline:')}{' '}
                  {formatDate(finalApproveTarget.project.deadline)}
                </span>
              </div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {finalApproveTarget.project.brandName} · {finalApproveTarget.project.title}
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                <div className="font-semibold text-slate-700 dark:text-slate-300">
                  {L('Başlatılacak İstasyonlar', 'Stations to Launch')} ({finalApproveTarget.stations.length}):
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {finalApproveTarget.stations.map((code) => (
                    <span
                      key={code}
                      className="px-2 py-0.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded text-[11px] font-medium"
                    >
                      {getLocalizedStationLabel(code, lang)}
                    </span>
                  ))}
                </div>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                <div className="font-semibold text-emerald-800 dark:text-emerald-400">
                  {L('Yüklü Üretim Dosyaları', 'Uploaded Production Files')} ({finalApproveTarget.prodFiles.length}):
                </div>
                <ul className="space-y-0.5 text-slate-700 dark:text-slate-300">
                  {finalApproveTarget.prodFiles.slice(0, 5).map((f) => (
                    <li key={f.id} className="truncate">
                      · {f.fileName}
                    </li>
                  ))}
                  {finalApproveTarget.prodFiles.length > 5 && (
                    <li className="text-slate-500 dark:text-slate-400">
                      + {finalApproveTarget.prodFiles.length - 5} {L('dosya daha', 'more files')}
                    </li>
                  )}
                </ul>
              </div>
              {finalApproveTarget.planningNotes.trim() && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300">
                  <span className="font-semibold">{L('Planlama Notu:', 'Planning Note:')}</span>{' '}
                  {finalApproveTarget.planningNotes.trim()}
                </div>
              )}
            </div>

            <label className="flex items-start gap-2.5 p-3 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60 text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={finalConfirmChecked}
                onChange={(e) => setFinalConfirmChecked(e.target.checked)}
                className="w-4 h-4 accent-slate-900 dark:accent-emerald-400 mt-0.5 shrink-0"
              />
              <span>
                {L(
                  'Üretim planını, seçili eş zamanlı istasyonları ve yüklü teknik çizim/üretim dosyalarını kontrol ettim; iş emrinin atölye istasyonlarına aktarılmasını onaylıyorum.',
                  'I have verified the production plan, selected concurrent stations, and uploaded technical drawings/production files; I approve releasing the work order to workshop stations.',
                )}
              </span>
            </label>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={finalApproveBusy}
                onClick={() => setFinalApproveTarget(null)}
                className="px-4 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={!finalConfirmChecked || finalApproveBusy}
                onClick={() => void handleConfirmFinalApproval()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {finalApproveBusy
                    ? L('Aktarılıyor...', 'Releasing...')
                    : L('Evet, Onayla ve İstasyonlara Aktar', 'Yes, Approve & Release')}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ISSUE / WASTAGE MODAL */}
      {issueTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <form
            onSubmit={handleReportIssue}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {L('Sorun / Fire Bildirimi', 'Report Issue / Scrap')} ({issueTarget.code})
              </h3>
              <button type="button" onClick={() => setIssueTarget(null)} className="text-slate-500 dark:text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {L(
                  'Açıklama (Eksik malzeme, çizik, ölçü sapması veya fire adedi)',
                  'Description (Missing material, scratch, tolerance error, or scrap count)',
                )}
              </label>
              <textarea
                required
                rows={3}
                value={issueText}
                onChange={(e) => setIssueText(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                placeholder={L(
                  'Örn: 2 adet 5mm pleksi bükümde çatladı, yedek kesim gerekiyor.',
                  'e.g. 2x 5mm acrylic sheets cracked during bending, replacement cut needed.',
                )}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIssueTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 cursor-pointer"
              >
                {L('Bildirimi Kaydet', 'Save Report')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* INLINE STATION 6 QUALITY CHECKLIST MODAL */}
      {qcTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Ön Kurulum & Kalite Kontrol Onayı', 'Pre-Assembly & QC Sign-off')}
                </h3>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {qcTarget.code} · {qcTarget.brandName}
                </div>
              </div>
              <button type="button" onClick={() => setQcTarget(null)} className="text-slate-500 dark:text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-sm">
              {[
                {
                  key: 'ledTest',
                  label: L('24V LED aydınlatma yanma & ısınma testi', '24V LED lighting burn-in & thermal test'),
                },
                {
                  key: 'acrylicJoints',
                  label: L('Pleksi birleşim & elmas polisaj kontrolü', 'Acrylic joint & diamond polish inspection'),
                },
                {
                  key: 'surfaceFinish',
                  label: L('Lake / Boya yüzey & RAL ton uyumu', 'Lacquer / Paint surface & RAL tone match'),
                },
                {
                  key: 'testerFit',
                  label: L('Kozmetik tester yuvası ölçü toleransı (±0.5mm)', 'Cosmetic tester slot tolerance (±0.5mm)'),
                },
                {
                  key: 'uvPrint',
                  label: L('UV baskı, marka logosu & grafik netliği', 'UV print, brand logo & graphic sharpness'),
                },
                {
                  key: 'packaging',
                  label: L('Sevkiyat köşe koruma & paketleme hazırlığı', 'Shipping corner protection & packing readiness'),
                },
              ].map((item) => {
                const checked = qcChecks[item.key as keyof typeof qcChecks] as boolean;
                return (
                  <label
                    key={item.key}
                    className="flex items-center gap-3 p-2.5 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setQcChecks({ ...qcChecks, [item.key]: e.target.checked })
                      }
                      className="w-4 h-4 accent-slate-900 dark:accent-emerald-400"
                    />
                    <span className="text-xs font-medium text-slate-800 dark:text-slate-200">{item.label}</span>
                  </label>
                );
              })}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                {L('KK Ölçüm / Revizyon Notu', 'QC Measurement / Revision Note')}
              </label>
              <textarea
                rows={2}
                value={qcChecks.defectNotes}
                onChange={(e) => setQcChecks({ ...qcChecks, defectNotes: e.target.value })}
                className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-xs"
                placeholder={L('Varsa revizyon veya onay notu...', 'Revision or approval notes if any...')}
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => handleSubmitStationQc('revizyon')}
                className="px-4 py-2.5 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-950/80 cursor-pointer"
              >
                {L('Revizyon İste', 'Request Revision')}
              </button>
              <button
                type="button"
                onClick={() => handleSubmitStationQc('gecti')}
                className="px-4 py-2.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 cursor-pointer"
              >
                {L('KK Onayla & Üretimi Tamamla', 'Approve QC & Complete Production')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE QR WORK ORDER TRAVELER CARD */}
      {qrModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between no-print">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {L('Atölye QR İş Emri Fişi', 'Workshop QR Traveler Card')}
              </h3>
              <button type="button" onClick={() => setQrModalOrder(null)} className="text-slate-500 dark:text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-white text-slate-900 border border-slate-300 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-slate-500">
                    {L('CROSS YAPI TASARIM · İŞ EMRİ', 'CROSS YAPI TASARIM · WORK ORDER')}
                  </div>
                  <div className="text-xl font-mono font-bold text-slate-900 mt-1">
                    {qrModalOrder.code}
                  </div>
                  <div className="text-sm font-semibold text-slate-800 mt-1">
                    {qrModalOrder.brandName}
                  </div>
                </div>
                <QRCodeSVG value={qrModalOrder.code} size={84} />
              </div>
              <div className="text-xs text-slate-700 space-y-1 pt-3 border-t border-slate-200">
                <div><span className="font-semibold">{L('Proje:', 'Project:')}</span> {qrModalOrder.projectTitle}</div>
                <div>
                  <span className="font-semibold">{L('Adet:', 'Qty:')}</span> {qrModalOrder.quantity} {L('adet', 'pcs')} ·{' '}
                  <span className="font-semibold">{L('Termin:', 'Deadline:')}</span> {formatDate(qrModalOrder.deadline)}
                </div>
                <div><span className="font-semibold">{L('Teknik Özellik:', 'Specs:')}</span> {qrModalOrder.specsSummary || '-'}</div>
              </div>
              <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600">
                {(() => {
                  const qrProgress = getWorkOrderStationProgress(qrModalOrder);
                  return visibleStations.map((s) => {
                    const stStatus = qrProgress[s.code];
                    const marker =
                      stStatus === 'tamamlandi'
                        ? '✓'
                        : stStatus === 'islemde' || stStatus === 'bekliyor'
                          ? '●'
                          : stStatus === 'sorun_var'
                            ? '!'
                            : '';
                    return (
                      <div key={s.code} className="flex items-center gap-1.5">
                        <span className="w-3.5 h-3.5 border border-slate-400 inline-block rounded-xs text-center leading-3">
                          {marker}
                        </span>
                        <span className={stStatus === 'pasif' ? 'text-slate-400' : 'text-slate-700'}>
                          {s.shortLabel}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>

            <div className="flex justify-end gap-2 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{L('Fişi Yazdır', 'Print Card')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
