'use strict';
// Jogos da call. O servidor sorteia, conta o tempo, dá os pontos e guarda o que é segredo de cada um
// (a palavra de quem desenha, a resposta do quiz, quem é o impostor, as respostas do Stop até a rodada fechar).
// Usado pelo servidor (server/index.js) e pelas chamadas diretas da rede local (electron/lanPeerMessenger.js).
// A sala do jogo é sempre a call em que a pessoa está: nada de channelId vindo do cliente.
const crypto = require('node:crypto');
const DATA = require('./gameData.cjs');

const MAX_PLAYERS = 16;
const now = () => Date.now();
const rnd = (n) => (n > 1 ? crypto.randomInt(n) : 0);
const newId = () => crypto.randomBytes(6).toString('hex');
const pick = (arr) => arr[rnd(arr.length)];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// "Árvore", "arvore " e "ÁRVORE" contam igual; hífen vira espaço
function norm(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[-_.]/g, ' ')
    .replace(/[^a-z0-9 ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampStr(s, n) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, n);
}

function clampInt(v, min, max, def) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

const oneOf = (v, list, def) => (list.includes(v) ? v : def);

// distância de edição, só para dizer "quase!" (para cedo quando passa de 1)
function nearOne(a, b) {
  if (a === b) return false;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) === 1;
}

// ===================================================================== Jogo da velha
const TTT_LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

const ttt = {
  label: 'Jogo da velha',
  min: 2,
  max: 2,
  options: () => ({}),
  begin(G) {
    const [a, b] = [...G.players.keys()];
    G.data = { board: Array(9).fill(null), marks: { X: a, O: b }, turn: 'X', starter: 'X', winner: null, line: null, series: { X: 0, O: 0, draw: 0 }, last: null };
    G.round = 1;
    G.phase = 'playing';
    G.endsAt = null;
  },
  action(G, sid, a) {
    const d = G.data;
    if (a.kind === 'move') {
      if (G.phase !== 'playing') return 'A partida acabou.';
      const mark = d.marks.X === sid ? 'X' : d.marks.O === sid ? 'O' : null;
      if (!mark) return 'Você está assistindo esta partida.';
      if (mark !== d.turn) return 'Espere a sua vez.';
      const cell = clampInt(a.cell, -1, 8, -1);
      if (cell < 0 || d.board[cell]) return 'Essa casa já está ocupada.';
      d.board[cell] = mark;
      d.last = cell;
      const line = TTT_LINES.find(([x, y, z]) => d.board[x] && d.board[x] === d.board[y] && d.board[x] === d.board[z]);
      if (line) {
        d.winner = mark;
        d.line = line;
        d.series[mark]++;
        const p = G.players.get(sid);
        if (p) p.score += 1;
        G.phase = 'roundover';
      } else if (d.board.every(Boolean)) {
        d.winner = 'draw';
        d.series.draw++;
        G.phase = 'roundover';
      } else d.turn = mark === 'X' ? 'O' : 'X';
      return undefined;
    }
    if (a.kind === 'rematch') {
      if (G.phase !== 'roundover') return 'A partida ainda está rolando.';
      if (sid !== d.marks.X && sid !== d.marks.O && sid !== G.hostSid) return 'Só quem está jogando pede revanche.';
      d.starter = d.starter === 'X' ? 'O' : 'X';
      Object.assign(d, { board: Array(9).fill(null), turn: d.starter, winner: null, line: null, last: null });
      G.round++;
      G.phase = 'playing';
      return undefined;
    }
    return 'Ação desconhecida.';
  },
  pub: (G) => G.data,
  priv: (G, sid) => ({ mark: G.data?.marks?.X === sid ? 'X' : G.data?.marks?.O === sid ? 'O' : null }),
  onLeave(G, sid, E) {
    if (sid === G.data?.marks?.X || sid === G.data?.marks?.O) E.over(G, 'Partida encerrada: um dos jogadores saiu.');
  },
};

// ===================================================================== Quatro em linha
const C4_COLS = 7;
const C4_ROWS = 6;

function c4Line(board, r, c, disc) {
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    const cells = [r * C4_COLS + c];
    for (const s of [1, -1]) {
      let rr = r + dr * s;
      let cc = c + dc * s;
      while (rr >= 0 && rr < C4_ROWS && cc >= 0 && cc < C4_COLS && board[rr * C4_COLS + cc] === disc) {
        cells.push(rr * C4_COLS + cc);
        rr += dr * s;
        cc += dc * s;
      }
    }
    if (cells.length >= 4) return cells;
  }
  return null;
}

const c4 = {
  label: 'Quatro em linha',
  min: 2,
  max: 2,
  options: () => ({}),
  begin(G) {
    const [a, b] = [...G.players.keys()];
    G.data = { cols: C4_COLS, rows: C4_ROWS, board: Array(C4_COLS * C4_ROWS).fill(null), discs: { A: a, B: b }, turn: 'A', starter: 'A', winner: null, line: null, series: { A: 0, B: 0, draw: 0 }, last: null };
    G.round = 1;
    G.phase = 'playing';
    G.endsAt = null;
  },
  action(G, sid, a) {
    const d = G.data;
    if (a.kind === 'drop') {
      if (G.phase !== 'playing') return 'A partida acabou.';
      const disc = d.discs.A === sid ? 'A' : d.discs.B === sid ? 'B' : null;
      if (!disc) return 'Você está assistindo esta partida.';
      if (disc !== d.turn) return 'Espere a sua vez.';
      const col = clampInt(a.col, -1, C4_COLS - 1, -1);
      if (col < 0) return 'Coluna inválida.';
      let row = -1;
      for (let r = C4_ROWS - 1; r >= 0; r--) {
        if (!d.board[r * C4_COLS + col]) {
          row = r;
          break;
        }
      }
      if (row < 0) return 'Essa coluna está cheia.';
      d.board[row * C4_COLS + col] = disc;
      d.last = row * C4_COLS + col;
      const line = c4Line(d.board, row, col, disc);
      if (line) {
        d.winner = disc;
        d.line = line;
        d.series[disc]++;
        const p = G.players.get(sid);
        if (p) p.score += 1;
        G.phase = 'roundover';
      } else if (d.board.every(Boolean)) {
        d.winner = 'draw';
        d.series.draw++;
        G.phase = 'roundover';
      } else d.turn = disc === 'A' ? 'B' : 'A';
      return undefined;
    }
    if (a.kind === 'rematch') {
      if (G.phase !== 'roundover') return 'A partida ainda está rolando.';
      if (sid !== d.discs.A && sid !== d.discs.B && sid !== G.hostSid) return 'Só quem está jogando pede revanche.';
      d.starter = d.starter === 'A' ? 'B' : 'A';
      Object.assign(d, { board: Array(C4_COLS * C4_ROWS).fill(null), turn: d.starter, winner: null, line: null, last: null });
      G.round++;
      G.phase = 'playing';
      return undefined;
    }
    return 'Ação desconhecida.';
  },
  pub: (G) => G.data,
  priv: (G, sid) => ({ disc: G.data?.discs?.A === sid ? 'A' : G.data?.discs?.B === sid ? 'B' : null }),
  onLeave(G, sid, E) {
    if (sid === G.data?.discs?.A || sid === G.data?.discs?.B) E.over(G, 'Partida encerrada: um dos jogadores saiu.');
  },
};

