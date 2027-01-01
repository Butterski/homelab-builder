# LLM access: MCP, the chat and proposals

Models work with a user's builds in two ways: clients connect to `/mcp` (`internal/mcpserver`), and the chat panel runs on a provider key the user brings (`internal/assistant/agent.go`, `frontend/src/features/assistant/`). Both use one tool registry (`internal/assistant/tools*.go`) and one rule: a model never writes to a build. It makes a proposal, and the owner applies it.

`docs/MCP.md` and `docs/AI-ASSISTANT-SECURITY.md` tell users what we promise here. Keep them true.

## Proposals

```
propose_changes -> ApplyTopologyOps (in memory) -> PreviewTopology (dry run, rolled back) -> DiffBuilds -> stored as pending
POST /builds/:id/proposals/:pid/apply -> the operations run again on the newest revision, then a normal save
```

- There is one pending proposal per build. A new one replaces it. `source` says where it comes from: `mcp`, `chat` or `import`.
- Apply keeps edits made since the proposal was created. If the operations no longer fit, the proposal becomes a `conflict` (409).
- **Partial apply** takes `exclude`. An excluded operation takes the ones that need it along (`DependencyClosure`). A subset that does not fit is a 422 and leaves the proposal pending.
- **Automatic apply** is a switch per build, for chat proposals without removals, without validation errors and with at most 25 changes (`AutoApplyCheck`). The browser asks for it, and the server checks again inside the lock.
- New devices keep their ids in the stored operations. A position the server chose is not stored: it is chosen again on refresh and apply, against the canvas as it is then. A position the model gave stays.
- `set_plan` is a JSON merge patch on the gaming plan, so it runs on a newer revision like any other operation.
- Only an `import` may set `port_config` (`ApplyOptions.OwnerOps`).
- `DiffBuilds` compares devices, guests and cables field by field. Add every field a new operation can set. Otherwise the owner does not see that change, and a proposal with nothing else is refused because it "does not change the build".

The change-set engine (`services/topology_ops*.go`, `topology_ports.go`, `topology_layout.go`) follows the rules of the canvas: handles, port counts, loops, rack units, Wi-Fi. The other guides list them under "Change together".

## Tools and instructions

- `Registry.Call` checks arguments against the tool's schema and the actor's scope and tool list, and audits calls that change something. It does not check the build. A handler passes its `build_id` through `ownedBuildID`, or asks `actor.CanAccess` when it finds the build another way. A handler that forgets this opens all of the owner's builds to a token that was limited to one.
- `assistant.Instructions` and the tool list are computed once at startup and do not depend on the build, because providers cache them as a prefix. What varies (the kind of build, the selection, the outline of a new revision) goes into the note with the user's message. The owner's standing rules are the exception: `Turn.system` adds them to the system prompt, and MCP clients get them from `get_build`.
- Skills are Markdown files in `internal/assistant/skills/`, embedded and parsed at startup. A malformed one stops the server. Users cannot write skills.

## The chat

`POST /api/assistant/chat` streams server-sent events, written by `agent.go` and read by `features/assistant/api/chat.ts`. Change both together.

- One turn per user runs at a time, with at most 12 model calls. It ends when the model asks a question (`ask_user`), at the turn's token limit, or on Stop.
- While a `propose_changes` call is being written, `opScanner` picks out complete operations and the canvas shows them as a draft. Every draft is out before the event that says the call is complete.
- A reply that is cut off is stored as far as it was written, so the transcript and the next turn agree. The client reads the thread again after anything but a clean end.
- `features/assistant/store/assistant-store.ts` is not persisted. The transcript on screen is the server's.

## Keys and tokens

- A provider key is write-only. Its fields are `json:"-"`, and only `ResolveCredentials` decrypts it, for one request. Never log, return or store the plaintext.
- Changing the provider or the base URL wipes the key unless a new one comes with the request.
- Keys are sealed with AES-256-GCM and bound to their owner (`internal/secrets`).
- All provider calls use `AssistantSettingsService.HTTPClient()`, which checks the resolved address on every dial (pitfall 40).
- An access token is stored as its SHA-256. `/mcp` always asks for one, even when login is off. Routes for a signed-in user never accept it, so a token cannot make tokens.
- The SQL logger runs with `ParameterizedQueries: true`, so chat text and ciphertext never reach the log.
- Model output is not trusted: the chat renders Markdown without raw HTML and without images.

## Change together

| Rule | Backend | Frontend |
|---|---|---|
| Which operations an excluded one takes along | `services/proposal_ops.go` (`DependencyClosure`) | `features/builder/api/proposals.ts` |
| The events of a turn | `internal/assistant/agent.go` | `features/assistant/api/chat.ts` |

## Pitfalls

### Pitfall 11: The SDKs' default clients read the server's credentials

`anthropic.NewClient()` and `openai.NewClient()` take keys and base URLs from the environment. A user's request must never run on the server's credentials, so build the services with explicit options, as `internal/llm` does.

### Pitfall 24: Step texts in the chat are plain text

The `detail` and `summary` of a step and the name of a tool come from what the model wrote. The server cuts them to one line (`brief`) and the client renders them as text. The Markdown renderer would let a model draw links outside its reply.
