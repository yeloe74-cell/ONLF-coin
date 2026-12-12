/**
 * ============================================================
 * File: src/db/repositories/user.repository.ts
 * Purpose: User repository contract
 * ============================================================
 *
 * ARCHITECTURE
 *   Service Layer
 *        ↓
 *   UserRepository              ← domain data-access contract
 *        ↓
 *   D1UserRepository            ← infrastructure implementation
 *        ↓
 *   BaseRepository<User>
 *        ↓
 *   DatabaseClient
 *        ↓
 *   Database Adapter
 *
 * DESIGN PRINCIPLES
 *   ✓ Service layer does not depend on D1
 *   ✓ No SQL in this contract
 *   ✓ No database-vendor types
 *   ✓ Shared repository configuration lives here
 *   ✓ Domain-specific data access methods are explicit
 *   ✓ Concrete implementations can change independently
 *
 * DOMAIN RULES OWNED BY HIGHER LAYERS
 *   ✗ Telegram authentication / signature verification
 *   ✗ Account status transition rules
 *   ✗ KYC decision logic
 *   ✗ Ban / freeze policy
 *   ✗ Referral eligibility / validation
 *   ✗ Reward / mining logic
 *
 * This repository is responsible for USER DATA ACCESS only.
 *
 * ============================================================
 */

import type {
    KycStatus,
    User,
    UserStatus,
} from '../../types/common';

import type {
    DatabaseClient,
    FindOptions,
    FindResult,
} from '../types';

import { BaseRepository } from './base.repository';

// ============================================================
// CREATE INPUT
// ============================================================

export interface CreateUserInput {
    readonly id: string;
    readonly telegram_id: string;
    readonly username: string | null;
    readonly first_name: string | null;
    readonly last_name: string | null;
    readonly referral_code: string;
    readonly referred_by: string | null;
}

// ============================================================
// UPDATE INPUT
// ============================================================

export interface UpdateUserProfileInput {
    readonly username?: string | null;
    readonly first_name?: string | null;
    readonly last_name?: string | null;
    readonly ton_wallet?: string | null;
}

// ============================================================
// FILTER
// ============================================================

export interface UserFilter extends FindOptions {
    readonly status?: UserStatus;
    readonly kyc_status?: KycStatus;
    readonly referred_by?: string;
}

// ============================================================
// USER REPOSITORY
// ============================================================

export abstract class UserRepository
    extends BaseRepository<User>
{
    readonly entityName = 'UserRepository';

    protected readonly tableName = 'users';

    protected readonly sortableColumns = [
        'created_at',
        'updated_at',
        'username',
        'telegram_id',
    ] as const;

    protected readonly defaultSortColumn = 'created_at';

    protected constructor(
        db: DatabaseClient,
    ) {
        super(db);
    }

    // ========================================================
    // LOOKUPS
    // ========================================================

    abstract findByTelegramId(
        telegramId: string,
    ): Promise<User | null>;

    abstract findByReferralCode(
        referralCode: string,
    ): Promise<User | null>;

    abstract findByTonWallet(
        tonWallet: string,
    ): Promise<User | null>;

    // ========================================================
    // CREATE
    // ========================================================

    abstract create(
        input: CreateUserInput,
    ): Promise<User | null>;

    abstract ensureUser(
        input: CreateUserInput,
    ): Promise<User>;

    // ========================================================
    // PROFILE UPDATE
    // ========================================================

    abstract updateProfile(
        userId: string,
        input: UpdateUserProfileInput,
        updatedAt: string,
    ): Promise<void>;

    // ========================================================
    // ACCOUNT STATUS
    // ========================================================

    abstract updateStatus(
        userId: string,
        status: UserStatus,
        updatedAt: string,
    ): Promise<void>;

    // ========================================================
    // KYC STATUS
    // ========================================================

    abstract updateKycStatus(
        userId: string,
        kycStatus: KycStatus,
        updatedAt: string,
    ): Promise<void>;

    // ========================================================
    // LOGIN
    // ========================================================

    abstract updateLastLogin(
        userId: string,
        lastLoginAt: string,
    ): Promise<void>;

    // ========================================================
    // LIST
    // ========================================================

    abstract list(
        filter: UserFilter,
    ): Promise<FindResult<User>>;

    // ========================================================
    // AGGREGATION
    // ========================================================

    abstract countByStatus(
        status: UserStatus,
    ): Promise<number>;
}
