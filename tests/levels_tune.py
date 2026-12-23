#!/usr/bin/env python3
"""Подбор ходов экспедиции двумя ботами (23.12.2026): «обычный» (каждый 4-й ход почти наугад) и «сильный» (думает на 3 фигуры вперёд).
Лимит — чтобы обычный выигрывал нужную долю партий (WAVE: волнами, трудный уровень → передышка), но сильный почти всегда мог пройти.
3 звезды берёт около половины партий сильного, 2 — около 85%. «Слишком легко» — сильному хватает половины ходов или 5 ходов (кроме 1–3).
Запуск: python3 tests/levels_tune.py [партий=300]  — печатает таблицу; WRITE=1 — записывает числа в index.html."""
import json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
G = sys.argv[1] if len(sys.argv) > 1 else "300"; D = os.path.dirname(os.path.abspath(__file__)); F = os.path.join(D, "..", "index.html")
#        1    2    3    4    5    6    7    8    9    10   11   12   13   14   15   16   17   18   19   20
WAVE = [.96, .93, .92, .82, .80, .80, .70, .58, .72, .68, .64, .52, .72, .62, .56, .50, .62, .58, .52, .42,
#        21   22   23   24   25   26   27   28   29   30   31   32   33   34   35   36   37   38   39   40
        .82, .76, .70, .62, .66, .52, .84, .80, .70, .62, .60, .56, .50, .74, .66, .58, .56, .52, .46, .50]
A, B = map(int, (sys.argv[2] if len(sys.argv) > 2 else '1-40').split('-'))
def run(a):
    n, bot = a; r = subprocess.run(["node", os.path.join(D, "levels_bots.js"), G, f"{n}-{n}"], env=dict(os.environ, TUNE="raw", BOT=bot), capture_output=True, text=True)
    return a, json.loads([l for l in r.stdout.splitlines() if l.startswith("{")][0])
with ThreadPoolExecutor(4) as ex: R = dict(ex.map(run, [(n, b) for n in range(A, B + 1) for b in ("", "sharp")]))
q = lambda d, p: (d["wins"] + [999] * (d["games"] - len(d["wins"])))[min(d["games"] - 1, int(p * d["games"]))]
rate = lambda d, m: sum(w <= m for w in d["wins"]) / d["games"]
out, bad = {}, 0
for n in range(A, B + 1):
    P, S = R[(n, "")], R[(n, "sharp")]; top = len(P["wins"]) / P["games"]
    lim = q(P, min(WAVE[n - 1], top - .03))
    if n > 3: lim = min(lim, int(q(S, .5) * 1.9)) # не щедрее, чем почти вдвое против сильного
    lim = max(lim, q(S, .90)); s3 = max(3, lim - q(S, .5)); s2 = max(1, min(s3 - 1, lim - q(S, .85))); out[n] = (lim, s2, s3)
    if 27 <= n <= 39: lim = round(lim * 1.12); out[n] = (lim, s2, s3) # темнота: боты видят всё, людям — запас ходов
    easy = n > 3 and (q(S, .5) < lim * .5 or q(S, .1) <= 5); bad += easy
    print(f"{n:2}: ходов {lim:2}  ★★ {s2} ★★★ {s3} | обычный {rate(P, lim):.0%} (может {top:.0%}), сильный {rate(S, lim):.0%}, ему хватает {q(S, .5)}, везучему {q(S, .1)}" + ("  ← СЛИШКОМ ЛЕГКО" if easy else ""))
if os.environ.get("WRITE"):
    s = open(F, encoding="utf8").read(); i = s.index("const LEVELS=[\n") + 15; j = s.index("\n];", i); L = s[i:j].split("\n")
    for n, t in out.items(): L[n - 1] = re.sub(r",\d+,\d+,\d+(,\{.*\})?\]", lambda m: ",%d,%d,%d%s]" % (*t, m[1] or ""), L[n - 1])
    open(F, "w", encoding="utf8").write(s[:i] + "\n".join(L) + s[j:])
print("слишком лёгких:", bad)
