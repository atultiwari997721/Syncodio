const { app } = require('electron');
const portAudio = require('naudiodon');

const delay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  console.log('Testing various dual-stream combinations with a 5-second cooldown delay...');

  const combinations = [
    { name: 'TWS (5) + Speakers (6)', devA: 5, devB: 6 },
    { name: 'Airdopes (7) + Speakers (6)', devA: 7, devB: 6 },
    { name: 'TWS (5) + Airdopes (7)', devA: 5, devB: 7 }
  ];

  for (const combo of combinations) {
    console.log(`\n--- Testing Combo: ${combo.name} ---`);
    let streamA = null;
    let streamB = null;
    try {
      streamA = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: 44100,
          deviceId: combo.devA,
          closeOnError: true
        }
      });
      streamB = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: 44100,
          deviceId: combo.devB,
          closeOnError: true
        }
      });

      streamA.start();
      streamB.start();
      console.log(`  SUCCESS: Both streams started for ${combo.name}!`);

      streamA.quit();
      streamB.quit();
    } catch (e) {
      console.log(`  FAILED: ${e.message}`);
      if (streamA) { try { streamA.quit(); } catch(err){} }
      if (streamB) { try { streamB.quit(); } catch(err){} }
    }

    console.log('Cooldown: Waiting 5 seconds...');
    await delay(5000);
  }

  app.quit();
});
