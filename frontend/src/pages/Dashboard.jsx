import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Monitor,
  Clock,
  AlertCircle,
  Megaphone,
  CheckCircle2,
  Users,
  Radio,
  ArrowUpRight,
  ListChecks,
  Search,
  Bell,
  ChevronDown,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import api from '../services/api.js';
import { STATUS_LABELS, getStatusKey } from '../utils/announcementStatus.js';

export default function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [announcements, setAnnouncements] = useState([]);
  const [displays, setDisplays] = useState([]);
  const [apiOffline, setApiOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [quickSearch, setQuickSearch] = useState('');

  const isLeadAdmin = Boolean(user?.can_manage_users && user?.scope_code === 'ALL');
  const canSeeContent = Boolean(user?.can_submit || user?.can_publish || isLeadAdmin);
  const canSeeDisplays = Boolean(user?.can_manage_displays || isLeadAdmin);
  const canSeeUsers = Boolean(user?.can_manage_users);

  useEffect(() => {
    const tasks = [];
    if (canSeeContent) tasks.push(api.get('/announcements').then((r) => ({ key: 'ann', val: r })));
    if (canSeeDisplays) tasks.push(api.get('/displays').then((r) => ({ key: 'disp', val: r })));
    if (tasks.length === 0) {
      setLoading(false);
      return;
    }

    Promise.allSettled(tasks)
      .then((results) => {
        let anyFailed = false;
        results.forEach((res) => {
          if (res.status === 'fulfilled') {
            if (res.value.key === 'ann') {
              setAnnouncements(Array.isArray(res.value.val?.announcements) ? res.value.val.announcements : []);
            } else if (res.value.key === 'disp') {
              setDisplays(Array.isArray(res.value.val?.displays) ? res.value.val.displays : []);
            }
          } else {
            anyFailed = true;
          }
        });
        setApiOffline(anyFailed);
      })
      .catch(() => {
        setApiOffline(true);
      })
      .finally(() => setLoading(false));
  }, [canSeeContent, canSeeDisplays]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const firstName = (user?.full_name || user?.name || user?.email?.split('@')[0] || 'Admin').split(' ')[0];

  const activeCount = announcements.filter(
    (a) => a.status === 'active' && (a.assigned_displays?.length > 0)
  ).length;
  const scheduledCount = announcements.filter((a) => a.status === 'scheduled').length;
  const pendingApprovalCount = announcements.filter((a) => getStatusKey(a) === 'pending').length;
  const draftCount = announcements.filter((a) => getStatusKey(a) === 'draft').length;
  const unassignedCount = announcements.filter(
    (a) => !['pending', 'draft', 'expired'].includes(getStatusKey(a)) && !(a.assigned_displays?.length > 0)
  ).length;

  const reviewItems = announcements.filter(
    (a) => ['pending', 'draft', 'expired'].includes(getStatusKey(a)) || !(a.assigned_displays?.length > 0)
  );
  const pairedDisplays = displays.filter((d) => d.is_paired);
  const onlineCount = pairedDisplays.filter((d) => d.is_online).length;
  const offlineCount = Math.max(0, pairedDisplays.length - onlineCount);
  const onlinePct = pairedDisplays.length > 0
    ? Math.round((onlineCount / pairedDisplays.length) * 100)
    : 0;

  const pad = (n) => (loading ? '--' : String(n).padStart(2, '0'));
  const recent = announcements.slice(0, 5);
  const displayName = user?.full_name || user?.name || user?.email?.split('@')[0] || 'Admin';
  const userInitials = displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .substring(0, 2)
    .toUpperCase();

  const handleQuickSearch = (e) => {
    e.preventDefault();
    const q = quickSearch.trim();
    if (!q) return;
    navigate(canSeeContent ? `/announcements?search=${encodeURIComponent(q)}` : `/displays`);
  };

  return (
    <div className="dashboard-dark">
      {/* In-panel top header (left: profile, right: search + notifications) */}
      <div className="dash-panel-header">
        <button
          type="button"
          className="dash-profile-trigger"
          onClick={() => navigate('/settings')}
          title="Account & Settings"
        >
          <span className="dash-profile-avatar">{userInitials}</span>
          <span className="dash-profile-meta">
            <strong>{displayName}</strong>
            <small>{user?.email || 'admin@wmsu.edu.ph'}</small>
          </span>
          <ChevronDown size={15} className="dash-profile-chevron" />
        </button>

        <div className="dash-panel-tools">
          <form className="dash-search-box" onSubmit={handleQuickSearch}>
            <Search size={14} />
            <input
              type="search"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Search notices or screens..."
              aria-label="Search notices or screens"
            />
          </form>
          <button
            type="button"
            className="dash-bell-btn"
            onClick={() => navigate(canSeeContent ? '/announcements' : canSeeUsers ? '/users' : '/settings')}
            aria-label={`Notifications (${reviewItems.length} needing attention)`}
            title="View items needing attention"
          >
            <Bell size={16} />
            {reviewItems.length > 0 && <span className="dash-bell-dot" />}
          </button>
        </div>
      </div>

      {apiOffline && (
        <div className="offline-banner" role="status">
          <AlertCircle size={15} />
          <span>Backend unreachable — showing cached preview data. Changes will not persist until reconnected.</span>
        </div>
      )}

      <div className="page-heading">
        <div>
          <div className="eyebrow">CONTROL ROOM / DASHBOARD</div>
          <h2>{greeting}, {firstName}.</h2>
          <p className="page-description">
            {loading
              ? 'Loading live campus bulletin status...'
              : canSeeDisplays
                ? (pairedDisplays.length > 0
                    ? `${onlineCount} of ${pairedDisplays.length} registered displays are currently online.`
                    : 'No active displays currently paired.')
                : canSeeUsers
                  ? 'Manage user accounts, permissions, and onboarding approvals for your unit.'
                  : 'Overview of your campus bulletin status and updates.'}
          </p>
        </div>
        {canSeeContent ? (
          <button
            type="button"
            className="wire-button lime"
            onClick={() => navigate('/announcements?new=1')}
          >
            Create announcement <span>+</span>
          </button>
        ) : canSeeUsers ? (
          <button
            type="button"
            className="wire-button lime"
            onClick={() => navigate('/users')}
          >
            <Users size={15} /> Manage Users
          </button>
        ) : null}
      </div>

      {/* 3 Operational Status Cards */}
      {(canSeeContent || canSeeDisplays) && (
        <div className="dash-stat-grid">
          {canSeeContent && (
            <div className="dash-card dash-card-cream">
              <div className="dash-card-header">
                <span className="dash-card-title">
                  <Radio size={15} />
                  <span>Live broadcasts</span>
                </span>
                <button
                  type="button"
                  className="dash-icon-btn"
                  onClick={() => navigate('/announcements')}
                  aria-label="Open content management"
                >
                  <ArrowUpRight size={15} />
                </button>
              </div>

              <div className="dash-metric-row">
                <strong className="dash-metric-value">{pad(activeCount)}</strong>
                <span className="dash-delta-pill dark">
                  {loading ? '--' : `${scheduledCount} queued`}
                </span>
              </div>

              <div className="breakdown-list cream-list">
                <div className="breakdown-row">
                  <span className="breakdown-label">Active on screens</span>
                  <strong className="breakdown-pct">{pad(activeCount)}</strong>
                </div>
                <div className="breakdown-row">
                  <span className="breakdown-label">Scheduled upcoming</span>
                  <strong className="breakdown-pct">{pad(scheduledCount)}</strong>
                </div>
                <div className="breakdown-row">
                  <span className="breakdown-label">Total notices</span>
                  <strong className="breakdown-pct">{pad(announcements.length)}</strong>
                </div>
              </div>
            </div>
          )}

          {canSeeContent && (
            <div className="dash-card">
              <div className="dash-card-header">
                <span className="dash-card-title">
                  <ListChecks size={15} />
                  <span>Approvals &amp; attention</span>
                </span>
                <button
                  type="button"
                  className="dash-icon-btn"
                  onClick={() => navigate('/announcements?status=pending')}
                  aria-label="Review pending announcements"
                >
                  <ArrowUpRight size={15} />
                </button>
              </div>

              <div className="dash-metric-row">
                <strong className="dash-metric-value">{pad(reviewItems.length)}</strong>
                <span className={`dash-delta-pill ${reviewItems.length > 0 ? 'coral' : 'lime'}`}>
                  {reviewItems.length > 0 ? `${pendingApprovalCount} pending` : 'All clear'}
                </span>
              </div>

              <div className="breakdown-list">
                <div className="breakdown-row">
                  <span className="breakdown-label">
                    <i className="breakdown-dot" style={{ background: 'var(--coral)' }} />
                    Awaiting approval
                  </span>
                  <strong className="breakdown-pct">{pad(pendingApprovalCount)}</strong>
                </div>
                <div className="breakdown-row">
                  <span className="breakdown-label">
                    <i className="breakdown-dot" style={{ background: 'var(--violet)' }} />
                    Saved drafts
                  </span>
                  <strong className="breakdown-pct">{pad(draftCount)}</strong>
                </div>
                <div className="breakdown-row">
                  <span className="breakdown-label">
                    <i className="breakdown-dot" style={{ background: 'var(--lime)' }} />
                    Unassigned to screens
                  </span>
                  <strong className="breakdown-pct">{pad(unassignedCount)}</strong>
                </div>
              </div>
            </div>
          )}

          {canSeeDisplays && (
            <div className="dash-card">
              <div className="dash-card-header">
                <span className="dash-card-title">
                  <Monitor size={15} />
                  <span>Display fleet status</span>
                </span>
                <button
                  type="button"
                  className="dash-icon-btn"
                  onClick={() => navigate('/displays')}
                  aria-label="Manage displays"
                >
                  <ArrowUpRight size={15} />
                </button>
              </div>

              <div className="dash-metric-row">
                <strong className="dash-metric-value">
                  {loading ? '--/--' : `${pad(onlineCount)}/${pad(pairedDisplays.length)}`}
                </strong>
                <span className={`dash-delta-pill ${offlineCount === 0 && pairedDisplays.length > 0 ? 'lime' : 'muted'}`}>
                  {loading ? '--' : `${onlinePct}% online`}
                </span>
              </div>

              {loading ? (
                <p className="dash-muted-note">Loading displays...</p>
              ) : displays.length === 0 ? (
                <p className="dash-muted-note">No displays paired yet. Pair a screen to monitor status.</p>
              ) : (
                <div className="dash-fleet-list">
                  {displays.slice(0, 3).map((d) => (
                    <button
                      type="button"
                      className="dash-fleet-row"
                      key={d.id || d.name}
                      onClick={() => navigate('/displays')}
                    >
                      <span className="dash-fleet-name">
                        <i className={`dash-status-dot ${d.is_paired && d.is_online ? 'online' : d.is_paired ? 'standby' : 'offline'}`} />
                        {d.name}
                      </span>
                      <span className="dash-fleet-meta">
                        <Clock size={11} />
                        {d.rotation_speed || d.rotationSpeed || 15}s
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {!canSeeContent && canSeeUsers && (
        <div className="dash-card dash-user-card">
          <EmptyState
            compact
            icon={<Users size={24} />}
            title="User Management Access"
            description="Your account is scoped to user administration. Open the Users page to review registrations and manage unit permissions."
            actionLabel="Open Users"
            onAction={() => navigate('/users')}
          />
        </div>
      )}

      {canSeeContent && (
        <div className="dashboard-lower">
          <div className="dash-card table-placeholder clickable-box">
            <div className="block-header">
              <span>Recent broadcasts &amp; updates</span>
              <button type="button" onClick={() => navigate('/announcements')}>
                View all →
              </button>
            </div>
            <div className="broadcast-table">
              {recent.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Megaphone size={22} />}
                  title={loading ? 'Loading broadcasts...' : 'No recent broadcasts'}
                  description={loading ? undefined : 'Publish an announcement to see recent activity here.'}
                  actionLabel={loading ? undefined : 'Create announcement +'}
                  onAction={loading ? undefined : () => navigate('/announcements?new=1')}
                />
              ) : (
                recent.map((a) => {
                  const statusKey = getStatusKey(a);
                  const statusText = (STATUS_LABELS[statusKey] || statusKey).toUpperCase();
                  const displayCount = a.assigned_displays?.length || 0;
                  const displayLabel = displayCount > 0 ? `${displayCount} display${displayCount > 1 ? 's' : ''}` : 'Unassigned';
                  const timeLabel = a.starts_at
                    ? new Date(a.starts_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : '—';
                  return (
                    <button
                      type="button"
                      className="broadcast-row"
                      onClick={() => navigate('/announcements')}
                      key={a.id || a.title}
                    >
                      <strong>{a.title}</strong>
                      <span className={`broadcast-status ${statusKey}`}>
                        {statusText}
                      </span>
                      <span>{displayLabel}</span>
                      <time>{timeLabel}</time>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="dash-card attention-panel">
            <div className="block-header">
              <span>Needs attention</span>
              <button type="button" onClick={() => navigate('/announcements')}>
                Review all →
              </button>
            </div>
            <div className="attention-list">
              {loading ? (
                <p className="empty-text" style={{ padding: '20px 0' }}>
                  Loading...
                </p>
              ) : reviewItems.length === 0 ? (
                <EmptyState
                  compact
                  icon={<CheckCircle2 size={22} />}
                  title="All caught up"
                  description="All announcements are assigned and actively broadcasting."
                />
              ) : (
                reviewItems.slice(0, 5).map((item) => {
                  const statusKey = getStatusKey(item);
                  const reason = ['pending', 'draft', 'expired'].includes(statusKey)
                    ? STATUS_LABELS[statusKey]
                    : 'Unassigned';
                  return (
                    <button
                      type="button"
                      className="attention-row"
                      key={item.id || item.title}
                      onClick={() => navigate('/announcements')}
                    >
                      <div>
                        <strong>{item.title}</strong>
                        <small>{item.target_college || 'Campus-Wide'}</small>
                      </div>
                      <span className={`attention-tag ${reason.toLowerCase()}`}>{reason}</span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {canSeeDisplays && (
        <div className="dash-card dash-card-wide">
          <div className="dash-card-header">
            <span className="dash-card-title">
              <Monitor size={15} />
              <span>Connected display fleet</span>
            </span>
            <button
              type="button"
              className="dash-link-btn"
              onClick={() => navigate('/displays')}
            >
              Manage screens →
            </button>
          </div>
          {loading ? (
            <p className="dash-muted-note">Loading displays...</p>
          ) : displays.length === 0 ? (
            <EmptyState
              compact
              icon={<Monitor size={22} />}
              title="No displays paired yet"
              description="Pair a campus display to monitor its connection and playback status here."
              actionLabel="Pair a Display"
              onAction={() => navigate('/displays')}
            />
          ) : (
            <div className="dash-fleet-grid">
              {displays.slice(0, 4).map((d) => {
                const statusClass = !d.is_paired ? 'offline' : d.is_online ? 'online' : 'standby';
                const statusText = !d.is_paired ? 'UNPAIRED' : d.is_online ? 'ONLINE' : 'OFFLINE';
                return (
                  <button
                    type="button"
                    className="dash-fleet-card"
                    key={d.id || d.name}
                    onClick={() => navigate('/displays')}
                  >
                    <div className="dash-fleet-card-top">
                      <Monitor size={14} />
                      <span className={`dash-delta-pill ${statusClass === 'online' ? 'lime' : statusClass === 'standby' ? 'violet' : 'coral'}`}>
                        {statusText}
                      </span>
                    </div>
                    <strong>{d.name}</strong>
                    <small>{d.location || 'Campus Building'} • {d.department || d.college || 'Campus-Wide'}</small>
                    <div className="dash-fleet-meta">
                      <Clock size={11} />
                      <span>{d.rotation_speed || d.rotationSpeed || 15}s slide</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
