"""SQLAlchemy persistence models for Athlete accounts, Exercise sessions, and Posture scans."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Generator

from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, create_engine
from sqlalchemy.orm import DeclarativeBase, Session, relationship, sessionmaker

from app.config import settings


connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args, future=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    full_name = Column(String(120), nullable=False)
    email = Column(String(190), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    fitness_goal = Column(String(120), default="Strength & Clean Form", nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)

    workouts = relationship("WorkoutRecord", back_populates="user", cascade="all, delete-orphan")
    posture_scans = relationship("PostureRecord", back_populates="user", cascade="all, delete-orphan")


class WorkoutRecord(Base):
    __tablename__ = "workout_records"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    exercise_id = Column(String(50), nullable=False, index=True)
    exercise_name = Column(String(120), nullable=False)
    source_mode = Column(String(30), default="video", nullable=False)  # video | live
    correct_reps = Column(Integer, default=0, nullable=False)
    incorrect_reps = Column(Integer, default=0, nullable=False)
    total_reps = Column(Integer, default=0, nullable=False)
    form_score = Column(Integer, default=0, nullable=False)
    annotated_video = Column(String(255), nullable=True)
    payload_json = Column(Text, nullable=False)
    ai_coach_summary = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="workouts")


class PostureRecord(Base):
    __tablename__ = "posture_records"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    posture_score = Column(Integer, nullable=False)
    grade = Column(String(120), nullable=False)
    front_image = Column(String(255), nullable=False)
    side_image = Column(String(255), nullable=False)
    back_image = Column(String(255), nullable=True)
    payload_json = Column(Text, nullable=False)
    ai_coach_summary = Column(Text, nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="posture_scans")


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(String(80), primary_key=True, index=True)
    value = Column(Text, nullable=False, default="")
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), nullable=False)


def init_db() -> None:
    Base.metadata.create_all(bind=engine)


def get_app_setting(key: str) -> str:
    with SessionLocal() as db:
        row = db.query(AppSetting).filter(AppSetting.key == key).first()
        return (row.value or "").strip() if row else ""


def set_app_setting(key: str, value: str) -> str:
    cleaned = (value or "").strip()
    with SessionLocal() as db:
        row = db.query(AppSetting).filter(AppSetting.key == key).first()
        if row is None:
            row = AppSetting(key=key, value=cleaned, updated_at=datetime.now(timezone.utc))
            db.add(row)
        else:
            row.value = cleaned
            row.updated_at = datetime.now(timezone.utc)
        db.commit()
    return cleaned


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
