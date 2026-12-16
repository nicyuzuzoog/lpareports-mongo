import { prisma } from '../lib/db.js';
import {
  CAMPUSES,
  averageOf,
  effectiveScoreFor,
  gradeFor,
  isNurseryBandOnly,
  nurseryBandFor,
  ordinal,
  reportTypeLabel,
  scorePercent,
  subjectMaxesForLevel,
  expectedTotalFor,
  termLabel
} from '../lib/grading.js';

const TERMS = ['TERM1', 'TERM2', 'TERM3'];

/**
 * Marks whose subject is offered at the card's class level. Older cards can
 * still hold marks for a subject that has since moved to another level; those
 * rows used to leak into reports as blank lines (e.g. an upper-primary subject
 * on a P.3 card). Subjects without levels (legacy records) are always kept.
 */
function marksForLevel(marks, level) {
  if (!level) return marks || [];
  return (marks || []).filter((mark) => {
    const levels = mark?.subject?.levels;
    return !Array.isArray(levels) || levels.length === 0 || levels.includes(level);
  });
}

/** Marks that actually have a score for the requested report type. */
function assessedMarks(marks, type) {
  return (marks || [])
    .map((mark) => ({ mark, score: effectiveScoreFor(mark, type) }))
    .filter((entry) => entry.score !== null && !Number.isNaN(entry.score));
}

/**
 * Summary for one card. MIDTERM reports rank/average on midtermScore; all
 * other types use `total` (coursework + exam weights only, never midterm).
 */
function markPercent(mark, type = 'TERM', level = 'LOWER_PRIMARY') {
  if (type === 'MIDTERM') {
    const value = mark?.midtermScore;
    return value === null || value === undefined || value === '' ? null : Number(value);
  }
  const { caMax, examMax } = subjectMaxesForLevel(mark?.subject, level);
  return scorePercent(totalForMark(mark, type, level), caMax, examMax);
}

/**
 * Score used in reports. Subjects with custom CA/Exam maxes accumulate raw
 * marks, so they are rebuilt from caScore + examScore. This keeps old marks
 * consistent after a subject's max marks are changed. Legacy 100/100 subjects
 * keep the stored weighted total.
 */
function totalForMark(mark, type = 'TERM', level = 'LOWER_PRIMARY') {
  if (type === 'MIDTERM') return effectiveScoreFor(mark, type);
  const { caMax, examMax } = subjectMaxesForLevel(mark?.subject, level);
  if (Number(caMax) === 100 && Number(examMax) === 100) {
    return effectiveScoreFor(mark, type);
  }
  const toNumber = (value) =>
    value === null || value === undefined || value === '' ? null : Number(value);
  const ca = toNumber(mark?.caScore);
  const exam = toNumber(mark?.examScore);
  if (ca === null && exam === null) return null;
  return Math.round(((ca ?? 0) + (exam ?? 0)) * 10) / 10;
}

export function summariseMarks(marks, level, settings, type = 'TERM') {
  const assessed = marksForLevel(marks, level)
    .map((mark) => {
      const raw = totalForMark(mark, type, level);
      const pct = markPercent(mark, type, level);
      const { caMax, examMax } = subjectMaxesForLevel(mark?.subject, level);
      const max = type === 'MIDTERM' ? 100 : expectedTotalFor(caMax, examMax);
      return { mark, raw, pct, max };
    })
    .filter((entry) => entry.raw !== null && !Number.isNaN(entry.raw));

  const totalMarks = Math.round(assessed.reduce((acc, entry) => acc + Number(entry.raw || 0), 0) * 10) / 10;
  const expectedTotalMarks = Math.round(assessed.reduce((acc, entry) => acc + Number(entry.max || 0), 0) * 10) / 10;
  const average = expectedTotalMarks > 0
    ? Math.round((totalMarks / expectedTotalMarks) * 1000) / 10
    : null;
  const gradeInfo = gradeFor(average, level, settings);
  const percents = assessed.map((entry) => entry.pct).filter((v) => v !== null);
  const points = percents
    .map((score) => gradeFor(score, level, settings).points)
    .filter((point) => point !== null && point !== undefined);
  const aggregate = points.length ? points.reduce((a, b) => a + b, 0) : null;

  const passMark = Number(settings?.passMark ?? 50);
  const passedSubjects = percents.filter((score) => Number(score) >= passMark).length;
  const failedSubjects = percents.filter((score) => Number(score) < passMark).length;
  const passPercentage =
    assessed.length > 0 ? Math.round((passedSubjects / assessed.length) * 1000) / 10 : null;

  return {
    subjectsAssessed: assessed.length,
    expectedTotalMarks,
    totalMarks,
    average,
    grade: gradeInfo.grade,
    remark: gradeInfo.remark,
    band: level === 'NURSERY' ? nurseryBandFor(average) : null,
    aggregate,
    passMark,
    passedSubjects,
    failedSubjects,
    passPercentage
  };
}

