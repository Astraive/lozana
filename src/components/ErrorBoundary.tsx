import { Component, Fragment, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle, Home, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  getPublicErrorMessage,
  shouldResetErrorBoundary,
} from "@/lib/ui-utils";

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** Change this to explicitly reset the boundary (e.g. on route change). */
  resetKey?: unknown;
  /** Optional handler to navigate back to Overview when a route crashes. */
  onReturnHome?: () => void;
}

interface State {
  hasError: boolean;
  /** Bumped on retry so the failed child subtree is actually remounted. */
  generation: number;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, generation: 0 };

  static getDerivedStateFromError(): Partial<State> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Never surface internal error details to users; only log in development.
    if (import.meta.env.DEV) {
      console.error("Lozana route error", {
        error,
        componentStack: info.componentStack,
      });
    }
  }

  componentDidUpdate(prevProps: Props) {
    if (
      this.state.hasError &&
      shouldResetErrorBoundary(
        prevProps.children,
        this.props.children,
        prevProps.resetKey,
        this.props.resetKey
      )
    ) {
      this.setState((state) => ({
        hasError: false,
        generation: state.generation + 1,
      }));
    }
  }

  private handleRetry = () => {
    this.setState((state) => ({
      hasError: false,
      generation: state.generation + 1,
    }));
  };

  private handleReturnHome = () => {
    this.props.onReturnHome?.();
  };

  render() {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <div className="flex min-h-[420px] items-center justify-center p-6">
            <Card className="w-full max-w-md bg-card border-destructive/40 shadow-sm">
              <CardContent className="p-6 flex flex-col items-center text-center gap-4">
                <div className="h-10 w-10 rounded-full bg-destructive/10 flex items-center justify-center text-destructive">
                  <AlertTriangle className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    Something went wrong
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {getPublicErrorMessage()}
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    onClick={this.handleRetry}
                    className="gap-1.5"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Try again
                  </Button>
                  {this.props.onReturnHome && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={this.handleReturnHome}
                      className="gap-1.5"
                    >
                      <Home className="h-3.5 w-3.5" aria-hidden="true" />
                      Return to Overview
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        )
      );
    }
    // The key forces React to discard and remount children after a retry.
    return <Fragment key={this.state.generation}>{this.props.children}</Fragment>;
  }
}
