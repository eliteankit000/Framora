import {
  GENERATIVE_ARTIFACT_SCHEMA_VERSION,
  MAX_GENERATIVE_ARTIFACT_BYTES,
  MAX_GENERATIVE_ARTIFACTS_PER_MESSAGE,
  domainIntelligencePayloadSchema,
  extractSafeFallbackText,
  forensicReportPayloadSchema,
  generativeArtifactEnvelopeSchema,
  getUtf8ByteLength,
  noticePayloadSchema,
  progressTrackerPayloadSchema,
  projectPickerPayloadSchema,
  mediaIntakePayloadSchema,
  footageAnalysisPayloadSchema,
  mediaSearchPayloadSchema,
  editStyleRecipePayloadSchema,
  editPlanPayloadSchema,
  editStoryboardPayloadSchema,
  editExecutionPayloadSchema,
  editQaPreviewPayloadSchema,
  editTimelineProposalsPayloadSchema,
  editIntelligencePayloadSchema,
  editExportsPayloadSchema,
  createProgressTrackerPayloadSchema,
  createComposerProposalPayloadSchema,
  createBrandIntelligencePayloadSchema,
  createResearchHubPayloadSchema,
  createCampaignBriefPayloadSchema,
  createWritingStylePayloadSchema,
  createScriptStudioPayloadSchema,
  createVoiceoverStudioPayloadSchema,
  createVisualProfilePayloadSchema,
  createAssetLibraryPayloadSchema,
  createStoryboardStudioPayloadSchema,
  createRenderMonitorPayloadSchema,
  createTimelineEditorPayloadSchema,
  createExportHubPayloadSchema,
  createVideoPreviewPayloadSchema,
  optionPickerPayloadSchema,
  sceneSelectorPayloadSchema,
  assetSelectorPayloadSchema,
  timelineSelectorPayloadSchema,
  revisionPickerPayloadSchema,
  resultListPayloadSchema,
  qaReportPayloadSchema,
  previewPlayerPayloadSchema,
  approvalGatePayloadSchema,
  statusSummaryPayloadSchema,
  costEstimatePayloadSchema,
  styleArtifactPayloadSchema,
  styleDiffPayloadSchema,
  styleLibraryPayloadSchema,
  type GenerativeArtifactEnvelope,
  type ParsedGenerativeRenderItem,
} from './schema';
import type { GenerativeArtifactDefinition } from './types';
import { ProgressTrackerArtifactView } from './components/ProgressTrackerArtifact';
import { StyleArtifactCardView } from './components/StyleArtifactCard';
import { DomainIntelligenceArtifactView } from './components/DomainIntelligenceArtifact';
import { NoticeArtifactView } from './components/NoticeArtifact';
import { ForensicReportArtifactView } from './components/ForensicReportArtifact';
import { StyleDiffArtifactView } from './components/StyleDiffArtifact';
import { StyleLibraryArtifactView } from './components/StyleLibraryArtifact';
import { ProjectPickerArtifactView } from './components/ProjectPickerArtifact';
import { MediaIntakeArtifactView } from './components/MediaIntakeArtifact';
import { FootageAnalysisArtifactView } from './components/FootageAnalysisArtifact';
import { MediaSearchArtifactView } from './components/MediaSearchArtifact';
import { EditStyleRecipeArtifactView } from './components/EditStyleRecipeArtifact';
import { EditPlanArtifactView } from './components/EditPlanArtifact';
import { EditStoryboardArtifactView } from './components/EditStoryboardArtifact';
import { EditExecutionArtifactView } from './components/EditExecutionArtifact';
import { EditQaPreviewArtifactView } from './components/EditQaPreviewArtifact';
import { EditTimelineProposalsArtifactView } from './components/EditTimelineProposalsArtifact';
import { EditIntelligenceArtifactView } from './components/EditIntelligenceArtifact';
import { EditExportsArtifactView } from './components/EditExportsArtifact';
import { CreateProgressTrackerArtifactView } from './components/CreateProgressTrackerArtifact';
import { CreateComposerProposalArtifactView } from './components/CreateComposerProposalArtifact';
import { CreateBrandIntelligenceArtifactView } from './components/CreateBrandIntelligenceArtifact';
import { CreateResearchHubArtifactView } from './components/CreateResearchHubArtifact';
import { CreateCampaignBriefArtifactView } from './components/CreateCampaignBriefArtifact';
import { CreateWritingStyleArtifactView } from './components/CreateWritingStyleArtifact';
import { CreateScriptStudioArtifactView } from './components/CreateScriptStudioArtifact';
import { CreateVoiceoverStudioArtifactView } from './components/CreateVoiceoverStudioArtifact';
import { CreateVisualProfileArtifactView } from './components/CreateVisualProfileArtifact';
import { CreateAssetLibraryArtifactView } from './components/CreateAssetLibraryArtifact';
import { CreateStoryboardStudioArtifactView } from './components/CreateStoryboardStudioArtifact';
import { CreateRenderMonitorArtifactView } from './components/CreateRenderMonitorArtifact';
import { CreateVideoPreviewArtifactView } from './components/CreateVideoPreviewArtifact';
import { CreateTimelineEditorArtifactView } from './components/CreateTimelineEditorArtifact';
import { CreateExportHubArtifactView } from './components/CreateExportHubArtifact';
import { OptionPickerArtifactView } from './components/OptionPickerArtifact';
import {
  ApprovalGateArtifactView,
  AssetSelectorArtifactView,
  CostEstimateArtifactView,
  PreviewPlayerArtifactView,
  QaReportArtifactView,
  ResultListArtifactView,
  RevisionPickerArtifactView,
  SceneSelectorArtifactView,
  StatusSummaryArtifactView,
  TimelineSelectorArtifactView,
} from './components/catalog/SelectionOnlyCatalog';

