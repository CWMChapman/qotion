import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import "./ErrorBoundary.css";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** A change clears a caught error without remounting the subtree. */
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/** Catches render errors in its subtree and renders a centred recovery card. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("ErrorBoundary caught a render error:", error, info.componentStack);
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps, prevState: ErrorBoundaryState): void {
    // `prevState.error` guards the commit that caught the error: it must not be cleared at once.
    if (prevState.error !== null && prevProps.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override render(): ReactNode {
    if (this.state.error === null) {
      return this.props.children;
    }

    const message = this.state.error.message || "An unexpected error occurred.";

    return (
      <div className="error-boundary" role="alert">
        <div className="error-boundary__card">
          <h1 className="error-boundary__title">Something went wrong</h1>
          <p className="error-boundary__message">{message}</p>
          <div className="error-boundary__actions">
            <button
              type="button"
              className="error-boundary__reload"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
            <a href="/" className="error-boundary__home">
              Go home
            </a>
          </div>
        </div>
      </div>
    );
  }
}
