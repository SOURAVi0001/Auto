from __future__ import annotations

import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from connect_service import generate_connection_note
from linkedin_email_sender import (
    BASE_DIR,
    PROFILE_PATH,
    load_linkedin_email_config,
    send_for_linkedin_post,
    send_linkedin_summary_report,
    send_smtp,
)
from llm_client import generate_json_text


CONTEXT_PATH = BASE_DIR / "prompts" / "candidate_context.md"
APPLIED_LOG_PATH = BASE_DIR / "data" / "linkedin_applied.json"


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
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self._send_json(200, {"ok": True})

    def do_GET(self) -> None:
        if self.path == "/health":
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
    os.environ.setdefault("LLM_PROVIDER", "lmstudio")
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
