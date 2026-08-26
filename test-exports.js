const portAudio = require('naudiodon');
console.log('NAUDIODON EXPORTS:', Object.keys(portAudio));
try {
  const hostAPIs = portAudio.getHostAPIs();
  console.log('HOST APIS:', hostAPIs);
} catch (e) {
  console.log('getHostAPIs error:', e.message);
}
process.exit(0);
