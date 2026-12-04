import {
  arrayUnion,
  doc,
  serverTimestamp,
  setDoc,
  type WriteBatch,
  writeBatch,
} from 'firebase/firestore';
import { normalizeLoginEmail } from '../contexts/AuthContext';
import {
  type ClientPermissions,
  DEFAULT_CLIENT_PERMISSIONS,
  type DispatchLot,
  getDefaultPermissionsForRole,
  type Project,
  type ServiceTicket,
  type ShipmentRoute,
  type WorkOrder,
  WORKSPACE_ID,
} from '../types/erp';
import { createAccountWithCredentials, db } from './firebase';

export const READONLY_CLIENT_PERMISSIONS: ClientPermissions = {
  orders: 'view',
  liveProduction: 'view',
  sampleApproval: 'view',
  supportTickets: 'view',
  quoteView: 'none',
};

export const FULL_QUOTE_CLIENT_PERMISSIONS: ClientPermissions = {
  orders: 'edit',
  liveProduction: 'view',
  sampleApproval: 'edit',
  supportTickets: 'edit',
  quoteView: 'view',
};

export type BrandRepPresetKey = 'standard' | 'with_quote' | 'readonly';

export function getClientPermissionsForPreset(preset: BrandRepPresetKey): ClientPermissions {
  switch (preset) {
    case 'with_quote':
      return { ...FULL_QUOTE_CLIENT_PERMISSIONS };
    case 'readonly':
      return { ...READONLY_CLIENT_PERMISSIONS };
    case 'standard':
    default:
      return { ...DEFAULT_CLIENT_PERMISSIONS };
  }
}

export function mapProvisioningError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/email-already-in-use':
      return 'Bu kullanıcı adı veya e-posta adresi sistemde zaten kayıtlı.';
    case 'auth/weak-password':
      return 'Şifre en az 6 karakter uzunluğunda olmalıdır.';
    case 'auth/invalid-email':
      return 'Geçersiz kullanıcı adı formatı. Yalnızca harf, rakam, nokta ve alt çizgi kullanın.';
    case 'auth/operation-not-allowed':
      return 'Kullanıcı adı/şifre ile hesap oluşturma için Firebase Console > Authentication > Sign-in method bölümünden "E-posta/Şifre" sağlayıcısını etkinleştirmeniz gerekir.';
    default:
      return err instanceof Error ? err.message : 'Hesap oluşturulamadı.';
  }
}

export function toUsernameSlug(fullName: string): string {
  const trMap: Record<string, string> = {
    ç: 'c',
    Ç: 'c',
    ğ: 'g',
    Ğ: 'g',
    ı: 'i',
    İ: 'i',
    ö: 'o',
    Ö: 'o',
    ş: 's',
    Ş: 's',
    ü: 'u',
    Ü: 'u',
  };
  return fullName
    .split('')
    .map((ch) => trMap[ch] ?? ch)
    .join('')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.+|\.+$/g, '');
}

export function validateBrandRepCredentials(params: {
  displayName: string;
  username: string;
  password: string;
}): { error?: string; cleanUsername: string; loginEmail: string } {
  const cleanName = params.displayName.trim();
  const rawUsername = params.username.trim().toLowerCase();
  if (!cleanName) {
    return {
      error: 'Marka yetkilisi ad soyadı zorunludur.',
      cleanUsername: '',
      loginEmail: '',
    };
  }
  if (!rawUsername) {
    return {
      error: 'Marka yetkilisi için giriş kullanıcı adı zorunludur.',
      cleanUsername: '',
      loginEmail: '',
    };
  }
  if (rawUsername.includes('@')) {
    return {
      error: 'Giriş kullanıcı adı alanına e-posta değil, kısa kullanıcı adı yazın (örn: pastel.yetkili).',
      cleanUsername: '',
      loginEmail: '',
    };
  }
  const cleanUsername = rawUsername.replace(/[^a-z0-9._-]/g, '').slice(0, 80);
  if (cleanUsername.length < 3) {
    return {
      error: 'Kullanıcı adı en az 3 karakter (harf, rakam, nokta veya alt çizgi) olmalıdır.',
      cleanUsername: '',
      loginEmail: '',
    };
  }
  if (!params.password || params.password.length < 6) {
    return {
      error: 'Marka yetkilisi şifresi en az 6 karakter olmalıdır.',
      cleanUsername,
      loginEmail: '',
    };
  }
  const loginEmail = normalizeLoginEmail(cleanUsername, 'external_client');
  return { cleanUsername, loginEmail };
}

