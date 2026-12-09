// 一次問答 = 一個 SurveySession
// 每題按確認就存起來；全部完成 → 寄完整的信；
// 中途離開超過 30 分鐘沒有新回答 → 寄已回答的部分
import { DurableObject } from 'cloudflare:workers';
import { sendResultEmail } from './mailer.js';

const PARTIAL_DELAY_MS = 30 * 60 * 1000;      // 30 分鐘沒動靜 → 寄部分結果
const CLEANUP_DELAY_MS = 7 * 24 * 60 * 60 * 1000; // 寄出部分結果 7 天後清除資料
const MAX_FILE_BYTES = 12 * 1024 * 1024;      // 單一檔案上限
const CHUNK = 1024 * 1024;                    // 檔案分塊存（每塊 1MB）
const MAX_QUESTIONS = 200;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

const clip = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

export class SurveySession extends DurableObject {
  async getMeta() {
    return (await this.ctx.storage.get('meta')) || {
      createdAt: Date.now(), player: '', total: 0, completed: false, partialSent: false,
    };
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    const meta = await this.getMeta();
    if (meta.completed) return json({ ok: true, completed: true });

    if (pathname === '/answer') return this.saveAnswer(request, meta);
    if (pathname === '/finish') return this.finish(request, meta);
    return json({ error: 'not found' }, 404);
  }

  async saveAnswer(request, meta) {
    let form;
    try { form = await request.formData(); } catch { return json({ error: 'bad form' }, 400); }
    let m;
    try { m = JSON.parse(form.get('meta') || '{}'); } catch { return json({ error: 'bad meta' }, 400); }

    const no = Number.parseInt(m.no, 10);
    if (!(no >= 1 && no <= MAX_QUESTIONS)) return json({ error: 'bad no' }, 400);

    meta.player = clip(m.player, 30) || meta.player;
    meta.total = Number.parseInt(m.total, 10) || meta.total;

    const rec = {
      no,
      question: clip(m.question, 500),
      type: clip(m.type, 10),
      answer: typeof m.answer === 'number' ? m.answer : clip(m.answer, 5000) || null,
      at: Date.now(),
      file: null,
    };

    // 重新回答同一題 → 刪掉舊檔案
    const old = await this.ctx.storage.get(`a:${no}`);
    if (old && old.file) await this.deleteChunks(no, old.file.chunks);

    const file = form.get('file');
    if (file && typeof file === 'object' && file.size > 0) {
      if (file.size > MAX_FILE_BYTES) return json({ error: 'file too large' }, 413);
      const buf = new Uint8Array(await file.arrayBuffer());
      const chunks = Math.ceil(buf.length / CHUNK);
      for (let i = 0; i < chunks; i++) {
        await this.ctx.storage.put(`f:${no}:${i}`, buf.slice(i * CHUNK, (i + 1) * CHUNK));
      }
      rec.file = { name: clip(file.name, 120) || 'file', type: clip(file.type, 100), size: buf.length, chunks };
    }

    await this.ctx.storage.put(`a:${no}`, rec);
    await this.ctx.storage.put('meta', meta);
    // 本機測試可在 .dev.vars 設 PARTIAL_DELAY_MINUTES 縮短等待時間
    const delay = Number(this.env.PARTIAL_DELAY_MINUTES) * 60 * 1000 || PARTIAL_DELAY_MS;
    if (!meta.partialSent) await this.ctx.storage.setAlarm(Date.now() + delay);
    return json({ ok: true });
  }

  async finish(request, meta) {
    const body = await request.json().catch(() => ({}));
    meta.player = clip(body.player, 30) || meta.player;
    meta.total = Number.parseInt(body.total, 10) || meta.total;

    try {
      await sendResultEmail(this.env, meta, await this.loadAnswers(), true);
    } catch (err) {
      console.error('finish email failed', err);
      return json({ error: 'email failed' }, 502);
    }

    // 寄出後清掉所有回答（隱私），只留「已完成」記號避免重複寄信
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    await this.ctx.storage.put('meta', { ...meta, completed: true });
    return json({ ok: true });
  }

  async alarm() {
    const meta = await this.getMeta();
    if (meta.completed) return;

    if (meta.partialSent) {
      // 已寄過部分結果且 7 天都沒完成 → 清除
      await this.ctx.storage.deleteAll();
      return;
    }

    const answers = await this.loadAnswers();
    if (!answers.length) return;
    await sendResultEmail(this.env, meta, answers, false); // 失敗會自動重試
    meta.partialSent = true;
    await this.ctx.storage.put('meta', meta);
    await this.ctx.storage.setAlarm(Date.now() + CLEANUP_DELAY_MS);
  }

  async loadAnswers() {
    const map = await this.ctx.storage.list({ prefix: 'a:' });
    const answers = [...map.values()].sort((a, b) => a.no - b.no);
    for (const a of answers) {
      if (!a.file) continue;
      const parts = [];
      for (let i = 0; i < a.file.chunks; i++) {
        const part = await this.ctx.storage.get(`f:${a.no}:${i}`);
        if (part) parts.push(part);
      }
      const data = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let pos = 0;
      for (const p of parts) { data.set(p, pos); pos += p.length; }
      a.file.data = data;
    }
    return answers;
  }

  async deleteChunks(no, chunks) {
    const keys = [];
    for (let i = 0; i < chunks; i++) keys.push(`f:${no}:${i}`);
    for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
  }
}
