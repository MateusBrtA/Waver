// Quiz relâmpago: quatro opções, responder rápido vale mais
import React, { useEffect, useRef } from 'react';
import { Check, SkipForward, X } from 'lucide-react';
import { gameSfx } from '../../lib/games';
import type { GameViewProps } from './types';

const COLORS = [
  { bg: '#6d4aff', ring: '#a594ff' },
  { bg: '#ff6a3d', ring: '#ffab8f' },
  { bg: '#12a37a', ring: '#7fe0c1' },
  { bg: '#1497d4', ring: '#8ad3f5' },
];
const LETTERS = ['A', 'B', 'C', 'D'];

export const QuizGame: React.FC<GameViewProps> = ({ st, selfSid, act, isHost, leftMs }) => {
  const d = st.pub;
  const q = d?.question;
  const reveal = d?.reveal;
  const myChoice: number | null = st.me?.myChoice ?? null;
  const shownChoice = reveal ? (reveal.choices?.[selfSid] ?? null) : myChoice;
  const prevPhase = useRef(st.phase);
  useEffect(() => {
    if (st.phase === prevPhase.current) return;
    prevPhase.current = st.phase;
    if (st.phase === 'question') gameSfx.play('whoosh');
    if (st.phase === 'reveal' && reveal) {
      const mine = reveal.choices?.[selfSid];
      if (mine === undefined) return;
      gameSfx.play(mine === reveal.correct ? 'good' : 'bad');
    }
  }, [st.phase, reveal, selfSid]);

  if (st.phase === 'countdown') {
    const n = Math.max(1, Math.ceil(leftMs / 1000));
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-10">
        <div className="text-sm font-bold uppercase tracking-[.3em] text-[#b5bac1]">Prepare-se</div>
        <div key={n} className="text-7xl font-black text-white wg-pop" style={{ textShadow: '0 0 30px rgba(124,92,255,.7)' }}>
          {n}
        </div>
        <div className="text-xs text-[#949ba4]">{st.totalRounds} perguntas • {st.options.seconds}s cada</div>
      </div>
    );
  }
  if (!q) return null;
  const answered = d.answered?.length || 0;
  const total = st.players.length;
  const gain = reveal?.gains?.[selfSid];
  return (
    <div className="flex flex-col gap-4 w-full max-w-[680px] mx-auto">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold text-[#b5bac1]">
          Pergunta {st.round} de {st.totalRounds}
        </span>
        <span className="px-2 py-0.5 rounded-full bg-white/10 text-[#dbdee1] font-semibold">{q.cat}</span>
      </div>
      <div
        key={st.round}
        className="wg-pop rounded-3xl px-5 py-6 text-center text-lg @xl:text-xl font-extrabold text-white shadow-xl border border-white/10"
        style={{ background: 'linear-gradient(135deg, rgba(124,92,255,.35), rgba(76,201,240,.18))' }}
      >
        {q.q}
      </div>
      <div className="grid grid-cols-1 @lg:grid-cols-2 gap-2.5">
        {q.options.map((opt: string, i: number) => {
          const c = COLORS[i % COLORS.length];
          const isMine = shownChoice === i;
          const isRight = reveal && reveal.correct === i;
          const dim = (reveal && !isRight && !isMine) || (!reveal && shownChoice !== null && !isMine);
          const count = reveal?.counts?.[i] || 0;
          return (
            <button
              key={i}
              type="button"
              disabled={st.phase !== 'question' || myChoice !== null}
              onClick={() => act('answer', { choice: i })}
              className={`relative overflow-hidden flex items-center gap-3 text-left px-3.5 py-3 rounded-2xl font-bold text-white transition-all ${
                st.phase === 'question' && myChoice === null ? 'cursor-pointer hover:-translate-y-0.5 hover:brightness-110 active:scale-[.98]' : 'cursor-default'
              } ${dim ? 'opacity-35' : ''}`}
              style={{
                background: c.bg,
                boxShadow: isRight ? '0 0 0 3px #ffffff, 0 0 24px rgba(35,165,90,.7)' : isMine ? `0 0 0 3px ${c.ring}` : 'inset 0 -4px 0 rgba(0,0,0,.2)',
              }}
            >
              {reveal && (
                <div className="absolute inset-y-0 left-0 bg-black/20 transition-all duration-700" style={{ width: `${total ? (count / total) * 100 : 0}%` }} />
              )}
              <span className="relative w-8 h-8 rounded-xl bg-black/25 grid place-items-center text-sm font-black shrink-0">{LETTERS[i]}</span>
              <span className="relative flex-1 text-sm @xl:text-base leading-snug">{opt}</span>
              {reveal && (
                <span className="relative flex items-center gap-1.5 text-xs font-black">
                  {count > 0 && <span className="tabular-nums">{count}</span>}
                  {isRight ? <Check className="w-5 h-5" /> : isMine ? <X className="w-5 h-5" /> : null}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <div className="min-h-[40px] flex items-center justify-center gap-3 text-sm">
        {st.phase === 'question' ? (
          myChoice !== null ? (
            <span className="text-[#b5bac1] font-semibold">
              Resposta enviada! Esperando os outros ({answered}/{total})
            </span>
          ) : (
            <span className="text-[#949ba4]">
              {answered}/{total} já responderam
            </span>
          )
        ) : reveal ? (
          <span className="wg-pop font-black text-base">
            {gain ? (
              <span className="text-[#23a55a]">Certo! +{gain}</span>
            ) : reveal.choices?.[selfSid] !== undefined ? (
              <span className="text-[#f23f42]">Não foi dessa vez</span>
            ) : (
              <span className="text-[#949ba4]">Sem resposta</span>
            )}
          </span>
        ) : null}
        {isHost && (
          <button
            type="button"
            onClick={() => act('skip')}
            className="text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer"
            title={st.phase === 'question' ? 'Revelar agora' : 'Próxima pergunta'}
          >
            <SkipForward className="w-3.5 h-3.5" /> {st.phase === 'question' ? 'Revelar' : 'Próxima'}
          </button>
        )}
      </div>
    </div>
  );
};

export const QuizLobbyExtra: React.FC<{ text: string; onChange: (t: string) => void; canEdit: boolean; count: number }> = ({ text, onChange, canEdit, count }) =>
  canEdit ? (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] text-[#949ba4]">
        Perguntas do grupo, uma por linha: <span className="text-[#dbdee1]">pergunta | certa | errada | errada | errada</span> (só você vê)
      </div>
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        rows={4}
        placeholder={'Qual é a comida favorita do Beto? | Lasanha | Sushi | Pizza | Salada'}
        className="w-full rounded-xl bg-black/30 border border-white/10 focus:border-white/30 outline-none p-2.5 text-xs text-[#dbdee1] resize-y"
      />
    </div>
  ) : count > 0 ? (
    <div className="text-xs text-[#b5bac1]">{count} pergunta(s) do grupo preparadas.</div>
  ) : null;
