// 年度图表 —— 读年报/横版数据，本地计算并渲染（参考优秀年度报表版式重制 v2.6）
// 纯逻辑在前（可独立测试），渲染与交互在后

// ---------- 纯逻辑 ----------

var HORIZONTAL_COLUMNS = [
  '月份', '类别', '实发', '应发', '代扣代缴小计',
  '基本工资', '职位工资', '津贴补贴', '职务津贴', '住房补贴', '异地工作补贴',
  '职级奖金', '月度奖金', '季度奖金', '专项奖金', '通信费补贴', '节日补贴',
  '专家补贴', '大单奖励', '防暑降温费', '采暖补贴', '1-4月奖金清算',
  '上年奖金清算', '职业发展清算', '年终一次性',
  '养老保险_个人', '失业保险_个人', '医疗保险_个人', '住房公积金_个人',
  '住房公积金调整_个人', '企业年金_个人', '个人所得税', '年终奖税', '合理避税'
];

var INCOME_GROUPS = [
  { name: '固定薪酬', cols: ['基本工资', '职位工资', '职务津贴', '住房补贴', '津贴补贴'] },
  { name: '绩效奖金', cols: ['职级奖金', '月度奖金', '季度奖金', '专项奖金', '1-4月奖金清算', '上年奖金清算', '职业发展清算', '年终一次性'] },
  { name: '补贴福利', cols: ['异地工作补贴', '通信费补贴', '节日补贴', '专家补贴', '大单奖励', '防暑降温费', '采暖补贴'] }
];

var DEDUCTION_COLS = ['养老保险_个人', '失业保险_个人', '医疗保险_个人',
  '住房公积金_个人', '住房公积金调整_个人', '企业年金_个人', '个人所得税', '年终奖税'];

var PALETTE = ['#6ea8dc', '#a89ae8', '#7fc8c0', '#e0b48a', '#9cb4e8', '#d8a0c0', '#86c8a8', '#e0a0a0'];

var GOLD = '#d9a05b';   // 年终奖 / 加发专用色

function toNum(s) {
  var n = parseFloat(String(s).replace(/,/g, ''));
  return isNaN(n) ? String(s) : n;
}

function normalizeLabel(s) {
  return String(s).replace(/[\s\u3000]/g, '').replace(/[（）()]/g, '').replace(/[-—–－_]/g, '');
}

function normalizeMonth(v) {
  if (v === null || v === undefined || v === '') return null;
  var s = String(v).trim();
  var m;
  if (/^\d{6}$/.test(s)) m = [s.slice(0, 4), s.slice(4, 6)];
  else {
    m = s.match(/(\d{4})\D+(\d{1,2})/);
    if (!m) return null;
    m = [m[1], m[2]];
  }
  var mm = parseInt(m[1], 10);
  if (mm < 1 || mm > 12) return null;
  return m[0] + ('0' + mm).slice(-2);
}

// 解析「年度汇总」或「工资汇总」工作表（年报/横版通用），合计行自动跳过
function parseHorizontalAOA(aoa) {
  var lines = (aoa || []).filter(function (r) {
    return r && r.some(function (c) { return c !== null && c !== undefined && c !== ''; });
  });
  if (!lines.length) return { rows: [], error: '表里没有数据' };

  var header = lines[0];
  var idx = {};
  var monthIdx = -1;
  var catIdx = -1;
  header.forEach(function (h, i) {
    var k = normalizeLabel(h);
    if (!k) return;
    if (k === '月份') monthIdx = i;
    if (k === '类别') catIdx = i;
    if (HORIZONTAL_COLUMNS.indexOf(h) !== -1 && idx[h] === undefined) idx[h] = i;
  });
  if (monthIdx === -1) return { rows: [], error: '找不到「月份」列' };
  if (Object.keys(idx).length < 2) return { rows: [], error: '表头不是插件导出的格式' };

  var rows = [];
  lines.slice(1).forEach(function (line) {
    var month = normalizeMonth(line[monthIdx]);
    if (!month) return; // 「合计」行自动跳过
    var cat = catIdx !== -1 ? String(line[catIdx] === undefined || line[catIdx] === null ? '' : line[catIdx]).trim() : '';
    var values = {};
    HORIZONTAL_COLUMNS.forEach(function (col) {
      if (col === '月份' || col === '类别') return;
      var i = idx[col];
      if (i === undefined) { values[col] = ''; return; }
      var v = toNum(line[i]);
      values[col] = typeof v === 'number' ? v : '';
    });
    rows.push({ month: month, cat: cat || '常规工资', values: values });
  });
  if (!rows.length) return { rows: [], error: '没有可识别的月份数据行' };
  return { rows: rows, error: null };
}

function sumCol(rows, col) {
  var s = 0;
  rows.forEach(function (r) {
    var v = r.values[col];
    if (typeof v === 'number') s += v;
  });
  return Math.round(s * 100) / 100;
}

// 同一个月可能有多条记录（月薪 + 年终奖金），按月聚合供折线 / 环比 / 月均使用
function aggregateByMonth(rows) {
  var byMonth = {};
  rows.forEach(function (r) {
    var m = byMonth[r.month];
    if (!m) m = byMonth[r.month] = { month: r.month, values: {} };
    for (var k in r.values) {
      var v = r.values[k];
      if (typeof v === 'number') m.values[k] = (m.values[k] || 0) + v;
      else if (!(k in m.values)) m.values[k] = '';
    }
  });
  return Object.keys(byMonth).sort().map(function (k) { return byMonth[k]; });
}

