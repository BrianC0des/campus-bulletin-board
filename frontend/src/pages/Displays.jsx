import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Monitor,
  Unplug,
  PlusCircle,
  Megaphone,
  Tv,
  SlidersHorizontal,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Search,
  LayoutGrid,
  List,
  BadgeCheck,
  Radio,
} from 'lucide-react';
import PairingModal from '../components/displays/PairingModal.jsx';
import CustomSelect from '../components/common/CustomSelect.jsx';
import Pagination from '../components/common/Pagination.jsx';
import ConfirmModal from '../components/common/ConfirmModal.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import { MOCK_DISPLAYS } from '../mocks/mockData.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useColleges } from '../utils/colleges.js';
import api from '../services/api.js';

export default function Displays() {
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
  const [displayLayout, setDisplayLayout] = useState('cards');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [liveOnly, setLiveOnly] = useState(false);
  const [sortBy, setSortBy] = useState('newest');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitsOpen, setUnitsOpen] = useState(true);
  const [locationsOpen, setLocationsOpen] = useState(true);
  const { getOptions: getCollegeOptions, formatLabel } = useColleges();
  const [showPairingModal, setShowPairingModal] = useState(false);
  const [initialPairCode, setInitialPairCode] = useState('');
  const [removeDisplayTarget, setRemoveDisplayTarget] = useState(null);
  const [alertModal, setAlertModal] = useState(null);

  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const pairParam = searchParams.get('pair');
    if (pairParam) {
      setInitialPairCode(pairParam.trim().toUpperCase());
      setShowPairingModal(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const fetchDisplays = async ({ silent = false } = {}) => {
    try {
      if (!silent) setLoading(true);
      const data = await api.get('/displays');
      if (data?.displays) {
        setDisplays(data.displays);
        setApiOffline(false);
      } else {
        setDisplays(MOCK_DISPLAYS);
        setApiOffline(true);
      }
    } catch {
      setDisplays(MOCK_DISPLAYS);
      setApiOffline(true);
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    fetchDisplays();
    const timer = setInterval(() => fetchDisplays({ silent: true }), 10000);
    return () => clearInterval(timer);
  }, []);

  const collegeOptions = useMemo(
    () =>
      getCollegeOptions({
        includeAllFilter: true,
        includeCampusWide: true,
        extraValues: displays.map((d) => d.department || d.college),
      }).map((opt) =>
        opt.value === 'All'
          ? { ...opt, label: 'All Units', shortLabel: 'All Units' }
          : opt
      ),
    [displays, getCollegeOptions]
  );

  const confirmRemoveDisplay = async () => {
    if (!removeDisplayTarget) return;
    const target = removeDisplayTarget;
    try {
      setActionError('');
      await api.delete(`/displays/${target.id}`);
      setDisplays((items) =>
        items.map((item) =>
          item.id === target.id ? { ...item, is_paired: false } : item
        )
      );
      setRemoveDisplayTarget(null);
      setAlertModal({
        title: 'Display removed',
        description: `${target.name} has been unregistered from the network.`,
      });
    } catch (err) {
      setRemoveDisplayTarget(null);
      setActionError(err.message || `Failed to remove ${target.name}.`);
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

  const displayPageSize = displayLayout === 'cards' ? 8 : 5;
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
      {apiOffline && (
        <div className="offline-banner" role="status">
          <AlertCircle size={15} />
          <span>Backend unreachable — showing cached display list.</span>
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
          { value: 'Pending Pairing', label: 'Pending Pairing' },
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
                                {formatLabel(u.code)}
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
            <div className="sketch-box display-table"><div className="empty-row">Loading displays...</div></div>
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
                const dept = display.department || display.college || 'Campus-Wide';
                const isCampusWideDisplay = ['ALL', 'CAMPUS-WIDE'].includes(String(dept).trim().toUpperCase());
                const isReadOnly = isCampusWideDisplay && !hasCampusWideScope;
                const isOnline = Boolean(display.is_paired && display.is_online);
                const badgeTone = !display.is_paired ? 'coral' : isOnline ? 'lime' : 'violet';
                const statusText = !display.is_paired ? 'Unpaired' : isOnline ? 'Online' : 'Offline';
                const lastSeenText = display.last_seen_at
                  ? new Date(display.last_seen_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : 'Standby';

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
                      <h4 className="market-card-title">{display.name}</h4>
                      {display.is_paired && (
                        <BadgeCheck size={15} style={{ color: isOnline ? 'var(--lime)' : 'var(--violet)', flexShrink: 0 }} />
                      )}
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

                    <div className="market-card-actions">
                      {display.id != null && (
                        <>
                          {!isReadOnly && (
                            <button
                              type="button"
                              className="icon-action-btn"
                              title="Create announcement for this display"
                              onClick={() => navigate(`/announcements?newForDisplay=${encodeURIComponent(display.id)}`)}
                            >
                              <Megaphone size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-action-btn"
                            title="Open live screen preview"
                            onClick={() => window.open(`/live?display_id=${encodeURIComponent(display.id)}`, '_blank', 'noopener')}
                          >
                            <Tv size={14} />
                          </button>
                        </>
                      )}
                      {isReadOnly ? (
                        <span className="fleet-badge standby">Read-only</span>
                      ) : canManageDisplays && display.is_paired ? (
                        <button
                          type="button"
                          className="icon-action-btn danger"
                          title="Remove display"
                          onClick={() => setRemoveDisplayTarget(display)}
                        >
                          <Unplug size={14} />
                        </button>
                      ) : canManageDisplays ? (
                        <button
                          type="button"
                          className="icon-action-btn"
                          title="Register display"
                          onClick={() => setShowPairingModal(true)}
                        >
                          <PlusCircle size={14} />
                        </button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="sketch-box display-table table-layout">
              <div className="display-list-head table-head">
                <span>DISPLAY NAME</span>
                <span>LOCATION</span>
                <span>STATUS &amp; CONNECTION</span>
                <span>ACTIONS</span>
              </div>
              {pagedDisplays.map((display) => {
            const dept = display.department || display.college || 'Campus-Wide';
            const isCampusWideDisplay = ['ALL', 'CAMPUS-WIDE'].includes(String(dept).trim().toUpperCase());
            const isReadOnly = isCampusWideDisplay && !hasCampusWideScope;
            const isOnline = Boolean(display.is_paired && display.is_online);
            const lastSeenText = display.last_seen_at
              ? `Last seen ${new Date(display.last_seen_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
              : 'Auto-reconnects when powered on';
            return (
              <div className="display-row" key={display.id || display.name}>
                <div className="monitor-shape">
                  <span />
                </div>
                <div>
                  <strong>{display.name}</strong>
                  <small className="role-college">{formatLabel(dept)}</small>
                </div>
                <span>{display.location}</span>
                <span className="display-status">
                  {!display.is_paired ? (
                    <span className="fleet-badge offline">Pending Pairing</span>
                  ) : isOnline ? (
                    <>
                      <span className="fleet-badge online">● Online</span>
                      <small>Broadcasting live</small>
                    </>
                  ) : (
                    <>
                      <span className="fleet-badge standby">○ Offline</span>
                      <small title={lastSeenText}>{lastSeenText}</small>
                    </>
                  )}
                </span>

                <span className="row-actions" style={{ display: 'inline-flex', alignItems: 'center' }}>
                  {display.id != null && (
                    <>
                      {!isReadOnly && (
                        <button
                          type="button"
                          className="icon-action-btn"
                          title="Create announcement for this display"
                          aria-label={`Create announcement for ${display.name}`}
                          onClick={() =>
                            navigate(`/announcements?newForDisplay=${encodeURIComponent(display.id)}`)
                          }
                        >
                          <Megaphone size={15} />
                          <span className="btn-label">Announce</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-action-btn"
                        title="Open live screen preview"
                        aria-label={`Open live screen preview for ${display.name}`}
                        onClick={() =>
                          window.open(
                            `/live?display_id=${encodeURIComponent(display.id)}`,
                            '_blank',
                            'noopener'
                          )
                        }
                      >
                        <Tv size={15} />
                        <span className="btn-label">Preview</span>
                      </button>
                    </>
                  )}
                  {isReadOnly ? (
                    <span
                      className="fleet-badge standby"
                      title="Only Campus Admins can modify Campus-Wide displays"
                    >
                      Read-only
                    </span>
                  ) : !canManageDisplays ? null : display.is_paired ? (
                    <button
                      type="button"
                      className="icon-action-btn danger"
                      title="Remove display"
                      aria-label={`Remove display ${display.name}`}
                      onClick={() => setRemoveDisplayTarget(display)}
                    >
                      <Unplug size={15} />
                      <span className="btn-label">Remove</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="icon-action-btn"
                      title="Register display"
                      aria-label={`Register display ${display.name}`}
                      onClick={() => setShowPairingModal(true)}
                    >
                      <PlusCircle size={15} />
                      <span className="btn-label">Register</span>
                    </button>
                  )}
                </span>
              </div>
            );
          })}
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
          onPaired={() => {
            setShowPairingModal(false);
            setInitialPairCode('');
            fetchDisplays({ silent: true });
          }}
        />
      )}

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
