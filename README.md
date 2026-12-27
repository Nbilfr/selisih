# Selisih

Selisih matches QRIS sales against the money that reaches the bank, then shows which receipts were short-paid and why. It is for small shops in Indonesia whose QRIS provider pays out in lump sums.

Live: https://selisih-omega.vercel.app (interface in Indonesian, no account needed)

![One day of payments traced from the till, through the QRIS provider, to the bank](docs/daily.webp)

The screenshot shows the generated files used by the tests. The live site starts empty and works only on files you upload.

## The hard part

A QRIS payment is recorded three times: on the till receipt, in the provider's settlement report, and in the bank statement. The three never agree line by line. The provider deducts a fee (MDR), groups dozens of payments into one transfer, and may hold weekend payouts until Monday. One missing payment disappears inside the total.

**Receipts to settlement lines** ([match.ts](src/domain/match.ts)). Equal reference numbers are paired directly. Without a reference, the amounts must be equal and the times at most ten minutes apart, and the pair is made only when neither side has another candidate. Everything else becomes a suggestion for a person to decide.

**Settlement batches to bank credits.** One transfer can contain several batches. Only consecutive batches are tried. Trying every combination of a dozen batches would often find a sum that matches by accident.

**Files without a fixed format** ([layout.ts](src/domain/layout.ts)). Statements differ in separator, number format, lines above the header, and how they mark money in and out. Selisih guesses the columns from their titles, shows the rows it would save, and lets you correct the guess. The preview runs in the browser with the same code the server uses to check the file again. A confirmed layout is remembered, so the next file with the same titles needs no setup. The preview also lists every row it skips and why, such as debits and closing balances.

**Books that cannot be edited** ([ledger.ts](src/server/ledger.ts)). Every match is posted as double entry. A constraint trigger rejects an unbalanced journal at commit, and the application's database role has no permission to update or delete one. Corrections are reversing entries.

**Separation between shops** ([schema.sql](src/server/schema.sql)). Each browser gets its own books. Every transaction runs under a role restricted by row-level security, so a query that forgets its filter still cannot read another shop's rows.

## Run it

Node.js 24 or newer. Without `DATABASE_URL` it uses an embedded PostgreSQL (PGlite) stored in `.data`.

```sh
npm install
npm run dev
```

Open http://localhost:4100. For a PostgreSQL 16+ server, set `DATABASE_URL` and run `node src/server/migrate.ts` first.

[GOR Cemara](https://github.com/Nbilfr/gor-cemara), a court booking and till app, exports its QRIS sales with column titles that Selisih recognises.

## Tests

```sh
npm test
```

The tests read bank statements in four layouts and expect the same rows from each: separate debit and credit columns, CR/DB inside the amount, CR/DB in its own column, and minus signs. They plant known errors in generated files and check that each one is found, that importing a file twice adds nothing, and that debits equal credits after every operation. GitHub Actions runs them on PGlite and on PostgreSQL 17.

## Limits

- The bank layouts in the tests are written by hand. No real export from a bank or QRIS provider has been tried yet.
- CSV only. Excel and PDF files must be converted first. Dates are read as day/month.
- Refunds are not supported.
- There are no accounts. Whoever holds the browser cookie can open the books, which are deleted 30 days after the last change.
- MDR rates come from a [summary by Mekari Jurnal](https://www.jurnal.id/id/blog/blog-mdr-qris/) of Bank Indonesia press release No. 28/159/DKom. Check them with your provider before making a claim.

## Monitoring

The public site sends one trace per request to [Telusur](https://telusur-ivory.vercel.app), where anyone can see it: method, route pattern, status, duration, and query names such as `SELECT sale`. File contents, workspace ids, and IP addresses are not included ([telemetry.ts](src/server/telemetry.ts)). A copy you host yourself sends nothing.
