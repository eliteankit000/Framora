import { useCallback, useEffect, useState } from 'react';
import {
  reverseEngineeringApi,
  type ReverseEngineeringCapabilities,
} from '../../../lib/reverse-engineering-api';
import type { AspectRatio, ReWorkspaceTab } from '../../types';

export interface UseStyleFoundryControllerOptions {
  projectId?: string;
  enabled?: boolean;
  aspectRatio?: AspectRatio;
  userRole?: 'admin' | 'user';
  activeJobId?: string | null;
  activeSetId?: string | null;
  activeStyleId?: string | null;
  activeView: ReWorkspaceTab;
  onSelectView: (view: ReWorkspaceTab) => void;
  onSelectActiveStyle?: (styleId: string | null) => void;
  onSwitchWorkspaceMode?: (mode: 'create' | 'edit') => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export function useStyleFoundryController({
  projectId,
  enabled = true,
  aspectRatio = '9:16',
  userRole = 'user',
  activeJobId,
  activeSetId,
  activeStyleId,
  activeView,
  onSelectView,
  onSelectActiveStyle,
  onSwitchWorkspaceMode,
  onToast,
}: UseStyleFoundryControllerOptions) {
  const [caps, setCaps] = useState<ReverseEngineeringCapabilities | null>(null);
  const [job, setJob] = useState<any>(null);
  const [setDetail, setSetDetail] = useState<any>(null);
  const [myStyles, setMyStyles] = useState<any[]>([]);
  const [selectedStyleId, setSelectedStyleId] = useState<string | null>(activeStyleId ?? null);
  const [styleDetail, setStyleDetail] = useState<any>(null);
  const [progressData, setProgressData] = useState<any>(null);
  const [loadingProgress, setLoadingProgress] = useState(false);

  const [templates, setTemplates] = useState<any[]>([]);
  const [catalog, setCatalog] = useState<any[]>([]);
  const [adminSubs, setAdminSubs] = useState<any[]>([]);

  const [showStoryboard, setShowStoryboard] = useState(false);
  const [renderingPreview, setRenderingPreview] = useState(false);
  const [approvingRev, setApprovingRev] = useState(false);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [submittingPublic, setSubmittingPublic] = useState(false);

  const [savingMetadata, setSavingMetadata] = useState(false);

  const [proposingDiff, setProposingDiff] = useState(false);
  const [pendingProposal, setPendingProposal] = useState<any>(null);
  const [decidingProposal, setDecidingProposal] = useState(false);
  const [applyingMode, setApplyingMode] = useState<'create' | 'edit' | null>(null);

  const refreshLibrary = useCallback(async () => {
    if (!enabled) return;
    try {
      const [stylesRes, tplsRes, catRes] = await Promise.all([
        reverseEngineeringApi.listStyles().catch(() => ({ styles: [] })),
        reverseEngineeringApi.listTemplates().catch(() => ({ templates: [] })),
        reverseEngineeringApi.getCuratedCatalog().catch(() => ({ styles: [] })),
      ]);
      setMyStyles(stylesRes.styles || []);
      setTemplates(tplsRes.templates || []);
      setCatalog(catRes.styles || []);
      if (!selectedStyleId && stylesRes.styles?.length > 0) {
        const firstId = stylesRes.styles[0].id;
        setSelectedStyleId(firstId);
        onSelectActiveStyle?.(firstId);
      }
      if (userRole === 'admin') {
        const admRes = await reverseEngineeringApi.listAdminSubmissions().catch(() => ({ submissions: [] }));
        setAdminSubs(admRes.submissions || []);
      }
    } catch {
      // silent refresh failure
    }
  }, [enabled, selectedStyleId, userRole, onSelectActiveStyle]);

  const loadStyleIntelligence = useCallback(async (styleId: string) => {
    setLoadingProgress(true);
    try {
      const [detailRes, progRes] = await Promise.all([
        reverseEngineeringApi.getStyle(styleId),
        reverseEngineeringApi.getStyleProgress(styleId).catch(() => null),
      ]);
      setStyleDetail(detailRes);
      if (detailRes?.analysisSet) setSetDetail(detailRes.analysisSet);
      const pending = (detailRes?.proposals || []).find((p: any) => p.status === 'pending') ?? null;
      setPendingProposal(pending);
      if (progRes) setProgressData(progRes);
    } catch {
      // ignore fetch race
    } finally {
      setLoadingProgress(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    reverseEngineeringApi.getCapabilities().then(setCaps).catch(() => {});
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refreshLibrary();
  }, [enabled, refreshLibrary]);

  useEffect(() => {
    if (activeStyleId) setSelectedStyleId(activeStyleId);
  }, [activeStyleId]);

  useEffect(() => {
    if (!enabled) return;
    if (selectedStyleId) {
      void loadStyleIntelligence(selectedStyleId);
    } else {
      setStyleDetail(null);
      setProgressData(null);
      setPendingProposal(null);
    }
  }, [enabled, selectedStyleId, loadStyleIntelligence]);

  useEffect(() => {
    if (!enabled) return;
    if (activeSetId) {
      reverseEngineeringApi.getSet(activeSetId).then(setSetDetail).catch(() => {});
    }
  }, [enabled, activeSetId]);

  useEffect(() => {
    if (!activeJobId) {
      setJob(null);
      return;
    }
    let alive = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const poll = async () => {
      try {
        const res = await reverseEngineeringApi.getJob(activeJobId);
        if (!alive) return;
        setJob(res.job);
        const st = res.job?.status;
        if (st === 'completed' || st === 'failed' || st === 'cancelled') {
          if (timer) {
            clearInterval(timer);
            timer = null;
          }
        }
        if (st === 'completed') {
          if (res.job.style_profile_id) {
            setSelectedStyleId(res.job.style_profile_id);
            onSelectActiveStyle?.(res.job.style_profile_id);
          }
          if (enabled) {
            await refreshLibrary();
            if (res.job.style_profile_id) {
              await loadStyleIntelligence(res.job.style_profile_id);
            }
            if (res.job.analysis_set_id) {
              reverseEngineeringApi.getSet(res.job.analysis_set_id).then(setSetDetail).catch(() => {});
            }
          }
        }
      } catch {
        // transient polling error
      }
    };
    void poll();
    timer = setInterval(poll, 1600);
    return () => {
      alive = false;
      if (timer) clearInterval(timer);
    };
  }, [activeJobId, enabled, refreshLibrary, loadStyleIntelligence, onSelectActiveStyle]);

  const currentRev = styleDetail?.currentRevision || null;

  const handleProposeDiff = useCallback(
    async (prompt: string) => {
      const trimmed = prompt.trim();
      if (!selectedStyleId || !trimmed || proposingDiff) return null;
      setProposingDiff(true);
      try {
        const res = await reverseEngineeringApi.proposeDiff(selectedStyleId, {
          prompt: trimmed,
          expectedBaseHash: currentRev?.content_hash,
        });
        setPendingProposal(res.proposal);
        onToast?.('AST Diff Proposal Ready', 'Review and approve or reject the diff in Changes.');
        return res.proposal;
      } catch (err: any) {
        onToast?.('Diff proposal error', err?.message || 'Could not propose diff', 'error');
        return null;
      } finally {
        setProposingDiff(false);
      }
    },
    [currentRev?.content_hash, onToast, proposingDiff, selectedStyleId],
  );

  const handleDecideProposal = useCallback(
    async (decision: 'approve' | 'reject') => {
      if (!selectedStyleId || !pendingProposal) return;
      setDecidingProposal(true);
      try {
        await reverseEngineeringApi.decideProposal(selectedStyleId, pendingProposal.id, {
          decision,
          expectedBaseHash: pendingProposal.expected_base_hash,
        });
        setPendingProposal(null);
        await loadStyleIntelligence(selectedStyleId);
        await refreshLibrary();
        onToast?.(
          decision === 'approve' ? 'Revision Created' : 'Proposal Rejected',
          decision === 'approve' ? 'Immutable revision committed.' : 'Style unchanged.',
        );
      } catch (err: any) {
        onToast?.('Proposal conflict', err?.message || 'Could not apply proposal', 'error');
      } finally {
        setDecidingProposal(false);
      }
    },
    [loadStyleIntelligence, onToast, pendingProposal, refreshLibrary, selectedStyleId],
  );

  const handleSkipToggleDomain = useCallback(
    async (domain: string, nextState: 'user_skipped' | 'detected') => {
      if (!selectedStyleId) return;
      try {
        await reverseEngineeringApi.updateStyleDomain(selectedStyleId, {
          domain,
          state: nextState,
          expectedBaseHash: currentRev?.content_hash,
        });
        await loadStyleIntelligence(selectedStyleId);
        onToast?.('Domain Updated', `${domain.replace(/_/g, ' ')} marked ${nextState.replace(/_/g, ' ')}`);
      } catch (err: any) {
        onToast?.('Domain update conflict', err?.message || 'Could not update domain', 'error');
      }
    },
    [currentRev?.content_hash, loadStyleIntelligence, onToast, selectedStyleId],
  );

  const handleApproveRevision = useCallback(async () => {
    if (!selectedStyleId || !currentRev) return;
    setApprovingRev(true);
    try {
      await reverseEngineeringApi.approveStyleRevision(selectedStyleId, {
        expectedRevisionId: currentRev.id,
        expectedContentHash: currentRev.content_hash,
      });
      await loadStyleIntelligence(selectedStyleId);
      onToast?.('Revision Approved', 'Preview Gate unlocked for deterministic Test Lab.');
    } catch (err: any) {
      onToast?.('Approval blocked', err?.message || 'Coverage prerequisites missing', 'error');
    } finally {
      setApprovingRev(false);
    }
  }, [currentRev, loadStyleIntelligence, onToast, selectedStyleId]);

  const handleRenderPreview = useCallback(
    async (options?: { aspectRatio?: AspectRatio; durationSec?: number; testType?: string }) => {
      if (!selectedStyleId) return;
      setRenderingPreview(true);
      try {
        await reverseEngineeringApi.renderPreview(selectedStyleId, options);
        await loadStyleIntelligence(selectedStyleId);
        const durLabel = options?.durationSec ?? 10;
        const ratioLabel = options?.aspectRatio ?? '9:16';
        onToast?.(`${durLabel}s ${ratioLabel} Sample Rendered`, 'Verified with FRAMORA original demo assets');
      } catch (err: any) {
        onToast?.('Preview failed', err?.message || 'Could not render demo', 'error');
      } finally {
        setRenderingPreview(false);
      }
    },
    [loadStyleIntelligence, onToast, selectedStyleId],
  );

  const handleRunTestLab = useCallback(
    async (
      testType:
        | 'style_showcase'
        | 'typography_test'
        | 'motion_test'
        | 'audio_test'
        | 'full_scene_test'
        | 'script_to_video_test',
      options?: { aspectRatio?: AspectRatio; durationSec?: number },
    ) => {
      if (!selectedStyleId) return;
      setRenderingPreview(true);
      try {
        await reverseEngineeringApi.runTestLab(selectedStyleId, testType, options);
        await loadStyleIntelligence(selectedStyleId);
        onToast?.('Style Verification Passed', `${testType.replace(/_/g, ' ')} validated cleanly.`);
      } catch (err: any) {
        onToast?.('Test Verification blocked', err?.message || 'Approve current revision first', 'error');
      } finally {
        setRenderingPreview(false);
      }
    },
    [loadStyleIntelligence, onToast, selectedStyleId],
  );

  const handleApplyAndPinStyle = useCallback(
    async (styleId: string, mode: 'create' | 'edit') => {
      if (!projectId) {
        onToast?.('Project required', 'Open a project to pin this style revision.', 'error');
        return;
      }
      setApplyingMode(mode);
      try {
        await reverseEngineeringApi.pinProjectStyle(projectId, { styleProfileId: styleId, targetMode: mode });
        onSwitchWorkspaceMode?.(mode);
        onToast?.(
          mode === 'edit' ? 'Applied to Edit Mode' : 'Applied to Create Mode',
          mode === 'edit'
            ? 'Upload or select your raw footage to edit with this style.'
            : 'Ready to generate script, voiceover, and storyboard in this style.',
        );
      } catch (err: any) {
        onToast?.('Pin failed', err?.message || 'Could not apply style', 'error');
      } finally {
        setApplyingMode(null);
      }
    },
    [onSwitchWorkspaceMode, onToast, projectId],
  );

  const handleSaveMetadata = useCallback(
    async (data: {
      name: string;
      productionType: '2d' | '3d' | '2.5d';
      styleCategory: string;
      description: string;
      preferredTargetMode?: 'create' | 'edit' | null;
      visibilityIntent?: 'private' | 'public_review';
    }) => {
      if (!selectedStyleId) return;
      setSavingMetadata(true);
      try {
        await reverseEngineeringApi.saveStyleMetadata(selectedStyleId, data);
        await loadStyleIntelligence(selectedStyleId);
        await refreshLibrary();
        onToast?.('Style Saved', `${data.name} (${data.productionType.toUpperCase()} · ${data.styleCategory}) saved.`);
      } catch (err: any) {
        onToast?.('Save failed', err?.message || 'Check style name and fields', 'error');
      } finally {
        setSavingMetadata(false);
      }
    },
    [loadStyleIntelligence, onToast, refreshLibrary, selectedStyleId],
  );

  const handleRollbackRevision = useCallback(
    async (revId: string) => {
      if (!selectedStyleId) return;
      try {
        await reverseEngineeringApi.rollbackRevision(selectedStyleId, {
          targetRevisionId: revId,
          expectedBaseHash: currentRev?.content_hash,
        });
        await loadStyleIntelligence(selectedStyleId);
        await refreshLibrary();
        onToast?.('Revision Restored', 'Created forward restore revision.');
      } catch (err: any) {
        onToast?.('Restore failed', err?.message || 'Could not restore revision', 'error');
      }
    },
    [currentRev?.content_hash, loadStyleIntelligence, onToast, refreshLibrary, selectedStyleId],
  );

  const handleRemoveSource = useCallback(
    async (sid: string, srcId: string) => {
      await reverseEngineeringApi.updateSetResource(sid, srcId, { lifecycleState: 'removed' });
      reverseEngineeringApi.getSet(sid).then(setSetDetail).catch(() => {});
      if (selectedStyleId) await loadStyleIntelligence(selectedStyleId);
    },
    [loadStyleIntelligence, selectedStyleId],
  );

  const handleUpdateSourceMeta = useCallback(
    async (
      sid: string,
      srcId: string,
      data: {
        userLabel?: string;
        purposeNote?: string;
        role?: 'overall' | 'pacing' | 'color' | 'typography' | 'transitions' | 'audio' | 'camera';
        focusSelection?: { startSec?: number; endSec?: number; frames?: number[]; passageRange?: string; note?: string };
      },
    ) => {
      try {
        await reverseEngineeringApi.updateSetResource(sid, srcId, data);
        const updated = await reverseEngineeringApi.getSet(sid);
        setSetDetail(updated);
        if (selectedStyleId) await loadStyleIntelligence(selectedStyleId);
        onToast?.('Reference Updated', 'Resource focus & metadata saved.');
      } catch (err: any) {
        onToast?.('Update failed', err?.message || 'Could not update reference metadata', 'error');
      }
    },
    [loadStyleIntelligence, onToast, selectedStyleId],
  );

  const handleCreateTemplate = useCallback(
    async (name: string) => {
      if (!selectedStyleId) return;
      setCreatingTemplate(true);
      try {
        await reverseEngineeringApi.createTemplate({
          name,
          projectId: projectId ?? null,
          sourceStyleProfileId: selectedStyleId,
          defaultAspectRatio: aspectRatio,
          targetDurationSec: 30,
        });
        await refreshLibrary();
        onToast?.('Template Created', 'Pinned to current revision hash.');
      } catch (err: any) {
        onToast?.('Template failed', err?.message || 'Could not create template', 'error');
      } finally {
        setCreatingTemplate(false);
      }
    },
    [aspectRatio, onToast, projectId, refreshLibrary, selectedStyleId],
  );

  const handleSubmitPublic = useCallback(
    async (notes: string, rights: boolean) => {
      if (!selectedStyleId || !rights) return;
      setSubmittingPublic(true);
      try {
        await reverseEngineeringApi.submitStyleForReview(selectedStyleId, {
          rightsAttested: true,
          submissionNotes: notes,
        });
        await loadStyleIntelligence(selectedStyleId);
        await refreshLibrary();
        onToast?.('Submitted for Review', 'Pending admin verification.');
      } catch (err: any) {
        onToast?.('Submission blocked', err?.message || 'Check preview QA and rights', 'error');
      } finally {
        setSubmittingPublic(false);
      }
    },
    [loadStyleIntelligence, onToast, refreshLibrary, selectedStyleId],
  );

  const handleAdminReview = useCallback(
    async (subId: string, decision: 'approve_publish' | 'request_changes' | 'reject' | 'disable_published', reviewNotes?: string) => {
      try {
        await reverseEngineeringApi.reviewSubmission(subId, { decision, ...(reviewNotes ? { reviewNotes } : {}) });
        await refreshLibrary();
        if (selectedStyleId) await loadStyleIntelligence(selectedStyleId);
        onToast?.('Review Recorded', `Submission updated: ${decision}`);
      } catch (err: any) {
        onToast?.('Moderation failed', err?.message || 'Could not process review', 'error');
      }
    },
    [loadStyleIntelligence, onToast, refreshLibrary, selectedStyleId],
  );

  const handleCancelJob = useCallback((jid: string) => {
    reverseEngineeringApi.cancelJob(jid).then((r) => setJob(r.job)).catch(() => {});
  }, []);

  return {
    projectId,
    userRole,
    activeView,
    onSelectView,
    caps,
    job,
    setDetail,
    myStyles,
    selectedStyleId,
    setSelectedStyleId: (id: string | null) => {
      setSelectedStyleId(id);
      onSelectActiveStyle?.(id);
    },
    styleDetail,
    progressData,
    loadingProgress,
    templates,
    catalog,
    adminSubs,
    showStoryboard,
    onToggleStoryboard: () => setShowStoryboard((p) => !p),
    renderingPreview,
    approvingRev,
    creatingTemplate,
    submittingPublic,
    savingMetadata,
    applyingMode,
    proposingDiff,
    pendingProposal,
    decidingProposal,
    refreshLibrary,
    loadStyleIntelligence,
    handleProposeDiff,
    handleDecideProposal,
    handleSkipToggleDomain,
    handleApproveRevision,
    handleRenderPreview,
    handleRunTestLab,
    handleApplyAndPinStyle,
    handleSaveMetadata,
    handleRollbackRevision,
    handleRemoveSource,
    handleUpdateSourceMeta,
    handleCreateTemplate,
    handleSubmitPublic,
    handleAdminReview,
    handleCancelJob,
  };
}

export type StyleFoundryController = ReturnType<typeof useStyleFoundryController>;
