export const MAX_RESULT_ROWS = 50;

export interface EmailDraft {
  to: string;
  subject: string;
  body: string;
}

export interface StoredDraft extends EmailDraft {
  status: "pending_approval";
}

export interface MarketReportInput {
  city: string;
  soldCount: number;
  medianPrice: number;
  avgPrice: number | null;
  avgPricePerSqft: number | null;
  avgDom: number | null;
  listToClosePct: number | null;
  activeCount: number;
}

export interface EmailListing {
  address: string;
  city: string;
  price: number;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  daysOnMarket: number | null;
  photos: number | null;
}

export interface Mailer {
  sendMail: (message: { from: string; to: string; subject: string; html: string }) => Promise<unknown>;
}

const approved = new WeakSet<EmailDraft>();

const SECRET_NAMES = ["EMAIL_PASSWORD", "EMAIL_USER", "OPENAI_API_KEY", "MYSQL_PASSWORD"];

export function redactSecrets(text: string): string {
  let out = text;
  for (const name of SECRET_NAMES) {
    const value = process.env[name];
    if (value && value.length >= 4) out = out.split(value).join("[redacted]");
  }
  return out;
}

export function capRows<T>(rows: T[]): T[] {
  return rows.slice(0, MAX_RESULT_ROWS);
}

export function extractEmail(text: string): string | null {
  return text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? null;
}

export function isEmailApproval(text: string): boolean {
  return /^(yes|yep|yeah|approve|approved|send|send it|go ahead|confirm)( please)?[.!]?$/i.test(text.trim());
}

export function isEmailCancel(text: string): boolean {
  return /^(no|nope|cancel|stop|drop it|never mind|nevermind)( please)?[.!]?$/i.test(text.trim());
}

export function markApproved(draft: EmailDraft): EmailDraft {
  approved.add(draft);
  return draft;
}

