// Peças visuais comuns dos jogos da call: avatar, anel de tempo, placar, confete e ícones.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Brush, CircleDot, Crown, Dices, Grid3x3, Hand, VenetianMask, Zap } from 'lucide-react';
import { gameSfx, GAME_INFO, type GamePlayer, type GameType } from '../../lib/games';

export const GAME_STYLES = `
@keyframes wg-pop { 0% { transform: scale(.6); opacity: 0 } 70% { transform: scale(1.06); opacity: 1 } 100% { transform: scale(1) } }
@keyframes wg-rise { 0% { transform: translateY(6px); opacity: 0 } 15% { opacity: 1 } 100% { transform: translateY(-26px); opacity: 0 } }
@keyframes wg-shake { 0%,100% { transform: rotate(0) } 20% { transform: rotate(-14deg) translateY(-4px) } 40% { transform: rotate(12deg) } 60% { transform: rotate(-8deg) translateY(-2px) } 80% { transform: rotate(6deg) } }
@keyframes wg-drop { from { transform: translateY(var(--wg-from, -300%)) } to { transform: translateY(0) } }
@keyframes wg-ring { 0%,100% { box-shadow: 0 0 0 0 rgba(255,255,255,.55) } 50% { box-shadow: 0 0 0 6px rgba(255,255,255,0) } }
@keyframes wg-flip { 0% { transform: rotateY(180deg) } 100% { transform: rotateY(0) } }
@keyframes wg-dash { from { stroke-dashoffset: var(--wg-len, 120) } to { stroke-dashoffset: 0 } }
@keyframes wg-glow { 0%,100% { opacity: .55 } 50% { opacity: 1 } }
@keyframes wg-slide { from { transform: translateY(8px); opacity: 0 } to { transform: translateY(0); opacity: 1 } }
@keyframes wg-wiggle { 0%,100% { transform: rotate(-4deg) } 50% { transform: rotate(4deg) } }
.wg-pop { animation: wg-pop .32s cubic-bezier(.2,.9,.3,1.3) both }
.wg-slide { animation: wg-slide .28s ease-out both }
.wg-shake { animation: wg-shake .7s ease-in-out }
.wg-wiggle { animation: wg-wiggle 1.2s ease-in-out infinite }
.wg-glow { animation: wg-glow 1.4s ease-in-out infinite }
.wg-ring { animation: wg-ring 1.2s ease-out infinite }
.wg-grain { background-image: radial-gradient(rgba(255,255,255,.035) 1px, transparent 1px); background-size: 14px 14px }
`;

const ICONS: Record<GameType, React.ComponentType<{ className?: string; size?: number }>> = {
  draw: Brush,
  quiz: Zap,
  impostor: VenetianMask,
  stop: Hand,
  ttt: Grid3x3,
  c4: CircleDot,
  dice: Dices,
};

export const GameTile: React.FC<{ type: GameType; size?: number; className?: string }> = ({ type, size = 40, className = '' }) => {
  const Icon = ICONS[type];
  const info = GAME_INFO[type];
  return (
    <div
      className={`relative grid place-items-center rounded-2xl shadow-lg shrink-0 ${className}`}
      style={{ width: size, height: size, background: `linear-gradient(135deg, ${info.from}, ${info.to})` }}
    >
      <div className="absolute inset-0 rounded-2xl" style={{ background: 'radial-gradient(circle at 30% 20%, rgba(255,255,255,.45), transparent 55%)' }} />
      <Icon size={Math.round(size * 0.5)} className="relative text-white drop-shadow" />
    </div>
  );
};

export const Avatar: React.FC<{ p: Pick<GamePlayer, 'name' | 'color' | 'avatarUrl'>; size?: number; ring?: string }> = ({ p, size = 28, ring }) => (
  <div
    className="rounded-full grid place-items-center text-white font-bold shrink-0 overflow-hidden"
    style={{ width: size, height: size, background: p.color || '#5865f2', fontSize: size * 0.42, boxShadow: ring ? `0 0 0 2px ${ring}` : undefined }}
  >
    {p.avatarUrl ? <img src={p.avatarUrl} alt="" className="w-full h-full object-cover" draggable={false} /> : (p.name || '?').slice(0, 1).toUpperCase()}
  </div>
);

