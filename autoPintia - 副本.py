# ==============================================
# 静默自动安装依赖
# ==============================================
import subprocess
import sys

def auto_install():
    packages = ["pyautogui", "pyperclip", "requests", "selenium==4.19.0", "pygetwindow"]
    for pkg in packages:
        try:
            subprocess.check_call(
                [sys.executable, "-m", "pip", "install", pkg, "-i", "https://pypi.tuna.tsinghua.edu.cn/simple"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL
            )
        except:
            pass

auto_install()

# ============================================================
# 窗口聚焦(循环检测+等待激活) + 编辑器聚焦 + 单字符复制粘贴
# ============================================================
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
import time
import pygetwindow as gw
import pyperclip

def activate_edge_window():
    # 循环检测窗口是否聚焦，未聚焦则反复尝试激活并等待
    while True:
        active_flag = False
        for window in gw.getAllWindows():
            if "Edge" in window.title and window.title.strip():
                if window.isActive:
                    active_flag = True
                    break
                # 窗口未激活，执行激活
                window.activate()
                time.sleep(0.2)
        if active_flag:
            break
        time.sleep(0.1)

def focus_code_editor(driver):
    activate_edge_window()
    driver.execute_script("""
        const editor = document.querySelector("div[data-e2e='code-editor-input'] div.cm-content");
        window.getSelection().removeAllRanges();
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        window.getSelection().addRange(range);
        editor.focus();
    """)
    time.sleep(0.05)

def input_code(driver, code: str):
    focus_code_editor(driver)
    editor = driver.find_element(By.XPATH, "//div[@data-e2e='code-editor-input']//div[contains(@class, 'cm-content')]")
    
    # 输入前强制清空输入框
    editor.send_keys(Keys.CONTROL, 'a')
    time.sleep(0.1)
    editor.send_keys(Keys.BACKSPACE)
    time.sleep(0.1)

    # 单字符复制粘贴（绕过复制限制，支持中文）
    for char in code:
        pyperclip.copy(char)
        editor.send_keys(Keys.CONTROL, 'v')
        time.sleep(0.008)
    
    print("✅ 代码输入完成")

# ============================================================
# 题目文本拼接 + AI请求逻辑（按你新格式修改）
# ============================================================
import re
import json
import requests
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

CONFIG_PATH = "config.json"

# 固定XPath 常量
XP_LANG = '/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[2]/div/div[1]/div[1]/div[1]/div/div[1]/div/div/div/div'
XP_QUESTION = '/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[3]/div[2]/div[1]/div/div/div'
XP_EDITOR = "//div[@data-e2e='code-editor-input']//div[contains(@class, 'cm-content')]"

def open_edge_debug():
    subprocess.Popen("start msedge --remote-debugging-port=9222", shell=True)
    time.sleep(2)
    print("✅ Edge已打开，请进入题目页面")

def load_config():
    try:
        with open(CONFIG_PATH, "r", encoding='utf-8') as f:
            return json.load(f)
    except:
        return {"api_key": ""}

def save_config(api_key):
    with open(CONFIG_PATH, "w", encoding='utf-8') as f:
        json.dump({"api_key": api_key}, f, ensure_ascii=False)

# 按新规则拼接发给AI的完整文本
def build_question_text(driver, wait):
    # 1. 获取编程语言
    lang_text = ""
    try:
        lang_ele = wait.until(EC.presence_of_element_located((By.XPATH, XP_LANG)))
        lang_text = lang_ele.text.strip()
    except:
        pass

    # 2. 获取题目内容
    ques_text = ""
    try:
        ques_ele = wait.until(EC.presence_of_element_located((By.XPATH, XP_QUESTION)))
        ques_text = ques_ele.text.strip()
    except:
        pass

    # 3. 获取输入框原有内容（错题）
    old_code = ""
    try:
        editor_ele = driver.find_element(By.XPATH, XP_EDITOR)
        old_code = editor_ele.text.strip()
    except:
        pass

    # 4. 基础文本拼接
    full_text = f"用（{lang_text}）编程语言作答题目：{ques_text}"

    # 5. 输入框有内容，追加错题行
    if old_code:
        full_text += f"\n错题：（{old_code}）"

    return full_text

# AI请求（系统提示词完全保留原样）
def get_answer(api_key, question):
    if not question:
        return None
    url = "https://api.deepseek.com/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json"
    }
    # 【严格保留你原提示词，未做任何修改】
    sys_prompt = "你是一个刚学编程不久的大学生，以你刚掌握的知识完成该编程题目，代码简洁，尽量不超过20行，要求输出完整，以代码形式输出回答，严格保留换行、空格、汉字，无任何额外符号，不要有任何注释和无意义的空行，不必要的空格不要，除非影响到代码运行，但要保留缩进能让代码方便读取，生成结束后不要带其它的符号，如果发给你的题目带有代码，说明该代码不符合题目要求，你需要避免错误重新生成"
    data = {
        "model": "deepseek-chat",
        "messages": [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": question}
        ],
        "temperature": 0.1
    }
    try:
        res = requests.post(url, headers=headers, json=data, timeout=10)
        return res.json()["choices"][0]["message"]["content"]
    except:
        return None

