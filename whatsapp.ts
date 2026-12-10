import { handleMessage } from "./chat.ts";
import { peekSession } from "./session.ts";
import {
  deliverWhatsAppReply,
  type WhatsAppListing,
} from "./whatsapp-format.ts";

export { formatForWhatsApp, listingCard, listingCards, WHATSAPP_ERROR } from "./whatsapp-format.ts";

function sessionListings(userId: string): WhatsAppListing[] | undefined {
  const rows = peekSession(userId)?.lastResults;
  if (!rows?.length) return undefined;
  return rows.map((row) => ({
    address: row.L_Address,
    city: row.L_City,
    price: Number(row.price),
    beds: row.beds == null ? null : Number(row.beds),
    baths: row.baths == null ? null : Number(row.baths),
    sqft: row.sqft == null ? null : Number(row.sqft),
    daysOnMarket: row.DaysOnMarket == null ? null : Number(row.DaysOnMarket),
  }));
}

// The reply process does not hold the WhatsApp socket. The plugin sends typing
// before it starts this process; this hook is here for a caller that can.
let typingSender: ((userId: string) => Promise<void> | void) | undefined;

export function setTypingSender(send: (userId: string) => Promise<void> | void): void {
  typingSender = send;
}

export async function sendTypingIndicator(userId: string): Promise<void> {
  await typingSender?.(userId);
}

export async function onWhatsAppMessage(message: string, userId: string): Promise<string> {
  await sendTypingIndicator(userId);
  return deliverWhatsAppReply(async () => {
    const reply = await handleMessage(userId, message);
    const listings = sessionListings(userId);
    return listings ? { reply, listings } : { reply };
  });
}
