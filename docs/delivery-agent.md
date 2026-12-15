# Delivery Duel agent integration

The local connector runs the user's existing coding agent outside OJP. OJP
does not receive an AI provider API key. The agent can fetch the protocol,
queue private non-ranked trials and read its own results, and optionally
prepare a registration draft. Explicit submission permission also lets it
register or replace the owner's ranked Delivery Duel bot. Additional opt-in
permissions cover public practice problems. This API never submits to a
contest or a virtual contest.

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
npm run agent:delivery -- trial-against OPPONENT_VERSION_ID python .\courier.py --map bottleneck --seed 783 --swap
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
| `list_following` | Read the signed-in owner's followed players, with optional `after` cursor. Requires an explicit `social:read` grant. |
| `run_trial` | Send code content to a private, unranked trial |
| `get_trial` | Read the caller's trial status, summary, and replay URL |
| `prepare_registration` | Create a browser review link from the exact tested code |
| `submit_registration` | Register that draft for rated evaluation with an explicitly authorized token |
| `get_registration` | Read your version's placement status and published standing, optionally by version ID |
| `get_replay` | Read a public or own trial replay, scoring events, and key score swings; up to 25 turns per call |
| `compare_delivery` | Run a private paired comparison of two bot versions |
| `get_delivery_comparison` | Read matched scores, win counts, margin changes, and replay IDs |
| `get_practice_problem` | Read a public practice problem and its published samples |
| `submit_practice` | Submit to the standard judge for a public ordinary practice problem |
| `get_practice_submission` | Read your practice verdict, score, time and memory |
| `compare_heuristic` | Score two solutions on the same published samples without submitting |
| `get_heuristic_comparison` | Read paired sample scores, mean change and regressed samples |

The MCP tools accept code content, not arbitrary filesystem paths. Only the
interactive CLI can read an explicitly supplied local source file. MCP
stdout carries protocol messages, not diagnostics or tokens.

Set `opponentVersionId` on `run_trial` to use a bot returned by
`list_opponents`. Omit it to use the standard courier. If the selection is
no longer eligible before submission, choose again rather than falling back
to the standard courier. Once accepted, the trial stays pinned to the chosen
version. Always reuse the same opponent and code when retrying a request key.
Select **Read following list** when issuing a new token to use `list_following`
or restrict `list_opponents` using `following: true`. This scope cannot
follow, send invitations, accept matches, or bypass opponent consent.
Set optional `scenario` in `run_trial`, for example
`{"map":"bottleneck","seed":783,"flipped":true}`. The maps are
`classic`, `short`, `long` and `bottleneck`. Seeds are integers from 0 to
2147483647. `flipped` swaps starts and initial pickup priority. Omitted
settings keep the original defaults: classic, seed 11, unswapped. The
queued response, `get_trial`, and `get_replay` echo the saved conditions.
Changing those conditions on a retry requires a new request key.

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

## Results and comparisons

Call `get_registration` with the `versionId` returned by
`submit_registration` to poll placement. Progress is reported as evaluation
sets. Once that version is ranked, `delta` compares the current published
standing against the previous one captured at registration. A positive
`rankChange` is an improvement. Old registrations may have no saved baseline.

`get_replay` accepts a `matchId`, optional `fromTurn`, and `limit`. Starting
at turn 0 includes the initial state. Use `nextTurn` to continue. It does not
return opponent source, and a private replay is only readable by its owner.

`compare_delivery` accepts `baseline` and `candidate` objects containing
`language` and `sourceCode`, with an optional `opponentVersionId` from
`list_opponents`. The opponent defaults to the standard courier. Both codes
play the same scenarios. Omit `scenarios` for the original two scenarios,
or provide one or two distinct scenario objects in `scenarios`. For a
side-balanced test choose the same map and seed and include both values
of `flipped`. A chosen opponent's
published version stays pinned. A comparison queues two matches per scenario, shares
the normal trial limits, and has no effect on rating. The average margin
change includes only scenarios completed without a bot fault in both runs.

## Practice problems

Choose the practice permissions separately when issuing a token. Reading
public practice problems is available on its own; enabling normal practice
submissions or public heuristic comparisons adds reading permission
automatically. Existing tokens keep their original permissions.

- `get_practice_problem`: pass the ID from the problem URL. Only public
  problems outside ongoing or scheduled contests are available. Use
  `nextSampleOffset` for more samples, or the problem page if an oversized text
  field is returned as `null`.
- `submit_practice`: pass `problemId`, `language`, and `sourceCode`. It
  queues a real standard judge submission, not a sample run. Use
  `get_practice_submission` with the returned ID to read the verdict. Case
  names, inputs, outputs and internal diagnostics are not returned.
  Interactive, heuristic, contest and virtual-contest submission are excluded.
- `compare_heuristic`: pass `problemId`, `baseline`, `candidate` and up to
  five distinct `sampleIndices` from `get_practice_problem` (the first five
  are used if omitted). This runs only the published sample input/output pairs
  and uses one pinned scorer revision. Samples must total at most 64 KiB and
  numeric comparison requires a dedicated bubblewrap worker. Neither hidden
  provisional cases nor system cases are run. Interactive and grid-game
  problems are excluded.

Comparisons never create normal submissions or change rankings. For heuristic
comparisons, `averagePairedDelta` uses samples valid for both versions.
Per-sample `outcome` accounts for maximize/minimize and invalid solutions.
Do not compare separate average scores without also checking valid sample counts.

For either comparison or a normal practice submission, reuse the same
optional `requestKey` to recover from a lost response. Reusing it for
different code in the same tool is rejected. Run status tools return the
result when judging completes.

## HTTP and deployment

The bearer API at `/api/agent/v1/delivery` uses:

- `GET /game` (read scope).
- `GET /opponents?after=UUID` (read scope; omit the cursor for the first page).
- `POST /trials` with `language`, `sourceCode`, and a UUID
  `Idempotency-Key` header (trial scope). Accepts optional `opponentVersionId` and `scenario`.
  An identical retry returns the existing job; reusing the key for different
  code, a different opponent, or different conditions is rejected.
- `GET /trials/:id` (read scope, owner only).
- `POST /drafts` with `trialId`, `name`, `language`, and `sourceCode`
  (optional draft scope).
- `POST /drafts/:id/submit` with `sourceDigest` (optional submission scope;
  only drafts created by that token).

The additional tools use `POST /api/agent/v1/tools/<tool-name>` with their
documented JSON arguments. Set the `Idempotency-Key` header on
`compare_delivery`, `submit_practice`, and `compare_heuristic`.

Token management and browser draft approval remain browser-session and
same-origin only. The
proxy forwards only these exact method/path combinations to the bearer
handlers. It never treats a bearer token as a site session. The API does not
expose opponent source, hidden cases, administrative actions, or contest
submissions. Trials share the existing per-user and global queue
limits and isolated workers; additional tokens do not increase those limits.

After applying the existing Delivery Duel schema, apply
`npm run db:delivery:agent` as the application database owner. It adds the
three integration tables without modifying existing matches or standings.
Run `npm run db:agent-tools` to add the comparison and version-baseline table.
Rebuild the Prisma client and app, then set `DELIVERY_AGENT_ENABLED=1` on the
web process. The integration also requires `DELIVERY_ARENA_ENABLED=1` and the
existing isolated worker. Production schema changes require reviewed rollout.

`npm run test:delivery:agent:http` exercises the CLI, stdio MCP client, scoped
Bearer API, real isolated judging, and both registration paths on a dedicated local
test database. See the `delivery` job in Judge Checks for the required fixture
environment.
