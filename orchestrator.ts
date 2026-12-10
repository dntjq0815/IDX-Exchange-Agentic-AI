import { pathToFileURL } from "node:url";
import { pool, query } from "./db.ts";
import { findSimilarListings, type SimilarHit } from "./embeddings.ts";
import { classifyIntent, dispatchIntent } from "./intent.ts";
import { searchActiveListings, type ListingRow } from "./listings.ts";
import { findCity, getMarketSummary, answerMarketQuestion, cityNameOnly, formatTable } from "./market.ts";
import { parsePropertyQuery, priceInText, type PropertyFilters } from "./parser.ts";
import { compLine, recommendFor, type Recommendation } from "./recommend.ts";
import { ragAnswer } from "./rag.ts";
import {
  handleEmailTurn,
  sendApprovedEmail,
  type EmailListing,
} from "./email.ts";
import { getSession, updateSession, clearSession, type UserSession } from "./session.ts";

export { classifyIntent, dispatchIntent, formatCombinedResponse, UNSURE_REPLY } from "./intent.ts";
export type { Intent } from "./intent.ts";

export function sampleQuestions(): string {
  return [
    "A few questions you can ask:",
    "",
    "How's the trend in Irvine?",
    "Is the price rising or decreasing in Pasadena?",
    "How's the average price from Mar 2026 to May 2026 in Pasadena?",
    "What's the average price per sqft in San Diego?",
    "How many days are homes sitting in Irvine?",
    "Is it a good time to buy in Irvine?",
    "3-bedroom condos in Irvine under $1.5M with a pool",
    "Homes like a quiet condo with a view in Irvine",
    "Find me affordable homes in Pasadena and tell me whether prices are rising",
    "What does DOM mean?",
    "Email me the weekly market report for Irvine",
    "After a search, say similar to compare nearby homes with recent sales",
  ].join("\n");
}

function missingQuestion(session: UserSession): string | null {
  if (!session.city) return "Which city are you looking in?";
  if (session.maxPrice == null) return "What is your budget?";
  if (!session.type && !session.anyType) {
    return "Condo, townhome, or single family? You can also say any.";
  }
  return null;
}

function questionKind(question: string): UserSession["awaiting"] {
  if (question.startsWith("Which city")) return "city";
  if (question.startsWith("What is your budget")) return "budget";
  return "type";
}

function typeFromAnswer(text: string): string | "any" | null {
  const q = text.toLowerCase();
  if (/single[\s-]*family|\bhouses?\b/.test(q)) return "SingleFamilyResidence";
  if (/town[\s-]*ho(?:me|use)/.test(q)) return "Townhouse";
  if (/\bcondos?\b|\bcondominiums?\b/.test(q)) return "Condominium";
  if (/\b(any|either|anything|no preference|whatever)\b/.test(q)) return "any";
  return null;
}

async function cityFromText(text: string): Promise<string | null> {
  const name = text.trim().replace(/[?.!]/g, "");
  if (!/^[A-Za-z]+(?:\s+[A-Za-z]+){0,2}$/.test(name)) return null;
  const rows = await query<{ c: number }>(
    "SELECT COUNT(*) AS c FROM rets_property WHERE LOWER(L_City) = LOWER(?)",
    [name]
  );
  return Number(rows[0]?.c) > 0 ? name : null;
}

function remembered(session: UserSession): string {
  return JSON.stringify({
    city: session.city ?? null,
    maxPrice: session.maxPrice ?? null,
    beds: session.beds ?? null,
    baths: session.baths ?? null,
    sqft: session.sqft ?? null,
    type: session.type ?? null,
    anyType: session.anyType ?? false,
    pool: session.pool ?? null,
    hasView: session.hasView ?? null,
  });
}

function describe(session: UserSession): string {
  const bits = [
    session.city,
    session.maxPrice != null
      ? `under $${Number(session.maxPrice).toLocaleString("en-US")}`
      : null,
    session.type ?? (session.anyType ? "any type" : null),
    session.beds ? `${session.beds}+ beds` : null,
    session.baths ? `${session.baths}+ baths` : null,
    session.sqft ? `${Number(session.sqft).toLocaleString("en-US")}+ sqft` : null,
    session.pool ? "pool" : null,
    session.hasView ? "view" : null,
  ];
  return bits.filter(Boolean).join(", ");
}

function applyTurn(userId: string, filters: PropertyFilters): UserSession {
  const current = getSession(userId);
  return updateSession(userId, {
    ...(filters.city ? { city: filters.city } : {}),
    ...(filters.maxPrice ? { maxPrice: filters.maxPrice } : {}),
    ...(filters.beds ? { beds: filters.beds } : {}),
    ...(filters.baths ? { baths: filters.baths } : {}),
    ...(filters.sqft ? { sqft: filters.sqft } : {}),
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.pool ? { pool: filters.pool } : {}),
    ...(filters.hasView ? { hasView: filters.hasView } : {}),
    conversationStep: current.conversationStep + 1,
  });
}

