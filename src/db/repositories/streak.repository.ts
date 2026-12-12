/**
 * ============================================================
 * File: src/db/repositories/streak.repository.ts
 * Purpose: Streak repository contract
 * Level: Production-Grade (Alpha)
 * ============================================================
 *
 * ARCHITECTURE
 *
 *   StreakService
 *        │
 *        ▼
 *   StreakRepository  ← THIS CONTRACT
 *        │
 *        ▼
 *   BaseRepository<Streak>
 *        │
 *        ▼
 *   DatabaseClient
 *        │
 *        ▼
 *   D1 / PostgreSQL / MySQL
 *
 * ============================================================
 * RESPONSIBILITIES
 * ============================================================
 *
 *   ✓ Streak state persistence
 *   ✓ Check-in persistence (atomic + idempotent)
 *   ✓ Streak counter updates
 *   ✓ Longest-streak tracking
 *   ✓ Weekly activity tracking
 *   ✓ Share metadata persistence
 *   ✓ Immutable check-in history
 *   ✓ Immutable event history
 *   ✓ Read-only statistics / leaderboards
 *   ✓ Optimistic concurrency guards
 *
 * ============================================================
 * NON-RESPONSIBILITIES
 * ============================================================
 *
 *   ✗ Streak rule calculation
 *   ✗ Missed-day / grace-period decisions
 *   ✗ Share-level calculation
 *   ✗ Reward calculation
 *   ✗ Wallet balance mutation
 *   ✗ Ledger entry creation
 *   ✗ Fraud / ban decisions
 *   ✗ HTTP / Telegram logic
 *   ✗ Client timestamp validation
 *
 * ============================================================
 * SAFETY RULES
 * ============================================================
 *
 * 1. SERVER TIME
 *    Client timestamps must never become authoritative.
 *
 * 2. IDEMPOTENCY
 *    (user_id, idempotency_key) must be UNIQUE.
 *
 * 3. DUPLICATE CHECK-IN
 *    (user_id, activity_date) must be UNIQUE.
 *
 * 4. CONCURRENCY
 *    Optimistic version guard prevents double writes.
 *
 * 5. ATOMICITY
 *    State + history + events succeed/fail together.
 *
 * 6. IMMUTABLE HISTORY
 *    Existing rows never edited.
 *
 * 7. NEGATIVE VALUES
 *    Counters never become negative.
 *
 * 8. REWARD SEPARATION
 *    No wallet / ledger mutation here.
 *
 * 9. FRAUD SEPARATION
 *    Repository records facts. Fraud Service decides.
 *
 * 10. TIME-SKIP PROTECTION
 *     Repository rejects arbitrary client times.
 *
 * 11. FUTURE TIMESTAMP
 *     Future timestamps rejected before persistence.
 *
 * 12. CLOCK ROLLBACK
 *     Earlier check-in cannot silently rewrite history.
 *
 * 13. TIMEZONE
 *     All calendar-day logic uses one app timezone.
 *
 * 14. PAUSED USERS
 *     Repository only persists paused state.
 *
 * 15. AUDITABILITY
 *     History remains for fraud / support review.
 *
 * ============================================================
 */

import type {
    DatabaseClient,
    FindOptions,
    FindResult,
} from '../types';

import { BaseRepository } from './base.repository';

// ============================================================
// DOMAIN — STREAK STATE
// ============================================================

export interface Streak {
    readonly user_id: string;

    readonly current_streak: number;
    readonly longest_streak: number;

    /**
     * Last UTC date on which the user was counted as active.
     * Format: YYYY-MM-DD
     * null → user has never been active.
     */
    readonly last_activity_date: string | null;

    /**
     * When the next check-in becomes eligible.
     * ISO timestamp or null.
     */
    readonly next_eligible_at: string | null;

    readonly total_check_ins: number;

    /**
     * Active days in the current week.
     */
    readonly weekly_active_days: number;

    /**
     * Start of the current tracked week.
     * Format: YYYY-MM-DD
     */
    readonly current_week_start: string | null;

