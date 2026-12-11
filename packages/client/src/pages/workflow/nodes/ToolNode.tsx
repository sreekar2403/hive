import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Wrench } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { ToolNodeData } from "../types";

export function ToolNode({
  data,
  selected,
}: NodeProps<Node<ToolNodeData, "tool">>) {
  const summary = summarizeNodeData("tool", data);
  return (
    <NodeShell
      icon={Wrench}
      eyebrow="Tool"
      title={data.label}
      subtitle={data.toolKind}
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
