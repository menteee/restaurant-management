"""Synthetic footfall simulator for testing entry detection without cameras."""
from __future__ import annotations

import argparse
import os
import random
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from emitters.webhook import WebhookEmitter
from zones.roi import DEFAULT_ZONES, should_emit


def run_simulator(api_url: str, secret: str, device_id: str, interval_sec: float, count: int) -> None:
    emitter = WebhookEmitter(api_url=api_url, secret=secret, device_id=device_id)
    zone = DEFAULT_ZONES[0]
    emitted = 0

    while count <= 0 or emitted < count:
        direction = "IN" if random.random() < 0.72 else "OUT"
        party_size = random.choices([1, 2, 3, 4, 6], weights=[10, 42, 20, 22, 6], k=1)[0]
        confidence = round(random.uniform(0.84, 0.99), 2)
        if should_emit(confidence, zone):
            ok = emitter.emit(direction=direction, party_size=party_size, zone_id=zone.zone_id, confidence=confidence)
            print(f"[vision-sim] {direction} party={party_size} conf={confidence} delivered={ok}")
        emitted += 1
        if count <= 0 or emitted < count:
            time.sleep(interval_sec)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Simulate anonymous restaurant entry/exit vision events")
    parser.add_argument("--api-url", default=os.getenv("VISION_API_URL", "http://localhost:4000/v1/entry/events"))
    parser.add_argument("--secret", default=os.getenv("VISION_WEBHOOK_SECRET", "dev-only-vision-secret-change-me"))
    parser.add_argument("--device-id", default=os.getenv("VISION_DEVICE_ID", "cam_entrance_01"))
    parser.add_argument("--interval", type=float, default=12.0)
    parser.add_argument("--count", type=int, default=0, help="0 = run continuously")
    args = parser.parse_args()
    run_simulator(args.api_url, args.secret, args.device_id, args.interval, args.count)
