// "Ocupado por 1 hora", "status personalizado até amanhã": até quando cada um vale (neste PC). O App confere a
// cada poucos segundos, volta para Disponível / limpa o balão quando passa, e avisa o servidor (que também limpa
// sozinho se você estiver com o app fechado).

export type StatusUntil = { status: number | null; custom: number | null };
const KEY = 'waver_status_until';
const EVENT = 'waver-status-until';

export function getStatusUntil(): StatusUntil {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}');
    return {
      status: Number(raw?.status) > 0 ? Number(raw.status) : null,
      custom: Number(raw?.custom) > 0 ? Number(raw.custom) : null,
    };
  } catch {
    return { status: null, custom: null };
  }
}

export function setStatusUntil(patch: Partial<StatusUntil>) {
  const next = { ...getStatusUntil(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  try {
    window.dispatchEvent(new CustomEvent(EVENT));
  } catch {
    // ignore
  }
}

export function onStatusUntilChange(fn: () => void) {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}

/** escolhas de duração (null = até eu mudar) */
export function durationChoices(now = Date.now()): Array<{ key: string; label: string; until: number | null }> {
  const tomorrow8 = new Date(now);
  tomorrow8.setDate(tomorrow8.getDate() + 1);
  tomorrow8.setHours(8, 0, 0, 0);
  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 0, 0);
  return [
    { key: 'never', label: 'Sempre', until: null },
    { key: '30m', label: '30 min', until: now + 30 * 60_000 },
    { key: '1h', label: '1 hora', until: now + 60 * 60_000 },
    { key: '4h', label: '4 horas', until: now + 4 * 60 * 60_000 },
    endOfDay.getTime() - now > 60 * 60_000
      ? { key: 'today', label: 'Hoje', until: endOfDay.getTime() }
      : { key: 'tomorrow', label: 'Até amanhã', until: tomorrow8.getTime() },
  ];
}

export function formatUntil(at: number | null | undefined) {
  if (!at) return '';
  const d = new Date(at);
  const time = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? `até ${time}` : `até ${d.toLocaleDateString('pt-BR', { weekday: 'short' })} ${time}`;
}