// ===================================================================== Dados e roleta
const dice = {
  label: 'Dados e roleta',
  min: 1,
  lateJoin: true,
  noLobby: true,
  options: () => ({}),
  begin(G, E) {
    G.data = { history: [], wheel: E.memberNames(G).slice(0, 16), spin: null, roll: null, lastAt: 0 };
    if (G.data.wheel.length < 2) G.data.wheel = ['Sim', 'Não'];
    G.phase = 'playing';
    G.endsAt = null;
  },
  action(G, sid, a, E) {
    const d = G.data;
    const p = G.players.get(sid);
    if (a.kind === 'roll' || a.kind === 'spin') {
      if (now() - d.lastAt < 1200) return 'Calma: espere o último sorteio parar.';
      d.lastAt = now();
    }
    if (a.kind === 'roll') {
      const count = clampInt(a.count, 1, 6, 2);
      const sides = oneOf(Number(a.sides), [4, 6, 8, 10, 12, 20, 100], 6);
      const values = Array.from({ length: count }, () => rnd(sides) + 1);
      const total = values.reduce((s, v) => s + v, 0);
      d.roll = { id: newId(), by: sid, name: p.name, color: p.color, count, sides, values, total, at: now() };
      d.history.unshift({ id: d.roll.id, kind: 'roll', name: p.name, color: p.color, text: `${count}d${sides}: ${values.join(' + ')}${count > 1 ? ` = ${total}` : ''}`, at: now() });
    } else if (a.kind === 'spin') {
      if (d.wheel.length < 2) return 'Coloque pelo menos 2 opções na roleta.';
      const index = rnd(d.wheel.length);
      d.spin = { id: newId(), by: sid, name: p.name, color: p.color, index, label: d.wheel[index], options: d.wheel.slice(), at: now() };
      d.history.unshift({ id: d.spin.id, kind: 'spin', name: p.name, color: p.color, text: `Roleta: ${d.wheel[index]}`, at: now() });
    } else if (a.kind === 'wheel') {
      const opts = Array.isArray(a.options) ? a.options.map((s) => clampStr(s, 28)).filter(Boolean).slice(0, 16) : [];
      if (opts.length < 2) return 'A roleta precisa de pelo menos 2 opções.';
      d.wheel = opts;
      d.spin = null;
    } else if (a.kind === 'wheel-members') {
      const names = E.memberNames(G).slice(0, 16);
      if (names.length < 2) return 'Precisa de pelo menos 2 pessoas na call para isso.';
      d.wheel = names;
      d.spin = null;
    } else return 'Ação desconhecida.';
    d.history = d.history.slice(0, 14);
    return undefined;
  },
  pub: (G) => G.data,
  priv: () => null,
};

// ===================================================================== Quiz relâmpago
function parseQuizText(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const parts = line.split('|').map((s) => clampStr(s, 90)).filter(Boolean);
    if (parts.length < 3) continue;
    const q = clampStr(parts[0], 160);
    const answers = parts.slice(1, 5);
    if (new Set(answers.map(norm)).size !== answers.length) continue;
    out.push({ q, a: answers });
    if (out.length >= 50) break;
  }
  return out;
}

function quizNext(G, E) {
  const d = G.data;
  const S = G.secret;
  d.qi++;
  G.round = d.qi + 1;
  if (d.qi >= S.questions.length) return E.over(G);
  const Q = S.questions[d.qi];
  d.question = { q: Q.q, cat: Q.cat, options: Q.options };
  d.reveal = null;
  d.answered = [];
  S.answers = new Map();
  d.startedAt = now();
  E.phase(G, 'question', G.options.seconds * 1000, () => quizReveal(G, E));
  return undefined;
}

function quizReveal(G, E) {
  const d = G.data;
  const S = G.secret;
  const Q = S.questions[d.qi];
  const total = G.options.seconds * 1000;
  const counts = Q.options.map(() => 0);
  const gains = {};
  for (const [sid, ans] of S.answers) {
    counts[ans.choice]++;
    if (ans.choice === Q.correct) {
      const left = Math.max(0, total - (ans.at - d.startedAt));
      const streak = (d.streak[sid] || 0) + 1;
      d.streak[sid] = streak;
      const pts = 500 + Math.round((500 * left) / total) + Math.min(250, (streak - 1) * 50);
      gains[sid] = pts;
      E.addScore(G, sid, pts);
    } else d.streak[sid] = 0;
  }
  for (const sid of G.players.keys()) if (!S.answers.has(sid)) d.streak[sid] = 0;
  d.reveal = { correct: Q.correct, counts, gains, choices: Object.fromEntries([...S.answers].map(([s, a]) => [s, a.choice])) };
  E.phase(G, 'reveal', 5200, () => quizNext(G, E));
}

