# Bill-splitting assumptions and decisions

| Question | Decision for this receipt |
| --- | --- |
| How is tax calculated? | Use the receipt's printed VAT amount, €8.89. The receipt says it is included, so it is a breakdown of the €97.74 total and is not added again. Allocate the tax proportionally across discounted shares. |
| Is tip included? | No tip is printed. Default to 0%; the app allows a configurable percentage, applied to the discounted receipt total. |
| How are shared dishes handled? | Split an item's full receipt amount equally among the named participants. Paella is shared by Pablo and Sara. |
| What about unidentified items? | Leave their participant list empty, flag them, and block settlement until someone assigns them. |
| What if someone orders multiple items? | Add all of their assigned item shares. |
| How is tax distributed? | Proportionally to each person's post-discount item share. Since VAT is included, this does not increase the amount owed. |
| How is rounding handled? | Work in whole cents. Distribute remainder cents proportionally; ties follow the input order. |
| What about discounts? | Use the receipt's exact €10.86 loyalty discount. Ana explicitly says it applies to the whole table, so allocate it proportionally to pre-discount shares. If a chat does not state the benefit scope, ask whether it applies to the whole table or cardholder only. |
| What if chat information is unclear? | Show a warning and let the group edit the assignments; don't guess unrecognized items. |

## Interpretation of the chat

- Ana paid the receipt and had a menu, wine, cake, and coffee.
- Luis had a menu and some wine; Marta had a menu, water, and some cake.
- Pablo and Sara shared the two paella portions. Pablo, Sara, and Ana had cake;
  Pablo, Ana, and Luis had wine; Pablo and Ana had coffee; Sara and Marta had water.
- “Some” wine and “a bit” of cake do not specify quantities. The example uses an
  equal split among the people named for each item. Review these shares before paying.
- For a different chat, the app suggests participants from recognizable item-name
  mentions and simple negation/shared-dish wording. This is heuristic rather than
  general language understanding; review the suggestions and assign unmatched items.
- Loyalty-card owner, percentage, and stated discount scope are detected from the
  chat. The receipt's printed discount amount takes precedence over a calculated rate.
  If the receipt has no discount amount, the chat rate is applied to the selected
  scope. An unclear scope blocks settlement until the group chooses one.

## Example result

With no tip, the €108.60 subtotal less the €10.86 discount matches the €97.74 receipt:

| Person | Share |
| --- | ---: |
| Ana (paid) | €20.00 |
| Luis (owes Ana) | €17.10 |
| Marta (owes Ana) | €15.60 |
| Pablo (owes Ana) | €22.25 |
| Sara (owes Ana) | €22.79 |

Those shares sum to €97.74. With a 10% tip, the tip is €9.77 and the total becomes
€107.51; tip cents are allocated proportionally.
