# Pit Lane Authoring Guide

This document describes how to add or tune high-quality pit lanes for circuits in this project. It is intended for Claude, Codex, opencode, and human contributors.

## Preferred: Surveyed-Boundary Mode (`pitGeometry: "edges"`)

The preferred way to author a pit lane is to trace its real boundaries in
Google Earth and import the KML. The lane is lofted directly between the
surveyed edges — no width profile, no taper knobs, no entry/exit anchoring
passes. Tapers exist because the surveyed edges converge. Miami is the
reference track for this mode.

KML layers (LineStrings, traced in driving direction; the importer
re-orients automatically):

- `pit inner edge` (required) — track-side white line, from the first painted
  dash on shared asphalt to where the exit paint ends.
- `pit outer edge` / fast lane outer edge (required) — the fast/slow divider.
- `pit wall` (required) — the actual wall; becomes both visual and collider.
- `Garage building front` (required, 2+ points) — working-lane outer limit;
  the lane opens to this line through the garage span and the projected
  endpoints become `garageStartDistance`/`garageEndDistance`.
- `Main track right line` (optional) — surveyed main-track edge on the pit
  side; the service apron is lofted between this and the pit inner edge
  instead of nearest-point pairing against generated edges.
- `main wall to pit outer wall` (optional) — surveyed divergence of the main
  track wall into the pit outer wall at pit entry. Used directly as the entry
  outer barrier (visual + collider); generated offset points continue from its
  end to the garage frontage with a long easing.

Apron gotcha: `pitExitApronMaxGap` caps how wide the painted strip between
the exit road and the track may grow. Where the surveyed exit road sweeps
wide around a corner (Miami T1), the real-world gap is grass — keep the cap
low (Miami uses 14) or the apron floods the infield.

Import with:

```bash
node tools/import-pit-kml.mjs miami analysis/miami-pitlane.kml
```

The importer converts legacy distance-tuned properties (entry/exit zones,
apron and outer-barrier distances) into GPS anchor points sampled from the
pre-import geometry (`pitDistanceAnchorsGps`), replaces the feature's
reference line with the inner/outer midline, validates (min width, monotonic
stationing, separator containment, zone ordering), back-fills the width
scalars still consumed by the legacy track-widening passes, and writes a
`.pre-edges.bak.geojson` backup. Re-runs are idempotent. KML altitudes are
ignored; elevations come from the nearest main-track point and the terrain
sampler (Google Earth clamps to ground, and pins may sit on wall tops).

Geometry is built in `pit/geometry-from-edges.js`. Everything below this
section describes the legacy generative mode, still used by tracks that have
not been re-surveyed.

## System Overview

Pit lanes are defined by circuit GeoJSON and rendered/used by these files:

- `circuits/{trackId}.geojson`: pit-lane reference line and per-track layout metadata.
- `pit-lane.js`: pit-lane surface, fast/slow lane markings, pit wall, outer pit barriers, pit boxes, and zone detection.
- `circuit-loader.js`: parses pit-lane metadata and widens/suppresses generated track barriers around the pit lane.
- `environment-renderer.js`: places pit buildings from `pitLane.outerEdge`.
- `environments/{trackId}.env.json`: optional pit building, grandstand, and garage-frontage scenery.

The goal is not just "make space next to the track." A good pit lane has:

- a tapered pit entry and exit
- a full-width pit-box section
- an inner pit wall between main track and fast lane
- a fast lane and a slow/working lane
- garages flush with the slow lane through the pit-box section
- grandstands/trackside scenery aligned from the same pit-lane reference when needed
- outer barriers before and after the garage frontage
- no generated outer track barrier cutting through the garage frontage

## GeoJSON Pit Lane Schema

Pit lanes are `Feature` objects with `properties.type === "pitlane"` and a `LineString` reference line. The reference line can be either:

- the actual pit-lane centerline (`referenceLine: "center"`)
- the fast-lane centerline (`referenceLine: "fastLaneCenter"`)
- the inner pit/main-track separation line (`referenceLine: "inner"`)
- the outer pit-lane edge (`referenceLine: "outer"`)

Use `referenceLine: "inner"` when GPS landmarks describe white lines, walls, or pit/main-track separation points. This is common for real circuit references. In this mode, `pit-lane.js` offsets the actual pit-lane centerline outward from the track, so the lane expands away from the racing surface rather than across it.

Use `referenceLine: "fastLaneCenter"` when GPS landmarks follow the center of the fast lane. In this mode, the fast lane remains centered on the authored path and the working lane is added on the garage side according to `workingLaneStart`.

Use `referenceLine: "outer"` only when GPS landmarks follow the outer pit-lane boundary or garage/apron edge. In this mode, `pit-lane.js` offsets the actual pit-lane centerline inward from that outer reference.

