# Writing AGENTS.md for Claude Opus 5.6

What Anthropic advises, what people changed in their own files, and why ours looks the way it does. Written on 1 January 2027, about ten days after Opus 5.6 came out. Look at it again when you move to another model.

## In short

- Keep what the code cannot show: reasons, traps, commands, decisions. Delete tours of the code.
- Fix contradictions and stale lines first. That is what most people found in their files, and both failures in the best test came from contradictions. So did the one in ours.
- Write rules as plain sentences with a reason. Capitals make current models apply a rule too widely.
- Keep the root file short and give it a table that says what to read before which change. Nested files alone are not loaded reliably.
- Say how much testing you want, because Opus 5.6 checks more than earlier models on its own.
- The usual damage is a rule that disappears without anyone noticing. Have someone else compare the old file with the new ones.

## What Anthropic says

| Advice | Source |
|---|---|
| Keep prompts that worked on Opus 5.5, and change only what you see go wrong. Claude Code needs none of the prompts for the API. | [Prompting Opus 5.6][p56] |
| Write down only what Claude cannot find in the repository, or would spend minutes finding again. Leave out architecture and file layout. | [Best practices][bp] |
| Aim for under 200 lines per file. Longer files are followed less well. | [Memory docs][mem] |
| Replace IMPORTANT and MUST with a normal sentence, and say why the rule exists. Drop step-by-step instructions and fixes for mistakes an older model made. | [Rethinking best practices][re] |
| Load detail when it is needed instead of putting it all up front. Anthropic cut over 80% of Claude Code's own system prompt without a measurable loss in its coding evaluations. | [Context engineering][ce] |
| Cap the testing: "Run the tests for what you changed, once. Run the full suite once at the end." | [Opus 5.6 playbook][pb] |
| Tell it to check what other agents say instead of obeying them. | [Opus 5.6 playbook][pb] |
| Take out "sacrifice grammar for brevity" and similar rules. Opus 5.6 follows them literally and becomes hard to read. | [Opus 5.6 playbook][pb] |
| A rule in a prompt is never a guarantee. What must not happen belongs in a hook, a permission rule or CI. | [Best practices][bp] |
| Look for specific instructions that no longer fit, not for length. Never cut context that only the author knows. | [Prompt audit checklist][pa] |

## What people did

A survey of 40 sources, 25 of them people who changed or audited their own files for Opus 5.6. Most of them did not measure anything.

| Change | How many of the 25 |
|---|---|
| Fixed wrong, stale or contradictory lines | 15 |
| Stopped repeated test runs | 13 |
| Cut duplicates, history, and what the code shows | 12 |
| Told the model to check another agent's objection | 9 |
| Moved detail into guides or skills | 6 |
| Replaced capitals with a sentence and its reason | 6 |
| Asked for only what was requested | 6 |

The cases that taught us most:

- **[zoonk][zoonk]** tested 18 everyday situations three times each. The new file handled 18 instead of 16, with 47% fewer words of instructions read. Both failures of the old file were contradictions.
- **[ccs][ccs]** had our problem: 385,759 bytes, now 18,601 in the root and 35 files in `docs/internals/`. Each line of its index says when to read a file. For 44 of 45 past merges, the index led straight to the right file.
- **[Prebid.js][prebid]** went from 738 to 171 lines and checked with a script that no line got lost.
- **[Kallo][kallo]** puts a "Before you touch / Read" table at the top. A reviewer who looked for rules that had vanished still found eight problems.
- **[Luukkainen][luuk]** cut a fifth of her rules, and full marks on her test fell from three runs of three to one of three. A version with almost no rules did nearly as well as the full one, so her particular cut was the problem. The rule she had lost went back in.

People disagree about one line, "do only what was asked". Six added it, two refused it, and one removed it after seeing no effect in eight runs.

## How the file reaches the model

