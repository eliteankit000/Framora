import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.VISTOON_TEST_ISOLATED = '1';
process.env.PLANNER_ALLOW_DETERMINISTIC = 'true';
process.env.CREATE_MODE_ALLOW_DETERMINISTIC = 'true';
process.env.EDIT_MODE_ALLOW_DETERMINISTIC = 'true';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-chat-int-'));
const mfaKeyPath = path.join(tmpDir, 'mfa_keys.json');
fs.writeFileSync(
  mfaKeyPath,
  JSON.stringify({
    activeVersion: '2026-v1',
    keys: { '2026-v1': crypto.randomBytes(32).toString('hex') },
  }),
);
process.env.MFA_KEY_PATH = mfaKeyPath;
process.env.VISTOON_MFA_ENCRYPTION_KEY =
  process.env.VISTOON_MFA_ENCRYPTION_KEY || '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
process.env.VISTOON_COOKIE_SECRET =
  process.env.VISTOON_COOKIE_SECRET || 'chat-int-cookie-secret-32chars!!';

const { app } = await import('../server/index.ts');
const { db, closeDatabase, now, uid } = await import('../server/db.ts');
const { maybeCompactConversation } = await import('../server/lib/chat/compaction.ts');

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as net.AddressInfo;
      srv.close(() => resolve(addr.port));
    });
  });
}

async function signupVerifiedUser(baseUrl: string, email: string, password: string, displayName: string) {
  const res = await fetch(`${baseUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, displayName }),
  });
  assert.equal(res.status, 201, `Signup failed for ${email}: ${res.status}`);
  const rawSetCookie = res.headers.get('set-cookie') || '';
  const cookie = rawSetCookie.split(';')[0];
  const body = (await res.json()) as any;
  const userId = body.user.id as string;
  db.prepare(
    `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(userId);
  return { userId, cookie, email };
}

async function readSseUntil(
  url: string,
  headers: Record<string, string>,
  predicate: (events: any[]) => boolean,
  timeoutMs = 8000,
): Promise<any[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const events: any[] = [];
  try {
    const res = await fetch(url, { headers: { Accept: 'text/event-stream', ...headers }, signal: ctrl.signal });
    assert.equal(res.status, 200, `SSE failed: ${res.status}`);
    assert.ok(res.body, 'SSE body required');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      while (true) {
        const sep = buf.indexOf('\n\n');
        if (sep === -1) break;
        const block = buf.slice(0, sep);
        buf = buf.slice(sep + 2);
        if (!block.trim() || block.startsWith(':')) continue;
        const dataLines = block
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart());
        if (dataLines.length > 0) {
          events.push(JSON.parse(dataLines.join('\n')));
        }
      }
      if (predicate(events)) {
        ctrl.abort();
        break;
      }
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') throw err;
  } finally {
    clearTimeout(timer);
  }
  return events;
}

