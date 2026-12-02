// Jogos da call: escolha do jogo, sala de espera (opções e quem joga), partida e pódio
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, LogIn, LogOut, Play, Power, RotateCcw, Users, Volume2, VolumeX, X } from 'lucide-react';
import {
  GAME_INFO,
  GAME_ORDER,
  IMPOSTOR_CATEGORY_LABELS,
  STOP_DEFAULT_CATEGORIES,
  gameSfx,
  useCountdown,
  type GamePlayer,
  type GameRoom,
  type GameState,
  type GameType,
} from '../../lib/games';
import { Avatar, BigButton, Chip, Confetti, GAME_STYLES, GameTile, Podium, Scoreboard, TimerRing } from './gameUi';
import { FourInRow, TicTacToe } from './BoardGames';
import { DiceWheel } from './DiceWheel';
import { QuizGame, QuizLobbyExtra } from './QuizGame';
import { StopGame, StopLobbyExtra } from './StopGame';
import { ImpostorGame } from './ImpostorGame';
import { DrawGuess, DrawLobbyExtra } from './DrawGuess';
import type { GameViewProps } from './types';

const VIEWS: Record<GameType, React.FC<GameViewProps>> = {
  draw: DrawGuess,
  quiz: QuizGame,
  impostor: ImpostorGame,
  stop: StopGame,
  ttt: TicTacToe,
  c4: FourInRow,
  dice: DiceWheel,
};

const DEFAULTS: Record<GameType, Record<string, unknown>> = {
  draw: { rounds: 2, seconds: 80, pack: 'mix' },
  quiz: { count: 10, seconds: 15, source: 'bank' },
  impostor: { category: 'mix', rounds: 5, talkSeconds: 90 },
  stop: { rounds: 3, seconds: 90, categories: STOP_DEFAULT_CATEGORIES.slice(0, 6) },
  ttt: {},
  c4: {},
  dice: {},
};

/** duração total de cada fase (para o anel do tempo) */
function phaseTotal(st: GameState): number {
  const o = st.options || {};
  const table: Record<string, Record<string, number>> = {
    quiz: { countdown: 3200, question: (o.seconds || 15) * 1000, reveal: 5200 },
    stop: { countdown: 3600, writing: (o.seconds || 90) * 1000, stopping: 4000, review: 75_000, roundscore: 8000 },
    impostor: { roles: 7000, talk: (o.talkSeconds || 90) * 1000, voting: 40_000, guess: 25_000, result: 9000 },
    draw: { choosing: 12_000, drawing: (o.seconds || 80) * 1000, turnover: 5500 },
  };
  return table[st.type]?.[st.phase] || 0;
}

function phaseLabel(st: GameState): string {
  const L: Record<string, string> = {
    lobby: 'Sala de espera',
    over: 'Fim de jogo',
    countdown: 'Começando…',
    question: 'Responda!',
    reveal: 'Resposta',
    writing: 'Escrevendo',
    stopping: 'STOP!',
    review: 'Conferência',
    roundscore: 'Pontos da rodada',
    roles: 'Vendo os papéis',
    talk: 'Dicas na call',
    voting: 'Votação',
    guess: 'Chute do impostor',
    result: 'Resultado',
    choosing: 'Escolhendo a palavra',
    drawing: 'Desenhando',
    turnover: 'Fim do turno',
    playing: 'Partida',
    roundover: 'Fim da partida',
  };
  const base = L[st.phase] || '';
  return st.totalRounds && !['lobby', 'over'].includes(st.phase) ? `${base} • ${st.round}/${st.totalRounds}` : base;
}

const OptionRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-center gap-2 flex-wrap">
    <span className="text-[11px] font-semibold text-[#949ba4] w-24 shrink-0">{label}</span>
    <div className="flex items-center gap-1.5 flex-wrap">{children}</div>
  </div>
);

