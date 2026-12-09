// 問答畫面（玩家端）：介紹 → 一題一頁（確認後顯示「我的回答」）→ 結尾
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const body = $('#sv-body');
  const action = $('#sv-action');
  const bar = $('#sv-progress-bar');
  const btnBack = $('#sv-back');

  const DONE_KEY = 'rps-survey-done';
  const SID_KEY = 'rps-survey-sid';
  const MAX_FILE_MB = 10;        // 非圖片檔案上限
  const MAX_IMAGE_MB = 40;       // 圖片（壓縮前）上限
  const IMAGE_MAX_SIDE = 2000;   // 照片壓縮後的長邊

  // 有設定 Worker 網址 → 回答會上傳到雲端並寄信；沒有 → 本機測試模式
  const API = (window.APP_CONFIG && window.APP_CONFIG.API_BASE || '').replace(/\/+$/, '');

  let survey = null;
  let sessionId = '';
  let busy = false;      // 上傳中
  let step = -1;          // -1 = 介紹, 0..n-1 = 題目, n = 結尾
  let revealed = false;   // 本題是否已按確認、顯示我的回答
  let answers = {};
  let playerName = '';
  let onExit = () => {};
  let objectUrls = [];

  // ---------- 小工具 ----------
  function el(tag, props = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k in e) e[k] = v;
      else e.setAttribute(k, v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      e.append(c.nodeType ? c : String(c));
    }
    return e;
  }

  // 多行文字 → 段落（保留空行）
  function textBlock(text, cls) {
    return el('div', { class: cls },
      String(text || '').split('\n').map((line) => el('p', {}, line || ' ')));
  }

  const n = () => survey.questions.length;

  // 開頭/結尾小圖：有圖片顯示圖片，否則顯示 Emoji，都沒有就不顯示
  function badge(icon, image) {
    if (image) return el('img', { class: 'sv-intro-img', src: image, alt: '' });
    if (icon) return el('div', { class: 'sv-intro-emoji' }, icon);
    return null;
  }

  // ---------- 流程 ----------
  async function start({ name, exit }) {
    playerName = name;
    onExit = exit;
    objectUrls.forEach(URL.revokeObjectURL);
    objectUrls = [];
    body.replaceChildren(el('p', { class: 'sv-loading' }, '載入中…'));
    action.disabled = true;
    survey = await SurveyStore.loadForPlayer();
    // 同一次作答（含重新整理）用同一個 ID，伺服器會覆蓋同一題的回答
    sessionId = sessionStorage.getItem(SID_KEY) || newSessionId();
    sessionStorage.setItem(SID_KEY, sessionId);
    step = -1;
    revealed = false;
    busy = false;
    answers = {};
    render();
  }

  function newSessionId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  // ---------- 上傳到雲端 ----------
  function answerValue(q, a) {
    if (!a) return null;
    if (q.type === 'slider') return a.value;
    if (q.type === 'choice') return a.choice;
    if (q.type === 'file') return a.file ? a.file.name : null;
    return a.text.trim() || null;
  }

  async function uploadAnswer(q, index, a) {
    if (!API) return; // 本機測試模式
    const fd = new FormData();
    fd.append('meta', JSON.stringify({
      no: index + 1,
      question: q.title,
      type: q.type,
      answer: answerValue(q, a),
      total: n(),
      player: playerName,
    }));
    if (q.type === 'file' && a.file) fd.append('file', a.file, a.file.name);
    const res = await fetch(`${API}/api/survey/${sessionId}/answer`, { method: 'POST', body: fd });
    if (!res.ok) throw new Error('upload ' + res.status);
  }

  async function finishOnServer() {
    if (!API) return;
    const res = await fetch(`${API}/api/survey/${sessionId}/finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ player: playerName, total: n() }),
    });
    if (!res.ok) throw new Error('finish ' + res.status);
  }

  function render() {
    const total = n();
    const progress = step < 0 ? 0 : step >= total ? 1 : (step + (revealed ? 1 : 0)) / total;
    bar.style.width = progress * 100 + '%';
    body.scrollTop = 0;
    action.disabled = false;

    if (step < 0) return renderIntro();
    if (step >= total) return renderDone();
    renderQuestion();
  }

  function renderIntro() {
    const { title, text, icon, image } = survey.intro || {};
    body.replaceChildren(
      el('div', { class: 'sv-intro' },
        badge(icon ?? '💌', image),
        title ? el('h1', { class: 'sv-intro-title' }, title) : null,
        textBlock(text, 'sv-text'),
        n() ? el('p', { class: 'sv-meta' }, `共 ${n()} 題`) : null,
      ),
    );
    action.textContent = n() ? '開始回答' : '完成';
  }

  function renderDone() {
    localStorage.setItem(DONE_KEY, '1');
    const extra = API
      ? el('p', { class: 'sv-send-status', id: 'sv-send-status' }, '正在送出…')
      : el('div', { class: 'sv-test' },
          el('p', {}, '🧪 本機測試模式（js/config.js 沒有設定 API_BASE），回覆不會寄出，可以下載確認內容。'),
          el('button', { class: 'btn ghost', type: 'button', onclick: downloadZip }, '下載回覆 zip'));
    body.replaceChildren(
      el('div', { class: 'sv-intro' },
        badge(survey.outroIcon ?? '🎉', survey.outroImage),
        textBlock(survey.outro || '謝謝你的回答！', 'sv-text'),
        extra,
      ),
    );
    action.textContent = '回到首頁';
    if (API) sendFinish();
  }

  async function sendFinish() {
    const status = document.getElementById('sv-send-status');
    status.className = 'sv-send-status';
    status.textContent = '正在送出…';
    try {
      await finishOnServer();
      sessionStorage.removeItem(SID_KEY);
      status.classList.add('ok');
      status.textContent = '✓ 已送出';
    } catch {
      status.classList.add('error');
      status.replaceChildren(
        '送出失敗，請檢查網路後',
        el('button', { class: 'sv-retry', type: 'button', onclick: sendFinish }, '再試一次'),
      );
    }
  }

  function initAnswer(q) {
    switch (q.type) {
      case 'slider': return { value: 50 };
      case 'choice': return { choice: null };
      case 'file': return { file: null };
      default: return { text: '' };
    }
  }

  function isValid(q, a) {
    if (!q.required) return true;
    switch (q.type) {
      case 'slider': return true;
      case 'choice': return a.choice != null;
      case 'file': return !!a.file;
      default: return a.text.trim().length > 0;
    }
  }

  function hasMyAnswer(q) {
    const m = q.myAnswer || {};
    return q.type === 'slider' || !!(m.text && m.text.trim()) || !!m.image;
  }

  function renderQuestion() {
    const q = survey.questions[step];
    const a = answers[q.id] || (answers[q.id] = initAnswer(q));

    const card = el('div', { class: 'sv-card' },
      el('div', { class: 'sv-count' }, `第 ${step + 1} / ${n()} 題`),
      el('h2', { class: 'sv-q' },
        q.title || '（未命名問題）',
        q.required ? el('span', { class: 'sv-req', title: '必填' }, ' *') : null),
      inputFor(q, a),
    );
    body.replaceChildren(card);

    if (revealed && hasMyAnswer(q)) {
      const reply = replyFor(q, a);
      body.append(reply);
      requestAnimationFrame(() => reply.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    }
    updateAction();
  }

  function updateAction() {
    const q = survey.questions[step];
    if (busy) {
      action.textContent = '傳送中…';
      action.disabled = true;
    } else if (!revealed) {
      action.textContent = '確認';
      action.disabled = !isValid(q, answers[q.id]);
    } else {
      action.textContent = step === n() - 1 ? '完成' : '下一題';
      action.disabled = false;
    }
  }

  action.addEventListener('click', async () => {
    if (!survey || busy) return;
    if (step < 0) { step = 0; revealed = false; return render(); }
    if (step >= n()) return onExit();

    const q = survey.questions[step];
    if (!revealed) {
      const a = answers[q.id];
      if (!isValid(q, a)) return;
      // 按確認 → 先把這題的回答存到雲端
      busy = true;
      updateAction();
      setError('');
      try {
        await uploadAnswer(q, step, a);
      } catch {
        busy = false;
        updateAction();
        setError('傳送失敗，請檢查網路後再按一次「確認」');
        return;
      }
      busy = false;
      revealed = true;
      if (hasMyAnswer(q)) return renderQuestion(); // 顯示我的回答
    }
    step++;
    revealed = false;
    render();
  });

  function setError(msg) {
    let box = document.getElementById('sv-error');
    if (!msg) { if (box) box.remove(); return; }
    if (!box) {
      box = el('p', { class: 'form-error sv-error', id: 'sv-error', role: 'alert' });
      body.append(box);
    }
    box.textContent = msg;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  btnBack.addEventListener('click', () => {
    const inProgress = survey && step >= 0 && step < n();
    const msg = API
      ? '確定要離開嗎？已經按過「確認」的回答都已經保存了。'
      : '現在離開，這次的回答不會保存，確定要離開嗎？';
    if (inProgress && !confirm(msg)) return;
    onExit();
  });

  // ---------- 各題型輸入 ----------
  function inputFor(q, a) {
    const locked = revealed;
    switch (q.type) {
      case 'slider': return sliderInput(q, a, locked);
      case 'short':
        return el('input', {
          class: 'sv-input', type: 'text', maxLength: 100, value: a.text, disabled: locked,
          placeholder: '輸入你的回答', oninput: (e) => { a.text = e.target.value; updateAction(); },
        });
      case 'long':
        return el('textarea', {
          class: 'sv-input sv-textarea', rows: 5, maxLength: 2000, value: a.text, disabled: locked,
          placeholder: '輸入你的回答', oninput: (e) => { a.text = e.target.value; updateAction(); },
        });
      case 'choice': return choiceInput(q, a, locked);
      case 'file': return fileInput(q, a, locked);
      default: return el('p', {}, '不支援的題型');
    }
  }

  function sliderInput(q, a, locked) {
    const num = el('div', { class: 'sv-slider-value' }, String(a.value));
    const range = el('input', {
      class: 'sv-range', type: 'range', min: 0, max: 100, step: 1, value: a.value, disabled: locked,
      'aria-label': q.title,
    });
    const paint = () => range.style.setProperty('--pct', a.value + '%');
    range.addEventListener('input', () => {
      a.value = Number(range.value);
      num.textContent = a.value;
      paint();
    });
    paint();
    return el('div', { class: 'sv-slider' },
      num,
      range,
      el('div', { class: 'sv-slider-labels' },
        el('span', {}, q.minLabel || '0'),
        el('span', {}, q.maxLabel || '100')),
    );
  }

  function choiceInput(q, a, locked) {
    const list = el('div', { class: 'sv-options', role: 'radiogroup' });
    (q.options || []).forEach((opt) => {
      const btn = el('button', {
        class: 'sv-option' + (a.choice === opt ? ' selected' : ''),
        type: 'button', role: 'radio', 'aria-checked': String(a.choice === opt), disabled: locked,
        onclick: () => {
          a.choice = opt;
          for (const b of list.children) {
            const on = b === btn;
            b.classList.toggle('selected', on);
            b.setAttribute('aria-checked', String(on));
          }
          updateAction();
        },
      }, opt);
      list.append(btn);
    });
    return list;
  }

  function fileInput(q, a, locked) {
    const isImage = q.accept !== 'any';
    const input = el('input', { type: 'file', accept: isImage ? 'image/*' : '', hidden: true });
    const preview = el('div', { class: 'sv-file-preview' });
    const pick = el('button', {
      class: 'btn ghost sv-file-btn', type: 'button', disabled: locked,
      onclick: () => input.click(),
    });
    const err = el('p', { class: 'form-error' });

    const paint = () => {
      pick.textContent = a.file ? '重新選擇' : isImage ? '📷 選擇照片' : '📎 選擇檔案';
      preview.replaceChildren();
      if (!a.file) return;
      if (a.file.type.startsWith('image/')) {
        const url = URL.createObjectURL(a.file);
        objectUrls.push(url);
        preview.append(el('img', { src: url, alt: '已選擇的照片' }));
      }
      preview.append(el('p', { class: 'sv-file-name' }, `${a.file.name}（${formatSize(a.file.size)}）`));
    };

    input.addEventListener('change', async () => {
      let f = input.files[0];
      input.value = '';
      if (!f) return;
      const image = /^image\//.test(f.type);
      const limit = image ? MAX_IMAGE_MB : MAX_FILE_MB;
      if (f.size > limit * 1024 * 1024) {
        err.textContent = `檔案太大了，請選擇 ${limit}MB 以下的檔案`;
        return;
      }
      err.textContent = '';
      if (image) {
        pick.disabled = true;
        pick.textContent = '處理照片中…';
        f = await compressPhoto(f);
        pick.disabled = false;
      }
      if (f.size > MAX_FILE_MB * 1024 * 1024) {
        err.textContent = `檔案太大了，請選擇 ${MAX_FILE_MB}MB 以下的檔案`;
        paint();
        return;
      }
      a.file = f;
      paint();
      updateAction();
    });

    paint();
    return el('div', { class: 'sv-file' }, input, preview, pick, err);
  }

  // 照片壓縮：長邊縮到 IMAGE_MAX_SIDE、轉 JPEG。GIF 或無法讀取的格式維持原檔
  function compressPhoto(file) {
    if (file.type === 'image/gif') return Promise.resolve(file);
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const scale = Math.min(1, IMAGE_MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fff'; // 透明背景轉 JPEG 時填白
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          if (!blob || (blob.size >= file.size && scale === 1 && file.type === 'image/jpeg')) return resolve(file);
          const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
          resolve(new File([blob], name, { type: 'image/jpeg' }));
        }, 'image/jpeg', 0.85);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  function formatSize(bytes) {
    return bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
  }

  // ---------- 我的回答 ----------
  function replyFor(q, a) {
    const m = q.myAnswer || {};
    let compare = null;
    if (q.type === 'slider') {
      const mine = Number(m.value ?? 50);
      compare = el('div', { class: 'sv-compare' },
        compareRow('你', a.value, 'you'),
        compareRow('我', mine, 'me'));
    }
    return el('div', { class: 'sv-reply' },
      el('div', { class: 'sv-reply-label' }, '💬 我的回答'),
      el('div', { class: 'sv-bubble' },
        compare,
        m.text && m.text.trim() ? textBlock(m.text, 'sv-bubble-text') : null,
        m.image ? el('img', { class: 'sv-bubble-img', src: m.image, alt: '我的照片' }) : null,
      ),
    );
  }

  function compareRow(label, value, cls) {
    const fill = el('span', { class: 'sv-bar-fill ' + cls });
    fill.style.width = value + '%';
    return el('div', { class: 'sv-compare-row' },
      el('span', { class: 'sv-compare-label' }, label),
      el('div', { class: 'sv-bar' }, fill),
      el('b', {}, String(value)));
  }

  // ---------- 打包回覆 ----------
  function safeName(name) {
    return name.replace(/[\\/:*?"<>|]/g, '_');
  }

  async function buildZip() {
    const now = new Date();
    const lines = [`回覆者：${playerName}`, `時間：${now.toLocaleString('zh-TW')}`, ''];
    const json = { player: playerName, submittedAt: now.toISOString(), answers: [] };
    const files = [];

    survey.questions.forEach((q, i) => {
      const a = answers[q.id];
      let value = null;
      if (a) {
        if (q.type === 'slider') value = a.value;
        else if (q.type === 'choice') value = a.choice;
        else if (q.type === 'file') {
          if (a.file) {
            value = `files/Q${i + 1}_${safeName(a.file.name)}`;
            files.push({ name: value, data: a.file });
          }
        } else value = a.text.trim() || null;
      }
      const shown = value == null ? '（未回答）' : q.type === 'slider' ? `${value} / 100` : value;
      lines.push(`Q${i + 1}. ${q.title}`, `→ ${shown}`, '');
      json.answers.push({ no: i + 1, question: q.title, type: q.type, answer: value });
    });

    return MiniZip.makeZip([
      { name: '回覆.txt', data: '\ufeff' + lines.join('\r\n') },
      { name: 'answers.json', data: JSON.stringify(json, null, 2) },
      ...files,
    ]);
  }

  async function downloadZip() {
    const blob = await buildZip();
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const link = el('a', { href: url, download: `回覆_${safeName(playerName)}_${stamp}.zip` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  window.Survey = { start, buildZip };
})();
