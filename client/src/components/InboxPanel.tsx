import React, { useMemo, useRef, useState } from 'react';
import { AlarmClock, AtSign, BellRing, CheckCheck, Hash, Loader2, MessagesSquare, RefreshCw, Trash2, X } from 'lucide-react';
import type { MentionItem, User } from '../types';
import { Avatar } from './Avatar';
import { buildMentionIndex, splitMentions } from '../lib/mentions';
import { formatAgo, formatDue, type Reminder } from '../lib/reminders';
import { useDismiss } from '../lib/useDismiss';

/** Caixa de entrada: quem marcou você (neste servidor) e os lembretes de mensagens (de todos os servidores). */
export const InboxPanel: React.FC<{
  tab: 'mentions' | 'reminders';
  onTabChange: (t: 'mentions' | 'reminders') => void;
  supportsMentions: boolean;
  serverName: string;
  mentions: MentionItem[] | null;
  mentionsLoading: boolean;
  mentionsError: string;
  readMap: Record<string, number> | null;
  members: User[];
  selfId: string;
  serverUrl: string;
  reminders: Reminder[];
  onRefreshMentions: () => void;
  onOpenMention: (m: MentionItem) => void;
  onMarkAllRead: () => void;
  onOpenReminder: (r: Reminder) => void;
  onDeleteReminder: (id: string) => void;
  onClose: () => void;
}> = ({
  tab,
  onTabChange,
  supportsMentions,
  serverName,
  mentions,
  mentionsLoading,
  mentionsError,
  readMap,
  members,
  selfId,
  serverUrl,
  reminders,
  onRefreshMentions,
  onOpenMention,
  onMarkAllRead,
  onOpenReminder,
  onDeleteReminder,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement>(null);
  useDismiss(true, onClose, [panelRef], { scope: 'inbox' });
  const mentionIndex = useMemo(() => buildMentionIndex(members), [members]);
  const [now] = useState(() => Date.now());
  const isUnread = (m: MentionItem) => m.createdAt > (readMap?.[m.channelId] ?? 0);
  const unreadCount = (mentions || []).filter(isUnread).length;
  const fired = reminders.filter((r) => r.firedAt).sort((a, b) => (b.firedAt || 0) - (a.firedAt || 0));
  const pending = reminders.filter((r) => !r.firedAt).sort((a, b) => a.dueAt - b.dueAt);

  const paint = (m: MentionItem) =>
    splitMentions(m.content || '', mentionIndex, selfId, Boolean(m.mentionEveryone)).map((sg, k) =>
      sg.mention ? (
        <span
          key={k}
          className={`rounded px-0.5 font-medium ${sg.self ? 'bg-[#f0b232]/25 text-[#f8d07a]' : 'bg-[#5865f2]/25 text-[#c9cdfb]'}`}
        >
          {sg.text}
        </span>
      ) : (
        <React.Fragment key={k}>{sg.text}</React.Fragment>
      )
    );

  const TabBtn = ({ id, icon, label, badge }: { id: 'mentions' | 'reminders'; icon: React.ReactNode; label: string; badge?: number }) => (
    <button
      type="button"
      onClick={() => onTabChange(id)}
      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
        tab === id ? 'bg-[#5865f2] text-white shadow' : 'text-[#b5bac1] hover:text-white hover:bg-white/5'
      }`}
    >
      {icon}
      {label}
      {Boolean(badge) && (
        <span className={`min-w-4 h-4 px-1 rounded-full text-[10px] leading-4 text-center ${tab === id ? 'bg-white/25' : 'bg-[#f23f42] text-white'}`}>
          {badge}
        </span>
      )}
    </button>
  );

  return (
    <div
      ref={panelRef}
      data-dismiss-scope="inbox"
      className="fixed top-14 right-4 z-[60] w-[420px] max-w-[calc(100vw-2rem)] max-h-[min(640px,calc(100vh-5rem))] flex flex-col rounded-xl overflow-hidden border border-white/10 bg-[#2b2d31] shadow-[0_18px_50px_rgba(0,0,0,0.55)] toast-enter"
    >
      <div className="px-4 pt-3 pb-2.5 bg-gradient-to-br from-[#1e1f22] to-[#232428] border-b border-white/5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-white font-bold text-sm">
            <span className="w-7 h-7 rounded-lg bg-[#5865f2]/20 text-[#a5adff] grid place-items-center">
              <BellRing className="w-4 h-4" />
            </span>
            Caixa de entrada
          </div>
          <div className="flex items-center gap-1">
            {tab === 'mentions' && supportsMentions && (
              <>
                <button
                  type="button"
                  onClick={onRefreshMentions}
                  className="p-1.5 rounded-md text-[#b5bac1] hover:text-white hover:bg-white/5 cursor-pointer"
                  title="Atualizar"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${mentionsLoading ? 'animate-spin' : ''}`} />
                </button>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold text-[#b5bac1] hover:text-white hover:bg-white/5 cursor-pointer"
                    title="Marcar todas como lidas"
                  >
                    <CheckCheck className="w-3.5 h-3.5" /> Lidas
                  </button>
                )}
              </>
            )}
            <button type="button" onClick={onClose} className="p-1.5 rounded-md text-[#b5bac1] hover:text-white hover:bg-white/5 cursor-pointer" title="Fechar">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-1.5">
          <TabBtn id="mentions" icon={<AtSign className="w-3.5 h-3.5" />} label="Menções" badge={unreadCount} />
          <TabBtn id="reminders" icon={<AlarmClock className="w-3.5 h-3.5" />} label="Lembretes" badge={fired.length} />
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
        {tab === 'mentions' ? (
          !supportsMentions ? (
            <Empty
              icon={<AtSign className="w-7 h-7" />}
              title="Este servidor ainda não guarda menções"
              text="Quando o servidor for atualizado, quem marcar você aparece aqui."
            />
          ) : mentionsLoading && !mentions ? (
            <div className="py-12 grid place-items-center text-[#949ba4]">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          ) : mentionsError ? (
            <Empty icon={<AtSign className="w-7 h-7" />} title="Não deu para carregar" text={mentionsError} />
          ) : !mentions?.length ? (
            <Empty
              icon={<AtSign className="w-7 h-7" />}
              title="Nenhuma menção por aqui"
              text={`Quando alguém escrever @seu nome ou @everyone em ${serverName || 'este servidor'}, aparece aqui.`}
            />
          ) : (
            mentions.map((m) => {
              const unread = isUnread(m);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenMention(m)}
                  className={`group w-full text-left flex gap-2.5 p-2.5 rounded-lg border transition cursor-pointer ${
                    unread
                      ? 'bg-[#f0b232]/[0.07] border-[#f0b232]/25 hover:bg-[#f0b232]/[0.12]'
                      : 'bg-[#1e1f22]/60 border-transparent hover:bg-[#1e1f22] hover:border-white/5'
                  }`}
                >
                  <Avatar name={m.authorName} avatarUrl={m.authorAvatar} color={m.authorColor} serverUrl={serverUrl} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#949ba4]">
                      <span className="text-[13px] font-semibold text-white truncate max-w-[45%]">{m.authorName}</span>
                      <span className="flex items-center gap-0.5 truncate">
                        <Hash className="w-3 h-3" />
                        {m.channelName}
                      </span>
                      {m.threadParentId && (
                        <span className="flex items-center gap-0.5 text-[#a5adff]">
                          <MessagesSquare className="w-3 h-3" /> thread
                        </span>
                      )}
                      <span className="ml-auto shrink-0">{formatAgo(m.createdAt, now)}</span>
                      {unread && <span className="w-2 h-2 rounded-full bg-[#f0b232] shrink-0" title="Nova" />}
                    </div>
                    {m.mentionEveryone && (
                      <div className="mt-0.5 inline-flex items-center gap-1 px-1.5 py-px rounded bg-[#f0b232]/15 text-[#f8d07a] text-[10px] font-bold uppercase tracking-wide">
                        📢 Aviso para todos
                      </div>
                    )}
                    <div className="mt-0.5 text-[13px] leading-snug text-[#dbdee1] break-words line-clamp-3">{paint(m)}</div>
                  </div>
                </button>
              );
            })
          )
        ) : !reminders.length ? (
          <Empty
            icon={<AlarmClock className="w-7 h-7" />}
            title="Nenhum lembrete"
            text='Passe o mouse numa mensagem e toque no despertador para o Waver te lembrar dela mais tarde.'
          />
        ) : (
          <>
            {fired.length > 0 && <SectionLabel>Chegou a hora</SectionLabel>}
            {fired.map((r) => (
              <ReminderRow key={r.id} r={r} hot now={now} currentServer={serverUrl} onOpen={onOpenReminder} onDelete={onDeleteReminder} />
            ))}
            {pending.length > 0 && <SectionLabel>Agendados</SectionLabel>}
            {pending.map((r) => (
              <ReminderRow key={r.id} r={r} now={now} currentServer={serverUrl} onOpen={onOpenReminder} onDelete={onDeleteReminder} />
            ))}
          </>
        )}
      </div>
    </div>
  );
};

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="px-1.5 pt-1.5 pb-0.5 text-[10px] font-bold uppercase tracking-wide text-[#949ba4]">{children}</div>
);

