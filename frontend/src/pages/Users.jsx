import React, { useState, useEffect, useMemo, useId } from 'react';
import { AlertCircle, Users as UsersIcon, Upload, UserX, UserCheck, Building2, Check, X, Shield, Plus, Trash2, Key } from 'lucide-react';
import CustomSelect from '../components/common/CustomSelect.jsx';
import Pagination from '../components/common/Pagination.jsx';
import ConfirmModal from '../components/common/ConfirmModal.jsx';
import EmptyState from '../components/common/EmptyState.jsx';
import CapabilitiesModal from '../components/users/CapabilitiesModal.jsx';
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
  { id: 1, full_name: 'Admin User 1', email: 'admin1@campus.edu', role: 'lead_admin', department: 'Campus-Wide', is_active: true },
  { id: 2, full_name: 'Admin User 2', email: 'admin2@campus.edu', role: 'college_admin', department: 'CCS', is_active: true },
  { id: 3, full_name: 'Admin User 3', email: 'admin3@campus.edu', role: 'college_admin', department: 'COE', is_active: false },
];

const IMPORT_HEADERS = ['full_name', 'email', 'password', 'role', 'college', 'department', 'position'];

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
  const isCampusAdmin = signedInUser?.role === 'lead_admin';
  const addUserTitleId = useId();
  const importTitleId = useId();
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [apiOffline, setApiOffline] = useState(false);
  const [actionError, setActionError] = useState('');
  const [showAddUser, setShowAddUser] = useState(false);
  const [newFirstName, setNewFirstName] = useState('');
  const [newMiddleName, setNewMiddleName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState('admin');
  const [newCollege, setNewCollege] = useState('');
  const [addUserStep, setAddUserStep] = useState(1);
  const [orgsList, setOrgsList] = useState([]);
  const [selectedOrgId, setSelectedOrgId] = useState('');
  const [newOrgName, setNewOrgName] = useState('');
  const [newOrgCode, setNewOrgCode] = useState('');
  const [newAdviserName, setNewAdviserName] = useState('');
  const [newAdviserEmail, setNewAdviserEmail] = useState('');
  const [newUserPreset, setNewUserPreset] = useState('author');
  const [newUserCaps, setNewUserCaps] = useState({
    can_submit: true,
    can_publish: false,
    can_manage_displays: false,
    can_manage_users: false,
    can_manage_facebook: false,
  });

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
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [collegeFilter, setCollegeFilter] = useState('All');
  const [userPage, setUserPage] = useState(1);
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
    const matchesRole =
      roleFilter === 'All' ||
      u.role === roleFilter ||
      (roleFilter === 'admin' && u.role === 'college_admin');
    const isPending = isUserPending(u);
    const isActive = isUserActive(u);
    const matchesStatus =
      statusFilter === 'All' ||
      (statusFilter === 'Active' && isActive) ||
      (statusFilter === 'Pending' && isPending) ||
      (statusFilter === 'Disabled' && !isActive && !isPending);
    const userColleges = Array.isArray(u.allowed_colleges) && u.allowed_colleges.length > 0
      ? u.allowed_colleges
      : [u.college || u.department || (u.role === 'lead_admin' ? 'Campus-Wide' : 'CCS')];
    const normalizedUserColleges = userColleges.map((c) =>
      c === 'ALL' || c === 'Campus-Wide' ? 'Campus-Wide' : String(c).toUpperCase()
    );
    const matchesCollege =
      collegeFilter === 'All' ||
      (collegeFilter === 'Campus-Wide'
        ? u.role === 'lead_admin' || normalizedUserColleges.includes('Campus-Wide')
        : normalizedUserColleges.includes(String(collegeFilter).toUpperCase()));
    return matchesSearch && matchesRole && matchesStatus && matchesCollege;
  });

  const hasActiveFilters =
    userSearch.trim() !== '' ||
    roleFilter !== 'All' ||
    statusFilter !== 'All' ||
    collegeFilter !== 'All';

  const clearFilters = () => {
    setUserSearch('');
    setRoleFilter('All');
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
  const activeLeadAdminCount = users.filter(
    (u) => u.role === 'lead_admin' && isUserActive(u)
  ).length;

  const handleApprovePending = async (u) => {
    const isLead = u.role === 'lead_admin';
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
    setNewRole('admin');
    setNewCollege('');
    setSelectedOrgId('');
    setNewOrgName('');
    setNewOrgCode('');
    setNewAdviserName('');
    setNewAdviserEmail('');
    setNewUserCaps({
      can_submit: true,
      can_publish: false,
      can_manage_displays: false,
      can_manage_users: false,
      can_manage_facebook: false,
    });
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
    if (newRole !== 'lead_admin' && !newCollege) {
      setUserError('Please select an assigned unit.');
      return;
    }
    if (newUserPreset === 'author' && orgsList.length > 0 && !selectedOrgId) {
      const match = orgsList.find((o) => o.scope_code === newCollege) || orgsList[0];
      if (match) {
        setSelectedOrgId(match.id);
        if (!newAdviserName) setNewAdviserName(match.adviser_name || '');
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
    if (newPassword.trim().length < 6) {
      setUserError('Temporary password must be at least 6 characters.');
      setAddUserStep(1);
      return;
    }
    if (newRole !== 'lead_admin' && !newCollege) {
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

    const fullName = [newFirstName, newMiddleName, newLastName]
      .map((part) => part.trim())
      .filter(Boolean)
      .join(' ');

    try {
      setSubmittingUser(true);
      setUserError('');
      await api.post('/users', {
        full_name: fullName,
        email: newEmail.trim(),
        password: newPassword.trim(),
        role: newRole,
        college: newRole === 'lead_admin' ? 'ALL' : newCollege,
        scope_code: newRole === 'lead_admin' ? 'ALL' : newCollege,
        allowed_colleges: newRole === 'lead_admin' ? [] : [newCollege],
        department: newRole === 'lead_admin' ? 'Campus-Wide' : newCollege,
        organization_id: selectedOrgId === 'new' ? null : (selectedOrgId || null),
        org_name: newOrgName.trim() || undefined,
        org_code: newOrgCode.trim() || undefined,
        adviser_name: newAdviserName.trim() || undefined,
        adviser_email: newAdviserEmail.trim() || undefined,
        ...newUserCaps,
      });
      await fetchUsers();
      setNewFirstName('');
      setNewMiddleName('');
      setNewLastName('');
      setNewEmail('');
      setNewPassword('');
      setNewRole('admin');
      setNewCollege('');
      setSelectedOrgId('');
      setNewOrgName('');
      setNewOrgCode('');
      setNewAdviserName('');
      setNewAdviserEmail('');
      setNewUserPreset('author');
      setNewUserCaps({
        can_submit: true,
        can_publish: false,
        can_manage_displays: false,
        can_manage_users: false,
        can_manage_facebook: false,
      });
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
    if (isCurrentlyActive && target.role === 'lead_admin' && activeLeadAdminCount <= 1) {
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
      const role = u.role === 'lead_admin' ? 'Campus Admin' : 'Unit Admin';
      const status = isUserPending(u) ? 'Pending' : (isUserActive(u) ? 'Active' : 'Disabled');
      const assignedList = Array.isArray(u.allowed_colleges) && u.allowed_colleges.length > 0
        ? u.allowed_colleges
        : (u.college ? [u.college] : (u.department ? [u.department] : []));
      const collegeLabel =
        u.role === 'lead_admin' || assignedList.some((c) => c === 'ALL' || c === 'Campus-Wide')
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
    <div>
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
              className="wire-button dark"
              onClick={openAddUserModal}
            >
              Add user <span>+</span>
            </button>
          </div>
        )}
      </div>

      <div className="users-tabs-bar" role="tablist" aria-label="User and unit management sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users'}
          className={`wizard-step-tab ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => setActiveTab('users')}
        >
          <UsersIcon size={15} /> Users ({users.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'colleges'}
          className={`wizard-step-tab ${activeTab === 'colleges' ? 'active' : ''}`}
          onClick={() => setActiveTab('colleges')}
        >
          <Building2 size={15} /> Units ({colleges.length})
        </button>
      </div>

      {activeTab === 'colleges' ? (
        <div className="sketch-box form-section" style={{ padding: 20 }}>
          <h3 style={{ margin: '0 0 6px', fontFamily: 'Space Grotesk, sans-serif' }}>Campus Units</h3>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--muted)' }}>
            Configure the colleges, offices, and student governance units for your institution. Campus Admins manage this directory.
          </p>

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

          <div className="college-directory-list" style={{ maxHeight: 420 }}>
            {colleges.map((c) => (
              <div key={c.code} className="college-directory-row">
                <div>
                  <strong>{c.code}</strong>
                  <span>{c.name}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="orientation-badge">{c.category}</span>
                  {isCampusAdmin && (
                  <button
                    type="button"
                    className="icon-action-btn danger"
                    aria-label={`Remove ${c.code}`}
                    title={`Remove ${c.code}`}
                    onClick={() => setRemoveCollegeTarget(c)}
                  >
                    <Trash2 size={14} />
                    <span className="btn-label">Remove</span>
                  </button>
                  )}
                </div>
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

      <div className="sketch-box toolbar">
        <input
          className="toolbar-search"
          aria-label="Search users by name or email"
          value={userSearch}
          onChange={(e) => {
            setUserSearch(e.target.value);
            setUserPage(1);
          }}
          placeholder="Search name or email"
        />
        <CustomSelect
          className="toolbar-filter"
          value={roleFilter}
          onChange={(val) => {
            setRoleFilter(val);
            setUserPage(1);
          }}
          ariaLabel="Filter by role"
          options={[
            { value: 'All', label: 'All roles' },
            { value: 'lead_admin', label: 'Campus Admin' },
            { value: 'admin', label: 'Unit Admin' },
          ]}
        />
        <CustomSelect
          className="toolbar-filter"
          value={collegeFilter}
          onChange={(val) => {
            setCollegeFilter(val);
            setUserPage(1);
          }}
          ariaLabel="Filter by unit"
          options={collegeOptions}
        />
        <CustomSelect
          className="toolbar-filter"
          value={statusFilter}
          onChange={(val) => {
            setStatusFilter(val);
            setUserPage(1);
          }}
          ariaLabel="Filter by account status"
          options={[
            { value: 'All', label: 'All statuses' },
            { value: 'Active', label: 'Active' },
            { value: 'Pending', label: 'Pending Approval' },
            { value: 'Disabled', label: 'Disabled' },
          ]}
        />
      </div>

      <div className="list-view-toolbar user-view-toolbar">
        <span>User directory ({visibleUsers.length})</span>
      </div>

      <div className="sketch-box user-table table-layout">
        <div className="user-head">
          <span>USER</span>
          <span>CONTACT</span>
          <span>ROLE</span>
          <span>STATUS</span>
          <span>ACTIONS</span>
        </div>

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
            const isLastLeadAdmin = u.role === 'lead_admin' && isActive && activeLeadAdminCount <= 1;
            const roleLabel = u.role === 'lead_admin' ? 'Campus Admin' : 'Unit Admin';
            const assignedCollege = getSingleAdminCollege(u);
            const requestedCollege = u.college || u.requested_college || (Array.isArray(u.allowed_colleges) && u.allowed_colleges[0]) || 'Unassigned';
            const pendingMeta = [u.department, u.position].filter(Boolean).join(' • ');

            return (
              <div className="user-row" key={u.id || u.email}>
                <div className="user-avatar">{initials}</div>
                <strong>{name}</strong>
                <span>{u.email}</span>
                <span>
                  {roleLabel}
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
                  ) : u.role === 'lead_admin' ? (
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
                  {isActive && (
                    <div className="perm-badge-row">
                      {u.can_submit && <span className="perm-chip submit" title="Can Author & Submit Content">Submit</span>}
                      {u.can_publish && <span className="perm-chip publish" title="Can Publish & Moderate Live">Publish</span>}
                      {u.can_manage_displays && <span className="perm-chip screens" title="Can Manage Displays & Kiosks">Screens</span>}
                      {u.can_manage_users && <span className="perm-chip users" title="Can Manage Users & Scopes">Users</span>}
                      {u.can_manage_facebook && <span className="perm-chip fb" title="Can Syndicate to Facebook Meta">FB</span>}
                    </div>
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
                          title="Configure capabilities & permissions"
                          onClick={() => {
                            setCapabilitiesTarget(u);
                            setCapError('');
                          }}
                        >
                          <Key size={15} />
                          <span className="btn-label">Perms</span>
                        </button>
                      )}
                      {u.role !== 'lead_admin' && (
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
                        disabled={isLastLeadAdmin}
                        title={
                          isLastLeadAdmin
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
              if (e.key === 'Enter') {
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
                <span>{newUserPreset === 'author' ? 'Faculty Adviser & Org' : 'Capabilities'}</span>
              </button>
            </div>

            {addUserStep === 1 && (
              <div className="registration-fields" style={{ padding: '4px 0' }}>
                <div style={{ marginBottom: 12 }}>
                  <div className="field-caption" style={{ marginBottom: 6, fontWeight: 700, fontSize: 10, letterSpacing: '0.04em' }}>
                    SELECT ACCOUNT TYPE
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(115px, 1fr))', gap: 6 }}>
                    {[
                      { id: 'author', label: '🎓 Student Author', role: 'admin', desc: 'Needs Adviser', caps: { can_submit: true, can_publish: false, can_manage_displays: false, can_manage_users: false, can_manage_facebook: false } },
                      { id: 'moderator', label: '🛡️ Unit Moderator', role: 'admin', desc: 'Can Publish Live', caps: { can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: false, can_manage_facebook: false } },
                      { id: 'admin', label: '🏛️ Campus Admin', role: 'lead_admin', desc: 'Full Campus Access', caps: { can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: true, can_manage_facebook: true } },
                      { id: 'tech', label: '🖥️ Hardware Tech', role: 'admin', desc: 'Displays Only', caps: { can_submit: false, can_publish: false, can_manage_displays: true, can_manage_users: false, can_manage_facebook: false } },
                    ].map((p) => {
                      const isSelected = newUserPreset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`perm-preset-chip ${isSelected ? 'active' : ''}`}
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            padding: '8px 4px',
                            textAlign: 'center',
                            borderRadius: 8,
                            border: isSelected ? '2px solid #0f172a' : '1px solid #e2e8f0',
                            background: isSelected ? '#0f172a' : '#f8fafc',
                            color: isSelected ? '#ffffff' : '#334155',
                            cursor: 'pointer',
                          }}
                          onClick={() => {
                            setNewUserPreset(p.id);
                            setNewUserCaps({ ...p.caps });
                            setNewRole(p.role);
                            if (p.role === 'lead_admin') {
                              setNewCollege('ALL');
                            } else if (newCollege === 'ALL') {
                              setNewCollege('');
                            }
                          }}
                        >
                          <span style={{ fontSize: 11, fontWeight: 700 }}>{p.label}</span>
                          <span style={{ fontSize: 9.5, opacity: 0.85, marginTop: 2 }}>{p.desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="composite-name-fields">
                  <label>
                    FIRST NAME
                    <input
                      className="field"
                      value={newFirstName}
                      onChange={(e) => setNewFirstName(e.target.value)}
                      placeholder="First name"
                      autoFocus
                    />
                  </label>
                  <label>
                    MIDDLE NAME
                    <input
                      className="field"
                      value={newMiddleName}
                      onChange={(e) => setNewMiddleName(e.target.value)}
                      placeholder="Optional"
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
                    value={newRole === 'lead_admin' ? 'ALL' : newCollege}
                    onChange={(val) => {
                      if (val === 'ALL') {
                        setNewRole('lead_admin');
                        setNewCollege('ALL');
                      } else {
                        setNewRole('admin');
                        setNewCollege(val);
                      }
                    }}
                    ariaLabel="Select unit"
                    options={[
                      { value: 'ALL', label: 'Campus-Wide (Campus Admin)' },
                      ...adminCollegeOptions,
                    ]}
                  />
                </label>
              </div>
            )}

            {addUserStep === 2 && (
              <div className="registration-fields" style={{ padding: '4px 0' }}>
                {newUserPreset === 'author' ? (
                  <div className="adviser-card">
                    <div className="adviser-card-header">
                      <div className="adviser-card-title">
                        <span>🎓 STUDENT ORGANIZATION &amp; FACULTY ADVISER</span>
                      </div>
                    </div>

                    <label style={{ display: 'block', marginBottom: 10 }}>
                      <span className="field-caption" style={{ fontSize: 10, color: '#166534', fontWeight: 700 }}>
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
                        style={{ fontSize: 12, padding: '7px 10px', width: '100%' }}
                      >
                        <option value="">Select accredited organization...</option>
                        {orgsList.map((org) => (
                          <option key={org.id} value={org.id}>
                            {org.name} ({org.code}) • {org.scope_code}
                          </option>
                        ))}
                        <option value="new">+ Register New Student Organization...</option>
                      </select>
                    </label>

                    {(selectedOrgId === 'new' || (!selectedOrgId && orgsList.length === 0)) && (
                      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 8, marginBottom: 10 }}>
                        <label>
                          <span className="field-caption" style={{ fontSize: 9 }}>ORG NAME</span>
                          <input
                            className="field"
                            value={newOrgName}
                            onChange={(e) => setNewOrgName(e.target.value)}
                            placeholder="e.g. Computer Science Society"
                            style={{ fontSize: 12 }}
                          />
                        </label>
                        <label>
                          <span className="field-caption" style={{ fontSize: 9 }}>CODE</span>
                          <input
                            className="field"
                            value={newOrgCode}
                            onChange={(e) => setNewOrgCode(e.target.value)}
                            placeholder="e.g. CSS"
                            style={{ fontSize: 12 }}
                          />
                        </label>
                      </div>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 8 }}>
                      <label>
                        <span className="field-caption" style={{ fontSize: 10, color: '#166534', fontWeight: 700 }}>
                          ADVISER FULL NAME *
                        </span>
                        <input
                          className="field"
                          value={newAdviserName}
                          onChange={(e) => setNewAdviserName(e.target.value)}
                          placeholder="Prof. Manuel Roxas"
                          style={{ fontSize: 12 }}
                        />
                      </label>
                      <label>
                        <span className="field-caption" style={{ fontSize: 10, color: '#166534', fontWeight: 700 }}>
                          ADVISER EMAIL (RECEIVES 1-CLICK ACTIONS) *
                        </span>
                        <input
                          className="field"
                          type="email"
                          value={newAdviserEmail}
                          onChange={(e) => setNewAdviserEmail(e.target.value)}
                          placeholder="adviser@gmail.com"
                          style={{ fontSize: 12 }}
                        />
                      </label>
                    </div>

                    <p style={{ margin: '6px 0 0', fontSize: 10.5, color: '#15803d', lineHeight: 1.4 }}>
                      ⚡ <strong>1-Click Action Tokens:</strong> When this student authors a notice, Paskil automatically emails this faculty adviser with single-use cryptographic approve/reject links.
                    </p>
                  </div>
                ) : (
                  <div>
                    <div className="perm-presets" style={{ marginBottom: 12 }}>
                      <span className="perm-preset-label">Role Archetype</span>
                      <div className="perm-preset-bar">
                        {[
                          { id: 'moderator', name: 'Unit Moderator', role: 'admin', caps: { can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: false, can_manage_facebook: false } },
                          { id: 'admin', name: 'Campus Admin', role: 'lead_admin', caps: { can_submit: true, can_publish: true, can_manage_displays: true, can_manage_users: true, can_manage_facebook: true } },
                          { id: 'tech', name: 'Hardware Tech', role: 'admin', caps: { can_submit: false, can_publish: false, can_manage_displays: true, can_manage_users: false, can_manage_facebook: false } },
                        ].map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            className={`perm-preset-chip ${newUserPreset === p.id ? 'active' : ''}`}
                            onClick={() => {
                              setNewUserPreset(p.id);
                              setNewUserCaps({ ...p.caps });
                              setNewRole(p.role);
                            }}
                          >
                            {p.name}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 6, marginTop: 10 }}>
                      {[
                        { key: 'can_submit', label: 'Submit Content' },
                        { key: 'can_publish', label: 'Publish Live' },
                        { key: 'can_manage_displays', label: 'Manage Displays' },
                        { key: 'can_manage_users', label: 'Manage Users' },
                        { key: 'can_manage_facebook', label: 'Facebook Meta' },
                      ].map(({ key, label }) => {
                        const checked = Boolean(newUserCaps[key]);
                        return (
                          <div
                            key={key}
                            className={`perm-row ${checked ? 'is-active' : ''}`}
                            style={{ padding: '6px 10px', margin: 0 }}
                            onClick={() => {
                              setNewUserPreset('custom');
                              setNewUserCaps((prev) => ({ ...prev, [key]: !prev[key] }));
                            }}
                          >
                            <span style={{ fontSize: 11, fontWeight: 600, color: '#0f172a' }}>{label}</span>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={checked}
                              aria-label={`Toggle ${label}`}
                              className="ios-switch"
                              style={{ width: 30, height: 18 }}
                              onClick={(e) => {
                                e.stopPropagation();
                                setNewUserPreset('custom');
                                setNewUserCaps((prev) => ({ ...prev, [key]: !prev[key] }));
                              }}
                            >
                              <span
                                className="ios-switch-thumb"
                                style={{
                                  width: 14,
                                  height: 14,
                                  top: 2,
                                  left: 2,
                                  transform: checked ? 'translateX(12px)' : 'none',
                                }}
                              />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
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
                <>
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
                    {newUserPreset === 'author' ? 'Next: Faculty Adviser & Org →' : 'Next: Review & Capabilities →'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="wire-button"
                    onClick={() => setAddUserStep(1)}
                  >
                    ← Back to Step 1
                  </button>
                  <button
                    type="submit"
                    className="wire-button dark"
                    disabled={submittingUser}
                  >
                    {submittingUser ? 'Creating user...' : (newUserPreset === 'author' ? 'Create Student Author' : 'Create User Account')}
                  </button>
                </>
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
          user={capabilitiesTarget}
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
