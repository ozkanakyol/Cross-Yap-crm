let activeLocale: 'tr-TR' | 'en-US' = 'tr-TR';

export function setActiveFormatLocale(locale: 'tr-TR' | 'en-US') {
  activeLocale = locale;
}

export function getActiveFormatLocale(): 'tr-TR' | 'en-US' {
  return activeLocale;
}

export function formatCurrency(amount: number, locale = activeLocale): string {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency: 'TRY',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatNumber(val: number, locale = activeLocale): string {
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits: 2,
  }).format(val || 0);
}

export function formatDate(dateStr?: string, locale = activeLocale): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
