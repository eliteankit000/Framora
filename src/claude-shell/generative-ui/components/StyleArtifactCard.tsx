import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  FileCode2,
  Globe,
  Loader2,
  Lock,
  Play,
  Scissors,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { StyleArtifactCardPayload } from '../schema';
import type { GenerativeArtifactViewProps } from '../types';
import { GenerativeArtifactFrame } from '../GenerativeArtifactFrame';

type SampleAspect = '9:16' | '16:9' | '1:1' | '4:5';
const SAMPLE_RATIOS: SampleAspect[] = ['9:16', '16:9', '1:1', '4:5'];
const SUGGESTED_CATEGORIES = ['Cinematic', 'Documentary', 'Explainer', 'Typography', 'Mixed Media', 'Educational'];

function previewAspectClass(ratio?: string | null): string {
  if (ratio === '16:9') return 'w-full max-w-[340px] aspect-video';
  if (ratio === '1:1') return 'w-[220px] sm:w-[240px] aspect-square';
  if (ratio === '4:5') return 'w-[200px] sm:w-[220px] aspect-[4/5]';
  return 'w-[175px] sm:w-[195px] aspect-[9/16]';
}

export function formatStyleArtifactMarkdown(payload: StyleArtifactCardPayload, title: string): string {
  const extractedStr = payload.extractedCount !== null ? String(payload.extractedCount) : 'not available';
  const totalStr = payload.totalCount !== null ? String(payload.totalCount) : 'not available';
  const neededStr = payload.neededCount !== null ? String(payload.neededCount) : 'not available';
  const lines = [
    `# ${payload.styleName || title}`,
    `- Revision: ${payload.revisionLabel || 'not available'}`,
    `- Dimension: ${payload.dimensionTag || 'not available'}`,
    `- Visibility: ${payload.visibilityTag || 'not available'}`,
    `- Extracted: ${extractedStr}/${totalStr} (${neededStr} needed)`,
  ];
  if (payload.evidenceCoveragePct !== null && payload.evidenceCoveragePct !== undefined) {
    lines.push(`- Evidence Coverage: ${payload.evidenceCoveragePct}%`);
  }
  if (payload.description) {
    lines.push(`- Description: ${payload.description}`);
  }
  if (payload.highlights && payload.highlights.length > 0) {
    lines.push('', '## Highlights');
    for (const h of payload.highlights) {
      lines.push(`- **${h.label}**: ${h.value}`);
    }
  }
  return lines.join('\n');
}

export const StyleArtifactCardView: React.FC<
  GenerativeArtifactViewProps<StyleArtifactCardPayload>
