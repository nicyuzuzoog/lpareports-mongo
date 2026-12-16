import { randomUUID } from 'node:crypto';
import { Router } from 'express';
// archiver no longer used: class reports are delivered as a single PDF.
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { asyncHandler, HttpError, notFound } from '../lib/http.js';
import { writeAudit } from '../lib/audit.js';
import { getSettings, isTermOpen } from '../lib/settings.js';
import {
  computeTotal,
  effectiveScoreFor,
  gradeFor,
  isNurseryBandOnly,
  scorePercent,
  subjectMaxesForLevel,
  assessmentCompetency,
  reportTypeLabel
} from '../lib/grading.js';
import { buildReportPayload, rankCards, summariseMarks, positionsFor } from '../services/reportService.js';
import { buildReportPdf, pdfFileName } from '../lib/pdf.js';
import {
  authenticate,
  allowedClassIds,
  assertClassAccess,
  canApprove,
  canReject,
  requireDeletePermission,
  requireRole
} from '../middleware/auth.js';

const router = Router();
router.use(authenticate);
router.use(requireRole('SUPER_ADMIN', 'DOS', 'HEAD_TEACHER'));

function isDos(user) {
  return user?.role === 'DOS';
}

function assertNotDosWrite(user, message = 'DOS can only view approved reports.') {
  if (isDos(user)) throw new HttpError(403, message);
}

const resultTermSchema = z.enum(['TERM1', 'TERM2', 'TERM3', 'ANNUAL']);
const reportTypeSchema = z.enum(['MIDTERM', 'TERM', 'ANNUAL']);
const statusSchema = z.enum(['DRAFT', 'SUBMITTED', 'APPROVED']);

const generateSchema = z
  .object({
    classId: z.string().min(1),
    term: z.enum(['TERM1', 'TERM2', 'TERM3']).optional(),
    year: z.number().int().min(2000).max(2100),
    type: reportTypeSchema.default('TERM')
  })
  .refine((data) => data.type === 'ANNUAL' || Boolean(data.term), {
    message: 'Term is required for this report type.',
    path: ['term']
  });

const completenessSchema = z
  .object({
    classId: z.string().min(1).optional(),
    term: z.enum(['TERM1', 'TERM2', 'TERM3']).optional(),
    year: z.number().int().min(2000).max(2100),
    type: reportTypeSchema.default('TERM')
  })
  .refine((data) => data.type === 'ANNUAL' || Boolean(data.term), {
    message: 'Term is required for this report type.',
    path: ['term']
  });

const detailsSchema = z.object({
  teacherComment: z.string().trim().max(600).nullable().optional(),
  dosComment: z.string().trim().max(600).nullable().optional(),
  headComment: z.string().trim().max(600).nullable().optional()
});

const reopenSchema = z.object({ comment: z.string().trim().max(400).optional() });

const marksSchema = z.object({
  conductScore: z.union([z.number(), z.string(), z.null()]).optional(),
  marks: z.array(
    z.object({
      subjectId: z.string().min(1),
      caScore: z.union([z.number(), z.string(), z.null()]).optional(),
      // Recorded separately; never included in `total`.
      midtermScore: z.union([z.number(), z.string(), z.null()]).optional(),
      examScore: z.union([z.number(), z.string(), z.null()]).optional(),
      competency: z.string().trim().max(80).optional().nullable(),
      remark: z.string().trim().max(120).optional().nullable(),
      reason: z.string().trim().max(120).optional().nullable()
    })
  )
});

const cardType = (card) => card.type || 'TERM';
const groupKey = (classId, term, year, type) => `${classId}|${term}|${year}|${type}`;

const STATUS_PRIORITY = { DRAFT: 0, SUBMITTED: 1, APPROVED: 2 };

/** Report cards that share the same marks must be locked/unlocked together. */
function relatedCardsWhere({ campusId, studentId, classId, term, year }) {
  const base = { campusId, studentId, classId, year };
  // Annual reports use the three term cards, so reject/submit the whole year.
  if (term === 'ANNUAL') return base;
  return { ...base, term };
}

function strongestStatus(statuses) {
  return statuses.reduce(
    (strongest, status) =>
      (STATUS_PRIORITY[status] || 0) > (STATUS_PRIORITY[strongest] || 0) ? status : strongest,
    'DRAFT'
  );
}

function fullName(student) {
  return [student?.firstName, student?.otherNames, student?.lastName].filter(Boolean).join(' ');
}

/** Rank 1 first; unranked/null cards always sort last. */
function sortByPosition(rows) {
  const value = (row) =>
    row.position === null || row.position === undefined ? Number.MAX_SAFE_INTEGER : Number(row.position);
  return rows.sort(
    (a, b) => value(a) - value(b) || String(a.code || a.student?.code || '').localeCompare(String(b.code || b.student?.code || ''))
  );
}

async function loadReport(reportId, campusId) {
  const report = await prisma.reportCard.findFirst({
    where: { id: reportId, campusId },
    include: {
      class: true,
      student: true,
      marks: {
        where: { campusId },
        include: { subject: true, teacher: { select: { name: true } } }
      }
    }
  });
  if (!report) throw notFound('Report card not found.');
  return report;
}

async function buildAndCheck(reportId, user) {
  const report = await loadReport(reportId, user.campusId);
  await assertClassAccess(user, report.classId);
  if (isDos(user) && report.status !== 'APPROVED') {
    throw new HttpError(403, 'DOS can only view approved reports.');
  }
  return report;
}

