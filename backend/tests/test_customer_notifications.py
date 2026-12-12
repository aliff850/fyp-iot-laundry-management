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
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("BREVO_FROM_EMAIL", raising=False)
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


def test_email_templates_use_spinsense_theme_tokens_without_legacy_blue():
    _subj_t, _text_t, ticket_html = customer_notifications.build_ticket_closed_email(
        reference_code="RPT-55555555",
        branch_name="MSU Shah Alam",
        asset_name="Single washer 1",
        action="resolve",
        resolution_reason="Cleared drain trap.",
        reporter_name="Aina",
    )
    _subj_a, _text_a, alert_html = customer_notifications.build_operator_alert_email(
        title="LPG gas leak critical",
        branch_name="MSU Shah Alam",
        detail="Main Tank estimated 950 ppm",
        severity="negative",
        target_url="https://spinsense.app/branches/1/lpg",
        recipient_name="Aliff",
    )

    for html_doc in (ticket_html, alert_html):
        assert "#aa2a46" in html_doc
        assert "#d62d4c" in html_doc
        assert "#121318" in html_doc
        assert "#181a20" in html_doc
        assert "#22252e" in html_doc
        assert "#14243a" not in html_doc
        assert "#38bdf8" not in html_doc
        assert "#233f62" not in html_doc
        assert "#ef6268" not in html_doc
    assert "#ff8a80" in alert_html


def test_resend_403_surfaces_provider_reason_without_leaking_key(monkeypatch):
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.setenv("RESEND_API_KEY", "re_super_secret_key")

    def fake_post(_url, **_kwargs):
        resp = MagicMock()
        resp.status_code = 403
        resp.reason_phrase = "Forbidden"
        resp.json.return_value = {
            "statusCode": 403,
            "name": "validation_error",
            "message": "You can only send testing emails to your own email address.",
        }
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_post)

    res = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-66666666",
        branch_name="MSU Shah Alam",
        asset_name="Single washer 1",
        action="resolve",
        resolution_reason="Cleared.",
        reporter_name="Aina",
        contact_type="email",
        contact_value="customer@example.com",
        contact_consent=True,
    )
    assert res["status"] == "failed"
    assert "provider status 403:" in res["detail"]
    assert "own email address" in res["detail"]
    assert "re_super_secret_key" not in res["detail"]


def test_notify_email_via_brevo_https_api_and_missing_sender_guard(monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-test-secret")
    monkeypatch.delenv("BREVO_FROM_EMAIL", raising=False)

    missing_sender = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-77777777",
        branch_name="MSU Shah Alam",
        asset_name="Dryer 01",
        action="resolve",
        resolution_reason="Replaced belt.",
        reporter_name="Hafiz",
        contact_type="email",
        contact_value="hafiz@example.com",
        contact_consent=True,
    )
    assert missing_sender["status"] == "skipped_not_configured"
    assert "BREVO_FROM_EMAIL" in missing_sender["detail"]

    monkeypatch.setenv("BREVO_FROM_EMAIL", "spinsense.demo@gmail.com")
    monkeypatch.setenv("BREVO_FROM_NAME", "SpinSense Support")
    captured = {}

    def fake_post(url, headers=None, json=None, timeout=None):
        captured["url"] = url
        captured["headers"] = headers
        captured["json"] = json
        resp = MagicMock()
        resp.status_code = 201
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_post)

    sent = customer_notifications.notify_customer_ticket_closed(
        reference_code="RPT-88888888",
        branch_name="MSU Shah Alam",
        asset_name="Dryer 01",
        action="resolve",
        resolution_reason="Replaced belt.",
        reporter_name="Hafiz",
        contact_type="email",
        contact_value="customer@example.com",
        contact_consent=True,
    )
    assert sent["status"] == "sent"
    assert sent["detail"] == "Resolution email sent to customer via Brevo."
    assert captured["url"] == "https://api.brevo.com/v3/smtp/email"
    assert captured["headers"]["api-key"] == "xkeysib-test-secret"
    assert captured["json"]["sender"] == {
        "name": "SpinSense Support",
        "email": "spinsense.demo@gmail.com",
    }
    assert captured["json"]["to"] == [{"email": "customer@example.com"}]
    assert "SpinSense" in captured["json"]["htmlContent"]
    assert captured["json"]["textContent"]

    # Non-2xx Brevo error surfaces safe message without leaking key
    def fake_err(_url, **_kwargs):
        resp = MagicMock()
        resp.status_code = 400
        resp.reason_phrase = "Bad Request"
        resp.json.return_value = {"message": "sender is not valid"}
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_err)
    failed = customer_notifications.send_transactional_email(
        to_email="customer@example.com",
        subject="Test",
        plain_text="Hello",
        html_body="<p>Hello</p>",
    )
    assert failed["status"] == "failed"
    assert "provider status 400: sender is not valid" in failed["detail"]
    assert "xkeysib-test-secret" not in failed["detail"]