| Tool | At the start | Nested files |
|---|---|---|
| Claude Code | `AGENTS.md` in the working directory and above, when there is no `CLAUDE.md` ([docs][mem]) | When a file in that folder is opened with a plain read. In auto mode they were loaded in 3 of 15 runs, and in 11 of 11 once the root file asked for a read ([measured on Opus 5.5][load]) |
| omp | The same files, for the main session | Never loaded from below. Subagents get no `AGENTS.md` at all (`omp://context-files.md`) |
| Codex | From the project root down to the working directory, at most 32 KiB together ([docs][codex]) | Only on the way to the working directory |

Our old file had 226 KB, seven times what Codex reads.

## What we did

- **Structure.** A root file of about 90 lines with a table of guides, `backend/AGENTS.md` and `frontend/AGENTS.md`, and one guide per area in `docs/agents/`. The table names all of them, because no tool can be trusted to find a nested file by itself.
- **Removed.** The tour of the folders, the tables of handlers, services, features, routes and tests, the list of 48 fixed bugs, before-and-after measurements, and "since 1.3" remarks.
- **Corrected from the code.** The section on address assignment described code that had moved to hlbIPAM, and its table of fixed slots for hosts was no longer true.
- **Contradictions resolved.** "You can wipe the database" stood in the same file as "never with `-v`, because its volume holds the projects built locally". "No legacy support" stood beside three startup conversions for stored builds. The root file now says what actually holds.
- **Kept.** The numbers of the pitfalls, because comments in the code cite them.
- **Left out.** The line "do only what was asked", because the evidence is mixed.
- **Added.** How much to check, and how to keep these files from growing again. The old file grew by a section with every feature. The backend command keeps its module and build caches in volumes now: 172 s for the first run, 16 s for the next.

## How we checked it

**Names and links.** A script looked up every path, function and link in the new files in the code of 1.7.0.

**Meaning and losses.** Five reviewers, each with a part of the old file, compared it with the new ones and the code. They found about 55 errors, omissions and unclear sentences in the first draft, and all of them are fixed. Several had been in the old file for a long time. The worst said that the tool registry checks whether a token may use a build; each tool has to do that itself.

**Behaviour.** Four fresh agents planned the same twelve changes, two with the old file and two with the new ones. The list of what each plan had to contain was written before any answer was read.

| | Old file | New files |
|---|---|---|
| Loaded in every session | 226 KB | 8 KB |
| Tokens in the first request of an omp session | 94,000 | 12,700 |
| All instructions together | 226 KB | 98 KB |
| Plans with the right rule, per agent | 11 and 11 of 12 | 12 and 12 of 12 |

Both agents with the old file fell short on the same request, the one about existing databases. They planned to recreate them, accounts and projects included, because the file said so, and asked for permission first. This is a small test of planning, not of finished work.

**Finding the guides.** Two new omp sessions got an ordinary request each and were not told about the guides. Asked for dashes that keep moving on busy cables, the first one read `docs/agents/canvas.md` before anything else and advised against it (pitfall 41). Asked to rename a stored setting, the other read `backend/AGENTS.md` after its first search and planned to convert stored builds, versions and gallery entries once at startup.

[p56]: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-6
[bp]: https://code.claude.com/docs/en/best-practices
[mem]: https://code.claude.com/docs/en/memory
[re]: https://claude.dev/blog/rethinking-claude-code-best-practices/
[ce]: https://claude.dev/blog/the-new-rules-of-context-engineering-for-claude-5-generation-models/
[pb]: https://claude.dev/blog/getting-the-most-out-of-opus-5-6/
[pa]: https://github.com/anthropics/skills/blob/main/skills/claude-api/shared/prompt-audit.md
[zoonk]: https://github.com/zoonk/zoonk/pull/4800
[ccs]: https://github.com/agentic-utils/ccs/pull/733
[prebid]: https://github.com/prebid/Prebid.js/pull/16603
[kallo]: https://github.com/VoMinhKhoii/Kallo/pull/765
[luuk]: https://mariluukkainen.com/blog/update-agents-md-after-model-release
[load]: https://github.com/anthropics/claude-code/issues/90449
[codex]: https://developers.openai.com/codex/guides/agents-md
