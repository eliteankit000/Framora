import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

process.env.NODE_ENV = 'test';
process.env.VISTOON_TEST_ISOLATED = '1';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';

const {
  assembleMessagePartsFromEvents,
  buildSafeChatTitle,
  isDefaultConversationTitle,
  CHAT_EVENT_TYPES,
} = await import('../server/lib/chat/event-store.ts');
const { formatSseFrame, splitTextIntoStreamChunks } = await import('../server/lib/chat/safe-stream.ts');
const { validateSafeMarkdownUrl, SafeMarkdown } = await import('../src/claude-shell/chat/markdown.tsx');
const { closeDatabase } = await import('../server/db.ts');

test.after(async () => {
  await closeDatabase();
});

test('CHAT_EVENT_TYPES contains all 13 canonical Phase 1 streaming event types', () => {
  assert.deepEqual([...CHAT_EVENT_TYPES], [
    'message.start',
    'text.delta',
    'activity.start',
    'activity.update',
    'activity.end',
    'plan.update',
    'artifact.create',
    'artifact.update',
    'artifact.collapse',
    'approval.request',
    'approval.resolve',
    'error',
    'message.end',
  ]);
});

test('assembleMessagePartsFromEvents orders out-of-order events and dedupes duplicate seqs', () => {
  const base = {
    conversationId: 'conv_1',
    runId: 'run_1',
    messageId: 'msg_a1',
    ts: '2026-12-25T07:00:00.000Z',
  };
  const events: any[] = [
    { ...base, id: 'e6', seq: 6, type: 'message.end', payload: { status: 'complete', partial: false } },
    { ...base, id: 'e4', seq: 4, type: 'text.delta', payload: { delta: 'world!' } },
    { ...base, id: 'e4_dup', seq: 4, type: 'text.delta', payload: { delta: 'DUPLICATE' } },
    { ...base, id: 'e1', seq: 1, type: 'message.start', payload: { role: 'assistant' } },
    {
      ...base,
      id: 'e2',
      seq: 2,
      type: 'activity.start',
      payload: { activityId: 'act_1', label: 'Analyzing footage', progressCurrent: 1, progressTotal: 3 },
    },
    { ...base, id: 'e3', seq: 3, type: 'text.delta', payload: { delta: 'Hello ' } },
    {
      ...base,
      id: 'e5',
      seq: 5,
      type: 'activity.end',
      payload: { activityId: 'act_1', status: 'done', elapsedMs: 120, summary: 'Scanned 3 clips' },
    },
  ];

  const out = assembleMessagePartsFromEvents(events);
  assert.equal(out.text, 'Hello world!');
  assert.equal(out.status, 'complete');
  assert.equal(out.partial, false);
  const actPart = out.parts.find((p) => p.type === 'activity');
  assert.ok(actPart);
  assert.equal(actPart.data.status, 'done');
  assert.equal(actPart.data.elapsedMs, 120);
  assert.equal(actPart.data.summary, 'Scanned 3 clips');
});

test('assembleMessagePartsFromEvents handles partial cancellation, plans, approvals, and artifact collapse', () => {
  const base = {
    conversationId: 'conv_2',
    runId: 'run_2',
    messageId: 'msg_a2',
    ts: '2026-12-25T07:01:00.000Z',
  };
  const events: any[] = [
    { ...base, id: 'e1', seq: 1, type: 'message.start', payload: {} },
    {
      ...base,
      id: 'e2',
      seq: 2,
      type: 'plan.update',
      payload: {
        planId: 'p1',
        title: 'Build edit',
        steps: [
          { id: 's1', label: 'Trim', status: 'done' },
          { id: 's2', label: 'Caption', status: 'running' },
        ],
      },
    },
    {
      ...base,
      id: 'e3',
      seq: 3,
      type: 'approval.request',
      payload: {
        approvalId: 'ap_1',
        title: 'Render final export',
        revisionId: 'rev_4',
        contentHash: 'abc123',
        status: 'pending',
        options: [{ key: '1', id: 'approve', label: 'Approve', effect: 'Starts render' }],
      },
    },
    {
      ...base,
      id: 'e4',
      seq: 4,
      type: 'approval.resolve',
      payload: { approvalId: 'ap_1', status: 'approved', chosenOptionId: 'approve' },
    },
    {
      ...base,
      id: 'e5',
      seq: 5,
      type: 'artifact.create',
      payload: { artifact: { id: 'art_1', type: 'option_picker', revision: 1 } },
    },
    {
      ...base,
      id: 'e6',
      seq: 6,
      type: 'artifact.collapse',
      payload: { artifactId: 'art_1', summary: 'Selected: Idea 2' },
    },
    { ...base, id: 'e7', seq: 7, type: 'text.delta', payload: { delta: 'Partial output...' } },
    { ...base, id: 'e8', seq: 8, type: 'message.end', payload: { status: 'cancelled', partial: true } },
  ];

  const out = assembleMessagePartsFromEvents(events);
  assert.equal(out.text, 'Partial output...');
  assert.equal(out.status, 'cancelled');
  assert.equal(out.partial, true);
  assert.equal(out.parts.find((p) => p.type === 'plan')?.data.title, 'Build edit');
  assert.equal(out.parts.find((p) => p.type === 'approval_request')?.data.status, 'approved');
  assert.equal(out.parts.find((p) => p.type === 'artifact_ref')?.data.collapsed, true);
  assert.equal(out.parts.find((p) => p.type === 'artifact_ref')?.data.lifecycle, 'collapsed');
  assert.equal(out.parts.find((p) => p.type === 'artifact_ref')?.data.summaryLabel, 'Selected: Idea 2');
});

