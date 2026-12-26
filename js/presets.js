/*
 * 게임 강화·직작 손익 시뮬레이터 — 프리셋 확률표 데이터
 * ---------------------------------------------------------------
 * · 모든 확률은 % 단위(성공/유지/하락/파괴의 합 = 100).
 * · mult 는 '기준 1회 강화 비용'에 곱하는 단계별 비용 배수.
 * · PC 스타포스 확률: 2026-03-19 개편(스타캐치 삭제, 성공 1.05배 상시 보정)
 *   이후 일반 장비·이벤트 없음 기준으로 공개된 표(나무위키 집계, 2026-12-24 판).
 *   비용 배수는 공개된 스타포스 비용식
 *     0~9성:  1000 + L^3 × (S+1) / 36
 *     10성~:  1000 + L^3 × (S+1)^2.7 / d(S)   (d: 10→571, 11→314, 12→214, 13→157,
 *             14→107, 15·16→200, 17→150, 18→70, 19→45, 20→200, 21→125, 22성~→200)
 *   로 L=200 장비의 15→16성 비용을 1로 놓고 계산한 값(장비 레벨이 달라도 거의 같음).
 * · 메이플M 스타포스 확률: 넥슨 확률 공시(2026-07-30 스타캐치 삭제 반영) 표.
 * · 제련 프리셋은 범용 예시 수치.
 * 이 앱은 게임사와 무관한 비공식 참고용 도구이며, 게임사 이미지·로고를 쓰지 않습니다.
 */
