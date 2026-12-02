const {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  Tray,
} = require('electron');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const releaseVerify = require('./releaseVerify');
const { GithubUpdater } = require('./githubUpdater');
const { AppPatcher } = require('./appPatcher');
const { MessageCache } = require('./messageCache');
const { buildApplyScript, startApplyScript } = require('./applyUpdate');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { pathToFileURL } = require('node:url');
const { WindowsRemoteController } = require('./remoteControl');
const { ActivityDetector } = require('./activityDetector');
const { ProcessLoopbackCapture } = require('./audioLoopback');
const { LanPeerMessenger } = require('./lanPeerMessenger');
const { setupDesktopIntegration } = require('./desktopIntegration');
const { HostProcessServer } = require('./hostProcess');
let desktopIntegration = null;

// ========================
// Proteção contra "write EPIPE" ao fechar o app (stdout/stderr ou pipes de helpers
// fechados). Sem isso o Electron mostra a caixa "A JavaScript error occurred in the main process".
// ========================
for (const stream of [process.stdout, process.stderr]) {
  try {
    stream?.on?.('error', (err) => {
      if (err && (err.code === 'EPIPE' || err.code === 'ERR_STREAM_DESTROYED' || err.code === 'EOF')) return;
    });
  } catch {}
}
const BENIGN_PIPE_CODES = new Set(['EPIPE', 'ECONNRESET', 'ERR_STREAM_DESTROYED', 'ERR_STREAM_WRITE_AFTER_END', 'EOF']);
process.on('uncaughtException', (err) => {
  if (err && BENIGN_PIPE_CODES.has(err.code)) return;
  try {
    require('node:fs').appendFileSync(
      require('node:path').join(require('electron').app.getPath('userData'), 'crash.log'),
      `[${new Date().toISOString()}] ${err?.stack || err}
`,
    );
  } catch {}
  // Erro real: mostra ao usuário (comportamento padrão do Electron) em vez de engolir em silêncio
  try {
    require('electron').dialog.showErrorBox('Waver - erro inesperado', String(err?.stack || err));
  } catch {}
});

const IS_DEV = process.env.PULSECORD_DEV === '1';
const DIST_DIR = path.join(__dirname, '..', 'client', 'dist');
// O app se chamava PulseCord: continua usando a mesma pasta de dados (%APPDATA%\PulseCord), senão quem
// atualizar perderia login, configurações e servidores salvos.
app.setPath('userData', path.join(app.getPath('appData'), 'PulseCord'));
const LIVE_UI_DIR = path.join(app.getPath('userData'), 'live-ui');

// atualização leve que mudou só a interface: aplicada recarregando a janela, sem reiniciar o app
let hotDistDir = null;

function getActiveDistDir() {
  if (hotDistDir) return hotDistDir;
  try {
    const manifestPath = path.join(LIVE_UI_DIR, 'manifest.json');
    const htmlPath = path.join(LIVE_UI_DIR, 'index.html');
    if (fs.existsSync(manifestPath) && fs.existsSync(htmlPath)) {
      const m = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (m?.appVersion === app.getVersion()) {
        return LIVE_UI_DIR;
      }
    }
  } catch {}
  return DIST_DIR;
}

function computeDirHash(dir) {
  if (!dir || !fs.existsSync(dir)) return '';
  const files = [];
  const walk = (cur) => {
    for (const entry of fs.readdirSync(cur, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name !== 'manifest.json') {
        files.push({ rel: path.relative(dir, full).replace(/\\/g, '/'), full });
      }
    }
  };
  try {
    walk(dir);
    if (files.length === 0) return '';
    const h = crypto.createHash('sha256');
    for (const f of files) {
      h.update(f.rel);
      h.update(fs.readFileSync(f.full));
    }
    return h.digest('hex').slice(0, 16);
  } catch {
    return '';
  }
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=384');
app.commandLine.appendSwitch('renderer-process-limit', '2');
app.commandLine.appendSwitch('disable-site-isolation-trials');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
// Menos processos/memória: sem renderer "reserva" pré-aberto, sem Cast/Media Router e sem
// downloads de dicas de otimização do Chrome (nada disso é usado pelo PulseCord).
// Vídeo/áudio em segundo plano: com a janela minimizada, escondida na bandeja ou coberta por um jogo, o Chromium
// pausava o vídeo sem som (o "assistir junto" usa vídeo mudo + áudio separado) e desligava a trilha de vídeo
// (tela preta ao voltar). Estes recursos ficam desligados para o player continuar como numa janela visível.
app.commandLine.appendSwitch(
  'disable-features',
  [
    'SpareRendererForSitePerProcess',
    'MediaRouter',
    'OptimizationHints',
    'Translate',
    'CalculateNativeWinOcclusion',
    'BackgroundVideoTrackOptimization',
    'BackgroundVideoPauseOptimization',
    'BackgroundMediaSuspend',
  ].join(',')
);
app.commandLine.appendSwitch('disable-background-media-suspend');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('disable-background-timer-throttling');
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('enable-features', 'WebRTCPipeWireCapturer');
}

let mainWindow = null;
let tray = null;
let isQuitting = false;
let pttKeyCode = null;
let pendingScreenCapture = null;
let activeSharedDisplayId = null;

function readAppPrefs() {
  const p = path.join(app.getPath('userData'), 'app-prefs.json');
  try {
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
    }
  } catch {}
  return {};
}

function writeAppPrefs(partial) {
  const p = path.join(app.getPath('userData'), 'app-prefs.json');
  const next = { ...readAppPrefs(), ...partial };
  try {
    fs.writeFileSync(p, JSON.stringify(next, null, 2), 'utf8');
  } catch {}
  return next;
}

let closeToTray = readAppPrefs().closeToTray !== false;

// ========================
// Native Remote Control (Win32 + ViGEm), Activity Detector & LAN P2P Messenger
// ========================
const remoteController = new WindowsRemoteController();
let rcActivePermissions = { mouse: true, keyboard: true, gamepad: true };
const processLoopback = new ProcessLoopbackCapture();
let activityDetector = null;
let lanPeerMessenger = null;

// ========================
// Local Encrypted Vault Helpers (Global Profile & Private DM History)
// ========================
function getLocalVaultKey() {
  const keyFile = path.join(app.getPath('userData'), '.local-vault.key');
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile);
    return raw.length === 32 ? raw : crypto.createHash('sha256').update(raw).digest();
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, key);
  return key;
}

function writeEncryptedLocalJson(fileName, obj) {
  const target = path.join(app.getPath('userData'), fileName);
  const key = getLocalVaultKey();
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(obj), 'utf8'), { level: 6 });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(gz), cipher.final()]);
  const tag = cipher.getAuthTag();
  const tmp = `${target}.tmp`;
  fs.writeFileSync(tmp, Buffer.concat([Buffer.from('PCL1', 'ascii'), iv, tag, enc]));
  fs.renameSync(tmp, target);
}

function readEncryptedLocalJson(fileName, fallback) {
  const target = path.join(app.getPath('userData'), fileName);
  if (!fs.existsSync(target)) return fallback;
  try {
    const raw = fs.readFileSync(target);
    if (raw.length < 32 || raw.subarray(0, 4).toString('ascii') !== 'PCL1') return fallback;
    const key = getLocalVaultKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(4, 16));
    decipher.setAuthTag(raw.subarray(16, 32));
    const gz = Buffer.concat([decipher.update(raw.subarray(32)), decipher.final()]);
    return JSON.parse(zlib.gunzipSync(gz).toString('utf8'));
  } catch {
    return fallback;
  }
}

