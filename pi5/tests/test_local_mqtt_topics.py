"""Unit tests for branch-agnostic local/devices/<source_id>/... MQTT topic parsing."""

import sys
from pathlib import Path

PI5_ROOT = Path(__file__).resolve().parent.parent
if str(PI5_ROOT) not in sys.path:
    sys.path.insert(0, str(PI5_ROOT))

import ingestion_worker


def test_parse_device_topic_accepts_local_and_legacy_namespaces():
    worker = ingestion_worker.EdgeIngestionWorker.__new__(ingestion_worker.EdgeIngestionWorker)
    worker.branch_id = "dbf2290f-9cc3-4c9b-85fc-b9496f0840f6"

    # Branch-agnostic local/devices/<source_id>/<kind>
    assert worker.parse_device_topic("local/devices/esp32-lpg-01/telemetry", "telemetry") == "esp32-lpg-01"
    assert worker.parse_device_topic("local/devices/washer-sim-01/presence", "presence") == "washer-sim-01"
    assert worker.parse_device_topic("local/devices/washer-sim-01/cycle-events", "cycle-events") == "washer-sim-01"
    assert worker.parse_topic_device("local/devices/esp32-lpg-01/telemetry") == "esp32-lpg-01"

    # Legacy branches/<branch_id>/devices/<source_id>/<kind>
    assert (
        worker.parse_device_topic(
            "branches/dbf2290f-9cc3-4c9b-85fc-b9496f0840f6/devices/esp32-lpg-01/telemetry",
            "telemetry",
        )
        == "esp32-lpg-01"
    )

    # Wrong branch or wrong kind rejected
    assert (
        worker.parse_device_topic(
            "branches/00000000-0000-0000-0000-000000000000/devices/esp32-lpg-01/telemetry",
            "telemetry",
        )
        is None
    )
    assert worker.parse_device_topic("local/devices/esp32-lpg-01/presence", "telemetry") is None
