import assert from "node:assert/strict";
import { test } from "node:test";
import {
  deliverWhatsAppReply,
  formatForWhatsApp,
  listingCard,
  WHATSAPP_ERROR,
  WHATSAPP_LIMIT,
  type WhatsAppListing,
} from "./whatsapp-format.ts";

const listings: WhatsAppListing[] = [
  {
    address: "10 Goldenbush",
    city: "Irvine",
    price: 999000,
    beds: 3,
    baths: 3,
    sqft: 1688,
    daysOnMarket: 7,
  },
  {
    address: "57 Silverado",
    city: "Irvine",
    price: 1000000,
    beds: 3,
    baths: 2,
    sqft: 1621,
    daysOnMarket: 81,
  },
  {
    address: "108 Tribeca",
    city: "Irvine",
    price: 1350000,
    beds: 3,
    baths: 3,
    sqft: 1800,
    daysOnMarket: 12,
  },
  {
    address: "44 Fallbrook",
    city: "Irvine",
    price: 735000,
    beds: 3,
    baths: 2,
    sqft: 1084,
    daysOnMarket: 61,
  },
  {
    address: "59 Fox Hollow",
    city: "Irvine",
    price: 920000,
    beds: 3,
    baths: 2,
    sqft: 1260,
    daysOnMarket: 15,
  },
  {
    address: "2 Snapdragon",
    city: "Irvine",
    price: 989000,
    beds: 3,
    baths: 2,
    sqft: 1250,
    daysOnMarket: 103,
  },
];

test("a listing card is a short WhatsApp block", () => {
  const card = listingCard(listings[0]!);
  assert.match(card, /^\*10 Goldenbush, Irvine\*/);
  assert.match(card, /\$999,000 \| 3 bd \/ 3 ba \| 1,688 sqft/);
  assert.match(card, /7 days on market/);
});

test("search replies keep the summary and show five cards", () => {
  const reply = [
    "Irvine, under $1,500,000, Condominium, 3+ beds, pool",
    "6 active listings",
    "",
    "```",
    "Price       Bd  Ba  Address",
    "----------  --  --  -------",
    "$999,000    3   3   10 Goldenbush, Irvine",
    "```",
  ].join("\n");
  const formatted = formatForWhatsApp(reply, listings);
  assert.match(formatted, /Irvine, under \$1,500,000/);
  assert.match(formatted, /6 active listings/);
  assert.match(formatted, /\*10 Goldenbush, Irvine\*/);
  assert.match(formatted, /\*59 Fox Hollow, Irvine\*/);
  assert.doesNotMatch(formatted, /\*2 Snapdragon, Irvine\*/);
  assert.match(formatted, /Showing 5 of 6/);
  assert.doesNotMatch(formatted, /```/);
});

test("a market table becomes plain lines and a month table stays readable", () => {
  const reply = [
    "Yes, it is a good time to buy in Irvine.",
    "",
    "```",
    "Stat             Value",
    "---------------  ----------",
    "Median close     $1,494,444",
    "Active listings  723",
    "```",
    "",
    "```",
    "Month     Sales  Avg close",
    "--------  -----  ----------",
    "Mar 2026  35     $1,452,879",
    "Sep 2026  38     $1,709,921",
    "```",
  ].join("\n");
  const formatted = formatForWhatsApp(reply);
  assert.match(formatted, /Median close: \$1,494,444/);
  assert.match(formatted, /Active listings: 723/);
  assert.match(formatted, /Mar 2026 · 35 · \$1,452,879/);
  assert.doesNotMatch(formatted, /```/);
  assert.doesNotMatch(formatted, /\*10 Goldenbush/);
});

test("similar results become cards", () => {
  const reply = [
    "Closest listings:",
    "",
    "```",
    "Match  Price       Bd  Ba  Address",
    "-----  ----------  --  --  --------------------",
    "92%    $920,000    3   2   59 Fox Hollow, Irvine",
    "```",
  ].join("\n");
  const formatted = formatForWhatsApp(reply);
  assert.match(formatted, /Closest listings:/);
  assert.match(formatted, /\*59 Fox Hollow, Irvine\*/);
  assert.match(formatted, /92% match \| \$920,000 \| 3 bd \/ 2 ba/);
});

test("a mixed reply formats the listing cards and the market lines", () => {
  const reply = [
    "Pasadena, under $900,000",
    "2 active listings",
    "",
    "```",
    "Price     Address",
    "--------  -------",
    "$800,000  1 Main, Pasadena",
    "```",
    "",
    "Prices in Pasadena are rising.",
    "",
    "```",
    "Stat          Value",
    "------------  ----",
    "Median close  $1,200,000",
    "```",
  ].join("\n");
  const formatted = formatForWhatsApp(reply, listings.slice(0, 2));
  assert.match(formatted, /\*10 Goldenbush, Irvine\*/);
  assert.match(formatted, /Prices in Pasadena are rising/);
  assert.match(formatted, /Median close: \$1,200,000/);
  assert.doesNotMatch(formatted, /\$800,000  1 Main/);
});

test("empty and failed replies stay short", async () => {
  assert.equal(formatForWhatsApp("  "), "No results found.");
  assert.equal(formatForWhatsApp("What is your budget?"), "What is your budget?");
  const errors = console.error;
  console.error = () => {};
  try {
    const failed = await deliverWhatsAppReply(async () => {
      throw new Error("db down");
    });
    assert.equal(failed, WHATSAPP_ERROR);
  } finally {
    console.error = errors;
  }
});

test("a very long reply is cut to the WhatsApp limit", () => {
  const formatted = formatForWhatsApp("a".repeat(WHATSAPP_LIMIT + 50));
  assert.equal(formatted.length, WHATSAPP_LIMIT);
  assert.ok(formatted.endsWith("…"));
});
