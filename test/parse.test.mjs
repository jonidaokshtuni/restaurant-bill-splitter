import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  chatAmbiguities,
  inferChatItemMatches,
  inferLoyaltyDiscount,
  parseChatPeople,
  parseReceipt
} from "../dist/parse.js";

const receipt = await readFile(new URL("../receipt.txt", import.meta.url), "utf8");
const chat = await readFile(new URL("../group-chat.md", import.meta.url), "utf8");

test("reads receipt items, discount, included VAT, and final total", () => {
  const result = parseReceipt(receipt);

  assert.equal(result.items.length, 6);
  assert.equal(result.items.reduce((sum, item) => sum + item.totalCents, 0), 10860);
  assert.equal(result.discountCents, 1086);
  assert.equal(result.discountFound, true);
  assert.equal(result.taxCents, 889);
  assert.equal(result.taxIncluded, true);
  assert.equal(result.receiptTotalCents, 9774);
  assert.deepEqual(result.issues, []);
});

test("extracts the loyalty-card owner, rate, and explicitly stated scope", () => {
  const people = parseChatPeople(chat);
  assert.deepEqual(inferLoyaltyDiscount(chat, people), {
    mentioned: true,
    cardholder: "Ana",
    percent: 10,
    scope: "table",
    warnings: []
  });
});

test("does not assume the benefit scope when a loyalty discount is mentioned", () => {
  const text = "**Luis:** I have a 15% discount on my loyalty card. It does not apply to the whole table; only my items. I'd leave a 10% tip.";
  assert.deepEqual(inferLoyaltyDiscount(text, parseChatPeople(text)), {
    mentioned: true,
    cardholder: "Luis",
    percent: 15,
    scope: "cardholder",
    warnings: []
  });
});

test("extracts chat speakers and flags vague quantities for review", () => {
  assert.deepEqual(parseChatPeople(chat), ["Ana", "Luis", "Marta", "Pablo", "Sara"]);
  assert.equal(chatAmbiguities(chat).length, 1);
});

test("matches the example chat to receipt items, respecting negation and shared dishes", () => {
  const receiptItems = parseReceipt(receipt).items;
  const matches = inferChatItemMatches(receiptItems, chat, parseChatPeople(chat));

  assert.equal(matches.paidBy, "Ana");
  assert.deepEqual(
    matches.items.map(({ participants }) => participants),
    [
      ["Ana", "Luis", "Marta"],
      ["Pablo", "Sara"],
      ["Ana", "Luis", "Pablo", "Sara"],
      ["Marta", "Sara"],
      ["Ana", "Marta", "Pablo", "Sara"],
      ["Ana", "Pablo"]
    ]
  );
  assert.deepEqual(matches.warnings, []);
});

test("leaves unmentioned items unmatched instead of charging the speaker", () => {
  const items = [{ name: "Olives", totalCents: 500, participants: [] }];
  const text = "**Mina:** I had water, but no olives.";
  const matches = inferChatItemMatches(items, text, parseChatPeople(text));

  assert.deepEqual(matches.items[0].participants, []);
  assert.match(matches.warnings[0], /Olives/);
});

test("does not silently invent item assignments for an unrecognized receipt", () => {
  const result = parseReceipt("A receipt without machine-readable item rows");

  assert.equal(result.items.length, 0);
  assert.ok(result.issues.some((issue) => issue.includes("No receipt line items")));
});
