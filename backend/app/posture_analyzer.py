"""Multi-view static body posture analyzer (Front, Side, and optional Back view) using RTMPose."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List, Optional
import uuid

import cv2
import numpy as np

from app.biomechanics import (
    COLOR_BAD,
    COLOR_GOOD,
    COLOR_WARN,
    angle_from_vertical,
    calculate_joint_angle,
    draw_horizontal_tilt_indicator,
    draw_hud_label,
    draw_measurement_grid,
    draw_pose_skeleton,
    signed_angle_from_horizontal,
)
from app.pose_engine import PoseDetection, RTMPoseDetector, decode_image_bytes


def _severity(value: float, mild_th: float, mod_th: float, sev_th: float) -> str:
    v = abs(value)
    if v < mild_th:
        return "normal"
    if v < mod_th:
        return "mild"
    if v < sev_th:
        return "moderate"
    return "elevated"


def _status_color(severity: str):
    if severity == "normal":
        return COLOR_GOOD
    if severity == "mild":
        return COLOR_WARN
    return COLOR_BAD


def analyze_coronal_view(
    bgr_img: np.ndarray,
    pose: PoseDetection,
    view_label: str,
    output_dir: Path,
) -> Dict[str, Any]:
    """Analyze Front or Back coronal posture view (Head tilt, Shoulder drop, Pelvic obliquity, Knee alignment)."""
    annotated = bgr_img.copy()
    mid_ankle = pose.get("mid_ankle")
    mid_hip = pose.get("mid_hip")
    plumb_x = int(round((mid_ankle or mid_hip).x)) if (mid_ankle or mid_hip) else bgr_img.shape[1] // 2

    draw_measurement_grid(annotated, plumb_x=plumb_x)
    draw_pose_skeleton(annotated, pose, highlight_status="good")

    metrics: List[Dict[str, Any]] = []
    findings: List[Dict[str, Any]] = []

    # 1. Head / Ear Lateral Tilt
    le, re = pose.get("left_ear") or pose.get("left_eye"), pose.get("right_ear") or pose.get("right_eye")
    if le and re:
        left_pt, right_pt = (le, re) if le.x <= re.x else (re, le)
        head_tilt = signed_angle_from_horizontal(left_pt.as_point(), right_pt.as_point())
        sev = _severity(head_tilt, 2.8, 5.5, 9.0)
        draw_horizontal_tilt_indicator(annotated, left_pt, right_pt, "Head Tilt", head_tilt, 2.8, 5.5)
        metrics.append(
            {
                "key": f"{view_label}_head_tilt_deg",
                "label": f"Head Lateral Tilt ({view_label.title()})",
                "value": round(abs(head_tilt), 1),
                "unit": "deg",
                "normal_range": "< 2.8 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "lateral_head_tilt",
                    "title": "Lateral Neck / Head Tilt",
                    "severity": sev,
                    "measured": f"{abs(head_tilt):.1f} deg",
                    "view": view_label,
                    "explanation": "Your head tilts laterally away from horizontal level, often linked to tight upper trapezius or sternocleidomastoid muscles on one side.",
                }
            )

    # 2. Shoulder Level Asymmetry
    ls, rs = pose.get("left_shoulder"), pose.get("right_shoulder")
    if ls and rs:
        left_pt, right_pt = (ls, rs) if ls.x <= rs.x else (rs, ls)
        sh_tilt = signed_angle_from_horizontal(left_pt.as_point(), right_pt.as_point())
        sev = _severity(sh_tilt, 2.5, 5.0, 8.0)
        draw_horizontal_tilt_indicator(annotated, left_pt, right_pt, "Shoulder Tilt", sh_tilt, 2.5, 5.0)
        lower_side = "right" if rs.y > ls.y else "left"
        metrics.append(
            {
                "key": f"{view_label}_shoulder_tilt_deg",
                "label": f"Shoulder Height Asymmetry ({view_label.title()})",
                "value": round(abs(sh_tilt), 1),
                "unit": "deg",
                "normal_range": "< 2.5 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "uneven_shoulders",
                    "title": f"Uneven Shoulders ({lower_side.title()} Side Lower)",
                    "severity": sev,
                    "measured": f"{abs(sh_tilt):.1f} deg",
                    "view": view_label,
                    "explanation": f"Your {lower_side} shoulder sits noticeably lower than the opposite side, which can create uneven bar path during presses and squats.",
                }
            )

    # 3. Pelvic Obliquity (Hip Level)
    lh, rh = pose.get("left_hip"), pose.get("right_hip")
    if lh and rh:
        left_pt, right_pt = (lh, rh) if lh.x <= rh.x else (rh, lh)
        hip_tilt = signed_angle_from_horizontal(left_pt.as_point(), right_pt.as_point())
        sev = _severity(hip_tilt, 2.5, 4.8, 7.5)
        draw_horizontal_tilt_indicator(annotated, left_pt, right_pt, "Pelvic Level", hip_tilt, 2.5, 4.8)
        metrics.append(
            {
                "key": f"{view_label}_pelvic_obliquity_deg",
                "label": f"Pelvic Lateral Tilt ({view_label.title()})",
                "value": round(abs(hip_tilt), 1),
                "unit": "deg",
                "normal_range": "< 2.5 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "lateral_pelvic_tilt",
                    "title": "Lateral Pelvic Tilt (Uneven Hips)",
                    "severity": sev,
                    "measured": f"{abs(hip_tilt):.1f} deg",
                    "view": view_label,
                    "explanation": "One side of the pelvis sits higher than the other, often tied to glute medius asymmetry or unilateral Quadratus Lumborum tightness.",
                }
            )

    # 4. Lower-Limb Knee Alignment (Valgus / Varus deviation from 180 deg straight leg line)
    knee_devs: List[float] = []
    for side in ("left", "right"):
        h_kp, k_kp, a_kp = pose.get(f"{side}_hip"), pose.get(f"{side}_knee"), pose.get(f"{side}_ankle")
        if h_kp and k_kp and a_kp:
            leg_angle = calculate_joint_angle(h_kp.as_point(), k_kp.as_point(), a_kp.as_point())
            knee_devs.append(abs(180.0 - leg_angle))
    if knee_devs:
        max_dev = max(knee_devs)
        sev = _severity(max_dev, 5.5, 9.5, 14.0)
        k_ref = pose.get("left_knee") or pose.get("right_knee")
        if k_ref:
            draw_hud_label(
                annotated,
                f"Knee Alignment Dev: {max_dev:.1f} deg",
                (int(k_ref.x) + 18, int(k_ref.y)),
                accent_bgr=_status_color(sev),
            )
        metrics.append(
            {
                "key": f"{view_label}_knee_deviation_deg",
                "label": f"Knee Alignment Deviation ({view_label.title()})",
                "value": round(max_dev, 1),
                "unit": "deg",
                "normal_range": "< 5.5 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "knee_valgus_varus",
                    "title": "Knee Alignment Deviation (Valgus / Varus Tendency)",
                    "severity": sev,
                    "measured": f"{max_dev:.1f} deg",
                    "view": view_label,
                    "explanation": "Standing lower-limb alignment deviates from neutral hip-to-ankle tracking, increasing knee cave risk under squat or lunge load.",
                }
            )

    filename = f"posture_{view_label}_{uuid.uuid4().hex[:10]}.jpg"
    out_path = output_dir / filename
    cv2.imwrite(str(out_path), annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 92])

    return {
        "view": view_label,
        "annotated_image": filename,
        "confidence": round(pose.mean_confidence, 3),
        "metrics": metrics,
        "findings": findings,
    }


def analyze_sagittal_side_view(
    bgr_img: np.ndarray,
    pose: PoseDetection,
    output_dir: Path,
) -> Dict[str, Any]:
    """Analyze Side posture view (Forward Head angle, Thoracic / Rounded Shoulders, Sagittal Trunk & Pelvic alignment)."""
    annotated = bgr_img.copy()
    side = pose.dominant_side()

    ear = pose.get(f"{side}_ear") or pose.get("mid_ear") or pose.get("nose")
    sh = pose.get(f"{side}_shoulder") or pose.get("mid_shoulder")
    hp = pose.get(f"{side}_hip") or pose.get("mid_hip")
    kn = pose.get(f"{side}_knee") or pose.get("mid_knee")
    an = pose.get(f"{side}_ankle") or pose.get("mid_ankle")

    plumb_x = int(round((an or hp).x)) if (an or hp) else bgr_img.shape[1] // 2
    draw_measurement_grid(annotated, plumb_x=plumb_x)
    draw_pose_skeleton(annotated, pose, highlight_status="good")

    metrics: List[Dict[str, Any]] = []
    findings: List[Dict[str, Any]] = []

    # 1. Forward Head Posture (angle of Shoulder -> Ear vector from vertical)
    if ear and sh:
        fhp_deg = angle_from_vertical(sh.as_point(), ear.as_point())
        sev = _severity(fhp_deg, 10.0, 18.0, 26.0)
        col = _status_color(sev)
        cv2.line(
            annotated,
            (int(sh.x), int(sh.y)),
            (int(sh.x), max(10, int(ear.y) - 18)),
            COLOR_GOOD,
            1,
            cv2.LINE_AA,
        )
        cv2.line(
            annotated,
            (int(sh.x), int(sh.y)),
            (int(ear.x), int(ear.y)),
            col,
            3,
            cv2.LINE_AA,
        )
        draw_hud_label(
            annotated,
            f"Forward Head: {fhp_deg:.1f} deg",
            (int(ear.x) + 16, int(ear.y) + 6),
            accent_bgr=col,
        )
        metrics.append(
            {
                "key": "side_forward_head_deg",
                "label": "Forward Head Inclination",
                "value": round(fhp_deg, 1),
                "unit": "deg",
                "normal_range": "< 10.0 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "forward_head_posture",
                    "title": "Forward Head Posture (Neck Protraction)",
                    "severity": sev,
                    "measured": f"{fhp_deg:.1f} deg",
                    "view": "side",
                    "explanation": "Your head sits forward of your shoulder plumb line, increasing cervical spine load and upper-neck stiffness.",
                }
            )

    # 2. Rounded Shoulders / Upper Thoracic Slouch (Ear-Shoulder-Hip alignment deviation from 180 deg)
    if ear and sh and hp:
        upper_angle = calculate_joint_angle(ear.as_point(), sh.as_point(), hp.as_point())
        thoracic_dev = abs(180.0 - upper_angle)
        sev = _severity(thoracic_dev, 11.0, 19.0, 28.0)
        col = _status_color(sev)
        draw_hud_label(
            annotated,
            f"Upper Back / Shoulder Round: {thoracic_dev:.1f} deg",
            (int(sh.x) + 18, int(sh.y) + 14),
            accent_bgr=col,
        )
        metrics.append(
            {
                "key": "side_rounded_shoulders_deg",
                "label": "Rounded Shoulders / Upper-Back Curve",
                "value": round(thoracic_dev, 1),
                "unit": "deg",
                "normal_range": "< 11.0 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "rounded_shoulders",
                    "title": "Rounded Shoulders / Thoracic Kyphosis Tendency",
                    "severity": sev,
                    "measured": f"{thoracic_dev:.1f} deg",
                    "view": "side",
                    "explanation": "Upper back and shoulder girdle round forward relative to the torso line, restricting overhead press mobility and upper-back bracing.",
                }
            )

    # 3. Pelvic & Trunk Sagittal Alignment (Shoulder-Hip-Knee hip extension deviation + Hip-Ankle sway)
    if sh and hp and kn:
        hip_line_angle = calculate_joint_angle(sh.as_point(), hp.as_point(), kn.as_point())
        pelvic_dev = abs(180.0 - hip_line_angle)
        sev = _severity(pelvic_dev, 7.5, 13.5, 20.0)
        col = _status_color(sev)
        draw_hud_label(
            annotated,
            f"Pelvic / Hip Alignment: {pelvic_dev:.1f} deg",
            (int(hp.x) + 18, int(hp.y)),
            accent_bgr=col,
        )
        metrics.append(
            {
                "key": "side_pelvic_tilt_proxy_deg",
                "label": "Sagittal Pelvic / Hip Alignment",
                "value": round(pelvic_dev, 1),
                "unit": "deg",
                "normal_range": "< 7.5 deg",
                "severity": sev,
            }
        )
        if sev != "normal":
            findings.append(
                {
                    "id": "sagittal_pelvic_tilt",
                    "title": "Anterior Pelvic Tilt / Hip Flexion Sway",
                    "severity": sev,
                    "measured": f"{pelvic_dev:.1f} deg",
                    "view": "side",
                    "explanation": "Your pelvis and hip hinge sit shifted out of neutral vertical stack, commonly caused by tight hip flexors and underactive glutes/abs.",
                }
            )

    if hp and an:
        sway_deg = angle_from_vertical(an.as_point(), hp.as_point())
        sev = _severity(sway_deg, 4.5, 8.0, 12.0)
        metrics.append(
            {
                "key": "side_body_sway_deg",
                "label": "Lower-Body Plumb Sway",
                "value": round(sway_deg, 1),
                "unit": "deg",
                "normal_range": "< 4.5 deg",
                "severity": sev,
            }
        )

    filename = f"posture_side_{uuid.uuid4().hex[:10]}.jpg"
    out_path = output_dir / filename
    cv2.imwrite(str(out_path), annotated, [int(cv2.IMWRITE_JPEG_QUALITY), 92])

    return {
        "view": "side",
        "annotated_image": filename,
        "confidence": round(pose.mean_confidence, 3),
        "metrics": metrics,
        "findings": findings,
    }


CORRECTIVE_PROTOCOLS: Dict[str, List[Dict[str, str]]] = {
    "forward_head_posture": [
        {
            "name": "Deep Cervical Chin Tucks",
            "dosage": "3 sets x 10 reps (5-sec hold)",
            "target": "Deep neck flexors & cervical alignment",
            "instructions": "Sit or stand tall, gently glide your chin straight backward (making a double chin) without tilting your head down. Hold 5 seconds, release slowly.",
        },
        {
            "name": "Wall Angels",
            "dosage": "3 sets x 12 slow reps",
            "target": "Lower trapezius & thoracic extension",
            "instructions": "Stand with back, head, and ribs gently against a wall. Slide arms up and down in a 'W' to 'Y' shape while keeping ribs stacked.",
        },
    ],
    "rounded_shoulders": [
        {
            "name": "Doorway Pectoral Stretch",
            "dosage": "2 sets x 45 seconds",
            "target": "Pectoralis major & minor",
            "instructions": "Place forearms on a doorway frame at 90 degrees, step one foot gently through until a mild chest opening stretch is felt.",
        },
        {
            "name": "Prone Y-T-W Scapular Raises",
            "dosage": "3 sets x 8 reps each position",
            "target": "Mid/lower traps & rear deltoids",
            "instructions": "Lie chest-down on an incline bench or mat, squeeze shoulder blades down and back while lifting thumbs toward the ceiling.",
        },
    ],
    "uneven_shoulders": [
        {
            "name": "Unilateral Upper-Trap Release & Stretch",
            "dosage": "2 sets x 40 seconds on elevated side",
            "target": "Upper trapezius & levator scapulae",
            "instructions": "Anchor the hand of the higher shoulder behind your back, gently tilt your ear toward the opposite shoulder.",
        },
        {
            "name": "Single-Arm Suitcase Carry",
            "dosage": "3 sets x 30 meters per side",
            "target": "Lateral core & scapular depression balance",
            "instructions": "Walk tall holding a dumbbell on one side while keeping both shoulders level in a mirror.",
        },
    ],
    "lateral_head_tilt": [
        {
            "name": "Side-Bend Neck Mobility & Isometric Balance",
            "dosage": "2 sets x 30 seconds each side",
            "target": "Scalenes & upper cervical symmetry",
            "instructions": "Gently stretch the tight side of the neck, then perform 5-second light palm-press isometrics on the weaker side.",
        }
    ],
    "lateral_pelvic_tilt": [
        {
            "name": "Side-Lying Clamshells / Banded Glute Medius Walks",
            "dosage": "3 sets x 15 reps per side",
            "target": "Gluteus medius & lateral hip stabilizers",
            "instructions": "Keep pelvis stacked vertically without rolling backward while abducting the top knee against control.",
        },
        {
            "name": "Quadratus Lumborum (QL) Side Reach Stretch",
            "dosage": "2 sets x 40 seconds on hiked hip side",
            "target": "Quadratus lumborum & lateral trunk",
            "instructions": "Reach overhead and gently lean away from the higher hip side while breathing deeply into the side ribs.",
        },
    ],
    "sagittal_pelvic_tilt": [
        {
            "name": "Half-Kneeling Hip Flexor Stretch with Posterior Tilt",
            "dosage": "2 sets x 45 seconds per leg",
            "target": "Iliopsoas & rectus femoris",
            "instructions": "In a half-kneeling lunge, squeeze the back glute and tuck your belt buckle slightly upward before shifting forward 2 inches.",
        },
        {
            "name": "Supine Dead Bugs",
            "dosage": "3 sets x 8 controlled reps per side",
            "target": "Anterior core & pelvis-ribcage control",
            "instructions": "Press lower back gently into the floor while slowly extending opposite arm and leg without letting ribs flare.",
        },
    ],
    "knee_valgus_varus": [
        {
            "name": "Banded Tempo Goblet Squats",
            "dosage": "3 sets x 10 reps (3-sec descent)",
            "target": "Hip external rotators & knee tracking",
            "instructions": "Place a light mini-band above knees, press knees actively over mid-foot throughout the squat.",
        }
    ],
}


def run_multiview_posture_check(
    front_bytes: bytes,
    side_bytes: bytes,
    back_bytes: Optional[bytes],
    output_dir: Path,
) -> Dict[str, Any]:
    """Run RTMPose on Front + Side (+ optional Back) photos and synthesize complete posture assessment."""
    detector = RTMPoseDetector.instance()

    front_bgr = decode_image_bytes(front_bytes)
    front_pose = detector.detect(front_bgr)
    if not front_pose.person_detected:
        raise ValueError("Could not detect a full standing person in the Front View photo. Ensure head-to-ankles visibility.")

    side_bgr = decode_image_bytes(side_bytes)
    side_pose = detector.detect(side_bgr)
    if not side_pose.person_detected:
        raise ValueError("Could not detect a clear body profile in the Side View photo. Ensure full side visibility.")

    views: Dict[str, Any] = {
        "front": analyze_coronal_view(front_bgr, front_pose, "front", output_dir),
        "side": analyze_sagittal_side_view(side_bgr, side_pose, output_dir),
    }

    if back_bytes:
        back_bgr = decode_image_bytes(back_bytes)
        back_pose = detector.detect(back_bgr)
        if back_pose.person_detected:
            views["back"] = analyze_coronal_view(back_bgr, back_pose, "back", output_dir)

    # Deduplicate findings across front & back (keep higher severity)
    severity_rank = {"normal": 0, "mild": 1, "moderate": 2, "elevated": 3}
    merged_findings: Dict[str, Dict[str, Any]] = {}
    all_metrics: List[Dict[str, Any]] = []

    for v_key in ("front", "side", "back"):
        if v_key not in views:
            continue
        all_metrics.extend(views[v_key]["metrics"])
        for f in views[v_key]["findings"]:
            fid = f["id"]
            if fid not in merged_findings or severity_rank[f["severity"]] > severity_rank[merged_findings[fid]["severity"]]:
                merged_findings[fid] = f

    findings_list = sorted(
        merged_findings.values(),
        key=lambda item: severity_rank[item["severity"]],
        reverse=True,
    )

    # Compute continuous 0-100 posture score directly from excess degrees above anatomical thresholds
    thresholds_and_weights = {
        "head_tilt_deg": (2.8, 1.35),
        "shoulder_tilt_deg": (2.5, 1.55),
        "pelvic_obliquity_deg": (2.5, 1.55),
        "knee_deviation_deg": (5.5, 1.05),
        "forward_head_deg": (10.0, 0.95),
        "rounded_shoulders_deg": (11.0, 0.85),
        "pelvic_tilt_proxy_deg": (7.5, 0.95),
        "body_sway_deg": (4.5, 0.85),
    }
    peak_by_group: Dict[str, float] = {}
    for m in all_metrics:
        m_key = m["key"]
        for suffix in thresholds_and_weights:
            if m_key.endswith(suffix):
                peak_by_group[suffix] = max(peak_by_group.get(suffix, 0.0), float(m["value"]))

    continuous_penalty = 0.0
    for suffix, measured_val in peak_by_group.items():
        normal_limit, weight = thresholds_and_weights[suffix]
        if measured_val > normal_limit:
            continuous_penalty += min(22.0, (measured_val - normal_limit) * weight)

    posture_score = max(15, min(100, int(round(100.0 - continuous_penalty))))

    # Build targeted corrective exercise routine
    exercises: List[Dict[str, str]] = []
    seen_names: set[str] = set()
    for f in findings_list:
        for ex in CORRECTIVE_PROTOCOLS.get(f["id"], []):
            if ex["name"] not in seen_names:
                seen_names.add(ex["name"])
                exercises.append({**ex, "addresses": f["title"]})

    if not exercises:
        exercises.append(
            {
                "name": "Thoracic Openers & Daily Mobility Flow",
                "dosage": "2 sets x 8 breaths per side",
                "target": "Full-body alignment maintenance",
                "instructions": "Your standing alignment is balanced. Maintain mobility with daily thoracic rotations and deep squats.",
                "addresses": "General Posture Maintenance",
            }
        )

    grade = (
        "Optimal Alignment"
        if posture_score >= 88
        else ("Good — Minor Asymmetries" if posture_score >= 76 else "Moderate Imbalance — Mobility Recommended")
    )

    return {
        "posture_score": posture_score,
        "grade": grade,
        "views_analyzed": list(views.keys()),
        "views": views,
        "metrics": all_metrics,
        "findings": findings_list,
        "corrective_exercises": exercises,
    }
