import React, { useCallback, useEffect, useState } from 'react';
import api from '../../services/api.js';
import { formatCollegeLabel } from '../../utils/colleges.js';
import './PublishRequestsPanel.css';

const STATUS_TEXT = { pending: 'Pending', approved: 'Approved', declined: 'Declined' };

function RequestRow({ request, direction, busyId, onReview }) {
  const target = formatCollegeLabel(request.target_scope);
  const home = formatCollegeLabel(request.home_scope);
  const isPending = request.status === 'pending';
  return (
    <li className="publish-request-row">
      <div className="publish-request-main">
        <strong>{request.announcement_title}</strong>
        <span className="publish-request-meta">
          {direction === 'incoming'
            ? `From ${home}${request.requested_by_name ? ` · ${request.requested_by_name}` : ''}`
            : `To ${target}`}
        </span>
        {request.review_note && <span className="publish-request-meta">Note: {request.review_note}</span>}
      </div>
      <span className={`publish-request-status is-${request.status}`}>{STATUS_TEXT[request.status] || request.status}</span>
      {direction === 'incoming' && isPending && (
        <span className="publish-request-actions">
          <button
            type="button"
            className="wire-button dark"
            disabled={busyId === request.id}
            onClick={() => onReview(request, 'approve')}
          >
            Approve
          </button>
          <button
            type="button"
            className="wire-button"
            disabled={busyId === request.id}
            onClick={() => onReview(request, 'reject')}
          >
            Decline
          </button>
        </span>
      )}
    </li>
  );
}

async function fetchPublishRequests() {
  try {
    const res = await api.get('/announcements/publish-requests');
    return {
      incoming: Array.isArray(res?.incoming) ? res.incoming : [],
      outgoing: Array.isArray(res?.outgoing) ? res.outgoing : [],
    };
  } catch {
    // Panel is supplementary; stay hidden when the endpoint is unreachable
    return { incoming: [], outgoing: [] };
  }
}

// Cross-unit publish requests: moderators see requests addressed to their unit, authors see the ones they filed.
export default function PublishRequestsPanel({ refreshKey = 0, onChanged }) {
  const [data, setData] = useState({ incoming: [], outgoing: [] });
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setData(await fetchPublishRequests());
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchPublishRequests().then((next) => {
      if (!cancelled) setData(next);
    });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const handleReview = async (request, action) => {
    try {
      setBusyId(request.id);
      setError('');
      await api.patch(`/announcements/publish-requests/${request.id}/${action}`);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.message || 'Could not update the request.');
    } finally {
      setBusyId(null);
    }
  };

  const pendingIncoming = data.incoming.filter((r) => r.status === 'pending');
  const recentIncoming = data.incoming.filter((r) => r.status !== 'pending').slice(0, 3);
  const outgoing = data.outgoing.slice(0, 5);

  if (pendingIncoming.length === 0 && recentIncoming.length === 0 && outgoing.length === 0) return null;

  return (
    <section className="sketch-box publish-requests" aria-label="Cross-unit publish requests">
      {error && (
        <div className="pairing-error" role="alert">
          {error}
        </div>
      )}
      {(pendingIncoming.length > 0 || recentIncoming.length > 0) && (
        <div className="publish-requests-group">
          <div className="eyebrow">REQUESTS TO YOUR UNIT</div>
          <ul>
            {[...pendingIncoming, ...recentIncoming].map((r) => (
              <RequestRow key={r.id} request={r} direction="incoming" busyId={busyId} onReview={handleReview} />
            ))}
          </ul>
        </div>
      )}
      {outgoing.length > 0 && (
        <div className="publish-requests-group">
          <div className="eyebrow">YOUR REQUESTS TO OTHER UNITS</div>
          <ul>
            {outgoing.map((r) => (
              <RequestRow key={r.id} request={r} direction="outgoing" busyId={busyId} onReview={handleReview} />
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
