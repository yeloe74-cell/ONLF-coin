-- ============================================================
-- Migration: 005_device_fraud.sql
-- Purpose : Device tracking + referral fraud evidence
-- Database: Cloudflare D1 / SQLite
--
-- IMPORTANT
--   - Device data is SIGNAL/EVIDENCE only.
--   - A device match MUST NOT automatically revoke a referral.
--   - Real users may legitimately share devices/IPs.
--   - Final fraud/revoke decisions belong to the service layer.
-- ============================================================

-- ============================================================
-- 1. USER DEVICE TRACKING
-- ============================================================

ALTER TABLE users ADD COLUMN device_id TEXT;
ALTER TABLE users ADD COLUMN device_history TEXT;
ALTER TABLE users ADD COLUMN last_device_at TEXT;

CREATE INDEX idx_users_device_id ON users(device_id);

-- ============================================================
-- 2. REFERRAL FRAUD EVIDENCE
-- ============================================================

ALTER TABLE referrals ADD COLUMN ads_completed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE referrals ADD COLUMN device_signal TEXT NOT NULL DEFAULT 'clean';
ALTER TABLE referrals ADD COLUMN device_match INTEGER NOT NULL DEFAULT 0;
ALTER TABLE referrals ADD COLUMN ip_match INTEGER NOT NULL DEFAULT 0;
ALTER TABLE referrals ADD COLUMN revoked_at TEXT;
ALTER TABLE referrals ADD COLUMN revoke_reason TEXT;
ALTER TABLE referrals ADD COLUMN updated_at TEXT;

-- ============================================================
-- 3. FRAUD-RELATED INDEXES
-- ============================================================

CREATE INDEX idx_referrals_device_signal ON referrals(device_signal);
CREATE INDEX idx_referrals_ads_completed ON referrals(ads_completed);
CREATE INDEX idx_referrals_revoked_at ON referrals(revoked_at);
CREATE INDEX idx_referrals_device_match ON referrals(device_match);
CREATE INDEX idx_referrals_ip_match ON referrals(ip_match);

-- ============================================================
-- END OF MIGRATION
-- ============================================================
