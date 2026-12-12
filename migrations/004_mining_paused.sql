-- Add is_paused to mining_states for fraud/admin pause
ALTER TABLE mining_states ADD COLUMN is_paused INTEGER NOT NULL DEFAULT 0;
