from __future__ import annotations

import argparse
import json
import os
import re
import smtplib
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from llm_client import generate_json_text


BASE_DIR = Path(__file__).resolve().parent.parent
PROFILE_PATH = BASE_DIR / "profile.json"
PROMPT_PATH = BASE_DIR / "prompts" / "email_prompt.txt"


def load_linkedin_email_config(require_smtp: bool = True) -> tuple[str, str, str]:
    """Load Gmail SMTP and summary recipient settings from .env."""
    load_dotenv(BASE_DIR / ".env")
    sender = os.getenv("EMAIL_SENDER", "").strip()
    app_password = os.getenv("EMAIL_APP_PASSWORD", "").strip()
    summary_to = os.getenv("SUMMARY_EMAIL", "souravhr94@gmail.com").strip()

    if require_smtp and (not sender or not app_password):
        raise ValueError("Missing EMAIL_SENDER or EMAIL_APP_PASSWORD in .env")
    return sender, app_password, summary_to


def _extract_json(text: str) -> dict[str, Any]:
    """Parse JSON safely from local LM Studio responses."""
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned, strict=False)
    except json.JSONDecodeError as exc:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            data = json.loads(cleaned[start : end + 1], strict=False)
        else:
            raise ValueError(f"Model did not return valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise ValueError("Model response must be a JSON object.")
    return data


def generate_linkedin_outreach_email(
    post_text: str,
    recipient_email: str,
    company: str = "",
    role: str = "",
    recipient_name: str = "",
) -> dict[str, str]:
    """Generate a tailored LinkedIn feed-post application email using LM Studio."""
    load_dotenv(BASE_DIR / ".env")
    # Force LM Studio for LinkedIn automator unless explicitly overridden
    os.environ.setdefault("LLM_PROVIDER", "lmstudio")

    profile = json.loads(PROFILE_PATH.read_text(encoding="utf-8"))
    user_prompt = PROMPT_PATH.read_text(encoding="utf-8").strip()

    prompt = f"""
You are writing a short, humanized job-application email for Sourav Pander based on a LinkedIn feed post.

CANDIDATE PROFILE:
{json.dumps(profile, indent=2, ensure_ascii=False)}

EMAIL INSTRUCTIONS:
{user_prompt}

LINKEDIN POST DETAILS:
Recipient Email: {recipient_email}
Recipient Name (if known): {recipient_name or "Infer first name from recipient email if clearly personal; otherwise use Hey [Company] Hiring Team,"}
Company: {company or "Infer from post"}
Role: {role or "Infer from post"}
Post Content:
{post_text[:4000]}

STRICT RULES:
1. Greeting: If a personal name is known or clear in the email/post (e.g. priya@... -> Hello Priya Ma'am, / rahul@... -> Hello Rahul Sir,), use Hello <FirstName> Sir/Ma'am. For generic addresses (hr@, careers@, jobs@, talent@), use Hey [Company] Hiring Team,.
2. State clearly that Sourav is a 2026 B.Tech CSE graduate from IIIT Bhopal with 1.3+ years of experience (already graduated — never say student or graduating).
3. Include 3 concise bullet points (<ul><li>...</li></ul> in html_body) tailored to the post.
4. Keep it compact (120-160 words) and completely natural.
5. Use ONLY plain <p>, <ul>, <li>, <strong>, <br>, and <a> tags in html_body. NEVER use colors, style="...", <font>, or <span>.
6. Highlight key skills, metrics, and "immediate joiner" with plain <strong>...</strong>.
7. Include Profile links:
<p><strong>Profile:</strong><br>
<a href="https://drive.google.com/file/d/1gZq16yr18334VfggrZplzA80Z3uXOIxE/view?usp=drivesdk">Resume</a> |
<a href="https://github.com/SOURAVi0001">GitHub</a> |
<a href="https://www.linkedin.com/in/sourav-chdry">LinkedIn</a> |
<a href="https://leetcode.com/u/sourav_choudhary">LeetCode</a></p>
8. Signature:
<p>Regards,<br><strong>Sourav Pander</strong><br>+91 9050095959<br><a href="mailto:souravpandr@gmail.com">souravpandr@gmail.com</a></p>

Return ONLY JSON:
{{"subject": "...", "plain_text": "...", "html_body": "..."}}
"""
    raw_text = generate_json_text(prompt, api_key=os.getenv("GEMINI_API_KEY", ""))
    data = _extract_json(raw_text)

    for key in ("subject", "plain_text", "html_body"):
        if not isinstance(data.get(key), str) or not data[key].strip():
            raise ValueError(f"Missing '{key}' in model response.")

    html_clean = re.sub(
        r'\s+(?:style|color)\s*=\s*(?:"[^"]*"|\'[^\']*\')',
        "",
        data["html_body"],
        flags=re.IGNORECASE,
    )
    html_clean = re.sub(r"</?(?:span|font)\b[^>]*>", "", html_clean, flags=re.IGNORECASE)

    return {
        "subject": data["subject"].strip(),
        "plain_text": data["plain_text"].strip(),
        "html_body": html_clean.strip(),
    }


def send_smtp(
    sender: str,
    app_password: str,
    recipient: str,
    subject: str,
    plain_text: str,
    html_body: str,
) -> None:
    """Send multipart/alternative email over Gmail SMTP SSL."""
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30) as smtp:
        smtp.login(sender, app_password)
        smtp.send_message(msg)


