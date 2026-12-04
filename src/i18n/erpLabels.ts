import type { AppLang } from '../contexts/PreferencesContext';
import {
  ATTACHMENT_CATEGORY_META,
  type AttachmentCategory,
  CLIENT_PERMISSION_META,
  type ClientModuleKey,
  CONTAINER_PROFILES,
  type ContainerCapacityProfile,
  DISPATCH_LOT_STATUS_LABELS,
  type DispatchLotStatus,
  getActiveStationsOnOrder,
  MODULE_LABELS,
  type ModuleKey,
  type PriorityLevel,
  PROJECT_STAGES,
  type ProjectStage,
  ROLE_LABELS,
  type SampleStatus,
  type ShipmentRouteVehicleType,
  type StationCode,
  type StationMeta,
  STATIONS,
  type UserRole,
  VEHICLE_PROFILES,
  type VehicleStatus,
  type WorkOrder,
} from '../types/erp';

const MODULE_LABELS_EN: Record<ModuleKey, string> = {
  dashboard: 'Overview',
  crm: 'CRM & Projects',
  production: 'Production Planning',
  stations: 'Production Stations',
  tv: 'Factory TV Board',
  inventory: 'Purchasing & Inventory',
  quality: 'Quality Control',
  finance: 'Finance & Accounting',
  hr: 'HR, Payroll & HSE',
  settings: 'Company & Permissions',
};

export function getLocalizedModuleLabel(mod: ModuleKey, lang: AppLang): string {
  return lang === 'en' ? MODULE_LABELS_EN[mod] : MODULE_LABELS[mod];
}

const ROLE_LABELS_EN: Record<UserRole, string> = {
  admin: 'System Administrator',
  satis: 'Sales & CRM',
  tasarim: 'Design & Architecture',
  uretim: 'Production & Workshop Chief',
  depo: 'Inventory & Warehouse',
  muhasebe: 'Finance & Accounting',
  ik: 'Human Resources & HSE',
  personel: 'Workshop / Station Staff',
  musteri: 'Brand Representative',
};

export function getLocalizedRoleLabel(role: UserRole, lang: AppLang): string {
  return lang === 'en' ? ROLE_LABELS_EN[role] : ROLE_LABELS[role];
}

const STATIONS_EN: Record<
  StationCode,
  { label: string; shortLabel: string; description: string }
> = {
  ahsap_cnc: {
    label: '1. Wood CNC',
    shortLabel: 'Wood CNC',
    description: 'MDF, particleboard and solid wood CNC cutting, grooving and milling.',
  },
  metal_cnc: {
    label: '2. Metal CNC',
    shortLabel: 'Metal CNC',
    description: 'Steel profile, sheet laser cutting, bending and metal frame welding.',
  },
  pleksi: {
    label: '3. Laser / Acrylic',
    shortLabel: 'Laser / Acrylic',
    description: 'Acrylic laser cutting, heat bending, tester slot milling and diamond polishing.',
  },
  baski: {
    label: '4. Printing',
    shortLabel: 'Printing',
    description: 'UV direct print, screen-printed brand logos, campaign vinyl and magnet work.',
  },
  elektrik: {
    label: '5. Electrical & LED',
    shortLabel: 'Electrical LED',
    description: 'LED strip routing, Kelvin/lumen testing, PSU and concealed cable assembly.',
  },
  boyahane: {
    label: '6. Paint Shop',
    shortLabel: 'Paint Shop',
    description: 'Primer, RAL matte/gloss lacquer painting, powder coating and curing.',
  },
  kalite: {
    label: '7. Pre-Assembly & QC',
    shortLabel: 'Pre-Assembly & QC',
    description: 'Full stand mock-up, 2-hour LED burn-in test and 6-point QC sign-off.',
  },
  sevkiyat: {
    label: '8. Shipping',
    shortLabel: 'Shipping',
    description: 'Corner protection, bubble wrap, palletizing and store/fair field dispatch.',
  },
};

