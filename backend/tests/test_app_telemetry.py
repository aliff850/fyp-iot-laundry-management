"""Regression tests ensuring FastAPI native OpenTelemetry stays disabled on ASGI requests."""

from fastapi.testclient import TestClient
from opentelemetry import _logs as otel_logs

import main


def test_app_disables_native_telemetry_wrapper():
    assert main.app._native_telemetry.enabled() is False


def test_asgi_requests_bypass_native_telemetry_even_with_custom_otel_provider(monkeypatch):
    monkeypatch.setenv("FASTAPI_OTEL_AUTO_CONFIGURE", "true")
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "https://otel.invalid")
    monkeypatch.setattr(main, "warm_db_pool", lambda: None)

    custom_provider = type("CustomLoggerProvider", (), {})()
    monkeypatch.setattr(otel_logs, "get_logger_provider", lambda: custom_provider)

    def _fail_get_logger(*_args, **_kwargs):
        raise TypeError(
            "get_logger() takes 1 positional argument but 3 positional arguments "
            "(and 1 keyword-only argument) were given"
        )

    monkeypatch.setattr(otel_logs, "get_logger", _fail_get_logger)

    assert main.app._native_telemetry.enabled() is False
    with TestClient(main.app) as client:
        response = client.get("/api/status")

    assert response.status_code == 200
    assert response.json()["status"] == "online"
