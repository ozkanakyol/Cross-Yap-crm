import { Languages, Moon, Sun } from 'lucide-react';
import { usePreferences } from '../contexts/PreferencesContext';

interface ThemeLanguageControlsProps {
  compact?: boolean;
  forceDarkSurface?: boolean;
  hideTheme?: boolean;
}

export function ThemeLanguageControls({
  compact = false,
  forceDarkSurface = false,
  hideTheme = false,
}: ThemeLanguageControlsProps) {
  const { theme, lang, toggleTheme, setLang, L } = usePreferences();

  const containerCls = forceDarkSurface
    ? 'bg-slate-900 border-slate-800 text-slate-200'
    : 'bg-slate-100 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200';

  const activeLangCls = forceDarkSurface
    ? 'bg-slate-100 text-slate-950'
    : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-xs';

  const inactiveLangCls = forceDarkSurface
    ? 'text-slate-400 hover:text-white'
    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white';

  return (
    <div className="inline-flex items-center gap-1.5 shrink-0">
      <div
        className={`inline-flex items-center p-0.5 rounded-lg border ${containerCls}`}
        role="group"
        aria-label={L('Dil Seçimi', 'Language')}
      >
        {!compact && (
          <Languages className="w-3.5 h-3.5 mx-1.5 opacity-70 shrink-0" aria-hidden="true" />
        )}
        <button
          type="button"
          onClick={() => setLang('tr')}
          className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            lang === 'tr' ? activeLangCls : inactiveLangCls
          }`}
        >
          TR
        </button>
        <button
          type="button"
          onClick={() => setLang('en')}
          className={`px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
            lang === 'en' ? activeLangCls : inactiveLangCls
          }`}
        >
          EN
        </button>
      </div>

      {!hideTheme && (
        <button
          type="button"
          onClick={toggleTheme}
          title={
            theme === 'dark'
              ? L('Açık Temaya Geç', 'Switch to Light Theme')
              : L('Koyu Temaya Geç (TV Panosu Tonları)', 'Switch to Dark Theme')
          }
          aria-label={
            theme === 'dark'
              ? L('Açık Temaya Geç', 'Switch to Light Theme')
              : L('Koyu Temaya Geç', 'Switch to Dark Theme')
          }
          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${containerCls} hover:opacity-90`}
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              {!compact && <span>{L('Açık', 'Light')}</span>}
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-slate-600 shrink-0" />
              {!compact && <span>{L('Koyu', 'Dark')}</span>}
            </>
          )}
        </button>
      )}
    </div>
  );
}
