'use strict';
/* =========================================================
   吃土單查詢：Excel 匯入／匯出
   只有按「匯入 Excel」或「匯出 Excel」時才會載入，平常不影響網頁速度
   ========================================================= */

// 網站上的欄位（匯入時可以選「這一欄要放到哪裡」）
const IMPORT_FIELDS = [
  ['', '（不匯入）'],
  ['game', '遊戲'], ['activity', '活動'], ['agent', '代購商／賣家'], ['agent_url', '代購商連結'],
  ['item', '品項'], ['amount', '總金額'], ['amount_note', '金額備註'],
  ['state', '狀態（付款或喊單狀態）'], ['shipping', '出貨狀況'], ['paid', '已付款'],
  ['delivery', '預購月份／預計交貨'], ['pay_date', '付款時間'], ['order_date', '喊單日期'],
  ['buyer', '購買者'], ['trade_type', '類型（收／換／售）'], ['group_name', '群組'],
  ['note', '備註'], ['note_extra', '加到備註']
];
const FIELD_LABEL = Object.fromEntries(IMPORT_FIELDS);
// Excel 欄位名稱 → 網站欄位（猜測用；使用者改過的會記住）
const HEADER_GUESS = {
  '作品': 'game', '遊戲': 'game', '遊戲名稱': 'game',
  '商品主題名稱': 'activity', '活動': 'activity', '活動名稱': 'activity', '主題': 'activity',
  '賣家': 'agent', '代購商': 'agent', '購買平台': 'agent', '代購': 'agent',
  '喊單貼文連結': 'agent_url', '代購商連結': 'agent_url', '貼文連結': 'agent_url',
  '細項': 'item', '品項': 'item', '商品': 'item', '商品名稱': 'item',
  '總金額': 'amount', '訂金/全款': 'amount', '價格': 'amount',
  '金額': 'amount_note', '金額備註': 'amount_note',
  '狀態': 'state', '付款狀態': 'state', '出貨狀況': 'shipping', '已付款': 'paid',
  '預購月份': 'delivery', '預計交貨': 'delivery', '預計交貨時間': 'delivery', '交貨時間': 'delivery',
  '付款時間': 'pay_date', '喊單日期': 'order_date', '開始日期': 'order_date',
  '購買者': 'buyer', '類型': 'trade_type', '群組': 'group_name', '備註': 'note',
  '已付訂金/未付訂金': 'note_extra', '聯絡方式': 'note_extra', '滿贈': 'note_extra', '集運倉': 'note_extra', '附註': 'note_extra'
};

/* ---------------- 小工具 ---------------- */
const normName = s => String(s || '').replace(/\s+/g, '').toLowerCase();
function editDistance(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) d[0][j] = j;
  for (let i = 1; i <= m; i++) for (let j = 1; j <= n; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[m][n];
}
// 找最相似的名稱（差一兩個字、或其中一個包含另一個）
function findSimilar(name, candidates) {
  const n = normName(name);
  let best = null, bestScore = Infinity;
  for (const c of candidates) {
    const cn = normName(c);
    if (!cn || !n) continue;
    const dist = editDistance(n, cn);
    const ok = dist <= Math.max(1, Math.floor(Math.max(n.length, cn.length) / 3)) || n.includes(cn) || cn.includes(n);
    if (ok && dist < bestScore) { best = c; bestScore = dist; }
  }
  return best;
}
// Excel 的日期：用中午時間取年月日，避免時區造成差一天
function cellDate(v) {
  if (v instanceof Date && !isNaN(v)) return ymd(new Date(v.getTime() + 12 * 3600 * 1000));
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
  return '';
}
const cellText = v => v instanceof Date ? cellDate(v) : String(v ?? '').trim();
// 「25*2」「110+70」這種算式，算出總和
function calcExpr(s) {
  const t = String(s).replace(/[×xX]/g, '*').replace(/\s/g, '');
  if (!/^[\d.+\-*/()]+$/.test(t)) return null;
  try { const v = Function(`"use strict";return (${t})`)(); return Number.isFinite(v) ? Math.round(v * 100) / 100 : null; } catch (e) { return null; }
}
function parseMoney(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').replace(/[,，\s]|NT\$|元/g, '');
  if (s !== '' && !isNaN(Number(s))) return Number(s);
  return null;
}
// 預購月份：「5月」依喊單日期推算年份；「2027-05」「2027 年 5 月」直接用；完整日期放到預計交貨時間
function parseDelivery(v, orderDate) {
  if (v instanceof Date) return { date: cellDate(v) };
  const s = String(v ?? '').trim();
  if (!s) return {};
  const d = cellDate(s); if (d) return { date: d };
  let m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*月?$/);
  if (m) return { month: `${m[1]}-${pad(m[2])}` };
  m = s.match(/^(\d{1,2})\s*月/);
  if (m) {
    const mon = +m[1]; if (mon < 1 || mon > 12) return {};
    const base = orderDate ? new Date(orderDate + 'T00:00:00') : new Date();
    const y = mon < base.getMonth() + 1 ? base.getFullYear() + 1 : base.getFullYear();
    return { month: `${y}-${pad(mon)}` };
  }
  return {};   // 「未告知」「未開始」之類就留空
}

