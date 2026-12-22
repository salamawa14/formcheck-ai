"""Biomechanical angle geometry, One-Euro temporal smoothing, and OpenCV visual overlays."""

from __future__ import annotations

import math
from typing import Dict, Optional, Tuple

import cv2
import numpy as np

from app.pose_engine import Keypoint, PoseDetection, SKELETON_EDGES

Point2D = Tuple[float, float]

# BGR color constants for crisp athletic HUD overlays
COLOR_GOOD = (136, 204, 16)       # Emerald / Teal-Green
COLOR_WARN = (24, 158, 250)       # Sport Amber / Orange
COLOR_BAD = (68, 68, 239)         # Crisp Red
COLOR_REF = (140, 220, 90)        # Reference plumb / horizontal green
COLOR_BONE = (235, 245, 255)      # High-contrast bone white
COLOR_BG_CHIP = (22, 27, 34)      # Dark HUD pill background


def calculate_joint_angle(a: Point2D, vertex: Point2D, c: Point2D) -> float:
    """Return interior angle ABC in degrees [0, 180] at vertex B."""
    ba = (a[0] - vertex[0], a[1] - vertex[1])
    bc = (c[0] - vertex[0], c[1] - vertex[1])
    norm_ba = math.hypot(ba[0], ba[1])
    norm_bc = math.hypot(bc[0], bc[1])
    if norm_ba < 1e-6 or norm_bc < 1e-6:
        return 180.0
    cos_angle = (ba[0] * bc[0] + ba[1] * bc[1]) / (norm_ba * norm_bc)
    cos_angle = max(-1.0, min(1.0, cos_angle))
    return math.degrees(math.acos(cos_angle))


def angle_from_vertical(lower_pt: Point2D, upper_pt: Point2D) -> float:
    """Return unsigned deviation in degrees [0, 180] from straight upward vertical (0, -1)."""
    dx = upper_pt[0] - lower_pt[0]
    dy = lower_pt[1] - upper_pt[1]  # positive when upper_pt is visually above lower_pt
    norm = math.hypot(dx, dy)
    if norm < 1e-6:
        return 0.0
    cos_val = max(-1.0, min(1.0, dy / norm))
    return math.degrees(math.acos(cos_val))


def signed_angle_from_horizontal(left_pt: Point2D, right_pt: Point2D) -> float:
    """Return tilt angle in degrees relative to horizontal line across two anatomical landmarks.

    Positive value means the second point sits lower on the image than the first.
    """
    dx = abs(right_pt[0] - left_pt[0])
    dy = right_pt[1] - left_pt[1]
    if dx < 1e-4 and abs(dy) < 1e-4:
        return 0.0
    return math.degrees(math.atan2(dy, max(dx, 1e-4)))


class OneEuroFilter:
    """Adaptive low-pass filter eliminating landmark jitter while preserving fast athletic reps."""

    def __init__(self, min_cutoff: float = 1.4, beta: float = 0.03, d_cutoff: float = 1.0) -> None:
        self.min_cutoff = min_cutoff
        self.beta = beta
        self.d_cutoff = d_cutoff
        self._x_prev: Optional[float] = None
        self._dx_prev: float = 0.0
        self._t_prev: Optional[float] = None

    @staticmethod
    def _alpha(cutoff: float, dt: float) -> float:
        tau = 1.0 / (2.0 * math.pi * cutoff)
        return 1.0 / (1.0 + tau / max(dt, 1e-4))

    def filter(self, value: float, timestamp: float) -> float:
        if self._x_prev is None or self._t_prev is None:
            self._x_prev = value
            self._t_prev = timestamp
            return value
        dt = max(timestamp - self._t_prev, 1.0 / 120.0)
        dx = (value - self._x_prev) / dt
        a_d = self._alpha(self.d_cutoff, dt)
        dx_hat = a_d * dx + (1.0 - a_d) * self._dx_prev
        cutoff = self.min_cutoff + self.beta * abs(dx_hat)
        a = self._alpha(cutoff, dt)
        x_hat = a * value + (1.0 - a) * self._x_prev
        self._x_prev = x_hat
        self._dx_prev = dx_hat
        self._t_prev = timestamp
        return x_hat


class AngleSmootherBank:
    """Named collection of One-Euro filters for joint angles across video frames."""

    def __init__(self) -> None:
        self._filters: Dict[str, OneEuroFilter] = {}

    def smooth(self, key: str, value: float, timestamp: float) -> float:
        if key not in self._filters:
            self._filters[key] = OneEuroFilter()
        return self._filters[key].filter(value, timestamp)


