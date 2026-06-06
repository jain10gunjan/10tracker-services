import React from "react";
import ReactDOM from "react-dom/client";
import "./style.css";
import App from "./App.jsx";

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { err: null };
  }

  static getDerivedStateFromError(err) {
    return { err };
  }

  componentDidCatch(err, info) {
    console.error(err, info);
  }

  render() {
    if (this.state.err) {
      return (
        <div style={{ padding: "1.25rem", fontFamily: "system-ui, monospace", maxWidth: "42rem", color: "#991b1b" }}>
          <h1 style={{ fontSize: "1rem", fontWeight: 700, margin: "0 0 0.5rem" }}>UI error</h1>
          <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontSize: 13 }}>
            {String(this.state.err)}
            {this.state.err?.stack ? `\n\n${this.state.err.stack}` : ""}
          </pre>
        </div>
      );
    }
    return this.props.children;
  }
}

function mount() {
  const rootEl = document.getElementById("root");
  if (!rootEl) {
    document.body.innerHTML = "<p style=\"padding:1rem\">Missing #root in index.html.</p>";
    return;
  }

  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </React.StrictMode>
  );
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mount);
} else {
  mount();
}
