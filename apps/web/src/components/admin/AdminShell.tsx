'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertTriangle,
  BarChart3,
  Bot,
  ChevronDown,
  Cpu,
  KeyRound,
  LayoutDashboard,
  Layers,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  MessageSquare,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  Users
} from 'lucide-react';
import { ApiError } from '../../lib/api';
import {
  checkAdminAuth,
  clearStoredAdminKey,
  setStoredAdminKey
} from '../../lib/admin-auth';
import { useAuth } from '../auth/AuthProvider';
import {
  StudioSidebarShell,
  type StudioNavGroup
} from '../layout/StudioSidebarShell';
import { PageEntrance, SPRING_GENTLE } from '../ui/MotionPrimitives';

type AuthState =
  | { status: 'loading' }
  | { status: 'authenticated'; mode: string }
  | { status: 'unauthorized'; errorMessage?: string }
  | { status: 'unconfigured'; errorMessage: string }
  | { status: 'error'; errorMessage: string };

const ADMIN_NAV_GROUPS: readonly StudioNavGroup[] = [
  {
    id: 'core',
    label: 'Core',
    items: [
      { href: '/admin', label: 'Overview', icon: LayoutDashboard, exact: true },
      { href: '/admin/users', label: 'Users & Approvals', icon: Users }
    ]
  },
  {
    id: 'content-ai',
    label: 'Content & AI',
    items: [
      { href: '/admin/exercises', label: 'Exercises & Builder', icon: Layers },
      { href: '/admin/universal-prompts', label: 'Universal Prompts', icon: ScrollText },
      { href: '/admin/assistant', label: 'Ask EdumenAI', icon: MessageSquare }
    ]
  },
  {
    id: 'platform',
    label: 'Platform',
    items: [
      { href: '/admin/finance', label: 'Finance & Metrics', icon: BarChart3 },
      { href: '/admin/settings/ai', label: 'AI Providers', icon: Cpu },
      { href: '/admin/api-keys', label: 'API Keys', icon: KeyRound },
      { href: '/admin/integrations/telegram', label: 'Telegram', icon: Bot }
    ]
  }
] as const;

