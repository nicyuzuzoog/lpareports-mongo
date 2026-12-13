import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/db.js';
import { asyncHandler, HttpError, notFound } from '../lib/http.js';
import { writeAudit } from '../lib/audit.js';
import { authenticate, requireRole } from '../middleware/auth.js';

const router = Router();
router.use(authenticate);

const levelSchema = z.enum(['NURSERY', 'LOWER_PRIMARY', 'UPPER_PRIMARY']);

const levelMaxSchema = z.object({
  caMax: z.number().int().min(1).max(200),
  examMax: z.number().int().min(1).max(200)
});

const createSchema = z.object({
  name: z.string().trim().min(1, 'Subject name is required.'),
  code: z.string().trim().min(1, 'Subject code is required.').max(12),
  levels: z.array(levelSchema).min(1, 'Select at least one level.'),
  caMax: z.number().int().min(1).max(200).optional(),
  examMax: z.number().int().min(1).max(200).optional(),
  // Optional per-level overrides: { NURSERY: { caMax, examMax }, ... }
  levelMaxes: z.record(z.string(), levelMaxSchema).optional(),
  position: z.number().int().min(0).optional(),
  // Core subjects are printed before non-core subjects on report cards.
  isCore: z.boolean().optional(),
  isActive: z.boolean().optional()
});

const updateSchema = createSchema.partial();

function normalizeLevelMaxes(data = {}, existing = {}) {
  const levels = Array.isArray(data.levels) ? data.levels : (existing.levels || []);
  const source = { ...(existing.levelMaxes || {}), ...(data.levelMaxes || {}) };
  const fallbackCa = Number(data.caMax ?? existing.caMax) > 0 ? Number(data.caMax ?? existing.caMax) : 100;
  const fallbackExam = Number(data.examMax ?? existing.examMax) > 0 ? Number(data.examMax ?? existing.examMax) : 100;
  const result = {};
  for (const level of levels) {
    if (!['NURSERY', 'LOWER_PRIMARY', 'UPPER_PRIMARY'].includes(level)) continue;
    const entry = source[level] || {};
    result[level] = {
      caMax: Number(entry.caMax) > 0 ? Number(entry.caMax) : fallbackCa,
      examMax: Number(entry.examMax) > 0 ? Number(entry.examMax) : fallbackExam
    };
  }
  return result;
}

const normalizeText = (value) => String(value || '').trim().toLowerCase();

/**
 * Find an existing subject on the same campus that shares this code or name.
 * Name comparison ignores case so "Kinyarwanda" and "KINYARWANDA" are treated
 * as the same subject.
 */
async function findSubjectConflicts(campusId, data = {}, excludeId = null) {
  const code = normalizeText(data.code);
  const name = normalizeText(data.name);
  if (!code && !name) return { byCode: null, byName: null };

  const subjects = await prisma.subject.findMany({ where: { campusId } });
  const candidates = excludeId ? subjects.filter((item) => item.id !== excludeId) : subjects;
  return {
    byCode: code
      ? candidates.find((item) => normalizeText(item.code) === code) || null
      : null,
    byName: name
      ? candidates.find((item) => normalizeText(item.name) === name) || null
      : null
  };
}

async function assertUniqueSubject(campusId, data, excludeId = null) {
  const { byCode, byName } = await findSubjectConflicts(campusId, data, excludeId);
  if (byCode && normalizeText(byCode.name) !== normalizeText(data.name)) {
    throw new HttpError(
      409,
      `Code ${String(data.code).trim().toUpperCase()} is already used by ${byCode.name}. Use a different code or edit that subject to add this section.`
    );
  }
  if (byCode && normalizeText(byCode.name) === normalizeText(data.name)) {
    throw new HttpError(
      409,
      `${byCode.name} already exists as ${byCode.code}. Open it with Edit and tick the extra section instead.`
    );
  }
  if (byName) {
    throw new HttpError(
      409,
      `A subject named ${byName.name} already exists (${byName.code}). Open it with Edit or use a different name.`
    );
  }
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { level, active } = req.query;
    const where = { campusId: req.user.campusId };
    if (active === 'true') where.isActive = true;

    // Subject.levels is an array; filter in JS for identical behavior.
    const subjects = await prisma.subject.findMany({
      where,
      orderBy: [{ position: 'asc' }, { name: 'asc' }]
    });
    const filtered = level
      ? subjects.filter(
          (subject) => Array.isArray(subject.levels) && subject.levels.includes(String(level))
        )
      : subjects;

    res.json({ subjects: filtered });
  })
);

