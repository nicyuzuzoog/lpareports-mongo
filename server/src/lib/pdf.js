import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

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

const ROW_HEIGHT = 17;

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
  const schoolCode = settings?.schoolCode || '';
  const phone = school.phone || settings?.schoolPhone || '-';
  const email = school.email || settings?.schoolEmail || '-';
  let logoDrawn = false;

  if (fs.existsSync(LOGO_PATH)) {
    try {
      doc.image(LOGO_PATH, PAGE.margin, 28, { fit: [44, 44] });
      logoDrawn = true;
    } catch (error) {
      // Corrupt logo: fall back to a text-only header.
    }
  }

  const leftX = logoDrawn ? PAGE.margin + 54 : PAGE.margin;
  const leftWidth = PAGE.contentWidth - (logoDrawn ? 54 : 0);

  doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(8)
    .text('REPUBLIC OF RWANDA', leftX, 30, { width: leftWidth, align: 'left' });
  doc.font('Helvetica').fontSize(7.5)
    .text('MINISTRY OF EDUCATION', leftX, 40, { width: leftWidth, align: 'left' });
  doc.text(`DISTRICT: ${district || '-'}`, leftX, 50, { width: leftWidth, align: 'left' });
  doc.text(`School: ${schoolName}`, leftX, 60, { width: leftWidth, align: 'left' });
  doc.text(`School Code: ${schoolCode || '-'}`, leftX, 70, { width: leftWidth, align: 'left' });
  doc.text(`E-mail: ${email}`, leftX, 80, { width: leftWidth, align: 'left' });
  doc.text(`Phone: ${phone}`, leftX, 90, { width: leftWidth, align: 'left' });

  // Center title box
  const boxY = 104;
  const boxH = 20;
  const boxW = 260;
  const boxX = PAGE.margin + (PAGE.contentWidth - boxW) / 2;
  doc.rect(boxX, boxY, boxW, boxH).lineWidth(1.2).stroke(COLORS.ink);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.ink)
    .text('STUDENT REPORT CARD: PRIMARY', boxX, boxY + 5, { width: boxW, align: 'center', lineBreak: false });

  return boxY + boxH + 8;
}

function studentPanel(doc, payload, y) {
  const yearStart = payload.year || new Date().getFullYear();
  const yearLabel = `${yearStart}/${Number(yearStart) + 1}`;
  const level = payload.level || '';
  const levelText = ['NURSERY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(level) ? 'PRIMARY' : (level || 'PRIMARY');
  const rows = [
    ['Names:', payload.student?.fullName || payload.student?.name || '-', 'Academic Year:', yearLabel],
    [
      'Student Unique Identifier:',
      payload.student?.code || '-',
      'Level:',
      levelText
    ],
    ['Class:', payload.className || payload.student?.className || '-', 'Combination:', 'PRIMARY']
  ];

  const height = 60;
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).lineWidth(0.8).stroke(COLORS.ink);
  const colWidth = PAGE.contentWidth / 2;

  rows.forEach((row, index) => {
    const rowY = y + 6 + index * 17;
    doc.font('Helvetica-Bold').fontSize(7.2).fillColor(COLORS.ink)
      .text(row[0], PAGE.margin + 6, rowY, { width: 120, lineBreak: false });
    doc.font('Helvetica').fontSize(8).fillColor(COLORS.ink)
      .text(String(row[1] || '-'), PAGE.margin + 90, rowY, {
        width: colWidth - 96,
        lineBreak: false,
        ellipsis: true
      });
    doc.font('Helvetica-Bold').fontSize(7.2).fillColor(COLORS.ink)
      .text(row[2], PAGE.margin + colWidth + 6, rowY, { width: 90, lineBreak: false });
    doc.font('Helvetica').fontSize(8).fillColor(COLORS.ink)
      .text(String(row[3] || '-'), PAGE.margin + colWidth + 96, rowY, {
        width: colWidth - 102,
        lineBreak: false,
        ellipsis: true
      });
  });
  return y + height;
}

