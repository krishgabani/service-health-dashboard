// Loading, cleaning and summarising the usage data. No HTTP in here, so it is easy to test.

const DAY_MS = 86_400_000;

// A service is "getting worse" when the selected period, compared with the period
// just before it, crosses both the ratio and (where given) the absolute step.
// The absolute step stops tiny numbers (0.1% -> 0.2% errors) from raising alarms.
const RULES = [
  { metric: 'errorRate', label: 'Error rate', ratio: 1.5, step: 0.002 },
  { metric: 'p95', label: 'Response time (p95)', ratio: 1.25, step: 50 },
  { metric: 'costPerDay', label: 'Cost per day', ratio: 1.25, step: 10 },
];

const addDays = (date, n) =>
  new Date(Date.parse(date) + n * DAY_MS).toISOString().slice(0, 10);

const daysBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;

const isCount = (v) => Number.isInteger(v) && v >= 0;

export function cleanRows(raw) {
  const issues = [];
  const byKey = new Map();
  const note = (row, problem, action) =>
    issues.push({ date: row.date, service: row.service, problem, action });

  // Correctly spelled rows go first, so they win any clash with a misspelled one.
  const canonical = (r) => r.service === String(r.service).trim().toLowerCase();
  const ordered = [...raw].sort((a, b) => canonical(b) - canonical(a));

  for (const source of ordered) {
    const row = { ...source, service: String(source.service).trim().toLowerCase() };

    if (!isCount(row.requests) || !isCount(row.errors) || row.errors > row.requests) {
      note(source, 'Impossible request or error count', 'Row excluded');
      continue;
    }

    const key = `${row.date}|${row.service}`;
    const kept = byKey.get(key);
    if (kept) {
      const same = ['region', 'requests', 'errors', 'p95_ms', 'cost_usd'].every(
        (f) => kept[f] === source[f],
      );
      if (same) note(source, 'Exact duplicate row', 'Counted once');
      else note(source, 'Second, different row for the same service and day', 'Row excluded');
      continue;
    }

    if (source.service !== row.service) {
      note(source, 'Service name spelled differently', `Read as ${row.service}`);
    }
    // Bad single values become null: the rest of the row is still usable.
    if (typeof row.cost_usd !== 'number' || row.cost_usd < 0) {
      note(source, `Invalid cost (${row.cost_usd})`, 'Cost ignored for that day');
      row.cost_usd = null;
    }
    if (typeof row.p95_ms !== 'number' || row.p95_ms < 0) {
      note(source, 'Missing p95 latency', 'Latency ignored for that day');
      row.p95_ms = null;
    }
    byKey.set(key, row);
  }

  const rows = [...byKey.values()].sort(
    (a, b) => a.date.localeCompare(b.date) || a.service.localeCompare(b.service),
  );

  const services = [...new Set(rows.map((r) => r.service))];
  const first = rows[0]?.date;
  const last = rows.at(-1)?.date;
  for (let date = first; date && date <= last; date = addDays(date, 1)) {
    for (const service of services) {
      if (!byKey.has(`${date}|${service}`)) {
        note({ date, service }, 'No data for this day', 'Left as a gap, not counted as zero');
      }
    }
  }

  issues.sort((a, b) => a.date.localeCompare(b.date));
  return { rows, issues };
}

const sum = (values) => values.reduce((a, b) => a + b, 0);

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const present = (rows, field) => rows.map((r) => r[field]).filter((v) => v !== null);

function errorRate(rows) {
  const requests = sum(rows.map((r) => r.requests));
  return requests ? sum(rows.map((r) => r.errors)) / requests : null;
}

// Average per reporting day for each service, then added up, so that a missing day
// does not look like a saving.
function costPerDay(rows) {
  const perService = Object.values(Object.groupBy(rows, (r) => r.service))
    .map((group) => present(group, 'cost_usd'))
    .filter((costs) => costs.length)
    .map((costs) => sum(costs) / costs.length);
  return perService.length ? sum(perService) : null;
}

function serviceStats(rows) {
  return {
    errorRate: errorRate(rows),
    // Percentiles cannot be averaged properly; the median of daily p95s is the "typical day".
    p95: median(present(rows, 'p95_ms')),
    costPerDay: costPerDay(rows),
  };
}

