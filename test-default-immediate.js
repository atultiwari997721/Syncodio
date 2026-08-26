const portAudio = require('naudiodon');
try {
  console.log('GETTING DEVICES...');
  const devices = portAudio.getDevices();
  console.log('DEVICES LEN:', devices.length);
  console.log('GETTING DEFAULT...');
  const defaultIndex = portAudio.getDefaultOutputDevice();
  console.log('DEFAULT IS:', defaultIndex);
} catch (e) {
  console.log('ERROR:', e.message);
}
process.exit(0);
