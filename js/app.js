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
    gameHint: $('#game-hint'),
    ownerBar: $('#owner-bar'),
    btnResetRoom: $('#btn-reset-room'),
    toast: $('#toast'),
  };

  const APP_TITLE = document.title;
  const MAIN_ROOM = 'main'; // 固定只有一個房間
  const PID_KEY = 'rps-pid';    // 玩家 ID（sessionStorage 為主，localStorage 讓重開分頁也能回到原座位）
  const MODE_KEY = 'rps-mode';  // sessionStorage：重新整理前在哪個畫面（main / survey）
  const PLAYED_KEY = 'rps-played'; // localStorage：是否已猜過至少一次拳
  const DONE_KEY = 'rps-survey-done'; // localStorage：是否已完成問答（survey.js 設定）
  const OWNER_KEY = 'rps-owner-key';  // localStorage：主人密碼

  // 🧪 測試開關在 js/config.js
  const TEST_UNLOCK_DONE = !!(window.APP_CONFIG && window.APP_CONFIG.TEST_UNLOCK_DONE);

  // 主人密碼：用「網址?owner=密碼」打開一次就會記住；「?owner=off」清除
  (function readOwnerKey() {
    const params = new URLSearchParams(location.search);
    const key = params.get('owner');
    if (key == null) return;
    if (key === 'off' || key === '') localStorage.removeItem(OWNER_KEY);
    else localStorage.setItem(OWNER_KEY, key);
    params.delete('owner');
    const qs = params.toString();
    history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
  })();
  const ownerKey = () => localStorage.getItem(OWNER_KEY) || '';
  let ownerWarned = false;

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
    els.ownerBar.classList.toggle('hidden', !(ownerKey() && Backend.isCloud));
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

  // 主人：重置房間（清掉對方的座位和比賽紀錄，例如對方換了手機進不來時）
  els.btnResetRoom.addEventListener('click', async () => {
    if (!confirm('要重置房間嗎？\n對方的座位、出拳和比分都會清掉。')) return;
    try {
      await Backend.resetRoom(ownerKey());
      toast('✓ 房間已重置');
    } catch (err) {
      toast(err.message === 'FORBIDDEN' ? '主人密碼不正確' : '重置失敗，請稍後再試');
    }
  });

  // 主人裝置不用猜拳也能點（方便預覽問答）
  function hasPlayed() {
    return TEST_UNLOCK_DONE || !!ownerKey() || localStorage.getItem(PLAYED_KEY) === '1';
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
    setTimeout(() => toast('猜完囉！點下面的「玩完請點我」👇'), 1200);
  }

  // 只斷線、不讓出座位（非同步玩法：座位一直保留）
  function disconnect() {
    const c = conn;
    conn = null;
    if (c) c.suspend();
  }

  function openSurvey() {
    disconnect();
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
      conn = await Backend.connect({ room, playerId, name: getName(), ownerKey: ownerKey() });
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

  // 「‹」回主畫面：座位、出拳都會保留，之後按「開始猜拳」就回到原位
  function leave() {
    disconnect();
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
      // 被主人重置房間、7 天沒動靜被清空，或座位被別人坐走
      conn = null;
      sessionStorage.removeItem(MODE_KEY);
      showScreen('lobby');
      showFormError('房間已經重置了，請重新按「開始猜拳」');
      return;
    }
    if (animating) { pendingView = view; return; }
    const first = !prev;

    // 有存主人密碼但伺服器不認 → 提醒一次
    if (first && ownerKey() && Backend.isCloud && !view.me.owner && !ownerWarned) {
      ownerWarned = true;
      toast('主人密碼不正確，目前是一般玩家');
    }
    notify(prev, view);
    prev = view;

    // 重新整理回來時若本輪已揭曉，不重播動畫
    if (first && view.revealed) revealedRound = view.round;

    if ((view.revealed || view.history.length) && !view.me.owner) markPlayed();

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

    // 對方（非主人）猜完一次後，要先完成「玩完請點我」才能再玩
    const isOwner = !!me.owner;
    const locked = !isOwner
      && localStorage.getItem(PLAYED_KEY) === '1'
      && localStorage.getItem(DONE_KEY) !== '1';

    // 計分板
    els.meName.textContent = (isOwner ? '👑 ' : '') + me.name + '（你）';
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
    let hint = '';
    let oppHand = { text: '?', cls: 'empty' };
    let myHand = { text: '', cls: 'empty' };
    const oppAway = !opp || opp.online === false;

    if (locked && !view.revealed) {
      status = '先點「玩完請點我」看完再玩喔';
      statusCls = 'waiting';
    } else if (!opp && !me.move) {
      status = '新的一輪：請出拳';
      statusCls = '';
      oppHand = { text: '…', cls: 'empty' };
      hint = '對方還沒加入，你可以先出拳';
    } else if (!opp && me.move) {
      status = '已出拳，等待對方加入…';
      statusCls = 'waiting';
      oppHand = { text: '…', cls: 'empty' };
      myHand = { text: M[me.move].emoji, cls: 'shown' };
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

    // 已出拳、還在等對方 → 告訴他可以先關掉
    if (me.move && !view.revealed) {
      hint = isOwner
        ? '可以關閉視窗了，對方出拳時會寄信通知你 📩'
        : oppAway ? '對方出拳後就會揭曉，可以先關閉視窗，晚點再回來看' : '';
    }
    if (view.revealed && !shaking && locked) hint = '看完「玩完請點我」才能再玩喔';

    els.status.textContent = status;
    els.status.className = 'status ' + statusCls;
    els.gameHint.textContent = shaking ? '' : hint;
    setHand(els.oppHand, oppHand);
    setHand(els.myHand, myHand);

    // 底部按鈕
    //  結果畫面：主人 → 再來一輪；對方 → 玩完請點我（看完問答後才有再來一輪）
    //  被鎖住時：只顯示玩完請點我
    const showResult = view.revealed && !shaking;
    const showChoices = !showResult && !locked;
    els.choices.classList.toggle('hidden', !showChoices);
    els.btnNext.classList.toggle('hidden', !(showResult && !locked));
    els.btnDoneGame.classList.toggle('hidden', isOwner || !(showResult || locked));
    els.choices.classList.toggle('attention', !!opp && opp.hasMoved && !me.move);
    for (const btn of els.choices.querySelectorAll('.choice')) {
      btn.disabled = !!me.move || view.revealed;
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
