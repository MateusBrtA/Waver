// Jogo da velha e Quatro em linha (dois jogam, a call assiste)
import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { gameSfx, type GamePlayer } from '../../lib/games';
import { Avatar, BigButton } from './gameUi';
import type { GameViewProps } from './types';

const PlayerPill: React.FC<{ p?: GamePlayer; mark: React.ReactNode; active: boolean; wins: number; you: boolean }> = ({ p, mark, active, wins, you }) => (
  <div
    className={`flex items-center gap-2 px-3 py-2 rounded-2xl border transition-all min-w-0 ${
      active ? 'bg-white/[.09] border-white/30 scale-[1.03] shadow-lg' : 'bg-black/20 border-white/5 opacity-80'
    }`}
  >
    <div className="w-7 h-7 grid place-items-center shrink-0">{mark}</div>
    {p ? <Avatar p={p} size={26} /> : null}
    <div className="min-w-0">
      <div className="text-xs font-bold text-white truncate max-w-[110px]">
        {p?.name || '—'}
        {you && <span className="text-[#949ba4] font-semibold"> (você)</span>}
      </div>
      <div className="text-[10px] text-[#949ba4]">{wins} {wins === 1 ? 'vitória' : 'vitórias'}</div>
    </div>
  </div>
);

const XMark: React.FC<{ size?: number; animate?: boolean; faint?: boolean }> = ({ size = 60, animate, faint }) => (
  <svg viewBox="0 0 40 40" width={size} height={size} style={{ opacity: faint ? 0.18 : 1 }}>
    {[
      [9, 9, 31, 31],
      [31, 9, 9, 31],
    ].map(([x1, y1, x2, y2], i) => (
      <line
        key={i}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        stroke="#ff5d8f"
        strokeWidth={6}
        strokeLinecap="round"
        strokeDasharray={32}
        style={animate ? ({ ['--wg-len' as string]: 32, animation: `wg-dash .22s ${i * 0.12}s ease-out both` } as React.CSSProperties) : undefined}
      />
    ))}
  </svg>
);

const OMark: React.FC<{ size?: number; animate?: boolean; faint?: boolean }> = ({ size = 60, animate, faint }) => (
  <svg viewBox="0 0 40 40" width={size} height={size} style={{ opacity: faint ? 0.18 : 1 }}>
    <circle
      cx={20}
      cy={20}
      r={12}
      stroke="#4cc9f0"
      strokeWidth={6}
      fill="none"
      strokeLinecap="round"
      strokeDasharray={76}
      style={animate ? ({ ['--wg-len' as string]: 76, animation: 'wg-dash .32s ease-out both' } as React.CSSProperties) : undefined}
    />
  </svg>
);

function useResultSound(winner: string | null, mine: string | null, last: number | null) {
  const prevLast = useRef<number | null>(last);
  const prevWinner = useRef<string | null>(winner);
  useEffect(() => {
    if (last !== null && last !== prevLast.current) gameSfx.play('pop');
    prevLast.current = last;
  }, [last]);
  useEffect(() => {
    if (winner && winner !== prevWinner.current) {
      if (winner === 'draw') gameSfx.play('whoosh');
      else gameSfx.play(!mine || winner === mine ? 'win' : 'bad');
    }
    prevWinner.current = winner;
  }, [winner, mine]);
}

