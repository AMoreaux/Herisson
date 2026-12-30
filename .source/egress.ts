// Source takes these per-job allowlists from the base branch of a pull request.
const rust = ['static.rust-lang.org', 'index.crates.io', 'static.crates.io']
const npm = ['registry.npmjs.org']
const postgres = ['deb.debian.org', 'security.debian.org']
const browsers = ['cdn.playwright.dev', 'playwright.download.prss.microsoft.com', 'storage.googleapis.com']
const terrain = [...rust, 'copernicus-dem-30m.s3.eu-central-1.amazonaws.com', 'servicios.idee.es']

export const egress = {
  tests: [...rust, ...npm],
  browsers: [...rust, ...npm, ...browsers, ...postgres],
  benchmarks: rust,
  competition: [...rust, ...npm],
  terrain,
  camps: [...terrain, ...postgres],
  adventure: [...terrain, ...postgres, ...npm],
  site: [
    ...terrain, ...npm, ...browsers,
    'github.com', 'release-assets.githubusercontent.com', 'd32bwtbv445ml9.cloudfront.net',
  ],
}
