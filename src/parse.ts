import type { BillItem } from "./split.js";

export interface ParsedReceipt {
  items: BillItem[];
  discountCents: number;
  discountFound: boolean;
  taxCents: number;
  taxIncluded: boolean;
  receiptTotalCents: number | null;
  issues: string[];
}

export interface ChatItemMatches {
  items: BillItem[];
  paidBy: string | null;
  warnings: string[];
}

export interface LoyaltyDiscount {
  mentioned: boolean;
  cardholder: string | null;
  percent: number | null;
  scope: "table" | "cardholder" | null;
  warnings: string[];
}

interface ChatMessage {
  speaker: string;
  text: string;
}

function normalizeText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function parseChatMessages(text: string): ChatMessage[] {
  const messages: ChatMessage[] = [];
  let current: ChatMessage | undefined;

  for (const line of text.split(/\r?\n/)) {
    const markdownName = line.match(/^\s*\*\*([^*]+):\*\*\s*(.*)$/);
    const plainName = line.match(/^\s*([A-Za-zÀ-ÖØ-öø-ÿ][^:]{0,39}):\s+(.*)$/);
    const match = markdownName ?? plainName;
    if (match) {
      current = { speaker: match[1]!.trim(), text: match[2]!.trim() };
      messages.push(current);
    } else if (current && line.trim()) {
      current.text = `${current.text} ${line.trim()}`;
    }
  }

  return messages;
}

function itemKeywords(itemName: string): string[] {
  const name = normalizeText(itemName);
  if (/\bmenu\b/.test(name)) return ["menu"];
  if (/\bpaella\b/.test(name)) return ["paella"];
  if (/\b(?:rioja|wine|vino)\b/.test(name)) return ["wine", "vino", "rioja"];
  if (/\b(?:agua|water)\b/.test(name)) return ["water", "agua"];
  if (/\b(?:tarta|cake)\b/.test(name)) return ["cake", "tarta"];
  if (/\b(?:cafe|coffee)\b/.test(name)) return ["coffee", "cafe"];
  return [name];
}

function keywordOccurrences(text: string, keyword: string): number[] {
  const normalized = normalizeText(text);
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const matches = normalized.matchAll(new RegExp(`\\b${escaped}\\b`, "g"));
  return [...matches].map((match) => match.index!);
}

function isNegated(text: string, index: number): boolean {
  const prefix = normalizeText(text.slice(0, index));
  const clauseStart = Math.max(
    prefix.lastIndexOf("."),
    prefix.lastIndexOf("!"),
    prefix.lastIndexOf("?"),
    prefix.lastIndexOf(" but "),
    prefix.lastIndexOf(" however "),
    prefix.lastIndexOf(" pero ")
  );
  const clausePrefix = prefix.slice(clauseStart < 0 ? 0 : clauseStart);
  return /\b(?:no|not|never|without|didnt|dont|doesnt|wasnt|werent)\b(?:\s+\w+){0,4}\s*$/.test(clausePrefix);
}

