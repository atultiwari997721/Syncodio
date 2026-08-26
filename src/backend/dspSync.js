/**
 * dspSync.js
 * 
 * Manages buffer synchronization and clock drift correction between
 * two independent audio playback devices by monitoring their stream queues.
 * 
 * Since Bluetooth devices have separate physical clocks, they consume audio
 * at slightly different rates. We check their writable buffer queues and
 * dynamically resample the incoming PCM stream for the lagging/leading device
 * using stereo 16-bit linear interpolation.
 */

class DSPSync {
  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.bytesPerFrame = 4; // 2 channels * 2 bytes (16-bit)
    
    // Performance metrics
    this.driftMs = 0;
    this.driftFrames = 0;
    this.queueABytes = 0;
    this.queueBBytes = 0;
    this.status = 'green'; // 'green' | 'yellow' | 'red'
    
    // Configuration thresholds
    this.driftThresholdMs = 8; // Start correction if drift exceeds 8ms
    this.criticalDriftMs = 40;  // Highlight warning state in UI if drift exceeds 40ms
    this.maxCorrectionPercent = 0.06; // Maximum speed change of 6% (inaudible at this duration)
  }

  /**
   * Resamples a 16-bit Stereo PCM Buffer to a target frame count using linear interpolation.
   * 
   * @param {Buffer} buffer - The source PCM buffer
   * @param {number} targetFrames - The desired frame count for the output buffer
   * @returns {Buffer} The resampled buffer
   */
  resampleStereo16Bit(buffer, targetFrames) {
    const srcBytes = buffer.length;
    const srcFrames = srcBytes / this.bytesPerFrame;
    
    if (srcFrames === targetFrames || targetFrames <= 0) {
      return buffer;
    }

    const output = Buffer.alloc(targetFrames * this.bytesPerFrame);
    // Map output frames to input frames
    const ratio = (srcFrames - 1) / (targetFrames - 1);

    for (let i = 0; i < targetFrames; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const nextIdx = idx < srcFrames - 1 ? idx + 1 : idx;

      const offsetIdx = idx * this.bytesPerFrame;
      const offsetNext = nextIdx * this.bytesPerFrame;
      const outOffset = i * this.bytesPerFrame;

      // Left Channel (offset 0)
      const l1 = buffer.readInt16LE(offsetIdx);
      const l2 = buffer.readInt16LE(offsetNext);
      const lVal = Math.round((1 - frac) * l1 + frac * l2);
      output.writeInt16LE(Math.max(-32768, Math.min(32767, lVal)), outOffset);

      // Right Channel (offset 2)
      const r1 = buffer.readInt16LE(offsetIdx + 2);
      const r2 = buffer.readInt16LE(offsetNext + 2);
      const rVal = Math.round((1 - frac) * r1 + frac * r2);
      output.writeInt16LE(Math.max(-32768, Math.min(32767, rVal)), outOffset + 2);
    }

    return output;
  }

  /**
   * Processes an incoming audio chunk and produces custom chunks for both streams
   * compensated to minimize queue difference.
   * 
   * @param {Buffer} chunk - The captured loopback PCM buffer.
   * @param {number} queueA - Current writableLength of stream A.
   * @param {number} queueB - Current writableLength of stream B.
   * @returns {{chunkA: Buffer, chunkB: Buffer}} The adjusted buffers for both streams.
   */
  process(chunk, queueA, queueB) {
    this.queueABytes = queueA;
    this.queueBBytes = queueB;
    
    const numFrames = chunk.length / this.bytesPerFrame;
    
    let adjustA = 0;
    let adjustB = 0;

    const targetQueueMs = 120; // Target queue level is 120ms (about 5-6 chunks safety cushion)
    const targetQueueFrames = (targetQueueMs / 1000) * this.sampleRate;

    const queueFramesA = queueA / this.bytesPerFrame;
    const queueFramesB = queueB / this.bytesPerFrame;

    // Check if both devices are actively writing (have queued data)
    if (queueA > 0 && queueB > 0) {
      // Both streams are active: sync relative drift + absolute latency
      const diffBytes = queueA - queueB;
      this.driftFrames = diffBytes / this.bytesPerFrame;
      this.driftMs = (this.driftFrames / this.sampleRate) * 1000;
      
      const errorA = queueFramesA - targetQueueFrames;
      const errorB = queueFramesB - targetQueueFrames;
      
      // Dual-sync controller: Common Mode (average queue size) + Differential Mode (drift)
      // K_abs regulates absolute queue latency, K_rel regulates relative drift
      const K_abs = 0.05;
      const K_rel = 0.10;
      
      const errorAvg = (errorA + errorB) / 2;
      const driftFrames = queueFramesA - queueFramesB;
      
      adjustA = Math.round(errorAvg * K_abs + (driftFrames / 2) * K_rel);
      adjustB = Math.round(errorAvg * K_abs - (driftFrames / 2) * K_rel);
    } else if (queueA > 0) {
      // Only Device A is active: regulate absolute latency only, zero out relative drift
      this.driftFrames = 0;
      this.driftMs = 0;
      const errorA = queueFramesA - targetQueueFrames;
      adjustA = Math.round(errorA * 0.12);
      adjustB = 0;
    } else if (queueB > 0) {
      // Only Device B is active: regulate absolute latency only, zero out relative drift
      this.driftFrames = 0;
      this.driftMs = 0;
      const errorB = queueFramesB - targetQueueFrames;
      adjustA = 0;
      adjustB = Math.round(errorB * 0.12);
    } else {
      // Neither device is active (idle/starting)
      this.driftFrames = 0;
      this.driftMs = 0;
      adjustA = 0;
      adjustB = 0;
    }
    
    // Set UI health status based on relative drift and absolute queue latency
    const absDriftMs = Math.abs(this.driftMs);
    const activeQueues = [queueA, queueB].filter(q => q > 0);
    const maxQueueMs = activeQueues.length > 0 ? Math.max(...activeQueues) / this.bytesPerFrame / this.sampleRate * 1000 : 0;

    if (absDriftMs < this.driftThresholdMs && maxQueueMs < 250) {
      this.status = 'green';
    } else if (absDriftMs < this.criticalDriftMs && maxQueueMs < 400) {
      this.status = 'yellow';
    } else {
      this.status = 'red';
    }

    // Clamp adjustment to maxCorrectionPercent limit to keep pitch shifts completely inaudible
    const maxCorrectionFrames = Math.floor(numFrames * this.maxCorrectionPercent);
    const clampedA = Math.max(-maxCorrectionFrames, Math.min(maxCorrectionFrames, adjustA));
    const clampedB = Math.max(-maxCorrectionFrames, Math.min(maxCorrectionFrames, adjustB));

    const targetFramesA = numFrames - clampedA;
    const targetFramesB = numFrames - clampedB;

    // Apply linear resampling
    const chunkA = this.resampleStereo16Bit(chunk, targetFramesA);
    const chunkB = this.resampleStereo16Bit(chunk, targetFramesB);

    return { chunkA, chunkB };
  }

  /**
   * Returns current synchronization health statistics.
   */
  getHealth() {
    return {
      status: this.status,
      driftMs: Number(this.driftMs.toFixed(2)),
      queueMsA: Number(((this.queueABytes / this.bytesPerFrame) / this.sampleRate * 1000).toFixed(2)),
      queueMsB: Number(((this.queueBBytes / this.bytesPerFrame) / this.sampleRate * 1000).toFixed(2)),
      queueBytesA: this.queueABytes,
      queueBytesB: this.queueBBytes
    };
  }
}

module.exports = DSPSync;
