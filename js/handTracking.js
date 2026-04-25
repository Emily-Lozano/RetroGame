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
    this.lastFingerAngle = null;   // angle from palm center -> middle fingertip last frame
    this.rotationAccum = 0;        // running sum of fingertip arc angle (radians)
    this.rotateThreshold = 0.85;   // ~49°: how much arc fires one rotation
    this.rotateJitterFloor = 0.012; // per-frame deltas below this are treated as noise
    this.rotateIdleDecay = 0.88;   // when fingertip is essentially still, bleed off the accumulator
    this.lastY = null;
    this.lastYTime = 0;
    this.softDropping = false;
    this.softDropOn = false;
    this.lastHardDropAt = 0;

    this.zones = { left: 0.4, right: 0.6 };  // normalized x bands
    this.dropZoneY = 0.75; // hand must be in the bottom quarter to trigger soft drop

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

    // Palm center: use the middle MCP (base of the middle finger) alone.
    // The wrist landmark (lm[0]) is often clipped below the frame when the
    // user holds their hand up in front of the camera; MediaPipe still
    // infers a position for it (typically near y≈1.0), which would pull a
    // wrist+MCP average artificially downward and trigger soft drop even
    // when the visible hand is at the middle of the frame.
    const palmX = lm[9].x;
    const palmY = lm[9].y;

    // ===== Lateral move =====
    // The webcam image is mirrored visually, so left-on-screen corresponds
    // to landmarks with x > 0.5 (the mirrored side). Flip sign accordingly.
    const now = performance.now();
    if (now - this.lastMoveAt > 220) {
      if (palmX < this.zones.left)       { this.onMove(+1); this.lastMoveAt = now; } // hand on user's right (mirrored to left of frame)
      else if (palmX > this.zones.right) { this.onMove(-1); this.lastMoveAt = now; }
    }

    // ===== Rotation: arc the fingertips around the palm center =====
    // We measure the angle from the palm center to the middle fingertip
    // (lm[12]) and accumulate per-frame change as a running arc. When the
    // arc exceeds the threshold in either direction, we fire one rotate
    // and reset the accumulator. This makes slow continuous "knob-turning"
    // gestures register, where a single-frame delta check would miss them.
    // Visual mirror flips the rotation sense, so we negate to match the
    // direction the user sees their fingers swing.
    const fdx = lm[12].x - palmX;
    const fdy = lm[12].y - palmY;
    const fingerAngle = Math.atan2(fdy, fdx);
    if (this.lastFingerAngle !== null) {
      let d = fingerAngle - this.lastFingerAngle;
      while (d > Math.PI)  d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;

      if (Math.abs(d) < this.rotateJitterFloor) {
        // hand basically still — let any half-built rotation bleed off so
        // a stale partial sweep doesn't trigger when the user pauses
        this.rotationAccum *= this.rotateIdleDecay;
      } else {
        this.rotationAccum += d;
      }

      if (this.rotationAccum >= this.rotateThreshold) {
        this.onRotate(-1); // mirror flip: visual CW -> negative engine dir
        this.rotationAccum = 0;
      } else if (this.rotationAccum <= -this.rotateThreshold) {
        this.onRotate(+1);
        this.rotationAccum = 0;
      }
    }
    this.lastFingerAngle = fingerAngle;

    // Visualize the accumulator as an arc on the overlay (debug aid).
    if (Math.abs(this.rotationAccum) > 0.05) {
      ctx.strokeStyle = this.rotationAccum > 0 ? '#66f2c4' : '#ff5fa2';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(
        palmX * this.overlay.width,
        palmY * this.overlay.height,
        24,
        0,
        this.rotationAccum,
        this.rotationAccum < 0
      );
      ctx.stroke();
    }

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

    this.onDebug(`x:${palmX.toFixed(2)} y:${palmY.toFixed(2)} arc:${this.rotationAccum.toFixed(2)}`);
  }
}

window.HandTracker = HandTracker;