def draw_measurement_grid(canvas: np.ndarray, plumb_x: Optional[int] = None) -> None:
    """Render clinical posture measurement grid and vertical plumb line onto image in-place."""
    h, w = canvas.shape[:2]
    step = max(36, min(w, h) // 14)
    overlay = canvas.copy()

    grid_color = (210, 220, 225)
    for x in range(step, w, step):
        cv2.line(overlay, (x, 0), (x, h), grid_color, 1, cv2.LINE_AA)
    for y in range(step, h, step):
        cv2.line(overlay, (0, y), (w, y), grid_color, 1, cv2.LINE_AA)

    cv2.addWeighted(overlay, 0.16, canvas, 0.84, 0, canvas)

    if plumb_x is not None and 0 <= plumb_x < w:
        dash_len = 12
        for y in range(0, h, dash_len * 2):
            cv2.line(
                canvas,
                (plumb_x, y),
                (plumb_x, min(y + dash_len, h - 1)),
                COLOR_REF,
                2,
                cv2.LINE_AA,
            )


def draw_hud_label(
    canvas: np.ndarray,
    text: str,
    origin: Tuple[int, int],
    accent_bgr: Tuple[int, int, int] = COLOR_GOOD,
    font_scale: float = 0.54,
) -> None:
    """Render high-contrast rounded HUD callout badge near a joint or margin."""
    h, w = canvas.shape[:2]
    font = cv2.FONT_HERSHEY_DUPLEX
    thickness = 1
    (tw, th), baseline = cv2.getTextSize(text, font, font_scale, thickness)
    pad_x, pad_y = 10, 7

    x = max(8, min(origin[0], w - tw - pad_x * 2 - 8))
    y = max(th + pad_y * 2 + 6, min(origin[1], h - 10))

    top_left = (x, y - th - pad_y * 2)
    bottom_right = (x + tw + pad_x * 2 + 6, y)

    overlay = canvas.copy()
    cv2.rectangle(overlay, top_left, bottom_right, COLOR_BG_CHIP, -1)
    cv2.addWeighted(overlay, 0.82, canvas, 0.18, 0, canvas)

    # Left status bar strip
    cv2.rectangle(canvas, top_left, (top_left[0] + 4, bottom_right[1]), accent_bgr, -1)
    cv2.rectangle(canvas, top_left, bottom_right, accent_bgr, 1, cv2.LINE_AA)

    cv2.putText(
        canvas,
        text,
        (x + pad_x + 3, y - pad_y - baseline // 2 + 2),
        font,
        font_scale,
        (248, 250, 252),
        thickness,
        cv2.LINE_AA,
    )


def draw_pose_skeleton(
    canvas: np.ndarray,
    pose: PoseDetection,
    highlight_status: str = "good",
    min_score: float = 0.22,
) -> None:
    """Draw clean athletic skeleton lines and joint markers from RTMPose detection."""
    joint_color = (
        COLOR_GOOD
        if highlight_status == "good"
        else (COLOR_WARN if highlight_status == "warn" else COLOR_BAD)
    )

    for a_name, b_name in SKELETON_EDGES:
        a = pose.get(a_name, min_score=min_score)
        b = pose.get(b_name, min_score=min_score)
        if a and b:
            pt_a = (int(round(a.x)), int(round(a.y)))
            pt_b = (int(round(b.x)), int(round(b.y)))
            cv2.line(canvas, pt_a, pt_b, (20, 24, 30), 5, cv2.LINE_AA)
            cv2.line(canvas, pt_a, pt_b, COLOR_BONE, 2, cv2.LINE_AA)

    for name, kp in pose.keypoints.items():
        if name.startswith("mid_") or kp.score < min_score:
            continue
        center = (int(round(kp.x)), int(round(kp.y)))
        cv2.circle(canvas, center, 6, (18, 22, 28), -1, cv2.LINE_AA)
        cv2.circle(canvas, center, 4, joint_color, -1, cv2.LINE_AA)


def draw_horizontal_tilt_indicator(
    canvas: np.ndarray,
    pt_a: Keypoint,
    pt_b: Keypoint,
    label: str,
    tilt_deg: float,
    warn_thresh: float = 3.0,
    bad_thresh: float = 6.0,
) -> None:
    """Draw green horizontal reference line vs actual tilted anatomical line with callout."""
    ax, ay = int(round(pt_a.x)), int(round(pt_a.y))
    bx, by = int(round(pt_b.x)), int(round(pt_b.y))
    mid_y = (ay + by) // 2
    min_x = min(ax, bx) - 22
    max_x = max(ax, bx) + 22

    abs_tilt = abs(tilt_deg)
    color = COLOR_GOOD if abs_tilt < warn_thresh else (COLOR_WARN if abs_tilt < bad_thresh else COLOR_BAD)

    # Ideal horizontal reference line
    cv2.line(canvas, (min_x, mid_y), (max_x, mid_y), COLOR_REF, 1, cv2.LINE_AA)
    # Actual measured segment
    cv2.line(canvas, (ax, ay), (bx, by), color, 3, cv2.LINE_AA)
    cv2.circle(canvas, (ax, ay), 5, color, -1, cv2.LINE_AA)
    cv2.circle(canvas, (bx, by), 5, color, -1, cv2.LINE_AA)

    draw_hud_label(canvas, f"{label}: {abs_tilt:.1f} deg", (max_x + 8, mid_y + 10), accent_bgr=color)
