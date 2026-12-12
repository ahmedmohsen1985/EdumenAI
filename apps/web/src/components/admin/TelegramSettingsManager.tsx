'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import type { TelegramConfigView, TelegramTargetView } from '@edumenai/shared';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  Eye,
  EyeOff,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X
} from 'lucide-react';
import {
  ADMIN_SETTINGS_CACHE_KEYS,
  createTelegramTarget,
  deleteTelegramTarget,
  fetchTelegramSettings,
  saveTelegramConfig,
  sendTelegramTest,
  updateTelegramTarget,
  type TelegramSettingsData,
  type TelegramTestMessageResult
} from '../../lib/admin-settings-api';
import { getCached, isCacheFresh } from '../../lib/client-cache';
import { validateTelegramGroupId } from '../../lib/validation';
import { PageEntrance, SPRING_GENTLE } from '../ui/MotionPrimitives';

function configSourceLabel(source: TelegramConfigView['source']): string {
  if (source === 'database') return 'Database (Encrypted)';
  if (source === 'env') return '.env Fallback';
  return 'Not Configured';
}

function configSourceBadgeClasses(source: TelegramConfigView['source']): string {
  if (source === 'database') return 'bg-emerald-50/90 text-emerald-700 border-emerald-200';
  if (source === 'env') return 'bg-white/80 text-zinc-700 border-zinc-200/80';
  return 'bg-zinc-100/80 text-zinc-600 border-zinc-200';
}

