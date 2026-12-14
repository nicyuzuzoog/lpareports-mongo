export const LEVEL_LABELS = {
  NURSERY: 'Nursery',
  LOWER_PRIMARY: 'Lower Primary',
  UPPER_PRIMARY: 'Upper Primary'
};

export const TERM_LABELS = {
  TERM1: 'Term I',
  TERM2: 'Term II',
  TERM3: 'Term III',
  ANNUAL: 'Annual'
};

/** Report card types. ANNUAL cards use term 'ANNUAL'. */
export const REPORT_TYPES = {
  MIDTERM: 'MIDTERM',
  TERM: 'TERM',
  ANNUAL: 'ANNUAL'
};

export const REPORT_TYPE_LABELS = {
  MIDTERM: 'Mid-Term Test',
  TERM: 'Term',
  ANNUAL: 'Annual'
};

export const ROLE_LABELS = {
  SUPER_ADMIN: 'Super Admin',
  DOS: 'Dean of Studies',
  HEAD_TEACHER: 'Head Teacher',
  TEACHER: 'Teacher'
};

// Rwanda Ministry of Education / NESA primary grading bands (effective 2022).
// Higher grade values are better: maximum aggregate is 6 x number of subjects.
const RWANDA_PRIMARY_SCALE = [
  { min: 70, max: 100, grade: 'A', remark: 'Excellent', points: 6 },
  { min: 65, max: 69, grade: 'B', remark: 'Very Good', points: 5 },
  { min: 60, max: 64, grade: 'C', remark: 'Good', points: 4 },
  { min: 50, max: 59, grade: 'D', remark: 'Satisfactory', points: 3 },
  { min: 40, max: 49, grade: 'E', remark: 'Adequate', points: 2 },
  { min: 20, max: 39, grade: 'S', remark: 'Fair', points: 1 },
  { min: 0, max: 19, grade: 'F', remark: 'Fail', points: 0 }
];

export const DEFAULT_GRADING_SCALES = {
  NURSERY: RWANDA_PRIMARY_SCALE,
  LOWER_PRIMARY: RWANDA_PRIMARY_SCALE,
  UPPER_PRIMARY: RWANDA_PRIMARY_SCALE
};

export const CAMPUSES = {
  MAIN: { id: 'MAIN', name: 'LIGHT PEACE ACADEMY', short: 'M', location: 'Gisozi, Kigali, Rwanda' },
  RULINDO: { id: 'RULINDO', name: 'LIGHT PEACE ACADEMY RULINDO', short: 'R', location: 'Rulindo, Rwanda' }
};

const CAMPUS_CONTACT = {
  MAIN: {
    schoolMotto: 'excellent working for success',
    schoolPhone: '+250 788 300 100',
    schoolEmail: 'info@peacelight.com',
    headTeacherName: 'Mr. Nkurunziza Emmanuel',
    dosName: 'Ms. Mukamana Grace'
  },
  RULINDO: {
    schoolMotto: 'excellent working for success',
    schoolPhone: '+250 788 300 200',
    schoolEmail: 'info@peacelight.com',
    headTeacherName: 'Mr. Habimana Jean',
    dosName: 'Ms. Uwimana Claudine'
  }
};

export function defaultSettingsFor(campusId = 'MAIN') {
  const campus = CAMPUSES[campusId] || CAMPUSES.MAIN;
  const contact = CAMPUS_CONTACT[campus.id] || CAMPUS_CONTACT.MAIN;

  return {
    schoolName: campus.name,
    schoolMotto: contact.schoolMotto,
    schoolAddress: campus.location,
    district: '',
    schoolCode: '',
    schoolPhone: contact.schoolPhone,
    schoolEmail: contact.schoolEmail,
    headTeacherName: contact.headTeacherName,
    dosName: contact.dosName,
    passMark: 50,
    lowPerformanceThreshold: 40,
    lowPerformanceMinSubjects: 2,
    courseworkWeight: 40,
    examWeight: 60,
    gradingScales: DEFAULT_GRADING_SCALES,
    termStatus: {}
  };
}

