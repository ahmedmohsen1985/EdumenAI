'use client';

import type React from 'react';
import { InstructorShell } from '../../../components/instructor/InstructorShell';
import { InstructorPaperGraderManager } from '../../../components/instructor/InstructorPaperGraderManager';

export default function InstructorPaperGraderPage(): React.ReactElement {
  return (
    <InstructorShell>
      <InstructorPaperGraderManager />
    </InstructorShell>
  );
}
