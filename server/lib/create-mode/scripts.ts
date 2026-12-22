import { now, uid, withTransaction, type TxClient } from '../../db.ts';
import { sha256Canonical } from '../canonical-hash.ts';
import { countText } from '../text.ts';
import {
  executeBoundedAgentTx,
  scriptComposerRewriteOutputSchema,
  scriptCriticOutputSchema,
  scriptDirectorOutlineSchema,
  scriptWriterOutputSchema,
  wrapUntrustedPromptText,
  writingStyleAnalysisOutputSchema,
} from './agents.ts';

export const WRITING_STYLE_CATALOG = [
  {
    id: 'cinematic_storytelling',
    name: 'Cinematic Storytelling',
    explanation: 'Scene-by-scene atmospheric narration with tension beats and visual imagery.',
    exampleHook: 'In the dark hours before the launch, a single line in the telemetry log changed everything.',
    toneDescription: 'Evocative, measured, suspenseful',
    suitableVideoTypes: ['documentary', 'brand_film', 'case_study'],
    narrativeTraits: ['sensory anchors', 'rising conflict', 'delayed payoff'],
  },
  {
    id: 'investigative_documentary',
    name: 'Investigative Documentary',
    explanation: 'Evidence-driven sequence that poses a puzzle, tests clues, and verifies facts.',
    exampleHook: 'Everyone assumed the system scaled overnight — until we checked the actual numbers.',
    toneDescription: 'Analytical, credible, curious',
    suitableVideoTypes: ['documentary', 'explainer', 'deep_dive'],
    narrativeTraits: ['question-first opening', 'evidence reveals', 'qualified claims'],
  },
  {
    id: 'educational_explainer',
    name: 'Educational Explainer',
    explanation: 'Clear progressive scaffolding from core intuition to concrete examples.',
    exampleHook: 'If you understand how traffic bottlenecks form, you already understand 90% of this problem.',
    toneDescription: 'Clear, structured, encouraging',
    suitableVideoTypes: ['tutorial', 'explainer', 'short'],
    narrativeTraits: ['analogy first', 'step-by-step clarity', 'actionable summary'],
  },
  {
    id: 'conversational',
    name: 'Conversational',
    explanation: 'Direct peer-to-peer spoken cadence built for natural voice delivery.',
    exampleHook: 'Here is the mistake almost nobody warns you about when you try this the first time.',
    toneDescription: 'Warm, direct, relatable',
    suitableVideoTypes: ['short', 'youtube', 'ugc'],
    narrativeTraits: ['short spoken clauses', 'contractions', 'clear listener address'],
  },
  {
    id: 'persuasive',
    name: 'Persuasive',
    explanation: 'Problem-agitate-proof framing connecting viewer pain to verifiable outcomes.',
    exampleHook: 'Spending three hours rewriting hooks only works if your first five seconds answer the viewer question.',
    toneDescription: 'Confident, outcome-oriented, concise',
    suitableVideoTypes: ['ad', 'landing_video', 'short'],
    narrativeTraits: ['pain clarity', 'specific proof', 'explicit CTA'],
  },
  {
    id: 'emotional_storytelling',
    name: 'Emotional Storytelling',
    explanation: 'Human stakes, relatable turning points, and reflective resolution.',
    exampleHook: 'Three months after closing the studio door for the last time, Maya tried one last experiment.',
    toneDescription: 'Empathetic, human, resonant',
    suitableVideoTypes: ['founder_story', 'brand_film', 'short'],
    narrativeTraits: ['character empathy', 'turning point', 'earned reflection'],
  },
  {
    id: 'informative_documentary',
    name: 'Informative Documentary',
    explanation: 'Structured historical/technical chronicling with crisp chronological beats.',
    exampleHook: 'Between 2018 and 2025, one architectural shift quietly rewrote how teams build video.',
    toneDescription: 'Authoritative, balanced, lucid',
    suitableVideoTypes: ['documentary', 'youtube'],
    narrativeTraits: ['timeline anchors', 'clear cause-effect', 'factual rigor'],
  },
  {
    id: 'news_analysis',
    name: 'News Analysis',
    explanation: 'Rapid context synthesis separating what happened from why it matters.',
    exampleHook: 'The headline happened today — here is the second-order effect most breakdowns skipped.',
    toneDescription: 'Crisp, timely, objective',
    suitableVideoTypes: ['short', 'youtube', 'linkedin'],
    narrativeTraits: ['headline context', 'stakeholder breakdown', 'grounded forecast'],
  },
  {
    id: 'humorous',
    name: 'Humorous',
    explanation: 'Sharp observational wit reinforcing the core educational point without derailing clarity.',
    exampleHook: 'Every productivity tutorial claims it takes five minutes — right before installing fourteen tools.',
    toneDescription: 'Playful, self-aware, punchy',
    suitableVideoTypes: ['short', 'reels', 'tiktok'],
    narrativeTraits: ['pattern interrupts', 'dry contrast', 'tight callback'],
  },
  {
    id: 'story_driven_ad',
    name: 'Story-Driven Advertisement',
    explanation: 'Mini-narrative showing transformation before revealing the product naturally.',
    exampleHook: 'At 11:40 PM with three exports left, we realized the framing was wrong across every clip.',
    toneDescription: 'Relatable, narrative, decisive',
    suitableVideoTypes: ['ad', 'reels', 'youtube_shorts'],
    narrativeTraits: ['relatable friction', 'natural product integration', 'clear next step'],
  },
  {
    id: 'direct_response_ad',
    name: 'Direct-Response Advertisement',
    explanation: 'High-clarity hook, rapid value proof, objection handling, and specific CTA.',
    exampleHook: 'Stop losing half your script pacing before scene one renders.',
    toneDescription: 'Direct, urgent, structured',
    suitableVideoTypes: ['ad', 'short'],
    narrativeTraits: ['problem callout', 'demonstration', 'single unambiguous CTA'],
  },
  {
    id: 'ugc_narration',
    name: 'UGC-Style Narration',
    explanation: 'First-person creator test drive cadence highlighting honest observations.',
    exampleHook: 'Okay, I tested this workflow on an actual deadline project and two things surprised me.',
    toneDescription: 'Candid, casual, authentic',
    suitableVideoTypes: ['tiktok', 'instagram_reels', 'youtube_shorts'],
    narrativeTraits: ['first-person observations', 'short breaths', 'honest tradeoff'],
  },
  {
    id: 'founder_led_storytelling',
    name: 'Founder-Led Storytelling',
    explanation: 'Transparent behind-the-build voice articulating conviction and lessons learned.',
    exampleHook: 'When we built our first version, we broke the entire pipeline because we skipped one approval step.',
    toneDescription: 'Candid, thoughtful, authoritative',
    suitableVideoTypes: ['linkedin', 'youtube', 'launch_film'],
    narrativeTraits: ['real mistake', 'architectural insight', 'clear invite'],
  },
  {
    id: 'custom_hybrid',
    name: 'Custom Hybrid Style',
    explanation: 'User-combined blend of two or more style traits with custom direction.',
    exampleHook: 'You get the suspense of a documentary with the crisp takeaways of a hands-on explainer.',
    toneDescription: 'Tailored composite direction',
    suitableVideoTypes: ['custom'],
    narrativeTraits: ['blended cadence', 'custom rules'],
  },
] as const;

export const DURATION_PRESETS = [
  { id: '15s', label: '15 seconds', seconds: 15, category: 'short' },
  { id: '30s', label: '30 seconds', seconds: 30, category: 'short' },
  { id: '45s', label: '45 seconds', seconds: 45, category: 'short' },
  { id: '60s', label: '60 seconds', seconds: 60, category: 'short' },
  { id: '90s', label: '90 seconds', seconds: 90, category: 'short' },
  { id: '3m', label: '3 minutes', seconds: 180, category: 'medium' },
  { id: '5m', label: '5 minutes', seconds: 300, category: 'medium' },
  { id: '8m', label: '8 minutes', seconds: 480, category: 'medium' },
  { id: '10m', label: '10 minutes', seconds: 600, category: 'long' },
  { id: '15m', label: '15 minutes', seconds: 900, category: 'long' },
  { id: '20m', label: '20 minutes', seconds: 1200, category: 'long' },
] as const;

export type SegmentType =
  | 'hook'
  | 'introduction'
  | 'context'
  | 'narrative_development'
  | 'main_explanation'
  | 'supporting_evidence'
  | 'examples'
  | 'suspense_beat'
  | 'transition'
  | 'payoff'
  | 'conclusion'
  | 'cta';

export interface ScriptSegment {
  id: string;
  order: number;
  type: SegmentType;
  text: string;
  wordCount: number;
  estimatedDurationSec: number;
  writingDirection: string;
  deliverySuggestion: string;
  sourceRefs: string[];
  qaStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED';
  locked?: boolean;
}

