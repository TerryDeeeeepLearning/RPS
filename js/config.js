// ===== 網站設定 =====
window.APP_CONFIG = {
  // 部署 Cloudflare Worker 後，把網址貼在這裡（結尾不要加 /）
  // 例如 'https://rps-game.yourname.workers.dev'
  // 留空 = 不連雲端，用本機模擬（同一台電腦開兩個分頁測試，問答不會寄信）
  API_BASE: 'https://rps-game.terry-games.workers.dev',

  // 🧪 測試開關：true = 「玩完請點我」不用先猜拳就能點
  TEST_UNLOCK_DONE: false,
};
