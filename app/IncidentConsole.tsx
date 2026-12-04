"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { refreshApproval, sendApproval } from "./approval-recovery";
import { consoleApprovalProblem, consoleAuthorizationProblem, consoleBackendEndpoint,
  createConsoleTransport, isLocalDemoBackend, type ConsoleCredentials } from "./console-auth";
import { streamConsoleIncident } from "./incident-stream";
import { incidentLocationUrl, readIncidentLocation, restoredApprovalUncertain } from "./incident-location";
import { evidenceAnchor, resolveCitations } from "./evidence-citations";
import { loadIncidentList, statusLabel } from "./incident-list";
import { EvidenceExplorer } from "./EvidenceExplorer";
import { ActionEvidenceReview } from "./ActionEvidenceReview";
import { PreflightTargetReview } from "./PreflightTargetReview";
import { preflightTargetReview } from "./preflight-target-review";
import { DeploymentEventTimeline } from "./DeploymentEventTimeline";
import { DependencyImpactList } from "./DependencyImpactList";
import { OperationInspectionPanel } from "./OperationInspectionPanel";
import { RecoveryVerificationPanel } from "./RecoveryVerificationPanel";
import { recoveryVerificationView } from "./recovery-verification";
import { RootCauseCandidates } from "./RootCauseCandidates";
import type { ServiceImpact, ServiceTopology } from "./dependency-impacts";
import { DEMO, DEMO_SNAPSHOT_STAGE, demoAlternatives, demoEvidence, demoStepDelays, demoTools, traceSteps, type TraceState } from "./console-demo";
import { demoTimeline, formatClock, liveTimeline } from "./evidence-timeline";
import { incidentLifecycle } from "./incident-lifecycle";
import { EvidenceTimeline } from "./EvidenceTimeline";
import { LifecycleRail } from "./LifecycleRail";
import { ServiceFlow } from "./ServiceFlow";
import { CommandPalette, type PaletteCommand } from "./CommandPalette";
import { IncidentInbox } from "./IncidentInbox";
import { CopyButton } from "./CopyButton";

type ApiIncident = {
  incident_id: string;
  trace_id: string;
  question: string;
  status:
    | "investigating"
    | "waiting_approval"
    | "mitigating"
    | "diagnosed"
    | "insufficient_evidence"
    | "remediation_failed"
    | "remediation_pending"
    | "resolved"
    | "rejected";
  current_step: string;
  incident_type: string | null;
  candidate_incident_types?: string[];
  service_impacts?: ServiceImpact[];
  service_topology?: ServiceTopology | null;
  service_topologies?: ServiceTopology[];
  complaint_service?: string | null;
  diagnosis_service?: string | null;
  root_cause_candidates?: unknown[];
  diagnostic_excluded_evidence_ids?: string[];
  severity: string | null;
  anomalous_window: [string, string] | null;
  created_at: string;
  recovery?: unknown;
  services: string[];
  evidence: Array<{
    id: string;
    kind: string;
    service?: string;
    source: string;
    title: string;
    observation: string;
    observed_at: string;
    query: string | null;
    attributes: Record<string, unknown>;
  }>;
  hypotheses: Array<{
    id?: string;
    rank?: number;
    cause: string;
    confidence: number;
    evidence_ids: string[];
    cause_service?: string | null;
    propagation_path?: string[];
    causal_direction_verified?: false;
  }>;
  remediation: {
    title: string;
    tool: string;
    command_preview: string;
    dry_run_passed: boolean;
    requires_approval: boolean;
    expected_result: string;
    preflight_mode?: "simulation" | "kubernetes-server-dry-run" | null;
    arguments?: Record<string, unknown>;
  } | null;
  trace: Array<{
    sequence: number;
    step: string;
    event: string;
    duration_ms: number | null;
    payload: Record<string, unknown>;
  }>;
};

// "same-origin" marks the build the orchestrator serves itself: the incident
// backend is then whichever origin served this page, read after hydration.
const SAME_ORIGIN_BACKEND = "same-origin";
const configuredBackend = process.env.NEXT_PUBLIC_ORCHESTRATOR_URL?.replace(/\/$/, "");

function retainLocation(incidentId: string, approvalPending: boolean, diagnosisPending = false) {
  const url = new URL(incidentLocationUrl(window.location.href, incidentId, approvalPending));
  if (diagnosisPending) url.searchParams.set("diagnosis_pending", "1"); else url.searchParams.delete("diagnosis_pending");
  window.history.replaceState(null, "", url.toString());
}

function forgetLocation() {
  const url = new URL(window.location.href);
  url.searchParams.delete("incident"); url.searchParams.delete("approval_pending"); url.searchParams.delete("diagnosis_pending");
  window.history.replaceState(null, "", url.toString());
}

function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
}

const STATUS_TONE: Record<ApiIncident["status"], string> = {
  investigating: "running", waiting_approval: "attention", mitigating: "running", diagnosed: "ok",
  insufficient_evidence: "attention", remediation_failed: "critical", remediation_pending: "running", resolved: "ok", rejected: "neutral",
};

