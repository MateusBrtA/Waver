// Jogos da call: estado vindo do servidor (server/gameRoom.cjs) e sons curtos feitos na hora.
// O servidor manda em tudo (sorteio, tempo, pontos, segredos); aqui só mostramos e mandamos as ações.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';

export type GameType = 'draw' | 'quiz' | 'impostor' | 'stop' | 'ttt' | 'c4' | 'dice';

export interface GamePlayer {
  sid: string;
  userId: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  score: number;
}

export interface GameState {
  id: string;
  type: GameType;
  label: string;
  phase: string;
  hostSid: string;
  round: number;
  totalRounds: number;
  endsAt: number | null;
  serverNow: number;
  notice: string | null;
  seq: number;
  min: number;
  max: number;
  lateJoin: boolean;
  options: any;
  players: GamePlayer[];
  pub: any;
  me: any;
}

export interface StrokeMsg {
  gid: string;
  turnId: string;
  id: string;
  c: string;
  w: number;
  e: boolean;
  pts: number[];
}

export interface CanvasMsg {
  gid: string;
  op: 'clear' | 'undo';
  id?: string;
  turnId: string;
}

export const GAME_INFO: Record<
  GameType,
  { label: string; tagline: string; players: string; from: string; to: string; how: string[] }
> = {
  draw: {
    label: 'Desenhe e adivinhe',
    tagline: 'Um desenha, a call chuta',
    players: '2 a 16',
    from: '#ff7a59',
    to: '#ffb347',
    how: [
      'Na sua vez, escolha uma de três palavras e desenhe.',
      'Os outros chutam no chat; acento e maiúscula não importam.',
      'Quem acerta mais rápido ganha mais. Quem desenha ganha a cada acerto.',
    ],
  },
  quiz: {
    label: 'Quiz relâmpago',
    tagline: 'Perguntas rápidas, pontos por velocidade',
    players: '1 a 16',
    from: '#7c5cff',
    to: '#4cc9f0',
    how: [
      'Quatro opções, uma certa. Responder rápido vale mais.',
      'Acertos seguidos dão bônus.',
      'Dá para usar perguntas do grupo (uma por linha).',
    ],
  },
  impostor: {
    label: 'Impostor da palavra',
    tagline: 'Todos sabem a palavra. Menos um.',
    players: '3 a 16',
    from: '#e0445a',
    to: '#8b3dff',
    how: [
      'Cada um recebe a palavra secreta, menos o impostor (que só sabe o tema).',
      'Na call, cada um fala uma dica, na ordem da lista.',
      'Votem em quem parece não saber. Pego, o impostor ainda pode chutar a palavra.',
    ],
  },
  stop: {
    label: 'Stop',
    tagline: 'Uma letra, várias categorias, contra o relógio',
    players: '1 a 16',
    from: '#16a34a',
    to: '#a3e635',
    how: [
      'Sorteia uma letra; escreva uma palavra com ela em cada categoria.',
      'Preencheu tudo? Aperte STOP e todo mundo para.',
      'Resposta única vale 10, repetida 5. Dá para contestar as inventadas.',
    ],
  },
  ttt: {
    label: 'Jogo da velha',
    tagline: 'Clássico rápido para dois',
    players: '2',
    from: '#f43f5e',
    to: '#38bdf8',
    how: ['Três em linha vence.', 'A revanche troca quem começa.', 'O resto da call assiste ao vivo.'],
  },
  c4: {
    label: 'Quatro em linha',
    tagline: 'Solte as peças, alinhe quatro',
    players: '2',
    from: '#f59e0b',
    to: '#ec4899',
    how: ['As peças caem até o fundo da coluna.', 'Quatro seguidas (em pé, deitadas ou na diagonal) vencem.', 'A revanche troca quem começa.'],
  },
  dice: {
    label: 'Dados e roleta',
    tagline: 'Sorteios que todo mundo vê',
    players: 'toda a call',
    from: '#0ea5e9',
    to: '#22d3ee',
    how: ['Role de 1 a 6 dados (d4 até d100).', 'Gire a roleta com as opções que quiser ou com os nomes da call.', 'O sorteio é do servidor: ninguém escolhe o resultado.'],
  },
};

