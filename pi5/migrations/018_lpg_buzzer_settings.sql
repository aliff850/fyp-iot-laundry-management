-- Additive MariaDB migration storing per-node ESP32 passive buzzer configuration
-- on lpg_node_config (matching Supabase migration 028_lpg_buzzer_settings.sql).
-- Run on Pi 5: mysql -u edge_user -p edge_iot < pi5/migrations/018_lpg_buzzer_settings.sql

USE edge_iot;

ALTER TABLE lpg_node_config
    ADD COLUMN IF NOT EXISTS buzzer_enabled TINYINT(1) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS buzzer_match_branch TINYINT(1) NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS buzzer_warn_ppm DECIMAL(9,1) NULL,
    ADD COLUMN IF NOT EXISTS buzzer_crit_ppm DECIMAL(9,1) NULL,
    ADD COLUMN IF NOT EXISTS buzzer_warn_v DECIMAL(4,2) NULL,
    ADD COLUMN IF NOT EXISTS buzzer_alarm_v DECIMAL(4,2) NULL;
