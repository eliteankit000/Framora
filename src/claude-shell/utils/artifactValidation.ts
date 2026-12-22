import { z } from 'zod';
import type { ConversationArtifact } from '../types/artifacts';

const aspectRatioSchema = z.enum(['9:16', '16:9', '1:1', '4:5']).catch('9:16');

const baseFieldsSchema = {
  id: z.string().min(1).max(160),
  projectId: z.string().max(160),
  conversationId: z.string().max(160),
  title: z.string().min(1).max(200),
  summary: z.string().max(500).optional(),
  sourceRevisionId: z.string().nullable(),
  currentRevisionId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  interactionState: z.enum(['compact', 'expanded', 'fullscreen', 'readonly']).default('compact'),
  permissions: z.object({
    canEdit: z.boolean(),
    canApprove: z.boolean(),
    canExport: z.boolean(),
    canDelete: z.boolean().optional(),
    modeDomain: z.enum(['create', 'edit', 'reverse_engineering', 'general']),
  }),
  persistence: z.object({
    strategy: z.enum(['backend_revision', 'message_snapshot']),
    hydrateEndpoint: z.string().max(300).optional(),
    revisionEntity: z.string().max(100).optional(),
  }),
};

const artifactSchema = z.discriminatedUnion('type', [
  z.object({
    ...baseFieldsSchema,
    type: z.literal('SCRIPT_EDITOR'),
    data: z.object({
      scriptId: z.string().nullable(),
      title: z.string(),
      revisionNumber: z.number().int().nonnegative(),
      wordCount: z.number().int().nonnegative(),
      targetCount: z.number().int().nonnegative(),
      qaStatus: z.string(),
      isApproved: z.boolean(),
      writingStyleId: z.string().nullable().optional(),
      segments: z.array(
        z.object({
          id: z.string(),
          type: z.string(),
          text: z.string(),
          speaker: z.string().optional(),
          durationSec: z.number().optional(),
        }),
      ),
      contentText: z.string().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('AUDIO_PLAYER'),
    data: z.object({
      sessionId: z.string().nullable(),
      status: z.string(),
      voiceId: z.string().nullable().optional(),
      voiceName: z.string().nullable().optional(),
      modelId: z.string().nullable().optional(),
      measuredDurationSec: z.number().nullable().optional(),
      audioUrl: z.string().nullable().optional(),
      alignedSegmentsCount: z.number().int().nonnegative().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('AUDIO_SETTINGS'),
    data: z.object({
      selectedVoiceId: z.string().nullable().optional(),
      selectedModelId: z.string().nullable().optional(),
      availableVoices: z.array(
        z.object({ voiceId: z.string(), name: z.string(), provider: z.string().optional() }),
      ),
      availableModels: z.array(z.object({ id: z.string(), label: z.string() })),
      targetDurationSec: z.number().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('CHARACTER_GALLERY'),
    data: z.object({
      characters: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          role: z.string(),
          description: z.string().optional(),
          status: z.string().optional(),
          previewAssetId: z.string().nullable().optional(),
          revisionNumber: z.number().optional(),
        }),
      ),
      visualStyleId: z.string().nullable().optional(),
      visualStyleName: z.string().nullable().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('ASSET_BROWSER'),
    data: z.object({
      domain: z.enum(['create', 'edit']),
      assets: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          kind: z.string(),
          mime: z.string().optional(),
          status: z.string().optional(),
          sizeBytes: z.number().optional(),
          durationSec: z.number().nullable().optional(),
          width: z.number().nullable().optional(),
          height: z.number().nullable().optional(),
          isFlattened: z.boolean().optional(),
        }),
      ),
      searchMatches: z
        .array(
          z.object({
            assetId: z.string(),
            originalName: z.string(),
            startSec: z.number(),
            endSec: z.number(),
            matchReason: z.string(),
          }),
        )
        .optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('STORYBOARD'),
    data: z.object({
      domain: z.enum(['create', 'edit']),
      storyboardId: z.string().nullable(),
      revisionNumber: z.number().int().nonnegative(),
      status: z.string(),
      aspectRatio: aspectRatioSchema,
      scenes: z.array(
        z.object({
          id: z.string(),
          sceneNumber: z.number().int().nonnegative(),
          title: z.string(),
          durationSec: z.number(),
          startSec: z.number().optional(),
          endSec: z.number().optional(),
          visualPrompt: z.string().optional(),
          narration: z.string().optional(),
          cameraDirection: z.string().optional(),
          transition: z.string().optional(),
          assetRefId: z.string().nullable().optional(),
          locked: z.boolean().optional(),
          shotCount: z.number().optional(),
        }),
      ),
      approvedRevisionId: z.string().nullable().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('TIMELINE_EDITOR'),
    data: z.object({
      domain: z.enum(['create', 'edit']),
      timelineId: z.string().nullable(),
      revisionId: z.string().nullable(),
      durationMs: z.number().nonnegative(),
      aspectRatio: aspectRatioSchema,
      clipCount: z.number().int().nonnegative(),
      pendingProposalsCount: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('VIDEO_PREVIEW'),
    data: z.object({
      domain: z.enum(['create', 'edit', 'reverse_engineering']),
      aspectRatio: aspectRatioSchema,
      durationSec: z.number().nonnegative(),
      previewKind: z.enum(['draft', 'validated', 'final']),
      videoUrl: z.string().nullable(),
      posterUrl: z.string().nullable().optional(),
      storyboardImageUrl: z.string().nullable().optional(),
      qaPassed: z.boolean(),
      expiresAt: z.string().nullable().optional(),
      renderJobId: z.string().nullable().optional(),
      styleProfileId: z.string().nullable().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('STYLE_EDITOR'),
    data: z.object({
      styleId: z.string().nullable(),
      styleName: z.string(),
      styleDescription: z.string().nullable().optional(),
      visibility: z.string().optional(),
      preferredTargetMode: z.enum(['create', 'edit']).nullable().optional(),
      productionType: z.string().nullable().optional(),
      styleCategory: z.string().nullable().optional(),
      revisionNumber: z.number().optional(),
      contentHash: z.string().nullable().optional(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('REFERENCE_ANALYSIS'),
    data: z.object({
      analysisSetId: z.string().nullable(),
      styleId: z.string().nullable(),
      styleName: z.string(),
      sourcesCount: z.number().int().nonnegative(),
      measuredCapabilitiesCount: z.number().int().nonnegative(),
      coveragePct: z.number().nullable().optional(),
      recurringTraits: z.array(z.string()),
      conflictsCount: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('PRODUCTION_PLAN'),
    data: z.object({
      domain: z.enum(['create', 'edit']),
      planId: z.string().nullable(),
      revisionId: z.string().nullable(),
      revisionNumber: z.number().int().nonnegative(),
      planHash: z.string().nullable(),
      aspectRatio: aspectRatioSchema,
      approvalStatus: z.enum(['pending', 'approved', 'stale', 'revoked']),
      cloudRenderConfigured: z.boolean(),
      blockers: z.array(z.string()),
      summaryLines: z.array(z.string()),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('REVISION_DIFF'),
    data: z.object({
      domain: z.enum(['create', 'edit', 'reverse_engineering']),
      proposalId: z.string().nullable(),
      entityType: z.enum(['script', 'storyboard', 'timeline', 'style']),
      entityId: z.string().nullable(),
      baseHash: z.string().nullable().optional(),
      status: z.enum(['pending', 'applied', 'rejected']),
      prompt: z.string(),
      changes: z.array(
        z.object({
          path: z.string(),
          before: z.string(),
          after: z.string(),
        }),
      ),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('QA_REPORT'),
    data: z.object({
      domain: z.enum(['create', 'edit', 'reverse_engineering']),
      overallStatus: z.enum(['pass', 'warn', 'fail', 'pending']),
      checks: z.array(
        z.object({
          id: z.string(),
          label: z.string(),
          passed: z.boolean(),
          detail: z.string(),
        }),
      ),
      limitations: z.array(z.string()),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('EXPORT_CARD'),
    data: z.object({
      domain: z.enum(['create', 'edit']),
      projectId: z.string(),
      exports: z.array(
        z.object({
          id: z.string(),
          platform: z.string(),
          aspectRatio: aspectRatioSchema,
          status: z.string(),
          downloadUrl: z.string().nullable().optional(),
          checksum: z.string().nullable().optional(),
        }),
      ),
      supportedPlatforms: z.array(z.string()),
    }),
  }),
  z.object({
    ...baseFieldsSchema,
    type: z.literal('RENDER_STATUS'),
    data: z.object({
      domain: z.enum(['create', 'edit']),
      jobId: z.string().nullable(),
      status: z.string(),
      progressPct: z.number().min(0).max(100),
      stageLabel: z.string(),
      cloudRenderConfigured: z.boolean(),
      outputUrl: z.string().nullable().optional(),
      errorMessage: z.string().nullable().optional(),
    }),
  }),
]);

export function parseValidatedArtifacts(raw: unknown): ConversationArtifact[] {
  if (!Array.isArray(raw)) return [];
  const valid: ConversationArtifact[] = [];
  for (const entry of raw) {
    const res = artifactSchema.safeParse(entry);
    if (res.success) {
      valid.push(res.data as ConversationArtifact);
    }
  }
  return valid;
}

export function isConversationArtifact(val: unknown): val is ConversationArtifact {
  return artifactSchema.safeParse(val).success;
}
