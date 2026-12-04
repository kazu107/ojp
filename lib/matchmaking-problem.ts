import { DEFAULT_HEURISTIC_CONFIG } from "./heuristic-config";
import { MATCHMAKING_MODE, generateMatchmakingSchedule, type MatchmakingPreset } from "./matchmaking-game";
import { buildProblemPackageZip } from "./problem-package";
import type { ProblemPackageEditorDraft } from "./problem-package-types";

export const MATCHMAKING_PROBLEM_SLUG = "rank-match-control-room";

export function createMatchmakingProblem(seeds: readonly number[]) {
  if (seeds.length !== 6 || new Set(seeds).size !== 6 ||
    seeds.some(seed => !Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff))
    throw Error("Provide six distinct 32-bit scenario seeds");
  const modes: readonly MatchmakingPreset[] = ["sparse", "bursts", "uneven"];
  const draft: ProblemPackageEditorDraft = {
    sourceLabel: "rank-match-control-room.zip",
    checkerType: "heuristic", checkerLanguage: "javascript", checkerSourceCode: "// Built-in matchmaking-v1 simulator",
    compareMode: "exact", zipSizeBytes: 0, fileCount: 0, warnings: [],
    samples: [{
      id: "turn-four", name: "turn-four",
      input: "TURN 4 4\n1 1500 4\n2 1700 4\n3 1510 0\n4 1690 0\n",
      output: "2 1 3 2 4\n",
      description: "1ターン分の会話例です。1と3、2と4を組ませます。2組のレート差は合計20、成立者の待機は合計8ターンなので、この2組のコストは100です。",
    }, {
      id: "no-match", name: "no-match", input: "TURN 7 2\n5 1210 0\n6 2200 1\n", output: "0\n",
      description: "レート差が400を超えるので組ませません。次のターンに新しいプレイヤーが来ることがあります。",
    }],
    groups: [{
      id: "official", name: "official", score: null,
      tests: seeds.map((seed, i) => ({ id: "test-" + i, name: "case" + (i + 1),
        input: JSON.stringify(generateMatchmakingSchedule(modes[i % modes.length], seed)), output: "" })),
    }],
    heuristic: { ...DEFAULT_HEURISTIC_CONFIG, simulation: MATCHMAKING_MODE,
      direction: "minimize", aggregate: "mean", failurePolicy: "submission_zero" },
  };
  const settings = {
    title: "ランクマッチ管制室", slug: MATCHMAKING_PROBLEM_SLUG,
    visibility: "unlisted" as const, explanationVisibility: "always" as const,
    difficulty: null, timeLimitMs: 3000, memoryLimitMb: 256,
    testCaseVisibility: "case_index_only" as const, tags: ["game", "interactive", "heuristic", "matchmaking"],
    statementMarkdown: `あなたはランクマッチのマッチングサーバーです。レーティングが近い相手を見つけつつ、待ち時間と離脱を減らしてください。**他の提出者とは対戦しません。**

- ゲームはターン0から199までです。ターン0〜179には、1ターンに0〜12人が到着します。同じターンの新規到着者はまとめて待機列に入ります。
- 到着から20ターン経ったプレイヤーは、そのターンの入力前に離脱します。
- 各ターンに成立できるのは最大3組です。レーティング差が400以下の2人だけを組ませられます。成立した2人は待機列から抜けます。
- 次のターン以降に誰が来るかは分かりません。待機列の全員を受け取ってから、組み合わせを1行で返してください。

1ケースのコストは、レート差の合計 + 10 × 成立者の待機ターン合計 + 1000 × 離脱人数です。これをそのケースの到着人数で割り、非公開の6ケースで平均します。**小さいほど上位**です。

公開試走には基本・過疎・集中・レート帯の偏りの4シナリオがあります。基準ボットと自分の判断を同じターンで見比べられます。公開試走は順位表に影響しません。`,
    inputDescription: `最初から最後まで同じプロセスで会話します。各ターンの先頭行は \`TURN t n\` です。続く \`n\` 行に \`id rating wait\` が1人ずつ与えられます。待機ターンは到着時に0です。最後に \`END\` が来たら出力せず終了してください。`,
    outputDescription: `各ターンに \`k a1 b1 ... ak bk\` を1行出力し、必ずフラッシュしてください。\`0\` は組ませず待つ指示です。同じIDを2度使う、待機中でないIDを使う、レート差400を超える組を作る、不正な行を出す場合は不正解です。`,
    constraintsMarkdown: "0 ≤ レーティング ≤ 3000。0 ≤ 1ターンの成立組数 ≤ 3。最初の応答は3秒以内、以降は各250ms以内で返してください。",
    explanationMarkdown: "基準ボットは待ち時間が長い人から順に、差400以内で最もレートの近い相手と組ませます。スターターは待機時間に応じて許容差を広げます。混雑時には、最も差の小さい1組だけでなく、成立数を増やせる組み合わせも探してみてください。",
    draft,
  };
  return { settings, zip: buildProblemPackageZip(settings) };
}
