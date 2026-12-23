"""PDF report generator for workout form sessions and multi-view posture scans using ReportLab."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
import re
from typing import Any, Dict, List

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import cm
from reportlab.platypus import Image as RLImage
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _clean_md(text: str) -> str:
    if not text:
        return ""
    cleaned = re.sub(r"^#{1,4}\s*", "", text, flags=re.MULTILINE)
    cleaned = re.sub(r"\*\*(.*?)\*\*", r"<b>\1</b>", cleaned)
    cleaned = re.sub(r"\*(.*?)\*", r"<i>\1</i>", cleaned)
    return cleaned.replace("\n", "<br/>")


def _build_plain_summary_box(title: str, bullets: List[str], styles) -> Table:
    box_title = ParagraphStyle(
        "PlainBoxTitle",
        parent=styles["Heading3"],
        fontSize=11,
        textColor=colors.HexColor("#0F172A"),
        spaceAfter=4,
    )
    box_body = ParagraphStyle(
        "PlainBoxBody",
        parent=styles["Normal"],
        fontSize=9.6,
        leading=13.5,
        textColor=colors.HexColor("#1E293B"),
    )
    rows: List[List[Any]] = [[Paragraph(f"<b>{title}</b>", box_title)]]
    for b in bullets:
        rows.append([Paragraph(f"&bull; {_clean_md(b)}", box_body)])
    box = Table(rows, colWidths=[17.2 * cm])
    box.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#F0FDF4")),
                ("LINEBEFORE", (0, 0), (0, -1), 3.2, colors.HexColor("#0D9488")),
                ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#99F6E4")),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, 0), 7),
                ("BOTTOMPADDING", (0, -1), (-1, -1), 7),
                ("TOPPADDING", (0, 1), (-1, -1), 2),
                ("BOTTOMPADDING", (0, 0), (-1, -2), 2),
            ]
        )
    )
    return box


def build_workout_pdf(
    athlete_name: str,
    created_at: datetime,
    payload: Dict[str, Any],
    ai_summary: str,
    out_path: Path,
) -> Path:
    doc = SimpleDocTemplate(
        str(out_path),
        pagesize=A4,
        leftMargin=1.7 * cm,
        rightMargin=1.7 * cm,
        topMargin=1.7 * cm,
        bottomMargin=1.7 * cm,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "TitleSport",
        parent=styles["Heading1"],
        fontSize=18,
        textColor=colors.HexColor("#0F172A"),
        spaceAfter=6,
    )
    sub_style = ParagraphStyle(
        "SubSport",
        parent=styles["Normal"],
        fontSize=9.5,
        textColor=colors.HexColor("#475569"),
        spaceAfter=14,
    )
    h2_style = ParagraphStyle(
        "H2Sport",
        parent=styles["Heading2"],
        fontSize=13,
        textColor=colors.HexColor("#0D9488"),
        spaceBefore=10,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        "BodySport",
        parent=styles["Normal"],
        fontSize=10,
        leading=14,
        textColor=colors.HexColor("#1E293B"),
    )

    from app.exercise_analyzer import EXERCISE_CATALOG

    ex_id = payload.get("exercise_id", "squat")
    ex_meta = EXERCISE_CATALOG.get(ex_id, {})
    full_title = payload.get("full_exercise_name") or ex_meta.get("full_name") or payload.get("exercise_name", "Exercise")

    story: List[Any] = [
        Paragraph(f"FormCheck AI — Workout Form Report: {full_title}", title_style),
        Paragraph(
            f"Athlete: <b>{athlete_name}</b> &nbsp;|&nbsp; Timestamp: {created_at.strftime('%Y-%m-%d %H:%M UTC')} "
            f"&nbsp;|&nbsp; Engine: <b>RTMPose-m (ONNX + One-Euro Filter)</b>",
            sub_style,
        ),
    ]

    summary_rows = [
        ["Overall Form Score", "Total Reps", "Good Reps", "Reps to Fix"],
        [
            f"{payload.get('form_score', 0)} / 100",
            str(payload.get("total_reps", 0)),
            str(payload.get("correct_reps", 0)),
            str(payload.get("incorrect_reps", 0)),
        ],
    ]
    tbl = Table(summary_rows, colWidths=[4.3 * cm] * 4)
    tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#111827")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                ("BACKGROUND", (0, 1), (-1, 1), colors.HexColor("#F1F5F9")),
                ("FONTNAME", (0, 1), (-1, 1), "Helvetica-Bold"),
                ("FONTSIZE", (0, 1), (-1, 1), 12),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
                ("TOPPADDING", (0, 0), (-1, -1), 8),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
            ]
        )
    )
    story.append(tbl)
    story.append(Spacer(1, 10))

    # Plain-English Quick Action Plan at top of Page 1 for everyday athletes
    plain_bullets: List[str] = []
    top_issues = payload.get("top_issues") or []
    for item in top_issues[:3]:
        if isinstance(item, dict):
            msg = item.get("plain_issue") or item.get("issue")
        else:
            msg = str(item)
        if msg:
            plain_bullets.append(f"What to fix: {msg}")
    if not plain_bullets:
        if payload.get("total_reps", 0) == 0:
            plain_bullets.append("No full rep was detected — step back slightly so your whole body fits in frame and move through the full range.")
        else:
            plain_bullets.append("Great control! Every counted rep hit solid depth, alignment, and steady tempo.")
    simple_tips = ex_meta.get("key_checkpoints") or []
    if simple_tips:
        plain_bullets.append(f"Next-set focus: {simple_tips[0]}")
    if len(simple_tips) > 1:
        plain_bullets.append(f"Form cue: {simple_tips[1]}")

    story.append(_build_plain_summary_box("Quick Plain-English Action Plan (Start Here)", plain_bullets, styles))
    story.append(Spacer(1, 10))

    clinical_cps = ex_meta.get("clinical_checkpoints", [])
    if clinical_cps:
        story.append(Paragraph("Scientific Biomechanical Criteria (4-Pillar Model)", h2_style))
        for cp in clinical_cps:
            story.append(Paragraph(f"&bull; {cp}", body_style))
        story.append(Spacer(1, 10))

    reps = payload.get("reps", [])
    if reps:
        story.append(Paragraph("Per-Repetition Kinematic &amp; Angular Telemetry", h2_style))
        rep_rows = [["Rep", "Score", "ROM (deg)", "Peak Sec.", "Pillars (R/A/L/T)", "Biomechanical Telemetry / Deviations"]]
        for r in reps[:25]:
            bd = r.get("score_breakdown") or {}
            pillar_str = (
                f"{bd.get('rom', '-')}/40 · {bd.get('alignment', '-')}/35 · "
                f"{bd.get('lockout', '-')}/12 · {bd.get('tempo', '-')}/13"
                if bd
                else "—"
            )
            rep_rows.append(
                [
                    f"#{r.get('rep_number')}",
                    f"{r.get('rep_score', 100 if r.get('correct') else 65)}%",
                    f"{r.get('min_primary_angle')}°–{r.get('max_primary_angle')}°",
                    f"{r.get('peak_secondary_metric')}° ({r.get('duration_sec')}s)",
                    pillar_str,
                    Paragraph("; ".join(r.get("issues") or ["Within normative kinematic thresholds"]), body_style),
                ]
            )
        rep_tbl = Table(rep_rows, colWidths=[1.1 * cm, 1.5 * cm, 2.5 * cm, 2.5 * cm, 3.6 * cm, 6.0 * cm])
        rep_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#111827")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 8.2),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ]
            )
        )
        story.append(rep_tbl)
        story.append(Spacer(1, 12))

    if ai_summary:
        story.append(Paragraph("Coaching Prescription Summary", h2_style))
        story.append(Paragraph(_clean_md(ai_summary), body_style))

    story.append(Spacer(1, 16))
    story.append(
        Paragraph(
            "<i>Quantitative biomechanical screening report generated via RTMPose ONNX — for athletic &amp; educational evaluation, not clinical medical diagnosis.</i>",
            sub_style,
        )
    )
    doc.build(story)
    return out_path


def build_posture_pdf(
    athlete_name: str,
    created_at: datetime,
    payload: Dict[str, Any],
    ai_summary: str,
    outputs_dir: Path,
    out_path: Path,
) -> Path:
    doc = SimpleDocTemplate(
        str(out_path),
        pagesize=A4,
        leftMargin=1.7 * cm,
        rightMargin=1.7 * cm,
        topMargin=1.7 * cm,
        bottomMargin=1.7 * cm,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "TitlePosture",
        parent=styles["Heading1"],
        fontSize=18,
        textColor=colors.HexColor("#0F172A"),
        spaceAfter=6,
    )
    sub_style = ParagraphStyle(
        "SubPosture",
        parent=styles["Normal"],
        fontSize=9.5,
        textColor=colors.HexColor("#475569"),
        spaceAfter=12,
    )
    h2_style = ParagraphStyle(
        "H2Posture",
        parent=styles["Heading2"],
        fontSize=13,
        textColor=colors.HexColor("#0D9488"),
        spaceBefore=10,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        "BodyPosture",
        parent=styles["Normal"],
        fontSize=9.8,
        leading=13.5,
        textColor=colors.HexColor("#1E293B"),
    )

    story: List[Any] = [
        Paragraph("FormCheck AI — Multi-View Posture Assessment", title_style),
        Paragraph(
            f"Athlete: <b>{athlete_name}</b> &nbsp;|&nbsp; Score: <b>{payload.get('posture_score')}/100 ({payload.get('grade')})</b> &nbsp;|&nbsp; Date: {created_at.strftime('%Y-%m-%d %H:%M UTC')}",
            sub_style,
        ),
    ]

    # Embed annotated Front/Side/Back images side by side
    img_cells: List[Any] = []
    for view_key in ("front", "side", "back"):
        view_obj = payload.get("views", {}).get(view_key)
        if not view_obj:
            continue
        img_file = outputs_dir / view_obj.get("annotated_image", "")
        if img_file.exists():
            img_cells.append(RLImage(str(img_file), width=5.4 * cm, height=7.0 * cm, kind="proportional"))
    if img_cells:
        img_tbl = Table([img_cells])
        img_tbl.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "CENTER")]))
        story.append(img_tbl)
        story.append(Spacer(1, 10))

    # Plain-English Summary Box for everyday users before scientific measurements
    plain_posture_bullets: List[str] = []
    findings = payload.get("findings", [])
    exercises = payload.get("corrective_exercises", [])
    if not findings:
        plain_posture_bullets.append("Great news — your head, shoulders, and hips look nicely balanced from every angle.")
    else:
        for f in findings[:3]:
            p_title = f.get("plain_title") or f.get("title") or "Alignment note"
            p_expl = f.get("plain_explanation") or f.get("explanation") or ""
            plain_posture_bullets.append(f"<b>{p_title}:</b> {p_expl}")
    if exercises:
        top_ex = ", ".join(f"{e.get('name')} ({e.get('dosage')})" for e in exercises[:2])
        plain_posture_bullets.append(f"<b>Start with these daily stretches:</b> {top_ex}")
    story.append(_build_plain_summary_box("Plain-English Posture Summary (Start Here)", plain_posture_bullets, styles))
    story.append(Spacer(1, 10))

    metrics = payload.get("metrics", [])
    if metrics:
        story.append(Paragraph("Measured Anatomical Angles (RTMPose)", h2_style))
        m_rows = [["Measurement", "Measured", "Reference", "Status"]]
        for m in metrics:
            m_rows.append(
                [
                    m.get("label", ""),
                    f"{m.get('value')} {m.get('unit')}",
                    m.get("normal_range", ""),
                    str(m.get("severity", "")).upper(),
                ]
            )
        m_tbl = Table(m_rows, colWidths=[7.8 * cm, 3.0 * cm, 3.2 * cm, 3.2 * cm])
        m_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ]
            )
        )
        story.append(m_tbl)

    findings = payload.get("findings", [])
    if findings:
        story.append(Paragraph("Clinical Postural Deviations Detected", h2_style))
        for f in findings:
            story.append(
                Paragraph(
                    f"<b>• {f.get('title')}</b> ({f.get('measured')}, {str(f.get('severity', '')).upper()}) — {f.get('explanation')}",
                    body_style,
                )
            )
            story.append(Spacer(1, 4))

    exercises = payload.get("corrective_exercises", [])
    if exercises:
        story.append(Paragraph("Corrective Mobility & Strength Protocol", h2_style))
        for idx, ex in enumerate(exercises, start=1):
            clinical_label = ex.get("clinical_name") or ex.get("name")
            target_muscles = f" | <i>Target Anatomy: {ex.get('target')}</i>" if ex.get("target") else ""
            story.append(
                Paragraph(
                    f"<b>{idx}. {clinical_label}</b> ({ex.get('dosage')}) — <i>Addresses: {ex.get('addresses')}</i>{target_muscles}<br/>{ex.get('instructions')}",
                    body_style,
                )
            )
            story.append(Spacer(1, 5))

    if ai_summary:
        story.append(Paragraph("AI Coach Insights", h2_style))
        story.append(Paragraph(_clean_md(ai_summary), body_style))

    story.append(Spacer(1, 14))
    story.append(
        Paragraph(
            "<i>Educational & athletic posture screening only — consult a licensed physical therapist for clinical pain.</i>",
            sub_style,
        )
    )
    doc.build(story)
    return out_path