function count(value: number | null): string {
  if (value == null) return "n/a";
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : String(n);
}

function clip(value: string, max = 34): string {
  return value.length <= max ? value : `${value.slice(0, max - 3)}...`;
}

function countOrBlank(value: number | null): string {
  return value == null ? "n/a" : String(value);
}

function recommendationText(anchor: ListingRow, recs: Recommendation[], anchorComp: string): string {
  const size = anchor.sqft == null ? "unknown size" : `${Number(anchor.sqft).toLocaleString("en-US")} sqft`;
  const blocks = recs.map((rec) => [
    `${rec.address}, ${rec.city}`,
    `${`$${Math.round(rec.price).toLocaleString("en-US")}`} | ${countOrBlank(rec.beds)} bd | ${countOrBlank(rec.baths)} ba | ${rec.sqft == null ? "n/a" : Number(rec.sqft).toLocaleString("en-US")} sqft | ${Math.round(rec.match * 100)}% match`,
    rec.compLine,
  ].join("\n"));
  return [
    `Similar to ${anchor.L_Address}, ${anchor.L_City} ($${Number(anchor.price).toLocaleString("en-US")}, ${countOrBlank(anchor.beds)} bd, ${size}).`,
    anchorComp,
    "",
    blocks.join("\n\n"),
  ].join("\n");
}

function similarTable(hits: SimilarHit[]): string {
  return formatTable(
    ["Match", "Price", "Bd", "Ba", "Address"],
    hits.map((hit) => [
      `${Math.round(hit.score * 100)}%`,
      `$${Math.round(hit.price).toLocaleString("en-US")}`,
      hit.beds,
      hit.baths,
      clip(`${hit.address}, ${hit.city}`),
    ])
  );
}

function listingTable(rows: ListingRow[]): string {
  return formatTable(
    ["Price", "Bd", "Ba", "Address"],
    rows.map((listing) => [
      `$${Number(listing.price).toLocaleString("en-US")}`,
      count(listing.beds),
      count(listing.baths),
      clip(`${listing.L_Address}, ${listing.L_City}`),
    ])
  );
}

export async function propertySearchAgent(
  query: string,
  userId: string,
  options: { examples?: boolean } = {}
): Promise<string> {
  const examples = options.examples !== false;
  const before = getSession(userId);
  let filters = await parsePropertyQuery(query);
  if (before.awaiting === "budget" && filters.maxPrice == null) {
    const price = priceInText(query);
    if (price != null) filters = { ...filters, maxPrice: price };
  }

  if (!filters.city) {
    const city = await cityFromText(query);
    if (city) filters = { ...filters, city };
  }

  const answeredType = before.awaiting === "type" ? typeFromAnswer(query) : null;
  if (answeredType && answeredType !== "any") {
    filters = { ...filters, type: answeredType };
  }

  const cityChanged =
    filters.city != null &&
    before.city != null &&
    filters.city.toLowerCase() !== before.city.toLowerCase();
  if (before.lastResults && cityChanged) clearSession(userId);

  let session = applyTurn(userId, filters);
  if (answeredType === "any") {
    session = updateSession(userId, { type: undefined, anyType: true });
  } else if (filters.type) {
    session = updateSession(userId, { anyType: false });
  }

  if (before.lastResults && remembered(before) === remembered(session)) {
    return `Same search as last time: ${describe(session)}\n${before.lastResults.length} active listings\n\n${listingTable(before.lastResults)}\n\nSend "similar" for homes close to the first one, checked against recent sales.`;
  }

  const question = missingQuestion(session);
  if (question) {
    updateSession(userId, { awaiting: questionKind(question) });
    const budget = session.maxPrice != null
      ? `Budget is $${Number(session.maxPrice).toLocaleString("en-US")}. `
      : "";
    const asked = question.startsWith("Condo, townhome") ? `${budget}${question}` : question;
    if (examples && before.conversationStep === 0 && !before.city && before.maxPrice == null) {
      return `${asked}\n\n${sampleQuestions()}`;
    }
    return asked;
  }

  const searchFilters: PropertyFilters = {
    city: session.city ?? null,
    maxPrice: session.maxPrice ?? null,
    beds: session.beds ?? null,
    baths: session.baths ?? null,
    sqft: session.sqft ?? null,
    type: session.anyType ? null : (session.type ?? null),
    pool: session.pool ?? null,
    hasView: session.hasView ?? null,
  };
  const rows = await searchActiveListings(searchFilters);
  updateSession(userId, { lastResults: rows, awaiting: undefined });
  if (!rows.length) {
    return `${describe(session)}\n\nNo active listings matched. You can change the budget, beds, or property type.`;
  }
  return `${describe(session)}\n${rows.length} active listings\n\n${listingTable(rows)}`;
}