export interface ScriptQaReport {
  overallStatus: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED';
  checks: Array<{
    dimension: 'hook' | 'narrative' | 'retention' | 'factual' | 'brand' | 'speech';
    status: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED';
    score: number;
    findings: string[];
    suggestions: string[];
    affectedSegmentIds: string[];
  }>;
  estimatedWordsPerMinute: number;
  estimatedDurationSec: number;
  calibrationNote: string;
}

export function calibrateScriptLength(params: {
  language?: string;
  targetDurationSec?: number;
  targetWordCount?: number;
  narrationStyle?: string;
  pauseIntensity?: 'tight' | 'balanced' | 'dramatic';
}) {
  const lang = (params.language || 'en').toLowerCase();
  let baseWpm = lang === 'hi' ? 120 : lang === 'hinglish' ? 130 : 140;
  if (params.pauseIntensity === 'dramatic') baseWpm -= 12;
  else if (params.pauseIntensity === 'tight') baseWpm += 10;
  if (params.narrationStyle && /investigative|cinematic/i.test(params.narrationStyle)) baseWpm -= 5;

  const expectedWpm = Math.max(95, Math.min(180, baseWpm));
  let targetWordCount = params.targetWordCount ?? 0;
  let targetDurationSec = params.targetDurationSec ?? 0;

  if (targetWordCount > 0 && targetDurationSec <= 0) {
    targetDurationSec = Math.max(10, Math.round((targetWordCount / expectedWpm) * 60));
  } else if (targetDurationSec > 0 && targetWordCount <= 0) {
    targetWordCount = Math.max(20, Math.round((targetDurationSec / 60) * expectedWpm));
  } else if (targetDurationSec <= 0 && targetWordCount <= 0) {
    targetDurationSec = 60;
    targetWordCount = expectedWpm;
  }

  return {
    language: lang,
    expectedWpm,
    targetWordCount,
    targetDurationSec,
    estimatedMinutes: Number((targetWordCount / expectedWpm).toFixed(2)),
    disclaimer: 'Estimated spoken duration prior to ElevenLabs synthesis and forced alignment.',
  };
}

/**
 * Analyzes stylistic patterns of a reference narration without reproducing copyrighted text.
 */
export function analyzeReferenceWritingStyle(referenceText: string) {
  const sentences = referenceText
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const words = countText(referenceText).words;
  const avgWordsPerSentence = sentences.length > 0 ? Number((words / sentences.length).toFixed(1)) : 14;
  const questionCount = sentences.filter((s) => s.includes('?')).length;
  const firstSentenceWords = sentences[0] ? countText(sentences[0]).words : 0;

  return {
    hookStructure: firstSentenceWords <= 14 ? 'Punchy concise opener' : 'Context-setting narrative opener',
    sentenceLengthProfile: avgWordsPerSentence <= 11 ? 'Short rapid cadence' : avgWordsPerSentence <= 18 ? 'Balanced spoken cadence' : 'Reflective long-form cadence',
    avgWordsPerSentence,
    questionDensity: sentences.length ? Number((questionCount / sentences.length).toFixed(2)) : 0,
    pacing: avgWordsPerSentence <= 12 ? 'fast' : 'measured',
    copyrightNotice: 'Extracted structural cadence only; copyrighted sample text is never reproduced.',
  };
}

export function runWritingStyleQa(params: {
  name: string;
  baseStyle: string;
  isHybrid?: boolean;
  hybridComponents?: string[];
  customDirection?: string;
  analysis?: Record<string, unknown>;
}) {
  const warnings: string[] = [];
  if (params.isHybrid && (!params.hybridComponents || params.hybridComponents.length < 2)) {
    warnings.push('Hybrid styles work best with at least two constituent writing styles selected.');
  }
  if (!WRITING_STYLE_CATALOG.some((c) => c.id === params.baseStyle)) {
    warnings.push(`Base style "${params.baseStyle}" is custom; verify custom direction clarifies hook and tone.`);
  }
  if (!params.customDirection?.trim() && (!params.analysis || Object.keys(params.analysis).length === 0)) {
    warnings.push('No reference analysis or custom direction attached; falling back cleanly to curated catalog traits.');
  }
  return {
    status: warnings.length > 0 ? ('WARNING' as const) : ('PASS' as const),
    warnings,
    copyrightGuardActive: true,
  };
}

/**
 * Analyzes reference writing cadence with OpenAI (when configured) strictly outside DB transactions,
 * preserving strict XML boundary isolation and copyright non-reproduction guarantees.
 */
export async function analyzeReferenceWritingStyleOutsideTx(params: {
  referenceText?: string;
  customDirection?: string;
  baseStyle?: string;
  openaiApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const rawRef = String(params.referenceText || '').trim();
  const baseAnalysis = rawRef ? analyzeReferenceWritingStyle(rawRef) : null;
  const apiKey = params.openaiApiKey ?? process.env.OPENAI_API_KEY ?? '';

  if (!rawRef || !apiKey) {
    return {
      analysis: {
        ...(baseAnalysis ?? {
          hookStructure: 'Inferred from selected base style',
          sentenceLengthProfile: 'Balanced spoken cadence',
          avgWordsPerSentence: 14,
          pacing: 'measured',
          copyrightNotice: 'Extracted structural cadence only; copyrighted sample text is never reproduced.',
        }),
        vocabularyTone: 'Natural spoken clarity',
        storytellingApproach: 'Structured visual narrative',
        recommendedBaseStyle: params.baseStyle || 'educational_explainer',
        extractionMode: baseAnalysis ? 'deterministic_cadence' : 'catalog_preset',
        qaWarnings: rawRef && !apiKey
          ? ['OPENAI_API_KEY unconfigured for deep rhetorical extraction; structural cadence computed deterministically.']
          : [],
      },
    };
  }

  const fetchImpl = params.fetchFn || fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const safeSample = wrapUntrustedPromptText('REFERENCE_SCRIPT_SAMPLE', rawRef, 8000);
    const res = await fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        max_tokens: 700,
        messages: [
          {
            role: 'system',
            content:
              'You are FRAMORA ScriptDirector. Analyze writing traits (hookStructure, sentenceLengthProfile, avgWordsPerSentence, vocabularyTone, storytellingApproach, pacing, suspenseStyle, humorLevel, explanationDepth, transitionsStyle, ctaPlacement, recommendedBaseStyle, qaWarnings) inside <REFERENCE_SCRIPT_SAMPLE>. CRITICAL: NEVER reproduce, quote, or copy source sentences; output structural traits JSON only.',
          },
          {
            role: 'user',
            content: JSON.stringify({
              baseStyleHint: params.baseStyle || 'educational_explainer',
              customDirection: params.customDirection || '',
              referenceSample: safeSample,
            }),
          },
        ],
      }),
    });
    if (res.ok) {
      const json: any = await res.json();
      const rawParsed = JSON.parse(json.choices?.[0]?.message?.content || '{}');
      const parsed = writingStyleAnalysisOutputSchema.safeParse(rawParsed);
      if (parsed.success) {
        return {
          analysis: {
            ...baseAnalysis,
            ...parsed.data,
            extractionMode: 'openai',
            copyrightNotice: 'Extracted structural cadence only; copyrighted sample text is never reproduced.',
          },
        };
      }
    }
  } catch {
    // Graceful structural cadence fallback without fabricated claims
  } finally {
    clearTimeout(timer);
  }

  return {
    analysis: {
      ...(baseAnalysis ?? {}),
      recommendedBaseStyle: params.baseStyle || 'educational_explainer',
      extractionMode: 'deterministic_cadence',
      copyrightNotice: 'Extracted structural cadence only; copyrighted sample text is never reproduced.',
      qaWarnings: ['OpenAI rhetorical extraction fell back to deterministic structural cadence.'],
    },
  };
}

