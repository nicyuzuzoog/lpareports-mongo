export const NO_MARK_REASONS = [
  { value: 'ABSENT', label: 'Absent' },
  { value: 'SICK', label: 'Sick' },
  { value: 'EXEMPTED', label: 'Exempted' },
  { value: 'TRANSFERRED', label: 'Transferred' },
  { value: 'OTHER', label: 'Other — specify…' }
];

export const hasMarkValue = (value) =>
  value !== '' && value !== null && value !== undefined;

export function splitReason(value) {
  if (!value) return { reasonCode: '', reasonDetail: '' };
  const other = String(value).match(/^OTHER:\s*(.*)$/i);
  if (other) return { reasonCode: 'OTHER', reasonDetail: other[1] || '' };
  if (NO_MARK_REASONS.some((item) => item.value === value)) {
    return { reasonCode: value, reasonDetail: '' };
  }
  return { reasonCode: 'OTHER', reasonDetail: String(value) };
}

export function formatReason(entry = {}) {
  const code = entry.reasonCode || '';
  if (!code) return '';
  if (code === 'OTHER') {
    const detail = String(entry.reasonDetail || '').trim();
    return detail ? `OTHER: ${detail}` : '';
  }
  return code;
}

export function reasonLabel(value) {
  if (!value) return '';
  const other = String(value).match(/^OTHER:\s*(.*)$/i);
  if (other) return other[1] || 'Other';
  return NO_MARK_REASONS.find((item) => item.value === value)?.label || value;
}
