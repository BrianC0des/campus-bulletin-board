import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPollPairingStatus,
  issuePairingCode,
  pollPairingStatus,
  reEnrollWithRecovery,
} from './displayPairing.js';

const credential = 'A'.repeat(43);
const credentialHash = 'b'.repeat(64);

test('initial enrollment sends only the credential hash without display authorization', async () => {
  let captured;
  const response = await issuePairingCode(async (path, options) => {
    captured = { path, ...options };
    return { pairingCode: 'ABCD-EFGH', expiresInSeconds: 180, recovered: false };
  }, { credential, credentialHash });

  assert.deepEqual(response, { pairingCode: 'ABCD-EFGH', expiresInSeconds: 180, recovered: false });
  assert.equal(captured.path, '/pairing/code');
  assert.deepEqual(captured.body, { credentialHash });
  assert.equal(captured.credential, undefined);
});

test('lost initial response recovery retries with the same credential and hash', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push({ path, ...options });
    return { pairingCode: 'ABCD-EFGH', expiresInSeconds: 92, recovered: true };
  };

  await issuePairingCode(request, { credential, credentialHash });
  await issuePairingCode(request, { credential, credentialHash, authenticated: true });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].credential, undefined);
  assert.equal(calls[1].credential, credential);
  assert.deepEqual(calls[1].body, { credentialHash });
});

test('authenticated rotation sends the prior code and never sends a display id', async () => {
  let captured;
  await issuePairingCode(async (path, options) => {
    captured = { path, ...options };
    return { pairingCode: 'JKLM-NPQR', expiresInSeconds: 180, recovered: false };
  }, { credential, credentialHash, previousCode: 'ABCD-EFGH' });

  assert.equal(captured.credential, credential);
  assert.deepEqual(captured.body, { credentialHash, previousCode: 'ABCD-EFGH' });
  assert.equal('displayId' in captured.body, false);
});

test('status polling uses the display credential and preserves pending state', async () => {
  let captured;
  const pending = await pollPairingStatus(async (path, options) => {
    captured = { path, ...options };
    return { found: true, isPaired: false };
  }, credential);

  assert.deepEqual(pending, { found: true, isPaired: false });
  assert.equal(captured.path, '/pairing/status');
  assert.equal(captured.credential, credential);
  assert.equal(await pollPairingStatus(async () => { throw new Error('must not run'); }, null), null);
});

test('pairing status polling is suppressed during initialization and enrollment', () => {
  assert.equal(canPollPairingStatus({ initializing: true, enrolling: false }), false);
  assert.equal(canPollPairingStatus({ initializing: false, enrolling: true }), false);
  assert.equal(canPollPairingStatus({ initializing: false, enrolling: false }), true);
});

test('lost re-enrollment response is recovered by status using the same new credential', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push({ path, ...options });
    if (path === '/pairing/re-enroll') throw new TypeError('connection lost after server commit');
    return { found: true, isPaired: true, displayId: 'display-1' };
  };

  const result = await reEnrollWithRecovery(request, { code: 'ABCD-EFGH-IJKL', credentialHash, credential });

  assert.equal(result.success, true);
  assert.equal(result.recovered, true);
  assert.equal(calls[0].path, '/pairing/re-enroll');
  assert.deepEqual(calls[0].body, { code: 'ABCD-EFGH-IJKL', credentialHash });
  assert.equal(calls[1].path, '/pairing/status');
  assert.equal(calls[1].credential, credential);
});

test('failed re-enrollment confirmation preserves the original POST error', async () => {
  const postError = new TypeError('connection lost');
  const request = async (path) => {
    if (path === '/pairing/re-enroll') throw postError;
    return { found: true, isPaired: false };
  };

  await assert.rejects(
    reEnrollWithRecovery(request, { code: 'ABCD-EFGH-IJKL', credentialHash, credential }),
    (error) => error === postError && error.recoveryStatus?.isPaired === false,
  );
});
test('status-check failure preserves the original re-enrollment POST error and records the secondary error', async () => {
  const postError = new TypeError('re-enrollment POST connection lost');
  const statusError = new TypeError('status endpoint unavailable');
  const request = async (path) => {
    if (path === '/pairing/re-enroll') throw postError;
    throw statusError;
  };

  await assert.rejects(
    reEnrollWithRecovery(request, { code: 'ABCD-EFGH-IJKL', credentialHash, credential }),
    (error) => error === postError && error.recoveryError === statusError,
  );
});
test('lost rotation response recovers current server code without replaying the old code', async () => {
  const calls = [];
  const request = async (path, options) => {
    calls.push({ path, ...options });
    if (calls.length === 1) throw new TypeError('rotation response lost');
    return { pairingCode: 'JKLM-NPQR', expiresInSeconds: 173, recovered: true };
  };

  await assert.rejects(
    issuePairingCode(request, { credential, credentialHash, previousCode: 'ABCD-EFGH' }),
    /rotation response lost/,
  );
  const recovered = await issuePairingCode(request, { credential, credentialHash, authenticated: true });

  assert.equal(recovered.pairingCode, 'JKLM-NPQR');
  assert.deepEqual(calls[0].body, { credentialHash, previousCode: 'ABCD-EFGH' });
  assert.equal(calls[0].credential, credential);
  assert.deepEqual(calls[1].body, { credentialHash });
  assert.equal(calls[1].credential, credential);
});
