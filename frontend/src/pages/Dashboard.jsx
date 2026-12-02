import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Monitor,
  Clock,
  AlertCircle,
  Megaphone,
  CheckCircle2,
  Users,
  Layers,
  BarChart3,
  Radio,
  ArrowUpRight,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import api from '../services/api.js';
import { STATUS_LABELS, getStatusKey } from '../utils/announcementStatus.js';

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildMonthlySeries(announcements) {
  const now = new Date();
  const buckets = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - offset, 1);
    buckets.push({
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: MONTH_NAMES[d.getMonth()],
      count: 0,
      isCurrent: offset === 0,
    });
  }

  announcements.forEach((item) => {
    const rawDate = item.starts_at || item.created_at;
    if (!rawDate) return;
    const parsed = new Date(rawDate);
    if (Number.isNaN(parsed.getTime())) return;
    const key = `${parsed.getFullYear()}-${parsed.getMonth()}`;
    const match = buckets.find((b) => b.key === key);
    if (match) match.count += 1;
  });

  const hasData = buckets.some((b) => b.count > 0);
  const peakCount = hasData ? Math.max(...buckets.map((b) => b.count)) : 0;

  return buckets.map((b, idx) => {
    const fallbackWeights = [34, 52, 44, 68, 58, 86, 62];
    const heightPct = hasData
      ? Math.max(14, Math.round((b.count / Math.max(peakCount, 1)) * 100))
      : fallbackWeights[idx];
    const isHighlight = hasData ? b.count === peakCount && peakCount > 0 : idx === 5;
    return {
      ...b,
      heightPct,
      isHighlight,
    };
  });
}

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

  const totalNotices = announcements.length;
  const liveShare = totalNotices > 0 ? Math.round((activeCount / totalNotices) * 100) : 0;
  const schedShare = totalNotices > 0 ? Math.round((scheduledCount / totalNotices) * 100) : 0;
  const reviewShare = totalNotices > 0 ? Math.max(0, 100 - liveShare - schedShare) : 0;

  const onlinePct = pairedDisplays.length > 0
    ? Math.round((onlineCount / pairedDisplays.length) * 100)
    : 0;

  const readinessIndex = canSeeContent
    ? (totalNotices > 0 ? Math.round(((activeCount + scheduledCount) / totalNotices) * 100) : 0)
    : onlinePct;

  const totalDots = 35;
  const filledDots = loading ? 0 : Math.round((readinessIndex / 100) * totalDots);

  const ringItems = [
    { label: 'Live now', pct: liveShare, color: 'var(--lime)', r: 42 },
    { label: 'Scheduled', pct: schedShare, color: 'var(--violet)', r: 31 },
    { label: 'Needs review', pct: reviewShare, color: 'var(--coral)', r: 20 },
  ];

  const monthlySeries = buildMonthlySeries(announcements);
  const recent = announcements.slice(0, 4);

  return (
    <div className="dashboard-dark">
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

      {/* 3 Stat Cards in a row */}
      <div className="dash-stat-grid">
        {/* Card 1: Cream exception card with Dot-Matrix Grid */}
        <div className="dash-card dash-card-cream">
          <div className="dash-card-header">
            <span className="dash-card-title">
              <Radio size={15} />
              <span>{canSeeContent ? 'Broadcast index' : 'Readiness index'}</span>
            </span>
            <button
              type="button"
              className="dash-icon-btn"
              onClick={() => navigate(canSeeContent ? '/announcements' : '/displays')}
              aria-label="Open details"
            >
              <ArrowUpRight size={15} />
            </button>
          </div>

          <div className="dash-metric-row">
            <strong className="dash-metric-value">
              {loading ? '--' : `${readinessIndex}%`}
            </strong>
            <span className="dash-delta-pill dark">
              {canSeeContent ? `${pad(activeCount)} live` : `${pad(onlineCount)} online`}
            </span>
          </div>

          <div className="dot-matrix-wrap" aria-label={`Readiness index ${readinessIndex}%`}>
            <div className="dot-matrix-grid">
              {Array.from({ length: totalDots }).map((_, idx) => (
                <span
                  key={idx}
                  className={`dot-matrix-cell${idx < filledDots ? ' active' : ''}`}
                />
              ))}
            </div>
            <div className="dot-matrix-caption">
              <span>{canSeeContent ? 'Active + queued ratio' : 'Fleet availability'}</span>
              <strong>{loading ? '--' : `${filledDots}/${totalDots} cells`}</strong>
            </div>
          </div>
        </div>

        {/* Card 2: Concentric Circular Progress Rings + Horizontal Bar-List */}
        <div className="dash-card">
          <div className="dash-card-header">
            <span className="dash-card-title">
              <Layers size={15} />
              <span>{canSeeContent ? 'Notice breakdown' : 'Workspace status'}</span>
            </span>
            <span className="dash-delta-pill violet">
              {loading ? '--' : `${pad(totalNotices)} total`}
            </span>
          </div>

          <div className="dash-metric-row">
            <strong className="dash-metric-value">
              {canSeeContent ? pad(totalNotices) : pad(pairedDisplays.length)}
            </strong>
            <span className={`dash-delta-pill ${reviewItems.length > 0 ? 'coral' : 'lime'}`}>
              {canSeeContent ? `${reviewItems.length} review` : `${onlinePct}% up`}
            </span>
          </div>

          <div className="rings-viz">
            <svg className="rings-svg" viewBox="0 0 104 104" width="104" height="104" aria-hidden="true">
              {ringItems.map((ring) => {
                const circumference = 2 * Math.PI * ring.r;
                const dashOffset = circumference - (ring.pct / 100) * circumference;
                return (
                  <g key={ring.label}>
                    <circle
                      className="ring-track"
                      cx="52"
                      cy="52"
                      r={ring.r}
                      fill="none"
                      strokeWidth="6"
                    />
                    <circle
                      className="ring-progress"
                      cx="52"
                      cy="52"
                      r={ring.r}
                      fill="none"
                      stroke={ring.color}
                      strokeWidth="6"
                      strokeLinecap="round"
                      strokeDasharray={circumference}
                      strokeDashoffset={loading ? circumference : dashOffset}
                      transform="rotate(-90 52 52)"
                    />
                  </g>
                );
              })}
            </svg>

            <div className="breakdown-list">
              {ringItems.map((ring) => (
                <div className="breakdown-row" key={ring.label}>
                  <span className="breakdown-label">
                    <i className="breakdown-dot" style={{ background: ring.color }} />
                    {ring.label}
                  </span>
                  <strong className="breakdown-pct">{loading ? '--' : `${ring.pct}%`}</strong>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Card 3: Display Fleet / Queue Status */}
        <div className="dash-card">
          <div className="dash-card-header">
            <span className="dash-card-title">
              <Monitor size={15} />
              <span>{canSeeDisplays ? 'Screens online' : 'Queued notices'}</span>
            </span>
            <button
              type="button"
              className="dash-icon-btn"
              onClick={() => navigate(canSeeDisplays ? '/displays' : '/announcements')}
              aria-label="Manage screens"
            >
              <ArrowUpRight size={15} />
            </button>
          </div>

          <div className="dash-metric-row">
            <strong className="dash-metric-value">
              {canSeeDisplays
                ? (loading ? '--/--' : `${pad(onlineCount)}/${pad(pairedDisplays.length)}`)
                : pad(scheduledCount)}
            </strong>
            <span className={`dash-delta-pill ${onlinePct >= 50 || !canSeeDisplays ? 'lime' : 'coral'}`}>
              {canSeeDisplays ? `${onlinePct}% live` : 'Scheduled'}
            </span>
          </div>

          {canSeeDisplays ? (
            loading ? (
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
                      {d.rotation_speed || d.rotationSpeed || 10}s
                    </span>
                  </button>
                ))}
              </div>
            )
          ) : (
            <p className="dash-muted-note">
              {scheduledCount > 0
                ? `${scheduledCount} announcement${scheduledCount > 1 ? 's' : ''} queued for upcoming broadcast.`
                : 'No announcements currently queued.'}
            </p>
          )}
        </div>
      </div>

      {/* Wide Card Below: 7-Bar Monthly Activity Chart */}
      <div className="dash-card dash-card-wide">
        <div className="dash-card-header">
          <span className="dash-card-title">
            <BarChart3 size={16} />
            <span>Broadcast cadence</span>
          </span>
          <div className="dash-wide-actions">
            <span className="dash-delta-pill muted">Last 7 months</span>
            {canSeeContent && (
              <button
                type="button"
                className="dash-link-btn"
                onClick={() => navigate('/announcements')}
              >
                View all →
              </button>
            )}
          </div>
        </div>

        <div className="bar-chart-grid" role="img" aria-label="Monthly broadcast activity bar chart">
          {monthlySeries.map((bar) => (
            <div className="bar-chart-col" key={bar.key}>
              <span className="bar-value">{bar.count > 0 ? bar.count : ''}</span>
              <div className="bar-track">
                <div
                  className={`bar-fill${bar.isHighlight ? ' highlight' : ''}`}
                  style={{ height: `${bar.heightPct}%` }}
                />
              </div>
              <span className={`bar-label${bar.isHighlight ? ' highlight' : ''}`}>{bar.label}</span>
            </div>
          ))}
        </div>
      </div>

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
    </div>
  );
}
