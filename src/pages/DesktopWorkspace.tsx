import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../components/Icons';
import { Logo } from '../components/logo';
import {
  Alert,
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  SectionHeader,
  Select,
  Switch,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui';
import {
  desktopApi,
  isTauriDesktop,
  type AiPatchProposal,
  type CatalogToolSpec,
  type CuratedSkillSpec,
  type DesktopAppInfo,
  type DesktopCapabilitiesReport,
  type DesktopProjectDiskUsage,
  type DesktopProjectOpenBundle,
  type DesktopProjectSummary,
  type DesktopSettings,
  type DesktopUpdateStatus,
  type InstallPreview,
  type InstalledSkillRecord,
  type InstalledToolRecord,
  type LocalRenderResult,
  type PatchDryRunPreview,
  type ReverseAnalyzeResult,
} from '../lib/desktop-bridge';

type WorkspaceTab = 'create' | 'reverse' | 'revisions' | 'tools' | 'system';

const ASPECT_PRESETS: Record<string, { label: string; width: number; height: number; ratio: string }> = {
  preview_portrait: { label: '9:16 Fast Preview (540x960)', width: 540, height: 960, ratio: '9:16' },
  shorts_hd: { label: '9:16 Shorts HD (1080x1920)', width: 1080, height: 1920, ratio: '9:16' },
  landscape_hd: { label: '16:9 Landscape HD (1920x1080)', width: 1920, height: 1080, ratio: '16:9' },
};

function makeNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '');
  }
  return `nonce_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

export default function DesktopWorkspace() {
  const { push } = useToast();
  const isDesktop = isTauriDesktop();

  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(null);
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [updateStatus, setUpdateStatus] = useState<DesktopUpdateStatus | null>(null);
  const [capabilities, setCapabilities] = useState<DesktopCapabilitiesReport | null>(null);
  const [probingCaps, setProbingCaps] = useState(false);

  const [projects, setProjects] = useState<DesktopProjectSummary[]>([]);
  const [activeId, setActiveId] = useState<string>('');
  const [bundle, setBundle] = useState<DesktopProjectOpenBundle | null>(null);
  const [diskUsage, setDiskUsage] = useState<DesktopProjectDiskUsage | null>(null);

  const [curatedSkills, setCuratedSkills] = useState<CuratedSkillSpec[]>([]);
  const [installedSkills, setInstalledSkills] = useState<InstalledSkillRecord[]>([]);
  const [catalogTools, setCatalogTools] = useState<CatalogToolSpec[]>([]);
  const [installedTools, setInstalledTools] = useState<InstalledToolRecord[]>([]);

  // Simple creation & patch composer state
  const [newTitle, setNewTitle] = useState('Desktop Launch Short');
  const [newPreset, setNewPreset] = useState('preview_portrait');
  const [editTitleInput, setEditTitleInput] = useState('');
  const [selectedSkillId, setSelectedSkillId] = useState('kinetic_typography_cards');
  const [scriptTitle, setScriptTitle] = useState('Ideas Into Motion');
  const [narrationText, setNarrationText] = useState('Framora renders deterministic video safely inside Windows AppContainer.');
  const [sceneEngine, setSceneEngine] = useState<'python_pillow' | 'blender'>('python_pillow');
  const [patchSummary, setPatchSummary] = useState('Update card scene and narration script');
  const [patchPreview, setPatchPreview] = useState<PatchDryRunPreview | null>(null);
  const [lastProposal, setLastProposal] = useState<AiPatchProposal | null>(null);
  const [rendering, setRendering] = useState(false);
  const [renderResult, setRenderResult] = useState<LocalRenderResult | null>(null);

  // Reverse-analyze local video file state (never URL downloaders)
  const [reversePath, setReversePath] = useState('');
  const [reversing, setReversing] = useState(false);
  const [reverseResult, setReverseResult] = useState<ReverseAnalyzeResult | null>(null);

  // Advanced mode asset / archive / tool store controls
  const [tab, setTab] = useState<WorkspaceTab>('create');
  const [assetPath, setAssetPath] = useState('');
  const [assetRole, setAssetRole] = useState('visual');
  const [assetRights, setAssetRights] = useState(false);
  const [importZipPath, setImportZipPath] = useState('');
  const [lastExportPath, setLastExportPath] = useState('');
  const [commandInput, setCommandInput] = useState('pip install pillow==13.0.0');
  const [toolPreview, setToolPreview] = useState<InstallPreview | null>(null);
  const [toolLogView, setToolLogView] = useState<string>('');
  const [installingTool, setInstallingTool] = useState(false);
  const [updateFeedInput, setUpdateFeedInput] = useState('');
  const [diagnosticsTail, setDiagnosticsTail] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const startupReportedRef = useRef(false);

  const advancedMode = Boolean(settings?.advancedToolsEnabled);

  const refreshOpenProject = useCallback(async (projectId: string) => {
    if (!isDesktop || !projectId) return;
    const [b, d] = await Promise.all([
      desktopApi.projectOpen(projectId),
      desktopApi.projectDiskUsage(projectId),
    ]);
    setBundle(b);
    setDiskUsage(d);
    setEditTitleInput(b.manifest.title);
    const scrTitle = typeof b.script?.title === 'string' ? b.script.title : '';
    const scrNarr = typeof b.script?.narrationText === 'string' ? b.script.narrationText : '';
    if (scrTitle) setScriptTitle(scrTitle);
    if (scrNarr) setNarrationText(scrNarr);
    setPatchPreview(null);
  }, [isDesktop]);

  const loadWorkspace = useCallback(async (preferredProjectId?: string) => {
    if (!isDesktop) return;
    setErrorBanner(null);
    const navTiming =
      typeof performance !== 'undefined'
        ? (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined)
        : undefined;
    const domReadyRelMs =
      navTiming && navTiming.domContentLoadedEventEnd > 0
        ? navTiming.domContentLoadedEventEnd
        : typeof performance !== 'undefined'
          ? performance.now()
          : null;

    let firstPaintRelMs: number | null = null;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        firstPaintRelMs = typeof performance !== 'undefined' ? performance.now() : null;
      });
    }

    try {
      // Critical startup path: load minimal shell & project list immediately without waiting for catalogs/tools.
      const [info, cfg, projs] = await Promise.all([
        desktopApi.appInfo(),
        desktopApi.getSettings(),
        desktopApi.projectList(),
      ]);
      setAppInfo(info);
      setSettings(cfg);
      setUpdateFeedInput(cfg.updateFeedOrigin ?? '');
      setProjects(projs);

      const candidateId = preferredProjectId ?? activeIdRef.current;
      const targetId =
        candidateId && projs.some((p) => p.id === candidateId) ? candidateId : projs[0]?.id ?? '';
      setActiveId(targetId);

      if (!startupReportedRef.current) {
        startupReportedRef.current = true;
        const interactiveRelMs = typeof performance !== 'undefined' ? performance.now() : null;
        void desktopApi
          .reportStartupMetrics({
            domReadyRelMs,
            firstPaintRelMs: firstPaintRelMs ?? interactiveRelMs,
            workspaceInteractiveRelMs: interactiveRelMs,
          })
          .catch(() => {});
      }

      // Defer secondary metadata & active project hydration off critical first render.
      void Promise.all([
        desktopApi.updateStatus().then(setUpdateStatus),
        desktopApi.skillsListCurated().then(setCuratedSkills),
        desktopApi.skillsListInstalled().then(setInstalledSkills),
        desktopApi.toolsListCatalog().then(setCatalogTools),
        desktopApi.toolsListInstalled().then(setInstalledTools),
        targetId
          ? refreshOpenProject(targetId)
          : Promise.resolve().then(() => {
              setBundle(null);
              setDiskUsage(null);
            }),
      ]).catch((e) => {
        setErrorBanner(e instanceof Error ? e.message : String(e));
      });
    } catch (e) {
      setErrorBanner(e instanceof Error ? e.message : String(e));
    }
  }, [isDesktop, refreshOpenProject]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const handleToggleAdvanced = async (nextAdv: boolean) => {
    if (!settings) return;
    try {
      const updated = await desktopApi.updateSettings({ ...settings, advancedToolsEnabled: nextAdv });
      setSettings(updated);
      if (!nextAdv && (tab === 'revisions' || tab === 'tools' || tab === 'system')) {
        setTab('create');
      }
      push({ tone: 'success', title: nextAdv ? 'Advanced Mode Enabled' : 'Simple Mode Active' });
    } catch (e) {
      setErrorBanner(String(e));
    }
  };

  const handleProbeEngines = async () => {
    setProbingCaps(true);
    setErrorBanner(null);
    try {
      const cap = await desktopApi.desktopCapabilities(true);
      setCapabilities(cap);
      push({ tone: 'success', title: 'AppContainer engine probe complete' });
    } catch (e) {
      setErrorBanner(String(e));
    } finally {
      setProbingCaps(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    try {
      const preset = ASPECT_PRESETS[newPreset] ?? ASPECT_PRESETS.preview_portrait;
      const created = await desktopApi.projectCreate({
        title: newTitle.trim() || 'Untitled Video',
        aspectRatio: preset.ratio,
        width: preset.width,
        height: preset.height,
        fpsNum: 30,
        fpsDen: 1,
      });
      setActiveId(created.id);
      await loadWorkspace(created.id);
      push({ tone: 'success', title: 'Created local project', description: created.title });
    } catch (e2) {
      setErrorBanner(String(e2));
    }
  };

  const handlePreviewPatch = async () => {
    if (!bundle) return;
    setErrorBanner(null);
    const proposal: AiPatchProposal = {
      summary: patchSummary.trim() || 'Update scenes and narration script',
      skillId: selectedSkillId,
      baseRevisionId: bundle.manifest.activeRevisionId,
      baseContentHash: bundle.currentContentHash,
      proposedBy: 'human_user',
      operations: [
        {
          op: 'set_script',
          title: scriptTitle.trim() || bundle.manifest.title,
          narrationText: narrationText.trim(),
          segments: ['Hook Card', 'Main Sequence'],
        },
        {
          op: 'set_timeline_scenes',
          scenes: [
            {
              index: 0,
              durationSec: 2.0,
              title: scriptTitle.trim() || bundle.manifest.title,
              bodyText: 'Prepared inside local workspace',
              engineId: sceneEngine,
            },
            {
              index: 1,
              durationSec: 2.0,
              title: 'Verified Render Pass',
              bodyText: 'Isolated in Windows AppContainer',
              engineId: 'python_pillow',
            },
          ],
        },
      ],
    };
    try {
      const preview = await desktopApi.skillsPreviewPatch(bundle.manifest.id, proposal);
      setLastProposal(proposal);
      setPatchPreview(preview);
      push({ tone: 'info', title: 'Dry-run diff ready for approval' });
    } catch (e) {
      setErrorBanner(String(e));
    }
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle) return;
    setErrorBanner(null);
    try {
      const updated = await desktopApi.projectUpdateMetadata({
        projectId: bundle.manifest.id,
        title: editTitleInput,
      });
      await loadWorkspace(updated.id);
      push({ tone: 'success', title: `Updated metadata: ${updated.title}` });
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleSaveDraft = async () => {
    if (!bundle) return;
    setErrorBanner(null);
    try {
      await desktopApi.projectSaveAutosave(bundle.manifest.id, {
        scriptTitle,
        narrationText,
        patchSummary,
        sceneEngine,
      });
      await refreshOpenProject(bundle.manifest.id);
      push({ tone: 'success', title: 'Draft snapshot saved' });
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleRestoreDraft = () => {
    const p = bundle?.autosaveDraft?.payload as Record<string, unknown> | undefined;
    if (!p) return;
    if (typeof p.scriptTitle === 'string') setScriptTitle(p.scriptTitle);
    if (typeof p.narrationText === 'string') setNarrationText(p.narrationText);
    if (typeof p.patchSummary === 'string') setPatchSummary(p.patchSummary);
    push({ tone: 'info', title: 'Restored draft fields into editor' });
  };

  const handleApproveAndApplyPatch = async () => {
    if (!bundle || !patchPreview || !lastProposal) return;
    setErrorBanner(null);
    try {
      const applied = await desktopApi.skillsApproveAndApplyPatch(bundle.manifest.id, {
        proposal: lastProposal,
        expectedProposalSha256: patchPreview.proposalSha256,
        actor: 'human_user',
        approvalNonce: makeNonce(),
      });
      await loadWorkspace(bundle.manifest.id);
      push({
        tone: 'success',
        title: `Approved revision ${applied.revision.revisionId}`,
      });
    } catch (e) {
      setErrorBanner(String(e));
    }
  };

  const handleRollback = async (revisionId: string) => {
    if (!bundle) return;
    setErrorBanner(null);
    try {
      const rb = await desktopApi.skillsRollbackPatch(bundle.manifest.id, revisionId);
      await loadWorkspace(bundle.manifest.id);
      push({ tone: 'success', title: `Rolled back cleanly (${rb.revision.revisionId})` });
    } catch (e) {
      setErrorBanner(String(e));
    }
  };

  const handleLocalRender = async () => {
    if (!bundle) return;
    setRendering(true);
    setErrorBanner(null);
    try {
      const res = await desktopApi.desktopRenderProject({
        projectId: bundle.manifest.id,
        expectedContentHash: bundle.currentContentHash,
        requireVoiceover: false,
        allowHardware: true,
      });
      setRenderResult(res);
      await refreshOpenProject(bundle.manifest.id);
      push({ tone: 'success', title: 'Render passed FFprobe QA', description: res.outputRelPath });
    } catch (e) {
      setErrorBanner(String(e));
    } finally {
      setRendering(false);
    }
  };

  const handleReverseAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle) return;
    setReversing(true);
    setErrorBanner(null);
    try {
      const res = await desktopApi.desktopReverseAnalyzeFile(bundle.manifest.id, reversePath);
      setReverseResult(res);
      await refreshOpenProject(bundle.manifest.id);
      push({ tone: 'success', title: 'Local video breakdown complete' });
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setReversing(false);
    }
  };

  const handleImportAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bundle) return;
    setErrorBanner(null);
    try {
      const asset = await desktopApi.projectImportAsset({
        projectId: bundle.manifest.id,
        sourceFilePath: assetPath,
        role: assetRole,
        rightsConfirmed: assetRights,
      });
      setAssetPath('');
      await refreshOpenProject(bundle.manifest.id);
      push({ tone: 'success', title: `Imported asset ${asset.originalName}` });
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handlePreviewStoreTool = async (toolId: string, isUpdate = false) => {
    setErrorBanner(null);
    try {
      const prev = await desktopApi.toolsPreviewStoreInstall({ toolId, isUpdate });
      setToolPreview(prev);
    } catch (e) {
      setErrorBanner(String(e));
    }
  };

  const handlePreviewCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    try {
      const prev = await desktopApi.toolsPreviewCommandInstall(commandInput);
      setToolPreview(prev);
    } catch (err) {
      setErrorBanner(String(err));
    }
  };

  const handleApproveAndInstallTool = async () => {
    if (!toolPreview) return;
    setInstallingTool(true);
    setErrorBanner(null);
    try {
      const trigger = toolPreview.isCommandMode ? 'advanced_user_command_bar' : 'interactive_user_click';
      const receipt = await desktopApi.toolsApprovePreview(toolPreview.previewId, trigger);
      const installed = await desktopApi.toolsExecuteInstall(receipt);
      setToolPreview(null);
      await loadWorkspace();
      push({ tone: 'success', title: `Installed ${installed.toolId}@${installed.version}` });
    } catch (err) {
      setErrorBanner(String(err));
    } finally {
      setInstallingTool(false);
    }
  };

  const tabItems = useMemo(() => {
    const base: { id: WorkspaceTab; label: string }[] = [
      { id: 'create', label: 'Create & Render' },
      { id: 'reverse', label: 'Reverse Breakdown' },
    ];
    if (advancedMode) {
      base.push(
        { id: 'revisions', label: 'Revisions & Assets' },
        { id: 'tools', label: 'Tool Store & Skills' },
        { id: 'system', label: 'Engines & System' },
      );
    }
    return base;
  }, [advancedMode]);

  if (!isDesktop) {
    return (
      <div className="min-h-screen bg-bg text-ink p-8 flex items-center justify-center">
        <Card className="max-w-lg p-6 space-y-4">
          <Logo size={24} />
          <h1 className="text-xl font-semibold">FRAMORA Desktop Runtime Required</h1>
          <p className="text-sm text-muted">
            This local offline studio connects strictly to the FRAMORA Windows desktop shell. Launch the desktop
            application window to create and render projects inside AppContainer.
          </p>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-bg text-ink flex flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-toast focus:px-3 focus:py-2 focus:rounded-control focus:bg-surface focus:text-ink focus:border focus:border-accent"
      >
        Skip to main content
      </a>

      <header className="h-14 border-b border-line bg-sidebar px-6 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <Logo size={22} />
          <Badge tone="accent">Desktop Local Sandbox</Badge>
          {appInfo && (
            <span className="text-xs text-muted">
              v{appInfo.version} ({appInfo.os}/{appInfo.arch})
            </span>
          )}
        </div>
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-muted">Advanced Mode</span>
            <Switch
              checked={advancedMode}
              onChange={(v) => void handleToggleAdvanced(v)}
              label="Toggle Advanced Mode"
            />
          </div>
          <Button
            size="sm"
            variant="secondary"
            loading={probingCaps}
            onClick={() => void handleProbeEngines()}
            icon={<Icon.shield size={14} />}
          >
            Probe Engines
          </Button>
        </div>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[290px_1fr]">
        <aside className="border-r border-line bg-sidebar p-4 space-y-5">
          <div>
            <h1 className="text-base font-semibold">FRAMORA Studio</h1>
            <p className="text-xs text-muted mt-0.5">Where Ideas Become Motion.</p>
          </div>

          <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-2.5 card p-3">
            <div className="text-xs font-semibold text-ink">New Local Project</div>
            <Input
              aria-label="Project title"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Project title"
            />
            <Select
              aria-label="Project format preset"
              value={newPreset}
              onChange={(e) => setNewPreset(e.target.value)}
            >
              {Object.entries(ASPECT_PRESETS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
            <Button type="submit" size="sm" variant="primary" className="w-full" icon={<Icon.plus size={14} />}>
              Create Project
            </Button>
          </form>

          <div className="space-y-2">
            <div className="text-xs font-semibold text-muted uppercase tracking-wider">Projects ({projects.length})</div>
            {projects.length === 0 ? (
              <p className="text-xs text-muted">No local projects yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {projects.map((p) => {
                  const selected = p.id === activeId;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveId(p.id);
                          void refreshOpenProject(p.id);
                        }}
                        className={`w-full text-left px-3 py-2 rounded-sm border text-xs transition-colors ${
                          selected
                            ? 'bg-accentsoft border-accent text-ink font-medium'
                            : 'bg-surface border-line text-ink hover:bg-hover'
                        }`}
                      >
                        <div className="truncate">{p.title}</div>
                        <div className="text-[11px] text-muted mt-0.5">
                          {p.width}x{p.height} · {p.activeRevisionId ? 'Approved' : 'Draft'}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        <main id="main-content" tabIndex={-1} className="p-6 space-y-5 overflow-y-auto focus:outline-none">
          {errorBanner && (
            <Alert
              tone="danger"
              title="Action blocked"
              action={
                <Button size="sm" variant="ghost" onClick={() => setErrorBanner(null)}>
                  Dismiss
                </Button>
              }
            >
              {errorBanner}
            </Alert>
          )}

          {bundle?.autosaveDraft && (
            <Alert
              tone="warn"
              title="Unsaved draft recovery available"
              action={
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="primary" onClick={handleRestoreDraft}>
                    Restore Draft
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      void desktopApi.projectRecoverAutosave(bundle.manifest.id, true).then(() =>
                        refreshOpenProject(bundle.manifest.id),
                      )
                    }
                  >
                    Clear Draft
                  </Button>
                </div>
              }
            >
              Recovered autosave snapshot from {bundle.autosaveDraft.savedAt}.
            </Alert>
          )}

          {bundle && !bundle.integrityOk && (
            <Alert tone="danger" title="Asset integrity verification failed">
              {bundle.integrityErrors.join(' · ')}
            </Alert>
          )}

          <Tabs<WorkspaceTab>
            tabs={tabItems}
            value={tab}
            onChange={setTab}
            label="Desktop studio views"
          />

          {!bundle ? (
            <Card className="p-8">
              <EmptyState
                icon={<Icon.video size={20} />}
                title="Create or select a local project"
                description="All project assets, revisions, and renders stay strictly inside your Windows workspace."
              />
            </Card>
          ) : (
            <>
              {tab === 'create' && (
                <div className="space-y-5">
                  <Card className="p-5 space-y-4">
                    <SectionHeader
                      title={`Project: ${bundle.manifest.title}`}
                      description={`${bundle.manifest.width}x${bundle.manifest.height} · State Hash ${bundle.currentContentHash.slice(0, 12)}`}
                      action={
                        bundle.manifest.activeRevisionId ? (
                          <Badge tone="success">Approved ({bundle.manifest.activeRevisionId})</Badge>
                        ) : (
                          <Badge tone="warn">Approval Required Before Render</Badge>
                        )
                      }
                    />

                    <form onSubmit={(e) => void handleSaveMetadata(e)} className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[200px]">
                        <Input
                          aria-label="Edit project title"
                          value={editTitleInput}
                          onChange={(e) => setEditTitleInput(e.target.value)}
                          placeholder="Rename project title"
                        />
                      </div>
                      <Button type="submit" size="sm" variant="secondary">
                        Save Metadata
                      </Button>
                    </form>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <Field label="Curated Skill Workflow">
                        <Select
                          value={selectedSkillId}
                          onChange={(e) => setSelectedSkillId(e.target.value)}
                        >
                          {curatedSkills
                            .filter((s) => s.category === 'create')
                            .map((s) => (
                              <option
                                key={s.id}
                                value={s.id}
                                disabled={s.supportStatus === 'disabled'}
                              >
                                {s.name} {s.supportStatus === 'disabled' ? '(Disabled — GAP-01)' : ''}
                              </option>
                            ))}
                        </Select>
                      </Field>

                      <Field label="Scene Renderer Engine">
                        <Select
                          value={sceneEngine}
                          onChange={(e) => setSceneEngine(e.target.value as 'python_pillow' | 'blender')}
                        >
                          <option value="python_pillow">Python / Pillow Cards (AppContainerZeroCap)</option>
                          <option value="blender">Blender 4.5 LTS 3D (AppContainerZeroCap)</option>
                        </Select>
                      </Field>

                      <Field label="Script Title">
                        <Input value={scriptTitle} onChange={(e) => setScriptTitle(e.target.value)} />
                      </Field>

                      <Field label="Revision Summary">
                        <Input value={patchSummary} onChange={(e) => setPatchSummary(e.target.value)} />
                      </Field>
                    </div>

                    <Field label="Narration Script (Kokoro offline TTS if available)">
                      <Textarea
                        rows={3}
                        value={narrationText}
                        onChange={(e) => setNarrationText(e.target.value)}
                      />
                    </Field>

                    <div className="flex flex-wrap items-center gap-3">
                      <Button variant="secondary" onClick={() => void handleSaveDraft()}>
                        Save Draft
                      </Button>
                      <Button variant="secondary" onClick={() => void handlePreviewPatch()}>
                        Preview Changes
                      </Button>
                      <Button
                        variant="primary"
                        disabled={!bundle.manifest.activeRevisionId || rendering}
                        loading={rendering}
                        onClick={() => void handleLocalRender()}
                        icon={<Icon.play size={14} />}
                      >
                        Render Video Locally
                      </Button>
                    </div>

                    {patchPreview && (
                      <Card className="p-4 bg-subtle border-line-strong space-y-3">
                        <div className="flex items-center justify-between">
                          <div className="text-sm font-semibold">Pending Revision Preview</div>
                          <Badge tone="accent">SHA {patchPreview.proposalSha256.slice(0, 12)}</Badge>
                        </div>
                        <div className="text-xs text-muted">
                          Changed files: {patchPreview.changedFiles.join(', ')} · Resolution{' '}
                          {patchPreview.proposedWidth}x{patchPreview.proposedHeight}
                        </div>
                        {advancedMode && (
                          <pre className="text-[11px] bg-surface border border-line p-3 rounded-sm overflow-x-auto max-h-48">
                            {JSON.stringify(patchPreview.afterTimeline, null, 2)}
                          </pre>
                        )}
                        <Button variant="primary" size="sm" onClick={() => void handleApproveAndApplyPatch()}>
                          Approve & Commit Revision
                        </Button>
                      </Card>
                    )}

                    {renderResult && (
                      <Alert tone="success" title="Render Complete & QA Verified">
                        <div className="text-xs space-y-1">
                          <div>File: {renderResult.outputFullPath}</div>
                          <div>
                            {renderResult.qaReport.width}x{renderResult.qaReport.height} ·{' '}
                            {renderResult.qaReport.durationSec}s · {renderResult.qaReport.videoCodec}/
                            {renderResult.qaReport.audioCodec ?? 'none'} · fullDecodePass=
                            {String(renderResult.qaReport.fullDecodePass)}
                          </div>
                          <div>SHA-256: {renderResult.qaReport.sha256}</div>
                        </div>
                      </Alert>
                    )}

                    {bundle.latestOutputs.length > 0 && (
                      <div className="text-xs text-muted">
                        Saved outputs: {bundle.latestOutputs.join(', ')}
                      </div>
                    )}
                  </Card>
                </div>
              )}

              {tab === 'reverse' && (
                <Card className="p-5 space-y-4">
                  <SectionHeader
                    title="Local Video Reverse Breakdown"
                    description="Analyze a local video file you supply using PySceneDetect, OpenCV, and Faster-Whisper inside AppContainerZeroCap. URL downloaders are disabled."
                  />
                  <form onSubmit={(e) => void handleReverseAnalyze(e)} className="flex flex-col sm:flex-row gap-3">
                    <div className="flex-1">
                      <Input
                        aria-label="Local video path"
                        value={reversePath}
                        onChange={(e) => setReversePath(e.target.value)}
                        placeholder="D:\videos\sample.mp4"
                      />
                    </div>
                    <Button type="submit" variant="primary" loading={reversing}>
                      Analyze Local File
                    </Button>
                  </form>
                  {reverseResult && (
                    <div className="space-y-2 text-xs bg-subtle p-4 rounded-sm border border-line">
                      <div className="font-semibold">Report: {reverseResult.reportRelPath}</div>
                      <div>
                        {reverseResult.visionReport.width}x{reverseResult.visionReport.height} ·{' '}
                        {reverseResult.visionReport.decodedFrames} frames ·{' '}
                        {reverseResult.visionReport.sceneCount} detected cuts
                      </div>
                      {reverseResult.transcriptReport && (
                        <div>
                          Transcript ({reverseResult.transcriptReport.language},{' '}
                          {reverseResult.transcriptReport.wordCount} words):{' '}
                          {reverseResult.transcriptReport.text}
                        </div>
                      )}
                    </div>
                  )}
                </Card>
              )}

              {advancedMode && tab === 'revisions' && (
                <div className="space-y-5">
                  <Card className="p-5 space-y-3">
                    <SectionHeader
                      title="Immutable Revision History"
                      description="Every approved revision records an immutable hash. Rollback creates a forward revision preserving full history."
                    />
                    {bundle.revisions.length === 0 ? (
                      <p className="text-xs text-muted">No committed revisions yet.</p>
                    ) : (
                      <ul className="space-y-2">
                        {bundle.revisions.map((r) => (
                          <li
                            key={r.revisionId}
                            className="p-3 border border-line rounded-sm bg-surface flex items-center justify-between gap-3"
                          >
                            <div className="text-xs">
                              <div className="font-medium">
                                {r.revisionId} — {r.summary}
                              </div>
                              <div className="text-muted">
                                Hash {r.contentHash.slice(0, 12)} · {r.approvedAt}
                                {r.rolledBackFrom ? ` · Rollback from ${r.rolledBackFrom}` : ''}
                              </div>
                            </div>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void handleRollback(r.revisionId)}
                            >
                              Roll Back Here
                            </Button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </Card>

                  <Card className="p-5 space-y-3">
                    <SectionHeader title="Local Assets & Archive Management" />
                    <form onSubmit={(e) => void handleImportAsset(e)} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                      <Field label="Local Media File Path">
                        <Input value={assetPath} onChange={(e) => setAssetPath(e.target.value)} placeholder="D:\media\clip.png" />
                      </Field>
                      <Field label="Role">
                        <Select value={assetRole} onChange={(e) => setAssetRole(e.target.value)}>
                          <option value="visual">visual</option>
                          <option value="audio">audio</option>
                          <option value="brand">brand</option>
                        </Select>
                      </Field>
                      <div className="flex items-center gap-3">
                        <Switch checked={assetRights} onChange={setAssetRights} label="Confirm local usage rights" />
                        <span className="text-xs text-muted">Rights OK</span>
                        <Button type="submit" size="sm" variant="primary">Import</Button>
                      </div>
                    </form>
                    <div className="flex items-center justify-between gap-2 text-xs text-muted">
                      <span>
                        Registered assets: {bundle.assets.length} · Disk:{' '}
                        {diskUsage ? `${Math.round(diskUsage.totalBytes / 1024)} KB` : '—'}
                      </span>
                      <Badge tone={bundle.integrityOk ? 'success' : 'danger'}>
                        {bundle.integrityOk ? 'Integrity Verified' : 'Integrity Failed'}
                      </Badge>
                    </div>
                    {bundle.assets.length > 0 && (
                      <ul className="space-y-1.5">
                        {bundle.assets.map((a) => (
                          <li key={a.assetId} className="p-2 border border-line rounded-sm bg-surface text-xs flex items-center justify-between gap-2">
                            <span className="truncate font-medium">{a.originalName} ({a.role})</span>
                            <span className="text-muted font-mono">sha256:{a.sha256.slice(0, 12)} · {a.bytes} B</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void desktopApi
                            .projectVerifyIntegrity(bundle.manifest.id)
                            .then((rep) => {
                              void refreshOpenProject(bundle.manifest.id);
                              push({
                                tone: rep.ok ? 'success' : 'error',
                                title: rep.ok ? `Verified ${rep.checkedAssets} asset(s)` : 'Asset integrity failure',
                                description: rep.ok ? `${rep.verifiedBytes} bytes SHA-256 verified` : rep.errors.join('; '),
                              });
                            })
                            .catch((e) => setErrorBanner(String(e)))
                        }
                      >
                        Verify Integrity
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void desktopApi
                            .projectExportZip(bundle.manifest.id)
                            .then((p) => {
                              setLastExportPath(p);
                              setImportZipPath(p);
                              push({ tone: 'success', title: 'Exported .framora.zip', description: p });
                            })
                            .catch((e) => setErrorBanner(String(e)))
                        }
                      >
                        Export Project ZIP
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void desktopApi
                            .projectCreateBackup(bundle.manifest.id)
                            .then((n) => push({ tone: 'success', title: `Backup created: ${n}` }))
                            .catch((e) => setErrorBanner(String(e)))
                        }
                      >
                        Create Snapshot Backup
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void desktopApi
                            .projectPurgeCache(bundle.manifest.id)
                            .then((freed) => {
                              push({ tone: 'info', title: `Freed ${freed} cache bytes` });
                              void refreshOpenProject(bundle.manifest.id);
                            })
                            .catch((e) => setErrorBanner(String(e)))
                        }
                      >
                        Purge Cache
                      </Button>
                    </div>
                    {lastExportPath && (
                      <div className="text-[11px] text-muted font-mono break-all">
                        Last archive: {lastExportPath}
                      </div>
                    )}
                    <div className="flex gap-2 pt-2">
                      <Input
                        aria-label="Import archive zip path"
                        value={importZipPath}
                        onChange={(e) => setImportZipPath(e.target.value)}
                        placeholder="Import local .framora.zip path"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          void desktopApi
                            .projectImportZip(importZipPath)
                            .then((m) => {
                              setImportZipPath('');
                              setActiveId(m.id);
                              void loadWorkspace(m.id);
                              push({ tone: 'success', title: `Imported project ${m.title}` });
                            })
                            .catch((e) => setErrorBanner(String(e)))
                        }
                      >
                        Import ZIP
                      </Button>
                    </div>
                  </Card>
                </div>
              )}

              {advancedMode && tab === 'tools' && (
                <div className="space-y-5">
                  <Card className="p-5 space-y-4">
                    <SectionHeader
                      title="Curated Tool Store (Non-Admin AppContainer)"
                      description="Installs use internet ONLY during approval (`AppContainerInstallInternet`) and run offline (`AppContainerZeroCap`)."
                    />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {catalogTools.map((t) => {
                        const inst = installedTools.find((i) => i.toolId === t.id);
                        return (
                          <div key={t.id} className="p-3 border border-line rounded-sm bg-surface space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <div className="text-xs font-semibold">{t.name}</div>
                              <Badge tone={t.supportStatus === 'supported' ? 'neutral' : 'warn'}>
                                {t.supportStatus}
                              </Badge>
                            </div>
                            <div className="text-[11px] text-muted">
                              {t.version} · {t.license}
                            </div>
                            {t.copyleftWarning && <div className="text-[11px] text-warn-ink">{t.copyleftWarning}</div>}
                            {t.unsupportedReason && <div className="text-[11px] text-danger-ink">{t.unsupportedReason}</div>}
                            <div className="flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={t.supportStatus !== 'supported'}
                                onClick={() => void handlePreviewStoreTool(t.id, Boolean(inst))}
                              >
                                {inst ? 'Reinstall / Update' : 'Preview Install'}
                              </Button>
                              {inst && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() =>
                                      void desktopApi
                                        .toolsReadInstallLog(inst.toolId, inst.version)
                                        .then(setToolLogView)
                                    }
                                  >
                                    Log
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    onClick={() =>
                                      void desktopApi
                                        .toolsUninstall(inst.toolId, inst.version)
                                        .then(() => loadWorkspace())
                                    }
                                  >
                                    Uninstall
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <form onSubmit={(e) => void handlePreviewCommand(e)} className="space-y-2 pt-2 border-t border-line">
                      <div className="text-xs font-semibold">Advanced Developer Command Bar</div>
                      <div className="flex gap-2">
                        <Input
                          aria-label="Command mode install"
                          value={commandInput}
                          onChange={(e) => setCommandInput(e.target.value)}
                        />
                        <Button type="submit" size="sm" variant="secondary">
                          Preview Command
                        </Button>
                      </div>
                    </form>

                    {toolPreview && (
                      <Card className="p-4 bg-subtle border-line-strong space-y-2">
                        <div className="text-xs font-semibold">Exact Command Approval Required</div>
                        <pre className="text-[11px] bg-surface p-2 rounded-sm border border-line overflow-x-auto">
                          {toolPreview.exactCommand}
                        </pre>
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="primary"
                            loading={installingTool}
                            onClick={() => void handleApproveAndInstallTool()}
                          >
                            Approve & Install
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => setToolPreview(null)}>
                            Cancel
                          </Button>
                        </div>
                      </Card>
                    )}

                    {toolLogView && (
                      <pre className="text-[11px] bg-surface p-3 rounded-sm border border-line max-h-48 overflow-auto">
                        {toolLogView}
                      </pre>
                    )}
                  </Card>

                  <Card className="p-5 space-y-2">
                    <SectionHeader title="Skills Registry (Curated + Tier-2)" />
                    <div className="text-xs text-muted">
                      Curated: {curatedSkills.map((s) => s.id).join(', ')}
                    </div>
                    <div className="text-xs text-muted">
                      Installed Tier-2 skills: {installedSkills.length}
                    </div>
                  </Card>
                </div>
              )}

              {advancedMode && tab === 'system' && (
                <div className="space-y-5">
                  <Card className="p-5 space-y-3">
                    <SectionHeader
                      title="Engines & Hardware Capability Profile"
                      description="Run Probe Engines to test FFmpeg, Blender, Pillow, Kokoro, Faster-Whisper, and OpenCV inside AppContainerZeroCap."
                    />
                    {capabilities ? (
                      <div className="space-y-3">
                        <div className="text-xs text-muted">
                          CPU threads: {capabilities.hardware.logicalCpus} · RAM:{' '}
                          {capabilities.hardware.totalRamMb} MB · Recommended threads:{' '}
                          {capabilities.hardware.recommendedThreads}
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                          {Object.values(capabilities.registry.engines).map((eng) => (
                            <div key={eng.id} className="p-3 border border-line rounded-sm bg-surface text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-medium">{eng.displayName}</span>
                                <Badge
                                  tone={
                                    eng.status === 'ready'
                                      ? 'success'
                                      : eng.status === 'disabled'
                                        ? 'warn'
                                        : 'danger'
                                  }
                                >
                                  {eng.status}
                                </Badge>
                              </div>
                              {eng.version && <div className="text-muted mt-1">{eng.version}</div>}
                              {eng.reason && <div className="text-danger-ink mt-1">{eng.reason}</div>}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-muted">Click Probe Engines in the header to verify sandbox tools.</p>
                    )}
                  </Card>

                  <Card className="p-5 space-y-3">
                    <SectionHeader title="Configurable Updates & Diagnostics" />
                    <div className="text-xs text-muted">{updateStatus?.message}</div>
                    <div className="flex gap-2">
                      <Input
                        aria-label="HTTPS update feed origin"
                        value={updateFeedInput}
                        onChange={(e) => setUpdateFeedInput(e.target.value)}
                        placeholder="https://updates.example.com (optional HTTPS)"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          if (!settings) return;
                          void desktopApi
                            .updateSettings({
                              ...settings,
                              updateFeedOrigin: updateFeedInput.trim() || null,
                            })
                            .then(() => loadWorkspace())
                            .catch((e) => setErrorBanner(String(e)));
                        }}
                      >
                        Save Feed Origin
                      </Button>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void desktopApi
                          .exportRedactedDiagnostics()
                          .then((d) => setDiagnosticsTail(d.redactedLogTail))
                      }
                    >
                      Export Redacted Logs
                    </Button>
                    {diagnosticsTail && (
                      <pre className="text-[11px] bg-surface p-3 rounded-sm border border-line max-h-48 overflow-auto">
                        {diagnosticsTail}
                      </pre>
                    )}
                  </Card>
                </div>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
