import type { Language } from "./types";

export const MATCHMAKING_PYTHON_STARTER = `import sys

for line in sys.stdin:
    if line.strip() == "END":
        break
    _, turn, count = line.split()
    players = [tuple(map(int, sys.stdin.readline().split())) for _ in range(int(count))]
    used = set()
    pairs = []
    for player, rating, wait in sorted(players, key=lambda p: (-p[2], p[0])):
        if player in used:
            continue
        max_gap = min(400, 60 + 18 * wait)
        candidates = [
            (abs(rating - other_rating), other)
            for other, other_rating, _ in players
            if other != player and other not in used and abs(rating - other_rating) <= max_gap
        ]
        if candidates:
            _, other = min(candidates)
            pairs += [player, other]
            used.update((player, other))
            if len(pairs) == 6:
                break
    print(len(pairs) // 2, *pairs, flush=True)
`;

export const MATCHMAKING_TEMPLATES: Partial<Record<Language, string>> = {
  python: MATCHMAKING_PYTHON_STARTER,
  pypy: MATCHMAKING_PYTHON_STARTER,
  javascript: `const input = require("node:readline").createInterface({ input: process.stdin });
let remaining = null;
input.on("line", line => {
  if (line === "END") { input.close(); return; }
  if (remaining === null) {
    remaining = Number(line.split(" ")[2]);
  } else {
    // Read one row: player ID, rating, waiting turns.
    remaining--;
  }
  if (remaining === 0) {
    console.log("0"); // Replace this with your matching strategy.
    remaining = null;
  }
});
`,
  cpp: `#include <iostream>
#include <string>
int main() {
    std::string tag;
    while (std::cin >> tag && tag != "END") {
        int turn, count;
        std::cin >> turn >> count;
        for (int i = 0; i < count; i++) {
            int id, rating, wait;
            std::cin >> id >> rating >> wait;
        }
        std::cout << 0 << std::endl; // Replace with your matching strategy.
    }
}
`,
};

export const TEAM_MATCHMAKING_PYTHON_STARTER = `import sys

for line in sys.stdin:
    if line.strip() == "END":
        break
    _, turn, count = line.split()
    pools = {role: [] for role in "ADS"}
    for _ in range(int(count)):
        player, rating, wait, role = sys.stdin.readline().split()
        pools[role].append((int(player), int(rating), int(wait)))
    for pool in pools.values():
        pool.sort(key=lambda player: (-player[2], player[0]))
    output = []
    for match in range(min(2, *(len(pool) // 2 for pool in pools.values()))):
        splits = []
        for mask in range(4):
            team_a, team_b = [], []
            for i, role in enumerate("ADS"):
                flip = 0 if i == 0 else (mask >> (i - 1)) & 1
                team_a.append(pools[role][2 * match + flip])
                team_b.append(pools[role][2 * match + 1 - flip])
            gap = abs(sum(p[1] for p in team_a) - sum(p[1] for p in team_b))
            splits.append((gap, mask, team_a, team_b))
        _, _, team_a, team_b = min(splits)
        output.extend(p[0] for p in team_a + team_b)
    print(len(output) // 6, *output, flush=True)
`;

export const TEAM_MATCHMAKING_TEMPLATES: Partial<Record<Language, string>> = {
  ...MATCHMAKING_TEMPLATES,
  python: TEAM_MATCHMAKING_PYTHON_STARTER,
  pypy: TEAM_MATCHMAKING_PYTHON_STARTER,
  cpp: MATCHMAKING_TEMPLATES.cpp!.replace("std::cin >> id >> rating >> wait;",
    "char role;\n            std::cin >> id >> rating >> wait >> role;"),
};
