/**
 * ============================================================
 * File: src/db/repositories/base.repository.ts
 * Purpose: Shared base repository for OLNY
 * ============================================================
 *
 * ARCHITECTURE
 *
 *   Service Layer
 *        ↓
 *   Domain Repository
 *        ↓
 *   BaseRepository<T>        ← this file
 *        ↓
 *   DatabaseClient
 *        ↓
 *   Database Adapter
 *        ↓
 *   ┌──────────────┬──────────────┬──────────────┐
 *   │     D1       │  PostgreSQL  │    MySQL     │
 *   └──────────────┴──────────────┴──────────────┘
 *
 * RESPONSIBILITIES
 *   ✓ Shared repository plumbing
 *   ✓ Safe pagination
 *   ✓ Safe ORDER BY validation
 *   ✓ Generic findById / exists / count helpers
 *   ✓ Generic query helpers for domain repositories
 *
 * NON-RESPONSIBILITIES
 *   ✗ Business logic
 *   ✗ Domain rules
 *   ✗ Transaction orchestration
 *   ✗ Database-vendor-specific APIs
 *   ✗ User-input SQL construction
 *
 * SECURITY
 *
 *   Values MUST always be passed through `params`.
 *
 *   SQL identifiers such as table names and ORDER BY columns
 *   cannot be parameterized by normal SQL placeholders, so they
 *   are restricted to repository-defined compile-time constants
 *   and whitelisted sortable columns.
 *
 * IMPORTANT
 *
 *   The `where` argument accepted by findPaginated() and count()
 *   is an INTERNAL SQL fragment created by repository code.
 *
 *   It MUST NEVER contain raw user input.
 *
 *   Example:
 *
 *     SAFE:
 *       where: 'status = ? AND telegram_id = ?'
 *       params: ['active', telegramId]
 *
 *     UNSAFE:
 *       where: `username = '${username}'`
 *
 * ============================================================
 */

import type {
    DatabaseClient,
    FindOptions,
    FindResult,
} from '../types';

// ============================================================
// TYPES
// ============================================================

interface CountRow {
    count: number;
}

interface IdRow {
    id: string;
}

// ============================================================
// BASE REPOSITORY
// ============================================================

export abstract class BaseRepository<T> {
    abstract readonly entityName: string;

    protected abstract readonly tableName: string;

    protected abstract readonly sortableColumns: readonly string[];

    protected readonly defaultSortColumn?: string;

    protected readonly defaultLimit = 50;

    protected readonly maxLimit = 500;

    protected constructor(
        protected readonly db: DatabaseClient,
    ) {
        this.validateRepositoryConfiguration();
    }

    // ========================================================
    // CONFIGURATION VALIDATION
    // ========================================================

    private validateRepositoryConfiguration(): void {
        if (!this.entityName.trim()) {
            throw new Error(
                'Repository configuration error: entityName is required.',
            );
        }

        if (!this.tableName.trim()) {
            throw new Error(
                `Repository configuration error: tableName is required for ${this.entityName}.`,
            );
        }

        if (this.sortableColumns.length === 0) {
            throw new Error(
                `Repository configuration error: sortableColumns cannot be empty for ${this.entityName}.`,
            );
        }

        if (
            this.defaultSortColumn !== undefined &&
            !this.sortableColumns.includes(
                this.defaultSortColumn,
            )
        ) {
            throw new Error(
                `Repository configuration error: defaultSortColumn "${this.defaultSortColumn}" is not whitelisted for ${this.entityName}.`,
            );
        }

        if (
            !Number.isSafeInteger(this.defaultLimit) ||
            this.defaultLimit < 1
        ) {
            throw new Error(
                `Repository configuration error: defaultLimit must be a positive safe integer for ${this.entityName}.`,
            );
        }

        if (
            !Number.isSafeInteger(this.maxLimit) ||
            this.maxLimit < 1
        ) {
            throw new Error(
                `Repository configuration error: maxLimit must be a positive safe integer for ${this.entityName}.`,
            );
        }

        if (this.defaultLimit > this.maxLimit) {
            throw new Error(
                `Repository configuration error: defaultLimit cannot exceed maxLimit for ${this.entityName}.`,
            );
        }
    }

    // ========================================================
    // SAFE ORDER BY
    // ========================================================