def test_build_scheduled_report_email_uses_spinsense_dark_theme():
    subject, plain_text, html_doc = customer_notifications.build_scheduled_report_email(
        organization_name="SpinSense Laundry",
        period_label="Last 14 Days",
        interval_days=14,
        health_score=92,
        health_tier_label="Strong Operational Health",
        recipient_name="Aliff",
        target_url="https://spinsense.vercel.app/branches",
    )

    assert "SpinSense Laundry" in subject
    assert "Last 14 Days" in subject
    assert "92% (Strong Operational Health)" in plain_text
    assert "#121318" in html_doc
    assert "#181a20" in html_doc
    assert "#aa2a46" in html_doc
    assert "Open SpinSense" in html_doc
    assert "https://spinsense.vercel.app/branches" in html_doc
    for legacy_blue in ("#0f172a", "#1e293b", "#0284c7", "#38bdf8", "#0369a1"):
        assert legacy_blue not in html_doc


def test_send_transactional_email_attaches_pdf_via_brevo_and_resend(monkeypatch):
    import base64

    pdf_bytes = b"%PDF-1.4\n%SpinSense-Test\n%%EOF"
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-test")
    monkeypatch.setenv("BREVO_FROM_EMAIL", "spinsense.demo@gmail.com")

    brevo_payload = {}

    def fake_brevo(_url, headers=None, json=None, timeout=None):
        brevo_payload["json"] = json
        resp = MagicMock()
        resp.status_code = 201
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_brevo)
    res_brevo = customer_notifications.send_transactional_email(
        to_email="owner@spinsense.app",
        subject="Report",
        plain_text="Attached",
        html_body="<p>Attached</p>",
        attachments=[
            {
                "filename": "report.pdf",
                "content_bytes": pdf_bytes,
                "content_type": "application/pdf",
            }
        ],
    )
    assert res_brevo["status"] == "sent"
    assert brevo_payload["json"]["attachment"] == [
        {
            "name": "report.pdf",
            "content": base64.b64encode(pdf_bytes).decode("ascii"),
        }
    ]

    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.setenv("RESEND_API_KEY", "re_test_key")
    resend_payload = {}

    def fake_resend(_url, headers=None, json=None, timeout=None):
        resend_payload["json"] = json
        resp = MagicMock()
        resp.status_code = 200
        return resp

    monkeypatch.setattr(customer_notifications.httpx, "post", fake_resend)
    res_resend = customer_notifications.send_transactional_email(
        to_email="owner@spinsense.app",
        subject="Report",
        plain_text="Attached",
        html_body="<p>Attached</p>",
        attachments=[
            {
                "filename": "report.pdf",
                "content_bytes": pdf_bytes,
                "content_type": "application/pdf",
            }
        ],
    )
    assert res_resend["status"] == "sent"
    assert resend_payload["json"]["attachments"] == [
        {
            "filename": "report.pdf",
            "content": base64.b64encode(pdf_bytes).decode("ascii"),
        }
    ]
