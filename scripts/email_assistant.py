from __future__ import annotations

import argparse
import json
import os
import re
import smtplib
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from llm_client import generate_json_text


BASE_DIR = Path(__file__).resolve().parent.parent
PROFILE_PATH = BASE_DIR / "profile.json"
PROMPT_PATH = BASE_DIR / "prompts" / "email_prompt.txt"


def load_config(require_smtp: bool = True) -> tuple[str, str, bool, str]:
    """Load Gemini and Gmail SMTP configuration from .env."""
    load_dotenv(BASE_DIR / ".env")

    sender = os.getenv("EMAIL_SENDER", "").strip()
    app_password = os.getenv("EMAIL_APP_PASSWORD", "").strip()
    auto_send = os.getenv("AUTO_SEND", "false").strip().lower() == "true"
    api_key = os.getenv("GEMINI_API_KEY", "").strip()

    provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    if provider in {"openrouter", "open_router"}:
        if not os.getenv("OPENROUTER_API_KEY", "").strip():
            raise ValueError("Missing OPENROUTER_API_KEY in .env")
    elif provider not in {"lmstudio", "lm_studio", "local"} and not api_key:
        raise ValueError("Missing GEMINI_API_KEY in .env (or set LLM_PROVIDER=lmstudio or openrouter)")
    if require_smtp and (not sender or not app_password):
        raise ValueError("Missing EMAIL_SENDER or EMAIL_APP_PASSWORD in .env")

    return sender, app_password, auto_send, api_key


def load_inputs(profile_path: Path, prompt_path: Path) -> tuple[dict[str, Any], str]:
    """Load candidate profile JSON and the email-writing instructions."""
    with profile_path.open("r", encoding="utf-8") as f:
        profile = json.load(f)
    with prompt_path.open("r", encoding="utf-8") as f:
        user_prompt = f.read().strip()

    if not user_prompt:
        raise ValueError(f"{prompt_path} is empty. Add your email instructions first.")
    return profile, user_prompt


def extract_json(text: str) -> dict[str, Any]:
    """Parse JSON, tolerating code fences or leading/trailing text from local models."""
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned, strict=False)
    except json.JSONDecodeError as exc:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                data = json.loads(cleaned[start : end + 1], strict=False)
            except json.JSONDecodeError:
                raise ValueError(f"Model did not return valid JSON: {exc}\nResponse:\n{text}") from exc
        else:
            raise ValueError(f"Model did not return valid JSON: {exc}\nResponse:\n{text}") from exc
    if not isinstance(data, dict):
        raise ValueError("Model response must be a JSON object.")
    return data


