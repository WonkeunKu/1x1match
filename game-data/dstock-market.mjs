// 선수 주식 매일 시세: 모두가 같은 시계를 쓰는 실시간 시장
// - 2026 정규시즌 199일(3/28~10/12, 경기 없는 날 포함)을 3배속으로 다시 틂: 실제 8시간 = 시즌 하루
// - 개장 2026-12-25 04:00 KST → 같은 날 12:00에 3/28 장 마감, 이후 매일 4·12·20시마다 하루씩 → 2027-03-01 12:00에 10/12 장으로 끝
// - 미래 시세·경기 기록은 서버에만 두고, 화면에는 지금 시장 날짜까지만 내려줌
// - 주문은 서버의 현재가로 체결. 배당은 시즌 6일마다 결산: 계좌를 볼 때마다 지난 결산을 차례로 처리함
//   (결산 사이에는 보유가 바뀌지 않으니, 장 마감 때 한꺼번에 지급한 것과 결과가 같음)
// - 계좌는 회원마다 하나(match_history '_dsacct'). 서버가 켜질 때 읽어 메모리에 두고, 주문할 때마다 저장
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import * as Accounts from './accounts.mjs';

const OPEN_AT = Date.parse(process.env.DSTOCK_OPEN_AT || '2026-12-25T04:00:00+09:00');
const DAY_MS = Number(process.env.DSTOCK_DAY_MS) || 8 * 3600e3; // 점검용으로 줄일 수 있음 (예: 60000 = 1분에 시즌 하루)
const START = 300000, DIV = 150, DLINE = 9000, DP = 6, LOG_MAX = 500, MAX_Q = 1000000;
export class MarketError extends Error { constructor(msg, extra) { super(msg); this.extra = extra || {}; } }

const RAW = JSON.parse(readFileSync(new URL('./dstock-data.json', import.meta.url), 'utf8'));
const DATES = RAW.dates, N = DATES.length;
const G2C = RAW.gdates.map(d => DATES.indexOf(d)); // 경기일 번호 → 시즌 날짜 번호
const PRICE = new Map(); // 종목 키(B1234) → 시즌 날짜별 주가 [0..N]
for (const x of RAW.p) {
  const ss = RAW.sal[x[0]]; if (!ss) continue;
  const a = []; for (let i = 0; i < ss.length; i += 2) a.push(parseInt(ss.substr(i, 2), 36) * 10);
  PRICE.set(x[3] + x[0], a);
}

/* ---------- 시계 ---------- */
const dayAt = t => t < OPEN_AT ? 0 : Math.min(N, Math.floor((t - OPEN_AT) / DAY_MS));
export function clock(t = Date.now()) {
  const day = dayAt(t), open = t >= OPEN_AT, ended = day >= N;
  return { now: t, openAt: OPEN_AT, dayMs: DAY_MS, endAt: OPEN_AT + N * DAY_MS, n: N, day, open, ended, nextAt: !open ? OPEN_AT : ended ? null : OPEN_AT + (day + 1) * DAY_MS };
}

/* ---------- 화면에 줄 시세: 지금 시장 날짜까지만 ---------- */
const cutRec = (s, w, k) => { if (!s) return s; let o = ''; for (let i = 0; i < s.length; i += w) { const c = G2C[parseInt(s.substr(i, 2), 36)]; if (c >= 0 && c < k) o += s.substr(i, w); } return o; };
let cache = null;
export function data() {
  const k = clock().day;
  if (cache && cache.day === k) return cache;
  const teams = {};
  for (const t in RAW.teams) teams[t] = [...RAW.teams[t]].map((ch, i) => G2C[i] >= 0 && G2C[i] < k ? ch : '-').join('');
  const sal = {};
  for (const id in RAW.sal) sal[id] = RAW.sal[id].slice(0, (k + 1) * 2);
  const p = RAW.p.map(x => { const y = x.slice(); y[6] = cutRec(x[6], x[3] === 'B' ? 12 : 9, k); y[9] = cutRec(x[9], 4, k); return y; });
  const json = JSON.stringify({ day: k, dates: DATES, gdates: RAW.gdates, teams, p, sal });
  cache = { day: k, json, gz: gzipSync(json), etag: '"ds' + k + '-' + createHash('sha1').update(json).digest('base64url').slice(0, 10) + '"' };
  return cache;
}

/* ---------- 계좌 ---------- */
const ACC = new Map(); // user_id → { cash, hold:{키:{q,cost,w}}, div, log:[], pd(배당을 처리한 날짜), at, trades }
let ready = null;
const norm = r => ({ cash: Number(r.cash) || 0, hold: r.hold && typeof r.hold === 'object' ? r.hold : {}, div: Number(r.div) || 0, log: Array.isArray(r.log) ? r.log : [], pd: Number(r.pd) || 0, at: Number(r.at) || Date.now(), trades: Number(r.trades) || 0 });
function load() {
  if (!ready) ready = (async () => {
    for (const r of await Accounts.dstockAccounts()) { const id = Number(r.user_id); if (id && r.result && !ACC.has(id)) ACC.set(id, norm(r.result)); }
  })().catch(e => { ready = null; throw e; });
  return ready;
}
const clone = a => JSON.parse(JSON.stringify(a));
const divOk = (pr, end) => { for (let i = end - DP + 1; i <= end; i++) if (!(pr[i] >= DLINE)) return false; return true; };
// 지난 결산(시즌 6·12·…일)을 차례로 처리. 결산 구간 시작부터 계속 들고 있던 수량(w)에 1주당 150원
function settle(a, k) {
  for (let s = (Math.floor(a.pd / DP) + 1) * DP; s <= k; s += DP) {
    for (const [key, h] of Object.entries(a.hold)) {
      const w = Math.min(h.w || 0, h.q), pr = PRICE.get(key);
      if (w > 0 && pr && divOk(pr, s)) { const amt = w * DIV; a.cash += amt; a.div += amt; a.log.push({ d: s, k: key, q: w, p: DIV, v: 1 }); }
      h.w = h.q;
    }
  }
  if (k > a.pd) a.pd = k;
  if (a.log.length > LOG_MAX) a.log = a.log.slice(-LOG_MAX);
  return a;
}
const worth = (a, k) => a.cash + Object.entries(a.hold).reduce((s, [key, h]) => s + h.q * ((PRICE.get(key) || [])[k] || 0), 0);
const view = a => ({ cash: a.cash, hold: a.hold, div: a.div, log: a.log });