const registry = new Map<string, GenerativeArtifactDefinition<any>>();

export function registerGenerativeArtifact<TPayload>(
  definition: GenerativeArtifactDefinition<TPayload>,
): void {
  registry.set(definition.type, definition);
}

export function getGenerativeArtifactDefinition(
  type: string,
): GenerativeArtifactDefinition<any> | undefined {
  return registry.get(type);
}

export function getRegisteredArtifactTypes(): string[] {
  return Array.from(registry.keys());
}

// Built-in artifact definitions (adding future types only requires calling registerGenerativeArtifact)
registerGenerativeArtifact({
  type: 'progress_tracker',
  schema: progressTrackerPayloadSchema,
  Component: ProgressTrackerArtifactView,
});

registerGenerativeArtifact({
  type: 'style_artifact',
  schema: styleArtifactPayloadSchema,
  Component: StyleArtifactCardView,
});

registerGenerativeArtifact({
  type: 'domain_intelligence',
  schema: domainIntelligencePayloadSchema,
  Component: DomainIntelligenceArtifactView,
});

registerGenerativeArtifact({
  type: 'notice',
  schema: noticePayloadSchema,
  Component: NoticeArtifactView,
});

registerGenerativeArtifact({
  type: 'forensic_report',
  schema: forensicReportPayloadSchema,
  Component: ForensicReportArtifactView,
});

registerGenerativeArtifact({
  type: 'style_diff',
  schema: styleDiffPayloadSchema,
  Component: StyleDiffArtifactView,
});

registerGenerativeArtifact({
  type: 'style_library',
  schema: styleLibraryPayloadSchema,
  Component: StyleLibraryArtifactView,
});

registerGenerativeArtifact({
  type: 'project_picker',
  schema: projectPickerPayloadSchema,
  Component: ProjectPickerArtifactView,
});

registerGenerativeArtifact({
  type: 'media_intake',
  schema: mediaIntakePayloadSchema,
  Component: MediaIntakeArtifactView,
});

registerGenerativeArtifact({
  type: 'footage_analysis',
  schema: footageAnalysisPayloadSchema,
  Component: FootageAnalysisArtifactView,
});

