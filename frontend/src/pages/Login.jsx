import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../services/api.js';
import PaskilLogo from '../components/common/PaskilLogo.jsx';
import PasswordInput, { isPasswordStrong } from '../components/common/PasswordInput.jsx';
import CustomSelect from '../components/common/CustomSelect.jsx';
import { useColleges } from '../utils/colleges.js';

export default function Login() {
  const navigate = useNavigate();
  const { login } = useAuth();

  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState(import.meta.env.DEV ? 'admin@wmsu.edu.ph' : '');
  const [password, setPassword] = useState(import.meta.env.DEV ? 'admin123' : '');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [firstName, setFirstName] = useState('');
  const [middleName, setMiddleName] = useState('');
  const [lastName, setLastName] = useState('');
  const [position, setPosition] = useState('');
  const [scopeCode, setScopeCode] = useState('CCS');
  const [organizationId, setOrganizationId] = useState('');
  const [publicOrgs, setPublicOrgs] = useState([]);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { getOptions: getCollegeOptions } = useColleges();
  const unitOptions = useMemo(
    () => getCollegeOptions({ includeCampusWide: false }),
    [getCollegeOptions]
  );

  useEffect(() => {
    if (mode !== 'signup') return;
    let cancelled = false;
    api.get('/organizations/public')
      .then((res) => {
        if (!cancelled && Array.isArray(res?.organizations)) {
          setPublicOrgs(res.organizations);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [mode]);

  const orgOptions = useMemo(() => {
    const filtered = scopeCode && scopeCode !== 'Campus-Wide' && scopeCode !== 'ALL'
      ? publicOrgs.filter((o) => o.scope_code === scopeCode)
      : publicOrgs;
    return [
      { value: '', label: 'None / Staff or Faculty Account' },
      ...filtered.map((o) => ({ value: o.id, label: `${o.name} (${o.code})` })),
    ];
  }, [publicOrgs, scopeCode]);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) {
      setError('Please enter both email and password.');
      return;
    }

    try {
      setSubmitting(true);
      setError('');
      setSuccessMsg('');
      const response = await api.post('/auth/login', {
        email: email.trim(),
        password: password.trim(),
      });

      if (response?.user) {
        login(response.user);
        navigate('/dashboard');
      } else {
        setError('Login failed. Please verify your credentials.');
      }
    } catch (err) {
      setError(err.message || 'Invalid email or password.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    const combinedName = [firstName, middleName, lastName].map((s) => s.trim()).filter(Boolean).join(' ');
    if (!firstName.trim() || !lastName.trim() || !email.trim() || !password.trim()) {
      setError('First name, last name, institutional email, and password are required.');
      return;
    }
    if (!isPasswordStrong(password)) {
      setError('Password must be 8+ characters with uppercase, lowercase, number, and symbol.');
      return;
    }
    if (password.trim() !== confirmPassword.trim()) {
      setError('Passwords do not match.');
      return;
    }
    try {
      setSubmitting(true);
      setError('');
      setSuccessMsg('');
      const res = await api.post('/auth/register', {
        full_name: combinedName,
        email: email.trim(),
        password: password.trim(),
        confirm_password: confirmPassword.trim(),
        scope_code: scopeCode,
        organization_id: organizationId || undefined,
        position: position.trim() || 'Staff',
      });
      setSuccessMsg(
        res?.message || 'Account request submitted. A Campus Admin will review and approve your access.'
      );
      setFirstName('');
      setMiddleName('');
      setLastName('');
      setPassword('');
      setConfirmPassword('');
      setOrganizationId('');
      setPosition('');
    } catch (err) {
      setError(err.message || 'Could not submit registration request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page" style={{ minHeight: '100vh' }}>
      <div className="login-title">
        <PaskilLogo tagline={false} className="login-brand" />
        <h1>
          Make campus
          <br />
          <em>impossible to miss.</em>
        </h1>
        <p>One control room for every screen, story, and student moment.</p>
      </div>

      <form className="sketch-box login-box" onSubmit={mode === 'login' ? handleLogin : handleRegister}>
        <div className="login-box-heading">
          <span>{mode === 'login' ? 'SECURE ACCESS' : 'ADMIN REGISTRATION'}</span>
          <strong>{mode === 'login' ? '01' : '02'}</strong>
        </div>
        <h2>{mode === 'login' ? 'Welcome back' : 'Request access'}</h2>

        <div className="auth-mode-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => {
              setMode('login');
              setError('');
              setSuccessMsg('');
            }}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            className={mode === 'signup' ? 'active' : ''}
            onClick={() => {
              setMode('signup');
              setError('');
              setSuccessMsg('');
              setEmail('');
              setPassword('');
            }}
          >
            Sign Up
          </button>
        </div>

        {mode === 'signup' && (
          <>
            <div className="composite-name-fields">
              <label>
                FIRST NAME
                <input
                  className="field"
                  type="text"
                  value={firstName}
                  onChange={(e) => setFirstName(e.target.value)}
                  placeholder="Juan"
                  required
                />
              </label>
              <label>
                MIDDLE NAME
                <input
                  className="field"
                  type="text"
                  value={middleName}
                  onChange={(e) => setMiddleName(e.target.value)}
                  placeholder="Optional"
                />
              </label>
              <label>
                LAST NAME
                <input
                  className="field"
                  type="text"
                  value={lastName}
                  onChange={(e) => setLastName(e.target.value)}
                  placeholder="Dela Cruz"
                  required
                />
              </label>
            </div>

            <label>
              POSITION / ROLE TITLE
              <input
                className="field"
                type="text"
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="e.g. Unit PIO / Staff"
              />
            </label>
          </>
        )}

        <label>
          CAMPUS EMAIL
          <input
            className="field"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="name@wmsu.edu.ph"
            required
          />
        </label>

        <label>
          PASSWORD
          <PasswordInput
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'signup' ? 'Create a strong password' : 'Enter your password'}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            showRequirements={mode === 'signup'}
            required
          />
        </label>

        {mode === 'signup' && (
          <>
            <label>
              CONFIRM PASSWORD
              <PasswordInput
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                autoComplete="new-password"
                required
              />
            </label>

            <label>
              UNIT / COLLEGE
              <CustomSelect
                ariaLabel="Unit or College"
                value={scopeCode}
                options={unitOptions}
                onChange={(val) => {
                  setScopeCode(val);
                  setOrganizationId('');
                }}
              />
            </label>

            <label>
              ACCREDITED STUDENT ORGANIZATION (IF APPLICABLE)
              <CustomSelect
                ariaLabel="Accredited student organization"
                value={organizationId}
                options={orgOptions}
                onChange={setOrganizationId}
              />
              <small style={{ display: 'block', marginTop: 4, fontSize: 11, color: '#64748b' }}>
                Faculty advisers are verified and assigned by administrators.
              </small>
            </label>
          </>
        )}

        {successMsg && (
          <div className="pairing-success" role="status" style={{ gridTemplateColumns: '1fr', marginBottom: 12 }}>
            <strong>Request Submitted</strong>
            <span>{successMsg}</span>
          </div>
        )}

        <div
          className="error-placeholder"
          role={error ? 'alert' : undefined}
          style={error ? { color: '#b91c1c', borderColor: '#b91c1c', background: '#fef2f2' } : undefined}
        >
          {error || (mode === 'login' ? 'Authorized accounts only' : 'Campus Admin approval required before login')}
        </div>

        <button type="submit" className="wire-button dark" disabled={submitting}>
          {submitting
            ? mode === 'login' ? 'Entering control room...' : 'Submitting request...'
            : mode === 'login' ? 'Enter control room' : 'Submit sign up request'}{' '}
          <span>→</span>
        </button>
      </form>

      <span className="corner-note">CAMPUS DIGITAL SIGNAGE CONTROL ROOM</span>
    </div>
  );
}
