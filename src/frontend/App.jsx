import React, { useState, useEffect, useRef } from 'react';

export default function App() {
  const [devices, setDevices] = useState([]);
  const [deviceA, setDeviceA] = useState('');
  const [deviceB, setDeviceB] = useState('');
  const [volA, setVolA] = useState(100);
  const [volB, setVolB] = useState(100);
  const [isStreaming, setIsStreaming] = useState(false);
  const [hasLoopback, setHasLoopback] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  
  // Real-time synchronization metrics
  const [metrics, setMetrics] = useState({
    status: 'gray',
    driftMs: 0,
    queueMsA: 0,
    queueMsB: 0,
    queueBytesA: 0,
    queueBytesB: 0,
    statusA: 'idle',
    statusB: 'idle'
  });

  const pollIntervalRef = useRef(null);

  // Web Audio refs for hybrid loopback
  const audioContextRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const workletNodeRef = useRef(null);
  const sourceNodeRef = useRef(null);

  // Fetch devices on mount
  useEffect(() => {
    fetchDevices();
    return () => stopPolling();
  }, []);

  const fetchDevices = async () => {
    try {
      setErrorMsg('');
      const response = await window.api.getAudioDevices();
      const deviceList = response.outputs || [];
      setDevices(deviceList);
      setHasLoopback(response.hasLoopback !== false);
      
      // Auto-select first two distinct devices if available
      if (deviceList && deviceList.length > 0) {
        setDeviceA(deviceList[0].name);
        if (deviceList.length > 1) {
          setDeviceB(deviceList[1].name);
        } else {
          setDeviceB(deviceList[0].name);
        }
      }
    } catch (err) {
      console.error('Error fetching audio devices:', err);
      setErrorMsg('Could not fetch Windows WASAPI output devices. Make sure audio services are running.');
    }
  };

  const startStreaming = async () => {
    if (!deviceA || !deviceB) {
      setErrorMsg('Please select two output devices first.');
      return;
    }
    if (deviceA === deviceB) {
      setErrorMsg('Please select two distinct devices for dual broadcasting.');
      return;
    }

    try {
      setErrorMsg('');
      
      // Ensure volume is synchronized
      await window.api.setVolume(volA / 100, volB / 100);

      if (hasLoopback) {
        // Option 1: Native WASAPI Loopback Capture
        const result = await window.api.startDualStream(deviceA, deviceB);
        if (result && (result.statusA === 'running' || result.statusB === 'running')) {
          setIsStreaming(true);
          startPolling();
          if (result.statusA !== 'running') {
            setErrorMsg(`Warning: Device A (${deviceA}) failed to start (${result.errorA}). Streaming through Device B only. Tip: Try re-pairing Device A or using standard Speakers/AUX.`);
          } else if (result.statusB !== 'running') {
            setErrorMsg(`Warning: Device B (${deviceB}) failed to start (${result.errorB}). Streaming through Device A only. Tip: Try re-pairing Device B or using standard Speakers/AUX.`);
          }
        } else {
          throw new Error('Both output devices failed to start.');
        }
      } else {
        // Option 2: Hybrid Desktop Capture Fallback
        console.log('No native WASAPI loopback device found. Starting hybrid capture...');
        const result = await window.api.startHybridStream(deviceA, deviceB);
        if (result && (result.statusA === 'running' || result.statusB === 'running')) {
          // Capture system desktop audio (will be handled by main process handler to return screen + loopback audio)
          const stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: true
          });

          mediaStreamRef.current = stream;
          // Stop screen capture video track, keep audio alive
          stream.getVideoTracks().forEach(t => t.stop());

          // Print details of the captured stream and its tracks
          console.log('Hybrid capture stream:', stream);
          const tracks = stream.getAudioTracks();
          console.log('Audio tracks found:', tracks);
          if (tracks.length > 0) {
            console.log('Audio track state:', {
              enabled: tracks[0].enabled,
              muted: tracks[0].muted,
              readyState: tracks[0].readyState,
              settings: tracks[0].getSettings()
            });
          } else {
            console.warn('WARNING: No audio tracks found in the captured desktop stream!');
          }

          // Initialize Web Audio Context at 44.1kHz to extract PCM
          const audioContext = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });
          audioContextRef.current = audioContext;

          console.log('AudioContext created. Initial state:', audioContext.state, 'sampleRate:', audioContext.sampleRate);

          // Force resume AudioContext because autoplay/security policies often suspend it
          // when instantiated inside an async function after await operations.
          if (audioContext.state === 'suspended') {
            console.log('AudioContext is suspended. Resuming now...');
            await audioContext.resume();
            console.log('AudioContext state after resume:', audioContext.state);
          }

          const sourceNode = audioContext.createMediaStreamSource(stream);
          sourceNodeRef.current = sourceNode;

          // Create high-priority real-time AudioWorklet processor
          const workletCode = `
            class AudioProcessor extends AudioWorkletProcessor {
              constructor() {
                super();
                this.chunkCount = 0;
              }
              process(inputs, outputs, parameters) {
                const input = inputs[0];
                if (input && input[0]) {
                  const left = input[0];
                  const right = input[1] || input[0];
                  const length = left.length;
                  const pcmBuffer = new Int16Array(length * 2);
                  let hasNonZero = false;
                  for (let i = 0; i < length; i++) {
                    const lVal = Math.max(-1.0, Math.min(1.0, left[i]));
                    const rVal = Math.max(-1.0, Math.min(1.0, right[i]));
                    if (lVal !== 0 || rVal !== 0) {
                      hasNonZero = true;
                    }
                    pcmBuffer[i * 2] = lVal < 0 ? lVal * 0x8000 : lVal * 0x7FFF;
                    pcmBuffer[i * 2 + 1] = rVal < 0 ? rVal * 0x8000 : rVal * 0x7FFF;
                  }
                  this.chunkCount++;
                  this.port.postMessage({
                    buffer: pcmBuffer.buffer,
                    chunkCount: this.chunkCount,
                    hasSound: hasNonZero
                  }, [pcmBuffer.buffer]);
                }
                return true;
              }
            }
            registerProcessor('audio-processor', AudioProcessor);
          `;
          const blob = new Blob([workletCode], { type: 'application/javascript' });
          const blobURL = URL.createObjectURL(blob);
          await audioContext.audioWorklet.addModule(blobURL);
          URL.revokeObjectURL(blobURL);

          const workletNode = new AudioWorkletNode(audioContext, 'audio-processor');
          workletNodeRef.current = workletNode;

          workletNode.port.onmessage = (e) => {
            const { buffer, chunkCount, hasSound } = e.data;
            if (chunkCount <= 5 || chunkCount % 100 === 0) {
              console.log(`[Frontend Worklet] Processed audio chunk #${chunkCount}, hasSound=${hasSound}`);
            }
            window.api.sendAudioChunk(buffer);
          };

          sourceNode.connect(workletNode);
          workletNode.connect(audioContext.destination);

          setIsStreaming(true);
          startPolling();

          if (result.statusA !== 'running') {
            setErrorMsg(`Warning: Device A (${deviceA}) failed to start (${result.errorA}). Streaming through Device B only. Tip: Try re-pairing Device A or using standard Speakers/AUX.`);
          } else if (result.statusB !== 'running') {
            setErrorMsg(`Warning: Device B (${deviceB}) failed to start (${result.errorB}). Streaming through Device A only. Tip: Try re-pairing Device B or using standard Speakers/AUX.`);
          }
        } else {
          throw new Error('Both output devices failed to start.');
        }
      }
    } catch (err) {
      console.error('Failed to start streaming:', err);
      setErrorMsg(err.message || 'Error starting audio engine. Check device connections.');
      stopHybridCapture();
      setIsStreaming(false);
    }
  };

  const stopHybridCapture = () => {
    try {
      if (workletNodeRef.current) {
        workletNodeRef.current.disconnect();
        workletNodeRef.current = null;
      }
      if (sourceNodeRef.current) {
        sourceNodeRef.current.disconnect();
        sourceNodeRef.current = null;
      }
      if (audioContextRef.current) {
        audioContextRef.current.close();
        audioContextRef.current = null;
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach(t => t.stop());
        mediaStreamRef.current = null;
      }
    } catch (e) {
      console.error('Error clearing hybrid capture:', e);
    }
  };

  const stopStreaming = async () => {
    try {
      setErrorMsg('');
      stopHybridCapture();
      await window.api.stopStream();
      setIsStreaming(false);
      stopPolling();
      // Reset metrics
      setMetrics({
        status: 'gray',
        driftMs: 0,
        queueMsA: 0,
        queueMsB: 0,
        queueBytesA: 0,
        queueBytesB: 0,
        statusA: 'idle',
        statusB: 'idle'
      });
    } catch (err) {
      console.error('Failed to stop streaming:', err);
      setErrorMsg('Error stopping audio engine.');
    }
  };

  const startPolling = () => {
    stopPolling(); // Clear any existing
    pollIntervalRef.current = setInterval(async () => {
      try {
        const health = await window.api.getSyncHealth();
        if (health) {
          setMetrics(health);
        }
      } catch (err) {
        console.error('Error polling sync health:', err);
      }
    }, 150); // Refresh every 150ms for smooth UI updates
  };

  const stopPolling = () => {
    if (pollIntervalRef.current) {
      clearInterval(pollIntervalRef.current);
      pollIntervalRef.current = null;
    }
  };

  const handleVolAChange = (val) => {
    setVolA(val);
    window.api.setVolume(val / 100, volB / 100);
  };

  const handleVolBChange = (val) => {
    setVolB(val);
    window.api.setVolume(volA / 100, val / 100);
  };

  // Get status color mappings
  const getStatusDetails = () => {
    switch (metrics.status) {
      case 'green':
        return {
          color: 'bg-emerald-500',
          text: 'Synchronized',
          border: 'border-emerald-500/20',
          bg: 'bg-emerald-500/10',
          textColor: 'text-emerald-400'
        };
      case 'yellow':
        return {
          color: 'bg-amber-500',
          text: 'Correcting Jitter',
          border: 'border-amber-500/20',
          bg: 'bg-amber-500/10',
          textColor: 'text-amber-400'
        };
      case 'red':
        return {
          color: 'bg-rose-500',
          text: 'Critical Latency',
          border: 'border-rose-500/20',
          bg: 'bg-rose-500/10',
          textColor: 'text-rose-400'
        };
      case 'gray':
      default:
        return {
          color: 'bg-slate-600',
          text: 'Idle',
          border: 'border-slate-800',
          bg: 'bg-slate-900/50',
          textColor: 'text-slate-400'
        };
    }
  };

  const statusStyle = getStatusDetails();

  return (
    <div className="flex flex-col h-screen select-none bg-slate-950 text-slate-100">
      
      {/* Title bar drag helper (borderless window spacing) */}
      <div 
        className="h-10 flex items-center justify-between px-4 bg-slate-900/80 border-b border-slate-800/60"
        style={{ WebkitAppRegion: 'drag' }}
      >
        <div className="flex items-center gap-2">
          <svg className="w-5 h-5 text-indigo-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M12 2v20M17 5v14M22 9v6M7 7v10M2 10v4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="text-xs font-bold uppercase tracking-wider text-indigo-300">Syncodio</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono">v1.0.0</span>
        </div>
        
        {/* Empty space for system window buttons */}
        <div style={{ WebkitAppRegion: 'no-drag' }} className="w-32 h-full" />
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-6 flex flex-col gap-6 max-w-5xl mx-auto w-full">
        
        {/* Header Hero Section */}
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-800 pb-5">
          <div>
            <h1 className="text-3xl font-extrabold tracking-tight bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
              System Audio Router
            </h1>
            <p className="text-sm text-slate-400 mt-1">
              Capture Windows output and route to two Bluetooth receivers simultaneously with active drift synchronization.
            </p>
          </div>
          
          <button 
            onClick={fetchDevices}
            disabled={isStreaming}
            className="flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-md border border-slate-700 bg-slate-900/50 hover:bg-slate-800 text-slate-300 disabled:opacity-40 disabled:pointer-events-none transition-all duration-200"
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Scan Devices
          </button>
        </div>

        {/* Error Alert Box */}
        {errorMsg && (
          <div className={`p-4 rounded-lg border text-sm flex gap-3 items-center animate-fade-in ${
            errorMsg.startsWith('Warning:') 
              ? 'bg-amber-500/10 border-amber-500/20 text-amber-400' 
              : 'bg-rose-500/10 border-rose-500/20 text-rose-400'
          }`}>
            <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span className="flex-1">{errorMsg}</span>
            <button 
              onClick={() => setErrorMsg('')} 
              className={`text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-slate-900 border hover:bg-slate-800 transition-all ${
                errorMsg.startsWith('Warning:') ? 'border-amber-500/30 text-amber-400' : 'border-rose-500/30 text-rose-400'
              }`}
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Dash Grid */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
          
          {/* LEFT: Device Configuration Panels */}
          <div className="md:col-span-5 flex flex-col gap-6">
            
            <div className="p-5 rounded-xl bg-slate-900/40 border border-slate-800/80 shadow-xl backdrop-blur-sm flex flex-col gap-5">
              <h2 className="text-base font-bold text-slate-200 border-b border-slate-800 pb-2 flex items-center gap-2">
                <span className="w-1.5 h-3.5 bg-indigo-500 rounded-full"></span>
                Device Configuration
              </h2>
              
              {/* Dropdown A */}
              <div className="flex flex-col gap-2">
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex justify-between">
                  <span>Earbud / Receiver A</span>
                  {isStreaming && (
                    <span className={metrics.statusA === 'running' ? "text-indigo-400 font-bold lowercase" : "text-rose-500 font-bold lowercase"}>
                      {metrics.statusA === 'running' ? 'Active' : 'Offline'}
                    </span>
                  )}
                </label>
                <div className="relative">
                  <select
                    value={deviceA}
                    onChange={(e) => setDeviceA(e.target.value)}
                    disabled={isStreaming}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5 text-sm text-slate-200 outline-none focus:border-indigo-500 transition-all appearance-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {devices.length === 0 ? (
                      <option value="">No devices found. Rescan.</option>
                    ) : (
                      devices.map((dev) => (
                        <option key={`a-${dev.name}`} value={dev.name}>
                          {dev.name} ({dev.rate} Hz)
                        </option>
                      ))
                    )}
                  </select>
                  <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-slate-500">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                </div>
                
                {/* Volume Slider A */}
                <div className="mt-1 flex items-center gap-3 bg-slate-950/40 border border-slate-900/60 rounded-lg p-2 px-3">
                  <span className="text-slate-400 text-[10px] font-bold select-none flex items-center gap-1.5 w-14">
                    <svg className="w-3.5 h-3.5 text-indigo-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      {volA === 0 ? (
                        <path d="M11 5L6 9H2v6h4l5 4V5z M23 9l-6 6 M17 9l6 6" strokeLinecap="round" strokeLinejoin="round" />
                      ) : volA < 50 ? (
                        <path d="M11 5L6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07" strokeLinecap="round" strokeLinejoin="round" />
                      ) : (
                        <path d="M11 5L6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07 M19.07 4.93a10 10 0 0 1 0 14.14" strokeLinecap="round" strokeLinejoin="round" />
                      )}
                    </svg>
                    <span>{volA}%</span>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={volA}
                    onChange={(e) => handleVolAChange(Number(e.target.value))}
                    className="flex-1 accent-indigo-500 h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                  />
                </div>
              </div>

              {/* Dropdown B */}
              <div className="flex flex-col gap-2">
                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider flex justify-between">
                  <span>Earbud / Receiver B</span>
                  {isStreaming && (
                    <span className={metrics.statusB === 'running' ? "text-violet-400 font-bold lowercase" : "text-rose-500 font-bold lowercase"}>
                      {metrics.statusB === 'running' ? 'Active' : 'Offline'}
                    </span>
                  )}
                </label>
                <div className="relative">
                  <select
                    value={deviceB}
                    onChange={(e) => setDeviceB(e.target.value)}
                    disabled={isStreaming}
                    className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2.5 text-sm text-slate-200 outline-none focus:border-indigo-500 transition-all appearance-none cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {devices.length === 0 ? (
                      <option value="">No devices found. Rescan.</option>
                    ) : (
                      devices.map((dev) => (
                        <option key={`b-${dev.name}`} value={dev.name}>
                          {dev.name} ({dev.rate} Hz)
                        </option>
                      ))
                    )}
                  </select>
                  <div className="absolute inset-y-0 right-3 flex items-center pointer-events-none text-slate-500">
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                    </svg>
                  </div>
                </div>
                
                {/* Volume Slider B */}
                <div className="mt-1 flex items-center gap-3 bg-slate-950/40 border border-slate-900/60 rounded-lg p-2 px-3">
                  <span className="text-slate-400 text-[10px] font-bold select-none flex items-center gap-1.5 w-14">
                    <svg className="w-3.5 h-3.5 text-violet-400 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      {volB === 0 ? (
                        <path d="M11 5L6 9H2v6h4l5 4V5z M23 9l-6 6 M17 9l6 6" strokeLinecap="round" strokeLinejoin="round" />
                      ) : volB < 50 ? (
                        <path d="M11 5L6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07" strokeLinecap="round" strokeLinejoin="round" />
                      ) : (
                        <path d="M11 5L6 9H2v6h4l5 4V5z M15.54 8.46a5 5 0 0 1 0 7.07 M19.07 4.93a10 10 0 0 1 0 14.14" strokeLinecap="round" strokeLinejoin="round" />
                      )}
                    </svg>
                    <span>{volB}%</span>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={volB}
                    onChange={(e) => handleVolBChange(Number(e.target.value))}
                    className="flex-1 accent-violet-500 h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer"
                  />
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-2">
                {!isStreaming ? (
                  <button
                    onClick={startStreaming}
                    disabled={devices.length === 0}
                    className="w-full py-3 px-4 font-bold text-sm text-white rounded-lg bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-500 hover:to-pink-500 hover:shadow-lg hover:shadow-indigo-500/10 active:scale-[0.98] transition-all duration-200 flex justify-center items-center gap-2 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <svg className="w-4.5 h-4.5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M8 5.14v14l11-7-11-7z" />
                    </svg>
                    Start Dual Broadcast
                  </button>
                ) : (
                  <button
                    onClick={stopStreaming}
                    className="w-full py-3 px-4 font-bold text-sm text-white rounded-lg bg-rose-600 hover:bg-rose-500 active:scale-[0.98] hover:shadow-lg hover:shadow-rose-600/10 transition-all duration-200 flex justify-center items-center gap-2"
                  >
                    <svg className="w-4.5 h-4.5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />
                    </svg>
                    Stop Broadcast
                  </button>
                )}
              </div>
            </div>

            {/* Audio Wave Visualizer Block */}
            <div className="p-5 rounded-xl bg-slate-900/40 border border-slate-800/80 flex flex-col gap-4 relative overflow-hidden h-32 justify-center">
              {isStreaming ? (
                <>
                  <div className="flex justify-center items-end gap-1 h-14">
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((bar) => {
                      const randDelay = Math.random() * 0.8;
                      const randHeight = 20 + Math.random() * 80;
                      return (
                        <div
                          key={`wave-${bar}`}
                          className="w-1 bg-gradient-to-t from-indigo-500 to-pink-500 rounded-full"
                          style={{
                            height: `${randHeight}%`,
                            animation: `softPulse 1s infinite alternate ease-in-out`,
                            animationDelay: `${randDelay}s`
                          }}
                        />
                      );
                    })}
                  </div>
                  <span className="text-center text-[10px] text-indigo-400 font-semibold tracking-widest uppercase">Streaming Stereo PCM (16-bit)</span>
                </>
              ) : (
                <div className="flex flex-col items-center gap-2 text-slate-500">
                  <svg className="w-8 h-8 opacity-40 animate-pulse" fill="none" stroke="currentColor" strokeWidth="1.5" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z" />
                  </svg>
                  <span className="text-xs uppercase tracking-wider text-slate-600 font-bold">Audio Engine Offline</span>
                </div>
              )}
            </div>

          </div>

          {/* RIGHT: Real-time Stats & DSP Sync Monitor */}
          <div className="md:col-span-7 flex flex-col gap-6">
            
            {/* Sync Status Card */}
            <div className={`p-6 rounded-xl border transition-all duration-300 ${statusStyle.border} ${statusStyle.bg}`}>
              <div className="flex justify-between items-center">
                <div className="flex flex-col">
                  <span className="text-xs text-slate-400 uppercase tracking-widest font-bold">Sync Health</span>
                  <span className={`text-2xl font-black mt-1 ${statusStyle.textColor}`}>
                    {statusStyle.text}
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {isStreaming && (
                    <span className="relative flex h-3.5 w-3.5">
                      <span className={`animate-ping absolute inline-flex h-full w-full rounded-full ${statusStyle.color} opacity-75`}></span>
                      <span className={`relative inline-flex rounded-full h-3.5 w-3.5 ${statusStyle.color}`}></span>
                    </span>
                  )}
                  {!isStreaming && <div className={`w-3.5 h-3.5 rounded-full ${statusStyle.color}`} />}
                </div>
              </div>

              {/* Drift display gauge */}
              <div className="mt-6 border-t border-slate-800/80 pt-4 flex items-center justify-between">
                <div>
                  <span className="text-xs text-slate-400 font-semibold block">Receiver Drift</span>
                  <div className="flex items-baseline gap-1 mt-1">
                    <span className="text-4xl font-extrabold tracking-tight font-mono text-slate-100">
                      {isStreaming ? Math.abs(metrics.driftMs) : '0.00'}
                    </span>
                    <span className="text-xs text-slate-500 font-bold uppercase">ms</span>
                  </div>
                </div>

                {/* Micro drift direction indicator */}
                {isStreaming && Math.abs(metrics.driftMs) > 0.5 && (
                  <div className="text-right">
                    <span className="text-xs text-slate-400 font-semibold block">Drift Lead</span>
                    <span className="text-xs font-bold text-slate-200 mt-1 block">
                      {metrics.driftMs > 0 ? 'Device B lagging' : 'Device A lagging'}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Detailed Diagnostics Table */}
            <div className="p-5 rounded-xl bg-slate-900/40 border border-slate-800/80 shadow-xl flex flex-col gap-4">
              <h3 className="text-sm font-bold text-slate-300 uppercase tracking-wider flex items-center gap-2">
                <svg className="w-4 h-4 text-indigo-400" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6a7.5 7.5 0 1 0 7.5 7.5h-7.5V6Z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 10.5H21A7.5 7.5 0 0 0 13.5 3v7.5Z" />
                </svg>
                DSP Diagnostics
              </h3>

              {/* Diagnostics Grid */}
              <div className="grid grid-cols-2 gap-4">
                
                {/* Device A Stats */}
                <div className="p-4 rounded-lg bg-slate-950/80 border border-slate-900 flex flex-col gap-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">Device A Queue</span>
                  {isStreaming && metrics.statusA === 'failed' ? (
                    <span className="text-sm font-bold text-rose-500 uppercase tracking-widest mt-1">Offline / Failed</span>
                  ) : (
                    <>
                      <div className="flex items-baseline gap-1">
                        <span className="text-xl font-bold font-mono text-indigo-400">
                          {metrics.queueMsA}
                        </span>
                        <span className="text-[10px] text-slate-500 font-semibold">ms</span>
                      </div>
                      <span className="text-[10px] text-slate-600 font-mono">
                        {metrics.queueBytesA.toLocaleString()} bytes
                      </span>
                    </>
                  )}
                </div>

                {/* Device B Stats */}
                <div className="p-4 rounded-lg bg-slate-950/80 border border-slate-900 flex flex-col gap-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">Device B Queue</span>
                  {isStreaming && metrics.statusB === 'failed' ? (
                    <span className="text-sm font-bold text-rose-500 uppercase tracking-widest mt-1">Offline / Failed</span>
                  ) : (
                    <>
                      <div className="flex items-baseline gap-1">
                        <span className="text-xl font-bold font-mono text-purple-400">
                          {metrics.queueMsB}
                        </span>
                        <span className="text-[10px] text-slate-500 font-semibold">ms</span>
                      </div>
                      <span className="text-[10px] text-slate-600 font-mono">
                        {metrics.queueBytesB.toLocaleString()} bytes
                      </span>
                    </>
                  )}
                </div>

              </div>

              {/* Explanation section */}
              <div className="text-slate-500 text-[11px] leading-relaxed border-t border-slate-800/80 pt-4 flex flex-col gap-1">
                <span className="font-bold text-slate-400">How the sync works:</span>
                <p>
                  Syncodio monitors the number of unplayed audio frames queued in each device's hardware buffer. If a device drifts more than 15ms, it applies a real-time linear interpolation resampler to speed up or slow down the audio by up to 3% until they are locked back into perfect phase.
                </p>
              </div>

            </div>

          </div>

        </div>

      </div>

      {/* Footer bar */}
      <div className="py-3 px-6 bg-slate-950/80 border-t border-slate-900 flex justify-between items-center text-[10px] text-slate-500 font-semibold tracking-wider uppercase mt-auto">
        <span>Windows WASAPI System Capture</span>
        <span>DSP Sync Engine Active</span>
      </div>

    </div>
  );
}