// 全部统计量：KPI、折线序列、构成、自动洞察
function computeStats(rows) {
  rows = rows.slice().sort(function (a, b) { return a.month < b.month ? -1 : 1; });
  var n = rows.length;
  var monthly = aggregateByMonth(rows);
  var nMonths = monthly.length;

  var kpi = {
    yingfa: sumCol(rows, '应发'),
    shifa: sumCol(rows, '实发'),
    dakou: sumCol(rows, '代扣代缴小计'),
    tax: sumCol(rows, '个人所得税'),
    bisui: sumCol(rows, '合理避税'),
    bonus: sumCol(rows, '年终一次性'),
    recordCount: n,
    monthCount: nMonths
  };
  kpi.avgShifa = nMonths ? Math.round(kpi.shifa / nMonths * 100) / 100 : 0;

  var line = {
    months: monthly.map(function (r) { return r.month; }),
    yingfa: monthly.map(function (r) { return typeof r.values['应发'] === 'number' ? r.values['应发'] : 0; }),
    shifa: monthly.map(function (r) { return typeof r.values['实发'] === 'number' ? r.values['实发'] : 0; })
  };

  // 收入构成：组 + 明细
  var incomeGroups = INCOME_GROUPS.map(function (g) {
    var total = 0;
    g.cols.forEach(function (c) { total += sumCol(rows, c); });
    return { name: g.name, total: Math.round(total * 100) / 100 };
  });
  var incomeItems = [];
  INCOME_GROUPS.forEach(function (g) {
    g.cols.forEach(function (c) {
      var t = sumCol(rows, c);
      if (t > 0) incomeItems.push({ name: c, total: t, group: g.name });
    });
  });
  incomeItems.sort(function (a, b) { return b.total - a.total; });
  if (kpi.yingfa > 0) {
    incomeGroups.forEach(function (g) { g.pct = Math.round(g.total / kpi.yingfa * 1000) / 10; });
    incomeItems.forEach(function (it) { it.pct = Math.round(it.total / kpi.yingfa * 1000) / 10; });
  }

  // 代扣构成
  var deductions = DEDUCTION_COLS.map(function (c) {
    return { name: c, total: sumCol(rows, c) };
  }).filter(function (d) { return d.total > 0; });
  deductions.sort(function (a, b) { return b.total - a.total; });
  if (kpi.dakou > 0) {
    deductions.forEach(function (d) { d.pct = Math.round(d.total / kpi.dakou * 1000) / 10; });
  }
  var dakouPct = kpi.yingfa > 0 ? Math.round(kpi.dakou / kpi.yingfa * 1000) / 10 : 0;

  // 自动洞察（按月聚合：同月的月薪 + 年终奖金合并成一个月看趋势）
  var insights = [];
  if (nMonths >= 2) {
    var best = monthly[0], worst = monthly[0];
    monthly.forEach(function (r) {
      var v = typeof r.values['实发'] === 'number' ? r.values['实发'] : 0;
      var bv = typeof best.values['实发'] === 'number' ? best.values['实发'] : 0;
      var wv = typeof worst.values['实发'] === 'number' ? worst.values['实发'] : 0;
      if (v > bv) best = r;
      if (v < wv) worst = r;
    });
    var mLabel = function (m) { return parseInt(m.slice(4), 10) + '月'; };
    insights.push({ text: '实发最高 ' + mLabel(best.month) + ' ' + fmtMoney(best.values['实发']) + '，最低 ' + mLabel(worst.month) + ' ' + fmtMoney(worst.values['实发']) + '。' });

    // 环比降幅最大的月份
    var drop = null;
    for (var i = 1; i < monthly.length; i++) {
      var prev = typeof monthly[i - 1].values['实发'] === 'number' ? monthly[i - 1].values['实发'] : 0;
      var cur = typeof monthly[i].values['实发'] === 'number' ? monthly[i].values['实发'] : 0;
      if (prev > 0 && (prev - cur) / prev > (drop ? (drop.prev - drop.cur) / drop.prev : 0.08)) {
        drop = { month: monthly[i].month, prev: prev, cur: cur };
      }
    }
    if (drop) {
      insights.push({
        text: mLabel(drop.month) + '实发环比减少 <b>' + fmtMoney(drop.prev - drop.cur) + '</b> 元（' +
          fmtMoney(drop.prev) + ' → ' + fmtMoney(drop.cur) + '），是全年最大降幅。'
      });
    }

    // 公积金/社保基数跳变（相邻月差额 > 15%）；「住房公积金调整_个人」是一次性补差列，正常归零，不检测
    ['住房公积金_个人', '养老保险_个人'].forEach(function (c) {
      for (var j = 1; j < monthly.length; j++) {
        var p = typeof monthly[j - 1].values[c] === 'number' ? monthly[j - 1].values[c] : 0;
        var q = typeof monthly[j].values[c] === 'number' ? monthly[j].values[c] : 0;
        if (p > 0 && Math.abs(q - p) / p > 0.15) {
          insights.push({
            text: mLabel(monthly[j].month) + '「' + c.replace('_个人', '') + '」由 ' + fmtMoney(p) +
              ' 变为 ' + fmtMoney(q) + '（' + (q > p ? '上调' : '下调') + '），疑似基数调整。'
          });
          break;
        }
      }
    });
  }
  if (kpi.yingfa > 0 && kpi.dakou > 0) {
    insights.push({ text: '全年代扣合计占应发的 <b>' + dakouPct + '%</b>，其中个人所得税占 ' + (kpi.tax / kpi.yingfa * 100).toFixed(2) + '%。' });
  }
  if (kpi.bonus > 0) {
    insights.push({
      text: '全年「年终一次性」合计 <b>' + fmtMoney(kpi.bonus) + '</b> 元' +
        (kpi.yingfa > 0 ? '，占全年应发 ' + (kpi.bonus / kpi.yingfa * 100).toFixed(1) + '%' : '') +
        (kpi.bisui > 0 ? '；年终奖单另记录合理避税 ' + fmtMoney(kpi.bisui) + ' 元' : '') + '。'
    });
  }

  return {
    months: line.months, n: n, kpi: kpi, line: line,
    incomeGroups: incomeGroups, incomeItems: incomeItems,
    deductions: deductions, dakouPct: dakouPct, insights: insights
  };
}

// ---------- 新增纯逻辑（v2.6 参考版式） ----------

function r2(v) { return Math.round(v * 100) / 100; }
function num0(v) { return typeof v === 'number' ? v : 0; }

function isBonusRow(r) {
  var c = String(r.cat || '').replace(/[\s\u3000]/g, '');
  return c !== '' && c !== '常规工资';
}

// 加发类别的统称：全部含「年终」→ 年终奖；否则叫「加发」
function bonusName(rows) {
  var bonusRows = rows.filter(isBonusRow);
  if (!bonusRows.length) return '年终奖';
  var allNianzhong = bonusRows.every(function (r) {
    return String(r.cat || '').indexOf('年终') !== -1;
  });
  return allNianzhong ? '年终奖' : '加发';
}

