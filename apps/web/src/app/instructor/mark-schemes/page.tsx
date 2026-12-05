'use client';

import type React from 'react';
import { InstructorShell } from '../../../components/instructor/InstructorShell';
import { MarkSchemesManager } from '../../../components/paper-grader/MarkSchemesManager';

export default function InstructorMarkSchemesPage(): React.ReactElement {
  return (
    <InstructorShell>
      <MarkSchemesManager scope="instructor" />
    </InstructorShell>
  );
}