test('splitTextIntoStreamChunks preserves full text and redacts secret patterns', () => {
  const secretLike = 'OPENAI_API_KEY=sk-1234567890abcdefghijklmnop done';
  const chunks = splitTextIntoStreamChunks(secretLike, 20);
  const joined = chunks.join('');
  assert.ok(!joined.includes('sk-1234567890abcdefghijklmnop'), `Secret leaked: ${joined}`);

  const normal = 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen.';
  const normalChunks = splitTextIntoStreamChunks(normal, 24);
  assert.ok(normalChunks.length >= 2);
  assert.equal(normalChunks.join(''), normal);
});

test('formatSseFrame formats id, event, and JSON data line cleanly', () => {
  const frame = formatSseFrame({
    id: 'evt_1',
    conversationId: 'conv_1',
    runId: 'run_1',
    messageId: 'msg_1',
    seq: 7,
    type: 'text.delta',
    payload: { delta: 'hi' },
    ts: '2026-12-25T07:02:00.000Z',
  });
  assert.match(frame, /^id: 7\nevent: text\.delta\ndata: \{.*\}\n\n$/);
});

test('buildSafeChatTitle and isDefaultConversationTitle normalize titles safely', () => {
  assert.equal(isDefaultConversationTitle(''), true);
  assert.equal(isDefaultConversationTitle('Untitled Video'), true);
  assert.equal(isDefaultConversationTitle('New chat'), true);
  assert.equal(isDefaultConversationTitle('Product launch teaser'), false);
  const derived = buildSafeChatTitle('  Make a punchy   30-second launch reel\nwith kinetic type  ');
  assert.ok(derived.length > 0 && derived.length <= 64);
  assert.ok(!derived.includes('\n'));
});

test('validateSafeMarkdownUrl rejects dangerous schemes and accepts safe URLs', () => {
  assert.equal(validateSafeMarkdownUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(validateSafeMarkdownUrl('http://example.com'), 'http://example.com/');
  assert.equal(validateSafeMarkdownUrl('mailto:test@example.com'), 'mailto:test@example.com');
  assert.equal(validateSafeMarkdownUrl('/app/library'), '/app/library');
  assert.equal(validateSafeMarkdownUrl('javascript:alert(1)'), null);
  assert.equal(validateSafeMarkdownUrl('JAVASCRIPT:alert(1)'), null);
  assert.equal(validateSafeMarkdownUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(validateSafeMarkdownUrl('vbscript:msgbox(1)'), null);
  assert.equal(validateSafeMarkdownUrl('//evil.example/x'), null);
});

test('SafeMarkdown renders XSS payloads as escaped plain text and strips unsafe links', () => {
  const payload = [
    '# Title',
    '',
    '<script>alert("xss")</script>',
    '<img src=x onerror=alert(1)>',
    '[bad](javascript:alert(1)) and [good](https://example.com)',
    '',
    '| Col A | Col B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '> Quote line',
    '',
    '```ts',
    'const x = "<script>";',
    '```',
  ].join('\n');

  const html = renderToStaticMarkup(React.createElement(SafeMarkdown, { content: payload }));
  assert.ok(!html.includes('<script>'), 'Raw <script> tag must never appear');
  assert.ok(html.includes('&lt;script&gt;'), 'Script payload should be escaped as text');
  assert.ok(!html.includes('<img '), 'Raw <img> tag must never appear');
  assert.ok(!html.includes('href="javascript:'), 'javascript: href must never appear');
  assert.ok(html.includes('href="https://example.com/"'), 'Safe https link should render');
  assert.ok(html.includes('<table'), 'Markdown table should render');
  assert.ok(html.includes('<blockquote'), 'Blockquote should render');
  assert.ok(html.includes('<pre'), 'Code block should render');
});
