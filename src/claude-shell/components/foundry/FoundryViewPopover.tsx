import React, { useRef, useState } from 'react';
import {
  ChevronDown,
  GitBranch,
  Layers,
  Play,
  ScanSearch,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ComposerPortal } from '../ComposerPortal';

export type FoundryViewId =
  | 'create'
  | 'my-styles'
  | 'intelligence'
  | 'training'
  | 'test-lab'
  | 'validation';

interface FoundryCardMeta {
  id: FoundryViewId;
  label: string;
  subtitle: string;
  icon: React.ReactNode;
}

const FOUNDRY_CARDS: FoundryCardMeta[] = [
  {
    id: 'create',
    label: 'Create Style',
    subtitle: 'Resources & preview',
    icon: <Sparkles size={14} strokeWidth={1.8} style={{ color: 'var(--cc-accent)' }} />,
  },
  {
    id: 'my-styles',
    label: 'My Styles',
    subtitle: 'Saved, templates & pin',
    icon: <Layers size={14} strokeWidth={1.8} className="text-sky-400" />,
  },
  {
    id: 'intelligence',
    label: 'Style Intelligence',
    subtitle: '14 domains & skip',
    icon: <ScanSearch size={14} strokeWidth={1.8} className="text-purple-400" />,
  },
  {
    id: 'training',
    label: 'Training Studio',
    subtitle: 'Diff refine & restore',
    icon: <GitBranch size={14} strokeWidth={1.8} className="text-amber-400" />,
  },
  {
    id: 'test-lab',
    label: 'Test Lab',
    subtitle: 'Approve & 10s demos',
    icon: <Play size={14} strokeWidth={1.8} className="text-emerald-400" />,
  },
  {
    id: 'validation',
    label: 'Validation Reports',
    subtitle: 'Coverage & QA matrix',
    icon: <ShieldCheck size={14} strokeWidth={1.8} className="text-teal-400" />,
  },
];

interface FoundryViewToggleProps {
  activeView: FoundryViewId;
  onSelectView: (view: FoundryViewId) => void;
}

export const FoundryViewToggle: React.FC<FoundryViewToggleProps> = ({
  activeView,
  onSelectView,
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const current = FOUNDRY_CARDS.find((c) => c.id === activeView) || FOUNDRY_CARDS[0];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid="foundry-view-toggle"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((p) => !p)}
        title="Switch Style Foundry workspace view"
        className="flex items-center gap-1.5 px-2.5 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] hover:border-[var(--cc-border-strong)] text-[12px] text-[var(--cc-text)] transition-colors cursor-pointer shrink-0"
      >
        {current.icon}
        <span className="font-medium whitespace-nowrap">{current.label}</span>
        <ChevronDown size={11} strokeWidth={1.75} className="opacity-65 shrink-0" />
      </button>

      <ComposerPortal
        isOpen={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        align="left"
        panelWidth={368}
        isBottomSheetOnMobile={true}
        ariaLabel="Style Foundry Views"
        className="w-full sm:w-[368px] p-2.5 bg-[var(--cc-card)] border border-[var(--cc-border-strong)] shadow-xl"
      >
        <div
          data-testid="foundry-view-popover"
          className="space-y-2"
        >
          <div className="px-1 flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-[var(--cc-muted)]">
            <span>Style Foundry</span>
            <span>6 Views</span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {FOUNDRY_CARDS.map((card) => {
              const selected = card.id === activeView;
              return (
                <button
                  key={card.id}
                  type="button"
                  data-testid={`foundry-view-card-${card.id}`}
                  onClick={() => {
                    onSelectView(card.id);
                    setOpen(false);
                  }}
                  className={`flex items-start gap-2 p-2.5 rounded-sm border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/12 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-border-strong)] text-[var(--cc-text)]'
                  }`}
                >
                  <span className="mt-0.5 shrink-0">{card.icon}</span>
                  <div className="min-w-0">
                    <div className="text-[11.5px] font-semibold leading-tight truncate">{card.label}</div>
                    <div className="text-[10px] text-[var(--cc-muted)] mt-0.5 truncate">{card.subtitle}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </ComposerPortal>
    </>
  );
};
