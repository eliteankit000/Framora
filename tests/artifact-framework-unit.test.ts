import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.NODE_ENV = 'test';
process.env.VISTOON_TEST_ISOLATED = '1';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';

const { evaluateArtifactPolicyGate, classifyPromptForPolicyGate, computeCanonicalArtifactHash } = await import('../server/lib/chat/policy-gate.ts');
const { upsertSelectionLocally } = await import('../src/claude-shell/chat/selectionClient.ts');
const { OptionPickerArtifactView } = await import('../src/claude-shell/generative-ui/components/OptionPickerArtifact.tsx');
const { GenerativeArtifactFrame } = await import('../src/claude-shell/generative-ui/GenerativeArtifactFrame.tsx');
const { closeDatabase } = await import('../server/db.ts');

test.after(async () => {
  await closeDatabase();
});

function makeOptionPicker(id = 'opt_1', revision = 1, optionsCount = 3, extraTitle = 'Pick ideas') {
  return {
    schemaVersion: 1 as const,
    id,
    type: 'option_picker' as const,
    revision,
    status: 'ready' as const,
    title: extraTitle,
    payload: {
      itemType: 'idea' as const,
      multiSelect: true,
      options: Array.from({ length: optionsCount }, (_, i) => ({
        id: `idea_${i + 1}`,
        label: `Idea ${i + 1}`,
        description: `Pitch concept number ${i + 1}`,
      })),
    },
  };
}

test('Policy gate downgrades greeting, yes/no, trivial, and unrequested cards to plain text', () => {
  assert.equal(classifyPromptForPolicyGate('hi').isEmptyOrGreeting, true);
  assert.equal(classifyPromptForPolicyGate('Thanks!').isEmptyOrGreeting, true);
  assert.equal(classifyPromptForPolicyGate('Can I export MP4?').isYesNoOrSingleValue, true);

  const g1 = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'hello',
    assistantContent: 'Hi! How can I help?',
    generativeArtifacts: [makeOptionPicker()],
    legacyArtifacts: [{ id: 'leg_1', type: 'script_editor', title: 'Script' }],
    persistAudit: false,
  });
  assert.equal(g1.allowedGenerativeArtifacts.length, 0);
  assert.equal(g1.allowedLegacyArtifacts.length, 0);
  assert.ok(g1.decisions.every((d) => d.decision === 'downgrade_to_text'));

  const g2 = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'Can I export MP4?',
    assistantContent: 'Yes.',
    generativeArtifacts: [makeOptionPicker()],
    persistAudit: false,
  });
  assert.equal(g2.allowedGenerativeArtifacts.length, 0);

  const smallNotice = {
    schemaVersion: 1 as const,
    id: 'not_1',
    type: 'notice' as const,
    revision: 1,
    status: 'ready' as const,
    title: 'Tip',
    payload: { severity: 'info' as const, text: 'Tiny text.' },
  };
  const g3 = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me the tip',
    assistantContent: 'Tiny text.',
    generativeArtifacts: [smallNotice],
    persistAudit: false,
  });
  assert.equal(g3.allowedGenerativeArtifacts.length, 0);
  assert.equal(g3.decisions[0].reason, 'below_structured_size_threshold');
});

test('Policy gate enforces max 1 new artifact per turn unless explicitly requested', () => {
  const first = makeOptionPicker('opt_a', 1, 3, 'Ideas A');
  const second = { ...makeOptionPicker('opt_b', 1, 3, 'Ideas B'), subjectKey: 'subject_b' };

  const singleTurn = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me ideas',
    assistantContent: 'Here are options.',
    generativeArtifacts: [first, second],
    persistAudit: false,
  });
  assert.equal(singleTurn.allowedGenerativeArtifacts.length, 1);
  assert.equal(singleTurn.decisions[0].decision, 'allow');
  assert.equal(singleTurn.decisions[1].decision, 'downgrade_to_text');
  assert.equal(singleTurn.decisions[1].reason, 'max_new_artifacts_per_turn_exceeded');

  const multiTurn = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me both sets of ideas and compare',
    assistantContent: 'Here are both.',
    generativeArtifacts: [first, second],
    persistAudit: false,
  });
  assert.equal(multiTurn.allowedGenerativeArtifacts.length, 2);
});