// 英雄区统计：全年实发 / 应发 / 月均 / 月均（不含年终奖）
function heroStats(rows) {
  var allS = 0, allG = 0, regS = 0, bonusS = 0;
  var mAll = {}, mReg = {};
  rows.forEach(function (r) {
    var s = num0(r.values['实发']), g = num0(r.values['应发']);
    allS += s; allG += g;
    mAll[r.month] = 1;
    if (isBonusRow(r)) bonusS += s;
    else { regS += s; mReg[r.month] = 1; }
  });
  var cAll = Object.keys(mAll).length;
  var cReg = Object.keys(mReg).length;
  return {
    shifa: r2(allS),
    yingfa: r2(allG),
    bonusShifa: r2(bonusS),
    bonusName: bonusName(rows),
    avg: cAll ? r2(allS / cAll) : 0,
    avgExcl: cReg ? r2(regS / cReg) : 0,
    monthCount: cAll,
    recordCount: rows.length
  };
}

// 月度序列（常规 / 加发分列），供柱图、累计线、悬浮提示使用
function buildSeries(rows, includeBonus) {
  var byMonth = {};
  rows.forEach(function (r) {
    var m = byMonth[r.month];
    if (!m) m = byMonth[r.month] = { month: r.month, reg: { yingfa: 0, shifa: 0, dakou: 0 }, bonus: { yingfa: 0, shifa: 0, dakou: 0 }, count: 0 };
    var t = isBonusRow(r) ? m.bonus : m.reg;
    t.yingfa += num0(r.values['应发']);
    t.shifa += num0(r.values['实发']);
    t.dakou += num0(r.values['代扣代缴小计']);
    m.count++;
  });
  var items = Object.keys(byMonth).sort().map(function (k) { return byMonth[k]; });
  items.forEach(function (it) {
    ['yingfa', 'shifa', 'dakou'].forEach(function (k) {
      it.reg[k] = r2(it.reg[k]); it.bonus[k] = r2(it.bonus[k]);
    });
  });
  return { items: items, includeBonus: !!includeBonus };
}

// 「值得关注的月份」故事卡（最多 3 条，按月去重）
function buildStories(rows) {
  var bname = bonusName(rows);
  var monthly = aggregateByMonth(rows);
  var stories = [];
  var used = {};
  function aggVal(month, col) {
    for (var i = 0; i < monthly.length; i++) {
      if (monthly[i].month === month) return num0(monthly[i].values[col]);
    }
    return 0;
  }

  // 1) 年终奖 / 加发月份
  var bonusRows = rows.filter(isBonusRow);
  if (bonusRows.length) {
    var bm = bonusRows[0].month;
    var bSum = 0, bCount = 0;
    bonusRows.forEach(function (r) {
      if (r.month === bm) { bSum += num0(r.values['实发']); bCount++; }
    });
    var total = aggVal(bm, '实发');
    used[bm] = 1;
    stories.push({
      month: bm,
      title: bname + '实发 ' + fmtMoney(r2(bSum)) + ' 元',
      desc: monthLabel(bm) + '共 ' + bCount + ' 笔加发，当月合计实发 ' + fmtMoney(r2(total)) +
        ' 元，其中常规工资实发 ' + fmtMoney(r2(total - bSum)) + ' 元。'
    });
  }

  if (monthly.length >= 2) {
    // 2) 最大环比降幅
    var drop = null;
    for (var i = 1; i < monthly.length; i++) {
      var prev = num0(monthly[i - 1].values['实发']);
      var cur = num0(monthly[i].values['实发']);
      if (prev > 0 && (prev - cur) / prev > (drop ? (drop.prev - drop.cur) / drop.prev : 0.08)) {
        drop = { month: monthly[i].month, prev: prev, cur: cur };
      }
    }
    if (drop && !used[drop.month]) {
      used[drop.month] = 1;
      stories.push({
        month: drop.month, warn: true,
        title: '实发金额明显回落',
        desc: monthLabel(drop.month) + '实发 ' + fmtMoney(r2(drop.cur)) + ' 元，比上月减少 ' +
          fmtMoney(r2(drop.prev - drop.cur)) + ' 元（' + fmtMoney(r2(drop.prev)) + ' → ' + fmtMoney(r2(drop.cur)) + '）。'
      });
    }

    // 3) 公积金 / 养老基数跳变
    var jumps = ['住房公积金_个人', '养老保险_个人'];
    for (var j = 0; j < jumps.length; j++) {
      var c = jumps[j];
      for (var k = 1; k < monthly.length; k++) {
        var p = num0(monthly[k - 1].values[c]);
        var q = num0(monthly[k].values[c]);
        if (p > 0 && Math.abs(q - p) / p > 0.15) {
          if (!used[monthly[k].month]) {
            used[monthly[k].month] = 1;
            stories.push({
              month: monthly[k].month,
              title: c.replace('_个人', '') + '扣款变化',
              desc: monthLabel(monthly[k].month) + '由 ' + fmtMoney(r2(p)) + ' 变为 ' + fmtMoney(r2(q)) +
                ' 元（' + (q > p ? '上调' : '下调') + '），疑似社保公积金基数调整。'
            });
          }
          break;
        }
      }
    }
  }

  // 4) 实发最高月
  var best = null;
  monthly.forEach(function (m) {
    var v = num0(m.values['实发']);
    if (!best || v > num0(best.values['实发'])) best = m;
  });
  if (best && !used[best.month] && stories.length < 3) {
    used[best.month] = 1;
    var sum = monthly.reduce(function (a, m) { return a + num0(m.values['实发']); }, 0);
    var mean = monthly.length ? sum / monthly.length : 0;
    stories.push({
      month: best.month,
      title: '实发全年最高',
      desc: monthLabel(best.month) + '实发 ' + fmtMoney(r2(num0(best.values['实发']))) +
        ' 元，比月均（' + fmtMoney(r2(mean)) + ' 元）多 ' + fmtMoney(r2(num0(best.values['实发']) - mean)) + ' 元。'
    });
  }

  return stories.slice(0, 3);
}

