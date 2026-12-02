// Lembretes de mensagens ("me lembre disso daqui a 1 hora"): ficam neste PC e valem para qualquer servidor.
// Quando a hora chega com o app aberto, aparece o aviso; se o app estava fechado, avisa assim que abrir.

export interface Reminder {
  id: string;
  dueAt: number;
  createdAt: number;
  /** já avisou (fica na lista até a pessoa dispensar) */
  firedAt?: number | null;
  serverUrl: string;
  serverName: string;
  scope: 'channel' | 'dm' | 'group';
  channelId?: string;
  channelName?: string;
  peerUserId?: string;
  groupId?: string;
  messageId: string;
  authorName: string;
  snippet: string;
}

const KEY = 'waver_reminders';
const MAX = 200;

export function loadReminders(): Reminder[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((r) => r && typeof r.id === 'string' && Number(r.dueAt) > 0 && typeof r.messageId === 'string')
      .slice(0, MAX) as Reminder[];
  } catch {
    return [];
  }
}

export function saveReminders(list: Reminder[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    // ignore
  }
}

/** atalhos de tempo do menu "Lembrar" */
export function reminderPresets(now = Date.now()): Array<{ label: string; at: number }> {
  const tomorrow9 = new Date(now);
  tomorrow9.setDate(tomorrow9.getDate() + 1);
  tomorrow9.setHours(9, 0, 0, 0);
  const tonight = new Date(now);
  tonight.setHours(20, 0, 0, 0);
  const list = [
    { label: 'Em 20 minutos', at: now + 20 * 60_000 },
    { label: 'Em 1 hora', at: now + 60 * 60_000 },
    { label: 'Em 3 horas', at: now + 3 * 60 * 60_000 },
  ];
  if (tonight.getTime() - now > 30 * 60_000) list.push({ label: 'Hoje às 20h', at: tonight.getTime() });
  list.push({ label: 'Amanhã às 9h', at: tomorrow9.getTime() });
  return list;
}

export function formatDue(at: number, now = Date.now()) {
  const diff = at - now;
  const time = new Date(at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (diff <= 0) return 'agora';
  if (diff < 60 * 60_000) return `em ${Math.max(1, Math.round(diff / 60_000))} min`;
  const d = new Date(at);
  const today = new Date(now);
  if (d.toDateString() === today.toDateString()) return `hoje às ${time}`;
  const tm = new Date(now);
  tm.setDate(tm.getDate() + 1);
  if (d.toDateString() === tm.toDateString()) return `amanhã às ${time}`;
  return `${d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' })} às ${time}`;
}

export function formatAgo(at: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return 'agora';
  const m = Math.round(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? 'ontem' : `há ${d} dias`;
}
