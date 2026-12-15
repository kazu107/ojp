import { agentHandler, agentJson, readAgentJson } from "@/lib/delivery-agent-api";
import { agentUuid, recheckAgentMutation, requireDeliveryAgent, type AgentScope } from "@/lib/delivery-agent-store";
import { queueAgentDeliveryComparison, readAgentDeliveryComparison, readAgentDeliveryReplay,
  readAgentRegistration } from "@/lib/delivery-agent-reports";
import { queueAgentHeuristicComparison, readAgentHeuristicComparison, readAgentPracticeProblem,
  readAgentPracticeResult } from "@/lib/agent-practice";
import { DeliveryError, parseDeliveryBotSource } from "@/lib/delivery-store";
import { createAgentPracticeSubmission } from "@/lib/store";
import { graph, visibleHandles } from "@/lib/social-graph";
import { activeDeliveryPlayerHandles } from "@/lib/store";

const scopes = {
  list_following: "social:read",
  get_registration: "delivery:read",
  get_replay: "delivery:read",
  compare_delivery: "delivery:trial",
  get_delivery_comparison: "delivery:read",
  get_practice_problem: "practice:read",
  submit_practice: "practice:submit",
  get_practice_submission: "practice:read",
  compare_heuristic: "practice:compare",
  get_heuristic_comparison: "practice:compare",
} satisfies Record<string, AgentScope>;

function uuid(value: unknown) {
  if (!agentUuid(value)) throw new DeliveryError("A UUID is required");
  return value;
}
function safeId(value: unknown) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) throw new DeliveryError("Invalid resource ID");
  return value;
}
function integer(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max)
    throw new DeliveryError("Pagination value out of range");
  return value;
}

export async function POST(request: Request, context: { params: Promise<{ operation: string }> }) {
  return agentHandler(async () => {
    const { operation } = await context.params;
    if (!Object.hasOwn(scopes, operation)) throw new DeliveryError("Agent operation not found", 404);
    const scope = scopes[operation as keyof typeof scopes];
    const principal = await requireDeliveryAgent(request, scope);
    const owner = principal.ownerId, body = await readAgentJson(request);
    const mutation = (tx: Parameters<typeof recheckAgentMutation>[0]) => recheckAgentMutation(tx, principal, scope);
    const key = () => uuid(request.headers.get("idempotency-key"));
    switch (operation) {
      case "list_following": {
        const g=await graph(owner);
        const cursor=body.after===undefined?"":safeId(body.after);
        const ids=[...g.following].filter(id=>!g.blocked.has(id)&&id>cursor).sort().slice(0,51);
        const users=await activeDeliveryPlayerHandles(ids.slice(0,50));
        const handles=await visibleHandles([...users.keys()]);
        return agentJson({players:[...users].map(([id,username])=>({id,username:handles.has(id)?username:null,mutual:g.mutual.has(id)})),
          next:ids.length>50?ids[49]:null});
      }
      case "get_registration":
        return agentJson(await readAgentRegistration(owner, body.versionId === undefined ? undefined : uuid(body.versionId)));
      case "get_replay":
        return agentJson(await readAgentDeliveryReplay(owner, uuid(body.matchId),
          integer(body.fromTurn, 0, 0, 100), integer(body.limit, 10, 1, 25)));
      case "compare_delivery":
        return agentJson(await queueAgentDeliveryComparison(owner, key(), body, mutation), 202, { "Retry-After": "2" });
      case "get_delivery_comparison":
        return agentJson(await readAgentDeliveryComparison(owner, uuid(body.comparisonId)));
      case "get_practice_problem":
        return agentJson(await readAgentPracticeProblem(safeId(body.problemId), integer(body.sampleOffset, 0, 0, 4000)));
      case "submit_practice": {
        if (Object.keys(body).some(field => !["problemId", "language", "sourceCode"].includes(field)))
          throw new DeliveryError("Only non-contest practice submissions are allowed");
        const source = parseDeliveryBotSource(body);
        const s = await createAgentPracticeSubmission(owner, { ...source, problemId: safeId(body.problemId) }, key(), mutation);
        return agentJson({ submissionId: s.id, submissionPath: "/submissions/" + s.id }, 202, { "Retry-After": "2" });
      }
      case "get_practice_submission":
        return agentJson(await readAgentPracticeResult(owner, safeId(body.submissionId)));
      case "compare_heuristic":
        return agentJson(await queueAgentHeuristicComparison(owner, safeId(body.problemId), key(), body, mutation),
          202, { "Retry-After": "2" });
      case "get_heuristic_comparison":
        return agentJson(await readAgentHeuristicComparison(owner, safeId(body.comparisonId)));
      default:
        throw new DeliveryError("Agent operation not found", 404);
    }
  });
}
