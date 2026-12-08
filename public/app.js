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
  return load();
}

// From a warning, go straight to the evidence, otherwise the click seems to do little.
async function showTrend(name) {
  await selectService(name);
  $('trend').scrollIntoView({ behavior: 'smooth' });
}

function renderAttention({ alerts, previousRange, range }, service) {
  const box = $('attention');
  if (!previousRange) {
    box.className = 'banner';
    box.replaceChildren(
      el('h2', 'Trend check is off for these dates'),
      el('p', 'There is not enough earlier data to compare with. Choose a shorter or later range.'),
    );
    return;
  }
  if (!alerts.length) {
    box.className = 'banner ok';
    box.replaceChildren(
      el('h2', service ? `${service} is not getting noticeably worse` : 'No service is getting noticeably worse'),
    );
    return;
  }
  const found = Object.entries(Object.groupBy(alerts, (a) => a.service));
  box.className = 'banner bad';
  box.replaceChildren(
    el('h2', found.length === 1 ? `${found[0][0]} needs attention` : `${found.length} services need attention`),
    ...found.map(([name, list]) => {
      const row = el('div', undefined, 'finding');
      const facts = el('ul');
      for (const a of list) {
        const times = a.times ? `, ${a.times.toFixed(1)}× higher` : '';
        facts.append(el('li', `${a.label}: ${show(a.metric, a.before)} → ${show(a.metric, a.now)}${times}`));
      }
      const button = el('button', `See ${name} day by day ↓`);
      button.onclick = () => showTrend(name);
      if (found.length > 1) row.append(el('strong', name));
      row.append(facts, button);
      return row;
    }),
    el('p', `Before → after: ${span(previousRange)} against ${span(range)}.`, 'muted'),
  );
}

function renderTiles({ tiles }, service) {
  const tile = (title, meaning, metric, values) => {
    const node = el('article');
    node.append(el('h3', title), el('p', values ? show(metric, values.now) : 'no data', 'value'));
    if (values && values.before !== null) {
      const line = el('p');
      line.append(change(values.now, values.before), el('span', ` was ${show(metric, values.before)}`, 'muted'));
      node.append(line);
    }
    node.append(el('p', meaning, 'muted'));
    if (values?.excluded?.length) {
      node.append(el('p', `Excludes ${values.excluded.join(', ')} (no cost data)`, 'muted'));
    }
    return node;
  };
  const latency = service || !tiles.p95 ? 'Response time (p95)' : `Slowest response: ${tiles.p95.service}`;
  $('tiles').replaceChildren(
    tile('Error rate', 'Share of requests that failed', 'errorRate', tiles.errorRate),
    tile(latency, '95% of requests were faster than this', 'p95', tiles.p95),
    tile('Cost per day', 'Average daily spend', 'costPerDay', tiles.costPerDay),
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

const svgEl = (tag, attrs, content) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  return node;
};

// Round steps (0, 0.2%, 0.4%...) are far quicker to read than fractions of the peak.
function ticks(max) {
  const raw = max / 4;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= raw) * power;
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) => i * step);
}

function chart(title, metric, field, { series, range, previousRange }) {
  // Narrow screens get a narrower drawing, so the text does not shrink away.
  const width = Math.min(480, window.innerWidth - 66);
  const height = 170;
  const left = 56;
  const top = 8;
  const bottom = 146;
  const values = series.map((d) => d[field]);
  const scale = ticks(Math.max(...values.filter((v) => v !== null), 0) || 1);
  const last = series.length - 1;
  const x = (i) => left + (i / Math.max(last, 1)) * (width - left - 12);
  const y = (v) => bottom - (v / scale.at(-1)) * (bottom - top);
  const index = (date) => series.findIndex((d) => d.date === date);

  const svg = svgEl('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': `${title}, day by day` });

  const band = (period, className) => {
    const from = Math.max(x(index(period.from) - 0.5), left);
    const to = Math.min(x(index(period.to) + 0.5), width - 12);
    svg.append(svgEl('rect', { x: from, y: top, width: to - from, height: bottom - top, class: className }));
  };
  if (previousRange) band(previousRange, 'band before');
  band(range, 'band');

  for (const value of scale) {
    svg.append(
      svgEl('line', { x1: left, x2: width - 12, y1: y(value), y2: y(value), class: 'grid' }),
      svgEl('text', { x: left - 6, y: y(value) + 4, class: 'axis end' }, format[metric](value)),
    );
  }
  // One mark per week, on Mondays, which also makes the weekend dips easy to recognise.
  series.forEach((d, i) => {
    if (new Date(d.date).getUTCDay() !== 1) return;
    svg.append(
      svgEl('line', { x1: x(i), x2: x(i), y1: top, y2: bottom + 4, class: 'grid' }),
      svgEl('text', { x: x(i), y: bottom + 18, class: 'axis middle' }, day(d.date)),
    );
  });

  // "M" starts a new stroke after a gap, so missing days are not drawn over.
  const path = values
    .map((v, i) => (v === null ? '' : `${values[i - 1] == null ? 'M' : 'L'}${x(i)} ${y(v)}`))
    .join(' ');
  svg.append(svgEl('path', { d: path, class: 'line' }));

  const cursor = svgEl('line', { y1: top, y2: bottom, class: 'cursor' });
  const dot = svgEl('circle', { r: 4, class: 'dot' });
  svg.append(cursor, dot);

  const readout = el('span', undefined, 'readout');
  // Shows one day's value: the last selected day until the reader points elsewhere.
  const point = (i) => {
    const value = values[i];
    readout.textContent = `${day(series[i].date)}: ${show(metric, value)}`;
    cursor.setAttribute('x1', x(i));
    cursor.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', value === null ? bottom : y(value));
    dot.style.display = value === null ? 'none' : '';
  };
  const rest = () => point(index(range.to));
  const follow = (event) => {
    const box = svg.getBoundingClientRect();
    const drawn = ((event.clientX - box.left) / box.width) * width;
    point(Math.min(last, Math.max(0, Math.round(((drawn - left) / (width - left - 12)) * last))));
  };
  svg.addEventListener('pointermove', follow);
  svg.addEventListener('pointerdown', follow);
  svg.addEventListener('pointerleave', rest);
  rest();

  const caption = el('figcaption');
  caption.append(el('span', title), readout);
  const figure = el('figure');
  figure.append(caption, svg);
  return figure;
}

function renderCharts(data, service) {
  const charts = [chart('Error rate', 'errorRate', 'errorRate', data)];
  // A p95 across different services means nothing, so it needs one service.
  if (service) charts.push(chart('Response time (p95)', 'p95', 'p95', data));
  charts.push(chart('Cost per day', 'costPerDay', 'cost', data));
  $('charts').replaceChildren(...charts);
  $('trendTitle').textContent = `Day by day: ${service || 'all services'}`;
  $('all').hidden = !service;

  const key = (className, text) => {
    const item = el('span');
    item.append(el('i', undefined, className), text);
    return item;
  };
  $('legend').replaceChildren(
    key('selected', `Selected: ${span(data.range)}`),
    ...(data.previousRange ? [key('before', `Compared with: ${span(data.previousRange)}`)] : []),
    el('span', 'Dates mark Mondays. Gaps are missing data. Point or tap for a day.'),
  );
}

function renderIssues({ issues }) {
  $('issuesTitle').textContent = `Problems found in the source data and how they were handled (${issues.length})`;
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