export function markRows(report, settings, type = 'TERM') {
  const level = report.class?.level || 'LOWER_PRIMARY';
  const passMark = Number(settings?.passMark ?? 50);
  return marksForLevel(report.marks, level)
    .sort((a, b) => {
      // Core subjects first; legacy subjects without the flag are core.
      const coreA = a.subject?.isCore === false ? 1 : 0;
      const coreB = b.subject?.isCore === false ? 1 : 0;
      return (
        coreA - coreB ||
        (a.subject?.position ?? 0) - (b.subject?.position ?? 0) ||
        String(a.subject?.name || '').localeCompare(String(b.subject?.name || ''))
      );
    })
    .map((mark, index) => {
      const raw = totalForMark(mark, type, level);
      const pct = markPercent(mark, type, level);
      const gradeInfo = gradeFor(pct, level, settings);
      const passed = pct === null ? null : Number(pct) >= passMark;
      const { caMax, examMax } = subjectMaxesForLevel(mark.subject, level);
      const expectedMark = type === 'MIDTERM' ? 100 : expectedTotalFor(caMax, examMax);
      return {
        number: index + 1,
        subject: mark.subject?.name || 'Subject',
        subjectId: mark.subjectId,
        caMax,
        examMax,
        expectedMark,
        caScore: mark.caScore ?? null,
        midtermScore: mark.midtermScore ?? null,
        examScore: mark.examScore ?? null,
        total: raw ?? null,
        percent: pct,
        grade: gradeInfo.grade,
        remark: gradeInfo.remark,
        band: level === 'NURSERY' ? nurseryBandFor(pct) : null,
        reason: mark.reason ?? null,
        points: gradeInfo.points,
        passed
      };
    });
}

function rankRows(rows) {
  return rows
    .filter((entry) => entry.average !== null && entry.subjectsAssessed !== 0)
    .sort(
      (a, b) =>
        b.average - a.average ||
        b.totalMarks - a.totalMarks ||
        String(a.code).localeCompare(String(b.code))
    );
}

/**
 * Rank cards that were already loaded with their marks. Reports and dashboard
 * use this instead of calling positionsFor per group, which re-read the same
 * cards and marks from Atlas over and over.
 */
export function rankCards(cards, settings, type = 'TERM') {
  const rows = cards.map((card) => {
    const level = card.class?.level || 'LOWER_PRIMARY';
    const summary = summariseMarks(card.marks || [], level, settings, type);
    return {
      id: card.id,
      average: summary.average,
      totalMarks: summary.totalMarks,
      subjectsAssessed: summary.subjectsAssessed,
      code: card.student?.code || ''
    };
  });
  const ranked = rankRows(rows);
  const positions = new Map();
  ranked.forEach((entry, index) => positions.set(entry.id, index + 1));
  return { positions, outOf: ranked.length };
}

/**
 * Strict class ranking for one campus/class/term/year/report type.
 * Positions are 1,2,3...N (no shared ranks): average descending, then total
 * marks descending, then student code ascending. Cards with no assessed mark
 * are excluded entirely. ANNUAL cards are ranked from their three TERM cards.
 */
export async function positionsFor(campusId, classId, term, year, settings, type = 'TERM') {
  const campusKey = campusId || 'MAIN';
  if (type === 'ANNUAL') {
    const annual = await annualRanking(campusKey, classId, year, settings);
    return { positions: annual.positions, outOf: annual.outOf };
  }

  const cards = await prisma.reportCard.findMany({
    // Type is filtered below so legacy cards without a type still rank as TERM.
    where: { campusId: campusKey, classId, term, year },
    include: {
      marks: { include: { subject: true } },
      class: true,
      student: { select: { id: true, code: true } }
    }
  });

  const ranked = rankRows(
    cards
      .filter((card) => !card.type || card.type === type)
      .map((card) => {
        const summary = summariseMarks(card.marks, card.class?.level || 'LOWER_PRIMARY', settings, type);
        return {
          id: card.id,
          average: summary.average,
          totalMarks: summary.totalMarks,
          subjectsAssessed: summary.subjectsAssessed,
          code: card.student?.code || ''
        };
      })
  );

  const positions = new Map();
  ranked.forEach((entry, index) => positions.set(entry.id, index + 1));
  return { positions, outOf: ranked.length };
}

