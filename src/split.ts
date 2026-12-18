export interface BillItem {
  name: string;
  totalCents: number;
  participants: string[];
}

export interface Bill {
  people: string[];
  paidBy: string;
  items: BillItem[];
  discountPercent?: number;
  discountCents?: number;
  discountScope?: "table" | "cardholder";
  discountPerson?: string;
  taxCents?: number;
  taxIncluded?: boolean;
}

export interface PersonTotal {
  name: string;
  beforeDiscountCents: number;
  discountCents: number;
  billCents: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
}

export interface SplitResult {
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  taxIncluded: boolean;
  totalCents: number;
  tipCents: number;
  grandTotalCents: number;
  people: PersonTotal[];
}

function assertPercent(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new Error(`${label} must be a number between 0 and 100.`);
  }

  const basisPoints = Math.round(value * 100);
  if (Math.abs(value * 100 - basisPoints) > 1e-8) {
    throw new Error(`${label} must have at most two decimal places.`);
  }
  return basisPoints;
}

function percentOf(amountCents: number, basisPoints: number): number {
  return Number((BigInt(amountCents) * BigInt(basisPoints) + 5000n) / 10000n);
}

function addCents(left: number, right: number): number {
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) {
    throw new Error("Bill amounts exceed the safe whole-cent calculation limit.");
  }
  return sum;
}

function allocate(totalCents: number, names: string[], weights: number[]): Map<string, number> {
  if (names.length === 0 || names.length !== weights.length) {
    throw new Error("Cannot allocate an amount without matching recipients and shares.");
  }
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const effectiveWeights = totalWeight === 0 ? names.map(() => 1) : weights;
  const effectiveTotalWeight = totalWeight === 0 ? names.length : totalWeight;

  const total = BigInt(totalCents);
  const denominator = BigInt(effectiveTotalWeight);
  const allocations = names.map((name, index) => {
    const numerator = total * BigInt(effectiveWeights[index]!);
    return {
      name,
      cents: Number(numerator / denominator),
      remainder: numerator % denominator
    };
  });
  let remaining = totalCents - allocations.reduce((sum, entry) => sum + entry.cents, 0);

  allocations.sort((a, b) => {
    if (a.remainder === b.remainder) return names.indexOf(a.name) - names.indexOf(b.name);
    return a.remainder > b.remainder ? -1 : 1;
  });
  for (let index = 0; index < remaining; index += 1) {
    allocations[index]!.cents += 1;
  }

  return new Map(allocations.map(({ name, cents }) => [name, cents]));
}