    protected resolveOrderBy(
        requested?: string,
    ): string {
        if (
            requested !== undefined &&
            this.sortableColumns.includes(requested)
        ) {
            return requested;
        }

        if (this.defaultSortColumn !== undefined) {
            return this.defaultSortColumn;
        }

        return this.sortableColumns[0]!;
    }

    protected resolveDirection(
        requested?: string,
    ): 'ASC' | 'DESC' {
        return requested?.toUpperCase() === 'DESC'
            ? 'DESC'
            : 'ASC';
    }

    // ========================================================
    // SAFE PAGINATION
    // ========================================================

    protected resolveLimit(
        limit?: number,
    ): number {
        if (
            limit === undefined ||
            !Number.isSafeInteger(limit) ||
            limit < 1
        ) {
            return this.defaultLimit;
        }

        return Math.min(limit, this.maxLimit);
    }

    protected resolveOffset(
        offset?: number,
    ): number {
        if (
            offset === undefined ||
            !Number.isSafeInteger(offset) ||
            offset < 0
        ) {
            return 0;
        }

        return offset;
    }

    // ========================================================
    // FIND BY ID
    // ========================================================

    async findById(id: string): Promise<T | null> {
        if (!id || !id.trim()) {
            return null;
        }

        return this.queryOne<T>(
            `SELECT *
             FROM ${this.tableName}
             WHERE id = ?
             LIMIT 1`,
            [id],
        );
    }

    // ========================================================
    // EXISTS
    // ========================================================

    async exists(id: string): Promise<boolean> {
        if (!id || !id.trim()) {
            return false;
        }

        const row = await this.queryOne<IdRow>(
            `SELECT id
             FROM ${this.tableName}
             WHERE id = ?
             LIMIT 1`,
            [id],
        );

        return row !== null;
    }

    // ========================================================
    // COUNT
    // ========================================================

    async count(
        where = '',
        params: readonly unknown[] = [],
    ): Promise<number> {
        const whereClause = this.buildWhereClause(where);

        const row = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count
             FROM ${this.tableName}
             ${whereClause}`,
            params,
        );

        return this.normalizeCount(row?.count);
    }

    // ========================================================
    // PAGINATED FIND
    // ========================================================

    protected async findPaginated(
        options: FindOptions = {},
        where = '',
        params: readonly unknown[] = [],
    ): Promise<FindResult<T>> {
        const limit = this.resolveLimit(options.limit);
        const offset = this.resolveOffset(options.offset);
        const orderBy = this.resolveOrderBy(options.orderBy);
        const direction = this.resolveDirection(
            options.orderDirection,
        );

        const whereClause = this.buildWhereClause(where);

        const totalRow = await this.queryOne<CountRow>(
            `SELECT COUNT(*) AS count
             FROM ${this.tableName}
             ${whereClause}`,
            params,
        );

        const total = this.normalizeCount(totalRow?.count);

        const rows = await this.queryMany<T>(
            `SELECT *
             FROM ${this.tableName}
             ${whereClause}
             ORDER BY ${orderBy} ${direction}
             LIMIT ? OFFSET ?`,
            [...params, limit, offset],
        );

        return {
            items: rows,
            total,
            limit,
            offset,
        };
    }

    // ========================================================
    // SQL HELPERS
    // ========================================================

    private buildWhereClause(where: string): string {
        const normalized = where.trim();

        return normalized ? `WHERE ${normalized}` : '';
    }

    private normalizeCount(count: number | undefined): number {
        if (
            count === undefined ||
            !Number.isFinite(count) ||
            count < 0
        ) {
            return 0;
        }

        return Math.trunc(count);
    }

    // ========================================================
    // DATABASE ACCESS HELPERS
    // ========================================================

    protected queryMany<R = unknown>(
        sql: string,
        params: readonly unknown[] = [],
    ): Promise<R[]> {
        return this.db.queryMany<R>(sql, params);
    }

    protected queryOne<R = unknown>(
        sql: string,
        params: readonly unknown[] = [],
    ): Promise<R | null> {
        return this.db.queryOne<R>(sql, params);
    }

    protected execute<R = unknown>(
        sql: string,
        params: readonly unknown[] = [],
    ) {
        return this.db.execute<R>(sql, params);
    }
}