function sharedNamesNearMention(
  text: string,
  mentionIndex: number,
  speaker: string,
  people: string[]
): string[] {
  const normalized = normalizeText(text);
  const commaStart = Math.max(
    normalized.lastIndexOf(",", mentionIndex),
    normalized.lastIndexOf(".", mentionIndex),
    normalized.lastIndexOf("!", mentionIndex),
    normalized.lastIndexOf("?", mentionIndex)
  );
  const commaEndCandidates = [
    normalized.indexOf(",", mentionIndex),
    normalized.indexOf(".", mentionIndex),
    normalized.indexOf("!", mentionIndex),
    normalized.indexOf("?", mentionIndex)
  ].filter((index) => index >= 0);
  const commaEnd = commaEndCandidates.length > 0
    ? Math.min(...commaEndCandidates)
    : normalized.length;
  const clause = normalized.slice(commaStart + 1, commaEnd);
  if (!/\b(?:share|shared|sharing|split|splitting|with)\b/.test(clause)) {
    return [];
  }

  return people.filter((person) => {
    if (person === speaker) return false;
    const escaped = normalizeText(person).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`).test(clause);
  });
}

function inferPayer(messages: ChatMessage[], people: string[]): string | null {
  const candidates = new Set<string>();
  const normalizedPeople = people.map((person) => ({
    original: person,
    normalized: normalizeText(person)
  }));

  for (const message of messages) {
    const text = normalizeText(message.text);
    if (!/\b(?:paid|paying|covered|card)\b/.test(text)) continue;
    const namedPayer = normalizedPeople.find(({ normalized }) =>
      new RegExp(`\\b${normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b\\s+(?:paid|covered)\\b`).test(text)
    );
    if (namedPayer) {
      candidates.add(namedPayer.original);
    } else if (/\b(?:my card|i paid|paid last night|paid the bill)\b/.test(text)) {
      candidates.add(message.speaker);
    }
  }

  return candidates.size === 1 ? [...candidates][0]! : null;
}

function parseMoney(value: string): number {
  const normalized = value.replace(",", ".");
  const amount = Number(normalized);
  if (!Number.isFinite(amount)) {
    throw new Error(`Invalid receipt amount: ${value}`);
  }
  return Math.round(amount * 100);
}

export function parseReceipt(text: string): ParsedReceipt {
  const items: BillItem[] = [];
  const issues: string[] = [];

  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*\d+\s+(.+?)\s+\d+[,.]\d{2}\s+(\d+[,.]\d{2})\s*$/);
    if (match) {
      items.push({ name: match[1]!.trim(), totalCents: parseMoney(match[2]!), participants: [] });
    }
  }

  const lines = text.split(/\r?\n/);
  const discountLine = lines.find((line) => /^\s*(?:Dto\.?|Descuento)\b/i.test(line));
  const discountAmount = discountLine?.match(/-\s*(\d+[,.]\d{2})\s*$/);
  const taxLine = lines.find((line) => /^\s*IVA\b/i.test(line));
  const taxAmount = taxLine?.match(/(\d+[,.]\d{2})\s*$/);
  const totalLine = lines.find((line) => /^\s*TOTAL\b/i.test(line));
  const receiptTotal = totalLine?.match(/(\d+[,.]\d{2})\s*$/);

  if (items.length === 0) {
    issues.push("No receipt line items were recognized. Check the receipt format.");
  }
  if (discountLine && !discountAmount) {
    issues.push("A discount line was found, but its amount could not be read.");
  }
  if (taxLine && !taxAmount) {
    issues.push("A tax line was found, but its amount could not be read.");
  }
  if (taxLine && !/incluid[oa]/i.test(taxLine)) {
    issues.push("Tax is not marked as included; verify whether it should be added to the total.");
  }
  if (!totalLine) {
    issues.push("No receipt total was recognized, so the split cannot be reconciled against it.");
  }

  return {
    items,
    discountCents: discountAmount ? parseMoney(discountAmount[1]!) : 0,
    discountFound: discountAmount !== undefined,
    taxCents: taxAmount ? parseMoney(taxAmount[1]!) : 0,
    taxIncluded: taxLine ? /incluid[oa]/i.test(taxLine) : true,
    receiptTotalCents: receiptTotal ? parseMoney(receiptTotal[1]!) : null,
    issues
  };
}

export function inferLoyaltyDiscount(text: string, people: string[]): LoyaltyDiscount {
  const messages = parseChatMessages(text);
  const loyaltyMessages = messages.filter((message) =>
    /\b(?:loyalty|rewards|customer|client)\s+card\b|\bcard\b.{0,30}\b(?:loyalty|rewards|customer|client)\b/i
      .test(normalizeText(message.text))
  );
  const warnings: string[] = [];
  if (loyaltyMessages.length === 0) {
    return { mentioned: false, cardholder: null, percent: null, scope: null, warnings };
  }

  const holders = new Set<string>();
  const percentages = new Set<number>();
  const scopes = new Set<"table" | "cardholder">();

  for (const message of loyaltyMessages) {
    const text = normalizeText(message.text);
    const possessiveOwner = people.find((person) => {
      const name = normalizeText(person).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`\\b${name}(?:['’]s)?\\b.{0,30}\\b(?:loyalty|rewards|customer|client)?\\s*card\\b`).test(text);
    });
    const cardholder = possessiveOwner ??
      (/\bmy\s+(?:(?:loyalty|rewards|customer|client)\s+)?card\b|\bi have\b/.test(text)
        ? message.speaker
        : null);
    if (cardholder && people.includes(cardholder)) {
      holders.add(cardholder);
    }

    const discountRateMatches = [
      ...text.matchAll(/(\d+(?:[.,]\d+)?)\s*%\s*(?:off|discount|(?:loyalty|rewards|customer|client)\s+card)\b/g),
      ...text.matchAll(/\b(?:loyalty|rewards|customer|client)\s+card\b.{0,20}\b(?:gives|offers|is|of)?\s*(\d+(?:[.,]\d+)?)\s*%/g)
    ];
    const percentMatches = discountRateMatches.length > 0
      ? discountRateMatches
      : [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)];
    for (const match of percentMatches) {
      percentages.add(Number(match[1]!.replace(",", ".")));
    }

    const tableScope = /\b(?:whole table|everyone|all of us|for the table|table[- ]wide)\b/;
    const negatedTableScope = /\b(?:not|no|doesnt|does not|isnt|is not)\b[^.!?]{0,25}\b(?:whole table|everyone|all of us|for the table|table[- ]wide)\b/;
    if (tableScope.test(text) && !negatedTableScope.test(text)) {
      scopes.add("table");
    } else if (/\b(?:only me|just me|only my items|my items only|cardholder only|personal discount)\b/.test(text)) {
      scopes.add("cardholder");
    }
  }

  const cardholder = holders.size === 1 ? [...holders][0]! : null;
  const percent = percentages.size === 1 ? [...percentages][0]! : null;
  const scope = scopes.size === 1 ? [...scopes][0]! : null;
  if (!cardholder) {
    warnings.push("Couldn't identify one loyalty-card holder in the chat. Select the holder manually.");
  }
  if (percent === null) {
    warnings.push("Couldn't identify one loyalty discount percentage in the chat. Enter it manually.");
  }
  if (!scope) {
    warnings.push("The chat doesn't say who benefits from the loyalty discount. Choose whole table or cardholder only.");
  }

  return { mentioned: true, cardholder, percent, scope, warnings };
}

export function parseChatPeople(text: string): string[] {
  const names: string[] = [];
  for (const message of parseChatMessages(text)) {
    if (!names.includes(message.speaker)) {
      names.push(message.speaker);
    }
  }
  return names;
}

export function inferChatItemMatches(
  items: BillItem[],
  chatText: string,
  people: string[]
): ChatItemMatches {
  const messages = parseChatMessages(chatText);
  const warnings: string[] = [];
  const matchedItems = items.map((item) => {
    const participants = new Set<string>();

    for (const message of messages) {
      const speaker = people.find((person) => person === message.speaker);
      if (!speaker) continue;

      for (const keyword of itemKeywords(item.name)) {
        for (const occurrence of keywordOccurrences(message.text, keyword)) {
          if (isNegated(message.text, occurrence)) continue;
          participants.add(speaker);
          for (const sharedPerson of sharedNamesNearMention(
            message.text,
            occurrence,
            speaker,
            people
          )) {
            participants.add(sharedPerson);
          }
        }
      }
    }

    const matched = people.filter((person) => participants.has(person));
    if (matched.length === 0) {
      warnings.push(`Couldn't match "${item.name}" to anyone in the chat. Assign it manually.`);
    }
    return { ...item, participants: matched };
  });

  return {
    items: matchedItems,
    paidBy: inferPayer(messages, people),
    warnings
  };
}

export function chatAmbiguities(text: string): string[] {
  const vagueQuantity = /\b(some|a bit|a little|un poco|algo de)\b/i;
  return vagueQuantity.test(text)
    ? ["The chat uses vague quantities (for example, 'some' wine and 'a bit' of cake). Check the equal shares before settling."]
    : [];
}
