/*
 * 게임 강화·직작 손익 시뮬레이터 — UI 로직
 * 화면 렌더링 · 프리셋 · 확률표 편집 · 강화 시뮬레이터 · 그래프
 */
(function () {
  'use strict';

  var E = window.EnhanceEngine;
  var P = window.EnhancePresets;
  var PRESETS = P.presets;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var state = null;        // 현재 설정(강화 조건 + 표 + 시세)
  var lastResult = null;   // { res, mc }
  var recalcTimer = null;  // 디바운스 타이머
  var recalcCount = 0;

  var sim = null;          // 시뮬레이터 상태
  var autoTimer = null;
  var autoRunning = false;

  /* ================================================================
   *  설정(표) 관리
   * ================================================================ */

  function tableMinOf(cfg) {
    var f = Math.floor(Number(cfg.floor));
    if (!isFinite(f)) return NaN;
    var dropFloor = Math.min(f, cfg.start);
    if (cfg.restartMode === 'fixed') {
      var r = Math.floor(Number(cfg.restart));
      if (!isFinite(r)) return NaN;
      return Math.min(dropFloor, r);
    }
    return dropFloor;
  }

  function fallbackRow(stage, out, famRows) {
    for (var d = 1; d < 220; d++) {
      var cands = [stage - d, stage + d];
      for (var i = 0; i < 2; i++) {
        var c = cands[i];
        if (c < 0) continue;
        if (famRows[c]) {
          return { stage: stage, succ: famRows[c].succ, hold: famRows[c].hold, drop: famRows[c].drop, dest: famRows[c].dest, mult: famRows[c].mult };
        }
        for (var j = out.length - 1; j >= 0; j--) {
          if (out[j].stage === c) {
            return { stage: stage, succ: out[j].succ, hold: out[j].hold, drop: out[j].drop, dest: out[j].dest, mult: out[j].mult };
          }
        }
      }
    }
    return { stage: stage, succ: 50, hold: 50, drop: 0, dest: 0, mult: 1 };
  }

  // min..target-1 구간의 확률표 배열을 만든다. 기존 행은 유지하고, 없는 행만
  // 프리셋의 공개 확률표 → 가까운 행 순서로 채운다.
  function makeStages(familyId, min, target, existing) {
    var famRows = P.getFamily(familyId).rows;
    var byStage = {};
    (existing || []).forEach(function (r) { byStage[r.stage] = r; });
    var out = [];
    for (var s = min; s < target; s++) {
      var r = byStage[s];
      if (!r) {
        if (famRows[s]) r = { stage: s, succ: famRows[s].succ, hold: famRows[s].hold, drop: famRows[s].drop, dest: famRows[s].dest, mult: famRows[s].mult };
        else r = fallbackRow(s, out, famRows);
      }
      out.push({
        stage: s,
        succ: Number(r.succ), hold: Number(r.hold), drop: Number(r.drop), dest: Number(r.dest), mult: Number(r.mult)
      });
    }
    return out;
  }

  function simRelevantSig(cfg) {
    return JSON.stringify([
      cfg.start, cfg.target, cfg.floor, cfg.restartMode,
      cfg.restartMode === 'fixed' ? cfg.restart : null,
      cfg.baseCost, cfg.destroyCost,
      (cfg.stages || []).map(function (r) { return [r.stage, r.succ, r.hold, r.drop, r.dest, r.mult]; })
    ]);
  }

  /* ================================================================
   *  입력 읽기 / 쓰기
   * ================================================================ */

  function numOf(sel) {
    var el = $(sel);
    if (!el) return NaN;
    var raw = String(el.value).replace(/,/g, '').trim();
    if (raw === '') return NaN;
    var v = Number(raw);
    return isFinite(v) ? v : NaN;
  }

  function writeInputs() {
    $('#inStart').value = state.start;
    $('#inTarget').value = state.target;
    $('#inFloor').value = state.floor;
    $('#inRestart').value = state.restart;
    $('#inBaseCost').value = state.baseCost;
    $('#inDestroyCost').value = state.destroyCost;
    $('#inPrice').value = state.itemPrice;
    $('#inCashRate').value = state.cashPer100m;
    $('#inTrials').value = String(state.trials);
    var radio = $('input[name="restartMode"][value="' + state.restartMode + '"]');
    if (radio) radio.checked = true;
    updateRestartUI();
  }

  function updateRestartUI() {
    var same = state.restartMode === 'same';
    $('#inRestart').disabled = same;
    $('#restartModeTag').textContent = same ? '(단계 유지)' : '(고정)';
    $('#restartHint').textContent = same
      ? '파괴가 나도 단계는 그대로 유지되고, 복구비만 한 번 더 냅니다(흔적 복구 방식).'
      : '파괴가 나면 복구비를 내고 입력한 "파괴 후 복구 단계"로 돌아갑니다(노작 새 장비를 사서 복구하는 방식).';
    var fh = $('#floorHint');
    if (fh) {
      if (isFinite(state.start) && isFinite(state.floor) && state.floor > state.start) {
        fh.hidden = false;
        fh.textContent = '하락 최저 단계가 현재 단계보다 높아서, 현재 단계(' + state.start + ') 아래로는 내려가지 않게 계산해요.';
      } else {
        fh.hidden = true;
        fh.textContent = '';
      }
    }
  }

  // 시작·목표·바닥·복구 단계·복구 방식 변경
  function readStructural() {
    state.start = numOf('#inStart');
    state.target = numOf('#inTarget');
    state.floor = numOf('#inFloor');
    state.restart = numOf('#inRestart');
    var checked = $('input[name="restartMode"]:checked');
    state.restartMode = checked ? checked.value : 'fixed';

    var tmin = tableMinOf(state);
    if (isFinite(tmin) && isFinite(state.target) && state.target > 0 && tmin >= 0 && state.target - tmin <= 160) {
      var next = makeStages(state.family, Math.floor(tmin), Math.floor(state.target), state.stages);
      var changed = next.length !== state.stages.length;
      if (!changed) {
        for (var i = 0; i < next.length; i++) {
          if (next[i].stage !== state.stages[i].stage) { changed = true; break; }
        }
      }
      state.stages = next;
      renderTable();
    }
    updateRestartUI();
    ensureSim();
    renderSim();
    scheduleRecalc();
  }

  // 비용·시세·시도 횟수 변경
  function readValues() {
    state.baseCost = numOf('#inBaseCost');
    state.destroyCost = numOf('#inDestroyCost');
    state.itemPrice = numOf('#inPrice');
    state.cashPer100m = numOf('#inCashRate');
    state.trials = parseInt($('#inTrials').value, 10) || 30000;
    ensureSim();
    renderSim();
    scheduleRecalc();
  }

  /* ================================================================
   *  프리셋
   * ================================================================ */

  function renderPresetButtons() {
    var html = PRESETS.map(function (p) {
      return '<button type="button" class="preset-btn" data-preset="' + p.id + '" aria-pressed="false">' +
        '<span class="preset-emoji" aria-hidden="true">' + p.emoji + '</span>' +
        '<span class="preset-text"><strong>' + p.name + '</strong><small>' + p.tag + '</small></span>' +
        '</button>';
    }).join('');
    $('#presets').innerHTML = html;
  }

  function renderPresetUI(p) {
    $all('.preset-btn').forEach(function (b) {
      b.setAttribute('aria-pressed', b.dataset.preset === p.id ? 'true' : 'false');
    });
    $('#presetNote').textContent = p.note || '';
  }

  function applyPreset(id, opts) {
    opts = opts || {};
    var p = P.getPreset(id);
    var cfg = {
      presetId: p.id, family: p.family, symbol: p.symbol,
      start: p.start, target: p.target, floor: p.floor,
      restartMode: p.restartMode, restart: p.restart,
      baseCost: p.baseCost, destroyCost: p.destroyCost, itemPrice: p.itemPrice,
      cashPer100m: p.cashPer100m, trials: p.trials || 30000,
      stages: []
    };
    cfg.stages = makeStages(p.family, tableMinOf(cfg), cfg.target, null);
    stopAutoSilently();
    state = cfg;
    writeInputs();
    renderTable();
    renderPresetUI(p);
    ensureSim();
    renderSim();
    recalcNow();
    try { history.replaceState(null, '', '?preset=' + encodeURIComponent(p.id)); } catch (e) { /* file:// 등 */ }
  }

  /* ================================================================
   *  확률표 UI
   * ================================================================ */

  function fmtVal(v) {
    return isFinite(Number(v)) ? String(Number(v)) : '';
  }

  function fmtSum(sum) {
    var r = Math.round(sum * 1000) / 1000;
    return String(r) + '%';
  }

  function inputCell(stage, field, val, label) {
    return '<td><input class="cell" type="number" inputmode="decimal" step="any" min="0" ' +
      'data-stage="' + stage + '" data-field="' + field + '" value="' + fmtVal(val) + '" ' +
      'aria-label="' + stage + '단계 ' + label + '"></td>';
  }

  function renderTable() {
    var sym = state.symbol || '★';
    var html = state.stages.map(function (r) {
      var sum = Number(r.succ) + Number(r.hold) + Number(r.drop) + Number(r.dest);
      var bad = !isFinite(sum) || Math.abs(sum - 100) > 0.05;
      return '<tr data-stage="' + r.stage + '">' +
        '<th scope="row">' + sym + r.stage + ' → ' + sym + (r.stage + 1) + '</th>' +
        inputCell(r.stage, 'succ', r.succ, '성공 확률') +
        inputCell(r.stage, 'hold', r.hold, '유지 확률') +
        inputCell(r.stage, 'drop', r.drop, '하락 확률') +
        inputCell(r.stage, 'dest', r.dest, '파괴 확률') +
        inputCell(r.stage, 'mult', r.mult, '비용 배수') +
        '<td><span class="sum-cell' + (bad ? ' is-bad' : '') + '" data-sum="' + r.stage + '">' +
        (isFinite(sum) ? fmtSum(sum) : '—') + '</span></td></tr>';
    }).join('');
    $('#stageTbody').innerHTML = html;
    $('#tableSummary').textContent = state.stages.length + '줄 · ' + P.getFamily(state.family).label;
    updateTableWarn();
  }

  function updateTableWarn() {
    var el = $('#tableWarn');
    var badCount = 0, nanCount = 0;
    state.stages.forEach(function (r) {
      var vals = [r.succ, r.hold, r.drop, r.dest, r.mult];
      var hasNan = vals.some(function (v) { return !isFinite(Number(v)); });
      if (hasNan) { nanCount++; return; }
      var sum = Number(r.succ) + Number(r.hold) + Number(r.drop) + Number(r.dest);
      if (Math.abs(sum - 100) > 0.05) badCount++;
    });
    if (!badCount && !nanCount) { el.hidden = true; el.textContent = ''; return; }
    el.hidden = false;
    var parts = [];
    if (nanCount) parts.push('비어 있거나 숫자가 아닌 칸이 ' + nanCount + '줄');
    if (badCount) parts.push('확률 합계가 100%가 아닌 줄 ' + badCount + '개');
    el.textContent = '⚠️ ' + parts.join(', ') + ' — 합계에 맞춰 비례 보정해 계산합니다.';
  }

  function onTableCellInput(ev) {
    var t = ev.target;
    if (!t || !t.dataset || !t.dataset.field) return;
    var st = Number(t.dataset.stage), field = t.dataset.field;
    var row = null;
    for (var i = 0; i < state.stages.length; i++) if (state.stages[i].stage === st) { row = state.stages[i]; break; }
    if (!row) return;
    var raw = String(t.value).trim();
    row[field] = raw === '' ? NaN : Number(raw);
    var sumCell = $('[data-sum="' + st + '"]');
    var sum = Number(row.succ) + Number(row.hold) + Number(row.drop) + Number(row.dest);
    if (sumCell) {
      var bad = !isFinite(sum) || Math.abs(sum - 100) > 0.05;
      sumCell.textContent = isFinite(sum) ? fmtSum(sum) : '—';
      sumCell.classList.toggle('is-bad', bad);
    }
    updateTableWarn();
    ensureSim();
    renderSim();
    scheduleRecalc();
  }

  function restoreFamilyTable() {
    var tmin = tableMinOf(state);
    if (!isFinite(tmin) || !isFinite(state.target) || state.target <= tmin) return;
    state.stages = makeStages(state.family, Math.floor(tmin), Math.floor(state.target), null);
    renderTable();
    ensureSim();
    renderSim();
    scheduleRecalc();
  }

  /* ================================================================
   *  계산 · 결과 렌더링
   * ================================================================ */

  function scheduleRecalc() {
    if (recalcTimer) clearTimeout(recalcTimer);
    recalcTimer = setTimeout(function () { recalcTimer = null; recalcNow(); }, 220);
  }

  function showCalcError(msg) {
    var errEl = $('#calcError');
    errEl.textContent = '⚠️ ' + msg;
    errEl.hidden = false;
    $('#resultBody').hidden = true;
    lastResult = null;
  }

  function recalcNow() {
    if (recalcTimer) { clearTimeout(recalcTimer); recalcTimer = null; }
    ensureSim();

    var res = E.analyze(state);
    if (!res.ok) {
      showCalcError(res.error);
      recalcCount++;
      window.EnhanceSim.recalcCount = recalcCount;
      return;
    }
    var mc = E.monteCarlo(state, state.trials);
    if (!mc.ok) {
      showCalcError(mc.error);
      recalcCount++;
      window.EnhanceSim.recalcCount = recalcCount;
      return;
    }
    $('#calcError').hidden = true;
    $('#calcError').textContent = '';
    $('#resultBody').hidden = false;
    lastResult = { res: res, mc: mc };
    recalcCount++;
    window.EnhanceSim.recalcCount = recalcCount;
    renderResult(res, mc);
    drawSimChart(); // 완제품 시세·평균선이 바뀌었을 수 있음
  }

  function wonOf(man) {
    return E.formatWon(E.toWon(man, state.cashPer100m));
  }

  function scenarioText(v, price) {
    var base = E.formatMeso(v);
    if (!(price > 0)) return base;
    var d = v - price;
    if (Math.abs(d) < 1) return base + ' · 완제품과 같은 값';
    return base + ' · 완제품보다 ' + E.formatMeso(Math.abs(d)) + (d < 0 ? ' 저렴' : ' 비쌈');
  }

  function renderResult(res, mc) {
    var F = E.formatMeso;
    var cfg = state;
    var ev = res.ev, price = cfg.itemPrice;
    var c = E.compare(ev, price);

    // ----- 판정 배너 -----
    var verdict = $('#verdict');
    verdict.className = 'verdict is-' + c.kind;
    var badge = $('#verdictBadge'), title = $('#verdictTitle'), desc = $('#verdictDesc');
    if (c.kind === 'none') {
      badge.textContent = '완제품 시세 입력';
      title.textContent = '완제품 시세를 입력해 주세요';
      desc.textContent = '경매장 완제품 가격을 넣으면 직작 기댓값과 비교해 드려요.';
    } else if (c.kind === 'buy') {
      badge.textContent = '🏷️ 경매장 완제품 구매';
      title.textContent = '경매장 완제품 구매가 유리해요';
      desc.innerHTML = '직작 평균 기댓값이 완제품보다 <strong>' + F(c.diff) + ' (' + wonOf(c.diff) + ')</strong> 비싸요. (' + c.pct.toFixed(1) + '% 차이)';
    } else if (c.kind === 'craft') {
      badge.textContent = '🔨 직접 강화(직작)';
      title.textContent = '직작이 유리해요';
      desc.innerHTML = '직작 평균 기댓값이 완제품보다 <strong>' + F(-c.diff) + ' (' + wonOf(-c.diff) + ')</strong> 저렴해요. (' + c.pct.toFixed(1) + '% 차이)';
    } else {
      badge.textContent = '⚖️ 거의 비슷';
      title.textContent = '직작과 완제품이 거의 비슷해요';
      desc.innerHTML = '차이 <strong>' + F(Math.abs(c.diff)) + ' (' + wonOf(Math.abs(c.diff)) + ')</strong> — 운에 따라 어느 쪽이든 이득이에요. (' + c.pct.toFixed(1) + '%)';
    }

    $('#scLucky').textContent = scenarioText(mc.p10, price);
    $('#scUnlucky').textContent = scenarioText(mc.p90, price);

    // ----- KPI -----
    $('#kpiMean').textContent = F(ev);
    $('#kpiMeanSub').textContent = '≈ ' + wonOf(ev) + ' · 평균 ' + E.formatCount(res.attempts) + '회 시도';

    $('#kpiP10').textContent = F(mc.p10);
    $('#kpiP10Sub').textContent = '≈ ' + wonOf(mc.p10) + ' · 10판 중 1판은 이보다 싸게 끝';

    $('#kpiP50').textContent = F(mc.p50);
    $('#kpiP50Sub').textContent = '≈ ' + wonOf(mc.p50) + ' · 절반은 이보다 적게 씀';

    $('#kpiP90').textContent = F(mc.p90);
    $('#kpiP90Sub').textContent = '≈ ' + wonOf(mc.p90) + ' · 10판 중 1판은 이보다 비쌈';

    $('#kpiPrice').textContent = price > 0 ? F(price) : '—';
    $('#kpiPriceSub').textContent = price > 0 ? '≈ ' + wonOf(price) + ' · 손익분기 = 직작 평균 ' + F(ev) : '완제품 시세를 입력하세요';

    var diff = ev - price;
    var diffEl = $('#kpiDiff');
    if (price > 0) {
      diffEl.textContent = (diff > 0 ? '+' : diff < 0 ? '−' : '') + F(Math.abs(diff));
      diffEl.className = 'kpi-value' + (diff > 0 ? ' is-up' : diff < 0 ? ' is-down' : '');
      $('#kpiDiffSub').textContent = diff > 0
        ? '완제품이 ' + F(diff) + ' (' + wonOf(diff) + ') 저렴'
        : diff < 0 ? '직작이 ' + F(-diff) + ' (' + wonOf(-diff) + ') 저렴' : '차이 없음';
    } else {
      diffEl.textContent = '—';
      diffEl.className = 'kpi-value';
      $('#kpiDiffSub').textContent = '완제품 시세를 입력하세요';
    }

    $('#kpiDestroy').textContent = E.formatPct(res.pDestroy, 1);
    var share = res.ev > 0 ? (res.destroyCostTotal / res.ev * 100) : 0;
    $('#kpiDestroySub').textContent = '평균 ' + E.formatCount(res.destroys) + '회 파괴 · 복구비 ' + F(res.destroyCostTotal) + ' (기댓값의 ' + share.toFixed(0) + '%)';

    $('#kpiAttempts').textContent = E.formatCount(res.attempts) + '회';
    $('#kpiAttemptsSub').textContent = '파괴 없이 달성 ' + E.formatPct(res.pNoDestroy, 1) + ' · 몬테카를로 ' + mc.trials.toLocaleString('ko-KR') + '회 평균 ' + E.formatCount(mc.attemptsMean) + '회';

    // ----- 막대 그래프 -----
    var items = [
      { cls: 'is-lucky', name: '🍀 운 좋은 상위 10%', v: mc.p10 },
      { cls: 'is-mean', name: '📊 평균 기댓값 (직작)', v: ev },
      { cls: 'is-median', name: '📊 중간값 (50%)', v: mc.p50 },
      { cls: 'is-unlucky', name: '💀 운 나쁜 하위 10%', v: mc.p90 }
    ];
    if (price > 0) items.push({ cls: 'is-price', name: '🏷️ 완제품 시세', v: price, isPrice: true });
    var maxV = 0;
    items.forEach(function (it) { if (it.v > maxV) maxV = it.v; });
    if (!(maxV > 0)) maxV = 1;
    $('#compareChart').innerHTML = items.map(function (it) {
      var w = Math.max(2, Math.min(100, it.v / maxV * 100));
      return '<div class="bar-row' + (it.isPrice ? ' is-price' : '') + '">' +
        '<div class="bar-head"><span class="bar-name">' + it.name + '</span>' +
        '<span class="bar-value">' + F(it.v) + ' · ' + wonOf(it.v) + '</span></div>' +
        '<div class="bar-track"><div class="bar-fill ' + it.cls + '" style="width:' + w.toFixed(2) + '%"></div></div></div>';
    }).join('');
    $('#compareChart').setAttribute('aria-label',
      '비용 비교: 운 좋은 상위 10% ' + F(mc.p10) + ', 평균 기댓값 ' + F(ev) + ', 중간값 ' + F(mc.p50) +
      ', 운 나쁜 하위 10% ' + F(mc.p90) + (price > 0 ? ', 완제품 시세 ' + F(price) : '') + ' (금액은 만 메소 기준)');

    // ----- 하단 설명 -----
    var foot = '기댓값·파괴 확률은 마르코프 체인으로 정확히 계산했고, 상위 10%·중간값·하위 10%는 몬테카를로 ' + mc.trials.toLocaleString('ko-KR') + '회 반복 결과의 10·50·90백분위수예요.';
    if (res.tableNormalized) foot += ' (확률 합계가 100%가 아닌 줄은 합계에 맞춰 비례 보정했습니다.)';
    $('#resultFoot').textContent = foot;
  }

  /* ================================================================
   *  시뮬레이터
   * ================================================================ */

  function sym(n) { return (state && state.symbol ? state.symbol : '★') + n; }
  function pctLabel(p) { return String(Math.round(p * 1000000) / 10000) + '%'; }

  function stopAutoSilently() {
    autoRunning = false;
    if (autoTimer) { clearTimeout(autoTimer); autoTimer = null; }
  }

  function resetSim() {
    stopAutoSilently();
    var ch = E.prepare(state);
    sim = {
      sig: simRelevantSig(state),
      valid: ch.ok,
      invalidReason: ch.ok ? '' : ch.error,
      chain: ch.ok ? ch : null,
      level: ch.ok ? ch.start : 0,
      start: ch.ok ? ch.start : 0,
      attempts: 0, cost: 0, destroys: 0, best: ch.ok ? ch.start : 0,
      log: [], history: [{ a: 0, c: 0 }], done: false
    };
    renderSim();
  }

  function ensureSim() {
    if (!sim || !state) { if (state) resetSim(); return; }
    if (sim.sig !== simRelevantSig(state)) resetSim();
  }

  function stepSim() {
    if (!sim || !sim.valid || !sim.chain) return false;
    var cfg = state, ch = sim.chain;
    if (sim.level >= cfg.target || sim.done) return false;

    var st = sim.level;
    var row = ch.rows[st];
    var attemptCost = row.cost;
    sim.attempts += 1;
    sim.cost += attemptCost;

    var x = Math.random();
    var type, to;
    if (x < row.pS) { type = 'success'; to = st + 1; }
    else if (x < row.pS + row.pH) { type = 'hold'; to = st; }
    else if (x < row.pS + row.pH + row.pD) {
      to = Math.max(ch.dropFloor, st - 1);
      type = to === st ? 'hold' : 'drop';
    } else {
      type = 'destroy';
      sim.destroys += 1;
      sim.cost += ch.destroyCost;
      to = ch.mode === 'same' ? st : ch.restart;
    }

    sim.log.push({
      no: sim.attempts, type: type, from: st, to: to,
      cost: attemptCost + (type === 'destroy' ? ch.destroyCost : 0)
    });
    if (sim.log.length > 400) sim.log.splice(0, sim.log.length - 400);

    sim.level = to;
    if (to > sim.best) sim.best = to;

    sim.history.push({ a: sim.attempts, c: sim.cost });
    if (sim.history.length > 4000) {
      var nh = [];
      for (var i = 0; i < sim.history.length; i += 2) nh.push(sim.history[i]);
      var lastP = sim.history[sim.history.length - 1];
      if (nh[nh.length - 1] !== lastP) nh.push(lastP);
      sim.history = nh;
    }

    if (to >= cfg.target) {
      sim.done = true;
      sim.log.push({ no: sim.attempts, type: 'done', from: to, to: to, cost: 0 });
      if (sim.log.length > 400) sim.log.splice(0, sim.log.length - 400);
    }
    return !sim.done;
  }

  function logRowHtml(e) {
    var labels = { success: '성공', hold: '유지', drop: '하락', destroy: '파괴', done: '달성' };
    if (e.type === 'done') {
      return '<li class="log-row is-done"><span class="log-no">#' + e.no + '</span><span class="log-tag">달성</span>' +
        '<span class="log-what">🎉 목표 달성 · ' + sym(e.to) + '</span><span class="log-cost">' + E.formatMeso(sim.cost) + '</span></li>';
    }
    var what = sym(e.from) + ' → ' + sym(e.to);
    if (e.type === 'destroy') {
      what += ' (' + (sim.chain && sim.chain.mode === 'same' ? '단계 유지' : sym(sim.chain ? sim.chain.restart : 0) + '으로 복구') + ')';
    }
    return '<li class="log-row is-' + e.type + '"><span class="log-no">#' + e.no + '</span>' +
      '<span class="log-tag">' + labels[e.type] + '</span>' +
      '<span class="log-what">' + what + '</span>' +
      '<span class="log-cost">−' + E.formatMeso(e.cost) + '</span></li>';
  }

  function renderLog() {
    var ul = $('#simLog');
    if (!sim || !sim.valid) {
      ul.innerHTML = '';
      $('#simLogCount').textContent = '';
      return;
    }
    var items = sim.log.slice(-60).reverse();
    ul.innerHTML = items.map(logRowHtml).join('');
    $('#simLogCount').textContent = '총 ' + sim.attempts.toLocaleString('ko-KR') + '회 시도 · 최근 ' + items.length + '개';
  }

  function renderSim() {
    if (!sim || !state) return;
    var cfg = state;
    var valid = sim.valid && sim.chain;
    var btn1 = $('#sim1'), btn10 = $('#sim10'), btnAuto = $('#simAuto'), btnReset = $('#simReset');
    var rr = $('#simResult');

    $('#simGoal').textContent = valid ? sym(cfg.start) + ' → ' + sym(cfg.target) : '조건 확인 필요';

    if (!valid) {
      $('#simLevel').textContent = '—';
      $('#simNext').textContent = '조건을 확인해 주세요';
      $('#simNext').classList.remove('is-done');
      $('#simProb').textContent = '확률표와 입력값을 확인해 주세요.';
      $('#simProgressFill').style.width = '0%';
      $('#simProgress').setAttribute('aria-valuenow', '0');
      btn1.disabled = true; btn10.disabled = true; btnAuto.disabled = true; btnReset.disabled = false;
      btnAuto.textContent = '🎯 자동 강화'; btnAuto.classList.remove('btn-stop');
      $('#simAttempts').textContent = '0';
      $('#simCost').textContent = '0 메소';
      $('#simCostWon').textContent = '≈ ₩0';
      $('#simDestroys').textContent = '0';
      $('#simBest').textContent = '—';
      rr.className = 'sim-result';
      rr.innerHTML = '조건을 확인하면 시뮬레이터를 누를 수 있어요.';
      renderLog();
      drawSimChart();
      return;
    }

    var ch = sim.chain;
    var reached = sim.level >= cfg.target;
    var row = !reached ? ch.rows[sim.level] : null;

    $('#simLevel').textContent = sym(sim.level);
    $('#simNext').textContent = reached ? '🎉 목표 달성!' : sym(sim.level + 1);
    $('#simNext').classList.toggle('is-done', reached);

    if (row) {
      $('#simProb').innerHTML =
        '성공 <b class="p-s">' + pctLabel(row.pS) + '</b> · ' +
        '유지 <b class="p-h">' + pctLabel(row.pH) + '</b> · ' +
        '하락 <b class="p-d">' + pctLabel(row.pD) + '</b> · ' +
        '파괴 <b class="p-x">' + pctLabel(row.pX) + '</b>' +
        ' <span class="muted">(' + sym(sim.level) + '→' + sym(sim.level + 1) + ')</span>';
    } else {
      $('#simProb').textContent = '목표 단계에 도달했어요! 초기화를 누르면 다시 도전할 수 있어요.';
    }

    var span = cfg.target - ch.tableMin;
    var prog = span > 0 ? Math.max(0, Math.min(100, (sim.level - ch.tableMin) / span * 100)) : 100;
    $('#simProgressFill').style.width = prog.toFixed(1) + '%';
    $('#simProgress').setAttribute('aria-valuenow', String(Math.round(prog)));

    if (autoRunning) {
      btn1.disabled = true; btn10.disabled = true; btnAuto.disabled = false;
      btnAuto.textContent = '■ 자동 중지'; btnAuto.classList.add('btn-stop');
      btnAuto.setAttribute('aria-label', '자동 강화 멈추기');
    } else {
      btn1.disabled = reached; btn10.disabled = reached; btnAuto.disabled = reached;
      btnAuto.textContent = '🎯 자동 강화'; btnAuto.classList.remove('btn-stop');
      btnAuto.setAttribute('aria-label', '목표까지 자동 강화');
    }
    btnReset.disabled = false;

    $('#simAttempts').textContent = sim.attempts.toLocaleString('ko-KR');
    $('#simCost').textContent = E.formatMeso(sim.cost);
    $('#simCostWon').textContent = '≈ ' + E.formatWon(E.toWon(sim.cost, cfg.cashPer100m));
    $('#simDestroys').textContent = sim.destroys.toLocaleString('ko-KR');
    $('#simBest').textContent = sym(sim.best);

    rr.className = 'sim-result';
    if (reached) {
      var d = sim.cost - cfg.itemPrice;
      var out = '🎉 <strong>목표 달성!</strong> 시도 ' + sim.attempts.toLocaleString('ko-KR') + '회 · 총 ' + E.formatMeso(sim.cost) +
        ' (≈ ' + E.formatWon(E.toWon(sim.cost, cfg.cashPer100m)) + ') · 파괴 ' + sim.destroys + '회';
      if (cfg.itemPrice > 0) {
        if (Math.abs(d) < 1) {
          out += '<br>완제품 시세와 같은 비용이에요.';
        } else if (d < 0) {
          rr.classList.add('is-win');
          out += '<br>완제품 시세보다 <strong>' + E.formatMeso(-d) + '</strong> 저렴하게 끝났어요. (이번 판은 운이 좋았어요)';
        } else {
          rr.classList.add('is-lose');
          out += '<br>완제품 시세보다 <strong>' + E.formatMeso(d) + '</strong> 비싸게 끝났어요. (이번 판은 운이 나빠요)';
        }
      }
      rr.innerHTML = out;
    } else if (autoRunning) {
      rr.classList.add('is-hint');
      rr.innerHTML = '자동 강화 중… 목표까지 달려갑니다. <strong>■ 자동 중지</strong>로 멈출 수 있어요.';
    } else if (sim.attempts === 0) {
      rr.innerHTML = '아직 강화하지 않았어요. <strong>⚡ 1회 강화</strong>부터 눌러 보세요.';
    } else {
      rr.innerHTML = '강화 중… 현재 <strong>' + sym(sim.level) + '</strong> · 누적 ' + E.formatMeso(sim.cost) + ' · 파괴 ' + sim.destroys + '회';
    }

    renderLog();
    drawSimChart();
  }

  function startAuto() {
    if (!sim || !sim.valid || !sim.chain) return;
    if (sim.level >= state.target) return;
    stopAutoSilently();
    autoRunning = true;
    var batch = 1;
    var ticks = 0;
    renderSim();
    var tick = function () {
      if (!autoRunning) return;
      if (!sim || !sim.chain) { stopAutoSilently(); renderSim(); return; }
      for (var i = 0; i < batch && !sim.done; i++) stepSim();
      ticks++;
      if (sim.done) {
        stopAutoSilently();
        renderSim();
        return;
      }
      batch = Math.min(200, Math.max(1, Math.round(batch * 1.55)));
      autoTimer = setTimeout(tick, ticks < 8 ? 55 : 16);
    };
    autoTimer = setTimeout(tick, 0);
  }

  function stopAuto() {
    stopAutoSilently();
    renderSim();
  }

  /* ================================================================
   *  그래프 (canvas)
   * ================================================================ */

  function cssVar(name) {
    try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888888'; }
    catch (e) { return '#888888'; }
  }

  function rgba(color, alpha) {
    var c = String(color).trim();
    if (c.charAt(0) === '#') {
      var hex = c.slice(1);
      if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
      if (hex.length >= 6) {
        var r = parseInt(hex.slice(0, 2), 16), g = parseInt(hex.slice(2, 4), 16), b = parseInt(hex.slice(4, 6), 16);
        if (isFinite(r) && isFinite(g) && isFinite(b)) return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
      }
    }
    return c;
  }

  function shortMeso(man) {
    if (!isFinite(man)) return '';
    var v = Math.abs(man);
    if (v >= 1e8) return (v / 1e8).toFixed(1).replace(/\.0$/, '') + '조';
    if (v >= 1e4) return (v / 1e4).toFixed(1).replace(/\.0$/, '') + '억';
    if (v >= 1) return Math.round(v).toLocaleString('ko-KR') + '만';
    return Math.round(v * 10000).toLocaleString('ko-KR');
  }

  function drawSimChart() {
    var canvas = $('#simChart');
    if (!canvas || !canvas.getContext) return;
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(260, Math.round(rect.width || 300));
    var h = 220;
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var inkMuted = cssVar('--muted'), gold = cssVar('--gold'), violet = cssVar('--violet'),
      cyan = cssVar('--cyan'), soft = cssVar('--line-soft');
    var padL = 10, padR = 10, padT = 24, padB = 26;
    var iw = w - padL - padR, ih = h - padT - padB;

    if (!sim || !sim.valid || !sim.chain || !state) {
      ctx.fillStyle = inkMuted;
      ctx.font = '13px "Noto Sans KR", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('조건을 확인하면 그래프가 그려져요', w / 2, h / 2);
      return;
    }

    var price = state.itemPrice;
    var ev = lastResult && lastResult.res ? lastResult.res.ev : 0;
    var hist = sim.history;
    var maxA = Math.max(1, hist[hist.length - 1].a);
    var maxV = Math.max(sim.cost, price || 0, ev || 0, 1);
    var yMax = maxV * 1.1;
    var X = function (a) { return padL + (a / maxA) * iw; };
    var Y = function (v) { return padT + ih - (v / yMax) * ih; };

    // 가로 눈금
    ctx.font = '11px "Noto Sans KR", sans-serif';
    ctx.textBaseline = 'bottom';
    for (var g = 0; g <= 2; g++) {
      var vv = yMax * g / 2;
      var yy = Math.round(Y(vv)) + 0.5;
      ctx.strokeStyle = soft; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + iw, yy); ctx.stroke();
      if (g > 0) {
        ctx.fillStyle = inkMuted; ctx.textAlign = 'right';
        ctx.fillText(shortMeso(vv), padL + iw - 2, yy - 2);
      }
    }

    // 완제품 시세 / 평균 기댓값 기준선
    function refLine(val, color, label, align) {
      if (!(val > 0) || val > yMax) return;
      var ly = Math.round(Y(val)) + 0.5;
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(padL, ly); ctx.lineTo(padL + iw, ly); ctx.stroke();
      ctx.restore();
      ctx.fillStyle = color; ctx.font = 'bold 11px "Noto Sans KR", sans-serif';
      ctx.textAlign = align; ctx.textBaseline = 'bottom';
      var tx = align === 'left' ? padL + 4 : padL + iw - 4;
      ctx.fillText(label + ' ' + shortMeso(val), tx, ly - 3);
    }
    refLine(price, gold, '완제품 시세', 'right');
    refLine(ev, violet, '평균 기댓값', 'left');

    // 누적 비용 선
    var step = Math.max(1, Math.ceil(hist.length / 600));
    ctx.beginPath();
    var first = true;
    for (var i = 0; i < hist.length; i += step) {
      var px = X(hist[i].a), py = Y(hist[i].c);
      if (first) { ctx.moveTo(px, py); first = false; } else ctx.lineTo(px, py);
    }
    var last = hist[hist.length - 1];
    ctx.lineTo(X(last.a), Y(last.c));
    ctx.strokeStyle = cyan; ctx.lineWidth = 2.4; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.stroke();

    // 아래 채우기
    ctx.lineTo(X(last.a), Y(0));
    ctx.lineTo(X(hist[0].a), Y(0));
    ctx.closePath();
    ctx.fillStyle = rgba(cyan, 0.13);
    ctx.fill();

    // 현재 위치 점
    ctx.fillStyle = cyan;
    ctx.beginPath(); ctx.arc(X(last.a), Y(last.c), 3.6, 0, Math.PI * 2); ctx.fill();

    // x축 라벨
    ctx.fillStyle = inkMuted; ctx.font = '11px "Noto Sans KR", sans-serif'; ctx.textBaseline = 'top';
    ctx.textAlign = 'left'; ctx.fillText('0회', padL, padT + ih + 7);
    ctx.textAlign = 'right'; ctx.fillText(maxA.toLocaleString('ko-KR') + '회', padL + iw, padT + ih + 7);
    if (iw > 380) {
      ctx.textAlign = 'center'; ctx.fillText('시도 횟수 →', padL + iw / 2, padT + ih + 7);
    }
  }

  /* ================================================================
   *  테마
   * ================================================================ */

  function initTheme() {
    var btn = $('#themeToggle');
    function apply(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      btn.textContent = theme === 'dark' ? '🌙' : '☀️';
      btn.setAttribute('aria-label', theme === 'dark' ? '밝은 테마로 바꾸기' : '어두운 테마로 바꾸기');
      drawSimChart();
    }
    var cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    apply(cur);
    btn.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
      try { localStorage.setItem('enhance-sim-theme', next); } catch (e) { /* 무시 */ }
      apply(next);
    });
  }

  /* ================================================================
   *  이벤트 · 시작
   * ================================================================ */

  function bindEvents() {
    $('#presets').addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('.preset-btn') : null;
      if (!btn) return;
      applyPreset(btn.dataset.preset);
    });

    ['#inStart', '#inTarget', '#inFloor', '#inRestart'].forEach(function (sel) {
      $(sel).addEventListener('input', readStructural);
    });
    $all('input[name="restartMode"]').forEach(function (el) {
      el.addEventListener('change', readStructural);
    });
    ['#inBaseCost', '#inDestroyCost', '#inPrice', '#inCashRate'].forEach(function (sel) {
      $(sel).addEventListener('input', readValues);
    });
    $('#inTrials').addEventListener('change', readValues);

    $('#stageTbody').addEventListener('input', onTableCellInput);
    $('#restoreFamily').addEventListener('click', restoreFamilyTable);

    $('#sim1').addEventListener('click', function () {
      if (autoRunning) return;
      stepSim();
      renderSim();
    });
    $('#sim10').addEventListener('click', function () {
      if (autoRunning) return;
      var n = 0;
      while (n < 10 && !sim.done) { stepSim(); n++; }
      renderSim();
    });
    $('#simAuto').addEventListener('click', function () {
      if (autoRunning) stopAuto(); else startAuto();
    });
    $('#simReset').addEventListener('click', function () { resetSim(); });

    var rzTimer = null;
    window.addEventListener('resize', function () {
      if (rzTimer) clearTimeout(rzTimer);
      rzTimer = setTimeout(drawSimChart, 100);
    });
  }

  function init() {
    renderPresetButtons();
    initTheme();
    bindEvents();
    var q = null;
    try { q = new URLSearchParams(window.location.search).get('preset'); } catch (e) { q = null; }
    var ok = q && PRESETS.some(function (p) { return p.id === q; });
    applyPreset(ok ? q : PRESETS[0].id);
  }

  window.EnhanceSim = {
    version: '1.0.0',
    engine: E,
    presets: P,
    recalcCount: 0,
    get state() { return state; },
    get sim() { return sim; },
    get result() { return lastResult; },
    get autoRunning() { return autoRunning; },
    applyPreset: applyPreset,
    recalcNow: recalcNow
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
