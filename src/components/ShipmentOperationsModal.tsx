import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eraser,
  MapPin,
  Navigation,
  Package,
  Plus,
  Printer,
  Route,
  Save,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { useAuth } from '../contexts/AuthContext';
import { usePreferences } from '../contexts/PreferencesContext';
import { auth, db, storage } from '../lib/firebase';
import { formatCurrency, formatDate } from '../lib/format';
import {
  buildDefaultExportPackingList,
  buildDefaultWorkOrderShipping,
  calculateLoadCapacity,
  type CompanySettings,
  CONTAINER_PROFILES,
  LOGO_ASSET_PATH,
  type Project,
  type ShippingPhotoProof,
  type StoreDeliveryAllocation,
  type Vehicle,
  VEHICLE_STATUS_LABELS,
  type WorkOrder,
  type WorkOrderShippingData,
} from '../types/erp';
import { getVehicleAlerts } from './FleetVehiclesPanel';

interface ShipmentOperationsModalProps {
  workOrder: WorkOrder;
  project?: Project;
  brandCity?: string;
  companySettings?: CompanySettings | null;
  vehicles?: Vehicle[];
  canSave?: boolean;
  onTransferToRoute?: (wo: WorkOrder, allocations: StoreDeliveryAllocation[]) => void;
  onClose: () => void;
}