test('Policy gate updates in place, suppresses duplicates, rejects invalid/oversized, and gates progress-only cards', () => {
  const v1 = makeOptionPicker('opt_1', 1, 3);
  const firstPass = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me ideas',
    assistantContent: 'Options',
    generativeArtifacts: [v1],
    persistAudit: false,
  });
  assert.equal(firstPass.allowedGenerativeArtifacts.length, 1);

  // Duplicate hash suppressed
  const dupPass = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me ideas',
    assistantContent: 'Options',
    generativeArtifacts: [v1],
    existingIndex: [
      {
        id: 'opt_1',
        type: 'option_picker',
        subjectKey: 'option_picker',
        revision: 1,
        contentHash: computeCanonicalArtifactHash(v1.payload),
        status: 'ready',
      },
    ],
    persistAudit: false,
  });
  assert.equal(dupPass.allowedGenerativeArtifacts.length, 0);
  assert.equal(dupPass.decisions[0].decision, 'suppress_duplicate');
  // Updated payload triggers update_in_place with monotonic revision
  const v2 = makeOptionPicker('opt_new_id', 1, 4, 'Updated ideas');
  const updatePass = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me ideas',
    assistantContent: 'Updated options',
    generativeArtifacts: [v2],
    existingIndex: [
      {
        id: 'opt_1',
        type: 'option_picker',
        subjectKey: 'option_picker',
        revision: 1,
        contentHash: 'different_hash',
        status: 'ready',
      },
    ],
    persistAudit: false,
  });
  assert.equal(updatePass.decisions[0].decision, 'update_in_place');
  assert.equal(updatePass.allowedGenerativeArtifacts[0].id, 'opt_1');
  assert.equal(updatePass.allowedGenerativeArtifacts[0].revision, 2);
  assert.equal(updatePass.allowedGenerativeArtifacts[0].status, 'updated');

  // Invalid schema rejected
  const invalidPass = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me ideas',
    assistantContent: '',
    generativeArtifacts: [{ schemaVersion: 1, id: 'bad', type: 'unknown_xyz', revision: 1, title: 'Bad', payload: {} }],
    persistAudit: false,
  });
  assert.equal(invalidPass.allowedGenerativeArtifacts.length, 0);
  assert.equal(invalidPass.decisions[0].decision, 'reject_invalid');

  // Oversized payload rejected
  const huge = { ...makeOptionPicker('huge_1', 1, 2), payload: { itemType: 'option', options: [{ id: 'a', label: 'x'.repeat(140_000) }] } };
  const hugePass = evaluateArtifactPolicyGate({
    conversationId: 'c1',
    userId: 'u1',
    promptText: 'show me options',
    assistantContent: '',
    generativeArtifacts: [huge],
    persistAudit: false,
  });
  assert.equal(hugePass.decisions[0].decision, 'reject_invalid');
  assert.equal(hugePass.decisions[0].reason, 'oversized_payload');
});

test('upsertSelectionLocally isolates selections per sourceArtifactId', () => {
  const selA: any = {
    id: 'sel_a',
    sourceArtifactId: 'art_a',
    sourceArtifactRevision: 1,
    itemType: 'idea',
    itemIds: ['i1', 'i2'],
    ranges: [],
    label: '2 ideas',
    createdAt: '2026-12-25T07:00:00Z',
  };
  const selB: any = {
    id: 'sel_b',
    sourceArtifactId: 'art_b',
    sourceArtifactRevision: 1,
    itemType: 'scene',
    itemIds: ['s3'],
    ranges: [],
    label: 'Scene 3',
    createdAt: '2026-12-25T07:01:00Z',
  };
  let list = upsertSelectionLocally([], selA, 'art_a');
  list = upsertSelectionLocally(list, selB, 'art_b');
  assert.equal(list.length, 2);
  list = upsertSelectionLocally(list, null, 'art_a');
  assert.equal(list.length, 1);
  assert.equal(list[0].sourceArtifactId, 'art_b');
});

test('OptionPickerArtifactView is selection-only (zero inputs/uploads) and GenerativeArtifactFrame renders lifecycle states', () => {
  const pickerHtml = renderToStaticMarkup(
    React.createElement(OptionPickerArtifactView, {
      artifact: makeOptionPicker('opt_ssr', 1, 5, 'Choose 2 ideas'),
      onAction: () => {},
      isExpanded: true,
      isModal: false,
      onOpenModal: () => {},
      activeSelections: [],
    }),
  );
  assert.ok(pickerHtml.includes('role="listbox"'));
  assert.ok(pickerHtml.includes('aria-multiselectable="true"'));
  assert.ok(!pickerHtml.includes('<input'), 'Selection-only artifact must contain zero <input>');
  assert.ok(!pickerHtml.includes('<textarea'), 'Selection-only artifact must contain zero <textarea>');
  assert.ok(!pickerHtml.includes('<select'), 'Selection-only artifact must contain zero <select>');

  const collapsedHtml = renderToStaticMarkup(
    React.createElement(GenerativeArtifactFrame, {
      artifact: { ...makeOptionPicker('opt_col', 1, 3), status: 'collapsed', summaryLabel: 'Selected: Idea 2' },
      children: 'Body hidden',
    }),
  );
  assert.ok(collapsedHtml.includes('Selected: Idea 2'));
  assert.ok(!collapsedHtml.includes('Body hidden'));

  const staleHtml = renderToStaticMarkup(
    React.createElement(GenerativeArtifactFrame, {
      artifact: { ...makeOptionPicker('opt_st', 1, 3), status: 'stale', staleReason: 'Revision changed' },
      defaultExpanded: true,
      children: 'Body',
    }),
  );
  assert.ok(staleHtml.includes('Stale'));
  assert.ok(staleHtml.includes('Revision changed'));
});
