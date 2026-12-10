import { extractEmail, isEmailApproval, isEmailCancel } from "./email.ts";
import { parsePropertyQuery, type PropertyFilters } from "./parser.ts";
import {
  isEmailQuestion,
  isKnowledgeQuestion,
  isMarketQuestion,
  isSearchQuestion,
  isSimilarQuestion,
} from "./questions.ts";
import { peekSession } from "./session.ts";

export type Intent = "search" | "market" | "recommend" | "knowledge" | "email" | "mixed" | "unknown";

export const UNSURE_REPLY =
  "I'm not sure how to help with that. Try asking about properties or market trends.";

export interface AgentHandlers {
  search: (query: string, userId: string) => Promise<string>;
  market: (query: string) => Promise<string>;
  recommend: (query: string, userId: string) => Promise<string>;
  knowledge: (query: string) => Promise<string>;
  email: (query: string, userId: string) => Promise<string>;
}

function looksLikePlace(text: string): boolean {
  return /^[A-Za-z]+(?:\s+[A-Za-z]+){0,2}[?.!]?$/.test(text.trim());
}

function hasParsedFilter(filters: PropertyFilters): boolean {
  return Boolean(
    filters.city ||
    filters.maxPrice != null ||
    filters.beds != null ||
    filters.baths != null ||
    filters.sqft != null ||
    filters.type ||
    filters.pool ||
    filters.hasView
  );
}

export async function classifyIntent(query: string, userId?: string): Promise<Intent> {
  const text = query.trim();
  if (isKnowledgeQuestion(text)) return "knowledge";
  const session = userId ? peekSession(userId) : undefined;
  if (session?.pendingDraft && (isEmailApproval(text) || isEmailCancel(text) || extractEmail(text))) {
    return "email";
  }
  if (isEmailQuestion(text)) return "email";

  const market = isMarketQuestion(text);
  const search = isSearchQuestion(text);
  if (market && search) return "mixed";
  if (market) return "market";
  if (isSimilarQuestion(text)) return "recommend";
  if (search) return "search";

  if (session?.awaiting === "market") return "market";
  if (session?.awaiting === "city" || session?.awaiting === "budget" || session?.awaiting === "type") {
    return "search";
  }
  if (hasParsedFilter(await parsePropertyQuery(text)) || looksLikePlace(text)) return "search";
  return "unknown";
}

export function formatCombinedResponse(listings: string, stats: string): string {
  const homes = listings.trim();
  const market = stats.trim();
  if (!homes) return market;
  if (!market) return homes;
  return `${homes}\n\n${market}`;
}

export async function dispatchIntent(
  intent: Intent,
  query: string,
  userId: string,
  agents: AgentHandlers
): Promise<string> {
  switch (intent) {
    case "search":
      return agents.search(query, userId);
    case "market":
      return agents.market(query);
    case "recommend":
      return agents.recommend(query, userId);
    case "knowledge":
      return agents.knowledge(query);
    case "email":
      return agents.email(query, userId);
    case "mixed": {
      const [listings, stats] = await Promise.all([
        agents.search(query, userId),
        agents.market(query),
      ]);
      return formatCombinedResponse(listings, stats);
    }
    default:
      return UNSURE_REPLY;
  }
}