const LobbyOptions: React.FC<{ st: GameState; canEdit: boolean; onChange: (o: Record<string, any>) => void; draft: Record<string, any> }> = ({ st, canEdit, onChange, draft }) => {
  const set = (k: string, v: unknown) => onChange({ ...draft, [k]: v });
  const pick = (k: string, vals: Array<string | number>, fmt: (v: any) => string = String) =>
    vals.map((v) => (
      <Chip key={String(v)} active={draft[k] === v} disabled={!canEdit} onClick={() => set(k, v)}>
        {fmt(v)}
      </Chip>
    ));
  switch (st.type) {
    case 'quiz':
      return (
        <div className="flex flex-col gap-2">
          <OptionRow label="Perguntas">{pick('count', [5, 10, 15, 20])}</OptionRow>
          <OptionRow label="Tempo">{pick('seconds', [10, 15, 20, 30], (v) => `${v}s`)}</OptionRow>
          <OptionRow label="De onde">
            {pick('source', ['bank', 'mix', 'custom'], (v) => ({ bank: 'Do app', mix: 'Misturar', custom: 'Só do grupo' })[v as string] || v)}
          </OptionRow>
          {draft.source !== 'bank' && <QuizLobbyExtra canEdit={canEdit} text={draft.customText || ''} count={st.options.customCount || 0} onChange={(t) => set('customText', t)} />}
        </div>
      );
    case 'stop':
      return (
        <div className="flex flex-col gap-2">
          <OptionRow label="Rodadas">{pick('rounds', [3, 5, 7])}</OptionRow>
          <OptionRow label="Tempo">{pick('seconds', [60, 90, 120, 180], (v) => `${v}s`)}</OptionRow>
          <StopLobbyExtra canEdit={canEdit} all={STOP_DEFAULT_CATEGORIES} selected={draft.categories || []} onChange={(c) => set('categories', c)} />
        </div>
      );
    case 'impostor':
      return (
        <div className="flex flex-col gap-2">
          <OptionRow label="Tema">{pick('category', Object.keys(IMPOSTOR_CATEGORY_LABELS), (v) => IMPOSTOR_CATEGORY_LABELS[v] || v)}</OptionRow>
          <OptionRow label="Rodadas">{pick('rounds', [3, 5, 7])}</OptionRow>
          <OptionRow label="Dicas">{pick('talkSeconds', [60, 90, 120, 180], (v) => `${v}s`)}</OptionRow>
        </div>
      );
    case 'draw':
      return (
        <div className="flex flex-col gap-2">
          <OptionRow label="Rodadas">{pick('rounds', [1, 2, 3, 4], (v) => `${v}x cada`)}</OptionRow>
          <OptionRow label="Tempo">{pick('seconds', [60, 80, 100, 120], (v) => `${v}s`)}</OptionRow>
          <OptionRow label="Palavras">
            {pick('pack', ['facil', 'medio', 'mix', 'custom'], (v) => ({ facil: 'Fáceis', medio: 'Médias', mix: 'Misturar', custom: 'Do grupo' })[v as string] || v)}
          </OptionRow>
          <DrawLobbyExtra canEdit={canEdit} pack={draft.pack} text={draft.customWords || ''} count={st.options.customCount || 0} onChange={(t) => set('customWords', t)} />
        </div>
      );
    default:
      return <div className="text-xs text-[#949ba4]">Sem opções: é só entrar e jogar.</div>;
  }
};

