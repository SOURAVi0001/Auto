from __future__ import annotations

import argparse
import json
import os
import smtplib
from email.message import EmailMessage
from pathlib import Path

from dotenv import load_dotenv

from email_assistant import extract_json
from llm_client import generate_json_text


def load_config(require_smtp: bool = True) -> tuple[str, str, bool]:
    """Load email credentials and send behavior from .env."""
    load_dotenv()
    sender = os.getenv("EMAIL_SENDER", "").strip()
    app_password = os.getenv("EMAIL_APP_PASSWORD", "").strip()
    auto_send = os.getenv("AUTO_SEND", "false").strip().lower() == "true"

    provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    if provider in {"openrouter", "open_router"}:
        if not os.getenv("OPENROUTER_API_KEY", "").strip():
            raise ValueError("Missing OPENROUTER_API_KEY in .env")
    elif provider not in {"lmstudio", "lm_studio", "local"} and not os.getenv("GEMINI_API_KEY", "").strip():
        raise ValueError("Missing GEMINI_API_KEY in .env (or set LLM_PROVIDER=lmstudio or openrouter)")
    if require_smtp and (not sender or not app_password):
        raise ValueError("Missing EMAIL_SENDER or EMAIL_APP_PASSWORD in .env")

    return sender, app_password, auto_send


def load_inputs(profile_path: Path, prompt_path: Path) -> tuple[dict, str]:
    """Load applicant profile and the exact user email prompt."""
    with profile_path.open("r", encoding="utf-8") as f:
        profile = json.load(f)
    with prompt_path.open("r", encoding="utf-8") as f:
        user_prompt = f.read().strip()

    if not user_prompt:
        raise ValueError(f"{prompt_path} is empty. Add your email prompt first.")
    return profile, user_prompt


def generate_email(
    user_prompt: str,
    profile: dict,
    recipient: str,
    context: str,
    recipient_name: str = "",
    short: bool = False,
) -> dict[str, str]:
    """Generate email subject, plain_text, and html_body strictly following prompts/email_prompt.txt."""
    length_instruction = (
        "\nLength & Tone Override: Keep it short (120-160 words max) and completely humanized — write like a real engineer messaging directly, with zero AI-sounding filler or robotic phrasing."
        if short
        else ""
    )
    prompt = f"""Follow the user's exact email prompt below without rewriting, embellishing, or overriding its instructions.

User Email Prompt:
{user_prompt}

Recipient Email: {recipient}
Recipient Name (if known): {recipient_name or "Not explicitly provided (check if a personal name is evident from Recipient Email or Additional Context; if it is a generic address like info@, hr@, careers@, jobs@, treat as no name)"}
Additional Context (company / role / notes): {context or "None provided"}{length_instruction}

Greeting, Structure & Company-Centric Rules:
- If a personal name is known or clearly present in the email/context (e.g. rahul@company.com or mentioned in context), greet them personally by name (using "Sir" / "Ma'am" respectfully when appropriate, e.g. "Hi Rahul Sir," / "Hello Priya Ma'am," or "Hi <Name>,").
- If no personal name is available (e.g. info@xyz.com, hr@xyz.com, careers@xyz.com), greet with "Hey Hiring Team," or "Hey Core Team,".
- Always keep the email company-centric: reference the target company name (from context or inferred from the email domain if clear) and tailor the pitch to how Sourav's work fits that company.
- ALWAYS follow this exact compact structure:
  1. Greeting line.
  2. Short 1-2 line intro (role + company + 2026 IIIT Bhopal CSE grad with 1.3+ yrs experience).
  3. 3-4 concise bullet points (<ul><li>...</li></ul> in html_body, "- ..." in plain_text) highlighting Sourav's most relevant measurable impact/projects.
  4. Short 1-2 line closing (company fit, immediate joiner, open to discuss).
  5. Profile links block + signature.

Applicant Profile:
{json.dumps(profile, indent=2)}

Return a strict JSON object with three string keys:
1. "subject": the exact subject line.
2. "plain_text": clean plain-text email ONLY (NO HTML tags like <a> or <p>, NO Markdown).
3. "html_body": clean HTML email body (valid HTML using <p>, <strong>, <ul>, <li>, <br>, and <a href="...">; NO Markdown).
   Format the links block in html_body cleanly as:
   <p><strong>Profile:</strong><br><a href="...">Resume</a> | <a href="...">GitHub</a> | <a href="...">LinkedIn</a> | <a href="...">LeetCode</a></p>
   Format the signature cleanly as:
   <p>Regards,<br><strong>Sourav Pander</strong><br>+91 9050095959<br><a href="mailto:souravpandr@gmail.com">souravpandr@gmail.com</a></p>
"""
    raw_text = generate_json_text(prompt, api_key=os.getenv("GEMINI_API_KEY", "").strip())
    data = extract_json(raw_text)
    if "subject" not in data or "plain_text" not in data or "html_body" not in data:
        raise ValueError("Model response missing 'subject', 'plain_text', or 'html_body'")
    return {
        "subject": str(data["subject"]),
        "plain_text": str(data["plain_text"]),
        "html_body": str(data["html_body"]),
    }


