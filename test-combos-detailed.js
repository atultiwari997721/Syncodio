const { app } = require('electron');
const portAudio = require('naudiodon');

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  console.log('Detailed Combo Testing...');

  const combinations = [
    { name: 'TWS (5) + Speakers (6)', devA: 5, devB: 6 },
    { name: 'Airdopes (7) + Speakers (6)', devA: 7, devB: 6 }
  ];

  for (const combo of combinations) {
    console.log(`\n--- Testing: ${combo.name} ---`);
    let streamA = null;
    let streamB = null;
    try {
      console.log(`Creating Stream A (Device ${combo.devA})...`);
      streamA = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: 44100,
          deviceId: combo.devA,
          closeOnError: true
        }
      });
      console.log('Stream A created.');

      console.log(`Creating Stream B (Device ${combo.devB})...`);
      streamB = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: 44100,
          deviceId: combo.devB,
          closeOnError: true
        }
      });
      console.log('Stream B created.');

      console.log('Starting Stream A...');
      streamA.start();
      console.log('Stream A started.');

      console.log('Starting Stream B...');
      streamB.start();
      console.log('Stream B started.');

      console.log('SUCCESS!');
      streamA.quit();
      streamB.quit();
    } catch (e) {
      console.error(`ERROR: ${e.message}\nStack: ${e.stack}`);
      if (streamA) { try { streamA.quit(); } catch(err){} }
      if (streamB) { try { streamB.quit(); } catch(err){} }
    }

    await delay(3000);
  }

  app.quit();
});