const quiz = {
  label: 'Quiz relâmpago',
  min: 1,
  lateJoin: true,
  options(raw, G) {
    if (typeof raw.customText === 'string') {
      const text = String(raw.customText).slice(0, 8000);
      G.secret.opt = { ...(G.secret.opt || {}), customText: text, custom: parseQuizText(text) };
    }
    return {
      count: oneOf(Number(raw.count), [5, 10, 15, 20], 10),
      seconds: oneOf(Number(raw.seconds), [10, 15, 20, 30], 15),
      source: oneOf(raw.source, ['bank', 'custom', 'mix'], 'bank'),
      customCount: G.secret.opt?.custom?.length || 0,
    };
  },
  begin(G, E) {
    const o = G.options;
    const bank = shuffle(DATA.QUIZ_BANK).map(([q, ok, w1, w2, w3, cat]) => ({ q, answers: [ok, w1, w2, w3], cat }));
    const custom = shuffle(G.secret.opt?.custom || []).map((c) => ({ q: c.q, answers: c.a, cat: 'Do grupo' }));
    let pool;
    if (o.source === 'custom') pool = custom;
    else if (o.source === 'mix') pool = shuffle([...custom, ...bank.slice(0, Math.max(0, o.count - Math.min(custom.length, Math.ceil(o.count / 2))))]);
    else pool = bank;
    pool = pool.slice(0, o.count);
    if (!pool.length) return 'Escreva pelo menos uma pergunta (ou use as perguntas do app).';
    G.secret.questions = pool.map((item) => {
      const order = shuffle(item.answers.map((_, i) => i));
      return { q: item.q, cat: item.cat, options: order.map((i) => item.answers[i]), correct: order.indexOf(0) };
    });
    G.data = { qi: -1, question: null, answered: [], reveal: null, streak: {}, startedAt: 0 };
    G.totalRounds = pool.length;
    E.phase(G, 'countdown', 3200, () => quizNext(G, E));
    return undefined;
  },
  action(G, sid, a, E) {
    const d = G.data;
    const S = G.secret;
    if (a.kind === 'answer') {
      if (G.phase !== 'question') return 'Espere a próxima pergunta.';
      if (S.answers.has(sid)) return 'Você já respondeu.';
      const choice = clampInt(a.choice, -1, d.question.options.length - 1, -1);
      if (choice < 0) return 'Resposta inválida.';
      S.answers.set(sid, { choice, at: now() });
      d.answered.push(sid);
      if ([...G.players.keys()].every((s) => S.answers.has(s))) quizReveal(G, E);
      return undefined;
    }
    if (a.kind === 'skip') {
      if (sid !== G.hostSid) return 'Só quem abriu o jogo pode pular.';
      if (G.phase === 'question') quizReveal(G, E);
      else if (G.phase === 'reveal' || G.phase === 'countdown') quizNext(G, E);
      return undefined;
    }
    return 'Ação desconhecida.';
  },
  pub: (G) => G.data,
  priv(G, sid) {
    return {
      myChoice: G.secret.answers?.get(sid)?.choice ?? null,
      // só antes/depois da partida (durante, nem quem escreveu precisa receber de novo)
      customText: sid === G.hostSid && (G.phase === 'lobby' || G.phase === 'over') ? G.secret.opt?.customText || '' : undefined,
    };
  },
  onLeave(G, sid, E) {
    if (G.phase === 'question' && G.players.size && [...G.players.keys()].every((s) => G.secret.answers?.has(s))) quizReveal(G, E);
  },
};

// ===================================================================== Stop / Adedonha
const stopValid = (v, letter) => {
  const n = norm(v);
  return n.length >= 2 && n[0] === norm(letter);
};

function stopNextRound(G, E) {
  const d = G.data;
  G.round++;
  if (G.round > G.totalRounds) return E.over(G);
  const free = DATA.STOP_LETTERS.filter((l) => !d.used.includes(l));
  d.letter = pick(free.length ? free : DATA.STOP_LETTERS);
  d.used.push(d.letter);
  G.secret.answers = new Map();
  G.secret.votes = new Map();
  Object.assign(d, { filled: {}, stoppedBy: null, review: null, results: null });
  E.phase(G, 'countdown', 3600, () => {
    E.phase(G, 'writing', G.options.seconds * 1000, () => stopClose(G, E));
  });
  return undefined;
}

function stopClose(G, E) {
  const d = G.data;
  const answers = {};
  const auto = {};
  for (const sid of G.players.keys()) {
    const vals = G.secret.answers.get(sid) || [];
    answers[sid] = d.cats.map((_, i) => clampStr(vals[i], 40));
    auto[sid] = answers[sid].map((v) => stopValid(v, d.letter));
  }
  d.review = { answers, auto, votes: {}, contested: {}, ready: [] };
  G.secret.votes = new Map();
  E.phase(G, 'review', 75_000, () => stopScore(G, E));
}

function stopScore(G, E) {
  const d = G.data;
  const rv = d.review;
  const res = {};
  const valid = (sid, ci) => Boolean(rv.auto[sid]?.[ci]) && !rv.contested[`${sid}|${ci}`];
  const sids = Object.keys(rv.answers);
  for (let ci = 0; ci < d.cats.length; ci++) {
    const groups = new Map();
    for (const sid of sids) {
      if (!valid(sid, ci)) continue;
      const k = norm(rv.answers[sid][ci]);
      groups.set(k, (groups.get(k) || 0) + 1);
    }
    for (const sid of sids) {
      if (!res[sid]) res[sid] = { points: [], total: 0 };
      const pts = valid(sid, ci) ? (groups.get(norm(rv.answers[sid][ci])) > 1 ? 5 : 10) : 0;
      res[sid].points[ci] = pts;
      res[sid].total += pts;
    }
  }
  for (const [sid, r] of Object.entries(res)) E.addScore(G, sid, r.total);
  d.results = res;
  E.phase(G, 'roundscore', 8000, () => stopNextRound(G, E));
}

