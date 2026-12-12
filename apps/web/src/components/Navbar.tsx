'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import type { NotificationView, UserRole } from '@edumenai/shared';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bell,
  BookOpen,
  CheckCheck,
  ChevronDown,
  Coins,
  FileText,
  GraduationCap,
  Loader2,
  LogOut,
  Menu,
  Settings,
  Sparkles,
  User,
  X
} from 'lucide-react';
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead
} from '../lib/api';
import { getSiteContainerMaxWidth } from '../lib/layout-width';
import { useAuth } from './auth/AuthProvider';
import { getFirstName, getInitials, sanitizeNextPath } from './auth/auth-utils';
import { BrandLogo } from './BrandLogo';
import { SPRING_SNAPPY, SlidingTabButton } from './ui/MotionPrimitives';

interface NavLinkItem {
  href: string;
  label: string;
  matchPrefix: string;
  icon: React.ComponentType<{ className?: string }>;
  adminOnly?: boolean;
  instructorOnly?: boolean;
}

const NAV_LINKS: NavLinkItem[] = [
  {
    href: '/exercises',
    label: 'Exercises',
    matchPrefix: '/exercises',
    icon: BookOpen
  },
  {
    href: '/co-teacher',
    label: 'Co-Teacher',
    matchPrefix: '/co-teacher',
    icon: Sparkles
  },
  {
    href: '/reports',
    label: 'Reports',
    matchPrefix: '/reports',
    icon: FileText
  },
  {
    href: '/instructor',
    label: 'Instructor Studio',
    matchPrefix: '/instructor',
    icon: GraduationCap,
    instructorOnly: true
  },
  {
    href: '/admin',
    label: 'Admin Studio',
    matchPrefix: '/admin',
    icon: Settings,
    adminOnly: true
  }
];

function formatRoleLabel(role: UserRole): string {
  switch (role) {
    case 'ADMIN':
      return 'Admin';
    case 'INSTRUCTOR':
      return 'Instructor';
    default:
      return 'Student';
  }
}

