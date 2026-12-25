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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'framora-art-int-'));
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
  process.env.VISTOON_COOKIE_SECRET || 'art-int-cookie-secret-32chars!!!';

const { app } = await import('../server/index.ts');
const { db, closeDatabase, uid } = await import('../server/db.ts');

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

test('Phase 2 Artifact Framework Integration: migration 031, policy gate downgrade & audit, selection persistence, forged/cross-tenant/stale rejection, and collapse-on-send', async () => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));

  try {
    // 1. Verify migration 031 tables exist
    const tables = db
      .prepare(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = 'public' AND table_name IN ('conversation_selections', 'artifact_policy_gate_decisions')`,
      )
      .all() as Array<{ table_name: string }>;
    assert.deepEqual(
      tables.map((t) => t.table_name).sort(),
      ['artifact_policy_gate_decisions', 'conversation_selections'],
    );

    const stamp = Date.now();
    const userA = await signupVerifiedUser(baseUrl, `arta-${stamp}@framora.test`, 'ArtCore!2026', 'Art User A');
    const userB = await signupVerifiedUser(baseUrl, `artb-${stamp}@framora.test`, 'ArtCore!2026', 'Art User B');

    const projRes = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({ title: 'Phase 2 Policy Test', aspectRatio: '9:16' }),
    });
    const projBody = (await projRes.json()) as any;
    const projectId = projBody.project.id as string;
    const convId = projBody.project.defaultConversationId as string;

    // 2. Plain greeting returns zero artifacts (both legacy & generative downgraded/empty)
    const greetRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({ content: 'hello', stream: false }),
    });
    assert.equal(greetRes.status, 201);
    const greetBody = (await greetRes.json()) as any;
    const sp = greetBody.assistantMessage.structured_parts || {};
    assert.equal(Array.isArray(sp.generativeArtifacts) ? sp.generativeArtifacts.length : 0, 0);
    assert.equal(Array.isArray(sp.artifacts) ? sp.artifacts.length : 0, 0);

    // 3. Seed an option_picker artifact (5 options, rev 1)
    const artMsgId = uid('msg');
    const optionPicker = {
      schemaVersion: 1,
      id: 'opt_ideas_1',
      type: 'option_picker',
      revision: 1,
      status: 'ready',
      title: 'Five launch concepts',
      payload: {
        itemType: 'idea',
        multiSelect: true,
        options: [
          { id: 'idea_1', label: 'Idea 1 — Kinetic Hook' },
          { id: 'idea_2', label: 'Idea 2 — Founder Story' },
          { id: 'idea_3', label: 'Idea 3 — Product Split' },
          { id: 'idea_4', label: 'Idea 4 — Metric Reveal' },
          { id: 'idea_5', label: 'Idea 5 — Customer Quote' },
        ],
      },
    };
    const ts = new Date().toISOString();
    db.prepare(
      `INSERT INTO conversation_messages (id, conversation_id, user_id, role, content, metadata, structured_parts, parts, created_at, status, finalized_at)
       VALUES (?, ?, ?, 'assistant', 'Pick up to 2 concepts:', '{}'::jsonb, ?, '[]'::jsonb, ?, 'sent', ?)`,
    ).run(artMsgId, convId, userA.userId, JSON.stringify({ generativeArtifacts: [optionPicker] }), ts, ts);

    // 4. Persist selection of 2 options
    const saveSelRes = await fetch(`${baseUrl}/api/conversations/${convId}/selections`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie },
      body: JSON.stringify({
        sourceArtifactId: 'opt_ideas_1',
        sourceArtifactRevision: 1,
        itemType: 'idea',
        itemIds: ['idea_2', 'idea_4'],
        ranges: [],
        projectId,
        label: '2 ideas',
      }),
    });
    assert.equal(saveSelRes.status, 200);
    const savedSel = ((await saveSelRes.json()) as any).selection;
    assert.equal(savedSel.stale, false);
    assert.deepEqual(savedSel.itemIds, ['idea_2', 'idea_4']);

    // 5. Forged item ID rejected with 400
    const forgedItemRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie, 'x-assistant-responder': 'stub' },
      body: JSON.stringify({
        content: 'combine these',
        selections: [
          {
            sourceArtifactId: 'opt_ideas_1',
            sourceArtifactRevision: 1,
            itemType: 'idea',
            itemIds: ['forged_999'],
            ranges: [],
            label: 'Forged',
          },
        ],
      }),
    });
    assert.equal(forgedItemRes.status, 400);
    assert.equal(((await forgedItemRes.json()) as any).code, 'INVALID_SELECTION_ITEM_ID');

    // 6. Forged / cross-conversation artifact ID rejected with 403
    const forgedArtRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie, 'x-assistant-responder': 'stub' },
      body: JSON.stringify({
        content: 'combine these',
        selections: [
          {
            sourceArtifactId: 'nonexistent_art_xyz',
            sourceArtifactRevision: 1,
            itemType: 'idea',
            itemIds: ['idea_1'],
            ranges: [],
            label: 'Forged artifact',
          },
        ],
      }),
    });
    assert.equal(forgedArtRes.status, 403);
    assert.equal(((await forgedArtRes.json()) as any).code, 'FORBIDDEN_SELECTION_ID');

    // 7. Tenant isolation: User B gets 404 on User A's selections & policy-gate-decisions
    for (const [label, url, init] of [
      ['get selections', `${baseUrl}/api/conversations/${convId}/selections`, { method: 'GET', headers: { Cookie: userB.cookie } }],
      [
        'post selection',
        `${baseUrl}/api/conversations/${convId}/selections`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', Cookie: userB.cookie },
          body: JSON.stringify({ sourceArtifactId: 'opt_ideas_1', sourceArtifactRevision: 1, itemType: 'idea', itemIds: ['idea_1'], label: 'x' }),
        },
      ],
      ['delete selection', `${baseUrl}/api/conversations/${convId}/selections/${savedSel.id}`, { method: 'DELETE', headers: { Cookie: userB.cookie } }],
      ['audit decisions', `${baseUrl}/api/conversations/${convId}/policy-gate-decisions`, { method: 'GET', headers: { Cookie: userB.cookie } }],
    ] as const) {
      const r = await fetch(url, init);
      assert.equal(r.status, 404, `Tenant isolation failed on ${label}: got ${r.status}`);
    }

    // 8. Stale revision blocks send with 409 STALE_SELECTION
    const bumpedArt = { ...optionPicker, revision: 2 };
    db.prepare(`UPDATE conversation_messages SET structured_parts = ? WHERE id = ?`).run(
      JSON.stringify({ generativeArtifacts: [bumpedArt] }),
      artMsgId,
    );
    const staleSendRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie, 'x-assistant-responder': 'stub' },
      body: JSON.stringify({
        content: 'combine these',
        selections: [
          {
            id: savedSel.id,
            sourceArtifactId: 'opt_ideas_1',
            sourceArtifactRevision: 1,
            itemType: 'idea',
            itemIds: ['idea_2', 'idea_4'],
            ranges: [],
            projectId,
            label: '2 ideas',
          },
        ],
      }),
    });
    assert.equal(staleSendRes.status, 409);
    const staleBody = (await staleSendRes.json()) as any;
    assert.equal(staleBody.code, 'STALE_SELECTION');
    assert.ok(staleBody.staleSelectionIds.includes(savedSel.id));

    // Confirm GET /selections now surfaces stale: true
    const listAfterStale = ((await (await fetch(`${baseUrl}/api/conversations/${convId}/selections`, { headers: { Cookie: userA.cookie } })).json()) as any).selections;
    assert.equal(listAfterStale[0].stale, true);

    // 9. Fresh rev-2 send validates, attaches read-only selection_ref part, collapses artifact & logs collapse_resolved
    const freshSendRes = await fetch(`${baseUrl}/api/conversations/${convId}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', Cookie: userA.cookie, 'x-assistant-responder': 'stub' },
      body: JSON.stringify({
        content: 'combine these',
        selections: [
          {
            id: savedSel.id,
            sourceArtifactId: 'opt_ideas_1',
            sourceArtifactRevision: 2,
            itemType: 'idea',
            itemIds: ['idea_2', 'idea_4'],
            ranges: [],
            projectId,
            label: '2 ideas',
          },
        ],
      }),
    });
    assert.equal(freshSendRes.status, 201);
    const freshBody = (await freshSendRes.json()) as any;
    const selRefPart = (freshBody.userMessage.parts || []).find((p: any) => p.type === 'selection_ref');
    assert.ok(selRefPart);
    assert.deepEqual(selRefPart.data.itemIds, ['idea_2', 'idea_4']);

    // Source artifact collapsed in place
    const updatedArtMsg = db.prepare(`SELECT structured_parts FROM conversation_messages WHERE id = ?`).get(artMsgId) as any;
    const parsedSp = typeof updatedArtMsg.structured_parts === 'string' ? JSON.parse(updatedArtMsg.structured_parts) : updatedArtMsg.structured_parts;
    assert.equal(parsedSp.generativeArtifacts[0].status, 'collapsed');
    assert.equal(parsedSp.generativeArtifacts[0].summaryLabel, 'Selected: 2 ideas');

    // Audit log captured collapse_resolved
    const auditRes = await fetch(`${baseUrl}/api/conversations/${convId}/policy-gate-decisions`, {
      headers: { Cookie: userA.cookie },
    });
    assert.equal(auditRes.status, 200);
    const decisions = ((await auditRes.json()) as any).decisions;
    assert.ok(decisions.some((d: any) => d.decision === 'collapse_resolved' && d.artifactId === 'opt_ideas_1'));
  } finally {
    server.close();
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
