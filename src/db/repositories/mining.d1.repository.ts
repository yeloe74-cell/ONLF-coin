/**
 * File: src/db/repositories/mining.d1.repository.ts
 * Purpose: Cloudflare D1 implementation of MiningRepository
 * Level: Production-Grade
 */

import type { MiningState } from '../../types/common';
import type { DatabaseClient, FindResult } from '../types';
import { DatabaseError } from '../types';
import {
    MiningRepository,
    type CreateMiningStateInput,
    type RecordClaimInput,
    type MiningFilter,
    type MiningLeaderboardOptions,
    type MiningTotals,
} from './mining.repository';

interface MiningRow {
    user_id: string;
    last_claim_at: string | null;
    next_claim_at: string | null;
    total_mined: number;
    total_claims: number;
    is_paused: number;
    updated_at: string;
}

interface CountRow { count: number; }
interface SumRow { total: number | null; }

const MINING_COLUMNS = `
    user_id, last_claim_at, next_claim_at,
    total_mined, total_claims, is_paused, updated_at
`;

const ALLOWED_ORDER_COLUMNS = new Set<string>([
    'updated_at', 'last_claim_at', 'next_claim_at',
    'total_mined', 'total_claims',
]);

const BULK_CHUNK_SIZE = 400;
const MAX_LIMIT = 500;

function invalidInput(message: string): DatabaseError {
    return new DatabaseError({ code: 'DB_INVALID_INPUT', message, operation: 'query' });
}

function invalidResult(message: string): DatabaseError {
    return new DatabaseError({ code: 'DB_INVALID_RESULT', message, operation: 'query' });
}

function operationFailure(message: string): DatabaseError {
    return new DatabaseError({ code: 'DB_ATOMIC_OPERATION_FAILED', message, operation: 'atomic' });
}

function requireId(value: string, field: string): string {
    if (typeof value !== 'string') throw invalidInput(`${field} must be a string`);
    const normalized = value.trim();
    if (!normalized) throw invalidInput(`${field} is required`);
    return normalized;
}

function requireTimestamp(value: string, field: string): string {
    const timestamp = requireId(value, field);
    if (Number.isNaN(Date.parse(timestamp))) {
        throw invalidInput(`${field} must be a valid timestamp`);
    }
    return timestamp;
}

function normalizeLimit(value: number): number {
    if (!Number.isInteger(value) || value < 1) throw invalidInput('limit must be a positive integer');
    return Math.min(value, MAX_LIMIT);
}

function normalizeOffset(value?: number): number {
    if (value === undefined) return 0;
    if (!Number.isInteger(value) || value < 0) throw invalidInput('offset must be a non-negative integer');
    return value;
}

function normalizeOrderBy(value?: string): string {
    if (value === undefined) return 'updated_at';
    const normalized = value.trim();
    if (!ALLOWED_ORDER_COLUMNS.has(normalized)) throw invalidInput(`Invalid order column: ${value}`);
    return normalized;
}

function normalizeOrderDirection(value?: string): 'ASC' | 'DESC' {
    if (value === undefined) return 'DESC';
    const normalized = value.trim().toUpperCase();
    if (normalized !== 'ASC' && normalized !== 'DESC') throw invalidInput(`Invalid order direction: ${value}`);
    return normalized;
}

function normalizeNonNegativeNumber(value: number, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw invalidInput(`${field} must be a non-negative finite number`);
    }
    return value;
}

function normalizeNonNegativeSafeInteger(value: number, field: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw invalidInput(`${field} must be a non-negative safe integer`);
    }
    return value;
}

function toMiningState(row: MiningRow): MiningState {
    if (typeof row.user_id !== 'string' || !row.user_id.trim()) throw invalidResult('Invalid row: user_id');
    if (row.last_claim_at !== null && typeof row.last_claim_at !== 'string') throw invalidResult('Invalid row: last_claim_at');
    if (row.next_claim_at !== null && typeof row.next_claim_at !== 'string') throw invalidResult('Invalid row: next_claim_at');
    if (typeof row.total_mined !== 'number' || !Number.isFinite(row.total_mined) || row.total_mined < 0) throw invalidResult('Invalid row: total_mined');
    if (!Number.isSafeInteger(row.total_claims) || row.total_claims < 0) throw invalidResult('Invalid row: total_claims');
    if (row.is_paused !== 0 && row.is_paused !== 1) throw invalidResult('Invalid row: is_paused');
    if (typeof row.updated_at !== 'string' || !row.updated_at.trim()) throw invalidResult('Invalid row: updated_at');
    return {
        user_id: row.user_id,
        last_claim_at: row.last_claim_at,
        next_claim_at: row.next_claim_at,
        total_mined: row.total_mined,
        total_claims: row.total_claims,
        updated_at: row.updated_at,
    };
}

