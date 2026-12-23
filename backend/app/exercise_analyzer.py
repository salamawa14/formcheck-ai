"""Six-exercise biomechanical state machine, continuous angle-based scoring, live tracker, and video analyzer."""

from __future__ import annotations

from dataclasses import dataclass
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
        "target_summary": "Descend until knee angle reaches <= 106 deg while keeping trunk lean under 44 deg.",
        "key_checkpoints": [
            "Hit parallel depth (knee flexion <= 106 deg)",
            "Keep chest proud (sustained trunk forward lean <= 44 deg)",
            "Controlled descent and full standing extension",
        ],
    },
    "pushup": {
        "id": "pushup",
        "name": "Push-Up",
        "category": "Upper Body Push & Core",
        "camera_guide": "Side profile view capturing shoulders, elbows, wrists, hips, and ankles.",
        "primary_metric_label": "Elbow Angle",
        "secondary_metric_label": "Body Alignment",
        "target_summary": "Lower chest until elbow angle <= 100 deg while maintaining a rigid >= 150 deg plank line.",
        "key_checkpoints": [
            "Full chest depth (elbow angle <= 100 deg)",
            "Rigid core line (shoulder-hip-ankle >= 150 deg, no hip sag or pike)",
            "Complete lockout at top (elbow >= 150 deg)",
        ],
    },
    "deadlift": {
        "id": "deadlift",
        "name": "Deadlift / Hip Hinge",
        "category": "Posterior Chain",
        "camera_guide": "Side view showing ear, shoulder, hip, knee, and ankle alignment.",
        "primary_metric_label": "Hip Hinge Angle",
        "secondary_metric_label": "Trunk Tilt",
        "target_summary": "Hinge hips to <= 120 deg with controlled knee bend and full hip extension at lockout.",
        "key_checkpoints": [
            "Proper hip hinge depth (hip angle <= 120 deg)",
            "Avoid turning hinge into a deep squat (knee angle >= 102 deg)",
            "Full upright hip lockout at top (hip >= 156 deg)",
        ],
    },
    "lunge": {
        "id": "lunge",
        "name": "Forward / Reverse Lunge",
        "category": "Unilateral Lower Body",
        "camera_guide": "Side view capturing both legs and upright torso.",
        "primary_metric_label": "Lead Knee Angle",
        "secondary_metric_label": "Torso Lean",
        "target_summary": "Lower until front knee reaches <= 106 deg while keeping torso upright (<= 27 deg lean).",
        "key_checkpoints": [
            "Front knee reaches ~90 deg bottom position (<= 106 deg)",
            "Upright torso throughout descent (torso lean <= 27 deg)",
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
        "target_summary": "Curl weight to <= 70 deg elbow angle while keeping upper-arm drift under 35 deg.",
        "key_checkpoints": [
            "Full contraction at top (elbow <= 70 deg)",
            "Pinned upper arm — avoid momentum swing (<= 35 deg shoulder drift)",
            "Full stretch extension at bottom (elbow >= 142 deg)",
        ],
    },
    "shoulder_press": {
        "id": "shoulder_press",
        "name": "Overhead Shoulder Press",
        "category": "Upper Body Vertical Push",
        "camera_guide": "Front or 30-degree diagonal view showing hips, shoulders, elbows, and wrists overhead.",
        "primary_metric_label": "Elbow Extension",
        "secondary_metric_label": "Torso / Arch Lean",
        "target_summary": "Press from rack position above shoulders to >= 155 deg overhead lockout without excessive back arch.",
        "key_checkpoints": [
            "Full overhead lockout (elbow >= 155 deg with wrists above shoulders)",
            "Controlled rack return depth (elbow <= 122 deg)",
            "Ribs stacked — avoid excessive lower-back arch (<= 22 deg lean)",
        ],
    },
}


@dataclass
class RepRecord:
    rep_number: int
    correct: bool
    rep_score: int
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
            "rep_score": self.rep_score,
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
    wrist_above_shoulder: bool = True


