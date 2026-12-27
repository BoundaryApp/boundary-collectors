# @boundarylabs/finance-to-beancount

Writes a [Beancount](https://beancount.github.io/) ledger from the shared finance tables (`@boundarylabs/finance-tables`), for any source that fills them. It has no manifest: it is a writer, not a source.

```bash
npm install @boundarylabs/finance-to-beancount
```

```bash
env FINANCE_BEANCOUNT_DIR="$HOME/ledger" npx finance-to-beancount export finance.db
```

`FINANCE_BEANCOUNT_DIR` is required and has no default. A path starting with `~` is refused, because zsh and fish pass it on unexpanded after `env`. The database is opened read-only.

## Output

```
<dir>/
  main.beancount        options and includes
  accounts.beancount    open and close directives
  YYYY.beancount        transactions, one file per year
  balances.beancount    balance assertions from the latest fin_balances
  manual.beancount      created empty once, included, never overwritten
  names.json            (source, kind, source_id) -> ledger account name
```

The same database always produces byte-identical files.

Each finance account and category gets a ledger account name the first time it is exported, stored in `names.json`. It keeps that name when renamed at the source; edit `names.json` and export again to rename it in the ledger. Accounts are `Assets:<Institution>:<Name>` or `Liabilities:<Institution>:<Name>`; categories are `Expenses:<Group>:<Name>` or `Income:<Group>:<Name>`; uncategorized rows post to `Expenses:Uncategorized`. Each component keeps ASCII letters, digits and hyphens and starts with a capital (`X` is prefixed to a leading digit); a name that would repeat one already given gets `-2`, `-3`.

Every `open` carries `name`, `source` and `source-id` metadata. Transactions are flagged `*` when cleared and `!` otherwise, with the payee, notes as narration, tags, and `source`, `source-id`, `original-payee` and (for rows in another currency) `base-amount` metadata. A split is one transaction with a category posting per child. Members of a group share the link `^<source>-group-<id>`. Pending and removed rows are left out. Balance assertions are dated the day after the sync that recorded them.

## Checking

The export renders into a temp folder next to `<dir>`, copies across every entry it does not generate (`manual.beancount`, a `.git` folder, notes), and swaps it in at the end. Only `main`, `accounts`, `balances` and `YYYY.beancount` files and `names.json` are rewritten. When `bean-check` is on the PATH it runs first: failed balance assertions are printed as warnings (imported history rarely starts from a zero balance), and any other error keeps the previous ledger and exits 1. Without `bean-check` it says so and swaps.
