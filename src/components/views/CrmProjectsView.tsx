import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Factory,
  FileText,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import {
  getLocalizedPriorityLabel,
  getLocalizedProductionStations,
  getLocalizedProjectStageLabel,
  getLocalizedProjectStages,
  getLocalizedSampleStatusLabel,
  getLocalizedStandType,
  getLocalizedStationLabel,
  summarizeActiveStationsLocalized,
} from '../../i18n/erpLabels';
import type { ErpDataState } from '../../hooks/useErpData';
import {
  type BrandRepPresetKey,
  getClientPermissionsForPreset,
  mapProvisioningError,
  provisionBrandRepresentativeForExistingBrand,
  saveBrandRepresentativeProfileAndContact,
  syncBrandClientUid,
  toUsernameSlug,
  validateBrandRepCredentials,
} from '../../lib/brandSync';
import {
  createAccountWithCredentials,
  db,
  handleFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { formatCurrency, formatDate } from '../../lib/format';
import {
  clearAllSampleData,
  resetAndSeedProjectsAndWorkOrders,
} from '../../lib/seedData';
import { PdfDocumentModal, type QuoteVatMode } from '../PdfDocumentModal';
import {
  type PendingAttachmentDraft,
  ProjectAttachmentsPanel,
  uploadPendingAttachments,
} from '../ProjectAttachmentsPanel';
import {
  type Brand,
  type BrandContact,
  DEFAULT_STAND_TYPES,
  deriveWorkOrderAggregate,
  generateNextProjectCode,
  generateNextWorkOrderCode,
  getWorkOrderCompletionPct,
  getWorkOrderStationProgress,
  MANUFACTURING_STATION_CODES,
  normalizeProjectStage,
  type PriorityLevel,
  type Project,
  type ProjectLineItem,
  type ProjectStage,
  type SampleStatus,
  PRODUCTION_STATIONS,
  type StandType,
  type StationCode,
  type StationStepStatus,
  WORKSPACE_ID,
} from '../../types/erp';

interface CrmProjectsViewProps {
  data: ErpDataState;
  canEdit?: boolean;
  onWorkOrderCreated: () => void;
  onNavigateToPlanning?: () => void;
}

type CrmSubTab = 'projects' | 'brands' | 'tickets';

const SAMPLE_STATUS_KEYS: SampleStatus[] = [
  'bekliyor',
  'hazirlaniyor',
  'onay_bekliyor',
  'onaylandi',
  'revizyon',
];

const LINE_ITEM_UNITS = ['Adet', 'Set', 'Kalem', 'm²', 'Hizmet'];

function createEmptyLineItem(): ProjectLineItem {
  return {
    id: `li_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: '',
    description: '',
    quantity: 1,
    unit: 'Adet',
    unitPrice: 0,
    totalPrice: 0,
  };
}

export function CrmProjectsView({
  data,
  canEdit = true,
  onWorkOrderCreated,
  onNavigateToPlanning,
}: CrmProjectsViewProps) {
  const { user, profile, isAdmin } = useAuth();
  const { lang, L } = usePreferences();
  const localizedStages = getLocalizedProjectStages(lang);
  const [subTab, setSubTab] = useState<CrmSubTab>('projects');
  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [search, setSearch] = useState('');
  const [selectedProject, setSelectedProject] = useState<Project | null>(null);
  const [designNotesDraft, setDesignNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSaved, setNotesSaved] = useState(false);
  const [drawerLineItems, setDrawerLineItems] = useState<ProjectLineItem[]>([]);
  const [drawerLinesDirty, setDrawerLinesDirty] = useState(false);
  const [savingLineItems, setSavingLineItems] = useState(false);
  const [lineItemsSaved, setLineItemsSaved] = useState(false);
  const [selectedBrand, setSelectedBrand] = useState<Brand | null>(null);
  const [editingBrand, setEditingBrand] = useState(false);
  const [editBrandBusy, setEditBrandBusy] = useState(false);
  const [editBrandForm, setEditBrandForm] = useState({
    name: '',
    category: 'Kozmetik' as Brand['category'],
    segment: '',
    storeCount: 0,
    city: 'İstanbul',
    notes: '',
  });
  const [brandContacts, setBrandContacts] = useState<BrandContact[]>([]);
  const [showNewProject, setShowNewProject] = useState(false);
  const [showNewBrand, setShowNewBrand] = useState(false);
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [quotePdfProject, setQuotePdfProject] = useState<Project | null>(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [confirmWipeAll, setConfirmWipeAll] = useState(false);
  const [resetAllBusy, setResetAllBusy] = useState(false);
  const [resetAllNotice, setResetAllNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [launchProject, setLaunchProject] = useState<Project | null>(null);
  const [launchStations, setLaunchStations] = useState<StationCode[]>([
    ...MANUFACTURING_STATION_CODES,
  ]);
  const [newProjectDrafts, setNewProjectDrafts] = useState<PendingAttachmentDraft[]>([]);

  // Inline Brand & Stand Type creation inside New Project modal
  const [showInlineNewBrand, setShowInlineNewBrand] = useState(false);
  const [inlineBrandBusy, setInlineBrandBusy] = useState(false);
  const [inlineBrandError, setInlineBrandError] = useState<string | null>(null);
  const [inlineRepUsernameDirty, setInlineRepUsernameDirty] = useState(false);
  const [inlineBrandForm, setInlineBrandForm] = useState({
    name: '',
    category: 'Kozmetik' as Brand['category'],
    storeCount: 15,
    city: 'İstanbul',
    createPortalAccount: true,
    repDisplayName: '',
    repUsername: '',
    repPassword: '',
    repPreset: 'standard' as BrandRepPresetKey,
  });
  const [showStandTypeManager, setShowStandTypeManager] = useState(false);
  const [newStandTypeName, setNewStandTypeName] = useState('');
  const [editingStandTypeIdx, setEditingStandTypeIdx] = useState<number | null>(null);
  const [editingStandTypeVal, setEditingStandTypeVal] = useState('');
  const [standTypeBusy, setStandTypeBusy] = useState(false);

  const standTypesList =
    data.companySettings?.standTypes && data.companySettings.standTypes.length > 0
      ? data.companySettings.standTypes
      : DEFAULT_STAND_TYPES;

  // New Brand & Marka Yetkilisi Form State
  const [brandForm, setBrandForm] = useState({
    name: '',
    category: 'Kozmetik' as Brand['category'],
    segment: '',
    storeCount: 25,
    city: 'İstanbul',
    notes: '',
    createPortalAccount: true,
    repDisplayName: '',
    repJobTitle: 'Marka Yetkilisi',
    repPhone: '',
    repEmail: '',
    repUsername: '',
    repPassword: '',
    repPreset: 'standard' as BrandRepPresetKey,
  });
  const [brandRepUsernameDirty, setBrandRepUsernameDirty] = useState(false);
  const [brandCreateBusy, setBrandCreateBusy] = useState(false);
  const [brandCreateError, setBrandCreateError] = useState<string | null>(null);
  const [brandNotice, setBrandNotice] = useState<string | null>(null);

  // Add Marka Yetkilisi inside Brand Detail modal
  const [showAddBrandRep, setShowAddBrandRep] = useState(false);
  const [addBrandRepBusy, setAddBrandRepBusy] = useState(false);
  const [addBrandRepError, setAddBrandRepError] = useState<string | null>(null);
  const [addBrandRepSuccess, setAddBrandRepSuccess] = useState<string | null>(null);
  const [addRepUsernameDirty, setAddRepUsernameDirty] = useState(false);
  const [syncingRepUid, setSyncingRepUid] = useState<string | null>(null);
  const [addBrandRepForm, setAddBrandRepForm] = useState({
    displayName: '',
    jobTitle: 'Marka Yetkilisi',
    phone: '',
    email: '',
    username: '',
    password: '',
    preset: 'standard' as BrandRepPresetKey,
  });

  const recentlyCreatedBrandsRef = useRef<Record<string, Brand>>({});
  const brandClientUidsFallbackRef = useRef<Record<string, string[]>>({});

  // New Project Form State
  const [projectForm, setProjectForm] = useState({
    brandId: '',
    title: '',
    standType: 'Gondol' as StandType,
    storeChain: '',
    quantity: 10,
    priority: 'normal' as PriorityLevel,
    deadline: '2026-12-20',
    designNotes: '',
  });
  const [newProjectLineItems, setNewProjectLineItems] = useState<ProjectLineItem[]>(() => [
    createEmptyLineItem(),
  ]);

  // New Service Ticket Form State
  const [ticketForm, setTicketForm] = useState({
    brandId: '',
    storeLocation: '',
    issueType: 'pleksi_kirik' as 'pleksi_kirik' | 'led_ariza' | 'gorsel_degisim' | 'mekanik_revizyon',
    description: '',
    priority: 'normal' as 'normal' | 'acil',
  });

  const liveSelectedProject = selectedProject
    ? data.projects.find((p) => p.id === selectedProject.id) || null
    : null;
  const liveSelectedBrand = selectedBrand
    ? data.brands.find((b) => b.id === selectedBrand.id) || null
    : null;
  const liveQuotePdfProject = quotePdfProject
    ? data.projects.find((p) => p.id === quotePdfProject.id) || quotePdfProject
    : null;

  useEffect(() => {
    setDesignNotesDraft(liveSelectedProject?.designNotes || '');
    setNotesSaved(false);
    setDrawerLineItems(
      (liveSelectedProject?.lineItems || []).map((it) => ({ ...it })),
    );
    setDrawerLinesDirty(false);
    setLineItemsSaved(false);
  }, [liveSelectedProject?.id]);

  const liveLineItemsKey = JSON.stringify(liveSelectedProject?.lineItems || []);
  useEffect(() => {
    if (!liveSelectedProject || drawerLinesDirty) return;
    setDrawerLineItems(
      (liveSelectedProject.lineItems || []).map((it) => ({ ...it })),
    );
  }, [liveSelectedProject?.id, liveLineItemsKey, drawerLinesDirty]);

  const filteredProjects = data.projects.filter(
    (p) =>
      p.title.toLowerCase().includes(search.toLowerCase()) ||
      p.brandName.toLowerCase().includes(search.toLowerCase()) ||
      p.code.toLowerCase().includes(search.toLowerCase()),
  );

  const openBrandDetail = async (brand: Brand) => {
    setSelectedBrand(brand);
    setEditingBrand(false);
    setShowAddBrandRep(false);
    setAddBrandRepError(null);
    setAddBrandRepSuccess(null);
    setAddRepUsernameDirty(false);
    setAddBrandRepForm({
      displayName: '',
      jobTitle: 'Marka Yetkilisi',
      phone: '',
      email: '',
      username: '',
      password: '',
      preset: 'standard',
    });
    setEditBrandForm({
      name: brand.name,
      category: brand.category,
      segment: brand.segment || '',
      storeCount: brand.storeCount || 0,
      city: brand.city || 'İstanbul',
      notes: brand.notes || '',
    });
    try {
      const snap = await getDocs(collection(db, 'brands', brand.id, 'contacts'));
      setBrandContacts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as BrandContact)));
    } catch {
      setBrandContacts([]);
    }
  };

  const handleAddBrandRepToExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin || !liveSelectedBrand) return;
    setAddBrandRepError(null);
    setAddBrandRepSuccess(null);

    const check = validateBrandRepCredentials({
      displayName: addBrandRepForm.displayName,
      username: addBrandRepForm.username,
      password: addBrandRepForm.password,
    });
    if (check.error) {
      setAddBrandRepError(check.error);
      return;
    }

    if (
      data.teamUsers.some(
        (u) => (u.username || '').trim().toLowerCase() === check.cleanUsername,
      )
    ) {
      setAddBrandRepError(
        L('Bu kullanıcı adı sistemde zaten kayıtlı.', 'This username is already registered.'),
      );
      return;
    }

    setAddBrandRepBusy(true);
    try {
      const newUid = await provisionBrandRepresentativeForExistingBrand({
        brandId: liveSelectedBrand.id,
        brandName: liveSelectedBrand.name,
        displayName: addBrandRepForm.displayName,
        username: check.cleanUsername,
        password: addBrandRepForm.password,
        jobTitle: addBrandRepForm.jobTitle,
        phone: addBrandRepForm.phone,
        contactEmail: addBrandRepForm.email,
        clientPermissions: getClientPermissionsForPreset(addBrandRepForm.preset),
        createdByUid: user.uid,
        projects: data.projects,
        workOrders: data.workOrders,
        serviceTickets: data.serviceTickets,
        dispatchLots: data.dispatchLots,
        shipmentRoutes: data.shipmentRoutes,
      });

      brandClientUidsFallbackRef.current[liveSelectedBrand.id] = Array.from(
        new Set([...(liveSelectedBrand.clientUids || []), newUid]),
      );

      const snap = await getDocs(collection(db, 'brands', liveSelectedBrand.id, 'contacts'));
      setBrandContacts(snap.docs.map((d) => ({ id: d.id, ...d.data() } as BrandContact)));

      setAddBrandRepSuccess(
        L(
          `${addBrandRepForm.displayName.trim()} (@${check.cleanUsername}) marka yetkilisi olarak tanımlandı ve marka siparişlerine bağlandı.`,
          `${addBrandRepForm.displayName.trim()} (@${check.cleanUsername}) has been registered as brand representative and linked to brand orders.`,
        ),
      );
      setAddBrandRepForm({
        displayName: '',
        jobTitle: 'Marka Yetkilisi',
        phone: '',
        email: '',
        username: '',
        password: '',
        preset: 'standard',
      });
      setAddRepUsernameDirty(false);
      setShowAddBrandRep(false);
    } catch (err) {
      setAddBrandRepError(mapProvisioningError(err));
    } finally {
      setAddBrandRepBusy(false);
    }
  };

  const handleSaveBrandEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEdit || !liveSelectedBrand || !editBrandForm.name.trim()) return;
    setEditBrandBusy(true);
    try {
      const updated = {
        name: editBrandForm.name.trim().slice(0, 120),
        category: editBrandForm.category,
        segment: editBrandForm.segment.trim().slice(0, 80),
        storeCount: Math.max(0, Number(editBrandForm.storeCount) || 0),
        city: editBrandForm.city.trim().slice(0, 80),
        notes: editBrandForm.notes.trim().slice(0, 1000),
      };
      await updateDoc(doc(db, 'brands', liveSelectedBrand.id), {
        ...updated,
        updatedAt: serverTimestamp(),
      });
      setSelectedBrand({ ...liveSelectedBrand, ...updated });
      setEditingBrand(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `brands/${liveSelectedBrand.id}`);
    } finally {
      setEditBrandBusy(false);
    }
  };

  const handleCreateInlineBrand = async () => {
    if (!user || !canEdit) return;
    const cleanBrandName = inlineBrandForm.name.trim();
    if (!cleanBrandName) {
      setInlineBrandError(L('Marka adı zorunludur.', 'Brand name is required.'));
      return;
    }
    setInlineBrandError(null);

    const wantsPortalAccount = isAdmin && inlineBrandForm.createPortalAccount;
    let cleanUsername = '';
    let loginEmail = '';
    if (wantsPortalAccount) {
      const check = validateBrandRepCredentials({
        displayName: inlineBrandForm.repDisplayName,
        username: inlineBrandForm.repUsername,
        password: inlineBrandForm.repPassword,
      });
      if (check.error) {
        setInlineBrandError(check.error);
        return;
      }
      if (
        data.teamUsers.some(
          (u) => (u.username || '').trim().toLowerCase() === check.cleanUsername,
        )
      ) {
        setInlineBrandError(
          L('Bu kullanıcı adı sistemde zaten kayıtlı.', 'This username is already registered.'),
        );
        return;
      }
      cleanUsername = check.cleanUsername;
      loginEmail = check.loginEmail;
    }

    const id = `brand_${Date.now()}`;
    setInlineBrandBusy(true);
    try {
      let repUid = '';
      if (wantsPortalAccount) {
        repUid = await createAccountWithCredentials(loginEmail, inlineBrandForm.repPassword);
      }

      const clientUids = repUid ? [repUid] : [];
      const brandPayload: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> = {
        name: cleanBrandName.slice(0, 120),
        category: inlineBrandForm.category,
        segment: '',
        storeCount: Math.max(0, Number(inlineBrandForm.storeCount) || 0),
        city: inlineBrandForm.city.trim().slice(0, 80) || 'İstanbul',
        satisfactionScore: 5,
        notes: '',
        clientUids,
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
      };

      await setDoc(doc(db, 'brands', id), {
        ...brandPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      recentlyCreatedBrandsRef.current[id] = { id, ...brandPayload };
      brandClientUidsFallbackRef.current[id] = clientUids;

      if (wantsPortalAccount && repUid) {
        await saveBrandRepresentativeProfileAndContact({
          brandId: id,
          brandName: cleanBrandName,
          repUid,
          displayName: inlineBrandForm.repDisplayName,
          username: cleanUsername,
          loginEmail,
          jobTitle: 'Marka Yetkilisi',
          clientPermissions: getClientPermissionsForPreset(inlineBrandForm.repPreset),
          createdByUid: user.uid,
        });
      }

      setProjectForm((f) => ({ ...f, brandId: id }));
      setInlineBrandForm({
        name: '',
        category: 'Kozmetik',
        storeCount: 15,
        city: 'İstanbul',
        createPortalAccount: true,
        repDisplayName: '',
        repUsername: '',
        repPassword: '',
        repPreset: 'standard',
      });
      setInlineRepUsernameDirty(false);
      setShowInlineNewBrand(false);
    } catch (err) {
      setInlineBrandError(mapProvisioningError(err));
    } finally {
      setInlineBrandBusy(false);
    }
  };

  const persistStandTypes = async (nextList: string[], autoSelect?: string) => {
    if (!user || !canEdit) return;
    const cleaned = Array.from(
      new Set(nextList.map((s) => s.trim().slice(0, 80)).filter(Boolean)),
    ).slice(0, 50);
    if (cleaned.length === 0) return;
    setStandTypeBusy(true);
    try {
      if (data.companySettings) {
        await updateDoc(doc(db, 'companySettings', 'main'), {
          standTypes: cleaned,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'companySettings', 'main'), {
          companyName: 'Cross Yapı Tasarım Stand Hizmetleri İnş. ve Mob. San. Tic. Ltd. Şti.',
          address: 'Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul',
          phone: '+90 212 283 17 07',
          email: 'info@crossyapi.com',
          website: 'https://crossyapi.com',
          taxOffice: 'Esenyurt V.D.',
          standTypes: cleaned,
          workspaceId: WORKSPACE_ID,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
      if (autoSelect) {
        setProjectForm((f) => ({ ...f, standType: autoSelect }));
      } else if (!cleaned.includes(projectForm.standType)) {
        setProjectForm((f) => ({ ...f, standType: cleaned[0] }));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'companySettings/main');
    } finally {
      setStandTypeBusy(false);
    }
  };

  const handleCreateBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanBrandName = brandForm.name.trim();
    if (!cleanBrandName) {
      setBrandCreateError(L('Marka adı zorunludur.', 'Brand name is required.'));
      return;
    }
    setBrandCreateError(null);

    const wantsPortalAccount = isAdmin && brandForm.createPortalAccount;
    let cleanUsername = '';
    let loginEmail = '';
    if (wantsPortalAccount) {
      const check = validateBrandRepCredentials({
        displayName: brandForm.repDisplayName,
        username: brandForm.repUsername,
        password: brandForm.repPassword,
      });
      if (check.error) {
        setBrandCreateError(check.error);
        return;
      }
      if (
        data.teamUsers.some(
          (u) => (u.username || '').trim().toLowerCase() === check.cleanUsername,
        )
      ) {
        setBrandCreateError(
          L('Bu kullanıcı adı sistemde zaten kayıtlı.', 'This username is already registered.'),
        );
        return;
      }
      cleanUsername = check.cleanUsername;
      loginEmail = check.loginEmail;
    }

    const id = `brand_${Date.now()}`;
    setBrandCreateBusy(true);
    try {
      let repUid = '';
      if (wantsPortalAccount) {
        repUid = await createAccountWithCredentials(loginEmail, brandForm.repPassword);
      }

      const clientUids = repUid ? [repUid] : [];
      const brandPayload: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> = {
        name: cleanBrandName.slice(0, 120),
        category: brandForm.category,
        segment: brandForm.segment.trim().slice(0, 80),
        storeCount: Number(brandForm.storeCount) || 0,
        city: brandForm.city.trim().slice(0, 80) || 'İstanbul',
        satisfactionScore: 5,
        notes: brandForm.notes.trim().slice(0, 1000),
        clientUids,
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
      };

      await setDoc(doc(db, 'brands', id), {
        ...brandPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      recentlyCreatedBrandsRef.current[id] = { id, ...brandPayload };
      brandClientUidsFallbackRef.current[id] = clientUids;

      if (wantsPortalAccount && repUid) {
        await saveBrandRepresentativeProfileAndContact({
          brandId: id,
          brandName: cleanBrandName,
          repUid,
          displayName: brandForm.repDisplayName,
          username: cleanUsername,
          loginEmail,
          jobTitle: brandForm.repJobTitle,
          phone: brandForm.repPhone,
          contactEmail: brandForm.repEmail,
          clientPermissions: getClientPermissionsForPreset(brandForm.repPreset),
          createdByUid: user.uid,
        });
      } else if (brandForm.repDisplayName.trim()) {
        const contactId = `cnt_${Date.now()}`;
        await setDoc(doc(db, 'brands', id, 'contacts', contactId), {
          brandId: id,
          fullName: brandForm.repDisplayName.trim().slice(0, 100),
          title: (brandForm.repJobTitle.trim() || 'Marka Yetkilisi').slice(0, 80),
          email: brandForm.repEmail.trim().slice(0, 160),
          phone: brandForm.repPhone.trim().slice(0, 40),
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setBrandNotice(
        wantsPortalAccount
          ? L(
              `${cleanBrandName} markası ve @${cleanUsername} marka yetkilisi portal hesabı oluşturuldu.`,
              `Brand ${cleanBrandName} and brand representative portal account @${cleanUsername} created.`,
            )
          : L(`${cleanBrandName} markası kaydedildi.`, `Brand ${cleanBrandName} saved.`),
      );
      setBrandForm({
        name: '',
        category: 'Kozmetik',
        segment: '',
        storeCount: 25,
        city: 'İstanbul',
        notes: '',
        createPortalAccount: true,
        repDisplayName: '',
        repJobTitle: 'Marka Yetkilisi',
        repPhone: '',
        repEmail: '',
        repUsername: '',
        repPassword: '',
        repPreset: 'standard',
      });
      setBrandRepUsernameDirty(false);
      setShowNewBrand(false);
    } catch (err) {
      setBrandCreateError(mapProvisioningError(err));
    } finally {
      setBrandCreateBusy(false);
    }
  };

  const sanitizeLineItems = useCallback(
    (items: ProjectLineItem[], fallbackTitle?: string): ProjectLineItem[] =>
      items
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
            id: it.id || `li_${Date.now()}_${idx}`,
            name: (it.name.trim() || fallbackTitle || `Kalem #${idx + 1}`).slice(0, 140),
            description: (it.description || '').trim().slice(0, 240),
            quantity: qty,
            unit: (it.unit || 'Adet').trim().slice(0, 30) || 'Adet',
            unitPrice,
            totalPrice: Math.round(qty * unitPrice * 100) / 100,
          };
        }),
    [],
  );

  const newProjectQuoteTotal = newProjectLineItems.reduce(
    (sum, it) => sum + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0),
    0,
  );

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !canEdit || !projectForm.brandId || !projectForm.title.trim()) return;
    const brand =
      data.brands.find((b) => b.id === projectForm.brandId) ||
      recentlyCreatedBrandsRef.current[projectForm.brandId];
    if (!brand) return;
    const effectiveClientUids = Array.from(
      new Set([
        ...(brand.clientUids || []),
        ...(brandClientUidsFallbackRef.current[brand.id] || []),
      ]),
    );
    const id = `prj_${Date.now()}`;
    const code = generateNextProjectCode(data.projects);
    const cleanLineItems = sanitizeLineItems(newProjectLineItems, projectForm.title.trim());
    const totalQuoteAmount = Math.round(
      cleanLineItems.reduce((sum, it) => sum + it.totalPrice, 0),
    );
    try {
      await setDoc(doc(db, 'projects', id), {
        code,
        brandId: brand.id,
        brandName: brand.name,
        title: projectForm.title.trim().slice(0, 160),
        standType: projectForm.standType,
        storeChain: projectForm.storeChain.trim().slice(0, 120),
        quantity: Math.max(1, Number(projectForm.quantity) || 1),
        stage: 'teklif',
        priority: projectForm.priority,
        deadline: projectForm.deadline,
        estimatedCost: 0,
        quoteAmount: totalQuoteAmount,
        quoteVatMode: 'add_vat',
        sampleStatus: 'bekliyor',
        designNotes: projectForm.designNotes.trim().slice(0, 1000),
        bomItems: [],
        lineItems: cleanLineItems,
        clientUids: effectiveClientUids,
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (newProjectDrafts.length > 0) {
        await uploadPendingAttachments({
          projectId: id,
          brandId: brand.id,
          clientUids: effectiveClientUids,
          items: newProjectDrafts,
          userId: user.uid,
          uploaderName: profile?.displayName || user.email || 'Yönetici',
          uploaderType: 'internal',
        });
      }
      setNewProjectDrafts([]);
      setNewProjectLineItems([createEmptyLineItem()]);
      setProjectForm((f) => ({
        ...f,
        title: '',
        storeChain: '',
        designNotes: '',
      }));
      setShowNewProject(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `projects/${id}`);
    }
  };

  const handleSaveDesignNotes = async (project: Project) => {
    if (!canEdit) return;
    const trimmed = designNotesDraft.trim().slice(0, 1000);
    setSavingNotes(true);
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        designNotes: trimmed,
        updatedAt: serverTimestamp(),
      });
      setSelectedProject({ ...project, designNotes: trimmed });
      setNotesSaved(true);
      setTimeout(() => setNotesSaved(false), 3000);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
    } finally {
      setSavingNotes(false);
    }
  };

  const handleUpdateProjectStage = async (project: Project, stage: ProjectStage) => {
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        stage,
        updatedAt: serverTimestamp(),
      });
      if (selectedProject?.id === project.id) {
        setSelectedProject({ ...project, stage });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
    }
  };

  const handleSendToProductionPlanning = async (project: Project) => {
    if (!canEdit) return;
    setBusyId(project.id);
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        stage: 'planlama',
        sampleStatus: 'onaylandi',
        updatedAt: serverTimestamp(),
      });
      if (selectedProject?.id === project.id) {
        setSelectedProject({ ...project, stage: 'planlama', sampleStatus: 'onaylandi' });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateSampleStatus = async (project: Project, sampleStatus: SampleStatus) => {
    try {
      await updateDoc(doc(db, 'projects', project.id), {
        sampleStatus,
        designNotes: designNotesDraft.trim().slice(0, 1000),
        updatedAt: serverTimestamp(),
      });
      if (selectedProject?.id === project.id) {
        setSelectedProject({ ...project, sampleStatus, designNotes: designNotesDraft.trim().slice(0, 1000) });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
    }
  };

  const handleSaveLineItems = useCallback(
    async (project: Project, itemsOverride?: ProjectLineItem[]) => {
      if (!canEdit) return;
      const cleanItems = sanitizeLineItems(itemsOverride ?? drawerLineItems, project.title);
      const nextQuoteAmount = Math.round(
        cleanItems.reduce((sum, item) => sum + item.totalPrice, 0),
      );
      setSavingLineItems(true);
      try {
        await updateDoc(doc(db, 'projects', project.id), {
          lineItems: cleanItems,
          quoteAmount: nextQuoteAmount,
          updatedAt: serverTimestamp(),
        });
        setDrawerLineItems(cleanItems);
        setDrawerLinesDirty(false);
        setSelectedProject((prev) =>
          prev && prev.id === project.id
            ? { ...prev, lineItems: cleanItems, quoteAmount: nextQuoteAmount }
            : prev,
        );
        setLineItemsSaved(true);
        setTimeout(() => setLineItemsSaved(false), 3000);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `projects/${project.id}`);
      } finally {
        setSavingLineItems(false);
      }
    },
    [canEdit, drawerLineItems, sanitizeLineItems],
  );

  useEffect(() => {
    if (
      !drawerLinesDirty ||
      !liveSelectedProject ||
      !canEdit ||
      (!isAdmin && liveSelectedProject.stage === 'tamamlandi')
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      void handleSaveLineItems(liveSelectedProject);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [drawerLinesDirty, liveSelectedProject, canEdit, isAdmin, handleSaveLineItems]);

  const handleCloseProjectDrawer = async () => {
    if (
      drawerLinesDirty &&
      liveSelectedProject &&
      canEdit &&
      (isAdmin || liveSelectedProject.stage !== 'tamamlandi')
    ) {
      await handleSaveLineItems(liveSelectedProject);
    }
    setSelectedProject(null);
  };

  const openLaunchWorkOrderModal = (project: Project) => {
    setLaunchStations([...MANUFACTURING_STATION_CODES]);
    setLaunchProject(project);
  };

  const handleLaunchWorkOrder = async (project: Project, selectedStations: StationCode[]) => {
    if (!user || !canEdit || selectedStations.length === 0) return;
    setBusyId(project.id);
    const woId = `wo_${Date.now()}`;
    const woCode = generateNextWorkOrderCode(data.workOrders);
    const brand = data.brands.find((b) => b.id === project.brandId);
    const mergedClientUids = Array.from(
      new Set([...(brand?.clientUids || []), ...(project.clientUids || [])]),
    );

    const stationProgress: Record<StationCode, StationStepStatus> = {
      ahsap_cnc: 'pasif',
      metal_cnc: 'pasif',
      pleksi: 'pasif',
      baski: 'pasif',
      elektrik: 'pasif',
      boyahane: 'pasif',
      kalite: 'pasif',
      sevkiyat: 'pasif',
    };
    for (const code of selectedStations) {
      stationProgress[code] = 'bekliyor';
    }
    const agg = deriveWorkOrderAggregate(stationProgress);
    const teamLabel =
      selectedStations.length > 1
        ? `Eş Zamanlı (${selectedStations.length} İstasyon)`
        : `${getLocalizedStationLabel(selectedStations[0], lang)} Ekibi`;

    const summaryText =
      project.designNotes?.trim() ||
      [project.standType, `${project.quantity} adet`, project.storeChain].filter(Boolean).join(' · ');

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'workOrders', woId), {
        code: woCode,
        projectId: project.id,
        projectTitle: project.title.slice(0, 160),
        brandId: project.brandId,
        brandName: project.brandName.slice(0, 120),
        standType: project.standType,
        quantity: project.quantity,
        currentStation: agg.currentStation,
        stationStatus: agg.stationStatus,
        completedStations: agg.completedStations,
        stationProgress,
        priority: project.priority,
        deadline: project.deadline,
        assignedTeam: teamLabel.slice(0, 100),
        specsSummary: summaryText.slice(0, 500),
        wastageNotes: '',
        clientUids: mergedClientUids,
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (project.stage !== 'uretim') {
        batch.update(doc(db, 'projects', project.id), {
          stage: 'uretim',
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      setLaunchProject(null);
      setSelectedProject(null);
      onWorkOrderCreated();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `workOrders/${woId}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !ticketForm.brandId || !ticketForm.storeLocation.trim()) return;
    const brand = data.brands.find((b) => b.id === ticketForm.brandId);
    if (!brand) return;
    const id = `tkt_${Date.now()}`;
    try {
      await setDoc(doc(db, 'serviceTickets', id), {
        brandId: brand.id,
        brandName: brand.name,
        storeLocation: ticketForm.storeLocation.trim().slice(0, 140),
        issueType: ticketForm.issueType,
        description: ticketForm.description.trim().slice(0, 600),
        priority: ticketForm.priority,
        status: 'acik',
        assignedTech: 'Atama Bekliyor',
        clientUids: brand.clientUids || [],
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setTicketForm({ brandId: '', storeLocation: '', issueType: 'pleksi_kirik', description: '', priority: 'normal' });
      setShowNewTicket(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `serviceTickets/${id}`);
    }
  };

  const handleUpdateTicketStatus = async (ticketId: string, status: 'acik' | 'ekip_atandi' | 'cozuldu') => {
    try {
      await updateDoc(doc(db, 'serviceTickets', ticketId), {
        status,
        assignedTech: status === 'ekip_atandi' ? 'Serkan Usta (Saha)' : status === 'cozuldu' ? 'Tamamlandı' : 'Atama Bekliyor',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `serviceTickets/${ticketId}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Segmented Sub-navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('projects')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'projects'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {L(`Proje & Teklif Hattı (${data.projects.length})`, `Projects & Quotes (${data.projects.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('brands')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'brands'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {L(`Kozmetik Markalar (${data.brands.length})`, `Cosmetic Brands (${data.brands.length})`)}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('tickets')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              subTab === 'tickets'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {L(`Mağaza Destek & Revizyon (${data.serviceTickets.length})`, `Store Support & Revisions (${data.serviceTickets.length})`)}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subTab === 'projects' && (
            <>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={L('Proje, marka veya kod ara...', 'Search project, brand or code...')}
                  className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 w-56"
                />
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800/80 rounded-lg">
                <button
                  type="button"
                  onClick={() => setViewMode('kanban')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    viewMode === 'kanban'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {L('Pano', 'Board')}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('table')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    viewMode === 'table'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {L('Liste', 'Table')}
                </button>
              </div>
              {isAdmin && (
                <>
                  {confirmWipeAll ? (
                    <div className="inline-flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={resetAllBusy}
                        onClick={async () => {
                          if (!user) return;
                          setResetAllBusy(true);
                          setResetAllNotice(null);
                          try {
                            const res = await clearAllSampleData({
                              clearVehicles: false,
                              clearCatalogAndHr: true,
                            });
                            setConfirmWipeAll(false);
                            setSelectedProject(null);
                            setSelectedBrand(null);
                            setResetAllNotice(
                              L(
                                `Temiz başlangıç hazır: ${res.deletedTotal} örnek kayıt silindi (${data.vehicles.length} filo aracı korundu). Şimdi "Yeni Proje / Teklif" ile tek test teklifinizi oluşturabilirsiniz.`,
                                `Clean slate ready: ${res.deletedTotal} records deleted (${data.vehicles.length} fleet vehicles preserved). You can now create your project/quote.`,
                              ),
                            );
                          } catch (err) {
                            setResetAllNotice(
                              err instanceof Error
                                ? err.message
                                : L('Veriler silinirken hata oluştu.', 'Failed to delete data.'),
                            );
                          } finally {
                            setResetAllBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>
                          {resetAllBusy
                            ? L('Siliniyor...', 'Deleting...')
                            : L('Filoyu Koru · Tüm Verileri Sil', 'Keep Fleet · Clear All Data')}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={resetAllBusy}
                        onClick={async () => {
                          if (!user) return;
                          setResetAllBusy(true);
                          setResetAllNotice(null);
                          try {
                            const res = await clearAllSampleData({
                              clearVehicles: true,
                              clearCatalogAndHr: true,
                            });
                            setConfirmWipeAll(false);
                            setSelectedProject(null);
                            setSelectedBrand(null);
                            setResetAllNotice(
                              L(
                                `Tüm çalışma alanı tamamen boşaltıldı (${res.deletedTotal} kayıt silindi). Şimdi ilk markanızı ve teklifinizi oluşturabilirsiniz.`,
                                `Workspace completely cleared (${res.deletedTotal} records deleted). You can now create your first brand and quote.`,
                              ),
                            );
                          } catch (err) {
                            setResetAllNotice(
                              err instanceof Error
                                ? err.message
                                : L('Veriler silinirken hata oluştu.', 'Failed to delete data.'),
                            );
                          } finally {
                            setResetAllBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-red-800 hover:bg-red-900 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <span>{L('Filo Dahil Her Şeyi Sil', 'Delete All Incl. Fleet')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={resetAllBusy}
                        onClick={() => setConfirmWipeAll(false)}
                        className="px-2.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        {L('Vazgeç', 'Cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={resetAllBusy}
                      onClick={() => {
                        setConfirmResetAll(false);
                        setConfirmWipeAll(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-950/80 text-red-900 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{L('Tüm Verileri Sil', 'Clear All Data')}</span>
                    </button>
                  )}

                  {confirmResetAll ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={resetAllBusy}
                        onClick={async () => {
                          if (!user) return;
                          setResetAllBusy(true);
                          setResetAllNotice(null);
                          try {
                            const res = await resetAndSeedProjectsAndWorkOrders(user.uid);
                            setConfirmResetAll(false);
                            setResetAllNotice(
                              L(
                                `${res.deletedProjects} proje ve ${res.deletedWorkOrders} iş emri sıfırlandı; 20 örnek proje ile 25 örnek iş emri yüklendi.`,
                                `${res.deletedProjects} projects & ${res.deletedWorkOrders} work orders reset; 20 sample projects & 25 work orders loaded.`,
                              ),
                            );
                          } catch (err) {
                            setResetAllNotice(
                              err instanceof Error
                                ? err.message
                                : L('Örnek projeler ve iş emirleri sıfırlanırken hata oluştu.', 'Failed to reset sample projects & work orders.'),
                            );
                          } finally {
                            setResetAllBusy(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>
                          {resetAllBusy
                            ? L('Sıfırlanıyor...', 'Resetting...')
                            : L(`Onayla (${data.projects.length}P/${data.workOrders.length}İ Sil)`, `Confirm (Clear ${data.projects.length}P/${data.workOrders.length}W)`)}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={resetAllBusy}
                        onClick={() => setConfirmResetAll(false)}
                        className="px-2.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                      >
                        {L('Vazgeç', 'Cancel')}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={resetAllBusy}
                      onClick={() => {
                        setConfirmWipeAll(false);
                        setConfirmResetAll(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-950/80 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{L('Örnek Proje & İşleri Sıfırla', 'Reset Sample Data')}</span>
                    </button>
                  )}
                </>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => {
                    if (data.brands.length > 0 && !projectForm.brandId) {
                      setProjectForm((f) => ({ ...f, brandId: data.brands[0].id }));
                    }
                    setShowNewProject(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{L('Yeni Proje / Teklif', 'New Project / Quote')}</span>
                </button>
              )}
            </>
          )}

          {subTab === 'brands' && canEdit && (
            <button
              type="button"
              onClick={() => {
                setBrandCreateError(null);
                setShowNewBrand(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L('Yeni Marka Ekle', 'Add New Brand')}</span>
            </button>
          )}

          {subTab === 'tickets' && canEdit && (
            <button
              type="button"
              onClick={() => {
                if (data.brands.length > 0 && !ticketForm.brandId) {
                  setTicketForm((f) => ({ ...f, brandId: data.brands[0].id }));
                }
                setShowNewTicket(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L('Yeni Servis Talebi', 'New Service Ticket')}</span>
            </button>
          )}
        </div>
      </div>

      {resetAllNotice && subTab === 'projects' && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{resetAllNotice}</span>
          <button
            type="button"
            onClick={() => setResetAllNotice(null)}
            className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-emerald-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {brandNotice && subTab === 'brands' && (
        <div className="px-4 py-2.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{brandNotice}</span>
          <button
            type="button"
            onClick={() => setBrandNotice(null)}
            className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-emerald-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* PROJECTS KANBAN OR TABLE */}
      {subTab === 'projects' && viewMode === 'kanban' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5 gap-4">
          {localizedStages.map((stage) => {
            const stageProjects = filteredProjects.filter(
              (p) => normalizeProjectStage(p.stage) === stage.id,
            );
            return (
              <div key={stage.id} className="bg-slate-100/80 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-3 flex flex-col min-h-[340px]">
                <div className="flex items-center justify-between px-1 pb-3 border-b border-slate-200/80 dark:border-slate-800">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">{stage.label}</span>
                  <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    {stageProjects.length}
                  </span>
                </div>
                <div className="mt-3 space-y-2.5 flex-1">
                  {stageProjects.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
                      {L('Kayıt yok', 'No records')}
                    </div>
                  ) : (
                    stageProjects.map((p) => {
                      const linkedOrders = data.workOrders.filter((w) => w.projectId === p.id);
                      const hasIssue = linkedOrders.some(
                        (w) =>
                          w.stationStatus === 'sorun_var' ||
                          Object.values(getWorkOrderStationProgress(w)).includes('sorun_var'),
                      );
                      const avgPct =
                        linkedOrders.length > 0
                          ? Math.round(
                              linkedOrders.reduce((s, w) => s + getWorkOrderCompletionPct(w), 0) /
                                linkedOrders.length,
                            )
                          : null;
                      const primaryOrder = linkedOrders[0];

                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setSelectedProject(p)}
                          className="w-full text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600 rounded-lg p-3.5 transition-colors cursor-pointer space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono text-slate-600 dark:text-slate-300">{p.code}</span>
                            <span
                              className={`font-medium ${
                                p.priority === 'acil'
                                  ? 'text-red-600 dark:text-red-400'
                                  : p.priority === 'yuksek'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {getLocalizedPriorityLabel(p.priority, lang)}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                            {p.brandName} · {p.title}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {getLocalizedStandType(p.standType, lang)} ·{' '}
                            <span className="tabular-nums">
                              {p.quantity} {L('adet', 'pcs')}
                            </span>
                          </div>
                          {primaryOrder && (
                            <div
                              className={`text-[11px] tabular-nums truncate ${
                                hasIssue ? 'text-red-600 dark:text-red-400 font-medium' : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {primaryOrder.code} · %{avgPct} ·{' '}
                              {hasIssue
                                ? L('Sorun Bildirimi', 'Issue Reported')
                                : primaryOrder.currentStation === 'tamamlandi'
                                  ? L('Tamamlandı', 'Completed')
                                  : summarizeActiveStationsLocalized(primaryOrder, lang)}
                            </div>
                          )}
                          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] tabular-nums">
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {formatCurrency(p.quoteAmount)}
                            </span>
                            <span className="text-slate-500 dark:text-slate-400">{formatDate(p.deadline)}</span>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {subTab === 'projects' && viewMode === 'table' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Kod', 'Code')}</th>
                <th className="py-3 px-4 font-medium">{L('Marka & Proje', 'Brand & Project')}</th>
                <th className="py-3 px-4 font-medium">{L('Stand Tipi', 'Display Type')}</th>
                <th className="py-3 px-4 font-medium">{L('Aşama', 'Stage')}</th>
                <th className="py-3 px-4 font-medium">{L('Numune', 'Sample')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Adet', 'Qty')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Teklif Tutarı', 'Quote Amount')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Termin', 'Deadline')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Teklif Formu', 'Quote Form')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {filteredProjects.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => setSelectedProject(p)}
                  className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                >
                  <td className="py-3 px-4 font-mono text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">{p.code}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{p.brandName} · {p.title}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{p.storeChain || '-'}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {getLocalizedStandType(p.standType, lang)}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {getLocalizedProjectStageLabel(normalizeProjectStage(p.stage), lang)}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {getLocalizedSampleStatusLabel(p.sampleStatus, lang)}
                  </td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-800 dark:text-slate-200">{p.quantity}</td>
                  <td className="py-3 px-4 text-right font-mono text-xs tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {formatCurrency(p.quoteAmount)}
                  </td>
                  <td className="py-3 px-4 text-right text-xs tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {formatDate(p.deadline)}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setQuotePdfProject(p);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5" />
                      <span>{L('Teklif PDF', 'Quote PDF')}</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* BRANDS DIRECTORY */}
      {subTab === 'brands' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {data.brands.map((b) => {
            const brandProjects = data.projects.filter((p) => p.brandId === b.id);
            const brandTotal = brandProjects.reduce((sum, p) => sum + (p.quoteAmount || 0), 0);
            const brandReps = data.teamUsers.filter(
              (u) =>
                (u.userType === 'external_client' || u.role === 'musteri') &&
                u.brandId === b.id &&
                u.active !== false,
            );
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => openBrandDetail(b)}
                className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600 rounded-xl p-5 transition-colors cursor-pointer space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-base font-semibold text-slate-900 dark:text-slate-100">{b.name}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {b.category} · {b.segment || L('Kozmetik Teşhir', 'Cosmetic Display')}
                    </div>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                    {b.satisfactionScore.toFixed(1)} / 5.0
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                  {b.notes || L('Kurumsal proje ortağı.', 'Enterprise project partner.')}
                </p>
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  <span>
                    {b.storeCount} {L('mağaza', 'stores')} ·{' '}
                    <span className={brandReps.length > 0 ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-amber-700 dark:text-amber-400'}>
                      {brandReps.length > 0
                        ? L(`${brandReps.length} marka yetkilisi`, `${brandReps.length} brand reps`)
                        : L('Yetkili yok', 'No rep')}
                    </span>
                  </span>
                  <span>
                    {brandProjects.length} {L('proje', 'projects')} · {formatCurrency(brandTotal)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* AFTER-SALES SERVICE TICKETS */}
      {subTab === 'tickets' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Marka & Mağaza', 'Brand & Store')}</th>
                <th className="py-3 px-4 font-medium">{L('Talep Türü', 'Issue Type')}</th>
                <th className="py-3 px-4 font-medium">{L('Açıklama', 'Description')}</th>
                <th className="py-3 px-4 font-medium">{L('Sorumlu', 'Assigned To')}</th>
                <th className="py-3 px-4 font-medium">{L('Durum', 'Status')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('İşlem', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {data.serviceTickets.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60">
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{t.brandName}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400">{t.storeLocation}</div>
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {t.issueType === 'pleksi_kirik'
                      ? L('Pleksi Kırığı / Yenileme', 'Acrylic Break / Replacement')
                      : t.issueType === 'led_ariza'
                        ? L('LED / Trafo Arızası', 'LED / Driver Fault')
                        : t.issueType === 'gorsel_degisim'
                          ? L('Kampanya Görsel Değişimi', 'Campaign Graphic Change')
                          : L('Mekanik Revizyon', 'Mechanical Revision')}
                  </td>
                  <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 max-w-sm">{t.description}</td>
                  <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">{t.assignedTech || '-'}</td>
                  <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        t.status === 'cozuldu'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : t.status === 'ekip_atandi'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {t.status === 'cozuldu'
                        ? L('Çözüldü', 'Resolved')
                        : t.status === 'ekip_atandi'
                          ? L('Ekip Atandı', 'Team Assigned')
                          : L('Açık Talep', 'Open Ticket')}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    {canEdit && t.status === 'acik' && (
                      <button
                        type="button"
                        onClick={() => handleUpdateTicketStatus(t.id, 'ekip_atandi')}
                        className="px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                      >
                        {L('Ekip Ata', 'Assign Team')}
                      </button>
                    )}
                    {canEdit && t.status === 'ekip_atandi' && (
                      <button
                        type="button"
                        onClick={() => handleUpdateTicketStatus(t.id, 'cozuldu')}
                        className="px-2.5 py-1 text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white rounded-md cursor-pointer"
                      >
                        {L('Çözüldü İşaretle', 'Mark Resolved')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* PROJECT DETAIL SLIDE-OVER DRAWER (Design Specs, Prototype Approval, BOM & WorkOrder Launch) */}
      {liveSelectedProject && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex justify-end">
          <div className="w-full max-w-2xl bg-white dark:bg-slate-900 h-full overflow-y-auto border-l border-slate-200 dark:border-slate-800 p-6 space-y-6">
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <div className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {liveSelectedProject.code} · {liveSelectedProject.brandName} ·{' '}
                  {getLocalizedStandType(liveSelectedProject.standType, lang)}
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100 mt-1">
                  {liveSelectedProject.title}
                </h2>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  {liveSelectedProject.storeChain || L('Özel Mağaza', 'Custom Store')} ·{' '}
                  {liveSelectedProject.quantity} {L('adet', 'pcs')} · {L('Termin', 'Deadline')}:{' '}
                  {formatDate(liveSelectedProject.deadline)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCloseProjectDrawer()}
                className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg cursor-pointer"
                aria-label={L('Kapat', 'Close')}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Stage & Sample Approval Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  {L('Proje Aşaması', 'Project Stage')}
                </label>
                <select
                  disabled={!canEdit}
                  value={normalizeProjectStage(liveSelectedProject.stage)}
                  onChange={(e) =>
                    handleUpdateProjectStage(liveSelectedProject, e.target.value as ProjectStage)
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg disabled:bg-slate-50 dark:disabled:bg-slate-800/60"
                >
                  {localizedStages.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  {L('Numune / Prototip Onayı', 'Sample / Prototype Approval')}
                </label>
                <select
                  disabled={!canEdit}
                  value={liveSelectedProject.sampleStatus}
                  onChange={(e) =>
                    handleUpdateSampleStatus(liveSelectedProject, e.target.value as SampleStatus)
                  }
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg disabled:bg-slate-50 dark:disabled:bg-slate-800/60"
                >
                  {SAMPLE_STATUS_KEYS.map((k) => (
                    <option key={k} value={k}>
                      {getLocalizedSampleStatusLabel(k, lang)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Linked Live Work Orders & Dispatch Sync Summary */}
            {(() => {
              const linkedWos = data.workOrders.filter((w) => w.projectId === liveSelectedProject.id);
              const linkedLots = data.dispatchLots.filter((l) => l.projectId === liveSelectedProject.id);
              if (linkedWos.length === 0 && linkedLots.length === 0) return null;
              return (
                <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {L(
                        'Canlı Atölye, Kalite & Sevkiyat Senkronizasyonu',
                        'Live Workshop, QC & Shipping Sync',
                      )}
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {linkedWos.length} {L('iş emri', 'work orders')} · {linkedLots.length}{' '}
                      {L('sevkiyat partisi', 'dispatch lots')}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-700/80">
                    {linkedWos.map((w) => {
                      const pct = getWorkOrderCompletionPct(w);
                      const hasIssue =
                        w.stationStatus === 'sorun_var' ||
                        Object.values(getWorkOrderStationProgress(w)).includes('sorun_var');
                      return (
                        <div key={w.id} className="py-1.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              {w.code}
                            </span>
                            <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
                            <span
                              className={
                                hasIssue
                                  ? 'text-red-600 dark:text-red-400 font-medium'
                                  : 'text-slate-700 dark:text-slate-300'
                              }
                            >
                              {hasIssue
                                ? L('İstasyonda Sorun Bildirimi', 'Station Issue Reported')
                                : w.currentStation === 'tamamlandi'
                                  ? L('Tamamlandı', 'Completed')
                                  : summarizeActiveStationsLocalized(w, lang)}
                            </span>
                          </div>
                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                            %{pct}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Project & Engineering Notes */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2">
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-lg text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-medium text-slate-900 dark:text-slate-100">
                    {L('Proje & Uygulama Notu', 'Project & Engineering Note')}
                  </label>
                  {notesSaved && (
                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      {L('Not kaydedildi', 'Note saved')}
                    </span>
                  )}
                </div>
                {canEdit && (isAdmin || liveSelectedProject.stage !== 'tamamlandi') ? (
                  <>
                    <textarea
                      rows={3}
                      maxLength={1000}
                      value={designNotesDraft}
                      onChange={(e) => setDesignNotesDraft(e.target.value)}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                      placeholder={L(
                        'Prototip detayı, teslimat veya montaj notlarını girin...',
                        'Enter prototype details, delivery, or installation notes...',
                      )}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        {designNotesDraft.length} / 1000
                      </span>
                      <button
                        type="button"
                        disabled={
                          savingNotes ||
                          designNotesDraft.trim() === (liveSelectedProject.designNotes || '').trim()
                        }
                        onClick={() => handleSaveDesignNotes(liveSelectedProject)}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white disabled:opacity-45 cursor-pointer whitespace-nowrap"
                      >
                        {savingNotes ? L('Kaydediliyor...', 'Saving...') : L('Notu Kaydet', 'Save Note')}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="text-slate-700 dark:text-slate-300">
                    {liveSelectedProject.designNotes ||
                      L('Kayıtlı proje notu bulunmuyor.', 'No project note recorded.')}
                  </div>
                )}
              </div>
            </div>

            {/* Manual Product & Service Line Items (External Costing) */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <ClipboardCheck className="w-4 h-4 text-slate-600 dark:text-slate-400" />
                  <span>{L('Ürün & Hizmet Satırları (Satış Teklifi)', 'Product & Service Lines (Quote)')}</span>
                </div>
                <div className="text-xs tabular-nums text-slate-600 dark:text-slate-400">
                  {L('Toplam Teklif (KDV Hariç):', 'Total Quote (Excl. VAT):')}{' '}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(
                      drawerLineItems.length > 0
                        ? drawerLineItems.reduce(
                            (sum, it) =>
                              sum + (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0),
                            0,
                          )
                        : liveSelectedProject.quoteAmount,
                    )}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg px-3 py-2">
                {L(
                  'Maliyet hesabı tasarım ve teknik ekip tarafından sistem dışında yapılır. Teklif satırlarını ve belirlenen satış fiyatlarını aşağıdan ekleyip güncelleyebilirsiniz.',
                  'Cost estimation is performed outside the system by design and engineering teams. Add or update quote lines and agreed sales prices below.',
                )}
              </div>

              {drawerLineItems.length === 0 ? (
                <div className="p-4 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg text-center space-y-2">
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    {L(
                      'Henüz manuel ürün/hizmet satırı eklenmedi. Mevcut proje teklif tutarı:',
                      'No product/service line items added yet. Current project quote amount:',
                    )}{' '}
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {formatCurrency(liveSelectedProject.quoteAmount)}
                    </span>
                  </div>
                  {canEdit && (isAdmin || liveSelectedProject.stage !== 'tamamlandi') && (
                    <button
                      type="button"
                      onClick={() => {
                        setDrawerLineItems([
                          {
                            ...createEmptyLineItem(),
                            name: liveSelectedProject.title,
                            quantity: liveSelectedProject.quantity,
                            unit: 'Adet',
                            unitPrice: Math.round(
                              (liveSelectedProject.quoteAmount || 0) /
                                Math.max(1, liveSelectedProject.quantity),
                            ),
                            totalPrice: liveSelectedProject.quoteAmount || 0,
                          },
                        ]);
                        setDrawerLinesDirty(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{L('İlk Ürün / Hizmet Satırını Oluştur', 'Create First Line Item')}</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  {drawerLineItems.map((item, idx) => {
                    const rowTotal =
                      (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
                    const editable =
                      canEdit && (isAdmin || liveSelectedProject.stage !== 'tamamlandi');
                    return (
                      <div
                        key={item.id}
                        className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {L('Satır', 'Line')} #{idx + 1}
                          </span>
                          <div className="flex items-center gap-3">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                              {formatCurrency(rowTotal)}
                            </span>
                            {editable && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDrawerLineItems((prev) =>
                                    prev.filter((r) => r.id !== item.id),
                                  );
                                  setDrawerLinesDirty(true);
                                }}
                                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                title={L('Satırı Sil', 'Delete Line')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <div className="sm:col-span-5">
                            <input
                              disabled={!editable}
                              value={item.name}
                              onChange={(e) => {
                                setDrawerLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id ? { ...r, name: e.target.value } : r,
                                  ),
                                );
                                setDrawerLinesDirty(true);
                              }}
                              placeholder={L('Ürün veya hizmet adı...', 'Product or service name...')}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              disabled={!editable}
                              value={item.quantity}
                              onChange={(e) => {
                                setDrawerLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id
                                      ? { ...r, quantity: Number(e.target.value) }
                                      : r,
                                  ),
                                );
                                setDrawerLinesDirty(true);
                              }}
                              placeholder={L('Miktar', 'Qty')}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono tabular-nums disabled:bg-slate-100 dark:disabled:bg-slate-800"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <select
                              disabled={!editable}
                              value={item.unit}
                              onChange={(e) => {
                                setDrawerLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id ? { ...r, unit: e.target.value } : r,
                                  ),
                                );
                                setDrawerLinesDirty(true);
                              }}
                              className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs disabled:bg-slate-100 dark:disabled:bg-slate-800"
                            >
                              {LINE_ITEM_UNITS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-3">
                            <input
                              type="number"
                              min={0}
                              step="any"
                              disabled={!editable}
                              value={item.unitPrice}
                              onChange={(e) => {
                                setDrawerLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id
                                      ? { ...r, unitPrice: Number(e.target.value) }
                                      : r,
                                  ),
                                );
                                setDrawerLinesDirty(true);
                              }}
                              placeholder={L('Birim Fiyat (₺)', 'Unit Price (₺)')}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono tabular-nums disabled:bg-slate-100 dark:disabled:bg-slate-800"
                            />
                          </div>
                          <div className="sm:col-span-12">
                            <input
                              disabled={!editable}
                              value={item.description || ''}
                              onChange={(e) => {
                                setDrawerLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id ? { ...r, description: e.target.value } : r,
                                  ),
                                );
                                setDrawerLinesDirty(true);
                              }}
                              placeholder={L(
                                'Opsiyonel kalem açıklaması (ölçü, teslimat, kurulum detayı vb.)...',
                                'Optional line description (dimensions, delivery, installation details, etc.)...',
                              )}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-[11px] disabled:bg-slate-100 dark:disabled:bg-slate-800"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {canEdit && (isAdmin || liveSelectedProject.stage !== 'tamamlandi') && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setDrawerLineItems((prev) => [...prev, createEmptyLineItem()]);
                      setDrawerLinesDirty(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{L('Satır Ekle', 'Add Line')}</span>
                  </button>

                  <div className="flex items-center gap-2">
                    {lineItemsSaved && (
                      <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                        {L('Satırlar & teklif kaydedildi', 'Lines & quote saved')}
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={savingLineItems}
                      onClick={() => void handleSaveLineItems(liveSelectedProject)}
                      className="px-3.5 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      {savingLineItems
                        ? L('Kaydediliyor...', 'Saving...')
                        : L('Satırları & Teklifi Kaydet', 'Save Lines & Quote')}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 3-Area Project Files & Visuals */}
            <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {L('Proje Görselleri & Teknik Dosyalar (3 Alan)', 'Project Visuals & Technical Files (3 Areas)')}
              </div>
              <ProjectAttachmentsPanel
                projectId={liveSelectedProject.id}
                brandId={liveSelectedProject.brandId}
                clientUids={liveSelectedProject.clientUids || []}
                visibleCategories={['client_requests', 'client_designs', 'production_files']}
                uploadableCategories={
                  canEdit ? ['client_requests', 'client_designs', 'production_files'] : []
                }
                allowDelete={canEdit}
                compact
              />
            </div>

            {/* Action Footer: PDF Quote Form + Pipeline Stage Transition */}
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              {normalizeProjectStage(liveSelectedProject.stage) === 'planlama' && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 rounded-lg text-xs text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span>
                    {L(
                      'Bu proje Üretim Planlama kuyruğunda. Teknik çizim / üretim dosyaları yüklendikten sonra planlama son onayıyla istasyonlara aktarılır.',
                      'This project is in the Production Planning queue. After technical/production files are uploaded, final planning approval releases it to stations.',
                    )}
                  </span>
                  {onNavigateToPlanning && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedProject(null);
                        onNavigateToPlanning();
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold bg-amber-900 dark:bg-amber-500 text-white dark:text-slate-950 rounded-md hover:bg-amber-800 dark:hover:bg-amber-400 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <span>{L('Planlamaya Git', 'Go to Planning')}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={async () => {
                    if (
                      drawerLinesDirty &&
                      canEdit &&
                      (isAdmin || liveSelectedProject.stage !== 'tamamlandi')
                    ) {
                      await handleSaveLineItems(liveSelectedProject);
                    }
                    setQuotePdfProject(liveSelectedProject);
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileText className="w-4 h-4" />
                  <span>{L('Fiyat Teklif Formu (PDF)', 'Quotation Form (PDF)')}</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {canEdit && normalizeProjectStage(liveSelectedProject.stage) === 'teklif' && (
                    <button
                      type="button"
                      disabled={busyId === liveSelectedProject.id}
                      onClick={() => void handleSendToProductionPlanning(liveSelectedProject)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {busyId === liveSelectedProject.id
                          ? L('Aktarılıyor...', 'Transferring...')
                          : L(
                              'Tasarım & Teklif Onaylandı → Üretim Planlamaya Aktar',
                              'Design & Quote Approved → Send to Production Planning',
                            )}
                      </span>
                    </button>
                  )}

                  {canEdit &&
                    normalizeProjectStage(liveSelectedProject.stage) === 'montaj' && (
                      <button
                        type="button"
                        disabled={busyId === liveSelectedProject.id}
                        onClick={() => void handleUpdateProjectStage(liveSelectedProject, 'tamamlandi')}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{L('Montajı Onayla & Projeyi Tamamla', 'Approve Installation & Complete Project')}</span>
                      </button>
                    )}

                  {canEdit &&
                    (normalizeProjectStage(liveSelectedProject.stage) === 'uretim' ||
                      normalizeProjectStage(liveSelectedProject.stage) === 'montaj') && (
                      <button
                        type="button"
                        disabled={busyId === liveSelectedProject.id}
                        onClick={() => openLaunchWorkOrderModal(liveSelectedProject)}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Factory className="w-4 h-4" />
                        <span>
                          {busyId === liveSelectedProject.id
                            ? L('İş Emri Açılıyor...', 'Opening Work Order...')
                            : L('Ek Parti İş Emri Aç', 'Open Extra Batch Work Order')}
                        </span>
                      </button>
                    )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONCURRENT MULTI-STATION WORK ORDER LAUNCH MODAL */}
      {launchProject && (
        <div className="fixed inset-0 z-[60] bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-5 shadow-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Eş Zamanlı Üretim İstasyonlarını Seçin', 'Select Concurrent Production Stations')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {launchProject.code} · {launchProject.brandName} · {launchProject.quantity}{' '}
                  {L('adet', 'pcs')}
                </p>
              </div>
              <button
                type="button"
                disabled={busyId === launchProject.id}
                onClick={() => setLaunchProject(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setLaunchStations([...MANUFACTURING_STATION_CODES])}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md cursor-pointer"
              >
                {L('Paralel İmalat (1-6. İstasyonlar)', 'Parallel Mfg (Stations 1–6)')}
              </button>
              <button
                type="button"
                onClick={() => setLaunchStations(PRODUCTION_STATIONS.map((s) => s.code))}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
              >
                {L('Tümünü Seç (1-7)', 'Select All (1–7)')}
              </button>
              <button
                type="button"
                onClick={() => setLaunchStations(['ahsap_cnc'])}
                className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
              >
                {L('Sadece 1. Ahşap CNC', 'Only 1. Wood CNC')}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
              {getLocalizedProductionStations(lang).map((st) => {
                const checked = launchStations.includes(st.code);
                return (
                  <label
                    key={st.code}
                    className={`flex items-start gap-2.5 p-2.5 border rounded-lg cursor-pointer transition-colors ${
                      checked
                        ? 'bg-slate-50 dark:bg-slate-800 border-slate-900 dark:border-slate-300 text-slate-900 dark:text-slate-100'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setLaunchStations((prev) =>
                            PRODUCTION_STATIONS.map((x) => x.code).filter(
                              (c) => prev.includes(c) || c === st.code,
                            ),
                          );
                        } else {
                          setLaunchStations((prev) => prev.filter((c) => c !== st.code));
                        }
                      }}
                      className="mt-0.5 accent-slate-900 dark:accent-slate-200"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold">{st.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {st.shortLabel}
                      </div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] text-slate-600 dark:text-slate-400">
              {L(
                'Seçilen tüm istasyonlar iş emrini eş zamanlı olarak kendi ekranında Başlamaya Hazır durumunda görecek ve bağımsız olarak başlatıp tamamlayabilecektir. 1-6. imalat istasyonları tamamlandığında 7. Ön Kurulum & KK otomatik aktifleşir.',
                'All selected stations will simultaneously see this work order as Ready to Start and can start and complete their tasks independently. Once stations 1–6 finish, 7. Pre-Assembly & QC activates automatically.',
              )}
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyId === launchProject.id}
                onClick={() => setLaunchProject(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="button"
                disabled={busyId === launchProject.id || launchStations.length === 0}
                onClick={() => void handleLaunchWorkOrder(launchProject, launchStations)}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
              >
                <Factory className="w-4 h-4" />
                <span>
                  {busyId === launchProject.id
                    ? L('Açılıyor...', 'Opening...')
                    : L(
                        `${launchStations.length} İstasyona Eş Zamanlı Gönder`,
                        `Dispatch to ${launchStations.length} Stations`,
                      )}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* BRAND DETAIL & EDIT MODAL */}
      {liveSelectedBrand && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">
                  {liveSelectedBrand.name}
                </h3>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {liveSelectedBrand.category} · {liveSelectedBrand.city || 'İstanbul'} ·{' '}
                  {liveSelectedBrand.storeCount} {L('mağaza', 'stores')}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {canEdit && !editingBrand && (
                  <button
                    type="button"
                    onClick={() => setEditingBrand(true)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>{L('Düzenle', 'Edit')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBrand(null);
                    setEditingBrand(false);
                  }}
                  className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {editingBrand ? (
              <form
                onSubmit={handleSaveBrandEdit}
                className="space-y-3 text-xs pt-2 border-t border-slate-100 dark:border-slate-800"
              >
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Marka Adı', 'Brand Name')}
                  </label>
                  <input
                    required
                    value={editBrandForm.name}
                    onChange={(e) => setEditBrandForm({ ...editBrandForm, name: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Kategori', 'Category')}
                    </label>
                    <select
                      value={editBrandForm.category}
                      onChange={(e) =>
                        setEditBrandForm({
                          ...editBrandForm,
                          category: e.target.value as Brand['category'],
                        })
                      }
                      className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    >
                      <option value="Kozmetik">{L('Kozmetik', 'Cosmetics')}</option>
                      <option value="Cilt Bakım">{L('Cilt Bakım', 'Skincare')}</option>
                      <option value="Parfümeri">{L('Parfümeri', 'Perfumery')}</option>
                      <option value="Mağaza Zinciri">{L('Mağaza Zinciri', 'Retail Chain')}</option>
                      <option value="Diğer">{L('Diğer', 'Other')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Mağaza Sayısı', 'Store Count')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={editBrandForm.storeCount}
                      onChange={(e) =>
                        setEditBrandForm({
                          ...editBrandForm,
                          storeCount: Number(e.target.value),
                        })
                      }
                      className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Şehir', 'City')}
                    </label>
                    <input
                      value={editBrandForm.city}
                      onChange={(e) => setEditBrandForm({ ...editBrandForm, city: e.target.value })}
                      className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Segment', 'Segment')}
                    </label>
                    <input
                      value={editBrandForm.segment}
                      onChange={(e) =>
                        setEditBrandForm({ ...editBrandForm, segment: e.target.value })
                      }
                      className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                      placeholder={L('Örn: Dermokozmetik', 'e.g. Dermocosmetics')}
                    />
                  </div>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Notlar', 'Notes')}
                  </label>
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={editBrandForm.notes}
                    onChange={(e) => setEditBrandForm({ ...editBrandForm, notes: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setEditingBrand(false)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                  >
                    {L('Vazgeç', 'Cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={editBrandBusy}
                    className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
                  >
                    {editBrandBusy
                      ? L('Kaydediliyor...', 'Saving...')
                      : L('Değişiklikleri Kaydet', 'Save Changes')}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  {liveSelectedBrand.notes ||
                    L('Kurumsal marka notu eklenmemiş.', 'No corporate brand notes added.')}
                </p>

                {/* Marka Yetkilileri (Portal Accounts) */}
                {(() => {
                  const brandPortalUsers = data.teamUsers.filter(
                    (u) =>
                      (u.userType === 'external_client' || u.role === 'musteri') &&
                      u.brandId === liveSelectedBrand.id,
                  );
                  return (
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {L(
                              'Marka Yetkilileri (Sipariş Portalı Erişimi)',
                              'Brand Representatives (Order Portal Access)',
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {L(
                              'Markanın sipariş, canlı üretim ve numune bilgilerine erişebilen yetkili hesapları.',
                              'Authorized accounts with access to the brand’s orders, live production, and samples.',
                            )}
                          </div>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setAddBrandRepError(null);
                              setAddBrandRepSuccess(null);
                              setShowAddBrandRep((v) => !v);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>
                              {showAddBrandRep
                                ? L('Kapat', 'Close')
                                : L('Marka Yetkilisi Ekle', 'Add Brand Rep')}
                            </span>
                          </button>
                        )}
                      </div>

                      {addBrandRepSuccess && (
                        <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg text-[11px] text-emerald-800 dark:text-emerald-300">
                          {addBrandRepSuccess}
                        </div>
                      )}

                      {showAddBrandRep && isAdmin && (
                        <form
                          onSubmit={handleAddBrandRepToExisting}
                          className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2.5 text-xs"
                        >
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {L(
                              `${liveSelectedBrand.name} için Yeni Marka Yetkilisi Tanımla`,
                              `Add New Brand Representative for ${liveSelectedBrand.name}`,
                            )}
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                                {L('Ad Soyad', 'Full Name')}
                              </label>
                              <input
                                required
                                value={addBrandRepForm.displayName}
                                onChange={(e) => {
                                  const nextName = e.target.value;
                                  setAddBrandRepForm((f) => ({
                                    ...f,
                                    displayName: nextName,
                                    username: addRepUsernameDirty
                                      ? f.username
                                      : toUsernameSlug(nextName),
                                  }));
                                }}
                                placeholder={L('Örn: Selin Demir', 'e.g. Selin Demir')}
                                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                              />
                            </div>
                            <div>
                              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                                {L('Unvan / Görev', 'Job Title')}
                              </label>
                              <input
                                value={addBrandRepForm.jobTitle}
                                onChange={(e) =>
                                  setAddBrandRepForm({
                                    ...addBrandRepForm,
                                    jobTitle: e.target.value,
                                  })
                                }
                                placeholder={L('Örn: Marka Satınalma Müdürü', 'e.g. Brand Procurement Manager')}
                                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                              />
                            </div>
                            <div>
                              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                                {L('Giriş Kullanıcı Adı', 'Login Username')}
                              </label>
                              <input
                                required
                                value={addBrandRepForm.username}
                                onChange={(e) => {
                                  setAddRepUsernameDirty(true);
                                  setAddBrandRepForm({
                                    ...addBrandRepForm,
                                    username: e.target.value,
                                  });
                                }}
                                placeholder={L('Örn: selin.demir', 'e.g. selin.demir')}
                                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                                {L('Şifre (En az 6 karakter)', 'Password (Min 6 chars)')}
                              </label>
                              <input
                                required
                                minLength={6}
                                type="text"
                                value={addBrandRepForm.password}
                                onChange={(e) =>
                                  setAddBrandRepForm({
                                    ...addBrandRepForm,
                                    password: e.target.value,
                                  })
                                }
                                placeholder={L('En az 6 karakter', 'Min 6 characters')}
                                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono"
                              />
                            </div>
                            <div>
                              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                                {L('Telefon (Opsiyonel)', 'Phone (Optional)')}
                              </label>
                              <input
                                value={addBrandRepForm.phone}
                                onChange={(e) =>
                                  setAddBrandRepForm({
                                    ...addBrandRepForm,
                                    phone: e.target.value,
                                  })
                                }
                                placeholder="+90 5xx ..."
                                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                              />
                            </div>
                            <div>
                              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                                {L('Portal Yetki Kapsamı', 'Portal Permission Scope')}
                              </label>
                              <select
                                value={addBrandRepForm.preset}
                                onChange={(e) =>
                                  setAddBrandRepForm({
                                    ...addBrandRepForm,
                                    preset: e.target.value as BrandRepPresetKey,
                                  })
                                }
                                className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                              >
                                <option value="standard">
                                  {L(
                                    'Tam Marka Yetkisi (Sipariş + Üretim + Numune)',
                                    'Full Brand Access (Orders + Production + Samples)',
                                  )}
                                </option>
                                <option value="with_quote">
                                  {L(
                                    'Sipariş + Üretim + Teklif PDF Dahil',
                                    'Orders + Production + Quote PDF Included',
                                  )}
                                </option>
                                <option value="readonly">
                                  {L('Sadece Takip (Salt Okunur)', 'Tracking Only (Read-Only)')}
                                </option>
                              </select>
                            </div>
                          </div>
                          {addBrandRepError && (
                            <div className="p-2 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded text-[11px] text-red-700 dark:text-red-300">
                              {addBrandRepError}
                            </div>
                          )}
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setShowAddBrandRep(false)}
                              className="px-3 py-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer"
                            >
                              {L('Vazgeç', 'Cancel')}
                            </button>
                            <button
                              type="submit"
                              disabled={addBrandRepBusy}
                              className="px-3.5 py-1.5 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
                            >
                              {addBrandRepBusy
                                ? L('Tanımlanıyor...', 'Creating...')
                                : L('Yetkiliyi Tanımla', 'Create Representative')}
                            </button>
                          </div>
                        </form>
                      )}

                      {brandPortalUsers.length === 0 ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {L(
                            'Bu marka için henüz portal giriş hesabı olan marka yetkilisi tanımlanmamış.',
                            'No brand representative with portal access has been defined for this brand yet.',
                          )}
                        </div>
                      ) : (
                        <div className="space-y-2">
                          {brandPortalUsers.map((u) => {
                            const isLinked = (liveSelectedBrand.clientUids || []).includes(u.uid);
                            return (
                              <div
                                key={u.uid}
                                className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-lg text-xs flex flex-wrap items-center justify-between gap-2"
                              >
                                <div>
                                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                                    {u.displayName}
                                    {u.username ? (
                                      <span className="ml-1.5 font-mono font-normal text-slate-600 dark:text-slate-400">
                                        @{u.username}
                                      </span>
                                    ) : null}
                                    {u.active === false && (
                                      <span className="ml-2 text-red-600 dark:text-red-400 font-medium">
                                        · {L('Askıda', 'Suspended')}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    {u.jobTitle || L('Marka Yetkilisi', 'Brand Representative')}
                                    {u.clientPermissions?.quoteView === 'view'
                                      ? ` · ${L('Teklif PDF Açık', 'Quote PDF Enabled')}`
                                      : ''}
                                    {u.clientPermissions?.orders === 'view'
                                      ? ` · ${L('Salt Okunur Takip', 'Read-Only Tracking')}`
                                      : ` · ${L('Sipariş & Üretim Takibi', 'Order & Production Tracking')}`}
                                  </div>
                                </div>
                                {isAdmin && !isLinked && (
                                  <button
                                    type="button"
                                    disabled={syncingRepUid === u.uid}
                                    onClick={async () => {
                                      setSyncingRepUid(u.uid);
                                      try {
                                        await syncBrandClientUid({
                                          brandId: liveSelectedBrand.id,
                                          brandName: liveSelectedBrand.name,
                                          clientUid: u.uid,
                                          projects: data.projects,
                                          workOrders: data.workOrders,
                                          serviceTickets: data.serviceTickets,
                                          dispatchLots: data.dispatchLots,
                                          shipmentRoutes: data.shipmentRoutes,
                                        });
                                        setAddBrandRepSuccess(
                                          L(
                                            `${u.displayName} marka siparişlerine bağlandı.`,
                                            `${u.displayName} linked to brand orders.`,
                                          ),
                                        );
                                      } finally {
                                        setSyncingRepUid(null);
                                      }
                                    }}
                                    className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded cursor-pointer"
                                  >
                                    {syncingRepUid === u.uid
                                      ? L('Bağlanıyor...', 'Linking...')
                                      : L('Siparişlere Bağla', 'Link to Orders')}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                    {L('Marka İletişim Kişileri', 'Brand Contacts')}
                  </div>
                  {brandContacts.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      {L('Kayıtlı iletişim kişisi bulunmuyor.', 'No registered contacts.')}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {brandContacts.map((c) => (
                        <div key={c.id} className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-lg text-xs">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {c.fullName} {c.title ? `· ${c.title}` : ''}
                          </div>
                          <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                            {c.email || '-'} · {c.phone || '-'}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* NEW BRAND MODAL */}
      {showNewBrand && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBrand}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Yeni Marka & Marka Yetkilisi Kaydı', 'New Brand & Representative Registration')}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {L(
                    'Markayı oluştururken markadaki yetkili kişinin sipariş ve üretim bilgilerine ulaşabilmesi için marka yetkilisi hesabını da tanımlayın.',
                    'Define a brand representative account alongside the brand so authorized contacts can access orders and production tracking.',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBrandCreateError(null);
                  setShowNewBrand(false);
                }}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Marka Adı', 'Brand Name')}
                  </label>
                  <input
                    required
                    value={brandForm.name}
                    onChange={(e) => {
                      const nextBrandName = e.target.value;
                      setBrandForm((f) => ({
                        ...f,
                        name: nextBrandName,
                        repUsername:
                          !brandRepUsernameDirty && !f.repDisplayName.trim()
                            ? (() => {
                                const s = toUsernameSlug(nextBrandName);
                                return s ? `${s}.yetkili` : '';
                              })()
                            : f.repUsername,
                      }));
                    }}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    placeholder={L('Örn: Pastel Kozmetik', 'e.g. Pastel Cosmetics')}
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Kategori', 'Category')}
                  </label>
                  <select
                    value={brandForm.category}
                    onChange={(e) =>
                      setBrandForm({ ...brandForm, category: e.target.value as Brand['category'] })
                    }
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  >
                    <option value="Kozmetik">{L('Kozmetik', 'Cosmetics')}</option>
                    <option value="Cilt Bakım">{L('Cilt Bakım', 'Skincare')}</option>
                    <option value="Parfümeri">{L('Parfümeri', 'Perfumery')}</option>
                    <option value="Mağaza Zinciri">{L('Mağaza Zinciri', 'Retail Chain')}</option>
                    <option value="Diğer">{L('Diğer', 'Other')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Mağaza Sayısı', 'Store Count')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={brandForm.storeCount}
                    onChange={(e) => setBrandForm({ ...brandForm, storeCount: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Şehir', 'City')}
                  </label>
                  <input
                    value={brandForm.city}
                    onChange={(e) => setBrandForm({ ...brandForm, city: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    placeholder="İstanbul"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Segment', 'Segment')}
                  </label>
                  <input
                    value={brandForm.segment}
                    onChange={(e) => setBrandForm({ ...brandForm, segment: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    placeholder={L('Örn: Dermokozmetik', 'e.g. Dermocosmetics')}
                  />
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Notlar', 'Notes')}
                </label>
                <textarea
                  rows={2}
                  value={brandForm.notes}
                  onChange={(e) => setBrandForm({ ...brandForm, notes: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={L('Stant standartları, mağaza konsepti...', 'Display standards, store concept...')}
                />
              </div>

              {/* Marka Yetkilisi Section */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {L('Marka Yetkilisi & Portal Erişimi', 'Brand Representative & Portal Access')}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {L(
                        'Yetkili kişi kendi portalından markasının sipariş ve üretim aşamalarını izler.',
                        'The representative tracks the brand’s orders and production stages from their portal.',
                      )}
                    </div>
                  </div>
                  {isAdmin && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={brandForm.createPortalAccount}
                        onChange={(e) =>
                          setBrandForm({
                            ...brandForm,
                            createPortalAccount: e.target.checked,
                          })
                        }
                        className="accent-slate-900 dark:accent-slate-200"
                      />
                      <span>{L('Portal Hesabı Oluştur', 'Create Portal Account')}</span>
                    </label>
                  )}
                </div>

                {!isAdmin && (
                  <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg text-[11px] text-slate-600 dark:text-slate-400">
                    {L(
                      'Marka yetkilisi iletişim bilgilerini kaydedebilirsiniz. Portal giriş hesabı (kullanıcı adı ve şifre) Sistem Yöneticisi tarafından tanımlanır.',
                      'You can save contact details. Portal login credentials (username and password) are provisioned by a System Administrator.',
                    )}
                  </div>
                )}

                {(!isAdmin || brandForm.createPortalAccount) && (
                  <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {L('Yetkili Ad Soyad', 'Representative Full Name')}{' '}
                          {isAdmin && brandForm.createPortalAccount ? '*' : ''}
                        </label>
                        <input
                          required={isAdmin && brandForm.createPortalAccount}
                          value={brandForm.repDisplayName}
                          onChange={(e) => {
                            const nextName = e.target.value;
                            setBrandForm((f) => ({
                              ...f,
                              repDisplayName: nextName,
                              repUsername: brandRepUsernameDirty
                                ? f.repUsername
                                : toUsernameSlug(nextName) ||
                                  (toUsernameSlug(f.name) ? `${toUsernameSlug(f.name)}.yetkili` : ''),
                            }));
                          }}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                          placeholder={L('Örn: Selin Demir', 'e.g. Selin Demir')}
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {L('Unvan / Görev', 'Job Title')}
                        </label>
                        <input
                          value={brandForm.repJobTitle}
                          onChange={(e) =>
                            setBrandForm({ ...brandForm, repJobTitle: e.target.value })
                          }
                          className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                          placeholder={L('Marka Yetkilisi', 'Brand Representative')}
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {L('Telefon (Opsiyonel)', 'Phone (Optional)')}
                        </label>
                        <input
                          value={brandForm.repPhone}
                          onChange={(e) => setBrandForm({ ...brandForm, repPhone: e.target.value })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                          placeholder="+90 5xx ..."
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                          {L('İletişim E-postası (Opsiyonel)', 'Contact Email (Optional)')}
                        </label>
                        <input
                          type="email"
                          value={brandForm.repEmail}
                          onChange={(e) => setBrandForm({ ...brandForm, repEmail: e.target.value })}
                          className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                          placeholder="selin@marka.com"
                        />
                      </div>
                    </div>

                    {isAdmin && brandForm.createPortalAccount && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-200/80 dark:border-slate-700/80">
                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                            {L('Portal Kullanıcı Adı *', 'Portal Username *')}
                          </label>
                          <input
                            required
                            value={brandForm.repUsername}
                            onChange={(e) => {
                              setBrandRepUsernameDirty(true);
                              setBrandForm({ ...brandForm, repUsername: e.target.value });
                            }}
                            className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm font-mono"
                            placeholder={L('Örn: pastel.yetkili', 'e.g. pastel.rep')}
                          />
                        </div>
                        <div>
                          <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                            {L('Portal Şifresi (En az 6 karakter) *', 'Portal Password (Min 6 chars) *')}
                          </label>
                          <input
                            required
                            minLength={6}
                            type="text"
                            value={brandForm.repPassword}
                            onChange={(e) =>
                              setBrandForm({ ...brandForm, repPassword: e.target.value })
                            }
                            className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm font-mono"
                            placeholder={L('En az 6 karakter', 'Min 6 characters')}
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                            {L('Marka Yetkilisi Portal İzinleri', 'Brand Representative Portal Permissions')}
                          </label>
                          <select
                            value={brandForm.repPreset}
                            onChange={(e) =>
                              setBrandForm({
                                ...brandForm,
                                repPreset: e.target.value as BrandRepPresetKey,
                              })
                            }
                            className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                          >
                            <option value="standard">
                              {L(
                                'Tam Marka Yetkisi (Sipariş Açma + Canlı Üretim + Numune Onayı + Destek)',
                                'Full Brand Access (Create Orders + Live Production + Sample Approval + Support)',
                              )}
                            </option>
                            <option value="with_quote">
                              {L(
                                'Tam Yetki + Onaylı Teklif Tutarı & PDF Dahil',
                                'Full Access + Approved Quote & PDF Included',
                              )}
                            </option>
                            <option value="readonly">
                              {L(
                                'Sadece Takip (Siparişleri & Üretim Aşamalarını İzler)',
                                'Tracking Only (Monitors Orders & Production Stages)',
                              )}
                            </option>
                          </select>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {brandCreateError && (
                <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300">
                  {brandCreateError}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={brandCreateBusy}
                onClick={() => {
                  setBrandCreateError(null);
                  setShowNewBrand(false);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={brandCreateBusy}
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
              >
                {brandCreateBusy
                  ? L('Kaydediliyor...', 'Saving...')
                  : isAdmin && brandForm.createPortalAccount
                    ? L('Marka ve Yetkiliyi Kaydet', 'Save Brand & Rep')
                    : L('Kaydet', 'Save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW PROJECT MODAL */}
      {showNewProject && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateProject}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Yeni Proje / Sipariş Oluştur', 'Create New Project / Order')}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {L(
                    'Maliyet hesabı tasarım ve teknik ekip tarafından sistem dışında yapılır. Ürün/hizmet satırlarını ekleyip satış fiyatlarını girin.',
                    'Costing is calculated externally by design and engineering. Add product/service line items and enter sales prices.',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowNewProject(false);
                  setNewProjectDrafts([]);
                }}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="font-medium text-slate-700 dark:text-slate-300">
                    {L('Marka', 'Brand')}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setInlineBrandError(null);
                      setShowInlineNewBrand((v) => !v);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{showInlineNewBrand ? L('Kapat', 'Close') : L('Yeni Marka Ekle', 'Add New Brand')}</span>
                  </button>
                </div>
                <select
                  required
                  value={projectForm.brandId}
                  onChange={(e) => setProjectForm({ ...projectForm, brandId: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                >
                  <option value="">{L('Marka seçin...', 'Select brand...')}</option>
                  {data.brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                {showInlineNewBrand && (
                  <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      {L('Hızlı Yeni Marka & Yetkili Tanımla', 'Quick Add Brand & Representative')}
                    </div>
                    <input
                      type="text"
                      value={inlineBrandForm.name}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setInlineBrandForm((f) => ({
                          ...f,
                          name: nextName,
                          repUsername:
                            !inlineRepUsernameDirty && !f.repDisplayName.trim()
                              ? (() => {
                                  const s = toUsernameSlug(nextName);
                                  return s ? `${s}.yetkili` : '';
                                })()
                              : f.repUsername,
                        }));
                      }}
                      placeholder={L('Marka adı (örn: Golden Rose)', 'Brand name (e.g. Golden Rose)')}
                      className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={inlineBrandForm.category}
                        onChange={(e) =>
                          setInlineBrandForm({
                            ...inlineBrandForm,
                            category: e.target.value as Brand['category'],
                          })
                        }
                        className="px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                      >
                        <option value="Kozmetik">{L('Kozmetik', 'Cosmetics')}</option>
                        <option value="Cilt Bakım">{L('Cilt Bakım', 'Skincare')}</option>
                        <option value="Parfümeri">{L('Parfümeri', 'Perfumery')}</option>
                        <option value="Mağaza Zinciri">{L('Mağaza Zinciri', 'Retail Chain')}</option>
                        <option value="Diğer">{L('Diğer', 'Other')}</option>
                      </select>
                      <input
                        type="text"
                        value={inlineBrandForm.city}
                        onChange={(e) =>
                          setInlineBrandForm({ ...inlineBrandForm, city: e.target.value })
                        }
                        placeholder={L('Şehir', 'City')}
                        className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                      />
                    </div>
                    {isAdmin && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={inlineBrandForm.createPortalAccount}
                            onChange={(e) =>
                              setInlineBrandForm({
                                ...inlineBrandForm,
                                createPortalAccount: e.target.checked,
                              })
                            }
                            className="accent-slate-900 dark:accent-slate-100"
                          />
                          <span>{L('Marka yetkilisi portal hesabı da tanımla', 'Also create brand rep portal account')}</span>
                        </label>
                        {inlineBrandForm.createPortalAccount && (
                          <div className="space-y-1.5">
                            <input
                              type="text"
                              value={inlineBrandForm.repDisplayName}
                              onChange={(e) => {
                                const nextRep = e.target.value;
                                setInlineBrandForm((f) => ({
                                  ...f,
                                  repDisplayName: nextRep,
                                  repUsername: inlineRepUsernameDirty
                                    ? f.repUsername
                                    : toUsernameSlug(nextRep) ||
                                      (toUsernameSlug(f.name)
                                        ? `${toUsernameSlug(f.name)}.yetkili`
                                        : ''),
                                }));
                              }}
                              placeholder={L('Marka yetkilisi ad soyad (örn: Selin Demir)', 'Brand rep full name (e.g. Selin Demir)')}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                            />
                            <div className="grid grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={inlineBrandForm.repUsername}
                                onChange={(e) => {
                                  setInlineRepUsernameDirty(true);
                                  setInlineBrandForm({
                                    ...inlineBrandForm,
                                    repUsername: e.target.value,
                                  });
                                }}
                                placeholder={L('Kullanıcı adı (örn: golden.yetkili)', 'Username (e.g. golden.rep)')}
                                className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono"
                              />
                              <input
                                type="text"
                                value={inlineBrandForm.repPassword}
                                onChange={(e) =>
                                  setInlineBrandForm({
                                    ...inlineBrandForm,
                                    repPassword: e.target.value,
                                  })
                                }
                                placeholder={L('Şifre (en az 6 karakter)', 'Password (min 6 chars)')}
                                className="px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono"
                              />
                            </div>
                            <select
                              value={inlineBrandForm.repPreset}
                              onChange={(e) =>
                                setInlineBrandForm({
                                  ...inlineBrandForm,
                                  repPreset: e.target.value as BrandRepPresetKey,
                                })
                              }
                              className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                            >
                              <option value="standard">
                                {L(
                                  'Tam Marka Yetkisi (Sipariş + Üretim + Numune)',
                                  'Full Brand Access (Orders + Production + Samples)',
                                )}
                              </option>
                              <option value="with_quote">
                                {L(
                                  'Sipariş + Üretim + Teklif PDF Dahil',
                                  'Orders + Production + Quote PDF Included',
                                )}
                              </option>
                              <option value="readonly">
                                {L('Sadece Takip (Salt Okunur)', 'Tracking Only (Read-Only)')}
                              </option>
                            </select>
                          </div>
                        )}
                      </div>
                    )}
                    {inlineBrandError && (
                      <div className="p-2 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded text-[11px] text-red-700 dark:text-red-300">
                        {inlineBrandError}
                      </div>
                    )}
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setInlineBrandError(null);
                          setShowInlineNewBrand(false);
                        }}
                        className="px-2.5 py-1 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                      >
                        {L('Vazgeç', 'Cancel')}
                      </button>
                      <button
                        type="button"
                        disabled={inlineBrandBusy || !inlineBrandForm.name.trim()}
                        onClick={() => void handleCreateInlineBrand()}
                        className="px-3 py-1 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
                      >
                        {inlineBrandBusy
                          ? L('Ekleniyor...', 'Adding...')
                          : L('Markayı Ekle & Seç', 'Add & Select Brand')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="font-medium text-slate-700 dark:text-slate-300">
                    {L('Stand Tipi', 'Display Type')}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowStandTypeManager((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{showStandTypeManager ? L('Kapat', 'Close') : L('Ekle / Düzenle', 'Add / Edit')}</span>
                  </button>
                </div>
                <select
                  value={projectForm.standType}
                  onChange={(e) =>
                    setProjectForm({ ...projectForm, standType: e.target.value as StandType })
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                >
                  {Array.from(new Set([...standTypesList, projectForm.standType].filter(Boolean))).map(
                    (st) => (
                      <option key={st} value={st}>
                        {getLocalizedStandType(st, lang)}
                      </option>
                    ),
                  )}
                </select>
                {showStandTypeManager && (
                  <div className="mt-2 p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      {L('Stand Tiplerini Yönet', 'Manage Display Types')}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        maxLength={80}
                        value={newStandTypeName}
                        onChange={(e) => setNewStandTypeName(e.target.value)}
                        placeholder={L('Yeni stand tipi (örn: Teşhir Kulesi)', 'New display type (e.g. Display Tower)')}
                        className="flex-1 px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                      />
                      <button
                        type="button"
                        disabled={standTypeBusy || !newStandTypeName.trim()}
                        onClick={() => {
                          const val = newStandTypeName.trim().slice(0, 80);
                          if (!val) return;
                          void persistStandTypes([...standTypesList, val], val);
                          setNewStandTypeName('');
                        }}
                        className="px-2.5 py-1.5 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        {L('Ekle & Seç', 'Add & Select')}
                      </button>
                    </div>
                    <div className="max-h-36 overflow-y-auto space-y-1">
                      {standTypesList.map((st, idx) => (
                        <div
                          key={`${st}_${idx}`}
                          className="flex items-center justify-between gap-1.5 px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded text-[11px]"
                        >
                          {editingStandTypeIdx === idx ? (
                            <>
                              <input
                                type="text"
                                maxLength={80}
                                value={editingStandTypeVal}
                                onChange={(e) => setEditingStandTypeVal(e.target.value)}
                                className="flex-1 px-1.5 py-0.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded text-[11px]"
                              />
                              <button
                                type="button"
                                disabled={standTypeBusy || !editingStandTypeVal.trim()}
                                onClick={() => {
                                  const nextVal = editingStandTypeVal.trim().slice(0, 80);
                                  const nextList = standTypesList.map((x, i) =>
                                    i === idx ? nextVal : x,
                                  );
                                  void persistStandTypes(
                                    nextList,
                                    projectForm.standType === st ? nextVal : undefined,
                                  );
                                  setEditingStandTypeIdx(null);
                                }}
                                className="p-1 text-emerald-700 dark:text-emerald-400 cursor-pointer"
                                title={L('Kaydet', 'Save')}
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingStandTypeIdx(null)}
                                className="p-1 text-slate-500 dark:text-slate-400 cursor-pointer"
                                title={L('İptal', 'Cancel')}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </>
                          ) : (
                            <>
                              <span className="truncate text-slate-800 dark:text-slate-200">
                                {getLocalizedStandType(st, lang)}
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingStandTypeIdx(idx);
                                    setEditingStandTypeVal(st);
                                  }}
                                  className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                                  title={L('Yeniden Adlandır', 'Rename')}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                {standTypesList.length > 1 && (
                                  <button
                                    type="button"
                                    disabled={standTypeBusy}
                                    onClick={() =>
                                      void persistStandTypes(
                                        standTypesList.filter((_, i) => i !== idx),
                                      )
                                    }
                                    className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                    title={L('Kaldır', 'Remove')}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Proje / Sipariş Başlığı', 'Project / Order Title')}
                </label>
                <input
                  required
                  value={projectForm.title}
                  onChange={(e) => setProjectForm({ ...projectForm, title: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={L('Örn: Gratis Yeni Sezon Işıklı Fondöten Gondolu', 'e.g. Gratis New Season Illuminated Foundation Gondola')}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Mağaza Zinciri / Lokasyon', 'Store Chain / Location')}
                </label>
                <input
                  value={projectForm.storeChain}
                  onChange={(e) => setProjectForm({ ...projectForm, storeChain: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={L('Örn: Gratis Türkiye (30 Mağaza)', 'e.g. Gratis Turkey (30 Stores)')}
                />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Üretim Adedi', 'Quantity')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={projectForm.quantity}
                    onChange={(e) => setProjectForm({ ...projectForm, quantity: Number(e.target.value) })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Öncelik', 'Priority')}
                  </label>
                  <select
                    value={projectForm.priority}
                    onChange={(e) =>
                      setProjectForm({ ...projectForm, priority: e.target.value as PriorityLevel })
                    }
                    className="w-full px-2 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  >
                    <option value="normal">{getLocalizedPriorityLabel('normal', lang)}</option>
                    <option value="yuksek">{getLocalizedPriorityLabel('yuksek', lang)}</option>
                    <option value="acil">{getLocalizedPriorityLabel('acil', lang)}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Termin Tarihi', 'Due Date')}
                  </label>
                  <input
                    type="date"
                    value={projectForm.deadline}
                    onChange={(e) => setProjectForm({ ...projectForm, deadline: e.target.value })}
                    className="w-full px-2 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
              </div>

              {/* Manual Product / Service Line Items Builder */}
              <div className="sm:col-span-2 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {L('Ürün & Hizmet Satırları (Manuel Satış Fiyatı Girişi)', 'Product & Service Line Items (Manual Pricing)')}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {L(
                        'Sistem dışında hesaplanan satış fiyatlarını ürün/hizmet satırı olarak ekleyin.',
                        'Add externally calculated sales prices as product/service line items.',
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setNewProjectLineItems((prev) => [...prev, createEmptyLineItem()])
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{L('Satır Ekle', 'Add Line Item')}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {newProjectLineItems.map((item, idx) => {
                    const rowTotal =
                      (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0);
                    return (
                      <div
                        key={item.id}
                        className="p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            {L(`Kalem #${idx + 1}`, `Item #${idx + 1}`)}
                          </span>
                          <div className="flex items-center gap-3">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                              {L('Satır Toplamı', 'Line Total')}: {formatCurrency(rowTotal)}
                            </span>
                            {newProjectLineItems.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setNewProjectLineItems((prev) =>
                                    prev.filter((r) => r.id !== item.id),
                                  )
                                }
                                className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                title={L('Satırı Sil', 'Delete Row')}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <div className="sm:col-span-5">
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                              {L('Ürün / Hizmet Adı', 'Product / Service Name')}
                            </label>
                            <input
                              value={item.name}
                              onChange={(e) =>
                                setNewProjectLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id ? { ...r, name: e.target.value } : r,
                                  ),
                                )
                              }
                              placeholder={L('Örn: Modüler Fuar Standı Üretimi', 'e.g. Modular Exhibition Display')}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                              {L('Miktar', 'Quantity')}
                            </label>
                            <input
                              type="number"
                              min={0.01}
                              step="any"
                              value={item.quantity}
                              onChange={(e) =>
                                setNewProjectLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id
                                      ? { ...r, quantity: Number(e.target.value) }
                                      : r,
                                  ),
                                )
                              }
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                              {L('Birim', 'Unit')}
                            </label>
                            <select
                              value={item.unit}
                              onChange={(e) =>
                                setNewProjectLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id ? { ...r, unit: e.target.value } : r,
                                  ),
                                )
                              }
                              className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                            >
                              {LINE_ITEM_UNITS.map((u) => (
                                <option key={u} value={u}>
                                  {u}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="sm:col-span-3">
                            <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                              {L('Birim Satış Fiyatı (₺)', 'Unit Sales Price (₺)')}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={item.unitPrice}
                              onChange={(e) =>
                                setNewProjectLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id
                                      ? { ...r, unitPrice: Number(e.target.value) }
                                      : r,
                                  ),
                                )
                              }
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-12">
                            <input
                              value={item.description || ''}
                              onChange={(e) =>
                                setNewProjectLineItems((prev) =>
                                  prev.map((r) =>
                                    r.id === item.id
                                      ? { ...r, description: e.target.value }
                                      : r,
                                  ),
                                )
                              }
                              placeholder={L(
                                'Opsiyonel açıklama (örn: nakliye, kurulum, LED aydınlatma dahil vb.)...',
                                'Optional description (e.g. shipping, installation, LED lighting included)...',
                              )}
                              className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-[11px]"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between px-3 py-2 bg-slate-900 dark:bg-slate-800 border border-slate-900 dark:border-slate-700 text-white rounded-lg text-xs">
                  <span>{L('Toplam Satış / Teklif Tutarı (KDV Hariç)', 'Total Sales / Quote Amount (Excl. VAT)')}</span>
                  <span className="font-mono font-bold tabular-nums text-sm">
                    {formatCurrency(Math.round(newProjectQuoteTotal))}
                  </span>
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Proje & Uygulama Notu', 'Project & Implementation Notes')}
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={projectForm.designNotes}
                  onChange={(e) => setProjectForm({ ...projectForm, designNotes: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={L(
                    'Örn: Mağaza kurulum saatleri, teslimat veya tasarım brifing notları...',
                    'e.g. Store installation hours, delivery, or design brief notes...',
                  )}
                />
              </div>
              <div className="sm:col-span-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="font-medium text-slate-800 dark:text-slate-200 mb-2">
                  {L(
                    'Proje Görselleri & Teknik Dosyalar (İsteğe Bağlı Ön Yükleme)',
                    'Project Visuals & Technical Files (Optional Pre-upload)',
                  )}
                </div>
                <ProjectAttachmentsPanel
                  brandId={projectForm.brandId || data.brands[0]?.id || 'pending'}
                  visibleCategories={['client_requests', 'client_designs', 'production_files']}
                  uploadableCategories={['client_requests', 'client_designs', 'production_files']}
                  compact
                  draftItems={newProjectDrafts}
                  onAddDraft={(item) => setNewProjectDrafts((prev) => [...prev, item])}
                  onRemoveDraft={(tempId) =>
                    setNewProjectDrafts((prev) => prev.filter((d) => d.tempId !== tempId))
                  }
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowNewProject(false);
                  setNewProjectDrafts([]);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Proje / Sipariş Oluştur', 'Create Project / Order')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW SERVICE TICKET MODAL */}
      {showNewTicket && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateTicket}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {L('Yeni Mağaza Servis Talebi', 'New Store Service Ticket')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowNewTicket(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Marka', 'Brand')}
                </label>
                <select
                  required
                  value={ticketForm.brandId}
                  onChange={(e) => setTicketForm({ ...ticketForm, brandId: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                >
                  <option value="">{L('Marka seçin...', 'Select brand...')}</option>
                  {data.brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Mağaza / AVM Lokasyonu', 'Store / Mall Location')}
                </label>
                <input
                  required
                  value={ticketForm.storeLocation}
                  onChange={(e) => setTicketForm({ ...ticketForm, storeLocation: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={L('Örn: Zorlu Center Sephora', 'e.g. Zorlu Center Sephora')}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Arıza / Talep Tipi', 'Issue / Request Type')}
                  </label>
                  <select
                    value={ticketForm.issueType}
                    onChange={(e) =>
                      setTicketForm({
                        ...ticketForm,
                        issueType: e.target.value as typeof ticketForm.issueType,
                      })
                    }
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  >
                    <option value="pleksi_kirik">{L('Pleksi Kırığı', 'Broken Acrylic')}</option>
                    <option value="led_ariza">{L('LED / Trafo Arızası', 'LED / Driver Fault')}</option>
                    <option value="gorsel_degisim">{L('Görsel Değişimi', 'Graphic Swap')}</option>
                    <option value="mekanik_revizyon">{L('Mekanik Revizyon', 'Mechanical Revision')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Öncelik', 'Priority')}
                  </label>
                  <select
                    value={ticketForm.priority}
                    onChange={(e) =>
                      setTicketForm({ ...ticketForm, priority: e.target.value as 'normal' | 'acil' })
                    }
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  >
                    <option value="normal">{getLocalizedPriorityLabel('normal', lang)}</option>
                    <option value="acil">{getLocalizedPriorityLabel('acil', lang)}</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Açıklama', 'Description')}
                </label>
                <textarea
                  required
                  rows={3}
                  value={ticketForm.description}
                  onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={L(
                    'Değişecek tester yuvası ölçüsü veya arıza detayı...',
                    'Tester slot dimensions to replace or fault details...',
                  )}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewTicket(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Talep Oluştur', 'Create Ticket')}
              </button>
            </div>
          </form>
        </div>
      )}

      {data.brands.length === 0 && subTab === 'brands' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
          <CheckCircle2 className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto" />
          <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {L('Henüz kayıtlı marka yok', 'No brands registered yet')}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L(
              'İlk kozmetik markanızı ekleyin veya Genel Bakış sayfasından örnek verileri yükleyin.',
              'Add your first cosmetics brand or load sample data from the Overview page.',
            )}
          </div>
        </div>
      )}

      {liveQuotePdfProject && (
        <PdfDocumentModal
          mode="quote"
          project={liveQuotePdfProject}
          companySettings={data.companySettings}
          canEdit={canEdit && (isAdmin || liveQuotePdfProject.stage !== 'tamamlandi')}
          onSaveQuote={async ({
            lineItems,
            quoteAmount,
            quoteVatMode,
          }: {
            lineItems: ProjectLineItem[];
            quoteAmount: number;
            quoteVatMode: QuoteVatMode;
          }) => {
            try {
              await updateDoc(doc(db, 'projects', liveQuotePdfProject.id), {
                lineItems,
                quoteAmount,
                quoteVatMode,
                updatedAt: serverTimestamp(),
              });
              setDrawerLinesDirty(false);
              setDrawerLineItems(lineItems.map((it) => ({ ...it })));
              setSelectedProject((prev) =>
                prev && prev.id === liveQuotePdfProject.id
                  ? { ...prev, lineItems, quoteAmount, quoteVatMode }
                  : prev,
              );
            } catch (err) {
              handleFirestoreError(
                err,
                OperationType.UPDATE,
                `projects/${liveQuotePdfProject.id}`,
              );
            }
          }}
          onClose={() => setQuotePdfProject(null)}
        />
      )}
    </div>
  );
}
