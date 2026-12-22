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

    story: List[Any] = [
        Paragraph(f"FormCheck AI — {payload.get('exercise_name', 'Exercise')} Report", title_style),
        Paragraph(
            f"Athlete: <b>{athlete_name}</b> &nbsp;|&nbsp; Date: {created_at.strftime('%Y-%m-%d %H:%M UTC')} &nbsp;|&nbsp; Engine: RTMPose ONNX",
            sub_style,
        ),
    ]

    summary_rows = [
        ["Form Score", "Total Reps", "Correct Reps", "Incorrect Reps"],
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
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F172A")),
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
    story.append(Spacer(1, 12))

    reps = payload.get("reps", [])
    if reps:
        story.append(Paragraph("Repetition Breakdown", h2_style))
        rep_rows = [["Rep #", "Verdict", "Peak Range (deg)", "Duration", "Notes / Faults"]]
        for r in reps[:25]:
            rep_rows.append(
                [
                    str(r.get("rep_number")),
                    "CLEAN" if r.get("correct") else "FIX NEEDED",
                    f"{r.get('min_primary_angle')} - {r.get('max_primary_angle')} deg",
                    f"{r.get('duration_sec')}s",
                    Paragraph(", ".join(r.get("issues") or ["Good form"]), body_style),
                ]
            )
        rep_tbl = Table(rep_rows, colWidths=[1.6 * cm, 2.7 * cm, 3.5 * cm, 2.1 * cm, 7.3 * cm])
        rep_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0D9488")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                ]
            )
        )
        story.append(rep_tbl)
        story.append(Spacer(1, 12))

    if ai_summary:
        story.append(Paragraph("AI Biomechanics Coach Feedback", h2_style))
        story.append(Paragraph(_clean_md(ai_summary), body_style))

    story.append(Spacer(1, 16))
    story.append(
        Paragraph(
            "<i>Educational & athletic training feedback only — not a medical diagnosis.</i>",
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

    exercises = payload.get("corrective_exercises", [])
    if exercises:
        story.append(Paragraph("Corrective Mobility & Strength Protocol", h2_style))
        for idx, ex in enumerate(exercises, start=1):
            story.append(
                Paragraph(
                    f"<b>{idx}. {ex.get('name')}</b> ({ex.get('dosage')}) — <i>Addresses: {ex.get('addresses')}</i><br/>{ex.get('instructions')}",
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
