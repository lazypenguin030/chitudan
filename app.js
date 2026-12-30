'use strict';
/* =========================================================
   吃土單查詢：主程式
   一般不需要改這個檔案，設定請改 config.js
   ========================================================= */

const STATUS_COLORS = { '未喊單': 'yellow', '成功': 'green', '失敗': 'red', '已交貨': 'gray' };
const STATUSES = Object.keys(STATUS_COLORS);
const TRADE_TYPES = ['收', '換', '售'];
const SELLERS = ['官方', '代購'];
const VERSIONS = ['台版', '日版'];
const DONE = ['已交貨', '失敗'];            // 這兩種狀態不再提醒
const SUM_MODES = { agent: '按代購商', group: '按群組', date: '按交貨時間', all: '全部加總' };   // 排列方式＝加總方式
const COUNTED = ['成功', '已交貨'];   // 只有真的買到的才算進總金額
const KIND_CLASS = { '提醒': 'note', '交貨': 'deliver', '付款': 'pay', '付款＋交貨': 'mix' };
const REMINDER_DAY_OPTIONS = [7, 14, 30, 60, 0];   // 0 = 全部顯示
const DEFAULT_REMINDER_DAYS = 0;
const TABLE = { game: 'games', activity: 'activities' };
const LABEL = { game: '遊戲', activity: '活動' };

/* ---------------- 小工具 ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const daysFrom = s => Math.round((new Date(s + 'T00:00:00') - new Date(todayStr() + 'T00:00:00')) / 86400000);
const fmtDate = s => { if (!s) return ''; const [, m, d] = s.split('-'); return `${+m}/${+d}`; };
const fmtDateY = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${y}/${+m}/${+d}`; };
const fmtTime = s => { const d = new Date(s); return isNaN(d) ? '' : `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const money = n => (n === null || n === undefined || n === '') ? '' : 'NT$ ' + Number(n).toLocaleString('zh-TW');
const whenText = d => d === 0 ? '今天' : d < 0 ? `已過 ${-d} 天` : `${d} 天後`;
const safeUrl = u => { u = String(u || '').trim(); if (!u) return ''; return /^https?:\/\//i.test(u) ? u : 'https://' + u; };
const bySort = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id - b.id;
const byId = (table, id) => state.data[table].find(r => r.id === id);
// 活動是否已完成：手動標記優先；自動＝沒有「成功（還沒交貨）」的紀錄，而且至少有一筆已交貨或失敗
function isActDone(a) {
  if (!a) return false;
  if (a.done_mode === 'done') return true;
  if (a.done_mode === 'open') return false;
  const ps = state.data.purchases.filter(p => p.activity_id === a.id);
  return !ps.some(p => p.status === '成功') && ps.some(p => p.status === '已交貨' || p.status === '失敗');
}
// 遊戲裡的活動：進行中的在前面，已完成的排到最後（各自照拖曳排好的順序）
function gameActs(gid) {
  const all = state.data.activities.filter(a => a.game_id === gid).sort(bySort);
  return [...all.filter(a => !isActDone(a)), ...all.filter(isActDone)];
}
const monthText = m => { if (!m) return ''; const [y, mm] = m.split('-'); return `${y} 年 ${+mm} 月`; };
const monthLastDay = m => { const [y, mm] = m.split('-').map(Number); return ymd(new Date(y, mm, 0)); };
const preorderText = p => { if (!p) return '—'; const [y, m] = p.split('-'); return m ? `${y} 年 ${+m} 月` : `${y} 年`; };

/* ---------------- 程式狀態 ---------------- */
const state = {
  data: { members: [], games: [], activities: [], reminders: [], purchases: [], app_settings: [], guide_categories: [], guides: [], ledger: [], ledger_people: [] },
  guideQ: '',             // 攻略搜尋文字
  openRows: new Set(),    // 手機版展開詳情的購買紀錄
  allFilter: 'all',       // 全部吃土單：全部／已完成／未完成／殘念
  moneyTab: 'all',        // 金錢頁分頁
  openGuides: new Set(),  // 展開中的攻略
  editMode: false,
  draft: null,        // 活動頁「編輯中」的暫存資料
  pageDirty: false,   // 頁面有沒有未儲存的修改
  modalDirty: false,  // 彈出視窗有沒有未儲存的修改
  modalOpen: false,
  modalPaste: null,   // 彈出視窗裡可貼上圖片的欄位
  flashId: null,      // 剛儲存的購買紀錄（畫面上閃一下）
  filter: { status: '', trade_type: '', buyer: '' },
  showFilter: false,
  sortMode: store.get('ctd_sort2', 'agent'),   // 預設按代購商
  tableEdit: false    // 購買詳情的「編輯」有沒有打開
};
const isDirty = () => state.pageDirty || state.modalDirty;
let db = null, me = null, modalCloser = null;
const app = document.getElementById('app');

// 共用設定（存在資料庫，大家一樣）
function getSetting(key, def) {
  const r = (state.data.app_settings || []).find(x => x.key === key);
  return r ? r.value : def;
}
async function setSetting(key, value, desc) {
  const r = (state.data.app_settings || []).find(x => x.key === key);
  await act(desc, () => r ? db.update('app_settings', r.id, { value: String(value) }) : db.insert('app_settings', { key, value: String(value) }));
}
const reminderDays = () => Number(getSetting('reminder_days', DEFAULT_REMINDER_DAYS)) || 0;

/* ---------------- 換頁 ---------------- */
function parseRoute() {
  const parts = (location.hash.slice(1) || '/').split('/').filter(Boolean);
  return { name: parts[0] || 'home', arg: decodeURIComponent(parts[1] || '') };
}

let booted = false;
// 換頁：先用手機裡的資料立刻畫出來，背景再自動抓最新資料
async function route() {
  if (!me) {
    const code = store.get('ctd_user');
    if (!code) return renderLogin();
    me = { code, name: '' };
  }
  if (!booted) {
    booted = true;
    if (!loadCache()) {
      // 第一次使用、手機裡還沒有資料：一定要等網路
      app.innerHTML = '<p style="padding:40px;text-align:center">載入資料中…</p>';
      if (!(await syncFromServer())) return showError(new Error(isVenue() ? '展場模式中，手機裡還沒有存資料' : '無法連線，手機裡也還沒有存資料'));
      return finishRoute();
    }
  }
  finishRoute();
  syncFromServer().then(ok => { if (ok && canAutoRefresh()) finishRoute(); });
}
function finishRoute() {
  const m = state.data.members.find(x => x.code === me.code);
  if (!m) { me = null; store.del('ctd_user'); return renderLogin('找不到這個編號，可能已被刪除'); }
  me = m;
  render();
}
// 修改資料後：抓最新資料再畫（展場模式只重畫）
async function reload() {
  if (!isVenue()) {
    net.status = 'loading'; updateNetbar();
    try { await fetchAll(); net.status = 'ok'; } catch (e) { net.status = 'fail'; }
    await processImageDeletes();
  }
  updateNetbar();
  finishRoute();
}
// 等刪除的圖片：確認沒有任何資料在用了才刪
let pendingImageDeletes = [];
function queueImageDelete(urls) { pendingImageDeletes.push(...(urls || []).filter(Boolean)); }
async function processImageDeletes() {
  if (!pendingImageDeletes.length) return;
  const used = new Set();
  state.data.games.forEach(g => used.add(g.cover));
  state.data.activities.forEach(a => { used.add(a.cover); (a.product_images || []).forEach(u => used.add(u)); (a.wanted_images || []).forEach(u => used.add(u)); });
  state.data.purchases.forEach(p => imagesOfPurchase(p).forEach(u => used.add(u)));
  state.data.guides.forEach(g => imagesOfGuide(g).forEach(u => used.add(u)));
  const del = [...new Set(pendingImageDeletes)].filter(u => !used.has(u));
  pendingImageDeletes = [];
  await deleteImages(del);
}

// 重新畫面時，保留原本捲動的位置（整頁上下、圖片區和表格的左右）
function render() {
  const y = window.scrollY, xs = {};
  document.querySelectorAll('[data-sk]').forEach(el => { xs[el.dataset.sk] = el.scrollLeft; });
  const r = renderPage();
  enableSortables();
  window.scrollTo(0, y);
  document.querySelectorAll('[data-sk]').forEach(el => { if (xs[el.dataset.sk]) el.scrollLeft = xs[el.dataset.sk]; });
  // 剛儲存的那筆購買紀錄：閃一下提示，並確保看得到
  if (state.flashId) {
    const row = document.querySelector(`.prow[data-pid="${state.flashId}"]`);
    if (row) { row.classList.add('flash'); row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }
    state.flashId = null;
  }
  return r;
}

function renderPage() {
  const { name, arg } = parseRoute();
  if (name === 'game') return renderGame(Number(arg));
  if (name === 'activity') return renderActivity(Number(arg));
  if (name === 'settings') return renderSettings();
  if (name === 'search') return renderSearch(arg);
  if (name === 'reminders') return renderAllReminders();
  if (name === 'money') return renderMoney();
  return renderHome();
}

