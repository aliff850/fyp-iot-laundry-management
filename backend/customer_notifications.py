"""Outbound customer email (Resend / SMTP) and SMS (Twilio) notifications for closed support tickets."""

from email.message import EmailMessage
from html import escape as html_escape
import logging
import os
from pathlib import Path
import re
import smtplib
import ssl
from typing import Any

import httpx

logger = logging.getLogger(__name__)

_LOCAL_LOGO_PATH = (
    Path(__file__).resolve().parent.parent
    / "frontend-web"
    / "public"
    / "branding"
    / "icon-192x192.png"
)


def _normalize_phone_e164(raw: str) -> str:
    """Normalize local Malaysian phone numbers (01...) to E.164 (+601...) while keeping explicit + numbers."""
    cleaned = re.sub(r"[\s\-()]+", "", (raw or "").strip())
    if not cleaned:
        return ""
    if cleaned.startswith("+"):
        return cleaned
    if cleaned.startswith("00"):
        return f"+{cleaned[2:]}"
    if cleaned.startswith("0") and len(cleaned) >= 9:
        return f"+60{cleaned[1:]}"
    if cleaned.startswith("60") and len(cleaned) >= 10:
        return f"+{cleaned}"
    return cleaned


def _resolve_email_logo_url() -> str | None:
    explicit = os.getenv("SPINSENSE_EMAIL_LOGO_URL", "").strip()
    if explicit.startswith("https://") or explicit.startswith("http://"):
        return explicit
    site_url = (
        os.getenv("FRONTEND_SITE_URL", "").strip()
        or os.getenv("NEXT_PUBLIC_SITE_URL", "").strip()
    ).rstrip("/")
    if site_url.startswith("https://") or site_url.startswith("http://"):
        return f"{site_url}/branding/icon-192x192.png"
    return None


