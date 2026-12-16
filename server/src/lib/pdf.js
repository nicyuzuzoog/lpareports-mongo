import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { nurseryBandFor } from './grading.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOGO_PATH = path.resolve(__dirname, '../assets/logo.jpeg');

const COLORS = {
  navy: '#1b2430',
  green: '#1b2430',
  ink: '#111111',
  muted: '#4a4a4a',
  line: '#111111',
  light: '#e5e5e5',
  white: '#ffffff',
  amber: '#4a4a4a',
  rwandaYellow: '#f7d117',
  rwandaGreen: '#006600',
  rwandaRed: '#c8102e'
};

const LOW_TEXT = '#b42318';
const LOW_BG = '#fdecea';
const LOW_GRADES = new Set(['E', 'S', 'F']);

const PAGE = {
  width: 595.28,
  height: 841.89,
  margin: 40,
  contentWidth: 515.28
};

const LEVEL_TITLES = {
  NURSERY: 'Nursery',
  LOWER_PRIMARY: 'Lower Primary',
  UPPER_PRIMARY: 'Upper Primary'
};

const ROW_HEIGHT = 19;

/**
 * Report cards should not mix "144.2" with "131". Show at most one decimal
 * and drop a trailing .0, so EU/ET/TOT/TOTAL MARKS all use the same format.
 */
function formatScore(value) {
  if (value === null || value === undefined || value === '') return '-';
  const number = Number(value);
  if (Number.isNaN(number)) return String(value);
  const rounded = Math.round(number * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Pre-primary colour bands: green = Excellent, orange = Very Good, red = Good. */
const NURSERY_COLORS = {
  green: '#1e8e3e',
  orange: '#e08e0b',
  red: '#c8102e',
  muted: '#6b7280',
  reasonBg: '#f3f4f6'
};

/** Rwandan grade colours: A/B green, C/D normal, E/S/F warning. */
function gradeColor(grade) {
  if (grade === 'A' || grade === 'B') return COLORS.green;
  if (['E', 'S', 'F'].includes(grade)) return COLORS.amber;
  return COLORS.ink;
}

function band(doc, y, text, height = 20) {
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).fill(COLORS.navy);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.white)
    .text(text, PAGE.margin, y + 5.5, { width: PAGE.contentWidth, align: 'center', lineBreak: false });
  return y + height;
}

function drawSchoolHeader(doc, payload, settings) {
  const school = payload.school || {};
  const schoolName = school.campusName || school.name || settings?.schoolName || 'LIGHT PEACE ACADEMY';
  const address = school.address || school.campusLocation || '';
  const district = settings?.district || school.district || '';
  const schoolCode = settings?.schoolCode || school.schoolCode || '';
  const phone = school.phone || settings?.schoolPhone || '-';
  const email = school.email || settings?.schoolEmail || '-';
  let logoDrawn = false;

  // Start below the printable top margin. Starting at 28pt was being cut off
  // by printers and some PDF viewers.
  const top = PAGE.margin + 2;
  if (fs.existsSync(LOGO_PATH)) {
    try {
      doc.image(LOGO_PATH, PAGE.margin, top, { fit: [46, 46] });
      logoDrawn = true;
    } catch (error) {
      // Corrupt logo: fall back to a text-only header.
    }
  }

  const leftX = logoDrawn ? PAGE.margin + 56 : PAGE.margin;
  const leftWidth = PAGE.contentWidth - (logoDrawn ? 56 : 0);

  doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(8.4)
    .text('REPUBLIC OF RWANDA', leftX, top, { width: leftWidth, align: 'left' });
  doc.font('Helvetica').fontSize(7.6)
    .text('MINISTRY OF EDUCATION', leftX, top + 10, { width: leftWidth, align: 'left' });
  doc.text(`DISTRICT: ${district || '-'}`, leftX, top + 20, { width: leftWidth, align: 'left' });
  doc.font('Helvetica-Bold').fontSize(8.4)
    .text(`School: ${schoolName}`, leftX, top + 30, { width: leftWidth, align: 'left' });
  doc.font('Helvetica').fontSize(7.6)
    .text(`Address: ${address || '-'}`, leftX, top + 40, { width: leftWidth, align: 'left' });
  doc.text(`School Code: ${schoolCode || '-'}`, leftX, top + 50, { width: leftWidth, align: 'left' });
  doc.text(`E-mail: ${email}`, leftX, top + 60, { width: leftWidth, align: 'left' });
  doc.text(`Phone: ${phone}`, leftX, top + 70, { width: leftWidth, align: 'left' });

  // Center title box
  const boxY = top + 86;
  const boxH = 22;
  const boxW = 300;
  const boxX = PAGE.margin + (PAGE.contentWidth - boxW) / 2;
  const titleText = payload.level === 'NURSERY'
    ? 'STUDENT REPORT CARD: PRE-PRIMARY'
    : 'STUDENT REPORT CARD: PRIMARY';
  doc.rect(boxX, boxY, boxW, boxH).lineWidth(1.2).stroke(COLORS.ink);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.ink)
    .text(titleText, boxX, boxY + 6, { width: boxW, align: 'center', lineBreak: false });

  return boxY + boxH + 8;
}

function studentPanel(doc, payload, y) {
  const yearStart = payload.year || new Date().getFullYear();
  const yearLabel = `${yearStart}/${Number(yearStart) + 1}`;
  const level = payload.level || '';
  const sectionName = level === 'NURSERY' ? 'PRE-PRIMARY' : 'PRIMARY';
  const levelText = ['NURSERY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(level) ? sectionName : (level || sectionName);
  const conduct = payload.conductScore ?? 40;
  const conductText = `${formatScore(conduct)} / 40`;
  const rows = [
    ['Names:', payload.student?.fullName || payload.student?.name || '-', 'Academic Year:', yearLabel],
    [
      'Student Unique Identifier:',
      payload.student?.code || '-',
      'Level:',
      levelText
    ],
    ['Class:', payload.className || payload.student?.className || '-', 'Combination:', sectionName],
    ['Conduct:', conductText, 'Report:', payload.typeLabel || '-']
  ];

  const height = 80;
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).lineWidth(0.8).stroke(COLORS.ink);
  const colWidth = PAGE.contentWidth / 2;
  const valueOffset = 124;
  const valueWidth = colWidth - valueOffset - 6;

  rows.forEach((row, index) => {
    const rowY = y + 8 + index * 18;
    doc.font('Helvetica-Bold').fontSize(7.3).fillColor(COLORS.ink)
      .text(row[0], PAGE.margin + 6, rowY, { width: valueOffset - 12, lineBreak: false, ellipsis: true });
    doc.font('Helvetica').fontSize(8.3).fillColor(COLORS.ink)
      .text(String(row[1] || '-'), PAGE.margin + valueOffset, rowY, {
        width: valueWidth,
        lineBreak: false,
        ellipsis: true
      });
    doc.font('Helvetica-Bold').fontSize(7.3).fillColor(COLORS.ink)
      .text(row[2], PAGE.margin + colWidth + 6, rowY, { width: 100, lineBreak: false });
    doc.font('Helvetica').fontSize(8.3).fillColor(COLORS.ink)
      .text(String(row[3] || '-'), PAGE.margin + colWidth + valueOffset, rowY, {
        width: valueWidth,
        lineBreak: false,
        ellipsis: true
      });
  });
  return y + height;
}