/** ANNUAL cards have no own marks, so assess their three TERM cards instead. */
async function assessedCount(report, user) {
  const type = cardType(report);
  if (type !== 'ANNUAL') {
    return report.marks.filter((mark) => effectiveScoreFor(mark, type) !== null).length;
  }
  const termCards = await prisma.reportCard.findMany({
    where: {
      campusId: user.campusId,
      studentId: report.studentId,
      year: report.year,
      term: { in: ['TERM1', 'TERM2', 'TERM3'] }
    },
    include: { marks: true }
  });
  return termCards
    .filter((card) => !card.type || card.type === 'TERM')
    .reduce(
      (total, card) =>
        total + card.marks.filter((mark) => effectiveScoreFor(mark, 'TERM') !== null).length,
      0
    );
}

router.get(
  '/completeness',
  asyncHandler(async (req, res) => {
    if (!['SUPER_ADMIN', 'DOS', 'HEAD_TEACHER'].includes(req.user.role)) {
      throw new HttpError(403, 'Only the DOS, Head Teacher or Super Admin can view assessment completeness.');
    }
    const data = completenessSchema.parse({
      ...(req.query.classId ? { classId: String(req.query.classId) } : {}),
      ...(req.query.term ? { term: String(req.query.term) } : {}),
      year: Number(req.query.year || new Date().getFullYear()),
      type: req.query.type ? String(req.query.type) : 'TERM'
    });

    const term = data.type === 'ANNUAL' ? 'ANNUAL' : data.term;
    let classIds = [];
    if (data.classId) {
      await assertClassAccess(req.user, data.classId);
      classIds = [data.classId];
    } else {
      const allowed = await allowedClassIds(req.user);
      classIds = allowed || [];
      if (!allowed) {
        const all = await prisma.schoolClass.findMany({ where: { campusId: req.user.campusId }, select: { id: true } });
        classIds = all.map((c) => c.id);
      }
    }

    const classes = await prisma.schoolClass.findMany({
      where: { campusId: req.user.campusId, id: { in: classIds } },
      orderBy: [{ level: 'asc' }, { name: 'asc' }]
    });
    const settings = await getSettings(req.user.campusId);

    // Load students, subjects and cards once for every selected class instead
    // of repeating the same queries inside the class loop.
    const markSelect = { caScore: true, examScore: true, midtermScore: true, reason: true, subjectId: true };
    const [studentRows, subjectRows, allCards] = await Promise.all([
      prisma.student.findMany({
        where: { campusId: req.user.campusId, classId: { in: classIds }, isActive: true },
        select: { id: true, code: true, firstName: true, lastName: true, classId: true }
      }),
      prisma.subject.findMany({
        where: { campusId: req.user.campusId, isActive: true },
        select: { id: true, name: true, code: true, levels: true, caMax: true, examMax: true, levelMaxes: true }
      }),
      prisma.reportCard.findMany({
        where:
          data.type === 'ANNUAL'
            ? {
                campusId: req.user.campusId,
                classId: { in: classIds },
                year: data.year,
                term: { in: ['TERM1', 'TERM2', 'TERM3'] }
              }
            : {
                campusId: req.user.campusId,
                classId: { in: classIds },
                term,
                year: data.year,
                type: data.type
              },
        include: {
          marks: { where: { campusId: req.user.campusId }, select: markSelect }
        }
      })
    ]);
    const studentsByClass = new Map();
    for (const student of studentRows) {
      if (!studentsByClass.has(student.classId)) studentsByClass.set(student.classId, []);
      studentsByClass.get(student.classId).push(student);
    }
    const cardsByClass = new Map();
    for (const card of allCards) {
      if (!cardsByClass.has(card.classId)) cardsByClass.set(card.classId, []);
      cardsByClass.get(card.classId).push(card);
    }

    const results = [];
    for (const schoolClass of classes) {
      const students = studentsByClass.get(schoolClass.id) || [];
      const subjects = subjectRows.filter(
        (subject) => Array.isArray(subject.levels) && subject.levels.includes(schoolClass.level)
      );

      if (data.type === 'ANNUAL') {
        const termCards = cardsByClass.get(schoolClass.id) || [];
        const byStudentTerm = new Map();
        for (const card of termCards.filter((c) => !c.type || c.type === 'TERM')) {
          const key = `${card.studentId}|${card.term}`;
          byStudentTerm.set(key, card);
        }
        const missing = students.map((student) => {
          const termCards = ['TERM1', 'TERM2', 'TERM3']
            .map((t) => byStudentTerm.get(`${student.id}|${t}`))
            .filter(Boolean);
          const missingTerms = ['TERM1', 'TERM2', 'TERM3'].filter((t) => {
            const card = byStudentTerm.get(`${student.id}|${t}`);
            return !card || !card.marks.some((m) => m.caScore !== null || m.examScore !== null || m.midtermScore !== null);
          });
          if (!missingTerms.length) return null;
          const status = termCards.reduce(
            (strongest, card) =>
              (STATUS_PRIORITY[card.status] || 0) > (STATUS_PRIORITY[strongest] || 0) ? card.status : strongest,
            'DRAFT'
          );
          return {
            ...student,
            missingTerms,
            hasReport: termCards.length > 0,
            status: termCards.length ? status : null
          };
        }).filter(Boolean);
        results.push({
          classId: schoolClass.id,
          className: schoolClass.name,
          level: schoolClass.level,
          studentCount: students.length,
          subjectCount: subjects.length,
          missingCount: missing.length,
          missing
        });
        continue;
      }

      const cards = cardsByClass.get(schoolClass.id) || [];
      const cardByStudent = new Map(cards.map((card) => [card.studentId, card]));
      const missing = [];
      for (const student of students) {
        const card = cardByStudent.get(student.id);
        const marks = card?.marks || [];
        const missingSubjects = subjects.filter((subject) => {
          const mark = marks.find((m) => m.subjectId === subject.id);
          if (!mark) return true;
          const hasScore = mark.caScore !== null || mark.examScore !== null || (data.type === 'MIDTERM' && mark.midtermScore !== null);
          const hasReason = !!String(mark.reason || '').trim();
          return !hasScore && !hasReason;
        }).map((subject) => ({ id: subject.id, name: subject.name, code: subject.code }));
        if (missingSubjects.length || !card) {
          missing.push({
            ...student,
            missingSubjects,
            hasReport: Boolean(card),
            status: card?.status || null
          });
        }
      }
      results.push({
        classId: schoolClass.id,
        className: schoolClass.name,
        level: schoolClass.level,
        studentCount: students.length,
        subjectCount: subjects.length,
        missingCount: missing.length,
        missing
      });
    }

    res.json({ term, year: data.year, type: data.type, classes: results });
  })
);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    if (isDos(req.user)) {
      // DOS is read-only and may only see reports after approval.
      req.query.status = 'APPROVED';
    }
    const { classId, level, status, search } = req.query;
    const term = req.query.term ? resultTermSchema.parse(req.query.term) : undefined;
    const type = req.query.type ? reportTypeSchema.parse(req.query.type) : undefined;
    const year = req.query.year ? Number(req.query.year) : undefined;
    const page = Math.max(1, Number(req.query.page || 1));
    const pageSize = Math.min(200, Math.max(5, Number(req.query.pageSize || 25)));

    const accessible = await allowedClassIds(req.user);
    if (classId && !accessible.includes(String(classId))) {
      throw new HttpError(403, 'You do not have access to this class.');
    }

    const settings = await getSettings(req.user.campusId);
    const where = {
      campusId: req.user.campusId,
      ...(classId ? { classId: String(classId) } : { classId: { in: accessible } }),
      ...(term ? { term } : {}),
      ...(type ? { type } : {}),
      ...(year ? { year } : {}),
      ...(status ? { status: statusSchema.parse(status) } : {}),
      ...(level ? { class: { level, campusId: req.user.campusId } } : {}),
      ...(search
        ? {
            student: {
              campusId: req.user.campusId,
              OR: [
                { firstName: { contains: String(search), mode: 'insensitive' } },
                { lastName: { contains: String(search), mode: 'insensitive' } },
                { code: { contains: String(search), mode: 'insensitive' } }
              ]
            }
          }
        : {})
    };

    // Ranks are computed for every class/term/year/type group before paging,
    // so page 2 still shows the correct class positions.
    const cards = await prisma.reportCard.findMany({
      where,
      include: {
        student: true,
        class: true,
        marks: {
          where: { campusId: req.user.campusId },
          include: { subject: true }
        }
      },
      orderBy: [{ year: 'desc' }, { term: 'desc' }, { student: { lastName: 'asc' } }]
    });

    const groups = new Map();
    for (const card of cards) {
      const key = groupKey(card.classId, card.term, card.year, cardType(card));
      if (!groups.has(key)) {
        groups.set(key, {
          classId: card.classId,
          term: card.term,
          year: card.year,
          type: cardType(card),
          cards: []
        });
      }
      groups.get(key).cards.push(card);
    }
    // Rank the cards already in memory instead of re-reading each group.
    // Annual ranking depends on TERM cards, so keep the dedicated path for it.
    const rankedEntries = await Promise.all(
      [...groups.entries()].map(async ([key, group]) => [
        key,
        group.type === 'ANNUAL'
          ? await positionsFor(req.user.campusId, group.classId, group.term, group.year, settings, group.type)
          : rankCards(group.cards, settings, group.type)
      ])
    );
    const positionsByGroup = new Map(rankedEntries);

    const reports = cards.map((card) => {
      const cardTypeName = cardType(card);
      const summary = summariseMarks(card.marks, card.class?.level, settings, cardTypeName);
      const ranking =
        positionsByGroup.get(groupKey(card.classId, card.term, card.year, cardTypeName)) ||
        { positions: new Map(), outOf: 0 };
      return {
        id: card.id,
        student: {
          id: card.student?.id,
          code: card.student?.code,
          fullName: fullName(card.student) || card.studentName || ''
        },
        code: card.student?.code,
        className: card.class?.name,
        level: card.class?.level,
        bandOnly: isNurseryBandOnly(card.class?.level, card.class?.name),
        term: card.term,
        year: card.year,
        type: cardTypeName,
        typeLabel: reportTypeLabel(cardTypeName),
        status: card.status,
        average: summary.average,
        grade: summary.grade,
        band: summary.band,
        subjectsAssessed: summary.subjectsAssessed,
        position: ranking.positions.get(card.id) || null,
        outOf: ranking.outOf,
        updatedAt: card.updatedAt
      };
    });
    sortByPosition(reports);

    res.json({
      reports: reports.slice((page - 1) * pageSize, page * pageSize),
      pagination: { page, pageSize, total: reports.length, pages: Math.max(1, Math.ceil(reports.length / pageSize)) }
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const report = await buildAndCheck(req.params.id, req.user);
    const settings = await getSettings(req.user.campusId);
    const payload = await buildReportPayload(report.id, settings);
    res.json({ report: payload });
  })
);

