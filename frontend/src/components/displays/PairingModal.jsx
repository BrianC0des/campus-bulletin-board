import React, { useState, useEffect, useId, useRef, useMemo, useCallback } from 'react';
import jsQR from 'jsqr';
import { Camera, CameraOff, QrCode } from 'lucide-react';
import CustomSelect from '../common/CustomSelect.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useColleges } from '../../utils/colleges.js';
import api from '../../services/api.js';

const extractPairingCode = (raw) => {
  if (!raw) return '';
  const text = String(raw).trim();
  try {
    if (text.includes('pair=')) {
      const match = text.match(/[?&]pair=([A-Za-z0-9-]+)/i);
      if (match && match[1]) {
        return match[1].toUpperCase();
      }
    }
  } catch {
    // fallback
  }
  const codeMatch = text.match(/\b([A-Za-z0-9]{4}-?[A-Za-z0-9]{4})\b/);
  if (codeMatch && codeMatch[1]) {
    return codeMatch[1].toUpperCase();
  }
  return text.toUpperCase();
};

export default function PairingModal({ onClose, onPaired, initialCode = '' }) {
  const titleId = useId();
  const { user } = useAuth();
  const { getOptions: getCollegeOptions } = useColleges();

  const isLeadAdmin = (Boolean(user?.can_manage_users) && user?.scope_code === 'ALL');
  const assignedColleges = useMemo(() => {
    if (isLeadAdmin) return [];
    const raw = Array.isArray(user?.allowed_colleges) && user.allowed_colleges.length > 0
      ? user.allowed_colleges
      : (user?.scope_code ? [user.scope_code] : []);
    return raw.filter((c) => c && !['ALL', 'CAMPUS-WIDE'].includes(String(c).trim().toUpperCase()));
  }, [isLeadAdmin, user]);

  const hasCampusWideScope = useMemo(
    () =>
      isLeadAdmin ||
      (Array.isArray(user?.allowed_colleges) &&
        user.allowed_colleges.some((c) =>
          ['ALL', 'CAMPUS-WIDE'].includes(String(c || '').trim().toUpperCase())
        )),
    [isLeadAdmin, user]
  );

  const departmentOptions = useMemo(() => {
    if (isLeadAdmin) {
      return getCollegeOptions({ includeCampusWide: true });
    }
    const allOpts = getCollegeOptions({
      includeCampusWide: hasCampusWideScope,
      includeCustom: false,
      extraValues: assignedColleges,
    });
    const allowedSet = new Set(assignedColleges.map((c) => String(c).trim().toUpperCase()));
    return allOpts.filter(
      (opt) =>
        (hasCampusWideScope && opt.value === 'Campus-Wide') ||
        allowedSet.has(String(opt.value).trim().toUpperCase())
    );
  }, [isLeadAdmin, hasCampusWideScope, assignedColleges, getCollegeOptions]);

  const isDepartmentLocked = !isLeadAdmin && departmentOptions.length <= 1;

  const [pairingCode, setPairingCode] = useState(() => initialCode);
  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [department, setDepartment] = useState(() => departmentOptions[0]?.value || 'Campus-Wide');
  const [customDepartment, setCustomDepartment] = useState('');
  const [paired, setPaired] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // A code shown by a disconnected display reconnects that same display, so its details are not asked again.
  const [match, setMatch] = useState(null);
  const existing = match && match.code === pairingCode.trim().toUpperCase() ? match : null;
  useEffect(() => {
    const code = pairingCode.trim().toUpperCase();
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) return undefined;
    let stale = false;
    api.post('/pairing/lookup', { code })
      .then((res) => { if (!stale && res?.existing) setMatch({ ...res, code }); })
      .catch(() => { /* the normal form still works; pairing itself reports any error */ });
    return () => { stale = true; };
  }, [pairingCode]);

  // In-modal QR Scanner states & refs
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const scanLoopRef = useRef(null);

  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const stopScanner = useCallback(() => {
    if (scanLoopRef.current) {
      cancelAnimationFrame(scanLoopRef.current);
      scanLoopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setScanning(false);
    setCameraError('');
  }, []);

  const startScanner = useCallback(async () => {
    setScanning(true);
    setCameraError('');
    try {
      if (!navigator?.mediaDevices?.getUserMedia) {
        throw new Error('Camera is not supported or permitted in this browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }

      const tick = () => {
        if (!videoRef.current || !canvasRef.current) return;
        if (videoRef.current.readyState === videoRef.current.HAVE_ENOUGH_DATA) {
          const video = videoRef.current;
          const canvas = canvasRef.current;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const qr = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'dontInvert',
          });
          if (qr && qr.data) {
            const parsed = extractPairingCode(qr.data);
            if (parsed) {
              setPairingCode(parsed);
              stopScanner();
              return;
            }
          }
        }
        scanLoopRef.current = requestAnimationFrame(tick);
      };
      scanLoopRef.current = requestAnimationFrame(tick);
    } catch (err) {
      setCameraError(err.message || 'Camera permission denied or camera not found.');
    }
  }, [stopScanner]);

  useEffect(() => {
    return () => {
      stopScanner();
    };
  }, [stopScanner]);

  useEffect(() => {
    previousFocusRef.current = document.activeElement;
    dialogRef.current?.querySelector('input')?.focus();

    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        // Let an open CustomSelect handle its own Escape first.
        if (e.target instanceof Element && e.target.closest('.custom-select-menu')) return;
        e.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = dialogRef.current?.querySelectorAll(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable || focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (!dialogRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (previousFocusRef.current instanceof HTMLElement) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

  const connectDisplay = async (e) => {
    e.preventDefault();
    if (!existing && isDepartmentLocked && departmentOptions.length === 0) {
      setError('No unit assigned — contact a Campus Admin.');
      return;
    }
    if (!existing && department === 'Custom' && !customDepartment.trim()) {
      setError('Please enter a custom unit name.');
      return;
    }
    const resolvedDepartment =
      department === 'Custom' ? customDepartment.trim() : department;

    if (!pairingCode.trim() || (!existing && (!name.trim() || !location.trim()))) {
      setError('Please enter pairing code, display name, and location.');
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      const code = pairingCode.trim().toUpperCase();
      const res = await api.post('/pairing/pair', existing ? { code } : {
        code,
        name: name.trim(),
        location: location.trim(),
        department: resolvedDepartment,
      });
      setPaired(true);
      // Close straight into the page's "Display registered" confirmation. The old 0.9 s
      // in-modal success flash vanished before it could be read and duplicated that message.
      onPaired({
        name: res?.display?.name || name.trim(),
        location: res?.display?.location || location.trim(),
        department: res?.display?.department || resolvedDepartment,
        pairing_code: code,
        reconnected: Boolean(res?.reconnected),
      });
    } catch (err) {
      setError(err.message || 'Pairing code not found or expired. Check the display and try again.');
      setPaired(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-wash" onClick={onClose}>
      <form
        ref={dialogRef}
        className="sketch-box registration-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onSubmit={connectDisplay}
      >
        <div className="modal-head">
          <div>
            <div className="eyebrow">
              ADMINISTRATOR SIDE
              {isDepartmentLocked && departmentOptions.length === 1 ? ` • ${departmentOptions[0].label}` : ''}
            </div>
            <h2 id={titleId}>Pair a Display</h2>
          </div>
          <button type="button" className="text-action" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="registration-fields">
          <label>
            PAIRING CODE
            <div style={{ position: 'relative', marginTop: '6px' }}>
              <input
                className="field"
                style={{
                  width: '100%',
                  paddingRight: '105px',
                  fontFamily: '"Space Grotesk", monospace',
                  letterSpacing: '0.08em',
                  fontWeight: 600,
                  textTransform: 'uppercase'
                }}
                value={pairingCode}
                onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
                placeholder="7K4P-92QM"
              />
              <button
                type="button"
                onClick={scanning ? stopScanner : startScanner}
                className={`pairing-scan-btn${scanning ? ' is-scanning' : ''}`}
                style={{
                  position: 'absolute',
                  right: '5px',
                  top: '5px',
                  bottom: '5px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '0 12px',
                  fontSize: '11px',
                  fontWeight: 600,
                  borderRadius: '8px',
                  cursor: 'pointer',
                  transition: 'background-color 0.15s ease'
                }}
                title={scanning ? 'Cancel camera scan' : 'Scan pairing QR code with camera'}
              >
                <Camera size={14} />
                <span>{scanning ? 'Cancel' : 'Scan'}</span>
              </button>
            </div>
          </label>

          {/* Integrated Scanner Drawer */}
          {scanning && (
            <div
              className="pairing-scanner-viewport"
              style={{
                position: 'relative',
                width: '100%',
                borderRadius: '8px',
                overflow: 'hidden',
                background: '#0a0f1d',
                border: '2px solid var(--ink)',
                marginTop: '10px',
                marginBottom: '16px',
                aspectRatio: '16/9',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: 'inset 0 2px 8px rgba(0,0,0,0.4)'
              }}
            >
              <video
                className="pairing-scanner-video"
                ref={videoRef}
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <canvas ref={canvasRef} style={{ display: 'none' }} />

              {/* Viewfinder Reticle Overlay */}
              <div
                style={{
                  position: 'absolute',
                  inset: '16px',
                  border: '2px solid rgba(255, 255, 255, 0.4)',
                  borderRadius: '8px',
                  pointerEvents: 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  padding: '8px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ width: '12px', height: '12px', borderTop: '3px solid var(--lime)', borderLeft: '3px solid var(--lime)' }} />
                  <span style={{ width: '12px', height: '12px', borderTop: '3px solid var(--lime)', borderRight: '3px solid var(--lime)' }} />
                </div>
                <div style={{ alignSelf: 'center', color: '#ffffff', fontSize: '11px', fontWeight: 600, background: 'rgba(0, 0, 0, 0.7)', padding: '4px 10px', borderRadius: '4px', letterSpacing: '0.04em' }}>
                  Hold camera up to screen QR code
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ width: '12px', height: '12px', borderBottom: '3px solid var(--lime)', borderLeft: '3px solid var(--lime)' }} />
                  <span style={{ width: '12px', height: '12px', borderBottom: '3px solid var(--lime)', borderRight: '3px solid var(--lime)' }} />
                </div>
              </div>

              {cameraError && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'rgba(10, 15, 29, 0.95)',
                    padding: '20px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    color: '#f8fafc',
                    zIndex: 2
                  }}
                >
                  <CameraOff size={28} color="#ef4444" style={{ marginBottom: '10px' }} />
                  <div style={{ fontSize: '13px', fontWeight: 700, marginBottom: '6px' }}>
                    Camera Not Available
                  </div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginBottom: '14px', maxWidth: '260px', lineHeight: 1.4 }}>
                    {cameraError}
                  </div>
                  <button
                    type="button"
                    className="wire-button"
                    onClick={stopScanner}
                    style={{ padding: '6px 14px', fontSize: '11px' }}
                  >
                    Enter Code Manually
                  </button>
                </div>
              )}
            </div>
          )}
          {existing && (
            <div role="status">
              <strong>Reconnecting {existing.name}</strong>
              <div>
                {[existing.location, existing.department].filter(Boolean).join(' • ')}. Its settings and assigned
                announcements are kept.
              </div>
            </div>
          )}
          {!existing && (
            <>
          <label>
            DISPLAY NAME
            <input
              className="field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Library Bulletin Board"
            />
          </label>
          <label>
            LOCATION
            <input
              className="field"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Library"
            />
          </label>
          {isDepartmentLocked && departmentOptions.length === 0 && (
            <div className="pairing-error" role="alert">
              No unit assigned — contact a Campus Admin before pairing a display.
            </div>
          )}
          {!isDepartmentLocked && (
            <label>
              UNIT
              <CustomSelect
                className="field"
                value={department}
                onChange={setDepartment}
                ariaLabel="Select unit"
                options={departmentOptions}
              />
            </label>
          )}
          {!isDepartmentLocked && department === 'Custom' && (
            <label>
              CUSTOM UNIT
              <input
                className="field"
                value={customDepartment}
                onChange={(e) => setCustomDepartment(e.target.value)}
                placeholder="e.g. CAIS, Architecture, Science"
              />
            </label>
          )}
            </>
          )}
        </div>

        {error && (
          <div className="pairing-error" role="alert">
            {error}
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="wire-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="wire-button dark" disabled={submitting || paired}>
            {submitting ? 'Connecting...' : paired ? 'Connected' : existing ? 'Reconnect display' : 'Connect display'}
          </button>
        </div>
      </form>
    </div>
  );
}
