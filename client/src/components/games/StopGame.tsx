// Stop / Adedonha: uma letra, várias categorias, quem preencher tudo pede STOP
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, SkipForward, ThumbsDown, TriangleAlert } from 'lucide-react';
import { gameSfx, normGuess } from '../../lib/games';
import { Avatar, BigButton, Chip } from './gameUi';
import type { GameViewProps } from './types';

const ABC = 'ABCDEFGIJLMNOPRSTUV';

const LetterBadge: React.FC<{ letter: string; size?: number; spinning?: boolean }> = ({ letter, size = 64, spinning }) => (
  <div
    className={`rounded-2xl grid place-items-center font-black text-white shrink-0 ${spinning ? '' : 'wg-pop'}`}
    style={{
      width: size,
      height: size,
      fontSize: size * 0.56,
      background: 'linear-gradient(135deg, #16a34a, #84cc16)',
      boxShadow: 'inset 0 -5px 0 rgba(0,0,0,.18), 0 10px 26px rgba(22,163,74,.45)',
    }}
  >
    {letter}
  </div>
);

export const StopGame: React.FC<GameViewProps> = ({ st, selfSid, act, isHost, isPlayer, leftMs }) => {
  const d = st.pub;
  const cats: string[] = d?.cats || [];
  const letter: string = d?.letter || '?';
  const [values, setValues] = useState<string[]>(() => cats.map((_, i) => st.me?.answers?.[i] || ''));
  const sendTimer = useRef<number | null>(null);
  const roundRef = useRef(st.round);
  const [spinLetter, setSpinLetter] = useState(letter);

  // rodada nova: campos limpos
  useEffect(() => {
    if (roundRef.current === st.round) return;
    roundRef.current = st.round;
    setValues(cats.map(() => ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.round]);

  // sorteio da letra (só animação; a letra já veio do servidor)
  useEffect(() => {
    if (st.phase !== 'countdown') return;
    gameSfx.play('whoosh');
    const iv = window.setInterval(() => setSpinLetter(ABC[Math.floor(Math.random() * ABC.length)]), 70);
    const t = window.setTimeout(() => {
      window.clearInterval(iv);
      setSpinLetter(letter);
      gameSfx.play('pop');
    }, Math.max(300, leftMs - 1100));
    return () => {
      window.clearInterval(iv);
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.phase, st.round, letter]);

  const prevPhase = useRef(st.phase);
  useEffect(() => {
    if (prevPhase.current === st.phase) return;
    prevPhase.current = st.phase;
    if (st.phase === 'stopping') gameSfx.play('alarm');
    if (st.phase === 'roundscore') gameSfx.play('good');
  }, [st.phase]);

  const push = (vals: string[], now = false) => {
    if (sendTimer.current) window.clearTimeout(sendTimer.current);
    const go = () => act('answers', { values: vals });
    if (now) go();
    else sendTimer.current = window.setTimeout(go, 450);
  };
  useEffect(
    () => () => {
      if (sendTimer.current) window.clearTimeout(sendTimer.current);
    },
    [],
  );

  const startsOk = (v: string) => {
    const n = normGuess(v);
    return n.length >= 2 && n[0] === normGuess(letter);
  };
  const allFilled = values.length === cats.length && values.every((v) => v.trim());
  const writing = st.phase === 'writing' || st.phase === 'stopping';
  const playersById = useMemo(() => Object.fromEntries(st.players.map((p) => [p.sid, p])), [st.players]);

  if (st.phase === 'countdown') {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-8">
        <div className="text-xs font-bold uppercase tracking-[.3em] text-[#b5bac1]">
          Rodada {st.round} de {st.totalRounds} • sorteando a letra
        </div>
        <LetterBadge letter={spinLetter} size={110} spinning={spinLetter !== letter} />
        <div className="flex flex-wrap justify-center gap-1.5 max-w-md">
          {cats.map((c) => (
            <span key={c} className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-[#dbdee1]">
              {c}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (writing) {
    return (
      <div className="flex flex-col gap-4 w-full max-w-[760px] mx-auto relative">
        <div className="flex items-center gap-4">
          <LetterBadge letter={letter} />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-black text-white">
              Tudo com <span className="text-[#a3e635]">{letter}</span>
            </div>
            <div className="text-[11px] text-[#949ba4]">
              Rodada {st.round} de {st.totalRounds}. Preencheu tudo? Aperte STOP.
            </div>
            <div className="flex flex-wrap gap-1.5 mt-1.5">
              {st.players
                .filter((p) => p.sid !== selfSid)
                .map((p) => {
                  const f = d.filled?.[p.sid] || 0;
                  return (
                    <span key={p.sid} className="flex items-center gap-1.5 text-[10px] px-1.5 py-0.5 rounded-full bg-black/30 text-[#b5bac1]">
                      <Avatar p={p} size={14} />
                      {p.name.split(' ')[0]}
                      <span className="w-10 h-1 rounded-full bg-white/10 overflow-hidden">
                        <span className="block h-full bg-[#84cc16] transition-all" style={{ width: `${(f / Math.max(1, cats.length)) * 100}%` }} />
                      </span>
                    </span>
                  );
                })}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-1 @lg:grid-cols-2 gap-2.5">
          {cats.map((c, i) => {
            const v = values[i] || '';
            const okv = v.trim() && startsOk(v);
            const bad = v.trim() && !startsOk(v);
            return (
              <label key={c} className="flex flex-col gap-1 rounded-2xl bg-black/25 border border-white/10 focus-within:border-[#84cc16]/70 px-3 py-2 transition-colors">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#949ba4] flex items-center justify-between">
                  {c}
                  {okv ? <Check className="w-3.5 h-3.5 text-[#84cc16]" /> : bad ? <TriangleAlert className="w-3.5 h-3.5 text-[#f0b232]" /> : null}
                </span>
                <input
                  value={v}
                  disabled={!isPlayer && st.players.length >= st.max}
                  maxLength={40}
                  autoFocus={i === 0}
                  onChange={(e) => {
                    const next = [...values];
                    while (next.length < cats.length) next.push('');
                    next[i] = e.target.value;
                    setValues(next);
                    push(next);
                  }}
                  onBlur={() => push(values, true)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const inputs = (e.currentTarget.closest('.grid') as HTMLElement | null)?.querySelectorAll('input');
                      const nextInput = inputs?.[i + 1] as HTMLInputElement | undefined;
                      if (nextInput) nextInput.focus();
                    }
                  }}
                  placeholder={`${letter}…`}
                  className="bg-transparent outline-none text-sm font-semibold text-white placeholder:text-[#4e5058]"
                />
              </label>
            );
          })}
        </div>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            disabled={!allFilled || st.phase !== 'writing'}
            onClick={() => act('stop', { values })}
            className={`relative w-24 h-24 grid place-items-center font-black text-white text-xl tracking-wide transition-all ${
              allFilled && st.phase === 'writing' ? 'cursor-pointer hover:scale-105 active:scale-95' : 'opacity-35 cursor-not-allowed'
            }`}
            style={{
              clipPath: 'polygon(30% 0, 70% 0, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0 70%, 0 30%)',
              background: 'linear-gradient(160deg, #ff4d4f, #c81e1e)',
            }}
            title={allFilled ? 'Todo mundo para!' : 'Preencha todas as categorias'}
          >
            STOP
          </button>
          {isHost && st.phase === 'writing' && (
            <button type="button" onClick={() => act('skip')} className="text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer">
              <SkipForward className="w-3.5 h-3.5" /> Encerrar a escrita
            </button>
          )}
        </div>
        {st.phase === 'stopping' && (
          <div className="absolute inset-x-0 top-0 z-10 flex justify-center pointer-events-none">
            <div className="wg-pop px-5 py-3 rounded-2xl bg-[#c81e1e] text-white font-black shadow-2xl text-center">
              {d.stoppedBy?.name || 'Alguém'} gritou STOP!
              <div className="text-xs font-semibold opacity-90">Termine em {Math.ceil(leftMs / 1000)}s</div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // conferência e pontos
  const rv = d.review;
  if (!rv) return null;
  const sids = Object.keys(rv.answers);
  const myVotes: string[] = st.me?.myVotes || [];
  const results = d.results;
  return (
    <div className="flex flex-col gap-3 w-full">
      <div className="flex items-center gap-3 flex-wrap">
        <LetterBadge letter={letter} size={42} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-black text-white">{results ? `Pontos da rodada ${st.round}` : 'Conferência'}</div>
          <div className="text-[11px] text-[#949ba4]">
            {results
              ? `Próxima rodada em ${Math.ceil(leftMs / 1000)}s`
              : 'Toque no 👎 para contestar uma resposta inventada. A maioria decide. Única vale 10, repetida 5.'}
          </div>
        </div>
        {!results && (
          <div className="flex items-center gap-2">
            <Chip active={rv.ready.includes(selfSid)} onClick={() => act('ready')}>
              {rv.ready.includes(selfSid) ? 'Pronto ✓' : 'Estou pronto'}
            </Chip>
            <span className="text-[11px] text-[#949ba4]">
              {rv.ready.length}/{st.players.length}
            </span>
            {isHost && (
              <button type="button" onClick={() => act('skip')} className="text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer">
                <SkipForward className="w-3.5 h-3.5" /> Pontuar
              </button>
            )}
          </div>
        )}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-white/10">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-black/30">
              <th className="text-left px-2.5 py-2 text-[10px] uppercase tracking-wider text-[#949ba4] font-bold sticky left-0 bg-[#1b1c21]">Categoria</th>
              {sids.map((sid) => (
                <th key={sid} className="px-2.5 py-2 text-left font-bold text-[#dbdee1] whitespace-nowrap">
                  <span className="flex items-center gap-1.5">
                    {playersById[sid] && <Avatar p={playersById[sid]} size={18} />}
                    {(playersById[sid]?.name || 'Saiu').split(' ')[0]}
                    {sid === selfSid && <span className="text-[#949ba4] font-semibold">(você)</span>}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cats.map((c, ci) => (
              <tr key={c} className="border-t border-white/5">
                <td className="px-2.5 py-2 text-[#b5bac1] font-semibold whitespace-nowrap sticky left-0 bg-[#1b1c21]">{c}</td>
                {sids.map((sid) => {
                  const v = rv.answers[sid][ci];
                  const key = `${sid}|${ci}`;
                  const auto = rv.auto[sid][ci];
                  const contested = rv.contested[key];
                  const votes = rv.votes[key] || 0;
                  const pts = results?.[sid]?.points?.[ci];
                  return (
                    <td key={sid} className="px-2.5 py-1.5 align-middle">
                      <div className="flex items-center gap-1.5 min-w-[110px]">
                        <span
                          className={`font-semibold ${!v ? 'text-[#4e5058]' : !auto ? 'text-[#6d6f78] line-through' : contested ? 'text-[#f23f42] line-through' : 'text-white'}`}
                          title={!v ? 'Em branco' : !auto ? `Não começa com ${letter}` : contested ? 'Contestada pela maioria' : undefined}
                        >
                          {v || '—'}
                        </span>
                        {results ? (
                          <span
                            className={`ml-auto text-[10px] font-black px-1.5 py-0.5 rounded-md tabular-nums ${
                              pts === 10 ? 'bg-[#23a55a]/25 text-[#57f287]' : pts === 5 ? 'bg-[#f0b232]/20 text-[#f0b232]' : 'bg-white/5 text-[#6d6f78]'
                            }`}
                          >
                            {pts ?? 0}
                          </span>
                        ) : (
                          v &&
                          auto &&
                          sid !== selfSid && (
                            <button
                              type="button"
                              onClick={() => act('vote', { target: sid, ci })}
                              className={`ml-auto flex items-center gap-0.5 px-1.5 py-0.5 rounded-md cursor-pointer ${
                                myVotes.includes(key) ? 'bg-[#f23f42]/30 text-[#ff8a8c]' : 'bg-white/5 text-[#949ba4] hover:text-white'
                              }`}
                              title="Contestar (inventada ou não vale)"
                            >
                              <ThumbsDown className="w-3 h-3" />
                              {votes > 0 && <span className="text-[10px] font-bold">{votes}</span>}
                            </button>
                          )
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
            {results && (
              <tr className="border-t border-white/10 bg-black/25">
                <td className="px-2.5 py-2 text-[10px] uppercase tracking-wider text-[#949ba4] font-bold sticky left-0 bg-[#1b1c21]">Total</td>
                {sids.map((sid) => (
                  <td key={sid} className="px-2.5 py-2 font-black text-white tabular-nums">
                    +{results[sid]?.total || 0}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!results && !isPlayer && <div className="text-[11px] text-[#949ba4]">Você está assistindo esta rodada.</div>}
      {results && isHost && (
        <div className="flex justify-center">
          <BigButton tone="ghost" onClick={() => act('skip')}>
            Próxima rodada agora
          </BigButton>
        </div>
      )}
    </div>
  );
};

/** opções do Stop no lobby: escolher categorias */
export const StopLobbyExtra: React.FC<{ selected: string[]; all: string[]; canEdit: boolean; onChange: (cats: string[]) => void }> = ({ selected, all, canEdit, onChange }) => {
  const [custom, setCustom] = useState('');
  const pool = [...new Set([...all, ...selected])];
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] text-[#949ba4]">Categorias ({selected.length}/10, mínimo 3)</div>
      <div className="flex flex-wrap gap-1.5">
        {pool.map((c) => {
          const on = selected.includes(c);
          return (
            <Chip
              key={c}
              active={on}
              disabled={!canEdit}
              onClick={() => onChange(on ? selected.filter((x) => x !== c) : selected.length >= 10 ? selected : [...selected, c])}
            >
              {c}
            </Chip>
          );
        })}
      </div>
      {canEdit && (
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            const v = custom.trim().slice(0, 28);
            if (v && !selected.includes(v) && selected.length < 10) onChange([...selected, v]);
            setCustom('');
          }}
        >
          <input
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="Outra categoria…"
            maxLength={28}
            className="flex-1 rounded-lg bg-black/30 border border-white/10 focus:border-white/30 outline-none px-2.5 py-1 text-xs text-[#dbdee1]"
          />
          <BigButton type="submit" tone="ghost" className="!px-3 !py-1 text-xs">
            Adicionar
          </BigButton>
        </form>
      )}
    </div>
  );
};
