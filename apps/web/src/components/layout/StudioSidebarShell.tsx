'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { getSiteContainerMaxWidth } from '../../lib/layout-width';
import { SPRING_GENTLE } from '../ui/MotionPrimitives';

export interface StudioNavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  exact?: boolean;
}

export interface StudioNavGroup {
  id: string;
  label: string;
  items: readonly StudioNavItem[];
}

export interface StudioSidebarShellProps {
  storageKey: string;
  brandTitle: string;
  brandSubtitle?: string;
  brandIcon: React.ComponentType<{ className?: string }>;
  groups: readonly StudioNavGroup[];
  footer?: React.ReactNode | ((collapsed: boolean) => React.ReactNode);
  navAriaLabel: string;
  children: React.ReactNode;
}

function isNavItemActive(pathname: string, item: StudioNavItem): boolean {
  if (item.exact) {
    return pathname === item.href;
  }
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function StudioSidebarShell({
  storageKey,
  brandTitle,
  brandSubtitle,
  brandIcon: BrandIcon,
  groups,
  footer,
  navAriaLabel,
  children
}: StudioSidebarShellProps): React.ReactElement {
  const pathname = usePathname() || '/';
  const isFocusMode = pathname.includes('/builder');
  const containerMaxWidth = getSiteContainerMaxWidth(pathname);

  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);

  // Hydrate desktop sidebar collapse state from sessionStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (saved === '1') {
        setCollapsed(true);
      }
    } catch {
      // Ignore storage unavailability
    }
  }, [storageKey]);

  const toggleCollapsed = (): void => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.sessionStorage.setItem(storageKey, next ? '1' : '0');
      } catch {
        // Ignore storage unavailability
      }
      return next;
    });
  };

  // Auto-close slide-over drawer whenever the route changes
  useEffect(() => {
    setDrawerOpen(false);
  }, [pathname]);

  // Close drawer on Escape key
  useEffect(() => {
    if (!drawerOpen) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawerOpen]);

  const activeItemLabel = useMemo(() => {
    for (const group of groups) {
      for (const item of group.items) {
        if (isNavItemActive(pathname, item)) {
          return item.label;
        }
      }
    }
    return brandTitle;
  }, [groups, pathname, brandTitle]);

  const renderFooter = (isCollapsedView: boolean): React.ReactNode => {
    if (!footer) return null;
    return typeof footer === 'function' ? footer(isCollapsedView) : footer;
  };

  const renderNavGroups = (isCollapsedView: boolean, onNavigate?: () => void): React.ReactNode => (
    <nav aria-label={navAriaLabel} className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
      {groups.map((group, groupIdx) => (
        <div key={group.id} className="space-y-1">
          {isCollapsedView ? (
            groupIdx > 0 ? (
              <div aria-hidden="true" className="mx-2 my-2 border-t border-zinc-200/80" />
            ) : null
          ) : (
            <div className="px-2.5 pb-1 pt-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-400">
              {group.label}
            </div>
          )}

          {group.items.map((item) => {
            const Icon = item.icon;
            const active = isNavItemActive(pathname, item);

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onNavigate}
                title={isCollapsedView ? item.label : undefined}
                aria-label={isCollapsedView ? item.label : undefined}
                aria-current={active ? 'page' : undefined}
                className={`group flex items-center rounded-xl text-sm font-semibold transition-all duration-150 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15 ${
                  isCollapsedView
                    ? 'mx-auto h-10 w-10 justify-center p-0'
                    : 'gap-2.5 px-3 py-2'
                } ${
                  active
                    ? 'bg-brand-navy text-white ring-1 ring-brand-gold/30 shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_4px_12px_-4px_rgba(16,36,61,0.38)]'
                    : 'text-zinc-600 hover:bg-brand-navy/[0.05] hover:text-brand-navy'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    active ? 'text-brand-goldLight' : 'text-zinc-500 group-hover:text-brand-navy'
                  }`}
                />
                {!isCollapsedView && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );

  return (
    <div className="min-h-[calc(100vh-8rem)]">
      {/* Focus-Mode Slim Top Strip (visible on all viewports on /builder routes) OR Mobile/Tablet Top Bar */}
      <div
        className={
          isFocusMode
            ? `mx-auto ${containerMaxWidth} px-4 pt-4 sm:px-6`
            : `mx-auto ${containerMaxWidth} px-4 pt-4 sm:px-6 lg:hidden`
        }
      >
        <div className="glass-panel flex items-center justify-between gap-3 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label={`Open ${brandTitle} menu`}
              className={
                isFocusMode
                  ? 'glass-btn-secondary !inline-flex !items-center !gap-2 !rounded-xl !px-3 !py-1.5 !text-xs'
                  : 'glass-btn-secondary !inline-flex !h-9 !w-9 !items-center !justify-center !rounded-xl !p-0'
              }
            >
              <Menu className="h-4 w-4 shrink-0" />
              {isFocusMode && <span>Studio Menu</span>}
            </button>

            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-navy text-brand-goldLight ring-1 ring-brand-gold/30 shadow-sm">
                <BrandIcon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-xs font-extrabold tracking-tight text-brand-navy">
                  {brandTitle}
                </div>
                <div className="truncate text-[11px] font-medium text-zinc-500">
                  {isFocusMode ? 'Focus Mode · Builder' : activeItemLabel}
                </div>
              </div>
            </div>
          </div>

          {!isFocusMode && (
            <span className="glass-pill hidden shrink-0 !text-[11px] sm:inline-flex">
              {activeItemLabel}
            </span>
          )}
        </div>
      </div>

      {/* Main Shell Body */}
      {isFocusMode ? (
        <div className={`mx-auto ${containerMaxWidth} px-4 py-4 sm:px-6`}>{children}</div>
      ) : (
        <div className={`mx-auto flex ${containerMaxWidth} items-start gap-6 px-4 py-5 sm:px-6`}>
          {/* Desktop Sticky Frosted-Glass Left Sidebar */}
          <aside
            aria-label={brandTitle}
            className={`glass-panel-strong sticky top-[76px] hidden max-h-[calc(100vh-5.5rem)] shrink-0 flex-col overflow-hidden transition-[width] duration-200 ease-out lg:flex ${
              collapsed ? 'w-[68px]' : 'w-60'
            }`}
          >
            {/* Sidebar Header: when collapsed, Expand button sits FIRST at the very top */}
            {collapsed ? (
              <div className="flex flex-col items-center gap-2 border-b border-zinc-200/75 px-2 py-2.5">
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label="Expand sidebar"
                  title="Expand sidebar"
                  className="flex w-full flex-col items-center justify-center gap-0.5 rounded-xl border border-zinc-300/90 bg-brand-navy/[0.05] px-1.5 py-2 text-brand-navy transition-colors hover:border-brand-navy hover:bg-brand-navy hover:text-white focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-gold/30"
                >
                  <PanelLeftOpen className="h-4 w-4 shrink-0" />
                  <span className="text-[9px] font-bold uppercase tracking-wider leading-none">
                    Open
                  </span>
                </button>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200/75 px-3.5 py-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-brand-goldLight ring-1 ring-brand-gold/30 shadow-sm">
                    <BrandIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-sm font-extrabold tracking-tight text-brand-navy">
                      {brandTitle}
                    </div>
                    {brandSubtitle && (
                      <div className="truncate text-[11px] font-medium text-zinc-500">
                        {brandSubtitle}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={toggleCollapsed}
                  aria-label="Collapse sidebar"
                  title="Collapse sidebar"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-zinc-200/90 bg-white/80 text-zinc-600 transition-colors hover:border-zinc-300 hover:bg-zinc-100 hover:text-zinc-950 focus:outline-none focus-visible:ring-4 focus-visible:ring-zinc-900/15"
                >
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Grouped Navigation */}
            {renderNavGroups(collapsed)}

            {/* Pinned Sidebar Footer */}
            {footer && (
              <div
                className={`border-t border-zinc-200/75 bg-white/45 ${
                  collapsed ? 'p-2' : 'p-3'
                }`}
              >
                {renderFooter(collapsed)}
              </div>
            )}
          </aside>

          {/* Main Content Area */}
          <main className="min-w-0 flex-1">{children}</main>
        </div>
      )}

      {/* Slide-Over Frosted-Glass Drawer (Mobile / Tablet & Focus-Mode Builder) */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-label={`${brandTitle} navigation`}>
            {/* Frosted Backdrop */}
            <motion.div
              key="studio-drawer-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 bg-zinc-950/30 backdrop-blur-sm"
            />

            {/* Slide-Over Panel */}
            <motion.aside
              key="studio-drawer-panel"
              initial={{ x: -296 }}
              animate={{ x: 0 }}
              exit={{ x: -296 }}
              transition={SPRING_GENTLE}
              className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col border-r border-zinc-200/80 bg-white/95 shadow-glass-lg backdrop-blur-2xl"
            >
              <div className="flex items-center justify-between gap-2 border-b border-zinc-200/75 px-4 py-3.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-brand-goldLight ring-1 ring-brand-gold/30 shadow-sm">
                    <BrandIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 leading-tight">
                    <div className="truncate text-sm font-extrabold tracking-tight text-brand-navy">
                      {brandTitle}
                    </div>
                    {brandSubtitle && (
                      <div className="truncate text-[11px] font-medium text-zinc-500">
                        {brandSubtitle}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close studio menu"
                  className="glass-btn-secondary !inline-flex !h-8 !w-8 shrink-0 !items-center !justify-center !rounded-xl !p-0"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {renderNavGroups(false, () => setDrawerOpen(false))}

              {footer && (
                <div className="border-t border-zinc-200/75 bg-zinc-50/70 p-3.5">
                  {renderFooter(false)}
                </div>
              )}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
