/**
 * ============================================================
 * File: src/db/repositories/task.repository.ts
 * Purpose: Task repository contract
 * Level: Production-Grade
 * ============================================================
 *
 * ARCHITECTURE
 *
 *   Task Service
 *        ↓
 *   TaskRepository                 ← domain contract
 *        ↓
 *   D1TaskRepository               ← D1 implementation
 *        ↓
 *   DatabaseClient
 *
 * RESPONSIBILITIES
 *   ✓ Task definition CRUD
 *   ✓ Task completion persistence
 *   ✓ Completion state reads
 *   ✓ Idempotency lookup
 *   ✓ Reward-claim state marking
 *   ✓ Bulk reads
 *   ✓ Read-only lists / counts
 *
 * DOES NOT HANDLE
 *   ✗ Reward calculation
 *   ✗ Wallet balance mutation
 *   ✗ Ledger entry creation
 *   ✗ Verification logic
 *   ✗ Fraud decisions
 *   ✗ Cooldown policy decisions
 *   ✗ Business-rule decisions
 *
 * IMPORTANT
 *   Reward accounting MUST go through:
 *
 *      Transaction Service
 *            ↓
 *      applyLedgerEntry()
 *
 *   Repository methods only persist/read database state.
 *
 * IMPORTANT FOR REPEATABLE TASKS
 *   Completion records are treated independently.
 *   The repository does not decide whether a user is allowed
 *   to complete a task again.
 *
 * IMPORTANT FOR IDEMPOTENCY
 *   idempotency_key MUST be unique at the database level.
 *   Duplicate completion requests must never create multiple
 *   completion records for the same idempotency key.
 * ============================================================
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

export type TaskCategory =
    | 'general'
    | 'telegram'
    | 'social'
    | 'community'
    | 'special';

export type TaskRewardType =
    | 'coin'
    | 'hz'
    | 'both';

export type TaskVerificationType =
    | 'manual'
    | 'auto'
    | 'telegram';

// ============================================================
// TASK ENTITY
// ============================================================

export interface Task {
    readonly id: string;

    readonly title: string;
    readonly description: string | null;

    readonly category: TaskCategory;

    readonly reward_type: TaskRewardType;
    readonly reward_coin: number;
    readonly reward_hz: number;

    readonly cooldown_hours: number | null;

    /**
     * SQLite INTEGER boolean.
     *
     * 0 = false
     * 1 = true
     */
    readonly is_repeatable: number;
    readonly is_active: number;

    readonly verification_type: TaskVerificationType;
    readonly verification_data: string | null;

    readonly expiry_at: string | null;
    readonly max_completions: number | null;

    readonly created_at: string;
    readonly updated_at: string;
}

// ============================================================
// TASK COMPLETION ENTITY
// ============================================================

export interface TaskCompletion {
    readonly id: string;

    readonly user_id: string;
    readonly task_id: string;

    /**
     * SQLite INTEGER boolean.
     *
     * 0 = reward not claimed
     * 1 = reward claimed
     *
     * This field represents completion reward state only.
     * It does NOT perform wallet accounting.
     */
    readonly reward_claimed: number;

    /**
     * Unique idempotency key.
     *
     * Used to prevent duplicate completion processing
     * and duplicate reward settlement.
     */
    readonly idempotency_key: string;

    readonly completed_at: string;
}

// ============================================================
// TASK INPUT
// ============================================================

export interface CreateTaskInput {
    readonly id: string;

    readonly title: string;
    readonly description: string | null;

    readonly category: TaskCategory;

    readonly rewardType: TaskRewardType;
    readonly rewardCoin: number;
    readonly rewardHz: number;

    readonly cooldownHours: number | null;

    readonly isRepeatable: boolean;

    readonly verificationType: TaskVerificationType;
    readonly verificationData: string | null;

    readonly expiryAt: string | null;
    readonly maxCompletions: number | null;
}

// ============================================================
// TASK UPDATE INPUT
// ============================================================

export interface UpdateTaskInput {
    readonly title?: string;
    readonly description?: string | null;

    readonly category?: TaskCategory;

    readonly rewardType?: TaskRewardType;
    readonly rewardCoin?: number;
    readonly rewardHz?: number;

    readonly cooldownHours?: number | null;

    readonly isRepeatable?: boolean;
    readonly isActive?: boolean;

    readonly verificationType?: TaskVerificationType;
    readonly verificationData?: string | null;

    readonly expiryAt?: string | null;
    readonly maxCompletions?: number | null;
}

// ============================================================
// COMPLETION INPUT
// ============================================================

export interface CreateCompletionInput {
    readonly id: string;

    readonly userId: string;
    readonly taskId: string;

    /**
     * Must be unique at the database level.
     *
     * The service layer generates this key.
     */
    readonly idempotencyKey: string;

    readonly completedAt: string;
}

// ============================================================
// TASK FILTER
// ============================================================

export interface TaskFilter extends FindOptions {
    readonly category?: TaskCategory;

    readonly rewardType?: TaskRewardType;

    readonly isActive?: boolean;

    readonly isRepeatable?: boolean;

    readonly verificationType?: TaskVerificationType;
}

// ============================================================
// COMPLETION FILTER
// ============================================================

export interface CompletionFilter extends FindOptions {
    readonly userId?: string;

    readonly taskId?: string;

