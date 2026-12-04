import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Gauge,
  Pencil,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Truck,
  User,
  Wrench,
  X,
} from 'lucide-react';
import {
  deleteDoc,
  deleteField,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { type AppLang, usePreferences } from '../contexts/PreferencesContext';
import { getLocalizedVehicleProfileLabel, getLocalizedVehicleStatus } from '../i18n/erpLabels';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatDate } from '../lib/format';
import {
  DEFAULT_FLEET_VEHICLES,
  type ShipmentRouteVehicleType,
  type Vehicle,
  VEHICLE_PROFILES,
  type VehicleStatus,
  WORKSPACE_ID,
} from '../types/erp';

interface FleetVehiclesPanelProps {
  vehicles: Vehicle[];
  canEdit: boolean;
  isAdmin: boolean;
}

type FilterMode = 'hepsi' | 'musait' | 'seferde' | 'bakim_ariza' | 'uyari';

function daysUntilDate(dateStr?: string): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T12:00:00`);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  now.setHours(12, 0, 0, 0);
  return Math.round((target.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

export function getVehicleAlerts(
  v: Vehicle,
  lang: AppLang = 'tr',
): {
  level: 'critical' | 'warning' | 'ok';
  reasons: string[];
} {
  const reasons: string[] = [];
  let level: 'critical' | 'warning' | 'ok' = 'ok';
  const loc = lang === 'en' ? 'en-US' : 'tr-TR';

  if (v.status === 'arizali') {
    level = 'critical';
    reasons.push(lang === 'en' ? 'Vehicle out of service / in repair' : 'Araç arızalı / serviste');
  } else if (v.status === 'bakimda') {
    if (level === 'ok') level = 'warning';
    reasons.push(lang === 'en' ? 'Vehicle in scheduled maintenance' : 'Araç periyodik bakımda');
  }

  if (v.faultNotes?.trim()) {
    if (level === 'ok') level = 'warning';
    reasons.push(
      lang === 'en' ? `Fault Note: ${v.faultNotes.trim()}` : `Arıza Notu: ${v.faultNotes.trim()}`,
    );
  }

  const maintDays = daysUntilDate(v.nextMaintenanceDate);
  if (maintDays !== null) {
    if (maintDays < 0) {
      level = 'critical';
      reasons.push(
        lang === 'en'
          ? `Scheduled maintenance overdue by ${Math.abs(maintDays)} days`
          : `Periyodik bakım ${Math.abs(maintDays)} gün gecikti`,
      );
    } else if (maintDays <= 15) {
      if (level === 'ok') level = 'warning';
      reasons.push(
        lang === 'en'
          ? `Maintenance due in ${maintDays} days`
          : `Periyodik bakıma ${maintDays} gün kaldı`,
      );
    }
  }

  if (typeof v.nextMaintenanceKm === 'number' && v.nextMaintenanceKm > 0) {
    const kmLeft = v.nextMaintenanceKm - v.currentKm;
    if (kmLeft <= 0) {
      level = 'critical';
      reasons.push(
        lang === 'en'
          ? `Maintenance KM limit exceeded (${Math.abs(kmLeft).toLocaleString(loc)} km)`
          : `Bakım KM sınırı aşıldı (${Math.abs(kmLeft).toLocaleString(loc)} km)`,
      );
    } else if (kmLeft <= 1500) {
      if (level === 'ok') level = 'warning';
      reasons.push(
        lang === 'en'
          ? `${kmLeft.toLocaleString(loc)} km left until maintenance`
          : `Bakıma ${kmLeft.toLocaleString(loc)} km kaldı`,
      );
    }
  }

  const inspDays = daysUntilDate(v.inspectionDate);
  if (inspDays !== null) {
    if (inspDays < 0) {
      level = 'critical';
      reasons.push(
        lang === 'en'
          ? `Vehicle inspection expired ${Math.abs(inspDays)} days ago`
          : `TÜVTÜRK muayenesi ${Math.abs(inspDays)} gün geçti`,
      );
    } else if (inspDays <= 20) {
      if (level === 'ok') level = 'warning';
      reasons.push(
        lang === 'en' ? `Inspection due in ${inspDays} days` : `Muayeneye ${inspDays} gün kaldı`,
      );
    }
  }

  const insDays = daysUntilDate(v.insuranceExpiryDate);
  if (insDays !== null) {
    if (insDays < 0) {
      level = 'critical';
      reasons.push(
        lang === 'en'
          ? `Insurance expired ${Math.abs(insDays)} days ago`
          : `Sigorta/Kasko ${Math.abs(insDays)} gün geçti`,
      );
    } else if (insDays <= 20) {
      if (level === 'ok') level = 'warning';
      reasons.push(
        lang === 'en'
          ? `Insurance expires in ${insDays} days`
          : `Sigorta/Kasko bitişine ${insDays} gün kaldı`,
      );
    }
  }

  return { level, reasons };
}

export function FleetVehiclesPanel({
  vehicles,
  canEdit,
  isAdmin,
}: FleetVehiclesPanelProps) {
  const { user } = useAuth();
  const { lang, L } = usePreferences();
  const numLocale = lang === 'en' ? 'en-US' : 'tr-TR';
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('hepsi');
  const [seedingDefaults, setSeedingDefaults] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<Vehicle | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [form, setForm] = useState({
    code: '',
    name: '',
    vehicleType: 'kamyonet_3_5t' as ShipmentRouteVehicleType,
    plate: '',
    brandModel: '',
    modelYear: '2023',
    assignedDriverName: '',
    assignedDriverPhone: '',
    currentKm: '0',
    lastMaintenanceDate: '',
    nextMaintenanceDate: '',
    nextMaintenanceKm: '',
    inspectionDate: '',
    insuranceExpiryDate: '',
    status: 'musait' as VehicleStatus,
    faultNotes: '',
    notes: '',
  });

  const sortedVehicles = useMemo(
    () => [...vehicles].sort((a, b) => a.code.localeCompare(b.code, 'tr')),
    [vehicles],
  );

  const missingDefaultVehicles = useMemo(() => {
    const existingIds = new Set(vehicles.map((v) => v.id));
    return DEFAULT_FLEET_VEHICLES.filter((dv) => !existingIds.has(dv.id));
  }, [vehicles]);

  const counts = useMemo(() => {
    let binek = 0;
    let panelvan = 0;
    let kamyonet = 0;
    let kamyon = 0;
    let musait = 0;
    let seferde = 0;
    let bakimAriza = 0;
    let alertsCount = 0;

    for (const v of vehicles) {
      if (v.vehicleType === 'binek') binek += 1;
      else if (v.vehicleType === 'panelvan') panelvan += 1;
      else if (v.vehicleType === 'kamyonet_3_5t') kamyonet += 1;
      else kamyon += 1;

      if (v.status === 'musait') musait += 1;
      else if (v.status === 'seferde') seferde += 1;
      else bakimAriza += 1;

      if (getVehicleAlerts(v, lang).level !== 'ok') alertsCount += 1;
    }

    return { binek, panelvan, kamyonet, kamyon, musait, seferde, bakimAriza, alertsCount };
  }, [vehicles, lang]);

  const filteredVehicles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sortedVehicles.filter((v) => {
      if (filterMode === 'musait' && v.status !== 'musait') return false;
      if (filterMode === 'seferde' && v.status !== 'seferde') return false;
      if (filterMode === 'bakim_ariza' && v.status !== 'bakimda' && v.status !== 'arizali')
        return false;
      if (filterMode === 'uyari' && getVehicleAlerts(v, lang).level === 'ok') return false;

      if (!q) return true;
      return (
        v.code.toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        v.plate.toLowerCase().includes(q) ||
        (v.brandModel || '').toLowerCase().includes(q) ||
        (v.assignedDriverName || '').toLowerCase().includes(q)
      );
    });
  }, [sortedVehicles, filterMode, search, lang]);

  const openNewModal = () => {
    const nextNum = vehicles.length + 1;
    setEditingVehicle(null);
    setErrorMsg(null);
    setForm({
      code: `ARC-${String(nextNum).padStart(2, '0')}`,
      name: '',
      vehicleType: 'kamyonet_3_5t',
      plate: '',
      brandModel: '',
      modelYear: String(new Date().getFullYear()),
      assignedDriverName: '',
      assignedDriverPhone: '',
      currentKm: '0',
      lastMaintenanceDate: new Date().toISOString().slice(0, 10),
      nextMaintenanceDate: '',
      nextMaintenanceKm: '',
      inspectionDate: '',
      insuranceExpiryDate: '',
      status: 'musait',
      faultNotes: '',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEditModal = (v: Vehicle) => {
    setEditingVehicle(v);
    setErrorMsg(null);
    setForm({
      code: v.code,
      name: v.name,
      vehicleType: v.vehicleType,
      plate: v.plate,
      brandModel: v.brandModel || '',
      modelYear: typeof v.modelYear === 'number' ? String(v.modelYear) : '',
      assignedDriverName: v.assignedDriverName || '',
      assignedDriverPhone: v.assignedDriverPhone || '',
      currentKm: String(v.currentKm ?? 0),
      lastMaintenanceDate: v.lastMaintenanceDate || '',
      nextMaintenanceDate: v.nextMaintenanceDate || '',
      nextMaintenanceKm:
        typeof v.nextMaintenanceKm === 'number' ? String(v.nextMaintenanceKm) : '',
      inspectionDate: v.inspectionDate || '',
      insuranceExpiryDate: v.insuranceExpiryDate || '',
      status: v.status,
      faultNotes: v.faultNotes || '',
      notes: v.notes || '',
    });
    setModalOpen(true);
  };

  const handleLoadDefaultFleet = async () => {
    if (!canEdit || !user || missingDefaultVehicles.length === 0) return;
    setSeedingDefaults(true);
    setErrorMsg(null);
    try {
      const batch = writeBatch(db);
      for (const veh of missingDefaultVehicles) {
        batch.set(doc(db, 'vehicles', veh.id), {
          code: veh.code,
          name: veh.name,
          vehicleType: veh.vehicleType,
          plate: veh.plate,
          brandModel: veh.brandModel || '',
          ...(typeof veh.modelYear === 'number' ? { modelYear: veh.modelYear } : {}),
          assignedDriverName: veh.assignedDriverName || '',
          assignedDriverPhone: veh.assignedDriverPhone || '',
          currentKm: veh.currentKm,
          lastMaintenanceDate: veh.lastMaintenanceDate || '',
          nextMaintenanceDate: veh.nextMaintenanceDate || '',
          ...(typeof veh.nextMaintenanceKm === 'number'
            ? { nextMaintenanceKm: veh.nextMaintenanceKm }
            : {}),
          inspectionDate: veh.inspectionDate || '',
          insuranceExpiryDate: veh.insuranceExpiryDate || '',
          status: veh.status,
          faultNotes: veh.faultNotes || '',
          notes: veh.notes || '',
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'vehicles');
    } finally {
      setSeedingDefaults(false);
    }
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || !user) return;

    const code = form.code.trim().toUpperCase().slice(0, 32);
    const name = form.name.trim().slice(0, 120);
    const plate = form.plate.trim().toUpperCase().slice(0, 24);
    if (code.length < 2 || name.length < 2 || plate.length < 2) {
      setErrorMsg(
        L(
          'Araç kodu, araç adı/tanımı ve plaka en az 2 karakter olmalıdır.',
          'Vehicle code, name/description, and license plate must be at least 2 characters.',
        ),
      );
      return;
    }

    const currentKm = Math.max(0, Math.min(5_000_000, Math.round(Number(form.currentKm) || 0)));
    const parsedYear = form.modelYear.trim() ? Number(form.modelYear.trim()) : NaN;
    const hasValidYear = !Number.isNaN(parsedYear) && parsedYear >= 1980 && parsedYear <= 2100;
    const parsedNextKm = form.nextMaintenanceKm.trim()
      ? Number(form.nextMaintenanceKm.trim())
      : NaN;
    const hasValidNextKm =
      !Number.isNaN(parsedNextKm) && parsedNextKm >= 0 && parsedNextKm <= 5_000_000;

    setSaving(true);
    setErrorMsg(null);
    try {
      const baseFields = {
        code,
        name,
        vehicleType: form.vehicleType,
        plate,
        brandModel: form.brandModel.trim().slice(0, 100),
        assignedDriverName: form.assignedDriverName.trim().slice(0, 100),
        assignedDriverPhone: form.assignedDriverPhone.trim().slice(0, 40),
        currentKm,
        lastMaintenanceDate: form.lastMaintenanceDate.trim().slice(0, 32),
        nextMaintenanceDate: form.nextMaintenanceDate.trim().slice(0, 32),
        inspectionDate: form.inspectionDate.trim().slice(0, 32),
        insuranceExpiryDate: form.insuranceExpiryDate.trim().slice(0, 32),
        status: form.status,
        faultNotes: form.faultNotes.trim().slice(0, 1000),
        notes: form.notes.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      };

      if (editingVehicle) {
        await updateDoc(doc(db, 'vehicles', editingVehicle.id), {
          ...baseFields,
          modelYear: hasValidYear ? Math.round(parsedYear) : deleteField(),
          nextMaintenanceKm: hasValidNextKm ? Math.round(parsedNextKm) : deleteField(),
        });
      } else {
        const id = `veh_${Date.now()}`;
        await setDoc(doc(db, 'vehicles', id), {
          ...baseFields,
          ...(hasValidYear ? { modelYear: Math.round(parsedYear) } : {}),
          ...(hasValidNextKm ? { nextMaintenanceKm: Math.round(parsedNextKm) } : {}),
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }
      setModalOpen(false);
    } catch (err) {
      handleFirestoreError(
        err,
        editingVehicle ? OperationType.UPDATE : OperationType.CREATE,
        editingVehicle ? `vehicles/${editingVehicle.id}` : 'vehicles',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusChange = async (v: Vehicle, status: VehicleStatus) => {
    if (!canEdit) return;
    try {
      await updateDoc(doc(db, 'vehicles', v.id), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `vehicles/${v.id}`);
    }
  };

  const handleDeleteVehicle = async (v: Vehicle) => {
    if (!isAdmin) return;
    try {
      await deleteDoc(doc(db, 'vehicles', v.id));
      setConfirmDeleteId(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `vehicles/${v.id}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Toplam Filo Envanteri', 'Total Fleet Inventory')}
          </div>
          <div className="mt-1 text-2xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
            {vehicles.length} {L('Araç', 'Vehicles')}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {counts.binek} {L('Binek', 'Car')} · {counts.panelvan} {L('Panelvan', 'Van')} ·{' '}
            {counts.kamyonet} {L('Kamyonet', 'Box Truck')} · {counts.kamyon} {L('Kamyon/TIR', 'Semi/Truck')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Operasyonel Hazırlık', 'Operational Readiness')}
          </div>
          <div className="mt-1 text-2xl font-display font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
            {counts.musait} {L('Müsait', 'Available')}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
            {counts.seferde} {L('araç aktif seferde', 'vehicles on active route')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Bakım & Muayene Uyarısı', 'Maintenance & Inspection Alerts')}
          </div>
          <div
            className={`mt-1 text-2xl font-display font-bold tabular-nums ${
              counts.alertsCount > 0
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {counts.alertsCount} {L('Kart', 'Cards')}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {L(
              'Yaklaşan/geciken bakım, muayene veya arıza notu',
              'Upcoming/overdue maintenance, inspection, or fault notes',
            )}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Bakımda / Arızalı', 'Maintenance / Faulty')}
          </div>
          <div
            className={`mt-1 text-2xl font-display font-bold tabular-nums ${
              counts.bakimAriza > 0
                ? 'text-red-600 dark:text-red-400'
                : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {counts.bakimAriza} {L('Araç', 'Vehicles')}
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            {L('Serviste veya arıza kaydı açık araçlar', 'Vehicles in service or with open fault records')}
          </div>
        </div>
      </div>

      {/* Action & Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'hepsi' as FilterMode, label: `${L('Tümü', 'All')} (${vehicles.length})` },
            { id: 'musait' as FilterMode, label: `${L('Müsait', 'Available')} (${counts.musait})` },
            { id: 'seferde' as FilterMode, label: `${L('Seferde', 'On Route')} (${counts.seferde})` },
            {
              id: 'bakim_ariza' as FilterMode,
              label: `${L('Bakım/Arızalı', 'Maint./Fault')} (${counts.bakimAriza})`,
            },
            { id: 'uyari' as FilterMode, label: `${L('Uyarılar', 'Alerts')} (${counts.alertsCount})` },
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setFilterMode(btn.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                filterMode === btn.id
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={L('Plaka, kod, model veya sürücü ara...', 'Search plate, code, model, or driver...')}
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 w-56 focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
            />
          </div>

          {canEdit && missingDefaultVehicles.length > 0 && (
            <button
              type="button"
              disabled={seedingDefaults}
              onClick={() => void handleLoadDefaultFleet()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded-lg disabled:opacity-60 cursor-pointer whitespace-nowrap"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>
                {seedingDefaults
                  ? L('Yükleniyor...', 'Loading...')
                  : L(
                      'Varsayılan Filoyu Yükle (1 Binek · 1 Panelvan · 5 Kamyonet · 1 Kamyon)',
                      'Load Default Fleet (1 Car · 1 Van · 5 Box Trucks · 1 Heavy Truck)',
                    )}
              </span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={openNewModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L('Yeni Araç Kartı', 'New Vehicle Card')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Vehicle Cards Grid */}
      {filteredVehicles.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-12 text-center space-y-3">
          <Truck className="w-8 h-8 text-slate-400 dark:text-slate-500 mx-auto" />
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {vehicles.length === 0
              ? L('Henüz Araç Kartı Tanımlanmamış', 'No Vehicle Cards Defined Yet')
              : L('Filtreye Uygun Araç Kartı Bulunamadı', 'No Matching Vehicle Cards Found')}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            {L(
              'Sevkiyat ekranlarında ve rota motorunda kullanmak üzere 1 Binek Otomobil, 1 Panelvan, 5 Kamyonet ve 1 Kamyondan oluşan varsayılan filoyu tek tıkla yükleyebilir veya yeni araç kartı oluşturabilirsiniz.',
              'Load the default fleet (1 Passenger Car, 1 Panel Van, 5 Box Trucks, 1 Heavy Truck) in one click or create a new vehicle card for shipping and route planning.',
            )}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredVehicles.map((v) => {
            const alerts = getVehicleAlerts(v, lang);
            const typeMeta = VEHICLE_PROFILES[v.vehicleType];
            const statusStyle =
              v.status === 'musait'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                : v.status === 'seferde'
                  ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                  : v.status === 'bakimda'
                    ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
                    : 'bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-red-200 dark:border-red-800';

            return (
              <div
                key={v.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="space-y-3.5">
                  {/* Top Row: Code, Plate, Status */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700">
                          {v.code}
                        </span>
                        <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 tracking-wide">
                          {v.plate}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 mt-2 leading-snug">
                        {v.name}
                      </h3>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {v.brandModel || getLocalizedVehicleProfileLabel(v.vehicleType, lang)}
                        {v.modelYear ? ` · ${v.modelYear}` : ''}
                      </div>
                    </div>

                    <span
                      className={`px-2 py-1 rounded-md border text-[11px] font-semibold whitespace-nowrap shrink-0 ${statusStyle}`}
                    >
                      {getLocalizedVehicleStatus(v.status, lang)}
                    </span>
                  </div>

                  {/* Driver & Capacity Info */}
                  <div className="grid grid-cols-2 gap-2.5 p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 rounded-lg text-xs">
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <User className="w-3 h-3" />
                        <span>{L('Sürücü', 'Driver')}</span>
                      </div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                        {v.assignedDriverName || L('Atanmamış', 'Unassigned')}
                      </div>
                      {v.assignedDriverPhone && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5 font-mono">
                          <Phone className="w-2.5 h-2.5" />
                          <span>{v.assignedDriverPhone}</span>
                        </div>
                      )}
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Gauge className="w-3 h-3" />
                        <span>{L('Güncel KM & Kapasite', 'Odometer & Capacity')}</span>
                      </div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                        {v.currentKm.toLocaleString(numLocale)} km
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {typeMeta
                          ? `${typeMeta.maxVolumeM3} m³ · ${(typeMeta.maxWeightKg / 1000).toFixed(1)}t`
                          : v.vehicleType}
                      </div>
                    </div>
                  </div>

                  {/* Periodic Maintenance, Inspection & Insurance */}
                  <div className="grid grid-cols-2 gap-2 text-[11px]">
                    <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Wrench className="w-3 h-3" />
                        <span>{L('Son Bakım', 'Last Service')}</span>
                      </div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {v.lastMaintenanceDate ? formatDate(v.lastMaintenanceDate) : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        <span>{L('Sonraki Bakım', 'Next Service')}</span>
                      </div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {v.nextMaintenanceDate ? formatDate(v.nextMaintenanceDate) : '—'}
                      </div>
                      {typeof v.nextMaintenanceKm === 'number' && v.nextMaintenanceKm > 0 && (
                        <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {L('Hedef:', 'Target:')} {v.nextMaintenanceKm.toLocaleString(numLocale)} km
                        </div>
                      )}
                    </div>
                    <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        <span>{L('Muayene Tarihi', 'Inspection Date')}</span>
                      </div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {v.inspectionDate ? formatDate(v.inspectionDate) : '—'}
                      </div>
                    </div>
                    <div className="p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg">
                      <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        <span>{L('Sigorta / Kasko', 'Insurance Expiry')}</span>
                      </div>
                      <div className="font-mono font-semibold text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {v.insuranceExpiryDate ? formatDate(v.insuranceExpiryDate) : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Fault Notes & Warnings */}
                  {alerts.reasons.length > 0 && (
                    <div
                      className={`p-3 rounded-lg border text-[11px] space-y-1 ${
                        alerts.level === 'critical'
                          ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
                          : 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                      }`}
                    >
                      <div className="font-semibold flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{L('Bakım / Arıza / Muayene Takibi', 'Maintenance / Fault / Inspection')}</span>
                      </div>
                      {alerts.reasons.map((r, idx) => (
                        <div key={idx} className="leading-snug">
                          · {r}
                        </div>
                      ))}
                    </div>
                  )}

                  {v.notes?.trim() && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {v.notes}
                    </div>
                  )}
                </div>

                {/* Card Footer Actions */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  {canEdit ? (
                    <select
                      value={v.status}
                      onChange={(e) =>
                        void handleQuickStatusChange(v, e.target.value as VehicleStatus)
                      }
                      className="px-2.5 py-1.5 text-[11px] font-medium border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
                    >
                      <option value="musait">{L('Müsait / Hazır', 'Available / Ready')}</option>
                      <option value="seferde">{L('Seferde / Yolda', 'On Route')}</option>
                      <option value="bakimda">{L('Periyodik Bakımda', 'In Maintenance')}</option>
                      <option value="arizali">{L('Arızalı / Serviste', 'Out of Service')}</option>
                    </select>
                  ) : (
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      {L('Salt Okunur', 'Read-Only')}
                    </span>
                  )}

                  <div className="flex items-center gap-1.5">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal(v)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>{L('Kartı Düzenle', 'Edit Card')}</span>
                      </button>
                    )}

                    {isAdmin &&
                      (confirmDeleteId === v.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDeleteVehicle(v)}
                            className="px-2 py-1.5 text-[11px] font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 cursor-pointer"
                          >
                            {L('Silmeyi Onayla', 'Confirm Delete')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-[11px] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                          >
                            {L('İptal', 'Cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(v.id)}
                          className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg cursor-pointer"
                          title={L('Araç Kartını Sil', 'Delete Vehicle Card')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* CREATE / EDIT VEHICLE MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveVehicle(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full p-6 space-y-4 shadow-xl my-8"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {editingVehicle
                    ? L(`Araç Kartını Düzenle (${editingVehicle.plate})`, `Edit Vehicle (${editingVehicle.plate})`)
                    : L('Yeni Filo Araç Kartı Oluştur', 'Create Fleet Vehicle Card')}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {L(
                    'Plaka, sürücü, periyodik bakım, TÜVTÜRK muayene ve arıza takibi bilgileri',
                    'License plate, driver, scheduled maintenance, inspection, and fault tracking details',
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {errorMsg && (
              <div className="p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Araç Kodu *', 'Vehicle Code *')}
                </label>
                <input
                  required
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  placeholder="ARC-08"
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Plaka *', 'License Plate *')}
                </label>
                <input
                  required
                  value={form.plate}
                  onChange={(e) => setForm({ ...form, plate: e.target.value.toUpperCase() })}
                  placeholder="34 CRS 108"
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono font-bold"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Araç Kartı Adı / Görev Tanımı *', 'Vehicle Name / Assignment *')}
                </label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={L('Örn: Kamyonet #6 · İstanbul Anadolu Dağıtım', 'e.g. Box Truck #6 · City Distribution')}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Araç Sınıfı', 'Vehicle Class')}
                </label>
                <select
                  value={form.vehicleType}
                  onChange={(e) =>
                    setForm({ ...form, vehicleType: e.target.value as ShipmentRouteVehicleType })
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                >
                  {Object.values(VEHICLE_PROFILES).map((vp) => (
                    <option key={vp.id} value={vp.id}>
                      {getLocalizedVehicleProfileLabel(vp.id, lang)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Filo Durumu', 'Fleet Status')}
                </label>
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value as VehicleStatus })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                >
                  <option value="musait">{L('Müsait / Hazır', 'Available / Ready')}</option>
                  <option value="seferde">{L('Seferde / Yolda', 'On Route')}</option>
                  <option value="bakimda">{L('Periyodik Bakımda', 'In Maintenance')}</option>
                  <option value="arizali">{L('Arızalı / Serviste', 'Out of Service')}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Marka / Model', 'Make / Model')}
                </label>
                <input
                  value={form.brandModel}
                  onChange={(e) => setForm({ ...form, brandModel: e.target.value })}
                  placeholder="Örn: Ford Transit 350ED"
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Model Yılı', 'Model Year')}
                  </label>
                  <input
                    type="number"
                    min={1980}
                    max={2100}
                    value={form.modelYear}
                    onChange={(e) => setForm({ ...form, modelYear: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Güncel KM', 'Current KM')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5000000}
                    value={form.currentKm}
                    onChange={(e) => setForm({ ...form, currentKm: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Atanan Sürücü Adı', 'Assigned Driver Name')}
                </label>
                <input
                  value={form.assignedDriverName}
                  onChange={(e) => setForm({ ...form, assignedDriverName: e.target.value })}
                  placeholder={L('Örn: Kadir Bulut', 'e.g. Kadir Bulut')}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Sürücü Telefon', 'Driver Phone')}
                </label>
                <input
                  value={form.assignedDriverPhone}
                  onChange={(e) => setForm({ ...form, assignedDriverPhone: e.target.value })}
                  placeholder="0532 XXX XX XX"
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Son Bakım Tarihi', 'Last Service Date')}
                </label>
                <input
                  type="date"
                  value={form.lastMaintenanceDate}
                  onChange={(e) => setForm({ ...form, lastMaintenanceDate: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Sonraki Bakım Tarihi', 'Next Service Date')}
                  </label>
                  <input
                    type="date"
                    value={form.nextMaintenanceDate}
                    onChange={(e) => setForm({ ...form, nextMaintenanceDate: e.target.value })}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Sonraki Bakım KM', 'Next Service KM')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={5000000}
                    value={form.nextMaintenanceKm}
                    onChange={(e) => setForm({ ...form, nextMaintenanceKm: e.target.value })}
                    placeholder={L('Örn: 120000', 'e.g. 120000')}
                    className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('TÜVTÜRK Muayene Tarihi', 'Vehicle Inspection Date')}
                </label>
                <input
                  type="date"
                  value={form.inspectionDate}
                  onChange={(e) => setForm({ ...form, inspectionDate: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Trafik Sigortası / Kasko Bitiş', 'Insurance Expiry Date')}
                </label>
                <input
                  type="date"
                  value={form.insuranceExpiryDate}
                  onChange={(e) => setForm({ ...form, insuranceExpiryDate: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L(
                    'Arıza & Servis Notları (Lastik, fren, kasa, lift, elektrik vb.)',
                    'Fault & Service Notes (Tires, brakes, box, lift, electrical, etc.)',
                  )}
                </label>
                <textarea
                  rows={2}
                  value={form.faultNotes}
                  onChange={(e) => setForm({ ...form, faultNotes: e.target.value })}
                  placeholder={L(
                    'Varsa aktif arıza veya serviste yapılacak işlem notları...',
                    'Active fault notes or pending service tasks...',
                  )}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Genel Filo Notu', 'General Fleet Note')}
                </label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder={L('Örn: Liftli kasa, SRC/K1 belgeli...', 'e.g. Tail-lift box, commercial permit...')}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                disabled={saving}
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>
                  {saving
                    ? L('Kaydediliyor...', 'Saving...')
                    : editingVehicle
                      ? L('Değişiklikleri Kaydet', 'Save Changes')
                      : L('Araç Kartını Oluştur', 'Create Vehicle Card')}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
