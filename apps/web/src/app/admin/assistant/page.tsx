import React from 'react';
import Link from 'next/link';
import { ArrowRight, MessageSquare } from 'lucide-react';
import { AssistantSettingsCard } from '../../../components/admin/AssistantSettingsCard';
import { PageEntrance } from '../../../components/ui/MotionPrimitives';

export default function AdminAssistantPage(): React.ReactElement {
  return (
    <PageEntrance className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
            <MessageSquare className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight text-zinc-950">Ask EdumenAI</h1>
            <p className="mt-0.5 text-sm text-zinc-600">
              Configure dynamic multi-skill AI tutors, quick questions, prompts, and widget context.
            </p>
          </div>
        </div>

        <Link
          href="/admin/settings/ai"
          className="glass-btn-secondary !inline-flex !items-center !gap-2 !px-3.5 !py-2 !text-xs"
        >
          <span>Configure Chat Model</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <AssistantSettingsCard />
    </PageEntrance>
  );
}
