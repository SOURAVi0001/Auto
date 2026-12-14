from __future__ import annotations

import json
import os
import re
from typing import Any, Callable

from llm_client import generate_json_text_with_openrouter_pool

MAX_NOTE_LENGTH = 280
PREFERRED_MIN_LENGTH = 230
PREFERRED_MAX_LENGTH = 275

SENDER_CONTEXT = """
Name: Sourav
Education:
- B.Tech in Computer Science Engineering, IIIT Bhopal (Graduated in 2026).
- Note on campus: IIIT Bhopal's campus was hosted at NIT Bhopal/MANIT. Never imply Sourav is an NIT Bhopal or MANIT alumnus.

Professional Summary:
- Full-Stack and AI Systems Engineer.
- 1.3+ years of software engineering experience (ALWAYS use 1.3+ years; NEVER use 1.7+ years).
- Experience building production-grade applications, backend systems, distributed systems, and AI-powered applications.

Technical Skills:
- Languages: Python, C++, JavaScript, TypeScript, Go.
- Frontend: React, Next.js, Tailwind CSS.
- Backend: Node.js, Express.js, FastAPI, REST APIs, WebSockets.
- Databases: PostgreSQL, MongoDB, MySQL, Redis.
- AI: RAG, LangChain, LangGraph, AI Agents, Vector Databases, LLM Evaluation.
- Infrastructure: AWS, Docker, Kubernetes, CI/CD.

Professional Experience:
1. Streebo — Full Stack Engineer: Multi-stage RAG pipelines, intent-based query classification, LLM-as-a-Judge evaluation, prompt validation and injection checks.
2. Acowale — Software Development Intern: Redis caching and asynchronous processing, backend performance optimization, frontend performance optimization.
3. KT-20 Canada — Full-Stack Intern: Full-stack application development, API performance optimization, JWT and OAuth 2.0 authentication.

Projects:
- Quick AI: AI-powered career platform using React, Node.js, Redis, BullMQ, PostgreSQL, Docker.
- Fizzi AI: RAG-based career assistant using Python, FastAPI, FAISS, PostgreSQL.

Achievements:
- LeetCode Knight (peak rating 1947), 1,000+ DSA problems solved, CodeChef 3-star.
""".strip()


def extract_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object from raw LLM text, stripping optional markdown fences."""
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


def has_sufficient_profile_data(profile: dict[str, Any]) -> bool:
    """Return True if the extracted LinkedIn profile has enough data for personalization."""
    if not isinstance(profile, dict):
        return False
    name = str(profile.get("full_name", "")).strip()
    if not name:
        return False
    has_headline = bool(str(profile.get("headline", "")).strip())
    has_about = bool(str(profile.get("about", "")).strip())
    has_exp = bool(profile.get("experiences"))
    has_act = bool(profile.get("activities"))
    has_edu = bool(profile.get("education"))
    has_company = bool(str(profile.get("current_company", "")).strip())
    has_skills = bool(profile.get("skills"))
    has_full_text = len(str(profile.get("full_profile_text", "")).strip()) > 40
    return has_headline or has_about or has_exp or has_act or has_edu or has_company or has_skills or has_full_text


def _format_recipient_profile(profile: dict[str, Any]) -> str:
    """Format extracted LinkedIn profile fields into a structured prompt block."""
    experiences = profile.get("experiences") or []
    activities = profile.get("activities") or []
    education = profile.get("education") or []
    skills = profile.get("skills") or []

    payload = {
        "header": {
            "full_name": str(profile.get("full_name", "")).strip(),
            "headline": str(profile.get("headline", "")).strip(),
            "current_designation": str(profile.get("current_designation", "")).strip(),
            "current_company": str(profile.get("current_company", "")).strip(),
            "location": str(profile.get("location", "")).strip(),
            "profile_url": str(profile.get("profile_url", "")).strip(),
        },
        "about": str(profile.get("about", "")).strip()[:2500],
        "experiences_highest_priority": experiences[:8],
        "recent_activity_and_posts": activities[:6],
        "education_secondary": education[:4],
        "skills_secondary": skills[:15],
        "complete_profile_text": str(profile.get("full_profile_text", "")).strip()[:7500],
    }
    return json.dumps(payload, indent=2, ensure_ascii=False)


def _build_generation_prompt(
    profile: dict[str, Any],
    previous_angle: str = "",
    previous_note: str = "",
    max_length: int = MAX_NOTE_LENGTH,
) -> str:
    """Construct the prompt for analyzing the recipient and generating one note."""
    regenerate_block = ""
    if previous_angle or previous_note:
        regenerate_block = f"""