// 柱 / 轴刻度的「好看」步长：1 / 2 / 2.5 / 5 / 10 × 10^n
function niceStep(raw) {
  if (!(raw > 0)) return 1;
  var p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
  var cands = [1, 2, 2.5, 5, 10];
  for (var i = 0; i < cands.length; i++) {
    if (raw <= cands[i] * p) return cands[i] * p;
  }
  return 10 * p;
}

function fmtWhole(v) {
  return String(Math.round(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// 刻度文字：整万显示「X万」，否则千分位整数
function tickText(v) {
  if (v >= 10000) {
    var w = v / 10000;
    return (w % 1 === 0 ? String(w) : String(Math.round(w * 10) / 10)) + '万';
  }
  return fmtWhole(v);
}

function fmtMoney(v) {
  var v2 = toNum(v);
  if (typeof v2 !== 'number') return String(v);
  var s = Math.abs(v2).toFixed(2);
  var parts = s.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (v2 < 0 ? '-' : '') + parts.join('.');
}

function monthLabel(m) { return parseInt(m.slice(4), 10) + '月'; }

// ---------- SVG 生成 ----------

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// 环形图 + 图例（收入构成 / 代扣构成）
function renderDonut(items, centerLabel, centerValue) {
  var total = items.reduce(function (s, d) { return s + d.total; }, 0);
  if (total <= 0) return '';
  var R = 58, C = 2 * Math.PI * R;
  var offset = 0;
  var segs = items.map(function (d, i) {
    var frac = d.total / total;
    var len = frac * C;
    var color = PALETTE[i % PALETTE.length];
    var seg = '<circle cx="80" cy="80" r="' + R + '" fill="none" stroke="' + color +
      '" stroke-width="20" stroke-dasharray="' + (len - 1.5).toFixed(2) + ' ' + (C - len + 1.5).toFixed(2) +
      '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 80 80)">' +
      '<title>' + esc(d.name) + '：' + fmtMoney(d.total) + '（' + d.pct + '%）</title></circle>';
    offset += len;
    return seg;
  }).join('');
  var svg = '<svg viewBox="0 0 160 160" role="img">' + segs +
    '<text x="80" y="75" text-anchor="middle" class="chart-text strong" style="font-size:12px;font-weight:700">' +
    esc(centerValue) + '</text>' +
    '<text x="80" y="92" text-anchor="middle" class="chart-text" style="font-size:10px">' + esc(centerLabel) + '</text></svg>';
  var legend = '<div class="legend" style="flex-direction:column;gap:6px">' + items.map(function (d, i) {
    return '<span><span class="dot" style="background:' + PALETTE[i % PALETTE.length] + '"></span>' +
      esc(d.name) + '　' + fmtMoney(d.total) + (d.pct !== undefined ? ' · ' + d.pct + '%' : '') + '</span>';
  }).join('') + '</div>';
  return svg + legend;
}

// 实发构成环：常规工资 vs 年终奖 / 加发，中心显示占比
function renderSplitRing(hero) {
  var total = hero.shifa;
  if (total <= 0) return '';
  var reg = r2(total - hero.bonusShifa);
  var bonus = hero.bonusShifa;
  var pct = bonus > 0 ? (bonus / total * 100).toFixed(1) + '%' : '0%';
  var R = 62, C = 2 * Math.PI * R;
  var frac = total > 0 ? bonus / total : 0;
  var segs;
  if (bonus > 0 && frac < 0.999) {
    segs =
      '<circle cx="80" cy="80" r="' + R + '" fill="none" stroke="var(--blue)" stroke-width="21" ' +
      'stroke-dasharray="' + ((1 - frac) * C - 2).toFixed(2) + ' ' + (C - (1 - frac) * C + 2).toFixed(2) +
      '" stroke-dashoffset="0" transform="rotate(-90 80 80)"/>' +
      '<circle cx="80" cy="80" r="' + R + '" fill="none" stroke="' + GOLD + '" stroke-width="21" ' +
      'stroke-dasharray="' + (frac * C - 2).toFixed(2) + ' ' + (C - frac * C + 2).toFixed(2) +
      '" stroke-dashoffset="' + (-(1 - frac) * C).toFixed(2) + '" transform="rotate(-90 80 80)"/>';
  } else {
    segs = '<circle cx="80" cy="80" r="' + R + '" fill="none" stroke="' + (bonus > 0 ? GOLD : 'var(--blue)') +
      '" stroke-width="21"/>';
  }
  var svg = '<svg viewBox="0 0 160 160" role="img">' + segs + '</svg>' +
    '<div class="ring-center"><strong>' + esc(pct) + '</strong><span>' + esc(hero.bonusName) + '占比</span></div>';
  var legend = '<div class="legend col">' +
    '<span><span class="dot" style="background:var(--blue)"></span>月度工资　<b>¥' + fmtMoney(reg) + '</b></span>' +
    '<span><span class="dot" style="background:' + GOLD + '"></span>' + esc(hero.bonusName) + '　<b>¥' + fmtMoney(bonus) + '</b></span>' +
    '</div>';
  return svg + legend;
}

// ---------- 渲染与交互 ----------

function $(id) { return document.getElementById(id); }

function setStatus(text, kind) {
  var bar = $('statusBar');
  if (!text) { bar.className = 'status hidden'; bar.textContent = ''; return; }
  bar.className = 'status' + (kind ? ' ' + kind : '');
  bar.textContent = text;
}

function barList(container, items, base) {
  var max = Math.max.apply(null, items.map(function (d) { return d.total; }));
  container.innerHTML = items.map(function (d, i) {
    var w = Math.max(2, Math.round(d.total / max * 100));
    return '<div class="bar-row">' +
      '<span class="b-label" title="' + esc(d.name) + '">' + esc(d.name.replace('_个人', '')) + '</span>' +
      '<span class="bar-track"><span class="bar-fill" style="width:' + w + '%;background:' + PALETTE[i % PALETTE.length] + '"></span></span>' +
      '<span class="b-val">' + fmtMoney(d.total) + (d.pct !== undefined ? ' · ' + d.pct + '%' : '') + '</span>' +
      '</div>';
  }).join('');
}

// ---------- 交互式月度图（柱 / 累计线 + 悬浮提示） ----------

var currentRows = [];
var mode = 'n';            // n=实发 | g=应发 | acc=累计实发
var includeBonus = false;

function renderChart() {
  var host = $('monthChart');
  if (!currentRows.length || !host || !host.clientWidth) return;
  var tip = $('chartTip');
  tip.hidden = true;

  var ser = buildSeries(currentRows, includeBonus);
  var items = ser.items;
  var n = items.length;
  if (!n) return;

  var W = Math.max(320, host.clientWidth), H = 300;
  var padL = 52, padR = 12, padT = 28, padB = 32;
  var iw = W - padL - padR, ih = H - padT - padB;
  var cell = iw / n;
  var base = padT + ih;

  // 取值
  var data = items.map(function (it) {
    var reg = mode === 'g' ? it.reg.yingfa : it.reg.shifa;
    var bon = includeBonus ? (mode === 'g' ? it.bonus.yingfa : it.bonus.shifa) : 0;
    return { it: it, reg: reg, bon: bon };
  });
  if (mode === 'acc') {
    var running = 0;
    data.forEach(function (d) { running += d.reg + d.bon; d.val = r2(running); });
  } else {
    data.forEach(function (d) { d.val = d.reg; });
  }

  var maxV = Math.max.apply(null, data.map(function (d) { return Math.max(d.val, mode === 'acc' ? 0 : d.bon); }));
  var step = niceStep(maxV * 1.02 / 4);
  var yMax = step * 4;
  var Y = function (v) { return base - (v / yMax) * ih; };
  var X = function (i) { return padL + cell * (i + 0.5); };

  // 网格与刻度
  var svg = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="月度收入图">';
  svg += '<defs>' +
    '<linearGradient id="gBarN" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#8fb4e0"/><stop offset="1" stop-color="#6ea8dc"/></linearGradient>' +
    '<linearGradient id="gBarG" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#b6a8ee"/><stop offset="1" stop-color="#a294e4"/></linearGradient>' +
    '<linearGradient id="gArea" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#7f9be0" stop-opacity="0.26"/><stop offset="1" stop-color="#7f9be0" stop-opacity="0.02"/></linearGradient>' +
    '</defs>';
  for (var g = 0; g <= 4; g++) {
    var gv = step * g, gy = Y(gv);
    svg += '<line x1="' + padL + '" y1="' + gy.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + gy.toFixed(1) +
      '" stroke="var(--glass-border)" stroke-width="1"' + (g ? ' stroke-dasharray="3 4"' : '') + '/>' +
      '<text x="' + (padL - 8) + '" y="' + (gy + 3.5).toFixed(1) + '" text-anchor="end" class="chart-text">' +
      tickText(gv) + '</text>';
  }

  var peakIdx = 0;
  data.forEach(function (d, i) { if (d.val > data[peakIdx].val) peakIdx = i; });
  var labelAll = mode === 'acc' ? false : cell >= 36;

  if (mode === 'acc') {
    // 累计折线 + 面积
    var pts = data.map(function (d, i) { return X(i).toFixed(1) + ',' + Y(d.val).toFixed(1); });
    svg += '<path d="M' + pts.join(' L') + '" fill="none" stroke="#7f9be0" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>';
    svg += '<path d="M' + padL + ',' + base + ' L' + pts.join(' L') + ' L' + X(n - 1).toFixed(1) + ',' + base + ' Z" fill="url(#gArea)"/>';
    data.forEach(function (d, i) {
      var isBonusDot = includeBonus && d.bon > 0;
      svg += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(d.val).toFixed(1) + '" r="' + (i === n - 1 ? 4.4 : 3.4) +
        '" fill="' + (isBonusDot ? GOLD : '#7f9be0') + '" stroke="var(--card-solid, rgba(255,255,255,0.85))" stroke-width="1.6"/>';
      if (i === n - 1 || i === peakIdx) {
        svg += '<text x="' + X(i).toFixed(1) + '" y="' + (Y(d.val) - 10).toFixed(1) +
          '" text-anchor="middle" class="chart-text strong" style="font-size:11px">' + fmtWhole(d.val) + '</text>';
      }
    });
  } else {
    // 柱状：常规 + （可选）年终奖并排
    var pair = includeBonus && data.some(function (d) { return d.bon > 0; });
    var bw = Math.min(pair ? cell * 0.36 : cell * 0.52, pair ? 34 : 38);
    data.forEach(function (d, i) {
      var cx = X(i);
      if (pair && d.bon > 0) {
        var x1 = cx - bw - 2, x2 = cx + 2;
        if (d.reg > 0) svg += '<rect x="' + x1.toFixed(1) + '" y="' + Y(d.reg).toFixed(1) + '" width="' + bw.toFixed(1) +
          '" height="' + (base - Y(d.reg)).toFixed(1) + '" rx="5" fill="url(#gBarN)"/>';
        svg += '<rect x="' + x2.toFixed(1) + '" y="' + Y(d.bon).toFixed(1) + '" width="' + bw.toFixed(1) +
          '" height="' + (base - Y(d.bon)).toFixed(1) + '" rx="5" fill="' + GOLD + '"/>';
        svg += '<text x="' + (x2 + bw / 2).toFixed(1) + '" y="' + (Y(d.bon) - 6).toFixed(1) +
          '" text-anchor="middle" class="chart-text" style="font-size:10px" fill="' + GOLD + '">' + fmtWhole(d.bon) + '</text>';
        if (labelAll || i === peakIdx) {
          svg += '<text x="' + (x1 + bw / 2).toFixed(1) + '" y="' + (Y(d.reg) - 6).toFixed(1) +
            '" text-anchor="middle" class="chart-text strong" style="font-size:10.5px">' + fmtWhole(d.reg) + '</text>';
        }
      } else {
        if (d.reg > 0) svg += '<rect x="' + (cx - bw / 2).toFixed(1) + '" y="' + Y(d.reg).toFixed(1) + '" width="' + bw.toFixed(1) +
          '" height="' + (base - Y(d.reg)).toFixed(1) + '" rx="5" fill="url(#' + (mode === 'g' ? 'gBarG' : 'gBarN') + ')"/>';
        if ((labelAll || i === peakIdx) && d.reg > 0) {
          svg += '<text x="' + cx.toFixed(1) + '" y="' + (Y(d.reg) - 6).toFixed(1) +
            '" text-anchor="middle" class="chart-text strong" style="font-size:10.5px">' + fmtWhole(d.reg) + '</text>';
        }
      }
    });
  }

  // X 轴月份标签（太挤时隔一显示）
  data.forEach(function (d, i) {
    if (cell < 24 && i % 2 === 1) return;
    var isBonus = includeBonus && d.bon > 0;
    svg += '<text x="' + X(i).toFixed(1) + '" y="' + (H - 10) + '" text-anchor="middle" class="chart-text"' +
      (isBonus ? ' style="fill:' + GOLD + ';font-weight:600"' : '') + '>' + monthLabel(d.it.month) + '</text>';
  });
  svg += '</svg>';

  // 悬浮命中区
  var hits = '';
  data.forEach(function (d, i) {
    hits += '<button class="chart-hit" data-i="' + i + '" style="left:' + (padL + cell * i).toFixed(1) +
      'px;width:' + cell.toFixed(1) + 'px" aria-label="' + monthLabel(d.it.month) + '明细"></button>';
  });
  host.innerHTML = svg + hits;

  var tipData = data;
  Array.prototype.forEach.call(host.querySelectorAll('.chart-hit'), function (b) {
    b.addEventListener('pointerenter', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;
      showTip(b, tipData[Number(b.dataset.i)]);
    });
    b.addEventListener('pointerleave', hideTip);
    b.addEventListener('focus', function () { showTip(b, tipData[Number(b.dataset.i)]); });
    b.addEventListener('blur', hideTip);
  });

  // 图例
  var keyName = mode === 'g' ? '应发' : mode === 'acc' ? '累计实发' : '实发';
  var keyColor = mode === 'g' ? 'var(--purple)' : '#6ea8dc';
  var key = '<span><span class="dot" style="background:' + (mode === 'acc' ? '#7f9be0' : keyColor) + '"></span>' + keyName + '</span>';
  if (includeBonus) key += '<span><span class="dot" style="background:' + GOLD + '"></span>年终奖 / 加发</span>';
  $('chartKey').innerHTML = key;
}

function hideTip() { var t = $('chartTip'); if (t) t.hidden = true; }

function showTip(hitEl, d) {
  var tip = $('chartTip'), host = $('monthChart');
  var it = d.it;
  var hasBonus = it.bonus.shifa > 0 || it.bonus.yingfa > 0;
  var heading = monthLabel(it.month) + (hasBonus && includeBonus ? '（含年终奖）' : '') +
    (mode === 'acc' ? ' · 累计' : '');
  var rowsHtml = '<div><span>应发</span><b>¥' + fmtMoney(it.reg.yingfa + it.bonus.yingfa) + '</b></div>' +
    '<div><span>实发</span><b>¥' + fmtMoney(it.reg.shifa + it.bonus.shifa) + '</b></div>' +
    '<div><span>代扣</span><b>¥' + fmtMoney(it.reg.dakou + it.bonus.dakou) + '</b></div>';
  if (mode === 'acc') rowsHtml += '<div><span>累计实发</span><b>¥' + fmtMoney(d.val) + '</b></div>';
  if (hasBonus && includeBonus) rowsHtml += '<div class="tip-bonus"><span>年终奖 / 加发</span><b>¥' + fmtMoney(it.bonus.shifa) + '</b></div>';
  tip.innerHTML = '<b>' + heading + '</b>' + rowsHtml;
  tip.hidden = false;
  // 提示元素挂在卡片层（.card position:relative），按卡片定位
  var card = tip.offsetParent || document.body;
  var hb = hitEl.getBoundingClientRect(), cb = card.getBoundingClientRect();
  var x = hb.left - cb.left + hb.width / 2;
  var left = x > cb.width / 2 ? x - tip.offsetWidth - 12 : x + 12;
  tip.style.left = Math.max(6, Math.min(left, cb.width - tip.offsetWidth - 6)) + 'px';
  tip.style.top = (host.offsetTop + 12) + 'px';
}

// ---------- 总渲染 ----------

function renderAll(rows) {
  currentRows = rows.slice().sort(function (a, b) {
    if (a.month !== b.month) return a.month < b.month ? -1 : 1;
    return (isBonusRow(a) ? 1 : 0) - (isBonusRow(b) ? 1 : 0);
  });
  var stats = computeStats(currentRows);
  var hero = heroStats(currentRows);
  var year = currentRows[0].month.slice(0, 4);

  // 英雄区
  $('heroTitle').textContent = year + ' 年度工资总览';
  $('heroNet').textContent = fmtMoney(hero.shifa);
  $('heroGross').textContent = '¥' + fmtMoney(hero.yingfa);
  $('heroAvg').textContent = '¥' + fmtMoney(hero.avg);
  $('heroAvgExcl').textContent = '¥' + fmtMoney(hero.avgExcl);
  $('heroAvgExclLabel').textContent = '（不含' + hero.bonusName + '）';
  $('heroSub').textContent = currentRows[0].month.slice(0, 4) + '.' + currentRows[0].month.slice(4) + ' — ' +
    currentRows[currentRows.length - 1].month.slice(0, 4) + '.' + currentRows[currentRows.length - 1].month.slice(4) +
    ' · 共 ' + hero.monthCount + ' 个月' +
    (hero.recordCount > hero.monthCount ? ' / ' + hero.recordCount + ' 笔记录（含' + hero.bonusName + '等加发 ' + (hero.recordCount - hero.monthCount) + ' 笔）' : '') +
    ' · 全部本地计算';

  renderChart();

  // 实发构成环
  $('splitRing').innerHTML = renderSplitRing(hero);

  // 收入构成
  var ig = stats.incomeGroups.filter(function (g) { return g.total > 0; });
  $('incomeDonut').innerHTML = ig.length ? renderDonut(ig, '全年应发', fmtMoney(stats.kpi.yingfa)) : '';
  barList($('incomeBars'), stats.incomeItems);

  // 代扣构成
  $('deductDonut').innerHTML = stats.deductions.length
    ? renderDonut(stats.deductions, '全年代扣', fmtMoney(stats.kpi.dakou)) : '';
  barList($('deductBars'), stats.deductions);
  $('deductTotal').textContent = '¥' + fmtMoney(stats.kpi.dakou) + ' · 占应发 ' + stats.dakouPct + '%';

  // 值得关注的月份
  var st = buildStories(currentRows);
  $('stories').innerHTML = st.map(function (s) {
    return '<button class="story' + (s.warn ? ' warn' : '') + '" data-month="' + s.month + '">' +
      '<span class="month">' + monthLabel(s.month) + '</span>' +
      '<span class="story-body"><b>' + s.title + '</b><span>' + s.desc + '</span></span>' +
      '</button>';
  }).join('');
  $('storyCard').classList.toggle('hidden', !st.length);

  // 薪酬明细表
  $('ledgerBody').innerHTML = currentRows.map(function (r, i) {
    var g = num0(r.values['应发']), d = num0(r.values['代扣代缴小计']), s = num0(r.values['实发']);
    return '<tr data-idx="' + i + '" title="点击查看明细">' +
      '<td>' + monthLabel(r.month) + '</td>' +
      '<td>' + esc(r.cat || '常规工资') + '</td>' +
      '<td>' + fmtMoney(g) + '</td>' +
      '<td>' + fmtMoney(d) + '</td>' +
      '<td class="strong-col">' + fmtMoney(s) + '</td>' +
      '<td class="chev">›</td></tr>';
  }).join('');
  $('ledgerFoot').innerHTML = '<tr><td colspan="2">全年合计</td><td>' + fmtMoney(stats.kpi.yingfa) +
    '</td><td>' + fmtMoney(stats.kpi.dakou) + '</td><td class="strong-col">' + fmtMoney(stats.kpi.shifa) + '</td><td></td></tr>';
  $('ledgerCount').textContent = '共 ' + currentRows.length + ' 笔 · ' + hero.monthCount + ' 个月';

  ['heroCard', 'trendCard', 'mixCard', 'incomeCard', 'deductCard', 'ledgerCard'].forEach(function (id) {
    $(id).classList.remove('hidden');
  });
  $('dropZone').classList.add('hidden');
  setStatus('');
}

// ---------- 明细弹窗 ----------

function openDetail(list) {
  if (!list || !list.length) return;
  hideTip();
  var dlg = $('detailDialog');
  var r0 = list[0];
  var paired = list.length > 1;
  $('dlgTitle').textContent = r0.month.slice(0, 4) + ' 年 ' + monthLabel(r0.month) + ' · ' + (paired ? '薪酬明细' : (r0.cat || '常规工资'));
  var sumG = 0, sumD = 0, sumS = 0;
  list.forEach(function (r) {
    sumG += num0(r.values['应发']); sumD += num0(r.values['代扣代缴小计']); sumS += num0(r.values['实发']);
  });
  $('dlgSub').textContent = (paired ? list.length + ' 笔合计 · ' : '') +
    '应发 ¥' + fmtMoney(r2(sumG)) + ' · 代扣 ¥' + fmtMoney(r2(sumD)) + ' · 实发 ¥' + fmtMoney(r2(sumS));

  var incomeCols = [];
  INCOME_GROUPS.forEach(function (g) { g.cols.forEach(function (c) { incomeCols.push(c); }); });

  function amountRows(cols) {
    return cols.map(function (c) {
      var vals = list.map(function (r) { return num0(r.values[c]); });
      var sum = vals.reduce(function (a, b) { return a + b; }, 0);
      if (!sum) return '';
      return '<div class="amount-row"><span>' + esc(c.replace('_个人', '')) + '</span><b>' + fmtMoney(r2(sum)) + '</b></div>';
    }).join('');
  }

  $('dlgBody').innerHTML = list.map(function (r) {
    return '<section class="slip">' + (paired ? '<h3>' + esc(r.cat || '常规工资') + '</h3>' : '') +
      '<div class="slip-sum">' +
      '<div>应发<b>¥' + fmtMoney(num0(r.values['应发'])) + '</b></div>' +
      '<div>代扣代缴<b>¥' + fmtMoney(num0(r.values['代扣代缴小计'])) + '</b></div>' +
      '<div>实发<b>¥' + fmtMoney(num0(r.values['实发'])) + '</b></div>' +
      '</div>' +
      '<div class="grid-pair">' +
      '<div><header>应发项目</header>' + amountRows(incomeCols) + '</div>' +
      '<div><header>扣款项目</header>' + amountRows(DEDUCTION_COLS) + '</div>' +
      '</div></section>';
  }).join('');

  dlg.showModal();
  dlg.scrollTop = 0;
}

// ---------- 数据载入 ----------

function loadFiles(files) {
  var arr = Array.prototype.slice.call(files || []);
  if (!arr.length) return;
  setStatus('正在解析 ' + arr.length + ' 个文件…');
  var pending = arr.length;
  var collected = [];
  arr.forEach(function (f) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var wb = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        var ws = wb.Sheets['年度汇总'] || wb.Sheets['工资汇总'];
        if (!ws) {
          collected.push({ rows: [], error: '未找到「年度汇总」或「工资汇总」表' });
        } else {
          var parsed = parseHorizontalAOA(XLSX.utils.sheet_to_json(ws, { header: 1, raw: true }));
          collected.push(parsed.error ? { rows: [], error: parsed.error } : parsed);
        }
      } catch (e) {
        collected.push({ rows: [], error: '解析失败：' + e.message });
      }
      if (--pending === 0) afterLoad(collected);
    };
    reader.onerror = function () {
      collected.push({ rows: [], error: '文件读取失败' });
      if (--pending === 0) afterLoad(collected);
    };
    reader.readAsArrayBuffer(f);
  });
}

