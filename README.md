# Tab Split

A small TypeScript browser app and command-line tool for splitting a restaurant bill.
The browser app opens with the supplied receipt and group chat; it reads receipt line
items and chat speaker names, then lets the group review or edit who shared each item.
Ambiguous or unrecognized information is flagged instead of being assigned silently.

## Run

```sh
npm install
npm test
npm start
```

Open the local URL printed by Vite. The app reads the receipt total, discount, and
tax; identifies chat speakers and suggests item participants from item-name mentions.
It recognizes common denials and named shared dishes for the supplied chat style.
Review or edit every suggestion before settling. Unmatched items remain unassigned
and block calculation. The amount owed is calculated in cents and reconciled against
the printed receipt total. Included tax is shown as a breakdown, not added again.
Tip defaults to 0% and can be changed in the app.

The CLI reads `bill.json` after building. To include a 10% tip:

```sh
npm run build
npm run cli -- --tip 10
```

You can provide a different JSON bill file:

```sh
npm run cli -- another-bill.json --tip 10
```

## Bill format

Set `paidBy` to the person who covered the bill. Each item's `totalCents` is the full receipt amount in cents. Participants split that
item equally; any remainder cent goes to participants in the listed order. A discount
can be supplied as an exact `discountCents` amount or as `discountPercent`; it is
allocated in proportion to each person's pre-discount share when `discountScope` is
`"table"`. Use `"cardholder"` with `discountPerson` to apply the benefit only to that
person's eligible items. Loyalty-card mentions in chat can suggest the holder, rate,
and scope; the group must choose a scope if the chat doesn't say who benefits. When
the receipt gives an exact discount amount, that amount is used; otherwise the chat
percentage can calculate it. `taxCents` is the tax amount printed on the receipt. Set
`taxIncluded` according to the receipt; included tax is displayed but not charged
twice. The optional tip percentage (default `0`) is allocated proportionally after
discount. All rounding is to whole cents and totals reconcile exactly.

Automatic matching is heuristic: it uses recognizable item keywords in each
speaker's messages, not general-purpose language understanding. Review the suggested
participants, especially where quantities are vague or a message refers to items
indirectly.
