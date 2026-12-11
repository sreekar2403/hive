import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Bot } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { AgentTaskNodeData } from "../types";

export function AgentTaskNode({
  data,
  selected,
}: NodeProps<Node<AgentTaskNodeData, "agentTask">>) {
  const summary = summarizeNodeData("agentTask", data);
  return (
    <NodeShell
      icon={Bot}
      eyebrow="Agent Task"
      title={data.label}
      subtitle={`${data.harness}${data.model ? ` · ${data.model}` : ""}`}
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
