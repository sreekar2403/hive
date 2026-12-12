import { useMemo, useState } from "react";
import { ChevronDown, Plus, Search } from "lucide-react";
import { Input } from "../../components/ui";
import { cn } from "../../lib/cn";
import { NODE_CATEGORIES, NODE_DEFS, type NodeTypeDef } from "./nodeDefs";
import type { HiveNodeKind } from "./types";

export const PALETTE_DRAG_MIME = "application/hive-node";

/**
 * Left rail, modelled on Langflow's component sidebar: searchable node
 * types grouped in collapsible categories with counts. Drag onto the
 * canvas or use the + button to add at the centre of the viewport.
 */
export function Palette({ onAdd }: { onAdd?: (kind: HiveNodeKind) => void }) {
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matches = (d: NodeTypeDef) =>
      !q ||
      d.label.toLowerCase().includes(q) ||
      d.description.toLowerCase().includes(q) ||
      d.category.toLowerCase().includes(q) ||
      d.kind.toLowerCase().includes(q);
    return NODE_CATEGORIES.map((category) => {
      const defs = NODE_DEFS.filter(
        (d) => d.category === category && matches(d),
      );
      return {
        category,
        defs,
        total: NODE_DEFS.filter((d) => d.category === category).length,
      };
    }).filter((g) => g.defs.length > 0);
  }, [search]);

  const toggle = (category: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });

  return (
    <aside className="w-full h-full bg-surface flex flex-col min-h-0 min-w-0">
      <div className="px-3 pt-3 pb-2.5 border-b border-line">
        <div className="eyebrow mb-2">Nodes</div>
        <div className="relative">
          <Search
            className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-faint pointer-events-none"
            aria-hidden="true"
          />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search nodes…"
            aria-label="Search node types"
            className="pl-8 h-8 text-xs"
          />
        </div>
        <p className="mt-2 text-[10.5px] text-faint leading-snug">
          Drag a step onto the canvas, or click + to add it.
        </p>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {groups.length === 0 ? (
          <p className="text-[12px] text-muted px-1">
            No nodes match "{search}".
          </p>
        ) : (
          groups.map(({ category, defs, total }) => {
            const isCollapsed = collapsed.has(category) && !search.trim();
            return (
              <div key={category}>
                <button
                  onClick={() => toggle(category)}
                  aria-expanded={!isCollapsed}
                  className="w-full flex items-center gap-1.5 px-1 mb-1.5 text-left group"
                >
                  <ChevronDown
                    className={cn(
                      "size-3.5 text-faint transition-transform",
                      isCollapsed && "-rotate-90",
                    )}
                    aria-hidden="true"
                  />
                  <span className="eyebrow flex-1 group-hover:text-muted">
                    {category}
                  </span>
                  <span className="font-mono text-[10px] text-faint tabular-nums">
                    {defs.length}/{total}
                  </span>
                </button>
                {!isCollapsed ? (
                  <div className="space-y-1">
                    {defs.map((def) => (
                      <div
                        key={def.kind}
                        role="button"
                        tabIndex={0}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(PALETTE_DRAG_MIME, def.kind);
                          e.dataTransfer.effectAllowed = "copy";
                        }}
                        onClick={() => onAdd?.(def.kind)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onAdd?.(def.kind);
                          }
                        }}
                        title={def.description}
                        className="group flex items-start gap-2.5 px-2.5 py-2 rounded-md border border-line bg-surface hover:border-line-strong hover:bg-surface-2 cursor-grab active:cursor-grabbing transition-colors min-w-0"
                      >
                        <span className="flex items-center justify-center size-6 rounded-md bg-surface-2 text-muted group-hover:text-ink shrink-0 mt-px">
                          <def.icon className="size-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-[12.5px] font-medium text-ink truncate">
                            {def.label}
                          </div>
                          <div className="text-[11px] text-muted leading-snug break-words line-clamp-2">
                            {def.description}
                          </div>
                        </div>
                        {onAdd ? (
                          <button
                            aria-label={`Add ${def.label} to canvas`}
                            title={`Add ${def.label}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onAdd(def.kind);
                            }}
                            className="shrink-0 mt-0.5 flex size-5 items-center justify-center rounded border border-line bg-surface text-muted opacity-0 group-hover:opacity-100 hover:text-ink hover:border-line-strong transition-opacity"
                          >
                            <Plus className="size-3" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
