import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Megaphone, Share2, CheckCircle2, Monitor, Eye, Pencil, Trash2, Star, CheckCircle, XCircle, Ban, Send, SlidersHorizontal, ChevronLeft, ChevronDown, ChevronRight, Search, LayoutGrid, List, BadgeCheck, Radio, Film } from 'lucide-react';
import AnnouncementForm from '../components/announcements/AnnouncementForm.jsx';
import AnnouncementPreview from '../components/announcements/AnnouncementPreview.jsx';
import AssignDisplayModal from '../components/announcements/AssignDisplayModal.jsx';
import FacebookShareModal from '../components/announcements/FacebookShareModal.jsx';
import CrossUnitRequestModal from '../components/announcements/CrossUnitRequestModal.jsx';
import PublishRequestsPanel from '../components/announcements/PublishRequestsPanel.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CardActionMenu from '../components/common/CardActionMenu.jsx';
import CustomSelect from '../components/common/CustomSelect.jsx';
import Pagination from '../components/common/Pagination.jsx';
import ConfirmModal from '../components/common/ConfirmModal.jsx';
import { MOCK_ANNOUNCEMENTS, MOCK_DISPLAYS } from '../mocks/mockData.js';
import api from '../services/api.js';
import { getImageUrl } from '../utils/imageUrl.js';
import { useColleges } from '../utils/colleges.js';
import { STATUS_LABELS, getStatusKey, matchesStatusFilter } from '../utils/announcementStatus.js';
import { getTemplate } from '../components/announcements/templates/templateRegistry.js';

// RFC 4180: wrap every field in quotes and double any embedded quotes.
const csvField = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;

const PRIORITY_LABELS = { priority: 'Priority', emergency: 'Emergency' };

function scheduleBadgeText(item) {
  const parts = [];
  if (item.starts_at && new Date(item.starts_at).getTime() > Date.now()) {
    parts.push(`Starts ${new Date(item.starts_at).toLocaleDateString()}`);
  }
  if (item.daily_start_time && item.daily_end_time) {
    parts.push(`${String(item.daily_start_time).slice(0, 5)}–${String(item.daily_end_time).slice(0, 5)}`);
  }
  if (item.playback_duration) parts.push(`${item.playback_duration}s`);
  return parts.join(' · ');
}

// Only an upcoming or already-passed end date is worth showing; "permanent" is the default.
function getExpiryNote(endsAt, rawStatus) {
  if (!endsAt || ['draft', 'expired', 'rejected', 'taken_down'].includes(rawStatus)) return null;
  const endMs = new Date(endsAt).getTime();
  if (Number.isNaN(endMs)) return null;
  const detail = new Date(endMs).toLocaleDateString();
  const diff = endMs - Date.now();
  if (diff <= 0) return { text: 'End date passed', detail, soon: true };
  if (diff < 3600000) return { text: 'Expires in under 1h', detail, soon: true };
  if (diff < 86400000) return { text: `Expires in ${Math.ceil(diff / 3600000)}h`, detail, soon: true };
  const days = Math.ceil(diff / 86400000);
  return { text: `Expires in ${days}d`, detail, soon: days <= 3 };
}

function readCampusUser() {
  try {
    return JSON.parse(localStorage.getItem('campus_user') || 'null');
  } catch (e) {
    return null;
  }
}

function isCampusWide(item) {
  const t = String(item?.target_college || '').trim().toLowerCase();
  return t === '' || t === 'all' || t === 'campus-wide';
}

