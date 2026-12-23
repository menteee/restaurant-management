# Entry & Occupancy Vision Worker (`services/vision`)

Optional edge Python worker designed to run locally on a mini-PC / Jetson / Raspberry Pi so raw camera video **never leaves the restaurant LAN**. Emits anonymous, HMAC-signed entry and occupancy count events to `services/api`.

## Structure

- `src/detectors/` — Swappable person/headcount detector interface (webcam, OpenCV/YOLO, mock)
- `src/zones/` — Doorway tripwire, queue region, and table-occupancy ROI rules
- `src/emitters/` — HMAC-SHA256 webhook client with retry backoff and offline event buffer
- `src/simulator/` — Synthetic footfall generator for local development without cameras
