import React, { useState, useEffect, useMemo, useId } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Users as UsersIcon, Upload, UserX, UserCheck, Building2, Check, X, Shield, Plus, Trash2, Key, PenLine, BadgeCheck, Landmark, Monitor, SlidersHorizontal, ChevronLeft, ChevronDown, ChevronRight, Search } from 'lucide-react';
import CustomSelect from '../components/common/CustomSelect.jsx';
import PasswordInput, { isPasswordStrong } from '../components/common/PasswordInput.jsx';
import Pagination from '../components/common/Pagination.jsx';
import ConfirmModal from '../components/common/ConfirmModal.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CapabilitiesModal from '../components/users/CapabilitiesModal.jsx';
import ApproveUserModal from '../components/users/ApproveUserModal.jsx';
import PermissionList from '../components/users/PermissionList.jsx';
import { readCapabilities, isCampusAdminUser, getAccountLabel, CAPABILITIES } from '../components/users/capabilities.js';
import { useColleges } from '../utils/colleges.js';
import { useAuth } from '../context/AuthContext.jsx';

const UNIT_GROUPS = ['Academic Colleges', 'Administrative Offices', 'Student Governance'];
import api from '../services/api.js';

const DISABLE_REASONS = [
  'Term ended / Rotation complete',
  'Transferred to another unit',
  'On leave / Temporary suspension',
  'Security / Policy concern',
  'Other',
];

const DEFAULT_USERS = [
  { id: 1, full_name: 'Admin User 1', email: 'admin1@campus.edu', scope_code: 'ALL', department: 'Campus-Wide', is_active: true, can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: true, can_manage_facebook: true },
  { id: 2, full_name: 'Admin User 2', email: 'admin2@campus.edu', scope_code: 'CCS', college: 'CCS', department: 'CCS', is_active: true, can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: true },
  { id: 3, full_name: 'Admin User 3', email: 'admin3@campus.edu', scope_code: 'COE', college: 'COE', department: 'COE', is_active: false, can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: true },
];

// One CSV format for both directions (like Google Workspace): an export can be edited and
// imported back. role/status are informational and ignored on import; password is left blank
// on export and is required for new accounts on import (they must change it on first sign-in).
const CSV_COLUMNS = ['full_name', 'email', 'unit', 'role', 'status', 'password'];

// Starting permission sets for new accounts. Every flag can be changed afterwards.
const ACCOUNT_TYPES = [
  { id: 'author', label: 'Student Author', desc: 'Needs an adviser', approveDesc: 'Posts need approval', Icon: PenLine, caps: readCapabilities({ can_submit: true }) },
  { id: 'moderator', label: 'Unit Moderator', desc: 'Can publish', Icon: BadgeCheck, caps: readCapabilities({ can_submit: true, can_publish: true, can_manage_displays: true }) },
  { id: 'admin', label: 'Campus Admin', desc: 'All permissions', Icon: Landmark, campusWide: true, caps: readCapabilities(Object.fromEntries(CAPABILITIES.map(({ key }) => [key, true]))) },
  { id: 'tech', label: 'Display Technician', desc: 'Displays only', Icon: Monitor, caps: readCapabilities({ can_manage_displays: true }) },
];

function parseCsvText(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inQuotes) {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      pushField();
    } else if (char === '\n') {
      pushRow();
    } else if (char === '\r') {
      // ignore; paired \n (if present) closes the row
    } else {
      field += char;
    }
  }
  if (field.length > 0 || row.length > 0) pushRow();
  return rows.filter((r) => r.some((cell) => cell.trim() !== ''));
}

