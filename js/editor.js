// 問題編輯器
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const { TYPES } = SurveyStore;
  const TYPE_ICONS = { slider: '🎚️', short: '✏️', long: '📄', choice: '🔘', file: '📎' };

  const els = {
    status: $('#ed-status'),
    noticeIcon: $('#ed-notice-icon'),
    noticeText: $('#ed-notice-text'),
    noticeOk: $('#ed-notice-ok'),
    noticeCancel: $('#ed-notice-cancel'),
    introIcon: $('#ed-intro-icon'),
    outroIcon: $('#ed-outro-icon'),
    introTitle: $('#ed-intro-title'),
    introText: $('#ed-intro-text'),
    outro: $('#ed-outro'),
    questions: $('#ed-questions'),
    addButtons: $('#ed-add-buttons'),
    btnExport: $('#ed-export'),
    inputImport: $('#ed-import'),
    btnReset: $('#ed-reset'),
  };

  let survey = null;
  let saveTimer = null;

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

  // ---------- 載入 / 儲存 ----------
  async function init() {
    const draft = SurveyStore.loadDraft();
    survey = draft || (await SurveyStore.loadPublished()) || SurveyStore.defaultSurvey();
    normalize();
    renderAll();
    setStatus(draft ? '已載入本機草稿' : '已載入目前發布的問題');
  }

  // 補齊缺少的欄位（匯入舊檔時）
  function normalize() {
    survey.notice = Object.assign(SurveyStore.defaultNotice(), survey.notice);
    survey.intro = Object.assign({ icon: '💌', image: '', title: '', text: '' }, survey.intro);
    survey.outro = survey.outro || '';
    if (survey.outroIcon == null) survey.outroIcon = '🎉';
    if (survey.outroImage == null) survey.outroImage = '';
    survey.questions = (survey.questions || []).map((q) => {
      const base = SurveyStore.blankQuestion(q.type in TYPES ? q.type : 'short');
      return Object.assign(base, q, { myAnswer: Object.assign(base.myAnswer, q.myAnswer) });
    });
  }

  function save() {
    clearTimeout(saveTimer);
    setStatus('儲存中…');
    saveTimer = setTimeout(() => {
      try {
        SurveyStore.saveDraft(survey);
        setStatus('✓ 已自動儲存 ' + new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }));
      } catch {
        setStatus('⚠ 儲存失敗：瀏覽器空間不足，請刪掉幾張圖片', true);
      }
    }, 300);
  }

  function setStatus(text, isError = false) {
    els.status.textContent = text;
    els.status.classList.toggle('error', isError);
  }

  // ---------- 畫面 ----------
  function renderAll() {
    // 開始前提醒
    iconPicker(els.noticeIcon, {
      get: () => ({ icon: survey.notice.icon, image: survey.notice.image }),
      set: ({ icon, image }) => {
        if (icon !== undefined) survey.notice.icon = icon;
        if (image !== undefined) survey.notice.image = image;
      },
      placeholder: 'Emoji，例如 ⏰',
    });
    els.noticeText.value = survey.notice.text;
    els.noticeOk.value = survey.notice.okText;
    els.noticeCancel.value = survey.notice.cancelText;

    // 開頭小圖存在 intro.icon / intro.image；結尾小圖存在 outroIcon / outroImage
    iconPicker(els.introIcon, {
      get: () => ({ icon: survey.intro.icon, image: survey.intro.image }),
      set: ({ icon, image }) => {
        if (icon !== undefined) survey.intro.icon = icon;
        if (image !== undefined) survey.intro.image = image;
      },
      placeholder: 'Emoji，例如 💌',
    });
    iconPicker(els.outroIcon, {
      get: () => ({ icon: survey.outroIcon, image: survey.outroImage }),
      set: ({ icon, image }) => {
        if (icon !== undefined) survey.outroIcon = icon;
        if (image !== undefined) survey.outroImage = image;
      },
      placeholder: 'Emoji，例如 🎉',
    });
    els.introTitle.value = survey.intro.title;
    els.introText.value = survey.intro.text;
    els.outro.value = survey.outro;
    renderQuestions();
  }

  // ---------- 小圖選擇器（Emoji 或上傳圖片），開頭與結尾共用 ----------
  function iconPicker(container, { get, set, placeholder }) {
    const preview = el('div', { class: 'ed-icon-preview', 'aria-label': '小圖預覽' });
    const emoji = el('input', {
      class: 'ed-input ed-icon-emoji', maxLength: 8, placeholder, 'aria-label': '小圖 Emoji', value: get().icon,
    });
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    const upload = el('button', { class: 'ed-btn small', type: 'button', onclick: () => file.click() });
    const removeBtn = el('button', {
      class: 'ed-btn small danger', type: 'button',
      onclick: () => { set({ image: '' }); paint(); save(); },
    }, '移除圖片');

    function paint() {
      const { icon, image } = get();
      if (image) preview.replaceChildren(el('img', { src: image, alt: '小圖' }));
      else if (icon.trim()) preview.replaceChildren(icon);
      else preview.replaceChildren(el('span', { class: 'ed-icon-none' }, '不顯示'));
      removeBtn.classList.toggle('hidden', !image);
      upload.textContent = image ? '🖼 更換圖片' : '🖼 上傳圖片';
      emoji.disabled = !!image;
    }

    emoji.addEventListener('input', () => { set({ icon: emoji.value.trim() }); paint(); save(); });
    file.addEventListener('change', async () => {
      const f = file.files[0];
      file.value = '';
      if (!f) return;
      setStatus('處理圖片中…');
      try {
        set({ image: await compressImage(f, 320) });
        paint();
        save();
      } catch {
        setStatus('⚠ 這張圖片無法讀取', true);
      }
    });

    paint();
    container.replaceChildren(
      el('div', { class: 'ed-icon-row' },
        preview,
        el('div', { class: 'ed-icon-controls' },
          emoji,
          el('div', { class: 'ed-icon-buttons' }, upload, removeBtn),
          file)),
    );
  }

  els.noticeText.addEventListener('input', (e) => { survey.notice.text = e.target.value; save(); });
  els.noticeOk.addEventListener('input', (e) => { survey.notice.okText = e.target.value.trim(); save(); });
  els.noticeCancel.addEventListener('input', (e) => { survey.notice.cancelText = e.target.value.trim(); save(); });
  els.introTitle.addEventListener('input', (e) => { survey.intro.title = e.target.value; save(); });
  els.introText.addEventListener('input', (e) => { survey.intro.text = e.target.value; save(); });
  els.outro.addEventListener('input', (e) => { survey.outro = e.target.value; save(); });

  function renderQuestions() {
    if (!survey.questions.length) {
      els.questions.replaceChildren(el('p', { class: 'ed-empty' }, '還沒有問題，從下面新增一題吧 👇'));
      return;
    }
    els.questions.replaceChildren(...survey.questions.map(questionCard));
  }

  function questionCard(q, i) {
    const total = survey.questions.length;
    const typeSelect = el('select', {
      class: 'ed-select',
      'aria-label': '題型',
      onchange: (e) => { q.type = e.target.value; save(); renderQuestions(); },
    }, Object.entries(TYPES).map(([v, label]) =>
      el('option', { value: v, selected: q.type === v }, `${TYPE_ICONS[v]} ${label}`)));

    return el('section', { class: 'ed-card ed-q', 'data-id': q.id },
      el('div', { class: 'ed-q-head' },
        el('span', { class: 'ed-q-no' }, `第 ${i + 1} 題`),
        typeSelect,
        el('div', { class: 'ed-q-tools' },
          toolBtn('↑', '上移', i === 0, () => move(i, -1)),
          toolBtn('↓', '下移', i === total - 1, () => move(i, 1)),
          toolBtn('🗑', '刪除', false, () => remove(i)),
        ),
      ),
      el('textarea', {
        class: 'ed-input ed-q-title', rows: 2, value: q.title,
        placeholder: '問題內容，例如：你現在的心情是？',
        oninput: (e) => { q.title = e.target.value; save(); },
      }),
      el('label', { class: 'ed-check' },
        el('input', { type: 'checkbox', checked: q.required, onchange: (e) => { q.required = e.target.checked; save(); } }),
        '必填'),
      typeSettings(q),
      mySection(q),
    );
  }

  function toolBtn(text, label, disabled, onclick) {
    return el('button', { class: 'ed-tool', type: 'button', title: label, 'aria-label': label, disabled, onclick }, text);
  }

  function typeSettings(q) {
    switch (q.type) {
      case 'slider':
        return el('div', { class: 'ed-row' },
          el('label', { class: 'ed-label' }, '0 那端的文字',
            el('input', { class: 'ed-input', value: q.minLabel, placeholder: '例如：很糟 😣', oninput: (e) => { q.minLabel = e.target.value; save(); } })),
          el('label', { class: 'ed-label' }, '100 那端的文字',
            el('input', { class: 'ed-input', value: q.maxLabel, placeholder: '例如：超好 😆', oninput: (e) => { q.maxLabel = e.target.value; save(); } })),
        );
      case 'choice':
        return el('label', { class: 'ed-label' }, '選項（一行一個）',
          el('textarea', {
            class: 'ed-input', rows: 4, value: (q.options || []).join('\n'),
            oninput: (e) => { q.options = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean); save(); },
          }));
      case 'file':
        return el('label', { class: 'ed-label' }, '允許的檔案',
          el('select', { class: 'ed-select', onchange: (e) => { q.accept = e.target.value; save(); } },
            el('option', { value: 'image', selected: q.accept !== 'any' }, '只限圖片'),
            el('option', { value: 'any', selected: q.accept === 'any' }, '任何檔案')));
      default:
        return null;
    }
  }

  function mySection(q) {
    const m = q.myAnswer;
    let sliderRow = null;
    if (q.type === 'slider') {
      const valueLabel = el('b', { class: 'ed-mine-value' }, String(m.value));
      sliderRow = el('div', { class: 'ed-mine-slider' },
        el('span', {}, '我的分數'),
        el('input', {
          type: 'range', min: 0, max: 100, value: m.value,
          oninput: (e) => { m.value = Number(e.target.value); valueLabel.textContent = m.value; save(); },
        }),
        valueLabel);
    }

    const fileInput = el('input', { type: 'file', accept: 'image/*', hidden: true });
    fileInput.addEventListener('change', async () => {
      const f = fileInput.files[0];
      if (!f) return;
      setStatus('處理圖片中…');
      try {
        m.image = await compressImage(f);
        save();
        renderQuestions();
      } catch {
        setStatus('⚠ 這張圖片無法讀取', true);
      }
    });

    const imageRow = m.image
      ? el('div', { class: 'ed-mine-image' },
          el('img', { src: m.image, alt: '我的回答圖片' }),
          el('button', { class: 'ed-btn danger small', type: 'button', onclick: () => { m.image = ''; save(); renderQuestions(); } }, '移除圖片'))
      : el('button', { class: 'ed-btn small', type: 'button', onclick: () => fileInput.click() }, '🖼 加入圖片');

    return el('div', { class: 'ed-mine' },
      el('div', { class: 'ed-mine-title' }, '💬 我的回答（對方按確認後才看得到）'),
      sliderRow,
      el('textarea', {
        class: 'ed-input', rows: 3, value: m.text, placeholder: '寫下你的回答…（留空且沒有圖片就不顯示）',
        oninput: (e) => { m.text = e.target.value; save(); },
      }),
      fileInput,
      imageRow,
    );
  }

  // 縮小圖片，避免超過瀏覽器儲存上限（PNG/GIF/WebP 保留透明背景）
  function compressImage(file, maxSize = 1000, quality = 0.82) {
    const mime = /png|gif|webp/.test(file.type) ? 'image/png' : 'image/jpeg';
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL(mime, quality));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  // ---------- 題目操作 ----------
  function move(i, dir) {
    const qs = survey.questions;
    [qs[i], qs[i + dir]] = [qs[i + dir], qs[i]];
    save();
    renderQuestions();
  }

  function remove(i) {
    const title = survey.questions[i].title || '這一題';
    if (!confirm(`確定要刪除「${title}」嗎？`)) return;
    survey.questions.splice(i, 1);
    save();
    renderQuestions();
  }

  for (const [type, label] of Object.entries(TYPES)) {
    els.addButtons.append(el('button', {
      class: 'ed-btn', type: 'button',
      onclick: () => {
        const q = SurveyStore.blankQuestion(type);
        if (type === 'slider') { q.minLabel = '0'; q.maxLabel = '100'; }
        survey.questions.push(q);
        save();
        renderQuestions();
        const card = els.questions.lastElementChild;
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.querySelector('.ed-q-title').focus({ preventScroll: true });
      },
    }, `${TYPE_ICONS[type]} ${label}`));
  }

  // ---------- 匯出 / 匯入 / 還原 ----------
  els.btnExport.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(survey, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: 'survey.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    setStatus('已匯出 survey.json，放到 data/ 資料夾再上傳 GitHub 即可');
  });

  els.inputImport.addEventListener('change', async () => {
    const f = els.inputImport.files[0];
    els.inputImport.value = '';
    if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.questions)) throw new Error('format');
      if (!confirm('匯入會取代目前編輯中的內容，確定嗎？')) return;
      survey = data;
      normalize();
      renderAll();
      save();
    } catch {
      setStatus('⚠ 檔案格式不正確', true);
    }
  });

  els.btnReset.addEventListener('click', async () => {
    if (!confirm('要丟掉本機草稿，還原成目前 data/survey.json 的內容嗎？')) return;
    SurveyStore.clearDraft();
    survey = (await SurveyStore.loadPublished()) || SurveyStore.defaultSurvey();
    normalize();
    renderAll();
    setStatus('已還原（尚未修改）');
  });

  init();
})();
