import React, { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import PaskilLogo from '../components/common/PaskilLogo.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import { MOCK_ANNOUNCEMENTS, MOCK_DISPLAYS } from '../mocks/mockData.js';
import api from '../services/api.js';
import {
  Tv,
  Monitor,
  Search,
  Calendar,
  MapPin,
  Clock,
  X,
  Menu,
  ShieldCheck,
  CheckCircle2,
  Megaphone,
  Lock,
  ExternalLink
} from 'lucide-react';

export default function Landing() {
  // State for announcements and displays
  const [announcements, setAnnouncements] = useState(MOCK_ANNOUNCEMENTS);
  const [displays, setDisplays] = useState(MOCK_DISPLAYS);

  // Search and filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [displayFilter, setDisplayFilter] = useState('all');

  // UI modal and menu states
  const [selectedAnnouncement, setSelectedAnnouncement] = useState(null);
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Fetch announcements and displays from public-accessible endpoints; fallback to mock data
  useEffect(() => {
    let isMounted = true;

    async function loadData() {
      try {
        const [annRes, dispRes] = await Promise.allSettled([
          api.get('/announcements'),
          api.get('/displays'),
        ]);

        if (isMounted) {
          if (annRes.status === 'fulfilled' && Array.isArray(annRes.value?.announcements || annRes.value)) {
            setAnnouncements(annRes.value.announcements || annRes.value);
          }
          if (dispRes.status === 'fulfilled' && Array.isArray(dispRes.value?.displays || dispRes.value)) {
            setDisplays(dispRes.value.displays || dispRes.value);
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

  const pad = (n) => String(n).padStart(2, '0');

  return (
    <div className="landing-public-shell">
      {/* -------------------------------------------------------------------- */}
      {/* 1. Staging PASKIL Top Prototype Header */}
      {/* -------------------------------------------------------------------- */}
      <header className="prototype-header landing-top-bar">
        <div className="prototype-label">
          <Link to="/" style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '14px' }}>
            <PaskilLogo tagline={false} />
            <div className="landing-bar-text">
              <strong style={{ color: '#fff', fontSize: '13px', letterSpacing: '-0.02em' }}>
                Campus Bulletin Board
              </strong>
              <span style={{ color: '#9ca5b3', fontSize: '11px', display: 'block' }}>
                Public Signage Portal
              </span>
            </div>
          </Link>

          <div className="prototype-status landing-desktop-only">
            <span></span>
            <strong>NETWORK ONLINE</strong>
          </div>
        </div>

        <nav className="landing-header-actions">
          <Link
            to="/live"
            className="wire-button landing-desktop-only"
            style={{ color: '#fff', borderColor: '#3d4859' }}
            title="Launch fullscreen digital kiosk screen"
          >
            <Tv size={14} />
            <span>Live Screen</span>
          </Link>

          <div className="landing-auth-buttons">
            <Link to="/login" className="wire-button landing-header-signin" style={{ color: '#fff', borderColor: '#3d4859' }}>
              Sign In
            </Link>
            <Link to="/login?mode=signup" className="wire-button dark landing-header-signup">
              <span className="signup-label-full">Sign Up / Register</span>
              <span className="signup-label-short">Sign Up</span>
              <span className="signup-arrow"> →</span>
            </Link>
          </div>

          <button
            type="button"
            className="wire-button landing-mobile-toggle"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            aria-label="Toggle navigation menu"
            style={{ color: '#fff', borderColor: '#3d4859', padding: '6px 10px' }}
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </nav>
      </header>

      {/* Mobile drawer menu */}
      {mobileMenuOpen && (
        <div className="sketch-box landing-mobile-drawer">
          <a href="#announcements" onClick={() => setMobileMenuOpen(false)}>
            Browse Notices ({announcements.length})
          </a>
          <a href="#screens" onClick={() => setMobileMenuOpen(false)}>
            Connected Displays ({displays.length})
          </a>
          <Link to="/live" onClick={() => setMobileMenuOpen(false)}>
            Live Kiosk Screen
          </Link>
        </div>
      )}

      <main className="landing-main-content">
        {/* -------------------------------------------------------------------- */}
        {/* 2. Signature PASKIL Welcome / Hero Section */}
        {/* -------------------------------------------------------------------- */}
        <section className="sketch-box landing-hero-card">
          <div className="page-heading" style={{ marginBottom: '12px' }}>
            <div>
              <div className="eyebrow">CAMPUS BULLETIN SYSTEM / PUBLIC WELCOME PORTAL</div>
              <h1 className="landing-hero-h1">
                Make campus announcements
                <br />
                <em>impossible to miss.</em>
              </h1>
              <p className="page-description" style={{ maxWidth: '720px', fontSize: '14px', lineHeight: 1.6, marginTop: '8px' }}>
                One centralized digital bulletin network connecting students, faculty, and
                physical display screens across all university buildings. Review active academic
                notices or access the administrator control room.
              </p>
            </div>
          </div>

          <div className="landing-hero-cta-bar">
            <a href="#announcements" className="wire-button dark landing-hero-btn" style={{ padding: '10px 22px', fontSize: '13px' }}>
              <Search size={15} style={{ marginRight: '6px' }} />
              Browse Campus Bulletins <span>↓</span>
            </a>
            <Link to="/live" className="wire-button landing-hero-btn" style={{ padding: '10px 22px', fontSize: '13px' }}>
              <Tv size={15} style={{ marginRight: '6px' }} />
              Launch Live Screen
            </Link>
            <a href="#screens" className="hero-subtle-link" style={{ fontSize: '12px', color: 'var(--muted)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '8px 12px' }}>
              <Monitor size={13} />
              <span>Connected Displays ({displays.length}) ↓</span>
            </a>
          </div>
        </section>

        {/* -------------------------------------------------------------------- */}
        {/* 3. Staging Summary Metrics Grid */}
        {/* -------------------------------------------------------------------- */}
        <div className="summary-grid" style={{ marginBottom: '24px' }}>
          <div className="sketch-box summary lime">
            <span>Live broadcasts</span>
            <strong>{pad(activeCount)}</strong>
            <small>Active on paired screens</small>
          </div>

          <div className="sketch-box summary paper">
            <span>Queued schedule</span>
            <strong>{pad(scheduledCount)}</strong>
            <small>Pending start dates</small>
          </div>

          <div className="sketch-box summary ink">
            <span>Display fleet</span>
            <strong>{pad(onlineDisplaysCount)}/{pad(displays.length)}</strong>
            <small>{onlineDisplaysCount} screens online now</small>
          </div>

          <div className="sketch-box summary paper">
            <span>Total bulletins</span>
            <strong>{pad(announcements.length)}</strong>
            <small>Active campus notices</small>
          </div>
        </div>

        {/* -------------------------------------------------------------------- */}
        {/* 4. Active Announcements Section */}
        {/* -------------------------------------------------------------------- */}
        <section id="announcements" className="sketch-box landing-feed-section">
          <div className="block-header" style={{ marginBottom: '16px' }}>
            <div>
              <div className="eyebrow" style={{ marginBottom: '2px' }}>OFFICIAL UNIVERSITY NOTICES</div>
              <h2 style={{ margin: '0', fontSize: '20px', letterSpacing: '-0.02em', fontFamily: 'var(--font-display, "Space Grotesk")' }}>
                Available Campus Announcements
              </h2>
            </div>
            <span style={{ fontSize: '11px', color: 'var(--muted)', fontWeight: 600 }}>
              Showing {filteredAnnouncements.length} of {announcements.length} bulletins
            </span>
          </div>

          {/* Staging Search & Filter Bar */}
          <div className="landing-filters-row">
            <div style={{ position: 'relative', flex: 1 }}>
              <Search size={15} style={{ position: 'absolute', left: '12px', top: '14px', color: 'var(--muted)' }} />
              <input
                className="field"
                type="text"
                placeholder="Search bulletins by title, keyword, or body..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: '36px' }}
              />
            </div>

            <select
              className="field"
              value={displayFilter}
              onChange={(e) => setDisplayFilter(e.target.value)}
              style={{ maxWidth: '240px', cursor: 'pointer' }}
            >
              <option value="all">All Campus Locations</option>
              {displays.map((disp) => (
                <option key={disp.id} value={disp.id}>
                  {disp.name} ({disp.location})
                </option>
              ))}
            </select>
          </div>

          {/* Staging Page Tabs */}
          <div className="page-tabs" style={{ margin: '16px 0', border: '1px solid var(--line)', borderRadius: '8px' }}>
            <button
              type="button"
              className={statusFilter === 'all' ? 'selected' : ''}
              onClick={() => setStatusFilter('all')}
            >
              ALL <span>({announcements.length})</span>
            </button>
            <button
              type="button"
              className={statusFilter === 'active' ? 'selected' : ''}
              onClick={() => setStatusFilter('active')}
            >
              ACTIVE <span>({activeCount})</span>
            </button>
            <button
              type="button"
              className={statusFilter === 'scheduled' ? 'selected' : ''}
              onClick={() => setStatusFilter('scheduled')}
            >
              SCHEDULED <span>({scheduledCount})</span>
            </button>
            <button
              type="button"
              className={statusFilter === 'expired' ? 'selected' : ''}
              onClick={() => setStatusFilter('expired')}
            >
              EXPIRED
            </button>
          </div>

          {/* Cards Grid */}
          {filteredAnnouncements.length === 0 ? (
            <EmptyState
              compact
              icon={<Megaphone size={24} />}
              title="No announcements found"
              description="No announcements match your search query or location filter."
              actionLabel="Reset Search Filters"
              onAction={() => {
                setSearchQuery('');
                setStatusFilter('all');
                setDisplayFilter('all');
              }}
            />
          ) : (
            <div className="landing-cards-grid">
              {filteredAnnouncements.map((item) => {
                const status = (item.status || 'active').toLowerCase();
                return (
                  <div
                    key={item.id}
                    className="sketch-box landing-notice-card clickable-box"
                    onClick={() => setSelectedAnnouncement(item)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setSelectedAnnouncement(item);
                    }}
                  >
                    {item.image_url ? (
                      <div className="landing-card-thumb">
                        <img
                          src={item.image_url}
                          alt={item.title}
                          onError={(e) => {
                            e.currentTarget.style.display = 'none';
                          }}
                        />
                      </div>
                    ) : (
                      <div className="landing-card-thumb placeholder">
                        <Megaphone size={20} color="var(--muted)" />
                        <span style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.06em', color: 'var(--muted)' }}>
                          OFFICIAL BULLETIN
                        </span>
                      </div>
                    )}

                    <div className="landing-card-body">
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px', marginBottom: '6px' }}>
                        <strong className="landing-card-title">{item.title}</strong>
                        <span className={`broadcast-status ${status}`} style={{ flexShrink: 0 }}>
                          {status.toUpperCase()}
                        </span>
                      </div>

                      <p className="landing-card-snippet">{item.body}</p>

                      <div className="landing-card-meta">
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: 'var(--muted)' }}>
                          <Calendar size={12} />
                          <span>
                            {item.starts_at ? new Date(item.starts_at).toLocaleDateString() : 'Immediate'} &mdash;{' '}
                            {item.ends_at ? new Date(item.ends_at).toLocaleDateString() : 'Permanent'}
                          </span>
                        </div>

                        {item.assigned_displays && item.assigned_displays.length > 0 && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap', marginTop: '4px' }}>
                            <MapPin size={11} color="var(--muted)" />
                            {item.assigned_displays.map((disp, i) => (
                              <span key={disp.id || i} className="display-pill" style={{ fontSize: '10px', padding: '1px 6px', background: 'var(--paper)', border: '1px solid var(--line)', borderRadius: '4px' }}>
                                {disp.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* -------------------------------------------------------------------- */}
        {/* 5. Connected Display Fleet Showcase */}
        {/* -------------------------------------------------------------------- */}
        <section id="screens" className="sketch-box fleet-panel" style={{ marginBottom: '24px' }}>
          <div className="block-header">
            <div>
              <div className="eyebrow">PHYSICAL SCREEN NETWORK</div>
              <strong style={{ fontSize: '16px' }}>Campus Display Monitors</strong>
            </div>
            <Link to="/live" className="wire-button" style={{ fontSize: '11px', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              <span>View Fullscreen Screen</span>
              <ExternalLink size={12} />
            </Link>
          </div>

          <div className="fleet-grid">
            {displays.map((d) => (
              <div className="fleet-card" key={d.id || d.name}>
                <div className="fleet-card-top">
                  <Monitor size={14} />
                  <span className={`fleet-badge ${d.is_online ? 'online' : 'offline'}`}>
                    {d.is_online ? 'ONLINE' : 'OFFLINE'}
                  </span>
                </div>
                <strong>{d.name}</strong>
                <small>{d.location || 'Campus Facility'} • {d.college || d.department || 'Campus-Wide'}</small>
                <div className="fleet-meta">
                  <Clock size={11} />
                  <span>{d.rotation_seconds || d.rotation_speed || 10}s cycle</span>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* -------------------------------------------------------------------- */}
        {/* 6. Administrator Access & Authorization Card */}
        {/* -------------------------------------------------------------------- */}
        <section className="sketch-box landing-auth-section">
          <div className="landing-auth-cta-grid">
            <div>
              <div className="eyebrow">AUTHORIZATION & SECURITY</div>
              <h2 style={{ margin: '4px 0 10px', fontSize: '22px', letterSpacing: '-0.025em', fontFamily: 'var(--font-display, "Space Grotesk")' }}>
                University Administrator Access
              </h2>
              <p style={{ fontSize: '13px', color: 'var(--muted)', lineHeight: 1.6, maxWidth: '580px', margin: 0 }}>
                Announcement publishing, schedule triggers, and TV monitor pairing are restricted to
                authorized college coordinators and lead university administrators.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                  <CheckCircle2 size={15} color="#15803d" />
                  <span>SQL-authenticated university credentials (<code>@wmsu.edu.ph</code>)</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                  <CheckCircle2 size={15} color="#15803d" />
                  <span>Hardware pairing tokens for physical signage displays</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                  <CheckCircle2 size={15} color="#15803d" />
                  <span>College-scoped announcement moderation & audit tracking</span>
                </div>
              </div>
            </div>

            <div className="sketch-box landing-auth-card">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldCheck size={18} color="var(--blue, #3158de)" />
                <strong style={{ fontSize: '13px' }}>Sign In or Request Credentials</strong>
              </div>
              <p style={{ fontSize: '12px', color: 'var(--muted)', margin: 0, lineHeight: 1.5 }}>
                Have an institutional account? Sign in directly to manage broadcasts. Need access? Submit an administrator access request.
              </p>

              <div className="landing-auth-card-actions">
                <Link to="/login" className="wire-button dark">
                  Sign In <span>→</span>
                </Link>
                <Link to="/login?mode=signup" className="wire-button">
                  Sign Up / Register
                </Link>
              </div>

              <button
                type="button"
                style={{ background: 'none', border: 'none', color: 'var(--muted)', fontSize: '11px', textDecoration: 'underline', cursor: 'pointer', textAlign: 'left', padding: '0', marginTop: '4px' }}
                onClick={() => setIsRegisterModalOpen(true)}
              >
                Read institutional account policy
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* -------------------------------------------------------------------- */}
      {/* 7. Staging PASKIL Footer */}
      {/* -------------------------------------------------------------------- */}
      <footer className="landing-footer">
        <div className="landing-footer-main">
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <PaskilLogo tagline={false} />
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <strong style={{ color: '#fff', fontSize: '12px' }}>PASKIL Digital Signage System</strong>
              <small style={{ color: '#8292a4', fontSize: '11px' }}>Campus Bulletin Network Platform</small>
            </div>
          </div>

          <div className="landing-footer-links">
            <a href="#announcements">Campus Notices</a>
            <a href="#screens">Display Fleet</a>
            <Link to="/live">Live Kiosk Screen</Link>
          </div>
        </div>

        <div className="landing-footer-bottom">
          <span>&copy; {new Date().getFullYear()} PASKIL Campus Digital Bulletin Board System</span>
          <span>PostgreSQL Architecture &bull; Express REST API &bull; Vite React Engine</span>
        </div>
      </footer>

      {/* -------------------------------------------------------------------- */}
      {/* 8. Announcement Detail Modal */}
      {/* -------------------------------------------------------------------- */}
      {selectedAnnouncement && (
        <div className="landing-modal-backdrop" onClick={() => setSelectedAnnouncement(null)}>
          <div className="sketch-box landing-modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="block-header" style={{ borderBottom: '1px solid var(--line)', paddingBottom: '12px' }}>
              <span className={`broadcast-status ${(selectedAnnouncement.status || 'active').toLowerCase()}`}>
                {(selectedAnnouncement.status || 'active').toUpperCase()}
              </span>
              <button
                type="button"
                className="wire-button"
                onClick={() => setSelectedAnnouncement(null)}
                style={{ minHeight: '28px', padding: '2px 8px' }}
              >
                Close ✕
              </button>
            </div>

            <div style={{ padding: '16px 0' }}>
              {selectedAnnouncement.image_url && (
                <div style={{ maxHeight: '280px', overflow: 'hidden', borderRadius: '8px', border: '1px solid var(--line)', marginBottom: '16px' }}>
                  <img src={selectedAnnouncement.image_url} alt={selectedAnnouncement.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                </div>
              )}

              <h2 style={{ fontSize: '20px', letterSpacing: '-0.02em', margin: '0 0 10px', fontFamily: 'var(--font-display, "Space Grotesk")' }}>
                {selectedAnnouncement.title}
              </h2>

              <p style={{ fontSize: '13px', lineHeight: 1.6, color: 'var(--ink)' }}>
                {selectedAnnouncement.body}
              </p>

              <div style={{ borderTop: '1px solid var(--line)', paddingTop: '12px', marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px', color: 'var(--muted)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Calendar size={13} />
                  <span>
                    Valid: {selectedAnnouncement.starts_at ? new Date(selectedAnnouncement.starts_at).toLocaleString() : 'Immediate'} &mdash; {selectedAnnouncement.ends_at ? new Date(selectedAnnouncement.ends_at).toLocaleString() : 'Permanent'}
                  </span>
                </div>
                {selectedAnnouncement.assigned_displays && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                    <MapPin size={13} />
                    <span>Locations:</span>
                    {selectedAnnouncement.assigned_displays.map((disp, i) => (
                      <span key={disp.id || i} style={{ padding: '1px 6px', background: 'var(--paper)', border: '1px solid var(--line)', borderRadius: '4px', fontSize: '11px', color: 'var(--ink)' }}>
                        {disp.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: '1px solid var(--line)', paddingTop: '12px' }}>
              <button type="button" className="wire-button dark" onClick={() => setSelectedAnnouncement(null)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* -------------------------------------------------------------------- */}
      {/* 9. Registration Policy Info Modal */}
      {/* -------------------------------------------------------------------- */}
      {isRegisterModalOpen && (
        <div className="landing-modal-backdrop" onClick={() => setIsRegisterModalOpen(false)}>
          <div className="sketch-box landing-modal-box" style={{ maxWidth: '520px' }} onClick={(e) => e.stopPropagation()}>
            <div className="block-header" style={{ borderBottom: '1px solid var(--line)', paddingBottom: '12px' }}>
              <strong style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Lock size={15} />
                Administrator Access Policy
              </strong>
              <button
                type="button"
                className="wire-button"
                onClick={() => setIsRegisterModalOpen(false)}
                style={{ minHeight: '28px', padding: '2px 8px' }}
              >
                Close ✕
              </button>
            </div>

            <div style={{ padding: '16px 0', fontSize: '13px', lineHeight: 1.6 }}>
              <p style={{ margin: '0 0 12px', color: 'var(--muted)' }}>
                Physical digital kiosks broadcast directly to university hallways and facilities.
                To prevent unauthorized or fraudulent content, self-registration requests must be approved by the Lead Campus Administrator.
              </p>

              <div className="sketch-box" style={{ background: 'var(--paper)', padding: '14px', borderRadius: '8px' }}>
                <strong style={{ fontSize: '12px' }}>How to obtain credentials:</strong>
                <ol style={{ paddingLeft: '18px', margin: '8px 0 0', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12px' }}>
                  <li>Submit your account request with your university email (<code>@wmsu.edu.ph</code>).</li>
                  <li>The Lead Administrator reviews your department or college coordinator role.</li>
                  <li>Upon approval, sign in directly to publish and manage campus displays.</li>
                </ol>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--line)', paddingTop: '12px', gap: '10px' }}>
              <button type="button" className="wire-button" onClick={() => setIsRegisterModalOpen(false)}>
                Dismiss
              </button>
              <Link to="/login?mode=signup" className="wire-button dark" onClick={() => setIsRegisterModalOpen(false)}>
                Go to Sign Up Request <span>→</span>
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
