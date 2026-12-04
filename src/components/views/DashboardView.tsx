import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Database,
  Factory,
  Layers,
  RotateCcw,
  Route,
  ShieldAlert,
  Truck,
  Users,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { type AppLang, usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import {
  getLocalizedProductionStations,
  getLocalizedProjectStages,
  getLocalizedVehicleStatus,
  summarizeActiveStationsLocalized,
} from '../../i18n/erpLabels';
import { formatDate, formatNumber } from '../../lib/format';
import {
  resetAndSeedProjectsAndWorkOrders,
  resetAndSeedWorkOrders,
  seedFactoryData,
} from '../../lib/seedData';
import {
  getWorkOrderStationProgress,
  type NavTab,
  normalizeProjectStage,
  type ShipmentRouteVehicleType,
} from '../../types/erp';
import { getVehicleAlerts } from '../FleetVehiclesPanel';
import type { ShippingSubTab } from './ShippingBoardView';

export type { NavTab };

interface DashboardViewProps {
  data: ErpDataState;
  onNavigate: (tab: NavTab, stationCode?: string, subTab?: ShippingSubTab) => void;
}

const FLEET_CLASS_META: {
  type: ShipmentRouteVehicleType;
  tr: string;
  en: string;
}[] = [
  { type: 'binek', tr: 'Binek', en: 'Car' },
  { type: 'panelvan', tr: 'Panelvan', en: 'Van' },
  { type: 'kamyonet_3_5t', tr: 'Kamyonet', en: 'Box 3.5t' },
  { type: 'kamyon_10_teker', tr: 'Kamyon', en: 'Truck' },
];

function getGreeting(lang: AppLang): string {
  const hour = new Date().getHours();
  if (lang === 'en') {
    if (hour >= 5 && hour < 12) return 'Good Morning';
    if (hour >= 12 && hour < 18) return 'Good Afternoon';
    return 'Good Evening';
  }
  if (hour >= 5 && hour < 12) return 'Günaydın';
  if (hour >= 12 && hour < 18) return 'İyi Günler';
  return 'İyi Akşamlar';
}

function getTodayFormatted(locale: 'tr-TR' | 'en-US'): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

function isDeadlineOverdueOrToday(dateStr?: string): 'overdue' | 'today' | 'upcoming' {
  if (!dateStr) return 'upcoming';
  const today = new Date().toISOString().slice(0, 10);
  if (dateStr < today) return 'overdue';
  if (dateStr === today) return 'today';
  return 'upcoming';
}

export function DashboardView({ data, onNavigate }: DashboardViewProps) {
  const { user, profile, isAdmin, canView } = useAuth();
  const { lang, locale, L } = usePreferences();
  const [seeding, setSeeding] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [confirmResetWo, setConfirmResetWo] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  const canOpenFleetOrShipping = canView('shipping');
  const shippingTargetTab: NavTab = 'shipping';
  const localizedStations = useMemo(() => getLocalizedProductionStations(lang), [lang]);
  const localizedStages = useMemo(() => getLocalizedProjectStages(lang), [lang]);

  const activeProjects = useMemo(
    () => data.projects.filter((p) => normalizeProjectStage(p.stage) !== 'tamamlandi'),
    [data.projects],
  );
  const totalActiveStands = useMemo(
    () => activeProjects.reduce((sum, p) => sum + Math.max(0, p.quantity || 0), 0),
    [activeProjects],
  );

  const activeWorkOrders = useMemo(
    () => data.workOrders.filter((w) => w.currentStation !== 'tamamlandi'),
    [data.workOrders],
  );
  const completedWorkOrdersCount = useMemo(
    () => data.workOrders.filter((w) => w.currentStation === 'tamamlandi').length,
    [data.workOrders],
  );
  const totalShopFloorStands = useMemo(
    () => activeWorkOrders.reduce((sum, w) => sum + Math.max(0, w.quantity || 0), 0),
    [activeWorkOrders],
  );
  const issueWorkOrdersCount = useMemo(
    () =>
      activeWorkOrders.filter(
        (w) =>
          Object.values(getWorkOrderStationProgress(w)).includes('sorun_var') ||
          w.stationStatus === 'sorun_var',
      ).length,
    [activeWorkOrders],
  );
  const urgentWorkOrdersCount = useMemo(
    () => activeWorkOrders.filter((w) => w.priority === 'acil').length,
    [activeWorkOrders],
  );

  const criticalMaterials = useMemo(
    () => data.materials.filter((m) => m.stockQty - m.reservedQty <= m.criticalLevel),
    [data.materials],
  );
  const isgAlerts = useMemo(
    () => data.employees.filter((e) => e.isgStatus !== 'gecerli'),
    [data.employees],
  );
  const openServiceTickets = useMemo(
    () => data.serviceTickets.filter((t) => t.status !== 'cozuldu'),
    [data.serviceTickets],
  );

  const fleetMetrics = useMemo(() => {
    const vehicles = data.vehicles;
    const musait = vehicles.filter((v) => v.status === 'musait');
    const seferde = vehicles.filter((v) => v.status === 'seferde');
    const bakimAriza = vehicles.filter(
      (v) => v.status === 'bakimda' || v.status === 'arizali',
    );
    const withAlerts = vehicles.filter((v) => getVehicleAlerts(v).level !== 'ok');

    const byType = FLEET_CLASS_META.map((cls) => {
      const list = vehicles.filter((v) => v.vehicleType === cls.type);
      return {
        type: cls.type,
        label: lang === 'en' ? cls.en : cls.tr,
        total: list.length,
        available: list.filter((v) => v.status === 'musait').length,
        onRoad: list.filter((v) => v.status === 'seferde').length,
        down: list.filter((v) => v.status === 'bakimda' || v.status === 'arizali').length,
      };
    });

    const sortedWatchlist = vehicles
      .map((v) => ({ vehicle: v, alert: getVehicleAlerts(v) }))
      .sort((a, b) => {
        const rank = (item: { vehicle: (typeof vehicles)[number]; alert: ReturnType<typeof getVehicleAlerts> }) => {
          if (item.vehicle.status === 'arizali' || item.alert.level === 'critical') return 0;
          if (item.vehicle.status === 'bakimda' || item.alert.level === 'warning') return 1;
          if (item.vehicle.status === 'seferde') return 2;
          return 3;
        };
        const diff = rank(a) - rank(b);
        return diff !== 0 ? diff : a.vehicle.code.localeCompare(b.vehicle.code);
      });

    return {
      total: vehicles.length,
      musaitCount: musait.length,
      seferdeCount: seferde.length,
      bakimArizaCount: bakimAriza.length,
      alertCount: withAlerts.length,
      byType,
      watchlist: sortedWatchlist,
    };
  }, [data.vehicles, lang]);

  const dispatchPulse = useMemo(() => {
    const pendingLots = data.dispatchLots.filter((l) => l.status === 'planlandi');
    const loadedLots = data.dispatchLots.filter((l) => l.status === 'araca_yuklendi');
    const pendingStandQty = pendingLots.reduce((s, l) => s + (l.quantity || 0), 0);
    const activeRoutes = data.shipmentRoutes.filter((r) => r.status !== 'tamamlandi');
    const onRoadRoutes = data.shipmentRoutes.filter((r) => r.status === 'yolda');
    return {
      pendingLotsCount: pendingLots.length,
      loadedLotsCount: loadedLots.length,
      pendingStandQty,
      activeRoutes,
      onRoadCount: onRoadRoutes.length,
    };
  }, [data.dispatchLots, data.shipmentRoutes]);

  const pipelineMetrics = useMemo(() => {
    const stageCounts = localizedStages.map((st) => ({
      ...st,
      count: data.projects.filter((p) => normalizeProjectStage(p.stage) === st.id).length,
    }));
    const designCount = stageCounts.find((s) => s.id === 'teklif')?.count || 0;
    const planningCount = stageCounts.find((s) => s.id === 'planlama')?.count || 0;
    const prodCount =
      (stageCounts.find((s) => s.id === 'uretim')?.count || 0) +
      (stageCounts.find((s) => s.id === 'montaj')?.count || 0);

    const samplePendingCount = activeProjects.filter(
      (p) => p.sampleStatus === 'onay_bekliyor' || p.sampleStatus === 'revizyon',
    ).length;

    const totalQc = data.qcReports.length;
    const passedQc = data.qcReports.filter((q) => q.result === 'gecti').length;
    const revisionQc = data.qcReports.filter((q) => q.result !== 'gecti').length;
    const qcPassRate = totalQc > 0 ? Math.round((passedQc / totalQc) * 100) : 100;

    const activeStaff = data.employees.filter((e) => e.status === 'aktif').length;
    const onLeaveStaff = data.employees.filter((e) => e.status === 'izinli').length;

    return {
      stageCounts,
      designCount,
      planningCount,
      prodCount,
      samplePendingCount,
      totalQc,
      passedQc,
      revisionQc,
      qcPassRate,
      activeStaff,
      onLeaveStaff,
    };
  }, [localizedStages, data.projects, activeProjects, data.qcReports, data.employees]);

  const stationStats = useMemo(() => {
    const rows = localizedStations.map((st) => {
      const stationStatuses = activeWorkOrders.map(
        (w) => getWorkOrderStationProgress(w)[st.code],
      );
      const count = stationStatuses.filter(
        (s) => s === 'bekliyor' || s === 'islemde' || s === 'sorun_var',
      ).length;
      const inProgress = stationStatuses.filter((s) => s === 'islemde').length;
      const issues = stationStatuses.filter((s) => s === 'sorun_var').length;
      const pct = activeWorkOrders.length
        ? Math.round((count / activeWorkOrders.length) * 100)
        : 0;
      return { station: st, count, inProgress, issues, pct };
    });

    const busiest = rows
      .slice()
      .sort((a, b) => b.count - a.count || b.issues - a.issues)[0];

    return { rows, busiest };
  }, [localizedStations, activeWorkOrders]);

  const handleSeed = async () => {
    if (!user) return;
    setSeeding(true);
    setSeedError(null);
    try {
      await seedFactoryData(user.uid);
    } catch (err) {
      setSeedError(
        err instanceof Error
          ? err.message
          : L('Veriler yüklenirken bir hata oluştu. Lütfen tekrar deneyin.', 'Error loading sample data. Please try again.'),
      );
    } finally {
      setSeeding(false);
    }
  };

  const handleResetWorkOrders = async () => {
    if (!user) return;
    setSeeding(true);
    setSeedError(null);
    try {
      await resetAndSeedWorkOrders(user.uid);
      setConfirmResetWo(false);
    } catch (err) {
      setSeedError(
        err instanceof Error
          ? err.message
          : L('İş emirleri sıfırlanırken bir hata oluştu.', 'Error resetting work orders.'),
      );
    } finally {
      setSeeding(false);
    }
  };

  const handleResetProjectsAndWorkOrders = async () => {
    if (!user) return;
    setSeeding(true);
    setSeedError(null);
    try {
      await resetAndSeedProjectsAndWorkOrders(user.uid);
      setConfirmResetAll(false);
      setConfirmResetWo(false);
    } catch (err) {
      setSeedError(
        err instanceof Error
          ? err.message
          : L('Örnek projeler ve iş emirleri sıfırlanırken hata oluştu.', 'Error resetting projects and work orders.'),
      );
    } finally {
      setSeeding(false);
    }
  };

  const isEmpty =
    data.brands.length === 0 &&
    data.projects.length === 0 &&
    data.workOrders.length === 0 &&
    data.materials.length === 0 &&
    data.employees.length === 0;

  const hasExcessSampleWorkOrders = !isEmpty && data.workOrders.length > 25;
  const hasExcessSampleProjects = !isEmpty && data.projects.length > 20;

  if (data.loading) {
    return (
      <div className="space-y-6">
        <div className="h-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-7 h-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
          <div className="xl:col-span-5 h-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  const firstName = (profile?.displayName || user?.displayName || '').trim().split(/\s+/)[0];
  const greetingLine = firstName ? `${getGreeting(lang)}, ${firstName}` : getGreeting(lang);

  return (
    <div className="space-y-6">
      {(isEmpty || hasExcessSampleWorkOrders || hasExcessSampleProjects) && isAdmin && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {isEmpty
                  ? L('Cross Yapı Bulut Çalışma Alanı Temiz & Hazır', 'Cross Yapı Cloud Workspace Ready')
                  : L('Örnek Projeleri & İş Emirlerini Sıfırla', 'Reset Sample Projects & Work Orders')}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
                {isEmpty
                  ? L(
                      'Sistem şu anda tamamen boş. Sıfırdan ilk markanızı ve teklifinizi oluşturabilir veya test için örnek fabrika verilerini yükleyebilirsiniz.',
                      'The workspace is currently empty. Create your first brand and quote from scratch, or load sample factory data for testing.',
                    )
                  : L(
                      `Şu anda sistemde ${data.projects.length} proje ve ${data.workOrders.length} iş emri bulunuyor. Temiz başlangıç için tüm verileri silebilir veya 20/25 örnek sete dönebilirsiniz.`,
                      `Currently there are ${data.projects.length} projects and ${data.workOrders.length} work orders. You can reset to the 20/25 sample set.`,
                    )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {hasExcessSampleWorkOrders || hasExcessSampleProjects ? (
                <>
                  {confirmResetWo ? (
                    <>
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={() => void handleResetWorkOrders()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {seeding
                            ? L('Sıfırlanıyor...', 'Resetting...')
                            : L(
                                `Onayla (${data.workOrders.length} İş Sil · 25 Yükle)`,
                                `Confirm (Delete ${data.workOrders.length} · Load 25)`,
                              )}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={() => setConfirmResetWo(false)}
                        className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        {L('Vazgeç', 'Cancel')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={seeding}
                      onClick={() => {
                        setConfirmResetAll(false);
                        setConfirmResetWo(true);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-medium rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{L('İş Emirlerini Sıfırla (25)', 'Reset Work Orders (25)')}</span>
                    </button>
                  )}

                  {confirmResetAll ? (
                    <>
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={() => void handleResetProjectsAndWorkOrders()}
                        className="inline-flex items-center gap-2 px-4 py-2.5 bg-red-600 text-white text-xs font-semibold rounded-lg hover:bg-red-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {seeding
                            ? L('Sıfırlanıyor...', 'Resetting...')
                            : L(
                                `Onayla (${data.projects.length}P / ${data.workOrders.length}İ Sil)`,
                                `Confirm (Delete ${data.projects.length}P / ${data.workOrders.length}WO)`,
                              )}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={() => setConfirmResetAll(false)}
                        className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        {L('Vazgeç', 'Cancel')}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      disabled={seeding}
                      onClick={() => {
                        setConfirmResetWo(false);
                        setConfirmResetAll(true);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 text-xs font-medium rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/60 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>
                        {L(
                          'Proje & İş Emirlerini Sıfırla (20/25)',
                          'Reset Projects & Work Orders (20/25)',
                        )}
                      </span>
                    </button>
                  )}
                </>
              ) : (
                <>
                  {canView('crm') && (
                    <button
                      type="button"
                      onClick={() => onNavigate('crm')}
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 text-xs font-semibold rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Layers className="w-4 h-4" />
                      <span>{L('İlk Teklifi / Projeyi Oluştur', 'Create First Quote / Project')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={seeding}
                    onClick={() => void handleSeed()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs font-medium rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Database className="w-4 h-4" />
                    <span>
                      {seeding
                        ? L('Veriler Yükleniyor...', 'Loading Data...')
                        : L('Örnek Fabrika Verilerini Yükle', 'Load Sample Factory Data')}
                    </span>
                  </button>
                </>
              )}
            </div>
          </div>
          {seedError && (
            <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/70 rounded-lg text-xs text-red-700 dark:text-red-300">
              {seedError}
            </div>
          )}
        </div>
      )}

      {/* Executive Morning Briefing Strip */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {getTodayFormatted(locale)}
            </span>
            <span className="text-slate-300 dark:text-slate-600">·</span>
            <span>{L('Sabah Operasyon & Fabrika Özeti', 'Operations & Factory Briefing')}</span>
          </div>
          <h1 className="text-lg font-display font-bold text-slate-900 dark:text-white mt-1 tracking-tight">
            {greetingLine}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 mt-1 tabular-nums leading-relaxed">
            {lang === 'en' ? (
              <>
                <strong className="font-semibold text-slate-900 dark:text-white">
                  {activeWorkOrders.length} active work orders
                </strong>{' '}
                ({formatNumber(totalShopFloorStands, locale)} stands) in workshop
                {pipelineMetrics.planningCount > 0 && (
                  <>
                    {' '}·{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      {pipelineMetrics.planningCount} projects
                    </strong>{' '}
                    in planning approval
                  </>
                )}
                {fleetMetrics.total > 0 && (
                  <>
                    {' '}·{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      {fleetMetrics.musaitCount}/{fleetMetrics.total} vehicles
                    </strong>{' '}
                    ready for dispatch
                  </>
                )}
                {dispatchPulse.onRoadCount > 0 && (
                  <>
                    {' '}·{' '}
                    <strong className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {dispatchPulse.onRoadCount} vehicles
                    </strong>{' '}
                    on active delivery routes
                  </>
                )}
                .
              </>
            ) : (
              <>
                Atölyede{' '}
                <strong className="font-semibold text-slate-900 dark:text-white">
                  {activeWorkOrders.length} aktif iş emri
                </strong>{' '}
                ({formatNumber(totalShopFloorStands, locale)} stant) ilerliyor
                {pipelineMetrics.planningCount > 0 && (
                  <>
                    {' '}·{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      {pipelineMetrics.planningCount} proje
                    </strong>{' '}
                    üretim planlama onayında
                  </>
                )}
                {fleetMetrics.total > 0 && (
                  <>
                    {' '}· Filoda{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white">
                      {fleetMetrics.musaitCount}/{fleetMetrics.total} araç
                    </strong>{' '}
                    göreve hazır
                  </>
                )}
                {dispatchPulse.onRoadCount > 0 && (
                  <>
                    {' '}·{' '}
                    <strong className="font-semibold text-emerald-700 dark:text-emerald-400">
                      {dispatchPulse.onRoadCount} araç
                    </strong>{' '}
                    aktif teslimat rotasında
                  </>
                )}
                .
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {canView('crm') && (
            <button
              type="button"
              onClick={() => onNavigate('crm')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Layers className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              <span>{L('Tasarım & Teklif', 'Design & Quote')}</span>
            </button>
          )}
          {canOpenFleetOrShipping && (
            <button
              type="button"
              onClick={() => onNavigate(shippingTargetTab, undefined, 'fleet')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Truck className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              <span>{L('Filo Araç Kartları', 'Fleet Vehicles')}</span>
            </button>
          )}
          {canOpenFleetOrShipping && (
            <button
              type="button"
              onClick={() => onNavigate(shippingTargetTab, undefined, 'routes')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white dark:text-slate-950 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
            >
              <Route className="w-3.5 h-3.5" />
              <span>{L('Sevkiyat & Filo', 'Shipping & Fleet')}</span>
            </button>
          )}
        </div>
      </section>

      {/* 4-Column Executive KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => {
            if (canView('crm')) onNavigate('crm');
          }}
          className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left transition-colors ${
            canView('crm') ? 'hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer' : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{L('Aktif Proje & Stant Hattı', 'Active Projects & Pipeline')}</span>
            <Layers className="w-4 h-4 text-slate-400 dark:text-slate-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
              {activeProjects.length}
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {L('proje', 'projects')} · {formatNumber(totalActiveStands, locale)} {L('stant', 'stands')}
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {pipelineMetrics.designCount} {L('tasarım', 'design')} · {pipelineMetrics.planningCount}{' '}
            {L('planlama', 'planning')} · {pipelineMetrics.prodCount} {L('imalat', 'production')}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (canView('stations')) onNavigate('stations');
            else if (canView('production')) onNavigate('production');
          }}
          className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left transition-colors ${
            canView('stations') || canView('production')
              ? 'hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer'
              : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{L('Atölyedeki İş Emirleri', 'Workshop Work Orders')}</span>
            <Factory className="w-4 h-4 text-slate-400 dark:text-slate-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
              {activeWorkOrders.length}
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {L('aktif', 'active')} · {formatNumber(totalShopFloorStands, locale)} {L('adet', 'pcs')}
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            <span className={issueWorkOrdersCount > 0 ? 'text-red-600 dark:text-red-400 font-medium' : ''}>
              {issueWorkOrdersCount} {L('sorun bildirimi', 'issues')}
            </span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
            <span className={urgentWorkOrdersCount > 0 ? 'text-amber-700 dark:text-amber-400 font-medium' : ''}>
              {urgentWorkOrdersCount} {L('acil termin', 'urgent')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (canOpenFleetOrShipping) onNavigate(shippingTargetTab, undefined, 'fleet');
          }}
          className={`bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left transition-colors ${
            canOpenFleetOrShipping
              ? 'hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer'
              : 'cursor-default'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{L('Filo & Araç Hazırlığı', 'Fleet Readiness')}</span>
            <Truck className="w-4 h-4 text-slate-600 dark:text-slate-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
              {fleetMetrics.musaitCount}/{fleetMetrics.total}
            </span>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
              {L('Müsait', 'Available')}
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            <span>
              {fleetMetrics.seferdeCount} {L('seferde', 'on road')}
            </span>
            <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
            <span className={fleetMetrics.bakimArizaCount > 0 ? 'text-amber-700 dark:text-amber-400 font-medium' : ''}>
              {fleetMetrics.bakimArizaCount} {L('bakım/arıza', 'service/down')}
            </span>
            {fleetMetrics.alertCount > 0 && (
              <>
                <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                <span className="text-red-600 dark:text-red-400 font-medium">
                  {fleetMetrics.alertCount} {L('uyarı', 'alerts')}
                </span>
              </>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (criticalMaterials.length > 0 && canView('inventory')) onNavigate('inventory');
            else if (isgAlerts.length > 0 && canView('hr')) onNavigate('hr');
            else if (canView('inventory')) onNavigate('inventory');
          }}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 text-left hover:border-slate-300 dark:hover:border-slate-700 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{L('Dikkat Gerektiren Uyarılar', 'Attention Alerts')}</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                criticalMaterials.length + isgAlerts.length + openServiceTickets.length > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
              {criticalMaterials.length + isgAlerts.length + openServiceTickets.length}
            </span>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {L('açık kayıt', 'open items')}
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
            {criticalMaterials.length} {L('kritik stok', 'low stock')} · {isgAlerts.length}{' '}
            {L('İSG', 'HSE')} · {openServiceTickets.length} {L('saha servis', 'field service')}
          </div>
        </button>
      </div>

      {/* Main Executive Bento */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left: 7-Station Live Shop-Floor Load */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {L('7 İstasyonlu Atölye İş Yükü Dağılımı', '7-Station Workshop Load Distribution')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {L(
                    'İstasyon satırına tıklayarak doğrudan atölye tablet ekranına geçiş yapabilirsiniz.',
                    'Click any station row to jump directly to its workshop terminal.',
                  )}
                </p>
              </div>
              {canView('stations') && (
                <button
                  type="button"
                  onClick={() => onNavigate('stations')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>{L('Üretim İstasyonları', 'Production Stations')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {stationStats.rows.map(({ station: st, count, inProgress, issues, pct }) => (
                <button
                  key={st.code}
                  type="button"
                  onClick={() => onNavigate('stations', st.code)}
                  className="w-full py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 px-2 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                      {st.label}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {st.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-5 shrink-0">
                    <div className="w-28 sm:w-32 h-2 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          issues > 0 ? 'bg-red-600 dark:bg-red-500' : 'bg-slate-900 dark:bg-emerald-400'
                        }`}
                        style={{ width: `${Math.max(pct, count > 0 ? 10 : 0)}%` }}
                      />
                    </div>
                    <div className="w-40 text-right text-xs tabular-nums text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {count} {L('iş', 'jobs')}
                      </span>
                      <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                      <span>
                        {inProgress} {L('işlemde', 'active')}
                      </span>
                      {issues > 0 && (
                        <>
                          <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                          <span className="text-red-600 dark:text-red-400 font-semibold">
                            {issues} {L('sorun', 'issue')}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              {L('En yoğun istasyon:', 'Busiest station:')}{' '}
              <strong className="font-medium text-slate-800 dark:text-slate-100">
                {stationStats.busiest && stationStats.busiest.count > 0
                  ? `${stationStats.busiest.station.shortLabel} (${stationStats.busiest.count} ${L('iş', 'jobs')})`
                  : L('Yoğunluk dengeli', 'Balanced load')}
              </strong>
            </span>
            <span>
              {L('Tamamlanan toplam iş emri:', 'Total completed work orders:')}{' '}
              <strong className="font-medium text-slate-800 dark:text-slate-100">
                {completedWorkOrdersCount}
              </strong>
            </span>
          </div>
        </section>

        {/* Right: Fleet & Shipping Status */}
        <section className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-5">
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {L('Filo Araçları & Sevkiyat Durumu', 'Fleet Vehicles & Shipping Status')}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {L(
                    'Araç uygunluğu, bakım/muayene takibi ve yoldaki sevkiyatlar.',
                    'Vehicle availability, maintenance tracking, and active deliveries.',
                  )}
                </p>
              </div>
              {canOpenFleetOrShipping && (
                <button
                  type="button"
                  onClick={() => onNavigate(shippingTargetTab, undefined, 'fleet')}
                  className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>{L('Tüm Filo', 'Full Fleet')}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* 4-Class Fleet Matrix */}
            <div className="grid grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg divide-x divide-slate-200 dark:divide-slate-800 bg-slate-50/70 dark:bg-slate-800/60">
              {fleetMetrics.byType.map((cls) => (
                <div key={cls.type} className="px-3 py-2.5 text-center">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {cls.label}
                  </div>
                  <div className="text-base font-display font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                    {cls.available}/{cls.total}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {cls.onRoad > 0
                      ? `${cls.onRoad} ${L('seferde', 'on road')}`
                      : cls.down > 0
                        ? `${cls.down} ${L('bakımda', 'service')}`
                        : L('Müsait', 'Ready')}
                  </div>
                </div>
              ))}
            </div>

            {/* Watchlist */}
            <div>
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                <span>{L('Filo Araç Listesi (Öncelikli Durumlar)', 'Fleet Watchlist (Priority)')}</span>
                <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                  {fleetMetrics.total} {L('araç kayıtlı', 'vehicles')}
                </span>
              </div>
              {fleetMetrics.watchlist.length === 0 ? (
                <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
                  {L('Henüz araç kartı tanımlanmamış.', 'No fleet vehicles registered yet.')}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-b border-slate-100 dark:border-slate-800">
                  {fleetMetrics.watchlist.slice(0, 5).map(({ vehicle: v, alert }) => {
                    const statusTextColor =
                      v.status === 'arizali'
                        ? 'text-red-600 dark:text-red-400'
                        : v.status === 'bakimda'
                          ? 'text-amber-700 dark:text-amber-400'
                          : v.status === 'seferde'
                            ? 'text-sky-700 dark:text-sky-400'
                            : 'text-emerald-700 dark:text-emerald-400';

                    return (
                      <div key={v.id} className="py-2.5 flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-mono font-semibold text-slate-900 dark:text-white shrink-0">
                              {v.plate}
                            </span>
                            <span className="text-slate-300 dark:text-slate-600">·</span>
                            <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                              {v.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                            {v.assignedDriverName ? `${v.assignedDriverName} · ` : ''}
                            {formatNumber(v.currentKm, locale)} km
                            {alert.reasons.length > 0 && (
                              <span
                                className={
                                  alert.level === 'critical'
                                    ? 'text-red-600 dark:text-red-400 font-medium'
                                    : 'text-amber-700 dark:text-amber-400 font-medium'
                                }
                              >
                                {' '}· {alert.reasons[0]}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className={`text-[11px] font-semibold shrink-0 ${statusTextColor}`}>
                          {getLocalizedVehicleStatus(v.status, lang)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Dispatch Lots & Active Route Summary */}
            <div className="pt-1">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
                <span>{L('Sevkiyat Planlama & Aktif Rotalar', 'Dispatch Pool & Active Routes')}</span>
                <span className="font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                  {dispatchPulse.pendingLotsCount} {L('bekleyen parti', 'pending lots')} (
                  {formatNumber(dispatchPulse.pendingStandQty, locale)} {L('stant', 'stands')})
                </span>
              </div>
              {dispatchPulse.activeRoutes.length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 py-2">
                  {L(
                    'Şu anda yolda veya planlı aktif teslimat rotası bulunmuyor.',
                    'No active planned or in-transit delivery routes.',
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800">
                  {dispatchPulse.activeRoutes.slice(0, 2).map((rt) => (
                    <div key={rt.id} className="py-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          <span className="font-mono text-slate-600 dark:text-slate-400 mr-1.5">
                            {rt.code}
                          </span>
                          {rt.title}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                          {rt.vehiclePlate || L('Araç atanmadı', 'Unassigned')} · {rt.stops.length}{' '}
                          {L('durak', 'stops')} · {formatNumber(rt.totalDistanceKm, locale)} km
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          rt.status === 'yolda'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {rt.status === 'yolda' ? L('Yolda', 'On Road') : L('Planlandı', 'Planned')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {canOpenFleetOrShipping && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate(shippingTargetTab, undefined, 'fleet')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Truck className="w-3.5 h-3.5" />
                <span>{L('Araç Kartlarını Yönet', 'Manage Fleet')}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate(shippingTargetTab, undefined, 'routes')}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white dark:text-slate-950 bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white rounded-lg transition-colors cursor-pointer whitespace-nowrap"
              >
                <Route className="w-3.5 h-3.5" />
                <span>{L('Rota & Yükleme Planla', 'Plan Routes & Load')}</span>
              </button>
            </div>
          )}
        </section>
      </div>

      {/* Bottom 3-Column Executive Pulse */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Pipeline, Quality & Shift Readiness */}
        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {L('Üretim Akışı, Kalite & Ekip Nabzı', 'Pipeline, Quality & Team Pulse')}
              </h3>
              {canView('quality') && (
                <button
                  type="button"
                  onClick={() => onNavigate('quality')}
                  className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
                >
                  {L('Kalite Panosu', 'QC Board')}
                </button>
              )}
            </div>

            <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
              {pipelineMetrics.stageCounts.map((st) => {
                const pct =
                  data.projects.length > 0
                    ? Math.round((st.count / data.projects.length) * 100)
                    : 0;
                return (
                  <div key={st.id} className="py-2 flex items-center justify-between gap-3">
                    <span className="text-xs text-slate-700 dark:text-slate-200 font-medium truncate">
                      {st.label}
                    </span>
                    <div className="flex items-center gap-3 shrink-0">
                      <div className="w-20 h-1.5 bg-slate-100 dark:bg-slate-800 rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-slate-800 dark:bg-sky-400"
                          style={{ width: `${Math.max(pct, st.count > 0 ? 12 : 0)}%` }}
                        />
                      </div>
                      <span className="w-12 text-right text-xs font-semibold text-slate-900 dark:text-white tabular-nums">
                        {st.count} {L('iş', 'jobs')}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 grid grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>{L('Kalite Onay Oranı', 'QC Pass Rate')}</span>
              </div>
              <div className="mt-1 text-lg font-display font-bold text-slate-900 dark:text-white tabular-nums">
                {lang === 'en' ? `${pipelineMetrics.qcPassRate}%` : `%${pipelineMetrics.qcPassRate}`}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {pipelineMetrics.passedQc}/{pipelineMetrics.totalQc} {L('geçti', 'passed')} ·{' '}
                {pipelineMetrics.revisionQc} {L('revizyon', 'rev')}
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg p-3">
              <div className="flex items-center gap-1.5 text-slate-500 dark:text-slate-400">
                <Users className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
                <span>{L('Vardiya & Numune', 'Shift & Samples')}</span>
              </div>
              <div className="mt-1 text-lg font-display font-bold text-slate-900 dark:text-white tabular-nums">
                {pipelineMetrics.activeStaff}/{data.employees.length}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {pipelineMetrics.onLeaveStaff} {L('izinli', 'leave')} ·{' '}
                {pipelineMetrics.samplePendingCount} {L('numune onayı', 'samples')}
              </div>
            </div>
          </div>
        </section>

        {/* Approaching Deadlines */}
        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {L('Yaklaşan Terminli İş Emirleri', 'Upcoming Deadlines')}
              </h3>
            </div>
            {canView('production') && (
              <button
                type="button"
                onClick={() => onNavigate('production')}
                className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
              >
                {L('Tümünü Gör', 'View All')}
              </button>
            )}
          </div>
          {activeWorkOrders.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              {L('Aktif üretim iş emri bulunmuyor.', 'No active production work orders.')}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 mt-2">
              {activeWorkOrders
                .slice()
                .sort((a, b) => a.deadline.localeCompare(b.deadline))
                .slice(0, 5)
                .map((wo) => {
                  const stLabel = summarizeActiveStationsLocalized(wo, lang);
                  const deadlineState = isDeadlineOverdueOrToday(wo.deadline);
                  return (
                    <div key={wo.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {wo.brandName} · {wo.projectTitle}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums truncate">
                          <span className="font-mono text-slate-700 dark:text-slate-300">{wo.code}</span>
                          <span className="mx-1.5">·</span>
                          <span>{stLabel}</span>
                          <span className="mx-1.5">·</span>
                          <span>
                            {wo.quantity} {L('adet', 'pcs')}
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div
                          className={`text-xs font-semibold tabular-nums ${
                            deadlineState === 'overdue' || wo.priority === 'acil'
                              ? 'text-red-600 dark:text-red-400'
                              : deadlineState === 'today' || wo.priority === 'yuksek'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {formatDate(wo.deadline, locale)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {deadlineState === 'overdue'
                            ? L('Termin Geçti', 'Overdue')
                            : deadlineState === 'today'
                              ? L('Bugün Termin', 'Due Today')
                              : wo.priority === 'acil'
                                ? L('Acil Öncelik', 'Urgent')
                                : wo.priority === 'yuksek'
                                  ? L('Yüksek Öncelik', 'High Priority')
                                  : L('Normal', 'Normal')}
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </section>

        {/* Critical Stock, ISG & Field Service Watchlist */}
        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                {L('Kritik Stok, İSG & Saha Servis', 'Critical Stock, HSE & Field Service')}
              </h3>
            </div>
            {canView('inventory') && (
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer whitespace-nowrap"
              >
                {L('Satın Alma & Depo', 'Inventory')}
              </button>
            )}
          </div>
          {criticalMaterials.length === 0 &&
          openServiceTickets.length === 0 &&
          isgAlerts.length === 0 ? (
            <div className="py-10 flex flex-col items-center text-center text-xs text-slate-500 dark:text-slate-400 gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
              <span>
                {L(
                  'Tüm stok seviyeleri, İSG belgeleri ve saha servisleri normal düzeyde.',
                  'All stock levels, HSE certificates, and field services are normal.',
                )}
              </span>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 mt-2">
              {criticalMaterials.slice(0, 3).map((m) => {
                const available = m.stockQty - m.reservedQty;
                return (
                  <div key={m.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {m.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        <span className="font-mono">{m.sku}</span>
                        <span className="mx-1.5">·</span>
                        <span>
                          {L('Eşik:', 'Min:')} {m.criticalLevel} {m.unit}
                        </span>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-semibold text-red-600 dark:text-red-400 tabular-nums">
                        {L('Kalan:', 'Avail:')} {available} {m.unit}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {L('Fiziki', 'Stock')} {m.stockQty} · {L('Rez', 'Res')} {m.reservedQty}
                      </div>
                    </div>
                  </div>
                );
              })}

              {openServiceTickets.slice(0, 2).map((t) => (
                <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {L('Saha Servis', 'Field Service')} · {t.brandName} ({t.storeLocation})
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {t.description}
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-semibold shrink-0 ${
                      t.status === 'acik'
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-amber-700 dark:text-amber-400'
                    }`}
                  >
                    {t.status === 'acik'
                      ? L('Açık Talep', 'Open Ticket')
                      : L('Ekip Atandı', 'Assigned')}
                  </span>
                </div>
              ))}

              {isgAlerts.length > 0 && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {L(
                        'İSG Belge & Sağlık Muayene Yenileme',
                        'HSE Certificate & Medical Exam Renewal',
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {isgAlerts
                        .slice(0, 2)
                        .map((e) => e.fullName)
                        .join(', ')}
                      {isgAlerts.length > 2
                        ? ` +${isgAlerts.length - 2} ${L('kişi', 'more')}`
                        : ''}
                    </div>
                  </div>
                  {canView('hr') ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('hr')}
                      className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300 cursor-pointer shrink-0 tabular-nums"
                    >
                      {isgAlerts.length} {L('personel', 'staff')} →
                    </button>
                  ) : (
                    <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 shrink-0 tabular-nums">
                      {isgAlerts.length} {L('personel', 'staff')}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
