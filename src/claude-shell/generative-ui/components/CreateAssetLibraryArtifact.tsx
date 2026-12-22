import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  FolderOpen,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import { createStudioApi } from '../../../lib/create-mode-api';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';
import type { GenerativeArtifactViewProps } from '../types';
import type { CreateAssetLibraryPayload } from '../schema';

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${bytes} B`;
}

export const CreateAssetLibraryArtifactView: React.FC<
  GenerativeArtifactViewProps<CreateAssetLibraryPayload>
> = ({ artifact, onAction }) => {
  const { payload } = artifact;
  const [activeTab, setActiveTab] = useState<'assets' | 'characters'>('assets');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQ, setSearchQ] = useState('');
  const [uploadCategory, setUploadCategory] = useState<string>(payload.categories[0] || 'images');
  const [uploadRightsConfirmed, setUploadRightsConfirmed] = useState(false);
  const [uploadStatusMsg, setUploadStatusMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replacingAssetId, setReplacingAssetId] = useState<string | null>(null);

  // Character builder form state
  const [charName, setCharName] = useState('');
  const [charAppearance, setCharAppearance] = useState('');
  const [charProportions, setCharProportions] = useState('');
  const [charClothing, setCharClothing] = useState('');
  const [charPaletteCsv, setCharPaletteCsv] = useState('#D97757, #18181B');
  const [charExprsCsv, setCharExprsCsv] = useState('neutral, explaining, excited');
  const [charMaxRot, setCharMaxRot] = useState(15);
  const [charPreserveSil, setCharPreserveSil] = useState(true);
  const [editingCharId, setEditingCharId] = useState<string | undefined>(undefined);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const runBusy = async (key: string, fn: () => Promise<void> | void) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
    } finally {
      setBusyKey(null);
    }
  };

  const filteredAssets = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return payload.assets.filter((a) => {
      if (selectedCategory !== 'all' && a.category !== selectedCategory) return false;
      if (q && !`${a.displayName} ${a.originalName} ${a.category}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [payload.assets, selectedCategory, searchQ]);

  const handleUploadFile = async (file: File) => {
    if (!payload.projectId) {
      setUploadStatusMsg('Select a project first to upload project-scoped assets.');
      return;
    }
    await runBusy('upload-asset', async () => {
      setUploadStatusMsg(null);
      const fd = new FormData();
      fd.append('file', file);
      fd.append('projectId', payload.projectId!);
      fd.append('category', uploadCategory);
      fd.append('displayName', file.name);
      fd.append('rightsConfirmed', uploadRightsConfirmed ? 'true' : 'false');
      await createStudioApi.uploadAssetFile(fd);
      setUploadStatusMsg(`Uploaded "${file.name}" into ${uploadCategory}.`);
      await onAction?.('create_asset_refresh', { projectId: payload.projectId ?? null });
    });
  };

  const handleReplaceFile = async (assetId: string, file: File) => {
    await runBusy(`replace-${assetId}`, async () => {
      setUploadStatusMsg(null);
      const fd = new FormData();
      fd.append('file', file);
      fd.append('rightsConfirmed', 'true');
      const res = await createStudioApi.replaceAssetFile(assetId, fd);
      const inv = Array.isArray(res?.invalidatedTargets) ? res.invalidatedTargets : [];
      setUploadStatusMsg(
        `Replaced asset cleanly (v${res?.version ?? 2}). ${inv.length > 0 ? `Invalidated downstream: ${inv.join(', ')}` : ''}`,
      );
      setReplacingAssetId(null);
      await onAction?.('create_asset_refresh', { projectId: payload.projectId ?? null });
    });
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      icon={<FolderOpen size={14} style={{ color: 'var(--cc-accent)' }} />}
      testId="create-asset-library-artifact"
      defaultExpanded={artifact.defaultOpen ?? true}
      summaryLine={`${payload.assets.length} categorized assets · ${payload.characters.length} canonical characters`}
      headerBadges={
        <>
          <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-muted)]">
            12 Categories
          </span>
          <span className="px-2 py-0.5 rounded-full border border-[var(--cc-border)] bg-[var(--cc-card)] font-mono text-[10px] text-[var(--cc-muted)]">
            {payload.characters.filter((c) => c.status === 'approved').length}/{payload.characters.length} Characters Approved
          </span>
        </>
      }
    >
      {() => (
      <div className="space-y-3 text-xs text-[var(--cc-text)]">
        {/* Sub-view switcher inside the card */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('assets')}
              className={`px-3 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1.5 ${
                activeTab === 'assets'
                  ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]'
              }`}
            >
              <FolderOpen size={12} /> Assets ({payload.assets.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('characters')}
              className={`px-3 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1.5 ${
                activeTab === 'characters'
                  ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                  : 'border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]'
              }`}
            >
              <Users size={12} /> Canonical Characters ({payload.characters.length})
            </button>
          </div>
          {onAction && (
            <button
              type="button"
              disabled={busyKey === 'refresh-lib'}
              onClick={() =>
                runBusy('refresh-lib', async () => {
                  await onAction('create_asset_refresh', { projectId: payload.projectId ?? null });
                })
              }
              className="px-2 py-1 rounded border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] flex items-center gap-1"
            >
              <RefreshCw size={11} /> Sync
            </button>
          )}
        </div>

        {uploadStatusMsg && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-950/20 px-2.5 py-1.5 text-[11px] text-emerald-300">
            {uploadStatusMsg}
          </div>
        )}

        {activeTab === 'assets' ? (
          <div className="space-y-3">
            {/* Upload Bar */}
            <div className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-card)] p-2.5 flex flex-wrap items-center gap-2">
              <select
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
                className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
              >
                {payload.categories.map((c) => (
                  <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--cc-muted)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={uploadRightsConfirmed}
                  onChange={(e) => setUploadRightsConfirmed(e.target.checked)}
                />
                Rights confirmed
              </label>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void handleUploadFile(f);
                }}
              />
              <input
                ref={replaceInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f && replacingAssetId) void handleReplaceFile(replacingAssetId, f);
                }}
              />
              <button
                type="button"
                disabled={busyKey === 'upload-asset' || !payload.projectId}
                onClick={() => fileInputRef.current?.click()}
                className="ml-auto px-2.5 py-1 rounded-md border border-[var(--cc-accent)] bg-[var(--cc-accent)]/20 text-[var(--cc-text)] font-medium text-[11px] hover:bg-[var(--cc-accent)] hover:text-[#080808] disabled:opacity-45 flex items-center gap-1.5"
              >
                <Upload size={12} /> Upload Asset
              </button>
            </div>

            {/* 12-Category Filter Pills & Search */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--cc-muted)]" />
                  <input
                    type="text"
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    placeholder="Search project assets by name or category..."
                    className="w-full pl-7 pr-2.5 py-1 rounded-lg border border-[var(--cc-border)] bg-[var(--cc-surface)] text-[11px]"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setSelectedCategory('all')}
                  className={`px-2 py-0.5 rounded-full border text-[10px] ${
                    selectedCategory === 'all'
                      ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                      : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                  }`}
                >
                  All ({payload.assets.length})
                </button>
                {payload.categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-2 py-0.5 rounded-full border text-[10px] ${
                      selectedCategory === cat
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)]'
                        : 'border-[var(--cc-border)] text-[var(--cc-muted)]'
                    }`}
                  >
                    {cat.replace(/_/g, ' ')} ({payload.categoryCounts[cat] ?? 0})
                  </button>
                ))}
              </div>
            </div>

            {/* Asset Rows */}
            <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
              {filteredAssets.length === 0 ? (
                <div className="rounded-lg border border-dashed border-[var(--cc-border)] p-3 text-center text-[11px] text-[var(--cc-muted)]">
                  No assets match this category/filter yet.
                </div>
              ) : (
                filteredAssets.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-lg border border-[var(--cc-border)] bg-[var(--cc-surface)] p-2.5 flex flex-col gap-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-[11px] truncate">{a.displayName || a.originalName}</div>
                        <div className="font-mono text-[10px] text-[var(--cc-muted)]">
                          {a.category} · {a.detectedMime} · {formatBytes(a.sizeBytes)}
                          {a.checksum ? ` · sha:${a.checksum.slice(0, 8)}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!onAction || busyKey === `rights-${a.id}`}
                          onClick={() =>
                            runBusy(`rights-${a.id}`, async () => {
                              await onAction?.('create_asset_update_metadata', {
                                assetId: a.id,
                                category: a.category,
                                rightsConfirmed: !a.rightsConfirmed,
                              });
                            })
                          }
                          className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 ${
                            a.rightsConfirmed
                              ? 'border-emerald-500/40 text-emerald-400'
                              : 'border-amber-500/50 text-amber-300'
                          }`}
                        >
                          <ShieldCheck size={10} />
                          {a.rightsConfirmed ? 'Rights OK' : 'Confirm Rights'}
                        </button>
                        <button
                          type="button"
                          disabled={!onAction || busyKey === `chk-${a.id}`}
                          onClick={() =>
                            runBusy(`chk-${a.id}`, async () => {
                              await onAction?.('create_asset_verify_checksum', { assetId: a.id });
                            })
                          }
                          className="px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] hover:border-[var(--cc-accent)]"
                        >
                          Verify SHA
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReplacingAssetId(a.id);
                            replaceInputRef.current?.click();
                          }}
                          className="px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] hover:border-[var(--cc-accent)]"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          disabled={!onAction || busyKey === `arch-${a.id}`}
                          onClick={() =>
                            runBusy(`arch-${a.id}`, async () => {
                              await onAction?.('create_asset_update_metadata', {
                                assetId: a.id,
                                category: a.category,
                                archived: !a.archived,
                              });
                            })
                          }
                          className="px-1.5 py-0.5 rounded border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                          title="Archive unused asset"
                        >
                          <Archive size={10} />
                        </button>
                      </div>
                    </div>
                    {(a.usageRefs.length > 0 || a.dependentScenes.length > 0) && (
                      <div className="text-[10px] text-[var(--cc-muted)] flex flex-wrap gap-1.5">
                        <span>Used in: {a.usageRefs.join(', ')}</span>
                        {a.dependentScenes.length > 0 && (
                          <span className="text-[var(--cc-accent)]">Scenes: {a.dependentScenes.join(', ')}</span>
                        )}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Existing Canonical Characters */}
            {payload.characters.length > 0 && (
              <div className="space-y-2">
                {payload.characters.map((ch) => {
                  const rev = ch.activeRevision;
                  const report = payload.continuityReports?.find((r) => r.characterId === ch.id);
                  return (
                    <div
                      key={ch.id}
                      className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-surface)] p-3 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <UserCheck size={13} className="text-[var(--cc-accent)]" />
                          <span className="font-medium">{ch.name}</span>
                          <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                            Rev #{rev?.revisionNumber ?? 1} · {ch.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCharId(ch.id);
                              setCharName(ch.name);
                              setCharAppearance(rev?.appearanceSummary || '');
                              setCharProportions(rev?.proportionsSummary || '');
                              setCharClothing(rev?.clothingSummary || '');
                              setCharPaletteCsv((rev?.paletteColors || []).join(', '));
                              setCharExprsCsv((rev?.expressions || ['neutral']).join(', '));
                              setCharMaxRot(rev?.maxRotationDeg ?? 15);
                              setCharPreserveSil(rev?.preserveSilhouette ?? true);
                            }}
                            className="px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] hover:border-[var(--cc-accent)]"
                          >
                            New Draft Rev
                          </button>
                          <button
                            type="button"
                            disabled={!onAction || busyKey === `cont-${ch.id}`}
                            onClick={() =>
                              runBusy(`cont-${ch.id}`, async () => {
                                await onAction?.('create_character_check_continuity', { characterId: ch.id });
                              })
                            }
                            className="px-2 py-0.5 rounded border border-[var(--cc-border)] text-[10px] hover:border-[var(--cc-accent)]"
                          >
                            Check Continuity
                          </button>
                          {rev && (
                            <button
                              type="button"
                              disabled={!onAction || busyKey === `app-chr-${ch.id}` || ch.approvedRevisionId === rev.id}
                              onClick={() =>
                                runBusy(`app-chr-${ch.id}`, async () => {
                                  await onAction?.('create_character_approve', {
                                    characterId: ch.id,
                                    revisionId: rev.id,
                                    contentHash: rev.contentHash,
                                  });
                                })
                              }
                              className="px-2 py-0.5 rounded border border-[var(--cc-accent)] bg-[var(--cc-accent)] text-[#080808] font-medium text-[10px] disabled:opacity-45 flex items-center gap-1"
                            >
                              <Lock size={10} />
                              {ch.approvedRevisionId === rev.id ? 'Approved' : 'Approve Sheet'}
                            </button>
                          )}
                        </div>
                      </div>
                      {rev && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10px] text-[var(--cc-muted)]">
                          <div><strong className="text-[var(--cc-text)]">Appearance:</strong> {rev.appearanceSummary}</div>
                          <div><strong className="text-[var(--cc-text)]">Proportions/Clothes:</strong> {rev.proportionsSummary} · {rev.clothingSummary}</div>
                          <div><strong className="text-[var(--cc-text)]">Expressions:</strong> {rev.expressions.join(', ')} (maxRot {rev.maxRotationDeg}°)</div>
                        </div>
                      )}
                      {report && (
                        <div className="rounded border border-[var(--cc-border)] bg-[var(--cc-bg)] px-2 py-1.5 text-[10px]">
                          <span className="font-mono text-[var(--cc-accent)]">Continuity {report.status}</span>{' '}
                          (Draft #{report.draftRevisionNumber} vs Approved #{report.approvedRevisionNumber} · Approved videos preserved)
                          {report.issues.map((iss, idx) => (
                            <div key={idx} className="text-amber-300 mt-0.5">• [{iss.field}] {iss.detail}</div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Create / Revise Canonical Character Form */}
            <div className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-card)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[11px]">
                  {editingCharId ? `Create New Draft Revision for "${charName}"` : 'Define Reusable Canonical Character'}
                </span>
                {editingCharId && (
                  <button
                    type="button"
                    onClick={() => setEditingCharId(undefined)}
                    className="text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)]"
                  >
                    Cancel edit
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={charName}
                  onChange={(e) => setCharName(e.target.value)}
                  placeholder="Character name (e.g., Ada Narrator)"
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
                />
                <input
                  type="text"
                  value={charAppearance}
                  onChange={(e) => setCharAppearance(e.target.value)}
                  placeholder="Appearance notes (hair, silhouette, glasses...)"
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
                />
                <input
                  type="text"
                  value={charProportions}
                  onChange={(e) => setCharProportions(e.target.value)}
                  placeholder="Proportions (e.g., 1:6.5 chibi-stylized)"
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
                />
                <input
                  type="text"
                  value={charClothing}
                  onChange={(e) => setCharClothing(e.target.value)}
                  placeholder="Clothing / signature outfit"
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
                />
                <input
                  type="text"
                  value={charPaletteCsv}
                  onChange={(e) => setCharPaletteCsv(e.target.value)}
                  placeholder="Palette hexes (comma-separated)"
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
                />
                <input
                  type="text"
                  value={charExprsCsv}
                  onChange={(e) => setCharExprsCsv(e.target.value)}
                  placeholder="Expressions (neutral, explaining, excited...)"
                  className="rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-2 py-1 text-[11px]"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 text-[var(--cc-muted)]">
                    Max rot deg
                    <input
                      type="number"
                      min="0"
                      max="180"
                      value={charMaxRot}
                      onChange={(e) => setCharMaxRot(Number(e.target.value || 15))}
                      className="w-14 rounded border border-[var(--cc-border)] bg-[var(--cc-surface)] px-1.5 py-0.5 text-[11px]"
                    />
                  </label>
                  <label className="flex items-center gap-1.5 text-[var(--cc-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={charPreserveSil}
                      onChange={(e) => setCharPreserveSil(e.target.checked)}
                    />
                    Preserve silhouette
                  </label>
                </div>
                <button
                  type="button"
                  disabled={!onAction || !charName.trim() || busyKey === 'upsert-char'}
                  onClick={() =>
                    runBusy('upsert-char', async () => {
                      await onAction?.('create_character_upsert', {
                        projectId: payload.projectId ?? null,
                        characterId: editingCharId ?? null,
                        name: charName.trim(),
                        appearanceSummary: charAppearance.trim() || 'Clean 2D character design',
                        proportionsSummary: charProportions.trim() || 'Consistent torso-head ratio',
                        clothingSummary: charClothing.trim() || 'Minimalist studio attire',
                        paletteHexesCsv: charPaletteCsv,
                        expressionsCsv: charExprsCsv,
                        maxRotationDeg: charMaxRot,
                        preserveSilhouette: charPreserveSil,
                        approve: false,
                      });
                      setEditingCharId(undefined);
                    })
                  }
                  className="px-3 py-1 rounded-md border border-[var(--cc-accent)] bg-[var(--cc-accent)]/20 text-[var(--cc-text)] font-medium text-[11px] hover:bg-[var(--cc-accent)] hover:text-[#080808] disabled:opacity-45 flex items-center gap-1"
                >
                  <CheckCircle2 size={11} /> Save Character Draft
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
      )}
    </GenerativeArtifactFrame>
  );
};