function afterLoad(results) {
  var rows = [];
  var errs = [];
  results.forEach(function (r) {
    if (r.error) errs.push(r.error);
    else rows = rows.concat(r.rows);
  });
  if (!rows.length) {
    setStatus('没有载入有效数据。' + (errs.length ? errs.join('；') : ''), 'err');
    return;
  }
  renderAll(rows);
}

// ---------- 事件绑定 ----------

var themeBtn = $('themeToggle');
if (typeof chrome !== 'undefined' && chrome.storage) {
  chrome.storage.local.get(['theme'], function (res) {
    document.documentElement.setAttribute('data-theme', res.theme || 'dark');
  });
  themeBtn.addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme') || 'dark';
    var next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    chrome.storage.local.set({ theme: next });
  });
} else {
  // 纯浏览器预览（?mock=1 调试）时无 chrome API
  document.documentElement.setAttribute('data-theme', 'light');
  themeBtn.addEventListener('click', function () {
    var cur = document.documentElement.getAttribute('data-theme');
    document.documentElement.setAttribute('data-theme', cur === 'dark' ? 'light' : 'dark');
  });
}

$('fileInput').addEventListener('change', function () { loadFiles(this.files); this.value = ''; });
var dropZone = $('dropZone');
['dragover', 'dragenter'].forEach(function (ev) {
  dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.add('dragging'); });
});
['dragleave', 'drop'].forEach(function (ev) {
  dropZone.addEventListener(ev, function (e) { e.preventDefault(); dropZone.classList.remove('dragging'); });
});
dropZone.addEventListener('drop', function (e) { loadFiles(e.dataTransfer.files); });

