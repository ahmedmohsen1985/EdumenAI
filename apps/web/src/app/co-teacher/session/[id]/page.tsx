'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import type { CoTeacherSessionDetailView } from '@edumenai/shared';
import { Loader2 } from 'lucide-react';
import { useAuth } from '../../../../components/auth/AuthProvider';
import { CoTeacherSessionWorkspace } from '../../../../components/co-teacher/CoTeacherSessionWorkspace';
import { fetchCoTeacherSession } from '../../../../lib/co-teacher-api';

export default function CoTeacherSessionPage(): React.ReactElement {
  const params = useParams();
  const sessionId = String(params?.id || '');
  const { user, isLoading: authLoading } = useAuth();
  const [session, setSession] = useState<CoTeacherSessionDetailView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (authLoading || !userId || !sessionId) return;
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchCoTeacherSession(sessionId);
        if (!cancelled) setSession(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load Co-Teacher session.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authLoading, userId, sessionId]);

  if (authLoading || (user && !session && !error)) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-14 text-center">
        <div className="inline-flex items-center gap-2.5 rounded-2xl border border-zinc-200 bg-white px-6 py-4">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-800" />
          <span className="text-sm font-medium text-zinc-700">Loading Co-Teacher session...</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-lg px-4 py-14 text-center">
        <div className="glass-panel-strong rounded-2xl p-8">
          <h1 className="text-lg font-extrabold text-zinc-950">Sign in required</h1>
          <p className="mt-2 text-sm text-zinc-600">
            Please sign in to open this Co-Teacher session.
          </p>
          <Link
            href={`/login?next=${encodeURIComponent(`/co-teacher/session/${sessionId}`)}`}
            className="glass-btn-primary mt-5 inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold"
          >
            Sign In
          </Link>
        </div>
      </div>
    );
  }

  if (error || !session) {
    return (
      <div className="mx-auto max-w-lg px-4 py-14 text-center">
        <div className="rounded-2xl border border-red-200 bg-white p-8">
          <p className="text-sm font-semibold text-red-700">{error || 'Session not found.'}</p>
          <Link
            href="/co-teacher"
            className="mt-4 inline-block rounded-xl bg-brand-navy px-4 py-2 text-xs font-semibold text-white"
          >
            Back to Co-Teacher Hub
          </Link>
        </div>
      </div>
    );
  }

  return <CoTeacherSessionWorkspace initialSession={session} />;
}
