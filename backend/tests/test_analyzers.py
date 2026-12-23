"""Unit tests verifying strict multi-joint kinematic grading, beginner fault detection, and posture analysis."""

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
    right_x_offset=20,
) -> PoseDetection:
    kps = {
        "nose": Keypoint("nose", ear_xy[0], ear_xy[1], 0.95),
        "left_ear": Keypoint("left_ear", ear_xy[0], ear_xy[1], 0.95),
        "right_ear": Keypoint("right_ear", ear_xy[0] + 10, ear_xy[1], 0.95),
        "left_shoulder": Keypoint("left_shoulder", shoulder_xy[0], shoulder_xy[1], 0.96),
        "right_shoulder": Keypoint("right_shoulder", shoulder_xy[0] + right_x_offset, shoulder_xy[1], 0.90),
        "left_elbow": Keypoint("left_elbow", elbow_xy[0], elbow_xy[1], 0.96),
        "right_elbow": Keypoint("right_elbow", elbow_xy[0] + right_x_offset, elbow_xy[1], 0.85),
        "left_wrist": Keypoint("left_wrist", wrist_xy[0], wrist_xy[1], 0.96),
        "right_wrist": Keypoint("right_wrist", wrist_xy[0] + right_x_offset, wrist_xy[1], 0.85),
        "left_hip": Keypoint("left_hip", hip_xy[0], hip_xy[1], 0.96),
        "right_hip": Keypoint("right_hip", hip_xy[0] + right_x_offset, hip_xy[1], 0.90),
        "left_knee": Keypoint("left_knee", knee_xy[0], knee_xy[1], 0.96),
        "right_knee": Keypoint("right_knee", knee_xy[0] + right_x_offset, knee_xy[1], 0.90),
        "left_ankle": Keypoint("left_ankle", ankle_xy[0], ankle_xy[1], 0.96),
        "right_ankle": Keypoint("right_ankle", ankle_xy[0] + right_x_offset, ankle_xy[1], 0.90),
        "mid_shoulder": Keypoint("mid_shoulder", shoulder_xy[0] + right_x_offset / 2.0, shoulder_xy[1], 0.95),
        "mid_hip": Keypoint("mid_hip", hip_xy[0] + right_x_offset / 2.0, hip_xy[1], 0.95),
        "mid_knee": Keypoint("mid_knee", knee_xy[0] + right_x_offset / 2.0, knee_xy[1], 0.95),
        "mid_ankle": Keypoint("mid_ankle", ankle_xy[0] + right_x_offset / 2.0, ankle_xy[1], 0.95),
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


def test_squat_textbook_vs_shallow_and_bottom_lean():
    sess = ExerciseFormSession("squat")
    standing = _pose_with_joint_angle((300, 180), (300, 260), (300, 330), (300, 360), (300, 500), (300, 640))
    # Textbook parallel squat (~89 deg knee, hip crease at knee height, controlled upright trunk)
    deep_squat = _pose_with_joint_angle((315, 250), (315, 320), (315, 370), (290, 462), (355, 470), (310, 640))
    # Half squat (~112 deg knee, hips high above knees)
    shallow_squat = _pose_with_joint_angle((308, 220), (308, 285), (308, 350), (290, 412), (350, 498), (305, 640))

    t = 0.0
    for p in ([standing] * 4 + [deep_squat] * 9 + [standing] * 6):
        sess.step(p, t)
        t += 0.14

    assert sess.correct_reps == 1
    assert sess.incorrect_reps == 0
    assert 85 <= sess.reps[0].rep_score <= 99

    # Shallow beginner squat MUST be rejected
    for p in ([shallow_squat] * 8 + [standing] * 6):
        sess.step(p, t)
        t += 0.14

    assert sess.correct_reps == 1
    assert sess.incorrect_reps == 1
    assert sess.reps[1].rep_score < 77


def test_beginner_bottom_only_lean_and_front_valgus_caught():
    standing = _pose_with_joint_angle((300, 180), (300, 260), (300, 330), (300, 360), (300, 500), (300, 640))
    mid_descent = _pose_with_joint_angle((312, 215), (312, 285), (312, 345), (294, 415), (345, 490), (308, 640))
    # Deep squat where torso folds heavily forward (>42 deg) ONLY during the 3 bottom turnaround frames
    bottom_fold = _pose_with_joint_angle((430, 330), (430, 390), (430, 440), (285, 462), (355, 470), (310, 640))

    sess = ExerciseFormSession("squat")
    t = 0.0
    sequence = [standing] * 4 + [mid_descent] * 4 + [bottom_fold] * 3 + [mid_descent] * 4 + [standing] * 5
    for p in sequence:
        sess.step(p, t)
        t += 0.13

    assert sess.correct_reps == 0
    assert sess.incorrect_reps == 1
    assert sess.reps[0].rep_score <= 76
    assert any("lean" in iss.lower() or "mismatch" in iss.lower() for iss in sess.reps[0].issues)

    # Front-view beginner squat with inward knee valgus cave
    front_stand = _pose_with_joint_angle(
        (240, 180), (225, 270), (225, 350), (255, 360), (250, 500), (245, 640), right_x_offset=140
    )
    front_valgus = _pose_with_joint_angle(
        (240, 255), (225, 335), (225, 405), (255, 455), (290, 475), (245, 640), right_x_offset=140
    )
    # Force right knee inward so knee_span << ankle_span
    front_valgus.keypoints["left_knee"] = Keypoint("left_knee", 292, 475, 0.96)
    front_valgus.keypoints["right_knee"] = Keypoint("right_knee", 332, 475, 0.96)
    front_valgus.keypoints["left_ankle"] = Keypoint("left_ankle", 245, 640, 0.96)
    front_valgus.keypoints["right_ankle"] = Keypoint("right_ankle", 385, 640, 0.96)

    valgus_sess = ExerciseFormSession("squat")
    t = 0.0
    for p in ([front_stand] * 4 + [front_valgus] * 8 + [front_stand] * 5):
        valgus_sess.step(p, t)
        t += 0.14
    assert valgus_sess.correct_reps == 0
    assert valgus_sess.incorrect_reps == 1
    assert any("valgus" in iss.lower() for iss in valgus_sess.reps[0].issues)


def test_bicep_curl_strict_vs_swing_cheat_and_standing_pushup_guard():
    # 1. Clean strict bicep curl (<55 deg top squeeze, pinned elbow, full extension)
    curl = ExerciseFormSession("bicep_curl")
    arm_down = _pose_with_joint_angle((300, 200), (304, 310), (308, 420), (300, 390), (300, 520), (300, 650))
    arm_curled = _pose_with_joint_angle((300, 200), (308, 310), (332, 224), (300, 390), (300, 520), (300, 650))
    t = 0.0
    for p in ([arm_down] * 4 + [arm_curled] * 8 + [arm_down] * 5):
        curl.step(p, t)
        t += 0.14
    assert curl.correct_reps == 1

    # 2. Beginner cheat curl swinging elbow far forward & rocking torso backward
    cheat_curl = ExerciseFormSession("bicep_curl")
    cheat_top = _pose_with_joint_angle((265, 205), (345, 285), (350, 205), (305, 390), (300, 520), (300, 650))
    t = 0.0
    for p in ([arm_down] * 4 + [cheat_top] * 8 + [arm_down] * 5):
        cheat_curl.step(p, t)
        t += 0.14
    assert cheat_curl.correct_reps == 0
    assert cheat_curl.incorrect_reps == 1
    assert cheat_curl.reps[0].rep_score <= 76

    # 3. Standing upright and bending arms while Push-Up is selected MUST NOT count as push-up reps
    fake_pushup = ExerciseFormSession("pushup")
    t = 0.0
    for p in ([arm_down] * 4 + [arm_curled] * 8 + [arm_down] * 5):
        fake_pushup.step(p, t)
        t += 0.14
    assert fake_pushup.total_reps_count() == 0


def test_shoulder_press_clean_vs_incomplete_or_arched():
    press = ExerciseFormSession("shoulder_press")
    racked = _pose_with_joint_angle(
        (300, 220), (365, 235), (360, 155), (300, 400), (300, 530), (300, 650), ear_xy=(300, 145)
    )
    overhead = _pose_with_joint_angle(
        (300, 220), (304, 130), (306, 42), (300, 400), (300, 530), (300, 650), ear_xy=(300, 145)
    )
    t = 0.0
    for p in ([racked] * 4 + [overhead] * 8 + [racked] * 5):
        press.step(p, t)
        t += 0.14
    assert press.correct_reps == 1
    assert 84 <= press.reps[0].rep_score <= 99

    # Beginner half-press with heavy lower-back arch
    bad_press = ExerciseFormSession("shoulder_press")
    arched_half_top = _pose_with_joint_angle(
        (248, 225), (295, 150), (320, 95), (305, 400), (300, 530), (300, 650), ear_xy=(255, 150)
    )
    t = 0.0
    for p in ([racked] * 4 + [arched_half_top] * 8 + [racked] * 5):
        bad_press.step(p, t)
        t += 0.14
    assert bad_press.correct_reps == 0
    assert bad_press.incorrect_reps == 1
    assert bad_press.reps[0].rep_score < 76


def test_posture_coronal_and_sagittal_detection(tmp_path: Path):
    blank = np.full((720, 640, 3), 240, dtype=np.uint8)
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
