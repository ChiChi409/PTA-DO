#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Pintia Auto v16 — 完整工作流
================================
  1. 启动浏览器 (持久化登录态, 登录一次即可)
  2. 列出用户的所有题目组
  3. 逐个进入题目 → 网络抓包 + DOM提取答案
  4. SQLite 缓存, 越用越快
  5. 拟人输入 (可调节速度)

用法:
  pip install playwright
  playwright install chromium
  python pintia_auto.py
"""

import asyncio
import json
import random
import re
import sqlite3
import sys
import traceback
from datetime import datetime
from pathlib import Path
from typing import Optional

# ============================================================
try:
    from playwright.async_api import async_playwright, Page, Browser, BrowserContext
except ImportError:
    print("请先安装: pip install playwright && playwright install chromium")
    sys.exit(1)

# ============================================================
# 路径
# ============================================================
HERE = Path(__file__).parent
DB_PATH = HERE / "pintia_answers.db"
STATE_PATH = HERE / "browser_state.json"   # 登录态持久化
TRAFFIC_LOG = HERE / "traffic_all.log"     # 全量网络日志

# PTA 关键 URL 模式
PTA_HOST = "pintia.cn"
PTA_URL_PATTERNS = ["pintia.cn", "problem-sets", "problems", "exam", "homework"]

# API 响应中可能携带答案的字段
ANSWER_FIELDS = [
    "correctAnswer", "correct_answer", "rightAnswer", "solution",
    "answerText", "standardAnswer", "expectedAnswer", "answers",
    "answerList", "trueAnswer", "referenceAnswer",
]


# ============================================================
def log(msg, level="INFO"):
    tag = {"INFO": " ·", "HIT": "✅", "WARN": "⚠️", "ERR": "❌", "NET": "🌐"}.get(level, " ·")
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {tag} {msg}")


# ============================================================
# 答案缓存
# ============================================================
class AnswerCache:
    def __init__(self):
        self.conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS answers (
                qkey TEXT UNIQUE NOT NULL,
                answer TEXT NOT NULL,
                qtype TEXT DEFAULT '',
                preview TEXT DEFAULT '',
                hit_count INTEGER DEFAULT 1,
                created_at TEXT DEFAULT ''
            )
        """)
        self.conn.execute("CREATE INDEX IF NOT EXISTS idx_qkey ON answers(qkey)")
        self.conn.commit()

    def get(self, qkey: str) -> Optional[str]:
        row = self.conn.execute("SELECT answer FROM answers WHERE qkey=?", (qkey,)).fetchone()
        if row:
            self.conn.execute("UPDATE answers SET hit_count=hit_count+1 WHERE qkey=?", (qkey,))
            self.conn.commit()
            return row[0]
        return None

    def set(self, qkey: str, answer, qtype="", preview=""):
        ans = answer if isinstance(answer, str) else json.dumps(answer, ensure_ascii=False)
        self.conn.execute(
            "INSERT OR REPLACE INTO answers VALUES (?,?,?,?,1,?)",
            (qkey, ans, qtype, preview[:300], datetime.now().isoformat()),
        )
        self.conn.commit()

    @property
    def count(self):
        return self.conn.execute("SELECT COUNT(*) FROM answers").fetchone()[0]

    def close(self):
        self.conn.close()


def qkey(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip())[:200]


# ============================================================
# 网络全量抓包器
# ============================================================
class TrafficCapture:
    """捕获所有 PTA 相关的网络请求, 写入日志, 同时尝试提取答案"""

    def __init__(self):
        self.requests = []
        self.hits = []
        self._answer_buf: dict[str, str] = {}
        self._log_file = open(str(TRAFFIC_LOG), "a", encoding="utf-8")
        self._log_file.write(f"\n{'='*60}\n"
                             f"  SESSION {datetime.now().isoformat()}\n"
                             f"{'='*60}\n")
        self._log_file.flush()

    def setup(self, page: Page):
        # 监听 response (响应体)
        page.on("response", self._on_response)
        # 也监听 request 以便看到请求体
        page.on("request", self._on_request)

    async def _on_request(self, request):
        url = request.url
        if not any(p in url for p in PTA_URL_PATTERNS):
            return
        try:
            post_data = request.post_data
            if post_data:
                self._log(f"REQ {request.method} {url}\n  BODY: {post_data[:500]}")
        except Exception:
            pass

    async def _on_response(self, response):
        url = response.url
        if not any(p in url for p in PTA_URL_PATTERNS):
            return
        try:
            body = await response.text()
        except Exception:
            return
        if not body or len(body) < 5:
            return

        self._log(f"RESP {response.status} {url}\n  SNIPPET: {body[:800]}")

        # 尝试 JSON 解析 + 答案提取
        self._extract(body, url)

    def _extract(self, body: str, url: str):
        try:
            data = json.loads(body)
        except Exception:
            return
        found = self._scan(data)
        if found:
            for f in found:
                self._answer_buf[qkey(url + f["key"])] = f["value"]
            self.hits.append({"url": url, "found": found})
            self._log(f"  >>> HIT: {json.dumps(found, ensure_ascii=False)[:500]}")

    def _scan(self, obj, depth=0):
        if depth > 8:
            return []
        results = []
        if isinstance(obj, dict):
            for k, v in obj.items():
                if isinstance(v, str) and 0 < len(v) < 5000:
                    for f in ANSWER_FIELDS:
                        if f in k:
                            results.append({"key": k, "value": v})
                if isinstance(v, (dict, list)):
                    results.extend(self._scan(v, depth + 1))
        elif isinstance(obj, list):
            for item in obj:
                if isinstance(item, (dict, list)):
                    results.extend(self._scan(item, depth + 1))
        return results

    def _log(self, msg: str):
        try:
            self._log_file.write(msg + "\n")
            self._log_file.flush()
        except Exception:
            pass

    def find(self, question_text: str) -> Optional[str]:
        qk = qkey(question_text)
        for buf_key, val in self._answer_buf.items():
            if qk[:80] in buf_key or buf_key[:80] in qk:
                return val
        return None

    def stats(self):
        return f"请求:{len(self.requests)} 命中:{len(self.hits)}"

    def close(self):
        self._log_file.close()


