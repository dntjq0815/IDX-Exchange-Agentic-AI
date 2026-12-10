import { pathToFileURL } from "node:url";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { pool } from "./db.ts";
import { orchestrate, sampleQuestions } from "./orchestrator.ts";
import { clearSession } from "./session.ts";

export { sampleQuestions };

function wantsExamples(text: string): boolean {
  if (/^(hi|hello|hey|help|examples?|menu|\?)$/i.test(text)) return true;
  if (text.length > 80) return false;
  return /\b(sample questions|example questions|what can i ask|what can you do|what should i ask)\b/i.test(text);
}

export async function handleMessage(
  userId: string,
  message: string
): Promise<string> {
  const text = message.trim();
  if (!text) return `Tell me what you're looking for.\n\n${sampleQuestions()}`;
  if (wantsExamples(text)) return sampleQuestions();
  if (/^(clear|reset|start over)$/i.test(text)) {
    clearSession(userId);
    return `Started a new search. Which city are you looking in?\n\n${sampleQuestions()}`;
  }
  return orchestrate(text, userId);
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const userId = "local";
  const rl = readline.createInterface({ input, output });
  console.log(`${sampleQuestions()}\n`);
  console.log("Ask about listings, a market, similar homes, or a term. 'clear' starts over, 'help' shows examples, 'quit' exits.\n");
  rl.setPrompt("You: ");
  rl.prompt();
  for await (const line of rl) {
    if (/^(quit|exit)$/i.test(line.trim())) break;
    console.log(`Agent: ${await handleMessage(userId, line)}\n`);
    if (!input.readableEnded) rl.prompt();
  }
  rl.close();
  await pool.end();
}