router.get(
  '/:id/pdf',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user, 'DOS can only view approved reports and cannot download them.');
    if (!['SUPER_ADMIN', 'HEAD_TEACHER'].includes(req.user.role)) {
      throw new HttpError(403, 'Only the Head Teacher or Super Admin can download report cards.');
    }
    const report = await buildAndCheck(req.params.id, req.user);
    const settings = await getSettings(req.user.campusId);
    const payload = await buildReportPayload(report.id, settings);
    const buffer = await buildReportPdf(payload, settings);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pdfFileName(payload)}"`);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);
  })
);

router.post(
  '/generate',
  asyncHandler(async (req, res) => {
    if (!['SUPER_ADMIN', 'HEAD_TEACHER'].includes(req.user.role)) {
      throw new HttpError(403, 'Only the Head Teacher or Super Admin can generate report cards.');
    }
    const data = generateSchema.parse(req.body);
    await assertClassAccess(req.user, data.classId);

    const term = data.type === 'ANNUAL' ? 'ANNUAL' : data.term;
    const schoolClass = await prisma.schoolClass.findFirst({
      where: { id: data.classId, campusId: req.user.campusId }
    });
    if (!schoolClass) throw new HttpError(404, 'Class not found.');

    const campusId = req.user.campusId;
    const settings = await getSettings(campusId);
    const [students, subjects, existing] = await Promise.all([
      prisma.student.findMany({
        where: { campusId, classId: data.classId, isActive: true }
      }),
      // Subject.levels is an array - filter the level array in JS.
      prisma.subject.findMany({
        where: { campusId, isActive: true },
        orderBy: { position: 'asc' }
      }).then((rows) =>
        rows.filter(
          (subject) => Array.isArray(subject.levels) && subject.levels.includes(schoolClass.level)
        )
      ),
      prisma.reportCard.findMany({
        where: { campusId, classId: data.classId, term, year: data.year },
        select: { studentId: true, type: true }
      })
    ]);

    const existingStudents = new Set(
      existing.filter((card) => cardType(card) === data.type).map((card) => card.studentId)
    );

    let created = 0;
    let locked = 0;
    const submittedAt = new Date();
    await prisma.$transaction(async (tx) => {
      // Read the class once, then create/update in batches instead of issuing
      // two or three queries per student.
      const existingCards = await tx.reportCard.findMany({
        where: { campusId, classId: data.classId, term, year: data.year },
        select: { id: true, studentId: true, type: true, studentName: true }
      });
      const cardKey = (studentId, type) => `${studentId}|${type}`;
      const cardByKey = new Map(
        existingCards.map((card) => [cardKey(card.studentId, cardType(card)), card])
      );

      const newCards = [];
      for (const student of students) {
        const existingCard = cardByKey.get(cardKey(student.id, data.type));
        if (!existingCard) {
          newCards.push({
            id: randomUUID(),
            campusId,
            studentId: student.id,
            classId: data.classId,
            term,
            year: data.year,
            type: data.type,
            studentName: fullName(student),
            createdById: req.user.id,
            status: 'SUBMITTED',
            submittedById: req.user.id,
            submittedAt
          });
        } else {
          // Keep legacy denormalised name in sync with the live student record.
          const liveName = fullName(student);
          if (liveName && existingCard.studentName !== liveName) {
            await tx.reportCard.update({
              where: { id: existingCard.id },
              data: { studentName: liveName }
            });
          }
        }
      }
      if (newCards.length) {
        await tx.reportCard.createMany({ data: newCards });
        created = newCards.length;
      }

      if (subjects.length && data.type !== 'ANNUAL') {
        const typedCards = await tx.reportCard.findMany({
          where: { campusId, classId: data.classId, term, year: data.year, type: data.type },
          select: { id: true }
        });
        const cardIds = typedCards.map((card) => card.id);
        if (cardIds.length) {
          const existingMarks = await tx.mark.findMany({
            where: { campusId, reportCardId: { $in: cardIds } },
            select: { reportCardId: true, subjectId: true }
          });
          const haveMark = new Set(
            existingMarks.map((mark) => `${mark.reportCardId}|${mark.subjectId}`)
          );
          const missingMarks = [];
          for (const card of typedCards) {
            for (const subject of subjects) {
              if (!haveMark.has(`${card.id}|${subject.id}`)) {
                missingMarks.push({
                  id: randomUUID(),
                  campusId,
                  reportCardId: card.id,
                  subjectId: subject.id
                });
              }
            }
          }
          if (missingMarks.length) {
            await tx.mark.createMany({ data: missingMarks });
          }
        }
      }

      // Generating reports closes the marking period. Both TERM and MIDTERM
      // cards (or the whole year for ANNUAL) are submitted together because
      // they read from the same marks.
      const related = await tx.reportCard.findMany({
        where: {
          campusId,
          classId: data.classId,
          year: data.year,
          ...(term === 'ANNUAL' ? {} : { term })
        },
        select: { id: true, status: true }
      });
      // Newly created cards are already SUBMITTED; count them as locked too.
      locked = related.filter((item) => item.status !== 'APPROVED').length;
      const drafts = related.filter((item) => item.status === 'DRAFT').map((item) => item.id);
      if (drafts.length) {
        await tx.reportCard.updateMany({
          where: { id: { in: drafts } },
          data: {
            campusId,
            status: 'SUBMITTED',
            submittedById: req.user.id,
            submittedAt
          }
        });
      }
    });

    const allCards = await prisma.reportCard.findMany({
      where: { campusId, classId: data.classId, term, year: data.year },
      include: {
        class: true,
        student: true,
        marks: { where: { campusId }, include: { subject: true } }
      }
    });
    const groupCards = allCards.filter((card) => cardType(card) === data.type);
    const { positions, outOf } = await positionsFor(
      campusId,
      data.classId,
      term,
      data.year,
      settings,
      data.type
    );
    const reports = sortByPosition(
      groupCards.map((card) => {
        const summary = summariseMarks(card.marks, card.class?.level, settings, data.type);
        return {
          id: card.id,
          studentId: card.studentId,
          studentName: fullName(card.student) || card.studentName || '',
          code: card.student?.code,
          className: card.class?.name,
          type: data.type,
          typeLabel: reportTypeLabel(data.type),
          term,
          year: data.year,
          status: card.status,
          average: summary.average,
          grade: summary.grade,
          position: positions.get(card.id) || null,
          outOf
        };
      })
    );

    await writeAudit(req, {
      action: 'GENERATE',
      entity: 'ReportCard',
      entityId: `${data.classId}:${term}:${data.year}:${data.type}`,
      description: `Generated ${created} ${data.type} report card(s) for ${schoolClass.name}, ${term} ${data.year}; ${locked} card(s) locked for approval.`,
      after: {
        campusId,
        classId: data.classId,
        term,
        year: data.year,
        type: data.type,
        created,
        locked
      }
    });

    res.status(201).json({
      message: `${created} ${data.type} report card(s) generated${
        existingStudents.size ? `, ${existingStudents.size} already existed` : ''
      }${locked ? `, ${locked} locked for approval` : ''}.`,
      created,
      locked,
      skipped: existingStudents.size,
      schoolName: settings.schoolName,
      reports
    });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    // Comments stay in the database for the audit trail but are never exposed.
    assertNotDosWrite(req.user);
    const data = detailsSchema.parse(req.body);
    const report = await buildAndCheck(req.params.id, req.user);

    if (report.status !== 'DRAFT' && req.user.role === 'TEACHER') {
      throw new HttpError(
        403,
        'This report is locked after generation. Ask the Head Teacher or Super Admin to reject it before making changes.'
      );
    }

    const update = { campusId: req.user.campusId };
    if (['SUPER_ADMIN', 'DOS', 'HEAD_TEACHER', 'TEACHER'].includes(req.user.role)) {
      if (data.teacherComment !== undefined) update.teacherComment = data.teacherComment || null;
    }
    if (['SUPER_ADMIN', 'DOS', 'HEAD_TEACHER'].includes(req.user.role)) {
      if (data.dosComment !== undefined) update.dosComment = data.dosComment || null;
    }
    if (['SUPER_ADMIN', 'HEAD_TEACHER'].includes(req.user.role)) {
      if (data.headComment !== undefined) update.headComment = data.headComment || null;
    }

    const updated = await prisma.reportCard.update({
      where: { id: report.id, campusId: req.user.campusId },
      data: update
    });

    await writeAudit(req, {
      action: 'UPDATE',
      entity: 'ReportCard',
      entityId: report.id,
      description: `Updated report details for ${report.student.firstName} ${report.student.lastName} (${report.term} ${report.year}).`,
      before: {
        campusId: req.user.campusId,
        teacherComment: report.teacherComment,
        dosComment: report.dosComment,
        headComment: report.headComment
      },
      after: update
    });

    res.json({ message: 'Report details saved.', report: { id: updated.id } });
  })
);

