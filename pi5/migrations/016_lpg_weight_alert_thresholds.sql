-- Additive MariaDB migration for Pi 5 per-node low LPG weight warning & critical thresholds (kg).
-- Run on Pi 5: mysql -u edge_user -p edge_iot < pi5/migrations/016_lpg_weight_alert_thresholds.sql

USE edge_iot;

ALTER TABLE lpg_node_config
    ADD COLUMN IF NOT EXISTS low_lpg_warn_kg DECIMAL(6,2) NULL AFTER gas_crit_ppm,
    ADD COLUMN IF NOT EXISTS low_lpg_crit_kg DECIMAL(6,2) NULL AFTER low_lpg_warn_kg;
