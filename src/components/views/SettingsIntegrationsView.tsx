import { useState } from 'react';
import {
  Building2,
  Check,
  Download,
  Layers,
  Lock,
  Palette,
  Pencil,
  Plus,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  deleteDoc,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { normalizeLoginEmail, useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import {
  getLocalizedClientPermissionMeta,
  getLocalizedModuleLabel,
  getLocalizedRoleLabel,
  getLocalizedStandType,
  getLocalizedStationLabel,
  getLocalizedStations,
} from '../../i18n/erpLabels';
import type { ErpDataState } from '../../hooks/useErpData';
import {
  FULL_QUOTE_CLIENT_PERMISSIONS,
  mapProvisioningError,
  READONLY_CLIENT_PERMISSIONS,
  syncBrandClientUid,
  toUsernameSlug,
} from '../../lib/brandSync';
import {
  createAccountWithCredentials,
  db,
  handleFirestoreError,
  OperationType,
} from '../../lib/firebase';
import { downloadCsv } from '../../lib/format';
import {
  clearAllSampleData,
  resetAndSeedProjectsAndWorkOrders,
  resetAndSeedWorkOrders,
  seedFactoryData,
} from '../../lib/seedData';
import { ThemeLanguageControls } from '../ThemeLanguageControls';
import {
  type AccessLevel,
  ALL_CLIENT_MODULE_KEYS,
  ALL_MODULE_KEYS,
  type ClientModuleKey,
  type ClientPermissions,
  DEFAULT_CLIENT_PERMISSIONS,
  DEFAULT_STAND_TYPES,
  getDefaultPermissionsForRole,
  type ModulePermissions,
  ROLE_LABELS,
  type StationFilterCode,
  type UserProfile,
  type UserRole,
  type UserType,
  WORKSPACE_ID,
} from '../../types/erp';

interface SettingsIntegrationsViewProps {
  data: ErpDataState;
  canEdit?: boolean;
}

function inferRoleForEmployee(emp: {
  stationCode: StationFilterCode;
  department: string;
  roleTitle: string;
}): UserRole {
  const txt = `${emp.department} ${emp.roleTitle}`.toLowerCase();
  if (txt.includes('depo') || txt.includes('satınalma') || txt.includes('lojistik')) return 'depo';
  if (txt.includes('planlama') || txt.includes('şef') || txt.includes('ustabaşı') || txt.includes('sorumlusu')) {
    return 'uretim';
  }
  if (txt.includes('tasarım') || txt.includes('mühendis')) return 'tasarim';
  if (txt.includes('muhasebe') || txt.includes('finans')) return 'muhasebe';
  return 'personel';
}

function ClientPermissionsMatrix({
  value,
  onChange,
}: {
  value: ClientPermissions;
  onChange: (next: ClientPermissions) => void;
}) {
  const { lang, L } = usePreferences();
  const accessLabels: Record<AccessLevel, string> = {
    none: L('Yok', 'None'),
    view: L('Sadece Gör', 'View Only'),
    edit: L('Tam İşlem', 'Full Access'),
  };

  return (
    <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-900 dark:text-white">
            {L('Marka Yetkilisi Portalı Yetki Matrisi', 'Brand Rep Portal Permission Matrix')}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            {L(
              'Marka yetkilisinin kendi marka portalında görebileceği ve işlem yapabileceği alanları belirleyin. İç maliyet, stok ve bordro verileri her zaman gizlidir.',
              'Configure what the brand representative can view or edit in their portal. Internal cost, stock, and payroll data always remain hidden.',
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_CLIENT_PERMISSIONS })}
            className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {L('Tam Marka Yetkisi', 'Full Brand Access')}
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...READONLY_CLIENT_PERMISSIONS })}
            className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {L('Sadece Takip (Salt Okunur)', 'Tracking Only (Read-Only)')}
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...FULL_QUOTE_CLIENT_PERMISSIONS })}
            className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {L('Sipariş + Teklif PDF Dahil', 'Orders + Quote PDF')}
          </button>
        </div>
      </div>

      <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
        {ALL_CLIENT_MODULE_KEYS.map((key: ClientModuleKey) => {
          const meta = getLocalizedClientPermissionMeta(key, lang);
          return (
            <div
              key={key}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 px-3.5 py-2.5 text-xs"
            >
              <div>
                <div className="font-medium text-slate-800 dark:text-slate-200">{meta.label}</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{meta.hint}</div>
              </div>
              <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-md self-start sm:self-center shrink-0">
                {meta.levels.map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() =>
                      onChange({
                        ...value,
                        [key]: lvl,
                      } as ClientPermissions)
                    }
                    className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                      value[key] === lvl
                        ? lvl === 'edit'
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                          : lvl === 'view'
                            ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                            : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {accessLabels[lvl]}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsIntegrationsView({
  data,
  canEdit = true,
}: SettingsIntegrationsViewProps) {
  const { user, isAdmin } = useAuth();
  const { lang, L } = usePreferences();
  const localizedStations = getLocalizedStations(lang);
  const accessLabels: Record<AccessLevel, string> = {
    none: L('Yok', 'None'),
    view: L('Sadece Gör', 'View Only'),
    edit: L('Tam İşlem', 'Full Access'),
  };
  const [savedNotice, setSavedNotice] = useState(false);
  const [userNotice, setUserNotice] = useState<string | null>(null);
  const [userFilter, setUserFilter] = useState<'all' | UserType | 'unprovisioned'>('all');
  const [seedBusy, setSeedBusy] = useState(false);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [confirmResetWo, setConfirmResetWo] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [confirmWipeAll, setConfirmWipeAll] = useState(false);
  const [alsoAddToHr, setAlsoAddToHr] = useState(true);

  // New Account Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newAccount, setNewAccount] = useState<{
    userType: UserType;
    displayName: string;
    username: string;
    password: string;
    role: UserRole;
    jobTitle: string;
    department: string;
    stationCode: StationFilterCode;
    brandId: string;
    permissions: ModulePermissions;
    clientPermissions: ClientPermissions;
  }>({
    userType: 'internal',
    displayName: '',
    username: '',
    password: '',
    role: 'personel',
    jobTitle: 'Atölye Operatörü',
    department: 'Atölye Üretim',
    stationCode: 'all',
    brandId: '',
    permissions: getDefaultPermissionsForRole('personel'),
    clientPermissions: { ...DEFAULT_CLIENT_PERMISSIONS },
  });

  // Edit Existing User Permissions Modal
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editBusy, setEditBusy] = useState(false);
  const [editForm, setEditForm] = useState<{
    userType: UserType;
    role: UserRole;
    jobTitle: string;
    department: string;
    stationCode: StationFilterCode;
    brandId: string;
    active: boolean;
    permissions: ModulePermissions;
    clientPermissions: ClientPermissions;
  }>({
    userType: 'internal',
    role: 'personel',
    jobTitle: '',
    department: 'Üretim & Operasyon',
    stationCode: 'all',
    brandId: '',
    active: true,
    permissions: getDefaultPermissionsForRole('personel'),
    clientPermissions: { ...DEFAULT_CLIENT_PERMISSIONS },
  });

  const [companyForm, setCompanyForm] = useState({
    companyName:
      data.companySettings?.companyName ||
      'Cross Yapı Tasarım Stand Hizmetleri İnş. ve Mob. San. Tic. Ltd. Şti.',
    address:
      data.companySettings?.address ||
      'Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul',
    phone: data.companySettings?.phone || '+90 212 283 17 07',
    email: data.companySettings?.email || 'info@crossyapi.com',
    website: data.companySettings?.website || 'https://crossyapi.com',
    taxOffice: data.companySettings?.taxOffice || 'Esenyurt V.D.',
  });

  const showTempUserNotice = (msg: string) => {
    setUserNotice(msg);
    setTimeout(() => setUserNotice(null), 5000);
  };

  const handleSyncBrandUid = async (brandId: string, clientUid: string) => {
    const brand = data.brands.find((b) => b.id === brandId);
    if (!brand) return;
    await syncBrandClientUid({
      brandId: brand.id,
      brandName: brand.name,
      clientUid,
      projects: data.projects,
      workOrders: data.workOrders,
      serviceTickets: data.serviceTickets,
      dispatchLots: data.dispatchLots,
      shipmentRoutes: data.shipmentRoutes,
    });
  };

  const [newStandTypeInput, setNewStandTypeInput] = useState('');
  const [editingStandTypeIdx, setEditingStandTypeIdx] = useState<number | null>(null);
  const [editingStandTypeVal, setEditingStandTypeVal] = useState('');
  const [standTypeBusy, setStandTypeBusy] = useState(false);

  const currentStandTypes =
    data.companySettings?.standTypes && data.companySettings.standTypes.length > 0
      ? data.companySettings.standTypes
      : DEFAULT_STAND_TYPES;

  const persistStandTypes = async (nextList: string[]) => {
    if (!user || !isAdmin || !canEdit) return;
    setStandTypeBusy(true);
    try {
      const cleaned = Array.from(
        new Set(nextList.map((s) => s.trim().slice(0, 80)).filter(Boolean)),
      ).slice(0, 50);
      if (cleaned.length === 0) return;
      if (data.companySettings) {
        await updateDoc(doc(db, 'companySettings', 'main'), {
          standTypes: cleaned,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'companySettings', 'main'), {
          ...companyForm,
          standTypes: cleaned,
          workspaceId: WORKSPACE_ID,
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'companySettings/main');
    } finally {
      setStandTypeBusy(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isAdmin || !canEdit) return;
    try {
      await setDoc(doc(db, 'companySettings', 'main'), {
        ...companyForm,
        standTypes: currentStandTypes,
        workspaceId: WORKSPACE_ID,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'companySettings/main');
    }
  };

  const handleOpenCreateModal = (prefillEmp?: (typeof data.employees)[number]) => {
    setCreateError(null);
    if (prefillEmp) {
      const inferredRole = inferRoleForEmployee(prefillEmp);
      setAlsoAddToHr(false);
      setNewAccount({
        userType: 'internal',
        displayName: prefillEmp.fullName,
        username: toUsernameSlug(prefillEmp.fullName),
        password: '',
        role: inferredRole,
        jobTitle: prefillEmp.roleTitle,
        department: prefillEmp.department,
        stationCode: prefillEmp.stationCode || 'all',
        brandId: data.brands[0]?.id || '',
        permissions: getDefaultPermissionsForRole(inferredRole),
        clientPermissions: { ...DEFAULT_CLIENT_PERMISSIONS },
      });
    } else {
      setAlsoAddToHr(true);
      setNewAccount({
        userType: 'internal',
        displayName: '',
        username: '',
        password: '',
        role: 'personel',
        jobTitle: 'Atölye Operatörü',
        department: 'Atölye Üretim',
        stationCode: 'all',
        brandId: data.brands[0]?.id || '',
        permissions: getDefaultPermissionsForRole('personel'),
        clientPermissions: { ...DEFAULT_CLIENT_PERMISSIONS },
      });
    }
    setShowCreateModal(true);
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !user) return;
    setCreateError(null);

    if (newAccount.userType === 'external_client' && newAccount.username.includes('@')) {
      setCreateError(
        L(
          'Marka yetkilisi kullanıcı adı alanına e-posta değil, kısa kullanıcı adı yazın (örn: flormar.yetkili).',
          'Enter a short username instead of an email address for Brand Rep (e.g. flormar.rep).',
        ),
      );
      return;
    }

    const loginEmail = normalizeLoginEmail(newAccount.username, newAccount.userType);
    if (!loginEmail || !newAccount.displayName.trim() || newAccount.password.length < 6) {
      setCreateError(
        L(
          'Ad Soyad, geçerli kullanıcı adı ve en az 6 haneli şifre zorunludur.',
          'Full name, valid username, and at least a 6-character password are required.',
        ),
      );
      return;
    }

    const selectedBrand =
      newAccount.userType === 'external_client'
        ? data.brands.find((b) => b.id === newAccount.brandId)
        : undefined;

    if (newAccount.userType === 'external_client' && !selectedBrand) {
      setCreateError(
        L(
          'Marka yetkilisi için bağlı markayı seçmelisiniz.',
          'You must select a linked brand for the brand representative.',
        ),
      );
      return;
    }

    setCreateBusy(true);
    try {
      const newUid = await createAccountWithCredentials(loginEmail, newAccount.password);
      const roleToSave: UserRole =
        newAccount.userType === 'external_client' ? 'musteri' : newAccount.role;
      const permsToSave: ModulePermissions =
        newAccount.userType === 'external_client'
          ? getDefaultPermissionsForRole('musteri')
          : newAccount.permissions;

      await setDoc(doc(db, 'users', newUid), {
        uid: newUid,
        username: newAccount.username.trim().toLowerCase().slice(0, 80),
        displayName: newAccount.displayName.trim().slice(0, 100),
        userType: newAccount.userType,
        role: roleToSave,
        jobTitle:
          newAccount.userType === 'external_client'
            ? 'Marka Yetkilisi'
            : newAccount.jobTitle.trim().slice(0, 80) || ROLE_LABELS[roleToSave],
        department:
          newAccount.userType === 'external_client'
            ? 'Marka Yetkilisi'
            : newAccount.department.trim().slice(0, 60) || 'Üretim',
        stationCode:
          newAccount.userType === 'external_client' ? 'all' : newAccount.stationCode,
        brandId: selectedBrand ? selectedBrand.id : '',
        brandName: selectedBrand ? selectedBrand.name : '',
        permissions: permsToSave,
        ...(newAccount.userType === 'external_client'
          ? { clientPermissions: newAccount.clientPermissions }
          : {}),
        active: true,
        workspaceId: WORKSPACE_ID,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await setDoc(doc(db, 'users', newUid, 'private', 'info'), {
        uid: newUid,
        email: loginEmail.slice(0, 160),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (newAccount.userType === 'internal' && roleToSave === 'admin') {
        await setDoc(doc(db, 'admins', newUid), {
          uid: newUid,
          grantedBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }

      if (selectedBrand) {
        await handleSyncBrandUid(selectedBrand.id, newUid);
      }

      const alreadyInHr = data.employees.some(
        (em) => em.fullName.trim().toLowerCase() === newAccount.displayName.trim().toLowerCase(),
      );
      if (newAccount.userType === 'internal' && alsoAddToHr && !alreadyInHr) {
        const empId = `emp_${Date.now()}`;
        await setDoc(doc(db, 'employees', empId), {
          fullName: newAccount.displayName.trim().slice(0, 100),
          roleTitle:
            newAccount.jobTitle.trim().slice(0, 80) || ROLE_LABELS[roleToSave],
          department: newAccount.department.trim().slice(0, 60) || 'Üretim',
          stationCode: newAccount.stationCode,
          shift: 'Gündüz (08:30-18:00)',
          status: 'aktif',
          isgCertName: 'Temel İSG & Mesleki Yeterlilik',
          isgExpiryDate: '2027-11-01',
          healthCheckDate: '2027-06-01',
          isgStatus: 'gecerli',
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      setShowCreateModal(false);
      showTempUserNotice(
        L(
          `${newAccount.displayName} (${newAccount.username}) hesabı oluşturuldu ve yetkilendirildi.`,
          `Account ${newAccount.displayName} (${newAccount.username}) created and authorized.`,
        ),
      );
    } catch (err) {
      setCreateError(mapProvisioningError(err));
    } finally {
      setCreateBusy(false);
    }
  };

  const handleOpenEditUser = (u: UserProfile) => {
    setEditingUser(u);
    setEditForm({
      userType: u.userType || (u.role === 'musteri' ? 'external_client' : 'internal'),
      role: u.role,
      jobTitle: u.jobTitle || ROLE_LABELS[u.role],
      department: u.department,
      stationCode: u.stationCode || 'all',
      brandId: u.brandId || data.brands[0]?.id || '',
      active: u.active !== false,
      permissions: u.permissions || getDefaultPermissionsForRole(u.role),
      clientPermissions: u.clientPermissions
        ? { ...DEFAULT_CLIENT_PERMISSIONS, ...u.clientPermissions }
        : { ...DEFAULT_CLIENT_PERMISSIONS },
    });
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !user || !editingUser) return;
    setEditBusy(true);
    try {
      const selectedBrand =
        editForm.userType === 'external_client'
          ? data.brands.find((b) => b.id === editForm.brandId)
          : undefined;
      const roleToSave: UserRole =
        editForm.userType === 'external_client' ? 'musteri' : editForm.role;
      const permsToSave =
        editForm.userType === 'external_client'
          ? getDefaultPermissionsForRole('musteri')
          : editForm.permissions;

      await updateDoc(doc(db, 'users', editingUser.uid), {
        userType: editForm.userType,
        username: (editingUser.username || editingUser.displayName.toLowerCase().replace(/\s+/g, '.')).slice(0, 80),
        role: roleToSave,
        jobTitle:
          editForm.userType === 'external_client'
            ? 'Marka Yetkilisi'
            : editForm.jobTitle.trim().slice(0, 80) || ROLE_LABELS[roleToSave],
        department:
          editForm.userType === 'external_client'
            ? 'Marka Yetkilisi'
            : editForm.department.trim().slice(0, 60) || 'Üretim',
        stationCode: editForm.userType === 'external_client' ? 'all' : editForm.stationCode,
        brandId: selectedBrand ? selectedBrand.id : '',
        brandName: selectedBrand ? selectedBrand.name : '',
        permissions: permsToSave,
        ...(editForm.userType === 'external_client'
          ? { clientPermissions: editForm.clientPermissions }
          : {}),
        active: editForm.active,
        updatedAt: serverTimestamp(),
      });

      if (editForm.userType === 'internal' && roleToSave === 'admin' && editForm.active) {
        await setDoc(doc(db, 'admins', editingUser.uid), {
          uid: editingUser.uid,
          grantedBy: user.uid,
          createdAt: serverTimestamp(),
        });
      } else {
        try {
          await deleteDoc(doc(db, 'admins', editingUser.uid));
        } catch {
          // Ignore if no admin record existed
        }
      }

      if (selectedBrand) {
        await handleSyncBrandUid(selectedBrand.id, editingUser.uid);
      }

      setEditingUser(null);
      showTempUserNotice(
        L(
          `${editingUser.displayName} kullanıcısının yetkileri güncellendi.`,
          `Permissions updated for ${editingUser.displayName}.`,
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${editingUser.uid}`);
    } finally {
      setEditBusy(false);
    }
  };

  const exportProductionCsv = () => {
    downloadCsv(
      'cross-yapi-uretim-is-emirleri.csv',
      lang === 'en'
        ? ['Work Order Code', 'Brand', 'Project', 'Quantity', 'Active Station', 'Status', 'Deadline']
        : ['İş Emri Kodu', 'Marka', 'Proje', 'Adet', 'Aktif İstasyon', 'Durum', 'Termin'],
      data.workOrders.map((w) => [
        w.code,
        w.brandName,
        w.projectTitle,
        w.quantity,
        w.currentStation,
        w.stationStatus,
        w.deadline,
      ]),
    );
  };

  const exportInventoryCsv = () => {
    downloadCsv(
      'cross-yapi-stok-listesi.csv',
      lang === 'en'
        ? [
            'SKU',
            'Material',
            'Category',
            'Unit',
            'Physical Stock',
            'Reserved',
            'Critical Threshold',
            'Unit Cost',
          ]
        : [
            'SKU',
            'Malzeme',
            'Kategori',
            'Birim',
            'Fiziki Stok',
            'Rezerve',
            'Kritik Eşik',
            'Birim Maliyet',
          ],
      data.materials.map((m) => [
        m.sku,
        m.name,
        m.category,
        m.unit,
        m.stockQty,
        m.reservedQty,
        m.criticalLevel,
        m.unitCost,
      ]),
    );
  };

  const exportFullJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      company: companyForm,
      brands: data.brands,
      projects: data.projects,
      workOrders: data.workOrders,
      materials: data.materials,
      invoices: data.invoices,
      employees: data.employees,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cross-yapi-erp-senkronizasyon.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const filteredUsers = data.teamUsers.filter((u) => {
    if (userFilter === 'unprovisioned') return false;
    const type: UserType = u.userType || (u.role === 'musteri' ? 'external_client' : 'internal');
    return userFilter === 'all' || type === userFilter;
  });

  const internalUserNames = new Set(
    data.teamUsers
      .filter((u) => (u.userType || (u.role === 'musteri' ? 'external_client' : 'internal')) === 'internal')
      .map((u) => u.displayName.trim().toLowerCase()),
  );

  const unprovisionedEmployees = data.employees.filter(
    (emp) => !internalUserNames.has(emp.fullName.trim().toLowerCase()),
  );

  const internalCount = data.teamUsers.filter(
    (u) => (u.userType || (u.role === 'musteri' ? 'external_client' : 'internal')) === 'internal',
  ).length;
  const externalCount = data.teamUsers.filter(
    (u) =>
      (u.userType || (u.role === 'musteri' ? 'external_client' : 'internal')) ===
      'external_client',
  ).length;

  return (
    <div className="space-y-6">
      {/* Appearance & Language Preferences */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-2.5">
          <Palette className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-1 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {L('Görünüm, Tema & Dil Tercihi', 'Appearance, Theme & Language')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {L(
                'Sistem arayüz dilini (Türkçe / İngilizce) ve TV panosu tonlarındaki göz yormayan koyu temayı buradan yönetebilirsiniz.',
                'Switch interface language (Turkish / English) and toggle the Factory-TV inspired eye-comfort dark theme.',
              )}
            </p>
          </div>
        </div>
        <ThemeLanguageControls />
      </section>

      {/* Cloud Team Users, Client Portal Accounts & Module Permissions */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <Shield className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-1 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {L(
                  'İç Personel, Marka Yetkilileri & Modül Yetkileri',
                  'Internal Staff, Brand Representatives & Module Permissions',
                )}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {L(
                  'Personelin hangi bölümleri görebileceğini veya işlem yapabileceğini belirleyin; marka yetkililerine özel kullanıcı adı ve şifre tahsis edin.',
                  'Control which modules each employee can view or edit, and issue dedicated username and password accounts to brand representatives.',
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setUserFilter('all')}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  userFilter === 'all'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {L('Tümü', 'All')} ({data.teamUsers.length})
              </button>
              <button
                type="button"
                onClick={() => setUserFilter('internal')}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  userFilter === 'internal'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {L('İç Personel', 'Internal Staff')} ({internalCount})
              </button>
              <button
                type="button"
                onClick={() => setUserFilter('external_client')}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  userFilter === 'external_client'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {L('Marka Yetkilisi', 'Brand Rep')} ({externalCount})
              </button>
              <button
                type="button"
                onClick={() => setUserFilter('unprovisioned')}
                className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  userFilter === 'unprovisioned'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {L('Hesap Bekleyen İK', 'Unprovisioned HR')} ({unprovisionedEmployees.length})
              </button>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => handleOpenCreateModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{L('Yeni Kullanıcı / Marka Yetkilisi', 'New User / Brand Rep')}</span>
              </button>
            )}
          </div>
        </div>

        {userNotice && (
          <div className="mx-5 mt-4 p-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 rounded-lg text-xs font-medium text-emerald-800 dark:text-emerald-300">
            {userNotice}
          </div>
        )}

        {userFilter !== 'unprovisioned' && unprovisionedEmployees.length > 0 && isAdmin && (
          <div className="mx-5 mt-4 p-3.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-white">
                {L('İK, Bordro & İSG', 'HR, Payroll & HSE')}
              </strong>{' '}
              {L('listesindeki', 'roster has')}{' '}
              <strong className="text-slate-900 dark:text-white">
                {unprovisionedEmployees.length}
              </strong>{' '}
              {L(
                'atölye personeli için henüz sistem giriş hesabı (kullanıcı adı ve şifre) tanımlanmamış.',
                'workshop staff members without system login credentials yet.',
              )}
            </div>
            <button
              type="button"
              onClick={() => setUserFilter('unprovisioned')}
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              {L('Hesap Bekleyenleri Gör', 'View Pending Accounts')} ({unprovisionedEmployees.length})
            </button>
          </div>
        )}

        {userFilter === 'unprovisioned' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                  <th className="py-3 px-4 font-medium">{L('İK Personeli', 'HR Employee')}</th>
                  <th className="py-3 px-4 font-medium">
                    {L('Unvan & Departman', 'Title & Department')}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {L('Atölye İstasyonu', 'Workshop Station')}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {L('Sistem Erişimi', 'System Access')}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">{L('İşlem', 'Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {unprovisionedEmployees.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500 dark:text-slate-400">
                      {L(
                        'İK listesindeki tüm personeller için sistem giriş hesabı oluşturulmuş.',
                        'All employees in the HR roster already have system login accounts.',
                      )}
                    </td>
                  </tr>
                ) : (
                  unprovisionedEmployees.map((emp) => (
                    <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3.5 px-4 font-semibold text-slate-900 dark:text-white">
                        {emp.fullName}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {emp.roleTitle}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {emp.department}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                        {getLocalizedStationLabel(emp.stationCode, lang)}
                      </td>
                      <td className="py-3.5 px-4 text-amber-700 dark:text-amber-400 font-medium">
                        {L('Giriş Hesabı Yok', 'No Login Account')}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={() => handleOpenCreateModal(emp)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-md cursor-pointer"
                          >
                            <UserPlus className="w-3.5 h-3.5" />
                            <span>{L('Hesap & Yetki Aç', 'Provision Account')}</span>
                          </button>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">
                            {L('Yönetici Yetkisi', 'Admin Only')}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                  <th className="py-3 px-4 font-medium">
                    {L('Kullanıcı & Hesap Tipi', 'User & Account Type')}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {L('Unvan / Departman veya Marka', 'Title / Department or Brand')}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {L('Yetki Rolü & İstasyon', 'Role & Station')}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {L('Erişim Özeti', 'Access Summary')}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">
                    {L('Yönetim', 'Manage')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredUsers.map((u) => {
                  const uType: UserType =
                    u.userType || (u.role === 'musteri' ? 'external_client' : 'internal');
                  const perms = u.permissions || getDefaultPermissionsForRole(u.role);
                  const editCount = ALL_MODULE_KEYS.filter((k) => perms[k] === 'edit').length;
                  const viewCount = ALL_MODULE_KEYS.filter((k) => perms[k] === 'view').length;
                  const cPerms: ClientPermissions = {
                    ...DEFAULT_CLIENT_PERMISSIONS,
                    ...(u.clientPermissions || {}),
                  };
                  const clientEditCount = ALL_CLIENT_MODULE_KEYS.filter(
                    (k) => cPerms[k] === 'edit',
                  ).length;
                  const clientViewCount = ALL_CLIENT_MODULE_KEYS.filter(
                    (k) => cPerms[k] === 'view',
                  ).length;
                  const stationLabel = getLocalizedStationLabel(u.stationCode, lang);

                  return (
                    <tr key={u.uid} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {u.displayName}
                          {u.active === false && (
                            <span className="ml-2 text-red-600 dark:text-red-400 font-medium">
                              {L('· Askıda', '· Suspended')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {uType === 'external_client'
                            ? L('Marka Yetkilisi', 'Brand Representative')
                            : L('İç Personel', 'Internal Staff')}
                          {u.username ? ` · @${u.username}` : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                        {uType === 'external_client' ? (
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {L('Marka:', 'Brand:')} {u.brandName || L('Atanmamış', 'Unassigned')}
                          </span>
                        ) : (
                          <div>
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {u.jobTitle || getLocalizedRoleLabel(u.role, lang)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                              {u.department}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {getLocalizedRoleLabel(u.role, lang)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {uType === 'external_client'
                            ? L('Marka Portalı', 'Brand Portal')
                            : stationLabel}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300 tabular-nums">
                        {uType === 'external_client' ? (
                          clientEditCount === 0 && clientViewCount === 0 ? (
                            <span className="text-red-600 dark:text-red-400 font-medium">
                              {L('Tüm Portal Erişimi Kapalı', 'Portal Access Disabled')}
                            </span>
                          ) : (
                            <span>
                              {clientEditCount} {L('Tam İşlem', 'Edit')} · {clientViewCount}{' '}
                              {L('Sadece Gör', 'View')}
                              {cPerms.quoteView === 'view'
                                ? L(' · Teklif PDF Açık', ' · Quote PDF Open')
                                : ''}
                            </span>
                          )
                        ) : u.role === 'admin' ? (
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {L('Tüm Modüller Tam Yetki', 'Full Access to All Modules')}
                          </span>
                        ) : (
                          <span>
                            {editCount} {L('Tam İşlem', 'Edit')} · {viewCount}{' '}
                            {L('Sadece Gör', 'View')}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={() => handleOpenEditUser(u)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" />
                            <span>{L('Yetkileri Düzenle', 'Edit Permissions')}</span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500">
                            <Lock className="w-3.5 h-3.5" />
                            <span>{L('Yönetici', 'Admin')}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Corporate Profile */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex items-center gap-2 pb-4 border-b border-slate-100 dark:border-slate-800">
          <Building2 className="w-4 h-4 text-slate-700 dark:text-slate-300" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {L('Cross Yapı Tasarım Kurumsal Bilgiler', 'Cross Yapı Tasarım Corporate Profile')}
          </h2>
        </div>

        <form onSubmit={handleSaveCompany} className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="md:col-span-2">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              {L('Ticari Ünvan', 'Company Legal Name')}
            </label>
            <input
              disabled={!isAdmin || !canEdit}
              value={companyForm.companyName}
              onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              {L('Üretim Tesisi Adresi', 'Production Facility Address')}
            </label>
            <input
              disabled={!isAdmin || !canEdit}
              value={companyForm.address}
              onChange={(e) => setCompanyForm({ ...companyForm, address: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              {L('Telefon', 'Phone')}
            </label>
            <input
              disabled={!isAdmin || !canEdit}
              value={companyForm.phone}
              onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              {L('Kurumsal E-posta', 'Corporate Email')}
            </label>
            <input
              disabled={!isAdmin || !canEdit}
              value={companyForm.email}
              onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              {L('Web Sitesi', 'Website')}
            </label>
            <input
              disabled={!isAdmin || !canEdit}
              value={companyForm.website}
              onChange={(e) => setCompanyForm({ ...companyForm, website: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              {L('Vergi Dairesi', 'Tax Office')}
            </label>
            <input
              disabled={!isAdmin || !canEdit}
              value={companyForm.taxOffice}
              onChange={(e) => setCompanyForm({ ...companyForm, taxOffice: e.target.value })}
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm disabled:bg-slate-50 dark:disabled:bg-slate-800/50"
            />
          </div>

          {isAdmin && canEdit && (
            <div className="md:col-span-2 flex items-center justify-between pt-2">
              <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                {savedNotice
                  ? L('Kurumsal bilgiler buluta kaydedildi.', 'Corporate profile saved to cloud.')
                  : ''}
              </span>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Bilgileri Güncelle', 'Update Profile')}
              </button>
            </div>
          )}
        </form>
      </section>

      {/* Stand Types Catalog Management */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-start gap-2.5">
            <Layers className="w-4 h-4 text-slate-700 dark:text-slate-300 mt-1 shrink-0" />
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Stand Tipleri Kataloğu', 'Display Stand Types Catalog')} ({currentStandTypes.length})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {L(
                  'Proje ve sipariş oluşturma ekranındaki Stand Tipi listesini buradan (veya proje oluşturma ekranından doğrudan) ekleyebilir, yeniden adlandırabilir veya kaldırabilirsiniz.',
                  'Add, rename, or remove stand types available during project and order creation.',
                )}
              </p>
            </div>
          </div>
        </div>

        {isAdmin && canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              maxLength={80}
              value={newStandTypeInput}
              onChange={(e) => setNewStandTypeInput(e.target.value)}
              placeholder={L(
                'Yeni stand tipi adı (örn: Teşhir Kulesi, Karşılama Desk)...',
                'New stand type name (e.g. Display Tower, Reception Desk)...',
              )}
              className="flex-1 min-w-[240px] px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg"
            />
            <button
              type="button"
              disabled={standTypeBusy || !newStandTypeInput.trim()}
              onClick={() => {
                const val = newStandTypeInput.trim().slice(0, 80);
                if (!val) return;
                void persistStandTypes([...currentStandTypes, val]);
                setNewStandTypeInput('');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L('Stand Tipi Ekle', 'Add Stand Type')}</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {currentStandTypes.map((st, idx) => {
            const isEditing = editingStandTypeIdx === idx;
            return (
              <div
                key={`${st}_${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs"
              >
                {isEditing ? (
                  <div className="flex items-center gap-1.5 flex-1">
                    <input
                      type="text"
                      maxLength={80}
                      value={editingStandTypeVal}
                      onChange={(e) => setEditingStandTypeVal(e.target.value)}
                      className="flex-1 px-2 py-1 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-600 text-slate-900 dark:text-slate-100 rounded text-xs"
                    />
                    <button
                      type="button"
                      disabled={standTypeBusy || !editingStandTypeVal.trim()}
                      onClick={() => {
                        const next = currentStandTypes.map((x, i) =>
                          i === idx ? editingStandTypeVal.trim().slice(0, 80) : x,
                        );
                        void persistStandTypes(next);
                        setEditingStandTypeIdx(null);
                      }}
                      className="p-1 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 rounded cursor-pointer"
                      title={L('Kaydet', 'Save')}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingStandTypeIdx(null)}
                      className="p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700 rounded cursor-pointer"
                      title={L('Vazgeç', 'Cancel')}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {getLocalizedStandType(st, lang)}
                    </span>
                    {isAdmin && canEdit && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStandTypeIdx(idx);
                            setEditingStandTypeVal(st);
                          }}
                          className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded cursor-pointer"
                          title={L('Düzenle', 'Edit')}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        {currentStandTypes.length > 1 && (
                          <button
                            type="button"
                            disabled={standTypeBusy}
                            onClick={() => {
                              const next = currentStandTypes.filter((_, i) => i !== idx);
                              void persistStandTypes(next);
                            }}
                            className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                            title={L('Kaldır', 'Remove')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* External ERP / Accounting Data Export & Sync */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            {L('Entegrasyon & Veri Aktarımı', 'Integrations & Data Export')}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            {L(
              'Muhasebe, dış ERP veya İK yazılımlarıyla veri aktarımı ve senkronizasyon için güncel tabloları dışa aktarın.',
              'Export live datasets to integrate or synchronize with external accounting, ERP, or HR systems.',
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={exportProductionCsv}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{L('Üretim İş Emirleri (CSV)', 'Production Work Orders (CSV)')}</span>
          </button>
          <button
            type="button"
            onClick={exportInventoryCsv}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{L('Stok & Maliyet Kataloğu (CSV)', 'Inventory & Cost Catalog (CSV)')}</span>
          </button>
          <button
            type="button"
            onClick={exportFullJson}
            className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{L('Tam ERP Senkronizasyon Paketi (JSON)', 'Full ERP Sync Package (JSON)')}</span>
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                disabled={seedBusy}
                onClick={async () => {
                  if (!user) return;
                  setSeedBusy(true);
                  setSeedError(null);
                  try {
                    const res = await seedFactoryData(user.uid);
                    if (res.addedEmployees === 0 && res.addedProjects === 0 && res.addedWorkOrders === 0) {
                      showTempUserNotice(
                        L(
                          'Tüm 30 personel, 20 proje ve 25 örnek iş emri zaten güncel.',
                          'All 30 staff, 20 projects, and 25 sample work orders are already up to date.',
                        ),
                      );
                    } else {
                      showTempUserNotice(
                        L(
                          `Senkronizasyon tamamlandı: +${res.addedEmployees} personel, +${res.addedProjects} proje, +${res.addedWorkOrders} iş emri eklendi.`,
                          `Sync completed: +${res.addedEmployees} staff, +${res.addedProjects} projects, +${res.addedWorkOrders} work orders added.`,
                        ),
                      );
                    }
                  } catch (err) {
                    setSeedError(
                      err instanceof Error
                        ? err.message
                        : L(
                            'Örnek veriler senkronize edilirken bir hata oluştu.',
                            'Error synchronizing sample data.',
                          ),
                    );
                  } finally {
                    setSeedBusy(false);
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
              >
                <span>
                  {seedBusy
                    ? L('Senkronize Ediliyor...', 'Syncing...')
                    : L(
                        'Örnek Verileri Yükle (30 Personel · 25 İş)',
                        'Load Sample Data (30 Staff · 25 Orders)',
                      )}
                </span>
              </button>

              {confirmResetWo ? (
                <div className="inline-flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={async () => {
                      if (!user) return;
                      setSeedBusy(true);
                      setSeedError(null);
                      try {
                        const res = await resetAndSeedWorkOrders(user.uid);
                        setConfirmResetWo(false);
                        showTempUserNotice(
                          L(
                            `İş emirleri sıfırlandı: ${res.deletedWorkOrders} eski kayıt temizlendi, ${res.addedWorkOrders} yeni örnek iş emri yüklendi.`,
                            `Work orders reset: ${res.deletedWorkOrders} removed, ${res.addedWorkOrders} sample orders loaded.`,
                          ),
                        );
                      } catch (err) {
                        setSeedError(
                          err instanceof Error
                            ? err.message
                            : L(
                                'İş emirleri sıfırlanırken bir hata oluştu.',
                                'Error resetting work orders.',
                              ),
                        );
                      } finally {
                        setSeedBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {seedBusy
                        ? L('Sıfırlanıyor & 25 İş Yükleniyor...', 'Resetting & Loading 25 Orders...')
                        : L(
                            `Onayla (${data.workOrders.length} Sil · 25 Yükle)`,
                            `Confirm (Delete ${data.workOrders.length} · Load 25)`,
                          )}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={() => setConfirmResetWo(false)}
                    className="px-3 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {L('Vazgeç', 'Cancel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={seedBusy}
                  onClick={() => {
                    setConfirmResetAll(false);
                    setConfirmWipeAll(false);
                    setConfirmResetWo(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {L('İş Emirlerini Sıfırla & 25 İş Yükle', 'Reset & Seed 25 Work Orders')}
                  </span>
                </button>
              )}

              {confirmResetAll ? (
                <div className="inline-flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={async () => {
                      if (!user) return;
                      setSeedBusy(true);
                      setSeedError(null);
                      try {
                        const res = await resetAndSeedProjectsAndWorkOrders(user.uid);
                        setConfirmResetAll(false);
                        showTempUserNotice(
                          L(
                            `Örnek projeler ve iş emirleri sıfırlandı: ${res.deletedProjects} proje ve ${res.deletedWorkOrders} iş emri temizlendi; ${res.addedProjects} proje, ${res.addedWorkOrders} iş emri yüklendi.`,
                            `Projects and work orders reset: ${res.deletedProjects} projects & ${res.deletedWorkOrders} work orders cleared; ${res.addedProjects} projects & ${res.addedWorkOrders} work orders loaded.`,
                          ),
                        );
                      } catch (err) {
                        setSeedError(
                          err instanceof Error
                            ? err.message
                            : L(
                                'Örnek projeler ve iş emirleri sıfırlanırken hata oluştu.',
                                'Error resetting sample projects & work orders.',
                              ),
                        );
                      } finally {
                        setSeedBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>
                      {seedBusy
                        ? L('Projeler & İşler Sıfırlanıyor...', 'Resetting Projects & Orders...')
                        : L(
                            `Onayla (${data.projects.length} Proje · ${data.workOrders.length} İş Sil)`,
                            `Confirm (Delete ${data.projects.length} Projects · ${data.workOrders.length} Orders)`,
                          )}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={() => setConfirmResetAll(false)}
                    className="px-3 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {L('Vazgeç', 'Cancel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={seedBusy}
                  onClick={() => {
                    setConfirmResetWo(false);
                    setConfirmWipeAll(false);
                    setConfirmResetAll(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-amber-50 dark:bg-amber-950/50 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-amber-900 dark:text-amber-300 border border-amber-200 dark:border-amber-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>
                    {L(
                      'Örnek Projeleri & İş Emirlerini Sıfırla (20/25)',
                      'Reset Sample Projects & Orders (20/25)',
                    )}
                  </span>
                </button>
              )}

              {confirmWipeAll ? (
                <div className="inline-flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={async () => {
                      if (!user) return;
                      setSeedBusy(true);
                      setSeedError(null);
                      try {
                        const res = await clearAllSampleData({
                          clearVehicles: false,
                          clearCatalogAndHr: true,
                        });
                        setConfirmWipeAll(false);
                        showTempUserNotice(
                          L(
                            `Temiz başlangıç tamamlandı: ${res.deletedTotal} örnek kayıt silindi (${data.vehicles.length} araç korundu).`,
                            `Clean slate completed: ${res.deletedTotal} sample records deleted (${data.vehicles.length} vehicles preserved).`,
                          ),
                        );
                      } catch (err) {
                        setSeedError(
                          err instanceof Error
                            ? err.message
                            : L('Tüm örnek veriler silinirken hata oluştu.', 'Error clearing sample data.'),
                        );
                      } finally {
                        setSeedBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-red-600 hover:bg-red-700 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {seedBusy
                        ? L('Siliniyor...', 'Deleting...')
                        : L('Filoyu Koru · Tüm Verileri Sil', 'Keep Fleet · Delete All Data')}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={async () => {
                      if (!user) return;
                      setSeedBusy(true);
                      setSeedError(null);
                      try {
                        const res = await clearAllSampleData({
                          clearVehicles: true,
                          clearCatalogAndHr: true,
                        });
                        setConfirmWipeAll(false);
                        showTempUserNotice(
                          L(
                            `Tüm veriler (araç filosu dahil) tamamen silindi: ${res.deletedTotal} kayıt kaldırıldı.`,
                            `All data (including fleet) permanently cleared: ${res.deletedTotal} records removed.`,
                          ),
                        );
                      } catch (err) {
                        setSeedError(
                          err instanceof Error
                            ? err.message
                            : L('Tüm veriler silinirken hata oluştu.', 'Error clearing all data.'),
                        );
                      } finally {
                        setSeedBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-red-800 hover:bg-red-900 text-white rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{L('Filo Dahil Her Şeyi Sil', 'Delete Everything Incl. Fleet')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={seedBusy}
                    onClick={() => setConfirmWipeAll(false)}
                    className="px-3 py-2.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    {L('Vazgeç', 'Cancel')}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={seedBusy}
                  onClick={() => {
                    setConfirmResetWo(false);
                    setConfirmResetAll(false);
                    setConfirmWipeAll(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/50 text-red-900 dark:text-red-300 border border-red-200 dark:border-red-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{L('Tüm Verileri Sil (Temiz Başlangıç)', 'Clear All Data (Clean Start)')}</span>
                </button>
              )}
            </>
          )}
        </div>
        {seedError && (
          <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300">
            {seedError}
          </div>
        )}
      </section>

      {/* CREATE NEW USER / CLIENT REP MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateUser}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {L('Yeni Kullanıcı / Marka Yetkilisi Tanımla', 'Create User / Brand Representative')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {L(
                    'Kullanıcı adı ve şifre oluşturun; iç personel modül yetkilerini veya marka yetkilisi hesabını atayın.',
                    'Create username & password credentials and assign internal module permissions or a brand portal account.',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Account Type Toggle */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() =>
                  setNewAccount((a) => ({
                    ...a,
                    userType: 'internal',
                    role: 'personel',
                    department: 'Atölye Üretim',
                    permissions: getDefaultPermissionsForRole('personel'),
                  }))
                }
                className={`py-2 px-3 text-xs font-medium rounded-md cursor-pointer ${
                  newAccount.userType === 'internal'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {L('İç Personel Hesabı', 'Internal Staff Account')}
              </button>
              <button
                type="button"
                onClick={() =>
                  setNewAccount((a) => ({
                    ...a,
                    userType: 'external_client',
                    role: 'musteri',
                    department: 'Marka Yetkilisi',
                    permissions: getDefaultPermissionsForRole('musteri'),
                  }))
                }
                className={`py-2 px-3 text-xs font-medium rounded-md cursor-pointer ${
                  newAccount.userType === 'external_client'
                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {L('Marka Yetkilisi (Portal)', 'Brand Representative (Portal)')}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Ad Soyad', 'Full Name')}
                </label>
                <input
                  required
                  value={newAccount.displayName}
                  onChange={(e) => setNewAccount({ ...newAccount, displayName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  placeholder={
                    newAccount.userType === 'external_client'
                      ? L('Örn: Selin Demir', 'e.g. Selin Demir')
                      : L('Örn: Hasan Şahin', 'e.g. Hasan Sahin')
                  }
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Kullanıcı Adı (Giriş İçin)', 'Username (For Sign-In)')}
                </label>
                <input
                  required
                  value={newAccount.username}
                  onChange={(e) => setNewAccount({ ...newAccount, username: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm font-mono"
                  placeholder={
                    newAccount.userType === 'external_client' ? 'flormar.yetkili' : 'hasan.usta'
                  }
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Tahsis Edilen Şifre (En az 6 karakter)', 'Assigned Password (Min 6 chars)')}
                </label>
                <input
                  required
                  minLength={6}
                  type="text"
                  value={newAccount.password}
                  onChange={(e) => setNewAccount({ ...newAccount, password: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm font-mono"
                  placeholder={L('En az 6 karakter', 'Min 6 characters')}
                />
              </div>

              {newAccount.userType === 'external_client' ? (
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Bağlı Kozmetik Markası', 'Linked Cosmetic Brand')}
                  </label>
                  <select
                    required
                    value={newAccount.brandId}
                    onChange={(e) => setNewAccount({ ...newAccount, brandId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  >
                    <option value="">{L('Marka seçin...', 'Select brand...')}</option>
                    {data.brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Unvan / Görev', 'Job Title')}
                    </label>
                    <input
                      required
                      value={newAccount.jobTitle}
                      onChange={(e) =>
                        setNewAccount({ ...newAccount, jobTitle: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                      placeholder={L('Örn: Boyahane & Lake Şefi', 'e.g. Paint Shop Supervisor')}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Departman', 'Department')}
                    </label>
                    <input
                      required
                      value={newAccount.department}
                      onChange={(e) =>
                        setNewAccount({ ...newAccount, department: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Rol Şablonu', 'Role Template')}
                    </label>
                    <select
                      value={newAccount.role}
                      onChange={(e) => {
                        const nextRole = e.target.value as UserRole;
                        setNewAccount({
                          ...newAccount,
                          role: nextRole,
                          permissions: getDefaultPermissionsForRole(nextRole),
                        });
                      }}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    >
                      {(Object.keys(ROLE_LABELS) as UserRole[])
                        .filter((k) => k !== 'musteri')
                        .map((k) => (
                          <option key={k} value={k}>
                            {getLocalizedRoleLabel(k, lang)}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('İstasyon Müdahale Yetkisi', 'Station Assignment Scope')}
                    </label>
                    <select
                      value={newAccount.stationCode}
                      onChange={(e) =>
                        setNewAccount({
                          ...newAccount,
                          stationCode: e.target.value as StationFilterCode,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    >
                      <option value="all">{L('Tüm İstasyonlar', 'All Stations')}</option>
                      {localizedStations.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {L(
                        'Belirli bir istasyon seçilirse sorumlu yalnızca kendi departmanının işlerini görür.',
                        'If a specific station is chosen, the supervisor only sees work in their assigned department.',
                      )}
                    </p>
                  </div>
                </>
              )}
            </div>

            {/* Granular 10-Module Permission Matrix for Internal Staff */}
            {newAccount.userType === 'internal' && (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">
                    {L('Bölüm Bazlı Erişim ve Müdahale Yetkileri', 'Module Access & Action Permissions')}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {L(
                      'Yok: Göremez · Sadece Gör: Değişiklik yapamaz · Tam İşlem: Düzenleyebilir',
                      'None: Hidden · View Only: Read-only · Full Access: Can edit',
                    )}
                  </div>
                </div>
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                  {ALL_MODULE_KEYS.map((mod) => (
                    <div
                      key={mod}
                      className="flex items-center justify-between gap-4 px-3.5 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {getLocalizedModuleLabel(mod, lang)}
                      </span>
                      <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-md">
                        {(['none', 'view', 'edit'] as AccessLevel[]).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() =>
                              setNewAccount((a) => ({
                                ...a,
                                permissions: { ...a.permissions, [mod]: lvl },
                              }))
                            }
                            className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                              newAccount.permissions[mod] === lvl
                                ? lvl === 'edit'
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                                  : lvl === 'view'
                                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                                    : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {accessLabels[lvl]}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Optional HR Sync Checkbox for new internal users */}
            {newAccount.userType === 'internal' &&
              !data.employees.some(
                (em) =>
                  em.fullName.trim().toLowerCase() === newAccount.displayName.trim().toLowerCase(),
              ) && (
                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={alsoAddToHr}
                    onChange={(e) => setAlsoAddToHr(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600"
                  />
                  <span>
                    {L(
                      'İK, Bordro & İSG personel listesine de otomatik kaydet',
                      'Also register automatically in HR, Payroll & HSE staff roster',
                    )}
                  </span>
                </label>
              )}

            {newAccount.userType === 'external_client' && (
              <ClientPermissionsMatrix
                value={newAccount.clientPermissions}
                onChange={(next) =>
                  setNewAccount((a) => ({ ...a, clientPermissions: next }))
                }
              />
            )}

            {createError && (
              <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300">
                {createError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={createBusy}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {createBusy
                    ? L('Oluşturuluyor...', 'Creating...')
                    : L('Kullanıcıyı Oluştur', 'Create User')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* EDIT EXISTING USER PERMISSIONS MODAL */}
      {editingUser && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveUserEdit}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {L('Yetki Düzenle:', 'Edit Permissions:')} {editingUser.displayName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {editingUser.username ? `@${editingUser.username}` : editingUser.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Hesap Türü', 'Account Type')}
                </label>
                <select
                  value={editForm.userType}
                  onChange={(e) => {
                    const nextType = e.target.value as UserType;
                    setEditForm({
                      ...editForm,
                      userType: nextType,
                      role: nextType === 'external_client' ? 'musteri' : 'personel',
                      permissions: getDefaultPermissionsForRole(
                        nextType === 'external_client' ? 'musteri' : 'personel',
                      ),
                    });
                  }}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                >
                  <option value="internal">{L('İç Personel', 'Internal Staff')}</option>
                  <option value="external_client">
                    {L('Marka Yetkilisi', 'Brand Representative')}
                  </option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Hesap Durumu', 'Account Status')}
                </label>
                <select
                  value={editForm.active ? 'active' : 'suspended'}
                  onChange={(e) =>
                    setEditForm({ ...editForm, active: e.target.value === 'active' })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                >
                  <option value="active">{L('Aktif (Giriş Yapabilir)', 'Active (Can Sign In)')}</option>
                  <option value="suspended">
                    {L('Askıya Alındı (Erişimi Engelli)', 'Suspended (Blocked)')}
                  </option>
                </select>
              </div>

              {editForm.userType === 'external_client' ? (
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Bağlı Kozmetik Marka', 'Linked Cosmetic Brand')}
                  </label>
                  <select
                    required
                    value={editForm.brandId}
                    onChange={(e) => setEditForm({ ...editForm, brandId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  >
                    <option value="">{L('Marka seçin...', 'Select brand...')}</option>
                    {data.brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Unvan / Görev', 'Job Title')}
                    </label>
                    <input
                      required
                      value={editForm.jobTitle}
                      onChange={(e) =>
                        setEditForm({ ...editForm, jobTitle: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                      placeholder={L('Örn: Ahşap CNC Ustabaşı', 'e.g. Wood CNC Foreman')}
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Departman', 'Department')}
                    </label>
                    <input
                      required
                      value={editForm.department}
                      onChange={(e) =>
                        setEditForm({ ...editForm, department: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Rol Şablonu', 'Role Template')}
                    </label>
                    <select
                      value={editForm.role}
                      onChange={(e) => {
                        const r = e.target.value as UserRole;
                        setEditForm({
                          ...editForm,
                          role: r,
                          permissions: getDefaultPermissionsForRole(r),
                        });
                      }}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    >
                      {(Object.keys(ROLE_LABELS) as UserRole[])
                        .filter((k) => k !== 'musteri')
                        .map((k) => (
                          <option key={k} value={k}>
                            {getLocalizedRoleLabel(k, lang)}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('İstasyon Müdahale Kilidi', 'Station Access Lock')}
                    </label>
                    <select
                      value={editForm.stationCode}
                      onChange={(e) =>
                        setEditForm({
                          ...editForm,
                          stationCode: e.target.value as StationFilterCode,
                        })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    >
                      <option value="all">{L('Tüm İstasyonlar', 'All Stations')}</option>
                      {localizedStations.map((s) => (
                        <option key={s.code} value={s.code}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      {L(
                        'Belirli bir istasyon seçilirse sorumlu yalnızca kendi departmanının işlerini görür.',
                        'If a specific station is selected, the user only sees work assigned to that department.',
                      )}
                    </p>
                  </div>
                </>
              )}
            </div>

            {editForm.userType === 'external_client' ? (
              <ClientPermissionsMatrix
                value={editForm.clientPermissions}
                onChange={(next) =>
                  setEditForm((f) => ({ ...f, clientPermissions: next }))
                }
              />
            ) : (
              <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    {L('Modül Bazlı Yetki Matrisi', 'Module Permission Matrix')}
                  </span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setEditForm((f) => ({
                          ...f,
                          permissions: getDefaultPermissionsForRole(f.role),
                        }))
                      }
                      className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {L('Rol Varsayılanını Yükle', 'Load Role Defaults')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setEditForm((f) => ({
                          ...f,
                          permissions: ALL_MODULE_KEYS.reduce(
                            (acc, k) => ({ ...acc, [k]: 'view' as AccessLevel }),
                            {} as ModulePermissions,
                          ),
                        }))
                      }
                      className="px-2 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      {L('Tümünü Salt Okunur Yap', 'Set All Read-Only')}
                    </button>
                  </div>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
                  {ALL_MODULE_KEYS.map((mod) => (
                    <div
                      key={mod}
                      className="flex items-center justify-between gap-4 px-3.5 py-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {getLocalizedModuleLabel(mod, lang)}
                      </span>
                      <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-md">
                        {(['none', 'view', 'edit'] as AccessLevel[]).map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            onClick={() =>
                              setEditForm((f) => ({
                                ...f,
                                permissions: { ...f.permissions, [mod]: lvl },
                              }))
                            }
                            className={`px-2.5 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                              editForm.permissions[mod] === lvl
                                ? lvl === 'edit'
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                                  : lvl === 'view'
                                    ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                                    : 'bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {accessLabels[lvl]}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 cursor-pointer"
              >
                {editBusy
                  ? L('Kaydediliyor...', 'Saving...')
                  : L('Yetkileri Kaydet', 'Save Permissions')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
