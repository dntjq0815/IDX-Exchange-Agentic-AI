export function asksActiveCount(text: string): boolean {
  const t = text.toLowerCase();
  if (/\b(inventory|active listings?|listing count)\b/.test(t)) return true;
  if (/\b(how many|number of)\b/.test(t) && /\blistings?\b/.test(t)) return true;
  if (/\bhow many\b/.test(t) && /\b(for sale|on the market|active)\b/.test(t)) return true;
  return false;
}

export function isMarketQuestion(text: string): boolean {
  return asksActiveCount(text)
    || /\b(market|markets|price per|per sq|sq\.?\s*ft|good time to buy|median|days on market|how many days|list[\s-]*to[\s-]*close|over ask|under ask|asking price|trend|inventory|average price|avg price|appreciation|rising|increasing|decreasing|falling|dropping)\b/i.test(
      text
    ) || /\b(price|prices)\b.{0,30}\b(up|down|rising|falling|increasing|decreasing)\b/i.test(text)
    || /\b(up|down|rising|falling|increasing|decreasing)\b.{0,30}\b(price|prices)\b/i.test(text)
    || /\bhow(?:'s| is| are) (?:the )?(?:price|prices|trend)\b/i.test(text);
}

export function isSimilarQuestion(text: string): boolean {
  return /\b(similar homes|similar listings|homes like|listings like|something like|show me similar|more like this|recommend)\b/i.test(text)
    || /^(similar|show me similar|more like (this|that)|homes like this|listings like this|recommend|recommendations?)$/i.test(text.trim());
}

export function isKnowledgeQuestion(text: string): boolean {
  return (
    /\b(what does|what is|define|explain|meaning of)\b/i.test(text) &&
    /\b(DOM|escrow|comp|comps|cap rate|list.to.close|MLS|field|column|ratio)\b/i.test(text)
  ) ||
    /\b(columns|fields|schema)\b.*\b(california_sold|rets_property)\b/i.test(text);
}

export function isEmailQuestion(text: string): boolean {
  if (/\b(e-?mail|draft (?:me )?(?:an |the )?e-?mail|send (?:me )?(?:an |the )?e-?mail)\b/i.test(text)) {
    return true;
  }
  return /\b(send|email)\b/i.test(text) && /\b(report|alert|digest|summary)\b/i.test(text);
}

export function isSearchQuestion(text: string): boolean {
  const listing = /\b(homes?|houses?|condos?|condominiums?|town[\s-]*ho(?:me|use)s?|listings?|propert(?:y|ies)|single[\s-]*family|land)\b/i.test(text);
  const find = /\b(find|show|search|looking for|look for|get me)\b/i.test(text);
  const beds = /\b\d+\s*[- ]?(?:bed|beds|bedroom|bedrooms)\b/i.test(text);
  const budget = /\b(budget|below)\b/i.test(text) || /\bunder\s+\$?\s*\d/i.test(text);
  const sized = /\b\d[\d,]*\s*(?:sq\.?\s*ft|square feet)\b/i.test(text);
  const inCity = /\bin\s+[A-Za-z]/i.test(text);
  if (find && listing) return true;
  if (beds && (listing || inCity)) return true;
  if ((budget || sized) && (listing || inCity)) return true;
  if (listing && inCity && !isMarketQuestion(text)) return true;
  if (/\b(condos?|condominiums?|town[\s-]*ho(?:me|use)s?|single[\s-]*family)\b/i.test(text) && inCity) return true;
  return false;
}