export function calculateSplit(bill: Bill, tipPercent = 0): SplitResult {
  if (bill.people.length === 0 || new Set(bill.people).size !== bill.people.length) {
    throw new Error("People must contain at least one unique name.");
  }
  if (bill.people.some((name) => name.trim().length === 0)) {
    throw new Error("Person names cannot be empty.");
  }
  if (!bill.people.includes(bill.paidBy)) {
    throw new Error(`Payer "${bill.paidBy}" must be included in the group.`);
  }
  if (bill.items.length === 0) {
    throw new Error("The bill must contain at least one item.");
  }

  const personSet = new Set(bill.people);
  const itemTotals = new Map(bill.people.map((person) => [person, 0]));
  let subtotalCents = 0;

  for (const item of bill.items) {
    if (!Number.isSafeInteger(item.totalCents) || item.totalCents < 0) {
      throw new Error(`"${item.name}" must have a non-negative total in whole cents.`);
    }
    if (item.participants.length === 0 || new Set(item.participants).size !== item.participants.length) {
      throw new Error(`"${item.name}" must have at least one unique participant.`);
    }
    for (const participant of item.participants) {
      if (!personSet.has(participant)) {
        throw new Error(`"${item.name}" includes unknown participant "${participant}".`);
      }
    }

    const shares = allocate(
      item.totalCents,
      item.participants,
      item.participants.map(() => 1)
    );
    for (const [person, cents] of shares) {
      itemTotals.set(person, addCents(itemTotals.get(person)!, cents));
    }
    subtotalCents = addCents(subtotalCents, item.totalCents);
  }

  if (bill.discountCents !== undefined && bill.discountPercent !== undefined) {
    throw new Error("Specify a discount as either cents or a percentage, not both.");
  }
  const configuredDiscount = bill.discountPercent ?? 0;
  const discountBasisPoints = assertPercent(configuredDiscount, "Discount");
  const tipBasisPoints = assertPercent(tipPercent, "Tip");
  const discountScope = bill.discountScope ?? "table";
  if (bill.discountPerson !== undefined && !personSet.has(bill.discountPerson)) {
    throw new Error(`Discount cardholder "${bill.discountPerson}" must be included in the group.`);
  }
  if (discountScope === "cardholder" && bill.discountPerson === undefined) {
    throw new Error("Select the loyalty-card holder before applying a cardholder-only discount.");
  }
  const discountBaseCents = discountScope === "cardholder"
    ? itemTotals.get(bill.discountPerson!)!
    : subtotalCents;
  const discountCents = bill.discountCents ?? percentOf(discountBaseCents, discountBasisPoints);
  if (!Number.isSafeInteger(discountCents) || discountCents < 0 || discountCents > discountBaseCents) {
    throw new Error("Discount must be a non-negative amount no greater than the eligible subtotal.");
  }
  const discountShares = new Map(bill.people.map((person) => [person, 0]));
  if (discountCents > 0) {
    if (discountScope === "cardholder") {
      discountShares.set(bill.discountPerson!, discountCents);
    } else {
      for (const [person, cents] of allocate(
        discountCents,
        bill.people,
        bill.people.map((person) => itemTotals.get(person)!)
      )) {
        discountShares.set(person, cents);
      }
    }
  }
  const billShares = bill.people.map(
    (person) => itemTotals.get(person)! - discountShares.get(person)!
  );
  const taxCents = bill.taxCents ?? 0;
  if (!Number.isSafeInteger(taxCents) || taxCents < 0) {
    throw new Error("Tax must be a non-negative amount in whole cents.");
  }
  const taxIncluded = bill.taxIncluded ?? true;
  if (taxIncluded && taxCents > billShares.reduce((sum, cents) => sum + cents, 0)) {
    throw new Error("Included tax cannot exceed the bill after discount.");
  }
  const taxShares = taxCents === 0
    ? new Map(bill.people.map((person) => [person, 0]))
    : allocate(taxCents, bill.people, billShares);
  const billTotalCents = billShares.reduce((sum, cents) => sum + cents, 0);
  const totalCents = addCents(billTotalCents, taxIncluded ? 0 : taxCents);
  const tipBasisCents = billShares.reduce(
    (sum, cents, index) => sum + cents + (taxIncluded ? 0 : taxShares.get(bill.people[index]!)!),
    0
  );
  const tipCents = percentOf(tipBasisCents, tipBasisPoints);
  const tipShares = tipCents === 0
    ? new Map(bill.people.map((person) => [person, 0]))
    : allocate(
        tipCents,
        bill.people,
        bill.people.map((person) =>
          itemTotals.get(person)! - discountShares.get(person)! +
          (taxIncluded ? 0 : taxShares.get(person)!)
        )
      );

  const people = bill.people.map((name) => {
    const beforeDiscountCents = itemTotals.get(name)!;
    const personDiscount = discountShares.get(name)!;
    const billCents = beforeDiscountCents - personDiscount;
    const personTax = taxShares.get(name)!;
    const personTip = tipShares.get(name)!;
    return {
      name,
      beforeDiscountCents,
      discountCents: personDiscount,
      billCents,
      taxCents: personTax,
      tipCents: personTip,
      totalCents: billCents + (taxIncluded ? 0 : personTax) + personTip
    };
  });

  return {
    subtotalCents,
    discountCents,
    taxCents,
    taxIncluded,
    totalCents,
    tipCents,
    grandTotalCents: addCents(totalCents, tipCents),
    people
  };
}
