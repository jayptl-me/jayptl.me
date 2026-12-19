(function () {
  'use strict';

  const cols = 220;
  const rows = 85;
  const descriptions = {
    light:'Snow-covered peaks and blue ridges of the Indian Himalaya, drawn in ASCII.',
    dark:'Rain over a Gujarati village pond and sandstone pavilion, drawn in ASCII.'
  };
  const clamp = value => Math.max(0, Math.min(1, value));
  const wave = (t, period) => Math.sin(t * 2 * Math.PI / period);
  const smooth = t => t * t * (3 - 2 * t);
  const unit = value => value - Math.floor(value);
  const poseRate = 8;
  const loopSeconds = 60;
  const mod = (n, period) => ((n % period) + period) % period;
  const noise = (time, cells, seed) => {
    const phase = time * cells / loopSeconds;
    const cell = Math.floor(phase);
    const value = i => unit(Math.sin((mod(i,cells)+1)*127.1 + seed*311.7)*43758.5453)*2-1;
    const u = smooth(phase-cell);
    return value(cell)*(1-u)+value(cell+1)*u;
  };
  const wind = (time, x) => .72*noise(time-x*.003,13,17) + .28*noise(time-x*.004,23,53);
  const inkTones = Array.from({length:16},(_,i)=>{
    const a=i/15;
    return 'rgb('+Math.round(226-183*a)+' '+Math.round(241-182*a)+' '+Math.round(231-162*a)+')';
  });

  // Atlas rectangles and pinned torso, feet or waterline in the original 1254px sheet.
  const flightFrames = [
    [42,44,229,204,176,199], [348,119,235,173,474,169],
    [656,126,244,118,785,181], [960,128,256,94,1101,178],
  ];
  const perchFrames = [
    [356,409,223,161,493,563], [670,408,215,162,805,563],
    [980,420,217,150,1113,563],
  ];
  const brakeFrame = [50,339,222,248,164,482];
  const duckFrames = [
    [24,693,261,141,152,829], [334,712,275,122,470,829],
    [650,730,270,104,783,829], [963,699,255,135,1089,828],
    [53,989,214,186,167,1169], [366,1004,221,172,480,1170],
    [680,1025,225,152,790,1171], [995,992,204,183,1091,1169],
  ];
  const wingCycle = [0, 1, 2, 3, 2, 1];
  // One distinct pose per step, so at poseRate (8) a duck changes pose eight
  // times a second; the old 16-slot cycle reused poses and only moved twice a
  // second, which read as still.
  const swimCycle = [0, 1, 2, 3];
  const poseAt = (frames, time) => frames[Math.floor(time * poseRate) % frames.length];
  // Stem, tip, leaf radius and flexibility in the original 768 x 512 paintings.
  const pineTips = [
    [41,127,75,133,13,.14], [45,138,96,145,15,.13],
    [43,171,73,178,12,.16], [50,181,104,195,15,.13],
    [50,221,83,231,13,.16], [59,226,119,250,16,.12],
    [71,252,135,268,15,.14], [86,264,151,287,16,.16],
    [47,308,87,322,14,.11], [84,325,148,346,16,.14],
    [93,332,160,353,15,.16], [72,386,81,413,13,.24],
    [94,416,101,393,12,.28], [112,416,118,398,11,.26],
    [715,406,707,382,13,.24], [724,405,743,380,15,.24],
  ];
  const monsoonTips = [
    [162,102,162,132,13,.24], [173,99,178,128,12,.24],
    [190,104,192,132,11,.25], [208,105,210,123,9,.28],
    [223,103,228,129,12,.25], [243,95,249,116,11,.22],
    [350,132,344,169,16,.27], [365,132,361,177,15,.23],
    [377,144,376,185,16,.26], [389,149,388,201,17,.23],
    [404,156,406,211,17,.22], [419,151,418,192,14,.26],
    [424,131,440,164,14,.25], [440,127,449,150,11,.29],
    [451,130,463,155,12,.24], [478,112,483,139,13,.24],
    [515,125,512,151,10,.23], [527,124,530,151,12,.24],
    [544,118,550,146,11,.25], [644,120,650,147,13,.21],
    [660,118,667,145,12,.21],
    [138,194,106,177,26,.11], [152,184,153,152,28,.10],
    [163,194,200,176,25,.09], [210,211,214,192,13,.13],
    [293,225,281,199,23,.09], [311,221,324,200,19,.09],
    [460,237,443,202,21,.09], [479,235,486,178,23,.085],
    [495,227,518,193,23,.085], [367,293,366,273,11,.23],
    [383,294,390,276,13,.25], [271,296,282,281,10,.22],
    [648,368,653,344,12,.22], [662,363,671,339,13,.25],
  ];
  const lakeEdge = [[0,275],[519,275],[519,324],[580,357],[903,378],[975,405],[975,426],[0,426]];
  const pondDrops = Array.from({length: 15}, (_, i) => ({
    x: 38 + unit((i + 1) * .754) * 465,
    y: 285 + unit((i + 1) * .43 + .09) * 126,
    period: [4,5,6,7.5,10][i % 5],
    offset: i * 1.27,
  })).concat([
    {x:355,y:375,period:4,offset:2.85}, {x:449,y:398,period:5,offset:3.57},
    {x:640,y:393,period:6,offset:3.78}, {x:788,y:407,period:7.5,offset:4.61},
  ]);

  function makeCanvas(w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }

  function landscapePlate(image, width, height, fullHeight) {
    const scale = width / image.naturalWidth;
    const full = makeCanvas(width, fullHeight);
    const paint = full.getContext('2d');
    const small = makeCanvas(cols, Math.round(rows * fullHeight / height));
    small.getContext('2d').drawImage(image, 0, 0, small.width, small.height);
    paint.drawImage(image, 0, 0, width, fullHeight);
    paint.globalAlpha = .29;
    paint.drawImage(small, 0, 0, width, fullHeight);

    // The existing weather and wildlife are registered to this part of the painting.
    const top = (image.naturalHeight - height / scale) * .54;
    const offset = top * scale;
    const art = makeCanvas(width, height);
    art.getContext('2d', {willReadFrequently:true})
      .drawImage(full, 0, offset, width, height, 0, 0, width, height);
    return {full, art, top, offset};
  }

  function printImpression(painting, theme) {
    const columns = 61;
    const rows = 19;
    const drawing = makeCanvas(columns, rows).getContext('2d', {willReadFrequently:true});
    const marks = ' ..,:;=+x#@';
    const crop = theme === 'light' ? [172,137,536,266] : [280,107,473,275];
    drawing.drawImage(painting,...crop,0,0,columns,rows);
    const pixels = drawing.getImageData(0,0,columns,rows).data;
    const ink = (column,row) => {
      const i = 4 * (row * columns + column);
      const light = (pixels[i]*.21 + pixels[i+1]*.72 + pixels[i+2]*.07)/255;
      return theme === 'light' ? 1-light : light;
    };
    const lines = [];
    for (let row = 0; row < rows; row++) {
      let line = '';
      for (let column = 0; column < columns; column++) {
        const tone = ink(column,row);
        const edge = Math.abs(tone - ink(column,Math.max(row-1,0)));
        const texture = ((column * 13 + row * 23) % 17) / 17;
        const density = Math.max(0,Math.min(.999,(tone-.19)*1.28 + edge*1.15 + texture*.16));
        line += marks[Math.floor(density * marks.length)];
      }
      lines.push(line);
    }
    return lines.join('\n');
  }

  function connect(host) {
    const canvas = host.querySelector('canvas');
    const display = canvas.getContext('2d');
    if (!display) return;
    const impression = host.closest('footer')?.querySelector('.print-impression');
    const stage = makeCanvas(canvas.width, 426);
    const {width,height} = stage;
    const fullHeight = canvas.height;
    const g = stage.getContext('2d');
    const feather = g.createLinearGradient(0, 0, 0, height);
    feather.addColorStop(0, 'transparent');
    feather.addColorStop(18 / height, 'white');
    feather.addColorStop(1 - 18 / height, 'white');
    feather.addColorStop(1, 'transparent');
    const samples = makeCanvas(158, Math.round(61 * fullHeight / height));
    const scan = samples.getContext('2d', {willReadFrequently:true});
    const sw = samples.width, sh = samples.height;
    const sx = width / sw, sy = fullHeight / sh;
    const inkCellW = Math.ceil(sx), inkCellH = Math.ceil(sy);
    const inkColX = new Uint16Array(sw);
    const inkColW = new Uint16Array(sw);
    for (let col = 0; col < sw; col++) {
      const x0 = Math.floor(col * sx);
      inkColX[col] = x0;
      inkColW[col] = Math.floor((col + 1) * sx) - x0;
    }
    const inkRowY = new Uint16Array(sh);
    const inkRowH = new Uint16Array(sh);
    for (let row = 0; row < sh; row++) {
      const y0 = Math.floor(row * sy);
      inkRowY[row] = y0;
      inkRowH[row] = Math.floor((row + 1) * sy) - y0;
    }
    const inks = new Map();
    const alphaLevels = 24;
    const quantizeAlpha = value => Math.round(value * alphaLevels);
    const sceneFrames = new Map();
    const foliage = {};
    const coarseInk = ' .,:;+=x#';
    const view = host.querySelector('.footer-landscape-view');
    const reduce = matchMedia('(prefers-reduced-motion: reduce)');
    const prefersDark = matchMedia('(prefers-color-scheme: dark)');
    const fullRows = Math.round(rows * fullHeight / height);
    const cellW = width / cols, cellH = fullHeight / fullRows;
    const plate = {};
    const pending = new Set();
    const patches = new Map();
    let inkAtlas;
    let switchCapture;
    let mist;
    let wildlife;
    let wildlifeLoading;
    let active;
    let desired;
    let frame;
    let visible = false;
    let alive = true;
    let elapsed = 0;
    let lastPaint;
    let switchStart;
    let previous;
    const direction = () => document.documentElement.getAttribute('data-theme') || (prefersDark.matches ? 'dark' : 'light');
    const canAnimate = () => active && visible && !reduce.matches && !document.hidden;

    function stop() {
      cancelAnimationFrame(frame);
      frame = undefined;
      lastPaint = undefined;
      previous = undefined;
      switchStart = undefined;
      host.removeAttribute('data-motion-running');
    }

    function compose(theme, time, animate) {
      const current = active;
      active = theme;
      const phase = mod(time, loopSeconds);
      const scene = plate[theme];
      const relief = reliefPlate(theme, scene);
      const frame = sceneFrames.get(theme) ?? makeCanvas(width, fullHeight);
      sceneFrames.set(theme, frame);
      const paint = frame.getContext('2d');
      if (theme === 'dark') paint.filter='brightness(1.12) contrast(.96)';
      paint.drawImage(scene.full, 0, 0);
      paint.filter='none';

      if (animate) {
        g.globalAlpha = 1;
        g.filter = theme === 'dark' ? 'brightness(1.12) contrast(.96)' : 'none';
        g.drawImage(scene.art, 0, 0);
        g.filter = 'none';
        if (theme === 'light') mountains(phase);
        else monsoon(phase);

        // Fade local motion into the restored sky and foreground.
        g.save();
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'destination-in';
        g.fillStyle = feather;
        g.fillRect(0, 0, width, height);
        g.restore();
        paint.drawImage(stage, 0, scene.offset);
      }

      paint.drawImage(makeResponsiveInk(frame, animate ? Math.floor(phase * 10) : -1), 0, 0);
      paint.drawImage(relief, 0, 0);
      active = current;
      return frame;
    }

    function ensureInkAtlas() {
      if (inkAtlas) return inkAtlas;
      const atlas = makeCanvas((coarseInk.length - 1) * inkCellW, inkTones.length * inkCellH);
      const ctx = atlas.getContext('2d');
      ctx.font = '6.15px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let tone = 0; tone < inkTones.length; tone++) {
        ctx.fillStyle = inkTones[tone];
        const cy = (tone + .5) * inkCellH;
        for (let gIdx = 1; gIdx < coarseInk.length; gIdx++) {
          ctx.fillText(coarseInk[gIdx], (gIdx - .5) * inkCellW, cy);
        }
      }
      inkAtlas = atlas;
      return atlas;
    }

    function reliefPlate(theme, scene) {
      if (scene.relief) return scene.relief;
      const contour = makeCanvas(width, fullHeight);
      const pen = contour.getContext('2d');
      scan.drawImage(scene.full,0,0,sw,sh);
      pen.font = '8.5px monospace';
      pen.textAlign='center'; pen.textBaseline='middle';
      const data = scan.getImageData(0,0,sw,sh).data;
      const L = (c,r) => {const i=(r*sw+c)*4; return (.21*data[i]+.72*data[i+1]+.07*data[i+2])/255;};
      for (let r=2;r<sh-2;r++) for(let c=2;c<sw-2;c++) {
        const y=L(c,r), X=L(c+1,r)-L(c-1,r), Y=L(c,r+1)-L(c,r-1);
        const v=Math.hypot(X,Y), yy=r/sh;
        if (v < .088 || yy<.15 || yy>.83) continue;
        const along = Math.abs(X)<Math.abs(Y)*.44 ? '_' : Math.abs(Y)<Math.abs(X)*.38 ? '|' : X*Y>0 ? '/' : String.fromCharCode(92);
        pen.fillStyle = theme==='dark' ? (y>.45?'#f9dfb4':'#d8f7eb') : (y<.48?'#d9f1f9':'#264b73');
        pen.globalAlpha=Math.min(.64,(v-.074)*2.35);
        pen.fillText(along,(c+.5)*sx,(r+.5)*sy);
      }
      pen.globalAlpha=1;
      scene.relief=contour;
      return contour;
    }
    function makeResponsiveInk(frame, step) {
      let cached = inks.get(active);
      if (!cached) {
        const marks = makeCanvas(width, fullHeight);
        const cellCount = sw * sh;
        const grain = Float32Array.from({length: cellCount}, (_, i) => unit(Math.sin(i * 53.31) * 47218));
        cached = {
          canvas: marks,
          mark: marks.getContext('2d'),
          frame: undefined,
          fullReady: false,
          grain,
          prevLuma: new Float32Array(cellCount),
          stamps: new Int32Array(cellCount),
          currLuma: new Float32Array(cellCount),
        };
        inks.set(active, cached);
      }
      if (cached.frame === step) return cached.canvas;
      cached.frame = step;
      const atlas = ensureInkAtlas();
      const mark = cached.mark;
      const prevLuma = cached.prevLuma;
      const currLuma = cached.currLuma;
      const grainArr = cached.grain;
      const stamps = cached.stamps;
      const fullUpdate = !cached.fullReady || step === -1;
      const scene = plate[active];
      const readTop = fullUpdate ? 0 : Math.max(0, Math.floor(scene.offset / sy) - 1);
      const readBottom = fullUpdate ? sh : Math.min(sh, Math.ceil((scene.offset + height) / sy) + 1);
      const readH = readBottom - readTop;
      if (fullUpdate) {
        scan.drawImage(frame, 0, 0, sw, sh);
        mark.clearRect(0, 0, width, fullHeight);
        stamps.fill(0);
      } else {
        scan.drawImage(frame, 0, readTop * sy, width, readH * sy, 0, readTop, sw, readH);
      }
      const bytes = scan.getImageData(0, readTop, sw, readH).data;
      const inv255 = 1 / 255;
      for (let r = 0, dst = readTop * sw, bi = 0; r < readH; r++) {
        for (let c = 0; c < sw; c++, dst++, bi += 4) {
          currLuma[dst] = (bytes[bi] * .21 + bytes[bi + 1] * .72 + bytes[bi + 2] * .07) * inv255;
        }
      }
      const rowStart = fullUpdate ? 1 : Math.max(1, readTop - 1);
      const rowEnd = fullUpdate ? sh - 1 : Math.min(sh - 1, readBottom + 1);
      const maxChar = coarseInk.length - 1;
      for (let row = rowStart; row < rowEnd; row++) {
        const y0 = inkRowY[row], h0 = inkRowH[row];
        const rowOffset = row * sw;
        for (let col = 1; col < sw - 1; col++) {
          const cell = rowOffset + col;
          const y = currLuma[cell];
          const l = currLuma[cell - 1];
          const r = currLuma[cell + 1];
          const u = currLuma[cell - sw];
          const d = currLuma[cell + sw];
          if (
            !fullUpdate &&
            y === prevLuma[cell] &&
            l === prevLuma[cell - 1] &&
            r === prevLuma[cell + 1] &&
            u === prevLuma[cell - sw] &&
            d === prevLuma[cell + sw]
          ) continue;
          const x0 = inkColX[col], w0 = inkColW[col];
          const grain = grainArr[cell];
          const edge = Math.abs(l - r) + Math.abs(u - d);
          const coverage = 1 - smooth(clamp((grain - .64 - Math.min(.3, edge)) / .08));

          const density = clamp(y * .83 + grain * .17) * maxChar;
          const low = Math.floor(density), mix = density - low;
          const tone = smooth(clamp((y - .55) / .28));
          const toneY = Math.round(tone * 15) * inkCellH;
          const alpha = (.115 + .11 * grain + Math.min(.14, edge * .25)) * (1 - .31 * tone) * coverage * (edge > .06 ? 1.30 : .72);
          const loAlpha = low > 0 ? quantizeAlpha(alpha * (1 - mix)) : 0;
          const hiAlpha = mix > .10 ? quantizeAlpha(alpha * mix) : 0;
          const stamp = loAlpha || hiAlpha ? (low | (toneY / inkCellH << 4) | (loAlpha << 8) | (hiAlpha << 13)) : 0;
          if (stamps[cell] === stamp) continue;
          stamps[cell] = stamp;
          if (!fullUpdate) mark.clearRect(x0, y0, w0, h0);
          // Adjacent character weights trade gradually as clouds and highlighted edges pass.
          if (loAlpha) {
            mark.globalAlpha = loAlpha / alphaLevels;
            mark.drawImage(atlas, (low - 1) * inkCellW, toneY, inkCellW, inkCellH, x0, y0, w0, h0);
          }
          if (hiAlpha) {
            const hi = low + 1 < coarseInk.length ? low + 1 : maxChar;
            mark.globalAlpha = hiAlpha / alphaLevels;
            mark.drawImage(atlas, (hi - 1) * inkCellW, toneY, inkCellW, inkCellH, x0, y0, w0, h0);
          }
        }
      }
      mark.globalAlpha = 1;
      if (fullUpdate) {
        prevLuma.set(currLuma);
        cached.fullReady = true;
      } else {
        prevLuma.set(currLuma.subarray(readTop * sw, readBottom * sw), readTop * sw);
      }
      return cached.canvas;
    }

    function poster() {
      if (!active) return;
      display.drawImage(compose(active,elapsed,false),0,0);
    }

    function select() {
      if (!visible) return;
      if (!reduce.matches && !wildlifeLoading) {
        const image = new Image();
        image.src = host.dataset.wildlifeSheet;
        wildlifeLoading = image.decode().then(() => {
          if (alive) wildlife = image;
        }).catch(() => {});
      }
      const theme = direction();
      desired = theme;
      if (theme === active) return;
      if (pending.has(theme)) return;
      if (!plate[theme]) {
        pending.add(theme);
        // The fallback element is lazy and may still be hidden when themes change.
        const source = new Image();
        source.src = host.querySelector('[data-plate="'+theme+'"]').src;
        source.decode().then(()=>{
          if (!alive || plate[theme]) return;
          const scene = landscapePlate(source,width,height,fullHeight);
          foliage[theme]=prepareFoliage(scene,source,theme==='light'?pineTips:monsoonTips);
          if (theme==='light') {
            mist = [
              cloudTexture(source, 620, 218, 148, 36),
              cloudTexture(source, 200, 194, 164, 43),
            ];
          }
          const print = impression?.querySelector('[data-print="'+theme+'"]');
          if (print) print.textContent = printImpression(source, theme);
          plate[theme] = scene;
          if (theme===desired) choose(theme);
        }).catch(()=>{
          if (!alive || theme!==desired) return;
          stop();
          active=undefined;
          canvas.hidden=true;
          host.removeAttribute('data-ready');
        }).finally(() => pending.delete(theme));
      } else choose(theme);
    }

    function choose(theme) {
      const animate = active && active !== theme && canAnimate();
      if (animate) {
        if (!switchCapture) switchCapture = makeCanvas(width, fullHeight);
        switchCapture.getContext('2d').drawImage(canvas, 0, 0);
        previous = { capture: switchCapture };
      } else previous = undefined;
      switchStart=undefined;
      active=theme;
      canvas.dataset.scene=theme;
      canvas.setAttribute('aria-label',descriptions[theme]);
      canvas.hidden=false;
      host.setAttribute('data-ready','');
      if (animate) host.dataset.motionRunning='switch';
      else if (canAnimate()) display.drawImage(compose(active,elapsed,true),0,0);
      else poster();
      syncPlayback();
    }

    function drawSwitch(p,t) {
      const incoming = compose(active,t,true);
      if (p>=1) {
        display.drawImage(incoming,0,0);
        return;
      }
      display.drawImage(previous.capture,0,0);
      const east=active==='dark';
      const phaseStep=Math.floor(p*36);

      display.save();
      display.beginPath();
      let hasClip=false;
      for (let row=0;row<fullRows;row++) {
        const lag=.13*Math.sin(row*.19)+.055*Math.sin(row*1.73);
        const edge=Math.ceil(clamp(p*1.37-.17+lag)*cols)*cellW;
        if (!edge) continue;
        hasClip=true;
        const x=east ? 0 : width-edge;
        const y=row*cellH;
        // Break the incoming edge into the same cells as the printed art.
        const solid=Math.max(0,edge-3*cellW);
        if (solid) {
          const origin=east?0:width-solid;
          display.rect(origin,y,solid,cellH);
        }
        for (let cell=0;cell<3 && cell*cellW<edge;cell++) {
          if ((row+cell+phaseStep)%4===0) continue;
          const xx=east ? edge-(cell+1)*cellW : x+cell*cellW;
          display.rect(xx,y,cellW,cellH);
        }
      }
      if (hasClip) {
        display.clip();
        display.drawImage(incoming,0,0);
      }
      display.restore();
    }

    // Feather each moving region into the fixed art, especially around branches and the shore.
    function drift(x, y, rx, ry, dx, dy, opacity, waterPhase) {
      const key = x + ':' + y;
      let patch = patches.get(key);
      if (!patch) {
        const mask = makeCanvas(rx * 2, ry * 2);
        const ink = mask.getContext('2d');
        ink.scale(rx, ry);
        const falloff = ink.createRadialGradient(1, 1, .12, 1, 1, 1);
        falloff.addColorStop(0, '#fff');
        falloff.addColorStop(.54, 'rgba(255,255,255,.88)');
        falloff.addColorStop(1, 'rgba(255,255,255,0)');
        ink.fillStyle = falloff;
        ink.fillRect(0, 0, 2, 2);
        patch = { mask, layer: makeCanvas(mask.width, mask.height).getContext('2d') };
        patches.set(key, patch);
      }
      const { mask, layer } = patch;
      const left = x - rx;
      const top = y - ry;
      const art = plate[active].art;
      layer.clearRect(0, 0, mask.width, mask.height);
      if (waterPhase === undefined) {
        layer.drawImage(art, dx - left, dy - top);
      } else {
        for (let row = 0; row < mask.height; row += 3) {
          const h = Math.min(3, mask.height - row);
          const ripple = (row / mask.height) * 2.4 * wave(waterPhase - row * .054, 2.5);
          layer.drawImage(art, left - dx - ripple, top + row, mask.width, h, 0, row, mask.width, h);
        }
      }
      layer.globalCompositeOperation = 'destination-in';
      layer.drawImage(mask, 0, 0);
      layer.globalCompositeOperation = 'source-over';
      g.globalAlpha = opacity;
      g.drawImage(layer.canvas, left, top);
      g.globalAlpha = 1;
    }

    function cloudTexture(source, left, top, width, height) {
      const cloud = makeCanvas(width, height);
      const ink = cloud.getContext('2d', {willReadFrequently:true});
      ink.drawImage(source, left, top, width, height, 0, 0, width, height);
      const matte = ink.getImageData(0, 0, cloud.width, cloud.height);
      for (let y = 0; y < cloud.height; y++) {
        for (let x = 0; x < cloud.width; x++) {
          const px = (y * cloud.width + x) * 4;
          const lightness = (.2126 * matte.data[px] + .7152 * matte.data[px + 1] + .0722 * matte.data[px + 2]) / 255;
          const edge = Math.sin(Math.PI * x / (cloud.width - 1)) * Math.sin(Math.PI * y / (cloud.height - 1));
          matte.data[px + 3] = 255 * edge * clamp((lightness - .51) / .23);
        }
      }
      ink.putImageData(matte, 0, 0);
      return cloud;
    }

    function paintedPose(frame, x, y, breadth, heading, opacity = 1) {
      if (!wildlife) return;
      const [left, top, w, h, anchorX, anchorY] = frame;
      const atlasScale = wildlife.naturalWidth / 1254;
      const scale = breadth / 240;
      g.save();
      g.globalAlpha = opacity;
      g.translate(x, y);
      g.scale(heading, 1);
      g.drawImage(wildlife, left * atlasScale, top * atlasScale, w * atlasScale, h * atlasScale,
        (left - anchorX) * scale, (top - anchorY) * scale, w * scale, h * scale);
      g.restore();
    }

    function flyingFrame(time) {
      const beat = time % 2.5;
      const index = beat < .81 ? poseAt(wingCycle, beat) : 3;
      return flightFrames[index];
    }

    function prepareFoliage(scene, source, definitions) {
      const ratio=width/source.naturalWidth;
      const joints=definitions.map(([sx,sy,tx,ty,radius,flex])=>{
        const x=sx*ratio, y=(sy-scene.top)*ratio;
        const tipX=tx*ratio, tipY=(ty-scene.top)*ratio;
        const reach=Math.hypot(tipX-x,tipY-y);
        return {
          x, y, tipX, tipY, radius:radius*ratio, flex,
          reach, angleLimit:(flex>.18 ? 7 : 5)/reach, lightScale:flex>.18 ? 7 : 2,
          sin:0, cos:0, light:0, prevAngle:NaN, prevLight:NaN, changed:true,
        };
      });
      // Every active pixel gets one strongest joint so overlapping masks cannot double the paint.
      const owners=new Int16Array(width*height).fill(-1);
      const influence=new Float32Array(width*height);
      for (const [order,joint] of joints.entries()) {
        const {x,y,tipX,tipY,radius,reach:length}=joint;
        const axisX=tipX-x, axisY=tipY-y;
        const ux=axisX/length, uy=axisY/length;
        const left=Math.max(0,Math.floor(Math.min(x,tipX)-radius*1.25));
        const right=Math.min(width,Math.ceil(Math.max(x,tipX)+radius*1.25));
        const top=Math.max(0,Math.floor(Math.min(y,tipY)-radius*1.25));
        const bottom=Math.min(height,Math.ceil(Math.max(y,tipY)+radius*1.25));
        for (let py=top;py<bottom;py++) for (let px=left;px<right;px++) {
          const dx=px-x, dy=py-y;
          const along=dx*ux+dy*uy;
          const side=dx*uy-dy*ux;
          const alongRadius=length*.65+radius*.52;
          const ellipse=Math.hypot((along-length*.60)/alongRadius,side/(radius*1.2));
          const strength=(1-smooth(clamp((ellipse-.49)/.51)))*smooth(clamp(along/(length*.49)));
          const at=py*width+px;
          if (strength>influence[at]) {
            owners[at]=order;
            influence[at]=strength;
          }
        }
      }
      const art=scene.art.getContext('2d').getImageData(0,0,width,height).data;
      const greenMask=new Uint8Array(width*height);
      for (let p=0,b=0;p<width*height;p++,b+=4) {
        const gVal=art[b+1];
        if (gVal>art[b+2]*1.11 && gVal>art[b]*1.11) greenMask[p]=1;
      }
      const tiles=[];
      const stride=64;
      const jointCounts=new Uint16Array(joints.length);
      const jointCursor=new Uint16Array(joints.length);
      for(let y=0;y<height;y+=stride)for(let x=0;x<width;x+=stride){
        const w=Math.min(stride,width-x),h=Math.min(stride,height-y);
        jointCounts.fill(0);
        let count=0;
        for(let py=0;py<h;py++)for(let px=0;px<w;px++){
          const owner=owners[(y+py)*width+x+px];
          if(owner>=0){ jointCounts[owner]++; count++; }
        }
        if(!count)continue;
        const spans=[];
        let offset=0;
        for(let j=0;j<joints.length;j++){
          const n=jointCounts[j];
          if(!n)continue;
          jointCursor[j]=offset;
          spans.push({joint:j,start:offset,end:offset+n});
          offset+=n;
        }
        const host=makeCanvas(w,h).getContext('2d');
        const rgba=host.createImageData(w,h);
        const pxArr=new Uint16Array(count);
        const pyArr=new Uint16Array(count);
        const byteArr=new Uint16Array(count);
        const wdxArr=new Float32Array(count);
        const wdyArr=new Float32Array(count);
        const weightArr=new Float32Array(count);
        for(let py=0;py<h;py++)for(let px=0;px<w;px++){
          const world=(y+py)*width+x+px;
          const owner=owners[world];
          if(owner<0)continue;
          const slot=jointCursor[owner]++;
          const joint=joints[owner];
          const weight=influence[world];
          const byte=(py*w+px)*4;
          rgba.data[byte+3]=255;
          pxArr[slot]=x+px;
          pyArr[slot]=y+py;
          byteArr[slot]=byte;
          wdxArr[slot]=weight*(x+px-joint.x);
          wdyArr[slot]=weight*(y+py-joint.y);
          weightArr[slot]=weight;
        }
        tiles.push({x,y,host,rgba,spans,px:pxArr,py:pyArr,byte:byteArr,wdx:wdxArr,wdy:wdyArr,weight:weightArr});
      }
      return {joints,tiles,art,greenMask};
    }

    function bendFoliage(t) {
      const {joints,tiles,art,greenMask}=foliage[active];
      for(let i=0;i<joints.length;i++){
        const joint=joints[i];
        const breeze=wind(t,joint.x);
        const flutter=noise(t-joint.x*.004,71+i%14,81+i)*(.38+.22*Math.abs(breeze));
        const angle=Math.max(-joint.angleLimit,Math.min(joint.angleLimit,joint.flex*(breeze+flutter)));
        const light=flutter*joint.lightScale;
        if (Math.abs(angle-joint.prevAngle)<1e-4 && Math.abs(light-joint.prevLight)<.05) {
          joint.changed=false;
        } else {
          joint.changed=true;
          joint.prevAngle=angle;
          joint.prevLight=light;
          joint.sin=Math.sin(angle);
          joint.cos=Math.cos(angle)-1;
          joint.light=light;
        }
      }
      const maxX=width-1.00001;
      const maxY=height-1.00001;
      const rowBytes=width*4;
      for(let ti=0;ti<tiles.length;ti++){
        const tile=tiles[ti];
        const {x,y,host,rgba,spans,px,py,byte,wdx,wdy,weight}=tile;
        let dirty=false;
        for(let si=0;si<spans.length;si++){
          if(joints[spans[si].joint].changed){ dirty=true; break; }
        }
        if (dirty) {
          const out=rgba.data;
          for(let si=0;si<spans.length;si++){
            const span=spans[si];
            const {sin,cos,light}=joints[span.joint];
            for(let i=span.start,end=span.end;i<end;i++){
              const dxw=wdx[i], dyw=wdy[i];
              // Pull source pixels around the stem. The remap fades to identity at the stem and rim.
              let xx=px[i]+cos*dxw+sin*dyw;
              if (xx<0) xx=0; else if (xx>maxX) xx=maxX;
              let yy=py[i]+cos*dyw-sin*dxw;
              if (yy<0) yy=0; else if (yy>maxY) yy=maxY;
              const u=xx|0, v=yy|0, a=xx-u, b=yy-v;
              const ia=1-a, ib=1-b;
              const w00=ia*ib, w10=a*ib, w01=ia*b, w11=a*b;
              const idx=v*width+u;
              const base=idx*4, other=base+rowBytes;
              const shade=greenMask[idx]?light*weight[i]:0;
              const dst=byte[i];
              out[dst]=art[base]*w00+art[base+4]*w10+art[other]*w01+art[other+4]*w11+shade;
              out[dst+1]=art[base+1]*w00+art[base+5]*w10+art[other+1]*w01+art[other+5]*w11+shade;
              out[dst+2]=art[base+2]*w00+art[base+6]*w10+art[other+2]*w01+art[other+6]*w11+shade;
            }
          }
          host.putImageData(rgba,0,0);
        }
        g.drawImage(host.canvas,x,y);
      }
    }

    function mountains(t) {
      bendFoliage(t);
      if (mist) {
        for (let i = 0; i < 4; i++) {
          const span = 276 + i * 31;
          const x = 26 + i * 268 + (19 + i*38) * wave(t + 6 + i*9, i%2 ? 30 : 60);
          const y = 140 + i * 24 + wave(t + i * 3, 30) * 4;
          g.globalAlpha = .65 - i * .065;
          g.drawImage(mist[i % mist.length], x, y, span, 43 + i * 7);
        }
        g.globalAlpha = 1;
      }
      if (mist) {
        g.globalAlpha=.34;
        g.drawImage(mist[1],-130+77*wave(t+3,20),294,670,67);
        g.globalAlpha=1;
      }
      const flight = (t + 1.3) % 30;
      if (flight < 16) {
        const x = width + 27 - flight * 75;
        const y = 78 + flight * 2 + 8 * wave(flight, 13);
        paintedPose(flyingFrame(flight), x, y, 20, -1, .83);
        paintedPose(flyingFrame(flight + .31), x + 48, y + 12, 15, -1, .7);
      }
    }

    function roofBird(t) {
      const beat=(t+1.15)%30;
      const x=843,y=41;
      if (beat<3.92) {
        const u=beat/3.92;
        paintedPose(flyingFrame(beat),x-10-227*(1-u)**1.53,y-18-91*(1-u)**2,24,1,.95);
      } else if(beat<4.14) {
        const u=smooth((beat-3.92)/.22);
        paintedPose(brakeFrame,x-10+8.3*u,y-18+10.2*u,24,1);
      } else if (beat<11.7) {
        const settle=smooth(clamp((beat-4.14)/.15));
        const head=beat>6.6 && beat<6.9 ? 1 : beat>8.85 && beat<9.12 ? 2 : 0;
        paintedPose(perchFrames[head],x,y-2*(1-settle),24,1);
      } else if (beat<11.86) {
        const lift=(beat-11.7)/.16;
        paintedPose(perchFrames[0],x+lift*3,y-lift*6,24,1);
      } else if (beat<15.8) {
        const u=(beat-11.86)/(15.8-11.86);
        paintedPose(flyingFrame(beat-11.86),x+1.3+u*272,y-11.8-u*64,24,1,.94);
      }
    }

    const ringLifetime = 2.8;
    const ringGlyphs=['.',':','-','=','_','~'];
    function ring(x, y, age, size, strength) {
      const p=age/ringLifetime, base = 4+size*1.35*(1-(1-p)**2);
      const energy = (1-p)**1.4;
      g.save();
      g.font='8px monospace'; g.textAlign='center'; g.textBaseline='middle';
      for(let ring=0;ring<2;ring++){
        if (ring && p<.18) continue;
        const radius = base*(ring ? .62 : 1);
        for(let j=0;j<15;j++){
          const theta=(j/14)*Math.PI;
          const gx=x+Math.cos(theta)*radius, gy=y+Math.sin(theta)*radius*.25;
          const lit = .52+.48*Math.cos(theta-.75)**2;
          g.globalAlpha=(ring ? .49 : .92)*energy*lit*strength;
          g.fillStyle=(j>6&&j<11)?'#f3dcb2':'#d7f4e8';
          g.fillText(ringGlyphs[Math.min(5,Math.floor(2+3*energy*lit))],gx,gy);
        }
      }
      if(age<.22) {g.globalAlpha=.9*(1-age/.22);g.fillStyle='#effcee';g.fillText('*',x,y-2);}
      g.restore();

    }

    function swimDuck(x, y, heading, breadth, opacity, time, foreshortened) {
      if (!wildlife) return;
      g.save();
      g.translate(x, y);
      g.scale(heading, 1);
      g.lineWidth = 1;
      g.globalAlpha = opacity * .43;
      g.strokeStyle = '#c0ccc1';
      const paddle = wave(time, 2.0);
      g.beginPath();
      g.moveTo(-9, -.6);
      g.quadraticCurveTo(-23, 0, -39, 5 + paddle * 1.5);
      g.moveTo(-9, -1);
      g.quadraticCurveTo(-26, -2, -40, -4 - paddle);
      g.stroke();
      g.fillStyle = 'rgba(28,49,52,.42)';
      g.beginPath();
      g.ellipse(1, 1.4, breadth * .38, breadth * .052, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();

      const index = poseAt(swimCycle, time) + (foreshortened ? 4 : 0);
      paintedPose(duckFrames[index], x, y, breadth, heading, opacity);
    }

    function rainStroke(x, y, length, lean, alpha, lineWidth) {
      g.globalAlpha = alpha;
      g.lineWidth = lineWidth;
      g.beginPath();
      g.moveTo(x - lean, y - length);
      g.lineTo(x, y);
      g.stroke();
    }

    function rain(t, breeze) {
      g.strokeStyle = '#cfddd9';
      const slant = .20 + breeze * .10;
      for (let i = 0; i < 49; i++) {
        const depth = unit(i * .513 + .27);
        const p = unit(i * .618 + t * ((23+i%25)/loopSeconds));
        const x = 13 + (unit(i * .719) * width + p * (41 + breeze * 33)) % width;
        const y = p * (height + 52) - 25;
        const length = 7 + depth ** 2 * 22;
        const alpha = Math.sin(Math.PI * p) * (.17 + depth ** 2 * .28);
        rainStroke(x, y, length, length * slant, alpha, .76 + depth * .64);
      }
      // A handful of near drops stay readable around the pavilion in the narrower crop.
      for (let i = 0; i < 8; i++) {
        const p = unit(i * .371 + t * ((31+i*2)/loopSeconds));
        const x = 658 + unit(i * .598 + .11) * 294 + p * 44;
        const length = 16 + unit(i * .418) * 15;
        rainStroke(x, p * (height + 35) - 10, length, length * slant,
          .49 * Math.sin(Math.PI * p), 1.36);
      }
      g.globalAlpha = 1;

      // An impact starts both the surface fleck and its spreading reflection bands.
      let lakeClipped = false;
      for (const {x, y, period, offset} of pondDrops) {
        const age = (t + offset) % period;
        if (age < ringLifetime) {
          if (!lakeClipped) {
            g.save();
            g.beginPath();
            g.moveTo(lakeEdge[0][0], lakeEdge[0][1]);
            for (let i = 1; i < lakeEdge.length; i++) g.lineTo(lakeEdge[i][0], lakeEdge[i][1]);
            g.closePath();
            g.clip();
            lakeClipped = true;
          }
          ring(x, y, age, 11 + (y - 287) * .15, .72);
        }
      }
      if (lakeClipped) g.restore();
      g.strokeStyle = '#dce8e0';
      for (const {x, y, period, offset} of pondDrops) {
        const age = (t + offset) % period;
        if (age >= ringLifetime && age > period - 1.05) {
          const remaining = (period - age) / 1.05;
          const length = Math.min(22, Math.max(4, (y - 93) * (1 - remaining)));
          rainStroke(x - remaining * 47, y - remaining * (y - 93), length,
            length * slant, .48 * Math.sin(Math.PI * (1 - remaining * .92)), 1.17);
        }
      }

      // Water runs off the two exposed edges of the pavilion roof.
      g.strokeStyle = '#d8e4de';
      for (let i = 0; i < 5; i++) {
        const edge = i < 3 ? 744 : 927;
        const phase = unit((t + i * .59) / ([1.2,1.5,2,2.4,3][i]));
        if (phase < .57) {
          const fall = phase / .57;
          rainStroke(edge + i % 3 * 5 + fall * 10, 123 + 95 * fall ** 1.54,
            4 + 11 * fall, 1 + fall * 3, Math.sin(Math.PI * fall) * .65, 1.14);
        }
      }
      g.globalAlpha = 1;
    }

    function monsoon(t) {
      // Slide painted cloud texture only within exposed windows of sky.
      drift(100, 27, 96, 24, 15 * wave(t, 60), 2 * wave(t, 30), .91);
      drift(400, 58, 38, 23, 13 * wave(t + 5, 60), 1.5 * wave(t, 30), .78);
      drift(725, 64, 29, 16, 12 * wave(t + 7, 60), 1.7 * wave(t, 30), .79);
      bendFoliage(t);
      // The wind arrives at the water after it has traveled through the canopy.
      drift(209, 349, 143, 70, wind(t-1.2,209) * 11, 0, .9, t);
      drift(420, 363, 110, 51, wind(t-1.6,420) * 9, 0, .87, t + .6);
      rain(t, wind(t,540));
      for (let i = 0; i < 2; i++) {
        const time = t + (i === 0 ? 35 : 31);
        const swim = (time % loopSeconds) / loopSeconds;
        const x = -35 + swim * 590;
        const y = 345 + i * 18 + 13*wave(swim+.22,1) + .7 * wave(t + i, 2.4);
        const opacity = 1 - smooth(clamp((x - 502) / 37));
        swimDuck(x, y, 1, i ? 36 : 32, opacity * (i ? .91 : .85), time, i === 0);
      }
      roofBird(t);
    }

    function tick(now) {
      if (lastPaint===undefined || now-lastPaint>=1000/24) {
        elapsed += Math.min(100,now-(lastPaint??now))/1000;
        lastPaint=now;
        if (previous) {
          switchStart??=now;
          const progress=clamp((now-switchStart)/980);
          drawSwitch(progress,elapsed);
          if (progress===1) {
            previous=undefined;
            switchStart=undefined;
            host.dataset.motionRunning='ambient';
          }
        } else display.drawImage(compose(active,elapsed,true),0,0);
      }
      frame=requestAnimationFrame(tick);
    }

    function syncPlayback() {
      if (canAnimate()) {
        if (frame === undefined) {
          host.dataset.motionRunning = previous ? 'switch' : 'ambient';
          frame = requestAnimationFrame(tick);
        }
      } else if (frame !== undefined) {
        stop();
        poster();
      }
    }

    function onMotionPreference() {
      select();
      syncPlayback();
    }

    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(([entry])=>{
      visible=entry.isIntersecting;
      select();
      syncPlayback();
    }) : null;
    if (observer) observer.observe(view);
    else { visible=true; select(); }
    window.addEventListener('themechange',select);
    prefersDark.addEventListener('change',select);
    reduce.addEventListener('change',onMotionPreference);
    document.addEventListener('visibilitychange',syncPlayback);

    return () => {
      alive=false;
      stop();
      observer?.disconnect();
      window.removeEventListener('themechange',select);
      prefersDark.removeEventListener('change',select);
      reduce.removeEventListener('change',onMotionPreference);
      document.removeEventListener('visibilitychange',syncPlayback);
    };
  }

  window.Mount.register('footer-landscape', {
    mount: connect,
    unmount: (_host, cleanup) => cleanup?.()
  });
})();
