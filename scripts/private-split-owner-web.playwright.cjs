module.exports = {
  testDir: "../tests/e2e", testMatch: "private-split-owner-web-integration.spec.ts", workers: 1,
  use: { baseURL: "https://127.0.0.1:54391", browserName: "chromium", ignoreHTTPSErrors: true,
    viewport: { width: 1360, height: 920 }, serviceWorkers: "block", screenshot: "off", video: "off", trace: "off" },
};