function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return 'Just now';
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function Navbar(): React.ReactElement {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const {
    user,
    isLoading: authLoading,
    isLowCredit,
    unreadNotificationCount,
    setUnreadNotificationCount,
    logout
  } = useAuth();

  const [notifOpen, setNotifOpen] = useState<boolean>(false);
  const [accountOpen, setAccountOpen] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [notifications, setNotifications] = useState<NotificationView[]>([]);
  const [notifLoading, setNotifLoading] = useState<boolean>(false);
  const [notifError, setNotifError] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState<boolean>(false);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const [creditDelta, setCreditDelta] = useState<{ amount: number; key: number } | null>(null);

  const notifRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLElement | null>(null);
  const mobileMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevBalanceRef = useRef<{ userId: string; balance: number } | null>(null);

  useEffect(() => {
    if (!user) {
      prevBalanceRef.current = null;
      setCreditDelta(null);
      return;
    }

    const prev = prevBalanceRef.current;
    prevBalanceRef.current = { userId: user.id, balance: user.creditBalance };

    if (prev && prev.userId === user.id && prev.balance !== user.creditBalance) {
      const delta = user.creditBalance - prev.balance;
      setCreditDelta({ amount: delta, key: Date.now() });
      const timer = setTimeout(() => {
        setCreditDelta(null);
      }, 2600);
      return () => {
        clearTimeout(timer);
      };
    }
    return undefined;
  }, [user]);

  const isActiveInstructor =
    user?.role === 'INSTRUCTOR' && user.accountStatus === 'ACTIVE';

  const visibleLinks = useMemo(
    () =>
      NAV_LINKS.filter((item) => {
        if (item.adminOnly) return user?.role === 'ADMIN';
        if (item.instructorOnly) return isActiveInstructor;
        return true;
      }),
    [isActiveInstructor, user?.role]
  );

  // Close popovers and mobile menu on navigation
  useEffect(() => {
    setNotifOpen(false);
    setAccountOpen(false);
    setMobileMenuOpen(false);
  }, [pathname]);

  // Close popovers and mobile menu on outside click or Escape
  useEffect(() => {
    if (!notifOpen && !accountOpen && !mobileMenuOpen) return undefined;

    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null;
      if (notifOpen && notifRef.current && target && !notifRef.current.contains(target)) {
        setNotifOpen(false);
      }
      if (accountOpen && accountRef.current && target && !accountRef.current.contains(target)) {
        setAccountOpen(false);
      }
      if (
        mobileMenuOpen &&
        target &&
        (!mobileMenuRef.current || !mobileMenuRef.current.contains(target)) &&
        (!mobileMenuButtonRef.current || !mobileMenuButtonRef.current.contains(target))
      ) {
        setMobileMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setNotifOpen(false);
        setAccountOpen(false);
        setMobileMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [accountOpen, mobileMenuOpen, notifOpen]);

  const loadNotifications = useCallback(async () => {
    setNotifLoading(true);
    setNotifError(null);
    try {
      const res = await fetchNotifications();
      setNotifications(res.items);
      setUnreadNotificationCount(res.unreadCount);
    } catch (err: unknown) {
      setNotifError(err instanceof Error ? err.message : 'Unable to load notifications.');
    } finally {
      setNotifLoading(false);
    }
  }, [setUnreadNotificationCount]);

  const handleToggleNotifications = (): void => {
    const nextOpen = !notifOpen;
    setAccountOpen(false);
    setMobileMenuOpen(false);
    setNotifOpen(nextOpen);
    if (nextOpen) {
      void loadNotifications();
    }
  };

  const handleNotificationClick = async (item: NotificationView): Promise<void> => {
    if (!item.isRead) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
      );
      setUnreadNotificationCount(Math.max(0, unreadNotificationCount - 1));
      try {
        await markNotificationRead(item.id);
      } catch {
        // Keep optimistic UX non-blocking
      }
    }
    setNotifOpen(false);
    const safeLink = sanitizeNextPath(item.link);
    if (safeLink) {
      router.push(safeLink);
    }
  };

  const handleMarkAllRead = async (): Promise<void> => {
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadNotificationCount(0);
    } catch (err: unknown) {
      setNotifError(err instanceof Error ? err.message : 'Failed to mark notifications read.');
    } finally {
      setMarkingAll(false);
    }
  };

  const handleSignOut = async (): Promise<void> => {
    setSigningOut(true);
    try {
      await logout();
      setAccountOpen(false);
      router.push('/login');
    } finally {
      setSigningOut(false);
    }
  };

  const unreadBadgeText = unreadNotificationCount > 99 ? '99+' : String(unreadNotificationCount);

  const containerMaxWidth = getSiteContainerMaxWidth(pathname);

  return (
    <header className="sticky top-0 z-40 px-3 pt-2.5 sm:px-6 sm:pt-3 print:hidden">
      <div
        className={`relative z-0 mx-auto flex ${containerMaxWidth} items-center justify-between gap-2 px-2.5 py-2 transition-[max-width] duration-200 sm:px-4`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 rounded-2xl border border-brand-gold/20 bg-white/75 shadow-glass ring-1 ring-brand-navy/[0.05] backdrop-blur-2xl"
        />
        {/* Brand */}
        <Link
          href="/"
          aria-label="EdumenAI Home"
          className="group flex shrink-0 items-center rounded-xl py-0.5 transition-opacity duration-200 hover:opacity-90 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-gold/30"
        >
          <BrandLogo size="md" />
        </Link>

        {/* Center Navigation (Desktop lg+) */}
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main navigation">
          {visibleLinks.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href ||
              pathname.startsWith(`${item.matchPrefix}/`) ||
              (item.href === '/exercises' && pathname === '/');

            return (
              <SlidingTabButton
                key={item.href}
                href={item.href}
                layoutId="navbar-active-pill"
                isActive={isActive}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </SlidingTabButton>
            );
          })}
        </nav>

        {/* Right Controls: Auth / Notifications / Account / Mobile Menu */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {authLoading ? (
            <div
              aria-hidden="true"
              className="h-8 w-20 animate-pulse rounded-xl bg-zinc-900/[0.06] sm:h-9 sm:w-24"
            />
          ) : !user ? (
            <>
              <Link
                href="/login"
                className="glass-btn-secondary !px-2.5 !py-1.5 !text-xs sm:!px-3.5 sm:!py-2 sm:!text-sm"
              >
                Sign In
              </Link>
              <Link
                href="/register"
                className="glass-btn-primary !px-2.5 !py-1.5 !text-xs sm:!px-3.5 sm:!py-2 sm:!text-sm"
              >
                Get Started
              </Link>
            </>
          ) : (
            <>
              {/* Live Credit Balance Pill */}
              <Link
                href="/profile"
                title={`Credit balance: ${user.creditBalance.toLocaleString()} credits`}
                aria-label={`Credit balance: ${user.creditBalance.toLocaleString()} credits`}
                className={`relative flex h-8 items-center gap-1 rounded-xl border px-2 text-xs backdrop-blur-md transition-all duration-200 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15 sm:h-9 sm:gap-1.5 sm:px-2.5 ${
                  creditDelta && creditDelta.amount > 0
                    ? 'border-emerald-200 bg-emerald-50/95 text-emerald-900 ring-2 ring-emerald-500/20'
                    : creditDelta && creditDelta.amount < 0
                      ? 'border-zinc-300 bg-zinc-100/95 text-zinc-950 ring-2 ring-zinc-900/20'
                      : isLowCredit && user.role !== 'ADMIN'
                        ? user.creditBalance === 0
                          ? 'border-rose-200 bg-rose-50/90 text-rose-900 ring-1 ring-rose-500/20 hover:bg-rose-50'
                          : 'border-amber-200 bg-amber-50/90 text-amber-900 ring-1 ring-amber-500/20 hover:bg-amber-50'
                        : 'border-white/90 bg-white/75 text-brand-navy ring-1 ring-brand-navy/[0.08] hover:border-brand-gold/40 hover:bg-white/95'
                }`}
              >
                <Coins
                  className={`h-3.5 w-3.5 shrink-0 ${
                    creditDelta && creditDelta.amount > 0
                      ? 'text-emerald-600'
                      : isLowCredit && user.role !== 'ADMIN'
                        ? user.creditBalance === 0
                          ? 'text-rose-600'
                          : 'text-amber-600'
                        : 'text-brand-gold'
                  }`}
                />
                <span className="font-bold tabular-nums">
                  {user.creditBalance.toLocaleString()}
                </span>
                <span className="hidden text-[11px] font-medium text-zinc-500 md:inline">
                  credits
                </span>
                <AnimatePresence>
                  {creditDelta && (
                    <motion.span
                      key={creditDelta.key}
                      initial={{ opacity: 0, y: -4, scale: 0.9 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.9 }}
                      transition={SPRING_SNAPPY}
                      className={`ml-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none ${
                        creditDelta.amount > 0
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                      }`}
                    >
                      {creditDelta.amount > 0
                        ? `+${creditDelta.amount.toLocaleString()}`
                        : creditDelta.amount.toLocaleString()}
                    </motion.span>
                  )}
                </AnimatePresence>
              </Link>

              {/* Notification Bell */}
              <div ref={notifRef} className="relative">
                <button
                  type="button"
                  onClick={handleToggleNotifications}
                  aria-label="Notifications"
                  aria-expanded={notifOpen}
                  aria-haspopup="dialog"
                  className="relative flex h-8 w-8 items-center justify-center rounded-xl border border-white/90 bg-white/70 text-zinc-700 ring-1 ring-zinc-900/[0.08] backdrop-blur-md transition-all duration-200 hover:bg-white/95 hover:text-zinc-950 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15 sm:h-9 sm:w-9"
                >
                  <Bell className="h-4 w-4" />
                  {unreadNotificationCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-brand-navy px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white">
                      {unreadBadgeText}
                    </span>
                  )}
                </button>

                <AnimatePresence>
                  {notifOpen && (
                    <motion.div
                      key="notifications-popover"
                      role="dialog"
                      aria-label="Notifications"
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.97 }}
                      transition={SPRING_SNAPPY}
                      className="glass-panel-strong fixed inset-x-3 top-[68px] z-50 overflow-hidden sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-96"
                    >
                      <div className="flex items-center justify-between border-b border-zinc-900/[0.06] px-4 py-3">
                        <div className="flex items-center gap-2">
                          <h2 className="text-sm font-bold text-zinc-950">Notifications</h2>
                          {unreadNotificationCount > 0 && (
                            <span className="glass-pill !px-2 !py-0 text-[11px]">
                              {unreadNotificationCount} new
                            </span>
                          )}
                        </div>
                        {notifications.some((n) => !n.isRead) && (
                          <button
                            type="button"
                            onClick={() => void handleMarkAllRead()}
                            disabled={markingAll}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-zinc-600 transition-colors hover:bg-zinc-900/[0.06] hover:text-zinc-950 disabled:opacity-50"
                          >
                            {markingAll ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <CheckCheck className="h-3.5 w-3.5" />
                            )}
                            Mark all read
                          </button>
                        )}
                      </div>

                      <div className="max-h-96 overflow-y-auto">
                        {notifLoading ? (
                          <div className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-zinc-500">
                            <Loader2 className="h-4 w-4 animate-spin text-zinc-600" />
                            Loading notifications...
                          </div>
                        ) : notifError ? (
                          <div className="px-4 py-4 text-xs text-rose-700">{notifError}</div>
                        ) : notifications.length === 0 ? (
                          <div className="px-4 py-10 text-center">
                            <Bell className="mx-auto h-5 w-5 text-zinc-400" />
                            <p className="mt-2 text-xs font-semibold text-zinc-700">
                              You&apos;re all caught up
                            </p>
                            <p className="mt-0.5 text-[11px] text-zinc-500">
                              Enrollment updates and approvals will appear here.
                            </p>
                          </div>
                        ) : (
                          <ul className="divide-y divide-zinc-900/[0.05]">
                            {notifications.map((item) => (
                              <li key={item.id}>
                                <button
                                  type="button"
                                  onClick={() => void handleNotificationClick(item)}
                                  className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-white/80 ${
                                    item.isRead ? 'bg-transparent' : 'bg-white/60'
                                  }`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                                      item.isRead ? 'bg-zinc-300' : 'bg-brand-gold'
                                    }`}
                                  />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-baseline justify-between gap-2">
                                      <p
                                        className={`truncate text-xs ${
                                          item.isRead
                                            ? 'font-medium text-zinc-700'
                                            : 'font-bold text-zinc-950'
                                        }`}
                                      >
                                        {item.title}
                                      </p>
                                      <span className="shrink-0 whitespace-nowrap text-[10px] text-zinc-400">
                                        {formatRelativeTime(item.createdAt)}
                                      </span>
                                    </div>
                                    <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-zinc-600">
                                      {item.body}
                                    </p>
                                  </div>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* User Account Pill */}
              <div ref={accountRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    setMobileMenuOpen(false);
                    setAccountOpen((prev) => !prev);
                  }}
                  aria-expanded={accountOpen}
                  aria-haspopup="menu"
                  className="flex items-center gap-1.5 rounded-xl border border-white/90 bg-white/75 py-1 pl-1 pr-1.5 text-left ring-1 ring-zinc-900/[0.08] backdrop-blur-md transition-all duration-200 hover:bg-white/95 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15 sm:gap-2 sm:pl-1.5 sm:pr-2.5"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-brand-navy text-[11px] font-bold text-white ring-1 ring-brand-gold/30 shadow-sm sm:h-7 sm:w-7 sm:text-xs">
                    {getInitials(user.name, user.email)}
                  </span>
                  <span className="hidden max-w-[92px] truncate text-xs font-semibold text-brand-navy sm:inline">
                    {getFirstName(user.name, user.email)}
                  </span>
                  <span
                    className={`hidden shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-semibold lg:inline-flex ${
                      user.accountStatus === 'PENDING_APPROVAL'
                        ? 'border border-amber-200 bg-amber-50 text-amber-800'
                        : 'bg-zinc-900/[0.06] text-zinc-600'
                    }`}
                  >
                    {formatRoleLabel(user.role)}
                  </span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-zinc-500 transition-transform duration-200 ${
                      accountOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence>
                  {accountOpen && (
                    <motion.div
                      key="account-menu"
                      role="menu"
                      aria-label="Account menu"
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.97 }}
                      transition={SPRING_SNAPPY}
                      className="glass-panel-strong fixed inset-x-3 top-[68px] z-50 overflow-hidden p-1.5 sm:absolute sm:inset-x-auto sm:right-0 sm:top-auto sm:mt-2 sm:w-64"
                    >
                      <div className="border-b border-zinc-900/[0.06] px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <p className="truncate text-sm font-bold text-zinc-950">
                            {user.name || 'Account'}
                          </p>
                          <span className="glass-pill !px-2 !py-0 text-[10px]">
                            {formatRoleLabel(user.role)}
                          </span>
                        </div>
                        {user.email && (
                          <p className="mt-0.5 truncate text-xs text-zinc-500">{user.email}</p>
                        )}
                        <div className="mt-2 flex items-center justify-between rounded-lg border border-zinc-200/70 bg-zinc-50/80 px-2.5 py-1.5 text-xs">
                          <span className="inline-flex items-center gap-1.5 font-medium text-zinc-600">
                            <Coins className="h-3.5 w-3.5 text-brand-gold" />
                            Credits
                          </span>
                          <span className="font-bold tabular-nums text-brand-navy">
                            {user.creditBalance.toLocaleString()}
                          </span>
                        </div>
                        {user.accountStatus === 'PENDING_APPROVAL' && (
                          <span className="mt-2 inline-flex shrink-0 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                            Pending Admin Approval
                          </span>
                        )}
                      </div>

                      <div className="py-1">
                        <Link
                          href="/profile"
                          role="menuitem"
                          className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-900/[0.05] hover:text-zinc-950"
                        >
                          <User className="h-4 w-4 text-zinc-500" />
                          My Profile
                        </Link>
                        {isActiveInstructor && (
                          <Link
                            href="/instructor"
                            role="menuitem"
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-900/[0.05] hover:text-zinc-950"
                          >
                            <GraduationCap className="h-4 w-4 text-zinc-500" />
                            Instructor Studio
                          </Link>
                        )}
                        {user.role === 'ADMIN' && (
                          <Link
                            href="/admin"
                            role="menuitem"
                            className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium text-zinc-700 transition-colors hover:bg-zinc-900/[0.05] hover:text-zinc-950"
                          >
                            <Settings className="h-4 w-4 text-zinc-500" />
                            Admin Studio
                          </Link>
                        )}
                      </div>

                      <div className="border-t border-zinc-900/[0.06] pt-1">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => void handleSignOut()}
                          disabled={signingOut}
                          className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-medium text-rose-700 transition-colors hover:bg-rose-50/80 disabled:opacity-50"
                        >
                          {signingOut ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <LogOut className="h-4 w-4" />
                          )}
                          Sign Out
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </>
          )}

          {/* Mobile & Tablet Hamburger Menu Button (< lg) */}
          <button
            ref={mobileMenuButtonRef}
            type="button"
            onClick={() => {
              setNotifOpen(false);
              setAccountOpen(false);
              setMobileMenuOpen((prev) => !prev);
            }}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-drawer"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/90 bg-white/75 text-brand-navy ring-1 ring-brand-navy/[0.08] backdrop-blur-md transition-all duration-200 hover:bg-white/95 focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-gold/30 sm:h-9 sm:w-9 lg:hidden"
          >
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Mobile & Tablet Frosted Navigation Dropdown (< lg) */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.nav
            id="mobile-nav-drawer"
            ref={mobileMenuRef}
            aria-label="Mobile navigation"
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={SPRING_SNAPPY}
            className={`glass-panel-strong mx-auto mt-2 ${containerMaxWidth} overflow-hidden p-2 lg:hidden`}
          >
            <div className="space-y-1">
              {visibleLinks.map((item) => {
                const Icon = item.icon;
                const isActive =
                  pathname === item.href ||
                  pathname.startsWith(`${item.matchPrefix}/`) ||
                  (item.href === '/exercises' && pathname === '/');

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-all duration-150 ${
                      isActive
                        ? 'bg-brand-navy text-white ring-1 ring-brand-gold/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_4px_12px_-4px_rgba(16,36,61,0.38)]'
                        : 'text-brand-navy/80 hover:bg-brand-navy/[0.05] hover:text-brand-navy'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          isActive ? 'text-brand-goldLight' : 'text-zinc-500'
                        }`}
                      />
                      <span>{item.label}</span>
                    </span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 shrink-0 rounded-full bg-brand-gold"
                      />
                    )}
                  </Link>
                );
              })}
            </div>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  );
}
