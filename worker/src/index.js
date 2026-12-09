// Worker 入口：路由 + CORS
//   GET  /api/room                  WebSocket，猜拳房間（?pid=&name=&key=主人密碼）
//   POST /api/room/reset            主人重置房間（body: { key }）
//   POST /api/survey/:sid/answer    存一題的回答（multipart：meta + file）
//   POST /api/survey/:sid/finish    全部完成 → 寄信
import { GameRoom } from './game-room.js';
import { SurveySession } from './survey-session.js';

export { GameRoom, SurveySession };

function isAllowedOrigin(origin, env) {
  if (!origin) return true; // 非瀏覽器請求
  try {
    const { hostname } = new URL(origin);
    if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  } catch {
    return false;
  }
  // 只比對網域（就算設定裡多寫了路徑，例如 https://xxx.github.io/RPS/，也能正確比對）
  const list = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
    if (s === '*') return s;
    try { return new URL(s).origin; } catch { return s.replace(/\/+$/, ''); }
  });
  return list.includes('*') || list.includes(origin);
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function withCors(res, cors) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    if (!isAllowedOrigin(origin, env)) return new Response('Forbidden origin', { status: 403 });
    const cors = corsHeaders(origin);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    try {
      // 主人重置房間
      if (url.pathname === '/api/room/reset' && request.method === 'POST') {
        const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName('main'));
        const res = await stub.fetch(new Request('https://room/reset', request));
        return withCors(res, cors);
      }

      // 猜拳房間（固定一間）
      if (url.pathname === '/api/room') {
        if (request.headers.get('Upgrade') !== 'websocket') {
          return withCors(new Response('Expected WebSocket', { status: 426 }), cors);
        }
        const stub = env.GAME_ROOM.get(env.GAME_ROOM.idFromName('main'));
        return stub.fetch(request);
      }

      // 問答
      const m = url.pathname.match(/^\/api\/survey\/([A-Za-z0-9-]{8,64})\/(answer|finish)$/);
      if (m && request.method === 'POST') {
        const stub = env.SURVEY.get(env.SURVEY.idFromName(m[1]));
        const res = await stub.fetch(new Request(`https://survey/${m[2]}`, request));
        return withCors(res, cors);
      }

      if (url.pathname === '/') {
        return withCors(new Response('猜拳對決 Worker 運作中 ✓', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } }), cors);
      }
      return withCors(new Response('Not found', { status: 404 }), cors);
    } catch (err) {
      console.error(err);
      return withCors(new Response(JSON.stringify({ error: 'server error' }), { status: 500 }), cors);
    }
  },
};