router.post(
  '/:id/submit',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    const report = await buildAndCheck(req.params.id, req.user);
    if (report.status === 'APPROVED') throw new HttpError(400, 'This report is already approved.');
    if (report.status !== 'DRAFT' && req.user.role === 'TEACHER') {
      throw new HttpError(403, 'This report was already submitted by generation and is locked.');
    }
    const assessed = await assessedCount(report, req.user);
    if (!assessed) throw new HttpError(400, 'Record at least one assessment score before submitting.');

    await prisma.reportCard.update({
      where: { id: report.id, campusId: req.user.campusId },
      data: {
        campusId: req.user.campusId,
        status: 'SUBMITTED',
        submittedById: req.user.id,
        submittedAt: new Date(),
        approvedById: null,
        approvedAt: null
      }
    });

    await writeAudit(req, {
      action: 'SUBMIT',
      entity: 'ReportCard',
      entityId: report.id,
      description: `Submitted report for verification: ${report.student.firstName} ${report.student.lastName}, ${report.term} ${report.year}.`,
      after: { status: 'SUBMITTED' }
    });

    res.json({ message: 'Report submitted for verification.' });
  })
);

router.post(
  '/:id/approve',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    if (!canApprove(req.user)) {
      throw new HttpError(403, 'Only the DOS, Head Teacher or Super Admin can approve reports.');
    }
    const report = await buildAndCheck(req.params.id, req.user);
    const assessed = await assessedCount(report, req.user);
    if (!assessed) throw new HttpError(400, 'This report has no assessment scores to approve.');

    await prisma.reportCard.update({
      where: { id: report.id, campusId: req.user.campusId },
      data: {
        campusId: req.user.campusId,
        status: 'APPROVED',
        approvedById: req.user.id,
        approvedAt: new Date()
      }
    });

    await writeAudit(req, {
      action: 'APPROVE',
      entity: 'ReportCard',
      entityId: report.id,
      description: `Approved report for ${report.student.firstName} ${report.student.lastName}, ${report.term} ${report.year}.`,
      after: { status: 'APPROVED' }
    });

    res.json({ message: 'Report approved.' });
  })
);

