"""Gemini Multimodal AI biomechanics coach with automatic offline expert fallback."""

from __future__ import annotations

import base64
import json
import logging
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx

from app.config import settings
from app.database import get_app_setting, set_app_setting

logger = logging.getLogger(__name__)

GEMINI_SETTING_KEY = "gemini_api_key"


def mask_api_key(key: str) -> str:
    cleaned = (key or "").strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 8:
        return "****"
    return f"{cleaned[:5]}...{cleaned[-4:]}"


def resolve_gemini_key(override_key: Optional[str] = None) -> str:
    if override_key and override_key.strip():
        return override_key.strip()
    db_key = get_app_setting(GEMINI_SETTING_KEY)
    if db_key:
        return db_key
    return (settings.gemini_api_key or "").strip()


def get_gemini_key_status(override_key: Optional[str] = None) -> Dict[str, Any]:
    db_key = get_app_setting(GEMINI_SETTING_KEY)
    env_key = (settings.gemini_api_key or "").strip()
    if db_key:
        return {"configured": True, "source": "server_db", "masked_key": mask_api_key(db_key)}
    if env_key:
        return {"configured": True, "source": "env", "masked_key": mask_api_key(env_key)}
    if override_key and override_key.strip():
        return {"configured": True, "source": "browser", "masked_key": mask_api_key(override_key)}
    return {"configured": False, "source": "none", "masked_key": ""}


def save_shared_gemini_key(api_key: str) -> Dict[str, Any]:
    set_app_setting(GEMINI_SETTING_KEY, api_key)
    return get_gemini_key_status()


async def _call_gemini_generate_content(
    prompt: str,
    api_key: str,
    image_paths: Optional[List[Path]] = None,
    model_name: Optional[str] = None,
) -> Optional[str]:
    if not api_key:
        return None
    model = model_name or settings.gemini_model or "gemini-2.5-flash"
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

    parts: List[Dict[str, Any]] = [{"text": prompt}]
    if image_paths:
        for img_p in image_paths:
            if img_p and img_p.exists():
                b64 = base64.b64encode(img_p.read_bytes()).decode("ascii")
                parts.append(
                    {
                        "inline_data": {
                            "mime_type": "image/jpeg",
                            "data": b64,
                        }
                    }
                )

    payload = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.35,
            "maxOutputTokens": 950,
        },
    }

    try:
        async with httpx.AsyncClient(timeout=28.0) as client:
            resp = await client.post(url, params={"key": api_key}, json=payload)
            if resp.status_code != 200:
                logger.warning("Gemini API returned HTTP %s: %s", resp.status_code, resp.text[:240])
                return None
            data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                return None
            text_parts = [
                p.get("text", "")
                for p in candidates[0].get("content", {}).get("parts", [])
                if "text" in p
            ]
            joined = "\n".join(text_parts).strip()
            return joined or None
    except Exception as exc:
        logger.warning("Gemini API request failed: %s", exc)
        return None


def _offline_workout_coaching(summary: Dict[str, Any]) -> str:
    ex_name = summary.get("exercise_name", "Workout")
    total = summary.get("total_reps", 0)
    correct = summary.get("correct_reps", 0)
    incorrect = summary.get("incorrect_reps", 0)
    score = summary.get("form_score", 0)
    issues = summary.get("top_issues", [])

    if total == 0:
        return (
            f"We couldn't count a full {ex_name} rep yet.\n"
            "• Step back a little so your whole body fits on screen.\n"
            "• Move all the way down and all the way back up at a steady pace."
        )

    if not issues:
        return (
            f"Awesome {ex_name} set — {correct} out of {total} reps looked super clean ({score}%)!\n"
            "• Your depth, posture, and pace stayed steady from start to finish.\n"
            "• Next set: keep this exact control, or try adding a tiny bit more weight."
        )

    lines = [f"You finished {total} reps ({correct} good, {incorrect} to clean up — {score}%):"]
    for item in issues[:2]:
        friendly = item.get("plain_issue") or item.get("issue")
        lines.append(f"• {friendly}")
    lines.append("• Tip for next set: slow down on the way down and focus on full range rather than speed.")
    return "\n".join(lines)