/** Term-by-term data plus the class ranking of ANNUAL cards. */
async function annualRanking(campusId, classId, year, settings) {
  const [cards, termCards] = await Promise.all([
    prisma.reportCard.findMany({
      where: { campusId, classId, year, type: 'ANNUAL' },
      include: { class: true, student: { select: { id: true, code: true } } }
    }),
    prisma.reportCard.findMany({
      where: { campusId, classId, year, term: { in: TERMS } },
      include: { marks: { include: { subject: true } }, class: true }
    })
  ]);

  const termCardsForRanking = termCards.filter((card) => !card.type || card.type === 'TERM');
  const termsByStudent = new Map();
  for (const card of termCardsForRanking) {
    if (!termsByStudent.has(card.studentId)) termsByStudent.set(card.studentId, []);
    termsByStudent.get(card.studentId).push(card);
  }

  const rows = cards.map((card) => {
    const level = card.class?.level || 'LOWER_PRIMARY';
    const cardsByTerm = new Map((termsByStudent.get(card.studentId) || []).map((item) => [item.term, item]));
    const terms = TERMS.map((term) => {
      const termCard = cardsByTerm.get(term);
      const summary = termCard ? summariseMarks(termCard.marks, level, settings, 'TERM') : null;
      return {
        term,
        label: termLabel(term),
        average: summary?.average ?? null,
        grade: summary?.grade ?? '-',
        remark: summary?.remark ?? null,
        band: level === 'NURSERY' ? nurseryBandFor(summary?.average ?? null) : null,
        position: null,
        outOf: null
      };
    });
    const values = terms.map((item) => item.average).filter((value) => value !== null);
    const overallAverage = averageOf(values);
    return {
      id: card.id,
      studentId: card.studentId,
      code: card.student?.code || '',
      level,
      terms,
      overallAverage,
      overallGrade: gradeFor(overallAverage, level, settings).grade,
      overallBand: level === 'NURSERY' ? nurseryBandFor(overallAverage) : null,
      subjectsAssessed: values.length,
      totalMarks: Math.round(values.reduce((acc, value) => acc + Number(value || 0), 0) * 10) / 10
    };
  });

  const ranked = rankRows(rows);
  const positions = new Map();
  ranked.forEach((entry, index) => {
    positions.set(entry.id, index + 1);
  });

  // Term positions are asked for separately by buildReportPayload so that the
  // annual block can include each term's rank without extra round-trips.
  return {
    positions,
    outOf: ranked.length,
    rows,
    cards
  };
}

export async function annualDataFor(campusId, classId, year, settings, studentId, level) {
  const ranking = await annualRanking(campusId, classId, year, settings);
  let row = ranking.rows.find((item) => item.studentId === studentId);

  if (!row) {
    // No ANNUAL card was included in the ranking (e.g. unranked card) - build
    // the same term data directly from this student's TERM cards.
    const termCards = await prisma.reportCard.findMany({
      where: { campusId, classId, year, term: { in: TERMS }, studentId },
      include: { marks: { include: { subject: true } } }
    });
    const byTerm = new Map(
      termCards.filter((card) => !card.type || card.type === 'TERM').map((card) => [card.term, card])
    );
    const terms = TERMS.map((term) => {
      const card = byTerm.get(term);
      const summary = card ? summariseMarks(card.marks, level, settings, 'TERM') : null;
      return {
        term,
        label: termLabel(term),
        average: summary?.average ?? null,
        grade: summary?.grade ?? '-',
        remark: summary?.remark ?? null,
        band: level === 'NURSERY' ? nurseryBandFor(summary?.average ?? null) : null,
        position: null,
        outOf: null
      };
    });
    const values = terms.map((item) => item.average).filter((value) => value !== null);
    row = {
      terms,
      overallAverage: averageOf(values),
      overallGrade: gradeFor(averageOf(values), level, settings).grade,
      overallBand: level === 'NURSERY' ? nurseryBandFor(averageOf(values)) : null,
      subjectsAssessed: values.length
    };
  }

  // Fill each term's position/outOf from the corresponding TERM ranking.
  const terms = await Promise.all(
    row.terms.map(async (term) => {
      if (term.average === null) return term;
      const ranked = await positionsFor(campusId, classId, term.term, year, settings, 'TERM');
      const termCards = await prisma.reportCard.findMany({
        where: { campusId, classId, year, term: term.term, studentId },
        select: { id: true, type: true }
      });
      const termCard = termCards.find((card) => !card.type || card.type === 'TERM');
      return {
        ...term,
        position: termCard ? ranked.positions.get(termCard.id) || null : null,
        outOf: ranked.outOf
      };
    })
  );

  return {
    terms,
    overallAverage: row.overallAverage,
    overallGrade: row.overallGrade,
    overallBand: row.overallBand || (level === 'NURSERY' ? nurseryBandFor(row.overallAverage) : null),
    overallPosition: ranking.positions.get(row.id) || null,
    overallOutOf: ranking.outOf
  };
}

