import assert from "node:assert/strict";
import test from "node:test";
import { incidentLifecycle } from "../app/incident-lifecycle.ts";

const base = {
  status: null, demo: null, analyzing: false, diagnosisUnconfirmed: false, approvalUncertain: false,
  requiresApproval: true, hasRemediation: true, recoveryMode: "unknown",
};
const states = input => incidentLifecycle({ ...base, ...input }).map(stage => `${stage.key}:${stage.state}`);

test("the demo replay walks the diagnosis, then waits at the human gate", () => {
  const replaying = { demo: { running: true, stage: 2, steps: 6, decision: "pending" } };
  assert.deepEqual(states(replaying), ["signal:done", "diagnosis:current", "proposal:pending", "approval:pending", "execution:pending", "recovery:pending"]);
  assert.equal(incidentLifecycle({ ...base, ...replaying })[1].note, "Step 3 of 6");
  assert.deepEqual(states({ demo: { running: false, stage: 6, steps: 6, decision: "pending" } }),
    ["signal:done", "diagnosis:done", "proposal:done", "approval:current", "execution:pending", "recovery:pending"]);
  assert.deepEqual(states({ demo: { running: false, stage: 6, steps: 6, decision: "rejected" } }),
    ["signal:done", "diagnosis:done", "proposal:done", "approval:done", "execution:skipped", "recovery:skipped"]);
  // A demo approval is never presented as an execution.
  const approved = incidentLifecycle({ ...base, demo: { running: false, stage: 6, steps: 6, decision: "approved" } });
  assert.deepEqual(approved.slice(3).map(stage => [stage.state, stage.note]),
    [["done", "Approved (demo)"], ["skipped", "Demo: not submitted"], ["skipped", "Not applicable"]]);
});

test("retained statuses point at the stage that needs attention", () => {
  assert.deepEqual(states({ status: "waiting_approval" }),
    ["signal:done", "diagnosis:done", "proposal:done", "approval:current", "execution:pending", "recovery:pending"]);
  assert.equal(states({ status: "waiting_approval", approvalUncertain: true })[3], "approval:blocked");
  assert.deepEqual(states({ status: "rejected" }).slice(3), ["approval:done", "execution:skipped", "recovery:skipped"]);
  assert.deepEqual(states({ status: "mitigating" }).slice(3), ["approval:done", "execution:current", "recovery:pending"]);
  assert.deepEqual(states({ status: "remediation_failed" }).slice(4), ["execution:blocked", "recovery:skipped"]);
  assert.deepEqual(states({ status: "diagnosed", hasRemediation: false }),
    ["signal:done", "diagnosis:done", "proposal:skipped", "approval:skipped", "execution:skipped", "recovery:skipped"]);
  assert.equal(states({ status: "insufficient_evidence" })[1], "diagnosis:blocked");
  assert.equal(incidentLifecycle({ ...base, status: "diagnosed", requiresApproval: false })[2].note, "Advisory only");
});

test("an acknowledged execution is not shown as recovery", () => {
  assert.deepEqual(states({ status: "remediation_pending", recoveryMode: "pending" }).slice(4), ["execution:done", "recovery:current"]);
  assert.deepEqual(states({ status: "remediation_pending", recoveryMode: "simulation" }).slice(4), ["execution:done", "recovery:skipped"]);
  assert.deepEqual(states({ status: "remediation_pending", recoveryMode: "unknown" }).slice(4), ["execution:blocked", "recovery:pending"]);
  // "Resolved" without a retained recovery observation is not shown as recovered.
  assert.equal(states({ status: "resolved", recoveryMode: "unknown" })[5], "recovery:blocked");
  assert.equal(states({ status: "resolved", recoveryMode: "verified" })[5], "recovery:done");
});

test("a running or unconfirmed diagnosis never shows a proposal as ready", () => {
  assert.deepEqual(states({ analyzing: true, status: "waiting_approval" }).slice(1, 4), ["diagnosis:current", "proposal:pending", "approval:pending"]);
  assert.deepEqual(states({ diagnosisUnconfirmed: true, status: "waiting_approval" }).slice(1, 4), ["diagnosis:blocked", "proposal:pending", "approval:pending"]);
  assert.deepEqual(states({}).slice(0, 2), ["signal:pending", "diagnosis:blocked"]);
});
