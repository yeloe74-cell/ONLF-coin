/**
 * ============================================================
 * File: src/db/repositories/wallet.d1.repository.ts
 * Purpose: Cloudflare D1 implementation of WalletRepository
 * ============================================================
 *
 * ARCHITECTURE
 *   Service Layer
 *        ↓
 *   WalletRepository
 *        ↓
 *   D1WalletRepository       ← this file
 *        ↓
 *   BaseRepository<Wallet>
 *        ↓
 *   DatabaseClient
 *
 * IMPORTANT
 *   This repository MUST NOT directly mutate coin_balance.
 *   Financial balance changes are handled by:
 *     transaction.ts → applyLedgerEntry()
 * ============================================================
 */

import type { Wallet } from '../../types/common';
import type { DatabaseClient, FindResult } from '../types';
import { DatabaseError } from '../types';
import {
    WalletRepository,
    type CreateWalletInput,
    type WalletFilter,
    type LeaderboardOptions,
    type BalanceHistoryOptions,
    type BalancePoint,
    type WalletWithUser,
} from './wallet.repository';

// ============================================================
// DATABASE ROWS
// ============================================================

interface WalletRow {
    user_id: string;
    coin_balance: number;
    hz_amount: number;
    lifetime_earned: number;
    lifetime_spent: number;
    updated_at: string;
}

interface WalletWithUserRow extends WalletRow {
    username: string | null;
    telegram_id: string;
}

interface BalancePointRow {
    date: string;
    balance: number;
}

interface CountRow {
    count: number;
}

interface SumRow {
    total: number | null;
}

interface ExistsRow {
    user_id: string;
}

// ============================================================
// CONSTANTS
// ============================================================

const WALLET_COLUMNS = `
    user_id, coin_balance, hz_amount,
    lifetime_earned, lifetime_spent, updated_at
`;

const ALLOWED_ORDER_COLUMNS = new Set<string>([
    'updated_at', 'coin_balance', 'hz_amount',
    'lifetime_earned', 'lifetime_spent',
]);

const BULK_CHUNK_SIZE = 500;
const MAX_LIMIT = 500;

// ============================================================
// ERROR HELPER
// ============================================================

function invalidInput(message: string): DatabaseError {
    return new DatabaseError({
        code: 'DB_INVALID_INPUT',
        message,
        operation: 'query',
    });
}

// ============================================================
// INPUT NORMALIZATION
// ============================================================

function requireId(value: string, field: string): string {
    if (typeof value !== 'string') {
        throw invalidInput(`${field} must be a string`);
    }
    const normalized = value.trim();
    if (!normalized) {
        throw invalidInput(`${field} is required`);
    }
    return normalized;
}

function normalizeLimit(value: number): number {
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

function normalizeOrderBy(value?: string): string {
    if (!value) return 'updated_at';
    const normalized = value.trim();
    if (!ALLOWED_ORDER_COLUMNS.has(normalized)) {
        throw invalidInput(`Invalid order column: ${value}`);
    }
    return normalized;
}

function normalizeOrderDirection(value?: string): 'ASC' | 'DESC' {
    if (!value) return 'DESC';
    const normalized = value.trim().toUpperCase();
    if (normalized !== 'ASC' && normalized !== 'DESC') {
        throw invalidInput(`Invalid order direction: ${value}`);
    }
    return normalized;
}

function normalizeNonNegativeNumber(value: number, field: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw invalidInput(`${field} must be a non-negative number`);
    }
    return value;
}

function normalizeNonNegativeInteger(value: number, field: string): number {
    if (!Number.isInteger(value) || value < 0) {
        throw invalidInput(`${field} must be a non-negative integer`);
    }
    return value;
}

// ============================================================
// ROW MAPPING
// ============================================================

function toWallet(row: WalletRow): Wallet {
    if (!row.user_id) {
        throw new DatabaseError({
            code: 'DB_INVALID_RESULT',
            message: 'Invalid wallet row: missing user_id',
            operation: 'query',
        });
    }
    return {
        user_id: row.user_id,
        coin_balance: row.coin_balance,
        hz_amount: row.hz_amount,
        lifetime_earned: row.lifetime_earned,
        lifetime_spent: row.lifetime_spent,
        updated_at: row.updated_at,
    };
}

function toWalletWithUser(row: WalletWithUserRow): WalletWithUser {
    return {
        ...toWallet(row),
        username: row.username,
        telegramId: row.telegram_id,
    };
}

// ============================================================
// D1 WALLET REPOSITORY
// ============================================================

export class D1WalletRepository extends WalletRepository {
    constructor(db: DatabaseClient) {
        super(db);
    }

    // ---------- LOOKUP ----------

