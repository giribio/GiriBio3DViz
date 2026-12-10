import { defineConfig, devices } from '@playwright/test';

/**
 * Compatibility matrix: the same scenarios run against different rendering
 * environments. Local default = Edge (hardware GPU) + Edge forced to the
 * SwiftShader software rasteriser. Set COMPAT_ALL=1 (after
 * `npx playwright install firefox webkit`) to add Firefox and WebKit, and
 * COMPAT_MOBILE=1 to add touch/phone emulation.
 */
const all = !!process.env.COMPAT_ALL;
const mobile = !!process.env.COMPAT_MOBILE;

// The scripting-bridge tests frame the viewer from a page served by Playwright itself; Edge's local-network-access check
// would block that frame, so it is switched off for the test browsers only.
// A fake camera (a moving test pattern) with its permission prompt auto-accepted, for the hand-gesture tests.
const FAKE_CAMERA = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const NO_LNA = ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,PrivateNetworkAccessSendPreflights,PrivateNetworkAccessForNavigations,LocalNetworkAccessChecksWarn'];

const projects = [
  { name: 'edge-gpu', use: { ...devices['Desktop Edge'], channel: 'msedge', launchOptions: { args: [...NO_LNA, ...FAKE_CAMERA] } } },
  {
    name: 'edge-software',
    use: {
      ...devices['Desktop Edge'],
      channel: 'msedge',
      launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...NO_LNA, ...FAKE_CAMERA] },
    },
  },
  ...(all
    ? [
        { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
        { name: 'webkit', use: { ...devices['Desktop Safari'] } },
      ]
    : []),
  ...(mobile
    ? [{ name: 'phone-chromium', use: { ...devices['Pixel 7'], channel: 'msedge' } }]
    : []),
];

export default defineConfig({
  testDir: 'tests/compat',
  timeout: 120_000,
  expect: { timeout: 60_000 },
  workers: 1, // GPU-bound; parallel runs would distort frame-time tests
  retries: 0,
  reporter: [['list'], ['./tests/compat/matrix-reporter.ts']],
  // Every sidebar block starts open so the scenarios can reach any control; tests/compat/blocks.spec.ts clears this to test the real defaults.
  use: {
    baseURL: 'http://localhost:4173', trace: 'retain-on-failure',
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:4173', localStorage: [{ name: 'vizu.blocks', value: JSON.stringify({ all: true }) }] }] },
  },
  projects,
  webServer: {
    command: 'npm run build && npm run preview -w @vizu/web',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
