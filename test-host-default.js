const portAudio = require('naudiodon');
const hostAPIs = portAudio.getHostAPIs();
const devices = portAudio.getDevices();

const wasapiHost = hostAPIs.HostAPIs.find(h => h.name === 'Windows WASAPI');
if (wasapiHost) {
  const defaultOutId = wasapiHost.defaultOutput;
  const defaultInId = wasapiHost.defaultInput;
  const outDev = devices.find(d => d.id === defaultOutId);
  const inDev = devices.find(d => d.id === defaultInId);
  console.log('WASAPI Default Output ID:', defaultOutId, outDev ? outDev.name : 'Not Found');
  console.log('WASAPI Default Input ID:', defaultInId, inDev ? inDev.name : 'Not Found');
} else {
  console.log('WASAPI host API not found');
}
process.exit(0);
