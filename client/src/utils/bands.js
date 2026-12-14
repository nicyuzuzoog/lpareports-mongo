/**
 * Pre-primary (Nursery) report bands. Numeric marks are never printed on a
 * Nursery report; entered scores are shown as one of three colours:
 * green = Excellent, orange = Very Good, red = Good.
 */
export const NURSERY_BAND_HEX = {
  green: '#1e8e3e',
  orange: '#e08e0b',
  red: '#c8102e',
  muted: '#6b7280'
};

export function nurseryBandFor(percent) {
  if (percent === null || percent === undefined || percent === '' || Number.isNaN(Number(percent))) {
    return { key: null, label: 'Not assessed', color: 'muted' };
  }
  const value = Number(percent);
  if (value >= 70) return { key: 'EXCELLENT', label: 'Excellent', color: 'green' };
  if (value >= 65) return { key: 'VERY_GOOD', label: 'Very Good', color: 'orange' };
  return { key: 'GOOD', label: 'Good', color: 'red' };
}

export function resolveNurseryBand(band, percent) {
  return band && band.key ? band : nurseryBandFor(percent);
}

export function nurseryBandStyle(band) {
  const color = NURSERY_BAND_HEX[band?.color] || NURSERY_BAND_HEX.muted;
  return { backgroundColor: color, color: '#ffffff' };
}

/**
 * N1 keeps the colour-band report. N2 and N3 are still pre-primary but print
 * numeric marks, average and position like the other classes.
 */
export function isNurseryBandOnly(level, className) {
  if (level !== 'NURSERY') return false;
  const normalized = String(className || '').replace(/\s+/g, '').toUpperCase();
  return normalized === 'N1' || normalized === 'NURSERY1' || normalized === 'BABY';
}