router.post(
  '/:id/reject',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    if (!canReject(req.user)) {
      throw new HttpError(403, 'Only the Head Teacher or Super Admin can reject a report.');
    }
    const { comment } = reopenSchema.parse(req.body || {});
    const report = await buildAndCheck(req.params.id, req.user);
    if (report.status === 'APPROVED' && req.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(
        403,
        'This report is approved and is view only. Only the Super Admin can reject an approved report.'
      );
    }
    const where = relatedCardsWhere({
      campusId: req.user.campusId,
      studentId: report.studentId,
      classId: report.classId,
      term: report.term,
      year: report.year
    });
    const related = await prisma.reportCard.findMany({
      where,
      select: { id: true, status: true }
    });
    const beforeStatus = strongestStatus(related.map((item) => item.status));

    const update = {
      campusId: req.user.campusId,
      status: 'DRAFT',
      submittedById: null,
      submittedAt: null,
      approvedById: null,
      approvedAt: null
    };
    if (comment) {
      if (req.user.role === 'HEAD_TEACHER') update.headComment = comment;
      else update.dosComment = comment;
    }
    await prisma.reportCard.updateMany({ where, data: update });

    await writeAudit(req, {
      action: 'REJECT',
      entity: 'ReportCard',
      entityId: report.id,
      description: `Rejected and unlocked ${related.length} report card(s) for ${report.student.firstName} ${report.student.lastName}, ${report.term} ${report.year}.`,
      before: { status: beforeStatus, relatedCards: related.length },
      after: { status: 'DRAFT', relatedCards: related.length, comment: comment || null }
    });

    res.json({
      message: `Report rejected. ${related.length} report card(s) returned to draft; teachers can enter marks again.`,
      unlocked: related.length
    });
  })
);