// ========================
// Embedded Host, LAN Scanner & Tunnel State
// ========================
let embeddedServerInstance = null;
// O servidor do Host roda num processo separado; se esse processo não abrir neste PC, volta a rodar aqui dentro.
let hostInProcessFallback = process.env.PULSECORD_HOST_INPROCESS === '1';
let lastHostOpts = null;
let hostCrashTimes = [];
let hostQuitFlushed = false;
const loadServerModule = () => import(pathToFileURL(path.join(__dirname, '..', 'server', 'index.js')).href);
let lanScanner = null;
let discoveredLanServers = [];
let hostState = {
  running: false,
  starting: false,
  port: 3000,
  localUrl: 'http://localhost:3000',
  addresses: [],
  hasPassword: false,
  externalExisting: false,
  error: '',
  tunnelStatus: 'idle',
  tunnelUrl: '',
  tunnelError: '',
};
let tunnelProcess = null;

function broadcastHostState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('host:status-changed', { ...hostState });
  }
}

function broadcastLanServers() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('lan:servers-updated', discoveredLanServers);
  }
}

async function ensureLanScanner() {
  if (lanScanner) return lanScanner;
  try {
    const discUrl = pathToFileURL(path.join(__dirname, '..', 'server', 'discovery.js')).href;
    const { startLanScanner } = await import(discUrl);
    lanScanner = startLanScanner((list) => {
      discoveredLanServers = list;
      broadcastLanServers();
    });
  } catch (err) {
    console.warn('[Electron] LAN scanner warning:', err?.message);
  }
  return lanScanner;
}

async function startEmbeddedHost(preferredPortOrOpts = 3000) {
  const hostOpts =
    typeof preferredPortOrOpts === 'object' && preferredPortOrOpts !== null
      ? preferredPortOrOpts
      : { port: preferredPortOrOpts };

  if (hostState.running && (embeddedServerInstance || hostState.externalExisting)) {
    if (
      embeddedServerInstance &&
      (hostOpts.serverName || hostOpts.iconColor || hostOpts.iconDataUrl || hostOpts.password !== undefined)
    ) {
      if (hostOpts.serverName || hostOpts.iconColor || hostOpts.iconDataUrl) {
        await embeddedServerInstance.setServerMeta?.({
          name: hostOpts.serverName,
          iconColor: hostOpts.iconColor,
          iconDataUrl: hostOpts.iconDataUrl,
        });
      }
      if (hostOpts.password !== undefined) {
        const info = await embeddedServerInstance.setServerPassword?.(hostOpts.password || '');
        hostState.hasPassword = Boolean(info?.hasInvitePassword);
        broadcastHostState();
      }
    }
    return { ...hostState };
  }

  hostState.starting = true;
  hostState.error = '';
  broadcastHostState();

  try {
    lastHostOpts = { ...hostOpts };

    const dataDir = path.join(app.getPath('userData'), 'server-data');
    // No portable, app.getPath('exe') é a cópia extraída em %TEMP%: usa a pasta do .exe real.
    const exeDir = process.env.PORTABLE_EXECUTABLE_FILE
      ? path.dirname(process.env.PORTABLE_EXECUTABLE_FILE)
      : path.dirname(app.getPath('exe'));
    const downloadsDir = path.join(exeDir, 'dist-app');

    let targetPort = Number(hostOpts.port) || 3000;
    let startedInfo = null;

    for (let attempt = 0; attempt < 7; attempt++) {
      const serverOptions = {
        port: targetPort,
        host: '::', // IPv6 + IPv4 (cai para só IPv4 se a máquina não tiver IPv6)
        dataDir,
        clientDistDir: getActiveDistDir(),
        downloadsDir,
      };
      const useUtility = !hostInProcessFallback;
      const candidate = useUtility
        ? new HostProcessServer(serverOptions)
        : (await loadServerModule()).createPulseCordServer(serverOptions);

      try {
        startedInfo = await candidate.start(targetPort);
        embeddedServerInstance = candidate;
        if (useUtility) candidate.on('crash', (code) => handleHostCrash(candidate, code));
        break;
      } catch (err) {
        if (useUtility && err && err.code !== 'EADDRINUSE') {
          // processo separado não funcionou aqui (antivírus, módulo, etc.): tenta de novo dentro do app
          console.warn('[Host] Processo separado falhou, usando o servidor dentro do app:', err?.message || err);
          hostInProcessFallback = true;
          continue;
        }
        if (err && err.code === 'EADDRINUSE') {
          try {
            const resp = await fetch(`http://127.0.0.1:${targetPort}/api/health`, {
              signal: AbortSignal.timeout(1500),
            });
            if (resp.ok) {
              const health = await resp.json();
              if (health?.ok) {
                hostState = {
                  ...hostState,
                  running: true,
                  starting: false,
                  port: targetPort,
                  localUrl: `http://localhost:${targetPort}`,
                  addresses: health.addresses || (await loadServerModule()).getNetworkAddresses(targetPort),
                  hasPassword: Boolean(health.server?.hasInvitePassword),
                  externalExisting: true,
                  error: '',
                };
                broadcastHostState();
                return { ...hostState };
              }
            }
          } catch {
            // Occupied by another app
          }
          targetPort += 1;
        } else {
          throw err;
        }
      }
    }

    if (!startedInfo) {
      throw new Error('Não foi possível abrir uma porta livre (3000-3005) para o servidor.');
    }

    if (embeddedServerInstance) {
      if (hostOpts.serverName || hostOpts.iconColor || hostOpts.iconDataUrl) {
        await embeddedServerInstance.setServerMeta?.({
          name: hostOpts.serverName,
          iconColor: hostOpts.iconColor,
          iconDataUrl: hostOpts.iconDataUrl,
        });
      }
      if (hostOpts.password) {
        const info = await embeddedServerInstance.setServerPassword?.(hostOpts.password);
        startedInfo.hasPassword = Boolean(info?.hasInvitePassword);
      }
    }

    hostState = {
      ...hostState,
      running: true,
      starting: false,
      port: startedInfo.port,
      localUrl: startedInfo.localUrl,
      addresses: startedInfo.addresses,
      hasPassword: Boolean(startedInfo.hasPassword),
      externalExisting: false,
      error: '',
    };
    broadcastHostState();
    return { ...hostState };
  } catch (err) {
    console.error('[Host] Falha ao iniciar servidor embutido:', err);
    hostState = {
      ...hostState,
      running: false,
      starting: false,
      error: err?.message || 'Erro ao iniciar o servidor local.',
    };
    broadcastHostState();
    return { ...hostState };
  }
}

// O processo do servidor caiu: avisa e reinicia (até 3 vezes em 10 minutos)
function handleHostCrash(instance, code) {
  if (embeddedServerInstance !== instance) return;
  embeddedServerInstance = null;
  console.error('[Host] O processo do servidor fechou inesperadamente (código', code, ')');
  const now = Date.now();
  hostCrashTimes = hostCrashTimes.filter((t) => now - t < 10 * 60 * 1000);
  hostCrashTimes.push(now);
  const canRetry = hostCrashTimes.length <= 3 && lastHostOpts;
  hostState = {
    ...hostState,
    running: false,
    starting: Boolean(canRetry),
    error: canRetry ? 'O servidor parou de repente; reiniciando...' : 'O servidor parou várias vezes. Inicie de novo pelo app.',
  };
  broadcastHostState();
  if (canRetry) {
    setTimeout(() => {
      if (!isQuitting && !embeddedServerInstance) startEmbeddedHost({ ...lastHostOpts, port: hostState.port || lastHostOpts.port });
    }, 2000);
  }
}

function stopTunnel() {
  if (tunnelProcess) {
    try {
      tunnelProcess.kill();
    } catch {}
    tunnelProcess = null;
  }
  hostState.tunnelStatus = 'idle';
  hostState.tunnelUrl = '';
  hostState.tunnelError = '';
  broadcastHostState();
  return { ...hostState };
}

async function stopEmbeddedHost() {
  stopTunnel();
  if (embeddedServerInstance) {
    try {
      await embeddedServerInstance.stop();
    } catch {}
    embeddedServerInstance = null;
  }
  hostState = {
    ...hostState,
    running: false,
    starting: false,
    externalExisting: false,
    error: '',
    tunnelStatus: 'idle',
    tunnelUrl: '',
    tunnelError: '',
  };
  broadcastHostState();
  return { ...hostState };
}