registerGenerativeArtifact({
  type: 'media_search',
  schema: mediaSearchPayloadSchema,
  Component: MediaSearchArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_style_recipe',
  schema: editStyleRecipePayloadSchema,
  Component: EditStyleRecipeArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_plan',
  schema: editPlanPayloadSchema,
  Component: EditPlanArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_storyboard',
  schema: editStoryboardPayloadSchema,
  Component: EditStoryboardArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_execution',
  schema: editExecutionPayloadSchema,
  Component: EditExecutionArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_qa_preview',
  schema: editQaPreviewPayloadSchema,
  Component: EditQaPreviewArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_timeline_proposals',
  schema: editTimelineProposalsPayloadSchema,
  Component: EditTimelineProposalsArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_intelligence',
  schema: editIntelligencePayloadSchema,
  Component: EditIntelligenceArtifactView,
});

registerGenerativeArtifact({
  type: 'edit_exports',
  schema: editExportsPayloadSchema,
  Component: EditExportsArtifactView,
});

registerGenerativeArtifact({
  type: 'create_progress_tracker',
  schema: createProgressTrackerPayloadSchema,
  Component: CreateProgressTrackerArtifactView,
});

registerGenerativeArtifact({
  type: 'create_composer_proposal',
  schema: createComposerProposalPayloadSchema,
  Component: CreateComposerProposalArtifactView,
});

registerGenerativeArtifact({
  type: 'create_brand_intelligence',
  schema: createBrandIntelligencePayloadSchema,
  Component: CreateBrandIntelligenceArtifactView,
});

registerGenerativeArtifact({
  type: 'create_research_hub',
  schema: createResearchHubPayloadSchema,
  Component: CreateResearchHubArtifactView,
});

registerGenerativeArtifact({
  type: 'create_campaign_brief',
  schema: createCampaignBriefPayloadSchema,
  Component: CreateCampaignBriefArtifactView,
});

registerGenerativeArtifact({
  type: 'create_writing_style',
  schema: createWritingStylePayloadSchema,
  Component: CreateWritingStyleArtifactView,
});

registerGenerativeArtifact({
  type: 'create_script_studio',
  schema: createScriptStudioPayloadSchema,
  Component: CreateScriptStudioArtifactView,
});

registerGenerativeArtifact({
  type: 'create_voiceover_studio',
  schema: createVoiceoverStudioPayloadSchema,
  Component: CreateVoiceoverStudioArtifactView,
});

registerGenerativeArtifact({
  type: 'create_visual_profile',
  schema: createVisualProfilePayloadSchema,
  Component: CreateVisualProfileArtifactView,
});

registerGenerativeArtifact({
  type: 'create_asset_library',
  schema: createAssetLibraryPayloadSchema,
  Component: CreateAssetLibraryArtifactView,
});

registerGenerativeArtifact({
  type: 'create_storyboard_studio',
  schema: createStoryboardStudioPayloadSchema,
  Component: CreateStoryboardStudioArtifactView,
});

registerGenerativeArtifact({
  type: 'create_render_monitor',
  schema: createRenderMonitorPayloadSchema,
  Component: CreateRenderMonitorArtifactView,
});

registerGenerativeArtifact({
  type: 'create_video_preview',
  schema: createVideoPreviewPayloadSchema,
  Component: CreateVideoPreviewArtifactView,
});

registerGenerativeArtifact({
  type: 'create_timeline_editor',
  schema: createTimelineEditorPayloadSchema,
  Component: CreateTimelineEditorArtifactView,
});

registerGenerativeArtifact({
  type: 'create_export_hub',
  schema: createExportHubPayloadSchema,
  Component: CreateExportHubArtifactView,
});

registerGenerativeArtifact({
  type: 'option_picker',
  schema: optionPickerPayloadSchema,
  Component: OptionPickerArtifactView,
});

registerGenerativeArtifact({
  type: 'scene_selector',
  schema: sceneSelectorPayloadSchema,
  Component: SceneSelectorArtifactView,
});

