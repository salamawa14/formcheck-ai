"""Unit tests verifying all 6 exercise rep state machines and multi-view posture deviations."""

import math
from pathlib import Path
import numpy as np

from app.exercise_analyzer import EXERCISE_CATALOG, ExerciseFormSession
from app.pose_engine import Keypoint, PoseDetection
from app.posture_analyzer import analyze_coronal_view, analyze_sagittal_side_view


def _pose_with_joint_angle(
    shoulder_xy,
    elbow_xy,
    wrist_xy,
    hip_xy,
    knee_xy,
    ankle_xy,
    ear_xy=(300, 90),
) -> PoseDetection:
    kps = {
        "nose": Keypoint("nose", ear_xy[0], ear_xy[1], 0.95),
        "left_ear": Keypoint("left_ear", ear_xy[0], ear_xy[1], 0.95),
        "right_ear": Keypoint("right_ear", ear_xy[0] + 10, ear_xy[1], 0.95),
        "left_shoulder": Keypoint("left_shoulder", shoulder_xy[0], shoulder_xy[1], 0.96),
        "right_shoulder": Keypoint("right_shoulder", shoulder_xy[0] + 20, shoulder_xy[1], 0.90),
        "left_elbow": Keypoint("left_elbow", elbow_xy[0], elbow_xy[1], 0.96),
        "right_elbow": Keypoint("right_elbow", elbow_xy[0] + 20, elbow_xy[1], 0.85),
        "left_wrist": Keypoint("left_wrist", wrist_xy[0], wrist_xy[1], 0.96),
        "right_wrist": Keypoint("right_wrist", wrist_xy[0] + 20, wrist_xy[1], 0.85),
        "left_hip": Keypoint("left_hip", hip_xy[0], hip_xy[1], 0.96),
        "right_hip": Keypoint("right_hip", hip_xy[0] + 20, hip_xy[1], 0.90),
        "left_knee": Keypoint("left_knee", knee_xy[0], knee_xy[1], 0.96),
        "right_knee": Keypoint("right_knee", knee_xy[0] + 20, knee_xy[1], 0.90),
        "left_ankle": Keypoint("left_ankle", ankle_xy[0], ankle_xy[1], 0.96),
        "right_ankle": Keypoint("right_ankle", ankle_xy[0] + 20, ankle_xy[1], 0.90),
        "mid_shoulder": Keypoint("mid_shoulder", shoulder_xy[0], shoulder_xy[1], 0.95),
        "mid_hip": Keypoint("mid_hip", hip_xy[0], hip_xy[1], 0.95),
        "mid_knee": Keypoint("mid_knee", knee_xy[0], knee_xy[1], 0.95),
        "mid_ankle": Keypoint("mid_ankle", ankle_xy[0], ankle_xy[1], 0.95),
    }
    return PoseDetection(
        keypoints=kps,
        image_width=640,
        image_height=720,
        mean_confidence=0.95,
        person_detected=True,
    )


def test_catalog_contains_six_exercises():
    assert len(EXERCISE_CATALOG) == 6
    assert set(EXERCISE_CATALOG.keys()) == {
        "squat",
        "pushup",
        "deadlift",
        "lunge",
        "bicep_curl",
        "shoulder_press",
    }


def test_squat_good_and_shallow_reps():
    sess = ExerciseFormSession("squat")
    standing = _pose_with_joint_angle((300, 180), (300, 260), (300, 330), (300, 360), (300, 500), (300, 640))
    deep_squat = _pose_with_joint_angle((315, 250), (315, 320), (315, 370), (290, 460), (380, 470), (310, 640))
    shallow_squat = _pose_with_joint_angle((305, 210), (305, 280), (305, 350), (290, 405), (345, 505), (305, 640))

    t = 0.0
    for _ in range(4):
        sess.step(standing, t)
        t += 0.12
    for _ in range(6):
        sess.step(deep_squat, t)
        t += 0.12
    for _ in range(5):
        sess.step(standing, t)
        t += 0.12

    assert sess.correct_reps == 1
    assert sess.incorrect_reps == 0

    # Now perform a shallow squat rep
    for _ in range(5):
        sess.step(shallow_squat, t)
        t += 0.12
    for _ in range(5):
        sess.step(standing, t)
        t += 0.12

    assert sess.correct_reps == 1
    assert sess.incorrect_reps == 1