REGENERATION INSTRUCTION:
The user wants a fresh alternative note.
Previously used angle: "{previous_angle}"
Previously generated note: "{previous_note}"
Choose a DIFFERENT relevant personalization angle from the recipient's profile if another strong detail exists, and write a fresh note.
""".strip()

    return f"""
You are writing a single personalized LinkedIn connection request note on behalf of Sourav.

=== SENDER BACKGROUND (USE ONLY RELEVANT PARTS) ===
{SENDER_CONTEXT}

=== RECIPIENT LINKEDIN PROFILE ===
{_format_recipient_profile(profile)}

=== STEP 1: PROFILE ANALYSIS ===
Carefully read ALL THREE of the recipient's key sections before writing:
- About section (`about`)
- Experience section (`experiences_highest_priority`)
- Recent Posts / Activity (`recent_activity_and_posts`)
(Education and Skills are secondary.)

Analyze:
1. What they currently do, what systems/products/hiring they own, and what they highlight in their About section.
2. Their most impactful work or career progression in Experience.
3. Any notable recent posts, insights, or hiring announcements in Activity (distinguish original posts from reposts).
4. The SINGLE strongest, most genuine detail from their About, Experience, or Recent Posts to appreciate and connect over.

Do NOT try to mention everything. Pick ONE specific, concrete detail from their About, Experience, or Recent Posts and genuinely appreciate their work on it.
Never fabricate missing profile details or sender experience.
Never use "1.7+" years — ALWAYS use "1.3+" years.

=== STEP 2: PERSONALIZATION STRATEGY BY RECIPIENT TYPE ===
- Recruiters & Talent Acquisition: Prioritize their current company, engineering hiring responsibilities, and relevant hiring posts. Introduce Sourav as: "I'm a 2026 CSE graduate from IIIT Bhopal with 1.3+ years' experience in backend, full-stack and AI systems." Mention a specific opening only if one is present; do not assume every recruiter has an opening.
- Engineering Managers, Senior Engineers, Tech Leads: Prioritize engineering leadership, technical expertise, systems/architecture/AI-ML they build, and career progression. Introduce Sourav as: "I'm a Full-Stack and AI Systems Engineer with 1.3+ years' experience." Do NOT ask for a referral.
- Founders & CTOs: Prioritize their product, what their company is building, technical vision, or AI/product engineering initiatives. Avoid generic flattery like "Your entrepreneurial journey is inspiring." Mention something specific about their product or company.
- Active Hiring Opportunities: If they shared a relevant opening, name the exact role and company, match it to Sourav's actual relevant skills/experience without overclaiming, and express interest.
- Same-Batch Graduates & Peers: Use a friendly, conversational tone (e.g., "Hey [First Name]") and highlight shared technical interests, achievements, or career paths.
- Shared IIIT Bhopal / MANIT Connection: If the recipient studied at NIT Bhopal / MANIT, you may note: "I'm from IIIT Bhopal (MANIT campus)." NEVER imply Sourav is an NIT Bhopal or MANIT alumnus.

