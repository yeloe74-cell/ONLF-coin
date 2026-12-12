/**
 * ============================================================
 * File: src/db/types.ts
 * Purpose: Database abstraction contracts
 * ============================================================
 *
 * OLNY DATABASE ARCHITECTURE
 *
 *   Service Layer
 *        ↓
 *   Repository Interfaces
 *        ↓
 *   DatabaseClient
 *        ↓
 *   Database Adapter
 *        ↓
 *   ┌─────────┬───────────┬─────────┐
 *   │   D1    │ PostgreSQL│  MySQL  │
 *   └─────────┴───────────┴─────────┘
 *
 * DESIGN PRINCIPLES:
 *   1. Database-agnostic
 *   2. No Cloudflare/D1 types
 *   3. Business logic never depends on a database vendor
 *   4. Atomic multi-statement operations
 *   5. Type-safe query results
 *   6. Repository pattern support
 *   7. Safe pagination primitives
 *   8. Adapter-friendly for future DB migration
 *
 * IMPORTANT:
 *   This file contains CONTRACTS only.
 *   It must not contain D1Database, PostgreSQL clients,
 *   MySQL clients, Cloudflare-specific APIs, business logic,
 *   or SQL execution implementation.
 *
 * ============================================================
 */

// ============================================================
// QUERY RESULT
// ============================================================

/**
 * Database-neutral result for write/query operations.
 *
 * Do NOT expose vendor-specific metadata here.
 */
export interface QueryResult<T = unknown> {
    /**
     * Rows returned by the database.
     * Empty for INSERT/UPDATE/DELETE without RETURNING.
     */
    rows: T[];

    /**
     * Number of rows affected.
     */
    affectedRows: number;

    /**
     * Generated ID if applicable, otherwise null.
     */
    insertId: string | number | null;
}

// ============================================================
// ATOMIC STATEMENT
// ============================================================

/**
 * Database-neutral atomic statement.
 *
 * Adapters execute many of these together as a single atomic
 * unit.
 */
export interface AtomicStatement {
    sql: string;
    params?: readonly unknown[];
}

// ============================================================
// DATABASE OPERATION
// ============================================================

/**
 * Internal operation classification used for error reporting.
 */
export type DatabaseOperation = 'query' | 'atomic';

// ============================================================
// DATABASE CLIENT
// ============================================================

/**
 * Main database abstraction.
 *
 * Application services should depend on this interface,
 * never on D1 / PostgreSQL / MySQL directly.
 */
export interface DatabaseClient {
    execute<T = unknown>(
        sql: string,
        params?: readonly unknown[],
    ): Promise<QueryResult<T>>;

    queryOne<T = unknown>(
        sql: string,
        params?: readonly unknown[],
    ): Promise<T | null>;

    queryMany<T = unknown>(
        sql: string,
        params?: readonly unknown[],
    ): Promise<T[]>;

    /**
     * Execute multiple statements atomically.
     *
     * D1         → batch()
     * PostgreSQL → BEGIN / COMMIT / ROLLBACK
     * MySQL      → transaction()
     *
     * All statements succeed or all fail.
     */
    atomic<T = unknown>(
        statements: readonly AtomicStatement[],
    ): Promise<QueryResult<T>[]>;
}

// ============================================================
// TRANSACTION CLIENT
// ============================================================

/**
 * Database client available inside a transaction.
 *
 * Intentionally does NOT expose `atomic()`.
 */
export interface TransactionClient {
    execute<T = unknown>(
        sql: string,
        params?: readonly unknown[],
    ): Promise<QueryResult<T>>;

    queryOne<T = unknown>(
        sql: string,
        params?: readonly unknown[],
    ): Promise<T | null>;

    queryMany<T = unknown>(
        sql: string,
        params?: readonly unknown[],
    ): Promise<T[]>;
}

// ============================================================
// REPOSITORY BASE
// ============================================================

/**
 * Base contract for all repositories.
 */
export interface Repository {
    /**
     * Stable entity name used for logging/diagnostics.
     */
    readonly entityName: string;
}

// ============================================================
// PAGINATION
// ============================================================

export type SortDirection = 'ASC' | 'DESC';

/**
 * Pagination and sorting options.
 *
 * IMPORTANT:
 *   `orderBy` must be validated against a repository-owned
 *   whitelist before being inserted into SQL.
 */
export interface FindOptions {
    limit?: number;
    offset?: number;
    orderBy?: string;
    orderDirection?: SortDirection;
}

export interface FindResult<T> {
    items: T[];
    total: number;
    limit: number;
    offset: number;
}

// ============================================================
// DATABASE ERROR
// ============================================================

/**
 * Normalized database error information.
 *
 * Adapters translate vendor-specific errors into this shape.
 *
 * IMPORTANT:
 *   `sql` and `params` are for internal logging only.
 *   Never expose them to API clients or Telegram users.
 */
export interface DatabaseErrorInfo {
    code: string;
    message: string;
    driverCode?: string;
    sql?: string;
    params?: readonly unknown[];
    operation?: DatabaseOperation;
}

/**
 * Normalized application database error.
 */
export class DatabaseError extends Error {
    readonly code: string;
    readonly driverCode?: string;
    readonly sql?: string;
    readonly params?: readonly unknown[];
    readonly operation?: DatabaseOperation;

    constructor(info: DatabaseErrorInfo) {
        super(info.message);

        this.name = 'DatabaseError';
        this.code = info.code;
        this.driverCode = info.driverCode;
        this.sql = info.sql;
        this.params = info.params;
        this.operation = info.operation;

        Object.setPrototypeOf(this, DatabaseError.prototype);
    }
}

// ============================================================
// DATABASE HEALTH
// ============================================================

export type DatabaseHealthStatus =
    | 'healthy'
    | 'degraded'
    | 'unhealthy';

export interface DatabaseHealth {
    status: DatabaseHealthStatus;
    latencyMs?: number;
    message?: string;
}

// ============================================================
// DATABASE ADAPTER
// ============================================================

/**
 * Optional lifecycle/health contract for adapters.
 */
export interface DatabaseAdapter extends DatabaseClient {
    healthCheck?(): Promise<DatabaseHealth>;
    close?(): Promise<void>;
}