export async function draftEmail(
  to: string,
  subject: string,
  body: string
): Promise<{ draft: EmailDraft; status: "pending_approval" }> {
  return { draft: { to, subject, body }, status: "pending_approval" };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function toHtml(text: string): string {
  return text
    .split("\n")
    .map((line) => `<p>${escapeHtml(line) || "&nbsp;"}</p>`)
    .join("");
}

async function defaultTransport(): Promise<Mailer> {
  const nodemailer = await import("nodemailer");
  const user = process.env.EMAIL_USER;
  const pass = process.env.EMAIL_PASSWORD;
  if (!user || !pass) throw new Error("EMAIL_NOT_CONFIGURED");
  return nodemailer.createTransport({
    service: "gmail",
    auth: { user, pass },
  });
}

export async function sendApprovedEmail(draft: EmailDraft, transport?: Mailer): Promise<void> {
  if (!approved.has(draft)) throw new Error("APPROVAL_REQUIRED");
  if (!draft.to.includes("@")) throw new Error("MISSING_RECIPIENT");
  const from = process.env.EMAIL_USER;
  if (!transport && !from) throw new Error("EMAIL_NOT_CONFIGURED");
  const mailer = transport ?? await defaultTransport();
  try {
    await mailer.sendMail({
      from: from ?? "draft@localhost",
      to: draft.to,
      subject: draft.subject,
      html: toHtml(draft.body),
    });
  } catch (err) {
    if (err instanceof Error && err.message === "EMAIL_NOT_CONFIGURED") throw err;
    throw new Error("EMAIL_SEND_FAILED");
  }
}

function money(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "n/a";
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

function count(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "n/a";
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : String(n);
}

export function weeklyMarketReport(input: MarketReportInput): { subject: string; body: string } {
  const subject = `Weekly market report: ${input.city}`;
  const body = [
    subject,
    "",
    "Trailing 12 months of recorded residential sales in california_sold, plus the current active count.",
    `Sales: ${input.soldCount.toLocaleString("en-US")}`,
    `Median close: ${money(input.medianPrice)}`,
    `Average close: ${money(input.avgPrice)}`,
    `Price per sqft: ${money(input.avgPricePerSqft)}`,
    `Days on market: ${count(input.avgDom)}`,
    `List to close: ${input.listToClosePct == null ? "n/a" : `${input.listToClosePct}%`}`,
    `Active listings: ${input.activeCount.toLocaleString("en-US")}`,
    "",
    "Aggregates only. This is not a full MLS export.",
  ].join("\n");
  return { subject, body };
}

function listingLine(listing: EmailListing): string {
  const facts = [
    money(listing.price),
    `${count(listing.beds)} bd / ${count(listing.baths)} ba`,
    listing.sqft == null ? null : `${Number(listing.sqft).toLocaleString("en-US")} sqft`,
    listing.daysOnMarket == null ? null : `${count(listing.daysOnMarket)} days on market`,
    listing.photos == null ? null : `${count(listing.photos)} photos`,
  ].filter(Boolean);
  return `${listing.address}, ${listing.city}\n${facts.join(" | ")}`;
}

export function listingAlert(
  title: string,
  city: string,
  listings: EmailListing[]
): { subject: string; body: string } {
  const capped = capRows(listings);
  const shown = capped.slice(0, 10);
  const subject = city ? `${title}: ${city}` : title;
  const lines = [
    subject,
    "",
    capped.length
      ? `${capped.length} home${capped.length === 1 ? "" : "s"} from the last search.`
      : "No saved listings yet.",
    "",
    shown.map(listingLine).join("\n\n"),
  ];
  if (capped.length > shown.length) lines.push("", `Showing ${shown.length} of ${capped.length}.`);
  return { subject, body: lines.filter((line) => line !== undefined).join("\n") };
}

function preview(draft: StoredDraft): string {
  return [
    "Draft only. Nothing was sent.",
    "Status: pending_approval",
    `To: ${draft.to || "(not set)"}`,
    `Subject: ${draft.subject}`,
    "",
    draft.body,
    "",
    draft.to
      ? "Reply yes to send it, or no to drop it."
      : "Which email address should I send it to?",
  ].join("\n");
}

export interface EmailTurn {
  query: string;
  pending?: StoredDraft;
  listings: EmailListing[];
  city?: string;
  resolveCity: (query: string) => Promise<string | null>;
  loadMarket: (city: string) => Promise<MarketReportInput | null>;
  send: (draft: EmailDraft) => Promise<void>;
}

function isNewRequest(query: string): boolean {
  return /\b(e-?mail|report|alert|digest|summary)\b/i.test(query);
}

export async function handleEmailTurn(turn: EmailTurn): Promise<{ reply: string; pending?: StoredDraft }> {
  const query = turn.query.trim();
  const pending = turn.pending;

  if (pending && isEmailCancel(query)) {
    return { reply: "Draft dropped. Nothing was sent." };
  }

  if (pending && isEmailApproval(query)) {
    if (!pending.to) {
      return { reply: "Which email address should I send it to? Nothing was sent.", pending };
    }
    const draft: EmailDraft = { to: pending.to, subject: pending.subject, body: pending.body };
    markApproved(draft);
    try {
      await turn.send(draft);
    } catch {
      return {
        reply: "The draft is still waiting. I could not send it. Check EMAIL_USER and EMAIL_PASSWORD in .env. Nothing else was sent.",
        pending,
      };
    }
    return { reply: `Sent to ${draft.to}. Subject: ${draft.subject}` };
  }

  if (pending && !isNewRequest(query)) {
    const to = extractEmail(query);
    if (to) {
      const next: StoredDraft = { ...pending, to, status: "pending_approval" };
      return { reply: preview(next), pending: next };
    }
  }

  const to = extractEmail(query) ?? "";
  const city = (await turn.resolveCity(query)) ?? turn.city ?? "";
  let built: { subject: string; body: string };
  if (/\b(weekly|market report|market summary)\b/i.test(query)) {
    if (!city) return { reply: "Which city should the market report cover? Nothing was sent." };
    const market = await turn.loadMarket(city);
    if (!market) return { reply: `I don't have sales for ${city}. Nothing was sent.` };
    built = weeklyMarketReport(market);
  } else if (/\brecommend|\bdigest\b|\bsimilar\b/i.test(query)) {
    if (!turn.listings.length) {
      return { reply: "Search for a home first, then ask for the digest. Nothing was sent." };
    }
    built = listingAlert("Recommendation digest", city, turn.listings);
  } else if (/\b(summary|this home|this listing|property card)\b/i.test(query)) {
    const first = turn.listings[0];
    if (!first) return { reply: "Search for a home first, then ask for the summary. Nothing was sent." };
    built = { subject: `Property summary: ${first.address}`, body: listingLine(first) };
  } else {
    if (!turn.listings.length) {
      return { reply: "Search for homes first, then ask me to email them. Nothing was sent." };
    }
    built = listingAlert("Listing alert", city || turn.listings[0]?.city || "", turn.listings);
  }

  const queued = await draftEmail(to, built.subject, built.body);
  const stored: StoredDraft = { ...queued.draft, status: queued.status };
  return { reply: preview(stored), pending: stored };
}