Example:

```json
{
  "type": "Feature",
  "properties": {
    "type": "pitlane",
    "side": "right",
    "referenceLine": "center",
    "width": 14,
    "entryWidth": 5,
    "exitWidth": 8,
    "fullWidthStartDistance": 240,
    "fullWidthEndDistance": 525,
    "resampleSpacing": 6,
    "smoothIterations": 2,
    "entryEndDistance": 150,
    "exitStartDistance": 565,
    "wallStartDistance": 215,
    "wallEndDistance": 505,
    "garageStartDistance": 245,
    "garageEndDistance": 485,
    "boxCount": 20,
    "workingLaneStart": 0.58,
    "trackWidening": {
      "margin": 3,
      "resampleSpacing": 6,
      "taperPoints": 22
    }
  },
  "geometry": {
    "type": "LineString",
    "coordinates": []
  }
}
```

### Required Fields

- `type`: must be `"pitlane"`.
- `side`: `"left"` or `"right"`. This is the side of the main track where the pit lane lives. Do not rely on inference.
- `referenceLine`: `"center"` when coordinates trace the lane centerline, `"fastLaneCenter"` when coordinates trace the fast-lane centerline, `"inner"` when coordinates trace the pit/main-track separation line, or `"outer"` when coordinates trace the outer pit-lane edge.
- `width`: full paved pit-lane width in meters for the pit-box section.
- `widthAnchor`: optional width-growth anchor. Use `"inner"` with `referenceLine: "outer"` when the fast-lane/wall-side edge should stay fixed and only the garage-side working lane should open.
- `widthAnchorStartDistance`, `widthAnchorEndDistance`, `widthAnchorTransitionDistance`: optional scope for `widthAnchor`, useful when merge zones should keep centered taper behavior.
- `widthAnchorInnerInset`: optional inset from the fixed wall-side edge, in meters, to keep authored pit walls from touching the drivable pit-lane surface.

### Recommended Fields

- `entryWidth`: narrow entry throat width. Usually `5-8`.
- `exitWidth`: narrow exit merge width. Usually `7-10`.
- `fullWidthStartDistance`: distance along pit lane where full width is reached.
- `fullWidthEndDistance`: distance along pit lane where full width begins tapering down.
- `resampleSpacing`: render/control spacing in meters. Usually `6`.
- `smoothIterations`: smoothing passes for the centerline. Usually `1-2`.
- `entryEndDistance`: end of pit entry speed-limit/entry zone.
- `exitStartDistance`: start of pit exit zone.
- `wallStartDistance`: start of the inner pit wall/barrier separating track from pit lane.
- `wallEndDistance`: end of the inner pit wall/barrier, usually where the exit merge line begins.
- `pitWallGps`: optional authored GPS polyline for the actual pit wall. Use this when the real central wall does not follow the generated pit-lane inner edge.
- `pitWallResampleSpacing`: point spacing in meters for `pitWallGps`. Usually `3`.
- `pitWallClearanceFromOuter`: optional lateral projection distance from the pit-lane outer edge for `pitWallGps`. Use this when surveyed points are a longitudinal guide but should keep a fixed clearance from garage-side scenery.
- `garageStartDistance`: start of garage frontage, slow-lane apron, pit boxes, and outer-barrier opening. Defaults to `wallStartDistance`.
- `garageEndDistance`: end of garage frontage, slow-lane apron, pit boxes, and outer-barrier opening. Defaults to `wallEndDistance`.
- `boxCount`: number of visual pit boxes/garage bays.
- `workingLaneStart`: split from inner edge to outer edge where slow lane starts. Typical values:
  - `0.55-0.6` for narrower pit lanes
  - `0.65-0.75` for very wide pit complexes
- `trackWidening.margin`: extra asphalt/barrier-clearance margin. Usually `3`.
- `trackWidening.taperPoints`: number of main-track samples used to taper widening at entry/exit. Usually `18-28`.

### Distance Landmarks

All distance fields are meters along the prepared pit-lane reference path after resampling/smoothing. For landmark-driven authoring:

1. Convert each GPS landmark to local coordinates with `CircuitLoader.convertGPSToLocal`.
2. Accumulate segment distances along the landmark polyline.
3. Use those accumulated distances for `entryEndDistance`, `wallStartDistance`, `garageStartDistance`, `garageEndDistance`, `wallEndDistance`, and `exitStartDistance`.

Do not reuse one number for every visual feature. Real pit lanes often have:

- pit lane officially begins
- inner pit wall/barrier starts
- garage building starts
- garage building ends
- pit wall ends / exit merge starts
- exit line straightens along the main track
- exit line disappears

Represent these as separate distance fields where possible.

## Width And Zone Rules

