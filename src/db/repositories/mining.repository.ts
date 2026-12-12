/**
 * ============================================================
 * File: src/db/repositories/mining.repository.ts
 * Purpose: Mining repository contract (Production-Grade)
 * Level: Alpha
 * ============================================================
 *
 * ARCHITECTURE
 *   Service Layer
 *        ↓
 *   MiningRepository (abstract contract)  ← this file
 *        ↓
 *   D1MiningRepository (D1 adapter)
 *        ↓
 *   BaseRepository<MiningState>
 *        ↓
 *   DatabaseClient
 *
 * ============================================================
 * RESPONSIBILITIES
 * ============================================================
 *
 * MiningRepository handles:
 *   ✓ Mining state lookup
 *   ✓ Mining state creation (idempotent)
 *   ✓ Claim timestamp + counter updates
 *   ✓ Pause / resume (fraud / admin)
 *   ✓ Bulk reads for cron / notifications
 *   ✓ Claimable-user queries
 *   ✓ Mining statistics + read-only leaderboards
 *
 * ============================================================
 * NON-RESPONSIBILITIES
 * ============================================================
 *
 * MiningRepository MUST NOT:
 *   ✗ Calculate mining reward
 *   ✗ Calculate Hz
 *   ✗ Enforce power / energy policy
 *   ✗ Mutate wallet balances
 *   ✗ Insert ledger_transactions
 *   ✗ Enforce cooldown policy
 *   ✗ Make fraud decisions
 *   ✗ Apply admin business rules
 *
 * Reward accounting belongs to:
 *   transaction.ts → applyLedgerEntry()
 *
 * Business rules belong to the service/application layer.
 *
 * ============================================================
 * DOMAIN RULES (owned by higher layers)
 * ============================================================
 *
 *   ✗ 4-hour cooldown policy
 *   ✗ Base + Hz reward formula
 *   ✗ Max Hz cap (5000)
 *   ✗ Power cost per claim (10)
 *   ✗ Auto-pause on fraud detection
 *
 * These are NOT enforced by the repository.
 *
 * ============================================================
 */

import type { MiningState } from '../../types/common';

import type {
    DatabaseClient,
    FindOptions,
    FindResult,
} from '../types';

import { BaseRepository } from './base.repository';

// ============================================================
// INPUT TYPES
// ============================================================

/**
 * Input required to create a mining state.
 *
 * Initial state (enforced by implementation):
 *   last_claim_at  = NULL
 *   next_claim_at  = NULL
 *   total_mined    = 0
 *   total_claims   = 0
 *   is_paused      = 0
 */
export interface CreateMiningStateInput {
    readonly userId: string;
}

/**
 * Input required to record a successful claim.
 *
 * IMPORTANT:
 *   rewardAmount is NOT calculated by the repository.
 *   It is calculated by the service layer and passed here
 *   only for cumulative statistics.
 *
 *   The actual coin credit MUST be applied separately
 *   through applyLedgerEntry().
 */
export interface RecordClaimInput {
    readonly userId: string;
    readonly claimedAt: string;
    readonly nextClaimAt: string;
    readonly rewardAmount: number;
}

// ============================================================
// FILTER
// ============================================================

/**
 * Domain-level mining filters.
 *
 * No SQL / vendor types exposed.
 */
export interface MiningFilter extends FindOptions {
    /**
     * Return states whose next claim is at or before this ISO
     * timestamp. NULL next_claim_at is treated as "never claimed"
     * and included by convention.
     */
    readonly claimableBefore?: string;

    /**
     * Minimum total claims (inclusive).
     */
    readonly minTotalClaims?: number;

    /**
     * Maximum total claims (inclusive).
     */
    readonly maxTotalClaims?: number;

    /**
     * Minimum total mined (inclusive).
     */
    readonly minTotalMined?: number;

    /**
     * Maximum total mined (inclusive).
     */
    readonly maxTotalMined?: number;

    /**
     * Filter by pause status.
     */
    readonly isPaused?: boolean;
}

// ============================================================
// LEADERBOARD OPTIONS
// ============================================================

export interface MiningLeaderboardOptions {
    /**
     * Maximum rows to return.
     */
    readonly limit: number;

    /**
     * Row offset for pagination.
     */
    readonly offset?: number;
}

// ============================================================
// TOTALS
// ============================================================

export interface MiningTotals {
    readonly total_mined: number;
    readonly total_claims: number;
}

// ============================================================
// REPOSITORY
// ============================================================

/**
 * Database-agnostic mining repository.
 *
 * Concrete implementations:
 *   - D1MiningRepository
 *   - PostgresMiningRepository (V2)
 *   - MySQLMiningRepository    (V2)
 *
 * Services MUST depend on this contract — never on a concrete
 * implementation.
 */
