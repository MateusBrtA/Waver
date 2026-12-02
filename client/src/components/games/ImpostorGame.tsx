// Impostor da palavra: todos sabem a palavra, menos um. As dicas são faladas na call.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Mic, SkipForward, VenetianMask, Vote } from 'lucide-react';
import { gameSfx } from '../../lib/games';
import { Avatar, BigButton, Chip } from './gameUi';
import type { GameViewProps } from './types';

const RoleFace: React.FC<{ role: 'impostor' | 'crew'; word?: string; category: string }> = ({ role, word, category }) =>
  role === 'impostor' ? (
    <div className="flex flex-col items-center gap-2 text-center">
      <VenetianMask className="w-12 h-12 text-white" />
      <div className="text-[11px] font-bold uppercase tracking-[.25em] text-white/80">Você é o</div>
      <div className="text-2xl font-black text-white">IMPOSTOR</div>
      <div className="text-xs text-white/85">
        Tema: <b>{category}</b>. Finja que sabe a palavra!
      </div>
    </div>
  ) : (
    <div className="flex flex-col items-center gap-2 text-center">
      <div className="text-[11px] font-bold uppercase tracking-[.25em] text-white/80">A palavra é</div>
      <div className="text-2xl font-black text-white break-words max-w-[220px]">{word}</div>
      <div className="text-xs text-white/85">
        Tema: <b>{category}</b>. Não fale a palavra!
      </div>
    </div>
  );

const RoleCard: React.FC<{ role: 'impostor' | 'crew'; word?: string; category: string; flipKey: string }> = ({ role, word, category, flipKey }) => {
  const [flipped, setFlipped] = useState(false);
  useEffect(() => {
    setFlipped(false);
    const t = window.setTimeout(() => {
      setFlipped(true);
      gameSfx.play(role === 'impostor' ? 'bad' : 'pop');
    }, 650);
    return () => window.clearTimeout(t);
  }, [flipKey, role]);
  const bg = role === 'impostor' ? 'linear-gradient(145deg, #e0445a, #6d1b9e)' : 'linear-gradient(145deg, #2563eb, #0ea5e9)';
  return (
    <div className="w-[240px] h-[170px]" style={{ perspective: 900 }}>
      <div className="relative w-full h-full transition-transform duration-700" style={{ transformStyle: 'preserve-3d', transform: flipped ? 'rotateY(0)' : 'rotateY(180deg)' }}>
        <div className="absolute inset-0 rounded-3xl grid place-items-center shadow-2xl p-4" style={{ background: bg, backfaceVisibility: 'hidden' }}>
          <RoleFace role={role} word={word} category={category} />
        </div>
        <div
          className="absolute inset-0 rounded-3xl grid place-items-center shadow-2xl wg-grain"
          style={{ background: 'linear-gradient(145deg, #2b2d31, #1e1f22)', transform: 'rotateY(180deg)', backfaceVisibility: 'hidden', border: '1px solid rgba(255,255,255,.1)' }}
        >
          <VenetianMask className="w-10 h-10 text-white/30" />
        </div>
      </div>
    </div>
  );
};

/** segure para ver seu papel (útil se você está transmitindo a tela) */
const PeekButton: React.FC<{ role: 'impostor' | 'crew'; word?: string; category: string }> = ({ role, word, category }) => {
  const [on, setOn] = useState(false);
  return (
    <div className="flex flex-col items-center gap-2">
      <button
        type="button"
        onPointerDown={() => setOn(true)}
        onPointerUp={() => setOn(false)}
        onPointerLeave={() => setOn(false)}
        className="px-3 py-1.5 rounded-xl bg-white/[.06] border border-white/10 text-xs font-semibold text-[#dbdee1] flex items-center gap-1.5 cursor-pointer select-none"
      >
        <Eye className="w-3.5 h-3.5" /> Segure para ver seu papel
      </button>
      {on && (
        <div
          className="rounded-2xl px-4 py-3 wg-pop"
          style={{ background: role === 'impostor' ? 'linear-gradient(145deg, #e0445a, #6d1b9e)' : 'linear-gradient(145deg, #2563eb, #0ea5e9)' }}
        >
          <RoleFace role={role} word={word} category={category} />
        </div>
      )}
    </div>
  );
};