router.post(
  '/:id/reopen',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    if (!canApprove(req.user)) {
      throw new HttpError(403, 'Only the DOS, Head Teacher or Super Admin can reopen reports.');
    }
    const { comment } = reopenSchema.parse(req.body || {});
    const report = await buildAndCheck(req.params.id, req.user);
    if (report.status === 'APPROVED' && req.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(
        403,
        'This report is approved and is view only. Only the Super Admin can reopen an approved report.'
      );
    }

    await prisma.reportCard.update({
      where: { id: report.id, campusId: req.user.campusId },
      data: {
        campusId: req.user.campusId,
        status: 'DRAFT',
        approvedById: null,
        approvedAt: null,
        dosComment: comment || report.dosComment
      }
    });

    await writeAudit(req, {
      action: 'REOPEN',
      entity: 'ReportCard',
      entityId: report.id,
      description: `Returned report to draft for ${report.student.firstName} ${report.student.lastName}, ${report.term} ${report.year}.`,
      before: { campusId: req.user.campusId, status: report.status },
      after: { campusId: req.user.campusId, status: 'DRAFT', comment: comment || null }
    });

    res.json({ message: 'Report returned to draft.' });
  })
);

router.patch(
  '/:id/marks',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    if (!canApprove(req.user)) {
      throw new HttpError(403, 'Only the DOS, Head Teacher or Super Admin can edit grades from here.');
    }
    const { marks, conductScore } = marksSchema.parse(req.body);
    const report = await buildAndCheck(req.params.id, req.user);
    if (report.status === 'APPROVED' && req.user.role !== 'SUPER_ADMIN') {
      throw new HttpError(
        403,
        'This report is approved and is view only. Only the Super Admin can change marks after approval.'
      );
    }
    const settings = await getSettings(req.user.campusId);
    if (!isTermOpen(settings, report.year, report.term)) {
      throw new HttpError(
        403,
        `${report.term.replace('TERM', 'Term ')} ${report.year} is closed. Open it in Settings before editing marks.`
      );
    }

    const subjects = await prisma.subject.findMany({
      where: {
        id: { in: marks.map((mark) => mark.subjectId) },
        campusId: req.user.campusId
      }
    });
    const subjectMap = new Map(subjects.map((subject) => [subject.id, subject]));

    const nullableNumber = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const parsed = Number(value);
      return Number.isNaN(parsed) ? null : parsed;
    };

    const invalid = marks.find((entry) => {
      const subject = subjectMap.get(entry.subjectId);
      const { caMax, examMax } = subjectMaxesForLevel(subject, report.class?.level);
      const ca = nullableNumber(entry.caScore);
      const midterm = nullableNumber(entry.midtermScore);
      const exam = nullableNumber(entry.examScore);
      return (
        (ca !== null && (ca < 0 || ca > caMax)) ||
        (midterm !== null && (midterm < 0 || midterm > 100)) ||
        (exam !== null && (exam < 0 || exam > examMax))
      );
    });
    if (invalid) {
      throw new HttpError(
        400,
        'Scores must be within subject max marks (mid-term 0-100).'
      );
    }
    const missingReason = marks.filter(
      (entry) =>
        nullableNumber(entry.caScore) === null &&
        nullableNumber(entry.examScore) === null &&
        !String(entry.reason || '').trim()
    );
    if (missingReason.length) {
      throw new HttpError(
        400,
        `Give a reason for ${missingReason.length} subject(s) without marks.`
      );
    }

    const conduct =
      conductScore === undefined ? undefined : nullableNumber(conductScore);
    if (conduct !== undefined && conduct !== null && (conduct < 0 || conduct > 40)) {
      throw new HttpError(400, 'Conduct must be between 0 and 40.');
    }

    await prisma.$transaction(async (tx) => {
      for (const entry of marks) {
        const subject = subjectMap.get(entry.subjectId);
        if (!subject) continue;
        const ca = nullableNumber(entry.caScore);
        const midterm = nullableNumber(entry.midtermScore);
        const exam = nullableNumber(entry.examScore);
        const { caMax, examMax } = subjectMaxesForLevel(subject, report.class?.level);
        // Mid-term is reported separately and never affects the weighted total.
        const total = computeTotal(ca, exam, settings, caMax, examMax);
        const percent = scorePercent(total, caMax, examMax, settings);
        const gradeInfo = gradeFor(percent, report.class.level, settings);
        const hasScore = ca !== null || exam !== null;
        const payload = {
          campusId: req.user.campusId,
          caScore: ca,
          midtermScore: midterm,
          examScore: exam,
          total,
          grade: gradeInfo.grade,
          remark: entry.remark || gradeInfo.remark,
          reason: hasScore ? null : String(entry.reason || '').trim() || null,
          competency: assessmentCompetency(report.class.level, percent, entry.competency),
          teacherId: req.user.id
        };

        const existing = await tx.mark.findFirst({
          where: {
            campusId: req.user.campusId,
            reportCardId: report.id,
            subjectId: entry.subjectId
          }
        });
        if (existing) {
          await tx.mark.update({ where: { id: existing.id }, data: payload });
        } else {
          await tx.mark.create({
            data: {
              id: randomUUID(),
              ...payload,
              reportCardId: report.id,
              subjectId: entry.subjectId
            }
          });
        }
      }
    });

    if (conduct !== undefined) {
      await prisma.reportCard.update({
        where: { id: report.id, campusId: req.user.campusId },
        data: { campusId: req.user.campusId, conductScore: conduct }
      });
    }

    await writeAudit(req, {
      action: 'UPDATE',
      entity: 'Mark',
      entityId: report.id,
      description: `Edited grades for ${report.student.firstName} ${report.student.lastName} (${report.term} ${report.year}).`,
      after: { marks, ...(conduct !== undefined ? { conductScore: conduct } : {}) }
    });

    res.json({ message: 'Grades updated.' });
  })
);

