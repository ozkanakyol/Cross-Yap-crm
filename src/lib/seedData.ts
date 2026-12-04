import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  DEFAULT_FLEET_VEHICLES,
  estimateStandLoadMetrics,
  type PriorityLevel,
  type ProjectStage,
  type SampleStatus,
  type StandType,
  type StationCode,
  type StationFilterCode,
  WORKSPACE_ID,
} from '../types/erp';

const STATION_SEQUENCE: StationCode[] = [
  'ahsap_cnc',
  'metal_cnc',
  'pleksi',
  'baski',
  'elektrik',
  'boyahane',
  'kalite',
  'sevkiyat',
];

function completedBefore(station: StationCode | 'tamamlandi'): string[] {
  if (station === 'tamamlandi') return [...STATION_SEQUENCE];
  const idx = STATION_SEQUENCE.indexOf(station);
  return idx <= 0 ? [] : STATION_SEQUENCE.slice(0, idx);
}

async function fetchExistingDocs(colName: string): Promise<Map<string, Record<string, unknown>>> {
  const snap = await getDocs(
    query(collection(db, colName), where('workspaceId', '==', WORKSPACE_ID)),
  );
  const map = new Map<string, Record<string, unknown>>();
  for (const d of snap.docs) {
    map.set(d.id, d.data() as Record<string, unknown>);
  }
  return map;
}

export interface SeedResult {
  addedEmployees: number;
  addedProjects: number;
  addedWorkOrders: number;
}

type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;

