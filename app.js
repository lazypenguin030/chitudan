'use strict';
/* =========================================================
   吃土單查詢：主程式
   一般不需要改這個檔案，設定請改 config.js
   ========================================================= */

const CFG = window.APP_CONFIG || {};
const USE_CLOUD = !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY);

const STATUS_COLORS = { '未喊單': 'yellow', '成功': 'green', '失敗': 'red', '已交貨': 'gray' };
const STATUSES = Object.keys(STATUS_COLORS);
const TRADE_TYPES = ['收', '換', '售'];
const SELLERS = ['官方', '代購'];
const VERSIONS = ['台版', '日版'];
const DONE = ['已交貨', '失敗'];            // 這兩種狀態不再提醒
const SORT_MODES = { group: '手動群組', date: '依交貨時間', agent: '依代購商' };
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
const preorderText = p => { if (!p) return '—'; const [y, m] = p.split('-'); return m ? `${y} 年 ${+m} 月` : `${y} 年`; };

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('無法載入 ' + src));
    document.head.appendChild(s);
  });
}

// 上傳前先把圖片縮小、壓縮，節省空間
function compressImage(file, maxSize, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxSize / Math.max(img.width, img.height));
      const w = Math.round(img.width * s), h = Math.round(img.height * s);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('圖片處理失敗')), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('無法讀取這張圖片（請改用 JPG 或 PNG）')); };
    img.src = url;
  });
}
const blobToDataURL = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });

/* ---------------- 資料存取：試用模式（存在瀏覽器） ---------------- */
function makeLocalDB() {
  const KEY = 'ctd_demo_v1';
  let data = store.get(KEY);
  if (!data) { data = seedDemo(); store.set(KEY, data); }
  if (!data.app_settings) data.app_settings = [];   // 舊版試用資料補上設定表
  const save = () => { if (!store.set(KEY, data)) throw new Error('瀏覽器空間不足（試用模式只能放少量圖片）'); };
  const children = { games: [['activities', 'game_id']], activities: [['reminders', 'activity_id'], ['purchases', 'activity_id']] };
  const cascade = (table, id) => (children[table] || []).forEach(([t, col]) => {
    data[t].filter(r => r[col] === id).forEach(r => cascade(t, r.id));
    data[t] = data[t].filter(r => r[col] !== id);
  });
  return {
    async list(table) { return data[table].map(r => JSON.parse(JSON.stringify(r))); },
    async insert(table, row) {
      const r = { id: ++data.seq, created_at: new Date().toISOString(), ...row };
      data[table].push(r);
      if (table === 'logs' && data.logs.length > 300) data.logs.shift();
      save(); return { ...r };
    },
    async update(table, id, patch) { const r = data[table].find(x => x.id === id); if (r) Object.assign(r, patch); save(); return { ...r }; },
    async remove(table, id) { cascade(table, id); data[table] = data[table].filter(x => x.id !== id); save(); },
    async upload(file) { return blobToDataURL(await compressImage(file, 800, 0.7)); }
  };
}

/* ---------------- 資料存取：雲端模式（Supabase） ---------------- */
async function makeCloudDB() {
  await loadScript('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2');
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
  const chk = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  return {
    async list(table) {
      let q = sb.from(table).select('*');
      if (table === 'logs') q = q.order('created_at', { ascending: false }).limit(300);
      return chk(await q);
    },
    async insert(table, row) { return chk(await sb.from(table).insert(row).select().single()); },
    async update(table, id, patch) { return chk(await sb.from(table).update(patch).eq('id', id).select().single()); },
    async remove(table, id) { chk(await sb.from(table).delete().eq('id', id)); },
    async upload(file) {
      const blob = await compressImage(file, 1280, 0.8);
      const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      chk(await sb.storage.from('images').upload(path, blob, { contentType: 'image/jpeg' }));
      return sb.storage.from('images').getPublicUrl(path).data.publicUrl;
    }
  };
}

