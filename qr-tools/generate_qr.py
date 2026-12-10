#!/usr/bin/env python3
"""Create an Android Enterprise QR provisioning payload for the Rainha DPC.

The payload points the device at the APK, pins the APK signing certificate, and passes a single-use enrollment
token plus the management server URL in the admin extras. The dashboard (Enrollment page) produces the same
payload with a server-side call; this script is for offline or manual provisioning.

Requires: pip install -r qr-tools/requirements.txt
Requires Android build-tools' apksigner on PATH when --apk is provided.
"""

from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
import sys
from pathlib import Path

DEFAULT_PACKAGE = "br.arthur.rainha.dpc"
DEFAULT_RECEIVER = "br.arthur.rainha.dpc.AdminReceiver"


def signer_checksum(apk_path: Path) -> str:
    result = subprocess.run(
        ["apksigner", "verify", "--print-certs", str(apk_path)],
        check=True,
        capture_output=True,
        text=True,
    )
    match = re.search(
        r"certificate SHA-256 digest:\s*([0-9a-fA-F:]+)",
        result.stdout + "\n" + result.stderr,
    )
    if not match:
        raise RuntimeError("Could not locate the APK signer SHA-256 certificate digest in apksigner output.")
    digest = bytes.fromhex(match.group(1).replace(":", ""))
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def build_payload(args: argparse.Namespace, checksum: str) -> dict:
    receiver = args.receiver if "." in args.receiver else f"{args.package}.{args.receiver.lstrip('.')}"
    payload: dict = {
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": f"{args.package}/{receiver}",
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": checksum,
        "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": args.apk_url,
        # Keeps system apps (Chrome, OEM tools) installed for the user instead of removing the non-required ones.
        "android.app.extra.PROVISIONING_LEAVE_ALL_SYSTEM_APPS_ENABLED": True,
    }
    extras: dict[str, str] = {}
    if args.server_url:
        extras["serverUrl"] = args.server_url
    if args.enrollment_token:
        extras["enrollmentToken"] = args.enrollment_token
    if extras:
        payload["android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE"] = extras
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apk-url", required=True, help="HTTPS URL from which the Setup Wizard downloads the APK")
    parser.add_argument("--apk", type=Path, required=True, help="Signed APK whose signer checksum is embedded in the QR")
    parser.add_argument("--package", default=DEFAULT_PACKAGE, help=f"DPC application ID (default: {DEFAULT_PACKAGE})")
    parser.add_argument("--receiver", default=DEFAULT_RECEIVER, help="DeviceAdminReceiver class, fully qualified or relative")
    parser.add_argument("--server-url", default="", help="HTTPS URL of the management server (serverUrl extra)")
    parser.add_argument(
        "--enrollment-token",
        default="",
        help="Single-use enrollment token created in the dashboard (enrollmentToken extra). Expires; do not reuse.",
    )
    parser.add_argument("--out", type=Path, default=Path("rainha-dpc-qr.png"), help="PNG output path")
    parser.add_argument("--json-out", type=Path, default=None, help="Optional provisioning JSON output path")
    args = parser.parse_args()

    if not args.apk_url.lower().startswith("https://"):
        parser.error("--apk-url must be HTTPS")
    if args.server_url and not args.server_url.lower().startswith("https://"):
        parser.error("--server-url must be HTTPS")
    if not args.apk.is_file():
        parser.error(f"APK not found: {args.apk}")

    payload = build_payload(args, signer_checksum(args.apk))
    qr_json = json.dumps(payload, separators=(",", ":"))
    if args.json_out:
        args.json_out.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")

    try:
        import qrcode
    except ImportError:
        print("Missing dependency. Run: pip install -r qr-tools/requirements.txt", file=sys.stderr)
        return 2

    image = qrcode.make(qr_json, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=8, border=4)
    image.save(args.out)
    print(f"Wrote QR: {args.out}")
    if args.json_out:
        print(f"Wrote provisioning JSON: {args.json_out}")
    print("QR payload:")
    print(json.dumps(payload, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
