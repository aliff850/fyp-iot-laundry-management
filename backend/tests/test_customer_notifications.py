"""Focused unit tests for outbound SpinSense customer ticket resolution notifications."""

from unittest.mock import MagicMock

import customer_notifications


def test_notify_skips_anonymous_or_unconsented_reports(monkeypatch):
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")

    no_contact = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-11111111",
        branch_name="Branch A",
        asset_name="Washer 01",
        action="resolve",
        resolution_reason="Fixed.",
        reporter_name=None,
        contact_type=None,
        contact_value=None,
        contact_consent=False,
    )
    assert no_contact["status"] == "skipped_no_contact"
    assert no_contact["attempted"] is False

    no_consent = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-22222222",
        branch_name="Branch A",
        asset_name="Washer 01",
        action="resolve",
        resolution_reason="Fixed.",
        reporter_name="Ali",
        contact_type="email",
        contact_value="ali@example.com",
        contact_consent=False,
    )
    assert no_consent["status"] == "skipped_no_consent"
    assert no_consent["attempted"] is False


def test_notify_email_via_resend_and_graceful_unconfigured(monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)

    unconfigured = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-33333333",
        branch_name="Branch A",
        asset_name="Washer 01",
        action="resolve",
        resolution_reason="Fixed.",
        reporter_name="Ali",
        contact_type="email",
        contact_value="ali@example.com",
        contact_consent=True,
    )
    assert unconfigured["status"] == "skipped_not_configured"
    assert unconfigured["channel"] == "email"

    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    monkeypatch.setenv("RESEND_FROM_EMAIL", "SpinSense <support@spinsense.test>")
    captured = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["json"] = json
        resp = MagicMock()
        resp.status_code = 200
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_post)

    sent = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-44444444",
        branch_name="Subang Jaya",
        asset_name="Dryer 02",
        action="resolve",
        resolution_reason="Replaced heating fuse.",
        reporter_name="Hafiz",
        contact_type="email",
        contact_value="hafiz@example.com",
        contact_consent=True,
    )
    assert sent["status"] == "sent"
    assert sent["attempted"] is True
    assert captured["url"] == "https://api.resend.com/emails"
    assert captured["json"]["to"] == ["hafiz@example.com"]
    assert captured["json"]["from"] == "SpinSense <support@spinsense.test>"
    assert "SpinSense" in captured["json"]["html"]
