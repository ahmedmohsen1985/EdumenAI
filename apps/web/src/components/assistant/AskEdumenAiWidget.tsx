'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import type {
  AssistantChatMessage,
  AssistantProfilePublic,
  AssistantPublicConfig
} from '@edumenai/shared';
import {
  AlertCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  RotateCcw,
  Send,
  Sparkles,
  X
} from 'lucide-react';
import { ApiError } from '../../lib/api';
import { fetchAssistantPublicConfig, sendAssistantChat } from '../../lib/assistant-api';
import { useAuth } from '../auth/AuthProvider';
import { SPRING_SNAPPY } from '../ui/MotionPrimitives';
import { AssistantMessageFormatter } from './AssistantMessageFormatter';

interface UiChatMessage extends AssistantChatMessage {
  id: string;
  timestamp: string;
}

const AUTH_HIDDEN_PREFIXES = ['/login', '/register', '/forgot-password', '/reset-password'];
const MAX_CHAT_INPUT_CHARS = 4000;

function clampHistoryContent(content: string): string {
  const trimmed = content.trim();
  if (trimmed.length <= MAX_CHAT_INPUT_CHARS) return trimmed;
  return `${trimmed.slice(0, MAX_CHAT_INPUT_CHARS - 3).trimEnd()}...`;
}