def generate_email(
    user_prompt: str,
    profile: dict[str, Any],
    recipient: str,
    context: str,
    api_key: str,
    recipient_name: str = "",
    short: bool = False,
) -> dict[str, str]:
    """Generate a tailored, evidence-based application email."""

    length_instruction = (
        "Keep the email around 120–160 words. Preserve the strongest role-relevant evidence."
        if short
        else "Aim for approximately 180–240 words. Use 3 concise, role-relevant bullets; use 4 only when each adds distinct evidence."
    )

    prompt = f"""
You are writing a real job-application email for Sourav Pander.
Follow the candidate facts and writing rules below. Accuracy is more important than
sounding impressive. Do not invent facts, tools, metrics, responsibilities, or company
knowledge. Do not claim experience merely because a technology appears in the job post.

CANDIDATE PROFILE (source of truth):
{json.dumps(profile, indent=2, ensure_ascii=False)}

EMAIL-WRITING INSTRUCTIONS:
{user_prompt}

APPLICATION DETAILS:
Recipient email: {recipient}
Recipient name explicitly supplied by user: {recipient_name or "Not supplied"}
Company / role / job description / other context:
{context or "Not supplied"}

STYLE AND STRUCTURE:
1. Write directly to the role and company. Do not begin with generic flattery.
2. Greeting:
   - If a recipient name is supplied OR a clear personal first name appears in the recipient email (e.g. manvi.arora@... -> Manvi Ma'am, piyush.mittal@... -> Piyush Sir, yogita.nath@... -> Yogita Ma'am) or context:
     ALWAYS greet as "Hello {{FirstName}} Sir," or "Hello {{FirstName}} Ma'am," according to the gender of the name (only omit Sir/Ma'am if the name is completely ambiguous).
   - Only if the email is a generic address (e.g. hr@, careers@, talent@, info@, jobs@, contact@, hrteam@) and no person's name is mentioned:
     use "Hey [Company] Hiring Team," (or "Hey Hiring Team," if company is unknown).
3. Opening: 1–2 sentences stating the application, that Sourav is a 2026 B.Tech CSE graduate from IIIT Bhopal (already graduated — NEVER say "student" or "graduating"), and 1.3+ years of experience.
4. Evidence: 3 concise bullets with the strongest matching projects, work, and measurable outcomes.
   Select evidence based on the actual job description. Do not dump the whole profile.
5. Fit and closing: 1–2 natural sentences connecting the experience to the role, then mention
   immediate availability and relocation only when relevant.
6. Profile links: include Resume, GitHub, LinkedIn, and LeetCode as clickable HTML links.
7. Signature: Sourav Pander, +91 9050095959, souravpandr@gmail.com.
8. {length_instruction}

QUALITY RULES:
- Sound like a capable engineer writing personally: clear, grounded, specific, and confident.
- Avoid robotic phrases, exaggerated enthusiasm, empty claims, and repetitive wording.
- Do not say "perfect candidate", "passionate about leveraging synergies", or similar filler.
- Do not add a separate explanation about missing skills unless a missing requirement is central.
  If it is central, acknowledge the gap briefly and positively without pretending to have it.
- Do not claim AWS Bedrock, Claude, production IDP, Java/Spring, production Go, certifications,
  open-source contributions, or formal Product Manager experience unless the supplied profile
  explicitly confirms them.
- Never change metrics or dates from the profile.
- Do not mention salary unless the user specifically asks.
- If the post gives an exact subject instruction, follow it. Otherwise use:
  "Application for [Job Title] – Sourav Pander".
- The plain-text email and HTML email must contain the same content.
- HTML must be valid and email-friendly. Use ONLY plain <p>, <ul>, <li>, <strong>, <br>, and <a> tags.
- In html_body, highlight important keywords using ONLY plain <strong>...</strong> (standard black bold text): the target role/company, key matching technical skills/tools (e.g. Python, FastAPI, React, Node.js, PostgreSQL, Redis, Docker, RAG, LLM), key metrics (e.g. 20%, 30%, 450ms P50), and "immediate joiner".
- NEVER use colors, inline styles (style="..."), <font>, or <span> tags anywhere in html_body. Keep plain_text completely free of HTML/Markdown.
- Do not include Markdown in either email body.
- Do not include the recipient address in the body.
- Do not attach or mention an attachment; the resume is linked by default.

Return ONLY a JSON object with exactly these string keys:
{{
  "subject": "...",
  "plain_text": "...",
  "html_body": "..."
}}

HTML profile links must use these exact destinations:
Resume: https://drive.google.com/file/d/1gZq16yr18334VfggrZplzA80Z3uXOIxE/view?usp=drivesdk
GitHub: https://github.com/SOURAVi0001
LinkedIn: https://www.linkedin.com/in/sourav-chdry
LeetCode: https://leetcode.com/u/sourav_choudhary

Use this exact HTML links block:
<p><strong>Profile:</strong><br>
<a href="https://drive.google.com/file/d/1gZq16yr18334VfggrZplzA80Z3uXOIxE/view?usp=drivesdk">Resume</a> |
<a href="https://github.com/SOURAVi0001">GitHub</a> |
<a href="https://www.linkedin.com/in/sourav-chdry">LinkedIn</a> |
<a href="https://leetcode.com/u/sourav_choudhary">LeetCode</a></p>

Use this exact HTML signature:
<p>Regards,<br><strong>Sourav Pander</strong><br>
+91 9050095959<br>
<a href="mailto:souravpandr@gmail.com">souravpandr@gmail.com</a></p>
"""

    raw_text = generate_json_text(prompt, api_key=api_key)
    data = extract_json(raw_text)
    required = ("subject", "plain_text", "html_body")
    missing = [key for key in required if not isinstance(data.get(key), str) or not data[key].strip()]
    if missing:
        raise ValueError(f"Model response missing valid string field(s): {', '.join(missing)}")

    # Basic guardrails against accidentally returning Markdown or HTML in plain text.
    if re.search(r"<\s*/?\s*(p|a|ul|li|strong|br)\b", data["plain_text"], re.IGNORECASE):
        raise ValueError("plain_text unexpectedly contains HTML tags.")
    if "<" not in data["html_body"] or "href=" not in data["html_body"]:
        raise ValueError("html_body does not appear to contain the required HTML links.")

    # Strip any accidental inline styles, colors, <font>, or <span> tags from html_body.
    html_clean = re.sub(r'\s+(?:style|color)\s*=\s*(?:"[^"]*"|\'[^\']*\')', "", data["html_body"], flags=re.IGNORECASE)
    html_clean = re.sub(r"</?(?:span|font)\b[^>]*>", "", html_clean, flags=re.IGNORECASE)

    return {
        "subject": data["subject"].strip(),
        "plain_text": data["plain_text"].strip(),
        "html_body": html_clean.strip(),
    }


def send_smtp_email(
    sender: str,
    app_password: str,
    recipient: str,
    subject: str,
    plain_text: str,
    html_body: str,
    attachment_path: Path | None = None,
) -> None:
    """Send multipart/alternative email over Gmail SMTP SSL."""
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    if attachment_path is not None:
        if not attachment_path.is_file():
            raise FileNotFoundError(f"Resume attachment not found: {attachment_path}")
        msg.add_attachment(
            attachment_path.read_bytes(),
            maintype="application",
            subtype="pdf",
            filename=attachment_path.name,
        )

    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30) as smtp:
        smtp.login(sender, app_password)
        smtp.send_message(msg)