registerGenerativeArtifact({
  type: 'asset_selector',
  schema: assetSelectorPayloadSchema,
  Component: AssetSelectorArtifactView,
});

registerGenerativeArtifact({
  type: 'timeline_selector',
  schema: timelineSelectorPayloadSchema,
  Component: TimelineSelectorArtifactView,
});

registerGenerativeArtifact({
  type: 'revision_picker',
  schema: revisionPickerPayloadSchema,
  Component: RevisionPickerArtifactView,
});

registerGenerativeArtifact({
  type: 'result_list',
  schema: resultListPayloadSchema,
  Component: ResultListArtifactView,
});

registerGenerativeArtifact({
  type: 'qa_report',
  schema: qaReportPayloadSchema,
  Component: QaReportArtifactView,
});

registerGenerativeArtifact({
  type: 'preview_player',
  schema: previewPlayerPayloadSchema,
  Component: PreviewPlayerArtifactView,
});

registerGenerativeArtifact({
  type: 'approval_gate',
  schema: approvalGatePayloadSchema,
  Component: ApprovalGateArtifactView,
});

registerGenerativeArtifact({
  type: 'status_summary',
  schema: statusSummaryPayloadSchema,
  Component: StatusSummaryArtifactView,
});

registerGenerativeArtifact({
  type: 'cost_estimate',
  schema: costEstimatePayloadSchema,
  Component: CostEstimateArtifactView,
});

export interface ParseGenerativeOptions {
  customRegistry?: Map<string, GenerativeArtifactDefinition<any>>;
  logger?: Pick<Console, 'warn'>;
}

export function validateSingleGenerativeArtifact(
  raw: unknown,
  options: ParseGenerativeOptions = {},
): ParsedGenerativeRenderItem {
  const logger = options.logger ?? console;
  const activeMap = options.customRegistry ?? registry;

  if (getUtf8ByteLength(raw) > MAX_GENERATIVE_ARTIFACT_BYTES) {
    logger.warn('[generative-ui] Rejected oversized artifact payload');
    return extractSafeFallbackText(raw, 'oversized_payload');
  }

  const rawRec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  if (rawRec && rawRec.schemaVersion !== GENERATIVE_ARTIFACT_SCHEMA_VERSION) {
    logger.warn('[generative-ui] Unsupported artifact schemaVersion:', rawRec.schemaVersion);
    return extractSafeFallbackText(raw, 'unsupported_schema_version');
  }

  const envParsed = generativeArtifactEnvelopeSchema.safeParse(raw);
  if (!envParsed.success) {
    logger.warn('[generative-ui] Invalid artifact envelope:', envParsed.error.issues[0]?.message || 'invalid');
    return extractSafeFallbackText(raw, 'invalid_payload');
  }

  const env = envParsed.data;
  const definition = activeMap.get(env.type);
  if (!definition) {
    logger.warn(`[generative-ui] Unknown artifact type "${env.type}", falling back to plain text`);
    return extractSafeFallbackText(raw, 'unknown_type');
  }

  const payloadParsed = definition.schema.safeParse(env.payload);
  if (!payloadParsed.success) {
    logger.warn(
      `[generative-ui] Invalid "${env.type}" payload:`,
      payloadParsed.error.issues[0]?.message || 'schema mismatch',
    );
    return extractSafeFallbackText(raw, 'invalid_payload');
  }

  return {
    kind: 'artifact',
    artifact: {
      ...env,
      payload: payloadParsed.data,
    } as GenerativeArtifactEnvelope<string, any>,
  };
}

export function parseGenerativeArtifacts(
  rawList: unknown,
  options: ParseGenerativeOptions = {},
): ParsedGenerativeRenderItem[] {
  if (!Array.isArray(rawList)) return [];
  const slice = rawList.slice(0, MAX_GENERATIVE_ARTIFACTS_PER_MESSAGE);
  return slice.map((item) => validateSingleGenerativeArtifact(item, options));
}
