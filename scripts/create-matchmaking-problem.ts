import { randomInt } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createMatchmakingProblem } from "../lib/matchmaking-problem";
import { MATCHMAKING_PYTHON_STARTER } from "../lib/matchmaking-templates";

async function main() {
  const output = path.resolve(process.argv[2] ?? "recovered/matchmaking");
  await mkdir(output, { recursive: true });
  const seeds = new Set<number>();
  while (seeds.size < 6) seeds.add(randomInt(0, 2 ** 32));
  const { settings, zip } = createMatchmakingProblem([...seeds]);
  const { draft: _, ...metadata } = settings;
  const archive = path.join(output, "rank-match-control-room.zip");
  await writeFile(archive, zip, { flag: "wx", mode: 0o600 });
  await writeFile(path.join(output, "problem.json"), JSON.stringify(metadata, null, 2) + "\n", { flag: "wx" });
  await writeFile(path.join(output, "rank-match-starter.py"), MATCHMAKING_PYTHON_STARTER, { flag: "wx" });
  console.log(archive);
}
void main().catch(error => { console.error(error.message); process.exitCode = 1; });
