import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, download } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import Modal from '../components/Modal.jsx';
import ReportCardView from '../components/ReportCardView.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { ErrorAlert, Loading } from '../components/Feedback.jsx';
import {
  classPosition,
  computePreviewPercent,
  computePreviewTotal,
  levelLabel,
  percent,
  reportTypeLabel,
  termLabel
} from '../utils/format.js';
import {
  NO_MARK_REASONS,
  formatReason,
  hasMarkValue,
  reasonLabel,
  splitReason
} from '../utils/reasons.js';
import { NURSERY_BAND_HEX, isNurseryBandOnly, resolveNurseryBand } from '../utils/bands.js';

const numberOrNull = (value) => (value === '' || value === null || value === undefined ? null : Number(value));

export default function ReportDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const { show: toast } = useToast();
  const navigate = useNavigate();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);
  const [gradesOpen, setGradesOpen] = useState(false);
  const [grades, setGrades] = useState([]);
  const [conductScore, setConductScore] = useState('');
  const [subjects, setSubjects] = useState([]);
  const [weights, setWeights] = useState({ coursework: 40, exam: 60 });
  const [termStatus, setTermStatus] = useState({});

  const canApprove = ['SUPER_ADMIN', 'HEAD_TEACHER'].includes(user.role);
  const canReject = ['SUPER_ADMIN', 'HEAD_TEACHER'].includes(user.role);
  const canDownload = ['SUPER_ADMIN', 'HEAD_TEACHER'].includes(user.role);
  const canDelete = (user.role === 'SUPER_ADMIN' || user.canDelete) && user.role !== 'DOS';
  const termClosed = termStatus?.[String(report?.year)]?.[report?.term] === 'CLOSED';
  // Approved reports are view only for everyone except the Super Admin.
  const canEditGrades =
    canApprove && !termClosed && (report?.status !== 'APPROVED' || user.role === 'SUPER_ADMIN');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.get(`/reports/${id}`);
      setReport(data.report);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let active = true;
    Promise.all([api.get('/settings'), api.get('/subjects')])
      .then(([settingsData, subjectData]) => {
        if (!active) return;
        setWeights({
          coursework: Number(settingsData.settings?.courseworkWeight) || 40,
          exam: Number(settingsData.settings?.examWeight) || 60
        });
        setTermStatus(settingsData.settings?.termStatus || {});
        setSubjects(subjectData.subjects || []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const runAction = async (key, action, successMessage) => {
    setBusy(key);
    try {
      await action();
      toast(successMessage);
      await load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(null);
    }
  };

  const openGrades = () => {
    setConductScore(report.conductScore ?? '');
    setGrades(
      (report.marks || []).map((mark) => {
        const subjectId =
          mark.subjectId ||
          subjects.find((item) => item.name === mark.subject)?.id ||
          '';
        const subject = subjects.find((item) => item.id === subjectId);
        const levelEntry = subject?.levelMaxes?.[report.class?.level] || {};
        const caMax =
          Number(mark.caMax ?? levelEntry.caMax ?? subject?.caMax) > 0
            ? Number(mark.caMax ?? levelEntry.caMax ?? subject?.caMax)
            : 100;
        const examMax =
          Number(mark.examMax ?? levelEntry.examMax ?? subject?.examMax) > 0
            ? Number(mark.examMax ?? levelEntry.examMax ?? subject?.examMax)
            : 100;
        return {
          subjectId,
          subject: mark.subject,
          caMax,
          examMax,
          midtermScore: mark.midtermScore ?? '',
          caScore: mark.caScore ?? '',
          examScore: mark.examScore ?? '',
          grade: mark.grade || '—',
          ...splitReason(mark.reason)
        };
      })
    );
    setGradesOpen(true);
  };

  const saveGrades = async (event) => {
    event.preventDefault();
    const payloadMarks = grades.map((mark) => {
      const hasScore = hasMarkValue(mark.caScore) || hasMarkValue(mark.examScore);
      return {
        subjectId: mark.subjectId,
        midtermScore: numberOrNull(mark.midtermScore),
        caScore: numberOrNull(mark.caScore),
        examScore: numberOrNull(mark.examScore),
        reason: hasScore ? null : formatReason(mark) || null
      };
    });
    if (payloadMarks.some((mark) => !mark.subjectId)) {
      toast('Some subjects could not be matched to the subject list.', 'danger');
      return;
    }
    const missingReason = grades.filter(
      (mark) =>
        !(hasMarkValue(mark.caScore) || hasMarkValue(mark.examScore)) && !formatReason(mark)
    ).length;
    if (missingReason) {
      toast(`Give a reason for ${missingReason} subject(s) without marks.`, 'warning');
      return;
    }
    setBusy('grades');
    try {
      await api.patch(`/reports/${id}/marks`, {
        conductScore: conductScore === '' ? null : Number(conductScore),
        marks: payloadMarks
      });
      toast('Grades updated.');
      setGradesOpen(false);
      await load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(null);
    }
  };

  const removeReport = async () => {
    if (!window.confirm('Delete this report card permanently? This cannot be undone.')) return;
    setBusy('delete');
    try {
      await api.delete(`/reports/${id}`);
      toast('Report card deleted.');
      navigate('/reports', { replace: true });
    } catch (err) {
      toast(err.message, 'danger');
      setBusy(null);
    }
  };

  const downloadPdf = async () => {
    setBusy('download');
    try {
      await download(`/reports/${id}/pdf`, `${report.student.code}-${report.term}-${report.year}.pdf`);
      toast('PDF downloaded.');
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <Loading label="Preparing report card…" />;
  if (error) return <ErrorAlert error={error} onRetry={load} />;
  if (!report) return null;

  const isAnnual = report.type === 'ANNUAL';
  const bandOnly = report.bandOnly ?? isNurseryBandOnly(report.level, report.className);
  const nurseryBand = resolveNurseryBand(
    isAnnual ? report.annual?.overallBand : report.summary?.band,
    isAnnual ? report.annual?.overallAverage : report.summary?.average
  );
  const typeName = report.typeLabel || reportTypeLabel(report.type);
  const session = report.termLabel || termLabel(report.term);
  const average = isAnnual ? report.annual?.overallAverage : report.summary?.average;
  const position = isAnnual ? report.annual?.overallPosition : report.summary?.position;
  const outOf = isAnnual ? report.annual?.overallOutOf : report.summary?.outOf;
  const totalMarks = isAnnual ? null : report.summary?.totalMarks;
  const expectedTotalMarks = isAnnual ? null : report.summary?.expectedTotalMarks;
  const previewTotal = (mark) =>
    computePreviewTotal(
      mark.caScore,
      mark.examScore,
      weights.coursework,
      weights.exam,
      mark.caMax ?? 100,
      mark.examMax ?? 100
    );
  const previewBand = (mark) => {
    const total = previewTotal(mark);
    if (total === null) return resolveNurseryBand(null, null);
    return resolveNurseryBand(null, computePreviewPercent(total, mark.caMax ?? 100, mark.examMax ?? 100));
  };

  return (
    <>
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3 report-actions">
        <div>
          <Link to="/reports" className="btn btn-sm btn-outline-brand">
            <i className="bi bi-arrow-left me-1" />
            Back to report cards
          </Link>
          <div className="mt-2">
            <h1 className="mb-0" style={{ fontSize: '1.35rem' }}>{report.student.name}</h1>
            <div className="text-muted-2" style={{ fontSize: '0.8rem' }}>
              {report.student.code} · {report.className} ({levelLabel(report.level)}) · {typeName}
              {isAnnual ? ` ${report.year}` : ` · ${session} ${report.year}`}
              {report.status === 'APPROVED' && user.role !== 'SUPER_ADMIN' ? (
                <span className="badge badge-soft-warning ms-2">
                  <i className="bi bi-lock-fill me-1" />
                  Approved · view only
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap gap-2">
          {canDownload ? (
            <button type="button" className="btn btn-outline-brand" onClick={() => window.print()}>
              <i className="bi bi-printer me-2" />
              Print
            </button>
          ) : null}
          {canDownload ? (
            <button type="button" className="btn btn-outline-brand" onClick={downloadPdf} disabled={busy === 'download'}>
              {busy === 'download' ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-file-earmark-pdf me-2" />}
              PDF
            </button>
          ) : null}
          {canEditGrades ? (
            <button type="button" className="btn btn-outline-brand" onClick={openGrades}>
              <i className="bi bi-table me-2" />
              Edit grades
            </button>
          ) : null}
          {report.status === 'DRAFT' && canApprove ? (
            <button
              type="button"
              className="btn btn-brand"
              disabled={busy === 'submit'}
              onClick={() => runAction('submit', () => api.post(`/reports/${id}/submit`), 'Report submitted for verification.')}
            >
              {busy === 'submit' ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-send me-2" />}
              Submit
            </button>
          ) : null}
          {canApprove && report.status !== 'APPROVED' ? (
            <button
              type="button"
              className="btn btn-accent"
              disabled={busy === 'approve'}
              onClick={() => runAction('approve', () => api.post(`/reports/${id}/approve`), 'Report approved.')}
            >
              {busy === 'approve' ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-patch-check me-2" />}
              Approve
            </button>
          ) : null}
          {canReject && report.status !== 'DRAFT' && (report.status !== 'APPROVED' || user.role === 'SUPER_ADMIN') ? (
            <button
              type="button"
              className="btn btn-outline-brand"
              disabled={busy === 'reject'}
              onClick={() => {
                const reason = window.prompt('Reason for rejection (optional):');
                if (reason === null) return;
                if (!window.confirm('Reject this report and unlock it for marks entry?')) return;
                runAction(
                  'reject',
                  () => api.post(`/reports/${id}/reject`, { comment: reason || undefined }),
                  'Report rejected and returned to draft.'
                );
              }}
            >
              <i className="bi bi-arrow-counterclockwise me-2" />
              Reject
            </button>
          ) : null}
          {canDelete ? (
            <button type="button" className="btn btn-soft-danger" onClick={removeReport} disabled={busy === 'delete'}>
              <i className="bi bi-trash me-2" />
              Delete
            </button>
          ) : null}
        </div>
      </div>

      <div className="d-flex flex-wrap align-items-center gap-2 mb-3 report-actions">
        <StatusBadge status={report.status} />
        <span className="term-pill"><i className="bi bi-file-earmark-text" /> {typeName} report</span>
        {bandOnly ? (
          <span
            className="term-pill"
            style={
              nurseryBand.key
                ? {
                    backgroundColor: NURSERY_BAND_HEX[nurseryBand.color],
                    color: '#fff',
                    borderColor: NURSERY_BAND_HEX[nurseryBand.color]
                  }
                : undefined
            }
          >
            <i className="bi bi-palette" /> {nurseryBand.key ? nurseryBand.label : 'Not assessed'}
          </span>
        ) : (
          <span className="term-pill">
            <i className="bi bi-graph-up" />{' '}
            {totalMarks !== null && totalMarks !== undefined && expectedTotalMarks
              ? `Total ${totalMarks}/${expectedTotalMarks}`
              : `Average ${percent(average)}`}
          </span>
        )}
        {!bandOnly && position ? (
          <span className="term-pill">
            <i className="bi bi-trophy" /> Position {classPosition(position, outOf)}
          </span>
        ) : null}
        {report.conductScore !== null && report.conductScore !== undefined ? (
          <span className="term-pill">
            <i className="bi bi-person-check" /> Conduct {report.conductScore} / 40
          </span>
        ) : null}
      </div>

      <div className="report-wrap">
        <ReportCardView report={report} />
      </div>

      <Modal
        show={gradesOpen}
        onClose={() => setGradesOpen(false)}
        title="Edit grades"
        subtitle="Mid-term scores are recorded but are not included in the weighted total."
        size="xl"
        footer={
          <>
            <button type="button" className="btn btn-outline-brand" onClick={() => setGradesOpen(false)} disabled={busy === 'grades'}>
              Cancel
            </button>
            <button type="submit" form="grades-form" className="btn btn-brand" disabled={busy === 'grades'}>
              {busy === 'grades' ? <span className="spinner-border spinner-border-sm me-2" /> : null}
              Save grades
            </button>
          </>
        }
      >
        <form id="grades-form" onSubmit={saveGrades}>
          <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
            <label className="form-label fw-650 mb-0" htmlFor="conduct-score">Conduct</label>
            <input
              id="conduct-score"
              type="number"
              min="0"
              max="40"
              step="1"
              className="form-control form-control-sm score-input"
              style={{ maxWidth: 110 }}
              value={conductScore}
              onChange={(event) => setConductScore(event.target.value)}
            />
            <span className="text-muted-2" style={{ fontSize: '0.76rem' }}>
              out of 40 — not included in total, average or position
            </span>
          </div>
          <div className="table-responsive">
            <table className="table-clean">
              <thead>
                <tr>
                  <th>Subject</th>
                  <th style={{ width: 110 }}>Mid-term</th>
                  <th style={{ width: 100 }}>C/W</th>
                  <th style={{ width: 100 }}>Exam</th>
                  <th style={{ width: 175 }}>Reason if no marks</th>
                  <th style={{ width: 80 }}>Total</th>
                  <th style={{ width: 90 }}>{bandOnly ? 'Performance' : 'Grade'}</th>
                </tr>
              </thead>
              <tbody>
                {grades.map((mark, index) => (
                  <tr key={mark.subjectId}>
                    <td className="fw-650">{mark.subject}</td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        className="form-control form-control-sm score-input"
                        value={mark.midtermScore}
                        onChange={(event) =>
                          setGrades((prev) =>
                            prev.map((item, i) => (i === index ? { ...item, midtermScore: event.target.value } : item))
                          )
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        max={mark.caMax ?? 100}
                        className="form-control form-control-sm score-input"
                        value={mark.caScore}
                        onChange={(event) =>
                          setGrades((prev) =>
                            prev.map((item, i) => (i === index ? { ...item, caScore: event.target.value } : item))
                          )
                        }
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        min="0"
                        max={mark.examMax ?? 100}
                        className="form-control form-control-sm score-input"
                        value={mark.examScore}
                        onChange={(event) =>
                          setGrades((prev) =>
                            prev.map((item, i) => (i === index ? { ...item, examScore: event.target.value } : item))
                          )
                        }
                      />
                    </td>
                    <td>
                      <select
                        className="form-select form-select-sm reason-select"
                        value={mark.reasonCode || ''}
                        disabled={hasMarkValue(mark.caScore) || hasMarkValue(mark.examScore)}
                        onChange={(event) =>
                          setGrades((prev) =>
                            prev.map((item, i) => (i === index ? { ...item, reasonCode: event.target.value } : item))
                          )
                        }
                      >
                        <option value="">—</option>
                        {NO_MARK_REASONS.map((option) => (
                          <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                      </select>
                      {mark.reasonCode === 'OTHER' ? (
                        <input
                          type="text"
                          maxLength={120}
                          className="form-control form-control-sm reason-detail"
                          value={mark.reasonDetail || ''}
                          disabled={hasMarkValue(mark.caScore) || hasMarkValue(mark.examScore)}
                          placeholder="Specify reason…"
                          onChange={(event) =>
                            setGrades((prev) =>
                              prev.map((item, i) => (i === index ? { ...item, reasonDetail: event.target.value } : item))
                            )
                          }
                        />
                      ) : null}
                      {mark.reasonCode ? (
                        <div className="reason-saved">{reasonLabel(formatReason(mark))}</div>
                      ) : null}
                    </td>
                    <td className="total-cell">{previewTotal(mark) ?? '—'}</td>
                    <td className="fw-650">
                      {bandOnly
                        ? (() => {
                            const band = previewBand(mark);
                            return band.key ? (
                              <span
                                className="badge"
                                style={{ backgroundColor: NURSERY_BAND_HEX[band.color], color: '#fff' }}
                              >
                                {band.label}
                              </span>
                            ) : (
                              '—'
                            );
                          })()
                        : mark.grade}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </form>
      </Modal>
    </>
  );
}
