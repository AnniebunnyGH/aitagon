export interface Env {
  ARENA: DurableObjectNamespace;
  DB: D1Database;
  AI?: Ai;
  LLM_PROVIDER?: string;
  LLM_BASE_URL?: string;
  LLM_MODEL?: string;
  LLM_JUDGE_MODEL?: string;
  LLM_JUDGE_1_MODEL?: string;
  LLM_JUDGE_2_MODEL?: string;
  LLM_JUDGE_3_MODEL?: string;
  LLM_API_KEY?: string;
  LLM_INPUT_PRICE_PER_1M?: string;
  LLM_OUTPUT_PRICE_PER_1M?: string;
}

export interface UsageBucket {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface BattleUsage {
  topic: UsageBucket;
  debaters: UsageBucket;
  judges: UsageBucket;
  totalCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  inputPricePer1M: number;
  outputPricePer1M: number;
  isEstimatedTokens: boolean;
}

export type CornerSide = "A" | "B";

export type BattlePhase =
  | "IDLE"
  | "LOBBY"
  | "TOPIC_GENERATING"
  | "PROMPTING"
  | "FIGHTING"
  | "JUDGING"
  | "FINISHED"
  | "ERROR";

export interface UserProfile {
  id: string;
  email: string;
  nickname: string;
  wins: number;
  losses: number;
  draws: number;
}

export interface CornerSlot {
  userId: string;
  nickname: string;
  aiName: string;
  wins: number;
  losses: number;
  draws: number;
  prompt: string;
  promptLength: number;
  promptSubmitted: boolean;
  joinedAt: number;
}

export interface PublicCornerSlot {
  userId: string;
  nickname: string;
  aiName: string;
  wins: number;
  losses: number;
  draws: number;
  prompt: string | null;
  promptLength: number;
  promptSubmitted: boolean;
  joinedAt: number;
}

export interface BattleTopic {
  title: string;
  description: string;
  sideAStance: string;
  sideBStance: string;
}

export interface BattleMessage {
  id: number;
  turn: number;
  round: number;
  side: CornerSide;
  speakerName: string;
  content: string;
  createdAt: number;
}

export interface JudgeVerdict {
  judgeIndex: number; // 1, 2, 3
  judgeName: string;
  judgeRole: string;
  winner: "A" | "B" | "DRAW";
  scoreA: number;
  scoreB: number;
  convictionA: number;
  convictionB: number;
  truenessA: number;
  truenessB: number;
  summary: string;
  bestMoment: string;
  createdAt: number;
}

export interface EngineInfo {
  provider: string;
  model: string;
  judgeModel: string;
  isFallback: boolean;
  label: string;
}

export interface AiHealthStatus {
  status: "unknown" | "ok" | "degraded" | "error";
  model: string;
  latencyMs: number | null;
  checkedAt: number | null;
  error: string | null;
}

export interface ArenaMeta {
  battleId: string;
  phase: BattlePhase;
  cornerA: CornerSlot | null;
  cornerB: CornerSlot | null;
  topic: BattleTopic | null;
  promptStartedAt: number | null;
  promptDeadlineAt: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  currentTurn: number;
  maxRounds: number;
  maxTurns: number;
  thinkingSide: CornerSide | null;
  judgingIndex: number | null;
  winner: "A" | "B" | "DRAW" | null;
  votesA: number;
  votesB: number;
  votesDraw: number;
  errorMessage: string | null;
  retryCount: number;
  usage: BattleUsage;
  aiHealth?: AiHealthStatus;
  updatedAt: number;
}

export interface ArenaSnapshot {
  battleId: string;
  phase: BattlePhase;
  cornerA: PublicCornerSlot | null;
  cornerB: PublicCornerSlot | null;
  topic: BattleTopic | null;
  promptStartedAt: number | null;
  promptDeadlineAt: number | null;
  promptDurationMs: number;
  startedAt: number | null;
  finishedAt: number | null;
  currentTurn: number;
  currentRound: number;
  maxRounds: number;
  maxTurns: number;
  thinkingSide: CornerSide | null;
  judgingIndex: number | null;
  winner: "A" | "B" | "DRAW" | null;
  votesA: number;
  votesB: number;
  votesDraw: number;
  errorMessage: string | null;
  messages: BattleMessage[];
  judges: JudgeVerdict[];
  spectators: number;
  engine: EngineInfo;
  aiHealth: AiHealthStatus;
  usage: BattleUsage;
  serverNow: number;
  myPrompt?: string;
}

export interface ArchivedBattleSummary {
  id: string;
  topicTitle: string;
  topicDescription: string;
  cornerANickname: string;
  cornerAAiName: string;
  cornerBNickname: string;
  cornerBAiName: string;
  winner: "A" | "B" | "DRAW";
  votesA: number;
  votesB: number;
  votesDraw: number;
  totalRounds: number;
  engineLabel: string;
  usage: BattleUsage | null;
  startedAt: number;
  finishedAt: number;
}

export interface ArchivedBattleDetail extends ArchivedBattleSummary {
  cornerAPrompt: string;
  cornerBPrompt: string;
  messages: BattleMessage[];
  judges: JudgeVerdict[];
}