/** Assinatura Authenticode de um .exe (Windows): { ok: assinatura válida e confiável, subject: quem assinou } */
function verifyAuthenticode(file) {
  return new Promise((resolve) => {
    const { execFile } = require('node:child_process');
    const ps = "$s = Get-AuthenticodeSignature -LiteralPath $env:PC_SIG_FILE; Write-Output ($s.Status.ToString() + '|' + $s.SignerCertificate.Subject)";
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { env: { ...process.env, PC_SIG_FILE: file }, windowsHide: true, timeout: 30000 },
      (err, stdout) => {
        if (err) return resolve({ ok: false, subject: '' });
        const [status, subject = ''] = String(stdout || '').trim().split('|');
        resolve({ ok: status === 'Valid', subject });
      }
    );
  });
}

async function ensureCloudflaredBinary() {
  const binDir = path.join(app.getPath('userData'), 'bin');
  const binPath = path.join(binDir, 'cloudflared.exe');
  if (fs.existsSync(binPath)) return binPath;

  const localScriptBin = path.join(__dirname, '..', 'scripts', 'cloudflared.exe');
  if (fs.existsSync(localScriptBin)) return localScriptBin;

  fs.mkdirSync(binDir, { recursive: true });
  hostState.tunnelStatus = 'downloading';
  hostState.tunnelError = '';
  broadcastHostState();

  const url =
    'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';
  const resp = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120000) });
  if (!resp.ok) throw new Error(`Falha ao baixar cloudflared (HTTP ${resp.status}).`);
  const arrBuf = await resp.arrayBuffer();
  const partPath = `${binPath}.${process.pid}.part`;
  fs.writeFileSync(partPath, Buffer.from(arrBuf));
  // só roda se for o cloudflared original, assinado pela Cloudflare
  const signer = await verifyAuthenticode(partPath);
  if (!signer.ok || !/cloudflare/i.test(signer.subject)) {
    try { fs.unlinkSync(partPath); } catch {}
    throw new Error('O cloudflared baixado não tem a assinatura digital da Cloudflare; nada foi executado.');
  }
  fs.renameSync(partPath, binPath);
  return binPath;
}

async function startTunnel() {
  if (!hostState.running) {
    await startEmbeddedHost(hostState.port);
    if (!hostState.running) return { ...hostState };
  }
  if (tunnelProcess && hostState.tunnelUrl) return { ...hostState };
  stopTunnel();

  try {
    const cfBin = await ensureCloudflaredBinary();
    hostState.tunnelStatus = 'connecting';
    hostState.tunnelError = '';
    hostState.tunnelUrl = '';
    broadcastHostState();

    const child = spawn(cfBin, ['tunnel', '--url', `http://127.0.0.1:${hostState.port}`, '--no-autoupdate'], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    tunnelProcess = child;
    child.stdout?.on('error', () => {});
    child.stderr?.on('error', () => {});

    const handleChunk = (chunk) => {
      const text = chunk.toString('utf8');
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && !hostState.tunnelUrl) {
        hostState.tunnelUrl = match[0];
        hostState.tunnelStatus = 'connected';
        broadcastHostState();
      }
    };

    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);

    child.on('exit', () => {
      if (tunnelProcess === child) {
        tunnelProcess = null;
        if (hostState.tunnelStatus !== 'idle') {
          hostState.tunnelStatus = hostState.tunnelUrl ? 'idle' : 'error';
          if (!hostState.tunnelUrl) {
            hostState.tunnelError = 'O túnel Cloudflare encerrou antes de gerar o link.';
          }
          hostState.tunnelUrl = '';
          broadcastHostState();
        }
      }
    });

    child.on('error', (err) => {
      hostState.tunnelStatus = 'error';
      hostState.tunnelError = err.message;
      broadcastHostState();
    });

    return { ...hostState };
  } catch (err) {
    hostState.tunnelStatus = 'error';
    hostState.tunnelError = err?.message || 'Erro ao iniciar túnel gratuito.';
    broadcastHostState();
    return { ...hostState };
  }
}

function registerEmergencyRemoteStopShortcut() {
  try {
    globalShortcut.unregister('CommandOrControl+Shift+Escape');
    globalShortcut.register('CommandOrControl+Shift+Escape', () => {
      remoteController.stop();
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('rc:emergency-stopped');
      }
    });
  } catch {
    // ignore if shortcut unavailable
  }
}

// ===== Ícone da bandeja: em chamada mostra a linha de som (parada; mexendo enquanto você fala; vermelha mutado)
const TRAY_DIR = path.join(__dirname, 'tray');
const TRAY_TALK_FRAMES = 8;
const trayImages = new Map();
let trayVoice = { inCall: false, speaking: false, muted: false };
let trayAnimTimer = null;
let traySpeakingOffTimer = null;
function trayImage(name) {
  if (!trayImages.has(name)) {
    // createFromPath pega sozinho as versões @1.5x/@2x para telas com escala
    const img = nativeImage.createFromPath(path.join(TRAY_DIR, `${name}.png`));
    trayImages.set(name, img.isEmpty() ? null : img);
  }
  return trayImages.get(name);
}
function applyTrayVoice() {
  if (!tray || tray.isDestroyed()) return;
  clearInterval(trayAnimTimer);
  trayAnimTimer = null;
  const set = (name, tip) => {
    const img = trayImage(name);
    if (img) tray.setImage(img);
    tray.setToolTip(tip);
  };
  if (!trayVoice.inCall) return set('tray', 'Waver');
  if (trayVoice.muted) return set('call-muted', 'Waver — em chamada (microfone mutado)');
  if (!trayVoice.speaking) return set('call-idle', 'Waver — em chamada');
  let frame = 0;
  set(`call-talk-0`, 'Waver — falando');
  trayAnimTimer = setInterval(() => {
    frame = (frame + 1) % TRAY_TALK_FRAMES;
    const img = trayImage(`call-talk-${frame}`);
    if (img && tray && !tray.isDestroyed()) tray.setImage(img);
  }, 110);
}
function setTrayVoice(st) {
  const next = { inCall: Boolean(st?.inCall), speaking: Boolean(st?.speaking), muted: Boolean(st?.muted) };
  // parou de falar: segura a animação um instante (pausas entre palavras não fazem o ícone piscar)
  if (trayVoice.speaking && !next.speaking && next.inCall && !next.muted) {
    if (!traySpeakingOffTimer) {
      traySpeakingOffTimer = setTimeout(() => {
        traySpeakingOffTimer = null;
        trayVoice = { ...trayVoice, speaking: false };
        applyTrayVoice();
      }, 450);
    }
    return;
  }
  clearTimeout(traySpeakingOffTimer);
  traySpeakingOffTimer = null;
  if (next.inCall === trayVoice.inCall && next.speaking === trayVoice.speaking && next.muted === trayVoice.muted) return;
  trayVoice = next;
  applyTrayVoice();
}