/** anel do tempo: verde, amarelo e vermelho no fim; bipa nos últimos 5 s */
export const TimerRing: React.FC<{ leftMs: number; totalMs: number; size?: number; tick?: boolean }> = ({ leftMs, totalMs, size = 46, tick = true }) => {
  const secs = Math.ceil(leftMs / 1000);
  const frac = totalMs > 0 ? Math.max(0, Math.min(1, leftMs / totalMs)) : 0;
  const color = frac > 0.5 ? '#23a55a' : frac > 0.25 ? '#f0b232' : '#f23f42';
  const r = size / 2 - 4;
  const len = 2 * Math.PI * r;
  const lastTick = useRef(0);
  useEffect(() => {
    if (!tick || secs <= 0 || secs > 5 || lastTick.current === secs) return;
    lastTick.current = secs;
    gameSfx.play('tick');
  }, [secs, tick]);
  return (
    <div className={`relative shrink-0 ${secs <= 5 && secs > 0 ? 'wg-pop' : ''}`} style={{ width: size, height: size }} key={secs <= 5 ? secs : 'n'}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} stroke="rgba(255,255,255,.1)" strokeWidth={4} fill="none" />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={4}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={len}
          strokeDashoffset={len * (1 - frac)}
          style={{ transition: 'stroke-dashoffset .25s linear, stroke .3s' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center font-black tabular-nums" style={{ color, fontSize: size * 0.34 }}>
        {secs}
      </div>
    </div>
  );
};

/** número que sobe até o valor novo e mostra "+N" */
const ScoreNum: React.FC<{ value: number }> = ({ value }) => {
  const [shown, setShown] = useState(value);
  const [delta, setDelta] = useState<{ n: number; k: number } | null>(null);
  const prev = useRef(value);
  useEffect(() => {
    const from = prev.current;
    prev.current = value;
    if (value === from) return;
    if (value > from) setDelta({ n: value - from, k: Date.now() });
    const start = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / 600);
      setShown(Math.round(from + (value - from) * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <span className="relative tabular-nums font-black text-white">
      {shown}
      {delta && (
        <span key={delta.k} className="absolute -top-1 right-0 text-[11px] font-black text-[#23a55a] pointer-events-none" style={{ animation: 'wg-rise 1.4s ease-out both' }}>
          +{delta.n}
        </span>
      )}
    </span>
  );
};

export const Scoreboard: React.FC<{
  players: GamePlayer[];
  hostSid: string;
  selfSid: string;
  badge?: (p: GamePlayer) => React.ReactNode;
  title?: string;
}> = ({ players, hostSid, selfSid, badge, title = 'Placar' }) => {
  const ranked = useMemo(() => [...players].sort((a, b) => b.score - a.score), [players]);
  const top = ranked[0]?.score || 0;
  return (
    <div className="flex flex-col gap-1.5 min-w-0">
      <div className="text-[10px] font-bold uppercase tracking-wider text-[#949ba4] px-1">{title}</div>
      {ranked.map((p, i) => (
        <div
          key={p.sid}
          className={`flex items-center gap-2 px-2 py-1.5 rounded-xl border transition-colors ${
            p.sid === selfSid ? 'bg-white/[.07] border-white/15' : 'bg-black/20 border-transparent'
          }`}
        >
          <span className={`w-4 text-[11px] font-black tabular-nums ${i === 0 ? 'text-[#f0b232]' : i === 1 ? 'text-[#c0c7d0]' : i === 2 ? 'text-[#d08a52]' : 'text-[#6d6f78]'}`}>{i + 1}</span>
          <Avatar p={p} size={24} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-xs font-semibold text-[#dbdee1] truncate">
              <span className="truncate">{p.name}</span>
              {p.sid === hostSid && <span title="Abriu o jogo" className="text-[9px] px-1 rounded bg-white/10 text-[#b5bac1] font-bold">DONO</span>}
            </div>
            {badge && <div className="text-[10px] text-[#949ba4] truncate">{badge(p)}</div>}
          </div>
          {top > 0 && p.score === top && <Crown className="w-3.5 h-3.5 text-[#f0b232] shrink-0" />}
          <span className="text-sm">
            <ScoreNum value={p.score} />
          </span>
        </div>
      ))}
      {!ranked.length && <div className="text-xs text-[#949ba4] px-1">Ninguém no jogo ainda.</div>}
    </div>
  );
};

/** confete em canvas por cima do painel */
export const Confetti: React.FC<{ fire: number }> = ({ fire }) => {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!fire) return;
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const w = (cv.width = cv.offsetWidth * devicePixelRatio);
    const h = (cv.height = cv.offsetHeight * devicePixelRatio);
    const colors = ['#ff7a59', '#ffb347', '#7c5cff', '#4cc9f0', '#23a55a', '#f0b232', '#ec4899'];
    const parts = Array.from({ length: 140 }, () => ({
      x: w / 2 + (Math.random() - 0.5) * w * 0.3,
      y: h * 0.35,
      vx: (Math.random() - 0.5) * 16 * devicePixelRatio,
      vy: (-Math.random() * 14 - 6) * devicePixelRatio,
      r: (Math.random() * 5 + 3) * devicePixelRatio,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      c: colors[Math.floor(Math.random() * colors.length)],
    }));
    let raf = 0;
    const start = performance.now();
    const step = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      for (const p of parts) {
        p.vy += 0.45 * devicePixelRatio;
        p.vx *= 0.99;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.r, -p.r / 2, p.r * 2, p.r);
        ctx.restore();
      }
      if (t - start < 3200) raf = requestAnimationFrame(step);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [fire]);
  return <canvas ref={ref} className="absolute inset-0 w-full h-full pointer-events-none z-30" />;
};

export const Podium: React.FC<{ players: GamePlayer[] }> = ({ players }) => {
  const ranked = [...players].sort((a, b) => b.score - a.score).slice(0, 3);
  const order = [ranked[1], ranked[0], ranked[2]].filter(Boolean) as GamePlayer[];
  const heights: Record<number, number> = { 0: 92, 1: 64, 2: 44 };
  const medal = ['#f0b232', '#c0c7d0', '#d08a52'];
  return (
    <div className="flex items-end justify-center gap-3 pt-6">
      {order.map((p) => {
        const rank = ranked.indexOf(p);
        return (
          <div key={p.sid} className="flex flex-col items-center gap-1.5 wg-pop" style={{ animationDelay: `${(2 - rank) * 0.18}s` }}>
            {rank === 0 && <Crown className="w-6 h-6 text-[#f0b232] wg-wiggle" />}
            <Avatar p={p} size={rank === 0 ? 52 : 42} ring={medal[rank]} />
            <div className="text-xs font-bold text-white max-w-[96px] truncate">{p.name}</div>
            <div
              className="w-24 rounded-t-xl grid place-items-start justify-center pt-2 font-black text-lg text-black/70"
              style={{ height: heights[rank], background: `linear-gradient(180deg, ${medal[rank]}, ${medal[rank]}99)` }}
            >
              {rank + 1}º
            </div>
            <div className="text-[11px] font-bold text-[#dbdee1] tabular-nums">{p.score} pts</div>
          </div>
        );
      })}
    </div>
  );
};

export const Chip: React.FC<{ active?: boolean; onClick?: () => void; disabled?: boolean; children: React.ReactNode }> = ({ active, onClick, disabled, children }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors ${
      active ? 'bg-white text-[#111214] border-white' : 'bg-black/25 text-[#dbdee1] border-white/10 hover:border-white/30'
    } ${disabled ? 'opacity-60 cursor-default' : 'cursor-pointer'}`}
  >
    {children}
  </button>
);

export const BigButton: React.FC<{
  onClick?: () => void;
  disabled?: boolean;
  tone?: 'primary' | 'danger' | 'ghost' | 'success';
  children: React.ReactNode;
  className?: string;
  type?: 'button' | 'submit';
}> = ({ onClick, disabled, tone = 'primary', children, className = '', type = 'button' }) => {
  const tones = {
    primary: 'bg-[#5865f2] hover:bg-[#4752c4] text-white',
    success: 'bg-[#23a55a] hover:bg-[#1a8a4a] text-white',
    danger: 'bg-[#f23f42] hover:bg-[#d12f33] text-white',
    ghost: 'bg-white/[.06] hover:bg-white/[.12] text-[#dbdee1] border border-white/10',
  };
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      className={`px-4 py-2 rounded-xl text-sm font-bold transition-all active:scale-[.97] ${tones[tone]} ${disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'} ${className}`}
    >
      {children}
    </button>
  );
};
