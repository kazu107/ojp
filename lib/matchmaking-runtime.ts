import { Prisma } from "@prisma/client";
import { assertGameExecutionAllowed } from "./grid-game-runtime";
import { scoreString } from "./heuristic-score";
import { runJudgeCommand, type JudgeCommandResult } from "./judge-process";
import { MatchmakingGame, parseMatchmakingSchedule, type MatchmakingMode } from "./matchmaking-game";
import type { SubmissionStatus } from "./types";

export async function runMatchmakingCase(input: {
  commands: string[]; args: string[]; cwd: string; input: string; timeLimitMs: number; memoryLimitMb: number;
  mode: MatchmakingMode;
}) {
  assertGameExecutionAllowed();
  const game = new MatchmakingGame(parseMatchmakingSchedule(input.input, input.mode), input.mode);
  const abort = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let failure: { verdict: SubmissionStatus; message: string } | undefined;
  function fail(verdict: SubmissionStatus, message: string) {
    failure ??= { verdict, message };
    abort.abort();
  }
  try {
    let result: JudgeCommandResult | undefined;
    for (const command of input.commands) {
      result = await runJudgeCommand(command, input.args, {
        cwd: input.cwd, stdin: "", timeoutMs: 30000, cpuTimeLimitMs: input.timeLimitMs,
        captureMemory: true, memoryLimitMb: input.memoryLimitMb, outputLimitBytes: 32768,
        signal: abort.signal,
        onStart(child) {
          let pending = "";
          const send = () => {
            clearTimeout(timeout);
            child.stdin?.write(game.observation());
            if (game.finished) {
              child.stdin?.end();
              timeout = setTimeout(() => fail("runtime_error", "The matchmaking program did not stop after END"), 750);
            } else {
              timeout = setTimeout(() => fail("time_limit_exceeded", "Flush one matchmaking action each turn"),
                game.turn === 0 ? 3000 : 250);
            }
          };
          child.stdin?.on("error", () => {
            if (!game.finished) fail("runtime_error", "The matchmaking program closed its input");
          });
          child.stdout?.on("data", (data: Buffer) => {
            if (failure) return;
            if (game.finished) { fail("wrong_answer", "Unexpected output after END"); return; }
            pending += data.toString("utf8");
            if (pending.length > 96) { fail("wrong_answer", "Matchmaking action exceeds 96 bytes"); return; }
            const lineEnd = pending.indexOf("\n");
            if (lineEnd === -1) return;
            if (lineEnd !== pending.length - 1) { fail("wrong_answer", "Write exactly one action per turn"); return; }
            try { game.step(pending.slice(0, lineEnd)); }
            catch (error) { fail("wrong_answer", error instanceof Error ? error.message : "Invalid matchmaking action"); return; }
            pending = "";
            send();
          });
          send();
        },
      });
      clearTimeout(timeout);
      if (result.spawnErrorCode !== "ENOENT" || failure) break;
    }
    if (!result) throw Error("Matchmaking runtime is unavailable");
    if (!failure) {
      if (result.spawnErrorCode) fail("internal_error", "Matchmaking runtime is unavailable");
      else if (result.memoryLimitExceeded) fail("memory_limit_exceeded", "Matchmaking memory limit exceeded");
      else if (result.timedOut) fail("time_limit_exceeded", "Matchmaking time limit exceeded");
      else if (result.outputLimitExceeded || result.processLimitExceeded || result.workspaceLimitExceeded)
        fail("runtime_error", "Matchmaking resource limit exceeded");
      else if (result.exitCode !== 0 || !game.finished) fail("runtime_error", "The matchmaking program stopped before END");
    }
    const replay = game.replay(failure?.message);
    const rawScore = replay.complete ? scoreString(new Prisma.Decimal(replay.metrics.cost).div(replay.metrics.players)) : null;
    return { result, verdict: failure?.verdict ?? "accepted", message: failure?.message ?? "Valid matchmaking run", rawScore, replay };
  } finally {
    clearTimeout(timeout);
    abort.abort();
  }
}
