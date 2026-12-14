import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import { ErrorBoundary, RecoveryScreen } from "./components/ErrorBoundary";
import { loadInitialContent } from "./cms/store";
import { applyTheme } from "./cms/theme";

const root = createRoot(document.getElementById("root")!);

// Load the admin draft (this browser) → published site-content.json → built-in content, then render.
loadInitialContent()
  .then(({ content, source, notice }) => {
    applyTheme(content.theme);
    root.render(
      <StrictMode>
        <ErrorBoundary>
          <App initial={content} source={source} notice={notice} />
        </ErrorBoundary>
      </StrictMode>,
    );
  })
  .catch((error) => {
    console.error("Site startup failed", error);
    root.render(<RecoveryScreen />);
  });
