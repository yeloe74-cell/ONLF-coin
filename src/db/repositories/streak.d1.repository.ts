/**
 * File: src/db/repositories/streak.d1.repository.ts
 * Purpose: Cloudflare D1 implementation of StreakRepository
 * Level: Production-Grade
 *
 * Architecture:
 *   Service → StreakRepository → D1StreakRepository → DatabaseClient
 *
 * Rules:
 *   - Server/service owns authoritative time.
 *   - Never mutates wallets.coin_balance.
 *   - Never inserts ledger_transactions.
 *   - Never calculates rewards/shares.
 *   - Never bans users or makes fraud decisions.
 *   - Guarded writes use optimistic concurrency.
 */

import type {
    FindOptions,
    FindResult,
} from '../types';
import { DatabaseError } from '../types';

import {
    StreakRepository,
    type Streak,
    type StreakCheckIn,
    type StreakEvent,
    type StreakEventInput,
    type StreakEventType,
    type CreateStreakInput,
    type RecordCheckInInput,
    type RecordCheckInResult,
    type ResetStreakInput,
    type UpdateWeeklyActivityInput,
    type UpdateSharesInput,
    type SetPausedInput,
    type StreakFilter,
    type StreakHistoryOptions,
    type StreakLeaderboardOptions,
    type StreakStats,
} from './streak.repository';

// ============================================================
// ROW TYPES
// ============================================================

interface StreakRow {
    user_id: string;
    current_streak: number;
    longest_streak: number;
    last_activity_date: string | null;
    next_eligible_at: string | null;
    total_check_ins: number;
    weekly_active_days: number;
    current_week_start: string | null;
    total_shares: number;
    current_share_level: number;
    is_paused: number;
    version: number;
    created_at: string;
    updated_at: string;
}

interface CheckInRow {
    id: string;
    user_id: string;
    activity_date: string;
    check_in_at: string;
    streak_before: number;
    streak_after: number;
    idempotency_key: string;
    created_at: string;
}

interface EventRow {
    id: string;
    user_id: string;
    event_at: string;
    event_type: string;
    streak_value: number;
    previous_streak_value: number | null;
    idempotency_key: string | null;
    metadata: string | null;
    created_at: string;
}

interface CountRow { count: number; }
interface SumRow { total: number | null; }
interface MaxRow { max_value: number | null; }
interface IdRow { id: string; }
interface VersionRow { version: number; }

// ============================================================
// CONSTANTS
// ============================================================

const STREAK_COLUMNS = `
    user_id, current_streak, longest_streak,
    last_activity_date, next_eligible_at,
    total_check_ins, weekly_active_days,
    current_week_start, total_shares,
    current_share_level, is_paused,
    version, created_at, updated_at
`;

const CHECKIN_COLUMNS = `
    id, user_id, activity_date, check_in_at,
    streak_before, streak_after,
    idempotency_key, created_at
`;

const EVENT_COLUMNS = `
    id, user_id, event_at, event_type,
    streak_value, previous_streak_value,
    idempotency_key, metadata, created_at
`;

const ALLOWED_STREAK_ORDER = new Set<string>([
    'updated_at', 'current_streak', 'longest_streak',
    'last_activity_date', 'total_check_ins',
    'weekly_active_days', 'total_shares', 'version',
]);

const ALLOWED_CHECKIN_ORDER = new Set<string>([
    'check_in_at', 'activity_date', 'created_at',
]);

const ALLOWED_EVENT_ORDER = new Set<string>([
    'event_at', 'created_at',
]);

const VALID_EVENT_TYPES: ReadonlySet<string> = new Set([
    'STARTED', 'CONTINUED', 'BROKEN',
    'RESET', 'MILESTONE', 'RECOVERY',
]);

const BULK_CHUNK_SIZE = 400;
const MAX_LIMIT = 500;
const MAX_STREAK_VALUE = 100000;

// ============================================================
// ERRORS
// ============================================================

function invalidInput(message: string): DatabaseError {
    return new DatabaseError({
        code: 'DB_INVALID_INPUT',
        message,
        operation: 'query',
    });
}

function invalidResult(message: string): DatabaseError {
    return new DatabaseError({
        code: 'DB_INVALID_RESULT',
        message,
        operation: 'query',
    });
}

