"""Swappable person/headcount detector interface."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class DetectionEvent:
    direction: str  # "IN" | "OUT"
    party_size: int
    zone_id: str
    confidence: float
    source: str = "CAMERA_AI"


class Detector(Protocol):
    """Any camera, OpenCV, YOLO, or beam-sensor backend implements this protocol."""

    def next_event(self) -> DetectionEvent | None:
        ...


class MockWebcamDetector:
    """Placeholder detector adapter documenting where OpenCV/YOLO frames run in memory."""

    def __init__(self, zone_id: str = "zone_main") -> None:
        self.zone_id = zone_id

    def next_event(self) -> DetectionEvent | None:
        # In production: read frame -> run person detector -> track tripwire -> discard frame.
        return None
