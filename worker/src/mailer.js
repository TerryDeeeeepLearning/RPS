// 組信件內容 + 打包 zip + 透過 Resend 寄出
import { makeZip } from './zip.js';

const TYPE_LABEL = { slider: '滑桿', short: '簡短文字', long: '段落文字', choice: '單選', file: '上傳檔案' };

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|\r\n]/g, '_').slice(0, 80);

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function formatTime(ts) {
  return new Date(ts).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
}

async function sendViaResend(env, { subject, text, html, attachments }) {
  if (env.DEV_NO_EMAIL === '1') {
    console.log(`[DEV_NO_EMAIL] ${subject}\n${text}`);
    return;
  }
  if (!env.RESEND_API_KEY || !env.MAIL_TO) throw new Error('RESEND_API_KEY / MAIL_TO 尚未設定');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.MAIL_FROM || '猜拳問答 <onboarding@resend.dev>',
      to: [env.MAIL_TO],
      subject,
      text,
      html,
      ...(attachments ? { attachments } : {}),
    }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

const MOVE_TEXT = { rock: '✊ 石頭', scissors: '✌️ 剪刀', paper: '✋ 布' };

/** 對方出拳 → 通知你 */
export async function sendMoveNotice(env, { player, theirMove, revealed, myMove, ownerPresent }) {
  const name = player || '對方';
  let subject, line;
  if (revealed) {
    subject = `【猜拳】${name} 出拳了，你贏了 😎`;
    line = `${name} 出了 ${MOVE_TEXT[theirMove]}，你是 ${MOVE_TEXT[myMove]}，你贏了！\n他現在可以點「玩完請點我」開始作答。`;
  } else {
    subject = `【猜拳】${name} 出拳了，換你！`;
    line = ownerPresent
      ? `${name} 已經出拳了，換你出拳就會揭曉結果（不管出什麼你都會贏）。`
      : `${name} 已經出拳了，但你還沒進房間。打開網站出拳就會揭曉結果。`;
  }
  const site = env.SITE_URL || '';
  const text = `${line}${site ? `\n\n打開遊戲：${site}` : ''}\n\n時間：${formatTime(Date.now())}`;
  const html = `
<div style="font-family:system-ui,-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif;color:#4d4743;max-width:520px;margin:0 auto;padding:20px;background:#f5f2ec;border-radius:10px">
  <p style="font-size:40px;margin:0">${revealed ? '😎' : '🔔'}</p>
  <p style="font-size:17px;line-height:1.8;white-space:pre-line">${escapeHtml(line)}</p>
  ${site ? `<p><a href="${escapeHtml(site)}" style="display:inline-block;background:#7f958e;color:#fbf9f5;padding:10px 18px;border-radius:8px;text-decoration:none">打開遊戲</a></p>` : ''}
  <p style="color:#8e867d;font-size:12px">${escapeHtml(formatTime(Date.now()))}</p>
</div>`;
  await sendViaResend(env, { subject, text, html });
}

/**
 * @param {object} env
 * @param {{player:string,total:number,createdAt:number}} meta
 * @param {Array} answers 依題號排序
 * @param {boolean} complete 是否全部完成
 */
export async function sendResultEmail(env, meta, answers, complete) {
  const player = meta.player || '對方';
  const now = Date.now();
  const status = complete ? '已完成' : `未完成（已回答 ${answers.length} / ${meta.total || '?'} 題）`;

  // ---- 每題內容 ----
  const files = [];
  const rows = answers.map((a) => {
    let shown;
    if (a.file) {
      const path = `files/Q${a.no}_${safeName(a.file.name)}`;
      files.push({ name: path, data: a.file.data });
      shown = `📎 ${path}`;
    } else if (a.answer == null || a.answer === '') {
      shown = '（未回答）';
    } else if (a.type === 'slider') {
      shown = `${a.answer} / 100`;
    } else {
      shown = String(a.answer);
    }
    return { ...a, shown };
  });

  const text = [
    `回覆者：${player}`,
    `狀態：${status}`,
    `開始時間：${formatTime(meta.createdAt)}`,
    `寄出時間：${formatTime(now)}`,
    '',
    ...rows.flatMap((r) => [`Q${r.no}. ${r.question}`, `→ ${r.shown}`, '']),
  ].join('\r\n');

  const html = `
<div style="font-family:system-ui,-apple-system,'PingFang TC','Microsoft JhengHei',sans-serif;color:#4d4743;max-width:640px;margin:0 auto;padding:20px;background:#f5f2ec;border-radius:10px">
  <h2 style="margin:0 0 6px;font-size:20px">✊✌️✋ ${escapeHtml(player)} 的回覆</h2>
  <p style="margin:0 0 16px;color:#8e867d;font-size:14px">${escapeHtml(status)}・${escapeHtml(formatTime(now))}</p>
  ${rows.map((r) => `
  <div style="background:#fbf9f5;border:1px solid #d8cfc4;border-radius:8px;padding:12px 14px;margin-bottom:10px">
    <div style="font-size:12px;color:#8e867d">Q${r.no}・${escapeHtml(TYPE_LABEL[r.type] || r.type)}</div>
    <div style="font-weight:600;margin:4px 0 8px">${escapeHtml(r.question)}</div>
    <div style="white-space:pre-wrap;line-height:1.7">${escapeHtml(r.shown)}</div>
  </div>`).join('')}
  <p style="color:#8e867d;font-size:13px;margin-top:16px">完整內容與上傳的檔案在附件 zip 裡。</p>
</div>`;

  const json = {
    player,
    complete,
    startedAt: new Date(meta.createdAt).toISOString(),
    sentAt: new Date(now).toISOString(),
    answers: rows.map((r) => ({
      no: r.no,
      question: r.question,
      type: r.type,
      answer: r.file ? `files/Q${r.no}_${safeName(r.file.name)}` : r.answer,
      answeredAt: new Date(r.at).toISOString(),
    })),
  };

  const zip = makeZip([
    { name: '回覆.txt', data: '\ufeff' + text },
    { name: 'answers.json', data: JSON.stringify(json, null, 2) },
    ...files,
  ]);

  const stamp = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const subject = `【猜拳問答】${player} 的回覆${complete ? '' : '（未完成）'}`;
  const zipName = `回覆_${safeName(player)}_${stamp}.zip`;

  if (env.DEV_NO_EMAIL === '1') {
    console.log(`[DEV_NO_EMAIL] 附件：${zipName}（${zip.length} bytes，檔案 ${files.length} 個）`);
  }
  await sendViaResend(env, {
    subject,
    text,
    html,
    attachments: [{ filename: zipName, content: toBase64(zip) }],
  });
}
