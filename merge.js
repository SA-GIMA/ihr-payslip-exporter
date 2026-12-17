// 年度合并 —— 读取多个「工资单横版_*.xlsx」，合并为年报
// 纯逻辑函数在前（可独立测试），页面交互在后

// ---------- 纯逻辑 ----------

var HORIZONTAL_COLUMNS = [
  '月份', '实发', '应发', '代扣代缴小计',
  '基本工资', '职位工资', '津贴补贴', '职务津贴', '住房补贴', '异地工作补贴',
  '职级奖金', '月度奖金', '季度奖金', '专项奖金', '通信费补贴', '节日补贴',
  '专家补贴', '大单奖励', '防暑降温费', '采暖补贴', '1-4月奖金清算',
  '上年奖金清算', '年终一次性',
  '养老保险_个人', '失业保险_个人', '医疗保险_个人', '住房公积金_个人',
  '住房公积金调整_个人', '企业年金_个人', '个人所得税'
];

function toNum(s) {
  var n = parseFloat(String(s).replace(/,/g, ''));
  return isNaN(n) ? String(s) : n;
}

// 与 popup.js 一致的标签归一化
function normalizeLabel(s) {
  return String(s)
    .replace(/[\s\u3000]/g, '')
    .replace(/[（）()]/g, '')
    .replace(/[-—–－_]/g, '');
}

// 月份归一：202611 / "2026-11" / "2026年11月" / 2026.11 → "202611"，失败返回 null
function normalizeMonth(v) {
  if (v === null || v === undefined || v === '') return null;
  var s = String(v).trim();
  var m;
  if (/^\d{6}$/.test(s)) {
    m = [s.slice(0, 4), s.slice(4, 6)];
  } else {
    m = s.match(/(\d{4})\D+(\d{1,2})/);
    if (!m) return null;
    m = [m[1], m[2]];
  }
  var mm = parseInt(m[1], 10);
  if (mm < 1 || mm > 12) return null;
  return m[0] + ('0' + mm).slice(-2);
}

// 解析一张「工资汇总」表的 AOA（sheet_to_json header:1 的结果）
// 返回 { rows: [{month, values}], error }
function parseHorizontalAOA(aoa) {
  // 过滤全空行
  var lines = aoa.filter(function (r) {
    return r && r.some(function (c) { return c !== null && c !== undefined && c !== ''; });
  });
  if (!lines.length) return { rows: [], error: '表里没有数据' };

  var header = lines[0];
  var idx = {};   // 固定列名 → 表头列号
  var monthIdx = -1;
  header.forEach(function (h, i) {
    var k = normalizeLabel(h);
    if (!k) return;
    if (k === '月份') monthIdx = i;
    if (HORIZONTAL_COLUMNS.indexOf(h) !== -1 && idx[h] === undefined) idx[h] = i;
  });

  if (monthIdx === -1) return { rows: [], error: '找不到「月份」列' };
  // 严防误识别：表头至少要对上 2 个固定列，否则当作非本插件导出的文件拒收
  if (Object.keys(idx).length < 2) {
    return { rows: [], error: '表头不是插件导出的「工资汇总」格式' };
  }

  var rows = [];
  lines.slice(1).forEach(function (line) {
    var month = normalizeMonth(line[monthIdx]);
    if (!month) return; // 合计行 / 干扰行自动跳过
    var values = {};
    HORIZONTAL_COLUMNS.forEach(function (col) {
      if (col === '月份') return;
      var i = idx[col];
      if (i === undefined) { values[col] = ''; return; }
      var v = toNum(line[i]);
      values[col] = typeof v === 'number' ? v : '';
    });
    rows.push({ month: month, values: values });
  });
  if (!rows.length) return { rows: [], error: '没有可识别的月份数据行' };
  return { rows: rows, error: null };
}

// 合并多文件解析结果：同月取后导入的（通常是更晚导出的修正版），记录重复
// 返回 { merged: [month 排序后的 {month, values}], dups: [msg] }
function mergeRows(fileRowsList) {
  var byMonth = {};
  var dups = [];
  fileRowsList.forEach(function (fr) {
    fr.rows.forEach(function (r) {
      if (byMonth[r.month]) {
        dups.push(r.month + '（' + byMonth[r.month].source + ' → ' + fr.source + '，采用后者）');
      }
      r.source = fr.source;
      byMonth[r.month] = r;
    });
  });
  var merged = Object.keys(byMonth).sort().map(function (k) { return byMonth[k]; });
  return { merged: merged, dups: dups };
}

