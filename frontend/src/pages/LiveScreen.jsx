import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import TemplateRenderer, { ScaledStage } from '../components/announcements/templates/TemplateRenderer.jsx';
import { getSlideDwellSeconds } from '../components/announcements/templates/ImageSlideshow.jsx';
import { useSignageSettings } from '../utils/signageSettings.js';
import {
  clearDisplayCredential,
  clearDisplayPairingCode,
  generateDisplayCredential,
  getDisplayCredential,
  getDisplayPairingCode,
  getDisplayReEnrollmentPending,
  hashDisplayCredential,
  saveDisplayCredential,
  saveDisplayPairingCode,
  setDisplayReEnrollmentPending,
} from '../utils/displayCredential.js';
import { canPollPairingStatus, issuePairingCode, pollPairingStatus, reEnrollWithRecovery } from '../utils/displayPairing.js';

const PAIRING_POLL_MS = 5000;
const HEARTBEAT_POLL_MS = 15000;
const MIN_SLIDE_MS = 3000;
const LEGACY_SESSION_KEY = 'paskil_paired_display';
const SLIDES_CACHE_KEY = 'paskil_cached_slides';

class DisplayRequestError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = 'DisplayRequestError';
    this.status = status;
    this.code = code;
  }
}

const displayRequest = async (path, { credential, method = 'GET', body } = {}) => {
  const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
  const headers = {};
  if (credential) headers.Authorization = `Display ${credential}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'omit',
  });
  let data = {};
  try { data = await response.json(); } catch { /* non-JSON error response */ }
  if (!response.ok) {
    throw new DisplayRequestError(data?.error || `Display request failed (${response.status}).`, response.status, data?.code);
  }
  return data;
};

const isConfirmedCredentialFailure = (error) =>
  error instanceof DisplayRequestError &&
  ['DISPLAY_AUTH_REQUIRED', 'DISPLAY_AUTH_INVALID', 'DISPLAY_AUTH_REVOKED', 'DISPLAY_NOT_PAIRED'].includes(error.code);

// Pending credentials remain valid for enrollment/status checks, but cannot fetch
// protected playback or heartbeat data until the backend activates them.
const isPendingCredential = (error) =>
  error instanceof DisplayRequestError && error.code === 'DISPLAY_AUTH_PENDING';

const clearCachedSlides = () => {
  try { localStorage.removeItem(SLIDES_CACHE_KEY); } catch { /* ignore */ }
};

const isRealCode = (code) => Boolean(code) && code !== '--------' && code !== 'OFFLINE';

const manilaTime = () =>
  new Date().toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit', second: '2-digit' });

const idSignature = (list) => list.map((s) => s.id ?? s.title).join('|');

const isSlideInWindow = (slide, nowMs = Date.now()) => {
  if (!slide || slide.status === 'expired') return false;
  if (slide.starts_at) {
    const startMs = new Date(slide.starts_at).getTime();
    if (!Number.isNaN(startMs) && startMs > nowMs) return false;
  }
  if (slide.ends_at) {
    const endMs = new Date(slide.ends_at).getTime();
    if (!Number.isNaN(endMs) && endMs <= nowMs) return false;
  }
  return true;
};

export default function LiveScreen() {
  const { settings: signageSettings } = useSignageSettings();
  const [currentTime, setCurrentTime] = useState(manilaTime());
  const [currentIndex, setCurrentIndex] = useState(0);
  const [pairingCode, setPairingCode] = useState('--------');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(60);
  const [isPaired, setIsPaired] = useState(false);
  const [displayName, setDisplayName] = useState('CAMPUS DISPLAY');
  const [reEnrollmentRequired, setReEnrollmentRequired] = useState(false);
  const [reEnrollmentCode, setReEnrollmentCode] = useState('');
  const [reEnrollmentError, setReEnrollmentError] = useState('');
  const [reEnrollmentSubmitting, setReEnrollmentSubmitting] = useState(false);
  const [layoutMode, setLayoutMode] = useState('carousel');

  const [slides, setSlides] = useState([]);
  const [rotationSeconds, setRotationSeconds] = useState(null);
  const [overrideActive, setOverrideActive] = useState(false);
  const [connectionError, setConnectionError] = useState(false);

  // Refs let interval callbacks read the latest values without re-subscribing.
  const credentialRef = useRef(null);
  const slidesRef = useRef([]);
  const indexRef = useRef(0);
  const pairedRef = useRef(false);
  const pairingCodeRef = useRef(pairingCode);
  const enrollmentInProgressRef = useRef(false);
  const statusPollInProgressRef = useRef(false);
  const initializationInProgressRef = useRef(true);
  const initializationGenerationRef = useRef(0);

  useEffect(() => {
    pairingCodeRef.current = pairingCode;
    if (pairingCode && pairingCode !== '--------' && pairingCode !== 'OFFLINE') {
      const pairUrl = `${window.location.origin}/displays?pair=${encodeURIComponent(pairingCode)}`;
      QRCode.toDataURL(pairUrl, {
        width: 800,
        margin: 2,
        color: {
          dark: '#0f172a',
          light: '#ffffff',
        },
      })
        .then((url) => setQrDataUrl(url))
        .catch(() => {});
    }
  }, [pairingCode]);

  useEffect(() => {
    indexRef.current = currentIndex;
  }, [currentIndex]);

  const applyContent = useCallback((res) => {
    if (!res) return;
    if (Array.isArray(res.announcements)) {
      const next = res.announcements;
      const prev = slidesRef.current;
      if (idSignature(prev) !== idSignature(next)) {
        const currentId = prev[indexRef.current]?.id || prev[indexRef.current]?.announcement_id;
        const keep = currentId !== undefined
          ? next.findIndex((s) => (s.id || s.announcement_id) === currentId)
          : -1;
        setCurrentIndex(keep >= 0 ? keep : 0);
      }
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        slidesRef.current = next;
        setSlides(next);
      }
      try {
        localStorage.setItem(SLIDES_CACHE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
    }
    setRotationSeconds(res.rotationSeconds > 0 ? res.rotationSeconds : null);
    if (res.displayName) setDisplayName(res.displayName);
    if (res.layoutMode) setLayoutMode(res.layoutMode);
    setOverrideActive(Boolean(res.overrideActive));
  }, []);

  const invalidateCredential = useCallback(async (error, preserveReEnrollment = false, expectedCredential = credentialRef.current) => {
    if (!expectedCredential || credentialRef.current !== expectedCredential) return false;
    const wasRevoked = error?.code === 'DISPLAY_AUTH_REVOKED' || preserveReEnrollment || reEnrollmentRequired;
    const removed = await clearDisplayCredential(expectedCredential);
    if (!removed || credentialRef.current !== expectedCredential) return false;
    await Promise.all([
      clearDisplayPairingCode(),
      setDisplayReEnrollmentPending(wasRevoked),
    ]);
    if (credentialRef.current !== expectedCredential) return false;
    credentialRef.current = null;
    pairedRef.current = false;
    slidesRef.current = [];
    setIsPaired(false);
    setSlides([]);
    setOverrideActive(false);
    setDisplayName('CAMPUS DISPLAY');
    setPairingCode('--------');
    setConnectionError(false);
    clearCachedSlides();
    setReEnrollmentRequired(wasRevoked);
    setReEnrollmentCode('');
    setReEnrollmentError('');
    return true;
  }, [reEnrollmentRequired]);

  const fetchActiveContent = useCallback(async () => {
    const credential = credentialRef.current;
    if (!credential || !pairedRef.current || enrollmentInProgressRef.current) return;
    try {
      const data = await displayRequest('/displays/active-content', { credential });
      if (credentialRef.current !== credential) return;
      applyContent(data);
      setConnectionError(false);
    } catch (error) {

      if (credentialRef.current !== credential) return;
      if (isConfirmedCredentialFailure(error)) {
        await invalidateCredential(error, false, credential);
        return;
      }
      if (isPendingCredential(error)) {
        // Do not discard a pending credential, but do stop showing cached content:
        // only an active credential is authorized to receive the live feed.
        slidesRef.current = [];
        setSlides([]);
        setOverrideActive(false);
        clearCachedSlides();
        setConnectionError(false);
        return;
      }
      setConnectionError(true);
      const stillValid = slidesRef.current.filter((slide) => isSlideInWindow(slide));
      if (stillValid.length !== slidesRef.current.length) {
        slidesRef.current = stillValid;
        setSlides(stillValid);
      }
      if (slidesRef.current.length === 0) {
        try {
          const cached = JSON.parse(localStorage.getItem(SLIDES_CACHE_KEY) || '[]');
          const validCached = Array.isArray(cached) ? cached.filter((slide) => isSlideInWindow(slide)) : [];
          if (validCached.length > 0) {
            slidesRef.current = validCached;
            setSlides(validCached);
          }
        } catch {
          // ignore
        }
      }
    }
  }, [applyContent, invalidateCredential]);

  const requestNewPairingCode = useCallback(async (prevCode = null) => {
    if (reEnrollmentRequired || enrollmentInProgressRef.current) return null;
    enrollmentInProgressRef.current = true;
    let credential = null;
    try {
      const existingCredential = await getDisplayCredential();
      const isCredentialRecovery = Boolean(existingCredential);
      credential = existingCredential || generateDisplayCredential();
      await saveDisplayCredential(credential);
      credentialRef.current = credential;

      const codeToSend = prevCode || (isRealCode(pairingCodeRef.current) ? pairingCodeRef.current : null);
      const credentialHash = await hashDisplayCredential(credential);
      const fresh = await issuePairingCode(displayRequest, {
        credential,
        credentialHash,
        previousCode: codeToSend,
        authenticated: isCredentialRecovery,
      });
      if (fresh?.pairingCode && credentialRef.current === credential) {
        await saveDisplayPairingCode(fresh.pairingCode);
        await setDisplayReEnrollmentPending(false);
        setPairingCode(fresh.pairingCode);
        setSecondsLeft(60);
        setConnectionError(false);
        return fresh.pairingCode;
      }
    } catch (error) {
      if (credential && credentialRef.current !== credential) return null;
      if (isConfirmedCredentialFailure(error)) {
        await invalidateCredential(error, false, credential);
      } else {
        if (credential && credentialRef.current === credential && isRealCode(pairingCodeRef.current)) {
          // A rotation may have committed even though its response was lost. Discard the
          // old local code so the next authenticated request recovers the server's code.
          await clearDisplayPairingCode();
          setPairingCode('--------');
        }
        setConnectionError(true);
      }
    } finally {
      enrollmentInProgressRef.current = false;
    }
    return null;
  }, [invalidateCredential, reEnrollmentRequired]);

  const checkPairingStatus = useCallback(async ({ preserveReEnrollment = false } = {}) => {
    const credential = credentialRef.current;
    if (!credential || enrollmentInProgressRef.current || statusPollInProgressRef.current) return;
    statusPollInProgressRef.current = true;
    try {
      const data = await pollPairingStatus(displayRequest, credential);
      if (credentialRef.current !== credential) return;
      setConnectionError(false);
      if (data?.isPaired) {
        const wasPaired = pairedRef.current;
        pairedRef.current = true;
        setIsPaired(true);
        setPairingCode('--------');
        await clearDisplayPairingCode();
        await setDisplayReEnrollmentPending(false);
        setReEnrollmentRequired(false);
        if (data.displayName || data.name) setDisplayName(data.displayName || data.name);
        if (!wasPaired) await fetchActiveContent();

      } else {
        if (pairedRef.current) {
          slidesRef.current = [];
          setSlides([]);
          clearCachedSlides();
          setOverrideActive(false);
        }
        pairedRef.current = false;
        setIsPaired(false);
        if (!isRealCode(pairingCodeRef.current)) {
          const savedCode = await getDisplayPairingCode();
          if (savedCode) {
            setPairingCode(savedCode);
          } else {
            // The first pairing-code response may have been lost after the server
            // registered this pending credential. Recover against that same display.
            await requestNewPairingCode();
          }
        }
      }
    } catch (error) {
      if (credentialRef.current !== credential) return;
      if (isConfirmedCredentialFailure(error)) {
        await invalidateCredential(error, preserveReEnrollment, credential);
        if (!preserveReEnrollment && error.code !== 'DISPLAY_AUTH_REVOKED') {
          await requestNewPairingCode();
        }
      } else if (isPendingCredential(error)) {
        // The enrollment-status endpoint normally accepts pending credentials;
        // if activation races this poll, keep the credential and retry next cycle.
        setConnectionError(false);
      } else {
        setConnectionError(true);
      }
    } finally {
      statusPollInProgressRef.current = false;
    }
  }, [fetchActiveContent, invalidateCredential, requestNewPairingCode]);

  const sendHeartbeat = useCallback(async () => {
    const credential = credentialRef.current;
    if (!credential || !pairedRef.current || enrollmentInProgressRef.current) return;
    try {
      await displayRequest('/displays/heartbeat', {
        credential,
        method: 'POST',
        body: {},
      });
      setConnectionError(false);
    } catch (error) {
      if (credentialRef.current !== credential) return;
      if (isConfirmedCredentialFailure(error)) {
        await invalidateCredential(error, false, credential);
      } else if (isPendingCredential(error)) {
        // Pending means not yet authorized for heartbeat; pairing-status polling
        // remains the source of truth and the local credential must be retained.
        setConnectionError(false);
      } else {
        setConnectionError(true);
      }
    }
  }, [invalidateCredential]);

  const submitReEnrollment = async (event) => {
    event.preventDefault();
    if (enrollmentInProgressRef.current) return;
    const code = reEnrollmentCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
      setReEnrollmentError('Enter the 12-character re-enrollment code supplied by a display manager.');
      return;
    }
    enrollmentInProgressRef.current = true;
    try {
      setReEnrollmentSubmitting(true);
      setReEnrollmentError('');
      const credential = generateDisplayCredential();
      await saveDisplayCredential(credential);
      credentialRef.current = credential;
      const credentialHash = await hashDisplayCredential(credential);
      await reEnrollWithRecovery(displayRequest, { code, credentialHash, credential });
      await clearDisplayPairingCode();
      await setDisplayReEnrollmentPending(false);
      setPairingCode('--------');
      setReEnrollmentRequired(false);
      setReEnrollmentCode('');
      pairedRef.current = true;
      setIsPaired(true);
      setConnectionError(false);
      enrollmentInProgressRef.current = false;
      await fetchActiveContent();
    } catch (error) {
      // Keep the candidate on ambiguous failures. The next status poll can prove whether
      // the server committed the one-time re-enrollment transaction.
      setReEnrollmentRequired(true);
      if (error.recoveryError) {
        setReEnrollmentError(
          `The re-enrollment request failed and the follow-up status check was also unavailable. The new display credential has been kept; retry when the connection is restored. Request error: ${error.message || 'Unknown error'}. Status check: ${error.recoveryError.message || 'Unknown error'}`,
        );
      } else if (error.recoveryStatus) {
        setReEnrollmentError(

          `The re-enrollment request failed and the server currently reports that this display is not paired. The new display credential has been kept; verify the connection and retry with a valid manager code. Details: ${error.message || 'Unknown error'}`,
        );
      } else {
        setReEnrollmentError(error.message || 'Re-enrollment failed. The new display credential has been kept; retry after checking the connection.');
      }
    } finally {
      enrollmentInProgressRef.current = false;
      setReEnrollmentSubmitting(false);
    }
  };

  // 60-Second Auto-Rotation countdown (only when online and has valid code)
  useEffect(() => {
    if (isPaired || pairingCode === 'OFFLINE' || pairingCode === '--------') return undefined;
    const ticker = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          requestNewPairingCode(pairingCodeRef.current);
          return 60;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(ticker);
  }, [isPaired, pairingCode, requestNewPairingCode]);

  useEffect(() => {
    let cancelled = false;

    const initializePlayer = async () => {
      const initializationGeneration = ++initializationGenerationRef.current;
      initializationInProgressRef.current = true;
      try {
        try { localStorage.removeItem(LEGACY_SESSION_KEY); } catch { /* ignore unavailable legacy storage */ }
        const pendingReEnrollment = await getDisplayReEnrollmentPending();
        if (pendingReEnrollment) setReEnrollmentRequired(true);
        const credential = await getDisplayCredential();
        if (cancelled) return;
        if (credential) {
          credentialRef.current = credential;
          const savedCode = await getDisplayPairingCode();
          if (savedCode) setPairingCode(savedCode);

          // Resume cached playback immediately; a confirmed auth rejection clears it below.
          try {
            const cached = JSON.parse(localStorage.getItem(SLIDES_CACHE_KEY) || '[]');
            const validCached = Array.isArray(cached) ? cached.filter((slide) => isSlideInWindow(slide)) : [];
            if (validCached.length > 0) {
              slidesRef.current = validCached;
              setSlides(validCached);
              pairedRef.current = true;
              setIsPaired(true);
            }
          } catch {
            // ignore malformed or unavailable cache
          }
          await fetchActiveContent();
          if (!cancelled) await checkPairingStatus({ preserveReEnrollment: pendingReEnrollment });
        } else if (!pendingReEnrollment && !reEnrollmentRequired) {
          const freshCode = await requestNewPairingCode();
          if (!cancelled && !freshCode && !pairedRef.current) setPairingCode('OFFLINE');
        }
      } catch {
        if (!cancelled) {
          setConnectionError(true);
          setPairingCode('OFFLINE');
        }
      } finally {
        if (initializationGenerationRef.current === initializationGeneration) {
          initializationInProgressRef.current = false;
        }
      }
    };
    initializePlayer();

    const pairPoll = setInterval(() => {
      if (!canPollPairingStatus({
        initializing: initializationInProgressRef.current,
        enrolling: enrollmentInProgressRef.current,
      })) return;
      if (credentialRef.current) {
        checkPairingStatus({ preserveReEnrollment: reEnrollmentRequired });
      } else if (!reEnrollmentRequired) {
        requestNewPairingCode();
      }
    }, PAIRING_POLL_MS);

    const contentPollMs = Math.max(5, signageSettings.pollIntervalSeconds || 15) * 1000;
    const contentPoll = setInterval(() => {
      if (pairedRef.current) fetchActiveContent();
    }, contentPollMs);

    const heartbeatPoll = setInterval(() => {
      if (pairedRef.current) sendHeartbeat();
    }, HEARTBEAT_POLL_MS);

    const clockInterval = setInterval(() => setCurrentTime(manilaTime()), 1000);

    return () => {
      cancelled = true;

      clearInterval(pairPoll);
      clearInterval(contentPoll);
      clearInterval(heartbeatPoll);
      clearInterval(clockInterval);
    };
  }, [
    checkPairingStatus,
    fetchActiveContent,
    reEnrollmentRequired,
    requestNewPairingCode,
    sendHeartbeat,
    signageSettings.pollIntervalSeconds,
  ]);

  const safeIndex = slides.length ? currentIndex % slides.length : 0;
  const currentSlide = slides[safeIndex];
  const effectiveOverride = overrideActive && signageSettings.emergencyPreemption;

  const groupSize = effectiveOverride
    ? 1
    : layoutMode === 'grid_4' && slides.length >= 2
      ? Math.min(4, slides.length)
      : layoutMode === 'split_2' && slides.length >= 2
        ? 2
        : 1;

  // A group stays up long enough for every photo in it to get a turn.
  const baseSeconds = currentSlide?.playback_duration || rotationSeconds || signageSettings.defaultSlideDuration || 15;
  const dwellSeconds = currentSlide
    ? Math.max(
        ...Array.from({ length: groupSize }, (_, i) =>
          getSlideDwellSeconds(slides[(safeIndex + i) % slides.length], baseSeconds))
      )
    : baseSeconds;

  // Per-slide (or per-group) rotation timer.
  useEffect(() => {
    if (slides.length <= groupSize || !currentSlide) return undefined;
    const timer = setTimeout(
      () => setCurrentIndex((prev) => (prev + groupSize) % slides.length),
      Math.max(MIN_SLIDE_MS, dwellSeconds * 1000)
    );
    return () => clearTimeout(timer);
  }, [safeIndex, slides.length, groupSize, currentSlide, currentSlide?.announcement_id, dwellSeconds]);

  if (!isPaired) {
    return (
      <div className="public-page" style={{ width: '100vw', height: '100vh', padding: 0, justifyContent: 'center', background: '#121416' }}>
        <div
          className="public-screen unregistered-screen"
          style={{
            width: 'min(1280px, 95vw)',
            height: 'min(880px, 94vh)',
            background: 'linear-gradient(180deg, #1f2123 0%, #17191b 100%)',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '24px',
            boxShadow: '0 30px 80px rgba(0, 0, 0, 0.75)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden'
          }}
        >
          <div
            className="pairing-display-header"
            style={{
              letterSpacing: '0.14em',
              padding: '16px 32px',
              fontSize: '15px',
              fontWeight: 700,
              background: '#181a1c',
              borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <span>PASKIL / UNREGISTERED DISPLAY</span>
            <span style={{ fontSize: '12px', color: '#8f97a6', fontWeight: 500, letterSpacing: '0.08em' }}>
              HARDWARE SETUP MODE
            </span>
          </div>

          <div
            className="pairing-display-body"
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '24px 32px',
              textAlign: 'center',
              overflowY: 'auto'
            }}
          >
            {reEnrollmentRequired ? (
              <form
                onSubmit={submitReEnrollment}
                style={{
                  width: 'min(520px, 100%)',

                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'stretch',
                  gap: '14px',
                  padding: '28px',
                  borderRadius: '18px',
                  background: '#202326',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  textAlign: 'left',
                }}
              >
                <div style={{ fontSize: '13px', color: 'var(--lime)', letterSpacing: '0.14em', fontWeight: 800 }}>
                  DISPLAY ACCESS REVOKED
                </div>
                <h2 style={{ color: '#f8fafc', margin: 0 }}>Re-enroll this display</h2>
                <p style={{ color: '#aab2bf', lineHeight: 1.6, margin: 0 }}>
                  Ask a display manager for a one-time re-enrollment code, then enter it below. Existing display settings and announcement assignments will be preserved.
                </p>
                <input
                  aria-label="Re-enrollment code"
                  autoComplete="off"
                  inputMode="text"
                  maxLength={14}
                  placeholder="XXXX-XXXX-XXXX"
                  value={reEnrollmentCode}
                  onChange={(event) => setReEnrollmentCode(event.target.value.toUpperCase())}
                  style={{
                    width: '100%',
                    boxSizing: 'border-box',
                    padding: '14px 16px',
                    borderRadius: '10px',
                    border: '1px solid rgba(255,255,255,0.2)',
                    background: '#141719',
                    color: '#f8fafc',
                    fontSize: '20px',
                    letterSpacing: '0.12em',
                    fontFamily: 'monospace',
                  }}
                />
                {reEnrollmentError && (
                  <p role="alert" style={{ color: '#f87171', margin: 0 }}>{reEnrollmentError}</p>
                )}
                <button
                  type="submit"
                  disabled={reEnrollmentSubmitting}
                  style={{
                    padding: '13px 18px',
                    border: 0,
                    borderRadius: '10px',
                    background: 'var(--lime)',
                    color: '#111827',
                    fontWeight: 800,
                    cursor: reEnrollmentSubmitting ? 'wait' : 'pointer',
                  }}
                >
                  {reEnrollmentSubmitting ? 'Re-enrolling…' : 'Re-enroll display'}
                </button>
              </form>
            ) : pairingCode === 'OFFLINE' ? (
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '40px 24px',
                  minHeight: '360px'
                }}
              >
                <div
                  style={{
                    width: '80px',
                    height: '80px',
                    borderRadius: '50%',
                    background: 'rgba(239, 68, 68, 0.15)',
                    border: '1px solid rgba(239, 68, 68, 0.35)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '20px'
                  }}
                >
                  <span style={{ fontSize: '36px', color: '#ef4444' }}>⚡</span>
                </div>
                <div style={{ fontSize: '26px', fontWeight: 700, color: '#f8fafc', marginBottom: '10px', letterSpacing: '-0.02em' }}>
                  Connecting to PASKIL Network...
                </div>
                <p style={{ margin: '0 0 20px', fontSize: '15px', color: '#94a3b8', maxWidth: '440px', lineHeight: 1.6 }}>
                  Display cannot reach the backend API server. Once the server connects, your pairing QR code and PIN will display automatically.
                </p>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#94a3b8' }}>
                  <span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '50%', background: '#ef4444' }} />
                  Auto-reconnecting every 5s...
                </div>
              </div>
            ) : (
              <>
                <div className="pairing-state" style={{ fontSize: '13px', letterSpacing: '0.18em', color: 'var(--lime)', fontWeight: 800, marginBottom: '14px' }}>
                  NEW DISPLAY DETECTION
                </div>


                {/* High-visibility QR Code Card */}
                {qrDataUrl ? (
                  <div
                    style={{
                      display: 'inline-flex',
                      padding: '18px',
                      background: '#ffffff',
                      borderRadius: '24px',
                      boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6), 0 0 0 1px rgba(255, 255, 255, 0.2)',
                      marginBottom: '12px'
                    }}
                  >
                    <img
                      src={qrDataUrl}
                      alt={`Pairing QR Code for ${pairingCode}`}
                      style={{ width: '280px', height: '280px', display: 'block', borderRadius: '12px' }}
                    />
                  </div>
                ) : (
                  <div
                    style={{
                      width: '316px',
                      height: '316px',
                      borderRadius: '24px',
                      background: 'rgba(255, 255, 255, 0.05)',
                      border: '2px dashed rgba(255, 255, 255, 0.25)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '12px'
                    }}
                  >
                    <span style={{ fontSize: '16px', color: '#94a3b8' }}>Generating QR Code...</span>
                  </div>
                )}
                <p style={{ margin: '0 0 16px', fontSize: '17px', color: '#eef0f4', fontWeight: 600, letterSpacing: '0.01em' }}>
                  Point mobile camera at QR code to pair display
                </p>

                {/* Ultra-High Contrast Monospace Pairing Code */}
                <div style={{ padding: '0 24px', borderTop: '1px solid rgba(255, 255, 255, 0.08)', width: '100%', maxWidth: '680px', paddingTop: '16px' }}>
                  <div style={{ fontSize: '13px', color: '#8f97a6', letterSpacing: '0.16em', textTransform: 'uppercase', marginBottom: '4px', fontWeight: 600 }}>
                    Or enter code manually
                  </div>
                  <strong
                    style={{
                      whiteSpace: 'nowrap',
                      letterSpacing: '0.12em',
                      fontFamily: '"Space Grotesk", monospace',
                      fontSize: '52px',
                      fontWeight: 800,
                      background: '#25272a',
                      border: '1px solid rgba(255, 255, 255, 0.12)',
                      color: '#eef0f4',
                      display: 'inline-block',
                      margin: '10px auto',
                      padding: '8px 36px',
                      borderRadius: '16px',
                      width: 'auto',
                      maxWidth: '100%',
                      boxSizing: 'border-box',
                      textShadow: 'none',
                      lineHeight: 1.15
                    }}
                  >
                    {pairingCode}
                  </strong>
                  <div style={{ fontSize: '15px', color: '#b0b7c3', marginTop: '6px' }}>
                    In Admin Portal: <span style={{ color: 'var(--lime)', fontWeight: 700 }}>Displays → + Register display</span>
                  </div>
                </div>

                {/* Hands-free Auto-Rotation Progress Bar */}
                <div style={{ width: '100%', maxWidth: '480px', marginTop: '18px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#94a3b8', marginBottom: '6px' }}>
                    <span>Hands-free auto-rotation</span>
                    <span style={{ color: secondsLeft <= 10 ? '#f87171' : '#94a3b8', fontWeight: 700 }}>
                      Rotates in {secondsLeft}s
                    </span>
                  </div>
                  <div style={{ width: '100%', height: '8px', background: 'rgba(255, 255, 255, 0.12)', borderRadius: '4px', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${(secondsLeft / 60) * 100}%`,
                        height: '100%',
                        background: secondsLeft <= 10 ? '#ef4444' : 'var(--lime)',
                        borderRadius: '4px',
                        transition: 'width 1s linear, background-color 0.3s ease'
                      }}
                    />
                  </div>
                </div>
              </>
            )}

            <div className="waiting-line" style={{ marginTop: '18px', fontSize: '13px', color: '#64748b', letterSpacing: '0.1em' }}>
              {currentTime} • WAITING FOR REGISTRATION CONFIRMATION...
            </div>
          </div>

        </div>
      </div>
    );
  }

  if (!slides || slides.length === 0) {
    return (
      <div className="public-page" style={{ width: '100vw', height: '100vh', padding: 0, justifyContent: 'center', position: 'relative', background: '#121416' }}>
        <div
          className="public-screen state-screen"
          style={{
            width: 'min(980px, 92vw)',
            height: 'min(580px, 85vh)',
            background: '#1f2123',
            border: '1px solid rgba(255, 255, 255, 0.08)',
            borderRadius: '24px',
            color: '#eef0f4',
          }}
        >
          <div className="pairing-display-header" style={{ background: '#181a1c', borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }}>
            PASKIL / {displayName.toUpperCase()}
          </div>
          <div className="state-message">
            <strong style={{ fontSize: '28px', color: '#eef0f4' }}>
              {connectionError ? 'CONNECTION LOST' : 'NO ANNOUNCEMENTS SCHEDULED'}
            </strong>
            <span style={{ color: '#b0b7c3' }}>
              {connectionError
                ? 'Cannot reach PASKIL server — retrying automatically...'
                : 'All broadcasts are up to date'}
            </span>
            {signageSettings.showClockAndTimezone && (
              <div style={{ color: '#8f97a6', marginTop: '20px' }}>{currentTime} • Philippine Standard Time</div>
            )}
          </div>
        </div>
        {connectionError && (
          <div
            role="status"
            style={{
              position: 'absolute',
              bottom: 14,
              right: 16,
              zIndex: 20,
              padding: '7px 14px',
              borderRadius: 999,
              background: 'rgba(18, 20, 22, 0.92)',
              border: '1px solid rgba(255, 255, 255, 0.16)',
              color: '#eef0f4',
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            Offline • Auto-reconnecting...
          </div>
        )}
      </div>
    );
  }

  const visibleSlides = Array.from({ length: groupSize }, (_, i) => slides[(safeIndex + i) % slides.length]);

  return (
    <div
      className="public-page live-fullscreen"
      style={{
        width: '100vw',
        height: '100vh',
        margin: 0,
        padding: 0,
        background: '#121416',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <div
        className={`public-screen live-screen-stage live-layout-${groupSize > 1 ? layoutMode : 'carousel'}`}
        style={{
          width: '100vw',
          maxWidth: '100vw',
          height: '100vh',
          maxHeight: '100vh',
          border: 0,
          borderRadius: 0,
          margin: 0,
          padding: 0,
          display: 'grid',
          gridTemplateColumns: groupSize >= 2 ? 'repeat(2, minmax(0, 1fr))' : '1fr',
          gridTemplateRows: groupSize >= 3 ? 'repeat(2, minmax(0, 1fr))' : '1fr',
          gap: groupSize > 1 ? 6 : 0,
          background: '#121416',
        }}
      >
        {visibleSlides.map((slide, idx) => {
          const slideNum = ((safeIndex + idx) % slides.length) + 1;
          const itemLabel = `${String(slideNum).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`;
          return (
            <div key={`${slide.id || slide.announcement_id}-${idx}`} style={{ width: '100%', height: '100%', minWidth: 0, minHeight: 0 }}>
              <ScaledStage orientation="landscape" fit="cover-viewport">
                <TemplateRenderer

                  announcement={slide}
                  orientation="landscape"
                  displayName={displayName}
                  currentTime={currentTime}
                  itemLabel={itemLabel}
                  slideDurationSeconds={dwellSeconds}
                />
              </ScaledStage>
            </div>
          );
        })}
      </div>

      {connectionError && (
        <div
          role="status"
          style={{
            position: 'absolute',
            bottom: 14,
            right: 16,
            zIndex: 20,
            padding: '7px 14px',
            borderRadius: 999,
            background: 'rgba(18, 20, 22, 0.92)',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            color: '#eef0f4',
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          Offline • Playing cached slides — Auto-reconnecting...
        </div>
      )}
    </div>
  );
}
