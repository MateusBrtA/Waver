// Dados e roleta: o servidor sorteia, todo mundo vê a mesma animação
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dices, RefreshCw, Users } from 'lucide-react';
import { gameSfx } from '../../lib/games';
import { BigButton, Chip } from './gameUi';
import type { GameViewProps } from './types';

const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const SHAPES: Record<number, string> = {
  4: 'polygon(50% 4%, 96% 92%, 4% 92%)',
  8: 'polygon(50% 2%, 98% 50%, 50% 98%, 2% 50%)',
  10: 'polygon(50% 2%, 96% 38%, 80% 96%, 20% 96%, 4% 38%)',
  12: 'polygon(50% 2%, 93% 25%, 93% 75%, 50% 98%, 7% 75%, 7% 25%)',
  20: 'polygon(50% 1%, 97% 27%, 97% 73%, 50% 99%, 3% 73%, 3% 27%)',
  100: 'circle(48% at 50% 50%)',
};

const Die: React.FC<{ value: number; sides: number; rolling: boolean; delay: number }> = ({ value, sides, rolling, delay }) => {
  if (sides === 6) {
    return (
      <div
        className={`w-16 h-16 rounded-2xl grid grid-cols-3 grid-rows-3 p-2.5 gap-0.5 shadow-xl ${rolling ? 'wg-shake' : 'wg-pop'}`}
        style={{ background: 'linear-gradient(145deg, #ffffff, #dfe4ee)', animationDelay: `${delay}s`, boxShadow: 'inset 0 -4px 0 rgba(0,0,0,.12), 0 10px 22px rgba(0,0,0,.35)' }}
      >
        {Array.from({ length: 9 }, (_, i) => (
          <div key={i} className="grid place-items-center">
            {PIPS[value]?.includes(i) && <div className="w-2.5 h-2.5 rounded-full bg-[#1f2330]" />}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className={`w-16 h-16 relative ${rolling ? 'wg-shake' : 'wg-pop'}`} style={{ animationDelay: `${delay}s` }}>
      <div className="absolute inset-0" style={{ clipPath: SHAPES[sides] || SHAPES[100], background: 'linear-gradient(145deg, #4cc9f0, #3a56d4)' }} />
      <div className="absolute inset-0 grid place-items-center text-white font-black text-lg drop-shadow tabular-nums">{value}</div>
    </div>
  );
};

const WHEEL_COLORS = ['#7c5cff', '#ff7a59', '#23a55a', '#f0b232', '#4cc9f0', '#ec4899', '#0ea5e9', '#a3e635'];

const Wheel: React.FC<{
  options: string[];
  spin: { id: string; index: number; options: string[] } | null;
  /** giro que já tinha acontecido quando o painel abriu: mostra parado, sem animar */
  skipId: string;
  onDone: (label: string) => void;
}> = ({ options, spin, skipId, onDone }) => {
  const list = spin?.options?.length ? spin.options : options;
  const n = Math.max(2, list.length);
  const slice = 360 / n;
  const [rot, setRot] = useState(() => (spin && spin.id === skipId ? 360 - (spin.index + 0.5) * slice : 0));
  const [animate, setAnimate] = useState(false);
  const seen = useRef(skipId);
  useEffect(() => {
    if (!spin || spin.id === seen.current) return;
    seen.current = spin.id;
    const target = (360 - (spin.index + 0.5) * slice + 360) % 360;
    setAnimate(true);
    setRot((cur) => cur + 360 * 5 + ((target - (cur % 360) + 360) % 360));
    // tique-taque que vai ficando mais lento
    const timers: number[] = [];
    let t = 0;
    for (let i = 0; i < 26; i++) {
      t += 40 + i * i * 0.45;
      if (t > 4200) break;
      timers.push(window.setTimeout(() => gameSfx.play('spin'), t));
    }
    timers.push(
      window.setTimeout(() => {
        gameSfx.play('win');
        onDone(spin.options[spin.index]);
      }, 4500),
    );
    return () => timers.forEach((x) => window.clearTimeout(x));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spin?.id]);
  const R = 140;
  const arc = (i: number) => {
    const a0 = ((i * slice - 90) * Math.PI) / 180;
    const a1 = (((i + 1) * slice - 90) * Math.PI) / 180;
    const large = slice > 180 ? 1 : 0;
    return `M ${R} ${R} L ${R + R * Math.cos(a0)} ${R + R * Math.sin(a0)} A ${R} ${R} 0 ${large} 1 ${R + R * Math.cos(a1)} ${R + R * Math.sin(a1)} Z`;
  };
  return (
    <div className="relative w-full max-w-[300px] aspect-square">
      <div className="absolute left-1/2 -top-1 -translate-x-1/2 z-10 drop-shadow-lg">
        <svg width="30" height="34" viewBox="0 0 30 34">
          <path d="M15 34 L2 6 Q15 -2 28 6 Z" fill="#ffffff" stroke="#111214" strokeWidth="2" />
        </svg>
      </div>
      <svg
        viewBox={`0 0 ${R * 2} ${R * 2}`}
        className="w-full h-full drop-shadow-2xl"
        style={{ transform: `rotate(${rot}deg)`, transition: animate ? 'transform 4.4s cubic-bezier(.12,.72,.08,1)' : 'none' }}
      >
        {list.map((label, i) => (
          <g key={i}>
            <path d={arc(i)} fill={WHEEL_COLORS[i % WHEEL_COLORS.length]} stroke="#111214" strokeWidth={2} />
            <text
              x={R}
              y={R}
              fill="white"
              fontWeight={800}
              fontSize={n > 10 ? 10 : n > 6 ? 12 : 14}
              textAnchor="end"
              dominantBaseline="middle"
              transform={`rotate(${(i + 0.5) * slice - 90} ${R} ${R}) translate(${R * 0.86} 0)`}
              style={{ paintOrder: 'stroke', stroke: 'rgba(0,0,0,.35)', strokeWidth: 3 }}
            >
              {label.length > 16 ? `${label.slice(0, 15)}…` : label}
            </text>
          </g>
        ))}
        <circle cx={R} cy={R} r={22} fill="#111214" stroke="white" strokeWidth={4} />
      </svg>
    </div>
  );
};

export const DiceWheel: React.FC<GameViewProps> = ({ st, act }) => {
  const d = st.pub;
  const [tab, setTab] = useState<'dice' | 'wheel'>('dice');
  const [count, setCount] = useState(2);
  const [sides, setSides] = useState(6);
  const [rolling, setRolling] = useState(false);
  const [flicker, setFlicker] = useState<number[] | null>(null);
  const [wheelText, setWheelText] = useState<string>((d.wheel || []).join('\n'));
  const [editing, setEditing] = useState(false);
  const [landed, setLanded] = useState<string | null>(null);
  // sorteio ainda animando: o histórico só mostra o resultado quando a roleta para (sem spoiler)
  const [pendingId, setPendingId] = useState('');
  const seenRoll = useRef(d.roll?.id || '');
  const seenSpin = useRef(d.spin?.id || '');
  // último giro que já terminou de animar aqui (trocar de aba não repete a animação)
  const [doneSpin, setDoneSpin] = useState(d.spin?.id || '');

  useEffect(() => {
    if (!editing) setWheelText((d.wheel || []).join('\n'));
  }, [d.wheel, editing]);

  // rolagem nova: chacoalha, números piscando, depois o resultado
  // (depende só do id: cada atualização do jogo traz um objeto novo e não pode cortar a animação)
  const rollId = d.roll?.id || '';
  useEffect(() => {
    const r = d.roll;
    if (!r || r.id === seenRoll.current) return;
    seenRoll.current = r.id;
    setTab('dice');
    setRolling(true);
    gameSfx.play('roll');
    const iv = window.setInterval(() => setFlicker(Array.from({ length: r.count }, () => 1 + Math.floor(Math.random() * r.sides))), 70);
    const t = window.setTimeout(() => {
      window.clearInterval(iv);
      setFlicker(null);
      setRolling(false);
      gameSfx.play('good');
    }, 720);
    return () => {
      window.clearInterval(iv);
      window.clearTimeout(t);
      setFlicker(null);
      setRolling(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rollId]);

  useEffect(() => {
    if (d.spin && d.spin.id !== seenSpin.current) {
      seenSpin.current = d.spin.id;
      setTab('wheel');
      setLanded(null);
      const id = d.spin.id;
      setPendingId(id);
      // segurança: se a roleta não chegar a avisar que parou, libera o histórico mesmo assim
      window.setTimeout(() => setPendingId((cur) => (cur === id ? '' : cur)), 5200);
    }
  }, [d.spin]);

  const roll = d.roll;
  const shown = useMemo(() => (flicker && roll ? flicker : roll?.values || []), [flicker, roll]);

  return (
    <div className="flex flex-col gap-4 w-full">
      <div className="flex items-center gap-1 p-1 rounded-xl bg-black/30 self-center">
        {(
          [
            ['dice', 'Dados'],
            ['wheel', 'Roleta'],
          ] as const
        ).map(([k, l]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${tab === k ? 'bg-white text-[#111214]' : 'text-[#b5bac1] hover:text-white'}`}
          >
            {l}
          </button>
        ))}
      </div>

      {tab === 'dice' ? (
        <div className="flex flex-col items-center gap-4">
          <div className="min-h-[120px] flex flex-col items-center justify-center gap-3">
            {roll ? (
              <>
                <div className="flex flex-wrap justify-center gap-3" key={roll.id}>
                  {shown.map((v: number, i: number) => (
                    <Die key={i} value={v} sides={roll.sides} rolling={rolling} delay={i * 0.05} />
                  ))}
                </div>
                {!rolling && (
                  <div className="text-sm text-[#dbdee1] wg-slide">
                    <span className="font-bold" style={{ color: roll.color }}>
                      {roll.name}
                    </span>{' '}
                    rolou {roll.count}d{roll.sides}
                    {roll.count > 1 && (
                      <>
                        {' '}
                        — total <span className="text-xl font-black text-white tabular-nums">{roll.total}</span>
                      </>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="text-sm text-[#949ba4] flex items-center gap-2">
                <Dices className="w-5 h-5" /> Ninguém rolou ainda.
              </div>
            )}
          </div>
          <div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-1.5 flex-wrap justify-center">
              <span className="text-[11px] text-[#949ba4] font-semibold mr-1">Quantos</span>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <Chip key={n} active={count === n} onClick={() => setCount(n)}>
                  {n}
                </Chip>
              ))}
            </div>
            <div className="flex items-center gap-1.5 flex-wrap justify-center">
              <span className="text-[11px] text-[#949ba4] font-semibold mr-1">Lados</span>
              {[4, 6, 8, 10, 12, 20, 100].map((n) => (
                <Chip key={n} active={sides === n} onClick={() => setSides(n)}>
                  d{n}
                </Chip>
              ))}
            </div>
            <BigButton className="mt-1 px-8" onClick={() => act('roll', { count, sides })} disabled={rolling}>
              Rolar {count}d{sides}
            </BigButton>
          </div>
        </div>
      ) : (
        <div className="flex flex-col @2xl:flex-row items-center @2xl:items-start justify-center gap-5">
          <div className="flex flex-col items-center gap-3 w-full max-w-[300px]">
            <Wheel
              options={d.wheel || []}
              spin={d.spin}
              skipId={doneSpin}
              onDone={(label) => {
                setLanded(label);
                setDoneSpin(d.spin?.id || '');
                setPendingId('');
              }}
            />
            <div className="min-h-[28px] text-center">
              {landed && (
                <div className="wg-pop text-lg font-black text-white">
                  {landed}
                </div>
              )}
            </div>
            <BigButton className="px-8" onClick={() => act('spin')}>
              Girar a roleta
            </BigButton>
          </div>
          <div className="w-full max-w-[240px] flex flex-col gap-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#949ba4]">Opções (uma por linha)</div>
            <textarea
              value={wheelText}
              onFocus={() => setEditing(true)}
              onChange={(e) => setWheelText(e.target.value)}
              rows={7}
              className="w-full rounded-xl bg-black/30 border border-white/10 focus:border-white/30 outline-none p-2.5 text-xs text-[#dbdee1] resize-none"
            />
            <div className="flex gap-2">
              <BigButton
                tone="ghost"
                className="flex-1 !px-2 !py-1.5 text-xs"
                onClick={async () => {
                  const okd = await act('wheel', { options: wheelText.split('\n') });
                  if (okd) setEditing(false);
                }}
              >
                <span className="flex items-center justify-center gap-1">
                  <RefreshCw className="w-3.5 h-3.5" /> Salvar
                </span>
              </BigButton>
              <BigButton
                tone="ghost"
                className="flex-1 !px-2 !py-1.5 text-xs"
                onClick={async () => {
                  setEditing(false);
                  await act('wheel-members');
                }}
              >
                <span className="flex items-center justify-center gap-1">
                  <Users className="w-3.5 h-3.5" /> Nomes da call
                </span>
              </BigButton>
            </div>
          </div>
        </div>
      )}

      {d.history?.length > 0 && (
        <div className="border-t border-white/5 pt-3">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#949ba4] mb-1.5">Últimos sorteios</div>
          <div className="flex flex-col gap-1 max-h-32 overflow-y-auto pr-1">
            {d.history
              .filter((h: { id: string }) => h.id !== pendingId && !(rolling && h.id === roll?.id))
              .map((h: { id: string; name: string; color: string; text: string; at: number }) => (
              <div key={h.id} className="text-xs text-[#b5bac1] flex items-center gap-2">
                <span className="text-[10px] text-[#6d6f78] tabular-nums w-10">
                  {new Date(h.at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                </span>
                <span className="font-semibold" style={{ color: h.color }}>
                  {h.name}
                </span>
                <span className="truncate">{h.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
