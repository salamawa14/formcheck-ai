"""End-to-end API integration tests for Auth, 6-Exercise Live & Video routes, History, Coach Q&A, and PDF generation."""

import base64
import cv2
from fastapi.testclient import TestClient
import numpy as np

from app.main import app


def _make_blank_jpeg_b64() -> str:
    img = np.full((360, 360, 3), 220, dtype=np.uint8)
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return base64.b64encode(buf.tobytes()).decode("ascii")


def test_health_and_six_exercises():
    with TestClient(app) as client:
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["supported_exercises"] == 6

        ex = client.get("/api/exercises")
        assert ex.status_code == 200
        assert len(ex.json()["exercises"]) == 6


def test_register_login_live_workout_history_and_pdf():
    with TestClient(app) as client:
        demo = client.post("/api/auth/demo")
        assert demo.status_code == 200
        token = demo.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        me = client.get("/api/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["user"]["email"] == "athlete@formcheck.local"

        # Start live squat session, send a frame, finish session
        start = client.post("/api/exercises/live/start", json={"exercise_id": "squat"}, headers=headers)
        assert start.status_code == 200
        sid = start.json()["session_id"]

        frame_resp = client.post(
            "/api/exercises/live/frame",
            json={"session_id": sid, "frame_base64": _make_blank_jpeg_b64(), "timestamp": 0.2},
            headers=headers,
        )
        assert frame_resp.status_code == 200
        assert "annotated_frame_base64" in frame_resp.json()

        fin = client.post("/api/exercises/live/finish", json={"session_id": sid}, headers=headers)
        assert fin.status_code == 200
        rec_id = fin.json()["record_id"]

        # Ask AI coach
        ask = client.post(
            "/api/coach/ask",
            json={"question": "How can I improve my squat depth?", "record_type": "workout", "record_id": rec_id},
            headers=headers,
        )
        assert ask.status_code == 200
        assert len(ask.json()["answer"]) > 15

        # History & PDF download
        hist = client.get("/api/history", headers=headers)
        assert hist.status_code == 200
        assert len(hist.json()["workouts"]) >= 1

        pdf = client.get(f"/api/reports/workout/{rec_id}/pdf", headers=headers)
        assert pdf.status_code == 200
        assert pdf.headers["content-type"] == "application/pdf"
        assert pdf.content[:4] == b"%PDF"


def test_cross_device_gemini_key_sync():
    with TestClient(app) as client:
        demo = client.post("/api/auth/demo")
        token = demo.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        # Save key from Laptop session
        save = client.post(
            "/api/settings/gemini",
            json={"api_key": "AIzaSyTestCrossDeviceKey12345"},
            headers=headers,
        )
        assert save.status_code == 200
        assert save.json()["configured"] is True
        assert save.json()["source"] == "server_db"

        # Query health from Phone session (no X-Gemini-Key header)
        phone_health = client.get("/api/health")
        assert phone_health.status_code == 200
        assert phone_health.json()["gemini_configured"] is True
        assert phone_health.json()["gemini_masked_key"] == "AIzaS...2345"

        # Clear key cleanly so other tests use offline fallback
        clear = client.post("/api/settings/gemini", json={"api_key": ""}, headers=headers)
        assert clear.status_code == 200
        assert clear.json()["configured"] is False


def test_websocket_live_stream_and_history_delete():
    with TestClient(app) as client:
        demo = client.post("/api/auth/demo")
        assert demo.status_code == 200
        token = demo.json()["access_token"]
        headers = {"Authorization": f"Bearer {token}"}

        with client.websocket_connect(f"/api/ws/live?token={token}") as ws:
            ws.send_json({"type": "start", "exercise_id": "pushup"})
            started = ws.receive_json()
            assert started["type"] == "started"
            sid = started["session_id"]

            ws.send_json(
                {
                    "type": "frame",
                    "session_id": sid,
                    "frame_base64": _make_blank_jpeg_b64(),
                    "timestamp": 0.25,
                }
            )
            snap = ws.receive_json()
            assert snap["type"] == "telemetry"
            assert "annotated_frame_base64" in snap

        fin = client.post("/api/exercises/live/finish", json={"session_id": sid}, headers=headers)
        assert fin.status_code == 200
        rec_id = fin.json()["record_id"]

        # Verify PDF builds cleanly with plain-English action plan box
        pdf = client.get(f"/api/reports/workout/{rec_id}/pdf", headers=headers)
        assert pdf.status_code == 200
        assert pdf.content[:4] == b"%PDF"

        # Delete the saved workout session cleanly
        deleted = client.delete(f"/api/history/workout/{rec_id}", headers=headers)
        assert deleted.status_code == 200
        assert deleted.json()["deleted"] is True

        # Second delete should return 404
        missing = client.delete(f"/api/history/workout/{rec_id}", headers=headers)
        assert missing.status_code == 404


