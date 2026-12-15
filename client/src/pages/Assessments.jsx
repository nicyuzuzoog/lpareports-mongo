import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { EmptyState, ErrorAlert, Loading } from '../components/Feedback.jsx';
import { TERMS, YEAR_OPTIONS, currentYear } from '../utils/constants.js';
import { computePreviewPercent, computePreviewTotal, gradeFromScale, levelLabel } from '../utils/format.js';
import {
  NO_MARK_REASONS,
  formatReason,
  hasMarkValue,
  reasonLabel,
  splitReason
} from '../utils/reasons.js';

export default function Assessments() {
  const { user } = useAuth();
  const { show: toast } = useToast();
  const [classes, setClasses] = useState([]);
  const [settings, setSettings] = useState(null);
  const [filters, setFilters] = useState({
    classId: '',
    term: 'TERM3',
    year: currentYear,
    subjectId: ''
  });
  const [subjects, setSubjects] = useState([]);
  const [rows, setRows] = useState([]);
  const [entries, setEntries] = useState({});
  const [schoolClass, setSchoolClass] = useState(null);
  const [canEditConduct, setCanEditConduct] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    Promise.all([api.get('/classes'), api.get('/settings')])
      .then(([classData, settingData]) => {
        setClasses(classData.classes);
        setSettings(settingData.settings);
        if (classData.classes.length) {
          setFilters((prev) => ({ ...prev, classId: prev.classId || classData.classes[0].id }));
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        setError(err);
        setLoading(false);
      });
  }, []);

  const subjectsForLevel = useMemo(() => {
    if (!schoolClass) return [];
    return subjects;
  }, [subjects, schoolClass]);

  const loadGrid = useCallback(async () => {
    if (!filters.classId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        classId: filters.classId,
        term: filters.term,
        year: String(filters.year)
      });
      if (filters.subjectId) params.set('subjectId', filters.subjectId);

      const data = await api.get(`/assessments?${params.toString()}`);
      setSchoolClass(data.class);
      setCanEditConduct(Boolean(data.canEditConduct));
      setSubjects(data.subjects);
      setRows(data.students);

      if (!data.subjects.find((subject) => subject.id === filters.subjectId)) {
        setFilters((prev) => ({ ...prev, subjectId: data.subjects[0]?.id || '' }));
      }

      const nextEntries = {};
      data.students.forEach((student) => {
        nextEntries[student.id] = {
          caScore: student.mark?.caScore ?? '',
          examScore: student.mark?.examScore ?? '',
          // Conduct defaults to the full 40/40 until the class teacher changes it.
          conductScore: student.conductScore ?? 40,
          competency: student.mark?.competency || '',
          remark: student.mark?.remark || '',
          ...splitReason(student.mark?.reason)
        };
      });
      setEntries(nextEntries);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [filters.classId, filters.term, filters.year, filters.subjectId]);

  useEffect(() => {
    loadGrid();
  }, [loadGrid]);

  const setFilter = (field, value) => {
    setFilters((prev) => ({
      ...prev,
      [field]: value,
      ...(field === 'classId' ? { subjectId: '' } : {})
    }));
  };

  const updateEntry = (studentId, field, value) => {
    setEntries((prev) => ({
      ...prev,
      [studentId]: { ...prev[studentId], [field]: value }
    }));
  };

  // Teachers are locked as soon as any report exists; managers can still edit
  // until the TERM report is approved. After approval only the Super Admin.
  const rowLocked = (student) => {
    if (user.role === 'TEACHER') {
      return Boolean(student.reportStatus) && student.reportStatus !== 'DRAFT';
    }
    return student.termStatus === 'APPROVED' && user.role !== 'SUPER_ADMIN';
  };

  const level = schoolClass?.level || 'LOWER_PRIMARY';
  const scale = settings?.gradingScales?.[level] || [];
  const caWeight = settings?.courseworkWeight ?? 40;
  const examWeight = settings?.examWeight ?? 60;
  const selectedSubject = subjects.find((subject) => subject.id === filters.subjectId);
  const caMax = Number(selectedSubject?.caMax) > 0 ? Number(selectedSubject.caMax) : 100;
  const examMax = Number(selectedSubject?.examMax) > 0 ? Number(selectedSubject.examMax) : 100;

  const preview = useMemo(() => {
    return rows.map((student) => {
      const entry = entries[student.id] || {};
      const hasScore = hasMarkValue(entry.caScore) || hasMarkValue(entry.examScore);
      const reason = formatReason(entry);
      const total = computePreviewTotal(entry.caScore, entry.examScore, caWeight, examWeight, caMax, examMax);
      const percent = computePreviewPercent(total, caMax, examMax);
      return {
        studentId: student.id,
        total,
        percent,
        grade: gradeFromScale(percent, scale),
        hasScore,
        reason,
        missingReason: !hasScore && !reason,
        locked: rowLocked(student)
      };
    });
  }, [rows, entries, caWeight, examWeight, caMax, examMax, scale, user.role]);

  const enteredCount = preview.filter((item) => item.total !== null).length;
  const classAverage = useMemo(() => {
    const values = preview.map((item) => item.percent).filter((value) => value !== null);
    if (!values.length) return null;
    return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
  }, [preview]);

  const termClosed = settings?.termStatus?.[String(filters.year)]?.[filters.term] === 'CLOSED';
  const missingReasonCount = preview.filter((item) => item.missingReason && !item.locked).length;
  const canSave = Boolean(
    filters.classId &&
      filters.subjectId &&
      rows.length &&
      !missingReasonCount &&
      !termClosed &&
      preview.some((item) => !item.locked)
  );
  const hasLockedRows = preview.some((item) => item.locked);

  const save = async () => {
    if (termClosed) {
      toast('This term is closed. Open it in Settings before entering marks.', 'warning');
      return;
    }
    if (missingReasonCount) {
      toast(
        `${missingReasonCount} student(s) have no marks. Add a reason for each before saving.`,
        'warning'
      );
      return;
    }

    const editableIds = new Set(preview.filter((item) => !item.locked).map((item) => item.studentId));
    const records = rows
      .filter((student) => editableIds.has(student.id))
      .map((student) => {
        const entry = entries[student.id] || {};
        const hasScore = hasMarkValue(entry.caScore) || hasMarkValue(entry.examScore);
        // Conduct belongs to the report card. Only the class teacher may change
        // it, so never send it from another teacher's subject save.
        let conductField = {};
        if (canEditConduct) {
          const originalConduct =
            student.conductScore === null || student.conductScore === undefined
              ? 40
              : Number(student.conductScore);
          const entryConduct =
            entry.conductScore === '' || entry.conductScore === null || entry.conductScore === undefined
              ? null
              : Number(entry.conductScore);
          if (entryConduct !== originalConduct) {
            conductField = { conductScore: entryConduct };
          }
        }
        return {
          studentId: student.id,
          caScore: entry.caScore === '' ? null : entry.caScore,
          midtermScore: student.mark?.midtermScore ?? null,
          examScore: entry.examScore === '' ? null : entry.examScore,
          ...conductField,
          competency: entry.competency || null,
          remark: entry.remark || null,
          reason: hasScore ? null : formatReason(entry) || null
        };
      });

    const invalid = rows
      .filter((student) => !entries[student.id]?.locked)
      .map((student) => {
        const entry = entries[student.id] || {};
        const name = student.fullName || 'A student';
        const ca = entry.caScore === '' || entry.caScore === null || entry.caScore === undefined ? null : Number(entry.caScore);
        const exam = entry.examScore === '' || entry.examScore === null || entry.examScore === undefined ? null : Number(entry.examScore);
        const midterm = entry.midtermScore === '' || entry.midtermScore === null || entry.midtermScore === undefined ? null : Number(entry.midtermScore);
        const conduct = entry.conductScore === '' || entry.conductScore === null || entry.conductScore === undefined ? null : Number(entry.conductScore);
        if (ca !== null && (Number.isNaN(ca) || ca < 0 || ca > caMax)) return `Coursework for ${name} must be between 0 and ${caMax}.`;
        if (exam !== null && (Number.isNaN(exam) || exam < 0 || exam > examMax)) return `Exam for ${name} must be between 0 and ${examMax}.`;
        if (midterm !== null && (Number.isNaN(midterm) || midterm < 0 || midterm > 100)) return `Mid-term for ${name} must be between 0 and 100.`;
        if (conduct !== null && (Number.isNaN(conduct) || conduct < 0 || conduct > 40)) return `Conduct for ${name} must be between 0 and 40.`;
        const hasScore = ca !== null || exam !== null;
        if (!hasScore && !String(entry.reason || '').trim()) return `Select a reason for ${name} because no coursework/exam mark was entered.`;
        return null;
      })
      .find(Boolean);
    if (invalid) {
      toast(invalid, 'danger');
      return;
    }

    setSaving(true);
    try {
      const result = await api.post('/assessments/bulk', {
        classId: filters.classId,
        subjectId: filters.subjectId,
        term: filters.term,
        year: filters.year,
        records
      });
      toast(result.message || 'Assessments saved.');
      loadGrid();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Assessments"
        subtitle="Record coursework and end-of-term exam marks. Every student without marks must have a reason before saving."
      >
        {['SUPER_ADMIN', 'DOS', 'HEAD_TEACHER'].includes(user.role) ? (
          <Link to="/reports" className="btn btn-outline-brand">
            <i className="bi bi-file-earmark-text me-2" />
            Report cards
          </Link>
        ) : null}
        <button type="button" className="btn btn-brand" onClick={save} disabled={!canSave || saving}>
          {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-cloud-check me-2" />}
          Save all scores
        </button>
      </PageHeader>

      <div className="card-soft mb-3">
        <div className="card-body py-3">
          <div className="filter-bar">
            <div className="form-group">
              <label className="form-label">Class</label>
              <select
                className="form-select"
                value={filters.classId}
                onChange={(event) => setFilter('classId', event.target.value)}
              >
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>{item.name} — {levelLabel(item.level)}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Term</label>
              <select
                className="form-select"
                value={filters.term}
                onChange={(event) => setFilter('term', event.target.value)}
              >
                {TERMS.map((term) => (
                  <option key={term.value} value={term.value}>{term.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Academic year</label>
              <select
                className="form-select"
                value={filters.year}
                onChange={(event) => setFilter('year', Number(event.target.value))}
              >
                {YEAR_OPTIONS.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>
            <div className="form-group" style={{ minWidth: 210 }}>
              <label className="form-label">Subject</label>
              <select
                className="form-select"
                value={filters.subjectId}
                onChange={(event) => setFilter('subjectId', event.target.value)}
                disabled={!subjectsForLevel.length}
              >
                {subjectsForLevel.length ? (
                  subjectsForLevel.map((subject) => (
                    <option key={subject.id} value={subject.id}>{subject.name}</option>
                  ))
                ) : (
                  <option value="">No subjects assigned</option>
                )}
              </select>
            </div>
            <div className="ms-md-auto text-muted-2" style={{ fontSize: '0.74rem' }}>
              <i className="bi bi-calculator me-1" />
              CA /{caMax} · Exam /{examMax} · Conduct /40 · Total out of {caMax + examMax}
            </div>
          </div>
        </div>
      </div>

      <div className="d-flex flex-wrap gap-2 mb-3">
        <span className="term-pill active">
          <i className="bi bi-people" /> {rows.length} students
        </span>
        <span className="term-pill">
          <i className="bi bi-check2-circle" /> {enteredCount} scores entered
        </span>
        <span className="term-pill">
          <i className="bi bi-graph-up" /> Class average: {classAverage === null ? '—' : `${classAverage}%`}
        </span>
        {termClosed ? (
          <span className="term-pill text-danger">
            <i className="bi bi-lock-fill" /> Term closed — open in Settings to enter marks
          </span>
        ) : null}
        {missingReasonCount ? (
          <span className="term-pill text-danger">
            <i className="bi bi-exclamation-triangle" /> {missingReasonCount} missing reason(s)
          </span>
        ) : null}
        {hasLockedRows ? (
          <span className="term-pill" style={{ color: 'var(--warning)' }}>
            <i className="bi bi-lock" /> Some approved reports are locked
          </span>
        ) : null}
        <span className="term-pill" style={{ color: 'var(--muted)' }}>
          <i className="bi bi-person-badge" /> Conduct: {canEditConduct ? 'editable by you (class teacher)' : 'class teacher only'} · default 40/40
        </span>
      </div>

      <div className="card-soft">
        {loading ? (
          <Loading label="Loading assessment sheet…" />
        ) : error ? (
          <div className="p-3"><ErrorAlert error={error} onRetry={loadGrid} /></div>
        ) : !classes.length ? (
          <EmptyState icon="bi-diagram-3" title="No classes available" message="Ask the Super Admin to set up classes first." />
        ) : !subjectsForLevel.length ? (
          <EmptyState
            icon="bi-book"
            title="No subjects available"
            message="You have no subjects assigned for this class. Contact the Super Admin."
          />
        ) : rows.length ? (
          <div className="table-responsive">
            <table className="table-clean assessment-table">
              <thead>
                <tr>
                  <th style={{ width: 36 }}>#</th>
                  <th>Student</th>
                  <th style={{ width: 110 }}>CA /{caMax}</th>
                  <th style={{ width: 110 }}>Exam /{examMax}</th>
                  <th style={{ width: 100 }}>Conduct /40</th>
                  <th style={{ width: 185 }}>Reason if no marks</th>
                  <th style={{ width: 90 }}>Total /{caMax + examMax}</th>
                  <th style={{ width: 70 }}>Grade</th>
                  {level !== 'UPPER_PRIMARY' ? <th style={{ width: 210 }}>Competency</th> : null}
                  <th style={{ width: 120 }}>Report status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((student, index) => {
                  const entry = entries[student.id] || {};
                  const item = preview.find((row) => row.studentId === student.id);
                  const locked = item?.locked || termClosed;
                  return (
                    <tr key={student.id}>
                      <td className="text-muted-2">{index + 1}</td>
                      <td>
                        <div className="fw-650">{student.fullName}</div>
                        <div className="mono">{student.code}</div>
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          max={caMax}
                          step="0.5"
                          className="form-control form-control-sm score-input"
                          value={entry.caScore ?? ''}
                          onChange={(event) => updateEntry(student.id, 'caScore', event.target.value)}
                          disabled={locked}
                          placeholder={`/${caMax}`}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          max={examMax}
                          step="0.5"
                          className="form-control form-control-sm score-input"
                          value={entry.examScore ?? ''}
                          onChange={(event) => updateEntry(student.id, 'examScore', event.target.value)}
                          disabled={locked}
                          placeholder={`/${examMax}`}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          max="40"
                          step="1"
                          className="form-control form-control-sm score-input"
                          value={entry.conductScore ?? ''}
                          onChange={(event) => updateEntry(student.id, 'conductScore', event.target.value)}
                          disabled={locked || !canEditConduct}
                          placeholder="/40"
                          title={
                            canEditConduct
                              ? 'Conduct score out of 40 (not included in total, average or position). Default is 40/40.'
                              : 'Only the class teacher can enter conduct. Default is 40/40.'
                          }
                        />
                      </td>
                      <td>
                        <select
                          className={`form-select form-select-sm reason-select${item?.missingReason ? ' is-required' : ''}`}
                          value={entry.reasonCode || ''}
                          onChange={(event) => updateEntry(student.id, 'reasonCode', event.target.value)}
                          disabled={locked || Boolean(item?.hasScore)}
                          title="Required when no coursework or exam mark is entered"
                        >
                          <option value="">—</option>
                          {NO_MARK_REASONS.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                          ))}
                        </select>
                        {entry.reasonCode === 'OTHER' ? (
                          <input
                            type="text"
                            maxLength={120}
                            className="form-control form-control-sm reason-detail"
                            value={entry.reasonDetail || ''}
                            onChange={(event) => updateEntry(student.id, 'reasonDetail', event.target.value)}
                            disabled={locked || Boolean(item?.hasScore)}
                            placeholder="Specify reason…"
                          />
                        ) : null}
                        {item?.missingReason ? (
                          <div className="reason-required"><i className="bi bi-exclamation-circle" /> Required</div>
                        ) : null}
                        {item?.reason && !item?.missingReason ? (
                          <div className="reason-saved"><i className="bi bi-check2" /> {reasonLabel(item.reason)}</div>
                        ) : null}
                      </td>
                      <td className="total-cell">{item?.total ?? '—'}</td>
                      <td>
                        <span className="fw-650">{item?.grade || '—'}</span>
                      </td>
                      {level !== 'UPPER_PRIMARY' ? (
                        <td>
                          <input
                            className="form-control form-control-sm"
                            value={entry.competency || ''}
                            onChange={(event) => updateEntry(student.id, 'competency', event.target.value)}
                            placeholder="Auto from score"
                            disabled={locked}
                          />
                        </td>
                      ) : null}
                      <td>
                        {student.reportStatus ? (
                          <StatusBadge status={student.reportStatus} />
                        ) : (
                          <span className="badge badge-soft-muted">Not generated</span>
                        )}
                        {locked ? (
                          <i
                            className="bi bi-lock ms-1 text-muted-2"
                            title={
                              student.termStatus === 'APPROVED'
                                ? 'Approved and view only. Only the Super Admin can change marks.'
                                : 'Locked until the Head Teacher or Super Admin rejects the report'
                            }
                          />
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="bi-people"
            title="No active students in this class"
            message="Register students before recording assessments."
            action={<Link to="/students" className="btn btn-brand btn-sm">Register students</Link>}
          />
        )}

        {rows.length ? (
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 p-3 border-top">
            <div className="text-muted-2" style={{ fontSize: '0.76rem' }}>
              <i className="bi bi-info-circle me-1" />
              {selectedSubject ? `${selectedSubject.name} · ${schoolClass?.name} · ${filters.year}` : 'Select a subject'}
              <span className="d-block mt-1">
                <i className="bi bi-exclamation-circle me-1" />
                No marks? Choose a reason (Absent, Sick, Exempted…). It will appear on the report.
              </span>
            </div>
            <button type="button" className="btn btn-brand" onClick={save} disabled={!canSave || saving}>
              {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-cloud-check me-2" />}
              Save all scores
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
