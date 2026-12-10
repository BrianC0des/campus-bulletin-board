import test from 'node:test';
import assert from 'node:assert/strict';
import { clearDisplayCredential, isValidDisplayCredential, matchesStoredDisplayCredential } from './displayCredential.js';
import { reEnrollWithRecovery } from './displayPairing.js';

test('display credentials must be 32-byte base64url values', () => {
  assert.equal(isValidDisplayCredential('A'.repeat(43)), true);
  assert.equal(isValidDisplayCredential('A'.repeat(42)), false);
  assert.equal(isValidDisplayCredential('A'.repeat(42) + '='), false);
  assert.equal(isValidDisplayCredential(null), false);
});

test('compare-and-clear only matches the credential observed by the failing request', () => {
  const staleCredential = 'A'.repeat(43);
  const replacementCredential = 'B'.repeat(43);

  assert.equal(matchesStoredDisplayCredential(staleCredential, staleCredential), true);
  assert.equal(matchesStoredDisplayCredential(replacementCredential, staleCredential), false);
  assert.equal(matchesStoredDisplayCredential(null, staleCredential), false);
});

test('a stale credential cannot clear a newer credential saved during recovery', async () => {
  const staleCredential = 'A'.repeat(43);
  const replacementCredential = 'B'.repeat(43);
  const originalIndexedDB = globalThis.indexedDB;
  let storedCredential = staleCredential;

  const store = {
    get() {
      const request = {};
      queueMicrotask(() => {
        request.result = storedCredential === null ? undefined : { value: storedCredential };
        request.onsuccess?.();
        queueMicrotask(() => transaction.oncomplete?.());
      });
      return request;
    },
    delete() {
      storedCredential = null;
    },
  };
  const transaction = { objectStore: () => store };
  const database = {
    objectStoreNames: { contains: () => true },
    transaction: () => transaction,
    close() {},
  };
  globalThis.indexedDB = {
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = database;
        request.onsuccess?.();
      });
      return request;
    },
  };

  try {
    const postError = new TypeError('re-enrollment response lost');
    await assert.rejects(
      reEnrollWithRecovery(async (path) => {
        if (path === '/pairing/re-enroll') throw postError;
        // A newer enrollment writes its credential while the stale attempt checks status.
        storedCredential = replacementCredential;
        return { found: true, isPaired: false };
      }, { code: 'ABCD-EFGH-IJKL', credentialHash: 'b'.repeat(64), credential: staleCredential }),
      (error) => error === postError,
    );

    assert.equal(await clearDisplayCredential(staleCredential), false);
    assert.equal(storedCredential, replacementCredential);
  } finally {
    if (originalIndexedDB === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = originalIndexedDB;
  }
});
