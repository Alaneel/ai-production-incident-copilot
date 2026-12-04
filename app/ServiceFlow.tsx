import { demoTopology } from "./console-demo";

type Node = { name: string; note: string; tone: "ok" | "warning" | "critical" };

function FlowNode({ node, role }: { node: Node; role: string }) {
  return (
    <div className={`flow-node ${node.tone}`}>
      <span className="flow-role">{role}</span>
      <strong><i aria-hidden="true" />{node.name}</strong>
      <span className="flow-note">{node.note}</span>
    </div>
  );
}

/** The demo incident's call path. Live incidents use the retained topology instead. */
export function ServiceFlow() {
  const { upstream, primary, dependencies } = demoTopology;
  return (
    <div className="flow" role="img"
      aria-label={`${upstream.name} calls ${primary.name}, which calls ${dependencies.map(item => `${item.name} (${item.note})`).join(" and ")}. Demo topology.`}>
      <FlowNode node={upstream} role="Upstream" />
      <svg className="flow-link" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="critical" d="M0,50 L100,50" vectorEffect="non-scaling-stroke" />
      </svg>
      <FlowNode node={primary} role="Primary signal" />
      <svg className="flow-link" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="warning" d="M0,50 C55,50 45,25 100,25" vectorEffect="non-scaling-stroke" />
        <path d="M0,50 C55,50 45,75 100,75" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flow-stack">
        {dependencies.map(node => <FlowNode key={node.name} node={node} role="Dependency" />)}
      </div>
    </div>
  );
}