function findAlerts(service, current, previous) {
  return RULES.flatMap(({ metric, label, ratio, step }) => {
    const now = current[metric];
    const before = previous[metric];
    if (now === null || before === null) return [];
    if (now < before * ratio || now - before < step) return [];
    return [{ service, metric, label, before, now, times: before ? now / before : null }];
  });
}

export function summarise({ rows, issues }, { service, from, to } = {}) {
  const dataFrom = rows[0].date;
  const dataTo = rows.at(-1).date;
  const end = to || dataTo;
  const weekBefore = addDays(end, -6);
  const start = from || (weekBefore < dataFrom ? dataFrom : weekBefore);

  const length = daysBetween(start, end);
  // Step back whole weeks so weekdays line up: a Monday is compared with a Monday,
  // not with a quiet Sunday.
  const previousFrom = addDays(start, -Math.ceil(length / 7) * 7);
  // Only compare like with like: the whole earlier period has to exist in the data.
  const comparable = previousFrom >= dataFrom;
  const previousTo = addDays(previousFrom, length - 1);

  const inRange = (a, b) => rows.filter((r) => r.date >= a && r.date <= b);
  const scope = (list) => (service ? list.filter((r) => r.service === service) : list);
  const current = inRange(start, end);
  const previous = comparable ? inRange(previousFrom, previousTo) : [];

  const allServices = [...new Set(rows.map((r) => r.service))].sort();
  const table = (service ? [service] : allServices).map((name) => {
    const now = serviceStats(current.filter((r) => r.service === name));
    const before = serviceStats(previous.filter((r) => r.service === name));
    return {
      service: name,
      ...now,
      previous: comparable ? before : null,
      alerts: findAlerts(name, now, before),
    };
  });

  const worstChange = (s) => Math.max(0, ...s.alerts.map((a) => a.times ?? 0));
  table.sort((a, b) => worstChange(b) - worstChange(a) || (b.errorRate ?? 0) - (a.errorRate ?? 0));

  const slowest = table
    .filter((s) => s.p95 !== null)
    .sort((a, b) => b.p95 - a.p95)[0];
  const scopedNow = scope(current);
  const scopedBefore = scope(previous);

  // Cost is a sum over services, so both periods must cover the same ones.
  const withCost = (list) => new Set(list.filter((r) => r.cost_usd !== null).map((r) => r.service));
  const costNow = withCost(current);
  const costBefore = comparable ? withCost(previous) : costNow;
  const excluded = (service ? [service] : allServices).filter(
    (name) => !costNow.has(name) || !costBefore.has(name),
  );
  const sameServices = (list) => list.filter((r) => !excluded.includes(r.service));

  // Daily series covers the whole data set, so the selected period is seen in context.
  const series = [];
  for (let date = dataFrom; date <= dataTo; date = addDays(date, 1)) {
    const day = scope(inRange(date, date));
    const costs = present(day, 'cost_usd');
    const expected = service ? 1 : allServices.length;
    series.push({
      date,
      errorRate: errorRate(day),
      p95: service ? (day[0]?.p95_ms ?? null) : null,
      // A total with a service missing would read as a dip, so show a gap instead.
      cost: costs.length === expected ? sum(costs) : null,
    });
  }

  return {
    services: allServices,
    data: { from: dataFrom, to: dataTo },
    range: { from: start, to: end, days: length },
    previousRange: comparable ? { from: previousFrom, to: previousTo } : null,
    tiles: {
      errorRate: { now: errorRate(scopedNow), before: errorRate(scopedBefore) },
      costPerDay: {
        now: costPerDay(sameServices(scopedNow)),
        before: costPerDay(sameServices(scopedBefore)),
        excluded,
      },
      p95: slowest
        ? { service: slowest.service, now: slowest.p95, before: slowest.previous?.p95 ?? null }
        : null,
    },
    alerts: table.flatMap((s) => s.alerts),
    table,
    series,
    issues: service ? issues.filter((i) => i.service.toLowerCase() === service) : issues,
  };
}
