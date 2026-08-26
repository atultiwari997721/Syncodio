const { app } = require('electron');
const portAudio = require('naudiodon');

app.whenReady().then(() => {
  try {
    const defaultIndex = portAudio.getDefaultOutputDevice();
    const devices = portAudio.getDevices();
    const dev = devices.find(d => d.id === defaultIndex);
    console.log('DEFAULT_DEVICE_RESULT:', defaultIndex, dev ? dev.name : 'Unknown');
  } catch (err) {
    console.error('Error getting default device:', err);
  }
  app.quit();
});