=== STEP 3: CONNECTION NOTE WRITING RULES (CRITICAL FOR HUMAN TONE) ===
- Generate EXACTLY ONE short, natural, to-the-point LinkedIn note.
- Strict maximum length: {max_length} characters (including spaces and punctuation).
- Ideal length: 170–255 characters. Do NOT pad with fluff just to make it longer.
- Structure:
  1. Simple greeting ("Hi [First Name] Sir," / "Hi [First Name] Ma'am,", or "Hey [First Name]," for peers).
  2. Genuine, specific appreciation of their work, expertise, or recent post drawn from their About, Experience, or Activity (e.g. "Really liked your post on...", "Great work building...", "Admire your work leading..."). Keep it grounded in a real detail, never vague flattery.
  3. Brief, grounded intro of Sourav (only relevant parts, no buzzword dumping).
  4. Simple closing ("Would love to connect!" unless context calls for another natural closing).

STRICT ANTI-AI / NO-FLUFF RULES:
- Write like a real software engineer sending a quick, thoughtful note — direct, plain, and human.
- NEVER use robotic/AI phrases such as: "I would love to connect and discuss", "advanced architecture patterns", "in the cloud space", "complex enterprise systems", "impressive background", "resonated with me", "shared interest in", "aligns with my", "leverage", "delve", "testament", "inspiring journey", or "I noticed your work on".
- Prefer plain, direct phrasing: "Saw your post on...", "Liked your take on...", "Saw you're leading...", "Your microservices work at Resideo caught my eye."
- Use contractions naturally ("I'm", "you're", "it's").
- Honorifics (MANDATORY): Always address the recipient respectfully using "Sir" or "Ma'am" in the greeting (e.g., "Hi Bibek Sir," or "Hi Ranjitha Ma'am,"). Only use a casual peer greeting without Sir/Ma'am if they are clearly a same-batch student/recent peer.
- Do not repeat their career history or list all of Sourav's skills/projects.

GOOD HUMAN EXAMPLES (match this directness, never copy verbatim):
- "Hi Bibek Sir, really liked your post on consistent hashing and your microservices work at Resideo. I'm a Full-Stack and AI Systems Engineer with 1.3+ years' experience in backend & RAG pipelines. Would love to connect!"
- "Hi Ranjitha Ma'am, saw you lead Talent Acquisition at FM. I'm a 2026 CSE graduate from IIIT Bhopal with 1.3+ years' experience in backend, full-stack and AI systems. Would love to connect!"
- "Hi Rohan Sir, saw your team at AcmeAI is shipping multi-agent workflows. I'm a Full-Stack & AI Engineer (1.3+ yrs exp, mostly FastAPI & LangGraph). Would love to connect!"

{regenerate_block}

Return ONLY a valid JSON object with this exact schema (use "" if role or company is unknown, never "None" or "N/A"):
{{
  "recipient_name": "First name",
  "recipient_role": "Current designation",
  "recipient_company": "Current company",
  "personalization_angle": "Selected reason to connect",
  "connection_note": "Final personalized note (<= {max_length} characters)",
  "character_count": 250,
  "within_limit": true
}}
""".strip()


def _build_shorten_prompt(
    note: str,
    actual_length: int,
    personalization_angle: str,
    max_length: int = MAX_NOTE_LENGTH,
) -> str:
    """Ask the LLM to shorten an over-limit note without losing its personalization angle."""
    preferred_max = min(PREFERRED_MAX_LENGTH, max(50, max_length - 5))
    preferred_min = min(PREFERRED_MIN_LENGTH, max(40, preferred_max - 45))
    return f"""
The following LinkedIn connection note is {actual_length} characters long, which EXCEEDS the strict {max_length}-character limit.

Current note ({actual_length} chars):
"{note}"

Personalization angle to preserve:
"{personalization_angle}"

Rewrite this note so that:
1. It is strictly <= {max_length} characters (aim for {preferred_min}–{preferred_max} characters, counting all spaces and punctuation).
2. It preserves the specific personalization detail and natural human tone.
3. It keeps "1.3+" years if experience duration is mentioned (never 1.7+).
4. It ends with a natural closing such as "Would love to connect!".