function drawColumns(doc, columns, y, height = 20) {
  const xs = [];
  let cursor = PAGE.margin;
  columns.forEach((column) => {
    xs.push(cursor);
    cursor += column.width;
  });
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).fill(COLORS.navy);
  columns.forEach((column, index) => {
    doc.font('Helvetica-Bold').fontSize(7.8).fillColor(COLORS.white)
      .text(column.label, xs[index] + 3, y + 6.2, {
        width: column.width - 6,
        align: column.align || 'center',
        lineBreak: false
      });
  });
  return { xs, y: y + height };
}

function cell(doc, text, x, y, width, align, options = {}) {
  doc.font(options.font || 'Helvetica')
    .fontSize(options.size || 8.6)
    .fillColor(options.color || COLORS.ink)
    .text(String(text ?? '-'), x + 3, y + 5.2, {
      width: width - 6,
      align: align || 'center',
      lineBreak: false,
      ellipsis: true
    });
}

function drawHighlightedCell(doc, text, x, y, width, align, bg, color) {
  doc.rect(x + 1, y + 1, width - 2, ROW_HEIGHT - 2).fill(bg);
  cell(doc, text, x, y, width, align, {
    font: 'Helvetica-Bold',
    color: color || COLORS.ink
  });
}

function subjectTable(doc, payload, startY) {
  const isMidterm = payload.type === 'MIDTERM';
  const passMark = Number(payload.summary?.passMark ?? 50);
  const columns = isMidterm
    ? [
        { label: 'No', width: 26, align: 'center' },
        { label: 'SUBJECT', width: 241, align: 'left' },
        { label: 'MAX', width: 52, align: 'center' },
        { label: 'EU', width: 66, align: 'center' },
        { label: 'GR', width: 56, align: 'center' },
        { label: 'Result', width: 74.28, align: 'center' }
      ]
    : [
        { label: 'No', width: 24, align: 'center' },
        { label: 'SUBJECT', width: 207, align: 'left' },
        { label: 'MAX', width: 38, align: 'center' },
        { label: 'EU', width: 48, align: 'center' },
        { label: 'ET', width: 48, align: 'center' },
        { label: 'TOT', width: 48, align: 'center' },
        { label: 'GR', width: 38, align: 'center' },
        { label: 'Result', width: 64.28, align: 'center' }
      ];

  const header = drawColumns(doc, columns, startY);
  let y = header.y;
  const marks = payload.marks || [];

  marks.forEach((mark, index) => {
    if (index % 2 === 1) doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill(COLORS.light);
    doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.35).stroke(COLORS.line);

    const passed = mark.passed !== null && mark.passed !== undefined
      ? Boolean(mark.passed)
      : (mark.percent !== null && mark.percent !== undefined ? Number(mark.percent) >= passMark : null);
    const reasonText = mark.reason
      ? String(mark.reason).replace(/^OTHER:\s*/i, '').slice(0, 12).toUpperCase()
      : '';
    const resultText = passed === null ? reasonText || '-' : passed ? 'PASS' : 'FAIL';
    const resultBg = passed === null
      ? reasonText
        ? '#fff3cd'
        : COLORS.white
      : passed
        ? '#e9f7ef'
        : '#fff3cd';
    const resultColor = passed === null
      ? reasonText
        ? COLORS.amber
        : COLORS.ink
      : passed
        ? COLORS.green
        : COLORS.amber;

    const values = isMidterm
      ? [
          index + 1,
          mark.subject,
          formatScore(mark.expectedMark ?? 100),
          formatScore(mark.midtermScore ?? mark.caScore),
          mark.grade || '-',
          resultText
        ]
      : [
          index + 1,
          mark.subject,
          formatScore(mark.expectedMark ?? 100),
          formatScore(mark.caScore),
          formatScore(mark.examScore),
          formatScore(mark.total),
          mark.grade || '-',
          resultText
        ];

    values.forEach((value, columnIndex) => {
      const column = columns[columnIndex];
      const isResult = columnIndex === values.length - 1;

      if (isResult) {
        drawHighlightedCell(doc, value, header.xs[columnIndex], y, column.width, column.align, resultBg, resultColor);
        return;
      }

      cell(doc, value, header.xs[columnIndex], y, column.width, column.align, {
        font: columnIndex === 1 ? 'Helvetica-Bold' : 'Helvetica',
        size: columnIndex === 1 ? 8.2 : 8.4,
        color: COLORS.ink
      });
    });
    y += ROW_HEIGHT;
  });

  const summary = payload.summary || {};
  // Overall result shown as words, not a percentage pass rate.
  const graded = marks.filter((m) => m.passed !== null && m.passed !== undefined);
  const overallResult = graded.length ? (graded.every((m) => m.passed) ? 'PASS' : 'FAIL') : '-';
  const totalsRow = isMidterm
    ? ['TOTAL', '', formatScore(summary.expectedTotalMarks), formatScore(summary.totalMarks), summary.grade ?? '-', overallResult]
    : ['TOTAL', '', formatScore(summary.expectedTotalMarks), '-', '-', formatScore(summary.totalMarks), summary.grade ?? '-', overallResult];
  doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill('#d9d9d9');
  doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.5).stroke(COLORS.ink);
  totalsRow.forEach((value, columnIndex) => {
    const column = columns[columnIndex];
    if (columnIndex === 1) return;
    const width = columnIndex === 0 ? columns[0].width + columns[1].width : column.width;
    cell(doc, value, header.xs[columnIndex], y, width, column.align, {
      font: 'Helvetica-Bold',
      color: COLORS.ink
    });
  });

  y += ROW_HEIGHT;

  if (!marks.length) {
    doc.rect(PAGE.margin, y, PAGE.contentWidth, 26).lineWidth(0.35).stroke(COLORS.line);
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(COLORS.muted)
      .text('No assessment scores recorded.', PAGE.margin, y + 8, {
        width: PAGE.contentWidth,
        align: 'center',
        lineBreak: false
      });
    y += 26;
  }
  return y;
}

