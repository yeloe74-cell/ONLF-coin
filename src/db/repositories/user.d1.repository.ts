/**
 * File: src/db/repositories/user.d1.repository.ts
 * Purpose: Cloudflare D1 implementation of UserRepository
 */

import type { KycStatus, User, UserStatus } from '../../types/common';
import type { DatabaseClient, FindResult } from '../types';
import { DatabaseError } from '../types';
import {
    UserRepository,
    type CreateUserInput,
    type UpdateUserProfileInput,
    type UserFilter,
} from './user.repository';

// ============================================================
// DATABASE ROW
// ============================================================

interface UserRow {
    id: string;
    telegram_id: string;
    username: string | null;
    first_name: string | null;
    last_name: string | null;
    ton_wallet: string | null;
    status: string;
    kyc_status: string;
    referral_code: string | null;
    referred_by: string | null;
    created_at: string;
    updated_at: string;
}

const USER_COLUMNS = `
    id, telegram_id, username, first_name, last_name,
    ton_wallet, status, kyc_status, referral_code,
    referred_by, created_at, updated_at
`;

const ALLOWED_ORDER_COLUMNS = new Set<string>([
    'id', 'telegram_id', 'username', 'created_at',
    'updated_at', 'status', 'kyc_status',
]);

// ============================================================
// NORMALIZATION
// ============================================================

function normalizeRequired(value: string, field: string): string {
    const normalized = value.trim();
    if (!normalized) {
        throw new DatabaseError({
            code: 'DB_INVALID_INPUT',
            message: `${field} is required`,
            operation: 'query',
        });
    }
    return normalized;
}

function normalizeOptional(
    value: string | null | undefined,
): string | null {
    if (value === undefined || value === null) return null;
    const normalized = value.trim();
    return normalized || null;
}

function normalizeOrderBy(value?: string): string {
    if (!value) return 'created_at';
    const normalized = value.trim();
    if (!ALLOWED_ORDER_COLUMNS.has(normalized)) {
        throw new DatabaseError({
            code: 'DB_INVALID_INPUT',
            message: `Invalid user order column: ${value}`,
            operation: 'query',
        });
    }
    return normalized;
}

function normalizeOrderDirection(value?: string): 'ASC' | 'DESC' {
    if (!value) return 'DESC';
    const normalized = value.trim().toUpperCase();
    if (normalized !== 'ASC' && normalized !== 'DESC') {
        throw new DatabaseError({
            code: 'DB_INVALID_INPUT',
            message: `Invalid order direction: ${value}`,
            operation: 'query',
        });
    }
    return normalized;
}

function normalizeLimit(value?: number): number | undefined {
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || value <= 0) {
        throw new DatabaseError({
            code: 'DB_INVALID_INPUT',
            message: 'limit must be a positive integer',
            operation: 'query',
        });
    }
    return value;
}

function normalizeOffset(value?: number): number | undefined {
    if (value === undefined) return undefined;
    if (!Number.isInteger(value) || value < 0) {
        throw new DatabaseError({
            code: 'DB_INVALID_INPUT',
            message: 'offset must be a non-negative integer',
            operation: 'query',
        });
    }
    return value;
}

// ============================================================
// ENUM VALIDATION
// ============================================================

function isUserStatus(value: string): value is UserStatus {
    return value === 'active' || value === 'frozen' || value === 'banned';
}

function isKycStatus(value: string): value is KycStatus {
    return (
        value === 'none' ||
        value === 'pending' ||
        value === 'verified' ||
        value === 'rejected'
    );
}

// ============================================================
// ROW → DOMAIN
// ============================================================

