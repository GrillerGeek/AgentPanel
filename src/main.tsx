import ReactDOM from "react-dom/client";
// Before App, so that App.css wins over the base rules.
import "./styles/tokens.css";
import "./styles/base.css";
import App from "./App";

// NOTE: React.StrictMode is intentionally omitted for the Phase 0 spike — its
// dev-mode double-mount would spawn two PTYs per pane. Reintroduce it once
// terminal lifecycle is idempotent (Phase 1).
ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(<App />);
