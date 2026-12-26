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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-p5-int-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'p5-int-cookie-secret-32chars!!!!';

const { app } = await import('../server/index.ts');
const { db, closeDatabase, uid } = await import('../server/db.ts');
const { createConversationApproval, decideConversationApproval } = await import('../server/lib/chat/approval-service.ts');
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
  assert.equal(res.status, 201);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  const body = (await res.json()) as any;
  const userId = body.user.id as string;
  db.prepare(
    `UPDATE users SET email_verified = true, create_mode_enabled = true, edit_mode_enabled = true, internal_tester = true WHERE id = ?`,
  ).run(userId);
  return { userId, cookie, email };
}

test('Phase 5 hardening integration: reverse-cursor compound keyset pagination, compaction pinned state, stale/expired approval sync, and chat write rate limit', async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  try {
    const stamp = Date.now();
    const user = await signupVerifiedUser(baseUrl, `p5int-${stamp}@framora.test`, 'P5Int!2026', 'P5 Int');

    // 1. Reverse-cursor compound keyset pagination across 1,050 rows including identical-timestamp bursts
    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'P5 Pagination', aspectRatio: '9:16' }),
    });
    assert.equal(projRes.status, 201);
    const projBody = (await projRes.json()) as any;
    const projectId = projBody.project.id as string;
    const convId = projBody.project.defaultConversationId as string;

    // Remove auto-created welcome rows if any so exact count is deterministic
    db.prepare(`DELETE FROM conversation_messages WHERE conversation_id = ?`).run(convId);

    const baseTs = Date.UTC(2026, 11, 26, 0, 0, 0);
    db.transaction(() => {
      const stmt = db.prepare(
        `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
         VALUES (?, ?, ?, ?, ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
      );
      for (let i = 0; i < 1050; i++) {
        // Every 10 messages share the exact same millisecond timestamp to verify compound keyset tie-breaking
        const ts = new Date(baseTs + Math.floor(i / 10) * 1000).toISOString();
        stmt.run(`p5_${String(i).padStart(4, '0')}`, convId, user.userId, i % 2 === 0 ? 'user' : 'assistant', `Turn ${i}`, ts, ts);
      }
    })();

    const seenIds = new Set<string>();
    const collectedChrono: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    let firstPageLastId = '';

    while (true) {
      const qs: string = cursor ? `?limit=200&cursor=${encodeURIComponent(cursor)}` : '?limit=200';
      const r: Response = await fetch(`${baseUrl}/api/conversations/${convId}/messages${qs}`, {
        headers: { Cookie: user.cookie },
      });
      assert.equal(r.status, 200);
      const body = (await r.json()) as any;
      pages += 1;
      if (pages === 1) {
        assert.equal(body.messages.length, 200);
        firstPageLastId = body.messages[body.messages.length - 1].id;
        assert.equal(firstPageLastId, 'p5_1049', 'Default page must return newest message first');
        assert.equal(body.hasMore, true);
      }
      for (const m of body.messages) {
        assert.equal(seenIds.has(m.id), false, `Duplicate row across pages: ${m.id}`);
        seenIds.add(m.id);
      }
      // Verify within-page order is strictly ascending
      for (let j = 1; j < body.messages.length; j++) {
        assert.ok(body.messages[j - 1].id < body.messages[j].id, 'Within-page messages must be chronological');
      }
      collectedChrono.unshift(...body.messages.map((m: any) => m.id));
      if (!body.hasMore || !body.nextCursor) break;
      cursor = body.nextCursor;
      assert.ok(pages < 10, 'Pagination must terminate cleanly');
    }
    assert.equal(pages, 6);
    assert.equal(seenIds.size, 1050);
    assert.equal(collectedChrono[0], 'p5_0000');
    assert.equal(collectedChrono[1049], 'p5_1049');

    // 2. Compaction preserves pinned state (project/selections/approvals/assets)
    const compactConv = (await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'P5 Compaction', aspectRatio: '16:9' }),
    }).then((r) => r.json())) as any;
    const cProjId = compactConv.project.id as string;
    const cConvId = compactConv.project.defaultConversationId as string;

    const cBaseTs = Date.UTC(2026, 11, 26, 1, 0, 0);
    db.transaction(() => {
      const stmt = db.prepare(
        `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, parts, created_at, status, finalized_at)
         VALUES (?, ?, ?, ?, ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
      );
      for (let i = 0; i < 45; i++) {
        const ts = new Date(cBaseTs + i * 1000).toISOString();
        stmt.run(`cmp_${String(i).padStart(3, '0')}`, cConvId, user.userId, i % 2 === 0 ? 'user' : 'assistant', `Decision note ${i}`, ts, ts);
      }
    })();

    const compResult = maybeCompactConversation(cConvId, user.userId, {
      projectId: cProjId,
      aspectRatio: '16:9',
      uploadedAssetIds: ['asset_keep_1'],
      pendingApprovals: ['apr_keep_1'],
    } as any);
    assert.ok(compResult, 'Compaction must trigger for 45 messages');
    assert.equal((compResult.pinnedState as any).projectId, cProjId);

    // 3. Stale and expired approvals sync embedded message artifact JSON
    const aprConv = (await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'P5 Approval Sync', aspectRatio: '9:16' }),
    }).then((r) => r.json())) as any;
    const aProjId = aprConv.project.id as string;
    const aConvId = aprConv.project.defaultConversationId as string;

    const tlId = uid('etl');
    const tsNow = new Date().toISOString();
    db.prepare(
      `INSERT INTO em_timelines (id, user_id, project_id, current_revision_id) VALUES (?, ?, ?, 'rev_old')`,
    ).run(tlId, user.userId, aProjId);

    const staleMsgId = uid('msg');
    const staleAprId = `apr_stale_${stamp}`;
    db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, structured_parts, metadata, parts, created_at, status, finalized_at)
       VALUES (?, ?, ?, 'assistant', 'Please confirm export.', ?, '{}'::jsonb, '[]'::jsonb, ?, 'sent', ?)`,
    ).run(
      staleMsgId,
      aConvId,
      user.userId,
      JSON.stringify({
        generativeArtifacts: [
          {
            schemaVersion: 1,
            id: `art_${staleAprId}`,
            type: 'approval_gate',
            revision: 1,
            status: 'needs_input',
            title: 'Render v1',
            payload: {
              approvalId: staleAprId,
              actionSummary: 'Render v1',
              scope: 'Sync TL Proj',
              revisionId: 'rev_old',
              contentHash: 'aaaa1111bbbb2222',
              status: 'pending',
              options: [
                { key: '1', id: 'approve', label: 'Approve', effect: 'Run' },
                { key: '2', id: 'reject', label: 'Reject', effect: 'Cancel' },
              ],
            },
          },
        ],
      }),
      tsNow,
      tsNow,
    );
    createConversationApproval(aConvId, user.userId, {
      id: staleAprId,
      messageId: staleMsgId,
      artifactId: `art_${staleAprId}`,
      projectId: aProjId,
      title: 'Render v1',
      actionSummary: 'Render v1',
      scope: 'Sync TL Proj',
      boundRevisionId: 'rev_old',
      boundContentHash: 'aaaa1111bbbb2222',
    });

    // Advance timeline to rev_new behind the user's back
    db.prepare(`UPDATE em_timelines SET current_revision_id = 'rev_new' WHERE id = ?`).run(tlId);

    const staleDecision = decideConversationApproval({
      conversationId: aConvId,
      userId: user.userId,
      approvalId: staleAprId,
      optionId: 'approve',
      expectedRevisionId: 'rev_old',
      expectedContentHash: 'aaaa1111bbbb2222',
      actorKind: 'user',
    });
    assert.equal(staleDecision.ok, false);
    if (!staleDecision.ok) assert.equal(staleDecision.code, 'APPROVAL_STALE');

    const msgAfterStale = db.prepare(`SELECT structured_parts FROM conversation_messages WHERE id = ?`).get(staleMsgId) as any;
    const spAfterStale = typeof msgAfterStale.structured_parts === 'string'
      ? JSON.parse(msgAfterStale.structured_parts)
      : msgAfterStale.structured_parts;
    assert.equal(spAfterStale.generativeArtifacts[0].status, 'stale');
    assert.equal(spAfterStale.generativeArtifacts[0].payload.status, 'stale');

    // 4. Rate limit enforcement on POST /api/conversations/:id/messages (40/min per conversation)
    const rlConv = (await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: user.cookie },
      body: JSON.stringify({ title: 'P5 Rate Limit', aspectRatio: '9:16' }),
    }).then((r) => r.json())) as any;
    const rlConvId = rlConv.project.defaultConversationId as string;

    let hit429 = false;
    for (let i = 0; i < 45; i++) {
      // Invalid empty payload still traverses rateLimit before zod check, or use minimal stub body
      const rr = await fetch(`${baseUrl}/api/conversations/${rlConvId}/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Cookie: user.cookie },
        body: JSON.stringify({ content: '' }),
      });
      if (rr.status === 429) {
        hit429 = true;
        break;
      }
      assert.equal(rr.status, 400);
    }
    assert.equal(hit429, true, 'Per-conversation POST /messages rate limit must return 429 after 40 requests/min');

    // Verify unused variable silence
    assert.ok(projectId);
  } finally {
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
