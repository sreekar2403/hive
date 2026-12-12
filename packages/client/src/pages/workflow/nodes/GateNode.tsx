import { Position, type Node, type NodeProps } from "@xyflow/react";
import { GitBranch } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { GateNodeData } from "../types";

export function GateNode({
  data,
  selected,
}: NodeProps<Node<GateNodeData, "gate">>) {
  const summary = summarizeNodeData("gate", data);
  return (
    <NodeShell
      icon={GitBranch}
      eyebrow="Gate / Condition"
      title={data.label}
      subtitle="Branch on a condition"
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[
        { type: "target", position: Position.Left, id: "in" },
        {
          type: "source",
          position: Position.Bottom,
          id: "true",
          style: { left: "30%" },
        },
        {
          type: "source",
          position: Position.Bottom,
          id: "false",
          style: { left: "70%" },
        },
      ]}
    />
  );
}
