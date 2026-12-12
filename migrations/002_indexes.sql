-- ============================================================
-- OLNY Mining System - V1 Production Indexes
-- File: migrations/002_indexes.sql
-- Database: Cloudflare D1 (SQLite)
-- Target: 10K users (V1)
-- ============================================================
--
-- PURPOSE:
--   Performance indexes for frequently queried columns.
--   Critical for scaling to 10K+ users.
--
-- DESIGN PRINCIPLES:
--   1. Do not duplicate indexes created by PRIMARY KEY / UNIQUE.
--   2. Index columns used in WHERE / JOIN / ORDER BY.
--   3. Prefer composite indexes for multi-column queries.
--   4. Avoid indexing low-value columns.
--
-- ============================================================

-- ============================================================
-- USERS
-- ============================================================
-- telegram_id and referral_code are already UNIQUE (auto-indexed)

CREATE INDEX idx_users_status ON users(status);

-- ============================================================
-- WALLETS
-- ============================================================
-- user_id is PRIMARY KEY (auto-indexed)

CREATE INDEX idx_wallets_coin_balance ON wallets(coin_balance DESC);
CREATE INDEX idx_wallets_hz_rate ON wallets(hz_rate DESC);

-- ============================================================
-- MINING STATES
-- ============================================================

CREATE INDEX idx_mining_next_claim ON mining_states(next_claim_at);

-- ============================================================
-- POWER STATES
-- ============================================================

CREATE INDEX idx_power_ad_cooldown ON power_states(ad_cooldown_until);

-- ============================================================
-- REFERRALS
-- ============================================================

CREATE INDEX idx_referrals_referrer ON referrals(referrer_id);
CREATE INDEX idx_referrals_referred ON referrals(referred_user_id);
CREATE INDEX idx_referrals_status ON referrals(status);
CREATE INDEX idx_referrals_referrer_status ON referrals(referrer_id, status);

-- ============================================================
-- TASKS
-- ============================================================

CREATE INDEX idx_tasks_active ON tasks(is_active);

-- ============================================================
-- TASK COMPLETIONS
-- ============================================================
-- idempotency_key is already UNIQUE (auto-indexed)

CREATE INDEX idx_task_completions_user ON task_completions(user_id);
CREATE INDEX idx_task_completions_user_task 
ON task_completions(user_id, task_id);

-- ============================================================
-- STREAKS
-- ============================================================

CREATE INDEX idx_streaks_current ON streaks(current_streak DESC);

-- ============================================================
-- DRAWS
-- ============================================================

CREATE INDEX idx_draws_status_draw_at ON draws(status, draw_at);

-- ============================================================
-- DRAW ENTRIES
-- ============================================================

CREATE INDEX idx_draw_entries_user ON draw_entries(user_id);
CREATE INDEX idx_draw_entries_draw_winner 
ON draw_entries(draw_id, is_winner);

-- ============================================================
-- RISK SCORES
-- ============================================================

CREATE INDEX idx_risk_scores_user_created 
ON risk_scores(user_id, created_at DESC);

CREATE INDEX idx_risk_scores_score ON risk_scores(risk_score DESC);

-- ============================================================
-- FRAUD EVENTS
-- ============================================================

CREATE INDEX idx_fraud_events_user_created 
ON fraud_events(user_id, created_at DESC);

CREATE INDEX idx_fraud_events_type 
ON fraud_events(event_type);

-- ============================================================
-- LEDGER TRANSACTIONS (MOST IMPORTANT)
-- ============================================================
-- idempotency_key is already UNIQUE (auto-indexed)

CREATE INDEX idx_ledger_user_created 
ON ledger_transactions(user_id, created_at DESC);

CREATE INDEX idx_ledger_type 
ON ledger_transactions(transaction_type);

CREATE INDEX idx_ledger_reference 
ON ledger_transactions(reference_id);

-- ============================================================
-- AUDIT LOGS
-- ============================================================

CREATE INDEX idx_audit_actor_created 
ON audit_logs(actor_id, created_at DESC);

CREATE INDEX idx_audit_target_created 
ON audit_logs(target_id, created_at DESC);

CREATE INDEX idx_audit_action 
ON audit_logs(action);

-- ============================================================
-- NOTIFICATIONS
-- ============================================================

CREATE INDEX idx_notifications_user_unread 
ON notifications(user_id, is_read, created_at DESC);

-- ============================================================
-- END OF INDEXES
-- ============================================================
