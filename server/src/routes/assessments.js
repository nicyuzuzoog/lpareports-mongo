import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { asyncHandler, HttpError } from '../lib/http.js';
import { writeAudit } from '../lib/audit.js';
import {
  assessmentCompetency,
  computeTotal,
  gradeFor,
  scorePercent,
  subjectMaxesForLevel
} from '../lib/grading.js';
import { getSettings, isTermOpen } from '../lib/settings.js';
import {
  authenticate,
  assertClassAccess,
  teacherAssignmentPairs,
  teacherSubjectIdsForClass
} from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const termSchema = z.enum(['TERM1', 'TERM2', 'TERM3']);
const STATUS_PRIORITY = { DRAFT: 0, SUBMITTED: 1, APPROVED: 2 };

const recordSchema = z.object({
  studentId: z.string().min(1),
  caScore: z.union([z.number(), z.string(), z.null()]).optional(),
  // Reported separately for MIDTERM reports; excluded from the weighted total.
  midtermScore: z.union([z.number(), z.string(), z.null()]).optional(),
  examScore: z.union([z.number(), z.string(), z.null()]).optional(),
  competency: z.string().trim().max(80).optional().nullable(),
  remark: z.string().trim().max(120).optional().nullable(),
  reason: z.string().trim().max(120).optional().nullable(),
  // Conduct is per report card, out of 40, and is not part of the subject total.
  conductScore: z.union([z.number(), z.string(), z.null()]).optional()
});

const bulkSchema = z.object({
  classId: z.string().min(1),
  subjectId: z.string().min(1),
  term: termSchema,
  year: z.number().int().min(2000).max(2100),
  records: z.array(recordSchema).max(300)
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { classId, subjectId } = req.query;
    const term = termSchema.parse(req.query.term || 'TERM1');
    const year = Number(req.query.year || new Date().getFullYear());
    if (!classId) throw new HttpError(400, 'Select a class.');

    await assertClassAccess(req.user, String(classId));

    const schoolClass = await prisma.schoolClass.findFirst({
      where: { id: String(classId), campusId: req.user.campusId }
    });
    if (!schoolClass) throw new HttpError(404, 'Class not found.');
    const canEditConduct = req.user.role === 'SUPER_ADMIN' || schoolClass.classTeacherId === req.user.id;

    // Subject.levels is stored as an array; filter it in JavaScript.
    let subjects = await prisma.subject.findMany({
      where: {
        campusId: req.user.campusId,
        isActive: true
      },
      orderBy: [{ position: 'asc' }, { name: 'asc' }]
    });
    subjects = subjects.filter(
      (subject) => Array.isArray(subject.levels) && subject.levels.includes(schoolClass.level)
    );

    if (req.user.role === 'TEACHER') {
      const assigned = teacherSubjectIdsForClass(req.user, String(classId));
      subjects = subjects.filter((subject) => assigned.includes(subject.id));
    }

    if (subjectId) {
      const selected = subjects.find((subject) => subject.id === String(subjectId));
      if (!selected) throw new HttpError(403, 'You are not assigned to teach this subject in this class.');
    }

    const students = await prisma.student.findMany({
      where: { campusId: req.user.campusId, classId: String(classId), isActive: true },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }]
    });

    const cards = await prisma.reportCard.findMany({
      where: { campusId: req.user.campusId, classId: String(classId), term, year },
      include: { marks: { where: { campusId: req.user.campusId } } }
    });
    const cardByStudent = new Map(
      cards
        .filter((card) => !card.type || card.type === 'TERM')
        .map((card) => [card.studentId, card])
    );
    // MIDTERM and TERM cards share the same marks. Show the strictest status
    // so a generated MIDTERM report also locks this marks grid.
    const statusByStudent = new Map();
    for (const card of cards) {
      const current = statusByStudent.get(card.studentId);
      if (!current || (STATUS_PRIORITY[card.status] || 0) > (STATUS_PRIORITY[current] || 0)) {
        statusByStudent.set(card.studentId, card.status);
      }
    }

    res.json({
      class: { id: schoolClass.id, name: schoolClass.name, level: schoolClass.level },
      canEditConduct,
      subjects: subjects.map((subject) => {
        const maxes = subjectMaxesForLevel(subject, schoolClass.level);
        return {
          id: subject.id,
          name: subject.name,
          code: subject.code,
          caMax: maxes.caMax,
          examMax: maxes.examMax
        };
      }),
      students: students.map((student) => {
        const card = cardByStudent.get(student.id);
        const mark = subjectId
          ? card?.marks.find((entry) => entry.subjectId === String(subjectId))
          : null;
        return {
          id: student.id,
          code: student.code,
          fullName: [student.firstName, student.otherNames, student.lastName].filter(Boolean).join(' '),
          reportCardId: card?.id || null,
          reportStatus: statusByStudent.get(student.id) || null,
          termStatus: card?.status || null,
          conductScore: card?.conductScore ?? null,
          mark: mark
            ? {
                id: mark.id,
                caScore: mark.caScore,
                midtermScore: mark.midtermScore ?? null,
                examScore: mark.examScore,
                total: mark.total,
                grade: mark.grade,
                competency: mark.competency,
                remark: mark.remark,
                reason: mark.reason ?? null
              }
            : null
        };
      }),
      term,
      year
    });
  })
);