# ============================================================
# DOM 答案提取器 (不依赖 AI)
# ============================================================
def js_correct_check() -> str:
    """返回一段 JS, 检查元素或其父级是否有正确样式"""
    return """el => {
        let cur = el;
        for (let d = 0; d < 6 && cur && cur !== document.body; d++) {
            let cls = (cur.className || '').toString();
            if (/correct|right|success|pass/.test(cls)) return 'CORRECT';
            try {
                let bg = getComputedStyle(cur).backgroundColor;
                if (!bg) { cur = cur.parentElement; continue; }
                let m = bg.match(/\\d+/g);
                if (m && m.length >= 3) {
                    let r = +m[0], g = +m[1], b = +m[2];
                    // 绿色: g高, r/b低
                    if (g > 140 && r < 110 && b < 110) return 'CORRECT';
                    // 红色: r高, g/b低
                    if (r > 180 && g < 80 && b < 80) return 'WRONG';
                }
            } catch(e) {}
            cur = cur.parentElement;
        }
        return 'NONE';
    }"""


def js_extract_answer() -> str:
    """提取 input 的答案文本"""
    return """el => el.value || el.textContent || ''"""


# ============================================================
# 拟人输入
# ============================================================
class HumanTyper:
    def __init__(self, page: Page, speed: float = 1.0):
        """
        speed: 1.0=正常, 0.5=慢一倍, 2.0=快一倍
        """
        self.page = page
        self.speed = speed
        self.rng = random.Random()

    def _d(self, lo_ms, hi_ms):
        """延迟 (秒), 受 speed 影响"""
        return self.rng.uniform(lo_ms, hi_ms) / 1000.0 / self.speed

    async def press_key(self, ch: str):
        await self.page.keyboard.press(ch)

    async def type_text(self, text: str):
        """逐字输入, 模拟人类节奏"""
        if not text:
            return
        await asyncio.sleep(self._d(100, 500))

        for i, ch in enumerate(text):
            if ch == "\r":
                continue
            await self.press_key(ch)

            # 基础延迟 (对数正态)
            base = self.rng.lognormvariate(3.5, 0.6) / 1000.0 / self.speed
            # 特殊字符额外延迟
            extra = 0
            if ch == "\n":
                extra = self._d(100, 300)
            elif ch in "({[":
                extra = self._d(50, 150)
            elif ch in ");":
                extra = self._d(80, 250)
            elif ch == " ":
                extra = self._d(10, 60)
            await asyncio.sleep(max(0.015, base + extra))

        await asyncio.sleep(self._d(100, 400))

    async def fill_input(self, element, text: str):
        """填入 input: 聚焦 → 全选删除 → 逐字输入"""
        try:
            await element.click()
            await asyncio.sleep(self._d(80, 250))
            await element.press("Control+a")
            await asyncio.sleep(0.04)
            await element.press("Backspace")
            await asyncio.sleep(0.05)
            await self.type_text(text)
        except Exception as e:
            log(f"fill_input 异常: {e}", "WARN")
            try:
                await element.fill(text)
            except Exception:
                pass

    async def click(self, element):
        try:
            await element.scroll_into_view_if_needed()
            await asyncio.sleep(self._d(80, 300))
            await element.click()
            await asyncio.sleep(self._d(60, 200))
        except Exception:
            pass


