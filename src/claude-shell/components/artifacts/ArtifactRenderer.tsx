import React, { Suspense, lazy } from 'react';
import { Loader2 } from 'lucide-react';
import type { AspectRatio, WorkspaceSelectionContext } from '../../types';
import type { ConversationArtifact } from '../../types/artifacts';
import { parseValidatedArtifacts } from '../../utils/artifactValidation';
import type { CreateWorkspaceController } from '../workspace/useCreateWorkspace';
import type { EditWorkspaceController } from '../workspace/useEditWorkspace';
import type { StyleFoundryController } from '../foundry/useStyleFoundryController';

const LazyScriptEditorArtifactView = lazy(() =>
  import('./ScriptEditorArtifact').then((m) => ({ default: m.ScriptEditorArtifactView })),
);
const LazyAudioPlayerArtifactView = lazy(() =>
  import('./AudioArtifact').then((m) => ({ default: m.AudioPlayerArtifactView })),
);
const LazyAudioSettingsArtifactView = lazy(() =>
  import('./AudioArtifact').then((m) => ({ default: m.AudioSettingsArtifactView })),
);
const LazyCharacterGalleryArtifactView = lazy(() =>
  import('./CharacterGalleryArtifact').then((m) => ({ default: m.CharacterGalleryArtifactView })),
);
const LazyAssetBrowserArtifactView = lazy(() =>
  import('./AssetBrowserArtifact').then((m) => ({ default: m.AssetBrowserArtifactView })),
);
const LazyStoryboardArtifactView = lazy(() =>
  import('./StoryboardArtifact').then((m) => ({ default: m.StoryboardArtifactView })),
);
const LazyTimelineArtifactView = lazy(() =>
  import('./TimelineArtifact').then((m) => ({ default: m.TimelineArtifactView })),
);
const LazyVideoPreviewArtifactView = lazy(() =>
  import('./VideoPreviewArtifact').then((m) => ({ default: m.VideoPreviewArtifactView })),
);
const LazyProductionPlanArtifactView = lazy(() =>
  import('./ProductionPlanArtifact').then((m) => ({ default: m.ProductionPlanArtifactView })),
);
const LazyRevisionDiffArtifactView = lazy(() =>
  import('./RevisionDiffArtifact').then((m) => ({ default: m.RevisionDiffArtifactView })),
);
const LazyQAReportArtifactView = lazy(() =>
  import('./QAReportArtifact').then((m) => ({ default: m.QAReportArtifactView })),
);
const LazyExportArtifactView = lazy(() =>
  import('./ExportArtifact').then((m) => ({ default: m.ExportArtifactView })),
);
const LazyRenderStatusArtifactView = lazy(() =>
  import('./RenderStatusArtifact').then((m) => ({ default: m.RenderStatusArtifactView })),
);
const LazyReferenceAnalysisArtifactView = lazy(() =>
  import('./ReferenceAnalysisArtifact').then((m) => ({ default: m.ReferenceAnalysisArtifactView })),
);

export interface ArtifactRendererProps {
  rawArtifacts: unknown;
  aspectRatio?: AspectRatio;
  durationSec?: number;
  onChangeAspectRatio?: (ratio: AspectRatio) => Promise<void> | void;
  createController?: CreateWorkspaceController;
  editController?: EditWorkspaceController;
  reController?: StyleFoundryController;
  selectionContext?: WorkspaceSelectionContext | null;
  onChangeSelectionContext?: (ctx: WorkspaceSelectionContext | null) => void;
  onRequestPrompt?: (prompt: string) => void;
  onActionCompleted?: (title: string, detail: string, data?: any) => void;
  isLatestMessage?: boolean;
}

const ArtifactFallback: React.FC = () => (
  <div className="rounded-xl border border-[var(--cc-border)] bg-[var(--cc-card)] px-3.5 py-2.5 flex items-center gap-2 text-[11.5px] text-[var(--cc-muted)]">
    <Loader2 size={12} className="animate-spin text-[var(--cc-accent)]" />
    <span>Loading interactive workspace artifact...</span>
  </div>
);

