import { Position, type Node, type NodeProps } from "@xyflow/react";
import { UserCheck } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { ApprovalNodeData } from "../types";

export function ApprovalNode({
  data,
  selected,
}: NodeProps<Node<ApprovalNodeData, "approval">>) {
  const summary = summarizeNodeData("approval", data);
  return (
    <NodeShell
      icon={UserCheck}
      eyebrow="Approval"
      title={data.label}
      subtitle={data.approver || "Any approver"}
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[
        { type: "target", position: Position.Left, id: "in" },
        { type: "source", position: Position.Right, id: "out" },
      ]}
    />
  );
}