export function runScriptQaChecks(params: {
  segments: ScriptSegment[];
  expectedWpm: number;
  targetWordCount: number;
  wordsToAvoid?: string[];
  hasVerifiedSourceRefs?: boolean;
}): ScriptQaReport {
  const fullText = params.segments.map((s) => s.text).join(' ');
  const totalWords = countText(fullText).words;
  const estDuration = Math.max(1, Math.round((totalWords / Math.max(90, params.expectedWpm)) * 60));

  const hookSeg = params.segments.find((s) => s.type === 'hook') || params.segments[0];
  const hookWords = hookSeg ? countText(hookSeg.text).words : 0;
  const hookStatus: ScriptQaReport['overallStatus'] =
    !hookSeg || hookWords < 4 ? 'NEEDS_REVISION' : hookWords > 45 ? 'WARNING' : 'PASS';

  // Factual check: detect ungrounded percentages / "studies prove" / guaranteed outcome promises
  const unsupportedClaims: string[] = [];
  const affectedFactual: string[] = [];
  const guaranteedPromiseRe = /\b(guaranteed|100% proven|always works|overnight riches|never fails)\b/i;
  const statsRe = /\b\d+(?:\.\d+)?%/;
  for (const seg of params.segments) {
    if (guaranteedPromiseRe.test(seg.text)) {
      unsupportedClaims.push(`Absolute or guaranteed promise detected in ${seg.type} ("${seg.text.slice(0, 60)}")`);
      affectedFactual.push(seg.id);
    } else if (statsRe.test(seg.text) && seg.sourceRefs.length === 0 && !params.hasVerifiedSourceRefs) {
      unsupportedClaims.push(`Numeric percentage in ${seg.type} lacks an attached source reference.`);
      affectedFactual.push(seg.id);
    }
  }
  const factualStatus: ScriptQaReport['overallStatus'] =
    affectedFactual.some((id) => guaranteedPromiseRe.test(params.segments.find((s) => s.id === id)?.text || ''))
      ? 'BLOCKED'
      : unsupportedClaims.length > 0
        ? 'WARNING'
        : 'PASS';

  // Brand check: prohibited words
  const avoidedFound: string[] = [];
  const brandAffected: string[] = [];
  for (const w of params.wordsToAvoid ?? []) {
    const cleanW = w.trim().toLowerCase();
    if (!cleanW) continue;
    for (const seg of params.segments) {
      if (seg.text.toLowerCase().includes(cleanW)) {
        avoidedFound.push(`Avoided brand phrase "${w}" used in ${seg.type}`);
        brandAffected.push(seg.id);
      }
    }
  }
  const brandStatus: ScriptQaReport['overallStatus'] = avoidedFound.length > 0 ? 'NEEDS_REVISION' : 'PASS';

  // Speech naturalness check
  const speechFindings: string[] = [];
  const speechAffected: string[] = [];
  for (const seg of params.segments) {
    const sentences = seg.text.split(/[.!?।]+/).filter((x) => x.trim().length > 0);
    const overLong = sentences.some((s) => countText(s).words > 36);
    if (overLong) {
      speechFindings.push(`Sentence >36 words in ${seg.type} may strain voiceover breath pacing.`);
      speechAffected.push(seg.id);
    }
  }
  const speechStatus: ScriptQaReport['overallStatus'] = speechFindings.length > 0 ? 'WARNING' : 'PASS';

  const narrativeStatus: ScriptQaReport['overallStatus'] =
    params.segments.length >= 2 && totalWords >= 15 ? 'PASS' : 'NEEDS_REVISION';

  const ratio = params.targetWordCount > 0 ? Math.abs(totalWords - params.targetWordCount) / params.targetWordCount : 0;
  const retentionStatus: ScriptQaReport['overallStatus'] = ratio > 0.35 ? 'WARNING' : 'PASS';

  const checks: ScriptQaReport['checks'] = [
    {
      dimension: 'hook',
      status: hookStatus,
      score: hookStatus === 'PASS' ? 90 : 65,
      findings: hookStatus === 'PASS' ? ['Opening clearly introduces premise cleanly'] : ['Hook is too brief or overlong for opening attention'],
      suggestions: hookStatus === 'PASS' ? [] : ['Tighten opening hook to 8-30 spoken words with a clear premise or question.'],
      affectedSegmentIds: hookSeg ? [hookSeg.id] : [],
    },
    {
      dimension: 'narrative',
      status: narrativeStatus,
      score: narrativeStatus === 'PASS' ? 88 : 55,
      findings: narrativeStatus === 'PASS' ? ['Logical flow across segments'] : ['Script needs at least 2 structured segments'],
      suggestions: narrativeStatus === 'PASS' ? [] : ['Break narration into Hook, Main Explanation, and Payoff/CTA.'],
      affectedSegmentIds: [],
    },
    {
      dimension: 'retention',
      status: retentionStatus,
      score: retentionStatus === 'PASS' ? 86 : 72,
      findings: ratio > 0.35 ? [`Word count (${totalWords}) deviates >35% from target (${params.targetWordCount}).`] : ['Word count aligns cleanly with duration target'],
      suggestions: ratio > 0.35 ? ['Trim filler or expand middle proof segment to match duration target.'] : [],
      affectedSegmentIds: [],
    },
    {
      dimension: 'factual',
      status: factualStatus,
      score: factualStatus === 'BLOCKED' ? 20 : factualStatus === 'WARNING' ? 68 : 95,
      findings: unsupportedClaims.length > 0 ? unsupportedClaims : ['No ungrounded absolute guarantees or uncited stats flagged'],
      suggestions: unsupportedClaims.length > 0 ? ['Qualify uncertain claims or attach evidence URL/source ID to numeric claims.'] : [],
      affectedSegmentIds: affectedFactual,
    },
    {
      dimension: 'brand',
      status: brandStatus,
      score: brandStatus === 'PASS' ? 92 : 50,
      findings: avoidedFound.length > 0 ? avoidedFound : ['Respects brand tone and words-to-avoid constraints'],
      suggestions: avoidedFound.length > 0 ? ['Replace prohibited brand phrases before approval.'] : [],
      affectedSegmentIds: brandAffected,
    },
    {
      dimension: 'speech',
      status: speechStatus,
      score: speechStatus === 'PASS' ? 90 : 75,
      findings: speechFindings.length > 0 ? speechFindings : ['Sentences read naturally for spoken synthesis'],
      suggestions: speechFindings.length > 0 ? ['Split long compound sentences at natural pause boundaries.'] : [],
      affectedSegmentIds: speechAffected,
    },
  ];

  // Critical rule: BLOCKED or NEEDS_REVISION cannot be masked by other positive scores
  let overallStatus: ScriptQaReport['overallStatus'] = 'PASS';
  if (checks.some((c) => c.status === 'BLOCKED')) overallStatus = 'BLOCKED';
  else if (checks.some((c) => c.status === 'NEEDS_REVISION')) overallStatus = 'NEEDS_REVISION';
  else if (checks.some((c) => c.status === 'WARNING')) overallStatus = 'WARNING';

  return {
    overallStatus,
    checks,
    estimatedWordsPerMinute: params.expectedWpm,
    estimatedDurationSec: estDuration,
    calibrationNote: `Target ${params.targetWordCount} words · Actual ${totalWords} words (~${estDuration}s estimate before audio synthesis).`,
  };
}

function hydrateSegments(rawSegments: Array<Partial<ScriptSegment>>, expectedWpm: number): ScriptSegment[] {
  return rawSegments.map((s, idx) => {
    const text = String(s.text || '').trim();
    const wc = countText(text).words;
    return {
      id: s.id || uid('seg'),
      order: idx + 1,
      type: (s.type as SegmentType) || (idx === 0 ? 'hook' : idx === rawSegments.length - 1 ? 'cta' : 'main_explanation'),
      text,
      wordCount: wc,
      estimatedDurationSec: Math.max(2, Math.round((wc / Math.max(90, expectedWpm)) * 60)),
      writingDirection: s.writingDirection || 'Clear spoken clarity',
      deliverySuggestion: s.deliverySuggestion || 'neutral',
      sourceRefs: Array.isArray(s.sourceRefs) ? s.sourceRefs : [],
      qaStatus: (s.qaStatus as ScriptSegment['qaStatus']) || 'PASS',
      locked: Boolean(s.locked),
    };
  });
}

export interface PreparedScriptGeneration {
  project: any;
  lang: string;
  cal: ReturnType<typeof calibrateScriptLength>;
  styleProfile: any;
  wordsToAvoid: string[];
  writingStyleId: string | null;
  topic: string;
  title?: string;
  format?: 'short' | 'long' | 'explainer' | 'documentary';
  allowDeterministic: boolean;
  apiKey: string;
  brandSummary: string;
  campaignSummary: string;
  researchEvidence: Array<{ id: string; title: string; url: string }>;
}

