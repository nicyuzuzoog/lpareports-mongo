import { prisma } from '../lib/db.js';
import { defaultSettingsFor } from '../lib/grading.js';

// One settings document (and one cache entry) per campus.
const cache = new Map();

export const TERM_VALUES = ['TERM1', 'TERM2', 'TERM3'];

export function normalizeTermStatus(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [yearKey, terms] of Object.entries(raw)) {
    const year = Number(yearKey);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) continue;
    if (!terms || typeof terms !== 'object' || Array.isArray(terms)) continue;
    const clean = {};
    for (const term of TERM_VALUES) {
      const value = String(terms[term] || '').toUpperCase();
      if (value === 'OPEN' || value === 'CLOSED') clean[term] = value;
    }
    if (Object.keys(clean).length) out[String(year)] = clean;
  }
  return out;
}

export function isTermOpen(settings, year, term) {
  const yearKey = String(year);
  const status = settings?.termStatus?.[yearKey]?.[String(term).toUpperCase()];
  return status !== 'CLOSED';
}

function withDefaults(settings) {
  return { ...defaultSettingsFor(settings?.id || 'MAIN'), ...settings, termStatus: normalizeTermStatus(settings?.termStatus) };
}

export async function getSettings(campusId = 'MAIN', force = false) {
  if (cache.has(campusId) && !force) return cache.get(campusId);

  let settings = await prisma.setting.findUnique({ where: { id: campusId } });
  if (!settings) {
    settings = await prisma.setting.create({
      data: { id: campusId, ...defaultSettingsFor(campusId) }
    });
  }
  settings = withDefaults(settings);
  cache.set(campusId, settings);
  return settings;
}

/** Without an argument (or with 'ALL') every campus cache entry is cleared. */
export function clearSettingsCache(campusId) {
  if (!campusId || campusId === 'ALL') {
    cache.clear();
    return;
  }
  cache.delete(campusId);
}

const SYSTEM_SETTINGS_ID = 'GLOBAL';
let systemSettingsCache = null;

/** Global switches shared by both campuses (one row with id "GLOBAL"). */
export async function getSystemSettings() {
  if (systemSettingsCache) return systemSettingsCache;

  let settings = await prisma.systemSetting.findUnique({ where: { id: SYSTEM_SETTINGS_ID } });
  if (!settings) {
    settings = await prisma.systemSetting.create({
      data: {
        id: SYSTEM_SETTINGS_ID,
        studentRegistrationEnabled: true,
        loginDisabledExceptSuperAdmin: false
      }
    });
  }
  // Backfill default for databases created before this field existed.
  if (settings.loginDisabledExceptSuperAdmin === undefined || settings.loginDisabledExceptSuperAdmin === null) {
    settings = { ...settings, loginDisabledExceptSuperAdmin: false };
  }
  systemSettingsCache = settings;
  return settings;
}

export function clearSystemSettingsCache() {
  systemSettingsCache = null;
}

export async function setStudentRegistrationEnabled(value) {
  const studentRegistrationEnabled = value === true || value === 'true' || value === 1 || value === '1';
  const settings = await prisma.systemSetting.upsert({
    where: { id: SYSTEM_SETTINGS_ID },
    create: {
      id: SYSTEM_SETTINGS_ID,
      studentRegistrationEnabled,
      loginDisabledExceptSuperAdmin: false
    },
    update: { studentRegistrationEnabled }
  });
  clearSystemSettingsCache();
  return settings;
}

export async function setLoginDisabledExceptSuperAdmin(value) {
  const loginDisabledExceptSuperAdmin = value === true || value === 'true' || value === 1 || value === '1';
  const settings = await prisma.systemSetting.upsert({
    where: { id: SYSTEM_SETTINGS_ID },
    create: {
      id: SYSTEM_SETTINGS_ID,
      studentRegistrationEnabled: true,
      loginDisabledExceptSuperAdmin
    },
    update: { loginDisabledExceptSuperAdmin }
  });
  clearSystemSettingsCache();
  return settings;
}

export class RegistrationClosedError extends Error {
  constructor(message = 'Student registration is currently disabled. Please contact the Super Admin.') {
    super(message);
    this.name = 'RegistrationClosedError';
  }
}
