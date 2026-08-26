const { app } = require('electron');
const portAudio = require('naudiodon');

app.whenReady().then(() => {
  console.log('Testing WASAPI and WDM-KS combinations...');

  // 1. WASAPI Device 8 (TWS) at different sample rates
  const rates = [44100, 48000];
  for (const rate of rates) {
    try {
      console.log(`Trying WASAPI Device 8 (TWS) at ${rate}Hz...`);
      const stream = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: rate,
          deviceId: 8,
          closeOnError: true
        }
      });
      stream.start();
      console.log(`  SUCCESS at ${rate}Hz!`);
      stream.quit();
    } catch (e) {
      console.log(`  Failed at ${rate}Hz: ${e.message}`);
    }
  }

  // 2. WASAPI Device 10 (Airdopes 170) at different sample rates
  for (const rate of rates) {
    try {
      console.log(`Trying WASAPI Device 10 (Airdopes) at ${rate}Hz...`);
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
      console.log(`  SUCCESS at ${rate}Hz!`);
      stream.quit();
    } catch (e) {
      console.log(`  Failed at ${rate}Hz: ${e.message}`);
    }
  }

  // 3. WDM-KS Device 18 (TWS)
  try {
    console.log('Trying WDM-KS Device 18 (TWS) at 48000Hz...');
    const stream = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 48000,
        deviceId: 18,
        closeOnError: true
      }
    });
    stream.start();
    console.log('  SUCCESS for WDM-KS 18!');
    stream.quit();
  } catch (e) {
    console.log(`  Failed WDM-KS 18: ${e.message}`);
  }

  // 4. WDM-KS Device 26 (Airdopes)
  try {
    console.log('Trying WDM-KS Device 26 (Airdopes) at 48000Hz...');
    const stream = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 48000,
        deviceId: 26,
        closeOnError: true
      }
    });
    stream.start();
    console.log('  SUCCESS for WDM-KS 26!');
    stream.quit();
  } catch (e) {
    console.log(`  Failed WDM-KS 26: ${e.message}`);
  }

  app.quit();
});
