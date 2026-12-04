#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生产资源探活：逐页拉 HTML → 提取全部 _next/static 资源 → 合并去重 → 逐个校验 HTTP 200。

覆盖多个页面而不是只探首页，因为 Next.js 按路由切 chunk：
/pricing 的 CSS/JS 不会被首页引用，只探首页查不出定价页的资源故障
（2026-12-04 就是 /pricing 的新 CSS 404 x12 才发现问题）。

失败重试 3 轮，每轮间隔 30 秒。页面和资源都连续 3 轮失败才以退出码 1 结束，
GitHub Actions 会把这次 run 标记为失败并给仓库 owner 发邮件。

设计要点：
- 任一页面 451 = Cloudflare 地区封锁（不是故障），跳过该页并计数。
- 全部页面都 451 才判定为"本 runner 被封锁"，输出 warning 正常退出。
- 部分页面 451 但其他页面正常 = 该页被单独封锁，记为 warning 不算故障。
- 页面非 200（且非 451）= 真故障，进入重试。
"""

import re
import sys
import time
import urllib.error
import urllib.request

BASE = "https://thesellermind.com"

# 探活页面：覆盖首页、定价、博客、工具区、引流落地页，
# 这些路由分属不同 chunk 分组，能最大程度暴露"某个页面引用了不存在的资源"。
PAGES = [
    "/",
    "/pricing",
    "/blog",
    "/tools",
    "/tools/etsy-tag-generator",
    "/tools/fee-calculator",
    "/free-etsy-seo-checker",
    "/etsy-seo",
]

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
ASSET_RE = re.compile(r'(?:src|href)="([^"]*_next/static/[^"]+\.(?:js|css))"')
ROUNDS = 3
INTERVAL = 30
MAX_ASSETS = 60
TIMEOUT = 30


def get(url):
    """返回 (status_code, body_bytes)。网络异常统一返回 (-1, 错误信息)。"""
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
    except Exception as exc:  # noqa: BLE001
        return -1, str(exc).encode("utf-8", "ignore")


def fetch_pages():
    """抓所有页面，返回 (assets_set, failed_pages, blocked_pages)。"""
    assets = set()
    failed = []
    blocked = []

    for path in PAGES:
        status, body = get(BASE + path)
        if status == 451:
            blocked.append(path)
            print("  [451] %s （地区封锁，跳过）" % path)
            continue
        if status != 200:
            failed.append((path, status))
            print("  [%s] %s" % (status, path))
            continue

        found = ASSET_RE.findall(body.decode("utf-8", "ignore"))
        for ref in found:
            assets.add(ref if ref.startswith("http") else BASE + ref)
        print("  [200] %s → %d 个资源引用" % (path, len(found)))

    return assets, failed, blocked


def retry_pages(failed):
    """对失败页面重试，返回仍未恢复的页面列表。"""
    pending = failed
    for rnd in range(1, ROUNDS + 1):
        if not pending:
            return []
        print("页面重试第 %d 轮（%d 个）…" % (rnd, len(pending)))
        still = []
        for path, _ in pending:
            status, _ = get(BASE + path)
            if status != 200 and status != 451:
                still.append((path, status))
        if not still:
            print("页面第 %d 轮全部恢复" % rnd)
            return []
        pending = still
        if rnd < ROUNDS:
            time.sleep(INTERVAL)
    return pending


def probe_assets(assets):
    """逐资源校验 200，失败重试。返回仍未恢复的资源列表。"""
    pending = assets
    for rnd in range(1, ROUNDS + 1):
        bad = []
        for url in pending:
            status, _ = get(url)
            if status != 200:
                bad.append((url, status))

        if not bad:
            print("资源第 %d 轮：%d 个全部 200" % (rnd, len(pending)))
            return []

        print("资源第 %d 轮：%d/%d 个失败" % (rnd, len(bad), len(pending)))
        for url, status in bad[:10]:
            print("  [%s] %s" % (status, url))

        pending = [url for url, _ in bad]
        if rnd < ROUNDS:
            time.sleep(INTERVAL)
    return pending


def main():
    print("探活 %d 个页面…" % len(PAGES))
    assets, failed_pages, blocked = fetch_pages()

    if len(blocked) == len(PAGES):
        print("::warning::全部页面返回 451（Cloudflare 地区封锁），本 runner 无法探活")
        return 0

    if blocked:
        print("::warning::%d 个页面被地区封锁跳过：%s" % (len(blocked), ", ".join(blocked)))

    if failed_pages:
        failed_pages = retry_pages(failed_pages)

    asset_list = sorted(assets)[:MAX_ASSETS]
    print("合并去重后共 %d 个静态资源（上限 %d）" % (len(assets), MAX_ASSETS))

    bad_assets = probe_assets(asset_list) if asset_list else []

    ok = True
    if failed_pages:
        print("::error::%d 个页面连续 %d 轮不可用" % (len(failed_pages), ROUNDS))
        for path, status in failed_pages[:10]:
            print("  [%s] %s" % (status, path))
        ok = False

    if bad_assets:
        print("::error::%d 个静态资源连续 %d 轮失败" % (len(bad_assets), ROUNDS))
        for url in bad_assets[:10]:
            print("  %s" % url)
        ok = False

    if ok:
        print("全部通过：%d 个页面 + %d 个资源" % (len(PAGES) - len(blocked), len(asset_list)))
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