# ============================================================
# 题目组扫描器
# ============================================================
class ProblemSetScanner:
    """扫描 PTA 题目集 - 只看进度, 只做未完成的"""

    def __init__(self, page: Page):
        self.page = page

    # ========== 导航: 找到并点击"题目集"标签 ==========
    async def goto_problem_sets_tab(self) -> bool:
        """从当前页面找到"题目集"入口并进入"""
        # 策略1: 顶部/侧边导航栏文字
        for text in ["题目集", "我的题目集", "Problem Sets"]:
            try:
                tab = self.page.get_by_text(text, exact=True)
                if await tab.count() > 0:
                    await tab.first.click()
                    await asyncio.sleep(random.uniform(1.5, 3.0))
                    log(f"点击导航: {text}")
                    return True
            except Exception:
                pass

        # 策略2: Ant Design 标签页
        try:
            tabs = self.page.locator('.ant-tabs-tab, [role="tab"]')
            cnt = await tabs.count()
            for i in range(cnt):
                txt = (await tabs.nth(i).text_content() or "").strip()
                if "题目集" in txt:
                    await tabs.nth(i).click()
                    await asyncio.sleep(random.uniform(1.5, 3.0))
                    log(f"点击标签: {txt}")
                    return True
        except Exception:
            pass

        # 策略3: 侧边栏菜单
        try:
            items = self.page.locator('.ant-menu-item, [class*="menu-item"], '
                                      '[class*="sidebar"] a, [class*="nav"] a')
            cnt = await items.count()
            for i in range(cnt):
                txt = (await items.nth(i).text_content() or "").strip()
                if "题目集" in txt:
                    await items.nth(i).click()
                    await asyncio.sleep(random.uniform(1.5, 3.0))
                    log(f"点击菜单: {txt}")
                    return True
        except Exception:
            pass

        return False

    # ========== 列出题目集 (含进度) ==========
    async def list_problem_sets(self) -> list[dict]:
        """
        扫描当前页面的题目集列表, 解析每个题目集的进度。
        返回: [{name, url, progress_text, progress_pct, is_done, ...}]
        """
        results = []
        seen_urls = set()

        # ---- 辅助: 从元素文本中提取进度 ----
        def parse_progress(text: str) -> dict:
            """从文本中提取进度信息"""
            info = {"progress_text": "", "progress_pct": -1, "is_done": False}

            # "已完成" / "已结束"
            if re.search(r"已完成|已结束|已截止", text):
                info["is_done"] = True

            # 分数形式: 3/10, 已完成 5/8
            m = re.search(r"(\d+)\s*/\s*(\d+)", text)
            if m:
                done, total = int(m.group(1)), int(m.group(2))
                info["progress_text"] = f"{done}/{total}"
                info["progress_pct"] = done / max(total, 1) * 100
                info["is_done"] = done >= total
                return info

            # 百分比: 30%, 100%
            m = re.search(r"(\d+)\s*%", text)
            if m:
                pct = int(m.group(1))
                info["progress_text"] = f"{pct}%"
                info["progress_pct"] = pct
                info["is_done"] = pct >= 100
                return info

            # 进度条
            m = re.search(r"进度[:\s]*(\d+)\s*%", text)
            if m:
                pct = int(m.group(1))
                info["progress_text"] = f"{pct}%"
                info["progress_pct"] = pct
                info["is_done"] = pct >= 100

            return info

        # ---- 策略1: 卡片式布局 ----
        try:
            cards = self.page.locator('[class*="card"], [class*="Card"], '
                                      '[class*="item"], [class*="Item"]')
            cc = await cards.count()
            for i in range(cc):
                try:
                    card = cards.nth(i)
                    link = card.locator('a[href*="problem-sets"]')
                    if await link.count() == 0:
                        continue
                    href = await link.first.get_attribute("href")
                    if not href or "problem-sets" not in href:
                        continue
                    # 去重
                    if href in seen_urls:
                        continue
                    seen_urls.add(href)

                    full_text = (await card.text_content() or "").strip()
                    name = (await link.first.text_content() or "").strip()[:80]
                    info = parse_progress(full_text)
                    full_url = ("https://pintia.cn" + href
                                if href.startswith("/") else href)

                    results.append({
                        "name": name,
                        "url": full_url,
                        **info,
                    })
                except Exception:
                    pass
        except Exception:
            pass

        # ---- 策略2: 表格行 ----
        if not results:
            try:
                rows = self.page.locator('tr, [class*="row"], [class*="Row"]')
                rc = await rows.count()
                for i in range(rc):
                    try:
                        row = rows.nth(i)
                        link = row.locator('a[href*="problem-sets"]')
                        if await link.count() == 0:
                            continue
                        href = await link.first.get_attribute("href")
                        if not href or href in seen_urls:
                            continue
                        seen_urls.add(href)

                        full_text = (await row.text_content() or "").strip()
                        name = (await link.first.text_content() or "").strip()[:80]
                        info = parse_progress(full_text)
                        full_url = ("https://pintia.cn" + href
                                    if href.startswith("/") else href)

                        results.append({
                            "name": name,
                            "url": full_url,
                            **info,
                        })
                    except Exception:
                        pass
            except Exception:
                pass

        # ---- 策略3: 任何链接 ----
        if not results:
            try:
                links = self.page.locator('a[href*="problem-sets"]')
                lc = await links.count()
                for i in range(lc):
                    try:
                        href = await links.nth(i).get_attribute("href")
                        if not href or href in seen_urls:
                            continue
                        seen_urls.add(href)
                        name = (await links.nth(i).text_content() or "").strip()[:80]
                        parent_text = (await links.nth(i).locator("..").text_content()
                                       or "").strip()[:300]
                        info = parse_progress(parent_text)
                        full_url = ("https://pintia.cn" + href
                                    if href.startswith("/") else href)
                        results.append({
                            "name": name,
                            "url": full_url,
                            **info,
                        })
                    except Exception:
                        pass
            except Exception:
                pass

        return results

    # ========== 列出题目集内的题目 (含完成状态) ==========
    async def list_problems_in_set(self) -> list[dict]:
        """
        在当前题目组页面中列出所有题目及其完成状态。
        返回: [{id, name, url, is_done, score, ...}]
        """
        problems = []
        seen_ids = set()

        def parse_status(text: str) -> dict:
            info = {"is_done": False, "score": ""}
            # 满分/已得分 → 已完成
            if re.search(r"满分|得分[:\s]*\d+/\d+|得分[:\s]*\d+分", text):
                info["is_done"] = True
            # 已作答 / 答案正确
            if re.search(r"答案正确|Accepted|已作答|已提交", text):
                info["is_done"] = True
            # 具体分数
            m = re.search(r"(\d+)\s*/\s*(\d+)\s*分", text)
            if m:
                info["score"] = f"{m.group(1)}/{m.group(2)}"
                info["is_done"] = int(m.group(1)) >= int(m.group(2))
            # 得分标记 (绿色对勾等)
            if re.search(r"[✓✅✔]", text):
                info["is_done"] = True
            return info

        # ---- 策略1: 侧边栏题目列表 ----
        try:
            items = self.page.locator('[class*="problem-item"], [class*="ProblemItem"], '
                                      '[class*="list-item"], [class*="sidebar-item"]')
            ic = await items.count()
            for i in range(ic):
                try:
                    el = items.nth(i)
                    href_el = el.locator('a[href*="problems/"]')
                    if await href_el.count() == 0:
                        href_el = el.locator('a')
                    if await href_el.count() == 0:
                        continue

                    href = await href_el.first.get_attribute("href")
                    pid = ""
                    if href:
                        m = re.search(r"problems/(\d+)", href)
                        if m:
                            pid = m.group(1)
                    if not pid or pid in seen_ids:
                        continue
                    seen_ids.add(pid)

                    full_text = (await el.text_content() or "").strip()
                    name = (await href_el.first.text_content() or "").strip()[:80]
                    status = parse_status(full_text)
                    full_url = ("https://pintia.cn" + href
                                if href.startswith("/") else href)

                    problems.append({
                        "id": pid, "name": name, "url": full_url, **status,
                    })
                except Exception:
                    pass
        except Exception:
            pass

        # ---- 策略2: 表格行 ----
        if not problems:
            try:
                rows = self.page.locator('tr, [class*="row"]')
                rc = await rows.count()
                for i in range(rc):
                    try:
                        row = rows.nth(i)
                        link = row.locator('a[href*="problems/"]')
                        if await link.count() == 0:
                            continue
                        href = await link.first.get_attribute("href")
                        pid = ""
                        m = re.search(r"problems/(\d+)", href or "")
                        if m:
                            pid = m.group(1)
                        if not pid or pid in seen_ids:
                            continue
                        seen_ids.add(pid)

                        full_text = (await row.text_content() or "").strip()
                        name = (await link.first.text_content() or "").strip()[:80]
                        status = parse_status(full_text)
                        full_url = ("https://pintia.cn" + href
                                    if href.startswith("/") else href)

                        problems.append({
                            "id": pid, "name": name, "url": full_url, **status,
                        })
                    except Exception:
                        pass
            except Exception:
                pass

        # ---- 策略3: 任何 problems/ 链接 ----
        if not problems:
            try:
                links = self.page.locator('a[href*="problems/"]')
                lc = await links.count()
                for i in range(lc):
                    try:
                        href = await links.nth(i).get_attribute("href")
                        pid = ""
                        m = re.search(r"problems/(\d+)", href or "")
                        if m:
                            pid = m.group(1)
                        if not pid or pid in seen_ids:
                            continue
                        seen_ids.add(pid)
                        name = (await links.nth(i).text_content() or "").strip()[:80]
                        parent_text = (await links.nth(i).locator("..").text_content()
                                       or "").strip()[:300]
                        status = parse_status(parent_text)
                        full_url = ("https://pintia.cn" + href
                                    if href.startswith("/") else href)
                        problems.append({
                            "id": pid, "name": name, "url": full_url, **status,
                        })
                    except Exception:
                        pass
            except Exception:
                pass

        return problems

    # ========== 题型导航 (左侧栏) ==========
    # PTA 题型中文名 → 内部类型映射
    TYPE_NAME_MAP = {
        "单选题": "choice", "选择题": "choice", "单选": "choice",
        "多选题": "choice_multi", "多选": "choice_multi",
        "判断题": "judge", "判断": "judge",
        "填空题": "fib", "填空": "fib",
        "编程题": "programming", "编程": "programming", "程序题": "programming",
    }

    async def scan_type_navigation(self) -> list[dict]:
        """
        扫描左侧栏/顶部的题型标签。
        返回: [{label, type, active, element}, ...]
        """
        tabs = []

        def classify(text: str) -> str:
            for cn, en in self.TYPE_NAME_MAP.items():
                if cn in text:
                    return en
            return "unknown"

        # 策略1: Ant Design Tabs
        try:
            els = self.page.locator('.ant-tabs-tab, [role="tab"]')
            cnt = await els.count()
            for i in range(cnt):
                try:
                    el = els.nth(i)
                    txt = (await el.text_content() or "").strip()
                    ptype = classify(txt)
                    if ptype == "unknown":
                        continue
                    is_active = "ant-tabs-tab-active" in (
                        await el.get_attribute("class") or ""
                    )
                    tabs.append({
                        "label": txt, "type": ptype, "active": is_active,
                        "element": el,
                    })
                except Exception:
                    pass
        except Exception:
            pass

        # 策略2: 侧边栏菜单项
        if not tabs:
            try:
                els = self.page.locator(
                    '.ant-menu-item, [class*="menu-item"], '
                    '[class*="sidebar-item"], [class*="nav-item"], '
                    '[class*="step"]'
                )
                cnt = await els.count()
                for i in range(cnt):
                    try:
                        el = els.nth(i)
                        txt = (await el.text_content() or "").strip()
                        ptype = classify(txt)
                        if ptype == "unknown" or len(txt) > 30:
                            continue
                        cls = (await el.get_attribute("class") or "").lower()
                        is_active = any(
                            w in cls for w in ["active", "selected", "current"]
                        )
                        tabs.append({
                            "label": txt, "type": ptype, "active": is_active,
                            "element": el,
                        })
                    except Exception:
                        pass
            except Exception:
                pass

        # 策略3: 按钮形式
        if not tabs:
            try:
                els = self.page.locator(
                    'button[class*="tab"], button[class*="nav"], '
                    'a[class*="tab"], a[class*="nav"]'
                )
                cnt = await els.count()
                for i in range(cnt):
                    try:
                        el = els.nth(i)
                        txt = (await el.text_content() or "").strip()
                        ptype = classify(txt)
                        if ptype == "unknown":
                            continue
                        tabs.append({
                            "label": txt, "type": ptype, "active": False,
                            "element": el,
                        })
                    except Exception:
                        pass
            except Exception:
                pass

        # 去重 (按label)
        seen = set()
        uniq = []
        for t in tabs:
            if t["label"] not in seen:
                seen.add(t["label"])
                uniq.append(t)
        return uniq

    async def switch_to_type(self, tab: dict) -> bool:
        """点击题型标签切换到该题型"""
        try:
            el = tab["element"]
            await el.scroll_into_view_if_needed()
            await asyncio.sleep(random.uniform(0.3, 0.7))
            await el.click()
            await asyncio.sleep(random.uniform(1.5, 3.5))
            log(f"切换题型 → {tab['label']}")
            return True
        except Exception as e:
            log(f"切换题型失败: {e}", "WARN")
            return False


