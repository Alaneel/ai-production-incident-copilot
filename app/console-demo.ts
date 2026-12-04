// The built-in demo incident, shown when no incident backend is configured.
// Everything here is canned, rendered with "demo" labels, and never sent anywhere.

export type TraceState = "complete" | "running" | "queued";

export const DEMO = {
  incidentId: "INC-2847",
  traceId: "tr_01JAZ8Y3PK7X4N",
  severity: "SEV-2",
  title: "Payment latency regression",
  service: "payment-service",
  owner: { name: "Jane Liu", initials: "JL" },
  timing: "Started 14:07 SGT · 18 min elapsed",
  question: "为什么 payment-service 今天延迟突然升高？",
  confidence: 0.87,
  services: ["payment-service", "checkout-api", "ledger-db", "risk-engine"],
};

export const traceSteps: Array<{ title: string; detail: string; duration: string; ms: number }> = [
  { title: "Classify incident", detail: "Latency regression · severity SEV-2", duration: "0.3s", ms: 300 },
  { title: "Discover blast radius", detail: "payment-service → ledger-db", duration: "0.8s", ms: 800 },
  { title: "Correlate telemetry", detail: "12 metric series · 184 log events", duration: "2.1s", ms: 2100 },
  { title: "Retrieve operational context", detail: "2 runbooks · 1 similar incident", duration: "0.9s", ms: 900 },
  { title: "Validate hypotheses", detail: "Cross-checking deploy and pool saturation", duration: "1.4s", ms: 1400 },
  { title: "Propose remediation", detail: "Awaiting validated evidence", duration: "0.6s", ms: 600 },
];

/** Replay pacing per step, in milliseconds. */
export const demoStepDelays = [450, 700, 1100, 650, 1100, 700];

/** The demo opens on the finished diagnosis, waiting for a human decision. */
export const DEMO_SNAPSHOT_STAGE = traceSteps.length;

export const demoTools = [
  { name: "get_recent_deployments", detail: "kubernetes · 3 releases", step: 1, duration: "156ms" },
  { name: "query_metrics", detail: "prometheus · 12 series", step: 2, duration: "218ms" },
  { name: "search_logs", detail: "loki · 184 matches", step: 2, duration: "641ms" },
  { name: "validate_evidence", detail: "cross-source correlation", step: 4, duration: "1.4s" },
];

/** Citations for the leading hypothesis, in citation order. */
export const demoEvidence = [
  { id: "demo-metric", icon: "M", source: "Prometheus", title: "Connection pool saturation", detail: "active_connections = 50/50 from 14:07", time: "14:07:12" },
  { id: "demo-log", icon: "L", source: "Loki", title: "Acquire timeout burst", detail: "db.pool.timeout increased 38×", time: "14:07:16" },
  { id: "demo-deployment", icon: "D", source: "Deployments", title: "Release payment-v142", detail: "DB query fan-out changed 11 min earlier", time: "13:56:03" },
];

/** Lower-ranked hypotheses the demo diagnosis considered and ruled out. */
export const demoAlternatives = [
  { cause: "Traffic surge from checkout-api", confidence: 0.06, reason: "Request rate stayed at 1.02× baseline through the window." },
  { cause: "ledger-db host saturation", confidence: 0.04, reason: "Database CPU peaked at 34% and disk latency stayed flat." },
];

// Demo telemetry: one sample every two minutes, 13:44–14:20 SGT on the demo day.
const DAY_UTC = Date.UTC(2026, 9, 14);
/** A demo instant from a Singapore wall-clock time (UTC+8). */
export function demoInstant(hour: number, minute: number, second = 0) {
  return DAY_UTC + ((hour - 8) * 3600 + minute * 60 + second) * 1000;
}
export const demoSampleTimes = Array.from({ length: 19 }, (_, index) => demoInstant(13, 44 + index * 2));

export const demoSeries = {
  latency: [0.64, 0.65, 0.64, 0.63, 0.66, 0.64, 0.65, 0.71, 0.93, 1.32, 1.86, 2.39, 2.78, 2.86, 2.81, 2.88, 2.83, 2.85, 2.84],
  errorRate: [1.2, 1.3, 1.3, 1.2, 1.4, 1.3, 1.4, 1.3, 1.5, 1.9, 2.6, 4.8, 8.9, 11.8, 12.9, 12.4, 12.8, 12.6, 12.7],
  pool: [19, 18, 20, 19, 21, 20, 20, 26, 31, 37, 43, 48, 50, 50, 50, 50, 50, 50, 50],
  timeouts: [0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 2, 9, 38, 46, 41, 44, 39, 42, 40],
};

export const demoTopology = {
  upstream: { name: "checkout-api", note: "upstream · healthy", tone: "ok" as const },
  primary: { name: "payment-service", note: "p95 2.84s · 12.7% errors", tone: "critical" as const },
  dependencies: [
    { name: "ledger-db", note: "pool 50/50 saturated", tone: "warning" as const },
    { name: "risk-engine", note: "downstream · healthy", tone: "ok" as const },
  ],
};