router.post(
  '/',
  requireRole('SUPER_ADMIN', 'DOS'),
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);
    const campusId = req.user.campusId;
    const conflicts = await findSubjectConflicts(campusId, data);

    // Same code and same name means the user is adding an extra section to a
    // subject that already exists (for example KINYARWANDA for Nursery).
    // Merge the sections and their per-level max marks instead of failing with
    // "already exists", which used to block adding the subject.
    if (conflicts.byCode && normalizeText(conflicts.byCode.name) === normalizeText(data.name)) {
      const existing = conflicts.byCode;
      const nextLevels = [...new Set([...(existing.levels || []), ...data.levels])];
      const updated = await prisma.subject.update({
        where: { id: existing.id, campusId },
        data: {
          campusId,
          levels: nextLevels,
          caMax: existing.caMax ?? data.caMax ?? 100,
          examMax: existing.examMax ?? data.examMax ?? 100,
          levelMaxes: normalizeLevelMaxes({ ...data, levels: nextLevels }, existing),
          isCore: data.isCore ?? existing.isCore ?? true,
          isActive: data.isActive ?? existing.isActive
        }
      });

      await writeAudit(req, {
        action: 'UPDATE',
        entity: 'Subject',
        entityId: updated.id,
        description: `Added section(s) to subject ${updated.name}.`,
        before: existing,
        after: updated
      });

      return res.status(200).json({ subject: updated, merged: true });
    }

    await assertUniqueSubject(campusId, data);
    const levelMaxes = normalizeLevelMaxes(data);

    const created = await prisma.subject.create({
      data: {
        id: randomUUID(),
        campusId,
        name: data.name,
        code: data.code.toUpperCase(),
        levels: data.levels,
        caMax: data.caMax ?? 100,
        examMax: data.examMax ?? 100,
        levelMaxes,
        position: data.position ?? 0,
        isCore: data.isCore ?? true,
        isActive: data.isActive ?? true
      }
    });

    await writeAudit(req, {
      action: 'CREATE',
      entity: 'Subject',
      entityId: created.id,
      description: `Created subject ${created.name}.`,
      after: created
    });

    res.status(201).json({ subject: created });
  })
);

router.patch(
  '/:id',
  requireRole('SUPER_ADMIN', 'DOS'),
  asyncHandler(async (req, res) => {
    const data = updateSchema.parse(req.body);
    const campusId = req.user.campusId;
    const existing = await prisma.subject.findUnique({ where: { id: req.params.id, campusId } });
    if (!existing) throw notFound('Subject not found.');

    if (data.name || data.code) {
      await assertUniqueSubject(campusId, data, existing.id);
    }

    const nextLevels = data.levels ?? existing.levels;
    const updated = await prisma.subject.update({
      where: { id: existing.id, campusId },
      data: {
        campusId,
        name: data.name ?? existing.name,
        code: data.code ? data.code.toUpperCase() : existing.code,
        levels: nextLevels,
        caMax: data.caMax ?? existing.caMax ?? 100,
        examMax: data.examMax ?? existing.examMax ?? 100,
        levelMaxes: normalizeLevelMaxes({ ...data, levels: nextLevels }, existing),
        position: data.position ?? existing.position,
        isCore: data.isCore ?? existing.isCore ?? true,
        isActive: data.isActive ?? existing.isActive
      }
    });

    await writeAudit(req, {
      action: 'UPDATE',
      entity: 'Subject',
      entityId: updated.id,
      description: `Updated subject ${updated.name}.`,
      before: existing,
      after: updated
    });

    res.json({ subject: updated });
  })
);

router.delete(
  '/:id',
  requireRole('SUPER_ADMIN', 'DOS'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.subject.findUnique({
      where: { id: req.params.id, campusId: req.user.campusId },
      include: { _count: { select: { marks: true } } }
    });
    if (!existing) throw notFound('Subject not found.');
    if (existing._count.marks > 0) {
      throw new HttpError(409, 'This subject already has assessment records. Deactivate it instead.');
    }

    await prisma.subject.delete({ where: { id: existing.id, campusId: req.user.campusId } });

    await writeAudit(req, {
      action: 'DELETE',
      entity: 'Subject',
      entityId: existing.id,
      description: `Deleted subject ${existing.name}.`,
      before: existing
    });

    res.json({ message: 'Subject deleted.' });
  })
);

export default router;
