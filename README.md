# Mis gastos

An offline web app that reads BBVA México credit card statements (PDF) on your phone and shows where the money went. Statements are never uploaded: the page is blocked from making network requests, and only dates, merchants, amounts and instalments are saved, in the browser.

```
npm install
npm test
npm run build      # output in dist/
npm run preview    # http://localhost:4173
```

- `src/core`: PDF reading, statement parsing, spending rules and categories
- `src/ui`: screens and Spanish text (`es.ts`)
- `tools/scrub`: offline tool that removes personal data from a statement so it can be used as a test sample

Put scrubbed samples in `samples/`. Git ignores that folder and every PDF.
