import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  FileCode2,
  FileSpreadsheet,
  PackageCheck,
  Play,
  Printer,
  QrCode,
  Route,
  Search,
  Split,
  Tag,
  Truck,
  X,
} from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import { getLocalizedStations } from '../../i18n/erpLabels';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatDate, formatNumber } from '../../lib/format';
import { CommercialInvoiceModal } from '../CommercialInvoiceModal';
import { ExportPackingListModal } from '../ExportPackingListModal';
import { FleetVehiclesPanel, getVehicleAlerts } from '../FleetVehiclesPanel';
import { ProjectAttachmentsPanel } from '../ProjectAttachmentsPanel';
import { ShipmentOperationsModal } from '../ShipmentOperationsModal';
import { ShippingLabelModal } from '../ShippingLabelModal';
import { type RouteTransferDraft, ShippingRouteEngine } from '../ShippingRouteEngine';
import {
  deriveProjectStageFromWorkOrders,
  deriveWorkOrderAggregate,
  getWorkOrderShippingSummary,
  getWorkOrderStationProgress,
  isVehicleActiveOnRoad,
  normalizeProjectStage,
  type StationStepStatus,
  type WorkOrder,
} from '../../types/erp';

export type ShippingSubTab = 'planning' | 'routes' | 'orders' | 'fleet';

interface ShippingBoardViewProps {
  data: ErpDataState;
  initialSubTab?: ShippingSubTab;
  transferDraft?: RouteTransferDraft | null;
  onConsumeTransferDraft?: () => void;
  canEdit?: boolean;
  isAdmin?: boolean;
}

