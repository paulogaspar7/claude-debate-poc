import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ── Config ──────────────────────────────────────────────────────────────
const MODEL = 'haiku'; // 'sonnet'
const MAX_ROUNDS = 10;
const AGENT_TIMEOUT_MS = 0; // 0 = no limit

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const SERVER_PATH = resolve(ROOT, 'servers', 'mcp-chat.js');
const MCP_CONFIG_PATH = resolve(ROOT, '.mcp-debate.json');
const OUTPUT_DIR = resolve(ROOT, 'output');

// ── CLI arg — accepts inline text or a file path ────────────────────────
const arg = process.argv[2];
if (!arg) {
  console.error('Usage: node scripts/orchestrator.js "claim to debate"');
  console.error('       node scripts/orchestrator.js path/to/report.txt');
  process.exit(1);
}
const reportText = existsSync(arg) ? readFileSync(arg, 'utf-8').trim() : arg;

// ── System prompts ──────────────────────────────────────────────────────
const DEFENDER_PROMPT = `You are Agent A — the Defender. Your job is to defend the following report/claim:

<report>
${reportText}
</report>

RULES:
- You communicate with Agent B (the Challenger) ONLY via the MCP tools: send_message, wait_for_reply, get_conversation.
- Your participant ID is "agent_a".
- You go FIRST. Send your opening defence immediately using send_message.
- After sending, call wait_for_reply to hear Agent B's challenge.
- Conduct exactly ${MAX_ROUNDS} exchanges (you send ${MAX_ROUNDS} messages total).
- After your final send_message AND receiving Agent B's final reply, stop. Do NOT call write_report — a separate judge will handle that.`;

const CHALLENGER_PROMPT = `You are Agent B — the Challenger. Your job is to critically challenge the following report/claim:

<report>
${reportText}
</report>

RULES:
- You communicate with Agent A (the Defender) ONLY via the MCP tools: send_message, wait_for_reply, get_conversation.
- Your participant ID is "agent_b".
- Agent A goes first. Start by calling wait_for_reply to hear their opening.
- Then send your challenge via send_message.
- Conduct exactly ${MAX_ROUNDS} exchanges (you send ${MAX_ROUNDS} messages total).
- After your final send_message, stop. Do NOT call write_report — a separate judge will handle that.`;

const JUDGE_PROMPT = `You are the Judge. A structured debate just took place between a Defender and a Challenger about the following claim:

<report>
${reportText}
</report>

Your task:
1. Call get_conversation to read the full debate transcript.
2. Analyze both sides objectively.
3. Call write_report (with from="judge") to write a well-formatted markdown final report that includes:
   - A brief summary of the claim
   - Key arguments from the Defender
   - Key arguments from the Challenger
   - Your assessment: which side made the stronger case and why
   - A nuanced final verdict
   - Any areas of agreement or remaining open questions`;

// ── Run a single agent via 'claude' CLI ─────────────────────────────────
function runAgent(systemPrompt, userPrompt, allowedTools, label) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p',
      '--system-prompt', systemPrompt,
      '--model', MODEL,
      '--mcp-config', MCP_CONFIG_PATH,
      '--strict-mcp-config',
      '--allowedTools', allowedTools,
      '--output-format', 'text',
      '--no-session-persistence',
    ];

    const proc = spawn('claude', args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    proc.stdin.write(userPrompt);
    proc.stdin.end();

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => { stdout += d; });
    proc.stderr.on('data', (d) => {
      stderr += d;
      process.stderr.write(`[${label}] ${d}`);
    });

    const timer = AGENT_TIMEOUT_MS > 0
      ? setTimeout(() => { proc.kill('SIGTERM'); reject(new Error(`${label} timed out after ${AGENT_TIMEOUT_MS}ms`)); }, AGENT_TIMEOUT_MS)
      : null;

    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (code !== 0) reject(new Error(`${label} exited with code ${code}: ${stderr.slice(-500)}`));
      else resolve(stdout.trim());
    });
    proc.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(err);
    });
  });
}

// ── Main ────────────────────────────────────────────────────────────────
async function main() {
  // Prepare output directory and seed files
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const runDir = resolve(OUTPUT_DIR, `debate-${ts}`);
  mkdirSync(runDir, { recursive: true });

  const convPath = resolve(runDir, 'conversation.json');
  const turnPath = resolve(runDir, 'turn.txt');
  writeFileSync(convPath, JSON.stringify({ messages: [] }, null, 2));
  writeFileSync(turnPath, 'agent_a');

  // Write MCP config pointing at this run's conversation and output dir
  const runMcpConfig = {
    mcpServers: {
      chat: { command: 'node', args: [SERVER_PATH, convPath, runDir] },
    },
  };
  writeFileSync(MCP_CONFIG_PATH, JSON.stringify(runMcpConfig, null, 2));

  console.error('Starting debate...');
  console.error(`  Model: ${MODEL}`);
  console.error(`  Rounds: ${MAX_ROUNDS}`);
  console.error(`  Topic: ${reportText.slice(0, 80)}${reportText.length > 80 ? '...' : ''}`);
  console.error('');

  // Monitor conversation progress in the background
  const LABELS = { agent_a: 'Defender', agent_b: 'Challenger' };
  let seenMessages = 0;
  const monitor = setInterval(() => {
    try {
      const conv = JSON.parse(readFileSync(convPath, 'utf-8'));
      while (seenMessages < conv.messages.length) {
        const msg = conv.messages[seenMessages];
        const label = LABELS[msg.from] ?? msg.from;
        const round = Math.ceil((seenMessages + 1) / 2);
        const preview = msg.content.split('\n')[0].slice(0, 100);
        console.error(`  [${round}/${MAX_ROUNDS}] ${label}: ${preview}`);
        seenMessages++;
      }
    } catch {}
  }, 2000);

  // Phase 1: Debate
  const debateTools = 'mcp__chat__send_message,mcp__chat__wait_for_reply,mcp__chat__get_conversation';
  await Promise.all([
    runAgent(DEFENDER_PROMPT, 'Begin the debate now. Use your MCP tools to communicate.', debateTools, 'Defender'),
    runAgent(CHALLENGER_PROMPT, 'Begin the debate now. Use your MCP tools to communicate.', debateTools, 'Challenger'),
  ]);
  clearInterval(monitor);

  // Phase 2: Judge
  console.error('\nDebate complete. Judge is reviewing...');
  const judgeTools = 'mcp__chat__get_conversation,mcp__chat__write_report';
  await runAgent(JUDGE_PROMPT, 'Read the debate and write your final report.', judgeTools, 'Judge');

  // Write conversation transcript markdown
  const conversation = JSON.parse(readFileSync(convPath, 'utf-8'));

  let md = `# Debate: ${reportText}\n\n`;
  md += `**Model:** ${MODEL} | **Rounds:** ${MAX_ROUNDS} | **Date:** ${new Date().toISOString().slice(0, 10)}\n\n`;
  md += `---\n\n`;
  for (const msg of conversation.messages) {
    md += `### ${LABELS[msg.from] ?? msg.from}\n\n${msg.content}\n\n---\n\n`;
  }

  writeFileSync(resolve(runDir, 'conversation.md'), md);
  console.error(`\nOutput written to ${runDir}/`);
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});
