import type React from 'react';
import type { GameRoom, GameState } from '../../lib/games';

export interface GameViewProps {
  st: GameState;
  room: GameRoom;
  selfSid: string;
  /** ms até o fim da fase (relógio do servidor) */
  leftMs: number;
  isHost: boolean;
  isPlayer: boolean;
  /** manda a ação; devolve false (e mostra o motivo) se o servidor recusar */
  act: (kind: string, payload?: Record<string, unknown>) => Promise<boolean>;
  fireConfetti: () => void;
  /** placar para o jogo pôr no próprio layout (o painel não mostra a coluna dele) */
  side?: React.ReactNode;
}
