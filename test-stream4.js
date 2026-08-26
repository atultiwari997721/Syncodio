const { app } = require('electron');
const portAudio = require('naudiodon');

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  console.log('Testing opening Device 5 and Device 7 with 1000ms delay...');

  let streamA = null;
  let streamB = null;

  try {
    console.log('Creating and starting stream A (Device 5)...');
    streamA = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 44100,
        deviceId: 5,
        closeOnError: true
      }
    });
    streamA.start();
    console.log('Stream A started successfully!');

    console.log('Waiting 1000ms...');
    await delay(1000);

    console.log('Creating and starting stream B (Device 7)...');
    streamB = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 44100,
        deviceId: 7,
        closeOnError: true
      }
    });
    streamB.start();
    console.log('Stream B started successfully!');

    console.log('Both streams successfully started with delay!');
    
    await delay(1000);
    streamA.quit();
    streamB.quit();
  } catch (err) {
    console.error('Error during delayed start:', err);
    if (streamA) {
      try { streamA.quit(); } catch(e){}
    }
    if (streamB) {
      try { streamB.quit(); } catch(e){}
    }
  }

  app.quit();
});
