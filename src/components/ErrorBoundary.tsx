import React from 'react';
import { getStoredAppLang } from '../contexts/PreferencesContext';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const isEn = getStoredAppLang() === 'en';
    return {
      hasError: true,
      errorMessage:
        error.message ||
        (isEn ? 'An unexpected application error occurred.' : 'Beklenmeyen bir uygulama hatası oluştu.'),
    };
  }

  render() {
    if (this.state.hasError) {
      const isEn = getStoredAppLang() === 'en';
      let parsedError: { error?: string; operationType?: string; path?: string } | null = null;
      try {
        parsedError = JSON.parse(this.state.errorMessage);
      } catch {
        parsedError = null;
      }

      return (
        <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'System Access or Data Error' : 'Sistem Erişim veya Veri Hatası'}
            </h2>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {parsedError?.error
                ? isEn
                  ? `Operation (${parsedError.operationType || 'read/write'} · ${parsedError.path || '-'}): ${parsedError.error}`
                  : `İşlem (${parsedError.operationType || 'okuma/yazma'} · ${parsedError.path || '-'}): ${parsedError.error}`
                : this.state.errorMessage}
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-sm font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
              >
                {isEn ? 'Reload Page' : 'Sayfayı Yenile'}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
