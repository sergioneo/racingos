/**
 * game/telemetry-serialize.js — chunked telemetry serialization.
 *
 * Race-finish crash root cause: downloadTelemetry() ran a single
 * JSON.stringify(payload) over the entire full-race frame array. On a long
 * race that string can exceed V8's max string length (RangeError: Invalid
 * string length) and, even short of that, the giant allocation spikes the heap
 * and crashes the tab — which is why mid-race (smaller dataset) downloads
 * succeeded but finishing did not.
 *
 * buildTelemetryBlobParts streams the per-frame JSON into an array of string
 * chunks. new Blob([...parts]) concatenates them natively, so no single giant
 * JS string is ever materialized.
 */

/**
 * @param {object|null} meta  top-level payload fields EXCEPT `data`
 * @param {Array} frames      the telemetry frames (becomes payload.data)
 * @returns {string[]}        chunks for `new Blob(chunks, {type:'application/json'})`
 */
export function buildTelemetryBlobParts(meta, frames) {
  const metaJson = JSON.stringify(meta || {});
  // Splice `,"data":[ ... ]` into the meta object by stripping its closing brace.
  // An empty meta ('{}') would otherwise yield a leading comma, so special-case it.
  const head = metaJson === '{}' ? '{"data":[' : metaJson.slice(0, -1) + ',"data":[';
  const parts = [head];
  const list = Array.isArray(frames) ? frames : [];
  for (let i = 0; i < list.length; i++) {
    if (i > 0) parts.push(',');
    parts.push(JSON.stringify(list[i]));
  }
  parts.push(']}');
  return parts;
}