function toUser(row: UserRow): User {
    if (!row.id || !row.telegram_id) {
        throw new DatabaseError({
            code: 'DB_INVALID_RESULT',
            message: 'Invalid user row: missing id or telegram_id',
            operation: 'query',
        });
    }
    if (!isUserStatus(row.status)) {
        throw new DatabaseError({
            code: 'DB_INVALID_RESULT',
            message: `Invalid user status: ${row.status}`,
            operation: 'query',
        });
    }
    if (!isKycStatus(row.kyc_status)) {
        throw new DatabaseError({
            code: 'DB_INVALID_RESULT',
            message: `Invalid KYC status: ${row.kyc_status}`,
            operation: 'query',
        });
    }
    return {
        id: row.id,
        telegram_id: row.telegram_id,
        username: row.username,
        first_name: row.first_name,
        last_name: row.last_name,
        ton_wallet: row.ton_wallet,
        status: row.status,
        kyc_status: row.kyc_status,
        referral_code: row.referral_code,
        referred_by: row.referred_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
    };
}

// ============================================================
// D1 USER REPOSITORY
// ============================================================

export class D1UserRepository extends UserRepository {
    constructor(db: DatabaseClient) {
        super(db);
    }

    // ---------- LOOKUPS ----------

    async findById(userId: string): Promise<User | null> {
        const id = normalizeRequired(userId, 'userId');
        const row = await this.queryOne<UserRow>(
            `SELECT ${USER_COLUMNS} FROM users WHERE id = ? LIMIT 1`,
            [id],
        );
        return row ? toUser(row) : null;
    }

    async findByTelegramId(telegramId: string): Promise<User | null> {
        const id = normalizeRequired(telegramId, 'telegramId');
        const row = await this.queryOne<UserRow>(
            `SELECT ${USER_COLUMNS} FROM users WHERE telegram_id = ? LIMIT 1`,
            [id],
        );
        return row ? toUser(row) : null;
    }

    async findByReferralCode(referralCode: string): Promise<User | null> {
        const code = normalizeRequired(referralCode, 'referralCode');
        const row = await this.queryOne<UserRow>(
            `SELECT ${USER_COLUMNS} FROM users WHERE referral_code = ? LIMIT 1`,
            [code],
        );
        return row ? toUser(row) : null;
    }

    async findByTonWallet(tonWallet: string): Promise<User | null> {
        const wallet = normalizeRequired(tonWallet, 'tonWallet');
        const row = await this.queryOne<UserRow>(
            `SELECT ${USER_COLUMNS} FROM users WHERE ton_wallet = ? LIMIT 1`,
            [wallet],
        );
        return row ? toUser(row) : null;
    }

    // ---------- CREATE ----------

    async create(input: CreateUserInput): Promise<User | null> {
        const id = normalizeRequired(input.id, 'id');
        const telegramId = normalizeRequired(input.telegram_id, 'telegram_id');
        const username = normalizeOptional(input.username);
        const firstName = normalizeOptional(input.first_name);
        const lastName = normalizeOptional(input.last_name);
        const referralCode = normalizeOptional(input.referral_code);
        const referredBy = normalizeOptional(input.referred_by);

        await this.execute(
            `INSERT INTO users (
                id, telegram_id, username, first_name, last_name,
                ton_wallet, status, kyc_status, referral_code, referred_by
            ) VALUES (?, ?, ?, ?, ?, NULL, 'active', 'none', ?, ?)`,
            [id, telegramId, username, firstName, lastName, referralCode, referredBy],
        );

        return this.findById(id);
    }

    // ---------- ENSURE USER ----------

    async ensureUser(input: CreateUserInput): Promise<User> {
        const telegramId = normalizeRequired(input.telegram_id, 'telegram_id');

        const existing = await this.findByTelegramId(telegramId);
        if (existing) return existing;

        try {
            const created = await this.create({ ...input, telegram_id: telegramId });
            if (created) return created;
        } catch (error) {
            if (
                !(error instanceof DatabaseError &&
                  error.code === 'DB_CONSTRAINT_VIOLATION')
            ) {
                throw error;
            }
        }

        const raced = await this.findByTelegramId(telegramId);
        if (raced) return raced;

        throw new DatabaseError({
            code: 'DB_ATOMIC_OPERATION_FAILED',
            message: 'Unable to ensure user after concurrent insert',
            operation: 'atomic',
        });
    }

