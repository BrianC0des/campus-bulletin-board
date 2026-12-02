import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Monitor, Clock, AlertCircle, Megaphone, CheckCircle2, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import { MOCK_ANNOUNCEMENTS, MOCK_DISPLAYS } from '../mocks/mockData.js';
import api from '../services/api.js';
import { STATUS_LABELS, getStatusKey } from '../utils/announcementStatus.js';

export default function Dashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [announcements, setAnnouncements] = useState([]);
  const [displays, setDisplays] = useState([]);
  const [apiOffline, setApiOffline] = useState(false);
  const [loading, setLoading] = useState(true);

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
  const reviewItems = announcements.filter(
    (a) => ['pending', 'draft', 'expired'].includes(getStatusKey(a)) || !(a.assigned_displays?.length > 0)
  );
  const pairedDisplays = displays.filter((d) => d.is_paired);
  const onlineCount = pairedDisplays.filter((d) => d.is_online).length;

  const pad = (n) => (loading ? '--' : String(n).padStart(2, '0'));

  const summaries = [
    ...(canSeeContent
      ? [
          { label: 'Live now', value: pad(activeCount), note: 'Active broadcasts', tone: 'lime' },
          { label: 'Queued', value: pad(scheduledCount), note: 'Pending schedule', tone: 'paper' },
          { label: 'Needs review', value: pad(reviewItems.length), note: 'Pending, draft, expired, or unassigned', tone: 'coral' },
        ]
      : []),
    ...(canSeeDisplays
      ? [
          {
            label: 'Screens online',
            value: loading ? '--/--' : `${pad(onlineCount)}/${pad(pairedDisplays.length)}`,
            note: loading ? 'Loading...' : `${onlineCount} connected`,
            tone: 'ink',
          },
        ]
      : []),
    ...(canSeeContent
      ? [{ label: 'Total notices', value: pad(announcements.length), note: 'In bulletin system', tone: 'paper' }]
      : []),
  ];

  const recent = announcements.slice(0, 4);

  return (
    <div>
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
              ? 'Loading dashboard...'
              : canSeeDisplays
                ? (pairedDisplays.length > 0
                    ? `${onlineCount} of ${pairedDisplays.length} registered displays are broadcasting.`
                    : 'No active displays currently paired.')
                : canSeeUsers
                  ? 'Manage user accounts, permissions, and onboarding approvals for your unit.'
                  : 'Overview of your campus bulletin workspace.'}
          </p>
        </div>
        {canSeeContent ? (
          <button
            type="button"
            className="wire-button dark"
            onClick={() => navigate('/announcements?new=1')}
          >
            Create announcement <span>+</span>
          </button>
        ) : canSeeUsers ? (
          <button
            type="button"
            className="wire-button dark"
            onClick={() => navigate('/users')}
          >
            <Users size={15} /> Manage Users
          </button>
        ) : null}
      </div>

      {summaries.length > 0 && (
        <div className="summary-grid">
          {summaries.map((item) => (
            <div className={`sketch-box summary ${item.tone}`} key={item.label}>
              <span>{item.label}</span>
              <strong>{item.value}</strong>
              <small>{item.note}</small>
            </div>
          ))}
        </div>
      )}

      {!canSeeContent && canSeeUsers && (
        <div className="sketch-box" style={{ padding: 24, marginTop: 16 }}>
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
        <div className="sketch-box table-placeholder clickable-box">
          <div className="block-header">
            <span>Recent broadcasts</span>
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

        <div className="sketch-box attention-panel">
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
              reviewItems.slice(0, 4).map((item) => {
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
      <div className="sketch-box fleet-panel">
        <div className="block-header">
          <span>Connected display fleet</span>
          <button type="button" onClick={() => navigate('/displays')}>
            Manage screens →
          </button>
        </div>
        {loading ? (
          <p className="empty-text" style={{ padding: '20px 0' }}>
            Loading displays...
          </p>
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
          <div className="fleet-grid">
            {displays.slice(0, 4).map((d) => (
              <button
                type="button"
                className="fleet-card"
                key={d.id || d.name}
                onClick={() => navigate('/displays')}
              >
                <div className="fleet-card-top">
                  <Monitor size={14} />
                  <span className={`fleet-badge ${d.is_paired && d.is_online ? 'online' : d.is_paired ? 'standby' : 'offline'}`}>
                    {!d.is_paired ? 'UNPAIRED' : d.is_online ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </div>
                <strong>{d.name}</strong>
                <small>{d.location || 'Campus Building'} • {d.department || d.college || 'Campus-Wide'}</small>
                <div className="fleet-meta">
                  <Clock size={11} />
                  <span>{d.rotation_speed || d.rotationSpeed || 10}s slide</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
