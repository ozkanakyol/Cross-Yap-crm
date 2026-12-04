import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
} from 'lucide-react';
import { type AppLang, usePreferences } from '../../contexts/PreferencesContext';
import type { ErpDataState } from '../../hooks/useErpData';
import {
  getLocalizedProductionStations,
  summarizeActiveStationsLocalized,
} from '../../i18n/erpLabels';
import { formatDate } from '../../lib/format';
import {
  getWorkOrderCompletionPct,
  getWorkOrderStationProgress,
  type WorkOrder,
} from '../../types/erp';
import { BrandLogo } from '../BrandLogo';
import { ThemeLanguageControls } from '../ThemeLanguageControls';

interface FactoryTvViewProps {
  data: ErpDataState;
  onExitTv?: () => void;
}

interface ComputedJobMetrics {
  wo: WorkOrder;
  completionPct: number;
  timeElapsedPct: number;
  deadlineMs: number;
  daysRemaining: number;
  paceStatus: 'on_track' | 'behind' | 'overdue';
  paceLabel: string;
  currentStationLabel: string;
}

const PAGE_SIZE = 6;

function computeJobMetrics(wo: WorkOrder, nowMs: number, lang: AppLang): ComputedJobMetrics {
  const isEn = lang === 'en';
  const progress = getWorkOrderStationProgress(wo);
  const completionPct = getWorkOrderCompletionPct(wo);
  const hasAnyIssue = Object.values(progress).includes('sorun_var');

  const deadlineDate = new Date(`${wo.deadline}T18:00:00`);
  const deadlineMs = Number.isNaN(deadlineDate.getTime())
    ? nowMs + 365 * 86400000
    : deadlineDate.getTime();

  let startMs = deadlineMs - 21 * 86400000;
  if (wo.createdAt && typeof wo.createdAt.toMillis === 'function') {
    const created = wo.createdAt.toMillis();
    if (created < deadlineMs) {
      startMs = created;
    }
  }

  const totalWindow = Math.max(86400000, deadlineMs - startMs);
  const elapsed = Math.max(0, nowMs - startMs);
  const timeElapsedPct = Math.min(100, Math.max(0, Math.round((elapsed / totalWindow) * 100)));
  const daysRemaining = Math.ceil((deadlineMs - nowMs) / 86400000);

  let paceStatus: ComputedJobMetrics['paceStatus'] = 'on_track';
  let paceLabel = isEn ? 'On Track' : 'Planla Uyumlu';

  if (daysRemaining < 0 && wo.currentStation !== 'tamamlandi') {
    paceStatus = 'overdue';
    paceLabel = isEn
      ? `Overdue by ${Math.abs(daysRemaining)}d`
      : `Termin ${Math.abs(daysRemaining)} Gün Geçti`;
  } else if (
    wo.currentStation !== 'tamamlandi' &&
    (completionPct + 12 < timeElapsedPct ||
      (daysRemaining <= 3 && completionPct < 75) ||
      hasAnyIssue ||
      wo.stationStatus === 'sorun_var')
  ) {
    paceStatus = 'behind';
    paceLabel =
      hasAnyIssue || wo.stationStatus === 'sorun_var'
        ? isEn
          ? 'Workshop Issue / Expedite'
          : 'Atölye Sorunu / Hızlanmalı'
        : isEn
          ? 'Behind Schedule'
          : 'Termin Gerisinde';
  }

  const currentStationLabel = summarizeActiveStationsLocalized(wo, lang);

  return {
    wo,
    completionPct,
    timeElapsedPct,
    deadlineMs,
    daysRemaining,
    paceStatus,
    paceLabel,
    currentStationLabel,
  };
}

