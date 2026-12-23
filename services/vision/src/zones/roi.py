"""Doorway tripwire and zone ROI occupancy logic."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ZoneROI:
    zone_id: str
    name: str
    tripwire_y: float  # normalized 0.0..1.0 line across doorway frame
    min_confidence: float = 0.65


DEFAULT_ZONES = [
    ZoneROI(zone_id="zone_main", name="Main Entrance", tripwire_y=0.52, min_confidence=0.65),
    ZoneROI(zone_id="zone_patio", name="Patio Gate", tripwire_y=0.58, min_confidence=0.70),
]


def classify_crossing(prev_y: float, curr_y: float, zone: ZoneROI) -> str | None:
    """Return 'IN' when moving downward across tripwire, 'OUT' when moving upward."""
    if prev_y < zone.tripwire_y <= curr_y:
        return "IN"
    if prev_y > zone.tripwire_y >= curr_y:
        return "OUT"
    return None


def should_emit(confidence: float, zone: ZoneROI) -> bool:
    return confidence >= zone.min_confidence
