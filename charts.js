// 年度图表 —— 读年报/横版数据，本地计算并渲染 SVG 图表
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
// rows 可含同月多条记录（月薪 + 年终奖金）；折线 / 月均 / 环比按月聚合，构成按记录求和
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

// 双折线图（应发 / 实发）
function renderLineSVG(stats) {
  var W = 680, H = 290, padL = 62, padR = 14, padT = 16, padB = 34;
  var iw = W - padL - padR, ih = H - padT - padB;
  var n = stats.line.months.length;
  var all = stats.line.yingfa.concat(stats.line.shifa);
  var maxV = Math.max.apply(null, all) * 1.08 || 1;

  var x = function (i) { return n === 1 ? padL + iw / 2 : padL + iw * i / (n - 1); };
  var y = function (v) { return padT + ih * (1 - v / maxV); };

  var grid = '';
  for (var g = 0; g <= 4; g++) {
    var gv = maxV * g / 4;
    var gy = y(gv);
    grid += '<line x1="' + padL + '" y1="' + gy + '" x2="' + (W - padR) + '" y2="' + gy +
      '" stroke="var(--glass-border)" stroke-width="1"/>' +
      '<text x="' + (padL - 8) + '" y="' + (gy + 3.5) + '" text-anchor="end" class="chart-text">' +
      fmtMoney(gv).replace('.00', '') + '</text>';
  }

  var xlabels = '';
  stats.line.months.forEach(function (m, i) {
    xlabels += '<text x="' + x(i) + '" y="' + (H - 10) + '" text-anchor="middle" class="chart-text">' +
      monthLabel(m) + '</text>';
  });

  var series = function (arr, color, name) {
    var pts = arr.map(function (v, i) { return x(i).toFixed(1) + ',' + y(v).toFixed(1); }).join(' ');
    var dots = arr.map(function (v, i) {
      return '<circle cx="' + x(i).toFixed(1) + '" cy="' + y(v).toFixed(1) + '" r="3.4" fill="' + color + '">' +
        '<title>' + name + ' ' + monthLabel(stats.line.months[i]) + '：' + fmtMoney(v) + '</title></circle>';
    }).join('');
    return '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2.4" ' +
      'stroke-linecap="round" stroke-linejoin="round"/>' + dots;
  };

  return '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img">' + grid + xlabels +
    series(stats.line.yingfa, 'var(--blue)', '应发') +
    series(stats.line.shifa, 'var(--purple)', '实发') + '</svg>' +
    '<div class="legend">' +
    '<span><span class="dot" style="background:var(--blue)"></span>应发工资</span>' +
    '<span><span class="dot" style="background:var(--purple)"></span>实发工资</span>' +
    '</div>';
}

// 环形图 + 图例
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