function csvEscape(value) {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function downloadCsv(filename, csvContent) {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export default function Users() {
  const { user: signedInUser } = useAuth();
  const isCampusAdmin = isCampusAdminUser(signedInUser);
  const addUserTitleId = useId();
  const importTitleId = useId();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiOffline, setApiOffline] = useState(false);
  const [actionError, setActionError] = useState('');
  const [showAddUser, setShowAddUser] = useState(false);
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newCollege, setNewCollege] = useState('');
  const [addUserStep, setAddUserStep] = useState(1);
  const [orgsList, setOrgsList] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgCode, setNewOrgCode] = useState('');
  const [newAdviserName, setNewAdviserName] = useState('');
  const [newAdviserEmail, setNewAdviserEmail] = useState('');
  const [newUserPreset, setNewUserPreset] = useState('author');
  const [newUserCaps, setNewUserCaps] = useState(ACCOUNT_TYPES[0].caps);

  const fetchOrganizations = async () => {
    try {
      const res = await api.get('/organizations');
      setOrgsList(res.data?.organizations || []);
    } catch {
      // ignore
    }
  };
  const [userError, setUserError] = useState('');
  const [submittingUser, setSubmittingUser] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const [permissionFilter, setPermissionFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState(() => searchParams.get('status') === 'pending' ? 'Pending' : 'All');

  useEffect(() => {
    if (searchParams.get('status') === 'pending') {
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [collegeFilter, setCollegeFilter] = useState('All');
  const [userPage, setUserPage] = useState(1);
  // Closed by default so the user table gets the full width; "Filters" opens the sidebar.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [sortBy, setSortBy] = useState('newest');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitsOpen, setUnitsOpen] = useState(true);
  const [permsOpen, setPermsOpen] = useState(true);
  const [selectedUserIds, setSelectedUserIds] = useState([]);
  const [bulkUnit, setBulkUnit] = useState('');
  const [bulkError, setBulkError] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState(null);
  const { colleges, addCollege, updateCollege, removeCollege, getOptions: getCollegeOptions, formatLabel } = useColleges();
  const [activeTab, setActiveTab] = useState('users');
  const [newColCode, setNewColCode] = useState('');
  const [newColName, setNewColName] = useState('');
  const [newColCategory, setNewColCategory] = useState('Academic Colleges');
  const [addUnitOpen, setAddUnitOpen] = useState(false);
  // Inline edit of one unit row: { code, name, category } or null
  const [editUnit, setEditUnit] = useState(null);
  const [savingEditUnit, setSavingEditUnit] = useState(false);
  const [editUnitError, setEditUnitError] = useState('');
  const [colError, setColError] = useState('');
  const [savingCol, setSavingCol] = useState(false);

  const [editScopeTarget, setEditScopeTarget] = useState(null);
  const [editScopeCollege, setEditScopeCollege] = useState('');
  const [scopeError, setScopeError] = useState('');
  const [savingScopes, setSavingScopes] = useState(false);

  const [capabilitiesTarget, setCapabilitiesTarget] = useState(null);
  const [capError, setCapError] = useState('');
  const [savingCaps, setSavingCaps] = useState(false);

  const handleSaveCapabilities = async (newCaps) => {
    if (!capabilitiesTarget) return;
    try {
      setSavingCaps(true);
      setCapError('');
      await api.patch(`/users/${capabilitiesTarget.id}/capabilities`, newCaps);
      await fetchUsers();
      setCapabilitiesTarget(null);
      setAlertModal({
        title: 'Permissions updated',
        description: `Capabilities for ${capabilitiesTarget.full_name || capabilitiesTarget.email} have been updated.`,
      });
    } catch (err) {
      setCapError(err.message || 'Failed to update capabilities.');
    } finally {
      setSavingCaps(false);
    }
  };

  const [accountStatusTarget, setAccountStatusTarget] = useState(null);
  const [rejectTarget, setRejectTarget] = useState(null);
  const [approveTarget, setApproveTarget] = useState(null);
  const [approveError, setApproveError] = useState('');
  const [approving, setApproving] = useState(false);
  const [removeCollegeTarget, setRemoveCollegeTarget] = useState(null);
  const [disableReasonOption, setDisableReasonOption] = useState(DISABLE_REASONS[0]);
  const [disableReasonCustom, setDisableReasonCustom] = useState('');
  const [alertModal, setAlertModal] = useState(null);
  const [showImportCsv, setShowImportCsv] = useState(false);
  const [importFileName, setImportFileName] = useState('');
  const [importRows, setImportRows] = useState([]);
  const [importErrors, setImportErrors] = useState([]);
  const [importError, setImportError] = useState('');
  const [submittingImport, setSubmittingImport] = useState(false);

  const fetchUsers = async () => {
    try {
      setLoading(true);
      const data = await api.get('/users');
      if (data?.users) {
        setUsers(data.users);
        setApiOffline(false);
      } else {
        setUsers(DEFAULT_USERS);
        setApiOffline(true);
      }
    } catch {
      setUsers(DEFAULT_USERS);
      setApiOffline(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  useEffect(() => {
    if (!showAddUser) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowAddUser(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showAddUser]);

  useEffect(() => {
    if (!showImportCsv) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowImportCsv(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [showImportCsv]);

  const collegeOptions = useMemo(
    () =>
      getCollegeOptions({
        includeAllFilter: true,
        includeCampusWide: true,
        extraValues: users.map((u) => u.college || u.department),
      }).map((opt) => {
        if (opt.value === 'All') return { ...opt, label: 'All Units', shortLabel: 'All Units' };
        // As a filter this shows only campus-wide accounts, not every unit, so don't label it "(All Units)".
        if (opt.value === 'Campus-Wide') return { ...opt, label: 'Campus-Wide only' };
        return opt;
      }),
    [users, getCollegeOptions]
  );

  const adminCollegeOptions = useMemo(
    () => [
      { value: '', label: 'Select unit', shortLabel: 'Select unit' },
      ...getCollegeOptions({
        includeAllFilter: false,
        includeCampusWide: false,
      }),
    ],
    [getCollegeOptions]
  );

  const getNormalizedStatus = (u) => String(u?.status || '').toLowerCase();
  const isUserPending = (u) => getNormalizedStatus(u) === 'pending';
  const isUserActive = (u) =>
    !isUserPending(u) && u?.is_active !== false && getNormalizedStatus(u) !== 'disabled';

  const getSingleAdminCollege = (u) => {
    const raw =
      (Array.isArray(u?.allowed_colleges) && u.allowed_colleges[0]) ||
      u?.college ||
      u?.requested_college ||
      u?.department ||
      '';
    const trimmed = String(raw || '').trim();
    const upper = trimmed.toUpperCase();
    if (!trimmed || upper === 'ALL' || upper === 'CAMPUS-WIDE' || upper === 'UNASSIGNED') {
      return '';
    }
    return trimmed;
  };

  const visibleUsers = users.filter((u) => {
    const name = u.full_name || u.name || '';
    const matchesSearch = `${name} ${u.email || ''}`.toLowerCase().includes(userSearch.toLowerCase());
    const matchesPermission = permissionFilter === 'All' || Boolean(u[permissionFilter]);
    const isPending = isUserPending(u);
    const isActive = isUserActive(u);
    const matchesStatus =
      statusFilter === 'All' ||
      (statusFilter === 'Active' && isActive) ||
      (statusFilter === 'Pending' && isPending) ||
      (statusFilter === 'Disabled' && !isActive && !isPending);
    const userColleges = Array.isArray(u.allowed_colleges) && u.allowed_colleges.length > 0
      ? u.allowed_colleges
      : [u.college || u.department || (isCampusAdminUser(u) ? 'Campus-Wide' : 'CCS')];
    const normalizedUserColleges = userColleges.map((c) =>
      c === 'ALL' || c === 'Campus-Wide' ? 'Campus-Wide' : String(c).toUpperCase()
    );
    const matchesCollege =
      collegeFilter === 'All' ||
      (collegeFilter === 'Campus-Wide'
        ? isCampusAdminUser(u) || normalizedUserColleges.includes('Campus-Wide')
        : normalizedUserColleges.includes(String(collegeFilter).toUpperCase()));
    return matchesSearch && matchesPermission && matchesStatus && matchesCollege;
  }).sort((a, b) => {
    if (sortBy === 'name') {
      return String(a.full_name || a.name || '').localeCompare(String(b.full_name || b.name || ''));
    }
    const aCreated = Date.parse(a.created_at || a.createdAt || '');
    const bCreated = Date.parse(b.created_at || b.createdAt || '');
    if (Number.isFinite(aCreated) || Number.isFinite(bCreated)) {
      return (Number.isFinite(bCreated) ? bCreated : 0) - (Number.isFinite(aCreated) ? aCreated : 0);
    }
    const aId = Number(a.id);
    const bId = Number(b.id);
    return Number.isFinite(aId) && Number.isFinite(bId) ? bId - aId : 0;
  });

  const hasActiveFilters =
    userSearch.trim() !== '' ||
    permissionFilter !== 'All' ||
    statusFilter !== 'All' ||
    collegeFilter !== 'All';

  const clearFilters = () => {
    setUserSearch('');
    setPermissionFilter('All');
    setStatusFilter('All');
    setCollegeFilter('All');
    setUserPage(1);
  };

  const userPageSize = 5;
  const safeUserPage = Math.min(
    userPage,
    Math.max(1, Math.ceil(visibleUsers.length / userPageSize))
  );
  const pagedUsers = visibleUsers.slice(
    (safeUserPage - 1) * userPageSize,
    safeUserPage * userPageSize
  );

  const selectablePageUsers = pagedUsers.filter((u) => !isUserPending(u) && String(u.id) !== String(signedInUser?.id));
  const allPageUsersSelected = selectablePageUsers.length > 0 && selectablePageUsers.every((u) => selectedUserIds.includes(String(u.id)));
  const activeCount = users.filter(isUserActive).length;
  const pendingCount = users.filter(isUserPending).length;
  const toggleUserSelection = (id) => {
    const key = String(id);
    setSelectedUserIds((current) => current.includes(key) ? current.filter((value) => value !== key) : [...current, key]);
  };

  const togglePageSelection = () => {
    const pageIds = selectablePageUsers.map((u) => String(u.id));
    setSelectedUserIds((current) => allPageUsersSelected
      ? current.filter((id) => !pageIds.includes(id))
      : [...new Set([...current, ...pageIds])]);
  };

  const runBulkAction = async () => {
    if (!bulkConfirm || selectedUserIds.length === 0) return;
    setBulkBusy(true);
    setBulkError('');
    try {
      if (bulkConfirm.type === 'status') {
        await api.patch('/users/bulk/status', { user_ids: selectedUserIds, status: bulkConfirm.status });
      } else {
        if (!bulkUnit) throw new Error('Choose a unit before applying the change.');
        await api.patch('/users/bulk/scope', { user_ids: selectedUserIds, scope_code: bulkUnit });
      }
      setSelectedUserIds([]);
      setBulkConfirm(null);
      await fetchUsers();
      setAlertModal({ title: 'Bulk update complete', description: `${selectedUserIds.length} user account(s) updated.` });
    } catch (err) {
      setBulkError(err.message || 'The bulk update could not be completed.');
      setBulkConfirm(null);
    } finally {
      setBulkBusy(false);
    }
  };

  const activeCampusAdminCount = users.filter(
    (u) => isCampusAdminUser(u) && isUserActive(u)
  ).length;

  const handleApprovePending = (u) => {
    setApproveError('');
    setApproveTarget(u);
  };

  // Unit and permissions are saved while the account is still pending; activation comes last,
  // so a failure part-way never lets someone in with the wrong access.
  const handleConfirmApprove = async ({ unit, caps }) => {
    if (!approveTarget) return;
    const { id } = approveTarget;
    try {
      setApproving(true);
      setApproveError('');
      // Always sent: a failed earlier attempt may have already moved the unit.
      if (isCampusAdmin) {
        await api.patch(`/users/${id}/scopes`, { scope_code: unit });
      }
      await api.patch(`/users/${id}/capabilities`, caps);
      await api.patch(`/users/${id}/status`, { status: 'active' });
      await fetchUsers();
      setApproveTarget(null);
      setAlertModal({
        title: 'User approved',
        description: `${approveTarget.full_name || approveTarget.email} can now sign in.`,
      });
    } catch (err) {
      setApproveError(err.message || 'Could not approve user.');
    } finally {
      setApproving(false);
    }
  };

  const handleRejectPending = async (u) => {
    if (!u) return;
    try {
      setActionError('');
      await api.delete(`/users/${u.id}`);
      setRejectTarget(null);
      await fetchUsers();
    } catch (err) {
      setRejectTarget(null);
      setActionError(err.message || 'Could not reject request.');
    }
  };

  const handleConfirmRemoveCollege = async () => {
    if (!removeCollegeTarget) return;
    try {
      setColError('');
      await removeCollege(removeCollegeTarget.id || removeCollegeTarget.code);
      setRemoveCollegeTarget(null);
    } catch (err) {
      setRemoveCollegeTarget(null);
      setColError(err.message || 'Could not remove unit.');
    }
  };

  const handleSaveScopes = async () => {
    if (!editScopeTarget) return;
    if (!editScopeCollege) {
      setScopeError('Please select a unit.');
      return;
    }
    try {
      setSavingScopes(true);
      setScopeError('');
      await api.patch(`/users/${editScopeTarget.id}/scopes`, { allowed_colleges: [editScopeCollege] });
      await fetchUsers();
      setEditScopeTarget(null);
    } catch (err) {
      setScopeError(err.message || 'Could not update unit assignment.');
    } finally {
      setSavingScopes(false);
    }
  };

  const handleAddCollege = async (e) => {
    e.preventDefault();
    if (!newColCode.trim() || !newColName.trim()) {
      setColError('Short code and full name are required.');
      return;
    }
    try {
      setSavingCol(true);
      setColError('');
      await addCollege({ code: newColCode, name: newColName, category: newColCategory });
      setNewColCode('');
      setNewColName('');
      setAddUnitOpen(false);
    } catch (err) {
      setColError(err.message || 'Could not add unit.');
    } finally {
      setSavingCol(false);
    }
  };

  const startEditUnit = (unit) => {
    setEditUnitError('');
    setEditUnit({ code: unit.code, name: unit.name || '', category: unit.category || UNIT_GROUPS[0] });
  };

  const handleSaveUnit = async (e) => {
    e.preventDefault();
    if (!editUnit) return;
    if (editUnit.name.trim().length < 2) {
      setEditUnitError('Full name must be at least 2 characters.');
      return;
    }
    try {
      setSavingEditUnit(true);
      setEditUnitError('');
      await updateCollege(editUnit.code, { name: editUnit.name, category: editUnit.category });
      setEditUnit(null);
    } catch (err) {
      setEditUnitError(err.message || 'Could not save unit.');
    } finally {
      setSavingEditUnit(false);
    }
  };

  const openAddUserModal = () => {
    setUserError('');
    setAddUserStep(1);
    setNewUserPreset('author');
    setNewCollege('');
    setSelectedOrgId('');
    setNewOrgName('');
    setNewOrgCode('');
    setNewAdviserName('');
    setNewAdviserEmail('');
    setNewUserCaps(ACCOUNT_TYPES[0].caps);
    fetchOrganizations();
    setShowAddUser(true);
  };

  const handleAdvanceToStep2 = () => {
    if (!newFirstName.trim() || !newLastName.trim() || !newEmail.trim()) {
      setUserError('First name, last name, and email are required.');
      return;
    }
    if (!isPasswordStrong(newPassword)) {
      setUserError('Temporary password must be 8+ characters with uppercase, lowercase, number, and symbol.');
      return;
    }
    if (!newCollege) {
      setUserError('Please select an assigned unit.');
      return;
    }
    if (newUserPreset === 'author' && orgsList.length > 0 && !selectedOrgId) {
      const match = orgsList.find((o) => o.scope_code === newCollege) || orgsList[0];
      if (match) {
        setSelectedOrgId(match.id);
        if (!newAdviserName) setNewAdviserName(match.adviser_name || 'Prof. Faculty Adviser');
        if (!newAdviserEmail) setNewAdviserEmail(match.adviser_email || '');
      }
    }
    setUserError('');
    setAddUserStep(2);
  };

  const handleAddUser = async (e) => {
    if (e && e.preventDefault) e.preventDefault();

    // Prevent premature submission if still on Step 1
    if (addUserStep === 1) {
      handleAdvanceToStep2();
      return;
    }

    if (!newFirstName.trim() || !newLastName.trim() || !newEmail.trim()) {
      setUserError('First name, last name, and email are required.');
      setAddUserStep(1);
      return;
    }
    if (!isPasswordStrong(newPassword)) {
      setUserError('Temporary password must be 8+ characters with uppercase, lowercase, number, and symbol.');
      setAddUserStep(1);
      return;
    }
    if (!newCollege) {
      setUserError('Please select an assigned unit.');
      setAddUserStep(1);
      return;
    }

    // Validation for Student Author: Adviser email and name are mandatory
    if (newUserPreset === 'author') {
      if (!newAdviserEmail.trim()) {
        setUserError('Please enter the Faculty Adviser email (for 1-click approvals).');
        return;
      }
      if (!newAdviserName.trim()) {
        setUserError('Please enter the Faculty Adviser full name.');
        return;
      }
      if ((selectedOrgId === 'new' || (!selectedOrgId && orgsList.length === 0)) && !newOrgName.trim()) {
        setUserError('Please provide the Student Organization name.');
        return;
      }
    }

    const fullName = `${newFirstName.trim()} ${newLastName.trim()}`;

    try {
      setSubmittingUser(true);
      setUserError('');
      await api.post('/users', {
        full_name: fullName,
        email: newEmail.trim(),
        password: newPassword.trim(),
        college: newCollege === 'ALL' ? 'ALL' : newCollege,
        scope_code: newCollege === 'ALL' ? 'ALL' : newCollege,
        allowed_colleges: newCollege === 'ALL' ? [] : [newCollege],
        department: newCollege === 'ALL' ? 'Campus-Wide' : newCollege,
        organization_id: selectedOrgId === 'new' ? null : (selectedOrgId || null),
        org_name: newOrgName.trim() || undefined,
        org_code: newOrgCode.trim() || undefined,
        adviser_name: newAdviserName.trim() || undefined,
        adviser_email: newAdviserEmail.trim() || undefined,
        ...newUserCaps,
      });
      await fetchUsers();
      setNewFirstName('');
      setNewLastName('');
      setNewEmail('');
      setNewPassword('');
      setNewCollege('');
      setSelectedOrgId('');
      setNewOrgName('');
      setNewOrgCode('');
      setNewAdviserName('');
      setNewAdviserEmail('');
      setNewUserPreset('author');
      setNewUserCaps(ACCOUNT_TYPES[0].caps);
      setAddUserStep(1);
      setShowAddUser(false);
      setAlertModal({
        title: 'User created',
        description: `${fullName} has been added to the control room directory.`,
      });
    } catch (err) {
      setUserError(err.message || 'Failed to create user account.');
    } finally {
      setSubmittingUser(false);
    }
  };

  const confirmToggleStatus = async () => {
    if (!accountStatusTarget) return;
    const target = accountStatusTarget;
    const isCurrentlyActive = isUserActive(target);
    if (isCurrentlyActive && isCampusAdminUser(target) && activeCampusAdminCount <= 1) {
      setAccountStatusTarget(null);
      setActionError('Cannot disable the last active Campus Admin.');
      return;
    }
    const resolvedReason = isCurrentlyActive
      ? (disableReasonOption === 'Other'
          ? disableReasonCustom.trim() || 'Other'
          : disableReasonCustom.trim()
            ? `${disableReasonOption} — ${disableReasonCustom.trim()}`
            : disableReasonOption)
      : null;

    try {
      setActionError('');
      await api.patch(`/users/${target.id}`, {
        is_active: !isCurrentlyActive,
        disabled_reason: resolvedReason,
      });
      setUsers((current) =>
        current.map((u) =>
          u.id === target.id
            ? {
                ...u,
                is_active: !isCurrentlyActive,
                status: !isCurrentlyActive ? 'active' : 'disabled',
                disabled_reason: resolvedReason,
              }
            : u
        )
      );
      setAccountStatusTarget(null);
      setDisableReasonOption(DISABLE_REASONS[0]);
      setDisableReasonCustom('');
    } catch (err) {
      setAccountStatusTarget(null);
      setActionError(err.message || `Failed to update status for ${target.full_name || target.email}.`);
    }
  };

  const handleExportCsv = () => {
    // #19: Blob-based download with full RFC-4180 quote escaping on every
    // field (not just name), instead of an encodeURI(data:) href.
    const rows = users.map((u) => {
      const name = u.full_name || u.name || '';
      const role = getAccountLabel(u);
      const status = isUserPending(u) ? 'Pending' : (isUserActive(u) ? 'Active' : 'Disabled');
      const assignedList = Array.isArray(u.allowed_colleges) && u.allowed_colleges.length > 0
        ? u.allowed_colleges
        : (u.college ? [u.college] : (u.department ? [u.department] : []));
      const unit = u.scope_code
        ? (u.scope_code === 'ALL' ? 'Campus-Wide' : u.scope_code)
        : (isCampusAdminUser(u) || assignedList.some((c) => c === 'ALL' || c === 'Campus-Wide')
          ? 'Campus-Wide'
          : (assignedList[0] || ''));
      return [name, u.email || '', unit, role, status, ''].map(csvEscape);
    });
    const csvContent = [CSV_COLUMNS.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    downloadCsv(`paskil-users-${new Date().toISOString().slice(0, 10)}.csv`, csvContent);
  };

  const downloadImportTemplate = () => {
    const sampleRow = [
      'Juan Dela Cruz',
      'juan.delacruz@wmsu.edu.ph',
      'CCS',
      '',
      '',
      'TempPass123!',
    ].map(csvEscape);
    const csvContent = [CSV_COLUMNS.join(','), sampleRow.join(',')].join('\r\n');
    downloadCsv('paskil-users-import-template.csv', csvContent);
  };

  const handleImportFileSelected = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportFileName(file.name);
    setImportError('');
    setImportRows([]);
    setImportErrors([]);
    try {
      const text = await file.text();
      const rows = parseCsvText(text);
      if (rows.length === 0) {
        setImportError('The CSV file is empty.');
        return;
      }
      const headers = rows[0].map((h) => h.trim().toLowerCase().replace(/^\ufeff/, ''));
      const dataRows = rows.slice(1);
      const parsed = [];
      const errors = [];
      dataRows.forEach((r, idx) => {
        const record = {};
        headers.forEach((h, colIdx) => {
          record[h] = (r[colIdx] ?? '').trim();
        });
        // Accept the older "college" header too
        if (!record.unit && record.college) record.unit = record.college;
        const lineNumber = idx + 2; // header is line 1, rows are 1-indexed after it
        if (!record.full_name) errors.push(`Row ${lineNumber}: full_name is required.`);
        if (!record.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) {
          errors.push(`Row ${lineNumber}: a valid email is required.`);
        }
        if (!record.password || record.password.length < 6) {
          errors.push(`Row ${lineNumber}: password must be at least 6 characters.`);
        }
        // Only the columns the server uses are sent; role/status are ignored on import
        parsed.push({ full_name: record.full_name, email: record.email, password: record.password, college: record.unit || '' });
      });
      setImportRows(parsed);
      setImportErrors(errors);
    } catch (err) {
      setImportError(err.message || 'Failed to read the CSV file.');
    }
  };

  const handleSubmitImport = async () => {
    if (importRows.length === 0) {
      setImportError('Choose a CSV file with at least one user row.');
      return;
    }
    if (importErrors.length > 0) {
      setImportError('Fix the validation errors before importing.');
      return;
    }
    try {
      setSubmittingImport(true);
      setImportError('');
      const result = await api.post('/users/import', { administrators: importRows });
      await fetchUsers();
      setShowImportCsv(false);
      setImportRows([]);
      setImportErrors([]);
      setImportFileName('');
      const createdCount = result?.created ?? result?.imported ?? importRows.length;
      const skippedCount = result?.skipped ?? 0;
      setAlertModal({
        title: 'Import complete',
        description: `${createdCount} user account(s) imported${skippedCount ? `, ${skippedCount} skipped (already registered)` : ''}.`,
      });
    } catch (err) {
      setImportError(err.message || 'Failed to import administrators.');
    } finally {
      setSubmittingImport(false);
    }
  };

  return (
    <div className="page-dark users-page-dark">
      {apiOffline && (
        <div className="offline-banner" role="status">
          <AlertCircle size={15} />
          <span>Backend unreachable — showing cached user directory.</span>
        </div>
      )}

      {actionError && (
        <div className="pairing-error" role="alert" style={{ marginBottom: '12px' }}>
          {actionError}
        </div>
      )}

      <div className="page-heading">
        <div>
          <div className="eyebrow">CONTROL ROOM / USERS &amp; UNITS</div>
          <h2>User &amp; Unit Management</h2>
        </div>
        {activeTab === 'users' && (
          <div className="page-actions">
            <button type="button" className="wire-button" onClick={handleExportCsv}>
              <svg className="button-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 3v9m0 0 3.5-3.5M10 12 6.5 8.5M4 15.5h12" />
              </svg>
              Export CSV
            </button>
            <button
              type="button"
              className="wire-button"
              onClick={() => {
                setImportError('');
                setImportRows([]);
                setImportErrors([]);
                setImportFileName('');
                setShowImportCsv(true);
              }}
            >
              <svg className="button-icon" viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 13V4m0 0-3.5 3.5M10 4l3.5 3.5M4 15.5h12" />
              </svg>
              Import CSV
            </button>
            <button
              type="button"
              className="wire-button dark"
              onClick={openAddUserModal}
            >
              Add user <span>+</span>
            </button>
          </div>
        )}
      </div>

      <div className="page-tabs-row" role="tablist" aria-label="User and unit management sections">
        {/* Counts live in the tabs (GitHub/Linear style) instead of a separate "Total users" card */}
        {[
          { value: 'All', label: 'All users', count: users.length },
          { value: 'Active', label: 'Active', count: activeCount },
          { value: 'Pending', label: 'Pending approval', count: pendingCount },
          { value: 'Disabled', label: 'Disabled', count: users.length - activeCount - pendingCount },
        ].map((tab) => (
          <button key={tab.value} type="button" role="tab"
            aria-selected={activeTab === 'users' && statusFilter === tab.value}
            className={`page-tab ${activeTab === 'users' && statusFilter === tab.value ? 'active' : ''}`}
            onClick={() => { setActiveTab('users'); setStatusFilter(tab.value); setUserPage(1); }}>
            {tab.label}
            <span className={`page-tab-count${tab.value === 'Pending' && tab.count > 0 ? ' attention' : ''}`}>{tab.count}</span>
          </button>
        ))}
        <button type="button" role="tab" aria-selected={activeTab === 'colleges'}
          className={`page-tab ${activeTab === 'colleges' ? 'active' : ''}`}
          onClick={() => setActiveTab('colleges')}>
          Units
          <span className="page-tab-count">{colleges.length}</span>
        </button>
      </div>

      {activeTab === 'colleges' ? (
        <section className="units-panel" aria-labelledby="units-heading">
          <div className="units-panel-head">
            <div>
              <h3 id="units-heading">Campus units</h3>
              <p>Colleges, offices and student groups that users and displays can belong to.</p>
            </div>
            {isCampusAdmin && !addUnitOpen && (
              <button type="button" className="wire-button dark" onClick={() => { setColError(''); setAddUnitOpen(true); }}>
                <Plus size={14} /> Add unit
              </button>
            )}
          </div>

          {isCampusAdmin && addUnitOpen && (
            <form onSubmit={handleAddCollege} className="units-add-form">
              <input
                className="field units-add-code"
                value={newColCode}
                onChange={(e) => setNewColCode(e.target.value.toUpperCase())}
                placeholder="Code, e.g. CAIS"
                aria-label="Short code"
                maxLength={30}
                autoFocus
              />
              <input
                className="field"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="Full name, e.g. College of Asian & Islamic Studies"
                aria-label="Full name"
                maxLength={150}
              />
              <CustomSelect
                ariaLabel="Unit group"
                value={newColCategory}
                options={UNIT_GROUPS.map((group) => ({ value: group, label: group }))}
                onChange={setNewColCategory}
              />
              <button type="button" className="wire-button" onClick={() => { setAddUnitOpen(false); setColError(''); }}>Cancel</button>
              <button type="submit" className="wire-button dark" disabled={savingCol}>{savingCol ? 'Adding...' : 'Add'}</button>
              {colError && <p className="units-add-error" role="alert">{colError}</p>}
            </form>
          )}

          {UNIT_GROUPS.concat([...new Set(colleges.map((c) => c.category))].filter((g) => !UNIT_GROUPS.includes(g)))
            .map((group) => ({ group, items: colleges.filter((c) => (c.category || '') === group) }))
            .filter(({ items }) => items.length > 0)
            .map(({ group, items }) => (
              <div key={group} className="units-group">
                <h4 className="units-group-title">{group} <span>{items.length}</span></h4>
                <ul className="units-list">
                  {items.map((c) => (editUnit?.code === c.code ? (
                    <li key={c.code} className="units-row is-editing">
                      <form className="units-edit-form" onSubmit={handleSaveUnit} onKeyDown={(e) => { if (e.key === 'Escape') setEditUnit(null); }}>
                        <span className="units-code" title="Unit codes can't be changed">{c.code}</span>
                        <input
                          className="field"
                          value={editUnit.name}
                          onChange={(e) => setEditUnit((u) => ({ ...u, name: e.target.value }))}
                          aria-label={`Full name for ${c.code}`}
                          maxLength={150}
                          autoFocus
                        />
                        <CustomSelect
                          ariaLabel={`Group for ${c.code}`}
                          value={editUnit.category}
                          options={UNIT_GROUPS.map((g) => ({ value: g, label: g }))}
                          onChange={(value) => setEditUnit((u) => ({ ...u, category: value }))}
                        />
                        <button type="button" className="wire-button" onClick={() => setEditUnit(null)}>Cancel</button>
                        <button type="submit" className="wire-button dark" disabled={savingEditUnit}>{savingEditUnit ? 'Saving...' : 'Save'}</button>
                        {editUnitError && <p className="units-add-error" role="alert">{editUnitError}</p>}
                      </form>
                    </li>
                  ) : (
                    <li key={c.code} className="units-row">
                      <span className="units-code">{c.code}</span>
                      <span className="units-name">{c.name}</span>
                      {isCampusAdmin && (
                        <span className="units-row-actions">
                        <button
                          type="button"
                          className="icon-action-btn"
                          aria-label={`Edit ${c.code}`}
                          title={`Edit ${c.code}`}
                          onClick={() => startEditUnit(c)}
                        >
                          <PenLine size={14} />
                        </button>
                        <button
                          type="button"
                          className="icon-action-btn danger"
                          aria-label={`Remove ${c.code}`}
                          title={`Remove ${c.code}`}
                          onClick={() => setRemoveCollegeTarget(c)}
                        >
                          <Trash2 size={14} />
                        </button>
                        </span>
                      )}
                    </li>
                  )))}
                </ul>
              </div>
            ))}
        </section>
      ) : (
        <>
          {pendingCount > 0 && statusFilter !== 'Pending' && (
            <div className="pending-banner" role="status">
              <span>
                <strong>{pendingCount} sign-up request{pendingCount === 1 ? '' : 's'}</strong> waiting for approval.
              </span>
              <button
                type="button"
                className="text-action"
                onClick={() => {
                  setStatusFilter('Pending');
                  setUserPage(1);
                }}
              >
                Review
              </button>
            </div>
          )}

      <div className="market-toolbar">
        <button type="button" className={`filter-toggle-pill ${filtersOpen ? 'active' : ''}`} onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen}>
          {filtersOpen ? <ChevronLeft size={14} /> : <SlidersHorizontal size={14} />} Filters
        </button>
        <div className="market-search-pill"><Search size={14} /><input aria-label="Search users by name or email" value={userSearch} onChange={(e) => { setUserSearch(e.target.value); setUserPage(1); }} placeholder="Search name or email..." /></div>
        <CustomSelect ariaLabel="Sort users" value={sortBy} onChange={(value) => { setSortBy(value); setUserPage(1); }} options={[
          { value: 'newest', label: 'Sort: Newest' },
          { value: 'name', label: 'Sort: Name A–Z' },
        ]} />
        </div>

      <div className="market-workspace">
        {filtersOpen && <aside className="market-filter-sidebar" aria-label="User filters">
          <div className="filter-accordion">
            <button type="button" className="filter-accordion-head" onClick={() => setUnitsOpen((open) => !open)} aria-expanded={unitsOpen}><span>Units</span>{unitsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
            {unitsOpen && <>
              <div className="filter-sidebar-search"><Search size={13} /><input value={unitSearch} onChange={(e) => setUnitSearch(e.target.value)} placeholder="Filter units..." aria-label="Filter units" /></div>
              <div className="filter-sidebar-list">{collegeOptions.filter((option) => option.label.toLowerCase().includes(unitSearch.toLowerCase())).map((option) => <button key={option.value} type="button" className={`filter-sidebar-row ${collegeFilter === option.value ? 'active' : ''}`} onClick={() => { setCollegeFilter(option.value); setUserPage(1); }}><span className="filter-row-name">{option.label}</span></button>)}</div>
            </>}
          </div>
          <div className="filter-accordion">
            <button type="button" className="filter-accordion-head" onClick={() => setPermsOpen((open) => !open)} aria-expanded={permsOpen}><span>Permissions</span>{permsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
            {permsOpen && <div className="filter-sidebar-list">{[{ value: 'All', label: 'All permissions' }, ...CAPABILITIES.map(({ key, label }) => ({ value: key, label }))].map((permission) => <button key={permission.value} type="button" className={`filter-sidebar-row ${permissionFilter === permission.value ? 'active' : ''}`} onClick={() => { setPermissionFilter(permission.value); setUserPage(1); }}><span className="filter-row-name">{permission.label}</span></button>)}</div>}
          </div>
        </aside>}
        <div className="market-content-area">
      {selectedUserIds.length > 0 && (
        <div className="bulk-user-toolbar" role="toolbar" aria-label="Bulk actions for selected users">
          <strong className="bulk-count">{selectedUserIds.length} selected</strong>
          <span className="bulk-divider" aria-hidden="true" />
          <button type="button" className="bulk-action" disabled={bulkBusy} onClick={() => setBulkConfirm({ type: 'status', status: 'active', label: 'Enable selected accounts' })}><UserCheck size={14} /> Enable</button>
          <button type="button" className="bulk-action danger" disabled={bulkBusy} onClick={() => setBulkConfirm({ type: 'status', status: 'disabled', label: 'Disable selected accounts' })}><UserX size={14} /> Disable</button>
          {isCampusAdmin && (
            <>
              <span className="bulk-divider" aria-hidden="true" />
              <CustomSelect
                className="bulk-unit-select"
                ariaLabel="Assign selected users to unit"
                value={bulkUnit}
                onChange={setBulkUnit}
                options={[{ value: '', label: 'Move to unit…' }, ...adminCollegeOptions.filter((option) => option.value)]}
              />
              <button type="button" className="bulk-action" disabled={bulkBusy || !bulkUnit} onClick={() => setBulkConfirm({ type: 'scope', label: 'Reassign selected users' })}>Apply</button>
            </>
          )}
          <button type="button" className="bulk-clear" disabled={bulkBusy} onClick={() => setSelectedUserIds([])} aria-label="Clear selection" title="Clear selection"><X size={16} /></button>
        </div>
      )}
      {bulkError && <p role="alert" className="form-error">{bulkError}</p>}
      {loading ? (
        <div className="sketch-box user-table"><div className="empty-row">Loading users...</div></div>
      ) : pagedUsers.length === 0 ? (
        <div className="sketch-box user-table">
          <EmptyState
            icon={<UsersIcon size={26} />}
            title={hasActiveFilters ? 'No users match your filters' : 'No users found'}
            description={
              hasActiveFilters
                ? 'Try clearing your search, role, unit, or status filters.'
                : 'Add an administrator account or import multiple accounts from a CSV file.'
            }
            actionLabel={hasActiveFilters ? 'Clear filters' : 'Add user +'}
            onAction={hasActiveFilters ? clearFilters : openAddUserModal}
          />
        </div>
      ) : (
        <div className="sketch-box user-table table-layout">
          <div className="user-head" style={{ gridTemplateColumns: '32px 40px 1.1fr 1.5fr 1fr .8fr 1fr' }}>
            <span><input type="checkbox" aria-label="Select eligible users on this page" checked={allPageUsersSelected} onChange={togglePageSelection} /></span>
            <span style={{ gridColumn: '2 / span 2' }}>USER</span>
            <span>CONTACT</span>
            <span>UNIT</span>
            <span>STATUS</span>
            <span>ACTIONS</span>
          </div>
          {pagedUsers.map((u) => {
            const name = u.full_name || u.name || 'Admin';
            const initials = name
              .split(' ')
              .map((part) => part[0])
              .join('')
              .slice(0, 2)
              .toUpperCase();
            const isPending = isUserPending(u);
            const isActive = isUserActive(u);
            const isLastCampusAdmin = isCampusAdminUser(u) && isActive && activeCampusAdminCount <= 1;
            const isSelf = String(u.id) === String(signedInUser?.id);
            const assignedCollege = getSingleAdminCollege(u);
            const requestedCollege = u.college || u.requested_college || (Array.isArray(u.allowed_colleges) && u.allowed_colleges[0]) || 'Unassigned';
            const pendingMeta = [u.department, u.position].filter(Boolean).join(' • ');

            return (
              <div className="user-row" key={u.id || u.email} style={{ gridTemplateColumns: '32px 40px 1.1fr 1.5fr 1fr .8fr 1fr' }}>
                <label className="user-select-cell"><input type="checkbox" aria-label={"Select " + name} disabled={isPending || isSelf} checked={selectedUserIds.includes(String(u.id))} onChange={() => toggleUserSelection(u.id)} /></label>
                <div className="user-avatar">{initials}</div>
                <strong className="user-row-name">{name}</strong>
                <span className="user-row-email">{u.email}</span>
                <span className="user-row-unit">
                  {isPending ? (
                    <div className="pending-request-meta">
                      <span className="orientation-badge college-scope-pill" title={formatLabel(requestedCollege)}>
                        Requested: {requestedCollege === 'ALL' ? 'Campus-Wide' : requestedCollege}
                      </span>
                      {pendingMeta && <small className="role-college" title={pendingMeta}>{pendingMeta}</small>}
                    </div>
                  ) : u.scope_code === 'ALL' ? (
                    <small className="role-college">Campus-Wide</small>
                  ) : (
                    <span className="role-college-pills">
                      <span className="orientation-badge college-scope-pill" title={assignedCollege ? formatLabel(assignedCollege) : 'Unassigned'}>
                        {assignedCollege ? assignedCollege.toUpperCase() : 'Unassigned'}
                      </span>
                    </span>
                  )}
                </span>
                <span className="user-row-status">
                  <span className={`content-status ${isPending ? 'scheduled' : isActive ? 'active' : 'expired'}`}>
                    {isPending ? 'Pending' : isActive ? 'Active' : 'Disabled'}
                  </span>
                  {!isActive && !isPending && u.disabled_reason && (
                    <small className="disabled-reason-note" title={u.disabled_reason}>{u.disabled_reason}</small>
                  )}
                </span>
                <span className="row-actions">
                  {isPending ? (
                    <>
                      <button type="button" className="icon-action-btn fb-posted-btn" title="Approve account" onClick={() => handleApprovePending(u)}>
                        <Check size={15} /><span className="btn-label">Approve</span>
                      </button>
                      <button type="button" className="icon-action-btn danger" title="Reject request" onClick={() => setRejectTarget(u)}>
                        <X size={15} /><span className="btn-label">Reject</span>
                      </button>
                    </>
                  ) : (
                    <>
                      {isCampusAdmin && (
                        <button type="button" className="icon-action-btn" title={isSelf ? 'View your permissions' : 'View and edit permissions'} onClick={() => { setCapabilitiesTarget(u); setCapError(''); }}>
                          <Key size={15} /><span className="btn-label">Perms</span>
                        </button>
                      )}
                      {!isCampusAdminUser(u) && (
                        <button type="button" className="icon-action-btn" title="Assign unit" onClick={() => { setScopeError(''); setEditScopeCollege(assignedCollege); setEditScopeTarget(u); }}>
                          <Shield size={15} /><span className="btn-label">Unit</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className={`icon-action-btn ${isActive ? 'danger' : ''}`}
                        disabled={isLastCampusAdmin}
                        title={isLastCampusAdmin ? 'Cannot disable the last active Campus Admin' : isActive ? 'Disable account' : 'Enable account'}
                        aria-label={`${isActive ? 'Disable' : 'Enable'} account for ${name}`}
                        onClick={() => { setDisableReasonOption(DISABLE_REASONS[0]); setDisableReasonCustom(''); setAccountStatusTarget(u); }}
                      >
                        {isActive ? <UserX size={15} /> : <UserCheck size={15} />}
                        <span className="btn-label">{isActive ? 'Disable' : 'Enable'}</span>
                      </button>
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}

      <Pagination
        currentPage={safeUserPage}
        totalItems={visibleUsers.length}
        pageSize={userPageSize}
        onPageChange={setUserPage}
      />
        </div>
      </div>
        </>
      )}

      <ConfirmModal
        open={Boolean(bulkConfirm)}
        eyebrow="BULK USER ACTION"
        title={bulkConfirm?.label || 'Confirm bulk update'}
        description={bulkConfirm?.type === 'status' && bulkConfirm.status === 'disabled'
          ? 'Disable ' + selectedUserIds.length + ' selected account(s)? They will no longer be able to sign in.'
          : bulkConfirm?.type === 'scope'
            ? 'Move ' + selectedUserIds.length + ' selected account(s) to ' + formatLabel(bulkUnit) + '?'
            : 'Enable ' + selectedUserIds.length + ' selected account(s)?'}
        confirmLabel={bulkBusy ? 'Applying…' : 'Confirm'}
        cancelLabel="Cancel"
        danger={bulkConfirm?.type === 'status' && bulkConfirm.status === 'disabled'}
        onCancel={() => setBulkConfirm(null)}
        onConfirm={runBulkAction}
      />

      {showAddUser && (
        <div className="user-modal-wash" onClick={() => setShowAddUser(false)}>
          <form
            className="sketch-box add-user-modal"
            style={{ maxWidth: 540, width: '92vw' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby={addUserTitleId}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleAddUser}
            onKeyDown={(e) => {
              // Only text fields: buttons and switches keep their native Enter behaviour.
              if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
                e.preventDefault();
                if (addUserStep === 1) {
                  handleAdvanceToStep2();
                }
              }
            }}
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow">USER ONBOARDING</div>
                <h2 id={addUserTitleId}>Add User Account</h2>
              </div>
              <button
                type="button"
                className="text-action"
                onClick={() => setShowAddUser(false)}
              >
                Close
              </button>
            </div>

            {/* Guided Step Progress Bar */}
            <div className="wizard-modal-steps" role="tablist">
              <button
                type="button"
                className={`wizard-modal-step-btn ${addUserStep === 1 ? 'active' : ''}`}
                onClick={() => setAddUserStep(1)}
              >
                <span className="wizard-modal-step-badge">1</span>
                <span>Account Identity</span>
              </button>
              <button
                type="button"
                className={`wizard-modal-step-btn ${addUserStep === 2 ? 'active' : ''}`}
                onClick={handleAdvanceToStep2}
              >
                <span className="wizard-modal-step-badge">2</span>
                <span>{newUserPreset === 'author' ? 'Adviser & Organization' : 'Permissions'}</span>
              </button>
            </div>

            {addUserStep === 1 && (
              <div className="registration-fields" style={{ padding: '4px 0' }}>
                <div className="account-types">
                  <div className="perm-group-title" id={`${addUserTitleId}-type`}>Account type</div>
                  <div className="account-type-grid" role="group" aria-labelledby={`${addUserTitleId}-type`}>
                    {ACCOUNT_TYPES.map(({ id, label, desc, Icon, caps, campusWide }) => (
                      <button
                        key={id}
                        type="button"
                        className="account-type"
                        aria-pressed={newUserPreset === id}
                        onClick={() => {
                          setNewUserPreset(id);
                          setNewUserCaps({ ...caps });
                          if (campusWide) {
                            setNewCollege('ALL');
                          } else if (newCollege === 'ALL') {
                            setNewCollege('');
                          }
                        }}
                      >
                        <Icon size={16} aria-hidden="true" />
                        <span className="account-type-label">{label}</span>
                        <span className="account-type-desc">{desc}</span>
                      </button>
                    ))}
                  </div>
                  <p className="perm-note">Sets the starting permissions. You can change them later.</p>
                </div>

                <div className="name-fields">
                  <label>
                    FIRST NAME
                    <input
                      className="field"
                      value={newFirstName}
                      onChange={(e) => setNewFirstName(e.target.value)}
                      placeholder="Include middle name if used"
                      autoFocus
                    />
                  </label>
                  <label>
                    LAST NAME
                    <input
                      className="field"
                      value={newLastName}
                      onChange={(e) => setNewLastName(e.target.value)}
                      placeholder="Last name"
                    />
                  </label>
                </div>

                <label>
                  INSTITUTIONAL EMAIL
                  <input
                    className="field"
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="name@wmsu.edu.ph"
                  />
                </label>

                <label>
                  TEMPORARY PASSWORD (USER MUST CHANGE ON FIRST LOGIN)
                  <PasswordInput
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Create a strong temporary password"
                    showRequirements
                  />
                </label>

                <label>
                  ASSIGNED UNIT
                  <CustomSelect
                    className="field"
                    value={newCollege}
                    onChange={setNewCollege}
                    ariaLabel="Select unit"
                    options={[
                      { value: 'ALL', label: 'Campus-Wide' },
                      ...adminCollegeOptions,
                    ]}
                  />
                </label>
              </div>
            )}

            {addUserStep === 2 && (
              <div className="registration-fields" style={{ padding: '4px 0' }}>
                {newUserPreset === 'author' ? (
                  <div className="adviser-section">
                    <div className="perm-group-title">Student organization and faculty adviser</div>

                    <label>
                      <span className="field-caption">
                        AFFILIATED STUDENT ORGANIZATION *
                      </span>
                      <CustomSelect
                        ariaLabel="Affiliated student organization"
                        value={selectedOrgId}
                        options={[
                          { value: '', label: 'Select accredited organization...' },
                          ...orgsList.map((org) => ({
                            value: org.id,
                            label: `${org.name} (${org.code}), ${org.scope_code}`,
                          })),
                          { value: 'new', label: 'Register a new student organization...' },
                        ]}
                        onChange={(val) => {
                          setSelectedOrgId(val);
                          if (val && val !== 'new') {
                            const found = orgsList.find((o) => o.id === val);
                            if (found) {
                              setNewAdviserName(found.adviser_name || '');
                              setNewAdviserEmail(found.adviser_email || '');
                            }
                          } else if (val === 'new') {
                            setNewAdviserName('');
                            setNewAdviserEmail('');
                          }
                        }}
                      />
                    </label>

                    {(selectedOrgId === 'new' || (!selectedOrgId && orgsList.length === 0)) && (
                      <div className="name-fields org-fields">
                        <label>
                          <span className="field-caption">ORG NAME</span>
                          <input
                            className="field"
                            value={newOrgName}
                            onChange={(e) => setNewOrgName(e.target.value)}
                            placeholder="e.g. Computer Science Society"
                          />
                        </label>
                        <label>
                          <span className="field-caption">CODE</span>
                          <input
                            className="field"
                            value={newOrgCode}
                            onChange={(e) => setNewOrgCode(e.target.value)}
                            placeholder="e.g. CSS"
                          />
                        </label>
                      </div>
                    )}

                    <div className="name-fields">
                      <label>
                        <span className="field-caption">
                          ADVISER FULL NAME *
                        </span>
                        <input
                          className="field"
                          value={newAdviserName}
                          onChange={(e) => setNewAdviserName(e.target.value)}
                          placeholder="Prof. Manuel Roxas"
                        />
                      </label>
                      <label>
                        <span className="field-caption">
                          ADVISER EMAIL *
                        </span>
                        <input
                          className="field"
                          type="email"
                          value={newAdviserEmail}
                          onChange={(e) => setNewAdviserEmail(e.target.value)}
                          placeholder="adviser@wmsu.edu.ph"
                        />
                      </label>
                    </div>

                    <p className="perm-note">
                      When this student submits an announcement, Paskil emails the adviser single-use approve and reject links.
                    </p>
                  </div>
                ) : (
                  <PermissionList
                    value={newUserCaps}
                    disabled={submittingUser}
                    onToggle={(key) => {
                      setNewUserPreset('custom');
                      setNewUserCaps((prev) => ({ ...prev, [key]: !prev[key] }));
                    }}
                  />
                )}
              </div>
            )}

            {userError && (
              <div className="pairing-error" role="alert" style={{ margin: '10px 0' }}>
                {userError}
              </div>
            )}

            <div className="modal-actions" style={{ marginTop: 16 }}>
              {addUserStep === 1 ? (
                <React.Fragment key="step-1">
                  <button
                    type="button"
                    className="wire-button"
                    onClick={() => setShowAddUser(false)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="wire-button dark"
                    onClick={handleAdvanceToStep2}
                  >
                    {newUserPreset === 'author' ? 'Next: Adviser & Organization' : 'Next: Permissions'}
                  </button>
                </React.Fragment>
              ) : (
                <React.Fragment key="step-2">
                  <button
                    type="button"
                    className="wire-button"
                    onClick={() => setAddUserStep(1)}
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    className="wire-button dark"
                    disabled={submittingUser}
                  >
                    {submittingUser ? 'Creating user...' : (newUserPreset === 'author' ? 'Create Student Author' : 'Create User Account')}
                  </button>
                </React.Fragment>
              )}
            </div>
          </form>
        </div>
      )}

      {showImportCsv && (
        <div className="user-modal-wash" onClick={() => setShowImportCsv(false)}>
          <div
            className="sketch-box add-user-modal import-csv-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby={importTitleId}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <div>
                <div className="eyebrow">USER ACCOUNTS</div>
                <h2 id={importTitleId}>Import CSV</h2>
              </div>
              <button type="button" className="text-action" onClick={() => setShowImportCsv(false)}>
                Close
              </button>
            </div>

            <div className="registration-fields import-csv-fields">
              <p className="import-csv-hint">
                Same columns as <strong>Export CSV</strong>: full_name, email, unit, role, status, password. Fill in a temporary password for each new user, they'll be asked to change it when they first sign in. Unit is a code like CCS, or Campus-Wide. Role and status are ignored, and existing emails are skipped.
              </p>
              <button type="button" className="wire-button" onClick={downloadImportTemplate}>
                Download sample template
              </button>

              <label className="import-csv-dropzone">
                <input
                  type="file"
                  className="sr-only-file-input"
                  accept=".csv,text/csv"
                  onChange={handleImportFileSelected}
                />
                <div className="import-csv-dropzone-inner">
                  <Upload size={18} />
                  <div>
                    <strong>{importFileName || 'Select a .csv file'}</strong>
                    <small>{importFileName ? 'Click to choose a different file' : 'UTF-8 CSV up to 500 users'}</small>
                  </div>
                  <span className="wire-button" aria-hidden="true">Choose file</span>
                </div>
              </label>

              {importError && (
                <div className="pairing-error" role="alert">
                  {importError}
                </div>
              )}

              {importRows.length > 0 && (
                <div className="import-csv-preview">
                  <strong>{importRows.length} row(s) detected</strong>
                  {importErrors.length > 0 && (
                    <ul className="import-csv-errors">
                      {importErrors.slice(0, 8).map((msg) => (
                        <li key={msg}>{msg}</li>
                      ))}
                      {importErrors.length > 8 && <li>...and {importErrors.length - 8} more.</li>}
                    </ul>
                  )}
                </div>
              )}
            </div>

            <div className="modal-actions">
              <button type="button" className="wire-button" onClick={() => setShowImportCsv(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="wire-button dark"
                disabled={submittingImport || importRows.length === 0 || importErrors.length > 0}
                onClick={handleSubmitImport}
              >
                {submittingImport
                  ? 'Importing...'
                  : `Import ${importRows.length || ''} user${importRows.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {accountStatusTarget && (() => {
        const targetIsActive = isUserActive(accountStatusTarget);
        return (
          <div className="user-modal-wash" onClick={() => setAccountStatusTarget(null)}>
            <div
              className="sketch-box confirm-modal"
              role="dialog"
              aria-modal="true"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="eyebrow">CONFIRMATION</div>
              <h3>
                {targetIsActive ? 'Disable user?' : 'Enable user?'}
              </h3>
              <p>
                {accountStatusTarget.full_name || accountStatusTarget.email} will{' '}
                {targetIsActive
                  ? 'lose access to the control room.'
                  : 'regain access to the control room.'}
              </p>

              {targetIsActive && (
                <div className="disable-reason-box">
                  <span className="field-caption">REASON FOR DISABLING</span>
                  <div className="disable-reason-options">
                    {DISABLE_REASONS.map((reason) => (
                      <label
                        key={reason}
                        className={`disable-reason-item ${disableReasonOption === reason ? 'selected' : ''}`}
                      >
                        <input
                          type="radio"
                          name="disableReason"
                          value={reason}
                          checked={disableReasonOption === reason}
                          onChange={() => setDisableReasonOption(reason)}
                        />
                        <span>{reason}</span>
                      </label>
                    ))}
                  </div>
                  <textarea
                    className="field disable-reason-textarea"
                    rows={2}
                    value={disableReasonCustom}
                    onChange={(e) => setDisableReasonCustom(e.target.value)}
                    placeholder={
                      disableReasonOption === 'Other'
                        ? 'Please specify the reason...'
                        : 'Optional additional details...'
                    }
                  />
                </div>
              )}

              <div className="confirm-actions">
                <button type="button" className="wire-button" onClick={() => setAccountStatusTarget(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={`wire-button ${targetIsActive ? 'danger-solid' : 'dark'}`}
                  onClick={confirmToggleStatus}
                >
                  Confirm
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {editScopeTarget && (
        <div className="user-modal-wash" onClick={() => setEditScopeTarget(null)}>
          <div className="sketch-box confirm-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="eyebrow">UNIT ASSIGNMENT</div>
            <h3>Assigned Unit: {editScopeTarget.full_name || editScopeTarget.email}</h3>
            <p>
              Select the unit this user belongs to.
            </p>
            <label style={{ display: 'block', marginBottom: 16 }}>
              <span className="field-caption">UNIT</span>
              <CustomSelect
                className="field"
                value={editScopeCollege}
                onChange={(val) => {
                  setEditScopeCollege(val);
                  if (val) setScopeError('');
                }}
                ariaLabel="Select assigned unit"
                options={adminCollegeOptions}
              />
            </label>
            {scopeError && (
              <div className="pairing-error" role="alert" style={{ marginBottom: 12 }}>
                {scopeError}
              </div>
            )}
            <div className="confirm-actions">
              <button type="button" className="wire-button" onClick={() => setEditScopeTarget(null)}>
                Cancel
              </button>
              <button type="button" className="wire-button dark" disabled={savingScopes} onClick={handleSaveScopes}>
                {savingScopes ? 'Saving...' : 'Save Assignment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {capabilitiesTarget && (
        <CapabilitiesModal
          key={capabilitiesTarget.id}
          user={capabilitiesTarget}
          unitLabel={
            capabilitiesTarget.scope_code === 'ALL'
              ? 'Campus-Wide'
              : getSingleAdminCollege(capabilitiesTarget)
                ? formatLabel(getSingleAdminCollege(capabilitiesTarget))
                : ''
          }
          readOnly={String(capabilitiesTarget.id) === String(signedInUser?.id)}
          onChangeUnit={
            isCampusAdminUser(capabilitiesTarget)
              ? undefined
              : () => {
                  setScopeError('');
                  setEditScopeCollege(getSingleAdminCollege(capabilitiesTarget));
                  setEditScopeTarget(capabilitiesTarget);
                  setCapabilitiesTarget(null);
                  setCapError('');
                }
          }
          onClose={() => {
            setCapabilitiesTarget(null);
            setCapError('');
          }}
          onSave={handleSaveCapabilities}
          saving={savingCaps}
          error={capError}
        />
      )}

      {approveTarget && (
        <ApproveUserModal
          key={approveTarget.id}
          user={approveTarget}
          approver={signedInUser}
          presets={ACCOUNT_TYPES}
          unitOptions={[{ value: 'ALL', label: 'Campus-Wide' }, ...adminCollegeOptions]}
          unitLabel={approveTarget.scope_code ? formatLabel(approveTarget.scope_code) : ''}
          initialUnit={approveTarget.scope_code === 'ALL' ? 'ALL' : getSingleAdminCollege(approveTarget)}
          canChangeUnit={isCampusAdmin}
          onClose={() => {
            setApproveTarget(null);
            setApproveError('');
          }}
          onApprove={handleConfirmApprove}
          saving={approving}
          error={approveError}
        />
      )}

      <ConfirmModal
        open={Boolean(rejectTarget)}
        eyebrow="REJECT REQUEST"
        title={`Reject and remove ${rejectTarget?.full_name || rejectTarget?.email || 'request'}?`}
        description="This pending sign-up request will be permanently deleted."
        confirmLabel="Reject & Delete"
        danger
        onCancel={() => setRejectTarget(null)}
        onConfirm={() => handleRejectPending(rejectTarget)}
      />

      <ConfirmModal
        open={Boolean(removeCollegeTarget)}
        eyebrow="REMOVE UNIT"
        title={`Remove ${removeCollegeTarget?.code || 'unit'} from directory?`}
        description={`"${removeCollegeTarget?.name || removeCollegeTarget?.code}" will be removed from the campus unit directory.`}
        confirmLabel="Remove unit"
        danger
        onCancel={() => setRemoveCollegeTarget(null)}
        onConfirm={handleConfirmRemoveCollege}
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