// Backwards-compatible alias for callers that still expect a single default object.
export const DEFAULT_SETTINGS = defaultSettingsFor('MAIN');

export function clampScore(value, max = 100) {
  if (value === null || value === undefined || value === '') return null;
  const score = Number(value);
  if (Number.isNaN(score)) return null;
  const upper = Number(max) > 0 ? Number(max) : 100;
  return Math.min(upper, Math.max(0, Math.round(score * 10) / 10));
}

export function scalesFor(settings, level) {
  const scales = settings?.gradingScales || DEFAULT_GRADING_SCALES;
  return scales[level] || DEFAULT_GRADING_SCALES[level] || DEFAULT_GRADING_SCALES.LOWER_PRIMARY;
}

export function gradeFor(score, level, settings) {
  if (score === null || score === undefined || Number.isNaN(Number(score))) {
    return { grade: '-', remark: 'Not assessed', points: null };
  }
  const rounded = Math.round(Number(score));
  const scale = scalesFor(settings, level);
  const match = scale.find((item) => rounded >= item.min && rounded <= item.max);
  return match
    ? { grade: match.grade, remark: match.remark, points: match.points ?? null }
    : { grade: '-', remark: 'Not assessed', points: null };
}

function usesCustomMaxes(caMax, examMax) {
  return Number(caMax) !== 100 || Number(examMax) !== 100;
}

/**
 * Maximum marks to show for a subject total. Subjects with custom CA/Exam
 * maxes accumulate raw marks, so their max is caMax + examMax. Legacy 100/100
 * subjects keep the weighted total, which is already out of 100.
 */
export function expectedTotalFor(caMax = 100, examMax = 100) {
  const caLimit = Number(caMax) > 0 ? Number(caMax) : 100;
  const examLimit = Number(examMax) > 0 ? Number(examMax) : 100;
  return usesCustomMaxes(caLimit, examLimit) ? caLimit + examLimit : 100;
}

export function computeTotal(caScore, examScore, settings, caMax = 100, examMax = 100) {
  const caLimit = Number(caMax) > 0 ? Number(caMax) : 100;
  const examLimit = Number(examMax) > 0 ? Number(examMax) : 100;
  const ca = clampScore(caScore, caLimit);
  const exam = clampScore(examScore, examLimit);
  if (ca === null && exam === null) return null;

  if (usesCustomMaxes(caLimit, examLimit)) {
    return Math.round(((ca ?? 0) + (exam ?? 0)) * 10) / 10;
  }

  const caWeight = Number(settings?.courseworkWeight ?? 40);
  const examWeight = Number(settings?.examWeight ?? 60);
  const weightSum = caWeight + examWeight || 100;
  const caPart = ca === null ? 0 : (ca * caWeight) / weightSum;
  const examPart = exam === null ? 0 : (exam * examWeight) / weightSum;
  return Math.round((caPart + examPart) * 10) / 10;
}

export function scorePercent(total, caMax = 100, examMax = 100, settings) {
  if (total === null || total === undefined || Number.isNaN(Number(total))) return null;
  const caLimit = Number(caMax) > 0 ? Number(caMax) : 100;
  const examLimit = Number(examMax) > 0 ? Number(examMax) : 100;
  if (usesCustomMaxes(caLimit, examLimit)) {
    const denom = caLimit + examLimit || 100;
    return Math.round((Number(total) / denom) * 1000) / 10;
  }
  // Legacy 100/100: total is already a weighted percentage.
  return Math.round(Number(total) * 10) / 10;
}

/**
 * Raw CA/exam maximums for a subject at a specific class level. Subjects can
 * override max marks per level (e.g. Lower Primary 100/100 but Upper Primary
 * 80/80); `caMax`/`examMax` remain the fallback for older records.
 */
