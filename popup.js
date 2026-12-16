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
            setStatus((resp && resp.message) || '读取失败。', 'err');
            return;
          }
          currentData = resp;
          renderPreview(resp);
          setStatus('读取成功，可点击下方按钮导出。', 'ok');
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
}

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
  chrome.downloads.download(
    {
      url: url,
      filename: '工资单导出/工资单_' + period + '.xlsx',
      conflictAction: 'uniquify',
      saveAs: false
    },
    function (downloadId) {
      URL.revokeObjectURL(url);
      if (chrome.runtime.lastError) {
        setStatus('下载失败：' + chrome.runtime.lastError.message, 'err');
      } else {
        setStatus('已导出：工资单_' + period + '.xlsx（见下载目录的「工资单导出」文件夹）', 'ok');
      }
    }
  );
});

// 打开时提示当前页状态
chrome.tabs.query({ active: true, currentWindow: true }, function (tabs) {
  var tab = tabs && tabs[0];
  if (tab && tab.url && /file:\/\//.test(tab.url)) {
    setStatus('提示：当前是本地文件页面。正式使用时请打开 iHR 系统的工资详情页。');
  }
});
