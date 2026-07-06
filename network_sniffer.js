(function () {
  "use strict";

  // ============================================================
  //  PTA 网络侦查器 —— 劫持 fetch/XHR，找出后端返回的答案数据
  //  用法：在PTA题目页面 Console 粘贴运行，然后正常答题提交
  // ============================================================

  var CAPTURED = [];        // 所有捕获的请求
  var ANSWER_CANDIDATES = [];  // 疑似包含答案的响应

  // ---- UI 面板 ----
  function createPanel() {
    if (document.getElementById("__sniffer_panel")) return;

    var style = document.createElement("style");
    style.textContent = [
      "#__sniffer_panel { position:fixed; bottom:10px; right:10px; z-index:99999; background:#0d1117; color:#c9d1d9; border-radius:10px; padding:12px 14px; font-size:12px; box-shadow:0 4px 20px rgba(0,0,0,.5); min-width:340px; max-width:420px; font-family:Consolas,monospace; max-height:500px; display:flex; flex-direction:column; }",
      "#__sniffer_panel .header { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; }",
      "#__sniffer_panel .header b { color:#58a6ff; }",
      "#__sniffer_panel .counter { color:#f0883e; font-size:11px; }",
      "#__sniffer_panel button { padding:4px 10px; border:1px solid #30363d; border-radius:4px; background:#21262d; color:#c9d1d9; cursor:pointer; font-size:11px; margin:2px; }",
      "#__sniffer_panel button:hover { background:#30363d; }",
      "#__sniffer_panel button.hit { border-color:#3fb950; color:#3fb950; }",
      "#__sniffer_panel .log { margin-top:6px; font-size:11px; max-height:320px; overflow-y:auto; white-space:pre-wrap; word-break:break-all; }",
      "#__sniffer_panel .log .url { color:#8b949e; }",
      "#__sniffer_panel .log .hit  { color:#3fb950; }",
      "#__sniffer_panel .log .err  { color:#f85149; }",
      "#__sniffer_panel .log .json { color:#79c0ff; }",
    ].join("\n");
    document.head.appendChild(style);

    var panel = document.createElement("div");
    panel.id = "__sniffer_panel";

    var header = document.createElement("div");
    header.className = "header";
    var title = document.createElement("b");
    title.textContent = "🕵 PTA 网络侦查";
    header.appendChild(title);
    var counter = document.createElement("span");
    counter.className = "counter";
    counter.id = "__sniff_count";
    counter.textContent = "0 请求 / 0 命中";
    header.appendChild(counter);
    panel.appendChild(header);

    var btnRow = document.createElement("div");
    var btns = [
      ["导出全部", function () { exportData("all"); }],
      ["导出命中", function () { exportData("hits"); }],
      ["清空", function () { CAPTURED = []; ANSWER_CANDIDATES = []; updateUI(); }],
      ["隐藏", function () { panel.style.display = panel.style.display === "none" ? "flex" : "none"; }],
    ];
    for (var b = 0; b < btns.length; b++) {
      var btn = document.createElement("button");
      btn.textContent = btns[b][0];
      btn.onclick = btns[b][1];
      btnRow.appendChild(btn);
    }
    panel.appendChild(btnRow);

    var logEl = document.createElement("div");
    logEl.className = "log";
    logEl.id = "__sniff_log";
    panel.appendChild(logEl);
    document.body.appendChild(panel);

    window.__sniff_log = logEl;
    window.__sniff_panel = panel;
  }

  function snifflog(msg, cls) {
    var logEl = window.__sniff_log;
    if (logEl) {
      var div = document.createElement("div");
      if (cls) div.className = cls;
      div.textContent = msg;
      logEl.appendChild(div);
      logEl.scrollTop = logEl.scrollHeight;
    }
    console.log("[Sniffer]", msg);
  }

  function updateUI() {
    var el = document.getElementById("__sniff_count");
    if (el) el.textContent = CAPTURED.length + " 请求 / " + ANSWER_CANDIDATES.length + " 命中";
  }

  // ---- 关键词检测：判断响应是否可能包含答案 ----
  var ANSWER_KEYWORDS = [
    "answer", "Answer", "correctAnswer", "correct_answer",
    "solution", "Solution", "key", "rightAnswer",
    "答案", "正确答案", "参考解答", "标准答案",
    "score", "Score", "grade", "result",
    "passed", "failed", "accepted", "wrong",
    "pass", "fail", "ac", "wa",
    "testResult", "judgeResult", "judge_result",
  ];

  var STRONG_HIT_KEYWORDS = [
    "correctAnswer", "correct_answer", "正确答案", "参考解答",
    "solution", "Solution", "标准答案", "rightAnswer",
  ];

  function detectAnswerKeywords(text) {
    var hits = [];
    for (var i = 0; i < ANSWER_KEYWORDS.length; i++) {
      if (text.indexOf(ANSWER_KEYWORDS[i]) >= 0) {
        hits.push(ANSWER_KEYWORDS[i]);
      }
    }

    var strongHits = [];
    for (var j = 0; j < STRONG_HIT_KEYWORDS.length; j++) {
      if (text.indexOf(STRONG_HIT_KEYWORDS[j]) >= 0) {
        strongHits.push(STRONG_HIT_KEYWORDS[j]);
      }
    }

    return {
      level: strongHits.length > 0 ? "STRONG" : hits.length > 0 ? "WEAK" : "NONE",
      totalHits: hits.length,
      strongHits: strongHits,
      allHits: hits,
    };
  }

  // ---- 格式化JSON ----
  function tryFormatJSON(text) {
    try {
      var obj = JSON.parse(text);
      return JSON.stringify(obj, null, 2);
    } catch (e) {
      return text;
    }
  }

  // ---- 记录捕获 ----
  function capture(url, method, status, responseText, reqBody) {
    var result = detectAnswerKeywords(responseText);
    var entry = {
      time: new Date().toISOString(),
      url: url,
      method: method,
      status: status,
      requestBody: reqBody || "",
      responseText: responseText,
      hitLevel: result.level,
      hitKeywords: result.allHits,
    };

    CAPTURED.push(entry);

    // 日志输出
    var shortUrl = url.replace(/https?:\/\/[^\/]+/, "");
    if (shortUrl.length > 60) shortUrl = shortUrl.substring(0, 57) + "...";

    if (result.level === "STRONG") {
      ANSWER_CANDIDATES.push(entry);
      snifflog("⚠ STRONG HIT | " + method + " " + shortUrl + " | 状态:" + status, "hit");
      snifflog("  命中词: " + result.strongHits.join(", "), "hit");
      snifflog("  响应片段: " + responseText.substring(0, 300), "json");

      // 弹窗提醒
      console.log("%c🚨🚨🚨 强烈疑似答案数据！🚨🚨🚨", "font-size:20px;color:lime;");
      console.log("%cURL: " + url, "color:yellow;font-weight:bold");
      console.log("%c命中关键词: " + result.strongHits.join(", "), "color:lime");
      console.log("%c完整响应:", "color:cyan");
      console.log(tryFormatJSON(responseText));
    } else if (result.level === "WEAK") {
      snifflog("○ WEAK  HIT | " + method + " " + shortUrl + " | 状态:" + status, "url");
      snifflog("  命中词: " + result.allHits.join(", "), "url");
      ANSWER_CANDIDATES.push(entry);
    } else {
      snifflog("·          | " + method + " " + shortUrl + " | 状态:" + status, "");
    }

    updateUI();

    // 自动解析JSON响应中可能的结构
    if (result.level !== "NONE") {
      try {
        var json = JSON.parse(responseText);
        console.log("%c🔍 解析后的JSON结构（可能含答案）:", "color:orange;font-weight:bold");
        console.log(json);
      } catch (e) {}
    }

    return entry;
  }

  // ---- 劫持 fetch ----
  var origFetch = window.fetch;
  window.fetch = function (url, options) {
    var method = (options && options.method) || "GET";
    var reqBody = (options && options.body) || "";

    return origFetch.apply(this, arguments).then(function (res) {
      var clone = res.clone();
      var urlStr = typeof url === "string" ? url : (url.url || url.toString());

      if (urlStr.indexOf("pintia") >= 0 || urlStr.indexOf("api") >= 0 || urlStr.indexOf("problem-sets") >= 0) {
        clone.text().then(function (text) {
          capture(urlStr, method, res.status, text, reqBody);
        }).catch(function () {});
      }

      return res;
    });
  };

  // ---- 劫持 XMLHttpRequest ----
  var OrigXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = function () {
    var xhr = new OrigXHR();
    var _open = xhr.open;
    var _send = xhr.send;
    var _url = "";
    var _method = "";
    var _body = "";

    xhr.open = function (method, url) {
      _method = method;
      _url = url;
      return _open.apply(xhr, arguments);
    };

    xhr.send = function (body) {
      _body = body || "";
      xhr.addEventListener("load", function () {
        if (_url.indexOf("pintia") >= 0 || _url.indexOf("api") >= 0 || _url.indexOf("problem-sets") >= 0) {
          capture(_url, _method, xhr.status, xhr.responseText, _body);
        }
      });
      return _send.apply(xhr, arguments);
    };

    return xhr;
  };
  window.XMLHttpRequest.prototype = OrigXHR.prototype;

  // ---- 额外：监控 DOM 中出现的答案提示 ----
  function observeDOMAnswers() {
    var observer = new MutationObserver(function (mutations) {
      for (var m = 0; m < mutations.length; m++) {
        var addedNodes = mutations[m].addedNodes;
        for (var n = 0; n < addedNodes.length; n++) {
          var node = addedNodes[n];
          if (node.nodeType === 1) { // Element
            var cls = (node.className || "").toString();
            var txt = (node.textContent || "");

            // 检测正确/错误样式
            if (/correct|right|success|pass|wrong|error|incorrect|fail/.test(cls)) {
              console.log("%c🔔 DOM变化（可能含答案反馈）:", "color:#f0883e;font-weight:bold");
              console.log("  class:", cls);
              console.log("  text:", txt.substring(0, 500));
            }

            // 检测答案文字
            if (/正确答案|参考答案|标准答案|正确选项/.test(txt) && txt.length < 500) {
              console.log("%c🎯 DOM中出现「正确答案」相关文本:", "color:#3fb950;font-size:14px");
              console.log("  ", txt);
            }
          }
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true });
    console.log("👁 DOM突变监控已启动");
  }

  // ---- 导出 ----
  function exportData(mode) {
    var data = mode === "hits" ? ANSWER_CANDIDATES : CAPTURED;
    if (data.length === 0) {
      snifflog("没有数据可导出", "err");
      return;
    }

    // 精简导出
    var exportObj = data.map(function (e) {
      return {
        time: e.time,
        url: e.url,
        method: e.method,
        status: e.status,
        hitLevel: e.hitLevel,
        hitKeywords: e.hitKeywords,
        responseText: e.responseText.substring(0, 5000),
      };
    });

    var blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: "application/json" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "pta_sniffer_" + mode + "_" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
    a.click();

    snifflog("已导出 " + exportObj.length + " 条记录", "hit");
  }

  // ---- 初始化 ----
  createPanel();
  observeDOMAnswers();

  console.log("%c╔════════════════════════════════════════╗", "color:#58a6ff");
  console.log("%c║  🕵 PTA 网络侦查器 v1 已启动         ║", "color:#58a6ff;font-weight:bold");
  console.log("%c╠════════════════════════════════════════╣", "color:#58a6ff");
  console.log("%c║  ✅ fetch/XHR 劫持已就绪              ║", "color:#3fb950");
  console.log("%c║  ✅ DOM 变化监控已就绪               ║", "color:#3fb950");
  console.log("%c║  ✅ 关键词匹配引擎已就绪             ║", "color:#3fb950");
  console.log("%c╠════════════════════════════════════════╣", "color:#58a6ff");
  console.log("%c║  操作指南：                          ║", "color:#c9d1d9");
  console.log("%c║  1. 正常做一道题并提交               ║", "color:#c9d1d9");
  console.log("%c║  2. 观察下方日志 & Console输出        ║", "color:#c9d1d9");
  console.log("%c║  3. 查看STRONG HIT的响应内容          ║", "color:#c9d1d9");
  console.log("%c║  4. 导出按钮下载捕获数据             ║", "color:#c9d1d9");
  console.log("%c╚════════════════════════════════════════╝", "color:#58a6ff");

  snifflog("侦查器就绪 — 去提交题目吧", "hit");
})();
