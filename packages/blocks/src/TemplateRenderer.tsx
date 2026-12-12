'use client';

import type React from 'react';
import { AlertTriangle } from 'lucide-react';
import type { TemplateBlock, TemplateConfig } from '@edumenai/shared';
import { getBlock } from './registry.js';
import type { BlockRuntimeContext } from './types.js';

type RenderItem =
  | {
      kind: 'standalone';
      id: string;
      block: TemplateBlock;
    }
  | {
      kind: 'section';
      id: string;
      title: string;
      blocks: TemplateBlock[];
    };

const COMPREHENSION_STANDALONE_TYPES = new Set(['listening_audio_player', 'action_button']);

function buildRenderItems(
  blocks: readonly TemplateBlock[],
  hoistComprehensionChrome: boolean
): RenderItem[] {
  const sorted = [...blocks].sort((a, b) => a.order - b.order);
  const items: RenderItem[] = [];

  for (const block of sorted) {
    if (hoistComprehensionChrome && COMPREHENSION_STANDALONE_TYPES.has(block.type)) {
      items.push({
        kind: 'standalone',
        id: block.id,
        block
      });
      continue;
    }

    const title = block.section?.trim() || 'General';
    const previous = items[items.length - 1];
    if (previous && previous.kind === 'section' && previous.title === title) {
      previous.blocks.push(block);
    } else {
      items.push({
        kind: 'section',
        id: `${title}-${block.id}`,
        title,
        blocks: [block]
      });
    }
  }

  return items;
}

export function TemplateRenderer({
  template,
  ctx
}: {
  template: TemplateConfig;
  ctx: BlockRuntimeContext;
}): React.ReactElement {
  const hoistComprehensionChrome = Boolean(ctx.isComprehension && !ctx.isPreview);
  const items = buildRenderItems(template.blocks, hoistComprehensionChrome);

  return (
    <div className="space-y-6">
      {items.map((item) => {
        if (item.kind === 'standalone') {
          const definition = getBlock(item.block.type);
          if (!definition) return null;
          const RuntimeComponent = definition.RuntimeComponent;
          return <RuntimeComponent key={item.id} block={item.block} ctx={ctx} />;
        }

        return (
          <section
            key={item.id}
            className="glass-panel p-6 transition-all duration-200 hover:bg-white/85"
          >
            <h2 className="mb-4 border-b border-zinc-900/[0.06] pb-3 text-base font-semibold tracking-tight text-zinc-900">
              {item.title}
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {item.blocks.map((block) => {
                const colSpanClass = block.width === 'half' ? 'md:col-span-1' : 'md:col-span-2';
                const definition = getBlock(block.type);

                if (!definition) {
                  return (
                    <div
                      key={block.id}
                      className={`${colSpanClass} flex items-center gap-2 rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-xs font-medium text-amber-800 backdrop-blur-md`}
                    >
                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                      <span>Unknown block plugin: {block.type}</span>
                    </div>
                  );
                }

                const RuntimeComponent = definition.RuntimeComponent;
                return (
                  <div key={block.id} className={colSpanClass}>
                    <RuntimeComponent block={block} ctx={ctx} />
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
