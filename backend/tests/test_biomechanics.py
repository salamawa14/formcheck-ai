"""Unit tests for biomechanical angle calculations, smoothing, and pose detection structure."""

import math
import numpy as np

from app.biomechanics import (
    OneEuroFilter,
    angle_from_vertical,
    calculate_joint_angle,
    draw_measurement_grid,
    draw_pose_skeleton,
    signed_angle_from_horizontal,
)
from app.pose_engine import Keypoint, PoseDetection


def make_synthetic_pose() -> PoseDetection:
    kps = {
        "nose": Keypoint("nose", 320, 110, 0.96),
        "left_ear": Keypoint("left_ear", 300, 115, 0.93),
        "right_ear": Keypoint("right_ear", 340, 115, 0.94),
        "left_shoulder": Keypoint("left_shoulder", 270, 190, 0.97),
        "right_shoulder": Keypoint("right_shoulder", 370, 198, 0.96),
        "left_elbow": Keypoint("left_elbow", 250, 285, 0.92),
        "right_elbow": Keypoint("right_elbow", 390, 285, 0.92),
        "left_wrist": Keypoint("left_wrist", 245, 370, 0.90),
        "right_wrist": Keypoint("right_wrist", 395, 370, 0.90),
        "left_hip": Keypoint("left_hip", 285, 375, 0.96),
        "right_hip": Keypoint("right_hip", 355, 375, 0.96),
        "left_knee": Keypoint("left_knee", 285, 515, 0.95),
        "right_knee": Keypoint("right_knee", 355, 515, 0.95),
        "left_ankle": Keypoint("left_ankle", 285, 650, 0.94),
        "right_ankle": Keypoint("right_ankle", 355, 650, 0.94),
        "mid_shoulder": Keypoint("mid_shoulder", 320, 194, 0.96),
        "mid_hip": Keypoint("mid_hip", 320, 375, 0.96),
        "mid_ankle": Keypoint("mid_ankle", 320, 650, 0.94),
    }
    return PoseDetection(
        keypoints=kps,
        image_width=640,
        image_height=720,
        mean_confidence=0.95,
        person_detected=True,
        bbox=(245, 110, 395, 650),
    )


def test_right_angle_and_straight_joint():
    assert math.isclose(calculate_joint_angle((0, 0), (0, 100), (100, 100)), 90.0, abs_tol=1e-4)
    assert math.isclose(calculate_joint_angle((0, 0), (0, 100), (0, 200)), 180.0, abs_tol=1e-4)


def test_vertical_and_horizontal_deviations():
    assert math.isclose(angle_from_vertical((200, 400), (200, 200)), 0.0, abs_tol=1e-4)
    assert math.isclose(angle_from_vertical((200, 400), (400, 200)), 45.0, abs_tol=1e-3)
    tilt = signed_angle_from_horizontal((100, 200), (200, 210))
    assert 5.5 < tilt < 5.9


def test_one_euro_filter_dampens_spike():
    filt = OneEuroFilter(min_cutoff=1.2, beta=0.02)
    steady = [filt.filter(90.0, t * 0.033) for t in range(5)]
    assert math.isclose(steady[-1], 90.0, abs_tol=1e-4)
    spiked = filt.filter(130.0, 5 * 0.033)
    assert 90.0 < spiked < 130.0


def test_opencv_skeleton_and_grid_overlay_renders():
    canvas = np.zeros((720, 640, 3), dtype=np.uint8)
    pose = make_synthetic_pose()
    draw_measurement_grid(canvas, plumb_x=320)
    draw_pose_skeleton(canvas, pose, highlight_status="good")
    assert int(canvas.sum()) > 0