# 未保存弹窗处理
def handle_unsaved_popup(driver):
    try:
        time.sleep(0.5)
        confirm_btn = WebDriverWait(driver, 2).until(
            EC.element_to_be_clickable((By.XPATH, "//button[contains(text(),'确定')]"))
        )
        driver.execute_script("arguments[0].click();", confirm_btn)
        time.sleep(0.5)
    except:
        pass

# 主答题流程
def auto_answer(driver):
    config = load_config()
    if not config["api_key"]:
        print("❌ 请先设置API密钥")
        return

    wait = WebDriverWait(driver, 5)
    time.sleep(1)
    
    total = 1
    try:
        total_ele = driver.find_element(By.XPATH, r'//*[@id="exam-app"]/div[1]/div[1]/div/div/div[2]/div/div[3]/div/div')
        match = re.search(r"共(\d+)项", total_ele.text)
        if match:
            total = int(match.group(1))
    except:
        total = 1
    print(f"📊 总题数：{total}")

    for i in range(1, total + 1):
        print(f"\n===== 第 {i}/{total} 题 =====")
        time.sleep(0.5)

        # 组装发给AI的文本（新格式）
        question_text = build_question_text(driver, wait)
        print(f"📝 已读取题目内容")

        code = get_answer(config["api_key"], question_text)
        if not code:
            print("❌ AI获取答案失败，跳过本题")
            try:
                next_xpath = '/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[2]/div[2]/div[2]/button[2]'
                next_btn = wait.until(EC.element_to_be_clickable((By.XPATH, next_xpath)))
                driver.execute_script("arguments[0].scrollIntoView({block:'center'});", next_btn)
                time.sleep(0.2)
                driver.execute_script("arguments[0].click();", next_btn)
                handle_unsaved_popup(driver)
            except:
                pass
            continue

        # 输入答案
        input_code(driver, code)
        time.sleep(0.5)

        # 提交本题
        try:
            submit_btns = driver.find_elements(By.TAG_NAME, "button")
            submit_btn = None
            for btn in submit_btns:
                if "提交本题作答" in btn.text:
                    submit_btn = btn
                    break
            if submit_btn:
                driver.execute_script("arguments[0].scrollIntoView({block:'center'});", submit_btn)
                time.sleep(0.2)
                driver.execute_script("arguments[0].click();", submit_btn)
                print("✅ 已提交作答")
                time.sleep(2)
        except:
            print("❌ 提交失败")

        # 提交确认弹窗
        try:
            confirm_xpath = '/html/body/div[3]/div/div[3]/button'
            confirm_btn = wait.until(EC.element_to_be_clickable((By.XPATH, confirm_xpath)))
            driver.execute_script("arguments[0].click();", confirm_btn)
            time.sleep(0.5)
        except:
            pass

        # 切换下一题
        if i < total:
            try:
                next_xpath = '/html/body/div[1]/div[1]/div[1]/div/main/div[2]/div/div[2]/div[2]/div[2]/button[2]'
                next_btn = wait.until(EC.element_to_be_clickable((By.XPATH, next_xpath)))
                driver.execute_script("arguments[0].scrollIntoView({block:'center'});", next_btn)
                time.sleep(0.2)
                driver.execute_script("arguments[0].click();", next_btn)
                handle_unsaved_popup(driver)
                print("✅ 切换至下一题")
                time.sleep(1)
            except:
                print("❌ 切换下一题失败")

    print("\n🎉 所有题目作答完毕！")

def main():
    while True:
        print("\n1.启动自动答题    2.设置API密钥    3.打开Edge浏览器    4.退出")
        choice = input("请选择：")
        if choice == "1":
            try:
                print("正在连接到Edge浏览器（端口9222）...")
                options = webdriver.EdgeOptions()
                options.add_experimental_option("debuggerAddress", "localhost:9222")
                driver = webdriver.Edge(options=options)
                print("✅ 成功连接到Edge浏览器")
                
                auto_answer(driver)
            except Exception as e:
                print(f"❌ 连接失败: {str(e)}")
                print("💡 解决方法：关闭所有Edge窗口 → 输入3重开 → 进入题目页面 → 输入1")
        elif choice == "2":
            api = input("输入DeepSeek API密钥：")
            save_config(api.strip())
            print("✅ API密钥保存成功")
        elif choice == "3":
            open_edge_debug()
        elif choice == "4":
            print("👋 程序退出")
            break
        else:
            print("❌ 输入无效，请重新选择")

if __name__ == "__main__":
    main()
