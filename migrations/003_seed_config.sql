-- ============================================================
-- OLNY Mining System - V1 Seed Config
-- File: migrations/003_seed_config.sql
-- ============================================================

-- ============================================================
-- 1. MINING CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('MINING_CLAIM_INTERVAL_HOURS', '4', 'integer', 'Mining claim interval in hours'),
('MINING_BASE_REWARD', '4', 'integer', 'Base reward per mining claim'),
('MINING_MAX_HZ', '5000', 'integer', 'Maximum Hz rate'),
('MINING_CLAIM_POWER_COST', '10', 'integer', 'Power per mining claim');

-- ============================================================
-- 2. HZ RATE TIERS
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('HZ_TIER_1_MAX', '50', 'integer', 'Tier 1 max Hz'),
('HZ_TIER_1_RATE', '0.40', 'float', 'Tier 1 rate'),
('HZ_TIER_2_MAX', '100', 'integer', 'Tier 2 max Hz'),
('HZ_TIER_2_RATE', '0.30', 'float', 'Tier 2 rate'),
('HZ_TIER_3_MAX', '1000', 'integer', 'Tier 3 max Hz'),
('HZ_TIER_3_RATE', '0.25', 'float', 'Tier 3 rate'),
('HZ_TIER_4_MAX', '5000', 'integer', 'Tier 4 max Hz'),
('HZ_TIER_4_RATE', '0.10', 'float', 'Tier 4 rate');

-- ============================================================
-- 3. POWER CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('POWER_MAX', '100', 'integer', 'Maximum power level'),
('POWER_INITIAL', '100', 'integer', 'Initial power'),
('POWER_AD_REWARD', '10', 'integer', 'Power per ad'),
('POWER_AD_COOLDOWN_HOURS', '2', 'integer', 'Ad cooldown hours'),
('POWER_AD_DURATION_SECONDS', '45', 'integer', 'Ad duration seconds');

-- ============================================================
-- 4. REFERRAL CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('REFERRAL_VALID_DAYS', '3', 'integer', 'Active days required'),
('REFERRAL_TIER_1_MAX', '10', 'integer', 'Tier 1 max'),
('REFERRAL_TIER_1_COIN', '50', 'integer', 'Tier 1 coin'),
('REFERRAL_TIER_1_HZ', '10', 'integer', 'Tier 1 Hz'),
('REFERRAL_TIER_2_MAX', '100', 'integer', 'Tier 2 max'),
('REFERRAL_TIER_2_COIN', '30', 'integer', 'Tier 2 coin'),
('REFERRAL_TIER_2_HZ', '7.5', 'float', 'Tier 2 Hz'),
('REFERRAL_TIER_3_COIN', '20', 'integer', 'Tier 3 coin'),
('REFERRAL_TIER_3_HZ', '5', 'integer', 'Tier 3 Hz');

-- ============================================================
-- 5. STREAK CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('STREAK_SHARE_7_DAYS', '1', 'integer', 'Shares 7 days'),
('STREAK_SHARE_14_DAYS', '2', 'integer', 'Shares 14 days'),
('STREAK_SHARE_21_DAYS', '3', 'integer', 'Shares 21 days'),
('STREAK_SHARE_30_DAYS', '4', 'integer', 'Shares 30 days'),
('STREAK_SHARE_CAP', '4', 'integer', 'Max shares'),
('STREAK_ACTIVE_MIN_DAYS', '7', 'integer', 'Active min days');

-- ============================================================
-- 6. DRAW CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('DRAW_WEEKLY_WINNERS', '100', 'integer', 'Weekly winners'),
('DRAW_POOL_PERCENT', '50', 'integer', 'Draw pool %'),
('ACTIVE_POOL_PERCENT', '50', 'integer', 'Active pool %'),
('DRAW_TIMEZONE_UTC_HOUR', '13', 'integer', 'Draw UTC hour'),
('DRAW_TIMEZONE_UTC_MINUTE', '30', 'integer', 'Draw UTC minute'),
('ANNOUNCEMENT_UTC_HOUR', '13', 'integer', 'Announcement UTC hour'),
('ANNOUNCEMENT_UTC_MINUTE', '0', 'integer', 'Announcement minute');

