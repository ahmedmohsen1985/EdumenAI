import React from 'react';
import { AiSettingsManager } from '../../../../components/admin/AiSettingsManager';
import { AssistantSettingsCard } from '../../../../components/admin/AssistantSettingsCard';

export default function AdminAiSettingsPage(): React.ReactElement {
  return (
    <>
      <AiSettingsManager />
      <AssistantSettingsCard />
    </>
  );
}