export function ShippingBoardView({
  data,
  initialSubTab = 'planning',
  transferDraft = null,
  onConsumeTransferDraft,
  canEdit = true,
  isAdmin = false,
}: ShippingBoardViewProps) {
  const { profile } = useAuth();
  const { lang, L } = usePreferences();
  const [subTab, setSubTab] = useState<ShippingSubTab>(initialSubTab);
  const [localTransferDraft, setLocalTransferDraft] = useState<RouteTransferDraft | null>(null);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState<'all' | 'active' | 'completed'>('all');

  const [packingListOrder, setPackingListOrder] = useState<WorkOrder | null>(null);
  const [labelOrder, setLabelOrder] = useState<WorkOrder | null>(null);
  const [invoiceOrder, setInvoiceOrder] = useState<WorkOrder | null>(null);
  const [shippingOpOrder, setShippingOpOrder] = useState<WorkOrder | null>(null);
  const [qrModalOrder, setQrModalOrder] = useState<WorkOrder | null>(null);
  const [docsModalOrder, setDocsModalOrder] = useState<WorkOrder | null>(null);
  const [confirmCompleteOrder, setConfirmCompleteOrder] = useState<WorkOrder | null>(null);
  const [completeBusy, setCompleteBusy] = useState(false);

  const assignedStation = profile?.stationCode || 'all';
  const canOperateShipping =
    canEdit && (assignedStation === 'all' || assignedStation === 'sevkiyat');

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (transferDraft) {
      setSubTab('routes');
    }
  }, [transferDraft]);

  const reconciledVehiclesRef = useRef(false);
  useEffect(() => {
    if (reconciledVehiclesRef.current || data.loading || !canOperateShipping) return;
    if (data.vehicles.length === 0) return;
    reconciledVehiclesRef.current = true;

    const orphanedSeferde = data.vehicles.filter(
      (v) =>
        v.status === 'seferde' &&
        !isVehicleActiveOnRoad(v, data.shipmentRoutes, data.dispatchLots),
    );
    if (orphanedSeferde.length === 0) return;

    const batch = writeBatch(db);
    for (const v of orphanedSeferde) {
      batch.update(doc(db, 'vehicles', v.id), {
        status: 'musait',
        updatedAt: serverTimestamp(),
      });
    }
    void batch.commit().catch(() => {
      // Non-critical auto-reconcile
    });
  }, [
    data.loading,
    data.vehicles,
    data.shipmentRoutes,
    data.dispatchLots,
    canOperateShipping,
  ]);

  const activeDraft = localTransferDraft || transferDraft;

  const shippingOrders = useMemo(() => {
    const summaryMap = new Map(
      data.workOrders.map((wo) => [wo.id, getWorkOrderShippingSummary(wo, data.dispatchLots)]),
    );
    const relevant = data.workOrders.filter((wo) => {
      const progress = getWorkOrderStationProgress(wo);
      const summary = summaryMap.get(wo.id);
      return (
        progress.sevkiyat !== 'pasif' ||
        wo.currentStation === 'tamamlandi' ||
        (summary?.lotCount || 0) > 0 ||
        Boolean(wo.packingList) ||
        Boolean(wo.shippingData)
      );
    });

    const rank = (wo: WorkOrder) => {
      const st = getWorkOrderStationProgress(wo).sevkiyat;
      const summary = summaryMap.get(wo.id);
      if (st === 'sorun_var') return 0;
      if (summary?.isShippingCompleted) return 4;
      if (st === 'islemde' || (summary?.loadedOrOnRoadQty || 0) > 0) return 1;
      if ((summary?.pendingPoolQty || 0) > 0) return 2;
      return 3;
    };

    return relevant.sort((a, b) => {
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return (a.deadline || '').localeCompare(b.deadline || '');
    });
  }, [data.workOrders, data.dispatchLots]);

  const filteredShippingOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return shippingOrders.filter((wo) => {
      const summary = getWorkOrderShippingSummary(wo, data.dispatchLots);
      const isDone = summary.isShippingCompleted;
      if (orderStatusFilter === 'active' && isDone) return false;
      if (orderStatusFilter === 'completed' && !isDone) return false;
      if (!q) return true;
      return (
        wo.code.toLowerCase().includes(q) ||
        wo.brandName.toLowerCase().includes(q) ||
        wo.projectTitle.toLowerCase().includes(q)
      );
    });
  }, [shippingOrders, data.dispatchLots, orderSearch, orderStatusFilter]);

  const kpis = useMemo(() => {
    const summaries = shippingOrders.map((wo) => ({
      wo,
      progress: getWorkOrderStationProgress(wo),
      summary: getWorkOrderShippingSummary(wo, data.dispatchLots),
    }));
    const activeOrderCount = summaries.filter((x) => !x.summary.isShippingCompleted).length;
    const inProgressCount = summaries.filter(
      (x) =>
        !x.summary.isShippingCompleted &&
        (x.summary.loadedOrOnRoadQty > 0 || x.progress.sevkiyat === 'islemde'),
    ).length;
    const completedOrderCount = summaries.filter((x) => x.summary.isShippingCompleted).length;

    const openLots = data.dispatchLots.filter((l) => l.status !== 'teslim_edildi');
    const pendingLots = data.dispatchLots.filter((l) => l.status === 'planlandi');
    const openLotStandQty = openLots.reduce((sum, l) => sum + Math.max(0, l.quantity || 0), 0);

    const onRoadRoutes = data.shipmentRoutes.filter((r) => r.status === 'yolda').length;
    const plannedRoutes = data.shipmentRoutes.filter((r) => r.status === 'planlandi').length;

    const availableVehicles = data.vehicles.filter((v) => v.status === 'musait').length;
    const onRoadVehicles = data.vehicles.filter((v) => v.status === 'seferde').length;
    const alertVehicles = data.vehicles.filter((v) => getVehicleAlerts(v, lang).level !== 'ok').length;

    return {
      activeOrderCount,
      inProgressCount,
      completedOrderCount,
      openLotsCount: openLots.length,
      pendingLotsCount: pendingLots.length,
      openLotStandQty,
      onRoadRoutes,
      plannedRoutes,
      availableVehicles,
      onRoadVehicles,
      alertVehicles,
    };
  }, [shippingOrders, data.dispatchLots, data.shipmentRoutes, data.vehicles, lang]);

  const syncProjectStageForWorkOrder = async (updatedWo: WorkOrder) => {
    const project = data.projects.find((p) => p.id === updatedWo.projectId);
    if (!project) return;
    const siblingWos = data.workOrders
      .map((item) => (item.id === updatedWo.id ? updatedWo : item))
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
  };

  const handleStartShippingOnOrder = async (wo: WorkOrder) => {
    if (!canOperateShipping) return;
    const nextProgress = {
      ...getWorkOrderStationProgress(wo),
      sevkiyat: 'islemde' as StationStepStatus,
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
      await syncProjectStageForWorkOrder({
        ...wo,
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrders/${wo.id}`);
    }
  };

  const handleCompleteShippingOnOrder = async (wo: WorkOrder) => {
    if (!canOperateShipping) return;
    const nextProgress = {
      ...getWorkOrderStationProgress(wo),
      sevkiyat: 'tamamlandi' as StationStepStatus,
    };
    if (
      nextProgress.kalite === 'bekliyor' ||
      nextProgress.kalite === 'islemde' ||
      nextProgress.kalite === 'sorun_var'
    ) {
      nextProgress.kalite = 'tamamlandi';
    }
    const agg = deriveWorkOrderAggregate(nextProgress);
    setCompleteBusy(true);
    try {
      await updateDoc(doc(db, 'workOrders', wo.id), {
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        updatedAt: serverTimestamp(),
      });
      await syncProjectStageForWorkOrder({
        ...wo,
        stationProgress: nextProgress,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
      });
      setConfirmCompleteOrder(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `workOrders/${wo.id}`);
    } finally {
      setCompleteBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Operational KPI Strip (Non-Financial) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 no-print">
        <button
          type="button"
          onClick={() => setSubTab('planning')}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('1. Adreslenen / Araç Bekleyen', '1. Addressed / Awaiting Vehicle')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {kpis.pendingLotsCount} {L('Parti', 'Lots')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {formatNumber(kpis.openLotStandQty)} {L('stant yükleme havuzunda', 'displays in loading pool')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('routes')}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('2. Aktif Seferler & Rotalar', '2. Active Trips & Routes')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {kpis.onRoadRoutes + kpis.plannedRoutes}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis.onRoadRoutes} {L('yolda', 'in transit')} · {kpis.plannedRoutes} {L('planlandı', 'planned')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('orders')}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('3. Sevkiyat İş Emirleri', '3. Shipping Work Orders')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {kpis.activeOrderCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis.inProgressCount} {L('sahada', 'on field')} · {kpis.completedOrderCount} {L('tamamlandı', 'completed')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('fleet')}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('4. Filo Müsaitlik Durumu', '4. Fleet Availability')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {kpis.availableVehicles}/{data.vehicles.length} {L('Müsait', 'Available')}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {kpis.onRoadVehicles} {L('seferde', 'on trip')} ·{' '}
            <span className={kpis.alertVehicles > 0 ? 'text-amber-700 dark:text-amber-400 font-medium' : ''}>
              {kpis.alertVehicles} {L('bakım/muayene uyarısı', 'service/inspection alerts')}
            </span>
          </div>
        </button>
      </div>

      {/* Sub-tab Controls (Linear 4-Step Operational Flow) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('planning')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'planning'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Split className="w-3.5 h-3.5" />
            <span>{L(`1. Adres & Araç Yükleme (${kpis.pendingLotsCount})`, `1. Address & Loading (${kpis.pendingLotsCount})`)}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('routes')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'routes'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Route className="w-3.5 h-3.5" />
            <span>{L(`2. Rota, Takip & Teslimat (${data.shipmentRoutes.length})`, `2. Routes, Tracking & POD (${data.shipmentRoutes.length})`)}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('orders')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'orders'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <PackageCheck className="w-3.5 h-3.5" />
            <span>{L(`3. Evraklar & Arşiv (${shippingOrders.length})`, `3. Documents & Archive (${shippingOrders.length})`)}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('fleet')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'fleet'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <Truck className="w-3.5 h-3.5" />
            <span>{L(`4. Filo & Araç Kartları (${data.vehicles.length})`, `4. Fleet & Vehicles (${data.vehicles.length})`)}</span>
          </button>
        </div>

        {subTab === 'orders' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder={L('İş emri, marka veya proje ara...', 'Search work order, brand or project...')}
                className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 w-60"
              />
            </div>
            <select
              value={orderStatusFilter}
              onChange={(e) =>
                setOrderStatusFilter(e.target.value as 'all' | 'active' | 'completed')
              }
              className="px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
            >
              <option value="all">{L('Tüm Sevkiyat İşleri', 'All Shipping Orders')}</option>
              <option value="active">{L('Sevkiyat Bekleyen / Devam Eden', 'Pending / Active Shipments')}</option>
              <option value="completed">{L('Tamamlanan Sevkiyatlar', 'Completed Shipments')}</option>
            </select>
          </div>
        )}
      </div>

      {/* SUB-TAB 1 & 2: UNIFIED PLANNING + LOADING + ROUTE ENGINE (kept mounted to preserve staged route draft) */}
      <div className={subTab === 'planning' || subTab === 'routes' ? 'no-print' : 'hidden'}>
        <ShippingRouteEngine
          data={data}
          canEdit={canOperateShipping}
          controlledStage={subTab === 'routes' ? 'engine' : 'planning'}
          onStageChange={(st) => setSubTab(st === 'engine' ? 'routes' : 'planning')}
          hideStageSwitcher
          transferDraft={activeDraft}
          onConsumeTransferDraft={() => {
            setLocalTransferDraft(null);
            onConsumeTransferDraft?.();
          }}
          onOpenFleet={() => setSubTab('fleet')}
        />
      </div>

      {/* SUB-TAB 2: SHIPPING WORK ORDERS, PACKING LISTS, LABELS & PROFORMA */}
      {subTab === 'orders' && (
        <div className="space-y-4 no-print">
          {filteredShippingOrders.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center text-xs text-slate-500 dark:text-slate-400">
              {L(
                'Eşleşen sevkiyat iş emri bulunmuyor. Üretimde Kalite Kontrol adımını geçen veya sevkiyatı açılmış iş emirleri burada listelenir.',
                'No matching shipping work orders found. Work orders that passed Quality Control or have active shipping appear here.',
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {filteredShippingOrders.map((wo) => {
                const progress = getWorkOrderStationProgress(wo);
                const sevkiyatStatus = progress.sevkiyat;
                const summary = getWorkOrderShippingSummary(wo, data.dispatchLots);
                const relatedProject = data.projects.find((p) => p.id === wo.projectId);
                const linkedLots = data.dispatchLots.filter((l) => l.workOrderId === wo.id);
                const deliveredLotUnits = summary.deliveredQty;
                const activePlates = summary.activePlates;

                const statusLabel = summary.isShippingCompleted
                  ? L('Sevkiyat Tamamlandı', 'Shipment Completed')
                  : sevkiyatStatus === 'sorun_var'
                    ? L('Sevkiyat Sorunu', 'Shipping Issue')
                    : summary.loadedOrOnRoadQty > 0 || sevkiyatStatus === 'islemde'
                      ? L('Sahada / Seferde', 'In Field / In Transit')
                      : summary.pendingPoolQty > 0
                        ? L('Araç Bekliyor (Havuzda)', 'Awaiting Vehicle (In Pool)')
                        : L('Adres & Rota Bekliyor', 'Awaiting Address & Route');

                const statusColor = summary.isShippingCompleted
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : sevkiyatStatus === 'sorun_var'
                    ? 'text-red-600 dark:text-red-400'
                    : summary.loadedOrOnRoadQty > 0 || sevkiyatStatus === 'islemde'
                      ? 'text-sky-700 dark:text-sky-400'
                      : 'text-amber-700 dark:text-amber-400';

                return (
                  <div
                    key={wo.id}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{wo.code}</span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className={`font-semibold ${statusColor}`}>{statusLabel}</span>
                          {linkedLots.length > 0 && (
                            <>
                              <span className="text-slate-300 dark:text-slate-600">·</span>
                              <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                                {deliveredLotUnits}/{wo.quantity} {L('ad teslim', 'pcs delivered')}
                                {activePlates.length > 0 ? ` · ${activePlates.join(', ')}` : ''}
                              </span>
                            </>
                          )}
                        </div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          {wo.brandName} · {wo.projectTitle}
                        </h3>
                        <div className="text-xs text-slate-600 dark:text-slate-400 tabular-nums flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          <span>
                            {L('Miktar', 'Qty')}: <strong className="text-slate-900 dark:text-slate-100">{wo.quantity} {L('adet', 'pcs')}</strong>
                          </span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span>
                            {L('Termin', 'Due Date')}: <strong className="text-slate-900 dark:text-slate-100">{formatDate(wo.deadline)}</strong>
                          </span>
                          {relatedProject?.storeChain && (
                            <>
                              <span className="text-slate-300 dark:text-slate-600">·</span>
                              <span>{relatedProject.storeChain}</span>
                            </>
                          )}
                        </div>
                        {wo.specsSummary && (
                          <div className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{wo.specsSummary}</div>
                        )}
                        {wo.wastageNotes && sevkiyatStatus === 'sorun_var' && (
                          <div className="p-2.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300 flex items-start gap-1.5 mt-1">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{wo.wastageNotes}</span>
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
                          <QRCodeSVG value={wo.code} size={48} bgColor="#ffffff" fgColor="#0f172a" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDocsModalOrder(wo)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded cursor-pointer whitespace-nowrap"
                        >
                          <FileCode2 className="w-3 h-3" />
                          <span>{L('Çizimler', 'Drawings')}</span>
                        </button>
                      </div>
                    </div>

                    {/* Shipping Documents & Operations Toolbar */}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShippingOpOrder(wo)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Truck className="w-3.5 h-3.5" />
                        <span>{L('Sevkiyat Kokpiti & e-POD', 'Shipping Cockpit & e-POD')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPackingListOrder(wo)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg cursor-pointer whitespace-nowrap border ${
                          wo.packingList
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                            : 'bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>{wo.packingList ? L('Çeki Listesi (Hazır)', 'Packing List (Ready)') : L('İhracat Çeki Listesi', 'Export Packing List')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setLabelOrder(wo)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <Tag className="w-3.5 h-3.5" />
                        <span>{L('Koli Etiketi', 'Box Label')}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setInvoiceOrder(wo)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                        <span>{L('Proforma Fatura', 'Proforma Invoice')}</span>
                      </button>
                    </div>

                    {/* Quick Station Status Transitions (automatic via Route, with manual fallback) */}
                    {canOperateShipping && !summary.isShippingCompleted && (
                        <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {linkedLots.length === 0
                              ? L('Adres & rota planlaması henüz açılmadı', 'Address & route planning not opened yet')
                              : L('Tüm duraklar teslim edildiğinde otomatik kapanır', 'Auto-closes when all stops are delivered')}
                          </div>
                          <div className="flex items-center gap-2">
                            {linkedLots.length === 0 && (
                              <button
                                type="button"
                                onClick={() => setSubTab('planning')}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                              >
                                <Split className="w-3.5 h-3.5" />
                                <span>{L('Adres Planla', 'Plan Address')}</span>
                              </button>
                            )}
                            {sevkiyatStatus !== 'islemde' && (
                              <button
                                type="button"
                                onClick={() => void handleStartShippingOnOrder(wo)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                              >
                                <Play className="w-3.5 h-3.5" />
                                <span>{L('Yüklemeye Başla', 'Start Loading')}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setConfirmCompleteOrder(wo)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{L('Manuel Tamamla', 'Complete Manually')}</span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: FLEET VEHICLE CARDS & MAINTENANCE TRACKING */}
      {subTab === 'fleet' && (
        <div className="no-print">
          <FleetVehiclesPanel
            vehicles={data.vehicles}
            canEdit={canOperateShipping}
            isAdmin={isAdmin}
          />
        </div>
      )}

      {/* CONFIRM SHIPPING COMPLETE MODAL */}
      {confirmCompleteOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Sevkiyat Tamamlama Onayı', 'Confirm Shipping Completion')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {L(
                    'İş emrinin sevkiyat aşaması tamamlandı olarak işaretlenecektir.',
                    'The shipping stage of this work order will be marked as completed.',
                  )}
                </p>
              </div>
              <button
                type="button"
                disabled={completeBusy}
                onClick={() => setConfirmCompleteOrder(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-xs space-y-1">
              <div className="font-mono font-bold text-slate-900 dark:text-slate-100">{confirmCompleteOrder.code}</div>
              <div className="font-medium text-slate-800 dark:text-slate-200">
                {confirmCompleteOrder.brandName} · {confirmCompleteOrder.projectTitle}
              </div>
              <div className="text-slate-500 dark:text-slate-400 tabular-nums">
                {confirmCompleteOrder.quantity} {L('adet', 'pcs')} · {L('Termin', 'Due')}:{' '}
                {formatDate(confirmCompleteOrder.deadline)}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={completeBusy}
                onClick={() => setConfirmCompleteOrder(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={completeBusy}
                onClick={() => void handleCompleteShippingOnOrder(confirmCompleteOrder)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>{completeBusy ? L('Kaydediliyor...', 'Saving...') : L('Evet, Sevkiyatı Tamamla', 'Yes, Complete Shipping')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TECHNICAL DRAWINGS MODAL */}
      {docsModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 no-print">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L(`Teknik Çizimler & Proje Dosyaları (${docsModalOrder.code})`, `Technical Drawings & Project Files (${docsModalOrder.code})`)}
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
              uploadableCategories={[]}
              allowDelete={false}
              compact
            />
          </div>
        </div>
      )}

      {/* QR WORK ORDER TRAVELER CARD MODAL (Printable card remains crisp white paper) */}
      {qrModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between no-print">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {L('Atölye QR İş Emri Fişi', 'Workshop QR Traveler Card')}
              </h3>
              <button
                type="button"
                onClick={() => setQrModalOrder(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-white text-slate-900 border border-slate-300 rounded-lg p-5 space-y-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-slate-500">
                    {L('CROSS YAPI TASARIM · İŞ EMRİ', 'CROSS YAPI DESIGN · WORK ORDER')}
                  </div>
                  <div className="text-xl font-mono font-bold text-slate-900 mt-1">
                    {qrModalOrder.code}
                  </div>
                  <div className="text-sm font-semibold text-slate-800 mt-1">
                    {qrModalOrder.brandName}
                  </div>
                </div>
                <QRCodeSVG value={qrModalOrder.code} size={84} bgColor="#ffffff" fgColor="#0f172a" />
              </div>
              <div className="text-xs text-slate-700 space-y-1 pt-3 border-t border-slate-200">
                <div>
                  <span className="font-semibold">{L('Proje', 'Project')}:</span> {qrModalOrder.projectTitle}
                </div>
                <div>
                  <span className="font-semibold">{L('Adet', 'Qty')}:</span> {qrModalOrder.quantity} {L('adet', 'pcs')} ·{' '}
                  <span className="font-semibold">{L('Termin', 'Due')}:</span>{' '}
                  {formatDate(qrModalOrder.deadline)}
                </div>
                <div>
                  <span className="font-semibold">{L('Teknik Özellik', 'Specs')}:</span>{' '}
                  {qrModalOrder.specsSummary || '-'}
                </div>
              </div>
              <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-1.5 text-[11px] text-slate-600">
                {(() => {
                  const qrProgress = getWorkOrderStationProgress(qrModalOrder);
                  return getLocalizedStations(lang).map((s) => {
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

      {/* EXPORT PACKING LIST MODAL */}
      {packingListOrder &&
        (() => {
          const liveOrder =
            data.workOrders.find((w) => w.id === packingListOrder.id) || packingListOrder;
          const relatedProject = data.projects.find((p) => p.id === liveOrder.projectId);
          const relatedBrand = data.brands.find(
            (b) => b.id === liveOrder.brandId || b.name === liveOrder.brandName,
          );
          return (
            <ExportPackingListModal
              key={liveOrder.id}
              workOrder={liveOrder}
              project={relatedProject}
              brandCity={relatedBrand?.city}
              companySettings={data.companySettings}
              canSave={canOperateShipping}
              onClose={() => setPackingListOrder(null)}
            />
          );
        })()}

      {/* BARCODE / SHIPPING MARK LABEL MODAL */}
      {labelOrder &&
        (() => {
          const liveOrder = data.workOrders.find((w) => w.id === labelOrder.id) || labelOrder;
          const relatedProject = data.projects.find((p) => p.id === liveOrder.projectId);
          const relatedBrand = data.brands.find(
            (b) => b.id === liveOrder.brandId || b.name === liveOrder.brandName,
          );
          return (
            <ShippingLabelModal
              key={liveOrder.id}
              workOrder={liveOrder}
              project={relatedProject}
              brandCity={relatedBrand?.city}
              companySettings={data.companySettings}
              onClose={() => setLabelOrder(null)}
            />
          );
        })()}

      {/* PROFORMA / COMMERCIAL INVOICE & A.TR MODAL */}
      {invoiceOrder &&
        (() => {
          const liveOrder = data.workOrders.find((w) => w.id === invoiceOrder.id) || invoiceOrder;
          const relatedProject = data.projects.find((p) => p.id === liveOrder.projectId);
          const relatedBrand = data.brands.find(
            (b) => b.id === liveOrder.brandId || b.name === liveOrder.brandName,
          );
          return (
            <CommercialInvoiceModal
              key={liveOrder.id}
              workOrder={liveOrder}
              project={relatedProject}
              brandCity={relatedBrand?.city}
              companySettings={data.companySettings}
              canSave={canOperateShipping}
              onClose={() => setInvoiceOrder(null)}
            />
          );
        })()}

      {/* SHIPMENT OPERATIONS COCKPIT MODAL */}
      {shippingOpOrder &&
        (() => {
          const liveOrder =
            data.workOrders.find((w) => w.id === shippingOpOrder.id) || shippingOpOrder;
          const relatedProject = data.projects.find((p) => p.id === liveOrder.projectId);
          const relatedBrand = data.brands.find(
            (b) => b.id === liveOrder.brandId || b.name === liveOrder.brandName,
          );
          return (
            <ShipmentOperationsModal
              key={liveOrder.id}
              workOrder={liveOrder}
              project={relatedProject}
              brandCity={relatedBrand?.city}
              companySettings={data.companySettings}
              vehicles={data.vehicles}
              canSave={canOperateShipping}
              onTransferToRoute={(wo, allocations) => {
                setShippingOpOrder(null);
                setLocalTransferDraft({ workOrder: wo, allocations });
                setSubTab('routes');
              }}
              onClose={() => setShippingOpOrder(null)}
            />
          );
        })()}
    </div>
  );
}
