// One clock for every signal: metric series, log bursts, change events and the
// hypothesis citations, aligned so their order in time can be read at a glance.
// Built only from retained evidence; nothing here infers causation.

import { demoInstant, demoSampleTimes, demoSeries } from "./console-demo.ts";
import { deploymentEventView } from "./deployment-events.ts";

export type TimelineUnit = "seconds" | "milliseconds" | "percent" | "ratio" | "count" | "raw";
export type TimelineTone = "critical" | "warning" | "accent" | "neutral";

export type TimelineTrack = {
  id: string;
  label: string;
  source: string;
  kind: "line" | "bars";
  tone: TimelineTone;
  unit: TimelineUnit;
  points: Array<{ t: number; v: number }>;
  cited: boolean;
  /** A capacity limit drawn as a dashed line, such as a connection-pool size. */
  ceiling?: number;
  /** The typical value before the anomaly, used for the delta readout. */
  baseline?: number;
  /** For "bars" tracks: the time each bar counts. */
  bucketMs?: number;
};
export type TimelineMarker = { t: number; label: string; detail: string; kind: "deploy" | "alert" | "event" };
export type TimelinePin = { n: number; t: number; trackId: string | null; evidenceId: string; title: string; source: string };
export type TimelineModel = {
  domain: [number, number];
  window: [number, number] | null;
  tracks: TimelineTrack[];
  markers: TimelineMarker[];
  pins: TimelinePin[];
  /** IANA zone for clock labels; undefined means the viewer's own zone. */
  timeZone?: string;
  zoneLabel: string;
};

export function formatValue(value: number, unit: TimelineUnit): string {
  if (!Number.isFinite(value)) return "—";
  switch (unit) {
    case "seconds": return `${value.toFixed(2)}s`;
    case "milliseconds": return value >= 1000 ? `${(value / 1000).toFixed(2)}s` : `${Math.round(value)}ms`;
    case "percent": return `${value.toFixed(1)}%`;
    case "ratio": return `${(value * 100).toFixed(1)}%`;
    case "count": return `${Math.round(value)}`;
    default: return Math.abs(value) >= 100 ? value.toFixed(0) : Math.abs(value) >= 10 ? value.toFixed(1) : value.toFixed(2);
  }
}

/** The latest reading, with its capacity when the track has one. */
export function trackReading(track: TimelineTrack, value = track.points.at(-1)?.v): string {
  if (value === undefined) return "—";
  return track.ceiling !== undefined ? `${formatValue(value, track.unit)}/${formatValue(track.ceiling, track.unit)}` : formatValue(value, track.unit);
}

/** Change of the latest sample from the pre-anomaly baseline. */
export function trackDelta(track: TimelineTrack): string | null {
  const last = track.points.at(-1)?.v, base = track.baseline;
  if (last === undefined || base === undefined || !Number.isFinite(base) || track.kind !== "line") return null;
  const signed = (value: number) => `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(1)}pp`;
  if (track.unit === "percent") return signed(last - base);
  if (track.unit === "ratio") return signed((last - base) * 100);
  if (base <= 0) return null;
  const change = (last / base - 1) * 100;
  return `${change >= 0 ? "+" : "−"}${Math.abs(change).toFixed(0)}%`;
}

function spacing(points: Array<{ t: number }>) {
  const gaps = points.slice(1).map((point, index) => point.t - points[index].t).sort((a, b) => a - b);
  return gaps.length ? gaps[Math.floor(gaps.length / 2)] : Infinity;
}

/** The retained sample nearest to `t`, if one is close enough to describe that moment. */
export function sampleAt(track: TimelineTrack, t: number): { t: number; v: number } | null {
  let best: { t: number; v: number } | null = null;
  for (const point of track.points) if (!best || Math.abs(point.t - t) < Math.abs(best.t - t)) best = point;
  if (!best) return null;
  const tolerance = track.kind === "bars" && track.bucketMs ? track.bucketMs / 2 : spacing(track.points) * 0.6;
  return Math.abs(best.t - t) <= tolerance ? best : null;
}

/** Every instant at which some track holds a sample, for keyboard stepping. */
export function sampleInstants(model: TimelineModel): number[] {
  return [...new Set(model.tracks.flatMap(track => track.points.map(point => point.t)))].sort((a, b) => a - b);
}