/* ---------------- 試用模式的範例資料 ---------------- */
function seedDemo() {
  const dd = n => { const x = new Date(); x.setDate(x.getDate() + n); return ymd(x); };
  const P = (o) => ({ status: '未喊單', trade_type: '收', buyer: '', agent: '', agent_url: '', item: '', amount: null, amount_note: '',
    pay_date: null, paid: false, delivery_date: null, screenshot: '', group_name: '', note: '', ...o });
  const A = (o) => ({ cover: '', seller_type: '', version: '', preorder: '', product_url: '', product_images: [], wanted_images: [], group_list: [], ...o });
  return {
    seq: 50,
    members: [{ id: 1, code: '001', name: '我' }, { id: 2, code: '002', name: '朋友A' }, { id: 3, code: '003', name: '朋友B' }],
    games: [{ id: 4, name: '範例遊戲A', cover: '', sort: 0 }, { id: 5, name: '範例遊戲B', cover: '', sort: 1 }],
    activities: [
      A({ id: 6, game_id: 4, name: '週年紀念周邊', seller_type: '代購', version: '日版', preorder: dd(-20).slice(0, 7), group_list: ['第一批', '第二批'], sort: 0 }),
      A({ id: 7, game_id: 4, name: '聯名咖啡廳', seller_type: '官方', version: '台版', preorder: dd(0).slice(0, 7), sort: 1 })
    ],
    reminders: [{ id: 8, activity_id: 6, title: '面交－代購者A', remind_date: dd(5) }],
    purchases: [
      P({ id: 9, activity_id: 6, status: '成功', buyer: '我', agent: '代購者A', item: '壓克力立牌', amount: 850, amount_note: '原價 700 元／國際運費 150 元', pay_date: dd(-3), paid: true, delivery_date: dd(12), group_name: '第一批' }),
      P({ id: 10, activity_id: 6, buyer: '朋友A', item: '徽章 2 個', amount: 300, pay_date: dd(2), delivery_date: dd(20), note: '還在考慮要不要買' }),
      P({ id: 11, activity_id: 6, status: '成功', trade_type: '換', buyer: '朋友B', agent: '代購者B', item: '明信片', amount: 120, delivery_date: dd(3), group_name: '第二批' }),
      P({ id: 12, activity_id: 7, status: '失敗', buyer: '我', agent: '代購者A', item: '杯墊', amount: 200 })
    ],
    app_settings: [],
    logs: []
  };
}

/* ---------------- 程式狀態 ---------------- */
const state = {
  data: { members: [], games: [], activities: [], reminders: [], purchases: [], app_settings: [] },
  editMode: false,
  draft: null,        // 活動頁「編輯中」的暫存資料
  pageDirty: false,   // 頁面有沒有未儲存的修改
  modalDirty: false,  // 彈出視窗有沒有未儲存的修改
  modalOpen: false,
  modalPaste: null,   // 彈出視窗裡可貼上圖片的欄位
  flashId: null,      // 剛儲存的購買紀錄（畫面上閃一下）
  filter: { status: '', trade_type: '', buyer: '' },
  showFilter: false,
  sortMode: store.get('ctd_sort', 'group')
};
const isDirty = () => state.pageDirty || state.modalDirty;
let db = null, me = null, modalCloser = null;
const app = document.getElementById('app');

async function refresh() {
  const names = ['members', 'games', 'activities', 'reminders', 'purchases'];
  const rows = await Promise.all(names.map(t => db.list(t)));
  names.forEach((t, i) => { state.data[t] = rows[i] || []; });
  try { state.data.app_settings = await db.list('app_settings'); } catch (e) { state.data.app_settings = []; }
}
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

// 每次修改資料都經過這裡：成功就寫一筆「修改紀錄」
async function act(desc, fn) {
  try {
    const r = await fn();
    try { await db.insert('logs', { who: `${me.code} ${me.name}`, action: desc }); } catch (e) { /* 紀錄失敗不影響主要動作 */ }
    return r;
  } catch (e) { toast('失敗：' + e.message, true); throw e; }
}

/* ---------------- 換頁 ---------------- */
function parseRoute() {
  const parts = (location.hash.slice(1) || '/').split('/').filter(Boolean);
  return { name: parts[0] || 'home', arg: decodeURIComponent(parts[1] || '') };
}

async function route(silent) {
  if (!me) {
    const code = store.get('ctd_user');
    if (!code) return renderLogin();
    me = { code, name: '' };
  }
  try { await refresh(); } catch (e) { return showError(e); }
  const m = state.data.members.find(x => x.code === me.code);
  if (!m) { me = null; store.del('ctd_user'); return renderLogin('找不到這個編號，可能已被刪除'); }
  me = m;
  await render();
}

// 重新畫面時，保留原本捲動的位置（整頁上下、圖片區和表格的左右）
function render() {
  const y = window.scrollY, xs = {};
  document.querySelectorAll('[data-sk]').forEach(el => { xs[el.dataset.sk] = el.scrollLeft; });
  const r = renderPage();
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
  state.filter = { status: '', trade_type: '', buyer: '' }; state.showFilter = false;
  await route();
  window.scrollTo(0, 0);
});
// 直接關分頁或重新整理時，由瀏覽器跳出內建提示（文字無法自訂）
window.addEventListener('beforeunload', e => { if (isDirty()) { e.preventDefault(); e.returnValue = ''; } });

