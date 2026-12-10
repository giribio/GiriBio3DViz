// Electron main process. Bundled Chromium => identical WebGL2 behaviour on every OS.
const { app, BrowserWindow, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const isProd = process.argv.includes('--prod');
const DEV_URL = process.env.VIZU_DEV_URL || 'http://localhost:5173';
const WEB_DIST = path.join(__dirname, '..', 'web', 'dist');

// Chromium blocks ES modules from file://, so serve the built web app via app://.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// --- GPU policy (must be set before app ready) -----------------------------
// User overrides live in <userData>/gpu.json: { "ignoreGpuBlocklist": true,
// "angle": "d3d11|gl|vulkan|metal|swiftshader", "disableGpu": true }
function loadGpuConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'gpu.json'), 'utf8'));
  } catch {
    return {};
  }
}
const gpu = loadGpuConfig();
// Prefer the discrete GPU on hybrid laptops.
app.commandLine.appendSwitch('force_high_performance_gpu');
if (gpu.ignoreGpuBlocklist) app.commandLine.appendSwitch('ignore-gpu-blocklist');
if (gpu.angle) app.commandLine.appendSwitch('use-angle', gpu.angle);
if (gpu.disableGpu) app.disableHardwareAcceleration(); // falls back to software WebGL (tier T0)

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'GiriBio3DViz',
    backgroundColor: '#ffffff',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: true, // pause rendering when hidden/occluded
    },
  });
  // Open external links in the OS browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadURL(isProd ? 'app://vizu/index.html' : DEV_URL);

  // Headless smoke test: VIZU_SELFTEST=1 prints viewer state as JSON and exits.
  if (process.env.VIZU_SELFTEST) {
    const errors = [];
    win.webContents.on('console-message', (e) => e.level === 'error' && errors.push(e.message));
    win.webContents.once('did-finish-load', () =>
      setTimeout(async () => {
        const state = await win.webContents.executeJavaScript(`(() => { const v = window.__vizu;
          return { status: document.getElementById('status')?.textContent,
                   structures: v?.plugin?.managers?.structure?.hierarchy?.current?.structures?.length,
                   canvas: !!document.querySelector('canvas'), bridge: !!window.vizuDesktop } })()`);
        console.log('SELFTEST ' + JSON.stringify({ ...state, errors }));
        app.quit();
      }, 20000));
  }
  return win;
}

ipcMain.handle('vizu:gpu-info', async () => ({
  featureStatus: app.getGPUFeatureStatus(),
  info: await app.getGPUInfo('basic').catch(() => null),
  config: gpu,
}));

app.whenReady().then(() => {
  protocol.handle('app', (req) => {
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.normalize(path.join(WEB_DIST, rel));
    if (!file.startsWith(WEB_DIST)) return new Response('forbidden', { status: 403 }); // no path traversal
    return net.fetch(pathToFileURL(file).toString());
  });
  createWindow();
  app.on('activate', () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit());
