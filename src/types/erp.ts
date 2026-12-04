import type { Timestamp } from 'firebase/firestore';

export const WORKSPACE_ID = 'cross-yapi-main';
export const BOOTSTRAP_ADMIN_EMAIL = 'ozkanakyol.1@gmail.com';
export const LOGO_ASSET_PATH = '/assets/aistudio/g_rsel_2026-11-20_040812824_42c2f9ce.png';

export type UserType = 'internal' | 'external_client';

export type UserRole =
  | 'admin'
  | 'satis'
  | 'tasarim'
  | 'uretim'
  | 'depo'
  | 'muhasebe'
  | 'ik'
  | 'personel'
  | 'musteri';

export type ModuleKey =
  | 'dashboard'
  | 'crm'
  | 'production'
  | 'stations'
  | 'tv'
  | 'inventory'
  | 'quality'
  | 'finance'
  | 'hr'
  | 'settings';

export type NavTab = ModuleKey | 'shipping';

export type AccessLevel = 'none' | 'view' | 'edit';

export type ModulePermissions = Record<ModuleKey, AccessLevel>;

export const MODULE_LABELS: Record<ModuleKey, string> = {
  dashboard: 'Genel Bakış',
  crm: 'CRM & Projeler',
  production: 'Üretim Planlama',
  stations: 'Üretim İstasyonları',
  tv: 'Fabrika TV Panosu',
  inventory: 'Satın Alma & Depo',
  quality: 'Kalite Kontrol',
  finance: 'Finans & Muhasebe',
  hr: 'İK, Bordro & İSG',
  settings: 'Kurumsal & Yetki Ayarları',
};

export const ALL_MODULE_KEYS: ModuleKey[] = [
  'dashboard',
  'crm',
  'production',
  'stations',
  'tv',
  'inventory',
  'quality',
  'finance',
  'hr',
  'settings',
];

export function getDefaultPermissionsForRole(role: UserRole): ModulePermissions {
  switch (role) {
    case 'admin':
      return {
        dashboard: 'edit',
        crm: 'edit',
        production: 'edit',
        stations: 'edit',
        tv: 'edit',
        inventory: 'edit',
        quality: 'edit',
        finance: 'edit',
        hr: 'edit',
        settings: 'edit',
      };
    case 'satis':
      return {
        dashboard: 'view',
        crm: 'edit',
        production: 'view',
        stations: 'none',
        tv: 'view',
        inventory: 'view',
        quality: 'none',
        finance: 'view',
        hr: 'none',
        settings: 'none',
      };
    case 'tasarim':
      return {
        dashboard: 'view',
        crm: 'edit',
        production: 'view',
        stations: 'none',
        tv: 'view',
        inventory: 'view',
        quality: 'view',
        finance: 'none',
        hr: 'none',
        settings: 'none',
      };
    case 'uretim':
      return {
        dashboard: 'view',
        crm: 'view',
        production: 'edit',
        stations: 'edit',
        tv: 'view',
        inventory: 'view',
        quality: 'edit',
        finance: 'none',
        hr: 'view',
        settings: 'none',
      };
    case 'depo':
      return {
        dashboard: 'view',
        crm: 'none',
        production: 'view',
        stations: 'none',
        tv: 'view',
        inventory: 'edit',
        quality: 'none',
        finance: 'none',
        hr: 'none',
        settings: 'none',
      };
    case 'muhasebe':
      return {
        dashboard: 'view',
        crm: 'view',
        production: 'none',
        stations: 'none',
        tv: 'none',
        inventory: 'view',
        quality: 'none',
        finance: 'edit',
        hr: 'edit',
        settings: 'none',
      };
    case 'ik':
      return {
        dashboard: 'view',
        crm: 'none',
        production: 'none',
        stations: 'none',
        tv: 'none',
        inventory: 'none',
        quality: 'none',
        finance: 'none',
        hr: 'edit',
        settings: 'none',
      };
    case 'musteri':
      return {
        dashboard: 'none',
        crm: 'edit',
        production: 'view',
        stations: 'none',
        tv: 'none',
        inventory: 'none',
        quality: 'none',
        finance: 'none',
        hr: 'none',
        settings: 'none',
      };
    case 'personel':
    default:
      return {
        dashboard: 'view',
        crm: 'none',
        production: 'view',
        stations: 'edit',
        tv: 'view',
        inventory: 'none',
        quality: 'none',
        finance: 'none',
        hr: 'none',
        settings: 'none',
      };
  }
}

export type ClientModuleKey =
  | 'orders'
  | 'liveProduction'
  | 'sampleApproval'
  | 'supportTickets'
  | 'quoteView';

export interface ClientPermissions {
  orders: AccessLevel;
  liveProduction: 'none' | 'view';
  sampleApproval: AccessLevel;
  supportTickets: AccessLevel;
  quoteView: 'none' | 'view';
}

export const DEFAULT_CLIENT_PERMISSIONS: ClientPermissions = {
  orders: 'edit',
  liveProduction: 'view',
  sampleApproval: 'edit',
  supportTickets: 'edit',
  quoteView: 'none',
};

export const ALL_CLIENT_MODULE_KEYS: ClientModuleKey[] = [
  'orders',
  'liveProduction',
  'sampleApproval',
  'supportTickets',
  'quoteView',
];

export const CLIENT_PERMISSION_META: Record<
  ClientModuleKey,
  { label: string; hint: string; levels: AccessLevel[] }
> = {
  orders: {
    label: 'Siparişlerim & Yeni Sipariş Açma',
    hint: 'Yok: Göremez · Sadece Gör: Siparişleri izler · Tam İşlem: Yeni sipariş açar',
    levels: ['none', 'view', 'edit'],
  },
  liveProduction: {
    label: 'Canlı 8 İstasyon Üretim Takibi',
    hint: 'Yok: Üretim aşamalarını göremez · Sadece Gör: Fabrika istasyon yüzdelerini görür',
    levels: ['none', 'view'],
  },
  sampleApproval: {
    label: 'Numune Onayı & Revizyon Talebi',
    hint: 'Yok: Numune durumunu göremez · Sadece Gör: Durumu görür · Tam İşlem: Onay/Revizyon verir',
    levels: ['none', 'view', 'edit'],
  },
  supportTickets: {
    label: 'Mağaza Destek & Servis Talepleri',
    hint: 'Yok: Sekmeyi göremez · Sadece Gör: Talepleri izler · Tam İşlem: Yeni talep açar',
    levels: ['none', 'view', 'edit'],
  },
  quoteView: {
    label: 'Onaylı Teklif Tutarı & PDF Teklif Formu',
    hint: 'Yok: Fiyat tutarlarını göremez · Sadece Gör: Teklif tutarını ve PDF formu görür',
    levels: ['none', 'view'],
  },
};

export type StationCode =
  | 'ahsap_cnc'
  | 'metal_cnc'
  | 'pleksi'
  | 'baski'
  | 'elektrik'
  | 'boyahane'
  | 'kalite'
  | 'sevkiyat';

export type StationFilterCode = 'all' | StationCode;

export type StationStepStatus = 'pasif' | 'bekliyor' | 'islemde' | 'tamamlandi' | 'sorun_var';
export type StationProgressMap = Partial<Record<StationCode, StationStepStatus>>;

export const MANUFACTURING_STATION_CODES: StationCode[] = [
  'ahsap_cnc',
  'metal_cnc',
  'pleksi',
  'baski',
  'elektrik',
  'boyahane',
];

export interface StationMeta {
  code: StationCode;
  order: number;
  label: string;
  shortLabel: string;
  description: string;
}

