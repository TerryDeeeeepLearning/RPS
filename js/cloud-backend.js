// 雲端後端：透過 WebSocket 連到 Cloudflare Worker
// 介面與 mock-backend.js 相同；有設定 APP_CONFIG.API_BASE 時會取代模擬後端
(function () {
  'use strict';

  const base = (window.APP_CONFIG && window.APP_CONFIG.API_BASE || '').replace(/\/+$/, '');
  if (!base) return; // 沒設定 → 繼續用 mock-backend

  const WS_BASE = base.replace(/^http/, 'ws');
  const PING_MS = 25000;

  function connect({ room, playerId, name, ownerKey }) {
    return new Promise((resolve, reject) => {
      const url = `${WS_BASE}/api/room?pid=${encodeURIComponent(playerId)}&name=${encodeURIComponent(name)}`
        + (ownerKey ? `&key=${encodeURIComponent(ownerKey)}` : '');
      let ws = null;
      let stateCb = null;
      let connCb = null;
      let lastView = null;
      let opened = false;     // 是否已收到第一次狀態
      let stopped = false;    // 主動離開 / 被踢 → 不再重連
      let online = true;
      let retry = 0;
      let pingTimer = null;
      let retryTimer = null;

      function setOnline(v) {
        if (online === v) return;
        online = v;
        if (connCb) connCb(v);
      }

      function open() {
        clearTimeout(retryTimer);
        ws = new WebSocket(url);

        ws.onopen = () => {
          clearInterval(pingTimer);
          pingTimer = setInterval(() => { if (ws.readyState === 1) ws.send('ping'); }, PING_MS);
        };

        ws.onmessage = (e) => {
          if (e.data === 'pong') return;
          let msg;
          try { msg = JSON.parse(e.data); } catch { return; }

          if (msg.type === 'error' && msg.code === 'ROOM_FULL') {
            stopped = true;
            if (!opened) reject(new Error('ROOM_FULL'));
            else if (stateCb) stateCb({ kicked: true });
            return;
          }
          if (msg.type === 'kicked') {
            stopped = true;
            if (stateCb) stateCb({ kicked: true });
            return;
          }
          if (msg.type === 'state') {
            if (!msg.view.me) {
              stopped = true;
              if (stateCb) stateCb({ kicked: true });
              return;
            }
            retry = 0;
            setOnline(true);
            lastView = msg.view;
            if (!opened) { opened = true; resolve(conn); }
            if (stateCb) stateCb(msg.view);
          }
        };

        ws.onclose = () => {
          clearInterval(pingTimer);
          if (stopped) return;
          if (!opened) {
            stopped = true;
            reject(new Error('NETWORK'));
            return;
          }
          setOnline(false);
          retryTimer = setTimeout(open, Math.min(1000 * 2 ** retry++, 10000));
        };
      }

      // 從背景切回來 → 立刻重連（背景時計時器可能被暫停）
      const onVisible = () => {
        if (!document.hidden && !stopped && opened && ws && ws.readyState > 1) {
          retry = 0;
          open();
        }
      };
      document.addEventListener('visibilitychange', onVisible);

      function stop() {
        stopped = true;
        clearInterval(pingTimer);
        clearTimeout(retryTimer);
        document.removeEventListener('visibilitychange', onVisible);
      }

      const send = (obj) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); };

      const conn = {
        room,
        onState(cb) {
          stateCb = cb;
          if (lastView) cb(lastView);
        },
        onConnection(cb) { connCb = cb; },
        submitMove(move) { send({ type: 'move', move }); },
        nextRound() { send({ type: 'next' }); },
        // 主動離開：立刻讓出座位
        leave() {
          send({ type: 'leave' });
          stop();
          const w = ws;
          setTimeout(() => { try { w.close(); } catch { /* ignore */ } }, 300);
        },
        // 關閉頁面 / 回到主畫面 / 去作答：只斷線，伺服器會一直保留座位
        suspend() {
          stop();
          try { ws.close(); } catch { /* ignore */ }
        },
      };

      open();
    });
  }

  // 主人重置房間：清掉其他玩家和比賽紀錄
  async function resetRoom(ownerKey) {
    const res = await fetch(`${base}/api/room/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: ownerKey }),
    });
    if (res.status === 403) throw new Error('FORBIDDEN');
    if (!res.ok) throw new Error('NETWORK');
  }

  window.Backend = { connect, resetRoom, isCloud: true };
})();
