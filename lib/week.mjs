// ISO weeks (Mon–Sun, UTC). Id "YYYY-Www".
export function isoWeekId(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y = t.getUTCFullYear();
  const wk = Math.ceil(((t - Date.UTC(y, 0, 1)) / 86400000 + 1) / 7);
  return `${y}-W${String(wk).padStart(2, '0')}`;
}
export function mondayOf(id) {
  const [y, w] = id.split('-W').map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  const mon = new Date(jan4);
  mon.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() || 7) - 1) + (w - 1) * 7);
  return mon;
}
export function weekWindow(id) {
  const mon = mondayOf(id), sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  const ymd = d => d.toISOString().slice(0, 10);
  return { start: `${ymd(mon)}T00:00:00.000Z`, end: `${ymd(sun)}T23:59:59.999Z`, monday: ymd(mon), sunday: ymd(sun) };
}
export const lastCompleteWeek = (now = new Date()) => isoWeekId(new Date(now.getTime() - 7 * 86400000));
export function prevWeek(id) { const m = mondayOf(id); m.setUTCDate(m.getUTCDate() - 7); return isoWeekId(m); }
