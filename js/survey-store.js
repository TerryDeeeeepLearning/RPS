// 問卷資料：題型定義、預設內容、讀取與儲存
// 編輯器（editor.html）與遊戲頁（index.html）共用
(function () {
  'use strict';

  const DRAFT_KEY = 'rps-survey-draft';
  const PUBLISHED_URL = 'data/survey.json';

  const TYPES = {
    slider: '滑桿（0–100）',
    short: '簡短文字',
    long: '段落文字',
    choice: '單選',
    file: '上傳檔案',
  };

  const uid = () => Math.random().toString(36).slice(2, 9);

  function blankQuestion(type = 'short') {
    return {
      id: uid(),
      type,
      title: '',
      required: true,
      minLabel: '',       // slider
      maxLabel: '',       // slider
      options: ['選項 1', '選項 2'], // choice
      accept: 'image',    // file: image | any
      myAnswer: { value: 50, text: '', image: '' },
    };
  }

  function defaultSurvey() {
    const q = (type, props) => Object.assign(blankQuestion(type), props);
    return {
      // 按「開始猜拳」後跳出的提醒（**粗體**）
      notice: defaultNotice(),
      intro: {
        icon: '💌',   // 開頭小圖：Emoji
        image: '',    // 開頭小圖：上傳的圖片（有圖片時優先顯示）
        title: '謝謝你陪我猜拳！',
        text: '（在編輯器裡寫下你的介紹）\n\n接下來有幾個小問題，回答完每一題就能看到我的回答喔。',
      },
      outro: '謝謝你的回答 💛\n我會好好看完的！',
      outroIcon: '🎉', // 結尾小圖：Emoji
      outroImage: '',  // 結尾小圖：上傳的圖片（有圖片時優先顯示）
      questions: [
        q('slider', {
          title: '你現在的心情是？',
          minLabel: '很糟 😣', maxLabel: '超好 😆',
          myAnswer: { value: 85, text: '跟你猜完拳心情很好！', image: '' },
        }),
        q('file', {
          title: '上傳一張最近的照片',
          accept: 'image',
          myAnswer: { value: 50, text: '這是我最近拍的 📷（可在編輯器放照片）', image: '' },
        }),
        q('long', {
          title: '分享一件最近開心的事情',
          myAnswer: { value: 50, text: '最近開心的事就是做了這個小遊戲給你玩！', image: '' },
        }),
        q('choice', {
          title: '下次想再一起玩什麼？',
          required: false,
          options: ['再猜一次拳', '比手畫腳', '一起散步'],
          myAnswer: { value: 50, text: '我都可以，看你～', image: '' },
        }),
      ],
    };
  }

  function defaultNotice() {
    return {
      icon: '⏰',
      image: '',
      text: '此遊戲需要約 **10 分鐘**的時間，\n請確保你有獨自在房間的空閒時間，\n且心情愉悅 😊',
      okText: '我準備好了',
      cancelText: '再等等',
    };
  }

  function loadDraft() {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch { return null; }
  }

  /** 會丟出 QuotaExceededError（圖片太大時） */
  function saveDraft(survey) {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(survey));
  }

  function clearDraft() {
    localStorage.removeItem(DRAFT_KEY);
  }

  async function loadPublished() {
    try {
      const res = await fetch(PUBLISHED_URL, { cache: 'no-store' });
      if (res.ok) return await res.json();
    } catch { /* file:// 或網路錯誤 */ }
    return null;
  }

  // 遊戲頁：本機有草稿（你自己預覽時）優先，否則讀 data/survey.json
  async function loadForPlayer() {
    return loadDraft() || (await loadPublished()) || defaultSurvey();
  }

  window.SurveyStore = { TYPES, uid, blankQuestion, defaultSurvey, defaultNotice, loadDraft, saveDraft, clearDraft, loadPublished, loadForPlayer };
})();
