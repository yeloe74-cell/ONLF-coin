/**
 * ============================================================
 * File: src/utils/idempotency.ts
 * Purpose: Idempotency key generation and validation
 * ============================================================
 *
 * DESIGN PRINCIPLES:
 *   1. Portable — no Cloudflare-specific dependencies
 *   2. Deterministic — same operation => same key
 *   3. Collision-resistant key encoding
 *   4. Strict input validation
 *   5. Storage-backend independent
 *   6. Suitable for financial/reward operations
 *
 * IMPORTANT:
 *   This module ONLY generates and validates keys.
 *   It does NOT provide idempotency by itself.
 *
 * Actual duplicate protection must be enforced by:
 *   - Database UNIQUE constraint
 *   - Atomic transaction
 *   - Idempotency record / ledger record
 *
 * ============================================================
 */

import { randomHex } from './random';

// ============================================================
// CONSTANTS
// ============================================================

const MAX_KEY_LENGTH = 512;
const MAX_KEY_PARTS = 16;

// ============================================================
// INTERNAL VALIDATION
// ============================================================

function normalizePart(
    part: string | number,
    index: number,
): string {
    if (typeof part === 'number') {
        if (!Number.isFinite(part)) {
            throw new Error(
                `Invalid idempotency key part at index ${index}`,
            );
        }

        return String(part);
    }

    if (typeof part !== 'string') {
        throw new Error(
            `Invalid idempotency key part at index ${index}`,
        );
    }

    const value = part.trim();

    if (value.length === 0) {
        throw new Error(
            `Empty idempotency key part at index ${index}`,
        );
    }

    if (/[\u0000-\u001F\u007F]/.test(value)) {
        throw new Error(
            `Invalid control character in idempotency key part at index ${index}`,
        );
    }

    return value;
}

// ============================================================
// KEY GENERATION
// ============================================================

export function generateKey(
    ...parts: (string | number)[]
): string {
    if (parts.length === 0) {
        throw new Error(
            'generateKey requires at least one part',
        );
    }

    if (parts.length > MAX_KEY_PARTS) {
        throw new Error(
            `generateKey accepts at most ${MAX_KEY_PARTS} parts`,
        );
    }

    const normalized = parts.map(normalizePart);
    const encoded = normalized.map(encodeURIComponent);
    const key = encoded.join(':');

    if (key.length > MAX_KEY_LENGTH) {
        throw new Error(
            `Generated idempotency key exceeds ${MAX_KEY_LENGTH} characters`,
        );
    }

    return key;
}

// ============================================================
// RANDOM KEY
// ============================================================

export function generateRandomKey(): string {
    const key = randomHex(32);

    if (!key || key.length === 0) {
        throw new Error(
            'Failed to generate random idempotency key',
        );
    }

    return key;
}

// ============================================================
// SPECIFIC KEY GENERATORS
// ============================================================

export function miningClaimKey(
    userId: string,
    cycleAt: string,
): string {
    return generateKey(
        'mining',
        userId,
        cycleAt,
    );
}

export function taskCompletionKey(
    userId: string,
    taskId: string,
): string {
    return generateKey(
        'task',
        userId,
        taskId,
    );
}

export function referralRewardKey(
    referralId: string,
): string {
    return generateKey(
        'referral',
        referralId,
    );
}

export function streakRewardKey(
    userId: string,
    weekId: string,
): string {
    return generateKey(
        'streak',
        userId,
        weekId,
    );
}

export function drawRewardKey(
    drawId: string,
    userId: string,
): string {
    return generateKey(
        'draw',
        drawId,
        userId,
    );
}

export function adRewardKey(
    userId: string,
    adEventId: string,
): string {
    return generateKey(
        'ad',
        userId,
        adEventId,
    );
}

export function adminAdjustmentKey(
    adminId: string,
    targetUserId: string,
    nonce: string,
): string {
    return generateKey(
        'admin',
        adminId,
        targetUserId,
        nonce,
    );
}

// ============================================================
// KEY VALIDATION
// ============================================================

export function isValidIdempotencyKey(
    key: string,
): boolean {
    if (typeof key !== 'string') {
        return false;
    }

    if (key.length === 0 || key.length > MAX_KEY_LENGTH) {
        return false;
    }

    if (key.trim() !== key) {
        return false;
    }

    if (/[\u0000-\u001F\u007F]/.test(key)) {
        return false;
    }

    return true;
}
