// 猜拳規則與房間狀態（伺服器端）

export const MOVES = {
  rock: { beats: 'scissors' },
  scissors: { beats: 'paper' },
  paper: { beats: 'rock' },
};

/** 1 = a 贏, -1 = a 輸, 0 = 平手 */
export function judge(a, b) {
  if (a === b) return 0;
  return MOVES[a].beats === b ? 1 : -1;
}

export function emptyRoom() {
  return { round: 1, order: [], players: {}, moves: {}, revealed: false, history: [] };
}

// 有人離開 → 重置比賽，保留留下的玩家
export function resetMatch(s) {
  s.round = 1;
  s.moves = {};
  s.revealed = false;
  s.history = [];
  for (const id of s.order) s.players[id].score = 0;
}

export function removePlayer(s, id) {
  if (!s.order.includes(id)) return false;
  s.order = s.order.filter((p) => p !== id);
  delete s.players[id];
  resetMatch(s);
  return true;
}

// 雙方都出拳 → 結算
export function settle(s) {
  const [a, b] = s.order;
  if (!a || !b || s.revealed || !s.moves[a] || !s.moves[b]) return;
  const r = judge(s.moves[a], s.moves[b]);
  const winner = r === 0 ? null : r > 0 ? a : b;
  if (winner) s.players[winner].score++;
  s.revealed = true;
  s.history.push({ round: s.round, moves: { [a]: s.moves[a], [b]: s.moves[b] }, winner });
  if (s.history.length > 50) s.history.shift();
}

// 依玩家身分過濾：對方的拳在揭曉前絕不送出
export function viewFor(s, me) {
  const oppId = s.order.find((id) => id !== me) || null;
  const meP = s.players[me];
  return {
    round: s.round,
    revealed: s.revealed,
    me: meP ? { name: meP.name, score: meP.score, move: s.moves[me] || null } : null,
    opp: oppId
      ? {
          name: s.players[oppId].name,
          score: s.players[oppId].score,
          online: !s.players[oppId].leftAt,
          hasMoved: !!s.moves[oppId],
          move: s.revealed ? s.moves[oppId] : null,
        }
      : null,
    history: s.history.map((h) => ({
      round: h.round,
      mine: h.moves[me],
      theirs: h.moves[oppId],
      result: h.winner === null ? 'draw' : h.winner === me ? 'win' : 'lose',
    })),
  };
}
