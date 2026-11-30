import React, { useState, useEffect, useCallback } from 'react';
import { Mail, X, RefreshCw, Trash2, CheckCircle2, XCircle, ExternalLink, ChevronDown, ChevronUp } from 'lucide-react';
import api from '../../services/api.js';

export default function DevMailboxDrawer() {
  const [open, setOpen] = useState(false);
  const [emails, setEmails] = useState([]);
  const [loading, setLoading] = useState(false);
  const [actionLoading, setActionLoading] = useState({});
  const [actionSuccess, setActionSuccess] = useState({});
  const [expandedId, setExpandedId] = useState(null);

  const fetchMailbox = useCallback(async () => {
    try {
      setLoading(true);
      const res = await api.get('/dev/mailbox');
      setEmails(res.data?.emails || []);
    } catch {
      // Ignore network errors in demo drawer
    } finally {
      setLoading(false);
    }
  }, []);

  const handleClearMailbox = async () => {
    try {
      await api.delete('/dev/mailbox');
      setEmails([]);
      setActionSuccess({});
    } catch {
      // Ignore
    }
  };

  useEffect(() => {
    fetchMailbox();
    const interval = setInterval(fetchMailbox, 8000);
    return () => clearInterval(interval);
  }, [fetchMailbox]);

  const extractToken = (url) => {
    if (!url) return '';
    const match = url.match(/[?&]token=([^&]+)/);
    return match ? match[1] : '';
  };

  const executeAction = async (msgId, actionUrl, actionType) => {
    const token = extractToken(actionUrl);
    if (!token) return;

    setActionLoading((prev) => ({ ...prev, [msgId]: actionType }));
    try {
      const res = await api.post('/announcements/action', { token, format: 'json' });
      setActionSuccess((prev) => ({
        ...prev,
        [msgId]: {
          type: actionType,
          message: res.data?.message || (actionType === 'approve' ? 'Notice Approved & Broadcast Live' : 'Notice Rejected'),
        },
      }));
      await fetchMailbox();
    } catch (err) {
      setActionSuccess((prev) => ({
        ...prev,
        [msgId]: {
          type: 'error',
          message: err.response?.data?.error || err.message || 'Action failed',
        },
      }));
    } finally {
      setActionLoading((prev) => ({ ...prev, [msgId]: null }));
    }
  };

  return (
    <>
      {/* Floating Trigger Pill */}
      <button
        type="button"
        className="dev-mailbox-trigger"
        onClick={() => setOpen(true)}
        title="Open Faculty Adviser Demo Mailbox"
        aria-label="Faculty Adviser Demo Mailbox"
      >
        <Mail size={15} />
        <span>Faculty Inbox</span>
        {emails.length > 0 && <span className="dev-mailbox-counter">{emails.length}</span>}
      </button>

      {/* Slide-out Drawer Wash & Panel */}
      {open && (
        <div className="dev-mailbox-wash" onClick={() => setOpen(false)}>
          <aside className="dev-mailbox-drawer" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Faculty Adviser Demo Mailbox">
            <div className="dev-mailbox-header">
              <div>
                <div className="eyebrow" style={{ color: 'var(--lime, #c9f23a)' }}>DEV TESTING SIMULATOR</div>
                <h3>Faculty Adviser Mailbox</h3>
                <p>Captures 1-click token endorsement emails dispatched to student org advisers.</p>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="icon-action-btn"
                  onClick={fetchMailbox}
                  disabled={loading}
                  title="Refresh Mailbox"
                >
                  <RefreshCw size={14} className={loading ? 'spin' : ''} />
                </button>
                {emails.length > 0 && (
                  <button
                    type="button"
                    className="icon-action-btn danger"
                    onClick={handleClearMailbox}
                    title="Clear Mailbox"
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="icon-action-btn"
                  onClick={() => setOpen(false)}
                  title="Close Drawer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="dev-mailbox-body">
              {emails.length === 0 ? (
                <div className="dev-mailbox-empty">
                  <Mail size={36} strokeWidth={1.5} style={{ opacity: 0.4, marginBottom: 12 }} />
                  <strong>No Endorsement Emails Yet</strong>
                  <p>When a student officer submits an announcement for their student organization, the faculty adviser's action email will appear here with 1-click buttons.</p>
                </div>
              ) : (
                <div className="dev-mailbox-list">
                  {emails.map((msg) => {
                    const result = actionSuccess[msg.id];
                    const isBusy = actionLoading[msg.id];
                    const isExpanded = expandedId === msg.id;

                    return (
                      <div key={msg.id} className="dev-mail-card">
                        <div className="dev-mail-meta">
                          <span className="dev-mail-to">To: {msg.to}</span>
                          <span className="dev-mail-time">
                            {new Date(msg.sent_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>

                        <div className="dev-mail-subject">{msg.subject}</div>

                        {result ? (
                          <div className={`dev-mail-result ${result.type === 'error' ? 'error' : result.type === 'approve' ? 'approved' : 'rejected'}`}>
                            {result.type === 'approve' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                            <span>{result.message}</span>
                          </div>
                        ) : (
                          <div className="dev-mail-actions">
                            <button
                              type="button"
                              className="dev-mail-btn approve"
                              disabled={Boolean(isBusy)}
                              onClick={() => executeAction(msg.id, msg.approveUrl, 'approve')}
                            >
                              {isBusy === 'approve' ? 'Approving...' : '✅ 1-Click Approve'}
                            </button>
                            <button
                              type="button"
                              className="dev-mail-btn reject"
                              disabled={Boolean(isBusy)}
                              onClick={() => executeAction(msg.id, msg.rejectUrl, 'reject')}
                            >
                              {isBusy === 'reject' ? 'Rejecting...' : '🛑 1-Click Reject'}
                            </button>
                            <button
                              type="button"
                              className="dev-mail-btn outline"
                              onClick={() => setExpandedId(isExpanded ? null : msg.id)}
                            >
                              {isExpanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                              <span>{isExpanded ? 'Hide Flyer' : 'Preview Flyer'}</span>
                            </button>
                          </div>
                        )}

                        {isExpanded && (
                          <div className="dev-mail-preview-pane">
                            <iframe
                              srcDoc={msg.html}
                              title={`Preview ${msg.id}`}
                              className="dev-mail-iframe"
                              sandbox="allow-same-origin allow-popups"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