export const GAME_ORDER: GameType[] = ['draw', 'quiz', 'impostor', 'stop', 'ttt', 'c4', 'dice'];

// iguais às do servidor (server/gameData.cjs)
export const STOP_DEFAULT_CATEGORIES = [
  'Nome', 'Animal', 'Lugar (cidade, país)', 'Comida', 'Objeto', 'Profissão', 'Cor', 'Fruta', 'Marca',
  'Filme ou série', 'Parte do corpo', 'Esporte', 'Música ou cantor', 'Personagem', 'Verbo', 'Coisa que voa',
];
export const IMPOSTOR_CATEGORY_LABELS: Record<string, string> = {
  mix: 'Sortear tema',
  comida: 'Comida',
  animais: 'Animais',
  lugares: 'Lugares',
  profissoes: 'Profissões',
  objetos: 'Objetos',
  esportes: 'Esportes',
  transportes: 'Transportes',
  casa: 'Coisas de casa',
};

type Ack = { ok?: boolean; error?: string; [k: string]: unknown };

export function useGameRoom(socket: Socket | null | undefined, enabled: boolean) {
  const [state, setState] = useState<GameState | null>(null);
  const [offsetMs, setOffsetMs] = useState(0);
  const strokeListeners = useRef(new Set<(m: StrokeMsg) => void>());
  const canvasListeners = useRef(new Set<(m: CanvasMsg) => void>());
  const lastRef = useRef<{ id: string; seq: number } | null>(null);

  useEffect(() => {
    if (!socket || !enabled) {
      setState(null);
      lastRef.current = null;
      return;
    }
    const apply = (st: GameState | null) => {
      if (!st) {
        lastRef.current = null;
        setState(null);
        return;
      }
      const last = lastRef.current;
      if (last && last.id === st.id && st.seq < last.seq) return;
      lastRef.current = { id: st.id, seq: st.seq };
      setOffsetMs(st.serverNow - Date.now());
      setState(st);
    };
    const onState = (st: GameState) => apply(st);
    const onClosed = ({ id }: { id: string }) => {
      if (!lastRef.current || lastRef.current.id === id) apply(null);
    };
    const onStroke = (m: StrokeMsg) => strokeListeners.current.forEach((fn) => fn(m));
    const onCanvas = (m: CanvasMsg) => canvasListeners.current.forEach((fn) => fn(m));
    socket.on('game:state', onState);
    socket.on('game:closed', onClosed);
    socket.on('game:stroke', onStroke);
    socket.on('game:canvas', onCanvas);
    const resync = () =>
      socket.emit('game:sync', {}, (res: { ok?: boolean; state?: GameState | null }) => {
        if (res?.ok) apply(res.state || null);
      });
    resync();
    socket.on('connect', resync);
    return () => {
      socket.off('game:state', onState);
      socket.off('game:closed', onClosed);
      socket.off('game:stroke', onStroke);
      socket.off('game:canvas', onCanvas);
      socket.off('connect', resync);
    };
  }, [socket, enabled]);

  const emit = useCallback(
    (ev: string, payload: Record<string, unknown> = {}) =>
      new Promise<Ack>((resolve) => {
        if (!socket) return resolve({ error: 'Sem conexão com a sala.' });
        const t = window.setTimeout(() => resolve({ error: 'A sala não respondeu.' }), 6000);
        socket.emit(ev, payload, (res: Ack) => {
          window.clearTimeout(t);
          resolve(res || {});
        });
      }),
    [socket],
  );

  const subscribeStrokes = useCallback((fn: (m: StrokeMsg) => void) => {
    strokeListeners.current.add(fn);
    return () => {
      strokeListeners.current.delete(fn);
    };
  }, []);
  const subscribeCanvas = useCallback((fn: (m: CanvasMsg) => void) => {
    canvasListeners.current.add(fn);
    return () => {
      canvasListeners.current.delete(fn);
    };
  }, []);
  const sendStroke = useCallback((m: Omit<StrokeMsg, 'gid' | 'turnId'>) => socket?.emit('game:stroke', m), [socket]);

  const action = useCallback((kind: string, payload: Record<string, unknown> = {}) => emit('game:action', { ...payload, kind }), [emit]);

  return useMemo(
    () => ({ state, offsetMs, emit, action, subscribeStrokes, subscribeCanvas, sendStroke }),
    [state, offsetMs, emit, action, subscribeStrokes, subscribeCanvas, sendStroke],
  );
}

