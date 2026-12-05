'use client';

import React from 'react';
import { PartnerApiKeysManager } from '../../../components/integrations/PartnerApiKeysManager';

export default function AdminApiKeysPage(): React.ReactElement {
  return <PartnerApiKeysManager scope="admin" />;
}