export function subjectMaxesForLevel(subject, level = 'LOWER_PRIMARY', fallback = 100) {
  const entry = subject?.levelMaxes?.[level] || {};
  const caMax = Number(entry.caMax) > 0
    ? Number(entry.caMax)
    : (Number(subject?.caMax) > 0 ? Number(subject.caMax) : fallback);
  const examMax = Number(entry.examMax) > 0
    ? Number(entry.examMax)
    : (Number(subject?.examMax) > 0 ? Number(subject.examMax) : fallback);
  return { caMax, examMax };
}

export function competencyFor(score) {
  if (score === null || score === undefined) return null;
  if (score >= 70) return 'Exceeds expectations';
  if (score >= 60) return 'Meets expectations';
  if (score >= 50) return 'Approaching expectations';
  return 'Needs support';
}

/**
 * Only N1 prints colour bands instead of numeric marks. N2 and N3 are still
 * pre-primary classes, but their reports show marks, average and position like
 * the other classes.
 */
export function isNurseryBandOnly(level, className) {
  if (level !== 'NURSERY') return false;
  const normalized = String(className || '').replace(/\s+/g, '').toUpperCase();
  return normalized === 'N1' || normalized === 'NURSERY1' || normalized === 'BABY';
}

/**
 * Pre-primary / Nursery reports do not show numeric marks or positions.
 * Entered scores are converted into three colour bands:
 * green = Excellent, orange = Very Good, red = Good.
 */
export const NURSERY_BAND_META = {
  EXCELLENT: { key: 'EXCELLENT', label: 'Excellent', color: 'green', hex: '#1e8e3e' },
  VERY_GOOD: { key: 'VERY_GOOD', label: 'Very Good', color: 'orange', hex: '#e08e0b' },
  GOOD: { key: 'GOOD', label: 'Good', color: 'red', hex: '#c8102e' }
};

export function nurseryBandFor(percent) {
  if (percent === null || percent === undefined || percent === '' || Number.isNaN(Number(percent))) {
    return { key: null, label: 'Not assessed', color: 'muted', hex: '#6b7280' };
  }
  const value = Number(percent);
  if (value >= 70) return { ...NURSERY_BAND_META.EXCELLENT };
  if (value >= 65) return { ...NURSERY_BAND_META.VERY_GOOD };
  return { ...NURSERY_BAND_META.GOOD };
}

export function averageOf(values) {
  const numbers = values.map(Number).filter((n) => !Number.isNaN(n));
  if (!numbers.length) return null;
  const sum = numbers.reduce((acc, n) => acc + n, 0);
  return Math.round((sum / numbers.length) * 10) / 10;
}

export function ordinal(position) {
  if (!position) return '-';
  const suffix = position % 100 >= 11 && position % 100 <= 13
    ? 'th'
    : { 1: 'st', 2: 'nd', 3: 'rd' }[position % 10] || 'th';
  return `${position}${suffix}`;
}

export function termLabel(term) {
  return TERM_LABELS[term] || term;
}

export function reportTypeLabel(type) {
  return REPORT_TYPE_LABELS[type] || type;
}

/**
 * The score used for summaries/ranking on a given report type.
 * Mid-term test reports use the separately stored midtermScore; every other
 * type uses the weighted `total` (coursework + exam only).
 */
export function effectiveScoreFor(mark, type = 'TERM') {
  if (type === REPORT_TYPES.MIDTERM) {
    const value = mark?.midtermScore;
    return value === null || value === undefined || value === '' ? null : Number(value);
  }
  const value = mark?.total;
  return value === null || value === undefined || value === '' ? null : Number(value);
}

export function assessmentCompetency(level, score, provided) {
  if (provided && String(provided).trim()) return String(provided).trim();
  if (level === 'UPPER_PRIMARY') return null;
  return competencyFor(score);
}
