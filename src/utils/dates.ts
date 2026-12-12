/**
 * ============================================================
 * File: src/utils/dates.ts
 * Purpose: Date and time utilities (UTC-first)
 * ============================================================
 *
 * DESIGN PRINCIPLES:
 *   1. All timestamps use ISO 8601 UTC strings
 *   2. No local-time-dependent business logic
 *   3. Pure functions where possible
 *   4. Portable — no Cloudflare-specific types
 *   5. Millisecond precision for ordering
 *   6. Invalid input is handled explicitly
 *
 * ============================================================
 */

// ============================================================
// CONSTANTS
// ============================================================

export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_HOUR = 60 * MS_PER_MINUTE;
export const MS_PER_DAY = 24 * MS_PER_HOUR;

const MIN_UTC_HOUR = 0;
const MAX_UTC_HOUR = 23;
const MINUTE_MIN = 0;
const MINUTE_MAX = 59;


// ============================================================
// CURRENT TIME
// ============================================================

export function now(): string {
    return new Date().toISOString();
}

export function nowMs(): number {
    return Date.now();
}


// ============================================================
// PARSING
// ============================================================

export function parseISO(
    value: string | null | undefined,
): Date | null {
    if (!value) {
        return null;
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    return date;
}


// ============================================================
// FORMATTING
// ============================================================

export function toISO(date: Date): string {
    if (Number.isNaN(date.getTime())) {
        throw new RangeError('Invalid date');
    }

    return date.toISOString();
}

export function toDateString(value: Date | string): string {
    const date = typeof value === 'string' ? parseISO(value) : value;

    if (!date || Number.isNaN(date.getTime())) {
        throw new RangeError('Invalid date');
    }

    return date.toISOString().slice(0, 10);
}


// ============================================================
// ARITHMETIC
// ============================================================

export function addMs(date: Date, ms: number): Date {
    return new Date(date.getTime() + ms);
}

export function addSeconds(date: Date, seconds: number): Date {
    return addMs(date, seconds * MS_PER_SECOND);
}

export function addMinutes(date: Date, minutes: number): Date {
    return addMs(date, minutes * MS_PER_MINUTE);
}

export function addHours(date: Date, hours: number): Date {
    return addMs(date, hours * MS_PER_HOUR);
}

export function addDays(date: Date, days: number): Date {
    return addMs(date, days * MS_PER_DAY);
}


// ============================================================
// COMPARISON
// ============================================================

export function hasPassed(value: string | null | undefined): boolean {
    if (!value) {
        return true;
    }

    const date = parseISO(value);

    if (!date) {
        return true;
    }

    return date.getTime() <= Date.now();
}

export function isFuture(value: string | null | undefined): boolean {
    if (!value) {
        return false;
    }

    const date = parseISO(value);

    if (!date) {
        return false;
    }

    return date.getTime() > Date.now();
}

export function isSameUTCDay(a: string, b: string): boolean {
    return toDateString(a) === toDateString(b);
}


// ============================================================
// DIFFERENCES
// ============================================================

export function minutesUntil(value: string | null | undefined): number {
    if (!value) {
        return 0;
    }

    const date = parseISO(value);

    if (!date) {
        return 0;
    }

    const diff = date.getTime() - Date.now();

    if (diff <= 0) {
        return 0;
    }

    return Math.floor(diff / MS_PER_MINUTE);
}

export function secondsUntil(value: string | null | undefined): number {
    if (!value) {
        return 0;
    }

    const date = parseISO(value);

    if (!date) {
        return 0;
    }

    const diff = date.getTime() - Date.now();

    if (diff <= 0) {
        return 0;
    }

    return Math.floor(diff / MS_PER_SECOND);
}

export function diffMs(a: string, b: string): number | null {
    const dateA = parseISO(a);
    const dateB = parseISO(b);

    if (!dateA || !dateB) {
        return null;
    }

    return Math.abs(dateA.getTime() - dateB.getTime());
}


// ============================================================
// DAY BOUNDARIES (UTC)
// ============================================================

export function startOfUTCDay(date: Date): Date {
    const copy = new Date(date);
    copy.setUTCHours(0, 0, 0, 0);
    return copy;
}

export function endOfUTCDay(date: Date): Date {
    const copy = new Date(date);
    copy.setUTCHours(23, 59, 59, 999);
    return copy;
}

export function todayUTC(): string {
    return toDateString(new Date());
}


// ============================================================
// SCHEDULING HELPERS
// ============================================================

function validateUTCTime(hour: number, minute: number): void {
    if (!Number.isInteger(hour) || hour < MIN_UTC_HOUR || hour > MAX_UTC_HOUR) {
        throw new RangeError('UTC hour must be an integer between 0 and 23');
    }

    if (!Number.isInteger(minute) || minute < MINUTE_MIN || minute > MINUTE_MAX) {
        throw new RangeError('UTC minute must be an integer between 0 and 59');
    }
}

export function nextUTCTime(hour: number, minute: number): Date {
    validateUTCTime(hour, minute);

    const current = new Date();
    const target = new Date(current);

    target.setUTCHours(hour, minute, 0, 0);

    if (target.getTime() <= current.getTime()) {
        target.setUTCDate(target.getUTCDate() + 1);
    }

    return target;
}

export function nextUTCTimeISO(hour: number, minute: number): string {
    return nextUTCTime(hour, minute).toISOString();
}


// ============================================================
// WINDOW HELPERS
// ============================================================

export function isWithinLastHours(value: string, hours: number): boolean {
    const date = parseISO(value);

    if (!date || hours < 0) {
        return false;
    }

    const cutoff = Date.now() - hours * MS_PER_HOUR;

    return date.getTime() >= cutoff;
}

export function isWithinLastDays(value: string, days: number): boolean {
    if (days < 0) {
        return false;
    }

    return isWithinLastHours(value, days * 24);
}
