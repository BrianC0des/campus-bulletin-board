import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { MOCK_ANNOUNCEMENTS, MOCK_DISPLAYS, MOCK_METRICS } from '../mocks/mockData.js';
import api from '../services/api.js';
import {
  Megaphone,
  Search,
  Tv,
  Calendar,
  MapPin,
  ArrowRight,
  Lock,
  ShieldCheck,
  Layers,
  Radio,
  CheckCircle2,
  Menu,
  X,
  ExternalLink,
  Clock,
  Filter,
  Info
} from 'lucide-react';

export default function Landing() {
  const { user } = useAuth();

  // State for announcements and displays
  const [announcements, setAnnouncements] = useState(MOCK_ANNOUNCEMENTS);
  const [displays, setDisplays] = useState(MOCK_DISPLAYS);
  const [metrics, setMetrics] = useState(MOCK_METRICS);

  // Search and filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [displayFilter, setDisplayFilter] = useState('all');

  // UI modal and menu states
  const [selectedAnnouncement, setSelectedAnnouncement] = useState(null);
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Attempt to fetch fresh data from API if server is up, fallback silently to mock data
  useEffect(() => {
    let isMounted = true;

    async function loadData() {
      try {
        const [annRes, dispRes, statsRes] = await Promise.allSettled([
          api.get('/announcements'),
          api.get('/displays'),
          api.get('/dashboard/stats'),
        ]);

        if (isMounted) {
          if (annRes.status === 'fulfilled' && Array.isArray(annRes.value)) {
            setAnnouncements(annRes.value);
          }
          if (dispRes.status === 'fulfilled' && Array.isArray(dispRes.value)) {
            setDisplays(dispRes.value);
          }
          if (statsRes.status === 'fulfilled' && statsRes.value) {
            setMetrics(statsRes.value);
          }
        }
      } catch {
        // Safe fallback already seeded with mock data
      }
    }

    loadData();
    return () => {
      isMounted = false;
    };
  }, []);

  // Filtered announcements list
  const filteredAnnouncements = useMemo(() => {
    return announcements.filter((item) => {
      // Status filter
      const matchesStatus =
        statusFilter === 'all' ||
        (item.status && item.status.toLowerCase() === statusFilter.toLowerCase());

      // Display filter
      const matchesDisplay =
        displayFilter === 'all' ||
        (item.assigned_displays &&
          item.assigned_displays.some((d) => d.id === displayFilter || d.name === displayFilter));

      // Query filter
      const query = searchQuery.trim().toLowerCase();
      const matchesSearch =
        !query ||
        item.title?.toLowerCase().includes(query) ||
        item.body?.toLowerCase().includes(query);

      return matchesStatus && matchesDisplay && matchesSearch;
    });
  }, [announcements, searchQuery, statusFilter, displayFilter]);

  // Derived counts for display
  const activeCount = useMemo(
    () => announcements.filter((a) => a.status === 'active').length,
    [announcements]
  );
  const scheduledCount = useMemo(
    () => announcements.filter((a) => a.status === 'scheduled').length,
    [announcements]
  );
  const onlineDisplaysCount = useMemo(
    () => displays.filter((d) => d.is_online).length,
    [displays]
  );

  return (
    <div className="landing-page">
      {/* -------------------------------------------------------------------- */}
      {/* Clean Navigation Bar */}
      {/* -------------------------------------------------------------------- */}
      <header className="landing-header">
        <div className="landing-header-inner">
          <Link to="/" className="landing-brand">
            <div className="landing-brand-logo">CB</div>
            <div className="landing-brand-text">
              <span className="landing-brand-name">Campus Bulletin Board</span>
              <span className="landing-brand-sub">Digital Signage Platform</span>
            </div>
          </Link>

          <nav className="landing-nav-links">
            <a href="#overview" className="landing-nav-link">Overview</a>
            <a href="#announcements" className="landing-nav-link">Announcements</a>
            <a href="#features" className="landing-nav-link">System Features</a>
            <a href="#displays" className="landing-nav-link">Live Kiosks</a>
          </nav>

          <div className="landing-nav-actions">
            <Link to="/live" className="landing-kiosk-btn" title="View Fullscreen Digital Signage Screen">
              <span className="pulse-dot"></span>
              <Tv size={14} />
              <span>Live Kiosk</span>
            </Link>

            {user ? (
              <Link to="/dashboard" className="btn btn-primary">
                Dashboard &rarr;
              </Link>
            ) : (
              <>
                <Link to="/login" className="btn btn-secondary">
                  Admin Sign In
                </Link>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setIsRegisterModalOpen(true)}
                >
                  Access
                </button>
              </>
            )}

            <button
              type="button"
              className="landing-menu-toggle"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation"
            >
              {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
            </button>
          </div>
        </div>

        {/* Mobile dropdown menu */}
        {mobileMenuOpen && (
          <div className="landing-mobile-menu">
            <a
              href="#overview"
              className="landing-nav-link"
              onClick={() => setMobileMenuOpen(false)}
            >
              Overview
            </a>
            <a
              href="#announcements"
              className="landing-nav-link"
              onClick={() => setMobileMenuOpen(false)}
            >
              Announcements ({announcements.length})
            </a>
            <a
              href="#features"
              className="landing-nav-link"
              onClick={() => setMobileMenuOpen(false)}
            >
              System Features
            </a>
            <a
              href="#displays"
              className="landing-nav-link"
              onClick={() => setMobileMenuOpen(false)}
            >
              Campus Displays ({displays.length})
            </a>
            <Link
              to="/live"
              className="landing-nav-link"
              onClick={() => setMobileMenuOpen(false)}
            >
              Open Live TV Display Screen (/live)
            </Link>
            {user ? (
              <Link
                to="/dashboard"
                className="btn btn-primary"
                onClick={() => setMobileMenuOpen(false)}
              >
                Go to Dashboard
              </Link>
            ) : (
              <Link
                to="/login"
                className="btn btn-secondary"
                onClick={() => setMobileMenuOpen(false)}
              >
                Admin Sign In (/login)
              </Link>
            )}
          </div>
        )}
      </header>

      {/* -------------------------------------------------------------------- */}
      {/* Hero Section */}
      {/* -------------------------------------------------------------------- */}
      <section id="overview" className="landing-hero">
        <div className="landing-hero-container">
          <div className="landing-badge-bar">
            <span>[ SYSTEM ARCHITECTURE: ZERO-BAAS POSTGRESQL + EXPRESS ]</span>
          </div>

          <h1 className="landing-hero-title">
            Centralized Campus Announcement Management & Digital Signage System
          </h1>

          <p className="landing-hero-subtitle">
            A unified web platform where campus administrators create, schedule, and
            target official bulletins for physical TV display boards across campus buildings
            (Library, Student Center, Engineering, Cafeteria) while providing students with
            instant, searchable announcement feeds.
          </p>

          <div className="landing-hero-actions">
            <a href="#announcements" className="btn-hero-primary">
              <Search size={16} />
              <span>Browse Campus Notices</span>
            </a>
            <Link to="/live" className="btn-hero-secondary">
              <Tv size={16} />
              <span>Launch Live Display Screen</span>
            </Link>
            <Link to="/login" className="btn-hero-outline">
              <Lock size={15} />
              <span>Administrator Portal</span>
            </Link>
          </div>

          {/* Real-time System Metrics Strip */}
          <div className="landing-stats-grid">
            <div className="landing-stat-card">
              <div className="landing-stat-header">
                <span>ACTIVE CONTENT</span>
                <span>[ LIVE ]</span>
              </div>
              <div className="landing-stat-value">{activeCount}</div>
              <div className="landing-stat-note">Broadcasted to live displays</div>
            </div>

            <div className="landing-stat-card">
              <div className="landing-stat-header">
                <span>SCHEDULED</span>
                <span>[ QUEUED ]</span>
              </div>
              <div className="landing-stat-value">{scheduledCount}</div>
              <div className="landing-stat-note">Automated start date triggers</div>
            </div>

            <div className="landing-stat-card">
              <div className="landing-stat-header">
                <span>CAMPUS DISPLAYS</span>
                <span>[ ONLINE ]</span>
              </div>
              <div className="landing-stat-value">{onlineDisplaysCount} / {displays.length}</div>
              <div className="landing-stat-note">Paired digital signage boards</div>
            </div>

            <div className="landing-stat-card">
              <div className="landing-stat-header">
                <span>BROADCAST SYNC</span>
                <span>[ READY ]</span>
              </div>
              <div className="landing-stat-value">100%</div>
              <div className="landing-stat-note">Dynamic PostgreSQL view sync</div>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------- */}
      {/* Live Available Announcements Preview Section */}
      {/* -------------------------------------------------------------------- */}
      <section id="announcements" className="landing-section landing-section-alt">
        <div className="landing-container">
          <div className="landing-section-header">
            <span className="landing-section-tag">Public Notice Feed</span>
            <h2 className="landing-section-title">Available Campus Announcements</h2>
            <p className="landing-section-desc">
              Browse current academic schedules, campus deadlines, and student life updates
              synced directly from the official bulletin board database.
            </p>
          </div>

          {/* Interactive Search & Filter Controls */}
          <div className="preview-controls">
            <div className="preview-search-row">
              <div className="preview-search-wrapper">
                <Search size={16} className="preview-search-icon" />
                <input
                  type="text"
                  className="preview-search-input"
                  placeholder="Search notices by keyword, title, or body..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>

              <select
                className="preview-select"
                value={displayFilter}
                onChange={(e) => setDisplayFilter(e.target.value)}
                title="Filter by target campus display"
              >
                <option value="all">All Campus Locations</option>
                {displays.map((disp) => (
                  <option key={disp.id} value={disp.id}>
                    {disp.name} ({disp.location})
                  </option>
                ))}
              </select>
            </div>

            <div className="preview-tabs-row">
              <button
                type="button"
                className={`preview-tab-btn ${statusFilter === 'all' ? 'active' : ''}`}
                onClick={() => setStatusFilter('all')}
              >
                ALL ({announcements.length})
              </button>
              <button
                type="button"
                className={`preview-tab-btn ${statusFilter === 'active' ? 'active' : ''}`}
                onClick={() => setStatusFilter('active')}
              >
                ACTIVE ({activeCount})
              </button>
              <button
                type="button"
                className={`preview-tab-btn ${statusFilter === 'scheduled' ? 'active' : ''}`}
                onClick={() => setStatusFilter('scheduled')}
              >
                SCHEDULED ({scheduledCount})
              </button>
              <button
                type="button"
                className={`preview-tab-btn ${statusFilter === 'expired' ? 'active' : ''}`}
                onClick={() => setStatusFilter('expired')}
              >
                EXPIRED
              </button>

              <span className="preview-count-tag">
                Showing {filteredAnnouncements.length} notice{filteredAnnouncements.length === 1 ? '' : 's'}
              </span>
            </div>
          </div>

          {/* Announcements Card Grid */}
          {filteredAnnouncements.length === 0 ? (
            <div className="preview-empty-state">
              <p>No announcements match your current search query or filter selection.</p>
              <button
                type="button"
                className="btn btn-secondary"
                style={{ marginTop: '1rem' }}
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                  setDisplayFilter('all');
                }}
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="preview-announcements-grid">
              {filteredAnnouncements.map((item) => (
                <div
                  key={item.id}
                  className="preview-announcement-card"
                  onClick={() => setSelectedAnnouncement(item)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setSelectedAnnouncement(item);
                  }}
                >
                  <div className="preview-card-media">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt={item.title}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <div className="preview-card-placeholder">
                        <Megaphone size={24} />
                        <span>CAMPUS NOTICE</span>
                      </div>
                    )}
                  </div>

                  <div className="preview-card-content">
                    <div className="preview-card-header">
                      <h3 className="preview-card-title">{item.title}</h3>
                      <span className={`status-badge-tag status-badge-${item.status || 'active'}`}>
                        [ {(item.status || 'active').toUpperCase()} ]
                      </span>
                    </div>

                    <p className="preview-card-body">{item.body}</p>

                    <div className="preview-card-meta">
                      <div className="meta-schedule-row">
                        <Calendar size={13} />
                        <span>
                          {item.starts_at ? new Date(item.starts_at).toLocaleDateString() : 'Immediate'} &mdash;{' '}
                          {item.ends_at ? new Date(item.ends_at).toLocaleDateString() : 'Permanent'}
                        </span>
                      </div>

                      {item.assigned_displays && item.assigned_displays.length > 0 && (
                        <div className="meta-displays-list">
                          <MapPin size={13} />
                          {item.assigned_displays.map((disp, i) => (
                            <span key={disp.id || i} className="display-pill">
                              {disp.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* -------------------------------------------------------------------- */}
      {/* Core Features & System Capabilities Section */}
      {/* -------------------------------------------------------------------- */}
      <section id="features" className="landing-section">
        <div className="landing-container">
          <div className="landing-section-header">
            <span className="landing-section-tag">Core Platform Capabilities</span>
            <h2 className="landing-section-title">Built for Real-Time Campus Information Dissemination</h2>
            <p className="landing-section-desc">
              Designed specifically for institutional campus environments requiring reliable,
              verifiable announcement management paired with physical display networks.
            </p>
          </div>

          <div className="features-grid">
            {/* Feature 1: Announcement Management */}
            <div className="feature-card">
              <div className="feature-icon-wrapper">
                <Layers size={24} />
              </div>
              <h3 className="feature-title">Announcement Management</h3>
              <p className="feature-description">
                Comprehensive content lifecycle control supporting draft states, published notices,
                and scheduled start/end windows computed dynamically with UTC timestamps.
              </p>
              <ul className="feature-points-list">
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Date schedule enforcement (<code>ends_at &gt; starts_at</code>)</span>
                </li>
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Soft-delete protocols preserving institutional audit trails</span>
                </li>
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Local image storage with automated multi-format fallbacks</span>
                </li>
              </ul>
            </div>

            {/* Feature 2: Searchable Campus Updates */}
            <div className="feature-card">
              <div className="feature-icon-wrapper">
                <Search size={24} />
              </div>
              <h3 className="feature-title">Searchable Campus Updates</h3>
              <p className="feature-description">
                Instant text indexing across notice headlines, full descriptions, and target buildings
                allows students and faculty to access critical notices effortlessly.
              </p>
              <ul className="feature-points-list">
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Real-time title and body keyword matching</span>
                </li>
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Status filtering (Active, Scheduled, and Expired content)</span>
                </li>
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Building and display kiosk-specific notice querying</span>
                </li>
              </ul>
            </div>

            {/* Feature 3: Live Digital Bulletin Board Displays */}
            <div className="feature-card">
              <div className="feature-icon-wrapper">
                <Tv size={24} />
              </div>
              <h3 className="feature-title">Live Digital Bulletin Board Displays</h3>
              <p className="feature-description">
                Dedicated widescreen 1080p kiosk screens with automated rotation timers,
                hardware pairing codes, and resilience against intermittent network disconnects.
              </p>
              <ul className="feature-points-list">
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Unattended browser engine with persistent device tokens</span>
                </li>
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Secure 8-character hardware pairing codes (<code>XXXX-XXXX</code>)</span>
                </li>
                <li className="feature-point-item">
                  <span className="feature-point-bullet">&gt;</span>
                  <span>Real-time clock, visual progress bar, and heartbeat telemetry</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------- */}
      {/* Campus Display Network Showcase */}
      {/* -------------------------------------------------------------------- */}
      <section id="displays" className="landing-section landing-section-alt">
        <div className="landing-container">
          <div className="landing-section-header">
            <span className="landing-section-tag">Physical Signage Fleet</span>
            <h2 className="landing-section-title">Campus Display Network</h2>
            <p className="landing-section-desc">
              Monitor active physical screens distributed across campus facilities. Displays automatically
              cycle through assigned active notices according to their configured rotation timers.
            </p>
          </div>

          <div className="displays-showcase-grid">
            {displays.map((disp) => (
              <div key={disp.id} className="kiosk-node-card">
                <div className="kiosk-node-header">
                  <span className="kiosk-node-name">{disp.name}</span>
                  <span
                    className={`status-badge-tag ${
                      disp.is_online ? 'status-badge-active' : 'status-badge-expired'
                    }`}
                  >
                    {disp.is_online ? '[ ONLINE ]' : '[ OFFLINE ]'}
                  </span>
                </div>

                <div className="kiosk-node-location">
                  <MapPin size={13} />
                  <span>{disp.location}</span>
                </div>

                <div className="kiosk-node-footer">
                  <span>Rotation: {disp.rotation_seconds || 10}s</span>
                  <span>Notices: {disp.active_announcements_count ?? 1}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="live-kiosk-banner">
            <div className="live-kiosk-info">
              <h3 className="live-kiosk-heading">
                <Tv size={22} />
                <span>Experience the Live Signage Screen</span>
              </h3>
              <p className="live-kiosk-desc">
                Launch the physical display interface designed for kiosk TV monitors. Features automated
                slide transitions, countdown bars, and fallback safety protocols.
              </p>
            </div>

            <Link to="/live" className="btn-launch-kiosk" target="_blank" rel="noopener noreferrer">
              <span>Open Live Screen</span>
              <ExternalLink size={16} />
            </Link>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------- */}
      {/* Administrator Authentication & Access Policy */}
      {/* -------------------------------------------------------------------- */}
      <section className="landing-section">
        <div className="landing-container">
          <div className="access-box">
            <div className="access-info">
              <span className="landing-section-tag">Institutional Access</span>
              <h3>Campus Administrator Portal</h3>
              <p>
                To maintain verified, authoritative bulletin information across physical university
                hardware, announcement publishing and display configuration are restricted to
                authorized faculty and administrative personnel.
              </p>

              <ul className="access-points">
                <li>
                  <CheckCircle2 size={16} color="#16a34a" />
                  <span>SQL-authenticated administrator profiles</span>
                </li>
                <li>
                  <CheckCircle2 size={16} color="#16a34a" />
                  <span>Role-based content scheduling and pairing permissions</span>
                </li>
                <li>
                  <CheckCircle2 size={16} color="#16a34a" />
                  <span>Audit logging and soft deletion protocols</span>
                </li>
              </ul>
            </div>

            <div className="access-card">
              <div className="access-card-title">
                <ShieldCheck size={20} color="#2563eb" />
                <span>Authorized Sign In & Access</span>
              </div>
              <p className="access-card-desc">
                Staff members with assigned institutional accounts can log in directly using the
                sign in route. New administrator registrations are provisioned by the Lead Admin.
              </p>

              <div className="access-button-group">
                <Link to="/login" className="btn-auth-primary">
                  <span>Sign In as Administrator</span>
                  <ArrowRight size={16} />
                </Link>
                <button
                  type="button"
                  className="btn-auth-secondary"
                  onClick={() => setIsRegisterModalOpen(true)}
                >
                  <Info size={16} />
                  <span>Account Registration Notice</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------------- */}
      {/* Footer */}
      {/* -------------------------------------------------------------------- */}
      <footer className="landing-footer">
        <div className="landing-footer-container">
          <div className="landing-footer-grid">
            <div>
              <div className="landing-footer-brand-title">Campus Bulletin Board Digital Signage</div>
              <p className="landing-footer-desc">
                Centralized campus announcement dissemination platform. Raw PostgreSQL schema,
                Express REST API, and Vite React frontend for university display kiosks.
              </p>
            </div>

            <div>
              <div className="landing-footer-col-title">Navigation</div>
              <ul className="landing-footer-links">
                <li><a href="#overview">Overview</a></li>
                <li><a href="#announcements">Announcements</a></li>
                <li><a href="#features">Features</a></li>
                <li><a href="#displays">Displays</a></li>
              </ul>
            </div>

            <div>
              <div className="landing-footer-col-title">System Portals</div>
              <ul className="landing-footer-links">
                <li><Link to="/live">Live Kiosk Screen (/live)</Link></li>
                <li><Link to="/display">Display Route (/display)</Link></li>
                <li><Link to="/login">Administrator Sign In (/login)</Link></li>
                <li><Link to="/dashboard">Dashboard (/dashboard)</Link></li>
              </ul>
            </div>
          </div>

          <div className="landing-footer-bottom">
            <span>&copy; {new Date().getFullYear()} Campus Bulletin Board Digital Signage System</span>
            <span>Version 1.4 &bull; PostgreSQL DDL &bull; Express &bull; React</span>
          </div>
        </div>
      </footer>

      {/* -------------------------------------------------------------------- */}
      {/* Announcement Detail Modal */}
      {/* -------------------------------------------------------------------- */}
      {selectedAnnouncement && (
        <div
          className="landing-modal-backdrop"
          onClick={() => setSelectedAnnouncement(null)}
        >
          <div
            className="landing-modal-content"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="landing-modal-header">
              <span className={`status-badge-tag status-badge-${selectedAnnouncement.status || 'active'}`}>
                [ {(selectedAnnouncement.status || 'active').toUpperCase()} ]
              </span>
              <button
                type="button"
                className="landing-modal-close"
                onClick={() => setSelectedAnnouncement(null)}
              >
                &times;
              </button>
            </div>

            <div className="landing-modal-body">
              {selectedAnnouncement.image_url && (
                <div className="landing-modal-media">
                  <img
                    src={selectedAnnouncement.image_url}
                    alt={selectedAnnouncement.title}
                  />
                </div>
              )}

              <h2 className="landing-modal-title">{selectedAnnouncement.title}</h2>

              <p style={{ lineHeight: 1.6, color: '#334155' }}>
                {selectedAnnouncement.body}
              </p>

              <div className="preview-card-meta" style={{ marginTop: '1rem' }}>
                <div className="meta-schedule-row">
                  <Calendar size={14} />
                  <span>
                    Valid:{' '}
                    {selectedAnnouncement.starts_at
                      ? new Date(selectedAnnouncement.starts_at).toLocaleString()
                      : 'Immediate'}{' '}
                    &mdash;{' '}
                    {selectedAnnouncement.ends_at
                      ? new Date(selectedAnnouncement.ends_at).toLocaleString()
                      : 'Permanent'}
                  </span>
                </div>

                {selectedAnnouncement.assigned_displays && (
                  <div className="meta-displays-list" style={{ marginTop: '0.5rem' }}>
                    <MapPin size={14} />
                    <span>Broadcast Locations: </span>
                    {selectedAnnouncement.assigned_displays.map((disp, i) => (
                      <span key={disp.id || i} className="display-pill">
                        {disp.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1.5rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setSelectedAnnouncement(null)}
                >
                  Close Notice
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* -------------------------------------------------------------------- */}
      {/* Registration & Access Info Modal */}
      {/* -------------------------------------------------------------------- */}
      {isRegisterModalOpen && (
        <div
          className="landing-modal-backdrop"
          onClick={() => setIsRegisterModalOpen(false)}
        >
          <div
            className="landing-modal-content"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: '520px' }}
          >
            <div className="landing-modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Lock size={18} />
                <span style={{ fontWeight: 700 }}>Administrator Account Registration</span>
              </div>
              <button
                type="button"
                className="landing-modal-close"
                onClick={() => setIsRegisterModalOpen(false)}
              >
                &times;
              </button>
            </div>

            <div className="landing-modal-body">
              <p style={{ fontSize: '0.9rem', color: '#475569', lineHeight: 1.6 }}>
                In accordance with campus security policies, public self-registration is disabled
                to prevent unauthorized broadcasting on physical digital signage displays.
              </p>

              <div
                style={{
                  backgroundColor: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  borderRadius: '6px',
                  padding: '1rem',
                  fontSize: '0.85rem',
                  color: '#334155'
                }}
              >
                <strong>How to obtain credentials:</strong>
                <ol style={{ paddingLeft: '1.25rem', marginTop: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                  <li>Department representatives request access via the Campus Lead Administrator.</li>
                  <li>Accounts are provisioned directly in the institutional database.</li>
                  <li>Sign in using your institutional email (e.g., <code>admin@wmsu.edu.ph</code>).</li>
                </ol>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '1rem', gap: '0.75rem' }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setIsRegisterModalOpen(false)}
                >
                  Close
                </button>
                <Link
                  to="/login"
                  className="btn btn-primary"
                  onClick={() => setIsRegisterModalOpen(false)}
                >
                  Go to Sign In &rarr;
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
