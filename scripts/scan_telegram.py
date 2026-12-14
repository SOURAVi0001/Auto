from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from telethon import TelegramClient, events
from telethon.sessions import StringSession

from email_assistant import (
    BASE_DIR,
    PROMPT_PATH,
    PROFILE_PATH,
    extract_json,
    generate_email,
    load_config as load_email_config,
    load_inputs,
    send_smtp_email,
    send_summary_report,
)
from llm_client import generate_json_text


SESSION_PATH = BASE_DIR / ".telegram_session"
SEEN_PATH = BASE_DIR / "data" / "seen_jobs.json"


def load_telegram_credentials() -> tuple[int, str, str]:
    """Load Telegram API ID, API hash, and default group from .env."""
    load_dotenv(BASE_DIR / ".env")
    api_id_raw = os.getenv("YOUR_API_ID", "").strip()
    api_hash = os.getenv("YOUR_API_HASH", "").strip()
    default_group = os.getenv("TELEGRAM_GROUP", "Premium Membership Group").strip()

    if not api_id_raw or not api_hash:
        raise ValueError("Missing YOUR_API_ID or YOUR_API_HASH in .env")
    return int(api_id_raw), api_hash, default_group


def load_seen_state() -> dict[str, set]:
    """Load previously processed job keys and message IDs."""
    if not SEEN_PATH.exists():
        return {"jobs": set(), "messages": set()}
    try:
        data = json.loads(SEEN_PATH.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return {"jobs": set(data), "messages": set()}
        if isinstance(data, dict):
            return {
                "jobs": set(data.get("jobs", [])),
                "messages": set(data.get("messages", [])),
            }
    except json.JSONDecodeError:
        pass
    return {"jobs": set(), "messages": set()}


def save_seen_state(state: dict[str, set]) -> None:
    """Persist processed job keys and message IDs to disk."""
    SEEN_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "jobs": sorted(state["jobs"]),
        "messages": sorted(state["messages"]),
    }
    SEEN_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")


def parse_jobs_with_gemini(
    message_text: str,
    profile: dict[str, Any],
    api_key: str,
) -> list[dict[str, Any]]:
    """Extract and filter relevant jobs for Sourav from a Telegram message."""
    prompt = f"""
You are filtering Telegram job/referral posts for Sourav Pander.

Candidate Profile:
- Degree: B.Tech CSE, IIIT Bhopal (2026 batch)
- Experience: 1.3+ years (internships + projects)
- Target roles: Software Engineer (SDE / SDE-1), Backend Engineer, Full-Stack Developer,
  AI / Generative AI / LLM Engineer, ML Engineer, Data Engineer (engineering-focused).
- Exclude: Operations Analyst, Non-Tech, HR, Sales, Customer Support, Marketing,
  or roles strictly requiring 2+ years full-time experience or batches excluding 2026.

Message Text:
{message_text}

A single message may contain ONE or MULTIPLE job posts (e.g. numbered 1), 2), etc.).
Return ONLY a JSON object with a single key "jobs" containing a list of RELEVANT jobs.
If no jobs in the message are relevant, return {{"jobs": []}}.

Each item in "jobs" must have these keys:
{{
  "company": "...",
  "role": "...",
  "batch": "...",
  "location": "...",
  "compensation": "stipend / CTC / salary if mentioned, else 'Not mentioned'",
  "jd_url": "...",
  "apply_url": "...",
  "recipient_email": "...",
  "recipient_name": "...",
  "reason": "short 1-line reason why this fits Sourav"
}}
Use "" for any missing field.
"""
    raw_text = generate_json_text(prompt, api_key=api_key)
    data = extract_json(raw_text)
    jobs = data.get("jobs", [])
    return jobs if isinstance(jobs, list) else []


async def find_target_entity(client: TelegramClient, group_query: str):
    """Resolve a Telegram group/channel by exact/partial title, username, or ID."""
    if group_query.lstrip("-").isdigit():
        return await client.get_entity(int(group_query))

    if group_query.startswith("@") or "t.me/" in group_query:
        return await client.get_entity(group_query)

    target_lower = group_query.lower()
    async for dialog in client.iter_dialogs():
        if dialog.name and dialog.name.lower() == target_lower:
            return dialog.entity

    async for dialog in client.iter_dialogs():
        if dialog.name and target_lower in dialog.name.lower():
            return dialog.entity

    raise ValueError(
        f"Could not find Telegram group matching '{group_query}'. "
        "Make sure your account is a member of this group."
    )