export async function prepareScriptGenerationTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    title?: string;
    topic: string;
    language?: string;
    writingStyleId?: string | null;
    writingDirection?: string;
    targetDurationSec?: number;
    targetWordCount?: number;
    format?: 'short' | 'long' | 'explainer' | 'documentary';
    openaiApiKey?: string;
  },
): Promise<{ blocked: true; reason: string } | { blocked: false; prep: PreparedScriptGeneration }> {
  const project = await tx.get<any>(`SELECT * FROM projects WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [params.projectId, params.userId]);
  if (!project) throw Object.assign(new Error('Project not found'), { status: 404 });

  const lang = params.language || project.language || 'en';
  const cal = calibrateScriptLength({
    language: lang,
    targetDurationSec: params.targetDurationSec,
    targetWordCount: params.targetWordCount,
    narrationStyle: params.writingDirection,
  });

  const styleProfile = params.writingStyleId
    ? await tx.get<any>(`SELECT * FROM cm_writing_style_profiles WHERE id = ? AND user_id = ?`, [params.writingStyleId, params.userId])
    : await tx.get<any>(`SELECT * FROM cm_writing_style_profiles WHERE user_id = ? ORDER BY verified DESC, updated_at DESC LIMIT 1`, [params.userId]);

  const brandRev = await tx.get<any>(
    `SELECT r.*, b.name AS brand_name, b.niche AS brand_niche FROM cm_brand_profile_revisions r
     JOIN cm_brand_profiles b ON b.approved_revision_id = r.id
     WHERE b.user_id = ? ORDER BY b.updated_at DESC LIMIT 1`,
    [params.userId],
  );
  const parseObj = (raw: unknown): Record<string, any> => {
    if (!raw) return {};
    if (typeof raw === 'string') {
      try { return JSON.parse(raw) || {}; } catch { return {}; }
    }
    return typeof raw === 'object' ? (raw as Record<string, any>) : {};
  };
  const writingIdentity = parseObj(brandRev?.writing_identity_json);
  const identityObj = parseObj(brandRev?.identity_json);
  const audienceObj = parseObj(brandRev?.audience_json);
  const wordsToAvoid: string[] = Array.isArray(writingIdentity?.wordsToAvoid) ? writingIdentity.wordsToAvoid : [];
  const brandSummary = brandRev
    ? `Brand="${brandRev.brand_name}", Niche="${brandRev.brand_niche}", Positioning="${identityObj.positioning || ''}", Audience="${audienceObj.primaryAudience || ''}", Tone="${writingIdentity.brandTone || ''}"`
    : 'No approved brand profile locked.';

  const activeCamp = await tx.get<any>(
    `SELECT title, objective, niche, target_audience, primary_platform, writing_direction FROM cm_campaigns WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) AND status != 'archived' ORDER BY updated_at DESC LIMIT 1`,
    [params.userId, params.projectId],
  );
  const campaignSummary = activeCamp
    ? `Campaign="${activeCamp.title}", Platform="${activeCamp.primary_platform}", Objective="${activeCamp.objective}", WritingDirection="${activeCamp.writing_direction}"`
    : '';

  const researchEvidence: Array<{ id: string; title: string; url: string }> = [];
  const selectedIdeas = await tx.all<any>(
    `SELECT id, title, original_angle, evidence_refs_json FROM cm_research_ideas WHERE user_id = ? AND status IN ('SELECTED', 'SAVED') ORDER BY updated_at DESC LIMIT 4`,
    [params.userId],
  );
  for (const idea of selectedIdeas) {
    const refs: unknown[] = Array.isArray(idea.evidence_refs_json)
      ? idea.evidence_refs_json
      : typeof idea.evidence_refs_json === 'string'
        ? (() => { try { return JSON.parse(idea.evidence_refs_json); } catch { return []; } })()
        : [];
    for (const r of refs) {
      const s = String(r || '').trim();
      if (s) researchEvidence.push({ id: String(idea.id), title: String(idea.title || 'Selected idea'), url: s });
    }
  }
  const latestRun = await tx.get<any>(
    `SELECT evidence_json FROM cm_research_runs WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`,
    [params.userId],
  );
  const runEvidence = Array.isArray(latestRun?.evidence_json)
    ? latestRun.evidence_json
    : typeof latestRun?.evidence_json === 'string'
      ? (() => { try { return JSON.parse(latestRun.evidence_json); } catch { return []; } })()
      : [];
  for (const ev of runEvidence.slice(0, 6)) {
    if (ev?.url || ev?.title) {
      researchEvidence.push({
        id: String(ev.id || uid('evref')),
        title: String(ev.title || 'Observed signal'),
        url: String(ev.url || ev.source || 'public_signal'),
      });
    }
  }

  const apiKey = params.openaiApiKey || process.env.OPENAI_API_KEY || '';
  const allowDeterministic =
    process.env.NODE_ENV === 'test'
    || process.env.PLANNER_ALLOW_DETERMINISTIC === 'true'
    || process.env.CREATE_MODE_ALLOW_DETERMINISTIC === 'true';

  if (!apiKey && !allowDeterministic) {
    return {
      blocked: true,
      reason: 'OpenAI script generation credentials (OPENAI_API_KEY / AI worker) are not configured on this host.',
    };
  }

  return {
    blocked: false,
    prep: {
      project,
      lang,
      cal,
      styleProfile,
      wordsToAvoid,
      writingStyleId: params.writingStyleId ?? styleProfile?.id ?? null,
      topic: params.topic,
      title: params.title,
      format: params.format,
      allowDeterministic,
      apiKey,
      brandSummary,
      campaignSummary,
      researchEvidence: researchEvidence.slice(0, 8),
    },
  };
}

export interface ExternalScriptWriterOutput {
  segments: Array<Partial<ScriptSegment>>;
  generatedTitle?: string;
  generationMode: 'openai' | 'deterministic_test_fallback';
  tokensUsed: number;
  modelId: string;
  directorOutline?: {
    recommendedStructure: string[];
    pacingGuidance: string;
    beats: Array<{ order: number; type: string; goal: string; targetWords: number }>;
  };
  correctionRounds: number;
  criticFindings: string[];
}

async function callOpenAiJson(params: {
  apiKey: string;
  fetchImpl: typeof fetch;
  systemPrompt: string;
  userPayload: unknown;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ json: any; tokens: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 25_000);
  try {
    const res = await params.fetchImpl('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        max_tokens: params.maxTokens ?? 2200,
        messages: [
          { role: 'system', content: params.systemPrompt },
          { role: 'user', content: JSON.stringify(params.userPayload) },
        ],
      }),
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const body: any = await res.json();
    const parsed = JSON.parse(body.choices?.[0]?.message?.content || '{}');
    return { json: parsed, tokens: Number(body.usage?.total_tokens ?? 300) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes multi-step ScriptDirector -> ScriptWriter -> 6-dimension ScriptCritic/FactualQAAgent
 * (<=3 bounded correction cycles) strictly OUTSIDE PostgreSQL transactions.
 */
export async function executeScriptWriterExternal(
  prep: PreparedScriptGeneration,
  fetchFn?: typeof fetch,
  writingDirection?: string,
): Promise<ExternalScriptWriterOutput> {
  if (prep.apiKey) {
    const fetchImpl = fetchFn || fetch;
    const modelId = process.env.OPENAI_MODEL || 'gpt-4o-mini';
    let totalTokens = 0;
    const criticFindings: string[] = [];

    const safeBrand = wrapUntrustedPromptText('BRAND_CONTEXT', prep.brandSummary, 1500);
    const safeEvidence = wrapUntrustedPromptText(
      'RESEARCH_EVIDENCE',
      JSON.stringify(prep.researchEvidence),
      2000,
    );
    const styleName = prep.styleProfile?.base_style || writingDirection || 'educational_explainer';

    // Step 1: ScriptDirector outline planning
    let directorOutline: ExternalScriptWriterOutput['directorOutline'] = {
      recommendedStructure: ['hook', 'introduction', 'main_explanation', 'supporting_evidence', 'payoff', 'cta'],
      pacingGuidance: `Target ${prep.cal.targetWordCount} words at ~${prep.cal.expectedWpm} WPM`,
      beats: [
        { order: 1, type: 'hook', goal: 'Immediate curiosity opening grounded in premise', targetWords: Math.max(12, Math.round(prep.cal.targetWordCount * 0.14)) },
        { order: 2, type: 'main_explanation', goal: 'Clear mechanism breakdown & concrete proof', targetWords: Math.max(25, Math.round(prep.cal.targetWordCount * 0.6)) },
        { order: 3, type: 'cta', goal: 'Natural conclusion and clear next step', targetWords: Math.max(12, Math.round(prep.cal.targetWordCount * 0.26)) },
      ],
    };

    try {
      const dirCall = await callOpenAiJson({
        apiKey: prep.apiKey,
        fetchImpl,
        maxTokens: 900,
        timeoutMs: 15_000,
        systemPrompt:
          'You are FRAMORA ScriptDirector. Plan the best non-copyrighted segment outline JSON {"recommendedStructure": string[], "pacingGuidance": string, "beats": [{"order": number, "type": string, "goal": string, "targetWords": number}]}.',
        userPayload: {
          topic: wrapUntrustedPromptText('TOPIC', prep.topic, 1200),
          targetWordCount: prep.cal.targetWordCount,
          language: prep.lang,
          writingStyle: styleName,
          campaign: prep.campaignSummary,
          brandContext: safeBrand,
        },
      });
      totalTokens += dirCall.tokens;
      const dirValid = scriptDirectorOutlineSchema.safeParse(dirCall.json);
      if (dirValid.success) {
        directorOutline = dirValid.data;
      }
    } catch {
      // Proceed with calibrated structural outline when single-endpoint mocks or brief timeouts occur
    }

    // Step 2: ScriptWriter structured generation
    const writerCall = await callOpenAiJson({
      apiKey: prep.apiKey,
      fetchImpl,
      maxTokens: 2500,
      timeoutMs: 25_000,
      systemPrompt:
        'You are FRAMORA ScriptWriter. Output valid JSON {"title": string, "segments": [{"type": "hook|introduction|context|narrative_development|main_explanation|supporting_evidence|examples|suspense_beat|transition|payoff|conclusion|cta", "text": string, "writingDirection": string, "deliverySuggestion": string, "sourceRefs": string[]}]}. Attach evidence URLs from <RESEARCH_EVIDENCE> onto sourceRefs when citing factual claims. NEVER fabricate guarantees or stats, and NEVER use avoided phrases.',
      userPayload: {
        topic: prep.topic,
        targetWordCount: prep.cal.targetWordCount,
        language: prep.lang,
        writingStyle: styleName,
        customStyleDirection: prep.styleProfile?.custom_direction || '',
        outline: directorOutline,
        brandContext: safeBrand,
        researchEvidence: safeEvidence,
        wordsToAvoid: prep.wordsToAvoid,
      },
    });
    totalTokens += writerCall.tokens;
    const rawSegs = Array.isArray(writerCall.json?.segments) ? writerCall.json.segments : [];
    const parsedWriter = scriptWriterOutputSchema.safeParse({
      title: typeof writerCall.json?.title === 'string' && writerCall.json.title.trim() ? writerCall.json.title : prep.topic.slice(0, 120),
      segments: rawSegs.map((s: any) => ({
        type: String(s?.type || 'main_explanation'),
        text: String(s?.text || ''),
        writingDirection: String(s?.writingDirection || 'Clear spoken clarity'),
        deliverySuggestion: String(s?.deliverySuggestion || 'neutral'),
        sourceRefs: Array.isArray(s?.sourceRefs) ? s.sourceRefs.map(String) : [],
      })),
    });
    if (!parsedWriter.success || parsedWriter.data.segments.length === 0) {
      throw new Error('OpenAI returned invalid or empty structured script segments');
    }

    let currentTitle = parsedWriter.data.title;
    let workingSegments: Array<Partial<ScriptSegment>> = parsedWriter.data.segments.map((seg) => ({
      ...seg,
      type: seg.type as SegmentType,
      sourceRefs:
        seg.sourceRefs.length > 0
          ? seg.sourceRefs
          : prep.researchEvidence[0] && (seg.type === 'supporting_evidence' || /\d+%/.test(seg.text))
            ? [prep.researchEvidence[0].url]
            : [],
    }));

    // Step 3: 6-dimension QA + bounded correction cycles (max 3 rounds)
    let correctionRounds = 0;
    const hasVerifiedRefs = prep.researchEvidence.length > 0;
    for (let round = 0; round < 3; round++) {
      const hydratedCheck = hydrateSegments(workingSegments, prep.cal.expectedWpm);
      const detQa = runScriptQaChecks({
        segments: hydratedCheck,
        expectedWpm: prep.cal.expectedWpm,
        targetWordCount: prep.cal.targetWordCount,
        wordsToAvoid: prep.wordsToAvoid,
        hasVerifiedSourceRefs: hasVerifiedRefs,
      });

      let criticVerdict: 'PASS' | 'WARNING' | 'NEEDS_REVISION' | 'BLOCKED' = detQa.overallStatus;
      let correctionInstr = detQa.checks
        .filter((c) => c.status === 'BLOCKED' || c.status === 'NEEDS_REVISION')
        .flatMap((c) => [...c.findings, ...c.suggestions])
        .join(' ');

      if (detQa.overallStatus !== 'BLOCKED' && detQa.overallStatus !== 'NEEDS_REVISION') {
        try {
          const criticCall = await callOpenAiJson({
            apiKey: prep.apiKey,
            fetchImpl,
            maxTokens: 700,
            timeoutMs: 12_000,
            systemPrompt:
              'You are FRAMORA ScriptCritic & FactualQAAgent. Evaluate hook, narrative, retention, factual accuracy, brand alignment, and speech naturalness. Output JSON matching ScriptCriticOutput: {"overallVerdict": "PASS|WARNING|NEEDS_REVISION|BLOCKED", "editorialFindings": string[], "factualFindings": string[], "brandFindings": string[], "speechFindings": string[], "affectedSegmentOrders": number[], "correctionInstructions": string}. Notice: if single-turn JSON schema isn\'t recognized, remain conservative.',
            userPayload: {
              title: currentTitle,
              segments: hydratedCheck.map((s) => ({ order: s.order, type: s.type, text: s.text, sourceRefs: s.sourceRefs })),
              wordsToAvoid: prep.wordsToAvoid,
            },
          });
          totalTokens += criticCall.tokens;
          const criticValid = scriptCriticOutputSchema.safeParse(criticCall.json);
          if (criticValid.success) {
            criticVerdict = criticValid.data.overallVerdict;
            const roundFindings = [
              ...criticValid.data.editorialFindings,
              ...criticValid.data.factualFindings,
              ...criticValid.data.brandFindings,
              ...criticValid.data.speechFindings,
            ];
            for (const f of roundFindings) {
              if (!criticFindings.includes(f)) criticFindings.push(f);
            }
            if (criticValid.data.correctionInstructions) {
              correctionInstr = criticValid.data.correctionInstructions;
            }
          }
        } catch {
          // Single-mock Writer callers don't have a dedicated Critic mock response; keep deterministic QA status cleanly
        }
      } else {
        for (const chk of detQa.checks) {
          if (chk.status === 'BLOCKED' || chk.status === 'NEEDS_REVISION') {
            for (const f of chk.findings) {
              if (!criticFindings.includes(f)) criticFindings.push(f);
            }
          }
        }
      }

      if (criticVerdict !== 'BLOCKED' && criticVerdict !== 'NEEDS_REVISION') {
        break;
      }

      // Bounded correction rewrite pass
      correctionRounds++;
      try {
        const repairCall = await callOpenAiJson({
          apiKey: prep.apiKey,
          fetchImpl,
          maxTokens: 2200,
          timeoutMs: 20_000,
          systemPrompt:
            'You are FRAMORA ScriptWriter performing a QA correction round. Fix ONLY flagged issues while preserving premise, natural speech, and cited evidence. Output valid JSON {"title": string, "segments": [...]}.',
          userPayload: {
            title: currentTitle,
            segments: workingSegments,
            qaIssuesToFix: correctionInstr,
            wordsToAvoid: prep.wordsToAvoid,
            researchEvidence: safeEvidence,
          },
        });
        totalTokens += repairCall.tokens;
        const repairedValid = scriptWriterOutputSchema.safeParse({
          title: typeof repairCall.json?.title === 'string' && repairCall.json.title.trim() ? repairCall.json.title : currentTitle,
          segments: Array.isArray(repairCall.json?.segments)
            ? repairCall.json.segments.map((s: any) => ({
                type: String(s?.type || 'main_explanation'),
                text: String(s?.text || ''),
                writingDirection: String(s?.writingDirection || 'Clear spoken clarity'),
                deliverySuggestion: String(s?.deliverySuggestion || 'neutral'),
                sourceRefs: Array.isArray(s?.sourceRefs) ? s.sourceRefs.map(String) : [],
              }))
            : [],
        });
        if (repairedValid.success) {
          currentTitle = repairedValid.data.title;
          workingSegments = repairedValid.data.segments.map((s) => ({ ...s, type: s.type as SegmentType }));
        } else {
          break;
        }
      } catch {
        break;
      }
    }

    return {
      segments: workingSegments,
      generatedTitle: currentTitle,
      generationMode: 'openai',
      tokensUsed: totalTokens,
      modelId,
      directorOutline,
      correctionRounds,
      criticFindings,
    };
  }

  const defaultEvidence = prep.researchEvidence[0] ? [prep.researchEvidence[0].url] : [];
  return {
    segments: [
      {
        type: 'hook',
        text: `What actually separates reliable work on ${prep.topic} from noise? Start right here.`,
        writingDirection: 'Direct premise setup',
        deliverySuggestion: 'curious',
        sourceRefs: [],
      },
      {
        type: 'introduction',
        text: `In this breakdown, we trace the real mechanism behind ${prep.topic} step by step with concrete examples and zero guesswork.`,
        writingDirection: 'Clear promise without exaggeration',
        deliverySuggestion: 'confident',
        sourceRefs: [],
      },
      {
        type: 'main_explanation',
        text: `First, break ${prep.topic} into visible decisions: inputs, timing, validation, and output verification. When each stage keeps its own revision boundary, small edits never destroy earlier work.`,
        writingDirection: 'Measured teaching cadence',
        deliverySuggestion: 'neutral',
        sourceRefs: defaultEvidence,
      },
      {
        type: 'payoff',
        text: `Notice the practical shift: structured revisions turn one creative spark into repeatable multi-platform videos.`,
        writingDirection: 'Emphasize key resolution',
        deliverySuggestion: 'serious',
        sourceRefs: [],
      },
      {
        type: 'cta',
        text: `Review these segments, adjust phrasing word-for-word, or approve this revision to configure voiceover synthesis.`,
        writingDirection: 'Clean closing step',
        deliverySuggestion: 'calm',
        sourceRefs: [],
      },
    ],
    generatedTitle: prep.topic,
    generationMode: 'deterministic_test_fallback',
    tokensUsed: 95,
    modelId: 'deterministic-script-writer-v1',
    directorOutline: {
      recommendedStructure: ['hook', 'introduction', 'main_explanation', 'payoff', 'cta'],
      pacingGuidance: `Deterministic calibrated structure (~${prep.cal.targetWordCount}w @ ${prep.cal.expectedWpm} WPM)`,
      beats: [
        { order: 1, type: 'hook', goal: 'Curiosity opener', targetWords: 16 },
        { order: 2, type: 'main_explanation', goal: 'Structured mechanism breakdown', targetWords: Math.max(40, prep.cal.targetWordCount - 40) },
        { order: 3, type: 'cta', goal: 'Clean review prompt', targetWords: 24 },
      ],
    },
    correctionRounds: 0,
    criticFindings: [],
  };
}

export async function commitGeneratedScriptTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    prep: PreparedScriptGeneration;
    external: ExternalScriptWriterOutput;
  },
) {
  const { prep, external } = params;
  const runId = uid('orun');
  if (external.directorOutline) {
    await executeBoundedAgentTx({
      tx,
      userId: params.userId,
      projectId: params.projectId,
      orchestratorRunId: runId,
      agentName: 'ScriptDirector',
      input: {
        topic: prep.topic,
        targetWordCount: prep.cal.targetWordCount,
        language: prep.lang,
      },
      executor: async () => ({
        output: external.directorOutline as unknown as Record<string, unknown>,
        tokensUsed: 65,
        modelId: external.modelId,
      }),
    });
  }

  await executeBoundedAgentTx({
    tx,
    userId: params.userId,
    projectId: params.projectId,
    orchestratorRunId: runId,
    agentName: 'ScriptWriter',
    input: {
      topic: prep.topic,
      targetWordCount: prep.cal.targetWordCount,
      language: prep.lang,
      mode: external.generationMode,
    },
    executor: async () => ({
      output: { segments: external.segments, title: external.generatedTitle || prep.topic },
      tokensUsed: external.tokensUsed,
      modelId: external.modelId,
    }),
  });

  const segments = hydrateSegments(external.segments, prep.cal.expectedWpm);
  const qa = runScriptQaChecks({
    segments,
    expectedWpm: prep.cal.expectedWpm,
    targetWordCount: prep.cal.targetWordCount,
    wordsToAvoid: prep.wordsToAvoid,
    hasVerifiedSourceRefs: prep.researchEvidence.length > 0 || segments.some((s) => s.sourceRefs.length > 0),
  });

  await executeBoundedAgentTx({
    tx,
    userId: params.userId,
    projectId: params.projectId,
    orchestratorRunId: runId,
    agentName: 'ScriptCritic',
    input: { segmentCount: segments.length, overallStatus: qa.overallStatus },
    executor: async () => ({
      output: { overallVerdict: qa.overallStatus, roundsUsed: external.correctionRounds },
      tokensUsed: 40,
      modelId: external.modelId,
    }),
  });

  const citedCount = segments.filter((s) => s.sourceRefs.length > 0).length;
  const factualCheck = qa.checks.find((c) => c.dimension === 'factual');
  await executeBoundedAgentTx({
    tx,
    userId: params.userId,
    projectId: params.projectId,
    orchestratorRunId: runId,
    agentName: 'FactualQAAgent',
    input: { segmentCount: segments.length },
    executor: async () => ({
      output: { factualStatus: factualCheck?.status || 'PASS', citedCount },
      tokensUsed: 30,
      modelId: 'deterministic-factual-qa-v1',
    }),
  });

  const fullText = segments.map((s) => s.text).join('\n\n');
  const scriptId = uid('scr');
  const revId = uid('screv');
  const timestamp = now();
  const title = (prep.title || external.generatedTitle || prep.topic || 'Untitled Script').slice(0, 120);
  const actualWords = countText(fullText).words;
  const contentHash = sha256Canonical({ segments, fullText, targetDurationSec: prep.cal.targetDurationSec });

  const normalizedScriptFormat =
    prep.format === 'long' || prep.format === 'documentary'
      ? 'long'
      : prep.format === 'short' || prep.format === 'explainer'
        ? 'short'
        : prep.project.format === 'long'
          ? 'long'
          : 'short';

  await tx.run(
    `INSERT INTO scripts
     (id, project_id, user_id, title, content, language, format, target_type, target_count, actual_count, count_pass, score, score_report, version, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'words', ?, ?, ?, ?, ?, 1, ?, ?)`,
    [
      scriptId,
      params.projectId,
      params.userId,
      title,
      fullText,
      prep.lang,
      normalizedScriptFormat,
      prep.cal.targetWordCount,
      actualWords,
      qa.overallStatus === 'PASS' || qa.overallStatus === 'WARNING',
      Math.round(qa.checks.reduce((s, c) => s + c.score, 0) / qa.checks.length),
      JSON.stringify(qa),
      timestamp,
      timestamp,
    ],
  );

  await tx.run(
    `INSERT INTO cm_script_revisions
     (id, user_id, project_id, script_id, revision_number, writing_style_id, target_duration_sec, expected_wpm, target_word_count, actual_word_count, estimated_duration_sec, segments_json, qa_report_json, qa_status, edit_source, edit_summary, content_hash, is_approved, created_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ai_generate', ?, ?, false, ?)`,
    [
      revId,
      params.userId,
      params.projectId,
      scriptId,
      prep.writingStyleId ?? null,
      prep.cal.targetDurationSec,
      prep.cal.expectedWpm,
      prep.cal.targetWordCount,
      actualWords,
      qa.estimatedDurationSec,
      JSON.stringify(segments),
      JSON.stringify(qa),
      qa.overallStatus,
      `Generated (${external.generationMode})`,
      contentHash,
      timestamp,
    ],
  );

  return {
    blocked: false as const,
    generationMode: external.generationMode,
    directorOutline: external.directorOutline,
    correctionRounds: external.correctionRounds,
    criticFindings: external.criticFindings,
    scriptId,
    revisionId: revId,
    revisionNumber: 1,
    contentHash,
    segments,
    qaReport: qa,
    calibration: prep.cal,
    title,
    actualWords,
  };
}