function createTray() {
  if (tray) return tray;
  try {
    const iconCandidate =
      process.platform === 'win32' && fs.existsSync(path.join(__dirname, 'icon.ico'))
        ? path.join(__dirname, 'icon.ico')
        : path.join(__dirname, 'icon.png');
    tray = new Tray(trayImage('tray') || iconCandidate);
    tray.setToolTip('Waver');
    const restoreWindow = () => {
      if (!mainWindow || mainWindow.isDestroyed()) {
        createWindow();
        return;
      }
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.webContents.setFrameRate(60);
      mainWindow.focus();
    };
    const menu = Menu.buildFromTemplate([
      { label: 'Abrir Waver', click: restoreWindow },
      { type: 'separator' },
      {
        label: 'Mutar / Desmutar Microfone',
        click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('tray:toggle-mute'),
      },
      {
        label: 'Desativar / Ativar Áudio',
        click: () => mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.send('tray:toggle-deafen'),
      },
      { type: 'separator' },
      {
        label: 'Sair do Waver',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', restoreWindow);
    tray.on('double-click', restoreWindow);
  } catch (err) {
    console.warn('[Tray] Não foi possível criar ícone na bandeja:', err?.message);
  }
  return tray;
}

// Instala um .exe de atualização já verificado: o portátil troca o próprio arquivo; o instalador roda em
// silêncio. Um script do PowerShell espera o app fechar, aplica e abre o PulseCord de novo.
// Aplica um .exe novo depois que este app fecha: substitui o portátil (modo portátil) ou roda o Setup em
// silêncio e abre o app instalado (electron/applyUpdate.js). forceSetup: roda o Setup mesmo estando no
// portátil (botão "Instalar no PC").
function launchExeUpdate(targetExe, installerName, { forceSetup = false } = {}) {
  const portableTarget = forceSetup ? '' : process.env.PORTABLE_EXECUTABLE_FILE || '';
  if (!portableTarget && /portable/i.test(installerName || '') && !forceSetup) {
    throw new Error('Este .exe é a versão portátil, mas o app não está rodando como portátil.');
  }
  let logPath = path.join(os.tmpdir(), 'waver-atualizacao.log');
  try {
    const dir = path.join(app.getPath('userData'), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    logPath = path.join(dir, 'aplicar-atualizacao.log');
  } catch {}
  const content = buildApplyScript({
    mode: portableTarget ? 'portable' : 'setup',
    src: targetExe,
    dst: portableTarget,
    pid: process.pid,
    logPath,
    fallback: forceSetup ? process.env.PORTABLE_EXECUTABLE_FILE || process.execPath : process.execPath,
    label: forceSetup ? 'instalando o Waver a partir do portátil' : 'atualizando pelo instalador',
    // instalar a partir do portátil: sempre na conta do usuário (sem pedir administrador)
    setupArgs: forceSetup ? '/S /currentuser' : '/S',
  });
  startApplyScript(path.join(os.tmpdir(), `waver-apply-${Date.now()}.ps1`), content, (err) =>
    console.error('[update] não foi possível iniciar o PowerShell:', err?.message || err)
  );
  isQuitting = true;
  setTimeout(() => app.quit(), 300);
}

// ===== Atualização pelo GitHub Releases =====
// Repositório em package.json -> "pulsecordUpdate": { "githubRepo": "dono/repo" }. Só no app empacotado
// (PULSECORD_GH_UPDATE_TEST=1 liga em desenvolvimento, para testar).
let githubUpdater = null;
let updateBusy = false; // em chamada: o download espera
function startGithubUpdater() {
  if (githubUpdater) return;
  if (!app.isPackaged && process.env.PULSECORD_GH_UPDATE_TEST !== '1') return;
  let repo = '';
  try {
    repo = require('../package.json')?.pulsecordUpdate?.githubRepo || '';
  } catch {}
  if (!repo || !releaseVerify.hasReleaseKey()) return;
  // atualização leve: só os arquivos do código que mudaram (ver appPack.js / boot.js)
  let patcher = null;
  try {
    const runtime = JSON.parse(fs.readFileSync(path.join(__dirname, 'build-info.json'), 'utf8')).runtime;
    const publicKey = releaseVerify.getPublicKey();
    if (runtime && publicKey) {
      patcher = new AppPatcher({
        runtime,
        publicKey,
        activeRoot: process.env.WAVER_LIVE_APP_DIR || path.join(__dirname, '..'),
        liveRoot: path.join(app.getPath('userData'), 'app-live'),
        currentVersion: app.getVersion(),
        compareVersions: releaseVerify.compareVersions,
        log: (m) => console.log(m),
      });
      patcher.cleanup([app.getVersion()]);
    }
  } catch {}
  githubUpdater = new GithubUpdater({
    repo,
    currentVersion: app.getVersion(),
    kind: process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'setup',
    downloadDir: path.join(app.getPath('userData'), 'updates'),
    verifySignature: (sig, current) => releaseVerify.verifyInstallerSignatureObject(sig, current),
    compareVersions: releaseVerify.compareVersions,
    isBusy: () => updateBusy,
    maxBytesPerSec: 6 * 1024 * 1024,
    patcher,
    log: (m) => console.log(m),
    onState: (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update:github-state', publicGithubState(st));
    },
  });
  // confere logo ao abrir (a atualização leve tem poucos KB) e depois a cada hora (com ETag: quase de graça)
  githubUpdater.start({ firstDelayMs: 3_000, intervalMs: 60 * 60 * 1000 });
}
function publicGithubState(st) {
  if (!st) return { status: 'idle' };
  const { path: _p, dir: _d, ...rest } = st; // caminhos locais não vão para a interface
  return rest;
}

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1340,
    height: 850,
    minWidth: 960,
    minHeight: 640,
    frame: false,
    backgroundColor: '#0b0c10',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      allowRunningInsecureContent: true,
      backgroundThrottling: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  // A janela principal tem acesso ao controle remoto, atualizações e arquivos: nunca deixa ela virar outro site.
  // Um link ou redirecionamento para fora abre no navegador padrão.
  const isAppUrl = (u) => u.startsWith('app://pulsecord/') || (IS_DEV && u.startsWith('http://localhost:5173'));
  const guardNavigation = (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (!/^https?:\/\//i.test(url)) return;
    // links de arquivo do servidor (anexos, transferências, o .exe) viram download dentro do app, como antes
    let isFileLink = false;
    try {
      isFileLink = /^\/(api\/transfers\/[^/]+\/download|api\/download-client|uploads\/)/.test(new URL(url).pathname);
    } catch {}
    if (isFileLink) mainWindow.webContents.downloadURL(url);
    else shell.openExternal(url).catch(() => {});
  };
  mainWindow.webContents.on('will-navigate', guardNavigation);
  mainWindow.webContents.on('will-redirect', guardNavigation);
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  if (IS_DEV) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadURL('app://pulsecord/index.html');
  }

  // Push-to-talk: o Chromium entrega o teclado ao iframe focado (player do YouTube) e a página
  // deixa de ver a tecla. before-input-event vê tudo, então repassamos só a tecla do PTT.
  mainWindow.webContents.on('before-input-event', (_e, input) => {
    if (!pttKeyCode || input.code !== pttKeyCode) return;
    if (input.type !== 'keyDown' && input.type !== 'keyUp') return;
    try {
      mainWindow.webContents.send('ptt:key', { down: input.type === 'keyDown', repeat: Boolean(input.isAutoRepeat) });
    } catch {}
  });

  mainWindow.on('close', (e) => {
    try {
      mainWindow.webContents.session.flushStorageData();
    } catch {}
    if (!isQuitting && closeToTray && process.env.PULSECORD_TEST_EXIT !== '1') {
      e.preventDefault();
      mainWindow.hide();
      try {
        mainWindow.webContents.setFrameRate(4);
      } catch {}
    }
  });

  mainWindow.on('show', () => {
    try {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.setFrameRate(60);
      }
    } catch {}
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const allowMulti = IS_DEV || process.argv.includes('--multi');
const gotLock = allowMulti ? true : app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    desktopIntegration?.handleArgv(argv); // "Compartilhar no Waver" com o app já aberto
    if (mainWindow) {
      if (!mainWindow.isVisible()) mainWindow.show();
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.webContents.setFrameRate(60);
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    protocol.handle('app', (request) => {
      const parsed = new URL(request.url);
      let relPath = '/index.html';
      try {
        relPath = decodeURIComponent(parsed.pathname) || '/index.html';
      } catch {}
      if (relPath === '/') relPath = '/index.html';

      const activeDist = getActiveDistDir();
      const targetPath = path.normalize(path.join(activeDist, relPath));
      // dentro da pasta da interface (não vale pasta vizinha com o mesmo começo de nome, como "dist-old")
      const rel = path.relative(activeDist, targetPath);
      const inside = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
      if (!inside || !fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        return net.fetch(pathToFileURL(path.join(activeDist, 'index.html')).toString());
      }
      return net.fetch(pathToFileURL(targetPath).toString());
    });

    // Inject clean HTTPS Referer/Origin on YouTube embed & iframe requests inside packaged app://
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ['*://*.youtube.com/*', '*://*.youtube-nocookie.com/*', '*://*.ytimg.com/*'] },
      (details, callback) => {
        const ref = details.requestHeaders.Referer || details.requestHeaders.referer || '';
        if (!ref || ref.startsWith('app://') || ref.startsWith('file://')) {
          details.requestHeaders.Referer = 'https://www.youtube.com/';
          details.requestHeaders.Origin = 'https://www.youtube.com';
        }
        callback({ requestHeaders: details.requestHeaders });
      }
    );

    const allowedPermissions = new Set([
      'media',
      'mediaKeySystem',
      'display-capture',
      'audioCapture',
      'videoCapture',
      'speaker-selection',
      'fullscreen',
      'notifications',
      'clipboard-read',
      'clipboard-sanitized-write',
    ]);

    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(allowedPermissions.has(permission));
    });

    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      return allowedPermissions.has(permission);
    });

    session.defaultSession.setDisplayMediaRequestHandler(
      async (_request, callback) => {
        try {
          const sources = await desktopCapturer.getSources({
            types: ['screen', 'window'],
            thumbnailSize: { width: 1, height: 1 },
          });

          const chosenId = pendingScreenCapture?.sourceId;
          pendingScreenCapture = null;

          const selected =
            (chosenId && sources.find((s) => s.id === chosenId)) ||
            sources.find((s) => s.id.startsWith('screen:')) ||
            sources[0];

          if (!selected) {
            callback({});
            return;
          }

          activeSharedDisplayId = selected.display_id || null;

          // Sem o helper, NUNCA o áudio do sistema inteiro: ele leva junto as vozes da chamada e quem assiste
          // escuta a própria voz de volta. O som da tela vem só do helper (sem o próprio app); sem ele, vai sem som.
          callback({ video: selected });
        } catch (err) {
          console.error('[Electron] DisplayMediaRequestHandler error:', err);
          callback({});
        }
      },
      { useSystemPicker: false }
    );

    // Desktop screen capture IPC
    ipcMain.handle('desktop:get-sources', async () => {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: true,
      });

      return sources
        .filter((s) => s.name && !/^(Waver|PulseCord)/.test(s.name))
        .map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.id.startsWith('screen:') ? 'screen' : 'window',
          displayId: s.display_id || '',
          thumbnailDataUrl: s.thumbnail.toDataURL(),
          appIconDataUrl: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        }));
    });

    ipcMain.handle('desktop:prepare-screen-capture', (_event, opts) => {
      pendingScreenCapture = {
        sourceId: String(opts?.sourceId || ''),
        shareAudio: opts?.shareAudio !== false,
        useProcessLoopback: Boolean(opts?.useProcessLoopback),
      };
      return true;
    });

    // Process-Excluded WASAPI Loopback (captures PC audio EXCLUDING PulseCord itself -> Zero Echo!)
    // opts.windowSourceId ("window:<hwnd>:0"): só o som do app daquela janela. Janela do próprio Waver não vale
    // (levaria as vozes da call junto): nesse caso fica o PC inteiro sem o Waver.
    ipcMain.handle('loopback:start', async (_e, opts) => {
      let includeWindow = '';
      const m = /^window:(\d{1,20}):\d+$/.exec(String(opts?.windowSourceId || ''));
      if (m) {
        const own = BrowserWindow.getAllWindows().some((w) => {
          try {
            const h = w.getNativeWindowHandle();
            const v = h.length >= 8 ? h.readBigUInt64LE(0) : BigInt(h.readUInt32LE(0));
            return v.toString() === m[1];
          } catch {
            return false;
          }
        });
        if (!own) includeWindow = m[1];
      }
      return processLoopback.start(
        (frameBuffer) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('loopback:pcm', frameBuffer);
          }
        },
        { includeWindow },
      );
    });
    ipcMain.handle('loopback:stop', () => {
      processLoopback.stop();
      return true;
    });

    // In-App Auto-Updater (Hot UI Bundle + Silent Installer / Portable Self-Replace)
    ipcMain.handle('update:get-local-info', () => ({
      appVersion: app.getVersion(),
      uiHash: computeDirHash(getActiveDistDir()),
      isPackaged: app.isPackaged,
      isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
    }));

    ipcMain.handle('update:apply-ui-bundle', async (_event, serverUrl) => {
      const resp = await fetch(`${serverUrl}/api/update/ui-bundle`, { signal: AbortSignal.timeout(30000) });
      if (!resp.ok) throw new Error(`Falha ao baixar pacote de interface (HTTP ${resp.status}).`);
      const gz = Buffer.from(await resp.arrayBuffer());
      const parsed = JSON.parse(zlib.gunzipSync(gz, { maxOutputLength: 512 * 1024 * 1024 }).toString('utf8'));
      if (!parsed?.files || typeof parsed.files['index.html'] !== 'string') {
        throw new Error('Pacote de interface inválido.');
      }
      // só aplica interface assinada por quem publica o PulseCord, da mesma versão deste app
      releaseVerify.verifyUiBundle(parsed.files, app.getVersion());

      const stageDir = `${LIVE_UI_DIR}.staging`;
      fs.rmSync(stageDir, { recursive: true, force: true });
      fs.mkdirSync(stageDir, { recursive: true });

      for (const [rel, b64] of Object.entries(parsed.files)) {
        const safeTarget = path.normalize(path.join(stageDir, rel));
        if (!safeTarget.startsWith(stageDir + path.sep)) continue; // sem o separador, "live-ui.stagingX" passaria
        fs.mkdirSync(path.dirname(safeTarget), { recursive: true });
        fs.writeFileSync(safeTarget, Buffer.from(String(b64), 'base64'));
      }
      fs.writeFileSync(
        path.join(stageDir, 'manifest.json'),
        JSON.stringify({ appVersion: app.getVersion(), uiHash: parsed.uiHash, appliedAt: Date.now() }),
        'utf8'
      );

      fs.rmSync(LIVE_UI_DIR, { recursive: true, force: true });
      fs.renameSync(stageDir, LIVE_UI_DIR);

      if (mainWindow && !mainWindow.isDestroyed() && !IS_DEV) {
        await mainWindow.loadURL('app://pulsecord/index.html');
      }
      return { ok: true, uiHash: parsed.uiHash };
    });

    ipcMain.on('tray:voice-state', (_event, st) => setTrayVoice(st));
    ipcMain.handle('update:github-state', () => publicGithubState(githubUpdater?.state));
    ipcMain.handle('update:github-check', async () => publicGithubState(await githubUpdater?.checkNow()));
    ipcMain.on('update:set-busy', (_event, busy) => {
      updateBusy = Boolean(busy);
    });
    // ===== Instalar no PC (a partir do portátil) =====
    // Baixa o Waver-Setup.exe assinado da última release (mesma versão ou mais nova), instala em silêncio na conta
    // do Windows e abre o app instalado. Os dados ficam onde já estão (%APPDATA%\PulseCord), então nada se perde.
    const installedExe = () =>
      [
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Waver', 'Waver.exe'),
        path.join(process.env.ProgramFiles || '', 'Waver', 'Waver.exe'),
      ].find((p) => p && fs.existsSync(p)) || null;
    let installRunning = false;
    ipcMain.handle('app:install-info', () => ({
      portable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
      packaged: app.isPackaged,
      installed: Boolean(installedExe()),
    }));
    ipcMain.handle('app:install-from-portable', async () => {
      if (!process.env.PORTABLE_EXECUTABLE_FILE) throw new Error('O Waver já está instalado (esta não é a versão portátil).');
      if (installRunning) throw new Error('A instalação já está em andamento.');
      let repo = '';
      try {
        repo = require('../package.json')?.pulsecordUpdate?.githubRepo || '';
      } catch {}
      if (!repo || !releaseVerify.hasReleaseKey()) throw new Error('Esta cópia do Waver não sabe de onde baixar o instalador.');
      installRunning = true;
      try {
        const send = (st) => {
          if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('app:install-progress', st);
        };
        const dl = new GithubUpdater({
          repo,
          currentVersion: app.getVersion(),
          kind: 'setup',
          downloadDir: path.join(app.getPath('userData'), 'install'),
          verifySignature: (sig, current) => releaseVerify.verifyInstallerSignatureObject(sig, current),
          compareVersions: releaseVerify.compareVersions,
          maxBytesPerSec: 0, // a pessoa está esperando: sem limite
          log: (m) => console.log(m),
          onState: (st) => send({ status: st.status, loaded: st.loaded || 0, total: st.total || 0 }),
        });
        send({ status: 'downloading', loaded: 0, total: 0 });
        const { path: setupPath, version } = await dl.downloadForInstall();
        send({ status: 'installing', version });
        const tmpExe = path.join(os.tmpdir(), `Waver-Setup-${Date.now()}.exe`);
        fs.copyFileSync(setupPath, tmpExe);
        try {
          fs.rmSync(path.dirname(setupPath), { recursive: true, force: true });
        } catch {}
        launchExeUpdate(tmpExe, 'Waver-Setup.exe', { forceSetup: true });
        return { ok: true, version };
      } catch (err) {
        installRunning = false;
        throw err;
      }
    });
    ipcMain.handle('app:open-installed', () => {
      const exe = installedExe();
      if (!exe) throw new Error('Não achei o Waver instalado neste PC.');
      let logPath = path.join(os.tmpdir(), 'waver-atualizacao.log');
      try {
        logPath = path.join(app.getPath('userData'), 'updates', 'aplicar-atualizacao.log');
        fs.mkdirSync(path.dirname(logPath), { recursive: true });
      } catch {}
      // só um Waver por vez: este fecha e o instalado abre logo depois
      startApplyScript(
        path.join(os.tmpdir(), `waver-open-${Date.now()}.ps1`),
        buildApplyScript({ mode: 'launch', src: '', dst: exe, pid: process.pid, logPath }),
        (err) => console.error('[instalar] não foi possível abrir o app instalado:', err?.message || err)
      );
      isQuitting = true;
      setTimeout(() => app.quit(), 300);
      return { ok: true };
    });

    ipcMain.handle('update:github-install', () => {
      const st = githubUpdater?.state;
      if (st?.status === 'ready' && st.mode === 'patch' && st.dir && fs.existsSync(st.dir)) {
        if (st.renderOnly && mainWindow && !mainWindow.isDestroyed()) {
          // só a interface mudou: recarrega a janela já com os arquivos novos (1 s). Na próxima vez que o app
          // abrir, o boot.js já usa a versão nova inteira.
          hotDistDir = path.join(st.dir, 'client', 'dist');
          const v = st.version;
          app.getVersion = () => v;
          githubUpdater.currentVersion = v;
          if (githubUpdater.patcher) githubUpdater.patcher.currentVersion = v;
          githubUpdater.setState({ status: 'idle' });
          setTimeout(() => mainWindow?.webContents.reloadIgnoringCache(), 150);
          return { ok: true, reloaded: true };
        }
        // código do processo principal mudou: reabre o app (rápido, sem instalador). No portátil, reabre o
        // Waver-Portable.exe (o .exe extraído na pasta temporária é apagado quando este fecha).
        const portable = process.env.PORTABLE_EXECUTABLE_FILE;
        app.relaunch(portable ? { execPath: portable, args: [] } : undefined);
        isQuitting = true;
        setTimeout(() => app.quit(), 200);
        return { ok: true, restarting: true };
      }
      if (!st || st.status !== 'ready' || !st.path || !fs.existsSync(st.path)) {
        throw new Error('A atualização ainda não está pronta.');
      }
      // copia para a pasta temporária: o script de instalação apaga o arquivo depois de aplicar
      const tmpExe = path.join(os.tmpdir(), `PulseCord-Update-${Date.now()}.exe`);
      fs.copyFileSync(st.path, tmpExe);
      launchExeUpdate(tmpExe, st.kind === 'portable' ? 'Waver-Portable.exe' : 'Waver-Setup.exe');
      return { ok: true };
    });

    ipcMain.handle('update:download-and-install', async (_event, { serverUrl, expectedSha256, installerName }) => {
      const osTmp = require('node:os').tmpdir();
      const targetExe = path.join(osTmp, `PulseCord-Update-${Date.now()}.exe`);
      const portableSelf = Boolean(process.env.PORTABLE_EXECUTABLE_FILE);
      const resp = await fetch(`${serverUrl}/api/update/installer${portableSelf ? '?kind=portable' : ''}`);
      if (!resp.ok || !resp.body) {
        throw new Error(`Não foi possível baixar o instalador do Host (HTTP ${resp.status}).`);
      }
      const servedName = resp.headers.get('x-pulsecord-installer-name') || installerName || '';
      if (portableSelf && servedName && !/portable/i.test(servedName)) {
        resp.body.cancel().catch(() => {});
        throw new Error('O Host só tem o instalador (Setup), não o Waver-Portable.exe. Peça ao Host para colocar o portable novo na pasta dist-app.');
      }
      // o .exe tem que vir assinado por quem publica o PulseCord e ser mais novo que este app
      let signed;
      try {
        signed = releaseVerify.verifyInstallerSignature(resp.headers.get('x-pulsecord-signature') || '', app.getVersion());
      } catch (err) {
        resp.body.cancel().catch(() => {});
        throw err;
      }
      if (signed.kind !== (/portable/i.test(servedName) ? 'portable' : 'setup')) {
        resp.body.cancel().catch(() => {});
        throw new Error('A assinatura não é deste instalador.');
      }
      expectedSha256 = signed.sha256;

      const total = Number(resp.headers.get('content-length') || 0);
      let loaded = 0;
      let lastTick = Date.now();
      let lastLoaded = 0;

      const out = fs.createWriteStream(targetExe);
      const hash = crypto.createHash('sha256');
      const reader = resp.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        out.write(buf);
        hash.update(buf);
        loaded += buf.length;

        const now = Date.now();
        if (now - lastTick >= 150 || loaded === total) {
          const dt = Math.max(0.05, (now - lastTick) / 1000);
          const speedMBps = Number(((loaded - lastLoaded) / dt / (1024 * 1024)).toFixed(1));
          lastTick = now;
          lastLoaded = loaded;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('update:progress', {
              percent: total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 50,
              loaded,
              total,
              speedMBps,
            });
          }
        }
      }
      await new Promise((res, rej) => {
        out.end(() => res());
        out.on('error', rej);
      });

      const actualSha = hash.digest('hex');
      if (!expectedSha256 || expectedSha256.toLowerCase() !== actualSha.toLowerCase()) {
        try { fs.unlinkSync(targetExe); } catch {}
        throw new Error('Falha na verificação de integridade (SHA-256) da atualização.');
      }

      launchExeUpdate(targetExe, installerName);
      return { ok: true };
    });

    // Local Blender .blend -> .glb converter fallback + Theme persistence
    ipcMain.handle('blender:convert-local', async (_event, { bytes, fileName }) => {
      try {
        const modUrl = pathToFileURL(path.join(__dirname, '..', 'server', 'blendConverter.js')).href;
        const { convertBlendToGlb, findBlenderBinary, inspectBlendMetadata } = await import(modUrl);
        const tmpDir = path.join(require('node:os').tmpdir(), 'pulsecord-3d');
        fs.mkdirSync(tmpDir, { recursive: true });
        const safeBase = `${Date.now()}-${path.basename(fileName || 'scene.blend').replace(/[^\w.-]/g, '_')}`;
        const inPath = path.join(tmpDir, safeBase);
        const outPath = path.join(tmpDir, `${safeBase}.glb`);
        fs.writeFileSync(inPath, Buffer.from(bytes));

        let metadata = null;
        try {
          metadata = inspectBlendMetadata(inPath);
        } catch {}

        const hasLocalBlender = Boolean(findBlenderBinary());
        if (!hasLocalBlender) {
          try { fs.unlinkSync(inPath); } catch {}
          return { glbBytes: null, metadata, hasLocalBlender: false };
        }

        await convertBlendToGlb(inPath, outPath);
        const glbBuf = fs.readFileSync(outPath);
        try { fs.unlinkSync(inPath); } catch {}
        try { fs.unlinkSync(outPath); } catch {}
        return { glbBytes: new Uint8Array(glbBuf), metadata, hasLocalBlender: true };
      } catch (err) {
        return { glbBytes: null, metadata: null, error: err?.message || 'Erro ao processar .blend.' };
      }
    });

    ipcMain.handle('theme:load', () => {
      const p = path.join(app.getPath('userData'), 'theme-config.json');
      if (!fs.existsSync(p)) return null;
      try {
        return JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch {
        return null;
      }
    });

    ipcMain.handle('theme:save', (_event, themeConfig) => {
      const p = path.join(app.getPath('userData'), 'theme-config.json');
      fs.writeFileSync(p, JSON.stringify(themeConfig || {}, null, 2), 'utf8');
      return true;
    });

    // Parsec / AnyDesk Remote Control + Native Virtual Xbox Controller (ViGEm)
    remoteController.onRumble = ({ slot, large, small }) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('rc:rumble', { slot, large, small });
      }
    };
    remoteController.onHostActivity = (active) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('rc:host-activity', { active });
      }
    };
    ipcMain.handle('rc:set-host-priority', (_event, enabled) => {
      remoteController.setHostPriority(enabled);
      return remoteController.getStatus();
    });
    remoteController.onStatusChange = (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('rc:status-changed', st);
      }
    };

    ipcMain.handle('rc:enable', () => {
      const ok = remoteController.start(activeSharedDisplayId);
      if (ok) registerEmergencyRemoteStopShortcut();
      return ok;
    });
    ipcMain.handle('rc:disable', () => {
      remoteController.stop();
      globalShortcut.unregister('CommandOrControl+Shift+Escape');
      return true;
    });
    ipcMain.handle('rc:get-status', () => remoteController.getStatus());
    ipcMain.handle('rc:set-permissions', (_event, perms) => {
      if (perms && typeof perms === 'object') {
        rcActivePermissions = {
          mouse: perms.mouse !== false,
          keyboard: perms.keyboard !== false,
          gamepad: perms.gamepad !== false,
        };
      }
      return { ...rcActivePermissions };
    });
    ipcMain.handle('rc:disconnect-gamepad', (_event, slot) => {
      remoteController.disconnectGamepad(slot ?? 0);
      return true;
    });
    ipcMain.handle('rc:retry-vigem', async () => {
      const status = await remoteController.retryViGEm();
      return { vigemStatus: status };
    });
    ipcMain.handle('rc:install-vigembus', async () => {
      try {
        // sempre um arquivo novo (nada reaproveitado da pasta temporária) e só abre se a assinatura digital for válida
        const tmpExe = path.join(os.tmpdir(), `ViGEmBus_Setup_PulseCord_${crypto.randomBytes(6).toString('hex')}.exe`);
        const url = 'https://github.com/nefarius/ViGEmBus/releases/download/v1.22.0/ViGEmBus_1.22.0_x64_x86_arm64.exe';
        const resp = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(45000) });
        if (!resp.ok) throw new Error(`Falha ao baixar driver ViGEmBus (HTTP ${resp.status}).`);
        fs.writeFileSync(tmpExe, Buffer.from(await resp.arrayBuffer()));
        const signer = await verifyAuthenticode(tmpExe);
        if (!signer.ok) {
          try { fs.unlinkSync(tmpExe); } catch {}
          throw new Error('O instalador do ViGEmBus baixado não tem assinatura digital válida; nada foi executado.');
        }
        const err = await shell.openPath(tmpExe);
        if (err) throw new Error(err);
        return { ok: true, path: tmpExe };
      } catch (err) {
        return { ok: false, error: err?.message || 'Não foi possível baixar o instalador ViGEmBus.' };
      }
    });
    ipcMain.on('rc:execute-input', (_event, evt) => {
      remoteController.handleInput(evt, rcActivePermissions);
    });

    // Global Persistent Profile (synced across all LAN servers!) & Encrypted Local DM Archive
    ipcMain.handle('profile:load', () => readEncryptedLocalJson('global-profile.enc', null));
    ipcMain.handle('profile:save', (_event, profile) => {
      writeEncryptedLocalJson('global-profile.enc', profile || {});
      lanPeerMessenger?.updateIdentity(profile || {});
      return true;
    });
    // Cópia local (cifrada e comprimida) das mensagens dos canais de servidor: abrem na hora
    const messageCache = new MessageCache({
      dir: path.join(app.getPath('userData'), 'msg-cache'),
      safeStorage,
      fallbackKey: () => getLocalVaultKey(),
    });
    ipcMain.handle('msg-cache:load', (_event, scope, channelId) => {
      try {
        return messageCache.load(String(scope || ''), String(channelId || ''));
      } catch {
        return null;
      }
    });
    ipcMain.handle('msg-cache:save', (_event, scope, channelId, messages) => {
      try {
        return messageCache.save(String(scope || ''), String(channelId || ''), messages);
      } catch {
        return false;
      }
    });
    ipcMain.handle('msg-cache:clear', () => {
      messageCache.clearAll();
      return true;
    });
    ipcMain.handle('dm-vault:load', () => readEncryptedLocalJson('dm-archive.enc', {}));
    ipcMain.handle('dm-vault:save', (_event, dmMap) => {
      writeEncryptedLocalJson('dm-archive.enc', dmMap || {});
      return true;
    });

    // Activity Detector IPC (uses persistent pulse-native-core.exe zero-spawn snapshot!)
    activityDetector = new ActivityDetector(
      app.getPath('userData'),
      (state) => {
        lanPeerMessenger?.updateIdentity({ currentActivity: state.currentActivity });
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('activity:updated', state);
        }
      },
      () => remoteController.scanProcesses()
    );
    activityDetector.start();
    ipcMain.handle('activity:get', () => activityDetector?.getState() || { currentActivity: null, recentActivities: [] });

    // Serverless LAN P2P Messenger (Private Conversations & 1-on-1 Calls without a Server)
    lanPeerMessenger = new LanPeerMessenger({
      userDataDir: app.getPath('userData'),
      onPeersUpdated: (list) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:list', list);
        }
      },
      onDmMessage: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:dm-message', data);
        }
      },
      onDmPinned: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:dm-pinned', data);
        }
      },
      onCallIncoming: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (!mainWindow.isVisible()) {
            mainWindow.show();
            mainWindow.webContents.setFrameRate(60);
          }
          mainWindow.webContents.send('lan-peers:call-incoming', data);
        }
      },
      onCallResponded: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:call-responded', data);
        }
      },
      onGroupUpdated: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:group-updated', data);
        }
      },
      onGroupMessage: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:group-message', data);
        }
      },
      onGroupPinned: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:group-pinned', data);
        }
      },
      onTrelloUpdated: (data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('lan-peers:trello-updated', data);
        }
      },
    });
    lanPeerMessenger.start().catch((err) => console.warn('[LAN P2P] Start warning:', err?.message));

    ipcMain.handle('lan-peers:self', () => lanPeerMessenger?.getSelfInfo() || null);
    ipcMain.handle('lan-peers:get', () => lanPeerMessenger?.getPeersList() || []);
    ipcMain.handle('lan-peers:scan', () => {
      lanPeerMessenger?.scanNow();
      return lanPeerMessenger?.getPeersList() || [];
    });
    ipcMain.handle('lan-peers:update-identity', (_e, id) => lanPeerMessenger?.updateIdentity(id || {}) || null);
    ipcMain.handle('lan-peers:send-dm', (_e, payload) => lanPeerMessenger.sendDm(payload));
    ipcMain.handle('lan-peers:pin-dm', (_e, payload) => lanPeerMessenger.pinDm(payload));
    ipcMain.handle('lan-peers:call-invite', (_e, payload) => lanPeerMessenger.sendCallInvite(payload));
    ipcMain.handle('lan-peers:call-respond', (_e, payload) => lanPeerMessenger.sendCallRespond(payload));
    ipcMain.handle('lan-peers:call-ticket', (_e, p) => lanPeerMessenger.requestCallTicket(p?.url, p?.room));
    ipcMain.handle('lan-peers:get-groups', () => lanPeerMessenger?.getGroupsList() || []);
    ipcMain.handle('lan-peers:save-group', (_e, g) => lanPeerMessenger.saveGroup(g));
    ipcMain.handle('lan-peers:send-group-dm', (_e, p) => lanPeerMessenger.sendGroupMessage(p));
    ipcMain.handle('lan-peers:pin-group-dm', (_e, p) => lanPeerMessenger.pinGroupMessage(p));
    ipcMain.handle('lan-peers:group-call-invite', (_e, p) => lanPeerMessenger.sendGroupCallInvite(p));
    ipcMain.handle('lan-peers:get-trello', (_e, scopeKey) => lanPeerMessenger?.getTrelloBoards(scopeKey) || []);
    ipcMain.handle('lan-peers:sync-trello', (_e, p) => lanPeerMessenger.syncTrello(p));

    // Embedded Host, Password, LAN Discovery & Tunnel IPC
    ipcMain.handle('host:start', (_event, opts) => startEmbeddedHost(opts || 3000));
    ipcMain.handle('host:stop', () => stopEmbeddedHost());
    ipcMain.handle('host:status', () => ({ ...hostState }));
    ipcMain.handle('host:set-password', async (_event, password) => {
      if (embeddedServerInstance) {
        const info = await embeddedServerInstance.setServerPassword(password || '');
        hostState.hasPassword = Boolean(info?.hasInvitePassword);
        broadcastHostState();
      }
      return { ...hostState };
    });
    ipcMain.handle('host:start-tunnel', () => startTunnel());
    ipcMain.handle('host:stop-tunnel', () => stopTunnel());
    ipcMain.handle('lan:get-servers', async () => {
      await ensureLanScanner();
      return discoveredLanServers;
    });
    ipcMain.handle('lan:scan-now', async () => {
      const scanner = await ensureLanScanner();
      scanner?.scanNow();
      return discoveredLanServers;
    });

    // Window & System Tray controls (Discord close-to-tray behavior)
    ipcMain.on('window:minimize', () => mainWindow?.minimize());
    ipcMain.on('window:maximize', () => {
      if (!mainWindow) return;
      if (mainWindow.isMaximized()) mainWindow.unmaximize();
      else mainWindow.maximize();
    });
    ipcMain.on('window:close', () => {
      if (!mainWindow) return;
      if (closeToTray && !isQuitting && process.env.PULSECORD_TEST_EXIT !== '1') {
        mainWindow.hide();
        try {
          mainWindow.webContents.setFrameRate(4);
        } catch {}
      } else {
        mainWindow.close();
      }
    });
    // Menu de imagem (clique direito): copiar/salvar sem esbarrar em CORS de sites externos
    const fetchImageBytes = async (rawUrl) => {
      const url = String(rawUrl || '');
      if (!/^(https?:|app:|data:image\/)/i.test(url)) throw new Error('Endereço de imagem não suportado.');
      const resp = await net.fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > 60 * 1024 * 1024) throw new Error('Imagem grande demais.');
      return { buf, type: resp.headers.get('content-type') || '' };
    };
    ipcMain.handle('image:copy', async (_e, url) => {
      try {
        const { buf, type } = await fetchImageBytes(url);
        const img = nativeImage.createFromBuffer(buf);
        if (!img.isEmpty()) {
          clipboard.writeImage(img);
          return { ok: true };
        }
        // GIF/WebP: o renderer converte para PNG e chama image:copy-png
        return { ok: false, dataUrl: `data:${type || 'image/png'};base64,${buf.toString('base64')}` };
      } catch (err) {
        return { ok: false, error: err?.message || 'Falha ao copiar.' };
      }
    });
    ipcMain.handle('image:copy-png', (_e, dataUrl) => {
      try {
        const img = nativeImage.createFromDataURL(String(dataUrl || ''));
        if (img.isEmpty()) return { ok: false };
        clipboard.writeImage(img);
        return { ok: true };
      } catch {
        return { ok: false };
      }
    });
    ipcMain.handle('image:save', async (_e, url, suggestedName) => {
      try {
        const { buf, type } = await fetchImageBytes(url);
        const extFromType = (type.split('/')[1] || 'png').split(';')[0].replace('jpeg', 'jpg');
        let name = String(suggestedName || 'imagem').replace(/[\\/:*?"<>|]+/g, '_').slice(0, 120) || 'imagem';
        if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += `.${extFromType}`;
        const res = await dialog.showSaveDialog(mainWindow, {
          title: 'Salvar imagem',
          defaultPath: path.join(app.getPath('downloads'), name),
        });
        if (res.canceled || !res.filePath) return { ok: false, canceled: true };
        fs.writeFileSync(res.filePath, buf);
        return { ok: true, filePath: res.filePath };
      } catch (err) {
        return { ok: false, error: err?.message || 'Falha ao salvar.' };
      }
    });

    ipcMain.on('ptt:set-key', (_e, code) => {
      pttKeyCode = typeof code === 'string' && code ? code : null;
    });
    ipcMain.handle('app:get-close-to-tray', () => closeToTray);
    ipcMain.handle('app:set-close-to-tray', (_e, enabled) => {
      closeToTray = Boolean(enabled);
      writeAppPrefs({ closeToTray });
      return closeToTray;
    });
    ipcMain.on('app:quit', () => {
      isQuitting = true;
      app.quit();
    });

    ensureLanScanner();
    createTray();
    createWindow();
    startGithubUpdater();
    desktopIntegration = setupDesktopIntegration({
      getWindow: () => mainWindow,
      getActivityDetector: () => activityDetector,
      showWindow: () => {
        if (!mainWindow || mainWindow.isDestroyed()) createWindow();
        if (!mainWindow.isVisible()) mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.webContents.setFrameRate(60);
        mainWindow.focus();
      },
      iconPath: fs.existsSync(path.join(__dirname, 'icon.ico')) ? path.join(__dirname, 'icon.ico') : path.join(__dirname, 'icon.png'),
    });
    desktopIntegration.handleArgv(process.argv);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else mainWindow?.show();
    });
  });

  app.on('before-quit', (event) => {
    // o servidor em processo separado grava o banco antes de fechar (senão as últimas mensagens se perderiam)
    if (embeddedServerInstance?.isUtility && !hostQuitFlushed) {
      hostQuitFlushed = true;
      event.preventDefault();
      isQuitting = true;
      const inst = embeddedServerInstance;
      Promise.race([inst.stop(), new Promise((r) => setTimeout(r, 4000))]).finally(() => app.quit());
      return;
    }
    isQuitting = true;
    // garante que localStorage (sessão, servidores salvos, ajustes) chegou no disco antes de sair
    try {
      session.defaultSession.flushStorageData();
    } catch {}
    processLoopback.stop();
    remoteController.shutdown();
    globalShortcut.unregisterAll();
    activityDetector?.stop();
    stopTunnel();
    lanScanner?.stop();
    lanScanner = null;
    lanPeerMessenger?.stop().catch(() => {});
    lanPeerMessenger = null;
    try {
      tray?.destroy();
    } catch {}
    tray = null;
    if (embeddedServerInstance) {
      embeddedServerInstance.stop().catch(() => {});
      embeddedServerInstance = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && (!closeToTray || isQuitting || process.env.PULSECORD_TEST_EXIT === '1')) {
      app.quit();
    }
  });
}
