import { Position, type Node, type NodeProps } from "@xyflow/react";
import { GitMerge } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { JoinNodeData } from "../types";

const WAIT_LABEL: Record<JoinNodeData["waitPolicy"], string> = {
  all: "Wait for all",
  any: "Wait for any",
  first: "Wait for first",
};

export function JoinNode({
  data,
  selected,
}: NodeProps<Node<JoinNodeData, "join">>) {
  const summary = summarizeNodeData("join", data);
  return (
    <NodeShell
      icon={GitMerge}
      eyebrow="Join"
      title={data.label}
      subtitle={WAIT_LABEL[data.waitPolicy]}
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