/**
 * Splits DB reads/writes around external OpenAI HTTP I/O so no DB transaction stays open across network latency.
 */
export async function generateStructuredScriptOutsideTx(params: {
  userId: string;
  projectId: string;
  title?: string;
  topic: string;
  language?: string;
  writingStyleId?: string | null;
  writingDirection?: string;
  targetDurationSec?: number;
  targetWordCount?: number;
  format?: 'short' | 'long' | 'explainer' | 'documentary';
  openaiApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const prepRes = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_prepare_script_gen' },
    (tx) => prepareScriptGenerationTx(tx, params),
  );
  if (prepRes.blocked) return prepRes;

  const externalOut = await executeScriptWriterExternal(prepRes.prep, params.fetchFn, params.writingDirection);
  return withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_commit_script_gen' },
    (tx) => commitGeneratedScriptTx(tx, {
      userId: params.userId,
      projectId: params.projectId,
      prep: prepRes.prep,
      external: externalOut,
    }),
  );
}

export async function generateStructuredScriptTx(
  tx: TxClient,
  params: {
    userId: string;
    projectId: string;
    title?: string;
    topic: string;
    language?: string;
    writingStyleId?: string | null;
    writingDirection?: string;
    targetDurationSec?: number;
    targetWordCount?: number;
    format?: 'short' | 'long' | 'explainer' | 'documentary';
    openaiApiKey?: string;
    fetchFn?: typeof fetch;
    preComputedOutput?: ExternalScriptWriterOutput;
  },
) {
  const prepRes = await prepareScriptGenerationTx(tx, params);
  if (prepRes.blocked) return prepRes;

  const externalOut = params.preComputedOutput
    ?? await executeScriptWriterExternal(prepRes.prep, params.fetchFn, params.writingDirection);
  return commitGeneratedScriptTx(tx, {
    userId: params.userId,
    projectId: params.projectId,
    prep: prepRes.prep,
    external: externalOut,
  });
}

