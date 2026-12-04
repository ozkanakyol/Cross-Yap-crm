import { useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Plus, Search, Upload, X } from 'lucide-react';
import { doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { BulkMaterialImportModal } from '../BulkMaterialImportModal';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatCurrency, formatNumber } from '../../lib/format';
import {
  type Material,
  type MaterialCategory,
  type MaterialUnit,
  WORKSPACE_ID,
} from '../../types/erp';

interface InventoryViewProps {
  data: ErpDataState;
  canEdit?: boolean;
}

export function InventoryView({ data, canEdit = true }: InventoryViewProps) {
  const { user, profile } = useAuth();
  const { locale, L } = usePreferences();
  const [tab, setTab] = useState<'catalog' | 'movements'>('catalog');
  const [catFilter, setCatFilter] = useState<'all' | MaterialCategory>('all');
  const [search, setSearch] = useState('');
  const [showNewMaterial, setShowNewMaterial] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [movementModal, setMovementModal] = useState<{
    material: Material;
    type: 'giris' | 'cikis' | 'fire';
  } | null>(null);
  const [movQty, setMovQty] = useState(1);
  const [movWoCode, setMovWoCode] = useState('');
  const [movNote, setMovNote] = useState('');

  const [matForm, setMatForm] = useState({
    sku: '',
    name: '',
    category: 'Pleksi & Akrilik' as MaterialCategory,
    unit: 'Plaka' as MaterialUnit,
    stockQty: 10,
    criticalLevel: 5,
    unitCost: 1500,
    supplier: '',
    ralOrSpec: '',
  });

  const filteredMaterials = data.materials.filter((m) => {
    const matchesCat = catFilter === 'all' || m.category === catFilter;
    const matchesSearch =
      m.name.toLowerCase().includes(search.toLowerCase()) ||
      m.sku.toLowerCase().includes(search.toLowerCase());
    return matchesCat && matchesSearch;
  });

  const totalInventoryValue = data.materials.reduce(
    (sum, m) => sum + (m.stockQty || 0) * (m.unitCost || 0),
    0,
  );
  const criticalCount = data.materials.filter(
    (m) => m.stockQty - m.reservedQty <= m.criticalLevel,
  ).length;

  const translateCategory = (cat: MaterialCategory) => {
    switch (cat) {
      case 'Pleksi & Akrilik':
        return L('Pleksi & Akrilik', 'Acrylic & Plexiglass');
      case 'Ahşap & MDF':
        return L('Ahşap & MDF', 'Wood & MDF');
      case 'Metal & Profil':
        return L('Metal & Profil', 'Metal & Profile');
      case 'Aydınlatma & LED':
        return L('Aydınlatma & LED', 'Lighting & LED');
      case 'Baskı & Folyo':
        return L('Baskı & Folyo', 'Print & Vinyl');
      case 'Hırdavat & Aksesuar':
        return L('Hırdavat & Aksesuar', 'Hardware & Accessories');
    }
  };

  const handleCreateMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !matForm.name.trim() || !matForm.sku.trim()) return;
    const id = `mat_${Date.now()}`;
    try {
      await setDoc(doc(db, 'materials', id), {
        sku: matForm.sku.trim().toUpperCase().slice(0, 40),
        name: matForm.name.trim().slice(0, 140),
        category: matForm.category,
        unit: matForm.unit,
        stockQty: Math.max(0, Number(matForm.stockQty) || 0),
        reservedQty: 0,
        criticalLevel: Math.max(0, Number(matForm.criticalLevel) || 0),
        unitCost: Math.max(0, Number(matForm.unitCost) || 0),
        supplier: matForm.supplier.trim().slice(0, 100),
        ralOrSpec: matForm.ralOrSpec.trim().slice(0, 100),
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setShowNewMaterial(false);
      setMatForm({
        sku: '',
        name: '',
        category: 'Pleksi & Akrilik',
        unit: 'Plaka',
        stockQty: 10,
        criticalLevel: 5,
        unitCost: 1500,
        supplier: '',
        ralOrSpec: '',
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `materials/${id}`);
    }
  };

  const handleStockMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !movementModal || movQty <= 0) return;
    const { material, type } = movementModal;
    const qty = Number(movQty);
    const nextStock =
      type === 'giris'
        ? material.stockQty + qty
        : Math.max(0, material.stockQty - qty);

    const movId = `mov_${Date.now()}`;
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'materials', material.id), {
        stockQty: nextStock,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'stockMovements', movId), {
        materialId: material.id,
        materialName: material.name.slice(0, 140),
        movementType: type,
        quantity: qty,
        unitCost: material.unitCost,
        workOrderCode: movWoCode.trim().slice(0, 40),
        note: movNote.trim().slice(0, 300),
        performedByName: profile?.displayName || 'Depo',
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      setMovementModal(null);
      setMovQty(1);
      setMovWoCode('');
      setMovNote('');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `stockMovements/${movId}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Toplam Depo Stok Değeri', 'Total Inventory Value')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
            {formatCurrency(totalInventoryValue, locale)}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {data.materials.length}{' '}
            {L('aktif hammadde & sarf kalemi', 'active raw material & consumable SKUs')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Satın Alma Bekleyen Kritik Kalem', 'Critical Items Awaiting Purchase')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
            {criticalCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {L('Sipariş / tedarik açılması gereken kalemler', 'Items requiring replenishment order')}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {L('Depo & Satın Alma Hareketi', 'Inventory & Purchasing Ledger')}
          </div>
          <div className="mt-1.5 text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums">
            {data.stockMovements.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {L(
              'Tedarik girişi, üretim çıkışı, rezervasyon ve fire defteri',
              'Inbound receipts, production issues, reservations and scrap log',
            )}
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              tab === 'catalog'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {L('Depo & Malzeme Stoğu', 'Warehouse & Material Stock')}
          </button>
          <button
            type="button"
            onClick={() => setTab('movements')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              tab === 'movements'
                ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-300'
            }`}
          >
            {L('Satın Alma & Depo Hareketleri', 'Purchasing & Stock Movements')} ({data.stockMovements.length})
          </button>
        </div>

        {tab === 'catalog' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={L('SKU veya malzeme ara...', 'Search SKU or material...')}
                className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg w-52"
              />
            </div>
            <select
              value={catFilter}
              onChange={(e) => setCatFilter(e.target.value as 'all' | MaterialCategory)}
              className="px-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg"
            >
              <option value="all">{L('Tüm Kategoriler', 'All Categories')}</option>
              <option value="Pleksi & Akrilik">{translateCategory('Pleksi & Akrilik')}</option>
              <option value="Ahşap & MDF">{translateCategory('Ahşap & MDF')}</option>
              <option value="Metal & Profil">{translateCategory('Metal & Profil')}</option>
              <option value="Aydınlatma & LED">{translateCategory('Aydınlatma & LED')}</option>
              <option value="Baskı & Folyo">{translateCategory('Baskı & Folyo')}</option>
              <option value="Hırdavat & Aksesuar">{translateCategory('Hırdavat & Aksesuar')}</option>
            </select>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => setShowBulkImport(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{L('Toplu Liste Yükle', 'Bulk Import')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowNewMaterial(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{L('Yeni Malzeme / Tedarik Kalemi', 'New Material / SKU')}</span>
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* CATALOG TABLE */}
      {tab === 'catalog' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">SKU</th>
                <th className="py-3 px-4 font-medium">{L('Malzeme & Teknik Özellik', 'Material & Spec')}</th>
                <th className="py-3 px-4 font-medium">{L('Kategori', 'Category')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Fiziki', 'On Hand')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Rezerve', 'Reserved')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Kullanılabilir', 'Available')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Birim Maliyet', 'Unit Cost')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Stok İşlemi', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {filteredMaterials.map((m) => {
                const avail = m.stockQty - m.reservedQty;
                const isLow = avail <= m.criticalLevel;
                return (
                  <tr key={m.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {m.sku}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900 dark:text-slate-100">{m.name}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {m.ralOrSpec || '-'} · {m.supplier || L('Genel Tedarik', 'General Supplier')}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {translateCategory(m.category)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatNumber(m.stockQty, locale)} {m.unit}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {formatNumber(m.reservedQty, locale)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        isLow
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {formatNumber(avail, locale)} {m.unit}
                      {isLow && (
                        <span className="block text-[10px] font-normal">
                          {L(`Kritik Eşik (${m.criticalLevel})`, `Min Level (${m.criticalLevel})`)}
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                      {formatCurrency(m.unitCost, locale)}
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      {canEdit ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setMovementModal({ material: m, type: 'giris' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md cursor-pointer"
                          >
                            <ArrowDownLeft className="w-3 h-3 text-emerald-700 dark:text-emerald-400" />
                            <span>{L('Giriş', 'In')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setMovementModal({ material: m, type: 'cikis' })}
                            className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md cursor-pointer"
                          >
                            <ArrowUpRight className="w-3 h-3 text-amber-700 dark:text-amber-400" />
                            <span>{L('Çıkış', 'Out')}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setMovementModal({ material: m, type: 'fire' })}
                            className="px-2 py-1 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md cursor-pointer"
                          >
                            {L('Fire', 'Scrap')}
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">
                          {L('Salt Okunur', 'Read Only')}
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

      {/* MOVEMENTS LEDGER */}
      {tab === 'movements' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Malzeme', 'Material')}</th>
                <th className="py-3 px-4 font-medium">{L('Hareket Tipi', 'Movement Type')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('Miktar', 'Quantity')}</th>
                <th className="py-3 px-4 font-medium">{L('İş Emri', 'Work Order')}</th>
                <th className="py-3 px-4 font-medium">{L('Açıklama', 'Note')}</th>
                <th className="py-3 px-4 font-medium">{L('İşlemi Yapan', 'Performed By')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.stockMovements.map((mv) => (
                <tr key={mv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                    {mv.materialName}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`font-medium ${
                        mv.movementType === 'giris'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : mv.movementType === 'fire'
                            ? 'text-red-600 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {mv.movementType === 'giris'
                        ? L('Stok Girişi', 'Stock Receipt')
                        : mv.movementType === 'cikis'
                          ? L('Üretim Çıkışı', 'Production Issue')
                          : mv.movementType === 'rezerve'
                            ? L('Rezervasyon', 'Reservation')
                            : L('Fire Kaydı', 'Scrap Entry')}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {mv.movementType === 'giris' ? '+' : '-'}{mv.quantity}
                  </td>
                  <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                    {mv.workOrderCode || '-'}
                  </td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{mv.note || '-'}</td>
                  <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                    {mv.performedByName || '-'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* NEW MATERIAL MODAL */}
      {showNewMaterial && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateMaterial}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Yeni Tedarik / Depo Malzemesi', 'New Warehouse / Procurement Material')}
              </h3>
              <button
                type="button"
                onClick={() => setShowNewMaterial(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('SKU Kodu', 'SKU Code')}
                </label>
                <input
                  required
                  value={matForm.sku}
                  onChange={(e) => setMatForm({ ...matForm, sku: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-mono"
                  placeholder="PLK-008-TRF"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Kategori', 'Category')}
                </label>
                <select
                  value={matForm.category}
                  onChange={(e) =>
                    setMatForm({ ...matForm, category: e.target.value as MaterialCategory })
                  }
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                >
                  <option value="Pleksi & Akrilik">{translateCategory('Pleksi & Akrilik')}</option>
                  <option value="Ahşap & MDF">{translateCategory('Ahşap & MDF')}</option>
                  <option value="Metal & Profil">{translateCategory('Metal & Profil')}</option>
                  <option value="Aydınlatma & LED">{translateCategory('Aydınlatma & LED')}</option>
                  <option value="Baskı & Folyo">{translateCategory('Baskı & Folyo')}</option>
                  <option value="Hırdavat & Aksesuar">{translateCategory('Hırdavat & Aksesuar')}</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Malzeme Adı', 'Material Name')}
                </label>
                <input
                  required
                  value={matForm.name}
                  onChange={(e) => setMatForm({ ...matForm, name: e.target.value })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L('Örn: 8mm Şeffaf Dökme Pleksi', 'e.g. 8mm Clear Cast Acrylic')}
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Birim', 'Unit')}
                </label>
                <select
                  value={matForm.unit}
                  onChange={(e) => setMatForm({ ...matForm, unit: e.target.value as MaterialUnit })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                >
                  <option value="Plaka">{L('Plaka', 'Sheet')}</option>
                  <option value="Metre">{L('Metre', 'Meter')}</option>
                  <option value="Adet">{L('Adet', 'Pcs')}</option>
                  <option value="Kg">Kg</option>
                  <option value="Litre">{L('Litre', 'Liter')}</option>
                  <option value="Rulo">{L('Rulo', 'Roll')}</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Birim Maliyet (₺)', 'Unit Cost (TRY)')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={matForm.unitCost}
                  onChange={(e) => setMatForm({ ...matForm, unitCost: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Açılış Stok Miktarı', 'Opening Stock Qty')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={matForm.stockQty}
                  onChange={(e) => setMatForm({ ...matForm, stockQty: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Kritik Stok Seviyesi', 'Critical Stock Level')}
                </label>
                <input
                  type="number"
                  min={0}
                  value={matForm.criticalLevel}
                  onChange={(e) => setMatForm({ ...matForm, criticalLevel: Number(e.target.value) })}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewMaterial(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Malzemeyi Kaydet', 'Save Material')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MOVEMENT MODAL */}
      {movementModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-slate-950/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleStockMovement}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {movementModal.type === 'giris'
                  ? L('Satın Alma / Malzeme Girişi', 'Procurement / Stock Receipt')
                  : movementModal.type === 'cikis'
                    ? L('Üretim Çıkışı', 'Production Stock Issue')
                    : L('Fire Kaydı', 'Scrap Entry')}
              </h3>
              <button
                type="button"
                onClick={() => setMovementModal(null)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-300">
              {movementModal.material.name} ({L('Mevcut:', 'On Hand:')} {movementModal.material.stockQty}{' '}
              {movementModal.material.unit})
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Miktar', 'Quantity')} ({movementModal.material.unit})
                </label>
                <input
                  type="number"
                  required
                  min={1}
                  value={movQty}
                  onChange={(e) => setMovQty(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-mono"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('İlgili İş Emri Kodu (Opsiyonel)', 'Work Order Code (Optional)')}
                </label>
                <input
                  value={movWoCode}
                  onChange={(e) => setMovWoCode(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm font-mono"
                  placeholder="WO-2026-001"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-200 mb-1">
                  {L('Not / İrsaliye', 'Note / Waybill')}
                </label>
                <input
                  value={movNote}
                  onChange={(e) => setMovNote(e.target.value)}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg text-sm"
                  placeholder={L('İrsaliye no veya fire sebebi...', 'Waybill no or scrap reason...')}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMovementModal(null)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('İşlemi Onayla', 'Confirm Movement')}
              </button>
            </div>
          </form>
        </div>
      )}
      {showBulkImport && (
        <BulkMaterialImportModal
          existingMaterials={data.materials}
          onClose={() => setShowBulkImport(false)}
        />
      )}
    </div>
  );
}