export function getLocalizedStations(lang: AppLang): StationMeta[] {
  if (lang === 'tr') return STATIONS;
  return STATIONS.map((s) => ({
    ...s,
    label: STATIONS_EN[s.code].label,
    shortLabel: STATIONS_EN[s.code].shortLabel,
    description: STATIONS_EN[s.code].description,
  }));
}

export function getLocalizedProductionStations(lang: AppLang): StationMeta[] {
  return getLocalizedStations(lang).filter((s) => s.code !== 'sevkiyat');
}

export function getLocalizedStationLabel(code: string | undefined, lang: AppLang): string {
  if (lang === 'tr') {
    if (!code || code === 'all') return 'Tüm İstasyonlar';
    if (code === 'cnc_metal') return 'Ahşap / Metal CNC';
    if (code === 'tamamlandi') return 'Tamamlandı';
    return STATIONS.find((s) => s.code === code)?.shortLabel || code;
  }
  if (!code || code === 'all') return 'All Stations';
  if (code === 'cnc_metal') return 'Wood / Metal CNC';
  if (code === 'tamamlandi') return 'Completed';
  return STATIONS_EN[code as StationCode]?.shortLabel || code;
}

export function summarizeActiveStationsLocalized(wo: WorkOrder, lang: AppLang): string {
  if (wo.currentStation === 'tamamlandi') return lang === 'en' ? 'Completed' : 'Tamamlandı';
  if (wo.currentStation === 'sevkiyat') {
    return lang === 'en' ? 'Production Done · Ready to Ship' : 'Üretim Tamam · Sevke Hazır';
  }
  const active = getActiveStationsOnOrder(wo).filter((code) => code !== 'sevkiyat');
  if (active.length === 0) return getLocalizedStationLabel(wo.currentStation, lang);
  return active.map((code) => getLocalizedStationLabel(code, lang)).join(' · ');
}

const PROJECT_STAGES_EN: Record<ProjectStage, string> = {
  teklif: 'Design & Quote',
  tasarim: 'Design & Quote',
  numune: 'Design & Quote',
  planlama: 'Production Planning',
  uretim: 'In Production',
  montaj: 'Shipping & Install',
  tamamlandi: 'Completed',
};

export function getLocalizedProjectStages(lang: AppLang): { id: ProjectStage; label: string }[] {
  if (lang === 'tr') return PROJECT_STAGES;
  return PROJECT_STAGES.map((s) => ({
    id: s.id,
    label: PROJECT_STAGES_EN[s.id],
  }));
}

export function getLocalizedProjectStageLabel(stage: string | undefined, lang: AppLang): string {
  if (lang === 'tr') {
    const found = PROJECT_STAGES.find((s) => s.id === stage);
    if (found) return found.label;
    if (stage === 'tasarim' || stage === 'numune') return 'Tasarım & Teklif';
    return 'Tasarım & Teklif';
  }
  if (!stage) return 'Design & Quote';
  return PROJECT_STAGES_EN[stage as ProjectStage] || 'Design & Quote';
}

const PRIORITY_EN: Record<PriorityLevel, string> = {
  normal: 'Normal',
  yuksek: 'High',
  acil: 'Urgent',
};

const PRIORITY_TR: Record<PriorityLevel, string> = {
  normal: 'Normal',
  yuksek: 'Yüksek',
  acil: 'Acil',
};

export function getLocalizedPriorityLabel(p: PriorityLevel, lang: AppLang): string {
  return lang === 'en' ? PRIORITY_EN[p] : PRIORITY_TR[p];
}

const SAMPLE_STATUS_EN: Record<SampleStatus, string> = {
  bekliyor: 'Pending',
  hazirlaniyor: 'Preparing',
  onay_bekliyor: 'Awaiting Brand Rep Approval',
  onaylandi: 'Approved',
  revizyon: 'Revision Requested',
};

