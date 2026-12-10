export const WHATSAPP_LIMIT = 4000;

export const WHATSAPP_ERROR = "Sorry, I hit an issue. Please try again.";

export interface WhatsAppListing {
  address: string;
  city: string;
  price: number;
  beds: number | null;
  baths: number | null;
  sqft: number | null;
  daysOnMarket: number | null;
}

function count(value: number | null): string {
  if (value == null || !Number.isFinite(value)) return "n/a";
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : String(n);
}

export function listingCard(listing: WhatsAppListing): string {
  const price = `$${Math.round(listing.price).toLocaleString("en-US")}`;
  const facts = [
    price,
    `${count(listing.beds)} bd / ${count(listing.baths)} ba`,
    listing.sqft == null ? null : `${Number(listing.sqft).toLocaleString("en-US")} sqft`,
  ].filter(Boolean);
  const lines = [`*${listing.address}, ${listing.city}*`, facts.join(" | ")];
  if (listing.daysOnMarket != null && Number.isFinite(listing.daysOnMarket)) {
    lines.push(`${count(listing.daysOnMarket)} days on market`);
  }
  return lines.join("\n");
}

export function listingCards(listings: WhatsAppListing[], limit = 5): string {
  const shown = listings.slice(0, limit).map(listingCard).join("\n\n");
  if (listings.length > limit) {
    return `${shown}\n\nShowing ${limit} of ${listings.length}.`;
  }
  return shown;
}

function isListingReply(reply: string): boolean {
  return /^\d+ active listings$/m.test(reply) || reply.startsWith("Same search as last time:");
}

function splitRow(line: string): string[] {
  return line.trim().split(/\s{2,}/).map((cell) => cell.trim()).filter(Boolean);
}

function columnCard(header: string[], row: string[]): string {
  const cell = (name: RegExp) => {
    const index = header.findIndex((column) => name.test(column));
    return index >= 0 ? row[index] : undefined;
  };
  const address = cell(/address/i) ?? row[row.length - 1] ?? "Listing";
  const match = cell(/match/i);
  const price = cell(/price/i);
  const beds = cell(/^bd$/i);
  const baths = cell(/^ba$/i);
  const facts = [
    match ? `${match} match` : null,
    price,
    beds || baths ? `${beds ?? "n/a"} bd / ${baths ?? "n/a"} ba` : null,
  ].filter(Boolean);
  return [`*${address}*`, facts.join(" | ")].filter(Boolean).join("\n");
}

function renderTable(body: string): string {
  const lines = body.split("\n").map((line) => line.trimEnd()).filter((line) => line.trim());
  if (lines.length < 2) return body.trim();
  const header = splitRow(lines[0] ?? "");
  const rows = lines
    .slice(1)
    .filter((line) => !/^[\s-]+$/.test(line))
    .map(splitRow)
    .filter((row) => row.length > 0);
  if (!header.length || !rows.length) return body.trim();
  if (header.some((column) => /address/i.test(column))) {
    return rows.map((row) => columnCard(header, row)).join("\n\n");
  }
  if (header.length === 2) {
    return rows.map((row) => `${row[0]}: ${row[1] ?? ""}`).join("\n");
  }
  return rows.map((row) => row.join(" · ")).join("\n");
}

function unwrapFences(text: string): string {
  return text.replace(/```[^\n]*\n?([\s\S]*?)```/g, (_, body: string) => renderTable(body));
}

export function formatForWhatsApp(reply: string, listings?: WhatsAppListing[]): string {
  const text = reply.trim();
  if (!text) return "No results found.";
  let body = text;
  if (listings?.length && isListingReply(text)) {
    let replaced = false;
    body = text.replace(/```[\s\S]*?```/g, (fence) => {
      if (replaced) return unwrapFences(fence);
      replaced = true;
      return listingCards(listings);
    });
  }
  body = unwrapFences(body).trim();
  if (body.length <= WHATSAPP_LIMIT) return body;
  return `${body.slice(0, WHATSAPP_LIMIT - 1)}…`;
}

export async function deliverWhatsAppReply(
  work: () => Promise<{ reply: string; listings?: WhatsAppListing[] }>
): Promise<string> {
  try {
    const result = await work();
    return formatForWhatsApp(result.reply, result.listings);
  } catch (err) {
    console.error("Orchestration error:", err);
    return WHATSAPP_ERROR;
  }
}