function badgeFor(st: GameState): ((p: GamePlayer) => React.ReactNode) | undefined {
  const d = st.pub;
  if (!d) return undefined;
  switch (st.type) {
    case 'draw':
      return (p) => (p.sid === d.drawerSid ? '✏️ desenhando' : d.guessed?.includes(p.sid) ? '✓ acertou' : st.phase === 'drawing' ? 'chutando…' : '');
    case 'quiz':
      return (p) =>
        st.phase === 'reveal' ? (d.reveal?.gains?.[p.sid] ? `+${d.reveal.gains[p.sid]}` : '—') : d.answered?.includes(p.sid) ? 'respondeu' : st.phase === 'question' ? 'pensando…' : '';
    case 'stop':
      return (p) =>
        st.phase === 'writing' || st.phase === 'stopping'
          ? `${d.filled?.[p.sid] || 0}/${d.cats?.length || 0} preenchidas`
          : d.review?.ready?.includes(p.sid)
            ? 'pronto'
            : d.results?.[p.sid]
              ? `+${d.results[p.sid].total} na rodada`
              : '';
    case 'impostor':
      return (p) => (st.phase === 'talk' ? (d.readyVote?.includes(p.sid) ? 'quer votar' : '') : st.phase === 'voting' ? (d.voted?.includes(p.sid) ? 'votou' : 'votando…') : '');
    default:
      return undefined;
  }
}

