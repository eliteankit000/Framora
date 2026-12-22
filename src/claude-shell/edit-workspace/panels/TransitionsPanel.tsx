import React, { useMemo } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { EditWorkspaceController } from '../../components/workspace/useEditWorkspace';
import { REGISTERED_TRANSITION_CAPABILITIES } from '../types';

export interface TransitionsPanelProps {
  editController: EditWorkspaceController;
  onSendPromptToComposer: (prompt: string) => void;
}

export const TransitionsPanel: React.FC<TransitionsPanelProps> = ({
  editController,
  onSendPromptToComposer,
}) => {
  const shotTransitions = useMemo(() => {
    const shots: any[] = [];
    for (const seq of editController.storyboardHierarchy?.sequences || []) {
      for (const sc of seq?.scenes || []) {
        for (const sh of sc?.shots || []) {
          shots.push(sh);
        }
      }
    }
    return shots.map((sh, idx) => {
      const nextShot = shots[idx + 1] || null;
      const dur = Number(sh.durationSec || 0);
      const nextDur = nextShot ? Number(nextShot.durationSec || 0) : null;
      const timingRisk = Boolean(sh.transition && sh.transition !== 'cut' && nextShot && (dur < 0.6 || (nextDur !== null && nextDur < 0.6)));
      return {
        id: sh.id,
        title: sh.title || `Shot ${idx + 1}`,
        nextTitle: nextShot?.title || null,
        transition: String(sh.transition || 'cut'),
        durationSec: dur,
        timingRisk,
      };
    });
  }, [editController.storyboardHierarchy]);

  return (
    <div data-testid="ew-transitions-panel" className="space-y-4">
      <div className="space-y-2">
        <div className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
          Supported Renderer Transitions (xfade / acrossfade, 2–16 shots)
        </div>
        {REGISTERED_TRANSITION_CAPABILITIES.map((tr) => (
          <div
            key={tr.id}
            className={`p-3 rounded-[var(--radius-sm,9px)] border flex items-center justify-between gap-2 text-[12px] ${
              tr.supported ? 'border-[var(--cc-border)] bg-[var(--cc-page)]' : 'border-[var(--cc-border)]/60 bg-[var(--cc-sidebar)] opacity-70'
            }`}
          >
            <div>
              <div className="font-medium text-[var(--cc-text)]">{tr.label}</div>
              <div className="text-[11px] text-[var(--cc-muted)]">{tr.note}</div>
            </div>
            <span className="text-[10px] font-mono">
              {tr.supported ? <CheckCircle2 size={14} className="text-[var(--cc-success)]" aria-hidden="true" /> : 'Unavailable'}
            </span>
          </div>
        ))}
      </div>

      {/* Project transition instances */}
      <div className="space-y-2">
        <div className="text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
          Project Transition Instances ({shotTransitions.length})
        </div>
        {shotTransitions.length === 0 ? (
          <div className="p-4 rounded-[var(--radius-md,12px)] border border-dashed border-[var(--cc-border-strong)] bg-[var(--cc-page)] text-center text-[11.5px] text-[var(--cc-muted)]">
            Generate a storyboard to inspect per-shot transitions and overlap timing checks.
          </div>
        ) : (
          <div className="space-y-1.5">
            {shotTransitions.map((item) => (
              <div
                key={item.id}
                className="p-2.5 rounded-[var(--radius-xs,6px)] border border-[var(--cc-border)] bg-[var(--cc-page)] flex flex-wrap items-center justify-between gap-2 text-[11.5px]"
              >
                <div className="min-w-0">
                  <div className="font-medium text-[var(--cc-text)] truncate">
                    {item.title} {item.nextTitle ? `→ ${item.nextTitle}` : '(End)'}
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--cc-muted)] flex items-center gap-1.5">
                    <span>Type: {item.transition} · {item.durationSec.toFixed(1)}s</span>
                    {item.timingRisk && (
                      <span className="inline-flex items-center gap-0.5 text-[var(--cc-warn)]">
                        <AlertTriangle size={10.5} aria-hidden="true" />
                        Short clip overlap risk (&lt;0.6s)
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onSendPromptToComposer(`Change transition after "${item.title}" (${item.id}) to crossfade.`)
                  }
                  className="text-[10.5px] text-[var(--cc-accent)] hover:underline cursor-pointer shrink-0"
                >
                  Change via Composer
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
