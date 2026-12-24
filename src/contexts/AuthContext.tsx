import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
} from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { auth, db, googleProvider, BOOTSTRAP_TEACHER_EMAIL } from '../firebase';
import {
  registerAuthTokenProvider,
  registerAuthReadyWaiter,
  registerAuthInvalidatedHandler,
} from '../utils/authToken';

const SHARED_COMPUTER_PREF_KEY = 'tin_hoc_shared_computer';

function loadInitialRememberMe(): boolean {
  try {
    // Only stores a non-sensitive UI preference flag (never tokens or passwords).
    // Default is TRUE ("Ghi nhớ đăng nhập" using Firebase browserLocalPersistence).
    return localStorage.getItem(SHARED_COMPUTER_PREF_KEY) !== 'true';
  } catch {
    return true;
  }
}

function saveRememberMePref(remember: boolean) {
  try {
    if (remember) {
      localStorage.removeItem(SHARED_COMPUTER_PREF_KEY);
    } else {
      localStorage.setItem(SHARED_COMPUTER_PREF_KEY, 'true');
    }
  } catch {
    // ignore storage quota errors
  }
}

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  isAuthorizedTeacher: boolean;
  authError: string | null;
  rememberMe: boolean;
  setRememberMe: (remember: boolean) => void;
  clearAuthError: () => void;
  signInWithGoogle: (rememberOverride?: boolean) => Promise<boolean>;
  signOutTeacher: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [isAuthorizedTeacher, setIsAuthorizedTeacher] = useState<boolean>(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [rememberMe, setRememberMeState] = useState<boolean>(loadInitialRememberMe);
  const isInvalidatingRef = useRef(false);

  const setRememberMe = useCallback((remember: boolean) => {
    setRememberMeState(remember);
    saveRememberMePref(remember);
  }, []);

  const checkTeacherAuthorization = useCallback(async (firebaseUser: User | null): Promise<boolean> => {
    if (!firebaseUser) return false;
    const email = (firebaseUser.email || '').trim().toLowerCase();
    if (firebaseUser.emailVerified && email === BOOTSTRAP_TEACHER_EMAIL.toLowerCase()) {
      return true;
    }
    if (!firebaseUser.emailVerified) return false;
    try {
      const adminSnap = await getDocFromServer(doc(db, 'admins', firebaseUser.uid));
      return adminSnap.exists();
    } catch {
      return false;
    }
  }, []);

  // Wait for Firebase Auth to restore any existing persisted session before deciding UI or calling APIs
  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      if (!active) return;
      setUser(currentUser);
      if (currentUser) {
        const authorized = await checkTeacherAuthorization(currentUser);
        if (!active) return;
        setIsAuthorizedTeacher(authorized);
        if (!authorized) {
          setAuthError(
            `Tài khoản ${currentUser.email || 'hiện tại'} chưa được cấp quyền Giáo viên quản trị (${BOOTSTRAP_TEACHER_EMAIL}).`
          );
        } else {
          setAuthError(null);
        }
      } else {
        setIsAuthorizedTeacher(false);
      }
      setLoading(false);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [checkTeacherAuthorization]);

  const getIdToken = useCallback(async (forceRefresh = false): Promise<string | null> => {
    try {
      await auth.authStateReady();
    } catch {
      // ignore
    }
    const current = auth.currentUser;
    if (!current) return null;
    try {
      return await current.getIdToken(forceRefresh);
    } catch (err: any) {
      const code = err?.code || '';
      if (
        code === 'auth/user-token-expired' ||
        code === 'auth/user-disabled' ||
        code === 'auth/invalid-user-token'
      ) {
        console.warn('[Auth] Firebase session expired/revoked:', code);
      }
      return null;
    }
  }, []);

  const handleAuthInvalidated = useCallback(async (message: string) => {
    if (isInvalidatingRef.current) return;
    isInvalidatingRef.current = true;
    try {
      setAuthError(
        message ||
          'Phiên đăng nhập Giáo viên đã hết hạn hoặc bị thu hồi. Vui lòng đăng nhập lại bằng Google.'
      );
      if (auth.currentUser) {
        await signOut(auth).catch(() => {});
      }
      setIsAuthorizedTeacher(false);
    } finally {
      setTimeout(() => {
        isInvalidatingRef.current = false;
      }, 1500);
    }
  }, []);

  // Register official Firebase Auth helpers for all internal API calls
  useEffect(() => {
    registerAuthReadyWaiter(() => auth.authStateReady());
    registerAuthTokenProvider((forceRefresh = false) => getIdToken(forceRefresh));
    registerAuthInvalidatedHandler(handleAuthInvalidated);
    return () => {
      registerAuthReadyWaiter(null);
      registerAuthTokenProvider(null);
      registerAuthInvalidatedHandler(null);
    };
  }, [getIdToken, handleAuthInvalidated]);

  const signInWithGoogle = useCallback(
    async (rememberOverride?: boolean): Promise<boolean> => {
      const useLocal = typeof rememberOverride === 'boolean' ? rememberOverride : rememberMe;
      setAuthError(null);
      setRememberMe(useLocal);

      try {
        // Apply official Firebase persistence BEFORE signing in:
        // - Remember me (personal device): browserLocalPersistence (persists across reloads & browser restarts)
        // - Shared computer: browserSessionPersistence (cleared when browser/tab closes)
        await setPersistence(
          auth,
          useLocal ? browserLocalPersistence : browserSessionPersistence
        );

        const result = await signInWithPopup(auth, googleProvider);
        const authorized = await checkTeacherAuthorization(result.user);
        setIsAuthorizedTeacher(authorized);
        if (!authorized) {
          setAuthError(
            `Tài khoản ${result.user.email || ''} không có quyền Giáo viên (${BOOTSTRAP_TEACHER_EMAIL}). Vui lòng chọn đúng tài khoản Google của giáo viên.`
          );
          await signOut(auth);
          return false;
        }
        return true;
      } catch (err: any) {
        const code = err?.code || '';
        if (code === 'auth/popup-blocked') {
          setAuthError(
            'Trình duyệt đang chặn cửa sổ bật lên (popup). Vui lòng cho phép popup cho trang web này rồi bấm Đăng nhập lại.'
          );
        } else if (code === 'auth/popup-closed-by-user') {
          setAuthError('Thầy/Cô đã đóng cửa sổ đăng nhập Google trước khi hoàn tất.');
        } else if (code === 'auth/unauthorized-domain') {
          setAuthError(
            `Tên miền hiện tại (${window.location.hostname}) chưa được thêm vào Authorized Domains trong Firebase Authentication.`
          );
        } else {
          setAuthError(err?.message || 'Không thể đăng nhập Google. Vui lòng thử lại.');
        }
        return false;
      }
    },
    [checkTeacherAuthorization, rememberMe, setRememberMe]
  );

  const signOutTeacher = useCallback(async () => {
    setAuthError(null);
    await signOut(auth);
    setIsAuthorizedTeacher(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        isAuthorizedTeacher,
        authError,
        rememberMe,
        setRememberMe,
        clearAuthError: () => setAuthError(null),
        signInWithGoogle,
        signOutTeacher,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth phải được sử dụng bên trong AuthProvider');
  }
  return ctx;
}
