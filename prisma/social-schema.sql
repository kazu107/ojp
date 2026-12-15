BEGIN;
CREATE TABLE IF NOT EXISTS "SocialEdge" (
  actor text NOT NULL, target text NOT NULL, kind text NOT NULL,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (actor,target,kind)
);
CREATE INDEX IF NOT EXISTS "SocialEdge_target_kind_idx" ON "SocialEdge"(target,kind);
CREATE TABLE IF NOT EXISTS "SocialPreference" (
  "showHandle" boolean NOT NULL DEFAULT false,
  "userId" text PRIMARY KEY, lists text NOT NULL DEFAULT 'public', activity text NOT NULL DEFAULT 'public',
  invites text NOT NULL DEFAULT 'mutual', disabled text[] DEFAULT ARRAY[]::text[], "readAt" timestamp(3)
);
CREATE TABLE IF NOT EXISTS "SocialRoom" (
  id text PRIMARY KEY, host text NOT NULL, players text[], accepted text[], versions jsonb NOT NULL,
  status text NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" timestamp(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "SocialRoom_host_createdAt_idx" ON "SocialRoom"(host,"createdAt");
CREATE TABLE IF NOT EXISTS "SocialGame" (
  id text PRIMARY KEY, "roomId" text NOT NULL REFERENCES "SocialRoom"(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  a text NOT NULL, b text NOT NULL
);
CREATE INDEX IF NOT EXISTS "SocialGame_roomId_idx" ON "SocialGame"("roomId");
CREATE TABLE IF NOT EXISTS "SocialNotice" (
  id text PRIMARY KEY, recipient text NOT NULL, actor text NOT NULL, kind text NOT NULL,
  "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "SocialNotice_recipient_createdAt_idx" ON "SocialNotice"(recipient,"createdAt");
COMMIT;
