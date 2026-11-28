# Delivery Duel agent integration

The local connector runs the user's existing coding agent outside OJP. OJP
does not receive an AI provider API key. The agent can fetch the protocol,
queue private non-ranked trials and read its own results, and optionally
prepare a registration draft. Explicit submission permission also lets it
register or replace the owner's ranked Delivery Duel bot. Ordinary problem
submissions and contest submissions are not part of this API.

## CLI

On an OJP instance with the integration enabled, sign in and open **Coding
agent connection** from the profile or Delivery Duel page. Trial-only is the
default. Choose draft permission for browser approval, or **Allow ranked bot
submission from MCP** to let this token register tested code without a separate
browser approval. Existing tokens are not upgraded. The value is displayed once.
Pass it via a private environment variable, not in source, command arguments,
chat, or shared configuration. Tokens expire after 30 days and can be revoked.
Use separate tokens for different clients.

From an OJP checkout with Node and `npm ci` completed:

```powershell
$env:OJP_AGENT_URL = 'http://127.0.0.1:3118'
$env:OJP_AGENT_TOKEN = Read-Host 'OJP agent token' -MaskInput
npm run agent:delivery -- game
npm run agent:delivery -- trial python .\courier.py
npm run agent:delivery -- opponents
npm run agent:delivery -- trial-against OPPONENT_VERSION_ID python .\courier.py
npm run agent:delivery -- result TRIAL_ID
npm run agent:delivery -- draft TRIAL_ID "My courier" python .\courier.py
npm run agent:delivery -- submit DRAFT_ID SOURCE_DIGEST
```

The example uses PowerShell 7 and a local test origin. Omit `OJP_AGENT_URL`
for the production origin after the feature is enabled there. Only HTTPS or
loopback HTTP origins are accepted. Use the trial ID from the previous command.
A pending trial is not a failure; use the returned retry interval before
requesting its result again. The trial command accepts an optional UUID
request key so retrying an interrupted submission does not queue a second job.

## MCP

Register a local stdio server in an MCP-compatible coding agent. Set its
command to `node` and its arguments to the absolute path of
`scripts/ojp-agent.mjs` followed by `mcp`. Pass the token via the client's
private environment/secret settings and set the origin if not using production.
This process does not bind a port. It exposes only:

| Tool | Purpose |
| --- | --- |
| `get_game` | Fetch the Delivery Duel protocol and starter code |
| `list_opponents` | Find published bots whose owners allow trials. Pass the returned `next` cursor as `after` for the next page. |
| `run_trial` | Send code content to a private, unranked trial |
| `get_trial` | Read the caller's trial status, summary, and replay URL |
| `prepare_registration` | Create a browser review link from the exact tested code |
| `submit_registration` | Register that draft for rated evaluation with an explicitly authorized token |

The MCP tools accept code content, not arbitrary filesystem paths. Only the
interactive CLI can read an explicitly supplied local source file. MCP
stdout carries protocol messages, not diagnostics or tokens.

Set `opponentVersionId` on `run_trial` to use a bot returned by
`list_opponents`. Omit it to use the standard courier. If the selection is
no longer eligible before submission, choose again rather than falling back
to the standard courier. Once accepted, the trial stays pinned to the chosen
version. Always reuse the same opponent and code when retrying a request key.

## Registration

Preparing a draft requires a completed agent trial with 100 turns and no
fault on the user's bot. The language and source must have the same digest
as the trial; a loss to the standard bot is allowed. Drafts expire after
15 minutes or when the token expires, whichever comes first.

With a draft-only token, approve in the browser from the review link or the
connection settings. With a submission token, call `submit_registration`
with the draft's `id` as `draftId` and its `sourceDigest`. It must be the same
token that created the draft. This updates the registered bot and starts
normal ranked evaluation, so agents should call it only when asked to submit.

Both paths check code, token, owner, and the previous registered version in
the same transaction. If the registered bot changes, prepare a new draft.
Retrying the same draft cannot create another registered version. Revocation
invalidates pending drafts, and applied drafts discard their source copy.
Revocation does not interrupt trials that were already accepted.

## HTTP and deployment

The bearer API at `/api/agent/v1/delivery` uses:

- `GET /game` (read scope).
- `GET /opponents?after=UUID` (read scope; omit the cursor for the first page).
- `POST /trials` with `language`, `sourceCode`, and a UUID
  `Idempotency-Key` header (trial scope). Accepts optional `opponentVersionId`.
  An identical retry returns the existing job; reusing the key for different
  code or a different opponent is rejected.
- `GET /trials/:id` (read scope, owner only).
- `POST /drafts` with `trialId`, `name`, `language`, and `sourceCode`
  (optional draft scope).
- `POST /drafts/:id/submit` with `sourceDigest` (optional submission scope;
  only drafts created by that token).

All other agent operations are browser-session and same-origin only. The
proxy forwards only these exact method/path combinations to the bearer
handlers. It never treats a bearer token as a site session. The API does not
expose opponent source, hidden cases, administrative actions, or ordinary
problem submissions. Trials share the existing per-user and global queue
limits and isolated workers; additional tokens do not increase those limits.

After applying the existing Delivery Duel schema, apply
`npm run db:delivery:agent` as the application database owner. It adds the
three integration tables without modifying existing matches or standings.
Rebuild the Prisma client and app, then set `DELIVERY_AGENT_ENABLED=1` on the
web process. The integration also requires `DELIVERY_ARENA_ENABLED=1` and the
existing isolated worker. Production schema changes require reviewed rollout.

`npm run test:delivery:agent:http` exercises the CLI, stdio MCP client, scoped
Bearer API, real isolated judging, and both registration paths on a dedicated local
test database. See the `delivery` job in Judge Checks for the required fixture
environment.