export const TicTacToe: React.FC<GameViewProps> = ({ st, selfSid, act, fireConfetti }) => {
  const d = st.pub;
  const mine: 'X' | 'O' | null = st.me?.mark || null;
  const pX = st.players.find((p) => p.sid === d.marks.X);
  const pO = st.players.find((p) => p.sid === d.marks.O);
  const myTurn = st.phase === 'playing' && mine === d.turn;
  const [hover, setHover] = useState<number | null>(null);
  useResultSound(d.winner, mine, d.last);
  useEffect(() => {
    if (d.winner && d.winner !== 'draw' && (!mine || d.winner === mine)) fireConfetti();
  }, [d.winner, mine, fireConfetti]);
  const center = (i: number) => [((i % 3) + 0.5) * 100, (Math.floor(i / 3) + 0.5) * 100];
  const winnerP = d.winner === 'X' ? pX : d.winner === 'O' ? pO : null;
  const turnP = d.turn === 'X' ? pX : pO;
  return (
    <div className="flex flex-col items-center gap-4 w-full">
      <div className="flex items-center gap-3 flex-wrap justify-center">
        <PlayerPill p={pX} mark={<XMark size={26} />} active={st.phase === 'playing' && d.turn === 'X'} wins={d.series.X} you={selfSid === d.marks.X} />
        <div className="text-[11px] font-bold text-[#949ba4] text-center">
          VS
          <div className="text-[10px] font-semibold">{d.series.draw} velha{d.series.draw === 1 ? '' : 's'}</div>
        </div>
        <PlayerPill p={pO} mark={<OMark size={26} />} active={st.phase === 'playing' && d.turn === 'O'} wins={d.series.O} you={selfSid === d.marks.O} />
      </div>
      <div className="relative w-full max-w-[330px] aspect-square">
        <div className="grid grid-cols-3 grid-rows-3 gap-2.5 w-full h-full">
          {d.board.map((cell: 'X' | 'O' | null, i: number) => {
            const can = myTurn && !cell;
            const inLine = d.line?.includes(i);
            return (
              <button
                key={i}
                type="button"
                disabled={!can}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover((h) => (h === i ? null : h))}
                onClick={() => act('move', { cell: i })}
                className={`min-h-0 min-w-0 overflow-hidden rounded-2xl grid place-items-center border transition-all ${
                  inLine ? 'bg-white/[.14] border-white/40' : 'bg-white/[.04] border-white/10'
                } ${can ? 'cursor-pointer hover:bg-white/[.09] hover:border-white/25' : 'cursor-default'}`}
              >
                {cell === 'X' ? (
                  <XMark animate={d.last === i} size={64} />
                ) : cell === 'O' ? (
                  <OMark animate={d.last === i} size={64} />
                ) : can && hover === i ? (
                  mine === 'X' ? (
                    <XMark faint size={64} />
                  ) : (
                    <OMark faint size={64} />
                  )
                ) : null}
              </button>
            );
          })}
        </div>
        {d.line && (
          <svg viewBox="0 0 300 300" className="absolute inset-0 w-full h-full pointer-events-none">
            <line
              x1={center(d.line[0])[0]}
              y1={center(d.line[0])[1]}
              x2={center(d.line[2])[0]}
              y2={center(d.line[2])[1]}
              stroke="white"
              strokeWidth={8}
              strokeLinecap="round"
              strokeDasharray={300}
              style={{ ['--wg-len' as string]: 300, animation: 'wg-dash .4s ease-out both', filter: 'drop-shadow(0 0 8px rgba(255,255,255,.6))' } as React.CSSProperties}
            />
          </svg>
        )}
      </div>
      <div className="min-h-[44px] flex flex-col items-center gap-2">
        {st.phase === 'playing' ? (
          <div className={`text-sm font-bold ${myTurn ? 'text-white' : 'text-[#b5bac1]'}`}>
            {myTurn ? 'Sua vez!' : mine ? `Vez de ${turnP?.name || '…'}` : `Vez de ${turnP?.name || '…'} — você está assistindo`}
          </div>
        ) : (
          <>
            <div className="text-base font-black text-white wg-pop">{winnerP ? `${winnerP.name} venceu!` : 'Deu velha! Empate.'}</div>
            {(mine || st.hostSid === selfSid) && (
              <BigButton onClick={() => act('rematch')}>
                <span className="flex items-center gap-1.5">
                  <RotateCcw className="w-4 h-4" /> Revanche
                </span>
              </BigButton>
            )}
          </>
        )}
      </div>
    </div>
  );
};

const Disc: React.FC<{ v: 'A' | 'B'; ghost?: boolean }> = ({ v, ghost }) => (
  <div
    className="w-full h-full rounded-full"
    style={{
      background: v === 'A' ? 'radial-gradient(circle at 35% 30%, #ffe08a, #ffb703 55%, #d98a00)' : 'radial-gradient(circle at 35% 30%, #ff9bb5, #ef476f 55%, #b8264c)',
      boxShadow: 'inset 0 -3px 0 rgba(0,0,0,.25)',
      opacity: ghost ? 0.4 : 1,
    }}
  />
);

