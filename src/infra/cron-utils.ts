// src/infra/cron-utils.ts
// Lightweight standard 5-field Cron parser and next occurrence evaluator
// Format: minute(0-59) hour(0-23) day-of-month(1-31) month(1-12) day-of-week(0-6, Sun=0 or 7=Sun)

export interface CronMatchFields {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
}

/**
 * Standard cron alias expansion
 */
const CRON_ALIASES: Record<string, string> = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
};

/**
 * Parses a single cron field expression (e.g. "*", "5", "1-5", "div-10", "1,2,3")
 */
function parseField(field: string, min: number, max: number, allowSunday7 = false): Set<number> {
  const values = new Set<number>();
  const subparts = field.split(',');

  for (const part of subparts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    // Step: e.g. "*/15" or "10-30/5"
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

    // Range: e.g. "1-5"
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

    // Wildcard: "*"
    if (trimmed === '*') {
      for (let i = min; i <= max; i++) {
        values.add(i);
      }
      continue;
    }

    // Exact value: e.g. "5"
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

/**
 * Validates whether a cron expression is valid
 */
export function isValidCron(cronExpr: string): boolean {
  try {
    parseCronExpression(cronExpr);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses full 5-part cron expression into field sets
 */
export function parseCronExpression(cronExpr: string): CronMatchFields {
  const normalized = (CRON_ALIASES[cronExpr.trim()] || cronExpr.trim()).replace(/\s+/g, ' ');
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
  };
}

/**
 * Calculates the next occurrence Date for a cron expression starting from fromDate (exclusive)
 */
export function getNextCronOccurrence(cronExpr: string, fromDate: Date = new Date()): Date {
  const parsed = parseCronExpression(cronExpr);

  // Start checking from the next whole minute
  const next = new Date(fromDate.getTime());
  next.setSeconds(0, 0);
  next.setMinutes(next.getMinutes() + 1);

  // Safety limit: up to 5 years (approx 5 * 366 * 24 * 60 minutes) to prevent infinite loops
  const maxIterations = 5 * 366 * 24 * 60;
  let iterations = 0;

  while (iterations < maxIterations) {
    const month = next.getMonth() + 1; // 1-12
    if (!parsed.months.has(month)) {
      // Advance to start of next month
      next.setMonth(next.getMonth() + 1, 1);
      next.setHours(0, 0, 0, 0);
      iterations += 60;
      continue;
    }

    const dayOfMonth = next.getDate();
    const dayOfWeek = next.getDay(); // 0-6 (0=Sun)

    if (!parsed.daysOfMonth.has(dayOfMonth) || !parsed.daysOfWeek.has(dayOfWeek)) {
      // Advance to start of next day
      next.setDate(next.getDate() + 1);
      next.setHours(0, 0, 0, 0);
      iterations += 60;
      continue;
    }

    const hour = next.getHours();
    if (!parsed.hours.has(hour)) {
      // Advance to start of next hour
      next.setHours(next.getHours() + 1, 0, 0, 0);
      iterations += 60;
      continue;
    }

    const minute = next.getMinutes();
    if (!parsed.minutes.has(minute)) {
      next.setMinutes(next.getMinutes() + 1);
      iterations++;
      continue;
    }

    // Found exact match!
    return next;
  }

  throw new Error(`Unable to find next cron occurrence within search limits for '${cronExpr}'`);
}

/**
 * Formats a user-friendly description of next run time
 */
export function formatNextRun(date: Date): string {
  return date.toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
