/**
 * ============================================================
 * File: src/db/transaction.ts
 * Purpose: High-level atomic operations for OLNY
 * Version: Alpha
 * ============================================================
 *
 * ARCHITECTURE:
 *   Service Layer
 *        ↓
 *   transaction.ts
 *        ↓
 *   DatabaseClient.atomic()
 *        ↓
 *   Database Adapter
 *        ↓
 *   D1 / PostgreSQL / MySQL
 *
 * CORE RULES:
 *   1. Database-agnostic.
 *   2. All wallet balance changes go through applyLedgerEntry().
 *   3. Multi-write operations use atomicOperation().
 *   4. Idempotency is enforced by the database.
 *   5. Wallet balance must never become negative.
 *   6. Lifetime statistics are updated with the balance change.
 *   7. Database errors are normalized through DatabaseError.
 *   8. No direct wallet balance updates outside this layer.
 *
 * IMPORTANT:
 *   types.ts = database contract
 *   client.ts = database adapter
 *   transaction.ts = financial operation helper
 *
 * ============================================================
 */

import type {
    AtomicStatement,
    DatabaseClient,
    QueryResult,
} from './types';

import { DatabaseError } from './types';

// ============================================================
// LEDGER TRANSACTION TYPES
// ============================================================

export type LedgerTransactionType =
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

// ============================================================
// LEDGER ENTRY INPUT
// ============================================================

export interface LedgerEntryInput {
    userId: string;
    type: LedgerTransactionType;
    amount: number;
    idempotencyKey: string;
    referenceId?: string;
    metadata?: Record<string, unknown>;
}

// ============================================================
// RESULT
// ============================================================

export interface LedgerEntryResult {
    balance: number;
    duplicate: boolean;
}

// ============================================================
// VALIDATION
// ============================================================

function validateLedgerEntry(
    entry: LedgerEntryInput,
    ledgerId: string,
): void {
    if (!entry.userId) {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'userId is required',
            operation: 'query',
        });
    }

    if (!entry.idempotencyKey) {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'idempotencyKey is required',
            operation: 'query',
        });
    }

    if (!ledgerId) {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'ledgerId is required',
            operation: 'query',
        });
    }

    if (!Number.isSafeInteger(entry.amount)) {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'amount must be a safe integer',
            operation: 'query',
        });
    }

    if (entry.amount === 0) {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'amount cannot be zero',
            operation: 'query',
        });
    }
}

// ============================================================
// METADATA
// ============================================================

function serializeMetadata(
    metadata?: Record<string, unknown>,
): string | null {
    if (metadata === undefined) {
        return null;
    }

    try {
        return JSON.stringify(metadata);
    } catch {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'Invalid ledger metadata',
            operation: 'query',
        });
    }
}

// ============================================================
// EXISTING IDEMPOTENCY RECORD
// ============================================================

interface ExistingLedgerRecord {
    id: string;
    user_id: string;
    amount: number;
    balance_after: number;
    idempotency_key: string;
}

async function findExistingLedger(
    db: DatabaseClient,
    idempotencyKey: string,
): Promise<ExistingLedgerRecord | null> {
    return db.queryOne<ExistingLedgerRecord>(
        `
        SELECT
            id,
            user_id,
            amount,
            balance_after,
            idempotency_key
        FROM ledger_transactions
        WHERE idempotency_key = ?
        LIMIT 1
        `,
        [idempotencyKey],
    );
}

// ============================================================
// LEDGER INSERT
// ============================================================

function buildLedgerInsert(
    entry: LedgerEntryInput,
    balanceAfter: number,
    ledgerId: string,
    createdAt: string,
    metadataJson: string | null,
): AtomicStatement {
    return {
        sql: `
            INSERT INTO ledger_transactions
            (
                id,
                user_id,
                transaction_type,
                amount,
                balance_after,
                reference_id,
                idempotency_key,
                metadata,
                created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `,
        params: [
            ledgerId,
            entry.userId,
            entry.type,
            entry.amount,
            balanceAfter,
            entry.referenceId ?? null,
            entry.idempotencyKey,
            metadataJson,
            createdAt,
        ],
    };
}

// ============================================================
// WALLET UPDATE
// ============================================================

function buildWalletUpdate(
    entry: LedgerEntryInput,
    previousBalance: number,
    balanceAfter: number,
    createdAt: string,
): AtomicStatement {
    return {
        sql: `
            UPDATE wallets
            SET
                coin_balance = ?,
                lifetime_earned =
                    lifetime_earned +
                    CASE
                        WHEN ? > 0 THEN ?
                        ELSE 0
                    END,
                lifetime_spent =
                    lifetime_spent +
                    CASE
                        WHEN ? < 0 THEN -?
                        ELSE 0
                    END,
                updated_at = ?
            WHERE user_id = ?
              AND coin_balance = ?
              AND ? >= 0
        `,
        params: [
            balanceAfter,
            entry.amount,
            entry.amount,
            entry.amount,
            entry.amount,
            createdAt,
            entry.userId,
            previousBalance,
            balanceAfter,
        ],
    };
}

