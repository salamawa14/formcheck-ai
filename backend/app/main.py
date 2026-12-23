"""FastAPI application serving RTMPose 6-exercise form analysis, live sessions, multi-view posture check, Gemini AI, and PDF reports."""

from __future__ import annotations

import base64
from contextlib import asynccontextmanager
import json
from pathlib import Path
import time
from typing import Any, Dict, Optional
import uuid

import cv2
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.auth import (
    create_access_token,
    get_current_user,
    get_or_create_demo_user,
    hash_password,
    resolve_user_from_token,
    verify_password,
)
from app.config import OUTPUTS_DIR, REPORTS_DIR, UPLOADS_DIR, ensure_storage_dirs, settings
from app.database import PostureRecord, SessionLocal, User, WorkoutRecord, get_db, init_db
from app.exercise_analyzer import EXERCISE_CATALOG, ExerciseFormSession, analyze_workout_video
from app.gemini_coach import (
    ask_ai_coach,
    generate_posture_coaching,
    generate_workout_coaching,
    get_gemini_key_status,
    save_shared_gemini_key,
)
from app.pdf_reporter import build_posture_pdf, build_workout_pdf
from app.pose_engine import RTMPoseDetector, decode_image_bytes
from app.posture_analyzer import run_multiview_posture_check


# Active in-memory live webcam/phone sessions keyed by session_uuid
LIVE_SESSIONS: Dict[str, Dict[str, Any]] = {}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    ensure_storage_dirs()
    init_db()
    yield


app = FastAPI(
    title="FormCheck AI API",
    version="1.0.0",
    description="RTMPose (MMPose ONNX) + OpenCV + Gemini Multimodal Exercise Form & Posture Coach",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/media/outputs", StaticFiles(directory=str(OUTPUTS_DIR)), name="outputs")


# ----------------------- Pydantic Schemas -----------------------


class RegisterRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=120)
    email: str = Field(..., min_length=5, max_length=190)
    password: str = Field(..., min_length=6, max_length=128)
    fitness_goal: str = Field(default="Athletic Strength & Clean Form", max_length=120)


class LoginRequest(BaseModel):
    email: str
    password: str


class LiveStartRequest(BaseModel):
    exercise_id: str


class LiveFrameRequest(BaseModel):
    session_id: str
    frame_base64: str
    timestamp: Optional[float] = None


class LiveFinishRequest(BaseModel):
    session_id: str


class CoachQuestionRequest(BaseModel):
    question: str = Field(..., min_length=2, max_length=600)
    record_type: str = Field(default="workout")  # workout | posture
    record_id: int


class GeminiKeyUpdateRequest(BaseModel):
    api_key: str = Field(default="", max_length=300)


def _serialize_user(user: User) -> Dict[str, Any]:
    return {
        "id": user.id,
        "full_name": user.full_name,
        "email": user.email,
        "fitness_goal": user.fitness_goal,
        "created_at": user.created_at.isoformat(),
    }


# ----------------------- System & Auth Routes -----------------------


@app.get("/api/health")
def health_check(x_gemini_key: Optional[str] = Header(default=None)):
    key_info = get_gemini_key_status(x_gemini_key)
    return {
        "status": "ok",
        "engine": "RTMPose (ONNX Runtime)",
        "rtmpose_mode": settings.rtmpose_mode,
        "gemini_configured": key_info["configured"],
        "gemini_source": key_info["source"],
        "gemini_masked_key": key_info["masked_key"],
        "gemini_model": settings.gemini_model,
        "supported_exercises": len(EXERCISE_CATALOG),
    }


@app.get("/api/settings/gemini")
def read_gemini_settings(
    x_gemini_key: Optional[str] = Header(default=None),
    _user: User = Depends(get_current_user),
):
    return get_gemini_key_status(x_gemini_key)


@app.post("/api/settings/gemini")
def update_gemini_settings(
    req: GeminiKeyUpdateRequest,
    _user: User = Depends(get_current_user),
):
    return save_shared_gemini_key(req.api_key)


@app.post("/api/auth/register")
def register_account(req: RegisterRequest, db: Session = Depends(get_db)):
    normalized_email = req.email.strip().lower()
    existing = db.query(User).filter(User.email == normalized_email).first()
    if existing:
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    user = User(
        full_name=req.full_name.strip(),
        email=normalized_email,
        password_hash=hash_password(req.password),
        fitness_goal=req.fitness_goal.strip() or "Athletic Strength & Clean Form",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.email)
    return {"access_token": token, "token_type": "bearer", "user": _serialize_user(user)}


