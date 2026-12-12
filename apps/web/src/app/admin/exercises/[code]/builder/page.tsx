'use client';

import type React from 'react';
import { useParams } from 'next/navigation';
import { ExerciseBuilderWorkspace } from '../../../../../components/admin/builder/ExerciseBuilderWorkspace';

function safeDecodeParam(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default function AdminExerciseBuilderPage(): React.ReactElement {
  const params = useParams<{ code: string }>();
  const code = safeDecodeParam(params.code);

  return <ExerciseBuilderWorkspace key={code} code={code} />;
}
