/*
 * 게임 강화·직작 손익 시뮬레이터 — 계산 엔진
 * ---------------------------------------------------------------
 * 외부 라이브러리 없이 브라우저에서만 계산합니다(서버·유료 API 0원).
 *
 * 모델(마르코프 체인)
 *   상태 s = 현재 강화 단계. 한 번 시도할 때
 *     - 성공 확률 pS : s → s+1 (목표 T에 닿으면 종료)
 *     - 유지 확률 pH : s → s
 *     - 하락 확률 pD : s → max(하락 바닥, s-1)
 *     - 파괴 확률 pX : 복구비 D를 내고 → r (고정 복구 단계 또는 s 그대로)
 *   기댓값 E[s] 는 다음 선형연립방정식을 풀어 정확히 계산합니다.
 *     E[T] = 0
 *     E[s] = c_s + pS·E[s+1] + pH·E[s] + pD·E[drop] + pX·(D + E[r])
 *   같은 행렬로 기대 시도 횟수, 기대 파괴 횟수도 구하고,
 *   '파괴 없이 목표에 닿을 확률' g[s] 를 따로 풀어 파괴 확률 = 1 − g[start] 를 구합니다.
 *
 * 분포(상위 10% / 중간값 / 하위 10%)는 몬테카를로 시뮬레이션으로 구합니다.
 */
