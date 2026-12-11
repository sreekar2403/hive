import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Zap } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { TriggerNodeData } from "../types";

const TRIGGER_LABEL: Record<TriggerNodeData["triggerKind"], string> = {
  manual: "Manual",
  cron: "Cron schedule",
  webhook: "Webhook",
  "file-change": "File change",
};

export function TriggerNode({
  data,
  selected,
}: NodeProps<Node<TriggerNodeData, "trigger">>) {
  const summary = summarizeNodeData("trigger", data);
  return (
    <NodeShell
      icon={Zap}
      eyebrow="Trigger"
      title={data.label}
      subtitle={TRIGGER_LABEL[data.triggerKind]}
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[{ type: "source", position: Position.Right, id: "out" }]}
    />
  );
}
