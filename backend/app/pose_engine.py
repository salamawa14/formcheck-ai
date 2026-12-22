"""RTMPose (MMPose ONNX) keypoint detection and preprocessing engine."""

from __future__ import annotations

from dataclasses import dataclass
import io
import logging
import threading
from typing import Dict, List, Optional, Tuple

import cv2
import numpy as np
from PIL import Image, ImageOps

from app.config import settings

logger = logging.getLogger(__name__)

# COCO-17 standard keypoint mapping produced by RTMPose Body models
COCO_KEYPOINTS: Tuple[str, ...] = (
    "nose",
    "left_eye",
    "right_eye",
    "left_ear",
    "right_ear",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
)

SKELETON_EDGES: Tuple[Tuple[str, str], ...] = (
    ("left_ear", "left_shoulder"),
    ("right_ear", "right_shoulder"),
    ("left_shoulder", "right_shoulder"),
    ("left_shoulder", "left_elbow"),
    ("left_elbow", "left_wrist"),
    ("right_shoulder", "right_elbow"),
    ("right_elbow", "right_wrist"),
    ("left_shoulder", "left_hip"),
    ("right_shoulder", "right_hip"),
    ("left_hip", "right_hip"),
    ("left_hip", "left_knee"),
    ("left_knee", "left_ankle"),
    ("right_hip", "right_knee"),
    ("right_knee", "right_ankle"),
)


@dataclass
class Keypoint:
    name: str
    x: float
    y: float
    score: float

    def as_point(self) -> Tuple[float, float]:
        return (self.x, self.y)


@dataclass
class PoseDetection:
    keypoints: Dict[str, Keypoint]
    image_width: int
    image_height: int
    mean_confidence: float
    person_detected: bool
    bbox: Optional[Tuple[float, float, float, float]] = None

    def get(self, name: str, min_score: float = 0.20) -> Optional[Keypoint]:
        kp = self.keypoints.get(name)
        if kp is None or kp.score < min_score:
            return None
        return kp

    def midpoint(self, name_a: str, name_b: str, min_score: float = 0.20) -> Optional[Keypoint]:
        a = self.get(name_a, min_score=min_score)
        b = self.get(name_b, min_score=min_score)
        if a and b:
            return Keypoint(
                name=f"mid_{name_a}_{name_b}",
                x=(a.x + b.x) / 2.0,
                y=(a.y + b.y) / 2.0,
                score=min(a.score, b.score),
            )
        return a or b

    def dominant_side(self) -> str:
        """Choose left or right side based on higher total landmark confidence (ideal for side view)."""
        left_names = ("left_ear", "left_shoulder", "left_elbow", "left_wrist", "left_hip", "left_knee", "left_ankle")
        right_names = ("right_ear", "right_shoulder", "right_elbow", "right_wrist", "right_hip", "right_knee", "right_ankle")
        left_score = sum(self.keypoints[n].score for n in left_names if n in self.keypoints)
        right_score = sum(self.keypoints[n].score for n in right_names if n in self.keypoints)
        return "left" if left_score >= right_score else "right"

    def to_dict(self) -> Dict[str, Dict[str, float]]:
        return {
            name: {
                "x": round(kp.x, 2),
                "y": round(kp.y, 2),
                "score": round(kp.score, 3),
            }
            for name, kp in self.keypoints.items()
        }


def decode_image_bytes(raw_bytes: bytes, max_dim: int = 1280) -> np.ndarray:
    """Decode uploaded image bytes honoring EXIF rotation and returning BGR ndarray."""
    pil_img = Image.open(io.BytesIO(raw_bytes))
    pil_img = ImageOps.exif_transpose(pil_img).convert("RGB")
    w, h = pil_img.size
    if max(w, h) > max_dim:
        scale = max_dim / float(max(w, h))
        pil_img = pil_img.resize((int(w * scale), int(h * scale)), Image.Resampling.LANCZOS)
    rgb = np.asarray(pil_img, dtype=np.uint8)
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