export function AdminShell({ children }: { children: React.ReactNode }): React.ReactElement {
  const { user, isLoading: isAuthLoading, logout } = useAuth();
  const isSessionAdmin = user?.role === 'ADMIN' && user.accountStatus === 'ACTIVE';

  const [authState, setAuthState] = useState<AuthState>({ status: 'loading' });
  const [keyInput, setKeyInput] = useState<string>('');
  const [isUnlocking, setIsUnlocking] = useState<boolean>(false);
  const [showKeyForm, setShowKeyForm] = useState<boolean>(false);
  const [isSigningOut, setIsSigningOut] = useState<boolean>(false);

  const verifyAuth = useCallback(async (overrideKey?: string) => {
    try {
      const result = await checkAdminAuth(overrideKey);
      if (result.authenticated) {
        setAuthState({ status: 'authenticated', mode: result.mode });
      } else {
        setAuthState({ status: 'unauthorized', errorMessage: 'Admin authentication failed.' });
      }
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          if (overrideKey !== undefined) {
            clearStoredAdminKey();
          }
          setAuthState({
            status: 'unauthorized',
            errorMessage: overrideKey !== undefined ? 'Invalid admin access key.' : undefined
          });
          return;
        }
        if (err.status === 503 || err.code === 'ADMIN_AUTH_UNCONFIGURED') {
          setAuthState({
            status: 'unconfigured',
            errorMessage:
              err.message ||
              'ADMIN_ACCESS_KEY must be configured in production before accessing Admin Studio.'
          });
          return;
        }
        setAuthState({ status: 'error', errorMessage: err.message });
        return;
      }
      setAuthState({
        status: 'error',
        errorMessage: err instanceof Error ? err.message : 'Failed to connect to Admin API.'
      });
    }
  }, []);

  useEffect(() => {
    if (isAuthLoading) {
      setAuthState({ status: 'loading' });
      return;
    }
    if (isSessionAdmin) {
      setAuthState({ status: 'authenticated', mode: 'session' });
      return;
    }
    setAuthState({ status: 'loading' });
    void verifyAuth();
  }, [verifyAuth, isAuthLoading, isSessionAdmin, user?.id]);

  const handleUnlock = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    const trimmed = keyInput.trim();
    if (!trimmed) return;

    setIsUnlocking(true);
    setStoredAdminKey(trimmed);
    await verifyAuth(trimmed);
    setIsUnlocking(false);
    setKeyInput('');
  };

  const handleLock = (): void => {
    clearStoredAdminKey();
    setAuthState({ status: 'loading' });
    void verifyAuth('');
  };

  const handleSignOut = async (): Promise<void> => {
    setIsSigningOut(true);
    try {
      await logout();
    } catch {
      // Provider clears the session state regardless; the auth effect re-evaluates access.
    } finally {
      setIsSigningOut(false);
    }
  };

  if (authState.status === 'loading') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="glass-panel flex items-center justify-center gap-3 p-10">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">
            Verifying Admin Studio session...
          </span>
        </div>
      </div>
    );
  }

  if (authState.status === 'unconfigured') {
    return (
      <PageEntrance className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <div className="glass-panel-strong border-amber-300/80 bg-amber-50/75 p-8">
          <div className="flex items-center gap-3 text-amber-900">
            <ShieldAlert className="h-7 w-7 shrink-0 text-amber-700" />
            <div>
              <h1 className="text-lg font-bold">Admin Authentication Unconfigured</h1>
              <p className="text-xs font-medium text-amber-800">HTTP 503 · Production Fail-Closed</p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-relaxed text-amber-900">
            {authState.errorMessage}
          </p>
          <p className="mt-3 rounded-xl border border-amber-200/80 bg-white/75 px-3.5 py-2.5 font-mono text-xs text-amber-950">
            Set ADMIN_ACCESS_KEY in your API environment and restart the API service.
          </p>
        </div>
      </PageEntrance>
    );
  }

  if (authState.status === 'error') {
    return (
      <PageEntrance className="mx-auto max-w-xl px-4 py-16 sm:px-6">
        <div className="glass-panel-strong border-rose-200/80 bg-rose-50/75 p-8">
          <div className="flex items-center gap-3 text-rose-900">
            <AlertTriangle className="h-6 w-6 shrink-0 text-rose-600" />
            <h1 className="text-lg font-bold">Admin Studio Connection Error</h1>
          </div>
          <p className="mt-3 text-sm text-rose-800">{authState.errorMessage}</p>
          <button
            type="button"
            onClick={() => {
              setAuthState({ status: 'loading' });
              void verifyAuth();
            }}
            className="glass-btn-primary mt-5"
          >
            Retry Connection
          </button>
        </div>
      </PageEntrance>
    );
  }

  if (authState.status === 'unauthorized') {
    return (
      <PageEntrance className="mx-auto max-w-md px-4 py-16 sm:px-6">
        <div className="glass-panel-strong overflow-hidden">
          <div className="border-b border-zinc-200/70 bg-white/60 px-6 py-6">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-zinc-900 text-white shadow-sm">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <h1 className="text-lg font-bold text-zinc-900">Admin Studio Access</h1>
                <p className="text-xs text-zinc-500">
                  Sign in with an administrator account to continue
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-4 p-6">
            {authState.errorMessage && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200/80 bg-rose-50/80 px-3.5 py-2.5 text-xs font-medium text-rose-700"
              >
                {authState.errorMessage}
              </div>
            )}

            <Link href="/login?next=/admin" className="glass-btn-primary w-full">
              <LogIn className="h-4 w-4" />
              <span>Sign In as Admin</span>
            </Link>

            <div className="border-t border-zinc-200/70 pt-3">
              <button
                type="button"
                onClick={() => setShowKeyForm((v) => !v)}
                aria-expanded={showKeyForm}
                aria-controls="admin-break-glass-panel"
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-2 text-left text-sm font-semibold text-zinc-700 transition-colors hover:text-zinc-900 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15"
              >
                <span className="inline-flex items-center gap-2">
                  <KeyRound className="h-4 w-4 shrink-0" />
                  Unlock with Break-Glass Access Key
                </span>
                <motion.span
                  animate={{ rotate: showKeyForm ? 180 : 0 }}
                  transition={SPRING_GENTLE}
                  className="inline-flex shrink-0"
                >
                  <ChevronDown className="h-4 w-4" />
                </motion.span>
              </button>

              <AnimatePresence initial={false}>
                {showKeyForm && (
                  <motion.div
                    id="admin-break-glass-panel"
                    key="break-glass-form"
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={SPRING_GENTLE}
                    className="overflow-hidden"
                  >
                    <form onSubmit={(e) => void handleUnlock(e)} className="space-y-4 px-2 pb-1 pt-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="admin-access-key"
                          className="block text-sm font-semibold text-zinc-800"
                        >
                          Admin Access Key
                        </label>
                        <input
                          id="admin-access-key"
                          type="password"
                          value={keyInput}
                          onChange={(e) => setKeyInput(e.target.value)}
                          placeholder="Enter ADMIN_ACCESS_KEY..."
                          autoComplete="current-password"
                          required
                          className="glass-input"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={isUnlocking || !keyInput.trim()}
                        className="glass-btn-secondary w-full"
                      >
                        {isUnlocking ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            <span>Verifying...</span>
                          </>
                        ) : (
                          <>
                            <Unlock className="h-4 w-4" />
                            <span>Unlock Admin Studio</span>
                          </>
                        )}
                      </button>
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </PageEntrance>
    );
  }

  const isOpenDev = authState.mode === 'open_dev';
  const isSession = authState.mode === 'session';
  const badgeLabel = isSession ? 'Admin Session' : isOpenDev ? 'Dev Open Mode' : 'Key Active';

  return (
    <StudioSidebarShell
      storageKey="edumenai_admin_sidebar_collapsed"
      brandTitle="Admin Studio"
      brandSubtitle={user?.name || 'Platform Control'}
      brandIcon={ShieldCheck}
      groups={ADMIN_NAV_GROUPS}
      navAriaLabel="Admin studio navigation"
      footer={(collapsed) => (
        <div className={collapsed ? 'flex flex-col items-center gap-2' : 'space-y-2.5'}>
          {collapsed ? (
            <span
              title={badgeLabel}
              aria-label={badgeLabel}
              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border ${
                isOpenDev
                  ? 'border-amber-200/90 bg-amber-50/90 text-amber-800'
                  : 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
            </span>
          ) : (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                isOpenDev
                  ? 'border-amber-200/90 bg-amber-50/85 text-amber-800'
                  : 'border-emerald-200/90 bg-emerald-50/85 text-emerald-800'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{badgeLabel}</span>
            </div>
          )}

          {isSession ? (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              disabled={isSigningOut}
              title={collapsed ? 'Sign Out' : undefined}
              aria-label={collapsed ? 'Sign Out' : undefined}
              className={
                collapsed
                  ? 'glass-btn-secondary !inline-flex !h-9 !w-9 !items-center !justify-center !rounded-xl !p-0'
                  : 'glass-btn-secondary w-full !rounded-xl !px-3 !py-2 !text-xs'
              }
            >
              {isSigningOut ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <LogOut className="h-3.5 w-3.5" />
              )}
              {!collapsed && <span>Sign Out</span>}
            </button>
          ) : (
            !isOpenDev && (
              <button
                type="button"
                onClick={handleLock}
                title={collapsed ? 'Lock Admin Studio' : undefined}
                aria-label={collapsed ? 'Lock Admin Studio' : undefined}
                className={
                  collapsed
                    ? 'glass-btn-secondary !inline-flex !h-9 !w-9 !items-center !justify-center !rounded-xl !p-0'
                    : 'glass-btn-secondary w-full !rounded-xl !px-3 !py-2 !text-xs'
                }
              >
                <Lock className="h-3.5 w-3.5" />
                {!collapsed && <span>Lock</span>}
              </button>
            )
          )}
        </div>
      )}
    >
      {children}
    </StudioSidebarShell>
  );
}
