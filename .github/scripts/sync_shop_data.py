#!/usr/bin/env python3
"""shop-data.json이 바뀌면 공개 페이지용 파생 파일 2개를 자동으로 다시 만든다.

- shop-data-lite.json   = shop-data.json에서 sampleOverrides 키만 뺀 dict (키 순서 유지)
- sample-overrides.json = shop-data.json의 sampleOverrides (없으면 {})

두 파일 모두 저장소의 기존 파일과 같은 형식으로 직렬화한다:
minified(separators=(",", ":")), ensure_ascii=False, 끝 개행 없음.
바이트가 실제로 달라진 파일만 커밋하고, 바뀐 게 없으면 아무것도 하지 않는다.
"""
import json
import os
import subprocess
import sys

SRC = "shop-data.json"
LITE = "shop-data-lite.json"
OVR = "sample-overrides.json"
COMMIT_MSG = "shop-data-lite.json 자동 동기화 (shop-data.json 기준) [skip ci]"


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def derive():
    """shop-data.json을 읽어 파생 파일 2개를 갱신하고, 바뀐 파일 이름 목록을 돌려준다."""
    with open(SRC, encoding="utf-8") as f:
        data = json.load(f)
    lite = {k: v for k, v in data.items() if k != "sampleOverrides"}
    targets = [(LITE, dump(lite)), (OVR, dump(data.get("sampleOverrides", {})))]
    changed = []
    for path, content in targets:
        try:
            with open(path, "rb") as f:
                old = f.read()
        except FileNotFoundError:
            old = None
        if old != content:
            with open(path, "wb") as f:
                f.write(content)
            changed.append(path)
    return changed


def run(*args, check=True):
    return subprocess.run(args, check=check, text=True, capture_output=True)


def set_output(key, value):
    out_path = os.environ.get("GITHUB_OUTPUT")
    if out_path:
        with open(out_path, "a", encoding="utf-8") as f:
            f.write("%s=%s\n" % (key, value))
    print("%s=%s" % (key, value))


def main():
    for attempt in (1, 2):
        changed = derive()
        if not changed:
            print("sync-shop-data: 파생 파일 변경 없음")
            return 0
        branch = os.environ.get("GITHUB_REF_NAME") or run("git", "rev-parse", "--abbrev-ref", "HEAD").stdout.strip()
        run("git", "config", "user.name", "github-actions[bot]")
        run("git", "config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")
        run("git", "add", "--", LITE, OVR)
        # 작업 트리 파일이 HEAD와 달라도, 다시 만든 결과가 HEAD와 같으면 커밋할 게 없다.
        if run("git", "diff", "--cached", "--quiet", "--", LITE, OVR, check=False).returncode == 0:
            print("sync-shop-data: 커밋할 변경 없음")
            return 0
        print("sync-shop-data: 갱신 " + ", ".join(changed))
        run("git", "commit", "-m", COMMIT_MSG)
        push = run("git", "push", "origin", "HEAD:refs/heads/" + branch, check=False)
        if push.returncode == 0:
            sha = run("git", "rev-parse", "HEAD").stdout.strip()
            print("sync-shop-data: push 완료 " + sha)
            set_output("pushed", "true")
            set_output("sha", sha)
            return 0
        print("sync-shop-data: push 거부됨 — 방금 커밋을 버리고 최신 원격 기준으로 다시 계산", file=sys.stderr)
        print((push.stderr or "")[-1500:], file=sys.stderr)
        if attempt == 2:
            break
        # 그 사이 원격이 전진했다(예: 관리자 저장). 방금 만든 커밋은 버리고 최신 shop-data.json에서 다시 만든다.
        fetch = run("git", "fetch", "--depth=1", "origin", branch, check=False)
        if fetch.returncode != 0:
            print("sync-shop-data: 원격 재조회 실패", file=sys.stderr)
            print((fetch.stderr or "")[-1000:], file=sys.stderr)
            return 1
        run("git", "reset", "--hard", "FETCH_HEAD")
    print("sync-shop-data: 2회 시도 후에도 push 실패", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
