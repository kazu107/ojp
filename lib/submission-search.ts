import { Prisma } from "@prisma/client";
import { isWaitingSubmissionStatus, submissionStatusLabel } from "./submission-status";
import { languageLabel } from "./presentation";
import type { Submission } from "./types";

export const columns = {
  id: "ID", user: "User", problem: "Problem", difficulty: "Difficulty", language: "Language",
  status: "Status", score: "Score", time: "Time", memory: "Memory", submitted: "Submitted",
} as const;
export type Column = keyof typeof columns;
export const ranges = [
  ["difficulty", "Difficulty"], ["score", "Score"], ["time", "Execution time (ms)"], ["memory", "Memory usage (KB)"],
] as const;
export const advancedKeys = ["submissionId", "userName", "problemTitle", "participation", "kind", "phase", "from", "to",
  ...ranges.flatMap(([key]) => [key + "Min", key + "Max"])];
const queryKeys = ["mine", "userId", "problemId", "contestId", "status", "language", "limit", "sort", "dir", "page", ...advancedKeys];
export type Query = Record<string, string | undefined>;
export function readQuery(input: Record<string, string | string[] | undefined>): Query {
  const query: Query = {};
  for (const key of queryKeys) {
    const value = input[key];
    const trimmed = (Array.isArray(value) ? value[0] : value)?.trim();
    if (trimmed) query[key] = trimmed;
  }
  return query;
}

export function sortSettings(query: Query) {
  const column = query.sort && Object.hasOwn(columns, query.sort) ? query.sort as Column : "submitted";
  const dir = query.dir === "asc" ? "asc" : "desc";
  function href(change: Column | number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value && key !== "page") params.set(key, value);
    }
    if (typeof change === "number") params.set("page", String(change));
    else {
      params.set("sort", change);
      const ascending = column === change ? dir === "desc" : !["submitted", "score", "difficulty"].includes(change);
      params.set("dir", ascending ? "asc" : "desc");
    }
    return "/submissions?" + params;
  }
  return { column, dir, href };
}

function day(raw?: string) {
  if (!raw) return undefined;
  const timestamp = Date.parse(raw + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== raw) return NaN;
  return timestamp - 9 * 3600000;
}

function numberBound(raw?: string) {
  return raw && /^-?\d{1,36}(?:\.\d{1,12})?$/.test(raw) ? new Prisma.Decimal(raw) : null;
}

export type SearchRow = {
  submission: Submission; user: string; username: string; title: string; difficulty: number | null;
  kind: "heuristic" | "interactive" | "batch"; score: string | null;
};

export function searchSubmissions(rows: SearchRow[], query: Query, locale: "ja" | "en") {
  const { column, dir } = sortSettings(query);
  const start = day(query.from), end = day(query.to);
  const bounds = ranges.map(([key]) => {
    const lo = query[key + "Min"], hi = query[key + "Max"];
    const min = numberBound(lo), max = numberBound(hi);
    return { key, min, max, invalid: Boolean((lo && !min) || (hi && !max) || (min && max && min.gt(max))) };
  });
  const invalid = Number.isNaN(start) || Number.isNaN(end) ||
    (start !== undefined && end !== undefined && start > end) || bounds.some(b => b.invalid);
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const contains = (text: string, needle: string) => text.toLowerCase().includes(needle.toLowerCase());
  const filtered = [];
  if (!invalid) for (const row of rows) {
    const s = row.submission;
    const pending = isWaitingSubmissionStatus(s.status);
    const submitted = Date.parse(s.submittedAt);
    const participation = s.virtualParticipationId ? "virtual" : s.contestId ? "official" : "practice";
    if ((query.submissionId && !contains(s.id, query.submissionId)) ||
        (query.userName && !contains(row.user, query.userName) && !contains(row.username, query.userName)) ||
        (query.problemTitle && !contains(row.title, query.problemTitle)) ||
        (query.participation && participation !== query.participation) ||
        (query.kind && row.kind !== query.kind) ||
        (query.phase && query.phase !== (pending ? "waiting" : "finished")) ||
        (start !== undefined && submitted < start) || (end !== undefined && submitted >= end + 86400000)) continue;
    const values = {
      id: s.id, user: row.user, problem: row.title, difficulty: row.difficulty,
      language: languageLabel(s.language), status: submissionStatusLabel(s.status), submitted,
      score: pending || row.score === null ? null : numberBound(row.score),
      time: pending ? null : s.totalTimeMs, memory: pending ? null : s.peakMemoryKb,
    };
    if (bounds.some(({ key, min, max }) => {
      if (!min && !max) return false;
      const value = values[key];
      return value === null || (min && min.gt(value)) || (max && max.lt(value));
    })) continue;
    filtered.push({ row, value: values[column], submitted });
  }
  filtered.sort((a, b) => {
    const x = a.value, y = b.value;
    if ((x === null) !== (y === null)) return x === null ? 1 : -1;
    let order = 0;
    if (typeof x === "string" && typeof y === "string") order = collator.compare(x, y);
    if (typeof x === "number" && typeof y === "number") order = x - y;
    if (x instanceof Prisma.Decimal && y instanceof Prisma.Decimal) order = x.comparedTo(y);
    return (dir === "asc" ? order : -order) || b.submitted - a.submitted ||
      collator.compare(b.row.submission.id, a.row.submission.id);
  });
  const size = Number(query.limit);
  const limit = Number.isSafeInteger(size) && size > 0 ? Math.min(200, size) : 50;
  const total = filtered.length, pages = Math.max(1, Math.ceil(total / limit));
  const requested = Number(query.page);
  const page = Number.isSafeInteger(requested) ? Math.max(1, Math.min(pages, requested)) : 1;
  const offset = (page - 1) * limit;
  return { items: filtered.slice(offset, offset + limit).map(entry => entry.row),
    total, pages, page, limit, offset, invalid };
}
