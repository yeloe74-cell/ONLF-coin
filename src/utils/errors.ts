/**
 * ============================================================
 * File: src/utils/errors.ts
 * Purpose: Application error classes and error codes
 * ============================================================
 *
 * DESIGN PRINCIPLES:
 *   1. Portable — no Cloudflare-specific types
 *   2. Stable machine-readable error codes
 *   3. HTTP status separated from domain error code
 *   4. Explicit domain errors
 *   5. Safe API serialization
 *   6. Supports error causes for internal debugging
 *   7. Never expose stack traces or internal secrets
 *
 * ============================================================
 */

// ============================================================
// ERROR CODES
// ============================================================

export const ErrorCode = {
    // HTTP / CLIENT
    VALIDATION_ERROR: 'VALIDATION_ERROR',
    UNAUTHORIZED: 'UNAUTHORIZED',
    FORBIDDEN: 'FORBIDDEN',
    NOT_FOUND: 'NOT_FOUND',
    CONFLICT: 'CONFLICT',
    RATE_LIMITED: 'RATE_LIMITED',

    // MINING
    MINING_COOLDOWN: 'MINING_COOLDOWN',
    MINING_DISABLED: 'MINING_DISABLED',
    MINING_PAUSED: 'MINING_PAUSED',

    // POWER / ADS
    POWER_INSUFFICIENT: 'POWER_INSUFFICIENT',
    AD_COOLDOWN: 'AD_COOLDOWN',

    // ECONOMY / LEDGER
    INSUFFICIENT_BALANCE: 'INSUFFICIENT_BALANCE',
    DUPLICATE_TRANSACTION: 'DUPLICATE_TRANSACTION',

    // AUTH / ACCOUNT
    INVALID_TELEGRAM_DATA: 'INVALID_TELEGRAM_DATA',
    ACCOUNT_FROZEN: 'ACCOUNT_FROZEN',
    ACCOUNT_BANNED: 'ACCOUNT_BANNED',

    // REFERRAL
    INVALID_REFERRAL: 'INVALID_REFERRAL',

    // SERVER / INFRASTRUCTURE
    INTERNAL_ERROR: 'INTERNAL_ERROR',
    DATABASE_ERROR: 'DATABASE_ERROR',
} as const;

export type ErrorCodeType =
    (typeof ErrorCode)[keyof typeof ErrorCode];


// ============================================================
// ERROR OPTIONS
// ============================================================

export interface AppErrorOptions {
    code: ErrorCodeType;
    message: string;
    statusCode?: number;
    details?: unknown;
    cause?: unknown;
}


// ============================================================
// BASE APPLICATION ERROR
// ============================================================

export class AppError extends Error {
    readonly code: ErrorCodeType;
    readonly statusCode: number;
    readonly details?: unknown;

    constructor(options: AppErrorOptions) {
        super(options.message);

        this.name = 'AppError';
        this.code = options.code;
        this.statusCode = options.statusCode ?? 500;
        this.details = options.details;

        if (options.cause !== undefined) {
            Object.defineProperty(this, 'cause', {
                value: options.cause,
                enumerable: false,
                configurable: true,
                writable: true,
            });
        }

        if (typeof Error.captureStackTrace === 'function') {
            Error.captureStackTrace(this, this.constructor);
        }
    }

    toJSON(): {
        code: ErrorCodeType;
        message: string;
        details?: unknown;
    } {
        return {
            code: this.code,
            message: this.message,
            ...(this.details !== undefined
                ? { details: this.details }
                : {}),
        };
    }
}


// ============================================================
// HTTP ERRORS
// ============================================================

export class ValidationError extends AppError {
    constructor(message: string = 'Invalid request', details?: unknown) {
        super({ code: ErrorCode.VALIDATION_ERROR, message, statusCode: 400, details });
        this.name = 'ValidationError';
    }
}

export class UnauthorizedError extends AppError {
    constructor(message: string = 'Unauthorized') {
        super({ code: ErrorCode.UNAUTHORIZED, message, statusCode: 401 });
        this.name = 'UnauthorizedError';
    }
}

export class ForbiddenError extends AppError {
    constructor(message: string = 'Forbidden') {
        super({ code: ErrorCode.FORBIDDEN, message, statusCode: 403 });
        this.name = 'ForbiddenError';
    }
}

export class NotFoundError extends AppError {
    constructor(message: string = 'Resource not found') {
        super({ code: ErrorCode.NOT_FOUND, message, statusCode: 404 });
        this.name = 'NotFoundError';
    }
}

export class ConflictError extends AppError {
    constructor(message: string = 'Conflict', details?: unknown) {
        super({ code: ErrorCode.CONFLICT, message, statusCode: 409, details });
        this.name = 'ConflictError';
    }
}

export class RateLimitError extends AppError {
    constructor(message: string = 'Too many requests', details?: unknown) {
        super({ code: ErrorCode.RATE_LIMITED, message, statusCode: 429, details });
        this.name = 'RateLimitError';
    }
}


// ============================================================
// DOMAIN ERRORS — MINING
// ============================================================

