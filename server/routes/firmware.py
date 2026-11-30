import hashlib
import json
import os
import re
import tempfile
import time

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from auth.deps import get_current_user
from auth.upload_guard import require_lan_upload
import config

router = APIRouter(prefix="/firmware", tags=["firmware"])

MAX_FIRMWARE_BYTES = 3 * 1024 * 1024
MIN_POLL_SEC = 15
MAX_POLL_SEC = 86400
DEFAULT_POLL_SEC = 60
VERSION_RE = re.compile(r"^[A-Za-z0-9._-]{1,48}$")
ESP32_IMAGE_MAGIC = 0xE9


class FirmwareModeBody(BaseModel):
    dev_mode: bool
    poll_sec: int = Field(default=DEFAULT_POLL_SEC, ge=MIN_POLL_SEC, le=MAX_POLL_SEC)


def _firmware_paths() -> tuple[str, str, str]:
    dir_path = os.path.abspath(config.FIRMWARE_DIR)
    bin_path = os.path.join(dir_path, "latest.bin")
    meta_path = os.path.join(dir_path, "metadata.json")
    return dir_path, bin_path, meta_path


def _default_metadata() -> dict:
    return {
        "version": "",
        "sha256": "",
        "size_bytes": 0,
        "dev_mode": False,
        "poll_sec": DEFAULT_POLL_SEC,
        "updated_at": 0,
    }


def _read_metadata() -> dict:
    _, _, meta_path = _firmware_paths()
    defaults = _default_metadata()
    if not os.path.exists(meta_path):
        return defaults
    try:
        with open(meta_path, "r", encoding="utf-8") as f:
            loaded = json.load(f)
    except (OSError, json.JSONDecodeError):
        return defaults
    if not isinstance(loaded, dict):
        return defaults
    for key, default_val in defaults.items():
        if key in loaded:
            defaults[key] = loaded[key]
    return defaults


def _write_atomic(path: str, data: bytes) -> None:
    dir_path = os.path.dirname(path)
    os.makedirs(dir_path, exist_ok=True)
    tmp_path = ""
    try:
        with tempfile.NamedTemporaryFile(dir=dir_path, delete=False) as tmp:
            tmp_path = tmp.name
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass
        raise


@router.get("/status")
def firmware_status(_: None = Depends(require_lan_upload)) -> dict:
    return _read_metadata()


@router.get("/latest.bin")
def firmware_latest(_: None = Depends(require_lan_upload)) -> FileResponse:
    _, bin_path, _ = _firmware_paths()
    if not os.path.isfile(bin_path):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No firmware binary published yet",
        )
    meta = _read_metadata()
    return FileResponse(
        bin_path,
        media_type="application/octet-stream",
        filename="firmware.bin",
        headers={
            "X-Firmware-Version": str(meta.get("version", "")),
            "X-Firmware-SHA256": str(meta.get("sha256", "")),
        },
    )


@router.post("/publish")
async def publish_firmware(
    version: str = Form(...),
    dev_mode: bool | None = Form(None),
    poll_sec: int | None = Form(None),
    file: UploadFile = File(...),
    _user: str = Depends(get_current_user),
) -> dict:
    clean_version = version.strip()
    if not VERSION_RE.match(clean_version):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid version format (expected 1-48 chars: A-Za-z0-9._-)",
        )

    if poll_sec is not None and not (MIN_POLL_SEC <= poll_sec <= MAX_POLL_SEC):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"poll_sec must be between {MIN_POLL_SEC} and {MAX_POLL_SEC}",
        )

    data = await file.read(MAX_FIRMWARE_BYTES + 1)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Empty firmware file",
        )
    if len(data) > MAX_FIRMWARE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Firmware file exceeds maximum allowed size",
        )
    if data[0] != ESP32_IMAGE_MAGIC:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid ESP32 firmware image (missing 0xE9 magic header)",
        )

    current = _read_metadata()
    sha256_hex = hashlib.sha256(data).hexdigest()
    new_meta = {
        "version": clean_version,
        "sha256": sha256_hex,
        "size_bytes": len(data),
        "dev_mode": bool(current["dev_mode"]) if dev_mode is None else bool(dev_mode),
        "poll_sec": int(current["poll_sec"]) if poll_sec is None else int(poll_sec),
        "updated_at": int(time.time()),
    }

    _, bin_path, meta_path = _firmware_paths()
    _write_atomic(bin_path, data)
    _write_atomic(meta_path, json.dumps(new_meta, indent=2).encode("utf-8"))
    return new_meta


@router.post("/mode")
def set_firmware_mode(
    body: FirmwareModeBody,
    _user: str = Depends(get_current_user),
) -> dict:
    current = _read_metadata()
    current["dev_mode"] = bool(body.dev_mode)
    current["poll_sec"] = int(body.poll_sec)
    current["updated_at"] = int(time.time())

    _, _, meta_path = _firmware_paths()
    _write_atomic(meta_path, json.dumps(current, indent=2).encode("utf-8"))
    return current
