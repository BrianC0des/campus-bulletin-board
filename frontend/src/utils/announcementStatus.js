export const STATUS_LABELS = {
  active: 'Active',
  scheduled: 'Scheduled',
  expired: 'Expired',
  draft: 'Draft',
  pending: 'Pending',
  rejected: 'Rejected',
  taken_down: 'Taken Down',
};

// One status per notice, shared by badges, filters, the dashboard and CSV export.
// Moderation outcomes win, then drafts, then pending review, then the schedule status from the API.
export function getStatusKey(item) {
  const display = String(item?.display_status || '').toLowerCase();
  if (display === 'taken_down' || display === 'rejected') return display;
  if (item?.publish_status === 'draft' || item?.status === 'draft') return 'draft';
  if (display === 'pending') return 'pending';
  return String(item?.status || 'active').toLowerCase();
}

// 'Approved' spans active, scheduled and expired notices; every other filter matches the status key.
export function matchesStatusFilter(item, filter) {
  const selected = String(filter || 'All').toLowerCase();
  if (selected === 'all') return true;
  const key = getStatusKey(item);
  if (selected === 'approved') {
    return String(item?.display_status || '').toLowerCase() === 'approved' && key !== 'draft';
  }
  return key === selected;
}