export class D1MiningRepository extends MiningRepository {
    constructor(db: DatabaseClient) {
        super(db);
    }

    async findByUserId(userId: string): Promise<MiningState | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<MiningRow>(
            `SELECT ${MINING_COLUMNS} FROM mining_states WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row ? toMiningState(row) : null;
    }

    async existsByUserId(userId: string): Promise<boolean> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ user_id: string }>(
            `SELECT user_id FROM mining_states WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row !== null;
    }

    async createForUser(input: CreateMiningStateInput): Promise<MiningState> {
        if (!input) throw invalidInput('input is required');
        const userId = requireId(input.userId, 'userId');
        await this.execute(
            `INSERT INTO mining_states (
                user_id, last_claim_at, next_claim_at,
                total_mined, total_claims, is_paused
            ) VALUES (?, NULL, NULL, 0, 0, 0)
            ON CONFLICT(user_id) DO NOTHING`,
            [userId],
        );
        const state = await this.findByUserId(userId);
        if (!state) throw operationFailure('Mining state creation failed');
        return state;
    }

    async getLastClaimAt(userId: string): Promise<string | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ last_claim_at: string | null }>(
            `SELECT last_claim_at FROM mining_states WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.last_claim_at ?? null;
    }

    async getNextClaimAt(userId: string): Promise<string | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ next_claim_at: string | null }>(
            `SELECT next_claim_at FROM mining_states WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.next_claim_at ?? null;
    }

    async getTotals(userId: string): Promise<MiningTotals | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ total_mined: number; total_claims: number }>(
            `SELECT total_mined, total_claims FROM mining_states WHERE user_id = ? LIMIT 1`,
            [id],
        );
        if (!row) return null;
        return {
            total_mined: normalizeNonNegativeNumber(row.total_mined, 'total_mined'),
            total_claims: normalizeNonNegativeSafeInteger(row.total_claims, 'total_claims'),
        };
    }

    async getStatesForUsers(userIds: readonly string[]): Promise<Map<string, MiningState>> {
        const result = new Map<string, MiningState>();
        if (userIds.length === 0) return result;
        const ids = userIds.map((id) => requireId(id, 'userId'));
        for (let i = 0; i < ids.length; i += BULK_CHUNK_SIZE) {
            const chunk = ids.slice(i, i + BULK_CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(', ');
            const rows = await this.queryMany<MiningRow>(
                `SELECT ${MINING_COLUMNS} FROM mining_states WHERE user_id IN (${placeholders})`,
                chunk,
            );
            for (const row of rows) {
                const state = toMiningState(row);
                result.set(state.user_id, state);
            }
        }
        return result;
    }

    async getNextClaimTimes(userIds: readonly string[]): Promise<Map<string, string | null>> {
        const result = new Map<string, string | null>();
        if (userIds.length === 0) return result;
        const ids = userIds.map((id) => requireId(id, 'userId'));
        for (let i = 0; i < ids.length; i += BULK_CHUNK_SIZE) {
            const chunk = ids.slice(i, i + BULK_CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(', ');
            const rows = await this.queryMany<{ user_id: string; next_claim_at: string | null }>(
                `SELECT user_id, next_claim_at FROM mining_states WHERE user_id IN (${placeholders})`,
                chunk,
            );
            for (const row of rows) {
                if (typeof row.user_id !== 'string' || !row.user_id.trim()) {
                    throw invalidResult('Invalid user_id in bulk result');
                }
                if (row.next_claim_at !== null && typeof row.next_claim_at !== 'string') {
                    throw invalidResult('Invalid next_claim_at in bulk result');
                }
                result.set(row.user_id, row.next_claim_at);
            }
        }
        return result;
    }

    async recordClaim(input: RecordClaimInput): Promise<void> {
        if (!input) throw invalidInput('input is required');
        const userId = requireId(input.userId, 'userId');
        const claimedAt = requireTimestamp(input.claimedAt, 'claimedAt');
        const nextClaimAt = requireTimestamp(input.nextClaimAt, 'nextClaimAt');
        const reward = normalizeNonNegativeNumber(input.rewardAmount, 'rewardAmount');

        const result = await this.execute(
            `UPDATE mining_states
             SET last_claim_at = ?, next_claim_at = ?,
                 total_mined = total_mined + ?,
                 total_claims = total_claims + 1,
                 updated_at = ?
             WHERE user_id = ?`,
            [claimedAt, nextClaimAt, reward, claimedAt, userId],
        );

        if (result.affectedRows !== 1) {
            throw operationFailure('Mining state not found for recordClaim');
        }
    }

    async setPaused(userId: string, isPaused: boolean, updatedAt: string): Promise<void> {
        const id = requireId(userId, 'userId');
        const timestamp = requireTimestamp(updatedAt, 'updatedAt');
        if (typeof isPaused !== 'boolean') throw invalidInput('isPaused must be a boolean');

        const result = await this.execute(
            `UPDATE mining_states SET is_paused = ?, updated_at = ? WHERE user_id = ?`,
            [isPaused ? 1 : 0, timestamp, id],
        );

        if (result.affectedRows !== 1) {
            throw operationFailure('Mining state not found for setPaused');
        }
    }

    async list(filter: MiningFilter = {}): Promise<FindResult<MiningState>> {
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (filter.claimableBefore !== undefined) {
            const ts = requireTimestamp(filter.claimableBefore, 'claimableBefore');
            conditions.push('(next_claim_at IS NULL OR next_claim_at <= ?)');
            params.push(ts);
        }

        if (filter.minTotalClaims !== undefined) {
            conditions.push('total_claims >= ?');
            params.push(normalizeNonNegativeSafeInteger(filter.minTotalClaims, 'minTotalClaims'));
        }

        if (filter.maxTotalClaims !== undefined) {
            conditions.push('total_claims <= ?');
            params.push(normalizeNonNegativeSafeInteger(filter.maxTotalClaims, 'maxTotalClaims'));
        }

        if (
            filter.minTotalClaims !== undefined &&
            filter.maxTotalClaims !== undefined &&
            filter.minTotalClaims > filter.maxTotalClaims
        ) {
            throw invalidInput('minTotalClaims cannot exceed maxTotalClaims');
        }

        if (filter.minTotalMined !== undefined) {
            conditions.push('total_mined >= ?');
            params.push(normalizeNonNegativeNumber(filter.minTotalMined, 'minTotalMined'));
        }

        if (filter.maxTotalMined !== undefined) {
            conditions.push('total_mined <= ?');
            params.push(normalizeNonNegativeNumber(filter.maxTotalMined, 'maxTotalMined'));
        }

        if (
            filter.minTotalMined !== undefined &&
            filter.maxTotalMined !== undefined &&
            filter.minTotalMined > filter.maxTotalMined
        ) {
            throw invalidInput('minTotalMined cannot exceed maxTotalMined');
        }

        if (filter.isPaused !== undefined) {
            if (typeof filter.isPaused !== 'boolean') throw invalidInput('isPaused must be a boolean');
            conditions.push('is_paused = ?');
            params.push(filter.isPaused ? 1 : 0);
        }

        const where = conditions.length > 0 ? conditions.join(' AND ') : '';
        const orderBy = normalizeOrderBy(filter.orderBy);
        const orderDirection = normalizeOrderDirection(filter.orderDirection);

        const result = await this.findPaginated(
            {
                limit: filter.limit,
                offset: filter.offset,
                orderBy,
                orderDirection,
            },
            where,
            params,
        );

        return {
            items: result.items.map(toMiningState),
            total: result.total,
            limit: result.limit,
            offset: result.offset,
        };
    }

    async findClaimableUsers(beforeTimestamp: string, limit: number): Promise<MiningState[]> {
        const ts = requireTimestamp(beforeTimestamp, 'beforeTimestamp');
        const safeLimit = normalizeLimit(limit);

        const rows = await this.queryMany<MiningRow>(
            `SELECT ${MINING_COLUMNS} FROM mining_states
             WHERE is_paused = 0
               AND (next_claim_at IS NULL OR next_claim_at <= ?)
             ORDER BY next_claim_at ASC, user_id ASC
             LIMIT ?`,
            [ts, safeLimit],
        );
        return rows.map(toMiningState);
    }

    async countClaimableBefore(timestamp: string): Promise<number> {
        const ts = requireTimestamp(timestamp, 'timestamp');
        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM mining_states
             WHERE is_paused = 0
               AND (next_claim_at IS NULL OR next_claim_at <= ?)`,
            [ts],
        );
        return row?.count ?? 0;
    }

    async topByTotalMined(options: MiningLeaderboardOptions): Promise<MiningState[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<MiningRow>(
            `SELECT ${MINING_COLUMNS} FROM mining_states
             WHERE total_mined > 0
             ORDER BY total_mined DESC, updated_at ASC, user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toMiningState);
    }

    async topByTotalClaims(options: MiningLeaderboardOptions): Promise<MiningState[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<MiningRow>(
            `SELECT ${MINING_COLUMNS} FROM mining_states
             WHERE total_claims > 0
             ORDER BY total_claims DESC, updated_at ASC, user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toMiningState);
    }

    async sumTotalMined(): Promise<number> {
        const row = await this.queryOne<SumRow>(
            `SELECT COALESCE(SUM(total_mined), 0) AS total FROM mining_states`,
        );
        return row?.total ?? 0;
    }

    async sumTotalClaims(): Promise<number> {
        const row = await this.queryOne<SumRow>(
            `SELECT COALESCE(SUM(total_claims), 0) AS total FROM mining_states`,
        );
        return row?.total ?? 0;
    }
}
