import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Split } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { ParallelNodeData } from "../types";

export function ParallelNode({
  data,
  selected,
}: NodeProps<Node<ParallelNodeData, "parallel">>) {
  const summary = summarizeNodeData("parallel", data);
  return (
    <NodeShell
      icon={Split}
      eyebrow="Parallel"
      title={data.label}
      subtitle={`${data.branches} branch${data.branches === 1 ? "" : "es"}`}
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