export async function marketStatsAgent(query: string, userId: string): Promise<string> {
  const session = getSession(userId);
  const direct = await answerMarketQuestion(query);
  if (direct) {
    const current = getSession(userId);
    updateSession(userId, {
      marketQuestion: undefined,
      ...(current.awaiting === "market" ? { awaiting: undefined } : {}),
    });
    return direct;
  }

  const city = await cityNameOnly(query);
  if (city) {
    const question = session.marketQuestion ? `${session.marketQuestion} ${city}` : query;
    updateSession(userId, { awaiting: undefined, marketQuestion: undefined });
    return (await answerMarketQuestion(question)) ?? `I don't have sales for ${city}.`;
  }

  updateSession(userId, {
    awaiting: "market",
    marketQuestion: session.marketQuestion ?? query,
  });
  return "Which city do you want the market stats for?";
}

export async function recommendationAgent(
  anchor: ListingRow | undefined,
  query = ""
): Promise<string> {
  try {
    const bare = !query.trim() || /^(similar|show me similar|more like (this|that)|homes like this|listings like this|recommend|recommendations?)$/i.test(query.trim());
    if (bare && !anchor) {
      return "Search for a home first, then say similar. Or describe one, such as homes like a quiet condo with a view in Irvine.";
    }
    if (bare && anchor) {
      const recs = await recommendFor(anchor);
      if (!recs.length) return "Nothing else in that city was close to the last home.";
      const anchorComp = await compLine(
        anchor.L_City,
        anchor.sqft == null ? null : Number(anchor.sqft),
        Number(anchor.price)
      );
      return recommendationText(anchor, recs, anchorComp);
    }
    const hits = await findSimilarListings(query, (await parsePropertyQuery(query)).city);
    if (!hits.length) return "Nothing in the index was close to that.";
    return `Closest listings:\n\n${similarTable(hits)}`;
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message === "NO_INDEX") {
      return "The listing index is not built yet. From the project folder, run npm run embed.";
    }
    if (message === "NOT_IN_INDEX") {
      return "That listing is not in the index. Describe the home you want instead.";
    }
    return "I hit a problem searching similar homes. Try the question again.";
  }
}

export async function ragAgent(query: string): Promise<string> {
  try {
    return await ragAnswer(query);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("ENOENT") || message.includes("index.json")) {
      return "The knowledge index is not built yet. From the project folder, run node --env-file=.env rag-index.ts.";
    }
    if (message.includes("OPENAI_API_KEY")) {
      return "The knowledge answer needs OPENAI_API_KEY in .env.";
    }
    return "I hit a problem answering that from the documents. Try the question again.";
  }
}

export async function emailDraftAgent(query: string, userId: string): Promise<string> {
  const session = getSession(userId);
  const listings: EmailListing[] = (session.lastResults ?? []).map((row) => ({
    address: row.L_Address,
    city: row.L_City,
    price: Number(row.price),
    beds: row.beds == null ? null : Number(row.beds),
    baths: row.baths == null ? null : Number(row.baths),
    sqft: row.sqft == null ? null : Number(row.sqft),
    daysOnMarket: row.DaysOnMarket == null ? null : Number(row.DaysOnMarket),
    photos: row.PhotoCount == null ? null : Number(row.PhotoCount),
  }));
  const result = await handleEmailTurn({
    query,
    listings,
    resolveCity: async (text) => (await findCity(text)) ?? session.city ?? null,
    loadMarket: async (city) => {
      const summary = await getMarketSummary(city);
      if (!summary) return null;
      return {
        city: summary.city,
        soldCount: summary.soldCount,
        medianPrice: summary.medianPrice,
        avgPrice: summary.avgPrice,
        avgPricePerSqft: summary.avgPricePerSqft,
        avgDom: summary.avgDom,
        listToClosePct: summary.listToClosePct,
        activeCount: summary.activeCount,
      };
    },
    send: (draft) => sendApprovedEmail(draft),
    ...(session.city ? { city: session.city } : {}),
    ...(session.pendingDraft ? { pending: session.pendingDraft } : {}),
  });
  updateSession(userId, { pendingDraft: result.pending });
  return result.reply;
}

export async function orchestrate(query: string, userId: string): Promise<string> {
  const intent = await classifyIntent(query, userId);
  return dispatchIntent(intent, query, userId, {
    search: (q, id) => propertySearchAgent(q, id, { examples: intent !== "mixed" }),
    market: (q) => marketStatsAgent(q, userId),
    recommend: async (q, id) => recommendationAgent(getSession(id).lastResults?.[0], q),
    knowledge: (q) => ragAgent(q),
    email: (q, id) => emailDraftAgent(q, id),
  });
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const query = process.argv.slice(2).join(" ").trim();
  try {
    if (!query) {
      console.log('Usage: npm run orchestrate -- "Find me affordable homes in Pasadena and tell me whether prices are rising."');
    } else {
      console.log(await orchestrate(query, "local"));
    }
  } finally {
    await pool.end();
  }
}
