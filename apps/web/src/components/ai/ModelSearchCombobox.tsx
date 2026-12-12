'use client';

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OpenRouterModelInfo } from '@edumenai/shared';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Coins,
  Eye,
  FileJson,
  Loader2,
  RefreshCw,
  Search,
  Sparkles,
  X
} from 'lucide-react';

export type ModelSearchCapability = 'vision' | 'evaluation' | 'all';

export interface ModelSearchComboboxProps {
  value: string | null;
  onChange: (modelId: string | null, selectedModel?: OpenRouterModelInfo | null) => void;
  fetchModels: (params: {
    query: string;
    capability: ModelSearchCapability;
    refresh: boolean;
  }) => Promise<OpenRouterModelInfo[]>;
  capability?: ModelSearchCapability;
  allowCustomInput?: boolean;
  placeholder?: string;
  disabled?: boolean;
  compact?: boolean;
  clearLabel?: string;
  id?: string;
  ariaLabel?: string;
}

function formatPricePerMillion(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '$0';
  if (price < 0.01) return `$${price.toFixed(4)}`;
  if (price < 1) return `$${price.toFixed(3)}`;
  return `$${price.toFixed(2)}`;
}

function formatContextWindow(tokens: number | null): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) {
    const millions = tokens / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M ctx`;
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}k ctx`;
  }
  return `${tokens} ctx`;
}

function findTargetModelIndex(
  list: OpenRouterModelInfo[],
  selectedValue: string | null
): number {
  if (list.length === 0) return -1;
  const raw = (selectedValue ?? '').trim().toLowerCase();
  if (!raw) return 0;

  const exactIdx = list.findIndex((m) => m.id.toLowerCase() === raw);
  if (exactIdx >= 0) return exactIdx;

  const slashIdx = raw.indexOf('/');
  const familyPrefix = slashIdx > 0 ? raw.slice(0, slashIdx + 1) : '';
  const modelTail = slashIdx > 0 ? raw.slice(slashIdx + 1) : raw;
  const parts = modelTail.split(/[-_:]/).filter(Boolean);

  // Try matching longest leading stem within the same family (e.g. anthropic/claude-opus-*)
  for (let len = parts.length; len >= 1; len--) {
    const stem = `${familyPrefix}${parts.slice(0, len).join('-')}`;
    const stemIdx = list.findIndex((m) => m.id.toLowerCase().startsWith(stem));
    if (stemIdx >= 0) return stemIdx;
  }

  if (familyPrefix) {
    const familyIdx = list.findIndex((m) => m.id.toLowerCase().startsWith(familyPrefix));
    if (familyIdx >= 0) return familyIdx;
  }

  return 0;
}

function centerElementInContainer(container: HTMLElement, item: HTMLElement): void {
  const containerRect = container.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  const offsetInside = itemRect.top - containerRect.top + container.scrollTop;
  const targetScroll = offsetInside - (container.clientHeight - item.offsetHeight) / 2;
  container.scrollTop = Math.max(0, targetScroll);
}

function keepElementVisibleInContainer(container: HTMLElement, item: HTMLElement): void {
  const containerRect = container.getBoundingClientRect();
  const itemRect = item.getBoundingClientRect();
  const topRel = itemRect.top - containerRect.top;
  const bottomRel = itemRect.bottom - containerRect.top;
  if (topRel < 0) {
    container.scrollTop = Math.max(0, container.scrollTop + topRel - 6);
  } else if (bottomRel > container.clientHeight) {
    container.scrollTop = container.scrollTop + (bottomRel - container.clientHeight) + 6;
  }
}

