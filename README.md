# Agent Chat PoC

Two AI agents debate a claim through MCP tools, then a third agent (Judge) writes the final report.

## How It Works

```
Orchestrator
  ├── Phase 1: Debate (concurrent)
  │   ├── Defender — defends the claim
  │   └── Challenger — challenges the claim
  │   (communicate via shared conversation.json through MCP tools)
  │
  └── Phase 2: Judgement (sequential)
      └── Judge — reads the transcript, writes final-report.md
```

Each agent is a `claude -p` process with an MCP server providing chat tools (`send_message`, `wait_for_reply`, `get_conversation`, `write_report`). Turn-based synchronization prevents race conditions.

## Prerequisites

- [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated (Max plan or API key)
- Node.js 18+

## Setup

```bash
npm install
```

## Usage

Pass a claim as a string:

```bash
node scripts/orchestrator.js "AI will replace all jobs by 2030"
```

Or pass a file containing the report/claim:

```bash
node scripts/orchestrator.js path/to/report.txt
```

Via npm script:

```bash
npm run debate -- "The EU AI Act will stifle innovation"
```

## Output

Each run creates a timestamped directory under `output/`:

```
output/debate-2026-02-06T01-23-45/
├── conversation.json    # Raw message data
├── conversation.md      # Formatted debate transcript
├── turn.txt             # Turn synchronization file
└── final-report.md      # Judge's analysis and verdict
```

Progress is printed to stderr as the debate unfolds:

```
Starting debate...
  Model: sonnet
  Rounds: 10
  Topic: AI will replace all jobs by 2030

  [1/10] Defender: Opening Defense: AI Will Replace All Jobs by 2030...
  [1/10] Challenger: Challenge #1: The Exponential Fallacy...
  [2/10] Defender: Counter-Defense: You Underestimate...
  ...

Debate complete. Judge is reviewing...

Output written to output/debate-2026-02-06T01-23-45/
```

## Configuration

Constants at the top of `scripts/orchestrator.js`:

| Constant | Default | Description |
|---|---|---|
| `MODEL` | `sonnet` | Claude model alias |
| `MAX_ROUNDS` | `10` | Messages each agent sends |
| `AGENT_TIMEOUT_MS` | `0` | Per-agent timeout in ms (0 = no limit) |
