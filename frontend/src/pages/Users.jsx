import React, { useState, useEffect, useMemo, useId } from 'react';
import {
  AlertCircle,
  Users as UsersIcon,
  Upload,
  UserX,
  UserCheck,
  Building2,
  Check,
  X,
  Shield,
  Plus,
  Trash2,
  Key,
  PenLine,
  BadgeCheck,
  Landmark,
  Monitor,
  SlidersHorizontal,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Search,
  LayoutGrid,
  List,
} from 'lucide-react';
import CustomSelect from '../components/common/CustomSelect.jsx';
import Pagination from '../components/common/Pagination.jsx';
import ConfirmModal from '../components/common/ConfirmModal.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CardActionMenu from '../components/common/CardActionMenu.jsx';
import CapabilitiesModal from '../components/users/CapabilitiesModal.jsx';
import PermissionList from '../components/users/PermissionList.jsx';
import { readCapabilities, isCampusAdminUser, getAccountLabel, CAPABILITIES } from '../components/users/capabilities.js';
import { useColleges } from '../utils/colleges.js';
import { useAuth } from '../context/AuthContext.jsx';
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

const IMPORT_HEADERS = ['full_name', 'email', 'password', 'role', 'college', 'department', 'position'];

// Starting permission sets for new accounts. Every flag can be changed afterwards.
const ACCOUNT_TYPES = [
  { id: 'author', label: 'Student Author', desc: 'Needs an adviser', Icon: PenLine, caps: readCapabilities({ can_submit: true }) },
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
  const [permissionFilter, setPermissionFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [collegeFilter, setCollegeFilter] = useState('All');
  const [userPage, setUserPage] = useState(1);
  const [userLayout, setUserLayout] = useState('table');
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [sortBy, setSortBy] = useState('newest');
  const [unitSearch, setUnitSearch] = useState('');
  const [unitsOpen, setUnitsOpen] = useState(true);
  const [permsOpen, setPermsOpen] = useState(true);
  const { colleges, addCollege, removeCollege, getOptions: getCollegeOptions, formatLabel } = useColleges();
  const [activeTab, setActiveTab] = useState('users');
  const [newColCode, setNewColCode] = useState('');
  const [newColName, setNewColName] = useState('');
  const [newColCategory, setNewColCategory] = useState('Academic Colleges');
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
      }).map((opt) =>
        opt.value === 'All'
          ? { ...opt, label: 'All Units', shortLabel: 'All Units' }
          : opt
      ),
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

  const activeCount = users.filter(isUserActive).length;
  const pendingCount = users.filter(isUserPending).length;
  const activeCampusAdminCount = users.filter(
    (u) => isCampusAdminUser(u) && isUserActive(u)
  ).length;

  const handleApprovePending = async (u) => {
    const isLead = isCampusAdminUser(u);
    const assignedCollege = getSingleAdminCollege(u);
    if (!isLead && !assignedCollege) {
      setScopeError('');
      setEditScopeCollege('');
      setEditScopeTarget({ ...u, _approveOnSave: true });
      return;
    }
    try {
      setActionError('');
      if (!isLead && assignedCollege) {
        await api.patch(`/users/${u.id}/scopes`, { allowed_colleges: [assignedCollege] });
      }
      await api.patch(`/users/${u.id}/status`, { status: 'active' });
      await fetchUsers();
      setAlertModal({ title: 'User approved', description: `${u.full_name || u.email} can now sign in.` });
    } catch (err) {
      setActionError(err.message || 'Could not approve user.');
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
      if (editScopeTarget._approveOnSave) {
        await api.patch(`/users/${editScopeTarget.id}/status`, { status: 'active' });
        setAlertModal({
          title: 'User approved',
          description: `${editScopeTarget.full_name || editScopeTarget.email} has been assigned to ${editScopeCollege} and can now sign in.`,
        });
      }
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
    } catch (err) {
      setColError(err.message || 'Could not add unit.');
    } finally {
      setSavingCol(false);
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
    if (newPassword.trim().length < 6) {
      setUserError('Temporary password must be at least 6 characters.');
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
        if (!newAdviserEmail) setNewAdviserEmail(match.adviser_email || 'bryansaavedrab272@gmail.com');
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
    if (newPassword.trim().length < 6) {
      setUserError('Temporary password must be at least 6 characters.');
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
    const headers = ['Name', 'Email', 'Role', 'Unit', 'Status'];
    const rows = users.map((u) => {
      const name = u.full_name || u.name || '';
      const role = getAccountLabel(u);
      const status = isUserPending(u) ? 'Pending' : (isUserActive(u) ? 'Active' : 'Disabled');
      const assignedList = Array.isArray(u.allowed_colleges) && u.allowed_colleges.length > 0
        ? u.allowed_colleges
        : (u.college ? [u.college] : (u.department ? [u.department] : []));
      const collegeLabel =
        isCampusAdminUser(u) || assignedList.some((c) => c === 'ALL' || c === 'Campus-Wide')
          ? 'Campus-Wide'
          : (assignedList.length > 0 ? assignedList.join(', ') : 'Unassigned');
      return [name, u.email || '', role, collegeLabel, status].map(csvEscape);
    });
    const csvContent = [headers.map(csvEscape).join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    downloadCsv('paskil-users.csv', csvContent);
  };

  const downloadImportTemplate = () => {
    const sampleRow = [
      'Juan Dela Cruz',
      'juan.delacruz@wmsu.edu.ph',
      'TempPass123',
      'college_admin',
      'CCS',
      'CCS',
      'Program Admin',
    ].map(csvEscape);
    const csvContent = [IMPORT_HEADERS.join(','), sampleRow.join(',')].join('\r\n');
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
      const headers = rows[0].map((h) => h.trim().toLowerCase());
      const dataRows = rows.slice(1);
      const parsed = [];
      const errors = [];
      dataRows.forEach((r, idx) => {
        const record = {};
        headers.forEach((h, colIdx) => {
          record[h] = (r[colIdx] ?? '').trim();
        });
        const lineNumber = idx + 2; // header is line 1, rows are 1-indexed after it
        if (!record.full_name) errors.push(`Row ${lineNumber}: full_name is required.`);
        if (!record.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(record.email)) {
          errors.push(`Row ${lineNumber}: a valid email is required.`);
        }
        if (!record.password || record.password.length < 6) {
          errors.push(`Row ${lineNumber}: password must be at least 6 characters.`);
        }
        if (record.role && !['lead_admin', 'college_admin', 'admin'].includes(record.role)) {
          errors.push(`Row ${lineNumber}: role must be lead_admin, college_admin, or admin.`);
        }
        parsed.push(record);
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
    <div className="page-dark">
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
              Export Users CSV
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
              className="wire-button lime"
              onClick={openAddUserModal}
            >
              Add user <span>+</span>
            </button>
          </div>
        )}
      </div>

      {/* 1. Secondary horizontal tab row */}
      <div className="page-tabs-row" role="tablist" aria-label="User and unit management sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users' && statusFilter === 'All'}
          className={`page-tab ${activeTab === 'users' && statusFilter === 'All' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('users');
            setStatusFilter('All');
            setUserPage(1);
          }}
        >
          All Users ({users.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users' && statusFilter === 'Active'}
          className={`page-tab ${activeTab === 'users' && statusFilter === 'Active' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('users');
            setStatusFilter('Active');
            setUserPage(1);
          }}
        >
          Active
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users' && statusFilter === 'Pending'}
          className={`page-tab ${activeTab === 'users' && statusFilter === 'Pending' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('users');
            setStatusFilter('Pending');
            setUserPage(1);
          }}
        >
          Pending Approval
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users' && statusFilter === 'Disabled'}
          className={`page-tab ${activeTab === 'users' && statusFilter === 'Disabled' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('users');
            setStatusFilter('Disabled');
            setUserPage(1);
          }}
        >
          Disabled
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'colleges'}
          className={`page-tab ${activeTab === 'colleges' ? 'active' : ''}`}
          onClick={() => setActiveTab('colleges')}
        >
          Units ({colleges.length})
        </button>
      </div>

      {activeTab === 'colleges' ? (
        <div className="sketch-box form-section" style={{ padding: 20 }}>
          <div className="campus-units-header">
            <div>
              <h3 style={{ margin: '0 0 6px', fontFamily: 'Space Grotesk, sans-serif' }}>Campus Units</h3>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>
                Configure the colleges, offices, and student governance units for your institution. Campus Admins manage this directory.
              </p>
            </div>
            <span className="campus-units-count">{colleges.length} units</span>
          </div>

          {isCampusAdmin && (
          <form onSubmit={handleAddCollege} className="manage-college-form">
            <div className="manage-college-grid">
              <label>
                <span className="field-caption">SHORT CODE</span>
                <input
                  className="field"
                  value={newColCode}
                  onChange={(e) => setNewColCode(e.target.value.toUpperCase())}
                  placeholder="e.g. CAIS"
                  maxLength={30}
                />
              </label>
              <label>
                <span className="field-caption">FULL NAME</span>
                <input
                  className="field"
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder="e.g. College of Asian & Islamic Studies"
                  maxLength={150}
                />
              </label>
              <label>
                <span className="field-caption">GROUP</span>
                <select className="field" value={newColCategory} onChange={(e) => setNewColCategory(e.target.value)}>
                  <option value="Academic Colleges">Academic Colleges</option>
                  <option value="Administrative Offices">Administrative Offices</option>
                  <option value="Student Governance">Student Governance</option>
                </select>
              </label>
            </div>
            {colError && <div className="pairing-error" role="alert" style={{ marginTop: 10 }}>{colError}</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
              <button type="submit" className="wire-button dark" disabled={savingCol}>
                <Plus size={14} /> {savingCol ? 'Adding...' : 'Add unit'}
              </button>
            </div>
          </form>
          )}

          <div className="college-directory-list">
            {colleges.map((c) => (
              <div key={c.code} className="college-directory-row">
                <div className="college-unit-top">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                    <span className="college-unit-code">{c.code}</span>
                    <span className="orientation-badge">{c.category}</span>
                  </div>
                  {isCampusAdmin && (
                  <button
                    type="button"
                    className="icon-action-btn danger"
                    aria-label={`Remove ${c.code}`}
                    title={`Remove ${c.code}`}
                    onClick={() => setRemoveCollegeTarget(c)}
                  >
                    <Trash2 size={14} />
                  </button>
                  )}
                </div>
                <div className="college-unit-name">{c.name}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          {pendingCount > 0 && (
            <div className="pending-banner" role="status">
              <span>
                <strong>{pendingCount} pending sign-up request{pendingCount === 1 ? '' : 's'}</strong> awaiting Campus Admin approval.
              </span>
              <button
                type="button"
                className="wire-button"
                onClick={() => {
                  setStatusFilter('Pending');
                  setUserPage(1);
                }}
              >
                Review Pending
              </button>
            </div>
          )}

      <div className="sketch-box user-count-card">
        <div>
          <span>Total users</span>
          <strong>{users.length}</strong>
        </div>
        <small>{activeCount} active accounts</small>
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

        <div className="market-search-pill">
          <Search size={14} />
          <input
            aria-label="Search users by name or email"
            value={userSearch}
            onChange={(e) => {
              setUserSearch(e.target.value);
              setUserPage(1);
            }}
            placeholder="Search name or email..."
          />
        </div>

        <CustomSelect
          ariaLabel="Sort users"
          value={sortBy}
          onChange={setSortBy}
          options={[
            { value: 'newest', label: 'Sort: Newest' },
            { value: 'name', label: 'Sort: Name A–Z' },
          ]}
        />

        <div className="density-toggle-group" role="group" aria-label="View density">
          <button
            type="button"
            className={`density-toggle-btn ${userLayout === 'cards' ? 'active' : ''}`}
            onClick={() => {
              setUserLayout('cards');
              setUserPage(1);
            }}
            aria-label="Grid view"
            title="Grid view"
          >
            <LayoutGrid size={15} />
          </button>
          <button
            type="button"
            className={`density-toggle-btn ${userLayout === 'table' ? 'active' : ''}`}
            onClick={() => {
              setUserLayout('table');
              setUserPage(1);
            }}
            aria-label="List view"
            title="List view"
          >
            <List size={15} />
          </button>
        </div>
      </div>

      {/* 3. Collapsible Filter Sidebar + Main Workspace */}
      <div className="market-workspace">
        {filtersOpen && (
          <aside className="market-filter-sidebar" aria-label="User filters">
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
                    {collegeOptions
                      .filter((o) => o.label.toLowerCase().includes(unitSearch.toLowerCase()))
                      .map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className={`filter-sidebar-row ${collegeFilter === opt.value ? 'active' : ''}`}
                          onClick={() => {
                            setCollegeFilter(opt.value);
                            setUserPage(1);
                          }}
                        >
                          <span className="filter-row-name">{opt.label}</span>
                        </button>
                      ))}
                  </div>
                </>
              )}
            </div>

            <div className="filter-accordion">
              <button
                type="button"
                className="filter-accordion-head"
                onClick={() => setPermsOpen((o) => !o)}
                aria-expanded={permsOpen}
              >
                <span>Permissions</span>
                {permsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {permsOpen && (
                <div className="filter-sidebar-list">
                  {[
                    { value: 'All', label: 'All permissions' },
                    ...CAPABILITIES.map(({ key, label }) => ({ value: key, label })),
                  ].map((perm) => (
                    <button
                      key={perm.value}
                      type="button"
                      className={`filter-sidebar-row ${permissionFilter === perm.value ? 'active' : ''}`}
                      onClick={() => {
                        setPermissionFilter(perm.value);
                        setUserPage(1);
                      }}
                    >
                      <span className="filter-row-name">{perm.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        <div className="market-content-area">
      {userLayout === 'cards' ? (
        loading ? (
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
          <div className="market-card-grid">
            {pagedUsers.map((u) => {
              const name = u.full_name || u.name || 'Admin';
              const initials = name
                .split(' ')
                .map((part) => part[0])
                .join('')
                .slice(0, 2)
                .toUpperCase();
              const isActive = u.status === 'active' || (u.status == null && u.is_active !== false);
              const isPending = u.status === 'pending';
              const statusLabel = isPending ? 'Pending' : isActive ? 'Active' : 'Disabled';
              const badgeTone = isPending ? 'coral' : isActive ? 'lime' : 'violet';
              const unitText = u.scope_code === 'ALL' ? 'Campus-Wide' : formatLabel(u.scope_code || u.college);

              return (
                <article className="market-card" key={u.id || u.email}>
                  <div className="market-card-thumb">
                    <div
                      style={{
                        width: 56,
                        height: 56,
                        borderRadius: 999,
                        background: '#2A2C2F',
                        color: 'var(--lime)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 18,
                        fontWeight: 700,
                      }}
                    >
                      {initials}
                    </div>
                    <span className={`market-card-corner-badge ${badgeTone}`} title={statusLabel}>
                      <Shield size={14} />
                    </span>
                  </div>

                  <div className="market-card-title-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                      <h4 className="market-card-title">{name}</h4>
                      {isCampusAdminUser(u) && (
                        <BadgeCheck size={15} style={{ color: 'var(--lime)', flexShrink: 0 }} />
                      )}
                    </div>
                    <CardActionMenu
                      label={`Actions for ${name}`}
                      actions={[
                        ...(isCampusAdmin
                          ? [{
                              key: 'perms',
                              label: 'Manage permissions',
                              icon: <Key size={14} />,
                              onClick: () => {
                                setCapabilitiesTarget(u);
                                setCapError('');
                              },
                            }]
                          : []),
                        ...(!isCampusAdminUser(u)
                          ? [{
                              key: 'unit',
                              label: 'Change unit',
                              icon: <PenLine size={14} />,
                              onClick: () => {
                                setScopeError('');
                                setEditScopeCollege(getSingleAdminCollege(u));
                                setEditScopeTarget(u);
                              },
                            }]
                          : []),
                      ]}
                    />
                  </div>

                  <div className="market-card-stats">
                    <div className="market-stat-col">
                      <span>Unit</span>
                      <strong>{unitText}</strong>
                    </div>
                    <div className="market-stat-col">
                      <span>Status</span>
                      <strong>{statusLabel}</strong>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )
      ) : (
      <div className={`sketch-box user-table ${userLayout === 'cards' ? 'cards-layout' : 'table-layout'}`}>
        {userLayout === 'table' && (
          <div className="user-head">
            <span>USER</span>
            <span>CONTACT</span>
            <span>UNIT</span>
            <span>STATUS</span>
            <span>ACTIONS</span>
          </div>
        )}

        {loading ? (
          <div className="empty-row">Loading users...</div>
        ) : pagedUsers.length === 0 ? (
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
        ) : (
          pagedUsers.map((u) => {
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
              <div className="user-row" key={u.id || u.email}>
                <div className="user-avatar">{initials}</div>
                <strong>{name}</strong>
                <span>{u.email}</span>
                <span>
                  {isPending ? (
                    <div className="pending-request-meta">
                      <span
                        className="orientation-badge college-scope-pill"
                        title={formatLabel(requestedCollege)}
                      >
                        Requested: {requestedCollege === 'ALL' ? 'Campus-Wide' : requestedCollege}
                      </span>
                      {pendingMeta && (
                        <small className="role-college" title={pendingMeta}>
                          {pendingMeta}
                        </small>
                      )}
                    </div>
                  ) : u.scope_code === 'ALL' ? (
                    <small className="role-college">Campus-Wide</small>
                  ) : (
                    <span className="role-college-pills">
                      <span
                        className="orientation-badge college-scope-pill"
                        title={assignedCollege ? formatLabel(assignedCollege) : 'Unassigned'}
                      >
                        {assignedCollege ? assignedCollege.toUpperCase() : 'Unassigned'}
                      </span>
                    </span>
                  )}
                </span>
                <span>
                  <span className={`content-status ${isPending ? 'scheduled' : isActive ? 'active' : 'expired'}`}>
                    {isPending ? 'Pending' : isActive ? 'Active' : 'Disabled'}
                  </span>
                  {!isActive && !isPending && u.disabled_reason && (
                    <small className="disabled-reason-note" title={u.disabled_reason}>
                      {u.disabled_reason}
                    </small>
                  )}
                </span>
                <span className="row-actions">
                  {isPending ? (
                    <>
                      <button
                        type="button"
                        className="icon-action-btn fb-posted-btn"
                        title="Approve account"
                        onClick={() => handleApprovePending(u)}
                      >
                        <Check size={15} />
                        <span className="btn-label">Approve</span>
                      </button>
                      <button
                        type="button"
                        className="icon-action-btn danger"
                        title="Reject request"
                        onClick={() => setRejectTarget(u)}
                      >
                        <X size={15} />
                        <span className="btn-label">Reject</span>
                      </button>
                    </>
                  ) : (
                    <>
                      {isCampusAdmin && (
                        <button
                          type="button"
                          className="icon-action-btn"
                          title={isSelf ? 'View your permissions' : 'View and edit permissions'}
                          onClick={() => {
                            setCapabilitiesTarget(u);
                            setCapError('');
                          }}
                        >
                          <Key size={15} />
                          <span className="btn-label">Perms</span>
                        </button>
                      )}
                      {!isCampusAdminUser(u) && (
                        <button
                          type="button"
                          className="icon-action-btn"
                          title="Assign unit"
                          onClick={() => {
                            setScopeError('');
                            setEditScopeCollege(assignedCollege);
                            setEditScopeTarget(u);
                          }}
                        >
                          <Shield size={15} />
                          <span className="btn-label">Unit</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className={`icon-action-btn ${isActive ? 'danger' : ''}`}
                        disabled={isLastCampusAdmin}
                        title={
                          isLastCampusAdmin
                            ? 'Cannot disable the last active Campus Admin'
                            : isActive
                              ? 'Disable account'
                              : 'Enable account'
                        }
                        aria-label={`${isActive ? 'Disable' : 'Enable'} account for ${name}`}
                        onClick={() => {
                          setDisableReasonOption(DISABLE_REASONS[0]);
                          setDisableReasonCustom('');
                          setAccountStatusTarget(u);
                        }}
                      >
                        {isActive ? <UserX size={15} /> : <UserCheck size={15} />}
                        <span className="btn-label">{isActive ? 'Disable' : 'Enable'}</span>
                      </button>
                    </>
                  )}
                </span>
              </div>
            );
          })
        )}
      </div>
      )}
        </div>
      </div>

      <Pagination
        currentPage={safeUserPage}
        totalItems={visibleUsers.length}
        pageSize={userPageSize}
        onPageChange={setUserPage}
      />
        </>
      )}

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
                  TEMPORARY PASSWORD
                  <input
                    className="field"
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 6 characters"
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
                      <select
                        className="field"
                        value={selectedOrgId}
                        onChange={(e) => {
                          const val = e.target.value;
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
                      >
                        <option value="">Select accredited organization...</option>
                        {orgsList.map((org) => (
                          <option key={org.id} value={org.id}>
                            {org.name} ({org.code}), {org.scope_code}
                          </option>
                        ))}
                        <option value="new">Register a new student organization...</option>
                      </select>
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
                          placeholder="bryansaavedrab272@gmail.com"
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
                Columns expected: full_name, email, password, role, college, department, position.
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
            <div className="eyebrow">{editScopeTarget._approveOnSave ? 'APPROVE & ASSIGN UNIT' : 'UNIT ASSIGNMENT'}</div>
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
                {savingScopes ? 'Saving...' : editScopeTarget._approveOnSave ? 'Approve & Assign' : 'Save Assignment'}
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
