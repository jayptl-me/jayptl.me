// Reuse thresholds and busiest pages; retain the former desktop coverage.
const config = require('./lighthouserc.json');
const collect = config.ci.collect;
collect.settings = { ...collect.settings, preset: 'desktop' };
collect.url = [...new Set([
  ...collect.url,
  'http://localhost/404.html',
  'http://localhost/500.html',
  'http://localhost/ai/index.html',
  'http://localhost/book/index.html'
])];
module.exports = config;
