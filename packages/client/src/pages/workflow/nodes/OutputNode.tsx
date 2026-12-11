import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Flag } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { OutputNodeData } from "../types";

export function OutputNode({
  data,
  selected,
}: NodeProps<Node<OutputNodeData, "output">>) {
  const summary = summarizeNodeData("output", data);
  return (
    <NodeShell
      icon={Flag}
      eyebrow="Output / End"
      title={data.label}
      subtitle={data.resultKey ? `Result: ${data.resultKey}` : "Terminal node"}
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[{ type: "target", position: Position.Left, id: "in" }]}
    />
  );
}