// 自動更新：回到這個分頁時、以及每 60 秒，抓一次最新資料
const canAutoRefresh = () => me && !document.hidden && !state.modalOpen && !isDirty() && !state.editMode;
document.addEventListener('visibilitychange', () => { if (canAutoRefresh()) route(true); });
setInterval(() => { if (canAutoRefresh()) route(true); }, 60000);

/* ---------------- 共用畫面元件 ---------------- */
function topbar(crumbs, buttons = '') {
  return `<header class="topbar">
    <div class="brand-row">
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
  ${USE_CLOUD ? '' : '<div class="demo-banner">試用模式：資料只存在這個瀏覽器，不會和朋友同步。設定方法請看「使用說明.md」。</div>'}`;
}
const addBtn = (text, actName) => `<button class="btn" data-act="${actName}">${text} ＋</button>`;
const editBtn = () => `<button class="btn ${state.editMode ? 'on' : ''}" data-act="toggleEdit">編輯頁面 ✎</button>`;
const empty = msg => `<div class="empty">${msg}</div>`;
const editHint = () => state.editMode
  ? `<div class="edit-hint">編輯模式：用 ◀ ▶ 調整順序，也可以修改或刪除。<button class="btn small" data-act="toggleEdit">完成</button></div>` : '';

function hue(str) { let h = 2166136261; for (const ch of String(str)) h = Math.imul(h ^ ch.codePointAt(0), 16777619) >>> 0; return h % 360; }
function cover(it) {
  return `<div class="cover">${it.cover ? `<img src="${esc(it.cover)}" alt="${esc(it.name)}" loading="lazy">`
    : `<div class="ph" style="background:hsl(${hue(it.name)},45%,62%)">${esc([...String(it.name || '?')][0])}</div>`}</div>`;
}