class RTMPoseDetector:
    """Singleton wrapper around rtmlib Body (YOLOX + RTMPose ONNX Runtime)."""

    _instance: Optional["RTMPoseDetector"] = None
    _lock = threading.Lock()

    def __init__(self) -> None:
        self._model = None
        self._init_lock = threading.Lock()

    @classmethod
    def instance(cls) -> "RTMPoseDetector":
        with cls._lock:
            if cls._instance is None:
                cls._instance = cls()
            return cls._instance

    def _ensure_loaded(self) -> None:
        if self._model is not None:
            return
        with self._init_lock:
            if self._model is not None:
                return
            from rtmlib import Body

            logger.info(
                "Loading RTMPose ONNX model (mode=%s, backend=%s, device=%s)...",
                settings.rtmpose_mode,
                settings.rtmpose_backend,
                settings.rtmpose_device,
            )
            self._model = Body(
                to_openpose=False,
                mode=settings.rtmpose_mode,
                backend=settings.rtmpose_backend,
                device=settings.rtmpose_device,
            )
            logger.info("RTMPose ONNX model loaded successfully.")

    def detect(self, bgr_image: np.ndarray) -> PoseDetection:
        self._ensure_loaded()
        h, w = bgr_image.shape[:2]
        keypoints_arr, scores_arr = self._model(bgr_image)

        if keypoints_arr is None or len(keypoints_arr) == 0:
            return PoseDetection(
                keypoints={},
                image_width=w,
                image_height=h,
                mean_confidence=0.0,
                person_detected=False,
            )

        # Pick the most prominent subject (combination of bounding area and keypoint confidence)
        best_idx = self._select_primary_person(keypoints_arr, scores_arr, w, h)
        person_kps = keypoints_arr[best_idx]
        person_scores = scores_arr[best_idx]

        kp_map: Dict[str, Keypoint] = {}
        valid_xs: List[float] = []
        valid_ys: List[float] = []

        for idx, name in enumerate(COCO_KEYPOINTS):
            if idx >= len(person_kps):
                break
            x_val = float(person_kps[idx][0])
            y_val = float(person_kps[idx][1])
            sc_val = float(person_scores[idx])
            kp_map[name] = Keypoint(name=name, x=x_val, y=y_val, score=sc_val)
            if sc_val >= 0.25:
                valid_xs.append(x_val)
                valid_ys.append(y_val)

        # Add synthesized anatomical midpoints used across posture & exercise analysis
        self._augment_anatomical_midpoints(kp_map)

        core_scores = [
            kp_map[n].score
            for n in ("left_shoulder", "right_shoulder", "left_hip", "right_hip", "left_knee", "right_knee")
            if n in kp_map
        ]
        mean_conf = float(np.mean(core_scores)) if core_scores else 0.0
        bbox = (
            (min(valid_xs), min(valid_ys), max(valid_xs), max(valid_ys))
            if valid_xs and valid_ys
            else None
        )

        return PoseDetection(
            keypoints=kp_map,
            image_width=w,
            image_height=h,
            mean_confidence=mean_conf,
            person_detected=mean_conf >= 0.22 and len(valid_xs) >= 5,
            bbox=bbox,
        )

    @staticmethod
    def _select_primary_person(
        keypoints_arr: np.ndarray, scores_arr: np.ndarray, img_w: int, img_h: int
    ) -> int:
        if len(keypoints_arr) == 1:
            return 0
        best_idx = 0
        best_rank = -1.0
        center_x, center_y = img_w / 2.0, img_h / 2.0
        for idx in range(len(keypoints_arr)):
            pts = keypoints_arr[idx]
            scs = scores_arr[idx]
            mask = scs > 0.2
            if not np.any(mask):
                continue
            valid_pts = pts[mask]
            area = float(
                (np.max(valid_pts[:, 0]) - np.min(valid_pts[:, 0]))
                * (np.max(valid_pts[:, 1]) - np.min(valid_pts[:, 1]))
            )
            mean_sc = float(np.mean(scs[mask]))
            cx = float(np.mean(valid_pts[:, 0]))
            cy = float(np.mean(valid_pts[:, 1]))
            dist_penalty = np.hypot(cx - center_x, cy - center_y) / max(img_w, img_h)
            rank = (area / float(img_w * img_h + 1.0)) * 0.65 + mean_sc * 0.45 - dist_penalty * 0.15
            if rank > best_rank:
                best_rank = rank
                best_idx = idx
        return best_idx

    @staticmethod
    def _augment_anatomical_midpoints(kp_map: Dict[str, Keypoint]) -> None:
        pairs = (
            ("mid_shoulder", "left_shoulder", "right_shoulder"),
            ("mid_hip", "left_hip", "right_hip"),
            ("mid_ear", "left_ear", "right_ear"),
            ("mid_ankle", "left_ankle", "right_ankle"),
            ("mid_knee", "left_knee", "right_knee"),
        )
        for target, a_name, b_name in pairs:
            a = kp_map.get(a_name)
            b = kp_map.get(b_name)
            if a and b:
                kp_map[target] = Keypoint(
                    name=target,
                    x=(a.x + b.x) / 2.0,
                    y=(a.y + b.y) / 2.0,
                    score=min(a.score, b.score),
                )