function operationFailure(message: string): DatabaseError {
    return new DatabaseError({
        code: 'DB_ATOMIC_OPERATION_FAILED',
        message,
        operation: 'atomic',
    });
}

// ============================================================
// VALIDATION
// ============================================================

function requireId(value: string, field: string): string {
    if (typeof value !== 'string') {
        throw invalidInput(`${field} must be a string`);
    }
    const result = value.trim();
    if (!result) throw invalidInput(`${field} is required`);
    if (result.length > 255) throw invalidInput(`${field} too long`);
    return result;
}

function requireTimestamp(value: string, field: string): string {
    const result = requireId(value, field);
    if (Number.isNaN(Date.parse(result))) {
        throw invalidInput(`${field} must be a valid timestamp`);
    }
    return result;
}

function requireDate(value: string, field: string): string {
    const result = requireId(value, field);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) {
        throw invalidInput(`${field} must be YYYY-MM-DD`);
    }
    const [year, month, day] = result.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
        date.getUTCFullYear() !== year ||
        date.getUTCMonth() !== month - 1 ||
        date.getUTCDate() !== day
    ) {
        throw invalidInput(`${field} is not a valid calendar date`);
    }
    return result;
}

function requireStreakValue(value: number, field: string): number {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_STREAK_VALUE) {
        throw invalidInput(`${field} must be 0..${MAX_STREAK_VALUE}`);
    }
    return value;
}

function requireNonNegativeInteger(value: number, field: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw invalidInput(`${field} must be a non-negative integer`);
    }
    return value;
}

function requireWeeklyDays(value: number): number {
    if (!Number.isSafeInteger(value) || value < 0 || value > 7) {
        throw invalidInput('weeklyActiveDays must be 0..7');
    }
    return value;
}

function normalizeLimit(value?: number): number {
    if (value === undefined) return 50;
    if (!Number.isInteger(value) || value < 1) {
        throw invalidInput('limit must be a positive integer');
    }
    return Math.min(value, MAX_LIMIT);
}

function normalizeOffset(value?: number): number {
    if (value === undefined) return 0;
    if (!Number.isInteger(value) || value < 0) {
        throw invalidInput('offset must be a non-negative integer');
    }
    return value;
}

function normalizeOrderBy(
    value: string | undefined,
    allowed: ReadonlySet<string>,
    fallback: string,
): string {
    if (!value) return fallback;
    const result = value.trim();
    if (!allowed.has(result)) {
        throw invalidInput(`Invalid order column: ${value}`);
    }
    return result;
}

function normalizeOrderDirection(value?: string): 'ASC' | 'DESC' {
    if (!value) return 'DESC';
    const result = value.trim().toUpperCase();
    if (result !== 'ASC' && result !== 'DESC') {
        throw invalidInput(`Invalid order direction: ${value}`);
    }
    return result;
}

function isEventType(value: string): value is StreakEventType {
    return VALID_EVENT_TYPES.has(value);
}

// ============================================================
// MAPPERS
// ============================================================

