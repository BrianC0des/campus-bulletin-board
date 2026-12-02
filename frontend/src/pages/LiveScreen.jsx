import React, { useState, useEffect, useRef, useCallback } from 'react';
import QRCode from 'qrcode';
import api from '../services/api.js';
import TemplateRenderer, { ScaledStage } from '../components/announcements/templates/TemplateRenderer.jsx';
import { getSlideDwellSeconds } from '../components/announcements/templates/ImageSlideshow.jsx';
import { useSignageSettings } from '../utils/signageSettings.js';

const PAIRING_POLL_MS = 5000;
const MIN_SLIDE_MS = 3000;
const PAIRED_DISPLAY_KEY = 'paskil_paired_display_id';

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
  const [layoutMode, setLayoutMode] = useState('carousel');
  const [slides, setSlides] = useState([]);
  const [rotationSeconds, setRotationSeconds] = useState(null);
  const [overrideActive, setOverrideActive] = useState(false);
  const [connectionError, setConnectionError] = useState(false);

  // Refs let interval callbacks read the latest values without re-subscribing.
  const displayIdRef = useRef(null);
  const slidesRef = useRef([]);
  const indexRef = useRef(0);
  const pairedRef = useRef(false);
  const pairingCodeRef = useRef(pairingCode);
  const reconnectingIdRef = useRef(null);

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
        localStorage.setItem('paskil_cached_slides', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
    }
    setRotationSeconds(res.rotationSeconds > 0 ? res.rotationSeconds : null);
    if (res.displayName) setDisplayName(res.displayName);
    if (res.layoutMode) setLayoutMode(res.layoutMode);
    setOverrideActive(Boolean(res.overrideActive));
  }, []);

  const fetchActiveContent = useCallback(
    async (activeDisplayId) => {
      try {
        const idToUse = activeDisplayId !== undefined ? activeDisplayId : displayIdRef.current;
        const url = idToUse
          ? `/displays/active-content?display_id=${encodeURIComponent(idToUse)}`
          : '/displays/active-content';
        applyContent(await api.get(url));
        setConnectionError(false);
      } catch {
        setConnectionError(true);
        if (slidesRef.current.length === 0) {
          try {
            const cached = JSON.parse(localStorage.getItem('paskil_cached_slides') || '[]');
            const validCached = Array.isArray(cached) ? cached.filter((s) => isSlideInWindow(s)) : [];
            if (validCached.length > 0) {
              slidesRef.current = validCached;
              setSlides(validCached);
            }
          } catch {
            // ignore
          }
        }
      }
    },
    [applyContent]
  );

  const requestNewPairingCode = useCallback(async (prevCode = null) => {
    try {
      const codeToSend = prevCode || (pairingCodeRef.current !== '--------' && pairingCodeRef.current !== 'OFFLINE' ? pairingCodeRef.current : null);
      const fresh = await api.post('/pairing/code', { previousCode: codeToSend });
      if (fresh?.isPaired) {
        pairedRef.current = true;
        setIsPaired(true);
        if (fresh.displayId) {
          displayIdRef.current = fresh.displayId;
          try {
            localStorage.setItem(PAIRED_DISPLAY_KEY, String(fresh.displayId));
          } catch {
            // ignore storage errors
          }
          await fetchActiveContent(fresh.displayId);
        }
        if (fresh.name) setDisplayName(fresh.name);
        return null;
      }
      if (fresh?.pairingCode) {
        setPairingCode(fresh.pairingCode);
        setSecondsLeft(60);
        setConnectionError(false);
        return fresh.pairingCode;
      }
    } catch {
      setConnectionError(true);
    }
    return null;
  }, [fetchActiveContent]);

  const checkPairingStatus = useCallback(
    async (code) => {
      try {
        const data = await api.get(`/pairing/status?code=${encodeURIComponent(code)}`);
        setConnectionError(false);
        if (data?.found === false || data?.expired === true) {
          pairedRef.current = false;
          displayIdRef.current = null;
          slidesRef.current = [];
          try {
            localStorage.removeItem(PAIRED_DISPLAY_KEY);
          } catch {
            // ignore
          }
          setIsPaired(false);
          setSlides([]);
          setOverrideActive(false);
          await requestNewPairingCode();
          return;
        }
        if (data?.isPaired) {
          const wasPaired = pairedRef.current;
          pairedRef.current = true;
          setIsPaired(true);
          if (data.displayId) {
            displayIdRef.current = data.displayId;
            try {
              localStorage.setItem(PAIRED_DISPLAY_KEY, String(data.displayId));
            } catch {
              // ignore
            }
          }
          if (data.displayName) setDisplayName(data.displayName);
          if (!wasPaired) await fetchActiveContent(data.displayId);
        } else {
          pairedRef.current = false;
          displayIdRef.current = null;
          slidesRef.current = [];
          try {
            localStorage.removeItem(PAIRED_DISPLAY_KEY);
          } catch {
            // ignore
          }
          setIsPaired(false);
          setSlides([]);
          setOverrideActive(false);
        }
      } catch {
        setConnectionError(true);
      }
    },
    [fetchActiveContent, requestNewPairingCode]
  );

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

    const tryRestoreByDisplayId = async (savedId) => {
      try {
        const restored = await api.get(`/pairing/status?display_id=${encodeURIComponent(savedId)}`);
        if (cancelled) return 'cancelled';
        if (restored?.found && restored?.isPaired) {
          reconnectingIdRef.current = null;
          pairedRef.current = true;
          displayIdRef.current = restored.displayId;
          setIsPaired(true);
          setConnectionError(false);
          if (restored.displayName) setDisplayName(restored.displayName);
          await fetchActiveContent(restored.displayId);
          return 'paired';
        }
        reconnectingIdRef.current = null;
        pairedRef.current = false;
        displayIdRef.current = null;
        slidesRef.current = [];
        try {
          localStorage.removeItem(PAIRED_DISPLAY_KEY);
        } catch {
          // ignore
        }
        setIsPaired(false);
        setSlides([]);
        setOverrideActive(false);
        return 'unpaired';
      } catch {
        // Offline: keep savedId in localStorage and retry without requesting a new pairing code.
        // If we have valid cached slides from this display, keep broadcasting them offline.
        reconnectingIdRef.current = savedId;
        displayIdRef.current = savedId;
        setConnectionError(true);
        try {
          const cached = JSON.parse(localStorage.getItem('paskil_cached_slides') || '[]');
          const validCached = Array.isArray(cached) ? cached.filter((s) => isSlideInWindow(s)) : [];
          if (validCached.length > 0) {
            slidesRef.current = validCached;
            setSlides(validCached);
            pairedRef.current = true;
            setIsPaired(true);
            return 'paired';
          }
        } catch {
          // ignore storage errors
        }
        return 'offline';
      }
    };

    const initCode = async () => {
      let savedId = null;
      try {
        savedId = localStorage.getItem(PAIRED_DISPLAY_KEY);
      } catch {
        savedId = null;
      }
      if (savedId) {
        const outcome = await tryRestoreByDisplayId(savedId);
        if (cancelled || outcome === 'paired' || outcome === 'offline') {
          if (outcome === 'offline') setPairingCode('OFFLINE');
          return;
        }
      }

      const freshCode = await requestNewPairingCode();
      if (cancelled) return;
      if (freshCode) {
        await checkPairingStatus(freshCode);
      } else {
        setPairingCode('OFFLINE');
      }
    };
    initCode();

    const pairPoll = setInterval(async () => {
      if (pairedRef.current) return;
      if (reconnectingIdRef.current) {
        const outcome = await tryRestoreByDisplayId(reconnectingIdRef.current);
        if (!cancelled && outcome === 'unpaired') {
          await requestNewPairingCode();
        }
        return;
      }
      if (pairingCodeRef.current && pairingCodeRef.current !== '--------' && pairingCodeRef.current !== 'OFFLINE') {
        checkPairingStatus(pairingCodeRef.current);
      } else if (pairingCodeRef.current === 'OFFLINE') {
        requestNewPairingCode();
      }
    }, PAIRING_POLL_MS);

    const contentPollMs = Math.max(5, signageSettings.pollIntervalSeconds || 15) * 1000;
    const contentPoll = setInterval(async () => {
      if (!pairedRef.current || !displayIdRef.current) return;
      const outcome = await tryRestoreByDisplayId(displayIdRef.current);
      if (!cancelled && outcome === 'unpaired') {
        await requestNewPairingCode();
      }
    }, contentPollMs);

    const clockInterval = setInterval(() => setCurrentTime(manilaTime()), 1000);

    const notifyOffline = () => {
      if (!displayIdRef.current) return;
      const payload = JSON.stringify({ display_id: displayIdRef.current, status: 'offline' });
      const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
      if (navigator.sendBeacon) {
        navigator.sendBeacon(`${baseUrl}/displays/heartbeat`, new Blob([payload], { type: 'application/json' }));
      }
    };
    window.addEventListener('pagehide', notifyOffline);

    return () => {
      cancelled = true;
      clearInterval(pairPoll);
      clearInterval(contentPoll);
      clearInterval(clockInterval);
      window.removeEventListener('pagehide', notifyOffline);
    };
  }, [checkPairingStatus, fetchActiveContent, requestNewPairingCode, signageSettings.pollIntervalSeconds]);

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
  }, [safeIndex, slides.length, groupSize, currentSlide?.announcement_id, dwellSeconds]);

  if (!isPaired) {
    return (
      <div className="public-page" style={{ width: '100vw', height: '100vh', padding: 0, justifyContent: 'center', background: '#0b1120' }}>
        <div
          className="public-screen unregistered-screen"
          style={{
            width: 'min(1280px, 95vw)',
            height: 'min(880px, 94vh)',
            background: 'linear-gradient(180deg, #131c31 0%, #0d1527 100%)',
            border: '2px solid rgba(255, 255, 255, 0.16)',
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
              background: 'rgba(0, 0, 0, 0.35)',
              borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}
          >
            <span>PASKIL / UNREGISTERED DISPLAY</span>
            <span style={{ fontSize: '12px', color: '#94a3b8', fontWeight: 500, letterSpacing: '0.08em' }}>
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
            {pairingCode === 'OFFLINE' ? (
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
                <p style={{ margin: '0 0 16px', fontSize: '17px', color: '#f1f5f9', fontWeight: 600, letterSpacing: '0.01em' }}>
                  Point mobile camera at QR code to pair display
                </p>

                {/* Ultra-High Contrast Monospace Pairing Code */}
                <div style={{ padding: '0 24px', borderTop: '1px solid rgba(255, 255, 255, 0.12)', width: '100%', maxWidth: '680px', paddingTop: '16px' }}>
                  <div style={{ fontSize: '13px', color: '#94a3b8', letterSpacing: '0.16em', textTransform: 'uppercase', marginBottom: '4px', fontWeight: 600 }}>
                    Or enter code manually
                  </div>
                  <strong
                    style={{
                      whiteSpace: 'nowrap',
                      letterSpacing: '0.12em',
                      fontFamily: '"Space Grotesk", monospace',
                      fontSize: '52px',
                      fontWeight: 800,
                      color: 'var(--ink)',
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
                  <div style={{ fontSize: '15px', color: '#cbd5e1', marginTop: '6px' }}>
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
      <div className="public-page" style={{ width: '100vw', height: '100vh', padding: 0, justifyContent: 'center', position: 'relative' }}>
        <div className="public-screen state-screen" style={{ width: 'min(980px, 92vw)', height: 'min(580px, 85vh)' }}>
          <div className="pairing-display-header">PASKIL / {displayName.toUpperCase()}</div>
          <div className="state-message">
            <strong style={{ fontSize: '28px' }}>
              {connectionError ? 'CONNECTION LOST' : 'NO ANNOUNCEMENTS SCHEDULED'}
            </strong>
            <span style={{ color: '#b8c0cc' }}>
              {connectionError
                ? 'Cannot reach PASKIL server — retrying automatically...'
                : 'All broadcasts are up to date'}
            </span>
            {signageSettings.showClockAndTimezone && (
              <div style={{ color: '#9ca5b3', marginTop: '20px' }}>{currentTime} • Philippine Standard Time</div>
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
              background: 'rgba(16, 24, 39, 0.88)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              color: '#f8fafc',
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
        background: '#101827',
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
          background: '#101827',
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
            background: 'rgba(16, 24, 39, 0.88)',
            border: '1px solid rgba(255, 255, 255, 0.2)',
            color: '#f8fafc',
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
