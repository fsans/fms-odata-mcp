# AGENTS.md

When starting always read first the CLAUDE.md file

## Never commit customer-specific names or credentials

- **Customer-specific connection names, hostnames, usernames, or deployment
  details from handoff documents must NEVER appear anywhere in this repo** —
  not in source, tests, fixtures, docs, or commit messages. They are private
  customer cases. Use fully generic fixture names in tests (e.g. `conn-a`,
  `conn-b`, `fms-a.example.com`, `user_a`) and generic wording in commit
  messages. Handoff/notes files describing customer setups stay untracked
  and are never staged or committed.

## Never forget — known FileMaker OData limitations

- **The `id` field must be double-quoted**: FileMaker's OData parser rejects an
  unquoted `id` in query expressions (`id eq 3`, `$select=id`) with error -1002,
  but accepts `"id" eq 3`. The client quotes it automatically (`quoteIdField` in
  `src/odata-client.ts`), so callers can write `id`. Any new request that sends a
  filter, select, orderby, expand or apply expression must pass it through that
  function. See "Known FileMaker OData limitations" in CLAUDE.md.