/**
 * Average, class position and total marks for primary term and mid-term cards.
 * (Pass rate percentage removed by request; overall result is shown as PASS/FAIL in the table.)
 */
function primarySummary(doc, payload, y) {
  const summary = payload.summary || {};
  const cells = [
    ['AVERAGE', summary.average === null || summary.average === undefined ? '-' : `${formatScore(summary.average)}%`],
    ['POSITION', summary.position ? `${summary.position} / ${summary.outOf ?? '-'}` : '- / -'],
    [
      'TOTAL MARKS',
      summary.totalMarks === null || summary.totalMarks === undefined
        ? '-'
        : `${formatScore(summary.totalMarks)} / ${formatScore(summary.expectedTotalMarks)}`
    ]
  ];

  const height = 42;
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).fill('#eef3f8');
  const cellWidth = PAGE.contentWidth / cells.length;
  cells.forEach(([label, value], index) => {
    const x = PAGE.margin + index * cellWidth;
    if (index > 0) {
      doc.moveTo(x, y + 6).lineTo(x, y + height - 6).lineWidth(0.4).stroke('#c9d6e3');
    }
    doc.font('Helvetica-Bold').fontSize(7.2).fillColor(COLORS.muted)
      .text(label, x + 4, y + 8, { width: cellWidth - 8, align: 'center', lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.ink)
      .text(String(value), x + 4, y + 20, { width: cellWidth - 8, align: 'center', lineBreak: false });
  });
  return y + height;
}

function nurseryTable(doc, payload, startY) {
  const columns = [
    { label: 'No', width: 30, align: 'center' },
    { label: 'SUBJECT', width: 300, align: 'left' },
    { label: 'PERFORMANCE', width: 185.28, align: 'center' }
  ];
  const header = drawColumns(doc, columns, startY);
  let y = header.y;
  const marks = payload.marks || [];

  marks.forEach((mark, index) => {
    if (index % 2 === 1) doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill(COLORS.light);
    doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.35).stroke(COLORS.line);

    const reasonText = mark.reason
      ? String(mark.reason).replace(/^OTHER:\s*/i, '').slice(0, 22).toUpperCase()
      : '';
    const band = mark.band || nurseryBandFor(mark.percent);
    const hasBand = Boolean(band?.key);
    const label = hasBand ? band.label.toUpperCase() : reasonText || 'NOT ASSESSED';
    const bg = hasBand ? NURSERY_COLORS[band.color] || NURSERY_COLORS.muted : NURSERY_COLORS.reasonBg;
    const color = hasBand ? COLORS.white : COLORS.muted;

    cell(doc, index + 1, header.xs[0], y, columns[0].width, columns[0].align);
    cell(doc, mark.subject || '-', header.xs[1], y, columns[1].width, columns[1].align, {
      font: 'Helvetica-Bold'
    });
    drawHighlightedCell(doc, label, header.xs[2], y, columns[2].width, columns[2].align, bg, color);
    y += ROW_HEIGHT;
  });

  if (!marks.length) {
    doc.rect(PAGE.margin, y, PAGE.contentWidth, 26).lineWidth(0.35).stroke(COLORS.line);
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(COLORS.muted)
      .text('No assessment scores recorded.', PAGE.margin, y + 8, {
        width: PAGE.contentWidth,
        align: 'center',
        lineBreak: false
      });
    y += 26;
  }
  return y;
}

function nurseryAnnualTable(doc, payload, startY) {
  const columns = [
    { label: 'Term', width: 230, align: 'left' },
    { label: 'PERFORMANCE', width: 285.28, align: 'center' }
  ];
  const header = drawColumns(doc, columns, startY);
  let y = header.y;
  const terms = payload.annual?.terms || [];

  const drawBand = (band, percent) => {
    const resolved = band || nurseryBandFor(percent);
    const hasBand = Boolean(resolved?.key);
    const text = hasBand ? resolved.label.toUpperCase() : 'NOT ASSESSED';
    const bg = hasBand ? NURSERY_COLORS[resolved.color] || NURSERY_COLORS.muted : NURSERY_COLORS.reasonBg;
    const color = hasBand ? COLORS.white : COLORS.muted;
    drawHighlightedCell(doc, text, header.xs[1], y, columns[1].width, columns[1].align, bg, color);
  };

  terms.forEach((term, index) => {
    if (index % 2 === 1) doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill(COLORS.light);
    doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.35).stroke(COLORS.line);
    cell(doc, term.label || term.term || '-', header.xs[0], y, columns[0].width, columns[0].align, {
      font: 'Helvetica-Bold'
    });
    drawBand(term.band, term.average);
    y += ROW_HEIGHT;
  });

  if (!terms.length) {
    doc.rect(PAGE.margin, y, PAGE.contentWidth, 26).lineWidth(0.35).stroke(COLORS.line);
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(COLORS.muted)
      .text('No term results recorded for this academic year.', PAGE.margin, y + 8, {
        width: PAGE.contentWidth,
        align: 'center',
        lineBreak: false
      });
    y += 26;
  }

  // Overall performance row.
  doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill('#d9d9d9');
  doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.5).stroke(COLORS.ink);
  cell(doc, 'OVERALL', header.xs[0], y, columns[0].width, columns[0].align, { font: 'Helvetica-Bold' });
  drawBand(payload.annual?.overallBand, payload.annual?.overallAverage);
  return y + ROW_HEIGHT;
}

