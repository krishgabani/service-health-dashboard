const $ = (id) => document.getElementById(id);

const format = {
  errorRate: (v) => `${(v * 100).toFixed(2)}%`,
  p95: (v) => `${Math.round(v).toLocaleString('en-US')} ms`,
  costPerDay: (v) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
};
const show = (metric, v) => (v === null ? 'no data' : format[metric](v));

const day = (date) =>
  new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const span = ({ from, to }) => (from === to ? day(from) : `${day(from)} – ${day(to)}`);

// Text is always set with textContent, so values from the data are never parsed as HTML.
function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Colour is kept for changes that matter, so small wobbles do not look like alarms.
function change(now, before, matters = (pct) => Math.abs(pct) >= 10) {
  if (now === null || before === null || !before) return el('span', 'no comparison', 'muted');
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return el('span', 'no change', 'muted');
  // For all three metrics, up is worse.
  const tone = !matters(pct) ? 'muted' : pct > 0 ? 'worse' : 'better';
  return el('span', `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%`, tone);
}

function selectService(name) {
  $('service').value = name;
  load();
}

function renderAttention({ alerts, previousRange }, service) {
  const box = $('attention');
  if (!previousRange) {
    box.className = 'banner neutral';
    box.replaceChildren(
      el('strong', 'Trend check is off for this period.'),
      el('p', 'There is not enough earlier data to compare with. Choose a shorter or later range.'),
    );
    return;
  }
  if (!alerts.length) {
    box.className = 'banner ok';
    box.replaceChildren(el('strong', `${service || 'Nothing'} is ${service ? 'not ' : ''}getting noticeably worse.`));
    return;
  }
  const byService = Object.groupBy(alerts, (a) => a.service);
  const list = el('ul');
  for (const [service, found] of Object.entries(byService)) {
    const button = el('button', service, 'link');
    button.onclick = () => selectService(service);
    const detail = found
      .map((a) => `${a.label.toLowerCase()} ${show(a.metric, a.before)} → ${show(a.metric, a.now)}`)
      .join(', ');
    const item = el('li');
    item.append(button, `: ${detail}`);
    list.append(item);
  }
  const count = Object.keys(byService).length;
  box.className = 'banner bad';
  box.replaceChildren(
    el('strong', `${count} service${count > 1 ? 's' : ''} getting worse. Look here first.`),
    list,
    el('p', 'Shown as previous period → selected period. Click a name for its daily trend.', 'muted'),
  );
}

function renderTiles({ tiles }, service) {
  const tile = (title, metric, values) => {
    const node = el('article');
    node.append(
      el('h3', title),
      el('p', values ? show(metric, values.now) : 'no data', 'value'),
    );
    if (values) {
      node.append(change(values.now, values.before));
      if (values.before !== null) node.append(el('span', ' vs previous period', 'muted'));
    }
    if (values?.excluded?.length) {
      node.append(el('p', `Excludes ${values.excluded.join(', ')} (no cost data)`, 'muted'));
    }
    return node;
  };
  const slowest = service || !tiles.p95 ? 'Typical p95 latency' : `Slowest p95: ${tiles.p95.service}`;
  $('tiles').replaceChildren(
    tile('Error rate', 'errorRate', tiles.errorRate),
    tile(slowest, 'p95', tiles.p95),
    tile('Cost per day', 'costPerDay', tiles.costPerDay),
  );
}

function renderTable({ table }) {
  $('rows').replaceChildren(
    ...table.map((s) => {
      const row = el('tr');
      row.dataset.service = s.service;
      if (s.alerts.length) row.className = 'flagged';
      const name = el('button', s.service, 'link');
      name.onclick = () => selectService(s.service);
      const first = el('td');
      first.append(name);
      row.append(first);
      for (const metric of ['errorRate', 'p95', 'costPerDay']) {
        const cell = el('td', `${show(metric, s[metric])} `);
        const flagged = s.alerts.some((alert) => alert.metric === metric);
        cell.append(change(s[metric], s.previous?.[metric] ?? null, () => flagged));
        row.append(cell);
      }
      const status = el('td');
      if (s.errorRate === null) status.append(el('span', 'no data', 'muted'));
      else if (!s.previous) status.append(el('span', 'not compared', 'muted'));
      else if (s.alerts.length) status.append(el('span', 'Getting worse', 'tag bad'));
      else status.append(el('span', 'Steady', 'tag ok'));
      row.append(status);
      return row;
    }),
  );
  applySearch();
}

function applySearch() {
  const term = $('search').value.trim().toLowerCase();
  const rows = [...$('rows').children];
  for (const row of rows) row.hidden = !row.dataset.service.includes(term);
  $('noMatch').hidden = rows.some((row) => !row.hidden);
}

