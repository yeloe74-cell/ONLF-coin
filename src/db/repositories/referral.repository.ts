/**
 * File: src/db/repositories/referral.repository.ts
 * Purpose: Referral repository contract
 * Level: Production-Grade
 * ============================================================
 *
 * ARCHITECTURE
 *   Referral Service
 *        ↓
 *   ReferralRepository
 *        ↓
 *   D1ReferralRepository
 *        ↓
 *   BaseRepository<Referral>
 *        ↓
 *   DatabaseClient
 *
 * ============================================================
 * CORE QUALIFICATION RULE
 * ============================================================
 *
 * Qualification requires BOTH:
 *   active_days_count >= 3
 *   AND
 *   ads_completed >= 10
 *
 * Only Referral Service may decide qualification.
 *
 * ============================================================
 * REAL REFERRAL SAFETY
 * ============================================================
 *
 * same device      ≠ automatic ban
 * same IP          ≠ automatic ban
 * suspicious signal ≠ automatic ban
 * balance > threshold ≠ automatic ban
 *
 * ============================================================
 * WALLET / LEDGER SAFETY
 * ============================================================
 *
 * MUST NEVER:
 *   - mutate wallets.coin_balance
 *   - insert ledger_transactions
 *   - settle rewards
 */

import type {
    DatabaseClient,
    FindOptions,
    FindResult,
} from '../types';

import { BaseRepository } from './base.repository';

// ============================================================
// DOMAIN TYPES
// ============================================================

export type ReferralStatus =
    | 'pending'
    | 'active'
    | 'invalid'
    | 'revoked';

export type DeviceSignal =
    | 'clean'
    | 'same_device'
    | 'suspicious';

// ============================================================
// ENTITY
// ============================================================

export interface Referral {
    readonly id: string;
    readonly referrer_id: string;
    readonly referred_user_id: string;
    readonly referral_code: string;
    readonly status: ReferralStatus;

    readonly active_days_count: number;
    readonly ads_completed: number;

    readonly device_signal: DeviceSignal;
    readonly device_match: number;
    readonly ip_match: number;

    readonly reward_claimed: number;

    readonly created_at: string;
    readonly activated_at: string | null;
    readonly revoked_at: string | null;
    readonly revoke_reason: string | null;
    readonly updated_at: string;
}

// ============================================================
// CREATE INPUT
// ============================================================

export interface CreateReferralInput {
    readonly id: string;
    readonly referrerId: string;
    readonly referredUserId: string;
    readonly referralCode: string;
    readonly deviceSignal: DeviceSignal;
    readonly deviceMatch: boolean;
    readonly ipMatch: boolean;
    readonly createdAt: string;
}

// ============================================================
// PROGRESS INPUTS
// ============================================================

export interface IncrementActiveDaysInput {
    readonly referralId: string;
    readonly updatedAt: string;
}

export interface IncrementAdsCompletedInput {
    readonly referralId: string;
    readonly updatedAt: string;
}

// ============================================================
// QUALIFICATION
// ============================================================

export interface MarkActiveInput {
    readonly referralId: string;
    readonly activatedAt: string;
    readonly updatedAt: string;
}

// ============================================================
// REWARD STATE
// ============================================================

export interface MarkRewardClaimedInput {
    readonly referralId: string;
    readonly claimedAt: string;
    readonly updatedAt: string;
}

// ============================================================
// INVALID
// ============================================================

export interface MarkInvalidInput {
    readonly referralId: string;
    readonly updatedAt: string;
    readonly reason?: string;
}

// ============================================================
// REVOKE
// ============================================================

export interface RevokeReferralInput {
    readonly referralId: string;
    readonly revokedAt: string;
    readonly updatedAt: string;
    readonly reason: string;
}

// ============================================================
// FILTER
// ============================================================

export interface ReferralFilter extends FindOptions {
    readonly referrerId?: string;
    readonly referredUserId?: string;
    readonly status?: ReferralStatus;
    readonly deviceSignal?: DeviceSignal;
    readonly rewardClaimed?: number;
    readonly minAdsCompleted?: number;
    readonly minActiveDays?: number;
    readonly deviceMatch?: boolean;
    readonly ipMatch?: boolean;
}

// ============================================================
// COUNTS
// ============================================================

export interface ReferralCounts {
    readonly total: number;
    readonly pending: number;
    readonly active: number;
    readonly invalid: number;
    readonly revoked: number;
}

