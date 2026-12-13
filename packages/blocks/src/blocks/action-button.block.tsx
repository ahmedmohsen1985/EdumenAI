'use client';

import type React from 'react';
import { Loader2, Send } from 'lucide-react';
import { z } from 'zod';
import type { TemplateBlock } from '@edumenai/shared';
import type { BlockDefinition, BlockRuntimeContext } from '../types.js';

const ActionButtonPropsSchema = z
  .object({
    variant: z.enum(['primary', 'secondary']).optional(),
    action: z.string().optional(),
    loadingLabel: z.string().optional(),
    sticky: z.boolean().optional()
  })
  .default({});

function ActionButtonBlockRuntime({
  block,
  ctx
}: {
  block: TemplateBlock;
  ctx: BlockRuntimeContext;
}): React.ReactElement | null {
  const parsedProps = ActionButtonPropsSchema.safeParse(block.props ?? {});
  const props = parsedProps.success ? parsedProps.data : {};
  const variant = props.variant ?? 'primary';
  const variantClasses =
    variant === 'secondary'
      ? 'glass-btn-secondary'
      : 'glass-btn-primary';

  if (ctx.isComprehension) {
    if (ctx.interactiveState) {
      return null;
    }

    const isSticky = props.sticky ?? true;
    const progress = ctx.interactiveProgress ?? { done: 0, total: 0, missingNums: [] };
    const label = block.label || 'Submit Answers for Marking';
    const loadingLabel = props.loadingLabel || 'Marking Answers...';

    if (ctx.isPreview) {
      return (
        <div className="glass-panel flex flex-wrap items-center justify-between gap-3 border border-zinc-200/90 px-4 py-3.5 sm:px-5">
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-zinc-900">
              Answered: <strong>0 of {progress.total}</strong> answer spaces
            </div>
            {isSticky && (
              <span className="glass-pill !text-[10px]">Sticky Bottom Bar</span>
            )}
          </div>
          <button type="button" disabled className={`${variantClasses} opacity-75`}>
            <Send className="h-4 w-4 opacity-80" />
            <span>{label}</span>
          </button>
        </div>
      );
    }

    return (
      <div className={isSticky ? 'sticky bottom-4 z-30' : undefined}>
        <div className="glass-panel-strong border border-zinc-300/90 px-4 py-3.5 shadow-glass-lg sm:px-5">
          {ctx.confirmInteractiveSubmit ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs font-medium leading-relaxed text-zinc-800 sm:text-sm">
                Submit your answers now? Your first answers lock your{' '}
                <strong>Exam Mark</strong>. You can then retry open Inference questions with guided
                feedback.
              </p>
              <div className="flex flex-wrap shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={ctx.isSubmitting || Boolean(ctx.isBusy)}
                  onClick={() => void ctx.onConfirmInteractiveSubmit?.()}
                  className={`${variantClasses} !py-2 !text-xs`}
                >
                  {ctx.isSubmitting ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>{loadingLabel}</span>
                    </>
                  ) : (
                    'Confirm & Mark Answers'
                  )}
                </button>
                <button
                  type="button"
                  disabled={ctx.isSubmitting || Boolean(ctx.isBusy)}
                  onClick={() => ctx.onCancelInteractiveSubmit?.()}
                  className="glass-btn-secondary !py-2 !text-xs"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5">
                <div className="text-sm font-medium text-zinc-900">
                  Answered:{' '}
                  <strong>
                    {progress.done} of {progress.total}
                  </strong>{' '}
                  answer spaces
                </div>
                {progress.missingNums.length > 0 && (
                  <div className="text-xs text-zinc-500">
                    Still to answer: {progress.missingNums.join(', ')}
                  </div>
                )}
              </div>

              <button
                type="button"
                disabled={
                  ctx.isSubmitting ||
                  Boolean(ctx.isBusy) ||
                  progress.total === 0 ||
                  progress.missingNums.length > 0
                }
                onClick={() => void ctx.onTriggerAction({ block })}
                className={`${variantClasses} w-full sm:w-auto`}
              >
                {ctx.isSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin opacity-80" />
                    <span>{loadingLabel}</span>
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4 opacity-80" />
                    <span>{label}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const label = block.label || 'Get Examiner Feedback';
  const loadingLabel = props.loadingLabel || 'Submitting...';

  return (
    <button
      type="button"
      onClick={() => void ctx.onTriggerAction({ block })}
      disabled={ctx.isSubmitting || Boolean(ctx.isBusy)}
      className={`${variantClasses} w-full px-6 py-3.5`}
    >
      {ctx.isSubmitting ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin opacity-80" />
          <span>{loadingLabel}</span>
        </>
      ) : (
        <>
          <Send className="h-4 w-4 opacity-80" />
          <span>{label}</span>
        </>
      )}
    </button>
  );
}

export const actionButtonBlockDefinition: BlockDefinition = {
  type: 'action_button',
  name: 'Submit Action Button',
  description: 'Triggers evaluation or bound action block.',
  category: 'action',
  icon: 'Send',
  defaultWidth: 'full',
  defaultProps: {
    variant: 'primary',
    action: 'run_evaluation',
    loadingLabel: 'AI Examiner Marking Your Article...'
  },
  propsSchema: ActionButtonPropsSchema,
  RuntimeComponent: ActionButtonBlockRuntime
};
