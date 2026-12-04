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
