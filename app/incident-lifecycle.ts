// Where an incident stands on the path from signal to verified recovery.
// Derived only from state the console already holds; it grants nothing.

export type StageKey = "signal" | "diagnosis" | "proposal" | "approval" | "execution" | "recovery";
export type StageState = "done" | "current" | "pending" | "blocked" | "skipped";
export type LifecycleStage = { key: StageKey; label: string; state: StageState; note: string };

export type LifecycleInput = {
  /** Retained incident status, or null when no incident has been received. */
  status: string | null;
  /** The offline demo, when it is what the console shows. */
  demo: { running: boolean; stage: number; steps: number; decision: "pending" | "approved" | "rejected" } | null;
  analyzing: boolean;
  /** The diagnosis may exist but its completion is not confirmed. */
  diagnosisUnconfirmed: boolean;
  approvalUncertain: boolean;
  requiresApproval: boolean;
  hasRemediation: boolean;
  recoveryMode: "verified" | "pending" | "simulation" | "unknown";
};

const LABELS: Record<StageKey, string> = {
  signal: "Signal", diagnosis: "Diagnosis", proposal: "Proposal",
  approval: "Human approval", execution: "Execution", recovery: "Recovery",
};
const ORDER: StageKey[] = ["signal", "diagnosis", "proposal", "approval", "execution", "recovery"];

function stages(entries: Partial<Record<StageKey, readonly [StageState, string]>>): LifecycleStage[] {
  return ORDER.map(key => {
    const [state, note] = entries[key] ?? ["pending", "Not started"];
    return { key, label: LABELS[key], state, note };
  });
}

export function incidentLifecycle(input: LifecycleInput): LifecycleStage[] {
  const { demo } = input;
  if (demo) {
    if (demo.running) {
      return stages({ signal: ["done", "Alert 14:07"], diagnosis: ["current", `Step ${Math.min(demo.stage + 1, demo.steps)} of ${demo.steps}`],
        proposal: ["pending", "Waiting for diagnosis"] });
    }
    if (demo.stage < demo.steps) {
      return stages({ signal: ["done", "Alert 14:07"], diagnosis: ["current", `Step ${demo.stage + 1} of ${demo.steps}`] });
    }
    const base = { signal: ["done", "Alert 14:07"], diagnosis: ["done", "87% confidence"], proposal: ["done", "Rollback to v141"] } as const;
    if (demo.decision === "rejected") {
      return stages({ ...base, approval: ["done", "Rejected"], execution: ["skipped", "Nothing submitted"], recovery: ["skipped", "Not applicable"] });
    }
    if (demo.decision === "approved") {
      return stages({ ...base, approval: ["done", "Approved (demo)"], execution: ["skipped", "Demo: not submitted"], recovery: ["skipped", "Not applicable"] });
    }
    return stages({ ...base, approval: ["current", "Awaiting a decision"], execution: ["pending", "Not started"], recovery: ["pending", "Not verified"] });
  }

  const signal: [StageState, string] = ["done", "Received"];
  if (input.analyzing) return stages({ signal, diagnosis: ["current", "Running"], proposal: ["pending", "Waiting for diagnosis"] });
  if (input.diagnosisUnconfirmed) return stages({ signal, diagnosis: ["blocked", "Completion unconfirmed"], proposal: ["pending", "Waiting for review"] });
  const status = input.status;
  if (status === null) return stages({ signal: ["pending", "None received"], diagnosis: ["blocked", "Not confirmed"] });

  const diagnosed: [StageState, string] = ["done", "Complete"];
  const proposed: [StageState, string] = input.hasRemediation
    ? input.requiresApproval ? ["done", "Action proposed"] : ["done", "Advisory only"]
    : ["skipped", "No action proposed"];
  const notRequired = { approval: ["skipped", "Not required"], execution: ["skipped", "Not applicable"], recovery: ["skipped", "Not applicable"] } as const;

  switch (status) {
    case "investigating":
      return stages({ signal, diagnosis: ["current", "Running"], proposal: ["pending", "Waiting for diagnosis"] });
    case "insufficient_evidence":
      return stages({ signal, diagnosis: ["blocked", "Insufficient evidence"], proposal: input.hasRemediation ? ["done", "Advisory only"] : ["skipped", "No action proposed"], ...notRequired });
    case "diagnosed":
      return stages({ signal, diagnosis: diagnosed, proposal: proposed, ...notRequired });
    case "waiting_approval":
      return stages({ signal, diagnosis: diagnosed, proposal: proposed,
        approval: input.approvalUncertain ? ["blocked", "Outcome unconfirmed"] : ["current", "Awaiting a decision"],
        execution: ["pending", "Not started"], recovery: ["pending", "Not verified"] });
    case "rejected":
      return stages({ signal, diagnosis: diagnosed, proposal: proposed, approval: ["done", "Rejected"],
        execution: ["skipped", "Nothing submitted"], recovery: ["skipped", "Not applicable"] });
    case "mitigating":
      return stages({ signal, diagnosis: diagnosed, proposal: proposed, approval: ["done", "Approved"],
        execution: ["current", "Running"], recovery: ["pending", "Not verified"] });
    case "remediation_failed":
      return stages({ signal, diagnosis: diagnosed, proposal: proposed, approval: ["done", "Approved"],
        execution: ["blocked", "Failed"], recovery: ["skipped", "Not applicable"] });
    case "remediation_pending":
      if (input.recoveryMode === "simulation") {
        return stages({ signal, diagnosis: diagnosed, proposal: proposed, approval: ["done", "Approved"],
          execution: ["done", "Simulated"], recovery: ["skipped", "Simulation only"] });
      }
      return stages({ signal, diagnosis: diagnosed, proposal: proposed, approval: ["done", "Approved"],
        execution: input.recoveryMode === "pending" ? ["done", "Acknowledged"] : ["blocked", "Unconfirmed"],
        recovery: input.recoveryMode === "pending" ? ["current", "Verification pending"] : ["pending", "Not verified"] });
    case "resolved":
      return stages({ signal, diagnosis: diagnosed, proposal: proposed, approval: ["done", "Approved"], execution: ["done", "Acknowledged"],
        recovery: input.recoveryMode === "verified" ? ["done", "Recovery observed"] : ["blocked", "Not verified"] });
    default:
      return stages({ signal, diagnosis: ["blocked", "Unknown status"] });
  }
}
