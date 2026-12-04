"use client";

import { useMemo, useState } from "react";
import { formatClock, sampleAt, sampleInstants, timeTicks, trackDelta, trackReading,
  type TimelineModel, type TimelinePin, type TimelineTrack } from "./evidence-timeline";

const WIDTH = 1000;
const HEIGHT = 100;

function TrackPlot({ track, domain }: { track: TimelineTrack; domain: [number, number] }) {
  const span = domain[1] - domain[0];
  const top = Math.max(...track.points.map(point => point.v), track.ceiling ?? 0, Number.EPSILON) * 1.14;
  const px = (t: number) => ((t - domain[0]) / span) * WIDTH;
  const py = (v: number) => HEIGHT - (Math.max(0, v) / top) * HEIGHT;
  if (track.kind === "bars") {
    const width = Math.max(3, ((track.bucketMs ?? span / 40) / span) * WIDTH * 0.62);
    return (
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
        {track.points.filter(point => point.v > 0).map(point => (
          <rect key={point.t} className="tl-bar" x={px(point.t) - width / 2} y={py(point.v)} width={width} height={HEIGHT - py(point.v)} rx="1" />
        ))}
      </svg>
    );
  }
  const line = track.points.map((point, index) => `${index ? "L" : "M"}${px(point.t).toFixed(1)},${py(point.v).toFixed(1)}`).join(" ");
  const first = track.points[0], last = track.points[track.points.length - 1];
  return (
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
      {track.ceiling !== undefined && (
        <line className="tl-ceiling" x1="0" x2={WIDTH} y1={py(track.ceiling)} y2={py(track.ceiling)} vectorEffect="non-scaling-stroke" />
      )}
      <path className="tl-area" d={`${line} L${px(last.t).toFixed(1)},${HEIGHT} L${px(first.t).toFixed(1)},${HEIGHT} Z`} />
      <path className="tl-line" d={line} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Pin({ pin, left, timeZone }: { pin: TimelinePin; left: string; timeZone?: string }) {
  return (
    <a className="tl-pin" href={`#citation-${pin.n}`} data-n={pin.n} style={{ left }}
      title={`${pin.n}. ${pin.title} · ${pin.source} · ${formatClock(pin.t, timeZone, true)}`} aria-label={`Citation ${pin.n}: ${pin.title}`}>
      {pin.n}
    </a>
  );
}

/**
 * Every retained signal on one clock. The crosshair reads all tracks at the
 * same instant; numbered pins are the leading hypothesis's citations.
 */
export function EvidenceTimeline({ model }: { model: TimelineModel }) {
  const [cursor, setCursor] = useState<number | null>(null);
  const instants = useMemo(() => sampleInstants(model), [model]);
  const [start, end] = model.domain;
  const span = end - start;
  const offset = (t: number) => Math.max(0, Math.min(100, ((t - start) / span) * 100));
  const pct = (t: number) => `${offset(t).toFixed(3)}%`;
  const zone = model.zoneLabel;
  const readings = cursor === null ? null : new Map(model.tracks.map(track => [track.id, sampleAt(track, cursor)]));
  const summary = `Evidence timeline, ${formatClock(start, model.timeZone)} to ${formatClock(end, model.timeZone)} ${zone}: `
    + `${model.tracks.map(track => track.label).join(", ") || "change events only"}.`;

  function snap(t: number) {
    let best = instants[0];
    for (const candidate of instants) if (Math.abs(candidate - t) < Math.abs(best - t)) best = candidate;
    return best ?? null;
  }
  function locate(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    setCursor(snap(start + Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * span));
  }
  function step(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!instants.length) return;
    const index = cursor === null ? -1 : instants.indexOf(cursor);
    const last = instants.length - 1;
    const next = event.key === "ArrowRight" ? instants[index < 0 ? 0 : Math.min(last, index + 1)]
      : event.key === "ArrowLeft" ? instants[index < 0 ? last : Math.max(0, index - 1)]
        : event.key === "Home" ? instants[0] : event.key === "End" ? instants[last] : event.key === "Escape" ? null : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setCursor(next);
  }

  const announcement = cursor === null || !readings ? "" : `${formatClock(cursor, model.timeZone)} ${zone}. `
    + model.tracks.map(track => { const sample = readings.get(track.id); return `${track.label} ${sample ? trackReading(track, sample.v) : "no sample"}`; }).join("; ");

  return (
    <div className="timeline">
      <div className="tl-row tl-lane">
        <div className="tl-label"><span className="tl-name">Changes</span><span className="tl-source">Deploys · alerts</span></div>
        <div className="tl-plot">
          {model.markers.map(marker => (
            <span key={`${marker.kind}-${marker.t}`} className={`tl-flag ${marker.kind}${offset(marker.t) > 72 ? " end" : ""}`}
              style={{ left: pct(marker.t) }} title={`${marker.detail} · ${formatClock(marker.t, model.timeZone, true)} ${zone}`}>
              <b>{marker.label}</b>
            </span>
          ))}
          {model.pins.filter(pin => pin.trackId === null).map(pin => <Pin key={pin.n} pin={pin} left={pct(pin.t)} timeZone={model.timeZone} />)}
        </div>
      </div>
      {model.tracks.map(track => {
        const sample = readings?.get(track.id) ?? null;
        const delta = trackDelta(track);
        return (
          <div key={track.id} className={`tl-row ${track.kind} ${track.tone}${track.cited ? " cited" : ""}`}>
            <div className="tl-label">
              <span className="tl-name">{track.label}</span>
              <span className="tl-source">{track.source}{track.cited ? " · cited" : ""}</span>
              <span className="tl-reading">
                <b>{cursor === null ? trackReading(track) : sample ? trackReading(track, sample.v) : "—"}</b>
                {cursor === null && delta && <small>{delta}</small>}
                {cursor === null && track.kind === "bars" && track.bucketMs && <small>per {Math.round(track.bucketMs / 60_000)} min</small>}
              </span>
            </div>
            <div className="tl-plot">
              <TrackPlot track={track} domain={model.domain} />
              {model.pins.filter(pin => pin.trackId === track.id).map(pin => <Pin key={pin.n} pin={pin} left={pct(pin.t)} timeZone={model.timeZone} />)}
            </div>
          </div>
        );
      })}
      <div className="tl-row tl-axis" aria-hidden="true">
        <div className="tl-label"><span className="tl-source">{zone}</span></div>
        <div className="tl-plot">
          {timeTicks(model.domain).map(tick => <span key={tick} className="tl-tick" style={{ left: pct(tick) }}>{formatClock(tick, model.timeZone)}</span>)}
          {cursor !== null && <span className="tl-tick now" style={{ left: pct(cursor) }}>{formatClock(cursor, model.timeZone)}</span>}
        </div>
      </div>
      <div className={`tl-capture${instants.length ? " inspectable" : ""}`} role="img"
        aria-label={`${summary}${instants.length ? " Use arrow keys to read samples." : ""}`}
        tabIndex={instants.length ? 0 : undefined}
        onPointerMove={instants.length ? locate : undefined} onPointerLeave={() => setCursor(null)}
        onKeyDown={step} onBlur={() => setCursor(null)}>
        {model.window && (
          <span className="tl-window" style={{ left: pct(model.window[0]), width: `${(offset(model.window[1]) - offset(model.window[0])).toFixed(3)}%` }}>
            <b>Anomaly window</b>
          </span>
        )}
        {model.markers.map(marker => <i key={`${marker.kind}-${marker.t}`} className={`tl-rule ${marker.kind}`} style={{ left: pct(marker.t) }} />)}
        {cursor !== null && <i className="tl-cursor" style={{ left: pct(cursor) }} />}
      </div>
      <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
    </div>
  );
}
