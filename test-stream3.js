const { app } = require('electron');
const portAudio = require('naudiodon');

app.whenReady().then(() => {
  console.log('Testing opening Device 5 and Device 7 SIMULTANEOUSLY...');

  let streamA = null;
  let streamB = null;

  try {
    console.log('Creating stream A (Device 5)...');
    streamA = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 44100,
        deviceId: 5,
        closeOnError: true
      }
    });

    console.log('Creating stream B (Device 7)...');
    streamB = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 44100,
        deviceId: 7,
        closeOnError: true
      }
    });

    console.log('Starting stream A...');
    streamA.start();

    console.log('Starting stream B...');
    streamB.start();

    console.log('Both streams successfully started!');

    streamA.quit();
    streamB.quit();
  } catch (err) {
    console.error('Error during simultaneous start:', err);
    if (streamA) {
      try { streamA.quit(); } catch(e){}
    }
    if (streamB) {
      try { streamB.quit(); } catch(e){}
    }
  }

  app.quit();
});
