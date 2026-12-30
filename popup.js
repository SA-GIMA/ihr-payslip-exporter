// 工资单导出助手 —— 弹窗逻辑
var currentData = null;

// ---------- 主题 ----------
var themeBtn = document.getElementById('themeToggle');
chrome.storage.local.get(['theme'], function (res) {
  var t = res.theme || 'dark';
  document.documentElement.setAttribute('data-theme', t);
});
themeBtn.addEventListener('click', function () {
  var cur = document.documentElement.getAttribute('data-theme') || 'dark';
  var next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  chrome.storage.local.set({ theme: next });
});

// ---------- 工具 ----------
function $(id) { return document.getElementById(id); }

function setStatus(text, kind) {
  var bar = $('statusBar');
  if (!text) { bar.className = 'status hidden'; bar.textContent = ''; return; }
  bar.className = 'status' + (kind ? ' ' + kind : '');
  bar.textContent = text;
}

function toNum(s) {
  var n = parseFloat(String(s).replace(/,/g, ''));
  return isNaN(n) ? String(s) : n;
}

function fmt(n) {
  var v = toNum(n);
  return typeof v === 'number' ? v.toFixed(2) : String(n);
}

// 校验：各区块条目合计 ≈ 区块合计
function validate(data) {
  var allPass = true;
  var msgs = [];
  data.sections.forEach(function (sec) {
    var sum = 0, ok = true;
    sec.items.forEach(function (it) {
      var v = toNum(it.value);
      if (typeof v !== 'number') ok = false;
      else sum += v;
    });
    var t = toNum(sec.total);
    if (typeof t !== 'number') ok = false;
    if (!ok || Math.abs(sum - t) > 0.02) {
      allPass = false;
      msgs.push(sec.title + ' 条目合计 ' + sum.toFixed(2) + ' ≠ 页面合计 ' + fmt(sec.total));
    }
  });
  return { pass: allPass, msgs: msgs };
}

// ---------- 读取页面数据 ----------
$('readBtn').addEventListener('click', function () {
  setStatus('正在读取当前页面…');
  chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
    var tab = tabs && tabs[0];
    if (!tab || !tab.id) { setStatus('无法获取当前标签页。', 'err'); return; }
    chrome.scripting.executeScript(
      { target: { tabId: tab.id }, files: ['extract.js'] },
      function (injection) {
        if (chrome.runtime.lastError) {
          setStatus('注入失败：' + chrome.runtime.lastError.message + '。请确认当前在工资详情页面。', 'err');
          return;
        }
        chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_PAYSLIP' }, function (resp) {
          if (chrome.runtime.lastError) {
            setStatus('通信失败：' + chrome.runtime.lastError.message, 'err');
            return;
          }
          if (!resp || !resp.ok) {
            currentData = null;
            $('previewCard').classList.add('hidden');
            $('emptyCard').classList.remove('hidden');
            $('exportBtn').disabled = true;
            $('horizontalBtn').disabled = true;
            setStatus((resp && resp.message) || '读取失败。', 'err');
            return;
          }
          currentData = resp;
          renderPreview(resp);
          if (resp.warnings && resp.warnings.length) {
            // 改版容错：部分区块异常时优先显示异常信息，同时照常灰显已导月份按钮
            setStatus('读取成功，但有异常：' + resp.warnings.join('；'), 'warn');
            applyLedgerHint(resp.period, resp.category, false);
          } else {
            applyLedgerHint(resp.period, resp.category, true);
          }
        });
      }
    );
  });
});

// ---------- 预览渲染 ----------
function renderPreview(data) {
  $('emptyCard').classList.add('hidden');
  $('previewCard').classList.remove('hidden');
  $('pvPeriod').textContent = data.period || '—';
  $('pvCategory').textContent = data.category || '—';
  $('pvUnit').textContent = data.unit || '—';

  var v = validate(data);
  var badge = $('pvCheck');
  badge.textContent = v.pass ? '✓ 校验通过' : '⚠ 数字不一致';
  badge.className = 'check-badge ' + (v.pass ? 'pass' : 'fail');

  var wrap = $('pvSections');
  wrap.innerHTML = '';
  data.sections.forEach(function (sec) {
    var block = document.createElement('div');
    var title = document.createElement('div');
    title.className = 'sec-title';
    title.innerHTML = '<b></b><span class="total"></span>';
    title.querySelector('b').textContent = sec.title;
    title.querySelector('.total').textContent = fmt(sec.total);

    var list = document.createElement('div');
    list.className = 'items';
    sec.items.forEach(function (it) {
      var row = document.createElement('div');
      row.className = 'item-row';
      row.innerHTML = '<span class="lbl"></span><span class="num"></span>';
      row.querySelector('.lbl').textContent = it.label;
      row.querySelector('.num').textContent = fmt(it.value);
      list.appendChild(row);
    });

    block.appendChild(title);
    block.appendChild(list);
    wrap.appendChild(block);
  });

  $('exportBtn').disabled = false;
  $('horizontalBtn').disabled = false;
}

