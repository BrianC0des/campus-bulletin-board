export function canPollPairingStatus({ initializing = false, enrolling = false } = {}) {
  return !initializing && !enrolling;
}

export async function issuePairingCode(request, {
  credential,
  credentialHash,
  previousCode = null,
  authenticated = false,
}) {
  const body = { credentialHash };
  if (previousCode) body.previousCode = previousCode;
  return request('/pairing/code', {
    credential: authenticated || previousCode ? credential : undefined,
    method: 'POST',
    body,
  });
}

export async function pollPairingStatus(request, credential) {
  if (!credential) return null;
  return request('/pairing/status', { credential });
}

// Re-enrollment consumes a one-time manager code and activates the supplied credential
// atomically. A lost POST response is confirmed by authenticating with that same credential.
export async function reEnrollWithRecovery(request, { code, credentialHash, credential }) {
  try {
    return await request('/pairing/re-enroll', {
      method: 'POST',
      body: { code, credentialHash },
    });
  } catch (requestError) {
    try {
      const status = await pollPairingStatus(request, credential);
      if (status?.isPaired) {
        return { success: true, displayId: status.displayId, recovered: true };
      }
      // A negative status response is not proof that this candidate credential is invalid.
      // Preserve the original POST failure and retain the credential for a later retry.
      try {
        Object.defineProperty(requestError, 'recoveryStatus', {
          configurable: true,
          value: status,
        });
      } catch {
        // Keep the original failure even if a non-extensible error cannot carry metadata.
      }
    } catch (statusError) {
      // The status check is secondary diagnostic information; it must never replace the
      // original operation failure or trigger credential deletion.
      try {
        Object.defineProperty(requestError, 'recoveryError', {
          configurable: true,
          value: statusError,
        });
      } catch {
        // Keep the original failure even if a non-extensible error cannot carry metadata.
      }
    }
    throw requestError;
  }
}