function annualTable(doc, payload, startY) {
  const columns = [
    { label: 'Term', width: 170, align: 'left' },
    { label: 'Average', width: 115, align: 'center' },
    { label: 'Grade', width: 115, align: 'center' },
    { label: 'Position', width: 115.28, align: 'center' }
  ];
  const header = drawColumns(doc, columns, startY);
  let y = header.y;
  const terms = payload.annual?.terms || [];

  terms.forEach((term, index) => {
    if (index % 2 === 1) doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill(COLORS.light);
    doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.35).stroke(COLORS.line);
    const values = [
      term.label || term.term,
      term.average === null || term.average === undefined ? '-' : `${formatScore(term.average)}%`,
      term.grade || '-',
      term.position ? `${term.position} / ${term.outOf ?? '-'}` : '- / -'
    ];
    values.forEach((value, columnIndex) => {
      const column = columns[columnIndex];
      cell(doc, value, header.xs[columnIndex], y, column.width, column.align, {
        font: columnIndex === 0 ? 'Helvetica-Bold' : 'Helvetica',
        color: columnIndex === 2 ? gradeColor(term.grade) : COLORS.ink
      });
    });
    y += ROW_HEIGHT;
  });

  const annual = payload.annual || {};
  y += 10;
  const height = 40;
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).fill('#eef3f8');
  const cells = [
    ['OVERALL AVERAGE', annual.overallAverage === null || annual.overallAverage === undefined ? '-' : `${formatScore(annual.overallAverage)}%`, COLORS.navy],
    ['POSITION', annual.overallPosition ? `${annual.overallPosition} / ${annual.overallOutOf ?? '-'}` : '- / -', COLORS.navy],
    ['GRADE', annual.overallGrade || '-', gradeColor(annual.overallGrade)]
  ];
  const cellWidth = PAGE.contentWidth / cells.length;
  cells.forEach(([label, value, color], index) => {
    const x = PAGE.margin + index * cellWidth;
    if (index > 0) doc.moveTo(x, y + 6).lineTo(x, y + height - 6).lineWidth(0.4).stroke('#c9d6e3');
    doc.font('Helvetica-Bold').fontSize(7.4).fillColor(COLORS.muted)
      .text(label, x + 6, y + 7, { width: cellWidth - 12, align: 'center', lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(13).fillColor(color)
      .text(String(value), x + 6, y + 19, { width: cellWidth - 12, align: 'center', lineBreak: false });
  });
  return y + height;
}

function signatures(doc, payload) {
  const classTeacher = payload.classTeacherName || '-';
  const columns = [
    { title: 'Class Teacher', name: classTeacher, comment: payload.teacherComment || '-', muted: false },
    { title: 'Parent / Guardian', name: '____________________', comment: '________________________', muted: true }
  ];

  // Place the table in the lower body area (above footer), close to marks/summary.
  const y = 640;
  const colW = PAGE.contentWidth / columns.length;
  const xs = columns.map((_, i) => PAGE.margin + i * colW);
  const headerH = 18;
  const rowH = 20;
  const rows = ['name', 'comment', 'signature'];
  const tableH = headerH + rowH * rows.length;

  doc.rect(PAGE.margin, y, PAGE.contentWidth, tableH).lineWidth(0.7).stroke(COLORS.ink);
  doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).fill('#efefef');
  doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).lineWidth(0.7).stroke(COLORS.ink);

  columns.forEach((col, i) => {
    if (i > 0) doc.moveTo(xs[i], y).lineTo(xs[i], y + tableH).lineWidth(0.5).stroke(COLORS.ink);
    doc.font('Helvetica-Bold').fontSize(7.8).fillColor(COLORS.ink)
      .text(col.title.toUpperCase(), xs[i] + 5, y + 5, { width: colW - 10, align: 'left', lineBreak: false, ellipsis: true });
  });

  rows.forEach((key, rIndex) => {
    const rowY = y + headerH + rIndex * rowH;
    doc.moveTo(PAGE.margin, rowY).lineTo(PAGE.margin + PAGE.contentWidth, rowY).lineWidth(0.4).stroke(COLORS.line);
    columns.forEach((col, i) => {
      const x = xs[i];
      if (key === 'name') {
        doc.font('Helvetica').fontSize(7.1).fillColor(COLORS.muted)
          .text('Name:', x + 5, rowY + 6, { width: 30, lineBreak: false });
        doc.font(col.muted ? 'Helvetica' : 'Helvetica-Bold').fontSize(7.6).fillColor(col.muted ? COLORS.muted : COLORS.ink)
          .text(String(col.name || '-'), x + 34, rowY + 6, { width: colW - 39, lineBreak: false, ellipsis: true });
      } else if (key === 'comment') {
        doc.font('Helvetica').fontSize(7.1).fillColor(COLORS.muted)
          .text('Comment:', x + 5, rowY + 6, { width: 42, lineBreak: false });
        doc.font('Helvetica').fontSize(7.5).fillColor(col.muted ? COLORS.muted : COLORS.ink)
          .text(String(col.comment || '-'), x + 46, rowY + 6, { width: colW - 51, lineBreak: false, ellipsis: true });
      } else {
        doc.moveTo(x + 5, rowY + 14).lineTo(x + colW - 8, rowY + 14).lineWidth(0.5).stroke('#777777');
        doc.font('Helvetica').fontSize(6.8).fillColor(COLORS.muted)
          .text('Signature', x + 5, rowY + 2, { width: colW - 10, lineBreak: false });
      }
    });
  });

  return y + tableH;
}