const Spark = () => (
  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3.5 13.9 9a2 2 0 0 0 1.2 1.2l5.4 1.8-5.4 1.8a2 2 0 0 0-1.2 1.2L12 20.5l-1.9-5.5a2 2 0 0 0-1.2-1.2L3.5 12l5.4-1.8A2 2 0 0 0 10.1 9Z" />
  </svg>
);
const Lock = ({ size = 14 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.2" /><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3" />
  </svg>
);

export function IncidentConsole({ operatorToken }: { operatorToken?: string } = {}) {
  const [prompt, setPrompt] = useState(DEMO.question);
  const [actionState, setActionState] = useState<"pending" | "approved" | "rejected">(
    "pending",
  );
  const [activeTab, setActiveTab] = useState<"timeline" | "trace">("timeline");
  const [incident, setIncident] = useState<ApiIncident | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoredIncidentId, setRestoredIncidentId] = useState<string | null>(null);
  const [approvalUncertain, setApprovalUncertain] = useState(false);
  const requestInFlight = useRef(false);
  const approvalKeys = useRef(new Map<string, string>());
  const [apiError, setApiError] = useState<string | null>(null);
  const [authMode, setAuthMode] = useState<ConsoleCredentials["mode"]>("protected");
  const [trustedEndpoint, setTrustedEndpoint] = useState<string | null>(null);
  const [readCredential, setReadCredential] = useState("");
  const [operatorCredential, setOperatorCredential] = useState("");
  const [operatorActor, setOperatorActor] = useState("");
  const pendingApprovalMarker = useRef(false);
  const [diagnosisPhase, setDiagnosisPhase] = useState<"idle" | "running" | "complete" | "interrupted" | "blocked" | "restored">("idle");
  const [diagnosisRequiresRefresh, setDiagnosisRequiresRefresh] = useState(false);
  const [diagnosisQuestion, setDiagnosisQuestion] = useState<string | null>(null);
  const diagnosisEpoch = useRef(0);
  const activeDiagnosis = useRef<AbortController | null>(null);
  const [demoReplay, setDemoReplay] = useState({ stage: DEMO_SNAPSHOT_STAGE, running: false, done: false });
  const demoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pageOrigin, setPageOrigin] = useState<string | undefined>(undefined);
  const servedByBackend = configuredBackend === SAME_ORIGIN_BACKEND;
  const orchestratorUrl = servedByBackend ? pageOrigin : configuredBackend;
  const backendEndpoint = consoleBackendEndpoint(orchestratorUrl);
  const credentials = useMemo<ConsoleCredentials>(() => ({ mode: authMode, trustedEndpoint,
    readToken: readCredential, operatorToken: authMode === "protected" ? operatorToken ?? operatorCredential : "",
    operatorActor }), [authMode, trustedEndpoint, readCredential, operatorToken, operatorCredential, operatorActor]);
  const apiTransport = useMemo(() => createConsoleTransport(orchestratorUrl, credentials), [orchestratorUrl, credentials]);
  const readAccessError = consoleAuthorizationProblem(orchestratorUrl, credentials, "read");
  const operatorAccessError = consoleAuthorizationProblem(orchestratorUrl, credentials, "operator");
  const approvalAccessError = consoleApprovalProblem(orchestratorUrl, credentials);
  const citations = useMemo(() => resolveCitations(incident?.evidence ?? [], incident?.hypotheses[0]?.evidence_ids ?? []), [incident]);
  const citationProblem = citations.missing.length > 0 || citations.ambiguous.length > 0;
  const preflightReview = useMemo(() => preflightTargetReview(incident), [incident]);
  const recoveryReview = useMemo(() => recoveryVerificationView(incident), [incident]);
  const showDemo = !incident && diagnosisPhase === "idle";

  useEffect(() => {
    let active = true;
    // Read external navigation after hydration; no automatic credential-bearing
    // fetch is made while credentials/trust are still unset.
    queueMicrotask(() => {
      if (!active) return;
      if (servedByBackend) setPageOrigin(window.location.origin);
      try {
        const location = readIncidentLocation(window.location.href);
        if (!location) return;
        setRestoredIncidentId(location.incidentId);
        pendingApprovalMarker.current = location.approvalPending;
        if (new URL(window.location.href).searchParams.has("diagnosis_pending")) {
          setDiagnosisRequiresRefresh(true); setDiagnosisPhase("interrupted");
        }
        setApprovalUncertain(true);
        setApiError("Enter reader credentials or explicitly choose the local demo, trust the backend, then restore this incident. No request or action was submitted.");
      } catch {
        setApiError("Invalid incident link; no incident was loaded.");
      }
    });
    return () => {
      active = false; diagnosisEpoch.current += 1; activeDiagnosis.current?.abort(); activeDiagnosis.current = null;
      if (demoTimer.current) clearTimeout(demoTimer.current);
    };
  }, []);

  function interruptDiagnosis() {
    if (!activeDiagnosis.current) return;
    diagnosisEpoch.current += 1;
    activeDiagnosis.current.abort(); activeDiagnosis.current = null;
    requestInFlight.current = false;
    setIsAnalyzing(false); setDiagnosisPhase("interrupted"); setDiagnosisRequiresRefresh(true);
    setApiError("Diagnostic stream was cancelled. Its completion is unconfirmed; refresh the retained incident read-only. No diagnosis was replayed.");
  }
  function clearCredentials() {
    interruptDiagnosis();
    setReadCredential(""); setOperatorCredential(""); setOperatorActor(""); setTrustedEndpoint(null);
  }
  function changeAuthorizationMode(mode: ConsoleCredentials["mode"]) {
    clearCredentials(); setAuthMode(mode);
  }

  const actionCopy = useMemo(() => {
    if (!incident && actionState === "rejected") {
      return { title: "Action rejected", body: "Demo choice only. No production change was made and nothing was recorded." };
    }
    if (incident?.status === "rejected") {
      return { title: "Action rejected", body: "No production change was made. The decision is attached to the incident audit trail." };
    }
    if (actionState === "approved" || (incident && ["resolved", "remediation_failed", "remediation_pending"].includes(incident.status))) {
      if (incident?.status === "remediation_failed") {
        return {
          title: "Remediation failed",
          body: "The tool did not accept the operation. Review the incident trace before retrying.",
        };
      }
      if (incident?.status === "remediation_pending") {
        if (recoveryReview.mode === "simulation") return {
          title: "Simulation — live recovery unverified",
          body: "The simulated operation cannot establish a Kubernetes rollout or production SLI recovery.",
        };
        if (recoveryReview.mode === "pending" && recoveryReview.canCheck) return {
          title: "Recovery verification pending",
          body: "Execution request was acknowledged. Applied rollout and sustained SLI recovery have not yet been verified.",
        };
        return {
          title: "Execution unconfirmed",
          body: "Execution has not been confirmed. Verify the operation outcome before another execution attempt.",
        };
      }
      return {
        title: "Execution approved",
        body: incident
          ? "The named approval and reported execution outcome are recorded in the incident trace."
          : "Demo choice only. No production change was submitted.",
      };
    }
    if (actionState === "rejected") {
      return {
        title: "Action rejected",
        body: "No production change was made. The decision is attached to the incident audit trail.",
      };
    }
    return null;
  }, [actionState, incident, recoveryReview]);

  const displayEvidence = useMemo(() => {
    if (!incident) return showDemo ? demoEvidence : [];
    return citations.cited.map((item) => ({
      id: item.id,
      icon: item.kind.slice(0, 1).toUpperCase(),
      source: item.source,
      title: item.title,
      detail: item.observation,
      time: new Date(item.observed_at).toLocaleTimeString("en-SG", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }),
    }));
  }, [incident, citations, showDemo]);

  async function submitQuestion(event: React.FormEvent) {
    event.preventDefault();
    if (!prompt.trim() || requestInFlight.current || approvalUncertain) return;
    if (!orchestratorUrl) {
      replayDemo();
      return;
    }
    if (readAccessError) { setApiError(readAccessError); return; }
    if (diagnosisRequiresRefresh && prompt === diagnosisQuestion) {
      setApiError("This diagnosis may already exist. Refresh its retained state read-only; the diagnosis POST will not be replayed."); return;
    }
    activeDiagnosis.current?.abort();
    const controller = new AbortController(), epoch = ++diagnosisEpoch.current;
    activeDiagnosis.current = controller;
    const question = prompt;
    requestInFlight.current = true;
    setIsAnalyzing(true);
    setDiagnosisPhase("running"); setDiagnosisRequiresRefresh(true); setDiagnosisQuestion(question);
    setIncident(null); setRestoredIncidentId(null); pendingApprovalMarker.current = false; forgetLocation();
    setApiError(null);
    setActionState("pending");
    try {
      const result = await streamConsoleIncident<ApiIncident>(orchestratorUrl, question, apiTransport, controller.signal, snapshot => {
        if (epoch !== diagnosisEpoch.current || controller.signal.aborted) return;
        setIncident(snapshot); setRestoredIncidentId(snapshot.incident_id); retainLocation(snapshot.incident_id, false, true);
      });
      if (epoch !== diagnosisEpoch.current || controller.signal.aborted) return;
      if (result.incidentId) { setRestoredIncidentId(result.incidentId); retainLocation(result.incidentId, false, !result.complete); }
      setDiagnosisPhase(result.complete ? "complete" : result.uncertain ? "interrupted" : "blocked");
      setDiagnosisRequiresRefresh(result.uncertain); setApiError(result.error);
    } catch {
      if (epoch !== diagnosisEpoch.current || controller.signal.aborted) return;
      setDiagnosisPhase("interrupted"); setDiagnosisRequiresRefresh(true);
      setApiError("Diagnosis completion is unconfirmed. Refresh retained state read-only; no diagnosis POST or demo fallback was retried.");
    } finally {
      if (epoch === diagnosisEpoch.current) {
        activeDiagnosis.current = null; requestInFlight.current = false; setIsAnalyzing(false);
      }
    }
  }

  // Offline demo only: replays the canned workflow locally. Nothing is sent.
  function replayDemo() {
    if (demoTimer.current) clearTimeout(demoTimer.current);
    setActionState("pending"); setActiveTab("trace");
    const advance = (stage: number) => {
      const finished = stage >= traceSteps.length;
      setDemoReplay({ stage, running: !finished, done: finished });
      demoTimer.current = finished ? null : setTimeout(() => advance(stage + 1), demoStepDelays[stage]);
    };
    advance(0);
  }

  async function decide(decision: "approve" | "reject") {
    if (showDemo && demoReplay.running) return;
    if (requestInFlight.current || approvalUncertain || citationProblem || diagnosisRequiresRefresh) return;
    if (decision === "approve" && !preflightReview.known) return;
    if (!orchestratorUrl || !incident) {
      setActionState(decision === "approve" ? "approved" : "rejected");
      return;
    }
    if (approvalAccessError) { setApiError(approvalAccessError); return; }
    if (incident.status !== "waiting_approval" || !incident.remediation?.dry_run_passed) return;
    requestInFlight.current = true;
    setIsApproving(true);
    const keyScope = `${incident.incident_id}-${decision}`;
    if (!approvalKeys.current.has(keyScope)) {
      approvalKeys.current.set(keyScope, `ui-${keyScope}-${crypto.randomUUID()}`);
    }
    setApiError(null);
    try {
      // This marker must survive reload before any mutating request is sent.
      pendingApprovalMarker.current = true;
      retainLocation(incident.incident_id, true);
      const result = await sendApproval<ApiIncident>(orchestratorUrl, incident.incident_id, {
        decision,
        actor: credentials.operatorActor,
        reason:
          decision === "approve"
            ? "Evidence citations and dry-run reviewed in OpsPilot."
            : "Operator rejected the proposed production change.",
        idempotency_key: approvalKeys.current.get(keyScope),
      }, apiTransport);
      if (result.incident) setIncident(result.incident);
      setApprovalUncertain(result.uncertain);
      setApiError(result.error);
      if (!result.uncertain) { pendingApprovalMarker.current = false; retainLocation(incident.incident_id, false); }
      // The retained backend status, not the attempted decision, defines the outcome.
      if (!result.uncertain) setActionState("pending");
    } catch {
      setApprovalUncertain(true);
      setApiError("Approval outcome could not be confirmed. Only read-only refresh is safe; no decision was replayed.");
    } finally {
      requestInFlight.current = false;
      setIsApproving(false);
    }
  }

  async function refreshDecision() {
    const incidentId = incident?.incident_id ?? restoredIncidentId;
    if (!orchestratorUrl || !incidentId || requestInFlight.current) return;
    if (readAccessError) { setApiError(readAccessError); return; }
    requestInFlight.current = true;
    setIsRestoring(true);
    try {
      const result = await refreshApproval<ApiIncident>(orchestratorUrl, incidentId, apiTransport);
      if (result.incident) { setIncident(result.incident); setPrompt(result.incident.question); }
      if (result.incident) {
        if (diagnosisRequiresRefresh) {
          // A state GET cannot prove that the original stream reached its
          // final checkpoint or LangGraph's genuine approval interrupt.
          setDiagnosisQuestion(result.incident.question); setDiagnosisPhase("interrupted");
        } else setDiagnosisPhase("restored");
      }
      const uncertain = restoredApprovalUncertain(result.incident?.status ?? null, pendingApprovalMarker.current);
      setApprovalUncertain(uncertain);
      setApiError(result.error);
      if (!uncertain) { pendingApprovalMarker.current = false; retainLocation(incidentId, false, diagnosisRequiresRefresh); }
    } finally {
      requestInFlight.current = false;
      setIsRestoring(false);
    }
  }

  // Open a listed incident with one read-only GET. Never used while another
  // request, an unconfirmed approval or a running diagnosis is outstanding.
  async function openIncident(incidentId: string) {
    if (!orchestratorUrl || requestInFlight.current || isAnalyzing || approvalUncertain) return;
    if (readAccessError) { setApiError(readAccessError); return; }
    requestInFlight.current = true;
    setIsRestoring(true);
    try {
      const result = await refreshApproval<ApiIncident>(orchestratorUrl, incidentId, apiTransport);
      if (result.incident) {
        pendingApprovalMarker.current = false;
        setIncident(result.incident); setPrompt(result.incident.question); setRestoredIncidentId(incidentId);
        setDiagnosisPhase("restored"); setDiagnosisRequiresRefresh(false); setDiagnosisQuestion(null);
        setActionState("pending"); setActiveTab("timeline");
        setApprovalUncertain(restoredApprovalUncertain(result.incident.status, false));
        retainLocation(incidentId, false);
      }
      setApiError(result.error);
    } finally {
      requestInFlight.current = false;
      setIsRestoring(false);
    }
  }
  const inboxUnavailable = !orchestratorUrl
    ? "No incident backend is configured, so this console is showing the built-in demo. Once connected, diagnoses started by alerts, the API or this console are listed here."
    : readAccessError;

  const demoComplete = showDemo && demoReplay.stage >= traceSteps.length;
  const incidentStatus = incident ? statusLabel(incident.status)
    : showDemo ? demoReplay.running || !demoComplete ? "Investigating"
      : actionState === "rejected" ? "Rejected" : actionState === "approved" ? "Approved (demo)" : "Awaiting approval"
      : isAnalyzing ? "Investigating" : "Unconfirmed";
  const statusTone = incident ? STATUS_TONE[incident.status] ?? "neutral"
    : showDemo ? demoComplete && !demoReplay.running ? actionState === "pending" ? "attention" : "neutral" : "running"
      : isAnalyzing ? "running" : "critical";
  const demoSteps: Array<{ title: string; detail: string; state: TraceState; duration?: string }> = traceSteps.map((step, index) => {
    const state: TraceState = index < demoReplay.stage ? "complete" : index === demoReplay.stage ? "running" : "queued";
    const proposed = index === traceSteps.length - 1 && state === "complete";
    return { title: step.title, state, duration: state === "complete" ? step.duration : undefined,
      detail: proposed ? "Rollback proposed · held for human approval" : step.detail };
  });
  const demoPending = (step: number) => showDemo && demoReplay.running && demoReplay.stage <= step;
  const retainedSteps = incident
    ? [...new Map(incident.trace.map((event) => [event.step, event])).values()].map((event) => ({
        title: event.step.replaceAll("_", " "),
        detail: `Persisted: ${event.event.replaceAll("_", " ")}`,
        state: "complete" as TraceState,
        duration: event.duration_ms === null ? undefined : `${event.duration_ms}ms`,
      }))
    : isAnalyzing ? [{ title: "Start diagnostic workflow", detail: "Waiting for the first persisted checkpoint", state: "running" as TraceState }] : showDemo ? demoSteps : [];
  if (isAnalyzing && incident) retainedSteps.push({ title: "Diagnosis still running", detail: "Awaiting the next persisted checkpoint", state: "running" });
  const primaryService = incident?.services[0] ?? (showDemo ? DEMO.service : "Service not selected");
  const incidentTitle = incident
    ? isAnalyzing ? `${primaryService} diagnostic progress`
      : diagnosisRequiresRefresh ? `${primaryService} diagnosis unconfirmed`
        : `${primaryService} ${incident.incident_type?.replaceAll("_", " ") ?? "incident"}`
    : showDemo ? DEMO.title : "Diagnosis — final result not confirmed";
  const leadingHypothesis =
    incident
      ? incident.hypotheses[0]?.cause ?? (isAnalyzing || diagnosisRequiresRefresh
        ? "Awaiting retained diagnostic evidence and hypotheses" : "Insufficient evidence to identify a root cause")
      : showDemo ? "Database connection pool exhaustion after release v142" : "Awaiting retained diagnostic evidence";
  const confidence = Math.round((incident ? incident.hypotheses[0]?.confidence ?? 0 : DEMO.confidence) * 100);
  const competing = (incident?.candidate_incident_types?.length ?? 0) > 1;
  const confidenceKnown = showDemo || (Boolean(incident?.hypotheses.length) && !competing);
  const remediationTitle =
    incident?.remediation?.title ?? (showDemo ? "Rollback payment-service to v141" : "No remediation proposed yet");
  const commandPreview =
    incident?.remediation?.command_preview ??
    (showDemo ? "kubectl rollout undo deployment/payment-service --to-revision=141 -n payments"
      : "No remediation selected; investigate an incident first.");
  const expectedResult =
    incident?.remediation?.expected_result ??
    (showDemo ? "Restore the previous query pattern and drain waiters." : "No final action recommendation is available.");
  const requiresApproval = incident?.remediation?.requires_approval ?? true;
  const actionLabel =
    incident?.remediation?.tool === "restart_deployment"
      ? "Approve restart"
      : "Approve rollback";
  const preflightBadge = !requiresApproval ? ["ADVISORY", "neutral"] : preflightReview.mode === "simulation" ? ["SIMULATION", "neutral"]
    : preflightReview.mode === "kubernetes-server-dry-run" ? ["SERVER DRY RUN", "ok"] : ["PREFLIGHT UNKNOWN", "attention"];
  const timeline = useMemo(() => incident ? liveTimeline(incident, citations.cited.map((item) => item.id)) : showDemo ? demoTimeline() : null,
    [incident, citations, showDemo]);
  const lifecycle = incidentLifecycle({
    status: incident?.status ?? null,
    demo: showDemo ? { running: demoReplay.running, stage: demoReplay.stage, steps: traceSteps.length, decision: actionState } : null,
    analyzing: isAnalyzing,
    diagnosisUnconfirmed: diagnosisRequiresRefresh,
    approvalUncertain,
    requiresApproval,
    hasRemediation: Boolean(incident?.remediation),
    recoveryMode: recoveryReview.mode,
  });

  function resetDecision() {
    if (
      incident?.status === "resolved" ||
      incident?.status === "rejected" ||
      incident?.status === "diagnosed" ||
      incident?.status === "insufficient_evidence" ||
      incident?.status === "remediation_failed" ||
      incident?.status === "remediation_pending"
    ) {
      return;
    }
    setActionState("pending");
  }

  function openTrace() {
    setActiveTab("trace");
  }

  function jumpTo(selector: string) {
    setActiveTab("timeline");
    // A click commits the tab switch synchronously; scroll on the next task.
    setTimeout(() => {
      const target = document.querySelector<HTMLElement>(selector);
      if (!target) return;
      const before = window.scrollY;
      target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
      // Some embedded browsers ignore smooth scrolling; land the jump regardless.
      setTimeout(() => { if (window.scrollY === before) target.scrollIntoView({ block: "start" }); }, 350);
      target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
    }, 0);
  }
  function copyText(text: string, done: string) {
    if (!navigator.clipboard) return "Clipboard unavailable in this browser";
    void navigator.clipboard.writeText(text).catch(() => undefined);
    return done;
  }
  const traceId = incident?.trace_id ?? (showDemo ? DEMO.traceId : null);
  const hasCommand = Boolean(incident?.remediation || showDemo);
  const paletteCommands: PaletteCommand[] = [
    { id: "ask", group: "Investigate", label: "Ask OpsPilot", hint: "/", run: () => {
      const field = document.getElementById("incident-question") as HTMLInputElement | null;
      field?.focus(); field?.select();
    } },
    ...(showDemo ? [{ id: "replay", group: "Investigate", label: "Replay the demo investigation", run: () => { replayDemo(); } }] : []),
    { id: "overview", group: "Navigate", label: "Evidence timeline", run: () => jumpTo(".timeline-card") },
    { id: "map", group: "Navigate", label: "Blast radius", run: () => jumpTo(".blast-panel") },
    { id: "hypothesis", group: "Navigate", label: "Leading hypothesis and citations", run: () => jumpTo(".hypothesis-panel") },
    { id: "remediation", group: "Navigate", label: "Proposed action and approval", run: () => jumpTo(".remediation-panel") },
    { id: "trace", group: "Navigate", label: "Agent trace", run: openTrace },
    { id: "inbox", group: "Navigate", label: "Recent incidents", run: () => { document.getElementById("incident-inbox-trigger")?.click(); } },
    { id: "theme", group: "Console", label: "Toggle colour theme", run: toggleTheme },
    ...(hasCommand ? [{ id: "copy-command", group: "Console", label: "Copy remediation command", run: () => copyText(commandPreview, "Command copied") }] : []),
    ...(traceId ? [{ id: "copy-trace", group: "Console", label: "Copy trace ID", run: () => copyText(traceId, "Trace ID copied") }] : []),
  ];

  // The brief: what is wrong, why OpsPilot thinks so, and what is proposed.
  const brief = (() => {
    if (showDemo) {
      if (demoReplay.running) {
        return {
          lede: <>Replaying the investigation: <strong>{traceSteps[demoReplay.stage]?.title ?? "Propose remediation"}</strong>…</>,
          next: <>The diagnosis and the proposed action appear as each step completes. Nothing leaves this page.</>,
          stats: [["Diagnosis step", `${Math.min(demoReplay.stage + 1, traceSteps.length)} of ${traceSteps.length}`],
            ["Tool calls", `${demoTools.filter((tool) => demoReplay.stage > tool.step).length} of ${demoTools.length}`]],
        };
      }
      return {
        lede: <>Release <strong>payment-v142</strong> raised payment-service&apos;s query fan-out to ledger-db. Eleven minutes later its
          connection pool hit the <strong>50/50</strong> ceiling: requests queued, p95 latency rose to <strong>2.84s</strong> and
          errors to <strong>12.7%</strong>.</>,
        next: actionState === "rejected" ? <>The rollback was rejected in this demo. Nothing was submitted.</>
          : actionState === "approved" ? <>Demo approval recorded on this page only. Nothing was submitted.</>
            : <>OpsPilot proposes rolling back to <strong>v141</strong>. Nothing changes until a human approves.</>,
        stats: [["Confidence", `${confidence}%`], ["Cited signals", "3"], ["Services in scope", `${DEMO.services.length}`],
          ["Time to diagnosis", `${(traceSteps.reduce((sum, step) => sum + step.ms, 0) / 1000).toFixed(1)}s`]],
      };
    }
    if (!incident) {
      return {
        lede: isAnalyzing ? <>Diagnosing: <strong>{diagnosisQuestion ?? prompt}</strong></> : <>No completed diagnosis has been received.</>,
        next: isAnalyzing ? <>Evidence streams in as checkpoints are retained. Nothing here is final yet.</>
          : <>Restore the retained incident read-only. No demo data is substituted.</>,
        stats: [] as string[][],
      };
    }
    const cause = incident.hypotheses[0]?.cause;
    const lede = isAnalyzing ? <>Diagnosing <strong>{primaryService}</strong>. Provisional evidence is arriving as checkpoints are retained.</>
      : diagnosisRequiresRefresh ? <>The diagnosis for <strong>{primaryService}</strong> may be incomplete: its completion was not confirmed.</>
        : incident.status === "insufficient_evidence" ? <>Retained telemetry for <strong>{primaryService}</strong> is not enough to identify a root cause.</>
          : competing ? <>Several failure patterns match <strong>{primaryService}</strong>; their causal order is unresolved.</>
            : cause ? <><strong>{cause}</strong> is the leading hypothesis for {primaryService}.</>
              : <>No root-cause hypothesis was retained for <strong>{primaryService}</strong>.</>;
    const next = isAnalyzing || incident.status === "investigating" ? <>Results below are provisional until the diagnosis completes.</>
      : incident.status === "waiting_approval" && incident.remediation ? <><strong>{remediationTitle}</strong> is proposed and held for human approval.</>
        : incident.status === "mitigating" ? <>The approved action is executing. Recovery is not yet verified.</>
          : incident.status === "remediation_pending" ? <>Execution was acknowledged. Recovery verification is pending.</>
            : incident.status === "resolved" ? recoveryReview.mode === "verified"
              ? <>Recovery was observed after the approved action. That alone does not prove the action caused it.</>
              : <>Marked resolved, but recovery is not verified.</>
              : incident.status === "rejected" ? <>The proposed action was rejected. No production change was made.</>
                : incident.status === "remediation_failed" ? <>The approved action did not complete. Review the trace before retrying.</>
                  : <>No production change is proposed.</>;
    return {
      lede, next,
      stats: [["Confidence", confidenceKnown ? `${confidence}%` : "—"], ["Cited signals", `${citations.cited.length}`],
        ["Services", `${incident.services.length}`], ["Retained events", `${incident.trace.length}`]],
    };
  })();

  const runStatus = incident ? isAnalyzing ? "Diagnosing" : incidentStatus
    : showDemo ? demoReplay.running ? "Replaying · demo" : "Complete · demo" : statusLabel(diagnosisPhase);
  const traceRows = incident
    ? incident.trace.map((event) => ({
        title: event.step.replaceAll("_", " "),
        event: event.event.replaceAll("_", " "),
        payload: Object.keys(event.payload).length > 0 ? JSON.stringify(event.payload) : null,
        state: "complete" as TraceState,
        duration: event.duration_ms === null ? undefined : `${event.duration_ms}ms`,
      }))
    : (showDemo ? demoSteps : retainedSteps).map((step) => ({ title: step.title, event: step.detail, payload: null, state: step.state, duration: step.duration }));
  const alternatives = incident
    ? competing ? [] : incident.hypotheses.slice(1).map((hypothesis) => ({ cause: hypothesis.cause, confidence: hypothesis.confidence, reason: null as string | null, ids: hypothesis.evidence_ids }))
    : showDemo ? demoAlternatives.map((item) => ({ ...item, ids: [] as string[] })) : [];

  return (
    <main className="shell" data-backend={servedByBackend ? SAME_ORIGIN_BACKEND : undefined}>
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand">
            <span className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12h4l2.5-6 5 12 2.5-6H21" />
              </svg>
            </span>
            <strong>OpsPilot</strong>
          </span>
          <nav className="crumbs" aria-label="Breadcrumb">
            <IncidentInbox unavailable={inboxUnavailable} busy={isAnalyzing || isApproving || isRestoring || approvalUncertain}
              currentId={incident?.incident_id ?? null} load={() => loadIncidentList(orchestratorUrl, apiTransport)}
              onOpen={(incidentId) => void openIncident(incidentId)} />
            <span className="sep" aria-hidden="true">/</span>
            <b className="crumb-id">{incident?.incident_id ?? (showDemo ? DEMO.incidentId : "Waiting for incident reference")}</b>
            <span className={`mode-chip ${incident ? "live" : showDemo ? "demo" : "warn"}`}>
              <i aria-hidden="true" />
              {incident ? isAnalyzing ? "Diagnostic checkpoint" : "Retained incident" : showDemo ? "Demo incident" : "Diagnosis unconfirmed"}
            </span>
          </nav>
        </div>
        <div className="topbar-right">
          <CommandPalette commands={paletteCommands} />
          {showDemo && (
            <span className="env-button" title="Environment label for the demo incident">
              <i className="status-dot" aria-hidden="true" />
              prod-sg
            </span>
          )}
          <details className="connection-panel" aria-label={servedByBackend ? "Protected API connection" : "Local protected API connection"}
            open={restoredIncidentId !== null && !incident ? true : undefined}
            onKeyDown={(event) => { if (event.key === "Escape") event.currentTarget.open = false; }}>
            <summary title="API connection">
              <Lock size={13} />
              <span className={`connection-state ${!orchestratorUrl ? "idle" : readAccessError ? "warn" : "ok"}`}>{!orchestratorUrl ? "Demo data" : readAccessError ? "Setup required" : "Ready"}</span>
              <svg className="chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </summary>
            <div className="connection-body">
              <div className="connection-title">
                <strong>{servedByBackend ? "API connection — not SSO" : "Local API connection — not SSO"}</strong>
                <small>{authMode === "local-demo" ? "Unauthenticated local demo" : "Protected API credentials"} · <code>{backendEndpoint ?? "no backend configured"}</code></small>
              </div>
              <p className="connection-note">{servedByBackend
                ? "This page is served by the API it talks to and sends tokens nowhere else. They are scoped API credentials, not per-user sign-in: where individual accountability matters, put an identity-aware proxy in front."
                : "Development integration only. Use a trusted server-side identity gateway for production; never paste production secrets here."}</p>
              <div className="field-grid">
                <div className="field">
                  <label htmlFor="console-auth-mode">Authorization mode</label>
                  <select id="console-auth-mode" value={authMode} disabled={isApproving || isRestoring}
                    onChange={event => changeAuthorizationMode(event.target.value as ConsoleCredentials["mode"])}>
                    <option value="protected">Protected API credentials</option>
                    <option value="local-demo" disabled={!isLocalDemoBackend(orchestratorUrl)}>Unauthenticated local demo</option>
                  </select>
                </div>
                <div className="field">
                  <span className="field-label">Configured incident backend</span>
                  <code className="field-value">{backendEndpoint ?? "Unavailable or unsafe URL"}</code>
                  <small>No editable endpoint is accepted.</small>
                </div>
                {authMode === "protected" && <>
                  <div className="field"><label htmlFor="console-read-token">Reader API token</label>
                    <input id="console-read-token" type="password" autoComplete="off" value={readCredential}
                      disabled={isApproving || isRestoring} onChange={event => { interruptDiagnosis(); setReadCredential(event.target.value); }} /></div>
                  {operatorToken === undefined && <div className="field"><label htmlFor="console-operator-token">Operator API token</label>
                    <input id="console-operator-token" type="password" autoComplete="off" value={operatorCredential}
                      disabled={isApproving || isRestoring} onChange={event => { interruptDiagnosis(); setOperatorCredential(event.target.value); }} /></div>}
                </>}
                <div className="field field-wide"><label htmlFor="console-operator-actor">{authMode === "protected" ? "Operator actor configured for this backend" : "Local demo audit actor (unverified)"}</label>
                  <input id="console-operator-actor" autoComplete="off" value={operatorActor} maxLength={120}
                    disabled={isApproving || isRestoring} onChange={event => { interruptDiagnosis(); setOperatorActor(event.target.value); }} />
                  <small>{authMode === "protected" ? "The backend validates this binding; entering a name is not identity verification."
                    : "The demo records this supplied name without authenticating a person or binding it to a credential."}</small></div>
              </div>
              {authMode === "local-demo" ? <p className="connection-callout warn" role="alert">Explicit HTTP loopback demo only. Requests carry no Bearer credential. The backend must have auth disabled; this does not verify human identity or authenticated approval. A 401/403 never switches modes.</p>
                : <p className="connection-callout">The backend must use required authorization. Reader credentials diagnose and read; operator credentials approve and inspect. Credentials are not human SSO.</p>}
              <label className="trust-check"><input type="checkbox" checked={backendEndpoint !== null && trustedEndpoint === backendEndpoint}
                disabled={!backendEndpoint || isApproving || isRestoring}
                onChange={event => { if (event.target.checked) setTrustedEndpoint(backendEndpoint); else clearCredentials(); }} />
                <span>{servedByBackend ? "I trust this exact backend with these requests and credentials."
                  : "I trust this exact backend for these development requests and credentials."}</span></label>
              <p className="connection-note">Tokens stay only in this page&apos;s memory, never in browser storage, URLs, incident payloads or traces. Reload or clear the connection to remove them.</p>
              <div className="connection-actions">
                <button type="button" className="ghost-button" disabled={isApproving || isRestoring} onClick={clearCredentials}>Clear credentials and trust</button>
                {(incident || restoredIncidentId) && <button type="button" className="ghost-button" disabled={isAnalyzing || isApproving || isRestoring || Boolean(readAccessError)}
                  onClick={() => void refreshDecision()}>Restore / refresh incident (read-only)</button>}
              </div>
            </div>
          </details>
          <button type="button" className="theme-toggle" aria-label="Toggle colour theme" onClick={toggleTheme}>
            <svg className="moon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z" /></svg>
            <svg className="sun" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></svg>
          </button>
        </div>
      </header>

      <section className="masthead" aria-label="Incident summary">
        <div className="masthead-labels">
          <span className="severity">{incident ? incident.severity ?? "Unclassified" : showDemo ? DEMO.severity : "Unclassified"}</span>
          <span className={`incident-status ${statusTone}`}><i aria-hidden="true" />{incidentStatus}</span>
          <span className="masthead-time">{incident ? `Created ${new Date(incident.created_at).toLocaleString("en-SG")}` : showDemo ? DEMO.timing : "Awaiting incident checkpoint"}</span>
        </div>
        <h1>{incidentTitle}</h1>
        <dl className="masthead-facts">
          <div><dt>Service</dt><dd>{primaryService}</dd></div>
          <div><dt>Owner</dt><dd>{incident || !showDemo ? "Unassigned" : <><i className="owner-avatar" aria-hidden="true">{DEMO.owner.initials}</i>{DEMO.owner.name}</>}</dd></div>
          <div><dt>Trace</dt><dd className="mono">{incident?.trace_id ?? (showDemo ? DEMO.traceId : "Not received")}</dd></div>
        </dl>
        <LifecycleRail stages={lifecycle} />
      </section>

      <div className="notices">
        {showDemo && demoReplay.running && (
          <div className="api-notice running" role="status">Replaying the demo investigation locally. No backend, model or cluster is contacted.</div>
        )}
        {showDemo && demoReplay.done && actionState === "pending" && (
          <div className="api-notice connected" role="status">Demo replay complete: the rollback is proposed and held for human approval.
            <button type="button" className="notice-link" onClick={() => jumpTo(".remediation-panel")}>Review the proposed action →</button>
          </div>
        )}
        {isAnalyzing && (
          <div className="api-notice running" role="status">Receiving persisted diagnostic checkpoints… Evidence and tool progress below are provisional; no final completion or approval is confirmed.</div>
        )}
        {diagnosisPhase === "complete" && <div className="api-notice connected" role="status">Diagnostic stream completed. This is a diagnosis result, not proof of execution or recovery.</div>}
        {diagnosisPhase === "interrupted" && <div className="api-notice error" role="status">Diagnostic completion unconfirmed. Use read-only restore / refresh; the same diagnosis POST cannot be replayed here. {restoredIncidentId ? `Retained incident: ${restoredIncidentId}.` : "No incident reference has been confirmed."}</div>}
        {diagnosisPhase === "restored" && <div className="api-notice connected" role="status">Retained state recovered by read-only GET. No diagnostic POST or production action was resubmitted.</div>}
        {isApproving && (
          <div className="api-notice running" role="status">Recording the decision and waiting for the guarded execution result…</div>
        )}
        {isRestoring && (
          <div className="api-notice running" role="status">Restoring retained incident state. No operation is being submitted…</div>
        )}
        {apiError && (
          <div className="api-notice error" role="alert">{apiError}</div>
        )}
        {incident && (
          <div className="api-notice connected">
            API checkpoint · {incident.incident_id} · {incident.trace.length} retained events{isAnalyzing ? " · diagnosis still running" : diagnosisRequiresRefresh ? " · completion unconfirmed" : ""}
          </div>
        )}
        {orchestratorUrl && readAccessError && <p className="api-notice warn" role="status">{readAccessError}</p>}
      </div>

      <div className="workspace">
        <form className="ask" onSubmit={submitQuestion}>
          <label htmlFor="incident-question"><Spark />Ask OpsPilot</label>
          <input
            id="incident-question"
            value={prompt}
            onChange={(event) => { interruptDiagnosis(); setPrompt(event.target.value); }}
            aria-label="Incident question"
            disabled={isApproving || isRestoring || approvalUncertain}
          />
          <button type="submit" disabled={isAnalyzing || isApproving || isRestoring || approvalUncertain || (showDemo && demoReplay.running) || (diagnosisRequiresRefresh && prompt === diagnosisQuestion) || Boolean(orchestratorUrl && readAccessError)}>{showDemo && demoReplay.running ? "Replaying…" : <><span>{showDemo ? <>Replay<span className="wide-only"> investigation</span></> : "Investigate"}</span> <kbd>↵</kbd></>}</button>
        </form>
        <section className={`brief${showDemo && demoReplay.running ? " is-running" : ""}`} aria-label="Incident brief">
          <span className="brief-kicker"><Spark />{showDemo ? "OpsPilot brief · demo" : "OpsPilot brief"}</span>
          <p className="brief-lede">{brief.lede}</p>
          <p className="brief-next">{brief.next}</p>
          {brief.stats.length > 0 && (
            <dl className="brief-stats">
              {brief.stats.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
            </dl>
          )}
        </section>

        <aside className="dock" aria-label="Proposed action and approval">
          <section className={`remediation-panel${demoPending(5) ? " is-pending" : ""}`} inert={demoPending(5) || undefined} aria-labelledby="action-title">
            <div className="action-head">
              <span className="eyebrow">Proposed action</span>
              <b className={`preflight-badge ${preflightBadge[1]}`}>{preflightBadge[0]}</b>
            </div>
            <h2 id="action-title">{remediationTitle}</h2>
            <p className="action-lede">{expectedResult}</p>
            <div className="command-preview">
              <div className="command-head">
                <b>{incident?.remediation?.tool ?? (showDemo ? "rollback_release" : "no tool")}</b>
                {hasCommand && <CopyButton text={commandPreview} label="Copy remediation command" />}
              </div>
              <div className="command-line">
                <span>$</span><code>{commandPreview.split(" ").map((token, index) => <Fragment key={index}>{index > 0 && " "}<span>{token}</span></Fragment>)}</code>
              </div>
            </div>
            {incident && (
              <details className="review-details" open>
                <summary>Review before changing production</summary>
                <ActionEvidenceReview incident={incident} />
                {incident.remediation && ["restart_deployment", "rollback_release"].includes(incident.remediation.tool)
                  && <PreflightTargetReview incident={incident} />}
              </details>
            )}
            <div className="approval-card">
              {diagnosisRequiresRefresh || (!showDemo && !incident?.remediation) ? (
                <div className="decision rejected" role="status"><strong>{isAnalyzing ? "Diagnosis still running" : "Final diagnosis requires review"}</strong><p>Progress snapshots do not authorize an action. Wait for the complete event or recover the retained incident with a read-only GET.</p></div>
              ) : citationProblem ? (
                <div className="decision rejected"><strong>Citations require review</strong><p>Approval is blocked because a cited evidence ID is missing or ambiguous. Inspect the retained incident trace.</p></div>
              ) : approvalUncertain ? (
                <div className="decision rejected" role="status">
                  <strong>Approval outcome unconfirmed</strong>
                  <p>The action may already be running. Only read-only status refresh is available; do not submit another decision.</p>
                  <button type="button" onClick={() => void refreshDecision()} disabled={isApproving || isRestoring || Boolean(readAccessError)}>Refresh incident status</button>
                </div>
              ) : incident?.status === "remediation_failed" && !incident.remediation?.dry_run_passed ? (
                <div className="decision rejected">
                  <strong>Remediation blocked</strong>
                  <p>{incident.remediation?.expected_result} Review the incident trace before proposing another action.</p>
                </div>
              ) : !requiresApproval ? (
                <div className="decision approved">
                  <strong>Advisory only</strong>
                  <p>{incident?.status === "insufficient_evidence"
                    ? "Collect telemetry and retry diagnosis before changing production."
                    : "No production mutation is proposed; follow the cited runbook guidance."}</p>
                </div>
              ) : actionCopy ? (
                <div className={`decision ${actionState}`} role="status">
                  <span className="receipt-head">Decision record{incident ? "" : " · demo"}</span>
                  <strong>{actionCopy.title}</strong>
                  <p>{actionCopy.body}</p>
                  {!incident && <button type="button" onClick={resetDecision}>
                    Reset decision
                  </button>}
                </div>
              ) : (
                <div className="approval-gate">
                  <span className="gate-label"><Lock />HUMAN APPROVAL REQUIRED</span>
                  <p>{preflightReview.mode === "simulation"
                    ? "This is a simulated action. No Kubernetes operation will be submitted."
                    : "This action changes production state and cannot run automatically."}</p>
                  {!preflightReview.known && <p className="gate-alert" role="alert">Preflight is unknown or inconsistent. Run a new diagnosis or renew preflight before approval. Rejection remains available.</p>}
                  {incident && approvalAccessError && <p className="gate-alert" role="status">{approvalAccessError}</p>}
                  <div className="gate-actions">
                    <button
                      type="button"
                      className="reject-button"
                      disabled={isApproving || isAnalyzing || Boolean(incident && approvalAccessError)}
                      onClick={() => void decide("reject")}
                    >
                      Reject
                    </button>
                    <button
                      type="button"
                      className="approve-button"
                      disabled={isApproving || isAnalyzing || !preflightReview.known || Boolean(incident && approvalAccessError)}
                      onClick={() => void decide("approve")}
                    >
                      {actionLabel}
                    </button>
                  </div>
                  <p className="gate-foot">{incident
                    ? "Your decision is recorded with an idempotency key. The backend rechecks the evidence and the exact target before anything runs."
                    : "Demo: a decision stays on this page. Nothing is submitted."}</p>
                </div>
              )}
            </div>
            {incident && ["mitigating", "remediation_pending", "remediation_failed", "resolved"].includes(incident.status)
              && incident.trace.some((event) => event.event === "execution_intent_prepared")
              && incident.remediation && ["restart_deployment", "rollback_release"].includes(incident.remediation.tool)
              && <OperationInspectionPanel key={`${incident.incident_id}:${incident.remediation.tool}`}
                   url={orchestratorUrl} incidentId={incident.incident_id} tool={incident.remediation.tool}
                   transport={apiTransport} operatorAccessError={operatorAccessError} readAccessError={readAccessError} />}
          </section>
          {incident && ["remediation_pending", "resolved"].includes(incident.status)
            && <RecoveryVerificationPanel key={`${incident.incident_id}:${authMode}:${trustedEndpoint}`} url={orchestratorUrl} incident={incident}
                 operatorToken={authMode === "protected" && !operatorAccessError ? credentials.operatorToken : ""}
                 transport={apiTransport} onUpdate={setIncident} />}

          <section className="dock-card run-card" aria-labelledby="run-title">
            <div className="dock-card-head">
              <h2 id="run-title">How OpsPilot got here</h2>
              <b className={`run-state ${demoReplay.running || isAnalyzing ? "running" : "idle"}`}><i aria-hidden="true" />{runStatus}</b>
            </div>
            <ol className="workflow-list">
              {retainedSteps.map((step, index) => (
                <li key={step.title} className={step.state}>
                  <span className="wf-dot" aria-hidden="true">{step.state === "complete" ? "✓" : index + 1}</span>
                  <div><strong>{step.title}</strong><small>{step.detail}</small></div>
                  {step.duration && <time>{step.duration}</time>}
                </li>
              ))}
            </ol>
            <div className="tool-feed" aria-label="Tool calls">
              {incident ? incident.trace.filter((event) => event.event === "tool_result").map((event) => (
                <span key={event.sequence} className="tool-chip done"><code>{String(event.payload.tool ?? event.step)}</code><time>{event.duration_ms === null ? "—" : `${event.duration_ms}ms`}</time></span>
              )) : showDemo ? demoTools.filter((tool) => demoReplay.stage >= tool.step).map((tool) => {
                const complete = demoReplay.stage > tool.step;
                return (
                  <span key={tool.name} className={`tool-chip ${complete ? "done" : "running"}`} title={tool.detail}>
                    <code>{tool.name}</code><time>{complete ? tool.duration : "running"}</time>
                  </span>
                );
              }) : <p>No tool-result checkpoint has been received.</p>}
            </div>
            <button type="button" className="text-button" onClick={openTrace}>Open the full agent trace →</button>
          </section>

          <section className="dock-card guardrail-card" aria-labelledby="guardrail-title">
            <div className="dock-card-head">
              <h2 id="guardrail-title">Guardrails</h2>
              <b className="protected">Approval-gated</b>
            </div>
            <dl className="guardrail-list">
              <div><dt>Input policy</dt><dd>{incident ? "See audit trace" : showDemo ? "Passed (demo)" : "Unconfirmed"}</dd></div>
              <div><dt>Evidence grounding</dt><dd>{incident ? citations.cited.length : showDemo ? 3 : 0} citations</dd></div>
              <div><dt>Execution mode</dt><dd className="amber-text">Human approval only</dd></div>
            </dl>
          </section>
        </aside>

        <div className="content">
          <div className="view-tabs" role="tablist" aria-label="Incident views">
            <button type="button" id="tab-overview" role="tab" aria-selected={activeTab === "timeline"} aria-controls="incident-view"
              className={activeTab === "timeline" ? "active" : ""} onClick={() => setActiveTab("timeline")}>Incident overview</button>
            <button type="button" id="tab-trace" role="tab" aria-selected={activeTab === "trace"} aria-controls="incident-view"
              className={activeTab === "trace" ? "active" : ""} onClick={() => setActiveTab("trace")}>
              Agent trace <span className="tab-count">{incident?.trace.length ?? traceSteps.length}</span>
            </button>
          </div>

          <div id="incident-view" role="tabpanel" aria-labelledby={activeTab === "timeline" ? "tab-overview" : "tab-trace"} className="view">
            {activeTab === "timeline" ? (
              <>
                <section className="panel timeline-card" aria-labelledby="timeline-title">
                  <div className="panel-title">
                    <div><span className="eyebrow">Evidence</span><h2 id="timeline-title">Every signal on one clock</h2></div>
                    <span className="small-status">{timeline
                      ? `${formatClock(timeline.domain[0], timeline.timeZone)}–${formatClock(timeline.domain[1], timeline.timeZone)} ${timeline.zoneLabel} · ${timeline.tracks.length} tracks`
                      : "No timestamped evidence"}</span>
                  </div>
                  {timeline ? <EvidenceTimeline model={timeline} />
                    : <p className="empty-state">{incident ? "No retained evidence carries usable timestamps yet." : "No evidence has been received. No demo data is substituted."}</p>}
                  <p className="panel-foot">{showDemo
                    ? "Demo telemetry. Numbered pins are the hypothesis's citations; hover the chart, or focus it and use the arrow keys, to read every track at one moment."
                    : "Tracks come from retained metric series and log events; numbered pins are the leading hypothesis's citations. Lining up in time does not prove causation."}</p>
                </section>

                <section className={`panel hypothesis-panel${demoPending(4) ? " is-pending" : ""}`} inert={demoPending(4) || undefined} aria-labelledby="hypothesis-title">
                  <div className="panel-title">
                    <div><span className="eyebrow">Diagnosis</span><h2 id="hypothesis-title">Leading hypothesis</h2></div>
                    <span className={`validated ${incident?.status === "insufficient_evidence" ? "warn" : ""}`}>
                      {incident?.status === "insufficient_evidence" ? "More telemetry needed" : "Evidence retained"}
                    </span>
                  </div>
                  <div className="hypothesis-main">
                    <div className="confidence" aria-label={confidenceKnown ? `Confidence ${confidence} percent` : "Confidence not established"}>
                      <b>{confidenceKnown ? confidence : "—"}{confidenceKnown && <small>%</small>}</b>
                      <span>confidence</span>
                      <span className="confidence-bar" aria-hidden="true">
                        {Array.from({ length: 10 }, (_, index) => <i key={index} className={confidenceKnown && index < Math.round(confidence / 10) ? "on" : ""} />)}
                      </span>
                    </div>
                    <div className="hypothesis-copy">
                      <h3>{leadingHypothesis}</h3>
                      <p>
                        {incident?.status === "insufficient_evidence"
                          ? incident.remediation?.expected_result ?? "Retained telemetry is insufficient to establish a root cause."
                          : incident
                          ? `The leading explanation references ${citations.cited.length} uniquely resolved evidence items. These citations can be inspected below.`
                          : showDemo ? "Release payment-v142 increased parallel ledger lookups. Active connections reached the configured ceiling 11 minutes later, causing request queueing and cascading checkout timeouts." : "Waiting for retained evidence; no completed root-cause hypothesis is available."}
                      </p>
                      {incident && (
                        <p className="hypothesis-window">
                          {incident.anomalous_window
                            ? `Observed anomaly samples: ${new Date(incident.anomalous_window[0]).toLocaleString("en-SG")} — ${new Date(incident.anomalous_window[1]).toLocaleString("en-SG")}.`
                            : "No anomalous interval established from timestamped metric samples."}
                        </p>
                      )}
                    </div>
                  </div>
                  {displayEvidence.length > 0 && (
                    <ol className="citations" aria-label="Citations">
                      {displayEvidence.map((item, index) => (
                        <li key={item.id} id={`citation-${index + 1}`} className="citation" data-n={index + 1} data-kind={item.icon}>
                          <span className="cite-n" aria-hidden="true">{index + 1}</span>
                          <div className="cite-body">
                            <span className="cite-source">{item.source}</span>
                            <strong>{item.title}</strong>
                            <small>{item.detail}</small>
                            {incident && <a href={`#${evidenceAnchor(item.id)}`}>{item.id}</a>}
                          </div>
                          <time>{item.time}</time>
                        </li>
                      ))}
                    </ol>
                  )}
                  {incident && !incident.hypotheses.length && <p>No root-cause citations exist. Retained observations below are context only.</p>}
                  {citationProblem && <p className="inline-alert" role="alert">Citation integrity failed. Missing IDs: {citations.missing.join(", ") || "none"}; ambiguous IDs: {citations.ambiguous.join(", ") || "none"}. Approval is blocked.</p>}
                  {competing && (
                    <div className="competing-hypotheses">
                      <h3>Competing hypotheses — causal order unresolved</h3>
                      <p>Several observed failure patterns match. The order below is not a calibrated confidence ranking. No production mutation is proposed.</p>
                      <ul>{incident?.hypotheses.map((hypothesis, index) => <li key={index}>
                        <strong>{hypothesis.cause}</strong>{" · "}
                        {hypothesis.evidence_ids.map(id => <a key={id} href={`#${evidenceAnchor(id)}`}>{id}{" "}</a>)}
                      </li>)}</ul>
                    </div>
                  )}
                  {alternatives.length > 0 && (
                    <div className="alternatives">
                      <h3>Also considered</h3>
                      <ul>
                        {alternatives.map((item) => (
                          <li key={item.cause}>
                            <span className="alt-score"><i style={{ width: `${Math.max(2, Math.round(item.confidence * 100))}%` }} /></span>
                            <strong>{item.cause}</strong>
                            <span className="alt-confidence">{Math.round(item.confidence * 100)}%</span>
                            {item.reason && <small>Ruled out · {item.reason}</small>}
                            {item.ids.length > 0 && <small>{item.ids.map(id => <a key={id} href={`#${evidenceAnchor(id)}`}>{id}{" "}</a>)}</small>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                {incident && <RootCauseCandidates incident={incident} />}

                <section className="panel blast-panel" aria-labelledby="blast-title">
                  <div className="panel-title">
                    <div><span className="eyebrow">Blast radius</span><h2 id="blast-title">Service dependencies</h2></div>
                    <span className="small-status">
                      {incident ? `${incident.services.length} services discovered` : showDemo ? `${DEMO.services.length} services inspected (demo)` : "No services"}
                    </span>
                  </div>
                  {incident ? <DependencyImpactList services={incident.services} impacts={incident.service_impacts ?? []} evidence={incident.evidence} topology={incident.service_topology} />
                    : showDemo ? <ServiceFlow /> : <p className="empty-state">No service topology checkpoint has been received.</p>}
                </section>

                {incident && <DeploymentEventTimeline services={incident.services} evidence={incident.evidence} window={incident.anomalous_window} />}
                {incident && <EvidenceExplorer evidence={incident.evidence} citedIds={citations.cited.map(item => item.id)} />}
              </>
            ) : (
              <section className="panel trace-panel" aria-labelledby="trace-title">
                <div className="panel-title">
                  <div><span className="eyebrow">Durable workflow</span><h2 id="trace-title">Agent trace</h2></div>
                  <span className="small-status">{incident ? `${incident.trace.length} retained events` : `checkpoint #${8 + Math.min(demoReplay.stage, traceSteps.length)} (demo)`}</span>
                </div>
                <ol className="trace-list">
                  {traceRows.map((step, index) => (
                    <li key={index} className={step.state}>
                      <span className="trace-index" aria-hidden="true">{step.state === "complete" ? "✓" : index + 1}</span>
                      <div className="trace-body">
                        <strong>{step.title}</strong>
                        <span>{step.event}</span>
                        {step.payload && <code className="trace-payload">{step.payload}</code>}
                      </div>
                      <time>{step.duration ?? step.state}</time>
                    </li>
                  ))}
                </ol>
                <div className="trace-footer">
                  <span>Trace ID</span>
                  <code>{incident?.trace_id ?? (showDemo ? DEMO.traceId : "Not received")}</code>
                  <span>All tool inputs, outputs and approval decisions are retained.</span>
                </div>
              </section>
            )}
          </div>
        </div>
      </div>

      <footer className="statusbar">
        <span><i className="status-dot" aria-hidden="true" /> {incident ? "Persisted API snapshot received" : showDemo ? "Demo telemetry" : "Diagnosis completion unconfirmed"}</span>
        <span>{incident ? "Evidence sources are listed in the incident trace" : showDemo ? "Prometheus · Loki · Kubernetes · Runbooks" : "No demo evidence substituted"}</span>
        <span>{incident ? `Current step: ${incident.current_step.replaceAll("_", " ")}` : showDemo ? "Last checkpoint 2s ago (demo)" : "Waiting for retained checkpoint"}</span>
      </footer>
    </main>
  );
}
