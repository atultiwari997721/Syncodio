const portAudio = require('naudiodon');

console.log('Querying all audio devices...');
const devices = portAudio.getDevices();

const wasapiOutputs = devices.filter(
  d => d.hostAPIName === 'Windows WASAPI' && d.maxOutputChannels > 0
);

console.log(`Found ${wasapiOutputs.length} WASAPI Output devices:`);
wasapiOutputs.forEach(d => {
  console.log(`ID: ${d.id}, Name: ${d.name}, Rate: ${d.defaultSampleRate}`);
});

if (wasapiOutputs.length === 0) {
  console.log('No WASAPI output devices found.');
  process.exit(0);
}

// Select the first WASAPI output device (typically Speakers or Headphones)
const targetDevice = wasapiOutputs[0];
console.log(`\nAttempting to open WASAPI Loopback capture on Device ID: ${targetDevice.id} ("${targetDevice.name}")...`);

try {
  const stream = new portAudio.AudioIO({
    inOptions: {
      channelCount: 2,
      sampleFormat: portAudio.SampleFormat16Bit,
      sampleRate: targetDevice.defaultSampleRate || 48000,
      deviceId: targetDevice.id,
      loopback: true // Check if this property is supported/recognized
    }
  });

  console.log('Stream instantiated. Attempting to start...');
  stream.start();
  console.log('SUCCESS: Native WASAPI Loopback stream started successfully!');
  
  let chunksReceived = 0;
  stream.on('data', (chunk) => {
    chunksReceived++;
    if (chunksReceived <= 5) {
      console.log(`Received chunk #${chunksReceived}, length=${chunk.length}`);
    }
    if (chunksReceived === 5) {
      console.log('Capture test successful. Stopping stream...');
      stream.quit();
      console.log('Test completed.');
      process.exit(0);
    }
  });

  // Keep alive for a bit
  setTimeout(() => {
    if (chunksReceived === 0) {
      console.log('No data received after 3 seconds. Stopping...');
      stream.quit();
      process.exit(1);
    }
  }, 3000);

} catch (err) {
  console.error('FAILED to start native WASAPI Loopback:', err.message);
  console.error(err.stack);
  process.exit(1);
}
