import assert from "node:assert/strict";
import { after, test } from "node:test";
import { classifyIntent, dispatchIntent, formatCombinedResponse, UNSURE_REPLY } from "./intent.ts";
import { parsePropertyQuery, priceInText } from "./parser.ts";
import { clearSession, updateSession } from "./session.ts";
import { sampleQueries } from "./week-02/sample-queries.ts";

const MIXED = "Find me affordable homes in Pasadena and tell me whether prices are rising.";

const handlers = {
  search: async () => "LISTINGS",
  market: async () => "STATS",
  recommend: async () => "RECS",
  knowledge: async () => "DOCS",
  email: async () => "DRAFT",
};

after(() => {
  clearSession("week9-market-city");
  clearSession("week9-budget");
});

test("handbook mixed question is mixed, and the city is Pasadena", async () => {
  assert.equal(await classifyIntent(MIXED), "mixed");
  const filters = await parsePropertyQuery(MIXED);
  assert.equal(filters.city, "Pasadena");
});

test("a budget reply like It's $1.6M is a price", () => {
  assert.equal(priceInText("It's $1.6M"), 1_600_000);
  assert.equal(priceInText("It is $1.6 million"), 1_600_000);
  assert.equal(priceInText("3-bedroom condos in Irvine"), null);
});

test("week 2 sample sentences still parse", async () => {
  for (const sample of sampleQueries) {
    assert.deepEqual(await parsePropertyQuery(sample.query), sample.expected, sample.query);
  }
});

test("single intents stay on one agent", async () => {
  const cases: Array<[string, string]> = [
    ["3-bedroom condos in Irvine under $1.5M with a pool", "search"],
    ["Is it a good time to buy in Irvine?", "market"],
    ["How many days are homes sitting in Irvine?", "market"],
    ["What's the average price per sqft in Pasadena?", "market"],
    ["homes like a quiet condo with a view in Irvine", "recommend"],
    ["similar", "recommend"],
    ["What does DOM mean?", "knowledge"],
    ["What is a list-to-close ratio?", "knowledge"],
    ["What columns are in california_sold?", "knowledge"],
    ["email me the Irvine listings", "email"],
    ["What's the weather today?", "unknown"],
  ];
  for (const [sentence, intent] of cases) {
    assert.equal(await classifyIntent(sentence), intent, sentence);
  }
});

test("a city reply continues the question that was waiting", async () => {
  assert.equal(await classifyIntent("Pasadena"), "search");
  updateSession("week9-market-city", {
    awaiting: "market",
    marketQuestion: "how is the market",
    conversationStep: 1,
  });
  assert.equal(await classifyIntent("Pasadena", "week9-market-city"), "market");

  updateSession("week9-budget", {
    awaiting: "budget",
    city: "Irvine",
    conversationStep: 1,
  });
  assert.equal(await classifyIntent("anything", "week9-budget"), "search");
});

test("mixed intent runs search and market together", async () => {
  let releaseSearch: () => void = () => {};
  const searchGate = new Promise<void>((resolve) => {
    releaseSearch = resolve;
  });
  let marketStarted = false;
  const reply = await Promise.race([
    dispatchIntent("mixed", MIXED, "week9-mixed", {
      ...handlers,
      search: async () => {
        await searchGate;
        return "three condos in Pasadena";
      },
      market: async () => {
        marketStarted = true;
        releaseSearch();
        return "prices rose 2%";
      },
    }),
    new Promise<string>((_, reject) => {
      setTimeout(() => reject(new Error("mixed path did not run both agents")), 500);
    }),
  ]);
  assert.equal(marketStarted, true);
  assert.equal(reply, formatCombinedResponse("three condos in Pasadena", "prices rose 2%"));
  assert.match(reply, /three condos in Pasadena/);
  assert.match(reply, /prices rose 2%/);
});

test("each agent is reachable from the router", async () => {
  const calls: string[] = [];
  const tracking = {
    search: async () => {
      calls.push("search");
      return "LISTINGS";
    },
    market: async () => {
      calls.push("market");
      return "STATS";
    },
    recommend: async () => {
      calls.push("recommend");
      return "RECS";
    },
    knowledge: async () => {
      calls.push("knowledge");
      return "DOCS";
    },
    email: async () => {
      calls.push("email");
      return "DRAFT";
    },
  };
  assert.equal(await dispatchIntent("search", "q", "u", tracking), "LISTINGS");
  assert.equal(await dispatchIntent("market", "q", "u", tracking), "STATS");
  assert.equal(await dispatchIntent("recommend", "q", "u", tracking), "RECS");
  assert.equal(await dispatchIntent("knowledge", "q", "u", tracking), "DOCS");
  assert.equal(await dispatchIntent("email", "q", "u", tracking), "DRAFT");
  assert.equal(await dispatchIntent("unknown", "q", "u", tracking), UNSURE_REPLY);
  assert.deepEqual(calls, ["search", "market", "recommend", "knowledge", "email"]);
});
