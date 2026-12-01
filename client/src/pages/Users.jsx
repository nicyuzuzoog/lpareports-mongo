import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Modal from '../components/Modal.jsx';
import { EmptyState, ErrorAlert, Loading } from '../components/Feedback.jsx';
import { CAMPUSES, ROLES } from '../utils/constants.js';
import { formatDate, initials, levelLabel, roleLabel } from '../utils/format.js';

const EMPTY_FORM = {
  name: '',
  email: '',
  phone: '',
  password: '',
  role: 'TEACHER',
  campusId: 'MAIN',
  classTeacherClassId: '',
  classIds: [],
  subjectIds: [],
  assignments: [],
  isActive: true,
  canDelete: false
};

const ROLE_ORDER = { SUPER_ADMIN: 0, HEAD_TEACHER: 1, DOS: 2, TEACHER: 3 };

function pairsFromLegacy(classIds = [], subjectIds = []) {
  return classIds.flatMap((classId) =>
    subjectIds.map((subjectId) => ({ classId, subjectId }))
  );
}

function subjectOfferedInClass(subject, schoolClass) {
  return Array.isArray(subject?.levels) && subject.levels.includes(schoolClass?.level);
}

function roleBadge(role) {
  const map = {
    SUPER_ADMIN: 'badge-soft-danger',
    HEAD_TEACHER: 'badge-soft-info',
    DOS: 'badge-soft-warning',
    TEACHER: 'badge-soft-success'
  };
  return map[role] || 'badge-soft-muted';
}

