// 猜拳房間（只有一間）— 非同步玩法
// - 座位一直保留，不需要兩人同時在線：先出拳的人可以直接關掉視窗
// - 房間主人（帶正確主人密碼連線的人）不管出什麼，揭曉時都會贏
// - 非主人出拳時寄 email 通知主人
// - 7 天沒有任何動靜 → 清空房間；主人也可以手動重置
import { DurableObject } from 'cloudflare:workers';
import { MOVES, emptyRoom, ownerOf, removePlayer, renameId, resetMatch, settle, viewFor } from './rules.js';
import { sendMoveNotice } from './mailer.js';

const EXPIRE_MS = 7 * 24 * 60 * 60 * 1000;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 心跳 ping/pong 自動回覆，不會喚醒 Durable Object
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  isOwnerKey(key) {
    return !!this.env.OWNER_KEY && typeof key === 'string' && key === this.env.OWNER_KEY;
  }

  async load() {
    return (await this.ctx.storage.get('state')) || emptyRoom();
  }

  async save(s) {
    s.lastActive = Date.now();
    await this.ctx.storage.put('state', s);
    await this.ctx.storage.setAlarm(s.lastActive + EXPIRE_MS);
  }

  socketsOf(pid, except) {
    return this.ctx.getWebSockets(pid).filter((w) => w !== except);
  }

  kick(pid) {
    for (const ws of this.ctx.getWebSockets(pid)) {
      try { ws.send(JSON.stringify({ type: 'kicked' })); ws.close(4002, 'kicked'); } catch { /* ignore */ }
    }
  }

  broadcast(s) {
    for (const ws of this.ctx.getWebSockets()) {
      const { pid } = ws.deserializeAttachment() || {};
      if (!pid || !s.players[pid]) continue;
      try { ws.send(JSON.stringify({ type: 'state', view: viewFor(s, pid) })); } catch { /* 已關閉 */ }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith('/reset')) return this.reset(request);
    return this.join(url);
  }

  // ---------- 加入 / 回到座位 ----------
  async join(url) {
    const pid = url.searchParams.get('pid') || '';
    const name = (url.searchParams.get('name') || '').trim().slice(0, 12) || '玩家';
    const isOwner = this.isOwnerKey(url.searchParams.get('key'));
    if (!/^[a-z0-9]{4,32}$/i.test(pid)) return new Response('bad pid', { status: 400 });

    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [pid]);
    server.serializeAttachment({ pid });

    const s = await this.load();

    if (isOwner && !s.order.includes(pid)) {
      const oldOwner = ownerOf(s);
      if (oldOwner) {
        // 主人換了裝置/瀏覽器 → 把原本的座位轉過來
        this.kick(oldOwner);
        renameId(s, oldOwner, pid);
      } else if (s.order.length >= 2) {
        // 房間被兩個非主人佔住 → 主人優先，請走一位不在線上的
        const offline = s.order
          .filter((id) => !this.socketsOf(id).length)
          .sort((a, b) => (s.players[a].leftAt || 0) - (s.players[b].leftAt || 0));
        if (offline.length) removePlayer(s, offline[0]);
      }
    }

    if (!s.order.includes(pid)) {
      if (s.order.length >= 2) {
        server.send(JSON.stringify({ type: 'error', code: 'ROOM_FULL' }));
        server.close(4001, 'room full');
        return new Response(null, { status: 101, webSocket: client });
      }
      s.order.push(pid);
      s.players[pid] = { name, score: 0 };
    }

    const p = s.players[pid];
    p.name = name;
    p.owner = isOwner;
    delete p.leftAt;

    // 同一位玩家的舊連線（例如重新整理前的）關掉
    for (const old of this.socketsOf(pid, server)) {
      try { old.close(4000, 'replaced'); } catch { /* ignore */ }
    }

    await this.save(s);
    this.broadcast(s);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- 主人重置房間 ----------
  async reset(request) {
    const body = await request.json().catch(() => ({}));
    if (!this.isOwnerKey(body.key)) return json({ error: 'forbidden' }, 403);
    const s = await this.load();
    for (const id of [...s.order]) {
      if (!s.players[id].owner) {
        this.kick(id);
        removePlayer(s, id);
      }
    }
    resetMatch(s);
    await this.save(s);
    this.broadcast(s);
    return json({ ok: true });
  }

  // ---------- 遊戲動作 ----------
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
      case 'move': {
        // 對手還沒加入也可以先出拳
        if (!MOVES[data.move] || s.revealed || s.moves[pid]) return;
        s.moves[pid] = data.move;
        settle(s);
        await this.save(s);
        this.broadcast(s);
        if (!s.players[pid].owner) await this.notifyOwner(s, pid);
        return;
      }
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

  async notifyOwner(s, pid) {
    const owner = ownerOf(s);
    const other = s.order.find((id) => id !== pid) || null;
    try {
      await sendMoveNotice(this.env, {
        player: s.players[pid].name,
        theirMove: s.moves[pid],
        revealed: s.revealed,
        myMove: s.revealed ? s.moves[owner || other] : null,
        ownerPresent: !!owner,
      });
    } catch (err) {
      console.error('move notice failed', err);
    }
  }

  // ---------- 斷線：只標記離線，座位保留 ----------
  async webSocketClose(ws) {
    try { ws.close(1000, 'closed'); } catch { /* 已關閉 */ }
    await this.markOffline(ws);
  }

  async webSocketError(ws) {
    await this.markOffline(ws);
  }

  async markOffline(ws) {
    const { pid } = ws.deserializeAttachment() || {};
    if (!pid || this.socketsOf(pid, ws).length) return;
    const s = await this.load();
    const p = s.players[pid];
    if (!p || p.leftAt) return;
    p.leftAt = Date.now();
    await this.ctx.storage.put('state', s); // 不算「動靜」，不延長 7 天期限
    this.broadcast(s);
  }

  // ---------- 7 天沒動靜 → 清空 ----------
  async alarm() {
    const s = await this.load();
    if (Date.now() - (s.lastActive || 0) < EXPIRE_MS) {
      await this.ctx.storage.setAlarm((s.lastActive || Date.now()) + EXPIRE_MS);
      return;
    }
    for (const id of s.order) this.kick(id);
    await this.ctx.storage.deleteAll();
  }
}
