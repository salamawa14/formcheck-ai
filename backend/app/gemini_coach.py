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
    ex_name = summary.get("exercise_name", "Exercise")
    total = summary.get("total_reps", 0)
    correct = summary.get("correct_reps", 0)
    incorrect = summary.get("incorrect_reps", 0)
    score = summary.get("form_score", 0)
    issues = summary.get("top_issues", [])

    lines = [
        f"### {ex_name} Biomechanics Summary (Score: {score}/100)",
        f"- **Completed Reps:** {total} total ({correct} clean, {incorrect} needing form adjustment).",
    ]
    if total == 0:
        lines.append(
            "- **Observation:** No full rep cycles were completed. Ensure your full body stays inside the camera frame and move smoothly from start to target depth and back to lockout."
        )
    elif not issues:
        lines.append(
            "- **Technique Verdict:** Excellent mechanical consistency across all repetitions. Range of motion and joint stacking stayed within target biomechanical thresholds."
        )
        lines.append(
            "- **Next Progression:** Increase load by 2.5-5% or add a 2-second eccentric pause at the bottom of each rep."
        )
    else:
        lines.append("- **Primary Form Breakdowns Detected:**")
        for item in issues[:3]:
            lines.append(f"  - {item['issue']} *(observed in {item['occurrences']} rep(s))*")
        lines.append(
            "- **Actionable Coaching Fix:** Slow your eccentric phase to a 3-second count, brace your core 360 degrees before initiating each rep, and stop the set 1 rep before technique breaks down."
        )
    return "\n".join(lines)


def _offline_posture_coaching(assessment: Dict[str, Any]) -> str:
    score = assessment.get("posture_score", 0)
    grade = assessment.get("grade", "")
    findings = assessment.get("findings", [])
    exercises = assessment.get("corrective_exercises", [])

    lines = [
        f"### Standing Alignment Summary — {score}/100 ({grade})",
    ]
    if not findings:
        lines.append(
            "Your coronal and sagittal landmarks align closely with the vertical plumb reference. Continue daily thoracic and hip mobility to preserve symmetry under heavy training."
        )
    else:
        lines.append("**Key Alignment Observations:**")
        for f in findings[:4]:
            lines.append(f"- **{f['title']} ({f['measured']} — {f['severity'].title()}):** {f['explanation']}")
        if exercises:
            top_names = ", ".join(ex["name"] for ex in exercises[:3])
            lines.append(
                f"\n**Daily 8-Minute Corrective Priority:** Perform **{top_names}** as part of your warm-up before strength training."
            )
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
            "reps": summary.get("reps", [])[:15],
            "top_issues": summary.get("top_issues", []),
        }
        prompt = (
            "You are an elite strength & biomechanics coach analyzing RTMPose joint-angle data from an athlete's workout set.\n"
            "Write a concise, practical, encouraging coaching summary in clean Markdown (max 190 words) covering:\n"
            "1) What went well & overall rep quality\n"
            "2) Specific mechanical errors across reps (referencing actual measured angles)\n"
            "3) Two concrete cues + 1 mobility/activation drill for their next set.\n"
            "Do not use medical diagnostic claims.\n\n"
            f"RTMPose Telemetry JSON:\n{json.dumps(compact, indent=2)}"
        )
        ai_text = await _call_gemini_generate_content(prompt, api_key=key)
        if ai_text:
            return {"source": "gemini", "text": ai_text}

    return {"source": "biomechanics_engine", "text": _offline_workout_coaching(summary)}


async def generate_posture_coaching(
    assessment: Dict[str, Any],
    annotated_images: List[Path],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    key = resolve_gemini_key(api_key_override)
    if key:
        compact = {
            "posture_score": assessment.get("posture_score"),
            "grade": assessment.get("grade"),
            "metrics": assessment.get("metrics"),
            "findings": assessment.get("findings"),
            "recommended_exercises": [e["name"] for e in assessment.get("corrective_exercises", [])],
        }
        prompt = (
            "You are a sports biomechanics & posture specialist reviewing annotated RTMPose multi-view photos and measured joint angles.\n"
            "Provide a clear, plain-English posture coaching summary in Markdown (max 210 words):\n"
            "1) Key alignment takeaways linking what appears in the views with the RTMPose degree measurements\n"
            "2) How these asymmetries impact gym lifts (squat, press, deadlift)\n"
            "3) Priority order for the corrective routine.\n"
            "Keep language non-diagnostic and practical.\n\n"
            f"Measured Telemetry:\n{json.dumps(compact, indent=2)}"
        )
        ai_text = await _call_gemini_generate_content(prompt, api_key=key, image_paths=annotated_images[:3])
        if ai_text:
            return {"source": "gemini", "text": ai_text}

    return {"source": "biomechanics_engine", "text": _offline_posture_coaching(assessment)}


async def ask_ai_coach(
    question: str,
    context_payload: Dict[str, Any],
    api_key_override: Optional[str] = None,
) -> Dict[str, Any]:
    key = resolve_gemini_key(api_key_override)
    if key:
        prompt = (
            "You are FormCheck AI Coach. Answer the athlete's question directly and practically in 3-6 concise bullet points or sentences "
            "based on their actual RTMPose session measurements below. Stay non-diagnostic and actionable.\n\n"
            f"Session Context:\n{json.dumps(context_payload, indent=2)[:3500]}\n\n"
            f"Athlete Question: {question}"
        )
        ai_text = await _call_gemini_generate_content(prompt, api_key=key)
        if ai_text:
            return {"source": "gemini", "answer": ai_text}

    # Smart deterministic fallback response using context_payload
    issues = context_payload.get("top_issues") or context_payload.get("findings") or []
    if issues:
        first_label = issues[0].get("issue") or issues[0].get("title") or "your primary form deviation"
        fallback = (
            f"Based on your RTMPose measurements, prioritize fixing **{first_label}** first:\n"
            "- Start with 5 minutes of targeted mobility/activation before loading the movement.\n"
            "- Reduce working weight by 10-15% and focus on a controlled 3-second tempo while watching joint alignment.\n"
            "- Configure a Gemini API key in the top bar anytime to unlock live conversational AI follow-ups."
        )
    else:
        fallback = (
            "Your measured alignment and rep mechanics look solid! Focus on progressive overload with controlled eccentric tempo. "
            "(Tip: Add your Gemini API key in AI Settings to enable custom conversational Q&A.)"
        )
    return {"source": "biomechanics_engine", "answer": fallback}
