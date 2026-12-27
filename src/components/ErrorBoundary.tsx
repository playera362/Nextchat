import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  friendlyMessage: string;
}

function parseFriendlyMessage(raw: string): string {
  try {
    const parsed = JSON.parse(raw) as { error?: string; operationType?: string; path?: string };
    if (parsed && typeof parsed.error === 'string') {
      if (parsed.error.toLowerCase().includes('quota exceeded')) {
        return 'Daily database quota limit reached. Quota resets automatically after midnight Pacific.';
      }
      if (parsed.error.toLowerCase().includes('permission')) {
        return `Access check failed (${parsed.operationType || 'read'} on ${parsed.path || 'data'}). Please sign in again or reload.`;
      }
      return parsed.error;
    }
  } catch {
    // Not a JSON FirestoreErrorInfo string
  }
  return raw || 'Something unexpected happened. Please reload NexChat.';
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    friendlyMessage: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      friendlyMessage: parseFriendlyMessage(error.message),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('NexChat ErrorBoundary caught:', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-dvh w-full bg-[#F8F9FA] dark:bg-[#0B141A] flex items-center justify-center p-6">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111B21] border border-black/10 dark:border-white/10 shadow-xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h1 className="text-lg font-bold text-[#111B21] dark:text-[#E9EDEF]">
              NexChat paused to stay safe
            </h1>
            <p className="text-sm text-[#54656F] dark:text-[#8696A0] leading-relaxed">
              {this.state.friendlyMessage}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full h-11 rounded-xl bg-[#008069] hover:bg-[#016B57] text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Reload NexChat</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