The pit lane should be narrow at entry and exit, then full-width in the garage section:

- Entry throat: narrow enough that it does not steal half the main straight.
- Ramp to full width: smooth and gradual. If entry looks like a giant apron, increase `fullWidthStartDistance` or reduce `entryWidth`.
- Full-width section: wide enough to cover both fast lane and slow lane, including any mismatch between hand-authored centerline and real paved surface.
- Exit taper: narrower merge back toward track.

Width policy:

- Hard authored minimum: `6.0m`.
- Warning zone: `6.0-8.0m`.
- Preferred operating width: `8.0-12.0m`.
- Exception floor: `5.0m` only with an explicit constrained-layout reason.

Good starting values:

- Miami-like tight street pit lane:
  - `width: 14`
  - `entryWidth: 5`
  - `exitWidth: 8`
  - `workingLaneStart: 0.58`
- Monza-like pit lane authored from inner separation landmarks:
  - `width: 20-24`
  - `entryWidth: 5`
  - `exitWidth: 6-8`
  - `referenceLine: "inner"`
  - `workingLaneStart: 0.55-0.65`

## Barrier Rules

There are two different barrier systems involved:

1. Main circuit barriers generated by `circuit-loader.js`.
2. Pit-lane-specific barriers rendered by `pit-lane.js`.

Pit-lane-specific rules:

- Inner edge: use a low concrete pit wall with fence above through `wallStartDistance` to `wallEndDistance`.
- If the real wall follows a surveyed path, prefer `pitWallGps`; it replaces the generated wall geometry/collider while leaving pit zones and white-line distances unchanged.
- If a surveyed wall path crowds garage-side scenery, add `pitWallClearanceFromOuter` to project the authored wall onto a fixed lateral offset from the pit-lane outer edge while preserving the authored path's distance progression.
- Outer edge: do not put a full external barrier behind the garage frontage.
- Outer edge before garage frontage: return to a normal pit-lane barrier.
- Outer edge after garage frontage: return to a normal pit-lane barrier.
- Entry/exit zones should use lines/openings, not continuous walls across the merge path.
- Outer pit barriers should keep at least `2.0m` clearance from the drivable pit-road edge; `3.0m+` is preferred where space allows.
- Use `outerBarrierMinClearance` when an authored outer barrier offset tapers to zero but a solid wall still needs visual/physics clearance from the pit road.

The generated outer track barrier should be visually suppressed through the full pit corridor. The pit-lane outer barrier should be suppressed only through `garageStartDistance` to `garageEndDistance`.

## Garage Rules

If a track has a pit lane, add or tune `environments/{trackId}.env.json` with a `pitBuilding` zone.

Example:

```json
{
  "trackId": "monza",
  "biome": "industrial",
  "overrides": {},
  "zones": [
    {
      "type": "pitBuilding",
      "name": "Pit Building",
      "segmentRange": [0.94, 0.02],
      "side": "right",
      "distance": 6.2,
      "length": 430,
      "garageCount": 20
    }
  ]
}
```

Rules:

- `distance` is from `pitLane.outerEdge`, not from the main track. For the current `PitBuilding` depth of 12m, `6.2` places the front face roughly flush with the slow lane.
- `length` should roughly match `garageEndDistance - garageStartDistance`.
- `garageCount` should match visual bay density. Use `20` for modern open-wheel frontages.
- The garage building should span the slow/working-lane garage section, not just a short block in the middle.

## Grandstand Rules

Grandstands can be placed in two ways:

1. Track-relative placement with `segmentRange`, `side`, and `distance`.
2. Pit-lane-relative placement with `reference: "pitLane"` and `pitStartDistance`.

Use pit-lane-relative placement for structures that need to sit just after the pit building or align to pit-lane GPS landmarks. This avoids drift from wrapped main-track `segmentRange` values around start/finish.

Example:

```json
{
  "type": "grandstand",
  "name": "Pit Exit Grandstand",
  "reference": "pitLane",
  "pitStartDistance": 497,
  "side": "right",
  "width": 90,
  "depth": 18,
  "tiers": 4,
  "distance": 12
}
```

Rules:

- `pitStartDistance` is the start of the grandstand along the pit lane, not the center.
- The renderer places the grandstand center at `pitStartDistance + width / 2`.
- `distance` is lateral distance from `pitLane.outerEdge`. Keep this small for structures close to the pit building.
- Use real GPS start/end landmarks when available. Project them onto the pit lane and set `pitStartDistance` and `width` from those projected distances.
- The grandstand model's long axis follows the track/pit tangent. Its front side points back toward the track.

## Coordinate Quality

Hand-authored GeoJSON points are often sparse and imprecise. Do not expect raw centerlines to be render-ready.

Always:

