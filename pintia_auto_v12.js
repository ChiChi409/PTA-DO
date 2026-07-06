(function () {
  "use strict";

  // ==================== 工具函数 ====================
  var sleep = function (ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  };
  var randomSleep = function (minMs, maxMs) {
    return sleep(Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs);
  };
  function xpath(exp, ctx) {
    return document.evaluate(exp, ctx || document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
  }

  // ==================== 配置 ====================
  var STORE_KEY = "pintia_auto";
  var MAX_RETRIES = 2;       // 最大纠错重试次数
  var RETRY_WAIT_MS = 2500;  // 保存后等待结果显示的时间

  function loadCfg() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
  }
  function saveCfg(c) { localStorage.setItem(STORE_KEY, JSON.stringify(c)); }

  // ==================== 日志 ====================
  var logEl = null;
  function log(msg, cls) {
    if (logEl) {
      var div = document.createElement("div");
      if (cls) div.className = cls;
      div.textContent = msg;
      logEl.appendChild(div);
      logEl.scrollTop = logEl.scrollHeight;
    }
    console.log("[Pintia]", msg);
  }

  // ==================== UI 面板 ====================
  function createPanel() {
    if (document.getElementById("__pintia_panel")) return;
    var style = document.createElement("style");
    style.textContent = [
      "#__pintia_panel { position:fixed; top:10px; right:10px; z-index:99999; background:#1e1e2e; color:#cdd6f4; border-radius:10px; padding:14px 16px; font-size:13px; box-shadow:0 4px 20px rgba(0,0,0,.4); min-width:280px; font-family:system-ui,sans-serif; }",
      "#__pintia_panel input { width:100%; padding:6px 8px; margin:4px 0 8px; border:1px solid #45475a; border-radius:5px; background:#313244; color:#cdd6f4; font-size:12px; box-sizing:border-box; }",
      "#__pintia_panel button { padding:6px 12px; margin:3px 4px 3px 0; border:none; border-radius:5px; cursor:pointer; font-size:12px; font-weight:600; }",
      "#__pintia_panel .btn-go  { background:#a6e3a1; color:#1e1e2e; }",
      "#__pintia_panel .btn-one { background:#cba6f7; color:#1e1e2e; }",
      "#__pintia_panel .btn-save { background:#f9e2af; color:#1e1e2e; }",
      "#__pintia_panel .btn-set { background:#89b4fa; color:#1e1e2e; }",
      "#__pintia_panel .btn-debug { background:#f5c2e7; color:#1e1e2e; }",
      "#__pintia_panel .btn-hide { background:#6c7086; color:#cdd6f4; }",
      "#__pintia_panel .log { margin-top:8px; font-size:11px; color:#a6adc8; max-height:180px; overflow-y:auto; }",
      "#__pintia_panel .log .err { color:#f38ba8; }",
      "#__pintia_panel .log .ok { color:#a6e3a1; }",
      "#__pintia_panel .log .warn { color:#fab387; }",
    ].join("\n");
    document.head.appendChild(style);

    var panel = document.createElement("div");
    panel.id = "__pintia_panel";

    var title = document.createElement("div");
    var b = document.createElement("b");
    b.id = "__pintia_title";
    b.textContent = "Pintia 自动答题 v12";
    title.appendChild(b);
    panel.appendChild(title);

    var input = document.createElement("input");
    input.id = "__pintia_key";
    input.type = "password";
    input.placeholder = "DeepSeek API Key (sk-...)";
    panel.appendChild(input);

    var btnDiv = document.createElement("div");

    var btnGo = document.createElement("button");
    btnGo.className = "btn-go";
    btnGo.textContent = "一键全填";
    btnGo.onclick = function () {
      var key = document.getElementById("__pintia_key").value.trim();
      if (!key) { log("请先设置 API Key", "err"); return; }
      saveCfg({ api_key: key });
      autoAnswer(key);
    };
    btnDiv.appendChild(btnGo);

    var btnOne = document.createElement("button");
    btnOne.className = "btn-one";
    btnOne.textContent = "只填当前";
    btnOne.onclick = function () {
      var key = document.getElementById("__pintia_key").value.trim();
      if (!key) { log("请先设置 API Key", "err"); return; }
      saveCfg({ api_key: key });
      fillCurrent(key);
    };
    btnDiv.appendChild(btnOne);

    var btnSave = document.createElement("button");
    btnSave.className = "btn-save";
    btnSave.id = "__pintia_btnsave";
    btnSave.textContent = "保存";
    btnSave.onclick = function () {
      var btn = findSaveBtn();
      if (btn) { btn.click(); log("已点击保存", "ok"); }
      else { log("未找到保存按钮", "err"); }
    };
    btnDiv.appendChild(btnSave);

    var btnSet = document.createElement("button");
    btnSet.className = "btn-set";
    btnSet.textContent = "保存密钥";
    btnSet.onclick = function () {
      var key = document.getElementById("__pintia_key").value.trim();
      if (!key) { log("请输入 API Key", "err"); return; }
      saveCfg({ api_key: key });
      log("API Key 已保存", "ok");
    };
    btnDiv.appendChild(btnSet);

    var btnDebug = document.createElement("button");
    btnDebug.className = "btn-debug";
    btnDebug.textContent = "调试";
    btnDebug.onclick = function () { runDebug(); };
    btnDiv.appendChild(btnDebug);

    var btnHide = document.createElement("button");
    btnHide.className = "btn-hide";
    btnHide.textContent = "隐藏";
    btnHide.onclick = function () {
      panel.style.display = panel.style.display === "none" ? "block" : "none";
    };
    btnDiv.appendChild(btnHide);

    panel.appendChild(btnDiv);
    logEl = document.createElement("div");
    logEl.className = "log";
    logEl.id = "__pintia_log";
    panel.appendChild(logEl);
    document.body.appendChild(panel);

    var cfg = loadCfg();
    if (cfg.api_key) {
      document.getElementById("__pintia_key").value = cfg.api_key;
    }
  }

  // ==================== 页面类型检测 ====================
  function detectPageType() {
    if (document.querySelector('.fillInTheBlankBody_U6tKt')) return 'fib';
    if (document.querySelector('[data-e2e="code-editor-input"]')) return 'programming';

    var mainArea = document.querySelector('main') || document.querySelector('[class*="content"]') || document.body;
    var allRadios = mainArea.querySelectorAll('input[type="radio"]');
    var allCheckboxes = mainArea.querySelectorAll('input[type="checkbox"]');

    var validRadios = [];
    for (var ri = 0; ri < allRadios.length; ri++) {
      if (allRadios[ri].closest('[class*="panel"]') || allRadios[ri].closest('[class*="setting"]') ||
          allRadios[ri].closest('[class*="modal"]') || allRadios[ri].closest('[class*="drawer"]')) continue;
      validRadios.push(allRadios[ri]);
    }
    if (validRadios.length >= 1) return 'choice';

    var validCBs = [];
    for (var ci = 0; ci < allCheckboxes.length; ci++) {
      if (allCheckboxes[ci].closest('[class*="panel"]') || allCheckboxes[ci].closest('[class*="setting"]') ||
          allCheckboxes[ci].closest('[class*="modal"]') || allCheckboxes[ci].closest('[class*="drawer"]')) continue;
      validCBs.push(allCheckboxes[ci]);
    }
    if (validCBs.length >= 2) return 'choice_multi';

    if (document.querySelector('.ant-radio-group') || document.querySelector('.el-radio-group')) return 'choice';
    if (document.querySelector('.ant-checkbox-group') || document.querySelector('.el-checkbox-group')) return 'choice_multi';

    return 'unknown';
  }

  // ==================== React 输入框赋值 ====================
  function setNativeValue(el, val) {
    var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    if (setter) { setter.call(el, val); }
    else { el.value = val; }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  // ==================== CM6 视图查找（编程题用）====================
  function findCM6View() {
    var cmEditor = document.querySelector('[data-e2e="code-editor-input"] .cm-editor');
    if (!cmEditor) return null;
    var el = cmEditor;
    var depth = 0;
    while (el && depth < 30) {
      var keys = Object.keys(el);
      for (var i = 0; i < keys.length; i++) {
        var key = keys[i];
        if (key.indexOf('__reactFiber') === 0 || key.indexOf('__reactInternalInstance') === 0) {
          var fiber = el[key];
          var fd = 0;
          while (fiber && fd < 50) {
            if (fiber.stateNode && typeof fiber.stateNode === 'object') {
              try { if (fiber.stateNode.view && fiber.stateNode.view.constructor && fiber.stateNode.view.constructor.name === 'EditorView') return fiber.stateNode.view; } catch (e) {}
            }
            if (fiber.memoizedState) {
              var hook = fiber.memoizedState;
              var hd = 0;
              while (hook && hd < 30) {
                if (hook.memoizedState && typeof hook.memoizedState === 'object' && hook.memoizedState.current !== undefined) {
                  var ref = hook.memoizedState.current;
                  if (ref && ref.constructor && ref.constructor.name === 'EditorView') return ref;
                }
                hook = hook.next; hd++;
              }
            }
            if (fiber.pendingProps) {
              try { if (fiber.pendingProps.view && fiber.pendingProps.view.constructor && fiber.pendingProps.view.constructor.name === 'EditorView') return fiber.pendingProps.view; } catch (e) {}
            }
            fiber = fiber.return; fd++;
          }
        }
      }
      el = el.parentElement; depth++;
    }
    return null;
  }

  // ==================== AI 答案解析 ====================
  function parseAnswers(text) {
    text = text.replace(/```[\s\S]*?```/g, function (m) {
      return m.replace(/^```[\w]*\s*\n?/, '').replace(/\n?```\s*$/, '');
    });
    var raws = text.split('\n');
    var answers = [];
    for (var i = 0; i < raws.length; i++) {
      var line = raws[i].trim();
      if (!line || line === '```') continue;
      if (/^(解释|说明|分析|注[意明]|思路|这段|需要|应该|所以|因此|这里|以下|上面|首先|然后|最后|答案[：:]|第\d)/.test(line)) continue;
      if (/^[A-Z][a-z]+[：:]/.test(line) && line.length > 30) continue;
      line = line.replace(/^[\d]+[\.\)\)\s、:：]+\s*/, '');
      line = line.replace(/^空\d+[：:]\s*/, '');
      line = line.replace(/^#+\s*/, '');
      line = line.replace(/^[-\*]\s*/, '');
      if (line && line.length < 300) answers.push(line);
    }
    return answers;
  }

  async function deepseekAPI(apiKey, sysPrompt, userPrompt) {
    try {
      var res = await fetch("https://api.deepseek.com/v1/chat/completions", {
        method: "POST",
        headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: "deepseek-chat",
          messages: [
            { role: "system", content: sysPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.1,
        }),
      });
      if (!res.ok) {
        var txt = await res.text();
        log("API HTTP " + res.status + ": " + txt.substring(0, 100), "err");
        return null;
      }
      var data = await res.json();
      return data.choices[0].message.content;
    } catch (e) {
      if (e.message.indexOf("Failed to fetch") >= 0) log("CORS 被拦截！", "err");
      else log("API异常: " + e.message, "err");
      return null;
    }
  }

  // ====================================================================
  //  错误检测模块（通用）
  // ====================================================================

  // 检测元素是否有错误样式
  function hasErrorStyle(el, depth) {
    if (!el) return false;
    depth = depth || 0;
    var current = el;
    for (var d = 0; d < 5 && current && current !== document.body; d++) {
      var cls = (current.className || '').toString();
      if (/error|wrong|incorrect|fail|invalid/.test(cls)) return true;
      // 有明确的正确标记则短路
      if (/correct|right|success|pass/.test(cls)) return false;

      // 检查计算样式：红色文字/背景
      try {
        var cs = window.getComputedStyle(current);
        var bg = cs.backgroundColor || '';
        var fg = cs.color || '';
        // 红色系背景（错误高亮）
        if (/rgb\(\s*2[45]\d,\s*[0-5]?\d,\s*[0-5]?\d\)/.test(bg)) return true;
        if (/rgb\(\s*25[0-5],\s*[0-5]?\d,\s*[0-5]?\d\)/.test(bg)) return true;
        // 红色文字
        if (/rgb\(\s*2[0-5]\d,\s*[0-5]?\d,\s*[0-5]?\d\)/.test(fg)) return true;
        // 粉色背景（常见错误高亮）
        if (/rgb\(\s*25[0-5],\s*2[0-4]\d,\s*2[0-4]\d\)/.test(bg)) return true;
      } catch(e) {}

      current = current.parentElement;
    }
    return false;
  }

  // 检测元素是否有正确样式
  function hasCorrectStyle(el) {
    if (!el) return false;
    var current = el;
    for (var d = 0; d < 5 && current && current !== document.body; d++) {
      var cls = (current.className || '').toString();
      if (/correct|right|success|pass/.test(cls)) return true;
      try {
        var bg = window.getComputedStyle(current).backgroundColor || '';
        // 绿色系背景
        if (/rgb\(\s*[0-5]?\d,\s*2[0-5]\d,\s*[0-5]?\d\)/.test(bg)) return true;
      } catch(e) {}
      current = current.parentElement;
    }
    return false;
  }

  // 在元素附近查找错误图标（✗ ❌ × ✘）
  function hasNearbyErrorIcon(el) {
    var container = el;
    for (var d = 0; d < 3 && container; d++) { container = container.parentElement; }
    if (!container) return false;
    var text = container.textContent || '';
    // 在元素周围50字符内查找错误符号
    return /[✗❌×✘]/.test(text.substring(0, 200));
  }

  // ----- FIB 错误检测：返回错误空位的索引数组 -----
  function detectWrongFIBInputs(group) {
    var wrongIndices = [];
    for (var i = 0; i < group.inputs.length; i++) {
      var inp = group.inputs[i];
      // 策略1：检查输入框本身
      if (hasErrorStyle(inp)) { wrongIndices.push(i); continue; }
      // 策略2：检查附近的错误图标
      if (hasNearbyErrorIcon(inp)) { wrongIndices.push(i); continue; }
    }
    return wrongIndices;
  }

  // ----- 统计FIB错误总数 -----
  function countFIBErrors(groups) {
    var total = 0;
    for (var i = 0; i < groups.length; i++) {
      total += detectWrongFIBInputs(groups[i]).length;
    }
    return total;
  }

  // ----- Choice/Judge 错误检测 -----
  function detectChoiceErrors(group) {
    var result = { hasErrors: false, wrongAnswer: '', correctAnswer: '', message: '' };

    // 检查已选中的选项是否标红
    for (var i = 0; i < group.options.length; i++) {
      var opt = group.options[i];
      if (opt.input.checked && hasErrorStyle(opt.clickable)) {
        result.hasErrors = true;
        result.wrongAnswer = opt.letter;
      }
      // 检查未选中但有正确标记的选项
      if (!opt.input.checked && hasCorrectStyle(opt.clickable)) {
        result.hasErrors = true;
        result.correctAnswer = opt.letter;
      }
    }

    // 检查页面整体结果提示
    if (!result.hasErrors) {
      var resultEls = document.querySelectorAll('[class*="result"], [class*="score"], [class*="feedback"], [class*="toast"], [class*="message"]');
      for (var r = 0; r < resultEls.length; r++) {
        var txt = (resultEls[r].textContent || '').trim();
        if (txt && txt.length < 300 && /错误|不正确|Wrong|Incorrect/.test(txt)) {
          result.hasErrors = true;
          result.message = txt;
          break;
        }
      }
    }

    return result;
  }

  // ----- Programming 评测结果检测 -----
  function detectProgResult() {
    // 先查专门的评测结果元素
    var sel = '[class*="result"], [class*="judge"], [class*="verdict"], [class*="status"], [class*="score"], [class*="test"]';
    var resultEls = document.querySelectorAll(sel);
    for (var i = 0; i < resultEls.length; i++) {
      var txt = (resultEls[i].textContent || '').trim();
      if (!txt || txt.length > 500) continue;

      if (/答案正确|Accepted|AC|通过|全部正确|All Passed/i.test(txt)) return { isAC: true, message: txt };
      if (/编译错误|Compil[ie] Error|CE/i.test(txt)) return { isAC: false, type: 'compile', message: txt };
      if (/答案错误|Wrong Answer|WA/i.test(txt)) return { isAC: false, type: 'wrong', message: txt };
      if (/格式错误|Presentation Error|PE/i.test(txt)) return { isAC: false, type: 'format', message: txt };
      if (/部分正确|Partially|部分通过/i.test(txt)) return { isAC: false, type: 'partial', message: txt };
      if (/运行超时|Time Limit|TLE/i.test(txt)) return { isAC: false, type: 'timeout', message: txt };
      if (/段错误|Segmentation|Runtime Error|RE/i.test(txt)) return { isAC: false, type: 'runtime', message: txt };
      if (/内存超限|Memory Limit|MLE/i.test(txt)) return { isAC: false, type: 'memory', message: txt };
      if (/非零返回|非0返回|Non.*Zero/i.test(txt)) return { isAC: false, type: 'exitcode', message: txt };
    }

    // 扫全页面文本
    var bodyText = document.body.textContent || '';
    if (/答案正确|Accepted/.test(bodyText)) return { isAC: true, message: '答案正确' };
    if (/编译错误/.test(bodyText)) return { isAC: false, type: 'compile', message: '编译错误' };
    if (/答案错误/.test(bodyText)) return { isAC: false, type: 'wrong', message: '答案错误' };
    if (/格式错误/.test(bodyText)) return { isAC: false, type: 'format', message: '格式错误' };
    if (/部分正确/.test(bodyText)) return { isAC: false, type: 'partial', message: '部分正确' };
    if (/运行超时/.test(bodyText)) return { isAC: false, type: 'timeout', message: '运行超时' };

    return null; // 未检测到结果
  }

  // ----- 等待结果出现（轮询）-----
  async function waitForResult(maxWaitMs) {
    maxWaitMs = maxWaitMs || 8000;
    var waited = 0;
    var interval = 500;
    while (waited < maxWaitMs) {
      await sleep(interval); waited += interval;
      // FIB/Choice：检查是否有样式变化
      var errorEls = document.querySelectorAll('[class*="error"], [class*="wrong"], [class*="correct"], [class*="right"]');
      if (errorEls.length > 0) return true;
      // Prog：检查是否有评测结果
      var progRes = detectProgResult();
      if (progRes) return true;
    }
    return false; // 超时
  }

  // ====================================================================
  //  模块A: 程序填空题 (FIB)
  // ====================================================================

  function findFIBGroups() {
    var fibs = document.querySelectorAll('.fillInTheBlankBody_U6tKt');
    var groups = [];
    for (var i = 0; i < fibs.length; i++) {
      var body = fibs[i];
      var allInputs = body.querySelectorAll('input');
      var inputs = [];
      for (var j = 0; j < allInputs.length; j++) {
        if (!allInputs[j].type || allInputs[j].type === 'text') inputs.push(allInputs[j]);
      }
      if (inputs.length === 0) continue;

      var code = '';
      var cmContent = body.querySelector('.cm-content');
      if (cmContent) {
        var lines = cmContent.querySelectorAll('.cm-line');
        for (var k = 0; k < lines.length; k++) { code += (lines[k].textContent || '') + '\n'; }
      } else {
        var contentDiv = body.querySelector('.hyphens-auto');
        var fullText = contentDiv ? (contentDiv.textContent || '') : (body.textContent || '');
        fullText = fullText.replace(/\[ ?C[\+\#]?[^\]]*\]/g, '');
        var codeStart = fullText.search(/#include|#define|int main|void main|char main/);
        if (codeStart >= 0) { code = fullText.substring(codeStart); }
        else { code = fullText; }
      }
      code = code.replace(/\d+\s*分/g, '___').trim();
      if (!code) continue;

      var mdEl = body.querySelector('.rendered-markdown');
      var desc = mdEl ? (mdEl.textContent || '').trim() : '';
      var ci = desc.search(/\[ ?C[\+\#]?[^\]]*\]/);
      if (ci >= 0) desc = desc.substring(0, ci).trim();

      var parent = body.parentElement;
      var title = '';
      var d = 0;
      while (parent && d < 15) {
        var lbl = parent.querySelector('[class*="label_SAJM8"]');
        if (lbl) { title = lbl.textContent.trim(); break; }
        parent = parent.parentElement; d++;
      }

      groups.push({
        title: title || ('题' + (i + 1)),
        desc: desc, code: code, inputs: inputs,
        blankCount: (code.match(/___/g) || []).length,
        hasCM: !!cmContent
      });
    }
    return groups;
  }

  async function callFIB_AI(apiKey, group) {
    var sysPrompt = [
      "你是C语言程序填空题助教。代码中 ___ 表示需要填空的位置。",
      "按 ___ 出现先后顺序，每行输出一个答案，不要编号、解释、代码块。",
      "答案可以是变量名、表达式、运算符、数字、关键字等任何C语言片段。",
      "请仔细分析代码上下文，确保答案在语法和逻辑上都正确。",
    ].join("\n");
    var userPrompt = "";
    if (group.title) userPrompt += "题目：" + group.title + "\n";
    if (group.desc) userPrompt += "描述：" + group.desc + "\n";
    userPrompt += "\n代码（___ 是填空位置）：\n" + group.code;
    return deepseekAPI(apiKey, sysPrompt, userPrompt);
  }

  // FIB 纠错：把已知错误的答案告诉AI，让它重新推理
  async function callFIB_RetryAI(apiKey, group, wrongAnswers) {
    var sysPrompt = [
      "你是C语言程序填空题助教。下面是一道程序填空题，之前的部分答案是错误的。",
      "请只输出需要修正的空位的正确答案（按空位顺序，每行一个）。",
      "只输出修正后的答案文本，不要编号、解释。",
    ].join("\n");

    var userPrompt = "";
    if (group.title) userPrompt += "题目：" + group.title + "\n";
    if (group.desc) userPrompt += "描述：" + group.desc + "\n";
    userPrompt += "\n代码（___ 是填空位置）：\n" + group.code;

    userPrompt += "\n\n【之前填写的答案】（标记 ✗ 的为错误答案）：\n";
    for (var i = 0; i < group.inputs.length; i++) {
      var isWrong = false;
      for (var w = 0; w < wrongAnswers.length; w++) {
        if (wrongAnswers[w].index === i) { isWrong = true; break; }
      }
      userPrompt += "空" + (i + 1) + ": " + (group.inputs[i].value || '(未填)') + (isWrong ? " ✗ 错误" : "") + "\n";
    }
    userPrompt += "\n请只修正标记 ✗ 的空位的答案（按空位顺序，每行一个）：";

    return deepseekAPI(apiKey, sysPrompt, userPrompt);
  }

  async function fillOneFIBGroup(apiKey, group, idx, total) {
    var label = (idx + 1) + "/" + total;
    log("--- " + group.title + " (" + label + ") [" + (group.hasCM ? "CM6" : "HTML") + "] ---");
    log("输入框:" + group.inputs.length + " 空位:" + group.blankCount + " 代码:" + group.code.length + "字");

    group.inputs[0].scrollIntoView({ block: "center", behavior: "smooth" });
    await randomSleep(1500, 3000);

    log("调用 AI...");
    var raw = await callFIB_AI(apiKey, group);
    if (!raw) { log(group.title + ": AI 未返回", "err"); return; }
    var answers = parseAnswers(raw);
    if (answers.length === 0) { log(group.title + ": 未解析出答案", "err"); return; }
    log(group.title + ": AI 返回 " + answers.length + " 个答案", "ok");

    await randomSleep(800, 2000);

    var fillN = Math.min(group.inputs.length, answers.length);
    for (var i = 0; i < fillN; i++) {
      var inp = group.inputs[i];
      inp.scrollIntoView({ block: "center", behavior: "smooth" });
      await randomSleep(300, 700);
      inp.focus();
      await randomSleep(200, 500);
      setNativeValue(inp, answers[i]);
      await randomSleep(300, 800);
      if ((i + 1) % 3 === 0 && i < fillN - 1) { await randomSleep(1000, 2500); }
    }

    await randomSleep(800, 2000);
    var empty = 0;
    for (var j = 0; j < group.inputs.length; j++) { if (!group.inputs[j].value.trim()) empty++; }
    if (empty > 0) {
      log(group.title + ": " + empty + " 个空未填入:", "warn");
      for (var k = 0; k < answers.length; k++) { log("  空" + (k + 1) + ": " + answers[k]); }
    } else { log(group.title + ": 全部填入", "ok"); }
  }

  // ----- FIB 纠错单个题 -----
  async function retryOneFIBGroup(apiKey, group, wrongIndices, idx, total) {
    var label = (idx + 1) + "/" + total;
    log(">>> 纠错: " + group.title + " (" + label + ") 空位" + wrongIndices.map(function(i) { return i + 1; }).join(","));

    var wrongInfos = [];
    for (var w = 0; w < wrongIndices.length; w++) {
      wrongInfos.push({ index: wrongIndices[w], previous: group.inputs[wrongIndices[w]].value });
    }

    group.options && group.options[0] && group.options[0].clickable.scrollIntoView({ block: "center", behavior: "smooth" });
    await randomSleep(800, 1500);

    log("调用 AI 纠错...");
    var raw = await callFIB_RetryAI(apiKey, group, wrongInfos);
    if (!raw) { log(group.title + ": 纠错AI未返回", "err"); return; }

    var answers = parseAnswers(raw);
    if (answers.length === 0) { log(group.title + ": 纠错未解析出答案", "err"); return; }
    log(group.title + ": 纠错返回 " + answers.length + " 个答案 → " + answers.join(", "), "ok");

    await randomSleep(600, 1200);

    var fixN = Math.min(wrongIndices.length, answers.length);
    for (var f = 0; f < fixN; f++) {
      var inp = group.inputs[wrongIndices[f]];
      inp.scrollIntoView({ block: "center", behavior: "smooth" });
      await randomSleep(200, 500);
      setNativeValue(inp, answers[f]);
      await randomSleep(200, 500);
    }
    log(group.title + ": 已修正 " + fixN + " 个空", "ok");
  }

  function findSaveBtn() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.trim() === "保存") return btns[i];
    }
    return null;
  }

  // ====================================================================
  //  模块B: 编程题 (Programming)
  // ====================================================================

  function getLang() {
    var badges = document.querySelectorAll(".tag, .badge, .ant-tag, .el-tag, .chip, [class*='lang']");
    for (var i = 0; i < badges.length; i++) {
      var t = badges[i].textContent.trim();
      if (/^(C|C\+\+|Python|Java|JavaScript|Go|Rust|PHP|Ruby|TypeScript|Kotlin|Swift|R|MATLAB|SQL|Bash|C#)$/i.test(t)) return t;
    }
    return "";
  }

  function getProgQuestion() {
    var ele = xpath('/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[1]/div/div/div');
    if (ele && ele.textContent.trim().length > 20) return ele.textContent.trim();
    var codeArea = document.querySelector('[data-e2e="code-editor-input"]');
    if (codeArea) {
      var parent = codeArea.parentElement;
      var depth = 0;
      while (parent && depth < 15) {
        var candidates = parent.querySelectorAll('div, section, article');
        for (var c = 0; c < candidates.length; c++) {
          var txt = candidates[c].textContent || "";
          if (txt.length > 80 && txt.length < 10000) {
            var kws = ["输入格式", "输出格式", "输入样例", "输出样例", "输入:", "输出:", "输入：", "输出："];
            for (var k = 0; k < kws.length; k++) { if (txt.indexOf(kws[k]) >= 0) return txt.trim(); }
          }
        }
        parent = parent.parentElement; depth++;
      }
    }
    var allDivs = document.querySelectorAll('div, section');
    var best = "";
    for (var d = 0; d < allDivs.length; d++) {
      var txt = allDivs[d].textContent || "";
      var score = 0;
      if (txt.indexOf("输入") >= 0) score++;
      if (txt.indexOf("输出") >= 0) score++;
      if (txt.indexOf("样例") >= 0) score++;
      if (txt.length > 80 && txt.length < 8000 && score >= 2 && txt.length > best.length) best = txt;
    }
    return best || "";
  }

  function getProgOldCode() {
    var editor = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    return editor ? editor.textContent.trim() : "";
  }

  function getProgTotal() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      var m = node.textContent.match(/共(\d+)项/);
      if (m) return parseInt(m[1]);
    }
    return 1;
  }

  async function fillProgEditor(code) {
    var editor = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    if (!editor) { log("未找到编辑器", "err"); return false; }
    var cleanCode = code.replace(/^```[\w]*\s*\n?/m, "").replace(/\n?```\s*$/m, "");

    var view = findCM6View();
    if (view) {
      try {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: cleanCode } });
        await randomSleep(300, 500);
        if (view.state.doc.toString() === cleanCode) { log("CM6 写入成功 (" + view.state.doc.length + " 字符)"); return true; }
      } catch (e) { log("CM6 dispatch 异常: " + e.message, "err"); }
    }

    log("逐字符输入 (" + cleanCode.length + " 字符)...");
    editor.focus();
    await randomSleep(200, 400);
    document.execCommand("selectAll", false, null);
    await sleep(80);
    document.execCommand("delete", false, null);
    await sleep(100);

    for (var i = 0; i < cleanCode.length; i++) {
      if (cleanCode[i] === "\r") continue;
      editor.focus();
      document.execCommand("insertText", false, cleanCode[i]);
      await sleep(cleanCode[i] === "\n" ? 80 + Math.random() * 100 : 40 + Math.random() * 60);
    }
    await randomSleep(400, 600);
    return editor.textContent.trim().length > 0;
  }

  async function callProgAI(apiKey, question) {
    var sysPrompt = [
      "你是一个编程竞赛刷题助手，专门解答PTA/拼题A编程题。",
      "1. 正确处理所有边界情况（0、负数、空输入、极大值等）",
      "2. 严格遵循题目要求的输入输出格式，不要输出多余文字",
      "3. 对于多组输入，正确处理循环读取直到EOF或N组",
      "4. 输出格式必须与题目样例完全一致",
      "5. 代码简洁直接，不写注释",
      "6. 只输出纯代码，不用```包裹",
      "7. 如果题目附带了错误代码，务必避免重蹈覆辙",
    ].join("\n");
    return deepseekAPI(apiKey, sysPrompt, question);
  }

  // 编程题纠错：带上错误反馈
  async function callProgRetryAI(apiKey, question, oldCode, errorMsg) {
    var sysPrompt = [
      "你是一个编程竞赛刷题助手。之前提交的代码没有通过评测，请根据错误信息修正代码。",
      "1. 仔细分析错误原因（编译错误/答案错误/超时等）",
      "2. 如果是编译错误，检查语法；如果是答案错误，检查逻辑和边界条件",
      "3. 如果是超时，优化算法复杂度",
      "4. 确保修正后的代码能AC",
      "5. 严格执行输入输出格式要求",
      "6. 只输出完整代码，不用```包裹",
    ].join("\n");

    var userPrompt = "";
    userPrompt += "【题目】\n" + question + "\n\n";
    userPrompt += "【上次提交的代码（未通过）】\n" + oldCode + "\n\n";
    userPrompt += "【评测错误信息】\n" + errorMsg + "\n\n";
    userPrompt += "请输出修正后的完整代码。";

    return deepseekAPI(apiKey, sysPrompt, userPrompt);
  }

  function findProgSubmitBtn() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("提交本题作答") >= 0) return btns[i];
    }
    return null;
  }

  function findProgNextBtn() {
    var btn = xpath('/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[2]/div[2]/div[2]/button[2]');
    if (btn) return btn;
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("下一题") >= 0) return btns[i];
    }
    return null;
  }

  async function progHandlePopup() {
    await randomSleep(800, 1500);
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("确定") >= 0) { btns[i].click(); await randomSleep(500, 1000); return; }
    }
  }

  async function progClickSubmit() {
    var btn = findProgSubmitBtn();
    if (btn) { btn.scrollIntoView({ block: "center" }); await randomSleep(500, 1000); btn.click(); log("已点击提交", "ok"); }
    else { log("未找到提交按钮", "err"); }
  }

  async function progClickNext() {
    await progHandlePopup();
    await randomSleep(800, 1500);
    var btn = findProgNextBtn();
    if (btn) { btn.scrollIntoView({ block: "center" }); await randomSleep(400, 800); btn.click(); await progHandlePopup(); }
  }

  async function progWaitForChange(prevText, maxWaitMs) {
    var waited = 0;
    while (waited < maxWaitMs) {
      await sleep(500); waited += 500;
      var cur = getProgQuestion();
      if (cur && cur !== prevText) { log("题目已更新"); return cur; }
    }
    log("等待超时", "err"); return null;
  }

  // ====================================================================
  //  模块C: 选择题 & 判断题 (Choice & Judge)
  // ====================================================================

  function getOptionText(input) {
    if (input.id) {
      var lbl = document.querySelector('label[for="' + input.id + '"]');
      if (lbl) return lbl.textContent.trim();
    }
    var p = input.parentElement;
    if (p && p.tagName === 'LABEL') return p.textContent.trim();
    var wrapper = input.closest('.ant-radio-wrapper') || input.closest('.ant-checkbox-wrapper') ||
                  input.closest('.el-radio') || input.closest('.el-checkbox');
    if (wrapper) return wrapper.textContent.trim();
    var next = input.nextElementSibling;
    if (next && (next.tagName === 'SPAN' || next.tagName === 'LABEL')) return next.textContent.trim();
    var parentText = (input.parentElement && input.parentElement.textContent) ? input.parentElement.textContent.trim() : '';
    if (parentText && parentText.length < 500) return parentText;
    return input.value || '';
  }

  function findClickableForOption(input) {
    var wrapper = input.closest('.ant-radio-wrapper') || input.closest('.ant-checkbox-wrapper') ||
                  input.closest('.ant-radio') || input.closest('.ant-checkbox') ||
                  input.closest('.el-radio') || input.closest('.el-checkbox');
    if (wrapper) return wrapper;
    if (input.parentElement && input.parentElement.tagName === 'LABEL') return input.parentElement;
    if (input.id) {
      var lbl = document.querySelector('label[for="' + input.id + '"]');
      if (lbl) return lbl;
    }
    return input;
  }

  function extractLetter(text) {
    var m = text.match(/^\s*([A-Z])\s*[\.\)\)、:：]?\s/);
    if (m) return m[1];
    m = text.match(/选项\s*([A-Z])/i);
    if (m) return m[1].toUpperCase();
    return null;
  }

  function findChoiceGroups() {
    var groups = [];
    var mainArea = document.querySelector('main') || document.querySelector('[class*="content"]') || document.body;

    var radioNames = {};
    var allRadios = mainArea.querySelectorAll('input[type="radio"]');
    for (var i = 0; i < allRadios.length; i++) {
      var r = allRadios[i];
      if (r.closest('[class*="panel"]') || r.closest('[class*="setting"]') ||
          r.closest('[class*="modal"]') || r.closest('[class*="drawer"]')) continue;
      var nm = r.name || '__noname__';
      if (!radioNames[nm]) radioNames[nm] = [];
      radioNames[nm].push(r);
    }

    var nameKeys = Object.keys(radioNames);
    for (var ni = 0; ni < nameKeys.length; ni++) {
      var radios = radioNames[nameKeys[ni]];
      if (radios.length < 2) continue;
      var group = buildChoiceGroup(radios);
      if (group) groups.push(group);
    }

    if (groups.length === 0) {
      var allCBs = mainArea.querySelectorAll('input[type="checkbox"]');
      var validCBs = [];
      for (var ci = 0; ci < allCBs.length; ci++) {
        if (allCBs[ci].closest('[class*="panel"]') || allCBs[ci].closest('[class*="setting"]') ||
            allCBs[ci].closest('[class*="modal"]') || allCBs[ci].closest('[class*="drawer"]')) continue;
        validCBs.push(allCBs[ci]);
      }
      if (validCBs.length >= 2) {
        var cGroups = groupByContainer(validCBs);
        for (var gi = 0; gi < cGroups.length; gi++) {
          if (cGroups[gi].length >= 2) {
            var cGroup = buildChoiceGroup(cGroups[gi]);
            if (cGroup) { cGroup.isMulti = true; groups.push(cGroup); }
          }
        }
      }
    }

    if (groups.length === 0) {
      var antGroups = document.querySelectorAll('.ant-radio-group, .el-radio-group');
      for (var ag = 0; ag < antGroups.length; ag++) {
        var ars = antGroups[ag].querySelectorAll('input[type="radio"]');
        if (ars.length >= 2) {
          var agGroup = buildChoiceGroup(ars);
          if (agGroup) groups.push(agGroup);
        }
      }
      var antCBGroups = document.querySelectorAll('.ant-checkbox-group, .el-checkbox-group');
      for (var acg = 0; acg < antCBGroups.length; acg++) {
        var acbs = antCBGroups[acg].querySelectorAll('input[type="checkbox"]');
        if (acbs.length >= 2) {
          var acGroup = buildChoiceGroup(acbs);
          if (acGroup) { acGroup.isMulti = true; groups.push(acGroup); }
        }
      }
    }

    return groups;
  }

  function groupByContainer(inputs) {
    var containerMap = {};
    for (var i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      for (var u = 0; u < 3 && el && el !== document.body; u++) { el = el.parentElement; }
      var key = el ? (el.className || el.tagName) : ('root' + i);
      if (!containerMap[key]) containerMap[key] = [];
      containerMap[key].push(inputs[i]);
    }
    var result = [];
    var cKeys = Object.keys(containerMap);
    for (var k = 0; k < cKeys.length; k++) { result.push(containerMap[cKeys[k]]); }
    return result;
  }

  function buildChoiceGroup(inputs) {
    if (!inputs || inputs.length === 0) return null;

    var options = [];
    var allLetters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (var i = 0; i < inputs.length; i++) {
      var inp = inputs[i];
      var text = getOptionText(inp);
      var letter = extractLetter(text);
      if (!letter && i < allLetters.length) letter = allLetters[i];
      if (!letter) letter = '' + (i + 1);
      options.push({
        letter: letter,
        text: text,
        input: inp,
        clickable: findClickableForOption(inp)
      });
    }

    var questionText = '';
    var titleText = '';
    var commonAncestor = inputs[0];
    var depth = 0;
    while (commonAncestor && commonAncestor !== document.body && depth < 10) {
      var mdEl = commonAncestor.querySelector('.rendered-markdown');
      if (mdEl) { questionText = mdEl.textContent.trim(); }
      if (!questionText) {
        var divs = commonAncestor.querySelectorAll('div, p, span');
        var bestText = '';
        for (var d = 0; d < divs.length; d++) {
          if (divs[d].querySelector('input[type="radio"]') || divs[d].querySelector('input[type="checkbox"]')) continue;
          var txt = divs[d].textContent.trim();
          if (txt.length > 15 && txt.length < 5000 && txt.length > bestText.length) bestText = txt;
        }
        if (bestText) questionText = bestText;
      }
      var lbl = commonAncestor.querySelector('[class*="label_SAJM8"]');
      if (lbl && !titleText) titleText = lbl.textContent.trim();
      var tags = commonAncestor.querySelectorAll('[class*="tag"], .ant-tag, [class*="badge"], [class*="chip"]');
      for (var t = 0; t < tags.length; t++) {
        var tagTxt = tags[t].textContent.trim();
        if (/^(单选题|多选题|判断题|单选|多选|选择|判断)$/.test(tagTxt)) {
          if (!titleText) titleText = tagTxt;
          break;
        }
      }
      if (questionText && titleText) break;
      commonAncestor = commonAncestor.parentElement; depth++;
    }

    if (!questionText) {
      var ancestor = inputs[0].parentElement;
      var ad = 0;
      while (ancestor && ancestor !== document.body && ad < 8) {
        var allTxt = ancestor.textContent.trim();
        if (allTxt.length > 20 && allTxt.length < 5000) { questionText = allTxt; break; }
        ancestor = ancestor.parentElement; ad++;
      }
    }

    var groupType = classifyGroupType(options, questionText);

    return {
      type: groupType,
      title: titleText || '',
      question: questionText || '',
      options: options,
      container: inputs[0].closest('[class*="question"]') || inputs[0].closest('[class*="card"]') || inputs[0].parentElement,
      isMulti: groupType === 'multi'
    };
  }

  function classifyGroupType(options, questionText) {
    if (options.length === 2) {
      var t0 = options[0].text.replace(/\s/g, '');
      var t1 = options[1].text.replace(/\s/g, '');
      var judgePatterns = /^(正确|错误|对|错|[√✓]|[×✗]|[TF]|True|False|TRUE|FALSE|是|否|Yes|No|YES|NO)$/i;
      if (judgePatterns.test(t0) || judgePatterns.test(t1)) return 'judge';
    }
    if (/判断题|判断对错|判别/.test(questionText)) return 'judge';
    if (/多选题|多选|不定项|多项选择/.test(questionText)) return 'multi';
    var firstInput = options[0] && options[0].input;
    if (firstInput && firstInput.type === 'checkbox') return 'multi';
    return 'single';
  }

  async function callChoiceAI(apiKey, group) {
    var sysPrompt = [
      "你是PTA刷题助手，专门解答选择题和判断题。",
      "规则：",
      "1. 单选题：只输出答案字母，如 A",
      "2. 多选题：只输出答案字母组合，如 ABD（按字母顺序）",
      "3. 判断题：只输出 √（正确）或 ×（错误）",
      "4. 不要任何解释、分析、代码块，只输出最终答案。",
    ].join("\n");

    var userPrompt = "";
    if (group.title) userPrompt += "【题型】" + group.title + "\n";
    if (group.type === 'judge') userPrompt += "【题型】判断题\n";
    else if (group.type === 'multi') userPrompt += "【题型】多选题\n";
    else userPrompt += "【题型】单选题\n";

    if (group.question) {
      var q = group.question;
      var optStart = q.search(/\n\s*A[\.\)、:：]/);
      if (optStart >= 0) q = q.substring(0, optStart).trim();
      userPrompt += "【题目】" + q + "\n";
    }

    userPrompt += "\n【选项】\n";
    for (var i = 0; i < group.options.length; i++) {
      userPrompt += group.options[i].letter + ". " + group.options[i].text + "\n";
    }
    if (group.type === 'judge') {
      userPrompt += "\n（判断题：正确请答√，错误请答×）";
    }

    return deepseekAPI(apiKey, sysPrompt, userPrompt);
  }

  // 选择题纠错AI
  async function callChoiceRetryAI(apiKey, group, previousAnswer, errorInfo) {
    var sysPrompt = [
      "你是PTA刷题助手。之前的选择答案是错误的，请重新分析并给出正确答案。",
      "只输出正确答案字母（单选如A，多选如ABD，判断如√或×），不要任何解释。",
    ].join("\n");

    var userPrompt = "";
    userPrompt += "【题型】" + (group.type === 'judge' ? '判断题' : group.type === 'multi' ? '多选题' : '单选题') + "\n";
    if (group.question) {
      var q = group.question;
      var optStart = q.search(/\n\s*A[\.\)、:：]/);
      if (optStart >= 0) q = q.substring(0, optStart).trim();
      userPrompt += "【题目】" + q + "\n";
    }
    userPrompt += "\n【选项】\n";
    for (var i = 0; i < group.options.length; i++) {
      userPrompt += group.options[i].letter + ". " + group.options[i].text + "\n";
    }
    userPrompt += "\n【上次错误答案】" + previousAnswer + "\n";
    if (errorInfo) userPrompt += "【错误反馈】" + errorInfo + "\n";
    userPrompt += "\n请重新思考并给出正确答案：";

    return deepseekAPI(apiKey, sysPrompt, userPrompt);
  }

  function parseChoiceAnswer(raw, group) {
    if (!raw) return [];
    raw = raw.trim();

    if (group.type === 'judge') {
      if (/^[√✓Tt]|正确|对|True|TRUE|Yes|YES|是/.test(raw)) return [group.options[0].letter];
      if (/^[×✗Ff]|错误|错|False|FALSE|No|NO|否/.test(raw)) return [group.options[1].letter];
    }

    var letters = [];
    var seen = {};
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i].toUpperCase();
      if (ch >= 'A' && ch <= 'Z' && !seen[ch]) {
        for (var j = 0; j < group.options.length; j++) {
          if (group.options[j].letter === ch) { letters.push(ch); seen[ch] = true; break; }
        }
      }
    }

    if (letters.length === 0) {
      var numMatch = raw.match(/\d+/g);
      if (numMatch && group.type === 'multi') {
        for (var n = 0; n < numMatch.length; n++) {
          var idx = parseInt(numMatch[n]) - 1;
          if (idx >= 0 && idx < group.options.length) letters.push(group.options[idx].letter);
        }
      }
    }

    return letters;
  }

  async function applyChoiceAnswer(group, answerLetters) {
    if (answerLetters.length === 0) { log("  无有效答案", "err"); return false; }

    if (group.type === 'single' || group.type === 'judge') {
      answerLetters = [answerLetters[0]];
    }

    // 先取消所有已选（对于radio同组互斥，对于checkbox全清）
    if (group.isMulti) {
      for (var o = 0; o < group.options.length; o++) {
        if (group.options[o].input.checked) {
          group.options[o].clickable.click();
          await randomSleep(100, 200);
        }
      }
    }

    var clicked = 0;
    for (var a = 0; a < answerLetters.length; a++) {
      var target = answerLetters[a];
      for (var oi = 0; oi < group.options.length; oi++) {
        if (group.options[oi].letter === target) {
          var opt = group.options[oi];
          opt.clickable.scrollIntoView({ block: "center", behavior: "smooth" });
          await randomSleep(200, 500);

          if (!opt.input.checked) {
            opt.clickable.click();
            await randomSleep(150, 350);
          }
          opt.input.dispatchEvent(new Event('change', { bubbles: true }));
          opt.input.dispatchEvent(new Event('click', { bubbles: true }));
          clicked++;
          break;
        }
      }
      if (answerLetters.length > 1 && a < answerLetters.length - 1) {
        await randomSleep(300, 700);
      }
    }
    return clicked > 0;
  }

  async function fillOneChoiceGroup(apiKey, group, idx, total) {
    var label = (idx + 1) + "/" + total;
    var typeLabel = group.type === 'judge' ? '判断题' : group.type === 'multi' ? '多选题' : '单选题';
    log("--- " + (group.title || typeLabel) + " (" + label + ") [" + typeLabel + "] ---");
    log("选项:" + group.options.length + " 个 | " + group.options.map(function(o) { return o.letter; }).join(""));

    if (group.options[0]) {
      group.options[0].clickable.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    await randomSleep(1200, 2500);

    log("调用 AI...");
    var raw = await callChoiceAI(apiKey, group);
    if (!raw) { log((group.title || typeLabel) + ": AI 未返回", "err"); return null; }

    log("AI 返回: " + raw.substring(0, 80), "ok");

    var answerLetters = parseChoiceAnswer(raw, group);
    if (answerLetters.length === 0) {
      log((group.title || typeLabel) + ": 未解析出有效答案", "err");
      return null;
    }

    var answerStr = group.type === 'judge' ?
      (group.options[0].letter === answerLetters[0] ? '√ 正确' : '× 错误') :
      answerLetters.join('');
    log((group.title || typeLabel) + ": 答案 → " + answerStr, "ok");

    await randomSleep(600, 1500);
    var ok = await applyChoiceAnswer(group, answerLetters);
    await randomSleep(600, 1500);

    if (ok) log((group.title || typeLabel) + ": 已选择", "ok");
    else log((group.title || typeLabel) + ": 选择失败", "err");

    return { raw: raw, letters: answerLetters };
  }

  // ----- 选择题纠错单个题 -----
  async function retryOneChoiceGroup(apiKey, group, previousAnswer, idx, total) {
    var label = (idx + 1) + "/" + total;
    var typeLabel = group.type === 'judge' ? '判断题' : group.type === 'multi' ? '多选题' : '单选题';
    log(">>> 纠错: " + (group.title || typeLabel) + " (" + label + ") 前次答案=" + previousAnswer);

    await randomSleep(800, 1500);

    log("调用 AI 纠错...");
    var errorResult = detectChoiceErrors(group);
    var errorInfo = errorResult.message || (errorResult.correctAnswer ? '正确答案可能是 ' + errorResult.correctAnswer : '');
    var raw = await callChoiceRetryAI(apiKey, group, previousAnswer, errorInfo);
    if (!raw) { log((group.title || typeLabel) + ": 纠错AI未返回", "err"); return null; }

    log("AI 返回: " + raw.substring(0, 80), "ok");

    var answerLetters = parseChoiceAnswer(raw, group);
    if (answerLetters.length === 0) {
      log((group.title || typeLabel) + ": 纠错未解析出答案", "err");
      return null;
    }

    var answerStr = group.type === 'judge' ?
      (group.options[0].letter === answerLetters[0] ? '√ 正确' : '× 错误') :
      answerLetters.join('');
    log((group.title || typeLabel) + ": 纠错答案 → " + answerStr, "ok");

    await randomSleep(600, 1200);
    await applyChoiceAnswer(group, answerLetters);
    await randomSleep(600, 1200);

    return { raw: raw, letters: answerLetters };
  }

  // ====================================================================
  //  主逻辑：按页面类型分发（含纠错循环）
  // ====================================================================

  async function autoAnswer(apiKey) {
    var pageType = detectPageType();
    if (pageType === 'fib') { await autoAnswerFIB(apiKey); }
    else if (pageType === 'programming') { await autoAnswerProg(apiKey); }
    else if (pageType === 'choice' || pageType === 'choice_multi') { await autoAnswerChoice(apiKey); }
    else { log("未识别的页面类型，请确认在PTA题目作答页", "err"); }
  }

  async function fillCurrent(apiKey) {
    var pageType = detectPageType();
    if (pageType === 'fib') { await fillCurrentFIB(apiKey); }
    else if (pageType === 'programming') { await fillCurrentProg(apiKey); }
    else if (pageType === 'choice' || pageType === 'choice_multi') { await fillCurrentChoice(apiKey); }
    else { log("未识别的页面类型", "err"); }
  }

  // ----- FIB 主流程（含纠错循环）-----
  async function autoAnswerFIB(apiKey) {
    log("===== 填空题 · 一键全填 =====");
    var groups = findFIBGroups();
    if (groups.length === 0) { log("未找到题目", "err"); return; }
    log("共 " + groups.length + " 题");
    var ti = 0, tb = 0;
    for (var i = 0; i < groups.length; i++) { ti += groups[i].inputs.length; tb += groups[i].blankCount; }
    log("总计: " + ti + " 输入框, " + tb + " 空位");

    log("浏览题目...");
    groups[0].inputs[0].scrollIntoView({ block: "start", behavior: "smooth" });
    await randomSleep(2500, 4500);

    // ---- 第一轮：全部填写 ----
    for (var c = 0; c < groups.length; c++) {
      await fillOneFIBGroup(apiKey, groups[c], c, groups.length);
      if (c < groups.length - 1) {
        await randomSleep(2000, 4000);
        groups[c + 1].inputs[0].scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }

    // ---- 保存 + 检错 + 纠错循环 ----
    for (var attempt = 0; attempt < MAX_RETRIES; attempt++) {
      // 保存
      await randomSleep(2000, 4000);
      var saveBtn = findSaveBtn();
      if (saveBtn) {
        saveBtn.scrollIntoView({ block: "center", behavior: "smooth" });
        await randomSleep(800, 1500);
        saveBtn.click();
        log("已保存（第" + (attempt + 1) + "轮）", "ok");
      } else { log("请手动点击保存", "warn"); break; }

      // 等待结果显示
      log("等待结果反馈...");
      await waitForResult(RETRY_WAIT_MS);
      await randomSleep(1000, 2000);

      // 检测错误
      var errorCount = countFIBErrors(groups);
      if (errorCount === 0) {
        log("全部正确！", "ok");
        break;
      }
      log("检测到 " + errorCount + " 个错误空位，启动第 " + (attempt + 1) + " 次纠错...", "warn");

      // 逐个修复错误
      for (var g = 0; g < groups.length; g++) {
        var wrongIndices = detectWrongFIBInputs(groups[g]);
        if (wrongIndices.length > 0) {
          await retryOneFIBGroup(apiKey, groups[g], wrongIndices, g, groups.length);
          await randomSleep(800, 1500);
        }
      }
    }

    // 最终保存
    await randomSleep(1000, 2000);
    var finalSaveBtn = findSaveBtn();
    if (finalSaveBtn) {
      finalSaveBtn.scrollIntoView({ block: "center", behavior: "smooth" });
      await randomSleep(800, 1500);
      finalSaveBtn.click();
      log("已最终保存", "ok");
    }

    var finalErrors = countFIBErrors(groups);
    if (finalErrors > 0) log("仍有 " + finalErrors + " 个错误，建议手动检查", "warn");
    log("===== 完成 =====", "ok");
  }

  async function fillCurrentFIB(apiKey) {
    log("===== 填空题 · 只填当前 =====");
    var groups = findFIBGroups();
    if (groups.length === 0) { log("未找到题目", "err"); return; }
    var best = 0, bestScore = -1;
    for (var i = 0; i < groups.length; i++) {
      var inp = groups[i].inputs[0]; if (!inp) continue;
      var rect = inp.getBoundingClientRect();
      if (rect.top < window.innerHeight && rect.bottom > 0) {
        var v = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
        if (v > bestScore) { bestScore = v; best = i; }
      }
    }

    await fillOneFIBGroup(apiKey, groups[best], best, groups.length);

    // 保存 + 检错 + 纠错
    for (var attempt = 0; attempt < MAX_RETRIES; attempt++) {
      var saveBtn = findSaveBtn();
      if (saveBtn) { saveBtn.click(); log("已保存（第" + (attempt + 1) + "轮）", "ok"); }
      else { break; }

      log("等待结果反馈...");
      await waitForResult(RETRY_WAIT_MS);
      await randomSleep(1000, 2000);

      var wrongIndices = detectWrongFIBInputs(groups[best]);
      if (wrongIndices.length === 0) { log("该题全部正确！", "ok"); break; }
      log("检测到 " + wrongIndices.length + " 个错误，纠错中...", "warn");
      await retryOneFIBGroup(apiKey, groups[best], wrongIndices, best, groups.length);
    }

    var finalSaveBtn = findSaveBtn();
    if (finalSaveBtn) { finalSaveBtn.click(); log("已自动保存", "ok"); }
    log("===== 完成 =====", "ok");
  }

  // ----- 编程题主流程（含纠错循环）-----
  async function autoAnswerProg(apiKey) {
    log("===== 编程题 · 一键全填 =====");
    var total = getProgTotal();
    log("共 " + total + " 题");
    var prevQ = "";
    await randomSleep(2000, 4000);

    for (var i = 1; i <= total; i++) {
      log("--- 第 " + i + "/" + total + " 题 ---");
      if (i > 1) {
        var nq = await progWaitForChange(prevQ, 15000);
        if (!nq) log("题目未切换，继续...");
        await randomSleep(1000, 2000);
      }
      var lang = getLang();
      var question = getProgQuestion();
      var oldCode = getProgOldCode();

      if (!question) { log("未读到题目，跳过", "err"); await progClickNext(); continue; }
      if (question === prevQ && i > 1) log("警告: 题目未变化", "err");
      prevQ = question;

      var prompt = "编程语言：" + lang + "\n\n题目描述：\n" + question;
      if (oldCode) prompt += "\n\n【注意】之前提交未通过的代码（务必避免重蹈覆辙）：\n" + oldCode;
      prompt += "\n\n请直接输出可AC的完整代码。";

      log("题目: " + lang + " [" + question.substring(0, 40) + "...]");
      await randomSleep(1000, 2000);

      // ---- 编程题 填+提交+纠错循环 ----
      var currentCode = "";
      var attempts = [];

      for (var attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        if (attempt === 0) {
          log("调用 AI（第1次）...");
          currentCode = await callProgAI(apiKey, prompt);
        } else {
          // 读评测结果
          var progResult = detectProgResult();
          if (progResult && progResult.isAC) { log("已 AC！", "ok"); break; }

          var errorMsg = progResult ? progResult.message : '评测未通过';
          log("评测结果: " + errorMsg + " → 纠错第" + attempt + "次...", "warn");

          await randomSleep(1000, 2000);
          // 纠错：带上错误信息
          currentCode = await callProgRetryAI(apiKey, question, currentCode, errorMsg);
        }

        if (!currentCode) { log("AI 获取失败，跳过", "err"); break; }
        log("AI 返回 (" + currentCode.length + "字符)", "ok");

        await randomSleep(1500, 3000);
        await fillProgEditor(currentCode);
        await randomSleep(2000, 4000);

        var ec = getProgOldCode();
        var el = currentCode.replace(/^```[\w]*\s*\n?/m, "").replace(/\n?```\s*$/m, "").length;
        if (ec.length < el * 0.7) log("填入不完整！", "err");
        else log("已填入 (" + ec.length + "字符)", "ok");

        await progClickSubmit();
        await randomSleep(3000, 6000);
        await progHandlePopup();

        // 等待评测结果
        log("等待评测结果...");
        await waitForResult(10000);
        await randomSleep(1000, 2000);

        var result = detectProgResult();
        if (result && result.isAC) { log("AC！通过！", "ok"); break; }
        if (!result) { log("未检测到评测结果，继续..."); }
      }

      if (i < total) { await progClickNext(); log("切换下一题"); await randomSleep(2000, 4000); }
    }
    log("===== 完成 =====", "ok");
  }

  async function fillCurrentProg(apiKey) {
    log("===== 编程题 · 只填当前 =====");
    var lang = getLang();
    var question = getProgQuestion();
    var oldCode = getProgOldCode();
    if (!question) { log("未读到题目", "err"); return; }

    var prompt = "编程语言：" + lang + "\n\n题目描述：\n" + question;
    if (oldCode) prompt += "\n\n【注意】之前提交未通过的代码：\n" + oldCode;
    prompt += "\n\n请直接输出可AC的完整代码。";

    log("题目: " + lang + " [" + question.substring(0, 40) + "...]");

    var currentCode = "";
    for (var attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (attempt === 0) {
        await randomSleep(1000, 2000);
        log("调用 AI（第1次）...");
        currentCode = await callProgAI(apiKey, prompt);
      } else {
        var progResult = detectProgResult();
        if (progResult && progResult.isAC) { log("已 AC！", "ok"); break; }
        var errorMsg = progResult ? progResult.message : '评测未通过';
        log("评测结果: " + errorMsg + " → 纠错第" + attempt + "次...", "warn");
        await randomSleep(1000, 2000);
        currentCode = await callProgRetryAI(apiKey, question, currentCode, errorMsg);
      }

      if (!currentCode) { log("AI 获取失败", "err"); return; }
      log("AI 返回 (" + currentCode.length + "字符)", "ok");

      await randomSleep(1500, 3000);
      await fillProgEditor(currentCode);
      await randomSleep(2000, 4000);
      await progClickSubmit();
      await randomSleep(3000, 6000);
      await progHandlePopup();

      log("等待评测结果...");
      await waitForResult(10000);
      var result = detectProgResult();
      if (result && result.isAC) { log("AC！通过！", "ok"); break; }
    }
    log("===== 完成 =====", "ok");
  }

  // ----- 选择题/判断题主流程（含纠错循环）-----
  async function autoAnswerChoice(apiKey) {
    var groups = findChoiceGroups();
    if (groups.length === 0) { log("未找到选择题/判断题", "err"); return; }

    var hasNext = (findProgNextBtn() !== null);
    if (hasNext) {
      // ========== 逐题模式 ==========
      log("===== 选择/判断 · 逐题模式 =====");
      var total = getProgTotal() || groups.length;
      log("共 " + total + " 题");
      var prevQ = "";
      await randomSleep(1500, 3000);

      for (var i = 1; i <= total; i++) {
        log("--- 第 " + i + "/" + total + " 题 ---");
        if (i > 1) {
          var nq = await progWaitForChange(prevQ, 15000);
          if (!nq) log("题目未切换，继续...");
          await randomSleep(1000, 2000);
        }

        var curGroups = findChoiceGroups();
        if (curGroups.length === 0) { log("未找到当前题目，跳过", "err"); await progClickNext(); continue; }
        var curGroup = curGroups[0];
        prevQ = curGroup.question;

        // ---- 填+提交+纠错循环 ----
        var lastAnswer = null;
        for (var attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          if (attempt === 0) {
            lastAnswer = await fillOneChoiceGroup(apiKey, curGroup, i - 1, total);
          } else {
            // 检测错误
            var errResult = detectChoiceErrors(curGroup);
            if (!errResult.hasErrors) { log("本题已正确！", "ok"); break; }

            var prevAnsStr = lastAnswer ? lastAnswer.letters.join('') : '?';
            log("检测到错误，纠错第" + attempt + "次...", "warn");
            lastAnswer = await retryOneChoiceGroup(apiKey, curGroup, prevAnsStr, i - 1, total);
          }

          if (!lastAnswer) break;

          // 提交
          var submitBtn = findProgSubmitBtn();
          if (submitBtn) { submitBtn.click(); await randomSleep(800, 1500); }

          // 等待结果
          await waitForResult(RETRY_WAIT_MS);
          await randomSleep(500, 1000);

          var checkResult = detectChoiceErrors(curGroup);
          if (!checkResult.hasErrors) { log("本题已正确！", "ok"); break; }
        }

        if (i < total) { await progClickNext(); log("切换下一题"); await randomSleep(1500, 3000); }
      }
    } else {
      // ========== 整页模式 ==========
      var singleCount = 0, multiCount = 0, judgeCount = 0;
      for (var g = 0; g < groups.length; g++) {
        if (groups[g].type === 'judge') judgeCount++;
        else if (groups[g].type === 'multi') multiCount++;
        else singleCount++;
      }
      log("===== 选择/判断 · 整页模式 =====");
      log("共 " + groups.length + " 题（单选:" + singleCount + " 多选:" + multiCount + " 判断:" + judgeCount + "）");

      if (groups[0].options[0]) {
        groups[0].options[0].clickable.scrollIntoView({ block: "start", behavior: "smooth" });
      }
      await randomSleep(2000, 4000);

      // 第一轮：全部选择
      var allAnswers = [];
      for (var c = 0; c < groups.length; c++) {
        var ans = await fillOneChoiceGroup(apiKey, groups[c], c, groups.length);
        allAnswers.push(ans);
        if (c < groups.length - 1) {
          await randomSleep(2000, 4000);
          if (groups[c + 1].options[0]) {
            groups[c + 1].options[0].clickable.scrollIntoView({ block: "center", behavior: "smooth" });
          }
        }
      }

      // 保存 + 检错 + 纠错循环
      for (var attempt = 0; attempt < MAX_RETRIES; attempt++) {
        await randomSleep(2000, 4000);
        var saveBtn = findSaveBtn();
        if (saveBtn) {
          saveBtn.scrollIntoView({ block: "center", behavior: "smooth" });
          await randomSleep(800, 1500);
          saveBtn.click();
          log("已保存（第" + (attempt + 1) + "轮）", "ok");
        } else { log("请手动点击保存", "warn"); break; }

        log("等待结果反馈...");
        await waitForResult(RETRY_WAIT_MS);
        await randomSleep(1000, 2000);

        // 检测并修复所有错误
        var anyFixed = false;
        for (var g2 = 0; g2 < groups.length; g2++) {
          var errResult = detectChoiceErrors(groups[g2]);
          if (errResult.hasErrors) {
            var prevAnsStr = allAnswers[g2] ? allAnswers[g2].letters.join('') : '?';
            var retryResult = await retryOneChoiceGroup(apiKey, groups[g2], prevAnsStr, g2, groups.length);
            if (retryResult) { allAnswers[g2] = retryResult; anyFixed = true; }
            await randomSleep(800, 1500);
          }
        }
        if (!anyFixed) { log("全部正确！", "ok"); break; }
      }

      // 最终保存
      await randomSleep(1000, 2000);
      var finalSaveBtn = findSaveBtn();
      if (finalSaveBtn) {
        finalSaveBtn.scrollIntoView({ block: "center", behavior: "smooth" });
        await randomSleep(800, 1500);
        finalSaveBtn.click();
        log("已最终保存", "ok");
      }
    }
    log("===== 完成 =====", "ok");
  }

  async function fillCurrentChoice(apiKey) {
    log("===== 选择/判断 · 只填当前 =====");
    var groups = findChoiceGroups();
    if (groups.length === 0) { log("未找到题目", "err"); return; }

    var best = 0, bestScore = -1;
    for (var i = 0; i < groups.length; i++) {
      var opt = groups[i].options[0]; if (!opt) continue;
      var rect = opt.clickable.getBoundingClientRect();
      if (rect.top < window.innerHeight && rect.bottom > 0) {
        var v = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
        if (v > bestScore) { bestScore = v; best = i; }
      }
    }

    var lastAnswer = await fillOneChoiceGroup(apiKey, groups[best], best, groups.length);

    // 保存 + 检错 + 纠错
    for (var attempt = 0; attempt < MAX_RETRIES; attempt++) {
      var saveBtn = findSaveBtn();
      if (saveBtn) { saveBtn.click(); log("已保存（第" + (attempt + 1) + "轮）", "ok"); }
      else { break; }

      log("等待结果反馈...");
      await waitForResult(RETRY_WAIT_MS);
      await randomSleep(1000, 2000);

      var errResult = detectChoiceErrors(groups[best]);
      if (!errResult.hasErrors) { log("本题已正确！", "ok"); break; }

      var prevAnsStr = lastAnswer ? lastAnswer.letters.join('') : '?';
      log("检测到错误，纠错第" + (attempt + 1) + "次...", "warn");
      lastAnswer = await retryOneChoiceGroup(apiKey, groups[best], prevAnsStr, best, groups.length);
    }

    var finalSaveBtn = findSaveBtn();
    if (finalSaveBtn) { finalSaveBtn.click(); log("已自动保存", "ok"); }
    log("===== 完成 =====", "ok");
  }

  // ==================== 调试 ====================
  function runDebug() {
    log("===== 调试 =====");
    var pt = detectPageType();
    var typeNames = { fib: '填空题', programming: '编程题', choice: '选择题(单选/判断)', choice_multi: '选择题(多选)', unknown: '未知' };
    log("页面类型: " + (typeNames[pt] || '未知'));
    log("纠错重试次数: " + MAX_RETRIES);

    if (pt === 'fib') {
      var groups = findFIBGroups();
      log("题目组: " + groups.length);
      var ti = 0, tb = 0;
      for (var i = 0; i < groups.length; i++) {
        ti += groups[i].inputs.length; tb += groups[i].blankCount;
        var st = groups[i].inputs.length === groups[i].blankCount ? "ok" : "warn";
        log("  " + groups[i].title + " [" + (groups[i].hasCM ? "CM6" : "HTML") + "]: in=" + groups[i].inputs.length + " blk=" + groups[i].blankCount, st);
      }
      log("总计: " + ti + "输入框 " + tb + "空位", ti === tb ? "ok" : "warn");
      log(findSaveBtn() ? "[OK] 保存按钮" : "[FAIL] 保存按钮", findSaveBtn() ? "ok" : "");
    } else if (pt === 'programming') {
      var ed = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
      log(ed ? "[OK] 编辑器" : "[FAIL] 编辑器", ed ? "ok" : "err");
      log("[OK] CM6: " + (findCM6View() ? "有" : "无"));
      var q = getProgQuestion();
      log(q ? "[OK] 题目(" + q.length + "字)" : "[FAIL] 题目", q ? "ok" : "err");
      log(getLang() || "?", "ok");
      log(findProgSubmitBtn() ? "[OK] 提交按钮" : "[FAIL] 提交按钮", findProgSubmitBtn() ? "ok" : "err");
      log(findProgNextBtn() ? "[OK] 下一题按钮" : "[FAIL] 下一题按钮", findProgNextBtn() ? "ok" : "err");
    } else if (pt === 'choice' || pt === 'choice_multi') {
      var cGroups = findChoiceGroups();
      log("题目组: " + cGroups.length);
      for (var ci = 0; ci < cGroups.length; ci++) {
        var g = cGroups[ci];
        var tn = g.type === 'judge' ? '判断题' : g.type === 'multi' ? '多选题' : '单选题';
        log("  [" + tn + "] " + (g.title || '题' + (ci + 1)) + " | " + g.options.length + "个选项 | " + g.options.map(function(o) { return o.letter; }).join(""), "ok");
        log("    问题: " + (g.question || '(未提取到)').substring(0, 60));
        for (var oi = 0; oi < g.options.length; oi++) {
          log("    " + g.options[oi].letter + ": " + g.options[oi].text.substring(0, 50));
        }
      }
      log(findSaveBtn() ? "[OK] 保存按钮" : "(保存按钮)", findSaveBtn() ? "ok" : "");
      log(findProgNextBtn() ? "[OK] 下一题按钮" : "(下一题按钮)", findProgNextBtn() ? "ok" : "");
      log(findProgSubmitBtn() ? "[OK] 提交按钮" : "(提交按钮)", findProgSubmitBtn() ? "ok" : "");
    }

    var cfg = loadCfg();
    if (cfg.api_key) {
      log("测试 API...");
      deepseekAPI(cfg.api_key, "test", "回复OK").then(function (r) {
        log(r ? "[OK] API正常" : "[FAIL] API异常", r ? "ok" : "err");
      });
    } else { log("未设置 API Key", "err"); }
  }

  // ==================== 初始化 ====================
  createPanel();

  var cfg = loadCfg();
  var initPt = detectPageType();
  var ptNames = { fib: '填空题', programming: '编程题', choice: '选择/判断题', choice_multi: '多选题' };

  if (cfg.api_key) {
    log("v12 已就绪（纠错:" + MAX_RETRIES + "轮） | " + (ptNames[initPt] || '?'), "ok");
    if (initPt === 'fib') {
      var g = findFIBGroups();
      var t = 0; for (var i = 0; i < g.length; i++) t += g[i].inputs.length;
      log(g.length + " 题 " + t + " 空", "ok");
    } else if (initPt === 'choice' || initPt === 'choice_multi') {
      var cg = findChoiceGroups();
      var st = 0, mt = 0, jt = 0;
      for (var i = 0; i < cg.length; i++) {
        if (cg[i].type === 'judge') jt++;
        else if (cg[i].type === 'multi') mt++;
        else st++;
      }
      log(cg.length + " 题（单选:" + st + " 多选:" + mt + " 判断:" + jt + "）", "ok");
    }
  } else {
    log("输入 API Key → 保存密钥", "");
  }

  if (initPt === 'programming') {
    document.getElementById("__pintia_title").textContent = "Pintia v12 | 编程题模式";
    var saveBtnEl = document.getElementById("__pintia_btnsave");
    if (saveBtnEl) saveBtnEl.style.display = "none";
  } else if (initPt === 'choice' || initPt === 'choice_multi') {
    document.getElementById("__pintia_title").textContent = "Pintia v12 | 选择/判断模式";
  }
})();
