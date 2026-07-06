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
    b.textContent = "Pintia 自动答题 v10";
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
    ].join("\n");
    var userPrompt = "";
    if (group.title) userPrompt += "题目：" + group.title + "\n";
    if (group.desc) userPrompt += "描述：" + group.desc + "\n";
    userPrompt += "\n代码（___ 是填空位置）：\n" + group.code;
    return deepseekAPI(apiKey, sysPrompt, userPrompt);
  }

  async function fillOneFIBGroup(apiKey, group, idx, total) {
    var label = (idx + 1) + "/" + total;
    log("--- " + group.title + " (" + label + ") [" + (group.hasCM ? "CM6" : "HTML") + "] ---");
    log("输入框:" + group.inputs.length + " 空位:" + group.blankCount + " 代码:" + group.code.length + "字");

    // ★ 模拟：滚动到题目，停留阅读
    group.inputs[0].scrollIntoView({ block: "center", behavior: "smooth" });
    await randomSleep(1500, 3000);  // 模拟看题

    log("调用 AI...");
    var raw = await callFIB_AI(apiKey, group);
    if (!raw) { log(group.title + ": AI 未返回", "err"); return; }
    var answers = parseAnswers(raw);
    if (answers.length === 0) { log(group.title + ": 未解析出答案", "err"); return; }
    log(group.title + ": AI 返回 " + answers.length + " 个答案", "ok");

    // ★ 模拟：思考后再开始填
    await randomSleep(800, 2000);

    var fillN = Math.min(group.inputs.length, answers.length);
    for (var i = 0; i < fillN; i++) {
      var inp = group.inputs[i];

      // ★ 模拟：滚动到输入框、聚焦、停顿（像人在看空位上下文）
      inp.scrollIntoView({ block: "center", behavior: "smooth" });
      await randomSleep(300, 700);
      inp.focus();
      await randomSleep(200, 500);

      setNativeValue(inp, answers[i]);

      // ★ 模拟：填完后短暂停顿（像在确认）
      await randomSleep(300, 800);

      // 每隔几个空多停一会（模拟思考）
      if ((i + 1) % 3 === 0 && i < fillN - 1) {
        await randomSleep(1000, 2500);
      }
    }

    // ★ 模拟：填完检查一遍
    await randomSleep(800, 2000);

    var empty = 0;
    for (var j = 0; j < group.inputs.length; j++) { if (!group.inputs[j].value.trim()) empty++; }
    if (empty > 0) {
      log(group.title + ": " + empty + " 个空未填入:", "warn");
      for (var k = 0; k < answers.length; k++) { log("  空" + (k + 1) + ": " + answers[k]); }
    } else { log(group.title + ": 全部填入", "ok"); }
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
  //  主逻辑：按页面类型分发
  // ====================================================================

  async function autoAnswer(apiKey) {
    var pageType = detectPageType();
    if (pageType === 'fib') { await autoAnswerFIB(apiKey); }
    else if (pageType === 'programming') { await autoAnswerProg(apiKey); }
    else { log("未识别的页面类型，请确认在PTA填空题或编程题作答页", "err"); }
  }

  async function fillCurrent(apiKey) {
    var pageType = detectPageType();
    if (pageType === 'fib') { await fillCurrentFIB(apiKey); }
    else if (pageType === 'programming') { await fillCurrentProg(apiKey); }
    else { log("未识别的页面类型", "err"); }
  }

  // ----- FIB 主流程 -----
  async function autoAnswerFIB(apiKey) {
    log("===== 填空题 · 一键全填 =====");
    var groups = findFIBGroups();
    if (groups.length === 0) { log("未找到题目", "err"); return; }
    log("共 " + groups.length + " 题");
    var ti = 0, tb = 0;
    for (var i = 0; i < groups.length; i++) { ti += groups[i].inputs.length; tb += groups[i].blankCount; }
    log("总计: " + ti + " 输入框, " + tb + " 空位");

    // ★ 模拟：初始浏览全部题目
    log("浏览题目...");
    groups[0].inputs[0].scrollIntoView({ block: "start", behavior: "smooth" });
    await randomSleep(2500, 4500);

    for (var c = 0; c < groups.length; c++) {
      await fillOneFIBGroup(apiKey, groups[c], c, groups.length);
      if (c < groups.length - 1) {
        // ★ 模拟：切换到下一题（停顿像在翻看）
        await randomSleep(2000, 4000);
        groups[c + 1].inputs[0].scrollIntoView({ block: "center", behavior: "smooth" });
      }
    }

    // ★ 模拟：全部答完检查一下，再滚动到保存按钮
    await randomSleep(2000, 4000);
    var saveBtn = findSaveBtn();
    if (saveBtn) {
      saveBtn.scrollIntoView({ block: "center", behavior: "smooth" });
      await randomSleep(800, 1500);
      saveBtn.click();
      log("已自动保存全部", "ok");
    } else { log("请手动点击保存", "warn"); }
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
    var saveBtn = findSaveBtn();
    if (saveBtn) { saveBtn.click(); log("已自动保存", "ok"); }
    log("===== 完成 =====", "ok");
  }

  // ----- 编程题主流程 -----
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
      log("调用 AI...");
      var code = await callProgAI(apiKey, prompt);

      if (!code) { log("AI 获取失败，跳过", "err"); await progClickNext(); continue; }
      log("AI 返回 (" + code.length + "字符)", "ok");

      await randomSleep(1500, 3000);
      await fillProgEditor(code);
      await randomSleep(2000, 4000);

      var ec = getProgOldCode();
      var el = code.replace(/^```[\w]*\s*\n?/m, "").replace(/\n?```\s*$/m, "").length;
      if (ec.length < el * 0.8) log("填入不完整！", "err");
      else log("已填入 (" + ec.length + "字符)", "ok");

      await progClickSubmit();
      await randomSleep(3000, 6000);
      await progHandlePopup();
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
    await randomSleep(1000, 2000);
    log("调用 AI...");
    var code = await callProgAI(apiKey, prompt);
    if (!code) { log("AI 获取失败", "err"); return; }
    log("AI 返回 (" + code.length + "字符)", "ok");

    await randomSleep(1500, 3000);
    await fillProgEditor(code);
    await randomSleep(2000, 4000);
    await progClickSubmit();
    log("===== 完成 =====", "ok");
  }

  // ==================== 调试 ====================
  function runDebug() {
    log("===== 调试 =====");
    var pt = detectPageType();
    log("页面类型: " + (pt === 'fib' ? '填空题' : pt === 'programming' ? '编程题' : '未知'));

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
  if (cfg.api_key) {
    var pt = detectPageType();
    var ptLabel = pt === 'fib' ? '填空题' : pt === 'programming' ? '编程题' : '?';
    log("v10 已就绪 | " + ptLabel, "ok");
    if (pt === 'fib') {
      var g = findFIBGroups();
      var t = 0; for (var i = 0; i < g.length; i++) t += g[i].inputs.length;
      log(g.length + " 题 " + t + " 空", "ok");
    }
  } else {
    log("输入 API Key → 保存密钥", "");
  }

  // 根据页面类型调整按钮文字
  var pt = detectPageType();
  if (pt === 'programming') {
    document.getElementById("__pintia_title").textContent = "Pintia v10 | 编程题模式";
    var saveBtn = document.getElementById("__pintia_btnsave");
    if (saveBtn) saveBtn.style.display = "none";
  }
})();