    /**
     * Cached share count.
     * Service layer owns streak → share mapping.
     */
    readonly total_shares: number;

    /**
     * Cached share level.
     * Service layer owns policy.
     */
    readonly current_share_level: number;

    /**
     * 0 = active
     * 1 = paused
     */
    readonly is_paused: number;

    /**
     * Optimistic concurrency version.
     */
    readonly version: number;

    readonly created_at: string;
    readonly updated_at: string;
}

// ============================================================
// IMMUTABLE CHECK-IN
// ============================================================

/**
 * Immutable check-in record.
 *
 * Constraints (DB level):
 *   - UNIQUE(user_id, activity_date)
 *   - UNIQUE(user_id, idempotency_key)
 */
export interface StreakCheckIn {
    readonly id: string;
    readonly user_id: string;

    /**
     * Server-side UTC calendar date.
     * Format: YYYY-MM-DD
     */
    readonly activity_date: string;

    /**
     * Server-generated ISO timestamp.
     */
    readonly check_in_at: string;

    readonly streak_before: number;
    readonly streak_after: number;

    readonly idempotency_key: string;
    readonly created_at: string;
}

// ============================================================
// IMMUTABLE EVENT
// ============================================================

export type StreakEventType =
    | 'STARTED'
    | 'CONTINUED'
    | 'BROKEN'
    | 'RESET'
    | 'MILESTONE'
    | 'RECOVERY';

export interface StreakEvent {
    readonly id: string;
    readonly user_id: string;

    readonly event_at: string;
    readonly event_type: StreakEventType;

    readonly streak_value: number;
    readonly previous_streak_value: number | null;

    readonly idempotency_key: string | null;

    /**
     * Opaque JSON string.
     */
    readonly metadata: string | null;

    readonly created_at: string;
}

// ============================================================
// EVENT INPUT
// ============================================================

export interface StreakEventInput {
    readonly id: string;
    readonly userId: string;
    readonly eventAt: string;
    readonly eventType: StreakEventType;
    readonly streakValue: number;
    readonly previousStreakValue: number | null;
    readonly idempotencyKey: string | null;
    readonly metadata: string | null;
    readonly createdAt: string;
}

// ============================================================
// CREATE INPUT
// ============================================================

export interface CreateStreakInput {
    readonly userId: string;
}

// ============================================================
// OPTIMISTIC CONCURRENCY GUARD
// ============================================================

/**
 * Snapshot read by the service before writing.
 *
 * Repository uses these values to reject stale writes.
 */
export interface StreakStateGuard {
    readonly expectedVersion: number;
    readonly expectedLastActivityDate: string | null;
    readonly expectedCurrentStreak: number;
}

// ============================================================
// CHECK-IN INPUT
// ============================================================

export interface RecordCheckInInput {
    readonly userId: string;
    readonly checkInId: string;

    /**
     * Server-generated ISO timestamp.
     */
    readonly checkInAt: string;

    /**
     * Server-derived UTC date.
     * Format: YYYY-MM-DD
     */
    readonly activityDate: string;

    readonly streakBefore: number;
    readonly streakAfter: number;
    readonly nextEligibleAt: string | null;

    readonly idempotencyKey: string;

    readonly weeklyActiveDays: number;
    readonly currentWeekStart: string;

    /**
     * Events committed atomically with the check-in.
     */
    readonly events: readonly StreakEventInput[];

    readonly guard: StreakStateGuard;
    readonly updatedAt: string;
}

// ============================================================
// CHECK-IN RESULT
// ============================================================

export interface RecordCheckInResult {
    /**
     * True when this request created the check-in.
     */
    readonly recorded: boolean;

    /**
     * True when idempotency_key already existed.
     */
    readonly duplicate: boolean;

    /**
     * True when state changed since service calculation.
     */
    readonly staleState: boolean;

    readonly state: Streak;
    readonly checkIn: StreakCheckIn | null;
}

// ============================================================
// RESET INPUT
// ============================================================

export interface ResetStreakInput {
    readonly userId: string;

    /**
     * Optional RESET event.
     * Reset + event must be atomic.
     */
    readonly event?: StreakEventInput;