function grid(items, kind) {
  return `<div class="grid">${items.map((it, i) => `
    <div class="card" ${state.editMode ? '' : `data-act="open" data-kind="${kind}" data-id="${it.id}"`}>
      <div class="card-title">${esc(it.name)}</div>
      ${cover(it)}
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
  const add = (p, date, kind) => {
    const agent = (p.agent || '').trim();
    const key = `${p.activity_id}|${date}|${agent}`;
    if (!groups.has(key)) groups.set(key, { date, activity_id: p.activity_id, agent, kinds: new Set(), items: new Map() });
    const g = groups.get(key);
    g.kinds.add(kind);
    if (!g.items.has(p.id)) g.items.set(p.id, { name: p.item || '未填品項', kinds: [] });
    g.items.get(p.id).kinds.push(kind);
  };
  state.data.purchases.forEach(p => {
    if (!set.has(p.activity_id) || DONE.includes(p.status)) return;
    if (p.pay_date && !p.paid) add(p, p.pay_date, '付款');
    if (p.delivery_date) add(p, p.delivery_date, '交貨');
  });
  groups.forEach(g => {
    const items = [...g.items.values()];
    const kind = g.kinds.size > 1 ? '付款＋交貨' : [...g.kinds][0];
    const text = items.length === 1 ? items[0].name : `${items[0].name} 等 ${items.length} 項`;
    const detail = items.map(i => g.kinds.size > 1 ? `${i.name}（${i.kinds.join('、')}）` : i.name).join('、');   // 同時有付款和交貨才標註
    out.push({ date: g.date, kind, text, agent: g.agent, activity_id: g.activity_id, detail, count: items.length });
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
    <b>${fmtDate(r.date)}</b><span class="k k-${KIND_CLASS[r.kind]}">${r.kind}</span>${esc(r.text)}
    ${r.agent ? `<small>· ${esc(r.agent)}</small>` : ''}${showAct && a ? `<small>· ${esc(a.name)}</small>` : ''}<small class="when">${whenText(d)}</small></button>`;
}

/* ---------------- 主頁 ---------------- */
function renderHome() {
  const games = [...state.data.games].sort(bySort);
  app.innerHTML = topbar([{ text: '主頁' }], addBtn('新增遊戲', 'addGame') + editBtn()) + `
    <main class="page">
      ${reminderBar(collectReminders(state.data.activities.map(a => a.id)), {})}
      ${editHint()}
      ${games.length ? grid(games, 'game') : empty('還沒有遊戲，按右上角「新增遊戲」開始吧！')}
    </main>`;
}

/* ---------------- 遊戲頁（活動列表） ---------------- */
function renderGame(id) {
  const g = byId('games', id); if (!g) return notFound();
  const acts = state.data.activities.filter(a => a.game_id === id).sort(bySort);
  app.innerHTML = topbar([{ text: g.name }], addBtn('新增活動', 'addActivity') + editBtn()) + `
    <main class="page">
      ${reminderBar(collectReminders(acts.map(a => a.id)), {})}
      ${editHint()}
      ${acts.length ? grid(acts, 'activity') : empty('還沒有活動，按右上角「新增活動」開始吧！')}
    </main>`;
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
      <div class="block-head"><h3>自己要的商品圖片</h3></div>
      ${gallery('wanted_images', d.wanted_images || [], E)}
    </section>

    ${purchaseSection(a)}
  </main>
  ${E ? `<div class="savebar"><span>編輯中</span><button class="btn small" data-act="toggleEdit">取消</button><button class="btn small primary" data-act="saveAct">儲存</button></div>` : ''}`;
}

function gallery(field, urls, E) {
  return `<div class="hscroll ${E ? 'dropzone' : ''}" data-sk="${field}" ${E ? `data-gallery="${field}"` : ''}>
    ${urls.map((u, i) => `<div class="thumb"><img src="${esc(u)}" data-zoom alt="商品圖片" loading="lazy">
      ${E ? `<button class="rm" data-act="rmImg" data-field="${field}" data-i="${i}" aria-label="移除">×</button>` : ''}</div>`).join('')}
    ${E ? `<label class="thumb add">＋ 新增圖片<small>可拖曳圖片進來<br>或點一下這區後按 Ctrl+V 貼上</small><input type="file" accept="image/*" multiple hidden data-addimg="${field}"></label>` : ''}
    ${!urls.length && !E ? '<p class="muted">還沒有圖片，按「編輯頁面」新增</p>' : ''}
  </div>`;
}

function purchaseSection(a) {
  const all = state.data.purchases.filter(p => p.activity_id === a.id);
  const f = state.filter;
  const hasFilter = f.status || f.trade_type || f.buyer;
  const list = all.filter(p => (!f.status || p.status === f.status) && (!f.trade_type || p.trade_type === f.trade_type) && (!f.buyer || p.buyer === f.buyer));
  const sections = buildSections(list, state.sortMode, a);
  const opt = (arr, val, first) => `<option value="">${first}</option>` + arr.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('');
  const buyers = [...new Set([...state.data.members.map(m => m.name), ...all.map(p => p.buyer).filter(Boolean)])];

  return `<section class="block" id="purchases">
    <div class="block-head">
      <h3>購買詳情 <small class="muted">${hasFilter ? `${list.length}／` : ''}${all.length} 筆</small></h3>
      <div class="ptools">
        <button class="btn small ${state.showFilter || hasFilter ? 'on' : ''}" data-act="toggleFilter">篩選 ▾</button>
        <label class="btn small selwrap">排列方式
          <select data-change="sortMode">${Object.entries(SORT_MODES).map(([k, v]) => `<option value="${k}" ${k === state.sortMode ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <button class="btn small" data-act="addGroup">新增群組 ＋</button>
        <button class="btn small primary" data-act="addPurchase">＋ 新增紀錄</button>
      </div>
    </div>
    ${state.showFilter ? `<div class="filter-panel">
      <label>狀態 <select data-change="filter" data-key="status">${opt(STATUSES, f.status, '全部')}</select></label>
      <label>類型 <select data-change="filter" data-key="trade_type">${opt(TRADE_TYPES, f.trade_type, '全部')}</select></label>
      <label>購買者 <select data-change="filter" data-key="buyer">${opt(buyers, f.buyer, '全部')}</select></label>
      ${hasFilter ? '<button class="btn small" data-act="clearFilter">清除篩選</button>' : ''}
    </div>` : ''}
    ${!all.length ? empty('還沒有購買紀錄，按「新增紀錄」開始吧！') : !list.length ? empty('沒有符合篩選條件的紀錄') : `
    <div class="table-wrap" data-sk="ptable"><table class="ptable">
      <thead><tr><th>狀態</th><th>類型</th><th>購買者</th><th>代購商</th><th>品項</th><th>總金額</th><th>付款時間</th><th>預計交貨</th><th>原貼文截圖</th><th>備註</th><th></th></tr></thead>
      <tbody>${sections.map(s => (s.title ? `<tr class="group-row ${s.pinned ? 'pinned' : ''}"><td colspan="11">${s.pinned ? '📌 ' : ''}${esc(s.title)} <small>${s.rows.length} 筆</small>
        ${s.deletable ? `<button class="linkbtn" data-act="delGroup" data-name="${esc(s.title)}">刪除群組</button>` : ''}</td></tr>` : '') + s.rows.map(rowHTML).join('')).join('')}
      </tbody></table></div>`}
  </section>`;
}

// 排列規則：沒填代購商的永遠在最上面，下面才依群組／交貨時間／代購商分類
function buildSections(list, mode, a) {
  const byDate = (x, y) => (x.delivery_date || '9999').localeCompare(y.delivery_date || '9999') || x.id - y.id;
  const out = [];
  const noAgent = list.filter(p => !(p.agent || '').trim()).sort(byDate);
  if (noAgent.length) out.push({ title: '未填代購商', rows: noAgent, pinned: true });
  const rest = list.filter(p => (p.agent || '').trim());
  const groups = new Map();
  const add = (k, p) => { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); };
  let order, fallback = null;
  if (mode === 'date') {
    fallback = '未填交貨時間';
    rest.forEach(p => add(p.delivery_date ? p.delivery_date.slice(0, 7) : fallback, p));
    order = [...groups.keys()].filter(k => k !== fallback).sort();
  } else if (mode === 'agent') {
    rest.forEach(p => add(p.agent.trim(), p));
    order = [...groups.keys()].sort((x, y) => x.localeCompare(y, 'zh-Hant'));
  } else {
    fallback = '未分組';
    const gs = a.group_list || [];
    rest.forEach(p => add(gs.includes(p.group_name) ? p.group_name : fallback, p));
    order = gs.filter(k => groups.has(k));
  }
  if (fallback && groups.has(fallback)) order.push(fallback);
  const onlyFallback = order.length === 1 && order[0] === fallback && !noAgent.length;
  order.forEach(k => {
    let title = k;
    if (mode === 'date' && k !== fallback) { const [y, m] = k.split('-'); title = `${y} 年 ${+m} 月交貨`; }
    out.push({ title: onlyFallback ? null : title, rows: groups.get(k).sort(byDate), deletable: mode === 'group' && k !== fallback });
  });
  return out;
}

function rowHTML(p) {
  const c = STATUS_COLORS[p.status] || 'yellow';
  const hasAmt = p.amount !== null && p.amount !== undefined && p.amount !== '';
  const agent = p.agent ? (p.agent_url ? `<a href="${esc(safeUrl(p.agent_url))}" target="_blank" rel="noopener">${esc(p.agent)} ↗</a>` : esc(p.agent)) : '<span class="muted">—</span>';
  const amt = !hasAmt ? '<span class="muted">—</span>'
    : p.amount_note ? `<span class="amt" data-act="amt" tabindex="0">${money(p.amount)} <i>ⓘ</i><span class="tip">${esc(p.amount_note)}</span></span>` : money(p.amount);
  return `<tr class="prow" data-pid="${p.id}">
    <td data-label="狀態"><select class="status s-${c}" data-change="status" data-id="${p.id}" aria-label="狀態">${STATUSES.map(s => `<option ${s === p.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
    <td data-label="類型">${esc(p.trade_type || '—')}</td>
    <td data-label="購買者">${esc(p.buyer || '—')}</td>
    <td data-label="代購商">${agent}</td>
    <td data-label="品項" class="item">${esc(p.item || '—')}</td>
    <td data-label="總金額">${amt}</td>
    <td data-label="付款時間"><span>${p.pay_date ? fmtDateY(p.pay_date) + (p.paid ? ' <span class="paid">已付</span>' : '') : '—'}</span></td>
    <td data-label="預計交貨">${p.delivery_date ? fmtDateY(p.delivery_date) : '—'}</td>
    <td data-label="原貼文截圖">${p.screenshot ? `<img class="shot" src="${esc(p.screenshot)}" data-zoom alt="原貼文截圖" loading="lazy">` : '—'}</td>
    <td data-label="備註" class="note">${esc(p.note || '')}</td>
    <td class="ops"><span class="ops-btns"><button class="btn small" data-act="editPurchase" data-id="${p.id}">編輯</button><button class="btn small" data-act="copyPurchase" data-id="${p.id}" title="複製這筆，改一下再存">複製</button></span></td>
  </tr>`;
}

/* ---------------- 全部提醒 / 查詢 / 設定 / 登入 ---------------- */
function renderAllReminders() {
  const list = collectReminders(state.data.activities.map(a => a.id));
  const upcoming = list.filter(r => daysFrom(r.date) >= 0);                                     // 近的在上面
  const expired = list.filter(r => daysFrom(r.date) < 0).sort((a, b) => b.date.localeCompare(a.date));   // 剛過期的在上面
  const table = (rows, late) => `<div class="table-wrap"><table class="list"><thead><tr><th>日期</th><th>項目</th><th>內容</th><th>代購商</th><th>遊戲／活動</th><th>${late ? '已過' : '還有'}</th></tr></thead><tbody>
    ${rows.map(r => { const a = byId('activities', r.activity_id), g = a && byId('games', a.game_id), d = daysFrom(r.date);
      return `<tr class="click ${late ? 'late' : ''}" data-act="goAct" data-aid="${r.activity_id}"><td class="nowrap">${fmtDateY(r.date)}</td>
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
  const actName = id => { const a = byId('activities', id), g = a && byId('games', a.game_id); return `${g?.name || ''}／${a?.name || ''}`; };
  app.innerHTML = topbar([{ text: `查詢「${q}」` }]) + `<main class="page">
    ${!games.length && !acts.length && !ps.length ? empty(`找不到和「${esc(q)}」有關的資料`) : ''}
    ${games.length ? `<section class="block"><div class="block-head"><h3>遊戲</h3></div>${games.map(g => `<a class="result" href="#/game/${g.id}">${esc(g.name)}</a>`).join('')}</section>` : ''}
    ${acts.length ? `<section class="block"><div class="block-head"><h3>活動</h3></div>${acts.map(a => `<a class="result" href="#/activity/${a.id}">${esc(actName(a.id))}</a>`).join('')}</section>` : ''}
    ${ps.length ? `<section class="block"><div class="block-head"><h3>購買紀錄</h3></div>${ps.map(p => `<a class="result" href="#/activity/${p.activity_id}">
      <b>${esc(p.item || '未填品項')}</b>　${esc(p.buyer || '')} ${p.agent ? '· ' + esc(p.agent) : ''} <small class="muted">${esc(actName(p.activity_id))}</small></a>`).join('')}</section>` : ''}
  </main>`;
}

async function renderSettings() {
  app.innerHTML = topbar([{ text: '設定' }]) + '<main class="page"><p class="muted">載入中…</p></main>';
  let logs = [];
  try { logs = (await db.list('logs')).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(0, 300); } catch (e) {}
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
      <div class="block-head"><h3>成員管理 <small class="muted">（購買者選單會用這份名單）</small></h3><button class="btn small primary" data-act="addMember">＋ 新增成員</button></div>
      <div class="table-wrap"><table class="list"><thead><tr><th>編號</th><th>名字</th><th></th></tr></thead><tbody>
        ${members.map(m => `<tr><td>${esc(m.code)}</td><td>${esc(m.name)}</td><td class="ops nowrap">
          <button class="btn small" data-act="editMember" data-id="${m.id}">改名</button>
          <button class="btn small danger" data-act="delMember" data-id="${m.id}">刪除</button></td></tr>`).join('')}
      </tbody></table></div>
    </section>
    <section class="block">
      <div class="block-head"><h3>修改紀錄 <small class="muted">（誰改了什麼，最近 300 筆）</small></h3></div>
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
function openModal({ title, body, saveText = '儲存', onSave, onMount, onDelete }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = `<div class="overlay"><form class="modal" novalidate>
    <div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="x" data-close aria-label="關閉">×</button></div>
    <div class="modal-body">${body}</div>
    <div class="modal-foot">${onDelete ? '<button type="button" class="btn danger" data-del>刪除</button>' : ''}<span class="sp"></span>
      <button type="button" class="btn" data-close>取消</button><button type="submit" class="btn primary">${saveText}</button></div>
  </form></div>`;
  state.modalOpen = true; state.modalDirty = false; state.modalPaste = null;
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
    try { await onDelete(); closeModalNow(); toast('已刪除'); route(); } catch (e) {}
  });
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = '儲存中…';
    try { const ok = await onSave(form); if (ok !== false) { closeModalNow(); route(); } }
    catch (err) { if (!/^失敗/.test(document.querySelector('.toast')?.textContent || '')) toast('失敗：' + err.message, true); }
    finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = saveText; } }
  });
  if (onMount) onMount(form);
  if (matchMedia('(hover:hover)').matches) setTimeout(() => form.querySelector('input:not([type=file]):not([type=checkbox]),textarea')?.focus(), 50);
}
function closeModalNow() { document.getElementById('modal-root').innerHTML = ''; state.modalPaste = null; state.modalOpen = false; state.modalDirty = false; modalCloser = null; }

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