// ============================================================
// ATOMIC STATEMENTS
// ============================================================

function buildLedgerStatements(
    entry: LedgerEntryInput,
    previousBalance: number,
    balanceAfter: number,
    ledgerId: string,
    createdAt: string,
): AtomicStatement[] {
    const metadataJson = serializeMetadata(entry.metadata);

    return [
        buildLedgerInsert(
            entry,
            balanceAfter,
            ledgerId,
            createdAt,
            metadataJson,
        ),
        buildWalletUpdate(
            entry,
            previousBalance,
            balanceAfter,
            createdAt,
        ),
    ];
}

// ============================================================
// DUPLICATE VALIDATION
// ============================================================

async function resolveDuplicate(
    db: DatabaseClient,
    entry: LedgerEntryInput,
): Promise<LedgerEntryResult | null> {
    const existing = await findExistingLedger(
        db,
        entry.idempotencyKey,
    );

    if (!existing) {
        return null;
    }

    if (
        existing.user_id !== entry.userId ||
        existing.amount !== entry.amount
    ) {
        throw new DatabaseError({
            code: 'DB_CONSTRAINT_VIOLATION',
            message: 'Idempotency key conflict',
            operation: 'atomic',
        });
    }

    return {
        balance: existing.balance_after,
        duplicate: true,
    };
}

// ============================================================
// APPLY LEDGER ENTRY
// ============================================================

export async function applyLedgerEntry(
    db: DatabaseClient,
    entry: LedgerEntryInput,
    ledgerId: string,
    createdAt: string,
): Promise<LedgerEntryResult> {
    validateLedgerEntry(entry, ledgerId);

    const existing = await resolveDuplicate(db, entry);
    if (existing) {
        return existing;
    }

    const wallet = await db.queryOne<{
        coin_balance: number;
    }>(
        `
        SELECT coin_balance
        FROM wallets
        WHERE user_id = ?
        LIMIT 1
        `,
        [entry.userId],
    );

    if (!wallet) {
        throw new DatabaseError({
            code: 'DB_QUERY_FAILED',
            message: 'Wallet not found',
            operation: 'query',
        });
    }

    const previousBalance = wallet.coin_balance;
    const balanceAfter = previousBalance + entry.amount;

    if (balanceAfter < 0) {
        throw new DatabaseError({
            code: 'DB_CONSTRAINT_VIOLATION',
            message: 'Insufficient balance',
            operation: 'atomic',
        });
    }

    const statements = buildLedgerStatements(
        entry,
        previousBalance,
        balanceAfter,
        ledgerId,
        createdAt,
    );

    try {
        const results = await db.atomic(statements);

        const ledgerResult = results[0];
        const walletResult = results[1];

        if (
            !walletResult ||
            walletResult.affectedRows !== 1
        ) {
            throw new DatabaseError({
                code: 'DB_ATOMIC_OPERATION_FAILED',
                message:
                    'Balance changed concurrently; retry required',
                operation: 'atomic',
            });
        }

        if (
            !ledgerResult ||
            ledgerResult.affectedRows !== 1
        ) {
            throw new DatabaseError({
                code: 'DB_ATOMIC_OPERATION_FAILED',
                message: 'Ledger entry was not created',
                operation: 'atomic',
            });
        }

        return {
            balance: balanceAfter,
            duplicate: false,
        };
    } catch (error) {
        if (
            error instanceof DatabaseError &&
            error.code === 'DB_CONSTRAINT_VIOLATION'
        ) {
            const duplicate = await resolveDuplicate(db, entry);

            if (duplicate) {
                return duplicate;
            }
        }

        throw error;
    }
}

// ============================================================
// GENERIC ATOMIC OPERATION
// ============================================================

export async function atomicOperation<T = unknown>(
    db: DatabaseClient,
    statements: readonly AtomicStatement[],
): Promise<QueryResult<T>[]> {
    if (statements.length === 0) {
        return [];
    }

    return db.atomic<T>(statements);
}

// ============================================================
// IDEMPOTENCY CHECK
// ============================================================

export async function hasIdempotencyKey(
    db: DatabaseClient,
    idempotencyKey: string,
): Promise<boolean> {
    if (!idempotencyKey) {
        return false;
    }

    const result = await db.queryOne<{
        id: string;
    }>(
        `
        SELECT id
        FROM ledger_transactions
        WHERE idempotency_key = ?
        LIMIT 1
        `,
        [idempotencyKey],
    );

    return result !== null;
}

// ============================================================
// WALLET BALANCE
// ============================================================

export async function getWalletBalance(
    db: DatabaseClient,
    userId: string,
): Promise<number | null> {
    if (!userId) {
        return null;
    }

    const wallet = await db.queryOne<{
        coin_balance: number;
    }>(
        `
        SELECT coin_balance
        FROM wallets
        WHERE user_id = ?
        LIMIT 1
        `,
        [userId],
    );

    return wallet?.coin_balance ?? null;
}
