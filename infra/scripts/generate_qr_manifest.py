"""Generate printable table QR URL manifest from the running Rasoi Flow API."""
import json
import os
import urllib.request

api_url = os.getenv("API_URL", "http://localhost:8000")
with urllib.request.urlopen(f"{api_url}/v1/tables", timeout=5) as resp:
    data = json.loads(resp.read().decode("utf-8"))

print(f"QR Manifest for {data['branch']['name']}\n")
for t in data["tables"]:
    print(f"{t['code']:<4} ({t['capacity']} seats) -> {api_url}/guest?table_id={t['id']}&qr={t['qrToken']}")