export function ModelSearchCombobox({
  value,
  onChange,
  fetchModels,
  capability = 'all',
  allowCustomInput = false,
  placeholder = 'Search OpenRouter models...',
  disabled = false,
  compact = false,
  clearLabel = 'Clear selection',
  id,
  ariaLabel
}: ModelSearchComboboxProps): React.ReactElement {
  const generatedId = useId();
  const listboxId = `${id ?? generatedId}-listbox`;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const listboxRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestCounterRef = useRef<number>(0);
  const shouldCenterScrollRef = useRef<boolean>(false);

  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [popoverStyle, setPopoverStyle] = useState<{
    top?: number;
    bottom?: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const [inputText, setInputText] = useState<string>(value ?? '');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [models, setModels] = useState<OpenRouterModelInfo[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);

  const updatePosition = useCallback(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;

    if (spaceBelow < 240 && spaceAbove > spaceBelow) {
      setPopoverStyle({
        bottom: window.innerHeight - rect.top + 6,
        left: rect.left,
        width: rect.width,
        maxHeight: Math.min(340, Math.max(160, spaceAbove - 12))
      });
    } else {
      setPopoverStyle({
        top: rect.bottom + 6,
        left: rect.left,
        width: rect.width,
        maxHeight: Math.min(340, Math.max(160, spaceBelow - 12))
      });
    }
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) {
      setPopoverStyle(null);
      return;
    }
    updatePosition();
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
    };
  }, [isOpen, updatePosition]);

  // Keep visible input synced when external value changes while closed (or in custom mode)
  useEffect(() => {
    if (!isOpen || allowCustomInput) {
      setInputText(value ?? '');
    }
  }, [value, isOpen, allowCustomInput]);

  // Close dropdown on click outside
  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node;
      const inInput = containerRef.current?.contains(target) ?? false;
      const inDropdown = dropdownRef.current?.contains(target) ?? false;
      if (!inInput && !inDropdown) {
        setIsOpen(false);
        if (!allowCustomInput) {
          setInputText(value ?? '');
        }
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [isOpen, allowCustomInput, value]);

  const executeFetch = useCallback(
    async (query: string, refresh: boolean) => {
      const reqId = ++requestCounterRef.current;
      if (refresh) {
        setIsRefreshing(true);
      } else {
        setIsLoading(true);
      }
      setError(null);

      try {
        const list = await fetchModels({ query, capability, refresh });
        if (requestCounterRef.current !== reqId) return;
        setModels(list);
        if (!query.trim() && value) {
          setHighlightedIndex(findTargetModelIndex(list, value));
        } else {
          setHighlightedIndex(list.length > 0 ? 0 : -1);
        }
      } catch (err: unknown) {
        if (requestCounterRef.current !== reqId) return;
        setError(err instanceof Error ? err.message : 'Failed to load model catalog.');
      } finally {
        if (requestCounterRef.current === reqId) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [fetchModels, capability, value]
  );

  // Fetch catalog when dropdown opens or search query changes (instant when opening with empty query)
  useEffect(() => {
    if (!isOpen) return;
    if (!searchQuery.trim()) {
      void executeFetch('', false);
      return;
    }
    const timer = window.setTimeout(() => {
      void executeFetch(searchQuery, false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [isOpen, searchQuery, executeFetch]);

  // Center the selected / family-matched model on open after popover & list render
  useLayoutEffect(() => {
    if (!isOpen || !popoverStyle || models.length === 0 || highlightedIndex < 0) return;
    if (!shouldCenterScrollRef.current) return;
    const container = listboxRef.current;
    const item = optionRefs.current.get(highlightedIndex);
    if (container && item) {
      centerElementInContainer(container, item);
      shouldCenterScrollRef.current = false;
    }
  }, [isOpen, popoverStyle, models, highlightedIndex]);

  const handleOpen = (): void => {
    if (disabled) return;
    if (!isOpen) {
      shouldCenterScrollRef.current = true;
      setIsOpen(true);
      setSearchQuery('');
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
    const nextText = e.target.value;
    shouldCenterScrollRef.current = false;
    setInputText(nextText);
    setSearchQuery(nextText);
    if (!isOpen) {
      setIsOpen(true);
    }
    if (allowCustomInput) {
      onChange(nextText.trim() ? nextText : null, null);
    }
  };

  const handleSelectModel = (model: OpenRouterModelInfo): void => {
    setInputText(model.id);
    setSearchQuery('');
    setIsOpen(false);
    onChange(model.id, model);
  };

  const handleClear = (): void => {
    setInputText('');
    setSearchQuery('');
    onChange(null, null);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (disabled) return;
    if (e.key === 'Escape') {
      setIsOpen(false);
      if (!allowCustomInput) {
        setInputText(value ?? '');
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        handleOpen();
        return;
      }
      setHighlightedIndex((prev) => {
        if (models.length === 0) return -1;
        const next = prev < models.length - 1 ? prev + 1 : 0;
        const container = listboxRef.current;
        const item = optionRefs.current.get(next);
        if (container && item) keepElementVisibleInContainer(container, item);
        return next;
      });
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) return;
      setHighlightedIndex((prev) => {
        if (models.length === 0) return -1;
        const next = prev > 0 ? prev - 1 : models.length - 1;
        const container = listboxRef.current;
        const item = optionRefs.current.get(next);
        if (container && item) keepElementVisibleInContainer(container, item);
        return next;
      });
      return;
    }
    if (e.key === 'Enter' && isOpen) {
      if (highlightedIndex >= 0 && highlightedIndex < models.length) {
        e.preventDefault();
        const picked = models[highlightedIndex];
        if (picked) {
          handleSelectModel(picked);
        }
      } else if (allowCustomInput) {
        setIsOpen(false);
      }
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          className={`pointer-events-none absolute left-3 text-zinc-400 ${
            compact ? 'h-3.5 w-3.5' : 'h-4 w-4'
          }`}
        />
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          disabled={disabled}
          value={inputText}
          onFocus={handleOpen}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={`glass-input w-full ${
            compact ? '!py-1.5 !pl-8 !pr-14 !text-xs' : '!py-2 !pl-9 !pr-16 !text-sm'
          } disabled:cursor-not-allowed disabled:opacity-60`}
        />

        <div className="absolute right-1.5 flex items-center gap-0.5">
          {(value || inputText) && !disabled && (
            <button
              type="button"
              onClick={handleClear}
              aria-label={clearLabel}
              title={clearLabel}
              className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-900/[0.06] hover:text-zinc-800"
            >
              <X className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            aria-label={isOpen ? 'Close model catalog' : 'Open model catalog'}
            onClick={() => {
              if (isOpen) {
                setIsOpen(false);
                if (!allowCustomInput) setInputText(value ?? '');
              } else {
                handleOpen();
                inputRef.current?.focus();
              }
            }}
            className="rounded-lg p-1 text-zinc-400 transition-colors hover:bg-zinc-900/[0.06] hover:text-zinc-800 disabled:opacity-40"
          >
            <ChevronDown
              className={`${compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} transition-transform duration-150 ${
                isOpen ? 'rotate-180' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen &&
        popoverStyle &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={dropdownRef}
            style={{
              position: 'fixed',
              left: popoverStyle.left,
              width: popoverStyle.width,
              top: popoverStyle.top,
              bottom: popoverStyle.bottom,
              zIndex: 9999
            }}
            className="overflow-hidden rounded-2xl border border-white/95 bg-white/95 shadow-glass-lg ring-1 ring-zinc-900/[0.08] backdrop-blur-2xl"
          >
            {/* Popover Header */}
            <div className="flex items-center justify-between gap-2 border-b border-zinc-200/70 bg-zinc-50/75 px-3 py-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-zinc-600">
                <Sparkles className="h-3 w-3 text-zinc-500" />
                <span>
                  OpenRouter Catalog
                  {capability === 'vision'
                    ? ' · Vision'
                    : capability === 'evaluation'
                      ? ' · Structured JSON'
                      : ''}
                </span>
                {!isLoading && !error && (
                  <span className="rounded-full bg-zinc-200/70 px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-zinc-700">
                    {models.length}
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={() => void executeFetch(searchQuery, true)}
                disabled={isRefreshing || isLoading}
                className="inline-flex items-center gap-1 rounded-lg border border-zinc-200/80 bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-zinc-700 transition-colors hover:border-zinc-300 hover:bg-white disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`}
                />
                Refresh Catalog
              </button>
            </div>

            {/* Missing exact saved ID hint */}
            {!isLoading &&
              !error &&
              !searchQuery.trim() &&
              value &&
              models.length > 0 &&
              !models.some((m) => m.id.toLowerCase() === value.trim().toLowerCase()) && (
                <div className="border-b border-amber-200/70 bg-amber-50/85 px-3 py-1.5 text-[11px] text-amber-900">
                  Saved ID <code className="font-mono font-semibold">{value}</code> is not in the
                  live catalog — positioned at its provider family below.
                </div>
              )}

            {/* Options List */}
            <div
              ref={listboxRef}
              id={listboxId}
              role="listbox"
              style={{ maxHeight: Math.max(140, popoverStyle.maxHeight - 44) }}
              className="overflow-y-auto p-1.5"
            >
            {isLoading && models.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin text-zinc-600" />
                <span>Searching live model catalog...</span>
              </div>
            ) : error ? (
              <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50/90 px-3 py-2.5 text-xs text-rose-800">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            ) : models.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-zinc-500">
                <p className="font-medium text-zinc-700">No matching catalog models found.</p>
                {allowCustomInput && inputText.trim() && (
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Press Enter or click outside to keep custom model{' '}
                    <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-zinc-800">
                      {inputText.trim()}
                    </code>
                    .
                  </p>
                )}
              </div>
            ) : (
              models.map((model, idx) => {
                const isSelected = Boolean(
                  value && value.trim().toLowerCase() === model.id.toLowerCase()
                );
                const isHighlighted = idx === highlightedIndex;
                const ctxLabel = formatContextWindow(model.contextLength);

                return (
                  <button
                    key={model.id}
                    ref={(el) => {
                      if (el) {
                        optionRefs.current.set(idx, el);
                      } else {
                        optionRefs.current.delete(idx);
                      }
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightedIndex(idx)}
                    onClick={() => handleSelectModel(model)}
                    className={`flex w-full flex-col gap-1 rounded-xl px-2.5 py-2 text-left transition-colors ${
                      isSelected
                        ? isHighlighted
                          ? 'bg-brand-navy text-white ring-2 ring-zinc-900/25'
                          : 'bg-brand-navy text-white'
                        : isHighlighted
                          ? 'bg-zinc-900/[0.08] text-zinc-950 ring-1 ring-zinc-900/15'
                          : 'text-zinc-900 hover:bg-zinc-900/[0.04]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-bold">{model.name}</span>
                          {isSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </div>
                        <div
                          className={`truncate font-mono text-[10px] ${
                            isSelected ? 'text-zinc-300' : 'text-zinc-500'
                          }`}
                        >
                          {model.id}
                        </div>
                      </div>

                      <span
                        className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                          isSelected
                            ? 'border-white/25 bg-white/15 text-white'
                            : 'border-emerald-200/90 bg-emerald-50/90 text-emerald-800'
                        }`}
                      >
                        <Coins className="h-2.5 w-2.5" />
                        Est. ~{model.estimatedCreditsPerEval} cr/eval
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      {model.supportsVision && (
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                            isSelected
                              ? 'border-white/20 bg-white/10 text-zinc-100'
                              : 'border-zinc-200/80 bg-zinc-100/80 text-zinc-700'
                          }`}
                        >
                          <Eye className="h-2.5 w-2.5" />
                          Vision
                        </span>
                      )}
                      {model.supportsStructuredOutputs && (
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                            isSelected
                              ? 'border-white/20 bg-white/10 text-zinc-100'
                              : 'border-zinc-200/80 bg-zinc-100/80 text-zinc-700'
                          }`}
                        >
                          <FileJson className="h-2.5 w-2.5" />
                          JSON
                        </span>
                      )}
                      {ctxLabel && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                            isSelected
                              ? 'border-white/20 bg-white/10 text-zinc-200'
                              : 'border-zinc-200/70 bg-white/80 text-zinc-600'
                          }`}
                        >
                          {ctxLabel}
                        </span>
                      )}
                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                          isSelected
                            ? 'border-white/20 bg-white/10 text-zinc-200'
                            : 'border-zinc-200/70 bg-white/80 text-zinc-600'
                        }`}
                      >
                        In {formatPricePerMillion(model.inputPricePerMillion)} · Out{' '}
                        {formatPricePerMillion(model.outputPricePerMillion)} /1M
                      </span>
                      {model.pricingSource === 'override' && (
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                            isSelected
                              ? 'border-amber-300/40 bg-amber-400/20 text-amber-100'
                              : 'border-amber-200 bg-amber-50 text-amber-800'
                          }`}
                        >
                          Custom Rate
                        </span>
                      )}
                      {model.isBlocked && (
                        <span className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                          Blocked
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