(function (global) {
  'use strict';

  /* ---------- PC 스타포스 (일반 장비, 스타캐치 없음, 이벤트 없음) ---------- */
  var pcStarRows = {
    0:  { succ: 99.75, hold: 0.25,   drop: 0, dest: 0,      mult: 0.0031 },
    1:  { succ: 94.5,  hold: 5.5,    drop: 0, dest: 0,      mult: 0.0062 },
    2:  { succ: 89.25, hold: 10.75,  drop: 0, dest: 0,      mult: 0.0094 },
    3:  { succ: 89.25, hold: 10.75,  drop: 0, dest: 0,      mult: 0.0125 },
    4:  { succ: 84,    hold: 16,     drop: 0, dest: 0,      mult: 0.0156 },
    5:  { succ: 78.75, hold: 21.25,  drop: 0, dest: 0,      mult: 0.0187 },
    6:  { succ: 73.5,  hold: 26.5,   drop: 0, dest: 0,      mult: 0.0218 },
    7:  { succ: 68.25, hold: 31.75,  drop: 0, dest: 0,      mult: 0.0249 },
    8:  { succ: 63,    hold: 37,     drop: 0, dest: 0,      mult: 0.0281 },
    9:  { succ: 57.75, hold: 42.25,  drop: 0, dest: 0,      mult: 0.0312 },
    10: { succ: 52.5,  hold: 47.5,   drop: 0, dest: 0,      mult: 0.1274 },
    11: { succ: 47.25, hold: 52.75,  drop: 0, dest: 0,      mult: 0.2929 },
    12: { succ: 42,    hold: 58,     drop: 0, dest: 0,      mult: 0.5335 },
    13: { succ: 36.75, hold: 63.25,  drop: 0, dest: 0,      mult: 0.8883 },
    14: { succ: 31.5,  hold: 68.5,   drop: 0, dest: 0,      mult: 1.5702 },
    15: { succ: 31.5,  hold: 66.445, drop: 0, dest: 2.055,  mult: 1 },
    16: { succ: 31.5,  hold: 66.445, drop: 0, dest: 2.055,  mult: 1.1778 },
    17: { succ: 15.75, hold: 77.51,  drop: 0, dest: 6.74,   mult: 1.8325 },
    18: { succ: 15.75, hold: 77.51,  drop: 0, dest: 6.74,   mult: 4.544 },
    19: { succ: 15.75, hold: 75.825, drop: 0, dest: 8.425,  mult: 8.1184 },
    20: { succ: 31.5,  hold: 58.225, drop: 0, dest: 10.275, mult: 2.0838 },
    21: { succ: 15.75, hold: 71.6125, drop: 0, dest: 12.6375, mult: 3.7804 },
    22: { succ: 15.75, hold: 67.4,   drop: 0, dest: 16.85,  mult: 2.664 },
    23: { succ: 10.5,  hold: 71.6,   drop: 0, dest: 17.9,   mult: 2.9884 },
    24: { succ: 10.5,  hold: 71.6,   drop: 0, dest: 17.9,   mult: 3.3366 },
    25: { succ: 10.5,  hold: 71.6,   drop: 0, dest: 17.9,   mult: 3.7094 },
    26: { succ: 7.35,  hold: 74.12,  drop: 0, dest: 18.53,  mult: 4.1073 },
    27: { succ: 5.25,  hold: 75.8,   drop: 0, dest: 18.95,  mult: 4.531 },
    28: { succ: 3.15,  hold: 77.48,  drop: 0, dest: 19.37,  mult: 4.9813 },
    29: { succ: 1.05,  hold: 79.16,  drop: 0, dest: 19.79,  mult: 5.4588 }
  };

  /* ---------- 메이플M 스타포스 (넥슨 확률 공시, 2026-07-30 변경 반영) ----------
   * 행 번호 = 성공 시 도달하는 별. [성공, 유지, 하락, 파괴]
   * 6성 도전(→7성)부터 하락 15%, 16성 도전(→17성)부터 파괴 5%.
   */
  var mmStarTable = [
    [100, 0, 0, 0],   // 0 → 1
    [95, 5, 0, 0],    // 1 → 2
    [90, 10, 0, 0],   // 2 → 3
    [85, 15, 0, 0],   // 3 → 4
    [80, 20, 0, 0],   // 4 → 5
    [70, 15, 15, 0],  // 5 → 6
    [65, 20, 15, 0],  // 6 → 7
    [60, 25, 15, 0],  // 7 → 8
    [55, 30, 15, 0],  // 8 → 9
    [50, 35, 15, 0],  // 9 → 10
    [40, 45, 15, 0],  // 10 → 11
    [35, 50, 15, 0],  // 11 → 12
    [35, 50, 15, 0],  // 12 → 13
    [30, 55, 15, 0],  // 13 → 14
    [25, 60, 15, 0],  // 14 → 15
    [20, 65, 15, 0],  // 15 → 16
    [15, 65, 15, 5],  // 16 → 17
    [12, 68, 15, 5],  // 17 → 18
    [10, 70, 15, 5],  // 18 → 19
    [8, 72, 15, 5],   // 19 → 20
    [6, 74, 15, 5],   // 20 → 21
    [6, 74, 15, 5]    // 21 → 22 (22성 이상 동일)
  ];
  var mmStarMult = {
    0: 0.15, 1: 0.16, 2: 0.17, 3: 0.18, 4: 0.2, 5: 0.22, 6: 0.25, 7: 0.28, 8: 0.3, 9: 0.32,
    10: 0.33, 11: 0.35, 12: 0.4, 13: 0.45, 14: 0.5, 15: 0.75, 16: 1, 17: 1.25, 18: 1.5, 19: 1.75, 20: 2
  };
  var mmStarRows = {};
  (function () {
    for (var s = 0; s <= 36; s++) {
      var p = s < mmStarTable.length ? mmStarTable[s] : [6, 74, 15, 5];
      mmStarRows[s] = {
        succ: p[0], hold: p[1], drop: p[2], dest: p[3],
        mult: s <= 20 ? mmStarMult[s] : Math.round((2 + 0.05 * (s - 20)) * 100) / 100
      };
    }
  })();

  /* ---------- 일반 제련 (범용 예시 수치, 파괴 없음) ---------- */
  var refineRows = {
    0: { succ: 85, hold: 10, drop: 5,  dest: 0, mult: 0.3 },
    1: { succ: 80, hold: 12, drop: 8,  dest: 0, mult: 0.35 },
    2: { succ: 75, hold: 15, drop: 10, dest: 0, mult: 0.4 },
    3: { succ: 70, hold: 18, drop: 12, dest: 0, mult: 0.45 },
    4: { succ: 65, hold: 20, drop: 15, dest: 0, mult: 0.5 },
    5: { succ: 62, hold: 22, drop: 16, dest: 0, mult: 0.6 },
    6: { succ: 60, hold: 25, drop: 15, dest: 0, mult: 0.8 },
    7: { succ: 55, hold: 30, drop: 15, dest: 0, mult: 1 },
    8: { succ: 40, hold: 35, drop: 25, dest: 0, mult: 1.5 },
    9: { succ: 28, hold: 37, drop: 35, dest: 0, mult: 2.5 }
  };

  var families = {
    pcStar: { id: 'pcStar', label: 'PC 스타포스', rows: pcStarRows },
    mmStar: { id: 'mmStar', label: '메이플M 스타포스', rows: mmStarRows },
    refine: { id: 'refine', label: '일반 제련', rows: refineRows }
  };

  var presets = [
    {
      id: 'pc17',
      emoji: '🛡️',
      name: 'PC 스타포스 12→17성',
      tag: '무난 · 150제 기준',
      family: 'pcStar',
      symbol: '★',
      start: 12, target: 17, floor: 12, restartMode: 'fixed', restart: 12,
      baseCost: 3008.7, destroyCost: 3000, itemPrice: 45000, cashPer100m: 3800, trials: 30000,
      note: 'PC 스타포스 일반 장비·이벤트 없음·2026-03-19 개편(스타캐치 삭제, 성공 1.05배 상시 보정) 반영 확률표. 1회 비용 3,008.7만 메소는 150제 장비 비용식 기준이고, 노작가 3,000만·완제품 4억 5,000만·1억당 3,800원은 예시 시세입니다(직접 수정하세요).'
    },
    {
      id: 'pc22',
      emoji: '🔥',
      name: 'PC 스타포스 15→22성',
      tag: '고위험 · 200제 기준',
      family: 'pcStar',
      symbol: '★',
      start: 15, target: 22, floor: 12, restartMode: 'fixed', restart: 12,
      baseCost: 7131.7, destroyCost: 50000, itemPrice: 2800000, cashPer100m: 3800, trials: 30000,
      note: '200제 장비 비용식 기준(1회 7,131.7만 메소). 파괴 시 12성 복구(노작 1개 소비)를 가정했고 복구비 5억·완제품 280억은 예시 시세입니다. 흔적 유지 복구로 계산하려면 파괴 후 복구 방식을 "파괴 직전 단계 그대로"로 바꿔 보세요.'
    },
    {
      id: 'mm17',
      emoji: '📱',
      name: '메이플M 12→17성',
      tag: '넥슨 공시 · 하락 15%',
      family: 'mmStar',
      symbol: '★',
      start: 12, target: 17, floor: 0, restartMode: 'same', restart: 12,
      baseCost: 160, destroyCost: 1000, itemPrice: 5000, cashPer100m: 3800, trials: 30000,
      note: '넥슨 확률 공시(메이플M 스타포스 · 2026-07-30 스타캐치 삭제 반영) 기준. 6성 도전부터 실패 시 15% 하락, 16성 도전부터 5% 파괴이며 파괴가 나도 별은 그대로이고 흔적 복구비만 냅니다. 1회 비용 160만·복구비 1,000만·완제품 5,000만은 예시(커뮤니티 비용표 기반 배수)라서 직접 바꿔 주세요.'
    },
    {
      id: 'refine',
      emoji: '⚔️',
      name: '일반 제련 +7 → +10',
      tag: '파괴 없음 · 하락 -1',
      family: 'refine',
      symbol: '+',
      start: 7, target: 10, floor: 0, restartMode: 'same', restart: 7,
      baseCost: 500, destroyCost: 0, itemPrice: 12000, cashPer100m: 3800, trials: 30000,
      note: '범용 RPG 제련 예시 수치입니다(파괴 없음, 실패 시 확률적으로 한 단계 하락). 다른 게임에도 이 프리셋을 불러온 뒤 확률표와 비용을 직접 고쳐 쓰세요.'
    }
  ];

  global.EnhancePresets = {
    families: families,
    presets: presets,
    getPreset: function (id) {
      for (var i = 0; i < presets.length; i++) if (presets[i].id === id) return presets[i];
      return presets[0];
    },
    getFamily: function (id) {
      return families[id] || families.pcStar;
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
