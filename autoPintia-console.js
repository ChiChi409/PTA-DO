// ============================================================
//  Pintia 自动答题 - 浏览器控制台脚本 v7
//  使用方法：打开 Pintia 题目页面 → F12 → 控制台 → 粘贴运行
// ============================================================

(function () {
  "use strict";

  var sleep = function (ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  };

  // 随机延迟，模拟人类操作节奏
  var randomSleep = function (minMs, maxMs) {
    var delay = Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
    return sleep(delay);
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

  // ==================== 构建 UI 面板 ====================
  function createPanel() {
    if (document.getElementById("__pintia_panel")) return;

    // Style
    var style = document.createElement("style");
    style.textContent = [
      "#__pintia_panel { position:fixed; top:10px; right:10px; z-index:99999; background:#1e1e2e; color:#cdd6f4; border-radius:10px; padding:14px 16px; font-size:13px; box-shadow:0 4px 20px rgba(0,0,0,.4); min-width:260px; font-family:system-ui,sans-serif; }",
      "#__pintia_panel input { width:100%; padding:6px 8px; margin:4px 0 8px; border:1px solid #45475a; border-radius:5px; background:#313244; color:#cdd6f4; font-size:12px; box-sizing:border-box; }",
      "#__pintia_panel button { padding:6px 12px; margin:3px 4px 3px 0; border:none; border-radius:5px; cursor:pointer; font-size:12px; font-weight:600; }",
      "#__pintia_panel .btn-go  { background:#a6e3a1; color:#1e1e2e; }",
      "#__pintia_panel .btn-set { background:#89b4fa; color:#1e1e2e; }",
      "#__pintia_panel .btn-debug { background:#f9e2af; color:#1e1e2e; }",
      "#__pintia_panel .btn-hide { background:#6c7086; color:#cdd6f4; }",
      "#__pintia_panel .log { margin-top:8px; font-size:11px; color:#a6adc8; max-height:150px; overflow-y:auto; }",
      "#__pintia_panel .log .err { color:#f38ba8; }",
      "#__pintia_panel .log .ok { color:#a6e3a1; }",
    ].join("\n");
    document.head.appendChild(style);

    // Panel
    var panel = document.createElement("div");
    panel.id = "__pintia_panel";

    var title = document.createElement("div");
    var titleB = document.createElement("b");
    titleB.textContent = "Pintia 自动答题 v7";
    title.appendChild(titleB);
    panel.appendChild(title);

    // Input
    var input = document.createElement("input");
    input.id = "__pintia_key";
    input.type = "password";
    input.placeholder = "DeepSeek API Key (sk-...)";
    panel.appendChild(input);

    // Buttons container
    var btnDiv = document.createElement("div");

    var btnStart = document.createElement("button");
    btnStart.className = "btn-go";
    btnStart.textContent = "开始答题";
    btnStart.onclick = function () {
      var key = document.getElementById("__pintia_key").value.trim();
      if (!key) { log("请先设置 API Key", "err"); return; }
      saveCfg({ api_key: key });
      autoAnswer(key);
    };
    btnDiv.appendChild(btnStart);

    var btnSave = document.createElement("button");
    btnSave.className = "btn-set";
    btnSave.textContent = "保存密钥";
    btnSave.onclick = function () {
      var key = document.getElementById("__pintia_key").value.trim();
      if (!key) { log("请输入 API Key", "err"); return; }
      saveCfg({ api_key: key });
      log("API Key 已保存", "ok");
    };
    btnDiv.appendChild(btnSave);

    var btnDebug = document.createElement("button");
    btnDebug.className = "btn-debug";
    btnDebug.textContent = "调试检测";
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

    // Log area
    logEl = document.createElement("div");
    logEl.className = "log";
    logEl.id = "__pintia_log";
    panel.appendChild(logEl);

    document.body.appendChild(panel);

    // Load saved key
    var cfg = loadCfg();
    if (cfg.api_key) {
      document.getElementById("__pintia_key").value = cfg.api_key;
    }
  }

  // ==================== 调试检测 ====================
  function runDebug() {
    log("===== 调试检测 =====");

    // 1. 代码编辑器
    var ed = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    log(ed ? "[OK] 编辑器: 找到" : "[FAIL] 编辑器: 未找到", ed ? "ok" : "err");
    var cmView = findCM6View();
    log(cmView ? "[OK] CM6实例: 找到" : "[WARN] CM6实例: 未找到", cmView ? "ok" : "");

    // 2. 题目 - 详细展示每种策略的结果
    var q = getQuestion();
    if (q) {
      log("[OK] 题目(" + q.length + "字): " + q.substring(0, 80) + "...", "ok");
    } else {
      log("[FAIL] 题目: 所有策略均未找到！", "err");
      // 输出页面结构信息帮助排查
      log("--- 页面诊断 ---");
      var codeArea = document.querySelector('[data-e2e="code-editor-input"]');
      if (codeArea) {
        log("代码编辑器定位成功，向上查找题目容器...");
        var p = codeArea.parentElement;
        for (var d = 0; d < 6 && p; d++) {
          var tag = p.tagName.toLowerCase();
          var cls = (p.className && typeof p.className === 'string') ? p.className.substring(0, 60) : '';
          var txtLen = (p.textContent || '').length;
          log("  层级" + d + ": <" + tag + "> class='" + cls + "' 文本长度:" + txtLen);
          p = p.parentElement;
        }
      } else {
        log("连代码编辑器都没找到！请确认在题目作答页面");
      }
    }

    // 3. 语言
    var l = getLang();
    log(l ? "[OK] 语言: " + l : "[WARN] 语言: 未识别", l ? "ok" : "");

    // 4. 按钮
    var sub = findSubmitBtn();
    log(sub ? "[OK] 提交按钮: 找到" : "[FAIL] 提交按钮: 未找到", sub ? "ok" : "err");
    var nxt = findNextBtn();
    log(nxt ? "[OK] 下一题按钮: 找到" : "[FAIL] 下一题按钮: 未找到", nxt ? "ok" : "err");

    // 5. API
    var cfg = loadCfg();
    if (cfg.api_key) {
      log("测试 API 连接...");
      getAnswer(cfg.api_key, "用C语言作答：输出Hello World").then(function (code) {
        log(code ? "[OK] API正常 (返回" + code.length + "字符)" : "[FAIL] API失败 (CORS或Key问题)", code ? "ok" : "err");
        if (code && ed) {
          log("测试填入编辑器...");
          fillEditor("// test fill").then(function (ok) {
            log(ok ? "[OK] 编辑器填充: 成功" : "[FAIL] 编辑器填充: 失败", ok ? "ok" : "err");
          });
        }
      });
    } else {
      log("未设置 API Key，跳过 API 测试", "err");
    }
  }

  // ==================== 页面元素读取 ====================
  function getLang() {
    var badges = document.querySelectorAll(".tag, .badge, .ant-tag, .el-tag, .chip, [class*='lang']");
    for (var i = 0; i < badges.length; i++) {
      var t = badges[i].textContent.trim();
      if (/^(C|C\+\+|Python|Java|JavaScript|Go|Rust|PHP|Ruby|TypeScript|Kotlin|Swift|R|MATLAB|SQL|Bash|C#)$/i.test(t)) return t;
    }
    var ele = xpath('/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[2]/div/div[1]/div[1]/div[1]/div/div[1]/div/div/div/div');
    if (ele) return ele.textContent.trim();
    var editor = document.querySelector('[data-e2e="code-editor-input"]');
    if (editor) {
      var parent = editor.closest('[class*="code"]') || editor.closest('.ant-card') || editor.closest('[class*="panel"]');
      if (parent) {
        var tags = parent.querySelectorAll("span, div");
        for (var j = 0; j < tags.length; j++) {
          if (/^(C|C\+\+|Python|Java|JavaScript|Go|Rust)$/i.test(tags[j].textContent.trim())) return tags[j].textContent.trim();
        }
      }
    }
    return "";
  }

  function getQuestion() {
    // 策略1: 原版 XPath
    var ele = xpath('/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[1]/div/div/div');
    if (ele && ele.textContent.trim().length > 20) return ele.textContent.trim();

    // 策略2: 从编辑器位置反向找题目区域（最可靠）
    var codeArea = document.querySelector('[data-e2e="code-editor-input"]');
    if (codeArea) {
      // 往上找包含题目描述的父容器
      var parent = codeArea.parentElement;
      var depth = 0;
      while (parent && depth < 15) {
        // 找同层/父层中包含题目标志性文字的 div
        var candidates = parent.querySelectorAll('div, section, article');
        for (var c = 0; c < candidates.length; c++) {
          var txt = candidates[c].textContent || "";
          // PTA 题目标志：包含"输入"、"输出"、"样例"等关键词，且文本够长
          if (txt.length > 80 && txt.length < 10000) {
            var keywords = ["输入格式", "输出格式", "输入样例", "输出样例", "输入:", "输出:", "输入：", "输出："];
            for (var k = 0; k < keywords.length; k++) {
              if (txt.indexOf(keywords[k]) >= 0) {
                return txt.trim();
              }
            }
          }
        }
        parent = parent.parentElement;
        depth++;
      }
    }

    // 策略3: 全局搜索题目标志性关键词
    var allDivs = document.querySelectorAll('div, section');
    var best = "";
    for (var d = 0; d < allDivs.length; d++) {
      var txt = allDivs[d].textContent || "";
      // 找包含多个题目标志词的长文本
      var score = 0;
      if (txt.indexOf("输入") >= 0) score++;
      if (txt.indexOf("输出") >= 0) score++;
      if (txt.indexOf("样例") >= 0) score++;
      if (txt.length > 80 && txt.length < 8000 && score >= 2) {
        if (txt.length > best.length) best = txt;
      }
    }
    if (best) return best.trim();

    // 策略4: 类名匹配降级
    var descAreas = document.querySelectorAll('[class*="question"], [class*="description"], [class*="problem"], [class*="content"], [class*="topic"], [class*="detail"]');
    var fallback = "";
    for (var i = 0; i < descAreas.length; i++) {
      var t = descAreas[i].textContent.trim();
      if (t.length > fallback.length && t.length > 50 && t.length < 8000) fallback = t;
    }
    return fallback;
  }

  function getOldCode() {
    var editor = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    return editor ? editor.textContent.trim() : "";
  }

  function getTotal() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var node;
    while ((node = walker.nextNode())) {
      var m = node.textContent.match(/共(\d+)项/);
      if (m) return parseInt(m[1]);
    }
    var ele = xpath('//*[@id="exam-app"]/div[1]/div[1]/div/div/div[2]/div/div[3]/div/div');
    if (ele) {
      var m2 = ele.textContent.match(/共(\d+)项/);
      if (m2) return parseInt(m2[1]);
    }
    return 1;
  }

  // ==================== CM6 内部视图查找 ====================
  function findCM6View() {
    var cmEditor = document.querySelector('[data-e2e="code-editor-input"] .cm-editor');
    if (!cmEditor) return null;

    // 方法1: React fiber 遍历（Pintia 大概率用 React）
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
            // 检查 fiber.stateNode 是否包含 view 属性
            if (fiber.stateNode && typeof fiber.stateNode === 'object') {
              try {
                if (fiber.stateNode.view && fiber.stateNode.view.constructor && fiber.stateNode.view.constructor.name === 'EditorView') {
                  return fiber.stateNode.view;
                }
              } catch (e) {}
            }
            // 检查 memoizedState 链（hooks）
            if (fiber.memoizedState) {
              var hook = fiber.memoizedState;
              var hd = 0;
              while (hook && hd < 30) {
                if (hook.memoizedState && typeof hook.memoizedState === 'object' && hook.memoizedState.current !== undefined) {
                  var ref = hook.memoizedState.current;
                  if (ref && ref.constructor && ref.constructor.name === 'EditorView') {
                    return ref;
                  }
                }
                hook = hook.next;
                hd++;
              }
            }
            // 检查 pendingProps
            if (fiber.pendingProps) {
              try {
                if (fiber.pendingProps.view && fiber.pendingProps.view.constructor && fiber.pendingProps.view.constructor.name === 'EditorView') {
                  return fiber.pendingProps.view;
                }
              } catch (e) {}
            }
            fiber = fiber.return;
            fd++;
          }
        }
      }
      el = el.parentElement;
      depth++;
    }

    // 方法2: 通过 CM6 内部 contentDOM 反向查找
    var content = cmEditor.querySelector('.cm-content');
    if (content) {
      // CM6 contentDOM 的 parent 是 cm-scroller
      // 尝试从 cm-editor 的原型链找
      try {
        var allKeys = Object.getOwnPropertyNames(cmEditor);
        // 有些框架会在 DOM 元素上直接挂载 editor 实例
        for (var j = 0; j < allKeys.length; j++) {
          if (allKeys[j] !== 'className' && allKeys[j] !== 'style') {
            try {
              var val = cmEditor[allKeys[j]];
              if (val && val.constructor && val.constructor.name === 'EditorView') {
                return val;
              }
            } catch (e) {}
          }
        }
      } catch (e) {}
    }

    return null;
  }

  // ==================== 编辑器填充 ====================
  async function fillEditor(code) {
    var editor = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    if (!editor) { log("未找到编辑器", "err"); return false; }

    // 预处理：去掉 AI 可能返回的代码块标记
    var cleanCode = code;
    cleanCode = cleanCode.replace(/^```[\w]*\s*\n?/m, "");
    cleanCode = cleanCode.replace(/\n?```\s*$/m, "");

    // ★ 方法1: 直接操作 CM6 EditorView（最可靠，绕过一切限制）
    var view = findCM6View();
    if (view) {
      log("找到 CM6 实例，直接写入");
      try {
        view.dispatch({
          changes: {
            from: 0,
            to: view.state.doc.length,
            insert: cleanCode
          }
        });
        await randomSleep(300, 500);
        // 验证
        if (view.state.doc.toString() === cleanCode) {
          log("CM6 写入成功 (" + view.state.doc.length + " 字符)");
          return true;
        }
        // CM6 写入被拒绝，回退
        log("CM6 dispatch 未生效，回退到逐字符输入");
      } catch (e) {
        log("CM6 dispatch 异常: " + e.message, "err");
      }
    } else {
      log("未找到 CM6 实例，使用降级方案");
    }

    // ★ 方法2: 逐字符 execCommand insertText（模拟打字，防粘贴检测）
    log("逐字符输入 (" + cleanCode.length + " 字符)...");

    // 先清空
    editor.focus();
    await randomSleep(200, 400);
    document.execCommand("selectAll", false, null);
    await sleep(80);
    document.execCommand("delete", false, null);
    await sleep(100);

    // 逐字符输入，加大延迟防止丢字
    var failed = false;
    for (var i = 0; i < cleanCode.length; i++) {
      var ch = cleanCode[i];
      if (ch === "\r") continue;

      editor.focus();
      document.execCommand("insertText", false, ch);

      // 换行后多等一会
      if (ch === "\n") {
        await sleep(80 + Math.random() * 100);
      } else {
        await sleep(40 + Math.random() * 60);
      }
    }

    await randomSleep(400, 600);

    var inserted = editor.textContent;
    // 验证完整性（允许小误差）
    if (inserted.replace(/\s+/g, "") === cleanCode.replace(/\s+/g, "")) {
      log("逐字符输入完成，内容完整 (" + inserted.trim().length + " 字符)");
      return true;
    }

    // 不完整——找出丢失部分并补输
    log("内容不完整 (编辑器:" + inserted.length + " 预期:" + cleanCode.length + ")，尝试补输...", "err");

    // 重新清空并逐行输入（更可靠）
    editor.focus();
    document.execCommand("selectAll", false, null);
    await sleep(80);
    document.execCommand("delete", false, null);
    await sleep(100);

    var lines = cleanCode.split("\n");
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      for (var ci = 0; ci < line.length; ci++) {
        document.execCommand("insertText", false, line[ci]);
        await sleep(60 + Math.random() * 80);
      }
      // 除最后一行外都加换行
      if (li < lines.length - 1) {
        document.execCommand("insertText", false, "\n");
        await sleep(100 + Math.random() * 120);
      }
    }

    await randomSleep(400, 600);
    inserted = editor.textContent;
    log("补输完成 (" + inserted.trim().length + " 字符)");
    return inserted.trim().length > 0;
  }

  // ==================== API ====================
  async function getAnswer(apiKey, question) {
    if (!question) return null;

    var sysPrompt = [
      "你是一个编程竞赛刷题助手，专门解答PTA/拼题A编程题。你的代码必须能通过所有测试用例。",
      "",
      "核心要求：",
      "1. 正确处理所有边界情况（0、负数、空输入、极大值、特殊字符等）",
      "2. 严格遵循题目要求的输入输出格式，不要输出任何多余文字或换行",
      "3. 对于多组输入，正确处理循环读取直到EOF或N组",
      "4. 输出格式必须与题目样例完全一致（包括空格、换行、标点）",
      "5. 代码简洁直接，不使用不必要的封装，不写注释",
      "6. 保留必要缩进让代码清晰可读",
      "7. 只输出纯代码，不要用```包裹，不要加任何说明文字",
      "8. 如果题目附带了错误代码，说明之前的答案有问题，务必避免重蹈覆辙"
    ].join("\n");

    try {
      var res = await fetch("https://api.deepseek.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": "Bearer " + apiKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "deepseek-chat",
          messages: [
            { role: "system", content: sysPrompt },
            { role: "user", content: question },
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
      if (e.message.indexOf("Failed to fetch") >= 0 || e.message.indexOf("NetworkError") >= 0) {
        log("CORS 被拦截！DeepSeek API 不支持浏览器直接调用", "err");
      } else {
        log("API异常: " + e.message, "err");
      }
      return null;
    }
  }

  // ==================== 按钮操作 ====================
  function findSubmitBtn() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("提交本题作答") >= 0) return btns[i];
    }
    return null;
  }

  function findNextBtn() {
    var btn = xpath('/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[2]/div[2]/div[2]/button[2]');
    if (btn) return btn;
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      var t = btns[i].textContent;
      if (t.indexOf("下一题") >= 0 || t === ">" || t.indexOf("▶") >= 0) return btns[i];
    }
    return null;
  }

  async function handlePopup() {
    await randomSleep(800, 1500);
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("确定") >= 0) { btns[i].click(); await randomSleep(500, 1000); return; }
    }
  }

  async function clickSubmit() {
    var btn = findSubmitBtn();
    if (btn) {
      btn.scrollIntoView({ block: "center" });
      await randomSleep(500, 1000);
      btn.click();
      log("已点击提交", "ok");
    } else {
      log("未找到提交按钮", "err");
    }
  }

  async function clickNext() {
    await handlePopup();
    await randomSleep(800, 1500);
    var btn = findNextBtn();
    if (btn) {
      btn.scrollIntoView({ block: "center" });
      await randomSleep(400, 800);
      btn.click();
      await handlePopup();
    }
  }

  // ★ 等待题目内容变化（解决每题答案相同的问题）
  async function waitForQuestionChange(prevText, maxWaitMs) {
    var waited = 0;
    var interval = 500;
    while (waited < maxWaitMs) {
      await sleep(interval);
      waited += interval;
      var current = getQuestion();
      if (current && current !== prevText) {
        log("检测到题目已更新");
        return current;
      }
      // 每 2 秒输出一次等待状态
      if (waited % 2000 === 0) {
        log("等待题目加载... (" + (waited / 1000) + "s)");
      }
    }
    log("等待超时，题目可能未切换", "err");
    return null;
  }

  // ==================== 主逻辑 ====================
  async function autoAnswer(apiKey) {
    log("===== 开始自动答题 =====");

    var total = getTotal();
    log("共 " + total + " 题");

    var prevQuestion = "";

    // 初始等待，模拟刚打开页面开始阅读
    await randomSleep(2000, 4000);

    for (var i = 1; i <= total; i++) {
      log("--- 第 " + i + "/" + total + " 题 ---");

      // 非首题：等待题目切换完成
      if (i > 1) {
        var newQ = await waitForQuestionChange(prevQuestion, 15000);
        if (!newQ) {
          log("题目未切换，尝试继续...");
        }
        await randomSleep(1000, 2000);
      }

      var lang = getLang();
      var question = getQuestion();
      var oldCode = getOldCode();

      if (!question) {
        log("未读取到题目内容，跳过", "err");
        await clickNext();
        continue;
      }

      // 检查是否和上一题相同
      if (question === prevQuestion && i > 1) {
        log("警告：题目与上一题相同！可能未成功切换", "err");
      }
      prevQuestion = question;

      var prompt = "";
      prompt += "编程语言：" + lang + "\n\n";
      prompt += "题目描述：\n" + question;
      if (oldCode) {
        prompt += "\n\n【注意】以下是之前提交但未通过的代码，请分析其错误并写出完全不同的正确解法：\n" + oldCode;
      }
      prompt += "\n\n请直接输出可AC的完整代码。";
      log("题目: " + lang + " [" + question.substring(0, 40) + "...]");

      // 模拟思考时间
      await randomSleep(1000, 2000);
      log("调用 AI...");
      var code = await getAnswer(apiKey, prompt);

      if (!code) {
        log("AI 获取失败，跳过", "err");
        await clickNext();
        continue;
      }
      log("AI 返回 (" + code.length + "字符)", "ok");

      // 填入前等待，模拟阅读AI答案
      await randomSleep(1500, 3000);
      var filled = await fillEditor(code);
      // 填入后等待，模拟检查代码
      await randomSleep(2000, 4000);

      // 验证填入结果
      var editorContent = getOldCode();
      var expectedLen = code.replace(/^```[\w]*\s*\n?/m, "").replace(/\n?```\s*$/m, "").length;
      if (editorContent.length < expectedLen * 0.8) {
        log("填入内容不完整！编辑器:" + editorContent.length + " 预期:" + expectedLen, "err");
      } else {
        log("已填入编辑器 (" + editorContent.length + "字符)", "ok");
      }

      await clickSubmit();
      // 提交后等待，模拟等待批改结果
      await randomSleep(3000, 6000);
      await handlePopup();

      if (i < total) {
        await clickNext();
        log("切换下一题");
        // 切换题目后等待页面渲染
        await randomSleep(2000, 4000);
      }
    }
    log("===== 完毕 =====", "ok");
  }

  // ==================== 初始化 ====================
  createPanel();

  var cfg = loadCfg();
  if (cfg.api_key) {
    log("已加载 API Key，可点击[调试检测]或[开始答题]", "ok");
  } else {
    log("请先输入 DeepSeek API Key 并点击[保存密钥]，然后点[调试检测]", "err");
  }
})();