// 图表指标切换
$('modeTabs').addEventListener('click', function (e) {
  var btn = e.target.closest('button[data-mode]');
  if (!btn) return;
  mode = btn.dataset.mode;
  Array.prototype.forEach.call($('modeTabs').querySelectorAll('button'), function (b) {
    b.setAttribute('aria-pressed', String(b === btn));
  });
  renderChart();
});
$('withBonus').addEventListener('change', function () {
  includeBonus = this.checked;
  renderChart();
});

// 值得关注的月份 → 打开当月明细
$('stories').addEventListener('click', function (e) {
  var s = e.target.closest('.story');
  if (!s) return;
  var m = s.dataset.month;
  openDetail(currentRows.filter(function (r) { return r.month === m; }));
});

// 明细表点击
$('ledgerTable').addEventListener('click', function (e) {
  var tr = e.target.closest('tr[data-idx]');
  if (!tr) return;
  openDetail([currentRows[Number(tr.dataset.idx)]]);
});

// 弹窗关闭
$('dlgClose').addEventListener('click', function () { $('detailDialog').close(); });
$('detailDialog').addEventListener('click', function (e) {
  if (e.target === $('detailDialog')) {
    var rect = e.target.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) e.target.close();
  }
});

// 打印
$('printBtn').addEventListener('click', function () { window.print(); });