function isHiddenRoute(pathname: string | null): boolean {
  if (!pathname) return true;
  // Strictly hide during active exams, Co-Teacher sessions, paper grading, exercise runners, builders, and auth flows
  if (pathname.startsWith('/exercises/')) return true;
  if (pathname.startsWith('/co-teacher/session/')) return true;
  if (pathname.includes('/builder')) return true;
  return AUTH_HIDDEN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

function formatNowTime(): string {
  return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function getSessionKey(userId: string, profileSlug: string): string {
  return `edumenai_ask_chat:${userId}:${profileSlug}`;
}

function readSkillParamFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('skill');
  return raw ? raw.trim().toUpperCase() : null;
}

export function AskEdumenAiWidget(): React.ReactElement | null {
  const pathname = usePathname();
  const { user, isLoading: authLoading, enforceCredits, refreshAuth } = useAuth();

  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [config, setConfig] = useState<AssistantPublicConfig | null>(null);
  const [activeSlug, setActiveSlug] = useState<string>('');
  const [userPickedTab, setUserPickedTab] = useState<boolean>(false);
  const [messages, setMessages] = useState<UiChatMessage[]>([]);
  const [input, setInput] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const hiddenByRoute = useMemo(() => isHiddenRoute(pathname), [pathname]);
  const isEligibleUser = Boolean(user && user.accountStatus === 'ACTIVE');

  const profiles = useMemo<AssistantProfilePublic[]>(
    () => config?.profiles ?? [],
    [config?.profiles]
  );

  const activeProfile = useMemo<AssistantProfilePublic | null>(() => {
    if (profiles.length === 0) return null;
    return (
      profiles.find((p) => p.slug === activeSlug) ??
      profiles.find((p) => p.isDefault) ??
      profiles[0]
    );
  }, [profiles, activeSlug]);

  // Close drawer immediately if user navigates into an exam/exercise page
  useEffect(() => {
    if (hiddenByRoute && isOpen) {
      setIsOpen(false);
    }
  }, [hiddenByRoute, isOpen]);

  // Load public assistant config + enabled profiles once eligible
  useEffect(() => {
    if (!isEligibleUser || hiddenByRoute) return;
    let active = true;
    fetchAssistantPublicConfig()
      .then((cfg) => {
        if (!active) return;
        setConfig(cfg);
        if (cfg.profiles.length > 0) {
          setActiveSlug((prev) => {
            if (prev && cfg.profiles.some((p) => p.slug === prev)) return prev;
            const defaultProfile = cfg.profiles.find((p) => p.isDefault) ?? cfg.profiles[0];
            return defaultProfile.slug;
          });
        }
      })
      .catch(() => {
        // Non-blocking: widget stays hidden if config cannot be fetched
      });
    return () => {
      active = false;
    };
  }, [isEligibleUser, hiddenByRoute]);

  // Smart auto-selection when student navigates to /exercises?skill=READING etc. (unless user manually picked a tab)
  useEffect(() => {
    if (userPickedTab || profiles.length <= 1) return;
    const urlSkill = readSkillParamFromUrl();
    if (!urlSkill) return;
    const matched = profiles.find((p) => p.skill === urlSkill);
    if (matched && matched.slug !== activeSlug) {
      setActiveSlug(matched.slug);
    }
  }, [pathname, profiles, activeSlug, userPickedTab]);

  // Hydrate session messages from sessionStorage per user + active profile
  useEffect(() => {
    if (!user?.id || !activeProfile?.slug || typeof window === 'undefined') {
      setMessages([]);
      return;
    }
    try {
      const raw = window.sessionStorage.getItem(getSessionKey(user.id, activeProfile.slug));
      if (!raw) {
        setMessages([]);
        return;
      }
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const valid = parsed.filter(
          (item): item is UiChatMessage =>
            Boolean(item) &&
            typeof item === 'object' &&
            ((item as UiChatMessage).role === 'user' ||
              (item as UiChatMessage).role === 'assistant') &&
            typeof (item as UiChatMessage).content === 'string' &&
            typeof (item as UiChatMessage).id === 'string'
        );
        setMessages(valid);
      } else {
        setMessages([]);
      }
    } catch {
      setMessages([]);
    }
  }, [user?.id, activeProfile?.slug]);

  // Persist session messages in sessionStorage per user + active profile
  useEffect(() => {
    if (!user?.id || !activeProfile?.slug || typeof window === 'undefined') return;
    try {
      window.sessionStorage.setItem(
        getSessionKey(user.id, activeProfile.slug),
        JSON.stringify(messages)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [messages, user?.id, activeProfile?.slug]);

  // Auto-scroll to bottom on new messages or open
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, isSending, isOpen, activeProfile?.slug]);

  const adjustTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, []);

  const handleSelectProfile = useCallback(
    (slug: string) => {
      if (isSending || slug === activeSlug) return;
      setUserPickedTab(true);
      setErrorMsg(null);
      setActiveSlug(slug);
    },
    [isSending, activeSlug]
  );

  const handleSend = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? input).trim();
      if (!text || isSending || !user || !activeProfile) return;

      if (text.length > MAX_CHAT_INPUT_CHARS) {
        setErrorMsg(
          `Your question is too long (${text.length.toLocaleString()} characters). Please keep each message under ${MAX_CHAT_INPUT_CHARS.toLocaleString()} characters.`
        );
        return;
      }

      setErrorMsg(null);
      const userTurn: UiChatMessage = {
        id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'user',
        content: text,
        timestamp: formatNowTime()
      };

      const priorMessages = messages;
      const nextMessages = [...priorMessages, userTurn];
      setMessages(nextMessages);
      if (!overrideText) {
        setInput('');
      }
      if (textareaRef.current) {
        textareaRef.current.style.height = 'auto';
      }
      setIsSending(true);

      try {
        const maxWindow = config?.maxHistoryMessages ?? 16;
        const payloadMessages: AssistantChatMessage[] = nextMessages
          .slice(-maxWindow)
          .map((m) => ({ role: m.role, content: clampHistoryContent(m.content) }))
          .filter((m) => m.content.length > 0);

        const res = await sendAssistantChat({
          profileSlug: activeProfile.slug,
          messages: payloadMessages
        });

        const assistantTurn: UiChatMessage = {
          id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          role: 'assistant',
          content: res.reply,
          timestamp: formatNowTime()
        };
        setMessages((prev) => [...prev, assistantTurn]);
        void refreshAuth();
      } catch (err) {
        // Roll back failed user bubble so dead turns do not pile up in chat history
        setMessages(priorMessages);
        if (!overrideText) {
          setInput(text);
        }

        if (err instanceof ApiError) {
          if (err.status === 402 || err.code === 'INSUFFICIENT_CREDITS') {
            setErrorMsg(
              'You do not have enough credits to send a message right now. Please top up your credits or contact your instructor.'
            );
          } else if (err.status === 400 || err.code === 'VALIDATION_ERROR') {
            setErrorMsg(
              'Your message could not be sent because it exceeded the allowed format or length. Please shorten your message or clear the chat and try again.'
            );
          } else {
            setErrorMsg(err.message);
          }
        } else {
          setErrorMsg('Something went wrong while connecting to Ask EdumenAI. Please try again.');
        }
      } finally {
        setIsSending(false);
        setTimeout(() => textareaRef.current?.focus(), 50);
      }
    },
    [input, isSending, user, activeProfile, messages, config?.maxHistoryMessages, refreshAuth]
  );

  const handleClearChat = useCallback(() => {
    setMessages([]);
    setErrorMsg(null);
    if (user?.id && activeProfile?.slug && typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(getSessionKey(user.id, activeProfile.slug));
      } catch {
        // ignore
      }
    }
  }, [user?.id, activeProfile?.slug]);

  if (authLoading || !isEligibleUser || hiddenByRoute || !config || !activeProfile) {
    return null;
  }
  if (!config.isEnabled && user?.role !== 'ADMIN') {
    return null;
  }

  const outOfCredits =
    user?.role !== 'ADMIN' && enforceCredits && (user?.creditBalance ?? 0) <= 0;

  return (
    <div className="print:hidden">
      {/* Floating Launcher Button */}
      <AnimatePresence>
        {!isOpen && (
          <motion.button
            type="button"
            initial={{ opacity: 0, scale: 0.9, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 12 }}
            transition={SPRING_SNAPPY}
            onClick={() => setIsOpen(true)}
            aria-label="Open Ask EdumenAI Assistant"
            className="glass-btn-primary fixed bottom-4 right-4 z-40 !rounded-full !px-4 !py-2.5 shadow-glass-lg sm:bottom-5 sm:right-5 sm:!py-3"
          >
            <Sparkles className="h-4 w-4 text-brand-goldLight" />
            <span className="text-sm font-semibold">Ask EdumenAI</span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* Floating Chat Drawer / Panel */}
      <AnimatePresence>
        {isOpen && (
          <motion.section
            role="dialog"
            aria-label={activeProfile.title}
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.97 }}
            transition={SPRING_SNAPPY}
            className={`glass-panel-strong fixed inset-x-3 bottom-3 z-50 flex flex-col overflow-hidden transition-[width,height] duration-200 sm:inset-x-auto sm:bottom-5 sm:right-5 ${
              isExpanded
                ? 'h-[min(85dvh,780px)] sm:h-[min(86vh,780px)] sm:w-[min(94vw,660px)]'
                : 'h-[min(82dvh,660px)] sm:h-[min(82vh,660px)] sm:w-[min(94vw,450px)]'
            }`}
          >
            {/* Header */}
            <header className="border-b border-zinc-200/80 bg-white/85 px-4 py-3 backdrop-blur-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-navy text-brand-goldLight ring-1 ring-brand-gold/30 shadow-sm">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-sm font-bold tracking-tight text-brand-navy">
                        {activeProfile.title}
                      </h2>
                      {!config.isEnabled && user?.role === 'ADMIN' && (
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                          Admin Preview
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[11px] text-zinc-500">{activeProfile.subtitle}</p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {messages.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearChat}
                      disabled={isSending}
                      title="New chat"
                      aria-label="Start new chat"
                      className="glass-btn-secondary h-8 w-8 !rounded-lg !p-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsExpanded((prev) => !prev)}
                    title={isExpanded ? 'Compact view' : 'Expand view'}
                    aria-label={isExpanded ? 'Compact view' : 'Expand view'}
                    className="glass-btn-secondary hidden h-8 w-8 !rounded-lg !p-0 sm:inline-flex"
                  >
                    {isExpanded ? (
                      <Minimize2 className="h-3.5 w-3.5" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsOpen(false)}
                    title="Close"
                    aria-label="Close Ask EdumenAI"
                    className="glass-btn-secondary h-8 w-8 !rounded-lg !p-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Dynamic Assistant Profile Switcher Pills */}
              {profiles.length > 1 && (
                <div
                  role="tablist"
                  aria-label="Select Ask EdumenAI Assistant"
                  className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5"
                >
                  {profiles.map((profile) => {
                    const isSelected = profile.slug === activeProfile.slug;
                    return (
                      <button
                        key={profile.id}
                        type="button"
                        role="tab"
                        aria-selected={isSelected}
                        disabled={isSending}
                        onClick={() => handleSelectProfile(profile.slug)}
                        className={`shrink-0 rounded-full px-3 py-1 text-[11.5px] font-semibold transition-all ${
                          isSelected
                            ? 'bg-brand-navy text-white ring-1 ring-brand-gold/30 shadow-sm'
                            : 'border border-zinc-200/90 bg-white/80 text-zinc-600 hover:border-brand-gold/50 hover:text-brand-navy'
                        }`}
                      >
                        {profile.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </header>

            {/* Scope Notice Strip */}
            {activeProfile.scopeNotice && (
              <div className="flex items-center gap-2 border-b border-zinc-200/70 bg-zinc-50/90 px-4 py-2 text-[11.5px] text-zinc-600">
                <span className="shrink-0 rounded bg-brand-navy px-1.5 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-white">
                  Scope
                </span>
                <p className="line-clamp-2 leading-snug">{activeProfile.scopeNotice}</p>
              </div>
            )}

            {/* Messages Area (Full-Width Stacked) */}
            <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
              {/* Welcome Card */}
              <div className="rounded-2xl border border-zinc-200/80 bg-white/90 p-3.5 shadow-sm">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-zinc-500">
                  <MessageSquare className="h-3.5 w-3.5 text-zinc-700" />
                  <span>{activeProfile.name} Assistant</span>
                </div>
                <AssistantMessageFormatter
                  content={activeProfile.welcomeMessage}
                  highlightTags={activeProfile.highlightTags}
                />

                {messages.length === 0 && activeProfile.quickQuestions.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5 border-t border-zinc-100 pt-3">
                    {activeProfile.quickQuestions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        disabled={isSending || outOfCredits}
                        onClick={() => void handleSend(q)}
                        className="rounded-full border border-zinc-200/90 bg-zinc-50/90 px-3 py-1.5 text-left text-[11.5px] font-medium text-zinc-700 transition-colors hover:border-brand-navy hover:bg-brand-navy hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Conversation Turns */}
              {messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={
                        isUser
                          ? 'max-w-[88%] break-words rounded-2xl rounded-tr-sm bg-brand-navy px-3.5 py-2.5 text-[13.5px] leading-relaxed text-white shadow-sm'
                          : 'w-full min-w-0 break-words rounded-2xl rounded-tl-sm border border-zinc-200/80 bg-white/95 px-4 py-3 shadow-sm'
                      }
                    >
                      {isUser ? (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      ) : (
                        <AssistantMessageFormatter
                          content={msg.content}
                          highlightTags={activeProfile.highlightTags}
                        />
                      )}
                    </div>
                    <span className="mt-1 px-1 text-[10px] text-zinc-400">{msg.timestamp}</span>
                  </div>
                );
              })}

              {/* Typing Indicator */}
              {isSending && (
                <div className="flex items-start">
                  <div className="inline-flex items-center gap-1.5 rounded-2xl rounded-tl-sm border border-zinc-200/80 bg-white/90 px-4 py-3 shadow-sm">
                    <span className="h-2 w-2 animate-bounce rounded-full bg-zinc-400 [animation-delay:-0.2s]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-zinc-500 [animation-delay:-0.1s]" />
                    <span className="h-2 w-2 animate-bounce rounded-full bg-zinc-700" />
                  </div>
                </div>
              )}

              {/* Inline Error */}
              {errorMsg && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2.5 text-xs text-rose-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <p className="leading-relaxed">{errorMsg}</p>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div className="border-t border-zinc-200/80 bg-white/85 px-4 py-3 backdrop-blur-xl">
              {outOfCredits ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs font-medium text-amber-900">
                  Your credit balance is 0. Top up credits or contact your instructor to continue
                  chatting with Ask EdumenAI.
                </div>
              ) : (
                <div className="flex items-end gap-2">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    maxLength={MAX_CHAT_INPUT_CHARS}
                    value={input}
                    disabled={isSending}
                    onChange={(e) => {
                      setInput(e.target.value);
                      adjustTextareaHeight();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    placeholder={`Ask about ${activeProfile.name}...`}
                    className="glass-input max-h-[120px] min-h-[42px] flex-1 resize-none !py-2.5 !text-sm"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSend()}
                    disabled={isSending || !input.trim()}
                    aria-label="Send message"
                    className="glass-btn-primary h-[42px] w-[42px] shrink-0 !rounded-xl !p-0"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-zinc-500">
                <span>Session-only chat · Not saved to database</span>
                <div className="flex items-center gap-2.5">
                  {input.length > 3200 && (
                    <span
                      className={`tabular-nums font-medium ${
                        input.length >= MAX_CHAT_INPUT_CHARS ? 'text-rose-600' : 'text-amber-700'
                      }`}
                    >
                      {input.length.toLocaleString()}/{MAX_CHAT_INPUT_CHARS.toLocaleString()}
                    </span>
                  )}
                  {user && user.role !== 'ADMIN' && (
                    <span className="font-medium text-zinc-700">
                      Credits: <strong>{user.creditBalance}</strong>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
