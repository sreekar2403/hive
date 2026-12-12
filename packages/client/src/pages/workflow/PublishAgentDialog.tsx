import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Field,
  IconButton,
  Input,
  Modal,
  Select,
  Textarea,
} from "../../components/ui";
import { publishWorkflowAgent, unpublishWorkflowAgent } from "./api";
import type { WorkflowAgentInput, WorkflowAgentManifest } from "./types";

const INPUT_TYPES: WorkflowAgentInput["type"][] = [
  "textarea",
  "text",
  "number",
  "boolean",
  "select",
];

function defaultManifest(): WorkflowAgentManifest {
  return {
    inputs: [
      { name: "request", label: "Request", type: "textarea", required: true },
    ],
    outputMode: "answer",
  };
}

export function PublishAgentDialog({
  open,
  workflowId,
  workflowName,
  publishedVersion,
  initialDescription,
  initialManifest,
  onClose,
  onChanged,
}: {
  open: boolean;
  workflowId: string;
  workflowName: string;
  publishedVersion: number | null;
  initialDescription?: string | null;
  initialManifest?: WorkflowAgentManifest | null;
  onClose: () => void;
  onChanged: (
    publishedVersion: number | null,
    manifest?: WorkflowAgentManifest,
    description?: string,
  ) => void;
}) {
  const [description, setDescription] = useState(initialDescription ?? "");
  const [manifest, setManifest] = useState<WorkflowAgentManifest>(
    initialManifest ?? defaultManifest(),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The dialog mounts fresh per open (the builder conditionally renders
  // behaviour through `open`); seed from props on each open via key-less
  // remount is handled by the parent rendering it only while open.
  function patchInput(i: number, patch: Partial<WorkflowAgentInput>) {
    setManifest((m) => ({
      ...m,
      inputs: m.inputs.map((inp, idx) =>
        idx === i ? { ...inp, ...patch } : inp,
      ),
    }));
  }

  function addInput() {
    setManifest((m) => ({
      ...m,
      inputs: [
        ...m.inputs,
        {
          name: `field${m.inputs.length + 1}`,
          label: `Field ${m.inputs.length + 1}`,
          type: "text",
        },
      ],
    }));
  }

  function removeInput(i: number) {
    setManifest((m) => ({
      ...m,
      inputs: m.inputs.filter((_, idx) => idx !== i),
    }));
  }

  async function publish() {
    setBusy(true);
    setError(null);
    try {
      const res = await publishWorkflowAgent(workflowId, {
        description,
        manifest,
      });
      onChanged(res.version, res.manifest, description);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Publish failed.");
    } finally {
      setBusy(false);
    }
  }

  async function unpublish() {
    setBusy(true);
    setError(null);
    try {
      await unpublishWorkflowAgent(workflowId);
      onChanged(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unpublish failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Publish “${workflowName}” as a chat agent`}
      description="Published workflows appear in Chat as invocable agents. Chat runs execute the published snapshot — later builder edits stay drafts until you publish again."
      footer={
        <>
          {publishedVersion ? (
            <Button
              variant="danger"
              onClick={() => void unpublish()}
              disabled={busy}
            >
              Unpublish
            </Button>
          ) : null}
          <Button onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => void publish()}
            disabled={busy}
          >
            {busy
              ? "Publishing…"
              : publishedVersion
                ? `Publish v${publishedVersion + 1}`
                : "Publish agent"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {publishedVersion ? (
          <div>
            <Badge tone="ok">Published · v{publishedVersion}</Badge>
          </div>
        ) : null}
        <Field label="When should Chat use this agent?">
          {(id) => (
            <Textarea
              id={id}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Summarizes a folder of research notes into a ranked digest, then asks for approval before saving."
              autoFocus
            />
          )}
        </Field>
        <Field label="Output mode">
          {(id) => (
            <Select
              id={id}
              value={manifest.outputMode}
              onChange={(e) =>
                setManifest((m) => ({
                  ...m,
                  outputMode:
                    e.target.value === "context" ? "context" : "answer",
                }))
              }
            >
              <option value="answer">Return as the answer</option>
              <option value="context">
                Feed into the conversation as context
              </option>
            </Select>
          )}
        </Field>
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span className="eyebrow">Inputs</span>
            <Button size="sm" onClick={addInput}>
              <Plus className="size-3.5" /> Add input
            </Button>
          </div>
          {manifest.inputs.map((inp, i) => (
            <div
              key={i}
              className="rounded-md border border-line p-2.5 flex flex-col gap-2"
            >
              <div className="grid grid-cols-2 gap-2">
                <Field label="Field name">
                  {(id) => (
                    <Input
                      id={id}
                      value={inp.name}
                      onChange={(e) => patchInput(i, { name: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Label">
                  {(id) => (
                    <Input
                      id={id}
                      value={inp.label}
                      onChange={(e) => patchInput(i, { label: e.target.value })}
                    />
                  )}
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Type">
                  {(id) => (
                    <Select
                      id={id}
                      value={inp.type}
                      onChange={(e) =>
                        patchInput(i, {
                          type: e.target.value as WorkflowAgentInput["type"],
                        })
                      }
                    >
                      {INPUT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
                <Field label="Default">
                  {(id) => (
                    <Input
                      id={id}
                      value={inp.default ?? ""}
                      onChange={(e) =>
                        patchInput(i, { default: e.target.value })
                      }
                    />
                  )}
                </Field>
              </div>
              {inp.type === "select" ? (
                <Field label="Options (comma separated)">
                  {(id) => (
                    <Input
                      id={id}
                      value={(inp.options ?? []).join(", ")}
                      onChange={(e) =>
                        patchInput(i, {
                          options: e.target.value
                            .split(",")
                            .map((o) => o.trim())
                            .filter(Boolean),
                        })
                      }
                      placeholder="low, medium, high"
                    />
                  )}
                </Field>
              ) : null}
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                  <input
                    type="checkbox"
                    checked={inp.required === true}
                    onChange={(e) =>
                      patchInput(i, { required: e.target.checked })
                    }
                  />
                  Required
                </label>
                <span className="ml-auto">
                  <IconButton
                    size="sm"
                    variant="danger"
                    onClick={() => removeInput(i)}
                    aria-label="Remove input"
                  >
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </span>
              </div>
            </div>
          ))}
          <p className="text-[11px] text-faint leading-snug">
            Values reach the workflow as{" "}
            <span className="font-mono">{"{{input}}"}</span> — a single field
            passes through as-is; several arrive as labelled lines. A{" "}
            <span className="font-mono">chatInput</span> node reads the same
            value.
          </p>
        </div>
        {error ? (
          <p className="text-[12px] text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
  );
}