async function commitOpsInChunks(ops: BatchOp[], chunkSize = 8): Promise<void> {
  for (let i = 0; i < ops.length; i += chunkSize) {
    const chunk = ops.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const op of chunk) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function seedFactoryData(uid: string): Promise<SeedResult> {
  let activeStage = 'seedFactoryData';
  try {
    // 0. Company Settings (admin only, create only if missing so user edits are preserved)
    activeStage = 'seedFactoryData/companySettings';
    try {
      const companyRef = doc(db, 'companySettings', 'main');
      const existingCompany = await getDoc(companyRef);
      if (!existingCompany.exists()) {
        await setDoc(companyRef, {
          companyName: 'Cross Yapı Tasarım Stand Hizmetleri İnş. ve Mob. San. Tic. Ltd. Şti.',
          address: 'Osmangazi Mah. 3215 Sokak No:10/1, Esenyurt / İstanbul',
          phone: '+90 212 283 17 07',
          email: 'info@crossyapi.com',
          website: 'https://crossyapi.com',
          taxOffice: 'Esenyurt V.D.',
          workspaceId: WORKSPACE_ID,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-admin staff skip companySettings write
    }

    // 1. Cosmetic Brands
    const brands = [
      {
        id: 'brand_flormar',
        name: 'Flormar',
        category: 'Kozmetik',
        segment: 'Renkli Kozmetik & Perakende',
        storeCount: 240,
        city: 'İstanbul / Global',
        satisfactionScore: 4.9,
        notes: 'Akrilik tester modüllü mağaza duvar üniteleri ve sezonluk gondol projeleri.',
      },
      {
        id: 'brand_note',
        name: 'NOTE Cosmetics',
        category: 'Kozmetik',
        segment: 'Mağaza İçi Teşhir & Ada Stand',
        storeCount: 165,
        city: 'İstanbul / Avrupa',
        satisfactionScore: 4.8,
        notes: 'Özel LED aydınlatmalı makyaj test tezgahları ve lake orta ada üniteleri.',
      },
      {
        id: 'brand_alix',
        name: 'Alix Avien Paris',
        category: 'Kozmetik',
        segment: 'Premium Kozmetik Stand',
        storeCount: 110,
        city: 'İstanbul / Türkiye Geneli',
        satisfactionScore: 4.7,
        notes: 'Siyah mat lake ve altın elektrostatik metal kombinasyonlu mağaza giriş üniteleri.',
      },
      {
        id: 'brand_bcolour',
        name: 'b.colour',
        category: 'Kozmetik',
        segment: 'Genç Segment Gondol',
        storeCount: 85,
        city: 'İstanbul / Ankara / İzmir',
        satisfactionScore: 4.8,
        notes: 'Yüksek kontrastlı UV baskılı renkli pleksi ruj ve maskara teşhir üniteleri.',
      },
      {
        id: 'brand_purest',
        name: 'The Purest Solutions',
        category: 'Cilt Bakım',
        segment: 'Dermokozmetik Eczane & Zincir',
        storeCount: 320,
        city: 'Türkiye Geneli',
        satisfactionScore: 4.9,
        notes: 'Kavisli MDF gövde, 4000K gün ışığı LED raf aydınlatmalı cilt bakım üniteleri.',
      },
    ];

    // 2. Raw Materials Inventory (10 items)
    const materials = [
      { id: 'mat_pleksi_5mm', sku: 'PLK-005-TRF', name: '5mm Şeffaf Dökme Pleksi (205x305)', category: 'Pleksi & Akrilik', unit: 'Plaka', stockQty: 48, reservedQty: 18, criticalLevel: 20, unitCost: 3450, supplier: 'Policam Akrilik', ralOrSpec: 'Şeffaf %92 Işık Geçirgen' },
      { id: 'mat_pleksi_siyah', sku: 'PLK-003-SYH', name: '3mm Parlak Siyah Pleksi Levha', category: 'Pleksi & Akrilik', unit: 'Plaka', stockQty: 14, reservedQty: 8, criticalLevel: 15, unitCost: 2650, supplier: 'Policam Akrilik', ralOrSpec: 'RAL 9005 Gloss' },
      { id: 'mat_pleksi_buzlu', sku: 'PLK-005-BZL', name: '5mm Buzlu Opal Difüzör Pleksi', category: 'Pleksi & Akrilik', unit: 'Plaka', stockQty: 32, reservedQty: 9, criticalLevel: 12, unitCost: 3680, supplier: 'Policam Akrilik', ralOrSpec: 'Satin Frost Opal' },
      { id: 'mat_mdf_18mm', sku: 'MDF-018-HAM', name: '18mm 1. Sınıf Ham MDF (210x280)', category: 'Ahşap & MDF', unit: 'Plaka', stockQty: 92, reservedQty: 30, criticalLevel: 25, unitCost: 1180, supplier: 'Yıldız Entegre', ralOrSpec: 'E1 Kalite Lake Uygun' },
      { id: 'mat_mdf_bukum', sku: 'MDF-008-BKM', name: '8mm Esnek Büküm MDF (Kavisli Gövde)', category: 'Ahşap & MDF', unit: 'Plaka', stockQty: 42, reservedQty: 14, criticalLevel: 15, unitCost: 940, supplier: 'Kastamonu Entegre', ralOrSpec: 'R250 Radyus Büküm' },
      { id: 'mat_lake_9003', sku: 'BOY-9003-MAT', name: 'Poliüretan Mat Lake Boya + Sertleştirici', category: 'Ahşap & MDF', unit: 'Litre', stockQty: 36, reservedQty: 12, criticalLevel: 20, unitCost: 620, supplier: 'Dewilux Boya', ralOrSpec: 'RAL 9003 Sinyal Beyazı' },
      { id: 'mat_profil_2020', sku: 'MTL-2020-DKP', name: '20x20x1.5mm DKP Kutu Profil', category: 'Metal & Profil', unit: 'Metre', stockQty: 260, reservedQty: 90, criticalLevel: 100, unitCost: 115, supplier: 'Borusan Profil', ralOrSpec: 'Elektrostatik Siyah Hazır' },
      { id: 'mat_led_4000k', sku: 'LED-2835-4K', name: '24V SMD 2835 Gün Işığı Şerit LED (120 LED/m)', category: 'Aydınlatma & LED', unit: 'Metre', stockQty: 180, reservedQty: 65, criticalLevel: 80, unitCost: 95, supplier: 'Samsung LED TR', ralOrSpec: '4000K CRI>90 24V' },
      { id: 'mat_trafo_100w', sku: 'TRF-24V-100W', name: '24V 100W Slim Metal LED Trafo', category: 'Aydınlatma & LED', unit: 'Adet', stockQty: 12, reservedQty: 8, criticalLevel: 15, unitCost: 420, supplier: 'MeanWell TR', ralOrSpec: 'IP20 Sessiz Fanless' },
      { id: 'mat_uv_folyo', sku: 'BSK-UV-CAST', name: 'Mat Cast Laminasyonlu UV Baskı Folyo', category: 'Baskı & Folyo', unit: 'Rulo', stockQty: 9, reservedQty: 2, criticalLevel: 5, unitCost: 2900, supplier: '3M Grafik', ralOrSpec: '137cm x 50m' },
    ];

    // 3. 30 Factory Employees distributed rationally across 8 stations + Planning/Warehouse
    const employees: {
      id: string;
      fullName: string;
      roleTitle: string;
      department: string;
      stationCode: StationFilterCode;
      shift: 'Gündüz (08:30-18:00)' | 'Gece (18:00-02:30)' | 'Saha / Montaj';
      status: 'aktif' | 'izinli' | 'pasif';
      isgCertName: string;
      isgExpiryDate: string;
      healthCheckDate: string;
      isgStatus: 'gecerli' | 'yaklasiyor' | 'suresi_doldu';
      baseSalary: number;
      overtimeHours: number;
      bonus: number;
    }[] = [
      // Ahşap CNC (4)
      { id: 'emp_1', fullName: 'Ahmet Yılmaz', roleTitle: 'Ahşap CNC Ustabaşı', department: 'Ahşap CNC Atölyesi', stationCode: 'ahsap_cnc', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Ahşap CNC & Mesleki Yeterlilik İSG', isgExpiryDate: '2027-06-15', healthCheckDate: '2027-03-01', isgStatus: 'gecerli', baseSalary: 46000, overtimeHours: 14, bonus: 3000 },
      { id: 'emp_7', fullName: 'İbrahim Karahan', roleTitle: '5 Eksen CNC Router Operatörü', department: 'Ahşap CNC Atölyesi', stationCode: 'ahsap_cnc', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'CNC Makine Güvenliği & Temel İSG', isgExpiryDate: '2027-08-12', healthCheckDate: '2027-05-14', isgStatus: 'gecerli', baseSalary: 41000, overtimeHours: 16, bonus: 2000 },
      { id: 'emp_8', fullName: 'Yusuf Taş', roleTitle: 'Ebatlama & Kenar Bantlama Ustası', department: 'Ahşap CNC Atölyesi', stationCode: 'ahsap_cnc', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Ağaç İşleri İş Güvenliği Sertifikası', isgExpiryDate: '2027-04-18', healthCheckDate: '2027-02-11', isgStatus: 'gecerli', baseSalary: 37500, overtimeHours: 10, bonus: 1500 },
      { id: 'emp_9', fullName: 'Ramazan Koç', roleTitle: 'Ahşap Kasa & Kavis Montaj Ustası', department: 'Ahşap CNC Atölyesi', stationCode: 'ahsap_cnc', shift: 'Gece (18:00-02:30)', status: 'aktif', isgCertName: 'Marangozhane & Toz Koruma İSG', isgExpiryDate: '2026-12-22', healthCheckDate: '2027-03-09', isgStatus: 'yaklasiyor', baseSalary: 39000, overtimeHours: 12, bonus: 1800 },

      // Metal CNC (4)
      { id: 'emp_6', fullName: 'Mustafa Kaya', roleTitle: 'Metal CNC & Lazer Kesim Şefi', department: 'Metal CNC Atölyesi', stationCode: 'metal_cnc', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Metal Lazer & Kaynak İSG Belgesi', isgExpiryDate: '2027-07-20', healthCheckDate: '2027-04-10', isgStatus: 'gecerli', baseSalary: 47000, overtimeHours: 15, bonus: 3200 },
      { id: 'emp_10', fullName: 'Hakan Demirci', roleTitle: 'Fiber Lazer & Abkant Büküm Operatörü', department: 'Metal CNC Atölyesi', stationCode: 'metal_cnc', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Yüksek Güç Lazer & Metal İşleme İSG', isgExpiryDate: '2027-09-05', healthCheckDate: '2027-06-01', isgStatus: 'gecerli', baseSalary: 42500, overtimeHours: 18, bonus: 2200 },
      { id: 'emp_11', fullName: 'Ömer Faruk Şen', roleTitle: 'TIG / Gazaltı Kaynak Ustası', department: 'Metal CNC Atölyesi', stationCode: 'metal_cnc', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'MYK Çelik Kaynakçısı & Yangın İSG', isgExpiryDate: '2027-05-30', healthCheckDate: '2027-02-20', isgStatus: 'gecerli', baseSalary: 41500, overtimeHours: 12, bonus: 2000 },
      { id: 'emp_12', fullName: 'Furkan Aksoy', roleTitle: 'Metal Taşlama & Karkas Hazırlık Teknisyeni', department: 'Metal CNC Atölyesi', stationCode: 'metal_cnc', shift: 'Gece (18:00-02:30)', status: 'izinli', isgCertName: 'Metal İşleri Temel İSG', isgExpiryDate: '2027-03-14', healthCheckDate: '2027-01-25', isgStatus: 'gecerli', baseSalary: 36500, overtimeHours: 8, bonus: 1000 },

      // Pleksi (4)
      { id: 'emp_2', fullName: 'Kemal Özdemir', roleTitle: 'Akrilik Lazer & Büküm Uzmanı', department: 'Pleksi Atölyesi', stationCode: 'pleksi', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Lazer Kesim & Kimyasal Güvenlik İSG', isgExpiryDate: '2026-12-10', healthCheckDate: '2027-01-20', isgStatus: 'yaklasiyor', baseSalary: 43000, overtimeHours: 11, bonus: 2500 },
      { id: 'emp_13', fullName: 'Selçuk Aydın', roleTitle: 'Pleksi Isı Büküm & Yapıştırma Ustası', department: 'Pleksi Atölyesi', stationCode: 'pleksi', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Kimyasal Buhar & Havalandırma İSG', isgExpiryDate: '2027-07-02', healthCheckDate: '2027-04-12', isgStatus: 'gecerli', baseSalary: 38500, overtimeHours: 14, bonus: 1800 },
      { id: 'emp_14', fullName: 'Burak Güneş', roleTitle: 'Elmas Polisaj & Tester Yuva Operatörü', department: 'Pleksi Atölyesi', stationCode: 'pleksi', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Temel İSG & Göz Koruma Eğitimi', isgExpiryDate: '2027-08-19', healthCheckDate: '2027-05-03', isgStatus: 'gecerli', baseSalary: 37000, overtimeHours: 9, bonus: 1500 },
      { id: 'emp_15', fullName: 'Emre Kılıç', roleTitle: 'CO2 Pleksi Lazer Operatörü', department: 'Pleksi Atölyesi', stationCode: 'pleksi', shift: 'Gece (18:00-02:30)', status: 'aktif', isgCertName: 'CO2 Lazer & Acil Durum İSG', isgExpiryDate: '2027-10-08', healthCheckDate: '2027-06-18', isgStatus: 'gecerli', baseSalary: 39500, overtimeHours: 15, bonus: 2000 },

      // Boyahane (4)
      { id: 'emp_3', fullName: 'Hasan Şahin', roleTitle: 'Boyahane & Lake Şefi', department: 'Boyahane', stationCode: 'boyahane', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Solunum Koruma & Boyahane İSG', isgExpiryDate: '2026-11-15', healthCheckDate: '2026-11-30', isgStatus: 'suresi_doldu', baseSalary: 46500, overtimeHours: 18, bonus: 3000 },
      { id: 'emp_16', fullName: 'Cemil Erdoğan', roleTitle: 'İpek Mat & Parlak Lake Boya Ustası', department: 'Boyahane', stationCode: 'boyahane', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Kimyasal Boya & ATEX İSG Belgesi', isgExpiryDate: '2027-05-12', healthCheckDate: '2027-02-14', isgStatus: 'gecerli', baseSalary: 41000, overtimeHours: 16, bonus: 2200 },
      { id: 'emp_17', fullName: 'Tuncay Polat', roleTitle: 'Astar & Zımpara Hazırlık Ustası', department: 'Boyahane', stationCode: 'boyahane', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Toz Maskesi & Solunum İSG Eğitimi', isgExpiryDate: '2027-04-28', healthCheckDate: '2027-01-30', isgStatus: 'gecerli', baseSalary: 36500, overtimeHours: 12, bonus: 1500 },
      { id: 'emp_18', fullName: 'Volkan Tekin', roleTitle: 'Elektrostatik Toz Boya Operatörü', department: 'Boyahane', stationCode: 'boyahane', shift: 'Gece (18:00-02:30)', status: 'aktif', isgCertName: 'Elektrostatik Fırın Güvenliği İSG', isgExpiryDate: '2026-12-08', healthCheckDate: '2027-02-01', isgStatus: 'yaklasiyor', baseSalary: 39000, overtimeHours: 14, bonus: 1800 },

      // Baskı & Grafik (3)
      { id: 'emp_19', fullName: 'Derya Korkmaz', roleTitle: 'UV Flatbed Baskı & Renk Yönetimi Şefi', department: 'Baskı & Grafik', stationCode: 'baski', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'UV Mürekkep & Kimyasal İSG', isgExpiryDate: '2027-09-14', healthCheckDate: '2027-06-22', isgStatus: 'gecerli', baseSalary: 43000, overtimeHours: 10, bonus: 2400 },
      { id: 'emp_20', fullName: 'Mert Caner', roleTitle: 'Serigrafi & Tampon Baskı Ustası', department: 'Baskı & Grafik', stationCode: 'baski', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Temel İSG & Solvent Havalandırma', isgExpiryDate: '2027-06-05', healthCheckDate: '2027-03-19', isgStatus: 'gecerli', baseSalary: 38000, overtimeHours: 8, bonus: 1500 },
      { id: 'emp_21', fullName: 'Seda Yüksel', roleTitle: 'Folyo Kesim & Magnet Uygulama Teknisyeni', department: 'Baskı & Grafik', stationCode: 'baski', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Temel İSG & Ergonomi Sertifikası', isgExpiryDate: '2027-11-01', healthCheckDate: '2027-07-12', isgStatus: 'gecerli', baseSalary: 35500, overtimeHours: 6, bonus: 1200 },

      // Elektrik & LED (3)
      { id: 'emp_4', fullName: 'Serkan Çelik', roleTitle: 'Elektrik & LED Teknisyeni', department: 'Elektrik & Saha Montaj', stationCode: 'elektrik', shift: 'Saha / Montaj', status: 'aktif', isgCertName: 'EKAT Yüksek Gerilim & Yüksekte Çalışma', isgExpiryDate: '2027-08-22', healthCheckDate: '2027-05-10', isgStatus: 'gecerli', baseSalary: 42000, overtimeHours: 22, bonus: 2500 },
      { id: 'emp_22', fullName: 'Barış Doğan', roleTitle: '24V LED & Trafo Kablolama Ustası', department: 'Elektrik & Saha Montaj', stationCode: 'elektrik', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Alçak Gerilim & Lehimleme İSG', isgExpiryDate: '2027-07-11', healthCheckDate: '2027-04-08', isgStatus: 'gecerli', baseSalary: 38500, overtimeHours: 14, bonus: 1800 },
      { id: 'emp_23', fullName: 'Onur Çetin', roleTitle: 'Mağaza Elektrik & Aydınlatma Montaj Teknisyeni', department: 'Elektrik & Saha Montaj', stationCode: 'elektrik', shift: 'Saha / Montaj', status: 'aktif', isgCertName: 'AVM Gece Çalışma & Yüksekte Çalışma İSG', isgExpiryDate: '2026-11-18', healthCheckDate: '2027-01-15', isgStatus: 'suresi_doldu', baseSalary: 39500, overtimeHours: 20, bonus: 2000 },

      // Ön Kurulum & Kalite Kontrol (3)
      { id: 'emp_5', fullName: 'Zeynep Yıldırım', roleTitle: 'Kalite Kontrol Sorumlusu', department: 'Kalite & Güvence', stationCode: 'kalite', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Temel İSG & Ergonomi Eğitimi', isgExpiryDate: '2027-09-01', healthCheckDate: '2027-04-15', isgStatus: 'gecerli', baseSalary: 44500, overtimeHours: 8, bonus: 2500 },
      { id: 'emp_24', fullName: 'Elif Aslan', roleTitle: '6 Nokta KK & Tester Uyum Uzmanı', department: 'Kalite & Güvence', stationCode: 'kalite', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Temel İSG & Ölçüm Kalibrasyonu', isgExpiryDate: '2027-10-14', healthCheckDate: '2027-06-20', isgStatus: 'gecerli', baseSalary: 38500, overtimeHours: 6, bonus: 1600 },
      { id: 'emp_25', fullName: 'Gökhan Özkan', roleTitle: 'Ön Kurulum & LED Yanma Testi Teknisyeni', department: 'Kalite & Güvence', stationCode: 'kalite', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Elektrik Test & Temel İSG', isgExpiryDate: '2027-06-28', healthCheckDate: '2027-03-22', isgStatus: 'gecerli', baseSalary: 37000, overtimeHours: 10, bonus: 1500 },

      // Paketleme & Sevkiyat (3)
      { id: 'emp_26', fullName: 'Kadir Bulut', roleTitle: 'Sevkiyat & Lojistik Şefi', department: 'Paketleme & Sevkiyat', stationCode: 'sevkiyat', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Forklift Operatörü & Yük Güvenliği İSG', isgExpiryDate: '2027-08-05', healthCheckDate: '2027-05-11', isgStatus: 'gecerli', baseSalary: 41000, overtimeHours: 16, bonus: 2000 },
      { id: 'emp_27', fullName: 'Sinan Yalçın', roleTitle: 'Ahşap Sandıklama & Ambalaj Ustası', department: 'Paketleme & Sevkiyat', stationCode: 'sevkiyat', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Manuel Taşıma & Depo İSG', isgExpiryDate: '2027-05-19', healthCheckDate: '2027-02-28', isgStatus: 'gecerli', baseSalary: 34500, overtimeHours: 12, bonus: 1200 },
      { id: 'emp_28', fullName: 'Uğur Kurt', roleTitle: 'Mağaza Kurulum & Saha Sevkiyat Görevlisi', department: 'Paketleme & Sevkiyat', stationCode: 'sevkiyat', shift: 'Saha / Montaj', status: 'aktif', isgCertName: 'SRC & Yüksekte Çalışma İSG', isgExpiryDate: '2027-07-30', healthCheckDate: '2027-04-17', isgStatus: 'gecerli', baseSalary: 37500, overtimeHours: 24, bonus: 2200 },

      // Planlama & Depo Genel (2)
      { id: 'emp_29', fullName: 'Nazlı Demirtaş', roleTitle: 'Üretim Planlama & Endüstri Mühendisi', department: 'Üretim Planlama', stationCode: 'all', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'İSG Kurul Üyesi & Acil Durum', isgExpiryDate: '2027-11-15', healthCheckDate: '2027-08-01', isgStatus: 'gecerli', baseSalary: 52000, overtimeHours: 6, bonus: 4000 },
      { id: 'emp_30', fullName: 'Tolga Vural', roleTitle: 'Hammadde Depo & Satınalma Sorumlusu', department: 'Stok & Depo', stationCode: 'all', shift: 'Gündüz (08:30-18:00)', status: 'aktif', isgCertName: 'Forklift & Kimyasal Depolama İSG', isgExpiryDate: '2027-09-22', healthCheckDate: '2027-06-15', isgStatus: 'gecerli', baseSalary: 43000, overtimeHours: 8, bonus: 2000 },
    ];

    // 4. 20 Cosmetic Display Projects
    const projects: {
      id: string;
      code: string;
      brandId: string;
      brandName: string;
      title: string;
      standType: StandType;
      storeChain: string;
      quantity: number;
      stage: ProjectStage;
      priority: PriorityLevel;
      deadline: string;
      estimatedCost: number;
      quoteAmount: number;
      sampleStatus: SampleStatus;
      bodyMaterial: string;
      acrylicSpec: string;
      ralCode: string;
      ledSpec: string;
      printSpec: string;
      designNotes: string;
      bomItems: { materialId: string; materialName: string; unit: string; qtyPerUnit: number; unitCost: number }[];
    }[] = [
      {
        id: 'prj_flormar_gondol',
        code: 'PRJ-2026-101',
        brandId: 'brand_flormar',
        brandName: 'Flormar',
        title: 'Watsons 2026 Yeni Nesil Işıklı Ruj & Fondöten Gondolu',
        standType: 'Gondol',
        storeChain: 'Watsons Türkiye (45 Mağaza)',
        quantity: 45,
        stage: 'uretim',
        priority: 'acil',
        deadline: '2026-12-02',
        estimatedCost: 472500,
        quoteAmount: 765000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '18mm Lake Boyalı MDF + 20x20 Metal Alt Baza',
        acrylicSpec: '5mm Şeffaf Dökme Pleksi Tester Blokları',
        ralCode: 'RAL 9003 Mat + RAL 3020 Kurumsal',
        ledSpec: '24V 4000K CRI>90 Raf Altı Difüzörlü LED',
        printSpec: 'UV Direkt Logo + Değişebilir Magnet Kampanya Başlığı',
        designNotes: 'Tester yuvaları ±0.5mm CNC toleranslı işlenecek. Kablolar sağ arka dikmeden gizlenecek.',
        bomItems: [
          { materialId: 'mat_mdf_18mm', materialName: '18mm 1. Sınıf Ham MDF (210x280)', unit: 'Plaka', qtyPerUnit: 2, unitCost: 1180 },
          { materialId: 'mat_pleksi_5mm', materialName: '5mm Şeffaf Dökme Pleksi (205x305)', unit: 'Plaka', qtyPerUnit: 1, unitCost: 3450 },
          { materialId: 'mat_led_4000k', materialName: '24V SMD 2835 Gün Işığı Şerit LED (120 LED/m)', unit: 'Metre', qtyPerUnit: 8, unitCost: 95 },
          { materialId: 'mat_trafo_100w', materialName: '24V 100W Slim Metal LED Trafo', unit: 'Adet', qtyPerUnit: 1, unitCost: 420 },
        ],
      },
      {
        id: 'prj_purest_ada',
        code: 'PRJ-2026-102',
        brandId: 'brand_purest',
        brandName: 'The Purest Solutions',
        title: 'Kavisli Cilt Bakım Serum Ada Standı',
        standType: 'Ada / Kiosk',
        storeChain: 'Gratis Flagship (20 Mağaza)',
        quantity: 20,
        stage: 'uretim',
        priority: 'yuksek',
        deadline: '2026-12-08',
        estimatedCost: 298000,
        quoteAmount: 480000,
        sampleStatus: 'onaylandi',
        bodyMaterial: 'Büküm MDF Gövde + Paslanmaz Pirinç Detay',
        acrylicSpec: '5mm Buzlu Akrilik Serum Yuvaları',
        ralCode: 'RAL 9010 Kırık Beyaz İpek Mat',
        ledSpec: '4000K Çevresel Gizli LED + 100W Trafo',
        printSpec: '3D Kabartma Pleksi Logo + UV QR Bilgi Paneli',
        designNotes: 'Kavis yarıçapı R350; boyahanede 3 kat astar sonrası ipek mat lake atılacak.',
        bomItems: [
          { materialId: 'mat_mdf_bukum', materialName: '8mm Esnek Büküm MDF (Kavisli Gövde)', unit: 'Plaka', qtyPerUnit: 3, unitCost: 940 },
          { materialId: 'mat_pleksi_buzlu', materialName: '5mm Buzlu Opal Difüzör Pleksi', unit: 'Plaka', qtyPerUnit: 1, unitCost: 3680 },
          { materialId: 'mat_trafo_100w', materialName: '24V 100W Slim Metal LED Trafo', unit: 'Adet', qtyPerUnit: 1, unitCost: 420 },
        ],
      },
      {
        id: 'prj_note_duvar',
        code: 'PRJ-2026-103',
        brandId: 'brand_note',
        brandName: 'NOTE Cosmetics',
        title: 'Sephora Konsept Aydınlatmalı Duvar Teşhir Ünitesi',
        standType: 'Duvar Ünitesi',
        storeChain: 'Sephora Türkiye (12 Mağaza)',
        quantity: 12,
        stage: 'uretim',
        priority: 'yuksek',
        deadline: '2026-12-18',
        estimatedCost: 264000,
        quoteAmount: 432000,
        sampleStatus: 'onaylandi',
        bodyMaterial: 'Elektrostatik Siyah Metal Karkas + MDF Lake',
        acrylicSpec: '3mm Parlak Siyah Pleksi Basamaklı Kasetler',
        ralCode: 'RAL 9005 Mat Siyah + Altın Fırçalı',
        ledSpec: '3000K-4000K Yüksek CRI Çift Sıra Raf LED',
        printSpec: 'Backlit Duratrans Işıklı Kutu Görseli',
        designNotes: 'Prototip Esenyurt showroomda onaylandı; seri üretime alındı.',
        bomItems: [
          { materialId: 'mat_profil_2020', materialName: '20x20x1.5mm DKP Kutu Profil', unit: 'Metre', qtyPerUnit: 16, unitCost: 115 },
          { materialId: 'mat_pleksi_siyah', materialName: '3mm Parlak Siyah Pleksi Levha', unit: 'Plaka', qtyPerUnit: 2, unitCost: 2650 },
        ],
      },
      {
        id: 'prj_bcolour_tester',
        code: 'PRJ-2026-104',
        brandId: 'brand_bcolour',
        brandName: 'b.colour',
        title: 'Masaüstü Renkli Pleksi Maskara & Lip Gloss Standı',
        standType: 'Masaüstü Tester',
        storeChain: 'Rossmann (120 Mağaza)',
        quantity: 120,
        stage: 'uretim',
        priority: 'normal',
        deadline: '2026-12-26',
        estimatedCost: 156000,
        quoteAmount: 264000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '5mm Akrilik Büküm Gövde',
        acrylicSpec: '5mm Şeffaf + Neon Pembe Kenar Işıtmalı Pleksi',
        ralCode: 'Pantone 213C UV Baskı',
        ledSpec: 'Alt Baza 12V LED',
        printSpec: 'Full UV Direkt Baskı + QR İnteraktif Etiket',
        designNotes: 'Kargo dayanımı için köşeler 45 derece pahlı olacak.',
        bomItems: [
          { materialId: 'mat_pleksi_5mm', materialName: '5mm Şeffaf Dökme Pleksi (205x305)', unit: 'Plaka', qtyPerUnit: 0.35, unitCost: 3450 },
        ],
      },
      {
        id: 'prj_alix_fuar',
        code: 'PRJ-2026-105',
        brandId: 'brand_alix',
        brandName: 'Alix Avien Paris',
        title: 'BeautyIstanbul Fuarı Özel Tasarım 60m² Stand',
        standType: 'Fuar Standı',
        storeChain: 'TÜYAP / ICC Fuar Alanı',
        quantity: 1,
        stage: 'uretim',
        priority: 'acil',
        deadline: '2026-12-12',
        estimatedCost: 420000,
        quoteAmount: 650000,
        sampleStatus: 'onaylandi',
        bodyMaterial: 'Modüler Çelik Konstrüksiyon + Lake Panel',
        acrylicSpec: '8mm Şeffaf Işıklı Ürün Nişleri',
        ralCode: 'RAL 9005 + Şampanya Metal',
        ledSpec: 'Mimari Track Spot + Gizli Lineer LED',
        printSpec: 'Tekstil Lightbox Germe Tavan',
        designNotes: 'Saha kurulum ekibi 48 saat önceden alanda olacak.',
        bomItems: [
          { materialId: 'mat_profil_2020', materialName: '20x20x1.5mm DKP Kutu Profil', unit: 'Metre', qtyPerUnit: 120, unitCost: 115 },
          { materialId: 'mat_mdf_18mm', materialName: '18mm 1. Sınıf Ham MDF (210x280)', unit: 'Plaka', qtyPerUnit: 24, unitCost: 1180 },
        ],
      },
      {
        id: 'prj_flormar_duvar',
        code: 'PRJ-2026-106',
        brandId: 'brand_flormar',
        brandName: 'Flormar',
        title: 'Oje & Tırnak Bakım Duvar Kaset Sistemi (40 Mağaza)',
        standType: 'Duvar Ünitesi',
        storeChain: 'Gratis Türkiye (40 Mağaza)',
        quantity: 40,
        stage: 'uretim',
        priority: 'yuksek',
        deadline: '2026-12-10',
        estimatedCost: 280000,
        quoteAmount: 440000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '18mm Lake MDF + Alüminyum Ray Sistemi',
        acrylicSpec: '5mm Şeffaf Dökme Pleksi Eğimli Oje Rafları',
        ralCode: 'RAL 9003 Parlak Lake',
        ledSpec: '24V 4000K Alın LED',
        printSpec: 'Serigrafi Renk Numarası Şeritleri',
        designNotes: 'Her rafta 18 adet oje tester yuvası sabit eğimli.',
        bomItems: [],
      },
      {
        id: 'prj_note_kiosk',
        code: 'PRJ-2026-107',
        brandId: 'brand_note',
        brandName: 'NOTE Cosmetics',
        title: 'AVM Koridor Tipi Makyaj Deneyim Kiosku',
        standType: 'Ada / Kiosk',
        storeChain: 'Marmara Forum & İstinyePark (6 Kiosk)',
        quantity: 6,
        stage: 'uretim',
        priority: 'yuksek',
        deadline: '2026-12-15',
        estimatedCost: 390000,
        quoteAmount: 615000,
        sampleStatus: 'onaylandi',
        bodyMaterial: 'Çelik Şase + 18mm Lake MDF + Corian Tezgah',
        acrylicSpec: '5mm Siyah + Şeffaf Tester Organizer',
        ralCode: 'RAL 9005 Mat + Fırçalı Pirinç',
        ledSpec: 'Makyaj Aynası Çevresi 3200K-4500K Dimmer LED',
        printSpec: '3D Işıklı Kutu Marka Tabelası',
        designNotes: 'Kilitli alt depolama çekmeceleri teleskopik raylı.',
        bomItems: [],
      },
      {
        id: 'prj_purest_eczane',
        code: 'PRJ-2026-108',
        brandId: 'brand_purest',
        brandName: 'The Purest Solutions',
        title: 'Eczane Dermo-Bakım Köşe Teşhir Ünitesi',
        standType: 'Duvar Ünitesi',
        storeChain: 'Seçkin Eczaneler (85 Nokta)',
        quantity: 85,
        stage: 'uretim',
        priority: 'normal',
        deadline: '2026-12-22',
        estimatedCost: 340000,
        quoteAmount: 552500,
        sampleStatus: 'onaylandi',
        bodyMaterial: '18mm MDF Gövde + Elektrostatik Metal Ayak',
        acrylicSpec: '5mm Buzlu Pleksi Ürün Durdurucu',
        ralCode: 'RAL 9016 Trafik Beyazı',
        ledSpec: '24V 4000K Gizli Kanal LED',
        printSpec: 'UV Direkt Cilt Tipi Rehber İkonları',
        designNotes: 'Cilt tipi renk kodları (Yeşil/Mavi/Turuncu) mıknatıslı değiştirilebilir.',
        bomItems: [],
      },
      {
        id: 'prj_alix_gondol',
        code: 'PRJ-2026-109',
        brandId: 'brand_alix',
        brandName: 'Alix Avien Paris',
        title: 'Luxury Gold Seri Çift Taraflı Orta Gondol',
        standType: 'Gondol',
        storeChain: 'Boyner & Eve Shop (18 Mağaza)',
        quantity: 18,
        stage: 'montaj',
        priority: 'acil',
        deadline: '2026-11-28',
        estimatedCost: 270000,
        quoteAmount: 432000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '20x20 Metal Karkas + Mat Siyah Lake MDF',
        acrylicSpec: '5mm Siyah Pleksi + Altın Ayna Pleksi Logo',
        ralCode: 'RAL 9005 + Gold Anodize',
        ledSpec: '24V 3000K Sıcak Gün Işığı LED',
        printSpec: 'Altın Varak Serigrafi + Lightbox Alınlık',
        designNotes: 'Ön kurulum sonrası köşe korumalı paletle sevk edilecek.',
        bomItems: [],
      },
      {
        id: 'prj_bcolour_kasa',
        code: 'PRJ-2026-110',
        brandId: 'brand_bcolour',
        brandName: 'b.colour',
        title: 'Kasa Önü Impulse Mini Dudak Bakım Standı',
        standType: 'Masaüstü Tester',
        storeChain: 'Watsons Türkiye (150 Mağaza)',
        quantity: 150,
        stage: 'uretim',
        priority: 'normal',
        deadline: '2026-12-28',
        estimatedCost: 135000,
        quoteAmount: 225000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '5mm Lazer Kesim Renkli Pleksi',
        acrylicSpec: '5mm Şeffaf + Fuşya Pleksi Basamak',
        ralCode: 'Pantone 219C',
        ledSpec: 'LEDsiz Doğal Işık Yansıtmalı',
        printSpec: '4 Renk UV Baskı',
        designNotes: 'Hızlı sevkiyat için özel oluklu kutulu tekli ambalaj.',
        bomItems: [],
      },
      {
        id: 'prj_flormar_magaza',
        code: 'PRJ-2026-111',
        brandId: 'brand_flormar',
        brandName: 'Flormar',
        title: 'Yurtdışı Flagship Mağaza Konsept Mobilyaları',
        standType: 'Mağaza Konsept',
        storeChain: 'Bükreş & Sofya Flagship (2 Mağaza)',
        quantity: 2,
        stage: 'montaj',
        priority: 'yuksek',
        deadline: '2026-11-30',
        estimatedCost: 510000,
        quoteAmount: 820000,
        sampleStatus: 'onaylandi',
        bodyMaterial: 'MDF Lake + Paslanmaz Çelik + Mermer Görünümlü Kompakt',
        acrylicSpec: '8mm Şeffaf Tester Nişleri',
        ralCode: 'RAL 9003 + RAL 3020',
        ledSpec: '24V 4000K Dimmerlı Mimari LED',
        printSpec: 'Işıklı Tekstil Germe Lightbox + Pleksi Kutu Harf',
        designNotes: 'İhracat sandıklaması ISPM-15 belgeli yapılacak.',
        bomItems: [],
      },
      {
        id: 'prj_purest_masaustu',
        code: 'PRJ-2026-112',
        brandId: 'brand_purest',
        brandName: 'The Purest Solutions',
        title: 'Güneş Kremi Sezonluk Kampanya Teşhir Standı',
        standType: 'Masaüstü Tester',
        storeChain: 'Eczane & Rossmann (200 Adet)',
        quantity: 200,
        stage: 'tamamlandi',
        priority: 'normal',
        deadline: '2026-11-18',
        estimatedCost: 160000,
        quoteAmount: 280000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '5mm Beyaz Pleksi + 18mm MDF Alt Tabla',
        acrylicSpec: '5mm Buzlu Pleksi',
        ralCode: 'RAL 9016 + Pantone 1375C Turuncu',
        ledSpec: 'Alt Baza Işıklı Logo',
        printSpec: 'UV Direkt SPF50+ İnfografik',
        designNotes: 'Tüm partiler teslim edildi.',
        bomItems: [],
      },
      {
        id: 'prj_note_tester',
        code: 'PRJ-2026-113',
        brandId: 'brand_note',
        brandName: 'NOTE Cosmetics',
        title: 'BB Krem & Kapatıcı Modüler Masaüstü Tester',
        standType: 'Masaüstü Tester',
        storeChain: 'Gratis & Eve Shop (90 Mağaza)',
        quantity: 90,
        stage: 'uretim',
        priority: 'normal',
        deadline: '2026-12-20',
        estimatedCost: 112500,
        quoteAmount: 189000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '3mm Siyah Pleksi + 5mm Şeffaf Ön Baza',
        acrylicSpec: '3mm Parlak Siyah Pleksi',
        ralCode: 'RAL 9005 Gloss',
        ledSpec: '12V Alın Aydınlatma',
        printSpec: 'Beyaz Serigrafi Renk Tonu Skalası',
        designNotes: 'Arka mıknatıslı görsel kartı kolay değiştirilebilir.',
        bomItems: [],
      },
      {
        id: 'prj_alix_duvar',
        code: 'PRJ-2026-114',
        brandId: 'brand_alix',
        brandName: 'Alix Avien Paris',
        title: 'Parfümeri Zinciri 120cm Duvar Teşhir Ünitesi',
        standType: 'Duvar Ünitesi',
        storeChain: 'Sevil & Tekin Acar Partner (24 Mağaza)',
        quantity: 24,
        stage: 'uretim',
        priority: 'yuksek',
        deadline: '2026-12-14',
        estimatedCost: 336000,
        quoteAmount: 540000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '18mm Lake MDF + Pirinç Kaplama Metal Profil',
        acrylicSpec: '5mm Siyah Pleksi Tester Tepsileri',
        ralCode: 'RAL 9005 İpek Mat',
        ledSpec: '24V 3500K Difüzörlü Raf LED',
        printSpec: 'Altın Lazer Kesim Marka Logosu',
        designNotes: 'Alt çekmecelerde bas-aç mekanizma kullanılacak.',
        bomItems: [],
      },
      {
        id: 'prj_bcolour_gondol',
        code: 'PRJ-2026-115',
        brandId: 'brand_bcolour',
        brandName: 'b.colour',
        title: 'Genç Kozmetik Neon LED Orta Gondol',
        standType: 'Gondol',
        storeChain: 'Watsons Trend Mağazaları (15 Adet)',
        quantity: 15,
        stage: 'uretim',
        priority: 'yuksek',
        deadline: '2026-12-19',
        estimatedCost: 225000,
        quoteAmount: 360000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '18mm Lake MDF + 25x25 Metal Baza',
        acrylicSpec: '5mm Neon Kenarlı Pleksi Raflar',
        ralCode: 'RAL 9003 + Neon Pembe Flex LED',
        ledSpec: 'Silikon Neon LED + 24V Trafo',
        printSpec: 'Full UV Kampanya Yan Panelleri',
        designNotes: 'Neon LED kanalları CNC freze ile 6mm derinlikte açılacak.',
        bomItems: [],
      },
      {
        id: 'prj_flormar_fuar',
        code: 'PRJ-2026-116',
        brandId: 'brand_flormar',
        brandName: 'Flormar',
        title: 'Cosmoprof Bologna Modüler İhracat Fuar Standı',
        standType: 'Fuar Standı',
        storeChain: 'Bologna Fuar Merkezi (1 Set)',
        quantity: 1,
        stage: 'numune',
        priority: 'yuksek',
        deadline: '2027-01-20',
        estimatedCost: 620000,
        quoteAmount: 980000,
        sampleStatus: 'onay_bekliyor',
        bodyMaterial: 'Alüminyum Modüler Çerçeve + Lake Ahşap Paneller',
        acrylicSpec: '8mm Şeffaf Ürün Sergileme Nişleri',
        ralCode: 'RAL 9003 + Kurumsal Pembe',
        ledSpec: 'DMX Kontrollü Mimari Aydınlatma',
        printSpec: 'Germe Kumaş Lightbox Duvarlar',
        designNotes: 'Modüller maksimum 240cm sandık ölçüsüne uygun bölünecek.',
        bomItems: [],
      },
      {
        id: 'prj_purest_gondol',
        code: 'PRJ-2026-117',
        brandId: 'brand_purest',
        brandName: 'The Purest Solutions',
        title: 'Gratis 2026 Dermokozmetik Özel Gondol',
        standType: 'Gondol',
        storeChain: 'Gratis Türkiye (35 Mağaza)',
        quantity: 35,
        stage: 'uretim',
        priority: 'acil',
        deadline: '2026-12-06',
        estimatedCost: 402500,
        quoteAmount: 647500,
        sampleStatus: 'onaylandi',
        bodyMaterial: '18mm Lake MDF + Kavisli Ön Alınlık',
        acrylicSpec: '5mm Buzlu Pleksi Serum Yuvaları',
        ralCode: 'RAL 9010 İpek Mat',
        ledSpec: '24V 4000K CRI>90 Raf LED',
        printSpec: 'UV Direkt Cilt Bakım Rutini Şeması',
        designNotes: 'Üst alınlıkta tablet tutucu paslanmaz aparat bulunacak.',
        bomItems: [],
      },
      {
        id: 'prj_note_fuar',
        code: 'PRJ-2026-118',
        brandId: 'brand_note',
        brandName: 'NOTE Cosmetics',
        title: 'Dubai Beautyworld 45m² Özel Kiosk & Lounge',
        standType: 'Fuar Standı',
        storeChain: 'Dubai World Trade Centre',
        quantity: 1,
        stage: 'tasarim',
        priority: 'normal',
        deadline: '2027-01-28',
        estimatedCost: 540000,
        quoteAmount: 850000,
        sampleStatus: 'hazirlaniyor',
        bodyMaterial: 'Metal Karkas + Lake MDF + Özel Kaplama',
        acrylicSpec: '5mm Siyah + Ayna Pleksi',
        ralCode: 'RAL 9005 + Şampanya Altın',
        ledSpec: 'RGBW & 4000K Mimari Aydınlatma',
        printSpec: '3D Kabartma Işıklı Logo + UV Panel',
        designNotes: 'Teknik çizim ve statik hesaplar bekleniyor.',
        bomItems: [],
      },
      {
        id: 'prj_alix_tester',
        code: 'PRJ-2026-119',
        brandId: 'brand_alix',
        brandName: 'Alix Avien Paris',
        title: 'Mat Ruj & Eyeliner Tezgah Üstü Akrilik Ünite',
        standType: 'Masaüstü Tester',
        storeChain: 'Parfümeri Zincirleri (60 Adet)',
        quantity: 60,
        stage: 'tamamlandi',
        priority: 'normal',
        deadline: '2026-11-15',
        estimatedCost: 78000,
        quoteAmount: 132000,
        sampleStatus: 'onaylandi',
        bodyMaterial: '3mm Siyah Pleksi + 5mm Şeffaf Baza',
        acrylicSpec: '3mm Parlak Siyah Pleksi',
        ralCode: 'RAL 9005',
        ledSpec: 'LEDsiz',
        printSpec: 'Altın Serigrafi Logo',
        designNotes: 'Teslimat tamamlandı.',
        bomItems: [],
      },
      {
        id: 'prj_bcolour_duvar',
        code: 'PRJ-2026-120',
        brandId: 'brand_bcolour',
        brandName: 'b.colour',
        title: 'Mega Store 200cm Işıklı Duvar Modülü',
        standType: 'Duvar Ünitesi',
        storeChain: 'Rossmann Mega (10 Mağaza)',
        quantity: 10,
        stage: 'teklif',
        priority: 'normal',
        deadline: '2027-01-10',
        estimatedCost: 210000,
        quoteAmount: 345000,
        sampleStatus: 'bekliyor',
        bodyMaterial: 'Metal Dikme + 18mm Lake MDF + Pleksi Raflar',
        acrylicSpec: '5mm Şeffaf + Renkli Kenar',
        ralCode: 'RAL 9003 + Pantone 213C',
        ledSpec: '24V 4000K + Neon Detay',
        printSpec: 'UV Direkt + Değişebilir Magnet',
        designNotes: 'Müşteri onaylı teklif formu hazırlanıyor.',
        bomItems: [],
      },
    ];

    // 5. 25 Production Work Orders distributed cleanly across all 8 stations + completed
    const woBlueprint: {
      id: string;
      code: string;
      projectId: string;
      suffix: string;
      quantity: number;
      currentStation: StationCode | 'tamamlandi';
      stationStatus: 'bekliyor' | 'islemde' | 'tamamlandi' | 'sorun_var';
      priority: PriorityLevel;
      deadline: string;
      assignedTeam: string;
      wastageNotes: string;
    }[] = [
      // Ahşap CNC (3)
      { id: 'wo_05', code: 'WO-2026-005', projectId: 'prj_purest_gondol', suffix: '(Parti 1 - Gövde)', quantity: 20, currentStation: 'ahsap_cnc', stationStatus: 'islemde', priority: 'acil', deadline: '2026-12-06', assignedTeam: 'Ahşap CNC · Ahmet Yılmaz', wastageNotes: '' },
      { id: 'wo_06', code: 'WO-2026-006', projectId: 'prj_purest_gondol', suffix: '(Parti 2 - Kavisli Alın)', quantity: 15, currentStation: 'ahsap_cnc', stationStatus: 'bekliyor', priority: 'acil', deadline: '2026-12-06', assignedTeam: 'Ahşap CNC · İbrahim Karahan', wastageNotes: '' },
      { id: 'wo_07', code: 'WO-2026-007', projectId: 'prj_flormar_duvar', suffix: '(Parti 2 - MDF Kaset)', quantity: 20, currentStation: 'ahsap_cnc', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-12-10', assignedTeam: 'Ahşap CNC · Yusuf Taş', wastageNotes: '' },

      // Metal CNC (3)
      { id: 'wo_flormar_02', code: 'WO-2026-002', projectId: 'prj_flormar_gondol', suffix: '(Parti 2 - Metal Baza)', quantity: 20, currentStation: 'metal_cnc', stationStatus: 'islemde', priority: 'acil', deadline: '2026-12-02', assignedTeam: 'Metal CNC · Mustafa Kaya', wastageNotes: '' },
      { id: 'wo_10', code: 'WO-2026-010', projectId: 'prj_alix_fuar', suffix: '(Çelik Konstrüksiyon)', quantity: 1, currentStation: 'metal_cnc', stationStatus: 'islemde', priority: 'acil', deadline: '2026-12-12', assignedTeam: 'Metal CNC · Hakan Demirci', wastageNotes: '' },
      { id: 'wo_13', code: 'WO-2026-013', projectId: 'prj_note_duvar', suffix: '(Parti 2 - Karkas)', quantity: 6, currentStation: 'metal_cnc', stationStatus: 'sorun_var', priority: 'yuksek', deadline: '2026-12-18', assignedTeam: 'Metal CNC · Mustafa Kaya', wastageNotes: '2 adet 20x20 DKP profil kaynak gönyesi düzeltiliyor.' },

      // Pleksi (3)
      { id: 'wo_14', code: 'WO-2026-014', projectId: 'prj_bcolour_tester', suffix: '(Parti 1 - 60 Adet)', quantity: 60, currentStation: 'pleksi', stationStatus: 'islemde', priority: 'normal', deadline: '2026-12-26', assignedTeam: 'Pleksi · Kemal Özdemir', wastageNotes: '' },
      { id: 'wo_16', code: 'WO-2026-016', projectId: 'prj_bcolour_kasa', suffix: '(Parti 1 - 75 Adet)', quantity: 75, currentStation: 'pleksi', stationStatus: 'islemde', priority: 'normal', deadline: '2026-12-28', assignedTeam: 'Pleksi · Burak Güneş', wastageNotes: '' },
      { id: 'wo_18', code: 'WO-2026-018', projectId: 'prj_flormar_duvar', suffix: '(Parti 1 - Eğimli Oje Rafı)', quantity: 20, currentStation: 'pleksi', stationStatus: 'bekliyor', priority: 'yuksek', deadline: '2026-12-10', assignedTeam: 'Pleksi · Kemal Özdemir', wastageNotes: '' },

      // Boyahane (3)
      { id: 'wo_flormar_01', code: 'WO-2026-001', projectId: 'prj_flormar_gondol', suffix: '(Parti 1 - 25 Adet)', quantity: 25, currentStation: 'boyahane', stationStatus: 'islemde', priority: 'acil', deadline: '2026-12-02', assignedTeam: 'Boyahane · Hasan Şahin', wastageNotes: 'İlk parti 2 adet MDF yan panel köşe ezilmesi nedeniyle yenilendi.' },
      { id: 'wo_19', code: 'WO-2026-019', projectId: 'prj_alix_duvar', suffix: '(Parti 1 - İpek Mat Lake)', quantity: 12, currentStation: 'boyahane', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-12-14', assignedTeam: 'Boyahane · Cemil Erdoğan', wastageNotes: '' },
      { id: 'wo_21', code: 'WO-2026-021', projectId: 'prj_note_duvar', suffix: '(Parti 1 - Elektrostatik Siyah)', quantity: 6, currentStation: 'boyahane', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-12-18', assignedTeam: 'Boyahane · Volkan Tekin', wastageNotes: '' },

      // Baskı & Grafik (3)
      { id: 'wo_23', code: 'WO-2026-023', projectId: 'prj_bcolour_kasa', suffix: '(Parti 2 - UV Baskı)', quantity: 75, currentStation: 'baski', stationStatus: 'islemde', priority: 'normal', deadline: '2026-12-28', assignedTeam: 'Baskı · Derya Korkmaz', wastageNotes: '' },
      { id: 'wo_25', code: 'WO-2026-025', projectId: 'prj_flormar_gondol', suffix: '(Magnet Kampanya Seti)', quantity: 45, currentStation: 'baski', stationStatus: 'bekliyor', priority: 'acil', deadline: '2026-12-02', assignedTeam: 'Baskı · Seda Yüksel', wastageNotes: '' },
      { id: 'wo_26', code: 'WO-2026-026', projectId: 'prj_purest_gondol', suffix: '(UV Rutin İnfografik)', quantity: 35, currentStation: 'baski', stationStatus: 'bekliyor', priority: 'yuksek', deadline: '2026-12-06', assignedTeam: 'Baskı · Derya Korkmaz', wastageNotes: '' },

      // Elektrik & LED (3)
      { id: 'wo_purest_01', code: 'WO-2026-003', projectId: 'prj_purest_ada', suffix: '(Parti 1 - 12 Adet)', quantity: 12, currentStation: 'elektrik', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-12-08', assignedTeam: 'Elektrik · Serkan Çelik', wastageNotes: '' },
      { id: 'wo_28', code: 'WO-2026-028', projectId: 'prj_note_kiosk', suffix: '(Ayna Dimmer LED)', quantity: 6, currentStation: 'elektrik', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-12-15', assignedTeam: 'Elektrik · Onur Çetin', wastageNotes: '' },
      { id: 'wo_29', code: 'WO-2026-029', projectId: 'prj_bcolour_gondol', suffix: '(Neon Flex Kanal Montaj)', quantity: 15, currentStation: 'elektrik', stationStatus: 'sorun_var', priority: 'yuksek', deadline: '2026-12-19', assignedTeam: 'Elektrik · Serkan Çelik', wastageNotes: '24V 100W trafo ek parti depo transferi bekleniyor.' },

      // Ön Kurulum & KK (3)
      { id: 'wo_note_prototip', code: 'WO-2026-004', projectId: 'prj_note_duvar', suffix: '(Numune Ön Kurulum)', quantity: 1, currentStation: 'kalite', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-11-24', assignedTeam: 'KK · Zeynep Yıldırım', wastageNotes: '' },
      { id: 'wo_30', code: 'WO-2026-030', projectId: 'prj_flormar_duvar', suffix: '(Parti 1 - 20 Adet KK)', quantity: 20, currentStation: 'kalite', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-12-10', assignedTeam: 'KK · Elif Aslan', wastageNotes: '' },
      { id: 'wo_31', code: 'WO-2026-031', projectId: 'prj_alix_gondol', suffix: '(Parti 2 - 9 Adet KK)', quantity: 9, currentStation: 'kalite', stationStatus: 'bekliyor', priority: 'acil', deadline: '2026-11-28', assignedTeam: 'KK · Gökhan Özkan', wastageNotes: '' },

      // Paketleme & Sevkiyat (2)
      { id: 'wo_33', code: 'WO-2026-033', projectId: 'prj_alix_gondol', suffix: '(Parti 1 - 9 Adet)', quantity: 9, currentStation: 'sevkiyat', stationStatus: 'islemde', priority: 'acil', deadline: '2026-11-28', assignedTeam: 'Sevkiyat · Kadir Bulut', wastageNotes: '' },
      { id: 'wo_34', code: 'WO-2026-034', projectId: 'prj_flormar_magaza', suffix: '(Bükreş İhracat Sandığı)', quantity: 1, currentStation: 'sevkiyat', stationStatus: 'islemde', priority: 'yuksek', deadline: '2026-11-30', assignedTeam: 'Sevkiyat · Sinan Yalçın', wastageNotes: '' },

      // Tamamlanan İşler (2) => 3+3+3+3+3+3+3+2+2 = 25 İş Emri!
      { id: 'wo_37', code: 'WO-2026-037', projectId: 'prj_purest_masaustu', suffix: '(Parti 1 - 100 Adet)', quantity: 100, currentStation: 'tamamlandi', stationStatus: 'tamamlandi', priority: 'normal', deadline: '2026-11-18', assignedTeam: 'Sevkiyat · Kadir Bulut', wastageNotes: '' },
      { id: 'wo_39', code: 'WO-2026-039', projectId: 'prj_alix_tester', suffix: '(Parti 1 - 30 Adet)', quantity: 30, currentStation: 'tamamlandi', stationStatus: 'tamamlandi', priority: 'normal', deadline: '2026-11-15', assignedTeam: 'Sevkiyat · Uğur Kurt', wastageNotes: '' },
    ];

    const projectMap = new Map(projects.map((p) => [p.id, p]));

    // Fetch existing workspace records so we only create missing docs (preserving createdAt/createdBy/clientUids)
    const [
      existingBrands,
      existingMaterials,
      existingEmployees,
      existingProjects,
      existingTickets,
      existingWorkOrders,
      existingMovements,
      existingInvoices,
      existingQcReports,
      existingVehicles,
      existingDispatchLots,
    ] = await Promise.all([
      fetchExistingDocs('brands'),
      fetchExistingDocs('materials'),
      fetchExistingDocs('employees'),
      fetchExistingDocs('projects'),
      fetchExistingDocs('serviceTickets'),
      fetchExistingDocs('workOrders'),
      fetchExistingDocs('stockMovements'),
      fetchExistingDocs('invoices'),
      fetchExistingDocs('qcReports'),
      fetchExistingDocs('vehicles'),
      fetchExistingDocs('dispatchLots'),
    ]);

    let addedEmployees = 0;
    let addedProjects = 0;
    let addedWorkOrders = 0;

    // Phase 1: Brands, Materials, Employees (chunked <= 8 ops/batch)
    activeStage = 'seedFactoryData/phase1_temel';
    const phase1Ops: BatchOp[] = [];
    for (const b of brands) {
      if (existingBrands.has(b.id)) continue;
      phase1Ops.push((batch) =>
        batch.set(doc(db, 'brands', b.id), {
          name: b.name,
          category: b.category,
          segment: b.segment,
          storeCount: b.storeCount,
          city: b.city,
          satisfactionScore: b.satisfactionScore,
          notes: b.notes,
          clientUids: [],
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    for (const m of materials) {
      if (existingMaterials.has(m.id)) continue;
      phase1Ops.push((batch) =>
        batch.set(doc(db, 'materials', m.id), {
          sku: m.sku,
          name: m.name,
          category: m.category,
          unit: m.unit,
          stockQty: m.stockQty,
          reservedQty: m.reservedQty,
          criticalLevel: m.criticalLevel,
          unitCost: m.unitCost,
          supplier: m.supplier,
          ralOrSpec: m.ralOrSpec,
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    for (const emp of employees) {
      const existingEmp = existingEmployees.get(emp.id);
      if (!existingEmp) {
        phase1Ops.push((batch) =>
          batch.set(doc(db, 'employees', emp.id), {
            fullName: emp.fullName,
            roleTitle: emp.roleTitle,
            department: emp.department,
            stationCode: emp.stationCode,
            shift: emp.shift,
            status: emp.status,
            isgCertName: emp.isgCertName,
            isgExpiryDate: emp.isgExpiryDate,
            healthCheckDate: emp.healthCheckDate,
            isgStatus: emp.isgStatus,
            workspaceId: WORKSPACE_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
        addedEmployees += 1;
      } else if (existingEmp.stationCode === 'cnc_metal') {
        // Safely migrate legacy single CNC station to split Ahşap CNC without modifying createdAt/createdBy
        phase1Ops.push((batch) =>
          batch.update(doc(db, 'employees', emp.id), {
            roleTitle: emp.roleTitle,
            department: emp.department,
            stationCode: emp.stationCode,
            updatedAt: serverTimestamp(),
          }),
        );
      }
    }
    for (const veh of DEFAULT_FLEET_VEHICLES) {
      if (existingVehicles.has(veh.id)) continue;
      phase1Ops.push((batch) =>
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
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    await commitOpsInChunks(phase1Ops, 8);

    // Phase 2: Brand Contacts, Projects, Service Tickets, Payroll Records
    const contacts = [
      { brandId: 'brand_flormar', id: 'cnt_flormar_1', fullName: 'Selin Demir', title: 'Perakende Mimari Müdürü', email: 's.demir@flormar-partner.example', phone: '+90 212 555 10 20' },
      { brandId: 'brand_note', id: 'cnt_note_1', fullName: 'Murat Kaya', title: 'Trade Marketing Uzmanı', email: 'm.kaya@notecosmetics.example', phone: '+90 212 555 22 30' },
      { brandId: 'brand_purest', id: 'cnt_purest_1', fullName: 'Ece Arslan', title: 'Görsel Mağazacılık Lideri', email: 'e.arslan@purest.example', phone: '+90 216 555 44 10' },
      { brandId: 'brand_alix', id: 'cnt_alix_1', fullName: 'Cemre Aksoy', title: 'Marka Operasyon Müdürü', email: 'c.aksoy@alixavien.example', phone: '+90 212 555 33 18' },
      { brandId: 'brand_bcolour', id: 'cnt_bcolour_1', fullName: 'Deniz Tunç', title: 'Retail Proje Koordinatörü', email: 'd.tunc@bcolour.example', phone: '+90 212 555 77 45' },
    ];

    const tickets = [
      { id: 'tkt_1', brandId: 'brand_flormar', brandName: 'Flormar', storeLocation: 'İstinyePark AVM Watsons', issueType: 'led_ariza', description: 'Sol üst raf 24V şerit LED bağlantı soketi temassızlık yapıyor.', priority: 'acil', status: 'ekip_atandi', assignedTech: 'Serkan Çelik (Saha)' },
      { id: 'tkt_2', brandId: 'brand_purest', brandName: 'The Purest Solutions', storeLocation: 'Bağdat Cad. Gratis', issueType: 'pleksi_kirik', description: 'Müşteri kaynaklı 2 numaralı serum tester yuvası pleksi çatlağı.', priority: 'normal', status: 'acik', assignedTech: 'Atama Bekliyor' },
      { id: 'tkt_3', brandId: 'brand_note', brandName: 'NOTE Cosmetics', storeLocation: 'Zorlu Center Sephora', issueType: 'gorsel_degisim', description: 'Kış sezonu fondöten kampanya backlit görseli değişimi talep edildi.', priority: 'normal', status: 'ekip_atandi', assignedTech: 'Uğur Kurt (Saha)' },
      { id: 'tkt_4', brandId: 'brand_alix', brandName: 'Alix Avien Paris', storeLocation: 'Kanyon AVM Eve Shop', issueType: 'mekanik_revizyon', description: 'Alt depolama çekmecesi bas-aç pistonu değişecek.', priority: 'normal', status: 'cozuldu', assignedTech: 'Tamamlandı' },
    ];

    activeStage = 'seedFactoryData/phase2_projeler';
    const [contactSnaps, payrollSnaps] = await Promise.all([
      Promise.all(contacts.map((c) => getDoc(doc(db, 'brands', c.brandId, 'contacts', c.id)))),
      Promise.all(employees.map((emp) => getDoc(doc(db, 'payrollRecords', `pay_${emp.id}`)))),
    ]);

    const phase2Ops: BatchOp[] = [];
    contacts.forEach((c, idx) => {
      if (contactSnaps[idx]?.exists()) return;
      phase2Ops.push((batch) =>
        batch.set(doc(db, 'brands', c.brandId, 'contacts', c.id), {
          brandId: c.brandId,
          fullName: c.fullName,
          title: c.title,
          email: c.email,
          phone: c.phone,
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    });
    for (const p of projects) {
      if (existingProjects.has(p.id)) continue;
      phase2Ops.push((batch) =>
        batch.set(doc(db, 'projects', p.id), {
          code: p.code,
          brandId: p.brandId,
          brandName: p.brandName,
          title: p.title,
          standType: p.standType,
          storeChain: p.storeChain,
          quantity: p.quantity,
          stage: p.stage,
          priority: p.priority,
          deadline: p.deadline,
          estimatedCost: p.estimatedCost,
          quoteAmount: p.quoteAmount,
          sampleStatus: p.sampleStatus,
          bodyMaterial: p.bodyMaterial,
          acrylicSpec: p.acrylicSpec,
          ralCode: p.ralCode,
          ledSpec: p.ledSpec,
          printSpec: p.printSpec,
          designNotes: p.designNotes,
          bomItems: p.bomItems,
          clientUids: [],
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
      addedProjects += 1;
    }
    for (const t of tickets) {
      if (existingTickets.has(t.id)) continue;
      phase2Ops.push((batch) =>
        batch.set(doc(db, 'serviceTickets', t.id), {
          brandId: t.brandId,
          brandName: t.brandName,
          storeLocation: t.storeLocation,
          issueType: t.issueType,
          description: t.description,
          priority: t.priority,
          status: t.status,
          assignedTech: t.assignedTech,
          clientUids: [],
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    employees.forEach((emp, idx) => {
      if (payrollSnaps[idx]?.exists()) return;
      const overtimePay = emp.overtimeHours * 360;
      const deductions = emp.id === 'emp_3' ? 500 : 0;
      const netPay = emp.baseSalary + overtimePay + emp.bonus - deductions;
      phase2Ops.push((batch) =>
        batch.set(doc(db, 'payrollRecords', `pay_${emp.id}`), {
          employeeId: emp.id,
          employeeName: emp.fullName,
          department: emp.department,
          periodMonth: '2026-11',
          baseSalary: emp.baseSalary,
          overtimeHours: emp.overtimeHours,
          overtimePay,
          bonus: emp.bonus,
          deductions,
          netPay,
          paymentStatus: emp.stationCode === 'sevkiyat' || emp.stationCode === 'elektrik' ? 'odendi' : 'hesaplandi',
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    });
    // Chunk to <= 8 ops/batch so cross-document exists() calls stay well under Firestore's 20-call batch limit
    await commitOpsInChunks(phase2Ops, 8);

    // Phase 3: 40 Work Orders, Stock Movements, 12 Invoices
    const movements = [
      { id: 'mov_1', materialId: 'mat_mdf_18mm', materialName: '18mm 1. Sınıf Ham MDF (210x280)', movementType: 'giris', quantity: 60, unitCost: 1180, workOrderCode: '', note: 'Yıldız Entegre haftalık irsaliye girişi', performedByName: 'Tolga Vural' },
      { id: 'mov_2', materialId: 'mat_pleksi_5mm', materialName: '5mm Şeffaf Dökme Pleksi (205x305)', movementType: 'rezerve', quantity: 18, unitCost: 3450, workOrderCode: 'WO-2026-001', note: 'Flormar Gondol projesi pleksi rezervasyonu', performedByName: 'Nazlı Demirtaş' },
      { id: 'mov_3', materialId: 'mat_mdf_18mm', materialName: '18mm 1. Sınıf Ham MDF (210x280)', movementType: 'fire', quantity: 2, unitCost: 1180, workOrderCode: 'WO-2026-001', note: 'Köşe darbesi kaynaklı plaka firesi', performedByName: 'Hasan Şahin' },
      { id: 'mov_4', materialId: 'mat_profil_2020', materialName: '20x20x1.5mm DKP Kutu Profil', movementType: 'cikis', quantity: 64, unitCost: 115, workOrderCode: 'WO-2026-010', note: 'Alix Avien fuar standı çelik konstrüksiyon çıkışı', performedByName: 'Mustafa Kaya' },
    ];

    const invoices = [
      { id: 'inv_101_a', invoiceNo: 'FAT-2026-081', projectId: 'prj_flormar_gondol', projectTitle: 'Watsons 2026 Yeni Nesil Işıklı Ruj & Fondöten Gondolu', brandName: 'Flormar', installmentType: 'pesinat', amount: 382500, paidAmount: 382500, dueDate: '2026-11-10', status: 'odendi', notes: '%50 üretim başlangıç peşinatı tahsil edildi.' },
      { id: 'inv_101_b', invoiceNo: 'FAT-2026-082', projectId: 'prj_flormar_gondol', projectTitle: 'Watsons 2026 Yeni Nesil Işıklı Ruj & Fondöten Gondolu', brandName: 'Flormar', installmentType: 'bakiye', amount: 382500, paidAmount: 0, dueDate: '2026-12-05', status: 'beklemede', notes: 'Sevkiyat ve mağaza teslimatı sonrası bakiye.' },
      { id: 'inv_102_a', invoiceNo: 'FAT-2026-085', projectId: 'prj_purest_ada', projectTitle: 'Kavisli Cilt Bakım Serum Ada Standı', brandName: 'The Purest Solutions', installmentType: 'pesinat', amount: 240000, paidAmount: 240000, dueDate: '2026-11-12', status: 'odendi', notes: 'Havale ile ödendi.' },
      { id: 'inv_102_b', invoiceNo: 'FAT-2026-086', projectId: 'prj_purest_ada', projectTitle: 'Kavisli Cilt Bakım Serum Ada Standı', brandName: 'The Purest Solutions', installmentType: 'bakiye', amount: 240000, paidAmount: 0, dueDate: '2026-12-10', status: 'beklemede', notes: 'Kurulum sonrası bakiye.' },
      { id: 'inv_103_a', invoiceNo: 'FAT-2026-089', projectId: 'prj_note_duvar', projectTitle: 'Sephora Konsept Aydınlatmalı Duvar Teşhir Ünitesi', brandName: 'NOTE Cosmetics', installmentType: 'ara_odeme', amount: 150000, paidAmount: 75000, dueDate: '2026-11-18', status: 'gecikmis', notes: 'Kısmi ödeme alındı, kalan tutar takip ediliyor.' },
      { id: 'inv_104_a', invoiceNo: 'FAT-2026-090', projectId: 'prj_bcolour_tester', projectTitle: 'Masaüstü Renkli Pleksi Maskara & Lip Gloss Standı', brandName: 'b.colour', installmentType: 'pesinat', amount: 132000, paidAmount: 132000, dueDate: '2026-11-15', status: 'odendi', notes: '%50 peşinat.' },
      { id: 'inv_105_a', invoiceNo: 'FAT-2026-091', projectId: 'prj_alix_fuar', projectTitle: 'BeautyIstanbul Fuarı Özel Tasarım 60m² Stand', brandName: 'Alix Avien Paris', installmentType: 'pesinat', amount: 325000, paidAmount: 325000, dueDate: '2026-11-19', status: 'odendi', notes: 'Fuar sözleşme ön ödemesi.' },
      { id: 'inv_106_a', invoiceNo: 'FAT-2026-092', projectId: 'prj_flormar_duvar', projectTitle: 'Oje & Tırnak Bakım Duvar Kaset Sistemi (40 Mağaza)', brandName: 'Flormar', installmentType: 'pesinat', amount: 220000, paidAmount: 220000, dueDate: '2026-11-14', status: 'odendi', notes: 'EFT tahsil edildi.' },
      { id: 'inv_109_a', invoiceNo: 'FAT-2026-093', projectId: 'prj_alix_gondol', projectTitle: 'Luxury Gold Seri Çift Taraflı Orta Gondol', brandName: 'Alix Avien Paris', installmentType: 'bakiye', amount: 216000, paidAmount: 0, dueDate: '2026-11-29', status: 'beklemede', notes: 'Ön kurulum onayı sonrası faturalandırıldı.' },
      { id: 'inv_111_a', invoiceNo: 'FAT-2026-094', projectId: 'prj_flormar_magaza', projectTitle: 'Yurtdışı Flagship Mağaza Konsept Mobilyaları', brandName: 'Flormar', installmentType: 'ara_odeme', amount: 410000, paidAmount: 410000, dueDate: '2026-11-20', status: 'odendi', notes: 'İhracat yükleme öncesi hak ediş.' },
      { id: 'inv_112_a', invoiceNo: 'FAT-2026-095', projectId: 'prj_purest_masaustu', projectTitle: 'Güneş Kremi Sezonluk Kampanya Teşhir Standı', brandName: 'The Purest Solutions', installmentType: 'bakiye', amount: 280000, paidAmount: 280000, dueDate: '2026-11-18', status: 'odendi', notes: 'Tamamı tahsil edildi.' },
      { id: 'inv_117_a', invoiceNo: 'FAT-2026-096', projectId: 'prj_purest_gondol', projectTitle: 'Gratis 2026 Dermokozmetik Özel Gondol', brandName: 'The Purest Solutions', installmentType: 'pesinat', amount: 323750, paidAmount: 150000, dueDate: '2026-11-17', status: 'kismi', notes: 'Kalan peşinat bakiyesi bekleniyor.' },
    ];

    activeStage = 'seedFactoryData/phase3_is_emirleri';
    const phase3Ops: BatchOp[] = [];
    for (const w of woBlueprint) {
      const prj = projectMap.get(w.projectId);
      if (!prj) continue;
      const existingWo = existingWorkOrders.get(w.id);
      if (!existingWo) {
        phase3Ops.push((batch) =>
          batch.set(doc(db, 'workOrders', w.id), {
            code: w.code,
            projectId: prj.id,
            projectTitle: `${prj.title} ${w.suffix}`.slice(0, 160),
            brandId: prj.brandId,
            brandName: prj.brandName,
            standType: prj.standType,
            quantity: w.quantity,
            currentStation: w.currentStation,
            stationStatus: w.stationStatus,
            completedStations: completedBefore(w.currentStation),
            priority: w.priority,
            deadline: w.deadline,
            assignedTeam: w.assignedTeam,
            specsSummary: `${prj.bodyMaterial} · ${prj.ralCode} · ${prj.ledSpec}`.slice(0, 500),
            wastageNotes: w.wastageNotes,
            clientUids: [],
            workspaceId: WORKSPACE_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
        addedWorkOrders += 1;
      } else if (existingWo.currentStation === 'cnc_metal') {
        phase3Ops.push((batch) =>
          batch.update(doc(db, 'workOrders', w.id), {
            currentStation: w.currentStation,
            updatedAt: serverTimestamp(),
          }),
        );
      }
    }
    for (const mv of movements) {
      if (existingMovements.has(mv.id)) continue;
      phase3Ops.push((batch) =>
        batch.set(doc(db, 'stockMovements', mv.id), {
          materialId: mv.materialId,
          materialName: mv.materialName,
          movementType: mv.movementType,
          quantity: mv.quantity,
          unitCost: mv.unitCost,
          workOrderCode: mv.workOrderCode,
          note: mv.note,
          performedByName: mv.performedByName,
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
        }),
      );
    }
    for (const inv of invoices) {
      if (existingInvoices.has(inv.id)) continue;
      phase3Ops.push((batch) =>
        batch.set(doc(db, 'invoices', inv.id), {
          invoiceNo: inv.invoiceNo,
          projectId: inv.projectId,
          projectTitle: inv.projectTitle,
          brandName: inv.brandName,
          installmentType: inv.installmentType,
          amount: inv.amount,
          paidAmount: inv.paidAmount,
          dueDate: inv.dueDate,
          status: inv.status,
          notes: inv.notes,
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    await commitOpsInChunks(phase3Ops, 8);

    // Phase 4: Quality Control Reports (reference workOrders)
    const qcReports = [
      {
        id: 'qc_note_1',
        workOrderId: 'wo_note_prototip',
        workOrderCode: 'WO-2026-004',
        projectTitle: 'Sephora Duvar Teşhir Ünitesi — Numune',
        brandName: 'NOTE Cosmetics',
        inspectorName: 'Zeynep Yıldırım',
        result: 'revizyon',
        ledTest: true,
        acrylicJoints: true,
        surfaceFinish: true,
        testerFit: false,
        uvPrint: true,
        packaging: false,
        defectNotes: 'Üst raf tester ruj yuvası 0.8mm dar geldi, pleksi istasyonunda ray genişletilecek.',
      },
      {
        id: 'qc_purest_1',
        workOrderId: 'wo_purest_01',
        workOrderCode: 'WO-2026-003',
        projectTitle: 'Kavisli Cilt Bakım Serum Ada Standı',
        brandName: 'The Purest Solutions',
        inspectorName: 'Zeynep Yıldırım',
        result: 'gecti',
        ledTest: true,
        acrylicJoints: true,
        surfaceFinish: true,
        testerFit: true,
        uvPrint: true,
        packaging: true,
        defectNotes: '2 saatlik LED ısınma testi ve RAL 9010 lake parlaklık ölçümü onaylandı.',
      },
      {
        id: 'qc_alix_1',
        workOrderId: 'wo_33',
        workOrderCode: 'WO-2026-033',
        projectTitle: 'Luxury Gold Seri Çift Taraflı Orta Gondol (Parti 1)',
        brandName: 'Alix Avien Paris',
        inspectorName: 'Elif Aslan',
        result: 'gecti',
        ledTest: true,
        acrylicJoints: true,
        surfaceFinish: true,
        testerFit: true,
        uvPrint: true,
        packaging: true,
        defectNotes: 'Altın anodize detaylar ve 3000K LED kelvin ölçümü eksiksiz.',
      },
      {
        id: 'qc_flormar_1',
        workOrderId: 'wo_34',
        workOrderCode: 'WO-2026-034',
        projectTitle: 'Yurtdışı Flagship Mağaza Konsept Mobilyaları (Bükreş)',
        brandName: 'Flormar',
        inspectorName: 'Gökhan Özkan',
        result: 'gecti',
        ledTest: true,
        acrylicJoints: true,
        surfaceFinish: true,
        testerFit: true,
        uvPrint: true,
        packaging: true,
        defectNotes: 'İhracat sandık köşe korumaları ve ISPM-15 damgası onaylandı.',
      },
    ];

    activeStage = 'seedFactoryData/phase4_kalite';
    const phase4Ops: BatchOp[] = [];
    for (const q of qcReports) {
      if (existingQcReports.has(q.id)) continue;
      phase4Ops.push((batch) =>
        batch.set(doc(db, 'qcReports', q.id), {
          workOrderId: q.workOrderId,
          workOrderCode: q.workOrderCode,
          projectTitle: q.projectTitle,
          brandName: q.brandName,
          inspectorName: q.inspectorName,
          result: q.result,
          ledTest: q.ledTest,
          acrylicJoints: q.acrylicJoints,
          surfaceFinish: q.surfaceFinish,
          testerFit: q.testerFit,
          uvPrint: q.uvPrint,
          packaging: q.packaging,
          defectNotes: q.defectNotes,
          workspaceId: WORKSPACE_ID,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      );
    }
    // Phase 4 (b): Sample Dispatch Lots (Stage 1 split & cross-order route consolidation examples)
    if (existingDispatchLots.size === 0) {
      const sampleLots = [
        {
          id: 'lot_seed_1',
          code: 'PRT-033-1',
          workOrderId: 'wo_33',
          workOrderCode: 'WO-2026-033',
          projectId: 'prj_alix_gondol',
          projectTitle: 'Luxury Gold Seri Çift Taraflı Orta Gondol (Parti 1 - 9 Adet)',
          brandId: 'brand_alix',
          brandName: 'Alix Avien Paris',
          standType: 'Gondol',
          quantity: 5,
          routeZone: 'İstanbul Avrupa',
          destinationLabel: 'İstinyePark AVM Sephora & Parfümeri',
          destinationAddress: 'İstinyePark AVM, Sarıyer, İstanbul',
          avmWindowStart: '22:00',
          avmWindowEnd: '06:00',
          requiresNightDelivery: true,
          installMinutes: 75,
          status: 'planlandi' as const,
          notes: '9 adetlik iş emrinin 5 adedi Avrupa Yakası AVM turuna bölündü.',
        },
        {
          id: 'lot_seed_2',
          code: 'PRT-033-2',
          workOrderId: 'wo_33',
          workOrderCode: 'WO-2026-033',
          projectId: 'prj_alix_gondol',
          projectTitle: 'Luxury Gold Seri Çift Taraflı Orta Gondol (Parti 1 - 9 Adet)',
          brandId: 'brand_alix',
          brandName: 'Alix Avien Paris',
          standType: 'Gondol',
          quantity: 2,
          routeZone: 'İstanbul Anadolu',
          destinationLabel: 'Akasya AVM Ana Koridor',
          destinationAddress: 'Akasya AVM, Üsküdar, İstanbul',
          avmWindowStart: '22:00',
          avmWindowEnd: '06:00',
          requiresNightDelivery: true,
          installMinutes: 40,
          status: 'planlandi' as const,
          notes: 'Anadolu Yakası gece teslimat aracına planlandı.',
        },
        {
          id: 'lot_seed_3',
          code: 'PRT-033-3',
          workOrderId: 'wo_33',
          workOrderCode: 'WO-2026-033',
          projectId: 'prj_alix_gondol',
          projectTitle: 'Luxury Gold Seri Çift Taraflı Orta Gondol (Parti 1 - 9 Adet)',
          brandId: 'brand_alix',
          brandName: 'Alix Avien Paris',
          standType: 'Gondol',
          quantity: 2,
          routeZone: 'Ankara / İç Anadolu',
          destinationLabel: 'ANKAmall AVM Parfümeri',
          destinationAddress: 'ANKAmall AVM, Yenimahalle, Ankara',
          avmWindowStart: '22:00',
          avmWindowEnd: '06:00',
          requiresNightDelivery: true,
          installMinutes: 45,
          status: 'planlandi' as const,
          notes: 'Ankara hattı aracı için ayrılan son 2 adet.',
        },
        {
          id: 'lot_seed_4',
          code: 'PRT-030-1',
          workOrderId: 'wo_30',
          workOrderCode: 'WO-2026-030',
          projectId: 'prj_flormar_duvar',
          projectTitle: 'Oje & Tırnak Bakım Duvar Kaset Sistemi (Parti 1 - 20 Adet KK)',
          brandId: 'brand_flormar',
          brandName: 'Flormar',
          standType: 'Duvar Ünitesi',
          quantity: 6,
          routeZone: 'İstanbul Avrupa',
          destinationLabel: 'Zorlu Center & Cevahir Watsons',
          destinationAddress: 'Zorlu Center AVM, Beşiktaş, İstanbul',
          avmWindowStart: '22:00',
          avmWindowEnd: '06:00',
          requiresNightDelivery: true,
          installMinutes: 90,
          status: 'planlandi' as const,
          notes: 'Avrupa Yakası aracına Alix Avien partisiyle konsolide edilebilir.',
        },
        {
          id: 'lot_seed_5',
          code: 'PRT-031-1',
          workOrderId: 'wo_31',
          workOrderCode: 'WO-2026-031',
          projectId: 'prj_alix_gondol',
          projectTitle: 'Luxury Gold Seri Çift Taraflı Orta Gondol (Parti 2 - 9 Adet KK)',
          brandId: 'brand_alix',
          brandName: 'Alix Avien Paris',
          standType: 'Gondol',
          quantity: 4,
          routeZone: 'İstanbul Avrupa',
          destinationLabel: 'Nişantaşı & Levent Parfümeri Noktaları',
          destinationAddress: 'Büyükdere Cad. No:185, Şişli, İstanbul',
          avmWindowStart: '09:00',
          avmWindowEnd: '18:00',
          requiresNightDelivery: false,
          installMinutes: 45,
          status: 'planlandi' as const,
          notes: 'Gündüz cadde mağaza dağıtımı — kalan 5 adet sonraki parti için açık.',
        },
        {
          id: 'lot_seed_6',
          code: 'PRT-037-1',
          workOrderId: 'wo_37',
          workOrderCode: 'WO-2026-037',
          projectId: 'prj_purest_masaustu',
          projectTitle: 'Güneş Kremi Sezonluk Kampanya Teşhir Standı (Parti 1 - 100 Adet)',
          brandId: 'brand_purest',
          brandName: 'The Purest Solutions',
          standType: 'Masaüstü Tester',
          quantity: 100,
          routeZone: 'İstanbul Avrupa',
          destinationLabel: 'Gratis & Eczane Zinciri Merkez Dağıtım',
          destinationAddress: 'Büyükdere Cad. No:185, Şişli, İstanbul',
          avmWindowStart: '09:00',
          avmWindowEnd: '18:00',
          requiresNightDelivery: false,
          installMinutes: 60,
          status: 'teslim_edildi' as const,
          notes: '100 adet kampanya standı eksiksiz teslim edildi.',
        },
        {
          id: 'lot_seed_7',
          code: 'PRT-039-1',
          workOrderId: 'wo_39',
          workOrderCode: 'WO-2026-039',
          projectId: 'prj_alix_tester',
          projectTitle: 'Mat Ruj & Eyeliner Tezgah Üstü Akrilik Ünite (Parti 1 - 30 Adet)',
          brandId: 'brand_alix',
          brandName: 'Alix Avien Paris',
          standType: 'Masaüstü Tester',
          quantity: 30,
          routeZone: 'İstanbul Anadolu',
          destinationLabel: 'Parfümeri Zincirleri Anadolu Dağıtım',
          destinationAddress: 'Bağdat Cad. No:210, Kadıköy, İstanbul',
          avmWindowStart: '09:00',
          avmWindowEnd: '18:00',
          requiresNightDelivery: false,
          installMinutes: 45,
          status: 'teslim_edildi' as const,
          notes: '30 adet tester ünitesi alıcıya teslim edildi.',
        },
      ];

      for (const lot of sampleLots) {
        const metrics = estimateStandLoadMetrics(lot.standType, lot.quantity);
        phase4Ops.push((batch) =>
          batch.set(doc(db, 'dispatchLots', lot.id), {
            code: lot.code,
            workOrderId: lot.workOrderId,
            workOrderCode: lot.workOrderCode,
            projectId: lot.projectId,
            projectTitle: lot.projectTitle,
            brandId: lot.brandId,
            brandName: lot.brandName,
            standType: lot.standType,
            quantity: lot.quantity,
            packageCount: metrics.packageCount,
            estimatedVolumeM3: metrics.volumeM3,
            estimatedWeightKg: metrics.weightKg,
            routeZone: lot.routeZone,
            destinationLabel: lot.destinationLabel,
            destinationAddress: lot.destinationAddress,
            avmWindowStart: lot.avmWindowStart,
            avmWindowEnd: lot.avmWindowEnd,
            requiresNightDelivery: lot.requiresNightDelivery,
            installMinutes: lot.installMinutes,
            status: lot.status || 'planlandi',
            notes: lot.notes,
            clientUids: [],
            workspaceId: WORKSPACE_ID,
            createdBy: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        );
      }
    }

    await commitOpsInChunks(phase4Ops, 8);

    return { addedEmployees, addedProjects, addedWorkOrders };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, activeStage);
  }
}

export interface ResetWorkOrdersResult {
  deletedWorkOrders: number;
  addedWorkOrders: number;
}

export async function resetAndSeedWorkOrders(uid: string): Promise<ResetWorkOrdersResult> {
  let activeStage = 'resetAndSeedWorkOrders';
  try {
    activeStage = 'resetAndSeedWorkOrders/fetch';
    const [existingWorkOrders, existingQcReports, existingDispatchLots, existingRoutes] =
      await Promise.all([
        fetchExistingDocs('workOrders'),
        fetchExistingDocs('qcReports'),
        fetchExistingDocs('dispatchLots'),
        fetchExistingDocs('shipmentRoutes'),
      ]);

    const deleteOps: BatchOp[] = [];
    for (const id of existingDispatchLots.keys()) {
      deleteOps.push((batch) => batch.delete(doc(db, 'dispatchLots', id)));
    }
    for (const id of existingRoutes.keys()) {
      deleteOps.push((batch) => batch.delete(doc(db, 'shipmentRoutes', id)));
    }
    for (const id of existingQcReports.keys()) {
      deleteOps.push((batch) => batch.delete(doc(db, 'qcReports', id)));
    }
    for (const id of existingWorkOrders.keys()) {
      deleteOps.push((batch) => batch.delete(doc(db, 'workOrders', id)));
    }

    activeStage = 'resetAndSeedWorkOrders/delete';
    await commitOpsInChunks(deleteOps, 8);

    activeStage = 'resetAndSeedWorkOrders/seed';
    const seeded = await seedFactoryData(uid);
    return {
      deletedWorkOrders: existingWorkOrders.size,
      addedWorkOrders: seeded.addedWorkOrders,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, activeStage);
  }
}

export interface ResetProjectsAndWorkOrdersResult {
  deletedProjects: number;
  deletedWorkOrders: number;
  addedProjects: number;
  addedWorkOrders: number;
}

export async function resetAndSeedProjectsAndWorkOrders(
  uid: string,
): Promise<ResetProjectsAndWorkOrdersResult> {
  let activeStage = 'resetAndSeedProjectsAndWorkOrders';
  try {
    activeStage = 'resetAndSeedProjectsAndWorkOrders/fetch';
    const [
      existingDispatchLots,
      existingRoutes,
      existingQcReports,
      existingWorkOrders,
      existingInvoices,
      existingProjects,
    ] = await Promise.all([
      fetchExistingDocs('dispatchLots'),
      fetchExistingDocs('shipmentRoutes'),
      fetchExistingDocs('qcReports'),
      fetchExistingDocs('workOrders'),
      fetchExistingDocs('invoices'),
      fetchExistingDocs('projects'),
    ]);

    // Pass 1: delete dependent records before projects to respect Firestore referential integrity
    const dependentOps: BatchOp[] = [];
    for (const id of existingDispatchLots.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'dispatchLots', id)));
    }
    for (const id of existingRoutes.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'shipmentRoutes', id)));
    }
    for (const id of existingQcReports.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'qcReports', id)));
    }
    for (const id of existingWorkOrders.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'workOrders', id)));
    }
    for (const id of existingInvoices.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'invoices', id)));
    }

    activeStage = 'resetAndSeedProjectsAndWorkOrders/delete_dependents';
    await commitOpsInChunks(dependentOps, 8);

    // Pass 2: delete projects
    const projectOps: BatchOp[] = [];
    for (const id of existingProjects.keys()) {
      projectOps.push((batch) => batch.delete(doc(db, 'projects', id)));
    }
    activeStage = 'resetAndSeedProjectsAndWorkOrders/delete_projects';
    await commitOpsInChunks(projectOps, 8);

    // Pass 3: re-seed clean baseline (20 projects, 25 work orders, invoices, QC reports, sample lots)
    activeStage = 'resetAndSeedProjectsAndWorkOrders/seed';
    const seeded = await seedFactoryData(uid);
    return {
      deletedProjects: existingProjects.size,
      deletedWorkOrders: existingWorkOrders.size,
      addedProjects: seeded.addedProjects,
      addedWorkOrders: seeded.addedWorkOrders,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, activeStage);
  }
}

export interface ClearAllSampleDataResult {
  deletedTotal: number;
  deletedProjects: number;
  deletedWorkOrders: number;
  deletedBrands: number;
  deletedDispatchLots: number;
  deletedRoutes: number;
  deletedQcReports: number;
  deletedInvoices: number;
  deletedTickets: number;
  deletedMaterials: number;
  deletedEmployees: number;
  deletedVehicles: number;
}

export async function clearAllSampleData(options?: {
  clearVehicles?: boolean;
  clearCatalogAndHr?: boolean;
}): Promise<ClearAllSampleDataResult> {
  const clearVehicles = options?.clearVehicles ?? true;
  const clearCatalogAndHr = options?.clearCatalogAndHr ?? true;
  let activeStage = 'clearAllSampleData/fetch';

  try {
    const [
      existingDispatchLots,
      existingRoutes,
      existingQcReports,
      existingWorkOrders,
      existingInvoices,
      existingTickets,
      existingStockMovements,
      existingProjects,
      existingBrands,
      existingPayroll,
      existingEmployees,
      existingMaterials,
      existingVehicles,
    ] = await Promise.all([
      fetchExistingDocs('dispatchLots'),
      fetchExistingDocs('shipmentRoutes'),
      fetchExistingDocs('qcReports'),
      fetchExistingDocs('workOrders'),
      fetchExistingDocs('invoices'),
      fetchExistingDocs('serviceTickets'),
      fetchExistingDocs('stockMovements'),
      fetchExistingDocs('projects'),
      fetchExistingDocs('brands'),
      clearCatalogAndHr ? fetchExistingDocs('payrollRecords') : Promise.resolve(new Map()),
      clearCatalogAndHr ? fetchExistingDocs('employees') : Promise.resolve(new Map()),
      clearCatalogAndHr ? fetchExistingDocs('materials') : Promise.resolve(new Map()),
      clearVehicles ? fetchExistingDocs('vehicles') : Promise.resolve(new Map()),
    ]);

    // Pass 1: Delete nested subcollections under projects (chunks -> attachments) and brands (contacts)
    activeStage = 'clearAllSampleData/subcollections';
    const subDeleteOps: BatchOp[] = [];
    for (const projectId of existingProjects.keys()) {
      const attSnap = await getDocs(
        query(
          collection(db, 'projects', projectId, 'attachments'),
          where('workspaceId', '==', WORKSPACE_ID),
        ),
      );
      for (const attDoc of attSnap.docs) {
        const chunkSnap = await getDocs(
          query(
            collection(db, 'projects', projectId, 'attachments', attDoc.id, 'chunks'),
            where('workspaceId', '==', WORKSPACE_ID),
          ),
        );
        for (const chunkDoc of chunkSnap.docs) {
          subDeleteOps.push((batch) =>
            batch.delete(
              doc(db, 'projects', projectId, 'attachments', attDoc.id, 'chunks', chunkDoc.id),
            ),
          );
        }
        subDeleteOps.push((batch) =>
          batch.delete(doc(db, 'projects', projectId, 'attachments', attDoc.id)),
        );
      }
    }

    for (const brandId of existingBrands.keys()) {
      const contactSnap = await getDocs(
        query(
          collection(db, 'brands', brandId, 'contacts'),
          where('workspaceId', '==', WORKSPACE_ID),
        ),
      );
      for (const cDoc of contactSnap.docs) {
        subDeleteOps.push((batch) =>
          batch.delete(doc(db, 'brands', brandId, 'contacts', cDoc.id)),
        );
      }
    }

    await commitOpsInChunks(subDeleteOps, 8);

    // Pass 2: Delete operational & dependent documents
    activeStage = 'clearAllSampleData/dependents';
    const dependentOps: BatchOp[] = [];
    for (const id of existingDispatchLots.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'dispatchLots', id)));
    }
    for (const id of existingRoutes.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'shipmentRoutes', id)));
    }
    for (const id of existingQcReports.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'qcReports', id)));
    }
    for (const id of existingWorkOrders.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'workOrders', id)));
    }
    for (const id of existingInvoices.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'invoices', id)));
    }
    for (const id of existingTickets.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'serviceTickets', id)));
    }
    for (const id of existingStockMovements.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'stockMovements', id)));
    }
    for (const id of existingPayroll.keys()) {
      dependentOps.push((batch) => batch.delete(doc(db, 'payrollRecords', id)));
    }
    await commitOpsInChunks(dependentOps, 8);

    // Pass 3: Delete top-level projects, brands, catalog, HR, and optionally fleet vehicles
    activeStage = 'clearAllSampleData/topLevel';
    const topLevelOps: BatchOp[] = [];
    for (const id of existingProjects.keys()) {
      topLevelOps.push((batch) => batch.delete(doc(db, 'projects', id)));
    }
    for (const id of existingBrands.keys()) {
      topLevelOps.push((batch) => batch.delete(doc(db, 'brands', id)));
    }
    for (const id of existingEmployees.keys()) {
      topLevelOps.push((batch) => batch.delete(doc(db, 'employees', id)));
    }
    for (const id of existingMaterials.keys()) {
      topLevelOps.push((batch) => batch.delete(doc(db, 'materials', id)));
    }
    for (const id of existingVehicles.keys()) {
      topLevelOps.push((batch) => batch.delete(doc(db, 'vehicles', id)));
    }
    await commitOpsInChunks(topLevelOps, 8);

    const deletedTotal =
      existingProjects.size +
      existingWorkOrders.size +
      existingBrands.size +
      existingDispatchLots.size +
      existingRoutes.size +
      existingQcReports.size +
      existingInvoices.size +
      existingTickets.size +
      existingStockMovements.size +
      existingPayroll.size +
      existingEmployees.size +
      existingMaterials.size +
      existingVehicles.size;

    return {
      deletedTotal,
      deletedProjects: existingProjects.size,
      deletedWorkOrders: existingWorkOrders.size,
      deletedBrands: existingBrands.size,
      deletedDispatchLots: existingDispatchLots.size,
      deletedRoutes: existingRoutes.size,
      deletedQcReports: existingQcReports.size,
      deletedInvoices: existingInvoices.size,
      deletedTickets: existingTickets.size,
      deletedMaterials: existingMaterials.size,
      deletedEmployees: existingEmployees.size,
      deletedVehicles: existingVehicles.size,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, activeStage);
  }
}


