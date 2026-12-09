// 模擬後端（測試用）
// 用 localStorage 讓同一個瀏覽器的兩個分頁互通，模擬未來的 Cloudflare 伺服器。
// 對外介面 Backend.connect() 與之後的 Cloudflare 版本保持一致，
// 正式版只要替換這個檔案即可，app.js 不需要改。
(function () {
  'use strict';

  const HEARTBEAT_MS = 3000;
  const STALE_MS = 30000;        // 超過 30 秒沒心跳 → 視為離線
  const RELOAD_GRACE_MS = 5000;  // 頁面關閉後保留座位 5 秒（重新整理會在這之內回來）
  const BOT_ID = 'bot';

  function emptyRoom() {
    return { round: 1, order: [], players: {}, moves: {}, revealed: false, history: [] };
  }

  // 有人離開時重置比賽，保留留下的玩家
  function resetMatch(s) {
    s.round = 1;
    s.moves = {};
    s.revealed = false;
    s.history = [];
    for (const id of s.order) s.players[id].score = 0;
  }

  function removePlayer(s, id) {
    if (!s.order.includes(id)) return false;
    s.order = s.order.filter((p) => p !== id);
    delete s.players[id];
    resetMatch(s);
    return true;
  }

  // 雙方都出拳 → 結算（真正的後端會在伺服器端做這一步）
  function settle(s) {
    const [a, b] = s.order;
    if (!a || !b || s.revealed || !s.moves[a] || !s.moves[b]) return;
    const r = RPS.judge(s.moves[a], s.moves[b]);
    const winner = r === 0 ? null : r > 0 ? a : b;
    if (winner) s.players[winner].score++;
    s.revealed = true;
    s.history.push({ round: s.round, moves: { [a]: s.moves[a], [b]: s.moves[b] }, winner });
  }

  // 依玩家身分過濾資料：對方的拳在揭曉前絕不外流
  function viewFor(s, me) {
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

  // ---- 儲存層：localStorage（跨分頁）或記憶體（電腦對戰） ----
  function localStore(code) {
    const key = 'rps-room-' + code;
    const hbKey = (pid) => `rps-hb-${code}-${pid}`;
    const listeners = new Set();
    const onStorage = (e) => { if (e.key === key) listeners.forEach((fn) => fn()); };
    window.addEventListener('storage', onStorage);
    return {
      read() {
        try { return JSON.parse(localStorage.getItem(key)) || emptyRoom(); }
        catch { return emptyRoom(); }
      },
      write(s) {
        if (s.order.length === 0) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(s));
        listeners.forEach((fn) => fn());
      },
      subscribe(fn) { listeners.add(fn); },
      heartbeat(pid) { localStorage.setItem(hbKey(pid), String(Date.now())); },
      // 讓心跳在 RELOAD_GRACE_MS 後過期
      expireSoon(pid) { localStorage.setItem(hbKey(pid), String(Date.now() - STALE_MS + RELOAD_GRACE_MS)); },
      isAlive(pid) { return Date.now() - Number(localStorage.getItem(hbKey(pid)) || 0) < STALE_MS; },
      clearHeartbeat(pid) { localStorage.removeItem(hbKey(pid)); },
      dispose() { listeners.clear(); window.removeEventListener('storage', onStorage); },
    };
  }

  function memoryStore() {
    let state = emptyRoom();
    const listeners = new Set();
    return {
      read() { return JSON.parse(JSON.stringify(state)); },
      write(s) { state = s; listeners.forEach((fn) => fn()); },
      subscribe(fn) { listeners.add(fn); },
      heartbeat() {},
      expireSoon() {},
      isAlive() { return true; },
      clearHeartbeat() {},
      dispose() { listeners.clear(); },
    };
  }

  /**
   * 連線到房間
   * @returns {Promise<{room, isBot, onState, submitMove, nextRound, leave}>}
   */
  function connect({ room, playerId, name, bot = false }) {
    return new Promise((resolve, reject) => {
      // 模擬網路延遲
      setTimeout(() => {
        const store = bot ? memoryStore() : localStore(room);
        const mutate = (fn) => {
          const s = store.read();
          if (fn(s) === false) return;
          store.write(s);
        };

        // 加入（或用同一個 ID 回到原本的座位）。回傳 false = 房間已滿
        const seat = (s) => {
          // 清掉已關閉分頁留下的玩家
          for (const id of [...s.order]) {
            if (id !== playerId && !store.isAlive(id)) removePlayer(s, id);
          }
          if (s.order.includes(playerId)) {
            s.players[playerId].name = name; // 重新整理 → 保留原本分數與回合
          } else {
            if (s.order.length >= 2) return false;
            s.order.push(playerId);
            s.players[playerId] = { name, score: 0 };
          }
          if (bot && !s.order.includes(BOT_ID)) {
            s.order.push(BOT_ID);
            s.players[BOT_ID] = { name: '電腦 🤖', score: 0 };
          }
          return true;
        };

        let ok = false;
        store.heartbeat(playerId);
        mutate((s) => (ok = seat(s)));

        if (!ok) {
          store.dispose();
          reject(new Error('ROOM_FULL'));
          return;
        }

        let left = false;

        // 心跳 + 偵測對手是否已離開
        const beat = () => {
          store.heartbeat(playerId);
          mutate((s) => {
            const opp = s.order.find((id) => id !== playerId);
            if (opp && !store.isAlive(opp)) return removePlayer(s, opp);
            return false;
          });
        };
        const hbTimer = setInterval(beat, HEARTBEAT_MS);
        // 從背景切回來時立刻補一次心跳
        const onVisible = () => { if (!document.hidden) beat(); };
        document.addEventListener('visibilitychange', onVisible);

        const stop = () => {
          left = true;
          clearInterval(hbTimer);
          clearTimeout(botTimer);
          document.removeEventListener('visibilitychange', onVisible);
          store.dispose();
        };

        // 電腦對手：隨機 0.6~4 秒後出拳（有時會比你早，可測試「對方已出拳」）
        let botTimer = null;
        if (bot) {
          store.subscribe(() => {
            const s = store.read();
            if (s.revealed || s.moves[BOT_ID] || botTimer) return;
            const round = s.round;
            botTimer = setTimeout(() => {
              botTimer = null;
              mutate((st) => {
                if (st.round !== round || st.moves[BOT_ID]) return false;
                st.moves[BOT_ID] = RPS.randomMove();
                settle(st);
              });
            }, 600 + Math.random() * 3400);
          });
        }

        resolve({
          room,
          isBot: bot,

          onState(cb) {
            const push = () => {
              if (left) return;
              const s = store.read();
              if (!s.order.includes(playerId)) {
                // 被當成離線移除了（例如手機在背景太久）→ 有空位就自動回座
                let back = false;
                mutate((st) => (back = seat(st)));
                if (back) return; // 回座後會再觸發一次 push
                stop();
                cb({ kicked: true });
                return;
              }
              cb(viewFor(s, playerId));
            };
            store.subscribe(push);
            push();
          },

          submitMove(move) {
            mutate((s) => {
              if (!RPS.MOVES[move] || s.revealed || s.moves[playerId] || s.order.length < 2) return false;
              s.moves[playerId] = move;
              settle(s);
            });
          },

          nextRound() {
            mutate((s) => {
              if (!s.revealed) return false;
              s.round++;
              s.moves = {};
              s.revealed = false;
            });
          },

          // 主動離開：立刻讓出座位
          leave() {
            if (left) return;
            left = true;
            mutate((s) => {
              removePlayer(s, playerId);
              if (bot) removePlayer(s, BOT_ID);
            });
            store.clearHeartbeat(playerId);
            stop();
          },

          // 頁面關閉/重新整理：座位保留 RELOAD_GRACE_MS，沒回來才釋出
          suspend() {
            if (left) return;
            store.expireSoon(playerId);
            stop();
          },
        });

        // 第一次觸發電腦出拳排程
        if (bot) store.write(store.read());
      }, 150);
    });
  }

  window.Backend = { connect };
})();