def handle_matched_job(
    job: dict[str, Any],
    raw_message: str,
    profile: dict[str, Any],
    user_prompt: str,
    api_key: str,
    sender: str,
    app_password: str,
    dry_run: bool,
    short: bool,
    auto_yes: bool,
    email_only: bool = False,
    forms_only: bool = False,
) -> dict[str, str] | None:
    """Route a matched job to email outreach, form automation, or dry-run preview."""
    company = str(job.get("company", "")).strip() or "Unknown Company"
    role = str(job.get("role", "")).strip() or "Software Role"
    compensation = str(job.get("compensation", "")).strip() or "Not mentioned"
    recipient_email = str(job.get("recipient_email", "")).strip()
    recipient_name = str(job.get("recipient_name", "")).strip()
    apply_url = str(job.get("apply_url", "")).strip()
    jd_url = str(job.get("jd_url", "")).strip()
    reason = str(job.get("reason", "")).strip()

    if email_only and not recipient_email:
        return None
    if forms_only and (recipient_email or not apply_url):
        return None

    print(f"\n[MATCH] {company} — {role}")
    if reason:
        print(f"  Why:   {reason}")
    if jd_url:
        print(f"  JD:    {jd_url}")
    if apply_url:
        print(f"  Form:  {apply_url}")
    if recipient_email:
        print(f"  Email: {recipient_email}")

    if dry_run:
        return None

    sent_record: dict[str, str] | None = None
    if recipient_email:
        context = (
            f"Company: {company}\nRole: {role}\nJD URL: {jd_url}\n\n"
            f"Original Post:\n{raw_message}"
        )
        email_data = generate_email(
            user_prompt=user_prompt,
            profile=profile,
            recipient=recipient_email,
            context=context,
            api_key=api_key,
            recipient_name=recipient_name,
            short=short,
        )
        print("\n--- Generated Email Preview ---")
        print(f"To:      {recipient_email}")
        print(f"Subject: {email_data['subject']}")
        print(email_data["plain_text"])
        print("-------------------------------")

        if auto_yes or input("Send this email? [y/N]: ").strip().lower() in {"y", "yes"}:
            send_smtp_email(
                sender=sender,
                app_password=app_password,
                recipient=recipient_email,
                subject=email_data["subject"],
                plain_text=email_data["plain_text"],
                html_body=email_data["html_body"],
                attachment_path=None,
            )
            print(f"Sent email to {recipient_email}")
            sent_record = {
                "company": company,
                "sent_to": recipient_email,
                "compensation": compensation,
                "role": role,
            }
        else:
            print("Skipped sending email.")

    if apply_url and not email_only:
        if auto_yes or input(f"Open application form in browser ({apply_url})? [y/N]: ").strip().lower() in {"y", "yes"}:
            subprocess.run(
                [sys.executable, str(BASE_DIR / "scripts" / "apply_form.py"), apply_url],
                check=False,
            )
        else:
            print("Skipped opening form.")

    return sent_record