const SAMPLE_STATUS_TR: Record<SampleStatus, string> = {
  bekliyor: 'Beklemede',
  hazirlaniyor: 'Hazırlanıyor',
  onay_bekliyor: 'Marka Yetkilisi Onayı Bekliyor',
  onaylandi: 'Onaylandı',
  revizyon: 'Revizyon',
};

export function getLocalizedSampleStatusLabel(s: SampleStatus, lang: AppLang): string {
  return lang === 'en' ? SAMPLE_STATUS_EN[s] : SAMPLE_STATUS_TR[s];
}

const STAND_TYPE_EN: Record<string, string> = {
  Gondol: 'Gondola',
  'Ada / Kiosk': 'Island / Kiosk',
  'Duvar Ünitesi': 'Wall Unit',
  'Masaüstü Tester': 'Countertop Tester',
  'Fuar Standı': 'Exhibition Booth',
  'Mağaza Konsept': 'Store Concept',
};

export function getLocalizedStandType(standType: string, lang: AppLang): string {
  if (lang === 'tr') return standType;
  return STAND_TYPE_EN[standType] || standType;
}

const CLIENT_PERMISSION_EN: Record<ClientModuleKey, { label: string; hint: string }> = {
  orders: {
    label: 'My Orders & New Order Creation',
    hint: 'None: Hidden · View Only: Track orders · Full Access: Submit new orders',
  },
  liveProduction: {
    label: 'Live 8-Station Production Tracking',
    hint: 'None: Stages hidden · View Only: Live factory station progress % visible',
  },
  sampleApproval: {
    label: 'Sample Approval & Revision Requests',
    hint: 'None: Hidden · View Only: Status visible · Full Access: Approve or request revision',
  },
  supportTickets: {
    label: 'Store Support & Service Tickets',
    hint: 'None: Tab hidden · View Only: Track tickets · Full Access: Create new tickets',
  },
  quoteView: {
    label: 'Approved Quote Amount & PDF Quote',
    hint: 'None: Prices hidden · View Only: Quote amount & PDF quote accessible',
  },
};

export function getLocalizedClientPermissionMeta(key: ClientModuleKey, lang: AppLang) {
  const base = CLIENT_PERMISSION_META[key];
  if (lang === 'tr') return base;
  return {
    ...base,
    label: CLIENT_PERMISSION_EN[key].label,
    hint: CLIENT_PERMISSION_EN[key].hint,
  };
}

const ATTACHMENT_META_EN: Record<
  AttachmentCategory,
  { label: string; shortLabel: string; description: string }
> = {
  client_requests: {
    label: '1. Brand Requests & Reference Visuals',
    shortLabel: 'Client Requests',
    description: 'Reference stand photos, store visuals and project brief files from the brand.',
  },
  client_designs: {
    label: '2. Design Presentations for Brand Review',
    shortLabel: 'Design Renders',
    description: '3D renders and concept visuals prepared by the design team for brand approval.',
  },
  production_files: {
    label: '3. Technical Drawings & Production Files',
    shortLabel: 'Technical / Production',
    description: 'DXF, DWG, PDF cutting plans and assembly blueprints for workshop stations.',
  },
};

export function getLocalizedAttachmentMeta(cat: AttachmentCategory, lang: AppLang) {
  const base = ATTACHMENT_CATEGORY_META[cat];
  if (lang === 'tr') return base;
  return {
    ...base,
    ...ATTACHMENT_META_EN[cat],
  };
}

const DISPATCH_LOT_STATUS_EN: Record<DispatchLotStatus, string> = {
  planlandi: 'Planned (Awaiting Vehicle)',
  araca_yuklendi: 'Loaded on Vehicle',
  yolda: 'In Transit (Dispatched)',
  teslim_edildi: 'Delivered',
};

