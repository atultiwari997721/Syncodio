const { app } = require('electron');
const portAudio = require('naudiodon');

app.whenReady().then(() => {
  console.log('Testing opening stream to MME Device 7 (Headphones Airdopes 170)...');

  try {
    const stream = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 44100,
        deviceId: 7,
        closeOnError: true
      }
    });
    stream.start();
    console.log('Successfully opened and started Device 7 stream!');
    stream.quit();
  } catch (err) {
    console.error('Error opening Device 7 stream:', err);
  }

  // Also try with channelCount 8
  try {
    console.log('Trying with channelCount: 8...');
    const stream = new portAudio.AudioIO({
      outOptions: {
        channelCount: 8,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 44100,
        deviceId: 7,
        closeOnError: true
      }
    });
    stream.start();
    console.log('Successfully opened with channelCount 8!');
    stream.quit();
  } catch (err) {
    console.error('Error with channelCount 8:', err);
  }

  // Also try with WASAPI equivalent (device 10)
  try {
    console.log('Trying WASAPI Device 10...');
    const stream = new portAudio.AudioIO({
      outOptions: {
        channelCount: 2,
        sampleFormat: portAudio.SampleFormat16Bit,
        sampleRate: 48000,
        deviceId: 10,
        closeOnError: true
      }
    });
    stream.start();
    console.log('Successfully opened WASAPI Device 10!');
    stream.quit();
  } catch (err) {
    console.error('Error with WASAPI Device 10:', err);
  }

  app.quit();
});