type OpTab = 'overview' | 'stores' | 'photos' | 'epod';

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Görsel okunamadı.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Görsel çözümlenemedi.'));
      img.onload = () => {
        const maxSide = 960;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context alınamadı.'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        let quality = 0.72;
        let out = canvas.toDataURL('image/jpeg', quality);
        while (out.length > 140_000 && quality > 0.35) {
          quality -= 0.12;
          out = canvas.toDataURL('image/jpeg', quality);
        }
        resolve(out);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function ShipmentOperationsModal({
  workOrder,
  project,
  brandCity,
  companySettings,
  vehicles = [],
  canSave = true,
  onTransferToRoute,
  onClose,
}: ShipmentOperationsModalProps) {
  const { profile, isAdmin } = useAuth();
  const { lang, L } = usePreferences();
  const [tab, setTab] = useState<OpTab>('overview');
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [closeBlockedByError, setCloseBlockedByError] = useState(false);

  const [shipping, setShippingState] = useState<WorkOrderShippingData>(() => {
    const def = buildDefaultWorkOrderShipping(workOrder, project, brandCity);
    if (!workOrder.shippingData) return def;
    return {
      ...def,
      ...workOrder.shippingData,
      checklist: { ...def.checklist, ...(workOrder.shippingData.checklist || {}) },
      carrier: { ...def.carrier, ...(workOrder.shippingData.carrier || {}) },
      storeAllocations:
        workOrder.shippingData.storeAllocations?.length > 0
          ? workOrder.shippingData.storeAllocations.map((s) => ({ ...s }))
          : def.storeAllocations,
      photos: (workOrder.shippingData.photos || []).map((p) => ({ ...p })),
    };
  });

  const setShipping = (
    updater: WorkOrderShippingData | ((prev: WorkOrderShippingData) => WorkOrderShippingData),
  ) => {
    setShippingState(updater);
    setIsDirty(true);
    setSavedNotice(false);
    setErrorMsg(null);
    setCloseBlockedByError(false);
  };

  // Photo upload state
  const [photoCaption, setPhotoCaption] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // e-POD signature pad & form
  const sigCanvasRef = useRef<HTMLCanvasElement>(null);
  const podSheetRef = useRef<HTMLDivElement>(null);
  const drawingRef = useRef(false);
  const [hasStroke, setHasStroke] = useState(Boolean(shipping.epod?.signatureDataUrl));
  const [epodForm, setEpodForm] = useState({
    receiverName: shipping.epod?.receiverName || '',
    receiverTitle: shipping.epod?.receiverTitle || 'Mağaza Müdürü / Depo Sorumlusu',
    receiverPhone: shipping.epod?.receiverPhone || '',
    gpsSummary: shipping.epod?.gpsSummary || '',
    deliveryNotes: shipping.epod?.deliveryNotes || 'Eksiksiz ve hasarsız teslim alındı.',
  });
  const [downloadingPod, setDownloadingPod] = useState(false);

  useEffect(() => {
    document.body.classList.add('has-print-portal');
    return () => {
      document.body.classList.remove('has-print-portal');
    };
  }, []);

  // Initialize signature canvas background when tab becomes 'epod'
  useEffect(() => {
    if (tab !== 'epod' || !sigCanvasRef.current) return;
    const canvas = sigCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (shipping.epod?.signatureDataUrl) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = shipping.epod.signatureDataUrl;
    }
  }, [tab, shipping.epod?.signatureDataUrl]);

  const packingTotals = useMemo(() => {
    const pl = workOrder.packingList || buildDefaultExportPackingList(workOrder, project, brandCity);
    return pl.items.reduce(
      (acc, it) => {
        const pkg = Math.max(1, Number(it.packageCount) || 1);
        const l = Math.max(0, Number(it.lengthCm) || 0);
        const w = Math.max(0, Number(it.widthCm) || 0);
        const h = Math.max(0, Number(it.heightCm) || 0);
        const vol = ((l * w * h) / 1_000_000) * pkg;
        return {
          packages: acc.packages + pkg,
          grossKg: acc.grossKg + Math.max(0, Number(it.grossWeightKg) || 0),
          volumeM3: acc.volumeM3 + vol,
        };
      },
      { packages: 0, grossKg: 0, volumeM3: 0 },
    );
  }, [workOrder, project, brandCity]);

  const loadCap = useMemo(
    () =>
      calculateLoadCapacity(
        packingTotals.volumeM3,
        packingTotals.grossKg,
        shipping.carrier.vehicleProfileId,
      ),
    [packingTotals.volumeM3, packingTotals.grossKg, shipping.carrier.vehicleProfileId],
  );

  const checklistDoneCount = Object.values(shipping.checklist).filter(Boolean).length;
  const allocatedUnits = shipping.storeAllocations.reduce(
    (s, a) => s + Math.max(0, Number(a.quantity) || 0),
    0,
  );
  const nightAlertActive =
    shipping.carrier.requiresNightDelivery ||
    shipping.storeAllocations.some((s) => s.requiresNightDelivery);

  const handleSaveCloud = async (overrideShipping?: WorkOrderShippingData): Promise<boolean> => {
    if (!canSave) return false;
    setSaving(true);
    setErrorMsg(null);
    setSavedNotice(false);
    try {
      const target = overrideShipping || shipping;
      const { vehicleId, ...restCarrier } = target.carrier;
      const safeFreight = Number.isFinite(Number(target.carrier.freightCost))
        ? Math.max(0, Number(target.carrier.freightCost))
        : 0;
      const safeCustoms = Number.isFinite(Number(target.carrier.customsCost))
        ? Math.max(0, Number(target.carrier.customsCost))
        : 0;
      const clean: WorkOrderShippingData = {
        ...target,
        carrier: {
          ...restCarrier,
          ...(vehicleId ? { vehicleId: vehicleId.slice(0, 128) } : {}),
          freightCost: safeFreight,
          customsCost: safeCustoms,
        },
        storeAllocations: target.storeAllocations.slice(0, 30).map((s) => ({
          ...s,
          quantity: Number.isFinite(Number(s.quantity)) ? Math.max(0, Number(s.quantity)) : 0,
          packageCount: Number.isFinite(Number(s.packageCount))
            ? Math.max(1, Number(s.packageCount))
            : 1,
          installMinutes: Number.isFinite(Number(s.installMinutes))
            ? Math.max(5, Number(s.installMinutes))
            : 15,
        })),
        photos: target.photos.slice(0, 10),
        updatedByName: (profile?.displayName || 'Sevkiyat Ekibi').slice(0, 100),
        updatedAtIso: new Date().toISOString().slice(0, 40),
      };
      try {
        await updateDoc(doc(db, 'workOrders', workOrder.id), {
          shippingData: clean,
          updatedAt: serverTimestamp(),
        });
      } catch (primaryErr) {
        const pCode =
          typeof primaryErr === 'object' && primaryErr !== null && 'code' in primaryErr
            ? String((primaryErr as { code?: unknown }).code || '')
            : '';
        const pMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
        if (pCode === 'permission-denied' || /permission/i.test(pMsg)) {
          const { updatedByName: _u1, updatedAtIso: _u2, ...compatClean } = clean;
          await updateDoc(doc(db, 'workOrders', workOrder.id), {
            shippingData: compatClean,
            updatedAt: serverTimestamp(),
          });
        } else {
          throw primaryErr;
        }
      }
      setShippingState(clean);
      setIsDirty(false);
      setCloseBlockedByError(false);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
      return true;
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const rawMsg = err instanceof Error ? err.message : String(err);
      const email = auth.currentUser?.email ?? 'yok';
      const verified = String(auth.currentUser?.emailVerified);
      const providers = auth.currentUser?.providerData?.map((p) => p.providerId).join(',') || 'none';
      console.error(
        'Shipment operations save failed:',
        JSON.stringify({
          errorCode: code || null,
          error: rawMsg,
          workOrderId: workOrder.id,
          workOrderCode: workOrder.code,
          canSave,
          isAdmin,
          authInfo: {
            uid: auth.currentUser?.uid ?? null,
            email,
            emailVerified: auth.currentUser?.emailVerified ?? null,
            providers,
          },
          profileInfo: profile
            ? {
                role: profile.role,
                userType: profile.userType,
                stationCode: profile.stationCode,
                active: profile.active,
                permissions: profile.permissions,
              }
            : null,
        }),
      );
      setErrorMsg(
        code === 'permission-denied' || /permission/i.test(rawMsg)
          ? L(
              `Yetki veya güvenlik kuralı nedeniyle sevkiyat bilgileri buluta kaydedilemedi. (permission-denied) [Tanı: email=${email} | verified=${verified} | provider=${providers} | isAdmin=${String(isAdmin)} | rol=${profile?.role ?? 'yok'} | st=${profile?.stationCode ?? 'yok'}]`,
              `Shipment details could not be saved to the cloud due to permissions or security rules. (permission-denied) [Diag: email=${email} | verified=${verified} | provider=${providers} | isAdmin=${String(isAdmin)} | role=${profile?.role ?? 'none'} | st=${profile?.stationCode ?? 'none'}]`,
            )
          : L(
              `Sevkiyat bilgileri buluta kaydedilemedi${code ? ` (${code})` : '. Lütfen tekrar deneyin.'}`,
              `Shipment details could not be saved to the cloud${code ? ` (${code})` : '. Please try again.'}`,
            ),
      );
      return false;
    } finally {
      setSaving(false);
    }
  };

  const handleCloseModal = async () => {
    if (canSave && isDirty) {
      const ok = await handleSaveCloud();
      if (!ok) {
        setCloseBlockedByError(true);
        return;
      }
    }
    onClose();
  };

  const handleAddStoreRow = () => {
    const idx = shipping.storeAllocations.length + 1;
    setShipping((prev) => ({
      ...prev,
      storeAllocations: [
        ...prev.storeAllocations,
        {
          id: `store_${Date.now()}_${idx}`,
          storeName: `Mağaza / AVM Nokta ${idx}`,
          city: brandCity || 'İstanbul',
          address: '',
          quantity: 1,
          packageCount: 1,
          status: 'hazirlaniyor',
          avmWindowStart: prev.carrier.requiresNightDelivery ? '22:00' : '09:00',
          avmWindowEnd: prev.carrier.requiresNightDelivery ? '06:00' : '18:00',
          requiresNightDelivery: prev.carrier.requiresNightDelivery,
          installMinutes: 25,
        },
      ],
    }));
  };

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg(
        L(
          'Lütfen yalnızca görsel dosyası (JPG, PNG, WEBP) seçin.',
          'Please select an image file only (JPG, PNG, WEBP).',
        ),
      );
      return;
    }
    if (shipping.photos.length >= 10) {
      setErrorMsg(
        L(
          'Bir iş emrine en fazla 10 yükleme kanıt fotoğrafı eklenebilir.',
          'A maximum of 10 loading proof photos can be attached per work order.',
        ),
      );
      return;
    }

    setUploadingPhoto(true);
    setErrorMsg(null);
    try {
      const compressedDataUrl = await compressImageToDataUrl(file);
      let finalUrl = compressedDataUrl;
      let kind: ShippingPhotoProof['storageKind'] = 'inline';

      try {
        const res = await fetch(compressedDataUrl);
        const blob = await res.blob();
        const sRef = storageRef(storage, `shipments/${workOrder.id}/${Date.now()}_${file.name}`);
        await Promise.race([
          uploadBytes(sRef, blob),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('storage-timeout')), 6500)),
        ]);
        finalUrl = await getDownloadURL(sRef);
        kind = 'firebase_storage';
      } catch {
        // Seamless inline compressed JPEG fallback when Storage CORS/bucket is unavailable
        kind = 'inline';
      }

      const newPhoto: ShippingPhotoProof = {
        id: `ph_${Date.now()}`,
        caption:
          photoCaption.trim() ||
          L(
            `Yükleme & Ambalaj Kanıtı #${shipping.photos.length + 1}`,
            `Loading & Packaging Proof #${shipping.photos.length + 1}`,
          ),
        url: finalUrl,
        storageKind: kind,
        uploadedAtIso: new Date().toISOString(),
        uploadedByName: profile?.displayName || 'Sevkiyat Ekibi',
      };
      const updated: WorkOrderShippingData = {
        ...shipping,
        photos: [...shipping.photos, newPhoto],
      };
      setPhotoCaption('');
      await handleSaveCloud(updated);
    } catch (err) {
      console.error('Photo upload error:', err);
      setErrorMsg(
        L(
          'Fotoğraf sıkıştırılıp yüklenirken bir hata oluştu.',
          'An error occurred while compressing and uploading the photo.',
        ),
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  // Signature pad pointer handlers
  const getCanvasPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handleSigDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasPos(e);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    drawingRef.current = true;
    setHasStroke(true);
  };

  const handleSigMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !sigCanvasRef.current) return;
    const ctx = sigCanvasRef.current.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasPos(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handleSigUp = () => {
    drawingRef.current = false;
  };

  const handleClearSignature = () => {
    const canvas = sigCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
  };

  const handleStampGps = () => {
    if (!navigator.geolocation) {
      setErrorMsg(L('Tarayıcı konum servisi desteklemiyor.', 'Browser does not support location services.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setEpodForm((prev) => ({
          ...prev,
          gpsSummary: `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m)`,
        }));
      },
      () => {
        setErrorMsg(
          L(
            'Konum izni alınamadı; teslimat notuna adres yazabilirsiniz.',
            'Location permission denied; you can enter the address in the delivery note.',
          ),
        );
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleSaveEpod = async () => {
    if (!epodForm.receiverName.trim()) {
      setErrorMsg(L('Lütfen teslim alan kişi adını girin.', 'Please enter the recipient name.'));
      return;
    }
    if (!hasStroke && !shipping.epod?.signatureDataUrl) {
      setErrorMsg(
        L('Lütfen imza alanına teslim alan imzası atın.', 'Please draw the recipient signature.'),
      );
      return;
    }
    const sigUrl = sigCanvasRef.current
      ? sigCanvasRef.current.toDataURL('image/png')
      : shipping.epod?.signatureDataUrl || '';

    const nextShipping: WorkOrderShippingData = {
      ...shipping,
      epod: {
        receiverName: epodForm.receiverName.trim().slice(0, 100),
        receiverTitle: epodForm.receiverTitle.trim().slice(0, 100),
        receiverPhone: epodForm.receiverPhone.trim().slice(0, 40),
        signatureDataUrl: sigUrl,
        signedAtIso: new Date().toISOString(),
        gpsSummary: epodForm.gpsSummary.trim().slice(0, 100),
        deliveryNotes: epodForm.deliveryNotes.trim().slice(0, 300),
        recordedByName: profile?.displayName || 'Sevkiyat Sürücüsü',
      },
    };
    await handleSaveCloud(nextShipping);
  };

  const handleDownloadPodPdf = async () => {
    if (!podSheetRef.current) return;
    setDownloadingPod(true);
    try {
      const dataUrl = await toPng(podSheetRef.current, {
        pixelRatio: 2,
        backgroundColor: '#ffffff',
        skipFonts: true,
        cacheBust: true,
        width: 794,
        style: { margin: '0' },
      });
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pdfWidth = pdf.internal.pageSize.getWidth();
      const imgProps = pdf.getImageProperties(dataUrl);
      const renderedHeight = (imgProps.height * pdfWidth) / imgProps.width;
      pdf.addImage(dataUrl, 'PNG', 0, 0, pdfWidth, Math.min(renderedHeight, 297));
      pdf.save(`CrossYapi-Teslimat-Tutanagi-${workOrder.code}.pdf`);
    } catch (err) {
      console.error('POD PDF error:', err);
      setErrorMsg(
        L(
          'Teslimat tutanağı PDF oluşturulamadı.',
          'Could not generate the delivery receipt PDF.',
        ),
      );
    } finally {
      setDownloadingPod(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto p-3 sm:p-6 print:p-0 print:bg-white print:static">
      <div className="max-w-5xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xl overflow-hidden print:border-0 print:shadow-none">
        {/* Header */}
        <div className="no-print px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/60">
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{workOrder.code}</span>
              <span>·</span>
              <span>{workOrder.brandName}</span>
              <span>·</span>
              <span className="tabular-nums">
                {workOrder.quantity} {L('adet', 'pcs')}
              </span>
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-0.5">
              {L('Sevkiyat Kokpiti & Saha Teslimat Yönetimi', 'Shipment Cockpit & Field Delivery Management')}
            </h3>
          </div>

          <div className="flex items-center gap-2">
            {canSave && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveCloud()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-60 cursor-pointer"
              >
                {savedNotice ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                <span>
                  {saving
                    ? L('Kaydediliyor...', 'Saving...')
                    : savedNotice
                      ? L('Kaydedildi', 'Saved')
                      : L('Değişiklikleri Kaydet', 'Save Changes')}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCloseModal()}
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
              aria-label={L('Kapat', 'Close')}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="no-print px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-2 bg-white dark:bg-slate-900">
          {[
            {
              id: 'overview' as OpTab,
              label: L(
                `1. Kontrol, Taşıyıcı & Doluluk (${checklistDoneCount}/5)`,
                `1. Checklist, Carrier & Load (${checklistDoneCount}/5)`,
              ),
              icon: ClipboardCheck,
            },
            {
              id: 'stores' as OpTab,
              label: L(
                `2. Mağaza Dağıtım & AVM Saatleri (${shipping.storeAllocations.length})`,
                `2. Store Allocation & Mall Hours (${shipping.storeAllocations.length})`,
              ),
              icon: MapPin,
            },
            {
              id: 'photos' as OpTab,
              label: L(
                `3. Yükleme Fotoğraf Kanıtı (${shipping.photos.length})`,
                `3. Loading Photo Proof (${shipping.photos.length})`,
              ),
              icon: Camera,
            },
            {
              id: 'epod' as OpTab,
              label: shipping.epod
                ? L('4. Dijital İmza / e-POD (Onaylı)', '4. Digital Signature / e-POD (Signed)')
                : L('4. Dijital İmza / e-POD', '4. Digital Signature / e-POD'),
              icon: CheckCircle2,
            },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-slate-900 dark:border-slate-100 text-slate-900 dark:text-slate-100'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {errorMsg && (
          <div className="no-print mx-6 mt-4 p-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 rounded-lg text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
            <span>{errorMsg}</span>
            {closeBlockedByError && (
              <button
                type="button"
                onClick={onClose}
                className="px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-900 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 rounded-md cursor-pointer whitespace-nowrap"
              >
                {L('Kaydetmeden Kapat', 'Close Without Saving')}
              </button>
            )}
          </div>
        )}

        <div className="p-6 space-y-6">
          {/* TAB 1: CHECKLIST, CARRIER, FREIGHT COST & CONTAINER FILL CALCULATOR */}
          {tab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Left Column: 5-Point Pre-Dispatch Checklist & AVM Night Alert */}
              <div className="space-y-5">
                {nightAlertActive && (
                  <div className="p-3.5 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/80 rounded-xl flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">
                        {L('AVM / Gece Sevkiyat Penceresi Uyarısı', 'Mall / Night Delivery Window Alert')}
                      </div>
                      <div className="text-amber-800 dark:text-amber-300 mt-0.5 tabular-nums">
                        {L(
                          `Bu projede AVM mal kabul penceresi (${shipping.carrier.avmWindowStart} – ${shipping.carrier.avmWindowEnd}) tanımlı. Araç yükleme ve çıkış saatini gece kabule göre planlayın.`,
                          `A mall receiving window (${shipping.carrier.avmWindowStart} – ${shipping.carrier.avmWindowEnd}) is defined for this project. Plan loading and departure times for night receiving.`,
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-white dark:bg-slate-900/60">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {L('Eksik Aksesuar & Sevkiyat Ön Kontrol Listesi', 'Missing Accessories & Pre-Dispatch Checklist')}
                      </h4>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        {L(
                          'Sahada montaj aksaklığı yaşanmaması için yükleme öncesi 5 nokta teyidi',
                          '5-point pre-loading verification to prevent on-site installation issues',
                        )}
                      </p>
                    </div>
                    <span className="text-xs font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                      {checklistDoneCount}/5
                    </span>
                  </div>

                  <div className="space-y-2 text-xs">
                    {[
                      {
                        key: 'cornerProtection' as const,
                        label: L(
                          'Köşe koruma profili, balonlu ambalaj ve streç film sarıldı',
                          'Corner protectors, bubble wrap and stretch film applied',
                        ),
                      },
                      {
                        key: 'ledTrafoBoxed' as const,
                        label: L(
                          '24V LED trafo, güç kabloları ve yedek LED şeritler ayrıldı',
                          '24V LED driver, power cables and spare LED strips packed separately',
                        ),
                      },
                      {
                        key: 'hardwareKitPacked' as const,
                        label: L(
                          'Montaj vida, dübel ve L-bracket bağlantı kiti paketlendi',
                          'Mounting screws, anchors and L-bracket hardware kit packed',
                        ),
                      },
                      {
                        key: 'assemblyGuideIncluded' as const,
                        label: L(
                          'QR montaj şeması ve kurulum kılavuzu koli içine eklendi',
                          'QR assembly diagram and installation guide enclosed in box',
                        ),
                      },
                      {
                        key: 'labelAndMarkAttached' as const,
                        label: L(
                          'Kap No (1/N) barkod ve shipping mark etiketleri yapıştırıldı',
                          'Package No (1/N) barcode and shipping mark labels attached',
                        ),
                      },
                    ].map((chk) => (
                      <label
                        key={chk.key}
                        className="flex items-center gap-3 p-2.5 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          disabled={!canSave}
                          checked={shipping.checklist[chk.key]}
                          onChange={(e) =>
                            setShipping((prev) => ({
                              ...prev,
                              checklist: { ...prev.checklist, [chk.key]: e.target.checked },
                            }))
                          }
                          className="w-4 h-4 accent-slate-900 dark:accent-slate-100"
                        />
                        <span className="text-slate-800 dark:text-slate-200 font-medium">{chk.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Container / Truck Load Capacity Calculator */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 bg-slate-50/70 dark:bg-slate-800/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Package className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {L('Tır / Konteyner Doluluk Hesaplayıcı', 'Truck / Container Load Calculator')}
                      </h4>
                    </div>
                    <select
                      disabled={!canSave}
                      value={shipping.carrier.vehicleProfileId}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, vehicleProfileId: e.target.value },
                        }))
                      }
                      className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-medium"
                    >
                      {CONTAINER_PROFILES.map((cp) => (
                        <option key={cp.id} value={cp.id}>
                          {cp.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {L('Yük Hacmi', 'Load Volume')}
                      </div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {packingTotals.volumeM3.toFixed(2)} / {loadCap.profile.maxVolumeM3} m³
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {L('Brüt Ağırlık', 'Gross Weight')}
                      </div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {packingTotals.grossKg.toFixed(0)} / {loadCap.profile.maxWeightKg} kg
                      </div>
                    </div>
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-2.5">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {L('Gereken Araç', 'Required Vehicles')}
                      </div>
                      <div className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {loadCap.recommendedVehicles} {L('Araç', 'Veh.')} ({loadCap.profile.euroPalletSlots}{' '}
                        {L('Palet', 'Plt')})
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2 text-[11px]">
                    <div>
                      <div className="flex justify-between font-medium text-slate-700 dark:text-slate-300 mb-1">
                        <span>{L('Hacim Doluluk Oranı', 'Volume Utilization')}</span>
                        <span className="font-mono tabular-nums">%{loadCap.volumeFillPct}</span>
                      </div>
                      <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            loadCap.volumeFillPct > 95
                              ? 'bg-red-600'
                              : loadCap.volumeFillPct > 75
                                ? 'bg-amber-500'
                                : 'bg-emerald-600'
                          }`}
                          style={{ width: `${Math.min(100, loadCap.volumeFillPct)}%` }}
                        />
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between font-medium text-slate-700 dark:text-slate-300 mb-1">
                        <span>{L('Tonaj / Ağırlık Kapasitesi', 'Payload Weight Capacity')}</span>
                        <span className="font-mono tabular-nums">%{loadCap.weightFillPct}</span>
                      </div>
                      <div className="h-2 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            loadCap.weightFillPct > 95
                              ? 'bg-red-600'
                              : loadCap.weightFillPct > 75
                                ? 'bg-amber-500'
                                : 'bg-slate-900 dark:bg-slate-200'
                          }`}
                          style={{ width: `${Math.min(100, loadCap.weightFillPct)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Column: Carrier, Tracking, Freight/Customs Cost & AVM Hours */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4 text-xs bg-white dark:bg-slate-900/60">
                <div className="flex items-center gap-2">
                  <Truck className="w-4 h-4 text-slate-700 dark:text-slate-300" />
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {L('Taşıyıcı, Maliyet & AVM Teslimat Penceresi', 'Carrier, Cost & Mall Delivery Window')}
                  </h4>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {vehicles.length > 0 && (() => {
                    const sortedFleet = [...vehicles].sort((a, b) =>
                      a.code.localeCompare(b.code, 'tr'),
                    );
                    const selectedVeh = vehicles.find(
                      (v) => v.id === shipping.carrier.vehicleId,
                    );
                    const vehAlert = selectedVeh ? getVehicleAlerts(selectedVeh) : null;
                    return (
                      <div className="col-span-2 space-y-2 p-2.5 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700 rounded-lg">
                        <label className="block font-semibold text-slate-800 dark:text-slate-200">
                          {L(
                            'Filodan Araç Kartı Seç (Plaka & Sürücü Otomatik Dolar)',
                            'Select Fleet Vehicle (Plate & Driver Auto-Fill)',
                          )}
                        </label>
                        <select
                          disabled={!canSave}
                          value={shipping.carrier.vehicleId || ''}
                          onChange={(e) => {
                            const vid = e.target.value;
                            if (!vid) {
                              setShipping((prev) => ({
                                ...prev,
                                carrier: { ...prev.carrier, vehicleId: undefined },
                              }));
                              return;
                            }
                            const v = vehicles.find((item) => item.id === vid);
                            if (!v) return;
                            setShipping((prev) => ({
                              ...prev,
                              carrier: {
                                ...prev.carrier,
                                vehicleId: v.id,
                                vehicleProfileId: v.vehicleType,
                                vehiclePlate: v.plate,
                                driverName: v.assignedDriverName || prev.carrier.driverName,
                                driverPhone: v.assignedDriverPhone || prev.carrier.driverPhone,
                                carrierCompany: 'Cross İç Lojistik / Filo',
                              },
                            }));
                          }}
                          className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-medium"
                        >
                          <option value="">{L('Manuel / Dış Nakliye Girişi', 'Manual / External Carrier')}</option>
                          {sortedFleet.map((v) => (
                            <option key={v.id} value={v.id}>
                              [{v.code}] {v.plate} · {v.name} ({VEHICLE_STATUS_LABELS[v.status]})
                            </option>
                          ))}
                        </select>
                        {vehAlert && vehAlert.level !== 'ok' && (
                          <div
                            className={`p-2 rounded border text-[11px] flex items-start gap-1.5 ${
                              vehAlert.level === 'critical'
                                ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
                                : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <div>
                              <span className="font-semibold">{L('Araç Kartı Uyarısı: ', 'Vehicle Alert: ')}</span>
                              {vehAlert.reasons.join(' · ')}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Sevkiyat Türü', 'Shipment Type')}
                    </label>
                    <select
                      disabled={!canSave}
                      value={shipping.carrier.deliveryType}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: {
                            ...prev.carrier,
                            deliveryType: e.target.value as 'yurt_ici' | 'ihracat',
                          },
                        }))
                      }
                      className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="yurt_ici">{L('Yurt İçi Dağıtım & Kurulum', 'Domestic Delivery & Install')}</option>
                      <option value="ihracat">{L('İhracat / Gümrüklü Sevkiyat', 'Export / Customs Shipment')}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Çıkış Tarihi', 'Dispatch Date')}
                    </label>
                    <input
                      type="date"
                      disabled={!canSave}
                      value={shipping.carrier.dispatchDate}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, dispatchDate: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Nakliye Firması / Filo', 'Carrier Company / Fleet')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={shipping.carrier.carrierCompany}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, carrierCompany: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Sürücü Adı', 'Driver Name')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={shipping.carrier.driverName}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, driverName: e.target.value },
                        }))
                      }
                      placeholder={L('Örn: Ahmet Yılmaz', 'e.g. Ahmet Yilmaz')}
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Sürücü Telefon', 'Driver Phone')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={shipping.carrier.driverPhone}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, driverPhone: e.target.value },
                        }))
                      }
                      placeholder="05XX XXX XX XX"
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Araç Plakası', 'Vehicle Plate')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={shipping.carrier.vehiclePlate}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, vehiclePlate: e.target.value.toUpperCase() },
                        }))
                      }
                      placeholder="34 CRS 104"
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Takip / İrsaliye No', 'Tracking / Waybill No')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={shipping.carrier.trackingNumber}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, trackingNumber: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Nakliye / Navlun Maliyeti (₺)', 'Freight Cost (₺)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      disabled={!canSave}
                      value={shipping.carrier.freightCost}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, freightCost: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Gümrük / Sigorta Maliyeti (₺)', 'Customs / Insurance Cost (₺)')}
                    </label>
                    <input
                      type="number"
                      min={0}
                      disabled={!canSave}
                      value={shipping.carrier.customsCost}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, customsCost: Number(e.target.value) },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                    />
                  </div>

                  <div className="col-span-2 p-2.5 bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-lg flex items-center justify-between">
                    <span className="text-slate-600 dark:text-slate-400">
                      {L(
                        'Finans Kârlılık Analizine Yansıyacak Lojistik Gideri:',
                        'Logistics Expense Reflected in Profitability Analysis:',
                      )}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatCurrency(
                        (shipping.carrier.freightCost || 0) + (shipping.carrier.customsCost || 0),
                      )}
                    </span>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Mal Kabul Başlangıç', 'Receiving Start')}
                    </label>
                    <input
                      type="time"
                      disabled={!canSave}
                      value={shipping.carrier.avmWindowStart}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, avmWindowStart: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Mal Kabul Bitiş', 'Receiving End')}
                    </label>
                    <input
                      type="time"
                      disabled={!canSave}
                      value={shipping.carrier.avmWindowEnd}
                      onChange={(e) =>
                        setShipping((prev) => ({
                          ...prev,
                          carrier: { ...prev.carrier, avmWindowEnd: e.target.value },
                        }))
                      }
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={!canSave}
                        checked={shipping.carrier.requiresNightDelivery}
                        onChange={(e) =>
                          setShipping((prev) => ({
                            ...prev,
                            carrier: { ...prev.carrier, requiresNightDelivery: e.target.checked },
                          }))
                        }
                        className="w-4 h-4 accent-slate-900 dark:accent-slate-100"
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {L(
                          'AVM Gece Sevkiyatı Zorunlu (22:00–06:00 penceresi uygulanır)',
                          'Mall Night Delivery Required (22:00–06:00 window applies)',
                        )}
                      </span>
                    </label>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: MULTI-STORE ALLOCATION & TRANSFER TO ROUTE ENGINE */}
          {tab === 'stores' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {L('Mağaza / AVM Bazlı Dağıtım Planı', 'Store / Mall Distribution Plan')}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {L('Dağıtılan Stand:', 'Allocated Stands:')}{' '}
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{allocatedUnits}</span> /{' '}
                    {workOrder.quantity} {L('adet', 'pcs')}
                    {allocatedUnits !== workOrder.quantity && (
                      <span className="text-amber-700 dark:text-amber-400 font-medium ml-2">
                        · {L('İş emri toplamıyla uyuşmuyor', 'Does not match work order total')}
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onTransferToRoute && (
                    <button
                      type="button"
                      onClick={() => onTransferToRoute(workOrder, shipping.storeAllocations)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer"
                    >
                      <Route className="w-3.5 h-3.5" />
                      <span>{L('Mağazaları Rota Motoruna Aktar', 'Transfer Stores to Route Engine')}</span>
                    </button>
                  )}
                  {canSave && (
                    <button
                      type="button"
                      onClick={handleAddStoreRow}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{L('Mağaza / AVM Ekle', 'Add Store / Mall')}</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                {shipping.storeAllocations.map((st, idx) => (
                  <div
                    key={st.id}
                    className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 text-xs items-end"
                  >
                    <div className="md:col-span-3">
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        #{idx + 1} {L('Mağaza / AVM Adı', 'Store / Mall Name')}
                      </label>
                      <input
                        disabled={!canSave}
                        value={st.storeName}
                        onChange={(e) =>
                          setShipping((prev) => ({
                            ...prev,
                            storeAllocations: prev.storeAllocations.map((r) =>
                              r.id === st.id ? { ...r, storeName: e.target.value } : r,
                            ),
                          }))
                        }
                        className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-medium"
                      />
                    </div>
                    <div className="md:col-span-3">
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {L('Şehir & Açık Adres', 'City & Full Address')}
                      </label>
                      <input
                        disabled={!canSave}
                        value={st.address}
                        onChange={(e) =>
                          setShipping((prev) => ({
                            ...prev,
                            storeAllocations: prev.storeAllocations.map((r) =>
                              r.id === st.id ? { ...r, address: e.target.value } : r,
                            ),
                          }))
                        }
                        placeholder={L('Örn: Zorlu Center, Beşiktaş, İstanbul', 'e.g. Zorlu Center, Besiktas, Istanbul')}
                        className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {L('Stant', 'Stand')}
                      </label>
                      <input
                        type="number"
                        min={1}
                        disabled={!canSave}
                        value={st.quantity}
                        onChange={(e) =>
                          setShipping((prev) => ({
                            ...prev,
                            storeAllocations: prev.storeAllocations.map((r) =>
                              r.id === st.id ? { ...r, quantity: Number(e.target.value) } : r,
                            ),
                          }))
                        }
                        className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                      />
                    </div>
                    <div className="md:col-span-1">
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {L('Kur.(dk)', 'Inst.(m)')}
                      </label>
                      <input
                        type="number"
                        min={5}
                        disabled={!canSave}
                        value={st.installMinutes}
                        onChange={(e) =>
                          setShipping((prev) => ({
                            ...prev,
                            storeAllocations: prev.storeAllocations.map((r) =>
                              r.id === st.id ? { ...r, installMinutes: Number(e.target.value) } : r,
                            ),
                          }))
                        }
                        className="w-full px-2 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        {L('Kabul Penceresi', 'Receiving Window')}
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="time"
                          disabled={!canSave}
                          value={st.avmWindowStart}
                          onChange={(e) =>
                            setShipping((prev) => ({
                              ...prev,
                              storeAllocations: prev.storeAllocations.map((r) =>
                                r.id === st.id ? { ...r, avmWindowStart: e.target.value } : r,
                              ),
                            }))
                          }
                          className="w-full px-1.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono text-[11px]"
                        />
                        <input
                          type="time"
                          disabled={!canSave}
                          value={st.avmWindowEnd}
                          onChange={(e) =>
                            setShipping((prev) => ({
                              ...prev,
                              storeAllocations: prev.storeAllocations.map((r) =>
                                r.id === st.id ? { ...r, avmWindowEnd: e.target.value } : r,
                              ),
                            }))
                          }
                          className="w-full px-1.5 py-1.5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono text-[11px]"
                        />
                      </div>
                    </div>
                    <div className="md:col-span-2 flex items-center gap-2">
                      <select
                        disabled={!canSave}
                        value={st.status}
                        onChange={(e) =>
                          setShipping((prev) => ({
                            ...prev,
                            storeAllocations: prev.storeAllocations.map((r) =>
                              r.id === st.id
                                ? {
                                    ...r,
                                    status: e.target.value as StoreDeliveryAllocation['status'],
                                  }
                                : r,
                            ),
                          }))
                        }
                        className="flex-1 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-xs font-medium"
                      >
                        <option value="hazirlaniyor">{L('Hazırlanıyor', 'Preparing')}</option>
                        <option value="yolda">{L('Yolda', 'In Transit')}</option>
                        <option value="teslim_edildi">{L('Teslim Edildi', 'Delivered')}</option>
                      </select>
                      {canSave && shipping.storeAllocations.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setShipping((prev) => ({
                              ...prev,
                              storeAllocations: prev.storeAllocations.filter((r) => r.id !== st.id),
                            }))
                          }
                          className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          title={L('Kaldır', 'Remove')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: LOADING PHOTOS & DAMAGE-FREE PROOF */}
          {tab === 'photos' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3 p-4 bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 rounded-xl">
                <div className="flex-1 min-w-[220px] text-xs">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Fotoğraf Açıklaması (İsteğe Bağlı)', 'Photo Caption (Optional)')}
                  </label>
                  <input
                    disabled={!canSave || uploadingPhoto}
                    value={photoCaption}
                    onChange={(e) => setPhotoCaption(e.target.value)}
                    placeholder={L(
                      'Örn: Palet streçleme & köşebent sonrası araca yükleme',
                      'e.g. Loaded onto truck after pallet stretch wrap & corner guards',
                    )}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  />
                </div>
                {canSave && (
                  <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-950 rounded-lg cursor-pointer">
                    <Camera className="w-4 h-4" />
                    <span>
                      {uploadingPhoto
                        ? L('Yükleniyor...', 'Uploading...')
                        : L('Yükleme Fotoğrafı Ekle', 'Add Loading Photo')}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingPhoto}
                      onChange={(e) => void handleUploadPhoto(e)}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {shipping.photos.length === 0 ? (
                <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  {L(
                    'Henüz araç yükleme veya ambalaj kanıt fotoğrafı eklenmemiş. Hasar itirazlarına karşı paletleme sonrası fotoğraf yükleyebilirsiniz.',
                    'No truck loading or packaging proof photos uploaded yet. Upload post-palletizing photos against damage claims.',
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {shipping.photos.map((ph) => (
                    <div
                      key={ph.id}
                      className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-white dark:bg-slate-900/70"
                    >
                      <img
                        src={ph.url}
                        alt={ph.caption}
                        className="w-full h-44 object-cover bg-slate-100 dark:bg-slate-800"
                      />
                      <div className="p-3 flex items-start justify-between gap-2 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {ph.caption}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {ph.uploadedByName} ·{' '}
                            {new Date(ph.uploadedAtIso).toLocaleDateString(
                              lang === 'en' ? 'en-US' : 'tr-TR',
                            )}
                          </div>
                        </div>
                        {canSave && (
                          <button
                            type="button"
                            onClick={() =>
                              setShipping((prev) => ({
                                ...prev,
                                photos: prev.photos.filter((p) => p.id !== ph.id),
                              }))
                            }
                            className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                            title={L('Fotoğrafı Sil', 'Delete Photo')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 4: ELECTRONIC PROOF OF DELIVERY (e-POD) */}
          {tab === 'epod' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="no-print border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 rounded-xl p-4 space-y-3 text-xs">
                <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {L('Dijital Teslimat Tutanağı & Saha İmzası (e-POD)', 'Digital Delivery Receipt & Field Signature (e-POD)')}
                </h4>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Teslim Alan Adı *', 'Recipient Name *')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={epodForm.receiverName}
                      onChange={(e) => setEpodForm({ ...epodForm, receiverName: e.target.value })}
                      placeholder={L('Örn: Selin Demir', 'e.g. Selin Demir')}
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Görevi / Unvanı', 'Title / Role')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={epodForm.receiverTitle}
                      onChange={(e) => setEpodForm({ ...epodForm, receiverTitle: e.target.value })}
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('Telefon', 'Phone')}
                    </label>
                    <input
                      disabled={!canSave}
                      value={epodForm.receiverPhone}
                      onChange={(e) => setEpodForm({ ...epodForm, receiverPhone: e.target.value })}
                      className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {L('GPS Konum Damgası', 'GPS Location Stamp')}
                    </label>
                    <div className="flex gap-1.5">
                      <input
                        disabled={!canSave}
                        value={epodForm.gpsSummary}
                        onChange={(e) => setEpodForm({ ...epodForm, gpsSummary: e.target.value })}
                        placeholder={L('Koordinat al...', 'Capture coords...')}
                        className="w-full px-2 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg font-mono text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={handleStampGps}
                        className="px-2.5 py-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer shrink-0"
                        title={L('Cihaz Konumunu Damgala', 'Stamp Device Location')}
                      >
                        <Navigation className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-medium text-slate-700 dark:text-slate-300">
                      {L('Teslim Alan İmzası (Dokunmatik / Fare)', 'Recipient Signature (Touch / Mouse)')}
                    </label>
                    {canSave && (
                      <button
                        type="button"
                        onClick={handleClearSignature}
                        className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                      >
                        <Eraser className="w-3 h-3" />
                        <span>{L('İmzayı Temizle', 'Clear Signature')}</span>
                      </button>
                    )}
                  </div>
                  <canvas
                    ref={sigCanvasRef}
                    width={460}
                    height={160}
                    onPointerDown={handleSigDown}
                    onPointerMove={handleSigMove}
                    onPointerUp={handleSigUp}
                    onPointerCancel={handleSigUp}
                    className="w-full h-40 border border-slate-300 dark:border-slate-700 rounded-lg bg-white touch-none cursor-crosshair"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Teslimat Notu', 'Delivery Note')}
                  </label>
                  <input
                    disabled={!canSave}
                    value={epodForm.deliveryNotes}
                    onChange={(e) => setEpodForm({ ...epodForm, deliveryNotes: e.target.value })}
                    className="w-full px-2.5 py-2 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  {canSave && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveEpod()}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>{L('e-POD İmzayı Onayla & Kaydet', 'Approve & Save e-POD Signature')}</span>
                    </button>
                  )}
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-lg cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{L('Yazdır', 'Print')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={downloadingPod}
                      onClick={() => void handleDownloadPodPdf()}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{downloadingPod ? L('Hazırlanıyor...', 'Preparing...') : L('Tutanak PDF', 'Receipt PDF')}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Printable Delivery Note / e-POD Preview */}
              <div
                ref={podSheetRef}
                style={{ backgroundColor: '#ffffff', color: '#0f172a' }}
                className="border border-slate-200 rounded-xl p-6 space-y-4 text-xs"
              >
                <div className="flex items-start justify-between border-b-2 border-slate-900 pb-3">
                  <div className="flex items-center gap-3">
                    <img
                      src={LOGO_ASSET_PATH}
                      alt="Cross Yapı"
                      className="w-11 h-11 object-contain border border-slate-200 rounded p-0.5 bg-white"
                    />
                    <div>
                      <div className="font-bold text-sm text-slate-900">
                        {companySettings?.companyName || 'Cross Yapı Tasarım Ltd. Şti.'}
                      </div>
                      <div className="text-[11px] text-slate-500">TESLİMAT & KURULUM TUTANAĞI (e-POD)</div>
                    </div>
                  </div>
                  <div className="text-right font-mono">
                    <div className="font-bold text-slate-900">{workOrder.code}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatDate(shipping.carrier.dispatchDate)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Proje & Marka</div>
                    <div className="font-bold text-slate-900 mt-0.5">{workOrder.brandName}</div>
                    <div className="text-slate-700">{workOrder.projectTitle}</div>
                    <div className="font-mono mt-1">
                      {workOrder.quantity} adet · {packingTotals.packages} kap · {packingTotals.grossKg.toFixed(1)} kg
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase text-slate-500">Taşıyıcı & Takip</div>
                    <div className="font-semibold text-slate-900 mt-0.5">{shipping.carrier.carrierCompany}</div>
                    <div className="text-slate-700">
                      {shipping.carrier.driverName || 'Sürücü'} · {shipping.carrier.vehiclePlate || '-'}
                    </div>
                    <div className="font-mono text-slate-600 mt-1">{shipping.carrier.trackingNumber}</div>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg p-3 space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase text-slate-500">
                    Teslim Alan Onayı
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Adı Soyadı / Görevi:</span>
                    <span className="font-semibold text-slate-900">
                      {shipping.epod?.receiverName || epodForm.receiverName || '—'} ·{' '}
                      {shipping.epod?.receiverTitle || epodForm.receiverTitle}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Zaman & GPS Damgası:</span>
                    <span className="font-mono text-[11px]">
                      {shipping.epod?.signedAtIso
                        ? new Date(shipping.epod.signedAtIso).toLocaleString('tr-TR')
                        : 'Onay bekliyor'}{' '}
                      {shipping.epod?.gpsSummary || epodForm.gpsSummary ? `· ${shipping.epod?.gpsSummary || epodForm.gpsSummary}` : ''}
                    </span>
                  </div>
                  <div className="text-slate-700 pt-1">
                    Not: {shipping.epod?.deliveryNotes || epodForm.deliveryNotes}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg p-3 bg-white">
                  <div className="text-[10px] font-semibold uppercase text-slate-500 mb-2">
                    Elektronik İmza
                  </div>
                  {shipping.epod?.signatureDataUrl ? (
                    <img
                      src={shipping.epod.signatureDataUrl}
                      alt="Teslim Alan İmzası"
                      className="h-24 mx-auto object-contain"
                    />
                  ) : (
                    <div className="h-20 flex items-center justify-center text-slate-400 italic">
                      İmza kaydedildiğinde burada görünecektir
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