function showLightbox(src) {
  const el = document.createElement('div'); el.className = 'lightbox';
  el.innerHTML = `<img src="${esc(src)}" alt="大圖">`;
  el.onclick = () => el.remove();
  document.body.appendChild(el);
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
  const setFile = f => { file = f; box.innerHTML = `<img src="${URL.createObjectURL(f)}" alt="">`; state.modalDirty = true; };
  input.addEventListener('change', () => { if (input.files[0]) setFile(input.files[0]); });
  // 拖曳圖片到框框裡
  box.addEventListener('drop', e => { const f = imageFilesFrom(e.dataTransfer)[0]; if (f) { e.preventDefault(); setFile(f); } });
  // Ctrl+V 貼上：整個彈出視窗都可以貼
  state.modalPaste = setFile;
  fieldEl.querySelector('[data-rm]').addEventListener('click', () => { file = null; current = ''; input.value = ''; box.innerHTML = '<em>尚未選擇圖片</em>'; state.modalDirty = true; });
  return async () => file ? await db.upload(file) : current;
}

/* ---------------- 表單 ---------------- */
function itemForm(kind, item, gameId) {
  const table = TABLE[kind], label = LABEL[kind];
  let getCover;
  openModal({
    title: (item ? '修改' : '新增') + label,
    body: `<label>${label}名稱<input name="title" value="${esc(item?.name || '')}" required></label>
           ${imageFieldHTML('封面圖片（可以不放）', item?.cover)}`,
    onMount: f => { getCover = bindImageField(f.querySelector('.img-field'), item?.cover); },
    onSave: async f => {
      const name = f.elements.title.value.trim();
      if (!name) { toast('請填寫名稱', true); return false; }
      const coverUrl = await getCover();
      if (item) await act(`修改${label}：${name}`, () => db.update(table, item.id, { name, cover: coverUrl }));
      else {
        const siblings = state.data[table].filter(r => kind === 'game' || r.game_id === gameId);
        const row = { name, cover: coverUrl, sort: siblings.length };
        if (kind === 'activity') row.game_id = gameId;
        await act(`新增${label}：${name}`, () => db.insert(table, row));
      }
      toast('已儲存');
    }
  });
}