test('Phase 1 Chat Core Integration: migration 030, SSE stream, reconnect, idempotency, cancel, branching, tenant isolation, compaction & 1,000+ pagination', async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  try {
    // 1. Verify migration 030 tables exist
    const tables = db
      .prepare(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name IN ('conversation_runs', 'conversation_events', 'conversation_compactions')`,
      )
      .all() as Array<{ table_name: string }>;
    assert.deepEqual(
      tables.map((t) => t.table_name).sort(),
      ['conversation_compactions', 'conversation_events', 'conversation_runs'],
    );

    const stamp = Date.now();
    const userA = await signupVerifiedUser(baseUrl, `chata-${stamp}@framora.test`, 'ChatCore!2026', 'Chat User A');
    const userB = await signupVerifiedUser(baseUrl, `chatb-${stamp}@framora.test`, 'ChatCore!2026', 'Chat User B');

    // 2. Create project with default title and confirm auto-title updates on first prompt
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({ title: 'Untitled Video', aspectRatio: '9:16' }),
    });
    assert.equal(projRes.status, 201);
    const projBody = (await projRes.json()) as any;
    const convId = projBody.project.defaultConversationId as string;
    assert.ok(convId);

    // 3. Idempotency: send twice with identical idempotencyKey -> 1 user message, replayed: true on second
    const idemKey = `idem-${stamp}`;
    const send1 = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: userA.cookie,
        'x-assistant-responder': 'stub',
      },
      body: JSON.stringify({
        content: 'Plan a crisp kinetic launch teaser for FRAMORA',
        idempotencyKey: idemKey,
        stream: false,
      }),
    });
    assert.equal(send1.status, 201);
    const body1 = (await send1.json()) as any;
    assert.equal(body1.replayed, false);
    assert.ok(body1.runId);

    const send2 = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: userA.cookie,
        'x-assistant-responder': 'stub',
      },
      body: JSON.stringify({
        content: 'Plan a crisp kinetic launch teaser for FRAMORA',
        idempotencyKey: idemKey,
        stream: false,
      }),
    });
    assert.equal(send2.status, 200);
    const body2 = (await send2.json()) as any;
    assert.equal(body2.replayed, true);
    assert.equal(body2.runId, body1.runId);
    assert.equal(body2.userMessage.id, body1.userMessage.id);

    const userMsgCount = db
      .prepare(`SELECT COUNT(*) AS cnt FROM conversation_messages WHERE conversation_id = ? AND role = 'user'`)
      .get(convId) as any;
    assert.equal(Number(userMsgCount.cnt), 1);

    const convRow = db.prepare(`SELECT title FROM conversations WHERE id = ?`).get(convId) as any;
    assert.ok(convRow.title && !/^untitled/i.test(convRow.title), `Expected auto-title, got ${convRow.title}`);

    // 4. Real SSE stream + reconnect resume via Last-Event-ID and ?afterSeq=
    const allRun1Events = await readSseUntil(
      `${baseUrl}/api/conversations/${convId}/events?afterSeq=0`,
      { Cookie: userA.cookie },
      (evs) => evs.some((e) => e.type === 'message.end'),
    );
    assert.ok(allRun1Events.length >= 4, `Expected >=4 events, got ${allRun1Events.length}`);
    assert.equal(allRun1Events[0].type, 'message.start');
    assert.equal(allRun1Events[allRun1Events.length - 1].type, 'message.end');
    for (let i = 1; i < allRun1Events.length; i++) {
      assert.ok(allRun1Events[i].seq > allRun1Events[i - 1].seq, 'Events must be strictly ordered by seq');
    }

    const midSeq = allRun1Events[1].seq;
    const resumedEvents = await readSseUntil(
      `${baseUrl}/api/conversations/${convId}/events`,
      { Cookie: userA.cookie, 'Last-Event-ID': String(midSeq) },
      (evs) => evs.some((e) => e.type === 'message.end'),
    );
    assert.deepEqual(
      resumedEvents.map((e) => e.seq),
      allRun1Events.filter((e) => e.seq > midSeq).map((e) => e.seq),
      'Reconnect with Last-Event-ID must replay exact missing events with zero gaps or duplicates',
    );

    // 5. Async streaming + mid-stream safe cancel preserves partial output
    const streamRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: userA.cookie,
        'x-assistant-responder': 'stub',
      },
      body: JSON.stringify({
        content: 'Write a detailed multi-part breakdown of kinetic typography, pacing, sound design, transitions, and framing for social video reels. '.repeat(6),
        stream: true,
        streamPaceMs: 40,
      }),
    });
    assert.equal(streamRes.status, 202);
    const streamBody = (await streamRes.json()) as any;
    const cancelRunId = streamBody.runId as string;
    const afterSeqStart = Number(streamBody.startSeq ?? 0);

    // Wait for at least 1 text.delta before cancelling
    await readSseUntil(
      `${baseUrl}/api/conversations/${convId}/events?afterSeq=${afterSeqStart}`,
      { Cookie: userA.cookie },
      (evs) => evs.some((e) => e.type === 'text.delta'),
    );
    const cancelRes = await fetch(`${baseUrl}/api/conversations/${convId}/runs/${cancelRunId}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({}),
    });
    assert.equal(cancelRes.status, 200);

    const cancelledEvents = await readSseUntil(
      `${baseUrl}/api/conversations/${convId}/events?afterSeq=${afterSeqStart}`,
      { Cookie: userA.cookie },
      (evs) => evs.some((e) => e.type === 'message.end' && e.runId === cancelRunId),
    );
    const endEv = cancelledEvents.find((e) => e.type === 'message.end' && e.runId === cancelRunId);
    assert.ok(endEv, 'Expected message.end for cancelled run');
    assert.equal(endEv.payload.status, 'cancelled');

    const cancelledMsg = db
      .prepare(`SELECT status, content FROM conversation_messages WHERE id = ?`)
      .get(streamBody.assistantMessage.id) as any;
    assert.equal(cancelledMsg.status, 'cancelled');
    assert.ok(cancelledMsg.content.length > 0, 'Partial content must be persisted when cancelled after deltas');

    // 6. Non-destructive retry creates a new assistant branch keeping old reply intact
    const origAssistantId = body1.assistantMessage.id as string;
    const retryRes = await fetch(`${baseUrl}/api/messages/${origAssistantId}/retry`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: userA.cookie,
        'x-assistant-responder': 'stub',
      },
      body: JSON.stringify({ stream: false }),
    });
    assert.equal(retryRes.status, 201);
    const retryBody = (await retryRes.json()) as any;
    assert.notEqual(retryBody.assistantMessage.id, origAssistantId);
    assert.equal(retryBody.assistantMessage.parent_message_id, body1.userMessage.id);
    const bothReplies = db
      .prepare(`SELECT id FROM conversation_messages WHERE conversation_id = ? AND parent_message_id = ? AND role = 'assistant'`)
      .all(convId, body1.userMessage.id) as any[];
    assert.equal(bothReplies.length, 2, 'Retry must keep both old and new assistant branches');

    // 7. Non-destructive edit-resend creates a new user + assistant branch preserving original
    const editRes = await fetch(`${baseUrl}/api/messages/${body1.userMessage.id}/edit-resend`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        Cookie: userA.cookie,
        'x-assistant-responder': 'stub',
      },
      body: JSON.stringify({ content: 'Edited branch prompt for kinetic teaser', stream: false }),
    });
    assert.equal(editRes.status, 201);
    const editBody = (await editRes.json()) as any;
    assert.notEqual(editBody.userMessage.id, body1.userMessage.id);
    const origStillThere = db.prepare(`SELECT content FROM conversation_messages WHERE id = ?`).get(body1.userMessage.id) as any;
    assert.equal(origStillThere.content, 'Plan a crisp kinetic launch teaser for FRAMORA');

    // 8. Tenant isolation: User B receives 404 on User A's events, cancel, retry, and edit-resend
    for (const [label, url, init] of [
      ['events', `${baseUrl}/api/conversations/${convId}/events`, { method: 'GET', headers: { Cookie: userB.cookie } }],
      [
        'cancel',
        `${baseUrl}/api/conversations/${convId}/runs/${cancelRunId}/cancel`,
        { method: 'POST', headers: { 'content-type': 'application/json', Cookie: userB.cookie }, body: '{}' },
      ],
      [
        'retry',
        `${baseUrl}/api/messages/${origAssistantId}/retry`,
        { method: 'POST', headers: { 'content-type': 'application/json', Cookie: userB.cookie }, body: '{}' },
      ],
      [
        'edit-resend',
        `${baseUrl}/api/messages/${body1.userMessage.id}/edit-resend`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', Cookie: userB.cookie },
          body: JSON.stringify({ content: 'Cross-tenant hijack attempt' }),
        },
      ],
    ] as const) {
      const r = await fetch(url, init);
      assert.equal(r.status, 404, `Tenant isolation failed on ${label}: expected 404, got ${r.status}`);
    }

    // 9. Compaction preserves pinned approvals, decisions, assets, and selections
    const cmpProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({ title: 'Compaction Test', aspectRatio: '16:9' }),
    });
    const cmpConvId = ((await cmpProjRes.json()) as any).project.defaultConversationId as string;
    const baseMs = Date.now() - 100_000;
    for (let i = 0; i < 46; i++) {
      const createdAt = new Date(baseMs + i * 1000).toISOString();
      const parts =
        i === 5
          ? [{ version: 1, id: 'ap_pending', type: 'approval_request', data: { approvalId: 'ap_p', title: 'Approve render v4', status: 'pending' } }]
          : i === 6
            ? [{ version: 1, id: 'ap_done', type: 'approval_request', data: { approvalId: 'ap_d', title: 'Approve script v2', status: 'approved' } }]
            : [{ version: 1, id: 'text_main', type: 'text', data: { text: `Message #${i}` } }];
      const meta = i === 3 ? { attachments: ['asset_keep_1'], selectionContext: { sourceLabel: 'Scene 2' } } : {};
      db.prepare(
        `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?)`,
      ).run(
        uid('msg'),
        cmpConvId,
        userA.userId,
        i % 2 === 0 ? 'user' : 'assistant',
        `Historical message content #${i}`,
        JSON.stringify(meta),
        JSON.stringify(parts),
        createdAt,
        createdAt,
      );
    }
    const snap = maybeCompactConversation(cmpConvId, userA.userId, { threshold: 40, keepRecent: 12 });
    assert.ok(snap, 'Expected compaction snapshot');
    assert.equal(snap.messageCount, 34);
    assert.deepEqual(snap.pinnedState.uploadedAssetIds, ['asset_keep_1']);
    assert.equal(snap.pinnedState.pendingApprovals.length, 1);
    assert.equal(snap.pinnedState.pendingApprovals[0].id, 'ap_p');
    assert.equal(snap.pinnedState.decisions.length, 1);
    assert.equal(snap.pinnedState.latestSelections.length, 1);

    // 10. 1,000+ message persistence & pagination check
    const bigProjRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({ title: 'Thousand Messages Test', aspectRatio: '9:16' }),
    });
    const bigConvId = ((await bigProjRes.json()) as any).project.defaultConversationId as string;
    const t0 = Date.now() - 2_000_000;
    db.transaction(() => {
      const stmt = db.prepare(
        `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
         VALUES (?, ?, ?, ?, ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
      );
      for (let i = 0; i < 1050; i++) {
        const ts = new Date(t0 + i * 1000).toISOString();
        stmt.run(`big_${String(i).padStart(4, '0')}`, bigConvId, userA.userId, i % 2 === 0 ? 'user' : 'assistant', `Msg ${i}`, ts, ts);
      }
    })();
    const page1 = await fetch(`${baseUrl}/api/conversations/${bigConvId}/messages?limit=100`, {
      headers: { Cookie: userA.cookie },
    });
    assert.equal(page1.status, 200);
    const page1Body = (await page1.json()) as any;
    assert.equal(page1Body.messages.length, 100);
    assert.equal(page1Body.messages[99].id, 'big_1049');
    assert.equal(page1Body.messages[0].id, 'big_0950');
    assert.equal(page1Body.hasMore, true);
    assert.ok(page1Body.nextCursor);
    assert.ok(typeof page1Body.lastSeq === 'number');
    assert.equal(page1Body.compaction, null);
    const totalBig = db.prepare(`SELECT COUNT(*) AS cnt FROM conversation_messages WHERE conversation_id = ?`).get(bigConvId) as any;
    assert.equal(Number(totalBig.cnt), 1050);

    // Silence unused import lint
    assert.ok(now());
  } finally {
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