// 한 사람의 주문은 한 줄로 세워 차례로 처리
const Q = new Map();
function queue(id, fn) {
  const run = (Q.get(id) || Promise.resolve()).catch(() => {}).then(fn);
  Q.set(id, run);
  run.finally(() => { if (Q.get(id) === run) Q.delete(id); }).catch(() => {});
  return run;
}

// 회원이 처음 들어오면 30만 원 계좌를 열어 줌
async function mine(user) {
  await load();
  const id = Number(user.id), k = clock().day;
  let a = ACC.get(id);
  if (!a) {
    a = { cash: START, hold: {}, div: 0, log: [], pd: k, at: Date.now(), trades: 0 };
    ACC.set(id, a);
    Accounts.dstockPutAccount(id, a).catch(e => console.error('dstock join save failed', e.message));
  }
  return settle(a, k);
}

export async function account(user) {
  const c = clock();
  if (!user || Accounts.accountsOff()) return { clock: c, login: false };
  return { clock: c, login: true, nickname: user.nickname, acct: view(await mine(user)) };
}

export async function order(user, b) {
  if (!user) throw new MarketError('로그인하면 30만 원 계좌가 열려요.');
  if (Accounts.accountsOff()) throw new MarketError('지금은 주문할 수 없어요.');
  const key = String(b.key || ''), pr = PRICE.get(key), side = b.side === 's' ? 's' : 'b', q = Math.floor(Number(b.q));
  if (!pr) throw new MarketError('없는 종목이에요.');
  if (!(q >= 1 && q <= MAX_Q)) throw new MarketError('수량을 확인해 주세요.');
  const id = Number(user.id);
  await mine(user);
  return queue(id, async () => {
    const c = clock(), k = c.day;
    if (!c.open) throw new MarketError('아직 개장 전이에요.', { clock: c });
    if (c.ended) throw new MarketError('시즌이 끝나서 더 사고팔 수 없어요.', { clock: c });
    if (b.day != null && Number(b.day) !== k) throw new MarketError('새 주가가 나왔어요. 가격을 확인하고 다시 주문해 주세요.', { stale: true, clock: c });
    const a = settle(clone(ACC.get(id)), k), price = pr[k];
    if (side === 'b') {
      if (q * price > a.cash) throw new MarketError('주문 가능 금액이 부족해요.');
      a.cash -= q * price;
      const h = a.hold[key] || (a.hold[key] = { q: 0, cost: 0, w: 0 });
      h.q += q; h.cost += q * price;
      if (k % DP === 0) h.w = (h.w || 0) + q; // 결산 구간 첫 장에 산 수량은 이번 구간 배당 대상
    } else {
      const h = a.hold[key];
      if (!h || h.q < q) throw new MarketError('보유 수량보다 많아요.');
      a.cash += q * price; h.cost -= h.cost * q / h.q; h.q -= q; h.w = Math.min(h.w || 0, h.q);
      if (!h.q) delete a.hold[key];
    }
    a.log.push({ d: k, k: key, q, p: price, b: side === 'b' ? 1 : 0, t: Date.now() });
    if (a.log.length > LOG_MAX) a.log = a.log.slice(-LOG_MAX);
    a.trades++;
    await Accounts.dstockPutAccount(id, a); // 저장이 끝나야 체결
    ACC.set(id, a);
    return { clock: c, acct: view(a), price };
  });
}

/* ---------- 순위: 모두 같은 시장 날짜 기준 총자산 ---------- */
let names = { at: 0, map: new Map(), asked: new Set() };
export async function ranking(user) {
  await load();
  const c = clock(), k = c.day, me = user ? Number(user.id) : null;
  if (me && !ACC.has(me) && !Accounts.accountsOff()) await mine(user);
  const ids = [...ACC.keys()];
  if (Date.now() - names.at > 5 * 60e3 || ids.some(id => !names.asked.has(id))) names = { at: Date.now(), map: await Accounts.dstockNames(ids), asked: new Set(ids) };
  const all = ids.filter(id => names.map.has(id)).map(id => {
    const a = settle(ACC.get(id), k);
    return { name: names.map.get(id), total: Math.round(worth(a, k)), div: a.div, at: a.at, me: id === me };
  }).sort((x, y) => y.total - x.total || x.at - y.at);
  all.forEach((r, i) => { r.rank = i + 1; delete r.at; });
  const rows = all.slice(0, 100), my = all.find(r => r.me);
  if (my && my.rank > 100) rows.push(my);
  return { clock: c, count: all.length, rows };
}
