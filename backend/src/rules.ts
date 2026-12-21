export type Shift = 'MORNING' | 'EVENING';
export type Window = { code: Shift; start: string; end: string };
export const defaults: Window[] = [
  { code: 'MORNING', start: '06:00:00', end: '09:30:00' },
  { code: 'EVENING', start: '16:30:00', end: '17:30:00' }
];
export function kigaliDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kigali', year:'numeric', month:'2-digit', day:'2-digit' }).format(d);
}
export function kigaliTime(d = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone:'Africa/Kigali', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' }).format(d);
}
export function parseTime(value: unknown): string | null {
  if (value == null || (typeof value === 'string' && !value.trim())) return null;
  if (value instanceof Date && !isNaN(value.getTime())) return value.toISOString().slice(11,19);
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    const seconds = Math.round((value % 1) * 86400);
    if (seconds >= 86400) return null;
    return [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
  }
  const s = String(value).trim();
  const m = s.match(/^(?:(?:\d{4}-\d{2}-\d{2})[ T])?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let h=Number(m[1]); const min=Number(m[2]), sec=Number(m[3]||0);
  if (m[4]) { if(h<1||h>12) return null; h=h%12+(m[4].toUpperCase()==='PM'?12:0); }
  if(h>23||min>59||sec>59) return null;
  return [h,min,sec].map(n=>String(n).padStart(2,'0')).join(':');
}
export function classify(time: string, windows: Window[] = defaults): Shift | null {
  return windows.find(w=>time>=w.start && time<=w.end)?.code ?? null;
}
export function safeCell(value: unknown): string {
  const s=String(value??'');
  return /^[\s]*[=+\-@\t\r]/.test(s) ? "'"+s : s;
}
