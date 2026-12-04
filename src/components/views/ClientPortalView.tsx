import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  FileText,
  Image as ImageIcon,
  Lock,
  LogOut,
  Navigation,
  PackageCheck,
  Plus,
  RefreshCw,
  Truck,
  Wrench,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import {
  getLocalizedProjectStageLabel,
  getLocalizedStandType,
  getLocalizedStations,
  summarizeActiveStationsLocalized,
} from '../../i18n/erpLabels';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatCurrency, formatDate } from '../../lib/format';
import {
  DEFAULT_STAND_TYPES,
  getWorkOrderCompletionPct,
  getWorkOrderStationProgress,
  type PriorityLevel,
  type Project,
  type StandType,
  type WorkOrder,
  WORKSPACE_ID,
} from '../../types/erp';
import { BrandLogo } from '../BrandLogo';
import { ExportPackingListModal } from '../ExportPackingListModal';
import { PdfDocumentModal } from '../PdfDocumentModal';
import {
  type PendingAttachmentDraft,
  ProjectAttachmentsPanel,
  uploadPendingAttachments,
} from '../ProjectAttachmentsPanel';
import { ThemeLanguageControls } from '../ThemeLanguageControls';

interface ClientPortalViewProps {
  data: ErpDataState;
}

export function ClientPortalView({ data }: ClientPortalViewProps) {
  const { user, profile, clientPermissions, signOut } = useAuth();
  const { lang, locale, L } = usePreferences();
  const canViewOrders =
    clientPermissions.orders === 'view' || clientPermissions.orders === 'edit';
  const canCreateOrders = clientPermissions.orders === 'edit';
  const canViewLiveProduction = canViewOrders && clientPermissions.liveProduction === 'view';
  const canViewSampleStatus =
    clientPermissions.sampleApproval === 'view' || clientPermissions.sampleApproval === 'edit';
  const canApproveSample = clientPermissions.sampleApproval === 'edit';
  const canViewTickets =
    clientPermissions.supportTickets === 'view' || clientPermissions.supportTickets === 'edit';
  const canCreateTickets = clientPermissions.supportTickets === 'edit';
  const canViewQuotes = canViewOrders && clientPermissions.quoteView === 'view';

  const [tab, setTab] = useState<'orders' | 'tickets'>(
    canViewOrders ? 'orders' : 'tickets',
  );
  const [showNewOrder, setShowNewOrder] = useState(false);
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [revisionProject, setRevisionProject] = useState<Project | null>(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [quoteModalProject, setQuoteModalProject] = useState<Project | null>(null);
  const [clientPackingOrder, setClientPackingOrder] = useState<WorkOrder | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newOrderDrafts, setNewOrderDrafts] = useState<PendingAttachmentDraft[]>([]);
  const [openFilesMap, setOpenFilesMap] = useState<Record<string, boolean>>({});

  const localizedStations = useMemo(() => getLocalizedStations(lang), [lang]);

  useEffect(() => {
    if (tab === 'orders' && !canViewOrders && canViewTickets) {
      setTab('tickets');
    } else if (tab === 'tickets' && !canViewTickets && canViewOrders) {
      setTab('orders');
    }
  }, [tab, canViewOrders, canViewTickets]);

  const [orderForm, setOrderForm] = useState({
    title: '',
    standType: 'Gondol' as StandType,
    storeChain: '',
    quantity: 10,
    priority: 'normal' as PriorityLevel,
    deadline: '2026-12-28',
    designNotes: '',
  });

  const [ticketForm, setTicketForm] = useState({
    storeLocation: '',
    issueType: 'pleksi_kirik' as
      | 'pleksi_kirik'
      | 'led_ariza'
      | 'gorsel_degisim'
      | 'mekanik_revizyon',
    description: '',
    priority: 'normal' as 'normal' | 'acil',
  });

  const activeBrand = data.brands[0] || null;
  const brandId = profile?.brandId || activeBrand?.id || '';
  const brandName = profile?.brandName || activeBrand?.name || L('Yetkili Marka', 'Authorized Brand');

  const getClientUidsForBrand = (): string[] => {
    const existing = activeBrand?.clientUids || [];
    if (!user) return existing;
    return Array.from(new Set([...existing, user.uid]));
  };

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 4000);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !brandId || !orderForm.title.trim()) return;
    const id = `prj_${Date.now()}`;
    const code = `PRJ-M-${String(Date.now()).slice(-4)}`;
    try {
      await setDoc(doc(db, 'projects', id), {
        code,
        brandId,
        brandName: brandName.slice(0, 120),
        title: orderForm.title.trim().slice(0, 160),
        standType: orderForm.standType,
        storeChain: orderForm.storeChain.trim().slice(0, 120),
        quantity: Math.max(1, Number(orderForm.quantity) || 1),
        stage: 'teklif',
        priority: orderForm.priority,
        deadline: orderForm.deadline,
        estimatedCost: 0,
        quoteAmount: 0,
        sampleStatus: 'bekliyor',
        designNotes: orderForm.designNotes.trim().slice(0, 1000),
        bomItems: [],
        clientUids: getClientUidsForBrand(),
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (newOrderDrafts.length > 0) {
        await uploadPendingAttachments({
          projectId: id,
          brandId,
          clientUids: getClientUidsForBrand(),
          items: newOrderDrafts,
          userId: user.uid,
          uploaderName: profile?.displayName || 'Marka Yetkilisi',
          uploaderType: 'external_client',
        });
      }
      setNewOrderDrafts([]);
      setOpenFilesMap((prev) => ({ ...prev, [id]: true }));
      setShowNewOrder(false);
      setOrderForm({
        title: '',
        standType: 'Gondol',
        storeChain: '',
        quantity: 10,
        priority: 'normal',
        deadline: '2026-12-28',
        designNotes: '',
      });
      showTempNotice(
        L(
          'Sipariş talebiniz Cross Yapı Tasarım proje ekibine iletildi.',
          'Your order request has been submitted to the Cross Yapı Tasarım project team.',
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `projects/${id}`);
    }
  };

  const handleApproveSample = async (prj: Project) => {
    try {
      await updateDoc(doc(db, 'projects', prj.id), {
        sampleStatus: 'onaylandi',
        designNotes: prj.designNotes || 'Marka yetkilisi tarafından onaylandı.',
        updatedAt: serverTimestamp(),
      });
      showTempNotice(
        L(
          `${prj.code} numaralı proje numunesi onaylandı.`,
          `Sample for project ${prj.code} has been approved.`,
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${prj.id}`);
    }
  };

  const handleSubmitRevision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revisionProject || !revisionNote.trim()) return;
    try {
      await updateDoc(doc(db, 'projects', revisionProject.id), {
        sampleStatus: 'revizyon',
        designNotes: `Marka Yetkilisi Revizyonu: ${revisionNote.trim()}`.slice(0, 1000),
        updatedAt: serverTimestamp(),
      });
      setRevisionProject(null);
      setRevisionNote('');
      showTempNotice(
        L(
          'Revizyon talebiniz tasarım ekibine iletildi.',
          'Your revision request has been sent to the design team.',
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${revisionProject.id}`);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !brandId || !ticketForm.storeLocation.trim()) return;
    const id = `tkt_${Date.now()}`;
    try {
      await setDoc(doc(db, 'serviceTickets', id), {
        brandId,
        brandName: brandName.slice(0, 120),
        storeLocation: ticketForm.storeLocation.trim().slice(0, 140),
        issueType: ticketForm.issueType,
        description: ticketForm.description.trim().slice(0, 600),
        priority: ticketForm.priority,
        status: 'acik',
        assignedTech: 'Atama Bekliyor',
        clientUids: getClientUidsForBrand(),
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setShowNewTicket(false);
      setTicketForm({
        storeLocation: '',
        issueType: 'pleksi_kirik',
        description: '',
        priority: 'normal',
      });
      showTempNotice(
        L('Mağaza destek talebiniz oluşturuldu.', 'Your store support ticket has been created.'),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `serviceTickets/${id}`);
    }
  };

  const activeProjects = data.projects.filter((p) => p.stage !== 'tamamlandi');
  const inProductionOrders = data.workOrders.filter((w) => w.currentStation !== 'tamamlandi');
  const totalStandUnits = data.projects.reduce((s, p) => s + (p.quantity || 0), 0);
  const openTickets = data.serviceTickets.filter((t) => t.status !== 'cozuldu');

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col">
      {/* Client Portal Header */}
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 md:px-8 h-16 flex items-center justify-between gap-4 sticky top-0 z-30">
        <div className="flex items-center gap-4 min-w-0">
          <BrandLogo compact />
          <div className="hidden sm:block h-5 w-px bg-slate-200 dark:bg-slate-700" />
          <div className="min-w-0">
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {L('Marka Yetkilisi Portalı', 'Brand Representative Portal')}
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              {brandName}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <ThemeLanguageControls compact />
          <div className="hidden md:block text-right pl-1">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {profile?.displayName || L('Marka Yetkilisi', 'Brand Representative')}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {profile?.username
                ? `@${profile.username}`
                : L('Marka Yetkilisi Hesabı', 'Brand Representative Account')}
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>{L('Çıkış', 'Sign Out')}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 p-4 md:p-8 max-w-6xl w-full mx-auto space-y-6">
        {notice && (
          <div className="p-3.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/70 rounded-lg text-xs font-medium text-emerald-800 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {!canViewOrders && !canViewTickets ? (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-3">
            <Lock className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {L('Portal Modül Yetkisi Tanımlanmamış', 'No Portal Module Permissions Configured')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {L(
                'Hesabınız aktif ancak yönetici tarafından henüz görüntüleme veya işlem yetkisi açılmamış. Erişim talebi için Cross Yapı Tasarım yetkilinizle iletişime geçebilirsiniz.',
                'Your account is active, but module viewing or editing permissions have not been enabled yet. Please contact your Cross Yapı Tasarım coordinator.',
              )}
            </p>
          </section>
        ) : (
          <>
            {/* KPI Summary */}
            <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {canViewOrders && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {L('Aktif Siparişler', 'Active Orders')}
                  </div>
                  <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
                    {activeProjects.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {L(`Toplam ${totalStandUnits} adet stant`, `${totalStandUnits} total displays`)}
                  </div>
                </div>
              )}
              {canViewLiveProduction && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {L('Atölyede Üretimde', 'In Workshop Production')}
                  </div>
                  <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
                    {inProductionOrders.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {L('Canlı istasyon takipli parti', 'Live station-tracked batches')}
                  </div>
                </div>
              )}
              {canViewOrders && canViewSampleStatus && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {L('Onay Bekleyen Numune', 'Samples Pending Approval')}
                  </div>
                  <div className="mt-1.5 text-2xl font-display font-bold text-amber-700 dark:text-amber-400 tabular-nums">
                    {data.projects.filter((p) => p.sampleStatus === 'onay_bekliyor').length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {canApproveSample
                      ? L('İnceleme ve onayınız bekleniyor', 'Awaiting your review and approval')
                      : L('Salt okunur numune takibi', 'Read-only sample tracking')}
                  </div>
                </div>
              )}
              {canViewTickets && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {L('Açık Mağaza Destek', 'Open Store Support')}
                  </div>
                  <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
                    {openTickets.length}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {L('Saha montaj ve bakım talebi', 'Field installation & maintenance tickets')}
                  </div>
                </div>
              )}
            </section>

            {/* Tabs & Primary CTA */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
                {canViewOrders && (
                  <button
                    type="button"
                    onClick={() => setTab('orders')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      tab === 'orders'
                        ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    <span>
                      {L('Siparişlerim & Üretim Aşamaları', 'My Orders & Production Stages')} ({data.projects.length})
                    </span>
                  </button>
                )}
                {canViewTickets && (
                  <button
                    type="button"
                    onClick={() => setTab('tickets')}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                      tab === 'tickets'
                        ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>
                      {L('Mağaza Destek Talepleri', 'Store Support Tickets')} ({data.serviceTickets.length})
                    </span>
                  </button>
                )}
              </div>

              {tab === 'orders' && canViewOrders && canCreateOrders && (
                <button
                  type="button"
                  disabled={!brandId}
                  onClick={() => setShowNewOrder(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{L('Yeni Sipariş Aç', 'New Order Request')}</span>
                </button>
              )}
              {tab === 'tickets' && canViewTickets && canCreateTickets && (
                <button
                  type="button"
                  disabled={!brandId}
                  onClick={() => setShowNewTicket(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>{L('Yeni Destek Talebi', 'New Support Ticket')}</span>
                </button>
              )}
            </div>

            {/* ORDERS & LIVE FACTORY PROGRESS */}
            {tab === 'orders' && canViewOrders && (
              <div className="space-y-4">
                {data.projects.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-2">
                    <div className="text-sm font-semibold text-slate-900 dark:text-white">
                      {L(
                        'Henüz markanıza ait kayıtlı sipariş bulunmuyor',
                        'No orders recorded for your brand yet',
                      )}
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {canCreateOrders
                        ? L(
                            'Yeni bir stant siparişi başlatmak için sağ üstteki "Yeni Sipariş Aç" butonunu kullanabilirsiniz.',
                            'Use the "New Order Request" button above to submit a new display stand order.',
                          )
                        : L(
                            'Markanıza ait siparişler açıldığında burada görüntülenecektir.',
                            'Orders created for your brand will appear here.',
                          )}
                    </p>
                  </div>
                ) : (
                  data.projects.map((p) => {
                    const linkedOrders = data.workOrders.filter((w) => w.projectId === p.id);
                    const stageLabel = getLocalizedProjectStageLabel(p.stage, lang);

                    return (
                      <div
                        key={p.id}
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 md:p-6 space-y-4"
                      >
                        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                                {p.code}
                              </span>
                              <span>·</span>
                              <span>{getLocalizedStandType(p.standType, lang)}</span>
                              <span>·</span>
                              <span className="tabular-nums font-medium text-slate-800 dark:text-slate-200">
                                {p.quantity} {L('adet', 'pcs')}
                              </span>
                              <span>·</span>
                              <span className="tabular-nums">
                                {L('Termin:', 'Deadline:')} {formatDate(p.deadline, locale)}
                              </span>
                            </div>
                            <h3 className="text-base font-bold text-slate-900 dark:text-white">
                              {p.title}
                            </h3>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              {p.storeChain || L('Mağaza Dağıtımı', 'Store Rollout')}
                            </div>
                            {(p.designNotes || p.bodyMaterial || p.ralCode || p.ledSpec) && (
                              <div className="pt-1 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                                {(p.bodyMaterial || p.ralCode || p.ledSpec || p.acrylicSpec) && (
                                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                    {p.bodyMaterial && (
                                      <span>
                                        {L('Malzeme:', 'Material:')} {p.bodyMaterial}
                                      </span>
                                    )}
                                    {p.acrylicSpec && (
                                      <span>
                                        {L('Pleksi:', 'Acrylic:')} {p.acrylicSpec}
                                      </span>
                                    )}
                                    {p.ralCode && <span>RAL: {p.ralCode}</span>}
                                    {p.ledSpec && <span>LED: {p.ledSpec}</span>}
                                  </div>
                                )}
                                {p.designNotes && (
                                  <div className="p-2 bg-slate-50 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700 rounded text-[11px] text-slate-700 dark:text-slate-200 leading-relaxed">
                                    {p.designNotes}
                                  </div>
                                )}
                              </div>
                            )}
                            {canViewQuotes && (
                              <div className="pt-1 flex flex-wrap items-center gap-3 text-xs">
                                <span className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums">
                                  {L('Teklif Tutarı:', 'Quote Amount:')}{' '}
                                  {formatCurrency(p.quoteAmount, locale)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setQuoteModalProject(p)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md cursor-pointer"
                                >
                                  <FileText className="w-3 h-3" />
                                  <span>{L('Fiyat Teklif Formu (PDF)', 'Quote Form (PDF)')}</span>
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="flex flex-col sm:items-end gap-2 shrink-0">
                            <div className="text-xs font-semibold text-slate-900 dark:text-white">
                              {L('Aşama:', 'Stage:')} {stageLabel}
                            </div>
                            {canViewSampleStatus && (
                              <div className="text-xs text-slate-600 dark:text-slate-300">
                                {L('Numune Durumu:', 'Sample Status:')}{' '}
                                <span
                                  className={`font-semibold ${
                                    p.sampleStatus === 'onaylandi'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : p.sampleStatus === 'revizyon'
                                        ? 'text-red-600 dark:text-red-400'
                                        : 'text-amber-700 dark:text-amber-400'
                                  }`}
                                >
                                  {p.sampleStatus === 'onaylandi'
                                    ? L('Onaylandı', 'Approved')
                                    : p.sampleStatus === 'onay_bekliyor'
                                      ? L('Onayınızı Bekliyor', 'Awaiting Your Approval')
                                      : p.sampleStatus === 'revizyon'
                                        ? L('Revizyonda', 'In Revision')
                                        : p.sampleStatus === 'hazirlaniyor'
                                          ? L('Numune Hazırlanıyor', 'Preparing Sample')
                                          : L('Beklemede', 'Pending')}
                                </span>
                              </div>
                            )}

                            {canApproveSample &&
                              p.stage !== 'tamamlandi' &&
                              p.sampleStatus !== 'onaylandi' && (
                                <div className="flex items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleApproveSample(p)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 cursor-pointer whitespace-nowrap"
                                  >
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>{L('Numuneyi Onayla', 'Approve Sample')}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRevisionProject(p);
                                      setRevisionNote('');
                                    }}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70 rounded-lg hover:bg-amber-100 dark:hover:bg-amber-900/50 cursor-pointer whitespace-nowrap"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>{L('Revizyon İste', 'Request Revision')}</span>
                                  </button>
                                </div>
                              )}
                          </div>
                        </div>

                        {/* Linked Factory Work Orders */}
                        {canViewLiveProduction && linkedOrders.length > 0 && (
                          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                              {L(
                                'Canlı Atölye Üretim İlerlemesi (Eş Zamanlı İstasyonlar)',
                                'Live Workshop Production Progress (Concurrent Stations)',
                              )}
                            </div>
                            <div className="space-y-3">
                              {linkedOrders.map((wo) => {
                                const pct = getWorkOrderCompletionPct(wo);
                                const progress = getWorkOrderStationProgress(wo);
                                const activeSummary = summarizeActiveStationsLocalized(wo, lang);

                                return (
                                  <div
                                    key={wo.id}
                                    className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-lg border border-slate-200/80 dark:border-slate-700 space-y-2"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                          {wo.code}
                                        </span>
                                        <span className="text-slate-400">·</span>
                                        <span className="tabular-nums text-slate-700 dark:text-slate-200">
                                          {wo.quantity} {L('adet', 'pcs')}
                                        </span>
                                        <span className="text-slate-400">·</span>
                                        <span className="font-medium text-slate-800 dark:text-slate-200">
                                          {L('Aktif:', 'Active:')} {activeSummary}
                                        </span>
                                      </div>
                                      <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                                        {lang === 'en' ? `${pct}%` : `%${pct}`}
                                      </span>
                                    </div>
                                    <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                      <div
                                        className="h-full bg-slate-900 dark:bg-emerald-400 transition-all duration-300"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5 pt-1 text-[10px]">
                                      {localizedStations.map((s) => {
                                        const st = progress[s.code];
                                        const stText =
                                          st === 'tamamlandi'
                                            ? L('Tamamlandı', 'Completed')
                                            : st === 'islemde'
                                              ? L('Devam Ediyor', 'In Progress')
                                              : st === 'sorun_var'
                                                ? L('Sorun', 'Issue')
                                                : st === 'bekliyor'
                                                  ? L('Başladı / Sırada', 'Queued')
                                                  : '—';
                                        return (
                                          <div
                                            key={s.code}
                                            className={`px-2 py-1 rounded border truncate ${
                                              st === 'tamamlandi'
                                                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-200 dark:border-emerald-800/80 text-emerald-800 dark:text-emerald-300 font-semibold'
                                                : st === 'islemde'
                                                  ? 'bg-slate-900 dark:bg-amber-400/20 border-slate-900 dark:border-amber-400/60 text-white dark:text-amber-300 font-semibold'
                                                  : st === 'sorun_var'
                                                    ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-800/80 text-red-700 dark:text-red-300 font-semibold'
                                                    : st === 'bekliyor'
                                                      ? 'bg-amber-50 dark:bg-slate-900 border-amber-200 dark:border-slate-600 text-amber-800 dark:text-slate-200 font-medium'
                                                      : 'bg-white dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500'
                                            }`}
                                          >
                                            <div className="truncate">{s.shortLabel}</div>
                                            <div className="text-[9px] opacity-85 truncate">{stText}</div>
                                          </div>
                                        );
                                      })}
                                    </div>

                                    {(wo.packingList || wo.shippingData || progress.sevkiyat !== 'pasif' || wo.currentStation === 'tamamlandi') &&
                                      (() => {
                                        const activeRoute = data.shipmentRoutes.find((r) =>
                                          r.workOrderIds?.includes(wo.id),
                                        );
                                        return (
                                          <div className="mt-2 p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
                                            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                                              <Truck className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 shrink-0" />
                                              <span className="font-semibold text-slate-900 dark:text-white">
                                                {L('Sevkiyat & Lojistik:', 'Shipping & Logistics:')}
                                              </span>
                                              <span className="font-mono text-slate-700 dark:text-slate-200">
                                                {wo.shippingData?.carrier?.trackingNumber || `TRK-${wo.code}`}
                                              </span>
                                              {wo.shippingData?.carrier?.vehiclePlate && (
                                                <span className="text-slate-600 dark:text-slate-300 font-mono">
                                                  · {L('Plaka:', 'Plate:')} {wo.shippingData.carrier.vehiclePlate}
                                                </span>
                                              )}
                                              {activeRoute && (
                                                <span className="inline-flex items-center gap-1 text-blue-700 dark:text-sky-400 font-medium">
                                                  <Navigation className="w-3 h-3" />
                                                  <span>
                                                    {L('Rota:', 'Route:')}{' '}
                                                    {activeRoute.status === 'yolda'
                                                      ? L('Yolda (Canlı Takip)', 'On Road (Live Tracking)')
                                                      : activeRoute.status === 'tamamlandi'
                                                        ? L('Teslim Edildi', 'Delivered')
                                                        : L('Planlandı', 'Planned')}
                                                    {activeRoute.stops[0]?.etaIso
                                                      ? ` · ${L('Tahmini Varış', 'ETA')} ${new Date(activeRoute.stops[0].etaIso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`
                                                      : ''}
                                                  </span>
                                                </span>
                                              )}
                                              {wo.shippingData?.epod && (
                                                <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                                  · {L('e-POD Onaylı', 'e-POD Signed')} ({wo.shippingData.epod.receiverName})
                                                </span>
                                              )}
                                            </div>

                                            {wo.packingList && (
                                              <button
                                                type="button"
                                                onClick={() => setClientPackingOrder(wo)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 rounded-md cursor-pointer whitespace-nowrap"
                                              >
                                                <PackageCheck className="w-3 h-3" />
                                                <span>{L('Çeki Listesi (PDF)', 'Packing List (PDF)')}</span>
                                              </button>
                                            )}
                                          </div>
                                        );
                                      })()}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenFilesMap((prev) => ({
                                ...prev,
                                [p.id]: !(prev[p.id] ?? false),
                              }))
                            }
                            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            <span>
                              {L(
                                'Müşteri Talepleri & Tasarım Görselleri',
                                'Brand Requests & Design Visuals',
                              )}
                            </span>
                            {openFilesMap[p.id] ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>

                          {openFilesMap[p.id] && (
                            <ProjectAttachmentsPanel
                              projectId={p.id}
                              brandId={p.brandId}
                              clientUids={p.clientUids || getClientUidsForBrand()}
                              visibleCategories={['client_requests', 'client_designs']}
                              uploadableCategories={canCreateOrders ? ['client_requests'] : []}
                              allowDelete={canCreateOrders}
                              compact
                            />
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* SUPPORT TICKETS */}
            {tab === 'tickets' && canViewTickets && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                      <th className="py-3 px-4 font-medium">{L('Mağaza / Lokasyon', 'Store / Location')}</th>
                      <th className="py-3 px-4 font-medium">{L('Talep Türü', 'Issue Type')}</th>
                      <th className="py-3 px-4 font-medium">{L('Açıklama', 'Description')}</th>
                      <th className="py-3 px-4 font-medium">{L('Atanan Ekip', 'Assigned Team')}</th>
                      <th className="py-3 px-4 font-medium">{L('Durum', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {data.serviceTickets.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500 dark:text-slate-400">
                          {L('Kayıtlı destek talebi bulunmuyor.', 'No support tickets found.')}
                        </td>
                      </tr>
                    ) : (
                      data.serviceTickets.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                          <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                            {t.storeLocation}
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {t.issueType === 'pleksi_kirik'
                              ? L('Pleksi Kırığı / Yenileme', 'Acrylic Crack / Replacement')
                              : t.issueType === 'led_ariza'
                                ? L('LED / Trafo Arızası', 'LED / PSU Fault')
                                : t.issueType === 'gorsel_degisim'
                                  ? L('Görsel Değişimi', 'Graphic Swap')
                                  : L('Mekanik Revizyon', 'Mechanical Revision')}
                          </td>
                          <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 max-w-sm">
                            {t.description}
                          </td>
                          <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {t.assignedTech || '-'}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap font-medium">
                            <span
                              className={
                                t.status === 'cozuldu'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : t.status === 'ekip_atandi'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-red-600 dark:text-red-400'
                              }
                            >
                              {t.status === 'cozuldu'
                                ? L('Çözüldü', 'Resolved')
                                : t.status === 'ekip_atandi'
                                  ? L('Ekip Yönlendirildi', 'Team Dispatched')
                                  : L('Açık Talep', 'Open Ticket')}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </main>

      {quoteModalProject && canViewQuotes && (
        <PdfDocumentModal
          mode="quote"
          project={quoteModalProject}
          companySettings={data.companySettings}
          onClose={() => setQuoteModalProject(null)}
        />
      )}

      {clientPackingOrder && (
        <ExportPackingListModal
          workOrder={clientPackingOrder}
          project={data.projects.find((p) => p.id === clientPackingOrder.projectId)}
          brandCity={activeBrand?.city}
          companySettings={data.companySettings}
          canSave={false}
          onClose={() => setClientPackingOrder(null)}
        />
      )}

      {/* NEW ORDER MODAL */}
      {showNewOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateOrder}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {L('Yeni Stand Siparişi Aç', 'New Display Stand Order')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">{brandName}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewOrder(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Sipariş / Proje Adı', 'Order / Project Title')}
                </label>
                <input
                  required
                  value={orderForm.title}
                  onChange={(e) => setOrderForm({ ...orderForm, title: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L('Örn: 2026 Bahar Koleksiyonu Makyaj Gondolu', 'e.g. 2026 Spring Makeup Gondola')}
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Stand Tipi', 'Display Type')}
                </label>
                <select
                  value={orderForm.standType}
                  onChange={(e) =>
                    setOrderForm({ ...orderForm, standType: e.target.value as StandType })
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                >
                  {(data.companySettings?.standTypes &&
                  data.companySettings.standTypes.length > 0
                    ? data.companySettings.standTypes
                    : DEFAULT_STAND_TYPES
                  ).map((st) => (
                    <option key={st} value={st}>
                      {getLocalizedStandType(st, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Sipariş Adedi', 'Order Quantity')}
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={orderForm.quantity}
                  onChange={(e) =>
                    setOrderForm({ ...orderForm, quantity: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Hedef Mağaza Zinciri', 'Target Store Chain')}
                </label>
                <input
                  value={orderForm.storeChain}
                  onChange={(e) => setOrderForm({ ...orderForm, storeChain: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L('Örn: Watsons / Gratis', 'e.g. Watsons / Sephora')}
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('İstenen Teslim Tarihi', 'Requested Delivery Date')}
                </label>
                <input
                  type="date"
                  required
                  value={orderForm.deadline}
                  onChange={(e) => setOrderForm({ ...orderForm, deadline: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                />
              </div>

              <div className="col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Özel İstek & Teknik Notlar', 'Special Requests & Technical Notes')}
                </label>
                <textarea
                  rows={3}
                  value={orderForm.designNotes}
                  onChange={(e) => setOrderForm({ ...orderForm, designNotes: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L(
                    'Ölçü kısıtları, tester adetleri, raf aydınlatması vb.',
                    'Dimension limits, tester counts, shelf lighting, etc.',
                  )}
                />
              </div>

              <div className="col-span-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <ProjectAttachmentsPanel
                  brandId={brandId || 'pending'}
                  visibleCategories={['client_requests']}
                  uploadableCategories={['client_requests']}
                  compact
                  draftItems={newOrderDrafts}
                  onAddDraft={(item) => setNewOrderDrafts((prev) => [...prev, item])}
                  onRemoveDraft={(tempId) =>
                    setNewOrderDrafts((prev) => prev.filter((d) => d.tempId !== tempId))
                  }
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowNewOrder(false);
                  setNewOrderDrafts([]);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Sipariş Talebini Gönder', 'Submit Order Request')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* REVISION MODAL */}
      {revisionProject && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitRevision}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Numune Revizyon Talebi', 'Sample Revision Request')} ({revisionProject.code})
              </h3>
              <button
                type="button"
                onClick={() => setRevisionProject(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs">
              <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                {L('İstenen Değişiklik / Revizyon Açıklaması', 'Requested Changes / Revision Notes')}
              </label>
              <textarea
                required
                rows={3}
                value={revisionNote}
                onChange={(e) => setRevisionNote(e.target.value)}
                className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                placeholder={L(
                  'Örn: Tester yüksekliği 5mm artırılmalı, logo ışığı 4000K olmalı.',
                  'e.g. Increase tester slot height by 5mm, logo light 4000K.',
                )}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRevisionProject(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-amber-600 text-white rounded-lg hover:bg-amber-700 cursor-pointer"
              >
                {L('Revizyonu İlet', 'Submit Revision')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW SERVICE TICKET MODAL */}
      {showNewTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTicket}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Yeni Mağaza Destek / Servis Talebi', 'New Store Support / Service Ticket')}
              </h3>
              <button
                type="button"
                onClick={() => setShowNewTicket(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Mağaza / AVM Lokasyonu', 'Store / Mall Location')}
                </label>
                <input
                  required
                  value={ticketForm.storeLocation}
                  onChange={(e) =>
                    setTicketForm({ ...ticketForm, storeLocation: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L('Örn: Zorlu Center Watsons', 'e.g. Zorlu Center Watsons')}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                    {L('Sorun Türü', 'Issue Type')}
                  </label>
                  <select
                    value={ticketForm.issueType}
                    onChange={(e) =>
                      setTicketForm({
                        ...ticketForm,
                        issueType: e.target.value as typeof ticketForm.issueType,
                      })
                    }
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  >
                    <option value="pleksi_kirik">{L('Pleksi Kırığı', 'Acrylic Damage')}</option>
                    <option value="led_ariza">{L('LED / Trafo Arızası', 'LED / PSU Fault')}</option>
                    <option value="gorsel_degisim">{L('Görsel Değişimi', 'Graphic Swap')}</option>
                    <option value="mekanik_revizyon">{L('Mekanik Revizyon', 'Mechanical Revision')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                    {L('Öncelik', 'Priority')}
                  </label>
                  <select
                    value={ticketForm.priority}
                    onChange={(e) =>
                      setTicketForm({
                        ...ticketForm,
                        priority: e.target.value as 'normal' | 'acil',
                      })
                    }
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  >
                    <option value="normal">{L('Normal', 'Normal')}</option>
                    <option value="acil">{L('Acil', 'Urgent')}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Açıklama', 'Description')}
                </label>
                <textarea
                  required
                  rows={3}
                  value={ticketForm.description}
                  onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L('Arıza veya revizyon detayını paylaşın...', 'Describe the issue or revision...')}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewTicket(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Talebi Gönder', 'Submit Ticket')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