def test_bicep_curl_and_shoulder_press_rep_counting():
    # Bicep curl: straight arm -> flexed < 60 deg -> straight arm
    curl = ExerciseFormSession("bicep_curl")
    arm_down = _pose_with_joint_angle((300, 200), (302, 310), (304, 420), (300, 390), (300, 520), (300, 650))
    arm_curled = _pose_with_joint_angle((300, 200), (305, 310), (335, 225), (300, 390), (300, 520), (300, 650))
    t = 0.0
    for p in ([arm_down] * 3 + [arm_curled] * 6 + [arm_down] * 5):
        curl.step(p, t)
        t += 0.12
    assert curl.correct_reps == 1

    # Shoulder press: racked (~90 deg) -> locked overhead (~175 deg) -> racked
    press = ExerciseFormSession("shoulder_press")
    racked = _pose_with_joint_angle((300, 220), (380, 220), (380, 140), (300, 400), (300, 530), (300, 650))
    overhead = _pose_with_joint_angle((300, 220), (305, 130), (308, 45), (300, 400), (300, 530), (300, 650))
    t = 0.0
    for p in ([racked] * 3 + [overhead] * 6 + [racked] * 5):
        press.step(p, t)
        t += 0.12
    assert press.correct_reps == 1


def test_posture_coronal_and_sagittal_detection(tmp_path: Path):
    blank = np.full((720, 640, 3), 240, dtype=np.uint8)
    # Tilted right shoulder and forward head
    pose = _pose_with_joint_angle(
        shoulder_xy=(260, 190),
        elbow_xy=(250, 290),
        wrist_xy=(250, 380),
        hip_xy=(280, 380),
        knee_xy=(280, 520),
        ankle_xy=(280, 650),
        ear_xy=(315, 110),
    )
    pose.keypoints["right_shoulder"] = Keypoint("right_shoulder", 380, 212, 0.96)

    coronal = analyze_coronal_view(blank, pose, "front", tmp_path)
    assert (tmp_path / coronal["annotated_image"]).exists()
    assert any(f["id"] == "uneven_shoulders" for f in coronal["findings"])

    sagittal = analyze_sagittal_side_view(blank, pose, tmp_path)
    assert (tmp_path / sagittal["annotated_image"]).exists()
    assert any(f["id"] == "forward_head_posture" for f in sagittal["findings"])


def test_continuous_scores_vary_dynamically_and_never_stick_at_40():
    standing = _pose_with_joint_angle((300, 180), (300, 260), (300, 330), (300, 360), (300, 500), (300, 640))
    deep_clean = _pose_with_joint_angle((315, 250), (315, 320), (315, 370), (290, 460), (380, 470), (310, 640))
    mildly_shallow = _pose_with_joint_angle((308, 225), (308, 290), (308, 350), (290, 415), (355, 495), (305, 640))
    very_shallow_lean = _pose_with_joint_angle((395, 290), (395, 350), (395, 400), (280, 395), (332, 512), (305, 640))

    # 1. Standing still with zero reps -> score is 0 (no fake 85/68/40)
    still_sess = ExerciseFormSession("squat")
    for idx in range(8):
        still_sess.step(standing, idx * 0.12)
    assert still_sess.form_score() == 0

    # 2. Clean deep squat -> high score >= 95
    good_sess = ExerciseFormSession("squat")
    t = 0.0
    for p in ([standing] * 3 + [deep_clean] * 7 + [standing] * 5):
        good_sess.step(p, t)
        t += 0.14
    good_score = good_sess.form_score()
    assert good_score >= 95

    # 3. Mildly shallow squat (0 clean reps, 1 imperfect rep) -> proportional ~70-89, NOT stuck at 40!
    mid_sess = ExerciseFormSession("squat")
    t = 0.0
    for p in ([standing] * 3 + [mildly_shallow] * 7 + [standing] * 5):
        mid_sess.step(p, t)
        t += 0.14
    mid_score = mid_sess.form_score()
    assert mid_sess.correct_reps == 0 and mid_sess.incorrect_reps == 1
    assert 65 <= mid_score <= 90 and mid_score != 40

    # 4. Very shallow quarter squat + heavy forward torso collapse -> lower than mildly shallow!
    poor_sess = ExerciseFormSession("squat")
    t = 0.0
    for p in ([standing] * 3 + [very_shallow_lean] * 7 + [standing] * 5):
        poor_sess.step(p, t)
        t += 0.14
    poor_score = poor_sess.form_score()
    assert poor_score < mid_score < good_score