function chart(title, metric, field, { series, range }) {
  const width = 320;
  const height = 100;
  const gutter = 48; // room for the value labels
  const values = series.map((d) => d[field]);
  const max = Math.max(...values.filter((v) => v !== null), 0) || 1;
  const x = (i) => gutter + (i / Math.max(series.length - 1, 1)) * (width - gutter);
  const y = (v) => height - (v / max) * (height - 6);

  const svgEl = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height + 16}`, role: 'img', 'aria-label': title });

  const from = series.findIndex((d) => d.date === range.from);
  const to = series.findIndex((d) => d.date === range.to);
  // Half a day either side, so a single-day selection is still visible.
  const left = Math.max(x(from - 0.5), gutter);
  const right = Math.min(x(to + 0.5), width);
  svg.append(svgEl('rect', { x: left, y: 0, width: right - left, height, class: 'band' }));

  const text = (content, attrs) => {
    const node = svgEl('text', attrs);
    node.textContent = content;
    return node;
  };
  for (const value of [0, max / 2, max]) {
    svg.append(
      svgEl('line', { x1: gutter, x2: width, y1: y(value), y2: y(value), class: 'grid' }),
      text(format[metric](value), { x: gutter - 5, y: y(value) + 3, class: 'axis end' }),
    );
  }
  svg.append(
    text(day(series[0].date), { x: gutter, y: height + 13, class: 'axis' }),
    text(day(series.at(-1).date), { x: width, y: height + 13, class: 'axis end' }),
  );

  // "M" starts a new stroke after a gap, so missing days are not drawn over.
  const path = values
    .map((v, i) => (v === null ? '' : `${values[i - 1] == null ? 'M' : 'L'}${x(i)} ${y(v)}`))
    .join(' ');
  svg.append(svgEl('path', { d: path, class: 'line' }));

  values.forEach((v, i) => {
    if (v === null) return;
    const dot = svgEl('circle', { cx: x(i), cy: y(v), r: 5, class: 'dot' });
    const label = svgEl('title', {});
    label.textContent = `${day(series[i].date)}: ${format[metric](v)}`;
    dot.append(label);
    svg.append(dot);
  });

  const figure = el('figure');
  figure.append(el('figcaption', title), svg);
  return figure;
}

function renderCharts(data, service) {
  const charts = [chart('Error rate', 'errorRate', 'errorRate', data)];
  // A p95 across different services means nothing, so it needs one service.
  if (service) charts.push(chart('p95 latency', 'p95', 'p95', data));
  charts.push(chart('Daily cost', 'costPerDay', 'cost', data));
  $('charts').replaceChildren(...charts);
  $('trendTitle').textContent = `Daily trend: ${service || 'all services'}`;
  $('all').hidden = !service;
}

function renderIssues({ issues }) {
  $('issuesTitle').textContent = `Data quality notes (${issues.length})`;
  $('issues').replaceChildren(
    ...issues.map((i) => el('li', `${day(i.date)}, ${i.service}: ${i.problem}. ${i.action}.`)),
  );
}

let latest = 0;

async function load() {
  const request = ++latest;
  const service = $('service').value;
  const params = new URLSearchParams();
  for (const id of ['service', 'from', 'to']) if ($(id).value) params.set(id, $(id).value);

  try {
    const response = await fetch(`/api/summary?${params}`);
    const data = await response.json();
    if (request !== latest) return; // a newer filter change has already been sent
    if (!response.ok) throw new Error(data.error);

    if ($('service').options.length === 1) {
      $('service').append(...data.services.map((s) => new Option(s, s)));
    }
    for (const id of ['from', 'to']) {
      $(id).min = data.data.from;
      $(id).max = data.data.to;
      $(id).value = data.range[id];
    }
    const compared = data.previousRange
      ? `, compared with ${span(data.previousRange)}`
      : '';
    $('period').textContent = `Showing ${span(data.range)} ${data.range.to.slice(0, 4)}${compared}`;

    renderAttention(data, service);
    renderTiles(data, service);
    renderTable(data);
    renderCharts(data, service);
    renderIssues(data);
    $('error').hidden = true;
    $('content').hidden = false;
  } catch (error) {
    if (request !== latest) return;
    $('error').textContent = `Could not load the data. ${error.message}`;
    $('error').hidden = false;
    // Hide old numbers: they would not match the filters on screen.
    $('content').hidden = true;
  }
}

$('filters').addEventListener('change', ({ target }) => {
  // If one date is moved past the other, drop the other and let the server pick it.
  if ($('from').value && $('to').value && $('from').value > $('to').value) {
    $(target.id === 'from' ? 'to' : 'from').value = '';
  }
  load();
});
$('filters').addEventListener('submit', (e) => e.preventDefault());
// The reset event fires before the fields are cleared.
$('filters').addEventListener('reset', () => setTimeout(load));
$('search').addEventListener('input', applySearch);
$('all').addEventListener('click', () => selectService(''));
load();
