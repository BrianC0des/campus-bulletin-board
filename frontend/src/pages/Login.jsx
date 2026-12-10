import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import api from '../services/api.js';
import PaskilLogo from '../components/common/PaskilLogo.jsx';
import PasswordInput, { isPasswordStrong } from '../components/common/PasswordInput.jsx';
import CustomSelect from '../components/common/CustomSelect.jsx';
import { useColleges } from '../utils/colleges.js';
import heroCampusBg from '../assets/hero-campus.jpg';
import '../styles/pages/auth.css';

export default function Login() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { login } = useAuth();

  const mode = searchParams.get('mode') === 'signup' ? 'signup' : 'login';
  const [email, setEmail] = useState(
    mode === 'login' && import.meta.env.DEV ? 'admin@wmsu.edu.ph' : ''
  );
  const [password, setPassword] = useState(
    mode === 'login' && import.meta.env.DEV ? 'admin123' : ''
  );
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

  const switchMode = (nextMode) => {
    setError('');
    setSuccessMsg('');
    if (nextMode === 'signup') {
      setEmail('');
      setPassword('');
      setConfirmPassword('');
      setSearchParams({ mode: 'signup' }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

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
      setEmail('');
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
    <div className="auth-page">
      <div
        className="auth-bg"
        style={{ backgroundImage: `url(${heroCampusBg})` }}
        aria-hidden="true"
      />
      <div className="auth-scrim" aria-hidden="true" />

      <header className="auth-topbar">
        <div className="auth-topbar-inner">
          <Link to="/" className="auth-brand" aria-label="PASKIL Home">
            <PaskilLogo tagline={false} />
          </Link>
          <Link to="/" className="auth-back-link">
            <ArrowLeft size={14} aria-hidden="true" />
            Back to home
          </Link>
        </div>
      </header>

      <main className="auth-main">
        <form
          className={`auth-card ${mode === 'signup' ? 'is-signup' : ''}`}
          onSubmit={mode === 'login' ? handleLogin : handleRegister}
        >
          <div className="auth-card-header">
            <span className="auth-card-kicker">
              {mode === 'login' ? 'PASKIL Control Room' : 'Institutional Account Request'}
            </span>
            <h1>{mode === 'login' ? 'Sign in' : 'Create an account'}</h1>
            <p>
              {mode === 'login'
                ? 'Use your authorized institutional credentials to access PASKIL.'
                : 'Submit your details for Campus Admin review and approval.'}
            </p>
          </div>

          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              className={mode === 'login' ? 'active' : ''}
              onClick={() => switchMode('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={mode === 'signup' ? 'active' : ''}
              onClick={() => switchMode('signup')}
            >
              Sign Up
            </button>
          </div>

          <div className="auth-form-stack">
            {mode === 'signup' && (
              <div className="auth-grid-3">
                <div className="auth-field-group">
                  <label htmlFor="auth-first-name">First Name</label>
                  <input
                    id="auth-first-name"
                    className="field"
                    type="text"
                    value={firstName}
                    onChange={(e) => setFirstName(e.target.value)}
                    placeholder="Juan"
                    autoComplete="given-name"
                    required
                  />
                </div>
                <div className="auth-field-group">
                  <label htmlFor="auth-middle-name">Middle Name</label>
                  <input
                    id="auth-middle-name"
                    className="field"
                    type="text"
                    value={middleName}
                    onChange={(e) => setMiddleName(e.target.value)}
                    placeholder="Optional"
                    autoComplete="additional-name"
                  />
                </div>
                <div className="auth-field-group">
                  <label htmlFor="auth-last-name">Last Name</label>
                  <input
                    id="auth-last-name"
                    className="field"
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Dela Cruz"
                    autoComplete="family-name"
                    required
                  />
                </div>
              </div>
            )}

            {mode === 'signup' ? (
              <div className="auth-grid-2">
                <div className="auth-field-group">
                  <label htmlFor="auth-email">Campus Email</label>
                  <input
                    id="auth-email"
                    className="field"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@wmsu.edu.ph"
                    autoComplete="email"
                    required
                  />
                </div>
                <div className="auth-field-group">
                  <label htmlFor="auth-position">Position / Role Title</label>
                  <input
                    id="auth-position"
                    className="field"
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="e.g. Unit PIO / Staff"
                  />
                </div>
              </div>
            ) : (
              <div className="auth-field-group">
                <label htmlFor="auth-email">Campus Email</label>
                <input
                  id="auth-email"
                  className="field"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@wmsu.edu.ph"
                  autoComplete="email"
                  required
                />
              </div>
            )}

            {mode === 'signup' && (
              <div className="auth-grid-2">
                <div className="auth-field-group">
                  <span className="auth-field-label">Unit / College</span>
                  <CustomSelect
                    ariaLabel="Unit or College"
                    value={scopeCode}
                    options={unitOptions}
                    onChange={(val) => {
                      setScopeCode(val);
                      setOrganizationId('');
                    }}
                  />
                </div>
                <div className="auth-field-group">
                  <span className="auth-field-label">Accredited Student Org</span>
                  <CustomSelect
                    ariaLabel="Accredited student organization"
                    value={organizationId}
                    options={orgOptions}
                    onChange={setOrganizationId}
                  />
                  <span className="auth-field-hint">
                    Faculty advisers are verified and assigned by admins.
                  </span>
                </div>
              </div>
            )}

            <div className="auth-field-group">
              <label htmlFor="auth-password">Password</label>
              <PasswordInput
                id="auth-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Create a strong password' : 'Enter your password'}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                showRequirements={mode === 'signup'}
                required
              />
            </div>

            {mode === 'signup' && (
              <div className="auth-field-group">
                <label htmlFor="auth-confirm-password">Confirm Password</label>
                <PasswordInput
                  id="auth-confirm-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  autoComplete="new-password"
                  required
                />
              </div>
            )}

            {successMsg && (
              <div className="auth-alert auth-alert-success" role="status">
                <strong>Request Submitted</strong>
                <span>{successMsg}</span>
              </div>
            )}

            {error && (
              <div className="auth-alert auth-alert-error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="auth-submit-btn" disabled={submitting}>
              <span>
                {submitting
                  ? mode === 'login' ? 'Signing in...' : 'Submitting request...'
                  : mode === 'login' ? 'Sign In' : 'Submit Sign Up Request'}
              </span>
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>

          <div className="auth-card-footer">
            <span>
              {mode === 'login'
                ? 'Need an institutional account?'
                : 'Already have an approved account?'}
            </span>
            <button
              type="button"
              className="auth-switch-link"
              onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
            >
              {mode === 'login' ? 'Sign up' : 'Sign in instead'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
