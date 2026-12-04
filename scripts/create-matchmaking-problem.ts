import { randomInt } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createMatchmakingProblem } from "../lib/matchmaking-problem";
import { MATCHMAKING_PYTHON_STARTER, TEAM_MATCHMAKING_PYTHON_STARTER } from "../lib/matchmaking-templates";
import { MATCHMAKING_MODE, TEAM_MATCHMAKING_MODE } from "../lib/matchmaking-game";

async function main() {
  const team = process.argv.includes("--team");
  const output = path.resolve(process.argv.slice(2).find(arg => arg !== "--team") ??
    (team ? "recovered/team-matchmaking" : "recovered/matchmaking"));
  await mkdir(output, { recursive: true });
  const seeds = new Set<number>();
  while (seeds.size < 6) seeds.add(randomInt(0, 2 ** 32));
  const { settings, zip } = createMatchmakingProblem([...seeds], team ? TEAM_MATCHMAKING_MODE : MATCHMAKING_MODE);
  const metadata: Partial<typeof settings> = { ...settings };
  delete metadata.draft;
  const archive = path.join(output, settings.slug + ".zip");
  await writeFile(archive, zip, { flag: "wx", mode: 0o600 });
  await writeFile(path.join(output, "problem.json"), JSON.stringify(metadata, null, 2) + "\n", { flag: "wx" });
  await writeFile(path.join(output, "rank-match-starter.py"),
    team ? TEAM_MATCHMAKING_PYTHON_STARTER : MATCHMAKING_PYTHON_STARTER, { flag: "wx" });
  console.log(archive);
}
void main().catch(error => { console.error(error.message); process.exitCode = 1; });
