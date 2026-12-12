'use client';

import React, { useMemo, useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { listBlocks, type BlockDefinition } from '@edumenai/blocks';
import {
  ComprehensionSectionPropsSchema,
  ListeningAudioPlayerPropsSchema
} from '@edumenai/shared';
import {
  AlignLeft,
  BookOpen,
  BookOpenCheck,
  ChevronDown,
  FileText,
  GripVertical,
  Headphones,
  Image as ImageIcon,
  ListChecks,
  Plus,
  ScanText,
  Search,
  Send,
  Sparkles,
  Type,
  Volume2,
  X
} from 'lucide-react';

function renderBlockIcon(iconName: string): React.ReactElement {
  switch (iconName) {
    case 'Type':
      return <Type className="h-4 w-4" />;
    case 'ChevronDown':
      return <ChevronDown className="h-4 w-4" />;
    case 'AlignLeft':
      return <AlignLeft className="h-4 w-4" />;
    case 'FileText':
      return <FileText className="h-4 w-4" />;
    case 'ScanText':
      return <ScanText className="h-4 w-4" />;
    case 'Image':
      return <ImageIcon className="h-4 w-4" />;
    case 'Sparkles':
      return <Sparkles className="h-4 w-4" />;
    case 'Send':
      return <Send className="h-4 w-4" />;
    case 'Headphones':
      return <Headphones className="h-4 w-4" />;
    case 'Volume2':
      return <Volume2 className="h-4 w-4" />;
    case 'BookOpen':
      return <BookOpen className="h-4 w-4" />;
    case 'BookOpenCheck':
      return <BookOpenCheck className="h-4 w-4" />;
    case 'ListChecks':
      return <ListChecks className="h-4 w-4" />;
    default:
      return <Type className="h-4 w-4" />;
  }
}

const FALLBACK_INTERACTIVE_DEFINITIONS: ReadonlyArray<BlockDefinition> = [
  {
    type: 'listening_audio_player',
    name: 'Listening Audio Player',
    description: 'Sticky audio player with extract jump cues and AI transcript extraction.',
    category: 'content',
    icon: 'Headphones',
    defaultWidth: 'full',
    defaultProps: {
      title: 'Listening Recording',
      note: 'Press an extract number to jump directly to that recording section.',
      audioAssetId: null,
      audioUrl: null,
      cues: []
    },
    propsSchema: ListeningAudioPlayerPropsSchema,
    RuntimeComponent: ({ block }) => (
      <div className="rounded-xl border border-zinc-200 bg-white/80 p-3 text-xs text-zinc-700">
        {String(block.props?.title || 'Listening Audio Player')}
      </div>
    )
  },
  {
    type: 'comprehension_section',
    name: 'Comprehension Section',
    description:
      'Split-screen reading passage or listening transcript with MCQ, Pick, Written & Explain questions.',
    category: 'content',
    icon: 'BookOpenCheck',
    defaultWidth: 'full',
    defaultProps: {
      sectionNumber: 1,
      title: 'Text 1',
      name: 'Reading Passage',
      lead: '',
      hideTranscriptUntilMarked: false,
      parts: [
        {
          id: 'part_1',
          intro: '',
          instruction: 'Answer the questions below.',
          paras: [
            {
              number: '01',
              html: 'Enter passage or transcript paragraph text here.'
            }
          ],
          questions: [
            {
              id: 'q01',
              num: '01',
              type: 'written',
              marks: 1,
              stem: 'Write your answer below.',
              boxes: ['q01'],
              boxLabels: [''],
              boxPre: [''],
              perLine: false,
              ms: ['Expected answer'],
              msText: '',
              guide: ''
            }
          ]
        }
      ]
    },
    propsSchema: ComprehensionSectionPropsSchema,
    RuntimeComponent: ({ block }) => (
      <div className="rounded-xl border border-zinc-200 bg-white/80 p-3 text-xs text-zinc-700">
        {String(block.props?.title || 'Comprehension Section')}
      </div>
    )
  }
];

export function getPaletteBlockDefinition(type: string): BlockDefinition | undefined {
  return (
    listBlocks().find((d) => d.type === type) ??
    FALLBACK_INTERACTIVE_DEFINITIONS.find((d) => d.type === type)
  );
}

const CATEGORY_ORDER: ReadonlyArray<{ id: BlockDefinition['category']; title: string }> = [
  { id: 'input', title: 'Input Fields' },
  { id: 'content', title: 'Content & Instructions' },
  { id: 'ai', title: 'AI & OCR Engines' },
  { id: 'action', title: 'Actions' }
];

function DraggablePaletteCard({
  definition,
  onAdd
}: {
  definition: BlockDefinition;
  onAdd: (def: BlockDefinition) => void;
}): React.ReactElement {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `palette:${definition.type}`,
    data: {
      source: 'palette',
      blockType: definition.type
    }
  });

  // Intentionally omit transform on the stationary palette tile: only <DragOverlay> moves.
  return (
    <div
      ref={setNodeRef}
      className={`group rounded-xl border border-white/80 bg-white/75 p-3 shadow-sm backdrop-blur-md transition-[opacity,transform,border-color,background-color,box-shadow] duration-150 hover:border-zinc-300/90 hover:bg-white/95 hover:shadow ${
        isDragging ? 'scale-[0.98] opacity-40 ring-1 ring-zinc-400/50' : ''
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div
          {...listeners}
          {...attributes}
          className="flex min-w-0 flex-1 cursor-grab select-none items-start gap-2.5 active:cursor-grabbing"
          title="Drag onto canvas"
        >
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-zinc-900/10 bg-zinc-900/5 text-zinc-800">
            {renderBlockIcon(definition.icon)}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-xs font-bold text-zinc-900">
                {definition.name}
              </span>
              <GripVertical className="h-3.5 w-3.5 shrink-0 text-zinc-300 transition-colors group-hover:text-zinc-500" />
            </div>
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-zinc-500">
              {definition.description}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onAdd(definition)}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-zinc-200/80 bg-white/85 px-2 py-1 text-[11px] font-semibold text-zinc-800 shadow-sm transition-colors hover:border-brand-navy hover:bg-brand-navy hover:text-white"
          title={`Add ${definition.name}`}
        >
          <Plus className="h-3 w-3" />
          Add
        </button>
      </div>
    </div>
  );
}

export function BlockPalette({
  onAddBlock
}: {
  onAddBlock: (definition: BlockDefinition) => void;
}): React.ReactElement {
  const definitions = useMemo(() => {
    const registered = listBlocks();
    const seen = new Set(registered.map((d) => d.type));
    const extras = FALLBACK_INTERACTIVE_DEFINITIONS.filter((d) => !seen.has(d.type));
    return [...registered, ...extras];
  }, []);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const filteredCategories = useMemo(() => {
    const normalized = searchQuery.trim().toLowerCase();
    return CATEGORY_ORDER.map((cat) => {
      const items = definitions.filter((d) => {
        if (d.category !== cat.id) return false;
        if (!normalized) return true;
        return (
          d.name.toLowerCase().includes(normalized) ||
          d.description.toLowerCase().includes(normalized) ||
          d.type.toLowerCase().includes(normalized) ||
          cat.title.toLowerCase().includes(normalized)
        );
      });
      return { ...cat, items };
    }).filter((cat) => cat.items.length > 0);
  }, [definitions, searchQuery]);

  return (
    <aside className="glass-panel space-y-4 rounded-2xl p-4">
      <div className="space-y-3 border-b border-zinc-200/70 pb-3">
        <div>
          <h2 className="text-sm font-bold tracking-tight text-zinc-900">Lego Block Palette</h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Drag a block onto the canvas or click Add.
          </p>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                setSearchQuery('');
              }
            }}
            placeholder="Search blocks..."
            aria-label="Search blocks"
            className="glass-input w-full !py-1.5 !pl-8 !pr-7 !text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear block search"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-zinc-400 transition-colors hover:bg-zinc-200/70 hover:text-zinc-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="space-y-4">
        {filteredCategories.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200/90 bg-white/50 px-3 py-6 text-center">
            <p className="text-xs font-medium text-zinc-500">
              No blocks match &ldquo;{searchQuery.trim()}&rdquo;
            </p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="mt-2 text-[11px] font-semibold text-zinc-800 underline underline-offset-2 hover:text-zinc-950"
            >
              Clear search
            </button>
          </div>
        ) : (
          filteredCategories.map((cat) => (
            <div key={cat.id} className="space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                {cat.title}
              </h3>
              <div className="space-y-2">
                {cat.items.map((def) => (
                  <DraggablePaletteCard key={def.type} definition={def} onAdd={onAddBlock} />
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </aside>
  );
}