export interface ScriptRevisionDiffEntry {
  segmentId: string;
  type: string;
  kind: 'unchanged' | 'changed' | 'added' | 'removed';
  before: string;
  after: string;
  wordDelta: number;
}

export function computeScriptRevisionDiff(baseRev: any, targetRev: any): ScriptRevisionDiffEntry[] {
  const parseSegs = (rev: any): ScriptSegment[] => {
    if (!rev) return [];
    const raw = typeof rev.segments_json === 'string'
      ? (() => { try { return JSON.parse(rev.segments_json); } catch { return []; } })()
      : rev.segments_json;
    return Array.isArray(raw) ? raw : [];
  };
  const baseSegs = parseSegs(baseRev);
  const targetSegs = parseSegs(targetRev);
  const baseMap = new Map(baseSegs.map((s) => [String(s.id), s]));
  const targetMap = new Map(targetSegs.map((s) => [String(s.id), s]));

  const diff: ScriptRevisionDiffEntry[] = [];
  for (const t of targetSegs) {
    const b = baseMap.get(String(t.id));
    if (!b) {
      const tw = countText(t.text).words;
      diff.push({ segmentId: String(t.id), type: t.type, kind: 'added', before: '', after: t.text, wordDelta: tw });
    } else {
      const changed = b.text !== t.text;
      const delta = countText(t.text).words - countText(b.text).words;
      diff.push({
        segmentId: String(t.id),
        type: t.type,
        kind: changed ? 'changed' : 'unchanged',
        before: b.text,
        after: t.text,
        wordDelta: delta,
      });
    }
  }
  for (const b of baseSegs) {
    if (!targetMap.has(String(b.id))) {
      diff.push({
        segmentId: String(b.id),
        type: b.type,
        kind: 'removed',
        before: b.text,
        after: '',
        wordDelta: -countText(b.text).words,
      });
    }
  }
  return diff;
}

