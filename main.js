const { app, BrowserWindow, ipcMain, desktopCapturer } = require('electron');
const path = require('path');

let mainWindow = null;
let hybridRunning = false;

// Delay AudioEngine loading until app is ready to avoid any initialization issues
let audioEngine = null;

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 900,
    height: 700,
    minWidth: 800,
    minHeight: 650,
    title: 'Syncodio',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#0f172a',
      symbolColor: '#f8fafc',
      height: 38
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    },
    show: false,
    backgroundColor: '#0f172a'
  });

  const fs = require('fs');
  const distPath = path.join(__dirname, 'dist/index.html');

  if (fs.existsSync(distPath)) {
    mainWindow.loadFile(distPath);
  } else {
    mainWindow.loadURL('http://localhost:5173');
  }

  mainWindow.webContents.openDevTools({ mode: 'detach' });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    if (audioEngine) audioEngine.stop();
  });
};

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('use-angle', 'gl');
app.commandLine.appendSwitch('disable-gpu-sandbox');

app.on('ready', () => {
  // Initialize AudioEngine after app is ready
  const AudioEngine = require('./src/backend/audioEngine');
  audioEngine = new AudioEngine();

  const { session } = require('electron');
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    console.log('[Main] Display media request received.');
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then((sources) => {
      const screenSource = sources.find(
        (s) => s.name === 'Entire Screen' || s.id.startsWith('screen:')
      ) || sources[0];
      if (!screenSource) {
        callback({ error: 'No screen source found' });
        return;
      }
      callback({ video: screenSource, audio: 'loopback-with-mute' });
    }).catch((err) => {
      console.error('[Main] Failed to get display sources:', err);
      callback({ error: err.message });
    });
  });

  ipcMain.handle('get-audio-devices', async () => {
    const devices = audioEngine.getDevices();
    return { outputs: devices.outputs, hasLoopback: devices.loopbacks.length > 0 };
  });

  ipcMain.handle('start-dual-stream', async (event, deviceIdA, deviceIdB) => {
    try {
      return audioEngine.start(deviceIdA, deviceIdB);
    } catch (error) {
      console.error('Error in start-dual-stream:', error);
      throw error;
    }
  });

  ipcMain.handle('stop-stream', async () => {
    try {
      hybridRunning = false;
      audioEngine.stop();
      return true;
    } catch (error) {
      console.error('Error in stop-stream:', error);
      throw error;
    }
  });

  ipcMain.handle('get-sync-health', async () => {
    return audioEngine.getHealth();
  });

  ipcMain.handle('get-desktop-source-id', async () => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      const screenSource = sources.find(
        (s) => s.name === 'Entire Screen' || s.id.startsWith('screen:')
      );
      return screenSource ? screenSource.id : null;
    } catch (error) {
      console.error('Error in get-desktop-source-id:', error);
      return null;
    }
  });

  ipcMain.handle('start-hybrid-stream', async (event, deviceIdA, deviceIdB) => {
    try {
      const res = audioEngine.startHybrid(deviceIdA, deviceIdB);
      hybridRunning = true;
      return res;
    } catch (error) {
      console.error('Error in start-hybrid-stream:', error);
      throw error;
    }
  });

  let mainChunkCount = 0;
  ipcMain.on('send-audio-chunk', (event, chunkArrayBuffer) => {
    if (hybridRunning) {
      mainChunkCount++;
      if (mainChunkCount <= 5 || mainChunkCount % 100 === 0) {
        console.log(`[Main IPC] Chunk #${mainChunkCount} received`);
      }

      let buf;
      if (Buffer.isBuffer(chunkArrayBuffer)) {
        buf = chunkArrayBuffer;
      } else if (chunkArrayBuffer instanceof ArrayBuffer) {
        buf = Buffer.from(chunkArrayBuffer);
      } else if (ArrayBuffer.isView(chunkArrayBuffer)) {
        buf = Buffer.from(chunkArrayBuffer.buffer, chunkArrayBuffer.byteOffset, chunkArrayBuffer.byteLength);
      } else if (chunkArrayBuffer && typeof chunkArrayBuffer === 'object') {
        buf = Buffer.from(chunkArrayBuffer.buffer || chunkArrayBuffer);
      } else {
        buf = Buffer.from(chunkArrayBuffer || []);
      }

      audioEngine.writeHybridChunk(buf);
    }
  });

  ipcMain.handle('set-volume', async (event, volA, volB) => {
    audioEngine.setVolume(volA, volB);
    return true;
  });

  createWindow();
});

app.on('window-all-closed', () => {
  if (audioEngine) audioEngine.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow();
  }
});

app.on('will-quit', () => {
  if (audioEngine) audioEngine.stop();
});
