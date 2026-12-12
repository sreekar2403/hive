import { lazy, Suspense } from "react";
import { HashRouter, Routes, Route, Outlet } from "react-router-dom";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { SetupDialog } from "./components/SetupDialog";
import { AppUpdateNotice } from "./components/AppUpdateNotice";
import { QuickCreate } from "./components/QuickCreate";
import { ThemeProvider } from "./themes";
import { ProjectProvider } from "./state/ProjectContext";
import { ChatProvider } from "./state/ChatContext";
import { LogsProvider } from "./state/LogsContext";
import { Dashboard } from "./pages/Dashboard";
import { ChatPage } from "./pages/ChatPage";
import { KanbanPage } from "./pages/KanbanPage";
import { SettingsPage } from "./pages/SettingsPage";
import { LogsPage } from "./pages/LogsPage";
import { WorkflowBuilderPage } from "./pages/WorkflowBuilderPage";
import { WorkflowsCatalogPage } from "./pages/WorkflowsCatalogPage";
import { SchedulePage } from "./pages/SchedulePage";
import { GitDiffPage } from "./pages/GitDiffPage";
import { MemoryPage } from "./pages/MemoryPage";
import { PermissionsPage } from "./pages/PermissionsPage";
import BrainPage from "./pages/BrainPage";

// pixi.js is the largest dependency in the bundle and only the Office
// uses it, so it gets its own chunk.
const OfficeFloorPage = lazy(() =>
  import("./pages/OfficeFloorPage").then((m) => ({
    default: m.OfficeFloorPage,
  })),
);

function Layout() {
  return (
    <div className="flex h-screen overflow-hidden bg-bg text-ink">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar />
        <main className="flex-1 overflow-auto min-h-0">
          <Outlet />
        </main>
      </div>
      {/* Cmd+K from anywhere: one input that becomes whatever you meant. */}
      <QuickCreate />
    </div>
  );
}

function PageFallback() {
  return (
    <div className="flex items-center justify-center h-full text-[13px] text-muted">
      Loading…
    </div>
  );
}

function App() {
  return (
    <ThemeProvider>
      {/* First run only: asks which model routes, then seeds soul.md.
          Mounted above the router so it appears whichever page you land on. */}
      <SetupDialog />
      {/* The installed app's own update notice. Mounted above the router
          so it appears wherever you are when an update lands. */}
      <AppUpdateNotice />
      <ProjectProvider>
        {/* Chat and Logs state is deliberately mounted above the router:
            a task keeps running — and its log tail keeps filling — while
            you are looking at another page. */}
        <ChatProvider>
          <LogsProvider>
            <HashRouter>
              <Routes>
                <Route path="/" element={<Layout />}>
                  <Route index element={<Dashboard />} />
                  <Route
                    path="office"
                    element={
                      <Suspense fallback={<PageFallback />}>
                        <OfficeFloorPage />
                      </Suspense>
                    }
                  />
                  <Route path="chat" element={<ChatPage />} />
                  <Route path="kanban" element={<KanbanPage />} />
                  <Route path="workflows" element={<WorkflowsCatalogPage />} />
                  <Route path="schedule" element={<SchedulePage />} />
                  <Route path="memory" element={<MemoryPage />} />
                  <Route path="git-diff" element={<GitDiffPage />} />
                  <Route path="permissions" element={<PermissionsPage />} />
                  <Route path="brain" element={<BrainPage />} />
                  <Route path="logs" element={<LogsPage />} />
                  <Route path="settings" element={<SettingsPage />} />
                </Route>
                {/* The builder is a fullscreen surface outside the app
                    shell: the canvas gets the whole viewport instead of
                    the column left over after sidebar + rails. */}
                <Route path="workflows/:id" element={<WorkflowBuilderPage />} />
              </Routes>
            </HashRouter>
          </LogsProvider>
        </ChatProvider>
      </ProjectProvider>
    </ThemeProvider>
  );
}

export default App;
