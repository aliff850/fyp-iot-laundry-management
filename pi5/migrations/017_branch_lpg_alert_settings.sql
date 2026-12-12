-- Additive MariaDB migration storing branch-wide LPG warning alert thresholds
-- directly on gateway_configuration (zero new tables) and removing per-node
-- low_lpg_* columns added in 016 from lpg_node_config.
-- Run on Pi 5: mysql -u edge_user -p edge_iot < pi5/migrations/017_branch_lpg_alert_settings.sql

USE edge_iot;

ALTER TABLE gateway_configuration
    ADD COLUMN IF NOT EXISTS lpg_gas_warn_ppm DECIMAL(9,1) NOT NULL DEFAULT 20.0,
    ADD COLUMN IF NOT EXISTS lpg_gas_crit_ppm DECIMAL(9,1) NOT NULL DEFAULT 80.0,
    ADD COLUMN IF NOT EXISTS lpg_low_warn_kg DECIMAL(6,2) NULL,
    ADD COLUMN IF NOT EXISTS lpg_low_crit_kg DECIMAL(6,2) NULL;

UPDATE gateway_configuration g
JOIN (
    SELECT gateway_id,
           MAX(gas_warn_ppm) AS gas_warn_ppm,
           MAX(gas_crit_ppm) AS gas_crit_ppm,
           MAX(low_lpg_warn_kg) AS low_lpg_warn_kg,
           MAX(low_lpg_crit_kg) AS low_lpg_crit_kg
    FROM lpg_node_config
    WHERE low_lpg_warn_kg IS NOT NULL OR low_lpg_crit_kg IS NOT NULL
    GROUP BY gateway_id
) c ON c.gateway_id = g.gateway_id
SET g.lpg_gas_warn_ppm = COALESCE(c.gas_warn_ppm, g.lpg_gas_warn_ppm),
    g.lpg_gas_crit_ppm = COALESCE(c.gas_crit_ppm, g.lpg_gas_crit_ppm),
    g.lpg_low_warn_kg = c.low_lpg_warn_kg,
    g.lpg_low_crit_kg = c.low_lpg_crit_kg;

ALTER TABLE lpg_node_config
    DROP COLUMN IF EXISTS low_lpg_warn_kg,
    DROP COLUMN IF EXISTS low_lpg_crit_kg;