/* =========================================================
   匯入
   ========================================================= */
const imp = { wb: null, sheets: [], rows: [], gameMap: {}, actMap: {}, colMemory: {}, buyer: '' };

function settingJSON(key) { try { return JSON.parse(getSetting(key, '{}')) || {}; } catch (e) { return {}; } }
async function saveSettingSilent(key, obj) {
  const value = JSON.stringify(obj);
  const r = (state.data.app_settings || []).find(x => x.key === key);
  try { r ? await db.update('app_settings', r.id, { value }) : await db.insert('app_settings', { key, value }); } catch (e) {}
}

function openImport() {
  imp.wb = null; imp.colMemory = settingJSON('import_columns'); imp.buyer = me.name;
  imp.gameMap = {}; imp.actMap = {};
  openModal({
    title: '匯入 Excel',
    wide: true,
    saveText: '匯入',
    body: `<div id="imp-root">
      <p>選擇 Excel 檔（.xlsx），網頁會先顯示預覽，確認後才匯入。</p>
      <label class="btn file-btn">選擇 Excel 檔<input type="file" accept=".xlsx,.xls,.csv" hidden id="imp-file"></label>
      <p class="muted small">「作品」會放到遊戲、「商品主題名稱」會放到活動，沒有的會自動建立。重複的紀錄（喊單日期、賣家、細項、總金額都一樣）會自動跳過。</p>
    </div>`,
    onMount: f => {
      f.querySelector('#imp-file').addEventListener('change', async e => {
        const file = e.target.files[0]; if (!file) return;
        const root = f.querySelector('#imp-root');
        root.innerHTML = '<p>讀取中…</p>';
        try {
          await loadScript(LIB.xlsx);
          const buf = await file.arrayBuffer();
          imp.wb = XLSX.read(buf, { type: 'array', cellDates: true });
          setupSheets();
          renderImport(root);
        } catch (err) { root.innerHTML = `<p class="err">讀取失敗：${esc(err.message)}</p>`; }
      });
    },
    onSave: async () => {
      if (!imp.wb) { toast('請先選擇 Excel 檔', true); return false; }
      const todo = imp.rows.filter(r => !r.dup);
      if (!todo.length) { toast('沒有可以匯入的資料', true); return false; }
      await runImport(todo);
    }
  });
}

// 找出每張工作表的標題列與欄位對應
function setupSheets() {
  imp.sheets = imp.wb.SheetNames.map(name => {
    const aoa = XLSX.utils.sheet_to_json(imp.wb.Sheets[name], { header: 1, defval: '', blankrows: false });
    let hi = aoa.findIndex((r, i) => i < 6 && r.filter(c => String(c).trim() !== '').length >= 3);
    if (hi < 0) hi = 0;
    const headers = (aoa[hi] || []).map(h => String(h).trim());
    const map = headers.map(h => h ? (imp.colMemory[h] ?? HEADER_GUESS[h] ?? '') : '');
    const usable = map.includes('game') && (map.includes('item') || map.includes('activity'));
    return { name, headers, map, rows: aoa.slice(hi + 1), use: usable };
  });
}

