"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { attentionCount, relativeTime, statusLabel, type IncidentListResult, type IncidentSummary } from "./incident-list";

// Recent incidents from the canonical store: where alert- and API-started
// diagnoses are found. Listing and opening are both read-only GETs.
export function IncidentInbox({ unavailable, busy, currentId, load, onOpen }: {
  unavailable: string | null;
  busy: boolean;
  currentId: string | null;
  load: () => Promise<IncidentListResult>;
  onOpen: (incidentId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [list, setList] = useState<IncidentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const request = useRef(0);
  const trigger = useRef<HTMLButtonElement>(null);
  const waiting = list ? attentionCount(list) : 0;

  async function refresh() {
    if (unavailable) return;
    const current = ++request.current;
    setLoading(true);
    const result = await load();
    if (current !== request.current) return;
    setList(result.error ? null : result.incidents); setError(result.error); setLoadedAt(Date.now()); setLoading(false);
  }
  function show() { setOpen(true); void refresh(); }
  function close() { setOpen(false); trigger.current?.focus(); }

  return (
    <>
      <button ref={trigger} type="button" id="incident-inbox-trigger" className="crumb-button" aria-haspopup="dialog"
        aria-label={waiting ? `Incidents, ${waiting} awaiting approval` : "Incidents"} onClick={show}>
        Incidents{waiting > 0 && <i className="crumb-count">{waiting}</i>}
      </button>
      {open && createPortal(
        <div className="palette-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
          <div className="palette inbox" role="dialog" aria-modal="true" aria-label="Recent incidents"
            onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); close(); } }}>
            <div className="inbox-head">
              <strong>Incidents</strong>
              <span>{unavailable ? "Not connected" : loading ? "Loading…" : list ? `${list.length} most recent · ${waiting} awaiting approval` : ""}</span>
              <button type="button" autoFocus onClick={() => void refresh()} disabled={Boolean(unavailable) || loading}>Refresh</button>
            </div>
            {unavailable ? <p className="inbox-note">{unavailable}</p>
              : error ? <p className="inbox-note error" role="alert">{error}</p>
              : list && list.length === 0 ? <p className="inbox-note">No incidents have been retained yet. Diagnoses started by alerts, the API or this console appear here.</p>
              : <ul aria-label="Recent incidents" aria-busy={loading}>
                {(list ?? []).map((item) => (
                  <li key={item.incident_id}>
                    <button type="button" className="inbox-row" disabled={busy} aria-current={item.incident_id === currentId ? "true" : undefined}
                      onClick={() => { setOpen(false); onOpen(item.incident_id); }}>
                      <span className={`inbox-status ${item.status}`}>{statusLabel(item.status)}</span>
                      <span className="inbox-main">
                        <b>{item.service ?? "Unknown service"}<code>{item.incident_id}</code></b>
                        <small>{item.leading_cause ?? item.question}</small>
                      </span>
                      <time dateTime={item.updated_at}>{relativeTime(item.updated_at, loadedAt)}</time>
                    </button>
                  </li>
                ))}
              </ul>}
            <div className="palette-foot" aria-hidden="true"><span>Opening an incident is a read-only restore. Nothing is re-run or approved.</span></div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
