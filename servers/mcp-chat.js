import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const conversationPath = process.argv[2];
const outputDir = process.argv[3];
if (!conversationPath || !outputDir) {
  console.error('Usage: node mcp-chat.js <conversation.json path> <output dir>');
  process.exit(1);
}

// Turn lives in a separate file to avoid JSON parse races.
// Write order in send_message: conversation.json first, then turn.txt.
// This guarantees the JSON is fully flushed before the other agent sees the turn flip.
const turnPath = conversationPath.replace('conversation.json', 'turn.txt');

function readConversation() {
  return JSON.parse(readFileSync(conversationPath, 'utf-8'));
}

function writeConversation(data) {
  writeFileSync(conversationPath, JSON.stringify(data, null, 2));
}

function readTurn() {
  return readFileSync(turnPath, 'utf-8').trim();
}

function writeTurn(turn) {
  writeFileSync(turnPath, turn);
}

const OTHER = { agent_a: 'agent_b', agent_b: 'agent_a' };
const NAMES = { agent_a: 'Defender', agent_b: 'Challenger' };
const log = (msg) => process.stderr.write(`[mcp-chat] ${msg}\n`);

const server = new McpServer({
  name: 'mcp-chat',
  version: '0.1.0',
});

server.tool(
  'send_message',
  'Send a message to the other agent. Only works when it is your turn.',
  { from: z.enum(['agent_a', 'agent_b']), content: z.string() },
  async ({ from, content }) => {
    try {
      log(`send_message from ${NAMES[from]}...`);
      const turn = readTurn();
      if (turn !== from) {
        log(`  rejected — not ${NAMES[from]}'s turn (current: ${turn})`);
        return { content: [{ type: 'text', text: `Error: not your turn. Current turn: ${turn}` }] };
      }
      const conv = readConversation();
      conv.messages.push({ from, content, timestamp: Date.now() });
      // Write conversation FIRST, then flip turn — guarantees JSON is complete before other agent reads
      writeConversation(conv);
      writeTurn(OTHER[from]);
      log(`  sent (msg #${conv.messages.length}). Turn → ${NAMES[OTHER[from]]}`);
      return { content: [{ type: 'text', text: `Message sent. Turn is now ${OTHER[from]}.` }] };
    } catch (err) {
      log(`  ERROR in send_message: ${err.message}`);
      return { content: [{ type: 'text', text: `Error: ${err.message}` }] };
    }
  },
);

server.tool(
  'wait_for_reply',
  'Block until it is your turn, then return the latest message. Times out after timeout_seconds.',
  { participant: z.enum(['agent_a', 'agent_b']), timeout_seconds: z.number().default(120) },
  async ({ participant, timeout_seconds }) => {
    try {
      log(`wait_for_reply — ${NAMES[participant]} waiting...`);
      const deadline = Date.now() + timeout_seconds * 1000;
      while (Date.now() < deadline) {
        const turn = readTurn();
        if (turn === participant) {
          // Turn file says it's our turn — conversation.json is guaranteed complete
          const conv = readConversation();
          const last = conv.messages.at(-1);
          const text = last
            ? `[${last.from}]: ${last.content}`
            : '(no messages yet — you go first)';
          log(`  ${NAMES[participant]}'s turn now (${conv.messages.length} msgs)`);
          return { content: [{ type: 'text', text }] };
        }
        await new Promise((r) => setTimeout(r, 500));
      }
      log(`  ${NAMES[participant]} timed out after ${timeout_seconds}s`);
      return { content: [{ type: 'text', text: `Error: timed out waiting for reply after ${timeout_seconds}s.` }] };
    } catch (err) {
      log(`  ERROR in wait_for_reply: ${err.message}`);
      return { content: [{ type: 'text', text: `Error: ${err.message}` }] };
    }
  },
);

server.tool(
  'get_conversation',
  'Return the full conversation history.',
  {},
  async () => {
    try {
      log(`get_conversation`);
      const conv = readConversation();
      log(`  returning ${conv.messages.length} messages`);
      return { content: [{ type: 'text', text: JSON.stringify(conv.messages, null, 2) }] };
    } catch (err) {
      log(`  ERROR in get_conversation: ${err.message}`);
      return { content: [{ type: 'text', text: `Error: ${err.message}` }] };
    }
  },
);

const REPORT_NAMES = { agent_a: 'defender-report.md', agent_b: 'challenger-report.md', judge: 'final-report.md' };

server.tool(
  'write_report',
  'Write your final report as a markdown file. Call this once when the debate is over.',
  { from: z.enum(['agent_a', 'agent_b', 'judge']), markdown: z.string() },
  async ({ from, markdown }) => {
    try {
      const name = NAMES[from] ?? from;
      log(`write_report from ${name}...`);
      const filename = REPORT_NAMES[from];
      const filepath = join(outputDir, filename);
      writeFileSync(filepath, markdown);
      log(`  wrote ${filename}`);
      return { content: [{ type: 'text', text: `Report written to ${filename}.` }] };
    } catch (err) {
      log(`  ERROR in write_report: ${err.message}`);
      return { content: [{ type: 'text', text: `Error: ${err.message}` }] };
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
