(function () {
  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.chimesEnabled = true;
      this.testStream = null;
      this.testSource = null;
      this.testAnalyser = null;
      this.testGain = null;
      this.testLoopback = false;
      this.testRaf = null;

      this.monitorSource = null;
      this.monitorAnalyser = null;
      this.monitorRaf = null;
      this.lastSpeaking = false;
      this.silenceCounter = 0;

      this.mediaRecorder = null;
      this.recordChunks = [];
      this.recordStartTs = 0;
      this.recordStream = null;
      this.ownsRecordStream = false;
    }

    ensureContext() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!this.ctx) {
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    playChime(type) {
      if (!this.chimesEnabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;

      const now = ctx.currentTime;
      const tones =
        type === 'join'
          ? [523.25, 659.25]
          : type === 'leave'
          ? [493.88, 392.0]
          : type === 'hand'
          ? [659.25, 783.99]
          : [587.33];

      tones.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.085);

        gain.gain.setValueAtTime(0.0001, now + idx * 0.085);
        gain.gain.exponentialRampToValueAtTime(0.055, now + idx * 0.085 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.085 + 0.22);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.085);
        osc.stop(now + idx * 0.085 + 0.24);
      });
    }

    async listDevices() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        return { inputs: [], outputs: [] };
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      return {
        inputs: list.filter((d) => d.kind === 'audioinput'),
        outputs: list.filter((d) => d.kind === 'audiooutput'),
      };
    }

    drawBars(canvas, data, color = '#10b981') {
      if (!canvas) return;
      const ctx2d = canvas.getContext('2d');
      const w = canvas.width;
      const h = canvas.height;
      ctx2d.clearRect(0, 0, w, h);

      const barCount = Math.max(12, Math.floor(w / 10));
      const gap = 3;
      const barW = Math.max(2, (w - gap * (barCount - 1)) / barCount);
      const step = Math.max(1, Math.floor(data.length / barCount));

      ctx2d.fillStyle = color;
      for (let i = 0; i < barCount; i++) {
        let sum = 0;
        for (let j = 0; j < step; j++) {
          sum += data[i * step + j] || 0;
        }
        const avg = sum / step / 255;
        const barH = Math.max(3, avg * (h - 6));
        const x = i * (barW + gap);
        const y = (h - barH) / 2;
        ctx2d.globalAlpha = 0.35 + avg * 0.65;
        ctx2d.beginPath();
        if (ctx2d.roundRect) {
          ctx2d.roundRect(x, y, barW, barH, 3);
        } else {
          ctx2d.rect(x, y, barW, barH);
        }
        ctx2d.fill();
      }
      ctx2d.globalAlpha = 1;
    }

    startSpeakingMonitor(stream, canvas, isMutedFn, onSpeakingChange) {
      this.stopSpeakingMonitor();
      const ctx = this.ensureContext();
      if (!ctx || !stream) return;

      this.monitorSource = ctx.createMediaStreamSource(stream);
      this.monitorAnalyser = ctx.createAnalyser();
      this.monitorAnalyser.fftSize = 256;
      this.monitorAnalyser.smoothingTimeConstant = 0.72;
      this.monitorSource.connect(this.monitorAnalyser);

      const freqData = new Uint8Array(this.monitorAnalyser.frequencyBinCount);
      const tick = () => {
        if (!this.monitorAnalyser) return;
        const muted = isMutedFn();
        this.monitorAnalyser.getByteFrequencyData(freqData);

        if (muted) {
          freqData.fill(0);
          this.drawBars(canvas, freqData, '#6c7b8e');
          if (this.lastSpeaking) {
            this.lastSpeaking = false;
            this.silenceCounter = 0;
            onSpeakingChange(false);
          }
        } else {
          this.drawBars(canvas, freqData, '#10b981');
          let sum = 0;
          for (let i = 0; i < freqData.length; i++) sum += freqData[i];
          const avg = sum / freqData.length;
          const active = avg > 16;

          if (active) {
            this.silenceCounter = 0;
            if (!this.lastSpeaking) {
              this.lastSpeaking = true;
              onSpeakingChange(true);
            }
          } else if (this.lastSpeaking) {
            this.silenceCounter += 1;
            if (this.silenceCounter > 16) {
              this.lastSpeaking = false;
              this.silenceCounter = 0;
              onSpeakingChange(false);
            }
          }
        }

        this.monitorRaf = requestAnimationFrame(tick);
      };
      tick();
    }

    stopSpeakingMonitor() {
      if (this.monitorRaf) {
        cancelAnimationFrame(this.monitorRaf);
        this.monitorRaf = null;
      }
      if (this.monitorSource) {
        try {
          this.monitorSource.disconnect();
        } catch (_err) {}
        this.monitorSource = null;
      }
      this.monitorAnalyser = null;
      this.lastSpeaking = false;
      this.silenceCounter = 0;
    }

    async startMicTest(constraints, canvas, loopback = false) {
      this.stopMicTest();
      const ctx = this.ensureContext();
      if (!ctx || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('المتصفح لا يدعم التقاط الصوت.');
      }
      this.testStream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
      this.testSource = ctx.createMediaStreamSource(this.testStream);
      this.testAnalyser = ctx.createAnalyser();
      this.testAnalyser.fftSize = 256;
      this.testSource.connect(this.testAnalyser);

      this.testLoopback = loopback;
      if (loopback) {
        this.testGain = ctx.createGain();
        this.testGain.gain.value = 0.7;
        this.testSource.connect(this.testGain);
        this.testGain.connect(ctx.destination);
      }

      const data = new Uint8Array(this.testAnalyser.frequencyBinCount);
      const loop = () => {
        if (!this.testAnalyser) return;
        this.testAnalyser.getByteFrequencyData(data);
        this.drawBars(canvas, data, loopback ? '#f59e0b' : '#10b981');
        this.testRaf = requestAnimationFrame(loop);
      };
      loop();
      return this.testStream;
    }

    stopMicTest() {
      if (this.testRaf) {
        cancelAnimationFrame(this.testRaf);
        this.testRaf = null;
      }
      if (this.testSource) {
        try {
          this.testSource.disconnect();
        } catch (_err) {}
        this.testSource = null;
      }
      if (this.testGain) {
        try {
          this.testGain.disconnect();
        } catch (_err) {}
        this.testGain = null;
      }
      this.testAnalyser = null;
      if (this.testStream) {
        this.testStream.getTracks().forEach((t) => t.stop());
        this.testStream = null;
      }
      this.testLoopback = false;
    }

    async startVoiceNoteRecording(existingStream, constraints) {
      if (!window.MediaRecorder) {
        throw new Error('تسجيل الرسائل الصوتية غير مدعوم في هذا المتصفح.');
      }

      let stream = existingStream;
      this.ownsRecordStream = false;
      if (!stream || stream.getAudioTracks().every((t) => t.readyState !== 'live')) {
        stream = await navigator.mediaDevices.getUserMedia({ audio: constraints });
        this.ownsRecordStream = true;
      }
      this.recordStream = stream;

      // Record on a cloned track so muting/unmuting the call track stays clean
      const track = stream.getAudioTracks()[0].clone();
      track.enabled = true;
      const recStream = new MediaStream([track]);

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

      this.recordChunks = [];
      this.recordStartTs = Date.now();
      this.mediaRecorder = new MediaRecorder(
        recStream,
        mimeType ? { mimeType, audioBitsPerSecond: 32000 } : undefined
      );

      this.mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          this.recordChunks.push(ev.data);
        }
      };

      this.mediaRecorder.start(200);
      return mimeType || 'audio/webm';
    }

    stopVoiceNoteRecording(cancel = false) {
      return new Promise((resolve) => {
        const recorder = this.mediaRecorder;
        if (!recorder) {
          resolve(null);
          return;
        }
        const elapsed = Math.max(0.5, (Date.now() - this.recordStartTs) / 1000);
        const streamToClean = recorder.stream;

        recorder.onstop = () => {
          streamToClean.getTracks().forEach((t) => t.stop());
          if (this.ownsRecordStream && this.recordStream) {
            this.recordStream.getTracks().forEach((t) => t.stop());
          }
          this.mediaRecorder = null;
          this.recordStream = null;
          this.ownsRecordStream = false;

          if (cancel || this.recordChunks.length === 0) {
            this.recordChunks = [];
            resolve(null);
            return;
          }

          const mime = recorder.mimeType || 'audio/webm';
          const blob = new Blob(this.recordChunks, { type: mime });
          this.recordChunks = [];

          const reader = new FileReader();
          reader.onloadend = () => {
            const dataUrl = String(reader.result || '');
            const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
            resolve({
              base64,
              mimeType: mime.split(';')[0] + (mime.includes('codecs=opus') ? ';codecs=opus' : ''),
              durationSec: elapsed,
            });
          };
          reader.readAsDataURL(blob);
        };

        try {
          recorder.stop();
        } catch (_err) {
          this.mediaRecorder = null;
          resolve(null);
        }
      });
    }
  }

  window.SadaAudio = new AudioEngine();
})();
