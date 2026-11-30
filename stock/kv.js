// KBO 주식시장(아티팩트판)을 사이트에서 그대로 돌리기 위한 껍데기.
// 아티팩트가 쓰는 window.claude.use('db' | 'user' | 'room')를 사이트 서버(/api/stock/방코드)로 이어 줌.
// 같은 방 코드(?r=XXXX) 주소를 연 사람끼리 같은 게임을 보고, 플레이어(최대 4명) 또는 관전자로 들어감.
(function () {
  const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const gen = () => Array.from({ length: 4 }, () => ABC[Math.floor(Math.random() * ABC.length)]).join('');
  const qs = new URLSearchParams(location.search);
  let code = (qs.get('r') || '').toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(code)) { code = gen(); history.replaceState(null, '', location.pathname + '?r=' + code + location.hash); }
  let uid = null;
  try { uid = localStorage.getItem('kbo-stock-uid'); } catch (e) {}
  if (!uid) { uid = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); try { localStorage.setItem('kbo-stock-uid', uid); } catch (e) {} }

  const NS = (document.currentScript && document.currentScript.dataset.ns) || '';
  const API = '/api/stock/' + (NS ? NS + '/' : '') + code;
  const clone = x => x === undefined ? undefined : JSON.parse(JSON.stringify(x));
  let V = 0, docs = {}, loaded = false, failed = false;
  const pend = new Map(); // 아직 서버에 안 닿은 내 쓰기 (path → data | null(삭제))
  const L = new Set(), E = new Set();
  let readyRes; const ready = new Promise(r => readyRes = r);
  const view = () => { const d = Object.assign({}, docs); for (const [p, x] of pend) { if (x === null) delete d[p]; else d[p] = x; } return d; };
  const notify = () => setTimeout(() => L.forEach(f => { try { f(); } catch (e) { console.error(e); } }), 0);
  const md = { fromCache: false, hasPendingWrites: false };
  const sd = (D, p) => ({ id: p.split('/').pop(), exists: p in D, data: () => clone(D[p]), metadata: md });
  const kids = (D, c) => Object.keys(D).filter(p => p.startsWith(c + '/') && p.split('/').length === c.split('/').length + 1).sort();
  const qsnap = (D, c) => { const d = kids(D, c).map(p => sd(D, p)); return { docs: d, size: d.length, empty: !d.length, docChanges: () => [], metadata: md }; };

  async function loop() {
    for (;;) {
      try {
        const r = await fetch(API + '?v=' + V, { cache: 'no-store' });
        if (!r.ok) throw new Error('http ' + r.status);
        const j = await r.json();
        if (j.v !== V) { V = j.v; docs = j.docs || {}; notify(); }
        if (!loaded) { loaded = true; readyRes(); }
        failed = false;
      } catch (e) {
        if (!failed) { failed = true; if (!loaded) E.forEach(f => { try { f(e); } catch (x) {} }); }
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }
  async function post(body) {
    const r = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'failed'); e.code = 'unavailable'; throw e; }
    return j;
  }
  async function write(p, data) {
    pend.set(p, data); notify();
    try { await post(data === null ? { op: 'delete', path: p } : { op: 'set', path: p, data }); }
    finally { if (pend.get(p) === data) { pend.delete(p); if (data !== null) docs[p] = data; else delete docs[p]; } }
  }
  const sub = (fn, err) => { L.add(fn); if (err) E.add(err); if (loaded) setTimeout(fn, 0); return () => { L.delete(fn); if (err) E.delete(err); }; };

  const doc = p => ({
    id: p.split('/').pop(), path: p,
    get: async () => { await ready; return sd(view(), p); },
    set: async d => write(p, clone(d)),
    update: async d => { await ready; return write(p, Object.assign(clone(view()[p]) || {}, clone(d))); },
    delete: async () => write(p, null),
    acquire: async o => post({ op: 'acquire', path: p, holder: (o && o.holder) || uid, ttlMs: (o && o.ttlMs) || 4000 }),
    onSnapshot: (n, err) => sub(() => n(sd(view(), p)), err),
  });
  const collection = c => ({
    path: c, doc: id => doc(c + '/' + id),
    get: async () => { await ready; return qsnap(view(), c); },
    onSnapshot: (n, err) => sub(() => n(qsnap(view(), c)), err),
  });
  const db = { doc, collection };
  const user = { id: async () => uid, isOwner: async () => false, can: async () => true };
  loop();
  window.claude = { use: async n => n === 'db' ? db : n === 'user' ? user : null };

  // 머리말 아래 작은 줄: 홈 · 방 코드 · 초대 링크 복사 · 새 방
  const css = `.kvbar{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:4px;font-size:12px;color:var(--chalk-dim,#a7bcb2)}
  .kvbar a,.kvbar button{color:inherit;background:none;border:0;padding:0;font:inherit;cursor:pointer;text-decoration:none}
  .kvbar a:hover,.kvbar button:hover{color:var(--chalk,#f1eee4)}
  .kvbar b{font-family:var(--f-mono,monospace);color:var(--amber,#f3b641);letter-spacing:.08em}
  .kvbar .sep{opacity:.4}
  .kvjoin{display:inline-flex;align-items:center;gap:4px}
  .kvbar input{width:7.5em;background:var(--board,#10302a);border:1px solid var(--line,rgba(241,238,228,.14));border-radius:4px;color:var(--chalk,#f1eee4);font:600 12px var(--f-mono,monospace);letter-spacing:.08em;padding:2px 6px;text-transform:uppercase}
  .kvbar input::placeholder{letter-spacing:0;font-family:var(--f-body,sans-serif);font-weight:400;color:rgba(241,238,228,.4);text-transform:none}
  .kvbar .kvgo{border:1px solid var(--line,rgba(241,238,228,.14));border-radius:4px;padding:2px 8px;background:var(--board-2,#163d35)}
  .kvmsg{color:var(--red,#e8604a)}
  @media (orientation:portrait),(max-width:760px){body.fluid .kvbar{display:none}}`;
  function bar() {
    const h = document.querySelector('.top>div:first-child'); if (!h || document.querySelector('.kvbar')) return;
    const s = document.createElement('style'); s.textContent = css; document.head.appendChild(s);
    const d = document.createElement('div'); d.className = 'kvbar';
    d.innerHTML = `<a href="/#baseball">← 홈</a><span class="sep">·</span><span>방 <b>${code}</b></span><span class="sep">·</span><button type="button" id="kvCopy">초대 링크 복사</button><span class="sep">·</span><button type="button" id="kvNew">새 방</button><span class="sep">·</span><form class="kvjoin" id="kvJoin" autocomplete="off"><input id="kvCode" maxlength="8" placeholder="초대 코드 입력" aria-label="초대 코드" inputmode="text" autocapitalize="characters" spellcheck="false"><button type="submit" class="kvgo">입장</button><span class="kvmsg" id="kvMsg" aria-live="polite"></span></form>`;
    h.appendChild(d);
    const link = location.origin + location.pathname + '?r=' + code;
    d.querySelector('#kvCopy').onclick = async e => {
      const b = e.currentTarget;
      try { await navigator.clipboard.writeText(link); b.textContent = '복사했어요'; }
      catch (x) { prompt('이 주소를 친구에게 보내 주세요', link); }
      setTimeout(() => b.textContent = '초대 링크 복사', 1800);
    };
    d.querySelector('#kvJoin').onsubmit = async e => {
      e.preventDefault();
      const c = d.querySelector('#kvCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, ''), msg = d.querySelector('#kvMsg');
      if (!/^[A-Z0-9]{4,8}$/.test(c)) { msg.textContent = '코드를 확인해 주세요'; return; }
      if (c === code) { msg.textContent = '지금 이 방이에요'; return; }
      try {
        const j = await (await fetch('/api/stock/' + (NS ? NS + '/' : '') + c + '?peek=1', { cache: 'no-store' })).json();
        if (!j.exists) { msg.textContent = '없는 방이에요'; return; }
      } catch (x) { msg.textContent = '연결을 확인해 주세요'; return; }
      location.href = location.pathname + '?r=' + c;
    };
    d.querySelector('#kvCode').oninput = () => { d.querySelector('#kvMsg').textContent = ''; };
    d.querySelector('#kvNew').onclick = () => { location.href = location.pathname + '?r=' + gen(); };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bar); else bar();
})();