export const STATIONS: StationMeta[] = [
  {
    code: 'ahsap_cnc',
    order: 1,
    label: '1. Ahşap CNC',
    shortLabel: 'Ahşap CNC',
    description: 'MDF, sunta ve masif gövde CNC kesim, kanal ve freze işlemleri.',
  },
  {
    code: 'metal_cnc',
    order: 2,
    label: '2. Metal CNC',
    shortLabel: 'Metal CNC',
    description: 'DKP profil, sac lazer kesim, büküm ve metal karkas kaynak işlemleri.',
  },
  {
    code: 'pleksi',
    order: 3,
    label: '3. Lazer / Pleksi',
    shortLabel: 'Lazer / Pleksi',
    description: 'Akrilik lazer kesim, ısı büküm, tester yuvası açma ve elmas polisaj.',
  },
  {
    code: 'baski',
    order: 4,
    label: '4. Baskı',
    shortLabel: 'Baskı',
    description: 'UV direkt baskı, serigrafi marka logosu, kampanya görsel folyo ve magnet uygulamaları.',
  },
  {
    code: 'elektrik',
    order: 5,
    label: '5. Elektrik LED',
    shortLabel: 'Elektrik LED',
    description: 'Şerit LED döşeme, Kelvin/lümen kontrolü, trafo ve kablo gizleme montajı.',
  },
  {
    code: 'boyahane',
    order: 6,
    label: '6. Boyahane',
    shortLabel: 'Boyahane',
    description: 'Astar, RAL kodlu mat/parlak lake boya, elektrostatik toz boya ve kurutma.',
  },
  {
    code: 'kalite',
    order: 7,
    label: '7. Ön Kurulum & Kalite Kontrol',
    shortLabel: 'Ön Kurulum & KK',
    description: 'Standın tam ön kurulumu, 2 saatlik LED yanma testi ve 6 nokta KK onayı.',
  },
  {
    code: 'sevkiyat',
    order: 8,
    label: '8. Sevkiyat',
    shortLabel: 'Sevkiyat',
    description: 'Köşe koruma, balonlu ambalaj, paletleme ve mağaza/fuar saha sevkiyatı.',
  },
];

export const PRODUCTION_STATIONS: StationMeta[] = STATIONS.filter(
  (s) => s.code !== 'sevkiyat',
);

export function normalizeStationCode(code: string): StationCode | 'tamamlandi' {
  if (code === 'cnc_metal') return 'ahsap_cnc';
  if (code === 'tamamlandi') return 'tamamlandi';
  if (STATIONS.some((s) => s.code === code)) return code as StationCode;
  return 'ahsap_cnc';
}

export function getStationLabel(code?: string): string {
  if (!code || code === 'all') return 'Tüm İstasyonlar';
  if (code === 'cnc_metal') return 'Ahşap / Metal CNC';
  if (code === 'tamamlandi') return 'Tamamlandı';
  return STATIONS.find((s) => s.code === code)?.shortLabel || code;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Sistem Yöneticisi',
  satis: 'Satış & CRM',
  tasarim: 'Tasarım & Mimarlık',
  uretim: 'Üretim & Atölye Şefi',
  depo: 'Stok & Depo',
  muhasebe: 'Finans & Muhasebe',
  ik: 'İnsan Kaynakları & İSG',
  personel: 'Atölye / İstasyon Personeli',
  musteri: 'Marka Yetkilisi',
};

export type ProjectStage =
  | 'teklif'
  | 'tasarim'
  | 'numune'
  | 'planlama'
  | 'uretim'
  | 'montaj'
  | 'tamamlandi';

export const PROJECT_STAGES: { id: ProjectStage; label: string }[] = [
  { id: 'teklif', label: 'Tasarım & Teklif' },
  { id: 'planlama', label: 'Üretim Planlama' },
  { id: 'uretim', label: 'Üretimde' },
  { id: 'montaj', label: 'Sevkiyat & Montaj' },
  { id: 'tamamlandi', label: 'Tamamlandı' },
];

export function normalizeProjectStage(stage?: string): ProjectStage {
  if (!stage || stage === 'teklif' || stage === 'tasarim' || stage === 'numune') {
    return 'teklif';
  }
  if (stage === 'planlama') return 'planlama';
  if (stage === 'uretim') return 'uretim';
  if (stage === 'montaj') return 'montaj';
  if (stage === 'tamamlandi') return 'tamamlandi';
  return 'teklif';
}

export function getProjectStageLabel(stage?: string): string {
  const norm = normalizeProjectStage(stage);
  return PROJECT_STAGES.find((s) => s.id === norm)?.label || 'Tasarım & Teklif';
}

export type StandType = string;

export const DEFAULT_STAND_TYPES: string[] = [
  'Gondol',
  'Ada / Kiosk',
  'Duvar Ünitesi',
  'Masaüstü Tester',
  'Fuar Standı',
  'Mağaza Konsept',
];

export type PriorityLevel = 'normal' | 'yuksek' | 'acil';
export type SampleStatus = 'bekliyor' | 'hazirlaniyor' | 'onay_bekliyor' | 'onaylandi' | 'revizyon';

export interface BomItem {
  materialId: string;
  materialName: string;
  unit: string;
  qtyPerUnit: number;
  unitCost: number;
}

export interface ProjectLineItem {
  id: string;
  name: string;
  description?: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  totalPrice: number;
}