Return ONLY JSON:
{{
  "connection_note": "Shortened note <= {max_length} chars"
}}
""".strip()


def _clean_field(val: Any) -> str:
    s = str(val or "").strip()
    if s.lower() in {"none", "null", "n/a", "na", "unknown", "not mentioned", "-"}:
        return ""
    return s


def _normalize_result(
    raw_result: dict[str, Any],
    profile: dict[str, Any],
    note: str,
    max_length: int = MAX_NOTE_LENGTH,
) -> dict[str, Any]:
    """Build the final validated response with independently computed character count."""
    full_name = _clean_field(profile.get("full_name", ""))
    first_name = full_name.split()[0] if full_name else ""
    recipient_name = _clean_field(raw_result.get("recipient_name", "")) or first_name
    recipient_role = (
        _clean_field(raw_result.get("recipient_role", ""))
        or _clean_field(profile.get("current_designation", ""))
        or _clean_field(profile.get("headline", ""))
    )
    recipient_company = (
        _clean_field(raw_result.get("recipient_company", ""))
        or _clean_field(profile.get("current_company", ""))
    )
    angle = _clean_field(raw_result.get("personalization_angle", ""))
    actual_count = len(note)

    return {
        "recipient_name": recipient_name,
        "recipient_role": recipient_role,
        "recipient_company": recipient_company,
        "personalization_angle": angle,
        "connection_note": note,
        "character_count": actual_count,
        "within_limit": 0 < actual_count <= max_length,
    }


def generate_connection_note(
    payload: dict[str, Any],
    llm_fn: Callable[[str], str] | None = None,
) -> dict[str, Any]:
    """Analyze a LinkedIn profile and generate a validated <=280-char connection note."""
    profile = payload.get("profile") if isinstance(payload.get("profile"), dict) else payload
    if not has_sufficient_profile_data(profile):
        raise ValueError("Unable to extract sufficient profile information.")

    previous_angle = str(payload.get("previous_angle", "")).strip()
    previous_note = str(payload.get("previous_note", "")).strip()
    raw_max_len = payload.get("max_length")
    max_length = MAX_NOTE_LENGTH
    if raw_max_len is not None:
        try:
            max_length = min(MAX_NOTE_LENGTH, max(50, int(raw_max_len)))
        except (TypeError, ValueError):
            max_length = MAX_NOTE_LENGTH

    def call_llm(prompt_text: str) -> str:
        if llm_fn is not None:
            return llm_fn(prompt_text)
        return generate_json_text_with_openrouter_pool(prompt_text)

    prompt = _build_generation_prompt(
        profile,
        previous_angle=previous_angle,
        previous_note=previous_note,
        max_length=max_length,
    )
    raw = call_llm(prompt)
    parsed = extract_json_object(raw)
    note = str(parsed.get("connection_note", "")).strip()
    angle = str(parsed.get("personalization_angle", "")).strip()

    # Independently validate length; ask LLM to shorten rather than silently truncating.
    for _ in range(3):
        if 0 < len(note) <= max_length:
            break
        if not note:
            raw_retry = call_llm(prompt)
            parsed = extract_json_object(raw_retry)
            note = str(parsed.get("connection_note", "")).strip()
            angle = str(parsed.get("personalization_angle", "")).strip() or angle
            continue

        shorten_prompt = _build_shorten_prompt(note, len(note), angle, max_length=max_length)
        shortened_raw = call_llm(shorten_prompt)
        shortened_parsed = extract_json_object(shortened_raw)
        candidate = str(shortened_parsed.get("connection_note", "")).strip()
        if candidate:
            note = candidate

    if not note:
        raise RuntimeError("Generation failed: model returned an empty connection note.")

    return _normalize_result(parsed, profile, note, max_length=max_length)