export class MiningCooldownError extends AppError {
    readonly nextClaimAt: string;
    constructor(nextClaimAt: string) {
        super({
            code: ErrorCode.MINING_COOLDOWN,
            message: 'Mining is on cooldown',
            statusCode: 400,
            details: { nextClaimAt },
        });
        this.name = 'MiningCooldownError';
        this.nextClaimAt = nextClaimAt;
    }
}

export class MiningDisabledError extends AppError {
    constructor() {
        super({
            code: ErrorCode.MINING_DISABLED,
            message: 'Mining is currently disabled',
            statusCode: 503,
        });
        this.name = 'MiningDisabledError';
    }
}

export class MiningPausedError extends AppError {
    constructor(message: string = 'Mining is temporarily paused') {
        super({ code: ErrorCode.MINING_PAUSED, message, statusCode: 503 });
        this.name = 'MiningPausedError';
    }
}


// ============================================================
// DOMAIN ERRORS — POWER / ADS
// ============================================================

export class PowerInsufficientError extends AppError {
    readonly required: number;
    readonly current: number;
    constructor(required: number, current: number) {
        super({
            code: ErrorCode.POWER_INSUFFICIENT,
            message: 'Not enough power to perform this action',
            statusCode: 400,
            details: { required, current },
        });
        this.name = 'PowerInsufficientError';
        this.required = required;
        this.current = current;
    }
}

export class AdCooldownError extends AppError {
    readonly cooldownUntil: string;
    constructor(cooldownUntil: string) {
        super({
            code: ErrorCode.AD_COOLDOWN,
            message: 'Ad reward is on cooldown',
            statusCode: 400,
            details: { cooldownUntil },
        });
        this.name = 'AdCooldownError';
        this.cooldownUntil = cooldownUntil;
    }
}


// ============================================================
// DOMAIN ERRORS — ECONOMY / LEDGER
// ============================================================

export class InsufficientBalanceError extends AppError {
    readonly required: number;
    readonly current: number;
    constructor(required: number, current: number) {
        super({
            code: ErrorCode.INSUFFICIENT_BALANCE,
            message: 'Insufficient balance',
            statusCode: 400,
            details: { required, current },
        });
        this.name = 'InsufficientBalanceError';
        this.required = required;
        this.current = current;
    }
}

export class DuplicateTransactionError extends AppError {
    readonly idempotencyKey: string;
    constructor(idempotencyKey: string) {
        super({
            code: ErrorCode.DUPLICATE_TRANSACTION,
            message: 'Duplicate transaction',
            statusCode: 409,
            details: { idempotencyKey },
        });
        this.name = 'DuplicateTransactionError';
        this.idempotencyKey = idempotencyKey;
    }
}


// ============================================================
// DOMAIN ERRORS — AUTH / ACCOUNT
// ============================================================

export class InvalidTelegramDataError extends AppError {
    constructor() {
        super({
            code: ErrorCode.INVALID_TELEGRAM_DATA,
            message: 'Invalid Telegram authentication data',
            statusCode: 401,
        });
        this.name = 'InvalidTelegramDataError';
    }
}

export class AccountFrozenError extends AppError {
    constructor() {
        super({
            code: ErrorCode.ACCOUNT_FROZEN,
            message: 'Account is frozen',
            statusCode: 403,
        });
        this.name = 'AccountFrozenError';
    }
}

export class AccountBannedError extends AppError {
    constructor() {
        super({
            code: ErrorCode.ACCOUNT_BANNED,
            message: 'Account is banned',
            statusCode: 403,
        });
        this.name = 'AccountBannedError';
    }
}


// ============================================================
// DOMAIN ERRORS — REFERRAL
// ============================================================

export class InvalidReferralError extends AppError {
    constructor(message: string = 'Invalid referral') {
        super({ code: ErrorCode.INVALID_REFERRAL, message, statusCode: 400 });
        this.name = 'InvalidReferralError';
    }
}


// ============================================================
// INFRASTRUCTURE ERRORS
// ============================================================

export class DatabaseError extends AppError {
    constructor(message: string = 'Database operation failed', cause?: unknown) {
        super({ code: ErrorCode.DATABASE_ERROR, message, statusCode: 500, cause });
        this.name = 'DatabaseError';
    }
}

export class InternalError extends AppError {
    constructor(message: string = 'Internal server error', cause?: unknown) {
        super({ code: ErrorCode.INTERNAL_ERROR, message, statusCode: 500, cause });
        this.name = 'InternalError';
    }
}


// ============================================================
// TYPE GUARDS
// ============================================================

export function isAppError(error: unknown): error is AppError {
    return error instanceof AppError;
}

export function isError(error: unknown): error is Error {
    return error instanceof Error;
}


// ============================================================
// ERROR NORMALIZATION
// ============================================================

export function normalizeError(error: unknown): AppError {
    if (isAppError(error)) {
        return error;
    }
    if (isError(error)) {
        return new InternalError('Internal server error', error);
    }
    return new InternalError('Internal server error', error);
}
