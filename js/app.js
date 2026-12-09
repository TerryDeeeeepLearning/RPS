// 畫面與互動
(function () {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const els = {
    lobby: $('#screen-lobby'),
    game: $('#screen-game'),
    survey: $('#screen-survey'),
    form: $('#lobby-form'),
    inputName: $('#input-name'),
    formError: $('#form-error'),
    btnJoin: $('#btn-join'),
    lobbyHint: $('#lobby-hint'),
    doneButtons: document.querySelectorAll('.btn-done'),
    btnDoneLobby: $('#btn-done-lobby'),
    btnDoneGame: $('#btn-done-game'),
    modalStart: $('#modal-start'),
    modalIcon: $('#modal-start-icon'),
    modalText: $('#modal-start-text'),
    modalOk: $('#modal-ok'),
    modalCancel: $('#modal-cancel'),
    btnLeave: $('#btn-leave'),
    btnShare: $('#btn-share'),
    topTitle: $('#top-title'),
    meName: $('#me-name'),
    meScore: $('#me-score'),
    oppName: $('#opp-name'),
    oppScore: $('#opp-score'),
    roundNo: $('#round-no'),
    history: $('#history'),
    oppHand: $('#opp-hand'),
    myHand: $('#my-hand'),
    status: $('#status'),
    choices: $('#choices'),
    btnNext: $('#btn-next'),
    toast: $('#toast'),
  };

  const APP_TITLE = document.title;
  const MAIN_ROOM = 'main'; // 固定只有一個房間
  const PID_KEY = 'rps-pid';    // 玩家 ID（sessionStorage 為主，localStorage 讓重開分頁也能回到原座位）
  const MODE_KEY = 'rps-mode';  // sessionStorage：重新整理前在哪個畫面（main / survey）
  const PLAYED_KEY = 'rps-played'; // localStorage：是否已猜過至少一次拳

  // 🧪 測試開關在 js/config.js
  const TEST_UNLOCK_DONE = !!(window.APP_CONFIG && window.APP_CONFIG.TEST_UNLOCK_DONE);

  let playerId = null;
  let conn = null;
  let prev = null;           // 上一次的畫面狀態，用來偵測變化發通知
  let animating = false;
  let pendingView = null;
  let revealedRound = 0;     // 已播放揭曉動畫的回合

  // ================= 啟動 =================
  const newId = () => Math.random().toString(36).slice(2, 10);

  // 取得玩家 ID：重新整理沿用；「複製分頁」會連 sessionStorage 一起複製，
  // 所以先用 BroadcastChannel 問問看是否有別的分頁正在使用同一個 ID。
  async function resolvePlayerId() {
    let id = sessionStorage.getItem(PID_KEY) || localStorage.getItem(PID_KEY);
    if ('BroadcastChannel' in window) {
      if (id) {
        const probe = new BroadcastChannel('rps-tabs');
        const taken = await new Promise((res) => {
          probe.onmessage = (e) => { if (e.data.type === 'taken' && e.data.id === id) res(true); };
          probe.postMessage({ type: 'who', id });
          setTimeout(() => res(false), 150);
        });
        probe.close();
        if (taken) id = null;
      }
      if (!id) id = newId();
      const ch = new BroadcastChannel('rps-tabs');
      ch.onmessage = (e) => {
        if (e.data.type === 'who' && e.data.id === playerId) ch.postMessage({ type: 'taken', id: playerId });
      };
    }
    if (!id) id = newId();
    sessionStorage.setItem(PID_KEY, id);
    localStorage.setItem(PID_KEY, id);
    return id;
  }

  // 開始前提醒：內容來自 survey.json 的 notice（在問題編輯器修改）
  // 文字中用 **兩個星號** 包起來的字會變粗體
  async function loadNotice() {
    let survey;
    try { survey = await SurveyStore.loadForPlayer(); } catch { return; }
    const n = survey && survey.notice;
    if (!n) return;
    if (n.image) {
      els.modalIcon.replaceChildren(Object.assign(document.createElement('img'), { src: n.image, className: 'modal-img', alt: '' }));
    } else {
      els.modalIcon.textContent = n.icon || '';
      els.modalIcon.classList.toggle('hidden', !n.icon);
    }
    if (n.text) {
      const escaped = n.text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
      els.modalText.innerHTML = escaped.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    }
    if (n.okText) els.modalOk.textContent = n.okText;
    if (n.cancelText) els.modalCancel.textContent = n.cancelText;
  }

  async function init() {
    updateDoneButtons();
    loadNotice();
    // 測試用：網址加 #survey 直接進問答
    const mode = location.hash === '#survey' ? 'survey' : sessionStorage.getItem(MODE_KEY);
    if (mode === 'main') {
      // 重新整理前在遊戲中 → 直接顯示對戰畫面，避免閃回大廳
      showScreen('game');
      els.status.textContent = '重新連線中…';
      els.status.className = 'status waiting';
    }
    playerId = await resolvePlayerId();
    if (mode === 'main') join({ room: MAIN_ROOM });
    else if (mode === 'survey') openSurvey();
  }

  // ================= 大廳 =================
  els.inputName.value = localStorage.getItem('rps-name') || '';

  // 開始猜拳 → 先跳出提醒
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!playerId) return;
    els.modalStart.classList.remove('hidden');
    els.modalOk.focus();
  });
  els.modalCancel.addEventListener('click', () => els.modalStart.classList.add('hidden'));
  els.modalStart.addEventListener('click', (e) => {
    if (e.target === els.modalStart) els.modalStart.classList.add('hidden');
  });
  els.modalOk.addEventListener('click', () => {
    els.modalStart.classList.add('hidden');
    join({ room: MAIN_ROOM });
  });

  // 「玩完請點我」
  els.doneButtons.forEach((b) => b.addEventListener('click', () => {
    if (!b.disabled) openSurvey();
  }));

  function hasPlayed() {
    return TEST_UNLOCK_DONE || localStorage.getItem(PLAYED_KEY) === '1';
  }

  // 主畫面的按鈕：猜過拳才能點（對戰結果畫面的按鈕只在揭曉後出現，見 render）
  function updateDoneButtons() {
    els.btnDoneLobby.disabled = !hasPlayed();
    els.btnDoneLobby.classList.toggle('glow', localStorage.getItem(PLAYED_KEY) === '1');
    els.lobbyHint.textContent = localStorage.getItem(PLAYED_KEY) === '1'
      ? '猜拳完成！可以點「玩完請點我」囉 👆'
      : '先猜一次拳，「玩完請點我」就會亮起來喔';
  }

  // 第一次猜完拳 → 解鎖並提示
  function markPlayed() {
    if (localStorage.getItem(PLAYED_KEY) === '1') return;
    localStorage.setItem(PLAYED_KEY, '1');
    updateDoneButtons();
    setTimeout(() => toast('玩夠了可以點下面的「玩完請點我」👇'), 1200);
  }

  function openSurvey() {
    const c = conn;
    conn = null;
    if (c) c.leave();
    sessionStorage.setItem(MODE_KEY, 'survey');
    if (location.hash) history.replaceState(null, '', location.pathname);
    showScreen('survey');
    Survey.start({ name: getName(), exit: backToLobby });
  }

  function backToLobby() {
    sessionStorage.removeItem(MODE_KEY);
    updateDoneButtons();
    showScreen('lobby');
  }

  function getName() {
    const name = els.inputName.value.trim() || '玩家' + (playerId || newId()).slice(0, 3).toUpperCase();
    localStorage.setItem('rps-name', els.inputName.value.trim());
    return name;
  }

  function showFormError(msg) {
    els.formError.textContent = msg;
  }

  async function join({ room }) {
    showFormError('');
    setLobbyBusy(true);
    try {
      conn = await Backend.connect({ room, playerId, name: getName() });
    } catch (err) {
      setLobbyBusy(false);
      sessionStorage.removeItem(MODE_KEY);
      showScreen('lobby');
      return showFormError(err.message === 'ROOM_FULL' ? '目前已有兩位玩家在遊戲中，請稍後再試' : '連線失敗，請檢查網路後再試一次');
    }
    setLobbyBusy(false);
    sessionStorage.setItem(MODE_KEY, 'main');
    prev = null;
    revealedRound = 0;
    updateDoneButtons();
    showScreen('game');
    if (conn.onConnection) {
      conn.onConnection((ok) => toast(ok ? '✓ 已重新連線' : '連線中斷，重新連線中…'));
    }
    conn.onState(onState);
  }

  function setLobbyBusy(busy) {
    els.btnJoin.disabled = busy;
    els.btnJoin.textContent = busy ? '連線中…' : '開始猜拳';
  }

  function leave() {
    const c = conn;
    conn = null;
    if (c) c.leave();
    backToLobby();
  }

  function showScreen(name) {
    els.lobby.classList.toggle('active', name === 'lobby');
    els.game.classList.toggle('active', name === 'game');
    els.survey.classList.toggle('active', name === 'survey');
  }

  // ================= 對戰 =================
  els.choices.addEventListener('click', (e) => {
    const btn = e.target.closest('.choice');
    if (!btn || btn.disabled || !conn) return;
    vibrate(30);
    conn.submitMove(btn.dataset.move);
  });

  els.btnNext.addEventListener('click', () => conn && conn.nextRound());
  els.btnLeave.addEventListener('click', leave);
  els.btnShare.addEventListener('click', share);
  // 關閉/重新整理頁面：不直接離開，只保留座位幾秒（重新整理會回到原位）
  // pagehide 在手機上比 beforeunload 可靠
  window.addEventListener('pagehide', () => conn && conn.suspend());
  // 從瀏覽器的「上一頁快取」還原時，連線已停止 → 重新載入以重新連線
  window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

  function onState(view) {
    if (view.kicked) {
      // 離線太久且座位已被別人坐走
      conn = null;
      sessionStorage.removeItem(MODE_KEY);
      showScreen('lobby');
      showFormError('你已離線太久，座位已被其他玩家使用');
      return;
    }
    if (animating) { pendingView = view; return; }
    const first = !prev;
    notify(prev, view);
    prev = view;

    // 重新整理回來時若本輪已揭曉，不重播動畫
    if (first && view.revealed) revealedRound = view.round;

    if (view.revealed || view.history.length) markPlayed();

    if (view.revealed && revealedRound !== view.round) {
      revealedRound = view.round;
      playReveal(view);
    } else {
      render(view);
    }
  }

  // 揭曉動畫：「剪刀・石頭・布！」甩手 0.9 秒後亮出結果
  function playReveal(view) {
    animating = true;
    render(view, { shaking: true });
    setTimeout(() => {
      animating = false;
      render(view);
      bumpScore(view);
      if (pendingView) {
        const v = pendingView;
        pendingView = null;
        onState(v);
      }
    }, 900);
  }

  function render(view, { shaking = false } = {}) {
    const { me, opp } = view;
    const M = RPS.MOVES;
    if (!me) return; // 已離開

    // 計分板
    els.meName.textContent = me.name + '（你）';
    els.meScore.textContent = shaking ? els.meScore.textContent : me.score;
    els.oppName.textContent = opp ? opp.name + (opp.online === false ? '（離線）' : '') : '等待中…';
    els.oppScore.textContent = opp ? (shaking ? els.oppScore.textContent : opp.score) : '-';
    els.roundNo.textContent = view.round;

    // 最近戰績（最新在左，最多 6 筆）
    els.history.innerHTML = view.history
      .slice(shaking ? -7 : -6, shaking ? -1 : undefined)
      .reverse()
      .slice(0, 6)
      .map((h) => `<li class="${h.result}">${M[h.mine].emoji}${M[h.theirs].emoji}</li>`)
      .join('');

    // 中央狀態
    let status, statusCls;
    let oppHand = { text: '?', cls: 'empty' };
    let myHand = { text: '', cls: 'empty' };

    if (!opp) {
      status = '等待對手加入…';
      statusCls = 'waiting';
      oppHand = { text: '…', cls: 'empty' };
    } else if (view.revealed) {
      if (shaking) {
        status = '剪刀・石頭・布！';
        statusCls = '';
        oppHand = { text: '✊', cls: 'shown shake' };
        myHand = { text: '✊', cls: 'shown shake' };
      } else {
        const r = RPS.judge(me.move, opp.move);
        status = r > 0 ? '你贏了！🎉' : r < 0 ? '你輸了 😢' : '平手 🤝';
        statusCls = r > 0 ? 'win' : r < 0 ? 'lose' : 'draw';
        oppHand = { text: M[opp.move].emoji, cls: 'shown ' + (r < 0 ? 'winner' : r > 0 ? 'loser' : '') };
        myHand = { text: M[me.move].emoji, cls: 'shown ' + (r > 0 ? 'winner' : r < 0 ? 'loser' : '') };
      }
    } else if (me.move) {
      status = '已出拳，等待對方…';
      statusCls = 'waiting';
      myHand = { text: M[me.move].emoji, cls: 'shown' };
    } else if (opp.hasMoved) {
      status = '對方已出拳：換你';
      statusCls = 'your-turn';
      oppHand = { text: '✓', cls: 'ready' };
    } else {
      status = '新的一輪：請出拳';
      statusCls = '';
    }

    els.status.textContent = status;
    els.status.className = 'status ' + statusCls;
    setHand(els.oppHand, oppHand);
    setHand(els.myHand, myHand);

    // 底部按鈕：結果畫面顯示「再來一輪」＋「玩完請點我」
    const showNext = view.revealed && !shaking;
    els.choices.classList.toggle('hidden', showNext);
    els.btnNext.classList.toggle('hidden', !showNext);
    els.btnDoneGame.classList.toggle('hidden', !showNext);
    els.choices.classList.toggle('attention', !!opp && opp.hasMoved && !me.move);
    for (const btn of els.choices.querySelectorAll('.choice')) {
      btn.disabled = !opp || !!me.move || view.revealed;
      btn.classList.toggle('selected', btn.dataset.move === me.move);
    }
  }

  function setHand(el, { text, cls }) {
    el.className = el.className.split(' ').filter((c) => c === 'hand-slot' || c.endsWith('-slot')).join(' ') + ' ' + cls;
    el.innerHTML = `<span class="hand">${text}</span>`;
  }

  function bumpScore(view) {
    const r = RPS.judge(view.me.move, view.opp.move);
    const el = r > 0 ? els.meScore : r < 0 ? els.oppScore : null;
    if (!el) return;
    el.classList.remove('score-bump');
    void el.offsetWidth; // 重新觸發動畫
    el.classList.add('score-bump');
  }

  // ================= 通知 =================
  function notify(p, v) {
    if (!p || !v.me) return;
    if (!p.opp && v.opp) {
      toast(`${v.opp.name} 加入了！`);
      vibrate(100);
    } else if (p.opp && !v.opp) {
      toast('對手已離開');
    } else if (v.opp && p.opp && !p.opp.hasMoved && v.opp.hasMoved && !v.me.move && !v.revealed) {
      toast('🔔 對方已出拳，換你！');
      vibrate([120, 60, 120]);
      flashTitle('🔔 換你出拳！');
    } else if (!p.revealed && v.revealed) {
      vibrate(60);
      flashTitle('🎲 結果出爐！');
    } else if (p.revealed && !v.revealed && v.round > p.round) {
      flashTitle('🆕 新的一輪');
    }
  }

  let toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
  }

  function vibrate(pattern) {
    if (navigator.vibrate) navigator.vibrate(pattern);
  }

  // 分頁在背景時改標題提醒
  function flashTitle(text) {
    if (document.hidden) document.title = text;
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) document.title = APP_TITLE;
  });

  async function share() {
    const url = location.origin + location.pathname;
    const text = '來跟我猜拳！';
    try {
      if (navigator.share) {
        await navigator.share({ title: '猜拳對決', text, url });
      } else {
        await navigator.clipboard.writeText(url);
        toast('已複製邀請連結');
      }
    } catch {
      /* 使用者取消分享 */
    }
  }

  init();
})();
