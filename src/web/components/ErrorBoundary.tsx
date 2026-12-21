import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Rendered instead of the subtree. `reset` clears the boundary so the caller can retry. */
  fallback: (error: Error, reset: () => void) => ReactNode;
  label?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * The last line of defence for a render error. A bad payload, a stale server
 * response, or a broken component is contained here and handed to a recovery
 * screen instead of leaving a blank tab.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    if (error instanceof Error) return { error };
    return { error: new Error(typeof error === "string" ? error : "Unknown render error") };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[Recast] ${this.props.label ?? "render"} failed`, error, info.componentStack);
  }

  reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (this.state.error) return this.props.fallback(this.state.error, this.reset);
    return this.props.children;
  }
}
