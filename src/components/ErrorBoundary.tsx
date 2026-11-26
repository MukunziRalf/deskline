import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  permissionDetail?: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    let errorMessage = error.message || 'An unexpected application error occurred.';
    let permissionDetail: string | undefined;

    try {
      const parsed = JSON.parse(error.message) as {
        error?: string;
        operationType?: string;
        path?: string | null;
      };
      if (parsed && parsed.operationType) {
        errorMessage = parsed.error || errorMessage;
        permissionDetail = `Operation "${parsed.operationType}" failed on path "${
          parsed.path || 'unknown'
        }".`;
      }
    } catch {
      // Plain error message
    }

    return {
      hasError: true,
      errorMessage,
      permissionDetail,
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-neutral-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-neutral-300 rounded-xl overflow-hidden shadow-lg">
            <div className="px-6 py-4 bg-neutral-950 border-b border-neutral-800 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-yellow-400 shrink-0" />
              <h1 className="text-sm font-semibold text-white">
                Deskline Workspace Error
              </h1>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-neutral-800 leading-relaxed">
                {this.state.errorMessage}
              </p>
              {this.state.permissionDetail && (
                <div className="p-3 bg-neutral-100 border border-neutral-300 rounded-lg text-xs font-mono text-neutral-700">
                  {this.state.permissionDetail}
                </div>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-neutral-950 bg-yellow-400 hover:bg-yellow-300 rounded-lg transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reload Workspace</span>
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
