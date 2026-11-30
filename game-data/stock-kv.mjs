// KBO 주식시장(아티팩트판)용 작은 문서 저장소. 방 코드마다 문서 몇 개(games/main, g/{gid}/p/{uid}, 잠금)를 메모리에 둠.
// 화면은 window.claude.use('db') 와 같은 모양의 얇은 껍데기(stock/kv.js)로 이걸 씀. 서버를 다시 켜면 비워짐.
const ROOMS = new Map();
const MAX_ROOMS = 3000, MAX_DOCS = 60, MAX_DOC = 20000, IDLE_MS = 12 * 3600e3;
// 방 열쇠 = 게임 종류:방 코드 (team:ABCD 구단 주식, player:ABCD 선수 주식)
const okCode = c => /^[a-z]{2,10}:[A-Z0-9]{4,8}$/.test(String(c || ''));
const okPath = p => typeof p === 'string' && p.length <= 120 && /^[A-Za-z0-9_\-/]+$/.test(p) && !p.includes('//');
export class KvError extends Error {}

function room(code, make) {
  if (!okCode(code)) throw new KvError('방 코드가 이상해요.');
  let r = ROOMS.get(code);
  if (!r && make) {
    if (ROOMS.size >= MAX_ROOMS) sweep(true);
    r = { v: 1, docs: Object.create(null), locks: Object.create(null), t: Date.now(), waits: new Set() };
    ROOMS.set(code, r);
  }
  if (r) r.t = Date.now();
  return r;
}
function sweep(force) {
  const now = Date.now();
  for (const [c, r] of ROOMS) if (now - r.t > IDLE_MS || (force && now - r.t > 3600e3)) ROOMS.delete(c);
}
setInterval(sweep, 600e3).unref?.();

function bump(r) { r.v++; for (const w of r.waits) w(); r.waits.clear(); }

export function exists(code) { return okCode(code) && ROOMS.has(code); }

export function snap(code, since, res) {
  const r = room(code, true);
  const out = () => ({ v: r.v, docs: r.docs });
  if (Number(since) !== r.v) return out();
  // 바뀐 게 없으면 최대 20초 기다렸다가 돌려줌 (롱 폴링)
  return new Promise(resolve => {
    let done = false;
    const fin = () => { if (done) return; done = true; clearTimeout(tm); r.waits.delete(fin); resolve(out()); };
    const tm = setTimeout(fin, 20000);
    r.waits.add(fin);
    res && res.on('close', fin);
  });
}

export function op(code, b) {
  const r = room(code, true);
  const p = b.path;
  if (!okPath(p)) throw new KvError('주소가 이상해요.');
  if (b.op === 'set') {
    const s = JSON.stringify(b.data ?? null);
    if (s.length > MAX_DOC) throw new KvError('너무 커요.');
    if (!(p in r.docs) && Object.keys(r.docs).length >= MAX_DOCS) throw new KvError('문서가 너무 많아요.');
    r.docs[p] = JSON.parse(s); bump(r); return { v: r.v };
  }
  if (b.op === 'delete') { delete r.docs[p]; bump(r); return { v: r.v }; }
  if (b.op === 'acquire') {
    const now = Date.now(), L = r.locks[p], holder = String(b.holder || '').slice(0, 40);
    if (L && L.until > now && L.holder !== holder) return { acquired: false };
    r.locks[p] = { holder, until: now + Math.min(1500, Math.max(300, Number(b.ttlMs) || 1500)) };
    return { acquired: true };
  }
  throw new KvError('모르는 동작이에요.');
}
