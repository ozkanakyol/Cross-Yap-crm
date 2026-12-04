import { useState } from 'react';
import { Lock, Pencil, Plus, ShieldAlert, X } from 'lucide-react';
import { doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useAuth } from '../../contexts/AuthContext';
import { usePreferences } from '../../contexts/PreferencesContext';
import { getLocalizedStationLabel, getLocalizedStations } from '../../i18n/erpLabels';
import type { ErpDataState } from '../../hooks/useErpData';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { formatCurrency, formatDate } from '../../lib/format';
import {
  type Employee,
  type PayrollRecord,
  type StationFilterCode,
  WORKSPACE_ID,
} from '../../types/erp';

interface HrSafetyViewProps {
  data: ErpDataState;
  canEdit?: boolean;
}

export function HrSafetyView({ data, canEdit = true }: HrSafetyViewProps) {
  const { user, isHrOrFinance } = useAuth();
  const { lang, L } = usePreferences();
  const localizedStations = getLocalizedStations(lang);

  const [subTab, setSubTab] = useState<'staff' | 'payroll' | 'isg'>('staff');
  const [stationFilter, setStationFilter] = useState<'hepsi' | StationFilterCode>('hepsi');
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [empSaving, setEmpSaving] = useState(false);
  const [showNewPayroll, setShowNewPayroll] = useState(false);

  const [empForm, setEmpForm] = useState({
    fullName: '',
    roleTitle: '',
    department: 'Atölye Üretim',
    stationCode: 'ahsap_cnc' as StationFilterCode,
    shift: 'Gündüz (08:30-18:00)' as Employee['shift'],
    status: 'aktif' as Employee['status'],
    isgCertName: 'Temel İSG & Mesleki Yeterlilik',
    isgExpiryDate: '2027-11-01',
    healthCheckDate: '2027-06-01',
    isgStatus: 'gecerli' as Employee['isgStatus'],
  });

  const [payForm, setPayForm] = useState({
    employeeId: '',
    periodMonth: '2026-11',
    baseSalary: 38000,
    overtimeHours: 10,
    overtimePay: 3500,
    bonus: 1500,
    deductions: 0,
  });

  const openNewEmpModal = () => {
    setEditingEmp(null);
    setEmpForm({
      fullName: '',
      roleTitle: '',
      department: 'Atölye Üretim',
      stationCode: 'ahsap_cnc',
      shift: 'Gündüz (08:30-18:00)',
      status: 'aktif',
      isgCertName: 'Temel İSG & Mesleki Yeterlilik',
      isgExpiryDate: '2027-11-01',
      healthCheckDate: '2027-06-01',
      isgStatus: 'gecerli',
    });
    setShowEmpModal(true);
  };

  const openEditEmpModal = (emp: Employee) => {
    setEditingEmp(emp);
    setEmpForm({
      fullName: emp.fullName || '',
      roleTitle: emp.roleTitle || '',
      department: emp.department || 'Atölye Üretim',
      stationCode: emp.stationCode || 'all',
      shift: emp.shift || 'Gündüz (08:30-18:00)',
      status: emp.status || 'aktif',
      isgCertName: emp.isgCertName || 'Temel İSG & Mesleki Yeterlilik',
      isgExpiryDate: emp.isgExpiryDate || '',
      healthCheckDate: emp.healthCheckDate || '',
      isgStatus: emp.isgStatus || 'gecerli',
    });
    setShowEmpModal(true);
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || empForm.fullName.trim().length < 2) return;
    setEmpSaving(true);
    const fields = {
      fullName: empForm.fullName.trim().slice(0, 100),
      roleTitle: (empForm.roleTitle.trim() || 'Atölye Operatörü').slice(0, 80),
      department: (empForm.department.trim() || 'Atölye Üretim').slice(0, 60),
      stationCode: empForm.stationCode,
      shift: empForm.shift,
      status: empForm.status,
      isgCertName: empForm.isgCertName.trim().slice(0, 120),
      isgExpiryDate: empForm.isgExpiryDate.trim().slice(0, 32),
      healthCheckDate: empForm.healthCheckDate.trim().slice(0, 32),
      isgStatus: empForm.isgStatus,
      updatedAt: serverTimestamp(),
    };

    try {
      if (editingEmp) {
        await updateDoc(doc(db, 'employees', editingEmp.id), fields);
      } else {
        const id = `emp_${Date.now()}`;
        await setDoc(doc(db, 'employees', id), {
          ...fields,
          workspaceId: WORKSPACE_ID,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
        });
      }
      setShowEmpModal(false);
      setEditingEmp(null);
    } catch (err) {
      handleFirestoreError(
        err,
        editingEmp ? OperationType.UPDATE : OperationType.CREATE,
        editingEmp ? `employees/${editingEmp.id}` : 'employees',
      );
    } finally {
      setEmpSaving(false);
    }
  };

  const handleRenewIsg = async (emp: Employee) => {
    try {
      await updateDoc(doc(db, 'employees', emp.id), {
        isgStatus: 'gecerli',
        isgExpiryDate: '2027-11-20',
        healthCheckDate: '2027-11-20',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `employees/${emp.id}`);
    }
  };

  const handleCreatePayroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !payForm.employeeId) return;
    const emp = data.employees.find((em) => em.id === payForm.employeeId);
    if (!emp) return;
    const netPay = Math.max(
      0,
      Number(payForm.baseSalary) +
        Number(payForm.overtimePay) +
        Number(payForm.bonus) -
        Number(payForm.deductions),
    );
    const id = `pay_${Date.now()}`;
    try {
      await setDoc(doc(db, 'payrollRecords', id), {
        employeeId: emp.id,
        employeeName: emp.fullName,
        department: emp.department,
        periodMonth: payForm.periodMonth,
        baseSalary: Number(payForm.baseSalary),
        overtimeHours: Number(payForm.overtimeHours),
        overtimePay: Number(payForm.overtimePay),
        bonus: Number(payForm.bonus),
        deductions: Number(payForm.deductions),
        netPay,
        paymentStatus: 'hesaplandi',
        workspaceId: WORKSPACE_ID,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setShowNewPayroll(false);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `payrollRecords/${id}`);
    }
  };

  const handleMarkPayrollPaid = async (rec: PayrollRecord) => {
    try {
      await updateDoc(doc(db, 'payrollRecords', rec.id), {
        paymentStatus: 'odendi',
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `payrollRecords/${rec.id}`);
    }
  };

  const formatShiftLabel = (shift: Employee['shift']) => {
    if (lang === 'tr') return shift;
    if (shift.startsWith('Gündüz')) return 'Day Shift (08:30-18:00)';
    if (shift.startsWith('Gece')) return 'Night Shift (18:00-02:30)';
    return 'Field / Installation';
  };

  const totalPayrollNet = data.payrollRecords.reduce((s, r) => s + (r.netPay || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 border border-transparent dark:border-slate-800 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setSubTab('staff')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === 'staff'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {L('Personel & Ekipler', 'Staff & Teams')} ({data.employees.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('payroll')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === 'payroll'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {L('Maaş & Bordro', 'Salaries & Payroll')}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('isg')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
              subTab === 'isg'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {L('İş Sağlığı ve Güvenliği (İSG)', 'Health & Safety (HSE)')}
          </button>
        </div>

        <div className="flex items-center gap-2">
          {subTab === 'staff' && (
            <select
              value={stationFilter}
              onChange={(e) => setStationFilter(e.target.value as 'hepsi' | StationFilterCode)}
              className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
            >
              <option value="hepsi">
                {L('Tüm İstasyonlar', 'All Stations')} ({data.employees.length})
              </option>
              <option value="all">
                {L('Yönetim / Planlama / Depo', 'Management / Planning / Warehouse')}
              </option>
              {localizedStations.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.shortLabel} ({data.employees.filter((em) => em.stationCode === s.code).length})
                </option>
              ))}
            </select>
          )}
          {subTab === 'staff' && canEdit && (
            <button
              type="button"
              onClick={openNewEmpModal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L('Yeni Personel Ekle', 'Add Employee')}</span>
            </button>
          )}
          {subTab === 'payroll' && isHrOrFinance && canEdit && (
            <button
              type="button"
              onClick={() => {
                if (data.employees.length > 0 && !payForm.employeeId) {
                  setPayForm((f) => ({ ...f, employeeId: data.employees[0].id }));
                }
                setShowNewPayroll(true);
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{L('Bordro Hesapla', 'Calculate Payroll')}</span>
            </button>
          )}
        </div>
      </div>

      {/* STAFF & STATION TEAMS */}
      {subTab === 'staff' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Personel', 'Employee')}</th>
                <th className="py-3 px-4 font-medium">
                  {L('Departman & Görev / Unvan', 'Department & Title')}
                </th>
                <th className="py-3 px-4 font-medium">{L('Atölye İstasyonu', 'Workshop Station')}</th>
                <th className="py-3 px-4 font-medium">{L('Vardiya', 'Shift')}</th>
                <th className="py-3 px-4 font-medium">{L('Sistem Yetkisi', 'System Access')}</th>
                <th className="py-3 px-4 font-medium">{L('Durum', 'Status')}</th>
                {canEdit && (
                  <th className="py-3 px-4 font-medium text-right">{L('İşlem', 'Action')}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.employees
                .filter((emp) => stationFilter === 'hepsi' || emp.stationCode === stationFilter)
                .map((emp) => {
                  const stName = getLocalizedStationLabel(emp.stationCode, lang);
                  const matchedAccount = data.teamUsers.find(
                    (u) =>
                      (u.userType || (u.role === 'musteri' ? 'external_client' : 'internal')) ===
                        'internal' &&
                      u.displayName.trim().toLowerCase() === emp.fullName.trim().toLowerCase(),
                  );
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {emp.fullName}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="text-slate-900 dark:text-slate-100">{emp.roleTitle}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {emp.department}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">{stName}</td>
                      <td className="py-3.5 px-4 text-slate-600 dark:text-slate-400">
                        {formatShiftLabel(emp.shift)}
                      </td>
                      <td className="py-3.5 px-4">
                        {matchedAccount ? (
                          <span
                            className={`font-medium ${
                              matchedAccount.active === false
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {matchedAccount.username
                              ? `@${matchedAccount.username}`
                              : L('Tanımlı', 'Assigned')}
                            {matchedAccount.active === false
                              ? L(' · Askıda', ' · Suspended')
                              : L(' · Yetkili', ' · Active')}
                          </span>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">
                            {L('Giriş Hesabı Yok', 'No Login Account')}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`font-medium ${
                            emp.status === 'aktif'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : emp.status === 'izinli'
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {emp.status === 'aktif'
                            ? L('Aktif', 'Active')
                            : emp.status === 'izinli'
                              ? L('İzinli', 'On Leave')
                              : L('Pasif', 'Inactive')}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openEditEmpModal(emp)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>{L('Düzenle', 'Edit')}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      )}

      {/* PAYROLL (ROLE-RESTRICTED) */}
      {subTab === 'payroll' &&
        (!isHrOrFinance ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-2">
            <Lock className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto" />
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {L('Yetkili Erişimi Gerekli', 'Authorized Access Required')}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {L(
                'Maaş ve bordro verileri kişisel veri gizliliği gereği yalnızca Sistem Yöneticisi, İK ve Muhasebe rollerine açıktır.',
                'Salary and payroll records are restricted to System Administrator, HR, and Accounting roles for data privacy.',
              )}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {L('Toplam Aylık Net Bordro Yükü', 'Total Monthly Net Payroll')}
                </div>
                <div className="text-2xl font-display font-bold text-slate-900 dark:text-white tabular-nums mt-1">
                  {formatCurrency(totalPayrollNet)}
                </div>
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {data.payrollRecords.length} {L('personel bordrosu', 'payroll records')}
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                    <th className="py-3 px-4 font-medium">{L('Personel', 'Employee')}</th>
                    <th className="py-3 px-4 font-medium">{L('Dönem', 'Period')}</th>
                    <th className="py-3 px-4 font-medium text-right">{L('Taban Maaş', 'Base Salary')}</th>
                    <th className="py-3 px-4 font-medium text-right">{L('Fazla Mesai', 'Overtime')}</th>
                    <th className="py-3 px-4 font-medium text-right">{L('Prim', 'Bonus')}</th>
                    <th className="py-3 px-4 font-medium text-right">{L('Kesinti', 'Deductions')}</th>
                    <th className="py-3 px-4 font-medium text-right">{L('Net Ödenecek', 'Net Payable')}</th>
                    <th className="py-3 px-4 font-medium text-right">{L('Durum', 'Status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {data.payrollRecords.map((rec) => (
                    <tr key={rec.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900 dark:text-slate-100">
                          {rec.employeeName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {rec.department || '-'}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-300">
                        {rec.periodMonth}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                        {formatCurrency(rec.baseSalary)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                        {rec.overtimeHours}{L('s', 'h')} · {formatCurrency(rec.overtimePay)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        +{formatCurrency(rec.bonus)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-red-600 dark:text-red-400">
                        -{formatCurrency(rec.deductions)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {formatCurrency(rec.netPay)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {rec.paymentStatus === 'odendi' ? (
                          <span className="font-medium text-emerald-700 dark:text-emerald-400">
                            {L('Ödendi', 'Paid')}
                          </span>
                        ) : canEdit ? (
                          <button
                            type="button"
                            onClick={() => handleMarkPayrollPaid(rec)}
                            className="px-2.5 py-1 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                          >
                            {L('Ödendi İşaretle', 'Mark Paid')}
                          </button>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400">
                            {L('Hesaplandı', 'Calculated')}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}

      {/* ISG OCCUPATIONAL HEALTH & SAFETY */}
      {subTab === 'isg' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-800/60">
                <th className="py-3 px-4 font-medium">{L('Personel', 'Employee')}</th>
                <th className="py-3 px-4 font-medium">
                  {L('İSG Sertifika / Yetki Belgesi', 'HSE Certificate / Qualification')}
                </th>
                <th className="py-3 px-4 font-medium text-right">
                  {L('Belge Geçerlilik', 'Certificate Expiry')}
                </th>
                <th className="py-3 px-4 font-medium text-right">
                  {L('Periyodik Muayene', 'Health Check')}
                </th>
                <th className="py-3 px-4 font-medium">{L('İSG Durumu', 'HSE Status')}</th>
                <th className="py-3 px-4 font-medium text-right">{L('İşlem', 'Action')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.employees.map((emp) => (
                <tr key={emp.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                  <td className="py-3.5 px-4">
                    <div className="font-medium text-slate-900 dark:text-slate-100">
                      {emp.fullName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {emp.roleTitle}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300">
                    {emp.isgCertName || L('Temel İSG', 'Basic HSE')}
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {formatDate(emp.isgExpiryDate)}
                  </td>
                  <td className="py-3.5 px-4 text-right tabular-nums text-slate-600 dark:text-slate-300">
                    {formatDate(emp.healthCheckDate)}
                  </td>
                  <td className="py-3.5 px-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 font-medium ${
                        emp.isgStatus === 'gecerli'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : emp.isgStatus === 'yaklasiyor'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {emp.isgStatus !== 'gecerli' && <ShieldAlert className="w-3.5 h-3.5" />}
                      {emp.isgStatus === 'gecerli'
                        ? L('Geçerli', 'Valid')
                        : emp.isgStatus === 'yaklasiyor'
                          ? L('Yenileme Yaklaşıyor', 'Expiring Soon')
                          : L('Süresi Doldu', 'Expired')}
                    </span>
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    {canEdit && (
                      <div className="inline-flex items-center gap-1.5">
                        {emp.isgStatus !== 'gecerli' && (
                          <button
                            type="button"
                            onClick={() => handleRenewIsg(emp)}
                            className="px-2.5 py-1 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
                          >
                            {L('1 Yıl Yenile', 'Renew 1 Year')}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditEmpModal(emp)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>{L('Düzenle', 'Edit')}</span>
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* CREATE / EDIT EMPLOYEE MODAL */}
      {showEmpModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 overflow-y-auto flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveEmployee(e)}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4 my-8"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {editingEmp
                  ? L(`Personel Kartını Düzenle (${editingEmp.fullName})`, `Edit Employee (${editingEmp.fullName})`)
                  : L('Yeni Personel & İSG Kaydı', 'New Employee & HSE Record')}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowEmpModal(false);
                  setEditingEmp(null);
                }}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Ad Soyad *', 'Full Name *')}
                  </label>
                  <input
                    required
                    minLength={2}
                    maxLength={100}
                    value={empForm.fullName}
                    onChange={(e) => setEmpForm({ ...empForm, fullName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Çalışma Durumu', 'Employment Status')}
                  </label>
                  <select
                    value={empForm.status}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, status: e.target.value as Employee['status'] })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="aktif">{L('Aktif', 'Active')}</option>
                    <option value="izinli">{L('İzinli', 'On Leave')}</option>
                    <option value="pasif">{L('Pasif', 'Inactive')}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Görev / Unvan *', 'Job Title *')}
                  </label>
                  <input
                    required
                    minLength={2}
                    maxLength={80}
                    value={empForm.roleTitle}
                    onChange={(e) => setEmpForm({ ...empForm, roleTitle: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    placeholder={L('Örn: UV Baskı Operatörü', 'e.g. UV Print Operator')}
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Departman *', 'Department *')}
                  </label>
                  <input
                    required
                    minLength={1}
                    maxLength={60}
                    value={empForm.department}
                    onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                    placeholder={L('Örn: Ahşap CNC Atölyesi', 'e.g. Wood CNC Workshop')}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Atölye İstasyonu', 'Workshop Station')}
                  </label>
                  <select
                    value={empForm.stationCode}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, stationCode: e.target.value as StationFilterCode })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="all">
                      {L('Genel / Planlama / Depo', 'General / Planning / Warehouse')}
                    </option>
                    {localizedStations.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.shortLabel}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Vardiya', 'Shift')}
                  </label>
                  <select
                    value={empForm.shift}
                    onChange={(e) =>
                      setEmpForm({ ...empForm, shift: e.target.value as Employee['shift'] })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="Gündüz (08:30-18:00)">
                      {L('Gündüz (08:30-18:00)', 'Day Shift (08:30-18:00)')}
                    </option>
                    <option value="Gece (18:00-02:30)">
                      {L('Gece (18:00-02:30)', 'Night Shift (18:00-02:30)')}
                    </option>
                    <option value="Saha / Montaj">
                      {L('Saha / Montaj', 'Field / Installation')}
                    </option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('İSG Sertifika / Yetki Belgesi', 'HSE Certificate / Permit')}
                  </label>
                  <input
                    maxLength={120}
                    value={empForm.isgCertName}
                    onChange={(e) => setEmpForm({ ...empForm, isgCertName: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('İSG Durumu', 'HSE Status')}
                  </label>
                  <select
                    value={empForm.isgStatus}
                    onChange={(e) =>
                      setEmpForm({
                        ...empForm,
                        isgStatus: e.target.value as Employee['isgStatus'],
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                  >
                    <option value="gecerli">{L('Geçerli', 'Valid')}</option>
                    <option value="yaklasiyor">{L('Yenileme Yaklaşıyor', 'Expiring Soon')}</option>
                    <option value="suresi_doldu">{L('Süresi Doldu', 'Expired')}</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('İSG Bitiş Tarihi', 'HSE Expiry Date')}
                  </label>
                  <input
                    type="date"
                    value={empForm.isgExpiryDate}
                    onChange={(e) => setEmpForm({ ...empForm, isgExpiryDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Sağlık Muayenesi', 'Health Check Date')}
                  </label>
                  <input
                    type="date"
                    value={empForm.healthCheckDate}
                    onChange={(e) => setEmpForm({ ...empForm, healthCheckDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={empSaving}
                onClick={() => {
                  setShowEmpModal(false);
                  setEditingEmp(null);
                }}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                disabled={empSaving}
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white disabled:opacity-60 cursor-pointer"
              >
                {empSaving
                  ? L('Kaydediliyor...', 'Saving...')
                  : editingEmp
                    ? L('Değişiklikleri Kaydet', 'Save Changes')
                    : L('Personeli Kaydet', 'Save Employee')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* NEW PAYROLL MODAL */}
      {showNewPayroll && (
        <div className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreatePayroll}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {L('Aylık Bordro Hesapla', 'Calculate Monthly Payroll')}
              </h3>
              <button
                type="button"
                onClick={() => setShowNewPayroll(false)}
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  {L('Personel', 'Employee')}
                </label>
                <select
                  required
                  value={payForm.employeeId}
                  onChange={(e) => setPayForm({ ...payForm, employeeId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                >
                  {data.employees.map((em) => (
                    <option key={em.id} value={em.id}>
                      {em.fullName} ({em.department})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Dönem (YYYY-AA)', 'Period (YYYY-MM)')}
                  </label>
                  <input
                    required
                    value={payForm.periodMonth}
                    onChange={(e) => setPayForm({ ...payForm, periodMonth: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Taban Maaş (₺)', 'Base Salary (₺)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={payForm.baseSalary}
                    onChange={(e) => setPayForm({ ...payForm, baseSalary: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Mesai (Saat)', 'Overtime (Hrs)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={payForm.overtimeHours}
                    onChange={(e) =>
                      setPayForm({
                        ...payForm,
                        overtimeHours: Number(e.target.value),
                        overtimePay: Number(e.target.value) * 350,
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Prim (₺)', 'Bonus (₺)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={payForm.bonus}
                    onChange={(e) => setPayForm({ ...payForm, bonus: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    {L('Kesinti (₺)', 'Deductions (₺)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={payForm.deductions}
                    onChange={(e) => setPayForm({ ...payForm, deductions: Number(e.target.value) })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 rounded-lg text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewPayroll(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400 cursor-pointer"
              >
                {L('Vazgeç', 'Cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer"
              >
                {L('Bordro Oluştur', 'Create Payroll')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