export const ArtifactRenderer: React.FC<ArtifactRendererProps> = ({
  rawArtifacts,
  aspectRatio,
  durationSec,
  onChangeAspectRatio,
  createController,
  editController,
  reController,
  selectionContext,
  onChangeSelectionContext,
  onRequestPrompt,
  onActionCompleted,
  isLatestMessage = false,
}) => {
  const artifacts: ConversationArtifact[] = parseValidatedArtifacts(rawArtifacts);
  if (artifacts.length === 0) return null;

  return (
    <div data-testid="conversation-artifacts-list" className="space-y-2.5">
      {artifacts.map((art, idx) => {
        const autoExpand = isLatestMessage && idx === 0;
        return (
          <Suspense key={art.id} fallback={<ArtifactFallback />}>
            {art.type === 'SCRIPT_EDITOR' && (
              <LazyScriptEditorArtifactView
                artifact={art}
                createController={createController}
                onRequestPrompt={onRequestPrompt}
                defaultExpanded={autoExpand}
              />
            )}
            {art.type === 'AUDIO_PLAYER' && (
              <LazyAudioPlayerArtifactView
                artifact={art}
                createController={createController}
                onRequestPrompt={onRequestPrompt}
              />
            )}
            {art.type === 'AUDIO_SETTINGS' && (
              <LazyAudioSettingsArtifactView artifact={art} createController={createController} />
            )}
            {art.type === 'CHARACTER_GALLERY' && (
              <LazyCharacterGalleryArtifactView artifact={art} createController={createController} />
            )}
            {art.type === 'ASSET_BROWSER' && (
              <LazyAssetBrowserArtifactView
                artifact={art}
                createController={createController}
                editController={editController}
                onActionCompleted={onActionCompleted}
              />
            )}
            {art.type === 'STORYBOARD' && (
              <LazyStoryboardArtifactView
                artifact={art}
                createController={createController}
                editController={editController}
                onRequestPrompt={onRequestPrompt}
                onActionCompleted={onActionCompleted}
                defaultExpanded={autoExpand}
              />
            )}
            {art.type === 'TIMELINE_EDITOR' && (
              <LazyTimelineArtifactView
                artifact={art}
                aspectRatio={aspectRatio}
                durationSec={durationSec}
                createController={createController}
                editController={editController}
                selectionContext={selectionContext}
                onChangeSelectionContext={onChangeSelectionContext}
                onRequestPrompt={onRequestPrompt}
                defaultExpanded={autoExpand}
              />
            )}
            {art.type === 'VIDEO_PREVIEW' && (
              <LazyVideoPreviewArtifactView
                artifact={art}
                aspectRatio={aspectRatio}
                durationSec={durationSec}
                onChangeAspectRatio={onChangeAspectRatio}
                createController={createController}
                editController={editController}
                reController={reController}
                selectionContext={selectionContext}
                onChangeSelectionContext={onChangeSelectionContext}
                defaultExpanded={autoExpand}
              />
            )}
            {art.type === 'PRODUCTION_PLAN' && (
              <LazyProductionPlanArtifactView
                artifact={art}
                createController={createController}
                editController={editController}
                defaultExpanded={autoExpand}
              />
            )}
            {art.type === 'REVISION_DIFF' && (
              <LazyRevisionDiffArtifactView
                artifact={art}
                editController={editController}
                reController={reController}
              />
            )}
            {art.type === 'QA_REPORT' && (
              <LazyQAReportArtifactView artifact={art} createController={createController} />
            )}
            {art.type === 'EXPORT_CARD' && (
              <LazyExportArtifactView
                artifact={art}
                createController={createController}
                editController={editController}
                defaultExpanded={autoExpand}
              />
            )}
            {art.type === 'RENDER_STATUS' && (
              <LazyRenderStatusArtifactView
                artifact={art}
                createController={createController}
                editController={editController}
                onActionCompleted={onActionCompleted}
              />
            )}
            {art.type === 'REFERENCE_ANALYSIS' && (
              <LazyReferenceAnalysisArtifactView artifact={art} reController={reController} />
            )}
            {art.type === 'STYLE_EDITOR' && (
              <LazyReferenceAnalysisArtifactView artifact={art as any} reController={reController} />
            )}
          </Suspense>
        );
      })}
    </div>
  );
};