// 生成年报 AOA：表头 + 按月排序的数据行 + 合计行（全列无值则该列留空）
function buildAnnualAOA(merged) {
  var aoa = [HORIZONTAL_COLUMNS.slice()];
  merged.forEach(function (r) {
    aoa.push([r.month].concat(HORIZONTAL_COLUMNS.slice(1).map(function (c) {
      return r.values[c] === undefined ? '' : r.values[c];
    })));
  });
  var totals = ['合计'];
  HORIZONTAL_COLUMNS.slice(1).forEach(function (col) {
    var sum = 0, has = false;
    merged.forEach(function (r) {
      var v = r.values[col];
      if (typeof v === 'number') { sum += v; has = true; }
    });
    totals.push(has ? Math.round(sum * 100) / 100 : '');
  });
  aoa.push(totals);
  return aoa;
}

// 输出文件名：单年 → 工资单年报_2026.xlsx；跨年 → 工资单年报_2026-2027.xlsx
function annualFilename(months) {
  var years = [];
  months.forEach(function (m) {
    var y = m.slice(0, 4);
    if (years.indexOf(y) === -1) years.push(y);
  });
  years.sort();
  return '工资单年报_' + (years.length === 1 ? years[0] : years[0] + '-' + years[years.length - 1]) + '.xlsx';
}

// ---------- 页面交互 ----------

function $(id) { return document.getElementById(id); }

function setStatus(text, kind) {
  var bar = $('statusBar');
  if (!text) { bar.className = 'status hidden'; bar.textContent = ''; return; }
  bar.className = 'status' + (kind ? ' ' + kind : '');
  bar.textContent = text;
}

// 主题（与 popup 一致）
var themeBtn = $('themeToggle');
chrome.storage.local.get(['theme'], function (res) {
  document.documentElement.setAttribute('data-theme', res.theme || 'dark');
});
themeBtn.addEventListener('click', function () {
  var cur = document.documentElement.getAttribute('data-theme') || 'dark';
  var next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  chrome.storage.local.set({ theme: next });
});

var loaded = [];   // [{source, rows, error}]

function processFiles(files) {
  var arr = Array.prototype.slice.call(files || []);
  if (!arr.length) return;
  setStatus('正在解析 ' + arr.length + ' 个文件…');

  var pending = arr.length;
  var results = [];
  arr.forEach(function (f) {
    var reader = new FileReader();
    reader.onload = function () {
      var item = { source: f.name, rows: [], error: null };
      try {
        var wb = XLSX.read(new Uint8Array(reader.result), { type: 'array' });
        var ws = wb.Sheets['工资汇总'];
        if (!ws) {
          item.error = '未找到「工资汇总」表（可能是竖版或 v1.0 旧文件）';
        } else {
          var aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true });
          var parsed = parseHorizontalAOA(aoa);
          if (parsed.error) item.error = parsed.error;
          else item.rows = parsed.rows;
        }
      } catch (e) {
        item.error = '解析失败：' + e.message;
      }
      results.push(item);
      if (--pending === 0) afterAllParsed(results);
    };
    reader.onerror = function () {
      results.push({ source: f.name, rows: [], error: '文件读取失败' });
      if (--pending === 0) afterAllParsed(results);
    };
    reader.readAsArrayBuffer(f);
  });
}

