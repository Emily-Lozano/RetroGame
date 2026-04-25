// =============================================================
// Hand tracking via MediaPipe Hands (loaded by CDN script tags).
// Emits high-level gestures for the game to consume:
//   onMove(dir)      // -1 / +1 — fired with debounce
//   onRotate(dir)    // -1 / +1 — fired with debounce
//   onSoftDrop(on)   // boolean — held while hand pushed down
//   onHardDrop()     // single-shot — fired on a fast downward flick
// =============================================================

class HandTracker {
  constructor({ video, overlay, onMove, onRotate, onSoftDrop, onHardDrop, onDebug }) {
    this.video = video;
    this.overlay = overlay;
    this.octx = overlay.getContext('2d');
    this.onMove = onMove || (() => {});
    this.onRotate = onRotate || (() => {});
    this.onSoftDrop = onSoftDrop || (() => {});
    this.onHardDrop = onHardDrop || (() => {});
    this.onDebug = onDebug || (() => {});

    // State
    this.lastMoveAt = 0;
    this.lastRotateAt = 0;
    this.lastAngle = null;
    this.lastY = null;
    this.lastYTime = 0;
    this.softDropping = false;
    this.softDropOn = false;
    this.lastHardDropAt = 0;

    this.zones = { left: 0.4, right: 0.6 };  // normalized x bands
    this.dropZoneY = 0.7; // hand below this y triggers soft drop

    this.hands = null;
    this.camera = null;
    this.running = false;
  }

  async start() {
    if (this.running) return;
    if (typeof Hands === 'undefined') {
      this.onDebug('MediaPipe not loaded');
      return;
    }
    this.hands = new Hands({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
    });
    this.hands.setOptions({
      maxNumHands: 1,
      modelComplexity: 0,
      minDetectionConfidence: 0.6,
      minTrackingConfidence: 0.5,
    });
    this.hands.onResults((r) => this.onResults(r));

    // getUserMedia camera
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 320, height: 240, facingMode: 'user' },
      audio: false,
    });
    this.video.srcObject = stream;
    await this.video.play();

    // Drive frames to MediaPipe
    if (typeof Camera !== 'undefined') {
      this.camera = new Camera(this.video, {
        onFrame: async () => { await this.hands.send({ image: this.video }); },
        width: 320, height: 240,
      });
      this.camera.start();
    } else {
      // fallback: requestAnimationFrame loop
      const loop = async () => {
        if (!this.running) return;
        await this.hands.send({ image: this.video });
        requestAnimationFrame(loop);
      };
      loop();
    }
    this.running = true;
    this.onDebug('camera on');
  }

  stop() {
    this.running = false;
    if (this.camera) this.camera.stop();
    if (this.video.srcObject) {
      this.video.srcObject.getTracks().forEach(t => t.stop());
      this.video.srcObject = null;
    }
  }

  onResults(results) {
    const ctx = this.octx;
    ctx.clearRect(0, 0, this.overlay.width, this.overlay.height);

    if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
      this.onDebug('no hand');
      // release soft drop if the hand left
      if (this.softDropOn) { this.softDropOn = false; this.onSoftDrop(false); }
      return;
    }
    const lm = results.multiHandLandmarks[0];
    // Landmarks: 0=wrist, 5=index_mcp, 9=middle_mcp, 12=middle_tip, 4=thumb_tip, 8=index_tip

    // Draw landmarks
    ctx.fillStyle = '#66f2c4';
    for (const p of lm) {
      ctx.beginPath();
      ctx.arc(p.x * this.overlay.width, p.y * this.overlay.height, 3, 0, Math.PI*2);
      ctx.fill();
    }

    // Palm center (avg of wrist + middle_mcp)
    const palmX = (lm[0].x + lm[9].x) / 2;
    const palmY = (lm[0].y + lm[9].y) / 2;

    // ===== Lateral move =====
    // The webcam image is mirrored visually, so left-on-screen corresponds
    // to landmarks with x > 0.5 (the mirrored side). Flip sign accordingly.
    const now = performance.now();
    if (now - this.lastMoveAt > 220) {
      if (palmX < this.zones.left)       { this.onMove(+1); this.lastMoveAt = now; } // hand on user's right (mirrored to left of frame)
      else if (palmX > this.zones.right) { this.onMove(-1); this.lastMoveAt = now; }
    }

    // ===== Rotation: angle from wrist (0) to middle_mcp (9) =====
    const dx = lm[9].x - lm[0].x;
    const dy = lm[9].y - lm[0].y;
    const angle = Math.atan2(dy, dx); // radians, -pi..pi
    if (this.lastAngle !== null) {
      let delta = angle - this.lastAngle;
      while (delta > Math.PI) delta -= 2*Math.PI;
      while (delta < -Math.PI) delta += 2*Math.PI;
      if (now - this.lastRotateAt > 350) {
        if (delta > 0.45)       { this.onRotate(+1); this.lastRotateAt = now; this.lastAngle = angle; }
        else if (delta < -0.45) { this.onRotate(-1); this.lastRotateAt = now; this.lastAngle = angle; }
        else this.lastAngle = angle;
      }
    } else this.lastAngle = angle;

    // ===== Soft drop while hand is in lower zone =====
    const wantDrop = palmY > this.dropZoneY;
    if (wantDrop !== this.softDropOn) {
      this.softDropOn = wantDrop;
      this.onSoftDrop(wantDrop);
    }

    // ===== Hard drop: fast downward flick =====
    if (this.lastY !== null) {
      const dt = now - this.lastYTime;
      const vy = (palmY - this.lastY) / Math.max(dt, 1) * 1000; // normalized y/sec
      if (vy > 1.6 && now - this.lastHardDropAt > 700) {
        this.onHardDrop();
        this.lastHardDropAt = now;
      }
    }
    this.lastY = palmY;
    this.lastYTime = now;

    this.onDebug(`x:${palmX.toFixed(2)} y:${palmY.toFixed(2)} a:${angle.toFixed(2)}`);
  }
}

window.HandTracker = HandTracker;
