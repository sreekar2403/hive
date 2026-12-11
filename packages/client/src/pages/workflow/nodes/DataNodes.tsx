import { Position, type Node, type NodeProps } from "@xyflow/react";
import {
  FolderOpen,
  FileText,
  ArrowLeftRight,
  Tag,
  Braces,
} from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type {
  FileReadNodeData,
  FileWriteNodeData,
  JsonParseNodeData,
  SetVariableNodeData,
  TransformNodeData,
} from "../types";

const inOut = [
  { type: "target", position: Position.Left, id: "in" },
  { type: "source", position: Position.Right, id: "out" },
] as const;

export function FileReadNode({
  data,
  selected,
}: NodeProps<Node<FileReadNodeData, "fileRead">>) {
  const summary = summarizeNodeData("fileRead", data);
  return (
    <NodeShell
      icon={FolderOpen}
      eyebrow="File Read"
      title={data.label}
      subtitle={data.pattern || "No pattern set"}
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

export function FileWriteNode({
  data,
  selected,
}: NodeProps<Node<FileWriteNodeData, "fileWrite">>) {
  const summary = summarizeNodeData("fileWrite", data);
  return (
    <NodeShell
      icon={FileText}
      eyebrow="File Write"
      title={data.label}
      subtitle={data.path || "No path set"}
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

export function TransformNode({
  data,
  selected,
}: NodeProps<Node<TransformNodeData, "transform">>) {
  const summary = summarizeNodeData("transform", data);
  return (
    <NodeShell
      icon={ArrowLeftRight}
      eyebrow="Transform"
      title={data.label}
      subtitle="Expression"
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

export function SetVariableNode({
  data,
  selected,
}: NodeProps<Node<SetVariableNodeData, "setVariable">>) {
  const summary = summarizeNodeData("setVariable", data);
  return (
    <NodeShell
      icon={Tag}
      eyebrow="Set Variable"
      title={data.label}
      subtitle={data.name ? `$${data.name}` : "No name set"}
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

export function JsonParseNode({
  data,
  selected,
}: NodeProps<Node<JsonParseNodeData, "jsonParse">>) {
  const summary = summarizeNodeData("jsonParse", data);
  return (
    <NodeShell
      icon={Braces}
      eyebrow="JSON Parse"
      title={data.label}
      subtitle={data.path || "Root"}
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