export function TelegramSettingsManager(): React.ReactElement {
  const cachedTg = getCached<TelegramSettingsData>(ADMIN_SETTINGS_CACHE_KEYS.telegram);

  const [config, setConfig] = useState<TelegramConfigView | null>(cachedTg?.config ?? null);
  const [targets, setTargets] = useState<TelegramTargetView[]>(cachedTg?.targets ?? []);
  const [isLoading, setIsLoading] = useState<boolean>(cachedTg === null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // BotFather credentials state
  const [botTokenInput, setBotTokenInput] = useState<string>('');
  const [showBotToken, setShowBotToken] = useState<boolean>(false);
  const [isBotEnabled, setIsBotEnabled] = useState<boolean>(cachedTg?.config.isEnabled ?? false);
  const [isSavingBot, setIsSavingBot] = useState<boolean>(false);
  const [botStatus, setBotStatus] = useState<{ ok: boolean; message: string } | null>(null);

  // Add target form state
  const [newName, setNewName] = useState<string>('');
  const [newChatId, setNewChatId] = useState<string>('');
  const [newDescription, setNewDescription] = useState<string>('');
  const [newIsDefault, setNewIsDefault] = useState<boolean>(false);
  const [newIsActive, setNewIsActive] = useState<boolean>(true);
  const [isCreatingTarget, setIsCreatingTarget] = useState<boolean>(false);
  const [createTargetError, setCreateTargetError] = useState<string | null>(null);

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState<string>('');
  const [editChatId, setEditChatId] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editIsDefault, setEditIsDefault] = useState<boolean>(false);
  const [editIsActive, setEditIsActive] = useState<boolean>(true);
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);

  // Per-target test & delete confirmation state
  const [testingTargetId, setTestingTargetId] = useState<string | null>(null);
  const [targetTestResults, setTargetTestResults] = useState<
    Record<string, TelegramTestMessageResult>
  >({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // Quick custom test state
  const [customTestChatId, setCustomTestChatId] = useState<string>('');
  const [customTestMessage, setCustomTestMessage] = useState<string>('');
  const [isSendingCustomTest, setIsSendingCustomTest] = useState<boolean>(false);
  const [customTestResult, setCustomTestResult] = useState<TelegramTestMessageResult | null>(null);

  // Collapsible BotFather guide
  const [showSetupGuide, setShowSetupGuide] = useState<boolean>(false);

  const loadSettings = useCallback(async (options?: { silent?: boolean; force?: boolean }) => {
    if (!options?.silent) {
      setIsLoading(true);
    }
    setLoadError(null);
    try {
      const data = await fetchTelegramSettings({ force: options?.force });
      setConfig(data.config);
      setIsBotEnabled(data.config.isEnabled);
      setTargets(data.targets);
    } catch (err: unknown) {
      if (!options?.silent) {
        setLoadError(err instanceof Error ? err.message : 'Failed to load Telegram settings.');
      }
    } finally {
      if (!options?.silent) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const cached = getCached<TelegramSettingsData>(ADMIN_SETTINGS_CACHE_KEYS.telegram);
    if (cached && isCacheFresh(ADMIN_SETTINGS_CACHE_KEYS.telegram, 30_000)) {
      setIsLoading(false);
      return;
    }
    void loadSettings({ silent: cached !== null });
  }, [loadSettings]);

  const handleSaveBotConfig = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setIsSavingBot(true);
    setBotStatus(null);
    try {
      const trimmedToken = botTokenInput.trim();
      const updated = await saveTelegramConfig({
        ...(trimmedToken ? { botToken: trimmedToken } : {}),
        isEnabled: isBotEnabled
      });
      setConfig(updated);
      setIsBotEnabled(updated.isEnabled);
      setBotTokenInput('');
      setBotStatus({ ok: true, message: 'BotFather settings saved.' });
    } catch (err: unknown) {
      setBotStatus({
        ok: false,
        message: err instanceof Error ? err.message : 'Failed to save bot settings.'
      });
    } finally {
      setIsSavingBot(false);
    }
  };

  const newChatIdErr = newChatId ? validateTelegramGroupId(newChatId, true) : null;
  const editChatIdErr = editChatId ? validateTelegramGroupId(editChatId, true) : null;
  const customTestChatIdErr = customTestChatId
    ? validateTelegramGroupId(customTestChatId, true)
    : null;

  const handleCreateTarget = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!newName.trim() || !newChatId.trim()) {
      setCreateTargetError('Target name and Chat ID are required.');
      return;
    }
    const chatErr = validateTelegramGroupId(newChatId, true);
    if (chatErr) {
      setCreateTargetError(chatErr);
      return;
    }

    setIsCreatingTarget(true);
    setCreateTargetError(null);
    try {
      await createTelegramTarget({
        name: newName.trim(),
        chatId: newChatId.trim(),
        ...(newDescription.trim() ? { description: newDescription.trim() } : {}),
        isDefault: newIsDefault,
        isActive: newIsActive
      });
      setNewName('');
      setNewChatId('');
      setNewDescription('');
      setNewIsDefault(false);
      setNewIsActive(true);
      await loadSettings();
    } catch (err: unknown) {
      setCreateTargetError(
        err instanceof Error ? err.message : 'Failed to create target group.'
      );
    } finally {
      setIsCreatingTarget(false);
    }
  };

  const startEditingTarget = (target: TelegramTargetView): void => {
    setEditingId(target.id);
    setEditName(target.name);
    setEditChatId(target.chatId);
    setEditDescription(target.description ?? '');
    setEditIsDefault(target.isDefault);
    setEditIsActive(target.isActive);
  };

  const handleSaveEdit = async (id: string): Promise<void> => {
    if (!editName.trim() || !editChatId.trim()) return;
    const chatErr = validateTelegramGroupId(editChatId, true);
    if (chatErr) {
      setLoadError(chatErr);
      return;
    }
    setIsSavingEdit(true);
    try {
      await updateTelegramTarget(id, {
        name: editName.trim(),
        chatId: editChatId.trim(),
        description: editDescription.trim() || undefined,
        isDefault: editIsDefault,
        isActive: editIsActive
      });
      setEditingId(null);
      await loadSettings();
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to update target.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleTestTarget = async (target: TelegramTargetView): Promise<void> => {
    setTestingTargetId(target.id);
    try {
      const result = await sendTelegramTest({ chatId: target.chatId });
      setTargetTestResults((prev) => ({ ...prev, [target.id]: result }));
    } catch (err: unknown) {
      setTargetTestResults((prev) => ({
        ...prev,
        [target.id]: {
          ok: false,
          chatId: target.chatId,
          error: err instanceof Error ? err.message : 'Test failed.'
        }
      }));
    } finally {
      setTestingTargetId(null);
    }
  };

  const handleDeleteTarget = async (id: string): Promise<void> => {
    setDeletingId(id);
    try {
      await deleteTelegramTarget(id);
      setConfirmDeleteId(null);
      await loadSettings();
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Failed to delete target.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleSendCustomTest = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!customTestChatId.trim()) return;
    const chatErr = validateTelegramGroupId(customTestChatId, true);
    if (chatErr) {
      setCustomTestResult({ ok: false, chatId: customTestChatId.trim(), error: chatErr });
      return;
    }
    setIsSendingCustomTest(true);
    setCustomTestResult(null);
    try {
      const result = await sendTelegramTest({
        chatId: customTestChatId.trim(),
        ...(customTestMessage.trim() ? { message: customTestMessage.trim() } : {})
      });
      setCustomTestResult(result);
    } catch (err: unknown) {
      setCustomTestResult({
        ok: false,
        chatId: customTestChatId.trim(),
        error: err instanceof Error ? err.message : 'Failed to send test message.'
      });
    } finally {
      setIsSendingCustomTest(false);
    }
  };

  return (
    <PageEntrance className="space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
            Telegram Bot &amp; Multi-Group Targets
          </h1>
          <p className="mt-1 text-sm text-zinc-600">
            Configure BotFather credentials, manage teacher/admin target chats, and test delivery.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadSettings({ force: true })}
          disabled={isLoading}
          className="glass-btn-secondary !py-2"
        >
          <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="glass-panel-strong flex items-center gap-2.5 border-rose-200/80 bg-rose-50/80 px-4 py-3 text-sm text-rose-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{loadError}</span>
        </div>
      )}

      {isLoading ? (
        <div className="glass-panel flex items-center gap-3 p-6">
          <Loader2 className="h-5 w-5 animate-spin text-zinc-700" />
          <span className="text-sm font-medium text-zinc-700">
            Loading Telegram configuration...
          </span>
        </div>
      ) : (
        <>
          {/* Section A: BotFather Credentials */}
          <section className="glass-panel space-y-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200/70 pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-navy text-white shadow-sm">
                  <MessageSquare className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    Section A — BotFather Credentials
                  </h2>
                  <p className="text-xs text-zinc-500">
                    Stored encrypted in the database; falls back to TELEGRAM_BOT_TOKEN if unset.
                  </p>
                </div>
              </div>

              {config && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${configSourceBadgeClasses(
                    config.source
                  )}`}
                >
                  {configSourceLabel(config.source)}
                </span>
              )}
            </div>

            {config && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200/70 bg-white/60 px-3.5 py-2 text-xs">
                <span className="font-medium text-zinc-600">Stored Bot Token:</span>
                <span className="font-mono font-semibold text-zinc-900">
                  {config.hasBotToken && config.botTokenMasked ? config.botTokenMasked : 'Not set'}
                </span>
              </div>
            )}

            <form onSubmit={(e) => void handleSaveBotConfig(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-700">
                  Bot Token (from @BotFather)
                </label>
                <div className="relative mt-1">
                  <input
                    type={showBotToken ? 'text' : 'password'}
                    value={botTokenInput}
                    autoComplete="new-password"
                    onChange={(e) => setBotTokenInput(e.target.value)}
                    placeholder="Enter new BotFather token to save/rotate (leave blank to keep current)"
                    className="glass-input !py-2 !pr-10"
                  />
                  <button
                    type="button"
                    aria-label={showBotToken ? 'Hide bot token' : 'Show bot token'}
                    onClick={() => setShowBotToken((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700"
                  >
                    {showBotToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-sm">
                <input
                  type="checkbox"
                  checked={isBotEnabled}
                  onChange={(e) => setIsBotEnabled(e.target.checked)}
                  className="h-4 w-4 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
                />
                <span className="font-medium text-zinc-700">
                  Enable Telegram notifications &amp; report delivery
                </span>
              </label>

              {botStatus && (
                <div
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                    botStatus.ok
                      ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                      : 'border-rose-200 bg-rose-50/90 text-rose-800'
                  }`}
                >
                  {botStatus.ok ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                  ) : (
                    <AlertCircle className="h-4 w-4 shrink-0" />
                  )}
                  <span>{botStatus.message}</span>
                </div>
              )}

              <div>
                <button
                  type="submit"
                  disabled={isSavingBot}
                  className="glass-btn-primary !py-2"
                >
                  {isSavingBot ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  Save Bot Settings
                </button>
              </div>
            </form>
          </section>

          {/* Section B: Multi-Group Target Chats */}
          <section className="glass-panel space-y-5 p-4 sm:p-6">
            <div className="border-b border-zinc-200/70 pb-3">
              <h2 className="text-base font-bold text-zinc-900">
                Section B — Multi-Group Target Chats ({targets.length})
              </h2>
              <p className="text-xs text-zinc-500">
                Manage teacher/admin groups or channels that receive evaluated PDF reports and
                audits.
              </p>
            </div>

            {/* Target List */}
            {targets.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-300/80 bg-white/40 px-4 py-8 text-center text-sm text-zinc-600">
                No Telegram target groups configured yet. Add one below.
              </div>
            ) : (
              <div className="space-y-3">
                {targets.map((target) => {
                  const isEditing = editingId === target.id;
                  const testResult = targetTestResults[target.id];
                  const isTesting = testingTargetId === target.id;
                  const isConfirmingDelete = confirmDeleteId === target.id;

                  return (
                    <div
                      key={target.id}
                      className="rounded-xl border border-zinc-200/70 bg-white/60 p-4 backdrop-blur-sm"
                    >
                      {isEditing ? (
                        <div className="space-y-3">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                              <label className="block text-xs font-semibold text-zinc-700">
                                Name
                              </label>
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="glass-input mt-1 !py-1.5"
                              />
                            </div>
                            <div>
                              <label className="block text-xs font-semibold text-zinc-700">
                                Chat ID
                              </label>
                              <input
                                type="text"
                                value={editChatId}
                                onChange={(e) => setEditChatId(e.target.value)}
                                aria-invalid={Boolean(editChatIdErr)}
                                className={`glass-input mt-1 !py-1.5 font-mono ${editChatIdErr ? '!border-rose-300' : ''}`}
                              />
                              {editChatIdErr && (
                                <p className="mt-1 text-[11px] font-medium text-rose-700">
                                  {editChatIdErr}
                                </p>
                              )}
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-zinc-700">
                              Description (optional)
                            </label>
                            <input
                              type="text"
                              value={editDescription}
                              onChange={(e) => setEditDescription(e.target.value)}
                              className="glass-input mt-1 !py-1.5"
                            />
                          </div>
                          <div className="flex flex-wrap items-center gap-5 text-xs">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editIsDefault}
                                onChange={(e) => setEditIsDefault(e.target.checked)}
                              />
                              <span className="font-semibold text-zinc-700">Default</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editIsActive}
                                onChange={(e) => setEditIsActive(e.target.checked)}
                              />
                              <span className="font-semibold text-zinc-700">Active</span>
                            </label>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleSaveEdit(target.id)}
                              disabled={isSavingEdit}
                              className="glass-btn-primary !rounded-lg !px-3 !py-1.5 !text-xs"
                            >
                              {isSavingEdit ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Save className="h-3.5 w-3.5" />
                              )}
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="glass-btn-secondary !rounded-lg !px-3 !py-1.5 !text-xs"
                            >
                              <X className="h-3.5 w-3.5" />
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-zinc-900">
                                  {target.name}
                                </span>
                                <span className="glass-pill max-w-full break-all font-mono">
                                  {target.chatId}
                                </span>
                                {target.isDefault && (
                                  <span className="glass-pill !bg-brand-navy !text-white !border-brand-navy text-[11px]">
                                    Default
                                  </span>
                                )}
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${
                                    target.isActive
                                      ? 'bg-emerald-50/90 text-emerald-700 border-emerald-200'
                                      : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                                  }`}
                                >
                                  {target.isActive ? 'Active' : 'Inactive'}
                                </span>
                              </div>
                              {target.description && (
                                <p className="mt-1 text-xs text-zinc-600">{target.description}</p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => startEditingTarget(target)}
                                className="glass-btn-secondary !rounded-lg !px-2.5 !py-1.5 !text-xs"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                                Edit
                              </button>

                              <button
                                type="button"
                                onClick={() => void handleTestTarget(target)}
                                disabled={isTesting}
                                className="glass-btn-secondary !rounded-lg !px-2.5 !py-1.5 !text-xs"
                              >
                                {isTesting ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Send className="h-3.5 w-3.5" />
                                )}
                                Test
                              </button>

                              {isConfirmingDelete ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteTarget(target.id)}
                                    disabled={deletingId === target.id}
                                    className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
                                  >
                                    {deletingId === target.id ? 'Deleting...' : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="glass-btn-secondary !rounded-lg !px-2 !py-1.5 !text-xs"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(target.id)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200/90 bg-rose-50/75 px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100/80"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>

                          {testResult && (
                            <div
                              className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                                testResult.ok
                                  ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                                  : 'border-rose-200 bg-rose-50/90 text-rose-800'
                              }`}
                            >
                              {testResult.ok ? (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                              ) : (
                                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                              )}
                              <span>
                                {testResult.ok
                                  ? `Delivered (messageId: ${testResult.messageId ?? 'ok'})`
                                  : testResult.error || 'Delivery failed'}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Add Target Group Form */}
            <form
              onSubmit={(e) => void handleCreateTarget(e)}
              className="rounded-xl border border-zinc-200/70 bg-white/50 p-4 space-y-3"
            >
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-zinc-900">
                <Plus className="h-4 w-4 text-zinc-700" />
                Add Target Group
              </h3>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700">
                    Group / Channel Name
                  </label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="e.g. Oxford ESL Teachers Group"
                    className="glass-input mt-1 !py-2"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700">
                    Chat ID (starts with -100... for supergroups/channels)
                  </label>
                  <input
                    type="text"
                    value={newChatId}
                    onChange={(e) => setNewChatId(e.target.value)}
                    placeholder="-1001234567890"
                    aria-invalid={Boolean(newChatIdErr)}
                    className={`glass-input mt-1 !py-2 font-mono ${newChatIdErr ? '!border-rose-300' : ''}`}
                  />
                  {newChatIdErr && (
                    <p className="mt-1 text-[11px] font-medium text-rose-700">{newChatIdErr}</p>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-zinc-700">
                  Description (optional)
                </label>
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Receives assessment reports and quota alerts"
                  className="glass-input mt-1 !py-2"
                />
              </div>

              <div className="flex flex-wrap items-center gap-6 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newIsDefault}
                    onChange={(e) => setNewIsDefault(e.target.checked)}
                    className="h-4 w-4 rounded border-zinc-300 text-zinc-900"
                  />
                  <span className="font-semibold text-zinc-700">Default Target</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newIsActive}
                    onChange={(e) => setNewIsActive(e.target.checked)}
                    className="h-4 w-4 rounded border-zinc-300 text-zinc-900"
                  />
                  <span className="font-semibold text-zinc-700">Active</span>
                </label>
              </div>

              {createTargetError && (
                <div className="text-xs font-medium text-rose-700">{createTargetError}</div>
              )}

              <button
                type="submit"
                disabled={isCreatingTarget}
                className="glass-btn-primary !py-2"
              >
                {isCreatingTarget ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Plus className="h-4 w-4" />
                )}
                Add Target Group
              </button>
            </form>
          </section>

          {/* Section C: Custom Test & BotFather Setup Guide */}
          <section className="grid gap-5 lg:grid-cols-2">
            {/* Quick Custom Test */}
            <div className="glass-panel min-w-0 space-y-4 p-4 sm:p-6">
              <div>
                <h2 className="text-base font-bold text-zinc-900">
                  Section C — Quick Custom Test
                </h2>
                <p className="text-xs text-zinc-500">
                  Send a test HTML message to any Chat ID before saving it as a target.
                </p>
              </div>

              <form onSubmit={(e) => void handleSendCustomTest(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700">Chat ID</label>
                  <input
                    type="text"
                    value={customTestChatId}
                    onChange={(e) => setCustomTestChatId(e.target.value)}
                    placeholder="-1001234567890"
                    aria-invalid={Boolean(customTestChatIdErr)}
                    className={`glass-input mt-1 !py-2 font-mono ${customTestChatIdErr ? '!border-rose-300' : ''}`}
                  />
                  {customTestChatIdErr && (
                    <p className="mt-1 text-[11px] font-medium text-rose-700">
                      {customTestChatIdErr}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-zinc-700">
                    Custom HTML Message (optional)
                  </label>
                  <textarea
                    rows={3}
                    value={customTestMessage}
                    onChange={(e) => setCustomTestMessage(e.target.value)}
                    placeholder="<b>EdumenAI</b> test notification..."
                    className="glass-input mt-1 !py-2"
                  />
                </div>

                {customTestResult && (
                  <div
                    className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                      customTestResult.ok
                        ? 'border-emerald-200 bg-emerald-50/90 text-emerald-800'
                        : 'border-rose-200 bg-rose-50/90 text-rose-800'
                    }`}
                  >
                    {customTestResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0" />
                    )}
                    <span>
                      {customTestResult.ok
                        ? `Test message sent to ${customTestResult.chatId} (messageId: ${customTestResult.messageId ?? 'ok'}).`
                        : customTestResult.error || 'Failed to send test message.'}
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSendingCustomTest || !customTestChatId.trim()}
                  className="glass-btn-secondary !py-2"
                >
                  {isSendingCustomTest ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  Send Test Message
                </button>
              </form>
            </div>

            {/* Collapsible BotFather Setup Guide */}
            <div className="glass-panel min-w-0 self-start overflow-hidden">
              <button
                type="button"
                onClick={() => setShowSetupGuide((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 px-4 py-4 text-left sm:px-6"
              >
                <span className="flex items-center gap-2 text-base font-bold text-zinc-900">
                  <BookOpen className="h-4 w-4 text-zinc-700" />
                  BotFather &amp; Group Chat ID Setup Guide
                </span>
                {showSetupGuide ? (
                  <ChevronUp className="h-4 w-4 text-zinc-500" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-zinc-500" />
                )}
              </button>

              <AnimatePresence initial={false}>
                {showSetupGuide && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={SPRING_GENTLE}
                    className="overflow-hidden"
                  >
                    <ol className="space-y-3 border-t border-zinc-200/70 px-6 py-4 text-sm text-zinc-700 list-decimal list-inside">
                      <li>
                        Message <span className="font-mono font-semibold">@BotFather</span> on
                        Telegram and run <span className="font-mono font-semibold">/newbot</span> to
                        get your Bot Token.
                      </li>
                      <li>
                        Add the new bot to your Teachers/Admin Telegram group and promote it to{' '}
                        <span className="font-semibold">Admin</span> (so it can post PDFs and
                        messages).
                      </li>
                      <li>
                        Send a message in the group and retrieve its{' '}
                        <span className="font-mono font-semibold">chat.id</span> (starts with{' '}
                        <span className="font-mono">-100...</span> for supergroups, via{' '}
                        <span className="font-mono">@RawDataBot</span> or{' '}
                        <span className="font-mono">getUpdates</span>).
                      </li>
                      <li>
                        Save the token &amp; target Chat ID above, then click{' '}
                        <span className="font-semibold">Test</span> to confirm delivery.
                      </li>
                    </ol>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </section>
        </>
      )}
    </PageEntrance>
  );
}
