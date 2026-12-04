import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import {
  type Brand,
  type CompanySettings,
  type DispatchLot,
  type Employee,
  type Invoice,
  type Material,
  type PayrollRecord,
  type Project,
  type QualityReport,
  type ServiceTicket,
  type ShipmentRoute,
  type StockMovement,
  type UserProfile,
  type Vehicle,
  type WorkOrder,
  WORKSPACE_ID,
} from '../types/erp';

export interface ErpDataState {
  brands: Brand[];
  projects: Project[];
  workOrders: WorkOrder[];
  dispatchLots: DispatchLot[];
  shipmentRoutes: ShipmentRoute[];
  vehicles: Vehicle[];
  materials: Material[];
  stockMovements: StockMovement[];
  qcReports: QualityReport[];
  invoices: Invoice[];
  serviceTickets: ServiceTicket[];
  employees: Employee[];
  payrollRecords: PayrollRecord[];
  teamUsers: UserProfile[];
  companySettings: CompanySettings | null;
  loading: boolean;
}

export function useErpData(): ErpDataState {
  const {
    user,
    profile,
    authReady,
    isHrOrFinance,
    isExternalClient,
    isDeactivated,
    canView,
    clientPermissions,
  } = useAuth();
  const [brands, setBrands] = useState<Brand[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [dispatchLots, setDispatchLots] = useState<DispatchLot[]>([]);
  const [shipmentRoutes, setShipmentRoutes] = useState<ShipmentRoute[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [qcReports, setQcReports] = useState<QualityReport[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [serviceTickets, setServiceTickets] = useState<ServiceTicket[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [payrollRecords, setPayrollRecords] = useState<PayrollRecord[]>([]);
  const [teamUsers, setTeamUsers] = useState<UserProfile[]>([]);
  const [companySettings, setCompanySettings] = useState<CompanySettings | null>(null);
  const [loading, setLoading] = useState(true);

  const canViewFinance = canView('finance');

  useEffect(() => {
    if (!authReady || !user || !profile || isDeactivated) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const wsFilter = where('workspaceId', '==', WORKSPACE_ID);
    const unsubs: (() => void)[] = [];
    let initialLoaded = 0;

    if (isExternalClient) {
      // External Client Portal: strictly subscribe ONLY to their assigned brand's permitted records
      setVehicles([]);
      setMaterials([]);
      setStockMovements([]);
      setQcReports([]);
      setInvoices([]);
      setEmployees([]);
      setPayrollRecords([]);
      setTeamUsers([]);
      unsubs.push(
        onSnapshot(
          doc(db, 'companySettings', 'main'),
          (snap) => {
            setCompanySettings(
              snap.exists() ? ({ id: snap.id, ...snap.data() } as CompanySettings) : null,
            );
          },
          () => {
            setCompanySettings(null);
          },
        ),
      );

      const canReadOrders = clientPermissions.orders !== 'none';
      const canReadProd = canReadOrders && clientPermissions.liveProduction === 'view';
      const canReadTickets = clientPermissions.supportTickets !== 'none';

      const clientFilter = where('clientUids', 'array-contains', user.uid);
      const totalClientStreams =
        1 + (canReadOrders ? 1 : 0) + (canReadProd ? 3 : 0) + (canReadTickets ? 1 : 0);
      const markClientLoaded = () => {
        initialLoaded += 1;
        if (initialLoaded >= totalClientStreams) {
          setLoading(false);
        }
      };

      const subscribeClientCol = <T extends { id: string }>(
        colName: string,
        setter: React.Dispatch<React.SetStateAction<T[]>>,
      ) => {
        const q = query(collection(db, colName), wsFilter, clientFilter);
        let first = true;
        const unsub = onSnapshot(
          q,
          (snap) => {
            setter(snap.docs.map((d) => ({ id: d.id, ...d.data() } as T)));
            if (first) {
              first = false;
              markClientLoaded();
            }
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, colName);
          },
        );
        unsubs.push(unsub);
      };

      subscribeClientCol<Brand>('brands', setBrands);
      if (canReadOrders) {
        subscribeClientCol<Project>('projects', setProjects);
      } else {
        setProjects([]);
      }
      if (canReadProd) {
        subscribeClientCol<WorkOrder>('workOrders', setWorkOrders);
        subscribeClientCol<DispatchLot>('dispatchLots', setDispatchLots);
        subscribeClientCol<ShipmentRoute>('shipmentRoutes', setShipmentRoutes);
      } else {
        setWorkOrders([]);
        setDispatchLots([]);
        setShipmentRoutes([]);
      }
      if (canReadTickets) {
        subscribeClientCol<ServiceTicket>('serviceTickets', setServiceTickets);
      } else {
        setServiceTickets([]);
      }

      return () => {
        unsubs.forEach((u) => u());
      };
    }

    // Internal Staff Workspace
    const totalStreams = 13 + (canViewFinance ? 1 : 0);
    const markLoaded = () => {
      initialLoaded += 1;
      if (initialLoaded >= totalStreams) {
        setLoading(false);
      }
    };

    const subscribeCol = <T extends { id: string }>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
    ) => {
      const q = query(collection(db, colName), wsFilter);
      let first = true;
      const unsub = onSnapshot(
        q,
        (snap) => {
          const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as T));
          setter(list);
          if (first) {
            first = false;
            markLoaded();
          }
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, colName);
        },
      );
      unsubs.push(unsub);
    };

    subscribeCol<Brand>('brands', setBrands);
    subscribeCol<Project>('projects', setProjects);
    subscribeCol<WorkOrder>('workOrders', setWorkOrders);
    subscribeCol<DispatchLot>('dispatchLots', setDispatchLots);
    subscribeCol<ShipmentRoute>('shipmentRoutes', setShipmentRoutes);
    subscribeCol<Vehicle>('vehicles', setVehicles);
    subscribeCol<Material>('materials', setMaterials);
    subscribeCol<StockMovement>('stockMovements', setStockMovements);
    subscribeCol<QualityReport>('qcReports', setQcReports);
    subscribeCol<ServiceTicket>('serviceTickets', setServiceTickets);
    subscribeCol<Employee>('employees', setEmployees);

    if (canViewFinance) {
      subscribeCol<Invoice>('invoices', setInvoices);
    } else {
      setInvoices([]);
    }

    // Team users directory
    let firstUsers = true;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), wsFilter),
        (snap) => {
          setTeamUsers(snap.docs.map((d) => d.data() as UserProfile));
          if (firstUsers) {
            firstUsers = false;
            markLoaded();
          }
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'users'),
      ),
    );

    // Company settings
    let firstSettings = true;
    unsubs.push(
      onSnapshot(
        query(collection(db, 'companySettings'), wsFilter),
        (snap) => {
          const firstDoc = snap.docs[0];
          setCompanySettings(
            firstDoc ? ({ id: firstDoc.id, ...firstDoc.data() } as CompanySettings) : null,
          );
          if (firstSettings) {
            firstSettings = false;
            markLoaded();
          }
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'companySettings'),
      ),
    );

    // Payroll (only for HR/Finance/Admin)
    if (isHrOrFinance) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'payrollRecords'), wsFilter),
          (snap) => {
            setPayrollRecords(
              snap.docs.map((d) => ({ id: d.id, ...d.data() } as PayrollRecord)),
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'payrollRecords'),
        ),
      );
    } else {
      setPayrollRecords([]);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    authReady,
    user,
    profile,
    isHrOrFinance,
    isExternalClient,
    isDeactivated,
    canViewFinance,
    clientPermissions.orders,
    clientPermissions.liveProduction,
    clientPermissions.supportTickets,
  ]);

  return {
    brands,
    projects,
    workOrders,
    dispatchLots,
    shipmentRoutes,
    vehicles,
    materials,
    stockMovements,
    qcReports,
    invoices,
    serviceTickets,
    employees,
    payrollRecords,
    teamUsers,
    companySettings,
    loading,
  };
}