// 把每一列轉成購買紀錄
function buildRows() {
  const out = [];
  const existKeys = new Set(state.data.purchases.map(p => p.import_key).filter(Boolean));
  const seen = new Set();
  imp.sheets.filter(s => s.use).forEach(sh => {
    const col = f => sh.map.indexOf(f);
    sh.rows.forEach(r => {
      const get = f => { const i = col(f); return i < 0 ? '' : r[i]; };
      const game = cellText(get('game')), item = cellText(get('item')), actName = cellText(get('activity'));
      if (!game && !item && !actName) return;
      if (!game) return;   // 沒有遊戲名稱的列無法分類，略過
      const row = { status: '成功', trade_type: '收', buyer: imp.buyer, agent: cellText(get('agent')), agent_url: '', item,
        amount: null, amount_note: '', pay_date: null, paid: false, delivery_date: null, delivery_month: '', screenshot: '', group_name: '', note: '' };
      const notes = [];
      const orderDate = cellDate(get('order_date'));
      if (orderDate) notes.push(`喊單日期：${fmtDateY(orderDate)}`);
      const url = cellText(get('agent_url')); if (/^https?:\/\//i.test(url)) row.agent_url = url; else if (url) notes.push(`連結：${url}`);
      // 金額
      const amtRaw = get('amount'), noteRaw = get('amount_note');
      const amt = parseMoney(amtRaw);
      if (amt !== null) row.amount = amt; else if (cellText(amtRaw)) notes.push(`${sh.headers[col('amount')]}：${cellText(amtRaw)}`);
      if (cellText(noteRaw)) {
        const n = parseMoney(noteRaw);
        if (n !== null) { if (row.amount === null) row.amount = n; }
        else { row.amount_note = cellText(noteRaw); if (row.amount === null) row.amount = calcExpr(noteRaw); }
      }
      // 狀態（可能是付款狀態，也可能是網站的狀態）
      const st = cellText(get('state'));
      if (STATUSES.includes(st)) row.status = st;
      else if (/取消|失敗/.test(st)) row.status = '失敗';
      else if (/已付款|全額|付清/.test(st)) row.paid = true;
      else if (/取付/.test(st)) notes.push('取貨付款');
      else if (st && !/未付/.test(st)) notes.push(`狀態：${st}`);
      const pd = cellText(get('paid')); if (/^(是|已付|已付款|true|yes|v|✓|✔)/i.test(pd)) row.paid = true;
      const ship = cellText(get('shipping'));
      if (/已出貨|已到貨|已收到|已取貨|已交貨|已寄出|已面交/.test(ship)) row.status = '已交貨';
      else if (ship && !/未出貨/.test(ship)) notes.push(`出貨狀況：${ship}`);
      // 日期
      const dv = parseDelivery(get('delivery'), orderDate);
      if (dv.date) row.delivery_date = dv.date; if (dv.month) row.delivery_month = dv.month;
      const payD = cellDate(get('pay_date')); if (payD) row.pay_date = payD;
      // 其他
      const by = cellText(get('buyer')); if (by) row.buyer = by;
      const tt = cellText(get('trade_type')); if (TRADE_TYPES.includes(tt)) row.trade_type = tt;
      row.group_name = cellText(get('group_name'));
      const nt = cellText(get('note')); if (nt) notes.push(nt);
      sh.map.forEach((f, i) => { if (f === 'note_extra' && cellText(r[i])) notes.push(`${sh.headers[i]}：${cellText(r[i])}`); });
      row.note = notes.join('\n');
      // 重複檢查
      row.import_key = [orderDate, normName(row.agent), normName(item), row.amount ?? ''].join('|');
      const dup = existKeys.has(row.import_key) || seen.has(row.import_key);
      seen.add(row.import_key);
      out.push({ sheet: sh.name, game, actName: actName || sh.name, row, dup });
    });
  });
  imp.rows = out;
}

// 遊戲、活動名稱對應：一樣的直接用、記住過的照舊、相似的詢問
function resolveNames() {
  const alias = settingJSON('import_alias');
  const games = state.data.games;
  [...new Set(imp.rows.map(r => r.game))].forEach(g => {
    if (imp.gameMap[g]) return;
    const exact = games.find(x => normName(x.name) === normName(g));
    if (exact) { imp.gameMap[g] = { to: `id:${exact.id}`, kind: 'exact' }; return; }
    const mem = alias[`g:${g}`];
    if (mem && (mem === '__new__' || games.some(x => `id:${x.id}` === mem))) { imp.gameMap[g] = { to: mem, kind: 'memory' }; return; }
    const sim = findSimilar(g, games.map(x => x.name));
    imp.gameMap[g] = sim ? { to: `id:${games.find(x => x.name === sim).id}`, kind: 'similar' } : { to: '__new__', kind: 'new' };
  });
  imp.rows.forEach(r => {
    const gm = imp.gameMap[r.game];
    const key = `${gm.to}|${r.game}|${r.actName}`;
    r.actKey = key;
    if (imp.actMap[key]) return;
    const gid = gm.to.startsWith('id:') ? +gm.to.slice(3) : null;
    const acts = gid ? state.data.activities.filter(a => a.game_id === gid) : [];
    const exact = acts.find(a => normName(a.name) === normName(r.actName));
    if (exact) { imp.actMap[key] = { to: `id:${exact.id}`, kind: 'exact', gid }; return; }
    const mem = gid && alias[`a:${gid}:${r.actName}`];
    if (mem && (mem === '__new__' || acts.some(a => `id:${a.id}` === mem))) { imp.actMap[key] = { to: mem, kind: 'memory', gid }; return; }
    const sim = findSimilar(r.actName, acts.map(a => a.name));
    imp.actMap[key] = sim ? { to: `id:${acts.find(a => a.name === sim).id}`, kind: 'similar', gid } : { to: '__new__', kind: 'new', gid };
  });
}

function renderImport(root) {
  buildRows(); resolveNames();
  const games = state.data.games;
  const fieldSel = (si, ci, val) => `<select data-imp-col="${si}:${ci}">${IMPORT_FIELDS.map(([k, l]) => `<option value="${k}" ${k === val ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const kindTag = k => k === 'similar' ? '<span class="tag-sim">名稱相似，請確認</span>' : k === 'new' ? '<span class="tag-new">新的</span>' : k === 'memory' ? '<span class="muted small">已記住</span>' : '';
  const gameNames = Object.keys(imp.gameMap).filter(g => imp.gameMap[g].kind !== 'exact');
  const actKeys = Object.keys(imp.actMap).filter(k => imp.actMap[k].kind !== 'exact');
  const actInfo = key => imp.rows.find(r => r.actKey === key);
  const todo = imp.rows.filter(r => !r.dup), dups = imp.rows.length - todo.length;
  const targetName = r => {
    const gm = imp.gameMap[r.game], am = imp.actMap[r.actKey];
    const gn = gm.to === '__new__' ? r.game : (games.find(x => `id:${x.id}` === gm.to)?.name || r.game);
    const an = am.to === '__new__' ? r.actName : (state.data.activities.find(a => `id:${a.id}` === am.to)?.name || r.actName);
    return `${esc(gn)}／${esc(an)}`;
  };
  root.innerHTML = `
    <div class="imp-section"><h4>① 要匯入的工作表</h4>
      ${imp.sheets.map((s, si) => `<label class="check"><input type="checkbox" data-imp-sheet="${si}" ${s.use ? 'checked' : ''}> ${esc(s.name)} <span class="muted small">（${s.rows.length} 列）</span></label>`).join('')}
    </div>
    <details class="imp-section" ${imp.openCols ? 'open' : ''} data-imp-cols><summary><b>② 欄位對應</b> <span class="muted small">（網頁已自動判斷，通常不用改；欄位名稱不一樣時才需要調整，改過會記住）</span></summary>
    ${imp.sheets.map((s, si) => s.use ? `<h4>「${esc(s.name)}」</h4>
      <div class="imp-map">${s.headers.map((h, ci) => h ? `<label>${esc(h)}${fieldSel(si, ci, s.map[ci])}</label>` : '').join('')}</div>` : '').join('')}</details>
    ${gameNames.length ? `<div class="imp-section"><h4>③ 遊戲名稱對應 <span class="muted small">（同名的會一起套用，並記住給下次用）</span></h4>
      <table class="list imp-names"><thead><tr><th>Excel 裡的名稱</th><th>放到</th><th></th></tr></thead><tbody>
      ${gameNames.map(g => `<tr><td>${esc(g)}</td><td><select data-imp-game="${esc(g)}">
        <option value="__new__" ${imp.gameMap[g].to === '__new__' ? 'selected' : ''}>建立新遊戲「${esc(g)}」</option>
        ${games.map(x => `<option value="id:${x.id}" ${imp.gameMap[g].to === `id:${x.id}` ? 'selected' : ''}>合併到「${esc(x.name)}」</option>`).join('')}
      </select></td><td>${kindTag(imp.gameMap[g].kind)}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
    ${actKeys.length ? `<div class="imp-section"><h4>④ 活動名稱對應</h4>
      <table class="list imp-names"><thead><tr><th>遊戲</th><th>Excel 裡的活動</th><th>放到</th><th></th></tr></thead><tbody>
      ${actKeys.map(k => { const r = actInfo(k), m = imp.actMap[k]; const acts = m.gid ? state.data.activities.filter(a => a.game_id === m.gid) : [];
        return `<tr><td>${esc(targetName(r).split('／')[0])}</td><td>${esc(r.actName)}</td><td><select data-imp-act="${esc(k)}">
          <option value="__new__" ${m.to === '__new__' ? 'selected' : ''}>建立新活動「${esc(r.actName)}」</option>
          ${acts.map(a => `<option value="id:${a.id}" ${m.to === `id:${a.id}` ? 'selected' : ''}>合併到「${esc(a.name)}」</option>`).join('')}
        </select></td><td>${kindTag(m.kind)}</td></tr>`; }).join('')}
      </tbody></table></div>` : ''}
    <div class="imp-section"><h4>⑤ 購買者 <span class="muted small">（Excel 沒寫購買者的，都算這個人）</span></h4>
      <select data-imp-buyer>${state.data.members.map(m => `<option ${m.name === imp.buyer ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></div>
    <div class="imp-section"><h4>⑥ 預覽：會新增 <b>${todo.length}</b> 筆${dups ? `，跳過重複 <b>${dups}</b> 筆（劃線的）` : ''}</h4>
      <div class="imp-preview"><table class="list"><thead><tr><th>遊戲／活動</th><th>代購商</th><th>品項</th><th>總金額</th><th>狀態</th><th>已付</th><th>預計交貨</th><th>備註</th></tr></thead><tbody>
      ${imp.rows.map(r => `<tr class="${r.dup ? 'dup' : ''}"><td>${targetName(r)}</td><td>${esc(r.row.agent)}</td><td>${esc(r.row.item)}</td>
        <td>${r.row.amount ?? ''}${r.row.amount_note ? ` <span class="muted">(${esc(r.row.amount_note)})</span>` : ''}</td><td>${r.row.status}</td><td>${r.row.paid ? '✓' : ''}</td>
        <td>${r.row.delivery_date ? fmtDateY(r.row.delivery_date) : monthText(r.row.delivery_month)}</td><td>${esc(r.row.note.replace(/\n/g, '／'))}</td></tr>`).join('')}
      </tbody></table></div></div>`;
  // 互動：任何選擇改變就重新整理預覽
  root.querySelectorAll('[data-imp-sheet]').forEach(el => el.addEventListener('change', () => { imp.sheets[+el.dataset.impSheet].use = el.checked; renderImport(root); }));
  root.querySelectorAll('[data-imp-col]').forEach(el => el.addEventListener('change', () => {
    const [si, ci] = el.dataset.impCol.split(':').map(Number);
    imp.sheets[si].map[ci] = el.value; imp.colMemory[imp.sheets[si].headers[ci]] = el.value;
    imp.actMap = {}; renderImport(root);
  }));
  root.querySelectorAll('[data-imp-game]').forEach(el => el.addEventListener('change', () => {
    imp.gameMap[el.dataset.impGame] = { to: el.value, kind: 'chosen' }; imp.actMap = {}; renderImport(root);
  }));
  root.querySelectorAll('[data-imp-act]').forEach(el => el.addEventListener('change', () => {
    imp.actMap[el.dataset.impAct] = { ...imp.actMap[el.dataset.impAct], to: el.value, kind: 'chosen' }; renderImport(root);
  }));
  root.querySelector('[data-imp-cols]').addEventListener('toggle', e => { imp.openCols = e.target.open; });
  root.querySelector('[data-imp-buyer]').addEventListener('change', e => { imp.buyer = e.target.value; renderImport(root); });
}

async function runImport(todo) {
  const btn = document.querySelector('.modal [type=submit]'); if (btn) btn.textContent = '匯入中…';
  const alias = settingJSON('import_alias');
  let newGames = 0, newActs = 0;
  // 1. 建立新遊戲
  const gameId = {};
  for (const g of [...new Set(todo.map(r => r.game))]) {
    const m = imp.gameMap[g];
    if (m.to === '__new__') {
      const created = await db.insert('games', { name: g, cover: '', cover_pos: '', sort: state.data.games.length + newGames });
      gameId[g] = created.id; newGames++;
      state.data.games.push(created);
    } else gameId[g] = +m.to.slice(3);
    alias[`g:${g}`] = m.to === '__new__' ? `id:${gameId[g]}` : m.to;
  }
  // 2. 建立新活動
  const actId = {};
  for (const r of todo) {
    if (actId[r.actKey]) continue;
    const m = imp.actMap[r.actKey], gid = gameId[r.game];
    if (m.to === '__new__') {
      const same = Object.entries(actId).find(([k]) => k.endsWith(`|${r.actName}`) && imp.actMap[k]?.to === '__new__' && gameId[imp.rows.find(x => x.actKey === k)?.game] === gid);
      if (same) { actId[r.actKey] = same[1]; continue; }
      const created = await db.insert('activities', { game_id: gid, name: r.actName, cover: '', cover_pos: '', sort: state.data.activities.filter(a => a.game_id === gid).length,
        seller_type: '', version: '', preorder: '', product_url: '', product_images: [], wanted_images: [], group_list: [] });
      actId[r.actKey] = created.id; newActs++;
      state.data.activities.push(created);
    } else actId[r.actKey] = +m.to.slice(3);
    alias[`a:${gid}:${r.actName}`] = `id:${actId[r.actKey]}`;
  }
  // 3. 新增購買紀錄
  await db.insertMany('purchases', todo.map(r => ({ ...r.row, activity_id: actId[r.actKey] })));
  // 4. 記住名稱和欄位對應，下次自動套用
  await saveSettingSilent('import_alias', alias);
  await saveSettingSilent('import_columns', imp.colMemory);
  const skipped = imp.rows.length - todo.length;
  await writeLog(`Excel 匯入：新增 ${todo.length} 筆購買紀錄${newGames ? `、${newGames} 個遊戲` : ''}${newActs ? `、${newActs} 個活動` : ''}${skipped ? `，跳過重複 ${skipped} 筆` : ''}`);
  toast(`匯入完成：新增 ${todo.length} 筆${skipped ? `，跳過重複 ${skipped} 筆` : ''}`);
}

/* =========================================================
   匯出（備份）
   ========================================================= */
// snap：雲端備份的資料（沒給就用目前的資料）；tag：檔名後面的日期
async function exportAll(snap, tag) {
  toast('準備匯出中…');
  await loadScript(LIB.xlsx);
  if (!snap && !isVenue()) { try { await fetchAll(); } catch (e) {} }
  const D = { members: [], games: [], activities: [], reminders: [], purchases: [], guide_categories: [], guides: [], ledger: [], ledger_people: [], ...(snap || state.data) };
  const gName = id => D.games.find(g => g.id === id)?.name || '';
  const actOf = id => D.activities.find(a => a.id === id);
  const gSort = id => D.games.find(g => g.id === id)?.sort ?? 0;
  const acts = [...D.activities].sort((a, b) => gSort(a.game_id) - gSort(b.game_id) || (a.sort ?? 0) - (b.sort ?? 0));
  const purchases = [...D.purchases].sort((a, b) => acts.indexOf(actOf(a.activity_id)) - acts.indexOf(actOf(b.activity_id)) || a.id - b.id);
  const sheet = (rows, widths) => { const ws = XLSX.utils.json_to_sheet(rows); ws['!cols'] = widths.map(w => ({ wch: w })); return ws; };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet(purchases.map(p => {
    const a = actOf(p.activity_id);
    return { '遊戲': gName(a?.game_id), '活動': a?.name || '', '狀態': p.status, '類型': p.trade_type, '購買者': p.buyer, '代購商': p.agent,
      '代購商連結': p.agent_url, '品項': p.item, '總金額': p.amount ?? '', '金額備註': p.amount_note, '付款時間': p.pay_date || '',
      '已付款': p.paid ? '是' : '否', '預計交貨': p.delivery_date || (p.delivery_month ? monthText(p.delivery_month) : ''), '群組': p.group_name,
      '商品圖片網址': purchaseItems(p).join('\n'), '原貼文截圖網址': purchaseShots(p).join('\n'), '備註': p.note };
  }), [14, 22, 8, 6, 8, 12, 30, 28, 8, 18, 12, 6, 14, 10, 40, 40, 30]), '購買紀錄');
  XLSX.utils.book_append_sheet(wb, sheet(acts.map(a => ({ '遊戲': gName(a.game_id), '活動': a.name, '類型': a.seller_type, '版本': a.version,
    '預購時間': a.preorder, '商品連結': a.product_url, '封面網址': a.cover, '活動商品圖片': (a.product_images || []).join('\n'),
    '自己要的商品圖片': (a.wanted_images || []).join('\n'), '群組': (a.group_list || []).join('、') })), [14, 22, 6, 6, 10, 30, 30, 40, 40, 16]), '活動');
  XLSX.utils.book_append_sheet(wb, sheet([...D.games].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)).map(g => ({ '遊戲': g.name, '封面網址': g.cover })), [20, 40]), '遊戲');
  XLSX.utils.book_append_sheet(wb, sheet(D.reminders.map(r => { const a = actOf(r.activity_id); return { '日期': r.remind_date, '提醒內容': r.title, '遊戲': gName(a?.game_id), '活動': a?.name || '' }; }), [12, 24, 14, 22]), '提醒');
  XLSX.utils.book_append_sheet(wb, sheet(D.members.map(m => ({ '編號': m.code, '名字': m.name })), [8, 12]), '成員');
  const catName = id => (D.guide_categories || []).find(c => c.id === id)?.name || '';
  XLSX.utils.book_append_sheet(wb, sheet((D.guides || []).flatMap(x => (x.battles || []).map((b, i) => ({ '遊戲': gName(x.game_id), '分類': catName(x.category_id),
    '關卡': x.title, '推薦戰力': x.power, '限制等級': x.level, '戰鬥': b.name || (x.battles.length > 1 ? `Battle ${i + 1}` : ''),
    '內容': b.content, '截圖網址': (b.images || []).join('\n') }))), [12, 12, 26, 10, 8, 18, 50, 40]), '遊戲攻略');
  const who = id => id ? ((D.ledger_people || []).find(p => p.id === id)?.name || '（已刪除）') : '未指定';
  const bal = id => (D.ledger || []).filter(x => (x.person_id || null) === id).reduce((t, x) => t + (Number(x.amount) || 0), 0);
  XLSX.utils.book_append_sheet(wb, sheet([...(D.ledger || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || a.id - b.id).map(x => ({ '日期': x.date, '誰': who(x.person_id), '項目': x.title,
    '金額': Number(x.amount), '來源': x.kind === 'purchase' ? '活動' : '手動', '記錄者': x.created_by, '備註': x.note }))
    .concat([{}], (D.ledger_people || []).map(p => ({ '日期': '', '誰': p.name, '項目': '目前餘額', '金額': bal(p.id) })),
      (D.ledger || []).some(x => !x.person_id) ? [{ '日期': '', '誰': '未指定', '項目': '目前餘額', '金額': bal(null) }] : []), [12, 10, 40, 10, 6, 8, 30]), '金錢');
  XLSX.writeFile(wb, snap ? `吃土單雲端備份_${tag}.xlsx` : `吃土單備份_${todayStr().replace(/-/g, '')}.xlsx`);
  toast('已下載備份檔');
}
