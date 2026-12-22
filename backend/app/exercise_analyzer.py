"""Six-exercise biomechanical state machine, live session tracker, and video form analyzer."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
import subprocess
from typing import Any, Dict, List, Optional, Tuple
import uuid

import cv2
import numpy as np

from app.biomechanics import (
    AngleSmootherBank,
    COLOR_BAD,
    COLOR_GOOD,
    COLOR_WARN,
    angle_from_vertical,
    calculate_joint_angle,
    draw_hud_label,
    draw_pose_skeleton,
)
from app.pose_engine import PoseDetection, RTMPoseDetector


EXERCISE_CATALOG: Dict[str, Dict[str, Any]] = {
    "squat": {
        "id": "squat",
        "name": "Bodyweight / Barbell Squat",
        "category": "Lower Body Compound",
        "camera_guide": "Side or 45-degree front-diagonal view showing full body from head to ankles.",
        "primary_metric_label": "Knee Angle",
        "secondary_metric_label": "Trunk Lean",
        "target_summary": "Descend until knee angle reaches 70-100 deg while keeping trunk lean under 38 deg.",
        "key_checkpoints": [
            "Hit parallel depth (knee flexion <= 100 deg)",
            "Keep chest proud (trunk forward lean < 38 deg)",
            "Drive knees smoothly without abrupt collapse",
        ],
    },
    "pushup": {
        "id": "pushup",
        "name": "Push-Up",
        "category": "Upper Body Push & Core",
        "camera_guide": "Side profile view capturing shoulders, elbows, wrists, hips, and ankles.",
        "primary_metric_label": "Elbow Angle",
        "secondary_metric_label": "Body Alignment",
        "target_summary": "Lower chest until elbow angle <= 95 deg while maintaining a straight 160-180 deg plank line.",
        "key_checkpoints": [
            "Full chest depth (elbow angle <= 95 deg)",
            "Rigid core line (shoulder-hip-ankle >= 158 deg, no hip sag or pike)",
            "Complete lockout at top (elbow >= 155 deg)",
        ],
    },
    "deadlift": {
        "id": "deadlift",
        "name": "Deadlift / Hip Hinge",
        "category": "Posterior Chain",
        "camera_guide": "Side view showing ear, shoulder, hip, knee, and ankle alignment.",
        "primary_metric_label": "Hip Hinge Angle",
        "secondary_metric_label": "Trunk Tilt",
        "target_summary": "Hinge hips to 75-115 deg with controlled knee bend and full hip extension at lockout.",
        "key_checkpoints": [
            "Proper hip hinge depth (hip angle <= 115 deg)",
            "Avoid turning hinge into a deep squat (knee angle >= 110 deg)",
            "Full upright hip lockout at top (hip >= 162 deg)",
        ],
    },
    "lunge": {
        "id": "lunge",
        "name": "Forward / Reverse Lunge",
        "category": "Unilateral Lower Body",
        "camera_guide": "Side view capturing both legs and upright torso.",
        "primary_metric_label": "Lead Knee Angle",
        "secondary_metric_label": "Torso Lean",
        "target_summary": "Lower until front knee reaches ~80-102 deg while keeping torso upright (< 25 deg lean).",
        "key_checkpoints": [
            "Front knee reaches ~90 deg bottom position (<= 102 deg)",
            "Upright torso throughout descent (torso lean < 25 deg)",
            "Controlled drive back to full standing",
        ],
    },
    "bicep_curl": {
        "id": "bicep_curl",
        "name": "Dumbbell / Barbell Bicep Curl",
        "category": "Upper Body Isolation",
        "camera_guide": "Side view from waist up or full body showing shoulder, elbow, wrist, and hip.",
        "primary_metric_label": "Elbow Angle",
        "secondary_metric_label": "Upper-Arm Swing",
        "target_summary": "Curl weight to <= 60 deg elbow angle while keeping upper-arm drift under 28 deg.",
        "key_checkpoints": [
            "Full contraction at top (elbow <= 60 deg)",
            "Pinned upper arm — no momentum swing (< 28 deg shoulder drift)",
            "Full stretch extension at bottom (elbow >= 150 deg)",
        ],
    },
    "shoulder_press": {
        "id": "shoulder_press",
        "name": "Overhead Shoulder Press",
        "category": "Upper Body Vertical Push",
        "camera_guide": "Front or 30-degree diagonal view showing hips, shoulders, elbows, and wrists overhead.",
        "primary_metric_label": "Elbow Extension",
        "secondary_metric_label": "Torso / Arch Lean",
        "target_summary": "Press from ~85-105 deg rack position to >= 160 deg overhead lockout without excessive back arch.",
        "key_checkpoints": [
            "Full overhead lockout (elbow >= 160 deg, wrist above head)",
            "Controlled rack start depth (elbow <= 110 deg)",
            "Ribs stacked — avoid excessive lower-back arch (< 20 deg lean)",
        ],
    },
}


@dataclass
class RepRecord:
    rep_number: int
    correct: bool
    min_primary_angle: float
    max_primary_angle: float
    peak_secondary_metric: float
    duration_sec: float
    issues: List[str]
    feedback: str

    def to_dict(self) -> Dict[str, Any]:
        return {
            "rep_number": self.rep_number,
            "correct": self.correct,
            "min_primary_angle": round(self.min_primary_angle, 1),
            "max_primary_angle": round(self.max_primary_angle, 1),
            "peak_secondary_metric": round(self.peak_secondary_metric, 1),
            "duration_sec": round(self.duration_sec, 2),
            "issues": self.issues,
            "feedback": self.feedback,
        }


@dataclass
class FrameMetrics:
    primary_angle: float
    secondary_metric: float
    auxiliary_angle: float
    joint_focus: Optional[Tuple[int, int]]
    secondary_focus: Optional[Tuple[int, int]]
    instant_issues: List[str]


class ExerciseFormSession:
    """Stateful rep & form tracker supporting all 6 exercises across live or video frames."""

    def __init__(self, exercise_id: str) -> None:
        if exercise_id not in EXERCISE_CATALOG:
            raise ValueError(f"Unsupported exercise '{exercise_id}'.")
        self.exercise_id = exercise_id
        self.meta = EXERCISE_CATALOG[exercise_id]
        self.smoother = AngleSmootherBank()

        self.phase: str = "ready"  # ready | active_eccentric | bottom_or_peak
        self.correct_reps: int = 0
        self.incorrect_reps: int = 0
        self.reps: List[RepRecord] = []
        self.timeline: List[Dict[str, float]] = []

        self._rep_start_t: Optional[float] = None
        self._rep_min_primary: float = 999.0
        self._rep_max_primary: float = -999.0
        self._rep_peak_secondary: float = 0.0
        self._rep_faults: set[str] = set()
        self._reached_working_zone: bool = False
        self.last_cue: str = "Position yourself in frame to begin"
        self.last_status: str = "good"

    def extract_metrics(self, pose: PoseDetection, timestamp: float) -> Optional[FrameMetrics]:
        if not pose.person_detected:
            return None

        side = pose.dominant_side()
        sh = pose.get(f"{side}_shoulder") or pose.get("mid_shoulder")
        el = pose.get(f"{side}_elbow")
        wr = pose.get(f"{side}_wrist")
        hp = pose.get(f"{side}_hip") or pose.get("mid_hip")
        kn = pose.get(f"{side}_knee") or pose.get("mid_knee")
        an = pose.get(f"{side}_ankle") or pose.get("mid_ankle")

        ex = self.exercise_id
        issues: List[str] = []

        if ex == "squat":
            if not (sh and hp and kn and an):
                return None
            raw_knee = calculate_joint_angle(hp.as_point(), kn.as_point(), an.as_point())
            raw_trunk = angle_from_vertical(hp.as_point(), sh.as_point())
            raw_hip = calculate_joint_angle(sh.as_point(), hp.as_point(), kn.as_point())
            knee = self.smoother.smooth("primary", raw_knee, timestamp)
            trunk = self.smoother.smooth("secondary", raw_trunk, timestamp)
            hip = self.smoother.smooth("aux", raw_hip, timestamp)
            if trunk > 38.0:
                issues.append("Excessive forward torso lean (>38 deg) — keep chest up")
            if knee < 60.0:
                issues.append("Overly deep bottom bounce (<60 deg) — maintain tension")
            return FrameMetrics(
                primary_angle=knee,
                secondary_metric=trunk,
                auxiliary_angle=hip,
                joint_focus=(int(kn.x), int(kn.y)),
                secondary_focus=(int(hp.x), int(hp.y)),
                instant_issues=issues,
            )

        if ex == "pushup":
            if not (sh and el and wr and hp):
                return None
            leg_ref = an or kn
            if not leg_ref:
                return None
            raw_elbow = calculate_joint_angle(sh.as_point(), el.as_point(), wr.as_point())
            raw_body = calculate_joint_angle(sh.as_point(), hp.as_point(), leg_ref.as_point())
            elbow = self.smoother.smooth("primary", raw_elbow, timestamp)
            body_line = self.smoother.smooth("secondary", raw_body, timestamp)
            if body_line < 156.0:
                issues.append("Hip sag / pike detected — brace core in a straight line")
            return FrameMetrics(
                primary_angle=elbow,
                secondary_metric=body_line,
                auxiliary_angle=180.0 - body_line,
                joint_focus=(int(el.x), int(el.y)),
                secondary_focus=(int(hp.x), int(hp.y)),
                instant_issues=issues,
            )

        if ex == "deadlift":
            if not (sh and hp and kn and an):
                return None
            raw_hip = calculate_joint_angle(sh.as_point(), hp.as_point(), kn.as_point())
            raw_trunk = angle_from_vertical(hp.as_point(), sh.as_point())
            raw_knee = calculate_joint_angle(hp.as_point(), kn.as_point(), an.as_point())
            hip = self.smoother.smooth("primary", raw_hip, timestamp)
            trunk = self.smoother.smooth("secondary", raw_trunk, timestamp)
            knee = self.smoother.smooth("aux", raw_knee, timestamp)
            if knee < 105.0 and hip < 125.0:
                issues.append("Knees bending too deep — hinge hips back rather than squatting")
            if trunk > 72.0:
                issues.append("Torso dropping below horizontal — keep lats braced and chest proud")
            return FrameMetrics(
                primary_angle=hip,
                secondary_metric=trunk,
                auxiliary_angle=knee,
                joint_focus=(int(hp.x), int(hp.y)),
                secondary_focus=(int(kn.x), int(kn.y)),
                instant_issues=issues,
            )

        if ex == "lunge":
            # Choose whichever knee has deeper flexion as lead/working knee
            lk, rk = pose.get("left_knee"), pose.get("right_knee")
            lh, rh = pose.get("left_hip"), pose.get("right_hip")
            la, ra = pose.get("left_ankle"), pose.get("right_ankle")
            candidates: List[Tuple[float, Tuple[int, int]]] = []
            if lh and lk and la:
                candidates.append((calculate_joint_angle(lh.as_point(), lk.as_point(), la.as_point()), (int(lk.x), int(lk.y))))
            if rh and rk and ra:
                candidates.append((calculate_joint_angle(rh.as_point(), rk.as_point(), ra.as_point()), (int(rk.x), int(rk.y))))
            if not candidates or not (sh and hp):
                return None
            lead_raw, focus_pt = min(candidates, key=lambda item: item[0])
            raw_torso = angle_from_vertical(hp.as_point(), sh.as_point())
            lead_knee = self.smoother.smooth("primary", lead_raw, timestamp)
            torso = self.smoother.smooth("secondary", raw_torso, timestamp)
            if torso > 25.0:
                issues.append("Forward torso lean (>25 deg) — stay tall through hips")
            return FrameMetrics(
                primary_angle=lead_knee,
                secondary_metric=torso,
                auxiliary_angle=lead_knee,
                joint_focus=focus_pt,
                secondary_focus=(int(hp.x), int(hp.y)),
                instant_issues=issues,
            )

        if ex == "bicep_curl":
            if not (sh and el and wr and hp):
                return None
            raw_elbow = calculate_joint_angle(sh.as_point(), el.as_point(), wr.as_point())
            raw_swing = calculate_joint_angle(hp.as_point(), sh.as_point(), el.as_point())
            elbow = self.smoother.smooth("primary", raw_elbow, timestamp)
            swing = self.smoother.smooth("secondary", raw_swing, timestamp)
            if swing > 28.0:
                issues.append("Upper-arm swinging (>28 deg) — pin elbows to your ribs")
            return FrameMetrics(
                primary_angle=elbow,
                secondary_metric=swing,
                auxiliary_angle=swing,
                joint_focus=(int(el.x), int(el.y)),
                secondary_focus=(int(sh.x), int(sh.y)),
                instant_issues=issues,
            )

        # shoulder_press
        if not (sh and el and wr and hp):
            return None
        raw_elbow = calculate_joint_angle(sh.as_point(), el.as_point(), wr.as_point())
        raw_arch = angle_from_vertical(hp.as_point(), sh.as_point())
        elbow = self.smoother.smooth("primary", raw_elbow, timestamp)
        arch = self.smoother.smooth("secondary", raw_arch, timestamp)
        if arch > 20.0:
            issues.append("Excessive back arch (>20 deg) — brace abs and glutes")
        return FrameMetrics(
            primary_angle=elbow,
            secondary_metric=arch,
            auxiliary_angle=arch,
            joint_focus=(int(el.x), int(el.y)),
            secondary_focus=(int(sh.x), int(sh.y)),
            instant_issues=issues,
        )

    def step(self, pose: PoseDetection, timestamp: float, canvas: Optional[np.ndarray] = None) -> Dict[str, Any]:
        metrics = self.extract_metrics(pose, timestamp)
        if metrics is None:
            self.last_cue = "Step back so key joints are clearly visible"
            self.last_status = "warn"
            if canvas is not None:
                draw_hud_label(canvas, self.last_cue, (18, 42), accent_bgr=COLOR_WARN)
            return self.snapshot(metrics=None)

        p = metrics.primary_angle
        s = metrics.secondary_metric

        if len(self.timeline) == 0 or (timestamp - self.timeline[-1]["t"]) >= 0.08:
            self.timeline.append(
                {
                    "t": round(timestamp, 2),
                    "primary": round(p, 1),
                    "secondary": round(s, 1),
                }
            )

        if self.exercise_id == "shoulder_press":
            self._step_ascending_exercise(p, s, metrics.instant_issues, timestamp)
        else:
            self._step_descending_exercise(p, s, metrics.instant_issues, timestamp)

        if canvas is not None:
            self._annotate_frame(canvas, pose, metrics)

        return self.snapshot(metrics=metrics)

    def _thresholds(self) -> Tuple[float, float, float, str]:
        """Return (start_thresh, enter_rep_thresh, target_depth_thresh, shallow_msg)."""
        table = {
            "squat": (155.0, 140.0, 102.0, "Shallow squat depth — lower hips until knees <= 100 deg"),
            "pushup": (155.0, 138.0, 98.0, "Incomplete push-up depth — bend elbows to <= 95 deg"),
            "deadlift": (160.0, 145.0, 118.0, "Short hip hinge — push hips back further"),
            "lunge": (155.0, 138.0, 104.0, "Shallow lunge — lower front knee closer to 90 deg"),
            "bicep_curl": (148.0, 130.0, 64.0, "Incomplete curl — squeeze weight higher at top"),
        }
        return table[self.exercise_id]

    def _step_descending_exercise(
        self, primary: float, secondary: float, instant_issues: List[str], timestamp: float
    ) -> None:
        start_th, enter_th, target_th, shallow_msg = self._thresholds()

        if self.phase == "ready":
            if primary < enter_th:
                self.phase = "in_rep"
                self._rep_start_t = timestamp
                self._rep_min_primary = primary
                self._rep_max_primary = primary
                self._rep_peak_secondary = secondary
                self._rep_faults = set(instant_issues)
                self._reached_working_zone = primary <= target_th
                self.last_cue = "Controlled movement — hit target range"
                self.last_status = "warn" if instant_issues else "good"
            else:
                self.last_cue = instant_issues[0] if instant_issues else "Ready — initiate next rep"
                self.last_status = "warn" if instant_issues else "good"
            return

        # In active rep
        self._rep_min_primary = min(self._rep_min_primary, primary)
        self._rep_max_primary = max(self._rep_max_primary, primary)
        if self.exercise_id == "pushup":
            # For pushup secondary_metric is body alignment angle where lower = worse sag
            self._rep_peak_secondary = (
                secondary if self._rep_peak_secondary == 0 else min(self._rep_peak_secondary, secondary)
            )
        else:
            self._rep_peak_secondary = max(self._rep_peak_secondary, secondary)

        for iss in instant_issues:
            self._rep_faults.add(iss)

        if primary <= target_th:
            self._reached_working_zone = True

        if instant_issues:
            self.last_cue = instant_issues[0]
            self.last_status = "bad"
        elif self._reached_working_zone:
            self.last_cue = "Good depth! Drive smoothly to lockout"
            self.last_status = "good"
        else:
            self.last_cue = "Go slightly deeper to reach target range"
            self.last_status = "warn"

        # Rep completion when returning above start threshold
        if primary >= start_th and self._rep_start_t is not None and (timestamp - self._rep_start_t) >= 0.35:
            issues = list(self._rep_faults)
            if not self._reached_working_zone:
                issues.insert(0, shallow_msg)
            self._finalize_rep(timestamp, issues)

    def _step_ascending_exercise(
        self, primary: float, secondary: float, instant_issues: List[str], timestamp: float
    ) -> None:
        # Shoulder press starts racked (~75-115 deg), presses overhead (>=158 deg), returns to rack (<=118 deg)
        rack_th = 118.0
        press_enter = 128.0
        lockout_th = 158.0

        if self.phase == "ready":
            if primary > press_enter:
                self.phase = "in_rep"
                self._rep_start_t = timestamp
                self._rep_min_primary = primary
                self._rep_max_primary = primary
                self._rep_peak_secondary = secondary
                self._rep_faults = set(instant_issues)
                self._reached_working_zone = primary >= lockout_th
                self.last_cue = "Pressing overhead — lock out smoothly"
                self.last_status = "warn" if instant_issues else "good"
            else:
                self.last_cue = instant_issues[0] if instant_issues else "Rack position ready — press overhead"
                self.last_status = "warn" if instant_issues else "good"
            return

        self._rep_min_primary = min(self._rep_min_primary, primary)
        self._rep_max_primary = max(self._rep_max_primary, primary)
        self._rep_peak_secondary = max(self._rep_peak_secondary, secondary)
        for iss in instant_issues:
            self._rep_faults.add(iss)
        if primary >= lockout_th:
            self._reached_working_zone = True

        if instant_issues:
            self.last_cue = instant_issues[0]
            self.last_status = "bad"
        elif self._reached_working_zone:
            self.last_cue = "Full lockout! Lower under control"
            self.last_status = "good"
        else:
            self.last_cue = "Extend elbows fully overhead"
            self.last_status = "warn"

        if primary <= rack_th and self._rep_start_t is not None and (timestamp - self._rep_start_t) >= 0.35:
            issues = list(self._rep_faults)
            if not self._reached_working_zone:
                issues.insert(0, "Incomplete overhead lockout — extend elbows >= 158 deg")
            self._finalize_rep(timestamp, issues)

    def _finalize_rep(self, timestamp: float, issues: List[str]) -> None:
        dur = max(0.35, timestamp - (self._rep_start_t or timestamp))
        rep_no = len(self.reps) + 1
        is_correct = len(issues) == 0
        if is_correct:
            self.correct_reps += 1
            feedback = f"Rep {rep_no}: Clean range of motion and stable alignment."
            self.last_cue = f"Rep {rep_no} GOOD!"
            self.last_status = "good"
        else:
            self.incorrect_reps += 1
            feedback = f"Rep {rep_no}: {issues[0]}"
            self.last_cue = f"Rep {rep_no} Fix: {issues[0]}"
            self.last_status = "bad"

        self.reps.append(
            RepRecord(
                rep_number=rep_no,
                correct=is_correct,
                min_primary_angle=self._rep_min_primary,
                max_primary_angle=self._rep_max_primary,
                peak_secondary_metric=self._rep_peak_secondary,
                duration_sec=dur,
                issues=issues,
                feedback=feedback,
            )
        )
        self.phase = "ready"
        self._rep_start_t = None
        self._reached_working_zone = False
        self._rep_faults.clear()

    def _annotate_frame(self, canvas: np.ndarray, pose: PoseDetection, metrics: FrameMetrics) -> None:
        draw_pose_skeleton(canvas, pose, highlight_status=self.last_status)
        accent = (
            COLOR_GOOD
            if self.last_status == "good"
            else (COLOR_WARN if self.last_status == "warn" else COLOR_BAD)
        )

        # Top HUD status bar
        draw_hud_label(
            canvas,
            f"CORRECT: {self.correct_reps}   |   INCORRECT: {self.incorrect_reps}",
            (16, 40),
            accent_bgr=COLOR_GOOD if self.incorrect_reps == 0 else COLOR_WARN,
            font_scale=0.58,
        )
        draw_hud_label(canvas, self.last_cue[:62], (16, 82), accent_bgr=accent, font_scale=0.52)

        if metrics.joint_focus:
            draw_hud_label(
                canvas,
                f"{self.meta['primary_metric_label']}: {metrics.primary_angle:.0f} deg",
                (metrics.joint_focus[0] + 14, metrics.joint_focus[1]),
                accent_bgr=accent,
                font_scale=0.50,
            )
        if metrics.secondary_focus:
            draw_hud_label(
                canvas,
                f"{self.meta['secondary_metric_label']}: {metrics.secondary_metric:.0f} deg",
                (metrics.secondary_focus[0] + 14, metrics.secondary_focus[1] - 18),
                accent_bgr=COLOR_GOOD if not metrics.instant_issues else COLOR_BAD,
                font_scale=0.48,
            )

    def form_score(self) -> int:
        total = self.correct_reps + self.incorrect_reps
        if total == 0:
            return 85 if self.last_status == "good" else 68
        ratio = self.correct_reps / float(total)
        return int(round(40 + ratio * 60))

    def issue_summary(self) -> List[Dict[str, Any]]:
        counts: Dict[str, int] = {}
        for r in self.reps:
            for iss in r.issues:
                counts[iss] = counts.get(iss, 0) + 1
        return [
            {"issue": k, "occurrences": v}
            for k, v in sorted(counts.items(), key=lambda item: item[1], reverse=True)
        ]

    def snapshot(self, metrics: Optional[FrameMetrics]) -> Dict[str, Any]:
        return {
            "exercise_id": self.exercise_id,
            "exercise_name": self.meta["name"],
            "phase": self.phase,
            "correct_reps": self.correct_reps,
            "incorrect_reps": self.incorrect_reps,
            "total_reps": self.correct_reps + self.incorrect_reps,
            "form_score": self.form_score(),
            "cue": self.last_cue,
            "status": self.last_status,
            "primary_metric_label": self.meta["primary_metric_label"],
            "secondary_metric_label": self.meta["secondary_metric_label"],
            "primary_angle": round(metrics.primary_angle, 1) if metrics else None,
            "secondary_metric": round(metrics.secondary_metric, 1) if metrics else None,
            "reps": [r.to_dict() for r in self.reps],
            "top_issues": self.issue_summary(),
        }


def analyze_workout_video(
    video_path: Path,
    output_dir: Path,
    exercise_id: str,
    max_process_fps: float = 12.0,
    max_frames: int = 360,
) -> Dict[str, Any]:
    """Process an uploaded workout video with RTMPose, write browser-playable H.264 MP4, and return summary."""
    detector = RTMPoseDetector.instance()
    session = ExerciseFormSession(exercise_id)

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise ValueError("Unable to open uploaded video file.")

    src_fps = cap.get(cv2.CAP_PROP_FPS)
    if not src_fps or src_fps <= 1.0 or src_fps > 120.0:
        src_fps = 24.0
    frame_step = max(1, int(round(src_fps / max_process_fps)))
    out_fps = src_fps / float(frame_step)

    raw_out_name = f"raw_{uuid.uuid4().hex[:10]}.mp4"
    final_out_name = f"exercise_{exercise_id}_{uuid.uuid4().hex[:10]}.mp4"
    raw_out_path = output_dir / raw_out_name
    final_out_path = output_dir / final_out_name

    writer: Optional[cv2.VideoWriter] = None
    frame_idx = 0
    processed_count = 0
    detected_frames = 0

    try:
        while processed_count < max_frames:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            if frame_idx % frame_step != 0:
                frame_idx += 1
                continue

            h, w = frame.shape[:2]
            if max(w, h) > 960:
                scale = 960.0 / float(max(w, h))
                # Ensure even dimensions for H.264 encoding
                new_w = int(w * scale) // 2 * 2
                new_h = int(h * scale) // 2 * 2
                frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)
            else:
                new_w = w // 2 * 2
                new_h = h // 2 * 2
                if new_w != w or new_h != h:
                    frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)

            if writer is None:
                fourcc = cv2.VideoWriter_fourcc(*"mp4v")
                writer = cv2.VideoWriter(str(raw_out_path), fourcc, out_fps, (frame.shape[1], frame.shape[0]))

            timestamp = frame_idx / float(src_fps)
            pose = detector.detect(frame)
            if pose.person_detected:
                detected_frames += 1
            session.step(pose, timestamp=timestamp, canvas=frame)
            writer.write(frame)

            processed_count += 1
            frame_idx += 1
    finally:
        cap.release()
        if writer is not None:
            writer.release()

    if processed_count == 0:
        raise ValueError("Uploaded video contained no readable frames.")

    # Transcode with FFmpeg to H.264 yuv420p so every desktop/mobile browser plays it natively
    transcoded = _transcode_h264(raw_out_path, final_out_path)
    if raw_out_path.exists() and transcoded:
        raw_out_path.unlink(missing_ok=True)
    elif raw_out_path.exists() and not transcoded:
        raw_out_path.rename(final_out_path)

    snap = session.snapshot(metrics=None)
    snap["processed_frames"] = processed_count
    snap["detected_frames"] = detected_frames
    snap["duration_sec"] = round(frame_idx / float(src_fps), 1)
    snap["timeline"] = session.timeline
    snap["annotated_video_filename"] = final_out_path.name
    return snap


def _transcode_h264(src_path: Path, dst_path: Path) -> bool:
    try:
        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(src_path),
            "-vcodec",
            "libx264",
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            str(dst_path),
        ]
        res = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90, check=False)
        return res.returncode == 0 and dst_path.exists() and dst_path.stat().st_size > 0
    except Exception:
        return False
