import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  type AccessLevel,
  BOOTSTRAP_ADMIN_EMAIL,
  type ClientPermissions,
  DEFAULT_CLIENT_PERMISSIONS,
  getDefaultPermissionsForRole,
  type ModuleKey,
  type ModulePermissions,
  type NavTab,
  type UserProfile,
  WORKSPACE_ID,
} from '../types/erp';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  authError: string | null;
  isAdmin: boolean;
  isHrOrFinance: boolean;
  isExternalClient: boolean;
  isDeactivated: boolean;
  effectivePermissions: ModulePermissions;
  clientPermissions: ClientPermissions;
  getModuleAccess: (mod: NavTab) => AccessLevel;
  canView: (mod: NavTab) => boolean;
  canEdit: (mod: NavTab) => boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithCredentials: (
    usernameOrEmail: string,
    password: string,
    portalType: 'internal' | 'external_client',
  ) => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function normalizeLoginEmail(
  usernameOrEmail: string,
  portalType: 'internal' | 'external_client',
): string {
  const cleaned = usernameOrEmail.trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned.includes('@')) return cleaned;
  const safeUser = cleaned.replace(/[^a-z0-9._-]/g, '');
  return portalType === 'external_client'
    ? `${safeUser}@musteri.crossyapi.local`
    : `${safeUser}@personel.crossyapi.local`;
}

