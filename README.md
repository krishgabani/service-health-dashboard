# Service health dashboard

The page an operations lead opens first: what is getting worse, then the numbers behind it.

## Run it

Needs Node 21 or newer. There are no dependencies to install.

```
npm start
```

Open http://localhost:3000. Run the tests with `npm test`.

## What the page shows

By default, the last 7 days against the 7 days before. Weekend traffic is much lower, so any
selected range is compared with the same weekdays in earlier weeks.

- **Needs attention:** services whose error rate, latency or cost has clearly risen.
- **Error rate:** total errors over total requests.
- **p95 latency:** the median of the daily p95 values. With all services selected, the slowest one.
- **Cost per day:** each service's average daily cost, added up. A service with no cost data
  in either period is left out of both, and the page says so.

A service is flagged when, against the previous period:

| Metric | Rises by at least |
| --- | --- |
| Error rate | 1.5x and 0.2 percentage points |
| p95 latency | 1.25x and 50 ms |
| Daily cost | 1.25x and $10 |

These thresholds are judgement calls, not derived from the data.

In this data set, `search` is the one flagged in the latest week.

## Rough edges in the data

| What | What I did |
| --- | --- |
| `payments-api` on 10-12 appears twice, identically | Counted once |
| A `Payments-API` row on 10-19, alongside the normal `payments-api` row | Excluded (see below) |
| `web-gateway` has no row for 10-19 | Left as a gap, not zero |
| `search` cost is -130.28 on 10-09 | Ignored that cost, kept the rest of the row |
| p95 is null twice | Ignored for latency, kept the rest of the row |

The `Payments-API` row looks like a capitalisation typo, but its traffic (588k requests), latency
(46 ms) and cost look like `web-gateway`, which is missing that day. It is probably a mislabelled
`web-gateway` row. I did not reassign it, because that is a guess; it should be checked at the
source. Lowercasing and adding it to payments would have inflated that day about sevenfold.

The page lists these at the bottom, under "Problems found in the source data".

## API

- `GET /api/summary?service=&from=&to=` returns everything the page shows. All parameters are optional.
- `GET /api/usage` returns the cleaned rows and the list of issues.

## Layout

- `data.js`: cleaning, metrics and alert rules
- `server.js`: the API and static files
- `public/`: the page, in plain HTML, CSS and JavaScript
- `test/`: tests for the data handling

## One thing I would change

Judge "getting worse" against each service's own normal variation, using the same weekdays
over several weeks, instead of fixed multipliers on one previous period. As it is, a slow
climb can stay under the thresholds every week, and after a few bad weeks the bad level
becomes the baseline and the alert goes quiet.