(function (global) {
  'use strict';

  var EPS = 1e-12;
  var MAX_STATES = 140;

  /* ---------- 숫자 유틸 ---------- */
  function isNum(v) {
    return typeof v === 'number' && isFinite(v);
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  /* ---------- 가우스 소거법(부분 피벗) ---------- */
  function solveLinear(A, b) {
    var n = b.length;
    var M = new Array(n);
    for (var i = 0; i < n; i++) {
      var row = new Array(n + 1);
      for (var j = 0; j < n; j++) row[j] = A[i][j];
      row[n] = b[i];
      M[i] = row;
    }
    for (var c = 0; c < n; c++) {
      var piv = c;
      var best = Math.abs(M[c][c]);
      for (var r = c + 1; r < n; r++) {
        var v = Math.abs(M[r][c]);
        if (v > best) { best = v; piv = r; }
      }
      if (!(best > EPS)) return null;
      if (piv !== c) { var tmp = M[c]; M[c] = M[piv]; M[piv] = tmp; }
      var diag = M[c][c];
      for (var rr = c + 1; rr < n; rr++) {
        var f = M[rr][c] / diag;
        if (f === 0) continue;
        for (var k = c; k <= n; k++) M[rr][k] -= f * M[c][k];
      }
    }
    var x = new Array(n);
    for (var r2 = n - 1; r2 >= 0; r2--) {
      var s = M[r2][n];
      for (var k2 = r2 + 1; k2 < n; k2++) s -= M[r2][k2] * x[k2];
      x[r2] = s / M[r2][r2];
    }
    return x;
  }

  /* ---------- 설정 정리 · 검증 ----------
   * cfg: {
   *   start, target, floor, restartMode: 'fixed' | 'same', restart,
   *   baseCost, destroyCost, itemPrice, cashPer100m,
   *   stages: [{ stage, succ, hold, drop, dest, mult }, ...]
   * }
   * 단위: 비용은 모두 '만 메소', cashPer100m 은 '원'.
   */
  function prepare(cfg) {
    if (!cfg || typeof cfg !== 'object') return { ok: false, error: '설정이 비어 있어요.' };

    var start = Number(cfg.start);
    var target = Number(cfg.target);
    if (!Number.isInteger(start) || !Number.isInteger(target)) {
      return { ok: false, error: '현재 단계와 목표 단계는 정수로 입력해 주세요.' };
    }
    if (start < 0 || target < 0) return { ok: false, error: '단계는 0 이상이어야 합니다.' };
    if (target <= start) return { ok: false, error: '목표 단계는 현재 단계보다 높아야 계산할 수 있어요.' };
    if (target - start > MAX_STATES) return { ok: false, error: '한 번에 계산할 수 있는 단계 차이를 넘었습니다(최대 ' + MAX_STATES + ').' };

    var floorIn = Number(cfg.floor);
    if (!isNum(floorIn) || !Number.isInteger(floorIn) || floorIn < 0) {
      return { ok: false, error: '하락 최저 단계(바닥)는 0 이상의 정수로 입력해 주세요.' };
    }
    var mode = cfg.restartMode === 'same' ? 'same' : 'fixed';
    var restart = null;
    if (mode === 'fixed') {
      restart = Number(cfg.restart);
      if (!Number.isInteger(restart) || restart < 0) {
        return { ok: false, error: '파괴 후 복구 단계는 0 이상의 정수로 입력해 주세요.' };
      }
      if (restart >= target) {
        return { ok: false, error: '파괴 후 복구 단계는 목표 단계보다 낮아야 합니다.' };
      }
    }

    var baseCost = Number(cfg.baseCost);
    var destroyCost = Number(cfg.destroyCost);
    var itemPrice = Number(cfg.itemPrice);
    var cashPer100m = Number(cfg.cashPer100m);
    if (!isNum(baseCost) || baseCost < 0) return { ok: false, error: '기준 1회 강화 비용을 0 이상의 숫자로 입력해 주세요.' };
    if (!isNum(destroyCost) || destroyCost < 0) return { ok: false, error: '파괴 복구 비용(노작가)을 0 이상의 숫자로 입력해 주세요.' };
    if (!isNum(itemPrice) || itemPrice < 0) return { ok: false, error: '경매장 완제품 시세를 0 이상의 숫자로 입력해 주세요.' };
    if (!isNum(cashPer100m) || cashPer100m < 0) return { ok: false, error: '재화 1억당 현금 시세를 0 이상의 숫자로 입력해 주세요.' };

    var dropFloor = Math.min(floorIn, start);
    var tableMin = mode === 'fixed' ? Math.min(dropFloor, restart) : dropFloor;

    var byStage = {};
    var stages = Array.isArray(cfg.stages) ? cfg.stages : [];
    for (var i = 0; i < stages.length; i++) {
      var st = stages[i];
      if (st && Number.isInteger(Number(st.stage))) byStage[Number(st.stage)] = st;
    }

    var rows = {};
    for (var s = tableMin; s < target; s++) {
      var raw = byStage[s];
      if (!raw) {
        return { ok: false, error: (s + '→' + (s + 1)) + '단계 확률표가 없습니다. 프리셋을 다시 불러와 주세요.' };
      }
      var succ = Number(raw.succ), hold = Number(raw.hold), drop = Number(raw.drop), dest = Number(raw.dest), mult = Number(raw.mult);
      if (!isNum(succ) || !isNum(hold) || !isNum(drop) || !isNum(dest) || !isNum(mult) ||
          succ < 0 || hold < 0 || drop < 0 || dest < 0 || mult < 0) {
        return { ok: false, error: (s + '→' + (s + 1)) + '단계 확률표 값을 0 이상의 숫자로 입력해 주세요.' };
      }
      var total = succ + hold + drop + dest;
      if (!(total > 0)) {
        return { ok: false, error: (s + '→' + (s + 1)) + '단계 확률의 합이 0입니다. 확률을 입력해 주세요.' };
      }
      rows[s] = {
        stage: s,
        pS: succ / total,
        pH: hold / total,
        pD: drop / total,
        pX: dest / total,
        rawSucc: succ, rawHold: hold, rawDrop: drop, rawDest: dest,
        total: total,
        normalized: Math.abs(total - 100) > 0.05,
        cost: baseCost * mult,
        mult: mult
      };
    }

    return {
      ok: true,
      start: start, target: target, floorIn: floorIn, dropFloor: dropFloor, tableMin: tableMin,
      mode: mode, restart: mode === 'fixed' ? restart : null,
      baseCost: baseCost, destroyCost: destroyCost, itemPrice: itemPrice, cashPer100m: cashPer100m,
      rows: rows
    };
  }

  /* ---------- 마르코프 체인 정확 계산 ---------- */
  function analyze(cfg) {
    var ch = prepare(cfg);
    if (!ch.ok) return ch;

    var T = ch.target, F = ch.tableMin, DF = ch.dropFloor;
    var n = T - F;

    function zeros() { var a = new Array(n); for (var i = 0; i < n; i++) { a[i] = new Array(n); for (var j = 0; j < n; j++) a[i][j] = 0; } return a; }

    var A = zeros();          // 비용·시도·파괴 기댓값용
    var bCost = new Array(n), bAtt = new Array(n), bDes = new Array(n);
    var A2 = zeros();         // 파괴 없이 도달할 확률용
    var b2 = new Array(n);

    for (var i = 0; i < n; i++) { bCost[i] = 0; bAtt[i] = 1; bDes[i] = 0; b2[i] = 0; }

    for (var s = F; s < T; s++) {
      var i = s - F;
      var r = ch.rows[s];
      A[i][i] += 1;
      A2[i][i] += 1;

      // 성공
      if (r.pS > 0) {
        if (s + 1 < T) { A[i][s + 1 - F] -= r.pS; A2[i][s + 1 - F] -= r.pS; }
        else { b2[i] += r.pS; } // g[T] = 1
      }
      // 유지
      A[i][i] -= r.pH;
      A2[i][i] -= r.pH;
      // 하락
      if (r.pD > 0) {
        var d = Math.max(DF, s - 1);
        if (d === s) { A[i][i] -= r.pD; A2[i][i] -= r.pD; }
        else { A[i][d - F] -= r.pD; A2[i][d - F] -= r.pD; }
      }
      // 파괴 → 복구
      if (r.pX > 0) {
        var rr = ch.mode === 'same' ? s : ch.restart;
        if (rr >= T) { /* 이론상 없음(검증됨) */ }
        else if (rr === s) A[i][i] -= r.pX;
        else A[i][rr - F] -= r.pX;
        bCost[i] += r.cost + r.pX * ch.destroyCost;
        bDes[i] += r.pX;
      } else {
        bCost[i] += r.cost;
      }
    }

    var ev = solveLinear(A, bCost);
    var att = solveLinear(A, bAtt);
    var des = solveLinear(A, bDes);
    if (!ev || !att || !des) {
      return { ok: false, error: '이 확률표로는 목표 단계에 도달할 수 없어요. 성공 확률을 확인해 주세요.' };
    }
    var g = solveLinear(A2, b2);

    var i0 = ch.start - F;
    var pNoDestroy = g ? clamp(g[i0], 0, 1) : NaN;
    if (!isNum(pNoDestroy)) {
      return { ok: false, error: '파괴 확률을 계산할 수 없습니다. 확률표를 확인해 주세요.' };
    }

    var warn = false;
    for (var s2 = ch.start; s2 < T; s2++) if (ch.rows[s2].normalized) warn = true;

    return {
      ok: true,
      chain: ch,
      ev: ev[i0],
      attempts: att[i0],
      destroys: des[i0],
      destroyCostTotal: des[i0] * ch.destroyCost,
      pNoDestroy: pNoDestroy,
      pDestroy: clamp(1 - pNoDestroy, 0, 1),
      tableNormalized: warn
    };
  }

  /* ---------- 몬테카를로 시뮬레이션 ---------- */
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function quantile(sorted, p) {
    var n = sorted.length;
    if (!n) return NaN;
    var idx = p * (n - 1);
    var lo = Math.floor(idx), hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  function monteCarlo(cfg, trials, rng) {
    var ch = prepare(cfg);
    if (!ch.ok) return ch;

    var random = typeof rng === 'function' ? rng : Math.random;
    var n = Math.floor(Number(trials));
    if (!isNum(n)) n = 30000;
    n = clamp(n, 500, 200000);

    var start = ch.start, T = ch.target, DF = ch.dropFloor;
    var R = (ch.mode === 'same') ? null : ch.restart;

    var costs = new Float64Array(n);
    var attemptsSum = 0, destroysSum = 0, destroyTrials = 0, failed = 0;
    var LIMIT = 2000000;

    for (var t = 0; t < n; t++) {
      var lvl = start, cost = 0, att = 0, des = 0;
      while (lvl < T && att < LIMIT) {
        var r = ch.rows[lvl];
        cost += r.cost;
        att++;
        var x = random();
        if (x < r.pS) {
          lvl++;
        } else if (x < r.pS + r.pH) {
          /* 유지 */
        } else if (x < r.pS + r.pH + r.pD) {
          var d = Math.max(DF, lvl - 1);
          lvl = d;
        } else {
          des++;
          cost += ch.destroyCost;
          lvl = R === null ? lvl : R;
        }
      }
      if (lvl < T) failed++;
      costs[t] = cost;
      attemptsSum += att;
      destroysSum += des;
      if (des > 0) destroyTrials++;
    }

    costs.sort();
    var mean = 0;
    for (var k = 0; k < n; k++) mean += costs[k];
    mean /= n;

    return {
      ok: true,
      trials: n,
      mean: mean,
      p10: quantile(costs, 0.10),
      p50: quantile(costs, 0.50),
      p90: quantile(costs, 0.90),
      attemptsMean: attemptsSum / n,
      destroysMean: destroysSum / n,
      destroyRate: destroyTrials / n,
      failed: failed
    };
  }

  /* ---------- 표시 형식 ---------- */

  // 입력: 만 메소. 예) 12345.6 → "1억 2,346만 메소"
  function formatMeso(man) {
    if (!isNum(man)) return '—';
    var sign = man < 0 ? '-' : '';
    var v = Math.abs(man);
    if (v < 1) return sign + Math.round(v * 10000).toLocaleString('ko-KR') + ' 메소';
    v = Math.round(v);
    if (v < 10000) return sign + v.toLocaleString('ko-KR') + '만 메소';
    if (v < 100000000) {
      var eok = Math.floor(v / 10000), rem = v % 10000;
      return sign + eok.toLocaleString('ko-KR') + '억' + (rem ? ' ' + rem.toLocaleString('ko-KR') + '만' : '') + ' 메소';
    }
    var jo = Math.floor(v / 100000000), remEok = Math.floor((v % 100000000) / 10000);
    if (jo >= 10000) {
      var gyeong = Math.floor(jo / 10000), remJo = jo % 10000;
      return sign + gyeong.toLocaleString('ko-KR') + '경' + (remJo ? ' ' + remJo.toLocaleString('ko-KR') + '조' : '') + ' 메소';
    }
    return sign + jo.toLocaleString('ko-KR') + '조' + (remEok ? ' ' + remEok.toLocaleString('ko-KR') + '억' : '') + ' 메소';
  }

  // 만 메소 × (1억당 현금) → 원
  function toWon(man, wonPer100m) {
    if (!isNum(man) || !isNum(wonPer100m)) return NaN;
    return (man / 10000) * wonPer100m;
  }

  // 입력: 원
  function formatWon(won) {
    if (!isNum(won)) return '—';
    var sign = won < 0 ? '-' : '';
    var v = Math.abs(won);
    if (v < 1000000) return sign + Math.round(v).toLocaleString('ko-KR') + '원';
    if (v < 100000000) return sign + Math.round(v / 10000).toLocaleString('ko-KR') + '만 원';
    var eok = Math.floor(v / 100000000);
    var man = Math.round((v - eok * 100000000) / 10000);
    if (man >= 10000) { eok += 1; man = 0; }
    if (eok >= 10000) {
      var jo = Math.floor(eok / 10000);
      var rem = eok % 10000;
      return sign + jo.toLocaleString('ko-KR') + '조' + (rem ? ' ' + rem.toLocaleString('ko-KR') + '억' : '') + ' 원';
    }
    return sign + eok.toLocaleString('ko-KR') + '억' + (man ? ' ' + man.toLocaleString('ko-KR') + '만' : '') + ' 원';
  }

  function formatPct(x, digits) {
    if (!isNum(x)) return '—';
    var d = digits === undefined ? 1 : digits;
    return (x * 100).toFixed(d) + '%';
  }

  function formatCount(x) {
    if (!isNum(x)) return '—';
    if (x >= 100) return Math.round(x).toLocaleString('ko-KR');
    if (x >= 10) return x.toFixed(1);
    return x.toFixed(2);
  }

  function formatNumber(x, digits) {
    if (!isNum(x)) return '—';
    var d = digits === undefined ? 4 : digits;
    return String(Number(x.toFixed(d)));
  }

  /* ---------- 완제품 대비 손익 판정 ---------- */
  function compare(ev, price) {
    if (!isNum(ev) || !isNum(price) || price <= 0) {
      return { kind: 'none', diff: NaN, pct: NaN };
    }
    var diff = ev - price; // 양수 → 직작이 더 비쌈(완제품 유리)
    var pct = Math.abs(diff) / price * 100;
    var kind;
    if (pct < 1.5) kind = 'similar';
    else if (diff > 0) kind = 'buy';
    else kind = 'craft';
    return { kind: kind, diff: diff, pct: pct };
  }

  global.EnhanceEngine = {
    prepare: prepare,
    analyze: analyze,
    monteCarlo: monteCarlo,
    mulberry32: mulberry32,
    compare: compare,
    formatMeso: formatMeso,
    formatWon: formatWon,
    formatPct: formatPct,
    formatCount: formatCount,
    formatNumber: formatNumber,
    toWon: toWon
  };
})(typeof window !== 'undefined' ? window : globalThis);