function afterAllParsed(results) {
  // 同名文件重新选择时替换旧记录
  results.forEach(function (r) {
    loaded = loaded.filter(function (x) { return x.source !== r.source; });
    loaded.push(r);
  });

  renderFileList();

  var okFiles = loaded.filter(function (x) { return !x.error && x.rows.length; });
  if (!okFiles.length) {
    $('monthCard').classList.add('hidden');
    $('mergeBtn').disabled = true;
    setStatus('没有载入任何有效数据。请确认选择的是插件导出的「工资单横版_*.xlsx」。', 'err');
    return;
  }

  var mr = mergeRows(okFiles);
  currentMerged = mr.merged;

  // 存给图表页用（含合并前的多文件数据行）
  try {
    chrome.storage.local.set({
      lastMerged: {
        savedAt: Date.now(),
        rows: mr.merged.map(function (r) { return { month: r.month, values: r.values }; })
      }
    });
    $('showChartsBtn').disabled = false;
  } catch (e) { /* storage 异常不影响合并功能 */ }

  var first = mr.merged[0].month, last = mr.merged[mr.merged.length - 1].month;
  $('monthSummary').textContent =
    first.slice(0, 4) + '-' + first.slice(4) + ' ~ ' + last.slice(0, 4) + '-' + last.slice(4) +
    '，共 ' + mr.merged.length + ' 个月';
  var dupBadge = $('dupBadge');
  if (mr.dups.length) {
    dupBadge.textContent = '⚠ ' + mr.dups.length + ' 个月重复';
    dupBadge.className = 'check-badge fail';
    dupBadge.title = '重复月份：' + mr.dups.join('；') + '（同月取后导入文件的数值）';
  } else {
    dupBadge.textContent = '✓ 无重复';
    dupBadge.className = 'check-badge pass';
    dupBadge.title = '';
  }
  $('monthCard').classList.remove('hidden');
  $('mergeBtn').disabled = false;

  var fileCount = okFiles.length;
  setStatus(
    '就绪：' + fileCount + ' 个文件、' + mr.merged.length + ' 个月。' +
    (mr.dups.length ? '重复月份已按后导入文件取值。' : '') +
    '点击「生成年度报表」导出。', 'ok'
  );
}

function renderFileList() {
  var wrap = $('fileList');
  wrap.innerHTML = '';
  if (!loaded.length) { $('fileListCard').classList.add('hidden'); return; }
  $('fileListCard').classList.remove('hidden');
  loaded.forEach(function (item) {
    var row = document.createElement('div');
    row.className = 'file-row ' + (item.error || !item.rows.length ? 'bad' : 'ok');
    var name = document.createElement('span');
    name.className = 'name';
    name.textContent = item.source;
    var result = document.createElement('span');
    result.className = 'result';
    result.textContent = item.error || (item.rows.length + ' 个月');
    row.appendChild(name);
    row.appendChild(result);
    wrap.appendChild(row);
  });
}

var currentMerged = null;

$('fileInput').addEventListener('change', function () {
  processFiles(this.files);
  this.value = '';
});

// 拖拽
var dropZone = $('dropZone');
['dragover', 'dragenter'].forEach(function (ev) {
  dropZone.addEventListener(ev, function (e) {
    e.preventDefault();
    dropZone.classList.add('dragging');
  });
});
['dragleave', 'drop'].forEach(function (ev) {
  dropZone.addEventListener(ev, function (e) {
    e.preventDefault();
    dropZone.classList.remove('dragging');
  });
});
dropZone.addEventListener('drop', function (e) {
  processFiles(e.dataTransfer.files);
});

$('showChartsBtn').addEventListener('click', function () {
  chrome.tabs.create({ url: chrome.runtime.getURL('charts.html') });
});

$('mergeBtn').addEventListener('click', function () {
  if (!currentMerged || !currentMerged.length) return;
  var aoa = buildAnnualAOA(currentMerged);
  var fname = annualFilename(currentMerged.map(function (r) { return r.month; }));

  var wb = XLSX.utils.book_new();
  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = HORIZONTAL_COLUMNS.map(function (h) { return { wch: Math.max(10, h.length * 1.8 + 4) }; });
  // 冻结表头
  ws['!freeze'] = { xSplit: 1, ySplit: 1 };
  XLSX.utils.book_append_sheet(wb, ws, '年度汇总');

  var wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  var blob = new Blob([wbout], { type: 'application/octet-stream' });
  var url = URL.createObjectURL(blob);
  chrome.downloads.download(
    {
      url: url,
      filename: '工资单导出/' + fname,
      conflictAction: 'uniquify',
      saveAs: false
    },
    function () {
      URL.revokeObjectURL(url);
      if (chrome.runtime.lastError) {
        setStatus('下载失败：' + chrome.runtime.lastError.message, 'err');
      } else {
        setStatus('已生成 ' + fname + '（' + currentMerged.length + ' 个月 + 合计行），保存在「下载/工资单导出/」。', 'ok');
      }
    }
  );
});