def build_ticket_closed_email(
    *,
    reference_code: str,
    branch_name: str,
    asset_name: str,
    action: str,
    resolution_reason: str,
    reporter_name: str | None = None,
    logo_src: str | None = None,
) -> tuple[str, str, str]:
    """Return (subject, plain_text, html_body) formatted in the SpinSense dark interface theme."""
    is_resolved = action == "resolve"
    status_label = "Resolved" if is_resolved else "Closed"
    status_bg = "rgba(104, 201, 163, 0.14)" if is_resolved else "rgba(179, 183, 194, 0.14)"
    status_border = "#68c9a3" if is_resolved else "#8b90a0"
    status_color = "#68c9a3" if is_resolved else "#b3b7c2"

    ref = (reference_code or "Support Ticket").strip()
    branch = (branch_name or "SpinSense Laundromat").strip()
    asset = (asset_name or "Machine").strip()
    reason = (resolution_reason or "Your report has been reviewed by our team.").strip()
    greeting = f"Hi {reporter_name.strip()}," if reporter_name and reporter_name.strip() else "Hello,"

    subject = f"SpinSense Update ({ref}) — {status_label}"

    plain_text = (
        f"{greeting}\n\n"
        f"Your SpinSense support report has been marked as {status_label}.\n\n"
        f"Ticket Reference: {ref}\n"
        f"Branch: {branch}\n"
        f"Machine: {asset}\n"
        f"Status: {status_label}\n\n"
        f"Update from our team:\n{reason}\n\n"
        f"Thank you for helping us keep {branch} running smoothly.\n"
        f"— SpinSense Support"
    )

    if logo_src:
        logo_cell = (
            f'<td width="44" valign="middle" style="padding-right:12px;">'
            f'<img src="{html_escape(logo_src, quote=True)}" width="36" height="36" alt="SpinSense" '
            f'style="display:block;border-radius:8px;border:1px solid #2a2e39;" />'
            f"</td>"
        )
    else:
        logo_cell = (
            '<td width="44" valign="middle" style="padding-right:12px;">'
            '<div style="width:36px;height:36px;line-height:36px;text-align:center;'
            'border-radius:8px;background-color:#233f62;border:1px solid #38bdf8;'
            'color:#38bdf8;font-weight:800;font-size:16px;'
            "font-family:'Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;\">S</div>"
            "</td>"
        )

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html_escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#121318;color:#f2f3f5;font-family:'Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#121318;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#181a20;border:1px solid #2a2e39;border-radius:12px;overflow:hidden;">
          <!-- SpinSense Navy Header -->
          <tr>
            <td style="background-color:#14243a;border-bottom:1px solid #2a2e39;padding:20px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  {logo_cell}
                  <td valign="middle">
                    <div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#f2f3f5;line-height:1.2;">
                      Spin<span style="color:#38bdf8;">Sense</span>
                    </div>
                    <div style="font-size:12px;color:#b3b7c2;margin-top:2px;">
                      Customer Support Update
                    </div>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:{status_bg};border:1px solid {status_border};color:{status_color};font-size:12px;font-weight:700;">
                      {html_escape(status_label)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>

          <!-- Main Content -->
          <tr>
            <td style="padding:24px;">
              <p style="margin:0 0 12px 0;font-size:15px;font-weight:600;color:#f2f3f5;">
                {html_escape(greeting)}
              </p>
              <p style="margin:0 0 20px 0;font-size:14px;line-height:1.6;color:#b3b7c2;">
                Your support ticket has been updated and marked as <strong style="color:#f2f3f5;">{html_escape(status_label)}</strong>.
              </p>

              <!-- Ticket Metadata Well -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#22252e;border:1px solid #2a2e39;border-radius:8px;margin-bottom:20px;">
                <tr>
                  <td style="padding:14px 16px;border-bottom:1px solid #2a2e39;">
                    <div style="font-size:11px;color:#9297a6;text-transform:uppercase;letter-spacing:0.04em;">Ticket Reference</div>
                    <div style="font-size:14px;font-weight:700;color:#38bdf8;margin-top:2px;">{html_escape(ref)}</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;border-bottom:1px solid #2a2e39;">
                    <div style="font-size:11px;color:#9297a6;text-transform:uppercase;letter-spacing:0.04em;">Branch</div>
                    <div style="font-size:14px;font-weight:600;color:#f2f3f5;margin-top:2px;">{html_escape(branch)}</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:11px;color:#9297a6;text-transform:uppercase;letter-spacing:0.04em;">Machine</div>
                    <div style="font-size:14px;font-weight:600;color:#f2f3f5;margin-top:2px;">{html_escape(asset)}</div>
                  </td>
                </tr>
              </table>

              <!-- Operator Resolution Message -->
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#14243a;border-left:3px solid #38bdf8;border-radius:6px;margin-bottom:20px;">
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:12px;font-weight:700;color:#38bdf8;margin-bottom:6px;">
                      Update from our team
                    </div>
                    <div style="font-size:14px;line-height:1.6;color:#f2f3f5;white-space:pre-line;">{html_escape(reason)}</div>
                  </td>
                </tr>
              </table>

              <p style="margin:0;font-size:13px;line-height:1.6;color:#9297a6;">
                Thank you for helping us keep {html_escape(branch)} running smoothly.
              </p>
            </td>
          </tr>

          <!-- Footer -->
          <tr>
            <td style="background-color:#121318;border-top:1px solid #222630;padding:14px 24px;text-align:center;">
              <div style="font-size:11px;color:#9297a6;">
                Sent by <strong style="color:#b3b7c2;">SpinSense</strong> Smart Laundry Operations
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, plain_text, html_body


def build_operator_alert_email(
    *,
    title: str,
    branch_name: str,
    detail: str,
    severity: str,
    target_url: str | None = None,
    recipient_name: str | None = None,
    logo_src: str | None = None,
) -> tuple[str, str, str]:
    """Return (subject, plain_text, html_body) for an operator alert fallback email."""
    sev = (severity or "warning").strip().lower()
    is_crit = sev == "negative"
    is_pos = sev == "positive"
    status_label = "Critical Alert" if is_crit else ("Restored" if is_pos else "Maintenance / Warning")
    status_bg = (
        "rgba(239, 98, 104, 0.14)"
        if is_crit
        else ("rgba(104, 201, 163, 0.14)" if is_pos else "rgba(221, 172, 92, 0.14)")
    )
    status_border = "#ef6268" if is_crit else ("#68c9a3" if is_pos else "#ddac5c")
    status_color = status_border

    clean_title = (title or "SpinSense Alert").strip()
    branch = (branch_name or "SpinSense Branch").strip()
    body_detail = (detail or clean_title).strip()
    greeting = f"Hi {recipient_name.strip()}," if recipient_name and recipient_name.strip() else "Hello,"
    subject = f"SpinSense: {clean_title} | {branch}"

    action_line = f"\nOpen in SpinSense: {target_url}\n" if target_url else "\n"
    plain_text = (
        f"{greeting}\n\n"
        f"{clean_title} ({branch})\n"
        f"Status: {status_label}\n\n"
        f"{body_detail}\n"
        f"{action_line}\n"
        f"You are receiving this email because Email Alert Fallback is enabled on your SpinSense account.\n"
        f"— SpinSense Operations"
    )

    if logo_src:
        logo_cell = (
            f'<td width="44" valign="middle" style="padding-right:12px;">'
            f'<img src="{html_escape(logo_src, quote=True)}" width="36" height="36" alt="SpinSense" '
            f'style="display:block;border-radius:8px;border:1px solid #2a2e39;" />'
            f"</td>"
        )
    else:
        logo_cell = (
            '<td width="44" valign="middle" style="padding-right:12px;">'
            '<div style="width:36px;height:36px;line-height:36px;text-align:center;'
            'border-radius:8px;background-color:#aa2a46;border:1px solid #ef6268;'
            'color:#ffffff;font-weight:800;font-size:16px;'
            "font-family:'Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;\">S</div>"
            "</td>"
        )

    cta_html = (
        f'<div style="margin-top:20px;">'
        f'<a href="{html_escape(target_url, quote=True)}" '
        f'style="display:inline-block;padding:10px 16px;border-radius:8px;background-color:#aa2a46;'
        f'color:#ffffff;text-decoration:none;font-size:13px;font-weight:700;">Open SpinSense</a>'
        f"</div>"
        if target_url
        else ""
    )

    html_body = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{html_escape(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#121318;color:#f2f3f5;font-family:'Manrope',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#121318;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#181a20;border:1px solid #2a2e39;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="background-color:#14243a;border-bottom:1px solid #2a2e39;padding:20px 24px;">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  {logo_cell}
                  <td valign="middle">
                    <div style="font-size:18px;font-weight:800;letter-spacing:-0.02em;color:#f2f3f5;line-height:1.2;">
                      Spin<span style="color:#ef6268;">Sense</span>
                    </div>
                    <div style="font-size:12px;color:#b3b7c2;margin-top:2px;">
                      Operations Alert Fallback
                    </div>
                  </td>
                  <td align="right" valign="middle">
                    <span style="display:inline-block;padding:4px 10px;border-radius:6px;background-color:{status_bg};border:1px solid {status_border};color:{status_color};font-size:12px;font-weight:700;">
                      {html_escape(status_label)}
                    </span>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <p style="margin:0 0 12px 0;font-size:15px;font-weight:600;color:#f2f3f5;">
                {html_escape(greeting)}
              </p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#22252e;border:1px solid #2a2e39;border-radius:8px;margin-bottom:16px;">
                <tr>
                  <td style="padding:14px 16px;border-bottom:1px solid #2a2e39;">
                    <div style="font-size:11px;color:#9297a6;text-transform:uppercase;letter-spacing:0.04em;">Branch</div>
                    <div style="font-size:14px;font-weight:700;color:#f2f3f5;margin-top:2px;">{html_escape(branch)}</div>
                  </td>
                </tr>
                <tr>
                  <td style="padding:14px 16px;">
                    <div style="font-size:11px;color:#9297a6;text-transform:uppercase;letter-spacing:0.04em;">{html_escape(clean_title)}</div>
                    <div style="font-size:14px;line-height:1.55;color:#f2f3f5;margin-top:4px;">{html_escape(body_detail)}</div>
                  </td>
                </tr>
              </table>
              {cta_html}
              <p style="margin:20px 0 0 0;font-size:12px;line-height:1.5;color:#9297a6;">
                Sent automatically because Email Alert Fallback is enabled on your SpinSense operator account.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>"""

    return subject, plain_text, html_body


def send_transactional_email(
    *,
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
    attach_local_logo_fallback: bool = True,
    success_detail_resend: str = "Email sent via Resend.",
    success_detail_smtp: str = "Email sent via SMTP.",
) -> dict[str, Any]:
    """Send an email using Resend when configured, or fall back to SMTP."""
    recipient = (to_email or "").strip()
    if not recipient:
        return {
            "attempted": False,
            "channel": "email",
            "status": "skipped_no_contact",
            "detail": "Recipient email address is missing.",
        }

    resend_key = os.getenv("RESEND_API_KEY", "").strip()
    if resend_key:
        from_email = (
            os.getenv("RESEND_FROM_EMAIL", "").strip()
            or "SpinSense Support <onboarding@resend.dev>"
        )
        return _send_email_resend(
            to_email=recipient,
            subject=subject,
            plain_text=plain_text,
            html_body=html_body,
            api_key=resend_key,
            from_email=from_email,
            success_detail=success_detail_resend,
        )

    smtp_host = os.getenv("SMTP_HOST", "").strip()
    if smtp_host:
        try:
            smtp_port = int(os.getenv("SMTP_PORT", "587").strip() or "587")
        except ValueError:
            smtp_port = 587
        smtp_user = os.getenv("SMTP_USER", "").strip()
        smtp_password = os.getenv("SMTP_PASSWORD", "").strip()
        from_email = (
            os.getenv("SMTP_FROM_EMAIL", "").strip()
            or smtp_user
            or "noreply@spinsense.local"
        )
        use_cid = attach_local_logo_fallback and _LOCAL_LOGO_PATH.is_file()
        return _send_email_smtp(
            to_email=recipient,
            subject=subject,
            plain_text=plain_text,
            html_body=html_body,
            smtp_host=smtp_host,
            smtp_port=smtp_port,
            smtp_user=smtp_user,
            smtp_password=smtp_password,
            from_email=from_email,
            attach_local_logo=use_cid,
            success_detail=success_detail_smtp,
        )

    return {
        "attempted": False,
        "channel": "email",
        "status": "skipped_not_configured",
        "detail": "Email provider not configured (set RESEND_API_KEY or SMTP_HOST).",
    }


def _send_email_resend(
    *,
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
    api_key: str,
    from_email: str,
    success_detail: str = "Resolution email sent to customer via Resend.",
) -> dict[str, Any]:
    try:
        res = httpx.post(
            "https://api.resend.com/emails",
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "from": from_email,
                "to": [to_email],
                "subject": subject,
                "text": plain_text,
                "html": html_body,
            },
            timeout=10.0,
        )
        if 200 <= res.status_code < 300:
            return {
                "attempted": True,
                "channel": "email",
                "status": "sent",
                "detail": success_detail,
            }
        logger.warning("Resend email delivery failed with status %s", res.status_code)
        return {
            "attempted": True,
            "channel": "email",
            "status": "failed",
            "detail": f"Email delivery failed (provider status {res.status_code}).",
        }
    except Exception:
        logger.warning("Resend email delivery raised an exception", exc_info=True)
        return {
            "attempted": True,
            "channel": "email",
            "status": "failed",
            "detail": "Email delivery failed due to a provider network error.",
        }


def _send_email_smtp(
    *,
    to_email: str,
    subject: str,
    plain_text: str,
    html_body: str,
    smtp_host: str,
    smtp_port: int,
    smtp_user: str,
    smtp_password: str,
    from_email: str,
    attach_local_logo: bool,
    success_detail: str = "Resolution email sent to customer via SMTP.",
) -> dict[str, Any]:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_email
    msg["To"] = to_email
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    if attach_local_logo and _LOCAL_LOGO_PATH.is_file():
        try:
            html_part = msg.get_payload()[1]
            html_part.add_related(
                _LOCAL_LOGO_PATH.read_bytes(),
                maintype="image",
                subtype="png",
                cid="spinsense-logo",
                filename="spinsense-logo.png",
            )
        except Exception:
            logger.debug("Skipping inline SMTP logo attachment", exc_info=True)

    try:
        context = ssl.create_default_context()
        if smtp_port == 465:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=10, context=context) as server:
                if smtp_user and smtp_password:
                    server.login(smtp_user, smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, smtp_port, timeout=10) as server:
                server.ehlo()
                try:
                    server.starttls(context=context)
                    server.ehlo()
                except smtplib.SMTPNotSupportedError:
                    pass
                if smtp_user and smtp_password:
                    server.login(smtp_user, smtp_password)
                server.send_message(msg)
        return {
            "attempted": True,
            "channel": "email",
            "status": "sent",
            "detail": success_detail,
        }
    except Exception:
        logger.warning("SMTP email delivery failed", exc_info=True)
        return {
            "attempted": True,
            "channel": "email",
            "status": "failed",
            "detail": "Email delivery failed via SMTP.",
        }


def _send_sms_twilio(
    *,
    to_phone: str,
    body_text: str,
    account_sid: str,
    auth_token: str,
    from_number: str,
) -> dict[str, Any]:
    normalized = _normalize_phone_e164(to_phone)
    if not normalized:
        return {
            "attempted": False,
            "channel": "phone",
            "status": "skipped_no_contact",
            "detail": "Customer phone number is empty.",
        }
    to_value = (
        f"whatsapp:{normalized}"
        if from_number.startswith("whatsapp:") and not normalized.startswith("whatsapp:")
        else normalized
    )
    try:
        res = httpx.post(
            f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json",
            auth=(account_sid, auth_token),
            data={
                "From": from_number,
                "To": to_value,
                "Body": body_text,
            },
            timeout=10.0,
        )
        if 200 <= res.status_code < 300:
            return {
                "attempted": True,
                "channel": "phone",
                "status": "sent",
                "detail": "Resolution message sent to customer via Twilio.",
            }
        logger.warning("Twilio message delivery failed with status %s", res.status_code)
        return {
            "attempted": True,
            "channel": "phone",
            "status": "failed",
            "detail": f"SMS delivery failed (provider status {res.status_code}).",
        }
    except Exception:
        logger.warning("Twilio message delivery raised an exception", exc_info=True)
        return {
            "attempted": True,
            "channel": "phone",
            "status": "failed",
            "detail": "SMS delivery failed due to a provider network error.",
        }


def notify_customer_ticket_closed(
    *,
    reference_code: str | None,
    branch_name: str,
    asset_name: str,
    action: str,
    resolution_reason: str,
    reporter_name: str | None,
    contact_type: str | None,
    contact_value: str | None,
    contact_consent: bool,
) -> dict[str, Any]:
    """Send a best-effort SpinSense resolution/dismissal update to a consenting customer."""
    channel = (contact_type or "").strip().lower() or None
    contact = (contact_value or "").strip()

    if not channel or not contact:
        return {
            "attempted": False,
            "channel": None,
            "status": "skipped_no_contact",
            "detail": "Customer did not leave contact details.",
        }

    if not contact_consent:
        return {
            "attempted": False,
            "channel": channel,
            "status": "skipped_no_consent",
            "detail": "Customer did not consent to follow-up contact.",
        }

    ref = (reference_code or "Support Ticket").strip()
    status_label = "Resolved" if action == "resolve" else "Closed"

    if channel == "email":
        resend_key = os.getenv("RESEND_API_KEY", "").strip()
        if resend_key:
            from_email = (
                os.getenv("RESEND_FROM_EMAIL", "").strip()
                or "SpinSense Support <onboarding@resend.dev>"
            )
            logo_url = _resolve_email_logo_url()
            subject, plain_text, html_body = build_ticket_closed_email(
                reference_code=ref,
                branch_name=branch_name,
                asset_name=asset_name,
                action=action,
                resolution_reason=resolution_reason,
                reporter_name=reporter_name,
                logo_src=logo_url,
            )
            return _send_email_resend(
                to_email=contact,
                subject=subject,
                plain_text=plain_text,
                html_body=html_body,
                api_key=resend_key,
                from_email=from_email,
            )

        smtp_host = os.getenv("SMTP_HOST", "").strip()
        if smtp_host:
            try:
                smtp_port = int(os.getenv("SMTP_PORT", "587").strip() or "587")
            except ValueError:
                smtp_port = 587
            smtp_user = os.getenv("SMTP_USER", "").strip()
            smtp_password = os.getenv("SMTP_PASSWORD", "").strip()
            from_email = (
                os.getenv("SMTP_FROM_EMAIL", "").strip()
                or smtp_user
                or "noreply@spinsense.local"
            )
            logo_url = _resolve_email_logo_url()
            use_cid = logo_url is None and _LOCAL_LOGO_PATH.is_file()
            subject, plain_text, html_body = build_ticket_closed_email(
                reference_code=ref,
                branch_name=branch_name,
                asset_name=asset_name,
                action=action,
                resolution_reason=resolution_reason,
                reporter_name=reporter_name,
                logo_src="cid:spinsense-logo" if use_cid else logo_url,
            )
            return _send_email_smtp(
                to_email=contact,
                subject=subject,
                plain_text=plain_text,
                html_body=html_body,
                smtp_host=smtp_host,
                smtp_port=smtp_port,
                smtp_user=smtp_user,
                smtp_password=smtp_password,
                from_email=from_email,
                attach_local_logo=use_cid,
            )

        return {
            "attempted": False,
            "channel": "email",
            "status": "skipped_not_configured",
            "detail": "Email provider not configured (set RESEND_API_KEY or SMTP_HOST).",
        }

    if channel == "phone":
        sid = os.getenv("TWILIO_ACCOUNT_SID", "").strip()
        token = os.getenv("TWILIO_AUTH_TOKEN", "").strip()
        from_num = os.getenv("TWILIO_FROM_NUMBER", "").strip()
        if not (sid and token and from_num):
            return {
                "attempted": False,
                "channel": "phone",
                "status": "skipped_not_configured",
                "detail": "SMS provider not configured (set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER).",
            }
        sms_body = (
            f"SpinSense Update ({ref}) — {branch_name} ({asset_name}): "
            f"{status_label}. {resolution_reason.strip()}"
        )[:480]
        return _send_sms_twilio(
            to_phone=contact,
            body_text=sms_body,
            account_sid=sid,
            auth_token=token,
            from_number=from_num,
        )

    return {
        "attempted": False,
        "channel": channel,
        "status": "skipped_no_contact",
        "detail": "Unsupported customer contact channel.",
    }