    /**
     * SQLite INTEGER.
     *
     * 0 = not claimed
     * 1 = claimed
     */
    readonly rewardClaimed?: number;
}

// ============================================================
// TASK REPOSITORY
// ============================================================

export abstract class TaskRepository
    extends BaseRepository<Task>
{
    // ========================================================
    // METADATA
    // ========================================================

    /**
     * Stable repository identifier.
     */
    readonly entityName = 'TaskRepository';

    /**
     * Physical database table.
     */
    protected readonly tableName = 'tasks';

    /**
     * Whitelisted columns for ORDER BY.
     *
     * Never allow arbitrary user input here.
     */
    protected readonly sortableColumns = [
        'created_at',
        'updated_at',
        'title',
        'category',
    ] as const;

    /**
     * Default ordering.
     */
    protected readonly defaultSortColumn = 'created_at';

    protected constructor(db: DatabaseClient) {
        super(db);
    }

    // ========================================================
    // TASK LOOKUP
    // ========================================================

    /**
     * Find one task by ID.
     */
    abstract findTaskById(
        id: string,
    ): Promise<Task | null>;

    /**
     * Find active task definitions.
     *
     * Business decisions such as whether an expired task
     * should be treated as unavailable belong to the
     * service layer unless explicitly implemented as a
     * repository query requirement.
     */
    abstract findActiveTasks(
        filter?: TaskFilter,
    ): Promise<FindResult<Task>>;

    /**
     * List task definitions.
     */
    abstract listTasks(
        filter?: TaskFilter,
    ): Promise<FindResult<Task>>;

    /**
     * Count active task definitions.
     */
    abstract countActiveTasks(): Promise<number>;

    /**
     * Count task definitions grouped by category.
     *
     * This is a read-only aggregation.
     */
    abstract countByCategory(): Promise<
        Map<TaskCategory, number>
    >;

    // ========================================================
    // TASK CRUD
    // ========================================================

    /**
     * Create a task definition.
     *
     * Does not create a completion and does not
     * issue a reward.
     */
    abstract createTask(
        input: CreateTaskInput,
    ): Promise<Task>;

    /**
     * Update task definition fields.
     *
     * Does not modify historical completions.
     */
    abstract updateTask(
        taskId: string,
        input: UpdateTaskInput,
        updatedAt: string,
    ): Promise<boolean>;

    /**
     * Enable or disable a task.
     *
     * This changes task availability state only.
     */
    abstract setActive(
        taskId: string,
        isActive: boolean,
        updatedAt: string,
    ): Promise<boolean>;

    // ========================================================
    // COMPLETION LOOKUP
    // ========================================================

    /**
     * Find completion by ID.
     */
    abstract findCompletionById(
        id: string,
    ): Promise<TaskCompletion | null>;

    /**
     * Find completion by idempotency key.
     *
     * Used to make repeated requests safe.
     */
    abstract findCompletionByKey(
        idempotencyKey: string,
    ): Promise<TaskCompletion | null>;

    /**
     * Check whether a user has at least one completion
     * for a task.
     *
     * IMPORTANT:
     * This does NOT decide whether the user is allowed
     * to complete the task again.
     */
    abstract hasUserCompleted(
        userId: string,
        taskId: string,
    ): Promise<boolean>;

    /**
     * Count all completion records for one user/task pair.
     *
     * Useful for repeatable tasks and completion limits.
     */
    abstract countUserCompletions(
        userId: string,
        taskId: string,
    ): Promise<number>;

    /**
     * Return the latest completion timestamp.
     *
     * The service layer uses this state when evaluating
     * cooldown policy.
     */
    abstract getLastCompletionAt(
        userId: string,
        taskId: string,
    ): Promise<string | null>;

    // ========================================================
    // COMPLETION WRITES
    // ========================================================

    /**
     * Create a completion record.
     *
     * IMPORTANT:
     *   This method MUST NOT:
     *
     *     - calculate rewards
     *     - mutate wallet balance
     *     - insert ledger transactions
     *     - perform verification
     *     - make fraud decisions
     *     - decide cooldown eligibility
     */
    abstract createCompletion(
        input: CreateCompletionInput,
    ): Promise<TaskCompletion | null>;

    /**
     * Mark a completion reward as claimed.
     *
     * This only changes completion state.
     *
     * Actual reward accounting MUST be handled by
     * the transaction/ledger layer.
     */
    abstract markRewardClaimed(
        completionId: string,
    ): Promise<boolean>;

    // ========================================================
    // COMPLETION LISTS
    // ========================================================

    /**
     * List completions using repository filters.
     */
    abstract listCompletions(
        filter?: CompletionFilter,
    ): Promise<FindResult<TaskCompletion>>;

    /**
     * List completion records belonging to one user.
     */
    abstract listUserCompletions(
        userId: string,
        options?: FindOptions,
    ): Promise<FindResult<TaskCompletion>>;

    /**
     * Count completion records using repository filters.
     */
    abstract countCompletions(
        filter?: CompletionFilter,
    ): Promise<number>;

    // ========================================================
    // BULK READS
    // ========================================================

    /**
     * Load completion records for multiple users
     * for one task.
     *
     * The returned Map is keyed by user ID.
     *
     * Repeatable tasks may have multiple completion
     * records for the same user.
     */
    abstract getCompletionsForUsers(
        userIds: readonly string[],
        taskId: string,
    ): Promise<Map<string, TaskCompletion[]>>;
}