// First frame of an uploaded video, with a length badge, for list and card thumbnails
function VideoThumb({ item }) {
  const seconds = Math.round(Number(item.video_duration) || 0);
  return (
    <div className="thumb-video">
      <video src={`${getImageUrl(item.video_url)}#t=0.5`} muted playsInline preload="metadata" aria-label={item.title} />
      <span className="thumb-video-badge">
        <Film size={11} aria-hidden="true" />
        {seconds > 0 ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Video'}
      </span>
    </div>
  );
}

const READ_ONLY_TITLE = 'Only Campus Admins can modify Campus-Wide announcements';

function canModerateAnnouncement(user, item) {
  if (!user || !item) return false;
  const isLead = user.scope_code === 'ALL';
  const canPublish = Boolean(user.can_publish || isLead);
  if (!canPublish) return false;
  if (isLead) return true;
  const target = String(item?.target_scope || item?.target_college || '').trim().toUpperCase();
  if (!target || target === 'ALL' || target === 'CAMPUS-WIDE') return false;
  const userScope = String(user.scope_code || '').trim().toUpperCase();
  const allowed = Array.isArray(user.allowed_colleges) && user.allowed_colleges.length > 0
    ? user.allowed_colleges.map((c) => String(c).toUpperCase())
    : [userScope];
  return allowed.includes(target);
}

// Fetches announcements and displays together; falls back to demo data when the API is unreachable.
async function loadAnnouncementData() {
  try {
    const [annRes, dispRes] = await Promise.allSettled([
      api.get('/announcements'),
      api.get('/displays'),
    ]);
    const annOk = annRes.status === 'fulfilled' && annRes.value?.announcements;
    const dispOk = dispRes.status === 'fulfilled' && dispRes.value?.displays;
    return {
      announcements: annOk ? annRes.value.announcements : MOCK_ANNOUNCEMENTS,
      displays: dispOk ? dispRes.value.displays : MOCK_DISPLAYS,
      offline: !annOk || !dispOk,
    };
  } catch {
    return { announcements: MOCK_ANNOUNCEMENTS, displays: MOCK_DISPLAYS, offline: true };
  }
}

export default function Announcements() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [currentUser, setCurrentUser] = useState(readCampusUser);
  useEffect(() => {
    const sync = () => setCurrentUser(readCampusUser());
    window.addEventListener('campus_user_updated', sync);
    return () => window.removeEventListener('campus_user_updated', sync);
  }, []);
  const isLeadAdmin = (Boolean(currentUser?.can_manage_users) && currentUser?.scope_code === 'ALL');
  const [announcements, setAnnouncements] = useState([]);
  const [displays, setDisplays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiOffline, setApiOffline] = useState(false);
  const [actionError, setActionError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [displayFilter, setDisplayFilter] = useState('All');
  const [collegeFilter, setCollegeFilter] = useState('All');
  const [contentLayout, setContentLayout] = useState('table');
  const [contentPage, setContentPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [sortBy, setSortBy] = useState('newest');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitsOpen, setUnitsOpen] = useState(true);
  const [displaysOpen, setDisplaysOpen] = useState(true);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState(null);
  const [previewData, setPreviewData] = useState(null);

  const [assigningAnnouncement, setAssigningAnnouncement] = useState(null);
  const [savingAssign, setSavingAssign] = useState(false);
  const [fbShareTarget, setFbShareTarget] = useState(null);
  const [crossUnitTarget, setCrossUnitTarget] = useState(null);
  const [requestsRefreshKey, setRequestsRefreshKey] = useState(0);

  const { getOptions: getCollegeOptions, formatLabel } = useColleges();
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [alertModal, setAlertModal] = useState(null);
  const [togglingPriorityId, setTogglingPriorityId] = useState(null);
  const [approvingId, setApprovingId] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [takedownTarget, setTakedownTarget] = useState(null);
  const [moderationReason, setModerationReason] = useState('');

  const applyAnnouncementData = (data) => {
    setAnnouncements(data.announcements);
    setDisplays(data.displays);
    setApiOffline(data.offline);
    setLoading(false);
  };

  const fetchAnnouncements = async () => {
    setLoading(true);
    applyAnnouncementData(await loadAnnouncementData());
  };

  useEffect(() => {
    let cancelled = false;
    loadAnnouncementData().then((data) => {
      if (cancelled) return;
      setAnnouncements(data.announcements);
      setDisplays(data.displays);
      setApiOffline(data.offline);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Support deep-links from Dashboard (?new=1 or ?edit=<id>), Displays (?newForDisplay=<id>), and Notifications (?status=pending).
  // A deep link is a one-shot command: it is applied once during render (guarded by the URL string), then the
  // effect below clears it from the URL. An ?edit link waits until announcements have loaded.
  const deepLinkKey = searchParams.toString();
  const [consumedDeepLink, setConsumedDeepLink] = useState('');
  if (!deepLinkKey) {
    // URL cleared: forget the last link so following the same link again works.
    if (consumedDeepLink) setConsumedDeepLink('');
  } else if (deepLinkKey !== consumedDeepLink) {
    const statusParam = searchParams.get('status');
    const newForDisplay = searchParams.get('newForDisplay');
    const editId = searchParams.get('edit');
    if (statusParam === 'pending') {
      setStatusFilter('Pending');
      setConsumedDeepLink(deepLinkKey);
    } else if (searchParams.get('new') === '1') {
      setEditingAnnouncement(null);
      setIsFormOpen(true);
      setConsumedDeepLink(deepLinkKey);
    } else if (newForDisplay) {
      const matched = displays.find((d) => String(d.id) === String(newForDisplay));
      const resolvedId = matched
        ? matched.id
        : (/^\d+$/.test(newForDisplay) ? Number(newForDisplay) : newForDisplay);
      setEditingAnnouncement({ assigned_displays: [resolvedId] });
      setIsFormOpen(true);
      setConsumedDeepLink(deepLinkKey);
    } else if (editId && announcements.length > 0) {
      const match = announcements.find((a) => String(a.id) === String(editId));
      if (match) {
        const readOnly = !isLeadAdmin && isCampusWide(match);
        const isOwner = Boolean(currentUser?.id && match.author_id === currentUser.id);
        const isTakenDown = (match.display_status || '') === 'taken_down';
        const canEdit = !readOnly && (isLeadAdmin || currentUser?.can_publish || isOwner) && !(isTakenDown && !currentUser?.can_publish);
        if (canEdit) {
          setEditingAnnouncement(match);
          setIsFormOpen(true);
        }
      }
      setConsumedDeepLink(deepLinkKey);
    }
  }

  useEffect(() => {
    if (consumedDeepLink && consumedDeepLink === deepLinkKey) {
      setSearchParams({}, { replace: true });
    }
  }, [consumedDeepLink, deepLinkKey, setSearchParams]);

  const collegeOptions = useMemo(() => {
    if (!isLeadAdmin) {
      const raw = Array.isArray(currentUser?.allowed_colleges) && currentUser.allowed_colleges.length > 0
        ? currentUser.allowed_colleges
        : (currentUser?.college ? [currentUser.college] : []);
      const scoped = raw.filter((c) => c && c !== 'ALL' && c !== 'Campus-Wide');
      return [
        { value: 'All', label: 'All Visible Notices', shortLabel: 'All Visible' },
        ...scoped.map((c) => ({ value: c, label: formatLabel(c), shortLabel: c })),
        { value: 'Campus-Wide', label: 'Campus-Wide (Read-only)', shortLabel: 'Campus-Wide' },
      ];
    }
    return getCollegeOptions({
      includeAllFilter: true,
      includeCampusWide: true,
      extraValues: [
        ...displays.map((d) => d.department || d.college),
        ...announcements.map((a) => a.target_college),
      ],
    }).map((opt) => {
      if (opt.value === 'All') return { ...opt, label: 'All Units', shortLabel: 'All Units' };
      // As a filter this shows only campus-wide notices, not every unit, so don't label it "(All Units)".
      if (opt.value === 'Campus-Wide') return { ...opt, label: 'Campus-Wide only' };
      return opt;
    });
  }, [isLeadAdmin, currentUser, displays, announcements, getCollegeOptions, formatLabel]);

  const selectedDisplay =
    displayFilter === 'All'
      ? null
      : displays.find((disp) => String(disp.id) === String(displayFilter));

  const filteredAnnouncements = announcements.filter((a) => {
    const matchesSearch = (a.title || '').toLowerCase().includes(search.toLowerCase());
    const matchesStatus = matchesStatusFilter(a, statusFilter);
    const matchesCollege =
      collegeFilter === 'All' ||
      (collegeFilter === 'Campus-Wide'
        ? isCampusWide(a)
        : String(a.target_college || a.target_scope || '').trim().toLowerCase() === collegeFilter.toLowerCase());
    const matchesDisplay =
      displayFilter === 'All' ||
      (a.assigned_displays || []).some((d) => {
        if (typeof d === 'object' && d !== null) {
          if (String(d.id) === String(displayFilter)) return true;
          if (selectedDisplay?.name && d.name) {
            return d.name.toLowerCase() === selectedDisplay.name.toLowerCase();
          }
          return false;
        }
        if (String(d) === String(displayFilter)) return true;
        if (selectedDisplay?.name) {
          return String(d).toLowerCase() === selectedDisplay.name.toLowerCase();
        }
        return false;
      });
    return matchesSearch && matchesStatus && matchesCollege && matchesDisplay;
  }).sort((a, b) => {
    if (sortBy === 'title') return String(a.title || '').localeCompare(String(b.title || ''));
    if (sortBy === 'priority') return Number(Boolean(b.priority === 'emergency')) - Number(Boolean(a.priority === 'emergency'));
    return 0;
  });

  const unitCounts = useMemo(() => {
    const map = new Map();
    announcements.forEach((a) => {
      const code = isCampusWide(a) ? 'Campus-Wide' : String(a.target_college || a.target_scope || 'Campus-Wide').trim();
      map.set(code, (map.get(code) || 0) + 1);
    });
    return collegeOptions
      .filter((opt) => opt.value !== 'All')
      .map((opt) => ({ ...opt, count: map.get(opt.value) || 0 }))
      .filter((opt) => opt.label.toLowerCase().includes(unitSearch.toLowerCase()));
  }, [announcements, collegeOptions, unitSearch]);

  const contentPageSize = contentLayout === 'table' ? 5 : 4;
  const safeContentPage = Math.min(
    contentPage,
    Math.max(1, Math.ceil(filteredAnnouncements.length / contentPageSize))
  );
  const pagedContent = filteredAnnouncements.slice(
    (safeContentPage - 1) * contentPageSize,
    safeContentPage * contentPageSize
  );

  const handleOpenCreate = () => {
    setEditingAnnouncement(null);
    setIsFormOpen(true);
  };

  const handleOpenEdit = (announcement) => {
    setEditingAnnouncement(announcement);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
    setEditingAnnouncement(null);
  };

  const handleFormSaved = (savedAnnouncement, shouldShareFb = false, fbMeta = {}) => {
    setIsFormOpen(false);
    setEditingAnnouncement(null);
    fetchAnnouncements();
    if (shouldShareFb && savedAnnouncement?.display_status === 'approved') {
      setFbShareTarget(savedAnnouncement);
    } else if (shouldShareFb && savedAnnouncement) {
      setAlertModal({
        title: 'Announcement saved',
        description: 'Saved. It can be shared to Facebook after it is published and approved.',
      });
    } else if (fbMeta?.fbError) {
      setAlertModal({
        title: 'Announcement saved',
        description: `Saved to Content Management, but Facebook share failed: ${fbMeta.fbError}`,
      });
    } else if (savedAnnouncement?.fb_post_id) {
      setAlertModal({
        title: 'Announcement published & shared',
        description: 'Your announcement has been saved and posted to the connected Facebook Page.',
      });
    } else {
      setAlertModal({
        title: 'Announcement saved',
        description: 'Your announcement has been saved to Content Management.',
      });
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    try {
      setActionError('');
      await api.delete(`/announcements/${target.id}`);
      setAnnouncements((prev) => prev.filter((item) => item.id !== target.id));
      setDeleteTarget(null);
    } catch (err) {
      setDeleteTarget(null);
      setActionError(err.message || `Failed to delete "${target.title}".`);
    }
  };

  const handleApprove = async (item) => {
    if (approvingId === item.id) return;
    try {
      setActionError('');
      setApprovingId(item.id);
      await api.patch(`/announcements/${item.id}/approve`);
      await fetchAnnouncements();
      setAlertModal({
        title: 'Announcement Approved',
        description: `"${item.title}" has been approved for display broadcast.`,
      });
    } catch (err) {
      setActionError(err.message || `Failed to approve "${item.title}".`);
    } finally {
      setApprovingId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectTarget) return;
    const item = rejectTarget;
    const reason = moderationReason.trim() || 'Rejected by administrator';
    try {
      setActionError('');
      await api.patch(`/announcements/${item.id}/reject`, { reason });
      await fetchAnnouncements();
      setRejectTarget(null);
      setModerationReason('');
      setAlertModal({
        title: 'Announcement Rejected',
        description: `"${item.title}" has been rejected.`,
      });
    } catch (err) {
      setActionError(err.message || `Failed to reject "${item.title}".`);
    }
  };

  const handleConfirmTakedown = async () => {
    if (!takedownTarget) return;
    const item = takedownTarget;
    const reason = moderationReason.trim() || 'Administrative takedown';
    try {
      setActionError('');
      await api.patch(`/announcements/${item.id}/takedown`, { reason });
      await fetchAnnouncements();
      setTakedownTarget(null);
      setModerationReason('');
      setAlertModal({
        title: 'Announcement Taken Down',
        description: `"${item.title}" has been taken down and evicted from screens.`,
      });
    } catch (err) {
      setActionError(err.message || `Failed to take down "${item.title}".`);
    }
  };

  const handleOpenAssign = (announcement) => {
    setActionError('');
    setAssigningAnnouncement(announcement);
  };

  const handleTogglePriority = async (item) => {
    if (togglingPriorityId === item.id) return;
    const prevPriority = item.priority || 'normal';
    const isStarred = prevPriority === 'priority' || prevPriority === 'emergency';
    const nextPriority = isStarred ? 'normal' : 'priority';

    setActionError('');
    setTogglingPriorityId(item.id);
    setAnnouncements((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, priority: nextPriority } : a))
    );

    try {
      const res = await api.patch(`/announcements/${item.id}/priority`, { priority: nextPriority });
      if (res?.announcement?.priority) {
        setAnnouncements((prev) =>
          prev.map((a) => (a.id === item.id ? { ...a, priority: res.announcement.priority } : a))
        );
      }
    } catch (err) {
      setAnnouncements((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, priority: prevPriority } : a))
      );
      setActionError(err.message || `Failed to update priority for "${item.title}".`);
    } finally {
      setTogglingPriorityId(null);
    }
  };

  const executeSaveAssignment = async (payload) => {
    if (!assigningAnnouncement) return;
    try {
      setSavingAssign(true);
      setActionError('');
      await api.put(`/announcements/${assigningAnnouncement.id}`, {
        display_ids: payload.display_ids,
        publish_status: payload.publish_status,
        starts_at: payload.starts_at,
        ends_at: payload.ends_at,
        indefinite: payload.indefinite,
        daily_start_time: payload.daily_start_time,
        daily_end_time: payload.daily_end_time,
        playback_duration: payload.playback_duration,
        priority: payload.priority,
        recurrence_days: JSON.stringify(payload.recurrence_days),
      });

      await fetchAnnouncements();
      const count = payload.display_ids.length;
      setAssigningAnnouncement(null);
      setAlertModal({
        title: 'Display assignment updated',
        description:
          count > 0
            ? `Assigned to ${count} display${count > 1 ? 's' : ''} with updated broadcast schedule.`
            : 'Announcement unassigned from all displays.',
      });
    } catch (err) {
      setActionError(err.message || 'Failed to update display assignment.');
    } finally {
      setSavingAssign(false);
    }
  };

  const handleExportCSV = () => {
    const headers = [
      'Title', 'Template', 'Priority', 'Status', 'Unit', 'Display Count', 'Displays',
      'Starts', 'Ends', 'Daily Hours', 'Playback Seconds',
    ];
    const rows = announcements.map((a) => [
      a.title,
      getTemplate(a.template_id).name,
      a.priority || 'normal',
      STATUS_LABELS[getStatusKey(a)] || getStatusKey(a),
      a.target_college || 'Campus-Wide',
      (a.assigned_displays || []).length,
      (a.assigned_displays || []).map((d) => (typeof d === 'object' ? d.name : d)).join('; '),
      a.starts_at || '',
      a.ends_at || 'Permanent',
      a.daily_start_time && a.daily_end_time
        ? `${String(a.daily_start_time).slice(0, 5)}-${String(a.daily_end_time).slice(0, 5)}`
        : 'All day',
      a.playback_duration || 'Display default',
    ]);

    const csv = [headers, ...rows].map((r) => r.map(csvField).join(',')).join('\r\n');
    // BOM keeps Excel from mangling UTF-8; Blob avoids data-URI length limits.
    const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'paskil-announcements.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };

  // Preview must be checked before the form so 'Preview on display' works from
  // inside AnnouncementForm. The form stays mounted (hidden) while previewing so
  // the in-progress draft is not lost when the preview closes.
  if (previewData || isFormOpen) {
    return (
      <div className="page-dark">
        {isFormOpen && (
          <div style={previewData ? { display: 'none' } : undefined}>
            <AnnouncementForm
              initialData={editingAnnouncement}
              displays={displays}
              onSuccess={handleFormSaved}
              onCancel={handleCloseForm}
              onPreview={(draft) =>
                setPreviewData({ ...draft, title: draft.title || 'CAMPUS ANNOUNCEMENT' })
              }
            />
          </div>
        )}
        {previewData && (
          <AnnouncementPreview
            announcement={previewData}
            onClose={() => setPreviewData(null)}
          />
        )}
      </div>
    );
  }

  const filtersActive =
    search.trim() !== '' ||
    statusFilter !== 'All' ||
    displayFilter !== 'All' ||
    collegeFilter !== 'All';

  const handleClearFilters = () => {
    setSearch('');
    setStatusFilter('All');
    setDisplayFilter('All');
    setCollegeFilter('All');
    setContentPage(1);
  };

  const displayOptions = [
    { value: 'All', label: 'All displays' },
    ...displays.map((d) => ({ value: String(d.id), label: d.name })),
  ];

  return (
    <div className="page-dark">
      {apiOffline && (
        <div className="offline-banner" role="status">
          <AlertCircle size={15} />
          <span>Backend unreachable — showing cached announcements.</span>
        </div>
      )}

      {actionError && (
        <div className="pairing-error" role="alert" style={{ marginBottom: '12px' }}>
          {actionError}
        </div>
      )}

      <div className="page-heading">
        <div>
          <div className="eyebrow">CONTROL ROOM / CONTENT</div>
          <h2>Content Management</h2>
        </div>
        <div className="page-actions">
          <button type="button" className="wire-button" onClick={handleExportCSV}>
            <svg className="button-icon" viewBox="0 0 20 20" aria-hidden="true">
              <path d="M10 3v9m0 0 3.5-3.5M10 12 6.5 8.5M4 15.5h12" />
            </svg>
            Export CSV
          </button>
          <button type="button" className="wire-button dark" onClick={handleOpenCreate}>
            Create announcement <span>+</span>
          </button>
        </div>
      </div>

      <PublishRequestsPanel refreshKey={requestsRefreshKey} onChanged={fetchAnnouncements} />

      <div className="page-tabs-row" role="tablist" aria-label="Announcement status tabs">
        {[
          { value: 'All', label: 'All' },
          { value: 'active', label: 'Active' },
          { value: 'scheduled', label: 'Scheduled' },
          { value: 'pending', label: 'Pending Review' },
          { value: 'draft', label: 'Draft' },
          { value: 'expired', label: 'Expired' },
        ].map((tab) => (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={statusFilter === tab.value}
            className={`page-tab ${statusFilter === tab.value ? 'active' : ''}`}
            onClick={() => {
              setStatusFilter(tab.value);
              setContentPage(1);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <div className="market-toolbar">
        <button
          type="button"
          className={`filter-toggle-pill ${filtersOpen ? 'active' : ''}`}
          onClick={() => setFiltersOpen((open) => !open)}
          aria-expanded={filtersOpen}
        >
          {filtersOpen ? <ChevronLeft size={14} /> : <SlidersHorizontal size={14} />}
          Filters
        </button>
        <div className="market-search-pill">
          <Search size={14} />
          <input
            aria-label="Search announcements"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setContentPage(1);
            }}
            placeholder="Search announcements..."
          />
        </div>
        <CustomSelect
          ariaLabel="Sort announcements"
          value={sortBy}
          onChange={(value) => { setSortBy(value); setContentPage(1); }}
          options={[
            { value: 'newest', label: 'Sort: Newest' },
            { value: 'priority', label: 'Sort: Priority first' },
            { value: 'title', label: 'Sort: Title A–Z' },
          ]}
        />
        <div className="density-toggle-group" role="group" aria-label="View density">
          <button type="button" className={`density-toggle-btn ${contentLayout === 'cards' ? 'active' : ''}`} onClick={() => { setContentLayout('cards'); setContentPage(1); }} aria-label="Grid view" title="Grid view"><LayoutGrid size={15} /></button>
          <button type="button" className={`density-toggle-btn ${contentLayout === 'table' ? 'active' : ''}`} onClick={() => { setContentLayout('table'); setContentPage(1); }} aria-label="List view" title="List view"><List size={15} /></button>
        </div>
      </div>

      <div className="market-workspace">
        {filtersOpen && (
          <aside className="market-filter-sidebar" aria-label="Content filters">
            <div className="filter-accordion">
              <button type="button" className="filter-accordion-head" onClick={() => setUnitsOpen((open) => !open)} aria-expanded={unitsOpen}>
                <span>Units</span>{unitsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {unitsOpen && <>
                <div className="filter-sidebar-search"><Search size={13} /><input value={unitSearch} onChange={(e) => setUnitSearch(e.target.value)} placeholder="Filter units..." aria-label="Filter units" /></div>
                <div className="filter-sidebar-list">
                  <button type="button" className={`filter-sidebar-row ${collegeFilter === 'All' ? 'active' : ''}`} onClick={() => { setCollegeFilter('All'); setContentPage(1); }}>
                    <span className="filter-sidebar-row-left"><span className="filter-row-avatar">ALL</span><span className="filter-row-text"><span className="filter-row-name">All Units</span><span className="filter-row-sub">Visible notices</span></span></span><span className="filter-row-stat">{announcements.length}</span>
                  </button>
                  {unitCounts.map((unit) => <button key={unit.value} type="button" className={`filter-sidebar-row ${collegeFilter === unit.value ? 'active' : ''}`} onClick={() => { setCollegeFilter(unit.value); setContentPage(1); }}>
                    <span className="filter-sidebar-row-left"><span className="filter-row-avatar">{String(unit.shortLabel || unit.value).slice(0, 3)}</span><span className="filter-row-text"><span className="filter-row-name" title={unit.label}>{unit.label}</span></span></span><span className="filter-row-stat" title={`${unit.count} notice${unit.count === 1 ? '' : 's'}`}>{unit.count}</span>
                  </button>)}
                </div>
              </>}
            </div>
            <div className="filter-accordion">
              <button type="button" className="filter-accordion-head" onClick={() => setDisplaysOpen((open) => !open)} aria-expanded={displaysOpen}>
                <span>Displays</span>{displaysOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {displaysOpen && <div className="filter-sidebar-list">{displayOptions.map((display) => <button key={display.value} type="button" className={`filter-sidebar-row ${displayFilter === display.value ? 'active' : ''}`} onClick={() => { setDisplayFilter(display.value); setContentPage(1); }}><span className="filter-row-name">{display.label}</span></button>)}</div>}
            </div>
          </aside>
        )}
        <div className="market-content-area">
          {loading ? (
            <div className="sketch-box content-table"><div className="empty-row">Loading announcements...</div></div>
          ) : pagedContent.length === 0 ? (
            <div className="sketch-box content-table"><EmptyState
              icon={<Megaphone size={26}/>}
              title={filtersActive ? 'No announcements match your filters' : 'No announcements yet'}
              description={filtersActive ? 'Try clearing or adjusting your search, unit, status, or display filters.' : 'Create your first announcement using a ready-made template or upload a graphic poster.'}
              actionLabel={filtersActive ? 'Clear filters' : 'Create announcement +'}
              onAction={filtersActive ? handleClearFilters : handleOpenCreate}
            /></div>
          ) : (
          <div className={contentLayout === 'cards' ? 'market-card-grid' : 'sketch-box content-table table-layout'}>
            {contentLayout === 'table' && <div className="table-head"><span>CONTENT</span><span>STATUS</span><span>DISPLAY</span><span>ACTIONS</span></div>}
            {pagedContent.map((item, index) => {
            const displayCount = item.assigned_displays?.length || 0;
            const rawStatus = getStatusKey(item);
            const displayStatus = (item.display_status || '').toLowerCase();
            const isPending = rawStatus === 'pending';
            const isRejected = rawStatus === 'rejected';
            const isTakenDown = rawStatus === 'taken_down';
            const statusText = isPending ? 'Awaiting approval' : STATUS_LABELS[rawStatus] || 'Draft';
            const statusBadgeTitle = isPending
              ? 'Awaiting review and approval'
              : isRejected && item.rejection_reason
                ? `Rejected: ${item.rejection_reason}`
                : isTakenDown && item.takedown_reason
                  ? `Taken Down: ${item.takedown_reason}`
                  : '';


            const expiryNote = getExpiryNote(item.ends_at, rawStatus);
            const metaText = [getTemplate(item.template_id).name, formatLabel(item.target_college), scheduleBadgeText(item)]
              .filter(Boolean)
              .join(' · ');
            const thumbSrc = item.image_urls?.[0] || item.image_url;
            const isStarred = item.priority === 'priority' || item.priority === 'emergency';
            const isCards = contentLayout === 'cards';
            const readOnly = !isLeadAdmin && isCampusWide(item);
            const ownsFbScope = isLeadAdmin ? isCampusWide(item) : !isCampusWide(item);
            // Mirror the backend rules so nobody is shown a button the server will refuse (403):
            //   Facebook share needs can_manage_facebook; priority needs publish rights in the notice's unit;
            //   edit / assign / delete need to be the author or a publisher in the notice's unit.
            const canShareFb = Boolean(currentUser?.can_manage_facebook) && !readOnly && ownsFbScope && displayStatus === 'approved'
              && rawStatus !== 'draft' && rawStatus !== 'expired';

            const canModerate = canModerateAnnouncement(currentUser, item);
            const isOwner = Boolean(currentUser?.id && item.author_id === currentUser.id);
            const canEdit = !readOnly && (isLeadAdmin || canModerate || isOwner) && !(isTakenDown && !currentUser?.can_publish);
            const canDelete = !readOnly && (isLeadAdmin || canModerate || isOwner);
            const canSetPriority = !readOnly && canModerate;
            const canAssign = canEdit;
            // Authors and unit moderators stay inside their own unit; an approved, live notice can be sent to another unit for review.
            // Student org notices must be approved by their adviser (displayStatus === 'approved') before sharing.
            const isOrgMember = Boolean(item.organization_id && item.organization_id === currentUser?.organization_id);
            const isPublished = (item.publish_status || rawStatus) !== 'draft' && rawStatus !== 'expired';
            const canRequestCrossUnit = !isLeadAdmin && !readOnly
              && (Boolean(currentUser?.can_publish) || (Boolean(currentUser?.can_submit) && (isOwner || isOrgMember)))
              && displayStatus === 'approved' && isPublished;

            const renderActions = () => (
              <span className="row-actions">
                {canModerate && isPending && (
                  <>
                    <button
                      type="button"
                      className="icon-action-btn approve-btn"
                      title="Approve announcement for display broadcast"
                      aria-label={`Approve ${item.title}`}
                      disabled={approvingId === item.id}
                      onClick={() => handleApprove(item)}
                    >
                      <CheckCircle size={15} />
                      <span className="btn-label">{approvingId === item.id ? 'Approving...' : 'Approve'}</span>
                    </button>
                    <button
                      type="button"
                      className="icon-action-btn reject-btn"
                      title="Reject announcement"
                      aria-label={`Reject ${item.title}`}
                      onClick={() => {
                        setRejectTarget(item);
                        setModerationReason('');
                      }}
                    >
                      <XCircle size={15} />
                      <span className="btn-label">Reject</span>
                    </button>
                  </>
                )}
                {canModerate && displayStatus === 'approved' && (
                  <button
                    type="button"
                    className="icon-action-btn takedown-btn"
                    title="Take down announcement from screens"
                    aria-label={`Take down ${item.title}`}
                    onClick={() => {
                      setTakedownTarget(item);
                      setModerationReason('');
                    }}
                  >
                    <Ban size={15} />
                    <span className="btn-label">Take down</span>
                  </button>
                )}
                {canSetPriority && (
                    <button
                      type="button"
                      className={`icon-action-btn priority-star-btn ${isStarred ? 'is-starred' : ''}`}
                      title={isStarred ? 'Remove priority star' : 'Mark as priority'}
                      aria-label={isStarred ? `Remove priority from ${item.title}` : `Mark ${item.title} as priority`}
                      aria-pressed={isStarred}
                      disabled={togglingPriorityId === item.id}
                      onClick={() => handleTogglePriority(item)}
                    >
                      <Star size={15} fill={isStarred ? 'currentColor' : 'none'} />
                      <span className="btn-label">{isStarred ? 'Priority' : 'Star'}</span>
                    </button>
                )}
                {canAssign && (
                    <button
                      type="button"
                      className="icon-action-btn"
                      title="Assign to displays"
                      aria-label={`Assign ${item.title} to displays`}
                      onClick={() => handleOpenAssign(item)}
                    >
                      <Monitor size={15} />
                      <span className="btn-label">Assign</span>
                    </button>
                )}
                {canRequestCrossUnit && (
                  <button
                    type="button"
                    className="icon-action-btn"
                    title="Request to publish in another unit"
                    aria-label={`Request to publish ${item.title} in another unit`}
                    onClick={() => setCrossUnitTarget(item)}
                  >
                    <Send size={15} />
                    <span className="btn-label">Other unit</span>
                  </button>
                )}
                {canShareFb && (
                  <button
                    type="button"
                    className={`icon-action-btn ${item.fb_post_id ? 'fb-posted-btn' : ''}`}
                    title={item.fb_post_id ? 'Shared on Facebook' : 'Share to Facebook'}
                    aria-label={`Share ${item.title} to Facebook`}
                    onClick={() => setFbShareTarget(item)}
                  >
                    {item.fb_post_id ? <CheckCircle2 size={15} /> : <Share2 size={15} />}
                    <span className="btn-label">{item.fb_post_id ? 'FB Posted' : 'Share FB'}</span>
                  </button>
                )}
                <button
                  type="button"
                  className="icon-action-btn"
                  title="Preview announcement"
                  aria-label={`Preview ${item.title}`}
                  onClick={() => setPreviewData(item)}
                >
                  <Eye size={15} />
                  <span className="btn-label">Preview</span>
                </button>
                {canEdit && (
                  <button
                    type="button"
                    className="icon-action-btn"
                    title="Edit announcement"
                    aria-label={`Edit ${item.title}`}
                    onClick={() => handleOpenEdit(item)}
                  >
                    <Pencil size={15} />
                    <span className="btn-label">Edit</span>
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    className="icon-action-btn danger"
                    title="Delete announcement"
                    aria-label={`Delete ${item.title}`}
                    onClick={() => setDeleteTarget(item)}
                  >
                    <Trash2 size={15} />
                    <span className="btn-label">Delete</span>
                  </button>
                )}
              </span>
            );

            if (isCards) {
              const badgeTone =
                rawStatus === 'active'
                  ? 'lime'
                  : rawStatus === 'scheduled'
                    ? 'violet'
                    : 'coral';
              const expiryDisplay = expiryNote
                ? expiryNote.text
                : (displayCount > 0 ? `${displayCount} display${displayCount > 1 ? 's' : ''}` : 'Indefinite');
              const cardActions = [
                canModerate && isPending && {
                  key: 'approve',
                  label: approvingId === item.id ? 'Approving...' : 'Approve notice',
                  icon: <CheckCircle size={14} />,
                  tone: 'lime',
                  disabled: approvingId === item.id,
                  onClick: () => handleApprove(item),
                },
                canModerate && isPending && {
                  key: 'reject',
                  label: 'Reject notice',
                  icon: <XCircle size={14} />,
                  tone: 'danger',
                  onClick: () => {
                    setRejectTarget(item);
                    setModerationReason('');
                  },
                },
                {
                  key: 'preview',
                  label: 'Preview on screen',
                  icon: <Eye size={14} />,
                  onClick: () => setPreviewData(item),
                },
                canAssign && {
                  key: 'assign',
                  label: 'Assign displays',
                  icon: <Monitor size={14} />,
                  onClick: () => handleOpenAssign(item),
                },
                canSetPriority && {
                  key: 'star',
                  label: isStarred ? 'Remove priority' : 'Mark as priority',
                  icon: <Star size={14} />,
                  onClick: () => handleTogglePriority(item),
                },
                canRequestCrossUnit && {
                  key: 'crossunit',
                  label: 'Request other unit',
                  icon: <Send size={14} />,
                  onClick: () => setCrossUnitTarget(item),
                },
                canShareFb && {
                  key: 'fb',
                  label: item.fb_post_id ? 'Shared on Facebook' : 'Share to Facebook',
                  icon: <Share2 size={14} />,
                  onClick: () => setFbShareTarget(item),
                },
                canEdit && {
                  key: 'edit',
                  label: 'Edit announcement',
                  icon: <Pencil size={14} />,
                  onClick: () => handleOpenEdit(item),
                },
                canModerate && displayStatus === 'approved' && {
                  key: 'takedown',
                  label: 'Take down',
                  icon: <Ban size={14} />,
                  tone: 'danger',
                  onClick: () => {
                    setTakedownTarget(item);
                    setModerationReason('');
                  },
                },
                canDelete && {
                  key: 'delete',
                  label: 'Delete announcement',
                  icon: <Trash2 size={14} />,
                  tone: 'danger',
                  onClick: () => setDeleteTarget(item),
                },
              ].filter(Boolean);

              return (
                <article className="market-card" key={item.id || item.title}>
                  <div
                    className="market-card-thumb"
                    role="button"
                    tabIndex={0}
                    title={`Preview ${item.title}`}
                    aria-label={`Preview of ${item.title}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setPreviewData(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPreviewData(item);
                      }
                    }}
                  >
                    {item.video_url ? (
                      <VideoThumb item={item} />
                    ) : thumbSrc ? (
                      <img
                        src={getImageUrl(thumbSrc)}
                        alt={item.title}
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                    ) : (
                      <div style={{ textAlign: 'center', padding: 14 }}>
                        <Megaphone size={26} style={{ color: '#8f97a6', marginBottom: 6 }} />
                        <div style={{ fontSize: 11, fontWeight: 700, color: '#9ba3b0' }}>
                          {formatLabel(item.target_college || 'Campus-Wide')}
                        </div>
                      </div>
                    )}
                    <span className={`market-card-corner-badge ${badgeTone}`} title={statusBadgeTitle}>
                      <Radio size={14} />
                    </span>
                  </div>
                  <div className="market-card-title-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                      <h4 className="market-card-title">{item.title}</h4>
                      {isStarred && (
                        <span
                          role="img"
                          title={PRIORITY_LABELS[item.priority]}
                          aria-label={PRIORITY_LABELS[item.priority]}
                          style={{ display: 'inline-flex', flexShrink: 0 }}
                        >
                          <Star
                            size={15}
                            fill="currentColor"
                            style={{ color: item.priority === 'emergency' ? 'var(--coral, #ff6b57)' : 'var(--lime)' }}
                          />
                        </span>
                      )}
                      {displayStatus === 'approved' && (
                        <BadgeCheck size={15} style={{ color: rawStatus === 'active' ? 'var(--lime)' : 'var(--violet)', flexShrink: 0 }} />
                      )}
                    </div>
                    <CardActionMenu actions={cardActions} label={`Actions for ${item.title}`} />
                  </div>
                  <div className="market-card-stats">
                    <div className="market-stat-col">
                      <span>Status</span>
                      <strong>{statusText}</strong>
                    </div>
                    <div className="market-stat-col">
                      <span>{expiryNote ? 'Expires' : 'Displays'}</span>
                      <strong>{expiryDisplay}</strong>
                    </div>
                  </div>
                </article>
              );
            }

            return (
              <div className="content-row" key={item.id || item.title}>
                <div
                  className={`item-thumb board-preview preview-${(index % 4) + 1} ${thumbSrc || item.video_url ? 'has-image' : ''}`}
                  role="button"
                  tabIndex={0}
                  title={`Preview ${item.title}`}
                  aria-label={`Preview of ${item.title}`}
                  style={{ cursor: 'pointer' }}
                  onClick={() => setPreviewData(item)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPreviewData(item);
                    }
                  }}
                >
                  {item.video_url ? (
                    <VideoThumb item={item} />
                  ) : thumbSrc ? (
                    <>
                      <img
                        src={getImageUrl(thumbSrc)}
                        alt={item.title}
                        className="thumb-real-img"
                        onError={(e) => {
                          e.currentTarget.style.display = 'none';
                          e.currentTarget.parentElement?.classList.remove('has-image');
                        }}
                      />
                    </>
                  ) : (
                    <>
                      <span className="board-preview-header" />
                      <span className="board-preview-title" />
                      <span className="board-preview-copy" />
                      <span className="board-preview-photo" />
                    </>
                  )}
                </div>

                <div className="content-title-cell" style={{ minWidth: 0 }}>
                  <strong>{item.title}</strong>
                  <div className="content-meta">
                    {item.priority === 'emergency' && (
                      <span className="priority-badge priority-emergency">{PRIORITY_LABELS.emergency}</span>
                    )}
                    {item.priority === 'priority' && (
                      <span className="content-meta-flag">{PRIORITY_LABELS.priority}</span>
                    )}
                    <span>{metaText}</span>
                    {readOnly && <span title={READ_ONLY_TITLE}>Read-only</span>}
                  </div>
                </div>

                <span className={`content-status ${rawStatus}`} title={statusBadgeTitle}>
                  {statusText}
                </span>

                <span className="assignment-cell">
                  <span className={displayCount === 0 ? 'assignment-none' : 'assignment-summary'}>
                    {displayCount === 0
                      ? 'Not on any display'
                      : `${displayCount} display${displayCount > 1 ? 's' : ''}`}
                  </span>
                  {expiryNote && (
                    <small
                      className={`expiry-note${expiryNote.soon ? ' is-soon' : ''}`}
                      title={`Ends: ${expiryNote.detail}`}
                    >
                      {expiryNote.text}
                    </small>
                  )}
                </span>

                {renderActions()}
              </div>
            );
            })}
          </div>
          )}
        </div>
      </div>

      <Pagination
        currentPage={safeContentPage}
        totalItems={filteredAnnouncements.length}
        pageSize={contentPageSize}
        onPageChange={setContentPage}
      />

      <AssignDisplayModal
        key={`assign-${assigningAnnouncement?.id ?? 'closed'}`}
        announcement={assigningAnnouncement}
        displays={displays}
        saving={savingAssign}
        error={actionError}
        onClose={() => setAssigningAnnouncement(null)}
        onSave={executeSaveAssignment}
      />

      <FacebookShareModal
        key={`fb-${fbShareTarget?.id ?? 'closed'}`}
        announcement={fbShareTarget}
        onClose={() => setFbShareTarget(null)}
        onPublished={(id, res) => {
          setAnnouncements((prev) =>
            prev.map((a) =>
              a.id === id ? { ...a, fb_post_id: res.fb_post_id, fb_post_url: res.fb_post_url } : a
            )
          );
        }}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.title || ''}"?`}
        description="This announcement will be removed from all assigned campus displays."
        confirmLabel="Delete"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      <ConfirmModal
        open={Boolean(rejectTarget)}
        eyebrow="MODERATION"
        title={`Reject "${rejectTarget?.title || ''}"?`}
        description="Provide a reason so the student author or organization understands why the notice was rejected."
        confirmLabel="Reject announcement"
        danger
        onCancel={() => {
          setRejectTarget(null);
          setModerationReason('');
        }}
        onConfirm={handleConfirmReject}
      >
        <div style={{ marginTop: '12px', marginBottom: '8px' }}>
          <label htmlFor="rejection-reason-input" style={{ display: 'block', fontSize: '11px', fontWeight: 600, marginBottom: '4px', textTransform: 'uppercase' }}>
            Rejection Reason
          </label>
          <textarea
            id="rejection-reason-input"
            className="sketch-input"
            style={{ width: '100%', minHeight: '68px', resize: 'vertical' }}
            placeholder="e.g. Does not meet broadcast layout guidelines / missing adviser endorsement."
            value={moderationReason}
            onChange={(e) => setModerationReason(e.target.value)}
          />
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={Boolean(takedownTarget)}
        eyebrow="EMERGENCY MODERATION"
        title={`Take down "${takedownTarget?.title || ''}"?`}
        description="This will immediately evict the announcement from all campus screens."
        confirmLabel="Take down"
        danger
        onCancel={() => {
          setTakedownTarget(null);
          setModerationReason('');
        }}
        onConfirm={handleConfirmTakedown}
      >
        <div style={{ marginTop: '12px', marginBottom: '8px' }}>
          <label htmlFor="takedown-reason-input" style={{ display: 'block', fontSize: '11px', fontWeight: 600, marginBottom: '4px', textTransform: 'uppercase' }}>
            Takedown Reason
          </label>
          <textarea
            id="takedown-reason-input"
            className="sketch-input"
            style={{ width: '100%', minHeight: '68px', resize: 'vertical' }}
            placeholder="e.g. Inaccurate event date / administrative directive."
            value={moderationReason}
            onChange={(e) => setModerationReason(e.target.value)}
          />
        </div>
      </ConfirmModal>

      <CrossUnitRequestModal
        key={`xunit-${crossUnitTarget?.id ?? 'closed'}`}
        announcement={crossUnitTarget}
        onClose={() => setCrossUnitTarget(null)}
        onSubmitted={(item, target) => {
          setCrossUnitTarget(null);
          setRequestsRefreshKey((k) => k + 1);
          setAlertModal({
            title: 'Request Sent',
            description: `Moderators of ${formatLabel(target)} will review "${item.title}" before it airs on their displays.`,
          });
        }}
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
