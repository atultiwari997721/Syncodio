/**
 * audioEngine.js
 * 
 * Core audio capture and routing logic.
 * Intercepts default Windows audio via WASAPI Loopback and streams it
 * to two distinct output devices with real-time drift correction.
 */

const portAudio = require('naudiodon');
const DSPSync = require('./dspSync');

class AudioEngine {
  constructor() {
    this.captureStream = null;
    this.outputStreamA = null;
    this.outputStreamB = null;
    this.syncManager = null;
    this.isRunning = false;
    
    this.sampleRate = 44100; // Standard MME/Bluetooth sample rate
    this.deviceIdA = null;
    this.deviceIdB = null;
    this.volumeA = 1.0;
    this.volumeB = 1.0;

    this.statusA = 'idle'; // 'idle' | 'running' | 'failed'
    this.statusB = 'idle'; // 'idle' | 'running' | 'failed'
    this.errorA = null;
    this.errorB = null;
    this.preBuffer = [];
    this.preBufferFilled = false;
    this.writeCount = 0;
  }

  /**
   * Queries and returns Windows MME playback devices.
   */
  getDevices() {
    try {
      const allDevices = portAudio.getDevices();
      
      // Filter MME output devices (exclude virtual sound mapper)
      const outputs = allDevices.filter(
        (dev) => dev.hostAPIName === 'MME' && 
                 dev.maxOutputChannels > 0 && 
                 !dev.name.includes('Mapper')
      );

      return {
        outputs: outputs.map((d) => ({ id: d.id, name: d.name, rate: d.defaultSampleRate })),
        loopbacks: [], // We use Hybrid desktopCapturer loopback
        all: allDevices
      };
    } catch (error) {
      console.error('Failed to query audio devices:', error);
      return { outputs: [], loopbacks: [], all: [] };
    }
  }

  /**
   * Resolves a device index dynamically from name or ID against active MME devices.
   */
  resolveDeviceId(identifier) {
    if (identifier === null || identifier === undefined) return null;
    try {
      const allDevices = portAudio.getDevices();
      const mmeDevices = allDevices.filter(
        (d) => d.hostAPIName === 'MME' && d.maxOutputChannels > 0 && !d.name.includes('Mapper')
      );

      const identStr = String(identifier).trim();

      // If it is a string representing a name
      if (isNaN(Number(identStr))) {
        // 1. Exact match
        let match = mmeDevices.find(d => d.name === identStr);
        if (match) return match.id;

        // 2. Clean match (remove non-ASCII, spaces)
        const clean = (s) => s.replace(/[^\x20-\x7E]/g, '').trim().toLowerCase();
        const cleanIdent = clean(identStr);
        match = mmeDevices.find(d => clean(d.name) === cleanIdent);
        if (match) return match.id;

        // 3. Substring match
        match = mmeDevices.find(d => d.name.toLowerCase().includes(identStr.toLowerCase()) || identStr.toLowerCase().includes(d.name.toLowerCase()));
        if (match) return match.id;
      } else {
        // If it is an ID index
        const numId = parseInt(identStr, 10);
        // Verify it is a valid MME device
        const match = mmeDevices.find(d => d.id === numId);
        if (match) return match.id;

        // Fallback to check if it's any active output device
        const anyMatch = allDevices.find(d => d.id === numId && d.maxOutputChannels > 0);
        if (anyMatch) return anyMatch.id;
      }
    } catch (e) {
      console.error('Error resolving device ID:', e);
    }
    return null;
  }

  /**
   * Sets the output volumes (0.0 to 1.0)
   */
  setVolume(volA, volB) {
    this.volumeA = Math.max(0.0, Math.min(1.0, parseFloat(volA)));
    this.volumeB = Math.max(0.0, Math.min(1.0, parseFloat(volB)));
    console.log(`Volume scaled: Device A = ${this.volumeA.toFixed(2)}, Device B = ${this.volumeB.toFixed(2)}`);
  }

  /**
   * Multiplies PCM samples by volume coefficient.
   */
  applyVolume(buffer, volume) {
    if (volume === 1.0) return buffer;
    if (volume <= 0.0) return Buffer.alloc(buffer.length);

    const output = Buffer.allocUnsafe(buffer.length);
    const len = buffer.length;
    for (let i = 0; i < len; i += 2) {
      const sample = buffer.readInt16LE(i);
      const scaled = Math.round(sample * volume);
      output.writeInt16LE(Math.max(-32768, Math.min(32767, scaled)), i);
    }
    return output;
  }

