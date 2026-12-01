// Battlemax audio: every sound effect and the background music are synthesized with the Web Audio API.
// No audio files are downloaded. The audio context starts on the player's first tap (browsers require a gesture).
(function(){
  const S = { ctx: null, master: null, sfx: null, mus: null, comp: null, noise: null, sound: true, music: true, musicOn: false, timer: 0, duck: 1 };
  const midi = n => 440 * Math.pow(2, (n - 69) / 12);

  function init(){
    if (S.ctx) return S.ctx;
    const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
    const c = S.ctx = new AC();
    S.comp = c.createDynamicsCompressor(); S.comp.threshold.value = -14; S.comp.ratio.value = 4; S.comp.connect(c.destination);
    S.master = c.createGain(); S.master.gain.value = .9; S.master.connect(S.comp);
    S.sfx = c.createGain(); S.sfx.gain.value = S.sound ? .75 : 0; S.sfx.connect(S.master);
    S.mus = c.createGain(); S.mus.gain.value = 0; S.mus.connect(S.master);
    S.bat = c.createGain(); S.bat.gain.value = 0; S.bat.connect(S.master);
    const len = c.sampleRate * 1.5, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    S.noise = buf;
    return c;
  }
  const now = () => S.ctx.currentTime;

  // ---------- building blocks ----------
  function env(g, at, a, peak, dec, sustainTo){
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, .0002), at + a);
    g.gain.exponentialRampToValueAtTime(Math.max(sustainTo || .0001, .0001), at + a + dec);
  }
  function tone(f, dur, o){
    o = o || {}; const c = S.ctx, at = o.at || now();
    const osc = c.createOscillator(), g = c.createGain();
    osc.type = o.type || 'sine'; osc.frequency.setValueAtTime(f, at);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), at + (o.slide || dur));
    if (o.vib){ const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = o.vib; lg.gain.value = o.vibAmt || f*.02; l.connect(lg); lg.connect(osc.frequency); l.start(at); l.stop(at + dur + .05); }
    if (o.detune) osc.detune.value = o.detune;
    let node = osc;
    if (o.lp || o.bp || o.hp){ const fl = c.createBiquadFilter(); fl.type = o.lp ? 'lowpass' : o.bp ? 'bandpass' : 'highpass'; fl.frequency.value = o.lp || o.bp || o.hp; fl.Q.value = o.q || .8; osc.connect(fl); node = fl; }
    node.connect(g); g.connect(o.dest || S.sfx);
    env(g, at, o.a || .005, o.vol || .3, dur, o.sus);
    osc.start(at); osc.stop(at + (o.a || .005) + dur + .05);
  }
  function noise(dur, o){
    o = o || {}; const c = S.ctx, at = o.at || now();
    const src = c.createBufferSource(), g = c.createGain(), fl = c.createBiquadFilter();
    src.buffer = S.noise; src.loop = true;
    fl.type = o.type || 'lowpass'; fl.frequency.setValueAtTime(o.f || 2000, at); fl.Q.value = o.q || .7;
    if (o.to) fl.frequency.exponentialRampToValueAtTime(o.to, at + dur);
    src.connect(fl); fl.connect(g); g.connect(o.dest || S.sfx);
    env(g, at, o.a || .003, o.vol || .3, dur);
    src.start(at, Math.random()); src.stop(at + (o.a || .003) + dur + .05);
  }
  const metal = (at, vol, base) => { for (const [k, d] of [[1, .5], [1.42, .4], [2.09, .3], [2.77, .22], [3.6, .15]]) tone(base*k, d, { at, vol: vol * (1.2 - k*.22), type: 'sine', a: .002 }); noise(.05, { at, f: 5000, type: 'highpass', vol: vol*.6 }); };

  // ---------- sound effects ----------
  const FX = {
    click(at){ tone(1100, .04, { at, type: 'triangle', vol: .08 }); noise(.02, { at, f: 3000, type: 'highpass', vol: .05 }); },
    select(at){ tone(587, .07, { at, type: 'triangle', vol: .14 }); tone(880, .09, { at: at + .05, type: 'triangle', vol: .12 }); },
    invalid(at){ tone(140, .14, { at, type: 'square', vol: .07, lp: 600 }); },
    step(at, kind){
      if (kind === 'hoof'){ tone(220, .05, { at, vol: .12, to: 140 }); noise(.03, { at, f: 1800, type: 'bandpass', q: 2, vol: .14 }); }
      else if (kind === 'wheel'){ noise(.16, { at, f: 380, vol: .16 }); tone(70, .12, { at, vol: .06 }); }
      else if (kind === 'wing'){ noise(.18, { at, f: 600, to: 1600, type: 'bandpass', q: .8, vol: .16, a: .04 }); }
      else if (kind === 'stone'){ tone(60, .18, { at, vol: .22, to: 40 }); noise(.08, { at, f: 300, vol: .14 }); }
      else noise(.05, { at, f: 900, vol: .12 });
    },
    swing(at){ noise(.2, { at, f: 700, to: 3200, type: 'bandpass', q: 1.2, vol: .22, a: .04 }); },
    shoot(at){ noise(.12, { at, f: 2500, to: 900, type: 'bandpass', q: 2, vol: .18 }); tone(180, .08, { at, vol: .1, to: 90 }); },
    launch(at){ tone(95, .25, { at, type: 'sawtooth', vol: .07, lp: 400, vib: 18, vibAmt: 6 }); noise(.3, { at: at + .12, f: 500, to: 1500, type: 'bandpass', vol: .18, a: .05 }); },
    screech(at){ tone(1500, .38, { at, type: 'sawtooth', to: 720, vol: .09, bp: 1600, q: 3, vib: 24, vibAmt: 60 }); },
    roar(at){ tone(80, .5, { at, type: 'sawtooth', to: 55, vol: .12, lp: 300, vib: 9, vibAmt: 4 }); noise(.45, { at, f: 400, vol: .12, a: .06 }); },
    clang(at){ metal(at, .2, 1250); },
    thunk(at){ tone(150, .12, { at, vol: .3, to: 70 }); noise(.06, { at, f: 1200, vol: .16 }); },
    boomLow(at){ tone(95, .55, { at, vol: .5, to: 38 }); noise(.45, { at, f: 1400, to: 160, vol: .35 }); },
    slam(at){ tone(70, .7, { at, vol: .6, to: 30 }); noise(.55, { at, f: 600, to: 120, vol: .4 }); },
    destroy(at){ noise(.6, { at, f: 2400, to: 180, vol: .3 }); tone(130, .5, { at, vol: .25, to: 45 }); },
    capTick(at){ tone(170, .16, { at, vol: .3, to: 95 }); noise(.03, { at, f: 2500, type: 'highpass', vol: .08 }); },
    captured(at){ [72, 76, 79, 84].forEach((n, i) => tone(midi(n), .22, { at: at + i*.09, type: 'square', vol: .07, lp: 2400 })); tone(midi(60), .5, { at, type: 'triangle', vol: .12 }); },
    build(at){ metal(at, .12, 2100); tone(midi(88), .08, { at: at + .14, type: 'square', vol: .05, lp: 4000 }); tone(midi(93), .14, { at: at + .2, type: 'square', vol: .05, lp: 4000 }); },
    coins(at){ for (let i = 0; i < 3; i++) tone(midi(86 + i*3), .07, { at: at + i*.05, type: 'square', vol: .04, lp: 4000 }); },
    horn(at, soft){ const v = soft ? .05 : .09; tone(midi(57), .55, { at, type: 'sawtooth', vol: v, lp: 1100, a: .06 }); tone(midi(64), .5, { at: at + .28, type: 'sawtooth', vol: v, lp: 1100, a: .05 }); tone(midi(69), .7, { at: at + .5, type: 'sawtooth', vol: v*1.1, lp: 1300, a: .05 }); },
    power(at){ [62, 66, 69, 74, 78, 81, 86].forEach((n, i) => tone(midi(n), .3, { at: at + i*.055, type: 'triangle', vol: .1 })); noise(.9, { at: at + .2, f: 6000, type: 'highpass', vol: .06, a: .2 }); },
    powerHit(at, sup){ tone(65, .8, { at, vol: .55, to: 32 }); noise(.7, { at, f: 3000, to: 200, vol: .3 }); metal(at, .1, 900);
      [74, 78, 81, 86].forEach((n, i) => tone(midi(n), .5, { at: at + .05 + i*.04, type: 'sawtooth', vol: sup ? .05 : .035, lp: 3000 }));
      if (sup){ noise(.25, { at: at + .35, f: 5000, type: 'highpass', vol: .12 }); tone(55, .9, { at: at + .35, vol: .45, to: 30 }); } },
    heal(at){ [79, 83, 86].forEach((n, i) => tone(midi(n), .25, { at: at + i*.07, type: 'sine', vol: .08 })); },
    victory(at){ const m = [[67,.15],[67,.15],[67,.15],[72,.5],[71,.15],[72,.15],[76,.5],[79,.9]]; let t = at;
      for (const [n, d] of m){ tone(midi(n), d*.95, { at: t, type: 'square', vol: .07, lp: 2600 }); tone(midi(n-12), d*.95, { at: t, type: 'triangle', vol: .08 }); t += d; }
      for (const n of [48, 55, 60]) tone(midi(n), 1.2, { at: t - .9, type: 'sawtooth', vol: .04, lp: 900 }); },
    defeat(at){ const m = [[69,.4],[67,.4],[65,.4],[64,1.1]]; let t = at; for (const [n, d] of m){ tone(midi(n), d*.95, { at: t, type: 'triangle', vol: .1 }); tone(midi(n-12), d*.95, { at: t, type: 'sine', vol: .07 }); t += d; } }
  };
  // what each unit sounds like when it attacks and when its blow lands
  const KIND = { rifle: 'foot', rocket: 'foot', scout: 'hoof', tank: 'hoof', howitzer: 'wheel', flak: 'wheel', gunship: 'wing', heavy: 'stone' };
  const ATTACK = { rifle: 'swing', rocket: 'swing', scout: 'swing', tank: 'swing', howitzer: 'launch', flak: 'shoot', gunship: 'screech', heavy: 'roar' };
  const IMPACT = { rifle: 'clang', rocket: 'thunk', scout: 'clang', tank: 'clang', howitzer: 'boomLow', flak: 'thunk', gunship: 'clang', heavy: 'slam' };

  function play(name, delay, arg){
    if (!S.sound || !S.ctx || S.ctx.state !== 'running') return;
    const f = FX[name]; if (!f) return;
    try { f(now() + (delay || 0) + .01, arg); } catch(e){}
  }

  // ---------- music: a looping medieval march in D dorian ----------
  // 16 bars: lute arpeggios, a lute melody, bass, soft pad and frame drum. Notes are scheduled slightly ahead of time.
  const BPM = 92, EIGHTH = 60 / BPM / 2;
  const CH = [[50,53,57],[48,52,55],[46,50,53],[48,52,55], [50,53,57],[53,57,60],[48,52,55],[45,49,52],
              [50,53,57],[46,50,53],[53,57,60],[48,52,55], [46,50,53],[48,52,55],[45,49,52],[50,53,57]];
  const SCALE = [62,64,65,67,69,71,72,74,76,77];
  // A simple, sparse tune: long notes on the beat, with a quiet middle section so effects stay clear.
  const _ = null;
  const PHRASE_A = [[69,_,_,_,72,_,_,_],[72,_,_,_,67,_,_,_],[70,_,_,_,69,_,67,_],[69,_,_,_,_,_,_,_]];
  const PHRASE_B = [[69,_,_,_,74,_,_,_],[72,_,_,_,69,_,_,_],[67,_,69,_,72,_,_,_],[69,_,_,_,_,_,_,_]];
  const REST = [[_,_,_,_,_,_,_,_],[_,_,_,_,_,_,_,_],[_,_,_,_,_,_,_,_],[_,_,_,_,_,_,_,_]];
  const MEL = [...PHRASE_A, ...PHRASE_B, ...REST, ...PHRASE_B];
  let step = 0, nextAt = 0;
  function pluck(n, at, vol, dur){ tone(midi(n), dur || .55, { at, type: 'triangle', vol, lp: 2600, dest: S.mus }); tone(midi(n + 12), (dur || .55)*.5, { at, type: 'sine', vol: vol*.35, dest: S.mus }); }
  function schedule(){
    if (!S.ctx) return;
    while (nextAt < now() + .15){
      const bar = Math.floor(step / 8) % CH.length, e = step % 8, ch = CH[bar], at = nextAt;
      if (e === 0){
        tone(midi(ch[0] - 12), EIGHTH*7, { at, type: 'triangle', vol: .16, lp: 500, dest: S.mus });                     // bass
        for (const n of ch) tone(midi(n), EIGHTH*8, { at, type: 'sawtooth', vol: .018, lp: 700, a: .25, dest: S.mus, detune: (n%3-1)*6 });   // pad
      }
      if (e === 4) tone(midi(ch[0] - 5), EIGHTH*3, { at, type: 'triangle', vol: .1, lp: 500, dest: S.mus });
      if (e % 2 === 0) pluck(ch[[0,1,2,1][e/2]] + 12, at, .026, .5);                                                // gentle lute arpeggio on quarter notes
      const m = MEL[bar][e]; if (m) pluck(m, at, .032, e === 0 && bar % 4 === 3 ? 1.6 : .9);                        // sparse melody
      if (e === 0 || e === 4 || (e === 7 && bar % 2)) { tone(e === 0 ? 120 : 100, .22, { at, vol: .16, to: 60, dest: S.mus }); noise(.04, { at, f: 900, vol: .05, dest: S.mus }); }   // frame drum
      if (e % 2 === 1) noise(.05, { at, f: 7000, type: 'highpass', vol: .015, dest: S.mus });                    // shaker
      step++; nextAt += EIGHTH;
    }
  }
  // ---------- battle music: fast taiko drums, driving low-string ostinato and brass stabs in D minor ----------
  const BB = 60 / 150 / 4;                          // sixteenth notes at 150 bpm
  const BOST = [38,38,50,38, 38,50,38,41, 38,38,50,38, 36,48,36,40];    // ostinato (MIDI), one bar
  const BSTAB = { 0: [62,65,69], 8: [60,64,67], 12: [58,62,65] };       // brass chords on beats 1, 3, 4 of every other bar
  let bStep = 0, bNext = 0, bTimer = 0, bOn = false;
  function battleSchedule(){
    while (bNext < now() + .12){
      const e = bStep % 16, bar = Math.floor(bStep / 16), at = bNext, D = S.bat;
      tone(midi(BOST[e]), BB*.9, { at, type: 'sawtooth', vol: .06, lp: 900, dest: D });                                   // low strings
      if (e % 4 === 0){ tone(75, .3, { at, vol: .5, to: 40, dest: D }); noise(.08, { at, f: 600, vol: .12, dest: D }); }     // big taiko
      if (e === 6 || e === 14 || (e === 15 && bar % 2)){ tone(140, .14, { at, vol: .28, to: 80, dest: D }); }               // small taiko
      if (e % 2 === 1) noise(.03, { at, f: 6000, type: 'highpass', vol: .03, dest: D });
      if (bar % 2 === 0 && BSTAB[e]) for (const n of BSTAB[e]) tone(midi(n), BB*3, { at, type: 'sawtooth', vol: .035, lp: 1600, a: .01, dest: D });
      bStep++; bNext += BB;
    }
  }
  function battleStart(){
    if (!S.ctx || !S.music || bOn) return;
    bOn = true; bStep = 0; bNext = now() + .02;
    S.bat.gain.cancelScheduledValues(now()); S.bat.gain.setValueAtTime(.0001, now()); S.bat.gain.exponentialRampToValueAtTime(.5, now() + .25);
    if (S.musicOn){ S.mus.gain.cancelScheduledValues(now()); S.mus.gain.setTargetAtTime(.0001, now(), .12); }
    clearInterval(bTimer); bTimer = setInterval(battleSchedule, 30); battleSchedule();
  }
  function battleStop(){
    if (!bOn || !S.ctx) return; bOn = false;
    S.bat.gain.cancelScheduledValues(now()); S.bat.gain.setTargetAtTime(.0001, now(), .15);
    setTimeout(() => { if (!bOn) clearInterval(bTimer); }, 600);
    if (S.musicOn){ S.mus.gain.cancelScheduledValues(now()); S.mus.gain.setTargetAtTime(.38 * S.duck, now() + .3, .4); }
  }
  function musicStart(){
    if (!S.ctx || S.musicOn || !S.music) return;
    S.musicOn = true; step = 0; nextAt = now() + .1;
    S.mus.gain.cancelScheduledValues(now()); S.mus.gain.setValueAtTime(.0001, now()); S.mus.gain.exponentialRampToValueAtTime(.38 * S.duck, now() + 2);
    clearInterval(S.timer); S.timer = setInterval(schedule, 40); schedule();
  }
  function musicStop(fast){
    if (!S.musicOn || !S.ctx) return; S.musicOn = false;
    S.mus.gain.cancelScheduledValues(now()); S.mus.gain.setValueAtTime(Math.max(.0001, S.mus.gain.value), now()); S.mus.gain.exponentialRampToValueAtTime(.0001, now() + (fast ? .3 : 1.2));
    setTimeout(() => { if (!S.musicOn) clearInterval(S.timer); }, fast ? 400 : 1300);
  }
  function duck(level){ S.duck = level; if (S.ctx && S.musicOn){ S.mus.gain.cancelScheduledValues(now()); S.mus.gain.setTargetAtTime(.38 * level, now(), .2); } }

  // ---------- unlock on first gesture, pause when the tab is hidden ----------
  function unlock(){
    if (!init()) return;
    if (S.ctx.state === 'suspended') S.ctx.resume();
    if (S.music) musicStart();
  }
  ['pointerdown', 'keydown', 'touchend'].forEach(ev => window.addEventListener(ev, unlock, { passive: true }));
  document.addEventListener('visibilitychange', () => { if (!S.ctx) return; if (document.hidden) S.ctx.suspend(); else S.ctx.resume(); });

  window.Sound = {
    play,
    attack(type, delay){ play(ATTACK[type] || 'swing', delay); },
    impact(type, delay, killed){ play(IMPACT[type] || 'clang', delay); if (killed) play('destroy', (delay || 0) + .25); },
    steps(type, n, ms){ const k = KIND[type] || 'foot'; for (let i = 0; i < n; i++){ play('step', i * ms / 1000, k); if (k === 'hoof') play('step', i * ms / 1000 + .09, k); } },
    setSound(on){ S.sound = !!on; if (S.ctx) S.sfx.gain.setTargetAtTime(on ? .75 : 0, now(), .05); },
    setMusic(on){ S.music = !!on; if (on){ if (S.ctx){ if (S.ctx.state === 'suspended') S.ctx.resume(); musicStart(); } } else musicStop(); },
    duck, battleStart, battleStop,
    stopMusic: musicStop
  };
})();