@app.post("/api/auth/login")
def login_account(req: LoginRequest, db: Session = Depends(get_db)):
    normalized_email = req.email.strip().lower()
    user = db.query(User).filter(User.email == normalized_email).first()
    if not user or not verify_password(req.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    token = create_access_token(user.id, user.email)
    return {"access_token": token, "token_type": "bearer", "user": _serialize_user(user)}


@app.post("/api/auth/demo")
def launch_demo_session(db: Session = Depends(get_db)):
    user = get_or_create_demo_user(db)
    token = create_access_token(user.id, user.email)
    return {"access_token": token, "token_type": "bearer", "user": _serialize_user(user)}


@app.get("/api/auth/me")
def current_profile(user: User = Depends(get_current_user)):
    return {"user": _serialize_user(user)}


# ----------------------- 6-Exercise Form Analyzer Routes -----------------------


@app.get("/api/exercises")
def list_exercises():
    return {"exercises": list(EXERCISE_CATALOG.values())}


@app.post("/api/exercises/analyze-video")
async def analyze_uploaded_exercise_video(
    exercise_id: str = Form(...),
    video: UploadFile = File(...),
    x_gemini_key: Optional[str] = Header(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if exercise_id not in EXERCISE_CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown exercise '{exercise_id}'.")

    suffix = Path(video.filename or "workout.mp4").suffix or ".mp4"
    upload_path = UPLOADS_DIR / f"upload_{uuid.uuid4().hex[:12]}{suffix}"
    raw_bytes = await video.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded video file is empty.")
    upload_path.write_bytes(raw_bytes)

    try:
        result = analyze_workout_video(upload_path, OUTPUTS_DIR, exercise_id=exercise_id)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    finally:
        upload_path.unlink(missing_ok=True)

    coaching = await generate_workout_coaching(result, api_key_override=x_gemini_key)
    result["ai_coaching"] = coaching
    result["annotated_video_url"] = f"/media/outputs/{result['annotated_video_filename']}"

    rec = WorkoutRecord(
        user_id=user.id,
        exercise_id=exercise_id,
        exercise_name=result["exercise_name"],
        source_mode="video",
        correct_reps=result["correct_reps"],
        incorrect_reps=result["incorrect_reps"],
        total_reps=result["total_reps"],
        form_score=result["form_score"],
        annotated_video=result["annotated_video_filename"],
        payload_json=json.dumps(result),
        ai_coach_summary=coaching["text"],
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)

    result["record_id"] = rec.id
    result["created_at"] = rec.created_at.isoformat()
    return result


@app.post("/api/exercises/live/start")
def start_live_exercise_session(req: LiveStartRequest, user: User = Depends(get_current_user)):
    if req.exercise_id not in EXERCISE_CATALOG:
        raise HTTPException(status_code=400, detail=f"Unknown exercise '{req.exercise_id}'.")

    # Purge stale sessions older than 1 hour
    now = time.time()
    stale = [sid for sid, obj in LIVE_SESSIONS.items() if now - obj["started_at"] > 3600]
    for sid in stale:
        LIVE_SESSIONS.pop(sid, None)

    session_id = uuid.uuid4().hex
    LIVE_SESSIONS[session_id] = {
        "user_id": user.id,
        "started_at": now,
        "tracker": ExerciseFormSession(req.exercise_id),
    }
    return {
        "session_id": session_id,
        "exercise": EXERCISE_CATALOG[req.exercise_id],
    }


def _process_live_frame_payload(entry: Dict[str, Any], frame_base64: str, timestamp: Optional[float]) -> Dict[str, Any]:
    encoded = frame_base64 or ""
    if "," in encoded:
        encoded = encoded.split(",", 1)[1]
    img_bytes = base64.b64decode(encoded)
    frame_bgr = decode_image_bytes(img_bytes, max_dim=720)

    detector = RTMPoseDetector.instance()
    pose = detector.detect(frame_bgr)
    ts = timestamp if timestamp is not None else (time.time() - entry["started_at"])

    tracker: ExerciseFormSession = entry["tracker"]
    snap = tracker.step(pose, timestamp=float(ts), canvas=frame_bgr)

    ok, buf = cv2.imencode(".jpg", frame_bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 78])
    if ok:
        snap["annotated_frame_base64"] = "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")
    snap["person_detected"] = pose.person_detected
    return snap


@app.post("/api/exercises/live/frame")
def process_live_exercise_frame(req: LiveFrameRequest, user: User = Depends(get_current_user)):
    entry = LIVE_SESSIONS.get(req.session_id)
    if not entry or entry["user_id"] != user.id:
        raise HTTPException(status_code=404, detail="Live exercise session not found or expired.")

    try:
        return _process_live_frame_payload(entry, req.frame_base64, req.timestamp)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid camera frame image data.") from exc


@app.websocket("/api/ws/live")
async def live_exercise_websocket(websocket: WebSocket, token: str = ""):
    await websocket.accept()
    with SessionLocal() as db:
        user = resolve_user_from_token(token, db)
    if user is None:
        await websocket.send_json({"type": "error", "detail": "Authentication required."})
        await websocket.close(code=4401)
        return

    try:
        while True:
            msg = await websocket.receive_json()
            msg_type = msg.get("type")
            if msg_type == "start":
                ex_id = msg.get("exercise_id", "squat")
                if ex_id not in EXERCISE_CATALOG:
                    await websocket.send_json({"type": "error", "detail": f"Unknown exercise '{ex_id}'."})
                    continue
                session_id = uuid.uuid4().hex
                LIVE_SESSIONS[session_id] = {
                    "user_id": user.id,
                    "started_at": time.time(),
                    "tracker": ExerciseFormSession(ex_id),
                }
                await websocket.send_json(
                    {"type": "started", "session_id": session_id, "exercise": EXERCISE_CATALOG[ex_id]}
                )
            elif msg_type == "frame":
                sid = msg.get("session_id", "")
                entry = LIVE_SESSIONS.get(sid)
                if not entry or entry["user_id"] != user.id:
                    await websocket.send_json({"type": "error", "detail": "Live session expired."})
                    continue
                try:
                    snap = _process_live_frame_payload(entry, msg.get("frame_base64", ""), msg.get("timestamp"))
                    snap["type"] = "telemetry"
                    await websocket.send_json(snap)
                except Exception:
                    await websocket.send_json({"type": "error", "detail": "Frame decode error."})
            elif msg_type == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        return


@app.post("/api/exercises/live/finish")
async def finish_live_exercise_session(
    req: LiveFinishRequest,
    x_gemini_key: Optional[str] = Header(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    entry = LIVE_SESSIONS.pop(req.session_id, None)
    if not entry or entry["user_id"] != user.id:
        raise HTTPException(status_code=404, detail="Live exercise session not found.")

    tracker: ExerciseFormSession = entry["tracker"]
    result = tracker.snapshot(metrics=None)
    result["timeline"] = tracker.timeline
    result["duration_sec"] = round(time.time() - entry["started_at"], 1)

    coaching = await generate_workout_coaching(result, api_key_override=x_gemini_key)
    result["ai_coaching"] = coaching

    rec = WorkoutRecord(
        user_id=user.id,
        exercise_id=tracker.exercise_id,
        exercise_name=result["exercise_name"],
        source_mode="live",
        correct_reps=result["correct_reps"],
        incorrect_reps=result["incorrect_reps"],
        total_reps=result["total_reps"],
        form_score=result["form_score"],
        annotated_video=None,
        payload_json=json.dumps(result),
        ai_coach_summary=coaching["text"],
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)

    result["record_id"] = rec.id
    result["created_at"] = rec.created_at.isoformat()
    return result


# ----------------------- Multi-View Body Posture Check Routes -----------------------


@app.post("/api/posture/analyze")
async def analyze_body_posture(
    front_image: UploadFile = File(...),
    side_image: UploadFile = File(...),
    back_image: Optional[UploadFile] = File(default=None),
    x_gemini_key: Optional[str] = Header(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    front_bytes = await front_image.read()
    side_bytes = await side_image.read()
    back_bytes = await back_image.read() if back_image is not None else None

    if not front_bytes or not side_bytes:
        raise HTTPException(status_code=400, detail="Both Front View and Side View photos are required.")

    try:
        assessment = run_multiview_posture_check(front_bytes, side_bytes, back_bytes, OUTPUTS_DIR)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    annotated_paths = []
    for v_key, v_data in assessment["views"].items():
        img_name = v_data["annotated_image"]
        v_data["annotated_url"] = f"/media/outputs/{img_name}"
        annotated_paths.append(OUTPUTS_DIR / img_name)

    coaching = await generate_posture_coaching(assessment, annotated_paths, api_key_override=x_gemini_key)
    assessment["ai_coaching"] = coaching

    rec = PostureRecord(
        user_id=user.id,
        posture_score=assessment["posture_score"],
        grade=assessment["grade"],
        front_image=assessment["views"]["front"]["annotated_image"],
        side_image=assessment["views"]["side"]["annotated_image"],
        back_image=assessment["views"].get("back", {}).get("annotated_image"),
        payload_json=json.dumps(assessment),
        ai_coach_summary=coaching["text"],
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)

    assessment["record_id"] = rec.id
    assessment["created_at"] = rec.created_at.isoformat()
    return assessment


# ----------------------- Gemini Coach Chat, History & PDF Routes -----------------------


@app.post("/api/coach/ask")
async def ask_coach_endpoint(
    req: CoachQuestionRequest,
    x_gemini_key: Optional[str] = Header(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if req.record_type == "workout":
        rec = (
            db.query(WorkoutRecord)
            .filter(WorkoutRecord.id == req.record_id, WorkoutRecord.user_id == user.id)
            .first()
        )
    else:
        rec = (
            db.query(PostureRecord)
            .filter(PostureRecord.id == req.record_id, PostureRecord.user_id == user.id)
            .first()
        )
    if rec is None:
        raise HTTPException(status_code=404, detail="Session record not found.")

    context_payload = json.loads(rec.payload_json)
    reply = await ask_ai_coach(req.question, context_payload, api_key_override=x_gemini_key)
    return reply


@app.get("/api/history")
def get_athlete_history(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    workouts = (
        db.query(WorkoutRecord)
        .filter(WorkoutRecord.user_id == user.id)
        .order_by(WorkoutRecord.created_at.desc())
        .limit(40)
        .all()
    )
    postures = (
        db.query(PostureRecord)
        .filter(PostureRecord.user_id == user.id)
        .order_by(PostureRecord.created_at.desc())
        .limit(25)
        .all()
    )

    return {
        "workouts": [
            {
                "id": w.id,
                "exercise_id": w.exercise_id,
                "exercise_name": w.exercise_name,
                "source_mode": w.source_mode,
                "correct_reps": w.correct_reps,
                "incorrect_reps": w.incorrect_reps,
                "total_reps": w.total_reps,
                "form_score": w.form_score,
                "created_at": w.created_at.isoformat(),
                "details": json.loads(w.payload_json),
            }
            for w in workouts
        ],
        "posture_scans": [
            {
                "id": p.id,
                "posture_score": p.posture_score,
                "grade": p.grade,
                "created_at": p.created_at.isoformat(),
                "details": json.loads(p.payload_json),
            }
            for p in postures
        ],
    }


@app.delete("/api/history/workout/{record_id}")
def delete_workout_record(
    record_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(WorkoutRecord)
        .filter(WorkoutRecord.id == record_id, WorkoutRecord.user_id == user.id)
        .first()
    )
    if rec is None:
        raise HTTPException(status_code=404, detail="Workout session not found.")

    if rec.annotated_video:
        vid_path = OUTPUTS_DIR / rec.annotated_video
        if vid_path.exists():
            vid_path.unlink(missing_ok=True)
    pdf_path = REPORTS_DIR / f"workout_report_{rec.id}.pdf"
    if pdf_path.exists():
        pdf_path.unlink(missing_ok=True)

    db.delete(rec)
    db.commit()
    return {"deleted": True, "record_id": record_id}


@app.delete("/api/history/posture/{record_id}")
def delete_posture_record(
    record_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(PostureRecord)
        .filter(PostureRecord.id == record_id, PostureRecord.user_id == user.id)
        .first()
    )
    if rec is None:
        raise HTTPException(status_code=404, detail="Posture check not found.")

    for img_name in (rec.front_image, rec.side_image, rec.back_image):
        if img_name:
            img_path = OUTPUTS_DIR / img_name
            if img_path.exists():
                img_path.unlink(missing_ok=True)
    pdf_path = REPORTS_DIR / f"posture_report_{rec.id}.pdf"
    if pdf_path.exists():
        pdf_path.unlink(missing_ok=True)

    db.delete(rec)
    db.commit()
    return {"deleted": True, "record_id": record_id}


@app.get("/api/reports/workout/{record_id}/pdf")
def download_workout_pdf(
    record_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(WorkoutRecord)
        .filter(WorkoutRecord.id == record_id, WorkoutRecord.user_id == user.id)
        .first()
    )
    if rec is None:
        raise HTTPException(status_code=404, detail="Workout session not found.")

    pdf_path = REPORTS_DIR / f"workout_report_{rec.id}.pdf"
    build_workout_pdf(
        athlete_name=user.full_name,
        created_at=rec.created_at,
        payload=json.loads(rec.payload_json),
        ai_summary=rec.ai_coach_summary or "",
        out_path=pdf_path,
    )
    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=f"FormCheck_{rec.exercise_id}_report_{rec.id}.pdf",
    )


@app.get("/api/reports/posture/{record_id}/pdf")
def download_posture_pdf(
    record_id: int,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rec = (
        db.query(PostureRecord)
        .filter(PostureRecord.id == record_id, PostureRecord.user_id == user.id)
        .first()
    )
    if rec is None:
        raise HTTPException(status_code=404, detail="Posture assessment not found.")

    pdf_path = REPORTS_DIR / f"posture_report_{rec.id}.pdf"
    build_posture_pdf(
        athlete_name=user.full_name,
        created_at=rec.created_at,
        payload=json.loads(rec.payload_json),
        ai_summary=rec.ai_coach_summary or "",
        outputs_dir=OUTPUTS_DIR,
        out_path=pdf_path,
    )
    return FileResponse(
        path=str(pdf_path),
        media_type="application/pdf",
        filename=f"FormCheck_posture_report_{rec.id}.pdf",
    )
