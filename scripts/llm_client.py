from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.request
from typing import Any

import requests

from google import genai
from google.genai import errors as genai_errors
from openai import OpenAI


def _detect_lmstudio_model(base_url: str) -> str:
    """Query LM Studio /v1/models to get the first loaded model id."""
    url = f"{base_url.rstrip('/')}/models"
    req = urllib.request.Request(url, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    models = data.get("data", [])
    if not models:
        raise RuntimeError(
            "LM Studio is running but no model is loaded. Load a model in LM Studio first."
        )
    return str(models[0]["id"])


def _call_lmstudio_json(prompt: str, base_url: str, model: str) -> str:
    """Call LM Studio's OpenAI-compatible /v1/chat/completions endpoint."""
    resolved_model = model if model and model != "auto" else _detect_lmstudio_model(base_url)
    url = f"{base_url.rstrip('/')}/chat/completions"
    payload: dict[str, Any] = {
        "model": resolved_model,
        "messages": [
            {
                "role": "system",
                "content": "You must respond with valid JSON only. No markdown fences or extra text.",
            },
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.2,
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.URLError as exc:
        raise RuntimeError(
            f"Could not reach LM Studio at {base_url}. "
            "Make sure LM Studio Local Server is started (default port 1234)."
        ) from exc

    return str(data["choices"][0]["message"]["content"])


def _call_gemini_json(prompt: str, api_key: str, model: str) -> str:
    """Call Gemini with automatic retry on 429 rate-limit or 503 busy errors."""
    if not api_key:
        raise ValueError("Missing GEMINI_API_KEY in .env")
    client = genai.Client(api_key=api_key)

    for attempt in range(4):
        try:
            response = client.models.generate_content(
                model=model,
                contents=prompt,
                config={"response_mime_type": "application/json"},
            )
            return response.text or ""
        except (genai_errors.ClientError, genai_errors.ServerError) as exc:
            msg = str(exc)
            if ("429" in msg or "503" in msg or "RESOURCE_EXHAUSTED" in msg) and attempt < 3:
                delay_match = re.search(r"retry in (\d+(?:\.\d+)?)s", msg, re.IGNORECASE)
                wait_sec = float(delay_match.group(1)) + 2.0 if delay_match else 20.0
                print(f"[Rate limit / busy] Waiting {wait_sec:.0f}s before retrying...")
                time.sleep(wait_sec)
                continue
            raise
    return ""


def _call_openrouter_json(prompt: str, api_key: str, model: str) -> str:
    """Call OpenRouter via OpenAI SDK with retry on transient rate limits."""
    if not api_key:
        raise ValueError("Missing OPENROUTER_API_KEY in .env")
    client = OpenAI(
        base_url="https://openrouter.ai/api/v1",
        api_key=api_key,
    )
    for attempt in range(4):
        try:
            response = client.chat.completions.create(
                model=model,
                messages=[
                    {
                        "role": "system",
                        "content": "You must respond with valid JSON only. No markdown fences or extra text.",
                    },
                    {"role": "user", "content": prompt},
                ],
                temperature=0.2,
            )
            content = str(response.choices[0].message.content or "").strip() if response.choices else ""
            if content:
                return content
            if attempt < 3:
                wait_sec = 4.0 * (attempt + 1)
                used_model = getattr(response, "model", model)
                print(f"[OpenRouter empty response from {used_model}] Retrying in {wait_sec:.0f}s...")
                time.sleep(wait_sec)
                continue
            return ""
        except Exception as exc:
            msg = str(exc)
            if ("429" in msg or "503" in msg or "rate" in msg.lower()) and attempt < 3:
                wait_sec = 8.0 * (attempt + 1)
                print(f"[OpenRouter busy/rate-limit] Waiting {wait_sec:.0f}s before retrying...")
                time.sleep(wait_sec)
                continue
            raise
    return ""


def generate_json_text(prompt: str, api_key: str = "") -> str:
    """Generate a JSON string using OpenRouter, LM Studio, or Gemini based on LLM_PROVIDER."""
    provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    if provider in {"lmstudio", "lm_studio", "local"}:
        base_url = os.getenv("LMSTUDIO_BASE_URL", "http://localhost:1234/v1").strip()
        model = os.getenv("LMSTUDIO_MODEL", "auto").strip()
        return _call_lmstudio_json(prompt, base_url=base_url, model=model)

    if provider in {"openrouter", "open_router"}:
        or_key = os.getenv("OPENROUTER_API_KEY", "").strip()
        or_model = os.getenv("OPENROUTER_MODEL", "openrouter/free").strip()
        return _call_openrouter_json(prompt, api_key=or_key, model=or_model)

    gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    return _call_gemini_json(prompt, api_key=api_key, model=gemini_model)


_OPENROUTER_SLOT_LOCK = threading.Lock()
_OPENROUTER_BUSY_SLOTS: set[int] = set()


def _get_openrouter_slots() -> list[tuple[int, str, str]]:
    """Return configured OpenRouter (slot_idx, api_key, model) tuples in priority order 1..5."""
    default_model = os.getenv("OPENROUTER_MODEL", "openrouter/free").strip() or "openrouter/free"
    slots: list[tuple[int, str, str]] = []
    for idx in range(1, 6):
        key = os.getenv(f"OPENROUTER_API_KEY{idx}", "").strip()
        if key:
            model = os.getenv(f"OPENROUTER_MODEL{idx}", "").strip() or default_model
            slots.append((idx, key, model))
    if not slots:
        fallback_key = os.getenv("OPENROUTER_API_KEY", "").strip()
        if fallback_key:
            slots.append((0, fallback_key, default_model))
    return slots


def _call_openrouter_once(prompt: str, api_key: str, model: str) -> str:
    """Single fast OpenRouter /api/v1/responses call so busy/rate-limited slots fail over immediately."""
    response = requests.post(
        url="https://openrouter.ai/api/v1/responses",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        data=json.dumps(
            {
                "model": model,
                "input": (
                    "You must respond with valid JSON only. No markdown fences or extra text.\n\n"
                    f"{prompt}"
                ),
                "temperature": 0.2,
            }
        ),
        timeout=30,
    )
    response.raise_for_status()
    data = response.json()
    output = data.get("output") or []
    message = next((item for item in reversed(output) if item.get("type") == "message"), None)
    if not message:
        raise RuntimeError("No message item in OpenRouter response")
    content = next(
        (part.get("text", "") for part in message.get("content", []) if part.get("type") == "output_text"),
        "",
    ).strip()
    if not content:
        raise RuntimeError("Empty output_text from OpenRouter")
    print("Model used:", data.get("model", model))
    return content


def generate_json_text_with_openrouter_pool(prompt: str) -> str:
    """Try idle OpenRouter free keys 1..5 in order, falling back to local LM Studio."""
    slots = _get_openrouter_slots()
    tried: set[int] = set()

    while True:
        chosen: tuple[int, str, str] | None = None
        with _OPENROUTER_SLOT_LOCK:
            for idx, key, model in slots:
                if idx not in tried and idx not in _OPENROUTER_BUSY_SLOTS:
                    _OPENROUTER_BUSY_SLOTS.add(idx)
                    chosen = (idx, key, model)
                    break

        if chosen is None:
            break

        idx, key, model = chosen
        tried.add(idx)
        try:
            print(f"[Connect LLM] Using OpenRouter slot {idx} ({model})")
            return _call_openrouter_once(prompt, api_key=key, model=model)
        except Exception as exc:
            print(f"[Connect LLM] OpenRouter slot {idx} failed ({type(exc).__name__}), failing over...")
        finally:
            with _OPENROUTER_SLOT_LOCK:
                _OPENROUTER_BUSY_SLOTS.discard(idx)

    disable_local = os.getenv("DISABLE_LMSTUDIO_FALLBACK", "").strip().lower() in {"1", "true", "yes"}
    if disable_local or (os.getenv("PORT") and not os.getenv("LMSTUDIO_BASE_URL")):
        raise RuntimeError("All OpenRouter slots busy or unavailable (LM Studio fallback disabled on server).")

    print("[Connect LLM] All OpenRouter slots busy/unavailable — falling back to local LM Studio")
    base_url = os.getenv("LMSTUDIO_BASE_URL", "http://localhost:1234/v1").strip()
    model = os.getenv("LMSTUDIO_MODEL", "auto").strip()
    return _call_lmstudio_json(prompt, base_url=base_url, model=model)
