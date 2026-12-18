import { readFile } from "node:fs/promises";
import { calculateSplit, type Bill, type BillItem } from "./split.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry: unknown) => typeof entry === "string");
}

function usage(): string {
  return [
    "Usage: npm run cli -- [bill.json] [--tip PERCENT]",
    "",
    "The bill file lists people, item totals in cents, item participants, and an optional discountPercent.",
    "A tip is optional and is calculated on the discounted total."
  ].join("\n");
}

function parseArguments(args: string[]): { filePath: string; tipPercent: number } {
  let filePath = "bill.json";
  let tipPercent = 0;
  let hasFilePath = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else if (arg === "--tip") {
      const value = args[index + 1];
      if (value === undefined || !/^\d+(?:\.\d{1,2})?$/.test(value)) {
        throw new Error("--tip requires a percentage from 0 to 100, with up to two decimals.");
      }
      tipPercent = Number(value);
      index += 1;
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}\n\n${usage()}`);
    } else if (!hasFilePath) {
      filePath = arg;
      hasFilePath = true;
    } else {
      throw new Error(`Unexpected argument: ${arg}\n\n${usage()}`);
    }
  }

  return { filePath, tipPercent };
}

function parseBill(json: string): Bill {
  const value: unknown = JSON.parse(json);
  if (!isRecord(value)) {
    throw new Error("Bill file must contain a JSON object.");
  }

  if (!isStringArray(value.people)) {
    throw new Error("Bill file must have a people array of names.");
  }
  if (typeof value.paidBy !== "string") {
    throw new Error("Bill file must have a paidBy name.");
  }
  if (!Array.isArray(value.items)) {
    throw new Error("Bill file must have an items array.");
  }
  const items: BillItem[] = value.items.map((item: unknown, index: number) => {
    if (!isRecord(item) || typeof item.name !== "string" ||
        typeof item.totalCents !== "number" || !isStringArray(item.participants)) {
      throw new Error(`Item ${index + 1} must have a name, totalCents, and participants array.`);
    }
    return { name: item.name, totalCents: item.totalCents, participants: item.participants };
  });
  if (
    value.discountPercent !== undefined &&
    typeof value.discountPercent !== "number"
  ) {
    throw new Error("discountPercent must be a number.");
  }
  if (value.discountCents !== undefined && typeof value.discountCents !== "number") {
    throw new Error("discountCents must be a number.");
  }
  if (value.taxCents !== undefined && typeof value.taxCents !== "number") {
    throw new Error("taxCents must be a number.");
  }
  if (value.taxIncluded !== undefined && typeof value.taxIncluded !== "boolean") {
    throw new Error("taxIncluded must be a boolean.");
  }
  if (
    value.discountScope !== undefined &&
    value.discountScope !== "table" &&
    value.discountScope !== "cardholder"
  ) {
    throw new Error("discountScope must be 'table' or 'cardholder'.");
  }
  if (value.discountPerson !== undefined && typeof value.discountPerson !== "string") {
    throw new Error("discountPerson must be a name.");
  }
  return {
    people: value.people,
    paidBy: value.paidBy,
    items,
    ...(typeof value.discountPercent === "number" ? { discountPercent: value.discountPercent } : {}),
    ...(typeof value.discountCents === "number" ? { discountCents: value.discountCents } : {}),
    ...(value.discountScope === "table" || value.discountScope === "cardholder"
      ? { discountScope: value.discountScope }
      : {}),
    ...(typeof value.discountPerson === "string" ? { discountPerson: value.discountPerson } : {}),
    ...(typeof value.taxCents === "number" ? { taxCents: value.taxCents } : {}),
    ...(typeof value.taxIncluded === "boolean" ? { taxIncluded: value.taxIncluded } : {})
  };
}

function euros(cents: number): string {
  return `€${(cents / 100).toFixed(2)}`;
}

async function main(): Promise<void> {
  const { filePath, tipPercent } = parseArguments(process.argv.slice(2));
  const bill = parseBill(await readFile(filePath, "utf8"));
  const result = calculateSplit(bill, tipPercent);

  console.log(`Subtotal:           ${euros(result.subtotalCents)}`);
  console.log(`Discount:          -${euros(result.discountCents)}`);
  console.log(`Tax${result.taxIncluded ? " (included)" : ""}:              ${euros(result.taxCents)}`);
  console.log(`Bill before tip:    ${euros(result.totalCents)}`);
  console.log(`Tip (${tipPercent}%):         ${euros(result.tipCents)}`);
  console.log(`Total with tip:     ${euros(result.grandTotalCents)}`);
  console.log("\nSettlement (each person's share):");
  for (const person of result.people) {
    const paidLabel = person.name === bill.paidBy
      ? ` (paid by ${bill.paidBy})`
      : ` (owes ${bill.paidBy})`;
    console.log(
      `  ${person.name.padEnd(8)} ${euros(person.totalCents)}${paidLabel}` +
      ` — bill ${euros(person.billCents)}, tax ${euros(person.taxCents)}, tip ${euros(person.tipCents)}`
    );
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${message}`);
  process.exitCode = 1;
});
