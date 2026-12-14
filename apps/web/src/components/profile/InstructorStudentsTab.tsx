'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Search,
  UserCheck,
  UserMinus,
  Users,
  X
} from 'lucide-react';
import type { AccountStatus, EnrollmentView } from '@edumenai/shared';
import {
  deleteEnrollment,
  fetchMyEnrollmentsPaginated,
  respondToEnrollment
} from '../../lib/api';
import {
  Banner,
  EmptyState,
  SectionLoading,
  SectionTitle,
  StatusPill,
  errorMessage,
  formatDate,
  orDash
} from './shared';

const PENDING_PAGE_SIZE = 10;
const APPROVED_PAGE_SIZE = 20;

export interface InstructorStudentsTabProps {
  accountStatus: AccountStatus;
  onChanged: () => Promise<unknown>;
}

function PaginationBar({
  total,
  limit,
  offset,
  isBusy,
  itemLabel,
  onPrev,
  onNext
}: {
  total: number;
  limit: number;
  offset: number;
  isBusy: boolean;
  itemLabel: string;
  onPrev: () => void;
  onNext: () => void;
}): React.ReactElement | null {
  if (total <= limit) return null;

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.floor(offset / limit) + 1;
  const rangeStart = total === 0 ? 0 : offset + 1;
  const rangeEnd = Math.min(total, offset + limit);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-900/[0.06] bg-white/75 px-4 py-3 text-xs text-zinc-600">
      <div>
        Showing <span className="font-semibold text-zinc-900">{rangeStart}</span>–
        <span className="font-semibold text-zinc-900">{rangeEnd}</span> of{' '}
        <span className="font-semibold text-zinc-900">{total}</span> {itemLabel}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-zinc-500">
          Page {currentPage} of {totalPages}
        </span>
        <button
          type="button"
          onClick={onPrev}
          disabled={offset === 0 || isBusy}
          className="glass-btn-secondary !rounded-xl !px-3 !py-1.5 !text-xs disabled:opacity-50"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Prev</span>
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={offset + limit >= total || isBusy}
          className="glass-btn-secondary !rounded-xl !px-3 !py-1.5 !text-xs disabled:opacity-50"
        >
          <span>Next</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function InstructorStudentsTab({
  accountStatus,
  onChanged
}: InstructorStudentsTabProps): React.ReactElement {
  // Pending queue state
  const [pendingItems, setPendingItems] = useState<EnrollmentView[]>([]);
  const [pendingTotal, setPendingTotal] = useState<number>(0);
  const [pendingBadgeCount, setPendingBadgeCount] = useState<number>(0);
  const [pendingOffset, setPendingOffset] = useState<number>(0);
  const [pendingSearch, setPendingSearch] = useState<string>('');
  const [debouncedPendingSearch, setDebouncedPendingSearch] = useState<string>('');
  const [pendingLoading, setPendingLoading] = useState<boolean>(true);
  const [pendingRefreshing, setPendingRefreshing] = useState<boolean>(false);
  const [pendingError, setPendingError] = useState<string | null>(null);

  // Approved roster state
  const [approvedItems, setApprovedItems] = useState<EnrollmentView[]>([]);
  const [approvedTotal, setApprovedTotal] = useState<number>(0);
  const [approvedBadgeCount, setApprovedBadgeCount] = useState<number>(0);
  const [approvedOffset, setApprovedOffset] = useState<number>(0);
  const [approvedSearch, setApprovedSearch] = useState<string>('');
  const [debouncedApprovedSearch, setDebouncedApprovedSearch] = useState<string>('');
  const [approvedLoading, setApprovedLoading] = useState<boolean>(true);
  const [approvedRefreshing, setApprovedRefreshing] = useState<boolean>(false);
  const [approvedError, setApprovedError] = useState<string | null>(null);

  const [reloadVersion, setReloadVersion] = useState<number>(0);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const reloadAll = useCallback((): void => {
    setReloadVersion((v) => v + 1);
  }, []);

  // Debounce pending search and reset page
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPendingOffset(0);
      setDebouncedPendingSearch(pendingSearch.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [pendingSearch]);

  // Debounce approved search and reset page
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setApprovedOffset(0);
      setDebouncedApprovedSearch(approvedSearch.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [approvedSearch]);

  // Fetch paginated Pending Requests
  useEffect(() => {
    let cancelled = false;
    setPendingRefreshing(true);
    setPendingError(null);
    void fetchMyEnrollmentsPaginated({
      status: 'PENDING',
      search: debouncedPendingSearch,
      limit: PENDING_PAGE_SIZE,
      offset: pendingOffset
    })
      .then((res) => {
        if (cancelled) return;
        setPendingItems(Array.isArray(res.items) ? res.items : []);
        setPendingTotal(res.total);
        setPendingBadgeCount(res.counts.pending);
        setApprovedBadgeCount(res.counts.approved);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setPendingError(errorMessage(err, 'Could not load pending requests.'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setPendingLoading(false);
          setPendingRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedPendingSearch, pendingOffset, reloadVersion]);

  // Fetch paginated Approved Student Roster
  useEffect(() => {
    let cancelled = false;
    setApprovedRefreshing(true);
    setApprovedError(null);
    void fetchMyEnrollmentsPaginated({
      status: 'APPROVED',
      search: debouncedApprovedSearch,
      limit: APPROVED_PAGE_SIZE,
      offset: approvedOffset
    })
      .then((res) => {
        if (cancelled) return;
        setApprovedItems(Array.isArray(res.items) ? res.items : []);
        setApprovedTotal(res.total);
        setPendingBadgeCount(res.counts.pending);
        setApprovedBadgeCount(res.counts.approved);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setApprovedError(errorMessage(err, 'Could not load approved student roster.'));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setApprovedLoading(false);
          setApprovedRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedApprovedSearch, approvedOffset, reloadVersion]);

  const isActive = accountStatus === 'ACTIVE';

  const handleRespond = async (
    id: string,
    status: 'APPROVED' | 'REJECTED'
  ): Promise<void> => {
    setActionSuccess(null);
    setActionError(null);
    setRespondingId(id);
    try {
      await respondToEnrollment(id, { status });
      setActionSuccess(
        status === 'APPROVED'
          ? 'Student approved and added to your roster.'
          : 'Enrollment request rejected.'
      );
      if (pendingItems.length === 1 && pendingOffset >= PENDING_PAGE_SIZE) {
        setPendingOffset((prev) => Math.max(0, prev - PENDING_PAGE_SIZE));
      }
      await onChanged();
      reloadAll();
    } catch (err: unknown) {
      setActionError(errorMessage(err, 'Could not respond to the enrollment request.'));
    } finally {
      setRespondingId(null);
    }
  };

  const handleRemove = async (id: string): Promise<void> => {
    setActionSuccess(null);
    setActionError(null);
    setRemovingId(id);
    try {
      await deleteEnrollment(id);
      setConfirmRemoveId(null);
      setActionSuccess('Student removed from your roster.');
      if (approvedItems.length === 1 && approvedOffset >= APPROVED_PAGE_SIZE) {
        setApprovedOffset((prev) => Math.max(0, prev - APPROVED_PAGE_SIZE));
      }
      await onChanged();
      reloadAll();
    } catch (err: unknown) {
      setActionError(errorMessage(err, 'Could not remove student from your roster.'));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {!isActive ? (
        <Banner kind="warning">
          <p className="font-semibold">Student management unlocks after approval</p>
          <p className="mt-0.5 text-xs leading-relaxed text-amber-800/90">
            Your instructor account is currently{' '}
            <span className="font-semibold">
              {accountStatus === 'PENDING_APPROVAL' ? 'pending admin approval' : 'suspended'}
            </span>
            . Once activated, students can find you and request to join your roster.
          </p>
        </Banner>
      ) : null}

      {actionSuccess ? <Banner kind="success">{actionSuccess}</Banner> : null}
      {actionError ? <Banner kind="error">{actionError}</Banner> : null}

      {/* Pending Requests queue */}
      <section className="glass-panel space-y-4 p-4 sm:p-6" aria-label="Pending enrollment requests">
        <SectionTitle
          title="Pending Requests"
          description="Review students who have requested to connect with you."
          right={
            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-50/90 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-600/20">
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              {pendingBadgeCount} pending
            </span>
          }
        />

        {(pendingBadgeCount > 0 || pendingSearch.length > 0) && (
          <div className="relative max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={pendingSearch}
              onChange={(e) => setPendingSearch(e.target.value)}
              placeholder="Search pending requests by name, school, class..."
              className="glass-input !py-2 !pl-9 !pr-8 !text-xs"
            />
            {pendingSearch && (
              <button
                type="button"
                aria-label="Clear pending search"
                onClick={() => setPendingSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {pendingError ? <Banner kind="error">{pendingError}</Banner> : null}

        {pendingLoading ? (
          <SectionLoading label="Loading pending requests…" />
        ) : pendingItems.length === 0 ? (
          <EmptyState>
            {debouncedPendingSearch
              ? `No pending requests match "${debouncedPendingSearch}".`
              : 'No pending student requests right now.'}
          </EmptyState>
        ) : (
          <>
            <div className="space-y-3">
              {pendingItems.map((req) => {
                const isBusy = respondingId === req.id;
                return (
                  <div
                    key={req.id}
                    className="flex flex-col justify-between gap-3 rounded-xl border border-white/80 bg-white/60 p-4 ring-1 ring-zinc-900/[0.05] sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-semibold text-zinc-900">
                          {orDash(req.student?.name)}
                        </p>
                        <StatusPill status={req.status} />
                      </div>
                      <p className="text-xs text-zinc-600">
                        School: {orDash(req.student?.school)} · Class:{' '}
                        {orDash(req.student?.className)} · Requested {formatDate(req.requestedAt)}
                      </p>
                      {req.note ? (
                        <p className="text-xs italic text-zinc-500">&ldquo;{req.note}&rdquo;</p>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        type="button"
                        className="glass-btn-primary px-3.5 py-2 text-xs"
                        disabled={isBusy || respondingId !== null}
                        onClick={() => {
                          void handleRespond(req.id, 'APPROVED');
                        }}
                      >
                        {isBusy ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        Approve
                      </button>
                      <button
                        type="button"
                        className="glass-btn-secondary px-3.5 py-2 text-xs text-rose-700 hover:text-rose-800"
                        disabled={isBusy || respondingId !== null}
                        onClick={() => {
                          void handleRespond(req.id, 'REJECTED');
                        }}
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                        Reject
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <PaginationBar
              total={pendingTotal}
              limit={PENDING_PAGE_SIZE}
              offset={pendingOffset}
              isBusy={pendingRefreshing}
              itemLabel={pendingTotal === 1 ? 'request' : 'requests'}
              onPrev={() => setPendingOffset((prev) => Math.max(0, prev - PENDING_PAGE_SIZE))}
              onNext={() => setPendingOffset((prev) => prev + PENDING_PAGE_SIZE)}
            />
          </>
        )}
      </section>

      {/* Approved Student Roster */}
      <section className="glass-panel space-y-4 p-4 sm:p-6" aria-label="Approved student roster">
        <SectionTitle
          title="Approved Student Roster"
          description="Contact and classroom information for your active students."
          right={
            <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-50/90 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-600/20">
              <Users className="h-3.5 w-3.5" aria-hidden="true" />
              {approvedBadgeCount} active
            </span>
          }
        />

        {(approvedBadgeCount > 0 || approvedSearch.length > 0) && (
          <div className="relative max-w-md">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={approvedSearch}
              onChange={(e) => setApprovedSearch(e.target.value)}
              placeholder="Search students by name, email, school, class, Telegram ID..."
              className="glass-input !py-2 !pl-9 !pr-8 !text-xs"
            />
            {approvedSearch && (
              <button
                type="button"
                aria-label="Clear approved student search"
                onClick={() => setApprovedSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 hover:text-zinc-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}

        {approvedError ? <Banner kind="error">{approvedError}</Banner> : null}

        {approvedLoading ? (
          <SectionLoading label="Loading approved student roster…" />
        ) : approvedItems.length === 0 ? (
          <EmptyState>
            {debouncedApprovedSearch
              ? `No approved students match "${debouncedApprovedSearch}".`
              : 'You do not have any approved students yet.'}
          </EmptyState>
        ) : (
          <>
            {/* Desktop glass table */}
            <div className="hidden overflow-x-auto rounded-xl border border-white/80 bg-white/55 ring-1 ring-zinc-900/[0.05] md:block">
              <table className="min-w-full divide-y divide-zinc-200/70 text-left text-sm">
                <thead className="bg-white/60 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th scope="col" className="px-4 py-3">
                      Student Name
                    </th>
                    <th scope="col" className="px-4 py-3">
                      School
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Class
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Phone
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Telegram ID
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Parent Phone
                    </th>
                    <th scope="col" className="px-4 py-3">
                      Parent Telegram ID
                    </th>
                    <th scope="col" className="px-4 py-3 text-right">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200/60">
                  {approvedItems.map((item) => {
                    const isConfirming = confirmRemoveId === item.id;
                    const isBusy = removingId === item.id;
                    return (
                      <tr key={item.id} className="transition-colors hover:bg-white/65">
                        <td className="px-4 py-3">
                          <p className="font-semibold text-zinc-900">{orDash(item.student?.name)}</p>
                          {item.student?.email ? (
                            <p className="text-xs text-zinc-500">{item.student.email}</p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-zinc-700">{orDash(item.student?.school)}</td>
                        <td className="px-4 py-3 text-zinc-700">
                          {orDash(item.student?.className)}
                        </td>
                        <td className="px-4 py-3 text-zinc-700">
                          {orDash(item.student?.phone)}
                        </td>
                        <td className="px-4 py-3 text-zinc-700">
                          {orDash(item.student?.telegramId)}
                        </td>
                        <td className="px-4 py-3 text-zinc-700">
                          {orDash(item.student?.parentPhone)}
                        </td>
                        <td className="px-4 py-3 text-zinc-700">
                          {orDash(item.student?.parentTelegramId)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isConfirming ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                                disabled={isBusy}
                                onClick={() => {
                                  void handleRemove(item.id);
                                }}
                              >
                                {isBusy ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                Confirm
                              </button>
                              <button
                                type="button"
                                className="glass-btn-secondary px-2.5 py-1.5 text-xs"
                                disabled={isBusy}
                                onClick={() => setConfirmRemoveId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="glass-btn-secondary px-3 py-1.5 text-xs text-rose-700 hover:text-rose-800"
                              disabled={removingId !== null}
                              onClick={() => {
                                setActionError(null);
                                setActionSuccess(null);
                                setConfirmRemoveId(item.id);
                              }}
                            >
                              <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile glass cards */}
            <div className="space-y-3 md:hidden">
              {approvedItems.map((item) => {
                const isConfirming = confirmRemoveId === item.id;
                const isBusy = removingId === item.id;
                return (
                  <div
                    key={item.id}
                    className="space-y-3 rounded-xl border border-white/80 bg-white/60 p-4 ring-1 ring-zinc-900/[0.05]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-zinc-900">
                          {orDash(item.student?.name)}
                        </p>
                        {item.student?.email ? (
                          <p className="truncate text-xs text-zinc-500">{item.student.email}</p>
                        ) : null}
                      </div>
                      <StatusPill status={item.status} />
                    </div>

                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-zinc-400">
                          School
                        </dt>
                        <dd className="break-words text-zinc-700">{orDash(item.student?.school)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-zinc-400">
                          Class
                        </dt>
                        <dd className="break-words text-zinc-700">{orDash(item.student?.className)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-zinc-400">
                          Phone
                        </dt>
                        <dd className="break-words text-zinc-700">{orDash(item.student?.phone)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-zinc-400">
                          Telegram ID
                        </dt>
                        <dd className="break-words text-zinc-700">{orDash(item.student?.telegramId)}</dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-zinc-400">
                          Parent Phone
                        </dt>
                        <dd className="break-words text-zinc-700">{orDash(item.student?.parentPhone)}</dd>
                      </div>
                      <div className="col-span-2 min-w-0">
                        <dt className="font-semibold uppercase tracking-wide text-zinc-400">
                          Parent Telegram ID
                        </dt>
                        <dd className="break-words text-zinc-700">{orDash(item.student?.parentTelegramId)}</dd>
                      </div>
                    </dl>

                    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-200/60 pt-3">
                      {isConfirming ? (
                        <>
                          <span className="text-xs font-medium text-zinc-600">Remove student?</span>
                          <button
                            type="button"
                            className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                            disabled={isBusy}
                            onClick={() => {
                              void handleRemove(item.id);
                            }}
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            Confirm
                          </button>
                          <button
                            type="button"
                            className="glass-btn-secondary px-3 py-1.5 text-xs"
                            disabled={isBusy}
                            onClick={() => setConfirmRemoveId(null)}
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          className="glass-btn-secondary px-3 py-1.5 text-xs text-rose-700 hover:text-rose-800"
                          disabled={removingId !== null}
                          onClick={() => {
                            setActionError(null);
                            setActionSuccess(null);
                            setConfirmRemoveId(item.id);
                          }}
                        >
                          <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <PaginationBar
              total={approvedTotal}
              limit={APPROVED_PAGE_SIZE}
              offset={approvedOffset}
              isBusy={approvedRefreshing}
              itemLabel={approvedTotal === 1 ? 'student' : 'students'}
              onPrev={() => setApprovedOffset((prev) => Math.max(0, prev - APPROVED_PAGE_SIZE))}
              onNext={() => setApprovedOffset((prev) => prev + APPROVED_PAGE_SIZE)}
            />
          </>
        )}
      </section>
    </div>
  );
}