export const ImpostorGame: React.FC<GameViewProps> = ({ st, selfSid, act, isHost, leftMs }) => {
  const d = st.pub;
  const me = st.me || {};
  const role: 'impostor' | 'crew' | 'waiting' | null = me.role;
  const byId = useMemo(() => Object.fromEntries(st.players.map((p) => [p.sid, p])), [st.players]);
  const order: string[] = d?.order || [];
  const [guess, setGuess] = useState('');
  const prevPhase = useRef(st.phase);
  useEffect(() => {
    if (prevPhase.current === st.phase) return;
    prevPhase.current = st.phase;
    if (st.phase === 'voting') gameSfx.play('alarm');
    if (st.phase === 'result' && d?.result) {
      const r = d.result;
      const iWon = r.impostorSid === selfSid ? !r.caught || r.guessedRight : r.caught && !r.guessedRight;
      gameSfx.play(iWon ? 'win' : 'bad');
    }
  }, [st.phase, d?.result, selfSid]);

  if (role === 'waiting') {
    return (
      <div className="text-center text-sm text-[#b5bac1] py-10">
        A rodada já começou. Você entra na próxima: fique ouvindo as dicas!
      </div>
    );
  }

  const header = (
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="font-bold text-[#b5bac1]">
        Rodada {st.round} de {st.totalRounds}
      </span>
      <span className="px-2 py-0.5 rounded-full bg-white/10 text-[#dbdee1] font-semibold">Tema: {d?.category}</span>
    </div>
  );

  if (st.phase === 'roles' && (role === 'impostor' || role === 'crew')) {
    return (
      <div className="flex flex-col items-center gap-4 w-full max-w-[560px] mx-auto">
        {header}
        <RoleCard role={role} word={me.word} category={me.category} flipKey={`${st.id}:${st.round}`} />
        <div className="text-xs text-[#949ba4] text-center max-w-sm">Guarde seu papel. Daqui a pouco cada um fala uma dica na call, na ordem da lista.</div>
      </div>
    );
  }

  if (st.phase === 'talk') {
    const ready: string[] = d.readyVote || [];
    const need = Math.floor(order.filter((s) => byId[s]).length / 2) + 1;
    return (
      <div className="flex flex-col gap-4 w-full max-w-[560px] mx-auto">
        {header}
        <div className="rounded-2xl bg-black/25 border border-white/10 p-4">
          <div className="flex items-center gap-2 text-sm font-black text-white mb-1">
            <Mic className="w-4 h-4 text-[#23a55a]" /> Hora das dicas (falem na call)
          </div>
          <div className="text-[11px] text-[#949ba4] mb-3">
            Cada um, na ordem, diz UMA palavra ligada à palavra secreta. Sem entregar demais: o impostor está ouvindo.
          </div>
          <ol className="grid grid-cols-1 @md:grid-cols-2 gap-1.5">
            {order.map((sid, i) => {
              const p = byId[sid];
              if (!p) return null;
              return (
                <li key={sid} className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-white/[.04]">
                  <span className="w-5 h-5 rounded-full bg-white/10 grid place-items-center text-[10px] font-black text-white">{i + 1}</span>
                  <Avatar p={p} size={22} />
                  <span className="text-xs font-semibold text-[#dbdee1] truncate">
                    {p.name}
                    {sid === selfSid && <span className="text-[#949ba4]"> (você)</span>}
                  </span>
                  {ready.includes(sid) && <Vote className="w-3.5 h-3.5 text-[#f0b232] ml-auto" />}
                </li>
              );
            })}
          </ol>
        </div>
        <div className="flex items-center justify-center gap-3 flex-wrap">
          {(role === 'impostor' || role === 'crew') && <PeekButton role={role} word={me.word} category={me.category} />}
          <Chip active={ready.includes(selfSid)} onClick={() => act('ready-vote')}>
            {ready.includes(selfSid) ? 'Pronto para votar ✓' : 'Pronto para votar'} ({ready.length}/{need})
          </Chip>
          {isHost && (
            <button type="button" onClick={() => act('skip')} className="text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer">
              <SkipForward className="w-3.5 h-3.5" /> Ir para a votação
            </button>
          )}
        </div>
      </div>
    );
  }

  if (st.phase === 'voting') {
    const voted: string[] = d.voted || [];
    return (
      <div className="flex flex-col gap-4 w-full max-w-[620px] mx-auto">
        {header}
        <div className="text-center">
          <div className="text-lg font-black text-white">Quem é o impostor?</div>
          <div className="text-[11px] text-[#949ba4]">
            {voted.length}/{order.filter((s) => byId[s]).length} votaram. Dá para trocar o voto até o tempo acabar.
          </div>
        </div>
        <div className={`grid grid-cols-2 gap-2.5 ${order.length === 4 ? 'max-w-md mx-auto w-full' : '@lg:grid-cols-3'}`}>
          {order.map((sid) => {
            const p = byId[sid];
            if (!p) return null;
            const self = sid === selfSid;
            const mine = me.myVote === sid;
            return (
              <button
                key={sid}
                type="button"
                disabled={self}
                onClick={() => act('vote', { target: sid })}
                className={`relative flex flex-col items-center gap-1.5 p-3 rounded-2xl border transition-all ${
                  mine ? 'bg-[#e0445a]/25 border-[#e0445a] scale-[1.03]' : 'bg-black/25 border-white/10 hover:border-white/30'
                } ${self ? 'opacity-50 cursor-default' : 'cursor-pointer'}`}
              >
                <Avatar p={p} size={40} />
                <span className="text-xs font-bold text-white truncate max-w-full">{p.name}</span>
                <span className="text-[10px] text-[#949ba4]">{self ? 'você' : voted.includes(sid) ? 'já votou' : 'votando…'}</span>
                {mine && <VenetianMask className="absolute top-2 right-2 w-4 h-4 text-[#ff8a9a]" />}
              </button>
            );
          })}
        </div>
        {isHost && (
          <button type="button" onClick={() => act('skip')} className="self-center text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer">
            <SkipForward className="w-3.5 h-3.5" /> Encerrar a votação
          </button>
        )}
      </div>
    );
  }

  if (st.phase === 'guess') {
    const ej = byId[d.ejected];
    return (
      <div className="flex flex-col items-center gap-4 w-full max-w-[520px] mx-auto text-center">
        {header}
        {ej && <Avatar p={ej} size={56} ring="#e0445a" />}
        <div className="text-lg font-black text-white wg-pop">{role === 'impostor' ? 'Te pegaram!' : `${ej?.name || 'O impostor'} foi pego!`}</div>
        {role === 'impostor' ? (
          <form
            className="flex flex-col items-center gap-2 w-full"
            onSubmit={(e) => {
              e.preventDefault();
              if (guess.trim()) act('guess', { word: guess });
            }}
          >
            <div className="text-xs text-[#b5bac1]">Última chance: qual era a palavra? Acertando, você ainda ganha.</div>
            <input
              autoFocus
              value={guess}
              onChange={(e) => setGuess(e.target.value)}
              maxLength={40}
              placeholder="A palavra era…"
              className="w-full max-w-xs rounded-xl bg-black/30 border border-white/15 focus:border-white/40 outline-none px-3 py-2 text-sm text-white text-center"
            />
            <BigButton type="submit" tone="danger" disabled={!guess.trim()}>
              Chutar ({Math.ceil(leftMs / 1000)}s)
            </BigButton>
          </form>
        ) : (
          <div className="text-xs text-[#b5bac1]">Ele tem {Math.ceil(leftMs / 1000)}s para chutar a palavra. Se acertar, ainda leva a rodada…</div>
        )}
      </div>
    );
  }

  if (st.phase === 'result' && d.result) {
    const r = d.result;
    const imp = byId[r.impostorSid];
    const ej = r.ejected ? byId[r.ejected] : null;
    const tally: Record<string, number> = r.tally || {};
    const maxVotes = Math.max(1, ...Object.values(tally));
    let outcome: string;
    if (r.left) outcome = 'O impostor saiu da call. Rodada anulada.';
    else if (!r.caught) outcome = ej ? `Votaram em ${ej.name}… errado! O impostor escapou (+3).` : 'Empate na votação: o impostor escapou (+3).';
    else if (r.guessedRight) outcome = `Pego, mas acertou a palavra com "${r.guess}" (+2).`;
    else outcome = `Pego! Chutou "${r.guess || 'nada'}". Quem votou certo ganha +2, os outros +1.`;
    return (
      <div className="flex flex-col items-center gap-4 w-full max-w-[560px] mx-auto text-center">
        {header}
        <div className="wg-pop flex flex-col items-center gap-2">
          <div className="relative">
            {imp ? <Avatar p={imp} size={64} ring="#e0445a" /> : <div className="w-16 h-16 rounded-full bg-white/10" />}
            <VenetianMask className="absolute -bottom-1 -right-2 w-7 h-7 text-white drop-shadow-lg" />
          </div>
          <div className="text-xl font-black text-white">O impostor era {r.impostorName}</div>
          <div className="text-sm text-[#b5bac1]">
            A palavra era <span className="font-black text-white">{r.word}</span>
          </div>
        </div>
        <div className={`text-sm font-bold ${r.caught && !r.guessedRight ? 'text-[#57f287]' : 'text-[#ff8a9a]'}`}>{outcome}</div>
        <div className="w-full flex flex-col gap-1.5">
          {order
            .filter((s) => byId[s])
            .sort((a, b) => (tally[b] || 0) - (tally[a] || 0))
            .map((sid) => {
              const p = byId[sid];
              const n = tally[sid] || 0;
              return (
                <div key={sid} className="flex items-center gap-2 text-xs">
                  <Avatar p={p} size={20} />
                  <span className="w-24 truncate text-left text-[#dbdee1] font-semibold">{p.name}</span>
                  <div className="flex-1 h-2.5 rounded-full bg-white/5 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-700"
                      style={{ width: `${(n / maxVotes) * 100}%`, background: sid === r.impostorSid ? '#e0445a' : '#5865f2' }}
                    />
                  </div>
                  <span className="w-6 text-right tabular-nums text-[#b5bac1]">{n}</span>
                </div>
              );
            })}
        </div>
        <div className="text-[11px] text-[#949ba4]">Próxima rodada em {Math.ceil(leftMs / 1000)}s</div>
      </div>
    );
  }
  return null;
};
