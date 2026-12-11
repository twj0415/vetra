import { createRoot } from "react-dom/client";
import { StrictMode } from "react";
import { WorkspaceBootstrapHydrator } from "@/components/workspace/workspace-bootstrap-hydrator";
const content = <WorkspaceBootstrapHydrator><button>开始创作</button></WorkspaceBootstrapHydrator>;
createRoot(document.getElementById("root")!).render(location.search.includes("replay") ? <StrictMode>{content}</StrictMode> : content);