    async findByUserId(userId: string): Promise<Wallet | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<WalletRow>(
            `SELECT ${WALLET_COLUMNS} FROM wallets WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row ? toWallet(row) : null;
    }

    async existsByUserId(userId: string): Promise<boolean> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<ExistsRow>(
            `SELECT user_id FROM wallets WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row !== null;
    }

    // ---------- CREATE ----------

    async createForUser(input: CreateWalletInput): Promise<Wallet> {
        const userId = requireId(input.userId, 'userId');

        await this.execute(
            `INSERT INTO wallets (
                user_id, coin_balance, hz_amount,
                lifetime_earned, lifetime_spent
            ) VALUES (?, 0, 0, 0, 0)
            ON CONFLICT(user_id) DO NOTHING`,
            [userId],
        );

        const wallet = await this.findByUserId(userId);
        if (!wallet) {
            throw new DatabaseError({
                code: 'DB_ATOMIC_OPERATION_FAILED',
                message: 'Wallet creation failed',
                operation: 'atomic',
            });
        }
        return wallet;
    }

    // ---------- SINGLE READS ----------

    async getBalance(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ coin_balance: number }>(
            `SELECT coin_balance FROM wallets WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.coin_balance ?? null;
    }

    async getHzAmount(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ hz_amount: number }>(
            `SELECT hz_amount FROM wallets WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.hz_amount ?? null;
    }