const stop = {
  label: 'Stop',
  min: 1,
  lateJoin: true,
  options(raw) {
    let cats = Array.isArray(raw.categories) ? raw.categories.map((s) => clampStr(s, 28)).filter(Boolean) : [];
    cats = [...new Map(cats.map((c) => [norm(c), c])).values()].slice(0, 10);
    if (cats.length < 3) cats = DATA.STOP_CATEGORIES.slice(0, 6);
    return {
      rounds: oneOf(Number(raw.rounds), [3, 5, 7], 3),
      seconds: oneOf(Number(raw.seconds), [60, 90, 120, 180], 90),
      categories: cats,
    };
  },
  begin(G, E) {
    G.data = { letter: null, used: [], cats: G.options.categories, filled: {}, stoppedBy: null, review: null, results: null };
    G.round = 0;
    G.totalRounds = G.options.rounds;
    return stopNextRound(G, E);
  },
  action(G, sid, a, E) {
    const d = G.data;
    const S = G.secret;
    if (a.kind === 'answers') {
      if (G.phase !== 'writing' && G.phase !== 'stopping') return { quiet: true };
      const vals = Array.isArray(a.values) ? a.values.slice(0, d.cats.length).map((v) => clampStr(v, 40)) : [];
      S.answers.set(sid, vals);
      const filled = vals.filter(Boolean).length;
      if (d.filled[sid] === filled) return { quiet: true };
      d.filled[sid] = filled;
      return undefined;
    }
    if (a.kind === 'stop') {
      if (G.phase !== 'writing') return 'Agora não dá para pedir Stop.';
      const vals = Array.isArray(a.values) ? a.values.slice(0, d.cats.length).map((v) => clampStr(v, 40)) : S.answers.get(sid) || [];
      S.answers.set(sid, vals);
      d.filled[sid] = vals.filter(Boolean).length;
      if (d.cats.some((_, i) => !vals[i])) return 'Preencha todas as categorias para pedir Stop.';
      const p = G.players.get(sid);
      d.stoppedBy = { sid, name: p?.name || 'Alguém', color: p?.color || '#5865f2' };
      E.phase(G, 'stopping', 4000, () => stopClose(G, E));
      return undefined;
    }
    if (a.kind === 'vote') {
      if (G.phase !== 'review') return 'A conferência já acabou.';
      const target = String(a.target || '');
      const ci = clampInt(a.ci, -1, d.cats.length - 1, -1);
      if (!d.review.answers[target] || ci < 0 || target === sid) return 'Não dá para contestar essa resposta.';
      const key = `${target}|${ci}`;
      if (!S.votes.has(key)) S.votes.set(key, new Set());
      const set = S.votes.get(key);
      if (set.has(sid)) set.delete(sid);
      else set.add(sid);
      const others = Math.max(1, G.players.size - 1);
      d.review.votes[key] = set.size;
      d.review.contested[key] = set.size * 2 > others;
      return undefined;
    }
    if (a.kind === 'ready') {
      if (G.phase !== 'review') return undefined;
      const r = d.review.ready;
      if (r.includes(sid)) d.review.ready = r.filter((s) => s !== sid);
      else r.push(sid);
      if ([...G.players.keys()].every((s) => d.review.ready.includes(s))) stopScore(G, E);
      return undefined;
    }
    if (a.kind === 'skip') {
      if (sid !== G.hostSid) return 'Só quem abriu o jogo pode avançar.';
      if (G.phase === 'writing') E.phase(G, 'stopping', 3000, () => stopClose(G, E));
      else if (G.phase === 'review') stopScore(G, E);
      else if (G.phase === 'roundscore') stopNextRound(G, E);
      return undefined;
    }
    return 'Ação desconhecida.';
  },
  pub: (G) => G.data,
  priv(G, sid) {
    const myVotes = [];
    for (const [key, set] of G.secret.votes || []) if (set.has(sid)) myVotes.push(key);
    return { answers: G.secret.answers?.get(sid) || [], myVotes };
  },
  onLeave(G, sid, E) {
    if (G.phase === 'review' && G.players.size && [...G.players.keys()].every((s) => G.data.review.ready.includes(s))) stopScore(G, E);
  },
};

// ===================================================================== Impostor da palavra
function impostorNext(G, E) {
  const d = G.data;
  const S = G.secret;
  G.round++;
  if (G.round > G.totalRounds) return E.over(G);
  const sids = [...G.players.keys()];
  if (sids.length < 3) return E.over(G, 'O impostor precisa de pelo menos 3 pessoas.');
  const keys = Object.keys(DATA.IMPOSTOR_CATEGORIES);
  const catKey = G.options.category === 'mix' ? pick(keys) : G.options.category;
  const cat = DATA.IMPOSTOR_CATEGORIES[catKey];
  const fresh = cat.words.filter((w) => !S.used.has(w));
  const word = pick(fresh.length ? fresh : cat.words);
  S.used.add(word);
  S.word = word;
  S.impostorSid = pick(sids);
  S.impostorName = G.players.get(S.impostorSid)?.name || 'Alguém';
  S.votes = new Map();
  S.guess = null;
  Object.assign(d, { category: cat.label, order: shuffle(sids), voted: [], readyVote: [], result: null });
  E.phase(G, 'roles', 7000, () => {
    E.phase(G, 'talk', G.options.talkSeconds * 1000, () => impostorVoting(G, E));
  });
  return undefined;
}

function impostorVoting(G, E) {
  E.phase(G, 'voting', 40_000, () => impostorResolve(G, E));
}

function impostorResolve(G, E) {
  const S = G.secret;
  const tally = {};
  for (const target of S.votes.values()) tally[target] = (tally[target] || 0) + 1;
  const top = Math.max(0, ...Object.values(tally));
  const leaders = Object.keys(tally).filter((s) => tally[s] === top);
  const ejected = top > 0 && leaders.length === 1 ? leaders[0] : null;
  G.data.tally = tally;
  if (ejected && ejected === S.impostorSid && G.players.has(S.impostorSid)) {
    G.data.ejected = ejected;
    E.phase(G, 'guess', 25_000, () => impostorFinal(G, E, { caught: true, ejected }));
    return;
  }
  impostorFinal(G, E, { caught: false, ejected });
}

function impostorFinal(G, E, { caught, ejected, left = false }) {
  const d = G.data;
  const S = G.secret;
  const guessedRight = caught && Boolean(S.guess) && norm(S.guess) === norm(S.word);
  const crew = d.order.filter((s) => s !== S.impostorSid && G.players.has(s));
  if (!left) {
    if (!caught) E.addScore(G, S.impostorSid, 3);
    else if (guessedRight) E.addScore(G, S.impostorSid, 2);
    else {
      for (const s of crew) E.addScore(G, s, S.votes.get(s) === S.impostorSid ? 2 : 1);
    }
  }
  const imp = G.players.get(S.impostorSid);
  d.result = {
    impostorSid: S.impostorSid,
    impostorName: imp?.name || S.impostorName || 'Alguém',
    word: S.word,
    caught,
    left,
    ejected: ejected || null,
    guess: S.guess,
    guessedRight,
    tally: d.tally || {},
    votes: Object.fromEntries(S.votes),
  };
  E.phase(G, 'result', 9000, () => impostorNext(G, E));
}

