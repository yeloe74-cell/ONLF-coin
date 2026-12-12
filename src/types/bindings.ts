/**
 * ============================================================
 * File: src/types/bindings.ts
 * Purpose: Cloudflare Workers runtime types
 * ============================================================
 *
 * OLNY V1 uses Cloudflare D1 as its primary database.
 *
 * Cloudflare-specific runtime types are imported from
 * @cloudflare/workers-types instead of being redefined locally.
 *
 * This keeps the project aligned with the actual Cloudflare
 * Workers API while keeping application configuration in
 * src/config/env.ts.
 *
 * V2 can introduce a different database through the DB layer
 * without requiring changes across the application.
 *
 * ============================================================
 */

import type {
    ExecutionContext as CloudflareExecutionContext,
    ScheduledEvent as CloudflareScheduledEvent,
} from '@cloudflare/workers-types';

// ============================================================
// EXECUTION CONTEXT
// ============================================================

/**
 * Cloudflare Workers execution context.
 *
 * Re-exported through OLNY's type layer so application code
 * does not need to import Cloudflare types everywhere.
 */
export type ExecutionContext = CloudflareExecutionContext;

// ============================================================
// SCHEDULED EVENT
// ============================================================

/**
 * Cloudflare Workers scheduled event.
 *
 * Used by Cron Triggers for scheduled jobs such as:
 * - Mining-related maintenance
 * - Draw processing
 * - Notifications
 * - Cleanup jobs
 */
export type ScheduledEvent = CloudflareScheduledEvent;

// ============================================================
// WORKER HANDLER
// ============================================================

/**
 * Generic OLNY Worker handler.
 *
 * The environment type is supplied by the caller so the handler
 * can use the application's actual Env interface.
 */
export interface WorkerHandler<Env = unknown> {
    fetch(
        request: Request,
        env: Env,
        ctx: ExecutionContext
    ): Promise<Response>;

    scheduled?(
        event: ScheduledEvent,
        env: Env,
        ctx: ExecutionContext
    ): Promise<void>;
}
