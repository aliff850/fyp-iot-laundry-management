-- MariaDB Additive Migration for Pi-First Local Device Commissioning
-- Safe to apply on live paired gateways (backfills existing synced devices).

USE edge_iot;

-- 1. Allow local-first devices before cloud pairing and track sync origin/state
ALTER TABLE device_registry
    MODIFY COLUMN cloud_device_id VARCHAR(36) NULL,
    ADD COLUMN IF NOT EXISTS approval_origin VARCHAR(24) NOT NULL DEFAULT 'local_pi' AFTER config_revision,
    ADD COLUMN IF NOT EXISTS cloud_sync_state VARCHAR(24) NOT NULL DEFAULT 'pending_sync' AFTER approval_origin,
    ADD COLUMN IF NOT EXISTS local_approved_at TIMESTAMP NULL AFTER cloud_sync_state,
    ADD COLUMN IF NOT EXISTS local_approved_by VARCHAR(64) NULL AFTER local_approved_at;

ALTER TABLE device_registry
    ADD INDEX IF NOT EXISTS idx_registry_gateway_sync (gateway_id, cloud_sync_state);

-- Backfill already-cloud-synced devices on live paired gateways so they never flip to pending_sync
UPDATE device_registry
SET approval_origin = 'cloud',
    cloud_sync_state = 'synced'
WHERE cloud_device_id IS NOT NULL
  AND cloud_device_id <> '';

-- 2. Track local discovery decisions ('pending' | 'approved' | 'dismissed') to prevent re-discovery spam
ALTER TABLE device_discoveries
    ADD COLUMN IF NOT EXISTS decision VARCHAR(24) NOT NULL DEFAULT 'pending' AFTER rejection_reason;

ALTER TABLE device_discoveries
    ADD INDEX IF NOT EXISTS idx_discovery_gateway_decision (gateway_id, decision, last_seen_at);

-- 3. Isolate pre-pairing bench machine cycles so they stay local-only and never upload to a future branch
ALTER TABLE machine_cycles
    ADD COLUMN IF NOT EXISTS cloud_eligible TINYINT(1) NOT NULL DEFAULT 1 AFTER cloud_acknowledged_at;

ALTER TABLE machine_cycles
    ADD INDEX IF NOT EXISTS idx_cycles_cloud_eligible (gateway_id, cloud_eligible, cloud_acknowledged_at);