async def run_scan_cycle(
    args: argparse.Namespace,
    api_id: int,
    api_hash: str,
    group_name: str,
    sender: str,
    app_password: str,
    api_key: str,
    profile: dict[str, Any],
    user_prompt: str,
    seen: dict[str, set],
) -> None:
    """Connect to Telegram, scan recent messages once (or watch live), and send summary."""
    sent_records: list[dict[str, str]] = []
    session_string = os.getenv("TELEGRAM_SESSION_STRING", "").strip()
    session_target: Any = StringSession(session_string) if session_string else str(SESSION_PATH)
    client = TelegramClient(session_target, api_id, api_hash)
    await client.start()

    try:
        entity = await find_target_entity(client, group_name)
        print(f"Connected to group: {getattr(entity, 'title', group_name)}")
        print(f"Fetching last {args.limit} messages (skipping newest {args.skip})...")
        messages = await client.get_messages(entity, limit=args.limit)
        target_messages = list(reversed(messages[args.skip :] if args.skip > 0 else messages))
        if not args.watch:
            # Release the SQLite session lock immediately before running LLM inference
            await client.disconnect()

        def is_candidate_text(text: str) -> bool:
            if args.email_only:
                return bool(re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", text))
            if args.forms_only:
                return bool(re.search(r"https?://", text, re.IGNORECASE))
            return bool(re.search(r"(https?://|@|role|company|hiring|referral|batch)", text, re.IGNORECASE))

        def process_message(msg_id: int, text: str) -> None:
            if not text or not text.strip():
                return
            if not args.dry_run and msg_id in seen["messages"]:
                return
            if not is_candidate_text(text):
                if not args.dry_run:
                    seen["messages"].add(msg_id)
                    save_seen_state(seen)
                return

            jobs = parse_jobs_with_gemini(text, profile, api_key)
            for idx, job in enumerate(jobs):
                rec_email = str(job.get("recipient_email", "")).strip().lower()
                dedup_target = (
                    str(job.get("apply_url", "")).strip()
                    or rec_email
                    or f"{msg_id}:{idx}"
                )
                key = f"{msg_id}:{dedup_target}"
                email_key = f"email:{rec_email}" if rec_email else ""
                if key in seen["jobs"] or (email_key and email_key in seen["jobs"]):
                    continue

                sent_rec = handle_matched_job(
                    job=job,
                    raw_message=text,
                    profile=profile,
                    user_prompt=user_prompt,
                    api_key=api_key,
                    sender=sender,
                    app_password=app_password,
                    dry_run=args.dry_run,
                    short=args.short,
                    auto_yes=args.yes,
                    email_only=args.email_only,
                    forms_only=args.forms_only,
                )
                if sent_rec is not None:
                    sent_records.append(sent_rec)
                if not args.dry_run:
                    seen["jobs"].add(key)
                    if email_key:
                        seen["jobs"].add(email_key)
                    save_seen_state(seen)

            if not args.dry_run:
                seen["messages"].add(msg_id)
                save_seen_state(seen)

        unseen_messages = [
            msg for msg in target_messages
            if (msg.message or "").strip() and (args.dry_run or msg.id not in seen["messages"])
        ]
        candidates = []
        for msg in unseen_messages:
            if is_candidate_text(msg.message or ""):
                candidates.append(msg)
            elif not args.dry_run:
                seen["messages"].add(msg.id)
        if not args.dry_run and unseen_messages:
            save_seen_state(seen)

        print(
            f"Found {len(candidates)} new candidate message(s) "
            f"(out of {len(unseen_messages)} unseen / {len(target_messages)} fetched)..."
        )
        provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
        for idx, msg in enumerate(candidates, 1):
            print(f"[{idx}/{len(candidates)}] Checking msg {msg.id}...", flush=True)
            try:
                process_message(msg.id, msg.message or "")
            except Exception as exc:
                print(f"[WARN] Skipped msg {msg.id} due to error: {exc}")
            if provider not in {"lmstudio", "lm_studio", "local"}:
                await asyncio.sleep(4.2)  # Stay within free-tier rate limits

        if args.watch:
            print("Watching for new messages... (Press Ctrl+C to stop)")

            @client.on(events.NewMessage(chats=entity))
            async def on_new_message(event):
                process_message(event.message.id, event.message.message or "")

            await client.run_until_disconnected()
    finally:
        if not args.dry_run and sent_records:
            summary_to = os.getenv("SUMMARY_EMAIL", "souravhr94@gmail.com").strip()
            send_summary_report(
                sender=sender,
                app_password=app_password,
                sent_records=sent_records,
                summary_to=summary_to,
            )
        if client.is_connected():
            await client.disconnect()


async def run_scanner(args: argparse.Namespace) -> None:
    """Run Telegram scanner once or repeatedly every --interval minutes."""
    api_id, api_hash, default_group = load_telegram_credentials()
    group_name = args.group or default_group

    sender, app_password, _, api_key = load_email_config(require_smtp=not args.dry_run)
    profile, user_prompt = load_inputs(PROFILE_PATH, PROMPT_PATH)
    seen = load_seen_state()

    if args.interval <= 0:
        await run_scan_cycle(
            args=args,
            api_id=api_id,
            api_hash=api_hash,
            group_name=group_name,
            sender=sender,
            app_password=app_password,
            api_key=api_key,
            profile=profile,
            user_prompt=user_prompt,
            seen=seen,
        )
        return

    print(
        f"Starting periodic referral scanner for '{group_name}' "
        f"every {args.interval} minute(s). Press Ctrl+C to stop."
    )
    while True:
        now_str = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        print(f"\n[{now_str}] Running scheduled scan...", flush=True)
        try:
            await run_scan_cycle(
                args=args,
                api_id=api_id,
                api_hash=api_hash,
                group_name=group_name,
                sender=sender,
                app_password=app_password,
                api_key=api_key,
                profile=profile,
                user_prompt=user_prompt,
                seen=seen,
            )
        except Exception as exc:
            print(f"[WARN] Scan cycle failed: {exc}", flush=True)

        print(f"Sleeping for {args.interval} minute(s) until next scan...", flush=True)
        await asyncio.sleep(args.interval * 60)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Scan a Telegram group for relevant jobs and route to email/form automation."
    )
    parser.add_argument(
        "--group",
        default="",
        help="Telegram group title, @username, or chat ID (default: 'Premium Membership Group' or TELEGRAM_GROUP)",
    )
    parser.add_argument(
        "--limit",
        type=int,
        default=20,
        help="Number of recent messages to scan (default: 20)",
    )
    parser.add_argument(
        "--skip",
        type=int,
        default=0,
        help="Skip the newest N messages (e.g. --skip 5)",
    )
    parser.add_argument(
        "--email-only",
        action="store_true",
        help="Only process posts that contain an email address; ignore form-only posts",
    )
    parser.add_argument(
        "--forms-only",
        action="store_true",
        help="Only process non-email posts that have an application/form URL",
    )
    parser.add_argument(
        "--watch",
        action="store_true",
        help="Keep listening for new messages after scanning history",
    )
    parser.add_argument(
        "--interval",
        type=float,
        default=0,
        help="Poll for new messages every N minutes (e.g. --interval 10). 0 runs once.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Only print matched jobs without sending emails or opening Playwright",
    )
    parser.add_argument(
        "--short",
        action="store_true",
        help="Use compact 120-160 word emails when sending",
    )
    parser.add_argument(
        "--yes",
        action="store_true",
        help="Auto-confirm sending emails / opening forms without prompting",
    )
    args = parser.parse_args()
    if args.email_only and args.forms_only:
        parser.error("Cannot use --email-only and --forms-only together.")
    try:
        asyncio.run(run_scanner(args))
    except KeyboardInterrupt:
        print("\nScanner stopped.")


if __name__ == "__main__":
    main()