router.delete(
  '/:id',
  requireDeletePermission,
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    const report = await buildAndCheck(req.params.id, req.user);
    await prisma.reportCard.delete({ where: { id: report.id, campusId: req.user.campusId } });

    await writeAudit(req, {
      action: 'DELETE',
      entity: 'ReportCard',
      entityId: report.id,
      description: `Deleted report card for ${report.student.firstName} ${report.student.lastName}, ${report.term} ${report.year}.`,
      before: {
        campusId: req.user.campusId,
        studentId: report.studentId,
        term: report.term,
        year: report.year
      }
    });

    res.json({ message: 'Report card deleted.' });
  })
);

router.post(
  '/bulk-pdf',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user, 'DOS can only view approved reports and cannot download them.');
    if (!['SUPER_ADMIN', 'HEAD_TEACHER'].includes(req.user.role)) {
      throw new HttpError(403, 'Only the Head Teacher or Super Admin can download report cards.');
    }
    const data = generateSchema.extend({ status: statusSchema.optional() }).parse(req.body);
    await assertClassAccess(req.user, data.classId);

    const term = data.type === 'ANNUAL' ? 'ANNUAL' : data.term;
    const schoolClass = await prisma.schoolClass.findFirst({
      where: { id: data.classId, campusId: req.user.campusId }
    });
    if (!schoolClass) throw new HttpError(404, 'Class not found.');

    const cards = await prisma.reportCard.findMany({
      where: {
        campusId: req.user.campusId,
        classId: data.classId,
        term,
        year: data.year,
        ...(data.status ? { status: data.status } : {})
      },
      include: { student: true },
      orderBy: { student: { lastName: 'asc' } }
    });
    const groupCards = cards.filter((card) => cardType(card) === data.type);
    if (!groupCards.length) throw new HttpError(404, 'No report cards found for this class and term.');

    const settings = await getSettings(req.user.campusId);
    const { positions } = await positionsFor(
      req.user.campusId,
      data.classId,
      term,
      data.year,
      settings,
      data.type
    );
    groupCards.sort((a, b) => (positions.get(a.id) || 999999) - (positions.get(b.id) || 999999));

    const payloads = [];
    for (const card of groupCards) {
      payloads.push(await buildReportPayload(card.id, settings));
    }

    const pdfName = `${schoolClass.name.replace(/[^a-z0-9]+/gi, '-')}-${term}-${data.type}-${data.year}-reports.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${pdfName}"`);

    const { buildClassReportsPdf } = await import('../lib/pdf.js');
    const buffer = await buildClassReportsPdf(payloads, settings);
    res.setHeader('Content-Length', buffer.length);
    res.send(buffer);

    await writeAudit(req, {
      action: 'DOWNLOAD',
      entity: 'ReportCard',
      entityId: `${data.classId}:${term}:${data.year}:${data.type}`,
      description: `Downloaded ${payloads.length} ${data.type} report card PDF(s) for ${schoolClass.name}, ${term} ${data.year}.`,
      after: {
        campusId: req.user.campusId,
        count: payloads.length,
        status: data.status || 'ALL'
      }
    });
  })
);

