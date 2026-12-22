from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent
STORAGE_DIR = BASE_DIR / "storage"
UPLOADS_DIR = STORAGE_DIR / "uploads"
OUTPUTS_DIR = STORAGE_DIR / "outputs"
REPORTS_DIR = STORAGE_DIR / "reports"


class Settings(BaseSettings):
    app_name: str = "FormCheck AI"
    jwt_secret_key: str = "formcheck-dev-secret-change-in-prod-98f3a2c1"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 60 * 24 * 7

    database_url: str = f"sqlite:///{(STORAGE_DIR / 'formcheck.db').as_posix()}"

    rtmpose_mode: str = "balanced"
    rtmpose_backend: str = "onnxruntime"
    rtmpose_device: str = "cpu"

    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.5-flash"

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )


def ensure_storage_dirs() -> None:
    for folder in (STORAGE_DIR, UPLOADS_DIR, OUTPUTS_DIR, REPORTS_DIR):
        folder.mkdir(parents=True, exist_ok=True)


settings = Settings()
ensure_storage_dirs()
