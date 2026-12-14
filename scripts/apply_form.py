import json
import os
from pathlib import Path
from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

from email_assistant import extract_json
from llm_client import generate_json_text

BASE_DIR = Path(__file__).resolve().parent.parent
CHROME_PROFILE_DIR = BASE_DIR / ".chrome_profile"
CONTEXT_PATH = BASE_DIR / "prompts" / "candidate_context.md"

load_dotenv(BASE_DIR / ".env")

with open(BASE_DIR / "profile.json", "r", encoding="utf-8") as f:
    PROFILE = json.load(f)

CANDIDATE_CONTEXT = CONTEXT_PATH.read_text(encoding="utf-8") if CONTEXT_PATH.exists() else ""


def get_answers_from_gemini(page_text: str) -> dict:
    """Ask LM Studio / Gemini to map profile + candidate_context.md to form questions."""
    prompt = f"""
    You are filling out a job application form or Google Form on behalf of Sourav Pander.

    Applicant Profile:
    {json.dumps(PROFILE, indent=2)}

    Detailed Candidate Context:
    {CANDIDATE_CONTEXT[:8000]}

    Form Page Content / Questions:
    {page_text[:10000]}

    Return a strict JSON object mapping each exact question/field label found on the page
    to the best concise answer based on the applicant profile and candidate context.
    """
    raw_text = generate_json_text(prompt, api_key=os.getenv("GEMINI_API_KEY", "").strip())
    return extract_json(raw_text)


def run_application(url: str) -> None:
    """Open the target application URL in headed Chrome with persistent profile, generate answers, and pause before submit."""
    CHROME_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        # Persistent real Chrome context keeps you logged into Google & job portals across runs
        context = p.chromium.launch_persistent_context(
            user_data_dir=str(CHROME_PROFILE_DIR),
            channel="chrome",
            headless=False,
            args=["--disable-blink-features=AutomationControlled"],
        )
        page = context.pages[0] if context.pages else context.new_page()
        page.goto(url)
        page.wait_for_timeout(3000)

        input("Log in or bypass any CAPTCHA in the browser if needed, then press ENTER here to auto-fill...")

        page_text = page.inner_text("body")
        answers = get_answers_from_gemini(page_text)
        print("\nGenerated Field Mappings:")
        print(json.dumps(answers, indent=2))

        # Auto-attach resume if a file input exists
        resume_path = PROFILE.get("resume_path", "./resume.pdf")
        file_inputs = page.locator("input[type='file']")
        if file_inputs.count() > 0 and os.path.exists(resume_path):
            file_inputs.first.set_input_files(resume_path)
            print(f"Uploaded {resume_path}")

        input("\nReview the browser window, verify all fields, and press ENTER after you submit to close...")
        context.close()


if __name__ == "__main__":
    import sys

    target_url = sys.argv[1].strip() if len(sys.argv) > 1 else input("Paste the Google Form or Job Portal URL: ").strip()
    run_application(target_url)
