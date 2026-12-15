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

function signatures(doc, payload, settings) {
  const isAnnual = payload.type === 'ANNUAL';
  const school = payload.school || {};
  const headName = school.headTeacherName || settings?.headTeacherName || '';
  const classTeacher = payload.classTeacherName || '';

  const columns = [
    {
      title: 'Class Teacher',
      name: classTeacher || '-',
      comment: payload.teacherComment || '-',
      signature: 'Signature'
    },
    ...(!isAnnual
      ? [
          {
            title: 'Parent / Guardian',
            name: '____________________',
            comment: '________________________',
            signature: 'Signature',
            muted: true
          }
        ]
      : []),
    {
      title: 'Head Teacher',
      name: headName || '-',
      comment: isAnnual ? (payload.headComment || '-') : 'Verified by Headteacher',
      signature: isAnnual ? 'Signature & Stamp' : '',
      verified: !isAnnual
    }
  ];

  const y = 684;
  const colW = PAGE.contentWidth / columns.length;
  const xs = columns.map((_, i) => PAGE.margin + i * colW);
  const headerH = 18;
  const rowH = 20;
  const rows = [
    { key: 'name', label: 'Name' },
    { key: 'comment', label: 'Comment' },
    { key: 'signature', label: 'Signature' }
  ];
  const tableH = headerH + rowH * rows.length;

  // Outer border
  doc.rect(PAGE.margin, y, PAGE.contentWidth, tableH).lineWidth(0.7).stroke(COLORS.ink);

  // Header row
  doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).fill('#efefef');
  doc.rect(PAGE.margin, y, PAGE.contentWidth, headerH).lineWidth(0.7).stroke(COLORS.ink);
  columns.forEach((col, i) => {
    if (i > 0) {
      doc.moveTo(xs[i], y).lineTo(xs[i], y + tableH).lineWidth(0.5).stroke(COLORS.ink);
    }
    doc.font('Helvetica-Bold').fontSize(7.8).fillColor(COLORS.ink)
      .text(col.title.toUpperCase(), xs[i] + 5, y + 5, {
        width: colW - 10,
        align: 'left',
        lineBreak: false,
        ellipsis: true
      });
  });

  // Body rows
  rows.forEach((row, rIndex) => {
    const rowY = y + headerH + rIndex * rowH;
    doc.moveTo(PAGE.margin, rowY).lineTo(PAGE.margin + PAGE.contentWidth, rowY).lineWidth(0.4).stroke(COLORS.line);

    columns.forEach((col, i) => {
      const x = xs[i];
      if (row.key === 'name') {
        doc.font('Helvetica').fontSize(7.1).fillColor(COLORS.muted)
          .text('Name:', x + 5, rowY + 6, { width: 30, lineBreak: false });
        doc.font(col.muted ? 'Helvetica' : 'Helvetica-Bold').fontSize(7.6).fillColor(col.muted ? COLORS.muted : COLORS.ink)
          .text(String(col.name || '-'), x + 34, rowY + 6, { width: colW - 39, lineBreak: false, ellipsis: true });
      } else if (row.key === 'comment') {
        if (col.verified) {
          doc.font('Helvetica-Bold').fontSize(8).fillColor(COLORS.ink)
            .text('Verified by Headteacher', x + 5, rowY + 6, { width: colW - 10, lineBreak: false, ellipsis: true });
        } else {
          doc.font('Helvetica').fontSize(7.1).fillColor(COLORS.muted)
            .text('Comment:', x + 5, rowY + 6, { width: 42, lineBreak: false });
          doc.font('Helvetica').fontSize(7.5).fillColor(col.muted ? COLORS.muted : COLORS.ink)
            .text(String(col.comment || '-'), x + 46, rowY + 6, { width: colW - 51, lineBreak: false, ellipsis: true });
        }
      } else if (row.key === 'signature') {
        if (col.signature) {
          doc.moveTo(x + 5, rowY + 14).lineTo(x + colW - 8, rowY + 14).lineWidth(0.5).stroke('#777777');
          doc.font('Helvetica').fontSize(6.8).fillColor(COLORS.muted)
            .text(col.signature, x + 5, rowY + 2, { width: colW - 10, lineBreak: false });
        } else {
          doc.font('Helvetica-Oblique').fontSize(6.8).fillColor(COLORS.muted)
            .text('No signature required', x + 5, rowY + 6, { width: colW - 10, lineBreak: false });
        }
      }
    });
  });
}

function footer(doc, payload) {
  // Keep the legend inside the printable area. At PAGE.height - 58 the legend
  // line crossed PDFKit's bottom margin and silently created a second page.
  const y = PAGE.height - 72;
  doc.moveTo(PAGE.margin, y).lineTo(PAGE.margin + PAGE.contentWidth, y)
    .lineWidth(0.4).stroke(COLORS.line);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  doc.font('Helvetica').fontSize(7).fillColor(COLORS.muted)
    .text(`Generated: ${ts}`, PAGE.margin, y + 5, {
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
    const legendY = y + 12;
    items.forEach(([label, color], index) => {
      doc.rect(x, legendY, square, square).fill(NURSERY_COLORS[color]);
      doc.fillColor(COLORS.muted).fontSize(size)
        .text(label, x + square + 3, legendY - 0.5, { lineBreak: false });
      x += widths[index] + gap;
    });
  } else {
    doc.font('Helvetica').fontSize(6.5).fillColor(COLORS.muted)
      .text('EU: End of Unit Assessment (Coursework)  |  ET: End of Term Assessment (Exam)  |  TOT: Total  |  GR: Letter grade  |  MAX: Maximum', PAGE.margin, y + 14, {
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

export function pdfFileName(payload) {
  const code = payload.student?.code || `LPA-${payload.school?.campusShort || 'M'}-${payload.year}`;
  const term = payload.term || '';
  const type = payload.type || 'TERM';
  return `${code}_${term}_${type}_REPORT.pdf`.replace(/[^a-z0-9_-]+/gi, '_');
}