    readonly guard: StreakStateGuard;
    readonly updatedAt: string;
}

// ============================================================
// WEEKLY ACTIVITY INPUT
// ============================================================

export interface UpdateWeeklyActivityInput {
    readonly userId: string;
    readonly weeklyActiveDays: number;
    readonly currentWeekStart: string;
    readonly guard?: StreakStateGuard;
    readonly updatedAt: string;
}

// ============================================================
// SHARE METADATA INPUT
// ============================================================

export interface UpdateSharesInput {
    readonly userId: string;
    readonly totalShares: number;
    readonly currentShareLevel: number;
    readonly guard?: StreakStateGuard;
    readonly updatedAt: string;
}

// ============================================================
// PAUSE INPUT
// ============================================================

export interface SetPausedInput {
    readonly userId: string;
    readonly isPaused: boolean;
    readonly updatedAt: string;
}

// ============================================================
// FILTERS
// ============================================================

export interface StreakFilter extends FindOptions {
    readonly minCurrentStreak?: number;
    readonly minLongestStreak?: number;
    readonly activeSince?: string;
    readonly isPaused?: boolean;
}

export interface StreakHistoryOptions extends FindOptions {
    readonly fromDate?: string;
    readonly toDate?: string;
}

// ============================================================
// LEADERBOARD OPTIONS
// ============================================================

export interface StreakLeaderboardOptions {
    readonly limit: number;
    readonly offset?: number;
}

// ============================================================
// STATISTICS
// ============================================================

export interface StreakStats {
    readonly totalUsers: number;
    readonly activeUsers: number;
    readonly pausedUsers: number;
    readonly totalCheckIns: number;
    readonly maxCurrentStreak: number;
    readonly maxLongestStreak: number;
    readonly totalShares: number;
}

// ============================================================
// REPOSITORY
// ============================================================

