'use client';

import type React from 'react';
import { useParams } from 'next/navigation';
import { ExerciseBuilderWorkspace } from '../../../../../components/admin/builder/ExerciseBuilderWorkspace';
import { InstructorShell } from '../../../../../components/instructor/InstructorShell';

function safeDecodeParam(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export default function InstructorExerciseBuilderPage(): React.ReactElement {
  const params = useParams<{ code: string }>();
  const code = safeDecodeParam(params.code);

  return (
    <InstructorShell>
      <ExerciseBuilderWorkspace key={code} code={code} mode="instructor" />
    </InstructorShell>
  );
}
