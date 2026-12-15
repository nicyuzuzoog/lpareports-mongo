import logo from '../assets/logo.jpeg';
import { classPosition, levelLabel, reportTypeLabel, termLabel } from '../utils/format.js';
import { NURSERY_BAND_HEX, isNurseryBandOnly, resolveNurseryBand } from '../utils/bands.js';
import { reasonLabel } from '../utils/reasons.js';

const dash = (value) => (value === null || value === undefined || value === '' ? '—' : value);
const score = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  if (Number.isNaN(number)) return String(value);
  const rounded = Math.round(number * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
};
const percent = (value) =>
  value === null || value === undefined || value === '' ? '—' : `${value}%`;

export default function ReportCardView({ report }) {
  if (!report) return null;

  const school = report.school || {};
  const student = report.student || {};
  const marks = Array.isArray(report.marks) ? report.marks : [];
  const summary = report.summary || {};
  const annual = report.annual || {};
  const annualTerms = Array.isArray(annual.terms) ? annual.terms : [];

  const type = report.type || 'TERM';
  const isAnnual = type === 'ANNUAL';
  const isMidterm = type === 'MIDTERM';
  const isNursery = report.level === 'NURSERY';
  const bandOnly = report.bandOnly ?? isNurseryBandOnly(report.level, report.className);
  const sectionName = isNursery ? 'PRE-PRIMARY' : 'PRIMARY';
  const typeName = report.typeLabel || reportTypeLabel(type);
  const session = report.termLabel || termLabel(report.term);
  const title = isAnnual
    ? `Annual report · ${report.year}`
    : `${typeName} report · ${session} ${report.year}`;

  const schoolName = school.campusName || school.name || 'LIGHT PEACE ACADEMY';
  const contact = [school.address, school.phone ? `Tel: ${school.phone}` : null, school.email]
    .filter(Boolean)
    .join('  |  ');

  const position = isAnnual
    ? classPosition(annual.overallPosition, annual.overallOutOf)
    : classPosition(summary.position, summary.outOf);
  const average = isAnnual ? percent(annual.overallAverage) : percent(summary.average);

  const district = school.district || '';
  const schoolCode = school.schoolCode || '';
  const yearLabel = `${report.year}/${Number(report.year) + 1}`;

  return (
    <div className="report-sheet" id="report-sheet">
      <header className="report-header" style={{ alignItems: 'flex-start', gap: 12 }}>
        <img src={logo} alt="School logo" className="report-logo" />
        <div className="report-school" style={{ textAlign: 'left' }}>
          <div style={{ fontWeight: 700, fontSize: 12 }}>REPUBLIC OF RWANDA</div>
          <div style={{ fontSize: 11 }}>MINISTRY OF EDUCATION</div>
          <div style={{ fontSize: 11 }}>DISTRICT: {district || '—'}</div>
          <div style={{ fontSize: 11 }}>School: {schoolName}</div>
          <div style={{ fontSize: 11 }}>School Code: {schoolCode || '—'}</div>
          <div style={{ fontSize: 11 }}>E-mail: {school.email || '—'}</div>
          <div style={{ fontSize: 11 }}>Phone: {school.phone || '—'}</div>
        </div>
      </header>

      <div style={{ display: 'flex', justifyContent: 'center', margin: '8px 0 10px' }}>
        <div style={{ border: '1.5px solid #111', padding: '4px 18px', fontWeight: 700, fontSize: 13 }}>
          STUDENT REPORT CARD: {sectionName}
        </div>
      </div>

      <section className="report-info" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <div className="report-info-row">
          <span className="label">Names</span>
          <span className="value">{student.name || '—'}</span>
        </div>
        <div className="report-info-row">
          <span className="label">Academic Year</span>
          <span className="value">{yearLabel}</span>
        </div>
        <div className="report-info-row">
          <span className="label">Student Unique Identifier</span>
          <span className="value">{student.code || '—'}</span>
        </div>
        <div className="report-info-row">
          <span className="label">Level</span>
          <span className="value">{sectionName}</span>
        </div>
        <div className="report-info-row">
          <span className="label">Class</span>
          <span className="value">{report.className || '—'}</span>
        </div>
        <div className="report-info-row">
          <span className="label">Combination</span>
          <span className="value">{sectionName}</span>
        </div>
      </section>

      {bandOnly ? (
        isAnnual ? (
          <table className="report-table report-annual-table">
            <thead>
              <tr>
                <th className="left" style={{ width: '45%' }}>Term</th>
                <th style={{ width: '55%' }}>Performance</th>
              </tr>
            </thead>
            <tbody>
              {annualTerms.length ? (
                annualTerms.map((term, index) => {
                  const band = resolveNurseryBand(term.band, term.average);
                  return (
                    <tr key={term.term || term.label || index}>
                      <td className="left subject-name">
                        {term.label || term.termLabel || termLabel(term.term) || term.term || '-'}
                      </td>
                      <td
                        style={
                          band.key
                            ? { backgroundColor: NURSERY_BAND_HEX[band.color], color: '#fff', fontWeight: 700 }
                            : { color: '#6b7280' }
                        }
                      >
                        {band.key ? band.label : 'Not assessed'}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="2" className="empty">
                    No term results recorded for this academic year.
                  </td>
                </tr>
              )}
              <tr className="report-overall-row">
                <td className="left subject-name">Overall</td>
                {(() => {
                  const band = resolveNurseryBand(annual.overallBand, annual.overallAverage);
                  return (
                    <td
                      style={
                        band.key
                          ? { backgroundColor: NURSERY_BAND_HEX[band.color], color: '#fff', fontWeight: 700 }
                          : { color: '#6b7280' }
                      }
                    >
                      {band.key ? band.label : 'Not assessed'}
                    </td>
                  );
                })()}
              </tr>
            </tbody>
          </table>
        ) : (
          <table className="report-table">
            <thead>
              <tr>
                <th style={{ width: '6%' }}>No</th>
                <th className="left" style={{ width: '62%' }}>SUBJECT</th>
                <th style={{ width: '32%' }}>PERFORMANCE</th>
              </tr>
            </thead>
            <tbody>
              {marks.length ? (
                marks.map((mark, index) => {
                  const band = resolveNurseryBand(mark.band, mark.percent);
                  return (
                    <tr key={mark.subjectId || mark.subject || index}>
                      <td>{index + 1}</td>
                      <td className="left subject-name">{mark.subject || '-'}</td>
                      <td
                        style={
                          band.key
                            ? { backgroundColor: NURSERY_BAND_HEX[band.color], color: '#fff', fontWeight: 700 }
                            : { color: '#6b7280' }
                        }
                        title={mark.reason ? reasonLabel(mark.reason) : undefined}
                      >
                        {band.key ? band.label : reasonLabel(mark.reason) || 'Not assessed'}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="3" className="empty">
                    No assessment scores recorded.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )
      ) : isAnnual ? (
        <table className="report-table report-annual-table">
          <thead>
            <tr>
              <th className="left" style={{ width: '40%' }}>Term</th>
              <th style={{ width: '20%' }}>Average</th>
              <th style={{ width: '20%' }}>Grade</th>
              <th style={{ width: '20%' }}>Position</th>
            </tr>
          </thead>
          <tbody>
            {annualTerms.length ? (
              annualTerms.map((term, index) => (
                <tr key={term.term || term.label || index}>
                  <td className="left subject-name">
                    {term.label || term.termLabel || termLabel(term.term) || term.term || '—'}
                  </td>
                  <td>{percent(term.average)}</td>
                  <td className="fw-bold">{dash(term.grade)}</td>
                  <td>{classPosition(term.position, term.outOf)}</td>
                </tr>
              ))
            ) : (
              <tr>
                <td colSpan="4" className="empty">
                  No term averages recorded for this academic year.
                </td>
              </tr>
            )}
            <tr className="report-overall-row">
              <td className="left subject-name">Overall</td>
              <td>{percent(annual.overallAverage)}</td>
              <td className="fw-bold">{dash(annual.overallGrade)}</td>
              <td>{classPosition(annual.overallPosition, annual.overallOutOf)}</td>
            </tr>
          </tbody>
        </table>
      ) : (
        <table className="report-table">
          <thead>
            <tr>
              <th style={{ width: '5%' }}>No</th>
              <th className="left" style={{ width: isMidterm ? '33%' : '28%' }}>SUBJECT</th>
              <th style={{ width: '8%' }}>MAX</th>
              <th style={{ width: isMidterm ? '14%' : '11%' }}>EU</th>
              {isMidterm ? null : <th style={{ width: '11%' }}>ET</th>}
              {isMidterm ? null : <th style={{ width: '11%' }}>TOT</th>}
              <th style={{ width: isMidterm ? '14%' : '10%' }}>GR</th>
              <th style={{ width: isMidterm ? '12%' : '11%' }}>Result</th>
            </tr>
          </thead>
          <tbody>
            {marks.length ? (
              marks.map((mark, index) => {
                const passed = mark.passed;
                const result =
                  passed === null || passed === undefined
                    ? reasonLabel(mark.reason) || '—'
                    : passed
                      ? 'PASS'
                      : 'FAIL';
                return (
                  <tr key={mark.subjectId || mark.subject || index}>
                    <td>{index + 1}</td>
                    <td className="left subject-name">{mark.subject || '—'}</td>
                    <td>{score(mark.expectedMark ?? 100)}</td>
                    <td>{score(isMidterm ? (mark.midtermScore ?? mark.caScore) : mark.caScore)}</td>
                    {isMidterm ? null : <td>{score(mark.examScore)}</td>}
                    {isMidterm ? null : <td className="fw-bold">{score(mark.total)}</td>}
                    <td className="fw-bold">{dash(mark.grade)}</td>
                    <td style={{ fontWeight: 700 }} title={mark.reason ? reasonLabel(mark.reason) : undefined}>{result}</td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={isMidterm ? 6 : 7} className="empty">
                  No assessment scores recorded.
                </td>
              </tr>
            )}
            {marks.length ? (
              <tr className="report-overall-row">
                <td className="left subject-name" colSpan="2">TOTAL</td>
                <td className="fw-bold">{score(summary.expectedTotalMarks)}</td>
                <td className="fw-bold">{isMidterm ? score(summary.totalMarks) : '-'}</td>
                {isMidterm ? null : <td className="fw-bold">-</td>}
                {isMidterm ? null : <td className="fw-bold">{score(summary.totalMarks)}</td>}
                <td className="fw-bold">{dash(summary.grade)}</td>
                <td className="fw-bold">{(() => {
                  const graded = marks.filter((m) => m.passed !== null && m.passed !== undefined);
                  if (!graded.length) return '—';
                  return graded.every((m) => m.passed) ? 'PASS' : 'FAIL';
                })()}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      )}

      {!bandOnly && !isAnnual ? (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            border: '1px solid #111',
            borderTop: 0,
            textAlign: 'center'
          }}
        >
          {[
            ['Average', percent(summary.average)],
            ['Position', classPosition(summary.position, summary.outOf)],
            [
              'Total marks',
              summary.totalMarks === null || summary.totalMarks === undefined
                ? '—'
                : `${score(summary.totalMarks)} / ${score(summary.expectedTotalMarks)}`
            ]
          ].map(([label, value], index) => (
            <div
              key={label}
              style={{
                padding: '5px 6px',
                borderLeft: index === 0 ? 'none' : '1px solid #111'
              }}
            >
              <div style={{ fontSize: 9, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
              <div style={{ fontWeight: 700, fontSize: 13 }}>{value}</div>
            </div>
          ))}
        </div>
      ) : null}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          border: '1px solid #111',
          borderTop: 0,
          padding: '5px 8px',
          fontSize: 11
        }}
      >
        <span style={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: 0.4 }}>Conduct</span>
        <span style={{ fontWeight: 700, fontSize: 13 }}>{score(report.conductScore ?? 40)} / 40</span>
      </div>

      <div style={{ marginTop: 10, marginBottom: 6 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10.5, tableLayout: 'fixed' }}>
          <thead>
            <tr>
              {[
                'Class Teacher',
                ...(!isAnnual ? ['Parent / Guardian'] : []),
                'Head Teacher'
              ].map((label) => (
                <th
                  key={label}
                  style={{
                    border: '1px solid #111',
                    padding: '6px 8px',
                    textAlign: 'left',
                    fontSize: 9.5,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: 0.3,
                    background: '#f5f5f5'
                  }}
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{ border: '1px solid #111', padding: '7px 8px', verticalAlign: 'top', height: 34 }}>
                <span style={{ color: '#555' }}>Name: </span>
                <span style={{ fontWeight: 600 }}>{report.classTeacherName || '—'}</span>
              </td>
              {!isAnnual ? (
                <td style={{ border: '1px solid #111', padding: '7px 8px', verticalAlign: 'top', height: 34, color: '#555' }}>
                  Name: ____________________
                </td>
              ) : null}
              <td style={{ border: '1px solid #111', padding: '7px 8px', verticalAlign: 'top', height: 34 }}>
                <span style={{ color: '#555' }}>Name: </span>
                <span style={{ fontWeight: 600 }}>{school.headTeacherName || '—'}</span>
              </td>
            </tr>
            <tr>
              <td style={{ border: '1px solid #111', padding: '7px 8px', verticalAlign: 'top', height: 38 }}>
                <span style={{ color: '#555', fontWeight: 600 }}>Comment: </span>
                <span>{report.teacherComment || '—'}</span>
              </td>
              {!isAnnual ? (
                <td style={{ border: '1px solid #111', padding: '7px 8px', verticalAlign: 'top', height: 38, color: '#555' }}>
                  <span style={{ fontWeight: 600 }}>Comment: </span>
                  <span>________________________</span>
                </td>
              ) : null}
              <td style={{ border: '1px solid #111', padding: '7px 8px', verticalAlign: 'top', height: 38 }}>
                {!isAnnual ? (
                  <span style={{ fontWeight: 700, color: '#111' }}>Verified by Headteacher</span>
                ) : (
                  <>
                    <span style={{ color: '#555', fontWeight: 600 }}>Comment: </span>
                    <span>{report.headComment || '—'}</span>
                  </>
                )}
              </td>
            </tr>
            <tr>
              <td style={{ border: '1px solid #111', padding: '10px 8px 6px', verticalAlign: 'bottom', height: 34 }}>
                <div style={{ borderTop: '1px solid #777', paddingTop: 3, fontSize: 9, color: '#555' }}>Signature</div>
              </td>
              {!isAnnual ? (
                <td style={{ border: '1px solid #111', padding: '10px 8px 6px', verticalAlign: 'bottom', height: 34 }}>
                  <div style={{ borderTop: '1px solid #777', paddingTop: 3, fontSize: 9, color: '#555' }}>Signature</div>
                </td>
              ) : null}
              <td style={{ border: '1px solid #111', padding: '10px 8px 6px', verticalAlign: 'bottom', height: 34 }}>
                {!isAnnual ? (
                  <div style={{ fontSize: 9, color: '#666', fontStyle: 'italic' }}>No signature required</div>
                ) : (
                  <div style={{ borderTop: '1px solid #777', paddingTop: 3, fontSize: 9, color: '#555' }}>Signature &amp; Stamp</div>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="report-foot" style={{ flexDirection: 'column', gap: 2, alignItems: 'center' }}>
        {bandOnly ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 18 }}>
            {[
              ['Excellent', 'green'],
              ['Very Good', 'orange'],
              ['Good', 'red']
            ].map(([label, color]) => (
              <span key={label} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span
                  style={{
                    display: 'inline-block',
                    width: 10,
                    height: 10,
                    borderRadius: 2,
                    backgroundColor: NURSERY_BAND_HEX[color]
                  }}
                />
                {label}
              </span>
            ))}
          </span>
        ) : (
          <span>EU: End of Unit Assessment (Coursework) | ET: End of Term Assessment (Exam) | TOT: Total | GR: Letter grade | MAX: Maximum</span>
        )}
        <span>Generated {new Date().toISOString().slice(0, 16).replace('T', ' ')}</span>
      </div>
    </div>
  );
}
