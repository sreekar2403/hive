import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Puzzle, Brain, Braces, StickyNote } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type {
  LlmCallNodeData,
  NoteNodeData,
  PromptTemplateNodeData,
  StructuredOutputNodeData,
} from "../types";

const inOut = [
  { type: "target", position: Position.Left, id: "in" },
  { type: "source", position: Position.Right, id: "out" },
] as const;

export function PromptTemplateNode({
  data,
  selected,
}: NodeProps<Node<PromptTemplateNodeData, "promptTemplate">>) {
  const summary = summarizeNodeData("promptTemplate", data);
  return (
    <NodeShell
      icon={Puzzle}
      eyebrow="Prompt Template"
      title={data.label}
      subtitle="Template"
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

export function LlmCallNode({
  data,
  selected,
}: NodeProps<Node<LlmCallNodeData, "llmCall">>) {
  const summary = summarizeNodeData("llmCall", data);
  return (
    <NodeShell
      icon={Brain}
      eyebrow="LLM Call"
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

export function StructuredOutputNode({
  data,
  selected,
}: NodeProps<Node<StructuredOutputNodeData, "structuredOutput">>) {
  const summary = summarizeNodeData("structuredOutput", data);
  return (
    <NodeShell
      icon={Braces}
      eyebrow="Structured Output"
      title={data.label}
      subtitle="JSON schema"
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

export function NoteNode({
  data,
  selected,
}: NodeProps<Node<NoteNodeData, "note">>) {
  const summary = summarizeNodeData("note", data);
  return (
    <NodeShell
      icon={StickyNote}
      eyebrow="Note"
      title={data.label}
      subtitle="Runs nothing"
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