  /**
   * Starts the dual-streaming capture and playback engine.
   * 
   * @param {number} deviceIdA - PortAudio hardware index for Device A
   * @param {number} deviceIdB - PortAudio hardware index for Device B
   */
  start(deviceIdA, deviceIdB) {
    if (this.isRunning) {
      this.stop();
    }

    const resolvedA = this.resolveDeviceId(deviceIdA);
    const resolvedB = this.resolveDeviceId(deviceIdB);

    if (resolvedA === null || resolvedB === null) {
      throw new Error(`Device resolution failed. Device A resolved to ${resolvedA}, Device B resolved to ${resolvedB}. Ensure devices are connected.`);
    }

    this.deviceIdA = resolvedA;
    this.deviceIdB = resolvedB;

    const devices = this.getDevices();
    
    // Find a suitable loopback device to intercept system audio
    // Usually we pick the first available loopback device
    const targetLoopback = devices.loopbacks[0];
    if (!targetLoopback) {
      throw new Error('No Windows WASAPI Loopback device found. Ensure default sound output is enabled.');
    }

    // Match sample rate with the system loopback default sample rate if possible
    this.sampleRate = targetLoopback.rate || 48000;
    
    // Initialize the synchronization manager
    this.syncManager = new DSPSync(this.sampleRate);

    console.log(`Starting engine: Loopback Device ID ${targetLoopback.id} (${targetLoopback.name}) at ${this.sampleRate}Hz`);
    console.log(`Streaming to Output A: ${this.deviceIdA}, Output B: ${this.deviceIdB}`);

    this.statusA = 'failed';
    this.statusB = 'failed';
    this.errorA = null;
    this.errorB = null;

    // 1. Try to open Output Stream A (Earbud/Device 1)
    try {
      this.outputStreamA = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: this.sampleRate,
          deviceId: this.deviceIdA,
          maxQueue: 8, // Safety queue size for Bluetooth latency cushion
          closeOnError: false
        }
      });
      this.outputStreamA.on('error', (err) => {
        console.error('Output Stream A Error:', err);
      });
      this.outputStreamA.start();
      this.statusA = 'running';
    } catch (err) {
      console.error('Failed to start Output A:', err);
      this.statusA = 'failed';
      this.errorA = err.message || String(err);
      this.outputStreamA = null;
    }

    // 2. Try to open Output Stream B (Earbud/Device 2)
    try {
      this.outputStreamB = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: this.sampleRate,
          deviceId: this.deviceIdB,
          maxQueue: 8,
          closeOnError: false
        }
      });
      this.outputStreamB.on('error', (err) => {
        console.error('Output Stream B Error:', err);
      });
      this.outputStreamB.start();
      this.statusB = 'running';
    } catch (err) {
      console.error('Failed to start Output B:', err);
      this.statusB = 'failed';
      this.errorB = err.message || String(err);
      this.outputStreamB = null;
    }

    // Verify at least one device started
    if (this.statusA !== 'running' && this.statusB !== 'running') {
      this.stop();
      throw new Error(`Both output devices failed to start.\nDevice A: ${this.errorA}\nDevice B: ${this.errorB}`);
    }

    try {
      // 3. Open the WASAPI Loopback capture input stream
      this.captureStream = new portAudio.AudioIO({
        inOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: this.sampleRate,
          deviceId: targetLoopback.id,
          closeOnError: false
        }
      });

      this.captureStream.on('error', (err) => console.error('Capture Stream Error:', err));

      // 4. Connect streams and pipe data
      this.captureStream.on('data', (chunk) => {
        if (!this.isRunning) return;

        const lenA = this.outputStreamA ? this.outputStreamA.writableLength : 0;
        const lenB = this.outputStreamB ? this.outputStreamB.writableLength : 0;

        // Safeguard: If a device hangs or queue fills to >1.5s of buffer, empty it or skip to avoid massive lag
        const maxSafetyQueueBytes = this.sampleRate * 4 * 1.5; // ~1.5 seconds of audio buffer
        if (lenA > maxSafetyQueueBytes || lenB > maxSafetyQueueBytes) {
          console.warn('Queue threshold exceeded. Resetting streams to prevent lag spike.');
          return;
        }

        // Apply DSP sync logic
        let { chunkA, chunkB } = this.syncManager.process(chunk, lenA, lenB);

        // Apply volume scaling
        chunkA = this.applyVolume(chunkA, this.volumeA);
        chunkB = this.applyVolume(chunkB, this.volumeB);

        // Render to physical hardware devices
        if (this.outputStreamA && this.outputStreamA.writable && this.statusA === 'running') {
          this.outputStreamA.write(chunkA);
        }
        if (this.outputStreamB && this.outputStreamB.writable && this.statusB === 'running') {
          this.outputStreamB.write(chunkB);
        }
      });

      this.captureStream.start();
      this.isRunning = true;
      console.log(`Syncodio Audio Engine running successfully. Device A: ${this.statusA}, Device B: ${this.statusB}`);
    } catch (err) {
      this.stop();
      throw err;
    }

    return {
      statusA: this.statusA,
      statusB: this.statusB,
      errorA: this.errorA,
      errorB: this.errorB
    };
  }

  /**
   * Starts the dual output rendering engine without loopback capture (for Hybrid mode).
   * 
   * @param {number} deviceIdA - PortAudio hardware index for Device A
   * @param {number} deviceIdB - PortAudio hardware index for Device B
   */
  startHybrid(deviceIdA, deviceIdB) {
    if (this.isRunning) {
      this.stop();
    }

    const resolvedA = this.resolveDeviceId(deviceIdA);
    const resolvedB = this.resolveDeviceId(deviceIdB);

    if (resolvedA === null || resolvedB === null) {
      throw new Error(`Device resolution failed. Device A resolved to ${resolvedA}, Device B resolved to ${resolvedB}. Ensure devices are connected.`);
    }

    this.deviceIdA = resolvedA;
    this.deviceIdB = resolvedB;

    this.sampleRate = 44100; // Force standard MME rate
    this.syncManager = new DSPSync(this.sampleRate);
    this.preBuffer = [];
    this.preBufferFilled = false;
    this.writeCount = 0;

    console.log(`Starting hybrid output engine. Streaming to Output A: ${this.deviceIdA}, Output B: ${this.deviceIdB}`);

    this.statusA = 'failed';
    this.statusB = 'failed';
    this.errorA = null;
    this.errorB = null;

    // 1. Open Output Stream A
    try {
      this.outputStreamA = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: this.sampleRate,
          deviceId: this.deviceIdA,
          maxQueue: 8,
          closeOnError: false
        }
      });
      this.outputStreamA.on('error', (err) => {
        console.error('Output Stream A Error:', err);
      });
      this.outputStreamA.start();
      this.statusA = 'running';
    } catch (err) {
      console.error('Failed to start Output A:', err);
      this.statusA = 'failed';
      this.errorA = err.message || String(err);
      this.outputStreamA = null;
    }

    // 2. Open Output Stream B
    try {
      this.outputStreamB = new portAudio.AudioIO({
        outOptions: {
          channelCount: 2,
          sampleFormat: portAudio.SampleFormat16Bit,
          sampleRate: this.sampleRate,
          deviceId: this.deviceIdB,
          maxQueue: 8,
          closeOnError: false
        }
      });
      this.outputStreamB.on('error', (err) => {
        console.error('Output Stream B Error:', err);
      });
      this.outputStreamB.start();
      this.statusB = 'running';
    } catch (err) {
      console.error('Failed to start Output B:', err);
      this.statusB = 'failed';
      this.errorB = err.message || String(err);
      this.outputStreamB = null;
    }

    if (this.statusA !== 'running' && this.statusB !== 'running') {
      this.stop();
      throw new Error(`Both output devices failed to start.\nDevice A: ${this.errorA}\nDevice B: ${this.errorB}`);
    }

    this.isRunning = true;
    console.log(`Syncodio Hybrid Output Engine running successfully. Device A: ${this.statusA}, Device B: ${this.statusB}`);

    return {
      statusA: this.statusA,
      statusB: this.statusB,
      errorA: this.errorA,
      errorB: this.errorB
    };
  }

  /**
   * Receives a raw PCM chunk from the IPC channel and routes it to both outputs with drift correction.
   * 
   * @param {Buffer} chunk - Interleaved stereo 16-bit PCM chunk from frontend
   */
  writeHybridChunk(chunk) {
    if (!this.isRunning) return;

    if (!this.writeCount) this.writeCount = 0;
    this.writeCount++;

    if (!this.preBuffer) this.preBuffer = [];
    
    if (!this.preBufferFilled) {
      this.preBuffer.push(chunk);
      if (this.writeCount % 5 === 0 || this.preBuffer.length <= 6) {
        console.log(`[AudioEngine] Pre-buffering hybrid chunk #${this.writeCount}, size: ${this.preBuffer.length}/6`);
      }
      if (this.preBuffer.length >= 6) { // 6 chunks = ~128ms safety cushion to match 120ms target queue size
        this.preBufferFilled = true;
        console.log(`[AudioEngine] Pre-buffer filled. Flushing ${this.preBuffer.length} chunks to output streams...`);
        for (const buf of this.preBuffer) {
          this.writeToOutputDevices(buf);
        }
        this.preBuffer = [];
      }
      return;
    }

    this.writeToOutputDevices(chunk);
  }

  /**
   * Writes the PCM buffer to physical hardware streams with DSP sync and volume scaling.
   */
  writeToOutputDevices(chunk) {
    const lenA = this.outputStreamA ? this.outputStreamA.writableLength : 0;
    const lenB = this.outputStreamB ? this.outputStreamB.writableLength : 0;

    const maxSafetyQueueBytes = this.sampleRate * 4 * 1.5;
    if (lenA > maxSafetyQueueBytes || lenB > maxSafetyQueueBytes) {
      if (this.writeCount % 100 === 0) {
        console.warn(`[AudioEngine] Hybrid output queue overflow (lenA=${lenA}, lenB=${lenB}). Skipping frames.`);
      }
      return;
    }

    // Check if the chunk contains actual sound or only silence (zeros)
    let hasSound = false;
    for (let i = 0; i < chunk.length - 1; i += 2) {
      if (chunk.readInt16LE(i) !== 0) {
        hasSound = true;
        break;
      }
    }

    if (this.writeCount <= 5 || this.writeCount % 100 === 0) {
      console.log(`[AudioEngine] writeToOutputDevices #${this.writeCount}: chunk length=${chunk.length}, queueA=${lenA}, queueB=${lenB}, hasSound=${hasSound}`);
    }

    let { chunkA, chunkB } = this.syncManager.process(chunk, lenA, lenB);

    // Apply volume controls
    chunkA = this.applyVolume(chunkA, this.volumeA);
    chunkB = this.applyVolume(chunkB, this.volumeB);

    if (this.outputStreamA && this.outputStreamA.writable && this.statusA === 'running') {
      this.outputStreamA.write(chunkA);
    }
    if (this.outputStreamB && this.outputStreamB.writable && this.statusB === 'running') {
      this.outputStreamB.write(chunkB);
    }
  }

  /**
   * Safely stops capture and playback streams, releasing hardware resources.
   */
  stop() {
    console.log('Stopping Audio Engine...');
    this.isRunning = false;
    this.statusA = 'idle';
    this.statusB = 'idle';
    this.errorA = null;
    this.errorB = null;
    this.preBuffer = [];
    this.preBufferFilled = false;

    try {
      if (this.captureStream) {
        this.captureStream.quit();
        this.captureStream = null;
      }
    } catch (e) {
      console.error('Error stopping capture stream:', e);
    }

    try {
      if (this.outputStreamA) {
        this.outputStreamA.quit();
        this.outputStreamA = null;
      }
    } catch (e) {
      console.error('Error stopping output stream A:', e);
    }

    try {
      if (this.outputStreamB) {
        this.outputStreamB.quit();
        this.outputStreamB = null;
      }
    } catch (e) {
      console.error('Error stopping output stream B:', e);
    }

    this.syncManager = null;
    console.log('Syncodio Audio Engine stopped successfully.');
  }

  /**
   * Returns current buffer metrics for frontend health indicator.
   */
  getHealth() {
    if (!this.isRunning || !this.syncManager) {
      return {
        status: 'gray',
        driftMs: 0,
        queueMsA: 0,
        queueMsB: 0,
        queueBytesA: 0,
        queueBytesB: 0,
        statusA: this.statusA || 'idle',
        statusB: this.statusB || 'idle'
      };
    }
    const health = this.syncManager.getHealth();
    health.statusA = this.statusA;
    health.statusB = this.statusB;
    return health;
  }
}

module.exports = AudioEngine;
