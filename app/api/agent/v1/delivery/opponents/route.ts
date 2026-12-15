import { agentHandler, agentJson } from "@/lib/delivery-agent-api";
import { requireDeliveryAgent } from "@/lib/delivery-agent-store";
import { isDeliveryVersionId, listDeliveryTrialOpponents } from "@/lib/delivery-opponents";
import { DeliveryError } from "@/lib/delivery-store";

export async function GET(request: Request) {
  return agentHandler(async () => {
    const following = new URL(request.url).searchParams.get("following")==="1";
    const principal = await requireDeliveryAgent(request, following ? "social:read" : "delivery:read");
    const after = new URL(request.url).searchParams.get("after");
    if (after !== null && !isDeliveryVersionId(after)) throw new DeliveryError("Invalid opponent cursor");
    return agentJson(await listDeliveryTrialOpponents(principal.ownerId, after ?? undefined, following));
  });
}