const impostor = {
  label: 'Impostor da palavra',
  min: 3,
  lateJoin: true,
  options(raw) {
    return {
      category: oneOf(raw.category, ['mix', ...Object.keys(DATA.IMPOSTOR_CATEGORIES)], 'mix'),
      rounds: oneOf(Number(raw.rounds), [3, 5, 7], 5),
      talkSeconds: oneOf(Number(raw.talkSeconds), [60, 90, 120, 180], 90),
    };
  },
  begin(G, E) {
    G.secret.used = new Set();
    G.data = { category: '', order: [], voted: [], readyVote: [], result: null, tally: null, ejected: null };
    G.round = 0;
    G.totalRounds = G.options.rounds;
    return impostorNext(G, E);
  },
  action(G, sid, a, E) {
    const d = G.data;
    const S = G.secret;
    const inRound = d.order.includes(sid);
    if (a.kind === 'ready-vote') {
      if (G.phase !== 'talk' || !inRound) return undefined;
      d.readyVote = d.readyVote.includes(sid) ? d.readyVote.filter((s) => s !== sid) : [...d.readyVote, sid];
      const alive = d.order.filter((s) => G.players.has(s)).length;
      if (d.readyVote.length * 2 > alive) impostorVoting(G, E);
      return undefined;
    }
    if (a.kind === 'skip') {
      if (sid !== G.hostSid) return 'Só quem abriu o jogo pode avançar.';
      if (G.phase === 'roles' || G.phase === 'talk') impostorVoting(G, E);
      else if (G.phase === 'voting') impostorResolve(G, E);
      else if (G.phase === 'result') impostorNext(G, E);
      return undefined;
    }
    if (a.kind === 'vote') {
      if (G.phase !== 'voting') return 'A votação não está aberta.';
      if (!inRound) return 'Você entra na próxima rodada.';
      const target = String(a.target || '');
      if (!d.order.includes(target) || target === sid || !G.players.has(target)) return 'Voto inválido.';
      S.votes.set(sid, target);
      d.voted = [...S.votes.keys()];
      if (d.order.filter((s) => G.players.has(s)).every((s) => S.votes.has(s))) impostorResolve(G, E);
      return undefined;
    }
    if (a.kind === 'guess') {
      if (G.phase !== 'guess' || sid !== S.impostorSid) return 'Só o impostor chuta agora.';
      S.guess = clampStr(a.word, 40);
      if (!S.guess) return 'Escreva a palavra.';
      impostorFinal(G, E, { caught: true, ejected: S.impostorSid });
      return undefined;
    }
    return 'Ação desconhecida.';
  },
  pub: (G) => G.data,
  priv(G, sid) {
    const S = G.secret;
    const d = G.data;
    if (!d?.order?.includes(sid) || G.phase === 'lobby' || G.phase === 'over') return { role: d?.order?.length ? 'waiting' : null };
    const base = { myVote: S.votes?.get(sid) || null, category: d.category };
    if (sid === S.impostorSid) return { ...base, role: 'impostor' };
    return { ...base, role: 'crew', word: S.word };
  },
  onLeave(G, sid, E) {
    const S = G.secret;
    const d = G.data;
    if (!d.order.includes(sid) || G.phase === 'result') return;
    if (sid === S.impostorSid) {
      impostorFinal(G, E, { caught: false, ejected: null, left: true });
      return;
    }
    S.votes.delete(sid);
    for (const [voter, target] of S.votes) if (target === sid) S.votes.delete(voter);
    d.voted = [...S.votes.keys()];
    d.readyVote = d.readyVote.filter((s) => s !== sid);
    if (G.phase === 'voting' && d.order.filter((s) => G.players.has(s)).every((s) => S.votes.has(s))) impostorResolve(G, E);
  },
};

// ===================================================================== Desenhe e adivinhe
function drawPool(G) {
  const pack = G.options.pack;
  const custom = G.secret.opt?.customWords || [];
  if (pack === 'custom' && custom.length >= 3) return custom;
  if (pack === 'facil') return DATA.DRAW_WORDS.facil;
  if (pack === 'medio') return DATA.DRAW_WORDS.medio;
  return [...DATA.DRAW_WORDS.facil, ...DATA.DRAW_WORDS.medio, ...(pack === 'custom' ? custom : [])];
}

const isLetter = (ch) => !/[\s-]/.test(ch);

function drawMask(word, revealed) {
  return Array.from(word)
    .map((ch, i) => (!isLetter(ch) ? ch : revealed.has(i) ? ch : '_'))
    .join('');
}

function drawChat(G, entry) {
  const S = G.secret;
  S.chat.push({ id: newId(), at: now(), ...entry });
  if (S.chat.length > 60) S.chat.splice(0, S.chat.length - 60);
}

function drawNextTurn(G, E) {
  const d = G.data;
  const S = G.secret;
  if (G.players.size < 2) return E.over(G, 'Desenhe e adivinhe precisa de pelo menos 2 pessoas.');
  let found = false;
  for (let guard = 0; guard < 64; guard++) {
    d.turn++;
    if (d.turn >= d.order.length) {
      G.round++;
      if (G.round > G.totalRounds) return E.over(G);
      d.order = [...d.order.filter((s) => G.players.has(s)), ...[...G.players.keys()].filter((s) => !d.order.includes(s))];
      d.turn = 0;
    }
    if (G.players.has(d.order[d.turn])) {
      found = true;
      break;
    }
  }
  if (!found) return E.over(G);
  const drawer = G.players.get(d.order[d.turn]);
  const pool = drawPool(G).filter((w) => !S.used.has(w));
  const choices = shuffle(pool.length >= 3 ? pool : drawPool(G)).slice(0, 3);
  Object.assign(S, { choices, word: null, revealed: new Set(), turnGains: {}, strokes: [], points: 0 });
  Object.assign(d, { drawerSid: drawer.sid, drawerName: drawer.name, drawerColor: drawer.color, mask: null, wordLen: 0, guessed: [], reveal: null, turnId: newId() });
  E.emitRoom(G, 'game:canvas', { op: 'clear', turnId: d.turnId });
  drawChat(G, { kind: 'system', text: `${drawer.name} vai desenhar agora.` });
  E.phase(G, 'choosing', 12_000, () => drawChoose(G, E, pick(S.choices)));
  return undefined;
}

function drawChoose(G, E, word) {
  const d = G.data;
  const S = G.secret;
  S.word = word;
  S.used.add(word);
  d.mask = drawMask(word, S.revealed);
  d.wordLen = Array.from(word).filter(isLetter).length;
  d.drawStart = now();
  const total = G.options.seconds * 1000;
  E.phase(G, 'drawing', total, () => drawEndTurn(G, E, 'time'));
  const letters = Array.from(word)
    .map((ch, i) => (isLetter(ch) ? i : -1))
    .filter((i) => i >= 0);
  const maxReveal = letters.length >= 4 ? Math.floor(letters.length / 3) : 0;
  [0.45, 0.65, 0.82].slice(0, maxReveal).forEach((frac) => {
    E.after(G, Math.round(total * frac), () => {
      if (G.phase !== 'drawing') return;
      const hidden = letters.filter((i) => !S.revealed.has(i));
      if (hidden.length <= 1) return;
      S.revealed.add(pick(hidden));
      d.mask = drawMask(S.word, S.revealed);
    });
  });
}

function drawEndTurn(G, E, reason) {
  const d = G.data;
  const S = G.secret;
  if (!S.word && S.choices?.length) S.word = S.choices[0];
  d.reveal = { word: S.word, gains: S.turnGains, guessed: d.guessed.length, reason };
  d.mask = S.word;
  drawChat(G, { kind: 'system', text: `A palavra era "${S.word}".` });
  E.phase(G, 'turnover', 5500, () => drawNextTurn(G, E));
}

