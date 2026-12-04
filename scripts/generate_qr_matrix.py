#!/usr/bin/env python3
"""Generate a standards-compliant QR module matrix using the vendored BSD-licensed qrcode library."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'vendor' / 'python'))
import qrcode

if len(sys.argv) != 2 or not sys.argv[1] or len(sys.argv[1]) > 1200:
    raise SystemExit('A verification URL of at most 1200 characters is required')
qr = qrcode.QRCode(version=None, error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=1, border=4)
qr.add_data(sys.argv[1])
qr.make(fit=True)
print(json.dumps(qr.modules, separators=(',', ':')))
