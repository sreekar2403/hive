import { Position, type Node, type NodeProps } from "@xyflow/react";
import { ClipboardCheck, Inbox, Send } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type {
  ChatInputNodeData,
  ChatOutputNodeData,
  ReviewerNodeData,
} from "../types";

const inOut = [
  { type: "target", position: Position.Left, id: "in" },
  { type: "source", position: Position.Right, id: "out" },
] as const;

export function ReviewerNode({
  data,
  selected,
}: NodeProps<Node<ReviewerNodeData, "reviewer">>) {
  const summary = summarizeNodeData("reviewer", data);
  return (
    <NodeShell
      icon={ClipboardCheck}
      eyebrow="Reviewer / Judge"
      title={data.label}
      subtitle={`${data.harness}${data.model ? ` · ${data.model}` : ""}`}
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

export function ChatInputNode({
  data,
  selected,
}: NodeProps<Node<ChatInputNodeData, "chatInput">>) {
  const summary = summarizeNodeData("chatInput", data);
  return (
    <NodeShell
      icon={Inbox}
      eyebrow="Chat Input"
      title={data.label}
      subtitle="Message entry"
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

export function ChatOutputNode({
  data,
  selected,
}: NodeProps<Node<ChatOutputNodeData, "chatOutput">>) {
  const summary = summarizeNodeData("chatOutput", data);
  return (
    <NodeShell
      icon={Send}
      eyebrow="Chat Output"
      title={data.label}
      subtitle="Final reply"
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
