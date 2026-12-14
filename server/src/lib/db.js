/**
 * MongoDB/Mongoose repository with the small Prisma-shaped API the routes
 * were written against. This is a single-file data layer swap: routes,
 * services and audit code keep using `prisma.user.findMany(...)` etc.
 *
 * No Prisma packages, no SQL, no generated client. Works on plain MongoDB
 * Atlas (including the free M0 tier, which has no multi-document transactions).
 */
import { config } from '../config/env.js';
import { models, modelMeta, connectMongo, disconnectMongo } from '../models/index.js';

const isObject = (value) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  !(value instanceof Date) &&
  !(typeof Buffer !== 'undefined' && Buffer.isBuffer(value));

const plain = (doc) => (doc && typeof doc.toObject === 'function' ? doc.toObject() : doc);
const plainMany = (docs) => docs.map(plain);

async function findDocs(modelKey, filter) {
  return plainMany(await models[modelKey].find(filter));
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function translateValue(value) {
  if (value === null || value === undefined || !isObject(value)) return value;
  if (Array.isArray(value)) return { $in: value };

  const result = {};
  for (const [operator, operand] of Object.entries(value)) {
    switch (operator) {
      case 'in':
        result.$in = operand;
        break;
      case 'not':
        result.$ne = operand;
        break;
      case 'contains':
        result.$regex = escapeRegex(operand);
        if (value.mode === 'insensitive') result.$options = 'i';
        break;
      case 'startsWith':
        result.$regex = `^${escapeRegex(operand)}`;
        if (value.mode === 'insensitive') result.$options = 'i';
        break;
      case 'endsWith':
        result.$regex = `${escapeRegex(operand)}$`;
        if (value.mode === 'insensitive') result.$options = 'i';
        break;
      case 'has':
        result.$in = [operand];
        break;
      case 'gte':
        result.$gte = operand;
        break;
      case 'lte':
        result.$lte = operand;
        break;
      case 'gt':
        result.$gt = operand;
        break;
      case 'lt':
        result.$lt = operand;
        break;
      case 'mode':
        break;
      default:
        result[operator] = translateValue(operand);
    }
  }
  return result;
}

/** Relation filters used in `where`, e.g. `student: { OR: [...] }`. */
const RELATION_FILTERS = {
  Student: { class: { model: 'schoolClass', local: 'classId' } },
  ReportCard: {
    class: { model: 'schoolClass', local: 'classId' },
    student: { model: 'student', local: 'studentId' },
    marks: { model: 'mark', local: 'id' }
  }
};

async function translateWhere(meta, where = {}) {
  const result = {};
  for (const [key, raw] of Object.entries(where || {})) {
    if (raw === undefined) continue;

    if (['OR', 'AND', 'NOT'].includes(key)) {
      result[`$${key.toLowerCase()}`] = await Promise.all(
        raw.map((entry) => translateWhere(meta, entry))
      );
      continue;
    }
    if (key === 'id') {
      result._id = isObject(raw) ? translateValue(raw) : String(raw);
      continue;
    }

    const relation = RELATION_FILTERS[meta]?.[key];
    if (relation && isObject(raw)) {
      if (relation.local === 'id') {
        const related = await findDocs(relation.model, await translateWhere(modelMeta[relation.model], raw));
        result._id = { $in: related.map((doc) => doc.reportCardId) };
      } else {
        const related = await findDocs(relation.model, await translateWhere(modelMeta[relation.model], raw));
        result[relation.local] = { $in: related.map((doc) => doc.id) };
      }
      continue;
    }

    result[key] = translateValue(raw);
  }
  return result;
}

/** All compound unique selectors used by the current routes and seed. */
const COMPOUND_FIELDS = {
  campusId_email: ['campusId', 'email'],
  campusId_userId_classId: ['campusId', 'userId', 'classId'],
  campusId_userId_subjectId: ['campusId', 'userId', 'subjectId'],
  campusId_name: ['campusId', 'name'],
  campusId_code: ['campusId', 'code'],
  campusId_studentId_term_year_type: ['campusId', 'studentId', 'term', 'year', 'type'],
  campusId_reportCardId_subjectId: ['campusId', 'reportCardId', 'subjectId'],
  // Legacy aliases: old cards had no `type`, so they default to TERM.
  studentId_term_year: ['studentId', 'term', 'year'],
  reportCardId_subjectId: ['reportCardId', 'subjectId']
};

function flattenUnique(where = {}) {
  const result = {};
  for (const [key, value] of Object.entries(where || {})) {
    const fields = COMPOUND_FIELDS[key];
    if (fields && isObject(value)) {
      for (const field of fields) {
        if (value[field] !== undefined) result[field] = value[field];
      }
      if (key === 'studentId_term_year' && result.type === undefined) result.type = 'TERM';
    } else {
      result[key] = value;
    }
  }
  return result;
}

function mapIdField(data = {}) {
  const result = { ...data };
  if (Object.prototype.hasOwnProperty.call(result, 'id')) {
    result._id = String(result.id);
    delete result.id;
  }
  return result;
}

/** Relation loaders returning plain objects in the shape the routes expect. */
const RELATIONS = {
  User: {
    classes: {
      model: 'TeacherClass',
      load: async (doc) => {
        const rows = await findDocs('teacherClass', { userId: doc.id });
        const classes = await findDocs('schoolClass', { _id: { $in: rows.map((row) => row.classId) } });
        const byId = new Map(classes.map((item) => [item.id, item]));
        return rows.map((row) => ({ ...row, class: byId.get(row.classId) || null }));
      }
    },
    subjects: {
      model: 'TeacherSubject',
      load: async (doc) => {
        const rows = await findDocs('teacherSubject', { userId: doc.id });
        const subjects = await findDocs('subject', { _id: { $in: rows.map((row) => row.subjectId) } });
        const byId = new Map(subjects.map((item) => [item.id, item]));
        return rows.map((row) => ({ ...row, subject: byId.get(row.subjectId) || null }));
      }
    },
    assignments: {
      model: 'TeacherAssignment',
      load: async (doc) => {
        const rows = await findDocs('teacherAssignment', { userId: doc.id });
        const classes = await findDocs('schoolClass', { _id: { $in: rows.map((row) => row.classId) } });
        const subjects = await findDocs('subject', { _id: { $in: rows.map((row) => row.subjectId) } });
        const classById = new Map(classes.map((item) => [item.id, item]));
        const subjectById = new Map(subjects.map((item) => [item.id, item]));
        return rows.map((row) => ({
          ...row,
          class: classById.get(row.classId) || null,
          subject: subjectById.get(row.subjectId) || null
        }));
      }
    },
    classTeacherOf: {
      model: 'SchoolClass',
      load: (doc) => findDocs('schoolClass', { classTeacherId: doc.id })
    },
    assignedClasses: {
      model: 'SchoolClass',
      load: (doc) => findDocs('schoolClass', { classTeacherId: doc.id })
    },
    createdStudents: { model: 'Student', load: (doc) => findDocs('student', { createdById: doc.id }) },
    submittedReports: {
      model: 'ReportCard',
      load: (doc) => findDocs('reportCard', { submittedById: doc.id })
    },
    approvedReports: {
      model: 'ReportCard',
      load: (doc) => findDocs('reportCard', { approvedById: doc.id })
    },
    createdReports: {
      model: 'ReportCard',
      load: (doc) => findDocs('reportCard', { createdById: doc.id })
    },
    taughtMarks: { model: 'Mark', load: (doc) => findDocs('mark', { teacherId: doc.id }) }
  },
  TeacherClass: {
    user: { model: 'User', load: async (doc) => (await findDocs('user', { _id: doc.userId || '' }))[0] || null },
    class: {
      model: 'SchoolClass',
      load: async (doc) => (await findDocs('schoolClass', { _id: doc.classId || '' }))[0] || null
    }
  },
  TeacherSubject: {
    user: { model: 'User', load: async (doc) => (await findDocs('user', { _id: doc.userId || '' }))[0] || null },
    subject: {
      model: 'Subject',
      load: async (doc) => (await findDocs('subject', { _id: doc.subjectId || '' }))[0] || null
    }
  },
  TeacherAssignment: {
    user: { model: 'User', load: async (doc) => (await findDocs('user', { _id: doc.userId || '' }))[0] || null },
    class: {
      model: 'SchoolClass',
      load: async (doc) => (await findDocs('schoolClass', { _id: doc.classId || '' }))[0] || null
    },
    subject: {
      model: 'Subject',
      load: async (doc) => (await findDocs('subject', { _id: doc.subjectId || '' }))[0] || null
    }
  },
  SchoolClass: {
    students: { model: 'Student', load: (doc) => findDocs('student', { classId: doc.id }) },
    reportCards: { model: 'ReportCard', load: (doc) => findDocs('reportCard', { classId: doc.id }) },
    classTeacher: {
      model: 'User',
      load: async (doc) => (await findDocs('user', { _id: doc.classTeacherId || '' }))[0] || null
    },
    teachers: { model: 'TeacherClass', load: (doc) => findDocs('teacherClass', { classId: doc.id }) },
    teacherClasses: { model: 'TeacherClass', load: (doc) => findDocs('teacherClass', { classId: doc.id }) }
  },
  Subject: {
    marks: { model: 'Mark', load: (doc) => findDocs('mark', { subjectId: doc.id }) },
    teachers: { model: 'TeacherSubject', load: (doc) => findDocs('teacherSubject', { subjectId: doc.id }) },
    teacherSubjects: { model: 'TeacherSubject', load: (doc) => findDocs('teacherSubject', { subjectId: doc.id }) }
  },
  Student: {
    class: {
      model: 'SchoolClass',
      load: async (doc) => (await findDocs('schoolClass', { _id: doc.classId || '' }))[0] || null
    },
    reportCards: {
      model: 'ReportCard',
      load: (doc) => findDocs('reportCard', { studentId: doc.id })
    },
    creator: { model: 'User', load: async (doc) => (await findDocs('user', { _id: doc.createdById || '' }))[0] || null }
  },
  ReportCard: {
    student: {
      model: 'Student',
      load: async (doc) => (await findDocs('student', { _id: doc.studentId || '' }))[0] || null
    },
    class: {
      model: 'SchoolClass',
      load: async (doc) => (await findDocs('schoolClass', { _id: doc.classId || '' }))[0] || null
    },
    marks: { model: 'Mark', load: (doc) => findDocs('mark', { reportCardId: doc.id }) },
    submittedBy: {
      model: 'User',
      load: async (doc) => (await findDocs('user', { _id: doc.submittedById || '' }))[0] || null
    },
    approvedBy: {
      model: 'User',
      load: async (doc) => (await findDocs('user', { _id: doc.approvedById || '' }))[0] || null
    },
    createdBy: {
      model: 'User',
      load: async (doc) => (await findDocs('user', { _id: doc.createdById || '' }))[0] || null
    }
  },
  Mark: {
    reportCard: {
      model: 'ReportCard',
      load: async (doc) => (await findDocs('reportCard', { _id: doc.reportCardId || '' }))[0] || null
    },
    subject: {
      model: 'Subject',
      load: async (doc) => (await findDocs('subject', { _id: doc.subjectId || '' }))[0] || null
    },
    teacher: { model: 'User', load: async (doc) => (await findDocs('user', { _id: doc.teacherId || '' }))[0] || null }
  },
  AuditLog: {
    user: { model: 'User', load: async (doc) => (await findDocs('user', { _id: doc.userId || '' }))[0] || null }
  }
};

/** Simple predicate matcher for nested relation filters. */
function matchesRelationWhere(doc, where = {}) {
  return Object.entries(where).every(([key, raw]) => {
    if (raw === undefined) return true;
    if (key === 'id') return String(doc.id) === String(raw);
    const value = doc[key];
    if (isObject(raw)) {
      if ('in' in raw) return raw.in.includes(value);
      if ('not' in raw) return value !== raw.not;
      if ('contains' in raw) {
        return String(value ?? '').toLowerCase().includes(String(raw.contains).toLowerCase());
      }
    }
    return value === raw;
  });
}

/** Mirror Prisma's `select`, so no extra fields (e.g. passwordHash) leak. */
function applySelect(docs, select) {
  if (!select || !docs.length) return docs;
  const fields = Object.entries(select)
    .filter(([, enabled]) => enabled === true)
    .map(([field]) => field);
  if (!fields.length) return docs;

  return docs.map((doc) => {
    const out = {};
    for (const field of fields) {
      if (field in doc) out[field] = doc[field];
    }
    return out;
  });
}

const uniqueIds = (values) => [...new Set(values.filter(Boolean))];

/** Load a to-one relation for many documents in a single $in query. */
async function batchOne(docs, field, modelKey) {
  const ids = uniqueIds(docs.map((doc) => doc[field]));
  const rows = ids.length ? await findDocs(modelKey, { _id: { $in: ids } }) : [];
  const byId = new Map(rows.map((row) => [row.id, row]));
  return new Map(docs.map((doc) => [doc.id, byId.get(doc[field]) || null]));
}

/** Load a to-many relation for many documents in a single $in query. */
async function batchMany(docs, modelKey, field, remoteField) {
  const ids = uniqueIds(docs.map((doc) => doc[field]));
  const rows = ids.length ? await findDocs(modelKey, { [remoteField]: { $in: ids } }) : [];
  const grouped = new Map();
  for (const row of rows) {
    const key = row[remoteField];
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  return new Map(docs.map((doc) => [doc.id, grouped.get(doc[field]) || []]));
}

/**
 * Batched version of the relations above. Without this every included row
 * triggered its own Atlas round-trip (N+1), which made list and dashboard
 * endpoints take tens of seconds with a few hundred report cards.
 */
const BATCHES = {
  User: {
    classes: async (docs) => {
      const rows = await batchMany(docs, 'teacherClass', 'id', 'userId');
      const classes = await batchOne([...rows.values()].flat(), 'classId', 'schoolClass');
      return new Map(
        [...rows.entries()].map(([docId, list]) => [
          docId,
          list.map((row) => ({ ...row, class: classes.get(row.id) || null }))
        ])
      );
    },
    subjects: async (docs) => {
      const rows = await batchMany(docs, 'teacherSubject', 'id', 'userId');
      const subjects = await batchOne([...rows.values()].flat(), 'subjectId', 'subject');
      return new Map(
        [...rows.entries()].map(([docId, list]) => [
          docId,
          list.map((row) => ({ ...row, subject: subjects.get(row.id) || null }))
        ])
      );
    },
    assignments: async (docs) => {
      const rows = await batchMany(docs, 'teacherAssignment', 'id', 'userId');
      const flat = [...rows.values()].flat();
      const [classes, subjects] = await Promise.all([
        batchOne(flat, 'classId', 'schoolClass'),
        batchOne(flat, 'subjectId', 'subject')
      ]);
      return new Map(
        [...rows.entries()].map(([docId, list]) => [
          docId,
          list.map((row) => ({
            ...row,
            class: classes.get(row.id) || null,
            subject: subjects.get(row.id) || null
          }))
        ])
      );
    }
  },
  TeacherClass: {
    user: (docs) => batchOne(docs, 'userId', 'user'),
    class: (docs) => batchOne(docs, 'classId', 'schoolClass')
  },
  TeacherSubject: {
    user: (docs) => batchOne(docs, 'userId', 'user'),
    subject: (docs) => batchOne(docs, 'subjectId', 'subject')
  },
  TeacherAssignment: {
    user: (docs) => batchOne(docs, 'userId', 'user'),
    class: (docs) => batchOne(docs, 'classId', 'schoolClass'),
    subject: (docs) => batchOne(docs, 'subjectId', 'subject')
  },
  SchoolClass: {
    students: (docs) => batchMany(docs, 'student', 'id', 'classId'),
    reportCards: (docs) => batchMany(docs, 'reportCard', 'id', 'classId'),
    classTeacher: (docs) => batchOne(docs, 'classTeacherId', 'user'),
    teachers: (docs) => batchMany(docs, 'teacherClass', 'id', 'classId'),
    teacherClasses: (docs) => batchMany(docs, 'teacherClass', 'id', 'classId')
  },
  Subject: {
    marks: (docs) => batchMany(docs, 'mark', 'id', 'subjectId'),
    teachers: (docs) => batchMany(docs, 'teacherSubject', 'id', 'subjectId'),
    teacherSubjects: (docs) => batchMany(docs, 'teacherSubject', 'id', 'subjectId')
  },
  Student: {
    class: (docs) => batchOne(docs, 'classId', 'schoolClass'),
    reportCards: (docs) => batchMany(docs, 'reportCard', 'id', 'studentId'),
    creator: (docs) => batchOne(docs, 'createdById', 'user')
  },
  ReportCard: {
    student: (docs) => batchOne(docs, 'studentId', 'student'),
    class: (docs) => batchOne(docs, 'classId', 'schoolClass'),
    marks: (docs) => batchMany(docs, 'mark', 'id', 'reportCardId'),
    submittedBy: (docs) => batchOne(docs, 'submittedById', 'user'),
    approvedBy: (docs) => batchOne(docs, 'approvedById', 'user'),
    createdBy: (docs) => batchOne(docs, 'createdById', 'user')
  },
  Mark: {
    reportCard: (docs) => batchOne(docs, 'reportCardId', 'reportCard'),
    subject: (docs) => batchOne(docs, 'subjectId', 'subject'),
    teacher: (docs) => batchOne(docs, 'teacherId', 'user')
  },
  AuditLog: {
    user: (docs) => batchOne(docs, 'userId', 'user')
  }
};

/** Cheap counts for `_count` includes; avoids loading every related document. */
const COUNTERS = {
  SchoolClass: {
    students: (doc) => models.student.countDocuments({ classId: doc.id }),
    reportCards: (doc) => models.reportCard.countDocuments({ classId: doc.id })
  },
  Subject: {
    marks: (doc) => models.mark.countDocuments({ subjectId: doc.id })
  }
};

async function attachIncludes(meta, docs, include) {
  if (!include || !docs.length) return docs;

  for (const [key, spec] of Object.entries(include)) {
    if (key === '_count') {
      const names = Object.keys(spec?.select || {});
      await Promise.all(
        docs.map(async (doc) => {
          doc._count = {};
          for (const name of names) {
            const counter = COUNTERS[meta]?.[name];
            if (counter) {
              doc._count[name] = await counter(doc);
              continue;
            }
            const relation = RELATIONS[meta]?.[name];
            doc._count[name] = relation ? (await relation.load(doc)).length : 0;
          }
        })
      );
      continue;
    }

    const relation = RELATIONS[meta]?.[key];
    if (!relation) continue;

    // One query for the whole page instead of one query per document.
    const batched = BATCHES[meta]?.[key] ? await BATCHES[meta][key](docs) : null;

    await Promise.all(
      docs.map(async (doc) => {
        let value = batched ? batched.get(doc.id) : await relation.load(doc);
        if (Array.isArray(value) && spec?.where) {
          value = value.filter((item) => matchesRelationWhere(item, spec.where));
        }
        if (Array.isArray(value)) {
          if (spec?.include) value = await attachIncludes(relation.model, value, spec.include);
          doc[key] = spec?.select ? applySelect(value, spec.select) : value;
        } else {
          if (value && spec?.include) {
            value = (await attachIncludes(relation.model, [value], spec.include))[0];
          }
          doc[key] = value && spec?.select ? applySelect([value], spec.select)[0] : value;
        }
      })
    );
  }
  return docs;
}

function sortValue(object, path) {
  return path.split('.').reduce((value, key) => {
    if (value === null || value === undefined) return value;
    if (key === '_count') {
      if (Array.isArray(value)) return value.length;
      if (typeof value.count === 'number') return value.count;
      return null;
    }
    if (Array.isArray(value)) return value.map((item) => item?.[key]).filter(Boolean)[0] ?? null;
    return value[key];
  }, object);
}

function comparable(value) {
  if (value instanceof Date) return value.getTime();
  return value;
}

function compareValues(a, b, direction) {
  const left = comparable(a);
  const right = comparable(b);
  if (left == null && right == null) return 0;
  if (left == null) return 1;
  if (right == null) return -1;
  const result = left < right ? -1 : left > right ? 1 : 0;
  return direction === 'desc' ? -result : result;
}

function sortDocs(docs, orderBy) {
  if (!orderBy) return docs;
  const rules = (Array.isArray(orderBy) ? orderBy : [orderBy]).flatMap((rule) => {
    const entries = Object.entries(rule || {});
    if (entries.length === 1) {
      const [key, direction] = entries[0];
      if (isObject(direction)) {
        return Object.entries(direction).map(([nested, dir]) => [`${key}.${nested}`, dir]);
      }
    }
    return entries.map(([key, direction]) => [key, direction]);
  });
  if (!rules.length) return docs;

  return docs
    .map((doc, index) => ({ doc, index }))
    .sort((a, b) => {
      for (const [path, direction] of rules) {
        const result = compareValues(sortValue(a.doc, path), sortValue(b.doc, path), direction);
        if (result !== 0) return result;
      }
      return a.index - b.index;
    })
    .map(({ doc }) => doc);
}

async function findMany(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const filter = await translateWhere(meta, args.where);
  let docs = plainMany(await models[modelKey].find(filter));
  await attachIncludes(meta, docs, args.include);
  docs = sortDocs(docs, args.orderBy);
  const skip = Math.max(0, Number(args.skip) || 0);
  docs = args.take === undefined ? docs.slice(skip) : docs.slice(skip, skip + Math.max(0, Number(args.take) || 0));
  return applySelect(docs, args.select);
}

async function findFirst(modelKey, args = {}) {
  const rows = await findMany(modelKey, { ...args, take: 1 });
  return rows[0] || null;
}

async function findUnique(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const where = flattenUnique(args.where || {});
  const filter = await translateWhere(meta, where);
  const doc = plain(await models[modelKey].findOne(filter));
  if (!doc) return null;
  await attachIncludes(meta, [doc], args.include);
  return applySelect([doc], args.select)[0];
}

async function count(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const filter = await translateWhere(meta, args.where);
  return models[modelKey].countDocuments(filter);
}

async function create(modelKey, args = {}) {
  const data = mapIdField(args.data || {});
  const nested = {};
  for (const key of ['classes', 'subjects', 'assignments']) {
    if (data[key]?.create) {
      nested[key] = data[key].create;
      delete data[key];
    }
  }

  const doc = plain(await models[modelKey].create(data));
  for (const row of nested.classes || []) {
    await models.teacherClass.create({
      campusId: row.campusId ?? doc.campusId,
      userId: doc.id,
      classId: row.classId
    });
  }
  for (const row of nested.subjects || []) {
    await models.teacherSubject.create({
      campusId: row.campusId ?? doc.campusId,
      userId: doc.id,
      subjectId: row.subjectId
    });
  }
  for (const row of nested.assignments || []) {
    await models.teacherAssignment.create({
      campusId: row.campusId ?? doc.campusId,
      userId: doc.id,
      classId: row.classId,
      subjectId: row.subjectId
    });
  }
  await attachIncludes(modelMeta[modelKey], [doc], args.include);
  return applySelect([doc], args.select)[0];
}

async function updateById(modelKey, id, data = {}) {
  const record = await models[modelKey].findOne({ _id: id });
  if (!record) return null;

  for (const [key, value] of Object.entries(data)) {
    if (['classes', 'subjects', 'assignments'].includes(key) && value?.deleteMany !== undefined) {
      const model =
        key === 'classes'
          ? 'teacherClass'
          : key === 'subjects'
            ? 'teacherSubject'
            : 'teacherAssignment';
      const fields = key === 'assignments' ? ['classId', 'subjectId'] : key === 'classes' ? ['classId'] : ['subjectId'];
      await models[model].deleteMany({ userId: id });
      for (const row of value.create || []) {
        const payload = { campusId: row.campusId ?? record.campusId, userId: id };
        for (const field of fields) payload[field] = row[field];
        await models[model].create(payload);
      }
      continue;
    }
    record.set(key, value);
  }
  await record.save();
  return plain(record);
}

async function update(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const where = flattenUnique(args.where || {});
  const filter = await translateWhere(meta, where);
  const existing = plain(await models[modelKey].findOne(filter));
  if (!existing) return null;

  const doc = await updateById(modelKey, existing.id, mapIdField(args.data || {}));
  await attachIncludes(meta, [doc], args.include);
  return applySelect([doc], args.select)[0];
}

async function updateMany(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const filter = await translateWhere(meta, flattenUnique(args.where || {}));
  const result = await models[modelKey].updateMany(filter, args.data || {});
  return { count: result.modifiedCount ?? result.nModified ?? 0 };
}

async function remove(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const where = flattenUnique(args.where || {});
  const filter = await translateWhere(meta, where);
  const doc = plain(await models[modelKey].findOne(filter));
  if (!doc) return null;

  const scope = doc.campusId ? { campusId: doc.campusId } : {};
  if (modelKey === 'reportCard') {
    await models.mark.deleteMany({ ...scope, reportCardId: doc.id });
  }
  if (modelKey === 'student') {
    const cards = await findDocs('reportCard', { ...scope, studentId: doc.id });
    const cardIds = cards.map((card) => card.id);
    await models.mark.deleteMany({ ...scope, reportCardId: { $in: cardIds } });
    await models.reportCard.deleteMany({ ...scope, studentId: doc.id });
  }
  if (modelKey === 'user') {
    await models.teacherClass.deleteMany({ ...scope, userId: doc.id });
    await models.teacherSubject.deleteMany({ ...scope, userId: doc.id });
    await models.teacherAssignment.deleteMany({ ...scope, userId: doc.id });
    await models.schoolClass.updateMany({ ...scope, classTeacherId: doc.id }, { $set: { classTeacherId: null } });
    await models.reportCard.updateMany({ ...scope, submittedById: doc.id }, { $set: { submittedById: null } });
    await models.reportCard.updateMany({ ...scope, approvedById: doc.id }, { $set: { approvedById: null } });
    await models.mark.updateMany({ ...scope, teacherId: doc.id }, { $set: { teacherId: null } });
  }
  if (modelKey === 'schoolClass') {
    await models.teacherClass.deleteMany({ ...scope, classId: doc.id });
  }

  await models[modelKey].deleteOne({ _id: doc.id });
  return doc;
}

async function upsert(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const where = flattenUnique(args.where || {});
  const filter = await translateWhere(meta, where);
  const existing = plain(await models[modelKey].findOne(filter));
  if (existing) {
    return update(modelKey, {
      where: { id: existing.id },
      data: args.update || {},
      select: args.select,
      include: args.include
    });
  }
  return create(modelKey, { data: args.create || {}, select: args.select, include: args.include });
}

async function createMany(modelKey, args = {}) {
  const rows = (args.data || []).map(mapIdField);
  if (!rows.length) return { count: 0 };
  const result = await models[modelKey].insertMany(rows, { ordered: false });
  return { count: result.length };
}

async function deleteMany(modelKey, args = {}) {
  const meta = modelMeta[modelKey];
  const filter = await translateWhere(meta, flattenUnique(args.where || {}));
  const result = await models[modelKey].deleteMany(filter);
  return { count: result.deletedCount };
}

function modelApi(modelKey) {
  return {
    findUnique: (args) => findUnique(modelKey, args),
    findFirst: (args) => findFirst(modelKey, args),
    findMany: (args) => findMany(modelKey, args),
    count: (args) => count(modelKey, args),
    create: (args) => create(modelKey, args),
    update: (args) => update(modelKey, args),
    updateMany: (args) => updateMany(modelKey, args),
    delete: (args) => remove(modelKey, args),
    upsert: (args) => upsert(modelKey, args),
    createMany: (args) => createMany(modelKey, args),
    deleteMany: (args) => deleteMany(modelKey, args)
  };
}

export const prisma = {
  user: modelApi('user'),
  teacherClass: modelApi('teacherClass'),
  teacherSubject: modelApi('teacherSubject'),
  teacherAssignment: modelApi('teacherAssignment'),
  schoolClass: modelApi('schoolClass'),
  subject: modelApi('subject'),
  student: modelApi('student'),
  reportCard: modelApi('reportCard'),
  mark: modelApi('mark'),
  setting: modelApi('setting'),
  systemSetting: modelApi('systemSetting'),
  auditLog: modelApi('auditLog'),
  $connect: () => connectMongo(config.databaseUrl),
  $disconnect: disconnectMongo,
  // Operations are sequential by design; no replica set / transactions needed.
  $transaction: async (callback) => callback(prisma)
};

export default prisma;
