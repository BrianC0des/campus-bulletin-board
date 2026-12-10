import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  createAuthSession,
  isAuthSessionActive,
  revokeAuthSession,
  revokeOtherAuthSessions,
} from '../src/services/authSessions.js';
import { signAuthToken, verifyAuthToken } from '../src/middleware/auth.js';

const userId = randomUUID();
const sessions = new Map();

async function fakeQuery(sql, params) {
  if (sql.startsWith('INSERT INTO auth_sessions')) {
    const [jti, ownerId, expiresAt] = params;
    assert.equal(sessions.has(jti), false, 'Token IDs must be unique');
    sessions.set(jti, { userId: ownerId, expiresAt, revokedAt: null });
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes('SELECT 1 FROM auth_sessions')) {
    const [jti, ownerId] = params;
    const row = sessions.get(jti);
    return {
      rows: row && row.userId === ownerId && !row.revokedAt && row.expiresAt > new Date()
        ? [{ '?column?': 1 }]
        : [],
    };
  }
  if (sql.includes('UPDATE auth_sessions') && sql.includes('jti <>')) {
    const [ownerId, currentJti] = params;
    for (const [jti, row] of sessions) {
      if (row.userId === ownerId && !row.revokedAt && (!currentJti || jti !== currentJti)) {
        row.revokedAt = new Date();
      }
    }
    return { rows: [], rowCount: 1 };
  }
  if (sql.includes('UPDATE auth_sessions') && sql.includes('WHERE jti =')) {
    const [jti, ownerId] = params;
    const row = sessions.get(jti);
    if (row && row.userId === ownerId && !row.revokedAt) row.revokedAt = new Date();
    return { rows: [], rowCount: 1 };
  }
  throw new Error('Unexpected auth-session query in test double.');
}

const firstToken = signAuthToken(userId);
const secondToken = signAuthToken(userId);
const firstPayload = verifyAuthToken(firstToken);
const secondPayload = verifyAuthToken(secondToken);
assert.ok(firstPayload?.jti, 'JWT must carry a unique server-side session identifier');
assert.notEqual(firstPayload.jti, secondPayload.jti, 'Each login token must receive a distinct session identifier');

await createAuthSession(userId, firstPayload.jti, new Date(firstPayload.exp * 1000), fakeQuery);
await createAuthSession(userId, secondPayload.jti, new Date(secondPayload.exp * 1000), fakeQuery);
assert.equal(await isAuthSessionActive(userId, firstPayload.jti, fakeQuery), true);
assert.equal(await isAuthSessionActive(userId, secondPayload.jti, fakeQuery), true);

// Password changes revoke every other session but preserve the current browser session.
await revokeOtherAuthSessions(userId, firstPayload.jti, fakeQuery);
assert.equal(await isAuthSessionActive(userId, firstPayload.jti, fakeQuery), true);
assert.equal(await isAuthSessionActive(userId, secondPayload.jti, fakeQuery), false);

// Logout revokes the current session; revoked tokens remain invalid.
await revokeAuthSession(userId, firstPayload.jti, fakeQuery);
assert.equal(await isAuthSessionActive(userId, firstPayload.jti, fakeQuery), false);
assert.equal(await isAuthSessionActive(userId, secondPayload.jti, fakeQuery), false);

console.log('✓ Auth sessions: unique JWT IDs, password-change invalidation of other sessions, and logout revocation.');