def send_summary_report(
    sender: str,
    app_password: str,
    sent_records: list[dict[str, str]],
    summary_to: str = "souravhr94@gmail.com",
) -> None:
    """Send a summary email listing all job applications sent during the task."""
    if not sent_records:
        return

    subject = "TODAY EMAIL SENT FROM SDE AUTO APPLY"
    plain_lines = [f"Total emails sent in this run: {len(sent_records)}", ""]
    html_rows = []
    for idx, rec in enumerate(sent_records, 1):
        company = rec.get("company") or "Unknown"
        sent_to = rec.get("sent_to") or "-"
        comp = rec.get("compensation") or "Not mentioned"
        role = rec.get("role") or "-"
        plain_lines.append(
            f"{idx}. Company: {company} | Sent To: {sent_to} | Stipend/CTC/Salary: {comp} | Role: {role}"
        )
        html_rows.append(
            "<tr>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{idx}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{company}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{sent_to}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{comp}</td>"
            f"<td style='padding:6px 10px;border:1px solid #ddd;'>{role}</td>"
            "</tr>"
        )

    plain_text = "\n".join(plain_lines)
    html_body = (
        f"<p><strong>Total emails sent in this run: {len(sent_records)}</strong></p>"
        "<table style='border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px;'>"
        "<thead><tr>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>#</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Company Name</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Sent To</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Stipend / CTC / Salary</th>"
        "<th style='padding:6px 10px;border:1px solid #ddd;text-align:left;'>Role</th>"
        "</tr></thead>"
        f"<tbody>{''.join(html_rows)}</tbody>"
        "</table>"
    )
    send_smtp_email(
        sender=sender,
        app_password=app_password,
        recipient=summary_to,
        subject=subject,
        plain_text=plain_text,
        html_body=html_body,
        attachment_path=None,
    )
    print(f"Summary report sent to {summary_to} ({len(sent_records)} email(s)).")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate and send a tailored job-application email."
    )
    parser.add_argument("--to", required=True, help="Recipient email address")
    parser.add_argument("--context", default="", help="Company, role, job description, and relevant notes")
    parser.add_argument("--name", default="", help="Recipient name, only if known (e.g. Priya)")
    parser.add_argument("--short", action="store_true", help="Generate a concise 120–160 word email")
    parser.add_argument("--draft-only", action="store_true", help="Preview without requiring SMTP credentials or sending")
    parser.add_argument("--yes", action="store_true", help="Send without interactive confirmation")
    parser.add_argument(
        "--attach-resume",
        action="store_true",
        help="Attach the resume PDF. By default, the resume is linked in the email and not attached.",
    )
    args = parser.parse_args()

    sender, app_password, auto_send, api_key = load_config(require_smtp=not args.draft_only)
    profile, user_prompt = load_inputs(PROFILE_PATH, PROMPT_PATH)

    email_data = generate_email(
        user_prompt=user_prompt,
        profile=profile,
        recipient=args.to,
        context=args.context,
        api_key=api_key,
        recipient_name=args.name,
        short=args.short,
    )

    resume_path = Path(profile.get("resume_path", BASE_DIR / "resume.pdf"))
    attachment = resume_path if args.attach_resume else None

    print("\n========== EMAIL PREVIEW ==========")
    print(f"To:      {args.to}")
    print(f"Subject: {email_data['subject']}")
    print(f"Attach:  {attachment if attachment else 'No (resume link included)'}")
    print("\n--- Plain text ---\n")
    print(email_data["plain_text"])
    print("\n--- HTML ---\n")
    print(email_data["html_body"])
    print("\n===================================\n")

    if args.draft_only:
        print("Draft only: email was not sent.")
        return

    # AUTO_SEND is intentionally not sufficient by itself to bypass confirmation.
    # Use --yes for an explicit per-run send approval.
    if not args.yes:
        confirm = input("Send this email? [y/N]: ").strip().lower()
        if confirm not in {"y", "yes"}:
            print("Cancelled. Email was not sent.")
            return

    send_smtp_email(
        sender=sender,
        app_password=app_password,
        recipient=args.to,
        subject=email_data["subject"],
        plain_text=email_data["plain_text"],
        html_body=email_data["html_body"],
        attachment_path=attachment,
    )
    print(f"Email sent successfully to {args.to}.")

    summary_to = os.getenv("SUMMARY_EMAIL", "souravhr94@gmail.com").strip()
    if args.to.strip().lower() != summary_to.lower():
        send_summary_report(
            sender=sender,
            app_password=app_password,
            sent_records=[
                {
                    "company": args.context.split("\n")[0][:60] or "Specified in context",
                    "sent_to": args.to,
                    "compensation": "Not mentioned",
                    "role": email_data["subject"],
                }
            ],
            summary_to=summary_to,
        )


if __name__ == "__main__":
    main()