-- ============================================================
-- 7. GIVEAWAY CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('GIVEAWAY_TOKEN_PER_AD', '1', 'integer', 'Tokens per ad'),
('GIVEAWAY_DAILY_LIMIT', '50', 'integer', 'Daily token limit'),
('GIVEAWAY_WEEKLY_LIMIT', '350', 'integer', 'Weekly token limit'),
('GIVEAWAY_NUMBER_RANGE', '100000', 'integer', 'Number range');

-- ============================================================
-- 8. BAN / FRAUD CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('BAN_TIER_1_MIN_COIN', '1000', 'integer', 'Tier 1 min coin'),
('BAN_TIER_1_RECOVERY_FEE_PERCENT', '10', 'integer', 'Recovery fee %'),
('RISK_SCORE_MONITOR_THRESHOLD', '60', 'integer', 'Monitor threshold'),
('RISK_SCORE_REDUCE_THRESHOLD', '75', 'integer', 'Reduce threshold'),
('RISK_SCORE_FREEZE_THRESHOLD', '90', 'integer', 'Freeze threshold'),
('RISK_SCORE_BAN_THRESHOLD', '95', 'integer', 'Ban threshold');

-- ============================================================
-- 9. POOL CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('POOL_WEEKLY_PERCENT', '70', 'integer', 'Weekly pool %'),
('POOL_MONTHLY_PERCENT', '30', 'integer', 'Monthly pool %'),
('POOL_WEEKLY_ACTIVE_PERCENT', '50', 'integer', 'Active %'),
('POOL_WEEKLY_DRAW_PERCENT', '50', 'integer', 'Draw %');

-- ============================================================
-- 10. PLATFORM CONFIG
-- ============================================================
INSERT INTO system_config (key, value, data_type, description) VALUES
('PLATFORM_NAME', 'OLNY', 'string', 'Platform name'),
('PLATFORM_VERSION', '1.0.0', 'string', 'Platform version'),
('PLATFORM_MIN_WITHDRAWAL', '1000', 'integer', 'Min withdrawal'),
('PLATFORM_WITHDRAWAL_FEE_PERCENT', '2', 'integer', 'Withdrawal fee'),
('PLATFORM_MAINTENANCE_MODE', 'false', 'boolean', 'Maintenance mode');

-- ============================================================
-- 11. FEATURE FLAGS
-- ============================================================
INSERT INTO feature_flags (key, enabled, description) VALUES
('MINING_ENABLED', 1, 'Mining enabled'),
('TASKS_ENABLED', 1, 'Tasks enabled'),
('REFERRAL_ENABLED', 1, 'Referral enabled'),
('STREAK_ENABLED', 1, 'Streak enabled'),
('DRAW_ENABLED', 1, 'Draw enabled'),
('GIVEAWAY_ENABLED', 1, 'Giveaway enabled'),
('ADS_ENABLED', 1, 'Ads enabled'),
('P2P_ENABLED', 0, 'P2P (V2)'),
('TON_CHAIN_ENABLED', 0, 'TON chain (V2)'),
('EXCHANGE_ENABLED', 0, 'Exchange (V2)'),
('KYC_ENABLED', 0, 'KYC (V2)'),
('AI_AGENT_ENABLED', 0, 'AI agent (V2)');

-- ============================================================
-- 12. EMERGENCY CONTROLS
-- ============================================================
INSERT INTO emergency_controls (key, paused, reason) VALUES
('MINING_PAUSED', 0, 'Running normally'),
('REFERRAL_PAUSED', 0, 'Running normally'),
('TASKS_PAUSED', 0, 'Running normally'),
('DRAW_PAUSED', 0, 'Running normally'),
('REWARD_PAUSED', 0, 'Running normally');

-- ============================================================
-- 13. DEFAULT TASKS
-- ============================================================
INSERT INTO tasks (id, title, description, category, reward_type, reward_coin, reward_hz, cooldown_hours, is_repeatable) VALUES
('task_001', 'Join Telegram Channel', 'Join our official channel', 'telegram', 'coin', 20, 0, NULL, 0),
('task_002', 'Join Telegram Group', 'Join our community group', 'telegram', 'coin', 20, 0, NULL, 0),
('task_003', 'Follow on X', 'Follow our X account', 'social', 'hz', 0, 5, NULL, 0),
('task_004', 'Subscribe YouTube', 'Subscribe YouTube channel', 'social', 'coin', 30, 0, NULL, 0),
('task_005', 'Daily Check-in', 'Check in once per day', 'community', 'coin', 10, 0, 24, 1);

-- ============================================================
-- END OF SEED CONFIG
-- ============================================================