export type GameRoom = ReturnType<typeof useGameRoom>;

/** segundos que faltam (relógio do servidor) */
export function useCountdown(endsAt: number | null | undefined, offsetMs: number) {
  const calc = () => (endsAt ? Math.max(0, endsAt - (Date.now() + offsetMs)) : 0);
  const [left, setLeft] = useState(calc);
  useEffect(() => {
    setLeft(calc());
    if (!endsAt) return;
    const t = window.setInterval(() => setLeft(calc()), 200);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endsAt, offsetMs]);
  return left;
}

// ------------------------------------------------------------ sons (sintetizados, baixinhos)
let sfxCtx: AudioContext | null = null;
let sfxOn = (() => {
  try {
    return localStorage.getItem('waver_games_sfx') !== '0';
  } catch {
    return true;
  }
})();
let sfxSilenced = false;

export const gameSfx = {
  get enabled() {
    return sfxOn;
  },
  setEnabled(v: boolean) {
    sfxOn = v;
    try {
      localStorage.setItem('waver_games_sfx', v ? '1' : '0');
    } catch {}
  },
  /** ensurdecido na call: nada de som */
  setSilenced(v: boolean) {
    sfxSilenced = v;
  },
  play(kind: 'tick' | 'pop' | 'good' | 'bad' | 'win' | 'drop' | 'roll' | 'spin' | 'whoosh' | 'alarm') {
    if (!sfxOn || sfxSilenced) return;
    try {
      if (!sfxCtx) sfxCtx = new AudioContext();
      const ctx = sfxCtx;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const t0 = ctx.currentTime;
      const tone = (freq: number, at: number, dur: number, type: OscillatorType = 'sine', vol = 0.12, slideTo?: number) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = type;
        o.frequency.setValueAtTime(freq, t0 + at);
        if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + at + dur);
        g.gain.setValueAtTime(0.0001, t0 + at);
        g.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
        o.connect(g).connect(ctx.destination);
        o.start(t0 + at);
        o.stop(t0 + at + dur + 0.02);
      };
      switch (kind) {
        case 'tick':
          tone(1200, 0, 0.05, 'square', 0.04);
          break;
        case 'pop':
          tone(520, 0, 0.09, 'sine', 0.1, 900);
          break;
        case 'good':
          tone(660, 0, 0.12, 'triangle', 0.12);
          tone(990, 0.09, 0.18, 'triangle', 0.12);
          break;
        case 'bad':
          tone(240, 0, 0.22, 'sawtooth', 0.05, 150);
          break;
        case 'win':
          [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.1, 0.26, 'triangle', 0.11));
          break;
        case 'drop':
          tone(300, 0, 0.12, 'sine', 0.14, 120);
          break;
        case 'roll':
          for (let i = 0; i < 6; i++) tone(180 + Math.random() * 260, i * 0.06, 0.04, 'square', 0.035);
          break;
        case 'spin':
          tone(900, 0, 0.025, 'square', 0.03);
          break;
        case 'whoosh':
          tone(200, 0, 0.3, 'sine', 0.06, 900);
          break;
        case 'alarm':
          tone(880, 0, 0.12, 'square', 0.06);
          tone(660, 0.14, 0.12, 'square', 0.06);
          break;
      }
    } catch {
      // sem áudio: o jogo segue mudo
    }
  },
};

export function normGuess(s: string) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}
