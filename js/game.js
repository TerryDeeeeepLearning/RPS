// 遊戲規則（前端與未來 Cloudflare 後端可共用同一份邏輯）
(function () {
  'use strict';

  const MOVES = {
    rock:     { emoji: '✊', label: '石頭', beats: 'scissors' },
    scissors: { emoji: '✌️', label: '剪刀', beats: 'paper' },
    paper:    { emoji: '✋', label: '布',   beats: 'rock' },
  };

  /** 回傳 1 = a 贏, -1 = a 輸, 0 = 平手 */
  function judge(a, b) {
    if (a === b) return 0;
    return MOVES[a].beats === b ? 1 : -1;
  }

  function randomMove() {
    const keys = Object.keys(MOVES);
    return keys[Math.floor(Math.random() * keys.length)];
  }

  window.RPS = { MOVES, judge, randomMove };
})();
