const { app } = require('electron');
const portAudio = require('naudiodon');
const fs = require('fs');

app.whenReady().then(() => {
  try {
    const devices = portAudio.getDevices();
    fs.writeFileSync('devices_list.json', JSON.stringify(devices, null, 2), 'utf-8');
    console.log('Successfully wrote devices to devices_list.json');
  } catch (err) {
    console.error('Error writing devices:', err);
  } finally {
    app.quit();
  }
});