// ============================================================
// LEADERBOARD
// ============================================================

export interface ReferralLeaderboardOptions {
    readonly limit: number;
    readonly offset?: number;
}

export interface ReferralLeaderboardEntry {
    readonly referrer_id: string;
    readonly count: number;
}

// ============================================================
// REPOSITORY
// ============================================================

export abstract class ReferralRepository
    extends BaseRepository<Referral>
{
    readonly entityName = 'ReferralRepository';

    protected readonly tableName = 'referrals';

    protected readonly sortableColumns = [
        'created_at',
        'activated_at',
        'active_days_count',
        'ads_completed',
        'updated_at',
    ] as const;

    protected readonly defaultSortColumn = 'created_at';

    protected constructor(db: DatabaseClient) {
        super(db);
    }

    // ---------- LOOKUP ----------

    abstract findById(id: string): Promise<Referral | null>;

    abstract findByReferrerAndUser(
        referrerId: string,
        referredUserId: string,
    ): Promise<Referral | null>;

    abstract existsForReferredUser(
        referredUserId: string,
    ): Promise<boolean>;

    abstract findByReferralCode(
        referralCode: string,
    ): Promise<Referral[]>;

    // ---------- CREATE ----------

    abstract create(
        input: CreateReferralInput,
    ): Promise<Referral | null>;

    // ---------- PROGRESS ----------

    abstract incrementActiveDays(
        input: IncrementActiveDaysInput,
    ): Promise<number>;

    abstract incrementAdsCompleted(
        input: IncrementAdsCompletedInput,
    ): Promise<number>;

    // ---------- QUALIFICATION ----------

    abstract markActive(
        input: MarkActiveInput,
    ): Promise<boolean>;

    abstract markRewardClaimed(
        input: MarkRewardClaimedInput,
    ): Promise<boolean>;

    // ---------- INVALID / REVOKED ----------

    abstract markInvalid(
        input: MarkInvalidInput,
    ): Promise<boolean>;

    abstract revoke(
        input: RevokeReferralInput,
    ): Promise<boolean>;

    // ---------- LIST ----------

    abstract list(
        filter?: ReferralFilter,
    ): Promise<FindResult<Referral>>;

    abstract listByReferrer(
        referrerId: string,
        options?: FindOptions,
    ): Promise<FindResult<Referral>>;

    abstract findPendingForActivation(
        limit: number,
    ): Promise<Referral[]>;

    // ---------- BULK READS ----------

    abstract getReferralsForReferrers(
        referrerIds: readonly string[],
    ): Promise<Map<string, Referral[]>>;

    abstract getActiveDaysForReferrals(
        referralIds: readonly string[],
    ): Promise<Map<string, number>>;

    abstract getAdsCompletedForReferrals(
        referralIds: readonly string[],
    ): Promise<Map<string, number>>;

    // ---------- DEVICE / RISK EVIDENCE ----------

    abstract findSameDeviceReferrals(
        referrerId: string,
    ): Promise<Referral[]>;

    abstract countSuspiciousByReferrer(
        referrerId: string,
    ): Promise<number>;

    abstract countRecentByReferrer(
        referrerId: string,
        sinceTimestamp: string,
    ): Promise<number>;

    abstract countByDeviceSignal(
        deviceSignal: DeviceSignal,
    ): Promise<number>;

    abstract countByReferrerAndSignal(
        referrerId: string,
        deviceSignal: DeviceSignal,
    ): Promise<number>;

    // ---------- COUNTS ----------

    abstract countByReferrer(
        referrerId: string,
    ): Promise<number>;

    abstract countActiveReferrals(
        referrerId: string,
    ): Promise<number>;

    abstract countPendingReferrals(
        referrerId: string,
    ): Promise<number>;

    abstract countByReferrerStatus(
        referrerId: string,
        status: ReferralStatus,
    ): Promise<number>;

    // ---------- LEADERBOARDS ----------

    abstract topByActiveReferrals(
        options: ReferralLeaderboardOptions,
    ): Promise<ReferralLeaderboardEntry[]>;

    abstract topByTotalReferrals(
        options: ReferralLeaderboardOptions,
    ): Promise<ReferralLeaderboardEntry[]>;

    // ---------- AGGREGATES ----------

    abstract sumTotalReferrals(): Promise<number>;
    abstract sumActiveReferrals(): Promise<number>;
    abstract countInvalidReferrals(): Promise<number>;
}
