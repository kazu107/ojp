BEGIN;
CREATE TABLE IF NOT EXISTS "AgentOperation" (
  "id" TEXT PRIMARY KEY,
  "ownerId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "requestKey" TEXT NOT NULL,
  "digest" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "AgentOperation_ownerId_kind_requestKey_key"
  ON "AgentOperation" ("ownerId", "kind", "requestKey");
COMMIT;