export abstract class StreakRepository
    extends BaseRepository<Streak>
{
    // ========================================================
    // METADATA
    // ========================================================

    readonly entityName = 'StreakRepository';

    protected readonly tableName = 'streaks';

    /**
     * Only whitelisted columns may be used for sorting.
     */
    protected readonly sortableColumns = [
        'updated_at',
        'current_streak',
        'longest_streak',
        'last_activity_date',
        'total_check_ins',
        'weekly_active_days',
        'total_shares',
        'version',
    ] as const;

    protected readonly defaultSortColumn = 'updated_at';

    protected constructor(db: DatabaseClient) {
        super(db);
    }

    // ========================================================
    // LOOKUP
    // ========================================================

    abstract findByUserId(
        userId: string,
    ): Promise<Streak | null>;

    abstract existsByUserId(
        userId: string,
    ): Promise<boolean>;

    // ========================================================
    // CREATE
    // ========================================================

    /**
     * Idempotent creation.
     *
     * Existing row MUST be returned unchanged.
     * MUST NOT reset an existing streak.
     */
    abstract createForUser(
        input: CreateStreakInput,
    ): Promise<Streak>;

    // ========================================================
    // SINGLE READS
    // ========================================================

    abstract getCurrentStreak(
        userId: string,
    ): Promise<number | null>;

    abstract getLongestStreak(
        userId: string,
    ): Promise<number | null>;

    abstract getLastActivityDate(
        userId: string,
    ): Promise<string | null>;

    abstract getNextEligibleAt(
        userId: string,
    ): Promise<string | null>;

    abstract getVersion(
        userId: string,
    ): Promise<number | null>;

    // ========================================================
    // CHECK-IN (ATOMIC + IDEMPOTENT)
    // ========================================================

    /**
     * ONE atomic operation:
     *
     *   idempotency check
     *        +
     *   concurrency guard
     *        +
     *   state update
     *        +
     *   weekly update
     *        +
     *   history insert
     *        +
     *   event inserts
     *
     * ALL succeed or ALL fail.
     *
     * Repository does NOT calculate:
     *   missed days, grace period, continuation,
     *   recovery, rewards, share policy.
     */
    abstract recordCheckIn(
        input: RecordCheckInInput,
    ): Promise<RecordCheckInResult>;

    abstract findCheckInByKey(
        userId: string,
        idempotencyKey: string,
    ): Promise<StreakCheckIn | null>;

    abstract findCheckInByDate(
        userId: string,
        activityDate: string,
    ): Promise<StreakCheckIn | null>;

    abstract hasCheckInOnDate(
        userId: string,
        activityDate: string,
    ): Promise<boolean>;

    // ========================================================
    // HISTORY (IMMUTABLE)
    // ========================================================

    /**
     * No update / delete methods are exposed intentionally.
     */
    abstract listCheckIns(
        userId: string,
        options?: StreakHistoryOptions,
    ): Promise<FindResult<StreakCheckIn>>;

    abstract countCheckIns(
        userId: string,
    ): Promise<number>;

    abstract countCheckInsBetween(
        userId: string,
        fromDate: string,
        toDate: string,
    ): Promise<number>;

    // ========================================================
    // STATE WRITES
    // ========================================================

    /**
     * Reset current streak to zero.
     *
     * MUST preserve longest_streak and total_check_ins.
     * MUST keep immutable history intact.
     */
    abstract resetStreak(
        input: ResetStreakInput,
    ): Promise<boolean>;

    /**
     * Update weekly activity metadata.
     *
     * When caused by a check-in, prefer recordCheckIn()
     * so the state stays atomic.
     */
    abstract updateWeeklyActivity(
        input: UpdateWeeklyActivityInput,
    ): Promise<boolean>;

    /**
     * Persist service-calculated share metadata.
     * Repository MUST NOT calculate shares.
     */
    abstract updateShares(
        input: UpdateSharesInput,
    ): Promise<boolean>;

    /**
     * Administrative pause / resume.
     * MUST NOT touch wallet or ledger.
     */
    abstract setPaused(
        input: SetPausedInput,
    ): Promise<boolean>;

    // ========================================================
    // EVENT LOG (IMMUTABLE)
    // ========================================================

    /**
     * Append one immutable event.
     *
     * Events belonging to a check-in should normally be
     * written through recordCheckIn() for atomicity.
     */
    abstract appendEvent(
        event: StreakEventInput,
    ): Promise<void>;

    abstract findEventByKey(
        userId: string,
        idempotencyKey: string,
    ): Promise<StreakEvent | null>;

    abstract listEvents(
        userId: string,
        options?: FindOptions,
    ): Promise<FindResult<StreakEvent>>;

    abstract countEventsByType(
        userId: string,
        eventType: StreakEventType,
    ): Promise<number>;

    // ========================================================
    // LIST
    // ========================================================

    abstract list(
        filter?: StreakFilter,
    ): Promise<FindResult<Streak>>;

    abstract listActiveStreaks(
        minCurrentStreak: number,
        options?: FindOptions,
    ): Promise<FindResult<Streak>>;

    /**
     * Find users whose state may require reconciliation.
     *
     * Repository MUST NOT auto-reset, auto-ban,
     * auto-reward, or modify user state automatically.
     */
    abstract findPotentiallyStaleUsers(
        beforeDate: string,
        limit: number,
    ): Promise<Streak[]>;

    // ========================================================
    // BULK READS
    // ========================================================

    abstract getStreaksForUsers(
        userIds: readonly string[],
    ): Promise<Map<string, Streak>>;

    abstract getCurrentStreaks(
        userIds: readonly string[],
    ): Promise<Map<string, number>>;

    // ========================================================
    // LEADERBOARDS
    // ========================================================

    abstract topByCurrentStreak(
        options: StreakLeaderboardOptions,
    ): Promise<Streak[]>;

    abstract topByLongestStreak(
        options: StreakLeaderboardOptions,
    ): Promise<Streak[]>;

    // ========================================================
    // AGGREGATION
    // ========================================================

    abstract countByMinCurrentStreak(
        minCurrentStreak: number,
    ): Promise<number>;

    abstract sumTotalShares(): Promise<number>;

    abstract getStats(): Promise<StreakStats>;
}