    async getLifetimeEarned(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ lifetime_earned: number }>(
            `SELECT lifetime_earned FROM wallets WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.lifetime_earned ?? null;
    }

    async getLifetimeSpent(userId: string): Promise<number | null> {
        const id = requireId(userId, 'userId');
        const row = await this.queryOne<{ lifetime_spent: number }>(
            `SELECT lifetime_spent FROM wallets WHERE user_id = ? LIMIT 1`,
            [id],
        );
        return row?.lifetime_spent ?? null;
    }

    // ---------- BULK READS ----------

    async getBalances(userIds: readonly string[]): Promise<Map<string, number>> {
        const result = new Map<string, number>();
        if (userIds.length === 0) return result;

        const ids = userIds.map((id) => requireId(id, 'userId'));

        for (let start = 0; start < ids.length; start += BULK_CHUNK_SIZE) {
            const chunk = ids.slice(start, start + BULK_CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(', ');

            const rows = await this.queryMany<{ user_id: string; coin_balance: number }>(
                `SELECT user_id, coin_balance FROM wallets
                 WHERE user_id IN (${placeholders})`,
                chunk,
            );

            for (const row of rows) {
                result.set(row.user_id, row.coin_balance);
            }
        }
        return result;
    }

    async getHzAmounts(userIds: readonly string[]): Promise<Map<string, number>> {
        const result = new Map<string, number>();
        if (userIds.length === 0) return result;

        const ids = userIds.map((id) => requireId(id, 'userId'));

        for (let start = 0; start < ids.length; start += BULK_CHUNK_SIZE) {
            const chunk = ids.slice(start, start + BULK_CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(', ');

            const rows = await this.queryMany<{ user_id: string; hz_amount: number }>(
                `SELECT user_id, hz_amount FROM wallets
                 WHERE user_id IN (${placeholders})`,
                chunk,
            );

            for (const row of rows) {
                result.set(row.user_id, row.hz_amount);
            }
        }
        return result;
    }

    // ---------- STRUCTURAL WRITE ----------

    async updateHzAmount(
        userId: string,
        hzAmount: number,
        updatedAt: string,
    ): Promise<void> {
        const id = requireId(userId, 'userId');
        const timestamp = requireId(updatedAt, 'updatedAt');
        const normalizedHz = normalizeNonNegativeInteger(hzAmount, 'hzAmount');

        await this.execute(
            `UPDATE wallets SET hz_amount = ?, updated_at = ? WHERE user_id = ?`,
            [normalizedHz, timestamp, id],
        );
    }

    // ---------- LIST ----------

    async list(filter: WalletFilter = {}): Promise<FindResult<Wallet>> {
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (filter.minBalance !== undefined) {
            conditions.push('coin_balance >= ?');
            params.push(normalizeNonNegativeNumber(filter.minBalance, 'minBalance'));
        }
        if (filter.maxBalance !== undefined) {
            conditions.push('coin_balance <= ?');
            params.push(normalizeNonNegativeNumber(filter.maxBalance, 'maxBalance'));
        }
        if (
            filter.minBalance !== undefined &&
            filter.maxBalance !== undefined &&
            filter.minBalance > filter.maxBalance
        ) {
            throw invalidInput('minBalance cannot exceed maxBalance');
        }
        if (filter.minHz !== undefined) {
            conditions.push('hz_amount >= ?');
            params.push(normalizeNonNegativeNumber(filter.minHz, 'minHz'));
        }
        if (filter.maxHz !== undefined) {
            conditions.push('hz_amount <= ?');
            params.push(normalizeNonNegativeNumber(filter.maxHz, 'maxHz'));
        }
        if (
            filter.minHz !== undefined &&
            filter.maxHz !== undefined &&
            filter.minHz > filter.maxHz
        ) {
            throw invalidInput('minHz cannot exceed maxHz');
        }
        if (filter.hasHz === true) {
            conditions.push('hz_amount > 0');
        }
        if (filter.userId !== undefined) {
            conditions.push('user_id = ?');
            params.push(requireId(filter.userId, 'userId'));
        }

        const where = conditions.length > 0 ? conditions.join(' AND ') : '';
        const orderBy = normalizeOrderBy(filter.orderBy);
        const orderDirection = normalizeOrderDirection(filter.orderDirection);

        const result = await this.findPaginated(
            { limit: filter.limit, offset: filter.offset, orderBy, orderDirection },
            where,
            params,
        );

        return {
            items: result.items.map(toWallet),
            total: result.total,
            limit: result.limit,
            offset: result.offset,
        };
    }

    // ---------- LEADERBOARDS ----------

    async topByBalance(options: LeaderboardOptions): Promise<Wallet[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<WalletRow>(
            `SELECT ${WALLET_COLUMNS} FROM wallets
             WHERE coin_balance > 0
             ORDER BY coin_balance DESC, updated_at ASC, user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toWallet);
    }

    async topByHz(options: LeaderboardOptions): Promise<Wallet[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<WalletRow>(
            `SELECT ${WALLET_COLUMNS} FROM wallets
             WHERE hz_amount > 0
             ORDER BY hz_amount DESC, updated_at ASC, user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toWallet);
    }

    async topByBalanceWithUser(options: LeaderboardOptions): Promise<WalletWithUser[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<WalletWithUserRow>(
            `SELECT
                w.user_id, w.coin_balance, w.hz_amount,
                w.lifetime_earned, w.lifetime_spent, w.updated_at,
                u.username, u.telegram_id
             FROM wallets AS w
             INNER JOIN users AS u ON u.id = w.user_id
             WHERE w.coin_balance > 0
             ORDER BY w.coin_balance DESC, w.updated_at ASC, w.user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toWalletWithUser);
    }

    async topByHzWithUser(options: LeaderboardOptions): Promise<WalletWithUser[]> {
        const limit = normalizeLimit(options.limit);
        const offset = normalizeOffset(options.offset);

        const rows = await this.queryMany<WalletWithUserRow>(
            `SELECT
                w.user_id, w.coin_balance, w.hz_amount,
                w.lifetime_earned, w.lifetime_spent, w.updated_at,
                u.username, u.telegram_id
             FROM wallets AS w
             INNER JOIN users AS u ON u.id = w.user_id
             WHERE w.hz_amount > 0
             ORDER BY w.hz_amount DESC, w.updated_at ASC, w.user_id ASC
             LIMIT ? OFFSET ?`,
            [limit, offset],
        );
        return rows.map(toWalletWithUser);
    }

    // ---------- STATISTICS ----------

    async sumTotalCoins(): Promise<number> {
        const row = await this.queryOne<SumRow>(
            `SELECT COALESCE(SUM(coin_balance), 0) AS total FROM wallets`,
        );
        return row?.total ?? 0;
    }

    async sumTotalHz(): Promise<number> {
        const row = await this.queryOne<SumRow>(
            `SELECT COALESCE(SUM(hz_amount), 0) AS total FROM wallets`,
        );
        return row?.total ?? 0;
    }

    async countByMinBalance(minBalance: number): Promise<number> {
        const min = normalizeNonNegativeNumber(minBalance, 'minBalance');
        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM wallets WHERE coin_balance >= ?`,
            [min],
        );
        return row?.count ?? 0;
    }

    async countActiveMiners(): Promise<number> {
        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count FROM wallets WHERE hz_amount > 0`,
        );
        return row?.count ?? 0;
    }

    // ---------- BALANCE HISTORY ----------

    async getBalanceHistory(
        userId: string,
        options: BalanceHistoryOptions,
    ): Promise<BalancePoint[]> {
        const id = requireId(userId, 'userId');
        const from = requireId(options.fromDate, 'fromDate');
        const to = requireId(options.toDate, 'toDate');

        const rows = await this.queryMany<BalancePointRow>(
            `SELECT
                SUBSTR(created_at, 1, 10) AS date,
                MAX(balance_after) AS balance
             FROM ledger_transactions
             WHERE user_id = ?
               AND created_at >= ?
               AND created_at <= ?
             GROUP BY SUBSTR(created_at, 1, 10)
             ORDER BY date ASC`,
            [id, from, to],
        );

        return rows.map((row) => ({ date: row.date, balance: row.balance }));
    }
}
