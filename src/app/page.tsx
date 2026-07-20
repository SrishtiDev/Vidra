"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  Monitor,
  Camera,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Play,
  Pause,
  Square,
  X,
  Timer,
  Download,
  Plus,
  ZoomIn,
} from "lucide-react";

export default function Home() {
  // App state
  const [view, setView] = useState<"landing" | "recording" | "playback">("landing");

  // Recording config
  const [micEnabled, setMicEnabled] = useState(true);
  const [webcamEnabled, setWebcamEnabled] = useState(false);
  const [audioEnabled, setAudioEnabled] = useState(true);
  const countdownOptions = [0, 3, 5, 10];
  const [countdownIdx, setCountdownIdx] = useState(1); // Default 3s

  // Recording state
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [countdownVal, setCountdownVal] = useState<number | null>(null);
  const [recElapsed, setRecElapsed] = useState(0);

  // Streams & Media
  const screenRef = useRef<HTMLVideoElement>(null);
  const webcamRef = useRef<HTMLVideoElement>(null);
  const pbVideoRef = useRef<HTMLVideoElement>(null);
  const pbVideoAreaRef = useRef<HTMLDivElement>(null);

  const streamsRef = useRef<{
    screen: MediaStream | null;
    webcam: MediaStream | null;
    mic: MediaStream | null;
    combined: MediaStream | null;
    audioCtx: AudioContext | null;
  }>({
    screen: null,
    webcam: null,
    mic: null,
    combined: null,
    audioCtx: null,
  });

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  
  // Timer refs
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const startTimeRef = useRef<number>(0);
  const pauseOffsetRef = useRef<number>(0);

  // Playback state
  const [pbIsPlaying, setPbIsPlaying] = useState(false);
  const [pbCurrentTime, setPbCurrentTime] = useState(0);
  const [pbDuration, setPbDuration] = useState(0);
  const [pbVolume, setPbVolume] = useState(1);

  // Zoom feature state
  const [isZoomActive, setIsZoomActive] = useState(false);
  
  const zoomStateRef = useRef({
    focusX: 0.5, focusY: 0.5,
    targetFocusX: 0.5, targetFocusY: 0.5,
    progress: 0,
    raf: null as number | null
  });

  // Helpers
  const formatTime = (sec: number) => {
    if (!isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, "0")}`;
  };

  const stopAllStreams = () => {
    const { screen, webcam, mic, audioCtx } = streamsRef.current;
    if (screen) screen.getTracks().forEach((t) => t.stop());
    if (webcam) webcam.getTracks().forEach((t) => t.stop());
    if (mic) mic.getTracks().forEach((t) => t.stop());
    if (audioCtx && audioCtx.state !== "closed") audioCtx.close();
    
    streamsRef.current = { screen: null, webcam: null, mic: null, combined: null, audioCtx: null };
  };

  // Capture
  const acquireScreen = async () => {
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { cursor: "always" } as any,
        audio: audioEnabled,
      });
      streamsRef.current.screen = stream;
      if (screenRef.current) screenRef.current.srcObject = stream;
      
      stream.getVideoTracks()[0].addEventListener("ended", () => {
        if (isRecording) stopRecording();
        else cancelRecording();
      });
      return true;
    } catch (err) {
      console.warn(err);
      return false;
    }
  };

  const acquireWebcam = async () => {
    if (!webcamEnabled) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      streamsRef.current.webcam = stream;
      if (webcamRef.current) webcamRef.current.srcObject = stream;
    } catch (err) {
      console.warn(err);
      setWebcamEnabled(false);
    }
  };

  const acquireMic = async () => {
    if (!micEnabled) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      streamsRef.current.mic = stream;
    } catch (err) {
      console.warn(err);
      setMicEnabled(false);
    }
  };

  const buildCombinedStream = () => {
    const tracks: MediaStreamTrack[] = [];
    const { screen, mic } = streamsRef.current;
    if (screen) screen.getVideoTracks().forEach(t => tracks.push(t));

    const audioCtx = new window.AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    let hasAudio = false;

    if (screen && screen.getAudioTracks().length > 0) {
      const sysSource = audioCtx.createMediaStreamSource(new MediaStream(screen.getAudioTracks()));
      sysSource.connect(dest);
      hasAudio = true;
    }
    if (mic && mic.getAudioTracks().length > 0) {
      const micSource = audioCtx.createMediaStreamSource(mic);
      micSource.connect(dest);
      hasAudio = true;
    }

    if (hasAudio) {
      dest.stream.getAudioTracks().forEach(t => tracks.push(t));
    }
    
    streamsRef.current.audioCtx = audioCtx;
    streamsRef.current.combined = new MediaStream(tracks);
    return streamsRef.current.combined;
  };

  // Recording Actions
  const startFlow = async () => {
    setView("recording");
    const ok = await acquireScreen();
    if (!ok) {
      setView("landing");
      return;
    }
    await acquireWebcam();
    await acquireMic();
  };

  const runCountdown = (seconds: number) => {
    return new Promise<void>((resolve) => {
      if (seconds <= 0) return resolve();
      setCountdownVal(seconds);
      
      let remaining = seconds;
      const interval = setInterval(() => {
        remaining--;
        if (remaining <= 0) {
          clearInterval(interval);
          setCountdownVal(null);
          resolve();
        } else {
          setCountdownVal(remaining);
        }
      }, 1000);
    });
  };

  const startRecording = async () => {
    const delay = countdownOptions[countdownIdx];
    await runCountdown(delay);

    if (micEnabled && !streamsRef.current.mic) await acquireMic();
    if (webcamEnabled && !streamsRef.current.webcam) await acquireWebcam();

    const stream = buildCombinedStream();
    recordedChunksRef.current = [];

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
      ? "video/webm;codecs=vp9,opus"
      : MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : "video/webm";

    const recorder = new MediaRecorder(stream, { mimeType });
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) recordedChunksRef.current.push(e.data);
    };

    recorder.onstop = () => {
      const blob = new Blob(recordedChunksRef.current, { type: mimeType });
      setRecordedBlob(blob);
      setView("playback");
    };

    recorder.start(100);
    setIsRecording(true);
    setIsPaused(false);
    pauseOffsetRef.current = 0;
    
    startTimeRef.current = Date.now();
    timerRef.current = setInterval(() => {
      setRecElapsed((Date.now() - startTimeRef.current) / 1000);
    }, 250);
  };

  const togglePause = () => {
    const mr = mediaRecorderRef.current;
    if (!mr || mr.state === "inactive") return;

    if (isPaused) {
      mr.resume();
      setIsPaused(false);
      startTimeRef.current = Date.now() - pauseOffsetRef.current;
      timerRef.current = setInterval(() => {
        setRecElapsed((Date.now() - startTimeRef.current) / 1000);
      }, 250);
    } else {
      mr.pause();
      setIsPaused(true);
      pauseOffsetRef.current = Date.now() - startTimeRef.current;
      if (timerRef.current) clearInterval(timerRef.current);
    }
  };

  const stopRecording = () => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      mr.stop();
    }
    setIsRecording(false);
    setIsPaused(false);
    if (timerRef.current) clearInterval(timerRef.current);
    stopAllStreams();
  };

  const cancelRecording = () => {
    const mr = mediaRecorderRef.current;
    if (mr && mr.state !== "inactive") {
      mr.ondataavailable = null; // discard
      mr.onstop = null;
      mr.stop();
    }
    setIsRecording(false);
    setIsPaused(false);
    if (timerRef.current) clearInterval(timerRef.current);
    stopAllStreams();
    setView("landing");
  };

  // Toggle handlers for Idle HUD
  const handleToggleMic = () => {
    setMicEnabled(!micEnabled);
    if (!micEnabled && !streamsRef.current.mic) {
      acquireMic();
    } else if (micEnabled && streamsRef.current.mic) {
      streamsRef.current.mic.getTracks().forEach(t => t.stop());
      streamsRef.current.mic = null;
    }
  };

  const handleToggleWebcam = () => {
    setWebcamEnabled(!webcamEnabled);
    if (!webcamEnabled) {
      acquireWebcam();
    } else {
      if (streamsRef.current.webcam) {
        streamsRef.current.webcam.getTracks().forEach(t => t.stop());
        streamsRef.current.webcam = null;
      }
      if (webcamRef.current) webcamRef.current.srcObject = null;
    }
  };

  // Playback Effects & Logic
  useEffect(() => {
    if (view === "playback" && recordedBlob && pbVideoRef.current) {
      const url = URL.createObjectURL(recordedBlob);
      pbVideoRef.current.src = url;
      pbVideoRef.current.load();
      return () => URL.revokeObjectURL(url);
    }
  }, [view, recordedBlob]);

  const handleDownload = () => {
    if (!recordedBlob) return;
    const url = URL.createObjectURL(recordedBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `recordly-web-${Date.now()}.webm`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetAndGoHome = () => {
    setRecordedBlob(null);
    setIsZoomActive(false);
    setView("landing");
  };

  // Zoom Loop Animation
  const lerp = (start: number, end: number, amt: number) => (1 - amt) * start + amt * end;

  const updateZoomLoop = () => {
    const st = zoomStateRef.current;
    const targetProgress = isZoomActive ? 1 : 0;
    
    st.progress = lerp(st.progress, targetProgress, 0.08);
    st.focusX = lerp(st.focusX, st.targetFocusX, 0.08);
    st.focusY = lerp(st.focusY, st.targetFocusY, 0.08);

    if (pbVideoRef.current && pbVideoAreaRef.current) {
      const rect = pbVideoAreaRef.current.getBoundingClientRect();
      const stageSize = { width: rect.width, height: rect.height };
      const baseMask = { x: 0, y: 0, width: rect.width, height: rect.height };
      
      const zoomScale = 2.2;
      const progress = Math.min(1, Math.max(0, st.progress));

      const focusStagePxX = baseMask.x + st.focusX * baseMask.width;
      const focusStagePxY = baseMask.y + st.focusY * baseMask.height;

      const stageCenterX = stageSize.width / 2;
      const stageCenterY = stageSize.height / 2;

      const scale = 1 + (zoomScale - 1) * progress;

      const finalX = stageCenterX - focusStagePxX * zoomScale;
      const finalY = stageCenterY - focusStagePxY * zoomScale;

      const x = finalX * progress;
      const y = finalY * progress;

      pbVideoRef.current.style.transformOrigin = "0 0";
      pbVideoRef.current.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    }

    if (Math.abs(st.progress - targetProgress) > 0.005 || Math.abs(st.focusX - st.targetFocusX) > 0.005) {
      st.raf = requestAnimationFrame(updateZoomLoop);
    } else {
      st.raf = null;
    }
  };

  const triggerZoomAnimation = () => {
    if (!zoomStateRef.current.raf) {
      updateZoomLoop();
    }
  };

  useEffect(() => {
    triggerZoomAnimation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isZoomActive]);

  const handlePbMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isZoomActive || !pbVideoAreaRef.current) return;
    const rect = pbVideoAreaRef.current.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;
    
    const st = zoomStateRef.current;
    const stageSize = { width: rect.width, height: rect.height };
    const baseMask = { x: 0, y: 0, width: rect.width, height: rect.height };
    const zoomScale = 2.2;
    const progress = Math.min(1, Math.max(0, st.progress));

    const currFocusStagePxX = baseMask.x + st.focusX * baseMask.width;
    const currFocusStagePxY = baseMask.y + st.focusY * baseMask.height;
    const stageCenterX = stageSize.width / 2;
    const stageCenterY = stageSize.height / 2;
    
    const scale = 1 + (zoomScale - 1) * progress;
    const finalX = stageCenterX - currFocusStagePxX * zoomScale;
    const finalY = stageCenterY - currFocusStagePxY * zoomScale;
    const currX = finalX * progress;
    const currY = finalY * progress;

    const unscaledPxX = (clientX - currX) / scale;
    const unscaledPxY = (clientY - currY) / scale;

    zoomStateRef.current.targetFocusX = unscaledPxX / rect.width;
    zoomStateRef.current.targetFocusY = unscaledPxY / rect.height;
    triggerZoomAnimation();
  };

  const handlePbMouseLeave = () => {
    if (!isZoomActive) return;
    zoomStateRef.current.targetFocusX = 0.5;
    zoomStateRef.current.targetFocusY = 0.5;
    triggerZoomAnimation();
  };


  return (
    <main>
      {/* ── LANDING ───────────────────────────────────────────── */}
      {view === "landing" && (
        <>
        <section className="landing-section">
          <div className="landing-grid-bg"></div>
          <div className="landing-glow"></div>

          <header className="landing-header">
            <div className="logo-mark">
              <svg viewBox="0 0 32 32" width="28" height="28" fill="none">
                <circle cx="16" cy="16" r="14" fill="#f43f5e" opacity="0.9" />
                <circle cx="16" cy="16" r="6" fill="#fff" />
              </svg>
              <span>Recordly <small>Web</small></span>
            </div>
            <nav className="landing-nav">
              <a href="#features">Features</a>
              <a href="#how-it-works">How it Works</a>
              <button onClick={startFlow} className="nav-cta">Start Recording</button>
            </nav>
          </header>

          <div className="hero-content">
            <div className="hero-badge">
              <span className="badge-dot"></span>
              Free &amp; Open Source — No Install Required
            </div>
            <h1>Record your screen<br /><span className="gradient-text">beautifully in the browser</span></h1>
            <p className="hero-subtitle">
              Capture screen, camera &amp; microphone with one click.
              Download as WebM — polished, fast, and private.
            </p>
            <div className="hero-actions">
              <button onClick={startFlow} className="btn-primary btn-xl">
                <Monitor size={18} />
                Start Recording
              </button>
              <a href="#features" className="btn-ghost btn-xl">Learn More ↓</a>
            </div>

            <div className="hero-preview">
              <div className="preview-window">
                <div className="preview-titlebar">
                  <span className="dot red"></span><span className="dot yellow"></span><span className="dot green"></span>
                  <span className="titlebar-text">Recordly Web — Screen Preview</span>
                </div>
                <div className="preview-body">
                  <div className="preview-placeholder">
                    <Monitor size={48} strokeWidth={1.5} opacity={0.5} />
                    <span>Your screen will appear here</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── FEATURES ──────────────────────────────────────────── */}
        <section id="features" className="features-section">
          <h2 className="section-title">Everything you need to record</h2>
          <p className="section-subtitle">A full suite of tools packed into a lightweight web interface.</p>
          
          <div className="features-grid">
            <div className="feature-card">
              <div className="feature-icon"><Monitor size={20} /></div>
              <h3>Screen &amp; Camera</h3>
              <p>Record your entire screen, a specific window, or just a browser tab, alongside your webcam.</p>
            </div>
            <div className="feature-card">
              <div className="feature-icon"><Mic size={20} /></div>
              <h3>System &amp; Mic Audio</h3>
              <p>Capture crystal-clear system audio and microphone input simultaneously.</p>
            </div>
            <div className="feature-card">
              <div className="feature-icon"><ZoomIn size={20} /></div>
              <h3>Smooth Zoom</h3>
              <p>Review your recordings with a buttery-smooth, cursor-following magnifying glass effect.</p>
            </div>
            <div className="feature-card">
              <div className="feature-icon"><Download size={20} /></div>
              <h3>Instant Export</h3>
              <p>No rendering queues or cloud uploads. Save high-quality WebM files instantly to your device.</p>
            </div>
          </div>
        </section>

        {/* ── HOW IT WORKS ──────────────────────────────────────── */}
        <section id="how-it-works" className="how-section">
          <h2 className="section-title">How it works</h2>
          <p className="section-subtitle">Start recording in seconds, completely in your browser.</p>
          
          <div className="steps-row">
            <div className="step-card">
              <div className="step-number">1</div>
              <h3>Grant Permissions</h3>
              <p>Click start and allow browser access to your screen, camera, and microphone.</p>
            </div>
            <div className="step-arrow">→</div>
            <div className="step-card">
              <div className="step-number">2</div>
              <h3>Record Your Flow</h3>
              <p>Use the floating HUD to control your recording, pause, or toggle inputs on the fly.</p>
            </div>
            <div className="step-arrow">→</div>
            <div className="step-card">
              <div className="step-number">3</div>
              <h3>Review &amp; Download</h3>
              <p>Instantly preview your clip, apply smooth zoom, and download it locally as a WebM file.</p>
            </div>
          </div>
        </section>

        {/* ── FOOTER ────────────────────────────────────────────── */}
        <footer className="site-footer">
          <div className="footer-inner">
            <div className="footer-brand">
              <svg viewBox="0 0 32 32" width="20" height="20" fill="none">
                <circle cx="16" cy="16" r="14" fill="#f43f5e" opacity="0.9" />
                <circle cx="16" cy="16" r="6" fill="#fff" />
              </svg>
              Recordly Web
            </div>
            <div className="footer-copy">Built for browser-based recording. Fully private &amp; local.</div>
          </div>
        </footer>
        </>
      )}

      {/* ── RECORDER OVERLAY ──────────────────────────────────── */}
      {view === "recording" && (
        <div className="recorder-overlay">
          {countdownVal !== null && (
            <div className="countdown-display">
              <div className="countdown-number" key={countdownVal}>{countdownVal}</div>
            </div>
          )}

          <div className="recorder-preview-area">
            <video ref={screenRef} className="screen-preview" autoPlay muted playsInline></video>
            <video ref={webcamRef} className={`webcam-pip ${webcamEnabled ? '' : 'hidden'}`} autoPlay muted playsInline></video>
          </div>

          <div className="hud-container">
            <div className="hud-bar">
              {!isRecording ? (
                <div className="hud-state">
                  <button onClick={handleToggleMic} className={`hud-icon-btn ${micEnabled ? 'active' : ''}`} title="Toggle Microphone">
                    {micEnabled ? <Mic size={18} /> : <MicOff size={18} />}
                  </button>
                  <button onClick={handleToggleWebcam} className={`hud-icon-btn ${webcamEnabled ? 'active' : ''}`} title="Toggle Webcam">
                    {webcamEnabled ? <Video size={18} /> : <VideoOff size={18} />}
                  </button>
                  <button onClick={() => setAudioEnabled(!audioEnabled)} className={`hud-icon-btn ${audioEnabled ? 'active' : ''}`} title="Toggle System Audio">
                    {audioEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
                  </button>
                  
                  <div className="hud-sep"></div>
                  
                  <button onClick={() => setCountdownIdx((countdownIdx + 1) % countdownOptions.length)} className={`hud-icon-btn ${countdownOptions[countdownIdx] > 0 ? 'active' : ''}`} title="Countdown Timer">
                    <Timer size={18} />
                    <span className="countdown-label">{countdownOptions[countdownIdx] > 0 ? `${countdownOptions[countdownIdx]}s` : 'Off'}</span>
                  </button>
                  
                  <div className="hud-sep"></div>
                  
                  <button onClick={startRecording} className="rec-btn" title="Start Recording">
                    <div className="rec-dot"></div>
                  </button>
                </div>
              ) : (
                <div className="hud-state">
                  <div className={`rec-indicator ${isPaused ? 'paused-indicator' : ''}`}>
                    <div className={`rec-indicator-dot ${isPaused ? '' : 'blink'}`}></div>
                    <span className="rec-label">{isPaused ? 'PAUSED' : 'REC'}</span>
                  </div>
                  <span className={`rec-timer ${isPaused ? 'paused-timer' : ''}`}>{formatTime(recElapsed)}</span>
                  
                  <div className="hud-sep"></div>
                  
                  <button disabled className={`hud-icon-btn ${micEnabled ? 'active' : ''}`} title="Microphone (locked)">
                    <Mic size={18} />
                  </button>
                  
                  <div className="hud-sep"></div>
                  
                  <button onClick={togglePause} className={`hud-icon-btn ${isPaused ? 'hud-icon-green' : ''}`} title={isPaused ? "Resume" : "Pause"}>
                    {isPaused ? <Play size={18} fill="currentColor" strokeWidth={0} /> : <Pause size={18} fill="currentColor" strokeWidth={0} />}
                  </button>
                  <button onClick={stopRecording} className="hud-icon-btn hud-icon-red" title="Stop Recording">
                    <Square size={16} fill="currentColor" strokeWidth={0} />
                  </button>
                  <button onClick={cancelRecording} className="hud-icon-btn" title="Cancel Recording">
                    <X size={18} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── PLAYBACK OVERLAY ──────────────────────────────────── */}
      {view === "playback" && (
        <div className="playback-overlay">
          <div className="playback-container">
            <div className="playback-header">
              <h2>Recording Preview</h2>
              <button onClick={resetAndGoHome} className="hud-icon-btn" title="Close">
                <X size={18} />
              </button>
            </div>

            <div 
              className="playback-video-area" 
              ref={pbVideoAreaRef}
              onMouseMove={handlePbMouseMove}
              onMouseLeave={handlePbMouseLeave}
            >
              <video 
                ref={pbVideoRef} 
                className="playback-video" 
                playsInline
                onPlay={() => setPbIsPlaying(true)}
                onPause={() => setPbIsPlaying(false)}
                onEnded={() => setPbIsPlaying(false)}
                onLoadedMetadata={(e) => {
                  setPbDuration(e.currentTarget.duration);
                }}
                onTimeUpdate={(e) => {
                  setPbCurrentTime(e.currentTarget.currentTime);
                }}
              ></video>
            </div>

            <div className="playback-controls-bar">
              <button 
                onClick={() => {
                  if (pbVideoRef.current) {
                    pbIsPlaying ? pbVideoRef.current.pause() : pbVideoRef.current.play();
                  }
                }} 
                className={`pb-play-btn ${pbIsPlaying ? 'is-playing' : ''}`}
              >
                {pbIsPlaying ? <Pause size={14} fill="currentColor" strokeWidth={0} /> : <Play size={14} fill="currentColor" strokeWidth={0} />}
              </button>

              <span className="pb-time">{formatTime(pbCurrentTime)}</span>

              <div className="pb-seek-wrapper">
                <div className="pb-track">
                  <div className="pb-progress" style={{ width: `${pbDuration ? (pbCurrentTime / pbDuration) * 100 : 0}%` }}></div>
                </div>
                <input 
                  type="range" 
                  min="0" 
                  max={pbDuration || 100} 
                  step="0.01" 
                  value={pbCurrentTime} 
                  onChange={(e) => {
                    if (pbVideoRef.current) {
                      pbVideoRef.current.currentTime = parseFloat(e.target.value);
                    }
                  }}
                  className="pb-seek-input" 
                />
                <div className="pb-thumb" style={{ left: `${pbDuration ? (pbCurrentTime / pbDuration) * 100 : 0}%` }}></div>
              </div>

              <span className="pb-time">{formatTime(pbDuration)}</span>

              <div className="pb-volume-group">
                {pbVolume <= 0.01 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                <div className="pb-volume-wrapper">
                  <div className="pb-volume-track">
                    <div className="pb-volume-fill" style={{ width: `${pbVolume * 100}%` }}></div>
                  </div>
                  <input 
                    type="range" 
                    min="0" max="1" step="0.01" 
                    value={pbVolume} 
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setPbVolume(v);
                      if (pbVideoRef.current) pbVideoRef.current.volume = v;
                    }}
                    className="pb-volume-input" 
                  />
                </div>
              </div>
              <div className="hud-sep" style={{ height: "16px", margin: "0 4px" }}></div>
              
              <button 
                onClick={() => setIsZoomActive(!isZoomActive)} 
                className={`hud-icon-btn ${isZoomActive ? 'active' : ''}`} 
                title="Toggle Smooth Zoom"
                style={{ width: 28, height: 28 }}
              >
                <ZoomIn size={16} />
              </button>
            </div>

            <div className="export-actions">
              <button onClick={handleDownload} className="btn-primary btn-lg">
                <Download size={16} /> Download WebM
              </button>
              <button onClick={resetAndGoHome} className="btn-ghost btn-lg">
                <Plus size={16} /> New Recording
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
