import { useState } from 'react';
import { LOGO_ASSET_PATH } from '../types/erp';

interface BrandLogoProps {
  className?: string;
  compact?: boolean;
}

export function BrandLogo({ className = '', compact = false }: BrandLogoProps) {
  const [imgError, setImgError] = useState(false);

  if (imgError) {
    return (
      <div className={`flex items-center gap-2.5 ${className}`}>
        <div className="w-9 h-9 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 flex items-center justify-center font-display font-bold text-base shrink-0">
          C
        </div>
        {!compact && (
          <div className="leading-tight">
            <div className="font-display font-bold text-slate-900 dark:text-white tracking-tight text-sm whitespace-nowrap">
              CROSS YAPI
            </div>
            <div className="text-[10px] tracking-[0.18em] text-slate-500 dark:text-slate-400 whitespace-nowrap">
              YAPI TASARIM
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`flex items-center gap-2.5 ${className}`}>
      <div className="bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg px-2 py-1 flex items-center justify-center shrink-0">
        <img
          src={LOGO_ASSET_PATH}
          alt="Cross Yapı Tasarım"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className={compact ? 'h-7 w-auto object-contain' : 'h-9 w-auto object-contain'}
        />
      </div>
    </div>
  );
}