    // ---------- UPDATE PROFILE ----------

    async updateProfile(
        userId: string,
        input: UpdateUserProfileInput,
        updatedAt: string,
    ): Promise<void> {
        const id = normalizeRequired(userId, 'userId');
        const timestamp = normalizeRequired(updatedAt, 'updatedAt');

        const fields: string[] = [];
        const params: unknown[] = [];

        if (input.username !== undefined) {
            fields.push('username = ?');
            params.push(normalizeOptional(input.username));
        }
        if (input.first_name !== undefined) {
            fields.push('first_name = ?');
            params.push(normalizeOptional(input.first_name));
        }
        if (input.last_name !== undefined) {
            fields.push('last_name = ?');
            params.push(normalizeOptional(input.last_name));
        }
        if (input.ton_wallet !== undefined) {
            fields.push('ton_wallet = ?');
            params.push(normalizeOptional(input.ton_wallet));
        }

        if (fields.length === 0) return;

        fields.push('updated_at = ?');
        params.push(timestamp);
        params.push(id);

        await this.execute(
            `UPDATE users SET ${fields.join(', ')} WHERE id = ?`,
            params,
        );
    }

    // ---------- UPDATE STATUS ----------

    async updateStatus(
        userId: string,
        status: UserStatus,
        updatedAt: string,
    ): Promise<void> {
        const id = normalizeRequired(userId, 'userId');
        const timestamp = normalizeRequired(updatedAt, 'updatedAt');

        await this.execute(
            `UPDATE users SET status = ?, updated_at = ? WHERE id = ?`,
            [status, timestamp, id],
        );
    }

    // ---------- UPDATE KYC ----------

    async updateKycStatus(
        userId: string,
        kycStatus: KycStatus,
        updatedAt: string,
    ): Promise<void> {
        const id = normalizeRequired(userId, 'userId');
        const timestamp = normalizeRequired(updatedAt, 'updatedAt');

        await this.execute(
            `UPDATE users SET kyc_status = ?, updated_at = ? WHERE id = ?`,
            [kycStatus, timestamp, id],
        );
    }

    // ---------- UPDATE LAST LOGIN ----------

    async updateLastLogin(userId: string, lastLoginAt: string): Promise<void> {
        const id = normalizeRequired(userId, 'userId');
        const timestamp = normalizeRequired(lastLoginAt, 'lastLoginAt');

        await this.execute(
            `UPDATE users SET updated_at = ? WHERE id = ?`,
            [timestamp, id],
        );
    }

    // ---------- LIST ----------

    async list(filter: UserFilter): Promise<FindResult<User>> {
        const conditions: string[] = [];
        const params: unknown[] = [];

        if (filter.status !== undefined) {
            conditions.push('status = ?');
            params.push(filter.status);
        }
        if (filter.kyc_status !== undefined) {
            conditions.push('kyc_status = ?');
            params.push(filter.kyc_status);
        }
        if (filter.referred_by !== undefined) {
            conditions.push('referred_by = ?');
            params.push(filter.referred_by);
        }

        const where = conditions.length > 0 ? conditions.join(' AND ') : '';
        const orderBy = normalizeOrderBy(filter.orderBy);
        const orderDirection = normalizeOrderDirection(filter.orderDirection);
        const limit = normalizeLimit(filter.limit);
        const offset = normalizeOffset(filter.offset);

        const result = await this.findPaginated(
            { limit, offset, orderBy, orderDirection },
            where,
            params,
        );

        return {
            items: result.items.map(toUser),
            total: result.total,
            limit: result.limit,
            offset: result.offset,
        };
    }

    // ---------- COUNT ----------

    async countByStatus(status: UserStatus): Promise<number> {
        return this.count('status = ?', [status]);
    }
}