def send_linkedin_summary_report(
    records: list[dict[str, str]],
    summary_to: str = "souravhr94@gmail.com",
) -> None:
    """Send a summary report of LinkedIn applications/emails to souravhr94@gmail.com."""
    if not records:
        return
    sender, app_password, default_summary = load_linkedin_email_config(require_smtp=True)
    target = summary_to or default_summary
    subject = "TODAY EMAIL SENT FROM SDE AUTO APPLY"

    plain_lines = [
        f"LinkedIn Automator Summary — {datetime.now().strftime('%Y-%m-%d %H:%M')}",
        f"Total applications/emails sent: {len(records)}",
        "",
    ]
    rows = []
    for idx, rec in enumerate(records, 1):
        company = rec.get("company") or "Unknown"
        role = rec.get("role") or "-"
        sent_to = rec.get("sent_to") or rec.get("mode") or "-"
        ctc = rec.get("compensation") or "Not mentioned"
        applied_at = rec.get("time") or datetime.now().strftime("%H:%M:%S")
        plain_lines.append(
            f"{idx}. Company: {company} | Sent To: {sent_to} | Stipend/CTC/Salary: {ctc} | Role: {role} | Time: {applied_at}"
        )
        rows.append(
            "<tr>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{idx}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{company}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{sent_to}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{ctc}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{role}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{applied_at}</td>"
            "</tr>"
        )

    html_body = (
        f"<p><strong>Total LinkedIn applications/emails sent: {len(records)}</strong></p>"
        "<table style='border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;'>"
        "<thead><tr>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>#</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Company Name</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Sent To / Mode</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Stipend / CTC / Salary</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Role</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Time</th>"
        "</tr></thead>"
        f"<tbody>{''.join(rows)}</tbody>"
        "</table>"
    )
    send_smtp(sender, app_password, target, subject, "\n".join(plain_lines), html_body)


def send_connection_summary_report(
    records: list[dict[str, str]],
    date_label: str = "",
    summary_to: str = "souravhr94@gmail.com",
) -> None:
    """Send a daily table-format summary of LinkedIn connection requests sent."""
    sender, app_password, default_summary = load_linkedin_email_config(require_smtp=True)
    target = summary_to or default_summary
    day_str = date_label or datetime.now().strftime("%Y-%m-%d")
    subject = f"DAILY LINKEDIN CONNECTION SUMMARY – {day_str}"

    plain_lines = [
        f"Daily LinkedIn Connection Request Summary ({day_str})",
        f"Total connection requests sent: {len(records)}",
        "",
    ]
    rows = []
    for idx, rec in enumerate(records, 1):
        name = str(rec.get("name") or "Unknown").strip()
        profile_url = str(rec.get("profile_url") or "-").strip()
        company = str(rec.get("company") or "-").strip()
        sent_at = str(rec.get("time") or "-").strip()
        plain_lines.append(
            f"{idx}. Name: {name} | LinkedIn: {profile_url} | Current Company: {company} | Time: {sent_at}"
        )
        link_cell = (
            f"<a href='{profile_url}'>{profile_url}</a>"
            if profile_url.startswith("http")
            else profile_url
        )
        rows.append(
            "<tr>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{idx}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{name}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{link_cell}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{company}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{sent_at}</td>"
            "</tr>"
        )

    if not rows:
        rows.append(
            "<tr><td colspan='5' style='padding:8px 10px;border:1px solid #ddd;color:#666;'>"
            "No connection requests sent on this day."
            "</td></tr>"
        )

    html_body = (
        f"<p><strong>Daily LinkedIn Connection Summary ({day_str})</strong></p>"
        f"<p>Total connection requests sent: <strong>{len(records)}</strong></p>"
        "<table style='border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;'>"
        "<thead><tr>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>#</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Name</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Person LinkedIn URL</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Current Company</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Time</th>"
        "</tr></thead>"
        f"<tbody>{''.join(rows)}</tbody>"
        "</table>"
    )
    send_smtp(sender, app_password, target, subject, "\n".join(plain_lines), html_body)


def send_for_linkedin_post(
    post_text: str,
    recipient_email: str,
    company: str = "",
    role: str = "",
    recipient_name: str = "",
    dry_run: bool = False,
) -> dict[str, str]:
    """Generate and optionally send an application email for a LinkedIn feed post."""
    sender, app_password, _ = load_linkedin_email_config(require_smtp=not dry_run)
    email_data = generate_linkedin_outreach_email(
        post_text=post_text,
        recipient_email=recipient_email,
        company=company,
        role=role,
        recipient_name=recipient_name,
    )
    if not dry_run:
        send_smtp(
            sender=sender,
            app_password=app_password,
            recipient=recipient_email,
            subject=email_data["subject"],
            plain_text=email_data["plain_text"],
            html_body=email_data["html_body"],
        )
    return email_data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Independent LinkedIn feed email sender (LM Studio).")
    parser.add_argument("--to", required=True)
    parser.add_argument("--company", default="")
    parser.add_argument("--role", default="")
    parser.add_argument("--post", required=True)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    result = send_for_linkedin_post(
        post_text=args.post,
        recipient_email=args.to,
        company=args.company,
        role=args.role,
        dry_run=args.dry_run,
    )
    print(json.dumps(result, indent=2))
