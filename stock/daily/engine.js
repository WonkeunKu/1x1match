/* 가격 엔진: 2025 평균 랠리픽 점수로 시가, 2026 매일 랠리픽 점수로 변동. 실제 연봉·계약은 쓰지 않음 */
const ENGINE = (() => {
  const DEF_PRICE = 7000, CAP = 0.30, FLOOR = 500;
  const r10 = x => Math.round(x / 10) * 10;
  const ipTxt = o => { const w = Math.floor(o / 3), f = o % 3; return (w || !f ? w : '') + (f ? (f === 1 ? '⅓' : '⅔') : ''); };
  // 경기 기록 문자열 풀기: 타자 12자(날짜2+10항목), 투수 9자(날짜2+6항목+결과)
  function decode(k, s) {
    const w = k === 'B' ? 12 : 9, g = {};
    for (let i = 0; i < s.length; i += w) {
      const d = parseInt(s.substr(i, 2), 36);
      let a;
      if (k === 'B') a = [...s.substr(i + 2, 10)].map(c => parseInt(c, 36));
      else a = [...s.substr(i + 2, 6)].map(c => parseInt(c, 36)).concat(s[i + 8] === '-' ? '' : s[i + 8]);
      if (g[d]) g[d] = g[d].map((v, j) => typeof v === 'string' ? v + a[j] : v + a[j]); else g[d] = a;
    }
    return g;
  }
  function batLine(a) {
    const [ab, h, d2, d3, hr, bb, hbp, sf, rbi, sb] = a;
    const s = [`${ab}타수 ${h}안타`];
    if (hr) s.push(`${hr}홈런`); else if (d2 + d3) s.push(`${d2 + d3}장타`);
    if (rbi) s.push(`${rbi}타점`); if (bb + hbp) s.push(`${bb + hbp}사사구`); if (sb) s.push(`${sb}도루`);
    return s.join(' ');
  }
  function pitLine(a) {
    const [outs, h, bb, hbp, so, er, dec] = a;
    const d = [...dec].map(c => ({ W: '승', L: '패', S: '세이브', H: '홀드' })[c]).filter(Boolean).join('·');
    return `${ipTxt(outs)}이닝 ${er}자책 ${so}삼진` + (d ? ` · ${d}` : '');
  }
  // 랠리픽 점수 풀기: 4자씩(날짜 2 + (점수×2+40) 2), 36진법
  function decodeScore(s) {
    const g = {};
    for (let i = 0; i < s.length; i += 4) g[parseInt(s.substr(i, 2), 36)] = (parseInt(s.substr(i + 2, 2), 36) - 40) / 2;
    return g;
  }
  // 주가 = (기대 랠리픽 점수 + 5) × 1,000원. 경기한 날마다 기대 점수를 그날 점수 쪽으로 10% 옮김
  const W = 0.1, OFF = 5, K = 1000, DEF_EXP = 2;
  function run(exp0, scores, n) {
    let x = exp0 == null ? DEF_EXP : exp0;
    let price = Math.max(FLOOR, (x + OFF) * K);
    const series = [r10(price)], info = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const s = scores[i];
      if (s != null) {
        const prev = price, before = x;
        let np = Math.max(FLOOR, (x + (s - x) * W + OFF) * K), capped = 0;
        if (np > prev * (1 + CAP)) { np = prev * (1 + CAP); capped = 1; }
        if (np < prev * (1 - CAP)) { np = Math.max(FLOOR, prev * (1 - CAP)); capped = -1; }
        price = np; x = price / K - OFF;
        info[i] = { s, exp: before, capped };
      }
      series.push(r10(price));
    }
    return { series, info };
  }
  const lineOf = (k, a) => a ? (k === 'B' ? batLine(a) : pitLine(a)) : '';
  return { run, decode, decodeScore, lineOf, ipTxt, DEF_PRICE, DEF_EXP, W, OFF, K };
})();
if (typeof module !== 'undefined') module.exports = ENGINE;
