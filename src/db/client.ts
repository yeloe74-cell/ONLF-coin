/**
 * ============================================================
 * File: src/db/client.ts
 * Purpose: Cloudflare D1 implementation of DatabaseClient
 * ============================================================
 *
 * OLNY DATABASE ARCHITECTURE
 *
 *   Service Layer
 *        ↓
 *   Repository
 *        ↓
 *   DatabaseClient       ← database-neutral contract
 *        ↓
 *   D1Client             ← this file
 *        ↓
 *   Cloudflare D1
 *
 * DESIGN PRINCIPLES:
 *   1. D1-specific logic stays inside this adapter.
 *   2. Application layers depend only on DatabaseClient.
 *   3. D1 results are converted into database-neutral results.
 *   4. Driver errors are normalized into DatabaseError.
 *   5. atomic() uses D1 batch() for atomic multi-statement work.
 *   6. No D1 types leak through the DatabaseClient interface.
 *   7. Sensitive SQL/parameters remain server-side only.
 *   8. Future PostgreSQL/MySQL adapters can implement the same
 *      DatabaseClient contract.
 *
 * IMPORTANT:
 *   types.ts is the source of truth for all database contracts.
 *   Do NOT modify types.ts to fit this implementation.
 *
 * ============================================================
 */

import type {
    AtomicStatement,
    DatabaseClient,
    DatabaseErrorInfo,
    DatabaseHealth,
    DatabaseOperation,
    QueryResult,
} from './types';

import { DatabaseError } from './types';

// ============================================================
// INTERNAL D1 TYPES
// ============================================================

interface D1Meta {
    rows_written?: number;
    last_row_id?: number;
}

interface D1Result<T = unknown> {
    results?: T[];
    meta?: D1Meta;
}

interface D1DriverError extends Error {
    code?: string;
}

// ============================================================
// ERROR NORMALIZATION
// ============================================================

function toDatabaseError(
    error: unknown,
    options: {
        sql?: string;
        params?: readonly unknown[];
        operation?: DatabaseOperation;
    } = {},
): DatabaseError {
    let message = 'Database operation failed';
    let driverCode: string | undefined;

    if (error instanceof Error) {
        message = error.message;

        const driverError = error as D1DriverError;
        driverCode = driverError.code;
    } else if (typeof error === 'string') {
        message = error;
    }

    const normalizedMessage = message.toLowerCase();

    let code = 'DB_QUERY_FAILED';

    if (
        driverCode === 'SQLITE_CONSTRAINT' ||
        driverCode?.startsWith('SQLITE_CONSTRAINT') ||
        normalizedMessage.includes('unique constraint') ||
        normalizedMessage.includes('constraint failed') ||
        normalizedMessage.includes('sqlite_constraint')
    ) {
        code = 'DB_CONSTRAINT_VIOLATION';
    }

    else if (
        normalizedMessage.includes('no such table') ||
        normalizedMessage.includes('no such column') ||
        normalizedMessage.includes('does not exist')
    ) {
        code = 'DB_SCHEMA_ERROR';
    }

    else if (options.operation === 'atomic') {
        code = 'DB_ATOMIC_OPERATION_FAILED';
    }

    const info: DatabaseErrorInfo = {
        code,
        message,
        driverCode,
        sql: options.sql,
        params: options.params,
        operation: options.operation,
    };

    return new DatabaseError(info);
}

// ============================================================
// RESULT MAPPING
// ============================================================

function mapD1Result<T>(
    result: D1Result<T>,
): QueryResult<T> {
    return {
        rows: result.results ?? [],
        affectedRows: result.meta?.rows_written ?? 0,
        insertId: result.meta?.last_row_id ?? null,
    };
}

// ============================================================
// D1 CLIENT
// ============================================================

export class D1Client implements DatabaseClient {
    constructor(
        private readonly db: D1Database,
    ) {}

    async execute<T = unknown>(
        sql: string,
        params: readonly unknown[] = [],
    ): Promise<QueryResult<T>> {
        try {
            const statement = this.db
                .prepare(sql)
                .bind(...params);

            const result = await statement.run();

            return mapD1Result<T>(
                result as unknown as D1Result<T>,
            );
        } catch (error) {
            throw toDatabaseError(error, {
                sql,
                params,
                operation: 'query',
            });
        }
    }

    async queryOne<T = unknown>(
        sql: string,
        params: readonly unknown[] = [],
    ): Promise<T | null> {
        try {
            const statement = this.db
                .prepare(sql)
                .bind(...params);

            const result = await statement.first<T>();

            return result ?? null;
        } catch (error) {
            throw toDatabaseError(error, {
                sql,
                params,
                operation: 'query',
            });
        }
    }

    async queryMany<T = unknown>(
        sql: string,
        params: readonly unknown[] = [],
    ): Promise<T[]> {
        try {
            const statement = this.db
                .prepare(sql)
                .bind(...params);

            const result = await statement.all<T>();

            return result.results ?? [];
        } catch (error) {
            throw toDatabaseError(error, {
                sql,
                params,
                operation: 'query',
            });
        }
    }

    async atomic<T = unknown>(
        statements: readonly AtomicStatement[],
    ): Promise<QueryResult<T>[]> {
        if (statements.length === 0) {
            return [];
        }

        try {
            const preparedStatements = statements.map(
                ({ sql, params = [] }) =>
                    this.db
                        .prepare(sql)
                        .bind(...params),
            );

            const results = await this.db.batch(
                preparedStatements,
            );

            return results.map((result) =>
                mapD1Result<T>(
                    result as unknown as D1Result<T>,
                ),
            );
        } catch (error) {
            throw toDatabaseError(error, {
                operation: 'atomic',
            });
        }
    }

    async healthCheck(): Promise<DatabaseHealth> {
        const startedAt = Date.now();

        try {
            const result = await this.queryOne<{
                health: number;
            }>('SELECT 1 AS health');

            const latencyMs = Date.now() - startedAt;

            if (result?.health !== 1) {
                return {
                    status: 'unhealthy',
                    latencyMs,
                    message:
                        'Database health check returned an invalid result',
                };
            }

            return {
                status: 'healthy',
                latencyMs,
            };
        } catch {
            return {
                status: 'unhealthy',
                latencyMs: Date.now() - startedAt,
                message: 'Database health check failed',
            };
        }
    }
}

// ============================================================
// FACTORY
// ============================================================

export function createD1Client(
    db: D1Database,
): DatabaseClient {
    return new D1Client(db);
}
