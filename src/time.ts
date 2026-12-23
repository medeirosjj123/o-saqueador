const sao = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
/** "2026-12-22" in Brasília time. */
export const dayInBrazil = (ms: number) => sao.format(ms);
export const monthInBrazil = (ms: number) => sao.format(ms).slice(0, 7);
export const yearInBrazil = (ms: number) => Number(sao.format(ms).slice(0, 4));

const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' });
/** Automatic messages only go out inside the chosen hours, in Brasília. */
export const isSendingHour = (ms: number, start: number, end: number) => Number(hour.format(ms)) >= start && Number(hour.format(ms)) < end;
