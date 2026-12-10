import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronRight,
  Clock,
  Megaphone,
  Monitor,
  Plus,
  ShieldCheck,
} from 'lucide-react';
import PaskilLogo from '../components/common/PaskilLogo.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import heroCampusBg from '../assets/hero-campus.jpg';
import '../styles/pages/landing.css';

const SHOWCASE_TILES = [
  {
    rank: '1',
    tag: 'ACADEMICS',
    title: 'Academic Advisories',
    summary: 'Enrollment dates, exam schedules, and official registrar memoranda.',
    tone: 'lime',
  },
  {
    rank: '2',
    tag: 'EVENTS',
    title: 'Campus Events',
    summary: 'Seminars, assemblies, competitions, and university-wide programs.',
    tone: 'ivory',
  },
  {
    rank: '3',
    tag: 'ORGANIZATIONS',
    title: 'Student Organizations',
    summary: 'Accredited org updates, recruitment drives, and college activities.',
    tone: 'violet',
  },
  {
    rank: '4',
    tag: 'ALERTS',
    title: 'Urgent Bulletins',
    summary: 'Priority weather advisories, schedule shifts, and safety notices.',
    tone: 'coral',
  },
];

const REASONS = [
  {
    title: 'Publish from one portal',
    description:
      'Compose, edit, and organize announcements for colleges and offices from a single web workspace.',
    icon: Megaphone,
    accent: 'lime',
  },
  {
    title: 'Built-in publisher review',
    description:
      'Separate content creation from approval so only verified campus notices reach public screens.',
    icon: ShieldCheck,
    accent: 'violet',
  },
  {
    title: 'Schedule & auto-expire',
    description:
      'Set exact start and expiration windows so completed events retire automatically without manual cleanup.',
    icon: Clock,
    accent: 'ivory',
  },
  {
    title: 'Targeted campus screens',
    description:
      'Pair physical lobby and hallway displays securely and deliver each bulletin only to assigned locations.',
    icon: Monitor,
    accent: 'coral',
  },
];

const FAQS = [
  {
    q: 'What is PASKIL?',
    a: 'PASKIL is a centralized campus bulletin board and digital signage management system. Authorized university personnel use it to create, review, schedule, and distribute announcements to digital displays across campus.',
  },
  {
    q: 'Who can sign up for an account?',
    a: 'College staff, administrative offices, faculty advisers, and representatives of accredited student organizations can submit a Sign Up request. A Campus Administrator reviews and approves access before login is enabled.',
  },
  {
    q: 'How do announcements get approved?',
    a: 'Content managers draft and submit announcements for moderation. Authorized publishers review each submission and either approve it for display assignment or return it for revision.',
  },
  {
    q: 'How do campus screens connect to PASKIL?',
    a: 'Each campus screen is registered by an administrator and enrolled using a time-limited pairing code. Once paired, the screen authenticates with its own credentials and retrieves only its assigned approved announcements.',
  },
  {
    q: 'What happens when an announcement expires?',
    a: 'PASKIL evaluates each announcement’s configured schedule automatically. Once the expiration time passes, the announcement is no longer served as active content to campus screens.',
  },
];

