"""Export the road network and the measured benchmarks for the web demo.

    python tools/export_demo.py

Writes docs/data/city.json (the 1,600 intersections and 5,914 directed edges of data/city, in the
order the package loads them) and tests/web/cases.json (routes and counts the browser must match).
"""

from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from routeplanner.cli import sample_pairs  # noqa: E402
from routeplanner.graph import Graph  # noqa: E402
from routeplanner.search import astar, bidirectional, by_distance, by_time, dijkstra  # noqa: E402

ROWS, COLUMNS, SOUTH, WEST, LAT_STEP, LON_STEP = 40, 40, 31.42, 74.2, 0.006, 0.007


def index(node: str) -> int:
    return int(node[1:3]) * COLUMNS + int(node[3:5])


def summary(pairs, runs) -> dict:
    """Mean kilometres and minutes of the two cost models over random pairs."""
    short = [dijkstra(runs, a, b, cost=by_distance).route for a, b in pairs]
    fast = [dijkstra(runs, a, b, cost=by_time).route for a, b in pairs]
    apart = [(s, f) for s, f in zip(short, fast, strict=True) if s.minutes - f.minutes > 1e-6]
    return {
        "pairs": len(pairs),
        "differ": round(len(apart) / len(pairs), 3),
        "extra_km": round(statistics.mean(f.length_km - s.length_km for s, f in apart), 2),
        "saved_min": round(statistics.mean(s.minutes - f.minutes for s, f in apart), 1),
    }


def main() -> None:
    graph = Graph.load(ROOT / "data" / "city")
    names = sorted({e.name for edges in graph.out.values() for e in edges})
    speeds = sorted({e.speed for edges in graph.out.values() for e in edges})
    out: list[list[int]] = [[] for _ in range(ROWS * COLUMNS)]
    for node, edges in graph.out.items():
        for e in edges:
            out[index(node)] += [index(e.target), round(e.length * 1e4), speeds.index(e.speed), names.index(e.name)]

    pairs = sample_pairs(graph, 60, 1)
    bench = {name: round(statistics.mean(run(graph, a, b).stats.expanded for a, b in pairs))
             for name, run in (("dijkstra", dijkstra), ("astar", astar), ("bidirectional", bidirectional))}

    weights = []
    for weight in (1.0, 1.05, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0, 2.5, 3.0):
        runs = [astar(graph, a, b, weight=weight) for a, b in sample_pairs(graph, 40, 1)]
        weights.append({"weight": weight,
                        "expanded": round(statistics.mean(r.stats.expanded for r in runs), 1),
                        "reexpanded": round(statistics.mean(r.stats.reexpanded for r in runs), 1),
                        "km": round(statistics.mean(r.route.cost for r in runs), 4)})

    data = {"rows": ROWS, "cols": COLUMNS, "south": SOUTH, "west": WEST, "dlat": LAT_STEP, "dlon": LON_STEP,
            "speeds": speeds, "names": names, "out": out,
            "bench": {"pairs": len(pairs), **bench}, "weights": weights,
            "models": summary(sample_pairs(graph, 300, 1), graph)}
    target = ROOT / "docs" / "data" / "city.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")

    cases = []
    for start, goal in [("n0202", "n3737"), *sample_pairs(graph, 24, 7)]:
        row = {"start": index(start), "goal": index(goal)}
        for kind, cost in (("km", by_distance), ("min", by_time)):
            for name, run in (("dijkstra", dijkstra), ("astar", astar), ("bidirectional", bidirectional)):
                r = run(graph, start, goal, cost=cost)
                row[f"{name}_{kind}"] = [round(r.route.cost, 9), r.stats.expanded, r.stats.pushed, r.stats.frontier_peak]
        r = astar(graph, start, goal, weight=1.2)
        row["greedy"] = [round(r.route.cost, 9), r.stats.expanded, r.stats.reexpanded]
        cases.append(row)
    (ROOT / "tests" / "web" / "cases.json").write_text(json.dumps(cases, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(names)} road names, {sum(map(len, out)) // 4:,} edges; bench {bench}; models {data['models']}")
    print("weights", [(w["weight"], w["expanded"]) for w in weights])


if __name__ == "__main__":
    main()
