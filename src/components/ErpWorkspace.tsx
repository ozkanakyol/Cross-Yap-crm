import { useEffect, useMemo, useState } from 'react';
import {
  Briefcase,
  CheckSquare,
  CreditCard,
  Factory,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  MonitorPlay,
  Package,
  Settings,
  Truck,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePreferences } from '../contexts/PreferencesContext';
import { useErpData } from '../hooks/useErpData';
import { getLocalizedRoleLabel } from '../i18n/erpLabels';
import {
  type NavTab,
  PRODUCTION_STATIONS,
  type StationCode,
  type StationFilterCode,
} from '../types/erp';
import { BrandLogo } from './BrandLogo';
import { ThemeLanguageControls } from './ThemeLanguageControls';
import { ClientPortalView } from './views/ClientPortalView';
import { CrmProjectsView } from './views/CrmProjectsView';
import { DashboardView } from './views/DashboardView';
import { FactoryTvView } from './views/FactoryTvView';
import { FinanceView } from './views/FinanceView';
import { HrSafetyView } from './views/HrSafetyView';
import { InventoryView } from './views/InventoryView';
import { ProductionStationsView } from './views/ProductionStationsView';
import { QualityView } from './views/QualityView';
import { SettingsIntegrationsView } from './views/SettingsIntegrationsView';
import { ShippingBoardView, type ShippingSubTab } from './views/ShippingBoardView';

const NAV_DEF: { id: NavTab; tr: string; en: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', tr: 'Genel Bakış', en: 'Overview', icon: LayoutDashboard },
  { id: 'crm', tr: 'CRM & Projeler', en: 'CRM & Projects', icon: Briefcase },
  { id: 'production', tr: 'Üretim Planlama', en: 'Production Planning', icon: Factory },
  { id: 'stations', tr: 'Üretim İstasyonları', en: 'Production Stations', icon: MonitorPlay },
  { id: 'quality', tr: 'Kalite Kontrol', en: 'Quality Control', icon: CheckSquare },
  { id: 'shipping', tr: 'Sevkiyat & Filo', en: 'Shipping & Fleet', icon: Truck },
  { id: 'inventory', tr: 'Satın Alma & Depo', en: 'Purchasing & Inventory', icon: Package },
  { id: 'hr', tr: 'İK, Bordro & İSG', en: 'HR, Payroll & HSE', icon: Users },
  { id: 'finance', tr: 'Finans & Muhasebe', en: 'Finance & Accounting', icon: CreditCard },
  { id: 'settings', tr: 'Kurumsal & Yetkiler', en: 'Company & Permissions', icon: Settings },
  { id: 'tv', tr: 'Fabrika TV Panosu', en: 'Factory TV Board', icon: Tv },
];