/** Stripped, print-ready payload. No comments, audit names or grading config. */
export async function buildReportPayload(reportId, settings) {
  const report = await prisma.reportCard.findUnique({
    where: { id: reportId },
    include: {
      student: { include: { class: true } },
      class: { include: { classTeacher: { select: { id: true, name: true } } } },
      marks: { include: { subject: true, teacher: { select: { id: true, name: true } } } }
    }
  });
  if (!report) return null;

  const campus = CAMPUSES[report.campusId] || CAMPUSES.MAIN;
  const campusId = report.campusId || campus.id;
  // The campus settings hold the printable school name (for example
  // "LIGHT PEACE ACADEMY" and "LIGHT PEACE ACADEMY RULINDO").
  const schoolName = settings?.schoolName || campus.name;
  const level = report.class?.level || 'LOWER_PRIMARY';
  const type = report.type || 'TERM';
  const marks = markRows(report, settings, type);
  // Prefer the live student record so corrected names appear on existing reports.
  const liveName = [report.student?.firstName, report.student?.otherNames, report.student?.lastName]
    .filter(Boolean)
    .join(' ');
  const fullName = liveName || report.studentName || '';

  let summary;
  let annual = null;
  let ranking;

  if (type === 'ANNUAL') {
    annual = await annualDataFor(campusId, report.classId, report.year, settings, report.studentId, level);
    summary = {
      subjectsAssessed: annual.terms.filter((term) => term.average !== null).length,
      expectedTotalMarks: null,
      totalMarks: null,
      average: annual.overallAverage,
      grade: annual.overallGrade,
      remark: gradeFor(annual.overallAverage, level, settings).remark,
      band: level === 'NURSERY' ? (annual.overallBand || nurseryBandFor(annual.overallAverage)) : null,
      aggregate: null,
      passMark: Number(settings?.passMark ?? 50),
      passedSubjects: null,
      failedSubjects: null,
      passPercentage: null,
      position: annual.overallPosition,
      positionLabel: ordinal(annual.overallPosition),
      outOf: annual.overallOutOf
    };
    ranking = { positions: new Map(), outOf: annual.overallOutOf };
  } else {
    const computed = summariseMarks(report.marks, level, settings, type);
    ranking = await positionsFor(campusId, report.classId, report.term, report.year, settings, type);
    const position = ranking.positions.get(report.id) || null;
    summary = {
      subjectsAssessed: computed.subjectsAssessed,
      expectedTotalMarks: computed.expectedTotalMarks,
      totalMarks: computed.totalMarks,
      average: computed.average,
      grade: computed.grade,
      remark: computed.remark,
      band: level === 'NURSERY' ? computed.band : null,
      aggregate: computed.aggregate,
      passMark: computed.passMark,
      passedSubjects: computed.passedSubjects,
      failedSubjects: computed.failedSubjects,
      passPercentage: computed.passPercentage,
      position,
      positionLabel: ordinal(position),
      outOf: ranking.outOf
    };
  }

  return {
    id: report.id,
    term: report.term,
    termLabel: termLabel(report.term),
    year: report.year,
    type,
    typeLabel: reportTypeLabel(type),
    status: report.status,
    className: report.class?.name || '',
    classTeacherName: report.class?.classTeacher?.name || null,
    level,
    bandOnly: isNurseryBandOnly(level, report.class?.name),
    campusId,
    student: {
      name: fullName,
      fullName,
      code: report.student?.code || '',
      className: report.class?.name || '',
      gender: report.student?.gender || null
    },
    // Default conduct is 40/40 when class teacher has not entered it.
    conductScore: report.conductScore ?? 40,
    marks,
    summary,
    ...(annual ? { annual } : {}),
    school: {
      name: schoolName,
      campusId: campus.id,
      campusName: schoolName,
      campusShort: campus.short,
      campusLocation: campus.location,
      motto: settings.schoolMotto,
      address: settings.schoolAddress || campus.location,
      district: settings.district || '',
      schoolCode: settings.schoolCode || '',
      phone: settings.schoolPhone,
      email: settings.schoolEmail,
      headTeacherName: settings.headTeacherName,
      dosName: settings.dosName
    }
  };
}

export async function getStudentReportCards(studentId) {
  return prisma.reportCard.findMany({
    where: { studentId },
    include: {
      class: true,
      marks: { include: { subject: true } }
    },
    orderBy: [{ year: 'desc' }, { term: 'desc' }]
  });
}