export const GamesPanel: React.FC<{
  room: GameRoom;
  selfSid: string;
  deafened: boolean;
  onClose: () => void;
}> = ({ room, selfSid, deafened, onClose }) => {
  const st = room.state;
  const [picker, setPicker] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [confetti, setConfetti] = useState(0);
  const [sfxOn, setSfxOn] = useState(gameSfx.enabled);
  const errTimer = useRef<number | null>(null);
  const leftMs = useCountdown(st?.endsAt, room.offsetMs);

  useEffect(() => gameSfx.setSilenced(deafened), [deafened]);

  const flash = useCallback((m: string) => {
    setErr(m);
    if (errTimer.current) window.clearTimeout(errTimer.current);
    errTimer.current = window.setTimeout(() => setErr(null), 3200);
  }, []);
  const { action, emit } = room;
  const act = useCallback(
    async (kind: string, payload: Record<string, unknown> = {}) => {
      const r = await action(kind, payload);
      if (r.error) {
        flash(r.error);
        return false;
      }
      return true;
    },
    [action, flash],
  );
  const call = useCallback(
    async (ev: string, payload: Record<string, unknown> = {}) => {
      const r = await emit(ev, payload);
      if (r.error) {
        flash(r.error);
        return false;
      }
      return true;
    },
    [emit, flash],
  );
  const fireConfetti = useCallback(() => setConfetti((n) => n + 1), []);

  // fim de jogo: pódio com confete
  const prevPhase = useRef(st?.phase);
  useEffect(() => {
    if (st?.phase === 'over' && prevPhase.current && prevPhase.current !== 'over' && prevPhase.current !== 'lobby') {
      fireConfetti();
      gameSfx.play('win');
    }
    prevPhase.current = st?.phase;
  }, [st?.phase, fireConfetti]);

  // rascunho das opções (o dono edita; vai para o servidor com uma pausa nos textos)
  const [draft, setDraft] = useState<Record<string, any>>({});
  const draftFor = useRef('');
  useEffect(() => {
    if (!st) return;
    if (draftFor.current === st.id) return;
    draftFor.current = st.id;
    setDraft({ ...st.options, customText: st.me?.customText || '', customWords: st.me?.customText || '' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.id]);
  const optTimer = useRef<number | null>(null);
  const changeOptions = (next: Record<string, any>) => {
    setDraft(next);
    if (optTimer.current) window.clearTimeout(optTimer.current);
    const payload = { ...next };
    if (st?.type === 'quiz') delete payload.customWords;
    if (st?.type === 'draw') {
      payload.customWords = next.customWords;
      delete payload.customText;
    }
    const textChanged = next.customText !== draft.customText || next.customWords !== draft.customWords;
    optTimer.current = window.setTimeout(() => call('game:options', { options: payload }), textChanged ? 600 : 0);
  };

  const isHost = Boolean(st && st.hostSid === selfSid);
  const isPlayer = Boolean(st?.players.some((p) => p.sid === selfSid));
  const running = Boolean(st && st.phase !== 'lobby' && st.phase !== 'over');
  const showHub = !st || picker;
  const View = st ? VIEWS[st.type] : null;
  const total = st ? phaseTotal(st) : 0;
  const hostName = st?.players.find((p) => p.sid === st.hostSid)?.name;
  const badge = useMemo(() => (st ? badgeFor(st) : undefined), [st]);

  const startGame = async (type: GameType) => {
    const okd = await call('game:start', { type, options: DEFAULTS[type] });
    if (okd) {
      setPicker(false);
      gameSfx.play('pop');
    }
  };

  return (
    <div
      className="@container relative flex flex-col h-full min-h-0 rounded-2xl overflow-hidden border border-white/10 shadow-2xl"
      style={{ background: 'radial-gradient(120% 90% at 0% 0%, #26283a 0%, #1b1c22 45%, #15161a 100%)' }}
    >
      <style>{GAME_STYLES}</style>
      <Confetti fire={confetti} />

      {/* topo */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-white/[.06] bg-black/20">
        {st && !showHub ? <GameTile type={st.type} size={38} /> : <GameTile type="dice" size={38} />}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-black text-white truncate">{st && !showHub ? GAME_INFO[st.type].label : 'Jogos da call'}</div>
          <div className="text-[11px] text-[#949ba4] truncate">
            {st && !showHub ? `${phaseLabel(st)}${hostName ? ` • aberto por ${hostName}` : ''}` : 'Escolha um jogo; todo mundo na call pode entrar'}
          </div>
        </div>
        {st?.endsAt && !showHub && total > 0 && <TimerRing leftMs={leftMs} totalMs={total} tick={isPlayer} />}
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              gameSfx.setEnabled(!sfxOn);
              setSfxOn(!sfxOn);
            }}
            className="p-2 rounded-lg text-[#b5bac1] hover:bg-white/10 hover:text-white cursor-pointer"
            title={sfxOn ? 'Silenciar os sons do jogo' : 'Ligar os sons do jogo'}
          >
            {sfxOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          {st && !showHub && (isHost || st.phase === 'over') && (
            <button type="button" onClick={() => setPicker(true)} className="p-2 rounded-lg text-[#b5bac1] hover:bg-white/10 hover:text-white cursor-pointer" title="Trocar de jogo">
              <ArrowLeftRight className="w-4 h-4" />
            </button>
          )}
          {st && !showHub && isHost && (
            <button type="button" onClick={() => call('game:end')} className="p-2 rounded-lg text-[#b5bac1] hover:bg-[#f23f42]/20 hover:text-[#ff8a8c] cursor-pointer" title="Encerrar o jogo para todos">
              <Power className="w-4 h-4" />
            </button>
          )}
          {st && !showHub && !isHost && isPlayer && (
            <button type="button" onClick={() => call('game:leave')} className="p-2 rounded-lg text-[#b5bac1] hover:bg-white/10 hover:text-white cursor-pointer" title="Sair do jogo">
              <LogOut className="w-4 h-4" />
            </button>
          )}
          {picker && st && (
            <button type="button" onClick={() => setPicker(false)} className="px-2 py-1 rounded-lg text-xs text-[#b5bac1] hover:bg-white/10 hover:text-white cursor-pointer">
              Voltar
            </button>
          )}
          <button type="button" onClick={onClose} className="p-2 rounded-lg text-[#b5bac1] hover:bg-white/10 hover:text-white cursor-pointer" title="Fechar o painel (o jogo continua)">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto">
        {showHub ? (
          <div className="p-4 @2xl:p-6">
            {picker && running && <div className="mb-3 text-xs text-[#f0b232]">Escolher outro jogo encerra a partida atual para todo mundo.</div>}
            <div className="grid grid-cols-1 @md:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4 gap-3">
              {GAME_ORDER.map((type, i) => {
                const info = GAME_INFO[type];
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => startGame(type)}
                    className="group relative text-left rounded-2xl p-4 border border-white/10 bg-white/[.03] hover:bg-white/[.06] hover:-translate-y-0.5 transition-all cursor-pointer overflow-hidden wg-slide"
                    style={{ animationDelay: `${i * 0.04}s` }}
                  >
                    <div
                      className="absolute -right-10 -top-10 w-36 h-36 rounded-full opacity-20 group-hover:opacity-35 transition-opacity blur-2xl"
                      style={{ background: `linear-gradient(135deg, ${info.from}, ${info.to})` }}
                    />
                    <div className="relative flex items-start gap-3">
                      <GameTile type={type} size={46} />
                      <div className="min-w-0">
                        <div className="text-sm font-black text-white">{info.label}</div>
                        <div className="text-xs text-[#b5bac1] leading-snug">{info.tagline}</div>
                        <div className="mt-1.5 inline-flex items-center gap-1 text-[10px] font-bold text-[#949ba4] px-1.5 py-0.5 rounded-md bg-black/30">
                          <Users className="w-3 h-3" /> {info.players}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : st && st.phase === 'lobby' ? (
          <div className="p-4 @2xl:p-6 grid grid-cols-1 @3xl:grid-cols-[1fr_260px] gap-5">
            <div className="flex flex-col gap-4 min-w-0">
              <div className="flex items-center gap-4">
                <GameTile type={st.type} size={64} className="wg-pop" />
                <div>
                  <div className="text-xl font-black text-white">{GAME_INFO[st.type].label}</div>
                  <div className="text-sm text-[#b5bac1]">{GAME_INFO[st.type].tagline}</div>
                </div>
              </div>
              <ul className="flex flex-col gap-1.5">
                {GAME_INFO[st.type].how.map((h) => (
                  <li key={h} className="flex gap-2 text-xs text-[#dbdee1]">
                    <span className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0" style={{ background: GAME_INFO[st.type].from }} />
                    {h}
                  </li>
                ))}
              </ul>
              <div className="rounded-2xl bg-black/20 border border-white/[.06] p-3">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#949ba4] mb-2">{isHost ? 'Opções' : `Opções (quem escolhe é ${hostName || 'o dono'})`}</div>
                <LobbyOptions st={st} canEdit={isHost} draft={isHost ? draft : { ...st.options }} onChange={changeOptions} />
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#949ba4]">
                Jogadores ({st.players.length}
                {st.max < 16 ? `/${st.max}` : ''})
              </div>
              <div className="flex flex-col gap-1.5">
                {st.players.map((p) => (
                  <div key={p.sid} className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-black/25 wg-slide">
                    <Avatar p={p} size={26} />
                    <span className="text-xs font-semibold text-[#dbdee1] truncate flex-1">
                      {p.name}
                      {p.sid === selfSid && <span className="text-[#949ba4]"> (você)</span>}
                    </span>
                    {p.sid === st.hostSid && <span className="text-[9px] px-1 rounded bg-white/10 text-[#b5bac1] font-bold">DONO</span>}
                  </div>
                ))}
              </div>
              {!isPlayer ? (
                <BigButton tone="success" onClick={() => call('game:join')} disabled={st.players.length >= st.max}>
                  <span className="flex items-center justify-center gap-1.5">
                    <LogIn className="w-4 h-4" /> {st.players.length >= st.max ? 'Mesa cheia (pode assistir)' : 'Entrar no jogo'}
                  </span>
                </BigButton>
              ) : !isHost ? (
                <BigButton tone="ghost" onClick={() => call('game:leave')}>
                  Sair
                </BigButton>
              ) : null}
              {isHost ? (
                <BigButton onClick={() => call('game:begin')} disabled={st.players.length < st.min}>
                  <span className="flex items-center justify-center gap-1.5">
                    <Play className="w-4 h-4" /> Começar
                  </span>
                </BigButton>
              ) : (
                <div className="text-[11px] text-[#949ba4] text-center">Esperando {hostName || 'o dono'} começar…</div>
              )}
              {st.players.length < st.min && (
                <div className="text-[11px] text-[#f0b232] text-center">
                  Precisa de pelo menos {st.min} {st.min > 1 ? 'pessoas' : 'pessoa'} no jogo.
                </div>
              )}
            </div>
          </div>
        ) : st && st.phase === 'over' ? (
          <div className="p-6 flex flex-col items-center gap-4 text-center">
            <div className="text-2xl font-black text-white wg-pop">Fim de jogo!</div>
            {st.notice && <div className="text-xs text-[#f0b232]">{st.notice}</div>}
            {st.players.length > 0 && <Podium players={st.players} />}
            <div className="w-full max-w-xs mt-2">
              <Scoreboard players={st.players} hostSid={st.hostSid} selfSid={selfSid} title="Classificação" />
            </div>
            <div className="flex flex-wrap justify-center gap-2 mt-1">
              {isHost && (
                <BigButton onClick={() => call('game:begin')} disabled={st.players.length < st.min}>
                  <span className="flex items-center gap-1.5">
                    <RotateCcw className="w-4 h-4" /> Jogar de novo
                  </span>
                </BigButton>
              )}
              {!isPlayer && st.players.length < st.max && (
                <BigButton tone="success" onClick={() => call('game:join')}>
                  Entrar na próxima
                </BigButton>
              )}
              <BigButton tone="ghost" onClick={() => setPicker(true)}>
                Trocar de jogo
              </BigButton>
              {isHost && (
                <BigButton tone="ghost" onClick={() => call('game:end')}>
                  Fechar
                </BigButton>
              )}
            </div>
          </div>
        ) : st && View ? (
          <div className={`p-4 @2xl:p-5 grid gap-4 ${st.type === 'dice' || st.type === 'draw' ? 'grid-cols-1' : 'grid-cols-1 @4xl:grid-cols-[1fr_210px]'}`}>
            <div className="min-w-0 flex flex-col items-stretch">
              {!isPlayer &&
                st.type !== 'dice' &&
                (st.lateJoin && st.players.length < st.max ? (
                  <div className="mb-3 self-center flex items-center gap-2 text-[11px] pl-3 pr-1 py-1 rounded-full bg-white/[.06] text-[#b5bac1]">
                    Você está assistindo
                    <button
                      type="button"
                      onClick={() => call('game:join')}
                      className="px-2.5 py-0.5 rounded-full bg-[#23a55a] hover:bg-[#1f8f4e] text-white font-bold cursor-pointer"
                    >
                      Entrar na partida
                    </button>
                  </div>
                ) : (
                  <div className="mb-3 self-center text-[11px] px-2.5 py-1 rounded-full bg-white/[.06] text-[#b5bac1]">
                    Você está assistindo{st.players.length < st.max ? ' • dá para entrar na próxima partida' : ''}
                  </div>
                ))}
              <View
                st={st}
                room={room}
                selfSid={selfSid}
                leftMs={leftMs}
                isHost={isHost}
                isPlayer={isPlayer}
                act={act}
                fireConfetti={fireConfetti}
                side={st.type === 'draw' ? <Scoreboard players={st.players} hostSid={st.hostSid} selfSid={selfSid} badge={badge} /> : undefined}
              />
            </div>
            {st.type !== 'dice' && st.type !== 'draw' && (
              <div className="min-w-0">
                <Scoreboard players={st.players} hostSid={st.hostSid} selfSid={selfSid} badge={badge} />
              </div>
            )}
          </div>
        ) : null}
      </div>

      {err && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-xl bg-[#f23f42] text-white text-xs font-semibold shadow-xl wg-pop max-w-[90%] text-center">
          {err}
        </div>
      )}
    </div>
  );
};

export default GamesPanel;