export function getLocalizedDispatchLotStatus(status: DispatchLotStatus, lang: AppLang): string {
  return lang === 'en' ? DISPATCH_LOT_STATUS_EN[status] : DISPATCH_LOT_STATUS_LABELS[status];
}

const VEHICLE_STATUS_EN: Record<VehicleStatus, string> = {
  musait: 'Available',
  seferde: 'On Route',
  bakimda: 'In Maintenance',
  arizali: 'Out of Service',
};

const VEHICLE_STATUS_TR: Record<VehicleStatus, string> = {
  musait: 'Müsait',
  seferde: 'Seferde',
  bakimda: 'Bakımda',
  arizali: 'Arızalı',
};

export function getLocalizedVehicleStatus(status: VehicleStatus, lang: AppLang): string {
  return lang === 'en' ? VEHICLE_STATUS_EN[status] : VEHICLE_STATUS_TR[status];
}

const CONTAINER_PROFILE_EN: Record<string, string> = {
  binek: 'Passenger Car (0.8 m³)',
  panelvan: 'Panel Van (12 m³)',
  kamyonet_3_5t: 'Box Truck 3.5t (22 m³)',
  kamyon_10_teker: '10-Wheel Truck (42 m³)',
  '20ft_dc': "20' DC Container (33 m³)",
  '40ft_hc': "40' HC Container (76 m³)",
  tir_13_60: '13.60m Standard Semi-Trailer (88 m³)',
};

export function getLocalizedContainerProfiles(lang: AppLang): ContainerCapacityProfile[] {
  if (lang === 'tr') return CONTAINER_PROFILES;
  return CONTAINER_PROFILES.map((p) => ({
    ...p,
    name: CONTAINER_PROFILE_EN[p.id] || p.name,
  }));
}

const VEHICLE_PROFILE_LABEL_EN: Record<ShipmentRouteVehicleType, string> = {
  binek: 'Passenger Car (0.8 m³ · 350 kg)',
  panelvan: 'Panel Van (12 m³ · 1.4t)',
  kamyonet_3_5t: 'Box Truck 3.5t (22 m³)',
  kamyon_10_teker: '10-Wheel Truck (42 m³ · 12t)',
  tir_13_60: '13.60m Semi-Trailer (88 m³ · 24t)',
};

export function getLocalizedVehicleProfileLabel(
  type: ShipmentRouteVehicleType,
  lang: AppLang,
): string {
  return lang === 'en' ? VEHICLE_PROFILE_LABEL_EN[type] : VEHICLE_PROFILES[type].label;
}

export function getLocalizedAuthError(msg: string | null, lang: AppLang): string | null {
  if (!msg || lang === 'tr') return msg;
  if (msg.includes('Kullanıcı adı veya şifre hatalı')) {
    return 'Incorrect username or password. Please verify the credentials provided by your administrator.';
  }
  if (msg.includes('Geçersiz kullanıcı adı veya e-posta')) {
    return 'Invalid username or email format.';
  }
  if (msg.includes('Firebase Console üzerinden etkinleştirilmemiş')) {
    return 'Email/Password sign-in is not yet enabled in Firebase Console. Administrator must enable it under Authentication > Sign-in method.';
  }
  if (msg.includes('Çok fazla hatalı deneme')) {
    return 'Too many failed sign-in attempts. Please wait a few minutes and try again.';
  }
  if (msg.includes('askıya alınmıştır')) {
    return 'This account has been suspended by the system administrator.';
  }
  if (msg.includes('aktif ERP profili bulunamadı')) {
    return 'No active ERP profile was found for this user. Please contact your administrator.';
  }
  if (msg.includes('Lütfen kullanıcı adı ve şifrenizi girin')) {
    return 'Please enter your username and password.';
  }
  if (msg.includes('Profil senkronize edilemedi')) {
    return 'Profile could not be synchronized.';
  }
  if (msg.includes('Oturum açma işlemi başarısız')) {
    return 'Sign-in failed.';
  }
  return msg;
}
