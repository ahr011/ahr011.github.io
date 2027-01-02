#!/usr/bin/env python3
"""동기화 커밋이 원격에 올라간 뒤 GitHub Pages 레거시 빌드가 걸려 있는지 확인한다.

워크플로가 GITHUB_TOKEN으로 만든 커밋은(GITHUB_TOKEN 푸시는 워크플로를 깨우지 않으므로)
Pages 빌드가 자동으로 걸리지 않을 수 있다. 그래서 잠시 기다려 최신 Pages 빌드를 보고,
그 커밋으로 빌드가 없으면 REST API로 빌드를 요청한다.

필요 권한: pages: write (GITHUB_TOKEN), 환경변수 GITHUB_REPOSITORY / SYNC_SHA / GH_TOKEN.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = "https://api.github.com"
repo = os.environ["GITHUB_REPOSITORY"]
sha = os.environ["SYNC_SHA"]
token = os.environ["GH_TOKEN"]


def api(path, method="GET"):
    req = urllib.request.Request(
        API + "/repos/" + repo + path,
        method=method,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "sync-shop-data-workflow",
        },
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        raw = r.read().decode("utf-8") or "{}"
        return r.status, json.loads(raw)


def latest_build():
    status, builds = api("/pages/builds?per_page=1")
    if isinstance(builds, list) and builds:
        return builds[0]
    return {}


def main():
    build = latest_build()
    if build.get("commit") == sha:
        print("Pages 빌드가 이미 이 커밋으로 걸려 있음: %s %s" % (build.get("status"), sha[:7]))
        return 0
    # push 직후 자동 Pages 빌드가 큐에 들어오는 시간을 잠깐 기다린다 (최대 25초)
    for _ in range(5):
        time.sleep(5)
        build = latest_build()
        if build.get("commit") == sha:
            print("Pages 빌드 자동 트리거 확인: %s %s" % (build.get("status"), sha[:7]))
            return 0
    try:
        status, new_build = api("/pages/builds", "POST")
        print("Pages 빌드 요청: HTTP %s %s %s" % (status, new_build.get("status"), str(new_build.get("commit") or "")[:7]))
    except urllib.error.HTTPError as e:
        print("Pages 빌드 요청 실패: HTTP %s %s" % (e.code, e.read().decode("utf-8", "replace")[:500]), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
