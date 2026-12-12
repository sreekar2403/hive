import { useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Building2,
  MessageSquare,
  Kanban,
  GitBranch,
  Calendar,
  Database,
  GitCompare,
  Shield,
  FileText,
  Settings,
  Brain,
  ChevronDown,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../lib/cn";

/*
 * Nav is grouped by what you are doing: the work itself first, then the
 * frozen surfaces under Advanced (HIVE_V2_PLAN.md D4/§9.1). Advanced stays
 * collapsed by default but opens itself when you navigate into it, so a
 * deep link never lands on a hidden page.
 */
interface NavItem {
  path: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

interface NavGroup {
  label: string;
  advanced?: boolean;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Work",
    items: [
      { path: "/", label: "Project home", icon: LayoutDashboard, end: true },
      { path: "/chat", label: "Chat", icon: MessageSquare },
      { path: "/git-diff", label: "Changes", icon: GitCompare },
      { path: "/permissions", label: "Permissions", icon: Shield },
      { path: "/logs", label: "Logs", icon: FileText },
      { path: "/settings", label: "Settings", icon: Settings },
    ],
  },
  {
    label: "Advanced",
    advanced: true,
    items: [
      { path: "/office", label: "Office", icon: Building2 },
      { path: "/kanban", label: "Kanban", icon: Kanban },
      { path: "/workflows", label: "Workflows", icon: GitBranch },
      { path: "/schedule", label: "Schedule", icon: Calendar },
      { path: "/memory", label: "Memory", icon: Database },
      { path: "/brain", label: "Second Brain", icon: Brain },
    ],
  },
];

const ADVANCED_PATHS = NAV_GROUPS.filter((g) => g.advanced).flatMap((g) =>
  g.items.map((i) => i.path),
);

export function Sidebar() {
  const location = useLocation();
  const [advancedOpen, setAdvancedOpen] = useState(() =>
    ADVANCED_PATHS.some((p) => location.pathname.startsWith(p)),
  );

  return (
    <aside className="w-[13.5rem] shrink-0 bg-surface border-r border-line flex flex-col h-full">
      <div className="h-14 flex items-center gap-2.5 px-4 border-b border-line shrink-0">
        <img src="/icon.png" alt="" className="size-6 shrink-0 rounded-md" />
        <span className="text-[15px] font-semibold tracking-tight text-ink">
          Hive
        </span>
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-2.5 flex flex-col gap-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {group.advanced ? (
              <button
                type="button"
                onClick={() => setAdvancedOpen((v) => !v)}
                aria-expanded={advancedOpen}
                className="eyebrow w-full flex items-center justify-between px-2 mb-1.5 text-left"
              >
                <span>{group.label}</span>
                <ChevronDown
                  className={cn(
                    "size-3.5 transition-transform",
                    advancedOpen && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </button>
            ) : (
              <div className="eyebrow px-2 mb-1.5">{group.label}</div>
            )}
            {(!group.advanced || advancedOpen) && (
              <div className="flex flex-col gap-0.5">
                {group.items.map(({ path, label, icon: Icon, end }) => (
                  <NavLink
                    key={path}
                    to={path}
                    end={end}
                    className={({ isActive }) =>
                      cn(
                        "group relative flex items-center gap-2.5 h-8 px-2 rounded-md text-[13px] transition-colors",
                        isActive
                          ? "bg-accent-soft text-ink font-medium"
                          : "text-muted hover:bg-surface-2 hover:text-ink",
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        {/* The active marker reads as a ledger tab. */}
                        <span
                          className={cn(
                            "absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full transition-colors",
                            isActive ? "bg-accent" : "bg-transparent",
                          )}
                        />
                        <Icon
                          className={cn(
                            "size-4 shrink-0 transition-colors",
                            isActive
                              ? "text-accent"
                              : "text-faint group-hover:text-muted",
                          )}
                          aria-hidden="true"
                        />
                        <span className="truncate">{label}</span>
                      </>
                    )}
                  </NavLink>
                ))}
              </div>
            )}
          </div>
        ))}
      </nav>

      <div className="px-4 py-3 border-t border-line shrink-0">
        <span className="font-mono text-[10px] text-faint">v0.1.0</span>
      </div>
    </aside>
  );
}
