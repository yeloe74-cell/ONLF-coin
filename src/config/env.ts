/**
 * ============================================================
 * File: src/config/env.ts
 * Purpose: Centralized environment configuration
 * ============================================================
 * 
 * DESIGN PRINCIPLES:
 *   1. Type-safe environment access
 *   2. Runtime validation for critical values
 *   3. Clear separation: Bindings / Public / Secrets
 *   4. Defensive coding (safe defaults)
 * 
 * ============================================================
 */

// ============================================================
// ENVIRONMENT TYPE
// ============================================================

export type Environment = 'development' | 'production';

const VALID_ENVIRONMENTS: readonly Environment[] = [
    'development',
    'production',
] as const;

// ============================================================
// ENV INTERFACE
// ============================================================

export interface Env {
    // ========================================================
    // Cloudflare Bindings
    // ========================================================

    DB: D1Database;

    // ========================================================
    // Public Configuration
    // ========================================================

    ENVIRONMENT: string;
    PLATFORM_NAME: string;
    PLATFORM_VERSION: string;
    TELEGRAM_BOT_USERNAME: string;
    LOG_LEVEL: string;

    // ========================================================
    // Secrets
    // ========================================================

    TELEGRAM_BOT_TOKEN: string;
    JWT_SECRET: string;
    ENCRYPTION_KEY: string;
    SUPER_ADMIN_TELEGRAM_ID: string;
}

// ============================================================
// ENVIRONMENT FUNCTIONS
// ============================================================

/**
 * Check if a string is a valid Environment.
 */
function isValidEnvironment(value: string): value is Environment {
    return VALID_ENVIRONMENTS.includes(value as Environment);
}

/**
 * Get the current application environment.
 * 
 * Falls back to 'development' if the value is invalid.
 * This prevents crashes in production if ENVIRONMENT is misconfigured.
 */
export function getEnvironment(env: Env): Environment {
    if (isValidEnvironment(env.ENVIRONMENT)) {
        return env.ENVIRONMENT;
    }
    return 'development';
}

/**
 * Check whether the application is running in production.
 */
export function isProduction(env: Env): boolean {
    return getEnvironment(env) === 'production';
}

/**
 * Check whether the application is running in development.
 */
export function isDevelopment(env: Env): boolean {
    return getEnvironment(env) === 'development';
}

/**
 * Validate critical environment variables.
 * Call this at startup to fail fast on misconfiguration.
 * 
 * @throws Error if any required variable is missing
 */
export function validateEnv(env: Env): void {
    const required: (keyof Env)[] = [
        'DB',
        'TELEGRAM_BOT_TOKEN',
        'JWT_SECRET',
        'ENCRYPTION_KEY',
    ];

    const missing: string[] = [];

    for (const key of required) {
        if (!env[key]) {
            missing.push(key);
        }
    }

    if (missing.length > 0) {
        throw new Error(
            `Missing required environment variables: ${missing.join(', ')}`
        );
    }

    // Validate JWT_SECRET length
    if (env.JWT_SECRET.length < 32) {
        throw new Error('JWT_SECRET must be at least 32 characters');
    }

    // Validate ENCRYPTION_KEY length
    if (env.ENCRYPTION_KEY.length < 32) {
        throw new Error('ENCRYPTION_KEY must be at least 32 characters');
    }
}