// 隐私模式：整体隐藏数据区
function setPrivacy(on) {
  $('content').classList.toggle('hidden', on);
  $('curtain').classList.toggle('hidden', !on);
  $('privacyBtn').textContent = on ? '显示数据' : '隐藏金额';
  $('privacyBtn').title = on ? '显示数据' : '隐藏金额';
}
$('privacyBtn').addEventListener('click', function () {
  setPrivacy($('content').classList.contains('hidden'));
});
$('unhideBtn').addEventListener('click', function () { setPrivacy(false); });

// 重绘
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(function () { renderChart(); }).observe($('monthChart'));
}

// ---------- 启动：优先合并页存的数据，其次 ?mock=1 预览 ----------
if (typeof chrome !== 'undefined' && chrome.storage) {
  chrome.storage.local.get(['lastMerged'], function (res) {
    if (res.lastMerged && res.lastMerged.rows && res.lastMerged.rows.length) {
      renderAll(res.lastMerged.rows);
    }
  });
} else if (location.search.indexOf('mock=1') !== -1) {
  // 演示 / 预览数据（参考年度报告的真实数字）
  var MOCK = [
    { month: '202601', values: { '实发': 9701.45, '应发': 12359.92, '代扣代缴小计': 2658.47, '基本工资': 1400, '职位工资': 1626, '津贴补贴': 4720 / 12, '住房补贴': 481.83, '季度奖金': 2016.79, '节日补贴': 3100, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 893.28, '个人所得税': 145.41 } },
    { month: '202602', values: { '实发': 8251.30, '应发': 11063.06, '代扣代缴小计': 2811.76, '基本工资': 16520 / 12, '职位工资': 3000, '季度奖金': 1800, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 893.28, '企业年金_个人': 290.93, '个人所得税': 7.77 } },
    { month: '202603', values: { '实发': 8916.20, '应发': 11786.45, '代扣代缴小计': 2870.25, '基本工资': 16520 / 12, '职位工资': 3026, '季度奖金': 2100, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 893.28, '企业年金_个人': 290.93, '个人所得税': 44.08 } },
    { month: '202607', values: { '实发': 8614.94, '应发': 11484.34, '代扣代缴小计': 2869.40, '基本工资': 16520 / 12, '职位工资': 3026, '月度奖金': 1400, '防暑降温费': 300, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 893.28, '企业年金_个人': 290.93, '个人所得税': 65.41 } },
    { month: '202608', values: { '实发': 6915.94, '应发': 11760.68, '代扣代缴小计': 4844.74, '基本工资': 16520 / 12, '职位工资': 3026, '月度奖金': 1500, '防暑降温费': 300, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '住房公积金调整_个人': 993.84, '企业年金_个人': 290.93, '个人所得税': 53.07 } },
    { month: '202610', values: { '实发': 8594.00, '应发': 12456.59, '代扣代缴小计': 3862.59, '基本工资': 16520 / 12, '职位工资': 3100, '季度奖金': 2425.18, '采暖补贴': 1700, '节日补贴': 1000, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '企业年金_个人': 290.93, '个人所得税': 64.76 } },
    { month: '202611', values: { '实发': 6463.63, '应发': 10300.54, '代扣代缴小计': 3836.91, '基本工资': 16520 / 12, '职位工资': 3100, '季度奖金': 1969.13, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '企业年金_个人': 290.93, '个人所得税': 39.08 } },
    { month: '202612', values: { '实发': 3833.71, '应发': 7631.54, '代扣代缴小计': 3797.83, '基本工资': 16520 / 12, '职位工资': 3100, '专项奖金': 1111.54, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '企业年金_个人': 290.93 } },
    { month: '202612', cat: '年终奖金', values: { '实发': 74158.36, '应发': 78464.77, '代扣代缴小计': 4306.41, '月度奖金': 1811.41, '季度奖金': 1969.13, '上年奖金清算': -685, '职业发展清算': 903, '年终一次性': 74466.23, '个人所得税': 3226.41, '年终奖税': 1080, '合理避税': 2970.18 } }
  ];
  renderAll(MOCK);
}
