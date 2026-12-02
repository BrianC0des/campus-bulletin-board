import React, { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import api from '../../services/api.js';
import PasswordInput, { isPasswordStrong } from './PasswordInput.jsx';

export default function ForcePasswordChangeModal() {
  const { user, login, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  if (!user?.must_change_password) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!currentPassword.trim() || !newPassword.trim()) {
      setError('Please enter your temporary password and a new password.');
      return;
    }
    if (!isPasswordStrong(newPassword)) {
      setError('New password must meet all strength requirements.');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setError('New password and confirmation do not match.');
      return;
    }
    try {
      setSaving(true);
      setError('');
      const res = await api.post('/auth/change-password', {
        current_password: currentPassword.trim(),
        new_password: newPassword.trim(),
        confirm_password: confirmPassword.trim(),
      });
      if (res?.user) {
        login(res.user);
      }
    } catch (err) {
      setError(err.message || 'Could not update password.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="force-pw-title">
      <div className="modal-card sketch-box" style={{ maxWidth: 480, width: '92%' }}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">SECURITY CHECK</span>
            <h3 id="force-pw-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <KeyRound size={18} /> Change your temporary password
            </h3>
          </div>
        </div>
        <p style={{ fontSize: 13, color: '#475569', marginTop: 4, marginBottom: 14 }}>
          Your account was created by an administrator. Please set a new personal password before accessing PASKIL.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <label>
            <span className="field-caption">TEMPORARY / CURRENT PASSWORD</span>
            <PasswordInput
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter temporary password"
              autoComplete="current-password"
              required
              disabled={saving}
            />
          </label>

          <label>
            <span className="field-caption">NEW PASSWORD</span>
            <PasswordInput
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Create a strong password"
              autoComplete="new-password"
              showRequirements
              required
              disabled={saving}
            />
          </label>

          <label>
            <span className="field-caption">CONFIRM NEW PASSWORD</span>
            <PasswordInput
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              autoComplete="new-password"
              required
              disabled={saving}
            />
          </label>

          {error && (
            <div className="pairing-error" role="alert">
              {error}
            </div>
          )}

          <div className="modal-actions" style={{ justifyContent: 'space-between', marginTop: 6 }}>
            <button type="button" className="wire-button" onClick={logout} disabled={saving}>
              Log out
            </button>
            <button type="submit" className="wire-button dark" disabled={saving}>
              {saving ? 'Updating...' : 'Update Password & Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