let lastHash = location.hash, ignoreHash = false;
window.addEventListener('hashchange', async () => {
  if (ignoreHash) { ignoreHash = false; return; }
  if (isDirty()) {
    const ok = await confirmBox('還沒儲存，確定要離開這一頁嗎？', '不儲存，離開', '留下來');
    if (!ok) { ignoreHash = true; location.hash = lastHash || '#/'; return; }
    if (state.modalOpen) closeModalNow();
  }
  lastHash = location.hash;
  state.editMode = false; state.draft = null; state.pageDirty = false;
  state.filter = { status: '', trade_type: '', buyer: '' }; state.showFilter = false; state.tableEdit = false;
  if (!state.keepGuideQ) state.guideQ = ''; state.keepGuideQ = false;
  await route();
  window.scrollTo(0, 0);
});
// 直接關分頁或重新整理時，由瀏覽器跳出內建提示（文字無法自訂）
window.addEventListener('beforeunload', e => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

// 自動更新：回到這個分頁時、以及每 60 秒，抓一次最新資料
const canAutoRefresh = () => me && !document.hidden && !state.modalOpen && !isDirty() && !state.editMode;
const autoSync = () => { if (canAutoRefresh()) syncFromServer().then(ok => { if (ok && canAutoRefresh()) render(); }); };
document.addEventListener('visibilitychange', autoSync);
setInterval(autoSync, 60000);

/* ---------------- 共用畫面元件 ---------------- */
function topbar(crumbs, buttons = '') {
  return `<header class="topbar">
    <div class="brand-row">
      <button class="menu-btn" data-act="openMenu" aria-label="選單" title="快速前往">☰</button>
      <a class="brand" href="#/">吃土單查詢</a>
      <nav class="crumbs">${crumbs.map((c, i) => c.href && i < crumbs.length - 1 ? `<a href="${c.href}">${esc(c.text)}</a>` : `<span>${esc(c.text)}</span>`).join('<i>›</i>')}</nav>
    </div>
    <div class="tools">
      ${buttons}
      <form class="search" role="search"><input name="q" placeholder="查詢" aria-label="查詢"><button aria-label="查詢">🔍</button></form>
      <a class="btn" href="#/">主頁</a>
      <a class="btn" href="#/settings">設定</a>
    </div>
  </header>
  <div id="netbar" class="netbar ${isVenue() ? 'venue' : ''}">${netbarHTML()}</div>${backupBanner()}
  ${USE_CLOUD ? '' : '<div class="demo-banner">試用模式：資料只存在這個瀏覽器，不會和朋友同步。設定方法請看「使用說明.md」。</div>'}`;
}
// 網路狀態列：「載入最新資料中…」、展場模式、手動更新
function netbarHTML() {
  const t = net.at ? fmtTime(net.at) : '尚未更新';
  if (isVenue()) {
    const q = getQueue().length;
    return `<span>🏕 <b>展場模式</b>　資料更新到 ${t}${q ? `　<b class="q">待上傳 ${q} 筆</b>` : ''}</span>
      <span class="nb-btns"><button class="btn small" data-act="manualUpdate" ${net.status === 'loading' ? 'disabled' : ''}>${net.status === 'loading' ? '更新中…' : '手動更新'}</button>
      <button class="btn small" data-act="venueOff">關閉展場模式</button></span>`;
  }
  if (net.status === 'loading') return `<span><i class="spin"></i>載入最新資料中…</span>${net.slow ? '<span class="nb-btns">網路不穩？<button class="btn small" data-act="venueOn">切換到展場模式</button></span>' : ''}`;
  if (net.status === 'fail') return `<span class="warn">網路不穩，目前顯示 ${t} 的資料</span><span class="nb-btns"><button class="btn small" data-act="retrySync">重試</button><button class="btn small" data-act="venueOn">切換到展場模式</button></span>`;
  return `<span class="muted">${net.at ? `已更新（${t.slice(-5)}）` : ''}</span><span class="nb-btns"><button class="linkbtn plain" data-act="venueOn">🏕 展場模式</button></span>`;
}
function updateNetbar() {
  const el = document.getElementById('netbar');
  if (el) { el.innerHTML = netbarHTML(); el.classList.toggle('venue', isVenue()); }
}
const addBtn = (text, actName) => `<button class="btn" data-act="${actName}">${text} ＋</button>`;
const editBtn = () => `<button class="btn ${state.editMode ? 'on' : ''}" data-act="toggleEdit">編輯頁面 ✎</button>`;
const empty = msg => `<div class="empty">${msg}</div>`;
const editHint = () => state.editMode
  ? `<div class="edit-hint">編輯模式：按住卡片拖曳（手機要長按）或用 ◀ ▶ 調整順序，也可以修改或刪除。<button class="btn small" data-act="toggleEdit">完成</button></div>` : '';

function hue(str) { let h = 2166136261; for (const ch of String(str)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0; return h % 360; }
function cover(it) {
  return `<div class="cover">${it.cover ? `<img src="${esc(thumbUrl(it.cover))}" style="object-position:${esc(it.cover_pos || '50% 50%')}" alt="${esc(it.name)}" loading="lazy" draggable="false">`
    : `<div class="ph" style="background:hsl(${hue(it.name)},45%,62%)">${esc([...String(it.name || '?')][0])}</div>`}</div>`;
}

function grid(items, kind) {
  return `<div class="grid" ${state.editMode ? `data-sortkind="${kind}"` : ''}>${items.map((it, i) => `
    <div class="card ${kind === 'activity' && isActDone(it) ? 'done' : ''}" data-sortid="${it.id}" ${state.editMode ? '' : `data-act="open" data-kind="${kind}" data-id="${it.id}"`}>
      <div class="card-title">${esc(it.name)}</div>
      ${cover(it)}${kind === 'activity' && isActDone(it) ? '<span class="done-tag">✓ 已完成</span>' : ''}
      ${state.editMode ? `<div class="card-ctrl">
        <button class="btn small" data-act="move" data-kind="${kind}" data-id="${it.id}" data-dir="-1" ${i === 0 ? 'disabled' : ''} aria-label="往前">◀</button>
        <button class="btn small" data-act="move" data-kind="${kind}" data-id="${it.id}" data-dir="1" ${i === items.length - 1 ? 'disabled' : ''} aria-label="往後">▶</button>
        <button class="btn small" data-act="editItem" data-kind="${kind}" data-id="${it.id}">✎ 修改</button>
        <button class="btn small danger" data-act="delItem" data-kind="${kind}" data-id="${it.id}">🗑 刪除</button>
      </div>` : ''}
    </div>`).join('')}</div>`;
}

/* ---------------- 提醒 ---------------- */
function collectReminders(activityIds) {
  const set = new Set(activityIds), out = [];
  state.data.reminders.forEach(r => {
    if (set.has(r.activity_id) && r.remind_date) out.push({ date: r.remind_date, kind: '提醒', text: r.title || '提醒', activity_id: r.activity_id, rid: r.id });
  });
  // 購買紀錄：同一個活動＋同一天＋同一個代購商 → 合併成 1 個（付款、交貨同一天也放一起）
  const groups = new Map();
  const add = (p, date, kind, label) => {
    const agent = (p.agent || '').trim();
    const key = `${p.activity_id}|${date}|${label || ''}|${agent}`;
    if (!groups.has(key)) groups.set(key, { date, label, activity_id: p.activity_id, agent, kinds: new Set(), items: new Map() });
    const g = groups.get(key);
    g.kinds.add(kind);
    if (!g.items.has(p.id)) g.items.set(p.id, { name: p.item || '未填品項', kinds: [] });
    g.items.get(p.id).kinds.push(kind);
  };
  state.data.purchases.forEach(p => {
    if (!set.has(p.activity_id) || DONE.includes(p.status)) return;
    if (p.pay_date && !p.paid) add(p, p.pay_date, '付款');
    if (p.delivery_date) add(p, p.delivery_date, '交貨');
    else if (p.delivery_month) add(p, monthLastDay(p.delivery_month), '交貨', `${+p.delivery_month.slice(5)}月`);   // 只有月份：放在那個月最後一天
  });
  groups.forEach(g => {
    const items = [...g.items.values()];
    const kind = g.kinds.size > 1 ? '付款＋交貨' : [...g.kinds][0];
    const text = items.length === 1 ? items[0].name : `${items[0].name} 等 ${items.length} 項`;
    const detail = items.map(i => g.kinds.size > 1 ? `${i.name}（${i.kinds.join('、')}）` : i.name).join('、');   // 同時有付款和交貨才標註
    out.push({ date: g.date, label: g.label, kind, text, agent: g.agent, activity_id: g.activity_id, detail, count: items.length });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function reminderBar(list, { onActivity }) {
  const days = reminderDays();   // 設定裡的「提醒列顯示幾天內」，0 = 全部
  const vis = list.filter(r => { const d = daysFrom(r.date); return d >= -7 && (!days || d <= days); }).slice(0, 60);   // 過期 7 天以上不放在提醒列
  return `<section class="rem-bar">
    <div class="rem-label">提醒項目</div>
    <div class="rem-chips" data-sk="rem">${vis.length ? vis.map(r => remChip(r, !onActivity)).join('') : '<span class="muted">目前沒有提醒</span>'}</div>
    ${onActivity ? '<button class="rem-plus" data-act="addRem" title="新增提醒">＋</button>'
                 : '<a class="rem-plus" href="#/reminders" title="依時間查看全部提醒">全部</a>'}
  </section>`;
}
function remChip(r, showAct) {
  const d = daysFrom(r.date), cls = d < 0 ? 'late' : d <= 3 ? 'soon' : '';
  const a = byId('activities', r.activity_id);
  return `<button class="chip ${cls}" data-act="remClick" data-aid="${r.activity_id}" ${r.rid ? `data-rid="${r.rid}"` : ''} ${r.detail ? `title="${esc(r.detail)}"` : ''}>
    <b>${r.label || fmtDate(r.date)}</b><span class="k k-${KIND_CLASS[r.kind]}">${r.kind}</span>${esc(r.text)}
    ${r.agent ? `<small>· ${esc(r.agent)}</small>` : ''}${showAct && a ? `<small>· ${esc(a.name)}</small>` : ''}<small class="when">${whenText(d)}</small></button>`;
}

/* ---------------- 主頁 ---------------- */
function renderHome() {
  const games = [...state.data.games].sort(bySort);
  app.innerHTML = topbar([{ text: '主頁' }], addBtn('新增遊戲', 'addGame') + editBtn() + '<button class="btn" data-act="importExcel">匯入 Excel</button>') + `
    <main class="page">
      ${reminderBar(collectReminders(state.data.activities.map(a => a.id)), {})}
      ${editHint()}
      ${games.length ? grid(games, 'game') : empty('還沒有遊戲，按右上角「新增遊戲」開始吧！')}
    </main>`;
}

/* ---------------- 遊戲頁（活動列表） ---------------- */
// 遊戲頁分成「周邊活動」「遊戲攻略」兩個分頁，網頁會記住上次看的是哪一頁
const gameTab = id => (store.get('ctd_tab', {})[id]) || 'acts';
function renderGame(id) {
  const g = byId('games', id); if (!g) return notFound();
  const acts = gameActs(id);
  const nDone = acts.filter(isActDone).length, hideDone = store.get('ctd_hidedone', false) && !state.editMode;
  const shown = hideDone ? acts.filter(a => !isActDone(a)) : acts;
  const tab = gameTab(id);
  const nGuides = state.data.guides.filter(x => x.game_id === id).length;
  const nAll = state.data.purchases.filter(p => acts.some(a => a.id === p.activity_id)).length;
  const buttons = tab === 'guides' ? addBtn('新增攻略', 'addGuide') + editBtn() : tab === 'all' ? '' : addBtn('新增活動', 'addActivity') + editBtn();
  app.innerHTML = topbar([{ text: g.name }], buttons) + `
    <main class="page">
      ${reminderBar(collectReminders(acts.map(a => a.id)), {})}
      <div class="tabs">
        <button class="tab ${tab === 'acts' ? 'on' : ''}" data-act="gameTab" data-tab="acts">周邊活動 <small>${acts.length}</small></button>
        <button class="tab ${tab === 'all' ? 'on' : ''}" data-act="gameTab" data-tab="all">全部吃土單 <small>${nAll}</small></button>
        <button class="tab ${tab === 'guides' ? 'on' : ''}" data-act="gameTab" data-tab="guides">遊戲攻略 <small>${nGuides}</small></button>
      </div>
      ${tab === 'guides' ? guidesHTML(g) : tab === 'all' ? allPurchasesHTML(acts) : `${editHint()}
        ${nDone && !state.editMode ? `<div class="acts-bar"><button class="btn small ${hideDone ? 'on' : ''}" data-act="toggleHideDone">${hideDone ? `顯示已完成（${nDone}）` : `隱藏已完成（${nDone}）`}</button></div>` : ''}
        ${!acts.length ? empty('還沒有活動，按右上角「新增活動」開始吧！') : shown.length ? grid(shown, 'activity') : empty(`${nDone} 個活動都已完成，按「顯示已完成」查看`)}`}
    </main>`;
}

/* ---------------- 全部吃土單（遊戲裡所有活動的購買紀錄） ---------------- */
const ALL_FILTERS = { all: ['全部', null], done: ['已完成', ['已交貨']], todo: ['未完成', ['成功', '未喊單']], fail: ['殘念', ['失敗']] };
function allPurchasesHTML(acts) {
  const order = new Map(acts.map((a, i) => [a.id, i]));
  const dkey = p => p.delivery_date || (p.delivery_month ? p.delivery_month + '-99' : '9999');
  const mine = state.data.purchases.filter(p => order.has(p.activity_id))
    .sort((x, y) => order.get(x.activity_id) - order.get(y.activity_id) || dkey(x).localeCompare(dkey(y)) || x.id - y.id);
  const f = ALL_FILTERS[state.allFilter] ? state.allFilter : 'all';
  const pick = k => ALL_FILTERS[k][1] ? mine.filter(p => ALL_FILTERS[k][1].includes(p.status)) : mine;
  const list = pick(f);
  const total = f === 'all' ? sumOf(list) : list.reduce((t, p) => t + (Number(p.amount) || 0), 0);
  return `<div class="all-filter">${Object.keys(ALL_FILTERS).map(k => `<button class="chip ${k === f ? 'on' : ''} f-${k}" data-act="allFilter" data-f="${k}">${ALL_FILTERS[k][0]} <small>${pick(k).length}</small></button>`).join('')}</div>
    ${!list.length ? empty(mine.length ? '這一類沒有紀錄' : '這個遊戲還沒有購買紀錄') : `<div class="table-wrap" data-sk="all-${f}"><table class="ptable alltable">
      <thead><tr><th>活動</th><th>狀態</th><th>類型</th><th>購買者</th><th>代購商</th><th>品項</th><th>金額</th><th>付款時間</th><th>預計交貨</th><th>商品圖片</th><th>原貼文截圖</th><th>備註</th></tr></thead>
      <tbody class="psec">${list.map(p => rowHTML(p, { actCol: true })).join('')}</tbody>
      <tfoot><tr class="total-row"><td colspan="12">${f === 'all' ? '全部合計' : `「${ALL_FILTERS[f][0]}」合計`} <b>${money(total)}</b>
        <small class="muted">${f === 'all' ? '（成功＋已交貨；失敗、未喊單不算）' : `（共 ${list.length} 筆）`}</small></td></tr></tfoot>
    </table></div>`}`;
}

/* ---------------- ☰ 快速選單 ---------------- */
function openMenu() {
  document.querySelector('.drawer-ov')?.remove();
  const games = [...state.data.games].sort(bySort), cur = parseRoute();
  const el = document.createElement('div'); el.className = 'drawer-ov';
  el.innerHTML = `<nav class="drawer" aria-label="快速選單">
    <div class="drawer-head"><b>吃土單查詢</b><button class="x" data-close aria-label="關閉">×</button></div>
    <a href="#/" class="d-link">🏠 主頁</a>
    <a href="#/reminders" class="d-link">🔔 全部提醒</a>
    <a href="#/money" class="d-link">💰 金錢</a>
    <a href="#/settings" class="d-link">⚙ 設定</a>
    <div class="d-title">遊戲</div>
    ${games.map(g => {
      const acts = gameActs(g.id), open = (cur.name === 'game' && +cur.arg === g.id) || (cur.name === 'activity' && byId('activities', +cur.arg)?.game_id === g.id);
      return `<details ${open ? 'open' : ''}><summary><a href="#/game/${g.id}">${esc(g.name)}</a><small>${acts.length}</small></summary>
        ${acts.map(a => `<a href="#/activity/${a.id}" class="d-act ${isActDone(a) ? 'done' : ''} ${cur.name === 'activity' && +cur.arg === a.id ? 'cur' : ''}">${esc(a.name)}${isActDone(a) ? ' ✓' : ''}</a>`).join('') || '<span class="muted small d-act">還沒有活動</span>'}</details>`;
    }).join('') || '<p class="muted small">還沒有遊戲</p>'}
  </nav>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  const close = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 200); };
  el.addEventListener('click', e => { if (e.target === el || e.target.closest('[data-close]') || e.target.closest('a')) close(); });
}

/* ---------------- 金錢（每個人各有自己的帳戶） ---------------- */
const people = () => [...(state.data.ledger_people || [])].sort((a, b) => (a.sort || 0) - (b.sort || 0) || a.id - b.id);
const personName = id => id ? (byId('ledger_people', id)?.name || '（已刪除的人）') : '未指定';
const sumAmt = rows => rows.reduce((t, x) => t + (Number(x.amount) || 0), 0);
const ledgerBalance = pid => sumAmt((state.data.ledger || []).filter(x => pid === undefined || (x.person_id || null) === pid));
const purchaseTitle = p => { const a = byId('activities', p.activity_id), g = a && byId('games', a.game_id); return [g?.name, a?.name, p.item || '未填品項'].filter(Boolean).join('／'); };
// 還沒記帳的購買紀錄：只算「成功」「已交貨」，而且有填金額
function unpaidPurchases() {
  const done = new Set((state.data.ledger || []).map(x => x.purchase_id).filter(Boolean));
  return state.data.purchases.filter(p => COUNTED.includes(p.status) && !done.has(p.id) && p.amount !== null && p.amount !== undefined && p.amount !== '');
}
// 購買者名字 → 帳戶（可以是「律、小明」這種好幾個人）；全部都對得上才算
function matchBuyer(buyer) {
  const names = String(buyer || '').split(/[、,，/／&＆+＋\s]+/).map(s => s.trim()).filter(Boolean);
  if (!names.length) return null;
  const ids = names.map(n => people().find(x => x.name === n)?.id);
  return ids.every(Boolean) ? [...new Set(ids)] : null;
}
const money0 = n => money(n) || 'NT$ 0';
const signed = n => `<b class="${n < 0 ? 'neg' : 'pos'}">${n < 0 ? '－' : '＋'}${money0(Math.abs(n))}</b>`;

function renderMoney() {
  const P = people(), all = state.data.ledger || [];
  const hasNoOwner = all.some(x => !x.person_id);
  // 選的人：數字＝某一個人；null＝未指定；沒選或那個人被刪了 → 第一個人
  let sel = state.moneyPerson;
  if (!(sel === null && hasNoOwner) && !P.some(p => p.id === sel)) sel = P[0]?.id ?? (hasNoOwner ? null : undefined);
  state.moneyPerson = sel;
  const mine = sel === undefined ? all : all.filter(x => (x.person_id || null) === sel);
  const L = [...mine].sort((a, b) => String(b.date).localeCompare(String(a.date)) || b.id - a.id);
  const unpaid = unpaidPurchases();
  const tabs = { all: ['全部', L], manual: ['手動增加', L.filter(x => x.kind !== 'purchase')], purchase: ['活動增加', L.filter(x => x.kind === 'purchase')], unpaid: ['未扣款', unpaid] };
  const tab = tabs[state.moneyTab] ? state.moneyTab : 'all';
  const card = (key, name, bal, on) => `<button class="pcard ${on ? 'on' : ''}" data-act="moneyPerson" data-p="${key}"><span>${esc(name)}</span><b class="${bal < 0 ? 'neg' : ''}">${money0(bal)}</b>${bal < 0 ? '<small class="neg">欠款</small>' : ''}</button>`;

  // 明細：選了某個人時，像存摺一樣有「餘額」欄（由舊到新）
  const passbook = rows => {
    const asc = [...rows].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id);
    let run = 0; const bal = new Map(asc.map(x => [x.id, run += Number(x.amount) || 0]));
    return rows.length ? `<div class="table-wrap"><table class="list ledger"><thead><tr><th>日期</th>${sel === undefined ? '<th>誰</th>' : ''}<th>項目</th><th>存入</th><th>扣款</th>${sel !== undefined ? '<th>餘額</th>' : ''}<th>來源</th><th>備註</th><th></th></tr></thead><tbody>
      ${(sel !== undefined ? asc : rows).map(x => { const p = x.purchase_id && byId('purchases', x.purchase_id), n = Number(x.amount);
        return `<tr><td class="nowrap" data-label="日期">${fmtDateY(x.date)}</td>
          ${sel === undefined ? `<td data-label="誰"><b>${esc(personName(x.person_id))}</b></td>` : ''}
          <td data-label="項目">${p ? `<a href="#/activity/${p.activity_id}">${esc(x.title)}</a>` : esc(x.title)}</td>
          <td class="nowrap pos" data-label="存入">${n > 0 ? money(n) : ''}</td>
          <td class="nowrap neg" data-label="扣款">${n < 0 ? money(-n) : ''}</td>
          ${sel !== undefined ? `<td class="nowrap" data-label="餘額"><b class="${bal.get(x.id) < 0 ? 'neg' : ''}">${money0(bal.get(x.id))}</b></td>` : ''}
          <td data-label="來源"><span class="tag ${x.kind === 'purchase' ? 't-act' : 't-man'}">${x.kind === 'purchase' ? '活動' : '手動'}</span>${x.kind === 'purchase' && p && !x.split_of && Number(p.amount) !== -n ? '<small class="warn" title="購買紀錄的金額後來改過了">金額已變更</small>' : ''}</td>
          <td data-label="備註" class="note">${esc(x.note || '')}</td>
          <td class="ops"><button class="btn small" data-act="ledgerEdit" data-id="${x.id}">編輯</button></td></tr>`; }).join('')}
      </tbody></table></div>` : empty('還沒有紀錄');
  };
  const unpaidHTML = () => {
    if (!unpaid.length) return empty('全部都記帳了 🎉');
    const byAct = new Map(); unpaid.forEach(p => { if (!byAct.has(p.activity_id)) byAct.set(p.activity_id, []); byAct.get(p.activity_id).push(p); });
    return [...byAct].map(([aid, ps]) => { const a = byId('activities', aid), g = a && byId('games', a.game_id);
      return `<section class="block unpaid-act"><div class="block-head"><h3><small class="muted">${esc(g?.name || '')} ›</small> <a href="#/activity/${aid}">${esc(a?.name || '')}</a></h3>
        <button class="btn small" data-act="ledgerPayAct" data-aid="${aid}">這個活動全部記帳（${money(ps.reduce((t, p) => t + Number(p.amount), 0))}）</button></div>
        <div class="table-wrap"><table class="list ledger"><thead><tr><th>品項</th><th>購買者</th><th>扣誰</th><th>狀態</th><th>金額</th><th></th></tr></thead><tbody>
        ${ps.map(p => { const m = matchBuyer(p.buyer);
          return `<tr><td data-label="品項">${esc(p.item || '未填品項')}</td><td data-label="購買者">${esc(p.buyer || '—')}</td>
          <td data-label="扣誰">${m ? esc(m.map(personName).join('、')) + (m.length > 1 ? '（平分）' : '') : '<span class="warn">按記帳時選</span>'}</td>
          <td data-label="狀態">${esc(p.status)}</td><td class="nowrap" data-label="金額">${money(p.amount)}</td>
          <td class="ops"><button class="btn small primary" data-act="ledgerPay" data-pid="${p.id}">記帳</button></td></tr>`; }).join('')}
        </tbody></table></div></section>`; }).join('');
  };
  app.innerHTML = topbar([{ text: '金錢' }]) + `<main class="page">
    <section class="balance-card">
      <div class="pcards">
        ${P.map(x => card(x.id, x.name, ledgerBalance(x.id), sel === x.id)).join('')}
        ${hasNoOwner ? card('none', '未指定', ledgerBalance(null), sel === null) : ''}
      </div>
      <div class="bal-btns">
        <button class="btn primary" data-act="ledgerAdd" data-sign="+">＋ 存入</button><button class="btn" data-act="ledgerAdd" data-sign="-">－ 支出</button>
        <button class="btn" data-act="managePeople">👥 管理人員</button>
        ${unpaid.length ? `<span class="warn">還有 ${unpaid.length} 筆未扣款</span>` : ''}
      </div>
      ${!P.length ? '<p class="muted small">還沒有人。先按「👥 管理人員」新增要記帳的人（例如：律、小明）。</p>' : ''}
    </section>
    <div class="tabs scroll-tabs">${Object.entries(tabs).map(([k, [t, rows]]) => `<button class="tab ${k === tab ? 'on' : ''}" data-act="moneyTab" data-tab="${k}">${t} <small>${rows.length}</small></button>`).join('')}</div>
    ${tab === 'unpaid' ? `<p class="muted small">只列「成功」「已交貨」而且有填金額、還沒記帳的購買紀錄。按「記帳」會從購買者的帳戶扣錢；名字對不上時會讓你選要扣誰。</p>${unpaidHTML()}`
      : `${sel !== undefined ? `<h3 class="pb-title">${esc(personName(sel))} 的明細</h3>` : ''}<section class="block">${passbook(tabs[tab][1])}</section>`}
  </main>`;
}

// 選要扣誰（購買者對不上時）：可以勾好幾個人，金額平分
function choosePeople(p) {
  return new Promise(resolve => {
    const P = people();
    const el = document.createElement('div'); el.className = 'overlay top';
    el.innerHTML = `<div class="modal confirm pick-people" role="dialog">
      <h3>要扣誰的錢？</h3>
      <p class="muted small">${esc(purchaseTitle(p))}<br>購買者：${esc(p.buyer || '（沒填）')}｜金額 ${money(p.amount)}</p>
      <div class="pp-list">${P.map(x => `<label><input type="checkbox" value="${x.id}"> ${esc(x.name)}</label>`).join('')}</div>
      <p class="muted small pp-split"></p>
      <div class="modal-foot"><button class="btn" data-skip>跳過這筆</button><span class="sp"></span><button class="btn primary" data-y disabled>記帳</button></div></div>`;
    document.body.appendChild(el);
    const ok = el.querySelector('[data-y]'), info = el.querySelector('.pp-split');
    const picked = () => [...el.querySelectorAll('input:checked')].map(i => +i.value);
    el.addEventListener('change', () => { const n = picked().length; ok.disabled = !n; info.textContent = n > 1 ? `${n} 個人平分，每人約 ${money(Math.round(Number(p.amount) / n))}` : ''; });
    el.querySelector('[data-skip]').onclick = () => { el.remove(); resolve(null); };
    ok.onclick = () => { const v = picked(); el.remove(); resolve(v); };
  });
}
// 把金額平分給幾個人（除不盡的零頭算在第一個人）
function splitRows(p, ids) {
  const total = Number(p.amount), n = ids.length, each = Math.floor(total / n), first = total - each * (n - 1);
  return ids.map((pid, i) => ({ kind: 'purchase', person_id: pid, amount: -(i === 0 ? first : each), title: purchaseTitle(p) + (n > 1 ? `（${n} 人平分）` : ''),
    date: todayStr(), purchase_id: p.id, split_of: n > 1 ? total : null, note: '', created_by: me.code }));
}
async function payPurchases(ps) {
  ps = ps.filter(Boolean); if (!ps.length) return;
  if (!people().length) { toast('請先按「👥 管理人員」新增要記帳的人', true); return; }
  const sum = ps.reduce((t, p) => t + Number(p.amount), 0);
  if (ps.length > 1 && !(await confirmBox(`要把 ${ps.length} 筆記帳，共 ${money(sum)} 嗎？名字對不上的會一筆一筆問你要扣誰。`, '記帳', '取消'))) return;
  const rows = [];
  for (const p of ps) {
    const ids = matchBuyer(p.buyer) || await choosePeople(p);
    if (ids && ids.length) rows.push(...splitRows(p, ids));
  }
  if (!rows.length) return;
  const n = new Set(rows.map(r => r.purchase_id)).size, total = -sumAmt(rows);
  try { await act(n > 1 ? `記帳：${n} 筆，共 ${money(total)}` : `記帳：${rows[0].title} ${money(total)}（${rows.map(r => personName(r.person_id)).join('、')}）`, () => db.insertMany('ledger', rows)); toast(`已記帳 ${n} 筆，共扣 ${money(total)}`); } catch (e) {}
  reload();
}
function ledgerForm(x, sign) {
  const P = people();
  if (!x && !P.length) { toast('請先按「👥 管理人員」新增要記帳的人', true); return; }
  const v = x || { amount: '', title: '', date: todayStr(), note: '', person_id: typeof state.moneyPerson === 'number' ? state.moneyPerson : null };
  const s = x ? (Number(x.amount) < 0 ? -1 : 1) : sign;
  openModal({
    title: x ? '編輯收支' : (s > 0 ? '存入' : '支出'),
    body: `<div class="form-grid">
      <label>誰的錢<select name="person" required><option value="">請選擇</option>${P.map(p => `<option value="${p.id}" ${p.id === v.person_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label>類型<select name="sign"><option value="1" ${s > 0 ? 'selected' : ''}>存入（＋）</option><option value="-1" ${s < 0 ? 'selected' : ''}>支出（－）</option></select></label>
      <label>金額<input name="amount" type="number" min="0" step="1" inputmode="numeric" required value="${v.amount !== '' ? Math.abs(Number(v.amount)) : ''}"></label>
      <label>日期<input name="date" type="date" value="${esc(v.date || todayStr())}"></label>
      <label class="full">項目<input name="title" required value="${esc(v.title)}" placeholder="${s > 0 ? '例如：交給管錢的人' : '例如：國際運費分攤'}"></label>
      <label class="full">備註<input name="note" value="${esc(v.note || '')}"></label>
      ${x?.kind === 'purchase' ? '<p class="muted small full">這筆是從購買紀錄記帳的；刪除後，那筆購買紀錄會回到「未扣款」（平分的要每個人的都刪掉）。</p>' : ''}
    </div>`,
    onDelete: x ? () => act(`刪除收支：${personName(x.person_id)}／${x.title}`, () => db.remove('ledger', x.id)) : null,
    async onSave(f) {
      const g = k => f.elements.namedItem(k).value;
      const amount = Number(g('sign')) * Math.abs(Number(g('amount')));
      const row = { person_id: Number(g('person')) || null, amount, title: g('title').trim(), date: g('date') || todayStr(), note: g('note').trim() };
      const who = personName(row.person_id);
      if (x) await act(`修改收支：${who}／${row.title}`, () => db.update('ledger', x.id, row));
      else await act(`新增收支：${who}／${row.title} ${amount < 0 ? '－' : '＋'}${money(Math.abs(amount))}`, () => db.insert('ledger', { ...row, kind: 'manual', created_by: me.code }));
    }
  });
}
// 管理要記帳的人：新增、改名、刪除
function peopleForm() {
  const P = people();
  openModal({
    title: '👥 管理人員',
    body: `<p class="muted small">記帳時要選「誰的錢」。購買紀錄的「購買者」和這裡的名字一模一樣時，記帳會自動扣那個人。</p>
      <div class="pp-edit">${P.map(p => `<div class="pp-row"><input name="p_${p.id}" value="${esc(p.name)}" required><button type="button" class="btn small danger" data-delp="${p.id}">刪除</button></div>`).join('')}</div>
      <label class="pp-new">新增人（一行一個，可以一次加好幾個）<textarea name="newpeople" rows="3" placeholder="律&#10;小明"></textarea></label>`,
    onMount: f => {
      f.addEventListener('click', async e => {
        const id = +e.target.dataset.delp; if (!id) return;
        const n = (state.data.ledger || []).filter(x => x.person_id === id).length;
        if (!(await confirmBox(n ? `「${byId('ledger_people', id).name}」有 ${n} 筆收支，刪除人之後這些會變成「未指定」。確定刪除嗎？` : `確定刪除「${byId('ledger_people', id).name}」嗎？`, '刪除', '取消', true))) return;
        await act(`刪除記帳人員：${byId('ledger_people', id).name}`, () => db.remove('ledger_people', id));
        e.target.closest('.pp-row').remove();
      });
    },
    async onSave(f) {
      for (const p of people()) {
        const el = f.elements.namedItem('p_' + p.id); if (!el) continue;
        const name = el.value.trim();
        if (name && name !== p.name) await act(`記帳人員改名：${p.name} → ${name}`, () => db.update('ledger_people', p.id, { name }));
      }
      const names = f.elements.namedItem('newpeople').value.split('\n').map(s => s.trim()).filter(Boolean).filter(n => !people().some(p => p.name === n));
      const base = people().length;
      if (names.length) await act(`新增記帳人員：${names.join('、')}`, () => db.insertMany('ledger_people', names.map((name, i) => ({ name, sort: base + i + 1 }))));
    }
  });
}

/* ---------------- 每週備份提醒（只給指定的人） ---------------- */
function backupBanner() {
  if (!me || isVenue() || state.backupDismissed || me.code !== getSetting('backup_user', '001')) return '';
  const last = getSetting('last_backup', '');
  const days = last ? Math.floor((new Date(todayStr()) - new Date(last)) / 86400000) : null;
  if (days !== null && days < 7) return '';
  return `<div class="backup-banner">📦 ${days === null ? '還沒有備份過' : `已經 ${days} 天沒備份了（上次 ${fmtDateY(last)}）`}，建議下載一份 Excel 備份。
    <button class="btn small primary" data-act="exportExcel">下載備份</button><button class="btn small" data-act="dismissBackup">稍後</button></div>`;
}

/* ---------------- 遊戲攻略 ---------------- */
const guideCats = gid => state.data.guide_categories.filter(c => c.game_id === gid).sort(bySort);
function currentCat(gid) {
  const cats = guideCats(gid), saved = store.get('ctd_gcat', {})[gid];
  return cats.find(c => c.id === saved) ? saved : cats[0]?.id ?? null;
}
function guidesHTML(g) {
  const cats = guideCats(g.id), cur = currentCat(g.id), E = state.editMode;
  const count = cid => state.data.guides.filter(x => x.category_id === cid).length;
  return `<div class="guide-bar">
      <div class="cat-chips">
        ${cats.map(c => `<button class="cat ${c.id === cur && !state.guideQ ? 'on' : ''}" data-act="guideCat" data-id="${c.id}">${esc(c.name)} <small>${count(c.id)}</small>${E ? ` <span class="cat-edit" data-act="editCat" data-id="${c.id}" title="改名或刪除">✎</span>` : ''}</button>`).join('')}
        <button class="cat add" data-act="addCat">＋ 新增分類</button>
      </div>
      <input class="guide-search" type="search" placeholder="🔍 搜尋關卡、戰鬥或內容…" value="${esc(state.guideQ)}" data-guide-search="${g.id}">
    </div>
    ${E ? '<div class="edit-hint">編輯模式：點分類旁的 ✎ 可以改名或刪除分類。<button class="btn small" data-act="toggleEdit">完成</button></div>' : ''}
    <div id="guide-list">${guideListHTML(g)}</div>`;
}
function guideListHTML(g) {
  const q = state.guideQ.trim().toLowerCase();
  let list = state.data.guides.filter(x => x.game_id === g.id);
  if (q) list = list.filter(x => [x.title, x.power, x.level, ...(x.battles || []).flatMap(b => [b.name, b.content])].some(t => String(t || '').toLowerCase().includes(q)));
  else { const cur = currentCat(g.id); list = list.filter(x => x.category_id === cur); }
  list.sort(bySort);
  if (!guideCats(g.id).length) return empty('還沒有攻略。先按「＋ 新增分類」建立分類（例如：魔法檢定所），再按右上角「新增攻略」。');
  if (!list.length) return empty(q ? `找不到和「${esc(state.guideQ)}」有關的攻略` : '這個分類還沒有攻略，按右上角「新增攻略」開始吧！');
  const catName = id => state.data.guide_categories.find(c => c.id === id)?.name || '';
  return list.map(x => {
    const open = q || state.openGuides.has(x.id);
    const battles = x.battles || [];
    return `<article class="guide ${open ? 'open' : ''}">
      <header class="guide-head" data-act="toggleGuide" data-id="${x.id}">
        <span class="caret">${open ? '▾' : '▸'}</span><b class="guide-title">${esc(x.title)}</b>
        <span class="meta">${q ? `<span class="tag-cat">${esc(catName(x.category_id))}</span>` : ''}</span>
        <button class="btn small" data-act="editGuide" data-id="${x.id}">編輯</button>
      </header>
      ${open ? `<div class="guide-body">${battles.map((b, i) => `<section class="battle">
          ${battles.length > 1 || b.name ? `<h4>${esc(b.name || `Battle ${i + 1}`)}</h4>` : ''}
          ${(b.images || []).length ? `<div class="battle-imgs">${b.images.map(u => `<img src="${esc(thumbUrl(u))}" data-full="${esc(u)}" data-zoom alt="攻略截圖" loading="lazy">`).join('')}</div>` : ''}
          <div class="guide-content">${formatGuide(b.content)}</div>
        </section>`).join('')}</div>` : ''}
    </article>`;
  }).join('');
}

// 把貼上的筆記自動排版：「•」開頭變重點清單、「T02、12……」「04 坦大」變回合操作表
function formatGuide(text) {
  let html = '', list = [], turns = [];
  const flush = () => {
    if (list.length) { html += `<ul>${list.map(x => `<li>${x}</li>`).join('')}</ul>`; list = []; }
    if (turns.length) { html += `<table class="turns">${turns.map(([a, b]) => `<tr><th>${a}</th><td>${b}</td></tr>`).join('')}</table>`; turns = []; }
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const l = raw.trim();
    let m;
    if (!l || /^[-=—_~\s]{3,}$/.test(l)) { flush(); continue; }
    if ((m = l.match(/^[-=]{3,}\s*(.+?)\s*[-=]{3,}$/))) { flush(); html += `<h5>${esc(m[1])}</h5>`; continue; }
    if ((m = l.match(/^[•・●▪◦*‧]\s*(?:[•・●‧]\s*)*(.+)$/))) { if (turns.length) flush(); list.push(esc(m[1])); continue; }
    if ((m = l.match(/^((?:T?\d+\s*[、,，]?\s*)+?)\s*(?:…+|\.{2,}|：|:)\s*(.+)$/i)) || (m = l.match(/^(T?\d{1,3})\s+(.+)$/i))) {
      if (list.length) flush(); turns.push([esc(m[1].replace(/[、,，\s]+$/, '')), esc(m[2])]); continue;
    }
    flush(); html += `<p>${esc(l)}</p>`;
  }
  flush();
  return html;
}

// 新增／修改分類
function catForm(cat, gid) {
  const n = cat ? state.data.guides.filter(x => x.category_id === cat.id).length : 0;
  openModal({
    title: cat ? '修改分類' : '新增分類',
    body: `<label>分類名稱<input name="title" value="${esc(cat?.name || '')}" placeholder="例如：魔法檢定所、忘卻遺跡" required></label>
      ${cat ? `<p class="muted small">刪除分類會連同裡面的 ${n} 篇攻略一起刪除。</p>` : ''}`,
    onSave: async f => {
      const name = f.elements.title.value.trim();
      if (!name) { toast('請填寫分類名稱', true); return false; }
      const game = byId('games', gid);
      if (cat) await act(`修改攻略分類：${game?.name}／${name}`, () => db.update('guide_categories', cat.id, { name }));
      else {
        const created = await act(`新增攻略分類：${game?.name}／${name}`, () => db.insert('guide_categories', { game_id: gid, name, sort: guideCats(gid).length }));
        const m = store.get('ctd_gcat', {}); m[gid] = created.id; store.set('ctd_gcat', m);
      }
      toast('已儲存');
    },
    onDelete: cat ? async () => {
      const imgs = state.data.guides.filter(x => x.category_id === cat.id).flatMap(imagesOfGuide);
      await act(`刪除攻略分類：${byId('games', gid)?.name}／${cat.name}（含 ${n} 篇攻略）`, () => db.remove('guide_categories', cat.id));
      queueImageDelete(imgs);
    } : null
  });
}

// 新增／修改攻略：一關可以有好幾場戰鬥，每場有名稱、截圖、內容
function guideForm(guide, gid) {
  const cats = guideCats(gid);
  const battles = JSON.parse(JSON.stringify(guide?.battles?.length ? guide.battles : [{ name: '', images: [], content: '' }]))
    .map(b => ({ name: b.name || '', content: b.content || '', images: (b.images || []).map(url => ({ url })) }));
  let active = 0;
  const catSel = guide?.category_id ?? currentCat(gid);
  openModal({
    title: guide ? '修改攻略' : '新增攻略',
    wide: true,
    body: `<div class="form-grid">
        <label class="full">關卡名稱<input name="title" value="${esc(guide?.title || '')}" placeholder="例如：謎題再臨_幻影、線索調查_布偶" required></label>
        <label>分類<select name="category">${cats.map(c => `<option value="${c.id}" ${c.id === catSel ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}<option value="__new__" ${cats.length ? '' : 'selected'}>＋ 新增分類…</option></select></label>
        <label class="newcat ${cats.length ? 'hide' : ''}">新分類名稱<input name="newcat" placeholder="例如：魔法檢定所"></label>
      </div>
      <div id="battles"></div>
      <button type="button" class="btn small" data-addbattle>＋ 新增一場戰鬥</button>
      <p class="muted small">內容可以把筆記整段貼上：「•」開頭會變成重點，「T02、12……3防禦」或「04 坦大」會排成回合表。截圖可以拖曳進來，或點一下那場戰鬥後按 Ctrl+V 貼上。</p>`,
    onMount: f => {
      const box = f.querySelector('#battles');
      const draw = () => {
        box.innerHTML = battles.map((b, i) => `<div class="battle-edit ${i === active ? 'active' : ''}" data-bi="${i}">
          <div class="row"><input data-bname="${i}" value="${esc(b.name)}" placeholder="戰鬥名稱（只有一場可以不填），例如：Battle 1（小貘妖）">
            ${battles.length > 1 ? `<button type="button" class="btn small danger" data-delbattle="${i}">刪除這場</button>` : ''}</div>
          <div class="bimgs dropzone" data-bimgs="${i}">${b.images.map((im, k) => `<div class="bthumb"><img src="${esc(im.url ? thumbUrl(im.url) : im.preview)}" alt=""><button type="button" data-delimg="${i}:${k}" aria-label="移除">×</button></div>`).join('')}
            <label class="bthumb add">＋ 截圖<input type="file" accept="image/*" multiple hidden data-addimg-b="${i}"></label></div>
          <textarea data-bcontent="${i}" rows="7" placeholder="把筆記貼進來，例如：&#10;• 建議兩補（一奶、一星布）&#10;T02、12……3防禦">${esc(b.content)}</textarea>
        </div>`).join('');
      };
      const addFiles = async (i, files) => {
        files = await cropImages(files); if (!files.length) return;
        files.forEach(file => battles[i].images.push({ file, preview: URL.createObjectURL(file) })); state.modalDirty = true; draw();
      };
      draw();
      box.addEventListener('input', e => {
        const t = e.target;
        if (t.dataset.bname !== undefined) battles[+t.dataset.bname].name = t.value;
        if (t.dataset.bcontent !== undefined) battles[+t.dataset.bcontent].content = t.value;
      });
      box.addEventListener('change', e => { const t = e.target; if (t.dataset.addimgB !== undefined && t.files.length) { const fs = [...t.files]; t.value = ''; addFiles(+t.dataset.addimgB, fs); } });
      box.addEventListener('click', e => {
        const t = e.target;
        if (t.dataset.delimg) { const [i, k] = t.dataset.delimg.split(':').map(Number); battles[i].images.splice(k, 1); state.modalDirty = true; draw(); }
        else if (t.dataset.delbattle) { battles.splice(+t.dataset.delbattle, 1); active = 0; state.modalDirty = true; draw(); }
      });
      box.addEventListener('pointerdown', e => {
        const be = e.target.closest('[data-bi]'); if (!be || +be.dataset.bi === active) return;
        active = +be.dataset.bi; box.querySelectorAll('.battle-edit').forEach(x => x.classList.toggle('active', +x.dataset.bi === active));
      });
      box.addEventListener('drop', e => { const z = e.target.closest('[data-bimgs]'); const files = imageFilesFrom(e.dataTransfer); if (z && files.length) { e.preventDefault(); e.stopPropagation(); addFiles(+z.dataset.bimgs, files); } });
      f.querySelector('[data-addbattle]').addEventListener('click', () => { battles.push({ name: '', images: [], content: '' }); active = battles.length - 1; state.modalDirty = true; draw(); });
      f.elements.category.addEventListener('change', () => f.querySelector('.newcat').classList.toggle('hide', f.elements.category.value !== '__new__'));
      state.modalPasteMany = files => addFiles(active, files);   // Ctrl+V 貼到目前點選的那場戰鬥
      bindImgMenu(box, t => {
        const del = t.closest?.('.bthumb')?.querySelector('[data-delimg]'); if (!del) return null;
        const [i, k] = del.dataset.delimg.split(':').map(Number), im = battles[i].images[k];
        return {
          async onCrop() { const f = await cropExisting(im.url || im.preview); if (f) { const j = battles[i].images.indexOf(im); if (j >= 0) battles[i].images[j] = { file: f, preview: URL.createObjectURL(f) }; state.modalDirty = true; draw(); } },
          onRemove() { const j = battles[i].images.indexOf(im); if (j >= 0) battles[i].images.splice(j, 1); state.modalDirty = true; draw(); }
        };
      });
    },
    onSave: async f => {
      const title = f.elements.title.value.trim();
      if (!title) { toast('請填寫關卡名稱', true); return false; }
      let catId = f.elements.category.value;
      const game = byId('games', gid);
      if (catId === '__new__') {
        const name = f.elements.newcat.value.trim();
        if (!name) { toast('請填寫新分類名稱', true); return false; }
        const created = await act(`新增攻略分類：${game?.name}／${name}`, () => db.insert('guide_categories', { game_id: gid, name, sort: cats.length }));
        catId = created.id;
      }
      catId = Number(catId);
      // 上傳新加的截圖
      const out = [];
      for (const b of battles) {
        const urls = [];
        for (const im of b.images) urls.push(im.url || await db.upload(im.file));
        if (b.name.trim() || b.content.trim() || urls.length) out.push({ name: b.name.trim(), content: b.content.replace(/\s+$/, ''), images: urls });
      }
      const row = { title, category_id: catId, battles: out.length ? out : [{ name: '', content: '', images: [] }] };
      if (guide) {
        const patch = diffPatch(guide, row);
        if (!Object.keys(patch).length) { toast('沒有修改'); return; }
        await act(`修改攻略：${game?.name}／${title}`, () => db.update('guides', guide.id, patch));
        const keep = new Set(out.flatMap(b => b.images));
        queueImageDelete(imagesOfGuide(guide).filter(u => !keep.has(u)));
      } else {
        const created = await act(`新增攻略：${game?.name}／${title}`, () => db.insert('guides', { ...row, game_id: gid, sort: state.data.guides.filter(x => x.category_id === catId).length }));
        state.openGuides.add(created.id);
      }
      const m = store.get('ctd_gcat', {}); m[gid] = catId; store.set('ctd_gcat', m);
      toast('已儲存');
    },
    onDelete: guide ? async () => {
      await act(`刪除攻略：${byId('games', gid)?.name}／${guide.title}`, () => db.remove('guides', guide.id));
      queueImageDelete(imagesOfGuide(guide));
    } : null
  });
}

/* ---------------- 活動詳情頁 ---------------- */
function renderActivity(id) {
  const a = byId('activities', id); if (!a) return notFound();
  const g = byId('games', a.game_id);
  const E = state.editMode;
  if (E && !state.draft) state.draft = JSON.parse(JSON.stringify(a));
  const d = E ? state.draft : a;
  const sel = (field, opts, val) => `<select data-draft="${field}"><option value="">未選擇</option>${opts.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  const [py, pm] = (d.preorder || '').split('-');
  const nowY = new Date().getFullYear();
  const years = []; for (let y = nowY + 1; y >= 2020; y--) years.push(String(y));   // 由近到遠，最遠 2020

  app.innerHTML = topbar([{ text: g ? g.name : '遊戲', href: g ? `#/game/${g.id}` : '#/' }, { text: a.name }], editBtn()) + `
  <main class="page">
    ${reminderBar(collectReminders([a.id]), { onActivity: true })}

    <section class="block">
      ${E ? `<label class="inline-field">活動名稱 <input class="edit-input wide" data-draft="name" value="${esc(d.name)}"></label>` : ''}
      <div class="info-row">
        <div class="f"><b>類型：</b>${E ? sel('seller_type', SELLERS, d.seller_type) : esc(d.seller_type || '—')}</div>
        <div class="f"><b>版本：</b>${E ? sel('version', VERSIONS, d.version) : esc(d.version || '—')}</div>
        <div class="f"><b>預購時間：</b>${E ? `
          <select data-pre="y"><option value="">年份</option>${years.map(y => `<option ${y === py ? 'selected' : ''}>${y}</option>`).join('')}</select>
          <select data-pre="m"><option value="">月份</option>${Array.from({ length: 12 }, (_, i) => String(i + 1)).map(m => `<option value="${m}" ${pm && +pm === +m ? 'selected' : ''}>${m} 月</option>`).join('')}</select>`
          : preorderText(d.preorder)}</div>
        ${E ? '' : `<div class="f done-f"><b>狀態：</b>${isActDone(a) ? '<span class="done-txt">✓ 已完成</span>' : '進行中'}
          <small class="muted">${a.done_mode === 'done' || a.done_mode === 'open' ? '（手動）' : '（自動判斷）'}</small>
          <button class="btn small" data-act="setDone" data-v="${isActDone(a) ? 'open' : 'done'}">${isActDone(a) ? '改回進行中' : '標記為已完成'}</button>
          ${a.done_mode === 'done' || a.done_mode === 'open' ? '<button class="linkbtn" data-act="setDone" data-v="auto">改回自動判斷</button>' : ''}</div>`}
      </div>
    </section>

    <section class="block">
      <div class="block-head">
        <h3>${!E && d.product_url ? `<a href="${esc(safeUrl(d.product_url))}" target="_blank" rel="noopener">活動商品 ↗</a>` : '活動商品'}</h3>
        ${E ? `<input class="edit-input wide" data-draft="product_url" value="${esc(d.product_url || '')}" placeholder="商品連結（官網、FB、X、IG…）">`
            : d.product_url ? `<a class="btn small" href="${esc(safeUrl(d.product_url))}" target="_blank" rel="noopener">🔗 前往商品連結</a>` : ''}
      </div>
      ${gallery('product_images', d.product_images || [], E)}
    </section>

    <section class="block">
      ${E ? `<div class="block-head"><h3>自己要的商品圖片</h3></div>${gallery('wanted_images', d.wanted_images || [], E)}`
          : store.get('ctd_fold_wanted', false)
            ? `<div class="block-head"><h3 class="fold" data-act="foldWanted">▶ 自己要的商品圖片 <small class="muted">${(d.wanted_images || []).length} 張・點一下展開</small></h3></div>`
            : `<div class="block-head"><h3 class="fold" data-act="foldWanted">▼ 自己要的商品圖片 <small class="muted">點一下收起來</small></h3></div>${gallery('wanted_images', d.wanted_images || [], E)}`}
    </section>

    ${purchaseSection(a)}
  </main>
  ${E ? `<div class="savebar"><span>編輯中</span><button class="btn small" data-act="toggleEdit">取消</button><button class="btn small primary" data-act="saveAct">儲存</button></div>` : ''}`;
}

function gallery(field, urls, E) {
  return `<div class="hscroll ${E ? 'dropzone' : ''}" data-sk="${field}" ${E ? `data-gallery="${field}"` : ''}>
    ${urls.map((u, i) => `<div class="thumb" data-u="${esc(u)}"><img src="${esc(thumbUrl(u))}" data-full="${esc(u)}" data-zoom alt="商品圖片" loading="lazy">
      ${E ? `<button class="rm" data-act="rmImg" data-field="${field}" data-i="${i}" aria-label="移除">×</button>` : ''}</div>`).join('')}
    ${E ? `<label class="thumb add">＋ 新增圖片<small>可拖曳圖片進來<br>或點一下這區後按 Ctrl+V 貼上</small><input type="file" accept="image/*" multiple hidden data-addimg="${field}"></label>` : ''}
    ${!urls.length && !E ? '<p class="muted">還沒有圖片，按「編輯頁面」新增</p>' : ''}
  </div>${E && urls.length > 1 ? '<p class="muted small sort-hint">按住圖片拖曳可以調整順序（手機要長按）</p>' : ''}`;
}

// 只算「成功」「已交貨」的金額
const sumOf = rows => rows.reduce((t, p) => t + (COUNTED.includes(p.status) && p.amount !== null && p.amount !== undefined && p.amount !== '' ? Number(p.amount) : 0), 0);

function purchaseSection(a) {
  const all = state.data.purchases.filter(p => p.activity_id === a.id);
  const f = state.filter;
  const hasFilter = f.status || f.trade_type || f.buyer;
  const list = all.filter(p => (!f.status || p.status === f.status) && (!f.trade_type || p.trade_type === f.trade_type) && (!f.buyer || p.buyer === f.buyer));
  const sections = buildSections(list, state.sortMode, a);
  const E = state.tableEdit, cols = E ? 13 : 12;
  const canDrag = E && !hasFilter;
  state.pSections = sections;   // 拖曳排序時用
  const opt = (arr, val, first) => `<option value="">${first}</option>` + arr.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('');
  const buyers = [...new Set([...state.data.members.map(m => m.name), ...all.map(p => p.buyer).filter(Boolean)])];
  const counted = list.filter(p => COUNTED.includes(p.status)).length;

  return `<section class="block" id="purchases">
    <div class="block-head">
      <h3>購買詳情 <small class="muted">${hasFilter ? `${list.length}／` : ''}${all.length} 筆</small></h3>
      <div class="ptools">
        <button class="btn small ${state.showFilter || hasFilter ? 'on' : ''}" data-act="toggleFilter">篩選 ▾</button>
        <button class="btn small ${E ? 'on' : ''}" data-act="toggleTableEdit">${E ? '完成編輯' : '編輯 ✎'}</button>
        <button class="btn small primary" data-act="addPurchase">＋ 新增紀錄</button>
      </div>
    </div>
    ${E ? `<div class="edit-panel">
      <label>排列／加總方式 <select data-change="sortMode">${Object.entries(SUM_MODES).map(([k, v]) => `<option value="${k}" ${k === state.sortMode ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <button class="btn small" data-act="addGroup">新增群組 ＋</button>
      <span class="muted small">${hasFilter ? '有篩選時不能拖曳排序，請先清除篩選。' : `按住每列後面的 ⠿ 拖曳可以調整順序${state.sortMode === 'group' ? '，拖到別的群組就會換群組' : '（只能在同一組裡移動）'}。`}也可以「編輯」「複製」。</span>
    </div>` : ''}
    ${state.showFilter ? `<div class="filter-panel">
      <label>狀態 <select data-change="filter" data-key="status">${opt(STATUSES, f.status, '全部')}</select></label>
      <label>類型 <select data-change="filter" data-key="trade_type">${opt(TRADE_TYPES, f.trade_type, '全部')}</select></label>
      <label>購買者 <select data-change="filter" data-key="buyer">${opt(buyers, f.buyer, '全部')}</select></label>
      ${hasFilter ? '<button class="btn small" data-act="clearFilter">清除篩選</button>' : ''}
    </div>` : ''}
    ${!all.length ? empty('還沒有購買紀錄，按「新增紀錄」開始吧！') : !list.length ? empty('沒有符合篩選條件的紀錄') : `
    <div class="table-wrap" data-sk="ptable"><table class="ptable ${E ? 'editing' : ''}">
      <thead><tr><th>狀態</th><th>類型</th><th>購買者</th><th>代購商</th><th>品項</th><th>金額</th><th>付款時間</th><th>預計交貨</th><th>商品圖片</th><th>原貼文截圖</th><th>總金額</th><th>備註</th>${E ? '<th></th>' : ''}</tr></thead>
      ${sections.map((s, si) => {
        const sub = sumOf(s.rows);
        const head = s.title ? `<tbody class="ghead"><tr class="group-row ${s.pinned ? 'pinned' : ''}"><td colspan="${cols}">${s.pinned ? '📌 ' : ''}${esc(s.title)} <small>${s.rows.length} 筆</small>
          <span class="sub-m">小計 ${money(sub)}</span>
          ${s.deletable && E ? `<button class="linkbtn" data-act="delGroup" data-name="${esc(s.title)}">刪除群組</button>` : ''}</td></tr></tbody>` : '';
        return head + `<tbody class="psec" data-sec="${si}">` + s.rows.map((p, i) => rowHTML(p, { E, drag: canDrag, sub: i === 0 ? sub : null, span: s.rows.length })).join('')
          + (!s.rows.length ? `<tr class="empty-row"><td colspan="${cols}">${canDrag ? '把紀錄拖到這裡，就會放進這個群組' : '這個群組還沒有紀錄'}</td></tr>` : '') + '</tbody>';
      }).join('')}
      <tfoot><tr class="total-row"><td colspan="${cols}">全部合計 <b>${money(sumOf(list))}</b>
        <small class="muted">（成功＋已交貨共 ${counted} 筆；失敗、未喊單不算）</small></td></tr></tfoot>
    </table></div>`}
  </section>`;
}

// 排列／加總規則：沒填代購商的永遠在最上面，下面才依代購商／群組／交貨時間分組；「全部加總」就全部放一起
function buildSections(list, mode, a) {
  const dkey = p => p.delivery_date || (p.delivery_month ? p.delivery_month + '-99' : '9999');
  const byDate = (x, y) => dkey(x).localeCompare(dkey(y)) || x.id - y.id;
  const sk = p => p.sort > 0 ? p.sort : 1e9;   // 拖曳排過的照順序，沒排過的（新加的）放在後面、照交貨時間
  const byOrder = (x, y) => sk(x) - sk(y) || byDate(x, y);
  const noAgent = list.filter(p => !(p.agent || '').trim()).sort(byOrder);
  const rest = list.filter(p => (p.agent || '').trim());
  if (mode === 'all') return list.length ? [{ title: null, rows: [...noAgent, ...rest.sort(byOrder)] }] : [];
  const out = [];
  if (noAgent.length) out.push({ title: '未填代購商', rows: noAgent, pinned: true });
  const groups = new Map();
  const add = (k, p) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); };
  let order, fallback = null;
  if (mode === 'date') {
    fallback = '未填交貨時間';
    rest.forEach(p => add(p.delivery_date ? p.delivery_date.slice(0, 7) : p.delivery_month || fallback, p));
    order = [...groups.keys()].filter(k => k !== fallback).sort();
  } else if (mode === 'group') {
    fallback = '未分組';
    const gs = a.group_list || [];
    rest.forEach(p => add(gs.includes(p.group_name) ? p.group_name : fallback, p));
    order = state.tableEdit ? [...gs] : gs.filter(k => groups.has(k));   // 編輯中也顯示空的群組，才能把紀錄拖進去
    order.forEach(k => { if (!groups.has(k)) groups.set(k, []); });
  } else {   // 按代購商
    rest.forEach(p => add(p.agent.trim(), p));
    order = [...groups.keys()].sort((x, y) => x.localeCompare(y, 'zh-Hant'));
  }
  if (fallback && groups.has(fallback)) order.push(fallback);
  order.forEach(k => {
    let title = k;
    if (mode === 'date' && k !== fallback) { const [y, m] = k.split('-'); title = `${y} 年 ${+m} 月交貨`; }
    out.push({ title, key: k, fallback: k === fallback, rows: groups.get(k).sort(byOrder), deletable: mode === 'group' && k !== fallback });
  });
  return out;
}

// 表格裡的圖片：只顯示第 1 張，右下角標還有幾張；點開可以左右切換看全部
function imgCell(urls, label) {
  if (!urls.length) return '<span class="muted">—</span>';
  return `<span class="imgstack"><img class="shot" src="${esc(thumbUrl(urls[0]))}" data-full="${esc(urls[0])}" data-zoom data-gal="${esc(urls.join('|'))}" alt="${label}" loading="lazy">${urls.length > 1 ? `<b class="more">+${urls.length - 1}</b>` : ''}</span>`;
}
// opt.sub：這一組的小計（只有每組第一列有，會往下合併成一格）
function rowHTML(p, opt = {}) {
  const c = STATUS_COLORS[p.status] || 'yellow';
  const hasAmt = p.amount !== null && p.amount !== undefined && p.amount !== '';
  const agent = p.agent ? (p.agent_url ? `<a href="${esc(safeUrl(p.agent_url))}" target="_blank" rel="noopener">${esc(p.agent)} ↗</a>` : esc(p.agent)) : '<span class="muted">—</span>';
  const amt = !hasAmt ? '<span class="muted">—</span>'
    : p.amount_note ? `<span class="amt" data-act="amt" tabindex="0">${money(p.amount)} <i>ⓘ</i><span class="tip">${esc(p.amount_note)}</span></span>` : money(p.amount);
  const actRow = opt.actCol ? byId('activities', p.activity_id) : null;
  return `<tr class="prow ${COUNTED.includes(p.status) ? '' : 'not-counted'} ${state.openRows.has(p.id) ? 'open' : ''}" data-pid="${p.id}">
    ${opt.actCol ? `<td data-label="活動" class="act-cell"><a href="#/activity/${p.activity_id}">${esc(actRow?.name || '')}</a></td>` : ''}
    <td data-label="狀態"><select class="status s-${c}" data-change="status" data-id="${p.id}" aria-label="狀態">${STATUSES.map(s => `<option ${s === p.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td data-label="類型">${esc(p.trade_type || '—')}</td>
    <td data-label="購買者">${esc(p.buyer || '—')}</td>
    <td data-label="代購商">${agent}</td>
    <td data-label="品項" class="item"><span>${esc(p.item || '—')}<button class="exp" data-act="expRow" data-id="${p.id}" aria-label="展開詳情">${state.openRows.has(p.id) ? '▼' : '▶'}</button></span></td>
    <td data-label="金額">${amt}</td>
    <td data-label="付款時間"><span class="pay-cell">${p.pay_date ? fmtDateY(p.pay_date) : ''}<button class="paidbtn ${p.paid ? 'on' : ''}" data-act="togglePaid" data-id="${p.id}" title="點一下切換">${p.paid ? '已付' : '未付'}</button></span></td>
    <td data-label="預計交貨">${p.delivery_date ? fmtDateY(p.delivery_date) : p.delivery_month ? monthText(p.delivery_month) : '—'}</td>
    <td data-label="商品圖片">${imgCell(purchaseItems(p), '商品圖片')}</td>
    <td data-label="原貼文截圖">${imgCell(purchaseShots(p), '原貼文截圖')}</td>
    ${opt.E ? `<td class="subtotal">${opt.sub !== null && opt.sub !== undefined ? `<b>${money(opt.sub)}</b>` : ''}</td>`   /* 編輯中不合併，才能拖曳 */
      : opt.sub !== null && opt.sub !== undefined ? `<td class="subtotal" rowspan="${opt.span}"><b>${money(opt.sub)}</b></td>` : ''}
    <td data-label="備註" class="note">${esc(p.note || '')}</td>
    ${opt.E ? `<td class="ops"><span class="ops-btns">${opt.drag ? '<span class="drag-h" title="按住拖曳調整順序">⠿</span>' : ''}<button class="btn small" data-act="editPurchase" data-id="${p.id}">編輯</button><button class="btn small" data-act="copyPurchase" data-id="${p.id}" title="複製這筆，改一下再存">複製</button></span></td>` : ''}
  </tr>`;
}

/* ---------------- 全部提醒 / 查詢 / 設定 / 登入 ---------------- */
function renderAllReminders() {
  const list = collectReminders(state.data.activities.map(a => a.id));
  const upcoming = list.filter(r => daysFrom(r.date) >= 0);                                     // 近的在上面
  const expired = list.filter(r => daysFrom(r.date) < 0).sort((a, b) => b.date.localeCompare(a.date));   // 剛過期的在上面
  const table = (rows, late) => `<div class="table-wrap"><table class="list"><thead><tr><th>日期</th><th>項目</th><th>內容</th><th>代購商</th><th>遊戲／活動</th><th>${late ? '已過' : '還有'}</th></tr></thead><tbody>
    ${rows.map(r => { const a = byId('activities', r.activity_id), g = a && byId('games', a.game_id), d = daysFrom(r.date);
      return `<tr class="click ${late ? 'late' : ''}" data-act="goAct" data-aid="${r.activity_id}"><td class="nowrap">${r.label ? monthText(r.date.slice(0, 7)) : fmtDateY(r.date)}</td>
        <td class="nowrap"><span class="k k-${KIND_CLASS[r.kind]}">${r.kind}</span></td>
        <td>${r.detail ? esc(r.detail) : esc(r.text)}</td><td class="nowrap">${esc(r.agent || (r.kind === '提醒' ? '' : '未填'))}</td>
        <td>${esc(g?.name || '')}／${esc(a?.name || '')}</td><td class="nowrap">${whenText(d)}</td></tr>`; }).join('')}
    </tbody></table></div>`;
  app.innerHTML = topbar([{ text: '全部提醒' }]) + `<main class="page">
    <section class="block">
      <div class="block-head"><h3>即將到來 <small class="muted">（${upcoming.length} 筆，近的在上面）</small></h3></div>
      ${upcoming.length ? table(upcoming, false) : '<p class="muted">目前沒有即將到來的提醒</p>'}
    </section>
    <section class="block">
      <div class="block-head"><h3>已過期 <small class="muted">（${expired.length} 筆，剛過期的在上面）</small></h3></div>
      ${expired.length ? table(expired, true) : '<p class="muted">沒有過期的提醒</p>'}
      <p class="muted small">狀態改成「已交貨」或「失敗」、或勾選「已付款」後，就不會再出現在這裡。</p>
    </section>
  </main>`;
}

function renderSearch(q) {
  const k = q.toLowerCase(), hit = s => String(s || '').toLowerCase().includes(k);
  const games = state.data.games.filter(g => hit(g.name));
  const acts = state.data.activities.filter(a => hit(a.name));
  const ps = state.data.purchases.filter(p => [p.item, p.agent, p.buyer, p.note, p.amount_note].some(hit));
  const gs = state.data.guides.filter(x => [x.title, ...(x.battles || []).flatMap(b => [b.name, b.content])].some(hit));
  const actName = id => { const a = byId('activities', id), g = a && byId('games', a.game_id); return `${g?.name || ''}／${a?.name || ''}`; };
  app.innerHTML = topbar([{ text: `查詢「${q}」` }]) + `<main class="page">
    ${!games.length && !acts.length && !ps.length && !gs.length ? empty(`找不到和「${esc(q)}」有關的資料`) : ''}
    ${games.length ? `<section class="block"><div class="block-head"><h3>遊戲</h3></div>${games.map(g => `<a class="result" href="#/game/${g.id}">${esc(g.name)}</a>`).join('')}</section>` : ''}
    ${acts.length ? `<section class="block"><div class="block-head"><h3>活動</h3></div>${acts.map(a => `<a class="result" href="#/activity/${a.id}">${esc(actName(a.id))}</a>`).join('')}</section>` : ''}
    ${ps.length ? `<section class="block"><div class="block-head"><h3>購買紀錄</h3></div>${ps.map(p => `<a class="result" href="#/activity/${p.activity_id}">
      <b>${esc(p.item || '未填品項')}</b>　${esc(p.buyer || '')} ${p.agent ? '· ' + esc(p.agent) : ''} <small class="muted">${esc(actName(p.activity_id))}</small></a>`).join('')}</section>` : ''}
    ${gs.length ? `<section class="block"><div class="block-head"><h3>遊戲攻略</h3></div>${gs.map(x => `<a class="result" href="#/game/${x.game_id}" data-act="goGuide" data-gid="${x.game_id}" data-q="${esc(q)}">
      <b>${esc(x.title)}</b> <small class="muted">${esc(byId('games', x.game_id)?.name || '')}</small></a>`).join('')}</section>` : ''}
  </main>`;
}

async function renderSettings() {
  app.innerHTML = topbar([{ text: '設定' }]) + '<main class="page"><p class="muted">載入中…</p></main>';
  let logs = [];
  if (!isVenue()) try { logs = (await db.list('logs')).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, LOG_KEEP); } catch (e) {}
  if (parseRoute().name !== 'settings') return;
  const members = [...state.data.members].sort((a, b) => a.code.localeCompare(b.code));
  app.innerHTML = topbar([{ text: '設定' }]) + `<main class="page">
    <section class="block">
      <div class="block-head"><h3>目前登入</h3><button class="btn small" data-act="logout">登出</button></div>
      <p>編號 <b>${esc(me.code)}</b>　${esc(me.name)}</p>
      <p class="muted">${USE_CLOUD ? '雲端模式：資料會和朋友同步。' : '試用模式：資料只存在這個瀏覽器，不會同步。'}</p>
      ${USE_CLOUD ? '' : '<button class="btn small danger" data-act="resetDemo">清除試用資料，恢復範例</button>'}
    </section>
    <section class="block">
      <div class="block-head"><h3>提醒設定 <small class="muted">（大家共用）</small></h3></div>
      <label class="setting-row">提醒列顯示
        <select data-change="reminderDays">${REMINDER_DAY_OPTIONS.map(n => `<option value="${n}" ${n === reminderDays() ? 'selected' : ''}>${n ? `${n} 天內` : '全部'}</option>`).join('')}</select>
        的項目</label>
      <p class="muted small">比較遠的提醒，可以在主頁提醒列按「全部」查看。過期 7 天內的仍會顯示在提醒列。</p>
    </section>
    <section class="block">
      <div class="block-head"><h3>展場模式 <small class="muted">（只影響這台裝置）</small></h3>
        ${isVenue() ? '<button class="btn small" data-act="venueOff">關閉展場模式</button>' : '<button class="btn small primary" data-act="venueOn">開啟展場模式</button>'}</div>
      <p class="muted small">網路不穩的地方使用：開啟後網頁不連網路，直接顯示手機裡存好的資料。只能改「狀態」和「已付款」，修改會先存在手機裡，按「手動更新」才上傳。</p>
    </section>
    <section class="block">
      <div class="block-head"><h3>資料備份</h3><button class="btn small" data-act="exportExcel">匯出 Excel</button></div>
      <p class="muted small">把全部遊戲、活動、購買紀錄、提醒、收支下載成 Excel 檔備份。圖片會以網址記錄。</p>
      <label class="setting-row">每週備份提醒給
        <select data-change="backupUser">${members.map(m => `<option value="${esc(m.code)}" ${m.code === getSetting('backup_user', '001') ? 'selected' : ''}>${esc(m.code)} ${esc(m.name)}</option>`).join('')}</select>
        <small class="muted">上次備份：${getSetting('last_backup', '') ? fmtDateY(getSetting('last_backup', '')) : '還沒有'}</small></label>
      <p class="muted small">這個人打開網站時，如果超過 7 天沒下載備份，會跳出提醒。</p>
      ${USE_CLOUD ? `<div class="cloud-bk"><b>雲端自動備份</b> <small class="muted">（每週一凌晨自動存一份，保留最近 8 份）</small>
        ${state.cloudBackups ? (state.cloudBackups.length ? `<ul>${state.cloudBackups.map(b => `<li>${fmtTime(b.created_at)} <button class="btn small" data-act="dlCloudBackup" data-id="${b.id}">下載 Excel</button></li>`).join('')}</ul>` : '<p class="muted small">還沒有雲端備份</p>')
          : '<button class="btn small" data-act="loadCloudBackups">查看雲端備份</button>'}</div>` : ''}
    </section>
    ${USE_CLOUD ? `<section class="block">
      <div class="block-head"><h3>圖片空間</h3><button class="btn small" data-act="cleanImages">清理沒用到的圖片</button></div>
      <p class="muted small">找出雲端上沒有任何資料在用的圖片（例如測試時刪掉的），確認後刪除，節省免費空間。</p>
    </section>` : ''}
    <section class="block">
      <div class="block-head"><h3>成員管理 <small class="muted">（購買者選單會用這份名單）</small></h3><button class="btn small primary" data-act="addMember">＋ 新增成員</button></div>
      <div class="table-wrap"><table class="list"><thead><tr><th>編號</th><th>名字</th><th></th></tr></thead><tbody>
        ${members.map(m => `<tr><td>${esc(m.code)}</td><td>${esc(m.name)}</td><td class="ops nowrap">
          <button class="btn small" data-act="editMember" data-id="${m.id}">改名</button>
          <button class="btn small danger" data-act="delMember" data-id="${m.id}">刪除</button></td></tr>`).join('')}
      </tbody></table></div>
    </section>
    <section class="block">
      <div class="block-head"><h3>修改紀錄 <small class="muted">（誰改了什麼，最近 100 筆）</small></h3></div>
      ${logs.length ? `<div class="table-wrap"><table class="list"><thead><tr><th>時間</th><th>使用者</th><th>做了什麼</th></tr></thead><tbody>
        ${logs.map(l => `<tr><td class="nowrap">${fmtTime(l.created_at)}</td><td class="nowrap">${esc(l.who)}</td><td>${esc(l.action)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">還沒有紀錄</p>'}
    </section>
  </main>`;
}

function renderLogin(msg) {
  app.innerHTML = `<main class="login"><div class="login-card">
    <h1>吃土單查詢</h1>
    <p>請輸入你的使用者編號</p>
    <form id="login-form"><input name="code" inputmode="numeric" autocomplete="off" placeholder="例如：001" required aria-label="使用者編號"><button class="btn primary">進入</button></form>
    ${msg ? `<p class="err">${esc(msg)}</p>` : ''}
    ${USE_CLOUD ? '' : '<p class="muted small">試用模式：可用 001、002、003 登入</p>'}
  </div></main>`;
}

function notFound() {
  app.innerHTML = topbar([{ text: '找不到頁面' }]) + `<main class="page">${empty('找不到這個頁面，可能已被刪除。<br><a href="#/">回到主頁</a>')}</main>`;
}
function showError(e) {
  app.innerHTML = `<main class="page"><div class="empty err">連線失敗：${esc(e.message)}<br><br>
    請確認 config.js 的網址和金鑰是否正確，以及 setup.sql 是否已執行。<br><button class="btn" onclick="location.reload()">重新整理</button></div></main>`;
}

/* ---------------- 彈出視窗 / 確認框 / 提示 / 看大圖 ---------------- */
function openModal({ title, body, saveText = '儲存', onSave, onMount, onDelete, wide }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="overlay"><form class="modal ${wide ? 'wide' : ''}" novalidate>
    <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="x" data-close aria-label="關閉">×</button></div>
    <div class="modal-body">${body}</div>
    <div class="modal-foot">${onDelete ? '<button type="button" class="btn danger" data-del>刪除</button>' : ''}<span class="sp"></span>
      <button type="button" class="btn" data-close>取消</button><button type="submit" class="btn primary">${saveText}</button></div>
  </form></div>`;
  state.modalOpen = true; state.modalDirty = false; state.modalPaste = null; state.modalPasteMany = null;
  const form = root.querySelector('form');
  form.addEventListener('input', () => { state.modalDirty = true; });
  form.addEventListener('change', () => { state.modalDirty = true; });
  const tryClose = async () => {
    if (state.modalDirty && !(await confirmBox('還沒儲存，確定要關閉嗎？', '不儲存，關閉', '繼續編輯'))) return;
    closeModalNow();
  };
  modalCloser = tryClose;
  root.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', tryClose));
  root.querySelector('.overlay').addEventListener('mousedown', e => { if (e.target.classList.contains('overlay')) tryClose(); });
  if (onDelete) root.querySelector('[data-del]').addEventListener('click', async () => {
    if (!(await confirmBox('確定要刪除嗎？刪除後無法復原。', '刪除', '取消', true))) return;
    try { await onDelete(); closeModalNow(); toast('已刪除'); reload(); } catch (e) {}
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = '儲存中…';
    try { const ok = await onSave(form); if (ok !== false) { closeModalNow(); reload(); } }
    catch (err) { if (!/^失敗/.test(document.querySelector('.toast')?.textContent || '')) toast('失敗：' + err.message, true); }
    finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = saveText; } }
  });
  if (onMount) onMount(form);
  if (matchMedia('(hover:hover)').matches) setTimeout(() => form.querySelector('input:not([type=file]):not([type=checkbox]),textarea')?.focus(), 50);
}
function closeModalNow() { document.getElementById('modal-root').innerHTML = ''; state.modalPaste = null; state.modalPasteMany = null; state.modalOpen = false; state.modalDirty = false; modalCloser = null; }

function confirmBox(msg, okText = '確定', cancelText = '取消', danger = false) {
  return new Promise(res => {
    const el = document.createElement('div'); el.className = 'overlay top';
    el.innerHTML = `<div class="modal confirm" role="dialog"><p>${esc(msg)}</p><div class="modal-foot"><span class="sp"></span>
      <button class="btn" data-n>${esc(cancelText)}</button><button class="btn ${danger ? 'danger-fill' : 'primary'}" data-y>${esc(okText)}</button></div></div>`;
    document.body.appendChild(el);
    const done = v => { el.remove(); res(v); };
    el.querySelector('[data-n]').onclick = () => done(false);
    el.querySelector('[data-y]').onclick = () => done(true);
  });
}

function toast(msg, err) {
  document.querySelectorAll('.toast').forEach(t => t.remove());
  const t = document.createElement('div'); t.className = 'toast' + (err ? ' err' : ''); t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), err ? 5000 : 2200);
}

// list：同一格裡的多張圖（可以左右切換、手機左右滑）
function showLightbox(src, list) {
  list = list && list.length > 1 ? list : null;
  let i = list ? Math.max(0, list.indexOf(src)) : 0;
  const el = document.createElement('div'); el.className = 'lightbox';
  el.innerHTML = `<img alt="大圖">${list ? '<button class="lb-nav lb-prev" aria-label="上一張">‹</button><button class="lb-nav lb-next" aria-label="下一張">›</button><span class="lb-count"></span>' : ''}`;
  const img = el.querySelector('img');
  const show = () => { img.src = list ? list[i] : src; if (list) el.querySelector('.lb-count').textContent = `${i + 1} / ${list.length}`; el.scrollTop = 0; };
  const go = d => { if (!list) return; i = (i + d + list.length) % list.length; show(); };
  el._go = go;
  let sx = null, swiped = false;
  el.addEventListener('touchstart', e => { sx = e.touches[0].clientX; swiped = false; }, { passive: true });
  el.addEventListener('touchend', e => { if (sx === null) return; const dx = e.changedTouches[0].clientX - sx; if (list && Math.abs(dx) > 50) { swiped = true; go(dx < 0 ? 1 : -1); } sx = null; });
  el.onclick = e => {
    if (swiped) { swiped = false; return; }
    if (e.target.closest('.lb-prev')) return go(-1);
    if (e.target.closest('.lb-next')) return go(1);
    el.remove();
  };
  show();
  document.body.appendChild(el);
}

/* ---------------- 已放上去的圖片：右鍵（手機長按）→ 裁切／移除 ---------------- */
// 把已經放上去的圖片拿來重新裁切；按「取消」回傳 null
async function cropExisting(src) {
  try {
    const b = await (await fetch(src)).blob();
    return await cropOne(new File([b], 'image.' + (b.type.split('/')[1] || 'jpg'), { type: b.type || 'image/jpeg' }), 0, 1, true);
  } catch (e) { toast('讀不到這張圖片，無法裁切', true); return null; }
}
function imgMenu(x, y, h) {
  document.querySelectorAll('.img-menu').forEach(m => m.remove());
  const m = document.createElement('div'); m.className = 'img-menu';
  m.innerHTML = '<button type="button" data-m="crop">✂ 裁切這張</button><button type="button" data-m="rm" class="danger">🗑 移除</button>';
  document.body.appendChild(m);
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(y, innerHeight - m.offsetHeight - 8) + 'px';
  const close = () => { m.remove(); document.removeEventListener('pointerdown', outside, true); window.removeEventListener('scroll', close, true); };
  const outside = e => { if (!m.contains(e.target)) close(); };
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); window.addEventListener('scroll', close, true); }, 0);
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    close(); b.dataset.m === 'crop' ? h.onCrop() : h.onRemove();
  });
}
// find(點到的元素) → { onCrop, onRemove }，不是圖片就回傳 null
function bindImgMenu(root, find) {
  root.addEventListener('contextmenu', e => { const h = find(e.target); if (!h) return; e.preventDefault(); imgMenu(e.clientX, e.clientY, h); });
  let timer = null, start = null, suppress = false;
  root.addEventListener('click', e => { if (suppress) { suppress = false; e.preventDefault(); e.stopPropagation(); } }, true);   // 長按放開後不要再當成「點一下」
  root.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    const h = find(e.target); if (!h) return;
    start = { x: e.clientX, y: e.clientY };
    suppress = false;
    timer = setTimeout(() => { timer = null; if (!draggingSort) { suppress = true; imgMenu(start.x, start.y, h); } }, 550);   // 手機長按
  });
  const cancel = () => { clearTimeout(timer); timer = null; };
  root.addEventListener('pointermove', e => { if (timer && start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) cancel(); });
  root.addEventListener('pointerup', cancel); root.addEventListener('pointercancel', cancel);
}
// 活動頁「編輯頁面」裡的圖片
bindImgMenu(app, t => {
  if (!state.editMode || !state.draft) return null;
  const th = t.closest?.('[data-gallery] .thumb[data-u]'); if (!th) return null;
  const field = th.closest('[data-gallery]').dataset.gallery, k = [...th.parentNode.querySelectorAll('.thumb[data-u]')].indexOf(th);
  return {
    async onCrop() {
      const f = await cropExisting(th.dataset.u); if (!f) return;
      toast('上傳中…');
      try { const u = await db.upload(f); state.draft[field] = state.draft[field].map((x, i) => i === k ? u : x); state.pageDirty = true; render(); toast('已裁切，記得按「儲存」'); }
      catch (e) { toast('上傳失敗：' + e.message, true); }
    },
    onRemove() { state.draft[field] = state.draft[field].filter((_, i) => i !== k); state.pageDirty = true; render(); }
  };
});

/* ---------------- 裁切圖片（新增圖片時） ---------------- */
// 一張一張問：拉框裁切、用原圖、或不要這張；多張時可以「剩下的都用原圖」
async function cropImages(files) {
  const out = [];
  for (let i = 0; i < files.length; i++) {
    const r = await cropOne(files[i], i, files.length);
    if (r === 'all') { out.push(...files.slice(i)); break; }
    if (r) out.push(r);
  }
  return out;
}
function cropOne(file, i, n, edit) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('div'); el.className = 'overlay top crop-ov';
    el.innerHTML = `<div class="modal crop-modal" role="dialog">
      <div class="modal-head"><h2>裁切圖片${n > 1 ? `（第 ${i + 1}／${n} 張）` : ''}</h2></div>
      <p class="muted small">在圖片上拖曳，框出要留下的範圍；框框可以移動，拉四個角可以調整大小。${edit ? '' : '不用裁切就按「用原圖」。'}</p>
      <div class="crop-wrap"><div class="crop-stage"><img src="${url}" draggable="false" alt=""><div class="crop-rect hide"><i data-h="nw"></i><i data-h="ne"></i><i data-h="sw"></i><i data-h="se"></i></div></div></div>
      <div class="modal-foot">${edit ? '' : '<button type="button" class="btn" data-skip>不要這張</button>'}<span class="sp"></span>
        ${n - i > 1 ? '<button type="button" class="btn" data-all>剩下的都用原圖</button>' : ''}
        <button type="button" class="btn" data-orig>${edit ? '取消' : '用原圖'}</button><button type="button" class="btn primary" data-ok disabled>裁切</button></div></div>`;
    document.body.appendChild(el);
    const stage = el.querySelector('.crop-stage'), img = stage.querySelector('img'), box = stage.querySelector('.crop-rect'), ok = el.querySelector('[data-ok]');
    let r = null, drag = null;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const draw = () => {
      const has = r && r.w >= 8 && r.h >= 8;
      box.classList.toggle('hide', !r); ok.disabled = !has;
      if (r) Object.assign(box.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    };
    const pt = e => { const b = img.getBoundingClientRect(); return { x: clamp(e.clientX - b.left, 0, b.width), y: clamp(e.clientY - b.top, 0, b.height), W: b.width, H: b.height }; };
    stage.addEventListener('pointerdown', e => {
      e.preventDefault(); stage.setPointerCapture(e.pointerId);
      const q = pt(e), h = e.target.dataset?.h;
      if (h && r) drag = { mode: 'resize', h, r0: { ...r } };
      else if (r && e.target === box) drag = { mode: 'move', q0: q, r0: { ...r } };
      else { drag = { mode: 'new', q0: q }; r = { x: q.x, y: q.y, w: 0, h: 0 }; }
      draw();
    });
    stage.addEventListener('pointermove', e => {
      if (!drag) return;
      const q = pt(e);
      if (drag.mode === 'new') r = { x: Math.min(q.x, drag.q0.x), y: Math.min(q.y, drag.q0.y), w: Math.abs(q.x - drag.q0.x), h: Math.abs(q.y - drag.q0.y) };
      else if (drag.mode === 'move') {
        const o = drag.r0;
        r = { ...o, x: clamp(o.x + q.x - drag.q0.x, 0, q.W - o.w), y: clamp(o.y + q.y - drag.q0.y, 0, q.H - o.h) };
      } else {   // 拉角落：對角固定
        const o = drag.r0, fx = drag.h.includes('w') ? o.x + o.w : o.x, fy = drag.h.includes('n') ? o.y + o.h : o.y;
        r = { x: Math.min(q.x, fx), y: Math.min(q.y, fy), w: Math.abs(q.x - fx), h: Math.abs(q.y - fy) };
      }
      draw();
    });
    const end = () => { drag = null; if (r && (r.w < 8 || r.h < 8)) r = null; draw(); };
    stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
    const done = v => { el.remove(); URL.revokeObjectURL(url); resolve(v); };
    el.querySelector('[data-skip]')?.addEventListener('click', () => done(null));
    el.querySelector('[data-orig]').onclick = () => done(edit ? null : file);
    el.querySelector('[data-all]')?.addEventListener('click', () => done('all'));
    ok.onclick = () => {
      const sc = img.naturalWidth / img.getBoundingClientRect().width;
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(r.w * sc)); c.height = Math.max(1, Math.round(r.h * sc));
      c.getContext('2d').drawImage(img, r.x * sc, r.y * sc, r.w * sc, r.h * sc, 0, 0, c.width, c.height);
      const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
      c.toBlob(b => done(b ? new File([b], (file.name || 'image').replace(/\.\w+$/, '') + (type === 'image/png' ? '.png' : '.jpg'), { type }) : file), type, 0.92);
    };
  });
}

// 圖片欄位（彈出視窗用）：選圖時先預覽，按「儲存」才上傳
function imageFieldHTML(label, url) {
  return `<div class="field img-field"><span>${label}</span>
    <div class="img-box dropzone">${url ? `<img src="${esc(url)}" alt="">` : '<em>尚未選擇圖片<br><small>可拖曳圖片進來，或按 Ctrl+V 貼上</small></em>'}</div>
    <div class="row"><label class="btn small file-btn">選擇圖片<input type="file" accept="image/*" hidden></label>
    <button type="button" class="btn small" data-rm>移除圖片</button></div></div>`;
}
function bindImageField(fieldEl, url) {
  let file = null, current = url || '';
  const box = fieldEl.querySelector('.img-box'), input = fieldEl.querySelector('input[type=file]');
  const setFile = async f => { [f] = await cropImages([f]); if (!f) return; file = f; box.innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`; state.modalDirty = true; };
  input.addEventListener('change', () => { if (input.files[0]) setFile(input.files[0]); input.value = ''; });
  // 拖曳圖片到框框裡
  box.addEventListener('drop', e => { const f = imageFilesFrom(e.dataTransfer)[0]; if (f) { e.preventDefault(); setFile(f); } });
  // Ctrl+V 貼上：整個彈出視窗都可以貼
  state.modalPaste = setFile;
  fieldEl.querySelector('[data-rm]').addEventListener('click', () => { file = null; current = ''; input.value = ''; box.innerHTML = '<em>尚未選擇圖片</em>'; state.modalDirty = true; });
  return async () => file ? await db.upload(file) : current;
}

// 多張圖片欄位：可以上傳、拖曳、貼上，也可以從「活動商品」圖片裡點選；按「儲存」才上傳
function multiImgHTML(key, label, pick) {
  return `<div class="field mimg" data-mimg="${key}"><span>${label}</span>
    <div class="mimg-box dropzone"></div>
    <div class="row"><label class="btn small file-btn">上傳圖片<input type="file" accept="image/*" multiple hidden></label>
      ${pick ? '<button type="button" class="btn small" data-pick>從活動圖片選擇 ▾</button>' : ''}</div>
    ${pick ? '<div class="pick-panel hide"></div>' : ''}</div>`;
}
let mimgDrag = null;   // 正在把圖從一個圖片區拖到另一個
function bindMultiImg(fieldEl, urls, pickFrom, onActive) {
  const items = (urls || []).map(url => ({ url }));
  const box = fieldEl.querySelector('.mimg-box'), input = fieldEl.querySelector('input[type=file]'), panel = fieldEl.querySelector('.pick-panel');
  const draw = () => {
    box.innerHTML = items.length ? items.map((im, k) => `<div class="bthumb" draggable="true" data-k="${k}" title="可以拖到另一個圖片區"><img src="${esc(im.url ? thumbUrl(im.url) : im.preview)}" alt="" draggable="false"><button type="button" data-del="${k}" aria-label="移除">×</button></div>`).join('')
      : '<em>尚未選擇圖片<br><small>可拖曳圖片進來，或點一下這區後按 Ctrl+V 貼上</small></em>';
    const groups = (pickFrom || []).filter(g => g.urls.length);
    if (panel) panel.innerHTML = groups.length ? groups.map(g => `<div class="pick-group"><b>${esc(g.label)}</b><div class="pick-row">${g.urls.map(u =>
        `<button type="button" class="pick ${items.some(im => im.url === u) ? 'on' : ''}" data-u="${esc(u)}"><img src="${esc(thumbUrl(u))}" alt=""></button>`).join('')}</div></div>`).join('')
      : '<p class="muted small">這個活動還沒有「活動商品」或「自己要的商品」圖片</p>';
  };
  const add = async files => {
    files = await cropImages(files);
    files.forEach(file => items.push({ file, preview: URL.createObjectURL(file) }));
    if (files.length) { state.modalDirty = true; draw(); }
  };
  input.addEventListener('change', () => { const fs = [...input.files]; input.value = ''; if (fs.length) add(fs); });
  // 拖曳：電腦裡的圖片檔、網頁上的圖片，或從另一個圖片區把圖搬過來
  box.addEventListener('dragstart', e => {
    const t = e.target.closest('[data-k]'); if (!t) return;
    mimgDrag = { from: fieldEl, take: () => items.splice(+t.dataset.k, 1)[0], redraw: draw };
    e.dataTransfer.setData('text/plain', 'ctd-move'); e.dataTransfer.effectAllowed = 'move';
  });
  box.addEventListener('dragend', () => { setTimeout(() => { mimgDrag = null; }, 0); });
  box.addEventListener('dragover', e => { if (mimgDrag && mimgDrag.from !== fieldEl) { e.preventDefault(); box.classList.add('dragover'); } });
  box.addEventListener('drop', async e => {
    e.preventDefault(); e.stopPropagation(); box.classList.remove('dragover');
    onActive(add);
    if (mimgDrag) {   // 從另一個圖片區搬過來
      if (mimgDrag.from === fieldEl) return;
      const im = mimgDrag.take(); mimgDrag.redraw(); mimgDrag = null;
      if (im && !(im.url && items.some(x => x.url === im.url))) items.push(im);
      state.modalDirty = true; draw(); return;
    }
    const r = await dropImages(e.dataTransfer);
    r.urls.forEach(u => { if (!items.some(im => im.url === u)) items.push({ url: u }); });
    if (r.urls.length) { state.modalDirty = true; draw(); }
    if (r.files.length) add(r.files);
  });
  box.addEventListener('click', e => { const k = e.target.dataset.del; if (k !== undefined) { items.splice(+k, 1); state.modalDirty = true; draw(); } });
  fieldEl.querySelector('[data-pick]')?.addEventListener('click', () => panel.classList.toggle('hide'));
  panel?.addEventListener('click', e => {
    const b = e.target.closest('[data-u]'); if (!b) return;
    const u = b.dataset.u, k = items.findIndex(im => im.url === u);
    k >= 0 ? items.splice(k, 1) : items.push({ url: u });
    state.modalDirty = true; draw();
  });
  fieldEl.addEventListener('pointerdown', () => onActive(add));
  fieldEl.addEventListener('mouseenter', () => onActive(add));   // 滑鼠移到哪一區，Ctrl+V 就貼到哪一區
  bindImgMenu(box, t => {
    const el = t.closest?.('[data-k]'); if (!el) return null;
    const k = +el.dataset.k, im = items[k];
    return {
      async onCrop() { const f = await cropExisting(im.url || im.preview); if (f) { items[items.indexOf(im)] = { file: f, preview: URL.createObjectURL(f) }; state.modalDirty = true; draw(); } },
      onRemove() { const i = items.indexOf(im); if (i >= 0) items.splice(i, 1); state.modalDirty = true; draw(); }
    };
  });
  draw();
  return { add, getUrls: async () => { const out = []; for (const im of items) out.push(im.url || await db.upload(im.file)); return out; } };
}

/* ---------------- 表單 ---------------- */
function itemForm(kind, item, gameId) {
  const table = TABLE[kind], label = LABEL[kind];
  let cov;
  openModal({
    title: (item ? '修改' : '新增') + label,
    body: `<label>${label}名稱<input name="title" value="${esc(item?.name || '')}" required></label>
           ${coverFieldHTML(item?.cover, item?.cover_pos)}`,
    onMount: f => { cov = bindCoverField(f.querySelector('.cover-field'), item?.cover, item?.cover_pos); },
    onSave: async f => {
      const name = f.elements.title.value.trim();
      if (!name) { toast('請填寫名稱', true); return false; }
      const coverUrl = await cov.getUrl();
      const row = { name, cover: coverUrl, cover_pos: coverUrl ? cov.getPos() : '' };
      if (item) {
        const patch = diffPatch(item, row);
        if (!Object.keys(patch).length) { toast('沒有修改'); return; }
        await act(`修改${label}：${name}`, () => db.update(table, item.id, patch));
        if (item.cover && item.cover !== coverUrl) queueImageDelete([item.cover]);   // 換掉的舊封面
      } else {
        const siblings = state.data[table].filter(r => kind === 'game' || r.game_id === gameId);
        row.sort = siblings.length;
        if (kind === 'activity') row.game_id = gameId;
        await act(`新增${label}：${name}`, () => db.insert(table, row));
      }
      toast('已儲存');
    }
  });
}

// 封面圖片＋顯示位置：預覽框和卡片一樣比例，拖曳圖片或按「上方／中間／下方」決定顯示哪一部分
function coverFieldHTML(url, pos) {
  return `<div class="field cover-field"><span>封面圖片（可以不放）</span>
    <div class="cover-edit dropzone">${url ? `<img src="${esc(url)}" style="object-position:${esc(pos || '50% 50%')}" draggable="false" alt="">`
      : '<em>尚未選擇圖片<br><small>可拖曳圖片進來，或按 Ctrl+V 貼上</small></em>'}</div>
    <div class="row pos-row ${url ? '' : 'hide'}"><span class="muted small">顯示位置：拖曳圖片調整，或</span>
      <button type="button" class="btn small" data-pos="50% 0%">上方</button><button type="button" class="btn small" data-pos="50% 50%">中間</button><button type="button" class="btn small" data-pos="50% 100%">下方</button></div>
    <div class="row"><label class="btn small file-btn">選擇圖片<input type="file" accept="image/*" hidden></label>
      <button type="button" class="btn small" data-rm>移除圖片</button></div></div>`;
}
function bindCoverField(fieldEl, url, pos) {
  let file = null, current = url || '';
  let p = (pos || '50% 50%').split(' ').map(v => parseFloat(v)); if (p.length < 2 || p.some(isNaN)) p = [50, 50];
  const box = fieldEl.querySelector('.cover-edit'), input = fieldEl.querySelector('input[type=file]'), posRow = fieldEl.querySelector('.pos-row');
  const clamp = v => Math.max(0, Math.min(100, v));
  const apply = () => { const img = box.querySelector('img'); if (img) img.style.objectPosition = `${p[0]}% ${p[1]}%`; };
  const show = src => { box.innerHTML = `<img src="${src}" draggable="false" alt="">`; p = [50, 50]; apply(); posRow.classList.remove('hide'); };
  const setFile = f => { file = f; show(URL.createObjectURL(f)); state.modalDirty = true; };
  input.addEventListener('change', () => { if (input.files[0]) setFile(input.files[0]); });
  box.addEventListener('drop', e => { const f = imageFilesFrom(e.dataTransfer)[0]; if (f) { e.preventDefault(); setFile(f); } });
  state.modalPaste = setFile;
  fieldEl.querySelector('[data-rm]').addEventListener('click', () => {
    file = null; current = ''; input.value = ''; posRow.classList.add('hide');
    box.innerHTML = '<em>尚未選擇圖片</em>'; state.modalDirty = true;
  });
  posRow.querySelectorAll('[data-pos]').forEach(b => b.addEventListener('click', () => {
    p = b.dataset.pos.split(' ').map(parseFloat); apply(); state.modalDirty = true;
  }));
  // 拖曳調整位置（滑鼠、手指都可以）
  let start = null;
  box.addEventListener('pointerdown', e => {
    if (!box.querySelector('img')) return;
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    start = { x: e.clientX, y: e.clientY, px: p[0], py: p[1] };
  });
  box.addEventListener('pointermove', e => {
    const img = box.querySelector('img');
    if (!start || !img || !img.naturalWidth) return;
    const W = box.clientWidth, Hh = box.clientHeight;
    const sc = Math.max(W / img.naturalWidth, Hh / img.naturalHeight);
    const ox = img.naturalWidth * sc - W, oy = img.naturalHeight * sc - Hh;   // 超出框框的部分
    if (ox > 1) p[0] = clamp(start.px - (e.clientX - start.x) / ox * 100);
    if (oy > 1) p[1] = clamp(start.py - (e.clientY - start.y) / oy * 100);
    apply(); state.modalDirty = true;
  });
  const end = () => { start = null; };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  return {
    getUrl: async () => file ? await db.upload(file) : current,
    getPos: () => `${Math.round(p[0])}% ${Math.round(p[1])}%`
  };
}

// p = 要編輯的紀錄；template = 要複製的紀錄（會變成一筆新的）
function purchaseForm(p, activityId, template) {
  const a = byId('activities', activityId);
  const v = p || template || { status: '未喊單', trade_type: '收', buyer: me.name };
  const opt = (arr, val, first) => (first !== undefined ? `<option value="">${first}</option>` : '') + arr.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('');
  const names = state.data.members.map(m => m.name);
  if (v.buyer && !names.includes(v.buyer)) names.push(v.buyer);
  let itemsF, shotsF;
  openModal({
    title: p ? '編輯購買紀錄' : template ? '複製購買紀錄（改好後按儲存）' : '新增購買紀錄',
    body: `<div class="form-grid">
      <label>狀態<select name="status">${opt(STATUSES, v.status)}</select></label>
      <label>類型<select name="trade_type">${opt(TRADE_TYPES, v.trade_type)}</select></label>
      <label>購買者<select name="buyer">${opt(names, v.buyer, '未選擇')}</select></label>
      <label>群組<select name="group_name">${opt(a.group_list || [], v.group_name, '不分組')}</select></label>
      <label>代購商<input name="agent" value="${esc(v.agent || '')}" placeholder="沒填會排在最上面"></label>
      <label>代購商連結<input name="agent_url" value="${esc(v.agent_url || '')}" placeholder="https://…（可不填）"></label>
      <label class="full">品項<input name="item" value="${esc(v.item || '')}" placeholder="例如：明信片、小卡"></label>
      <label>總金額（元）<input name="amount" type="number" inputmode="decimal" min="0" step="any" value="${v.amount ?? ''}"></label>
      <label>金額備註（點金額時顯示）<input name="amount_note" value="${esc(v.amount_note || '')}" placeholder="例如：原價 700 元／國際運費 150 元"></label>
      <label>付款時間<input name="pay_date" type="date" value="${v.pay_date || ''}"></label>
      <label class="check"><input type="checkbox" name="paid" ${v.paid ? 'checked' : ''}> 已付款（打勾後不再提醒付款）</label>
      <label>預計交貨時間<input name="delivery_date" type="date" value="${v.delivery_date || ''}"></label>
      <label>或只知道月份<input name="delivery_month" type="month" value="${v.delivery_month || ''}"></label>
      <div class="full">${multiImgHTML('items', '商品圖片（可放多張）', true)}</div>
      <div class="full">${multiImgHTML('shots', '原貼文截圖（可放多張）', false)}</div>
      <label class="full">備註<textarea name="note" rows="2">${esc(v.note || '')}</textarea></label>
    </div>`,
    onMount: f => {
      // Ctrl+V 貼上：貼到最後點過的那一區（預設是原貼文截圖）
      const setActive = (el, add) => { f.querySelectorAll('.mimg').forEach(x => x.classList.toggle('active', x === el)); state.modalPasteMany = add; };
      const itemsEl = f.querySelector('[data-mimg=items]'), shotsEl = f.querySelector('[data-mimg=shots]');
      const pickFrom = [{ label: '活動商品', urls: a.product_images || [] }, { label: '自己要的商品', urls: (a.wanted_images || []).filter(u => !(a.product_images || []).includes(u)) }];
      itemsF = bindMultiImg(itemsEl, purchaseItems(v), pickFrom, add => setActive(itemsEl, add));
      shotsF = bindMultiImg(shotsEl, purchaseShots(v), null, add => setActive(shotsEl, add));
      setActive(shotsEl, shotsF.add);
    },
    onSave: async f => {
      const g = n => f.elements.namedItem(n).value.trim();   // 用 namedItem，避免和內建的 item() 撞名
      const row = {
        status: g('status'), trade_type: g('trade_type'), buyer: g('buyer'), group_name: g('group_name'),
        agent: g('agent'), agent_url: g('agent_url'), item: g('item'),
        amount: g('amount') === '' ? null : Number(g('amount')), amount_note: g('amount_note'),
        pay_date: g('pay_date') || null, paid: f.elements.paid.checked, delivery_date: g('delivery_date') || null, delivery_month: g('delivery_month'), note: g('note')
      };
      row.item_images = await itemsF.getUrls();
      row.shot_images = await shotsF.getUrls();
      row.screenshot = row.shot_images[0] || '';   // 舊欄位保留第一張，讓舊版也看得到
      const what = `${a.name}／${row.item || '未填品項'}`;
      if (p) {
        const patch = diffPatch(p, row);   // 只傳有改的欄位
        if (!Object.keys(patch).length) { toast('沒有修改'); return; }
        await act(`修改購買紀錄：${what}`, () => db.update('purchases', p.id, patch));
        const keep = new Set([...row.item_images, ...row.shot_images]);
        queueImageDelete(imagesOfPurchase(p).filter(u => !keep.has(u)));   // 拿掉的圖（活動商品圖還在用的不會刪）
        state.flashId = p.id;
      }
      else {
        const created = await act(`${template ? '複製' : '新增'}購買紀錄：${what}`, () => db.insert('purchases', { ...row, activity_id: a.id }));
        state.flashId = created?.id;
      }
      toast('已儲存');
    },
    onDelete: p ? async () => { await act(`刪除購買紀錄：${a.name}／${p.item || '未填品項'}`, () => db.remove('purchases', p.id)); queueImageDelete(imagesOfPurchase(p)); } : null
  });
}

function reminderForm(rem, activityId) {
  const a = byId('activities', activityId);
  openModal({
    title: rem ? '修改提醒' : '新增提醒',
    body: `<label>提醒內容<input name="title" value="${esc(rem?.title || '')}" placeholder="例如：面交－代購者A" required></label>
           <label>日期<input name="remind_date" type="date" value="${rem?.remind_date || ''}" required></label>
           <p class="muted small">提醒會顯示在這個活動、遊戲頁和主頁的最上面。</p>`,
    onSave: async f => {
      const title = f.elements.title.value.trim(), remind_date = f.elements.remind_date.value;
      if (!title || !remind_date) { toast('請填寫內容和日期', true); return false; }
      if (rem) await act(`修改提醒：${a.name}／${title}`, () => db.update('reminders', rem.id, { title, remind_date }));
      else await act(`新增提醒：${a.name}／${title}`, () => db.insert('reminders', { title, remind_date, activity_id: a.id }));
      toast('已儲存');
    },
    onDelete: rem ? () => act(`刪除提醒：${a.name}／${rem.title}`, () => db.remove('reminders', rem.id)) : null
  });
}

function memberForm(m) {
  openModal({
    title: m ? '修改成員名字' : '新增成員',
    body: `${m ? `<p>編號：<b>${esc(m.code)}</b></p>` : '<label>使用者編號（登入用）<input name="code" inputmode="numeric" placeholder="例如：004" required></label>'}
           <label>名字<input name="title" value="${esc(m?.name || '')}" placeholder="例如：小明" required></label>`,
    onSave: async f => {
      const name = f.elements.title.value.trim();
      if (!name) { toast('請填寫名字', true); return false; }
      if (m) {
        const old = m.name;
        await act(`成員改名：${m.code} ${old} → ${name}`, async () => {
          await db.update('members', m.id, { name });
          // 舊紀錄的「購買者」也一起改成新名字
          await Promise.all(state.data.purchases.filter(p => p.buyer === old).map(p => db.update('purchases', p.id, { buyer: name })));
        });
      } else {
        const code = f.elements.code.value.trim();
        if (!code) { toast('請填寫編號', true); return false; }
        if (state.data.members.some(x => x.code === code)) { toast('這個編號已經有人用了', true); return false; }
        await act(`新增成員：${code} ${name}`, () => db.insert('members', { code, name }));
      }
      toast('已儲存');
    }
  });
}

/* ---------------- 按鈕動作 ---------------- */
const H = {
  open: t => { location.hash = `#/${t.dataset.kind}/${t.dataset.id}`; },
  goAct: t => { location.hash = `#/activity/${t.dataset.aid}`; },
  addGame: () => itemForm('game', null),
  addActivity: () => itemForm('activity', null, Number(parseRoute().arg)),
  editItem: t => itemForm(t.dataset.kind, byId(TABLE[t.dataset.kind], +t.dataset.id)),

  async toggleEdit() {
    if (state.editMode && state.pageDirty && !(await confirmBox('還沒儲存，確定要離開編輯模式嗎？', '不儲存', '繼續編輯'))) return;
    // 取消編輯：剛上傳但沒儲存的圖片要刪掉
    if (state.editMode && state.draft) {
      const a = byId('activities', state.draft.id);
      const old = new Set([...(a?.product_images || []), ...(a?.wanted_images || [])]);
      const added = [...(state.draft.product_images || []), ...(state.draft.wanted_images || [])].filter(u => !old.has(u));
      if (added.length) { queueImageDelete(added); processImageDeletes(); }
    }
    state.editMode = !state.editMode; state.pageDirty = false; state.draft = null;
    render();
  },

  async move(t) {
    const kind = t.dataset.kind, table = TABLE[kind], it = byId(table, +t.dataset.id), dir = +t.dataset.dir;
    const list = kind === 'activity' ? gameActs(it.game_id) : [...state.data[table]].sort(bySort);
    const i = list.indexOf(it), j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    await act(`調整順序：${it.name}`, () => Promise.all(list.map((r, k) => r.sort === k ? null : db.update(table, r.id, { sort: k }))));
    reload();
  },

  async delItem(t) {
    const kind = t.dataset.kind, it = byId(TABLE[kind], +t.dataset.id);
    const extra = kind === 'game' ? '底下所有活動和購買紀錄也會一起刪除。' : '這個活動的所有購買紀錄也會一起刪除。';
    if (!(await confirmBox(`確定要刪除「${it.name}」嗎？${extra}`, '刪除', '取消', true))) return;
    const imgs = kind === 'game' ? imagesOfGame(it) : imagesOfActivity(it);
    await act(`刪除${LABEL[kind]}：${it.name}`, () => db.remove(TABLE[kind], it.id));
    queueImageDelete(imgs);
    toast('已刪除'); reload();
  },

  async saveAct() {
    const d = state.draft;
    if (!d.name.trim()) return toast('活動名稱不能空白', true);
    const a = byId('activities', d.id), row = {};
    ['name', 'seller_type', 'version', 'preorder', 'product_url', 'product_images', 'wanted_images'].forEach(k => { row[k] = d[k]; });
    row.name = d.name.trim();
    const patch = diffPatch(a, row);   // 只傳有改的欄位
    if (Object.keys(patch).length) await act(`修改活動資料：${row.name}`, () => db.update('activities', d.id, patch));
    // 移除掉的圖片：雲端檔案也刪掉
    const keep = new Set([...(row.product_images || []), ...(row.wanted_images || [])]);
    queueImageDelete([...(a.product_images || []), ...(a.wanted_images || [])].filter(u => !keep.has(u)));
    state.pageDirty = false; state.editMode = false; state.draft = null;
    toast('已儲存'); reload();
  },

  rmImg(t) {
    const f = t.dataset.field;
    state.draft[f] = state.draft[f].filter((_, i) => i !== +t.dataset.i);
    state.pageDirty = true; render();
  },

  addRem: () => reminderForm(null, Number(parseRoute().arg)),
  remClick(t) {
    if (parseRoute().name !== 'activity') { location.hash = `#/activity/${t.dataset.aid}`; return; }
    if (t.dataset.rid) reminderForm(byId('reminders', +t.dataset.rid), +t.dataset.aid);
    else document.getElementById('purchases')?.scrollIntoView({ behavior: 'smooth' });
  },

  addPurchase: () => purchaseForm(null, Number(parseRoute().arg)),
  async togglePaid(t) {
    const p = byId('purchases', +t.dataset.id), a = byId('activities', p.activity_id);
    const v = !p.paid;
    try { await quickUpdate('purchases', p.id, { paid: v }, `${v ? '標記已付款' : '取消已付款'}：${a?.name}／${p.item || '未填品項'}`); } catch (e) {}
    isVenue() ? render() : reload();
  },
  manualUpdate: () => manualUpdate(),
  retrySync: () => syncFromServer().then(ok => { if (ok) render(); }),
  venueOn: () => openVenueDialog(),
  async venueOff() { await setVenue(false); },
  async importExcel() {
    try { await loadScript('excel.js?v=11'); openImport(); } catch (e) { toast(e.message, true); }
  },
  async exportExcel() {
    try { await loadScript('excel.js?v=11'); await exportAll(); } catch (e) { toast('匯出失敗：' + e.message, true); return; }
    if (isVenue()) return;
    state.backupDismissed = true;
    try { await setSetting('last_backup', todayStr(), '下載 Excel 備份'); } catch (e) {}
    reload();
  },
  dismissBackup() { state.backupDismissed = true; render(); },
  async loadCloudBackups(t) {
    t.disabled = true; t.textContent = '讀取中…';
    try { state.cloudBackups = await db.listCols('backups', 'id, created_at'); } catch (e) { state.cloudBackups = []; toast('讀不到雲端備份：' + e.message, true); }
    renderSettings();
  },
  async dlCloudBackup(t) {
    try {
      toast('下載中…');
      const row = await db.get('backups', +t.dataset.id);
      await loadScript('excel.js?v=11'); await exportAll(row.data, row.created_at.slice(0, 10).replace(/-/g, ''));
    } catch (e) { toast('下載失敗：' + e.message, true); }
  },
  expRow(t) {
    const id = +t.dataset.id, tr = t.closest('tr');
    state.openRows.has(id) ? state.openRows.delete(id) : state.openRows.add(id);
    tr.classList.toggle('open', state.openRows.has(id)); t.textContent = state.openRows.has(id) ? '▼' : '▶';
  },
  allFilter(t) { state.allFilter = t.dataset.f; render(); },
  openMenu: () => openMenu(),
  moneyTab(t) { state.moneyTab = t.dataset.tab; render(); },
  moneyPerson(t) { const v = t.dataset.p; state.moneyPerson = v === 'none' ? null : +v; if (state.moneyTab === 'unpaid') state.moneyTab = 'all'; render(); },
  managePeople: () => peopleForm(),
  ledgerAdd: t => ledgerForm(null, t.dataset.sign === '+' ? 1 : -1),
  ledgerEdit: t => ledgerForm(byId('ledger', +t.dataset.id)),
  async ledgerPay(t) { await payPurchases([byId('purchases', +t.dataset.pid)]); },
  async ledgerPayAct(t) { await payPurchases(unpaidPurchases().filter(p => p.activity_id === +t.dataset.aid)); },
  async cleanImages(t) {
    t.disabled = true; t.textContent = '檢查中…';
    try {
      const list = await findUnusedImages();
      if (!list.length) { toast('沒有需要清理的圖片'); return; }
      const mb = (list.reduce((s, f) => s + f.size, 0) / 1048576).toFixed(1);
      if (!(await confirmBox(`找到 ${list.length} 個沒用到的圖片檔（約 ${mb} MB），要刪除嗎？刪除後無法復原。`, '刪除', '取消', true))) return;
      await db.removeFiles(list.map(f => f.path));
      await writeLog(`清理沒用到的圖片：${list.length} 個（約 ${mb} MB）`);
      toast(`已刪除 ${list.length} 個圖片檔`);
    } catch (e) { toast('清理失敗：' + e.message, true); }
    finally { if (t.isConnected) { t.disabled = false; t.textContent = '清理沒用到的圖片'; } }
  },
  editPurchase: t => { const p = byId('purchases', +t.dataset.id); purchaseForm(p, p.activity_id); },
  copyPurchase: t => {
    const p = byId('purchases', +t.dataset.id);
    purchaseForm(null, p.activity_id, p);
    // 游標直接放在「品項」，方便改
    setTimeout(() => { const i = document.querySelector('.modal input[name=item]'); if (i) { i.focus(); i.select(); } }, 80);
  },
  toggleFilter() { state.showFilter = !state.showFilter; render(); },
  toggleHideDone() { store.set('ctd_hidedone', !store.get('ctd_hidedone', false)); render(); },
  foldWanted() { store.set('ctd_fold_wanted', !store.get('ctd_fold_wanted', false)); render(); },
  async setDone(t) {
    const a = byId('activities', Number(parseRoute().arg)), v = t.dataset.v;
    const label = { done: '標記為已完成', open: '改回進行中', auto: '改回自動判斷完成' }[v];
    try { await act(`${label}：${a.name}`, () => db.update('activities', a.id, { done_mode: v })); toast(label === '改回自動判斷完成' ? '已改回自動判斷' : `已${label}`); } catch (e) {}
    reload();
  },
  toggleTableEdit() { state.tableEdit = !state.tableEdit; render(); },
  gameTab(t) {
    const gid = Number(parseRoute().arg), m = store.get('ctd_tab', {});
    m[gid] = t.dataset.tab; store.set('ctd_tab', m);
    state.editMode = false; render();
  },
  guideCat(t) {
    const gid = Number(parseRoute().arg), m = store.get('ctd_gcat', {});
    m[gid] = +t.dataset.id; store.set('ctd_gcat', m);
    state.guideQ = ''; render();
  },
  toggleGuide(t) {
    const id = +t.dataset.id;
    state.openGuides.has(id) ? state.openGuides.delete(id) : state.openGuides.add(id);
    render();
  },
  addGuide: () => guideForm(null, Number(parseRoute().arg)),
  editGuide: t => { const x = byId('guides', +t.dataset.id); guideForm(x, x.game_id); },
  addCat: () => catForm(null, Number(parseRoute().arg)),
  editCat: t => catForm(byId('guide_categories', +t.dataset.id), Number(parseRoute().arg)),
  goGuide(t) {
    const gid = +t.dataset.gid, m = store.get('ctd_tab', {});
    m[gid] = 'guides'; store.set('ctd_tab', m);
    state.guideQ = t.dataset.q || ''; state.keepGuideQ = true;
    location.hash = `#/game/${gid}`;
  },
  clearFilter() { state.filter = { status: '', trade_type: '', buyer: '' }; render(); },
  amt(t) {
    const open = t.classList.contains('open');
    document.querySelectorAll('.amt.open').forEach(x => x.classList.remove('open'));
    if (!open) t.classList.add('open');
  },

  addGroup() {
    const a = byId('activities', Number(parseRoute().arg));
    openModal({
      title: '新增群組',
      body: `<label>群組名稱<input name="title" placeholder="例如：第一批、12 月交貨" required></label>
             <p class="muted small">新增後，在購買紀錄裡選擇群組，排列方式選「手動群組」就會排在一起。</p>`,
      onSave: async f => {
        const name = f.elements.title.value.trim();
        if (!name) { toast('請填寫群組名稱', true); return false; }
        const gl = a.group_list || [];
        if (gl.includes(name)) { toast('已經有這個群組了', true); return false; }
        await act(`新增群組：${a.name}／${name}`, () => db.update('activities', a.id, { group_list: [...gl, name] }));
        state.sortMode = 'group'; store.set('ctd_sort2', 'group');
        toast('已新增群組');
      }
    });
  },
  async delGroup(t) {
    const a = byId('activities', Number(parseRoute().arg)), name = t.dataset.name;
    if (!(await confirmBox(`確定要刪除群組「${name}」嗎？裡面的紀錄不會被刪除，只會變成「未分組」。`, '刪除群組', '取消', true))) return;
    await act(`刪除群組：${a.name}／${name}`, async () => {
      await db.update('activities', a.id, { group_list: (a.group_list || []).filter(g => g !== name) });
      await Promise.all(state.data.purchases.filter(p => p.activity_id === a.id && p.group_name === name).map(p => db.update('purchases', p.id, { group_name: '' })));
    });
    reload();
  },

  logout() { store.del('ctd_user'); me = null; location.hash = '#/'; renderLogin(); },
  async resetDemo() {
    if (!(await confirmBox('確定要清除所有試用資料，恢復成範例嗎？', '清除', '取消', true))) return;
    store.del('ctd_demo_v1'); store.del('ctd_user'); location.hash = '#/'; location.reload();
  },
  addMember: () => memberForm(null),
  editMember: t => memberForm(byId('members', +t.dataset.id)),
  async delMember(t) {
    const m = byId('members', +t.dataset.id);
    if (state.data.members.length <= 1) return toast('至少要保留一位成員', true);
    const self = m.code === me.code;
    if (!(await confirmBox(`確定要刪除成員「${m.code} ${m.name}」嗎？${self ? '這是你自己，刪除後會被登出。' : '他之後就不能登入了。'}`, '刪除', '取消', true))) return;
    await act(`刪除成員：${m.code} ${m.name}`, () => db.remove('members', m.id));
    if (self) return H.logout();
    reload();
  }
};

// 下拉選單變更
const C = {
  async status(el) {
    const p = byId('purchases', +el.dataset.id), a = byId('activities', p.activity_id);
    el.className = `status s-${STATUS_COLORS[el.value]}`;
    try { await quickUpdate('purchases', p.id, { status: el.value }, `狀態改為「${el.value}」：${a?.name}／${p.item || '未填品項'}`); } catch (e) {}
    isVenue() ? render() : reload();
  },
  async reminderDays(el) {
    const n = Number(el.value);
    try { await setSetting('reminder_days', n, `提醒設定：提醒列顯示${n ? ` ${n} 天內` : '全部'}`); toast('已儲存'); } catch (e) {}
    reload();
  },
  sortMode(el) { state.sortMode = el.value; store.set('ctd_sort2', el.value); render(); },
  async backupUser(el) {
    try { await setSetting('backup_user', el.value, `備份提醒對象改為 ${el.value}`); toast('已儲存'); } catch (e) {}
    reload();
  },
  filter(el) { state.filter[el.dataset.key] = el.value; render(); }
};

function addImages(input) { addImageFiles(input.dataset.addimg, [...input.files]); }

// 從拖曳或剪貼簿取出圖片檔
function imageFilesFrom(dt) {
  if (!dt) return [];
  let files = [...(dt.files || [])];
  if (!files.length && dt.items) files = [...dt.items].filter(i => i.kind === 'file').map(i => i.getAsFile()).filter(Boolean);
  return files.filter(f => f.type.startsWith('image/'));
}

// 拖曳的不是檔案、而是網頁上的圖片（別的網站、或這個網站裡的圖）：取出圖片網址
function imageUrlFrom(dt) {
  if (!dt) return '';
  let u = (dt.getData('text/uri-list') || '').split(/\r?\n/).find(x => x && !x.startsWith('#')) || '';
  if (!u) { const m = (dt.getData('text/html') || '').match(/<img[^>]+src="([^"]+)"/i); if (m) u = m[1].replace(/&amp;/g, '&'); }
  return u.trim();
}
// 拖進來的東西 → { files: 要上傳的檔案, urls: 雲端上已經有的圖（直接用，不用重新上傳） }
async function dropImages(dt) {
  const files = imageFilesFrom(dt);
  if (files.length) return { files, urls: [] };
  const u = imageUrlFrom(dt);
  if (!u) return { files: [], urls: [] };
  if (storagePath(u)) return { files: [], urls: [u.replace(/_t\.jpg$/, '.jpg')] };   // 縮圖換成原圖
  try {
    const b = await (await fetch(u)).blob();
    if (!b.type.startsWith('image/')) throw new Error();
    return { files: [new File([b], 'image.' + (b.type.split('/')[1] || 'jpg'), { type: b.type })], urls: [] };
  } catch (e) {
    toast('這張圖片無法直接拖進來（網站不允許）。請在圖片上按右鍵「複製圖片」，再點一下要放的區域按 Ctrl+V', true);
    return { files: [], urls: [] };
  }
}
const isDragTypes = dt => [...(dt?.types || [])].some(t => t === 'Files' || t === 'text/uri-list' || t === 'text/html');
let draggingSort = false;   // 正在用拖曳調整順序（不是要加新圖）

async function addImageFiles(field, files) {
  if (!files.length || !state.draft) return;
  files = await cropImages(files);
  if (!files.length) return;
  toast(`上傳中（${files.length} 張）…`);
  try {
    for (const f of files) { const url = await db.upload(f); state.draft[field] = [...(state.draft[field] || []), url]; }
    state.pageDirty = true; render();
    // 停在最後面（「新增圖片」的位置），方便繼續加下一張
    const z = document.querySelector(`[data-sk="${field}"]`); if (z) z.scrollLeft = z.scrollWidth;
    toast('上傳完成，記得按「儲存」');
  } catch (e) { toast('上傳失敗：' + e.message, true); render(); }
}

// 展場模式中不能用的按鈕
const VENUE_BLOCK = new Set(['addGame', 'addActivity', 'editItem', 'delItem', 'move', 'toggleEdit', 'saveAct', 'rmImg', 'addRem',
  'addPurchase', 'setDone', 'editPurchase', 'copyPurchase', 'addGroup', 'delGroup', 'addGuide', 'editGuide', 'addCat', 'editCat', 'addMember', 'editMember', 'delMember', 'resetDemo', 'importExcel', 'cleanImages', 'ledgerAdd', 'ledgerEdit', 'ledgerPay', 'ledgerPayAct', 'managePeople']);

/* ---------------- 事件綁定 ---------------- */
app.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t || !app.contains(t)) return;
  if (t.tagName === 'SELECT') return;
  if (isVenue() && VENUE_BLOCK.has(t.dataset.act)) {
    e.preventDefault();
    return toast('展場模式中只能改「狀態」和「已付款」，其他修改請先關閉展場模式', true);
  }
  if (H[t.dataset.act]) { e.preventDefault(); H[t.dataset.act](t, e); }
});
app.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.change && C[t.dataset.change]) C[t.dataset.change](t);
  else if (t.dataset.addimg) addImages(t);
});
app.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.guideSearch) {   // 攻略搜尋：只更新清單，輸入框不會失去焦點
    state.guideQ = t.value;
    const g = byId('games', +t.dataset.guideSearch), el = document.getElementById('guide-list');
    if (g && el) el.innerHTML = guideListHTML(g);
    document.querySelectorAll('.cat').forEach(c => c.classList.toggle('on', !state.guideQ && +c.dataset.id === currentCat(g.id)));
    return;
  }
  if (!state.draft) return;
  if (t.dataset.draft) { state.draft[t.dataset.draft] = t.value; state.pageDirty = true; }
  else if (t.dataset.pre) {
    const y = $('[data-pre=y]').value, m = $('[data-pre=m]').value;
    state.draft.preorder = y ? (m ? `${y}-${pad(m)}` : y) : '';
    state.pageDirty = true;
  }
});
app.addEventListener('submit', async e => {
  const f = e.target;
  if (f.id === 'login-form') {
    e.preventDefault();
    const code = f.elements.code.value.trim();
    try { state.data.members = await db.list('members'); } catch (err) { return showError(err); }
    const m = state.data.members.find(x => x.code === code);
    if (!m) return renderLogin('找不到這個編號，請向管理的人確認');
    me = m; store.set('ctd_user', code); route();
  } else if (f.classList.contains('search')) {
    e.preventDefault();
    const q = f.elements.q.value.trim();
    if (q) location.hash = '#/search/' + encodeURIComponent(q);
  }
});
document.addEventListener('click', e => {
  const img = e.target.closest('img[data-zoom]');
  if (img) { showLightbox(img.dataset.full || img.src, img.dataset.gal ? img.dataset.gal.split('|') : null); return; }
  if (!e.target.closest('.amt')) document.querySelectorAll('.amt.open').forEach(x => x.classList.remove('open'));
});
// 拖曳圖片：在可放圖片的區域顯示外框
let activeGallery = null;   // 最後點過、或滑鼠停留的圖片區（貼上時放這裡）
document.addEventListener('dragover', e => {
  if (draggingSort || !isDragTypes(e.dataTransfer)) return;
  const isFile = [...e.dataTransfer.types].includes('Files');
  if (!isFile && !e.target.closest?.('.dropzone')) return;   // 網頁圖片只在可以放圖的區域接受
  e.preventDefault();   // 避免瀏覽器直接打開圖片
  document.querySelectorAll('.dropzone.dragover').forEach(z => z.classList.remove('dragover'));
  e.target.closest?.('.dropzone')?.classList.add('dragover');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.querySelectorAll('.dragover').forEach(z => z.classList.remove('dragover')); });
document.addEventListener('drop', async e => {
  if (draggingSort || !isDragTypes(e.dataTransfer)) return;
  const isFile = [...e.dataTransfer.types].includes('Files');
  if (!isFile && !e.target.closest?.('.dropzone')) return;
  e.preventDefault();
  document.querySelectorAll('.dragover').forEach(z => z.classList.remove('dragover'));
  const zone = e.target.closest?.('[data-gallery]');
  if (zone && !state.modalOpen && state.draft) {
    const field = zone.dataset.gallery, r = await dropImages(e.dataTransfer);
    if (r.urls.length) {
      const have = state.draft[field] || [];
      state.draft[field] = [...have, ...r.urls.filter(u => !have.includes(u))];
      state.pageDirty = true; render(); toast('已加入，記得按「儲存」');
    }
    if (r.files.length) addImageFiles(field, r.files);
    else if (!r.urls.length && isFile) toast('只能放圖片檔', true);
  }
});
app.addEventListener('mouseover', e => { const z = e.target.closest('[data-gallery]'); if (z) setActiveGallery(z.dataset.gallery); });
app.addEventListener('pointerdown', e => { const z = e.target.closest('[data-gallery]'); if (z) setActiveGallery(z.dataset.gallery); });
function setActiveGallery(field) {
  activeGallery = field;
  document.querySelectorAll('[data-gallery]').forEach(z => z.classList.toggle('active', z.dataset.gallery === field));
}
// Ctrl+V 貼上圖片
document.addEventListener('paste', e => {
  const files = imageFilesFrom(e.clipboardData);
  if (!files.length) return;          // 貼的是文字就照一般方式處理
  if (state.modalOpen) {
    if (state.modalPasteMany) { e.preventDefault(); state.modalPasteMany(files); toast(`已貼上 ${files.length} 張圖片`); }
    else if (state.modalPaste) { e.preventDefault(); state.modalPaste(files[0]); toast('已貼上圖片'); }
    return;
  }
  if (state.editMode && state.draft) {
    e.preventDefault();
    if (!activeGallery || !document.querySelector(`[data-gallery="${activeGallery}"]`)) return toast('請先點一下要放圖片的區域，再按 Ctrl+V', true);
    addImageFiles(activeGallery, files);
  } else if (parseRoute().name === 'activity') {
    toast('要新增圖片，請先按「編輯頁面」', true);
  }
});

document.addEventListener('keydown', e => {
  const lbx = $('.lightbox');
  if (lbx && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); return lbx._go(e.key === 'ArrowLeft' ? -1 : 1); }
  if (e.key !== 'Escape') return;
  const lb = $('.lightbox'); if (lb) return lb.remove();
  const cr = $('.crop-ov'); if (cr) return cr.querySelector('[data-orig]').click();
  if (modalCloser && !$('.overlay.top')) modalCloser();
});

/* ---------------- 啟動 ---------------- */
(async function init() {
  // 讓網頁可以離線打開（只在正式網址上啟用）
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  try { db = USE_CLOUD ? await makeCloudDB() : makeLocalDB(); }
  catch (e) { return showError(e); }
  route();
})();

/* ---------------- 拖曳排序（編輯模式） ---------------- */
function enableSortables() {
  if (state.editMode) { enableDragSort(); enableGallerySort(); }
  if (state.tableEdit) enablePurchaseSort();
}
// 活動商品／自己要的商品圖片：按住拖曳換順序（按「儲存」才存）
async function enableGallerySort() {
  const els = [...document.querySelectorAll('.hscroll[data-gallery]')].filter(el => !el.dataset.sortReady);
  if (!els.length) return;
  els.forEach(el => { el.dataset.sortReady = '1'; });
  try { await loadScript(LIB.sortable); } catch (e) { return; }
  els.forEach(el => {
    if (!el.isConnected) return;
    window.Sortable.create(el, {
      animation: 150, draggable: '.thumb:not(.add)', filter: '.rm', preventOnFilter: false,
      delay: 300, delayOnTouchOnly: true, ghostClass: 'drag-ghost',
      onStart() { draggingSort = true; },
      onEnd(ev) {
        draggingSort = false;
        if (ev.oldIndex === ev.newIndex || !state.draft) return;
        state.draft[el.dataset.gallery] = [...el.querySelectorAll('.thumb[data-u]')].map(t => t.dataset.u);
        state.pageDirty = true; render();
      }
    });
  });
}
// 購買紀錄：按住 ⠿ 拖曳；只有「按群組」時可以拖到別的群組（等於換群組）
async function enablePurchaseSort() {
  const tbl = document.querySelector('.ptable.editing');
  if (!tbl || tbl.dataset.sortReady || isVenue() || !tbl.querySelector('.drag-h')) return;
  tbl.dataset.sortReady = '1';
  try { await loadScript(LIB.sortable); } catch (e) { return; }
  if (!tbl.isConnected) return;
  const secs = state.pSections || [], mode = state.sortMode, aid = Number(parseRoute().arg);
  tbl.querySelectorAll('tbody.psec').forEach(tb => {
    const s = secs[+tb.dataset.sec]; if (!s) return;
    const cross = mode === 'group' && !s.pinned;
    window.Sortable.create(tb, {
      group: cross ? 'pgroup' : 'psec' + tb.dataset.sec, handle: '.drag-h', draggable: '.prow',
      animation: 150, ghostClass: 'drag-ghost', emptyInsertThreshold: 24,
      async onEnd(ev) {
        if (ev.from === ev.to && ev.oldIndex === ev.newIndex) return;
        const patches = new Map();
        const put = (id, o) => patches.set(id, { ...(patches.get(id) || {}), ...o });
        new Set([ev.from, ev.to]).forEach(body => {
          [...body.querySelectorAll('.prow')].forEach((tr, k) => { const id = +tr.dataset.pid; if (byId('purchases', id)?.sort !== k + 1) put(id, { sort: k + 1 }); });
        });
        const moved = byId('purchases', +ev.item.dataset.pid);
        if (ev.from !== ev.to) {
          const target = secs[+ev.to.dataset.sec];
          put(moved.id, { group_name: target.fallback ? '' : target.key });
        }
        if (!patches.size) return;
        const a = byId('activities', aid);
        const what = ev.from !== ev.to ? `換群組：${a?.name}／${moved?.item || '未填品項'} → ${secs[+ev.to.dataset.sec].title}` : `調整購買紀錄順序：${a?.name}`;
        try { await act(what, () => Promise.all([...patches].map(([id, o]) => db.update('purchases', id, o)))); } catch (e) {}
        reload();
      }
    });
  });
}
async function enableDragSort() {
  const el = document.querySelector('.grid[data-sortkind]');
  if (!el || el.dataset.sortReady) return;
  el.dataset.sortReady = '1';
  try { await loadScript(LIB.sortable); } catch (e) { return; }   // 載不到就只能用 ◀ ▶
  if (!el.isConnected) return;
  const kind = el.dataset.sortkind, table = TABLE[kind];
  window.Sortable.create(el, {
    animation: 150,
    delay: 400, delayOnTouchOnly: true,    // 手機要長按約半秒才會開始拖
    filter: '.card-ctrl', preventOnFilter: false,
    ghostClass: 'drag-ghost', chosenClass: 'drag-chosen',
    async onEnd() {
      const ids = [...el.children].map(c => +c.dataset.sortid);
      const changes = ids.map((id, k) => ({ id, k })).filter(({ id, k }) => (byId(table, id)?.sort ?? -1) !== k);
      if (!changes.length) return;
      const moved = byId(table, ids.find((id, k) => (byId(table, id)?.sort ?? -1) !== k));
      try {
        await act(`調整順序：${moved?.name || ''}`, () => Promise.all(changes.map(({ id, k }) => db.update(table, id, { sort: k }))));
      } catch (e) {}
      reload();
    }
  });
}

/* ---------------- 展場模式：開啟前勾選要下載的活動 ---------------- */
function openVenueDialog() {
  const sel = store.get('ctd_venue_sel', { acts: [], guides: [] });
  const games = [...state.data.games].sort(bySort);
  const pick = games.map(g => {
    const acts = state.data.activities.filter(a => a.game_id === g.id).sort(bySort);
    const gUrls = guideImageUrls(g.id);
    return `<div class="vp-game">
      <label class="check vp-g"><input type="checkbox" data-vgame="${g.id}"> <b>${esc(g.name)}</b></label>
      <div class="vp-items">
        ${acts.map(a => `<label class="check"><input type="checkbox" data-vact="${a.id}" data-g="${g.id}" ${sel.acts.includes(a.id) ? 'checked' : ''}> ${esc(a.name)}
          <small class="muted" data-vcount="a${a.id}">（${imageCount(activityImageUrls(a))} 張）</small></label>`).join('')}
        ${gUrls.length ? `<label class="check"><input type="checkbox" data-vguide="${g.id}" data-g="${g.id}" ${sel.guides.includes(g.id) ? 'checked' : ''}> 📖 遊戲攻略
          <small class="muted" data-vcount="g${g.id}">（${imageCount(gUrls)} 張）</small></label>` : ''}
        ${!acts.length && !gUrls.length ? '<small class="muted">沒有圖片</small>' : ''}
      </div></div>`;
  }).join('');
  openModal({
    title: '開啟展場模式',
    saveText: '下載並開啟',
    wide: true,
    body: `<p>開啟後網頁<b>不會連網路</b>，直接顯示手機裡存好的資料。只能改「狀態」和「已付款」，回到網路好的地方按「手動更新」才會上傳。</p>
      <p><b>勾選要下載圖片的活動</b>（文字資料會全部存好，不用選；已經下載過的不會重複下載）</p>
      <div class="venue-pick">${pick || '<p class="muted">還沒有任何遊戲</p>'}</div>
      <p class="muted small" id="venue-progress"></p>`,
    onMount: f => {
      const syncGame = gid => {
        const items = [...f.querySelectorAll(`[data-g="${gid}"]`)], box = f.querySelector(`[data-vgame="${gid}"]`);
        if (!box) return;
        const n = items.filter(x => x.checked).length;
        box.checked = !!items.length && n === items.length; box.indeterminate = n > 0 && n < items.length;
      };
      f.querySelectorAll('[data-vgame]').forEach(b => { syncGame(b.dataset.vgame); b.addEventListener('change', () => {
        f.querySelectorAll(`[data-g="${b.dataset.vgame}"]`).forEach(x => { x.checked = b.checked; });
      }); });
      f.querySelectorAll('[data-g]').forEach(x => x.addEventListener('change', () => syncGame(x.dataset.g)));
      // 算一下每個活動已經下載幾張
      (async () => {
        for (const a of state.data.activities) {
          const el = f.querySelector(`[data-vcount="a${a.id}"]`); if (!el) continue;
          const urls = activityImageUrls(a), n = imageCount(urls), got = await cachedCount(urls);
          el.textContent = n ? `（已下載 ${got}／${n} 張${got === n ? ' ✓' : ''}）` : '（沒有圖片）';
        }
        for (const g of state.data.games) {
          const el = f.querySelector(`[data-vcount="g${g.id}"]`); if (!el) continue;
          const urls = guideImageUrls(g.id), n = imageCount(urls), got = await cachedCount(urls);
          el.textContent = `（已下載 ${got}／${n} 張${got === n ? ' ✓' : ''}）`;
        }
      })();
    },
    onSave: async f => {
      const acts = [...f.querySelectorAll('[data-vact]:checked')].map(x => +x.dataset.vact);
      const guides = [...f.querySelectorAll('[data-vguide]:checked')].map(x => +x.dataset.vguide);
      store.set('ctd_venue_sel', { acts, guides });
      const prog = f.querySelector('#venue-progress');
      if (!isVenue()) {
        prog.textContent = '先抓最新資料…';
        try { await fetchAll(); } catch (e) { prog.textContent = '抓不到最新資料，會使用手機裡目前的資料'; }
      }
      const urls = [...new Set([
        ...state.data.activities.filter(a => acts.includes(a.id)).flatMap(activityImageUrls),
        ...guides.flatMap(guideImageUrls),
        ...state.data.games.map(g => thumbUrl(g.cover)).filter(u => /^https?:/.test(u || ''))   // 遊戲封面（小圖）一律下載
      ])];
      const r = await preloadImages(urls, (d, n) => { prog.textContent = `下載圖片中… ${d} / ${n}`; });
      if (r.fail) toast(`有 ${r.fail} 張圖片下載失敗，離線時可能看不到`, true);
      await setVenue(true);
    }
  });
}
