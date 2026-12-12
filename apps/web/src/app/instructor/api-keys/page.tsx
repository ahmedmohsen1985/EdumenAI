'use client';

import React from 'react';
import { InstructorShell } from '../../../components/instructor/InstructorShell';
import { PartnerApiKeysManager } from '../../../components/integrations/PartnerApiKeysManager';

export default function InstructorApiKeysPage(): React.ReactElement {
  return (
    <InstructorShell>
      <PartnerApiKeysManager scope="instructor" />
    </InstructorShell>
  );
}
