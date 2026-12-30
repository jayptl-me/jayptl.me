// Reuse thresholds and busiest pages; retain the former desktop coverage.
const config = require('./lighthouserc.json');
const collect = config.ci.collect;
// Spelled out as well, so an ignored preset cannot quietly measure a phone.
collect.settings = {
  ...collect.settings,
  preset: 'desktop',
  formFactor: 'desktop',
  screenEmulation: { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false }
};
collect.url = [...new Set([
  ...collect.url,
  'http://localhost/404.html',
  'http://localhost/500.html',
  'http://localhost/ai/index.html',
  'http://localhost/book/index.html'
])];
module.exports = config;
