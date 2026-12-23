"""Healthcheck script for the Rasoi Flow Python API."""
import os
import sys
import urllib.request

url = os.getenv("HEALTH_URL", "http://localhost:8000/health")
try:
    with urllib.request.urlopen(url, timeout=5) as resp:
        body = resp.read().decode("utf-8")
        if resp.status != 200:
            print(f"Healthcheck failed: HTTP {resp.status}", file=sys.stderr)
            sys.exit(1)
        print(body)
except Exception as exc:
    print(f"Healthcheck error: {exc}", file=sys.stderr)
    sys.exit(1)
