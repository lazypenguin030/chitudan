'use strict';
/* =========================================================
   吃土單查詢：資料層
   讀寫資料、手機裡的快取、展場模式、圖片上傳與刪除
   ========================================================= */

const CFG = window.APP_CONFIG || {};
const USE_CLOUD = !!(CFG.SUPABASE_URL && CFG.SUPABASE_KEY);

// 外部程式庫（固定版本，讓手機可以存起來離線使用）
const LIB = {
  supabase: 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js',
  sortable: 'https://cdn.jsdelivr.net/npm/sortablejs@1.15.7/Sortable.min.js',
  xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'
};
const DATA_TABLES = ['members', 'games', 'activities', 'reminders', 'purchases', 'app_settings', 'guide_categories', 'guides', 'ledger', 'ledger_people'];
const OPTIONAL_TABLES = new Set(['app_settings', 'guide_categories', 'guides', 'ledger', 'ledger_people']);   // 讀不到也不影響主要功能
const LOG_KEEP = 100;                 // 修改紀錄只保留最近 100 筆
const CACHE_KEY = USE_CLOUD ? 'ctd_cache_v1' : 'ctd_cache_demo';

/* ---------------- 小工具 ---------------- */
const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};

const loadedScripts = {};
function loadScript(src) {
  if (!loadedScripts[src]) loadedScripts[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => { delete loadedScripts[src]; rej(new Error('無法載入程式庫（可能是網路不穩）')); };
    document.head.appendChild(s);
  });
  return loadedScripts[src];
}

// 上傳前先把圖片縮小、壓縮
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

/* ---------------- 圖片：原圖＋縮圖 ---------------- */
// 新版上傳的圖片放在 images/v2/ 底下，旁邊多一張「_t」縮圖；舊圖片沒有縮圖，就直接用原圖
const IMG_PUBLIC = '/storage/v1/object/public/images/';
const isV2 = u => typeof u === 'string' && u.includes(IMG_PUBLIC + 'v2/') && /\.jpg$/.test(u);
const thumbUrl = u => isV2(u) ? u.replace(/\.jpg$/, '_t.jpg') : u;
const storagePath = u => (typeof u === 'string' && u.includes(IMG_PUBLIC)) ? decodeURIComponent(u.split(IMG_PUBLIC)[1].split('?')[0]) : null;

/* ---------------- 資料存取：試用模式（存在瀏覽器） ---------------- */
function makeLocalDB() {
  const KEY = 'ctd_demo_v1';
  let data = store.get(KEY);
  if (!data) { data = seedDemo(); store.set(KEY, data); }
  DATA_TABLES.concat('logs').forEach(t => { if (!data[t]) data[t] = []; });
  const save = () => { if (!store.set(KEY, data)) throw new Error('瀏覽器空間不足（試用模式只能放少量圖片）'); };
  const children = { games: [['activities', 'game_id'], ['guide_categories', 'game_id'], ['guides', 'game_id']], activities: [['reminders', 'activity_id'], ['purchases', 'activity_id']], guide_categories: [['guides', 'category_id']] };
  const cascade = (table, id) => (children[table] || []).forEach(([t, col]) => {
    data[t].filter(r => r[col] === id).forEach(r => cascade(t, r.id));
    data[t] = data[t].filter(r => r[col] !== id);
  });
  const ins = (table, row) => {
    const r = { id: ++data.seq, created_at: new Date().toISOString(), ...row };
    data[table].push(r);
    if (table === 'logs') data.logs = data.logs.slice(-LOG_KEEP);
    return { ...r };
  };
  return {
    async list(table) { await new Promise(r => setTimeout(r, 0)); return data[table].map(r => JSON.parse(JSON.stringify(r))); },
    async insert(table, row) { const r = ins(table, row); save(); return r; },
    async insertMany(table, rows) { const out = rows.map(r => ins(table, r)); save(); return out; },
    async update(table, id, patch) { const r = data[table].find(x => x.id === id); if (r) Object.assign(r, patch); save(); return { ...r }; },
    async remove(table, id) { cascade(table, id); data[table] = data[table].filter(x => x.id !== id); save(); },
    async listCols(table) { return [...(data[table] || [])].reverse(); },
    async get(table, id) { return (data[table] || []).find(x => x.id === id); },
    async trimLogs() {},
    async upload(file) { return blobToDataURL(await compressImage(file, 800, 0.7)); },
    async removeFiles() {},
    async listFiles() { return []; }
  };
}

