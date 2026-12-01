import hashlib
import ipaddress
import json
import os
import re
import tempfile
import time
import urllib.error
import urllib.request

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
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
    capture_start_hour: int | None = Field(default=None, ge=0, le=23)
    capture_end_hour: int | None = Field(default=None, ge=1, le=24)
    capture_interval_sec: int | None = Field(default=None, ge=30, le=86400)


def _firmware_paths() -> tuple[str, str, str]:
    dir_path = os.path.abspath(config.FIRMWARE_DIR)
    bin_path = os.path.join(dir_path, "latest.bin")
    meta_path = os.path.join(dir_path, "metadata.json")
    return dir_path, bin_path, meta_path


def _device_status_path() -> str:
    dir_path, _, _ = _firmware_paths()
    return os.path.join(dir_path, "device_status.json")


def _default_device_status() -> dict:
    return {
        "fw": "",
        "client_ip": "",
        "rssi": None,
        "heap": None,
        "psram": None,
        "reset_reason": None,
        "last_error": None,
        "uptime_sec": None,
        "last_seen": 0,
        "last_seen_iso": "",
    }


def _read_device_status() -> dict:
    status_path = _device_status_path()
    defaults = _default_device_status()
    if not os.path.exists(status_path):
        return defaults
    try:
        with open(status_path, "r", encoding="utf-8") as f:
            loaded = json.load(f)
    except (OSError, json.JSONDecodeError):
        return defaults
    if not isinstance(loaded, dict):
        return defaults
    for key in defaults:
        if key in loaded:
            defaults[key] = loaded[key]
    return defaults


def _default_metadata() -> dict:
    return {
        "version": "",
        "sha256": "",
        "size_bytes": 0,
        "dev_mode": False,
        "poll_sec": DEFAULT_POLL_SEC,
        "capture_start_hour": 6,
        "capture_end_hour": 20,
        "capture_interval_sec": 1800,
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
def firmware_status(
    request: Request,
    fw: str | None = Query(default=None, max_length=48),
    rssi: int | None = Query(default=None, ge=-127, le=0),
    heap: int | None = Query(default=None, ge=0),
    psram: int | None = Query(default=None, ge=0),
    reset_reason: int | None = Query(default=None, ge=0, le=100),
    last_error: int | None = Query(default=None, ge=0, le=100),
    uptime_sec: int | None = Query(default=None, ge=0),
    _: None = Depends(require_lan_upload),
) -> dict:
    if fw is not None:
        clean_fw = fw.strip()
        if clean_fw and VERSION_RE.match(clean_fw):
            now = int(time.time())
            client_ip = request.client.host if request.client else ""
            device_status = {
                "fw": clean_fw,
                "client_ip": client_ip,
                "rssi": rssi,
                "heap": heap,
                "psram": psram,
                "reset_reason": reset_reason,
                "last_error": last_error,
                "uptime_sec": uptime_sec,
                "last_seen": now,
                "last_seen_iso": time.strftime("%Y-%m-%dT%H:%M:%S", time.localtime(now)),
            }
            _write_atomic(_device_status_path(), json.dumps(device_status, indent=2).encode("utf-8"))
            print(
                f"[firmware] check-in ip={client_ip} fw={clean_fw} "
                f"rssi={rssi} heap={heap} last_error={last_error}"
            )
    return _read_metadata()


@router.get("/device")
def firmware_device(_user: str = Depends(get_current_user)) -> dict:
    meta = _read_metadata()
    device = _read_device_status()
    last_seen = int(device.get("last_seen") or 0)
    seconds_since_seen = max(0, int(time.time()) - last_seen) if last_seen > 0 else None

    if bool(meta.get("dev_mode")):
        poll_sec = int(meta.get("poll_sec") or DEFAULT_POLL_SEC)
        stale_threshold = max(poll_sec * 3, 180)
    else:
        stale_threshold = 3600

    online = (seconds_since_seen is not None) and (seconds_since_seen <= stale_threshold)
    return {
        "online": online,
        "seconds_since_seen": seconds_since_seen,
        "stale_threshold_sec": stale_threshold,
        "device": device,
        "server_firmware": meta,
    }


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
        "capture_start_hour": int(current.get("capture_start_hour", 6)),
        "capture_end_hour": int(current.get("capture_end_hour", 20)),
        "capture_interval_sec": int(current.get("capture_interval_sec", 1800)),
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
    if body.capture_start_hour is not None:
        current["capture_start_hour"] = int(body.capture_start_hour)
    if body.capture_end_hour is not None:
        current["capture_end_hour"] = int(body.capture_end_hour)
    if body.capture_interval_sec is not None:
        current["capture_interval_sec"] = int(body.capture_interval_sec)
    current["updated_at"] = int(time.time())

    _, _, meta_path = _firmware_paths()
    _write_atomic(meta_path, json.dumps(current, indent=2).encode("utf-8"))
    return current


@router.post("/capture")
def trigger_device_capture(_user: str = Depends(get_current_user)) -> dict:
    meta = _read_metadata()
    if not bool(meta.get("dev_mode")):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Remote capture trigger is only available in Dev Mode",
        )

    device = _read_device_status()
    client_ip = str(device.get("client_ip") or "").strip()
    try:
        ipaddress.ip_address(client_ip)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Device IP not known yet (waiting for check-in)",
        ) from exc

    url = f"http://{client_ip}/capture"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8", errors="replace")
            return {"status": "ok", "device_ip": client_ip, "response": body}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Device capture failed (HTTP {exc.code}): {detail}",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not reach device at {client_ip}: {exc}",
        ) from exc