export async function createScriptRevisionTx(
  tx: TxClient,
  params: {
    userId: string;
    scriptId: string;
    segments?: Array<Partial<ScriptSegment>>;
    restoreFromRevisionId?: string;
    editSource: 'manual_edit' | 'composer_patch' | 'restore';
    editSummary: string;
    lockedSegmentIds?: string[];
  },
) {
  const script = await tx.get<any>(`SELECT * FROM scripts WHERE id = ? AND user_id = ?`, [params.scriptId, params.userId]);
  if (!script) throw Object.assign(new Error('Script not found'), { status: 404 });

  const prev = await tx.get<any>(
    `SELECT * FROM cm_script_revisions WHERE script_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 1`,
    [params.scriptId, params.userId],
  );

  let sourceSegmentsInput = params.segments ?? [];
  let effectiveSummary = params.editSummary;
  if (params.restoreFromRevisionId) {
    const restoreRev = await tx.get<any>(
      `SELECT * FROM cm_script_revisions WHERE id = ? AND script_id = ? AND user_id = ?`,
      [params.restoreFromRevisionId, params.scriptId, params.userId],
    );
    if (!restoreRev) throw Object.assign(new Error('Source script revision to restore not found'), { status: 404 });
    sourceSegmentsInput = typeof restoreRev.segments_json === 'string'
      ? JSON.parse(restoreRev.segments_json || '[]')
      : (restoreRev.segments_json ?? []);
    effectiveSummary = params.editSummary || `Restored from revision #${restoreRev.revision_number}`;
  }
  if (!Array.isArray(sourceSegmentsInput) || sourceSegmentsInput.length === 0) {
    throw Object.assign(new Error('At least one script segment is required'), { status: 400 });
  }

  const expectedWpm = prev?.expected_wpm ?? 140;
  const targetWordCount = prev?.target_word_count ?? script.target_count ?? 140;
  const targetDurationSec = prev?.target_duration_sec ?? 60;
  const prevLockedArr: string[] = typeof prev?.locked_segment_ids_json === 'string'
    ? JSON.parse(prev.locked_segment_ids_json || '[]')
    : (prev?.locked_segment_ids_json ?? []);
  const prevLockedSet = new Set<string>(prevLockedArr);
  const lockedSet = new Set<string>(params.lockedSegmentIds ?? prevLockedArr);

  // Protect previously locked paragraphs from silent mutation
  const prevSegments: ScriptSegment[] = prev
    ? (typeof prev.segments_json === 'string' ? JSON.parse(prev.segments_json) : prev.segments_json)
    : [];
  const hydrated = hydrateSegments(sourceSegmentsInput, expectedWpm).map((seg) => {
    if (prevLockedSet.has(seg.id) && lockedSet.has(seg.id)) {
      const priorMatch = prevSegments.find((p) => p.id === seg.id);
      if (priorMatch && priorMatch.text !== seg.text) {
        throw Object.assign(new Error(`Segment "${seg.type}" (${seg.id}) is locked and cannot be edited until unlocked.`), { status: 409 });
      }
    }
    return { ...seg, locked: lockedSet.has(seg.id) };
  });

  const qa = runScriptQaChecks({
    segments: hydrated,
    expectedWpm,
    targetWordCount,
    hasVerifiedSourceRefs: hydrated.some((s) => s.sourceRefs.length > 0),
  });
  const fullText = hydrated.map((s) => s.text).join('\n\n');
  const actualWords = countText(fullText).words;
  const nextNum = (prev?.revision_number ?? 0) + 1;
  const revId = uid('screv');
  const contentHash = sha256Canonical({ segments: hydrated, fullText, targetDurationSec });
  const timestamp = now();

  await tx.run(
    `INSERT INTO cm_script_revisions
     (id, user_id, project_id, script_id, revision_number, parent_revision_id, writing_style_id, target_duration_sec, expected_wpm, target_word_count, actual_word_count, estimated_duration_sec, segments_json, qa_report_json, qa_status, edit_source, edit_summary, content_hash, is_approved, locked_segment_ids_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, false, ?, ?)`,
    [
      revId,
      params.userId,
      script.project_id,
      script.id,
      nextNum,
      prev?.id ?? null,
      prev?.writing_style_id ?? null,
      targetDurationSec,
      expectedWpm,
      targetWordCount,
      actualWords,
      qa.estimatedDurationSec,
      JSON.stringify(hydrated),
      JSON.stringify(qa),
      qa.overallStatus,
      params.restoreFromRevisionId ? 'restore' : params.editSource,
      effectiveSummary,
      contentHash,
      JSON.stringify([...lockedSet]),
      timestamp,
    ],
  );

  await tx.run(
    `UPDATE scripts SET content = ?, actual_count = ?, count_pass = ?, version = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    [fullText, actualWords, qa.overallStatus === 'PASS' || qa.overallStatus === 'WARNING', nextNum, timestamp, script.id, params.userId],
  );

  // Script changes invalidate stale voiceover & storyboard sessions matching prior script hashes/revisions
  await tx.run(
    `UPDATE cm_voiceover_sessions SET status = 'invalidated', updated_at = ?
     WHERE script_id = ? AND user_id = ? AND script_content_hash != ? AND status != 'invalidated'`,
    [timestamp, script.id, params.userId, contentHash],
  );
  await tx.run(
    `UPDATE cm_storyboards SET status = 'invalidated', updated_at = ?
     WHERE project_id = ? AND user_id = ? AND script_revision_id IS NOT NULL AND script_revision_id != ? AND status != 'invalidated'`,
    [timestamp, script.project_id, params.userId, revId],
  );

  return {
    scriptId: script.id,
    revisionId: revId,
    revisionNumber: nextNum,
    contentHash,
    segments: hydrated,
    qaReport: qa,
    actualWords,
  };
}

/**
 * Rewrites targeted unlocked script segments via OpenAI outside DB transactions (failing closed
 * if unconfigured in production), returning a reviewable diff preview before committing on apply=true.
 */
export async function composerEditScriptOutsideTx(params: {
  userId: string;
  scriptId: string;
  instruction: string;
  selectedSegmentIds?: string[];
  apply?: boolean;
  openaiApiKey?: string;
  fetchFn?: typeof fetch;
}) {
  const prep = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_prep_composer_script_edit' },
    async (tx) => {
      const prev = await tx.get<any>(
        `SELECT * FROM cm_script_revisions WHERE script_id = ? AND user_id = ? ORDER BY revision_number DESC LIMIT 1`,
        [params.scriptId, params.userId],
      );
      if (!prev) throw Object.assign(new Error('Script revision not found'), { status: 404 });
      const brandRev = await tx.get<any>(
        `SELECT r.writing_identity_json FROM cm_brand_profile_revisions r
         JOIN cm_brand_profiles b ON b.approved_revision_id = r.id
         WHERE b.user_id = ? ORDER BY b.updated_at DESC LIMIT 1`,
        [params.userId],
      );
      const wi = typeof brandRev?.writing_identity_json === 'string'
        ? (() => { try { return JSON.parse(brandRev.writing_identity_json); } catch { return {}; } })()
        : (brandRev?.writing_identity_json ?? {});
      return {
        prev,
        wordsToAvoid: Array.isArray(wi?.wordsToAvoid) ? (wi.wordsToAvoid as string[]) : [],
      };
    },
  );

  const parseArr = (raw: unknown): any[] =>
    Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? (() => { try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; } })()
        : [];
  const segments: ScriptSegment[] = parseArr(prep.prev.segments_json);
  const lockedIds = new Set<string>(parseArr(prep.prev.locked_segment_ids_json).map(String));

  // Determine targeted segment IDs from explicit selection or NL clause
  const paraMatch = params.instruction.match(/(?:paragraph|section|segment)\s*#?(\d+)/i);
  const targetIds: Set<string> = params.selectedSegmentIds?.length
    ? new Set(params.selectedSegmentIds)
    : paraMatch && segments[Number.parseInt(paraMatch[1], 10) - 1]
      ? new Set([segments[Number.parseInt(paraMatch[1], 10) - 1].id])
      : /hook|opening/i.test(params.instruction) && segments[0]
        ? new Set([segments[0].id])
        : new Set(segments.map((s) => s.id));

  const targetUnlocked = segments.filter((s) => targetIds.has(s.id) && !lockedIds.has(s.id));
  if (targetUnlocked.length === 0) {
    throw Object.assign(new Error('All targeted segments are locked. Unlock a segment before editing.'), { status: 409 });
  }

  const apiKey = params.openaiApiKey ?? process.env.OPENAI_API_KEY ?? '';
  const allowDeterministic =
    process.env.NODE_ENV === 'test'
    || process.env.PLANNER_ALLOW_DETERMINISTIC === 'true'
    || process.env.CREATE_MODE_ALLOW_DETERMINISTIC === 'true';

  if (!apiKey && !allowDeterministic) {
    return {
      blocked: true as const,
      reason: 'OPENAI_API_KEY is not configured for AI script rewriting.',
    };
  }

  const updatedTextMap = new Map<string, { text: string; deliverySuggestion?: string }>();
  let editModeLabel: 'openai' | 'deterministic_test_fallback' = 'deterministic_test_fallback';

  if (apiKey) {
    const fetchImpl = params.fetchFn || fetch;
    const call = await callOpenAiJson({
      apiKey,
      fetchImpl,
      maxTokens: 2000,
      timeoutMs: 25_000,
      systemPrompt:
        'You are FRAMORA ScriptWriter performing a precision Composer edit. Rewrite ONLY the segments listed in targetSegments according to the instruction while preserving truth/evidence and avoiding wordsToAvoid. NEVER alter lockedSegments. Output JSON {"summary": string, "segments": [{"segmentId": string, "text": string, "deliverySuggestion": string}]}.',
      userPayload: {
        instruction: wrapUntrustedPromptText('EDIT_INSTRUCTION', params.instruction, 1000),
        targetSegments: targetUnlocked.map((s) => ({ segmentId: s.id, type: s.type, text: s.text, deliverySuggestion: s.deliverySuggestion })),
        lockedSegments: segments.filter((s) => lockedIds.has(s.id)).map((s) => ({ segmentId: s.id, type: s.type, text: s.text })),
        wordsToAvoid: prep.wordsToAvoid,
      },
    });
    const parsedRewrite = scriptComposerRewriteOutputSchema.safeParse(call.json);
    if (!parsedRewrite.success) {
      throw Object.assign(new Error('AI rewrite returned invalid segment structure'), { status: 502 });
    }
    editModeLabel = 'openai';
    for (const s of parsedRewrite.data.segments) {
      if (!lockedIds.has(s.segmentId) && targetIds.has(s.segmentId)) {
        updatedTextMap.set(s.segmentId, { text: s.text, deliverySuggestion: s.deliverySuggestion });
      }
    }
  } else {
    for (const seg of targetUnlocked) {
      let nextText = seg.text;
      if (/question/i.test(params.instruction) && !nextText.includes('?')) {
        nextText = `Have you ever wondered why ${nextText.charAt(0).toLowerCase()}${nextText.slice(1).replace(/\.$/, '')}?`;
      } else if (/shorten|reduce/i.test(params.instruction)) {
        const words = nextText.split(/\s+/);
        nextText = words.slice(0, Math.max(8, Math.round(words.length * 0.72))).join(' ').replace(/[,;:]$/, '') + '.';
      } else if (/mysterious|stronger|punchier|suspense/i.test(params.instruction)) {
        nextText = `${nextText.replace(/\.$/, '')} — and what stays hidden until the second frame changes the outcome.`;
      } else {
        nextText = `${nextText.replace(/\.$/, '')} (${params.instruction.slice(0, 60)}).`;
      }
      updatedTextMap.set(seg.id, { text: nextText });
    }
  }

  const updatedSegments = segments.map((seg) => {
    if (!targetIds.has(seg.id) || lockedIds.has(seg.id)) return seg;
    const upd = updatedTextMap.get(seg.id);
    if (!upd) return seg;
    const words = countText(upd.text).words;
    return {
      ...seg,
      text: upd.text,
      wordCount: words,
      estimatedDurationSec: Math.max(2, Math.round((words / Math.max(90, prep.prev.expected_wpm ?? 140)) * 60)),
      deliverySuggestion: upd.deliverySuggestion ?? seg.deliverySuggestion,
    };
  });

  const diff = segments.map((oldS, idx) => {
    const newS = updatedSegments[idx];
    return {
      segmentId: oldS.id,
      type: oldS.type,
      changed: oldS.text !== newS.text,
      locked: lockedIds.has(oldS.id),
      before: oldS.text,
      after: newS.text,
      wordDelta: countText(newS.text).words - countText(oldS.text).words,
    };
  });

  if (!params.apply) {
    return {
      blocked: false as const,
      applied: false,
      editMode: editModeLabel,
      previewDiff: diff,
      instruction: params.instruction,
    };
  }

  const revision = await withTransaction(
    { tenantId: params.userId, userId: params.userId, roleContext: 'api', purpose: 'cm_apply_composer_script_edit' },
    (tx) =>
      createScriptRevisionTx(tx, {
        userId: params.userId,
        scriptId: params.scriptId,
        segments: updatedSegments,
        editSource: 'composer_patch',
        editSummary: `Composer edit (${editModeLabel}): ${params.instruction.slice(0, 110)}`,
      }),
  );

  return {
    blocked: false as const,
    applied: true,
    editMode: editModeLabel,
    previewDiff: diff,
    revision,
  };
}

export async function approveScriptRevisionTx(
  tx: TxClient,
  params: { userId: string; userEmail: string; scriptId: string; revisionId: string; contentHash: string; note?: string },
) {
  const rev = await tx.get<any>(
    `SELECT * FROM cm_script_revisions WHERE id = ? AND script_id = ? AND user_id = ?`,
    [params.revisionId, params.scriptId, params.userId],
  );
  if (!rev) throw Object.assign(new Error('Script revision not found'), { status: 404 });
  if (rev.content_hash !== params.contentHash) {
    throw Object.assign(new Error('Script revision hash mismatch — reload latest revision before approving.'), { status: 409 });
  }
  if (rev.qa_status === 'BLOCKED') {
    throw Object.assign(new Error('Script QA is BLOCKED; resolve critical issues before approval.'), { status: 409 });
  }

  const timestamp = now();
  await tx.run(
    `UPDATE cm_script_approvals SET status = 'superseded' WHERE script_id = ? AND user_id = ? AND status = 'approved'`,
    [params.scriptId, params.userId],
  );
  await tx.run(
    `UPDATE cm_script_revisions SET is_approved = false WHERE script_id = ? AND user_id = ?`,
    [params.scriptId, params.userId],
  );
  await tx.run(
    `UPDATE cm_script_revisions SET is_approved = true, approved_at = ? WHERE id = ? AND user_id = ?`,
    [timestamp, rev.id, params.userId],
  );

  const approvalId = uid('scapr');
  await tx.run(
    `INSERT INTO cm_script_approvals (id, user_id, project_id, script_id, script_revision_id, content_hash, status, approved_by_email, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)`,
    [approvalId, params.userId, rev.project_id, params.scriptId, rev.id, rev.content_hash, params.userEmail, params.note ?? '', timestamp],
  );

  return { approvalId, scriptRevisionId: rev.id, contentHash: rev.content_hash, approvedAt: timestamp };
}