class ExerciseFormSession:
    """Stateful rep & continuous biomechanical scorer supporting all 6 exercises."""

    def __init__(self, exercise_id: str) -> None:
        if exercise_id not in EXERCISE_CATALOG:
            raise ValueError(f"Unsupported exercise '{exercise_id}'.")
        self.exercise_id = exercise_id
        self.meta = EXERCISE_CATALOG[exercise_id]
        self.smoother = AngleSmootherBank()

        self.phase: str = "ready"
        self.correct_reps: int = 0
        self.incorrect_reps: int = 0
        self.reps: List[RepRecord] = []
        self.timeline: List[Dict[str, float]] = []

        self._locked_side: Optional[str] = None
        self._rep_start_t: Optional[float] = None
        self._rep_min_primary: float = 999.0
        self._rep_max_primary: float = -999.0
        self._rep_secondary_samples: List[float] = []
        self._rep_fault_counts: Dict[str, int] = {}
        self._rep_frame_count: int = 0
        self._reached_working_zone: bool = False
        self._last_timestamp: float = 0.0
        self._last_primary: Optional[float] = None

        self.last_cue: str = "Position yourself in frame to begin"
        self.last_status: str = "good"

    def _choose_stable_side(self, pose: PoseDetection) -> str:
        """Select left or right side with hysteresis so landmarks don't flip mid-rep."""
        left_names = ("left_shoulder", "left_elbow", "left_wrist", "left_hip", "left_knee", "left_ankle")
        right_names = ("right_shoulder", "right_elbow", "right_wrist", "right_hip", "right_knee", "right_ankle")
        l_sc = sum(pose.keypoints[n].score for n in left_names if n in pose.keypoints)
        r_sc = sum(pose.keypoints[n].score for n in right_names if n in pose.keypoints)

        if self._locked_side is None:
            self._locked_side = "left" if l_sc >= r_sc else "right"
        elif self._locked_side == "left" and (r_sc - l_sc) > 0.75:
            self._locked_side = "right"
        elif self._locked_side == "right" and (l_sc - r_sc) > 0.75:
            self._locked_side = "left"
        return self._locked_side

    def extract_metrics(self, pose: PoseDetection, timestamp: float) -> Optional[FrameMetrics]:
        if not pose.person_detected:
            return None

        side = self._choose_stable_side(pose)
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
            if trunk > 45.0:
                issues.append("Excessive forward torso lean (>45 deg) — keep chest proud")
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
            if body_line < 148.0:
                issues.append("Hip sag / pike (<148 deg body line) — brace core")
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
            if knee < 100.0 and hip < 122.0:
                issues.append("Knees bending too deep — hinge hips back rather than squatting")
            if trunk > 78.0:
                issues.append("Torso dropping below horizontal — keep lats braced")
            return FrameMetrics(
                primary_angle=hip,
                secondary_metric=trunk,
                auxiliary_angle=knee,
                joint_focus=(int(hp.x), int(hp.y)),
                secondary_focus=(int(kn.x), int(kn.y)),
                instant_issues=issues,
            )

        if ex == "lunge":
            lk, rk = pose.get("left_knee"), pose.get("right_knee")
            lh, rh = pose.get("left_hip"), pose.get("right_hip")
            la, ra = pose.get("left_ankle"), pose.get("right_ankle")
            candidates: List[Tuple[float, Tuple[int, int]]] = []
            if lh and lk and la:
                candidates.append(
                    (calculate_joint_angle(lh.as_point(), lk.as_point(), la.as_point()), (int(lk.x), int(lk.y)))
                )
            if rh and rk and ra:
                candidates.append(
                    (calculate_joint_angle(rh.as_point(), rk.as_point(), ra.as_point()), (int(rk.x), int(rk.y)))
                )
            if not candidates or not (sh and hp):
                return None
            lead_raw, focus_pt = min(candidates, key=lambda item: item[0])
            raw_torso = angle_from_vertical(hp.as_point(), sh.as_point())
            lead_knee = self.smoother.smooth("primary", lead_raw, timestamp)
            torso = self.smoother.smooth("secondary", raw_torso, timestamp)
            if torso > 28.0:
                issues.append("Forward torso lean (>28 deg) — stay tall through hips")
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
            if swing > 36.0:
                issues.append("Upper-arm swinging (>36 deg) — pin elbows to your ribs")
            return FrameMetrics(
                primary_angle=elbow,
                secondary_metric=swing,
                auxiliary_angle=swing,
                joint_focus=(int(el.x), int(el.y)),
                secondary_focus=(int(sh.x), int(sh.y)),
                instant_issues=issues,
            )

        # shoulder_press — distinguish overhead press from arms hanging down below shoulders
        if not (sh and el and wr and hp):
            return None
        raw_elbow = calculate_joint_angle(sh.as_point(), el.as_point(), wr.as_point())
        raw_arch = angle_from_vertical(hp.as_point(), sh.as_point())
        wrist_overhead = wr.y <= (sh.y + 12.0)
        # If wrists are hanging well below shoulders, treat press extension as racked/down so resting arms don't trigger overhead lockout
        effective_press_raw = raw_elbow if wrist_overhead else min(raw_elbow, 95.0)
        elbow = self.smoother.smooth("primary", effective_press_raw, timestamp)
        arch = self.smoother.smooth("secondary", raw_arch, timestamp)
        if arch > 23.0 and wrist_overhead:
            issues.append("Excessive lower-back arch (>23 deg) — brace abs and glutes")
        return FrameMetrics(
            primary_angle=elbow,
            secondary_metric=arch,
            auxiliary_angle=raw_elbow,
            joint_focus=(int(el.x), int(el.y)),
            secondary_focus=(int(sh.x), int(sh.y)),
            instant_issues=issues,
            wrist_above_shoulder=wrist_overhead,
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
        self._last_timestamp = timestamp
        self._last_primary = p

        if len(self.timeline) == 0 or (timestamp - self.timeline[-1]["t"]) >= 0.08:
            self.timeline.append(
                {
                    "t": round(timestamp, 2),
                    "primary": round(p, 1),
                    "secondary": round(s, 1),
                }
            )

        if self.exercise_id == "shoulder_press":
            self._step_ascending_exercise(p, s, metrics.instant_issues, metrics.wrist_above_shoulder, timestamp)
        else:
            self._step_descending_exercise(p, s, metrics.instant_issues, timestamp)

        if canvas is not None:
            self._annotate_frame(canvas, pose, metrics)

        return self.snapshot(metrics=metrics)

    def _thresholds(self) -> Tuple[float, float, float, str]:
        """Return (return_lockout_thresh, enter_rep_thresh, target_depth_thresh, shallow_msg)."""
        table = {
            "squat": (150.0, 138.0, 106.0, "Shallow squat depth — lower hips until knees <= 106 deg"),
            "pushup": (150.0, 136.0, 100.0, "Incomplete push-up depth — bend elbows to <= 100 deg"),
            "deadlift": (156.0, 144.0, 120.0, "Short hip hinge — push hips back to <= 120 deg"),
            "lunge": (150.0, 136.0, 106.0, "Shallow lunge — lower front knee to <= 106 deg"),
            "bicep_curl": (142.0, 126.0, 70.0, "Incomplete curl contraction — squeeze elbow to <= 70 deg"),
        }
        return table[self.exercise_id]

    def _reset_rep_accumulators(self, primary: float, secondary: float, timestamp: float) -> None:
        self._rep_start_t = timestamp
        self._rep_min_primary = primary
        self._rep_max_primary = primary
        self._rep_secondary_samples = [secondary]
        self._rep_fault_counts = {}
        self._rep_frame_count = 1

    def _accumulate_rep_frame(self, primary: float, secondary: float, instant_issues: List[str]) -> None:
        self._rep_min_primary = min(self._rep_min_primary, primary)
        self._rep_max_primary = max(self._rep_max_primary, primary)
        self._rep_secondary_samples.append(secondary)
        self._rep_frame_count += 1
        for iss in instant_issues:
            self._rep_fault_counts[iss] = self._rep_fault_counts.get(iss, 0) + 1

    def _sustained_faults(self) -> List[str]:
        """Only report faults that persisted across >= 3 frames or >= 25% of the rep."""
        min_frames = min(3, max(1, int(round(self._rep_frame_count * 0.25))))
        return [
            iss
            for iss, count in sorted(self._rep_fault_counts.items(), key=lambda x: x[1], reverse=True)
            if count >= min_frames
        ]

    def _step_descending_exercise(
        self, primary: float, secondary: float, instant_issues: List[str], timestamp: float
    ) -> None:
        start_th, enter_th, target_th, shallow_msg = self._thresholds()

        if self.phase == "ready":
            if primary < enter_th:
                self.phase = "in_rep"
                self._reset_rep_accumulators(primary, secondary, timestamp)
                for iss in instant_issues:
                    self._rep_fault_counts[iss] = 1
                self._reached_working_zone = primary <= target_th
                self.last_cue = "Controlled movement — hit target range"
                self.last_status = "warn" if instant_issues else "good"
            else:
                self.last_cue = instant_issues[0] if instant_issues else "Ready — initiate next rep"
                self.last_status = "warn" if instant_issues else "good"
            return

        self._accumulate_rep_frame(primary, secondary, instant_issues)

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

        if primary >= start_th and self._rep_start_t is not None and (timestamp - self._rep_start_t) >= 0.35:
            issues = self._sustained_faults()
            if not self._reached_working_zone:
                issues.insert(0, shallow_msg)
            self._finalize_rep(timestamp, issues)

    def _step_ascending_exercise(
        self,
        primary: float,
        secondary: float,
        instant_issues: List[str],
        wrist_above_shoulder: bool,
        timestamp: float,
    ) -> None:
        rack_th = 122.0
        press_enter = 128.0
        lockout_th = 155.0

        if self.phase == "ready":
            if wrist_above_shoulder and primary > press_enter:
                self.phase = "in_rep"
                self._reset_rep_accumulators(primary, secondary, timestamp)
                for iss in instant_issues:
                    self._rep_fault_counts[iss] = 1
                self._reached_working_zone = primary >= lockout_th
                self.last_cue = "Pressing overhead — lock out smoothly"
                self.last_status = "warn" if instant_issues else "good"
            else:
                self.last_cue = instant_issues[0] if instant_issues else "Rack position ready — press overhead"
                self.last_status = "warn" if instant_issues else "good"
            return

        self._accumulate_rep_frame(primary, secondary, instant_issues)
        if wrist_above_shoulder and primary >= lockout_th:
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
            issues = self._sustained_faults()
            if not self._reached_working_zone:
                issues.insert(0, "Incomplete overhead lockout — extend elbows >= 155 deg")
            self._finalize_rep(timestamp, issues)

    def finalize_pending_rep_at_eof(self) -> None:
        """If a video clip cuts off right as the athlete finishes ascending/returning, salvage the final rep."""
        if self.phase != "in_rep" or self._rep_start_t is None:
            return
        dur = self._last_timestamp - self._rep_start_t
        if dur < 0.45 or self._last_primary is None:
            return

        if self.exercise_id == "shoulder_press":
            # Must have pressed up significantly and started returning toward rack
            if self._rep_max_primary >= 138.0 and (self._rep_max_primary - self._last_primary) >= 12.0:
                issues = self._sustained_faults()
                if not self._reached_working_zone:
                    issues.insert(0, "Incomplete overhead lockout — extend elbows >= 155 deg")
                self._finalize_rep(self._last_timestamp, issues)
        else:
            _, enter_th, _, shallow_msg = self._thresholds()
            # Must have descended at least 15 deg below enter_th and recovered >= 50% back toward lockout
            if (enter_th - self._rep_min_primary) >= 14.0 and (
                self._last_primary - self._rep_min_primary
            ) >= 16.0:
                issues = self._sustained_faults()
                if not self._reached_working_zone:
                    issues.insert(0, shallow_msg)
                self._finalize_rep(self._last_timestamp, issues)

    def _compute_continuous_rep_score(
        self, min_p: float, max_p: float, sustained_sec: float, dur: float, issues: List[str]
    ) -> int:
        """Compute continuous 0-100 biomechanical quality score from actual measured joint degrees."""
        ex = self.exercise_id

        # 1. Range of Motion component (0 - 55 pts)
        if ex == "squat":
            rom_deficit = max(0.0, min_p - 106.0)
            rom_pts = max(8.0, 55.0 - rom_deficit * 1.35)
            align_excess = max(0.0, sustained_sec - 43.0)
            align_pts = max(0.0, 35.0 - align_excess * 1.55)
        elif ex == "pushup":
            rom_deficit = max(0.0, min_p - 100.0)
            rom_pts = max(8.0, 55.0 - rom_deficit * 1.35)
            sag_deficit = max(0.0, 150.0 - sustained_sec)
            align_pts = max(0.0, 35.0 - sag_deficit * 1.55)
        elif ex == "deadlift":
            rom_deficit = max(0.0, min_p - 120.0)
            rom_pts = max(10.0, 55.0 - rom_deficit * 1.45)
            align_excess = max(0.0, sustained_sec - 76.0)
            align_pts = max(0.0, 35.0 - align_excess * 1.5)
            if any("squatting" in iss for iss in issues):
                align_pts = max(0.0, align_pts - 14.0)
        elif ex == "lunge":
            rom_deficit = max(0.0, min_p - 106.0)
            rom_pts = max(8.0, 55.0 - rom_deficit * 1.35)
            align_excess = max(0.0, sustained_sec - 27.0)
            align_pts = max(0.0, 35.0 - align_excess * 1.65)
        elif ex == "bicep_curl":
            rom_deficit = max(0.0, min_p - 70.0)
            rom_pts = max(8.0, 55.0 - rom_deficit * 1.1)
            align_excess = max(0.0, sustained_sec - 35.0)
            align_pts = max(0.0, 35.0 - align_excess * 1.5)
        else:  # shoulder_press
            rom_deficit = max(0.0, 155.0 - max_p)
            rom_pts = max(8.0, 55.0 - rom_deficit * 1.55)
            align_excess = max(0.0, sustained_sec - 22.0)
            align_pts = max(0.0, 35.0 - align_excess * 1.7)

        # 2. Tempo & control component (0 - 10 pts)
        if dur >= 0.9:
            tempo_pts = 10.0
        else:
            tempo_pts = max(3.0, 10.0 * (dur / 0.9))

        raw_score = rom_pts + align_pts + tempo_pts
        return int(max(12, min(100, round(raw_score))))

    def _sustained_secondary_metric(self) -> float:
        if not self._rep_secondary_samples:
            return 0.0
        arr = np.asarray(self._rep_secondary_samples, dtype=np.float64)
        if self.exercise_id == "pushup":
            # Lower body alignment angle = worse hip sag (use 15th percentile to reject single-frame spikes)
            return float(np.percentile(arr, 15))
        # Higher secondary angle = worse lean/swing/arch (use 85th percentile to reject single-frame spikes)
        return float(np.percentile(arr, 85))

    def _finalize_rep(self, timestamp: float, issues: List[str]) -> None:
        dur = max(0.35, timestamp - (self._rep_start_t or timestamp))
        rep_no = len(self.reps) + 1
        sustained_sec = self._sustained_secondary_metric()
        rep_score = self._compute_continuous_rep_score(
            self._rep_min_primary,
            self._rep_max_primary,
            sustained_sec,
            dur,
            issues,
        )
        is_correct = len(issues) == 0 and rep_score >= 78

        if is_correct:
            self.correct_reps += 1
            feedback = f"Rep {rep_no} ({rep_score}%): Clean range of motion and stable alignment."
            self.last_cue = f"Rep {rep_no} GOOD ({rep_score}%)"
            self.last_status = "good"
        else:
            self.incorrect_reps += 1
            reason = issues[0] if issues else "Slightly limited range of motion"
            if not issues:
                issues = [reason]
            feedback = f"Rep {rep_no} ({rep_score}%): {reason}"
            self.last_cue = f"Rep {rep_no} ({rep_score}%): {reason}"
            self.last_status = "warn" if rep_score >= 65 else "bad"

        self.reps.append(
            RepRecord(
                rep_number=rep_no,
                correct=is_correct,
                rep_score=rep_score,
                min_primary_angle=self._rep_min_primary,
                max_primary_angle=self._rep_max_primary,
                peak_secondary_metric=sustained_sec,
                duration_sec=dur,
                issues=issues,
                feedback=feedback,
            )
        )
        self.phase = "ready"
        self._rep_start_t = None
        self._reached_working_zone = False
        self._rep_fault_counts.clear()
        self._rep_secondary_samples.clear()

    def _annotate_frame(self, canvas: np.ndarray, pose: PoseDetection, metrics: FrameMetrics) -> None:
        draw_pose_skeleton(canvas, pose, highlight_status=self.last_status)
        accent = (
            COLOR_GOOD
            if self.last_status == "good"
            else (COLOR_WARN if self.last_status == "warn" else COLOR_BAD)
        )

        draw_hud_label(
            canvas,
            f"CLEAN: {self.correct_reps}  |  FIX: {self.incorrect_reps}  |  SCORE: {self.form_score()}%",
            (16, 40),
            accent_bgr=COLOR_GOOD if self.incorrect_reps == 0 else COLOR_WARN,
            font_scale=0.56,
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
        """Return continuous biomechanical score (0-100) averaged over measured reps or partial movement."""
        if self.reps:
            return int(round(sum(r.rep_score for r in self.reps) / float(len(self.reps))))

        # If 0 reps completed: inspect actual joint excursion across recorded timeline frames
        if len(self.timeline) < 3:
            return 0
        primaries = [pt["primary"] for pt in self.timeline]
        excursion = max(primaries) - min(primaries)
        if excursion < 14.0:
            # Subject stood still or performed negligible movement for the chosen exercise
            return 0
        # Partial incomplete rep movement: score proportionally to observed excursion (up to 58%)
        return int(min(58, max(15, round(excursion * 0.75))))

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
    max_frames: int = 420,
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

    # Salvage final rep if clip ended right before full lockout threshold
    session.finalize_pending_rep_at_eof()
    if session.total_reps_count() == 0:
        session.last_cue = (
            "No full repetitions detected — ensure full body is visible and matches selected exercise"
        )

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


def _add_total_reps_helper() -> None:
    ExerciseFormSession.total_reps_count = lambda self: self.correct_reps + self.incorrect_reps


_add_total_reps_helper()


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
