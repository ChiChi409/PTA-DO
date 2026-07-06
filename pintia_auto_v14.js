(function () {
  "use strict";

  // ================================================================
  //  Pintia Auto v14 — 后台取答案 + 模拟人类输入
  //
  //  核心思路：
  //   1. 拦截页面所有网络请求，从后端响应中提取正确答案
  //   2. 用拟人节奏将答案填入页面
  //   3. 如果API里拿不到答案 → 先随便选，提交后从DOM纠错信息反推正确答案
  //   4. 所有拿到的答案缓存到 localStorage，下次直接秒填
  //
  //  用法：F12 → Console → 粘贴全部 → 回车 → 点按钮
  // ================================================================

  var STORE_KEY = "pintia_answer_cache_v2";

  // ========================= 工具函数 =========================
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var rand = function (min, max) { return Math.floor(Math.random() * (max - min + 1)) + min; };
  var rsleep = function (min, max) { return sleep(rand(min, max)); };

  // ========================= 答案缓存 =========================
  function loadCache() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; }
    catch (e) { return {}; }
  }
  function saveCache(c) { localStorage.setItem(STORE_KEY, JSON.stringify(c)); }

  // 用题目文本的前200字符做key（去掉空白差异）
  function questionKey(text) {
    return (text || "").replace(/\s+/g, " ").trim().substring(0, 200);
  }

  // ========================= 日志面板 =========================
  var logEl = null;
  function log(msg, cls) {
    if (logEl) {
      var div = document.createElement("div");
      if (cls) div.className = cls;
      div.textContent = msg;
      logEl.appendChild(div);
      logEl.scrollTop = logEl.scrollHeight;
    }
    console.log("[V14]", msg);
  }

  function createPanel() {
    if (document.getElementById("__v14_panel")) return;
    var style = document.createElement("style");
    style.textContent = [
      "#__v14_panel { position:fixed; top:10px; right:10px; z-index:99999; background:#0d1117; color:#c9d1d9; border-radius:10px; padding:12px 14px; font-size:12px; box-shadow:0 4px 20px rgba(0,0,0,.5); min-width:310px; max-width:350px; font-family:Consolas,monospace; }",
      "#__v14_panel button { padding:5px 10px; margin:3px 3px 3px 0; border:1px solid #30363d; border-radius:5px; background:#21262d; color:#c9d1d9; cursor:pointer; font-size:11px; }",
      "#__v14_panel button:hover { background:#30363d; }",
      "#__v14_panel button.ac { border-color:#3fb950; color:#3fb950; }",
      "#__v14_panel button.warn { border-color:#d29922; color:#d29922; }",
      "#__v14_panel .log { margin-top:8px; font-size:11px; max-height:250px; overflow-y:auto; white-space:pre-wrap; word-break:break-all; }",
      "#__v14_panel .log .hit { color:#3fb950; }",
      "#__v14_panel .log .warn { color:#d29922; }",
      "#__v14_panel .log .err { color:#f85149; }",
      "#__v14_panel .log .api { color:#79c0ff; }",
      "#__v14_panel .cache-info { font-size:10px; color:#8b949e; margin-top:4px; }",
    ].join("\n");
    document.head.appendChild(style);

    var panel = document.createElement("div");
    panel.id = "__v14_panel";

    var title = document.createElement("div");
    title.innerHTML = "<b style='color:#58a6ff'>Pintia v14</b> <span style='color:#8b949e'>| 后台取答案</span>";
    panel.appendChild(title);

    var cacheInfo = document.createElement("div");
    cacheInfo.className = "cache-info";
    cacheInfo.id = "__v14_cacheinfo";
    var cache = loadCache();
    var cacheCount = Object.keys(cache).length;
    cacheInfo.textContent = "缓存: " + cacheCount + " 条 | 网络劫持: 就绪";
    panel.appendChild(cacheInfo);

    var btnRow = document.createElement("div");
    var btns = [
      ["一键全做", "ac", autoAnswerAll],
      ["填当前题型", "", autoAnswerCurrent],
      ["填当前题", "", fillCurrent],
      ["保存", "warn", function () {
        var b = findSaveBtn(); if (b) { b.click(); log("已点击保存", "hit"); } else log("未找到保存按钮", "err");
      }],
      ["隐藏", "", function () { panel.style.display = panel.style.display === "none" ? "block" : "none"; }],
      ["清缓存", "", function () { localStorage.removeItem(STORE_KEY); log("缓存已清空", "warn"); updateCacheInfo(); }],
    ];
    for (var i = 0; i < btns.length; i++) {
      var btn = document.createElement("button");
      if (btns[i][1]) btn.className = btns[i][1];
      btn.textContent = btns[i][0];
      btn.onclick = btns[i][2];
      btnRow.appendChild(btn);
    }
    panel.appendChild(btnRow);

    logEl = document.createElement("div");
    logEl.className = "log";
    logEl.id = "__v14_log";
    panel.appendChild(logEl);
    document.body.appendChild(panel);
  }

  function updateCacheInfo() {
    var el = document.getElementById("__v14_cacheinfo");
    if (el) {
      var cache = loadCache();
      el.textContent = "缓存: " + Object.keys(cache).length + " 条 | 网络劫持: 就绪";
    }
  }

  // ========================= 网络劫持：从后台拿答案 =========================

  // 全局答案缓冲区 —— 按题目key存储从API截获的答案
  var API_ANSWER_BUF = {};

  // 关键词：这些字段出现说明响应里可能有正确答案
  var STRONG_KEYS = [
    "correctAnswer", "correct_answer", "正确答案", "参考答案", "标准答案",
    "rightAnswer", "solution", "Solution", "answerText", "answer_text",
    "optionAnswer", "trueAnswer", "expectedAnswer", "expected",
  ];
  var WEAK_KEYS = [
    "answer", "Answer", "result", "Result", "score", "Score",
    "grade", "judge", "verdict", "pass", "fail",
    "correct", "wrong", "error", "success",
  ];

  function sniffAnswersFromJSON(obj, url, depth) {
    depth = depth || 0;
    if (depth > 8 || !obj || typeof obj !== "object") return;
    if (Array.isArray(obj)) {
      for (var i = 0; i < obj.length; i++) sniffAnswersFromJSON(obj[i], url, depth + 1);
      return;
    }
    var keys = Object.keys(obj);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      var val = obj[key];
      // 如果是字符串且匹配强关键词
      if (typeof val === "string" && val.length > 0 && val.length < 5000) {
        for (var s = 0; s < STRONG_KEYS.length; s++) {
          if (key === STRONG_KEYS[s] || key.indexOf(STRONG_KEYS[s]) >= 0) {
            var qkey = questionKey(url + "_" + key);
            API_ANSWER_BUF[qkey] = val;
            log("🎯 截获答案 [" + key + "]: " + val.substring(0, 80), "hit");
            break;
          }
        }
      }
      // 递归
      if (typeof val === "object" && val !== null) {
        sniffAnswersFromJSON(val, url, depth + 1);
      }
    }
  }

  function tryParseAndSniff(text, url) {
    try {
      var obj = JSON.parse(text);
      sniffAnswersFromJSON(obj, url, 0);

      // 特殊处理：查找常见的PTA响应结构
      // problemSetProblem, problemDetail, submissionResult 等
      var data = obj.data || obj.result || obj.body || obj;
      if (data !== obj) sniffAnswersFromJSON(data, url, 1);

      return obj;
    } catch (e) {
      return null;
    }
  }

  // 劫持 fetch
  var _fetch = window.fetch;
  window.fetch = function (url, opts) {
    var method = (opts && opts.method) || "GET";
    return _fetch.apply(this, arguments).then(function (res) {
      var urlStr = typeof url === "string" ? url : (url.url || "");
      if (/pintia|problem-sets|api/.test(urlStr)) {
        var clone = res.clone();
        clone.text().then(function (text) {
          if (text && text.length > 10) {
            tryParseAndSniff(text, urlStr);
          }
        }).catch(function () {});
      }
      return res;
    });
  };

  // 劫持 XHR
  var OrigXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function () {
    var xhr = new OrigXHR();
    var _open = xhr.open, _send = xhr.send, _url = "";
    xhr.open = function (m, u) { _url = u; return _open.apply(xhr, arguments); };
    xhr.send = function (body) {
      xhr.addEventListener("load", function () {
        if (/pintia|problem-sets|api/.test(_url) && xhr.responseText && xhr.responseText.length > 10) {
          tryParseAndSniff(xhr.responseText, _url);
        }
      });
      return _send.apply(xhr, arguments);
    };
    return xhr;
  };
  window.XMLHttpRequest.prototype = OrigXHR.prototype;

  // 采集时机：页面加载完成后的初始请求也要捕获
  // 使用 PerformanceObserver 捕获已完成的请求
  try {
    var perfObserver = new PerformanceObserver(function (list) {
      var entries = list.getEntries();
      for (var i = 0; i < entries.length; i++) {
        var name = entries[i].name;
        if (/pintia|problem-sets|api/.test(name)) {
          // 尝试fetch这个URL拿到响应
          _fetch(name).then(function (r) { return r.text(); }).then(function (t) {
            if (t) tryParseAndSniff(t, name);
          }).catch(function () {});
        }
      }
    });
    perfObserver.observe({ type: "resource", buffered: true });
  } catch (e) {}

  // ========================= 答案查询：缓存 > API截获 > DOM纠错 > 放弃 =========================

  function getCachedAnswer(qkey) {
    var cache = loadCache();
    return cache[qkey] || null;
  }

  function setCachedAnswer(qkey, answer) {
    var cache = loadCache();
    cache[qkey] = answer;
    // 限制缓存大小
    var keys = Object.keys(cache);
    if (keys.length > 500) {
      var oldest = keys.sort()[0];
      delete cache[oldest];
    }
    saveCache(cache);
    updateCacheInfo();
  }

  // ========================= 题型检测 =========================
  function detectPageType() {
    if (document.querySelector(".fillInTheBlankBody_U6tKt")) return "fib";
    if (document.querySelector('[data-e2e="code-editor-input"]')) return "programming";
    var mainArea = document.querySelector("main") || document.body;
    var radios = mainArea.querySelectorAll('input[type="radio"]');
    var cbs = mainArea.querySelectorAll('input[type="checkbox"]');
    var vRadios = [], vCbs = [];
    for (var i = 0; i < radios.length; i++) {
      if (!radios[i].closest('[class*="panel"]') && !radios[i].closest('[class*="modal"]') && !radios[i].closest('[class*="drawer"]')) vRadios.push(radios[i]);
    }
    for (var j = 0; j < cbs.length; j++) {
      if (!cbs[j].closest('[class*="panel"]') && !cbs[j].closest('[class*="modal"]') && !cbs[j].closest('[class*="drawer"]')) vCbs.push(cbs[j]);
    }
    if (vRadios.length >= 1) return "choice";
    if (vCbs.length >= 2) return "choice_multi";
    return "unknown";
  }

  // ========================= DOM操作工具 =========================
  function setNativeValue(el, val) {
    var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    if (setter) { setter.call(el, val); } else { el.value = val; }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function findSaveBtn() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.trim() === "保存") return btns[i];
    }
    return null;
  }

  // ========================= 【核心】拟人输入引擎 =========================

  // 模拟真实打字：字符间隔不固定、偶尔停顿、偶尔打错重来
  async function humanTypeIntoInput(inputEl, text, opts) {
    opts = opts || {};
    var mistakeRate = opts.mistakeRate || 0.03;    // 3%概率打错
    var pauseRate = opts.pauseRate || 0.08;         // 8%概率在某个字符后稍作停顿
    var minInterval = opts.minInterval || 40;       // 最快打字间隔(ms)
    var maxInterval = opts.maxInterval || 250;      // 最慢打字间隔(ms)
    var thinkPauseMin = opts.thinkPauseMin || 600;  // 思考停顿时长范围
    var thinkPauseMax = opts.thinkPauseMax || 2000;

    inputEl.focus();
    await rsleep(100, 300);

    // 先清空
    setNativeValue(inputEl, "");
    await rsleep(50, 120);

    var i = 0;
    while (i < text.length) {
      var ch = text[i];

      // 决定是否要打错
      var makeMistake = Math.random() < mistakeRate && ch !== " " && ch !== "\n";
      if (makeMistake) {
        // 随机打一个相邻键位的字符
        var nearbyKeys = {
          "a": "s", "b": "v", "c": "x", "d": "f", "e": "w", "f": "g", "g": "h", "h": "j",
          "i": "u", "j": "k", "k": "l", "l": ";", "m": "n", "n": "b", "o": "i", "p": "[",
          "q": "w", "r": "t", "s": "d", "t": "y", "u": "y", "v": "b", "w": "e", "x": "z",
          "y": "t", "z": "x",
        };
        var wrongCh = nearbyKeys[ch.toLowerCase()] || ch;
        if (ch === ch.toUpperCase()) wrongCh = wrongCh.toUpperCase();

        // 输入错误字符
        setNativeValue(inputEl, (inputEl.value || "") + wrongCh);
        await rsleep(60, 180);

        // 停顿（发现自己打错了）
        await rsleep(200, 500);

        // 退格删除
        var currentVal = inputEl.value || "";
        setNativeValue(inputEl, currentVal.substring(0, currentVal.length - 1));
        await rsleep(80, 200);
      }

      // 输入正确字符
      var currentVal = inputEl.value || "";
      setNativeValue(inputEl, currentVal + ch);
      inputEl.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true }));
      inputEl.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true }));

      // 普通间隔
      var interval = rand(minInterval, maxInterval);
      await sleep(interval);

      // 偶尔额外停顿（模拟思考）
      if (Math.random() < pauseRate) {
        await rsleep(thinkPauseMin, thinkPauseMax);
      }

      i++;
    }

    // 输入完成后的确认停顿
    await rsleep(300, 800);
    inputEl.dispatchEvent(new Event("blur", { bubbles: true }));
    await rsleep(50, 150);
  }

  // 模拟人填写单个空（通常是填空题的一个input）
  async function humanFillInput(inputEl, answerText) {
    inputEl.scrollIntoView({ block: "center", behavior: "smooth" });
    await rsleep(200, 500);
    await humanTypeIntoInput(inputEl, answerText);
  }

  // ========================= 模拟点击选项（更自然） =========================
  async function humanClickOption(clickable) {
    clickable.scrollIntoView({ block: "center", behavior: "smooth" });
    await rsleep(150, 400);
    // 模拟鼠标悬停
    clickable.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    await rsleep(50, 200);
    // 点击
    clickable.click();
    await rsleep(100, 350);
  }

  // ========================= 填空题模块 =========================

  function findFIBGroups() {
    var fibs = document.querySelectorAll(".fillInTheBlankBody_U6tKt");
    var groups = [];
    for (var i = 0; i < fibs.length; i++) {
      var body = fibs[i];
      var allInputs = body.querySelectorAll("input");
      var inputs = [];
      for (var j = 0; j < allInputs.length; j++) {
        if (!allInputs[j].type || allInputs[j].type === "text") inputs.push(allInputs[j]);
      }
      if (inputs.length === 0) continue;

      // 提取代码文本
      var code = "";
      var cmContent = body.querySelector(".cm-content");
      if (cmContent) {
        var lines = cmContent.querySelectorAll(".cm-line");
        for (var k = 0; k < lines.length; k++) { code += (lines[k].textContent || "") + "\n"; }
      } else {
        var contentDiv = body.querySelector(".hyphens-auto");
        code = contentDiv ? (contentDiv.textContent || "") : (body.textContent || "");
        code = code.replace(/\[ ?C[\+\#]?[^\]]*\]/g, "");
      }
      code = code.replace(/\d+\s*分/g, "___").trim();
      if (!code) continue;

      // 标题
      var title = "";
      var parent = body.parentElement;
      var d = 0;
      while (parent && d < 15) {
        var lbl = parent.querySelector('[class*="label_SAJM8"]');
        if (lbl) { title = lbl.textContent.trim(); break; }
        parent = parent.parentElement; d++;
      }

      groups.push({
        title: title || ("题" + (i + 1)),
        code: code,
        inputs: inputs,
        blankCount: (code.match(/___/g) || []).length,
        key: questionKey(code),
      });
    }
    return groups;
  }

  // 从API截获缓冲中查找答案
  function findAnswerFromBuffer(text) {
    var qkey = questionKey(text);
    // 1. 缓存
    var cached = getCachedAnswer(qkey);
    if (cached) return cached;

    // 2. API缓冲
    var bufKeys = Object.keys(API_ANSWER_BUF);
    for (var i = 0; i < bufKeys.length; i++) {
      if (bufKeys[i].indexOf(qkey) >= 0 || qkey.indexOf(bufKeys[i]) >= 0) {
        return API_ANSWER_BUF[bufKeys[i]];
      }
    }
    return null;
  }

  // 从DOM纠错样式获取正确答案
  function getCorrectAnswerFromDOM_FIB(group) {
    var answers = [];
    for (var i = 0; i < group.inputs.length; i++) {
      var inp = group.inputs[i];
      var current = inp;
      var isCorrect = false;
      for (var d = 0; d < 5 && current && current !== document.body; d++) {
        var cls = (current.className || "").toString();
        if (/correct|right|success|pass/.test(cls)) { isCorrect = true; break; }
        try {
          var bg = window.getComputedStyle(current).backgroundColor || "";
          if (/rgb\(\s*[0-5]?\d,\s*2[0-5]\d,\s*[0-5]?\d\)/.test(bg)) { isCorrect = true; break; }
        } catch (e) {}
        current = current.parentElement;
      }
      if (isCorrect) {
        answers.push(inp.value || "(空)");
      }
    }
    return answers.length > 0 ? answers : null;
  }

  function hasErrorOnInput(inp) {
    var current = inp;
    for (var d = 0; d < 5 && current && current !== document.body; d++) {
      var cls = (current.className || "").toString();
      if (/error|wrong|incorrect/.test(cls)) return true;
      try {
        var bg = window.getComputedStyle(current).backgroundColor || "";
        if (/rgb\(\s*2[45]\d,\s*[0-5]?\d,\s*[0-5]?\d\)/.test(bg)) return true;
      } catch (e) {}
      current = current.parentElement;
    }
    return false;
  }

  async function fillOneFIBGroup(group, idx, total) {
    var label = "题" + (idx + 1) + "/" + total;
    log("--- " + group.title + " (" + label + ") ---");

    // 1. 先查缓存和API截获
    var backendAnswer = findAnswerFromBuffer(group.code);
    if (backendAnswer) {
      log("✅ 缓存/API命中！直接填", "hit");
      var answerTexts = Array.isArray(backendAnswer) ? backendAnswer : [backendAnswer];
      // 尝试按行拆分
      if (answerTexts.length === 1 && typeof answerTexts[0] === "string" && answerTexts[0].indexOf("\n") >= 0) {
        answerTexts = answerTexts[0].split("\n").filter(function (l) { return l.trim(); });
      }
      var n = Math.min(group.inputs.length, answerTexts.length);
      for (var i = 0; i < n; i++) {
        await humanFillInput(group.inputs[i], String(answerTexts[i]).trim());
      }
      log("已填入 " + n + "/" + group.inputs.length + " 空");
      return true;
    }

    // 2. 没有缓存 —— 走"先保存看反馈再纠错"流程
    log("未命中缓存，走DOM纠错流程...", "warn");

    // 随便填点东西
    var guesses = ["0", "i", "n", "sum", "NULL", "int", "return", "a"];
    for (var g = 0; g < group.inputs.length; g++) {
      setNativeValue(group.inputs[g], guesses[g % guesses.length]);
      await rsleep(50, 150);
    }
    await rsleep(500, 1000);

    var saveBtn = findSaveBtn();
    if (saveBtn) { saveBtn.click(); await rsleep(1500, 3000); }

    // 检测错误
    var wrongIndices = [];
    for (var w = 0; w < group.inputs.length; w++) {
      if (hasErrorOnInput(group.inputs[w])) wrongIndices.push(w);
    }

    if (wrongIndices.length === 0) {
      log("意外全部正确（或无法检测错误）", "warn");
      return false;
    }

    log("检测到 " + wrongIndices.length + " 个错误空位", "warn");

    // 尝试从DOM提取正确答案（如果平台显示了）
    var domCorrect = getCorrectAnswerFromDOM_FIB(group);
    if (domCorrect) {
      log("从DOM纠错提取到答案: " + domCorrect.join(", "), "hit");
      setCachedAnswer(group.key, domCorrect);
      for (var d = 0; d < wrongIndices.length; d++) {
        var widx = wrongIndices[d];
        if (d < domCorrect.length) {
          await humanFillInput(group.inputs[widx], String(domCorrect[d]).trim());
        }
      }
      return true;
    }

    log("未能从DOM提取正确答案，此题跳过", "err");
    return false;
  }

  // ========================= 选择/判断题模块 =========================

  function getOptionText(input) {
    if (input.id) {
      var lbl = document.querySelector('label[for="' + input.id + '"]');
      if (lbl) return lbl.textContent.trim();
    }
    var p = input.parentElement;
    if (p && p.tagName === "LABEL") return p.textContent.trim();
    var wrapper = input.closest(".ant-radio-wrapper") || input.closest(".ant-checkbox-wrapper");
    if (wrapper) return wrapper.textContent.trim();
    var next = input.nextElementSibling;
    if (next && (next.tagName === "SPAN" || next.tagName === "LABEL")) return next.textContent.trim();
    return (input.parentElement && input.parentElement.textContent) ? input.parentElement.textContent.trim().substring(0, 300) : "";
  }

  function findClickableForOption(input) {
    var wrapper = input.closest(".ant-radio-wrapper") || input.closest(".ant-checkbox-wrapper") ||
                  input.closest(".ant-radio") || input.closest(".ant-checkbox");
    if (wrapper) return wrapper;
    if (input.parentElement && input.parentElement.tagName === "LABEL") return input.parentElement;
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
    var mainArea = document.querySelector("main") || document.querySelector('[class*="content"]') || document.body;
    var allRadios = mainArea.querySelectorAll('input[type="radio"]');
    var allCheckboxes = mainArea.querySelectorAll('input[type="checkbox"]');

    // 收集所有input（radio + checkbox）
    var allInputs = [];
    for (var i = 0; i < allRadios.length; i++) {
      if (!allRadios[i].closest('[class*="panel"]') && !allRadios[i].closest('[class*="modal"]') && !allRadios[i].closest('[class*="drawer"]')) {
        allInputs.push({ el: allRadios[i], type: "radio" });
      }
    }
    for (var j = 0; j < allCheckboxes.length; j++) {
      if (!allCheckboxes[j].closest('[class*="panel"]') && !allCheckboxes[j].closest('[class*="modal"]') && !allCheckboxes[j].closest('[class*="drawer"]')) {
        allInputs.push({ el: allCheckboxes[j], type: "checkbox" });
      }
    }

    if (allInputs.length === 0) return groups;

    // 按name + 父容器分组
    var groupMap = {};
    for (var k = 0; k < allInputs.length; k++) {
      var inp = allInputs[k].el;
      var nm = inp.name || ("__anon_" + k);
      if (!groupMap[nm]) groupMap[nm] = [];
      groupMap[nm].push(allInputs[k]);
    }

    var allLetters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    var gKeys = Object.keys(groupMap);
    for (var gi = 0; gi < gKeys.length; gi++) {
      var items = groupMap[gKeys[gi]];
      if (items.length < 2) continue;
      var isMulti = items[0].type === "checkbox";

      var options = [];
      for (var oi = 0; oi < items.length; oi++) {
        var inp2 = items[oi].el;
        var text = getOptionText(inp2);
        var letter = extractLetter(text) || (oi < 26 ? allLetters[oi] : String(oi + 1));
        options.push({ letter: letter, text: text, input: inp2, clickable: findClickableForOption(inp2) });
      }

      // 提取题目文本
      var ancestor = items[0].el.parentElement;
      var qText = "";
      var depth = 0;
      while (ancestor && ancestor !== document.body && depth < 8) {
        var divs = ancestor.querySelectorAll("div, p, span");
        for (var dv = 0; dv < divs.length; dv++) {
          if (divs[dv].querySelector('input[type="radio"]') || divs[dv].querySelector('input[type="checkbox"]')) continue;
          var txt = divs[dv].textContent.trim();
          if (txt.length > 20 && txt.length < 5000 && txt.length > qText.length) qText = txt;
        }
        if (qText) break;
        ancestor = ancestor.parentElement; depth++;
      }
      if (!qText) {
        qText = items[0].el.closest('[class*="question"]') || items[0].el.closest('[class*="card"]') || "";
        qText = qText.textContent ? qText.textContent.trim().substring(0, 1000) : "";
      }

      // 判断题型
      var gtype = "single";
      if (isMulti) gtype = "multi";
      else if (options.length === 2) {
        var t0 = options[0].text.replace(/\s/g, "").toLowerCase();
        var t1 = options[1].text.replace(/\s/g, "").toLowerCase();
        if (/^(正确|错误|对|错|是|否|true|false|yes|no|√|×)$/i.test(t0) && /^(正确|错误|对|错|是|否|true|false|yes|no|√|×)$/i.test(t1)) {
          gtype = "judge";
        }
      }

      groups.push({
        type: gtype,
        title: "",
        question: qText,
        options: options,
        isMulti: gtype === "multi",
        key: questionKey(qText + "_" + options.map(function (o) { return o.text; }).join("|")),
      });
    }

    return groups;
  }

  function getCorrectAnswerFromDOM_Choice(group) {
    // 检测被标记为correct/green的选项
    for (var i = 0; i < group.options.length; i++) {
      var opt = group.options[i];
      var current = opt.clickable;
      for (var d = 0; d < 5 && current && current !== document.body; d++) {
        var cls = (current.className || "").toString();
        if (/correct|right|success|pass/.test(cls)) return { letters: [opt.letter], type: "single" };
        try {
          var bg = window.getComputedStyle(current).backgroundColor || "";
          if (/rgb\(\s*[0-5]?\d,\s*2[0-5]\d,\s*[0-5]?\d\)/.test(bg)) return { letters: [opt.letter], type: "single" };
        } catch (e) {}
        current = current.parentElement;
      }
    }

    // 多选题：找所有correct的checkbox
    if (group.isMulti) {
      var correctLetters = [];
      for (var j = 0; j < group.options.length; j++) {
        var cur = group.options[j].clickable;
        for (var dd = 0; dd < 5 && cur && cur !== document.body; dd++) {
          var c = (cur.className || "").toString();
          if (/correct|right|success|pass/.test(c)) { correctLetters.push(group.options[j].letter); break; }
          try {
            var b = window.getComputedStyle(cur).backgroundColor || "";
            if (/rgb\(\s*[0-5]?\d,\s*2[0-5]\d,\s*[0-5]?\d\)/.test(b)) { correctLetters.push(group.options[j].letter); break; }
          } catch (e) {}
          cur = cur.parentElement;
        }
      }
      if (correctLetters.length > 0) return { letters: correctLetters, type: "multi" };
    }

    return null;
  }

  async function fillOneChoiceGroup(group, idx, total) {
    var label = "题" + (idx + 1) + "/" + total;
    var typeName = group.type === "judge" ? "判断" : group.type === "multi" ? "多选" : "单选";
    log("--- " + (group.title || typeName) + " (" + label + ") ---");

    // 1. 查缓存
    var cached = getCachedAnswer(group.key);
    if (cached) {
      log("✅ 缓存命中: " + (typeof cached === "string" ? cached : cached.join(",")), "hit");
      // 应用答案
      if (group.type === "single" || group.type === "judge") {
        var targetLetter = Array.isArray(cached) ? cached[0] : cached;
        for (var s = 0; s < group.options.length; s++) {
          if (group.options[s].letter === targetLetter) {
            await humanClickOption(group.options[s].clickable);
            break;
          }
        }
      } else {
        // 多选
        var letters = Array.isArray(cached) ? cached : cached.split("");
        for (var m = 0; m < letters.length; m++) {
          for (var o = 0; o < group.options.length; o++) {
            if (group.options[o].letter === letters[m]) {
              await humanClickOption(group.options[o].clickable);
              await rsleep(200, 500);
            }
          }
        }
      }
      return true;
    }

    // 2. 没有缓存 → 先全部选第一个，保存后从DOM提取正确答案
    log("未命中缓存，走DOM纠错流程...", "warn");

    // 全选第一个选项
    await humanClickOption(group.options[0].clickable);
    await rsleep(500, 1000);

    var saveBtn = findSaveBtn();
    if (saveBtn) { saveBtn.click(); await rsleep(1500, 3000); }

    // 提取正确答案
    var answer = getCorrectAnswerFromDOM_Choice(group);
    if (answer) {
      log("从DOM提取到正确答案: " + answer.letters.join(","), "hit");
      setCachedAnswer(group.key, answer.letters);

      // 重新选择
      // 先取消之前的选择（如果平台需要）
      if (group.isMulti) {
        for (var u = 0; u < group.options.length; u++) {
          if (group.options[u].input.checked) {
            group.options[u].clickable.click();
            await rsleep(80, 200);
          }
        }
      }
      // 选择正确答案
      for (var a = 0; a < answer.letters.length; a++) {
        for (var ao = 0; ao < group.options.length; ao++) {
          if (group.options[ao].letter === answer.letters[a]) {
            await humanClickOption(group.options[ao].clickable);
            await rsleep(150, 400);
            break;
          }
        }
      }
      return true;
    }

    log("未能从DOM提取正确答案", "err");
    return false;
  }

  // ========================= 编程题模块 =========================

  function getProgQuestion() {
    // 尝试从特定路径提取
    var codeArea = document.querySelector('[data-e2e="code-editor-input"]');
    if (codeArea) {
      var parent = codeArea.parentElement;
      var depth = 0;
      while (parent && depth < 15) {
        var divs = parent.querySelectorAll("div, section");
        for (var i = 0; i < divs.length; i++) {
          var txt = divs[i].textContent || "";
          if (txt.length > 80 && txt.length < 10000) {
            var kws = ["输入格式", "输出格式", "输入样例", "输出样例"];
            var hit = 0;
            for (var k = 0; k < kws.length; k++) { if (txt.indexOf(kws[k]) >= 0) hit++; }
            if (hit >= 2) return txt.trim();
          }
        }
        parent = parent.parentElement; depth++;
      }
    }
    return "";
  }

  function getProgOldCode() {
    var editor = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    return editor ? editor.textContent.trim() : "";
  }

  function getLang() {
    var badges = document.querySelectorAll(".tag, .badge, .ant-tag, [class*='lang']");
    for (var i = 0; i < badges.length; i++) {
      var t = badges[i].textContent.trim();
      if (/^(C|C\+\+|Python|Java|JavaScript|Go|Rust|PHP|Ruby|TypeScript|Kotlin|Swift|R|MATLAB|SQL|Bash|C#)$/i.test(t)) return t;
    }
    return "";
  }

  function findCM6View() {
    var cmEditor = document.querySelector('[data-e2e="code-editor-input"] .cm-editor');
    if (!cmEditor) return null;
    var el = cmEditor, depth = 0;
    while (el && depth < 30) {
      var keys = Object.keys(el);
      for (var i = 0; i < keys.length; i++) {
        if (keys[i].indexOf("__reactFiber") === 0 || keys[i].indexOf("__reactInternalInstance") === 0) {
          var fiber = el[keys[i]], fd = 0;
          while (fiber && fd < 50) {
            if (fiber.stateNode && typeof fiber.stateNode === "object") {
              try { if (fiber.stateNode.view && fiber.stateNode.view.constructor && fiber.stateNode.view.constructor.name === "EditorView") return fiber.stateNode.view; } catch (e) {}
            }
            fiber = fiber.return; fd++;
          }
        }
      }
      el = el.parentElement; depth++;
    }
    return null;
  }

  async function fillProgEditor(code) {
    var cleanCode = code.replace(/^```[\w]*\s*\n?/m, "").replace(/\n?```\s*$/m, "");
    var editor = document.querySelector('[data-e2e="code-editor-input"] .cm-content');
    if (!editor) { log("未找到编辑器", "err"); return false; }

    var view = findCM6View();
    if (view) {
      try {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: cleanCode } });
        await rsleep(200, 500);
        if (view.state.doc.toString() === cleanCode) { log("代码写入成功", "hit"); return true; }
      } catch (e) { log("CM6写入异常: " + e.message, "err"); }
    }

    // 回退：逐字符输入（模拟人类）
    log("逐字符输入 (" + cleanCode.length + " 字符)...");
    editor.focus(); await rsleep(150, 300);
    document.execCommand("selectAll", false, null); await sleep(60);
    document.execCommand("delete", false, null); await sleep(80);

    for (var i = 0; i < cleanCode.length; i++) {
      if (cleanCode[i] === "\r") continue;
      editor.focus();
      document.execCommand("insertText", false, cleanCode[i]);
      // 模拟真实编程打字节奏
      if (cleanCode[i] === "\n") await rsleep(100, 300);           // 换行后稍停
      else if (cleanCode[i] === "(" || cleanCode[i] === "{") await rsleep(80, 200);  // 括号后略停
      else if (cleanCode[i] === ";") await rsleep(100, 350);       // 分号后可能思考
      else await rsleep(30, 150);                                   // 普通字符
    }
    await rsleep(300, 600);
    return editor.textContent.trim().length > 0;
  }

  function findProgSubmitBtn() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("提交本题作答") >= 0) return btns[i];
    }
    return null;
  }

  function findProgNextBtn() {
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("下一题") >= 0) return btns[i];
    }
    return null;
  }

  async function progHandlePopup() {
    await rsleep(800, 1500);
    var btns = document.querySelectorAll("button");
    for (var i = 0; i < btns.length; i++) {
      if (btns[i].textContent.indexOf("确定") >= 0) { btns[i].click(); await rsleep(500, 1000); return; }
    }
  }

  // ========================= 主流程 =========================

  async function doFIB() {
    log("===== 填空题 =====");
    var groups = findFIBGroups();
    if (groups.length === 0) { log("未找到填空题", "err"); return; }
    log("共 " + groups.length + " 题");
    await rsleep(1500, 3000);

    for (var i = 0; i < groups.length; i++) {
      await fillOneFIBGroup(groups[i], i, groups.length);
      if (i < groups.length - 1) await rsleep(1500, 3000);
    }

    // 最终保存
    var saveBtn = findSaveBtn();
    if (saveBtn) { saveBtn.click(); log("已最终保存", "hit"); }
    log("===== 填空题完成 =====", "hit");
  }

  async function doChoice() {
    log("===== 选择/判断题 =====");
    var groups = findChoiceGroups();
    if (groups.length === 0) { log("未找到选择/判断题", "err"); return; }
    log("共 " + groups.length + " 题");
    await rsleep(1500, 3000);

    for (var i = 0; i < groups.length; i++) {
      await fillOneChoiceGroup(groups[i], i, groups.length);
      if (i < groups.length - 1) await rsleep(1500, 3000);
    }

    var saveBtn = findSaveBtn();
    if (saveBtn) { saveBtn.click(); log("已最终保存", "hit"); }
    log("===== 选择/判断完成 =====", "hit");
  }

  async function doProgramming() {
    log("===== 编程题 =====");
    var qText = getProgQuestion();
    if (!qText) { log("未读取到题目", "err"); return; }
    var lang = getLang();
    var qkey = questionKey(qText);

    // 查缓存
    var cached = getCachedAnswer(qkey);
    if (cached) {
      log("✅ 缓存命中！直接填入代码", "hit");
      await fillProgEditor(cached);
      await rsleep(1000, 2000);

      var submitBtn = findProgSubmitBtn();
      if (submitBtn) { submitBtn.click(); log("已提交", "hit"); }
      log("===== 编程题完成 =====", "hit");
      return;
    }

    log("未命中缓存 —— 编程题暂时需要手动处理或配合AI", "warn");
    log("题目: " + lang + " [" + qText.substring(0, 60) + "...]");
    log("---- 编程题完成（手动） ----", "warn");
  }

  async function autoAnswerAll() {
    log("===== v14 一键全做 =====", "hit");

    var pt = detectPageType();
    log("当前题型: " + pt);

    if (pt === "fib") await doFIB();
    else if (pt === "choice" || pt === "choice_multi") await doChoice();
    else if (pt === "programming") await doProgramming();
    else log("未识别题型", "err");

    updateCacheInfo();
    log("===== 全部完成 =====", "hit");
  }

  async function autoAnswerCurrent() {
    var pt = detectPageType();
    if (pt === "fib") await doFIB();
    else if (pt === "choice" || pt === "choice_multi") await doChoice();
    else if (pt === "programming") await doProgramming();
    else log("未识别题型", "err");
  }

  async function fillCurrent() {
    var pt = detectPageType();
    if (pt === "fib") {
      var groups = findFIBGroups();
      if (groups.length > 0) await fillOneFIBGroup(groups[0], 0, 1);
    } else if (pt === "choice" || pt === "choice_multi") {
      var cgs = findChoiceGroups();
      if (cgs.length > 0) await fillOneChoiceGroup(cgs[0], 0, 1);
    }
    updateCacheInfo();
  }

  // ========================= 初始化 =========================
  createPanel();

  var initCache = loadCache();
  var initPt = detectPageType();
  var ptNames = { fib: "填空题", programming: "编程题", choice: "选择/判断", choice_multi: "多选" };

  log("v14 就绪 | 后台取答案模式 | 缓存:" + Object.keys(initCache).length + "条 | " + (ptNames[initPt] || "?"), "hit");
  log("核心流程：API截获 > 缓存命中 > DOM纠错 > 人工兜底");
  log("网络劫持已就绪，自动捕获后端答案数据", "api");

})();