// p = 要編輯的紀錄；template = 要複製的紀錄（會變成一筆新的）
function purchaseForm(p, activityId, template) {
  const a = byId('activities', activityId);
  const v = p || template || { status: '未喊單', trade_type: '收', buyer: me.name };
  const opt = (arr, val, first) => (first !== undefined ? `<option value="">${first}</option>` : '') + arr.map(o => `<option ${o === val ? 'selected' : ''}>${esc(o)}</option>`).join('');
  const names = state.data.members.map(m => m.name);
  if (v.buyer && !names.includes(v.buyer)) names.push(v.buyer);
  let getShot;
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
      <div></div>
      <div class="full">${imageFieldHTML('原貼文截圖', v.screenshot)}</div>
      <label class="full">備註<textarea name="note" rows="2">${esc(v.note || '')}</textarea></label>
    </div>`,
    onMount: f => { getShot = bindImageField(f.querySelector('.img-field'), v.screenshot); },
    onSave: async f => {
      const g = n => f.elements.namedItem(n).value.trim();   // 用 namedItem，避免和內建的 item() 撞名
      const row = {
        status: g('status'), trade_type: g('trade_type'), buyer: g('buyer'), group_name: g('group_name'),
        agent: g('agent'), agent_url: g('agent_url'), item: g('item'),
        amount: g('amount') === '' ? null : Number(g('amount')), amount_note: g('amount_note'),
        pay_date: g('pay_date') || null, paid: f.elements.paid.checked, delivery_date: g('delivery_date') || null, note: g('note')
      };
      row.screenshot = await getShot();
      const what = `${a.name}／${row.item || '未填品項'}`;
      if (p) { await act(`修改購買紀錄：${what}`, () => db.update('purchases', p.id, row)); state.flashId = p.id; }
      else {
        const created = await act(`${template ? '複製' : '新增'}購買紀錄：${what}`, () => db.insert('purchases', { ...row, activity_id: a.id }));
        state.flashId = created?.id;
      }
      toast('已儲存');
    },
    onDelete: p ? () => act(`刪除購買紀錄：${a.name}／${p.item || '未填品項'}`, () => db.remove('purchases', p.id)) : null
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
    state.editMode = !state.editMode; state.pageDirty = false; state.draft = null;
    render();
  },

  async move(t) {
    const kind = t.dataset.kind, table = TABLE[kind], it = byId(table, +t.dataset.id), dir = +t.dataset.dir;
    const list = state.data[table].filter(r => kind === 'game' || r.game_id === it.game_id).sort(bySort);
    const i = list.indexOf(it), j = i + dir;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    await act(`調整順序：${it.name}`, () => Promise.all(list.map((r, k) => r.sort === k ? null : db.update(table, r.id, { sort: k }))));
    route(true);
  },

  async delItem(t) {
    const kind = t.dataset.kind, it = byId(TABLE[kind], +t.dataset.id);
    const extra = kind === 'game' ? '底下所有活動和購買紀錄也會一起刪除。' : '這個活動的所有購買紀錄也會一起刪除。';
    if (!(await confirmBox(`確定要刪除「${it.name}」嗎？${extra}`, '刪除', '取消', true))) return;
    await act(`刪除${LABEL[kind]}：${it.name}`, () => db.remove(TABLE[kind], it.id));
    toast('已刪除'); route(true);
  },

  async saveAct() {
    const d = state.draft;
    if (!d.name.trim()) return toast('活動名稱不能空白', true);
    const patch = {};
    ['name', 'seller_type', 'version', 'preorder', 'product_url', 'product_images', 'wanted_images'].forEach(k => { patch[k] = d[k]; });
    patch.name = d.name.trim();
    await act(`修改活動資料：${patch.name}`, () => db.update('activities', d.id, patch));
    state.pageDirty = false; state.editMode = false; state.draft = null;
    toast('已儲存'); route(true);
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
  editPurchase: t => { const p = byId('purchases', +t.dataset.id); purchaseForm(p, p.activity_id); },
  copyPurchase: t => {
    const p = byId('purchases', +t.dataset.id);
    purchaseForm(null, p.activity_id, p);
    // 游標直接放在「品項」，方便改
    setTimeout(() => { const i = document.querySelector('.modal input[name=item]'); if (i) { i.focus(); i.select(); } }, 80);
  },
  toggleFilter() { state.showFilter = !state.showFilter; render(); },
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
        state.sortMode = 'group'; store.set('ctd_sort', 'group');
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
    route(true);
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
    route(true);
  }
};

// 下拉選單變更
const C = {
  async status(el) {
    const p = byId('purchases', +el.dataset.id), a = byId('activities', p.activity_id);
    el.className = `status s-${STATUS_COLORS[el.value]}`;
    try { await act(`狀態改為「${el.value}」：${a?.name}／${p.item || '未填品項'}`, () => db.update('purchases', p.id, { status: el.value })); } catch (e) {}
    route(true);
  },
  async reminderDays(el) {
    const n = Number(el.value);
    try { await setSetting('reminder_days', n, `提醒設定：提醒列顯示${n ? ` ${n} 天內` : '全部'}`); toast('已儲存'); } catch (e) {}
    route(true);
  },
  sortMode(el) { state.sortMode = el.value; store.set('ctd_sort', el.value); render(); },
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

async function addImageFiles(field, files) {
  if (!files.length || !state.draft) return;
  toast(`上傳中（${files.length} 張）…`);
  try {
    for (const f of files) { const url = await db.upload(f); state.draft[field] = [...(state.draft[field] || []), url]; }
    state.pageDirty = true; render();
    // 停在最後面（「新增圖片」的位置），方便繼續加下一張
    const z = document.querySelector(`[data-sk="${field}"]`); if (z) z.scrollLeft = z.scrollWidth;
    toast('上傳完成，記得按「儲存」');
  } catch (e) { toast('上傳失敗：' + e.message, true); render(); }
}

/* ---------------- 事件綁定 ---------------- */
app.addEventListener('click', e => {
  const t = e.target.closest('[data-act]');
  if (!t || !app.contains(t)) return;
  if (t.tagName === 'SELECT') return;
  if (H[t.dataset.act]) { e.preventDefault(); H[t.dataset.act](t, e); }
});
app.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.change && C[t.dataset.change]) C[t.dataset.change](t);
  else if (t.dataset.addimg) addImages(t);
});
app.addEventListener('input', e => {
  const t = e.target;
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
  if (img) { showLightbox(img.src); return; }
  if (!e.target.closest('.amt')) document.querySelectorAll('.amt.open').forEach(x => x.classList.remove('open'));
});
// 拖曳圖片：在可放圖片的區域顯示外框
let activeGallery = null;   // 最後點過、或滑鼠停留的圖片區（貼上時放這裡）
document.addEventListener('dragover', e => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();   // 避免瀏覽器直接打開圖片
  document.querySelectorAll('.dropzone.dragover').forEach(z => z.classList.remove('dragover'));
  e.target.closest?.('.dropzone')?.classList.add('dragover');
});
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.querySelectorAll('.dragover').forEach(z => z.classList.remove('dragover')); });
document.addEventListener('drop', e => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  document.querySelectorAll('.dragover').forEach(z => z.classList.remove('dragover'));
  const zone = e.target.closest?.('[data-gallery]');
  if (zone && !state.modalOpen) {
    const files = imageFilesFrom(e.dataTransfer);
    if (files.length) addImageFiles(zone.dataset.gallery, files); else toast('只能放圖片檔', true);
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
    if (state.modalPaste) { e.preventDefault(); state.modalPaste(files[0]); toast('已貼上圖片'); }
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
  if (e.key !== 'Escape') return;
  const lb = $('.lightbox'); if (lb) return lb.remove();
  if (modalCloser && !$('.overlay.top')) modalCloser();
});

/* ---------------- 啟動 ---------------- */
(async function init() {
  try { db = USE_CLOUD ? await makeCloudDB() : makeLocalDB(); }
  catch (e) { return showError(e); }
  route();
})();
