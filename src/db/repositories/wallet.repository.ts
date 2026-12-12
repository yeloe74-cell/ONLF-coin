/**
 * ============================================================
 * File: src/db/repositories/wallet.repository.ts
 * Purpose: Wallet repository contract
 * ============================================================
 *
 * ARCHITECTURE
 *   Service Layer
 *        ↓
 *   WalletRepository              ← domain contract
 *        ↓
 *   D1WalletRepository            ← database adapter
 *        ↓
 *   BaseRepository<Wallet>
 *        ↓
 *   DatabaseClient
 *
 * ============================================================
 * RESPONSIBILITIES
 * ============================================================
 *
 * WalletRepository handles:
 *   ✓ Wallet creation
 *   ✓ Wallet lookup
 *   ✓ Wallet reads
 *   ✓ Bulk wallet reads
 *   ✓ Hz / mining-power updates
 *   ✓ Wallet listing
 *   ✓ Leaderboards
 *   ✓ Read-only statistics
 *   ✓ Read-only balance history
 *
 * WalletRepository does NOT handle:
 *   ✗ Direct coin balance mutations
 *   ✗ Ledger creation
 *   ✗ Rewards
 *   ✗ Spending
 *   ✗ Mining settlement
 *   ✗ Financial transactions
 *
 * ============================================================
 * FINANCIAL SAFETY
 * ============================================================
 *
 * Coin balance mutations MUST go through:
 *   Transaction Layer
 *        ↓
 *   applyLedgerEntry()
 *        ↓
 *   Ledger
 *        ↓
 *   Wallet Balance
 *
 * This repository intentionally has NO methods such as:
 *   incrementBalance()
 *   decrementBalance()
 *   setBalance()
 *   addCoins()
 *   removeCoins()
 *
 * ============================================================
 */

import type { Wallet } from '../../types/common';

import type {
    DatabaseClient,
    FindOptions,
    FindResult,
} from '../types';

import { BaseRepository } from './base.repository';

// ============================================================
// READ MODELS
// ============================================================

export interface WalletWithUser extends Wallet {
    readonly username: string | null;
    readonly telegramId: string;
}

export interface BalancePoint {
    readonly date: string;
    readonly balance: number;
}

// ============================================================
// CREATE INPUT
// ============================================================

export interface CreateWalletInput {
    readonly userId: string;
}

// ============================================================
// WALLET FILTER
// ============================================================

export interface WalletFilter extends FindOptions {
    readonly minBalance?: number;
    readonly maxBalance?: number;
    readonly minHz?: number;
    readonly maxHz?: number;
    readonly hasHz?: boolean;
    readonly userId?: string;
}

// ============================================================
// LEADERBOARD OPTIONS
// ============================================================

export interface LeaderboardOptions {
    readonly limit: number;
    readonly offset?: number;
}

// ============================================================
// BALANCE HISTORY OPTIONS
// ============================================================

export interface BalanceHistoryOptions {
    readonly fromDate: string;
    readonly toDate: string;
}

// ============================================================
// WALLET REPOSITORY
// ============================================================

export abstract class WalletRepository
    extends BaseRepository<Wallet>
{
    // ---------- METADATA ----------

    readonly entityName = 'WalletRepository';

    protected readonly tableName = 'wallets';

    protected readonly sortableColumns = [
        'updated_at',
        'coin_balance',
        'hz_amount',
        'lifetime_earned',
        'lifetime_spent',
    ] as const;

    protected readonly defaultSortColumn = 'updated_at';

    protected constructor(db: DatabaseClient) {
        super(db);
    }

    // ---------- LOOKUP ----------

    abstract findByUserId(
        userId: string,
    ): Promise<Wallet | null>;

    abstract existsByUserId(
        userId: string,
    ): Promise<boolean>;

    // ---------- CREATE ----------

    abstract createForUser(
        input: CreateWalletInput,
    ): Promise<Wallet>;

    // ---------- SINGLE READS ----------

    abstract getBalance(
        userId: string,
    ): Promise<number | null>;

    abstract getHzAmount(
        userId: string,
    ): Promise<number | null>;

    abstract getLifetimeEarned(
        userId: string,
    ): Promise<number | null>;

    abstract getLifetimeSpent(
        userId: string,
    ): Promise<number | null>;

    // ---------- BULK READS ----------

    abstract getBalances(
        userIds: readonly string[],
    ): Promise<Map<string, number>>;

    abstract getHzAmounts(
        userIds: readonly string[],
    ): Promise<Map<string, number>>;

    // ---------- STRUCTURAL WRITE ----------

    abstract updateHzAmount(
        userId: string,
        hzAmount: number,
        updatedAt: string,
    ): Promise<void>;

    // ---------- LIST ----------

    abstract list(
        filter?: WalletFilter,
    ): Promise<FindResult<Wallet>>;

    // ---------- LEADERBOARDS ----------

    abstract topByBalance(
        options: LeaderboardOptions,
    ): Promise<Wallet[]>;

    abstract topByHz(
        options: LeaderboardOptions,
    ): Promise<Wallet[]>;

    abstract topByBalanceWithUser(
        options: LeaderboardOptions,
    ): Promise<WalletWithUser[]>;

    abstract topByHzWithUser(
        options: LeaderboardOptions,
    ): Promise<WalletWithUser[]>;

    // ---------- STATISTICS ----------

    abstract sumTotalCoins(): Promise<number>;

    abstract sumTotalHz(): Promise<number>;

    abstract countByMinBalance(
        minBalance: number,
    ): Promise<number>;

    abstract countActiveMiners(): Promise<number>;

    // ---------- BALANCE HISTORY ----------

    abstract getBalanceHistory(
        userId: string,
        options: BalanceHistoryOptions,
    ): Promise<BalancePoint[]>;
}
