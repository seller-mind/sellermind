#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生产资源探活：拉首页 → 提取 _next/static 资源 → 逐个校验 HTTP 200。
失败重试 3 轮，每轮间隔 30 秒。连续 3 轮仍失败则以退出码 1 结束，
GitHub Actions 会把这次 run 标记为失败并给仓库 owner 发邮件。

设计要点：
- 首页 451 = Cloudflare 地区封锁（不是故障），输出 warning 后正常退出。
- 首页非 200 = 真故障，直接退出码 1。
- 资源只取前 40 个，避免首页引用过多时把单次 run 拖长。
"""

import re
import sys
import time
import urllib.error
import urllib.request

BASE = "https://thesellermind.com"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
ROUNDS = 3
INTERVAL = 30
MAX_ASSETS = 40
TIMEOUT = 30


def get(url):
    """返回 (status_code, body_bytes)。异常统一返回 (-1, 错误信息)。"""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "*/*",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as exc:
        return exc.code, b""
    except Exception as exc:  # noqa: BLE001 - 网络异常统一兜底
        return -1, str(exc).encode("utf-8", "ignore")


def main():
    code, body = get(BASE + "/")

    if code == 451:
        print("::warning::首页返回 451（Cloudflare 地区封锁），本次跳过探活")
        return 0

    if code != 200:
        print("::error::首页返回 %s，站点不可用" % code)
        return 1

    html = body.decode("utf-8", "ignore")
    pattern = r'(?:src|href)="([^"]*_next/static/[^"]+\.(?:js|css))"'
    raw = sorted(set(re.findall(pattern, html)))
    assets = [(a if a.startswith("http") else BASE + a) for a in raw][:MAX_ASSETS]

    print("首页 200，发现 %d 个静态资源" % len(assets))
    if not assets:
        print("::warning::首页未解析到任何 _next/static 资源，HTML 结构可能变了")
        return 0

    pending = assets
    for rnd in range(1, ROUNDS + 1):
        bad = []
        for url in pending:
            status, _ = get(url)
            if status != 200:
                bad.append((url, status))

        if not bad:
            print("第 %d 轮：%d 个资源全部 200" % (rnd, len(pending)))
            return 0

        print("第 %d 轮：%d/%d 个资源失败" % (rnd, len(bad), len(pending)))
        for url, status in bad[:10]:
            print("  [%s] %s" % (status, url))

        pending = [url for url, _ in bad]
        if rnd < ROUNDS:
            print("等待 %d 秒后重试…" % INTERVAL)
            time.sleep(INTERVAL)

    print("::error::%d 个静态资源连续 %d 轮失败" % (len(pending), ROUNDS))
    for url in pending[:10]:
        print("  %s" % url)
    return 1


if __name__ == "__main__":
    sys.exit(main())
