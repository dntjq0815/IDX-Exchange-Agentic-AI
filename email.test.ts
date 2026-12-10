import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  capRows,
  draftEmail,
  handleEmailTurn,
  markApproved,
  MAX_RESULT_ROWS,
  redactSecrets,
  sendApprovedEmail,
  weeklyMarketReport,
  type EmailDraft,
  type EmailListing,
  type Mailer,
  type MarketReportInput,
} from "./email.ts";
import { classifyIntent } from "./intent.ts";
import { clearSession, updateSession } from "./session.ts";

const market: MarketReportInput = {
  city: "Irvine",
  soldCount: 1102,
  medianPrice: 1494444,
  avgPrice: 1743563,
  avgPricePerSqft: 811,
  avgDom: 40,
  listToClosePct: 98,
  activeCount: 723,
};

function home(n: number): EmailListing {
  return {
    address: `${n} Main`,
    city: "Irvine",
    price: 500000 + n,
    beds: 3,
    baths: 2,
    sqft: 1500,
    daysOnMarket: 10,
    photos: 4,
  };
}

function turn(overrides: Partial<Parameters<typeof handleEmailTurn>[0]> = {}) {
  const sent: EmailDraft[] = [];
  const base = {
    query: "email me the weekly market report for Irvine at buyer@example.com",
    listings: [] as EmailListing[],
    resolveCity: async () => "Irvine",
    loadMarket: async () => market,
    send: async (draft: EmailDraft) => {
      sent.push(draft);
    },
    ...overrides,
  };
  return { sent, run: (extra: Partial<Parameters<typeof handleEmailTurn>[0]> = {}) => handleEmailTurn({ ...base, ...extra }) };
}

after(() => {
  clearSession("week11-approve");
});

test("a weekly report is filled from the sold-market numbers", () => {
  const report = weeklyMarketReport(market);
  assert.equal(report.subject, "Weekly market report: Irvine");
  assert.match(report.body, /Median close: \$1,494,444/);
  assert.match(report.body, /Sales: 1,102/);
  assert.match(report.body, /Active listings: 723/);
  assert.match(report.body, /not a full MLS export/);
});

test("drafting never sends, and send refuses an unapproved draft", async () => {
  const calls: string[] = [];
  const transport: Mailer = {
    sendMail: async () => {
      calls.push("sent");
    },
  };
  const queued = await draftEmail("buyer@example.com", "Weekly market report: Irvine", "Median close: $1");
  assert.equal(queued.status, "pending_approval");
  assert.deepEqual(calls, []);

  await assert.rejects(
    () => sendApprovedEmail(queued.draft, transport),
    /APPROVAL_REQUIRED/
  );
  assert.deepEqual(calls, []);

  await sendApprovedEmail(markApproved(queued.draft), transport);
  assert.deepEqual(calls, ["sent"]);
});

test("yes sends the waiting draft and no drops it", async () => {
  const harness = turn();
  const drafted = await harness.run();
  assert.ok(drafted.pending);
  assert.match(drafted.reply, /Nothing was sent/);
  assert.match(drafted.reply, /pending_approval/);
  assert.match(drafted.reply, /Median close: \$1,494,444/);
  assert.equal(harness.sent.length, 0);

  const dropped = await harness.run({ query: "no", pending: drafted.pending });
  assert.match(dropped.reply, /Draft dropped/);
  assert.equal(dropped.pending, undefined);
  assert.equal(harness.sent.length, 0);

  const approved = await harness.run({ query: "yes", pending: drafted.pending });
  assert.equal(harness.sent.length, 1);
  assert.equal(harness.sent[0]?.to, "buyer@example.com");
  assert.match(approved.reply, /Sent to buyer@example.com/);
  assert.equal(approved.pending, undefined);
});

test("a failed send stays a draft and hides the mailer error", async () => {
  const previous = process.env.EMAIL_PASSWORD;
  process.env.EMAIL_PASSWORD = "super-secret-pass";
  try {
    const harness = turn({
      send: async () => {
        throw new Error("auth failed for super-secret-pass");
      },
    });
    const drafted = await harness.run();
    assert.ok(drafted.pending);
    const failed = await harness.run({ query: "yes", pending: drafted.pending });
    assert.match(failed.reply, /still waiting/);
    assert.doesNotMatch(failed.reply, /super-secret-pass/);
    assert.equal(failed.pending?.status, "pending_approval");
    assert.equal(redactSecrets("password is super-secret-pass"), "password is [redacted]");
  } finally {
    if (previous == null) delete process.env.EMAIL_PASSWORD;
    else process.env.EMAIL_PASSWORD = previous;
  }
});

test("email listings stay within the 50-row cap", () => {
  const rows = Array.from({ length: 60 }, (_, index) => home(index + 1));
  assert.equal(capRows(rows).length, MAX_RESULT_ROWS);
  assert.equal(MAX_RESULT_ROWS, 50);
});

test("yes approves a waiting draft and does not steal a normal search", async () => {
  assert.equal(await classifyIntent("yes"), "search");
  updateSession("week11-approve", {
    conversationStep: 1,
    pendingDraft: {
      to: "buyer@example.com",
      subject: "Weekly market report: Irvine",
      body: "Sales: 1",
      status: "pending_approval",
    },
  });
  assert.equal(await classifyIntent("yes", "week11-approve"), "email");
  assert.equal(await classifyIntent("What does DOM mean?", "week11-approve"), "knowledge");
  clearSession("week11-approve");
});
