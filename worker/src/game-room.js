// 猜拳房間（只有一間）：WebSocket 即時對戰
// 使用 Hibernation API：沒有訊息時 Durable Object 會休眠，不佔用費用
import { DurableObject } from 'cloudflare:workers';
import { MOVES, emptyRoom, removePlayer, settle, viewFor } from './rules.js';

// 斷線後保留座位的時間（重新整理、手機切到背景再回來都不會掉座位）
const GRACE_MS = 2 * 60 * 1000;

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 心跳 ping/pong 自動回覆，不會喚醒 Durable Object
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async load() {
    return (await this.ctx.storage.get('state')) || emptyRoom();
  }

  async save(s) {
    await this.ctx.storage.put('state', s);
  }

  socketsOf(pid, except) {
    return this.ctx.getWebSockets(pid).filter((w) => w !== except);
  }

  // 移除斷線超過 GRACE_MS 的玩家
  prune(s) {
    const now = Date.now();
    let changed = false;
    for (const id of [...s.order]) {
      const p = s.players[id];
      if (this.socketsOf(id).length) continue;
      if (!p.leftAt) { p.leftAt = now; changed = true; continue; }
      if (now - p.leftAt >= GRACE_MS) { removePlayer(s, id); changed = true; }
    }
    return changed;
  }

  async scheduleAlarm(s) {
    const pending = s.order.map((id) => s.players[id].leftAt).filter(Boolean);
    if (pending.length) {
      await this.ctx.storage.setAlarm(Math.max(Math.min(...pending) + GRACE_MS, Date.now() + 1000));
    }
  }

  broadcast(s) {
    for (const ws of this.ctx.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() || {};
      if (!pid || !s.players[pid]) continue;
      try { ws.send(JSON.stringify({ type: 'state', view: viewFor(s, pid) })); } catch { /* 已關閉 */ }
    }
  }

  // 新連線
  async fetch(request) {
    const url = new URL(request.url);
    const pid = url.searchParams.get('pid') || '';
    const name = (url.searchParams.get('name') || '').trim().slice(0, 12) || '玩家';
    if (!/^[a-z0-9]{4,32}$/i.test(pid)) return new Response('bad pid', { status: 400 });

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [pid]);
    server.serializeAttachment({ pid });

    const s = await this.load();
    this.prune(s);

    if (!s.order.includes(pid)) {
      if (s.order.length >= 2) {
        server.send(JSON.stringify({ type: 'error', code: 'ROOM_FULL' }));
        server.close(4001, 'room full');
        await this.save(s);
        return new Response(null, { status: 101, webSocket: client });
      }
      s.order.push(pid);
      s.players[pid] = { name, score: 0 };
    } else {
      s.players[pid].name = name; // 重新連線 → 保留分數與回合
    }
    delete s.players[pid].leftAt;

    // 同一位玩家的舊連線（例如重新整理前的）關掉
    for (const old of this.socketsOf(pid, server)) {
      try { old.close(4000, 'replaced'); } catch { /* ignore */ }
    }

    await this.save(s);
    await this.scheduleAlarm(s);
    this.broadcast(s);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string') return;
    let data;
    try { data = JSON.parse(message); } catch { return; }
    const { pid } = ws.deserializeAttachment() || {};
    const s = await this.load();

    if (!pid || !s.order.includes(pid)) {
      ws.send(JSON.stringify({ type: 'kicked' }));
      ws.close(4002, 'kicked');
      return;
    }

    switch (data.type) {
      case 'move':
        if (!MOVES[data.move] || s.revealed || s.moves[pid] || s.order.length < 2) return;
        s.moves[pid] = data.move;
        settle(s);
        break;
      case 'next':
        if (!s.revealed) return;
        s.round++;
        s.moves = {};
        s.revealed = false;
        break;
      case 'leave':
        removePlayer(s, pid);
        await this.save(s);
        this.broadcast(s);
        try { ws.close(1000, 'bye'); } catch { /* ignore */ }
        return;
      default:
        return;
    }
    await this.save(s);
    this.broadcast(s);
  }

  async webSocketClose(ws, code) {
    try { ws.close(1000, 'closed'); } catch { /* 已關閉 */ }
    await this.handleGone(ws);
  }

  async webSocketError(ws) {
    await this.handleGone(ws);
  }

  // 連線中斷：先標記離線，GRACE_MS 後還沒回來才移除
  async handleGone(ws) {
    const { pid } = ws.deserializeAttachment() || {};
    if (!pid || this.socketsOf(pid, ws).length) return;
    const s = await this.load();
    const p = s.players[pid];
    if (!p || p.leftAt) return;
    p.leftAt = Date.now();
    await this.save(s);
    await this.scheduleAlarm(s);
    this.broadcast(s);
  }

  async alarm() {
    const s = await this.load();
    if (this.prune(s)) {
      await this.save(s);
      this.broadcast(s);
    }
    await this.scheduleAlarm(s);
  }
}
