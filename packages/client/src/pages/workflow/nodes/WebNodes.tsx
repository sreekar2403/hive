import { Position, type Node, type NodeProps } from "@xyflow/react";
import { Globe, Search, Link, Bell, Database } from "lucide-react";
import { NodeShell } from "./NodeShell";
import { summarizeNodeData } from "../nodeSummary";
import type {
  HttpRequestNodeData,
  NotifyNodeData,
  UrlFetchNodeData,
  VectorSearchNodeData,
  WebSearchNodeData,
} from "../types";

const inOut = [
  { type: "target", position: Position.Left, id: "in" },
  { type: "source", position: Position.Right, id: "out" },
] as const;

export function HttpRequestNode({
  data,
  selected,
}: NodeProps<Node<HttpRequestNodeData, "httpRequest">>) {
  const summary = summarizeNodeData("httpRequest", data);
  return (
    <NodeShell
      icon={Globe}
      eyebrow="HTTP Request"
      title={data.label}
      subtitle={data.method || "GET"}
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

export function WebSearchNode({
  data,
  selected,
}: NodeProps<Node<WebSearchNodeData, "webSearch">>) {
  const summary = summarizeNodeData("webSearch", data);
  return (
    <NodeShell
      icon={Search}
      eyebrow="Web Search"
      title={data.label}
      subtitle={data.maxResults ? `Top ${data.maxResults} hits` : "Web search"}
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

export function UrlFetchNode({
  data,
  selected,
}: NodeProps<Node<UrlFetchNodeData, "urlFetch">>) {
  const summary = summarizeNodeData("urlFetch", data);
  return (
    <NodeShell
      icon={Link}
      eyebrow="URL Fetch"
      title={data.label}
      subtitle="Page → markdown"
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

export function NotifyNode({
  data,
  selected,
}: NodeProps<Node<NotifyNodeData, "notify">>) {
  const summary = summarizeNodeData("notify", data);
  return (
    <NodeShell
      icon={Bell}
      eyebrow="Notify"
      title={data.label}
      subtitle={data.channel || "No channel set"}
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

export function VectorSearchNode({
  data,
  selected,
}: NodeProps<Node<VectorSearchNodeData, "vectorSearch">>) {
  const summary = summarizeNodeData("vectorSearch", data);
  return (
    <NodeShell
      icon={Database}
      eyebrow="Vector Search"
      title={data.label}
      subtitle="Second Brain"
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
