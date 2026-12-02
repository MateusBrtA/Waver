// @menções: o texto fica "@Nome" (legível em qualquer versão do app); o servidor anota quem foi marcado em
// `mentions` e o @everyone/@here (de quem tem permissão) em `mentionEveryone`.
import type { ChatMessage, User } from '../types';

const WORD = /[\p{L}\p{N}_]/u;

/** "@" sendo digitado antes do cursor: devolve onde começa e o que já foi escrito depois dele */
export function findMentionQuery(text: string, caret: number): { start: number; query: string } | null {
  const upto = text.slice(0, caret);
  const at = upto.lastIndexOf('@');
  if (at === -1) return null;
  if (at > 0 && WORD.test(upto[at - 1])) return null; // e-mail ou palavra@algo
  const query = upto.slice(at + 1);
  if (query.length > 32 || /[\n@]/.test(query) || /\s{2,}/.test(query) || /^\s/.test(query)) return null;
  return { start: at, query };
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

export interface MentionOption {
  kind: 'user' | 'everyone' | 'here';
  /** o que vai no texto, sem o @ */
  insert: string;
  user?: User;
}

/** sugestões para o que foi digitado depois do @ (nome começando primeiro, depois contendo) */
export function mentionOptions(query: string, members: User[], selfId: string, canEveryone: boolean): MentionOption[] {
  const q = norm(query.trim());
  const out: MentionOption[] = [];
  if (canEveryone) {
    if ('everyone'.startsWith(q)) out.push({ kind: 'everyone', insert: 'everyone' });
    if ('here'.startsWith(q)) out.push({ kind: 'here', insert: 'here' });
  }
  const scored: Array<[number, User]> = [];
  for (const u of members) {
    if (!u || u.id === selfId) continue;
    const dn = norm(u.displayName || '');
    const un = norm(u.username || '');
    let score = -1;
    if (!q) score = 2;
    else if (dn.startsWith(q) || un.startsWith(q)) score = 0;
    else if (dn.includes(q) || un.includes(q)) score = 1;
    if (score >= 0) scored.push([score, u]);
  }
  scored.sort((a, b) => a[0] - b[0] || (a[1].displayName || '').localeCompare(b[1].displayName || '', 'pt-BR'));
  for (const [, u] of scored.slice(0, 8)) out.push({ kind: 'user', insert: u.displayName || u.username, user: u });
  return out.slice(0, 10);
}

/** a mensagem me marca (com o nome, @everyone/@here, ou em resposta a mim)? */
export function messageMentionsMe(msg: ChatMessage, me: Pick<User, 'id' | 'displayName' | 'username'>): boolean {
  if (!me || msg.authorId === me.id) return false;
  if (msg.mentionEveryone) return true;
  if (Array.isArray(msg.mentions)) return msg.mentions.includes(me.id);
  // sem `mentions` (servidor antigo, ou ninguém marcado): pelo texto, ignorando trechos de código como o servidor
  const text = (msg.content || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .toLowerCase();
  const names = [me.displayName, me.username].filter(Boolean).map((n) => '@' + String(n).toLowerCase());
  return names.some((n) => {
    const i = text.indexOf(n);
    if (i === -1) return false;
    const after = text[i + n.length];
    return after === undefined || !WORD.test(after);
  });
}

export type MentionSegment = { text: string; mention?: 'user' | 'everyone'; userId?: string; self?: boolean };

export type MentionIndex = Array<[string, User]>;
/** nomes de quem pode ser marcado, do mais longo para o mais curto (monte uma vez por lista de membros) */
export function buildMentionIndex(members: User[]): MentionIndex {
  const names: MentionIndex = [];
  for (const u of members) {
    for (const n of new Set([u.displayName, u.username])) if (n && n.trim()) names.push([n.toLowerCase(), u]);
  }
  return names.sort((a, b) => b[0].length - a[0].length);
}

/** divide um trecho de texto em pedaços normais e menções (para pintar o @Nome) */
export function splitMentions(text: string, names: MentionIndex, selfId: string, everyoneActive: boolean): MentionSegment[] {
  if (!text.includes('@')) return [{ text }];
  const lower = text.toLowerCase();
  const out: MentionSegment[] = [];
  let last = 0;
  for (let i = lower.indexOf('@'); i !== -1; i = lower.indexOf('@', i + 1)) {
    if (i < last) continue;
    if (i > 0 && WORD.test(lower[i - 1])) continue;
    const endsAt = (len: number) => {
      const after = lower[i + 1 + len];
      return after === undefined || !WORD.test(after);
    };
    let len = 0;
    let seg: MentionSegment | null = null;
    for (const w of ['everyone', 'here']) {
      if (everyoneActive && lower.startsWith(w, i + 1) && endsAt(w.length)) {
        len = w.length;
        seg = { text: '', mention: 'everyone', self: true };
        break;
      }
    }
    if (!seg) {
      for (const [n, u] of names) {
        if (lower.startsWith(n, i + 1) && endsAt(n.length)) {
          len = n.length;
          seg = { text: '', mention: 'user', userId: u.id, self: u.id === selfId };
          break;
        }
      }
    }
    if (!seg) continue;
    if (i > last) out.push({ text: text.slice(last, i) });
    seg.text = text.slice(i, i + 1 + len);
    out.push(seg);
    last = i + 1 + len;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
