#!/usr/bin/env python3
"""Summarise local Claude Code transcripts into per-day usage for the usage-home mod.

Reads every ~/.claude/projects/**/*.jsonl, caching each file's records by size and
mtime so later runs only re-read what changed. Prints one JSON object on stdout.
"""
import json
import os
import sys
from datetime import datetime

ROOT = os.path.expanduser("~/.claude/projects")
CACHE = os.path.expanduser("~/.claude/usage-home-cache.json")
CACHE_VERSION = 2


def scan_file(path):
    """Return (assistant, prompts) records for one transcript file."""
    assistant = {}
    prompts = []
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if '"timestamp"' not in line:
                continue
            try:
                row = json.loads(line)
            except ValueError:
                continue
            kind = row.get("type")
            ts = row.get("timestamp")
            msg = row.get("message")
            if not ts or not isinstance(msg, dict):
                continue
            session = row.get("sessionId") or ""
            if kind == "assistant":
                usage = msg.get("usage") or {}
                model = msg.get("model") or ""
                if model == "<synthetic>" or not usage:
                    continue
                key = (msg.get("id") or "") + ":" + (row.get("requestId") or "")
                tokens = [
                    usage.get("input_tokens") or 0,
                    usage.get("output_tokens") or 0,
                    usage.get("cache_creation_input_tokens") or 0,
                    usage.get("cache_read_input_tokens") or 0,
                ]
                prev = assistant.get(key)
                # Streamed blocks repeat the usage; the last one carries the final output count.
                if prev is None or tokens[1] >= prev[3][1]:
                    assistant[key] = [ts, session, model, tokens]
            elif kind == "user" and not row.get("isMeta") and not row.get("isSidechain"):
                content = msg.get("content")
                if isinstance(content, list):
                    if any(isinstance(b, dict) and b.get("type") == "tool_result" for b in content):
                        continue
                    text = " ".join(b.get("text", "") for b in content if isinstance(b, dict))
                else:
                    text = content or ""
                if not text.strip() or text.lstrip().startswith("<"):
                    continue
                prompts.append([ts, session])
    return [[k] + v for k, v in assistant.items()], prompts


def load_cache():
    try:
        with open(CACHE, "r") as f:
            data = json.load(f)
        if data.get("v") == CACHE_VERSION:
            return data.get("files", {})
    except (OSError, ValueError):
        pass
    return {}


def local(ts):
    return datetime.fromisoformat(ts.replace("Z", "+00:00")).astimezone()


def main():
    cache = load_cache()
    files = {}
    for dirpath, _, names in os.walk(ROOT):
        for name in names:
            if not name.endswith(".jsonl"):
                continue
            path = os.path.join(dirpath, name)
            try:
                st = os.stat(path)
            except OSError:
                continue
            stamp = [st.st_size, int(st.st_mtime)]
            hit = cache.get(path)
            if hit and hit["s"] == stamp:
                files[path] = hit
                continue
            try:
                a, p = scan_file(path)
            except OSError:
                continue
            files[path] = {"s": stamp, "a": a, "p": p}

    try:
        tmp = CACHE + ".tmp"
        with open(tmp, "w") as f:
            json.dump({"v": CACHE_VERSION, "files": files}, f)
        os.replace(tmp, CACHE)
    except OSError:
        pass

    days = {}
    seen = set()

    def day(d):
        if d not in days:
            days[d] = {"m": 0, "t": [0, 0, 0, 0], "h": [0] * 24, "s": set(), "x": {}}
        return days[d]

    for entry in files.values():
        for key, ts, session, model, tokens in entry["a"]:
            if key in seen:
                continue
            seen.add(key)
            when = local(ts)
            d = day(when.strftime("%Y-%m-%d"))
            d["m"] += 1
            d["h"][when.hour] += 1
            for i in range(4):
                d["t"][i] += tokens[i]
            if session:
                d["s"].add(session)
            per = d["x"].setdefault(model, [0, 0, 0, 0, 0])
            per[0] += 1
            for i in range(4):
                per[i + 1] += tokens[i]
        for ts, session in entry["p"]:
            when = local(ts)
            d = day(when.strftime("%Y-%m-%d"))
            d["m"] += 1
            d["h"][when.hour] += 1
            if session:
                d["s"].add(session)

    # A session counts on the day it was first seen.
    first = {}
    for date in sorted(days):
        for s in days[date]["s"]:
            first.setdefault(s, date)
    starts = {}
    for date in first.values():
        starts[date] = starts.get(date, 0) + 1

    out = {
        "today": datetime.now().astimezone().strftime("%Y-%m-%d"),
        "days": [
            {
                "d": date,
                "m": v["m"],
                "t": v["t"],
                "h": v["h"],
                "n": starts.get(date, 0),
                "x": v["x"],
            }
            for date, v in sorted(days.items())
        ],
    }
    json.dump(out, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
