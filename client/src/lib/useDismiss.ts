import { RefObject, useEffect, useRef } from 'react';

/**
 * Fecha uma mini aba (seletor de emoji, GIFs, menus, popovers) ao clicar fora dela ou apertar Esc.
 * `refs`: a aba e o botão que a abre (clicar no botão continua alternando, sem fechar e reabrir na hora).
 * Também ignora cliques dentro de elementos marcados com `data-dismiss-ignore` (ex.: menus em portal).
 * `opts.scope`: para menus gerados em lista (um por card), marque o botão e a aba com
 * `data-dismiss-scope="<scope>"` em vez de passar refs.
 */
export function useDismiss(
  open: boolean,
  onClose: () => void,
  refs: Array<RefObject<HTMLElement | null>>,
  opts: { escape?: boolean; scope?: string } = {}
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const refsRef = useRef(refs);
  refsRef.current = refs;
  const escape = opts.escape !== false;
  const scope = opts.scope || '';

  useEffect(() => {
    if (!open) return;
    const inside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return true;
      if (!target.isConnected) return true; // o clique removeu o próprio elemento (ex.: trocou de aba lá dentro)
      if (target instanceof Element && target.closest('[data-dismiss-ignore]')) return true;
      if (scope && target instanceof Element && target.closest(`[data-dismiss-scope="${scope}"]`)) return true;
      return refsRef.current.some((r) => r.current && r.current.contains(target));
    };
    const onDown = (e: PointerEvent) => {
      if (!inside(e.target)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (escape && e.key === 'Escape') closeRef.current();
    };
    // captura: funciona mesmo quando algo lá fora para a propagação do clique
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, escape, scope]);
}
