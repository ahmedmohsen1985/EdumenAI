'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import type { AuthUserView, PublicInstructorView, RegisterRequest } from '@edumenai/shared';
import {
  CREDITS_UPDATED_EVENT,
  SESSION_EXPIRED_EVENT,
  fetchAuthSession,
  loginAccount,
  logoutAccount,
  registerAccount,
  type AuthSessionPayload,
  type LoginAccountResult,
  type RegisterAccountResult
} from '../../lib/api';
import { clearStoredAdminKey } from '../../lib/admin-auth';
import { clearAllClientCache } from '../../lib/client-cache';

export interface AuthContextValue {
  user: AuthUserView | null;
  approvedInstructors: PublicInstructorView[];
  pendingInstructorCount: number;
  unreadNotificationCount: number;
  lowCreditThreshold: number;
  enforceCredits: boolean;
  isLowCredit: boolean;
  isLoading: boolean;
  /** Re-fetch `/api/auth/me`. Resolves with the fresh user (or null). */
  refreshAuth: () => Promise<AuthUserView | null>;
  login: (email: string, password: string) => Promise<LoginAccountResult>;
  register: (payload: RegisterRequest) => Promise<RegisterAccountResult>;
  /** Hydrate state immediately after 2FA/OTP verification completes and refresh session metadata. */
  completeAuthSession: (user: AuthUserView) => void;
  logout: () => Promise<void>;
  /** Locally override the unread badge (e.g. after marking notifications read). */
  setUnreadNotificationCount: (count: number) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const EMPTY_SESSION: AuthSessionPayload = {
  user: null,
  approvedInstructors: [],
  pendingInstructorCount: 0,
  unreadNotificationCount: 0,
  lowCreditThreshold: 10,
  enforceCredits: false,
  isLowCredit: false
};

export function AuthProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [session, setSession] = useState<AuthSessionPayload>(EMPTY_SESSION);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const mountedRef = useRef<boolean>(true);
  const hasUserRef = useRef<boolean>(false);
  const prevIdentityRef = useRef<string | null | undefined>(undefined);
  const refreshInFlightRef = useRef<Promise<AuthUserView | null> | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const syncQueuedRef = useRef<boolean>(false);
  const lastFocusSyncRef = useRef<number>(0);

  hasUserRef.current = Boolean(session.user);

  const applySession = useCallback((next: AuthSessionPayload): void => {
    const nextIdentity = next.user ? `${next.user.id}:${next.user.role}` : null;
    if (prevIdentityRef.current !== undefined && prevIdentityRef.current !== nextIdentity) {
      clearAllClientCache();
      if (prevIdentityRef.current !== null) {
        clearStoredAdminKey();
      }
    }
    prevIdentityRef.current = nextIdentity;
    setSession(next);
  }, []);

  const refreshAuth = useCallback(async (): Promise<AuthUserView | null> => {
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }
    const task = (async (): Promise<AuthUserView | null> => {
      try {
        const next = await fetchAuthSession();
        if (mountedRef.current) applySession(next);
        return next.user;
      } catch {
        if (mountedRef.current) applySession(EMPTY_SESSION);
        return null;
      } finally {
        refreshInFlightRef.current = null;
        if (mountedRef.current) setIsLoading(false);
      }
    })();
    refreshInFlightRef.current = task;
    return task;
  }, [applySession]);

  const syncAuthSession = useCallback(async (): Promise<void> => {
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
      return;
    }
    syncInFlightRef.current = true;
    try {
      const next = await fetchAuthSession();
      if (mountedRef.current) {
        applySession(next);
      }
    } catch {
      // Preserve current session state on transient sync errors
    } finally {
      syncInFlightRef.current = false;
      if (syncQueuedRef.current && mountedRef.current) {
        syncQueuedRef.current = false;
        void syncAuthSession();
      }
    }
  }, [applySession]);

  useEffect(() => {
    mountedRef.current = true;
    void refreshAuth();
    return () => {
      mountedRef.current = false;
    };
  }, [refreshAuth]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const handleCreditsUpdated = (): void => {
      if (!hasUserRef.current) return;
      void syncAuthSession();
    };

    const handleVisibilityOrFocus = (): void => {
      if (!hasUserRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      const now = Date.now();
      if (now - lastFocusSyncRef.current < 10_000) return;
      lastFocusSyncRef.current = now;
      void syncAuthSession();
    };

    const handleSessionExpired = (): void => {
      void refreshAuth();
    };

    window.addEventListener(CREDITS_UPDATED_EVENT, handleCreditsUpdated);
    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    return () => {
      window.removeEventListener(CREDITS_UPDATED_EVENT, handleCreditsUpdated);
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [refreshAuth, syncAuthSession]);

  const completeAuthSession = useCallback(
    (user: AuthUserView): void => {
      const nextIdentity = `${user.id}:${user.role}`;
      if (prevIdentityRef.current !== nextIdentity) {
        clearAllClientCache();
        prevIdentityRef.current = nextIdentity;
      }
      setSession((prev) => ({ ...prev, user }));
      void refreshAuth();
    },
    [refreshAuth]
  );

  const login = useCallback(
    async (email: string, password: string): Promise<LoginAccountResult> => {
      const result = await loginAccount({ email, password });
      if (!result.requiresTwoFactor) {
        completeAuthSession(result.user);
      }
      return result;
    },
    [completeAuthSession]
  );

  const register = useCallback(
    async (payload: RegisterRequest): Promise<RegisterAccountResult> => {
      const result = await registerAccount(payload);
      if (!result.requiresVerification) {
        completeAuthSession(result.user);
      }
      return result;
    },
    [completeAuthSession]
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await logoutAccount();
    } finally {
      clearStoredAdminKey();
      clearAllClientCache();
      applySession(EMPTY_SESSION);
    }
  }, [applySession]);

  const setUnreadNotificationCount = useCallback((count: number): void => {
    setSession((prev) => ({ ...prev, unreadNotificationCount: Math.max(0, count) }));
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session.user,
      approvedInstructors: session.approvedInstructors,
      pendingInstructorCount: session.pendingInstructorCount,
      unreadNotificationCount: session.unreadNotificationCount,
      lowCreditThreshold: session.lowCreditThreshold,
      enforceCredits: session.enforceCredits,
      isLowCredit: session.isLowCredit,
      isLoading,
      refreshAuth,
      login,
      register,
      completeAuthSession,
      logout,
      setUnreadNotificationCount
    }),
    [
      session,
      isLoading,
      refreshAuth,
      login,
      register,
      completeAuthSession,
      logout,
      setUnreadNotificationCount
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an <AuthProvider>.');
  }
  return ctx;
}