router.post(
  '/bulk',
  asyncHandler(async (req, res) => {
    const data = bulkSchema.parse(req.body);
    await assertClassAccess(req.user, data.classId);

    const schoolClass = await prisma.schoolClass.findFirst({
      where: { id: data.classId, campusId: req.user.campusId }
    });
    if (!schoolClass) throw new HttpError(404, 'Class not found.');
    const canEditConduct = req.user.role === 'SUPER_ADMIN' || schoolClass.classTeacherId === req.user.id;

    const subject = await prisma.subject.findFirst({
      where: { id: data.subjectId, campusId: req.user.campusId }
    });
    if (!subject) throw new HttpError(404, 'Subject not found.');
    if (!subject.levels.includes(schoolClass.level)) {
      throw new HttpError(400, `${subject.name} is not offered at ${schoolClass.name}.`);
    }

    if (
      req.user.role === 'TEACHER' &&
      !teacherAssignmentPairs(req.user).some(
        (pair) => pair.classId === data.classId && pair.subjectId === subject.id
      )
    ) {
      throw new HttpError(
        403,
        'You are not assigned to teach this subject in this class.'
      );
    }

    const studentIds = data.records.map((record) => record.studentId);
    const validStudents = await prisma.student.findMany({
      where: {
        id: { in: studentIds },
        campusId: req.user.campusId,
        classId: data.classId
      },
      select: { id: true, firstName: true, otherNames: true, lastName: true }
    });
    if (validStudents.length !== new Set(studentIds).size) {
      throw new HttpError(400, 'One or more students do not belong to the selected class.');
    }

    const settings = await getSettings(req.user.campusId);
    if (!isTermOpen(settings, data.year, data.term)) {
      throw new HttpError(
        403,
        `${data.term.replace('TERM', 'Term ')} ${data.year} is closed. Open it in Settings before entering marks.`
      );
    }
    const existingCards = await prisma.reportCard.findMany({
      where: {
        campusId: req.user.campusId,
        classId: data.classId,
        term: data.term,
        year: data.year
      },
      select: { id: true, studentId: true, status: true, type: true }
    });
    const statusByStudent = new Map();
    for (const card of existingCards) {
      const current = statusByStudent.get(card.studentId);
      if (!current || (STATUS_PRIORITY[card.status] || 0) > (STATUS_PRIORITY[current] || 0)) {
        statusByStudent.set(card.studentId, card.status);
      }
    }

    if (
      req.user.role !== 'SUPER_ADMIN' &&
      data.records.some((record) =>
        existingCards.some(
          (card) =>
            card.studentId === record.studentId &&
            (!card.type || card.type === 'TERM') &&
            card.status === 'APPROVED'
        )
      )
    ) {
      throw new HttpError(
        403,
        'One or more term reports are approved and are view only. Only the Super Admin can change marks after approval.'
      );
    }

    if (
      req.user.role === 'TEACHER' &&
      data.records.some((record) => {
        const status = statusByStudent.get(record.studentId);
        return status && status !== 'DRAFT';
      })
    ) {
      throw new HttpError(
        403,
        'One or more reports are locked after generation. Ask the Head Teacher or Super Admin to reject them before entering marks.'
      );
    }

    let saved = 0;

    const studentNames = new Map(
      validStudents.map((student) => [
        student.id,
        [student.firstName, student.otherNames, student.lastName].filter(Boolean).join(' ')
      ])
    );
    const nullableNumber = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const parsed = Number(value);
      return Number.isNaN(parsed) ? null : parsed;
    };

    const { caMax, examMax } = subjectMaxesForLevel(subject, schoolClass.level);
    // Only the class teacher (or Super Admin) may enter conduct.
    if (data.records.some((record) => record.conductScore !== undefined) && !canEditConduct) {
      throw new HttpError(403, 'Only the class teacher can enter conduct marks for this class.');
    }
    for (const record of data.records) {
      const studentName = studentNames.get(record.studentId) || 'A student';
      const ca = nullableNumber(record.caScore);
      const midterm = nullableNumber(record.midtermScore);
      const exam = nullableNumber(record.examScore);
      const conduct = record.conductScore === undefined ? null : nullableNumber(record.conductScore);
      if (record.caScore !== undefined && record.caScore !== null && record.caScore !== '' && ca === null) {
        throw new HttpError(400, `Invalid coursework mark for ${studentName}.`);
      }
      if (record.examScore !== undefined && record.examScore !== null && record.examScore !== '' && exam === null) {
        throw new HttpError(400, `Invalid exam mark for ${studentName}.`);
      }
      if (record.conductScore !== undefined && record.conductScore !== null && record.conductScore !== '' && conduct === null) {
        throw new HttpError(400, `Invalid conduct score for ${studentName}.`);
      }
      if (ca !== null && (ca < 0 || ca > caMax)) {
        throw new HttpError(400, `Coursework for ${studentName} must be between 0 and ${caMax}.`);
      }
      if (exam !== null && (exam < 0 || exam > examMax)) {
        throw new HttpError(400, `Exam for ${studentName} must be between 0 and ${examMax}.`);
      }
      if (midterm !== null && (midterm < 0 || midterm > 100)) {
        throw new HttpError(400, `Mid-term for ${studentName} must be between 0 and 100.`);
      }
      if (record.conductScore !== undefined && conduct !== null && (conduct < 0 || conduct > 40)) {
        throw new HttpError(400, `Conduct for ${studentName} must be between 0 and 40.`);
      }
    }

    const missingReasonStudents = data.records
      .filter((record) => {
        const hasScore =
          nullableNumber(record.caScore) !== null || nullableNumber(record.examScore) !== null;
        return !hasScore && !String(record.reason || '').trim();
      })
      .map((record) => studentNames.get(record.studentId) || 'Unnamed student');
    if (missingReasonStudents.length) {
      throw new HttpError(
        400,
        `Give a reason for students without marks: ${missingReasonStudents.slice(0, 3).join(', ')}${missingReasonStudents.length > 3 ? '…' : ''}.`
      );
    }

    await prisma.$transaction(async (tx) => {
      // Prefetch cards and existing marks for the whole class/subject to avoid
      // per-student round-trips on Atlas.
      const cards = await tx.reportCard.findMany({
        where: {
          campusId: req.user.campusId,
          classId: data.classId,
          term: data.term,
          year: data.year
        },
        select: { id: true, studentId: true, type: true }
      });
      const termCardByStudent = new Map(
        cards
          .filter((candidate) => !candidate.type || candidate.type === 'TERM')
          .map((card) => [card.studentId, card])
      );

      const createCards = [];
      for (const record of data.records) {
        if (termCardByStudent.has(record.studentId)) continue;
        const id = randomUUID();
        const card = {
          id,
          campusId: req.user.campusId,
          studentId: record.studentId,
          classId: data.classId,
          term: data.term,
          year: data.year,
          type: 'TERM',
          studentName: studentNames.get(record.studentId) || '',
          createdById: req.user.id,
          status: 'DRAFT'
        };
        createCards.push(card);
        termCardByStudent.set(record.studentId, { id, studentId: record.studentId, type: 'TERM' });
      }
      if (createCards.length) {
        await tx.reportCard.createMany({ data: createCards });
      }

      const cardIds = [...new Set([...termCardByStudent.values()].map((card) => card.id))];
      const existingMarks = cardIds.length
        ? await tx.mark.findMany({
            where: {
              campusId: req.user.campusId,
              reportCardId: { in: cardIds },
              subjectId: data.subjectId
            },
            select: { id: true, reportCardId: true }
          })
        : [];
      const markByCard = new Map(existingMarks.map((mark) => [mark.reportCardId, mark.id]));

      for (const record of data.records) {
        const card = termCardByStudent.get(record.studentId);
        if (!card) continue;

        if (record.conductScore !== undefined && canEditConduct) {
          const conduct = nullableNumber(record.conductScore);
          await tx.reportCard.update({
            where: { id: card.id },
            data: { campusId: req.user.campusId, conductScore: conduct }
          });
        }

        const caScore = nullableNumber(record.caScore);
        const midtermScore = nullableNumber(record.midtermScore);
        const examScore = nullableNumber(record.examScore);
        const hasScore = caScore !== null || examScore !== null;
        const total = computeTotal(caScore, examScore, settings, caMax, examMax);
        const percent = scorePercent(total, caMax, examMax, settings);
        const gradeInfo = gradeFor(percent, schoolClass.level, settings);

        const payload = {
          campusId: req.user.campusId,
          caScore,
          midtermScore,
          examScore,
          total,
          grade: gradeInfo.grade,
          remark: record.remark || gradeInfo.remark,
          reason: hasScore ? null : String(record.reason || '').trim() || null,
          competency: assessmentCompetency(schoolClass.level, percent, record.competency),
          teacherId: req.user.id
        };

        const existingMarkId = markByCard.get(card.id);
        if (existingMarkId) {
          await tx.mark.update({ where: { id: existingMarkId }, data: payload });
        } else {
          const id = randomUUID();
          await tx.mark.create({
            data: {
              id,
              ...payload,
              reportCardId: card.id,
              subjectId: data.subjectId
            }
          });
          markByCard.set(card.id, id);
        }
        saved += 1;
      }
    });

    await writeAudit(req, {
      action: 'UPDATE',
      entity: 'Assessment',
      entityId: `${data.classId}:${data.subjectId}:${data.term}:${data.year}`,
      description: `Saved ${saved} ${subject.name} assessment(s) for ${schoolClass.name}, ${data.term} ${data.year}.`,
      after: {
        campusId: req.user.campusId,
        classId: data.classId,
        subjectId: data.subjectId,
        term: data.term,
        year: data.year,
        records: saved
      }
    });

    res.json({ message: `${saved} assessment record(s) saved.`, saved });
  })
);

export default router;
