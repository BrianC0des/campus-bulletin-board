import React, { useEffect, useMemo, useState } from 'react';
import ConfirmModal from '../common/ConfirmModal.jsx';
import CustomSelect from '../common/CustomSelect.jsx';
import { getCollegeOptions } from '../../utils/colleges.js';
import api from '../../services/api.js';

const isCampusWideValue = (value) => ['', 'ALL', 'CAMPUS-WIDE'].includes(String(value ?? '').trim().toUpperCase());

// Lets an author ask another unit's moderators to air an approved announcement on that unit's displays.
export default function CrossUnitRequestModal({ announcement, onClose, onSubmitted }) {
  const [selectedTarget, setSelectedTarget] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const homeScope = String(announcement?.target_college || announcement?.target_scope || '').trim().toUpperCase();

  const options = useMemo(
    () =>
      getCollegeOptions({ includeCampusWide: true }).filter((opt) => {
        const value = String(opt.value).trim().toUpperCase();
        if (isCampusWideValue(value) && isCampusWideValue(homeScope)) return false;
        return value !== homeScope;
      }),
    [homeScope]
  );

  const target = selectedTarget || options[0]?.value || '';

  useEffect(() => {
    setSelectedTarget('');
    setError('');
  }, [announcement?.id]);

  const handleClose = () => {
    setSelectedTarget('');
    setError('');
    onClose?.();
  };

  const handleConfirm = async () => {
    if (!target) {
      setError('Choose a unit to send this request to.');
      return;
    }
    try {
      setSubmitting(true);
      setError('');
      await api.post(`/announcements/${announcement.id}/publish-requests`, { target_scope: target });
      setSelectedTarget('');
      onSubmitted?.(announcement, target);
    } catch (err) {
      setError(err.message || 'Could not send the request.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ConfirmModal
      open={Boolean(announcement)}
      eyebrow="CROSS-UNIT PUBLISHING"
      title={`Request to publish "${announcement?.title || ''}" in another unit`}
      description="Moderators of the unit you choose will review the request. If approved, the notice is added to that unit's displays."
      confirmLabel={submitting ? 'Sending...' : 'Send request'}
      onCancel={handleClose}
      onConfirm={handleConfirm}
    >
      <div className="cross-unit-field">
        <label htmlFor="cross-unit-target">Target unit</label>
        <CustomSelect
          id="cross-unit-target"
          ariaLabel="Target unit"
          value={target}
          options={options}
          disabled={submitting}
          onChange={(val) => {
            setSelectedTarget(val);
            setError('');
          }}
        />
        {error && (
          <div className="pairing-error" role="alert">
            {error}
          </div>
        )}
      </div>
    </ConfirmModal>
  );
}