const draw = {
  label: 'Desenhe e adivinhe',
  min: 2,
  lateJoin: true,
  options(raw, G) {
    if (typeof raw.customWords === 'string') {
      const text = String(raw.customWords).slice(0, 6000);
      const words = [...new Map(text.split(/[,;\n]/).map((w) => clampStr(w, 30)).filter((w) => norm(w).length >= 2).map((w) => [norm(w), w])).values()].slice(0, 300);
      G.secret.opt = { ...(G.secret.opt || {}), customText: text, customWords: words };
    }
    return {
      rounds: oneOf(Number(raw.rounds), [1, 2, 3, 4], 2),
      seconds: oneOf(Number(raw.seconds), [60, 80, 100, 120], 80),
      pack: oneOf(raw.pack, ['facil', 'medio', 'mix', 'custom'], 'mix'),
      customCount: G.secret.opt?.customWords?.length || 0,
    };
  },
  begin(G, E) {
    G.secret.used = new Set();
    G.secret.chat = [];
    G.data = { order: shuffle([...G.players.keys()]), turn: -1, drawerSid: null, drawerName: '', drawerColor: '', mask: null, wordLen: 0, guessed: [], reveal: null, turnId: null, drawStart: 0 };
    G.round = 1;
    G.totalRounds = G.options.rounds;
    return drawNextTurn(G, E);
  },
  onJoinMid(G, sid) {
    if (!G.data.order.includes(sid)) G.data.order.push(sid);
  },
  action(G, sid, a, E) {
    const d = G.data;
    const S = G.secret;
    const p = G.players.get(sid);
    if (a.kind === 'choose') {
      if (G.phase !== 'choosing' || sid !== d.drawerSid) return 'Não é a sua vez de escolher.';
      const i = clampInt(a.index, -1, S.choices.length - 1, -1);
      if (i < 0) return 'Escolha uma das palavras.';
      drawChoose(G, E, S.choices[i]);
      return undefined;
    }
    if (a.kind === 'guess') {
      const text = clampStr(a.text, 60);
      if (!text) return { quiet: true };
      const knows = sid === d.drawerSid || d.guessed.includes(sid);
      if (G.phase !== 'drawing' || knows) {
        // quem já sabe a palavra só conversa com quem também sabe (para não entregar)
        drawChat(G, { kind: 'guess', sid, name: p.name, color: p.color, text, secret: G.phase === 'drawing' && knows });
        return undefined;
      }
      const n = norm(text);
      const w = norm(S.word);
      if (n === w || n.replace(/ /g, '') === w.replace(/ /g, '')) {
        const total = G.options.seconds * 1000;
        const left = Math.max(0, total - (now() - d.drawStart));
        const pts = 50 + Math.round((250 * left) / total) + (d.guessed.length === 0 ? 50 : 0);
        E.addScore(G, sid, pts);
        S.turnGains[sid] = pts;
        E.addScore(G, d.drawerSid, 40);
        S.turnGains[d.drawerSid] = (S.turnGains[d.drawerSid] || 0) + 40;
        d.guessed.push(sid);
        drawChat(G, { kind: 'correct', sid, name: p.name, color: p.color, text: `${p.name} acertou!` });
        const guessers = [...G.players.keys()].filter((s) => s !== d.drawerSid);
        if (guessers.every((s) => d.guessed.includes(s))) drawEndTurn(G, E, 'all');
        return undefined;
      }
      drawChat(G, { kind: 'guess', sid, name: p.name, color: p.color, text });
      if (w.length >= 4 && nearOne(n.replace(/ /g, ''), w.replace(/ /g, ''))) drawChat(G, { kind: 'close', to: sid, text: `"${text}" está quase!` });
      return undefined;
    }
    if (a.kind === 'clear' || a.kind === 'undo') {
      if (G.phase !== 'drawing' || sid !== d.drawerSid) return 'Só quem está desenhando mexe no quadro.';
      if (a.kind === 'clear') {
        S.strokes = [];
        S.points = 0;
        E.emitRoom(G, 'game:canvas', { op: 'clear', turnId: d.turnId });
      } else {
        const last = S.strokes.pop();
        if (last) {
          S.points -= last.pts.length;
          E.emitRoom(G, 'game:canvas', { op: 'undo', id: last.id, turnId: d.turnId });
        }
      }
      return { quiet: true };
    }
    if (a.kind === 'skip') {
      if (sid !== G.hostSid && sid !== d.drawerSid) return 'Só quem abriu o jogo (ou quem desenha) pode pular.';
      if (G.phase === 'choosing' || G.phase === 'drawing') drawEndTurn(G, E, 'skip');
      else if (G.phase === 'turnover') drawNextTurn(G, E);
      return undefined;
    }
    return 'Ação desconhecida.';
  },
  pub: (G) => G.data,
  priv(G, sid) {
    const d = G.data;
    const S = G.secret;
    if (G.phase === 'lobby') return { customText: sid === G.hostSid ? S.opt?.customText || '' : undefined };
    const knows = sid === d.drawerSid || d.guessed?.includes(sid);
    return {
      choices: sid === d.drawerSid && G.phase === 'choosing' ? S.choices : null,
      word: knows && S.word ? S.word : null,
      chat: (S.chat || []).filter((m) => (!m.to || m.to === sid) && (!m.secret || knows || G.phase !== 'drawing')),
      customText: sid === G.hostSid && G.phase === 'over' ? S.opt?.customText || '' : undefined,
    };
  },
  onLeave(G, sid, E) {
    const d = G.data;
    if (sid === d.drawerSid && (G.phase === 'choosing' || G.phase === 'drawing')) {
      drawEndTurn(G, E, 'left');
      return;
    }
    if (G.phase === 'drawing') {
      const guessers = [...G.players.keys()].filter((s) => s !== d.drawerSid);
      if (guessers.length && guessers.every((s) => d.guessed.includes(s))) drawEndTurn(G, E, 'all');
    }
  },
};

const GAMES = { draw, quiz, impostor, stop, ttt, c4, dice };

