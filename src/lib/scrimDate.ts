export const MIN_SCRIM_BOOKING_LEAD_DAYS = 3;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function parseIsoToUtcMs(iso: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return utcMs;
}

function formatUtcMsToIso(utcMs: number): string {
  const d = new Date(utcMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getWibTodayIso(now: Date = new Date()): string {
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  } catch {
    // fallback below
  }
  const wibOffsetDate = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  return wibOffsetDate.toISOString().slice(0, 10);
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const baseMs = parseIsoToUtcMs(isoDate);
  if (baseMs === null) return isoDate;
  return formatUtcMsToIso(baseMs + days * MS_PER_DAY);
}

export function getMinScrimBookingDateIso(now: Date = new Date()): string {
  return addDaysToIsoDate(getWibTodayIso(now), MIN_SCRIM_BOOKING_LEAD_DAYS);
}

export interface ScrimDateValidationResult {
  valid: boolean;
  todayDate: string;
  minDate: string;
  diffDays: number | null;
  message?: string;
}

export function validateScrimBookingDate(
  scrimDate: string,
  now: Date = new Date()
): ScrimDateValidationResult {
  const todayDate = getWibTodayIso(now);
  const minDate = addDaysToIsoDate(todayDate, MIN_SCRIM_BOOKING_LEAD_DAYS);
  const todayMs = parseIsoToUtcMs(todayDate)!;
  const targetMs = parseIsoToUtcMs(scrimDate);

  if (targetMs === null) {
    return {
      valid: false,
      todayDate,
      minDate,
      diffDays: null,
      message: 'Format tanggal scrim tidak valid. Gunakan format YYYY-MM-DD.',
    };
  }

  const diffDays = Math.round((targetMs - todayMs) / MS_PER_DAY);
  if (diffDays < MIN_SCRIM_BOOKING_LEAD_DAYS) {
    return {
      valid: false,
      todayDate,
      minDate,
      diffDays,
      message: `Proses booking scrim minimal H-${MIN_SCRIM_BOOKING_LEAD_DAYS} sebelum tanggal scrim dimulai (paling awal ${minDate}).`,
    };
  }

  return {
    valid: true,
    todayDate,
    minDate,
    diffDays,
  };
}
