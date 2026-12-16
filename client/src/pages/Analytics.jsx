import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, download } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../components/Toast.jsx';
import PageHeader from '../components/PageHeader.jsx';
import StatCard from '../components/StatCard.jsx';
import { EmptyState, ErrorAlert, Loading } from '../components/Feedback.jsx';
import { LEVELS, TERMS, YEAR_OPTIONS, currentYear } from '../utils/constants.js';
import { levelLabel, percent, reportTypeLabel, termLabel } from '../utils/format.js';
import { NURSERY_BAND_HEX, isNurseryBandOnly, resolveNurseryBand } from '../utils/bands.js';

export default function Analytics() {
  const { user } = useAuth();
  const { show: toast } = useToast();
  const [year, setYear] = useState(currentYear);
  const [level, setLevel] = useState('');
  const [term, setTerm] = useState('TERM3');
  const [reportType, setReportType] = useState('TERM');
  const [criteria, setCriteria] = useState({ threshold: 40, minSubjects: 2 });
  const [applied, setApplied] = useState({ threshold: 40, minSubjects: 2 });
  const [overview, setOverview] = useState(null);
  const [progression, setProgression] = useState(null);
  const [low, setLow] = useState(null);
  const [loading, setLoading] = useState(true);
  const [lowLoading, setLowLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [allClasses, setAllClasses] = useState(null);
  const [allLoading, setAllLoading] = useState(true);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const availableLevels = LEVELS.filter((item) => user.role !== 'DOS' || item.value !== 'NURSERY');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const levelQuery = level ? `&level=${level}` : '';
    Promise.all([
      api.get(`/analytics/overview?year=${year}`),
      api.get(`/analytics/progression?year=${year}${levelQuery}`)
    ])
      .then(([overviewData, progressionData]) => {
        if (!active) return;
        setOverview(overviewData);
        setProgression(progressionData);
        setCriteria((prev) => ({
          threshold: overviewData.criteria.lowPerformanceThreshold,
          minSubjects: overviewData.criteria.lowPerformanceMinSubjects
        }));
        setApplied((prev) => ({
          threshold: overviewData.criteria.lowPerformanceThreshold,
          minSubjects: overviewData.criteria.lowPerformanceMinSubjects
        }));
      })
      .catch((err) => active && setError(err))
      .finally(() => active && setLoading(false));

    return () => {
      active = false;
    };
  }, [year, level]);

  useEffect(() => {
    let active = true;
    setLowLoading(true);
    const params = new URLSearchParams({
      year: String(year),
      term,
      threshold: String(applied.threshold),
      minSubjects: String(applied.minSubjects)
    });
    if (level) params.set('level', level);

    api
      .get(`/analytics/low-performers?${params.toString()}`)
      .then((data) => {
        if (active) setLow(data);
      })
      .catch((err) => {
        if (active) toast(err.message, 'danger');
      })
      .finally(() => active && setLowLoading(false));

    return () => {
      active = false;
    };
  }, [year, term, level, applied, toast]);

  useEffect(() => {
    let active = true;
    setAllLoading(true);
    const params = new URLSearchParams({ year: String(year), term, type: reportType });
    if (level) params.set('level', level);
    api
      .get(`/analytics/all-classes?${params.toString()}`)
      .then((data) => { if (active) setAllClasses(data); })
      .catch((err) => { if (active) toast(err.message, 'danger'); })
      .finally(() => { if (active) setAllLoading(false); });
    return () => { active = false; };
  }, [year, term, level, reportType, toast]);

  const applyCriteria = async () => {
    setSaving(true);
    try {
      await api.patch('/settings/criteria', {
        lowPerformanceThreshold: Number(criteria.threshold),
        lowPerformanceMinSubjects: Number(criteria.minSubjects)
      });
      setApplied({
        threshold: Number(criteria.threshold),
        minSubjects: Number(criteria.minSubjects)
      });
      toast('Performance criteria updated.');
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setSaving(false);
    }
  };

  const downloadPerformancePdf = async (classId = '', className = '') => {
    const key = classId || 'all';
    setDownloadingPdf(key);
    try {
      const params = new URLSearchParams({ year: String(year), term, type: reportType });
      if (level) params.set('level', level);
      if (classId) params.set('classId', classId);
      const base = className ? `performance_${className}` : 'performance_all_classes';
      const name = `${base}_${reportType}_${term}_${year}.pdf`.replace(/[^a-z0-9_.-]+/gi, '_');
      await download('/analytics/all-classes/pdf?' + params.toString(), name);
      toast(className ? `${className} performance PDF downloaded.` : 'All classes performance PDF downloaded.');
    } catch (err) {
      toast(err.message, 'danger');
    } finally {
      setDownloadingPdf(false);
    }
  };

  if (loading) return <Loading label="Analysing performance..." />;
  if (error) return <ErrorAlert error={error} />;
  if (!overview) return null;

  const totals = overview.totals;
  const levelRows = Object.entries(overview.byLevel || {}).map(([lvl, item]) => ({ level: lvl, ...item }));
  const overallAverage = (() => {
    const vals = levelRows.map((item) => item.average).filter((value) => value !== null && value !== undefined);
    return vals.length ? vals.reduce((sum, value) => sum + value, 0) / vals.length : null;
  })();

  return (
    <>
      <PageHeader
        title="Performance analytics"
        subtitle={
          user.role === 'DOS'
            ? 'Class progression, all-class analysis and proclamation lists for the Primary section.'
            : 'Class progression, all-class analysis, proclamation lists and low-performance review.'
        }
      >
        <button type="button" className="btn btn-brand" onClick={() => downloadPerformancePdf('', '')} disabled={!!downloadingPdf || allLoading}>
          {downloadingPdf === 'all' ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-download me-2" />}
          Download all classes PDF
        </button>
        <div className="d-flex gap-2 flex-wrap">
          <select className="form-select" style={{ width: 110 }} value={year} onChange={(event) => setYear(Number(event.target.value))}>
            {YEAR_OPTIONS.map((item) => (
              <option key={item} value={item}>{item}</option>
            ))}
          </select>
          <select className="form-select" style={{ width: 140 }} value={term} onChange={(event) => setTerm(event.target.value)}>
            {TERMS.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
          <select className="form-select" style={{ width: 130 }} value={reportType} onChange={(event) => setReportType(event.target.value)}>
            <option value="TERM">Term</option>
            <option value="MIDTERM">Mid-term</option>
            <option value="ANNUAL">Annual</option>
          </select>
          <select className="form-select" style={{ width: 170 }} value={level} onChange={(event) => setLevel(event.target.value)}>
            <option value="">All sections</option>
            {availableLevels.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
      </PageHeader>

      <div className="row g-3 mb-4">
        <div className="col-6 col-xl-3">
          <StatCard icon="bi-graph-up" label="School average" value={percent(totals.average ?? overallAverage)} note={`${totals.reports} reports`} tone="green" />
        </div>
        <div className="col-6 col-xl-3">
          <StatCard icon="bi-people" label="Students assessed" value={totals.students} note={`${totals.classes} classes`} />
        </div>
        <div className="col-6 col-xl-3">
          <StatCard icon="bi-hourglass-split" label="Awaiting approval" value={totals.pending} note={`${totals.approved} approved`} tone="amber" />
        </div>
        <div className="col-6 col-xl-3">
          <StatCard
            icon="bi-exclamation-triangle"
            label="Low performers"
            value={low?.lowPerformers?.length ?? '—'}
            note={`Below ${applied.threshold}% average`}
            tone="red"
          />
        </div>
      </div>

      <div className="card-soft mb-4">
        <div className="card-header">
          <span><i className="bi bi-diagram-3 me-2 text-muted-2" />Class progression — {year}</span>
          <span className="text-muted-2 fw-normal" style={{ fontSize: '0.72rem' }}>Average and pass rate per term</span>
        </div>
        {progression?.progression?.length ? (
          <div className="table-responsive">
            <table className="table-clean">
              <thead>
                <tr>
                  <th>Class</th>
                  <th>Students</th>
                  <th>Term I</th>
                  <th>Term II</th>
                  <th>Term III</th>
                  <th>Overall</th>
                  <th className="text-end">Detail</th>
                </tr>
              </thead>
              <tbody>
                {progression.progression.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link to={`/analytics/class/${item.id}?year=${year}`} className="fw-650">{item.name}</Link>
                      <div className="text-muted-2" style={{ fontSize: '0.7rem' }}>{levelLabel(item.level)}</div>
                    </td>
                    <td>{item.students}</td>
                    {['TERM1', 'TERM2', 'TERM3'].map((termKey) => {
                      const value = item.terms[termKey];
                      return (
                        <td key={termKey}>
                          <div className="fw-650">{percent(value.average)}</div>
                          <div className="text-muted-2" style={{ fontSize: '0.68rem' }}>
                            {value.passRate === null ? 'No data' : `${value.passRate}% pass · ${value.assessed} assessed`}
                          </div>
                        </td>
                      );
                    })}
                    <td className="fw-650" style={{ fontSize: '0.8rem' }}>{percent(item.overallAverage)}</td>
                    <td className="text-end">
                      <Link to={`/analytics/class/${item.id}?year=${year}`} className="btn btn-sm btn-outline-brand">
                        <i className="bi bi-arrow-right" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState icon="bi-graph-up" title="No progression data" message="Generate report cards and record assessments to see class progression." />
        )}
      </div>

      <div className="card-soft mb-4">
        <div className="card-header">
          <span><i className="bi bi-award me-2 text-muted-2" />All classes analysis & proclamation — {reportTypeLabel(reportType)} · {termLabel(term)} · {year}</span>
          <span className="text-muted-2 fw-normal" style={{ fontSize: '0.72rem' }}>Ranks are based on assessed report cards</span>
        </div>
        {allLoading ? (
          <Loading label="Loading class analysis…" />
        ) : allClasses?.classes?.length ? (
          <div className="d-flex flex-column gap-4 p-3">
            {allClasses.classes.map((item) => {
              const bandOnly = isNurseryBandOnly(item.level, item.name);
              return (
                <div key={item.id} className="border rounded-3 overflow-hidden">
                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 px-3 py-2" style={{ background: '#f8faf8', borderBottom: '1px solid #e5e7eb' }}>
                    <div>
                      <div className="fw-700">{item.name} <span className="text-muted-2 fw-normal" style={{ fontSize: '0.78rem' }}>· {levelLabel(item.level)}</span></div>
                      <div className="text-muted-2" style={{ fontSize: '0.72rem' }}>
                        {item.assessed} assessed / {item.students} students
                        {!bandOnly && item.classAverage !== null ? ' · Class average: ' + percent(item.classAverage) : ''}
                        {!bandOnly && item.classGrade ? ' · Grade: ' + item.classGrade : ''}
                        {!bandOnly && item.passed !== null ? ' · Pass: ' + item.passed + ' · Below pass: ' + item.failed : ''}
                      </div>
                    </div>
                    <div className="d-flex gap-2">
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-brand"
                        onClick={() => downloadPerformancePdf(item.id, item.name)}
                        disabled={!!downloadingPdf}
                      >
                        {downloadingPdf === item.id ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-download me-1" />}
                        Download PDF
                      </button>
                      <Link to={'/analytics/class/' + item.id + '?year=' + year} className="btn btn-sm btn-outline-brand">
                        Details <i className="bi bi-arrow-right ms-1" />
                      </Link>
                    </div>
                  </div>
                  {item.proclamation?.length ? (
                    <div className="table-responsive">
                      <table className="table-clean mb-0">
                        <thead>
                          <tr>
                            <th style={{ width: 56 }}>Pos</th>
                            <th>Student</th>
                            <th>Code</th>
                            {!bandOnly ? <th>Average</th> : null}
                            {!bandOnly ? <th>Grade</th> : <th>Performance</th>}
                            {!bandOnly ? <th>Total</th> : null}
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {item.proclamation.map((row) => {
                            const band = bandOnly ? resolveNurseryBand(row.band, row.average) : null;
                            return (
                              <tr key={row.reportId || row.studentId}>
                                <td className="fw-700">{row.position ?? '—'}</td>
                                <td className="fw-650">{row.name}</td>
                                <td className="mono">{row.code}</td>
                                {!bandOnly ? <td className="fw-650">{percent(row.average)}</td> : null}
                                {!bandOnly ? (
                                  <td className="fw-650">{row.grade || '—'}</td>
                                ) : (
                                  <td>
                                    {band?.key ? (
                                      <span style={{ display: 'inline-block', padding: '2px 10px', borderRadius: 999, color: '#fff', fontWeight: 700, fontSize: 11, background: NURSERY_BAND_HEX[band.color] || '#888' }}>
                                        {band.label}
                                      </span>
                                    ) : '—'}
                                  </td>
                                )}
                                {!bandOnly ? <td>{row.totalMarks ?? '—'}{row.expectedTotalMarks ? <span className="text-muted-2"> / {row.expectedTotalMarks}</span> : ''}</td> : null}
                                <td><span className={'badge ' + (row.status === 'APPROVED' ? 'badge-soft-success' : row.status === 'SUBMITTED' ? 'badge-soft-warning' : 'badge-soft-muted')}>{row.status || '—'}</span></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-3 text-muted-2" style={{ fontSize: '0.82rem' }}>No assessed reports for this selection.</div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState icon="bi-award" title="No class data" message="Generate report cards and record assessments to see proclamation lists." />
        )}
      </div>

      <div className="row g-4">
        <div className="col-lg-8">
          <div className="card-soft h-100">
            <div className="card-header">
              <span><i className="bi bi-exclamation-triangle me-2 text-muted-2" />Students needing support</span>
              <div className="d-flex gap-2 align-items-center">
                <select className="form-select form-select-sm" style={{ width: 105 }} value={term} onChange={(event) => setTerm(event.target.value)}>
                  {TERMS.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="card-body py-2 border-bottom">
              <div className="d-flex flex-wrap align-items-end gap-2">
                <div>
                  <label className="form-label mb-1">Low-performance threshold (%)</label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    className="form-control form-control-sm"
                    style={{ width: 110 }}
                    value={criteria.threshold}
                    onChange={(event) => setCriteria((prev) => ({ ...prev, threshold: event.target.value }))}
                  />
                </div>
                <div>
                  <label className="form-label mb-1">Min. subjects below</label>
                  <input
                    type="number"
                    min="0"
                    max="20"
                    className="form-control form-control-sm"
                    style={{ width: 100 }}
                    value={criteria.minSubjects}
                    onChange={(event) => setCriteria((prev) => ({ ...prev, minSubjects: event.target.value }))}
                  />
                </div>
                <button type="button" className="btn btn-sm btn-brand" onClick={applyCriteria} disabled={saving}>
                  {saving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check2 me-1" />}
                  Apply criteria
                </button>
                <div className="text-muted-2 ms-auto" style={{ fontSize: '0.7rem', maxWidth: 230 }}>
                  A student is flagged when the average is below the threshold or at least the minimum number of subjects fall below it.
                </div>
              </div>
            </div>
            {lowLoading ? (
              <Loading label="Checking performance…" />
            ) : low?.lowPerformers?.length ? (
              <div className="table-responsive">
                <table className="table-clean">
                  <thead>
                    <tr>
                      <th>Student</th>
                      <th>Class</th>
                      <th>Average</th>
                      <th>Below threshold</th>
                      <th>Weakest subjects</th>
                      <th className="text-end">Report</th>
                    </tr>
                  </thead>
                  <tbody>
                    {low.lowPerformers.map((student) => (
                      <tr key={student.reportId}>
                        <td>
                          <div className="fw-650">{student.name}</div>
                          <div className="mono">{student.code}</div>
                        </td>
                        <td>{student.className}</td>
                        <td>
                          <span className={`badge ${student.average !== null && student.average < applied.threshold ? 'badge-soft-danger' : 'badge-soft-warning'}`}>
                            {percent(student.average)}
                          </span>
                        </td>
                        <td>{student.subjectsBelow}</td>
                        <td>
                          <div className="d-flex flex-wrap gap-1">
                            {student.weakestSubjects.length ? (
                              student.weakestSubjects.map((subject) => (
                                <span key={subject.subject} className="badge badge-soft-muted">
                                  {subject.subject}: {subject.total}
                                </span>
                              ))
                            ) : (
                              <span className="text-muted-2">—</span>
                            )}
                          </div>
                        </td>
                        <td className="text-end">
                          <Link to={`/reports/${student.reportId}`} className="btn btn-sm btn-outline-brand">
                            <i className="bi bi-eye" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                icon="bi-emoji-smile"
                title="No students flagged"
                message={`No ${termLabel(term)} results fall below the current criteria.`}
              />
            )}
          </div>
        </div>

        <div className="col-lg-4">
          <div className="card-soft h-100">
            <div className="card-header"><span>Grade distribution — {termLabel(term)}</span></div>
            <div className="card-body">
              {!low ? (
                <Loading />
              ) : (
                <>
                  <div className="d-flex flex-column gap-2">
                    {[
                      { label: 'Below 40%', value: low.distribution.below40 },
                      { label: '40% - 49%', value: low.distribution.between40and49 },
                      { label: '50% - 69%', value: low.distribution.between50and69 },
                      { label: '70% and above', value: low.distribution.above70 }
                    ].map((item) => (
                      <div className="d-flex justify-content-between align-items-center py-1 border-bottom" key={item.label}>
                        <span className="text-muted-2">{item.label}</span>
                        <span className="fw-650">{item.value}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mt-4 pt-3 border-top">
                    <div className="section-title mb-2">Sections</div>
                    {levelRows.map((item) => (
                      <div className="d-flex justify-content-between align-items-center py-2 border-bottom" key={item.level}>
                        <div>
                          <div className="fw-650" style={{ fontSize: '0.82rem' }}>{levelLabel(item.level)}</div>
                          <div className="text-muted-2" style={{ fontSize: '0.68rem' }}>{item.students} students · {item.reports} reports</div>
                        </div>
                        <span className="fw-650">{percent(item.average)}</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
