// Desenhe e adivinhe: quem desenha escolhe a palavra, os outros chutam no chat
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Brush, Eraser, Lock, SkipForward, Trash2, Undo2 } from 'lucide-react';
import { gameSfx, type CanvasMsg, type StrokeMsg } from '../../lib/games';
import type { GameViewProps } from './types';

type Stroke = { id: string; c: string; w: number; e: boolean; pts: number[] };

const COLORS = ['#1f2328', '#868e96', '#e03131', '#f76707', '#fab005', '#2f9e44', '#12b886', '#1971c2', '#7048e8', '#c2255c', '#8d5524', '#ffc9c9'];
const SIZES = [3, 7, 14, 26];
const PAPER = '#fbfaf7';

function drawSegment(ctx: CanvasRenderingContext2D, s: Stroke, from: number, W: number, H: number) {
  const scale = W / 800;
  ctx.strokeStyle = s.e ? PAPER : s.c;
  ctx.fillStyle = s.e ? PAPER : s.c;
  ctx.lineWidth = Math.max(1, s.w * scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const p = s.pts;
  if (p.length < 2) return;
  if (p.length === 2 || (from === 0 && p.length === 2)) {
    ctx.beginPath();
    ctx.arc(p[0] * W, p[1] * H, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  const start = Math.max(0, from - 2);
  ctx.beginPath();
  ctx.moveTo(p[start] * W, p[start + 1] * H);
  for (let i = start + 2; i + 1 < p.length; i += 2) ctx.lineTo(p[i] * W, p[i + 1] * H);
  ctx.stroke();
}

export const DrawGuess: React.FC<GameViewProps> = ({ st, selfSid, act, room, isHost, leftMs, side }) => {
  const d = st.pub;
  const me = st.me || {};
  const isDrawer = d?.drawerSid === selfSid;
  const drawing = st.phase === 'drawing';
  const turnId: string = d?.turnId || '';
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const strokes = useRef<Stroke[]>([]);
  const turnRef = useRef(turnId);
  const [color, setColor] = useState(COLORS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [eraser, setEraser] = useState(false);
  const [text, setText] = useState('');
  const chatRef = useRef<HTMLDivElement>(null);

  const redraw = useCallback(() => {
    const cv = canvasRef.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, cv.width, cv.height);
    for (const s of strokes.current) drawSegment(ctx, s, 0, cv.width, cv.height);
  }, []);

  // tamanho do quadro acompanha o painel
  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const cv = canvasRef.current;
    if (!wrap || !cv) return;
    const fit = () => {
      const w = wrap.clientWidth;
      const h = Math.round((w * 3) / 4);
      cv.style.height = `${h}px`;
      cv.width = Math.round(w * devicePixelRatio);
      cv.height = Math.round(h * devicePixelRatio);
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [redraw]);

  // turno novo (ou painel aberto no meio): pega o desenho do servidor
  useEffect(() => {
    turnRef.current = turnId;
    strokes.current = [];
    redraw();
    if (!turnId) return;
    room.emit('game:sync').then((res) => {
      const list = (res as { strokes?: Stroke[] }).strokes;
      if (turnRef.current !== turnId || !Array.isArray(list)) return;
      strokes.current = list.map((s) => ({ ...s, pts: [...s.pts] }));
      redraw();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turnId]);

  const { subscribeStrokes, subscribeCanvas } = room;
  useEffect(() => {
    const offS = subscribeStrokes((m: StrokeMsg) => {
      if (m.turnId !== turnRef.current) return;
      const cv = canvasRef.current;
      const ctx = cv?.getContext('2d');
      let s = strokes.current.find((x) => x.id === m.id);
      const from = s ? s.pts.length : 0;
      if (!s) {
        s = { id: m.id, c: m.c, w: m.w, e: m.e, pts: [] };
        strokes.current.push(s);
      }
      s.pts.push(...m.pts);
      if (cv && ctx) drawSegment(ctx, s, from, cv.width, cv.height);
    });
    const offC = subscribeCanvas((m: CanvasMsg) => {
      if (m.turnId !== turnRef.current) return;
      if (m.op === 'clear') strokes.current = [];
      else strokes.current = strokes.current.filter((s) => s.id !== m.id);
      redraw();
    });
    return () => {
      offS();
      offC();
    };
  }, [subscribeStrokes, subscribeCanvas, redraw]);

  // desenhar (só quem está na vez): lotes a cada 40 ms
  const cur = useRef<{ s: Stroke; buf: number[]; timer: number | null } | null>(null);
  const flush = () => {
    const c = cur.current;
    if (!c || !c.buf.length) return;
    room.sendStroke({ id: c.s.id, c: c.s.c, w: c.s.w, e: c.s.e, pts: c.buf });
    c.buf = [];
  };
  const pointAt = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
  };
  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawer || !drawing) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* sem captura (ponteiro sintético): o desenho segue igual */
    }
    const [x, y] = pointAt(e);
    const s: Stroke = {
      id: Math.random().toString(36).slice(2, 12),
      c: color,
      w: eraser ? size * 2 : size,
      e: eraser,
      pts: [x, y],
    };
    strokes.current.push(s);
    cur.current = { s, buf: [x, y], timer: window.setInterval(flush, 40) };
    const cv = canvasRef.current!;
    drawSegment(cv.getContext('2d')!, s, 0, cv.width, cv.height);
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = cur.current;
    if (!c) return;
    const [x, y] = pointAt(e);
    const p = c.s.pts;
    if (Math.abs(p[p.length - 2] - x) + Math.abs(p[p.length - 1] - y) < 0.002) return;
    const from = p.length;
    p.push(x, y);
    c.buf.push(x, y);
    if (c.buf.length >= 120) flush();
    const cv = canvasRef.current!;
    drawSegment(cv.getContext('2d')!, c.s, from, cv.width, cv.height);
  };
  const onUp = () => {
    const c = cur.current;
    if (!c) return;
    flush();
    if (c.timer) window.clearInterval(c.timer);
    cur.current = null;
  };
  useEffect(() => () => onUp(), []); // eslint-disable-line react-hooks/exhaustive-deps

  // sons: acertos, "quase", começo e fim do turno
  type ChatMsg = {
    id: string;
    kind: string;
    sid?: string;
    name?: string;
    color?: string;
    text?: string;
    secret?: boolean;
    to?: string;
  };
  const chat: ChatMsg[] = useMemo(() => me.chat || [], [me.chat]);
  const seenChat = useRef(new Set<string>());
  const firstChat = useRef(true);
  useEffect(() => {
    for (const m of chat) {
      if (seenChat.current.has(m.id)) continue;
      seenChat.current.add(m.id);
      if (firstChat.current) continue;
      if (m.kind === 'correct') gameSfx.play(m.sid === selfSid ? 'good' : 'pop');
      if (m.kind === 'close') gameSfx.play('tick');
    }
    firstChat.current = false;
    chatRef.current?.scrollTo({
      top: chatRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [chat, selfSid]);
  const prevPhase = useRef(st.phase);
  useEffect(() => {
    if (prevPhase.current === st.phase) return;
    prevPhase.current = st.phase;
    if (st.phase === 'drawing') gameSfx.play('whoosh');
    if (st.phase === 'turnover') gameSfx.play(d?.guessed?.includes(selfSid) || isDrawer ? 'win' : 'bad');
  }, [st.phase, d?.guessed, selfSid, isDrawer]);

  const knows = isDrawer || d?.guessed?.includes(selfSid);
  const mask: string = d?.mask || '';
  const reasonText: Record<string, string> = {
    all: 'Todo mundo acertou!',
    time: 'O tempo acabou.',
    skip: 'Turno pulado.',
    left: 'Quem desenhava saiu.',
  };

  return (
    <div className="flex flex-col @3xl:flex-row gap-3 w-full">
      <div className="flex-1 min-w-0 flex flex-col gap-2">
        {/* palavra */}
        <div className="flex items-center justify-between gap-2 min-h-[40px]">
          <div className="text-[11px] font-bold text-[#949ba4]">
            Rodada {st.round}/{st.totalRounds} • <span style={{ color: d?.drawerColor }}>{d?.drawerName}</span> {isDrawer ? '(você)' : ''} desenha
          </div>
          {st.phase === 'drawing' || st.phase === 'turnover' ? (
            knows && me.word && st.phase === 'drawing' ? (
              <div className="px-3 py-1 rounded-xl bg-[#ff7a59]/20 border border-[#ff7a59]/40 text-sm font-black text-white">
                {isDrawer ? 'Desenhe: ' : 'Você acertou: '}
                {me.word}
              </div>
            ) : (
              <div className="flex items-end gap-1 flex-wrap justify-end" aria-label="palavra escondida">
                {Array.from(mask).map((ch, i) =>
                  ch === ' ' ? (
                    <span key={i} className="w-2" />
                  ) : ch === '-' ? (
                    <span key={i} className="text-white font-black">
                      -
                    </span>
                  ) : (
                    <span
                      key={i}
                      className={`w-5 h-7 grid place-items-center text-base font-black uppercase border-b-[3px] ${ch === '_' ? 'border-white/40 text-transparent' : 'border-[#ffb347] text-white wg-pop'}`}
                    >
                      {ch === '_' ? '·' : ch}
                    </span>
                  ),
                )}
                <span className="text-[10px] text-[#949ba4] ml-1 mb-0.5">{d?.wordLen} letras</span>
              </div>
            )
          ) : null}
        </div>

        {/* quadro */}
        {/* 4:3 sempre (o desenho é igual para todos); a largura cede para as ferramentas caberem na altura da janela */}
        <div
          ref={wrapRef}
          className="relative w-full mx-auto rounded-2xl overflow-hidden shadow-xl"
          style={{ background: PAPER, maxWidth: 'max(320px, calc((100vh - 380px) * 4 / 3))' }}
        >
          <canvas
            ref={canvasRef}
            className={`block w-full touch-none ${isDrawer && drawing ? 'cursor-crosshair' : 'cursor-default'}`}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
          {st.phase === 'choosing' && (
            <div className="absolute inset-0 grid place-items-center bg-[#111214]/75 backdrop-blur-[2px] p-4">
              {isDrawer && me.choices ? (
                <div className="flex flex-col items-center gap-3 wg-pop">
                  <div className="text-sm font-black text-white">Escolha o que desenhar ({Math.ceil(leftMs / 1000)}s)</div>
                  <div className="flex flex-wrap justify-center gap-2.5">
                    {me.choices.map((w: string, i: number) => (
                      <button
                        key={w}
                        type="button"
                        onClick={() => act('choose', { index: i })}
                        className="px-4 py-3 rounded-2xl font-black text-white text-base cursor-pointer hover:-translate-y-0.5 active:scale-95 transition-all shadow-lg"
                        style={{
                          background: ['linear-gradient(135deg,#ff7a59,#ffb347)', 'linear-gradient(135deg,#7c5cff,#4cc9f0)', 'linear-gradient(135deg,#16a34a,#84cc16)'][i % 3],
                        }}
                      >
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 text-center">
                  <Brush className="w-10 h-10 text-[#ffb347] wg-wiggle" />
                  <div className="text-sm font-bold text-white">{d?.drawerName} está escolhendo a palavra…</div>
                </div>
              )}
            </div>
          )}
          {st.phase === 'turnover' && d?.reveal && (
            <div className="absolute inset-0 grid place-items-center bg-[#111214]/70 backdrop-blur-[2px] p-4">
              <div className="flex flex-col items-center gap-2 wg-pop text-center">
                <div className="text-xs font-bold text-[#b5bac1]">{reasonText[d.reveal.reason] || ''}</div>
                <div className="text-sm text-[#dbdee1]">A palavra era</div>
                <div className="text-3xl font-black text-white">{d.reveal.word}</div>
                <div className="flex flex-wrap justify-center gap-1.5 mt-1 max-w-sm">
                  {st.players
                    .filter((p) => d.reveal.gains?.[p.sid])
                    .map((p) => (
                      <span key={p.sid} className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-white">
                        <b style={{ color: p.color }}>{p.name.split(' ')[0]}</b> +{d.reveal.gains[p.sid]}
                      </span>
                    ))}
                  {!Object.keys(d.reveal.gains || {}).length && <span className="text-xs text-[#949ba4]">Ninguém pontuou neste turno.</span>}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ferramentas */}
        {isDrawer && drawing && (
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 flex-wrap">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setColor(c);
                    setEraser(false);
                  }}
                  className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${color === c && !eraser ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#1b1c21]' : 'hover:scale-110'}`}
                  style={{ background: c }}
                  title={c}
                />
              ))}
            </div>
            <div className="w-px h-6 bg-white/10" />
            <div className="flex items-center gap-1">
              {SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={`w-7 h-7 rounded-lg grid place-items-center cursor-pointer ${size === s ? 'bg-white/15' : 'hover:bg-white/10'}`}
                  title={`Espessura ${s}`}
                >
                  <span
                    className="rounded-full bg-white"
                    style={{
                      width: Math.min(18, s * 0.7 + 2),
                      height: Math.min(18, s * 0.7 + 2),
                    }}
                  />
                </button>
              ))}
            </div>
            <div className="w-px h-6 bg-white/10" />
            <button
              type="button"
              onClick={() => setEraser((v) => !v)}
              className={`p-1.5 rounded-lg cursor-pointer ${eraser ? 'bg-white/20 text-white' : 'text-[#b5bac1] hover:bg-white/10'}`}
              title="Borracha"
            >
              <Eraser className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => act('undo')} className="p-1.5 rounded-lg text-[#b5bac1] hover:bg-white/10 cursor-pointer" title="Desfazer">
              <Undo2 className="w-4 h-4" />
            </button>
            <button type="button" onClick={() => act('clear')} className="p-1.5 rounded-lg text-[#b5bac1] hover:bg-white/10 cursor-pointer" title="Limpar tudo">
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => act('skip')}
              className="ml-auto text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer"
              title="Passar a vez"
            >
              <SkipForward className="w-3.5 h-3.5" /> Passar
            </button>
          </div>
        )}
        {!isDrawer && isHost && (st.phase === 'drawing' || st.phase === 'choosing') && (
          <button type="button" onClick={() => act('skip')} className="self-end text-xs text-[#949ba4] hover:text-white flex items-center gap-1 cursor-pointer">
            <SkipForward className="w-3.5 h-3.5" /> Pular este turno
          </button>
        )}
      </div>

      {/* placar + chutes */}
      <div className="@3xl:w-64 shrink-0 flex flex-col gap-3 min-w-0">
        {side && <div className="max-h-56 overflow-y-auto">{side}</div>}
        <div className="flex-1 flex flex-col rounded-2xl bg-black/25 border border-white/10 min-h-[220px] @3xl:max-h-none max-h-72">
          <div className="px-3 py-2 border-b border-white/5 text-[10px] font-bold uppercase tracking-wider text-[#949ba4]">Chutes</div>
          <div ref={chatRef} className="flex-1 overflow-y-auto px-2.5 py-2 flex flex-col gap-1 text-xs">
            {chat.map((m) =>
              m.kind === 'system' ? (
                <div key={m.id} className="text-[11px] italic text-[#949ba4] text-center py-0.5">
                  {m.text}
                </div>
              ) : m.kind === 'correct' ? (
                <div key={m.id} className="px-2 py-1 rounded-lg bg-[#23a55a]/20 text-[#57f287] font-bold wg-slide">
                  ✓ {m.text}
                </div>
              ) : m.kind === 'close' ? (
                <div key={m.id} className="px-2 py-1 rounded-lg bg-[#f0b232]/15 text-[#f0b232] font-semibold wg-slide">
                  {m.text}
                </div>
              ) : (
                <div key={m.id} className={`px-1 leading-snug break-words ${m.secret ? 'text-[#c9b8ff]' : 'text-[#dbdee1]'}`}>
                  {m.secret && <Lock className="inline w-3 h-3 mr-0.5 -mt-0.5" />}
                  <b style={{ color: m.color }}>{m.name}:</b> {m.text}
                </div>
              ),
            )}
          </div>
          <form
            className="p-2 border-t border-white/5"
            onSubmit={(e) => {
              e.preventDefault();
              const t = text.trim();
              if (!t) return;
              setText('');
              act('guess', { text: t });
            }}
          >
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={60}
              placeholder={isDrawer && drawing ? 'Só quem acertou lê…' : knows && drawing ? 'Converse com quem acertou…' : 'Seu chute…'}
              className="w-full rounded-xl bg-black/30 border border-white/10 focus:border-[#ff7a59]/70 outline-none px-3 py-2 text-xs text-white"
            />
          </form>
        </div>
      </div>
    </div>
  );
};

export const DrawLobbyExtra: React.FC<{
  text: string;
  onChange: (t: string) => void;
  canEdit: boolean;
  count: number;
  pack: string;
}> = ({ text, onChange, canEdit, count, pack }) =>
  pack !== 'custom' ? null : canEdit ? (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] text-[#949ba4]">Palavras do grupo, separadas por vírgula (pelo menos 3; só você vê)</div>
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        placeholder="churrasco do Beto, gato da Ana, sofá rasgado"
        className="w-full rounded-xl bg-black/30 border border-white/10 focus:border-white/30 outline-none p-2.5 text-xs text-[#dbdee1] resize-y"
      />
    </div>
  ) : (
    <div className="text-xs text-[#b5bac1]">{count} palavra(s) do grupo.</div>
  );