function footer(doc, payload) {
  // Keep the legend inside the printable area.
  const y = PAGE.height - 78;
  doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + PAGE.contentWidth, y)
    .lineWidth(0.4).stroke(COLORS.line);
  const headName = payload.school?.headTeacherName || '-';
  doc.font('Helvetica-Bold').fontSize(8.2).fillColor(COLORS.ink)
    .text(`Verified by Head Teacher: ${headName}`, PAGE.margin, y + 6, {
      width: PAGE.contentWidth,
      align: 'center',
      lineBreak: false
    });

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted)
    .text(`Generated: ${ts}`, PAGE.margin, y + 18, {
      width: PAGE.contentWidth,
      align: 'center',
      lineBreak: false
    });
  if (payload.bandOnly) {
    const items = [
      ['Excellent', 'green'],
      ['Very Good', 'orange'],
      ['Good', 'red']
    ];
    const size = 6.5;
    const square = 6;
    const gap = 16;
    doc.font('Helvetica').fontSize(size);
    const widths = items.map(([label]) => square + 3 + doc.widthOfString(label));
    const totalWidth = widths.reduce((sum, value) => sum + value, 0) + gap * (items.length - 1);
    let x = PAGE.margin + (PAGE.contentWidth - totalWidth) / 2;
    const legendY = y + 28;
    items.forEach(([label, color], index) => {
      doc.rect(x, legendY, square, square).fill(NURSERY_COLORS[color]);
      doc.fillColor(COLORS.muted).fontSize(size)
        .text(label, x + square + 3, legendY - 0.5, { lineBreak: false });
      x += widths[index] + gap;
    });
  } else {
    doc.font('Helvetica').fontSize(6.5).fillColor(COLORS.muted)
      .text('EU: End of Unit Assessment (Coursework)  |  ET: End of Term Assessment (Exam)  |  TOT: Total  |  GR: Letter grade  |  MAX: Maximum', PAGE.margin, y + 28, {
        width: PAGE.contentWidth,
        align: 'center',
        lineBreak: false
      });
  }
}

function drawReportPage(doc, payload, settings) {
  const afterHeader = drawSchoolHeader(doc, payload, settings);
  const infoBottom = studentPanel(doc, payload, afterHeader);
  const tableY = infoBottom + 8;
  if (payload.type === 'ANNUAL') {
    if (payload.bandOnly) nurseryAnnualTable(doc, payload, tableY);
    else annualTable(doc, payload, tableY);
  } else if (payload.bandOnly) {
    nurseryTable(doc, payload, tableY);
  } else {
    const tableEnd = subjectTable(doc, payload, tableY);
    primarySummary(doc, payload, tableEnd + 10);
  }
  signatures(doc, payload, settings);
  footer(doc, payload);
}

/**
 * Exactly one A4 page for every report type. No addPage(), no page numbers,
 * no comment blocks, no attendance, no grading key, no approval/submission
 * details and no aggregate/points column.
 */
export function buildReportPdf(payload, settings) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: PAGE.margin,
        info: {
          Title: `${payload.student?.fullName || payload.student?.name || 'Student'} - ${payload.typeLabel || 'Term'} ${payload.year}`,
          Author: payload.school?.campusName || payload.school?.name || settings?.schoolName || 'LPAREPORTS',
          Subject: 'LPAREPORTS Student Report Card'
        }
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      drawReportPage(doc, payload, settings);

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

