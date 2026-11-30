// Single source of truth for permission flags on the frontend.
// Keys match the backend columns on `users`.

export const CAPABILITY_GROUPS = [
  {
    title: 'Content',
    items: [
      {
        key: 'can_submit',
        label: 'Submit announcements',
        desc: 'Create announcements and send them to the moderation queue.',
      },
      {
        key: 'can_publish',
        label: 'Publish and moderate',
        desc: 'Approve announcements and publish them to displays.',
      },
    ],
  },
  {
    title: 'Administration',
    items: [
      {
        key: 'can_manage_displays',
        label: 'Manage displays',
        desc: 'Pair screens, rename them, and assign channels.',
      },
      {
        key: 'can_manage_users',
        label: 'Manage users',
        desc: 'Approve accounts, assign units, and grant permissions.',
      },
      {
        key: 'can_manage_facebook',
        label: 'Manage Facebook posting',
        desc: 'Connect the institutional Page and cross-post announcements.',
      },
    ],
  },
];

export const CAPABILITIES = CAPABILITY_GROUPS.flatMap((group) => group.items);

export function readCapabilities(source) {
  return Object.fromEntries(CAPABILITIES.map(({ key }) => [key, Boolean(source?.[key])]));
}

// Campus admin = user management across the whole campus.
export function isCampusAdminUser(user) {
  return Boolean(user?.can_manage_users) && user?.scope_code === 'ALL';
}

// Plain-text account label for exports.
export function getAccountLabel(user) {
  if (isCampusAdminUser(user)) return 'Campus Admin';
  if (user?.can_manage_users) return 'Unit Admin';
  return 'Member';
}