export const FourInRow: React.FC<GameViewProps> = ({ st, selfSid, act, fireConfetti }) => {
  const d = st.pub;
  const mine: 'A' | 'B' | null = st.me?.disc || null;
  const pA = st.players.find((p) => p.sid === d.discs.A);
  const pB = st.players.find((p) => p.sid === d.discs.B);
  const myTurn = st.phase === 'playing' && mine === d.turn;
  const [hoverCol, setHoverCol] = useState<number | null>(null);
  useResultSound(d.winner, mine, d.last);
  useEffect(() => {
    if (d.winner && d.winner !== 'draw' && (!mine || d.winner === mine)) fireConfetti();
  }, [d.winner, mine, fireConfetti]);
  const cols: number = d.cols;
  const rows: number = d.rows;
  const colFull = (c: number) => Boolean(d.board[c]);
  const winnerP = d.winner === 'A' ? pA : d.winner === 'B' ? pB : null;
  const turnP = d.turn === 'A' ? pA : pB;
  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <div className="flex items-center gap-3 flex-wrap justify-center">
        <PlayerPill p={pA} mark={<div className="w-6 h-6"><Disc v="A" /></div>} active={st.phase === 'playing' && d.turn === 'A'} wins={d.series.A} you={selfSid === d.discs.A} />
        <div className="text-[11px] font-bold text-[#949ba4]">VS</div>
        <PlayerPill p={pB} mark={<div className="w-6 h-6"><Disc v="B" /></div>} active={st.phase === 'playing' && d.turn === 'B'} wins={d.series.B} you={selfSid === d.discs.B} />
      </div>
      <div className="w-full" style={{ maxWidth: 'min(440px, max(280px, calc(100vh - 420px)))' }}>
        {/* peça "no ar" sobre a coluna */}
        <div className="grid gap-1.5 px-2.5 mb-1" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
          {Array.from({ length: cols }, (_, c) => (
            <div key={c} className="aspect-square p-1">
              {myTurn && hoverCol === c && !colFull(c) && mine && <Disc v={mine} ghost />}
            </div>
          ))}
        </div>
        <div
          className="relative rounded-3xl p-2.5 shadow-2xl"
          style={{ background: 'linear-gradient(160deg, #2f3fbf, #1d2380 60%, #171b63)', boxShadow: 'inset 0 2px 0 rgba(255,255,255,.18), 0 18px 40px rgba(0,0,0,.45)' }}
          onMouseLeave={() => setHoverCol(null)}
        >
          <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
            {Array.from({ length: rows * cols }, (_, i) => {
              const c = i % cols;
              const r = Math.floor(i / cols);
              const v: 'A' | 'B' | null = d.board[i];
              const inLine = d.line?.includes(i);
              return (
                <button
                  key={i}
                  type="button"
                  disabled={!myTurn || colFull(c)}
                  onMouseEnter={() => setHoverCol(c)}
                  onClick={() => act('drop', { col: c })}
                  className={`aspect-square rounded-full p-[7%] ${myTurn && !colFull(c) ? 'cursor-pointer' : 'cursor-default'} ${
                    hoverCol === c && myTurn && !colFull(c) ? 'bg-[#0a0e33]' : 'bg-[#0d1240]'
                  }`}
                  style={{ boxShadow: 'inset 0 3px 6px rgba(0,0,0,.55)' }}
                >
                  {v && (
                    <div
                      className={`w-full h-full rounded-full ${inLine ? 'wg-ring' : ''}`}
                      style={d.last === i ? ({ ['--wg-from' as string]: `-${(r + 1) * 118}%`, animation: 'wg-drop .45s cubic-bezier(.35,1.45,.6,1) both' } as React.CSSProperties) : undefined}
                    >
                      <Disc v={v} />
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      </div>
      <div className="min-h-[44px] flex flex-col items-center gap-2">
        {st.phase === 'playing' ? (
          <div className={`text-sm font-bold ${myTurn ? 'text-white' : 'text-[#b5bac1]'}`}>
            {myTurn ? 'Sua vez: escolha uma coluna' : mine ? `Vez de ${turnP?.name || '…'}` : `Vez de ${turnP?.name || '…'} — você está assistindo`}
          </div>
        ) : (
          <>
            <div className="text-base font-black text-white wg-pop">{winnerP ? `${winnerP.name} alinhou quatro!` : 'Tabuleiro cheio: empate.'}</div>
            {(mine || st.hostSid === selfSid) && (
              <BigButton onClick={() => act('rematch')}>
                <span className="flex items-center gap-1.5">
                  <RotateCcw className="w-4 h-4" /> Revanche
                </span>
              </BigButton>
            )}
          </>
        )}
      </div>
    </div>
  );
};