export function buildClassReportsPdf(payloads, settings) {
  return new Promise((resolve, reject) => {
    try {
      const first = payloads[0] || {};
      const doc = new PDFDocument({
        size: 'A4',
        margin: PAGE.margin,
        info: {
          Title: `${first.className || 'Class'} - ${first.typeLabel || 'Term'} ${first.year || ''} Reports`,
          Author: first.school?.campusName || settings?.schoolName || 'LPAREPORTS',
          Subject: 'LPAREPORTS Class Report Cards'
        }
      });

      const chunks = [];
      doc.on('data', (chunk) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      payloads.forEach((payload, index) => {
        if (index > 0) doc.addPage({ size: 'A4', margin: PAGE.margin });
        drawReportPage(doc, payload, settings);
      });

      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}


function drawBarChart(doc, { x, y, width, height, title, items, maxValue = 100, valueSuffix = '%' }) {
  doc.font('Helvetica-Bold').fontSize(9).fillColor(COLORS.ink).text(title, x, y, { width, lineBreak: false });
  const top = y + 16;
  const left = x + 28;
  const right = x + width;
  const bottom = top + height;
  const chartW = right - left;
  const chartH = bottom - top;
  // axes
  doc.save();
  doc.lineWidth(0.4).strokeColor('#999').moveTo(left, top).lineTo(left, bottom).lineTo(right, bottom).stroke();
  // grid
  [0,25,50,75,100].forEach((v) => {
    if (v > maxValue) return;
    const yy = bottom - (v / maxValue) * chartH;
    doc.lineWidth(0.2).strokeColor('#ddd').moveTo(left, yy).lineTo(right, yy).stroke();
    doc.font('Helvetica').fontSize(6).fillColor(COLORS.muted).text(String(v), x, yy - 3, { width: 24, align: 'right', lineBreak: false });
  });
  const n = Math.max(items.length, 1);
  const gap = Math.max(4, chartW * 0.03);
  const barW = Math.min(28, (chartW - gap * (n + 1)) / n);
  const totalBarsW = n * barW + (n - 1) * gap;
  let bx = left + Math.max(gap, (chartW - totalBarsW) / 2);
  items.forEach((item) => {
    const val = Math.max(0, Math.min(maxValue, Number(item.value || 0)));
    const bh = (val / maxValue) * chartH;
    const by = bottom - bh;
    doc.rect(bx, by, barW, bh).fill(item.color || COLORS.navy);
    doc.font('Helvetica').fontSize(5.8).fillColor(COLORS.ink).text(String(Math.round(val)) + (valueSuffix || ''), bx - 4, by - 8, { width: barW + 8, align: 'center', lineBreak: false });
    const label = String(item.label || '').slice(0, 10);
    doc.font('Helvetica').fontSize(5.8).fillColor(COLORS.muted).text(label, bx - 6, bottom + 3, { width: barW + 12, align: 'center', lineBreak: false });
    bx += barW + gap;
  });
  doc.restore();
  return bottom + 18;
}

function drawStackedLegend(doc, x, y, items) {
  let cx = x;
  items.forEach((item) => {
    doc.rect(cx, y, 8, 8).fill(item.color);
    doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted).text(item.label, cx + 11, y, { lineBreak: false });
    cx += doc.widthOfString(item.label) + 24;
  });
}

const CLASS_PAGE = { width: 841.89, height: 595.28, margin: 28 };
CLASS_PAGE.contentWidth = CLASS_PAGE.width - CLASS_PAGE.margin * 2;

function finishClassPdf(doc, resolve, reject) {
  try {
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted).text(
        `Generated ${new Date().toISOString().slice(0,16).replace('T',' ')}  |  Page ${i - range.start + 1}/${range.count}`,
        CLASS_PAGE.margin,
        CLASS_PAGE.height - CLASS_PAGE.margin - 10,
        { width: CLASS_PAGE.contentWidth, align: 'center', lineBreak: false }
      );
    }
    doc.end();
  } catch (err) {
    reject(err);
  }
}

function drawClassPerformancePage(doc, cls, data, settings, isFirstPage) {
  const margin = CLASS_PAGE.margin;
  const pageH = CLASS_PAGE.height;
  const contentW = CLASS_PAGE.contentWidth;

  if (!isFirstPage) doc.addPage({ size: 'A4', layout: 'landscape', margin });

  const rows = Array.isArray(cls.proclamation) ? cls.proclamation : [];
  const subjects = Array.isArray(cls.subjects) ? cls.subjects : [];
  const campusName = data.campusName || settings?.schoolName || 'LIGHT PEACE ACADEMY';
  const term = data.termLabel || data.term || '';
  const type = data.typeLabel || data.type || 'TERM';
  const passMark = Number(data.passMark ?? 50);

  doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.ink).text(campusName, margin, margin, { width: contentW, align: 'center' });
  doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.muted).text('CLASS PERFORMANCE & PROCLAMATION (BY SUBJECT)', margin, margin + 16, { width: contentW, align: 'center' });

  const classAvgLow = cls.classAverage != null && Number(cls.classAverage) < passMark;
  const avgText = cls.classAverage != null ? '  |  Class avg: ' + (Math.round(cls.classAverage * 10) / 10) + '%' : '';
  const metaText = `${cls.name || ''}  |  ${type}  |  ${term}  |  ${data.year || ''}  |  Students: ${cls.students || 0}  |  Assessed: ${cls.assessed || 0}${avgText}`;
  doc.font(classAvgLow ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(classAvgLow ? LOW_TEXT : COLORS.muted).text(metaText, margin, margin + 30, { width: contentW, align: 'center', lineBreak: false, ellipsis: true });
  doc.moveTo(margin, margin + 44).lineTo(margin + contentW, margin + 44).lineWidth(0.8).stroke(COLORS.ink);

  let y = margin + 52;
  const bandOnly = !!cls.bandOnly;
  const fixed = bandOnly
    ? [{ label: 'Pos', w: 28 }, { label: 'Code', w: 58 }, { label: 'Student name', w: 150 }, { label: 'Performance', w: 80 }, { label: 'Status', w: 55 }]
    : [{ label: 'Pos', w: 24 }, { label: 'Code', w: 52 }, { label: 'Student name', w: 140 }];
  const tail = bandOnly ? [] : [{ label: 'TOT', w: 42 }, { label: 'AVG', w: 38 }, { label: 'GR', w: 28 }, { label: 'POS', w: 30 }];
  const fixedW = fixed.reduce((a, c) => a + c.w, 0) + tail.reduce((a, c) => a + c.w, 0);
  const remaining = Math.max(60, contentW - fixedW);
  const subjW = subjects.length ? Math.max(14, Math.min(56, remaining / subjects.length)) : 0;
  const cols = [
    ...fixed,
    ...subjects.map((sub) => ({ label: (sub.code || sub.name || '').slice(0, 7), w: subjW, subjectId: sub.subjectId })),
    ...tail
  ];
  const totalW = cols.reduce((a, c) => a + c.w, 0);
  if (totalW > contentW && cols[2]) cols[2].w = Math.max(80, cols[2].w - (totalW - contentW));
  const overflow = cols.reduce((a, c) => a + c.w, 0) - contentW;
  if (overflow > 0) {
    const shrinkable = cols.filter((c) => c.subjectId);
    if (shrinkable.length) {
      const per = Math.max(1, Math.floor(overflow / shrinkable.length) + 1);
      shrinkable.forEach((c) => { c.w = Math.max(8, c.w - per); });
    }
  }

  // One class = one page. Shrink rows to fit instead of spilling to another paper.
  const headerH = 18;
  const availableRowsH = Math.max(20, pageH - margin - 28 - (y + headerH));
  const rowH = Math.max(2, Math.min(14, availableRowsH / Math.max(rows.length, 1)));
  const fontSize = rowH <= 2.5 ? 2.2 : rowH <= 4 ? 3.2 : rowH <= 6 ? 4.2 : rowH <= 8 ? 4.8 : rowH <= 10 ? 5.3 : rowH <= 12 ? 5.9 : 6.5;
  const headerFont = Math.min(6.4, Math.max(4.6, fontSize));
  const avgIndex = 3 + subjects.length + 1;
  const gradeIndex = 3 + subjects.length + 2;
  const isLowCell = (i, val) => {
    if (bandOnly) return i === 3 && /good/i.test(String(val));
    if (i >= 3 && i < 3 + subjects.length) {
      const n = Number(val);
      return !Number.isNaN(n) && n < passMark;
    }
    if (i === avgIndex) {
      const n = Number(String(val).replace('%', ''));
      return !Number.isNaN(n) && n < passMark;
    }
    if (i === gradeIndex) return LOW_GRADES.has(String(val).toUpperCase());
    return false;
  };

  doc.rect(margin, y, contentW, headerH).fillAndStroke('#eef3ee', COLORS.ink);
  let hx = margin;
  cols.forEach((c) => {
    doc.font('Helvetica-Bold').fontSize(headerFont).fillColor(COLORS.ink).text(c.label, hx + 1, y + (headerH - headerFont) / 2 - 0.5, { width: c.w - 2, align: 'center', lineBreak: false, ellipsis: true });
    hx += c.w;
  });
  y += headerH;

  for (const row of rows) {
    let x = margin;
    const values = [];
    if (bandOnly) {
      values.push(row.position ?? '-', row.code ?? '-', row.name ?? '-', (row.band?.label || (row.average == null ? '-' : Math.round(row.average) + '%')), row.status || '-');
    } else {
      values.push(row.position ?? '-', row.code ?? '-', row.name ?? '-');
      for (const sub of subjects) {
        const sc = (row.subjectScores || {})[sub.subjectId];
        values.push(sc && sc.percent != null ? (Math.round(sc.percent * 10) / 10) : (sc && sc.total != null ? sc.total : '-'));
      }
      values.push(
        row.totalMarks == null ? '-' : (Math.round(row.totalMarks * 10) / 10),
        row.average == null ? '-' : (Math.round(row.average * 10) / 10) + '%',
        row.grade || '-',
        row.position ?? '-'
      );
    }
    cols.forEach((c, i) => {
      const align = i === 2 ? 'left' : 'center';
      const val = values[i] ?? '-';
      const low = isLowCell(i, val);
      if (low) doc.rect(x, y, c.w, rowH).fill(LOW_BG);
      doc.font('Helvetica').fontSize(fontSize).fillColor(low ? LOW_TEXT : COLORS.ink).text(
        String(val),
        x + (align === 'left' ? 3 : 1),
        y + (rowH - fontSize) / 2 - 0.5,
        { width: c.w - (align === 'left' ? 4 : 2), align, lineBreak: false, ellipsis: true }
      );
      x += c.w;
    });
    doc.rect(margin, y, contentW, rowH).lineWidth(0.2).stroke('#cfcfcf');
    y += rowH;
  }

  // summary (always on the same page)
  y = Math.min(y + 6, pageH - margin - 18);
  doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted).text(
    `Pass mark: ${passMark}%  |  Red/shaded = below ${passMark}%  |  TOT = total marks  |  AVG = average %  |  GR = grade  |  POS = position  |  - = not assessed`,
    margin,
    y,
    { width: contentW, align: 'left', lineBreak: false, ellipsis: true }
  );
}