/* ---------------- 資料存取：雲端模式（Supabase） ---------------- */
async function makeCloudDB() {
  await loadScript(LIB.supabase);
  // 網路卡住時不要一直等：資料 15 秒、圖片 60 秒就放棄
  const timedFetch = (input, init = {}) => {
    const u = String(input && input.url ? input.url : input);
    const ms = u.includes('/storage/') ? 60000 : 15000;
    return fetch(input, init.signal ? init : { ...init, signal: AbortSignal.timeout(ms) });
  };
  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, { global: { fetch: timedFetch } });
  const chk = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  const bucket = () => sb.storage.from('images');
  return {
    async list(table) {
      let q = sb.from(table).select('*');
      if (table === 'logs') q = q.order('created_at', { ascending: false }).limit(LOG_KEEP);
      return chk(await q);
    },
    async insert(table, row) { return chk(await sb.from(table).insert(row).select().single()); },
    async insertMany(table, rows) {
      const out = [];
      for (let i = 0; i < rows.length; i += 200) out.push(...chk(await sb.from(table).insert(rows.slice(i, i + 200)).select()));
      return out;
    },
    async update(table, id, patch) { return chk(await sb.from(table).update(patch).eq('id', id).select().single()); },
    // 只拿部分欄位（例如雲端備份清單只要日期，不要整包資料）
    async listCols(table, cols) { return chk(await sb.from(table).select(cols).order('id', { ascending: false })); },
    async get(table, id) { return chk(await sb.from(table).select('*').eq('id', id).single()); },
    async remove(table, id) { chk(await sb.from(table).delete().eq('id', id)); },
    // 只留最近 100 筆修改紀錄
    async trimLogs() {
      const rows = chk(await sb.from('logs').select('id').order('id', { ascending: false }).range(LOG_KEEP, LOG_KEEP));
      if (rows.length) chk(await sb.from('logs').delete().lte('id', rows[0].id));
    },
    async upload(file) {
      const [full, thumb] = await Promise.all([compressImage(file, 1280, 0.8), compressImage(file, 600, 0.75)]);
      const name = `v2/${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      chk(await bucket().upload(`${name}.jpg`, full, { contentType: 'image/jpeg' }));
      chk(await bucket().upload(`${name}_t.jpg`, thumb, { contentType: 'image/jpeg' }));
      return bucket().getPublicUrl(`${name}.jpg`).data.publicUrl;
    },
    async removeFiles(paths) {
      for (let i = 0; i < paths.length; i += 100) chk(await bucket().remove(paths.slice(i, i + 100)));
    },
    // 列出雲端上所有圖片（清理用）
    async listFiles() {
      const out = [];
      const walk = async prefix => {
        for (let offset = 0; ; offset += 1000) {
          const items = chk(await bucket().list(prefix, { limit: 1000, offset }));
          for (const it of items) {
            const path = prefix ? `${prefix}/${it.name}` : it.name;
            if (it.id === null) await walk(path);       // 資料夾
            else out.push({ path, size: it.metadata?.size || 0 });
          }
          if (items.length < 1000) break;
        }
      };
      await walk('');
      return out;
    }
  };
}

/* ---------------- 試用模式的範例資料 ---------------- */
function seedDemo() {
  const dd = n => { const x = new Date(); x.setDate(x.getDate() + n); return ymd(x); };
  const P = (o) => ({ status: '未喊單', trade_type: '收', buyer: '', agent: '', agent_url: '', item: '', amount: null, amount_note: '',
    pay_date: null, paid: false, delivery_date: null, delivery_month: '', screenshot: '', group_name: '', note: '', import_key: '', sort: 0, item_images: [], shot_images: [], ...o });
  const A = (o) => ({ cover: '', cover_pos: '', seller_type: '', version: '', preorder: '', product_url: '', product_images: [], wanted_images: [], group_list: [], done_mode: 'auto', ...o });
  return {
    seq: 50,
    members: [{ id: 1, code: '001', name: '我' }, { id: 2, code: '002', name: '朋友A' }, { id: 3, code: '003', name: '朋友B' }],
    games: [{ id: 4, name: '範例遊戲A', cover: '', cover_pos: '', sort: 0 }, { id: 5, name: '範例遊戲B', cover: '', cover_pos: '', sort: 1 }],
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
    guide_categories: [{ id: 13, game_id: 4, name: '範例分類', sort: 0 }],
    guides: [{ id: 14, game_id: 4, category_id: 13, title: '範例關卡', power: '51,252', level: '50', sort: 0,
      battles: [{ name: '', images: [], content: '• 建議兩補（一奶、一星布）\n• 4CD 角色佳\n\nT02、12……3 防禦\nT05、15……2,4 防禦、1,3,5 大招\nT09……2,4 先大招、1,3,5 再大招' }] }],
    logs: []
  };
}

/* =========================================================
   快取：資料存一份在手機裡，打開網頁先顯示，背景再更新
   ========================================================= */
const net = { status: 'idle', at: 0, slow: false };   // status：idle / loading / ok / fail

function loadCache() {
  const c = store.get(CACHE_KEY);
  if (!c || !c.data) return false;
  DATA_TABLES.forEach(t => { state.data[t] = c.data[t] || []; });
  net.at = c.at || 0;
  applyQueueToData();       // 展場模式還沒上傳的修改，也要顯示出來
  return true;
}
function saveCache() { store.set(CACHE_KEY, { at: net.at, data: state.data }); }

async function fetchAll() {
  const rows = await Promise.all(DATA_TABLES.map(t => db.list(t).catch(e => {
    if (OPTIONAL_TABLES.has(t)) return [];
    throw e;
  })));
  DATA_TABLES.forEach((t, i) => { state.data[t] = rows[i] || []; });
  applyQueueToData();
  net.at = Date.now();
  saveCache();
}

// 背景更新（展場模式時不連網路）
let syncPromise = null;
function syncFromServer() {
  if (isVenue()) return Promise.resolve(false);
  if (syncPromise) return syncPromise;
  net.status = 'loading'; net.slow = false; updateNetbar();
  const slowTimer = setTimeout(() => { net.slow = true; updateNetbar(); }, 5000);   // 超過 5 秒：提示可切換展場模式
  syncPromise = fetchAll()
    .then(() => { net.status = 'ok'; return true; })
    .catch(() => { net.status = 'fail'; return false; })
    .finally(() => { clearTimeout(slowTimer); net.slow = false; syncPromise = null; updateNetbar(); });
  return syncPromise;
}

/* =========================================================
   展場模式：不連網路，只能改「狀態」和「已付款」，先存在手機，手動更新時才上傳
   ========================================================= */
const isVenue = () => !!store.get('ctd_venue', false);
const getQueue = () => store.get('ctd_queue', []);
const setQueue = q => store.set('ctd_queue', q);

function applyQueueToData() {
  getQueue().forEach(op => {
    const r = (state.data[op.table] || []).find(x => x.id === op.id);
    if (r) Object.assign(r, op.patch);
  });
}

// 快速修改（狀態、已付款）：展場模式先存手機，一般模式直接上傳
async function quickUpdate(table, id, patch, desc) {
  const row = state.data[table].find(x => x.id === id);
  if (isVenue()) {
    const q = getQueue();
    const op = q.find(x => x.table === table && x.id === id);
    if (op) { Object.assign(op.patch, patch); op.desc = desc; } else q.push({ table, id, patch, desc });
    setQueue(q);
    if (row) Object.assign(row, patch);
    saveCache();
    return;
  }
  await act(desc, () => db.update(table, id, patch));
  if (row) Object.assign(row, patch);
  saveCache();
}

// 把展場模式存下來的修改上傳；失敗的留著下次再傳
async function flushQueue() {
  const q = getQueue(), left = [];
  for (const op of q) {
    try {
      await db.update(op.table, op.id, op.patch);
      await writeLog(`${op.desc}（展場模式）`);
    } catch (e) { left.push(op); }
  }
  setQueue(left);
  return { done: q.length - left.length, left: left.length };
}

// 「手動更新」：先上傳，再抓最新資料
let manualBusy = false;
async function manualUpdate() {
  if (manualBusy) return;
  manualBusy = true; net.status = 'loading'; updateNetbar();
  try {
    const r = await flushQueue();
    if (r.left) { net.status = 'fail'; toast(`上傳失敗 ${r.left} 筆，資料還在手機裡，稍後再試`, true); return false; }
    await fetchAll();
    net.status = 'ok';
    toast(r.done ? `更新完成（已上傳 ${r.done} 筆）` : '更新完成');
    return true;
  } catch (e) {
    net.status = 'fail'; toast('網路不穩，更新失敗，資料還在手機裡，稍後再試', true); return false;
  } finally { manualBusy = false; updateNetbar(); render(); }
}

async function setVenue(on) {
  if (on) {
    store.set('ctd_venue', true);
    net.status = 'idle';
    toast('已開啟展場模式');
  } else {
    if (getQueue().length) {
      const ok = await manualUpdate();
      if (!ok) { toast('還有資料沒上傳成功，請到網路好的地方再關閉展場模式', true); return; }
    }
    store.set('ctd_venue', false);
    toast('已關閉展場模式');
    syncFromServer().then(ok => { if (ok) render(); });
  }
  updateNetbar(); render();
}

// 某個活動、某個遊戲的攻略要下載哪些圖片（原圖＋縮圖）
const withThumb = u => u ? [u, thumbUrl(u)] : [];
function activityImageUrls(a) {
  const out = [...withThumb(a.cover), ...(a.product_images || []).flatMap(withThumb), ...(a.wanted_images || []).flatMap(withThumb)];
  state.data.purchases.filter(p => p.activity_id === a.id).forEach(p => imagesOfPurchase(p).forEach(u => out.push(...withThumb(u))));
  return [...new Set(out)].filter(u => /^https?:/.test(u));
}
function guideImageUrls(gameId) {
  return [...new Set(state.data.guides.filter(g => g.game_id === gameId).flatMap(g => imagesOfGuide(g).flatMap(withThumb)))].filter(u => /^https?:/.test(u));
}
const imageCount = urls => urls.filter(u => !/_t\.jpg$/.test(u)).length;   // 張數只算原圖
// 已經存在手機裡的有幾張
async function cachedCount(urls) {
  if (!('caches' in window)) return 0;
  try {
    const c = await caches.open('images-v1');
    const hits = await Promise.all(urls.filter(u => !/_t\.jpg$/.test(u)).map(u => c.match(u)));
    return hits.filter(Boolean).length;
  } catch (e) { return 0; }
}
// 下載圖片（已經下載過的跳過）
async function preloadImages(urls, onProgress) {
  let cache = null;
  try { cache = 'caches' in window ? await caches.open('images-v1') : null; } catch (e) {}
  const todo = [];
  for (const u of urls) { if (!(cache && await cache.match(u))) todo.push(u); }
  let done = 0, fail = 0;
  for (let i = 0; i < todo.length; i += 6) {
    await Promise.all(todo.slice(i, i + 6).map(u => fetch(u, { mode: 'no-cors' }).catch(() => { fail++; })));
    done = Math.min(todo.length, i + 6);
    onProgress && onProgress(done, todo.length);
  }
  return { total: todo.length, skipped: urls.length - todo.length, fail };
}

/* ---------------- 修改紀錄 ---------------- */
let logCount = 0;
async function writeLog(desc) {
  try {
    await db.insert('logs', { who: `${me.code} ${me.name}`, action: desc });
    if (++logCount % 5 === 1) await db.trimLogs();   // 不用每次都清，每 5 筆清一次
  } catch (e) { /* 紀錄失敗不影響主要動作 */ }
}

// 每次修改資料都經過這裡：成功就寫一筆「修改紀錄」
async function act(desc, fn) {
  if (isVenue()) {
    const msg = '展場模式中只能改「狀態」和「已付款」，其他修改請先關閉展場模式';
    toast(msg, true); throw new Error(msg);
  }
  try {
    const r = await fn();
    await writeLog(desc);
    return r;
  } catch (e) { toast('失敗：' + e.message, true); throw e; }
}

// 只留下有改的欄位，避免蓋掉朋友同時修改的其他欄位
function diffPatch(oldRow, newRow) {
  const patch = {};
  Object.keys(newRow).forEach(k => {
    const a = oldRow ? oldRow[k] : undefined, b = newRow[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) patch[k] = b;
  });
  return patch;
}

/* ---------------- 刪除雲端圖片 ---------------- */
// 傳入圖片網址；新版圖片會連縮圖一起刪
async function deleteImages(urls) {
  const paths = [];
  (urls || []).forEach(u => {
    const p = storagePath(u);
    if (!p) return;
    paths.push(p);
    if (isV2(u)) paths.push(p.replace(/\.jpg$/, '_t.jpg'));
  });
  if (!paths.length) return;
  try { await db.removeFiles([...new Set(paths)]); } catch (e) { /* 刪除失敗只會多占空間，不影響使用 */ }
}
// 某個遊戲／活動／紀錄用到的所有圖片
// 購買紀錄的圖片：原貼文截圖（可多張，舊資料只有一張）、商品圖片
const purchaseShots = p => p ? ((p.shot_images || []).length ? p.shot_images : (p.screenshot ? [p.screenshot] : [])) : [];
const purchaseItems = p => (p && p.item_images) || [];
function imagesOfPurchase(p) { return [...purchaseShots(p), ...purchaseItems(p)]; }
function imagesOfActivity(a) {
  if (!a) return [];
  const out = [a.cover, ...(a.product_images || []), ...(a.wanted_images || [])];
  state.data.purchases.filter(p => p.activity_id === a.id).forEach(p => out.push(...imagesOfPurchase(p)));
  return out.filter(Boolean);
}
function imagesOfGuide(g) { return (g && g.battles || []).flatMap(b => b.images || []); }
function imagesOfGame(g) {
  if (!g) return [];
  const out = [g.cover];
  state.data.guides.filter(x => x.game_id === g.id).forEach(x => out.push(...imagesOfGuide(x)));
  state.data.activities.filter(a => a.game_id === g.id).forEach(a => out.push(...imagesOfActivity(a)));
  return out.filter(Boolean);
}
// 找出雲端上沒有被任何資料用到的圖片
async function findUnusedImages() {
  await fetchAll();   // 先抓最新資料，避免誤刪朋友剛上傳的
  const used = new Set();
  const mark = u => { const p = storagePath(u); if (p) { used.add(p); if (isV2(u)) used.add(p.replace(/\.jpg$/, '_t.jpg')); } };
  state.data.games.forEach(g => mark(g.cover));
  state.data.activities.forEach(a => { mark(a.cover); (a.product_images || []).forEach(mark); (a.wanted_images || []).forEach(mark); });
  state.data.purchases.forEach(p => imagesOfPurchase(p).forEach(mark));
  state.data.guides.forEach(g => imagesOfGuide(g).forEach(mark));
  const files = await db.listFiles();
  const recent = Date.now() - 10 * 60 * 1000;   // 10 分鐘內上傳的先不刪（可能有人正在編輯還沒儲存）
  return files.filter(f => !used.has(f.path) && !(/^v2\/(\d+)-/.test(f.path) && +f.path.match(/^v2\/(\d+)-/)[1] > recent));
}