export function ErpWorkspace() {
  const {
    profile,
    user,
    isAdmin,
    isExternalClient,
    isDeactivated,
    canView,
    canEdit,
    signOut,
  } = useAuth();
  const { lang, L } = usePreferences();
  const data = useErpData();
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [stationSelection, setStationSelection] = useState<StationCode>('ahsap_cnc');
  const [shippingSubTab, setShippingSubTab] = useState<ShippingSubTab>('planning');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = useMemo(
    () =>
      NAV_DEF.map((item) => ({
        ...item,
        label: lang === 'en' ? item.en : item.tr,
      })),
    [lang],
  );

  const visibleNavItems = useMemo(
    () => navItems.filter((item) => canView(item.id)),
    [navItems, canView],
  );

  const assignedStation: StationFilterCode = isAdmin
    ? 'all'
    : (profile?.stationCode as string) === 'cnc_metal'
      ? 'ahsap_cnc'
      : profile?.stationCode || 'all';

  // Sync default station selection if operator is locked to a specific production station
  useEffect(() => {
    if (assignedStation && assignedStation !== 'all') {
      const matched = PRODUCTION_STATIONS.find((s) => s.code === assignedStation);
      if (matched) {
        setStationSelection(matched.code);
      }
    }
  }, [assignedStation]);

  // Ensure activeTab always points to a permitted module
  useEffect(() => {
    if (visibleNavItems.length > 0 && !canView(activeTab)) {
      setActiveTab(visibleNavItems[0].id);
    }
  }, [visibleNavItems, activeTab, canView]);

  if (isDeactivated) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 text-center space-y-4">
          <Lock className="w-8 h-8 text-red-600 dark:text-red-400 mx-auto" />
          <h1 className="text-base font-bold text-slate-900 dark:text-white">
            {L('Hesap Erişimi Askıya Alındı', 'Account Access Suspended')}
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {L(
              'Bu kullanıcı hesabı sistem yöneticisi tarafından pasif duruma alınmıştır. Erişim talebi için yöneticinizle iletişime geçin.',
              'This user account has been deactivated by the system administrator. Please contact your administrator to request access.',
            )}
          </p>
          <div className="flex items-center justify-center gap-3">
            <ThemeLanguageControls compact />
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>{L('Oturumu Kapat', 'Sign Out')}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isExternalClient) {
    return <ClientPortalView data={data} />;
  }

  const handleNavigate = (
    tab: NavTab,
    stationCode?: string,
    subTab: ShippingSubTab = 'planning',
  ) => {
    if (!canView(tab)) return;
    setActiveTab(tab);
    if (tab === 'shipping') {
      setShippingSubTab(subTab);
    }
    if (assignedStation === 'all' && stationCode && stationCode !== 'sevkiyat') {
      setStationSelection(stationCode as StationCode);
    }
    setMobileMenuOpen(false);
  };

  const currentNavLabel =
    visibleNavItems.find((i) => i.id === activeTab)?.label ||
    (activeTab === 'tv' ? L('Fabrika TV Panosu', 'Factory TV Board') : L('Çalışma Alanı', 'Workspace'));

  const SidebarContent = (
    <div className="flex flex-col h-full justify-between p-4 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 overflow-y-auto">
      <div className="space-y-6">
        <div className="px-1 pt-1 flex items-center justify-between">
          <BrandLogo />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            aria-label={L('Menüyü Kapat', 'Close Menu')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="space-y-1">
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const readOnly = !canEdit(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {readOnly && (
                  <span className="text-[10px] opacity-65 shrink-0">{L('Gör', 'View')}</span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
        <div className="px-1">
          <ThemeLanguageControls />
        </div>
        <div className="px-2">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {profile?.displayName || user?.displayName || L('Kullanıcı', 'User')}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
            {profile?.jobTitle ||
              (profile ? getLocalizedRoleLabel(profile.role, lang) : L('Personel', 'Staff'))}
          </div>
        </div>
        <button
          type="button"
          onClick={signOut}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>{L('Oturumu Kapat', 'Sign Out')}</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen no-print">
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex no-print">
          <div
            className="fixed inset-0 bg-slate-900/40 dark:bg-slate-950/75"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-64 max-w-[80vw] h-full z-10">{SidebarContent}</div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 md:px-8 h-16 flex items-center justify-between gap-4 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
              aria-label={L('Menüyü Aç', 'Open Menu')}
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 truncate">
              <span className="hidden sm:inline">Cross Yapı Tasarım</span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {currentNavLabel}
              </span>
              {visibleNavItems.length > 0 && !canEdit(activeTab) && (
                <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium whitespace-nowrap">
                  · {L('Salt Okunur Yetki', 'Read-Only Access')}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {activeTab !== 'tv' && canView('tv') && (
              <button
                type="button"
                onClick={() => handleNavigate('tv')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-transparent dark:border-slate-700 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Tv className="w-3.5 h-3.5" />
                <span>{L('TV Panosu', 'TV Board')}</span>
              </button>
            )}
            {activeTab !== 'stations' && canView('stations') && (
              <button
                type="button"
                onClick={() => handleNavigate('stations')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <MonitorPlay className="w-3.5 h-3.5" />
                <span>{L('Üretim İstasyonları', 'Production Stations')}</span>
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 md:p-8 max-w-[1440px] w-full mx-auto">
          {visibleNavItems.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
              <Lock className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" />
              <div className="text-sm font-semibold text-slate-900 dark:text-white">
                {L(
                  'Henüz Tanımlanmış Modül Yetkiniz Bulunmuyor',
                  'No Module Permissions Assigned Yet',
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {L(
                  'Sistem yöneticiniz bölüm yetkilerinizi tanımladığında ekranlar otomatik olarak açılacaktır.',
                  'Views will automatically become available once your system administrator configures your department permissions.',
                )}
              </p>
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && canView('dashboard') && (
                <DashboardView data={data} onNavigate={handleNavigate} />
              )}
              {activeTab === 'crm' && canView('crm') && (
                <CrmProjectsView
                  data={data}
                  canEdit={canEdit('crm')}
                  onWorkOrderCreated={() => {
                    if (canView('production')) {
                      handleNavigate('production');
                    }
                  }}
                  onNavigateToPlanning={() => {
                    if (canView('production')) {
                      handleNavigate('production');
                    }
                  }}
                />
              )}
              {activeTab === 'production' && canView('production') && (
                <ProductionStationsView
                  data={data}
                  mode="matrix"
                  initialStation={stationSelection}
                  canEdit={canEdit('production') || canEdit('stations')}
                  assignedStation={assignedStation}
                  onModeChange={(m) => {
                    if (m === 'kiosk' && canView('stations')) {
                      handleNavigate('stations');
                    }
                  }}
                />
              )}
              {activeTab === 'stations' && canView('stations') && (
                <ProductionStationsView
                  data={data}
                  mode="kiosk"
                  initialStation={stationSelection}
                  canEdit={canEdit('stations')}
                  assignedStation={assignedStation}
                  onModeChange={(m) => {
                    if (m === 'matrix' && canView('production')) {
                      handleNavigate('production');
                    }
                  }}
                />
              )}
              {activeTab === 'tv' && canView('tv') && (
                <FactoryTvView
                  data={data}
                  onExitTv={() => {
                    const fallback = visibleNavItems.find((i) => i.id !== 'tv');
                    if (fallback) handleNavigate(fallback.id);
                  }}
                />
              )}
              {activeTab === 'inventory' && canView('inventory') && (
                <InventoryView data={data} canEdit={canEdit('inventory')} />
              )}
              {activeTab === 'quality' && canView('quality') && (
                <QualityView data={data} canEdit={canEdit('quality')} />
              )}
              {activeTab === 'shipping' && canView('shipping') && (
                <ShippingBoardView
                  data={data}
                  initialSubTab={shippingSubTab}
                  canEdit={canEdit('shipping')}
                  isAdmin={isAdmin}
                />
              )}
              {activeTab === 'finance' && canView('finance') && (
                <FinanceView data={data} canEdit={canEdit('finance')} />
              )}
              {activeTab === 'hr' && canView('hr') && (
                <HrSafetyView data={data} canEdit={canEdit('hr')} />
              )}
              {activeTab === 'settings' && canView('settings') && (
                <SettingsIntegrationsView data={data} canEdit={canEdit('settings')} />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
