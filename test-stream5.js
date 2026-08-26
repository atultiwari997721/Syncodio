const { app } = require('electron');
const portAudio = require('naudiodon');

app.whenReady().then(() => {
  console.log('Testing opening Device 7 with different parameters...');

  const rates = [44100, 48000, 32000, 16000, 8000];
  
  for (const rate of rates) {
    try {
      console.log(`Trying MME Device 7 at ${rate}Hz...`);
      const stream = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: rate,
          deviceId: 7,
          closeOnError: true
        }
      });
      stream.start();
      console.log(`  SUCCESS MME at ${rate}Hz!`);
      stream.quit();
    } catch (e) {
      console.log(`  Failed MME at ${rate}Hz: ${e.message}`);
    }
  }

  // Try WASAPI Device 10 at 48000Hz and 44100Hz
  for (const rate of [48000, 44100]) {
    try {
      console.log(`Trying WASAPI Device 10 at ${rate}Hz...`);
      const stream = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: rate,
          deviceId: 10,
          closeOnError: true
        }
      });
      stream.start();
      console.log(`  SUCCESS WASAPI at ${rate}Hz!`);
      stream.quit();
    } catch (e) {
      console.log(`  Failed WASAPI at ${rate}Hz: ${e.message}`);
    }
  }

  app.quit();
});