function mapAuthErrorToTurkish(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
      return 'Kullanıcı adı veya şifre hatalı. Lütfen yöneticinizden aldığınız bilgileri kontrol edin.';
    case 'auth/invalid-email':
      return 'Geçersiz kullanıcı adı veya e-posta formatı.';
    case 'auth/operation-not-allowed':
      return 'Kullanıcı adı/şifre girişi henüz Firebase Console üzerinden etkinleştirilmemiş. Sistem yöneticisi Authentication > Sign-in method > E-posta/Şifre seçeneğini aktif etmelidir.';
    case 'auth/too-many-requests':
      return 'Çok fazla hatalı deneme yapıldı. Lütfen birkaç dakika sonra tekrar deneyin.';
    case 'auth/user-disabled':
      return 'Bu hesap sistem yöneticisi tarafından askıya alınmıştır.';
    default:
      return err instanceof Error ? err.message : 'Oturum açma işlemi başarısız oldu.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [hasAdminMarker, setHasAdminMarker] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let unsubAdminMarker: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubAdminMarker) {
        unsubAdminMarker();
        unsubAdminMarker = null;
      }

      setUser(firebaseUser);
      setHasAdminMarker(false);
      setAuthError(null);

      if (!firebaseUser) {
        setProfile(null);
        setAuthReady(true);
        return;
      }

      const isBootAdmin = Boolean(
        firebaseUser.emailVerified &&
          firebaseUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
      );

      try {
        const userRef = doc(db, 'users', firebaseUser.uid);
        const snap = await getDoc(userRef);

        if (!snap.exists()) {
          const isExternalEmail = Boolean(
            firebaseUser.email?.toLowerCase().endsWith('@musteri.crossyapi.local'),
          );
          const isGoogleVerified = Boolean(firebaseUser.emailVerified);

          if (!isGoogleVerified || isExternalEmail) {
            setAuthError(
              'Bu kullanıcı için aktif ERP profili bulunamadı. Lütfen yöneticinizle iletişime geçin.',
            );
            setProfile(null);
            setAuthReady(true);
            return;
          }

          const defaultRole = isBootAdmin ? 'admin' : 'personel';
          const displayName = (
            firebaseUser.displayName ||
            firebaseUser.email?.split('@')[0] ||
            'Cross Kullanıcı'
          ).slice(0, 100);
          const username = (
            firebaseUser.email?.split('@')[0] ||
            'personel'
          ).slice(0, 80);

          await setDoc(userRef, {
            uid: firebaseUser.uid,
            username,
            displayName,
            userType: 'internal',
            role: defaultRole,
            jobTitle: isBootAdmin ? 'Sistem Yöneticisi / Fabrika Müdürü' : 'Atölye Personeli',
            department: isBootAdmin ? 'Genel Yönetim' : 'Üretim & Operasyon',
            stationCode: 'all',
            permissions: getDefaultPermissionsForRole(defaultRole),
            active: true,
            workspaceId: WORKSPACE_ID,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          const privateRef = doc(db, 'users', firebaseUser.uid, 'private', 'info');
          await setDoc(privateRef, {
            uid: firebaseUser.uid,
            email: (firebaseUser.email || 'user@crossyapi.com').slice(0, 160),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else if (isBootAdmin) {
          const existingProfile = snap.data() as Partial<UserProfile>;
          const needsBackfill =
            !existingProfile.permissions ||
            !existingProfile.permissions.production ||
            !existingProfile.permissions.stations ||
            existingProfile.role !== 'admin' ||
            existingProfile.active !== true ||
            existingProfile.userType !== 'internal' ||
            !existingProfile.stationCode;
          if (
            needsBackfill &&
            existingProfile.uid &&
            existingProfile.displayName &&
            existingProfile.workspaceId &&
            existingProfile.createdAt
          ) {
            try {
              await updateDoc(userRef, {
                userType: 'internal',
                role: 'admin',
                department: existingProfile.department || 'Genel Yönetim',
                stationCode: existingProfile.stationCode || 'all',
                permissions: getDefaultPermissionsForRole('admin'),
                active: true,
                updatedAt: serverTimestamp(),
              });
            } catch (syncErr) {
              console.warn('Bootstrap admin profile backfill skipped:', syncErr);
            }
          }
        }

        if (isBootAdmin) {
          const adminRef = doc(db, 'admins', firebaseUser.uid);
          try {
            const adminSnap = await getDoc(adminRef);
            if (!adminSnap.exists()) {
              await setDoc(adminRef, {
                uid: firebaseUser.uid,
                grantedBy: firebaseUser.uid,
                createdAt: serverTimestamp(),
              });
            }
          } catch (adminErr) {
            console.warn('Bootstrap admin marker sync skipped:', adminErr);
          }
        }

        unsubAdminMarker = onSnapshot(
          doc(db, 'admins', firebaseUser.uid),
          (adminDoc) => {
            setHasAdminMarker(adminDoc.exists());
          },
          () => {
            setHasAdminMarker(false);
          },
        );

        unsubProfile = onSnapshot(
          userRef,
          (docSnap) => {
            if (docSnap.exists()) {
              setProfile(docSnap.data() as UserProfile);
            }
            setAuthReady(true);
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
          },
        );
      } catch (err) {
        console.error('Profile sync error:', err);
        setAuthError(err instanceof Error ? err.message : 'Profil senkronize edilemedi.');
        setAuthReady(true);
      }
    });

    return () => {
      if (unsubProfile) unsubProfile();
      if (unsubAdminMarker) unsubAdminMarker();
      unsubAuth();
    };
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(mapAuthErrorToTurkish(err));
    }
  };

  const signInWithCredentials = async (
    usernameOrEmail: string,
    password: string,
    portalType: 'internal' | 'external_client',
  ) => {
    setAuthError(null);
    const email = normalizeLoginEmail(usernameOrEmail, portalType);
    if (!email || !password) {
      setAuthError('Lütfen kullanıcı adı ve şifrenizi girin.');
      return;
    }
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      setAuthError(mapAuthErrorToTurkish(err));
    }
  };

  const signOut = async () => {
    await firebaseSignOut(auth);
  };

  const isExternalClient = Boolean(
    profile?.userType === 'external_client' ||
      user?.email?.toLowerCase().endsWith('@musteri.crossyapi.local'),
  );

  const isDeactivated = profile?.active === false;

  const isBootstrappedAdmin = Boolean(
    user?.emailVerified &&
      user?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
  );

  const isAdmin = Boolean(
    !isExternalClient && !isDeactivated && (hasAdminMarker || isBootstrappedAdmin),
  );

  const effectivePermissions = useMemo<ModulePermissions>(() => {
    if (profile?.permissions) {
      return profile.permissions;
    }
    return getDefaultPermissionsForRole(profile?.role || 'personel');
  }, [profile]);

  const clientPermissions = useMemo<ClientPermissions>(() => {
    if (profile?.clientPermissions) {
      return { ...DEFAULT_CLIENT_PERMISSIONS, ...profile.clientPermissions };
    }
    return DEFAULT_CLIENT_PERMISSIONS;
  }, [profile]);

  const getModuleAccess = useCallback(
    (mod: NavTab): AccessLevel => {
      if (isDeactivated || isExternalClient) return 'none';
      if (isAdmin) return 'edit';
      if (mod === 'shipping') {
        const prodLevel = effectivePermissions.production ?? 'none';
        const stLevel = effectivePermissions.stations ?? 'none';
        const canOperateShipping =
          prodLevel === 'edit' ||
          (stLevel === 'edit' &&
            (!profile?.stationCode ||
              profile.stationCode === 'all' ||
              profile.stationCode === 'sevkiyat'));
        if (canOperateShipping) return 'edit';
        if (prodLevel !== 'none' || stLevel !== 'none') {
          return 'view';
        }
        return 'none';
      }
      return effectivePermissions[mod] ?? 'none';
    },
    [effectivePermissions, isAdmin, isDeactivated, isExternalClient, profile?.stationCode],
  );

  const canView = useCallback(
    (mod: NavTab): boolean => {
      const level = getModuleAccess(mod);
      return level === 'view' || level === 'edit';
    },
    [getModuleAccess],
  );

  const canEdit = useCallback(
    (mod: NavTab): boolean => {
      return getModuleAccess(mod) === 'edit';
    },
    [getModuleAccess],
  );

  const isHrOrFinance = Boolean(
    !isExternalClient &&
      !isDeactivated &&
      (isAdmin ||
        profile?.role === 'ik' ||
        profile?.role === 'muhasebe' ||
        effectivePermissions.finance === 'edit' ||
        effectivePermissions.hr === 'edit'),
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        authError,
        isAdmin,
        isHrOrFinance,
        isExternalClient,
        isDeactivated,
        effectivePermissions,
        clientPermissions,
        getModuleAccess,
        canView,
        canEdit,
        signInWithGoogle,
        signInWithCredentials,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
