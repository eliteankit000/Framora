import React, { useState } from 'react';
import {
  Check,
  CheckCircle2,
  FileText,
  GitCompare,
  Globe,
  History,
  Link2,
  Plus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateBrandIntelligencePayload } from '../schema';

const SECTION_TABS = [
  { id: 'identity', label: 'Identity' },
  { id: 'audience', label: 'Audience' },
  { id: 'writingIdentity', label: 'Writing' },
  { id: 'visualIdentity', label: 'Visual' },
  { id: 'contentStrategy', label: 'Strategy' },
  { id: 'businessInfo', label: 'Business' },
] as const;

type SectionKey = (typeof SECTION_TABS)[number]['id'];

const EVIDENCE_BADGE_STYLE: Record<string, string> = {
  from_source: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  extracted: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  verified: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  confirmed: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
  user_provided: 'border-blue-500/40 bg-blue-500/10 text-blue-300',
  inferred: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  suggested: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  missing: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  conflicting: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  needs_review: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
};

export const CreateBrandIntelligenceArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateBrandIntelligencePayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [activeTab, setActiveTab] = useState<SectionKey>('identity');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [brandName, setBrandName] = useState(payload.brandProfile?.name || '');
  const [selectedNiche, setSelectedNiche] = useState(
    payload.brandProfile?.niche || payload.suggestedNiches[0] || '',
  );
  const [customNiche, setCustomNiche] = useState(payload.brandProfile?.customNiche || '');
  const [sourceUrlInput, setSourceUrlInput] = useState('');
  const [sourceCategory, setSourceCategory] = useState('website_url');
  const [editingField, setEditingField] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState('');

  const bp = payload.brandProfile;
  const rev = payload.activeRevision;

  const runAct = async (key: string, actionId: any, params: any) => {
    setBusyKey(key);
    try {
      await onAction(actionId, params);
    } finally {
      setBusyKey(null);
    }
  };

  const sectionEntries = rev ? Object.entries(rev.sections[activeTab] || {}) : [];

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<ShieldCheck size={14} style={{ color: 'var(--cc-accent)' }} />}
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={
        bp
          ? `${bp.name} · ${bp.niche || bp.customNiche || bp.industry || 'Unassigned niche'} · Rev #${rev?.revisionNumber ?? 1}`
          : 'Configure niche, ingest brand URLs or files & verify evidence citations'
      }
      headerBadges={
        <div className="flex items-center gap-1.5">
          <span className="px-1.5 py-0.2 rounded-sm font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-accent)]">
            BRAND INTELLIGENCE
          </span>
          {bp && (
            <span
              className={`px-2 py-0.5 rounded-full font-mono text-[10.5px] border ${
                bp.status === 'approved'
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-300'
              }`}
            >
              {bp.status.toUpperCase()}
            </span>
          )}
        </div>
      }
      testId={`generative-artifact-${artifact.id}`}
    >
      {() => (
        <div className="space-y-3 text-[12px]">
          {!bp ? (
            <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/60 p-3 space-y-2.5">
              <div className="font-medium text-[var(--cc-text)]">Create Brand Intelligence Profile</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="Brand or channel name"
                  className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
                />
                <select
                  value={selectedNiche}
                  onChange={(e) => setSelectedNiche(e.target.value)}
                  className="px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
                >
                  {payload.suggestedNiches.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                  <option value="">Custom niche...</option>
                </select>
              </div>
              {!selectedNiche && (
                <input
                  type="text"
                  value={customNiche}
                  onChange={(e) => setCustomNiche(e.target.value)}
                  placeholder="Enter custom niche (e.g. Quantum Optics Education)"
                  className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-text)] outline-none"
                />
              )}
              <button
                type="button"
                disabled={busyKey === 'init-brand'}
                onClick={() =>
                  runAct('init-brand', 'create_save_brand_profile', {
                    projectId: payload.projectId ?? null,
                    name: brandName.trim() || 'Primary Brand',
                    niche: selectedNiche || customNiche || 'Technology & AI',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 cursor-pointer"
              >
                <Plus size={12} />
                <span>{busyKey === 'init-brand' ? 'Creating...' : 'Create Brand Profile'}</span>
              </button>
            </div>
          ) : (
            <>
              {/* URL / Safe Intake Form + Analyze CTA */}
              <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Brand source category"
                    value={sourceCategory}
                    onChange={(e) => setSourceCategory(e.target.value)}
                    className="px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)] text-[11px] text-[var(--cc-text)] outline-none"
                  >
                    <option value="website_url">Website URL</option>
                    <option value="brand_doc">Brand Doc</option>
                    <option value="logo_visual">Logo / Visual</option>
                    <option value="audience_research">Audience Research</option>
                    <option value="product_material">Product Info</option>
                  </select>
                  <div className="flex-1 min-w-[180px] flex items-center gap-1.5 px-2 py-1 rounded-control border border-[var(--cc-border)] bg-[var(--cc-card)]">
                    <Globe size={12} className="text-[var(--cc-muted)] shrink-0" />
                    <input
                      type="url"
                      data-testid="brand-source-url-input"
                      value={sourceUrlInput}
                      onChange={(e) => setSourceUrlInput(e.target.value)}
                      placeholder="https://example.com/about (public HTTPS only)"
                      className="w-full bg-transparent text-[11.5px] text-[var(--cc-text)] outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={!sourceUrlInput.trim() || busyKey === 'add-url'}
                    onClick={async () => {
                      await runAct('add-url', 'create_brand_add_source', {
                        brandId: bp.id,
                        projectId: payload.projectId ?? null,
                        category: sourceCategory,
                        sourceUrl: sourceUrlInput.trim(),
                        title: sourceUrlInput.trim().slice(0, 120),
                      });
                      setSourceUrlInput('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-medium border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[var(--cc-text)] hover:border-[var(--cc-accent)] disabled:opacity-45 cursor-pointer"
                  >
                    <Link2 size={11} />
                    <span>{busyKey === 'add-url' ? 'Adding...' : 'Add Source'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === 'analyze-brand'}
                    onClick={() =>
                      runAct('analyze-brand', 'create_brand_analyze', {
                        brandId: bp.id,
                        projectId: payload.projectId ?? null,
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11px] font-medium border border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25 disabled:opacity-45 cursor-pointer"
                  >
                    <Sparkles size={11} />
                    <span>{busyKey === 'analyze-brand' ? 'Analyzing...' : 'Synthesize Profile'}</span>
                  </button>
                </div>

                {payload.sources.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[var(--cc-border)]/70">
                    {payload.sources.slice(0, 8).map((src) => (
                      <div
                        key={src.id}
                        className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded bg-[var(--cc-card)]/70 border border-[var(--cc-border)]/60"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <FileText size={11} className="text-[var(--cc-muted)] shrink-0" />
                          <span className="truncate font-medium text-[var(--cc-text)]">{src.title}</span>
                          <span className="font-mono text-[10px] text-[var(--cc-muted)]">{src.category}</span>
                        </div>
                        <span
                          className={`px-1.5 py-0.2 rounded font-mono text-[10px] border shrink-0 ${
                            src.extractionStatus === 'extracted'
                              ? 'border-emerald-500/40 text-emerald-400'
                              : 'border-amber-500/40 text-amber-300'
                          }`}
                        >
                          {src.extractionStatus}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 6 Profile Sections Tabs */}
              <div className="flex flex-wrap gap-1 border-b border-[var(--cc-border)] pb-1.5">
                {SECTION_TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveTab(t.id)}
                    className={`px-2 py-1 rounded-control text-[11px] font-medium transition-colors cursor-pointer ${
                      activeTab === t.id
                        ? 'bg-[var(--cc-accent)]/20 text-[var(--cc-text)] border border-[var(--cc-accent)]/60'
                        : 'text-[var(--cc-muted)] hover:text-[var(--cc-text)] border border-transparent'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/40 p-2.5 space-y-1.5">
                {sectionEntries.length === 0 ? (
                  <div className="text-[11px] text-[var(--cc-muted)]">
                    No {activeTab} fields populated yet. Attach brand documents or click Synthesize Profile.
                  </div>
                ) : (
                  sectionEntries.map(([k, v]) => (
                    <div key={k} className="flex flex-wrap items-start justify-between gap-2 text-[11.5px]">
                      <span className="font-mono text-[11px] text-[var(--cc-muted)]">{k}:</span>
                      <span className="text-[var(--cc-text)] break-words flex-1 text-right">
                        {typeof v === 'string' ? v : JSON.stringify(v)}
                      </span>
                    </div>
                  ))
                )}
              </div>

              {/* Evidence & Citation Provenance Review */}
              {payload.evidence.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase text-[var(--cc-muted)]">
                    <ShieldCheck size={12} className="text-emerald-400" />
                    <span>Evidence & Field Verification ({payload.evidence.length})</span>
                  </div>
                  <div className="space-y-1.5 max-h-60 overflow-y-auto claude-scroll pr-1">
                    {payload.evidence.slice(0, 12).map((ev, idx) => {
                      const badgeCls =
                        EVIDENCE_BADGE_STYLE[ev.evidenceStatus] ||
                        'border-[var(--cc-border)] text-[var(--cc-muted)]';
                      const key = `ev-${ev.field}-${idx}`;
                      const isEditing = editingField === key;
                      return (
                        <div
                          key={key}
                          className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-card)]/80 p-2 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-mono text-[11px] text-[var(--cc-text)]">{ev.field}</span>
                            <div className="flex items-center gap-1">
                              <span className={`px-1.5 py-0.2 rounded font-mono text-[10px] border ${badgeCls}`}>
                                {ev.evidenceStatus}
                              </span>
                              <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                                {ev.verifiedByUser ? 'Verified' : 'Unverified'}
                              </span>
                            </div>
                          </div>
                          {isEditing ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={editingValue}
                                onChange={(e) => setEditingValue(e.target.value)}
                                className="flex-1 px-2 py-1 rounded border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)] outline-none"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!rev) return;
                                  await runAct(`edit-${key}`, 'create_brand_field_decision', {
                                    brandId: bp.id,
                                    revisionId: rev.id,
                                    fieldPath: ev.field,
                                    decision: 'edit',
                                    value: editingValue,
                                  });
                                  setEditingField(null);
                                }}
                                className="px-2 py-1 rounded text-[10.5px] border border-[var(--cc-accent)] text-[var(--cc-text)] cursor-pointer"
                              >
                                Save
                              </button>
                            </div>
                          ) : (
                            <div className="text-[11px] text-[var(--cc-text)]">{ev.valueText || 'Missing'}</div>
                          )}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--cc-muted)]">
                            <span className="truncate">Source: {ev.sourceLocation}</span>
                            {rev && (
                              <div className="flex items-center gap-1">
                                {!ev.verifiedByUser && (
                                  <button
                                    type="button"
                                    disabled={busyKey === `verify-${key}`}
                                    onClick={() =>
                                      runAct(`verify-${key}`, 'create_brand_field_decision', {
                                        brandId: bp.id,
                                        revisionId: rev.id,
                                        fieldPath: ev.field,
                                        decision: 'verify',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10 cursor-pointer"
                                  >
                                    <Check size={10} />
                                    <span>Verify</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingField(key);
                                    setEditingValue(ev.valueText);
                                  }}
                                  className="px-1.5 py-0.5 rounded border border-[var(--cc-border)] text-[var(--cc-text)] cursor-pointer"
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `reject-${key}`}
                                  onClick={() =>
                                    runAct(`reject-${key}`, 'create_brand_field_decision', {
                                      brandId: bp.id,
                                      revisionId: rev.id,
                                      fieldPath: ev.field,
                                      decision: 'reject',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-rose-500/40 text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                >
                                  <X size={10} />
                                  <span>Reject</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Diff & Revision History + Approval */}
              {payload.diffEntries.length > 0 && (
                <div className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/50 p-2 space-y-1">
                  <div className="flex items-center gap-1.5 text-[10.5px] font-mono uppercase text-[var(--cc-muted)]">
                    <GitCompare size={11} style={{ color: 'var(--cc-accent)' }} />
                    <span>Changes vs Previous Revision ({payload.diffEntries.length})</span>
                  </div>
                  {payload.diffEntries.slice(0, 6).map((d, i) => (
                    <div key={`${d.field}-${i}`} className="text-[11px] flex items-center justify-between gap-2">
                      <span className="font-mono text-[var(--cc-text)] truncate">{d.field}</span>
                      <span className="font-mono text-[10px] text-[var(--cc-muted)] shrink-0">{d.kind}</span>
                    </div>
                  ))}
                </div>
              )}

              {payload.revisions.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--cc-border)]">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--cc-muted)]">
                    <History size={12} />
                    <span>{payload.revisions.length} revision(s)</span>
                    {payload.revisions.length > 1 && (
                      <button
                        type="button"
                        disabled={busyKey === 'restore-prev'}
                        onClick={() =>
                          runAct('restore-prev', 'create_brand_restore_revision', {
                            brandId: bp.id,
                            revisionId: payload.revisions[1].id,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10.5px] text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer"
                      >
                        <RotateCcw size={10} />
                        <span>Restore Rev #{payload.revisions[1].revisionNumber}</span>
                      </button>
                    )}
                  </div>

                  {rev && (
                    <button
                      type="button"
                      disabled={busyKey === 'approve-brand' || bp.approvedRevisionId === rev.id}
                      onClick={() =>
                        runAct('approve-brand', 'create_brand_approve', {
                          brandId: bp.id,
                          revisionId: rev.id,
                          contentHash: rev.contentHash,
                        })
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1 min-h-[44px] sm:min-h-0 rounded-control text-[11.5px] font-medium border cursor-pointer disabled:opacity-50 ${
                        bp.approvedRevisionId === rev.id
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                          : 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] hover:bg-[var(--cc-accent)]/25'
                      }`}
                    >
                      <CheckCircle2 size={12} />
                      <span>
                        {bp.approvedRevisionId === rev.id
                          ? `Approved Rev #${rev.revisionNumber}`
                          : busyKey === 'approve-brand'
                            ? 'Approving...'
                            : `Approve Brand Rev #${rev.revisionNumber}`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
