import React, { useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';

const SUGGESTED_CATEGORIES = [
  'Cinematic',
  'Documentary',
  'Explainer',
  'Mixed Media',
  'Typography',
  'Educational',
  'Entertainment',
];

interface SaveStyleModalProps {
  isOpen: boolean;
  initialName?: string;
  initialProductionType?: '2d' | '3d' | '2.5d' | null;
  initialCategory?: string;
  initialDescription?: string;
  saving?: boolean;
  onClose: () => void;
  onSave: (data: {
    name: string;
    productionType: '2d' | '3d' | '2.5d';
    styleCategory: string;
    description: string;
  }) => void;
}

export const SaveStyleModal: React.FC<SaveStyleModalProps> = ({
  isOpen,
  initialName = '',
  initialProductionType,
  initialCategory = '',
  initialDescription = '',
  saving = false,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState(initialName);
  const [productionType, setProductionType] = useState<'2d' | '3d' | '2.5d'>(initialProductionType || '2d');
  const [styleCategory, setStyleCategory] = useState(initialCategory || 'Cinematic');
  const [description, setDescription] = useState(initialDescription);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Save Approved Style"
      data-testid="save-style-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-[var(--cc-border-strong)] bg-[var(--cc-card)] p-4 space-y-3 shadow-2xl text-[12px]">
        <div className="flex items-center justify-between pb-2 border-b border-[var(--cc-border)]">
          <div>
            <h3 className="text-[14px] font-semibold text-[var(--cc-text)]">Save Style Revision</h3>
            <p className="text-[11px] text-[var(--cc-muted)]">
              Classification metadata is saved cleanly without mutating the underlying specification.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-sm text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
          >
            <X size={15} />
          </button>
        </div>

        <div className="space-y-2.5">
          <div>
            <label className="block text-[11px] font-medium text-[var(--cc-text)] mb-1">
              Style Name *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Kinetic Brand Explainer"
              className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[12px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--cc-text)] mb-1">
              Production Type *
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(['2d', '3d', '2.5d'] as const).map((pt) => (
                <button
                  key={pt}
                  type="button"
                  onClick={() => setProductionType(pt)}
                  className={`py-1.5 rounded-control border font-mono text-[11.5px] uppercase transition-colors cursor-pointer ${
                    productionType === pt
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-semibold'
                      : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                  }`}
                >
                  {pt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--cc-text)] mb-1">
              Style Category * (extensible)
            </label>
            <input
              type="text"
              value={styleCategory}
              onChange={(e) => setStyleCategory(e.target.value)}
              placeholder="Enter any category or select below"
              className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[12px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
            />
            <div className="flex flex-wrap gap-1 mt-1.5">
              {SUGGESTED_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setStyleCategory(c)}
                  className={`px-2 py-0.5 rounded-full border text-[10px] cursor-pointer ${
                    styleCategory === c
                      ? 'border-[var(--cc-accent)] text-[var(--cc-text)] bg-[var(--cc-accent)]/12'
                      : 'border-[var(--cc-border)] text-[var(--cc-muted)] bg-[var(--cc-sidebar)]'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--cc-text)] mb-1">
              Notes (optional)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-page)] text-[11.5px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--cc-border)]">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-control border border-[var(--cc-border)] text-[11.5px] text-[var(--cc-muted)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || name.trim().length < 2 || !styleCategory.trim()}
            onClick={() => onSave({ name: name.trim(), productionType, styleCategory: styleCategory.trim(), description })}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-control text-[11.5px] font-semibold text-white disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--cc-accent)' }}
          >
            {saving ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
            <span>Save Style</span>
          </button>
        </div>
      </div>
    </div>
  );
};