export function buildClassPerformancePdf(data, settings) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: CLASS_PAGE.margin,
        bufferPages: true,
        info: { Title: 'Class Performance', Author: settings?.schoolName || 'LPAREPORTS' }
      });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      drawClassPerformancePage(doc, data.classData || (data.classes || [])[0] || {}, data, settings, true);
      finishClassPdf(doc, resolve, reject);
    } catch (err) {
      reject(err);
    }
  });
}

export function buildClassPerformancePackPdf(data, settings) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: CLASS_PAGE.margin,
        bufferPages: true,
        info: { Title: 'Class Performance Pack', Author: settings?.schoolName || 'LPAREPORTS' }
      });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const classes = Array.isArray(data.classes) && data.classes.length ? data.classes : [data.classData || {}];
      classes.forEach((cls, index) => drawClassPerformancePage(doc, cls, { ...data, classData: cls }, settings, index === 0));
      finishClassPdf(doc, resolve, reject);
    } catch (err) {
      reject(err);
    }
  });
}


export function buildAnalyticsPdf(data, settings) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: PAGE.margin, bufferPages: true, info: { Title: 'Performance Analysis', Author: settings?.schoolName || 'LPAREPORTS' } });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const year = data.year;
      const term = data.termLabel || data.term || '';
      const type = data.typeLabel || data.type || 'TERM';
      const campusName = data.campusName || settings?.schoolName || 'LIGHT PEACE ACADEMY';

      // Header
      doc.font('Helvetica-Bold').fontSize(14).fillColor(COLORS.ink).text(campusName, PAGE.margin, PAGE.margin, { width: PAGE.contentWidth, align: 'center' });
      doc.font('Helvetica-Bold').fontSize(11).fillColor(COLORS.muted).text('PERFORMANCE ANALYSIS & PROCLAMATION REPORT', PAGE.margin, PAGE.margin + 18, { width: PAGE.contentWidth, align: 'center' });
      doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(`${type} · ${term} · ${year}${data.levelLabel ? ' · ' + data.levelLabel : ''}`, PAGE.margin, PAGE.margin + 34, { width: PAGE.contentWidth, align: 'center' });
      doc.moveTo(PAGE.margin, PAGE.margin + 50).lineTo(PAGE.margin + PAGE.contentWidth, PAGE.margin + 50).lineWidth(0.8).stroke(COLORS.ink);

      let y = PAGE.margin + 60;

      // Summary boxes
      const classes = Array.isArray(data.classes) ? data.classes : [];
      const allRows = classes.flatMap((c) => (c.proclamation || []).filter((r) => r.average !== null && r.average !== undefined));
      const avgVals = allRows.map((r) => Number(r.average)).filter((v) => !Number.isNaN(v));
      const overallAvg = avgVals.length ? (avgVals.reduce((a,b)=>a+b,0)/avgVals.length) : null;
      const totalAssessed = allRows.length;
      const totalStudents = classes.reduce((s,c)=>s + (Number(c.students)||0), 0);
      const passed = allRows.filter((r) => Number(r.average) >= Number(r.passMark || data.passMark || 50)).length;

      const boxes = [
        ['Classes', String(classes.length)],
        ['Students', String(totalStudents)],
        ['Assessed', String(totalAssessed)],
        ['Overall Avg', overallAvg === null ? '-' : (Math.round(overallAvg*10)/10) + '%'],
        ['Pass', String(passed)],
        ['Below pass', String(Math.max(0, totalAssessed - passed))]
      ];
      const boxW = PAGE.contentWidth / boxes.length;
      doc.rect(PAGE.margin, y, PAGE.contentWidth, 34).lineWidth(0.6).fillAndStroke('#f6f8f6', COLORS.ink);
      boxes.forEach((b, i) => {
        const bx = PAGE.margin + i*boxW;
        if (i>0) doc.moveTo(bx, y).lineTo(bx, y+34).lineWidth(0.4).stroke('#ccc');
        doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted).text(b[0], bx, y+5, { width: boxW, align:'center', lineBreak:false });
        doc.font('Helvetica-Bold').fontSize(12).fillColor(COLORS.ink).text(b[1], bx, y+16, { width: boxW, align:'center', lineBreak:false });
      });
      y += 44;

      // Chart: class averages
      const chartItems = classes.map((c) => ({ label: c.name, value: c.classAverage ?? 0, color: c.classAverage === null ? '#ccc' : (Number(c.classAverage) >= Number(c.passMark || data.passMark || 50) ? '#2f7d4f' : '#c07a2c') }));
      if (chartItems.length) {
        const chartH = 110;
        if (y + chartH + 60 > PAGE.height - PAGE.margin) { doc.addPage(); y = PAGE.margin; }
        y = drawBarChart(doc, { x: PAGE.margin, y, width: PAGE.contentWidth, height: chartH, title: 'Class average performance (%)', items: chartItems.slice(0, 18), maxValue: 100, valueSuffix: '%' });
        drawStackedLegend(doc, PAGE.margin, y - 6, [{label:'At/above pass mark', color:'#2f7d4f'}, {label:'Below pass mark', color:'#c07a2c'}]);
        y += 10;
      }

      // Distribution chart
      const dist = [
        { label: 'Below 40%', value: allRows.filter((r)=>Number(r.average) < 40).length, color:'#c0392b' },
        { label: '40-49%', value: allRows.filter((r)=>Number(r.average) >= 40 && Number(r.average) < 50).length, color:'#d68910' },
        { label: '50-69%', value: allRows.filter((r)=>Number(r.average) >= 50 && Number(r.average) < 70).length, color:'#2e86c1' },
        { label: '70%+', value: allRows.filter((r)=>Number(r.average) >= 70).length, color:'#1e8449' }
      ];
      const distMax = Math.max(5, ...dist.map((d)=>d.value));
      if (y + 120 > PAGE.height - PAGE.margin) { doc.addPage(); y = PAGE.margin; }
      y = drawBarChart(doc, { x: PAGE.margin, y, width: PAGE.contentWidth, height: 90, title: 'Overall grade distribution (number of students)', items: dist.map(d=>({label:d.label, value:d.value, color:d.color})), maxValue: Math.ceil(distMax * 1.2), valueSuffix: '' });
      y += 6;

      // Per-class proclamation tables (one class per page)
      for (let idx = 0; idx < classes.length; idx++) {
        const cls = classes[idx];
        const proclamation = Array.isArray(cls.proclamation) ? cls.proclamation : [];
        const bandOnly = !!cls.bandOnly;
        const rowH = 16;
        const headerH = 18;
        // Each class starts on its own page.
        doc.addPage();
        y = PAGE.margin;

        // class title
        doc.rect(PAGE.margin, y, PAGE.contentWidth, 20).lineWidth(0.5).fillAndStroke('#eef3ee', COLORS.ink);
        const meta = `${cls.name} (${cls.level || ''})  |  Assessed: ${cls.assessed}/${cls.students}${(!bandOnly && cls.classAverage !== null && cls.classAverage !== undefined) ? '  |  Avg: ' + (Math.round(cls.classAverage*10)/10) + '%' : ''}${(!bandOnly && cls.classGrade) ? '  |  Grade: ' + cls.classGrade : ''}${(!bandOnly && cls.passed !== null && cls.passed !== undefined) ? '  |  Pass: ' + cls.passed + '  Below: ' + cls.failed : ''}`;
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(COLORS.ink).text(meta, PAGE.margin + 6, y + 6, { width: PAGE.contentWidth - 12, lineBreak:false, ellipsis:true });
        y += 24;

        const cols = bandOnly
          ? [ {label:'Pos',w:28}, {label:'Student',w:200}, {label:'Code',w:90}, {label:'Performance',w:120}, {label:'Status',w:77.28} ]
          : [ {label:'Pos',w:28}, {label:'Student',w:170}, {label:'Code',w:70}, {label:'Average',w:55}, {label:'Grade',w:40}, {label:'Total',w:75}, {label:'Status',w:77.28} ];
        // table header
        let x = PAGE.margin;
        doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).lineWidth(0.5).fillAndStroke('#f3f3f3', COLORS.ink);
        cols.forEach((c) => { doc.font('Helvetica-Bold').fontSize(7).fillColor(COLORS.ink).text(c.label, x+3, y+5, {width:c.w-6, lineBreak:false}); x+=c.w; });
        y += headerH;

        const rows = proclamation.length ? proclamation : [{ name: 'No assessed reports', code:'', average:null, grade:'', totalMarks:null, expectedTotalMarks:null, position:null, status:'' }];
        for (const row of rows) {
          if (y + rowH > PAGE.height - PAGE.margin - 14) {
            doc.addPage(); y = PAGE.margin;
            // repeat header on overflow page for this same class
            let hx = PAGE.margin;
            doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).fill('#f3f3f3');
            doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).lineWidth(0.5).stroke(COLORS.ink);
            cols.forEach((c) => { doc.font('Helvetica-Bold').fontSize(7).fillColor(COLORS.ink).text(c.label, hx+3, y+5, {width:c.w-6, lineBreak:false}); hx+=c.w; });
            y += headerH;
          }
          let cx = PAGE.margin;
          const perf = bandOnly ? (row.band?.label || (row.average===null||row.average===undefined ? '-' : (Math.round(row.average)+'%'))) : '';
          const values = bandOnly
            ? [row.position ?? '-', row.name || '-', row.code || '-', perf, row.status || '-']
            : [row.position ?? '-', row.name || '-', row.code || '-', (row.average===null||row.average===undefined?'-':(Math.round(row.average*10)/10)+'%'), row.grade || '-', (row.totalMarks===null||row.totalMarks===undefined?'-':(row.totalMarks + (row.expectedTotalMarks?'/'+row.expectedTotalMarks:''))), row.status || '-'];
          cols.forEach((c, i) => {
            const val = values[i] ?? '-';
            const numAvg = !bandOnly && i === 3 ? Number(String(val).replace('%','')) : NaN;
            const isLow = (!bandOnly && i === 3 && !Number.isNaN(numAvg) && numAvg < Number(data.passMark ?? 50))
              || (!bandOnly && i === 4 && LOW_GRADES.has(String(val).toUpperCase()))
              || (bandOnly && i === 3 && /good/i.test(String(val)));
            if (isLow) doc.rect(cx, y, c.w, rowH).fill(LOW_BG);
            doc.font('Helvetica').fontSize(7).fillColor(isLow ? LOW_TEXT : COLORS.ink).text(String(val), cx+3, y+4, {width:c.w-6, lineBreak:false, ellipsis:true});
            cx+=c.w;
          });
          doc.rect(PAGE.margin, y, PAGE.contentWidth, rowH).lineWidth(0.3).stroke('#bbb');
          y += rowH;
        }
      }

      // footer on each page
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted).text(`Generated ${new Date().toISOString().slice(0,16).replace('T',' ')} · Page ${i - range.start + 1}/${range.count}`, PAGE.margin, PAGE.height - PAGE.margin + 6, { width: PAGE.contentWidth, align: 'center', lineBreak:false });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
export function pdfFileName(payload) {
  const code = payload.student?.code || `LPA-${payload.school?.campusShort || 'M'}-${payload.year}`;
  const term = payload.term || '';
  const type = payload.type || 'TERM';
  return `${code}_${term}_${type}_REPORT.pdf`.replace(/[^a-z0-9_-]+/gi, '_');
}
