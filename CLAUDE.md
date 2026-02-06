# Agent Chat PoC — Three-Agent Debate via MCP

## Architecture

Three AI agents collaborate via MCP tools backed by shared files:

```
node scripts/orchestrator.js "report text"
  Phase 1 — Debate (concurrent):
    → Spawns 2 `claude -p` processes, each with its own MCP server child
    → Defender and Challenger exchange messages via send_message / wait_for_reply
    → Turn synchronization via turn.txt (written after conversation.json to avoid races)
  Phase 2 — Judgement (sequential):
    → Spawns a Judge `claude -p` process
    → Reads transcript via get_conversation, writes final-report.md via write_report
  Output:
    → conversation.md, final-report.md, and raw data in a timestamped output/ subdirectory
```

Uses the `claude` CLI directly — no API key needed. Authenticates via Claude Max plan.

## Setup

```bash
npm install
```

Requires `claude` CLI installed and authenticated.

## Running

```bash
node scripts/orchestrator.js "AI will replace all jobs by 2030"
node scripts/orchestrator.js path/to/report.txt
```

Progress logs go to stderr. Output files go to `output/debate-<timestamp>/`.

## Files

- `servers/mcp-chat.js` — Stdio MCP server with turn-based chat tools
- `scripts/orchestrator.js` — Spawns agents via `claude -p`, runs debate + judge phases

## Synchronization

Turn-taking uses a separate `turn.txt` file to avoid JSON parse races. Write order in `send_message`:
1. Write `conversation.json` (full JSON, synced)
2. Write `turn.txt` (flips turn to other agent)

The waiting agent polls only `turn.txt`. When it sees its turn, `conversation.json` is guaranteed complete.

## Configuration Constants (in orchestrator.js)

- `MODEL` — Model alias (default: `haiku`)
- `MAX_ROUNDS` — Messages each agent sends (default: `10`)
- `AGENT_TIMEOUT_MS` — Per-agent timeout in ms (default: `0` = no limit)