export abstract class MiningRepository
    extends BaseRepository<MiningState>
{
    // ========================================================
    // METADATA
    // ========================================================

    readonly entityName = 'MiningRepository';

    protected readonly tableName = 'mining_states';

    /**
     * Whitelisted ORDER BY columns.
     *
     * Implementations MUST validate any dynamic ORDER BY value
     * against this list.
     */
    protected readonly sortableColumns = [
        'updated_at',
        'last_claim_at',
        'next_claim_at',
        'total_mined',
        'total_claims',
    ] as const;

    protected readonly defaultSortColumn = 'updated_at';

    protected constructor(db: DatabaseClient) {
        super(db);
    }

    // ========================================================
    // LOOKUP
    // ========================================================

    /**
     * Find a mining state by user ID.
     *
     * Returns null if the user has no mining state yet.
     */
    abstract findByUserId(
        userId: string,
    ): Promise<MiningState | null>;

    /**
     * Check whether a mining state exists for a user.
     *
     * Cheaper than findByUserId when only existence matters.
     */
    abstract existsByUserId(
        userId: string,
    ): Promise<boolean>;

    // ========================================================
    // CREATE
    // ========================================================

    /**
     * Create a mining state for a user.
     *
     * MUST be idempotent:
     *   - missing  → create
     *   - existing → return existing
     *
     * This makes user initialization safe under concurrent
     * first-login requests.
     */
    abstract createForUser(
        input: CreateMiningStateInput,
    ): Promise<MiningState>;

    // ========================================================
    // SINGLE READS
    // ========================================================

    /**
     * Read the user's last successful claim timestamp.
     *
     * NULL → user has never claimed.
     */
    abstract getLastClaimAt(
        userId: string,
    ): Promise<string | null>;

    /**
     * Read the user's next available claim timestamp.
     *
     * NULL → user has never claimed yet.
     */
    abstract getNextClaimAt(
        userId: string,
    ): Promise<string | null>;

    /**
     * Read cumulative totals.
     */
    abstract getTotals(
        userId: string,
    ): Promise<MiningTotals | null>;

    // ========================================================
    // BULK READS
    // ========================================================

    /**
     * Fetch mining states for many users in one call.
     *
     * Missing users are omitted from the map.
     *
     * Implementations MUST chunk large inputs to respect
     * database variable limits (e.g. SQLite 999).
     */
    abstract getStatesForUsers(
        userIds: readonly string[],
    ): Promise<Map<string, MiningState>>;

    /**
     * Fetch next-claim timestamps for many users in one call.
     *
     * Missing users are omitted from the map.
     */
    abstract getNextClaimTimes(
        userIds: readonly string[],
    ): Promise<Map<string, string | null>>;

    // ========================================================
    // CLAIM UPDATE
    // ========================================================

    /**
     * Record mining-state information for a successful claim.
     *
     * Expected changes:
     *   last_claim_at  = claimedAt
     *   next_claim_at  = nextClaimAt
     *   total_mined   += rewardAmount
     *   total_claims  += 1
     *   updated_at     = claimedAt
     *
     * MUST NOT:
     *   - update wallet.coin_balance
     *   - insert ledger_transactions
     *   - calculate reward
     *   - enforce cooldown
     */
    abstract recordClaim(
        input: RecordClaimInput,
    ): Promise<void>;

    // ========================================================
    // PAUSE / RESUME
    // ========================================================

    /**
     * Pause or resume mining for a user.
     *
     * Intended for:
     *   - fraud response
     *   - admin action
     *   - suspicious activity freeze
     *
     * This does NOT affect wallet or ledger.
     */
    abstract setPaused(
        userId: string,
        isPaused: boolean,
        updatedAt: string,
    ): Promise<void>;

    // ========================================================
    // LIST
    // ========================================================

    /**
     * List mining states with optional domain filters.
     */
    abstract list(
        filter?: MiningFilter,
    ): Promise<FindResult<MiningState>>;

    // ========================================================
    // CLAIMABLE (CRON / NOTIFICATIONS)
    // ========================================================

    /**
     * Return users eligible to claim at or before the supplied
     * timestamp.
     *
     * Paused users are excluded.
     *
     * Intended for:
     *   - reminder notifications
     *   - admin analytics
     *   - batched claim simulation
     */
    abstract findClaimableUsers(
        beforeTimestamp: string,
        limit: number,
    ): Promise<MiningState[]>;

    /**
     * Count users eligible to claim at or before the supplied
     * timestamp. Paused users are excluded.
     */
    abstract countClaimableBefore(
        timestamp: string,
    ): Promise<number>;

    // ========================================================
    // LEADERBOARDS
    // ========================================================

    /**
     * Leaderboard ordered by cumulative mined amount.
     *
     * Tie-break: updated_at ASC, then user_id ASC.
     */
    abstract topByTotalMined(
        options: MiningLeaderboardOptions,
    ): Promise<MiningState[]>;

    /**
     * Leaderboard ordered by cumulative claim count.
     *
     * Tie-break: updated_at ASC, then user_id ASC.
     */
    abstract topByTotalClaims(
        options: MiningLeaderboardOptions,
    ): Promise<MiningState[]>;

    // ========================================================
    // AGGREGATION
    // ========================================================

    /**
     * Sum of total_mined across all mining states.
     *
     * IMPORTANT:
     *   This is a mining-statistics snapshot.
     *   It is NOT the authoritative financial ledger total.
     */
    abstract sumTotalMined(): Promise<number>;

    /**
     * Sum of total_claims across all mining states.
     *
     * Read-only analytics snapshot.
     */
    abstract sumTotalClaims(): Promise<number>;
}
