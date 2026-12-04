import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Boxes,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Fuel,
  Layers,
  Leaf,
  MapPin,
  Navigation,
  Package,
  Pencil,
  Play,
  Plus,
  Printer,
  Radio,
  Route as RouteIcon,
  Save,
  Search,
  Sparkles,
  Split,
  Square,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { doc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { useAuth } from '../contexts/AuthContext';
import { type AppLang, usePreferences } from '../contexts/PreferencesContext';
import type { ErpDataState } from '../hooks/useErpData';
import {
  getLocalizedDispatchLotStatus,
  getLocalizedStandType,
  getLocalizedStationLabel,
  getLocalizedVehicleProfileLabel,
  getLocalizedVehicleStatus,
} from '../i18n/erpLabels';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatCurrency } from '../lib/format';
import {
  buildDefaultExportPackingList,
  deriveProjectStageFromWorkOrders,
  deriveWorkOrderAggregate,
  type DispatchLot,
  type DispatchLotStatus,
  estimateStandLoadMetrics,
  getWorkOrderShippingSummary,
  getWorkOrderStationProgress,
  isVehicleActiveOnRoad,
  LOGO_ASSET_PATH,
  normalizeProjectStage,
  resolveVehicleForRoute,
  type RouteOptimizationGoal,
  type ShipmentRoute,
  type ShipmentRouteStop,
  type ShipmentRouteVehicleType,
  type StationStepStatus,
  type StoreDeliveryAllocation,
  type Vehicle,
  VEHICLE_PROFILES,
  type WorkOrder,
  type WorkOrderShippingSummary,
  WORKSPACE_ID,
} from '../types/erp';
import { getVehicleAlerts } from './FleetVehiclesPanel';

const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || '';
const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];
const DEFAULT_FACTORY_ADDRESS =
  'Osmangazi Mah. 3215 Sokak No:10, Esenyurt, İstanbul, Türkiye';
const ROUTE_ZONE_OPTIONS = [
  'İstanbul Avrupa',
  'İstanbul Anadolu',
  'Marmara (Bursa / Kocaeli)',
  'Ankara / İç Anadolu',
  'Ege / İzmir',
  'Akdeniz / Antalya',
  'Karadeniz',
  'Doğu / Güneydoğu Anadolu',
  'İhracat / Gümrük',
];

export interface RouteTransferDraft {
  workOrder: WorkOrder;
  allocations: StoreDeliveryAllocation[];
}

interface ShippingRouteEngineProps {
  data: ErpDataState;
  canEdit?: boolean;
  controlledStage?: DispatchStageTab;
  onStageChange?: (stage: DispatchStageTab) => void;
  hideStageSwitcher?: boolean;
  transferDraft?: RouteTransferDraft | null;
  onConsumeTransferDraft?: () => void;
  onOpenFleet?: () => void;
}

type DispatchStageTab = 'planning' | 'engine';
type LoadingMode = 'rotaya_gore' | 'urune_gore';
type PoolViewMode = LoadingMode | 'liste';
type ProductGroupBy = 'stand_type' | 'work_order';

function checkQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (
    /429|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|quota|rate.?limit|billing|ApiNotActivated/i.test(
      msg,
    )
  ) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded', { detail: { message: msg } }));
    return true;
  }
  return false;
}

function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = (hhmm || '09:00').split(':');
  const h = Math.max(0, Math.min(23, Number(hStr) || 0));
  const m = Math.max(0, Math.min(59, Number(mStr) || 0));
  return h * 60 + m;
}

function isTimeInWindow(date: Date, startHHMM: string, endHHMM: string): boolean {
  const cur = date.getHours() * 60 + date.getMinutes();
  const s = parseTimeToMinutes(startHHMM);
  const e = parseTimeToMinutes(endHHMM);
  if (s === e) return true;
  if (s < e) {
    return cur >= s && cur <= e;
  }
  return cur >= s || cur <= e;
}

function formatClock(iso?: string, lang: AppLang = 'tr'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString(lang === 'en' ? 'en-US' : 'tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function inferZoneFromText(text: string): string {
  const t = text.toLowerCase();
  if (/ankara|kayseri|konya|eskişehir|sivas|kırıkkale|aksaray|nevşehir|iç anadolu/.test(t))
    return 'Ankara / İç Anadolu';
  if (/izmir|aydın|muğla|manisa|ege|denizli|bodrum|çeşme|kuşadası/.test(t))
    return 'Ege / İzmir';
  if (/antalya|adana|mersin|akdeniz|alanya|hatay|ısparta|gaziantep/.test(t))
    return 'Akdeniz / Antalya';
  if (/bursa|kocaeli|izmit|sakarya|tekirdağ|edirne|yalova|balıkesir|çanakkale|marmara/.test(t))
    return 'Marmara (Bursa / Kocaeli)';
  if (
    /kadıköy|üsküdar|ataşehir|maltepe|kartal|pendik|tuzla|ümraniye|beykoz|sancaktepe|çekmeköy|bostancı|akasya|emaar|anadolu|bağdat|watergarden|optimum|viaport|hilltown|palladium/.test(
      t,
    )
  )
    return 'İstanbul Anadolu';
  if (/trabzon|samsun|rize|ordu|giresun|karadeniz|zonguldak/.test(t)) return 'Karadeniz';
  if (/ihracat|bükreş|sofya|bologna|dubai|avrupa birliği|export|gümrük/.test(t))
    return 'İhracat / Gümrük';
  return 'İstanbul Avrupa';
}

function sanitizeStopForFirestore(st: ShipmentRouteStop): ShipmentRouteStop {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(st)) {
    if (v === undefined) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    clean[k] = v;
  }
  return clean as unknown as ShipmentRouteStop;
}

function sanitizeLiveGpsForFirestore(gps: {
  lat: number;
  lng: number;
  speedKmh?: number;
  heading?: number;
  isSimulated?: boolean;
}) {
  return {
    lat: Number.isFinite(gps.lat) ? gps.lat : 0,
    lng: Number.isFinite(gps.lng) ? gps.lng : 0,
    ...(typeof gps.speedKmh === 'number' && Number.isFinite(gps.speedKmh)
      ? { speedKmh: gps.speedKmh }
      : {}),
    ...(typeof gps.heading === 'number' && Number.isFinite(gps.heading)
      ? { heading: gps.heading }
      : {}),
    ...(typeof gps.isSimulated === 'boolean' ? { isSimulated: gps.isSimulated } : {}),
  };
}

function recommendBestFleetVehicle(
  volumeM3: number,
  weightKg: number,
  vehicles: Vehicle[],
): { vehicle: Vehicle | null; suggestedType: ShipmentRouteVehicleType } {
  const orderedTypes: ShipmentRouteVehicleType[] = [
    'binek',
    'panelvan',
    'kamyonet_3_5t',
    'kamyon_10_teker',
    'tir_13_60',
  ];
  const suggestedType =
    orderedTypes.find((t) => {
      const p = VEHICLE_PROFILES[t];
      return volumeM3 <= p.maxVolumeM3 && weightKg <= p.maxWeightKg;
    }) || 'tir_13_60';

  const available = vehicles.filter((v) => v.status === 'musait');
  const fitAvailable = available
    .filter((v) => {
      const p = VEHICLE_PROFILES[v.vehicleType];
      return p && volumeM3 <= p.maxVolumeM3 && weightKg <= p.maxWeightKg;
    })
    .sort(
      (a, b) =>
        (VEHICLE_PROFILES[a.vehicleType]?.maxVolumeM3 || 999) -
        (VEHICLE_PROFILES[b.vehicleType]?.maxVolumeM3 || 999),
    );

  if (fitAvailable.length > 0) {
    const clean = fitAvailable.find((v) => getVehicleAlerts(v).level !== 'critical');
    return { vehicle: clean || fitAvailable[0], suggestedType };
  }

  // Fallback to largest available vehicle if payload exceeds all single fleet cars
  const largest = [...available].sort(
    (a, b) =>
      (VEHICLE_PROFILES[b.vehicleType]?.maxVolumeM3 || 0) -
      (VEHICLE_PROFILES[a.vehicleType]?.maxVolumeM3 || 0),
  );
  return { vehicle: largest[0] || null, suggestedType };
}

function RoutePolylineLayer({ route }: { route: google.maps.routes.Route | null }) {
  const map = useMap();

  useEffect(() => {
    if (!map || !route) return;
    let polylines: google.maps.Polyline[] = [];
    try {
      polylines = route.createPolylines({
        polylineOptions: {
          strokeColor: '#0f172a',
          strokeWeight: 5,
          strokeOpacity: 0.88,
        },
      });
      polylines.forEach((p) => p.setMap(map));
      if (route.viewport) {
        map.fitBounds(route.viewport, 48);
      }
    } catch (err) {
      console.error('Polyline render warning:', err);
    }
    return () => {
      polylines.forEach((p) => p.setMap(null));
    };
  }, [map, route]);

  return null;
}