> = ({ artifact, onAction, reController, isPrimaryArtifact = true }) => {
  const { payload } = artifact;
  const [nameInput, setNameInput] = useState(payload.styleName || '');
  const [descInput, setDescInput] = useState(payload.description || '');
  const [prodType, setProdType] = useState<'2d' | '3d' | '2.5d'>(
    payload.dimensionTag === '3D' || payload.dimensionTag?.toLowerCase() === '3d'
      ? '3d'
      : payload.dimensionTag === '2.5D' || payload.dimensionTag?.toLowerCase() === '2.5d'
        ? '2.5d'
        : '2d',
  );
  const [categoryInput, setCategoryInput] = useState(payload.styleCategory || 'Cinematic');
  const [visibilityChoice, setVisibilityChoice] = useState<'private' | 'public_review'>(
    payload.visibilityTag?.toLowerCase().includes('public') ? 'public_review' : 'private',
  );
  const [publicRightsChecked, setPublicRightsChecked] = useState(false);
  const [sampleAspectRatio, setSampleAspectRatio] = useState<SampleAspect>(
    payload.latestPreview?.aspectRatio || '9:16',
  );
  const [sampleDurationSec, setSampleDurationSec] = useState<number>(
    payload.latestPreview?.durationSec && payload.latestPreview.durationSec >= 10
      ? Math.min(30, Math.max(10, Math.round(payload.latestPreview.durationSec)))
      : 10,
  );
  const [selectedTestType, setSelectedTestType] = useState<string>('style_showcase');
  const [showStoryboardImg, setShowStoryboardImg] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setNameInput(payload.styleName || '');
    setDescInput(payload.description || '');
    if (payload.styleCategory) setCategoryInput(payload.styleCategory);
    if (payload.dimensionTag) {
      const lower = payload.dimensionTag.toLowerCase();
      setProdType(lower === '3d' ? '3d' : lower === '2.5d' ? '2.5d' : '2d');
    }
    if (payload.visibilityTag) {
      setVisibilityChoice(payload.visibilityTag.toLowerCase().includes('public') ? 'public_review' : 'private');
    }
    if (payload.latestPreview?.aspectRatio) setSampleAspectRatio(payload.latestPreview.aspectRatio);
    if (payload.latestPreview?.durationSec && payload.latestPreview.durationSec >= 10) {
      setSampleDurationSec(Math.min(30, Math.max(10, Math.round(payload.latestPreview.durationSec))));
    }
  }, [
    payload.styleId,
    payload.styleName,
    payload.description,
    payload.styleCategory,
    payload.dimensionTag,
    payload.visibilityTag,
    payload.latestPreview?.aspectRatio,
    payload.latestPreview?.durationSec,
  ]);

  const extractedLabel =
    payload.extractedCount !== null && payload.totalCount !== null
      ? `${payload.extractedCount}/${payload.totalCount} extracted`
      : 'extracted: not available';
  const neededLabel =
    payload.neededCount !== null ? `${payload.neededCount} needed` : 'needed: not available';

  const summaryLine = `${extractedLabel} · ${neededLabel}${
    payload.evidenceCoveragePct !== null && payload.evidenceCoveragePct !== undefined
      ? ` · ${payload.evidenceCoveragePct}% evidence`
      : ''
  }`;

  const badges = (
    <>
      <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-card)] text-[var(--cc-muted)]">
        {payload.revisionLabel || 'not available'}
      </span>
      <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] uppercase border border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-text)]">
        {payload.dimensionTag || 'not available'}
      </span>
      <span className="px-1.5 py-0.2 rounded-full font-mono text-[9.5px] border border-[var(--cc-border)] bg-[var(--cc-page)] text-[var(--cc-muted)]">
        {payload.visibilityTag || 'not available'}
      </span>
    </>
  );

  const handleSave = async () => {
    const trimmed = nameInput.trim();
    if (trimmed.length < 2) {
      setNotice({ ok: false, text: 'Enter a style name with at least 2 characters.' });
      return;
    }
    setNotice(null);
    await onAction('save_style_metadata', {
      styleId: payload.styleId ?? null,
      name: trimmed,
      productionType: prodType,
      styleCategory: categoryInput.trim() || 'Cinematic',
      description: descInput.trim(),
      visibilityIntent: visibilityChoice,
      submitPublic: visibilityChoice === 'public_review' && publicRightsChecked && Boolean(payload.latestPreview?.qaPassed),
      rightsConfirmed: publicRightsChecked,
    });
    setNotice({
      ok: true,
      text:
        visibilityChoice === 'public_review'
          ? publicRightsChecked && payload.latestPreview?.qaPassed
            ? 'Saved and submitted for Public Catalog review.'
            : 'Metadata saved; confirm rights and pass QA sample before public catalog submission.'
          : 'Saved privately to My Styles.',
    });
  };

  return (
    <GenerativeArtifactFrame
      artifact={artifact}
      testId={isPrimaryArtifact ? 'style-chat-artifact-card' : 'generative-artifact-style_artifact'}
      icon={<FileCode2 size={14} style={{ color: 'var(--cc-accent)' }} />}
      headerBadges={badges}
      summaryLine={summaryLine}
      copyText={formatStyleArtifactMarkdown(payload, artifact.title)}
      showExpand
    >
      {() => (
        <div className="space-y-3 text-[11.5px] min-w-0">
          {/* Coverage / Readiness Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 font-mono text-[10.5px]">
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Evidence QA</div>
              <div className="text-[var(--cc-text)] font-semibold">
                {payload.evidenceCoveragePct !== null && payload.evidenceCoveragePct !== undefined
                  ? `${payload.evidenceCoveragePct}%`
                  : 'not available'}
              </div>
            </div>
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Renderer</div>
              <div className="text-[var(--cc-text)] font-semibold">
                {payload.rendererSupportedPct !== null && payload.rendererSupportedPct !== undefined
                  ? `${payload.rendererSupportedPct}% supp.`
                  : 'not available'}
              </div>
            </div>
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Preview QA</div>
              <div
                className={
                  payload.previewQaPassed === true
                    ? 'text-emerald-400 font-semibold'
                    : 'text-[var(--cc-text)] font-semibold'
                }
              >
                {payload.previewQaPassed === true
                  ? 'Passed'
                  : payload.previewQaPassed === false
                    ? 'Pending'
                    : 'not available'}
              </div>
            </div>
            <div className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
              <div className="text-[var(--cc-muted)]">Approval</div>
              <div
                className={
                  payload.approvalApproved === true
                    ? 'text-emerald-400 font-semibold'
                    : 'text-amber-400 font-semibold'
                }
              >
                {payload.approvalApproved === true
                  ? 'Approved'
                  : payload.approvalApproved === false
                    ? 'Required'
                    : 'not available'}
              </div>
            </div>
          </div>

          {payload.highlights && payload.highlights.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {payload.highlights.map((item, idx) => (
                <div
                  key={`${item.label}-${idx}`}
                  className="p-2 rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)]/70"
                >
                  <div className="text-[10px] font-mono text-[var(--cc-muted)]">{item.label}</div>
                  <div className="text-[11px] font-medium text-[var(--cc-text)] break-words">
                    {item.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Style Test Verification & 10-30s Sample Video */}
          {payload.styleId && (
            <div
              data-testid={isPrimaryArtifact ? 'artifact-test-verification-panel' : undefined}
              className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] p-2.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 font-semibold text-[var(--cc-text)]">
                  <ShieldCheck size={13} style={{ color: 'var(--cc-accent)' }} />
                  <span>Style Test Verification &amp; 10–30s Sample Video</span>
                </div>
                <span
                  className={`px-2 py-0.2 rounded-full font-mono text-[9.5px] ${
                    payload.latestPreview?.qaPassed
                      ? 'bg-emerald-500/15 text-emerald-400'
                      : 'bg-amber-500/15 text-amber-400'
                  }`}
                >
                  {payload.latestPreview?.qaPassed ? 'QA Verified' : 'Awaiting Sample QA'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <div className="text-[10px] font-mono text-[var(--cc-muted)] uppercase">Aspect Ratio</div>
                  <div className="flex gap-1 flex-wrap">
                    {SAMPLE_RATIOS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        data-testid={isPrimaryArtifact ? `sample-ratio-${r}` : undefined}
                        onClick={() => setSampleAspectRatio(r)}
                        className={`px-2 py-1 min-h-[44px] sm:min-h-0 rounded-sm border font-mono text-[10px] cursor-pointer ${
                          sampleAspectRatio === r
                            ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-semibold'
                            : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                        }`}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[var(--cc-muted)] uppercase">
                    <span>Sample Duration</span>
                    <span className="text-[var(--cc-text)] font-semibold">{sampleDurationSec}s</span>
                  </div>
                  <input
                    type="range"
                    min={10}
                    max={30}
                    step={1}
                    data-testid={isPrimaryArtifact ? 'sample-duration-input' : undefined}
                    value={sampleDurationSec}
                    onChange={(e) => setSampleDurationSec(Number(e.target.value))}
                    className="w-full accent-[var(--cc-accent)] cursor-pointer"
                  />
                </div>

                <div className="space-y-1">
                  <div className="text-[10px] font-mono text-[var(--cc-muted)] uppercase">Verification Suite</div>
                  <select
                    value={selectedTestType}
                    onChange={(e) => setSelectedTestType(e.target.value)}
                    className="w-full px-2 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[10.5px] text-[var(--cc-text)]"
                  >
                    <option value="style_showcase">Style Showcase (Deterministic)</option>
                    <option value="typography_test">Typography &amp; Safe Zone</option>
                    <option value="motion_test">Cut Rhythm &amp; Motion</option>
                    <option value="audio_test">Audio LUFS &amp; Ducking</option>
                    <option value="full_scene_test">Full Deterministic Sequence</option>
                    <option value="script_to_video_test">Script-to-Video Alignment</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {!payload.approvalApproved && (
                  <button
                    type="button"
                    data-testid={isPrimaryArtifact ? 'artifact-approve-revision-btn' : undefined}
                    disabled={Boolean(reController?.approvingRev)}
                    onClick={() => void onAction('approve_style_revision', { styleId: payload.styleId })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] text-[10.5px] font-medium hover:bg-[var(--cc-sidebar)] disabled:opacity-45 cursor-pointer"
                  >
                    {reController?.approvingRev ? (
                      <Loader2 size={11} className="animate-spin" />
                    ) : (
                      <Check size={11} className="text-emerald-400" />
                    )}
                    <span>Approve {payload.revisionLabel || 'Revision'}</span>
                  </button>
                )}
                <button
                  type="button"
                  data-testid={isPrimaryArtifact ? 'artifact-render-sample-btn' : undefined}
                  disabled={Boolean(reController?.renderingPreview)}
                  onClick={() =>
                    void onAction('render_style_sample', {
                      styleId: payload.styleId,
                      aspectRatio: sampleAspectRatio,
                      durationSec: sampleDurationSec,
                      testType: selectedTestType,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 rounded-control text-[10.5px] font-semibold text-white disabled:opacity-45 cursor-pointer"
                  style={{ backgroundColor: 'var(--cc-accent)' }}
                >
                  {reController?.renderingPreview ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <Play size={11} />
                  )}
                  <span>Render {sampleDurationSec}s {sampleAspectRatio} &amp; Verify QA</span>
                </button>
              </div>

              {payload.latestPreview && (
                <div className="space-y-2 pt-1.5 border-t border-[var(--cc-border)]">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-mono text-[10px] text-[var(--cc-muted)]">
                      Latest Sample: {payload.latestPreview.aspectRatio} ·{' '}
                      {payload.latestPreview.durationSec !== null
                        ? `${Number(payload.latestPreview.durationSec).toFixed(1)}s`
                        : 'not available'}
                      {payload.latestPreview.width && payload.latestPreview.height
                        ? ` · ${payload.latestPreview.width}×${payload.latestPreview.height}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowStoryboardImg((p) => !p)}
                      className="px-2 py-0.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border)] text-[10px] text-[var(--cc-muted)] hover:text-[var(--cc-text)] cursor-pointer"
                    >
                      {showStoryboardImg ? 'Show Video' : 'Show Storyboard'}
                    </button>
                  </div>

                  <div className="flex flex-col md:flex-row gap-2.5 items-start">
                    <div className="flex justify-center bg-black/55 rounded-media p-2 border border-[var(--cc-border)] shrink-0">
                      {!showStoryboardImg ? (
                        <video
                          key={payload.latestPreview.id}
                          data-testid={isPrimaryArtifact ? 'artifact-preview-video' : undefined}
                          controls
                          playsInline
                          preload="metadata"
                          poster={`/api/reverse-engineering/previews/${encodeURIComponent(payload.latestPreview.id)}/media/poster`}
                          src={`/api/reverse-engineering/previews/${encodeURIComponent(payload.latestPreview.id)}/media/video`}
                          className={`${previewAspectClass(payload.latestPreview.aspectRatio)} rounded-sm bg-black object-contain`}
                        />
                      ) : (
                        <img
                          src={`/api/reverse-engineering/previews/${encodeURIComponent(payload.latestPreview.id)}/media/storyboard`}
                          alt="Verified Sample Storyboard"
                          className="w-[260px] rounded-sm object-contain bg-black"
                        />
                      )}
                    </div>

                    {payload.latestPreview.qaChecks && payload.latestPreview.qaChecks.length > 0 && (
                      <div
                        data-testid={isPrimaryArtifact ? 'artifact-qa-checks' : undefined}
                        className="flex-1 w-full space-y-1 min-w-0"
                      >
                        <div className="text-[10px] font-mono uppercase text-[var(--cc-muted)]">
                          Verification QA Checks
                        </div>
                        {payload.latestPreview.qaChecks.map((chk, idx) => (
                          <div
                            key={idx}
                            className="px-2 py-1 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)] flex items-center justify-between gap-2 text-[10px] font-mono"
                          >
                            <span className="truncate text-[var(--cc-text)]">{chk.check}</span>
                            <span className={chk.passed ? 'text-emerald-400 shrink-0' : 'text-rose-400 shrink-0'}>
                              {chk.passed ? 'PASS' : 'FAIL'} · {chk.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Save Metadata & Apply to Create / Edit Mode */}
          {payload.styleId && (
            <div
              data-testid={isPrimaryArtifact ? 'artifact-save-launch-panel' : undefined}
              className="rounded-md border border-[var(--cc-border)] bg-[var(--cc-page)] p-2.5 space-y-2.5"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                    Style Name
                  </label>
                  <input
                    type="text"
                    data-testid={isPrimaryArtifact ? 'artifact-style-name-input' : undefined}
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="Name your video style..."
                    className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11.5px] text-[var(--cc-text)] focus:outline-none focus:border-[var(--cc-accent)]"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                    Style Type &amp; Category
                  </label>
                  <div className="flex items-center gap-1.5">
                    <div className="flex rounded-md border border-[var(--cc-border)] bg-[var(--cc-sidebar)] p-0.5 shrink-0">
                      {(['2d', '3d', '2.5d'] as const).map((pt) => (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => setProdType(pt)}
                          className={`px-2 py-1 rounded-sm text-[10px] font-mono uppercase cursor-pointer ${
                            prodType === pt
                              ? 'bg-[var(--cc-accent)]/20 text-[var(--cc-text)] font-semibold'
                              : 'text-[var(--cc-muted)]'
                          }`}
                        >
                          {pt}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={categoryInput}
                      onChange={(e) => setCategoryInput(e.target.value)}
                      list={isPrimaryArtifact ? 're-style-cat-dl' : undefined}
                      className="flex-1 min-w-0 px-2 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)]"
                    />
                    {isPrimaryArtifact && (
                      <datalist id="re-style-cat-dl">
                        {SUGGESTED_CATEGORIES.map((c) => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-mono uppercase text-[var(--cc-muted)] mb-1">
                  Description &amp; Creative Notes
                </label>
                <input
                  type="text"
                  data-testid={isPrimaryArtifact ? 'artifact-style-desc-input' : undefined}
                  value={descInput}
                  onChange={(e) => setDescInput(e.target.value)}
                  placeholder="Describe color, cut cadence, caption placement, or target production use..."
                  className="w-full px-2.5 py-1.5 rounded-control border border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[11px] text-[var(--cc-text)]"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--cc-border)]/70">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-mono uppercase text-[var(--cc-muted)]">Visibility:</span>
                  <button
                    type="button"
                    data-testid={isPrimaryArtifact ? 'artifact-visibility-private' : undefined}
                    onClick={() => setVisibilityChoice('private')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-sm border text-[10.5px] cursor-pointer ${
                      visibilityChoice === 'private'
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-medium'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                    }`}
                  >
                    <Lock size={10} />
                    <span>Private</span>
                  </button>
                  <button
                    type="button"
                    data-testid={isPrimaryArtifact ? 'artifact-visibility-public' : undefined}
                    onClick={() => setVisibilityChoice('public_review')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[44px] sm:min-h-0 rounded-sm border text-[10.5px] cursor-pointer ${
                      visibilityChoice === 'public_review'
                        ? 'border-[var(--cc-accent)] bg-[var(--cc-accent)]/15 text-[var(--cc-text)] font-medium'
                        : 'border-[var(--cc-border)] bg-[var(--cc-sidebar)] text-[var(--cc-muted)]'
                    }`}
                  >
                    <Globe size={10} />
                    <span>Public Catalog</span>
                  </button>
                </div>

                <button
                  type="button"
                  data-testid={isPrimaryArtifact ? 'artifact-save-style-btn' : undefined}
                  disabled={Boolean(reController?.savingMetadata || reController?.submittingPublic)}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-card)] hover:bg-[var(--cc-sidebar)] text-[11px] font-semibold text-[var(--cc-text)] disabled:opacity-45 cursor-pointer"
                >
                  {(reController?.savingMetadata || reController?.submittingPublic) ? (
                    <Loader2 size={11} className="animate-spin" />
                  ) : (
                    <CheckCircle2 size={11} className="text-emerald-400" />
                  )}
                  <span>{visibilityChoice === 'public_review' ? 'Save & Submit Public' : 'Save Private Style'}</span>
                </button>
              </div>

              {visibilityChoice === 'public_review' && (
                <label className="flex items-start gap-2 text-[10.5px] text-[var(--cc-muted)] cursor-pointer p-2 rounded-sm border border-[var(--cc-border)] bg-[var(--cc-sidebar)]">
                  <input
                    type="checkbox"
                    checked={publicRightsChecked}
                    onChange={(e) => setPublicRightsChecked(e.target.checked)}
                    className="mt-0.5 accent-[var(--cc-accent)]"
                  />
                  <span>
                    Certify rights ownership and submit passing 10–30s demo preview for catalog review.
                  </span>
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[var(--cc-border)]">
                <button
                  type="button"
                  data-testid={isPrimaryArtifact ? 'artifact-launch-create-btn' : undefined}
                  disabled={Boolean(reController?.applyingMode !== null && reController?.applyingMode !== undefined)}
                  onClick={() =>
                    void onAction('apply_style_to_mode', { styleId: payload.styleId!, mode: 'create' })
                  }
                  className="p-2.5 min-h-[44px] rounded-md border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-accent)] text-left transition-colors disabled:opacity-45 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[11px] text-[var(--cc-text)]">
                    <Sparkles size={12} style={{ color: 'var(--cc-accent)' }} />
                    <span>Create Mode</span>
                  </div>
                  <div className="text-[10px] text-[var(--cc-muted)] mt-0.5">
                    Generate full video with script &amp; voiceover in this extracted style.
                  </div>
                </button>

                <button
                  type="button"
                  data-testid={isPrimaryArtifact ? 'artifact-launch-edit-btn' : undefined}
                  disabled={Boolean(reController?.applyingMode !== null && reController?.applyingMode !== undefined)}
                  onClick={() =>
                    void onAction('apply_style_to_mode', { styleId: payload.styleId!, mode: 'edit' })
                  }
                  className="p-2.5 min-h-[44px] rounded-md border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] hover:border-[var(--cc-accent)] text-left transition-colors disabled:opacity-45 cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-[11px] text-[var(--cc-text)]">
                    <Scissors size={12} style={{ color: 'var(--cc-accent)' }} />
                    <span>Edit Mode</span>
                  </div>
                  <div className="text-[10px] text-[var(--cc-muted)] mt-0.5">
                    Apply this style onto your raw footage cleanly.
                  </div>
                </button>
              </div>

              {notice && (
                <div
                  className={`text-[10.5px] px-2.5 py-1.5 rounded-sm border ${
                    notice.ok
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {notice.text}
                </div>
              )}
            </div>
          )}

          {payload.actions && payload.actions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {payload.actions.map((act, idx) => (
                <button
                  key={`${act.actionId}-${idx}`}
                  type="button"
                  disabled={act.disabled}
                  onClick={() => void onAction(act.actionId, act.params)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[44px] sm:min-h-0 rounded-control border border-[var(--cc-border-strong)] bg-[var(--cc-sidebar)] text-[11px] font-medium text-[var(--cc-text)] hover:border-[var(--cc-accent)] cursor-pointer disabled:opacity-45"
                >
                  <span>{act.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </GenerativeArtifactFrame>
  );
};
