/* POISE Receipt Printer — section script.
   Vanilla JS, no dependencies. One IIFE initializes every receipt-printer
   section on the page (guarded so a second copy of this file never
   double-initializes). Sound is synthesized with the Web Audio API:
   a tick per line for the stepped feed, a low whir for the smooth feed,
   and a ding when the order completes. No audio files. */

(function () {
  'use strict';

  if (window.__ppReceiptInit) return;
  window.__ppReceiptInit = true;

  /* ---------------- sound engine ---------------- */

  var audioCtx = null;
  var noiseBuf = null;

  function getAudioContext() {
    try {
      if (typeof window === 'undefined') return null;
      var Ctor =
        window.AudioContext ||
        window.webkitAudioContext;
      if (!Ctor) return null;
      if (!audioCtx) audioCtx = new Ctor();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (e) {
      return null;
    }
  }

  function getNoiseBuffer(ctx) {
    if (!noiseBuf || noiseBuf.sampleRate !== ctx.sampleRate) {
      var buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      var data = buffer.getChannelData(0);
      for (var i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      noiseBuf = buffer;
    }
    return noiseBuf;
  }

  function playClick(ctx, when, loud) {
    var source = ctx.createBufferSource();
    source.buffer = getNoiseBuffer(ctx);
    var band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 2600;
    band.Q.value = 1.2;
    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0, when);
    gain.gain.linearRampToValueAtTime(loud, when + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, when + 0.05);
    source.connect(band);
    band.connect(gain);
    gain.connect(ctx.destination);
    source.start(when);
    source.stop(when + 0.06);
  }

  /* Nine ticks, one per printed line, across the two-second stepped feed. */
  function playSteppedFeed() {
    var ctx = getAudioContext();
    if (!ctx) return function () {};
    var timers = [];
    var stepMs = 2000 / 9;
    for (var i = 0; i < 9; i++) {
      (function (index) {
        timers.push(
          setTimeout(function () {
            try {
              playClick(ctx, ctx.currentTime, index === 0 ? 0.6 : 0.45);
            } catch (e) {
              /* stay silent */
            }
          }, Math.round(index * stepMs))
        );
      })(i);
    }
    return function () {
      timers.forEach(clearTimeout);
    };
  }

  /* A continuous low whir for the whole smooth glide. */
  function playSmoothFeed() {
    var ctx = getAudioContext();
    if (!ctx) return function () {};
    try {
      var source = ctx.createBufferSource();
      source.buffer = getNoiseBuffer(ctx);
      source.loop = true;
      var low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 750;
      var gain = ctx.createGain();
      var now = ctx.currentTime;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.12);
      gain.gain.setValueAtTime(0.22, now + 0.95);
      gain.gain.linearRampToValueAtTime(0, now + 1.15);
      source.connect(low);
      low.connect(gain);
      gain.connect(ctx.destination);
      source.start(now);
      source.stop(now + 1.2);
      var timer = setTimeout(function () {
        try {
          source.stop();
        } catch (e) {
          /* already stopped */
        }
      }, 1250);
      return function () {
        clearTimeout(timer);
        try {
          source.stop();
        } catch (e) {
          /* already stopped */
        }
      };
    } catch (e) {
      return function () {};
    }
  }

  /* A soft two-note ding plus a paper-tear snap when the order completes. */
  function playComplete() {
    var ctx = getAudioContext();
    if (!ctx) return;
    try {
      var now = ctx.currentTime;
      [880, 1318.5].forEach(function (freq, i) {
        var osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        var gain = ctx.createGain();
        var start = now + i * 0.12;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(0.16, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.45);
      });
      var source = ctx.createBufferSource();
      source.buffer = getNoiseBuffer(ctx);
      var low = ctx.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = 480;
      var gain = ctx.createGain();
      gain.gain.setValueAtTime(0.28, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      source.connect(low);
      low.connect(gain);
      gain.connect(ctx.destination);
      source.start(now);
      source.stop(now + 0.1);
    } catch (e) {
      /* stay silent */
    }
  }

  /* ---------------- helpers ---------------- */

  /* Torn paper edge — a zig-zag cut along the bottom of the receipt. */
  function tornClipPath() {
    var teeth = 48;
    var depth = 5;
    var points = [];
    for (var i = 0; i <= teeth * 2; i++) {
      var x = 100 - (i / (teeth * 2)) * 100;
      var y = i % 2 === 0 ? '100%' : 'calc(100% - ' + depth + 'px)';
      points.push(x.toFixed(2) + '% ' + y);
    }
    return (
      'polygon(0 0, 100% 0, 100% calc(100% - ' +
      depth +
      'px), ' +
      points.join(', ') +
      ')'
    );
  }

  /* Deterministic barcode bars derived from the order number. */
  function barcodeBars(seed) {
    var hash = 0;
    for (var i = 0; i < seed.length; i++) {
      hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
    }
    var bars = [];
    for (var j = 0; j < 32; j++) {
      var bit = (hash >> (j % 24)) & 1;
      var wide = (hash >> ((j * 7) % 24)) & 1;
      bars.push(bit ? (wide ? 4 : 2) : 1);
    }
    return bars;
  }

  /* ---------------- one printer ---------------- */

  function initPrinter(root) {
    var feed = root.dataset.feed || 'stepped';
    var soundOn = root.dataset.sound !== 'false';
    var autoplay = root.dataset.autoplay !== 'false';
    var orderNo = root.dataset.order || 'PQ-1042';
    var reduceMotion =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    var statusText = root.querySelector('[data-pp-status-text]');
    var labels = statusText
      ? {
          processing: statusText.dataset.labelProcessing,
          printing: statusText.dataset.labelPrinting,
          complete: statusText.dataset.labelComplete,
        }
      : { processing: '', printing: '', complete: '' };
    var wrap = root.querySelector('[data-pp-wrap]');
    var shadow = root.querySelector('[data-pp-shadow]');
    var seal = root.querySelector('[data-pp-seal]');
    var paper = root.querySelector('[data-pp-paper]');
    var iconWorking = root.querySelector('[data-pp-icon-working]');
    var iconDone = root.querySelector('[data-pp-icon-done]');
    var reprintBtn = root.querySelector('[data-pp-reprint]');
    var startBtn = root.querySelector('[data-pp-start]');
    var muteBtn = root.querySelector('[data-pp-mute]');

    if (paper) paper.style.clipPath = tornClipPath();

    var barcode = root.querySelector('[data-pp-barcode]');
    if (barcode) {
      barcodeBars(orderNo).forEach(function (w) {
        var bar = document.createElement('i');
        bar.style.width = w + 'px';
        barcode.appendChild(bar);
      });
    }

    var timers = [];
    var stopFeed = null;

    function clearTimers() {
      timers.forEach(clearTimeout);
      timers = [];
      if (stopFeed) {
        stopFeed();
        stopFeed = null;
      }
    }

    function setStatus(stage) {
      if (!statusText) return;
      statusText.textContent = labels[stage] || '';
      statusText.classList.remove('pp-status-text--animate');
      void statusText.offsetWidth;
      statusText.classList.add('pp-status-text--animate');
    }

    function setStage(next) {
      root.dataset.stage = next;
      setStatus(next);
      if (iconWorking) iconWorking.hidden = next === 'complete';
      if (iconDone) iconDone.hidden = next !== 'complete';
      if (next === 'processing') {
        if (wrap) wrap.className = 'pp-paper-wrap pp-feed--hidden';
        if (shadow) shadow.hidden = true;
        if (seal) seal.hidden = true;
        if (reprintBtn) reprintBtn.hidden = true;
      } else if (next === 'printing') {
        if (shadow) shadow.hidden = false;
        if (wrap) {
          wrap.className =
            'pp-paper-wrap ' +
            (feed === 'stepped' ? 'pp-feed--stepped' : 'pp-feed--smooth');
        }
        if (soundOn && !reduceMotion) {
          stopFeed =
            feed === 'stepped' ? playSteppedFeed() : playSmoothFeed();
        }
      } else if (next === 'complete') {
        if (stopFeed) {
          stopFeed();
          stopFeed = null;
        }
        if (wrap) wrap.className = 'pp-paper-wrap pp-feed--done';
        if (seal) seal.hidden = false;
        if (soundOn && !reduceMotion) playComplete();
        if (reprintBtn) reprintBtn.hidden = false;
      }
    }

    function runCycle() {
      clearTimers();
      setStage('processing');
      if (reduceMotion) {
        setStage('complete');
        return;
      }
      timers.push(
        setTimeout(function () {
          setStage('printing');
        }, 1400)
      );
      var feedMs = feed === 'stepped' ? 2000 : 1150;
      timers.push(
        setTimeout(function () {
          setStage('complete');
        }, 1400 + feedMs)
      );
    }

    if (muteBtn) {
      muteBtn.addEventListener('click', function () {
        soundOn = !soundOn;
        muteBtn.classList.toggle('pp-mute--off', !soundOn);
        muteBtn.setAttribute('aria-pressed', String(soundOn));
        if (!soundOn && stopFeed) {
          stopFeed();
          stopFeed = null;
        }
      });
    }
    if (reprintBtn) reprintBtn.addEventListener('click', runCycle);
    if (startBtn) {
      startBtn.addEventListener('click', function () {
        startBtn.hidden = true;
        runCycle();
      });
    }

    /* Browsers only unlock audio after a user gesture. */
    function unlock() {
      getAudioContext();
    }
    window.addEventListener('pointerdown', unlock, { once: true });
    window.addEventListener('keydown', unlock, { once: true });

    if (autoplay) runCycle();
    else setStage('processing');
  }

  function initAll() {
    document.querySelectorAll('[data-pp-root]').forEach(initPrinter);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAll);
  } else {
    initAll();
  }
})();
