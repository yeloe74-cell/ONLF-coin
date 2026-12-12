/**
 * ============================================================
 * File: src/types/common.ts
 * Purpose: Common domain types used across the application
 * ============================================================
 *
 * DESIGN PRINCIPLES:
 *   1. Portable — no Cloudflare-specific types
 *   2. Clear separation of domain concerns
 *   3. Used by API and business logic
 *   4. Aligned with database schema
 *   5. Deterministic financial/economy values
 *   6. Stable core + changeable business rules
 *
 * ============================================================
 */

// ============================================================
// USER
// ============================================================

export type UserStatus =
    | 'active'
    | 'frozen'
    | 'banned';

export type KycStatus =
    | 'none'
    | 'pending'
    | 'verified'
    | 'rejected';

export interface User {
    id: string;
    telegram_id: string;
    username: string | null;
    first_name: string | null;
    last_name: string | null;

    status: UserStatus;
    kyc_status: KycStatus;

    referral_code: string | null;
    referred_by: string | null;

    created_at: string;
    updated_at: string;
}


// ============================================================
// WALLET / ECONOMY
// ============================================================

export interface Wallet {
    user_id: string;

    coin_balance: number;

    hz_amount: number;

    lifetime_earned: number;
    lifetime_spent: number;

    updated_at: string;
}


// ============================================================
// MINING
// ============================================================

export interface MiningState {
    user_id: string;

    last_claim_at: string | null;
    next_claim_at: string | null;

    total_mined: number;
    total_claims: number;

    updated_at: string;
}

export interface MiningResult {
    reward: number;
    hz_amount: number;
    balance: number;
    next_claim_at: string;
}


// ============================================================
// POWER
// ============================================================

export interface PowerState {
    user_id: string;
    power_level: number;
    ad_last_watched_at: string | null;
    ad_cooldown_until: string | null;
    total_ads_watched: number;
    updated_at: string;
}


// ============================================================
// LEDGER
// ============================================================

export type TransactionType =
    | 'MINING_REWARD'
    | 'TASK_REWARD'
    | 'REFERRAL_REWARD'
    | 'STREAK_REWARD'
    | 'DRAW_REWARD'
    | 'GIVEAWAY_REWARD'
    | 'AD_REWARD'
    | 'FRAUD_PENALTY'
    | 'BAN_TRANSFER'
    | 'ADMIN_ADJUSTMENT';

export interface LedgerTransaction {
    id: string;
    user_id: string;
    transaction_type: TransactionType;
    amount: number;
    balance_after: number;
    reference_id: string | null;
    idempotency_key: string;
    metadata: string | null;
    created_at: string;
}


// ============================================================
// API RESPONSE
// ============================================================

export interface ApiMeta {
    timestamp: string;
    requestId: string;
}

export interface ApiSuccess<T = unknown> {
    success: true;
    data: T;
    meta: ApiMeta;
}

export interface ApiError {
    success: false;
    error: {
        code: string;
        message: string;
        details?: unknown;
    };
    meta: ApiMeta;
}

export type ApiResponse<T = unknown> =
    | ApiSuccess<T>
    | ApiError;


// ============================================================
// PAGINATION
// ============================================================

export interface PaginationParams {
    page: number;
    limit: number;
}

export interface PaginatedResult<T> {
    items: T[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
}


// ============================================================
// COMMON IDENTIFIERS
// ============================================================

export interface UserReference {
    user_id: string;
}

export interface Timestamped {
    created_at: string;
    updated_at: string;
}


// ============================================================
// DOMAIN RESULT
// ============================================================

export interface DomainSuccess<T> {
    success: true;
    data: T;
}

export interface DomainFailure {
    success: false;
    code: string;
    message: string;
}

export type DomainResult<T> =
    | DomainSuccess<T>
    | DomainFailure;
