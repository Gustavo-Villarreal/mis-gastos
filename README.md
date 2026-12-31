# Mis gastos

An offline web app that reads BBVA México credit card and debit account statements (PDF) on your phone and shows where the money went. Statements are never uploaded: the page is blocked from contacting any address except a public exchange rate service (frankfurter.dev), asked for the USD/MXN rate only when you tap the button. Only dates, merchants, transfer concepts, amounts, balances and instalments are saved, in the browser. Names and account numbers are not: an account is recognised by a short code that many numbers share.

- Calendar months combine every account. Paying a card whose statements were added is a transfer, not spending.
- Averages need two complete months; trends and predictions need three. A month is complete when statements cover all its days in every account.
- Tips and suggested budgets are calculated on the device from the last six complete months. A suggested limit never cuts more than 25% at once, and a limit is not applied to months before it was set. There is no investment advice.
- The year in review needs two complete months. Incomplete months add to the totals but never compete for highest or lowest, and a purchase paid monthly counts whole on the day it was bought.
- Fixed expenses and loans are entered by hand and linked to the payments found in statements.
- Backups are encrypted with a password (PBKDF2 and AES-GCM). A forgotten password cannot be recovered.

```
npm install
npm test
npm run build      # output in dist/
npm run preview    # http://localhost:4173
```

- `src/core`: PDF reading, statement parsing (`parse.ts`, `debit.ts`), the combined history (`ledger.ts`), fixed expenses (`commitments.ts`), averages and predictions (`trends.ts`), tips and budgets (`advice.ts`), the year in review (`year.ts`)
- `src/ui`: screens and Spanish text (`es.ts`)
- `tools/scrub`: offline tool that removes personal data from a statement so it can be used as a test sample

Put scrubbed samples in `samples/`. Git ignores that folder and every PDF.
