'use client';

import React from 'react';
import { useParams } from 'next/navigation';
import { ExerciseRunner } from '../../../components/ExerciseRunner';

function safeDecodeParam(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default function DynamicExercisePage(): React.ReactElement {
  const params = useParams<{ code: string }>();
  const code = safeDecodeParam(params.code);

  if (!code) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 text-sm text-slate-600">
        Invalid exercise code.
      </div>
    );
  }

  return <ExerciseRunner key={code} code={code} />;
}
