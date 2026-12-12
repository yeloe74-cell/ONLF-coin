-- ============================================================
-- Migration: 006_streak_expand.sql
-- Purpose : Expand streak state + immutable history/event log
-- Database: Cloudflare D1 / SQLite
-- Level   : Production-Grade
-- ============================================================
--
-- CORE RULES
--   1. Server time is authoritative.
--   2. Client timestamps are never trusted.
--   3. One check-in per user per UTC calendar day.
--   4. One request per user + idempotency key.
--   5. Check-in history is append-only.
--   6. Event history is append-only.
--   7. State writes use optimistic concurrency via version.
--   8. Reward accounting is NOT performed here.
-- ============================================================


-- ============================================================
-- 1. EXPAND STREAKS TABLE
-- NOTE: total_shares already exists in 001_init.sql
-- ============================================================

ALTER TABLE streaks ADD COLUMN next_eligible_at TEXT;
ALTER TABLE streaks ADD COLUMN total_check_ins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE streaks ADD COLUMN current_week_start TEXT;
ALTER TABLE streaks ADD COLUMN current_share_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE streaks ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE streaks ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE streaks ADD COLUMN created_at TEXT;


-- ============================================================
-- 2. BACKFILL EXISTING STREAK ROWS
-- ============================================================

UPDATE streaks
SET created_at = updated_at
WHERE created_at IS NULL
  AND updated_at IS NOT NULL;

UPDATE streaks
SET created_at = datetime('now')
WHERE created_at IS NULL;


-- ============================================================
-- 3. STREAK STATE INDEXES
-- ============================================================

CREATE INDEX idx_streaks_next_eligible ON streaks(next_eligible_at);
CREATE INDEX idx_streaks_paused ON streaks(is_paused);
CREATE INDEX idx_streaks_current_streak ON streaks(current_streak DESC);
CREATE INDEX idx_streaks_longest_streak ON streaks(longest_streak DESC);
CREATE INDEX idx_streaks_last_activity ON streaks(last_activity_date);
CREATE INDEX idx_streaks_week_start ON streaks(current_week_start);
CREATE INDEX idx_streaks_version ON streaks(version);


-- ============================================================
-- 4. IMMUTABLE CHECK-IN HISTORY
-- ============================================================

CREATE TABLE streak_check_ins (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    activity_date TEXT NOT NULL,
    check_in_at TEXT NOT NULL,
    streak_before INTEGER NOT NULL,
    streak_after INTEGER NOT NULL,
    idempotency_key TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),

    -- No CASCADE — protect history
    FOREIGN KEY (user_id) REFERENCES users(id),

    -- One check-in per user per UTC day
    UNIQUE (user_id, activity_date),

    -- Idempotency
    UNIQUE (user_id, idempotency_key),

    CHECK (
        length(activity_date) = 10
        AND substr(activity_date, 5, 1) = '-'
        AND substr(activity_date, 8, 1) = '-'
    ),
    CHECK (streak_before >= 0),
    CHECK (streak_after >= 0)
);


CREATE INDEX idx_streak_checkins_user ON streak_check_ins(user_id);
CREATE INDEX idx_streak_checkins_user_date ON streak_check_ins(user_id, activity_date DESC);
CREATE INDEX idx_streak_checkins_user_time ON streak_check_ins(user_id, check_in_at DESC);
CREATE INDEX idx_streak_checkins_time ON streak_check_ins(check_in_at DESC);


-- Immutable protection
CREATE TRIGGER trg_streak_checkins_no_update
BEFORE UPDATE ON streak_check_ins
BEGIN
    SELECT RAISE(ABORT, 'streak_check_ins are immutable');
END;

CREATE TRIGGER trg_streak_checkins_no_delete
BEFORE DELETE ON streak_check_ins
BEGIN
    SELECT RAISE(ABORT, 'streak_check_ins are immutable');
END;


-- ============================================================
-- 5. IMMUTABLE EVENT LOG
-- ============================================================

CREATE TABLE streak_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    event_at TEXT NOT NULL,
    event_type TEXT NOT NULL,
    streak_value INTEGER NOT NULL,
    previous_streak_value INTEGER,
    idempotency_key TEXT,
    metadata TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),

    FOREIGN KEY (user_id) REFERENCES users(id),

    CHECK (
        event_type IN (
            'STARTED', 'CONTINUED', 'BROKEN',
            'RESET', 'MILESTONE', 'RECOVERY'
        )
    ),
    CHECK (streak_value >= 0),
    CHECK (previous_streak_value IS NULL OR previous_streak_value >= 0)
);


-- Partial unique index — NULL allowed, non-NULL unique
CREATE UNIQUE INDEX idx_streak_events_idem
    ON streak_events(user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;


CREATE INDEX idx_streak_events_user ON streak_events(user_id);
CREATE INDEX idx_streak_events_user_type ON streak_events(user_id, event_type);
CREATE INDEX idx_streak_events_user_time ON streak_events(user_id, event_at DESC);
CREATE INDEX idx_streak_events_time ON streak_events(event_at DESC);


-- Immutable protection
CREATE TRIGGER trg_streak_events_no_update
BEFORE UPDATE ON streak_events
BEGIN
    SELECT RAISE(ABORT, 'streak_events are immutable');
END;

CREATE TRIGGER trg_streak_events_no_delete
BEFORE DELETE ON streak_events
BEGIN
    SELECT RAISE(ABORT, 'streak_events are immutable');
END;


-- ============================================================
-- END
-- ============================================================