function drawColumns(doc, columns, y, height = 18) {
  const xs = [];
  let cursor = PAGE.margin;
  columns.forEach((column) => {
    xs.push(cursor);
    cursor += column.width;
  });
  doc.rect(PAGE.margin, y, PAGE.contentWidth, height).fill(COLORS.navy);
  columns.forEach((column, index) => {
    doc.font('Helvetica-Bold').fontSize(7.8).fillColor(COLORS.white)
      .text(column.label, xs[index] + 3, y + 5.5, {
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
    .text(String(text ?? '-'), x + 3, y + 4.5, {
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
        { label: 'SUBJECT', width: 229, align: 'left' },
        { label: 'MAX', width: 56, align: 'center' },
        { label: 'EU', width: 70, align: 'center' },
        { label: 'GR', width: 60, align: 'center' },
        { label: 'Result', width: 74.28, align: 'center' }
      ]
    : [
        { label: 'No', width: 24, align: 'center' },
        { label: 'SUBJECT', width: 145, align: 'left' },
        { label: 'MAX', width: 44, align: 'center' },
        { label: 'EU', width: 50, align: 'center' },
        { label: 'ET', width: 50, align: 'center' },
        { label: 'TOT', width: 50, align: 'center' },
        { label: '%', width: 44, align: 'center' },
        { label: 'GR', width: 44, align: 'center' },
        { label: 'Result', width: 64.28, align: 'center' }
      ];

  const header = drawColumns(doc, columns, startY);
  let y = header.y;
  const marks = payload.marks || [];

  marks.forEach((mark, index) => {
    if (index % 2 === 1) doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill(COLORS.light);
    doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.35).stroke(COLORS.line);

    const score = mark.total;
    const passed = score !== null && score !== undefined ? Number(score) >= passMark : null;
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

    const pct = mark.total === null || mark.total === undefined ? '-' : `${mark.total}%`;
    const values = isMidterm
      ? [index + 1, mark.subject, mark.expectedMark ?? 100, mark.midtermScore ?? mark.caScore ?? '-', mark.grade || '-', resultText]
      : [
          index + 1,
          mark.subject,
          mark.expectedMark ?? 100,
          mark.caScore ?? '-',
          mark.examScore ?? '-',
          mark.total ?? '-',
          pct,
          mark.grade || '-',
          resultText
        ];

    values.forEach((value, columnIndex) => {
      const column = columns[columnIndex];
      const isMarks = isMidterm ? columnIndex === 3 : [3, 4, 5].includes(columnIndex);
      const isPct = !isMidterm && columnIndex === 6;
      const isGrade = isMidterm ? columnIndex === 4 : columnIndex === 7;
      const isResult = columnIndex === values.length - 1;

      if (isResult) {
        drawHighlightedCell(doc, value, header.xs[columnIndex], y, column.width, column.align, resultBg, resultColor);
        return;
      }
      if ((isMarks || isPct) && value !== '-') {
        drawHighlightedCell(doc, value, header.xs[columnIndex], y, column.width, column.align, '#f7f7f7', COLORS.ink);
        return;
      }
      if (isGrade) {
        drawHighlightedCell(doc, value, header.xs[columnIndex], y, column.width, column.align, '#efefef', COLORS.ink);
        return;
      }

      cell(doc, value, header.xs[columnIndex], y, column.width, column.align, {
        font: columnIndex === 1 ? 'Helvetica-Bold' : 'Helvetica',
        color: COLORS.ink
      });
    });
    y += ROW_HEIGHT;
  });

  const summary = payload.summary || {};
  const avg = summary.average === null || summary.average === undefined ? '-' : `${summary.average}%`;
  const passPct = summary.passPercentage == null ? '-' : `${summary.passPercentage}%`;
  const totalsRow = isMidterm
    ? ['TOTAL', '', summary.expectedTotalMarks ?? '-', summary.totalMarks ?? '-', summary.grade ?? '-', passPct]
    : ['TOTAL', '', summary.expectedTotalMarks ?? '-', '-', '-', summary.totalMarks ?? '-', avg, summary.grade ?? '-', passPct];
  doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).fill('#d9d9d9');
  doc.rect(PAGE.margin, y, PAGE.contentWidth, ROW_HEIGHT).lineWidth(0.5).stroke(COLORS.ink);
  totalsRow.forEach((value, columnIndex) => {
    const column = columns[columnIndex];
    if (columnIndex === 1) return;
    cell(doc, value, header.xs[columnIndex], y, column.width, column.align, {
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
      term.average === null || term.average === undefined ? '-' : `${term.average}%`,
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
  doc.rect(PAGE.margin, y, 3, height).fill(COLORS.navy);
  const cells = [
    ['OVERALL AVERAGE', annual.overallAverage === null || annual.overallAverage === undefined ? '-' : `${annual.overallAverage}%`, COLORS.navy],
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
  const y = 732;
  const columnWidth = PAGE.contentWidth / 2;
  const school = payload.school || {};
  const headName = school.headTeacherName || settings?.headTeacherName || '';
  const classTeacher = payload.classTeacherName || '';

  [0, 1].forEach((index) => {
    const x = PAGE.margin + index * columnWidth;
    doc.moveTo(x + 4, y).lineTo(x + columnWidth - 20, y).lineWidth(0.6).stroke(COLORS.ink);
  });

  doc.font('Helvetica-Bold').fontSize(8.4).fillColor(COLORS.ink)
    .text(`Class Teacher: ${classTeacher}`, PAGE.margin + 4, y + 5, {
      width: columnWidth - 24,
      lineBreak: false,
      ellipsis: true
    });
  doc.font('Helvetica-Bold').fontSize(8.4).fillColor(COLORS.ink)
    .text(`Head Teacher: ${headName}`, PAGE.margin + columnWidth + 4, y + 5, {
      width: columnWidth - 24,
      lineBreak: false,
      ellipsis: true
    });
}

function footer(doc, payload) {
  const y = PAGE.height - 58;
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
  doc.font('Helvetica').fontSize(6.5).fillColor(COLORS.muted)
    .text('EU: End of Unit Assessment (Coursework)  |  ET: End of Term Assessment (Exam)  |  TOT: Total  |  GR: Letter grade  |  MAX: Maximum', PAGE.margin, y + 14, {
      width: PAGE.contentWidth,
      align: 'center',
      lineBreak: false
    });
}

function drawReportPage(doc, payload, settings) {
  const afterHeader = drawSchoolHeader(doc, payload, settings);
  const infoBottom = studentPanel(doc, payload, afterHeader);
  const tableY = infoBottom + 8;
  if (payload.type === 'ANNUAL') annualTable(doc, payload, tableY);
  else subjectTable(doc, payload, tableY);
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
