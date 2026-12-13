import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useToast } from '../components/Toast.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Modal from '../components/Modal.jsx';
import { EmptyState, ErrorAlert, Loading } from '../components/Feedback.jsx';
import { LEVELS } from '../utils/constants.js';
import { levelLabel } from '../utils/format.js';

const EMPTY_FORM = {
  name: '',
  code: '',
  levels: ['LOWER_PRIMARY'],
  levelMaxes: { LOWER_PRIMARY: { caMax: 100, examMax: 100 } },
  position: 0,
  isCore: true,
  isActive: true
};

const DEFAULT_MAXES = { caMax: 100, examMax: 100 };


export default function Subjects() {
  const { show: toast } = useToast();
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [busy, setBusy] = useState(false);
  const [filterLevel, setFilterLevel] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .get('/subjects')
      .then((res) => setSubjects(res.subjects))
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, position: subjects.length + 1 });
    setFormOpen(true);
  };

  const openEdit = (subject) => {
    const levelMaxes = {};
    for (const level of subject.levels || []) {
      const entry = subject.levelMaxes?.[level] || {};
      levelMaxes[level] = {
        caMax: Number(entry.caMax ?? subject.caMax) > 0 ? Number(entry.caMax ?? subject.caMax) : 100,
        examMax: Number(entry.examMax ?? subject.examMax) > 0 ? Number(entry.examMax ?? subject.examMax) : 100
      };
    }
    setEditing(subject);
    setForm({
      name: subject.name,
      code: subject.code,
      levels: subject.levels || [],
      levelMaxes,
      position: subject.position ?? 0,
      isCore: subject.isCore !== false,
      isActive: subject.isActive
    });
    setFormOpen(true);
  };

  const maxFor = (level) => form.levelMaxes?.[level] || DEFAULT_MAXES;

  const setLevelMax = (level, field, value) => {
    setForm((prev) => ({
      ...prev,
      levelMaxes: {
        ...prev.levelMaxes,
        [level]: { ...(prev.levelMaxes?.[level] || DEFAULT_MAXES), [field]: value }
      }
    }));
  };

  const toggleLevel = (level) => {
    setForm((prev) => {
      const has = prev.levels.includes(level);
      if (has) {
        return { ...prev, levels: prev.levels.filter((item) => item !== level) };
      }
      return {
        ...prev,
        levels: [...prev.levels, level],
        levelMaxes: {
          ...prev.levelMaxes,
          [level]: prev.levelMaxes?.[level] || DEFAULT_MAXES
        }
      };
    });
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!form.levels.length) {
      toast('Select at least one section for this subject.', 'warning');
      return;
    }
    setBusy(true);
    try {
      const levels = form.levels;
      const levelMaxes = {};
      for (const level of levels) {
        const entry = form.levelMaxes?.[level] || DEFAULT_MAXES;
        levelMaxes[level] = {
          caMax: Number(entry.caMax) || 100,
          examMax: Number(entry.examMax) || 100
        };
      }
      const firstMax = levelMaxes[levels[0]] || DEFAULT_MAXES;
      const payload = {
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        levels,
        levelMaxes,
        caMax: firstMax.caMax,
        examMax: firstMax.examMax,
        position: Number(form.position) || 0,
        isCore: form.isCore,
        isActive: form.isActive
      };
      if (editing) {
        await api.patch(`/subjects/${editing.id}`, payload);
        toast('Subject updated.');
      } else {
        const result = await api.post('/subjects', payload);
        toast(result?.merged ? 'Section(s) added to the existing subject.' : 'Subject created.');
      }
      setFormOpen(false);
      load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (subject) => {
    if (
      !window.confirm(
        `Delete ${subject.name}? Subjects with assessment records cannot be deleted — deactivate them instead.`
      )
    ) {
      return;
    }
    try {
      await api.delete(`/subjects/${subject.id}`);
      toast('Subject deleted.');
      load();
    } catch (err) {
      toast(err.message, 'danger');
    }
  };

  const visible = filterLevel
    ? subjects.filter((subject) => subject.levels.includes(filterLevel))
    : subjects;

  const usage = LEVELS.map((level) => ({
    ...level,
    count: subjects.filter((subject) => subject.levels.includes(level.value)).length
  }));

  return (
    <>
      <PageHeader
        title="Subjects"
        subtitle="Subjects offered per section. Teachers are assigned from these subjects, including Swahili."
      >
        <button type="button" className="btn btn-brand" onClick={openCreate}>
          <i className="bi bi-plus-lg me-2" />
          Add subject
        </button>
      </PageHeader>

      <div className="d-flex flex-wrap gap-2 mb-3">
        {usage.map((level) => (
          <span className="term-pill" key={level.value}>
            <i className="bi bi-book" /> {level.label}: {level.count}
          </span>
        ))}
        <div className="ms-auto">
          <select
            className="form-select form-select-sm"
            value={filterLevel}
            onChange={(event) => setFilterLevel(event.target.value)}
          >
            <option value="">All sections</option>
            {LEVELS.map((level) => (
              <option key={level.value} value={level.value}>
                {level.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="card-soft">
        {loading ? (
          <Loading label="Loading subjects…" />
        ) : error ? (
          <div className="p-3">
            <ErrorAlert error={error} onRetry={load} />
          </div>
        ) : visible.length ? (
          <div className="table-responsive">
            <table className="table-clean">
              <thead>
                <tr>
                  <th style={{ width: 60 }}>Order</th>
                  <th>Subject</th>
                  <th>Code</th>
                  <th>Type</th>
                  <th>Max marks</th>
                  <th>Sections</th>
                  <th>Status</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((subject) => (
                  <tr key={subject.id}>
                    <td className="text-muted-2">{subject.position}</td>
                    <td className="fw-650">{subject.name}</td>
                    <td>
                      <span className="mono">{subject.code}</span>
                    </td>
                    <td>
                      {subject.isCore === false ? (
                        <span className="badge badge-soft-muted">Non-core</span>
                      ) : (
                        <span className="badge badge-soft-info">Core</span>
                      )}
                    </td>
                    <td className="text-muted-2" style={{ fontSize: '0.78rem' }}>
                      {(subject.levels || []).map((level) => {
                        const entry = subject.levelMaxes?.[level] || {};
                        const ca = Number(entry.caMax ?? subject.caMax) > 0
                          ? Number(entry.caMax ?? subject.caMax)
                          : 100;
                        const exam = Number(entry.examMax ?? subject.examMax) > 0
                          ? Number(entry.examMax ?? subject.examMax)
                          : 100;
                        return (
                          <div key={level}>
                            {levelLabel(level)}: CA {ca} / Ex {exam}
                          </div>
                        );
                      })}
                    </td>
                    <td>
                      <div className="d-flex flex-wrap gap-1">
                        {subject.levels.map((level) => (
                          <span key={level} className="badge badge-soft-info">
                            {levelLabel(level)}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td>
                      {subject.isActive ? (
                        <span className="badge badge-soft-success">Active</span>
                      ) : (
                        <span className="badge badge-soft-muted">Inactive</span>
                      )}
                    </td>
                    <td className="text-end">
                      <div className="d-inline-flex gap-1">
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-brand"
                          title="Edit subject"
                          onClick={() => openEdit(subject)}
                        >
                          <i className="bi bi-pencil" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm btn-soft-danger"
                          title="Delete subject"
                          onClick={() => remove(subject)}
                        >
                          <i className="bi bi-trash" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="bi-book"
            title="No subjects found"
            message="Add the subjects offered on the report card."
            action={
              <button type="button" className="btn btn-brand btn-sm" onClick={openCreate}>
                <i className="bi bi-plus-lg me-1" /> Add subject
              </button>
            }
          />
        )}
      </div>

      <Modal
        show={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit subject' : 'Add subject'}
        subtitle="Subjects appear on report cards in the order set below."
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
            <button type="submit" form="subject-form" className="btn btn-brand" disabled={busy}>
              {busy ? <span className="spinner-border spinner-border-sm me-2" /> : null}
              {editing ? 'Save changes' : 'Create subject'}
            </button>
          </>
        }
      >
        <form id="subject-form" onSubmit={submit} className="row g-3">
          <div className="col-md-8">
            <label className="form-label">Subject name *</label>
            <input
              className="form-control"
              value={form.name}
              onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
              placeholder="e.g. Social Studies"
              required
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">Code *</label>
            <input
              className="form-control"
              value={form.code}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, code: event.target.value.toUpperCase() }))
              }
              placeholder="e.g. SST"
              maxLength={12}
              required
            />
          </div>

          <div className="col-12">
            <label className="form-label">Sections *</label>
            <div className="d-flex flex-wrap gap-3 border rounded-3 p-3">
              {LEVELS.map((level) => (
                <div className="form-check" key={level.value}>
                  <input
                    className="form-check-input"
                    type="checkbox"
                    id={`level-${level.value}`}
                    checked={form.levels.includes(level.value)}
                    onChange={() => toggleLevel(level.value)}
                  />
                  <label className="form-check-label" htmlFor={`level-${level.value}`}>
                    {level.label}
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="col-12">
            <label className="form-label">Max marks per section *</label>
            {form.levels.length ? (
              <div className="row g-2">
                {LEVELS.filter((level) => form.levels.includes(level.value)).map((level) => {
                  const maxes = maxFor(level.value);
                  const total = (Number(maxes.caMax) || 0) + (Number(maxes.examMax) || 0);
                  return (
                    <div className="col-md-4" key={level.value}>
                      <div className="border rounded-3 p-3 h-100">
                        <div className="fw-650 mb-2">{level.label}</div>
                        <label className="form-label">CA max</label>
                        <input
                          type="number"
                          min="1"
                          max="200"
                          className="form-control"
                          value={maxes.caMax}
                          onChange={(event) => setLevelMax(level.value, 'caMax', event.target.value)}
                          required
                        />
                        <label className="form-label mt-2">Exam max</label>
                        <input
                          type="number"
                          min="1"
                          max="200"
                          className="form-control"
                          value={maxes.examMax}
                          onChange={(event) => setLevelMax(level.value, 'examMax', event.target.value)}
                          required
                        />
                        <div className="text-muted-2 mt-1" style={{ fontSize: '0.7rem' }}>
                          Total /{total}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-muted-2" style={{ fontSize: '0.78rem' }}>
                Tick at least one section above to set its max marks.
              </div>
            )}
          </div>
          <div className="col-12">
            <div className="text-muted-2" style={{ fontSize: '0.72rem' }}>
              <i className="bi bi-info-circle me-1" />
              Each section can have its own CA/Exam maximum (for example Nursery 50/50, Lower
              Primary 100/100, Upper Primary 80/80). Teachers enter raw marks out of the max for the
              class section; totals are calculated from those marks.
            </div>
          </div>

          <div className="col-md-6">
            <label className="form-label">Subject type</label>
            <select
              className="form-select"
              value={form.isCore ? 'core' : 'non-core'}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, isCore: event.target.value === 'core' }))
              }
            >
              <option value="core">Core subject</option>
              <option value="non-core">Non-core subject</option>
            </select>
            <div className="text-muted-2 mt-1" style={{ fontSize: '0.72rem' }}>
              Core subjects are printed before non-core subjects on report cards.
            </div>
          </div>
          <div className="col-md-6">
            <label className="form-label">Display order</label>
            <input
              type="number"
              min="0"
              className="form-control"
              value={form.position}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, position: event.target.value }))
              }
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">Status</label>
            <select
              className="form-select"
              value={form.isActive ? 'active' : 'inactive'}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, isActive: event.target.value === 'active' }))
              }
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
            <div className="text-muted-2 mt-1" style={{ fontSize: '0.72rem' }}>
              Inactive subjects keep their history but are hidden from new assessments.
            </div>
          </div>
        </form>
      </Modal>
    </>
  );
}
