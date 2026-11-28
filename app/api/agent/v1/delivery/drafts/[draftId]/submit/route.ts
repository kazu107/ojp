import { agentHandler, agentJson, readAgentJson } from "@/lib/delivery-agent-api";
import { agentUuid, requireDeliveryAgent, submitAgentDeliveryDraft } from "@/lib/delivery-agent-store";
import { DeliveryError } from "@/lib/delivery-store";

export async function POST(request: Request, { params }: { params: Promise<{ draftId: string }> }) {
  return agentHandler(async () => {
    const principal = await requireDeliveryAgent(request, "delivery:submit");
    const { draftId } = await params;
    if (!agentUuid(draftId)) throw new DeliveryError("Agent draft not found", 404);
    const body = await readAgentJson(request);
    return agentJson(await submitAgentDeliveryDraft(principal, draftId, body.sourceDigest));
  });
}
