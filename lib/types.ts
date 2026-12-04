export type UserRole =
  | "guest"
  | "user"
  | "problem_author"
  | "contest_organizer"
  | "admin";

export type UserStatus = "active" | "frozen" | "deleted";

export type Visibility = "public" | "unlisted" | "private";

export type ContestStatus = "scheduled" | "running" | "ended";

export type SubmissionStatus =
  | "pending"
  | "queued"
  | "compiling"
  | "running"
  | "judging"
  | "accepted"
  | "wrong_answer"
  | "time_limit_exceeded"
  | "memory_limit_exceeded"
  | "runtime_error"
  | "compilation_error"
  | "internal_error"
  | "cancelled";

export type Language = import("./languages").SubmissionLanguage;
export type { CheckerLanguage } from "./languages";

export type ScoreboardVisibility = "hidden" | "partial" | "full";
export type TestCaseVisibility = "group_only" | "case_index_only" | "case_name_visible";
export type ExplanationVisibility = "always" | "contest_end" | "private";

export interface ProblemPackageSummary {
  fileName: string;
  zipSizeBytes: number;
  fileCount: number;
  samplePairs: number;
  testGroupCount: number;
  totalTestPairs: number;
  warnings: string[];
  validatedAt: string;
}

export interface ProblemSampleCase {
  interaction?: string;
  name: string;
  description: string;
  input: string;
  output: string;
}

