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

  const isLeadAdmin = user?.role === 'lead_admin';
  const assignedColleges = useMemo(() => {
    if (isLeadAdmin) return [];
    const raw = Array.isArray(user?.allowed_colleges) && user.allowed_colleges.length > 0
      ? user.allowed_colleges
      : (user?.college ? [user.college] : []);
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
  onCloseRef.current = onClose;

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
    if (isDepartmentLocked && departmentOptions.length === 0) {
      setError('No unit assigned — contact a Campus Admin.');
      return;
    }
    if (department === 'Custom' && !customDepartment.trim()) {
      setError('Please enter a custom unit name.');
      return;
    }
    const resolvedDepartment =
      department === 'Custom' ? customDepartment.trim() : department;

    if (!pairingCode.trim() || !name.trim() || !location.trim()) {
      setError('Please enter pairing code, display name, and location.');
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      await api.post('/pairing/pair', {
        code: pairingCode.trim().toUpperCase(),
        name: name.trim(),
        location: location.trim(),
        department: resolvedDepartment,
      });
      setPaired(true);
      setTimeout(() => {
        onPaired({
          name: name.trim(),
          location: location.trim(),
          department: resolvedDepartment,
          pairing_code: pairingCode.trim().toUpperCase(),
        });
      }, 900);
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <span>PAIRING CODE</span>
              <button
                type="button"
                className="wire-button"
                onClick={scanning ? stopScanner : startScanner}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '3px 8px',
                  fontSize: '11px',
                  lineHeight: '1.2',
                  cursor: 'pointer',
                  background: scanning ? 'rgba(239, 68, 68, 0.15)' : 'rgba(226, 248, 75, 0.15)',
                  color: scanning ? '#ef4444' : 'var(--ink)',
                  borderColor: scanning ? '#ef4444' : 'var(--line)',
                  borderRadius: '6px'
                }}
              >
                <Camera size={13} />
                {scanning ? 'Cancel Scan' : 'Scan TV QR'}
              </button>
            </div>
            <input
              className="field"
              value={pairingCode}
              onChange={(e) => setPairingCode(e.target.value.toUpperCase())}
              placeholder="7K4P-92QM"
            />
          </label>

          {/* Live In-Modal QR Camera Scanner Viewfinder */}
          {scanning && (
            <div
              style={{
                position: 'relative',
                width: '100%',
                borderRadius: '12px',
                overflow: 'hidden',
                background: '#0b1120',
                border: '2px solid var(--lime)',
                marginTop: '4px',
                marginBottom: '10px',
                aspectRatio: '16/9',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}
            >
              <video
                ref={videoRef}
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
              <canvas ref={canvasRef} style={{ display: 'none' }} />

              {/* Scanning Reticle Frame */}
              <div
                style={{
                  position: 'absolute',
                  inset: '16px',
                  border: '2px dashed rgba(226, 248, 75, 0.8)',
                  borderRadius: '12px',
                  pointerEvents: 'none',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'center',
                  paddingBottom: '8px'
                }}
              >
                <div
                  style={{
                    color: '#ffffff',
                    fontSize: '11px',
                    fontWeight: 600,
                    background: 'rgba(0, 0, 0, 0.65)',
                    padding: '3px 8px',
                    borderRadius: '4px',
                    backdropFilter: 'blur(4px)'
                  }}
                >
                  Align TV QR code inside frame
                </div>
              </div>

              {cameraError && (
                <div
                  style={{
                    position: 'absolute',
                    inset: 0,
                    background: 'rgba(11, 17, 32, 0.95)',
                    padding: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    color: '#f8fafc',
                    zIndex: 2
                  }}
                >
                  <CameraOff size={26} color="#ef4444" style={{ marginBottom: '8px' }} />
                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '4px' }}>
                    Camera Access Unavailable
                  </div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginBottom: '12px', maxWidth: '240px', lineHeight: 1.4 }}>
                    {cameraError}
                  </div>
                  <button
                    type="button"
                    className="wire-button"
                    onClick={stopScanner}
                    style={{ padding: '4px 10px', fontSize: '11px' }}
                  >
                    Enter Code Manually
                  </button>
                </div>
              )}
            </div>
          )}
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
        </div>

        {error && (
          <div className="pairing-error" role="alert">
            {error}
          </div>
        )}

        {paired && (
          <div className="pairing-success" role="status">
            <strong>
              <svg className="button-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m4 10.5 3.5 3.5L16 5.5" />
              </svg>
              DISPLAY CONNECTED
            </strong>
            <span>{name}</span>
            <span>{location}</span>
            <span>{department === 'Custom' ? customDepartment : department}</span>
          </div>
        )}

        <div className="modal-actions">
          <button type="button" className="wire-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="wire-button dark" disabled={submitting || paired}>
            {submitting ? 'Connecting...' : paired ? 'Connected' : 'Connect display'}
          </button>
        </div>
      </form>
    </div>
  );
}