router.post(
  '/bulk-approve',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    if (!canApprove(req.user)) {
      throw new HttpError(403, 'Only the Head Teacher or Super Admin can approve reports.');
    }
    const data = z
      .object({
        classId: z.string().min(1),
        term: z.enum(['TERM1', 'TERM2', 'TERM3']).optional(),
        year: z.number().int().min(2000).max(2100),
        type: reportTypeSchema.default('TERM')
      })
      .refine((value) => value.type === 'ANNUAL' || Boolean(value.term), {
        message: 'Term is required for this report type.',
        path: ['term']
      })
      .parse(req.body);

    const campusId = req.user.campusId;
    await assertClassAccess(req.user, data.classId);
    const schoolClass = await prisma.schoolClass.findFirst({
      where: { id: data.classId, campusId }
    });
    if (!schoolClass) throw notFound('Class not found.');

    const term = data.type === 'ANNUAL' ? 'ANNUAL' : data.term;
    const settings = await getSettings(campusId);
    const cards = await prisma.reportCard.findMany({
      where: { campusId, classId: data.classId, term, year: data.year },
      include: {
        class: true,
        marks: { where: { campusId }, include: { subject: true } }
      }
    });
    const matching = cards.filter((card) => cardType(card) === data.type);
    if (!matching.length) {
      throw new HttpError(404, 'No report cards found for the selected class.');
    }

    // ANNUAL cards have no marks of their own; count the marks on the three
    // term cards so a year with results can still be approved in one go.
    let annualAssessed = null;
    if (data.type === 'ANNUAL') {
      const termCards = await prisma.reportCard.findMany({
        where: {
          campusId,
          classId: data.classId,
          year: data.year,
          term: { in: ['TERM1', 'TERM2', 'TERM3'] }
        },
        include: { marks: { where: { campusId }, include: { subject: true } } }
      });
      annualAssessed = new Map();
      for (const card of termCards.filter((item) => !item.type || item.type === 'TERM')) {
        const count = summariseMarks(card.marks, schoolClass.level, settings, 'TERM').subjectsAssessed;
        annualAssessed.set(card.studentId, (annualAssessed.get(card.studentId) || 0) + count);
      }
    }

    const now = new Date();
    let approved = 0;
    let skipped = 0;
    for (const card of matching) {
      if (card.status === 'APPROVED') {
        skipped += 1;
        continue;
      }
      const assessed = data.type === 'ANNUAL'
        ? annualAssessed.get(card.studentId) || 0
        : summariseMarks(card.marks, schoolClass.level, settings, data.type).subjectsAssessed;
      if (!assessed) {
        skipped += 1;
        continue;
      }
      await prisma.reportCard.update({
        where: { id: card.id, campusId },
        data: {
          campusId,
          status: 'APPROVED',
          approvedById: req.user.id,
          approvedAt: now
        }
      });
      approved += 1;
    }

    await writeAudit(req, {
      action: 'APPROVE',
      entity: 'ReportCard',
      entityId: `${data.classId}:${term}:${data.year}:${data.type}`,
      description: `Bulk approved ${approved} ${data.type} report card(s) for ${schoolClass.name}, ${term} ${data.year}; ${skipped} skipped.`,
      after: {
        campusId,
        classId: data.classId,
        term,
        year: data.year,
        type: data.type,
        matched: matching.length,
        approved,
        skipped
      }
    });

    res.json({
      message: `${approved} report card(s) approved.${skipped ? ` ${skipped} skipped (already approved or no scores).` : ''}`,
      approved,
      skipped,
      matched: matching.length
    });
  })
);

router.post(
  '/bulk-reject',
  asyncHandler(async (req, res) => {
    assertNotDosWrite(req.user);
    if (!canReject(req.user)) {
      throw new HttpError(403, 'Only the Head Teacher or Super Admin can reject reports.');
    }
    const data = z
      .object({
        classId: z.string().min(1).optional(),
        term: z.enum(['TERM1', 'TERM2', 'TERM3']).optional(),
        year: z.number().int().min(2000).max(2100),
        type: reportTypeSchema.default('TERM'),
        status: statusSchema.optional(),
        comment: z.string().trim().max(400).optional()
      })
      .refine((value) => value.type === 'ANNUAL' || Boolean(value.term), {
        message: 'Term is required for this report type.',
        path: ['term']
      })
      .parse(req.body);

    const campusId = req.user.campusId;
    const term = data.type === 'ANNUAL' ? 'ANNUAL' : data.term;

    let classIds = [];
    if (data.classId) {
      await assertClassAccess(req.user, data.classId);
      classIds = [data.classId];
    } else {
      const allowed = await allowedClassIds(req.user);
      if (allowed && allowed.length === 0) {
        throw new HttpError(403, 'You do not have class access for this action.');
      }
      if (allowed) {
        classIds = allowed;
      } else {
        const classes = await prisma.schoolClass.findMany({
          where: { campusId },
          select: { id: true }
        });
        classIds = classes.map((item) => item.id);
      }
    }
    if (!classIds.length) throw new HttpError(404, 'No classes found for this action.');

    const cards = await prisma.reportCard.findMany({
      where: {
        campusId,
        classId: { in: classIds },
        term,
        year: data.year,
        ...(data.status ? { status: data.status } : {})
      },
      select: { id: true, studentId: true, classId: true, term: true, year: true, status: true, type: true }
    });
    const matching = cards.filter((card) => cardType(card) === data.type);
    if (!matching.length) throw new HttpError(404, 'No report cards found for the selected filters.');
    if (req.user.role !== 'SUPER_ADMIN' && matching.some((card) => card.status === 'APPROVED')) {
      throw new HttpError(
        403,
        'Approved reports are view only. Only the Super Admin can reject reports after approval.'
      );
    }

    const groups = new Map();
    for (const card of matching) {
      const key = `${card.studentId}|${card.classId}|${card.term}|${card.year}`;
      if (!groups.has(key)) groups.set(key, card);
    }

    const update = {
      campusId,
      status: 'DRAFT',
      submittedById: null,
      submittedAt: null,
      approvedById: null,
      approvedAt: null
    };
    if (data.comment) {
      if (req.user.role === 'HEAD_TEACHER') update.headComment = data.comment;
      else update.dosComment = data.comment;
    }

    let unlocked = 0;
    for (const card of groups.values()) {
      const where = relatedCardsWhere({
        campusId,
        studentId: card.studentId,
        classId: card.classId,
        term: card.term,
        year: card.year
      });
      const result = await prisma.reportCard.updateMany({ where, data: update });
      unlocked += Number(result?.count || 0);
    }

    await writeAudit(req, {
      action: 'REJECT',
      entity: 'ReportCard',
      entityId: data.classId || 'BULK',
      description: `Bulk rejected ${matching.length} selected ${data.type} report card(s) across ${classIds.length} class(es), ${term} ${data.year}; ${unlocked} related card(s) returned to draft.`,
      after: {
        campusId,
        classId: data.classId || null,
        classCount: classIds.length,
        term,
        year: data.year,
        type: data.type,
        status: data.status || 'ALL',
        matched: matching.length,
        unlocked,
        comment: data.comment || null
      }
    });

    res.json({
      message: `${matching.length} report card(s) matched; ${unlocked} related card(s) returned to draft.`,
      matched: matching.length,
      unlocked
    });
  })
);

export default router;