def send_smtp_email(
    sender: str,
    app_password: str,
    recipient: str,
    subject: str,
    plain_text: str,
    html_body: str,
    attachment_path: Path | None,
) -> None:
    """Send a multipart/alternative (plain text + HTML) email over Gmail SMTP SSL."""
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = recipient
    msg["Subject"] = subject
    msg.set_content(plain_text)
    msg.add_alternative(html_body, subtype="html")

    if attachment_path is not None:
        if not attachment_path.exists():
            raise FileNotFoundError(f"Attachment not found: {attachment_path}")
        data = attachment_path.read_bytes()
        msg.add_attachment(
            data,
            maintype="application",
            subtype="pdf",
            filename=attachment_path.name,
        )

    with smtplib.SMTP_SSL("smtp.gmail.com", 465) as smtp:
        smtp.login(sender, app_password)
        smtp.send_message(msg)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate and send cold outreach email using prompts/email_prompt.txt."
    )
    parser.add_argument("--to", required=True, help="Recipient email address")
    parser.add_argument(
        "--context",
        default="",
        help="Optional role, company, or job details",
    )
    parser.add_argument(
        "--no-attach",
        action="store_true",
        help="Do not attach resume.pdf",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Skip confirmation prompt",
    )
    parser.add_argument(
        "--draft-only",
        action="store_true",
        help="Generate and preview the email without requiring SMTP credentials or sending",
    )
    parser.add_argument(
        "--short",
        action="store_true",
        help="Keep the email short (120-160 words) and natural/humanized",
    )
    parser.add_argument(
        "--name",
        default="",
        help="Optional recipient name (e.g., 'Prasanna Sir' or 'Priya')",
    )
    args = parser.parse_args()

    sender, app_password, auto_send = load_config(require_smtp=not args.draft_only)
    profile, user_prompt = load_inputs(
        Path("profile.json"), Path("prompts/email_prompt.txt")
    )

    email_data = generate_email(
        user_prompt,
        profile,
        args.to,
        args.context,
        recipient_name=args.name,
        short=args.short,
    )
    resume_path = Path(profile.get("resume_path", "./resume.pdf"))
    attachment = None if args.no_attach else resume_path

    print("\n--- Email Preview ---")
    print(f"To:      {args.to}")
    print(f"Subject: {email_data['subject']}")
    print(f"Attach:  {attachment if attachment else 'None'}")
    print("\nPlain Text:\n" + email_data["plain_text"])
    print("\nHTML Body:\n" + email_data["html_body"])
    print("---------------------\n")

    if args.draft_only:
        return

    if not (auto_send or args.yes):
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
    print(f"Email sent to {args.to}.")


if __name__ == "__main__":
    main()