def _offline_posture_coaching(assessment: Dict[str, Any]) -> str:
    score = assessment.get("posture_score", 0)
    findings = assessment.get("findings", [])
    exercises = assessment.get("corrective_exercises", [])

    if not findings:
        return (
            f"Great standing posture ({score}/100)! Your head, shoulders, and hips look nicely balanced. "
            "Keep doing light daily stretching to stay loose."
        )

    lines = [f"Overall posture score: {score}/100. Here is what stood out in simple terms:"]
    for f in findings[:3]:
        title = f.get("plain_title") or f.get("title")
        expl = f.get("plain_explanation") or f.get("explanation")
        lines.append(f"• {title}: {expl}")
    if exercises:
        top_names = ", ".join(ex["name"] for ex in exercises[:2])
        lines.append(f"• Daily 5-minute fix: start with {top_names} before your workouts.")
    return "\n".join(lines)


async def generate_workout_coaching(
    summary: Dict[str, Any],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    key = resolve_gemini_key(api_key_override)
    if key:
        compact = {
            "exercise": summary.get("exercise_name"),
            "correct_reps": summary.get("correct_reps"),
            "incorrect_reps": summary.get("incorrect_reps"),
            "form_score": summary.get("form_score"),
            "main_things_to_fix": [i.get("plain_issue") or i.get("issue") for i in summary.get("top_issues", [])],
        }
        prompt = (
            "You are a friendly, down-to-earth personal trainer talking to a regular everyday gym beginner.\n"
            "Write 3 to 4 short, super easy-to-understand bullet points (max 95 words total).\n"
            "STRICT RULES:\n"
            "- Use simple everyday words ONLY (e.g., 'keep your chest up', 'drop your hips lower', 'slow down').\n"
            "- DO NOT use scientific jargon (no words like sagittal, coronal, eccentric, kinematics, RTMPose, flexion, or degree numbers — those belong only in the PDF report).\n"
            "- Do not use markdown headings (#).\n\n"
            f"Workout Summary:\n{json.dumps(compact, indent=2)}"
        )
        ai_text = await _call_gemini_generate_content(prompt, api_key=key)
        if ai_text:
            return {"source": "gemini", "text": ai_text}

    return {"source": "coach_engine", "text": _offline_workout_coaching(summary)}


async def generate_posture_coaching(
    assessment: Dict[str, Any],
    annotated_images: List[Path],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    key = resolve_gemini_key(api_key_override)
    if key:
        compact = {
            "posture_score": assessment.get("posture_score"),
            "observations": [
                f.get("plain_title") or f.get("title") for f in assessment.get("findings", [])
            ],
            "recommended_stretches": [e["name"] for e in assessment.get("corrective_exercises", [])],
        }
        prompt = (
            "You are a friendly everyday posture & fitness coach talking to a normal person (NOT a doctor or scientist).\n"
            "Look at their photos and summary and write 3 to 4 short, warm, super simple bullet points (max 105 words):\n"
            "1) What looks good and what is slightly tilted in plain everyday words\n"
            "2) How it might feel during daily life or workouts\n"
            "3) Which 1 or 2 simple stretches to do first.\n"
            "STRICT RULES: Zero medical/anatomical jargon, zero degree numbers, no markdown headers (#), no diagnosis.\n\n"
            f"Summary:\n{json.dumps(compact, indent=2)}"
        )
        ai_text = await _call_gemini_generate_content(prompt, api_key=key, image_paths=annotated_images[:3])
        if ai_text:
            return {"source": "gemini", "text": ai_text}

    return {"source": "coach_engine", "text": _offline_posture_coaching(assessment)}


async def ask_ai_coach(
    question: str,
    context_payload: Dict[str, Any],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    key = resolve_gemini_key(api_key_override)
    if key:
        prompt = (
            "You are a friendly personal trainer talking to a regular user. Answer their question in 2 to 4 short, simple, "
            "easy-to-follow sentences or bullets. Avoid scientific/anatomical jargon and degree formulas.\n\n"
            f"Session Context:\n{json.dumps(context_payload, indent=2)[:2800]}\n\n"
            f"User Question: {question}"
        )
        ai_text = await _call_gemini_generate_content(prompt, api_key=key)
        if ai_text:
            return {"source": "gemini", "answer": ai_text}

    issues = context_payload.get("top_issues") or context_payload.get("findings") or []
    if issues:
        first_label = (
            issues[0].get("plain_issue")
            or issues[0].get("plain_title")
            or issues[0].get("issue")
            or issues[0].get("title")
            or "your main form tip"
        )
        fallback = (
            f"Focus on this first: {first_label}.\n"
            "• Use a lighter weight and move slowly so you can feel the right position.\n"
            "• Warm up for 3–5 minutes before your set."
        )
    else:
        fallback = "Your form looked solid! Keep moving at a steady, controlled pace and gradually challenge yourself."
    return {"source": "coach_engine", "answer": fallback}