const Empty: React.FC<{ icon: React.ReactNode; title: string; text: string }> = ({ icon, title, text }) => (
  <div className="py-10 px-6 flex flex-col items-center text-center">
    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-[#5865f2]/25 to-[#eb459e]/20 text-[#c9cdfb] grid place-items-center mb-3 rotate-3">
      {icon}
    </div>
    <div className="text-sm font-bold text-white">{title}</div>
    <div className="mt-1 text-xs text-[#949ba4] max-w-[260px]">{text}</div>
  </div>
);

const ReminderRow: React.FC<{
  r: Reminder;
  hot?: boolean;
  now: number;
  currentServer: string;
  onOpen: (r: Reminder) => void;
  onDelete: (id: string) => void;
}> = ({ r, hot, now, currentServer, onOpen, onDelete }) => {
  const where =
    r.scope === 'channel' ? `#${r.channelName || 'canal'}` : r.scope === 'group' ? r.channelName || 'grupo' : `DM com ${r.channelName || r.authorName}`;
  const otherServer = currentServer && r.serverUrl && r.serverUrl.replace(/\/+$/, '') !== currentServer.replace(/\/+$/, '');
  return (
    <div
      className={`group flex gap-2.5 p-2.5 rounded-lg border ${
        hot ? 'bg-[#f0b232]/[0.08] border-[#f0b232]/30' : 'bg-[#1e1f22]/60 border-transparent hover:border-white/5'
      }`}
    >
      <div
        className={`w-9 h-9 shrink-0 rounded-lg grid place-items-center ${hot ? 'bg-[#f0b232]/20 text-[#f8d07a]' : 'bg-[#5865f2]/15 text-[#a5adff]'}`}
      >
        <AlarmClock className={`w-4 h-4 ${hot ? 'animate-pulse' : ''}`} />
      </div>
      <button type="button" onClick={() => onOpen(r)} className="min-w-0 flex-1 text-left cursor-pointer">
        <div className="flex items-center gap-1.5 text-[11px] text-[#949ba4]">
          <span className={`font-semibold ${hot ? 'text-[#f8d07a]' : 'text-[#c9cdfb]'}`}>
            {hot ? `Lembrete · ${formatAgo(r.firedAt || r.dueAt, now)}` : formatDue(r.dueAt, now)}
          </span>
          <span className="truncate">· {where}</span>
          {otherServer && <span className="truncate text-[#b5bac1]">· {r.serverName}</span>}
        </div>
        <div className="mt-0.5 text-[13px] text-[#dbdee1] line-clamp-2 break-words">
          <span className="font-semibold text-white">{r.authorName}: </span>
          {r.snippet || 'Mensagem'}
        </div>
      </button>
      <button
        type="button"
        onClick={() => onDelete(r.id)}
        className="self-start p-1.5 rounded-md text-[#949ba4] hover:text-[#f23f42] hover:bg-white/5 cursor-pointer opacity-70 group-hover:opacity-100"
        title={hot ? 'Concluir' : 'Cancelar lembrete'}
      >
        {hot ? <CheckCheck className="w-4 h-4" /> : <Trash2 className="w-4 h-4" />}
      </button>
    </div>
  );
};
