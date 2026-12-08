import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { cleanRows, summarise } from './data.js';

const read = (path) => readFileSync(new URL(path, import.meta.url));
const dataset = cleanRows(JSON.parse(read('./service-usage.json')));
const services = new Set(dataset.rows.map((r) => r.service));

// A fixed list of files, so no request can reach anything else on disk.
const files = {
  '/': ['./public/index.html', 'text/html'],
  '/app.js': ['./public/app.js', 'text/javascript'],
  '/styles.css': ['./public/styles.css', 'text/css'],
};

const isDate = (v) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  !Number.isNaN(Date.parse(v)) &&
  new Date(v).toISOString().startsWith(v);

function validate({ service, from, to }) {
  const { date: min } = dataset.rows[0];
  const { date: max } = dataset.rows.at(-1);
  if (service && !services.has(service)) return 'Unknown service';
  for (const date of [from, to]) {
    if (date && (!isDate(date) || date < min || date > max)) {
      return `Dates must be between ${min} and ${max}`;
    }
  }
  if (from && from > (to || max)) return '"From" must not be after "To"';
  return null;
}

const server = createServer((req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { 'content-type': `${type}; charset=utf-8` });
    res.end(body);
  };
  const json = (status, body) => send(status, 'application/json', JSON.stringify(body));

  // Joined as a string: resolving "//" as a relative URL throws and would stop the server.
  const url = new URL(`http://localhost${req.url.startsWith('/') ? req.url : '/'}`);
  if (url.pathname === '/api/usage') return json(200, dataset);
  if (url.pathname === '/api/summary') {
    const query = Object.fromEntries(url.searchParams);
    const error = validate(query);
    return error ? json(400, { error }) : json(200, summarise(dataset, query));
  }
  if (Object.hasOwn(files, url.pathname)) {
    const [path, type] = files[url.pathname];
    return send(200, type, read(path));
  }
  json(404, { error: 'Not found' });
});

const port = process.env.PORT || 3000;
server.listen(port, () => console.log(`Dashboard on http://localhost:${port}`));
