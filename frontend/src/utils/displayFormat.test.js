import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeLastSeen,
  formatRelative,
  getConnection,
  parseTimestamp,
  shortDeviceId,
} from './displayFormat.js';

const NOW = Date.parse('2026-12-10T04:00:00.000Z');

test('shortDeviceId shortens a UUID and never invents an identity', () => {
  assert.equal(shortDeviceId('3f2c9a10-1b2c-4d5e-8f90-aabbccddeeff'), '3F2C9A10');
  assert.equal(shortDeviceId(null), '—');
  assert.equal(shortDeviceId(undefined), '—');
  assert.equal(shortDeviceId('   '), '—');
});

test('parseTimestamp rejects missing and malformed values', () => {
  assert.equal(parseTimestamp(null), null);
  assert.equal(parseTimestamp(''), null);
  assert.equal(parseTimestamp('not-a-date'), null);
  assert.ok(parseTimestamp('2026-12-10T03:59:30.000Z') instanceof Date);
});

test('formatRelative buckets seconds, minutes, hours and days', () => {
  const at = (msAgo) => new Date(NOW - msAgo);
  assert.equal(formatRelative(at(5_000), NOW), 'Just now');
  assert.equal(formatRelative(at(59_000), NOW), 'Just now');
  assert.equal(formatRelative(at(60_000), NOW), '1 min ago');
  assert.equal(formatRelative(at(59 * 60_000), NOW), '59 min ago');
  assert.equal(formatRelative(at(3 * 3_600_000), NOW), '3 hr ago');
  assert.equal(formatRelative(at(24 * 3_600_000), NOW), '1 day ago');
  assert.equal(formatRelative(at(5 * 24 * 3_600_000), NOW), '5 days ago');
});

test('formatRelative treats a future timestamp (clock skew) as just now', () => {
  assert.equal(formatRelative(new Date(NOW + 120_000), NOW), 'Just now');
});

test('describeLastSeen returns null when the backend has no last-seen value', () => {
  assert.equal(describeLastSeen(null, NOW), null);
  assert.equal(describeLastSeen('garbage', NOW), null);
  const seen = describeLastSeen('2026-12-10T03:58:00.000Z', NOW);
  assert.equal(seen.relative, '2 min ago');
  assert.equal(seen.iso, '2026-12-10T03:58:00.000Z');
  assert.equal(typeof seen.absolute, 'string');
});

test('getConnection trusts the server-computed is_online flag and is never colour-only', () => {
  assert.equal(getConnection({ is_paired: false, is_online: true }).key, 'pending');
  assert.equal(getConnection({ is_paired: true, is_online: true }).key, 'online');
  assert.equal(getConnection({ is_paired: true, is_online: false }).key, 'offline');
  assert.equal(getConnection(undefined).key, 'pending');
  for (const display of [{ is_paired: true, is_online: true }, { is_paired: true, is_online: false }, {}]) {
    const connection = getConnection(display);
    assert.ok(connection.label && connection.glyph, 'every state carries a text label and a glyph');
  }
});
