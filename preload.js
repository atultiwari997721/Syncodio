/**
 * preload.js
 * 
 * Secure Electron Preload script using ContextBridge.
 * Exposes controlled IPC methods to the React frontend process.
 */

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  /**
   * Retrieves the list of WASAPI output audio devices.
   * @returns {Promise<Array>} List of devices with id and name.
   */
  getAudioDevices: () => ipcRenderer.invoke('get-audio-devices'),

  /**
   * Gets the default Windows output device name.
   * @returns {Promise<string>} Default device name
   */
  getDefaultDevice: () => ipcRenderer.invoke('get-default-device'),

  /**
   * Triggers the dual audio routing engine with specified hardware device IDs.
   * @param {number} deviceIdA - ID for output device A
   * @param {number} deviceIdB - ID for output device B
   * @returns {Promise<boolean>} Success status
   */
  startDualStream: (deviceIdA, deviceIdB) => ipcRenderer.invoke('start-dual-stream', deviceIdA, deviceIdB),

  /**
   * Safely halts capture and playback streams.
   * @returns {Promise<boolean>} Success status
   */
  stopStream: () => ipcRenderer.invoke('stop-stream'),

  /**
   * Fetches the real-time buffer queue size and synchronization health.
   * @returns {Promise<Object>} Metrics including status, driftMs, and queue sizes
   */
  getSyncHealth: () => ipcRenderer.invoke('get-sync-health'),

  /**
   * Fetches the system-wide desktop source ID for screen/audio capture.
   * @returns {Promise<string|null>} The screen source ID
   */
  getDesktopSourceId: () => ipcRenderer.invoke('get-desktop-source-id'),

  /**
   * Starts the dual output rendering engine without loopback capture.
   * @param {number} deviceIdA - ID for output device A
   * @param {number} deviceIdB - ID for output device B
   * @returns {Promise<boolean>} Success status
   */
  startHybridStream: (deviceIdA, deviceIdB) => ipcRenderer.invoke('start-hybrid-stream', deviceIdA, deviceIdB),

  /**
   * Streams a raw PCM buffer chunk from renderer to main process.
   * @param {ArrayBuffer} arrayBuffer - The raw PCM data
   * @returns {Promise<boolean>} Success status
   */
  sendAudioChunk: (arrayBuffer) => ipcRenderer.invoke('send-audio-chunk', arrayBuffer),

  /**
   * Updates output volumes for A and B.
   * @param {number} volA - Volume for device A (0.0 to 1.0)
   * @param {number} volB - Volume for device B (0.0 to 1.0)
   * @returns {Promise<boolean>} Success status
   */
  setVolume: (volA, volB) => ipcRenderer.invoke('set-volume', volA, volB)
});
