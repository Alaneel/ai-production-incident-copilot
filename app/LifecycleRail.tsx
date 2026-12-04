import type { LifecycleStage } from "./incident-lifecycle";

const STATE_TEXT: Record<LifecycleStage["state"], string> = {
  done: "done", current: "in progress", pending: "not started", blocked: "needs attention", skipped: "skipped",
};

function Glyph({ stage }: { stage: LifecycleStage }) {
  if (stage.state === "done") {
    return <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 4.5 4.5L19 7" /></svg>;
  }
  if (stage.state === "blocked") return <b>!</b>;
  if (stage.state === "skipped") return <b>–</b>;
  if (stage.key === "approval") {
    return <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg>;
  }
  return <i />;
}

/** Signal → diagnosis → proposal → human approval → execution → recovery. */
export function LifecycleRail({ stages }: { stages: LifecycleStage[] }) {
  return (
    <ol className="lifecycle" aria-label="Incident lifecycle">
      {stages.map(stage => (
        <li key={stage.key} className={`stage ${stage.key} ${stage.state}`} aria-current={stage.state === "current" ? "step" : undefined}>
          <span className="stage-dot" aria-hidden="true"><Glyph stage={stage} /></span>
          <span className="stage-text">
            <b>{stage.label}</b>
            <small>{stage.note}<span className="sr-only"> ({STATE_TEXT[stage.state]})</span></small>
          </span>
        </li>
      ))}
    </ol>
  );
}
