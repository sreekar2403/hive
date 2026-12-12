import { API } from "../../lib/api";
import type {
  HiveEdge,
  HiveNode,
  WorkflowAgentManifest,
  WorkflowAgentRecord,
  WorkflowRecord,
} from "./types";

/** Strips React Flow's transient runtime fields before persisting. */
export function sanitizeNodes(nodes: HiveNode[]): HiveNode[] {
  return nodes.map((n) => {
    const {
      selected: _selected,
      dragging: _dragging,
      measured: _measured,
      ...rest
    } = n as HiveNode & { measured?: unknown };
    // Runtime validation overlays are display-only: the builder attaches
    // them for the canvas, and they must never round-trip into the graph.
    const {
      runtime: _runtime,
      issues: _issues,
      ...data
    } = rest.data as {
      runtime?: unknown;
      issues?: unknown;
      [key: string]: unknown;
    };
    void _runtime;
    void _issues;
    return { ...rest, data } as HiveNode;
  });
}

export function sanitizeEdges(edges: HiveEdge[]): HiveEdge[] {
  return edges.map((e) => {
    const { selected: _selected, ...rest } = e;
    return rest as HiveEdge;
  });
}

export async function listWorkflows(
  projectId: string,
): Promise<WorkflowRecord[]> {
  const data = await API.get<{ workflows: WorkflowRecord[] }>(
    `/api/workflows?projectId=${encodeURIComponent(projectId)}`,
  );
  return data.workflows;
}

/** Every workflow across projects (the catalog's default view). */
export async function listAllWorkflows(): Promise<WorkflowRecord[]> {
  const data = await API.get<{ workflows: WorkflowRecord[] }>(
    "/api/workflows",
  );
  return data.workflows;
}

export async function createWorkflow(input: {
  name: string;
  projectId: string;
  nodes?: HiveNode[];
  edges?: HiveEdge[];
}): Promise<WorkflowRecord> {
  return API.post<WorkflowRecord>("/api/workflows", input);
}

export async function updateWorkflow(
  id: string,
  input: Partial<{
    name: string;
    nodes: HiveNode[];
    edges: HiveEdge[];
    projectId: string;
  }>,
): Promise<WorkflowRecord> {
  return API.put<WorkflowRecord>(`/api/workflows/${id}`, input);
}

export async function deleteWorkflow(id: string): Promise<void> {
  await API.del(`/api/workflows/${id}`);
}

/* ---------------- published chat agents ---------------- */

export async function publishWorkflowAgent(
  id: string,
  input: { description: string; manifest: WorkflowAgentManifest },
): Promise<{ version: number; manifest: WorkflowAgentManifest }> {
  return API.post(`/api/workflows/${id}/publish`, input);
}

export async function unpublishWorkflowAgent(id: string): Promise<void> {
  await API.post(`/api/workflows/${id}/unpublish`, {});
}

export async function listWorkflowAgents(
  projectId: string | null,
): Promise<WorkflowAgentRecord[]> {
  const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : "";
  const data = await API.get<{ agents: WorkflowAgentRecord[] }>(
    `/api/workflows/agents${qs}`,
  );
  return data.agents;
}