export interface User {
  id: string;
  username: string;
  displayName: string;
  bio: string;
  role: UserRole;
  status: UserStatus;
  displayNameChangedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Problem {
  judgeType?: "batch" | "interactive";
  id: string;
  authorId: string;
  title: string;
  slug: string;
  statementMarkdown: string;
  inputDescription: string;
  outputDescription: string;
  constraintsMarkdown: string;
  explanationMarkdown: string;
  explanationVisibility: ExplanationVisibility;
  visibility: Visibility;
  difficulty: number | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  heuristic?: import("./heuristic-config").HeuristicConfig;
  scoringType: "sum" | "binary" | "sum_of_groups" | "heuristic";
  testCaseVisibility: TestCaseVisibility;
  latestPackageSummary: ProblemPackageSummary | null;
  sampleCases: ProblemSampleCase[];
  createdAt: string;
  updatedAt: string;
}

export interface ContestProblem {
  label: string;
  problemId: string;
  score: number;
  orderIndex: number;
}

export interface ContestHeuristicSettings {
  selection: "best" | "last";
  scoring?: "normalized";
}

export interface Contest {
  heuristic?: ContestHeuristicSettings;
  id: string;
  organizerId: string;
  title: string;
  slug: string;
  descriptionMarkdown: string;
  visibility: Visibility;
  startAt: string;
  endAt: string;
  penaltyMinutes: number;
  scoreboardVisibility: ScoreboardVisibility;
  rated?: boolean;
  problems: ContestProblem[];
  participantUserIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface SubmissionTestResult {
  boardReplay?: import("./board-visualization").BoardReplay;
  matchmakingReplay?: import("./matchmaking-game").MatchmakingReplay;
  rawScore?: string | null;
  scorerDiagnostic?: string;
  interactionLog?: string;
  id: string;
  groupName: string;
  testCaseName: string;
  verdict: SubmissionStatus;
  timeMs: number;
  memoryKb: number;
  message: string;
}

export interface Submission {
  heuristic?: true;
  problemRevisionId?: string;
  judgeRevisionId?: string;
  id: string;
  userId: string;
  problemId: string;
  contestId: string | null;
  virtualParticipationId?: string | null;
  language: Language;
  sourceCode: string;
  status: SubmissionStatus;
  score: number;
  totalTimeMs: number;
  peakMemoryKb: number;
  submittedAt: string;
  judgeStartedAt: string | null;
  judgedAt: string | null;
  judgeEnvironmentVersion: string | null;
  testResults: SubmissionTestResult[];
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  isHidden: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ReportTargetType = "problem" | "contest" | "submission";

export type ReportStatus = "open" | "investigating" | "resolved" | "dismissed";

export interface Report {
  id: string;
  reporterId: string;
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  detail: string;
  status: ReportStatus;
  createdAt: string;
  updatedAt: string;
}

export interface CreateReportInput {
  targetType: ReportTargetType;
  targetId: string;
  reason: string;
  detail: string;
}

export type AuditAction =
  | "profile.display_name.update"
  | "problem.revision.restore"
  | "report.create"
  | "report.status.update"
  | "admin.user.freeze"
  | "admin.user.unfreeze"
  | "admin.user.role.update"
  | "admin.announcement.create"
  | "admin.announcement.hide"
  | "admin.problem.hide"
  | "admin.problem.delete"
  | "admin.problem.explanation.hide"
  | "admin.contest.hide"
  | "admin.contest.delete"
  | "submission.judge"
  | "submission.rejudge.request";

export interface AuditLog {
  id: string;
  actorId: string;
  action: AuditAction;
  targetType: string;
  targetId: string;
  reason: string;
  metadata: Record<string, string>;
  createdAt: string;
}

export interface RejudgeRequest {
  judgeRevisionId?: string;
  id: string;
  requestedBy: string;
  submissionId: string;
  problemId: string;
  reason: string;
  detail: string;
  createdAt: string;
}

export interface ScoreboardProblemCell {
  normalizedHeuristic?: true;
  heuristicScore?: string | null;
  label: string;
  score: number;
  acceptedAt: string | null;
  wrongSubmissions: number;
}

export interface ScoreboardRow {
  heuristicScore?: string | null;
  userId: string;
  rank: number;
  totalScore: number;
  penalty: number;
  lastAcceptedAt: string | null;
  cells: ScoreboardProblemCell[];
}

export interface CreateProblemInput {
  title: string;
  slug: string;
  statementMarkdown: string;
  inputDescription: string;
  outputDescription: string;
  constraintsMarkdown: string;
  explanationMarkdown: string;
  explanationVisibility: ExplanationVisibility;
  visibility: Visibility;
  difficulty: number | null;
  timeLimitMs: number;
  memoryLimitMb: number;
  testCaseVisibility: TestCaseVisibility;
}

export type UpdateProblemInput = Partial<CreateProblemInput>;

export interface CreateContestInput {
  heuristic?: ContestHeuristicSettings;
  title: string;
  slug: string;
  descriptionMarkdown: string;
  visibility: Visibility;
  startAt: string;
  endAt: string;
  penaltyMinutes: number;
  scoreboardVisibility: ScoreboardVisibility;
  rated?: boolean;
  problems: ContestProblem[];
}

export type UpdateContestInput = Omit<Partial<CreateContestInput>, "heuristic"> & {
  heuristic?: ContestHeuristicSettings | null;
};

export interface CreateSubmissionInput {
  problemId: string;
  contestId: string | null;
  virtualParticipationId?: string | null;
  language: Language;
  sourceCode: string;
}

export interface VirtualParticipation {
  id: string;
  contestId: string;
  userId: string;
  startedAt: string;
  endAt: string;
  finishedAt: string | null;
}

export interface RatingChange {
  contestId: string;
  contestTitle: string;
  endAt: string;
  userId: string;
  rank: number;
  previousRating: number;
  rating: number;
  delta: number;
}

export interface ContestRatingResult {
  status: "unrated" | "running" | "waiting_judge" | "insufficient_participants" | "calculated";
  changes: RatingChange[];
}

export interface ContestLiveData {
  heuristic?: {state:string;canFinalize:boolean;scoring?:"normalized"};
  contestId: string;
  serverNow: string;
  startAt: string;
  endAt: string;
  status: ContestStatus;
  rated: boolean;
  joined: boolean;
  canJoin: boolean;
  canVirtual: boolean;
  detailLevel: "hidden" | "summary" | "full";
  visibility: ScoreboardVisibility;
  rows: Array<ScoreboardRow & {displayName:string}>;
  ratingResult: ContestRatingResult;
  problems: Array<ContestProblem & {title:string|null;canOpen:boolean;heuristic?:true}>;
  virtual: {session:VirtualParticipation;rows:ScoreboardRow[]} | null;
}

export interface CreateAnnouncementInput {
  title: string;
  body: string;
}

export interface RequestRejudgeInput {
  revision?: "original" | "latest";
  submissionId: string;
  reason: string;
  detail: string;
}