# ============================================================
# 题型处理器
# ============================================================
class ProblemHandler:
    """检测题型 + 提取/填入答案"""

    def __init__(self, page: Page, cache: AnswerCache,
                 traffic: TrafficCapture, typer: HumanTyper):
        self.page = page
        self.cache = cache
        self.traffic = traffic
        self.typer = typer

    def detect_type(self) -> str:
        try:
            if self.page.locator(".fillInTheBlankBody_U6tKt").count():
                return "fib"
            if self.page.locator('[data-e2e="code-editor-input"]').count():
                return "programming"
            if self.page.locator('input[type="radio"]').count():
                return "choice"
            if self.page.locator('input[type="checkbox"]').count() >= 2:
                return "choice_multi"
        except Exception:
            pass
        return "unknown"

    # ==================== FIB 题目组提取 ====================
    async def _get_fib_groups(self) -> list[dict]:
        """提取当前页所有填空题组"""
        groups = []
        try:
            fibs = self.page.locator(".fillInTheBlankBody_U6tKt")
            cnt = await fibs.count()
        except Exception:
            return groups

        for i in range(cnt):
            try:
                body = fibs.nth(i)
                inputs = body.locator('input[type="text"], input:not([type])')
                inp_cnt = await inputs.count()
                if inp_cnt == 0:
                    continue
                code = ""
                try:
                    cm = body.locator(".cm-content")
                    if await cm.count():
                        code = (await cm.text_content() or "")
                except Exception:
                    pass
                if not code:
                    try:
                        ha = body.locator(".hyphens-auto")
                        if await ha.count():
                            code = (await ha.text_content() or "")
                    except Exception:
                        pass
                if not code:
                    code = (await body.text_content() or "")
                code = re.sub(r"\d+\s*分", "___", code or "").strip()
                if not code:
                    continue
                title = f"题{i + 1}"
                try:
                    lbl = body.locator('[class*="label_SAJM8"]')
                    if await lbl.count():
                        title = (await lbl.first.text_content() or "").strip()
                except Exception:
                    pass
                groups.append({
                    "title": title, "code": code, "inputs": inputs,
                    "input_count": inp_cnt,
                    "key": qkey(code),
                })
            except Exception:
                continue
        return groups

    # ==================== 选择题组提取 ====================
    async def _get_choice_groups(self) -> list[dict]:
        """提取当前页所有选择/判断题目组"""
        groups = []
        LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
        all_inputs = []
        for sel in ['input[type="radio"]', 'input[type="checkbox"]']:
            try:
                loc = self.page.locator(sel)
                cnt = await loc.count()
                for i in range(cnt):
                    all_inputs.append(loc.nth(i))
            except Exception:
                pass
        if not all_inputs:
            return groups

        gmap: dict[str, list] = {}
        for inp in all_inputs:
            try:
                name = (await inp.get_attribute("name")) or f"__{id(inp)}"
            except Exception:
                name = f"__{id(inp)}"
            gmap.setdefault(name, []).append(inp)

        for name, members in gmap.items():
            if len(members) < 2:
                continue
            is_multi = False
            try:
                is_multi = ((await members[0].get_attribute("type") or "")
                            == "checkbox")
            except Exception:
                pass
            options = []
            for oi, inp in enumerate(members):
                try:
                    text = await inp.evaluate("""el => {
                        let l = el.id?document.querySelector('label[for="'+el.id+'"]'):null;
                        if(l) return l.textContent.trim();
                        let p=el.closest('label'); if(p) return p.textContent.trim();
                        let n=el.nextElementSibling;
                        if(n&&/SPAN|LABEL/.test(n.tagName)) return n.textContent.trim();
                        return (el.parentElement?.textContent||'').trim().substring(0,200);
                    }""")
                except Exception:
                    text = ""
                letter = LETTERS[oi] if oi < 26 else str(oi + 1)
                m = re.match(r"^\s*([A-Z])\s*[\.\)\)、:：]", text or "")
                if m:
                    letter = m.group(1)
                options.append({
                    "letter": letter, "text": (text or "")[:200],
                    "element": inp,
                })
            q_text = ""
            try:
                p = members[0].locator("..")
                for _ in range(8):
                    divs = p.locator("div, p, span")
                    for d in range(await divs.count()):
                        t = (await divs.nth(d).text_content() or "").strip()
                        if 20 < len(t) < 5000:
                            q_text = t
                            break
                    if q_text:
                        break
                    p = p.locator("..")
            except Exception:
                pass
            gtype = "multi" if is_multi else "single"
            if not is_multi and len(options) == 2:
                t0 = re.sub(r"\s+", "", options[0]["text"]).lower()
                t1 = re.sub(r"\s+", "", options[1]["text"]).lower()
                if t0 in {"正确", "错误", "对", "错", "是", "否",
                           "true", "false", "yes", "no", "√", "×"} \
                   and t1 in {"正确", "错误", "对", "错", "是", "否",
                               "true", "false", "yes", "no", "√", "×"}:
                    gtype = "judge"
            groups.append({
                "type": gtype, "question": q_text, "options": options,
                "is_multi": gtype == "multi",
                "key": qkey(q_text),
            })
        return groups

    # ==================== 保存 ====================
    async def save(self):
        try:
            btn = self.page.locator("button", has_text="保存")
            if await btn.count() == 0:
                btn = self.page.get_by_text("保存")
            if await btn.count() > 0:
                await self.typer.click(btn.first)
                log("保存", "HIT")
                return True
        except Exception:
            pass
        return False

    # ==================== 提交 ====================
    async def submit(self):
        try:
            btn = self.page.locator("button", has_text="提交本题作答")
            if await btn.count() == 0:
                btn = self.page.locator("button", has_text="提交")
            if await btn.count() > 0:
                await self.typer.click(btn.first)
                log("提交", "HIT")
                return True
        except Exception:
            pass
        return False

    async def next_problem(self):
        try:
            btn = self.page.locator("button", has_text="下一题")
            if await btn.count() > 0:
                await self.typer.click(btn.first)
                return True
        except Exception:
            pass
        return False

    # ==================== 从 DOM 提取正确答案 ====================
    async def extract_correct_from_dom(self) -> Optional[dict]:
        """
        保存/提交之后, PTA 通常会给正确项加绿色, 错误项加红色。
        遍历所有选项/输入框, 找到标记为正确的。
        """
        answers = {}

        # --- 填空题: 找绿色输入框 ---
        try:
            fib_inputs = self.page.locator('.fillInTheBlankBody_U6tKt input[type="text"], '
                                           '.fillInTheBlankBody_U6tKt input:not([type])')
            fc = await fib_inputs.count()
            fib_answers = []
            for i in range(fc):
                inp = fib_inputs.nth(i)
                status = await inp.evaluate(js_correct_check())
                val = (await inp.input_value()).strip()
                if status == "CORRECT":
                    fib_answers.append(val)
                elif status == "WRONG":
                    fib_answers.append(f"__WRONG__{val}")  # 标记错误
                else:
                    fib_answers.append(val)
            if fib_answers:
                answers["fib"] = fib_answers
        except Exception:
            pass

        # --- 选择/判断: 找绿色选项 ---
        try:
            for sel in ['input[type="radio"]', 'input[type="checkbox"]']:
                opts = self.page.locator(sel)
                oc = await opts.count()
                choice_answers = []
                for i in range(oc):
                    inp = opts.nth(i)
                    status = await inp.evaluate(js_correct_check())
                    if status == "CORRECT":
                        # 提取选项字母
                        letter = await inp.evaluate("""el => {
                            let lbl = el.id ? document.querySelector('label[for="'+el.id+'"]') : null;
                            if (lbl) return lbl.textContent.trim().charAt(0);
                            let p = el.closest('label');
                            if (p) return p.textContent.trim().charAt(0);
                            let next = el.nextElementSibling;
                            if (next) return next.textContent.trim().charAt(0);
                            return '';
                        }""")
                        choice_answers.append(letter or "?")
                    elif status == "WRONG":
                        pass  # 错误的不记录
                if choice_answers:
                    answers["choice"] = choice_answers
        except Exception:
            pass

        # --- 编程题: 找 AC 结果 ---
        try:
            result_el = self.page.locator('[class*="result"], [class*="judge"], '
                                          '[class*="verdict"], [class*="status"]')
            if await result_el.count() > 0:
                txt = (await result_el.first.text_content() or "").strip()[:200]
                if re.search(r"答案正确|Accepted|AC|通过|全部正确", txt):
                    # AC了! 当前编辑器里的代码就是正确答案
                    editor = self.page.locator('[data-e2e="code-editor-input"] .cm-content')
                    if await editor.count() > 0:
                        code = (await editor.first.text_content() or "").strip()
                        if code:
                            answers["programming"] = code
        except Exception:
            pass

        return answers if answers else None

    # ==================== 处理一道题 ====================
    async def process_one_problem(self, problem: dict) -> bool:
        """处理单道题, 返回是否成功获取/填入答案"""
        ptype = self.detect_type()
        log(f"题型: {ptype} | {problem.get('name', '')[:50]}")

        # 提取题目文本用于缓存key
        q_text = await self._extract_question_text(ptype)
        qk = qkey(q_text)

        # 1. 查缓存
        cached = self.cache.get(qk)
        if cached:
            log(f"缓存命中!", "HIT")
            await self._apply_cached(ptype, cached)
            return True

        # 2. 查网络截获
        api_ans = self.traffic.find(q_text)
        if api_ans:
            log(f"API截获!", "HIT")
            self.cache.set(qk, api_ans, ptype, q_text)
            await self._apply_cached(ptype, api_ans)
            return True

        # 3. DOM纠错 (先盲填 → 保存 → 提取正确 → 重填)
        log("走DOM纠错...", "WARN")
        await self._blind_fill(ptype)
        await asyncio.sleep(random.uniform(0.3, 0.8))

        if ptype == "programming":
            await self.submit()
        else:
            await self.save()

        # 等待反馈
        await asyncio.sleep(random.uniform(2.0, 4.5))

        correct = await self.extract_correct_from_dom()
        if correct:
            log(f"DOM提取成功: {str(correct)[:100]}", "HIT")
            ans_str = json.dumps(correct, ensure_ascii=False)
            self.cache.set(qk, ans_str, ptype, q_text)
            # 重填
            await self._apply_dom_correct(ptype, correct)
            return True

        log("DOM纠错失败", "ERR")
        return False

    async def _extract_question_text(self, ptype: str) -> str:
        """提取当前题目的文本内容"""
        if ptype == "fib":
            try:
                body = self.page.locator(".fillInTheBlankBody_U6tKt").first
                cm = body.locator(".cm-content")
                if await cm.count():
                    return (await cm.text_content() or "")[:500]
                ha = body.locator(".hyphens-auto")
                if await ha.count():
                    return (await ha.text_content() or "")[:500]
                return (await body.text_content() or "")[:500]
            except Exception:
                pass
        elif ptype in ("choice", "choice_multi"):
            try:
                # 找最近的包含大段文本的祖先
                radio = self.page.locator('input[type="radio"]').first
                if await radio.count():
                    parent = radio.locator("..")
                    for _ in range(8):
                        txt = (await parent.text_content() or "").strip()
                        if 30 < len(txt) < 3000:
                            return txt[:500]
                        parent = parent.locator("..")
            except Exception:
                pass
        elif ptype == "programming":
            try:
                ea = self.page.locator('[data-e2e="code-editor-input"]')
                if await ea.count():
                    p = ea.locator("..")
                    for _ in range(10):
                        divs = p.locator("div, section")
                        for i in range(await divs.count()):
                            t = (await divs.nth(i).text_content() or "").strip()
                            if "输入" in t and "输出" in t and len(t) > 80:
                                return t[:500]
                        p = p.locator("..")
            except Exception:
                pass

        # 回退: 整个 visible 区域
        try:
            return (await self.page.locator("main").text_content() or "")[:500]
        except Exception:
            return ""

    async def _blind_fill(self, ptype: str):
        """盲填: 用猜测试探答案"""
        if ptype == "fib":
            guesses = ["0", "i", "n", "NULL", "sum", "int", "return", "a", "1"]
            inputs = self.page.locator('.fillInTheBlankBody_U6tKt input[type="text"], '
                                       '.fillInTheBlankBody_U6tKt input:not([type])')
            cnt = await inputs.count()
            for i in range(cnt):
                try:
                    await inputs.nth(i).fill(guesses[i % len(guesses)])
                except Exception:
                    pass
                await asyncio.sleep(random.uniform(0.02, 0.08))
        elif ptype in ("choice", "choice_multi"):
            # 选第一个选项
            for sel in ['input[type="radio"]', 'input[type="checkbox"]']:
                opts = self.page.locator(sel)
                if await opts.count() > 0:
                    try:
                        await self.typer.click(opts.first)
                    except Exception:
                        pass
                    break
        elif ptype == "programming":
            # 填一个简单的假代码
            try:
                editor = self.page.locator('[data-e2e="code-editor-input"] .cm-content')
                if await editor.count():
                    await editor.first.click()
                    await self.page.keyboard.press("Control+a")
                    await self.page.keyboard.press("Backspace")
                    await self.page.keyboard.type(
                        "int main(){\n    return 0;\n}", delay=30
                    )
            except Exception:
                pass

    async def _apply_cached(self, ptype: str, cached: str):
        """应用缓存的答案"""
        try:
            data = json.loads(cached)
        except Exception:
            data = cached

        if ptype == "fib":
            values = data.get("fib", []) if isinstance(data, dict) else str(data).split("\n")
            inputs = self.page.locator('.fillInTheBlankBody_U6tKt input[type="text"], '
                                       '.fillInTheBlankBody_U6tKt input:not([type])')
            cnt = await inputs.count()
            n = min(cnt, len(values))
            for i in range(n):
                try:
                    v = str(values[i]).replace("__WRONG__", "")
                    await self.typer.fill_input(inputs.nth(i), v)
                except Exception:
                    pass
            log(f"填入 {n}/{cnt} 空")
        elif ptype in ("choice", "choice_multi"):
            letters = data.get("choice", []) if isinstance(data, dict) else list(str(data))
            for sel in ['input[type="radio"]', 'input[type="checkbox"]']:
                opts = self.page.locator(sel)
                oc = await opts.count()
                for i in range(oc):
                    try:
                        inp = opts.nth(i)
                        lbl = inp.locator("..")
                        txt = (await lbl.text_content() or "").strip()
                        letter = txt[0] if txt else ""
                        if letter in letters:
                            await self.typer.click(inp)
                            await asyncio.sleep(random.uniform(0.1, 0.25))
                    except Exception:
                        pass
        elif ptype == "programming":
            code = data.get("programming", "") if isinstance(data, dict) else str(data)
            if code:
                editor = self.page.locator('[data-e2e="code-editor-input"] .cm-content')
                if await editor.count():
                    await editor.first.click()
                    await self.page.keyboard.press("Control+a")
                    await self.page.keyboard.press("Backspace")
                    await self.typer.type_text(code)

    async def _apply_dom_correct(self, ptype: str, correct: dict):
        """应用 DOM 提取的正确答案"""
        ans_str = json.dumps(correct, ensure_ascii=False)
        await self._apply_cached(ptype, ans_str)

    # ==================== 批量处理当前可见题目 ====================
    async def process_current_visible(self, ptype: str):
        """
        处理当前页面所有可见题目 (同一题型可能有多题在同一页)。
        - 填空题: 一组 fillInTheBlankBody 算一题
        - 选择题: 一组 radio/checkbox 算一题
        - 编程题: 一个编辑器算一题
        """
        if ptype == "fib":
            groups = await self._get_fib_groups()
            if not groups:
                log("未检测到填空题", "WARN")
                return
            log(f"检测到 {len(groups)} 道填空题")
            for gi, g in enumerate(groups):
                log(f"--- 填空 {gi+1}/{len(groups)}: {g['title']} ---")
                await self._process_one_fib_group(g)
                if gi < len(groups) - 1:
                    await asyncio.sleep(random.uniform(1.5, 3.5))
            await self.save()

        elif ptype in ("choice", "choice_multi", "judge"):
            groups = await self._get_choice_groups()
            if not groups:
                log("未检测到选择题", "WARN")
                return
            sc = sum(1 for g in groups if g["type"] == "single")
            mc = sum(1 for g in groups if g["type"] == "multi")
            jc = sum(1 for g in groups if g["type"] == "judge")
            log(f"检测到 {len(groups)} 道 (单选:{sc} 多选:{mc} 判断:{jc})")
            for gi, g in enumerate(groups):
                tn = {"single": "单选", "multi": "多选", "judge": "判断"}[g["type"]]
                log(f"--- {tn} {gi+1}/{len(groups)} ---")
                await self._process_one_choice_group(g)
                if gi < len(groups) - 1:
                    await asyncio.sleep(random.uniform(1.5, 3.5))
            await self.save()

        elif ptype == "programming":
            await self._process_one_programming()
            await self.submit()

    # ---- 单道填空题 (被 process_current_visible 调用) ----
    async def _process_one_fib_group(self, group: dict):
        """处理一组填空题 (一组 = 一道题)"""
        qk = group.get("key", qkey(group["code"]))

        # 缓存
        cached = self.cache.get(qk)
        if cached:
            log("缓存命中", "HIT")
            await self._apply_fib_answer(group, cached)
            return

        # API
        api_ans = self.traffic.find(group["code"])
        if api_ans:
            log("API截获", "HIT")
            self.cache.set(qk, api_ans, "fib", group["code"][:200])
            await self._apply_fib_answer(group, api_ans)
            return

        # DOM纠错
        log("DOM纠错...", "WARN")
        await self._fib_dom_correct(group)

    async def _apply_fib_answer(self, group: dict, answer: str):
        lines = [l.strip() for l in str(answer).split("\n") if l.strip()]
        n = min(group["input_count"], len(lines))
        for i in range(n):
            try:
                v = str(lines[i]).replace("__WRONG__", "").strip()
                await self.typer.fill_input(group["inputs"].nth(i), v)
            except Exception:
                pass
        log(f"填入 {n}/{group['input_count']}")

    # ---- 单道选择题 (被 process_current_visible 调用) ----
    async def _process_one_choice_group(self, group: dict):
        """处理一组选择/判断题"""
        qk = group.get("key", qkey(group["question"]))

        cached = self.cache.get(qk)
        if cached:
            log("缓存命中", "HIT")
            await self._apply_choice(group, cached)
            return

        log("DOM纠错...", "WARN")
        await self._choice_dom_correct(group)

    # ---- 单道编程题 ----
    async def _process_one_programming(self):
        q_text = await self._extract_question_text("programming")
        qk = qkey(q_text)

        cached = self.cache.get(qk)
        if cached:
            log("缓存命中", "HIT")
            await self._fill_code(cached)
            return

        cached2 = self.cache.get(qkey(await self._get_prog_title()))
        if cached2:
            log("缓存命中(标题)", "HIT")
            await self._fill_code(cached2)
            return

        log("编程题需手动或AI", "WARN")

    async def _get_prog_title(self) -> str:
        try:
            el = self.page.locator('[class*="label_SAJM8"]')
            if await el.count():
                return (await el.first.text_content() or "").strip()
        except Exception:
            pass
        return ""


