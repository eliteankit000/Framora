import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  FolderKanban,
  Globe,
  LayoutTemplate,
  Loader2,
  Scissors,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { StyleLibraryPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

type LibraryTab = 'my_styles' | 'templates' | 'catalog' | 'admin';

export function formatStyleLibraryCopy(payload: StyleLibraryPayload, title: string): string {
  const lines = [
    `# ${title}`,
    `My Styles: ${payload.myStyles.length} · Templates: ${payload.templates.length} · Catalog: ${payload.catalogStyles.length}`,
  ];
  for (const s of payload.myStyles) {
    lines.push(`- Style: ${s.name} [${s.status} · ${s.visibility}]`);
  }
  for (const t of payload.templates) {
    lines.push(`- Template: ${t.name} (${t.aspectRatio}, ${t.shotCount} slots)`);
  }
  return lines.join('\n');
}

export const StyleLibraryArtifactView: React.FC<
  GenerativeArtifactViewProps<StyleLibraryPayload>
> = ({ artifact, onAction, isPrimaryArtifact = true }) => {
  const { payload } = artifact;
  const tabs = useMemo<{ id: LibraryTab; label: string; count: number }[]>(() => {
    const base: { id: LibraryTab; label: string; count: number }[] = [
      { id: 'my_styles', label: 'My Styles', count: payload.myStyles.length },
      { id: 'templates', label: 'Personal Templates', count: payload.templates.length },
      { id: 'catalog', label: 'Curated Catalog', count: payload.catalogStyles.length },
    ];
    if (payload.isAdmin) {
      base.push({ id: 'admin', label: 'Admin Queue', count: payload.adminSubmissions.length });
    }
    return base;
  }, [payload]);

  const [activeTab, setActiveTab] = useState<LibraryTab>(
    payload.isAdmin && payload.adminSubmissions.some((s) => s.status === 'pending_review')
      ? 'admin'
      : 'my_styles',
  );
  const [templateName, setTemplateName] = useState('');
  const [creatingTpl, setCreatingTpl] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const copyText = formatStyleLibraryCopy(payload, artifact.title);

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight' ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length;
    setActiveTab(tabs[nextIdx].id);
    tabRefs.current[nextIdx]?.focus();
  };

  const handleCreateTemplate = async () => {
    const name = templateName.trim();
    if (name.length < 2) return;
    setCreatingTpl(true);
    try {
      await onAction('create_personal_template', {
        name,
        sourceStyleProfileId: payload.activeStyleId || null,
        aspectRatio: '9:16',
        targetDurationSec: 30,
      });
      setTemplateName('');
    } finally {
      setCreatingTpl(false);
    }
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      showExpand={true}
      defaultExpanded={artifact.defaultOpen ?? true}
      copyText={copyText}
      testId={`generative-artifact-${artifact.type}`}
      icon={<FolderKanban size={14} style={{ color: 'var(--cc-accent)' }} />}
      headerBadges={
        <>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-sidebar)] border border-[var(--cc-border)] text-[var(--cc-text)] shrink-0">
            {payload.myStyles.length} styles · {payload.templates.length} templates
          </span>
          {payload.isAdmin && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-accent)]/15 text-[var(--cc-accent)] shrink-0">
              Curator
            </span>
          )}
        </>
      }
      summaryLine={
        <span className="text-[11px] font-mono text-[var(--cc-muted)]">
          Private Styles, Reusable Shot Templates &amp; Curated Public Catalog
        </span>
      }
    >
      {() => (
        <div
          data-testid={isPrimaryArtifact ? 're-style-library-body' : undefined}
          className="space-y-3 text-[11.5px] min-w-0"
        >
          <div role="tablist" aria-label="Style Library Sections" className="flex flex-wrap items-center gap-1.5">
            {tabs.map((tab, idx) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    tabRefs.current[idx] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={isPrimaryArtifact ? `library-tab-${tab.id}` : undefined}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-2.5 py-1.5 min-h-[36px] rounded-control text-[11px] font-medium border cursor-pointer transition-colors ${
                    selected
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)] hover:text-[var(--cc-text)]'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>

          {activeTab === 'my_styles' && (
            <div className="space-y-2">
              {payload.myStyles.length === 0 ? (
                <div className="text-[11px] text-[var(--cc-muted)] p-2.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                  No private styles saved yet. Attach reference media via + to extract your first style profile.
                </div>
              ) : (
                payload.myStyles.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 space-y-2 min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--cc-text)] break-words">{s.name}</span>
                      <div className="flex items-center gap-1.5 text-[10px] font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-muted)]">
                          {s.status}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-text)]">
                          {s.visibility}
                        </span>
                      </div>
                    </div>
                    {s.description && (
                      <p className="text-[11px] text-[var(--cc-muted)] break-words">{s.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onAction('apply_style_to_mode', { styleId: s.id, mode: 'create' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] hover:border-[var(--cc-accent)] text-[10.5px] text-[var(--cc-text)] cursor-pointer"
                      >
                        <Sparkles size={11} style={{ color: 'var(--cc-accent)' }} />
                        <span>Apply Create Mode</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void onAction('apply_style_to_mode', { styleId: s.id, mode: 'edit' })}
                        className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] hover:border-[var(--cc-accent)] text-[10.5px] text-[var(--cc-text)] cursor-pointer"
                      >
                        <Scissors size={11} style={{ color: 'var(--cc-accent)' }} />
                        <span>Apply Edit Mode</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `tpl-${s.id}`}
                        onClick={async () => {
                          setBusyKey(`tpl-${s.id}`);
                          try {
                            await onAction('create_personal_template', {
                              name: `${s.name} Template`,
                              sourceStyleProfileId: s.id,
                            });
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] hover:border-[var(--cc-accent)] text-[10.5px] text-[var(--cc-text)] cursor-pointer disabled:opacity-45"
                      >
                        <LayoutTemplate size={11} />
                        <span>Save Template</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'templates' && (
            <div className="space-y-2.5">
              {payload.activeStyleId && (
                <div className="flex flex-wrap items-center gap-2 p-2 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="New Personal Video Template name..."
                    className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[11px] text-[var(--cc-text)] outline-none focus:border-[var(--cc-accent)]"
                  />
                  <button
                    type="button"
                    data-testid={isPrimaryArtifact ? 'create-personal-template-btn' : undefined}
                    disabled={creatingTpl || templateName.trim().length < 2}
                    onClick={() => void handleCreateTemplate()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-control text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: 'var(--cc-accent)' }}
                  >
                    {creatingTpl ? <Loader2 size={11} className="animate-spin" /> : <LayoutTemplate size={11} />}
                    <span>Create Template</span>
                  </button>
                </div>
              )}

              {payload.templates.length === 0 ? (
                <div className="text-[11px] text-[var(--cc-muted)] p-2.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                  No personal video templates created yet. Templates preserve separate reusable shot slots pinned to a style revision hash.
                </div>
              ) : (
                payload.templates.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--cc-text)] break-words">{t.name}</div>
                      <div className="text-[10.5px] font-mono text-[var(--cc-muted)]">
                        {t.category} · {t.aspectRatio} · {t.shotCount} shot slots
                        {t.sourceStyleName ? ` · from ${t.sourceStyleName}` : ''}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'catalog' && (
            <div className="space-y-2.5">
              {payload.catalogStyles.length === 0 ? (
                <div className="text-[11px] text-[var(--cc-muted)] p-2.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                  No curator-published Reverse Engineering catalog styles available yet.
                </div>
              ) : (
                payload.catalogStyles.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 space-y-2 min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Globe size={12} style={{ color: 'var(--cc-accent)' }} />
                        <span className="font-semibold text-[var(--cc-text)] break-words">{c.name}</span>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-muted)]">
                        {c.category || 'Curated'} · {c.aspectRatios.join(', ')}
                      </span>
                    </div>
                    {c.description && <p className="text-[11px] text-[var(--cc-muted)] break-words">{c.description}</p>}
                    {c.videoUrl && (
                      <div className="w-full max-w-[240px] aspect-[9/16] rounded overflow-hidden border border-[var(--cc-border)] bg-black">
                        <video
                          controls
                          playsInline
                          preload="metadata"
                          src={c.videoUrl}
                          poster={c.posterUrl || undefined}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'admin' && payload.isAdmin && (
            <div className="space-y-2.5">
              {payload.adminSubmissions.length === 0 ? (
                <div className="text-[11px] text-[var(--cc-muted)] p-2.5 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                  Curator submission queue is empty.
                </div>
              ) : (
                payload.adminSubmissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-2.5 space-y-2 min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <ShieldCheck size={12} style={{ color: 'var(--cc-accent)' }} />
                        <span className="font-semibold text-[var(--cc-text)] break-words">{sub.title}</span>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--cc-card)] border border-[var(--cc-border)] text-[var(--cc-text)]">
                        {sub.status}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono text-[var(--cc-muted)] break-words">
                      {sub.category}{sub.authorEmail ? ` · author: ${sub.authorEmail}` : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {sub.status !== 'approved_published' && (
                        <button
                          type="button"
                          data-testid={isPrimaryArtifact ? `admin-approve-sub-${sub.id}` : undefined}
                          disabled={busyKey === `adm-${sub.id}`}
                          onClick={async () => {
                            setBusyKey(`adm-${sub.id}`);
                            try {
                              await onAction('admin_review_submission', {
                                submissionId: sub.id,
                                decision: 'approve_publish',
                              });
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] rounded-control text-[10.5px] font-semibold text-white cursor-pointer disabled:opacity-45"
                          style={{ backgroundColor: 'var(--cc-accent)' }}
                        >
                          <CheckCircle2 size={11} />
                          <span>Approve &amp; Publish</span>
                        </button>
                      )}
                      {sub.status === 'approved_published' ? (
                        <button
                          type="button"
                          disabled={busyKey === `adm-${sub.id}`}
                          onClick={async () => {
                            setBusyKey(`adm-${sub.id}`);
                            try {
                              await onAction('admin_review_submission', {
                                submissionId: sub.id,
                                decision: 'disable_published',
                              });
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[36px] rounded-control border border-rose-500/40 bg-rose-500/10 text-[10.5px] text-rose-300 cursor-pointer disabled:opacity-45"
                        >
                          <XCircle size={11} />
                          <span>Unpublish</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={busyKey === `adm-${sub.id}`}
                            onClick={async () => {
                              setBusyKey(`adm-${sub.id}`);
                              try {
                                await onAction('admin_review_submission', {
                                  submissionId: sub.id,
                                  decision: 'request_changes',
                                });
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="px-2.5 py-1 min-h-[36px] rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[10.5px] text-[var(--cc-text)] cursor-pointer disabled:opacity-45"
                          >
                            Request Changes
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `adm-${sub.id}`}
                            onClick={async () => {
                              setBusyKey(`adm-${sub.id}`);
                              try {
                                await onAction('admin_review_submission', {
                                  submissionId: sub.id,
                                  decision: 'reject',
                                });
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="px-2.5 py-1 min-h-[36px] rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[10.5px] text-rose-300 cursor-pointer disabled:opacity-45"
                          >
                            Reject
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
