'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Loader2, LogIn } from 'lucide-react';
import { useAuth } from '../../../../components/auth/AuthProvider';
import { startCoTeacherSessionApi } from '../../../../lib/co-teacher-api';

export default function CoTeacherSharedTaskPage(): React.ReactElement {
  const params = useParams();
  const router = useRouter();
  const shareCode = String(params?.shareCode || '');
  const { user, isLoading: authLoading } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const startedKeyRef = useRef<string | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (authLoading || !userId || !shareCode) return;
    const startKey = `${userId}:${shareCode}`;
    if (startedKeyRef.current === startKey) return;
    startedKeyRef.current = startKey;

    let mounted = true;
    (async () => {
      try {
        const session = await startCoTeacherSessionApi({ shareCode });
        if (mounted) {
          router.replace(`/co-teacher/session/${session.id}`);
        }
      } catch (err) {
        if (mounted) {
          setError(err instanceof Error ? err.message : 'Could not open this Co-Teacher task.');
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [authLoading, userId, shareCode, router]);

  if (!authLoading && !user) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center">
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 shadow-sm">
          <h1 className="text-lg font-bold text-zinc-950">Sign in to open this Co-Teacher task</h1>
          <p className="mt-2 text-sm text-zinc-600">
            Sign in to open this Co-Teacher writing task and begin your session.
          </p>
          <Link
            href={`/login?next=${encodeURIComponent(`/co-teacher/t/${shareCode}`)}`}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-brand-navy px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-navyHover"
          >
            <LogIn className="h-4 w-4" /> Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="mx-auto max-w-lg px-4 py-14 text-center">
        <div className="rounded-2xl border border-red-200 bg-white p-8">
          <h1 className="text-lg font-bold text-red-700">Unable to start task</h1>
          <p className="mt-2 text-sm text-zinc-600">{error}</p>
          <Link
            href="/co-teacher"
            className="mt-5 inline-block rounded-xl bg-brand-navy px-4 py-2 text-sm font-semibold text-white"
          >
            Go to Co-Teacher Hub
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md px-4 py-16 text-center">
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-zinc-200 bg-white p-8">
        <Loader2 className="h-6 w-6 animate-spin text-zinc-700" />
        <p className="text-sm font-semibold text-zinc-700">
          Preparing your EdumenAI Co-Teacher session...
        </p>
      </div>
    </div>
  );
}