export default function Users() {
  const { user: currentUser } = useAuth();
  const { show: toast } = useToast();
  const [users, setUsers] = useState([]);
  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [filters, setFilters] = useState({ search: '', role: '', status: 'active' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [permissionBusy, setPermissionBusy] = useState(null);

  const isSuperAdmin = currentUser.role === 'SUPER_ADMIN';
  const canManage = ['SUPER_ADMIN', 'DOS'].includes(currentUser.role);
  const availableRoles = isSuperAdmin
    ? ROLES.filter((role) => role.value !== 'SUPER_ADMIN')
    : ROLES.filter((role) => role.value === 'TEACHER');

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (filters.search.trim()) params.set('search', filters.search.trim());
    if (filters.role) params.set('role', filters.role);
    if (filters.status) params.set('status', filters.status);

    api
      .get(`/users?${params.toString()}`)
      .then((res) => setUsers(res.users))
      .catch(setError)
      .finally(() => setLoading(false));
  }, [filters]);

  useEffect(() => {
    const timer = window.setTimeout(load, filters.search ? 320 : 0);
    return () => window.clearTimeout(timer);
  }, [load, filters.search]);

  useEffect(() => {
    Promise.all([api.get('/classes'), api.get('/subjects?active=true')])
      .then(([classData, subjectData]) => {
        setClasses(classData.classes);
        setSubjects(subjectData.subjects);
      })
      .catch(() => {});
  }, []);

  const sorted = useMemo(
    () =>
      [...users].sort(
        (a, b) =>
          (ROLE_ORDER[a.role] ?? 9) - (ROLE_ORDER[b.role] ?? 9) ||
          a.name.localeCompare(b.name)
      ),
    [users]
  );

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, campusId: currentUser.campusId || 'MAIN' });
    setFormOpen(true);
  };

  const openEdit = (account) => {
    setEditing(account);
    const assignments = account.assignments?.length
      ? account.assignments.map((pair) => ({ classId: pair.classId, subjectId: pair.subjectId }))
      : pairsFromLegacy(
          account.classes.map((item) => item.id),
          account.subjects.map((item) => item.id)
        );
    setForm({
      name: account.name,
      email: account.email,
      phone: account.phone || '',
      password: '',
      role: account.role,
      campusId: account.campusId || currentUser.campusId || 'MAIN',
      classTeacherClassId: account.classTeacherClassId || '',
      classIds: [...new Set(assignments.map((pair) => pair.classId))],
      subjectIds: [...new Set(assignments.map((pair) => pair.subjectId))],
      assignments,
      isActive: account.isActive,
      canDelete: account.canDelete
    });
    setFormOpen(true);
  };

  const hasAssignment = (classId, subjectId) =>
    form.assignments.some(
      (pair) => pair.classId === classId && pair.subjectId === subjectId
    );

  const toggleAssignment = (classId, subjectId) => {
    setForm((prev) => {
      const exists = prev.assignments.some(
        (pair) => pair.classId === classId && pair.subjectId === subjectId
      );
      const assignments = exists
        ? prev.assignments.filter(
            (pair) => !(pair.classId === classId && pair.subjectId === subjectId)
          )
        : [...prev.assignments, { classId, subjectId }];
      return {
        ...prev,
        assignments,
        classIds: [...new Set(assignments.map((pair) => pair.classId))],
        subjectIds: [...new Set(assignments.map((pair) => pair.subjectId))]
      };
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!canManage || (!isSuperAdmin && form.role !== 'TEACHER')) {
      toast('You do not have permission to manage this account.', 'danger');
      return;
    }
    const assignments =
      form.role === 'TEACHER'
        ? form.assignments.filter((pair) => {
            const schoolClass = classes.find((item) => item.id === pair.classId);
            const subject = subjects.find((item) => item.id === pair.subjectId);
            return schoolClass && subject && subjectOfferedInClass(subject, schoolClass);
          })
        : [];
    if (form.role === 'TEACHER' && !assignments.length) {
      toast('Select at least one valid class and subject pair for the teacher.', 'warning');
      return;
    }
    if (!editing && form.password.length < 8) {
      toast('The password must be at least 8 characters.', 'warning');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim() || null,
        role: form.role,
        campusId: isSuperAdmin ? form.campusId : undefined,
        classTeacherClassId: form.role === 'TEACHER' ? form.classTeacherClassId || null : null,
        classIds: form.role === 'TEACHER'
          ? [...new Set([...assignments.map((pair) => pair.classId), ...(form.classTeacherClassId ? [form.classTeacherClassId] : [])])]
          : [],
        subjectIds: form.role === 'TEACHER' ? [...new Set(assignments.map((pair) => pair.subjectId))] : [],
        assignments,
        isActive: form.isActive,
        ...(isSuperAdmin ? { canDelete: form.canDelete } : {}),
        ...(form.password ? { password: form.password } : {})
      };
      if (editing) {
        await api.patch(`/users/${editing.id}`, payload);
        toast('Account updated.');
      } else {
        await api.post('/users', payload);
        toast('Account created.');
      }
      setFormOpen(false);
      load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const togglePermission = async (account) => {
    const next = !account.canDelete;
    if (
      !window.confirm(
        `${next ? 'Grant' : 'Revoke'} delete permission for ${account.name}?`
      )
    ) {
      return;
    }
    setPermissionBusy(account.id);
    try {
      await api.patch(`/users/${account.id}/permissions`, { canDelete: next });
      toast(`Delete permission ${next ? 'granted' : 'revoked'}.`);
      load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setPermissionBusy(null);
    }
  };

  const remove = async (account) => {
    if (
      !window.confirm(
        `Delete the account for ${account.name} (${account.email})? This cannot be undone.`
      )
    ) {
      return;
    }
    try {
      await api.delete(`/users/${account.id}`);
      toast('Account deleted.');
      load();
    } catch (err) {
      toast(err.message, 'danger');
    }
  };

  return (
    <>
      <PageHeader
        title="User accounts"
        subtitle="Super Admins manage all roles. Dean of Studies teachers manage teacher accounts; subjects are assigned per class below."
      >
        {canManage ? (
          <button type="button" className="btn btn-brand" onClick={openCreate}>
            <i className="bi bi-person-plus me-2" />
            Add user
          </button>
        ) : null}
      </PageHeader>

      <div className="card-soft mb-3">
        <div className="card-body py-3">
          <div className="filter-bar">
            <div className="search-box">
              <i className="bi bi-search" />
              <input
                className="form-control"
                placeholder="Search name or email…"
                value={filters.search}
                onChange={(event) =>
                  setFilters((prev) => ({ ...prev, search: event.target.value }))
                }
              />
            </div>
            <div className="form-group">
              <label className="form-label">Role</label>
              <select
                className="form-select"
                value={filters.role}
                onChange={(event) => setFilters((prev) => ({ ...prev, role: event.target.value }))}
              >
                <option value="">All roles</option>
                {ROLES.map((role) => (
                  <option key={role.value} value={role.value}>
                    {role.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Status</label>
              <select
                className="form-select"
                value={filters.status}
                onChange={(event) => setFilters((prev) => ({ ...prev, status: event.target.value }))}
              >
                <option value="active">Active</option>
                <option value="inactive">Deactivated</option>
                <option value="">All</option>
              </select>
            </div>
            <div className="ms-md-auto text-muted-2" style={{ fontSize: '0.74rem' }}>
              <i className="bi bi-shield-lock me-1" />
              Delete permission is granted per user.
            </div>
          </div>
        </div>
      </div>

      <div className="card-soft">
        {loading ? (
          <Loading label="Loading accounts…" />
        ) : error ? (
          <div className="p-3">
            <ErrorAlert error={error} onRetry={load} />
          </div>
        ) : sorted.length ? (
          <div className="table-responsive">
            <table className="table-clean">
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Assignments</th>
                  <th>Can delete</th>
                  <th>Status</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((account) => (
                  <tr key={account.id}>
                    <td>
                      <div className="d-flex align-items-center gap-2">
                        <span className="avatar sm">{initials(account.name)}</span>
                        <div>
                          <div className="fw-650">{account.name}</div>
                          <div className="text-muted-2" style={{ fontSize: '0.74rem' }}>
                            {account.email}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span className={`badge ${roleBadge(account.role)}`}>
                        {roleLabel(account.role)}
                      </span>
                      {account.id === currentUser.id ? (
                        <div className="text-muted-2" style={{ fontSize: '0.68rem' }}>You</div>
                      ) : null}
                    </td>
                    <td style={{ maxWidth: 300 }}>
                      {account.role === 'TEACHER' ? (
                        <>
                          {account.classTeacherClassId ? (
                            <div className="mb-1">
                              <span className="badge badge-soft-success">
                                Class teacher of{' '}
                                {classes.find((item) => item.id === account.classTeacherClassId)?.name ||
                                  'assigned class'}
                              </span>
                            </div>
                          ) : null}
                          {account.assignments?.length ? (
                            <div className="d-flex flex-wrap gap-1">
                              {account.assignments.map((pair) => (
                                <span
                                  key={`${pair.classId}:${pair.subjectId}`}
                                  className="badge badge-soft-info"
                                >
                                  {pair.className ||
                                    classes.find((item) => item.id === pair.classId)?.name ||
                                    'Class'}
                                  : {pair.subjectName ||
                                    pair.subjectCode ||
                                    'Subject'}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <>
                              <div className="d-flex flex-wrap gap-1 mb-1">
                                {account.classes.length ? (
                                  account.classes.map((item) => (
                                    <span key={item.id} className="badge badge-soft-info">
                                      {item.name}
                                    </span>
                                  ))
                                ) : (
                                  <span className="text-muted-2">No classes</span>
                                )}
                              </div>
                              <div className="d-flex flex-wrap gap-1">
                                {account.subjects.map((item) => (
                                  <span key={item.id} className="badge badge-soft-muted">
                                    {item.name}
                                  </span>
                                ))}
                              </div>
                            </>
                          )}
                        </>
                      ) : (
                        <span className="text-muted-2">Whole school access</span>
                      )}
                    </td>
                    <td>
                      {account.role === 'SUPER_ADMIN' ? (
                        <span className="badge badge-soft-danger">Always</span>
                      ) : account.canDelete ? (
                        <span className="badge badge-soft-warning">Granted</span>
                      ) : (
                        <span className="badge badge-soft-muted">Not granted</span>
                      )}
                    </td>
                    <td>
                      {account.isActive ? (
                        <span className="badge badge-soft-success">Active</span>
                      ) : (
                        <span className="badge badge-soft-muted">Deactivated</span>
                      )}
                      <div className="text-muted-2" style={{ fontSize: '0.68rem' }}>
                        Added {formatDate(account.createdAt)}
                      </div>
                    </td>
                    <td className="text-end">
                      <div className="d-inline-flex flex-wrap gap-1 justify-content-end">
                        {isSuperAdmin && account.role !== 'SUPER_ADMIN' ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-brand"
                            title={account.canDelete ? 'Revoke delete permission' : 'Grant delete permission'}
                            onClick={() => togglePermission(account)}
                            disabled={permissionBusy === account.id}
                          >
                            {permissionBusy === account.id ? (
                              <span className="spinner-border spinner-border-sm" />
                            ) : (
                              <i className={`bi ${account.canDelete ? 'bi-shield-x' : 'bi-shield-check'}`} />
                            )}
                          </button>
                        ) : null}
                        {canManage && (isSuperAdmin || account.role === 'TEACHER') ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-brand"
                            title="Edit account"
                            onClick={() => openEdit(account)}
                          >
                            <i className="bi bi-pencil" />
                          </button>
                        ) : null}
                        {canManage && (isSuperAdmin || account.role === 'TEACHER') && account.id !== currentUser.id ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-soft-danger"
                            title="Delete account"
                            onClick={() => remove(account)}
                          >
                            <i className="bi bi-trash" />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="bi-person-gear"
            title="No accounts found"
            message="Try changing the filters or add a new user."
            action={
              canManage ? (
                <button type="button" className="btn btn-brand btn-sm" onClick={openCreate}>
                  <i className="bi bi-person-plus me-1" /> Add user
                </button>
              ) : null
            }
          />
        )}
      </div>

      <Modal
        show={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit account' : 'Add user'}
        subtitle={editing ? editing.email : 'The new user signs in with this email and password.'}
        size="lg"
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline-brand"
              onClick={() => setFormOpen(false)}
              disabled={busy}
            >
              Cancel
            </button>
            <button type="submit" form="user-form" className="btn btn-brand" disabled={busy}>
              {busy ? <span className="spinner-border spinner-border-sm me-2" /> : null}
              {editing ? 'Save changes' : 'Create account'}
            </button>
          </>
        }
      >
        <form id="user-form" onSubmit={submit} className="row g-3">
          <div className="col-md-6">
            <label className="form-label">Full name *</label>
            <input
              className="form-control"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              required
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">Email address *</label>
            <input
              type="email"
              className="form-control"
              value={form.email}
              onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))}
              required
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">Phone</label>
            <input
              className="form-control"
              value={form.phone}
              onChange={(event) => setForm((prev) => ({ ...prev, phone: event.target.value }))}
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">
              Password {editing ? '(leave blank to keep current)' : '*'}
            </label>
            <input
              type="password"
              className="form-control"
              value={form.password}
              onChange={(event) => setForm((prev) => ({ ...prev, password: event.target.value }))}
              minLength={form.password ? 8 : undefined}
              autoComplete="new-password"
              required={!editing}
            />
          </div>

          <div className="col-md-6">
            <label className="form-label">Role *</label>
            <select
              className="form-select"
              value={form.role}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, role: event.target.value }))
              }
            >
              {availableRoles.map((role) => (
                <option key={role.value} value={role.value}>
                  {role.label}
                </option>
              ))}
            </select>
            <div className="text-muted-2 mt-1" style={{ fontSize: '0.72rem' }}>
              {isSuperAdmin
                ? 'You can create Dean of Studies, Head Teacher and Teacher accounts.'
                : 'You can only create Teacher accounts.'}
            </div>
          </div>
          {isSuperAdmin ? (
            <div className="col-md-6">
              <label className="form-label">Campus / Location *</label>
              <select
                className="form-select"
                value={form.campusId}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    campusId: event.target.value,
                    classTeacherClassId: '',
                    classIds: [],
                    subjectIds: [],
                    assignments: []
                  }))
                }
                disabled={editing?.isGlobal === true}
              >
                {CAMPUSES.map((campus) => (
                  <option key={campus.value} value={campus.value}>
                    {campus.label}
                  </option>
                ))}
              </select>
              <div className="text-muted-2 mt-1" style={{ fontSize: '0.72rem' }}>
                {editing?.isGlobal
                  ? 'The Super Admin account is global and has access to both campuses.'
                  : 'Choose MAIN (Gisozi) or BRANCH (Rulindo) for this user. Changing campus clears class/subject assignments.'}
              </div>
            </div>
          ) : null}
          <div className="col-md-3">
            <label className="form-label">Status</label>
            <select
              className="form-select"
              value={form.isActive ? 'active' : 'inactive'}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, isActive: event.target.value === 'active' }))
              }
            >
              <option value="active">Active</option>
              <option value="inactive">Deactivated</option>
            </select>
          </div>
          {isSuperAdmin ? (
            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check mb-2">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="can-delete"
                  checked={form.canDelete}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, canDelete: event.target.checked }))
                  }
                />
                <label className="form-check-label" htmlFor="can-delete">
                  Can delete records
                </label>
              </div>
            </div>
          ) : null}

          {form.role === 'TEACHER' ? (
            <>
              <div className="col-12">
                <label className="form-label">Class Teacher Of</label>
                <select
                  className="form-select"
                  value={form.classTeacherClassId}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, classTeacherClassId: event.target.value }))
                  }
                >
                  <option value="">Not assigned</option>
                  {classes.map((schoolClass) => (
                    <option key={schoolClass.id} value={schoolClass.id}>
                      {schoolClass.name} — {levelLabel(schoolClass.level)}
                    </option>
                  ))}
                </select>
                <div className="text-muted-2 mt-1" style={{ fontSize: '0.72rem' }}>
                  Optional. A class teacher may register students into this class only.
                </div>
              </div>
              <div className="col-12">
                <div className="d-flex align-items-center justify-content-between flex-wrap gap-2 mb-2">
                  <label className="form-label mb-0">Classes & subjects taught *</label>
                  <span className="assignment-count">
                    <i className="bi bi-check2-square me-1" />
                    {form.assignments.length} selected
                  </span>
                </div>
                <div className="assignment-matrix">
                  <div className="assignment-matrix-scroll">
                    <table className="assignment-matrix-table">
                      <thead>
                        <tr>
                          <th scope="col" className="assignment-matrix-class-head">Class</th>
                          {subjects.map((subject) => (
                            <th
                              scope="col"
                              key={subject.id}
                              className="assignment-matrix-subject-head"
                              title={subject.code}
                            >
                              <span className="assignment-subject-name">{subject.name}</span>
                              <span className="assignment-subject-code">{subject.code}</span>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {classes.map((schoolClass) => (
                          <tr key={schoolClass.id}>
                            <th scope="row" className="assignment-matrix-class">
                              <span className="assignment-class-name">{schoolClass.name}</span>
                              <span className="assignment-class-level">
                                {levelLabel(schoolClass.level)}
                              </span>
                            </th>
                            {subjects.map((subject) => {
                              const offered = subjectOfferedInClass(subject, schoolClass);
                              const checked = hasAssignment(schoolClass.id, subject.id);
                              const inputId = `assignment-${schoolClass.id}-${subject.id}`;
                              return (
                                <td
                                  key={subject.id}
                                  className={`assignment-matrix-cell${checked ? ' is-selected' : ''}${offered ? '' : ' is-na'}`}
                                >
                                  <label
                                    className={`assignment-check${offered ? '' : ' is-disabled'}`}
                                    htmlFor={inputId}
                                    title={
                                      offered
                                        ? `Teach ${subject.name} in ${schoolClass.name}`
                                        : `${subject.name} is not offered in ${schoolClass.name}`
                                    }
                                  >
                                    <input
                                      className="assignment-check-input"
                                      type="checkbox"
                                      id={inputId}
                                      checked={checked}
                                      disabled={!offered}
                                      onChange={() => toggleAssignment(schoolClass.id, subject.id)}
                                    />
                                  </label>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="assignment-matrix-footer">
                    <span><i className="bi bi-check-circle-fill" /> Tick = taught in this class</span>
                    <span><i className="bi bi-dash-circle" /> Grey = not offered at this level</span>
                  </div>
                </div>
                <div className="assignment-hint">
                  <i className="bi bi-lightbulb" />
                  <span>
                    Example: tick <strong>ENGLISH</strong> on the <strong>P6A</strong> row only;
                    leave P5A blank if this teacher does not teach English there.
                  </span>
                </div>
              </div>
              <div className="col-12">
                <div className="alert alert-info mb-0">
                  <i className="bi bi-info-circle me-1" />
                  A subject ticked in one class does not grant access to the same subject in another
                  class. Teachers can only record assessments for the exact pairs above.
                </div>
              </div>
            </>
          ) : (
            <div className="col-12">
              <div className="alert alert-info mb-0">
                <i className="bi bi-info-circle me-1" />
                {form.role === 'DOS'
                  ? 'The Dean of Studies sees Primary section analytics, can edit grades and approve reports. Delete access must be granted separately.'
                  : form.role === 'HEAD_TEACHER'
                    ? 'The Head Teacher has whole-school access and can download all report cards.'
                    : 'Super Admins have full access, can create users and control delete permissions.'}
              </div>
            </div>
          )}
        </form>
      </Modal>
    </>
  );
}