const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720, 1440].map(minutes => minutes * 60_000);
export function timeTicks([start, end]: [number, number], target = 6): number[] {
  const step = TICK_STEPS.find(candidate => (end - start) / candidate <= target) ?? TICK_STEPS[TICK_STEPS.length - 1];
  const ticks: number[] = [];
  for (let t = Math.ceil(start / step) * step; t <= end; t += step) ticks.push(t);
  return ticks;
}

export function formatClock(t: number, timeZone?: string, seconds = false): string {
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" as const } : {}), hourCycle: "h23", timeZone,
  }).format(t);
}

export function demoTimeline(): TimelineModel {
  const series = (values: number[]) => values.map((v, index) => ({ t: demoSampleTimes[index], v }));
  // Seven samples precede the 13:56 release; they define the baseline.
  const baseline = (values: number[]) => values.slice(0, 7).reduce((sum, value) => sum + value, 0) / 7;
  return {
    domain: [demoInstant(13, 43), demoInstant(14, 21)],
    window: [demoInstant(14, 0), demoInstant(14, 20)],
    timeZone: "Asia/Singapore",
    zoneLabel: "SGT",
    markers: [
      { t: demoInstant(13, 56, 3), label: "payment-v142", detail: "Release deployed", kind: "deploy" },
      { t: demoInstant(14, 7), label: "SEV-2 alert", detail: "Alert fired", kind: "alert" },
    ],
    tracks: [
      { id: "demo-latency", label: "p95 latency", source: "Prometheus", kind: "line", tone: "warning", unit: "seconds",
        points: series(demoSeries.latency), baseline: baseline(demoSeries.latency), cited: false },
      { id: "demo-errors", label: "Error rate", source: "Prometheus", kind: "line", tone: "critical", unit: "percent",
        points: series(demoSeries.errorRate), baseline: baseline(demoSeries.errorRate), cited: false },
      { id: "demo-metric", label: "DB pool in use", source: "Prometheus", kind: "line", tone: "warning", unit: "count",
        points: series(demoSeries.pool), ceiling: 50, cited: true },
      { id: "demo-log", label: "Pool timeouts", source: "Loki", kind: "bars", tone: "critical", unit: "count",
        points: series(demoSeries.timeouts), bucketMs: 120_000, cited: true },
    ],
    pins: [
      { n: 1, t: demoInstant(14, 7, 12), trackId: "demo-metric", evidenceId: "demo-metric", title: "Connection pool saturation", source: "Prometheus" },
      { n: 2, t: demoInstant(14, 7, 16), trackId: "demo-log", evidenceId: "demo-log", title: "Acquire timeout burst", source: "Loki" },
      { n: 3, t: demoInstant(13, 56, 3), trackId: null, evidenceId: "demo-deployment", title: "Release payment-v142", source: "Deployments" },
    ],
  };
}

type LiveEvidence = {
  id: string; kind: string; source: string; title: string; observed_at: string;
  query: string | null; service?: string; attributes: Record<string, unknown>;
};
type LiveIncident = { services: string[]; evidence: LiveEvidence[]; anomalous_window: [string, string] | null };

