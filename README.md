# Acme Bank

A demo online banking app for a made-up customer. It runs entirely in the
browser with sample data. No real money, accounts or people are involved.

What it does today:

- **Overview**: cash across checking and savings, 90 days of cash history,
  accounts, recent activity, this month's spending by category, and what is
  scheduled.
- **Activity**: every transaction, per account or all together, with search
  (by name, category or an exact amount), a category filter, date ranges, a
  running balance, pending charges, and a detail view.
- **Move money**: transfers between your accounts and card payments, today or
  scheduled up to a year ahead, with a review step and a confirmation number.
- **Pay a bill**: pay a payee from checking, today or on a date; add payees;
  see and cancel scheduled payments.
- **Home loans**: apply for a fixed-rate mortgage (15, 20 or 30 years) and get
  an instant decision with rate, monthly payment, LTV and DTI; accept the
  offer; then see the balance, payoff date, a chart of interest vs principal
  each year (crossover marked, yearly table), an extra-payment what-if,
  payment history, and pay or schedule payments from checking. The sample
  customer has a 2023 mortgage in place of rent.

Changes are saved in the browser (localStorage). "Reset the demo" in the
footer restores the sample data. Data saved by an older version of the sample
is replaced automatically.

## Run it

Requires Node 20 or later. There are no dependencies to install.

```sh
npm start            # http://127.0.0.1:8080
npm test             # unit tests and browser tests
npm run test:unit    # just the unit tests (fast)
npm run build        # dist/acme-bank.html, one self-contained file
```

The browser tests use Playwright with Chromium (`require('playwright')`).

## How the code is laid out

| File | What it holds |
|---|---|
| `src/money.js` | Parsing and formatting amounts. Money is always whole cents. |
| `src/dates.js` | Calendar days as local `YYYY-MM-DD` strings. |
| `src/ledger.js` | The bank's rules: balances, transfers, bill pay, scheduling, payees. Pure functions. |
| `src/insights.js` | Read-only views: spending, cash history, activity with running balances, search, loan schedules and summaries. |
| `state.loans` | Home loans (mortgages), kept apart from `state.accounts` so they are never cash. Rules in `ledger.js` (`applyForLoan`, `payLoan`, …); one interest rule, `loanInterestCents`. |
| `src/sample.js` | The sample customer, built relative to today. |
| `src/views.js` | HTML for each screen. |
| `src/app.js` | Routing, forms and saving. |
| `src/chart.js` | The cash chart. |
| `tests/unit/` | `node --test` tests for the rules. |
| `tests/ui/` | Browser tests that use the app as a person would. |

## Rules the code keeps

- Amounts are integers in cents. Never do arithmetic on dollar floats.
- "Today" is the viewer's local date (`localDay()`), never `toISOString()`.
- `ledger.js` and `insights.js` never touch the page; every rule there has a
  unit test.
- Anything a person typed is escaped (`esc()`) before it goes into HTML.
- Top-level names are unique across `src/`, because the single-file build
  joins the modules together.
