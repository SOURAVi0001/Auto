from __future__ import annotations

import hmac
import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from dotenv import load_dotenv

from connect_service import generate_connection_note
from linkedin_email_sender import (
    BASE_DIR,
    PROFILE_PATH,
    load_linkedin_email_config,
    send_connection_summary_report,
    send_for_linkedin_post,
    send_linkedin_summary_report,
    send_smtp,
)
from llm_client import generate_json_text


CONTEXT_PATH = BASE_DIR / "prompts" / "candidate_context.md"
APPLIED_LOG_PATH = BASE_DIR / "data" / "linkedin_applied.json"
CONNECT_LOG_PATH = BASE_DIR / "data" / "connect_sent.json"
_CONNECT_LOG_LOCK = threading.Lock()
_TELEGRAM_SCAN_LOCK = threading.Lock()


def _now_in_summary_tz() -> datetime:
    tz_name = os.getenv("SUMMARY_TIMEZONE", "Asia/Kolkata").strip() or "Asia/Kolkata"
    try:
        return datetime.now(ZoneInfo(tz_name))
    except Exception:
        return datetime.now()


def _load_connect_log() -> dict[str, Any]:
    if not CONNECT_LOG_PATH.exists():
        return {"days": {}, "sent_dates": []}
    try:
        data = json.loads(CONNECT_LOG_PATH.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            days = data.get("days") if isinstance(data.get("days"), dict) else {}
            sent_dates = data.get("sent_dates") if isinstance(data.get("sent_dates"), list) else []
            return {"days": days, "sent_dates": sent_dates}
    except json.JSONDecodeError:
        pass
    return {"days": {}, "sent_dates": []}


def _save_connect_log(data: dict[str, Any]) -> None:
    CONNECT_LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    CONNECT_LOG_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def _record_connect_sent(entry: dict[str, Any]) -> int:
    """Persist a sent LinkedIn connection request for today's 12 AM summary email."""
    now = _now_in_summary_tz()
    day_str = now.strftime("%Y-%m-%d")
    profile_url = str(entry.get("profile_url") or "").strip()
    record = {
        "name": str(entry.get("name") or "Unknown").strip(),
        "profile_url": profile_url,
        "company": str(entry.get("company") or "").strip(),
        "time": now.strftime("%H:%M:%S"),
    }
    with _CONNECT_LOG_LOCK:
        data = _load_connect_log()
        day_list = data["days"].setdefault(day_str, [])
        if profile_url and any(r.get("profile_url") == profile_url for r in day_list):
            return len(day_list)
        day_list.append(record)
        _save_connect_log(data)
        return len(day_list)


def _send_daily_connect_summary(day_str: str = "", force: bool = False) -> dict[str, Any]:
    """Send the daily table-format connection summary email if not already sent for that day."""
    target_day = day_str or _now_in_summary_tz().strftime("%Y-%m-%d")
    with _CONNECT_LOG_LOCK:
        data = _load_connect_log()
        if not force and target_day in data.get("sent_dates", []):
            return {"ok": True, "skipped": True, "date": target_day, "count": len(data["days"].get(target_day, []))}
        records = list(data["days"].get(target_day, []))

    summary_to = os.getenv("SUMMARY_EMAIL", "souravhr94@gmail.com").strip() or "souravhr94@gmail.com"
    send_connection_summary_report(records, date_label=target_day, summary_to=summary_to)

    with _CONNECT_LOG_LOCK:
        data = _load_connect_log()
        if target_day not in data["sent_dates"]:
            data["sent_dates"].append(target_day)
            _save_connect_log(data)
    return {"ok": True, "skipped": False, "date": target_day, "count": len(records)}


def _run_telegram_email_scan() -> dict[str, Any]:
    """Run scan_telegram.py --email-only --yes to scan new messages and send outreach emails."""
    api_id = os.getenv("YOUR_API_ID", "").strip()
    api_hash = os.getenv("YOUR_API_HASH", "").strip()
    session_string = os.getenv("TELEGRAM_SESSION_STRING", "").strip()
    session_file = BASE_DIR / ".telegram_session.session"
    if not api_id or not api_hash or (not session_string and not session_file.exists()):
        msg = "Telegram scan skipped: missing YOUR_API_ID, YOUR_API_HASH, or TELEGRAM_SESSION_STRING/.telegram_session.session"
        print(f"[Scheduler] {msg}")
        return {"ok": False, "skipped": True, "reason": msg}

    if not _TELEGRAM_SCAN_LOCK.acquire(blocking=False):
        return {"ok": True, "skipped": True, "reason": "Telegram scan already running"}

    try:
        limit = os.getenv("TELEGRAM_SCAN_LIMIT", "20").strip() or "20"
        cmd = [sys.executable, str(BASE_DIR / "scripts" / "scan_telegram.py"), "--email-only", "--yes", "--limit", limit]
        proc = subprocess.run(cmd, cwd=str(BASE_DIR), capture_output=True, text=True, timeout=600)
        print(f"[Scheduler] Telegram scan exited with {proc.returncode}")
        if proc.stdout:
            print(proc.stdout[-1200:])
        if proc.stderr:
            print(proc.stderr[-800:])
        return {"ok": proc.returncode == 0, "returncode": proc.returncode}
    finally:
        _TELEGRAM_SCAN_LOCK.release()


def _daily_connect_summary_loop() -> None:
    """Sleep until 12:00 AM daily and send the previous day's connection request summary."""
    while True:
        now = _now_in_summary_tz()
        next_midnight = (now + timedelta(days=1)).replace(hour=0, minute=0, second=5, microsecond=0)
        wait_sec = max(5.0, (next_midnight - now).total_seconds())
        time.sleep(wait_sec)
        yesterday = (_now_in_summary_tz() - timedelta(days=1)).strftime("%Y-%m-%d")
        try:
            res = _send_daily_connect_summary(yesterday, force=False)
            print(f"[Scheduler] 12 AM connection summary result for {yesterday}: {res}")
        except Exception as exc:
            print(f"[Scheduler] 12 AM connection summary failed: {exc}")


def _hourly_telegram_scan_loop() -> None:
    """Run Telegram email-only scan every 1 hour."""
    interval_sec = max(60, int(os.getenv("TELEGRAM_SCAN_INTERVAL_SEC", "3600")))
    while True:
        try:
            _run_telegram_email_scan()
        except Exception as exc:
            print(f"[Scheduler] Hourly Telegram scan failed: {exc}")
        time.sleep(interval_sec)


def _start_schedulers() -> None:
    enabled = os.getenv("ENABLE_SCHEDULERS", "true").strip().lower() not in {"0", "false", "no"}
    if not enabled:
        print("[Scheduler] Background schedulers disabled (ENABLE_SCHEDULERS=false)")
        return
    threading.Thread(target=_daily_connect_summary_loop, daemon=True, name="daily-12am-summary").start()
    threading.Thread(target=_hourly_telegram_scan_loop, daemon=True, name="hourly-telegram-scan").start()
    print("[Scheduler] Started 12:00 AM connection summary & 1-hour Telegram email scan threads")


def _load_profile_and_context() -> tuple[dict[str, Any], str]:
    profile = json.loads(PROFILE_PATH.read_text(encoding="utf-8"))
    extra = CONTEXT_PATH.read_text(encoding="utf-8") if CONTEXT_PATH.exists() else ""
    return profile, extra


def _extract_json(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        data = json.loads(cleaned, strict=False)
    except json.JSONDecodeError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            data = json.loads(cleaned[start : end + 1], strict=False)
        else:
            raise
    return data if isinstance(data, dict) else {}


def analyze_feed_post(payload: dict[str, Any]) -> dict[str, Any]:
    """Check if a LinkedIn feed post is a relevant job and extract email/link."""
    post_text = str(payload.get("text", "")).strip()
    if not post_text:
        return {"relevant": False}

    profile, _ = _load_profile_and_context()
    prompt = f"""
Analyze this LinkedIn feed post for Sourav Pander (2026 B.Tech CSE graduate from IIIT Bhopal, 1.3+ yrs experience in SDE, Backend, Full-Stack, AI/ML, RAG, Python, Node.js, React, PostgreSQL).

Post Text:
{post_text[:4000]}

Return ONLY JSON:
{{
  "relevant": true/false,
  "company": "...",
  "role": "...",
  "recipient_email": "email if post asks to email resume, else ''",
  "recipient_name": "person name if clear, else ''",
  "compensation": "stipend/CTC/salary if mentioned, else 'Not mentioned'",
  "apply_url": "application URL if any, else ''",
  "reason": "short 1-line reason"
}}
Only mark relevant=true if it is an actual hiring/referral post suitable for a 2026 grad / 0-2 yrs SDE/Backend/Full-Stack/AI/ML role.
"""
    raw = generate_json_text(prompt, api_key=os.getenv("GEMINI_API_KEY", ""))
    return _extract_json(raw)


def score_job(payload: dict[str, Any]) -> dict[str, Any]:
    """Score whether a LinkedIn Jobs listing matches Sourav's profile."""
    title = str(payload.get("title", "")).strip()
    company = str(payload.get("company", "")).strip()
    jd_text = str(payload.get("jd", "")).strip()

    prompt = f"""
Evaluate if this job matches Sourav Pander:
- 2026 B.Tech CSE graduate (IIIT Bhopal), 1.3+ years experience
- Roles: SDE / Software Engineer / Backend / Full-Stack / AI / ML / Data Engineer
- Reject: 3+ years strictly required, non-tech, sales, HR, support, operations

Job Title: {title}
Company: {company}
Job Description:
{jd_text[:5000]}

Return ONLY JSON:
{{
  "relevant": true/false,
  "compensation": "CTC/salary range if mentioned in JD, else 'Not mentioned'",
  "reason": "1-line reason"
}}
"""
    raw = generate_json_text(prompt, api_key=os.getenv("GEMINI_API_KEY", ""))
    return _extract_json(raw)


def answer_form_questions(payload: dict[str, Any]) -> dict[str, Any]:
    """Generate answers for LinkedIn Easy Apply or external portal form fields."""
    company = str(payload.get("company", "")).strip()
    role = str(payload.get("role", "")).strip()
    jd_text = str(payload.get("jd", "")).strip()
    fields = payload.get("fields", [])

    profile, extra_context = _load_profile_and_context()
    prompt = f"""
You are filling out a job application form for Sourav Pander.

APPLICANT PROFILE:
{json.dumps(profile, indent=2)}

DETAILED CANDIDATE CONTEXT:
{extra_context[:8000]}

TARGET JOB:
Company: {company}
Role: {role}
Job Description:
{jd_text[:3500]}

FORM FIELDS TO FILL (each has id, label, type, options):
{json.dumps(fields, indent=2)}

MANDATORY COMPENSATION & EXPERIENCE RULES:
- Current / Previous CTC: 4.5 LPA (if the field expects a pure number in INR, use 450000; if in LPA, use 4.5).
- Expected CTC: If the company/JD explicitly discloses a salary range higher than 12 LPA, choose the higher bracket. Otherwise use 12 LPA (if pure number in INR, use 1200000; if in LPA, use 12).
- Years of experience: 1.3+ years (if numeric integer required, use 1; if decimal, use 1.3).
- Notice period: Immediate / 0 days.
- For select/radio fields, pick the EXACT string from "options" that best fits.
- For yes/no work authorization or relocation questions in India, answer Yes.
- For open-ended technical/project questions, write concise, grounded 2-3 sentence answers using the candidate context.

Return ONLY a JSON object with key "answers" mapping each field's "id" to its answer string:
{{"answers": {{"<field_id>": "<answer>", ...}}}}
"""
    raw = generate_json_text(prompt, api_key=os.getenv("GEMINI_API_KEY", ""))
    return _extract_json(raw)


def _record_applied(record: dict[str, Any]) -> None:
    APPLIED_LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
    existing: list[dict[str, Any]] = []
    if APPLIED_LOG_PATH.exists():
        try:
            existing = json.loads(APPLIED_LOG_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = []
    existing.append(record)
    APPLIED_LOG_PATH.write_text(json.dumps(existing, indent=2), encoding="utf-8")


class LinkedInBridgeHandler(BaseHTTPRequestHandler):
    """Local HTTP bridge between the Chrome extension and LM Studio / SMTP."""

    def _send_json(self, status: int, data: dict[str, Any]) -> None:
        body = json.dumps(data).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Bridge-Token")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:
        if self.path in {"/", "/health"}:
            self._send_json(
                200,
                {
                    "ok": True,
                    "service": "sde-autoapply-linkedin-bridge",
                    "port": self.server.server_port,
                    "provider": os.getenv("LLM_PROVIDER", "lmstudio"),
                    "model": os.getenv("LMSTUDIO_MODEL", "auto"),
                },
            )
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        expected_token = os.getenv("BRIDGE_TOKEN", "").strip()
        if expected_token:
            provided = self.headers.get("X-Bridge-Token", "").strip()
            if not provided or not hmac.compare_digest(provided, expected_token):
                self._send_json(401, {"error": "Unauthorized: invalid or missing X-Bridge-Token"})
                return
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length > 0 else b"{}"
        try:
            payload = json.loads(raw.decode("utf-8"))
        except json.JSONDecodeError:
            self._send_json(400, {"error": "Invalid JSON body"})
            return

        try:
            if self.path == "/analyze-feed-post":
                self._send_json(200, analyze_feed_post(payload))
            elif self.path == "/send-feed-email":
                res = send_for_linkedin_post(
                    post_text=str(payload.get("post_text", "")),
                    recipient_email=str(payload.get("recipient_email", "")),
                    company=str(payload.get("company", "")),
                    role=str(payload.get("role", "")),
                    recipient_name=str(payload.get("recipient_name", "")),
                    dry_run=bool(payload.get("dry_run", False)),
                )
                if not payload.get("dry_run", False):
                    _record_applied(
                        {
                            "company": payload.get("company", ""),
                            "role": payload.get("role", ""),
                            "sent_to": payload.get("recipient_email", ""),
                            "compensation": payload.get("compensation", "Not mentioned"),
                            "mode": "Feed Email",
                        }
                    )
                self._send_json(200, {"ok": True, "email": res})
            elif self.path == "/score-job":
                self._send_json(200, score_job(payload))
            elif self.path == "/answer-questions":
                self._send_json(200, answer_form_questions(payload))
            elif self.path == "/generate-connect-note":
                self._send_json(200, generate_connection_note(payload))
            elif self.path == "/send-profile-email":
                dry_run = bool(payload.get("dry_run", False))
                recipient_email = str(payload.get("recipient_email", "")).strip()
                if not dry_run and not recipient_email:
                    self._send_json(400, {"error": "recipient_email is required"})
                    return
                profile = payload.get("profile") if isinstance(payload.get("profile"), dict) else {}
                recipient_name = str(payload.get("recipient_name") or profile.get("full_name") or "").strip()
                company = str(payload.get("company") or profile.get("current_company") or "").strip()
                role = str(payload.get("role") or "SDE / AI Engineer").strip()
                prepared = payload.get("prepared_email") if isinstance(payload.get("prepared_email"), dict) else None

                if (
                    not dry_run
                    and prepared
                    and str(prepared.get("subject", "")).strip()
                    and str(prepared.get("plain_text", "")).strip()
                    and str(prepared.get("html_body", "")).strip()
                ):
                    sender, app_password, _ = load_linkedin_email_config(require_smtp=True)
                    res = {
                        "subject": str(prepared["subject"]).strip(),
                        "plain_text": str(prepared["plain_text"]).strip(),
                        "html_body": str(prepared["html_body"]).strip(),
                    }
                    send_smtp(
                        sender=sender,
                        app_password=app_password,
                        recipient=recipient_email,
                        subject=res["subject"],
                        plain_text=res["plain_text"],
                        html_body=res["html_body"],
                    )
                else:
                    designation = str(profile.get("current_designation") or "").strip()
                    headline = str(profile.get("headline") or "").strip()
                    about = str(profile.get("about") or "")[:1500].strip()
                    experiences = profile.get("experiences") or []
                    activities = profile.get("activities") or []
                    skills = profile.get("skills") or []

                    exp_lines = []
                    for e in experiences[:4]:
                        if isinstance(e, dict):
                            title = str(e.get("title") or "").strip()
                            comp = str(e.get("company") or "").strip()
                            desc = str(e.get("description") or "")[:250].strip()
                            line = " @ ".join(p for p in (title, comp) if p)
                            if desc:
                                line = f"{line}: {desc}" if line else desc
                            if line:
                                exp_lines.append(f"- {line}")

                    act_lines = []
                    for a in activities[:3]:
                        if isinstance(a, dict) and a.get("text"):
                            act_lines.append(f"- {str(a['text'])[:250].strip()}")

                    context_parts = [
                        f"REFERRAL / OPPORTUNITY OUTREACH EMAIL FOR: {role} at {company or 'their current company'}.",
                        f"Recipient Name: {recipient_name}" if recipient_name else "",
                        f"Recipient Current Position: {designation or headline}" if (designation or headline) else "",
                        f"Recipient Current Company: {company}" if company else "",
                        f"Recipient Headline: {headline}" if headline else "",
                        f"Recipient About:\n{about}" if about else "",
                        "Recipient Experience:\n" + "\n".join(exp_lines) if exp_lines else "",
                        "Recipient Recent Posts/Activity:\n" + "\n".join(act_lines) if act_lines else "",
                        f"Recipient Skills: {', '.join(str(s) for s in skills[:12])}" if skills else "",
                        (
                            "PERSONALIZATION & REFERRAL INSTRUCTIONS:\n"
                            f"1. Follow the EXACT Telegram job-application email format (Greeting -> Opening -> 3 concise <ul><li> bullets -> Fit & Referral Ask -> Profile links block -> Signature).\n"
                            f"2. Personalize the opening to {recipient_name or 'the recipient'}'s specific role ({designation or headline or 'their role'}) at {company or 'their company'} and any concrete detail from their profile/posts.\n"
                            f"3. Explicitly ask if they could refer Sourav or connect him with the hiring team for {role} opportunities at {company or 'their company'}.\n"
                            "4. Select 3 concise, high-impact bullets from Sourav's real experience (2026 B.Tech CSE graduate from IIIT Bhopal, 1.3+ years' experience) tailored to SDE / AI Engineer roles."
                        ),
                    ]
                    post_text = "\n\n".join(p for p in context_parts if p)
                    res = send_for_linkedin_post(
                        post_text=post_text,
                        recipient_email=recipient_email or "recipient@company.com",
                        company=company,
                        role=role,
                        recipient_name=recipient_name,
                        dry_run=dry_run,
                    )

                if not dry_run:
                    _record_applied(
                        {
                            "company": company or "LinkedIn Profile",
                            "role": role,
                            "sent_to": recipient_email,
                            "compensation": "Not mentioned",
                            "mode": "Profile Email",
                        }
                    )
                self._send_json(200, {"ok": True, "email": res})
            elif self.path == "/log-applied":
                _record_applied(payload)
                self._send_json(200, {"ok": True})
            elif self.path == "/log-connect":
                count = _record_connect_sent(payload)
                self._send_json(200, {"ok": True, "today_count": count})
            elif self.path == "/send-connect-summary":
                day_str = str(payload.get("date", "")).strip()
                force = bool(payload.get("force", True))
                self._send_json(200, _send_daily_connect_summary(day_str, force=force))
            elif self.path == "/run-telegram-scan":
                self._send_json(200, _run_telegram_email_scan())
            elif self.path == "/send-summary":
                records = payload.get("records", [])
                send_linkedin_summary_report(records)
                self._send_json(200, {"ok": True, "count": len(records)})
            else:
                self._send_json(404, {"error": "Unknown endpoint"})
        except Exception as exc:
            self._send_json(500, {"error": str(exc)})


def main() -> None:
    load_dotenv(BASE_DIR / ".env")
    cloud_port = os.getenv("PORT", "").strip()
    os.environ.setdefault("LLM_PROVIDER", "openrouter" if cloud_port else "lmstudio")
    _start_schedulers()

    if cloud_port:
        host = os.getenv("LINKEDIN_BRIDGE_HOST", "0.0.0.0").strip() or "0.0.0.0"
        bound_port = int(cloud_port)
        server = ThreadingHTTPServer((host, bound_port), LinkedInBridgeHandler)
        provider = os.getenv("LLM_PROVIDER", "openrouter")
        print(f"LinkedIn Automator Bridge listening on http://{host}:{bound_port} ({provider})")
        server.serve_forever()
        return

    base_port = int(os.getenv("LINKEDIN_BRIDGE_PORT", "8765"))
    max_attempts = 50
    server = None
    bound_port = base_port

    for offset in range(max_attempts):
        candidate_port = base_port + offset
        try:
            server = ThreadingHTTPServer(("127.0.0.1", candidate_port), LinkedInBridgeHandler)
            bound_port = candidate_port
            break
        except OSError:
            print(f"Port {candidate_port} is already in use, trying {candidate_port + 1}...")

    if server is None:
        raise RuntimeError(
            f"Could not find a free port in range {base_port}-{base_port + max_attempts - 1}"
        )

    provider = os.getenv("LLM_PROVIDER", "lmstudio")
    print(f"LinkedIn Automator Bridge listening on http://127.0.0.1:{bound_port} ({provider})")
    server.serve_forever()


if __name__ == "__main__":
    main()
