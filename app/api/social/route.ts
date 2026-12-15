import { getCurrentUser, HttpError } from "@/lib/store";
import { graph } from "@/lib/social-graph";
import { socialAction, socialFeed } from "@/lib/social";
import { allowsGamePreviewOrigin } from "@/lib/grid-game-preview";
import { readAgentJson } from "@/lib/delivery-agent-api";
import { errorResponse } from "@/lib/api-response";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (user.status !== "active")
      throw new HttpError("User account is not active", 403);
    const g = await graph(user.id);
    const events = await socialFeed(g, true);
    return Response.json(
      {
        unread: events.filter((e) => e.at > Number(g.preference.readAt)).length,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return errorResponse(error, "Unable to read notifications");
  }
}

export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin");
    if (
      !origin ||
      !allowsGamePreviewOrigin(
        origin,
        request.url,
        process.env.AUTH_URL || process.env.NEXTAUTH_URL,
      )
    )
      throw new HttpError("Invalid origin", 403);
    const actor = await getCurrentUser();
    if (actor.status !== "active")
      throw new HttpError("User account is not active", 403);
    const input = await readAgentJson(request).catch(() => {
      throw new HttpError("Invalid social request", 400);
    });
    await socialAction(actor.id, input);
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Unable to update social settings");
  }
}