export async function syncBrandClientUid(params: {
  brandId: string;
  brandName?: string;
  clientUid: string;
  projects: Project[];
  workOrders: WorkOrder[];
  serviceTickets: ServiceTicket[];
  dispatchLots?: DispatchLot[];
  shipmentRoutes?: ShipmentRoute[];
}): Promise<void> {
  const {
    brandId,
    brandName,
    clientUid,
    projects,
    workOrders,
    serviceTickets,
    dispatchLots = [],
    shipmentRoutes = [],
  } = params;
  if (!brandId || !clientUid) return;

  const ops: ((batch: WriteBatch) => void)[] = [];
  ops.push((batch) =>
    batch.update(doc(db, 'brands', brandId), {
      clientUids: arrayUnion(clientUid),
      updatedAt: serverTimestamp(),
    }),
  );

  const matchingWoIds = new Set<string>();

  for (const prj of projects) {
    if (prj.brandId === brandId) {
      ops.push((batch) =>
        batch.update(doc(db, 'projects', prj.id), {
          clientUids: arrayUnion(clientUid),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  for (const wo of workOrders) {
    if (wo.brandId === brandId || (brandName && wo.brandName === brandName)) {
      matchingWoIds.add(wo.id);
      ops.push((batch) =>
        batch.update(doc(db, 'workOrders', wo.id), {
          brandId,
          clientUids: arrayUnion(clientUid),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  for (const tkt of serviceTickets) {
    if (tkt.brandId === brandId) {
      ops.push((batch) =>
        batch.update(doc(db, 'serviceTickets', tkt.id), {
          clientUids: arrayUnion(clientUid),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  for (const lot of dispatchLots) {
    if (
      lot.brandId === brandId ||
      (brandName && lot.brandName === brandName) ||
      matchingWoIds.has(lot.workOrderId)
    ) {
      ops.push((batch) =>
        batch.update(doc(db, 'dispatchLots', lot.id), {
          brandId,
          clientUids: arrayUnion(clientUid),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  for (const route of shipmentRoutes) {
    if (route.workOrderIds?.some((woId) => matchingWoIds.has(woId))) {
      ops.push((batch) =>
        batch.update(doc(db, 'shipmentRoutes', route.id), {
          clientUids: arrayUnion(clientUid),
          updatedAt: serverTimestamp(),
        }),
      );
    }
  }

  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function saveBrandRepresentativeProfileAndContact(params: {
  brandId: string;
  brandName: string;
  repUid: string;
  displayName: string;
  username: string;
  loginEmail: string;
  jobTitle?: string;
  phone?: string;
  contactEmail?: string;
  clientPermissions: ClientPermissions;
  createdByUid: string;
}): Promise<void> {
  const {
    brandId,
    brandName,
    repUid,
    displayName,
    username,
    loginEmail,
    jobTitle,
    phone,
    contactEmail,
    clientPermissions,
    createdByUid,
  } = params;

  const cleanName = displayName.trim().slice(0, 100);
  const cleanTitle = (jobTitle?.trim() || 'Marka Yetkilisi').slice(0, 80);
  const cleanPhone = (phone?.trim() || '').slice(0, 40);
  const cleanContactEmail = (contactEmail?.trim() || '').slice(0, 160);

  await setDoc(doc(db, 'users', repUid), {
    uid: repUid,
    username: username.trim().toLowerCase().slice(0, 80),
    displayName: cleanName,
    userType: 'external_client',
    role: 'musteri',
    jobTitle: cleanTitle,
    department: 'Marka Yetkilisi',
    stationCode: 'all',
    brandId,
    brandName: brandName.trim().slice(0, 120),
    permissions: getDefaultPermissionsForRole('musteri'),
    clientPermissions,
    active: true,
    workspaceId: WORKSPACE_ID,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'users', repUid, 'private', 'info'), {
    uid: repUid,
    email: loginEmail.slice(0, 160),
    ...(cleanPhone ? { phone: cleanPhone } : {}),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const contactId = `cnt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  await setDoc(doc(db, 'brands', brandId, 'contacts', contactId), {
    brandId,
    fullName: cleanName,
    title: cleanTitle,
    email: cleanContactEmail,
    phone: cleanPhone,
    workspaceId: WORKSPACE_ID,
    createdBy: createdByUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

export async function provisionBrandRepresentativeForExistingBrand(params: {
  brandId: string;
  brandName: string;
  displayName: string;
  username: string;
  password: string;
  jobTitle?: string;
  phone?: string;
  contactEmail?: string;
  clientPermissions: ClientPermissions;
  createdByUid: string;
  projects: Project[];
  workOrders: WorkOrder[];
  serviceTickets: ServiceTicket[];
  dispatchLots: DispatchLot[];
  shipmentRoutes: ShipmentRoute[];
}): Promise<string> {
  const check = validateBrandRepCredentials({
    displayName: params.displayName,
    username: params.username,
    password: params.password,
  });
  if (check.error) {
    throw new Error(check.error);
  }

  const repUid = await createAccountWithCredentials(check.loginEmail, params.password);

  await saveBrandRepresentativeProfileAndContact({
    brandId: params.brandId,
    brandName: params.brandName,
    repUid,
    displayName: params.displayName,
    username: check.cleanUsername,
    loginEmail: check.loginEmail,
    jobTitle: params.jobTitle,
    phone: params.phone,
    contactEmail: params.contactEmail,
    clientPermissions: params.clientPermissions,
    createdByUid: params.createdByUid,
  });

  await syncBrandClientUid({
    brandId: params.brandId,
    brandName: params.brandName,
    clientUid: repUid,
    projects: params.projects,
    workOrders: params.workOrders,
    serviceTickets: params.serviceTickets,
    dispatchLots: params.dispatchLots,
    shipmentRoutes: params.shipmentRoutes,
  });

  return repUid;
}