function renderAll(rows) {
  var stats = computeStats(rows);

  $('reportTitle').textContent = stats.months[0].slice(0, 4) + ' 年度工资总览';
  $('reportSub').textContent = stats.months[0].slice(0, 4) + '.' + stats.months[0].slice(4) + ' — ' +
    stats.months[stats.months.length - 1].slice(0, 4) + '.' + stats.months[stats.months.length - 1].slice(4) +
    ' · 共 ' + stats.kpi.monthCount + ' 个月' +
    (stats.n > stats.kpi.monthCount ? '（含年终奖金等加发 ' + (stats.n - stats.kpi.monthCount) + ' 条）' : '') +
    ' · 全部本地计算';

  var kpis = [
    { label: '全年应发工资', value: fmtMoney(stats.kpi.yingfa), note: '' },
    { label: '全年实发（到手）', value: fmtMoney(stats.kpi.shifa), note: '' },
    { label: '月均到手', value: fmtMoney(stats.kpi.avgShifa), note: stats.kpi.monthCount + ' 个月平均' },
    { label: '全年代扣合计', value: fmtMoney(stats.kpi.dakou), note: '占应发 ' + stats.dakouPct + '%' },
    { label: '全年个人所得税', value: fmtMoney(stats.kpi.tax), note: '' }
  ];
  if (stats.kpi.bisui > 0) {
    kpis.push({ label: '全年合理避税', value: fmtMoney(stats.kpi.bisui), note: '来自年终奖单' });
  }
  $('kpiGrid').innerHTML = kpis.map(function (k) {
    return '<div class="kpi"><div class="kpi-label">' + k.label + '</div>' +
      '<div class="kpi-value">' + k.value + '</div>' +
      (k.note ? '<div class="kpi-note">' + k.note + '</div>' : '') + '</div>';
  }).join('');

  $('lineChart').innerHTML = renderLineSVG(stats);
  $('trendInsights').innerHTML = stats.insights.map(function (ins) {
    return '<li>' + ins.text + '</li>';
  }).join('');

  var ig = stats.incomeGroups.filter(function (g) { return g.total > 0; });
  $('incomeDonut').innerHTML = ig.length ? renderDonut(ig, '全年应发', fmtMoney(stats.kpi.yingfa)) : '';
  barList($('incomeBars'), stats.incomeItems);

  $('deductDonut').innerHTML = stats.deductions.length
    ? renderDonut(stats.deductions, '全年代扣', fmtMoney(stats.kpi.dakou)) : '';
  barList($('deductBars'), stats.deductions);

  ['kpiCard', 'trendCard', 'incomeCard', 'deductCard'].forEach(function (id) {
    $(id).classList.remove('hidden');
  });
  $('dropZone').classList.add('hidden');
  setStatus('');
}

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

// ---------- 主题（与 popup 一致） ----------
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
    { month: '202607', values: { '实发': 8614.94, '应发': 11484.34, '代扣代缴小计': 2869.40, '基本工资': 16520 / 12, '职位工资': 3026, '月度奖金': 1400, '防暑降温费': 300, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 893.28, '企业年金_个人': 290.93, '个人所得税': 65.41 } },
    { month: '202608', values: { '实发': 6915.94, '应发': 11760.68, '代扣代缴小计': 4844.74, '基本工资': 16520 / 12, '职位工资': 3026, '月度奖金': 1500, '防暑降温费': 300, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '住房公积金调整_个人': 993.84, '企业年金_个人': 290.93, '个人所得税': 53.07 } },
    { month: '202610', values: { '实发': 8594.00, '应发': 12456.59, '代扣代缴小计': 3862.59, '基本工资': 16520 / 12, '职位工资': 3100, '季度奖金': 2425.18, '采暖补贴': 1700, '节日补贴': 1000, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '企业年金_个人': 290.93, '个人所得税': 64.76 } },
    { month: '202611', values: { '实发': 6463.63, '应发': 10300.54, '代扣代缴小计': 3836.91, '基本工资': 16520 / 12, '职位工资': 3100, '季度奖金': 1969.13, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '企业年金_个人': 290.93, '个人所得税': 39.08 } },
    { month: '202612', values: { '实发': 3833.71, '应发': 7631.54, '代扣代缴小计': 3797.83, '基本工资': 16520 / 12, '职位工资': 3100, '专项奖金': 1111.54, '异地工作补贴': 1000, '通信费补贴': 130, '养老保险_个人': 1258.08, '失业保险_个人': 47.18, '医疗保险_个人': 314.52, '住房公积金_个人': 1887.12, '企业年金_个人': 290.93 } },
    { month: '202612', cat: '年终奖金', values: { '实发': 74158.36, '应发': 78464.77, '代扣代缴小计': 4306.41, '月度奖金': 1811.41, '季度奖金': 1969.13, '上年奖金清算': -685, '职业发展清算': 903, '年终一次性': 74466.23, '个人所得税': 3226.41, '年终奖税': 1080, '合理避税': 2970.18 } }
  ];
  renderAll(MOCK);
}