// ===================================================================== motor
function createGames({ io, getRoom, getChannelOf }) {
  const rooms = new Map(); // channelId -> jogo

  const memberOf = (ch, sid) => getRoom(ch)?.get(sid) || null;

  function makePlayer(ch, sid) {
    const m = memberOf(ch, sid);
    if (!m) return null;
    return {
      sid,
      userId: String(m.userId || ''),
      name: clampStr(m.displayName, 40) || 'Alguém',
      color: typeof m.avatarColor === 'string' ? m.avatarColor : '#5865f2',
      avatarUrl: typeof m.avatarUrl === 'string' ? m.avatarUrl : null,
      score: 0,
    };
  }

  // põe a pessoa no jogo; no meio da partida devolve os pontos de quem caiu e voltou
  function admit(G, ch, sid, running) {
    const pl = makePlayer(ch, sid);
    if (!pl) return false;
    if (running && G.gone?.has(pl.userId)) {
      pl.score = G.gone.get(pl.userId);
      G.gone.delete(pl.userId);
    }
    G.players.set(sid, pl);
    if (running) GAMES[G.type].onJoinMid?.(G, sid, E);
    return true;
  }

  function clearTimers(G) {
    for (const t of G.timers) clearTimeout(t);
    G.timers = [];
  }

  function view(G, sid) {
    const mod = GAMES[G.type];
    return {
      id: G.id,
      type: G.type,
      label: mod.label,
      phase: G.phase,
      hostSid: G.hostSid,
      round: G.round,
      totalRounds: G.totalRounds,
      endsAt: G.endsAt,
      serverNow: now(),
      notice: G.notice,
      seq: G.seq,
      min: mod.min,
      max: mod.max || MAX_PLAYERS,
      lateJoin: Boolean(mod.lateJoin),
      options: G.options,
      players: [...G.players.values()].map(({ sid: s, userId, name, color, avatarUrl, score }) => ({ sid: s, userId, name, color, avatarUrl, score })),
      pub: G.phase === 'lobby' ? null : mod.pub(G),
      me: mod.priv(G, sid) || null,
    };
  }

  function sync(G) {
    if (rooms.get(G.ch) !== G) return;
    G.seq++;
    const room = getRoom(G.ch);
    if (!room) return;
    for (const sid of room.keys()) io.to(sid).emit('game:state', view(G, sid));
  }

  function closeGame(ch) {
    const G = rooms.get(ch);
    if (!G) return;
    clearTimers(G);
    rooms.delete(ch);
    io.to(`voice:${ch}`).emit('game:closed', { id: G.id });
  }

  const E = {
    // troca de fase; `next` roda quando o tempo acaba (e o estado vai para todos depois)
    phase(G, name, ms, next) {
      clearTimers(G);
      G.phase = name;
      G.endsAt = ms ? now() + ms : null;
      if (ms && next) E.after(G, ms, next);
    },
    after(G, ms, fn) {
      const t = setTimeout(() => {
        G.timers = G.timers.filter((x) => x !== t);
        if (rooms.get(G.ch) !== G) return;
        try {
          fn();
        } catch (err) {
          console.error('[jogos]', err);
        }
        sync(G);
      }, ms);
      G.timers.push(t);
    },
    over(G, notice) {
      clearTimers(G);
      G.phase = 'over';
      G.endsAt = null;
      G.notice = notice || null;
    },
    addScore(G, sid, pts) {
      const p = G.players.get(sid);
      if (p) p.score += pts;
    },
    memberNames(G) {
      return [...(getRoom(G.ch)?.values() || [])].map((m) => clampStr(m.displayName, 28)).filter(Boolean);
    },
    emitRoom(G, ev, payload) {
      io.to(`voice:${G.ch}`).emit(ev, { gid: G.id, ...payload });
    },
  };

  function removePlayer(G, sid, remaining) {
    const mod = GAMES[G.type];
    const leaving = G.players.get(sid);
    const was = G.players.delete(sid);
    // caiu no meio da partida: guarda os pontos para quando a mesma pessoa voltar
    if (leaving && leaving.userId && leaving.score && G.phase !== 'lobby' && G.phase !== 'over') {
      G.gone = G.gone || new Map();
      G.gone.set(leaving.userId, leaving.score);
    }
    if (G.hostSid === sid) {
      const pool = remaining || [...(getRoom(G.ch)?.keys() || [])].filter((s) => s !== sid);
      G.hostSid = G.players.keys().next().value || pool[0] || null;
    }
    if (!G.hostSid) return closeGame(G.ch);
    if (was && G.phase !== 'lobby' && G.phase !== 'over') {
      if (mod.min > 1 && G.players.size < mod.min) E.over(G, `${mod.label} parou: ficou gente de menos para jogar.`);
      else mod.onLeave?.(G, sid, E);
    }
    sync(G);
    return undefined;
  }

  // Chamar depois de a pessoa entrar na call: ela já vê o jogo aberto (e o convite)
  function onJoin(ch, sid) {
    const G = rooms.get(ch);
    if (G) io.to(sid).emit('game:state', view(G, sid));
  }

  // Chamar quando a pessoa sai da call (ou desconecta)
  function onLeave(sid, ch) {
    const G = ch && rooms.get(ch);
    if (!G) return;
    const remaining = [...(getRoom(ch)?.keys() || [])].filter((s) => s !== sid);
    if (!remaining.length) return closeGame(ch);
    if (G.players.has(sid) || G.hostSid === sid) removePlayer(G, sid, remaining);
  }

  function attach(socket) {
    const bucket = (rate, burst) => {
      let tokens = burst;
      let last = now();
      return () => {
        const n = now();
        tokens = Math.min(burst, tokens + ((n - last) / 1000) * rate);
        last = n;
        if (tokens < 1) return false;
        tokens -= 1;
        return true;
      };
    };
    const allow = bucket(8, 30);
    const allowStroke = bucket(40, 120);
    const reply = (cb, res) => {
      if (typeof cb !== 'function') return;
      try {
        cb(res);
      } catch {}
    };
    const handle = (fn) => (payload, cb) => {
      if (typeof payload === 'function') {
        cb = payload;
        payload = {};
      }
      if (!allow()) return reply(cb, { error: 'Muitas ações seguidas; espere um instante.' });
      const ch = getChannelOf(socket.id);
      if (!ch || !memberOf(ch, socket.id)) return reply(cb, { error: 'Entre numa call para jogar.' });
      try {
        const res = fn(ch, rooms.get(ch) || null, payload && typeof payload === 'object' ? payload : {});
        return reply(cb, res || { ok: true });
      } catch (err) {
        console.error('[jogos]', err);
        return reply(cb, { error: 'Algo deu errado no jogo.' });
      }
    };

    socket.on('game:sync', handle((_ch, G) => ({
      ok: true,
      state: G ? view(G, socket.id) : null,
      strokes: G?.type === 'draw' && (G.phase === 'drawing' || G.phase === 'turnover') ? G.secret.strokes || [] : [],
    })));

    socket.on('game:start', handle((ch, G, p) => {
      const type = String(p.type || '');
      const mod = Object.prototype.hasOwnProperty.call(GAMES, type) ? GAMES[type] : null;
      if (!mod) return { error: 'Jogo desconhecido.' };
      if (G && G.hostSid !== socket.id && G.phase !== 'over') {
        return { error: `${G.players.get(G.hostSid)?.name || 'Alguém'} já abriu ${GAMES[G.type].label}. Entre nele ou espere acabar.` };
      }
      const carry = G ? [...G.players.keys()] : [];
      if (G) clearTimers(G);
      const NG = {
        id: newId(), type, ch, hostSid: socket.id, phase: 'lobby', players: new Map(), timers: [], options: {}, secret: {},
        data: {}, round: 0, totalRounds: 0, endsAt: null, notice: null, seq: 0,
      };
      for (const sid of [socket.id, ...carry]) {
        if (NG.players.size >= (mod.max || MAX_PLAYERS)) break;
        if (NG.players.has(sid)) continue;
        const pl = makePlayer(ch, sid);
        if (pl) NG.players.set(sid, pl);
      }
      NG.options = mod.options(p.options && typeof p.options === 'object' ? p.options : {}, NG);
      rooms.set(ch, NG);
      if (mod.noLobby) mod.begin(NG, E);
      sync(NG);
      return { ok: true, id: NG.id };
    }));

    socket.on('game:options', handle((_ch, G, p) => {
      if (!G) return { error: 'Nenhum jogo aberto.' };
      if (G.hostSid !== socket.id) return { error: 'Só quem abriu o jogo muda as opções.' };
      if (G.phase !== 'lobby' && G.phase !== 'over') return { error: 'Dá para mudar as opções antes de começar.' };
      G.options = GAMES[G.type].options(p.options && typeof p.options === 'object' ? p.options : {}, G);
      sync(G);
      return { ok: true };
    }));

    socket.on('game:join', handle((ch, G) => {
      if (!G) return { error: 'Nenhum jogo aberto.' };
      if (G.players.has(socket.id)) return { ok: true };
      const mod = GAMES[G.type];
      if (G.players.size >= (mod.max || MAX_PLAYERS)) return { error: mod.max === 2 ? 'Já tem dois jogando; você pode assistir.' : 'O jogo está cheio.' };
      const running = G.phase !== 'lobby' && G.phase !== 'over';
      if (running && !mod.lateJoin) return { error: 'Espere a próxima partida para entrar.' };
      if (!admit(G, ch, socket.id, running)) return { error: 'Entre na call para jogar.' };
      sync(G);
      return { ok: true };
    }));

    socket.on('game:leave', handle((_ch, G) => {
      if (!G || !G.players.has(socket.id)) return { ok: true };
      removePlayer(G, socket.id);
      return { ok: true };
    }));

    socket.on('game:begin', handle((_ch, G) => {
      if (!G) return { error: 'Nenhum jogo aberto.' };
      if (G.hostSid !== socket.id) return { error: 'Só quem abriu o jogo começa a partida.' };
      if (G.phase !== 'lobby' && G.phase !== 'over') return { error: 'A partida já começou.' };
      const mod = GAMES[G.type];
      for (const sid of [...G.players.keys()]) if (!memberOf(G.ch, sid)) G.players.delete(sid);
      if (G.players.size < mod.min) return { error: `${mod.label} precisa de pelo menos ${mod.min} ${mod.min > 1 ? 'pessoas' : 'pessoa'} no jogo.` };
      for (const p of G.players.values()) p.score = 0;
      G.gone?.clear();
      clearTimers(G);
      G.secret = { opt: G.secret.opt };
      G.notice = null;
      G.round = 0;
      G.totalRounds = 0;
      const err = mod.begin(G, E);
      if (typeof err === 'string') {
        clearTimers(G);
        G.phase = 'lobby';
        G.endsAt = null;
        return { error: err };
      }
      sync(G);
      return { ok: true };
    }));

    socket.on('game:action', handle((ch, G, p) => {
      if (!G) return { error: 'Nenhum jogo aberto.' };
      if (G.phase === 'lobby' || G.phase === 'over') return { error: 'A partida não está rolando.' };
      const mod = GAMES[G.type];
      if (!G.players.has(socket.id)) {
        if (!mod.lateJoin || G.players.size >= (mod.max || MAX_PLAYERS)) return { error: 'Você está assistindo; entre na próxima partida.' };
        if (!admit(G, ch, socket.id, true)) return { error: 'Entre na call para jogar.' };
      }
      const res = mod.action(G, socket.id, { ...p, kind: clampStr(p.kind, 24) }, E);
      if (typeof res === 'string') return { error: res };
      if (!(res && res.quiet)) sync(G);
      return { ok: true };
    }));

    socket.on('game:end', handle((_ch, G) => {
      if (!G) return { ok: true };
      if (G.hostSid !== socket.id) return { error: 'Só quem abriu o jogo pode fechar.' };
      closeGame(G.ch);
      return { ok: true };
    }));

    // traços do desenho: só de quem desenha, em lotes pequenos, coordenadas de 0 a 1
    socket.on('game:stroke', (p) => {
      if (!allowStroke() || !p || typeof p !== 'object') return;
      const ch = getChannelOf(socket.id);
      const G = ch && rooms.get(ch);
      if (!G || G.type !== 'draw' || G.phase !== 'drawing' || G.data.drawerSid !== socket.id) return;
      const id = clampStr(p.id, 24);
      if (!id || !Array.isArray(p.pts)) return;
      const clean = [];
      const raw = p.pts.slice(0, 160);
      for (let i = 0; i + 1 < raw.length; i += 2) {
        const x = Number(raw[i]);
        const y = Number(raw[i + 1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        clean.push(Math.round(Math.min(1, Math.max(0, x)) * 10000) / 10000, Math.round(Math.min(1, Math.max(0, y)) * 10000) / 10000);
      }
      if (!clean.length) return;
      const S = G.secret;
      if ((S.points || 0) + clean.length > 80_000) return;
      S.points = (S.points || 0) + clean.length;
      let st = null;
      for (let i = S.strokes.length - 1; i >= Math.max(0, S.strokes.length - 4); i--) {
        if (S.strokes[i].id === id) {
          st = S.strokes[i];
          break;
        }
      }
      if (!st) {
        if (S.strokes.length >= 4000) return;
        st = { id, c: /^#[0-9a-f]{6}$/i.test(String(p.c)) ? String(p.c) : '#1f2328', w: clampInt(p.w, 1, 60, 5), e: Boolean(p.e), pts: [] };
        S.strokes.push(st);
      }
      st.pts.push(...clean);
      socket.to(`voice:${ch}`).emit('game:stroke', { gid: G.id, turnId: G.data.turnId, id, c: st.c, w: st.w, e: st.e, pts: clean });
    });
  }

  function stopAll() {
    for (const G of rooms.values()) clearTimers(G);
    rooms.clear();
  }

  return { attach, onJoin, onLeave, stopAll, _rooms: rooms };
}

module.exports = { createGames, GAME_TYPES: Object.keys(GAMES), _norm: norm, _nearOne: nearOne };