# ============================================================
# 主控制器
# ============================================================
class PintiaBot:
    def __init__(self):
        self.cache = AnswerCache()
        self.traffic = TrafficCapture()
        self._pw = None
        self.browser: Optional[Browser] = None
        self.context: Optional[BrowserContext] = None
        self.page: Optional[Page] = None
        self._running = False

    async def start(self):
        log("启动浏览器...")
        self._pw = await async_playwright().start()

        # 尝试加载登录态
        storage_state = None
        if STATE_PATH.exists():
            try:
                storage_state = str(STATE_PATH)
                log("已加载登录态")
            except Exception:
                pass

        self.context = await self._pw.chromium.launch_persistent_context(
            user_data_dir=str(HERE / "browser_data"),
            headless=False,
            args=[
                "--disable-blink-features=AutomationControlled",
                "--disable-infobars",
                "--no-sandbox",
                "--window-size=1400,900",
            ],
            viewport={"width": random.randint(1300, 1500),
                      "height": random.randint(800, 1000)},
            user_agent=(
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                f"Chrome/{random.randint(120, 128)}.0.0.0 Safari/537.36"
            ),
            locale="zh-CN",
            timezone_id="Asia/Shanghai",
        )

        # 反检测
        await self.context.add_init_script("""
            Object.defineProperty(navigator, 'webdriver', {get:()=>false});
            Object.defineProperty(navigator, 'plugins', {get:()=>[1,2,3,4,5]});
            window.chrome = {runtime:{}, loadTimes(){}, csi(){}, app:{}};
        """)

        # 使用第一个 page (persistent context 自动创建)
        pages = self.context.pages
        self.page = pages[0] if pages else await self.context.new_page()

        # 安装网络抓包
        self.traffic.setup(self.page)

        self.typer = HumanTyper(self.page)
        self.scanner = ProblemSetScanner(self.page)
        self.handler = ProblemHandler(self.page, self.cache,
                                      self.traffic, self.typer)

        log(f"就绪 | 缓存:{self.cache.count}条", "HIT")
        self._running = True

        # 监听新页面 (popup/新标签)
        self.context.on("page", lambda p: self.traffic.setup(p))

    async def navigate(self, url: str):
        await self.page.goto(url, wait_until="domcontentloaded",
                             timeout=30000)
        await asyncio.sleep(random.uniform(2.0, 4.0))

    async def wait_for_login(self, timeout: int = 300):
        """等待用户登录 → 检测页面是否跳转到题目相关页面"""
        log("请在浏览器中登录PTA...")
        waited = 0
        while waited < timeout and self._running:
            url = self.page.url
            if "problem-sets" in url or "problems" in url or "exam" in url:
                log("检测到题目页面!", "HIT")
                return True
            # 也检测登录表单是否消失
            login_form = self.page.locator('input[type="password"]')
            if await login_form.count() == 0:
                # 没有密码框, 可能已登录
                if "pintia.cn" in url and "login" not in url.lower():
                    log("疑似已登录")
                    return True
            await asyncio.sleep(2)
            waited += 2
        return False

    async def auto_scan_and_fill(self):
        """
        核心流程:
          1. 导航到「题目集」标签页
          2. 扫描所有题目集, 解析进度 → 只取未完成的
          3. 进入未完成的题目集, 扫描题目列表 → 只做未完成的
          4. 逐题处理 (缓存 > API > DOM纠错)
        """
        # ===== 第0步: 确保在正确页面 =====
        current_url = self.page.url
        log(f"当前页面: {current_url[:100]}")

        # 如果不在题目相关页面, 尝试导航到题目集
        if "problem-sets" not in current_url and "problems" not in current_url:
            log("导航到题目集...")
            ok = await self.scanner.goto_problem_sets_tab()
            if not ok:
                log("未找到「题目集」入口, 请手动点击侧边栏或导航中的「题目集」", "WARN")
                log("点击后输入 'go' 继续")
                return
            await asyncio.sleep(random.uniform(2, 4))

        # ===== 第1步: 扫描题目集列表 =====
        log("扫描题目集...")
        sets = await self.scanner.list_problem_sets()

        if not sets:
            log("未扫描到题目集, 可能已在题目集内部, 跳到题目扫描", "WARN")
            await self._process_problems_in_current_set()
            return

        # 分类统计
        done_sets = [s for s in sets if s.get("is_done")]
        todo_sets = [s for s in sets if not s.get("is_done")]

        log(f"题目集: 共{len(sets)}个 | 已完成{len(done_sets)} | 待做{len(todo_sets)}")
        for s in sets:
            mark = "✓" if s.get("is_done") else "○"
            prog = s.get("progress_text", "?")
            log(f"  {mark} [{prog}] {s['name'][:50]}")

        if not todo_sets:
            log("所有题目集已完成!", "HIT")
            return

        # ===== 第2步: 逐个进入未完成的题目集 =====
        for si, pset in enumerate(todo_sets):
            log(f"\n{'='*50}")
            log(f"题目集 [{si+1}/{len(todo_sets)}] {pset['name'][:50]}")
            log(f"进度: {pset.get('progress_text', '?')}")
            log(f"{'='*50}")

            # 进入题目集
            await self.navigate(pset["url"])
            await asyncio.sleep(random.uniform(2, 4))

            # 处理该题目集内的题目
            await self._process_problems_in_current_set()

            # 返回题目集列表
            if si < len(todo_sets) - 1:
                try:
                    await self.page.go_back()
                    await asyncio.sleep(random.uniform(2, 4))
                except Exception:
                    pass

        log(f"\n全部题目集处理完毕! 缓存共 {self.cache.count} 条", "HIT")
        log(f"网络日志: {TRAFFIC_LOG}")

    async def _process_problems_in_current_set(self):
        """
        处理当前题目集:
          1. 点击「开始答题」
          2. 扫描左侧栏题型导航 (单选/多选/判断/填空/编程)
          3. 逐题型 → 逐题处理
        """
        # ---- 第1步: 点击开始答题 ----
        log("查找「开始答题」按钮...")
        started = False
        for text in ["开始答题", "开始", "进入答题", "继续答题", "开始做题"]:
            try:
                btn = self.page.locator("button", has_text=text)
                if await btn.count() > 0:
                    await self.typer.click(btn.first)
                    log(f"点击「{text}」", "HIT")
                    await asyncio.sleep(random.uniform(2.5, 4.5))
                    started = True
                    break
            except Exception:
                pass
        if not started:
            # 尝试链接形式
            for text in ["开始答题", "进入答题"]:
                try:
                    link = self.page.get_by_text(text)
                    if await link.count() > 0:
                        await self.typer.click(link.first)
                        log(f"点击「{text}」", "HIT")
                        await asyncio.sleep(random.uniform(2.5, 4.5))
                        started = True
                        break
                except Exception:
                    pass

        if not started:
            log("未找到「开始答题」, 假设已进入答题界面", "WARN")

        # ---- 第2步: 扫描左侧题型导航 ----
        type_tabs = await self.scanner.scan_type_navigation()
        if not type_tabs:
            log("未找到题型导航, 尝试直接处理当前页面", "WARN")
            await self.handler.process_one_problem({"name": "当前题目"})
            return

        log(f"题型导航: {len(type_tabs)} 个")
        for t in type_tabs:
            active = "●" if t.get("active") else "○"
            log(f"  {active} {t['label']} ({t['type']})")

        # ---- 第3步: 逐题型处理 ----
        for ti, ttab in enumerate(type_tabs):
            type_name = ttab["label"]
            ptype = ttab["type"]
            log(f"\n{'='*45}")
            log(f"题型 [{ti+1}/{len(type_tabs)}] {type_name} ({ptype})")
            log(f"{'='*45}")

            # 切换到该题型 (如果还没激活)
            if not ttab.get("active"):
                ok = await self.scanner.switch_to_type(ttab)
                if not ok:
                    log(f"无法切换到 {type_name}", "WARN")
                    continue
                # 重新扫描题型状态
                type_tabs = await self.scanner.scan_type_navigation()

            # 检测当前页面实际题目
            await asyncio.sleep(random.uniform(1.0, 2.0))

            # 处理当前可见的题目
            await self.handler.process_current_visible(ptype)

            # 题型之间的停顿
            if ti < len(type_tabs) - 1:
                await asyncio.sleep(random.uniform(1.5, 3.0))

        # 最终保存
        await self.handler.save()
        log("本题目集处理完毕", "HIT")

    async def interactive(self):
        """交互模式"""
        log("=" * 50)
        log("命令: go=自动扫描答题  url <网址>=跳转  stat=统计  quit=退出")
        log(f"网络日志: {TRAFFIC_LOG}")
        log("=" * 50)

        import threading
        main_loop = asyncio.get_running_loop()

        def cmd_loop(loop):
            while self._running:
                try:
                    raw = input("> ").strip()
                except (EOFError, KeyboardInterrupt):
                    break
                if not raw:
                    continue

                async def dispatch():
                    try:
                        if raw == "go":
                            await self.auto_scan_and_fill()
                        elif raw.startswith("url "):
                            await self.navigate(raw[4:].strip())
                        elif raw == "stat":
                            log(f"缓存:{self.cache.count} | {self.traffic.stats()}")
                            log(f"网络日志: {TRAFFIC_LOG}")
                        elif raw == "quit":
                            self._running = False
                        else:
                            log(f"未知命令: {raw}", "WARN")
                    except Exception as e:
                        log(f"错误: {e}", "ERR")
                        traceback.print_exc()

                if raw == "quit":
                    self._running = False
                    break
                asyncio.run_coroutine_threadsafe(dispatch(), loop)

        threading.Thread(target=cmd_loop, args=(main_loop,), daemon=True).start()
        while self._running:
            await asyncio.sleep(0.5)

    async def stop(self):
        self._running = False
        self.traffic.close()
        self.cache.close()
        try:
            if self.context:
                await self.context.close()
        except Exception:
            pass
        log("已关闭")


# ============================================================
# 入口
# ============================================================
async def main():
    import argparse
    p = argparse.ArgumentParser(description="Pintia Auto v16")
    p.add_argument("--url", default="https://pintia.cn/home",
                   help="起始URL (默认PTA首页)")
    p.add_argument("-i", "--interactive", action="store_true",
                   default=True, help="交互模式")
    args = p.parse_args()

    bot = PintiaBot()
    try:
        await bot.start()
        await bot.navigate(args.url)
        await bot.wait_for_login()

        if args.interactive:
            await bot.interactive()
        else:
            await bot.auto_scan_and_fill()
            await asyncio.sleep(5)

    except KeyboardInterrupt:
        log("中断")
    except Exception as e:
        log(f"异常: {e}", "ERR")
        traceback.print_exc()
    finally:
        await bot.stop()


if __name__ == "__main__":
    asyncio.run(main())
