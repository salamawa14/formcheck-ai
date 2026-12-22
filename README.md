# FormCheck AI

**AI Exercise Form & Biomechanics Coach** — powered by **RTMPose (MMPose ONNX)**, **OpenCV**, **FastAPI**, **React**, and **Gemini Multimodal AI**.

FormCheck AI analyzes workout form across **6 core exercises** (both uploaded workout videos and live webcam/phone camera sessions) with real-time joint angle tracking, rep state machines, correct vs. incorrect rep counters, and instant coaching cues — plus a **Multi-View Body Posture Check** (Front, Side, and optional Back view) as a supporting assessment module.

---

## Core Capabilities

### 1. 6-Exercise Form Analyzer (Primary Module)
- **Supported Exercises:**
  1. **Squat** — Knee depth angle, hip hinge, trunk forward lean, knee cave / knee-over-toe check.
  2. **Push-Up** — Elbow flexion depth, full lockout extension, hip sag & hip pike alignment.
  3. **Deadlift / Hip Hinge** — Spine/trunk neutrality, hip hinge angle, lockout completion.
  4. **Forward / Reverse Lunge** — Lead knee 90° depth, torso upright alignment, knee stability.
  5. **Bicep Curl** — Full elbow flexion/extension range of motion and upper-arm swing / momentum cheat detection.
  6. **Overhead Shoulder Press** — Overhead lockout angle, symmetrical press path, and lower-back arch detection.
- **Two Modes:**
  - **Video Upload Analysis:** Frame-by-frame RTMPose + OpenCV annotation outputting an annotated MP4 video, angle time-series chart, rep breakdown table, and Gemini AI coaching feedback.
  - **Live Camera Trainer:** Real-time frame streaming with live joint angles, Correct vs. Incorrect rep counters, and instant form correction cues.

### 2. Multi-View Body Posture Check (Supporting Module)
- **2 Required Photos (`Front View` + `Side View`) + 1 Optional (`Back View`)** via camera timer or file upload.
- Draws plumb-line reference grid, anatomical reference lines, and joint deviations (Head Lateral Tilt, Shoulder Drop, Pelvic Obliquity, Knee Alignment, Forward Head Angle, Rounded Shoulders / Thoracic Kyphosis, Pelvic Tilt).
- Generates targeted corrective exercises and interactive Gemini Coach Q&A.

### 3. Athlete Accounts, Workout History & PDF Reports
- Optional or full user registration/sign-in with JWT authentication (plus 1-click Demo Athlete session so you can test immediately).
- Full workout & posture history persisted in SQLite with downloadable **PDF Biomechanics Reports**.
- Sporty **Dark & Light Theme** toggle.

---

## Quick Start (Docker Compose)

```bash
cp .env.example .env
# Optional: paste your GEMINI_API_KEY inside .env (or configure it live inside the Web UI)
docker compose up --build
```

- **Web App:** `http://localhost:3000`
- **FastAPI Docs:** `http://localhost:8000/docs`

---

## Local Development (Python + Node without Docker)

### 1. Backend (Python 3.12+)
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### 2. Frontend (Node 20+)
```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` on your laptop (or `http://<YOUR-LAN-IP>:5173` on your phone on the same Wi-Fi).