export interface UserProfile {
  uid: string;
  username?: string;
  displayName: string;
  userType: UserType;
  role: UserRole;
  jobTitle?: string;
  department: string;
  stationCode: StationFilterCode;
  brandId?: string;
  brandName?: string;
  permissions: ModulePermissions;
  clientPermissions?: ClientPermissions;
  active: boolean;
  workspaceId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Brand {
  id: string;
  name: string;
  category: 'Kozmetik' | 'Cilt Bakım' | 'Parfümeri' | 'Mağaza Zinciri' | 'Diğer';
  segment?: string;
  storeCount: number;
  city?: string;
  satisfactionScore: number;
  notes?: string;
  clientUids?: string[];
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface BrandContact {
  id: string;
  brandId: string;
  fullName: string;
  title?: string;
  email?: string;
  phone?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Project {
  id: string;
  code: string;
  brandId: string;
  brandName: string;
  title: string;
  standType: StandType;
  storeChain?: string;
  quantity: number;
  stage: ProjectStage;
  priority: PriorityLevel;
  deadline: string;
  estimatedCost: number;
  quoteAmount: number;
  sampleStatus: SampleStatus;
  bodyMaterial?: string;
  acrylicSpec?: string;
  ralCode?: string;
  ledSpec?: string;
  printSpec?: string;
  designNotes?: string;
  bomItems?: BomItem[];
  lineItems?: ProjectLineItem[];
  quoteVatMode?: 'add_vat' | 'vat_included' | 'no_vat';
  plannedStations?: StationCode[];
  planningNotes?: string;
  plannedBy?: string;
  plannedAtIso?: string;
  planApprovedBy?: string;
  planApprovedAtIso?: string;
  clientUids?: string[];
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type PackingListPackageType =
  | 'Euro Palet (ISPM-15)'
  | 'Ahşap Sandık (ISPM-15)'
  | 'İhracat Kolisi'
  | 'Rulo / Tüp';

export type PackingListIncoterms = 'EXW' | 'FCA' | 'FOB' | 'CIF' | 'CFR' | 'DAP' | 'DDP';

export type PackingListTransportMode =
  | 'Karayolu (TIR)'
  | 'Deniz Yolu (Konteyner)'
  | 'Hava Kargo'
  | 'Kurye / Parsiyel';

export type PackingListLanguage = 'bilingual' | 'tr' | 'en';

export interface PackingListItem {
  id: string;
  packageNo: string;
  packageType: PackingListPackageType;
  packageCount: number;
  description: string;
  unitQty: number;
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  netWeightKg: number;
  grossWeightKg: number;
}

export interface PackingListData {
  documentNo: string;
  issueDate: string;
  consigneeName: string;
  consigneeAddress?: string;
  destinationCountry: string;
  incoterms: PackingListIncoterms;
  transportMode: PackingListTransportMode;
  hsCode: string;
  carrierOrPlate?: string;
  ispm15Certified: boolean;
  language: PackingListLanguage;
  notes?: string;
  items: PackingListItem[];
  updatedByName?: string;
}

export interface WorkOrder {
  id: string;
  code: string;
  projectId: string;
  projectTitle: string;
  brandId?: string;
  brandName: string;
  standType?: string;
  quantity: number;
  currentStation: StationCode | 'tamamlandi';
  stationStatus: 'bekliyor' | 'islemde' | 'tamamlandi' | 'sorun_var';
  completedStations: string[];
  stationProgress?: StationProgressMap;
  priority: PriorityLevel;
  deadline: string;
  assignedTeam?: string;
  specsSummary?: string;
  wastageNotes?: string;
  packingList?: PackingListData;
  shippingData?: WorkOrderShippingData;
  clientUids?: string[];
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export function buildDefaultExportPackingList(
  wo: WorkOrder,
  project?: Project,
  brandCity?: string,
): PackingListData {
  const standType = project?.standType || wo.standType || 'Gondol';
  const totalQty = Math.max(1, wo.quantity || 1);

  let unitsPerPkg = 2;
  let pkgType: PackingListPackageType = 'Euro Palet (ISPM-15)';
  let lengthCm = 120;
  let widthCm = 80;
  let heightCm = 165;
  let netPerUnit = 38;
  let tarePerPkg = 22;
  let hsCode = '9403.60.90';

  if (standType === 'Ada / Kiosk' || standType === 'Mağaza Konsept' || standType === 'Fuar Standı') {
    unitsPerPkg = 1;
    pkgType = 'Ahşap Sandık (ISPM-15)';
    lengthCm = 140;
    widthCm = 100;
    heightCm = 180;
    netPerUnit = 68;
    tarePerPkg = 32;
    hsCode = '9403.20.80';
  } else if (standType === 'Masaüstü Tester') {
    unitsPerPkg = 8;
    pkgType = 'İhracat Kolisi';
    lengthCm = 60;
    widthCm = 40;
    heightCm = 50;
    netPerUnit = 3.2;
    tarePerPkg = 1.6;
    hsCode = '3926.90.97';
  } else if (standType === 'Duvar Ünitesi') {
    unitsPerPkg = 2;
    pkgType = 'Euro Palet (ISPM-15)';
    lengthCm = 120;
    widthCm = 100;
    heightCm = 175;
    netPerUnit = 46;
    tarePerPkg = 24;
    hsCode = '9403.60.90';
  }

  const mainPkgCount = Math.max(1, Math.ceil(totalQty / unitsPerPkg));
  const mainNetKg = Math.round(totalQty * netPerUnit * 10) / 10;
  const mainGrossKg = Math.round((mainNetKg + mainPkgCount * tarePerPkg) * 10) / 10;
  const pkgPrefix = pkgType === 'İhracat Kolisi' ? 'BOX' : pkgType === 'Ahşap Sandık (ISPM-15)' ? 'CRT' : 'PLT';

  const items: PackingListItem[] = [
    {
      id: 'row_main',
      packageNo: mainPkgCount === 1 ? `${pkgPrefix}-01` : `${pkgPrefix}-01 / ${String(mainPkgCount).padStart(2, '0')}`,
      packageType: pkgType,
      packageCount: mainPkgCount,
      description: `${wo.projectTitle} (${standType}) · Demonte / Koruyucu Köşebentli İhracat Ambalajı`,
      unitQty: totalQty,
      lengthCm,
      widthCm,
      heightCm,
      netWeightKg: mainNetKg,
      grossWeightKg: mainGrossKg,
    },
  ];

  // Add automatic LED / Spare Parts & Hardware accessory box if electrical/acrylic specs exist
  const hasAccessories = Boolean(
    project?.ledSpec || project?.acrylicSpec || (wo.specsSummary && /led|pleksi|akrilik/i.test(wo.specsSummary)),
  );
  if (hasAccessories) {
    const accNo = `${String(mainPkgCount + 1).padStart(2, '0')}`;
    const accNet = Math.max(4, Math.round(totalQty * 1.2 * 10) / 10);
    items.push({
      id: 'row_acc',
      packageNo: `ACC-${accNo}`,
      packageType: 'İhracat Kolisi',
      packageCount: 1,
      description: '24V LED Trafo, Bağlantı Aparatları, Montaj Kılavuzu & Yedek Akrilik Raf',
      unitQty: totalQty,
      lengthCm: 50,
      widthCm: 40,
      heightCm: 35,
      netWeightKg: accNet,
      grossWeightKg: Math.round((accNet + 1.5) * 10) / 10,
    });
  }

  return {
    documentNo: `PL-${wo.code}`,
    issueDate: new Date().toISOString().slice(0, 10),
    consigneeName: wo.brandName,
    consigneeAddress: project?.storeChain || '',
    destinationCountry: brandCity && !/türkiye|istanbul/i.test(brandCity) ? brandCity : 'İhracat / Export',
    incoterms: 'EXW',
    transportMode: 'Karayolu (TIR)',
    hsCode,
    carrierOrPlate: '',
    ispm15Certified: true,
    language: 'bilingual',
    notes: 'ISPM-15 ısıl işlem belgeli ahşap palet/sandık ile sevk edilmiştir. Nem koruyucu streç ve köşe koruma uygulanmıştır.',
    items,
  };
}

export interface ShippingChecklist {
  cornerProtection: boolean;
  ledTrafoBoxed: boolean;
  hardwareKitPacked: boolean;
  assemblyGuideIncluded: boolean;
  labelAndMarkAttached: boolean;
}

export interface ShippingCarrierInfo {
  carrierCompany: string;
  vehicleId?: string;
  driverName: string;
  driverPhone: string;
  vehiclePlate: string;
  trackingNumber: string;
  dispatchDate: string;
  deliveryType: 'yurt_ici' | 'ihracat';
  freightCost: number;
  customsCost: number;
  vehicleProfileId: string;
  avmWindowStart: string;
  avmWindowEnd: string;
  requiresNightDelivery: boolean;
}

export interface StoreDeliveryAllocation {
  id: string;
  storeName: string;
  city: string;
  address: string;
  quantity: number;
  packageCount: number;
  status: 'hazirlaniyor' | 'yolda' | 'teslim_edildi';
  avmWindowStart: string;
  avmWindowEnd: string;
  requiresNightDelivery: boolean;
  installMinutes: number;
  contactPerson?: string;
  contactPhone?: string;
  deliveredAtIso?: string;
}

export interface ShippingPhotoProof {
  id: string;
  caption: string;
  url: string;
  storageKind: 'firebase_storage' | 'inline';
  uploadedAtIso: string;
  uploadedByName: string;
}

export interface ElectronicPodData {
  receiverName: string;
  receiverTitle?: string;
  receiverPhone?: string;
  signatureDataUrl: string;
  signedAtIso: string;
  gpsSummary?: string;
  deliveryNotes?: string;
  recordedByName: string;
}

export interface CommercialInvoiceData {
  invoiceNo: string;
  issueDate: string;
  currency: 'TRY' | 'USD' | 'EUR';
  exchangeRate: number;
  unitPrice: number;
  freightCharge: number;
  insuranceCharge: number;
  originCountry: string;
  customsCertificateType: 'A.TR' | 'EUR.1' | 'Menşe Şahadetnamesi' | 'Yok';
  paymentTerms: string;
  bankDetails: string;
  language: PackingListLanguage;
  notes?: string;
}

export interface WorkOrderShippingData {
  checklist: ShippingChecklist;
  carrier: ShippingCarrierInfo;
  storeAllocations: StoreDeliveryAllocation[];
  photos: ShippingPhotoProof[];
  epod?: ElectronicPodData;
  commercialInvoice?: CommercialInvoiceData;
  updatedByName?: string;
  updatedAtIso?: string;
}

export interface ContainerCapacityProfile {
  id: string;
  name: string;
  maxVolumeM3: number;
  maxWeightKg: number;
  innerDimensionsCm: string;
  euroPalletSlots: number;
}

export const CONTAINER_PROFILES: ContainerCapacityProfile[] = [
  {
    id: 'binek',
    name: 'Binek Otomobil (0.8 m³)',
    maxVolumeM3: 0.8,
    maxWeightKg: 350,
    innerDimensionsCm: '110×95×75',
    euroPalletSlots: 0,
  },
  {
    id: 'panelvan',
    name: 'Panelvan (12 m³)',
    maxVolumeM3: 12,
    maxWeightKg: 1400,
    innerDimensionsCm: '370×180×190',
    euroPalletSlots: 4,
  },
  {
    id: 'kamyonet_3_5t',
    name: 'Kamyonet / Kapalı Kasa (22 m³)',
    maxVolumeM3: 22,
    maxWeightKg: 3500,
    innerDimensionsCm: '480×210×220',
    euroPalletSlots: 8,
  },
  {
    id: 'kamyon_10_teker',
    name: '10 Teker Kamyon (42 m³)',
    maxVolumeM3: 42,
    maxWeightKg: 12000,
    innerDimensionsCm: '720×245×240',
    euroPalletSlots: 18,
  },
  {
    id: '20ft_dc',
    name: "20' DC Konteyner (33 m³)",
    maxVolumeM3: 33,
    maxWeightKg: 21700,
    innerDimensionsCm: '589×235×239',
    euroPalletSlots: 11,
  },
  {
    id: '40ft_hc',
    name: "40' HC Konteyner (76 m³)",
    maxVolumeM3: 76,
    maxWeightKg: 26500,
    innerDimensionsCm: '1203×235×269',
    euroPalletSlots: 25,
  },
  {
    id: 'tir_13_60',
    name: '13.60m Standart TIR (88 m³)',
    maxVolumeM3: 88,
    maxWeightKg: 24000,
    innerDimensionsCm: '1360×248×265',
    euroPalletSlots: 33,
  },
];

export function calculateLoadCapacity(
  volumeM3: number,
  weightKg: number,
  profileId = 'kamyon_10_teker',
): {
  profile: ContainerCapacityProfile;
  volumeFillPct: number;
  weightFillPct: number;
  limitingPct: number;
  recommendedVehicles: number;
} {
  const profile =
    CONTAINER_PROFILES.find((p) => p.id === profileId) ||
    CONTAINER_PROFILES.find((p) => p.id === 'kamyon_10_teker') ||
    CONTAINER_PROFILES[0];
  const volumeFillPct = Math.round((Math.max(0, volumeM3) / profile.maxVolumeM3) * 100);
  const weightFillPct = Math.round((Math.max(0, weightKg) / profile.maxWeightKg) * 100);
  const limitingPct = Math.max(volumeFillPct, weightFillPct);
  const recommendedVehicles = Math.max(1, Math.ceil(limitingPct / 100));
  return { profile, volumeFillPct, weightFillPct, limitingPct, recommendedVehicles };
}

export function buildDefaultWorkOrderShipping(
  wo: WorkOrder,
  project?: Project,
  brandCity?: string,
): WorkOrderShippingData {
  const isExport = Boolean(
    (brandCity && !/türkiye|istanbul|ankara|izmir|bursa|antalya/i.test(brandCity)) ||
      (wo.packingList &&
        wo.packingList.destinationCountry &&
        !/türkiye|yurt içi/i.test(wo.packingList.destinationCountry)),
  );
  const chainText = project?.storeChain || '';
  const hasAvmKeywords = /avm|mall|zorlu|istinye|kanyon|akasya|emaar|cevahir|marmara|forum|ankamall|optimum/i.test(
    `${chainText} ${wo.projectTitle}`,
  );
  const qty = Math.max(1, wo.quantity || 1);
  const pkgTotal = wo.packingList
    ? wo.packingList.items.reduce((s, it) => s + Math.max(1, it.packageCount || 1), 0)
    : Math.max(1, Math.ceil(qty / 2));

  const unitPriceTry = project && project.quoteAmount > 0 ? Math.round(project.quoteAmount / qty) : 12500;

  return {
    checklist: {
      cornerProtection: false,
      ledTrafoBoxed: Boolean(project?.ledSpec),
      hardwareKitPacked: false,
      assemblyGuideIncluded: false,
      labelAndMarkAttached: false,
    },
    carrier: {
      carrierCompany: isExport ? 'Uluslararası Lojistik Partner' : 'Cross İç Lojistik / Filo',
      driverName: '',
      driverPhone: '',
      vehiclePlate: wo.packingList?.carrierOrPlate || '',
      trackingNumber: `TRK-${wo.code}`,
      dispatchDate: wo.deadline || new Date().toISOString().slice(0, 10),
      deliveryType: isExport ? 'ihracat' : 'yurt_ici',
      freightCost: isExport ? 28500 : 6500,
      customsCost: isExport ? 8500 : 0,
      vehicleProfileId: isExport ? 'tir_13_60' : qty <= 6 ? 'panelvan' : 'kamyonet_3_5t',
      avmWindowStart: hasAvmKeywords ? '22:00' : '08:30',
      avmWindowEnd: hasAvmKeywords ? '06:00' : '18:00',
      requiresNightDelivery: hasAvmKeywords,
    },
    storeAllocations: [
      {
        id: 'store_1',
        storeName: chainText ? `${chainText} — Merkez / Mağaza 1` : `${wo.brandName} Teslimat Noktası`,
        city: brandCity || 'İstanbul',
        address: chainText || `${wo.brandName} Mağaza Teslimat Adresi, İstanbul`,
        quantity: qty,
        packageCount: pkgTotal,
        status: 'hazirlaniyor',
        avmWindowStart: hasAvmKeywords ? '22:00' : '09:00',
        avmWindowEnd: hasAvmKeywords ? '06:00' : '18:00',
        requiresNightDelivery: hasAvmKeywords,
        installMinutes: Math.max(20, qty * 15),
      },
    ],
    photos: [],
    commercialInvoice: {
      invoiceNo: `CI-${wo.code}`,
      issueDate: new Date().toISOString().slice(0, 10),
      currency: isExport ? 'EUR' : 'TRY',
      exchangeRate: isExport ? 37.5 : 1,
      unitPrice: isExport ? Math.round((unitPriceTry / 37.5) * 100) / 100 : unitPriceTry,
      freightCharge: isExport ? 750 : 0,
      insuranceCharge: isExport ? 120 : 0,
      originCountry: 'TÜRKİYE / TURKEY',
      customsCertificateType: isExport ? 'A.TR' : 'Yok',
      paymentTerms: isExport ? '%50 Peşinat / %50 Yükleme Öncesi (T/T)' : '30 Gün Vadeli',
      bankDetails: 'Garanti BBVA · TR00 0006 2000 0000 0000 0000 00',
      language: isExport ? 'bilingual' : 'tr',
      notes: 'Kozmetik teşhir standları demonte ve korumalı ambalajlıdır.',
    },
    updatedByName: 'Sevkiyat Planlama',
    updatedAtIso: new Date().toISOString(),
  };
}

export type ShipmentRouteVehicleType =
  | 'binek'
  | 'panelvan'
  | 'kamyonet_3_5t'
  | 'kamyon_10_teker'
  | 'tir_13_60';

export type RouteOptimizationGoal = 'fuel_eco' | 'avm_time_window' | 'fastest';

export interface ShipmentVehicleProfile {
  id: ShipmentRouteVehicleType;
  label: string;
  maxVolumeM3: number;
  maxWeightKg: number;
  baseLitersPer100Km: number;
  loadPenaltyPerTonLiters: number;
  co2KgPerLiter: number;
}

export const VEHICLE_PROFILES: Record<ShipmentRouteVehicleType, ShipmentVehicleProfile> = {
  binek: {
    id: 'binek',
    label: 'Binek Otomobil (0.8 m³ · 350 kg)',
    maxVolumeM3: 0.8,
    maxWeightKg: 350,
    baseLitersPer100Km: 6.2,
    loadPenaltyPerTonLiters: 0.9,
    co2KgPerLiter: 2.38,
  },
  panelvan: {
    id: 'panelvan',
    label: 'Panelvan (12 m³ · 1.4t)',
    maxVolumeM3: 12,
    maxWeightKg: 1400,
    baseLitersPer100Km: 9.8,
    loadPenaltyPerTonLiters: 1.4,
    co2KgPerLiter: 2.68,
  },
  kamyonet_3_5t: {
    id: 'kamyonet_3_5t',
    label: 'Kamyonet 3.5t (22 m³)',
    maxVolumeM3: 22,
    maxWeightKg: 3500,
    baseLitersPer100Km: 14.5,
    loadPenaltyPerTonLiters: 1.8,
    co2KgPerLiter: 2.68,
  },
  kamyon_10_teker: {
    id: 'kamyon_10_teker',
    label: '10 Teker Kamyon (42 m³ · 12t)',
    maxVolumeM3: 42,
    maxWeightKg: 12000,
    baseLitersPer100Km: 23.0,
    loadPenaltyPerTonLiters: 1.5,
    co2KgPerLiter: 2.68,
  },
  tir_13_60: {
    id: 'tir_13_60',
    label: '13.60m TIR (88 m³ · 24t)',
    maxVolumeM3: 88,
    maxWeightKg: 24000,
    baseLitersPer100Km: 31.5,
    loadPenaltyPerTonLiters: 1.2,
    co2KgPerLiter: 2.68,
  },
};

export type DispatchLotStatus = 'planlandi' | 'araca_yuklendi' | 'yolda' | 'teslim_edildi';

export const DISPATCH_LOT_STATUS_LABELS: Record<DispatchLotStatus, string> = {
  planlandi: 'Planlandı (Araç Bekliyor)',
  araca_yuklendi: 'Araca Yüklendi',
  yolda: 'Yolda (Sevk Edildi)',
  teslim_edildi: 'Teslim Edildi',
};

export const ROUTE_ZONE_PRESETS: string[] = [
  'İstanbul Avrupa',
  'İstanbul Anadolu',
  'Marmara (Bursa / Kocaeli)',
  'Ankara / İç Anadolu',
  'Ege / İzmir',
  'Akdeniz / Antalya',
  'İhracat / Gümrük',
];

export interface DispatchLot {
  id: string;
  code: string;
  workOrderId: string;
  workOrderCode: string;
  projectId: string;
  projectTitle: string;
  brandId?: string;
  brandName: string;
  standType: string;
  quantity: number;
  packageCount: number;
  estimatedVolumeM3: number;
  estimatedWeightKg: number;
  routeZone: string;
  destinationLabel: string;
  destinationAddress: string;
  avmWindowStart: string;
  avmWindowEnd: string;
  requiresNightDelivery: boolean;
  installMinutes: number;
  status: DispatchLotStatus;
  routeId?: string;
  routeCode?: string;
  vehicleId?: string;
  vehiclePlate?: string;
  notes?: string;
  clientUids?: string[];
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export function estimateStandLoadMetrics(
  standType: string,
  quantity: number,
  wo?: WorkOrder,
): { packageCount: number; volumeM3: number; weightKg: number } {
  const qty = Math.max(1, Math.round(quantity || 1));
  if (wo?.packingList && wo.packingList.items.length > 0 && (wo.quantity || 0) > 0) {
    const ratio = qty / Math.max(1, wo.quantity);
    const totalPkg = wo.packingList.items.reduce(
      (s, it) => s + Math.max(1, Number(it.packageCount) || 1),
      0,
    );
    const totalVol = wo.packingList.items.reduce(
      (s, it) =>
        s + ((it.lengthCm * it.widthCm * it.heightCm) / 1_000_000) * Math.max(1, it.packageCount),
      0,
    );
    const totalKg = wo.packingList.items.reduce((s, it) => s + (Number(it.grossWeightKg) || 0), 0);
    return {
      packageCount: Math.max(1, Math.round(totalPkg * ratio)),
      volumeM3: Math.round(totalVol * ratio * 100) / 100,
      weightKg: Math.round(totalKg * ratio * 10) / 10,
    };
  }

  let volPerUnit = 0.95;
  let kgPerUnit = 48;
  let unitsPerPkg = 2;

  if (standType === 'Ada / Kiosk' || standType === 'Mağaza Konsept' || standType === 'Fuar Standı') {
    volPerUnit = 1.65;
    kgPerUnit = 85;
    unitsPerPkg = 1;
  } else if (standType === 'Duvar Ünitesi') {
    volPerUnit = 1.15;
    kgPerUnit = 58;
    unitsPerPkg = 2;
  } else if (standType === 'Masaüstü Tester') {
    volPerUnit = 0.08;
    kgPerUnit = 3.6;
    unitsPerPkg = 8;
  }

  return {
    packageCount: Math.max(1, Math.ceil(qty / unitsPerPkg)),
    volumeM3: Math.round(qty * volPerUnit * 100) / 100,
    weightKg: Math.round(qty * kgPerUnit * 10) / 10,
  };
}

export interface ShipmentRouteStop {
  id: string;
  sequence: number;
  dispatchLotId?: string;
  routeZone?: string;
  workOrderId?: string;
  workOrderCode?: string;
  brandName?: string;
  standType?: string;
  placeName: string;
  address: string;
  placeId?: string;
  lat: number;
  lng: number;
  standCount: number;
  packageCount: number;
  weightKg: number;
  volumeM3: number;
  avmWindowStart: string;
  avmWindowEnd: string;
  requiresNightDelivery: boolean;
  unloadInstallMinutes: number;
  etaIso?: string;
  etdIso?: string;
  legDistanceKm?: number;
  legDurationMin?: number;
  windowWarning?: string;
  status: 'bekliyor' | 'yolda' | 'teslim_edildi' | 'gecikme';
  receiverName?: string;
  deliveredAtIso?: string;
  deliveryNote?: string;
  deliveredByName?: string;
}

export interface ShipmentRoute {
  id: string;
  code: string;
  title: string;
  originAddress: string;
  originLat?: number;
  originLng?: number;
  loadingMode?: 'rotaya_gore' | 'urune_gore';
  dispatchLotIds?: string[];
  vehicleType: ShipmentRouteVehicleType;
  vehicleId?: string;
  vehiclePlate?: string;
  driverName?: string;
  driverPhone?: string;
  optimizationGoal: RouteOptimizationGoal;
  departureTimeIso: string;
  fuelPricePerLiter?: number;
  avoidTolls: boolean;
  avoidHighways: boolean;
  status: 'planlandi' | 'yolda' | 'tamamlandi';
  stops: ShipmentRouteStop[];
  totalDistanceKm: number;
  totalDriveMinutes: number;
  estimatedFuelLiters: number;
  estimatedFuelCostTry: number;
  estimatedCo2Kg: number;
  estimatedTollsTry?: number;
  totalLoadVolumeM3: number;
  totalLoadWeightKg: number;
  workOrderIds?: string[];
  clientUids?: string[];
  liveGps?: {
    lat: number;
    lng: number;
    speedKmh?: number;
    heading?: number;
    isSimulated?: boolean;
  };
  lastGpsAtIso?: string;
  notes?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export function getWorkOrderStationProgress(
  wo: WorkOrder,
): Record<StationCode, StationStepStatus> {
  const result: Record<StationCode, StationStepStatus> = {
    ahsap_cnc: 'pasif',
    metal_cnc: 'pasif',
    pleksi: 'pasif',
    baski: 'pasif',
    elektrik: 'pasif',
    boyahane: 'pasif',
    kalite: 'pasif',
    sevkiyat: 'pasif',
  };

  if (wo.stationProgress && Object.keys(wo.stationProgress).length > 0) {
    for (const s of STATIONS) {
      const val = wo.stationProgress[s.code];
      if (val) result[s.code] = val;
    }
    if (wo.currentStation === 'tamamlandi') {
      for (const s of STATIONS) {
        if (result[s.code] !== 'pasif') {
          result[s.code] = 'tamamlandi';
        }
      }
    }
    return result;
  }

  for (const raw of wo.completedStations || []) {
    if (raw === 'cnc_metal') {
      result.ahsap_cnc = 'tamamlandi';
      result.metal_cnc = 'tamamlandi';
    } else if (STATIONS.some((s) => s.code === raw)) {
      result[raw as StationCode] = 'tamamlandi';
    }
  }

  if (wo.currentStation === 'tamamlandi') {
    for (const s of STATIONS) {
      result[s.code] = 'tamamlandi';
    }
  } else {
    const cur = normalizeStationCode(wo.currentStation);
    if (cur !== 'tamamlandi') {
      result[cur] = wo.stationStatus;
    }
  }

  return result;
}

export function getActiveStationsOnOrder(wo: WorkOrder): StationCode[] {
  const progress = getWorkOrderStationProgress(wo);
  return STATIONS.map((s) => s.code).filter((code) =>
    progress[code] === 'bekliyor' ||
    progress[code] === 'islemde' ||
    progress[code] === 'sorun_var',
  );
}

export function deriveWorkOrderAggregate(
  progress: Record<StationCode, StationStepStatus>,
): {
  currentStation: StationCode | 'tamamlandi';
  stationStatus: WorkOrder['stationStatus'];
  completedStations: StationCode[];
} {
  const completedStations = STATIONS.map((s) => s.code).filter(
    (code) => progress[code] === 'tamamlandi',
  );
  const activeStations = STATIONS.map((s) => s.code).filter(
    (code) =>
      progress[code] === 'bekliyor' ||
      progress[code] === 'islemde' ||
      progress[code] === 'sorun_var',
  );

  if (activeStations.length === 0) {
    return {
      currentStation: 'tamamlandi',
      stationStatus: 'tamamlandi',
      completedStations,
    };
  }

  const hasIssue = activeStations.some((c) => progress[c] === 'sorun_var');
  const hasInProgress = activeStations.some((c) => progress[c] === 'islemde');
  const prioritizedCurrent =
    activeStations.find((c) => progress[c] === 'sorun_var') ||
    activeStations.find((c) => progress[c] === 'islemde') ||
    activeStations[0];

  return {
    currentStation: prioritizedCurrent,
    stationStatus: hasIssue ? 'sorun_var' : hasInProgress ? 'islemde' : 'bekliyor',
    completedStations,
  };
}

export function getWorkOrderCompletionPct(wo: WorkOrder): number {
  if (wo.currentStation === 'tamamlandi' || wo.currentStation === 'sevkiyat') return 100;
  const progress = getWorkOrderStationProgress(wo);
  const included = PRODUCTION_STATIONS.map((s) => progress[s.code]).filter(
    (st) => st !== 'pasif',
  );
  const denom = included.length > 0 ? included.length : PRODUCTION_STATIONS.length;
  const score = included.reduce((acc, st) => {
    if (st === 'tamamlandi') return acc + 1;
    if (st === 'islemde') return acc + 0.5;
    return acc;
  }, 0);
  const openProd = PRODUCTION_STATIONS.some(
    (s) =>
      progress[s.code] === 'bekliyor' ||
      progress[s.code] === 'islemde' ||
      progress[s.code] === 'sorun_var',
  );
  if (!openProd && score > 0) return 100;
  return Math.min(99, Math.round((score / denom) * 100));
}

export function summarizeActiveStations(wo: WorkOrder): string {
  if (wo.currentStation === 'tamamlandi') return 'Tamamlandı';
  if (wo.currentStation === 'sevkiyat') return 'Üretim Tamam · Sevke Hazır';
  const active = getActiveStationsOnOrder(wo).filter((code) => code !== 'sevkiyat');
  if (active.length === 0) return getStationLabel(wo.currentStation);
  return active.map((code) => getStationLabel(code)).join(' · ');
}

export type WorkOrderShippingPhase =
  | 'sevke_hazir'
  | 'planlandi_yolda'
  | 'tamamlandi'
  | 'uretimde';

export interface WorkOrderShippingSummary {
  phase: WorkOrderShippingPhase;
  totalQty: number;
  allocatedQty: number;
  remainingQty: number;
  pendingPoolQty: number;
  loadedOrOnRoadQty: number;
  deliveredQty: number;
  hasActiveLots: boolean;
  isShippingCompleted: boolean;
  lotCount: number;
  activePlates: string[];
}

export function getWorkOrderShippingSummary(
  wo: WorkOrder,
  dispatchLots: DispatchLot[],
): WorkOrderShippingSummary {
  const totalQty = Math.max(0, Number(wo.quantity) || 0);
  const woLots = dispatchLots.filter((l) => l.workOrderId === wo.id);

  let allocatedQty = 0;
  let pendingPoolQty = 0;
  let loadedOrOnRoadQty = 0;
  let deliveredQty = 0;
  const plates = new Set<string>();

  for (const lot of woLots) {
    const q = Math.max(0, Number(lot.quantity) || 0);
    allocatedQty += q;
    if (lot.status === 'planlandi') pendingPoolQty += q;
    else if (lot.status === 'araca_yuklendi' || lot.status === 'yolda') loadedOrOnRoadQty += q;
    else if (lot.status === 'teslim_edildi') deliveredQty += q;
    if (lot.vehiclePlate) plates.add(lot.vehiclePlate);
  }

  const remainingQty = Math.max(0, totalQty - allocatedQty);
  const hasActiveLots = pendingPoolQty > 0 || loadedOrOnRoadQty > 0;
  const progress = getWorkOrderStationProgress(wo);

  const allUnitsDelivered = totalQty > 0 && deliveredQty >= totalQty && !hasActiveLots;
  const closedAtStation =
    (wo.currentStation === 'tamamlandi' || progress.sevkiyat === 'tamamlandi') && !hasActiveLots;
  const isShippingCompleted = allUnitsDelivered || closedAtStation;

  let phase: WorkOrderShippingPhase;
  if (isShippingCompleted) {
    phase = 'tamamlandi';
  } else if (remainingQty === 0) {
    phase = 'planlandi_yolda';
  } else {
    const readyInPipeline =
      wo.currentStation === 'sevkiyat' ||
      wo.currentStation === 'kalite' ||
      progress.sevkiyat !== 'pasif' ||
      woLots.length > 0;
    phase = readyInPipeline ? 'sevke_hazir' : 'uretimde';
  }

  return {
    phase,
    totalQty,
    allocatedQty,
    remainingQty,
    pendingPoolQty,
    loadedOrOnRoadQty,
    deliveredQty,
    hasActiveLots,
    isShippingCompleted,
    lotCount: woLots.length,
    activePlates: Array.from(plates),
  };
}

export function normalizeVehiclePlate(plate?: string | null): string {
  return (plate || '').replace(/\s+/g, '').trim().toUpperCase();
}

export function resolveVehicleForRoute(
  routeRef: { vehicleId?: string; vehiclePlate?: string },
  vehicles: Vehicle[],
): Vehicle | undefined {
  if (routeRef.vehicleId) {
    const byId = vehicles.find((v) => v.id === routeRef.vehicleId);
    if (byId) return byId;
  }
  const normPlate = normalizeVehiclePlate(routeRef.vehiclePlate);
  if (normPlate) {
    return vehicles.find((v) => normalizeVehiclePlate(v.plate) === normPlate);
  }
  return undefined;
}

export function isVehicleActiveOnRoad(
  vehicle: Vehicle,
  routes: ShipmentRoute[],
  dispatchLots: DispatchLot[],
  excludeRouteId?: string,
): boolean {
  const normPlate = normalizeVehiclePlate(vehicle.plate);
  const activeRoute = routes.some((r) => {
    if (excludeRouteId && r.id === excludeRouteId) return false;
    if (r.status !== 'yolda') return false;
    if (r.vehicleId && r.vehicleId === vehicle.id) return true;
    return Boolean(normPlate && normalizeVehiclePlate(r.vehiclePlate) === normPlate);
  });
  if (activeRoute) return true;

  return dispatchLots.some((l) => {
    if (l.status !== 'yolda') return false;
    if (excludeRouteId && l.routeId === excludeRouteId) return false;
    if (l.vehicleId && l.vehicleId === vehicle.id) return true;
    return Boolean(normPlate && normalizeVehiclePlate(l.vehiclePlate) === normPlate);
  });
}

export type AttachmentCategory = 'client_requests' | 'client_designs' | 'production_files';

export const ATTACHMENT_CATEGORY_META: Record<
  AttachmentCategory,
  {
    label: string;
    shortLabel: string;
    description: string;
    badgeClass: string;
  }
> = {
  client_requests: {
    label: '1. Müşteri Talepleri & Referans Görseller',
    shortLabel: 'Müşteri Talepleri',
    description: 'Müşterinin ilettiği örnek stant fotoğrafları, mağaza görselleri ve brief dosyaları.',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-200',
  },
  client_designs: {
    label: '2. Müşteriye Gösterilecek Tasarımlar',
    shortLabel: 'Tasarım Sunumu',
    description: 'Tasarım ekibinin müşteri onayına sunduğu 3D render ve konsept görselleri.',
    badgeClass: 'bg-violet-50 text-violet-800 border-violet-200',
  },
  production_files: {
    label: '3. Teknik Çizim & Üretim Dosyaları',
    shortLabel: 'Teknik Çizim / Üretim',
    description: 'Atölye istasyonları için DXF, DWG, PDF kesim planları ve montaj teknik çizimleri.',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export interface ProjectAttachment {
  id: string;
  projectId: string;
  brandId: string;
  category: AttachmentCategory;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileUrl: string;
  storageKind: 'inline' | 'firebase_storage' | 'firestore_chunked' | 'external_link';
  storagePath?: string;
  chunkCount?: number;
  note?: string;
  uploadedByName: string;
  uploadedByType: 'internal' | 'external_client';
  clientUids?: string[];
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export type MaterialCategory =
  | 'Pleksi & Akrilik'
  | 'Ahşap & MDF'
  | 'Metal & Profil'
  | 'Aydınlatma & LED'
  | 'Baskı & Folyo'
  | 'Hırdavat & Aksesuar';

export type MaterialUnit = 'Plaka' | 'Metre' | 'Adet' | 'Kg' | 'Litre' | 'Rulo';

export interface Material {
  id: string;
  sku: string;
  name: string;
  category: MaterialCategory;
  unit: MaterialUnit;
  stockQty: number;
  reservedQty: number;
  criticalLevel: number;
  unitCost: number;
  supplier?: string;
  ralOrSpec?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StockMovement {
  id: string;
  materialId: string;
  materialName: string;
  movementType: 'giris' | 'cikis' | 'rezerve' | 'fire';
  quantity: number;
  unitCost: number;
  workOrderCode?: string;
  note?: string;
  performedByName?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
}

export interface QualityReport {
  id: string;
  workOrderId: string;
  workOrderCode: string;
  projectTitle: string;
  brandName: string;
  inspectorName: string;
  result: 'gecti' | 'revizyon' | 'red';
  ledTest: boolean;
  acrylicJoints: boolean;
  surfaceFinish: boolean;
  testerFit: boolean;
  uvPrint: boolean;
  packaging: boolean;
  defectNotes?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Invoice {
  id: string;
  invoiceNo: string;
  projectId: string;
  projectTitle: string;
  brandName: string;
  installmentType: 'pesinat' | 'ara_odeme' | 'bakiye' | 'ek_is';
  amount: number;
  paidAmount: number;
  dueDate: string;
  status: 'beklemede' | 'kismi' | 'odendi' | 'gecikmis';
  notes?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ServiceTicket {
  id: string;
  brandId: string;
  brandName: string;
  storeLocation: string;
  issueType: 'pleksi_kirik' | 'led_ariza' | 'gorsel_degisim' | 'mekanik_revizyon';
  description: string;
  priority: 'normal' | 'acil';
  status: 'acik' | 'ekip_atandi' | 'cozuldu';
  assignedTech?: string;
  clientUids?: string[];
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Employee {
  id: string;
  fullName: string;
  roleTitle: string;
  department: string;
  stationCode: StationFilterCode;
  shift: 'Gündüz (08:30-18:00)' | 'Gece (18:00-02:30)' | 'Saha / Montaj';
  status: 'aktif' | 'izinli' | 'pasif';
  isgCertName?: string;
  isgExpiryDate?: string;
  healthCheckDate?: string;
  isgStatus: 'gecerli' | 'yaklasiyor' | 'suresi_doldu';
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PayrollRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  department?: string;
  periodMonth: string;
  baseSalary: number;
  overtimeHours: number;
  overtimePay: number;
  bonus: number;
  deductions: number;
  netPay: number;
  paymentStatus: 'hesaplandi' | 'odendi';
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type VehicleStatus = 'musait' | 'seferde' | 'bakimda' | 'arizali';

export const VEHICLE_STATUS_LABELS: Record<VehicleStatus, string> = {
  musait: 'Müsait / Hazır',
  seferde: 'Seferde / Yolda',
  bakimda: 'Periyodik Bakımda',
  arizali: 'Arızalı / Serviste',
};

export interface Vehicle {
  id: string;
  code: string;
  name: string;
  vehicleType: ShipmentRouteVehicleType;
  plate: string;
  brandModel?: string;
  modelYear?: number;
  assignedDriverName?: string;
  assignedDriverPhone?: string;
  currentKm: number;
  lastMaintenanceDate?: string;
  nextMaintenanceDate?: string;
  nextMaintenanceKm?: number;
  inspectionDate?: string;
  insuranceExpiryDate?: string;
  status: VehicleStatus;
  faultNotes?: string;
  notes?: string;
  workspaceId: string;
  createdBy: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export const DEFAULT_FLEET_VEHICLES: Omit<
  Vehicle,
  'workspaceId' | 'createdBy' | 'createdAt' | 'updatedAt'
>[] = [
  {
    id: 'veh_panelvan_1',
    code: 'ARC-01',
    name: 'Panelvan #1 · Hızlı Şehir İçi Dağıtım',
    vehicleType: 'panelvan',
    plate: '34 CRS 101',
    brandModel: 'Ford Transit 350L Panelvan',
    modelYear: 2023,
    assignedDriverName: 'Uğur Kurt',
    assignedDriverPhone: '0532 410 11 01',
    currentKm: 64200,
    lastMaintenanceDate: '2026-09-10',
    nextMaintenanceDate: '2027-01-10',
    nextMaintenanceKm: 75000,
    inspectionDate: '2027-05-18',
    insuranceExpiryDate: '2027-04-01',
    status: 'musait',
    faultNotes: '',
    notes: '12 m³ · Acil tester standı ve numune teslimatları için.',
  },
  {
    id: 'veh_kamyonet_1',
    code: 'ARC-02',
    name: 'Kamyonet #1 · AVM Stand Dağıtım',
    vehicleType: 'kamyonet_3_5t',
    plate: '34 CRS 102',
    brandModel: 'Iveco Daily 35C16 Kapalı Kasa',
    modelYear: 2022,
    assignedDriverName: 'Kadir Bulut',
    assignedDriverPhone: '0532 410 11 02',
    currentKm: 118400,
    lastMaintenanceDate: '2026-10-05',
    nextMaintenanceDate: '2027-02-05',
    nextMaintenanceKm: 130000,
    inspectionDate: '2027-03-22',
    insuranceExpiryDate: '2027-06-15',
    status: 'musait',
    faultNotes: '',
    notes: '22 m³ · Liftli kapalı kasa, 8 Euro palet kapasiteli.',
  },
  {
    id: 'veh_kamyonet_2',
    code: 'ARC-03',
    name: 'Kamyonet #2 · Anadolu Yakası AVM',
    vehicleType: 'kamyonet_3_5t',
    plate: '34 CRS 103',
    brandModel: 'Ford Transit 350ED Kamyonet',
    modelYear: 2023,
    assignedDriverName: 'Sinan Yalçın',
    assignedDriverPhone: '0532 410 11 03',
    currentKm: 91500,
    lastMaintenanceDate: '2026-08-20',
    nextMaintenanceDate: '2026-12-20',
    nextMaintenanceKm: 100000,
    inspectionDate: '2027-01-14',
    insuranceExpiryDate: '2027-02-28',
    status: 'musait',
    faultNotes: '',
    notes: '22 m³ · Gece AVM mal kabul ekibi için donanımlı.',
  },
  {
    id: 'veh_kamyonet_3',
    code: 'ARC-04',
    name: 'Kamyonet #3 · Avrupa Yakası AVM',
    vehicleType: 'kamyonet_3_5t',
    plate: '34 CRS 104',
    brandModel: 'Mercedes Sprinter 317 CDI Kasa',
    modelYear: 2024,
    assignedDriverName: 'Murat Kaya',
    assignedDriverPhone: '0532 410 11 04',
    currentKm: 48300,
    lastMaintenanceDate: '2026-10-18',
    nextMaintenanceDate: '2027-03-18',
    nextMaintenanceKm: 60000,
    inspectionDate: '2027-08-10',
    insuranceExpiryDate: '2027-08-10',
    status: 'musait',
    faultNotes: '',
    notes: '22 m³ · GPS aktif, K1 yetki belgeli.',
  },
  {
    id: 'veh_kamyonet_4',
    code: 'ARC-05',
    name: 'Kamyonet #4 · Marmara / Ankara Hattı',
    vehicleType: 'kamyonet_3_5t',
    plate: '34 CRS 105',
    brandModel: 'Isuzu NPR8 Long Kapalı Kasa',
    modelYear: 2021,
    assignedDriverName: 'Erhan Şahin',
    assignedDriverPhone: '0532 410 11 05',
    currentKm: 154900,
    lastMaintenanceDate: '2026-07-12',
    nextMaintenanceDate: '2026-11-28',
    nextMaintenanceKm: 155000,
    inspectionDate: '2026-12-05',
    insuranceExpiryDate: '2027-01-19',
    status: 'bakimda',
    faultNotes: '155.000 km yağ/filtre bakımı ve arka kapı kilit ayarı yapılıyor.',
    notes: '22 m³ · Şehirlerarası dağıtım aracı.',
  },
  {
    id: 'veh_kamyonet_5',
    code: 'ARC-06',
    name: 'Kamyonet #5 · Saha Montaj & Servis',
    vehicleType: 'kamyonet_3_5t',
    plate: '34 CRS 106',
    brandModel: 'Fiat Ducato Maxi Kasa',
    modelYear: 2022,
    assignedDriverName: 'Onur Çetin',
    assignedDriverPhone: '0532 410 11 06',
    currentKm: 103200,
    lastMaintenanceDate: '2026-09-25',
    nextMaintenanceDate: '2027-01-25',
    nextMaintenanceKm: 115000,
    inspectionDate: '2027-04-30',
    insuranceExpiryDate: '2027-05-20',
    status: 'musait',
    faultNotes: '',
    notes: '22 m³ · Montaj takım sandığı ve yedek LED rafı sabitlenmiş.',
  },
  {
    id: 'veh_kamyon_1',
    code: 'ARC-07',
    name: 'Kamyon #1 · 10 Teker Ağır Fuar & Toplu Sevk',
    vehicleType: 'kamyon_10_teker',
    plate: '34 CRS 107',
    brandModel: 'Mercedes-Benz Atego 1518 Kapalı Kasa',
    modelYear: 2021,
    assignedDriverName: 'İsmail Demir',
    assignedDriverPhone: '0532 410 11 07',
    currentKm: 186500,
    lastMaintenanceDate: '2026-10-02',
    nextMaintenanceDate: '2027-02-02',
    nextMaintenanceKm: 200000,
    inspectionDate: '2027-02-15',
    insuranceExpiryDate: '2027-03-30',
    status: 'musait',
    faultNotes: '',
    notes: '42 m³ · 12 ton taşıma kapasitesi, 18 Euro palet, liftli.',
  },
  {
    id: 'veh_binek_1',
    code: 'ARC-08',
    name: 'Binek Otomobil #1 · Hızlı Numune & Keşif',
    vehicleType: 'binek',
    plate: '34 CRS 108',
    brandModel: 'Renault Megane Sedan 1.5 dCi',
    modelYear: 2024,
    assignedDriverName: 'Tolga Vural',
    assignedDriverPhone: '0532 410 11 08',
    currentKm: 32400,
    lastMaintenanceDate: '2026-10-12',
    nextMaintenanceDate: '2027-04-12',
    nextMaintenanceKm: 45000,
    inspectionDate: '2027-09-15',
    insuranceExpiryDate: '2027-09-15',
    status: 'musait',
    faultNotes: '',
    notes: '0.8 m³ · Acil masaüstü tester, numune teslimatı, yedek LED trafo ve saha keşifleri için.',
  },
];

export interface CompanySettings {
  id: string;
  companyName: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  taxOffice?: string;
  standTypes?: string[];
  workspaceId: string;
  updatedBy: string;
  updatedAt?: Timestamp;
}

function extractMaxCodeSuffix(codes: string[], fallbackBase: number): number {
  let maxVal = fallbackBase;
  for (const code of codes) {
    const match = /(\d+)\s*$/.exec(code || '');
    if (match) {
      const n = Number(match[1]);
      if (Number.isFinite(n) && n > maxVal) {
        maxVal = n;
      }
    }
  }
  return maxVal;
}

export function generateNextProjectCode(projects: Project[]): string {
  const year = new Date().getFullYear();
  const next = extractMaxCodeSuffix(projects.map((p) => p.code), 100) + 1;
  return `PRJ-${year}-${String(next).padStart(3, '0')}`;
}

export function generateNextWorkOrderCode(workOrders: WorkOrder[]): string {
  const year = new Date().getFullYear();
  const next = extractMaxCodeSuffix(workOrders.map((w) => w.code), 100) + 1;
  return `WO-${year}-${String(next).padStart(3, '0')}`;
}

export function generateNextInvoiceCode(invoices: Invoice[]): string {
  const year = new Date().getFullYear();
  const next = extractMaxCodeSuffix(invoices.map((i) => i.invoiceNo), 100) + 1;
  return `FAT-${year}-${String(next).padStart(3, '0')}`;
}

export function deriveProjectStageFromWorkOrders(
  project: Project | undefined,
  projectWorkOrders: WorkOrder[],
  dispatchLots: DispatchLot[],
  lotStatusOverrides?: Map<string, DispatchLotStatus>,
): ProjectStage {
  if (!project) return 'uretim';
  const currentNorm = normalizeProjectStage(project.stage);
  if (projectWorkOrders.length === 0) return currentNorm;

  const isStepOpen = (st: StationStepStatus | undefined) =>
    st === 'bekliyor' || st === 'islemde' || st === 'sorun_var';

  const anyPreShippingOpen = projectWorkOrders.some((wo) => {
    if (wo.currentStation === 'tamamlandi') return false;
    const progress = getWorkOrderStationProgress(wo);
    return (
      MANUFACTURING_STATION_CODES.some((code) => isStepOpen(progress[code])) ||
      isStepOpen(progress.kalite)
    );
  });

  if (anyPreShippingOpen) {
    return 'uretim';
  }

  const anyShippingStillOpen = projectWorkOrders.some((wo) => {
    if (wo.currentStation !== 'tamamlandi') return true;
    const progress = getWorkOrderStationProgress(wo);
    if (isStepOpen(progress.sevkiyat)) return true;
    const woLots = dispatchLots.filter((l) => l.workOrderId === wo.id);
    if (
      woLots.some((l) => (lotStatusOverrides?.get(l.id) ?? l.status) !== 'teslim_edildi')
    ) {
      return true;
    }
    return false;
  });

  if (anyShippingStillOpen) {
    return 'montaj';
  }

  return 'tamamlandi';
}

