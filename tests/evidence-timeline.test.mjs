import assert from "node:assert/strict";
import test from "node:test";
import { demoTimeline, formatClock, formatValue, liveTimeline, sampleAt, sampleInstants, timeTicks, trackDelta, trackReading }
  from "../app/evidence-timeline.ts";

const at = minute => `2026-10-03T12:${String(minute).padStart(2, "0")}:00Z`;
const metric = (id, query, title, points) => ({
  id, kind: "metric", source: "prometheus", title, observation: "", observed_at: at(0), query,
  attributes: { series: points.map(([timestamp, value]) => ({ timestamp, value })) },
});

test("the demo timeline agrees with the numbers in the brief", () => {
  const model = demoTimeline();
  const track = Object.fromEntries(model.tracks.map(item => [item.id, item]));
  assert.equal(trackReading(track["demo-latency"]), "2.84s");
  assert.equal(trackDelta(track["demo-latency"]), "+341%");
  assert.equal(trackReading(track["demo-errors"]), "12.7%");
  assert.equal(trackDelta(track["demo-errors"]), "+11.4pp");
  assert.equal(trackReading(track["demo-metric"]), "50/50");
  assert.deepEqual(model.pins.map(pin => [pin.n, pin.evidenceId, pin.trackId]),
    [[1, "demo-metric", "demo-metric"], [2, "demo-log", "demo-log"], [3, "demo-deployment", null]]);
  assert.equal(formatClock(model.pins[0].t, model.timeZone, true), "14:07:12");
  assert.equal(formatClock(model.markers[0].t, model.timeZone, true), "13:56:03");
  const instants = [...model.tracks.flatMap(item => item.points.map(point => point.t)), ...model.pins.map(pin => pin.t), ...model.markers.map(marker => marker.t)];
  for (const t of instants) assert.ok(t >= model.domain[0] && t <= model.domain[1]);
});

test("a retained incident becomes aligned tracks, with its citations pinned in citation order", () => {
  const evidence = [
    metric("metric/errors", "request_error_rate", "Error rate", [[at(0), 0.01], [at(5), 0.012], [at(10), 0.2], [at(15), 0.18]]),
    metric("metric/latency", "request_latency_p95", "p95 latency", [[at(0), 120], [at(5), 130], [at(10), 900], [at(15), 950]]),
    { id: "log/timeouts", kind: "log", source: "loki", title: "Timeouts", observation: "", observed_at: at(11), query: null,
      attributes: { events: [{ timestamp: at(10) }, { timestamp: at(11) }, { timestamp: at(11) }] } },
  ];
  const model = liveTimeline({ services: ["payment"], evidence, anomalous_window: [at(10), at(15)] }, ["log/timeouts", "metric/latency"]);
  // Cited series come first; latency outranks other uncited metrics; event bursts follow as bars.
  assert.deepEqual(model.tracks.map(item => [item.id, item.kind, item.unit, item.cited]),
    [["metric/latency", "line", "milliseconds", true], ["metric/errors", "line", "ratio", false], ["log/timeouts", "bars", "count", true]]);
  assert.deepEqual(model.pins.map(pin => [pin.n, pin.evidenceId, pin.trackId]),
    [[1, "log/timeouts", "log/timeouts"], [2, "metric/latency", "metric/latency"]]);
  assert.deepEqual(model.window, [Date.parse(at(10)), Date.parse(at(15))]);
  // The baseline is the samples before the anomaly window.
  assert.equal(trackReading(model.tracks[0]), "950ms");
  assert.equal(trackDelta(model.tracks[0]), "+660%");
  assert.equal(trackDelta(model.tracks[1]), "+16.9pp");
  assert.equal(model.tracks[2].points.reduce((sum, point) => sum + point.v, 0), 3);
  assert.equal(model.zoneLabel, "local time");
});

test("ambiguous, untimestamped, non-finite and unvalidated evidence stays off the clock", () => {
  const evidence = [
    metric("dup", "request_latency_p95", "Latency A", [[at(0), 1], [at(5), 2]]),
    metric("dup", "request_latency_p95", "Latency B", [[at(0), 3], [at(5), 4]]),
    metric("cpu", "cpu", "CPU", [[at(0), Number.NaN], ["yesterday", 5], [at(5), 7]]),
    metric("ok", "request_error_rate", "Errors", [[at(0), 0.01], [at(5), 0.02]]),
    { id: "deploy/unvalidated", kind: "deployment_event", source: "kubernetes", title: "Scaled", observation: "", observed_at: at(3), query: null,
      attributes: { reason: "ScalingReplicaSet", first_observed_at: at(3) } },
  ];
  const model = liveTimeline({ services: ["payment"], evidence, anomalous_window: ["not a time", at(5)] }, ["dup"]);
  assert.deepEqual(model.tracks.map(item => item.id), ["ok"]);
  // A duplicated ID is ambiguous: neither series is drawn and no pin is placed for it.
  assert.deepEqual(model.pins, []);
  // Deployment events appear only once the validated deployment-event view accepts them.
  assert.deepEqual(model.markers, []);
  assert.equal(model.window, null);
  assert.equal(liveTimeline({ services: [], evidence: [], anomalous_window: null }, []), null);
});

test("the crosshair reads only samples close to the instant it points at", () => {
  const model = demoTimeline();
  const latency = model.tracks[0];
  assert.equal(sampleAt(latency, latency.points[12].t + 30_000).v, 2.78);
  assert.equal(sampleAt(latency, model.domain[0] - 10 * 60_000), null);
  assert.equal(sampleInstants(model).length, 19);
  assert.deepEqual(timeTicks(model.domain).map(t => formatClock(t, model.timeZone)), ["13:50", "14:00", "14:10", "14:20"]);
  assert.equal(formatValue(0.1234, "ratio"), "12.3%");
  assert.equal(formatValue(1520, "milliseconds"), "1.52s");
  assert.equal(formatValue(Number.NaN, "count"), "—");
});
