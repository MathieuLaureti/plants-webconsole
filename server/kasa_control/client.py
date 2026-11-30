import asyncio
import ipaddress
import re

from kasa import Discover

from kasa_control import config

_LAN_HOSTNAME_RE = re.compile(
    r"^[A-Za-z](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.local$",
    re.IGNORECASE,
)
_KASA_TIMEOUT_SECONDS = 10.0


def _validate_lan_host(host: str) -> str:
    cleaned = host.strip()
    try:
        addr = ipaddress.ip_address(cleaned)
    except ValueError:
        if (
            not _LAN_HOSTNAME_RE.match(cleaned)
            or cleaned.lower() == "localhost.local"
        ):
            raise ValueError("host must be a private LAN IPv4 address or .local hostname")
        return cleaned

    if (
        addr.version != 4
        or not addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_unspecified
        or addr.is_reserved
    ):
        raise ValueError("host must be a private LAN IPv4 address")
    return cleaned


async def _device(host: str):
    validated_host = _validate_lan_host(host)
    return await asyncio.wait_for(
        Discover.discover_single(
            validated_host,
            username=config.KASA_USERNAME,
            password=config.KASA_PASSWORD,
        ),
        timeout=_KASA_TIMEOUT_SECONDS,
    )


async def _disconnect_quietly(dev) -> None:
    try:
        await asyncio.wait_for(dev.disconnect(), timeout=3.0)
    except Exception:
        pass


async def get_state(host: str) -> bool:
    dev = await _device(host)
    try:
        await asyncio.wait_for(dev.update(), timeout=_KASA_TIMEOUT_SECONDS)
        return dev.is_on
    finally:
        await _disconnect_quietly(dev)


async def set_power(host: str, on: bool) -> bool:
    dev = await _device(host)
    try:
        await asyncio.wait_for(dev.update(), timeout=_KASA_TIMEOUT_SECONDS)
        if on:
            await asyncio.wait_for(dev.turn_on(), timeout=_KASA_TIMEOUT_SECONDS)
        else:
            await asyncio.wait_for(dev.turn_off(), timeout=_KASA_TIMEOUT_SECONDS)
        await asyncio.wait_for(dev.update(), timeout=_KASA_TIMEOUT_SECONDS)
        return dev.is_on
    finally:
        await _disconnect_quietly(dev)


async def pulse_host(host: str, seconds: float = 1.0) -> None:
    """Turn plug on briefly so the user can identify it by host."""
    await set_power(host, True)
    await asyncio.sleep(seconds)
    await set_power(host, False)
