// 工资单提取脚本 —— 同时用于浏览器注入（content script）与 Node 端测试
// 依赖：仅需 DOM。注入后监听 EXTRACT_PAYSLIP 消息并返回结构化工资数据。
(function () {
  if (typeof window !== 'undefined' && window.__payrollExportLoaded) return;
  if (typeof window !== 'undefined') window.__payrollExportLoaded = true;

  function txt(el) {
    return (el && el.textContent ? el.textContent : '').replace(/\s+/g, ' ').trim();
  }

  // 改版容错：定位失败时给出「页面当前是什么状态」的诊断信息，
  // 帮助区分三种情况——走错页面 / 未登录会话失效 / iHR 系统改版
  function pageDiagnosis() {
    var hints = [];
    var html = document.documentElement ? document.documentElement.outerHTML : '';
    if (document.querySelector('input[type="password"]')) {
      hints.push('页面含密码输入框，可能未登录或已跳回登录页');
    }
    var hasMark = html.indexOf('my-payroll-info') !== -1 || html.indexOf('payroll-info-wp') !== -1;
    if (hasMark) {
      hints.push('页面源码里有工资单标识但主容器未渲染，可能页面还没加载完，稍等几秒重试');
    } else {
      hints.push('页面源码中完全没有工资单相关标识（#my-payroll-info / .payroll-info-wp），多半不是工资详情页，或系统已改版');
    }
    var bodyLen = (document.body && document.body.textContent ? document.body.textContent : '').replace(/\s+/g, '').length;
    if (bodyLen < 50) {
      hints.push('页面内容几乎为空，可能正在加载或会话已失效，请重新登录后再试');
    }
    return hints;
  }

  function extractPayslip() {
    var root =
      document.querySelector('#my-payroll-info') ||
      document.querySelector('.payroll-info-wp');
    if (!root) {
      return {
        ok: false,
        error: 'NOT_FOUND',
        message: '当前页面没有找到工资详情区（#my-payroll-info）。' +
          pageDiagnosis().join('；') +
          '。当前页标题：' + (document.title || '（无）')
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
      // 诊断：容器在，但里面没有预期的区块容器——报告容器内的实际子结构
      var childClasses = [];
      root.querySelectorAll(':scope > * [class], :scope > [class]').forEach(function (el) {
        var c = String(el.className || '').trim();
        if (c && childClasses.indexOf(c) === -1) childClasses.push(c);
      });
      return {
        ok: false,
        error: 'EMPTY',
        message: '找到了工资单容器，但没有解析到任何明细区块（.pay-dtltab-wp）。' +
          (childClasses.length ? '容器内现有的样式类：' + childClasses.slice(0, 6).join('、') + '。' : '容器内容为空。') +
          '页面结构可能已改版，请把此信息反馈给维护人。'
      };
    }

    // 改版容错：核对解析到的区块标题与预期的三个区块（应发 / 代扣 / 实发）
    var EXPECTED = ['应发', '代扣', '实发'];
    var foundTitles = sections.map(function (s) { return s.title; });
    var matchesExpected = EXPECTED.some(function (k) {
      return foundTitles.some(function (t) { return t.indexOf(k) !== -1; });
    });
    if (!matchesExpected) {
      return {
        ok: false,
        error: 'STRUCTURE',
        message: '解析到的区块标题（' + foundTitles.join(' / ') + '）与预期的「应发工资 / 代扣代缴 / 实发工资」都不匹配，' +
          '页面结构可能已改版，请把此信息反馈给维护人。'
      };
    }

    // 非致命异常：部分区块缺失 / 合计读不到 / 区块无明细，照常返回但带 warnings
    var warnings = [];
    EXPECTED.forEach(function (k) {
      var found = foundTitles.some(function (t) { return t.indexOf(k) !== -1; });
      if (!found) warnings.push('未找到「' + k + '」区块');
    });
    sections.forEach(function (sec) {
      if (!sec.total) warnings.push('「' + sec.title + '」区块未读到合计金额');
      else if (sec.items.length === 0) warnings.push('「' + sec.title + '」区块只有合计、没有明细条目');
    });

    return { ok: true, unit: unit, period: period, category: category, sections: sections, warnings: warnings };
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
