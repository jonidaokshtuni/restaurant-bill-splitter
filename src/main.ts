import receiptSource from "../receipt.txt?raw";
import chatSource from "../group-chat.md?raw";
import {
  chatAmbiguities,
  inferChatItemMatches,
  inferLoyaltyDiscount,
  parseChatPeople,
  parseReceipt
} from "./parse.js";
import { calculateSplit, type Bill, type BillItem, type PersonTotal } from "./split.js";
import "./style.css";

const initialReceipt = parseReceipt(receiptSource);
const initialPeople = parseChatPeople(chatSource);
const initialChatMatches = inferChatItemMatches(
  initialReceipt.items,
  chatSource,
  initialPeople
);
const initialLoyalty = inferLoyaltyDiscount(chatSource, initialPeople);

function getElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing page element: ${id}`);
  }
  return element as T;
}

const receiptInput = getElement<HTMLTextAreaElement>("receipt-text");
const chatInput = getElement<HTMLTextAreaElement>("chat-text");
const inputMessage = getElement<HTMLParagraphElement>("input-message");
const payerSelect = getElement<HTMLSelectElement>("payer-select");
const discountInput = getElement<HTMLInputElement>("discount-input");
const cardholderSelect = getElement<HTMLSelectElement>("cardholder-select");
const discountScopeSelect = getElement<HTMLSelectElement>("discount-scope");
const loyaltyPercentInput = getElement<HTMLInputElement>("loyalty-percent");
const loyaltyControls = getElement<HTMLDivElement>("loyalty-controls");
const loyaltyNote = getElement<HTMLParagraphElement>("loyalty-note");
const taxInput = getElement<HTMLInputElement>("tax-input");
const taxIncludedInput = getElement<HTMLInputElement>("tax-included");
const tipInput = getElement<HTMLInputElement>("tip-input");
const itemsList = getElement<HTMLDivElement>("items-list");
const warningsList = getElement<HTMLDivElement>("chat-warnings");
const calculationMessage = getElement<HTMLDivElement>("calculation-message");
const settlementList = getElement<HTMLDivElement>("settlement-list");

receiptInput.value = receiptSource.trim();
chatInput.value = chatSource.trim();

let currentBill: Bill = {
  people: initialPeople,
  paidBy: initialChatMatches.paidBy ?? initialPeople[0] ?? "",
  items: initialChatMatches.items,
  ...(initialReceipt.discountFound
    ? { discountCents: initialReceipt.discountCents }
    : initialLoyalty.percent !== null
      ? { discountPercent: initialLoyalty.percent }
      : { discountCents: 0 }),
  ...(initialLoyalty.mentioned
    ? {
        ...(initialLoyalty.cardholder ? { discountPerson: initialLoyalty.cardholder } : {}),
        ...(initialLoyalty.scope ? { discountScope: initialLoyalty.scope } : {})
      }
    : { discountScope: "table" as const }),
  taxCents: initialReceipt.taxCents,
  taxIncluded: initialReceipt.taxIncluded
};
let receiptTotalCents = initialReceipt.receiptTotalCents;
let receiptIssues = initialReceipt.issues;
let loyaltyInfo = initialLoyalty;
let discountFromReceipt = initialReceipt.discountFound;
let discountAmountEntered = initialReceipt.discountFound;
let chatWarnings = [
  ...chatAmbiguities(chatInput.value),
  ...initialChatMatches.warnings,
  ...(initialChatMatches.paidBy ? [] : ["Couldn't identify who paid from the chat. Confirm the payer below."])
];
let tipPercent = 0;
let lastLoadedChatText = chatInput.value.trim();
let receiptChatError: string | null = null;
const invalidFields = new Map<string, string>();

const euroFormat = new Intl.NumberFormat("es-ES", {
  style: "currency",
  currency: "EUR"
});

function euros(cents: number): string {
  return euroFormat.format(cents / 100);
}

function centsFromInput(input: HTMLInputElement, label: string): number {
  const value = input.value.trim().replace(",", ".");
  if (value === "") return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) {
    throw new Error(`${label} must be a non-negative amount with up to two decimals.`);
  }
  return Math.round(Number(value) * 100);
}

function renderWarnings(): void {
  warningsList.replaceChildren();
  const activeLoyaltyWarnings = loyaltyInfo.mentioned
    ? [
        ...(!currentBill.discountPerson
          ? ["Couldn't identify one loyalty-card holder in the chat. Select the holder manually."]
          : []),
        ...(!discountAmountEntered && currentBill.discountPercent === undefined
          ? ["Enter the loyalty discount percentage before calculating."]
          : []),
        ...(!currentBill.discountScope
          ? ["Choose whether the loyalty discount applies to the whole table or cardholder only."]
          : [])
      ]
    : [];
  for (const warning of [...receiptIssues, ...chatWarnings, ...activeLoyaltyWarnings]) {
    const message = document.createElement("p");
    message.className = "warning";
    message.textContent = warning;
    warningsList.append(message);
  }
}

function renderPayerOptions(): void {
  payerSelect.replaceChildren();
  for (const person of currentBill.people) {
    const option = document.createElement("option");
    option.value = person;
    option.textContent = person;
    option.selected = person === currentBill.paidBy;
    payerSelect.append(option);
  }
}

function renderLoyaltyControls(): void {
  loyaltyControls.hidden = !loyaltyInfo.mentioned;
  loyaltyNote.hidden = !loyaltyInfo.mentioned;
  if (!loyaltyInfo.mentioned) return;

  cardholderSelect.replaceChildren();
  const noHolder = document.createElement("option");
  noHolder.value = "";
  noHolder.textContent = "Choose cardholder";
  cardholderSelect.append(noHolder);
  for (const person of currentBill.people) {
    const option = document.createElement("option");
    option.value = person;
    option.textContent = person;
    option.selected = person === currentBill.discountPerson;
    cardholderSelect.append(option);
  }
  discountScopeSelect.value = currentBill.discountScope ?? "";
  loyaltyPercentInput.value = currentBill.discountPercent?.toString() ??
    (loyaltyInfo.percent === null ? "" : loyaltyInfo.percent.toString());
  loyaltyPercentInput.disabled = discountFromReceipt;
  loyaltyNote.textContent = discountAmountEntered
    ? `Receipt discount is ${euros(currentBill.discountCents ?? 0)}; the chat mentions ${loyaltyInfo.percent ?? "no"}% for ${currentBill.discountPerson ?? "an unidentified cardholder"}.`
    : currentBill.discountPercent !== undefined
      ? "No discount amount was found on the receipt; the chat percentage is used to calculate it."
      : "Enter a discount amount or percentage to apply the loyalty benefit.";
}

function renderItems(): void {
  itemsList.replaceChildren();
  currentBill.items.forEach((item, itemIndex) => {
    const card = document.createElement("article");
    card.className = "item-card";

    const itemHeading = document.createElement("div");
    itemHeading.className = "item-heading";
    const itemName = document.createElement("h3");
    itemName.textContent = item.name;
    const itemAmount = document.createElement("strong");
    itemAmount.textContent = euros(item.totalCents);
    itemHeading.append(itemName, itemAmount);
    card.append(itemHeading);

    const participantArea = document.createElement("fieldset");
    participantArea.className = "participant-options";
    const legend = document.createElement("legend");
    legend.textContent = "Shared by";
    participantArea.append(legend);

    for (const person of currentBill.people) {
      const label = document.createElement("label");
      label.className = "person-option";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = item.participants.includes(person);
      checkbox.dataset.itemIndex = String(itemIndex);
      checkbox.dataset.person = person;
      const name = document.createElement("span");
      name.textContent = person;
      label.append(checkbox, name);
      participantArea.append(label);
    }

    if (item.participants.length === 0) {
      const unassigned = document.createElement("p");
      unassigned.className = "unassigned-label";
      unassigned.textContent = "Needs assignment";
      card.append(unassigned);
    } else {
      const shareNote = document.createElement("p");
      shareNote.className = "share-note";
      shareNote.textContent = "Split equally between selected people";
      card.append(shareNote);
    }

    card.append(participantArea);
    itemsList.append(card);
  });
}

function showCalculationError(message: string): void {
  calculationMessage.textContent = message;
  calculationMessage.className = "calculation-message message-error";
  getElement<HTMLElement>("grand-total").textContent = "—";
  getElement<HTMLElement>("allocated-total").textContent = "—";
  getElement<HTMLElement>("balance-status").textContent = "Could not calculate";
  settlementList.replaceChildren();
}

function addSettlementRow(person: PersonTotal): void {
  const row = document.createElement("article");
  row.className = "settlement-card";

  const identity = document.createElement("div");
  identity.className = "settlement-identity";
  const name = document.createElement("h3");
  name.textContent = person.name;
  const relationship = document.createElement("span");
  relationship.textContent = person.name === currentBill.paidBy
    ? "Paid the receipt"
    : `Owes ${currentBill.paidBy}`;
  identity.append(name, relationship);

  const details = document.createElement("div");
  details.className = "settlement-details";
  const detailsText = currentBill.taxIncluded
    ? `Bill ${euros(person.billCents)} · includes ${euros(person.taxCents)} tax · tip ${euros(person.tipCents)}`
    : `Bill ${euros(person.billCents)} · tax ${euros(person.taxCents)} · tip ${euros(person.tipCents)}`;
  details.textContent = detailsText;

  const amount = document.createElement("strong");
  amount.className = "settlement-amount";
  amount.textContent = euros(person.totalCents);
  row.append(identity, details, amount);
  settlementList.append(row);
}

function renderSettlement(): void {
  settlementList.replaceChildren();
  calculationMessage.textContent = "";
  calculationMessage.className = "calculation-message";

  const blockingError = receiptChatError ?? invalidFields.values().next().value;
  if (blockingError) {
    showCalculationError(blockingError);
    return;
  }

  if (loyaltyInfo.mentioned) {
    const loyaltyBlocker = !currentBill.discountPerson
      ? "Choose who owns the loyalty card before calculating."
      : !currentBill.discountScope
        ? "Choose whether the loyalty discount applies to the whole table or cardholder only."
        : !discountAmountEntered && currentBill.discountPercent === undefined
          ? "Enter the loyalty discount percentage before calculating."
          : null;
    if (loyaltyBlocker) {
      showCalculationError(loyaltyBlocker);
      return;
    }
  }

  const unassigned = currentBill.items.filter((item) => item.participants.length === 0);
  if (unassigned.length > 0) {
    calculationMessage.textContent =
      `Assign each item before calculating. Unassigned: ${unassigned.map((item) => item.name).join(", ")}.`;
    calculationMessage.classList.add("message-error");
    getElement<HTMLElement>("grand-total").textContent = "—";
    getElement<HTMLElement>("allocated-total").textContent = "—";
    getElement<HTMLElement>("balance-status").textContent = "Waiting for assignments";
    return;
  }

  try {
    const result = calculateSplit(currentBill, tipPercent);
    getElement<HTMLElement>("grand-total").textContent = euros(result.grandTotalCents);
    getElement<HTMLElement>("allocated-total").textContent = euros(result.totalCents);
    getElement<HTMLElement>("receipt-total").textContent =
      receiptTotalCents === null ? "Not found" : euros(receiptTotalCents);
    for (const person of result.people) {
      addSettlementRow(person);
    }

    if (receiptTotalCents === null) {
      calculationMessage.textContent = "Add or check the receipt total to confirm the allocation balances.";
      calculationMessage.classList.add("message-warning");
      getElement<HTMLElement>("balance-status").textContent = "Cannot reconcile";
    } else if (result.totalCents === receiptTotalCents) {
      calculationMessage.textContent =
        `Balanced to the receipt. ${result.taxIncluded ? "Tax is included in the receipt total." : "Tax is added to the receipt subtotal."}`;
      calculationMessage.classList.add("message-success");
      getElement<HTMLElement>("balance-status").textContent = "Balanced";
    } else {
      const difference = result.totalCents - receiptTotalCents;
      calculationMessage.textContent =
        `The allocation differs from the receipt by ${euros(Math.abs(difference))}. Check the parsed amounts, discount, and tax setting.`;
      calculationMessage.classList.add("message-error");
      getElement<HTMLElement>("balance-status").textContent = "Check amounts";
    }
  } catch (error) {
    showCalculationError(error instanceof Error ? error.message : String(error));
  }
}

function render(): void {
  renderWarnings();
  renderPayerOptions();
  renderLoyaltyControls();
  renderItems();
  renderSettlement();
}

getElement<HTMLButtonElement>("parse-button").addEventListener("click", () => {
  try {
    const receipt = parseReceipt(receiptInput.value);
    const people = parseChatPeople(chatInput.value);
    if (receipt.items.length === 0) {
      throw new Error("No receipt line items were recognized. Check the receipt format.");
    }
    if (people.length === 0) {
      throw new Error("No chat speakers were recognized. Use lines like **Name:** message.");
    }

    const previousParticipants = new Map<string, string[][]>();
    for (const item of currentBill.items) {
      const matchingItems = previousParticipants.get(item.name) ?? [];
      matchingItems.push(item.participants);
      previousParticipants.set(item.name, matchingItems);
    }
    const preserveAssignments = chatInput.value.trim() === lastLoadedChatText;
    const preserveManualDiscount = preserveAssignments &&
      !discountFromReceipt &&
      discountAmountEntered &&
      currentBill.discountCents !== undefined;
    const chatMatches = inferChatItemMatches(receipt.items, chatInput.value, people);
    const loyalty = inferLoyaltyDiscount(chatInput.value, people);
    const inferredParticipants = new Map<string, string[][]>();
    for (const item of chatMatches.items) {
      const matchingItems = inferredParticipants.get(item.name) ?? [];
      matchingItems.push(item.participants);
      inferredParticipants.set(item.name, matchingItems);
    }
    const group = new Set(people);
    const discountScope = preserveAssignments
      ? currentBill.discountScope
      : loyalty.mentioned
        ? loyalty.scope ?? undefined
        : "table";
    const discountPerson = preserveAssignments
      ? currentBill.discountPerson
      : loyalty.cardholder ?? undefined;
    const discountPercent = !receipt.discountFound && !preserveManualDiscount
      ? preserveAssignments
        ? currentBill.discountPercent ?? loyalty.percent ?? undefined
        : loyalty.percent ?? undefined
      : undefined;
    const discountCents = receipt.discountFound
      ? receipt.discountCents
      : preserveManualDiscount
        ? currentBill.discountCents
        : discountPercent === undefined
          ? 0
          : undefined;
    currentBill = {
      people,
      paidBy: preserveAssignments && group.has(currentBill.paidBy)
        ? currentBill.paidBy
        : chatMatches.paidBy ?? people[0]!,
      items: receipt.items.map((item): BillItem => {
        const previous = preserveAssignments ? previousParticipants.get(item.name)?.shift() : undefined;
        const inferred = inferredParticipants.get(item.name)?.shift() ?? [];
        return {
          ...item,
          participants: (previous ?? inferred).filter((person) => group.has(person))
        };
      }),
      ...(discountCents !== undefined ? { discountCents } : {}),
      ...(discountPercent !== undefined ? { discountPercent } : {}),
      ...(loyalty.mentioned
        ? {
            ...(discountPerson ? { discountPerson } : {}),
            ...(discountScope ? { discountScope } : {})
          }
        : { discountScope: "table" }),
      taxCents: receipt.taxCents,
      taxIncluded: receipt.taxIncluded
    };
    receiptTotalCents = receipt.receiptTotalCents;
    receiptIssues = receipt.issues;
    discountFromReceipt = receipt.discountFound;
    discountAmountEntered = receipt.discountFound ||
      (preserveManualDiscount && discountAmountEntered);
    loyaltyInfo = preserveAssignments && currentBill.discountPercent !== undefined
      ? { ...loyalty, percent: currentBill.discountPercent }
      : loyalty;
    const unassignedNames = new Set(
      currentBill.items.filter((item) => item.participants.length === 0).map((item) => item.name)
    );
    chatWarnings = [
      ...chatAmbiguities(chatInput.value),
      ...chatMatches.warnings.filter((warning) => {
        const itemName = warning.match(/^Couldn't match "(.+)" to anyone/)?.[1];
        return itemName !== undefined && unassignedNames.has(itemName);
      }),
      ...(chatMatches.paidBy ? [] : ["Couldn't identify who paid from the chat. Confirm the payer below."])
    ];
    lastLoadedChatText = chatInput.value.trim();
    receiptChatError = null;
    invalidFields.delete("discount");
    invalidFields.delete("tax");
    invalidFields.delete("loyalty-percent");
    discountInput.value = discountCents === undefined
      ? ""
      : (discountCents / 100).toFixed(2);
    taxInput.value = (receipt.taxCents / 100).toFixed(2);
    taxIncludedInput.checked = receipt.taxIncluded;
    inputMessage.textContent = "Receipt, tax, payer, and item shares updated. Review the suggestions below.";
    inputMessage.className = "message message-success";
    render();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    receiptChatError = message;
    inputMessage.textContent = message;
    inputMessage.className = "message message-error";
    showCalculationError(message);
  }
});

itemsList.addEventListener("change", (event: Event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") return;
  const itemIndex = Number(target.dataset.itemIndex);
  const person = target.dataset.person;
  const item = currentBill.items[itemIndex];
  if (!item || !person) return;
  item.participants = target.checked
    ? [...item.participants, person]
    : item.participants.filter((participant) => participant !== person);
  renderItems();
  renderSettlement();
});

payerSelect.addEventListener("change", () => {
  currentBill.paidBy = payerSelect.value;
  renderSettlement();
});

cardholderSelect.addEventListener("change", () => {
  if (cardholderSelect.value) {
    currentBill.discountPerson = cardholderSelect.value;
  } else {
    delete currentBill.discountPerson;
  }
  renderWarnings();
  renderSettlement();
});

discountScopeSelect.addEventListener("change", () => {
  if (discountScopeSelect.value === "table" || discountScopeSelect.value === "cardholder") {
    currentBill.discountScope = discountScopeSelect.value;
  } else {
    delete currentBill.discountScope;
  }
  renderWarnings();
  renderSettlement();
});

loyaltyPercentInput.addEventListener("input", () => {
  const value = loyaltyPercentInput.value.trim().replace(",", ".");
  if (value === "" || !/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) > 100) {
    const message = "Loyalty discount must be a percentage from 0 to 100, with up to two decimals.";
    invalidFields.set("loyalty-percent", message);
    showCalculationError(message);
    return;
  }
  const percent = Number(value);
  currentBill.discountPercent = percent;
  delete currentBill.discountCents;
  discountAmountEntered = false;
  loyaltyInfo = { ...loyaltyInfo, percent };
  invalidFields.delete("discount");
  invalidFields.delete("loyalty-percent");
  renderLoyaltyControls();
  renderWarnings();
  renderSettlement();
});

discountInput.addEventListener("input", () => {
  try {
    currentBill.discountCents = centsFromInput(discountInput, "Discount");
    delete currentBill.discountPercent;
    discountAmountEntered = true;
    invalidFields.delete("discount");
    invalidFields.delete("loyalty-percent");
    renderWarnings();
    renderLoyaltyControls();
    renderSettlement();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    invalidFields.set("discount", message);
    showCalculationError(message);
  }
});

taxInput.addEventListener("input", () => {
  try {
    currentBill.taxCents = centsFromInput(taxInput, "Tax");
    invalidFields.delete("tax");
    renderSettlement();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    invalidFields.set("tax", message);
    showCalculationError(message);
  }
});

taxIncludedInput.addEventListener("change", () => {
  currentBill.taxIncluded = taxIncludedInput.checked;
  renderSettlement();
});

tipInput.addEventListener("input", () => {
  const value = tipInput.value.trim().replace(",", ".");
  if (value === "" || !/^\d+(?:\.\d{1,2})?$/.test(value) || Number(value) > 100) {
    const message = "Tip must be a percentage from 0 to 100, with up to two decimals.";
    invalidFields.set("tip", message);
    showCalculationError(message);
    return;
  }
  tipPercent = Number(value);
  invalidFields.delete("tip");
  renderSettlement();
});

discountInput.value = initialReceipt.discountFound
  ? (initialReceipt.discountCents / 100).toFixed(2)
  : "";
taxInput.value = (initialReceipt.taxCents / 100).toFixed(2);
taxIncludedInput.checked = initialReceipt.taxIncluded;
getElement<HTMLElement>("receipt-total").textContent =
  receiptTotalCents === null ? "Not found" : euros(receiptTotalCents);
render();