function ManifestPrintModal({
  routeTitle,
  routeCode,
  originAddress,
  vehicleLabel,
  vehiclePlate,
  driverName,
  driverPhone,
  departureTimeIso,
  stops,
  totalDistanceKm,
  totalDriveMinutes,
  estimatedFuelLiters,
  estimatedFuelCostTry,
  totalLoadVolumeM3,
  totalLoadWeightKg,
  companyName,
  onClose,
}: {
  routeTitle: string;
  routeCode: string;
  originAddress: string;
  vehicleLabel: string;
  vehiclePlate: string;
  driverName: string;
  driverPhone: string;
  departureTimeIso: string;
  stops: ShipmentRouteStop[];
  totalDistanceKm: number;
  totalDriveMinutes: number;
  estimatedFuelLiters: number;
  estimatedFuelCostTry: number;
  totalLoadVolumeM3: number;
  totalLoadWeightKg: number;
  companyName: string;
  onClose: () => void;
}) {
  const { lang, L } = usePreferences();
  const sheetRef = useRef<HTMLDivElement>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    document.body.classList.add('has-print-portal');
    return () => {
      document.body.classList.remove('has-print-portal');
    };
  }, []);

  const handleDownload = async () => {
    if (!sheetRef.current) return;
    setDownloading(true);
    try {
      const dataUrl = await toPng(sheetRef.current, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        skipFonts: true,
        cacheBust: true,
      });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedHeight = (imgProps.height * pdfWidth) / imgProps.width;
      pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, Math.min(renderedHeight, 297));
      pdf.save(
        lang === 'en'
          ? `CrossYapi-Dispatch-Manifest-${routeCode}.pdf`
          : `CrossYapi-Sevk-Manifestosu-${routeCode}.pdf`,
      );
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-3 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="max-w-[900px] mx-auto space-y-4 print:max-w-none print:space-y-0">
        <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex items-center justify-between gap-3 shadow-sm">
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {L(
                'Konsolide Araç Yükleme Manifestosu & Sevk İrsaliyesi',
                'Consolidated Vehicle Loading Manifest & Dispatch Waybill',
              )}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {routeCode} · {stops.length} {L('durak', 'stops')}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{L('Yazdır', 'Print')}</span>
            </button>
            <button
              type="button"
              disabled={downloading}
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {downloading ? L('Hazırlanıyor...', 'Preparing...') : L('PDF İndir', 'Download PDF')}
              </span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          ref={sheetRef}
          style={{
            backgroundColor: '#ffffff',
            color: '#0f172a',
            width: '794px',
            minHeight: '1080px',
          }}
          className="mx-auto border border-slate-200 p-10 space-y-6 print:border-0"
        >
          <div className="flex items-start justify-between border-b-2 border-slate-900 pb-4">
            <div className="flex items-center gap-3">
              <img
                src={LOGO_ASSET_PATH}
                alt="Cross Yapı"
                className="w-12 h-12 object-contain border border-slate-200 rounded p-0.5 bg-white"
              />
              <div>
                <div className="text-sm font-bold text-slate-900">{companyName}</div>
                <div className="text-xs text-slate-500">
                  {L(
                    'ARAÇ YÜKLEME MANİFESTOSU & ROTA SEVK İRSALİYESİ',
                    'VEHICLE LOADING MANIFEST & ROUTE DISPATCH WAYBILL',
                  )}
                </div>
              </div>
            </div>
            <div className="text-right text-xs font-mono">
              <div className="font-bold text-slate-900">{routeCode}</div>
              <div className="text-slate-600">
                {L('Çıkış', 'Departure')}:{' '}
                {new Date(departureTimeIso).toLocaleString(lang === 'en' ? 'en-US' : 'tr-TR', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-lg p-4 text-xs">
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase text-slate-500">
                {L('Sevkiyat Rotası & Çıkış', 'Dispatch Route & Origin')}
              </div>
              <div className="font-bold text-slate-900">{routeTitle}</div>
              <div className="text-slate-700">{originAddress}</div>
              <div className="font-mono text-slate-700 pt-1">
                {L('Mesafe', 'Distance')}: {totalDistanceKm.toFixed(1)} km · {L('Süre', 'Duration')}:{' '}
                {Math.round(totalDriveMinutes)} {L('dk', 'min')}
              </div>
            </div>
            <div className="space-y-1">
              <div className="text-[10px] font-semibold uppercase text-slate-500">
                {L('Araç & Sürücü', 'Vehicle & Driver')}
              </div>
              <div className="font-semibold text-slate-900">{vehicleLabel}</div>
              <div className="text-slate-700">
                {L('Plaka', 'Plate')}: <span className="font-mono font-bold">{vehiclePlate || '-'}</span> ·{' '}
                {L('Sürücü', 'Driver')}: {driverName || '-'} {driverPhone ? `(${driverPhone})` : ''}
              </div>
              <div className="font-mono text-slate-700 pt-1">
                {L('Toplam Yük', 'Total Load')}: {totalLoadVolumeM3.toFixed(2)} m³ ·{' '}
                {totalLoadWeightKg.toFixed(0)} kg · {L('Yakıt', 'Fuel')}: {estimatedFuelLiters.toFixed(1)} L (
                {formatCurrency(estimatedFuelCostTry)})
              </div>
            </div>
          </div>

          <div>
            <div className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
              {L(
                'Yükleme Sırası (Ters LIFO Önerisi: İlk İnecek Durak En Üste / Kapıya Yüklenir)',
                'Loading Sequence (Reverse LIFO: First Delivery Stop Loads Last / Near Door)',
              )}
            </div>
            <table className="w-full text-left border-collapse border border-slate-200 text-[11px]">
              <thead>
                <tr className="bg-slate-900 text-white">
                  <th className="py-2 px-2">{L('Sıra', 'Seq')}</th>
                  <th className="py-2 px-2">{L('Durak / AVM / Bölge', 'Stop / Mall / Zone')}</th>
                  <th className="py-2 px-2">{L('İş Emri & Ürün', 'Work Order & Product')}</th>
                  <th className="py-2 px-2 text-right">{L('Stant / Kap', 'Units / Pkgs')}</th>
                  <th className="py-2 px-2 text-right">Kg / m³</th>
                  <th className="py-2 px-2 text-center">{L('AVM Penceresi', 'Mall Window')}</th>
                  <th className="py-2 px-2 text-center">{L('Tahmini Varış', 'Est. ETA')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {stops.map((st, idx) => (
                  <tr key={st.id}>
                    <td className="py-2.5 px-2 font-mono font-bold">#{idx + 1}</td>
                    <td className="py-2.5 px-2">
                      <div className="font-semibold text-slate-900">{st.placeName}</div>
                      <div className="text-[10px] text-slate-600">{st.address}</div>
                      {st.routeZone && (
                        <div className="text-[10px] font-medium text-slate-500">
                          {L('Bölge', 'Zone')}: {st.routeZone}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2">
                      <div className="font-mono font-semibold text-slate-900">
                        {st.workOrderCode || '—'}
                      </div>
                      {(st.brandName || st.standType) && (
                        <div className="text-[10px] text-slate-600">
                          {[st.brandName, st.standType ? getLocalizedStandType(st.standType, lang) : '']
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {st.standCount} {L('ad', 'pcs')} / {st.packageCount} {L('kap', 'pkg')}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums">
                      {st.weightKg.toFixed(0)} kg / {st.volumeM3.toFixed(2)} m³
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono">
                      {st.avmWindowStart}–{st.avmWindowEnd}
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono font-semibold">
                      {formatClock(st.etaIso, lang)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function RoutePlannerCore({
  data,
  canEdit = true,
  controlledStage,
  onStageChange,
  hideStageSwitcher = false,
  transferDraft,
  onConsumeTransferDraft,
  onOpenFleet,
}: ShippingRouteEngineProps) {
  const { user, profile, isAdmin, canEdit: canEditAuth } = useAuth();
  const { lang, L } = usePreferences();
  const routesLib = useMapsLibrary('routes');
  const placesLib = useMapsLibrary('places');

  const canDeleteRoutes = isAdmin || canEditAuth('production');
  const factoryAddressDefault = data.companySettings?.address || DEFAULT_FACTORY_ADDRESS;

  // Stage state (supports controlled parent tab sync or standalone toggle)
  const [internalStage, setInternalStage] = useState<DispatchStageTab>('planning');
  const activeStage = controlledStage ?? internalStage;
  const setActiveStage = useCallback(
    (next: DispatchStageTab) => {
      setInternalStage(next);
      onStageChange?.(next);
    },
    [onStageChange],
  );

  // --- STAGE 1 STATE: Sevkiyat Planlama & Araç Yükleme ---
  const [woFilterMode, setWoFilterMode] = useState<'ready' | 'in_progress' | 'completed' | 'all'>(
    'ready',
  );
  const [woSearch, setWoSearch] = useState('');
  const [selectedPlanWoId, setSelectedPlanWoId] = useState<string>('');
  const [lotFilterStatus, setLotFilterStatus] = useState<
    'planlandi' | 'yuklu_yolda' | 'teslim_edildi' | 'hepsi'
  >('planlandi');
  const [showAdvancedLotFields, setShowAdvancedLotFields] = useState(false);
  const [editingLotId, setEditingLotId] = useState<string | null>(null);
  const [planSaving, setPlanSaving] = useState(false);
  const [planFeedback, setPlanFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const planFormRef = useRef<HTMLDivElement | null>(null);

  const [lotForm, setLotForm] = useState({
    quantity: 1,
    routeZone: 'İstanbul Avrupa',
    destinationLabel: '',
    destinationAddress: '',
    avmWindowStart: '22:00',
    avmWindowEnd: '06:00',
    requiresNightDelivery: true,
    installMinutes: 45,
    notes: '',
  });
  const [lotDestSuggestions, setLotDestSuggestions] = useState<
    google.maps.places.AutocompleteSuggestion[]
  >([]);
  const [searchingLotDest, setSearchingLotDest] = useState(false);
  const lotDestSessionRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lotDestPickedRef = useRef(false);

  // --- LOADING POOL & STAGE 2 STATE ---
  const [loadingMode, setLoadingMode] = useState<LoadingMode>('rotaya_gore');
  const [poolViewMode, setPoolViewMode] = useState<PoolViewMode>('rotaya_gore');
  const [productGroupBy, setProductGroupBy] = useState<ProductGroupBy>('stand_type');
  const [groupVehicleOverride, setGroupVehicleOverride] = useState<Record<string, string>>({});
  const [selectedLotIds, setSelectedLotIds] = useState<Record<string, boolean>>({});
  const [stagingLotsBusy, setStagingLotsBusy] = useState(false);
  const [showMoreEngineStops, setShowMoreEngineStops] = useState(false);
  const pendingAutoOptimizeRef = useRef(false);

  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [routeCode, setRouteCode] = useState(() => `RTA-${String(Date.now()).slice(-4)}`);
  const [routeTitle, setRouteTitle] = useState(() =>
    L('İstanbul AVM & Mağaza Dağıtım Turu', 'Istanbul Mall & Store Delivery Tour'),
  );
  const [originAddress, setOriginAddress] = useState(factoryAddressDefault);
  const [originCoords, setOriginCoords] = useState<{ lat: number; lng: number }>({
    lat: 41.045,
    lng: 28.665,
  });

  const [vehicleId, setVehicleId] = useState('');
  const [vehicleType, setVehicleType] = useState<ShipmentRouteVehicleType>('kamyonet_3_5t');
  const [vehiclePlate, setVehiclePlate] = useState('34 CRS 102');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [optimizationGoal, setOptimizationGoal] =
    useState<RouteOptimizationGoal>('avm_time_window');
  const [departureTimeIso, setDepartureTimeIso] = useState(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(21);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate(),
    ).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:00`;
  });
  const [fuelPricePerLiter, setFuelPricePerLiter] = useState(44.5);
  const [avoidTolls, setAvoidTolls] = useState(false);
  const [avoidHighways, setAvoidHighways] = useState(false);
  const [returnToFactory, setReturnToFactory] = useState(false);

  const [stops, setStops] = useState<ShipmentRouteStop[]>([]);
  const [computedRoute, setComputedRoute] = useState<google.maps.routes.Route | null>(null);
  const [calculating, setCalculating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [engineNotice, setEngineNotice] = useState<string | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [selectedPinStopId, setSelectedPinStopId] = useState<string | null>(null);
  const [showManifestModal, setShowManifestModal] = useState(false);

  // Delivery tracking & stop confirmation state
  const [expandedTrackingRouteId, setExpandedTrackingRouteId] = useState<string | null>(null);
  const [stopDeliveryDrafts, setStopDeliveryDrafts] = useState<
    Record<string, { receiverName: string; deliveryNote: string }>
  >({});
  const [bulkDeliveryDrafts, setBulkDeliveryDrafts] = useState<
    Record<string, { receiverName: string; deliveryNote: string }>
  >({});
  const [routeActionBusyId, setRouteActionBusyId] = useState<string | null>(null);

  // Metrics state
  const [totalDistanceKm, setTotalDistanceKm] = useState(0);
  const [totalDriveMinutes, setTotalDriveMinutes] = useState(0);
  const [estimatedFuelLiters, setEstimatedFuelLiters] = useState(0);
  const [estimatedFuelCostTry, setEstimatedFuelCostTry] = useState(0);
  const [estimatedCo2Kg, setEstimatedCo2Kg] = useState(0);
  const [estimatedTollsTry, setEstimatedTollsTry] = useState(0);

  // Autocomplete search state (Places API New)
  const [searchInput, setSearchInput] = useState('');
  const [suggestions, setSuggestions] = useState<google.maps.places.AutocompleteSuggestion[]>([]);
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);

  // WorkOrder quick-import state
  const [importWorkOrderId, setImportWorkOrderId] = useState('');

  // Live GPS & Simulation state
  const [liveGps, setLiveGps] = useState<{
    lat: number;
    lng: number;
    speedKmh?: number;
    heading?: number;
    isSimulated?: boolean;
  } | null>(null);
  const [gpsBroadcastActive, setGpsBroadcastActive] = useState(false);
  const gpsWatchIdRef = useRef<number | null>(null);
  const lastGpsSyncRef = useRef<number>(0);

  const [simulating, setSimulating] = useState(false);
  const simTimerRef = useRef<number | null>(null);
  const simIndexRef = useRef(0);

  // --- ALLOCATION & LOT AGGREGATIONS ---
  const shippingSummaryByWo = useMemo(() => {
    const map = new Map<string, WorkOrderShippingSummary>();
    for (const wo of data.workOrders) {
      map.set(wo.id, getWorkOrderShippingSummary(wo, data.dispatchLots));
    }
    return map;
  }, [data.workOrders, data.dispatchLots]);

  const allocatedByWorkOrder = useMemo(() => {
    const map = new Map<string, number>();
    for (const wo of data.workOrders) {
      map.set(wo.id, shippingSummaryByWo.get(wo.id)?.allocatedQty || 0);
    }
    return map;
  }, [data.workOrders, shippingSummaryByWo]);

  const woFilterCounts = useMemo(() => {
    let ready = 0;
    let in_progress = 0;
    let completed = 0;
    for (const wo of data.workOrders) {
      const phase = shippingSummaryByWo.get(wo.id)?.phase;
      if (phase === 'sevke_hazir') ready += 1;
      else if (phase === 'planlandi_yolda') in_progress += 1;
      else if (phase === 'tamamlandi') completed += 1;
    }
    return { ready, in_progress, completed, all: data.workOrders.length };
  }, [data.workOrders, shippingSummaryByWo]);

  const planningWorkOrders = useMemo(() => {
    const q = woSearch.trim().toLowerCase();
    const phaseRank: Record<WorkOrderShippingSummary['phase'], number> = {
      sevke_hazir: 0,
      planlandi_yolda: 1,
      uretimde: 2,
      tamamlandi: 3,
    };
    return data.workOrders
      .filter((wo) => {
        const summary = shippingSummaryByWo.get(wo.id);
        if (woFilterMode === 'ready') {
          if (summary?.phase !== 'sevke_hazir') return false;
        } else if (woFilterMode === 'in_progress') {
          if (summary?.phase !== 'planlandi_yolda') return false;
        } else if (woFilterMode === 'completed') {
          if (summary?.phase !== 'tamamlandi') return false;
        }
        if (!q) return true;
        return (
          wo.code.toLowerCase().includes(q) ||
          wo.brandName.toLowerCase().includes(q) ||
          wo.projectTitle.toLowerCase().includes(q) ||
          (wo.standType || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aSummary = shippingSummaryByWo.get(a.id);
        const bSummary = shippingSummaryByWo.get(b.id);
        const rankDiff =
          (aSummary ? phaseRank[aSummary.phase] : 9) - (bSummary ? phaseRank[bSummary.phase] : 9);
        if (rankDiff !== 0) return rankDiff;
        const aRem = aSummary?.remainingQty ?? 0;
        const bRem = bSummary?.remainingQty ?? 0;
        if ((aRem > 0) !== (bRem > 0)) return aRem > 0 ? -1 : 1;
        return (a.deadline || '').localeCompare(b.deadline || '');
      });
  }, [data.workOrders, woFilterMode, woSearch, shippingSummaryByWo]);

  // Keep right-hand selection aligned with the active filter list
  useEffect(() => {
    if (planningWorkOrders.length === 0) {
      if (selectedPlanWoId) setSelectedPlanWoId('');
      return;
    }
    if (selectedPlanWoId && planningWorkOrders.some((w) => w.id === selectedPlanWoId)) return;
    const firstWithRem =
      planningWorkOrders.find((w) => (shippingSummaryByWo.get(w.id)?.remainingQty || 0) > 0) ||
      planningWorkOrders[0];
    if (firstWithRem) {
      setSelectedPlanWoId(firstWithRem.id);
    }
  }, [selectedPlanWoId, planningWorkOrders, shippingSummaryByWo]);

  const selectedPlanWo = useMemo(
    () => data.workOrders.find((w) => w.id === selectedPlanWoId) || null,
    [data.workOrders, selectedPlanWoId],
  );

  const selectedPlanWoProject = useMemo(
    () =>
      selectedPlanWo ? data.projects.find((p) => p.id === selectedPlanWo.projectId) : undefined,
    [data.projects, selectedPlanWo],
  );

  const selectedPlanSummary = selectedPlanWo
    ? shippingSummaryByWo.get(selectedPlanWo.id) || null
    : null;
  const selectedPlanWoAllocated = selectedPlanSummary?.allocatedQty || 0;
  const selectedPlanWoRemaining = selectedPlanSummary?.remainingQty || 0;

  const editingLot = useMemo(
    () =>
      editingLotId
        ? data.dispatchLots.find((l) => l.id === editingLotId && l.status === 'planlandi') || null
        : null,
    [data.dispatchLots, editingLotId],
  );

  const selectedPlanWoLots = useMemo(
    () =>
      selectedPlanWo
        ? data.dispatchLots
            .filter((l) => l.workOrderId === selectedPlanWo.id)
            .sort((a, b) => a.code.localeCompare(b.code, 'tr'))
        : [],
    [data.dispatchLots, selectedPlanWo],
  );

  const selectWorkOrderForPlanning = useCallback(
    (wo: WorkOrder) => {
      setSelectedPlanWoId(wo.id);
      setEditingLotId(null);
      setPlanFeedback(null);
      const prj = data.projects.find((p) => p.id === wo.projectId);
      const brand = data.brands.find((b) => b.id === wo.brandId || b.name === wo.brandName);
      const allocated = allocatedByWorkOrder.get(wo.id) || 0;
      const rem = Math.max(0, wo.quantity - allocated);
      const inferredZone = inferZoneFromText(
        `${prj?.storeChain || ''} ${wo.projectTitle} ${brand?.city || ''}`,
      );
      const hasAvm =
        /avm|mall|zorlu|istinye|kanyon|akasya|emaar|cevahir|marmara|forum|ankamall|optimum/i.test(
          `${prj?.storeChain || ''} ${wo.projectTitle}`,
        );
      lotDestPickedRef.current = true;
      setLotDestSuggestions([]);
      setLotForm({
        quantity: rem > 0 ? Math.min(rem, Math.max(1, Math.ceil(rem / 2))) : 1,
        routeZone: inferredZone,
        destinationLabel:
          prj?.storeChain || L(`${wo.brandName} Teslimat Noktası`, `${wo.brandName} Delivery Point`),
        destinationAddress:
          prj?.storeChain || `${wo.brandName}, ${brand?.city || 'İstanbul'}`,
        avmWindowStart: wo.shippingData?.carrier?.avmWindowStart || (hasAvm ? '22:00' : '09:00'),
        avmWindowEnd: wo.shippingData?.carrier?.avmWindowEnd || (hasAvm ? '06:00' : '18:00'),
        requiresNightDelivery:
          wo.shippingData?.carrier?.requiresNightDelivery ?? hasAvm,
        installMinutes: Math.max(20, Math.min(180, (rem || 1) * 15)),
        notes: '',
      });
    },
    [data.projects, data.brands, allocatedByWorkOrder, L],
  );

  // Step 1 Google Places Autocomplete on destinationLabel
  useEffect(() => {
    if (activeStage !== 'planning' || !placesLib || lotDestPickedRef.current) {
      if (lotDestPickedRef.current) {
        lotDestPickedRef.current = false;
      }
      return;
    }
    const query = lotForm.destinationLabel.trim();
    if (query.length < 3) {
      setLotDestSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchingLotDest(true);
      try {
        if (!lotDestSessionRef.current) {
          lotDestSessionRef.current = new placesLib.AutocompleteSessionToken();
        }
        const res = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: query,
          sessionToken: lotDestSessionRef.current,
          includedRegionCodes: ['tr'],
          language: lang,
        });
        setLotDestSuggestions(res.suggestions || []);
      } catch (err) {
        checkQuotaError(err);
        setLotDestSuggestions([]);
      } finally {
        setSearchingLotDest(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [activeStage, placesLib, lotForm.destinationLabel, lang]);

  const handleSelectLotDestSuggestion = async (
    suggestion: google.maps.places.AutocompleteSuggestion,
  ) => {
    const prediction = suggestion.placePrediction;
    if (!prediction) return;
    try {
      const place = prediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'id'] });
      lotDestSessionRef.current = null;
      lotDestPickedRef.current = true;
      setLotDestSuggestions([]);
      const label = place.displayName || prediction.mainText?.text || lotForm.destinationLabel;
      const addr = place.formattedAddress || label;
      const inferredZone = inferZoneFromText(`${label} ${addr}`);
      const isAvm =
        /avm|mall|center|forum|optimum|kanyon|akasya|emaar|istinye|cevahir|marmara|ankamall/i.test(
          `${label} ${addr}`,
        );
      setLotForm((prev) => ({
        ...prev,
        destinationLabel: label,
        destinationAddress: addr,
        routeZone: inferredZone,
        requiresNightDelivery: isAvm,
        avmWindowStart: isAvm ? '22:00' : '09:00',
        avmWindowEnd: isAvm ? '06:00' : '18:00',
      }));
    } catch (err) {
      checkQuotaError(err);
    }
  };

  // Keep quantity clamped cleanly when selectedPlanWoRemaining updates
  useEffect(() => {
    if (!selectedPlanWo) return;
    const maxQty =
      editingLot && editingLot.workOrderId === selectedPlanWo.id
        ? selectedPlanWoRemaining + editingLot.quantity
        : selectedPlanWoRemaining;
    setLotForm((prev) => ({
      ...prev,
      quantity: maxQty <= 0 ? 0 : Math.max(1, Math.min(prev.quantity || 1, maxQty)),
    }));
  }, [selectedPlanWo, selectedPlanWoRemaining, editingLot]);

  const selectedLotMetrics = useMemo(() => {
    if (!selectedPlanWo) return { packageCount: 0, volumeM3: 0, weightKg: 0 };
    const standType = selectedPlanWoProject?.standType || selectedPlanWo.standType || 'Gondol';
    return estimateStandLoadMetrics(
      standType,
      Math.max(1, lotForm.quantity || 1),
      selectedPlanWo,
    );
  }, [selectedPlanWo, selectedPlanWoProject, lotForm.quantity]);

  // Pool statistics
  const pendingLots = useMemo(
    () =>
      data.dispatchLots
        .filter((l) => l.status === 'planlandi')
        .sort((a, b) => a.routeZone.localeCompare(b.routeZone, 'tr')),
    [data.dispatchLots],
  );

  const stage1Kpis = useMemo(() => {
    const loadedOrTransit = data.dispatchLots.filter(
      (l) => l.status === 'araca_yuklendi' || l.status === 'yolda',
    );
    const delivered = data.dispatchLots.filter((l) => l.status === 'teslim_edildi');
    const pendingUnits = pendingLots.reduce((s, l) => s + (l.quantity || 0), 0);
    const pendingVol = pendingLots.reduce((s, l) => s + (l.estimatedVolumeM3 || 0), 0);
    const openWoBalance = data.workOrders.filter(
      (w) => shippingSummaryByWo.get(w.id)?.phase === 'sevke_hazir',
    ).length;

    return {
      totalLots: data.dispatchLots.length,
      pendingCount: pendingLots.length,
      pendingUnits,
      pendingVol,
      loadedOrTransitCount: loadedOrTransit.length,
      deliveredCount: delivered.length,
      openWoBalance,
    };
  }, [data.dispatchLots, data.workOrders, pendingLots, shippingSummaryByWo]);

  const filteredPoolLots = useMemo(() => {
    return data.dispatchLots
      .filter((l) => {
        if (lotFilterStatus === 'planlandi') return l.status === 'planlandi';
        if (lotFilterStatus === 'yuklu_yolda')
          return l.status === 'araca_yuklendi' || l.status === 'yolda';
        if (lotFilterStatus === 'teslim_edildi') return l.status === 'teslim_edildi';
        return true;
      })
      .sort((a, b) => a.code.localeCompare(b.code, 'tr'));
  }, [data.dispatchLots, lotFilterStatus]);

  const createDispatchLotDoc = async (qty: number) => {
    if (!canEdit || !user || !selectedPlanWo) return;
    if (qty < 1 || qty > selectedPlanWoRemaining) {
      setPlanFeedback({
        type: 'err',
        text: L(
          `Geçersiz miktar. Bu iş emrinden en fazla ${selectedPlanWoRemaining} adet planlanabilir.`,
          `Invalid quantity. Maximum ${selectedPlanWoRemaining} units can be planned from this work order.`,
        ),
      });
      return;
    }
    const destLabel = (
      lotForm.destinationLabel.trim() ||
      selectedPlanWoProject?.storeChain ||
      L(`${selectedPlanWo.brandName} Teslimat`, `${selectedPlanWo.brandName} Delivery`)
    ).slice(0, 160);
    const destAddr = (lotForm.destinationAddress.trim() || destLabel).slice(0, 240);
    const selectedWoBrand = data.brands.find(
      (b) => b.id === selectedPlanWo.brandId || b.name === selectedPlanWo.brandName,
    );
    const inferredZone = inferZoneFromText(
      `${destLabel} ${destAddr} ${selectedPlanWoProject?.storeChain || ''} ${selectedWoBrand?.city || ''}`,
    );
    const zone = (lotForm.routeZone.trim() || inferredZone || 'İstanbul Avrupa').slice(0, 100);

    setPlanSaving(true);
    setPlanFeedback(null);
    try {
      const standType = selectedPlanWoProject?.standType || selectedPlanWo.standType || 'Gondol';
      const metrics = estimateStandLoadMetrics(standType, qty, selectedPlanWo);
      const existingWoLotCount = data.dispatchLots.filter(
        (l) => l.workOrderId === selectedPlanWo.id,
      ).length;
      const cleanWoSuffix = selectedPlanWo.code.replace(/[^a-zA-Z0-9]/g, '').slice(-4);
      const code = `PRT-${cleanWoSuffix}-${existingWoLotCount + 1}`;
      const id = `lot_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;

      const batch = writeBatch(db);
      batch.set(doc(db, 'dispatchLots', id), {
        code,
        workOrderId: selectedPlanWo.id,
        workOrderCode: selectedPlanWo.code,
        projectId: selectedPlanWo.projectId,
        projectTitle: selectedPlanWo.projectTitle.slice(0, 160),
        ...(selectedPlanWo.brandId ? { brandId: selectedPlanWo.brandId } : {}),
        brandName: selectedPlanWo.brandName.slice(0, 120),
        standType: standType.slice(0, 80),
        quantity: qty,
        packageCount: metrics.packageCount,
        estimatedVolumeM3: metrics.volumeM3,
        estimatedWeightKg: metrics.weightKg,
        routeZone: zone,
        destinationLabel: destLabel,
        destinationAddress: destAddr,
        avmWindowStart: (lotForm.avmWindowStart || '09:00').slice(0, 16),
        avmWindowEnd: (lotForm.avmWindowEnd || '18:00').slice(0, 16),
        requiresNightDelivery: Boolean(lotForm.requiresNightDelivery),
        installMinutes: Math.max(0, Math.min(5000, Math.round(lotForm.installMinutes || 30))),
        status: 'planlandi',
        notes: lotForm.notes.trim().slice(0, 500),
        clientUids: selectedPlanWo.clientUids || [],
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      const nextRem = selectedPlanWoRemaining - qty;
      setLotForm((prev) => ({
        ...prev,
        quantity: nextRem > 0 ? nextRem : 0,
        destinationLabel: nextRem > 0 ? '' : prev.destinationLabel,
        destinationAddress: nextRem > 0 ? '' : prev.destinationAddress,
        notes: '',
      }));
      setPlanFeedback({
        type: 'ok',
        text: L(
          `${code} (${qty} ad · ${zone}) aşağıdaki yükleme havuzuna eklendi.${
            nextRem > 0 ? ` Kalan bakiye: ${nextRem} adet.` : ' İş emrinin tamamı planlandı.'
          }`,
          `${code} (${qty} pcs · ${zone}) added to the loading pool below.${
            nextRem > 0 ? ` Remaining balance: ${nextRem} pcs.` : ' Entire work order planned.'
          }`,
        ),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'dispatchLots');
    } finally {
      setPlanSaving(false);
    }
  };

  const startEditLot = useCallback(
    (lot: DispatchLot) => {
      if (!canEdit || lot.status !== 'planlandi') return;
      if (!planningWorkOrders.some((w) => w.id === lot.workOrderId)) {
        setWoFilterMode('all');
      }
      setSelectedPlanWoId(lot.workOrderId);
      setEditingLotId(lot.id);
      lotDestPickedRef.current = true;
      setLotDestSuggestions([]);
      setShowAdvancedLotFields(true);
      setPlanFeedback(null);
      setLotForm({
        quantity: lot.quantity,
        routeZone: lot.routeZone || 'İstanbul Avrupa',
        destinationLabel: lot.destinationLabel || '',
        destinationAddress: lot.destinationAddress || '',
        avmWindowStart: lot.avmWindowStart || '09:00',
        avmWindowEnd: lot.avmWindowEnd || '18:00',
        requiresNightDelivery: Boolean(lot.requiresNightDelivery),
        installMinutes: lot.installMinutes || 30,
        notes: lot.notes || '',
      });
      window.setTimeout(() => {
        planFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 40);
    },
    [canEdit, planningWorkOrders],
  );

  const cancelEditLot = useCallback(() => {
    setEditingLotId(null);
    setPlanFeedback(null);
    setLotDestSuggestions([]);
    if (selectedPlanWo) {
      const prj = data.projects.find((p) => p.id === selectedPlanWo.projectId);
      const brand = data.brands.find(
        (b) => b.id === selectedPlanWo.brandId || b.name === selectedPlanWo.brandName,
      );
      const rem = Math.max(0, selectedPlanWoRemaining);
      const hasAvm =
        /avm|mall|zorlu|istinye|kanyon|akasya|emaar|cevahir|marmara|forum|ankamall|optimum/i.test(
          `${prj?.storeChain || ''} ${selectedPlanWo.projectTitle}`,
        );
      lotDestPickedRef.current = true;
      setLotForm({
        quantity: rem > 0 ? rem : 0,
        routeZone: inferZoneFromText(
          `${prj?.storeChain || ''} ${selectedPlanWo.projectTitle} ${brand?.city || ''}`,
        ),
        destinationLabel: '',
        destinationAddress: '',
        avmWindowStart: selectedPlanWo.shippingData?.carrier?.avmWindowStart || (hasAvm ? '22:00' : '09:00'),
        avmWindowEnd: selectedPlanWo.shippingData?.carrier?.avmWindowEnd || (hasAvm ? '06:00' : '18:00'),
        requiresNightDelivery:
          selectedPlanWo.shippingData?.carrier?.requiresNightDelivery ?? hasAvm,
        installMinutes: Math.max(20, Math.min(180, (rem || 1) * 15)),
        notes: '',
      });
    }
  }, [selectedPlanWo, selectedPlanWoRemaining, data.projects, data.brands]);

  const handleSaveEditedLot = async () => {
    if (!canEdit || !user || !selectedPlanWo || !editingLot) return;
    const qty = Math.round(Number(lotForm.quantity) || 0);
    const maxEditableQty = selectedPlanWoRemaining + editingLot.quantity;
    if (qty < 1 || qty > maxEditableQty) {
      setPlanFeedback({
        type: 'err',
        text: L(
          `Geçersiz miktar. Bu parti en fazla ${maxEditableQty} adet olarak güncellenebilir.`,
          `Invalid quantity. This lot can be updated up to ${maxEditableQty} units.`,
        ),
      });
      return;
    }
    const destLabel = (
      lotForm.destinationLabel.trim() ||
      editingLot.destinationLabel ||
      L(`${selectedPlanWo.brandName} Teslimat`, `${selectedPlanWo.brandName} Delivery`)
    ).slice(0, 160);
    const destAddr = (lotForm.destinationAddress.trim() || destLabel).slice(0, 240);
    const zone = (
      lotForm.routeZone.trim() ||
      inferZoneFromText(`${destLabel} ${destAddr}`) ||
      'İstanbul Avrupa'
    ).slice(0, 100);

    setPlanSaving(true);
    setPlanFeedback(null);
    try {
      const standType =
        selectedPlanWoProject?.standType || selectedPlanWo.standType || editingLot.standType || 'Gondol';
      const metrics = estimateStandLoadMetrics(standType, qty, selectedPlanWo);
      await updateDoc(doc(db, 'dispatchLots', editingLot.id), {
        quantity: qty,
        packageCount: metrics.packageCount,
        estimatedVolumeM3: metrics.volumeM3,
        estimatedWeightKg: metrics.weightKg,
        routeZone: zone,
        destinationLabel: destLabel,
        destinationAddress: destAddr,
        avmWindowStart: (lotForm.avmWindowStart || '09:00').slice(0, 16),
        avmWindowEnd: (lotForm.avmWindowEnd || '18:00').slice(0, 16),
        requiresNightDelivery: Boolean(lotForm.requiresNightDelivery),
        installMinutes: Math.max(0, Math.min(5000, Math.round(lotForm.installMinutes || 30))),
        notes: lotForm.notes.trim().slice(0, 500),
        updatedAt: serverTimestamp(),
      });

      const nextRem = maxEditableQty - qty;
      setEditingLotId(null);
      lotDestPickedRef.current = true;
      setLotForm((prev) => ({
        ...prev,
        quantity: nextRem > 0 ? nextRem : 0,
        destinationLabel: nextRem > 0 ? '' : prev.destinationLabel,
        destinationAddress: nextRem > 0 ? '' : prev.destinationAddress,
        notes: '',
      }));
      setPlanFeedback({
        type: 'ok',
        text: L(
          `${editingLot.code} (${qty} ad · ${zone} · ${destLabel}) güncellendi.`,
          `${editingLot.code} (${qty} pcs · ${zone} · ${destLabel}) updated.`,
        ),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `dispatchLots/${editingLot.id}`);
    } finally {
      setPlanSaving(false);
    }
  };

  // --- STAGE 1 ACTIONS ---
  const handleCreateDispatchLot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (editingLot) {
      await handleSaveEditedLot();
      return;
    }
    const qty = Math.round(Number(lotForm.quantity) || 0);
    await createDispatchLotDoc(qty);
  };

  const handleQuickFullLot = async () => {
    if (selectedPlanWoRemaining <= 0) return;
    setEditingLotId(null);
    await createDispatchLotDoc(selectedPlanWoRemaining);
  };

  const handleImportStoreAllocationsAsLots = async () => {
    if (!canEdit || !user || !selectedPlanWo) return;
    const allocs = selectedPlanWo.shippingData?.storeAllocations || [];
    if (allocs.length === 0 || selectedPlanWoRemaining <= 0) return;

    setPlanSaving(true);
    setPlanFeedback(null);
    try {
      const standType = selectedPlanWoProject?.standType || selectedPlanWo.standType || 'Gondol';
      const batch = writeBatch(db);
      let remLeft = selectedPlanWoRemaining;
      let createdCount = 0;
      const baseIndex = data.dispatchLots.filter(
        (l) => l.workOrderId === selectedPlanWo.id,
      ).length;
      const cleanWoSuffix = selectedPlanWo.code.replace(/[^a-zA-Z0-9]/g, '').slice(-4);

      for (const alloc of allocs) {
        if (remLeft <= 0) break;
        const qty = Math.min(remLeft, Math.max(1, alloc.quantity || 1));
        remLeft -= qty;
        createdCount += 1;
        const metrics = estimateStandLoadMetrics(standType, qty, selectedPlanWo);
        const zone = inferZoneFromText(`${alloc.city} ${alloc.address} ${alloc.storeName}`);
        const id = `lot_${Date.now()}_${createdCount}_${Math.random().toString(36).slice(2, 5)}`;
        batch.set(doc(db, 'dispatchLots', id), {
          code: `PRT-${cleanWoSuffix}-${baseIndex + createdCount}`,
          workOrderId: selectedPlanWo.id,
          workOrderCode: selectedPlanWo.code,
          projectId: selectedPlanWo.projectId,
          projectTitle: selectedPlanWo.projectTitle.slice(0, 160),
          ...(selectedPlanWo.brandId ? { brandId: selectedPlanWo.brandId } : {}),
          brandName: selectedPlanWo.brandName.slice(0, 120),
          standType: standType.slice(0, 80),
          quantity: qty,
          packageCount: metrics.packageCount,
          estimatedVolumeM3: metrics.volumeM3,
          estimatedWeightKg: metrics.weightKg,
          routeZone: zone,
          destinationLabel: alloc.storeName.slice(0, 160),
          destinationAddress: (alloc.address || `${alloc.storeName}, ${alloc.city}`).slice(0, 240),
          avmWindowStart: alloc.avmWindowStart || '22:00',
          avmWindowEnd: alloc.avmWindowEnd || '06:00',
          requiresNightDelivery: Boolean(alloc.requiresNightDelivery),
          installMinutes: Math.max(0, Math.min(5000, Math.round(alloc.installMinutes || 30))),
          status: 'planlandi',
          notes: L(
            `Kokpit mağaza dağılımından aktarıldı (${alloc.city})`,
            `Imported from cockpit store allocation (${alloc.city})`,
          ),
          clientUids: selectedPlanWo.clientUids || [],
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (createdCount > 0) {
        await batch.commit();
        setPlanFeedback({
          type: 'ok',
          text: L(
            `${createdCount} mağaza dağılımı otomatik sevkiyat partisi olarak havuza aktarıldı.`,
            `${createdCount} store allocations imported into the pool as dispatch lots.`,
          ),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'dispatchLots');
    } finally {
      setPlanSaving(false);
    }
  };

  const handleDeleteLot = async (lot: DispatchLot) => {
    if (!canEdit) return;
    if (lot.status !== 'planlandi' && !isAdmin) return;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'dispatchLots', lot.id));
      await batch.commit();
      if (editingLotId === lot.id) {
        setEditingLotId(null);
      }
      setSelectedLotIds((prev) => {
        if (!(lot.id in prev)) return prev;
        const next = { ...prev };
        delete next[lot.id];
        return next;
      });
      setPlanFeedback({
        type: 'ok',
        text: L(
          `${lot.code} (${lot.quantity} ad · ${lot.destinationLabel}) iptal edildi. ${lot.quantity} adet iş emri bakiyesine geri döndü.`,
          `${lot.code} (${lot.quantity} pcs · ${lot.destinationLabel}) canceled. ${lot.quantity} units returned to work order balance.`,
        ),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `dispatchLots/${lot.id}`);
    }
  };

  // --- STAGE 2: AVAILABLE LOTS NOT YET STAGED IN CURRENT ROUTE ---
  const stagedLotIdSet = useMemo(
    () => new Set(stops.map((s) => s.dispatchLotId).filter((id): id is string => Boolean(id))),
    [stops],
  );

  const unstagedPendingLots = useMemo(
    () => pendingLots.filter((l) => !stagedLotIdSet.has(l.id)),
    [pendingLots, stagedLotIdSet],
  );

  const groupedByRouteZone = useMemo(() => {
    const groups = new Map<string, DispatchLot[]>();
    for (const lot of unstagedPendingLots) {
      const arr = groups.get(lot.routeZone) || [];
      arr.push(lot);
      groups.set(lot.routeZone, arr);
    }
    return Array.from(groups.entries()).map(([zone, lots]) => {
      const uniqueWoCount = new Set(lots.map((l) => l.workOrderCode)).size;
      const totalStands = lots.reduce((s, l) => s + l.quantity, 0);
      const totalVol = lots.reduce((s, l) => s + l.estimatedVolumeM3, 0);
      const totalKg = lots.reduce((s, l) => s + l.estimatedWeightKg, 0);
      const fit = recommendBestFleetVehicle(totalVol, totalKg, data.vehicles);
      return {
        key: zone,
        label: zone,
        lots,
        uniqueWoCount,
        totalStands,
        totalVol,
        totalKg,
        fit,
      };
    });
  }, [unstagedPendingLots, data.vehicles]);

  const groupedByProduct = useMemo(() => {
    const groups = new Map<string, { label: string; subLabel: string; lots: DispatchLot[] }>();
    for (const lot of unstagedPendingLots) {
      const key =
        productGroupBy === 'stand_type' ? lot.standType : `${lot.workOrderId}::${lot.workOrderCode}`;
      const label =
        productGroupBy === 'stand_type'
          ? getLocalizedStandType(lot.standType, lang)
          : `${lot.workOrderCode} · ${lot.brandName}`;
      const brandCount = new Set(
        unstagedPendingLots.filter((x) => x.standType === lot.standType).map((x) => x.brandName),
      ).size;
      const subLabel =
        productGroupBy === 'stand_type'
          ? L(`${brandCount} Marka`, `${brandCount} Brands`)
          : lot.projectTitle;

      const cur = groups.get(key) || { label, subLabel, lots: [] };
      cur.lots.push(lot);
      groups.set(key, cur);
    }
    return Array.from(groups.entries()).map(([key, grp]) => {
      const totalStands = grp.lots.reduce((s, l) => s + l.quantity, 0);
      const totalVol = grp.lots.reduce((s, l) => s + l.estimatedVolumeM3, 0);
      const totalKg = grp.lots.reduce((s, l) => s + l.estimatedWeightKg, 0);
      const fit = recommendBestFleetVehicle(totalVol, totalKg, data.vehicles);
      return {
        key,
        label: grp.label,
        subLabel: grp.subLabel,
        lots: grp.lots,
        totalStands,
        totalVol,
        totalKg,
        fit,
      };
    });
  }, [unstagedPendingLots, productGroupBy, data.vehicles, lang, L]);

  const isLotChecked = (lotId: string) => selectedLotIds[lotId] !== false;

  const toggleLotSelection = (lotId: string) => {
    setSelectedLotIds((prev) => ({
      ...prev,
      [lotId]: prev[lotId] === false,
    }));
  };

  // Resolve coordinates for a list of DispatchLots and stage into route stops
  const stageDispatchLotsToRoute = async (
    lotsToStage: DispatchLot[],
    mode: LoadingMode,
    suggestedTitle: string,
    preferredVehicleId?: string,
  ) => {
    if (lotsToStage.length === 0) return;
    setStagingLotsBusy(true);
    setEngineError(null);
    setEngineNotice(null);

    try {
      const newStops: ShipmentRouteStop[] = [];
      let fallbackCount = 0;

      for (const lot of lotsToStage) {
        let lat = originCoords.lat + (Math.random() - 0.5) * 0.04;
        let lng = originCoords.lng + (Math.random() - 0.5) * 0.04;
        let placeId: string | undefined;
        let resolvedAddress = lot.destinationAddress;

        if (placesLib) {
          const candidates = [
            lot.destinationAddress,
            `${lot.destinationLabel}, ${lot.routeZone}`,
            `${lot.routeZone}, Türkiye`,
          ].filter((q) => q && q.trim().length >= 3);

          let matched = false;
          for (const qText of candidates) {
            try {
              const res = await placesLib.Place.searchByText({
                textQuery: qText,
                fields: ['displayName', 'formattedAddress', 'location', 'id'],
                maxResultCount: 1,
                language: lang,
                region: 'TR',
              });
              const place = res.places?.[0];
              if (place?.location) {
                lat = place.location.lat();
                lng = place.location.lng();
                placeId = place.id;
                if (qText === candidates[0] && place.formattedAddress) {
                  resolvedAddress = place.formattedAddress;
                }
                matched = true;
                break;
              }
            } catch (err) {
              checkQuotaError(err);
            }
          }
          if (!matched) fallbackCount += 1;
        } else {
          fallbackCount += 1;
        }

        newStops.push({
          id: `stp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sequence: stops.length + newStops.length + 1,
          dispatchLotId: lot.id,
          routeZone: lot.routeZone,
          workOrderId: lot.workOrderId,
          workOrderCode: lot.workOrderCode,
          brandName: lot.brandName,
          standType: lot.standType,
          placeName: `${lot.destinationLabel} (${lot.code})`,
          address: resolvedAddress,
          ...(placeId ? { placeId } : {}),
          lat,
          lng,
          standCount: lot.quantity,
          packageCount: lot.packageCount,
          weightKg: lot.estimatedWeightKg,
          volumeM3: lot.estimatedVolumeM3,
          avmWindowStart: lot.avmWindowStart,
          avmWindowEnd: lot.avmWindowEnd,
          requiresNightDelivery: lot.requiresNightDelivery,
          unloadInstallMinutes: lot.installMinutes || 30,
          status: 'bekliyor',
        });
      }

      const combinedStops = [...stops, ...newStops].map((s, idx) => ({
        ...s,
        sequence: idx + 1,
      }));
      setStops(combinedStops);
      setLoadingMode(mode);
      setComputedRoute(null);

      if (
        stops.length === 0 ||
        routeTitle === 'İstanbul AVM & Mağaza Dağıtım Turu' ||
        routeTitle === 'Istanbul Mall & Store Delivery Tour' ||
        !routeTitle.trim()
      ) {
        setRouteTitle(suggestedTitle);
      }

      const chosenVehicle = preferredVehicleId
        ? data.vehicles.find((v) => v.id === preferredVehicleId)
        : undefined;

      if (chosenVehicle) {
        setVehicleId(chosenVehicle.id);
        setVehicleType(chosenVehicle.vehicleType);
        setVehiclePlate(chosenVehicle.plate);
        if (chosenVehicle.assignedDriverName) setDriverName(chosenVehicle.assignedDriverName);
        if (chosenVehicle.assignedDriverPhone) setDriverPhone(chosenVehicle.assignedDriverPhone);
      } else if (!vehicleId && data.vehicles.length > 0) {
        const nextVol = combinedStops.reduce((s, x) => s + x.volumeM3, 0);
        const nextKg = combinedStops.reduce((s, x) => s + x.weightKg, 0);
        const fit = recommendBestFleetVehicle(nextVol, nextKg, data.vehicles);
        if (fit.vehicle) {
          setVehicleId(fit.vehicle.id);
          setVehicleType(fit.vehicle.vehicleType);
          setVehiclePlate(fit.vehicle.plate);
          if (fit.vehicle.assignedDriverName) setDriverName(fit.vehicle.assignedDriverName);
          if (fit.vehicle.assignedDriverPhone) setDriverPhone(fit.vehicle.assignedDriverPhone);
        } else {
          setVehicleType(fit.suggestedType);
        }
      }

      setEngineNotice(
        L(
          `${newStops.length} sevkiyat partisi araca yüklendi.${
            fallbackCount > 0
              ? ` (${fallbackCount} nokta yaklaşık bölge koordinatıyla eklendi.)`
              : ''
          } Google Maps rotası otomatik çiziliyor...`,
          `${newStops.length} dispatch lots loaded onto the vehicle.${
            fallbackCount > 0
              ? ` (${fallbackCount} points added using approximate zone coordinates.)`
              : ''
          } Calculating Google Maps route automatically...`,
        ),
      );
      pendingAutoOptimizeRef.current = true;
      setActiveStage('engine');
    } finally {
      setStagingLotsBusy(false);
    }
  };

  // Resolve factory coordinates dynamically via Places API when placesLib loads
  useEffect(() => {
    if (!placesLib || !originAddress.trim()) return;
    let cancelled = false;
    placesLib.Place.searchByText({
      textQuery: originAddress,
      fields: ['location', 'formattedAddress'],
      maxResultCount: 1,
      language: lang,
      region: 'TR',
    })
      .then((res) => {
        if (cancelled) return;
        const loc = res.places?.[0]?.location;
        if (loc) {
          setOriginCoords({ lat: loc.lat(), lng: loc.lng() });
        }
      })
      .catch((err) => {
        checkQuotaError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [placesLib, originAddress, lang]);

  // Handle incoming transfer draft from ShipmentOperationsModal
  const resolveAndAddStops = useCallback(
    async (wo: WorkOrder, allocations: StoreDeliveryAllocation[]) => {
      const prj = data.projects.find((p) => p.id === wo.projectId);
      const pl = wo.packingList || buildDefaultExportPackingList(wo, prj);
      const totalWoUnits = Math.max(1, wo.quantity || 1);
      const totalWoVol = pl.items.reduce(
        (s, it) =>
          s +
          ((it.lengthCm * it.widthCm * it.heightCm) / 1_000_000) * Math.max(1, it.packageCount),
        0,
      );
      const totalWoGrossKg = pl.items.reduce((s, it) => s + (it.grossWeightKg || 0), 0);

      const resolvedStops: ShipmentRouteStop[] = [];
      let unresolvedCount = 0;

      for (const alloc of allocations) {
        const queryText =
          alloc.address && alloc.address.length > 4
            ? `${alloc.address}, ${alloc.city || 'Türkiye'}`
            : `${alloc.storeName}, ${alloc.city || 'Türkiye'}`;

        let lat: number | null = null;
        let lng: number | null = null;
        let placeId: string | undefined;
        let resolvedAddress = queryText;

        if (placesLib) {
          try {
            const res = await placesLib.Place.searchByText({
              textQuery: queryText,
              fields: ['displayName', 'formattedAddress', 'location', 'id'],
              maxResultCount: 1,
              language: lang,
              region: 'TR',
            });
            const place = res.places?.[0];
            if (place?.location) {
              lat = place.location.lat();
              lng = place.location.lng();
              placeId = place.id;
              resolvedAddress = place.formattedAddress || queryText;
            }
          } catch (err) {
            checkQuotaError(err);
          }
        }

        if (lat === null || lng === null) {
          unresolvedCount += 1;
          continue;
        }

        const ratio = Math.min(1, Math.max(0.05, (alloc.quantity || 1) / totalWoUnits));
        resolvedStops.push({
          id: `stp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          sequence: stops.length + resolvedStops.length + 1,
          workOrderId: wo.id,
          workOrderCode: wo.code,
          brandName: wo.brandName,
          standType: prj?.standType || wo.standType || 'Gondol',
          routeZone: inferZoneFromText(`${alloc.city} ${alloc.address}`),
          placeName: alloc.storeName,
          address: resolvedAddress,
          placeId,
          lat,
          lng,
          standCount: alloc.quantity,
          packageCount: alloc.packageCount,
          weightKg: Math.round(totalWoGrossKg * ratio * 10) / 10,
          volumeM3: Math.round(totalWoVol * ratio * 100) / 100,
          avmWindowStart: alloc.avmWindowStart,
          avmWindowEnd: alloc.avmWindowEnd,
          requiresNightDelivery: alloc.requiresNightDelivery,
          unloadInstallMinutes: alloc.installMinutes || 30,
          status: 'bekliyor',
        });
      }

      if (resolvedStops.length > 0) {
        setStops((prev) =>
          [...prev, ...resolvedStops].map((s, idx) => ({ ...s, sequence: idx + 1 })),
        );
        setRouteTitle(
          L(
            `${wo.brandName} · ${wo.projectTitle} Sevkiyat Rotası`,
            `${wo.brandName} · ${wo.projectTitle} Dispatch Route`,
          ),
        );
        setEngineNotice(
          L(
            `${resolvedStops.length} mağaza durağı rotaya eklendi.${
              unresolvedCount > 0
                ? ` (${unresolvedCount} adres Places aramasında bulunamadı, yukarıdan manuel ekleyebilirsiniz.)`
                : ''
            }`,
            `${resolvedStops.length} store stops added to the route.${
              unresolvedCount > 0
                ? ` (${unresolvedCount} addresses could not be geocoded; you can add them manually above.)`
                : ''
            }`,
          ),
        );
      } else {
        setEngineError(
          L(
            'Aktarılan mağaza adresleri haritada çözümlenemedi. Lütfen aşağıdaki AVM/Mağaza aramasından durağı seçerek ekleyin.',
            'Transferred store addresses could not be resolved on the map. Please search and add stops below.',
          ),
        );
      }
    },
    [data.projects, placesLib, stops.length, lang, L],
  );

  useEffect(() => {
    if (transferDraft && placesLib) {
      setActiveStage('engine');
      void resolveAndAddStops(transferDraft.workOrder, transferDraft.allocations);
      onConsumeTransferDraft?.();
    }
  }, [transferDraft, placesLib, resolveAndAddStops, onConsumeTransferDraft]);

  // Debounced Places Autocomplete (New)
  useEffect(() => {
    if (!placesLib || searchInput.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      setSearchingPlaces(true);
      try {
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const res = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: searchInput.trim(),
          sessionToken: sessionTokenRef.current,
          includedRegionCodes: ['tr'],
          language: lang,
        });
        setSuggestions(res.suggestions || []);
      } catch (err) {
        checkQuotaError(err);
        setSuggestions([]);
      } finally {
        setSearchingPlaces(false);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [placesLib, searchInput, lang]);

  const handleSelectSuggestion = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    const prediction = suggestion.placePrediction;
    if (!prediction) return;
    try {
      const place = prediction.toPlace();
      await place.fetchFields({ fields: ['displayName', 'formattedAddress', 'location', 'id'] });
      sessionTokenRef.current = null;
      if (!place.location) {
        setEngineError(
          L(
            'Seçilen lokasyonun koordinat bilgisi alınamadı.',
            'Could not retrieve coordinates for the selected location.',
          ),
        );
        return;
      }
      const label =
        place.displayName ||
        prediction.mainText?.text ||
        L('AVM / Mağaza Durağı', 'Mall / Store Stop');
      const isAvm = /avm|mall|center|forum|optimum|kanyon|akasya|emaar|istinye|cevahir/i.test(
        label,
      );
      const newStop: ShipmentRouteStop = {
        id: `stp_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        sequence: stops.length + 1,
        placeName: label,
        address: place.formattedAddress || label,
        placeId: place.id,
        lat: place.location.lat(),
        lng: place.location.lng(),
        standCount: 4,
        packageCount: 2,
        weightKg: 180,
        volumeM3: 1.6,
        avmWindowStart: isAvm ? '22:00' : '09:00',
        avmWindowEnd: isAvm ? '06:00' : '18:00',
        requiresNightDelivery: isAvm,
        unloadInstallMinutes: 35,
        status: 'bekliyor',
      };
      setStops((prev) => [...prev, newStop]);
      setSearchInput('');
      setSuggestions([]);
      setEngineError(null);
    } catch (err) {
      checkQuotaError(err);
      setEngineError(
        L('Yer detayı getirilirken hata oluştu.', 'Failed to fetch place details.'),
      );
    }
  };

  const handleImportWorkOrder = async () => {
    const wo = data.workOrders.find((w) => w.id === importWorkOrderId);
    if (!wo) return;
    const prj = data.projects.find((p) => p.id === wo.projectId);
    const brand = data.brands.find((b) => b.id === wo.brandId || b.name === wo.brandName);
    const allocs: StoreDeliveryAllocation[] =
      wo.shippingData?.storeAllocations && wo.shippingData.storeAllocations.length > 0
        ? wo.shippingData.storeAllocations
        : [
            {
              id: 'imp_1',
              storeName:
                prj?.storeChain ||
                L(`${wo.brandName} Teslimat`, `${wo.brandName} Delivery`),
              city: brand?.city || 'İstanbul',
              address: prj?.storeChain || `${wo.brandName}, İstanbul`,
              quantity: wo.quantity,
              packageCount: Math.max(1, Math.ceil(wo.quantity / 2)),
              status: 'hazirlaniyor',
              avmWindowStart: '22:00',
              avmWindowEnd: '06:00',
              requiresNightDelivery: /avm|mall|zorlu|istinye|kanyon|akasya|emaar/i.test(
                `${prj?.storeChain || ''} ${wo.projectTitle}`,
              ),
              installMinutes: Math.max(20, wo.quantity * 12),
            },
          ];
    await resolveAndAddStops(wo, allocs);
    setImportWorkOrderId('');
  };

  const totalLoad = useMemo(() => {
    return stops.reduce(
      (acc, st) => ({
        stands: acc.stands + (Number(st.standCount) || 0),
        packages: acc.packages + (Number(st.packageCount) || 0),
        weightKg: acc.weightKg + (Number(st.weightKg) || 0),
        volumeM3: acc.volumeM3 + (Number(st.volumeM3) || 0),
        installMinutes: acc.installMinutes + (Number(st.unloadInstallMinutes) || 0),
      }),
      { stands: 0, packages: 0, weightKg: 0, volumeM3: 0, installMinutes: 0 },
    );
  }, [stops]);

  const vehicleProfile = VEHICLE_PROFILES[vehicleType];
  const volumeUtilPct = Math.round((totalLoad.volumeM3 / vehicleProfile.maxVolumeM3) * 100);
  const weightUtilPct = Math.round((totalLoad.weightKg / vehicleProfile.maxWeightKg) * 100);
  const isOverCapacity = volumeUtilPct > 100 || weightUtilPct > 100;

  const smartFleetRecommendation = useMemo(
    () => recommendBestFleetVehicle(totalLoad.volumeM3, totalLoad.weightKg, data.vehicles),
    [totalLoad.volumeM3, totalLoad.weightKg, data.vehicles],
  );

  // Core Route Optimization Calculation (Google Maps Routes API)
  const handleOptimizeRoute = async (goalOverride?: RouteOptimizationGoal) => {
    const goal = goalOverride || optimizationGoal;
    if (!routesLib) {
      setEngineError(
        L(
          'Google Maps Rota kütüphanesi henüz hazır değil. Lütfen birkaç saniye bekleyin.',
          'Google Maps Routes library is not ready yet. Please wait a few seconds.',
        ),
      );
      return;
    }
    if (stops.length === 0) {
      setEngineError(
        L(
          'Rota hesaplamak için en az 1 mağaza / AVM durağı ekleyin.',
          'Add at least 1 store / mall stop to calculate a route.',
        ),
      );
      return;
    }

    setCalculating(true);
    setEngineError(null);
    setEngineNotice(null);

    try {
      const originPoint = {
        location: { lat: originCoords.lat, lng: originCoords.lng },
        vehicleStopover: true,
      };

      let workingStops = [...stops];
      if (goal === 'avm_time_window' && workingStops.length >= 2) {
        const depHour = new Date(departureTimeIso).getHours();
        const isNightDep = depHour >= 20 || depHour < 6;
        workingStops.sort((a, b) => {
          if (a.requiresNightDelivery !== b.requiresNightDelivery) {
            return isNightDep
              ? Number(b.requiresNightDelivery) - Number(a.requiresNightDelivery)
              : Number(a.requiresNightDelivery) - Number(b.requiresNightDelivery);
          }
          return parseTimeToMinutes(a.avmWindowStart) - parseTimeToMinutes(b.avmWindowStart);
        });
      }

      const useIntermediatesForAll = returnToFactory && workingStops.length >= 1;
      const canOptimizeOrder =
        goal !== 'avm_time_window' &&
        ((useIntermediatesForAll && workingStops.length >= 2) ||
          (!useIntermediatesForAll && workingStops.length >= 3));

      const intermediates: google.maps.routes.Waypoint[] | undefined = useIntermediatesForAll
        ? workingStops.map((s) => ({
            location: { lat: s.lat, lng: s.lng },
            vehicleStopover: true,
          }))
        : workingStops.length >= 2
          ? workingStops.slice(0, -1).map((s) => ({
              location: { lat: s.lat, lng: s.lng },
              vehicleStopover: true,
            }))
          : undefined;

      const destination: google.maps.routes.Waypoint = useIntermediatesForAll
        ? originPoint
        : {
            location: {
              lat: workingStops[workingStops.length - 1].lat,
              lng: workingStops[workingStops.length - 1].lng,
            },
            vehicleStopover: true,
          };

      const depDate = new Date(departureTimeIso);
      const validDepDate = Number.isNaN(depDate.getTime()) ? new Date() : depDate;

      const req: google.maps.routes.ComputeRoutesRequest = {
        origin: originPoint,
        destination,
        ...(intermediates && intermediates.length > 0 ? { intermediates } : {}),
        travelMode: 'DRIVING',
        routingPreference: 'TRAFFIC_AWARE',
        ...(validDepDate.getTime() > Date.now() + 60_000 ? { departureTime: validDepDate } : {}),
        optimizeWaypointOrder: canOptimizeOrder,
        ...(goal === 'fuel_eco' && !intermediates
          ? { requestedReferenceRoutes: ['FUEL_EFFICIENT'] }
          : {}),
        routeModifiers: {
          avoidTolls: avoidTolls || goal === 'fuel_eco',
          avoidHighways,
        },
        language: lang,
        region: 'TR',
        internalUsageAttributionIds: GMP_ATTRIBUTION_IDS,
        fields: [
          'distanceMeters',
          'durationMillis',
          'staticDurationMillis',
          'path',
          'legs',
          'optimizedIntermediateWaypointIndices',
          'viewport',
          'warnings',
          'routeLabels',
        ],
      };

      const { routes } = await routesLib.Route.computeRoutes(req);
      const route =
        (goal === 'fuel_eco' &&
          routes?.find((r) => r.routeLabels?.includes('FUEL_EFFICIENT'))) ||
        routes?.[0];

      if (!route) {
        setEngineError(
          L(
            'Seçilen duraklar arasında sürüş rotası bulunamadı.',
            'No driving route found between the selected stops.',
          ),
        );
        return;
      }

      const optIndices = route.optimizedIntermediateWaypointIndices;
      if (canOptimizeOrder && optIndices && optIndices.length > 0) {
        if (useIntermediatesForAll) {
          workingStops = optIndices.map((idx) => workingStops[idx]).filter(Boolean);
        } else {
          const tail = workingStops[workingStops.length - 1];
          const reorderedHead = optIndices
            .map((idx) => workingStops[idx])
            .filter(Boolean);
          workingStops = [...reorderedHead, tail];
        }
      }

      const legs = route.legs || [];
      let cursorMs = validDepDate.getTime();
      let outsideWindowCount = 0;

      const updatedStops: ShipmentRouteStop[] = workingStops.map((st, idx) => {
        const leg = legs[idx];
        const legMeters = leg?.distanceMeters || 0;
        const legMs = leg?.durationMillis || leg?.staticDurationMillis || 0;
        const legMin = Math.max(1, Math.round(legMs / 60_000));
        cursorMs += legMin * 60_000;
        const eta = new Date(cursorMs);
        const insideWindow = isTimeInWindow(eta, st.avmWindowStart, st.avmWindowEnd);
        if (!insideWindow) outsideWindowCount += 1;
        const etd = new Date(cursorMs + (st.unloadInstallMinutes || 30) * 60_000);
        cursorMs = etd.getTime();

        const { windowWarning: _removedWarn, ...restStop } = st;
        return sanitizeStopForFirestore({
          ...restStop,
          sequence: idx + 1,
          legDistanceKm: Math.round((legMeters / 1000) * 10) / 10,
          legDurationMin: legMin,
          etaIso: eta.toISOString(),
          etdIso: etd.toISOString(),
          ...(insideWindow
            ? {}
            : {
                windowWarning: L(
                  `Varış (${formatClock(eta.toISOString(), lang)}) mal kabul penceresi (${st.avmWindowStart}–${st.avmWindowEnd}) dışında!`,
                  `ETA (${formatClock(eta.toISOString(), lang)}) is outside receiving window (${st.avmWindowStart}–${st.avmWindowEnd})!`,
                ),
              }),
        });
      });

      const distKm = Math.round(((route.distanceMeters || 0) / 1000) * 10) / 10;
      const driveMin = Math.round(
        (route.durationMillis || route.staticDurationMillis || 0) / 60_000,
      );

      const payloadTons = totalLoad.weightKg / 1000;
      const ecoFactor = goal === 'fuel_eco' ? 0.92 : avoidHighways ? 1.04 : 1.0;
      const litersPer100Km =
        (vehicleProfile.baseLitersPer100Km +
          payloadTons * vehicleProfile.loadPenaltyPerTonLiters) *
        ecoFactor;
      const fuelLiters = Math.round(((distKm * litersPer100Km) / 100) * 10) / 10;
      const fuelCost = Math.round(fuelLiters * Math.max(1, fuelPricePerLiter));
      const co2Kg = Math.round(fuelLiters * vehicleProfile.co2KgPerLiter * 10) / 10;
      const tollEstimate = avoidTolls || goal === 'fuel_eco' ? 0 : Math.round(distKm * 2.1);

      setStops(updatedStops);
      setComputedRoute(route);
      setTotalDistanceKm(distKm);
      setTotalDriveMinutes(driveMin);
      setEstimatedFuelLiters(fuelLiters);
      setEstimatedFuelCostTry(fuelCost);
      setEstimatedCo2Kg(co2Kg);
      setEstimatedTollsTry(tollEstimate);

      if (outsideWindowCount > 0) {
        setEngineNotice(
          L(
            `Rota optimize edildi (${distKm} km · ${driveMin} dk sürüş). Dikkat: ${outsideWindowCount} durak AVM mal kabul saati dışında kalıyor — çıkış saatini kaydırabilirsiniz.`,
            `Route optimized (${distKm} km · ${driveMin} min drive). Notice: ${outsideWindowCount} stops fall outside mall receiving hours — you can adjust the departure time.`,
          ),
        );
      } else {
        setEngineNotice(
          L(
            `Rota başarıyla optimize edildi: ${distKm} km · ${driveMin} dk sürüş · ${fuelLiters} L yakıt (${formatCurrency(fuelCost)}). Tüm AVM kabul saatleri uyumlu!`,
            `Route optimized successfully: ${distKm} km · ${driveMin} min drive · ${fuelLiters} L fuel (${formatCurrency(fuelCost)}). All mall receiving windows match!`,
          ),
        );
      }
    } catch (err) {
      checkQuotaError(err);
      console.error('Compute routes failed:', err);
      setEngineError(
        L(
          'Google Maps rota hesaplaması başarısız oldu. Adresleri kontrol edip tekrar deneyin.',
          'Google Maps route calculation failed. Please verify the addresses and try again.',
        ),
      );
    } finally {
      setCalculating(false);
    }
  };

  const resetRouteDraftFields = () => {
    setSelectedRouteId(null);
    setRouteCode(`RTA-${String(Date.now()).slice(-4)}`);
    setRouteTitle('');
    setOriginAddress(factoryAddressDefault);
    setVehicleId('');
    setVehicleType('kamyonet_3_5t');
    setVehiclePlate('');
    setDriverName('');
    setDriverPhone('');
    setAvoidTolls(false);
    setAvoidHighways(false);
    setReturnToFactory(false);
    setSearchInput('');
    setSuggestions([]);
    setImportWorkOrderId('');
    setStops([]);
    setSelectedPinStopId(null);
    setComputedRoute(null);
    setTotalDistanceKm(0);
    setTotalDriveMinutes(0);
    setEstimatedFuelLiters(0);
    setEstimatedFuelCostTry(0);
    setEstimatedCo2Kg(0);
    setEstimatedTollsTry(0);
    if (!gpsBroadcastActive) {
      setLiveGps(null);
    }
  };

  const handleSaveRouteCloud = async () => {
    if (!user || stops.length === 0) return;
    setSaving(true);
    setEngineError(null);
    try {
      const id = selectedRouteId || `rt_${Date.now()}`;
      const existing = data.shipmentRoutes.find((r) => r.id === id);
      const rawCode = routeCode.trim();
      const cleanCode = (
        rawCode.length >= 2 ? rawCode : `RTA-${String(Date.now()).slice(-4)}`
      ).slice(0, 40);
      const rawTitle = routeTitle.trim();
      const cleanTitle = (
        rawTitle.length >= 2 ? rawTitle : L('Sevkiyat Rotası', 'Dispatch Route')
      ).slice(0, 160);
      const rawOrigin = originAddress.trim();
      const cleanOrigin = (
        rawOrigin.length >= 2 ? rawOrigin : DEFAULT_FACTORY_ADDRESS
      ).slice(0, 240);
      const rawDep = (departureTimeIso || new Date().toISOString().slice(0, 16)).trim();
      const cleanDepartureIso = (
        rawDep.length >= 4 ? rawDep : new Date().toISOString().slice(0, 16)
      ).slice(0, 40);

      const routeStatus = existing?.status || (gpsBroadcastActive ? 'yolda' : 'planlandi');

      const workOrderIds = Array.from(
        new Set(stops.map((s) => s.workOrderId).filter((v): v is string => Boolean(v))),
      ).slice(0, 30);
      const dispatchLotIds = Array.from(
        new Set(stops.map((s) => s.dispatchLotId).filter((v): v is string => Boolean(v))),
      ).slice(0, 50);
      const clientUids = Array.from(
        new Set(
          workOrderIds.flatMap(
            (woId) => data.workOrders.find((w) => w.id === woId)?.clientUids || [],
          ),
        ),
      ).slice(0, 20);

      const cleanStops = stops.slice(0, 30).map(sanitizeStopForFirestore);
      const safeNum = (v: number) => (Number.isFinite(v) && v >= 0 ? v : 0);
      const resolvedVeh = resolveVehicleForRoute({ vehicleId, vehiclePlate }, data.vehicles);
      const effectiveVehicleId = (resolvedVeh?.id || vehicleId).slice(0, 128);
      const effectiveVehiclePlate = (resolvedVeh?.plate || vehiclePlate.trim()).slice(0, 40);

      const mutablePayload = {
        title: cleanTitle,
        originAddress: cleanOrigin,
        originLat: Number.isFinite(originCoords.lat) ? originCoords.lat : 41.045,
        originLng: Number.isFinite(originCoords.lng) ? originCoords.lng : 28.665,
        loadingMode,
        dispatchLotIds,
        vehicleType,
        vehicleId: effectiveVehicleId,
        vehiclePlate: effectiveVehiclePlate,
        driverName: driverName.trim().slice(0, 100),
        driverPhone: driverPhone.trim().slice(0, 40),
        optimizationGoal,
        departureTimeIso: cleanDepartureIso,
        fuelPricePerLiter: safeNum(Number(fuelPricePerLiter) || 44.5),
        avoidTolls: Boolean(avoidTolls),
        avoidHighways: Boolean(avoidHighways),
        status: routeStatus,
        stops: cleanStops,
        totalDistanceKm: safeNum(totalDistanceKm),
        totalDriveMinutes: safeNum(totalDriveMinutes),
        estimatedFuelLiters: safeNum(estimatedFuelLiters),
        estimatedFuelCostTry: safeNum(estimatedFuelCostTry),
        estimatedCo2Kg: safeNum(estimatedCo2Kg),
        estimatedTollsTry: safeNum(estimatedTollsTry),
        totalLoadVolumeM3: safeNum(Math.round(totalLoad.volumeM3 * 100) / 100),
        totalLoadWeightKg: safeNum(Math.round(totalLoad.weightKg * 10) / 10),
        workOrderIds,
        clientUids,
        ...(liveGps
          ? {
              liveGps: sanitizeLiveGpsForFirestore(liveGps),
              lastGpsAtIso: new Date().toISOString(),
            }
          : {}),
        updatedAt: serverTimestamp(),
      };

      const batch = writeBatch(db);
      if (existing) {
        batch.update(doc(db, 'shipmentRoutes', id), mutablePayload);
      } else {
        batch.set(doc(db, 'shipmentRoutes', id), {
          code: cleanCode,
          ...mutablePayload,
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }

      const existingLotIds = existing?.dispatchLotIds || [];
      const syncedLotStatus =
        routeStatus === 'tamamlandi'
          ? 'teslim_edildi'
          : routeStatus === 'yolda'
            ? 'yolda'
            : 'araca_yuklendi';

      for (const lotId of dispatchLotIds) {
        if (!data.dispatchLots.some((l) => l.id === lotId)) continue;
        batch.update(doc(db, 'dispatchLots', lotId), {
          status: syncedLotStatus,
          routeId: id,
          routeCode: existing?.code || cleanCode,
          vehicleId: effectiveVehicleId,
          vehiclePlate: effectiveVehiclePlate,
          updatedAt: serverTimestamp(),
        });
      }

      for (const prevLotId of existingLotIds) {
        if (dispatchLotIds.includes(prevLotId)) continue;
        if (!data.dispatchLots.some((l) => l.id === prevLotId)) continue;
        batch.update(doc(db, 'dispatchLots', prevLotId), {
          status: 'planlandi',
          routeId: '',
          routeCode: '',
          vehicleId: '',
          vehiclePlate: '',
          updatedAt: serverTimestamp(),
        });
      }

      if (resolvedVeh) {
        if (routeStatus === 'yolda' && resolvedVeh.status === 'musait') {
          batch.update(doc(db, 'vehicles', resolvedVeh.id), {
            status: 'seferde',
            updatedAt: serverTimestamp(),
          });
        } else if (
          routeStatus === 'tamamlandi' &&
          resolvedVeh.status === 'seferde' &&
          !isVehicleActiveOnRoad(
            resolvedVeh,
            data.shipmentRoutes,
            data.dispatchLots.filter((l) => !dispatchLotIds.includes(l.id)),
            id,
          )
        ) {
          batch.update(doc(db, 'vehicles', resolvedVeh.id), {
            status: 'musait',
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();

      if (routeStatus !== 'planlandi' && dispatchLotIds.length > 0) {
        const savedLotMap = new Map<string, DispatchLotStatus>();
        for (const lotId of dispatchLotIds) {
          savedLotMap.set(lotId, syncedLotStatus);
        }
        await syncWorkOrdersFromShippingLots(savedLotMap, workOrderIds, routeStatus === 'yolda');
      }

      resetRouteDraftFields();
      setSavedNotice(true);
      setEngineNotice(
        L(
          `"${cleanTitle}" (${existing?.code || cleanCode}) kaydedildi. Sağdaki Kayıtlı Sevkiyat Rotaları listesinden takip edebilir veya yeni rota oluşturabilirsiniz.`,
          `"${cleanTitle}" (${existing?.code || cleanCode}) saved. You can track it from the Saved Dispatch Routes table on the right or create a new route.`,
        ),
      );
      setTimeout(() => setSavedNotice(false), 3000);
    } catch (err) {
      setEngineError(
        L(
          `Rota kaydedilemedi: ${err instanceof Error ? err.message : 'Bilinmeyen hata'}`,
          `Failed to save route: ${err instanceof Error ? err.message : 'Unknown error'}`,
        ),
      );
      handleFirestoreError(err, OperationType.WRITE, 'shipmentRoutes');
    } finally {
      setSaving(false);
    }
  };

  // Sync linked WorkOrders & Projects in best-effort mode so closed WOs never block route/vehicle updates
  const syncWorkOrdersFromShippingLots = async (
    updatedLotStatuses: Map<string, DispatchLotStatus>,
    touchedWorkOrderIds: string[],
    markInProgressIfPending: boolean,
  ) => {
    const uniqueWoIds = Array.from(new Set(touchedWorkOrderIds.filter(Boolean)));
    const updatedWoSnapshots = new Map<string, WorkOrder>();
    const touchedProjectIds = new Set<string>();

    for (const woId of uniqueWoIds) {
      const wo = data.workOrders.find((w) => w.id === woId);
      if (!wo) continue;
      if (wo.projectId) touchedProjectIds.add(wo.projectId);
      if (wo.currentStation === 'tamamlandi') continue;

      const woLots = data.dispatchLots.filter((l) => l.workOrderId === wo.id);
      if (woLots.length === 0) continue;

      const totalAllocated = woLots.reduce((sum, l) => sum + (l.quantity || 0), 0);
      const allDelivered =
        totalAllocated >= wo.quantity &&
        woLots.every((l) => (updatedLotStatuses.get(l.id) ?? l.status) === 'teslim_edildi');

      const curProgress = getWorkOrderStationProgress(wo);
      let nextStepStatus: StationStepStatus | null = null;

      if (allDelivered && curProgress.sevkiyat !== 'tamamlandi') {
        nextStepStatus = 'tamamlandi';
      } else if (
        markInProgressIfPending &&
        (curProgress.sevkiyat === 'bekliyor' || curProgress.sevkiyat === 'pasif')
      ) {
        nextStepStatus = 'islemde';
      }

      if (!nextStepStatus) continue;

      const nextProgress = { ...curProgress, sevkiyat: nextStepStatus };
      if (
        nextStepStatus === 'tamamlandi' &&
        (nextProgress.kalite === 'bekliyor' ||
          nextProgress.kalite === 'islemde' ||
          nextProgress.kalite === 'sorun_var')
      ) {
        nextProgress.kalite = 'tamamlandi';
      }
      const agg = deriveWorkOrderAggregate(nextProgress);

      try {
        await updateDoc(doc(db, 'workOrders', wo.id), {
          stationProgress: nextProgress,
          currentStation: agg.currentStation,
          stationStatus: agg.stationStatus,
          completedStations: agg.completedStations,
          updatedAt: serverTimestamp(),
        });
        updatedWoSnapshots.set(wo.id, {
          ...wo,
          stationProgress: nextProgress,
          currentStation: agg.currentStation,
          stationStatus: agg.stationStatus,
          completedStations: agg.completedStations,
        });
      } catch {
        // Best-effort workOrder sync
      }
    }

    for (const projectId of touchedProjectIds) {
      const project = data.projects.find((p) => p.id === projectId);
      if (!project) continue;
      const siblingWos = data.workOrders
        .map((item) => updatedWoSnapshots.get(item.id) || item)
        .filter((item) => item.projectId === projectId);
      const nextStage = deriveProjectStageFromWorkOrders(
        project,
        siblingWos,
        data.dispatchLots,
        updatedLotStatuses,
      );
      if (nextStage !== normalizeProjectStage(project.stage)) {
        try {
          await updateDoc(doc(db, 'projects', projectId), {
            stage: nextStage,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Best-effort project stage sync
        }
      }
    }
  };

  const handleCompleteAllStops = async (rt: ShipmentRoute) => {
    if (!canEdit) return;
    setRouteActionBusyId(rt.id);
    setEngineError(null);
    try {
      const draft = bulkDeliveryDrafts[rt.id];
      const nowIso = new Date().toISOString();
      const actorName = profile?.displayName || user?.email || 'Sevkiyat';
      const nextStops: ShipmentRouteStop[] = rt.stops.map((st) => {
        if (st.status === 'teslim_edildi') return sanitizeStopForFirestore(st);
        return sanitizeStopForFirestore({
          ...st,
          status: 'teslim_edildi',
          deliveredAtIso: st.deliveredAtIso || nowIso,
          deliveredByName: st.deliveredByName || actorName,
          ...(draft?.receiverName?.trim()
            ? { receiverName: draft.receiverName.trim().slice(0, 120) }
            : st.receiverName
              ? { receiverName: st.receiverName }
              : {}),
          ...(draft?.deliveryNote?.trim()
            ? { deliveryNote: draft.deliveryNote.trim().slice(0, 300) }
            : st.deliveryNote
              ? { deliveryNote: st.deliveryNote }
              : {}),
        });
      });

      const batch = writeBatch(db);
      batch.update(doc(db, 'shipmentRoutes', rt.id), {
        status: 'tamamlandi',
        stops: nextStops,
        updatedAt: serverTimestamp(),
      });

      const updatedLotMap = new Map<string, DispatchLotStatus>();
      const lotIds = Array.from(
        new Set([
          ...(rt.dispatchLotIds || []),
          ...rt.stops.map((s) => s.dispatchLotId).filter((v): v is string => Boolean(v)),
        ]),
      );
      for (const lotId of lotIds) {
        if (!data.dispatchLots.some((l) => l.id === lotId)) continue;
        batch.update(doc(db, 'dispatchLots', lotId), {
          status: 'teslim_edildi',
          updatedAt: serverTimestamp(),
        });
        updatedLotMap.set(lotId, 'teslim_edildi');
      }

      const routeVehicle = resolveVehicleForRoute(rt, data.vehicles);
      const otherActive =
        routeVehicle &&
        isVehicleActiveOnRoad(
          routeVehicle,
          data.shipmentRoutes,
          data.dispatchLots.filter((l) => !lotIds.includes(l.id)),
          rt.id,
        );
      const releasedVehicle = Boolean(routeVehicle && !otherActive && routeVehicle.status === 'seferde');
      if (routeVehicle && !otherActive) {
        batch.update(doc(db, 'vehicles', routeVehicle.id), {
          status: 'musait',
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();

      if (selectedRouteId === rt.id) {
        setStops(nextStops);
      }
      setBulkDeliveryDrafts((prev) => {
        const next = { ...prev };
        delete next[rt.id];
        return next;
      });

      const touchedWos = [
        ...(rt.workOrderIds || []),
        ...rt.stops.map((s) => s.workOrderId).filter((v): v is string => Boolean(v)),
      ];
      await syncWorkOrdersFromShippingLots(updatedLotMap, touchedWos, true);

      setEngineNotice(
        L(
          `${rt.code} rotasının tüm durakları teslim edildi.${
            releasedVehicle && routeVehicle?.plate
              ? ` ${routeVehicle.plate} plakalı araç otomatik olarak Müsait durumuna geçti.`
              : ''
          }`,
          `All stops for route ${rt.code} have been delivered.${
            releasedVehicle && routeVehicle?.plate
              ? ` Vehicle ${routeVehicle.plate} automatically became Available.`
              : ''
          }`,
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `shipmentRoutes/${rt.id}`);
    } finally {
      setRouteActionBusyId(null);
    }
  };

  const handleMarkStopDelivered = async (rt: ShipmentRoute, stopId: string) => {
    if (!canEdit) return;
    setRouteActionBusyId(rt.id);
    setEngineError(null);
    try {
      const draftKey = `${rt.id}::${stopId}`;
      const draft = stopDeliveryDrafts[draftKey];
      const nowIso = new Date().toISOString();
      const actorName = profile?.displayName || user?.email || 'Sevkiyat';
      const targetStop = rt.stops.find((s) => s.id === stopId);

      const nextStops: ShipmentRouteStop[] = rt.stops.map((st) => {
        if (st.id !== stopId) {
          return sanitizeStopForFirestore(
            rt.status === 'planlandi' && st.status === 'bekliyor'
              ? { ...st, status: 'yolda' }
              : st,
          );
        }
        return sanitizeStopForFirestore({
          ...st,
          status: 'teslim_edildi',
          deliveredAtIso: nowIso,
          deliveredByName: actorName,
          ...(draft?.receiverName?.trim()
            ? { receiverName: draft.receiverName.trim().slice(0, 120) }
            : {}),
          ...(draft?.deliveryNote?.trim()
            ? { deliveryNote: draft.deliveryNote.trim().slice(0, 300) }
            : {}),
        });
      });

      const allDone = nextStops.every((s) => s.status === 'teslim_edildi');
      const nextRouteStatus: ShipmentRoute['status'] = allDone ? 'tamamlandi' : 'yolda';

      const batch = writeBatch(db);
      batch.update(doc(db, 'shipmentRoutes', rt.id), {
        status: nextRouteStatus,
        stops: nextStops,
        updatedAt: serverTimestamp(),
      });

      const updatedLotMap = new Map<string, DispatchLotStatus>();
      if (targetStop?.dispatchLotId && data.dispatchLots.some((l) => l.id === targetStop.dispatchLotId)) {
        batch.update(doc(db, 'dispatchLots', targetStop.dispatchLotId), {
          status: 'teslim_edildi',
          updatedAt: serverTimestamp(),
        });
        updatedLotMap.set(targetStop.dispatchLotId, 'teslim_edildi');
      }

      if (rt.status === 'planlandi' && !allDone) {
        for (const lotId of rt.dispatchLotIds || []) {
          if (lotId === targetStop?.dispatchLotId) continue;
          const lotObj = data.dispatchLots.find((l) => l.id === lotId);
          if (!lotObj || lotObj.status === 'teslim_edildi') continue;
          batch.update(doc(db, 'dispatchLots', lotId), {
            status: 'yolda',
            updatedAt: serverTimestamp(),
          });
          updatedLotMap.set(lotId, 'yolda');
        }
      }

      const routeVehicle = resolveVehicleForRoute(rt, data.vehicles);
      const touchedLotIds = new Set<string>([
        ...(rt.dispatchLotIds || []),
        ...(targetStop?.dispatchLotId ? [targetStop.dispatchLotId] : []),
      ]);
      const otherActive =
        routeVehicle &&
        isVehicleActiveOnRoad(
          routeVehicle,
          data.shipmentRoutes,
          data.dispatchLots.filter((l) => !touchedLotIds.has(l.id)),
          rt.id,
        );
      if (routeVehicle) {
        if (allDone && !otherActive) {
          batch.update(doc(db, 'vehicles', routeVehicle.id), {
            status: 'musait',
            updatedAt: serverTimestamp(),
          });
        } else if (!allDone && rt.status === 'planlandi') {
          batch.update(doc(db, 'vehicles', routeVehicle.id), {
            status: 'seferde',
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();

      if (selectedRouteId === rt.id) {
        setStops(nextStops);
      }
      setStopDeliveryDrafts((prev) => {
        const next = { ...prev };
        delete next[draftKey];
        return next;
      });

      const touchedWos = [
        ...(rt.workOrderIds || []),
        ...rt.stops.map((s) => s.workOrderId).filter((v): v is string => Boolean(v)),
      ];
      await syncWorkOrdersFromShippingLots(updatedLotMap, touchedWos, true);

      if (allDone) {
        setEngineNotice(
          L(
            `${rt.code} rotasının son durağı da teslim edildi.${
              routeVehicle && !otherActive && routeVehicle.plate
                ? ` ${routeVehicle.plate} plakalı araç otomatik olarak Müsait durumuna geçti.`
                : ''
            }`,
            `Final stop for route ${rt.code} has also been delivered.${
              routeVehicle && !otherActive && routeVehicle.plate
                ? ` Vehicle ${routeVehicle.plate} automatically became Available.`
                : ''
            }`,
          ),
        );
      } else if (targetStop) {
        setEngineNotice(
          L(
            `${targetStop.placeName} durağı teslim edildi olarak işaretlendi.`,
            `Stop ${targetStop.placeName} marked as delivered.`,
          ),
        );
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `shipmentRoutes/${rt.id}`);
    } finally {
      setRouteActionBusyId(null);
    }
  };

  const handleAdvanceRouteStatus = async (rt: ShipmentRoute) => {
    if (!canEdit) return;
    if (rt.status !== 'planlandi') {
      await handleCompleteAllStops(rt);
      return;
    }
    setRouteActionBusyId(rt.id);
    setEngineError(null);
    try {
      const nextStops: ShipmentRouteStop[] = rt.stops.map((s) =>
        sanitizeStopForFirestore(s.status === 'bekliyor' ? { ...s, status: 'yolda' } : s),
      );
      const batch = writeBatch(db);
      batch.update(doc(db, 'shipmentRoutes', rt.id), {
        status: 'yolda',
        stops: nextStops,
        updatedAt: serverTimestamp(),
      });
      const updatedLotMap = new Map<string, DispatchLotStatus>();
      for (const lotId of rt.dispatchLotIds || []) {
        if (!data.dispatchLots.some((l) => l.id === lotId)) continue;
        batch.update(doc(db, 'dispatchLots', lotId), {
          status: 'yolda',
          updatedAt: serverTimestamp(),
        });
        updatedLotMap.set(lotId, 'yolda');
      }
      const routeVehicle = resolveVehicleForRoute(rt, data.vehicles);
      if (routeVehicle) {
        batch.update(doc(db, 'vehicles', routeVehicle.id), {
          status: 'seferde',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      if (selectedRouteId === rt.id) {
        setStops(nextStops);
      }
      setExpandedTrackingRouteId(rt.id);

      const touchedWos = [
        ...(rt.workOrderIds || []),
        ...rt.stops.map((s) => s.workOrderId).filter((v): v is string => Boolean(v)),
      ];
      await syncWorkOrdersFromShippingLots(updatedLotMap, touchedWos, true);
      setEngineNotice(
        L(
          `${rt.code} yola çıkarıldı. Durak bazlı teslimat takibini aşağıdan yönetebilirsiniz.`,
          `${rt.code} dispatched. You can manage stop-by-stop delivery tracking below.`,
        ),
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `shipmentRoutes/${rt.id}`);
    } finally {
      setRouteActionBusyId(null);
    }
  };

  const handleDeleteSavedRoute = async (rt: ShipmentRoute) => {
    if (!canDeleteRoutes) return;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'shipmentRoutes', rt.id));
      const deletedLotIds = new Set<string>([
        ...(rt.dispatchLotIds || []),
        ...rt.stops.map((s) => s.dispatchLotId).filter((v): v is string => Boolean(v)),
      ]);
      for (const lotId of deletedLotIds) {
        if (!data.dispatchLots.some((l) => l.id === lotId)) continue;
        batch.update(doc(db, 'dispatchLots', lotId), {
          status: 'planlandi',
          routeId: '',
          routeCode: '',
          vehicleId: '',
          vehiclePlate: '',
          updatedAt: serverTimestamp(),
        });
      }
      const routeVehicle = resolveVehicleForRoute(rt, data.vehicles);
      if (
        routeVehicle &&
        routeVehicle.status === 'seferde' &&
        !isVehicleActiveOnRoad(
          routeVehicle,
          data.shipmentRoutes,
          data.dispatchLots.filter((l) => !deletedLotIds.has(l.id)),
          rt.id,
        )
      ) {
        batch.update(doc(db, 'vehicles', routeVehicle.id), {
          status: 'musait',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      if (selectedRouteId === rt.id) {
        setSelectedRouteId(null);
      }
      if (expandedTrackingRouteId === rt.id) {
        setExpandedTrackingRouteId(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `shipmentRoutes/${rt.id}`);
    }
  };

  const handleLoadSavedRoute = (r: ShipmentRoute) => {
    setActiveStage('engine');
    setSelectedRouteId(r.id);
    setRouteCode(r.code);
    setRouteTitle(r.title);
    setOriginAddress(r.originAddress);
    if (typeof r.originLat === 'number' && typeof r.originLng === 'number') {
      setOriginCoords({ lat: r.originLat, lng: r.originLng });
    }
    if (r.loadingMode) setLoadingMode(r.loadingMode);
    setVehicleId(r.vehicleId || '');
    setVehicleType(r.vehicleType);
    setVehiclePlate(r.vehiclePlate || '');
    setDriverName(r.driverName || '');
    setDriverPhone(r.driverPhone || '');
    setOptimizationGoal(r.optimizationGoal);
    setDepartureTimeIso(r.departureTimeIso);
    setFuelPricePerLiter(r.fuelPricePerLiter || 44.5);
    setAvoidTolls(r.avoidTolls);
    setAvoidHighways(r.avoidHighways);
    setStops(r.stops.map((s) => ({ ...s })));
    setTotalDistanceKm(r.totalDistanceKm);
    setTotalDriveMinutes(r.totalDriveMinutes);
    setEstimatedFuelLiters(r.estimatedFuelLiters);
    setEstimatedFuelCostTry(r.estimatedFuelCostTry);
    setEstimatedCo2Kg(r.estimatedCo2Kg);
    setEstimatedTollsTry(r.estimatedTollsTry || 0);
    if (r.liveGps) setLiveGps(r.liveGps);
    setComputedRoute(null);
    setEngineNotice(
      L(
        `"${r.title}" rotası yüklendi. Güncel trafik ile haritada çizmek için "Rotayı Optimize Et"e basın.`,
        `Route "${r.title}" loaded. Click "Optimize Route" to draw it on the map with live traffic.`,
      ),
    );
  };

  const handleStartNewRouteDraft = () => {
    resetRouteDraftFields();
    setEngineNotice(null);
    setEngineError(null);
  };

  // Real Driver GPS Tracking via navigator.geolocation.watchPosition
  const toggleLiveGps = () => {
    if (gpsBroadcastActive) {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      }
      gpsWatchIdRef.current = null;
      setGpsBroadcastActive(false);
      return;
    }

    if (!navigator.geolocation) {
      setEngineError(
        L(
          'Bu cihaz tarayıcı konum (GPS) API desteklemiyor.',
          'This device does not support the browser Geolocation (GPS) API.',
        ),
      );
      return;
    }

    setSimulating(false);
    if (simTimerRef.current) window.clearInterval(simTimerRef.current);

    setGpsBroadcastActive(true);
    gpsWatchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        const nextGps = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          speedKmh: pos.coords.speed ? Math.round(pos.coords.speed * 3.6) : 0,
          heading: pos.coords.heading || 0,
          isSimulated: false,
        };
        setLiveGps(nextGps);

        const now = Date.now();
        if (selectedRouteId && now - lastGpsSyncRef.current > 4000) {
          lastGpsSyncRef.current = now;
          void updateDoc(doc(db, 'shipmentRoutes', selectedRouteId), {
            liveGps: nextGps,
            status: 'yolda',
            lastGpsAtIso: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      },
      () => {
        setEngineError(
          L(
            'Konum izni reddedildi. Masaüstünde test için "Canlı Simülasyon Testi"ni kullanabilirsiniz.',
            'Location permission denied. You can use "Live Simulation Test" on desktop.',
          ),
        );
        setGpsBroadcastActive(false);
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 },
    );
  };

  // Simulated Live Truck Tracking along Computed Polyline
  const toggleSimulation = () => {
    if (simulating) {
      if (simTimerRef.current) window.clearInterval(simTimerRef.current);
      simTimerRef.current = null;
      setSimulating(false);
      return;
    }
    const pts = computedRoute?.path;
    if (!pts || pts.length < 2) {
      setEngineError(
        L(
          'Canlı simülasyon için önce en az 1 durak ekleyip "Rotayı Optimize Et" butonuna basın.',
          'Add at least 1 stop and click "Optimize Route" first to start live simulation.',
        ),
      );
      return;
    }

    setGpsBroadcastActive(false);
    if (gpsWatchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(gpsWatchIdRef.current);
    }

    simIndexRef.current = 0;
    setSimulating(true);
    const stepStride = Math.max(1, Math.floor(pts.length / 45));

    simTimerRef.current = window.setInterval(() => {
      const idx = simIndexRef.current;
      const pt = pts[Math.min(idx, pts.length - 1)];
      const rawLat = pt.lat as unknown;
      const rawLng = pt.lng as unknown;
      const nextGps = {
        lat: typeof rawLat === 'function' ? (rawLat as () => number)() : Number(rawLat),
        lng: typeof rawLng === 'function' ? (rawLng as () => number)() : Number(rawLng),
        speedKmh: 62,
        isSimulated: true,
      };
      setLiveGps(nextGps);

      if (selectedRouteId && idx % 4 === 0) {
        void updateDoc(doc(db, 'shipmentRoutes', selectedRouteId), {
          liveGps: nextGps,
          status: 'yolda',
          lastGpsAtIso: new Date().toISOString(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      if (idx + stepStride >= pts.length) {
        simIndexRef.current = 0;
      } else {
        simIndexRef.current += stepStride;
      }
    }, 900);
  };

  useEffect(() => {
    return () => {
      if (gpsWatchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(gpsWatchIdRef.current);
      }
      if (simTimerRef.current) window.clearInterval(simTimerRef.current);
    };
  }, []);

  const handleSuggestAvmDeparture = () => {
    const firstViolation = stops.find((s) => s.windowWarning);
    if (!firstViolation) return;
    const [h, m] = firstViolation.avmWindowStart.split(':').map(Number);
    const legMin = firstViolation.legDurationMin || 45;
    const base = new Date(departureTimeIso);
    base.setHours(h || 22, m || 0, 0, 0);
    const suggested = new Date(base.getTime() - legMin * 60_000);
    setDepartureTimeIso(
      `${suggested.getFullYear()}-${String(suggested.getMonth() + 1).padStart(2, '0')}-${String(
        suggested.getDate(),
      ).padStart(2, '0')}T${String(suggested.getHours()).padStart(2, '0')}:${String(
        suggested.getMinutes(),
      ).padStart(2, '0')}`,
    );
    setEngineNotice(
      L(
        'Fabrika çıkış saati AVM kabul penceresine göre kaydırıldı. Yeniden hesaplayabilirsiniz.',
        'Factory departure time shifted to match the mall receiving window. You can recalculate now.',
      ),
    );
  };

  const selectedPinStop = stops.find((s) => s.id === selectedPinStopId) || null;
  const hasAnyWindowViolation = stops.some((s) => Boolean(s.windowWarning));

  const latestOptimizeFnRef = useRef<() => Promise<void>>(async () => {});
  latestOptimizeFnRef.current = () => handleOptimizeRoute();

  useEffect(() => {
    if (
      pendingAutoOptimizeRef.current &&
      activeStage === 'engine' &&
      stops.length > 0 &&
      routesLib &&
      !calculating
    ) {
      pendingAutoOptimizeRef.current = false;
      void latestOptimizeFnRef.current();
    }
  }, [activeStage, stops, routesLib, calculating]);

  return (
    <div className="space-y-6">
      {!hideStageSwitcher && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1">
            <button
              type="button"
              onClick={() => setActiveStage('planning')}
              className={`flex items-center justify-between sm:justify-start gap-2.5 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeStage === 'planning'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                  : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Split className="w-4 h-4 shrink-0" />
                <span>
                  {L('1. Planlama & Araç Yükleme', '1. Planning & Vehicle Loading')} (
                  {stage1Kpis.pendingCount})
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveStage('engine')}
              className={`flex items-center justify-between sm:justify-start gap-2.5 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activeStage === 'engine'
                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                  : 'bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <RouteIcon className="w-4 h-4 shrink-0" />
                <span>
                  {L('2. Harita, Rota & Canlı Takip', '2. Map, Route & Live Tracking')} (
                  {stops.length} {L('Durak', 'Stops')} · {data.shipmentRoutes.length}{' '}
                  {L('Rota', 'Routes')})
                </span>
              </span>
            </button>
          </div>

          {onOpenFleet && (
            <button
              type="button"
              onClick={onOpenFleet}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Truck className="w-3.5 h-3.5" />
              <span>
                {L('Filo Araç Kartları', 'Fleet Vehicles')} ({data.vehicles.length})
              </span>
            </button>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 1: SEVKİYAT PLANLAMA (HIZLI TEK TIK VEYA BÖLME) + ARAÇ YÜKLEME  */}
      {/* ===================================================================== */}
      {activeStage === 'planning' && (
        <div className="space-y-6">
          {/* Step A: Work Orders & Quick Dispatch / Multi-Route Split */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left: Work Orders with Remaining Balance */}
            <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {L('1. Sevk Edilecek İş Emrini Seçin', '1. Select Work Order to Dispatch')}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {L(
                      'Tek adrese hazırlayın veya farklı adreslere bölün',
                      'Prepare for a single destination or split across addresses',
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg text-[11px]">
                  {[
                    {
                      id: 'ready' as const,
                      label: `${L('Sevke Hazır', 'Ready')} (${woFilterCounts.ready})`,
                    },
                    {
                      id: 'in_progress' as const,
                      label: `${L('Havuz / Yolda', 'Pool / Transit')} (${woFilterCounts.in_progress})`,
                    },
                    {
                      id: 'completed' as const,
                      label: `${L('Tamamlanan', 'Completed')} (${woFilterCounts.completed})`,
                    },
                    { id: 'all' as const, label: `${L('Tümü', 'All')} (${woFilterCounts.all})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setWoFilterMode(f.id)}
                      className={`px-2 py-1 rounded-md font-medium cursor-pointer tabular-nums ${
                        woFilterMode === f.id
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={woSearch}
                  onChange={(e) => setWoSearch(e.target.value)}
                  placeholder={L(
                    'İş emri kodu, marka veya stand tipi ara...',
                    'Search work order code, brand or display type...',
                  )}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg focus:outline-none focus:border-slate-400 dark:focus:border-slate-500"
                />
              </div>

              <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                {planningWorkOrders.length === 0 ? (
                  <div className="py-10 px-4 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
                    {woSearch.trim()
                      ? L(
                          'Aramaya uygun iş emri bulunamadı.',
                          'No work orders matched your search.',
                        )
                      : woFilterMode === 'ready'
                        ? L(
                            'Adres bekleyen yeni iş emri bulunmuyor. Üretimde Ön Kurulum & KK adımına gelen işler burada listelenir.',
                            'No new work orders awaiting address planning. Orders reaching Pre-Assembly & QC appear here.',
                          )
                        : woFilterMode === 'in_progress'
                          ? L(
                              'Havuzda araç bekleyen veya yolda olan iş emri bulunmuyor.',
                              'No work orders waiting in the pool or in transit.',
                            )
                          : L('Bu filtrede iş emri bulunamadı.', 'No work orders in this filter.')}
                  </div>
                ) : (
                  planningWorkOrders.map((wo) => {
                    const prj = data.projects.find((p) => p.id === wo.projectId);
                    const standType = prj?.standType || wo.standType || 'Gondol';
                    const summary =
                      shippingSummaryByWo.get(wo.id) ||
                      getWorkOrderShippingSummary(wo, data.dispatchLots);
                    const allocated = summary.allocatedQty;
                    const remaining = summary.remainingQty;
                    const pct = summary.isShippingCompleted
                      ? 100
                      : Math.min(100, Math.round((allocated / Math.max(1, wo.quantity)) * 100));
                    const isSelected = selectedPlanWo?.id === wo.id;

                    let statusBadgeText = `${L('Kalan', 'Rem')}: ${remaining} ${L('ad', 'pcs')}`;
                    let statusBadgeClass = 'text-amber-700 dark:text-amber-400';
                    let barClass = 'bg-slate-900 dark:bg-slate-100';
                    let footerLeftText = `${L('Adreslenen', 'Assigned')}: ${allocated}/${wo.quantity} ${L('ad', 'pcs')}`;

                    if (summary.isShippingCompleted) {
                      barClass = 'bg-emerald-600';
                      statusBadgeClass = 'text-emerald-700 dark:text-emerald-400';
                      if (summary.deliveredQty >= wo.quantity) {
                        statusBadgeText = L('Teslim Edildi', 'Delivered');
                        footerLeftText = `${L('Teslim', 'Delivered')}: ${summary.deliveredQty}/${wo.quantity} ${L('ad', 'pcs')}`;
                      } else if (summary.deliveredQty > 0) {
                        statusBadgeText = L('Sevkiyat Tamamlandı', 'Shipping Completed');
                        footerLeftText = `${L('Teslim', 'Delivered')}: ${summary.deliveredQty}/${wo.quantity} ${L('ad', 'pcs')} · ${L('Kapalı', 'Closed')}`;
                      } else {
                        statusBadgeText = L('Sevkiyat Tamamlandı', 'Shipping Completed');
                        footerLeftText = `${L('Tamamlandı', 'Completed')} · ${wo.quantity} ${L('ad', 'pcs')}`;
                      }
                    } else if (summary.phase === 'planlandi_yolda') {
                      if (summary.loadedOrOnRoadQty > 0 && summary.pendingPoolQty === 0) {
                        statusBadgeText = L('Seferde / Yolda', 'On Route');
                        statusBadgeClass = 'text-sky-700 dark:text-sky-400';
                        barClass = 'bg-sky-600';
                        footerLeftText = `${L('Yolda', 'Transit')}: ${summary.loadedOrOnRoadQty}/${wo.quantity} ${L('ad', 'pcs')}`;
                      } else {
                        statusBadgeText = L('Araç Bekliyor', 'Awaiting Vehicle');
                        statusBadgeClass = 'text-indigo-700 dark:text-indigo-400';
                        barClass = 'bg-indigo-600';
                        footerLeftText =
                          summary.loadedOrOnRoadQty > 0
                            ? `${L('Havuz', 'Pool')}: ${summary.pendingPoolQty} ${L('ad', 'pcs')} · ${L('Yolda', 'Transit')}: ${summary.loadedOrOnRoadQty} ${L('ad', 'pcs')}`
                            : `${L('Havuzda', 'In Pool')}: ${summary.pendingPoolQty}/${wo.quantity} ${L('ad', 'pcs')}`;
                      }
                    } else if (summary.phase === 'uretimde') {
                      statusBadgeText = `${L('Üretimde', 'In Prod')} · ${getLocalizedStationLabel(wo.currentStation, lang)}`;
                      statusBadgeClass = 'text-slate-600 dark:text-slate-400';
                      barClass = 'bg-slate-400 dark:bg-slate-500';
                      footerLeftText =
                        allocated > 0
                          ? `${L('Ön Adres', 'Pre-Addr')}: ${allocated}/${wo.quantity} ${L('ad', 'pcs')}`
                          : L('Üretim istasyonunda', 'At production station');
                    } else {
                      if (summary.deliveredQty > 0) {
                        footerLeftText = `${L('Adreslenen', 'Assigned')}: ${allocated}/${wo.quantity} ${L('ad', 'pcs')} (${summary.deliveredQty} ${L('teslim', 'del')})`;
                      } else if (summary.loadedOrOnRoadQty > 0) {
                        footerLeftText = `${L('Adreslenen', 'Assigned')}: ${allocated}/${wo.quantity} ${L('ad', 'pcs')} (${summary.loadedOrOnRoadQty} ${L('yolda', 'road')})`;
                      }
                    }

                    return (
                      <button
                        key={wo.id}
                        type="button"
                        onClick={() => selectWorkOrderForPlanning(wo)}
                        className={`w-full text-left p-3 rounded-xl border transition-colors cursor-pointer space-y-2 ${
                          isSelected
                            ? 'border-slate-900 dark:border-slate-200 bg-slate-50 dark:bg-slate-800/80 ring-1 ring-slate-900 dark:ring-slate-200'
                            : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white dark:bg-slate-900'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                {wo.code}
                              </span>
                              <span className="text-slate-300 dark:text-slate-600">·</span>
                              <span className="font-semibold text-slate-700 dark:text-slate-300">
                                {wo.brandName}
                              </span>
                              <span className="text-slate-300 dark:text-slate-600">·</span>
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                {getLocalizedStandType(standType, lang)}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">
                              {wo.projectTitle}
                            </div>
                          </div>

                          <span
                            className={`text-[11px] font-mono font-bold shrink-0 tabular-nums ${statusBadgeClass}`}
                          >
                            {statusBadgeText}
                          </span>
                        </div>

                        <div className="space-y-1">
                          <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all ${barClass}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            <span>{footerLeftText}</span>
                            <span>
                              {L('Termin', 'Due')}: {wo.deadline}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right: 1-Click Whole Dispatch OR Multi-Route Split */}
            <div
              ref={planFormRef}
              className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
            >
              {!selectedPlanWo ? (
                <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
                  {L(
                    'Soldan bir iş emri seçerek sevkiyat planlamaya başlayın.',
                    'Select a work order on the left to start dispatch planning.',
                  )}
                </div>
              ) : (() => {
                const isEditingSelectedWo = Boolean(
                  editingLot && editingLot.workOrderId === selectedPlanWo.id,
                );
                const formMaxQty =
                  isEditingSelectedWo && editingLot
                    ? selectedPlanWoRemaining + editingLot.quantity
                    : selectedPlanWoRemaining;

                return (
                <>
                <form onSubmit={(e) => void handleCreateDispatchLot(e)} className="space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          {selectedPlanWo.code}
                        </span>
                        <span className="text-slate-300 dark:text-slate-600">·</span>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {selectedPlanWo.brandName} ·{' '}
                          {getLocalizedStandType(
                            selectedPlanWoProject?.standType ||
                              selectedPlanWo.standType ||
                              'Gondol',
                            lang,
                          )}
                        </h3>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {selectedPlanWo.projectTitle}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isEditingSelectedWo &&
                        !selectedPlanSummary?.isShippingCompleted &&
                        selectedPlanWo.shippingData?.storeAllocations &&
                        selectedPlanWo.shippingData.storeAllocations.length > 1 &&
                        selectedPlanWoRemaining > 0 &&
                        canEdit && (
                          <button
                            type="button"
                            disabled={planSaving}
                            onClick={() => void handleImportStoreAllocationsAsLots()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                          >
                            <Boxes className="w-3.5 h-3.5" />
                            <span>
                              {L('Kokpit Mağazalarını Aktar', 'Import Cockpit Stores')}
                            </span>
                          </button>
                        )}
                      {!isEditingSelectedWo &&
                        !selectedPlanSummary?.isShippingCompleted &&
                        selectedPlanWoRemaining > 0 &&
                        canEdit && (
                          <button
                            type="button"
                            disabled={planSaving}
                            onClick={() => void handleQuickFullLot()}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>
                              {L(
                                `Tümünü (${selectedPlanWoRemaining} ad) Tek Adrese Ekle`,
                                `Add All (${selectedPlanWoRemaining} pcs) to Single Address`,
                              )}
                            </span>
                          </button>
                        )}
                    </div>
                  </div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {L(
                      '2. Gideceği Adresi Belirleyin (Tek Nokta veya Bölünmüş)',
                      '2. Set Delivery Destination (Single Point or Split)',
                    )}
                  </div>

                  {/* Compact Balance Bar */}
                  <div className="grid grid-cols-3 gap-3 p-3 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-xs">
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {L('İş Emri Toplamı', 'Work Order Total')}
                      </div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 text-base tabular-nums">
                        {selectedPlanWo.quantity} {L('Adet', 'Pcs')}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {selectedPlanSummary?.isShippingCompleted
                          ? L('Teslim Edilen', 'Delivered')
                          : L('Adreslenen / Havuzda', 'Assigned / In Pool')}
                      </div>
                      <div className="font-mono font-bold text-slate-700 dark:text-slate-300 text-base tabular-nums">
                        {selectedPlanSummary?.isShippingCompleted
                          ? `${selectedPlanSummary.deliveredQty} ${L('Adet', 'Pcs')}`
                          : `${selectedPlanWoAllocated} ${L('Adet', 'Pcs')}`}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {selectedPlanSummary?.isShippingCompleted
                          ? L('Sevkiyat Durumu', 'Dispatch Status')
                          : L('Kalan Planlanabilir', 'Remaining to Plan')}
                      </div>
                      <div
                        className={`font-mono font-bold text-base tabular-nums ${
                          selectedPlanSummary?.isShippingCompleted || selectedPlanWoRemaining === 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {selectedPlanSummary?.isShippingCompleted
                          ? L('Tamamlandı', 'Completed')
                          : `${selectedPlanWoRemaining} ${L('Adet', 'Pcs')}`}
                      </div>
                    </div>
                  </div>

                  {planFeedback && (
                    <div
                      className={`p-3 rounded-lg border text-xs ${
                        planFeedback.type === 'ok'
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-900 dark:text-emerald-300'
                          : 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-700 dark:text-red-300'
                      }`}
                    >
                      {planFeedback.text}
                    </div>
                  )}

                  {isEditingSelectedWo && editingLot && (
                    <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-mono font-bold text-amber-950 dark:text-amber-200">
                          {editingLot.code} {L('Düzenleniyor', 'Editing')}
                        </span>
                        <span className="text-amber-800 dark:text-amber-300 ml-2">
                          ·{' '}
                          {L(
                            'Adet, teslimat adresi, bölge veya kabul saatini güncelleyebilirsiniz.',
                            'You can update quantity, delivery address, zone or receiving window.',
                          )}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={cancelEditLot}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 rounded-md hover:bg-amber-100 dark:hover:bg-amber-950/50 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        <span>{L('Düzenlemeden Vazgeç', 'Cancel Editing')}</span>
                      </button>
                    </div>
                  )}

                  {selectedPlanSummary?.isShippingCompleted ? (
                    <div className="p-6 bg-emerald-50/60 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 rounded-xl text-center space-y-2">
                      <Check className="w-6 h-6 text-emerald-700 dark:text-emerald-400 mx-auto" />
                      <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-300">
                        {selectedPlanSummary.deliveredQty >= selectedPlanWo.quantity
                          ? L(
                              `Bu iş emrinin tamamı (${selectedPlanWo.quantity} adet) teslim edildi ve sevkiyatı kapatıldı.`,
                              `All units (${selectedPlanWo.quantity} pcs) of this work order have been delivered and shipping is closed.`,
                            )
                          : L(
                              'Bu iş emrinin sevkiyat süreci tamamlandı olarak kapatılmıştır.',
                              'Shipping process for this work order has been closed as completed.',
                            )}
                      </div>
                    </div>
                  ) : selectedPlanWoRemaining <= 0 && !isEditingSelectedWo ? (
                    <div className="p-5 bg-sky-50/60 dark:bg-sky-950/25 border border-sky-200 dark:border-sky-800/60 rounded-xl text-center space-y-3">
                      <Check className="w-6 h-6 text-sky-700 dark:text-sky-400 mx-auto" />
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {(selectedPlanSummary?.pendingPoolQty || 0) > 0
                          ? L(
                              `Bu iş emrinin tamamı adreslendi (${selectedPlanSummary?.pendingPoolQty} adet havuzda araç bekliyor). Aşağıdan girilen adresleri düzenleyebilir, iptal edebilir veya araca yükleyebilirsiniz.`,
                              `All units of this work order are assigned (${selectedPlanSummary?.pendingPoolQty} pcs awaiting vehicle in pool). You can edit, cancel or load them onto a vehicle below.`,
                            )
                          : L(
                              `Bu iş emrinin tamamı (${selectedPlanSummary?.loadedOrOnRoadQty || selectedPlanWo.quantity} adet) araca yüklendi / yolda. 2. Rota, Takip & Teslimat sekmesinden teslimatı tamamlayabilirsiniz.`,
                              `All units (${selectedPlanSummary?.loadedOrOnRoadQty || selectedPlanWo.quantity} pcs) are loaded / in transit. You can complete delivery under 2. Map, Route & Live Tracking.`,
                            )}
                      </div>
                      {(selectedPlanSummary?.pendingPoolQty || 0) === 0 && (
                        <button
                          type="button"
                          onClick={() => setActiveStage('engine')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer"
                        >
                          <span>{L('Rota & Teslimat Takibine Git', 'Go to Route & Delivery Tracking')}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3.5 text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                        <div>
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            {L('Parti Adedi (Bölmek İçin) *', 'Lot Quantity (For Splitting) *')}
                          </label>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="number"
                              required
                              min={1}
                              max={formMaxQty}
                              value={lotForm.quantity}
                              onChange={(e) =>
                                setLotForm({ ...lotForm, quantity: Number(e.target.value) })
                              }
                              className="w-24 px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono font-bold text-sm"
                            />
                            {[1, 2, 3, 5, 10]
                              .filter((n) => n < formMaxQty)
                              .map((n) => (
                                <button
                                  key={n}
                                  type="button"
                                  onClick={() => setLotForm({ ...lotForm, quantity: n })}
                                  className="px-2 py-1.5 text-[11px] font-mono font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                                >
                                  {n}
                                </button>
                              ))}
                            <button
                              type="button"
                              onClick={() =>
                                setLotForm({ ...lotForm, quantity: formMaxQty })
                              }
                              className="px-2.5 py-1.5 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                            >
                              {L('Tümü', 'All')} ({formMaxQty})
                            </button>
                          </div>
                        </div>

                        <div className="p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg flex items-center justify-between">
                          <div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {L('Tahmini Yük (Otomatik Hesap)', 'Estimated Load (Auto-Calculated)')}
                            </div>
                            <div className="font-mono font-bold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                              {selectedLotMetrics.packageCount} {L('kap', 'pkg')} ·{' '}
                              {selectedLotMetrics.volumeM3.toFixed(2)} m³ ·{' '}
                              {selectedLotMetrics.weightKg.toFixed(0)} kg
                            </div>
                          </div>
                          <Package className="w-5 h-5 text-slate-400 shrink-0" />
                        </div>
                      </div>

                      {/* Destination + Night AVM Toggle */}
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                        <div className="sm:col-span-7 relative">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label className="font-semibold text-slate-700 dark:text-slate-300">
                              {L('Teslimat Noktası / Adres *', 'Delivery Point / Address *')}
                            </label>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {L('Bölge', 'Zone')}:{' '}
                              <strong className="text-slate-700 dark:text-slate-200">
                                {lotForm.routeZone}
                              </strong>
                            </span>
                          </div>
                          <div className="relative">
                            <input
                              required
                              value={lotForm.destinationLabel}
                              onChange={(e) => {
                                const val = e.target.value;
                                lotDestPickedRef.current = false;
                                setLotForm({
                                  ...lotForm,
                                  destinationLabel: val,
                                  routeZone: inferZoneFromText(
                                    `${val} ${lotForm.destinationAddress}`,
                                  ),
                                });
                              }}
                              placeholder={L(
                                'AVM, mağaza adı veya adres yazın (Örn: İstinyePark AVM)',
                                'Type mall, store name or address (e.g. İstinyePark Mall)',
                              )}
                              className="w-full px-3 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg pr-16"
                            />
                            {searchingLotDest && (
                              <span className="text-[10px] text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2">
                                {L('Aranıyor...', 'Searching...')}
                              </span>
                            )}
                          </div>
                          {lotDestSuggestions.length > 0 && (
                            <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg z-30 max-h-52 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                              {lotDestSuggestions.map((sg, idx) => {
                                const main =
                                  sg.placePrediction?.mainText?.text || L('Lokasyon', 'Location');
                                const sec = sg.placePrediction?.secondaryText?.text || '';
                                return (
                                  <button
                                    key={sg.placePrediction?.placeId || idx}
                                    type="button"
                                    onClick={() => void handleSelectLotDestSuggestion(sg)}
                                    className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs cursor-pointer"
                                  >
                                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                                      {main}
                                    </div>
                                    {sec && (
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                        {sec}
                                      </div>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                        <div className="sm:col-span-5">
                          <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                            {L('Teslimat Zamanı', 'Delivery Time')}
                          </label>
                          <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                            <button
                              type="button"
                              onClick={() =>
                                setLotForm({
                                  ...lotForm,
                                  requiresNightDelivery: true,
                                  avmWindowStart: '22:00',
                                  avmWindowEnd: '06:00',
                                })
                              }
                              className={`py-1.5 text-[11px] font-medium rounded-md cursor-pointer ${
                                lotForm.requiresNightDelivery
                                  ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {L('Gece AVM (22–06)', 'Night Mall (22–06)')}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLotForm({
                                  ...lotForm,
                                  requiresNightDelivery: false,
                                  avmWindowStart: '09:00',
                                  avmWindowEnd: '18:00',
                                })
                              }
                              className={`py-1.5 text-[11px] font-medium rounded-md cursor-pointer ${
                                !lotForm.requiresNightDelivery
                                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                              }`}
                            >
                              {L('Gündüz (09–18)', 'Daytime (09–18)')}
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* Optional Detailed Address, Hours & Notes */}
                      <div className="border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden">
                        <button
                          type="button"
                          onClick={() => setShowAdvancedLotFields((v) => !v)}
                          className="w-full px-3 py-2 bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                        >
                          <span>
                            {L(
                              'Detaylı Adres, Bölge, Özel Kabul Saati, Kurulum & Not (Opsiyonel)',
                              'Detailed Address, Zone, Custom Dock Hours, Install & Notes (Optional)',
                            )}
                          </span>
                          {showAdvancedLotFields ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                        {showAdvancedLotFields && (
                          <div className="p-3 space-y-3 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                              <div className="sm:col-span-7">
                                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                  {L('Açık Adres / İlçe-Şehir', 'Full Address / District-City')}
                                </label>
                                <input
                                  value={lotForm.destinationAddress}
                                  onChange={(e) =>
                                    setLotForm({ ...lotForm, destinationAddress: e.target.value })
                                  }
                                  placeholder={L(
                                    'Boş bırakılırsa teslimat noktası ve bölge kullanılır',
                                    'If left blank, destination point and zone are used',
                                  )}
                                  className="w-full px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                />
                              </div>
                              <div className="sm:col-span-5">
                                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                  {L('Güzergah / Bölge Grubu', 'Route / Zone Group')}
                                </label>
                                <select
                                  value={lotForm.routeZone}
                                  onChange={(e) =>
                                    setLotForm({ ...lotForm, routeZone: e.target.value })
                                  }
                                  className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                                >
                                  {(ROUTE_ZONE_OPTIONS.includes(lotForm.routeZone)
                                    ? ROUTE_ZONE_OPTIONS
                                    : [lotForm.routeZone, ...ROUTE_ZONE_OPTIONS]
                                  ).map((z) => (
                                    <option key={z} value={z}>
                                      {z}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            </div>
                            <div className="grid grid-cols-3 gap-2.5">
                              <div>
                                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                  {L('Kabul Baş.', 'Dock Open')}
                                </label>
                                <input
                                  type="time"
                                  value={lotForm.avmWindowStart}
                                  onChange={(e) =>
                                    setLotForm({ ...lotForm, avmWindowStart: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                  {L('Kabul Bit.', 'Dock Close')}
                                </label>
                                <input
                                  type="time"
                                  value={lotForm.avmWindowEnd}
                                  onChange={(e) =>
                                    setLotForm({ ...lotForm, avmWindowEnd: e.target.value })
                                  }
                                  className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                                />
                              </div>
                              <div>
                                <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                  {L('Kurulum (dk)', 'Install (min)')}
                                </label>
                                <input
                                  type="number"
                                  min={5}
                                  max={600}
                                  value={lotForm.installMinutes}
                                  onChange={(e) =>
                                    setLotForm({
                                      ...lotForm,
                                      installMinutes: Number(e.target.value),
                                    })
                                  }
                                  className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            </div>
                            <div>
                              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                                {L('Ambalaj / Yükleme Notu', 'Packaging / Loading Note')}
                              </label>
                              <input
                                value={lotForm.notes}
                                onChange={(e) => setLotForm({ ...lotForm, notes: e.target.value })}
                                placeholder={L(
                                  'Örn: Kırılacak akrilik raf içerir...',
                                  'e.g., Contains fragile acrylic shelves...',
                                )}
                                className="w-full px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                              />
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {isEditingSelectedWo
                            ? L(
                                'Güncellediğiniz adres ve adet bilgisi havuza anında yansır.',
                                'Updated address and quantity immediately reflect in the pool.',
                              )
                            : L(
                                'Parti eklendikçe kalan bakiye otomatik düşer; kalanı başka güzergaha verebilirsiniz.',
                                'As lots are added, remaining balance decreases automatically; assign the rest to another route.',
                              )}
                        </span>
                        {canEdit && (
                          <div className="flex items-center gap-2">
                            {isEditingSelectedWo && (
                              <button
                                type="button"
                                onClick={cancelEditLot}
                                className="px-3 py-2 text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-lg cursor-pointer"
                              >
                                {L('Vazgeç', 'Cancel')}
                              </button>
                            )}
                            <button
                              type="submit"
                              disabled={planSaving}
                              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-60 cursor-pointer"
                            >
                              {isEditingSelectedWo ? (
                                <Save className="w-4 h-4" />
                              ) : (
                                <Plus className="w-4 h-4" />
                              )}
                              <span>
                                {planSaving
                                  ? L('Kaydediliyor...', 'Saving...')
                                  : isEditingSelectedWo
                                    ? L('Değişikliği Kaydet', 'Save Changes')
                                    : L('Adrese Ekle', 'Add to Address')}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </form>

                {selectedPlanWoLots.length > 0 && (
                  <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {L(
                          `Bu İş Emri İçin Girilen Adresler (${selectedPlanWoLots.length} Parti)`,
                          `Entered Addresses for This Work Order (${selectedPlanWoLots.length} Lots)`,
                        )}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        {L(
                          'Yanlışlık varsa Düzenle veya Sil ile düzeltebilirsiniz',
                          'Use Edit or Delete to fix any mistakes',
                        )}
                      </span>
                    </div>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {selectedPlanWoLots.map((lot) => {
                        const isCurrentlyEditing = editingLot?.id === lot.id;
                        const isPendingPool = lot.status === 'planlandi';
                        return (
                          <div
                            key={lot.id}
                            className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                              isCurrentlyEditing
                                ? 'border-amber-400 dark:border-amber-600 bg-amber-50/70 dark:bg-amber-950/30'
                                : 'border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/50'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {lot.code}
                                </span>
                                <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                                  {lot.quantity} {L('ad', 'pcs')}
                                </span>
                                <span className="text-slate-300 dark:text-slate-600">·</span>
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {lot.routeZone}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold ${
                                    lot.status === 'teslim_edildi'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : lot.status === 'yolda'
                                        ? 'text-blue-700 dark:text-blue-400'
                                        : lot.status === 'araca_yuklendi'
                                          ? 'text-amber-700 dark:text-amber-400'
                                          : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  ({getLocalizedDispatchLotStatus(lot.status, lang)})
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {lot.destinationLabel} · {lot.avmWindowStart}–{lot.avmWindowEnd}
                              </div>
                            </div>

                            {canEdit && (isPendingPool || isAdmin) && (
                              <div className="flex items-center gap-1 shrink-0">
                                {isPendingPool && (
                                  <button
                                    type="button"
                                    onClick={() => startEditLot(lot)}
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-700 dark:text-slate-200 rounded cursor-pointer"
                                    title={L('Adresi veya Adedi Düzenle', 'Edit Address or Quantity')}
                                  >
                                    <Pencil className="w-3 h-3" />
                                    <span>{L('Düzenle', 'Edit')}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteLot(lot)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-red-300 dark:hover:border-red-800 hover:text-red-600 dark:hover:text-red-400 text-slate-600 dark:text-slate-300 rounded cursor-pointer"
                                  title={L(
                                    'Adresten Vazgeç ve Bakiyeye İade Et',
                                    'Remove Address & Return to Balance',
                                  )}
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{L('Sil', 'Delete')}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                </>
                );
              })()}
            </div>
          </div>

          {/* Step B: Unified Vehicle Loading Pool (Route Consolidation vs Product Grouping vs List) */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-800/60">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-slate-900 dark:text-slate-100" />
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    {L(
                      `Adım 2 · Adreslere Göre Grupla & Araca Yükle (${unstagedPendingLots.length} Hazır Parti)`,
                      `Step 2 · Group by Address & Load Vehicle (${unstagedPendingLots.length} Ready Lots)`,
                    )}
                  </span>
                </div>

                {/* Mode Switcher */}
                <div className="inline-flex flex-wrap bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-0.5 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setLoadingMode('rotaya_gore');
                      setPoolViewMode('rotaya_gore');
                    }}
                    className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
                      poolViewMode === 'rotaya_gore'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {L('Adrese / Güzergaha Göre', 'By Address / Route')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLoadingMode('urune_gore');
                      setPoolViewMode('urune_gore');
                    }}
                    className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
                      poolViewMode === 'urune_gore'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {L('İş Emri / Ürüne Göre', 'By Work Order / Product')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPoolViewMode('liste')}
                    className={`px-3 py-1.5 rounded-md font-semibold cursor-pointer transition-colors ${
                      poolViewMode === 'liste'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {L(`Tüm Partiler (${stage1Kpis.totalLots})`, `All Lots (${stage1Kpis.totalLots})`)}
                  </button>
                </div>

                {poolViewMode === 'urune_gore' && (
                  <div className="inline-flex bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 p-0.5 rounded-lg text-[11px]">
                    <button
                      type="button"
                      onClick={() => setProductGroupBy('stand_type')}
                      className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                        productGroupBy === 'stand_type'
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {L('Stand Tipine Göre', 'By Display Type')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setProductGroupBy('work_order')}
                      className={`px-2.5 py-1 rounded font-medium cursor-pointer ${
                        productGroupBy === 'work_order'
                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100 font-semibold'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {L('İş Emrine Göre', 'By Work Order')}
                    </button>
                  </div>
                )}
              </div>

              {stops.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveStage('engine')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                >
                  <span>
                    {L(`Aktif Rotaya Geç (${stops.length} Durak)`, `Go to Active Route (${stops.length} Stops)`)}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {poolViewMode !== 'liste' ? (
              <div className="p-4">
                {unstagedPendingLots.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg space-y-2">
                    <div>
                      {L(
                        'Araç bekleyen yeni parti bulunmuyor. Yukarıdan bir iş emri seçip tek tıkla havuza ekleyin veya "Tüm Partiler" görünümünden yoldaki/teslim edilen partileri inceleyin.',
                        'No new lots awaiting a vehicle. Select a work order above to add one to the pool, or check "All Lots" to inspect in-transit/delivered lots.',
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {(poolViewMode === 'rotaya_gore' ? groupedByRouteZone : groupedByProduct).map(
                      (grp) => {
                        const checkedLots = grp.lots.filter((l) => isLotChecked(l.id));
                        const checkedStands = checkedLots.reduce((s, l) => s + l.quantity, 0);
                        const checkedVol = checkedLots.reduce(
                          (s, l) => s + l.estimatedVolumeM3,
                          0,
                        );
                        const checkedKg = checkedLots.reduce(
                          (s, l) => s + l.estimatedWeightKg,
                          0,
                        );
                        const dynamicFit = recommendBestFleetVehicle(
                          checkedVol,
                          checkedKg,
                          data.vehicles,
                        );
                        const overrideId = groupVehicleOverride[grp.key];
                        const activeVehicle =
                          (overrideId
                            ? data.vehicles.find((v) => v.id === overrideId)
                            : dynamicFit.vehicle) || null;
                        const activeProfile = activeVehicle
                          ? VEHICLE_PROFILES[activeVehicle.vehicleType]
                          : VEHICLE_PROFILES[dynamicFit.suggestedType];
                        const utilPct = Math.round(
                          Math.max(
                            (checkedVol / activeProfile.maxVolumeM3) * 100,
                            (checkedKg / activeProfile.maxWeightKg) * 100,
                          ),
                        );

                        return (
                          <div
                            key={grp.key}
                            className="border border-slate-200 dark:border-slate-700 rounded-xl p-4 flex flex-col justify-between gap-3 bg-slate-50/40 dark:bg-slate-800/40"
                          >
                            <div className="space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div>
                                  <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                                    {grp.label}
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    {grp.lots.length} {L('parti', 'lots')} · {grp.totalStands}{' '}
                                    {L('stant', 'displays')} · {grp.totalVol.toFixed(2)} m³ ·{' '}
                                    {grp.totalKg.toFixed(0)} kg
                                  </div>
                                </div>
                                <span
                                  className={`text-[11px] font-mono font-semibold whitespace-nowrap tabular-nums ${
                                    utilPct > 100
                                      ? 'text-red-600 dark:text-red-400'
                                      : utilPct > 85
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-emerald-700 dark:text-emerald-400'
                                  }`}
                                >
                                  {L(`%${utilPct} dolu`, `${utilPct}% full`)}
                                </span>
                              </div>

                              {/* Inline Fleet Vehicle Selector */}
                              {data.vehicles.length > 0 && (
                                <div className="space-y-1">
                                  <select
                                    value={activeVehicle?.id || ''}
                                    onChange={(e) =>
                                      setGroupVehicleOverride((prev) => ({
                                        ...prev,
                                        [grp.key]: e.target.value,
                                      }))
                                    }
                                    className="w-full px-2.5 py-1.5 text-[11px] font-medium bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="">
                                      {L('Önerilen Tip:', 'Suggested Type:')}{' '}
                                      {getLocalizedVehicleProfileLabel(activeProfile.id, lang).split(
                                        ' (',
                                      )[0]}
                                    </option>
                                    {data.vehicles
                                      .slice()
                                      .sort((a, b) =>
                                        a.code.localeCompare(b.code, lang === 'en' ? 'en' : 'tr'),
                                      )
                                      .map((v) => (
                                        <option key={v.id} value={v.id}>
                                          [{v.code}] {v.plate} ·{' '}
                                          {getLocalizedVehicleProfileLabel(v.vehicleType, lang).split(
                                            ' (',
                                          )[0]}{' '}
                                          ({getLocalizedVehicleStatus(v.status, lang)})
                                        </option>
                                      ))}
                                  </select>
                                </div>
                              )}

                              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                                {grp.lots.map((lot) => {
                                  const checked = isLotChecked(lot.id);
                                  return (
                                    <div
                                      key={lot.id}
                                      className={`flex items-start gap-2 p-2 rounded-lg border text-[11px] transition-colors ${
                                        checked
                                          ? 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-600'
                                          : 'bg-slate-100/70 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 opacity-75'
                                      }`}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggleLotSelection(lot.id)}
                                        className="accent-slate-900 dark:accent-slate-100 mt-0.5 shrink-0 cursor-pointer"
                                      />
                                      <div
                                        onClick={() => toggleLotSelection(lot.id)}
                                        className="min-w-0 flex-1 cursor-pointer"
                                      >
                                        <div className="flex items-center justify-between gap-1">
                                          <span className="font-mono font-bold text-slate-900 dark:text-slate-100 truncate">
                                            {lot.code} · {lot.workOrderCode}
                                          </span>
                                          <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums shrink-0">
                                            {lot.quantity} {L('ad', 'pcs')}
                                          </span>
                                        </div>
                                        <div className="text-slate-700 dark:text-slate-300 font-medium truncate">
                                          {lot.brandName} · {getLocalizedStandType(lot.standType, lang)}
                                        </div>
                                        <div className="text-slate-500 dark:text-slate-400 truncate">
                                          {lot.destinationLabel} · {L('AVM', 'Mall')}{' '}
                                          {lot.avmWindowStart}–{lot.avmWindowEnd}
                                        </div>
                                      </div>
                                      {canEdit && (
                                        <div className="flex items-center gap-0.5 shrink-0">
                                          <button
                                            type="button"
                                            onClick={() => startEditLot(lot)}
                                            className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                            title={L('Adresi veya Adedi Düzenle', 'Edit Address or Quantity')}
                                          >
                                            <Pencil className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteLot(lot)}
                                            className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                                            title={L('Vazgeç / Partiyi Sil', 'Cancel / Delete Lot')}
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={stagingLotsBusy || checkedLots.length === 0}
                              onClick={() =>
                                void stageDispatchLotsToRoute(
                                  checkedLots,
                                  poolViewMode === 'rotaya_gore' ? 'rotaya_gore' : 'urune_gore',
                                  poolViewMode === 'rotaya_gore'
                                    ? L(
                                        `${grp.label} Konsolide Dağıtım Rotası`,
                                        `${grp.label} Consolidated Delivery Route`,
                                      )
                                    : L(
                                        `${grp.label} Ürün Sevkiyat Rotası`,
                                        `${grp.label} Product Dispatch Route`,
                                      ),
                                  activeVehicle?.id,
                                )
                              }
                              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-50 cursor-pointer"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              <span>
                                {stagingLotsBusy
                                  ? L('Rota Çiziliyor...', 'Building Route...')
                                  : L(
                                      `Araca Yükle & Rota Çiz → (${checkedStands} ad · ${checkedVol.toFixed(1)} m³)`,
                                      `Load Vehicle & Plan Route → (${checkedStands} pcs · ${checkedVol.toFixed(1)} m³)`,
                                    )}
                              </span>
                            </button>
                          </div>
                        );
                      },
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2 bg-slate-50/40 dark:bg-slate-800/40">
                  {[
                    {
                      id: 'planlandi' as const,
                      label: L(
                        `Araç Bekleyen (${stage1Kpis.pendingCount})`,
                        `Awaiting Vehicle (${stage1Kpis.pendingCount})`,
                      ),
                    },
                    {
                      id: 'yuklu_yolda' as const,
                      label: L(
                        `Yüklü / Yolda (${stage1Kpis.loadedOrTransitCount})`,
                        `Loaded / In Transit (${stage1Kpis.loadedOrTransitCount})`,
                      ),
                    },
                    {
                      id: 'teslim_edildi' as const,
                      label: L(
                        `Teslim Edilen (${stage1Kpis.deliveredCount})`,
                        `Delivered (${stage1Kpis.deliveredCount})`,
                      ),
                    },
                    {
                      id: 'hepsi' as const,
                      label: L(`Tümü (${stage1Kpis.totalLots})`, `All (${stage1Kpis.totalLots})`),
                    },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setLotFilterStatus(tab.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md border cursor-pointer ${
                        lotFilterStatus === tab.id
                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3 font-medium">{L('Parti', 'Lot')}</th>
                        <th className="py-2.5 px-3 font-medium">
                          {L('İş Emri & Marka', 'Work Order & Brand')}
                        </th>
                        <th className="py-2.5 px-3 font-medium">
                          {L('Stand & Adet', 'Display & Qty')}
                        </th>
                        <th className="py-2.5 px-3 font-medium">{L('Güzergah', 'Route Zone')}</th>
                        <th className="py-2.5 px-3 font-medium">
                          {L('Teslimat Noktası', 'Delivery Point')}
                        </th>
                        <th className="py-2.5 px-3 font-medium text-right">
                          {L('Tahmini Yük', 'Est. Load')}
                        </th>
                        <th className="py-2.5 px-3 font-medium">
                          {L('Durum / Rota', 'Status / Route')}
                        </th>
                        <th className="py-2.5 px-3 font-medium text-right">{L('İşlem', 'Action')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {filteredPoolLots.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-8 text-center text-slate-500 dark:text-slate-400">
                            {L(
                              'Bu filtrede sevkiyat partisi bulunmuyor.',
                              'No dispatch lots found in this filter.',
                            )}
                          </td>
                        </tr>
                      ) : (
                        filteredPoolLots.map((lot) => (
                          <tr key={lot.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                            <td className="py-2.5 px-3 font-mono font-bold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {lot.code}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                {lot.workOrderCode}
                              </div>
                              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                {lot.brandName}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                                {lot.quantity} {L('Adet', 'pcs')}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {getLocalizedStandType(lot.standType, lang)}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap font-medium text-slate-800 dark:text-slate-200">
                              {lot.routeZone}
                            </td>
                            <td className="py-2.5 px-3">
                              <div className="font-medium text-slate-900 dark:text-slate-100 truncate max-w-[200px]">
                                {lot.destinationLabel}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                {L('AVM:', 'Mall:')} {lot.avmWindowStart}–{lot.avmWindowEnd}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                              <div>
                                {lot.estimatedVolumeM3.toFixed(2)} m³ ·{' '}
                                {lot.estimatedWeightKg.toFixed(0)} kg
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {lot.packageCount} {L('kap', 'pkgs')}
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`text-[11px] font-semibold ${
                                  lot.status === 'teslim_edildi'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : lot.status === 'yolda'
                                      ? 'text-blue-700 dark:text-blue-400'
                                      : lot.status === 'araca_yuklendi'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : 'text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                {getLocalizedDispatchLotStatus(lot.status, lang)}
                              </span>
                              {lot.routeCode && (
                                <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                  {lot.routeCode} {lot.vehiclePlate ? `· ${lot.vehiclePlate}` : ''}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                {lot.status === 'planlandi' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void stageDispatchLotsToRoute(
                                        [lot],
                                        'rotaya_gore',
                                        L(
                                          `${lot.routeZone} Sevkiyat Rotası`,
                                          `${lot.routeZone} Dispatch Route`,
                                        ),
                                      )
                                    }
                                    className="px-2 py-1 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                                  >
                                    {L('Araca Yükle', 'Load Vehicle')}
                                  </button>
                                )}
                                {canEdit && lot.status === 'planlandi' && (
                                  <button
                                    type="button"
                                    onClick={() => startEditLot(lot)}
                                    className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                                    title={L('Adresi veya Adedi Düzenle', 'Edit Address or Quantity')}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {canEdit && (lot.status === 'planlandi' || isAdmin) && (
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteLot(lot)}
                                    className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                    title={L('Vazgeç / Partiyi Sil', 'Cancel / Delete Lot')}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* STAGE 2: HARİTA, ROTA OPTİMİZASYONU & CANLI TAKİP                     */}
      {/* ===================================================================== */}
      {activeStage === 'engine' && (
        <div className="space-y-6">
          {stops.length === 0 && unstagedPendingLots.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-700 dark:text-slate-300">
                {L('Araç bekleyen ', '')}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {L(
                    `${unstagedPendingLots.length} sevkiyat partisi`,
                    `${unstagedPendingLots.length} dispatch lots`,
                  )}
                </strong>{' '}
                {L(
                  'havuzda hazır. İsterseniz 1. Adres & Araç Yükleme sekmesinden tek tıkla yükleyebilir, isterseniz aşağıdan manuel durak ekleyebilirsiniz.',
                  'are ready in the pool awaiting a vehicle. Load them in one click from Step 1 Address & Loading, or add stops manually below.',
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveStage('planning')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
              >
                <Split className="w-3.5 h-3.5" />
                <span>{L('Adres & Yükleme Havuzuna Dön', 'Back to Address & Loading Pool')}</span>
              </button>
            </div>
          )}

          {/* Top Route Config & KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('Toplam Mesafe & Sürüş', 'Total Distance & Drive')}
              </div>
              <div className="mt-1 text-xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {totalDistanceKm.toFixed(1)} km
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {totalDriveMinutes} {L('dk sürüş', 'min drive')} · {totalLoad.installMinutes}{' '}
                {L('dk kurulum', 'min install')}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('Yakıt & Otoyol Tahmini', 'Fuel & Toll Estimate')}
              </div>
              <div className="mt-1 text-xl font-display font-bold text-emerald-700 dark:text-emerald-400 tabular-nums">
                {formatCurrency(estimatedFuelCostTry)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {estimatedFuelLiters.toFixed(1)} L · {L('Köprü/Otoban:', 'Tolls:')}{' '}
                {formatCurrency(estimatedTollsTry)}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('Karbon Ayak İzi (CO₂)', 'Carbon Footprint (CO₂)')}
              </div>
              <div className="mt-1 text-xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {estimatedCo2Kg.toFixed(1)} kg
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {optimizationGoal === 'fuel_eco'
                  ? L('Eko-Rota Tasarrufu Aktif', 'Eco-Route Savings Active')
                  : L('Standart Rotalama', 'Standard Routing')}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('Araç Hacim & Tonaj Doluluğu', 'Vehicle Volume & Weight Load')}
              </div>
              <div
                className={`mt-1 text-xl font-display font-bold tabular-nums ${
                  isOverCapacity
                    ? 'text-red-600 dark:text-red-400'
                    : volumeUtilPct > 85 || weightUtilPct > 85
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {lang === 'en'
                  ? `${Math.max(volumeUtilPct, weightUtilPct)}%`
                  : `%${Math.max(volumeUtilPct, weightUtilPct)}`}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {totalLoad.volumeM3.toFixed(2)}/{vehicleProfile.maxVolumeM3} m³ ·{' '}
                {totalLoad.weightKg.toFixed(0)}/{vehicleProfile.maxWeightKg} kg
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {L('Canlı Konum & Durak', 'Live Location & Stops')}
              </div>
              <div className="mt-1 text-xl font-display font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {stops.length} {L('Durak', 'Stops')} ({totalLoad.stands} {L('ad', 'pcs')})
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {gpsBroadcastActive
                  ? L('Gerçek GPS Yayını Aktif', 'Live GPS Broadcast Active')
                  : simulating
                    ? L('Canlı Simülasyon Çalışıyor', 'Live Simulation Running')
                    : loadingMode === 'rotaya_gore'
                      ? L('Mod: Güzergaha Göre', 'Mode: By Route Zone')
                      : L('Mod: Ürüne Göre', 'Mode: By Product')}
              </div>
            </div>
          </div>

          {/* Main Planner Grid: Controls + Map */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left Panel: Parameters, Stops & Import */}
            <div className="xl:col-span-5 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm text-slate-900 dark:text-slate-100">
                      {L('2. Rota Parametreleri & Duraklar', '2. Route Parameters & Stops')}
                    </div>
                    {selectedRouteId && (
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {L('Düzenlenen Rota:', 'Editing Route:')} {routeCode}{' '}
                        <button
                          type="button"
                          onClick={handleStartNewRouteDraft}
                          className="underline text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 ml-1 cursor-pointer"
                        >
                          {L('Yeni Rota Başlat', 'Start New Route')}
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {canEdit && (
                      <button
                        type="button"
                        disabled={saving || stops.length === 0}
                        onClick={() => void handleSaveRouteCloud()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 cursor-pointer"
                      >
                        {savedNotice ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Save className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {saving
                            ? L('Kaydediliyor...', 'Saving...')
                            : savedNotice
                              ? L('Kaydedildi', 'Saved')
                              : L('Rotayı Kaydet', 'Save Route')}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={stops.length === 0}
                      onClick={() => setShowManifestModal(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg disabled:opacity-50 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{L('Manifesto', 'Manifest')}</span>
                    </button>
                  </div>
                </div>

                {/* Smart Vehicle Fit & Overflow Warning */}
                {stops.length > 0 && (
                  <div
                    className={`p-2.5 rounded-lg border text-[11px] space-y-1.5 ${
                      isOverCapacity
                        ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                        : 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-300'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isOverCapacity
                            ? L(
                                `Kapasite Aşıldı! (Hacim %${volumeUtilPct} · Tonaj %${weightUtilPct})`,
                                `Capacity Exceeded! (Vol ${volumeUtilPct}% · Weight ${weightUtilPct}%)`,
                              )
                            : L(
                                `Yük Kapasitesi Uygun (Hacim %${volumeUtilPct} · Tonaj %${weightUtilPct})`,
                                `Load Capacity OK (Vol ${volumeUtilPct}% · Weight ${weightUtilPct}%)`,
                              )}
                        </span>
                      </span>
                      {smartFleetRecommendation.vehicle &&
                        smartFleetRecommendation.vehicle.id !== vehicleId && (
                          <button
                            type="button"
                            onClick={() => {
                              const v = smartFleetRecommendation.vehicle;
                              if (!v) return;
                              setVehicleId(v.id);
                              setVehicleType(v.vehicleType);
                              setVehiclePlate(v.plate);
                              if (v.assignedDriverName) setDriverName(v.assignedDriverName);
                              if (v.assignedDriverPhone) setDriverPhone(v.assignedDriverPhone);
                            }}
                            className="px-2 py-0.5 rounded bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-semibold hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
                          >
                            {L(
                              `Önerilen: ${smartFleetRecommendation.vehicle.plate} Seç`,
                              `Suggested: Select ${smartFleetRecommendation.vehicle.plate}`,
                            )}
                          </button>
                        )}
                    </div>
                    {isOverCapacity && (
                      <div>
                        {L(
                          `Seçili ${getLocalizedVehicleProfileLabel(vehicleType, lang)} sınırı aşılıyor. Daha büyük araç seçin veya durakların bir kısmını başka sefere bölün.`,
                          `Selected ${getLocalizedVehicleProfileLabel(vehicleType, lang)} limit is exceeded. Choose a larger vehicle or split stops into another trip.`,
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="col-span-2">
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Rota Adı', 'Route Name')}
                    </label>
                    <input
                      value={routeTitle}
                      onChange={(e) => setRouteTitle(e.target.value)}
                      placeholder={L(
                        'Örn: İstanbul Avrupa AVM Dağıtım Turu',
                        'e.g., Istanbul Europe Mall Delivery Tour',
                      )}
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-medium bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Fabrika Çıkış Noktası', 'Factory Origin')}
                    </label>
                    <input
                      value={originAddress}
                      onChange={(e) => setOriginAddress(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  {(() => {
                    const sortedFleet = [...data.vehicles].sort((a, b) =>
                      a.code.localeCompare(b.code, lang === 'en' ? 'en' : 'tr'),
                    );
                    const selectedVeh = data.vehicles.find((v) => v.id === vehicleId);
                    const vehAlert = selectedVeh ? getVehicleAlerts(selectedVeh) : null;
                    return (
                      <div className="col-span-2 p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="font-semibold text-slate-800 dark:text-slate-200">
                            {L(
                              `Filodan Araç Kartı Seç (${sortedFleet.length} araç)`,
                              `Select Fleet Vehicle (${sortedFleet.length} vehicles)`,
                            )}
                          </label>
                          {onOpenFleet && (
                            <button
                              type="button"
                              onClick={onOpenFleet}
                              className="text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 underline cursor-pointer"
                            >
                              {L('Araç Kartlarını Yönet', 'Manage Vehicles')}
                            </button>
                          )}
                        </div>
                        <select
                          value={vehicleId}
                          onChange={(e) => {
                            const vid = e.target.value;
                            setVehicleId(vid);
                            if (!vid) return;
                            const v = data.vehicles.find((item) => item.id === vid);
                            if (!v) return;
                            setVehicleType(v.vehicleType);
                            setVehiclePlate(v.plate);
                            if (v.assignedDriverName) setDriverName(v.assignedDriverName);
                            if (v.assignedDriverPhone) setDriverPhone(v.assignedDriverPhone);
                          }}
                          className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-medium text-slate-900 dark:text-slate-100"
                        >
                          <option value="">
                            {L('Manuel Araç & Plaka Girişi', 'Manual Vehicle & Plate Entry')}
                          </option>
                          {sortedFleet.map((v) => (
                            <option key={v.id} value={v.id}>
                              [{v.code}] {v.plate} · {v.name} (
                              {getLocalizedVehicleStatus(v.status, lang)})
                            </option>
                          ))}
                        </select>
                        {vehAlert && vehAlert.level !== 'ok' && (
                          <div
                            className={`p-2 rounded border text-[11px] flex items-start gap-1.5 ${
                              vehAlert.level === 'critical'
                                ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-300'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-semibold">
                                {L('Araç Uyarısı: ', 'Vehicle Alert: ')}
                              </span>
                              {vehAlert.reasons.join(' · ')}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Araç Tipi', 'Vehicle Type')}
                    </label>
                    <select
                      value={vehicleType}
                      onChange={(e) =>
                        setVehicleType(e.target.value as ShipmentRouteVehicleType)
                      }
                      className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      {Object.values(VEHICLE_PROFILES).map((vp) => (
                        <option key={vp.id} value={vp.id}>
                          {getLocalizedVehicleProfileLabel(vp.id, lang)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Optimizasyon Hedefi', 'Optimization Goal')}
                    </label>
                    <select
                      value={optimizationGoal}
                      onChange={(e) =>
                        setOptimizationGoal(e.target.value as RouteOptimizationGoal)
                      }
                      className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="avm_time_window">
                        {L('AVM Varış Saati Öncelikli', 'Mall Dock Window Priority')}
                      </option>
                      <option value="fuel_eco">
                        {L('Yakıt Tasarrufu (Eko-Rota)', 'Fuel Savings (Eco-Route)')}
                      </option>
                      <option value="fastest">
                        {L('En Hızlı (Canlı Trafik)', 'Fastest (Live Traffic)')}
                      </option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Çıkış Tarih & Saat', 'Departure Date & Time')}
                    </label>
                    <input
                      type="datetime-local"
                      value={departureTimeIso}
                      onChange={(e) => setDepartureTimeIso(e.target.value)}
                      className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-mono text-[11px] bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Yakıt Fiyatı (₺/L)', 'Fuel Price (₺/L)')}
                    </label>
                    <input
                      type="number"
                      step="0.5"
                      min={1}
                      value={fuelPricePerLiter}
                      onChange={(e) => setFuelPricePerLiter(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Plaka', 'License Plate')}
                    </label>
                    <input
                      value={vehiclePlate}
                      onChange={(e) => setVehiclePlate(e.target.value.toUpperCase())}
                      placeholder={L('Örn: 34 CRS 102', 'e.g., 34 CRS 102')}
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg font-mono bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      {L('Sürücü Adı', 'Driver Name')}
                    </label>
                    <input
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder={L('Örn: Murat Kaya', 'e.g., Murat Kaya')}
                      className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-700 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={avoidTolls}
                      onChange={(e) => setAvoidTolls(e.target.checked)}
                      className="accent-slate-900 dark:accent-slate-100"
                    />
                    <span>{L('Ücretli Geçişten Kaçın', 'Avoid Tolls')}</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={avoidHighways}
                      onChange={(e) => setAvoidHighways(e.target.checked)}
                      className="accent-slate-900 dark:accent-slate-100"
                    />
                    <span>{L('Otoyoldan Kaçın', 'Avoid Highways')}</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={returnToFactory}
                      onChange={(e) => setReturnToFactory(e.target.checked)}
                      className="accent-slate-900 dark:accent-slate-100"
                    />
                    <span>{L('Fabrikaya Dönüş Dahil', 'Include Return to Factory')}</span>
                  </label>
                </div>

                {/* Add Stop via Places Autocomplete OR Optional WorkOrder Import */}
                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder={L(
                        'Ek AVM, mağaza veya adres ekle (Örn: Zorlu Center)...',
                        'Add extra mall, store or address (e.g., Zorlu Center)...',
                      )}
                      className="w-full pl-8 pr-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-xs focus:outline-none focus:border-slate-400 dark:focus:border-slate-500 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                    />
                    {searchingPlaces && (
                      <span className="text-[10px] text-slate-400 dark:text-slate-500 absolute right-3 top-1/2 -translate-y-1/2">
                        {L('Aranıyor...', 'Searching...')}
                      </span>
                    )}
                    {suggestions.length > 0 && (
                      <div className="absolute left-0 right-0 top-full mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg z-30 max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                        {suggestions.map((sg, idx) => {
                          const main =
                            sg.placePrediction?.mainText?.text || L('Lokasyon', 'Location');
                          const sec = sg.placePrediction?.secondaryText?.text || '';
                          return (
                            <button
                              key={sg.placePrediction?.placeId || idx}
                              type="button"
                              onClick={() => void handleSelectSuggestion(sg)}
                              className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs cursor-pointer"
                            >
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {main}
                              </div>
                              {sec && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {sec}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setShowMoreEngineStops((v) => !v)}
                      className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 underline cursor-pointer"
                    >
                      {showMoreEngineStops
                        ? L('İş Emrinden Aktarımı Gizle', 'Hide Work Order Import')
                        : L(
                            '+ İş Emrinden Doğrudan Durak Aktar (Opsiyonel)',
                            '+ Import Stop Directly from Work Order (Optional)',
                          )}
                    </button>
                  </div>

                  {showMoreEngineStops && (
                    <div className="flex items-center gap-2">
                      <select
                        value={importWorkOrderId}
                        onChange={(e) => setImportWorkOrderId(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100"
                      >
                        <option value="">{L('İş Emri Seçin...', 'Select Work Order...')}</option>
                        {data.workOrders.map((wo) => (
                          <option key={wo.id} value={wo.id}>
                            {wo.code} · {wo.brandName} · {wo.quantity} {L('ad', 'pcs')}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!importWorkOrderId}
                        onClick={() => void handleImportWorkOrder()}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{L('Ekle', 'Add')}</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  disabled={calculating || stops.length === 0}
                  onClick={() => void handleOptimizeRoute()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg disabled:opacity-50 cursor-pointer"
                >
                  <RouteIcon className="w-4 h-4" />
                  <span>
                    {calculating
                      ? L(
                          'Google Maps ile Rota Optimize Ediliyor...',
                          'Optimizing Route via Google Maps...',
                        )
                      : L(
                          'Rotayı Optimize Et & AVM / Yakıt Hesapla',
                          'Optimize Route & Calc Dock / Fuel',
                        )}
                  </span>
                </button>
              </div>

              {hasAnyWindowViolation && (
                <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-xl text-xs text-amber-900 dark:text-amber-300 flex items-center justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      {L(
                        'Bazı AVM duraklarına varış saati gece mal kabul penceresi dışında kalıyor.',
                        'Arrival times for some mall stops fall outside the night dock receiving window.',
                      )}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleSuggestAvmDeparture}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-amber-900 dark:bg-amber-700 text-white rounded-lg hover:bg-amber-800 dark:hover:bg-amber-600 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {L('Çıkış Saatini Uyarla', 'Adjust Departure Time')}
                  </button>
                </div>
              )}

              {engineNotice && (
                <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-xl text-xs text-emerald-900 dark:text-emerald-300">
                  {engineNotice}
                </div>
              )}

              {engineError && (
                <div className="p-3 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl text-xs text-red-700 dark:text-red-300">
                  {engineError}
                </div>
              )}

              {/* Stops Queue */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {L(`Araca Yüklenen Duraklar (${stops.length})`, `Stops Loaded on Vehicle (${stops.length})`)}
                  </div>
                  {stops.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setStops([]);
                        setComputedRoute(null);
                      }}
                      className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                    >
                      {L('Durakları Temizle', 'Clear Stops')}
                    </button>
                  )}
                </div>

                {stops.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-700 rounded-lg">
                    {L(
                      '1. Adres & Araç Yükleme sekmesinden parti yükleyin veya yukarıdan AVM/mağaza arayın.',
                      'Load lots from Step 1 Address & Loading, or search for a mall/store above.',
                    )}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                    {stops.map((st, idx) => (
                      <div
                        key={st.id}
                        className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                          st.windowWarning
                            ? 'border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/30'
                            : 'border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="w-5 h-5 rounded-full bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 font-mono text-[10px] font-bold inline-flex items-center justify-center shrink-0">
                                {idx + 1}
                              </span>
                              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {st.placeName}
                              </span>
                              {st.workOrderCode && (
                                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                  · {st.workOrderCode}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 pl-6">
                              {st.address}
                            </div>
                            {(st.standType || st.routeZone) && (
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 pl-6 mt-0.5">
                                {[
                                  st.brandName,
                                  st.standType ? getLocalizedStandType(st.standType, lang) : '',
                                  st.routeZone,
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {idx > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setStops((prev) => {
                                    const arr = [...prev];
                                    [arr[idx - 1], arr[idx]] = [arr[idx], arr[idx - 1]];
                                    return arr.map((x, i) => ({ ...x, sequence: i + 1 }));
                                  })
                                }
                                className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 cursor-pointer"
                                title={L('Yukarı Taşı', 'Move Up')}
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {idx < stops.length - 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setStops((prev) => {
                                    const arr = [...prev];
                                    [arr[idx + 1], arr[idx]] = [arr[idx], arr[idx + 1]];
                                    return arr.map((x, i) => ({ ...x, sequence: i + 1 }));
                                  })
                                }
                                className="p-1 text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-100 cursor-pointer"
                                title={L('Aşağı Taşı', 'Move Down')}
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setStops((prev) =>
                                  prev
                                    .filter((x) => x.id !== st.id)
                                    .map((x, i) => ({ ...x, sequence: i + 1 })),
                                )
                              }
                              className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                              title={L('Kaldır', 'Remove')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="pl-6 grid grid-cols-4 gap-1.5 text-[11px]">
                          <div>
                            <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                              {L('Stant', 'Displays')}
                            </span>
                            <input
                              type="number"
                              min={1}
                              value={st.standCount}
                              onChange={(e) =>
                                setStops((prev) =>
                                  prev.map((x) =>
                                    x.id === st.id
                                      ? { ...x, standCount: Number(e.target.value) }
                                      : x,
                                  ),
                                )
                              }
                              className="w-full px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                              {L('Kur.(dk)', 'Inst.(min)')}
                            </span>
                            <input
                              type="number"
                              min={5}
                              value={st.unloadInstallMinutes}
                              onChange={(e) =>
                                setStops((prev) =>
                                  prev.map((x) =>
                                    x.id === st.id
                                      ? { ...x, unloadInstallMinutes: Number(e.target.value) }
                                      : x,
                                  ),
                                )
                              }
                              className="w-full px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-slate-900 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                              {L('AVM Baş.', 'Dock Open')}
                            </span>
                            <input
                              type="time"
                              value={st.avmWindowStart}
                              onChange={(e) =>
                                setStops((prev) =>
                                  prev.map((x) =>
                                    x.id === st.id ? { ...x, avmWindowStart: e.target.value } : x,
                                  ),
                                )
                              }
                              className="w-full px-1 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-[10px] text-slate-900 dark:text-slate-100"
                            />
                          </div>
                          <div>
                            <span className="text-slate-400 dark:text-slate-500 block text-[10px]">
                              {L('AVM Bit.', 'Dock Close')}
                            </span>
                            <input
                              type="time"
                              value={st.avmWindowEnd}
                              onChange={(e) =>
                                setStops((prev) =>
                                  prev.map((x) =>
                                    x.id === st.id ? { ...x, avmWindowEnd: e.target.value } : x,
                                  ),
                                )
                              }
                              className="w-full px-1 py-0.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-[10px] text-slate-900 dark:text-slate-100"
                            />
                          </div>
                        </div>

                        {st.etaIso && (
                          <div className="pl-6 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono pt-1">
                            <span className="text-slate-700 dark:text-slate-300">
                              {L('Varış:', 'ETA:')}{' '}
                              <strong className="text-slate-900 dark:text-slate-100">
                                {formatClock(st.etaIso, lang)}
                              </strong>{' '}
                              · {L('Çıkış:', 'ETD:')} {formatClock(st.etdIso, lang)} (
                              {st.legDistanceKm} km / {st.legDurationMin} {L('dk', 'min')})
                            </span>
                            {st.windowWarning && (
                              <span className="text-amber-800 dark:text-amber-400 font-sans font-medium">
                                {st.windowWarning}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Right Panel: Interactive Google Map + Live Tracking Bar */}
            <div className="xl:col-span-7 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-slate-800 dark:text-slate-200" />
                    <div>
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {L(
                          'Canlı Rota Haritası & Sürücü Telemetrisi',
                          'Live Route Map & Driver Telemetry',
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {liveGps
                          ? `${L('Araç Konumu:', 'Vehicle Location:')} ${liveGps.lat.toFixed(4)}, ${liveGps.lng.toFixed(4)} · ${
                              liveGps.speedKmh || 0
                            } ${L('km/sa', 'km/h')} ${
                              liveGps.isSimulated
                                ? L('(Simülasyon)', '(Simulation)')
                                : L('(Gerçek GPS)', '(Live GPS)')
                            }`
                          : L(
                              'Fabrika çıkışı, AVM durakları ve gerçek zamanlı araç konumu',
                              'Factory origin, mall stops, and real-time vehicle location',
                            )}
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={toggleLiveGps}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                        gpsBroadcastActive
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <Radio className="w-3.5 h-3.5" />
                      <span>
                        {gpsBroadcastActive
                          ? L('GPS Yayını Durdur', 'Stop GPS Broadcast')
                          : L('Sürücü GPS Yayını Aç', 'Start Driver GPS')}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={toggleSimulation}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                        simulating
                          ? 'bg-amber-600 text-white'
                          : 'bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950'
                      }`}
                    >
                      {simulating ? (
                        <Square className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {simulating
                          ? L('Simülasyonu Durdur', 'Stop Simulation')
                          : L('Canlı Simülasyon Testi', 'Live Simulation Test')}
                      </span>
                    </button>
                  </div>
                </div>

                <div className="h-[520px] w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 relative">
                  <GoogleMap
                    mapId="DEMO_MAP_ID"
                    internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
                    defaultCenter={originCoords}
                    defaultZoom={10}
                    gestureHandling="greedy"
                    style={{ width: '100%', height: '100%' }}
                  >
                    <RoutePolylineLayer route={computedRoute} />

                    {/* Factory Origin Marker */}
                    <AdvancedMarker
                      position={originCoords}
                      title={L('Cross Yapı Fabrika Çıkışı', 'Cross Yapi Factory Origin')}
                    >
                      <Pin
                        background="#0f172a"
                        borderColor="#ffffff"
                        glyphColor="#ffffff"
                        glyph="F"
                      />
                    </AdvancedMarker>

                    {/* Stop Markers */}
                    {stops.map((st, idx) => (
                      <AdvancedMarker
                        key={st.id}
                        position={{ lat: st.lat, lng: st.lng }}
                        title={`${idx + 1}. ${st.placeName}`}
                        onClick={() => setSelectedPinStopId(st.id)}
                      >
                        <Pin
                          background={st.windowWarning ? '#d97706' : '#059669'}
                          borderColor="#ffffff"
                          glyphColor="#ffffff"
                          glyph={String(idx + 1)}
                        />
                      </AdvancedMarker>
                    ))}

                    {/* Live Truck Marker */}
                    {liveGps && (
                      <AdvancedMarker
                        position={{ lat: liveGps.lat, lng: liveGps.lng }}
                        title={L(
                          `Canlı Araç (${vehiclePlate || 'Filo'})`,
                          `Live Vehicle (${vehiclePlate || 'Fleet'})`,
                        )}
                      >
                        <div className="px-2 py-1 rounded-full bg-blue-600 text-white border-2 border-white shadow-md flex items-center gap-1 text-[11px] font-bold">
                          <Truck className="w-3.5 h-3.5" />
                          <span>{vehiclePlate || L('FILO', 'FLEET')}</span>
                        </div>
                      </AdvancedMarker>
                    )}

                    {selectedPinStop && (
                      <InfoWindow
                        position={{ lat: selectedPinStop.lat, lng: selectedPinStop.lng }}
                        onCloseClick={() => setSelectedPinStopId(null)}
                      >
                        <div className="text-xs text-slate-900 space-y-1 max-w-[220px]">
                          <div className="font-bold">
                            #{selectedPinStop.sequence} · {selectedPinStop.placeName}
                          </div>
                          <div className="text-[11px] text-slate-600">
                            {selectedPinStop.address}
                          </div>
                          <div className="font-mono text-[11px]">
                            {selectedPinStop.standCount} {L('stand', 'displays')} ·{' '}
                            {L('Kabul:', 'Dock:')} {selectedPinStop.avmWindowStart}–
                            {selectedPinStop.avmWindowEnd}
                          </div>
                          {selectedPinStop.etaIso && (
                            <div className="font-mono text-[11px] font-semibold">
                              {L('Tahmini Varış:', 'Estimated Arrival:')}{' '}
                              {formatClock(selectedPinStop.etaIso, lang)}
                            </div>
                          )}
                        </div>
                      </InfoWindow>
                    )}
                  </GoogleMap>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                      <span>
                        {L('AVM gece kabul kontrolü aktif', 'Mall night dock check active')}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Fuel className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400" />
                      <span>
                        {L('Yük ağırlığı bazlı yakıt hesabı', 'Load-weight fuel calculation')}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Leaf className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      <span>{L('CO₂ emisyon takibi', 'CO₂ emission tracking')}</span>
                    </span>
                  </div>
                  {selectedRouteId && (
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {L('Aktif Kayıt:', 'Active Record:')} {routeCode}
                    </span>
                  )}
                </div>
              </div>

              {/* Saved Routes Table + Inline Delivery Tracking Drawer */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {L(
                        `Kayıtlı Sevkiyat Rotaları & Teslimat Takibi (${data.shipmentRoutes.length})`,
                        `Saved Dispatch Routes & Delivery Tracking (${data.shipmentRoutes.length})`,
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {L(
                        'Durak teslimatlarını işaretleyin — son durak teslim edildiğinde araç otomatik Müsait olur',
                        'Mark stop deliveries — when the final stop is delivered, the vehicle automatically becomes Available',
                      )}
                    </div>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-700 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3 font-medium">
                          {L('Kod / Rota', 'Code / Route')}
                        </th>
                        <th className="py-2.5 px-3 font-medium">
                          {L('Araç & Durak', 'Vehicle & Stops')}
                        </th>
                        <th className="py-2.5 px-3 font-medium text-right">
                          {L('Mesafe / Yakıt', 'Distance / Fuel')}
                        </th>
                        <th className="py-2.5 px-3 font-medium">{L('Durum', 'Status')}</th>
                        <th className="py-2.5 px-3 font-medium text-right">
                          {L('İşlem', 'Action')}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {data.shipmentRoutes.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-6 text-center text-slate-500 dark:text-slate-400"
                          >
                            {L(
                              'Henüz kayıtlı rota planı bulunmuyor. Durak ekleyip "Rotayı Kaydet" ile oluşturabilirsiniz.',
                              'No saved route plans yet. Add stops and click "Save Route" to create one.',
                            )}
                          </td>
                        </tr>
                      ) : (
                        data.shipmentRoutes.map((rt) => {
                          const deliveredStopsCount = rt.stops.filter(
                            (s) => s.status === 'teslim_edildi',
                          ).length;
                          const isTrackingOpen = expandedTrackingRouteId === rt.id;
                          const isBusy = routeActionBusyId === rt.id;
                          const bulkDraft = bulkDeliveryDrafts[rt.id] || {
                            receiverName: '',
                            deliveryNote: '',
                          };

                          return (
                            <Fragment key={rt.id}>
                              <tr className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                                <td className="py-2.5 px-3">
                                  <div className="flex items-center gap-1.5">
                                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                      {rt.code}
                                    </span>
                                    {rt.loadingMode && (
                                      <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                        ·{' '}
                                        {rt.loadingMode === 'rotaya_gore'
                                          ? L('Güzergah', 'Zone')
                                          : L('Ürün', 'Product')}
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-slate-700 dark:text-slate-300 truncate max-w-[200px]">
                                    {rt.title}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                  <div>
                                    {getLocalizedVehicleProfileLabel(rt.vehicleType, lang).split(
                                      ' (',
                                    )[0]}
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                    {rt.vehiclePlate || '-'} · {deliveredStopsCount}/
                                    {rt.stops.length} {L('teslim', 'delivered')}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-200">
                                  <div>{rt.totalDistanceKm.toFixed(1)} km</div>
                                  <div className="text-[11px] text-emerald-700 dark:text-emerald-400">
                                    {rt.estimatedFuelLiters.toFixed(1)} L (
                                    {formatCurrency(rt.estimatedFuelCostTry)})
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap">
                                  <span
                                    className={`font-medium ${
                                      rt.status === 'tamamlandi'
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : rt.status === 'yolda'
                                          ? 'text-blue-700 dark:text-blue-400'
                                          : 'text-amber-700 dark:text-amber-400'
                                    }`}
                                  >
                                    {rt.status === 'tamamlandi'
                                      ? L('Tamamlandı', 'Completed')
                                      : rt.status === 'yolda'
                                        ? L('Yolda (Canlı)', 'In Transit (Live)')
                                        : L('Planlandı', 'Planned')}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => handleLoadSavedRoute(rt)}
                                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded cursor-pointer"
                                    >
                                      <Navigation className="w-3 h-3" />
                                      <span>{L('Aç', 'Open')}</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedTrackingRouteId(isTrackingOpen ? null : rt.id)
                                      }
                                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded cursor-pointer border ${
                                        isTrackingOpen
                                          ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 border-slate-900 dark:border-slate-100'
                                          : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700'
                                      }`}
                                    >
                                      <span>
                                        {L('Teslimat', 'Delivery')} ({deliveredStopsCount}/
                                        {rt.stops.length})
                                      </span>
                                      {isTrackingOpen ? (
                                        <ChevronUp className="w-3 h-3" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3" />
                                      )}
                                    </button>
                                    {canEdit && rt.status === 'planlandi' && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleAdvanceRouteStatus(rt)}
                                        className="px-2 py-1 text-[11px] font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded hover:bg-slate-800 dark:hover:bg-white disabled:opacity-50 cursor-pointer"
                                      >
                                        {L('Yola Çıkar', 'Dispatch')}
                                      </button>
                                    )}
                                    {canDeleteRoutes && (
                                      <button
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleDeleteSavedRoute(rt)}
                                        className="p-1 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                                        title={L(
                                          'Rotayı Sil (Partileri Havuza İade Et)',
                                          'Delete Route (Return Lots to Pool)',
                                        )}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                              </tr>
                              {isTrackingOpen && (
                                <tr
                                  key={`${rt.id}-tracking`}
                                  className="bg-slate-50/70 dark:bg-slate-800/40"
                                >
                                  <td
                                    colSpan={5}
                                    className="p-3.5 border-t border-slate-200 dark:border-slate-800"
                                  >
                                    <div className="space-y-3">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="text-[11px] text-slate-600 dark:text-slate-400">
                                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                                            {L(
                                              'Sevkiyat Takip & Teslimat Girişi',
                                              'Dispatch Tracking & Delivery Entry',
                                            )}
                                          </span>{' '}
                                          · {rt.vehiclePlate || L('Plaka yok', 'No plate')}
                                          {rt.driverName
                                            ? ` · ${L('Sürücü:', 'Driver:')} ${rt.driverName}`
                                            : ''}
                                        </div>
                                        {canEdit &&
                                          rt.status !== 'tamamlandi' &&
                                          deliveredStopsCount < rt.stops.length && (
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <input
                                                value={bulkDraft.receiverName}
                                                onChange={(e) =>
                                                  setBulkDeliveryDrafts((prev) => ({
                                                    ...prev,
                                                    [rt.id]: {
                                                      ...bulkDraft,
                                                      receiverName: e.target.value,
                                                    },
                                                  }))
                                                }
                                                placeholder={L(
                                                  'Teslim Alan (Opsiyonel)',
                                                  'Receiver (Optional)',
                                                )}
                                                className="px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-36 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                              />
                                              <input
                                                value={bulkDraft.deliveryNote}
                                                onChange={(e) =>
                                                  setBulkDeliveryDrafts((prev) => ({
                                                    ...prev,
                                                    [rt.id]: {
                                                      ...bulkDraft,
                                                      deliveryNote: e.target.value,
                                                    },
                                                  }))
                                                }
                                                placeholder={L(
                                                  'Toplu Teslim Notu',
                                                  'Bulk Delivery Note',
                                                )}
                                                className="px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-40 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                              />
                                              <button
                                                type="button"
                                                disabled={isBusy}
                                                onClick={() => void handleCompleteAllStops(rt)}
                                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded disabled:opacity-50 cursor-pointer"
                                              >
                                                <Check className="w-3 h-3" />
                                                <span>
                                                  {L(
                                                    'Tümünü Teslim Et & Aracı Müsait Yap',
                                                    'Deliver All & Free Vehicle',
                                                  )}
                                                </span>
                                              </button>
                                            </div>
                                          )}
                                      </div>

                                      <div className="space-y-2">
                                        {rt.stops.map((st, idx) => {
                                          const isStopDelivered = st.status === 'teslim_edildi';
                                          const draftKey = `${rt.id}::${st.id}`;
                                          const draft = stopDeliveryDrafts[draftKey] || {
                                            receiverName: '',
                                            deliveryNote: '',
                                          };

                                          return (
                                            <div
                                              key={st.id}
                                              className={`p-2.5 rounded-lg border flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 ${
                                                isStopDelivered
                                                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/30'
                                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                                              }`}
                                            >
                                              <div className="min-w-0 space-y-0.5">
                                                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                                  <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                                                    #{idx + 1}
                                                  </span>
                                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                                    {st.placeName}
                                                  </span>
                                                  {st.workOrderCode && (
                                                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                                      · {st.workOrderCode}
                                                    </span>
                                                  )}
                                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                                    · {st.standCount} {L('ad', 'pcs')} ·{' '}
                                                    {L('AVM', 'Mall')} {st.avmWindowStart}–
                                                    {st.avmWindowEnd}
                                                    {st.etaIso
                                                      ? ` · ${L('Varış:', 'ETA:')} ${formatClock(st.etaIso, lang)}`
                                                      : ''}
                                                  </span>
                                                </div>
                                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                                  {st.address}
                                                </div>
                                                {isStopDelivered && (
                                                  <div className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium pt-0.5">
                                                    {L('Teslim Edildi', 'Delivered')}
                                                    {st.deliveredAtIso
                                                      ? ` (${formatClock(st.deliveredAtIso, lang)})`
                                                      : ''}
                                                    {st.receiverName
                                                      ? ` · ${L('Teslim Alan:', 'Receiver:')} ${st.receiverName}`
                                                      : ''}
                                                    {st.deliveryNote
                                                      ? ` · ${L('Not:', 'Note:')} ${st.deliveryNote}`
                                                      : ''}
                                                    {st.deliveredByName
                                                      ? ` · ${L('İşleyen:', 'Logged by:')} ${st.deliveredByName}`
                                                      : ''}
                                                  </div>
                                                )}
                                              </div>

                                              {!isStopDelivered && canEdit && (
                                                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                                  <input
                                                    value={draft.receiverName}
                                                    onChange={(e) =>
                                                      setStopDeliveryDrafts((prev) => ({
                                                        ...prev,
                                                        [draftKey]: {
                                                          ...draft,
                                                          receiverName: e.target.value,
                                                        },
                                                      }))
                                                    }
                                                    placeholder={L(
                                                      'Teslim Alan Adı',
                                                      'Receiver Name',
                                                    )}
                                                    className="px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-32 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                                  />
                                                  <input
                                                    value={draft.deliveryNote}
                                                    onChange={(e) =>
                                                      setStopDeliveryDrafts((prev) => ({
                                                        ...prev,
                                                        [draftKey]: {
                                                          ...draft,
                                                          deliveryNote: e.target.value,
                                                        },
                                                      }))
                                                    }
                                                    placeholder={L('Teslim Notu', 'Delivery Note')}
                                                    className="px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded w-36 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                                                  />
                                                  <button
                                                    type="button"
                                                    disabled={isBusy}
                                                    onClick={() =>
                                                      void handleMarkStopDelivered(rt, st.id)
                                                    }
                                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded disabled:opacity-50 cursor-pointer"
                                                  >
                                                    <Check className="w-3 h-3" />
                                                    <span>{L('Teslim Edildi', 'Delivered')}</span>
                                                  </button>
                                                </div>
                                              )}
                                            </div>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {showManifestModal && (
        <ManifestPrintModal
          routeTitle={routeTitle}
          routeCode={routeCode}
          originAddress={originAddress}
          vehicleLabel={getLocalizedVehicleProfileLabel(vehicleType, lang)}
          vehiclePlate={vehiclePlate}
          driverName={driverName}
          driverPhone={driverPhone}
          departureTimeIso={departureTimeIso}
          stops={stops}
          totalDistanceKm={totalDistanceKm}
          totalDriveMinutes={totalDriveMinutes}
          estimatedFuelLiters={estimatedFuelLiters}
          estimatedFuelCostTry={estimatedFuelCostTry}
          totalLoadVolumeM3={totalLoad.volumeM3}
          totalLoadWeightKg={totalLoad.weightKg}
          companyName={data.companySettings?.companyName || 'Cross Yapı Tasarım Ltd. Şti.'}
          onClose={() => setShowManifestModal(false)}
        />
      )}
    </div>
  );
}

export function ShippingRouteEngine(props: ShippingRouteEngineProps) {
  const { lang, L } = usePreferences();

  if (!MAPS_API_KEY) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 rounded-xl p-8 text-center space-y-2">
        <AlertTriangle className="w-7 h-7 text-amber-600 dark:text-amber-400 mx-auto" />
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          {L('Google Maps API Anahtarı Yapılandırılmadı', 'Google Maps API Key Not Configured')}
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
          {L(
            'Canlı sevkiyat rotası motorunu kullanmak için VITE_GOOGLE_MAPS_API_KEY ortam değişkenini tanımlayıp geliştirme sunucusunu yeniden başlatın.',
            'Define the VITE_GOOGLE_MAPS_API_KEY environment variable and restart the development server to use the live dispatch route engine.',
          )}
        </p>
      </div>
    );
  }

  return (
    <APIProvider apiKey={MAPS_API_KEY} language={lang} region="TR">
      <RoutePlannerCore {...props} />
    </APIProvider>
  );
}
