const DB_NAME = 'paskil-display-auth';
const DB_VERSION = 1;
const STORE_NAME = 'device_state';
const CREDENTIAL_KEY = 'credential';
const PAIRING_CODE_KEY = 'pairing_code';
const RE_ENROLLMENT_PENDING_KEY = 're_enrollment_pending';

function openDatabase() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('Secure display storage is unavailable in this browser.'));
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open display storage.'));
    request.onblocked = () => reject(new Error('Display storage is blocked by another browser tab.'));
  });
}

function withStore(mode, operation) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    let result;
    try {
      result = operation(store);
    } catch (error) {
      db.close();
      reject(error);
      return;
    }
    transaction.oncomplete = () => { db.close(); resolve(result?.result); };
    transaction.onerror = () => { const error = transaction.error || new Error('Display storage transaction failed.'); db.close(); reject(error); };
    transaction.onabort = () => { const error = transaction.error || new Error('Display storage transaction was aborted.'); db.close(); reject(error); };
  }));
}

function readValue(key, message) {
  return openDatabase().then((db) => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => resolve(request.result?.value ?? null);
    request.onerror = () => reject(request.error || new Error(message));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => { db.close(); reject(transaction.error || new Error(message)); };
  }));
}

export async function getDisplayCredential() {
  return readValue(CREDENTIAL_KEY, 'Could not read display credential.');
}

export async function saveDisplayCredential(credential) {
  if (!isValidDisplayCredential(credential)) throw new Error('Invalid display credential format.');
  await withStore('readwrite', (store) => store.put({ key: CREDENTIAL_KEY, value: credential }));
}

export function matchesStoredDisplayCredential(storedCredential, expectedCredential) {
  return isValidDisplayCredential(expectedCredential) && storedCredential === expectedCredential;
}

// Delete only the credential observed by the request that received the auth failure.
export async function clearDisplayCredential(expectedCredential) {
  if (!isValidDisplayCredential(expectedCredential)) return false;
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(CREDENTIAL_KEY);
      let removed = false;
      request.onsuccess = () => {
        if (matchesStoredDisplayCredential(request.result?.value, expectedCredential)) {
          removed = true;
          store.delete(CREDENTIAL_KEY);
        }
      };
      request.onerror = () => reject(request.error || new Error('Could not verify stored display credential.'));
      transaction.oncomplete = () => resolve(removed);
      transaction.onerror = () => reject(transaction.error || new Error('Could not clear display credential.'));
      transaction.onabort = () => reject(transaction.error || new Error('Display credential clear was aborted.'));
    });
  } finally {
    db.close();
  }
}

export async function getDisplayPairingCode() {
  return readValue(PAIRING_CODE_KEY, 'Could not read display pairing metadata.');
}

export async function saveDisplayPairingCode(code) {
  const value = typeof code === 'string' && /^[A-Z0-9-]{1,10}$/.test(code) ? code : null;
  if (!value) throw new Error('Invalid display pairing code.');
  await withStore('readwrite', (store) => store.put({ key: PAIRING_CODE_KEY, value }));
}

export async function clearDisplayPairingCode() {

  await withStore('readwrite', (store) => store.delete(PAIRING_CODE_KEY));
}

export async function getDisplayReEnrollmentPending() {
  return Boolean(await readValue(RE_ENROLLMENT_PENDING_KEY, 'Could not read re-enrollment state.'));
}

export async function setDisplayReEnrollmentPending(pending) {
  await withStore('readwrite', (store) => (pending
    ? store.put({ key: RE_ENROLLMENT_PENDING_KEY, value: true })
    : store.delete(RE_ENROLLMENT_PENDING_KEY)));
}

export function isValidDisplayCredential(credential) {
  return typeof credential === 'string' && /^[A-Za-z0-9_-]{43}$/.test(credential);
}

export function generateDisplayCredential() {
  if (!globalThis.crypto?.getRandomValues) throw new Error('Secure random generation is unavailable in this browser.');
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
}

export async function hashDisplayCredential(credential) {
  if (!isValidDisplayCredential(credential)) throw new Error('Cannot hash an invalid display credential.');
  if (!globalThis.crypto?.subtle) throw new Error('Secure credential hashing is unavailable in this browser.');
  const bytes = new TextEncoder().encode(credential);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
