import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
      { value: '', label: 'None (staff or faculty)' },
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
      setError('Password doesn’t meet the requirements.');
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
            <h1>{mode === 'login' ? 'Sign in to PASKIL' : 'Create your account'}</h1>
            <p>
              {mode === 'login'
                ? 'Use your WMSU email.'
                : 'A Campus Admin will review your request.'}
            </p>
          </div>


          <div className="auth-form-stack">
            {mode === 'signup' && (
              <div className="auth-grid-3">
                <div className="auth-field-group">
                  <label htmlFor="auth-first-name">First name</label>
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
                  <label htmlFor="auth-middle-name">Middle name <span className="auth-optional">(optional)</span></label>
                  <input
                    id="auth-middle-name"
                    className="field"
                    type="text"
                    value={middleName}
                    onChange={(e) => setMiddleName(e.target.value)}
                    autoComplete="additional-name"
                  />
                </div>
                <div className="auth-field-group">
                  <label htmlFor="auth-last-name">Last name</label>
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
                  <label htmlFor="auth-email">WMSU email</label>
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
                  <label htmlFor="auth-position">Position <span className="auth-optional">(optional)</span></label>
                  <input
                    id="auth-position"
                    className="field"
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="e.g. Unit PIO"
                  />
                </div>
              </div>
            ) : (
              <div className="auth-field-group">
                <label htmlFor="auth-email">WMSU email</label>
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
                  <span className="auth-field-label">Unit / college</span>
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
                  <span className="auth-field-label">Student organization</span>
                  <CustomSelect
                    ariaLabel="Accredited student organization"
                    value={organizationId}
                    options={orgOptions}
                    onChange={setOrganizationId}
                  />
                  <span className="auth-field-hint">
                    Advisers are assigned by admins.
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
                placeholder={mode === 'signup' ? 'Create a password' : ''}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                showRequirements={mode === 'signup'}
                required
              />
            </div>

            {mode === 'signup' && (
              <div className="auth-field-group">
                <label htmlFor="auth-confirm-password">Confirm password</label>
                <PasswordInput
                  id="auth-confirm-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder=""
                  autoComplete="new-password"
                  required
                />
              </div>
            )}

            {successMsg && (
              <div className="auth-alert auth-alert-success" role="status">
                {successMsg}
              </div>
            )}

            {error && (
              <div className="auth-alert auth-alert-error" role="alert">
                {error}
              </div>
            )}

            <button type="submit" className="auth-submit-btn" disabled={submitting}>
              {submitting
                ? mode === 'login' ? 'Signing in…' : 'Submitting…'
                : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </div>

          <div className="auth-card-footer">
            <span>
              {mode === 'login' ? 'Don’t have an account?' : 'Already have an account?'}
            </span>
            <button
              type="button"
              className="auth-switch-link"
              onClick={() => switchMode(mode === 'login' ? 'signup' : 'login')}
            >
              {mode === 'login' ? 'Sign up' : 'Sign in'}
            </button>
          </div>
        </form>
      </main>
    </div>
  );
}