export default function Landing() {
  const { user } = useAuth();
  const [openFaq, setOpenFaq] = useState(0);

  const toggleFaq = (idx) => {
    setOpenFaq((prev) => (prev === idx ? -1 : idx));
  };

  return (
    <div className="landing-page">
      <a href="#landing-main" className="skip-link">
        Skip to main content
      </a>

      {/* Full-bleed cinematic hero */}
      <section className="landing-hero">
        <div
          className="landing-hero-bg"
          style={{ backgroundImage: `url(${heroCampusBg})` }}
          aria-hidden="true"
        />
        <div className="landing-hero-scrim" aria-hidden="true" />

        <header className="landing-topbar">
          <div className="landing-container landing-topbar-inner">
            <Link to="/" className="landing-brand" aria-label="PASKIL Home">
              <PaskilLogo tagline={false} />
            </Link>

            <div className="landing-topbar-actions">
              {user ? (
                <Link to="/dashboard" className="landing-btn landing-btn-lime">
                  Open Dashboard
                </Link>
              ) : (
                <>
                  <Link to="/login?mode=signup" className="landing-btn landing-btn-glass">
                    Sign Up
                  </Link>
                  <Link to="/login" className="landing-btn landing-btn-lime">
                    Sign In
                  </Link>
                </>
              )}
            </div>
          </div>
        </header>

        <div id="landing-main" className="landing-container landing-hero-content" tabIndex={-1}>
          <h1>
            Every campus notice,
            <br />
            across every screen.
          </h1>
          <p className="landing-hero-sub">
            Centralized announcements for colleges, offices, and student organizations.
          </p>
          <p className="landing-hero-prompt">
            Ready to publish? Sign in with your institutional account or request access.
          </p>

          <div className="landing-hero-cta">
            {user ? (
              <Link to="/dashboard" className="landing-btn landing-btn-lime landing-btn-xl">
                Open Dashboard
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link to="/login" className="landing-btn landing-btn-lime landing-btn-xl">
                  Sign In
                  <ChevronRight size={20} aria-hidden="true" />
                </Link>
                <Link to="/login?mode=signup" className="landing-btn landing-btn-glass landing-btn-xl">
                  Sign Up
                </Link>
              </>
            )}
          </div>
        </div>

        <div className="landing-hero-curve" aria-hidden="true" />
      </section>

      {/* Section 2: Featured Campus Content Rail (Netflix-inspired numbered showcase) */}
      <section className="landing-section">
        <div className="landing-container">
          <h2 className="landing-section-title">What Runs on PASKIL</h2>

          <div className="landing-rail-grid">
            {SHOWCASE_TILES.map((tile) => (
              <article key={tile.rank} className={`landing-tile landing-tile-${tile.tone}`}>
                <div className="landing-tile-top">
                  <span className="landing-tile-tag">{tile.tag}</span>
                </div>
                <div className="landing-tile-body">
                  <h3>{tile.title}</h3>
                  <p>{tile.summary}</p>
                </div>
                <span className="landing-tile-rank" aria-hidden="true">
                  {tile.rank}
                </span>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Section 3: More Reasons to Use PASKIL */}
      <section className="landing-section">
        <div className="landing-container">
          <h2 className="landing-section-title">More Reasons to Use PASKIL</h2>

          <div className="landing-reasons-grid">
            {REASONS.map((item) => {
              const Icon = item.icon;
              return (
                <article key={item.title} className="landing-reason-card">
                  <h3>{item.title}</h3>
                  <p>{item.description}</p>
                  <span
                    className={`landing-reason-icon landing-reason-icon-${item.accent}`}
                    aria-hidden="true"
                  >
                    <Icon size={24} />
                  </span>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 4: Frequently Asked Questions */}
      <section id="faq" className="landing-section">
        <div className="landing-container">
          <h2 className="landing-section-title">Frequently Asked Questions</h2>

          <div className="landing-faq-list">
            {FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="landing-faq-item">
                  <button
                    type="button"
                    className="landing-faq-trigger"
                    aria-expanded={isOpen}
                    onClick={() => toggleFaq(idx)}
                  >
                    <span>{item.q}</span>
                    <Plus
                      size={22}
                      className={`landing-faq-plus ${isOpen ? 'open' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div className="landing-faq-panel">
                      <p>{item.a}</p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Closing CTA */}
      <section className="landing-closing">
        <div className="landing-container landing-closing-inner">
          <p>Ready to manage your campus announcements? Sign in or request an institutional account.</p>
          <div className="landing-hero-cta">
            {user ? (
              <Link to="/dashboard" className="landing-btn landing-btn-lime landing-btn-xl">
                Open Dashboard
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
            ) : (
              <>
                <Link to="/login" className="landing-btn landing-btn-lime landing-btn-xl">
                  Sign In
                  <ChevronRight size={20} aria-hidden="true" />
                </Link>
                <Link to="/login?mode=signup" className="landing-btn landing-btn-glass landing-btn-xl">
                  Sign Up
                </Link>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="landing-footer">
        <div className="landing-container landing-footer-inner">
          <div className="landing-footer-brand">
            <PaskilLogo tagline={true} />
          </div>

          <nav className="landing-footer-links" aria-label="Footer navigation">
            <a href="#faq">FAQ</a>
            {user ? (
              <Link to="/dashboard">Dashboard</Link>
            ) : (
              <>
                <Link to="/login">Sign In</Link>
                <Link to="/login?mode=signup">Sign Up</Link>
              </>
            )}
          </nav>
        </div>

        <div className="landing-container landing-footer-copy">
          <span>PASKIL — Campus Bulletin Board &amp; Digital Signage System</span>
        </div>
      </footer>
    </div>
  );
}