- Use `resampleSpacing` so long chords do not create faceted surfaces.
- Use `smoothIterations` to soften hand-drawn kinks.
- Inspect segment lengths. Repeated long segments or tiny kinks near exit are red flags.
- Clean up obvious coordinate clusters at entry/exit if they create sharp triangles.
- If coordinates come from line/wall landmarks, use `referenceLine: "inner"` instead of pretending they are the pit centerline.

Useful check:

```bash
node --input-type=module - <<'NODE'
import fs from 'fs';
import { CircuitLoader } from './circuit-loader.js';
import { PitLane } from './pit-lane.js';

const trackId = 'monza';
const geo = JSON.parse(fs.readFileSync(`circuits/${trackId}.geojson`, 'utf8'));
const circuit = new CircuitLoader().parseGeoJSON(geo);
const pit = new PitLane(circuit.pitLane, circuit.points);
pit.modifyBarriers({ left: [], right: [] }, circuit.points);

console.log('raw points', circuit.pitLane.points.length);
console.log('prepared points', pit.centerline.length);
console.log('pit length', pit.totalLength.toFixed(1));
console.log('widths', [0, pit.wallStartDistance, pit.wallEndDistance, pit.totalLength]
  .map(d => `${Math.round(d)}:${pit._getWidthAtDistance(d).toFixed(1)}`).join(' '));
console.log('indices', {
  entryEndIdx: pit.entryEndIdx,
  wallStartIdx: pit.wallStartIdx,
  garageStartIdx: pit.garageStartIdx,
  garageEndIdx: pit.garageEndIdx,
  wallEndIdx: pit.wallEndIdx,
  exitStartIdx: pit.exitStartIdx,
  wallPoints: pit.pitWallColliders.length,
  boxes: pit.pitBoxes.length,
});
NODE
```

## Tuning Workflow

1. Add pit metadata to `circuits/{trackId}.geojson`.
2. Add `environments/{trackId}.env.json` if the track does not have one.
3. Run JSON and syntax checks:

```bash
node -e "JSON.parse(require('fs').readFileSync('circuits/monza.geojson','utf8'))"
node -e "JSON.parse(require('fs').readFileSync('environments/monza.env.json','utf8'))"
node --check circuit-loader.js
node --check pit-lane.js
node --check environment-renderer.js
```

4. Run `npm run build`.
5. Visual test in browser with `npm run dev`.
6. Drive:
   - pit entry
   - fast lane
   - slow lane/garage frontage
   - pit exit
   - outside barrier return after garages
   - nearby pit-building/grandstand placement, especially around start/finish wraparound

Useful browser-console logs:

- `Pit building placement`: confirms garage anchor, lateral distance, position, and rotation.
- `Grandstand placement`: confirms track-relative or pit-lane-relative anchor, requested/final distance, position, rotation, width, and depth.

## Visual Failure Modes

- **Pit lane consumes the main track**: GPS landmarks probably trace the inner separation line but were authored as a centerline. Set `referenceLine: "inner"`.
- **Green surface in fast lane**: pit lane is too narrow, centerline/reference line is offset, or full width starts too late. Increase `width`, move `fullWidthStartDistance` earlier, or inspect reference-line accuracy.
- **Texture flicker or asphalt changes under the car**: coplanar surfaces or painted markings are z-fighting. Keep vertical render layers separated: main track below pit asphalt, pit asphalt below slow-lane apron, markings above both.
- **Pit entry too huge**: entry throat is too wide or full width starts too early. Reduce `entryWidth` or increase `fullWidthStartDistance`.
- **Barrier cuts through garages**: generated outer barrier or pit outer barrier was not suppressed through the garage frontage. Check `garageStartDistance` and `garageEndDistance`.
- **Open gaps after garages**: add or tune outer pit barriers before/after the garage frontage in `pit-lane.js`; check wall start/end distances.
- **Garage behind a barrier**: pit building `distance` is too high. Use about `6.2` for the current 12m-deep `PitBuilding`.
- **Garage doors do not match pit boxes**: align `garageCount`, `boxCount`, and frontage length.
- **Grandstand far from pit building**: do not rely on wrapped main-track `segmentRange`; use `reference: "pitLane"` with `pitStartDistance`.
- **Grandstand perpendicular or facing away**: check `environment-renderer.js` grandstand placement. The model width is local X and front is positive local Z.
- **Sharp kink at entry/exit**: clean the raw GeoJSON points and/or increase `smoothIterations`.

## Current Reference Tracks

- Miami: good reference for compact street-circuit pit lane.
- Monza: good reference for GPS-landmark-driven authoring with `referenceLine: "inner"` and pit-lane-relative grandstand placement.

When adding new tracks, copy the structure, not the exact numbers.
