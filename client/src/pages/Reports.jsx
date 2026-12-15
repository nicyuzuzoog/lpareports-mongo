import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, download } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import PageHeader from '../components/PageHeader.jsx';
import Modal from '../components/Modal.jsx';
import BulkApproveModal from '../components/BulkApproveModal.jsx';
import StatusBadge from '../components/StatusBadge.jsx';
import { EmptyState, ErrorAlert, Loading, Pagination } from '../components/Feedback.jsx';
import { REPORT_TYPES, TERMS, YEAR_OPTIONS, currentYear } from '../utils/constants.js';
import { classPosition, levelLabel, percent, reportTypeLabel, termLabel } from '../utils/format.js';
import { NURSERY_BAND_HEX, isNurseryBandOnly, resolveNurseryBand } from '../utils/bands.js';

const MANAGERS = ['SUPER_ADMIN', 'DOS', 'HEAD_TEACHER'];
const DOWNLOADERS = ['SUPER_ADMIN', 'HEAD_TEACHER'];

export default function Reports() {
  const { user } = useAuth();
  const { show: toast } = useToast();
  const [classes, setClasses] = useState([]);
  const [data, setData] = useState({ reports: [], pagination: null });
  const [filters, setFilters] = useState({
    search: '',
    classId: '',
    type: '',
    term: '',
    year: currentYear,
    status: ''
  });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [generateOpen, setGenerateOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [missingOpen, setMissingOpen] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(null);
  const [rejecting, setRejecting] = useState(false);
  const [approving, setApproving] = useState(null);
  const [missingLoading, setMissingLoading] = useState(false);
  const [missingData, setMissingData] = useState(null);

  const [generateForm, setGenerateForm] = useState({
    classId: '',
    type: 'TERM',
    term: 'TERM3',
    year: currentYear,
    downloadAll: false
  });
  const [bulkForm, setBulkForm] = useState({
    classId: '',
    type: 'TERM',
    term: 'TERM3',
    year: currentYear,
    status: ''
  });
  const [rejectForm, setRejectForm] = useState({
    classId: '',
    type: 'TERM',
    term: 'TERM3',
    year: currentYear,
    status: 'SUBMITTED',
    comment: ''
  });

  const canGenerate = ['SUPER_ADMIN', 'HEAD_TEACHER'].includes(user.role);
  const canDownload = DOWNLOADERS.includes(user.role);

  const isManager = MANAGERS.includes(user.role);

  useEffect(() => {
    api
      .get('/classes')
      .then((res) => {
        setClasses(res.classes);
        if (res.classes.length) {
          setGenerateForm((prev) => ({ ...prev, classId: prev.classId || res.classes[0].id }));
          setBulkForm((prev) => ({ ...prev, classId: prev.classId || res.classes[0].id }));
        }
      })
      .catch(() => {});
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      page: String(page),
      pageSize: '20',
      year: String(filters.year)
    });
    if (filters.type) params.set('type', filters.type);
    if (filters.term) params.set('term', filters.term);
    if (filters.classId) params.set('classId', filters.classId);
    if (filters.status) params.set('status', filters.status);
    if (filters.search.trim()) params.set('search', filters.search.trim());

    api
      .get(`/reports?${params.toString()}`)
      .then(setData)
      .catch(setError)
      .finally(() => setLoading(false));
  }, [page, filters]);

  useEffect(() => {
    const timer = window.setTimeout(load, filters.search ? 320 : 0);
    return () => window.clearTimeout(timer);
  }, [load, filters.search]);

  const setFilter = (field, value) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  const loadMissing = async () => {
    setMissingLoading(true);
    try {
      const params = new URLSearchParams({
        year: String(filters.year),
        type: filters.type || 'TERM'
      });
      if (filters.classId) params.set('classId', filters.classId);
      const term = (filters.type || 'TERM') === 'ANNUAL' ? null : (filters.term || 'TERM3');
      if (term) params.set('term', term);
      const result = await api.get(`/reports/completeness?${params.toString()}`);
      setMissingData(result);
      setMissingOpen(true);
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setMissingLoading(false);
    }
  };

  const runGenerate = async (event) => {
    event.preventDefault();
    setGenerating(true);
    try {
      const payload = {
        classId: generateForm.classId,
        term: generateForm.term,
        year: Number(generateForm.year),
        type: generateForm.type
      };
      const result = await api.post('/reports/generate', payload);
      toast(result.message);
      if (generateForm.downloadAll) {
        try {
          const filename = await download('/reports/bulk-pdf', 'class-reports.pdf', {
            method: 'POST',
            body: payload
          });
          toast(`Downloaded all class reports (${filename}).`);
        } catch (downloadError) {
          toast(downloadError.message, 'danger');
        }
      }
      setGenerateOpen(false);
      load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setGenerating(false);
    }
  };

  const downloadOne = async (report) => {
    setDownloading(report.id);
    try {
      await download(`/reports/${report.id}/pdf`, `${report.student.code}-${report.term}-${report.year}.pdf`);
      toast('Report card downloaded.');
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setDownloading(null);
    }
  };

  const downloadBulk = async (event) => {
    event.preventDefault();
    setDownloading('bulk');
    try {
      await download('/reports/bulk-pdf', 'class-reports.pdf', {
        method: 'POST',
        body: {
          classId: bulkForm.classId,
          type: bulkForm.type,
          term: bulkForm.term,
          year: Number(bulkForm.year),
          ...(bulkForm.status ? { status: bulkForm.status } : {})
        }
      });
      toast('Class report PDF downloaded.');
      setBulkOpen(false);
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setDownloading(null);
    }
  };

  const approveOne = async (report) => {
    if (!window.confirm(`Approve ${report.student.fullName}'s report?`)) return;
    setApproving(report.id);
    try {
      await api.post(`/reports/${report.id}/approve`);
      toast('Report approved. Marks are now view only.');
      load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setApproving(null);
    }
  };

  const runBulkReject = async (event) => {
    event.preventDefault();
    const scope = rejectForm.classId
      ? classes.find((item) => item.id === rejectForm.classId)?.name || 'selected class'
      : 'ALL classes';
    const label = `${reportTypeLabel(rejectForm.type)} ${rejectForm.type === 'ANNUAL' ? '' : `${termLabel(rejectForm.term)} `}${rejectForm.year}`.trim();
    if (
      !window.confirm(
        `Reject ${label} reports for ${scope}? Matching report cards will be returned to draft so marks can be re-entered.`
      )
    ) {
      return;
    }
    setRejecting(true);
    try {
      const payload = {
        ...(rejectForm.classId ? { classId: rejectForm.classId } : {}),
        type: rejectForm.type,
        year: Number(rejectForm.year),
        ...(rejectForm.type !== 'ANNUAL' ? { term: rejectForm.term } : {}),
        ...(rejectForm.status ? { status: rejectForm.status } : {}),
        ...(rejectForm.comment.trim() ? { comment: rejectForm.comment.trim() } : {})
      };
      const result = await api.post('/reports/bulk-reject', payload);
      toast(result.message);
      setRejectOpen(false);
      setRejectForm((prev) => ({ ...prev, comment: '' }));
      load();
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setRejecting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Report cards"
        subtitle="Generate, verify and download mid-term, term and annual reports."
      >
        {canGenerate ? (
          <button type="button" className="btn btn-brand" onClick={() => setGenerateOpen(true)}>
            <i className="bi bi-file-earmark-plus me-2" />
            Generate reports
          </button>
        ) : null}
        {canDownload ? (
          <button type="button" className="btn btn-outline-brand" onClick={() => setBulkOpen(true)}>
            <i className="bi bi-download me-2" />
            Download all class reports
          </button>
        ) : null}
        {isManager ? (
          <button type="button" className="btn btn-outline-brand" onClick={loadMissing} disabled={missingLoading}>
            {missingLoading ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-list-check me-2" />}
            Missing results
          </button>
        ) : null}
        {canGenerate ? (
          <button type="button" className="btn btn-accent" onClick={() => setApproveOpen(true)}>
            <i className="bi bi-patch-check-fill me-2" />
            Approve class
          </button>
        ) : null}
        {canGenerate ? (
          <button type="button" className="btn btn-outline-danger" onClick={() => setRejectOpen(true)}>
            <i className="bi bi-arrow-counterclockwise me-2" />
            Reject reports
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
                placeholder="Search student name or code…"
                value={filters.search}
                onChange={(event) => setFilter('search', event.target.value)}
              />
            </div>
            <div className="form-group">
              <label className="form-label">Class</label>
              <select className="form-select" value={filters.classId} onChange={(event) => setFilter('classId', event.target.value)}>
                <option value="">All classes</option>
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Type</label>
              <select className="form-select" value={filters.type} onChange={(event) => setFilter('type', event.target.value)}>
                <option value="">All types</option>
                {REPORT_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Term</label>
              <select className="form-select" value={filters.term} onChange={(event) => setFilter('term', event.target.value)}>
                <option value="">All terms</option>
                {TERMS.map((term) => (
                  <option key={term.value} value={term.value}>{term.label}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Year</label>
              <select className="form-select" value={filters.year} onChange={(event) => setFilter('year', Number(event.target.value))}>
                {YEAR_OPTIONS.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>
            <div className="form-group">
              <label className="form-label">Status</label>
              <select className="form-select" value={filters.status} onChange={(event) => setFilter('status', event.target.value)}>
                <option value="">All statuses</option>
                <option value="DRAFT">Draft</option>
                <option value="SUBMITTED">Awaiting approval</option>
                <option value="APPROVED">Approved</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      <div className="card-soft">
        {loading ? (
          <Loading label="Loading report cards…" />
        ) : error ? (
          <div className="p-3"><ErrorAlert error={error} onRetry={load} /></div>
        ) : data.reports.length ? (
          <div className="table-responsive">
            <table className="table-clean">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Class</th>
                  <th>Type</th>
                  <th>Term</th>
                  <th>Average</th>
                  <th>Grade</th>
                  <th>Position</th>
                  <th>Status</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {data.reports.map((report) => {
                  const bandOnly = report.bandOnly ?? isNurseryBandOnly(report.level, report.className);
                  return (
                  <tr key={report.id}>
                    <td>
                      <Link to={`/reports/${report.id}`} className="fw-650">{report.student.fullName}</Link>
                      <div className="mono">{report.student.code}</div>
                    </td>
                    <td>{report.className}</td>
                    <td>{report.typeLabel || reportTypeLabel(report.type)}</td>
                    <td>
                      {report.termLabel || termLabel(report.term)}
                      <span className="text-muted-2"> · {report.year}</span>
                    </td>
                    <td className="fw-650">
                      {bandOnly
                        ? (() => {
                            const band = resolveNurseryBand(report.band, report.average);
                            return band.key ? (
                              <span
                                className="badge"
                                style={{ backgroundColor: NURSERY_BAND_HEX[band.color], color: '#fff' }}
                              >
                                {band.label}
                              </span>
                            ) : (
                              '-'
                            );
                          })()
                        : percent(report.average)}
                    </td>
                    <td className="fw-650">{bandOnly ? '-' : report.grade || '—'}</td>
                    <td className="fw-650">{bandOnly ? '-' : classPosition(report.position, report.outOf)}</td>
                    <td><StatusBadge status={report.status} /></td>
                    <td className="text-end">
                      <div className="d-inline-flex gap-1">
                        <Link to={`/reports/${report.id}`} className="btn btn-sm btn-outline-brand" title="Open report">
                          <i className="bi bi-eye" />
                        </Link>
                        {canGenerate && report.status !== 'APPROVED' ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-accent"
                            title="Approve report"
                            onClick={() => approveOne(report)}
                            disabled={approving === report.id}
                          >
                            {approving === report.id ? (
                              <span className="spinner-border spinner-border-sm" />
                            ) : (
                              <i className="bi bi-patch-check" />
                            )}
                          </button>
                        ) : null}
                        {canDownload ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-brand"
                            title="Download PDF"
                            onClick={() => downloadOne(report)}
                            disabled={downloading === report.id}
                          >
                            {downloading === report.id ? (
                              <span className="spinner-border spinner-border-sm" />
                            ) : (
                              <i className="bi bi-file-earmark-pdf" />
                            )}
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon="bi-file-earmark-x"
            title="No report cards found"
            message="Adjust the filters or generate reports for a class."
            action={
              canGenerate ? (
                <button type="button" className="btn btn-brand btn-sm" onClick={() => setGenerateOpen(true)}>
                  <i className="bi bi-file-earmark-plus me-1" /> Generate reports
                </button>
              ) : null
            }
          />
        )}
        {data.pagination && data.reports.length ? (
          <div className="px-3 pb-3">
            <Pagination pagination={data.pagination} onPage={setPage} />
          </div>
        ) : null}
      </div>

      {canGenerate ? (
      <Modal
        show={generateOpen}
        onClose={() => setGenerateOpen(false)}
        title="Generate report cards"
        subtitle="Creates a report card for every active student in the class and locks the marks. Existing reports are kept; only the Head Teacher or Super Admin can reject a generated report back to draft."
        footer={
          <>
            <button type="button" className="btn btn-outline-brand" onClick={() => setGenerateOpen(false)} disabled={generating}>
              Cancel
            </button>
            <button type="submit" form="generate-form" className="btn btn-brand" disabled={generating}>
              {generating ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-magic me-2" />}
              Generate
            </button>
          </>
        }
      >
        <form id="generate-form" onSubmit={runGenerate} className="row g-3">
          <div className="col-12">
            <label className="form-label">Class *</label>
            <select
              className="form-select"
              value={generateForm.classId}
              onChange={(event) => setGenerateForm((prev) => ({ ...prev, classId: event.target.value }))}
              required
            >
              {classes.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label">Report type *</label>
            <select
              className="form-select"
              value={generateForm.type}
              onChange={(event) => setGenerateForm((prev) => ({ ...prev, type: event.target.value }))}
            >
              {REPORT_TYPES.map((type) => (
                <option key={type.value} value={type.value}>{type.label}</option>
              ))}
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label">Year *</label>
            <select
              className="form-select"
              value={generateForm.year}
              onChange={(event) => setGenerateForm((prev) => ({ ...prev, year: Number(event.target.value) }))}
            >
              {YEAR_OPTIONS.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>
          <div className="col-12">
            <div className="form-check">
              <input
                className="form-check-input"
                type="checkbox"
                id="download-all-generated"
                checked={generateForm.downloadAll}
                onChange={(event) => setGenerateForm((prev) => ({ ...prev, downloadAll: event.target.checked }))}
              />
              <label className="form-check-label" htmlFor="download-all-generated">
                Download all class reports as one PDF after generating (one student per page)
              </label>
            </div>
          </div>
          {generateForm.type !== 'ANNUAL' ? (
            <div className="col-12">
              <label className="form-label">Term *</label>
              <select
                className="form-select"
                value={generateForm.term}
                onChange={(event) => setGenerateForm((prev) => ({ ...prev, term: event.target.value }))}
              >
                {TERMS.map((term) => (
                  <option key={term.value} value={term.value}>{term.label}</option>
                ))}
              </select>
            </div>
          ) : (
            <div className="col-12">
              <div className="alert alert-info mb-0">
                <i className="bi bi-info-circle me-1" />
                Annual reports summarise Term I, Term II and Term III in one take-home report.
              </div>
            </div>
          )}
        </form>
      </Modal>
      ) : null}

      <Modal
        show={bulkOpen}
        onClose={() => setBulkOpen(false)}
        title="Download class report pack"
        subtitle="Downloads one PDF with all selected class reports, one student per page."
        footer={
          <>
            <button type="button" className="btn btn-outline-brand" onClick={() => setBulkOpen(false)} disabled={downloading === 'bulk'}>
              Cancel
            </button>
            <button type="submit" form="bulk-form" className="btn btn-brand" disabled={downloading === 'bulk'}>
              {downloading === 'bulk' ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-download me-2" />}
              Download PDF
            </button>
          </>
        }
      >
        <form id="bulk-form" onSubmit={downloadBulk} className="row g-3">
          <div className="col-12">
            <label className="form-label">Class *</label>
            <select
              className="form-select"
              value={bulkForm.classId}
              onChange={(event) => setBulkForm((prev) => ({ ...prev, classId: event.target.value }))}
              required
            >
              {classes.map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>
          </div>
          <div className="col-6">
            <label className="form-label">Report type *</label>
            <select
              className="form-select"
              value={bulkForm.type}
              onChange={(event) => setBulkForm((prev) => ({ ...prev, type: event.target.value }))}
            >
              {REPORT_TYPES.map((type) => (
                <option key={type.value} value={type.value}>{type.label}</option>
              ))}
            </select>
          </div>
          {bulkForm.type !== 'ANNUAL' ? (
            <div className="col-6">
              <label className="form-label">Term *</label>
              <select
                className="form-select"
                value={bulkForm.term}
                onChange={(event) => setBulkForm((prev) => ({ ...prev, term: event.target.value }))}
              >
                {TERMS.map((term) => (
                  <option key={term.value} value={term.value}>{term.label}</option>
                ))}
              </select>
            </div>
          ) : null}
          <div className="col-6">
            <label className="form-label">Year *</label>
            <select
              className="form-select"
              value={bulkForm.year}
              onChange={(event) => setBulkForm((prev) => ({ ...prev, year: Number(event.target.value) }))}
            >
              {YEAR_OPTIONS.map((year) => (
                <option key={year} value={year}>{year}</option>
              ))}
            </select>
          </div>
          <div className="col-12">
            <label className="form-label">Include</label>
            <select
              className="form-select"
              value={bulkForm.status}
              onChange={(event) => setBulkForm((prev) => ({ ...prev, status: event.target.value }))}
            >
              <option value="">All report cards</option>
              <option value="APPROVED">Approved only</option>
              <option value="SUBMITTED">Awaiting approval only</option>
              <option value="DRAFT">Draft only</option>
            </select>
          </div>
        </form>
      </Modal>

      {canGenerate ? (
        <Modal
          show={rejectOpen}
          onClose={() => setRejectOpen(false)}
          title="Reject report cards"
          subtitle="Return matching report cards to draft so teachers can re-enter marks. This affects the selected class or all classes."
          footer={
            <>
              <button type="button" className="btn btn-outline-brand" onClick={() => setRejectOpen(false)} disabled={rejecting}>
                Cancel
              </button>
              <button type="submit" form="reject-form" className="btn btn-danger" disabled={rejecting}>
                {rejecting ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-arrow-counterclockwise me-2" />}
                Reject matching reports
              </button>
            </>
          }
        >
          <form id="reject-form" onSubmit={runBulkReject} className="row g-3">
            <div className="col-12">
              <label className="form-label">Class</label>
              <select
                className="form-select"
                value={rejectForm.classId}
                onChange={(event) => setRejectForm((prev) => ({ ...prev, classId: event.target.value }))}
              >
                <option value="">All classes</option>
                {classes.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </div>
            <div className="col-6">
              <label className="form-label">Report type *</label>
              <select
                className="form-select"
                value={rejectForm.type}
                onChange={(event) => setRejectForm((prev) => ({ ...prev, type: event.target.value }))}
              >
                {REPORT_TYPES.map((type) => (
                  <option key={type.value} value={type.value}>{type.label}</option>
                ))}
              </select>
            </div>
            {rejectForm.type !== 'ANNUAL' ? (
              <div className="col-6">
                <label className="form-label">Term *</label>
                <select
                  className="form-select"
                  value={rejectForm.term}
                  onChange={(event) => setRejectForm((prev) => ({ ...prev, term: event.target.value }))}
                >
                  {TERMS.map((term) => (
                    <option key={term.value} value={term.value}>{term.label}</option>
                  ))}
                </select>
              </div>
            ) : null}
            <div className="col-6">
              <label className="form-label">Year *</label>
              <select
                className="form-select"
                value={rejectForm.year}
                onChange={(event) => setRejectForm((prev) => ({ ...prev, year: Number(event.target.value) }))}
              >
                {YEAR_OPTIONS.map((year) => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>
            <div className="col-12">
              <label className="form-label">Status</label>
              <select
                className="form-select"
                value={rejectForm.status}
                onChange={(event) => setRejectForm((prev) => ({ ...prev, status: event.target.value }))}
              >
                <option value="">All statuses</option>
                <option value="SUBMITTED">Awaiting approval only</option>
                <option value="APPROVED">Approved only</option>
                <option value="DRAFT">Draft only</option>
              </select>
            </div>
            <div className="col-12">
              <label className="form-label">Reason (optional)</label>
              <textarea
                className="form-control"
                rows="2"
                maxLength={400}
                value={rejectForm.comment}
                onChange={(event) => setRejectForm((prev) => ({ ...prev, comment: event.target.value }))}
                placeholder="Why are these reports being rejected?"
              />
            </div>
          </form>
        </Modal>
      ) : null}

      {canGenerate && approveOpen ? (
        <BulkApproveModal
          show
          onClose={() => setApproveOpen(false)}
          classes={classes}
          defaults={{
            classId: filters.classId,
            type: filters.type || 'TERM',
            term: filters.term || 'TERM3',
            year: filters.year
          }}
          onDone={load}
        />
      ) : null}

      <Modal
        show={missingOpen}
        onClose={() => setMissingOpen(false)}
        title="Missing results"
        subtitle={
          missingData
            ? `${reportTypeLabel(missingData.type)} ${missingData.term && missingData.term !== 'ANNUAL' ? `- ${termLabel(missingData.term)} ` : ''}${missingData.year}`
            : ''
        }
        size="xl"
        footer={
          <button type="button" className="btn btn-outline-brand" onClick={() => setMissingOpen(false)}>
            Close
          </button>
        }
      >
        <div className="alert alert-light border mb-3" style={{ fontSize: '0.85rem' }}>
          <i className="bi bi-info-circle me-1" />
          Students below still need attention. Marks in <strong>Draft</strong> (or Submitted) are recorded but not yet
          approved, so the class teacher can still correct them. Once a report is <strong>Approved</strong> it is
          locked and view-only — teachers can no longer change those marks.
        </div>
        {!missingData || !missingData.classes?.length ? (
          <div className="alert alert-info mb-0">
            <i className="bi bi-info-circle me-1" />
            No classes are available for this selection.
          </div>
        ) : missingData.classes.every((item) => !item.missingCount) ? (
          <div className="alert alert-success mb-0">
            <i className="bi bi-check-circle me-1" />
            All students have results recorded for this selection.
          </div>
        ) : (
          <div className="d-flex flex-column gap-3">
            {missingData.classes
              .filter((item) => item.missingCount > 0)
              .map((item) => (
                <div key={item.classId} className="card-soft">
                  <div className="card-body py-2">
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                      <div>
                        <span className="fw-650">{item.className}</span>
                        <span className="text-muted-2 ms-2">{item.level ? levelLabel(item.level) : ''}</span>
                      </div>
                      <span className="badge badge-soft-danger">
                        {item.missingCount} of {item.studentCount} student(s) missing
                      </span>
                    </div>
                    <div className="table-responsive">
                      <table className="table-clean mb-0">
                        <thead>
                          <tr>
                            <th>Student</th>
                            <th>What is missing</th>
                            <th style={{ width: 140 }}>Report status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {item.missing.map((student) => (
                            <tr key={student.id}>
                              <td>
                                <div className="fw-650">{`${student.firstName || ''} ${student.lastName || ''}`.trim()}</div>
                                <div className="mono">{student.code}</div>
                              </td>
                              <td>
                                {missingData.type === 'ANNUAL' ? (
                                  <span>
                                    {(student.missingTerms || []).map(termLabel).join(', ') || 'No term results'}
                                  </span>
                                ) : (
                                  <div className="d-flex flex-wrap gap-1">
                                    {!student.hasReport ? (
                                      <span className="badge badge-soft-warning">No report card generated</span>
                                    ) : null}
                                    {(student.missingSubjects || []).map((subject) => (
                                      <span key={subject.id} className="badge badge-soft-danger">{subject.name}</span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td>
                                {student.status ? (
                                  <StatusBadge status={student.status} />
                                ) : (
                                  <span className="badge badge-soft-muted">Not generated</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ))}
          </div>
        )}
      </Modal>
    </>
  );
}
