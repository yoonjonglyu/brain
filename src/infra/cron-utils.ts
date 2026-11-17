// src/infra/cron-utils.ts
// Standard 5-field Cron parser, IANA Timezone-aware evaluator & formatter
// Format: minute(0-59) hour(0-23) day-of-month(1-31) month(1-12) day-of-week(0-6, Sun=0 or 7=Sun)

import config from './config/index.js';

export interface CronMatchFields {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  hasRestrictedDom: boolean;
  hasRestrictedDow: boolean;
}

const CRON_ALIASES: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

/**
 * Dynamically resolve the IANA timezone for cron evaluation in order: config -> env -> OS default.
 */
export function resolveCronTimezone(explicitTz?: string | null): string {
  const candidates: Array<string | undefined | null> = [explicitTz, process.env.BRAIN_TIMEZONE];
  try {
    if (config && typeof config.get === 'function') {
      candidates.push(config.get('system.timezone'));
    }
  } catch {}
  candidates.push(Intl.DateTimeFormat().resolvedOptions().timeZone);
  candidates.push('UTC');

  for (const tz of candidates) {
    const clean = typeof tz === 'string' ? tz.trim() : '';
    if (!clean) continue;
    try {
      Intl.DateTimeFormat('en-US', { timeZone: clean });
      return clean;
    } catch {
      // Fallback to next candidate if timezone string is invalid
    }
  }
  return 'UTC';
}

function getZonedDateParts(
  date: Date,
  timeZone: string
): { month: number; day: number; hour: number; minute: number; weekday: number } {
  const parts = getFormatter(timeZone).formatToParts(date);
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let weekday = 0;

  for (const p of parts) {
    if (p.type === 'month') month = parseInt(p.value, 10);
    else if (p.type === 'day') day = parseInt(p.value, 10);
    else if (p.type === 'hour') {
      const parsedH = parseInt(p.value, 10);
      hour = parsedH === 24 ? 0 : parsedH;
    } else if (p.type === 'minute') minute = parseInt(p.value, 10);
    else if (p.type === 'weekday') weekday = WEEKDAY_MAP[p.value] ?? 0;
  }

  return { month, day, hour, minute, weekday };
}

function parseField(field: string, min: number, max: number, allowSunday7 = false): Set<number> {
  const values = new Set<number>();
  const subparts = field.split(',');

  for (const part of subparts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    if (trimmed.includes('/')) {
      const [rangeStr, stepStr] = trimmed.split('/');
      const step = parseInt(stepStr, 10);
      if (isNaN(step) || step <= 0) {
        throw new Error(`Invalid step in cron field '${trimmed}'`);
      }

      let start = min;
      let end = max;

      if (rangeStr !== '*') {
        if (rangeStr.includes('-')) {
          const [rStart, rEnd] = rangeStr.split('-').map((v) => parseInt(v, 10));
          if (isNaN(rStart) || isNaN(rEnd)) throw new Error(`Invalid range in cron field '${trimmed}'`);
          start = rStart;
          end = rEnd;
        } else {
          start = parseInt(rangeStr, 10);
          if (isNaN(start)) throw new Error(`Invalid value in cron field '${trimmed}'`);
        }
      }

      for (let i = start; i <= end; i += step) {
        let val = i;
        if (allowSunday7 && val === 7) val = 0;
        if (val >= min && val <= max) values.add(val);
      }
      continue;
    }

    if (trimmed.includes('-')) {
      const [rStart, rEnd] = trimmed.split('-').map((v) => parseInt(v, 10));
      if (isNaN(rStart) || isNaN(rEnd) || rStart > rEnd) {
        throw new Error(`Invalid range in cron field '${trimmed}'`);
      }
      for (let i = rStart; i <= rEnd; i++) {
        let val = i;
        if (allowSunday7 && val === 7) val = 0;
        if (val >= min && val <= max) values.add(val);
      }
      continue;
    }

    if (trimmed === '*') {
      for (let i = min; i <= max; i++) {
        values.add(i);
      }
      continue;
    }

    let val = parseInt(trimmed, 10);
    if (isNaN(val)) {
      throw new Error(`Invalid numeric value in cron field '${trimmed}'`);
    }
    if (allowSunday7 && val === 7) val = 0;
    if (val < min || val > max) {
      throw new Error(`Value ${val} out of bounds (${min}-${max}) in cron field '${trimmed}'`);
    }
    values.add(val);
  }

  return values;
}

