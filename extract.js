// 工资单提取脚本 —— 同时用于浏览器注入（content script）与 Node 端测试
// 依赖：仅需 DOM。注入后监听 EXTRACT_PAYSLIP 消息并返回结构化工资数据。
(function () {
  if (typeof window !== 'undefined' && window.__payrollExportLoaded) return;
  if (typeof window !== 'undefined') window.__payrollExportLoaded = true;

  function txt(el) {
    return (el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
  }

  function extractPayslip() {
    var root =
      document.querySelector('#my-payroll-info') ||
      document.querySelector('.payroll-info-wp');
    if (!root) {
      return {
        ok: false,
        error: 'NOT_FOUND',
        message: '当前页面没有找到工资详情区（#my-payroll-info）。请先进入“我的工资单 → 工资详情”页面。'
      };
    }

    // 抬头信息
    var unitEl = root.querySelector('.top-msg-wp .title-wp label');
    var unit = txt(unitEl) || '';
    unit = unit.replace(/^发薪单位[：:]*/, '');

    var period = '';
    var category = '';
    root.querySelectorAll('.salType-wp .col-6').forEach(function (c) {
      var t = txt(c);
      if (t.indexOf('发薪期间') !== -1) period = t.replace(/^发薪期间[：:]*/, '');
      if (t.indexOf('发薪类别') !== -1) category = t.replace(/^发薪类别[：:]*/, '');
    });

    // 三个区块：应发工资 / 代扣代缴 / 实发工资
    var sections = [];
    root.querySelectorAll('.pay-dtltab-wp').forEach(function (sec) {
      var headEl = sec.querySelector('.del-type-wp');
      var title = '';
      var total = '';
      if (headEl) {
        var spans = headEl.querySelectorAll('span');
        if (spans.length > 0) title = txt(spans[0]).replace(/[：:]\s*$/, '');
        var amountEl = headEl.querySelector('.amount');
        total = txt(amountEl);
      }
      var items = [];
      var cells = sec.querySelectorAll('.payDetail-line .four-col-dv');
      // 单元格成对出现：label、value
      for (var i = 0; i + 1 < cells.length; i += 2) {
        var label = txt(cells[i].querySelector('label')) || txt(cells[i]);
        var value = txt(cells[i + 1]);
        if (!label || !value) continue;
        if (value === '--' || label === '--') continue;
        items.push({ label: label, value: value });
      }
      if (title) sections.push({ title: title, total: total, items: items });
    });

    if (sections.length === 0) {
      return {
        ok: false,
        error: 'EMPTY',
        message: '找到了工资单容器但没有解析到任何明细，页面结构可能已变化，请反馈。'
      };
    }

    return { ok: true, unit: unit, period: period, category: category, sections: sections };
  }

  if (typeof window !== 'undefined') {
    window.__extractPayslip = extractPayslip;
  }

  // 浏览器注入模式下注册消息监听
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (msg && msg.type === 'EXTRACT_PAYSLIP') {
        try {
          sendResponse(extractPayslip());
        } catch (e) {
          sendResponse({ ok: false, error: 'EXCEPTION', message: String(e && e.message || e) });
        }
      }
      return false;
    });
  }
})();
