import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Repeat, Timer, Package } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type { DelayNodeData, LoopNodeData, SubflowNodeData } from "../types";

const inOut = [
  { type: "target", position: Position.Left, id: "in" },
  { type: "source", position: Position.Right, id: "out" },
] as const;

export function LoopNode({
  data,
  selected,
}: NodeProps<Node<LoopNodeData, "loop">>) {
  const summary = summarizeNodeData("loop", data);
  return (
    <NodeShell
      icon={Repeat}
      eyebrow="Loop / For each"
      title={data.label}
      subtitle={
        data.maxIterations ? `Up to ${data.maxIterations} iterations` : "Loop"
      }
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[...inOut]}
    />
  );
}

export function DelayNode({
  data,
  selected,
}: NodeProps<Node<DelayNodeData, "delay">>) {
  const summary = summarizeNodeData("delay", data);
  return (
    <NodeShell
      icon={Timer}
      eyebrow="Delay / Wait"
      title={data.label}
      subtitle={`Wait ${data.waitSec ?? 60}s`}
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[...inOut]}
    />
  );
}

export function SubflowNode({
  data,
  selected,
}: NodeProps<Node<SubflowNodeData, "subflow">>) {
  const summary = summarizeNodeData("subflow", data);
  return (
    <NodeShell
      icon={Package}
      eyebrow="Sub-workflow"
      title={data.label}
      subtitle={data.workflowName || "No workflow set"}
      status={data.status}
      runtime={data.runtime}
      issues={data.issues}
      summary={summary.rows}
      inputs={summary.inputs}
      outputs={summary.outputs}
      selected={selected}
      handles={[...inOut]}
    />
  );
}