function toStreak(row: StreakRow): Streak {
    if (!row.user_id) throw invalidResult('Missing streak.user_id');
    if (row.is_paused !== 0 && row.is_paused !== 1) {
        throw invalidResult('Invalid streak.is_paused');
    }
    return {
        user_id: row.user_id,
        current_streak: row.current_streak,
        longest_streak: row.longest_streak,
        last_activity_date: row.last_activity_date,
        next_eligible_at: row.next_eligible_at,
        total_check_ins: row.total_check_ins,
        weekly_active_days: row.weekly_active_days,
        current_week_start: row.current_week_start,
        total_shares: row.total_shares,
        current_share_level: row.current_share_level,
        is_paused: row.is_paused,
        version: row.version,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

function toCheckIn(row: CheckInRow): StreakCheckIn {
    if (!row.id || !row.user_id || !row.idempotency_key) {
        throw invalidResult('Invalid check-in row');
    }
    return {
        id: row.id,
        user_id: row.user_id,
        activity_date: row.activity_date,
        check_in_at: row.check_in_at,
        streak_before: row.streak_before,
        streak_after: row.streak_after,
        idempotency_key: row.idempotency_key,
        created_at: row.created_at,
    };
}

function toEvent(row: EventRow): StreakEvent {
    if (!row.id || !row.user_id) {
        throw invalidResult('Invalid streak event row');
    }
    if (!isEventType(row.event_type)) {
        throw invalidResult(`Invalid event_type: ${row.event_type}`);
    }
    return {
        id: row.id,
        user_id: row.user_id,
        event_at: row.event_at,
        event_type: row.event_type,
        streak_value: row.streak_value,
        previous_streak_value: row.previous_streak_value,
        idempotency_key: row.idempotency_key,
        metadata: row.metadata,
        created_at: row.created_at,
    };
}

// ============================================================
// REPOSITORY
// ============================================================

export class D1StreakRepository extends StreakRepository {
    constructor(db: import('../types').DatabaseClient) {
        super(db);
    }

    // ==========================================================
    // LOOKUP
    // ==========================================================

    async findByUserId(userId: string): Promise<Streak | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<StreakRow>(
            `SELECT ${STREAK_COLUMNS} FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row ? toStreak(row) : null;
    }

    async existsByUserId(userId: string): Promise<boolean> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<IdRow>(
            `SELECT user_id AS id FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row !== null;
    }

    async getCurrentStreak(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ current_streak: number }>(
            `SELECT current_streak FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.current_streak ?? null;
    }

    async getLongestStreak(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ longest_streak: number }>(
            `SELECT longest_streak FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.longest_streak ?? null;
    }

    async getLastActivityDate(userId: string): Promise<string | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ last_activity_date: string | null }>(
            `SELECT last_activity_date FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.last_activity_date ?? null;
    }

    async getNextEligibleAt(userId: string): Promise<string | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ next_eligible_at: string | null }>(
            `SELECT next_eligible_at FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.next_eligible_at ?? null;
    }

    async getVersion(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<VersionRow>(
            `SELECT version FROM streaks WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.version ?? null;
    }

    // ==========================================================
    // CREATE
    // ==========================================================

    async createForUser(input: CreateStreakInput): Promise<Streak> {
        if (!input) throw invalidInput('input required');
        const userId = requireId(input.userId, 'userId');

        await this.execute(
            `INSERT INTO streaks (
                user_id, current_streak, longest_streak,
                last_activity_date, next_eligible_at,
                total_check_ins, weekly_active_days,
                current_week_start, total_shares,
                current_share_level, is_paused,
                version, created_at, updated_at
            ) VALUES (
                ?, 0, 0, NULL, NULL, 0, 0, NULL, 0, 0, 0, 0,
                datetime('now'), datetime('now')
            )
            ON CONFLICT(user_id) DO NOTHING`,
            [userId],
        );

        const state = await this.findByUserId(userId);
        if (!state) throw operationFailure('Streak creation failed');
        return state;
    }

    // ==========================================================
    // CHECK-IN LOOKUPS
    // ==========================================================

    async findCheckInByKey(
        userId: string,
        idempotencyKey: string,
    ): Promise<StreakCheckIn | null> {
        const uid = requireId(userId, 'userId');
        const key = requireId(idempotencyKey, 'idempotencyKey');
        const row = await this.queryOne<CheckInRow>(
            `SELECT ${CHECKIN_COLUMNS} FROM streak_check_ins
             WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
            [uid, key],
        );
        return row ? toCheckIn(row) : null;
    }

    async findCheckInByDate(
        userId: string,
        activityDate: string,
    ): Promise<StreakCheckIn | null> {
        const uid = requireId(userId, 'userId');
        const date = requireDate(activityDate, 'activityDate');
        const row = await this.queryOne<CheckInRow>(
            `SELECT ${CHECKIN_COLUMNS} FROM streak_check_ins
             WHERE user_id = ? AND activity_date = ? LIMIT 1`,
            [uid, date],
        );
        return row ? toCheckIn(row) : null;
    }

    async hasCheckInOnDate(
        userId: string,
        activityDate: string,
    ): Promise<boolean> {
        const uid = requireId(userId, 'userId');
        const date = requireDate(activityDate, 'activityDate');
        const row = await this.queryOne<IdRow>(
            `SELECT id FROM streak_check_ins
             WHERE user_id = ? AND activity_date = ? LIMIT 1`,
            [uid, date],
        );
        return row !== null;
    }

    // ==========================================================
    // CHECK-IN HISTORY
    // ==========================================================

    async listCheckIns(
        userId: string,
        options: StreakHistoryOptions = {},
    ): Promise<FindResult<StreakCheckIn>> {
        const uid = requireId(userId, 'userId');
        const conditions = ['user_id = ?'];
        const params: unknown[] = [uid];

        if (options.fromDate) {
            conditions.push('activity_date >= ?');
            params.push(requireDate(options.fromDate, 'fromDate'));
        }
        if (options.toDate) {
            conditions.push('activity_date <= ?');
            params.push(requireDate(options.toDate, 'toDate'));
        }

        const where = conditions.join(' AND ');
        const orderBy = normalizeOrderBy(
            options.orderBy, ALLOWED_CHECKIN_ORDER, 'check_in_at',
        );
        const direction = normalizeOrderDirection(options.orderDirection);
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const count = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streak_check_ins WHERE ${where}`,
            params,
        );

        const rows = await this.queryMany<CheckInRow>(
            `SELECT ${CHECKIN_COLUMNS} FROM streak_check_ins
             WHERE ${where}
             ORDER BY ${orderBy} ${direction}, id ASC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset],
        );

        return {
            items: rows.map(toCheckIn),
            total: count?.count ?? 0,
            limit,
            offset,
        };
    }

    async countCheckIns(userId: string): Promise<number> {
        const uid = requireId(userId, 'userId');
        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streak_check_ins WHERE user_id = ?`,
            [uid],
        );
        return row?.count ?? 0;
    }

    async countCheckInsBetween(
        userId: string,
        fromDate: string,
        toDate: string,
    ): Promise<number> {
        const uid = requireId(userId, 'userId');
        const from = requireDate(fromDate, 'fromDate');
        const to = requireDate(toDate, 'toDate');
        if (from > to) throw invalidInput('fromDate cannot be after toDate');

        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streak_check_ins
             WHERE user_id = ? AND activity_date BETWEEN ? AND ?`,
            [uid, from, to],
        );
        return row?.count ?? 0;
    }

    // ==========================================================
    // RECORD CHECK-IN
    // ==========================================================

    async recordCheckIn(
        input: RecordCheckInInput,
    ): Promise<RecordCheckInResult> {
        if (!input) throw invalidInput('input required');

        const userId = requireId(input.userId, 'userId');
        const checkInId = requireId(input.checkInId, 'checkInId');
        const checkInAt = requireTimestamp(input.checkInAt, 'checkInAt');
        const activityDate = requireDate(input.activityDate, 'activityDate');
        const streakBefore = requireStreakValue(input.streakBefore, 'streakBefore');
        const streakAfter = requireStreakValue(input.streakAfter, 'streakAfter');
        const idempotencyKey = requireId(input.idempotencyKey, 'idempotencyKey');
        const weeklyDays = requireWeeklyDays(input.weeklyActiveDays);
        const weekStart = requireDate(input.currentWeekStart, 'currentWeekStart');
        const updatedAt = requireTimestamp(input.updatedAt, 'updatedAt');

        const nextEligibleAt = input.nextEligibleAt === null
            ? null
            : requireTimestamp(input.nextEligibleAt, 'nextEligibleAt');

        if (streakAfter !== streakBefore + 1) {
            throw invalidInput('streakAfter must equal streakBefore + 1');
        }

        const existing = await this.findCheckInByKey(userId, idempotencyKey);
        if (existing) {
            const state = await this.findByUserId(userId);
            if (!state) throw operationFailure('Streak missing for duplicate check-in');
            return {
                recorded: false, duplicate: true, staleState: false,
                state, checkIn: existing,
            };
        }

        const current = await this.findByUserId(userId);
        if (!current) throw operationFailure('Streak missing');

        if (current.version !== input.guard.expectedVersion) {
            return {
                recorded: false, duplicate: false, staleState: true,
                state: current, checkIn: null,
            };
        }

        const statements: { sql: string; params: unknown[] }[] = [
            {
                sql: `UPDATE streaks SET
                        current_streak = ?,
                        longest_streak = CASE WHEN ? > longest_streak THEN ? ELSE longest_streak END,
                        last_activity_date = ?,
                        next_eligible_at = ?,
                        total_check_ins = total_check_ins + 1,
                        weekly_active_days = ?,
                        current_week_start = ?,
                        version = version + 1,
                        updated_at = ?
                      WHERE user_id = ? AND version = ?`,
                params: [
                    streakAfter, streakAfter, streakAfter,
                    activityDate, nextEligibleAt,
                    weeklyDays, weekStart, updatedAt,
                    userId, input.guard.expectedVersion,
                ],
            },
            {
                sql: `INSERT INTO streak_check_ins (
                        id, user_id, activity_date, check_in_at,
                        streak_before, streak_after,
                        idempotency_key, created_at
                      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                params: [
                    checkInId, userId, activityDate, checkInAt,
                    streakBefore, streakAfter, idempotencyKey, checkInAt,
                ],
            },
        ];

        for (const event of input.events) {
            statements.push(this.buildEventStatement(event, userId));
        }

        try {
            const results = await this.db.atomic(statements);

            if (!results[0] || results[0].affectedRows !== 1) {
                const latest = await this.findByUserId(userId);
                if (!latest) throw operationFailure('Streak missing after stale write');
                return {
                    recorded: false, duplicate: false, staleState: true,
                    state: latest, checkIn: null,
                };
            }
        } catch (error) {
            if (
                error instanceof DatabaseError &&
                error.code === 'DB_CONSTRAINT_VIOLATION'
            ) {
                const raced = await this.findCheckInByKey(userId, idempotencyKey);
                const state = await this.findByUserId(userId);
                if (raced && state) {
                    return {
                        recorded: false, duplicate: true, staleState: false,
                        state, checkIn: raced,
                    };
                }
            }
            throw error;
        }

        const finalState = await this.findByUserId(userId);
        const finalCheckIn = await this.findCheckInById(checkInId);

        if (!finalState || !finalCheckIn) {
            throw operationFailure('Check-in committed but could not be reloaded');
        }

        return {
            recorded: true, duplicate: false, staleState: false,
            state: finalState, checkIn: finalCheckIn,
        };
    }

    // ==========================================================
    // RESET
    // ==========================================================

    async resetStreak(input: ResetStreakInput): Promise<boolean> {
        const userId = requireId(input.userId, 'userId');
        const updatedAt = requireTimestamp(input.updatedAt, 'updatedAt');

        const statements: { sql: string; params: unknown[] }[] = [
            {
                sql: `UPDATE streaks SET
                        current_streak = 0,
                        version = version + 1,
                        updated_at = ?
                      WHERE user_id = ? AND version = ?`,
                params: [updatedAt, userId, input.guard.expectedVersion],
            },
        ];

        if (input.event) {
            statements.push(this.buildEventStatement(input.event, userId));
        }

        const results = await this.db.atomic(statements);
        return results[0]?.affectedRows === 1;
    }

    // ==========================================================
    // WEEKLY ACTIVITY
    // ==========================================================

    async updateWeeklyActivity(
        input: UpdateWeeklyActivityInput,
    ): Promise<boolean> {
        const userId = requireId(input.userId, 'userId');
        const days = requireWeeklyDays(input.weeklyActiveDays);
        const weekStart = requireDate(input.currentWeekStart, 'currentWeekStart');
        const updatedAt = requireTimestamp(input.updatedAt, 'updatedAt');

        let sql = `UPDATE streaks SET
                    weekly_active_days = ?,
                    current_week_start = ?,
                    version = version + 1,
                    updated_at = ?
                  WHERE user_id = ?`;
        const params: unknown[] = [days, weekStart, updatedAt, userId];

        if (input.guard) {
            sql += ' AND version = ?';
            params.push(input.guard.expectedVersion);
        }

        const result = await this.execute(sql, params);
        return result.affectedRows === 1;
    }

    // ==========================================================
    // SHARES
    // ==========================================================

    async updateShares(input: UpdateSharesInput): Promise<boolean> {
        const userId = requireId(input.userId, 'userId');
        const shares = requireNonNegativeInteger(input.totalShares, 'totalShares');
        const level = requireNonNegativeInteger(input.currentShareLevel, 'currentShareLevel');
        const updatedAt = requireTimestamp(input.updatedAt, 'updatedAt');

        let sql = `UPDATE streaks SET
                    total_shares = ?,
                    current_share_level = ?,
                    version = version + 1,
                    updated_at = ?
                  WHERE user_id = ?`;
        const params: unknown[] = [shares, level, updatedAt, userId];

        if (input.guard) {
            sql += ' AND version = ?';
            params.push(input.guard.expectedVersion);
        }

        const result = await this.execute(sql, params);
        return result.affectedRows === 1;
    }

    // ==========================================================
    // PAUSE
    // ==========================================================

    async setPaused(input: SetPausedInput): Promise<boolean> {
        const userId = requireId(input.userId, 'userId');
        const updatedAt = requireTimestamp(input.updatedAt, 'updatedAt');

        if (typeof input.isPaused !== 'boolean') {
            throw invalidInput('isPaused must be boolean');
        }

        const result = await this.execute(
            `UPDATE streaks SET
                is_paused = ?, version = version + 1, updated_at = ?
             WHERE user_id = ?`,
            [input.isPaused ? 1 : 0, updatedAt, userId],
        );
        return result.affectedRows === 1;
    }

    // ==========================================================
    // PRIVATE CHECK-IN HELPER
    // ==========================================================

    private async findCheckInById(id: string): Promise<StreakCheckIn | null> {
        const value = requireId(id, 'checkInId');
        const row = await this.queryOne<CheckInRow>(
            `SELECT ${CHECKIN_COLUMNS} FROM streak_check_ins WHERE id = ? LIMIT 1`,
            [value],
        );
        return row ? toCheckIn(row) : null;
    }

    // ==========================================================
    // EVENTS
    // ==========================================================

    async appendEvent(event: StreakEventInput): Promise<void> {
        const userId = requireId(event.userId, 'event.userId');
        const key = event.idempotencyKey === null
            ? null
            : requireId(event.idempotencyKey, 'event.idempotencyKey');

        if (key) {
            const existing = await this.findEventByKey(userId, key);
            if (existing) return;
        }

        const stmt = this.buildEventStatement(event, userId);

        try {
            await this.execute(stmt.sql, stmt.params);
        } catch (error) {
            if (
                error instanceof DatabaseError &&
                error.code === 'DB_CONSTRAINT_VIOLATION' &&
                key
            ) {
                const raced = await this.findEventByKey(userId, key);
                if (raced) return;
            }
            throw error;
        }
    }

    async findEventByKey(
        userId: string,
        idempotencyKey: string,
    ): Promise<StreakEvent | null> {
        const uid = requireId(userId, 'userId');
        const key = requireId(idempotencyKey, 'idempotencyKey');

        const row = await this.queryOne<EventRow>(
            `SELECT ${EVENT_COLUMNS} FROM streak_events
             WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
            [uid, key],
        );
        return row ? toEvent(row) : null;
    }

    async listEvents(
        userId: string,
        options: FindOptions = {},
    ): Promise<FindResult<StreakEvent>> {
        const uid = requireId(userId, 'userId');
        const orderBy = normalizeOrderBy(options.orderBy, ALLOWED_EVENT_ORDER, 'event_at');
        const direction = normalizeOrderDirection(options.orderDirection);
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const count = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streak_events WHERE user_id = ?`,
            [uid],
        );

        const rows = await this.queryMany<EventRow>(
            `SELECT ${EVENT_COLUMNS} FROM streak_events
             WHERE user_id = ?
             ORDER BY ${orderBy} ${direction}, id ASC
             LIMIT ? OFFSET ?`,
            [uid, limit, offset],
        );

        return {
            items: rows.map(toEvent),
            total: count?.count ?? 0,
            limit,
            offset,
        };
    }

    async countEventsByType(
        userId: string,
        eventType: StreakEventType,
    ): Promise<number> {
        const uid = requireId(userId, 'userId');
        if (!isEventType(eventType)) {
            throw invalidInput(`Invalid eventType: ${eventType}`);
        }

        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streak_events
             WHERE user_id = ? AND event_type = ?`,
            [uid, eventType],
        );
        return row?.count ?? 0;
    }

    // ==========================================================
    // LIST
    // ==========================================================

    async list(filter: StreakFilter = {}): Promise<FindResult<Streak>> {
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (filter.minCurrentStreak !== undefined) {
            conditions.push('current_streak >= ?');
            params.push(requireStreakValue(filter.minCurrentStreak, 'minCurrentStreak'));
        }
        if (filter.minLongestStreak !== undefined) {
            conditions.push('longest_streak >= ?');
            params.push(requireStreakValue(filter.minLongestStreak, 'minLongestStreak'));
        }
        if (filter.activeSince !== undefined) {
            conditions.push('last_activity_date >= ?');
            params.push(requireDate(filter.activeSince, 'activeSince'));
        }
        if (filter.isPaused !== undefined) {
            conditions.push('is_paused = ?');
            params.push(filter.isPaused ? 1 : 0);
        }

        const where = conditions.length > 0
            ? `WHERE ${conditions.join(' AND ')}`
            : '';
        const orderBy = normalizeOrderBy(filter.orderBy, ALLOWED_STREAK_ORDER, 'updated_at');
        const direction = normalizeOrderDirection(filter.orderDirection);
        const limit = normalizeLimit(filter.limit);
        const offset = normalizeOffset(filter.offset);

        const count = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streaks ${where}`,
            params,
        );

        const rows = await this.queryMany<StreakRow>(
            `SELECT ${STREAK_COLUMNS} FROM streaks
             ${where}
             ORDER BY ${orderBy} ${direction}, user_id ASC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset],
        );

        return {
            items: rows.map(toStreak),
            total: count?.count ?? 0,
            limit,
            offset,
        };
    }

    async listActiveStreaks(
        minCurrentStreak: number,
        options: FindOptions = {},
    ): Promise<FindResult<Streak>> {
        return this.list({
            minCurrentStreak: requireStreakValue(minCurrentStreak, 'minCurrentStreak'),
            isPaused: false,
            limit: options.limit,
            offset: options.offset,
            orderBy: options.orderBy,
            orderDirection: options.orderDirection,
        });
    }

    async findPotentiallyStaleUsers(
        beforeDate: string,
        limit: number,
    ): Promise<Streak[]> {
        const date = requireDate(beforeDate, 'beforeDate');
        const safeLimit = normalizeLimit(limit);

        const rows = await this.queryMany<StreakRow>(
            `SELECT ${STREAK_COLUMNS} FROM streaks
             WHERE is_paused = 0
               AND (last_activity_date IS NULL OR last_activity_date < ?)
             ORDER BY
                CASE WHEN last_activity_date IS NULL THEN 0 ELSE 1 END ASC,
                last_activity_date ASC,
                user_id ASC
             LIMIT ?`,
            [date, safeLimit],
        );
        return rows.map(toStreak);
    }

    // ==========================================================
    // BULK
    // ==========================================================

    async getStreaksForUsers(
        userIds: readonly string[],
    ): Promise<Map<string, Streak>> {
        const result = new Map<string, Streak>();
        const uniqueIds = [...new Set(userIds.map((id) => requireId(id, 'userId')))];

        for (let i = 0; i < uniqueIds.length; i += BULK_CHUNK_SIZE) {
            const chunk = uniqueIds.slice(i, i + BULK_CHUNK_SIZE);
            if (!chunk.length) continue;

            const placeholders = chunk.map(() => '?').join(', ');
            const rows = await this.queryMany<StreakRow>(
                `SELECT ${STREAK_COLUMNS} FROM streaks
                 WHERE user_id IN (${placeholders})`,
                chunk,
            );
            for (const row of rows) {
                result.set(row.user_id, toStreak(row));
            }
        }
        return result;
    }

    async getCurrentStreaks(
        userIds: readonly string[],
    ): Promise<Map<string, number>> {
        const result = new Map<string, number>();
        const uniqueIds = [...new Set(userIds.map((id) => requireId(id, 'userId')))];

        for (let i = 0; i < uniqueIds.length; i += BULK_CHUNK_SIZE) {
            const chunk = uniqueIds.slice(i, i + BULK_CHUNK_SIZE);
            if (!chunk.length) continue;

            const placeholders = chunk.map(() => '?').join(', ');
            const rows = await this.queryMany<{
                user_id: string;
                current_streak: number;
            }>(
                `SELECT user_id, current_streak FROM streaks
                 WHERE user_id IN (${placeholders})`,
                chunk,
            );
            for (const row of rows) {
                result.set(row.user_id, row.current_streak);
            }
        }
        return result;
    }

    // ==========================================================
    // LEADERBOARDS
    // ==========================================================

    async topByCurrentStreak(
        options: StreakLeaderboardOptions,
    ): Promise<Streak[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<StreakRow>(
            `SELECT ${STREAK_COLUMNS} FROM streaks
             WHERE is_paused = 0 AND current_streak > 0
             ORDER BY current_streak DESC, longest_streak DESC,
                      total_check_ins DESC, user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toStreak);
    }

    async topByLongestStreak(
        options: StreakLeaderboardOptions,
    ): Promise<Streak[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<StreakRow>(
            `SELECT ${STREAK_COLUMNS} FROM streaks
             WHERE is_paused = 0 AND longest_streak > 0
             ORDER BY longest_streak DESC, current_streak DESC,
                      total_check_ins DESC, user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toStreak);
    }

    // ==========================================================
    // AGGREGATION
    // ==========================================================

    async countByMinCurrentStreak(minimum: number): Promise<number> {
        const value = requireStreakValue(minimum, 'minimum');
        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM streaks WHERE current_streak >= ?`,
            [value],
        );
        return row?.count ?? 0;
    }

    async sumTotalShares(): Promise<number> {
        const row = await this.queryOne<SumRow>(
            `SELECT COALESCE(SUM(total_shares), 0) AS total FROM streaks`,
        );
        return row?.total ?? 0;
    }

    async getStats(): Promise<StreakStats> {
        const row = await this.queryOne<{
            total_users: number;
            active_users: number;
            paused_users: number;
            total_check_ins: number;
            max_current_streak: number | null;
            max_longest_streak: number | null;
            total_shares: number | null;
        }>(
            `SELECT
                COUNT(*) AS total_users,
                COALESCE(SUM(CASE WHEN is_paused = 0 AND current_streak > 0 THEN 1 ELSE 0 END), 0) AS active_users,
                COALESCE(SUM(CASE WHEN is_paused = 1 THEN 1 ELSE 0 END), 0) AS paused_users,
                COALESCE(SUM(total_check_ins), 0) AS total_check_ins,
                MAX(current_streak) AS max_current_streak,
                MAX(longest_streak) AS max_longest_streak,
                COALESCE(SUM(total_shares), 0) AS total_shares
             FROM streaks`,
        );

        if (!row) throw invalidResult('Unable to load streak statistics');

        return {
            totalUsers: row.total_users ?? 0,
            activeUsers: row.active_users ?? 0,
            pausedUsers: row.paused_users ?? 0,
            totalCheckIns: row.total_check_ins ?? 0,
            maxCurrentStreak: row.max_current_streak ?? 0,
            maxLongestStreak: row.max_longest_streak ?? 0,
            totalShares: row.total_shares ?? 0,
        };
    }

    // ==========================================================
    // PRIVATE EVENT BUILDER
    // ==========================================================

    private buildEventStatement(
        event: StreakEventInput,
        userId: string,
    ): { sql: string; params: unknown[] } {
        const eventId = requireId(event.id, 'event.id');
        const eventUserId = requireId(event.userId, 'event.userId');

        if (eventUserId !== userId) {
            throw invalidInput('Event userId must match parent userId');
        }

        const eventAt = requireTimestamp(event.eventAt, 'event.eventAt');

        if (!isEventType(event.eventType)) {
            throw invalidInput(`Invalid eventType: ${event.eventType}`);
        }

        const streakValue = requireStreakValue(event.streakValue, 'event.streakValue');

        const previous = event.previousStreakValue === null
            ? null
            : requireStreakValue(event.previousStreakValue, 'event.previousStreakValue');

        const key = event.idempotencyKey === null
            ? null
            : requireId(event.idempotencyKey, 'event.idempotencyKey');

        const createdAt = requireTimestamp(event.createdAt, 'event.createdAt');

        return {
            sql: `INSERT INTO streak_events (
                    id, user_id, event_at, event_type,
                    streak_value, previous_streak_value,
                    idempotency_key, metadata, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            params: [
                eventId, userId, eventAt, event.eventType,
                streakValue, previous, key, event.metadata, createdAt,
            ],
        };
    }
}