export function isValidCron(cronExpr: string): boolean {
  try {
    parseCronExpression(cronExpr);
    return true;
  } catch {
    return false;
  }
}

export function parseCronExpression(cronExpr: string): CronMatchFields {
  const key = cronExpr.trim().toLowerCase();
  const raw = CRON_ALIASES[key] || cronExpr.trim();
  const normalized = raw.replace(/\s+/g, ' ');
  const parts = normalized.split(' ');

  if (parts.length !== 5) {
    throw new Error(`Cron expression must have exactly 5 fields, got ${parts.length} ('${cronExpr}')`);
  }

  const [minStr, hourStr, domStr, monthStr, dowStr] = parts;

  return {
    minutes: parseField(minStr, 0, 59),
    hours: parseField(hourStr, 0, 23),
    daysOfMonth: parseField(domStr, 1, 31),
    months: parseField(monthStr, 1, 12),
    daysOfWeek: parseField(dowStr, 0, 6, true),
    hasRestrictedDom: domStr.trim() !== '*',
    hasRestrictedDow: dowStr.trim() !== '*',
  };
}

/**
 * Standard Vixie Cron DOM/DOW matching (OR if both are restricted rather than '*', otherwise AND)
 */
function matchesDayFields(parsed: CronMatchFields, dayOfMonth: number, dayOfWeek: number): boolean {
  const domOk = parsed.daysOfMonth.has(dayOfMonth);
  const dowOk = parsed.daysOfWeek.has(dayOfWeek);
  if (parsed.hasRestrictedDom && parsed.hasRestrictedDow) {
    return domOk || dowOk;
  }
  return domOk && dowOk;
}

/**
 * Compute the next cron execution time based on the given IANA timezone (or system/config timezone if omitted).
 */
export function getNextCronOccurrence(
  cronExpr: string,
  fromDate: Date = new Date(),
  timeZone?: string
): Date {
  const parsed = parseCronExpression(cronExpr);
  const tz = resolveCronTimezone(timeZone);

  // Start checking from the next whole minute
  const nextMs = Math.floor(fromDate.getTime() / 60000) * 60000 + 60000;
  const cursor = new Date(nextMs);

  // Max 5-year range (~2,635,200 minutes)
  const maxMinutes = 5 * 366 * 24 * 60;
  let steppedMinutes = 0;

  while (steppedMinutes <= maxMinutes) {
    const p = getZonedDateParts(cursor, tz);

    if (!parsed.months.has(p.month) || !matchesDayFields(parsed, p.day, p.weekday)) {
      // Safely jump close to midnight of the next day (leave -60m margin for DST shifts)
      const minsToTomorrow = Math.max(1, (23 - p.hour) * 60 + (60 - p.minute));
      const jump = minsToTomorrow > 120 ? minsToTomorrow - 60 : minsToTomorrow;
      cursor.setTime(cursor.getTime() + jump * 60000);
      steppedMinutes += jump;
      continue;
    }

    if (!parsed.hours.has(p.hour)) {
      const minsToNextHour = Math.max(1, 60 - p.minute);
      cursor.setTime(cursor.getTime() + minsToNextHour * 60000);
      steppedMinutes += minsToNextHour;
      continue;
    }

    if (!parsed.minutes.has(p.minute)) {
      cursor.setTime(cursor.getTime() + 60000);
      steppedMinutes += 1;
      continue;
    }

    return cursor;
  }

  throw new Error(`Unable to find next cron occurrence within search limits for '${cronExpr}'`);
}

/**
 * Format the next run timestamp string with dynamically resolved timezone and locale.
 */
export function formatNextRun(
  date: Date,
  options: { timeZone?: string; locale?: string } = {}
): string {
  const tz = resolveCronTimezone(options.timeZone);
  const rawLocale =
    options.locale ||
    (process.env.BRAIN_LOCALE || process.env.LANG || 'ko-KR').toLowerCase();
  const locale = rawLocale.startsWith('en') ? 'en-US' : 'ko-KR';

  const formatted = date.toLocaleString(locale, {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `${formatted} (${tz})`;
}
