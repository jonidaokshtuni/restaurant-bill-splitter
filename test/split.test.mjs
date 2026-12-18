import assert from "node:assert/strict";
import test from "node:test";
import { calculateSplit } from "../dist/split.js";

const bill = {
  people: ["Ana", "Luis", "Marta", "Pablo", "Sara"],
  paidBy: "Ana",
  items: [
    { name: "Menus", totalCents: 4050, participants: ["Ana", "Luis", "Marta"] },
    { name: "Paella", totalCents: 3200, participants: ["Pablo", "Sara"] },
    { name: "Wine", totalCents: 2200, participants: ["Ana", "Luis", "Pablo", "Sara"] },
    { name: "Water", totalCents: 440, participants: ["Marta", "Sara"] },
    { name: "Cake", totalCents: 650, participants: ["Ana", "Marta", "Pablo", "Sara"] },
    { name: "Coffee", totalCents: 320, participants: ["Ana", "Pablo"] }
  ],
  discountPercent: 10,
  taxCents: 889,
  taxIncluded: true
};

test("splits the receipt, applies the shared discount, and reconciles every cent", () => {
  const result = calculateSplit(bill);

  assert.equal(result.subtotalCents, 10860);
  assert.equal(result.discountCents, 1086);
  assert.equal(result.taxCents, 889);
  assert.equal(result.people.reduce((sum, person) => sum + person.taxCents, 0), 889);
  assert.equal(result.totalCents, 9774);
  assert.equal(result.people.reduce((sum, person) => sum + person.totalCents, 0), 9774);
  assert.deepEqual(
    result.people.map((person) => person.billCents),
    [2000, 1710, 1560, 2225, 2279]
  );
});

test("adds tax to the amount owed only when the receipt says it is excluded", () => {
  const result = calculateSplit({ ...bill, taxIncluded: false }, 10);

  assert.equal(result.totalCents, 10663);
  assert.equal(result.tipCents, 1066);
  assert.equal(result.grandTotalCents, 11729);
  assert.equal(result.people.reduce((sum, person) => sum + person.totalCents, 0), 11729);
});

test("applies a loyalty discount only to the cardholder when the chat says it is personal", () => {
  const personalDiscountBill = {
    people: ["Ana", "Luis"],
    paidBy: "Ana",
    items: [
      { name: "Ana's meal", totalCents: 1000, participants: ["Ana"] },
      { name: "Luis's meal", totalCents: 1000, participants: ["Luis"] }
    ],
    discountPercent: 10,
    discountScope: "cardholder",
    discountPerson: "Ana"
  };
  const result = calculateSplit(personalDiscountBill);

  assert.equal(result.discountCents, 100);
  assert.deepEqual(result.people.map((person) => person.billCents), [900, 1000]);
  assert.equal(result.totalCents, 1900);
});

test("rejects a receipt discount larger than the cardholder's eligible subtotal", () => {
  const personalDiscountBill = {
    people: ["Ana", "Luis"],
    paidBy: "Ana",
    items: [
      { name: "Ana's meal", totalCents: 1000, participants: ["Ana"] },
      { name: "Luis's meal", totalCents: 1000, participants: ["Luis"] }
    ],
    discountCents: 1001,
    discountScope: "cardholder",
    discountPerson: "Ana"
  };

  assert.throws(() => calculateSplit(personalDiscountBill), /eligible subtotal/);
});

test("adds an optional tip to the discounted bill and allocates it exactly", () => {
  const result = calculateSplit(bill, 10);

  assert.equal(result.tipCents, 977);
  assert.equal(result.grandTotalCents, 10751);
  assert.equal(result.people.reduce((sum, person) => sum + person.tipCents, 0), 977);
});

test("rejects an item assigned to someone outside the group", () => {
  const invalidBill = {
    ...bill,
    items: [{ name: "Dinner", totalCents: 100, participants: ["Unknown"] }]
  };

  assert.throws(() => calculateSplit(invalidBill), /unknown participant/);
});

test("supports a bill with zero-valued items and no discount", () => {
  const freeBill = {
    people: ["Ana"],
    paidBy: "Ana",
    items: [{ name: "Complimentary", totalCents: 0, participants: ["Ana"] }]
  };

  assert.equal(calculateSplit(freeBill).grandTotalCents, 0);
});

test("allocates tax evenly if a tax-only receipt has no taxable shares", () => {
  const taxOnlyBill = {
    people: ["Ana", "Luis", "Marta"],
    paidBy: "Ana",
    items: [{ name: "Complimentary", totalCents: 0, participants: ["Ana"] }],
    taxCents: 2,
    taxIncluded: false
  };
  const result = calculateSplit(taxOnlyBill);

  assert.deepEqual(result.people.map((person) => person.totalCents), [1, 1, 0]);
  assert.equal(result.grandTotalCents, 2);
});

test("rejects amounts whose combined total cannot be represented safely in cents", () => {
  const oversizedBill = {
    people: ["Ana"],
    paidBy: "Ana",
    items: [
      { name: "First", totalCents: Number.MAX_SAFE_INTEGER, participants: ["Ana"] },
      { name: "Second", totalCents: 1, participants: ["Ana"] }
    ]
  };

  assert.throws(() => calculateSplit(oversizedBill), /safe whole-cent/);
});

test("keeps penny ties deterministic and handles a full discount", () => {
  const tinyBill = {
    people: ["Ana", "Luis", "Marta"],
    paidBy: "Ana",
    items: [{ name: "Shared penny", totalCents: 1, participants: ["Ana", "Luis", "Marta"] }]
  };
  const discountedBill = {
    ...tinyBill,
    items: [{ name: "Meal", totalCents: 100, participants: ["Ana", "Luis"] }],
    discountCents: 100
  };

  assert.deepEqual(calculateSplit(tinyBill).people.map((person) => person.totalCents), [1, 0, 0]);
  assert.equal(calculateSplit(discountedBill, 10).grandTotalCents, 0);
});