// ---------- 导出台账（chrome.storage 记录已导月份，防重复导出） ----------
var LEDGER_KEY = 'exportLedger';

function getLedger(cb) {
  chrome.storage.local.get([LEDGER_KEY], function (res) { cb(res[LEDGER_KEY] || {}); });
}

function setLedger(l, cb) {
  var o = {}; o[LEDGER_KEY] = l;
  chrome.storage.local.set(o, cb);
}

function stampNow() {
  var d = new Date();
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

// 连续两次导出（如先竖版后横版）会并发读改写台账，用队列串行化避免互相覆盖
var ledgerQueue = Promise.resolve();

// 台账键 = 月份 + 类别后缀（同月月薪与年终奖金各记各的）
function recordExport(period, category, kind) {
  if (!period || period === '未知月份') return;
  var key = period + catSuffix(category);
  ledgerQueue = ledgerQueue.then(function () {
    return new Promise(function (resolve) {
      getLedger(function (l) {
        var e = l[key] || {};
        e[kind] = stampNow();
        l[key] = e;
        setLedger(l, resolve);
      });
    });
  }).then(function () { refreshLedgerInfo(); });
}

// kind: 'detail'（竖版）/ 'horizontal'（横版）；showStatus: 是否在状态栏提示已导过
function applyLedgerHint(period, category, showStatus) {
  getLedger(function (l) {
    var e = period ? l[period + catSuffix(category)] : null;
    var parts = [];
    if (e && e.detail) parts.push('明细 ' + e.detail);
    if (e && e.horizontal) parts.push('横版 ' + e.horizontal);
    if (parts.length) {
      $('exportBtn').classList.add('exported');
      $('horizontalBtn').classList.add('exported');
      if (showStatus) {
        setStatus('提醒：' + period + (catSuffix(category) ? '（' + (category || '').trim() + '）' : '') + ' 已导出过（' + parts.join('；') + '）。再次导出会生成带序号的新文件，不会覆盖。', 'warn');
        return;
      }
    } else {
      $('exportBtn').classList.remove('exported');
      $('horizontalBtn').classList.remove('exported');
      if (showStatus) setStatus('读取成功，可点击下方按钮导出。', 'ok');
    }
  });
}

function refreshLedgerInfo() {
  getLedger(function (l) {
    var periods = [];
    Object.keys(l).forEach(function (k) {
      var p = k.slice(0, 6);
      if (periods.indexOf(p) === -1) periods.push(p);
    });
    periods.sort();
    var el = $('ledgerInfo');
    if (!periods.length) { el.textContent = '未记录'; return; }
    if (periods.length === 1) { el.textContent = '1 个月（' + periods[0] + '）'; return; }
    el.textContent = periods.length + ' 个月（' + periods[0] + ' ~ ' + periods[periods.length - 1] + '）';
  });
}

// 清空台账：两段式确认（第一次点击进入确认态，4 秒内再点才真清）
var clearArmed = false, clearTimer = null;
$('clearLedgerBtn').addEventListener('click', function () {
  var btn = $('clearLedgerBtn');
  if (!clearArmed) {
    clearArmed = true;
    btn.textContent = '确认清空？';
    btn.classList.add('danger');
    clearTimer = setTimeout(function () {
      clearArmed = false;
      btn.textContent = '清空台账';
      btn.classList.remove('danger');
    }, 4000);
    return;
  }
  clearTimeout(clearTimer);
  clearArmed = false;
  btn.textContent = '清空台账';
  btn.classList.remove('danger');
  chrome.storage.local.remove(LEDGER_KEY, function () {
    refreshLedgerInfo();
    $('exportBtn').classList.remove('exported');
    $('horizontalBtn').classList.remove('exported');
    setStatus('台账已清空。已导出的文件不受影响，仅清除「已导过」记录。', 'ok');
  });
});
refreshLedgerInfo();

// ---------- 横版汇总导出 ----------
// 固定列：每月一行，统一表头，本月没有的项目留空，便于跨月 / 跨年直接合并
// v2.5.0：+类别（区分常规工资 / 年终奖金等同月多记录）、+职业发展清算、+年终奖税、+合理避税
var HORIZONTAL_COLUMNS = [
  '月份', '类别', '实发', '应发', '代扣代缴小计',
  '基本工资', '职位工资', '津贴补贴', '职务津贴', '住房补贴', '异地工作补贴',
  '职级奖金', '月度奖金', '季度奖金', '专项奖金', '通信费补贴', '节日补贴',
  '专家补贴', '大单奖励', '防暑降温费', '采暖补贴', '1-4月奖金清算',
  '上年奖金清算', '职业发展清算', '年终一次性',
  '养老保险_个人', '失业保险_个人', '医疗保险_个人', '住房公积金_个人',
  '住房公积金调整_个人', '企业年金_个人', '个人所得税', '年终奖税', '合理避税'
];

// 类别后缀：常规工资（月薪）不带后缀，其余（如年终奖金）拼进文件名，避免同月两种记录文件名撞车
function catSuffix(category) {
  var cat = (category || '').trim();
  return cat && cat !== '常规工资' ? '_' + cat : '';
}

// 归一化：去掉空格 / 全半角括号 / 各类连字符与下划线，用于标签模糊匹配
function normalizeLabel(s) {
  return String(s)
    .replace(/[\s\u3000]/g, '')
    .replace(/[（）()]/g, '')
    .replace(/[-—–－_]/g, '');
}

function buildLookup(data) {
  var map = {};
  var reg = function (k, v) { if (k && !(k in map)) map[k] = v; };
  data.sections.forEach(function (sec) {
    sec.items.forEach(function (it) {
      var v = toNum(it.value);
      if (typeof v !== 'number') return;
      var key = normalizeLabel(it.label);
      if (!key) return;
      reg(key, v);
      // 「区段」是 iHR 部分月份的前缀写法（如 1-3 月个税为「区段个人所得税」），剥掉后登记别名
      var noSeg = key.replace(/^区段/, '');
      if (noSeg !== key) reg(noSeg, v);
      // 去掉「缴费 / 税前 / 扣减额」等填充词再登记别名：
      // 如「企业年金个人缴费税前扣减额」→「企业年金个人」，「养老保险缴费_个人」→「养老保险个人」
      var core = noSeg.replace(/缴费|税前|扣减额/g, '');
      if (core !== noSeg) reg(core, v);
      // 去掉「（个人）」后缀
      if (core.length > 2 && core.slice(-2) === '个人') reg(core.slice(0, -2), v);
      if (key.length > 2 && key.slice(-2) === '个人') reg(key.slice(0, -2), v);
      // 「基本医疗保险」→「医疗保险」
      var core2 = core.replace(/^基本/, '');
      if (core2 !== core) reg(core2, v);
      // 年终奖单页面标签「年终奖金」→「年终一次性」列
      if (noSeg === '年终奖金') reg('年终一次性', v);
    });
  });
  return map;
}

// 三个区块合计：按区块标题归类（应发 / 代扣 / 实发）
function sectionTotals(data) {
  var t = { yingfa: null, dakou: null, shifa: null };
  data.sections.forEach(function (sec) {
    var title = normalizeLabel(sec.title);
    var val = toNum(sec.total);
    if (typeof val !== 'number') return;
    if (title.indexOf('应发') !== -1 && t.yingfa === null) t.yingfa = val;
    else if (title.indexOf('代扣') !== -1 && t.dakou === null) t.dakou = val;
    else if (title.indexOf('实发') !== -1 && t.shifa === null) t.shifa = val;
  });
  return t;
}

function lookupWith(map, candidates) {
  for (var i = 0; i < candidates.length; i++) {
    var k = normalizeLabel(candidates[i]);
    if (k in map) return map[k];
  }
  return '';
}

$('horizontalBtn').addEventListener('click', function () {
  if (!currentData) return;
  var data = currentData;
  var period = data.period || '未知月份';
  var lookup = buildLookup(data);
  var totals = sectionTotals(data);

  var row = { '月份': period, '类别': data.category || '' };
  row['实发'] = totals.shifa !== null ? totals.shifa : lookupWith(lookup, ['实发工资', '实发合计', '实发']);
  row['应发'] = totals.yingfa !== null ? totals.yingfa : lookupWith(lookup, ['应发工资', '应发合计', '应发']);
  row['代扣代缴小计'] = totals.dakou !== null ? totals.dakou : lookupWith(lookup, ['代扣代缴合计', '代扣合计']);

  HORIZONTAL_COLUMNS.forEach(function (col) {
    if (col in row) return;
    var candidates = [col];
    // 页面标签可能不带「_个人」后缀（如直接写「养老保险」），加一个候选
    if (col.indexOf('_个人') !== -1) candidates.push(col.replace('_个人', ''));
    row[col] = lookupWith(lookup, candidates);
  });

  var header = HORIZONTAL_COLUMNS.slice();
  var line = HORIZONTAL_COLUMNS.map(function (c) { return row[c] === '' ? '' : row[c]; });

  // 勾稽自检：各区块明细列加总与对应小计比对，差超过 0.02 元说明有漏配项
  var warnings = [];
  [['应发', '应发工资'], ['代扣代缴小计', '代扣代缴']].forEach(function (pair) {
    var totalVal = row[pair[0]];
    var startCol = pair[0] === '应发' ? '基本工资' : '养老保险_个人';
    var endCol = pair[0] === '应发' ? '年终一次性' : '年终奖税';
    var s = 0, i = HORIZONTAL_COLUMNS.indexOf(startCol), j = HORIZONTAL_COLUMNS.indexOf(endCol);
    for (var k = i; k <= j; k++) {
      var v = row[HORIZONTAL_COLUMNS[k]];
      if (typeof v === 'number') s += v;
    }
    if (typeof totalVal === 'number' && Math.abs(s - totalVal) > 0.02) {
      warnings.push(pair[1] + '明细合计 ' + s.toFixed(2) + ' 与小计 ' + totalVal.toFixed(2) + ' 相差 ' + (totalVal - s).toFixed(2) + '，可能存在漏配项');
    }
  });

  var wb = XLSX.utils.book_new();
  var ws = XLSX.utils.aoa_to_sheet([header, line]);
  ws['!cols'] = header.map(function (h) { return { wch: Math.max(10, h.length * 1.8 + 4) }; });
  XLSX.utils.book_append_sheet(wb, ws, '工资汇总');

  var wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  var blob = new Blob([wbout], { type: 'application/octet-stream' });
  var url = URL.createObjectURL(blob);
  var hFname = '工资单横版_' + period + catSuffix(data.category) + '.xlsx';
  chrome.downloads.download(
    {
      url: url,
      filename: '工资单导出/' + hFname,
      conflictAction: 'uniquify',
      saveAs: false
    },
    function (downloadId) {
      URL.revokeObjectURL(url);
      if (chrome.runtime.lastError) {
        setStatus('下载失败：' + chrome.runtime.lastError.message, 'err');
      } else if (warnings.length) {
        recordExport(period, data.category, 'horizontal');
        setStatus('已导出横版汇总：' + hFname + '。⚠ ' + warnings.join('；'), 'err');
      } else {
        recordExport(period, data.category, 'horizontal');
        setStatus('已导出横版汇总：' + hFname + '（明细与各区块小计勾稽一致）', 'ok');
      }
    }
  );
});

// ---------- 导出 Excel ----------
$('exportBtn').addEventListener('click', function () {
  if (!currentData) return;
  var data = currentData;
  var period = data.period || '未知月份';

  var wb = XLSX.utils.book_new();

  // Sheet 1：工资明细（长表，便于筛选 / 透视）
  var rows = [['发薪期间', '发薪单位', '发薪类别', '类别', '项目', '金额(元)']];
  data.sections.forEach(function (sec) {
    sec.items.forEach(function (it) {
      rows.push([period, data.unit, data.category, sec.title, it.label, toNum(it.value)]);
    });
    rows.push([period, data.unit, data.category, sec.title, '小计', toNum(sec.total)]);
  });
  var ws1 = XLSX.utils.aoa_to_sheet(rows);
  ws1['!cols'] = [{ wch: 10 }, { wch: 48 }, { wch: 10 }, { wch: 12 }, { wch: 30 }, { wch: 12 }];
  XLSX.utils.book_append_sheet(wb, ws1, '工资明细');

  // Sheet 2：横向汇总（一行一个月，便于跨月累计）
  var head = ['发薪期间', '发薪单位', '发薪类别'];
  var line = [period, data.unit, data.category];
  data.sections.forEach(function (sec) {
    head.push(sec.title + '合计');
    line.push(toNum(sec.total));
    sec.items.forEach(function (it) {
      head.push(it.label);
      line.push(toNum(it.value));
    });
  });
  var ws2 = XLSX.utils.aoa_to_sheet([head, line]);
  ws2['!cols'] = head.map(function (h) { return { wch: Math.max(10, h.length * 2 + 2) }; });
  XLSX.utils.book_append_sheet(wb, ws2, '跨月汇总');

  var wbout = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  var blob = new Blob([wbout], { type: 'application/octet-stream' });
  var url = URL.createObjectURL(blob);
  var dFname = '工资单_' + period + catSuffix(data.category) + '.xlsx';
  chrome.downloads.download(
    {
      url: url,
      filename: '工资单导出/' + dFname,
      conflictAction: 'uniquify',
      saveAs: false
    },
    function (downloadId) {
      URL.revokeObjectURL(url);
      if (chrome.runtime.lastError) {
        setStatus('下载失败：' + chrome.runtime.lastError.message, 'err');
      } else {
        recordExport(period, data.category, 'detail');
        setStatus('已导出：' + dFname + '（见下载目录的「工资单导出」文件夹）', 'ok');
      }
    }
  );
});

// ---------- 年度合并（独立页签，避免弹窗被文件对话框关闭） ----------
$('mergeBtn').addEventListener('click', function () {
  chrome.tabs.create({ url: chrome.runtime.getURL('merge.html') });
});

// 检查更新
// 浏览器安全限制：未打包扩展无法静默自更新。此处做「一键检查 + 自动下载更新包 + 三步引导」，
// 唯一手工步骤：解压覆盖旧文件夹 → 扩展管理页点「重新加载」。
var REPO = 'SA-GIMA/ihr-payslip-exporter';
var curVersion = chrome.runtime.getManifest().version;
$('curVersion').textContent = curVersion;

function cmpVersion(a, b) {
  var pa = String(a).split('.'), pb = String(b).split('.');
  for (var i = 0; i < 3; i++) {
    var x = parseInt(pa[i] || '0', 10), y = parseInt(pb[i] || '0', 10);
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

// 依次尝试多个版本源（国内 jsdelivr 较稳，raw 兜底），取仓库 main 分支 manifest 的版本号
function fetchRemoteVersion(cb) {
  var urls = [
    'https://cdn.jsdelivr.net/gh/' + REPO + '@main/manifest.json',
    'https://raw.githubusercontent.com/' + REPO + '/main/manifest.json'
  ];
  var idx = 0;
  var tryNext = function () {
    if (idx >= urls.length) { cb(null); return; }
    fetch(urls[idx], { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.text() : Promise.reject(new Error(r.status)); })
      .then(function (t) {
        var v = JSON.parse(t).version;
        if (!v) throw new Error('bad manifest');
        cb(v);
      })
      .catch(function () { idx++; tryNext(); });
  };
  tryNext();
}

$('checkUpdateBtn').addEventListener('click', function () {
  setStatus('正在检查更新…');
  fetchRemoteVersion(function (remote) {
    if (!remote) {
      setStatus('检查失败：连不上 GitHub。可稍后重试，或直接到仓库页下载最新 ZIP。', 'err');
      return;
    }
    var c = cmpVersion(remote, curVersion);
    if (c === 0) { setStatus('已是最新版本 v' + curVersion + '。', 'ok'); return; }
    if (c < 0) { setStatus('当前 v' + curVersion + ' 比仓库 v' + remote + ' 还新（本地开发版），无需更新。'); return; }
    setStatus('发现新版本 v' + remote + '（当前 v' + curVersion + '），正在下载更新包…');
    chrome.downloads.download(
      {
        url: 'https://github.com/' + REPO + '/archive/refs/heads/main.zip',
        filename: '工资单导出/插件更新包_v' + remote + '.zip',
        conflictAction: 'uniquify',
        saveAs: false
      },
      function (downloadId) {
        if (chrome.runtime.lastError) {
          setStatus('下载更新包失败：' + chrome.runtime.lastError.message + '。可手动到仓库页 Code → Download ZIP。', 'err');
          return;
        }
        setStatus(
          '更新包 v' + remote + ' 已保存到「下载/工资单导出/」。完成更新请三步：' +
          '① 解压 ZIP，用解压出的文件夹整体替换旧的插件文件夹；' +
          '② 打开 edge://extensions；③ 点击本插件的「重新加载」。完成后可再点一次「检查更新」确认。',
          'ok'
        );
      }
    );
  });
});

// 打开时提示当前页状态
chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
  var tab = tabs && tabs[0];
  if (tab && tab.url && /file:\/\//.test(tab.url)) {
    setStatus('提示：当前是本地文件页面。正式使用时请打开 iHR 系统的工资详情页。');
  }
});
