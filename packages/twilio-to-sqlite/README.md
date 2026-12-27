# @boundarylabs/twilio-to-sqlite

Reads a Twilio account's usage prices by month into the tables of [`@boundarylabs/service-cost-tables`](https://github.com/BoundaryApp/boundary-collectors/blob/main/packages/service-cost-tables/README.md).

```bash
npm install @boundarylabs/twilio-to-sqlite
```

```bash
env TWILIO_ACCOUNT_SID=… TWILIO_BILLING_KEY_SID=… TWILIO_BILLING_KEY_SECRET=… npx twilio-to-sqlite sync costs.db
```

- `TWILIO_ACCOUNT_SID`: the account, `AC` and 32 hex characters. The account here is `twilio:<sid>`.
- `TWILIO_BILLING_KEY_SID`, `TWILIO_BILLING_KEY_SECRET`: a [restricted API key](https://www.twilio.com/docs/iam/api-keys/restricted-api-keys) with `/twilio/billing/usage/read` and nothing else. They are sent only to `api.twilio.com`.

## What a sync does

It requests [`GET /2010-04-01/Accounts/{sid}/Usage/Records.json`](https://www.twilio.com/docs/usage/api/usage-record) once a month of figures, with `StartDate` and `EndDate`. The first sync reads the current month and the twelve before it. Later ones read the current month, last month through the 5th, and any of the twelve that has no figure through its last day.

Every part is `billed`, in the account's currency:

| Part | Twilio's categories |
| --- | --- |
| `numbers` | `phonenumbers` |
| `calls` | `calls` |
| `texts` | `sms`, `mms` |
| `lookups` | `lookups` |
| `registration` | `a2p-registration-fees` |
| `other` | `totalprice` minus the parts above |

`through` comes from the records' `as_of` time when that is behind the clock. If any month can't be read, the sync fails and changes nothing.

## Tables

Besides `service_costs`, `twilio_raw` keeps the usage records as Twilio returned them: each month's `totalprice` and every category with a price other than zero, with `<month>:<category>` as `remote_id`. They hold totals, not calls, messages or phone numbers.

## Checked against the docs, 2026-12-21

The path, the date parameters, the categories, paging and API key sign-in are as documented. Usage includes subaccounts, which is Twilio's default.

Not confirmed:

- Whether the restricted permission covers `Records.json` with dates. Twilio's [permission document](https://docs-resources.prod.twilio.com/documents/Twilio_Restricted_API_Keys_Permissions_-_Usage_Records_Permissions.pdf) names only the path. If it doesn't, the sync fails with "Twilio refused the key".
- How far behind the figures usually are.
- Whether `sms` and `mms` already include carrier fees, which have categories of their own (`sms-messages-carrierfees`, `mms-messages-carrierfees`). They aren't added to `texts`, so if they are separate they show in `other`. The total is right either way.
- Whether `totalprice` can be null. A null total counts as zero only when no category has a price.
- Tax isn't in these prices; Twilio bills it separately.