function instant(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function seriesPoints(attributes: Record<string, unknown>): Array<{ t: number; v: number }> {
  const raw = attributes?.series;
  if (!Array.isArray(raw)) return [];
  const points: Array<{ t: number; v: number }> = [];
  for (const point of raw) {
    if (!point || typeof point !== "object") continue;
    const sample = point as Record<string, unknown>;
    const t = instant(sample.timestamp);
    if (t !== null && typeof sample.value === "number" && Number.isFinite(sample.value)) points.push({ t, v: sample.value });
  }
  return points.sort((a, b) => a.t - b.t);
}

function eventInstants(attributes: Record<string, unknown>): number[] {
  const raw = attributes?.events;
  if (!Array.isArray(raw)) return [];
  return raw.map(event => event && typeof event === "object" ? instant((event as Record<string, unknown>).timestamp) : null)
    .filter((t): t is number => t !== null).sort((a, b) => a - b);
}

function metricShape(item: LiveEvidence): { unit: TimelineUnit; tone: TimelineTone; rank: number } {
  const key = `${item.query ?? ""} ${item.title}`.toLowerCase();
  if (/error[_ ]?rate/.test(key)) return { unit: "ratio", tone: "critical", rank: 1 };
  if (/latency/.test(key)) return { unit: "milliseconds", tone: "warning", rank: 0 };
  return { unit: "raw", tone: "accent", rank: 2 };
}

const MAX_METRIC_TRACKS = 4;
const MAX_TRACKS = 5;

/**
 * Aligned tracks for a retained incident. `citedIds` are the leading
 * hypothesis's resolved citations, in citation order; pins keep that numbering.
 */
export function liveTimeline(incident: LiveIncident, citedIds: string[]): TimelineModel | null {
  const occurrences = new Map<string, number>();
  for (const item of incident.evidence) occurrences.set(item.id, (occurrences.get(item.id) ?? 0) + 1);
  const unique = incident.evidence.filter(item => occurrences.get(item.id) === 1);
  const citationRank = new Map(citedIds.map((id, index) => [id, index]));
  const byCitation = (id: string) => citationRank.get(id) ?? Number.MAX_SAFE_INTEGER;

  const start = instant(incident.anomalous_window?.[0]), end = instant(incident.anomalous_window?.[1]);
  const window: [number, number] | null = start !== null && end !== null && start <= end ? [start, end] : null;

  const metrics = unique.filter(item => item.kind === "metric")
    .map(item => ({ item, points: seriesPoints(item.attributes), shape: metricShape(item) }))
    .filter(entry => entry.points.length >= 2)
    .sort((a, b) => byCitation(a.item.id) - byCitation(b.item.id) || a.shape.rank - b.shape.rank)
    .slice(0, MAX_METRIC_TRACKS);
  const bursts = unique.filter(item => item.kind !== "metric")
    .map(item => ({ item, times: eventInstants(item.attributes) }))
    .filter(entry => entry.times.length > 0)
    .sort((a, b) => byCitation(a.item.id) - byCitation(b.item.id))
    .slice(0, Math.max(0, MAX_TRACKS - metrics.length));

  const markers: TimelineMarker[] = deploymentEventView(incident.services, incident.evidence, incident.anomalous_window).rows
    .map(row => ({ t: instant(row.first) ?? instant(row.last), label: row.reason }))
    .filter((row): row is { t: number; label: string } => row.t !== null)
    .slice(0, 8)
    .map(row => ({ ...row, detail: "Kubernetes event · observed, not rollout time", kind: "event" as const }));

  const pins: TimelinePin[] = [];
  citedIds.forEach((id, index) => {
    const item = unique.find(entry => entry.id === id);
    const t = item ? instant(item.observed_at) : null;
    if (item && t !== null) pins.push({ n: index + 1, t, trackId: null, evidenceId: id, title: item.title, source: item.source });
  });

  const times = [...metrics.flatMap(entry => entry.points.map(point => point.t)), ...bursts.flatMap(entry => entry.times),
    ...markers.map(marker => marker.t), ...pins.map(pin => pin.t), ...(window ?? [])];
  if (!times.length) return null;
  let low = Math.min(...times), high = Math.max(...times);
  if (high - low < 10 * 60_000) { const middle = (low + high) / 2; low = middle - 5 * 60_000; high = middle + 5 * 60_000; }
  const pad = (high - low) * 0.03;
  const domain: [number, number] = [low - pad, high + pad];

  const tracks: TimelineTrack[] = metrics.map(({ item, points, shape }) => {
    const before = window ? points.filter(point => point.t < window[0]) : points.slice(0, Math.max(1, Math.floor(points.length / 4)));
    const reference = before.length ? before : points.slice(0, 1);
    return { id: item.id, label: item.title, source: item.source, kind: "line" as const, tone: shape.tone, unit: shape.unit, points,
      baseline: reference.reduce((sum, point) => sum + point.v, 0) / reference.length, cited: citationRank.has(item.id) };
  });
  const bucketMs = Math.max(60_000, Math.round((domain[1] - domain[0]) / 36 / 60_000) * 60_000);
  for (const { item, times: instants } of bursts) {
    const points: Array<{ t: number; v: number }> = [];
    for (let bucket = domain[0]; bucket < domain[1]; bucket += bucketMs) {
      points.push({ t: bucket + bucketMs / 2, v: instants.filter(t => t >= bucket && t < bucket + bucketMs).length });
    }
    tracks.push({ id: item.id, label: item.title, source: item.source, kind: "bars", tone: citationRank.has(item.id) ? "critical" : "neutral",
      unit: "count", points, bucketMs, cited: citationRank.has(item.id) });
  }
  const trackIds = new Set(tracks.map(track => track.id));
  for (const pin of pins) if (trackIds.has(pin.evidenceId)) pin.trackId = pin.evidenceId;

  return { domain, window, tracks, markers, pins, zoneLabel: "local time" };
}
