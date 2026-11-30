"""Focused unit tests for outbound SpinSense customer ticket resolution notifications."""

from unittest.mock import MagicMock

import customer_notifications


def test_build_ticket_closed_email_uses_spinsense_palette_and_escapes_html():
    subject, plain, html = customer_notifications.build_ticket_closed_email(
        reference_code="RPT-AB12CD34",
        branch_name="Subang Jaya Test Branch",
        asset_name="Washer 01",
        action="resolve",
        resolution_reason="Cleaned inlet filter & <verified> spin cycle.",
        reporter_name="Aina",
        logo_src="https://spinsense.example/branding/icon-192x192.png",
    )

    assert "RPT-AB12CD34" in subject
    assert "Resolved" in subject
    assert "Hi Aina," in plain
    assert "#121318" in html
    assert "#14243a" in html
    assert "#38bdf8" in html
    assert "#68c9a3" in html
    assert "https://spinsense.example/branding/icon-192x192.png" in html
    assert "&lt;verified&gt;" in html
    assert "<verified>" not in html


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


def test_notify_phone_via_twilio_normalizes_malaysian_number(monkeypatch):
    monkeypatch.setenv("TWILIO_ACCOUNT_SID", "AC123")
    monkeypatch.setenv("TWILIO_AUTH_TOKEN", "secret")
    monkeypatch.setenv("TWILIO_FROM_NUMBER", "+15005550006")

    captured = {}

    def fake_post(url, auth=None, data=None, timeout=None):
        captured["url"] = url
        captured["auth"] = auth
        captured["data"] = data
        resp = MagicMock()
        resp.status_code = 201
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_post)

    sent = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-55555555",
        branch_name="Subang Jaya",
        asset_name="Washer 01",
        action="resolve",
        resolution_reason="Door latch reset.",
        reporter_name="Siti",
        contact_type="phone",
        contact_value="012-345 6789",
        contact_consent=True,
    )
    assert sent["status"] == "sent"
    assert sent["channel"] == "phone"
    assert captured["url"] == "https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json"
    assert captured["data"]["To"] == "+60123456789"
    assert "RPT-55555555" in captured["data"]["Body"]