export function FactoryTvView({ data, onExitTv }: FactoryTvViewProps) {
  const { lang, locale, L } = usePreferences();
  const [isFullscreenOverlay, setIsFullscreenOverlay] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [page, setPage] = useState(0);
  const [now, setNow] = useState(() => new Date());

  const localizedStations = useMemo(() => getLocalizedProductionStations(lang), [lang]);

  // Live clock for factory TV
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const nowMinuteBucket = Math.floor(now.getTime() / 60000);

  const activeJobs = useMemo(() => {
    const nowMs = nowMinuteBucket * 60000;
    const paceRank = (s: ComputedJobMetrics['paceStatus']) =>
      s === 'overdue' ? 0 : s === 'behind' ? 1 : 2;
    const priorityRank = (p: WorkOrder['priority']) =>
      p === 'acil' ? 0 : p === 'yuksek' ? 1 : 2;

    return data.workOrders
      .filter((w) => w.currentStation !== 'tamamlandi' && w.currentStation !== 'sevkiyat')
      .map((w) => computeJobMetrics(w, nowMs, lang))
      .sort((a, b) => {
        if (a.deadlineMs !== b.deadlineMs) return a.deadlineMs - b.deadlineMs;
        const paceDiff = paceRank(a.paceStatus) - paceRank(b.paceStatus);
        if (paceDiff !== 0) return paceDiff;
        const prioDiff = priorityRank(a.wo.priority) - priorityRank(b.wo.priority);
        if (prioDiff !== 0) return prioDiff;
        if (a.completionPct !== b.completionPct) return a.completionPct - b.completionPct;
        return a.wo.code.localeCompare(b.wo.code);
      });
  }, [data.workOrders, nowMinuteBucket, lang]);

  const totalPages = Math.max(1, Math.ceil(activeJobs.length / PAGE_SIZE));

  useEffect(() => {
    if (page >= totalPages) {
      setPage(0);
    }
  }, [page, totalPages]);

  useEffect(() => {
    if (!autoRotate || totalPages <= 1) return;
    const rot = setInterval(() => {
      setPage((prev) => (prev + 1) % totalPages);
    }, 15000);
    return () => clearInterval(rot);
  }, [autoRotate, totalPages]);

  const toggleFullscreen = async () => {
    const next = !isFullscreenOverlay;
    setIsFullscreenOverlay(next);
    try {
      if (next && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback gracefully to full-viewport overlay inside iframe
    }
  };

  const visibleJobs = activeJobs.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  const avgCompletion = activeJobs.length
    ? Math.round(activeJobs.reduce((s, j) => s + j.completionPct, 0) / activeJobs.length)
    : 0;
  const onTrackCount = activeJobs.filter((j) => j.paceStatus === 'on_track').length;
  const riskCount = activeJobs.filter((j) => j.paceStatus !== 'on_track').length;

  const formattedClock = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(now);

  const formattedToday = new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    weekday: 'long',
  }).format(now);

  return (
    <div
      className={
        isFullscreenOverlay
          ? 'fixed inset-0 z-50 bg-slate-950 text-slate-100 p-6 md:p-8 overflow-y-auto flex flex-col justify-between gap-6'
          : 'bg-slate-950 text-slate-100 rounded-2xl p-6 md:p-8 space-y-6 border border-slate-800'
      }
    >
      {/* TV Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-800">
        <div className="flex items-center gap-4">
          <BrandLogo compact />
          <div>
            <h1 className="text-xl md:text-2xl font-display font-bold text-white tracking-wide">
              {L(
                'Cross Yapı Tasarım · Fabrika Üretim & Termin Panosu',
                'Cross Yapı Tasarım · Factory Production & Deadline Board',
              )}
            </h1>
            <p className="text-xs md:text-sm text-slate-400 mt-0.5">
              {L(
                'Termin tarihi en yakın işler en üstte · İstasyon tamamlanma yüzdelerinin termin süresine göre canlı tempo takibi',
                'Nearest deadlines prioritized at the top · Live station completion pace vs. elapsed deadline window',
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="text-right">
            <div className="text-2xl md:text-3xl font-mono font-bold text-white tabular-nums tracking-tight">
              {formattedClock}
            </div>
            <div className="text-xs text-slate-400">{formattedToday}</div>
          </div>

          <div className="flex items-center gap-2 pl-4 border-l border-slate-800">
            <ThemeLanguageControls compact forceDarkSurface hideTheme />

            {totalPages > 1 && (
              <button
                type="button"
                onClick={() => setAutoRotate((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 rounded-lg cursor-pointer whitespace-nowrap"
              >
                {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>
                  {autoRotate
                    ? L('Döngü Açık', 'Auto-Rotate On')
                    : L('Döngü Durduruldu', 'Auto-Rotate Paused')}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-white text-slate-950 hover:bg-slate-200 rounded-lg cursor-pointer whitespace-nowrap"
            >
              {isFullscreenOverlay ? (
                <>
                  <Minimize2 className="w-4 h-4" />
                  <span>{L('TV Tam Ekrandan Çık', 'Exit Fullscreen')}</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-4 h-4" />
                  <span>{L('TV Tam Ekran', 'TV Fullscreen')}</span>
                </>
              )}
            </button>

            {onExitTv && isFullscreenOverlay && (
              <button
                type="button"
                onClick={() => {
                  setIsFullscreenOverlay(false);
                  onExitTv();
                }}
                className="px-3 py-2 text-xs font-medium text-slate-400 hover:text-white cursor-pointer whitespace-nowrap"
              >
                {L('Panele Dön', 'Back to Panel')}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Top TV KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5">
          <div className="text-xs text-slate-400">
            {L('Aktif Üretim İş Emri', 'Active Work Orders')}
          </div>
          <div className="mt-1.5 text-3xl md:text-4xl font-mono font-bold text-white tabular-nums">
            {activeJobs.length}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5">
          <div className="text-xs text-slate-400">
            {L('Genel Ortalama İlerleme', 'Overall Average Progress')}
          </div>
          <div className="mt-1.5 text-3xl md:text-4xl font-mono font-bold text-white tabular-nums">
            {lang === 'en' ? `${avgCompletion}%` : `%${avgCompletion}`}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5">
          <div className="text-xs text-slate-400">
            {L('Terminle Uyumlu İşler', 'On-Track Jobs')}
          </div>
          <div className="mt-1.5 text-3xl md:text-4xl font-mono font-bold text-emerald-400 tabular-nums">
            {onTrackCount}
          </div>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 md:p-5">
          <div className="text-xs text-slate-400">
            {L('Öncelik / Hızlanma Gereken', 'Priority / Needs Attention')}
          </div>
          <div
            className={`mt-1.5 text-3xl md:text-4xl font-mono font-bold tabular-nums ${
              riskCount > 0 ? 'text-amber-400' : 'text-slate-300'
            }`}
          >
            {riskCount}
          </div>
        </div>
      </div>

      {/* Main TV Job Cards Grid */}
      {visibleJobs.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-16 text-center text-slate-400">
          {L('Atölyede aktif üretim iş emri bulunmuyor.', 'No active production work orders in the workshop.')}
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {visibleJobs.map((item) => {
            const { wo, completionPct, timeElapsedPct, daysRemaining, paceStatus, paceLabel } = item;
            const paceColor =
              paceStatus === 'overdue'
                ? 'text-red-400'
                : paceStatus === 'behind'
                  ? 'text-amber-400'
                  : 'text-emerald-400';
            const barColor =
              paceStatus === 'overdue'
                ? 'bg-red-500'
                : paceStatus === 'behind'
                  ? 'bg-amber-400'
                  : 'bg-emerald-500';

            return (
              <div
                key={wo.id}
                className={`bg-slate-900 border rounded-xl p-5 md:p-6 flex flex-col justify-between gap-5 ${
                  daysRemaining < 0
                    ? 'border-red-500/70'
                    : daysRemaining <= 7
                      ? 'border-amber-400/60'
                      : 'border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono font-semibold text-slate-200">{wo.code}</span>
                      <span>·</span>
                      <span className="font-semibold text-white">{wo.brandName}</span>
                      <span>·</span>
                      <span className="tabular-nums">
                        {wo.quantity} {L('adet', 'pcs')}
                      </span>
                      {daysRemaining <= 7 && daysRemaining >= 0 && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-amber-400">
                            {L('Termin Yaklaşıyor', 'Deadline Approaching')}
                          </span>
                        </>
                      )}
                      {wo.priority === 'acil' && (
                        <>
                          <span>·</span>
                          <span className="font-semibold text-red-400">
                            {L('Acil Termin', 'Urgent')}
                          </span>
                        </>
                      )}
                    </div>
                    <h2 className="text-lg md:text-xl font-display font-bold text-white leading-snug truncate">
                      {wo.projectTitle}
                    </h2>
                    <div className="text-xs text-slate-400">
                      {L('Aktif İstasyon:', 'Active Station:')}{' '}
                      <span className="text-slate-200 font-medium">{item.currentStationLabel}</span>
                      {wo.assignedTeam && (
                        <>
                          <span className="mx-1.5">·</span>
                          <span>{wo.assignedTeam}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-3xl md:text-4xl font-mono font-bold text-white tabular-nums">
                      {lang === 'en' ? `${completionPct}%` : `%${completionPct}`}
                    </div>
                    <div className={`inline-flex items-center gap-1 text-xs font-semibold mt-1 ${paceColor}`}>
                      {paceStatus === 'on_track' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      <span>{paceLabel}</span>
                    </div>
                  </div>
                </div>

                {/* 7-Station Segmented Progress Pipeline */}
                <div className="space-y-2">
                  <div className="grid grid-cols-7 gap-1.5">
                    {(() => {
                      const progress = getWorkOrderStationProgress(wo);
                      return localizedStations.map((st) => {
                        const stStatus = progress[st.code];
                        const isDone = stStatus === 'tamamlandi';
                        const hasIssue = stStatus === 'sorun_var';
                        const isInProgress = stStatus === 'islemde';
                        const isReady = stStatus === 'bekliyor';

                        return (
                          <div key={st.code} className="space-y-1">
                            <div
                              className={`h-3 rounded-sm transition-all ${
                                isDone
                                  ? 'bg-emerald-500'
                                  : hasIssue
                                    ? 'bg-red-500'
                                    : isInProgress
                                      ? 'bg-amber-400'
                                      : isReady
                                        ? 'bg-slate-500'
                                        : 'bg-slate-800'
                              }`}
                            />
                            <div
                              className={`text-[10px] md:text-[11px] truncate text-center ${
                                isDone
                                  ? 'text-emerald-400 font-medium'
                                  : hasIssue
                                    ? 'text-red-400 font-semibold'
                                    : isInProgress
                                      ? 'text-amber-300 font-semibold'
                                      : isReady
                                        ? 'text-white font-semibold'
                                        : 'text-slate-500'
                              }`}
                            >
                              {st.shortLabel}
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>

                {/* Dual Comparison */}
                <div className="pt-4 border-t border-slate-800 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-slate-300">
                        <span>{L('Üretim Tamamlanma', 'Production Completion')}</span>
                        <span className="font-mono font-semibold text-white tabular-nums">
                          {lang === 'en' ? `${completionPct}%` : `%${completionPct}`}
                        </span>
                      </div>
                      <div className="h-2 bg-slate-800 rounded-sm overflow-hidden">
                        <div className={`h-full ${barColor}`} style={{ width: `${completionPct}%` }} />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-slate-300">
                        <span>{L('Termin Süresi Geçen', 'Deadline Window Elapsed')}</span>
                        <span className="font-mono font-semibold text-slate-200 tabular-nums">
                          {lang === 'en' ? `${timeElapsedPct}%` : `%${timeElapsedPct}`}
                        </span>
                      </div>
                      <div className="h-2 bg-slate-800 rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-slate-400"
                          style={{ width: `${timeElapsedPct}%` }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400 pt-1 tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        {L('Termin Tarihi:', 'Deadline:')} {formatDate(wo.deadline, locale)}
                      </span>
                    </span>
                    <span className={`font-semibold ${paceColor}`}>
                      {daysRemaining >= 0
                        ? L(`${daysRemaining} gün kaldı`, `${daysRemaining} days left`)
                        : L(`${Math.abs(daysRemaining)} gün gecikmede`, `${Math.abs(daysRemaining)} days overdue`)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Bottom 7-Station Aggregate Strip + Pagination */}
      <div className="pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {localizedStations.map((s) => {
            const count = activeJobs.filter((j) => {
              const stStatus = getWorkOrderStationProgress(j.wo)[s.code];
              return stStatus === 'bekliyor' || stStatus === 'islemde' || stStatus === 'sorun_var';
            }).length;
            return (
              <div key={s.code} className="flex items-center gap-1.5 text-slate-400 tabular-nums">
                <span>{s.shortLabel}:</span>
                <span className="font-mono font-semibold text-white">{count}</span>
              </div>
            );
          })}
        </div>

        {totalPages > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400 tabular-nums">
              {L(`Sayfa ${page + 1} / ${totalPages}`, `Page ${page + 1} / ${totalPages}`)}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => (p - 1 + totalPages) % totalPages)}
              className="px-2.5 py-1 bg-slate-900 border border-slate-700 rounded-md hover:bg-slate-800 cursor-pointer"
            >
              {L('Önceki', 'Previous')}
            </button>
            <button
              type="button"
              onClick={() => setPage((p) => (p + 1) % totalPages)}
              className="px-2.5 py-1 bg-slate-900 border border-slate-700 rounded-md hover:bg-slate-800 cursor-pointer"
            >
              {L('Sonraki', 'Next')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
