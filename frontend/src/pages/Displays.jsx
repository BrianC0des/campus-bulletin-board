import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Monitor,
  Unplug,
  PlusCircle,
  Megaphone,
  SlidersHorizontal,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Search,
  LayoutGrid,
  List,
  BadgeCheck,
  Radio,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import PairingModal from '../components/displays/PairingModal.jsx';
import CustomSelect from '../components/common/CustomSelect.jsx';
import Pagination from '../components/common/Pagination.jsx';
import ConfirmModal from '../components/common/ConfirmModal.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CardActionMenu from '../components/common/CardActionMenu.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useColleges } from '../utils/colleges.js';
import api from '../services/api.js';
import { describeLastSeen, formatAbsolute, getConnection, parseTimestamp, shortDeviceId } from '../utils/displayFormat.js';

export default function Displays() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isLeadAdmin = (Boolean(user?.can_manage_users) && user?.scope_code === 'ALL');
  const canManageDisplays = Boolean(user?.can_manage_displays);
  const hasCampusWideScope = useMemo(
    () =>
      isLeadAdmin ||
      (Array.isArray(user?.allowed_colleges) &&
        user.allowed_colleges.some((c) =>
          ['ALL', 'CAMPUS-WIDE'].includes(String(c || '').trim().toUpperCase())
        )),
    [isLeadAdmin, user]
  );
  const [displays, setDisplays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiOffline, setApiOffline] = useState(false);
  const [actionError, setActionError] = useState('');
  const [displaySearch, setDisplaySearch] = useState('');
  const [registrationFilter, setRegistrationFilter] = useState('All');
  const [collegeFilter, setCollegeFilter] = useState('All');
  const [locationFilter, setLocationFilter] = useState('All');
  const [displayPage, setDisplayPage] = useState(1);
  const [displayLayout, setDisplayLayout] = useState('table');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [liveOnly, setLiveOnly] = useState(false);
  const [sortBy, setSortBy] = useState('newest');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitsOpen, setUnitsOpen] = useState(true);
  const [locationsOpen, setLocationsOpen] = useState(true);
  const { formatLabel } = useColleges();
  const initialPairParam = searchParams.get('pair');
  const [showPairingModal, setShowPairingModal] = useState(() => Boolean(initialPairParam));
  const [initialPairCode, setInitialPairCode] = useState(() => initialPairParam?.trim().toUpperCase() || '');
  const [removeDisplayTarget, setRemoveDisplayTarget] = useState(null);
  const [reEnrollmentTarget, setReEnrollmentTarget] = useState(null);
  const [credentialRevokeTarget, setCredentialRevokeTarget] = useState(null);
  const [oneTimeReEnrollment, setOneTimeReEnrollment] = useState(null);
  const [displayActionBusy, setDisplayActionBusy] = useState(false);
  const [alertModal, setAlertModal] = useState(null);

  useEffect(() => {
    if (!oneTimeReEnrollment) return undefined;
    const timeoutMs = Math.max(0, Number(oneTimeReEnrollment.expiresInSeconds) || 300) * 1000;
    const timeout = window.setTimeout(() => setOneTimeReEnrollment(null), timeoutMs);
    return () => window.clearTimeout(timeout);
  }, [oneTimeReEnrollment]);

  useEffect(() => {
    if (searchParams.has('pair')) setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const fetchDisplays = async ({ silent = false } = {}) => {
    try {
      const data = await api.get('/displays');
      if (data?.displays) {
        setDisplays(data.displays);
        setApiOffline(false);
      } else {
        setApiOffline(true);
      }
    } catch {
      // Keep the last loaded list; a failed poll must not swap in sample screens.
      setApiOffline(true);

    } finally {
      if (!silent) setLoading(false);
    }
  };

  const retryLoad = () => {
    setLoading(true);
    fetchDisplays();
  };

  useEffect(() => {
    // This is an asynchronous API synchronization; state updates occur after the request settles.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDisplays();
    const timer = setInterval(() => fetchDisplays({ silent: true }), 10000);
    return () => clearInterval(timer);
  }, []);

  const confirmIssueReEnrollment = async () => {
    if (!reEnrollmentTarget || !canManageDisplays || displayActionBusy) return;
    const target = reEnrollmentTarget;
    try {
      setDisplayActionBusy(true);
      setActionError('');
      const result = await api.post(`/displays/${encodeURIComponent(target.id)}/re-pair`);
      if (typeof result?.reEnrollmentCode !== 'string' || !/^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(result.reEnrollmentCode)) {
        throw new Error('The server did not return a valid one-time re-enrollment code. Ask an administrator to issue a fresh code.');
      }
      setReEnrollmentTarget(null);
      setDisplays((items) => items.map((item) =>
        item.id === target.id ? { ...item, is_online: false } : item
      ));
      // Keep this secret in component memory only; never persist it or place it in a URL.
      setOneTimeReEnrollment({
        displayName: target.name,
        code: result.reEnrollmentCode,
        expiresInSeconds: Number(result.expiresInSeconds) || 300,
      });
    } catch (err) {
      setActionError(err.message || `Could not issue a re-enrollment code for ${target.name}.`);
      setReEnrollmentTarget(null);
    } finally {
      setDisplayActionBusy(false);
    }
  };

  const confirmCredentialRevocation = async () => {
    if (!credentialRevokeTarget || !canManageDisplays || displayActionBusy) return;
    const target = credentialRevokeTarget;
    try {
      setDisplayActionBusy(true);
      setActionError('');
      const result = await api.delete(`/displays/${encodeURIComponent(target.id)}/credential`);
      setDisplays((items) => items.map((item) =>
        item.id === target.id ? { ...item, is_online: false } : item
      ));
      setCredentialRevokeTarget(null);
      setAlertModal({
        title: 'Display credential revoked',
        description: `${target.name} can no longer authenticate or receive live updates. Its announcement assignments were not changed. ${Number(result?.revokedCount) || 0} credential(s) revoked.`,
      });
    } catch (err) {
      setActionError(err.message || `Could not revoke the credential for ${target.name}.`);
      setCredentialRevokeTarget(null);
    } finally {
      setDisplayActionBusy(false);
    }
  };

  const confirmRemoveDisplay = async () => {
    if (!removeDisplayTarget || !canManageDisplays || displayActionBusy) return;
    const target = removeDisplayTarget;
    try {
      setDisplayActionBusy(true);
      setActionError('');
      await api.delete(`/displays/${encodeURIComponent(target.id)}`);
      setDisplays((items) => items.filter((item) => item.id !== target.id));
      setRemoveDisplayTarget(null);
      setAlertModal({
        title: 'Display removed',
        description: `${target.name} has been unregistered from the network.`,
      });
    } catch (err) {
      setRemoveDisplayTarget(null);
      setActionError(err.message || `Failed to remove ${target.name}.`);
    } finally {
      setDisplayActionBusy(false);
    }
  };

  const locationOptions = useMemo(() => {
    const seen = new Map();
    for (const d of displays) {
      const loc = String(d.location || '').trim();
      if (!loc) continue;
      const key = loc.toLowerCase();

      if (!seen.has(key)) seen.set(key, loc);
    }
    return [
      { value: 'All', label: 'All locations', shortLabel: 'All locations' },
      ...[...seen.values()]
        .sort((a, b) => a.localeCompare(b))
        .map((loc) => ({ value: loc, label: loc })),
    ];
  }, [displays]);

  const visibleDisplays = displays.filter((display) => {
    const dept = display.department || display.college || 'Campus-Wide';
    const matchesSearch = `${display.name || ''} ${display.location || ''} ${dept}`
      .toLowerCase()
      .includes(displaySearch.toLowerCase());
    const status = !display.is_paired
      ? 'Pending Pairing'
      : display.is_online
        ? 'Online'
        : 'Offline';
    const matchesStatus = registrationFilter === 'All' || status === registrationFilter;
    const matchesLive = !liveOnly || Boolean(display.is_paired && display.is_online);
    const matchesCollege =
      collegeFilter === 'All' || dept.toLowerCase() === collegeFilter.toLowerCase();
    const matchesLocation =
      locationFilter === 'All' ||
      String(display.location || '').trim().toLowerCase() === locationFilter.toLowerCase();
    return matchesSearch && matchesStatus && matchesLive && matchesCollege && matchesLocation;
  }).sort((a, b) => {
    if (sortBy === 'name') return String(a.name || '').localeCompare(String(b.name || ''));
    if (sortBy === 'online') return Number(Boolean(b.is_online)) - Number(Boolean(a.is_online));
    return 0;
  });

  const unitRows = useMemo(() => {
    const map = new Map();
    displays.forEach((d) => {
      const code = String(d.department || d.college || 'Campus-Wide').trim();
      const prev = map.get(code) || { code, total: 0, online: 0 };
      prev.total += 1;
      if (d.is_paired && d.is_online) prev.online += 1;
      map.set(code, prev);
    });
    return [...map.values()].filter((u) =>
      `${u.code} ${formatLabel(u.code)}`.toLowerCase().includes(unitSearch.toLowerCase())
    );
  }, [displays, unitSearch, formatLabel]);

  const hasActiveFilters =
    displaySearch.trim() !== '' ||
    registrationFilter !== 'All' ||
    liveOnly ||
    collegeFilter !== 'All' ||
    locationFilter !== 'All';

  const clearFilters = () => {
    setDisplaySearch('');
    setRegistrationFilter('All');
    setLiveOnly(false);
    setCollegeFilter('All');
    setLocationFilter('All');
    setDisplayPage(1);
  };

  // Campus-Wide displays are read-only for admins without campus-wide scope (the backend enforces this too).
  const isReadOnlyDisplay = (display) => {
    const dept = display.department || display.college || 'Campus-Wide';
    return ['ALL', 'CAMPUS-WIDE'].includes(String(dept).trim().toUpperCase()) && !hasCampusWideScope;
  };

  // Single source of truth for per-display actions, shared by the table and card layouts.
  const getDisplayActions = (display) => {
    const readOnly = isReadOnlyDisplay(display);
    const canManage = !readOnly && canManageDisplays;
    return [
      display.id != null && !readOnly && {
        key: 'announce',
        label: 'Create announcement',
        shortLabel: 'Announce',
        icon: <Megaphone size={15} />,
        onClick: () => navigate(`/announcements?newForDisplay=${encodeURIComponent(display.id)}`),
      },
      canManage && display.is_paired && {
        key: 're-enroll',
        label: 'Issue re-enrollment code',
        shortLabel: 'Re-enroll',
        icon: <RotateCcw size={15} />,
        disabled: displayActionBusy,
        onClick: () => setReEnrollmentTarget(display),
      },
      canManage && display.is_paired && {
        key: 'revoke-credential',
        label: 'Revoke display credential',
        shortLabel: 'Revoke',
        icon: <Unplug size={15} />,
        tone: 'danger',
        disabled: displayActionBusy,
        onClick: () => setCredentialRevokeTarget(display),
      },
      canManage && display.is_paired && {
        key: 'remove',
        label: 'Remove display',
        shortLabel: 'Remove',
        icon: <Trash2 size={15} />,
        tone: 'danger',
        disabled: displayActionBusy,
        onClick: () => setRemoveDisplayTarget(display),
      },
      canManage && !display.is_paired && {
        key: 'register',
        label: 'Register display',
        shortLabel: 'Register',
        icon: <PlusCircle size={15} />,
        tone: 'lime',
        onClick: () => setShowPairingModal(true),
      },
    ].filter(Boolean);
  };

  const displayPageSize = displayLayout === 'cards' ? 8 : 10;
  const safeDisplayPage = Math.min(
    displayPage,
    Math.max(1, Math.ceil(visibleDisplays.length / displayPageSize))
  );
  const pagedDisplays = visibleDisplays.slice(
    (safeDisplayPage - 1) * displayPageSize,
    safeDisplayPage * displayPageSize
  );

  return (
    <div className="page-dark">
      {apiOffline && displays.length > 0 && (
        <div className="offline-banner" role="status">
          <AlertCircle size={15} />
          <span>Could not load displays from the server. Any list shown may be out of date.</span>
        </div>
      )}

      {actionError && (
        <div className="pairing-error" role="alert" style={{ marginBottom: '12px' }}>
          {actionError}
        </div>
      )}

      <div className="page-heading">
        <div>
          <div className="eyebrow">CONTROL ROOM / DISPLAYS</div>
          <h2>Display Management</h2>
        </div>
        {canManageDisplays && (
          <button
            type="button"
            className="wire-button lime"
            onClick={() => setShowPairingModal(true)}
          >

            Register display <span>+</span>
          </button>
        )}
      </div>

      {/* 1. Secondary horizontal tab row */}
      <div className="page-tabs-row" role="tablist" aria-label="Display status tabs">
        {[
          { value: 'All', label: 'All' },
          { value: 'Online', label: 'Online' },
          { value: 'Offline', label: 'Offline' },
        ].map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={registrationFilter === tab.value}
            className={`page-tab ${registrationFilter === tab.value ? 'active' : ''}`}
            onClick={() => {
              setRegistrationFilter(tab.value);
              setDisplayPage(1);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 2. Toolbar row */}
      <div className="market-toolbar">
        <button
          type="button"
          className={`filter-toggle-pill ${filtersOpen ? 'active' : ''}`}
          onClick={() => setFiltersOpen((o) => !o)}
          aria-expanded={filtersOpen}
        >
          {filtersOpen ? <ChevronLeft size={14} /> : <SlidersHorizontal size={14} />}
          Filters
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={liveOnly}
          className={`live-mode-switch ${liveOnly ? 'on' : ''}`}
          onClick={() => {
            setLiveOnly((v) => !v);
            setDisplayPage(1);
          }}
        >
          <span className="live-mode-track">
            <span className="live-mode-thumb" />
          </span>
          Live only
        </button>

        <div className="market-search-pill">
          <Search size={14} />
          <input
            aria-label="Search displays by name, location, or unit"
            value={displaySearch}
            onChange={(e) => {
              setDisplaySearch(e.target.value);
              setDisplayPage(1);
            }}
            placeholder="Search name, location, or unit..."
          />
        </div>

        <CustomSelect
          ariaLabel="Sort displays"
          value={sortBy}
          onChange={setSortBy}
          options={[
            { value: 'newest', label: 'Sort: Newest' },
            { value: 'online', label: 'Sort: Online first' },
            { value: 'name', label: 'Sort: Name A–Z' },
          ]}
        />

        <div className="density-toggle-group" role="group" aria-label="View density">
          <button
            type="button"
            className={`density-toggle-btn ${displayLayout === 'cards' ? 'active' : ''}`}
            onClick={() => {
              setDisplayLayout('cards');
              setDisplayPage(1);
            }}
            aria-label="Grid view"
            title="Grid view"
          >
            <LayoutGrid size={15} />
          </button>
          <button
            type="button"
            className={`density-toggle-btn ${displayLayout === 'table' ? 'active' : ''}`}
            onClick={() => {
              setDisplayLayout('table');
              setDisplayPage(1);

            }}
            aria-label="List view"
            title="List view"
          >
            <List size={15} />
          </button>
        </div>
      </div>

      {/* 3. Collapsible Filter Sidebar + Main Content */}
      <div className="market-workspace">
        {filtersOpen && (
          <aside className="market-filter-sidebar" aria-label="Display filters">
            {isLeadAdmin && (
              <div className="filter-accordion">
                <button
                  type="button"
                  className="filter-accordion-head"
                  onClick={() => setUnitsOpen((o) => !o)}
                  aria-expanded={unitsOpen}
                >
                  <span>Units</span>
                  {unitsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                </button>
                {unitsOpen && (
                  <>
                    <div className="filter-sidebar-search">
                      <Search size={13} />
                      <input
                        value={unitSearch}
                        onChange={(e) => setUnitSearch(e.target.value)}
                        placeholder="Filter units..."
                        aria-label="Filter units"
                      />
                    </div>
                    <div className="filter-sidebar-list">
                      <button
                        type="button"
                        className={`filter-sidebar-row ${collegeFilter === 'All' ? 'active' : ''}`}
                        onClick={() => {
                          setCollegeFilter('All');
                          setDisplayPage(1);
                        }}
                      >
                        <span className="filter-sidebar-row-left">
                          <span className="filter-row-avatar">ALL</span>
                          <span className="filter-row-text">
                            <span className="filter-row-name">All Units</span>
                            <span className="filter-row-sub">Across campus</span>
                          </span>
                        </span>
                        <span className="filter-row-stat">{displays.length}</span>
                      </button>
                      {unitRows.map((u) => (
                        <button
                          key={u.code}
                          type="button"
                          className={`filter-sidebar-row ${collegeFilter.toLowerCase() === u.code.toLowerCase() ? 'active' : ''}`}
                          onClick={() => {
                            setCollegeFilter(u.code);
                            setDisplayPage(1);
                          }}
                        >
                          <span className="filter-sidebar-row-left">
                            <span className="filter-row-avatar">{u.code.slice(0, 3)}</span>
                            <span className="filter-row-text">
                              <span className="filter-row-name">
                                {['ALL', 'CAMPUS-WIDE'].includes(u.code.toUpperCase()) ? 'Campus-Wide Only' : formatLabel(u.code)}
                                <BadgeCheck size={12} style={{ color: 'var(--lime)', flexShrink: 0 }} />
                              </span>
                              <span className="filter-row-sub">{u.online} online</span>
                            </span>
                          </span>
                          <span className="filter-row-stat">{u.total}</span>
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className="filter-accordion">
              <button
                type="button"
                className="filter-accordion-head"
                onClick={() => setLocationsOpen((o) => !o)}
                aria-expanded={locationsOpen}
              >
                <span>Locations</span>
                {locationsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {locationsOpen && (
                <div className="filter-sidebar-list">
                  {locationOptions.map((loc) => (
                    <button
                      key={loc.value}
                      type="button"
                      className={`filter-sidebar-row ${locationFilter === loc.value ? 'active' : ''}`}
                      onClick={() => {

                        setLocationFilter(loc.value);
                        setDisplayPage(1);
                      }}
                    >
                      <span className="filter-row-name">{loc.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        <div className="market-content-area">
          {loading ? (
            <div className="sketch-box display-table"><div className="empty-row" role="status" aria-live="polite">Loading displays…</div></div>
          ) : apiOffline && displays.length === 0 ? (
            <div className="sketch-box display-table" role="alert">
              <EmptyState
                icon={<AlertCircle size={26} />}
                title="Could not load displays"
                description="The server did not respond with the display list. Check your connection and try again."
                actionLabel="Try again"
                onAction={retryLoad}
              />
            </div>
          ) : pagedDisplays.length === 0 ? (
            <div className="sketch-box display-table">
              <EmptyState
                icon={<Monitor size={26} />}
                title={hasActiveFilters ? 'No displays match your filters' : 'No campus displays registered'}
                description={
                  hasActiveFilters
                    ? 'Try clearing your search or unit/status filters.'
                    : 'Open /live on a campus TV or monitor and register it with its pairing code.'
                }
                actionLabel={hasActiveFilters ? 'Clear filters' : canManageDisplays ? 'Register display +' : undefined}
                onAction={hasActiveFilters ? clearFilters : canManageDisplays ? () => setShowPairingModal(true) : undefined}
              />
            </div>
          ) : displayLayout === 'cards' ? (
            <div className="market-card-grid">
              {pagedDisplays.map((display) => {
                const isOnline = Boolean(display.is_paired && display.is_online);
                const badgeTone = !display.is_paired ? 'coral' : isOnline ? 'lime' : 'violet';
                const statusText = !display.is_paired ? 'Unpaired' : isOnline ? 'Online' : 'Offline';
                const lastSeenInfo = describeLastSeen(display.last_seen_at);
                const lastSeenText = lastSeenInfo ? lastSeenInfo.relative : 'Never';

                const cardActions = getDisplayActions(display);

                return (
                  <article className="market-card" key={display.id || display.pairing_code || display.name}>
                    <div className="market-card-thumb">
                      <div style={{ textAlign: 'center', padding: 14 }}>
                        <Monitor size={28} style={{ color: '#8f97a6', marginBottom: 6 }} />
                        <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', color: '#9ba3b0' }}>
                          {!display.is_paired ? (display.pairing_code || 'UNPAIRED') : (display.layout_mode || 'CAROUSEL').toUpperCase()}
                        </div>
                      </div>
                      <span className={`market-card-corner-badge ${badgeTone}`} title={statusText}>
                        <Radio size={14} />
                      </span>
                    </div>

                    <div className="market-card-title-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                        <h4 className="market-card-title">{display.name}</h4>
                        {display.is_paired && (
                          <BadgeCheck size={15} style={{ color: isOnline ? 'var(--lime)' : 'var(--violet)', flexShrink: 0 }} />
                        )}
                      </div>

                      <CardActionMenu actions={cardActions} label={`Actions for ${display.name}`} />
                    </div>

                    <div className="market-card-stats">
                      <div className="market-stat-col">
                        <span>Status</span>
                        <strong>{statusText}</strong>
                      </div>
                      <div className="market-stat-col">
                        <span>Last seen</span>
                        <strong>{lastSeenText}</strong>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="sketch-box display-table table-layout">
              <div className="displays-table-scroll">
                <table className="displays-data-table">
                  <caption className="sr-only">Registered campus displays</caption>
                  <thead>
                    <tr>
                      <th scope="col">Display</th>
                      <th scope="col" className="col-md">Device ID</th>
                      <th scope="col">Location</th>
                      <th scope="col" className="col-lg">Registration</th>
                      <th scope="col">Connection</th>
                      <th scope="col" className="col-md">Last seen</th>
                      <th scope="col" className="col-actions">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedDisplays.map((display) => {
                      const dept = display.department || display.college || 'Campus-Wide';
                      const connection = getConnection(display);
                      const lastSeen = describeLastSeen(display.last_seen_at);
                      const pairedAt = parseTimestamp(display.paired_at);
                      const actions = getDisplayActions(display);
                      const readOnly = isReadOnlyDisplay(display);
                      return (
                        <tr className="display-data-row" key={display.id || display.name}>
                          <th scope="row" className="display-cell-name">
                            <strong>{display.name || 'Unnamed display'}</strong>
                            <small>{formatLabel(dept)}</small>
                          </th>
                          <td className="col-md">
                            <code className="device-id" title={display.id || undefined}>
                              {shortDeviceId(display.id)}
                            </code>
                          </td>
                          <td>{display.location || '\u2014'}</td>
                          <td className="col-lg">
                            {display.is_paired ? (
                              <>
                                <span className="fleet-badge online">Registered</span>
                                {pairedAt && <small>{formatAbsolute(pairedAt)}</small>}
                              </>
                            ) : (
                              <span className="fleet-badge offline">Pending pairing</span>
                            )}
                          </td>
                          <td>
                            <span className={`fleet-badge ${connection.badge}`}>
                              {connection.glyph} {connection.label}
                            </span>
                          </td>
                          <td className="col-md">
                            {lastSeen ? (
                              <time dateTime={lastSeen.iso} title={lastSeen.absolute}>
                                {lastSeen.relative}
                                <small>{lastSeen.absolute}</small>
                              </time>
                            ) : (
                              <span className="muted-cell">Never</span>
                            )}
                          </td>
                          <td className="col-actions">
                            <div className="row-actions">
                              {actions.map((action) => (
                                <button
                                  key={action.key}
                                  type="button"
                                  className={`icon-action-btn ${action.tone === 'danger' ? 'danger' : ''}`}
                                  title={action.label}
                                  aria-label={`${action.label}: ${display.name}`}
                                  disabled={action.disabled}
                                  onClick={action.onClick}
                                >
                                  {action.icon}
                                  <span className="btn-label">{action.shortLabel}</span>
                                </button>
                              ))}
                              {readOnly && (
                                <span
                                  className="fleet-badge standby"
                                  title="Only Campus Admins can modify Campus-Wide displays"
                                >
                                  Read-only
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <Pagination
        currentPage={safeDisplayPage}
        totalItems={visibleDisplays.length}
        pageSize={displayPageSize}
        onPageChange={setDisplayPage}
      />

      {showPairingModal && (
        <PairingModal
          initialCode={initialPairCode}
          onClose={() => {
            setShowPairingModal(false);
            setInitialPairCode('');
          }}
          onPaired={(info) => {
            setShowPairingModal(false);
            setInitialPairCode('');
            fetchDisplays({ silent: true });
            setAlertModal({
              title: 'Display registered',
              description: `${info?.name || 'The display'} is now registered and will start receiving its assigned announcements once it connects.`,
            });
          }}
        />
      )}

      <ConfirmModal
        open={Boolean(reEnrollmentTarget)}
        eyebrow="DISPLAY SECURITY"
        title={`Issue a new code for ${reEnrollmentTarget?.name || 'this display'}?`}
        description="This immediately revokes the display's current credential and opens a five-minute re-enrollment window. The display will stop receiving live content until it completes re-enrollment. Existing announcement assignments are preserved."
        confirmLabel={displayActionBusy ? 'Issuing…' : 'Revoke current credential & issue code'}
        danger
        onCancel={() => setReEnrollmentTarget(null)}
        onConfirm={confirmIssueReEnrollment}
      />

      <ConfirmModal
        open={Boolean(credentialRevokeTarget)}
        eyebrow="DISPLAY SECURITY"
        title={`Revoke ${credentialRevokeTarget?.name || 'this display'} credential?`}
        description="The display will immediately lose access to protected playback and heartbeat services until it is re-enrolled. Announcement assignments will remain unchanged. This action does not issue a replacement code."
        confirmLabel={displayActionBusy ? 'Revoking…' : 'Revoke credential'}
        danger
        onCancel={() => setCredentialRevokeTarget(null)}
        onConfirm={confirmCredentialRevocation}
      />

      <ConfirmModal
        open={Boolean(oneTimeReEnrollment)}
        eyebrow="ONE-TIME RE-ENROLLMENT CREDENTIAL"
        title={`New code for ${oneTimeReEnrollment?.displayName || 'display'}`}
        description={`This code is shown once and expires in ${Math.ceil((oneTimeReEnrollment?.expiresInSeconds || 300) / 60)} minutes. Provide it directly to the trusted person operating the display.`}
        confirmLabel="I've copied the code"
        isAlert
        onConfirm={() => setOneTimeReEnrollment(null)}
      >
        <div style={{ margin: '18px 0', padding: '18px', borderRadius: 10, background: 'var(--surface-raised, #20242b)', textAlign: 'center' }}>
          <code style={{ fontSize: 22, fontWeight: 800, letterSpacing: '0.12em', userSelect: 'all' }}>
            {oneTimeReEnrollment?.code}
          </code>
        </div>
        <p role="note">Treat this code like a password. Do not send it in a URL, screenshot, public message, or support log. Closing this dialog clears it from the page.</p>
      </ConfirmModal>


      <ConfirmModal
        open={Boolean(removeDisplayTarget)}
        title="Remove display registration?"
        description={`${removeDisplayTarget?.name || ''} will stop receiving announcements until it is paired again.`}
        confirmLabel="Remove display"
        danger
        onCancel={() => setRemoveDisplayTarget(null)}
        onConfirm={confirmRemoveDisplay}
      />

      <ConfirmModal
        open={Boolean(alertModal)}
        eyebrow="STATUS"
        title={alertModal?.title || ''}
        description={alertModal?.description || ''}
        confirmLabel="OK"
        isAlert
        onConfirm={() => setAlertModal(null)}
      />
    </div>
  );
}
