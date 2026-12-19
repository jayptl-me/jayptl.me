import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('footer ink: nearly identical luma reuses unchanged painted glyphs', () => {
  const source = readFileSync(new URL('../js/components/footer-landscape.js', import.meta.url), 'utf8');
  const match = source.match(/    function makeResponsiveInk\(frame, step\) \{[\s\S]*?\n    \}/);
  assert.ok(match);
  const cells = new Map();
  let level = 120, draws = 0, clears = 0;
  const paint = {
    clearRect(x,y,w,h) {
      clears++;
      if (w===8 && h===8) cells.clear();
      else cells.delete(y*8+x);
    },
    drawImage(_atlas,sx,sy,_sw,_sh,x,y) {
      draws++;
      const key=y*8+x, ink=cells.get(key) || [];
      ink.push([sx,sy,this.globalAlpha]);
      cells.set(key,ink);
    },
  };
  const index=Uint16Array.from({length:8},(_,i)=>i), ones=new Uint16Array(8).fill(1);
  const ctx={
    inks:new Map(), active:'dark', width:8, fullHeight:8, height:8, sw:8, sh:8, sx:1, sy:1,
    unit:x=>x-Math.floor(x), clamp:x=>Math.max(0,Math.min(1,x)), smooth:x=>x*x*(3-2*x),
    quantizeAlpha:x=>Math.round(x*24), alphaLevels:24, ensureInkAtlas:()=>({}), inkCellW:1, inkCellH:1,
    coarseInk:' .,:;+=x#', inkColX:index, inkRowY:index, inkColW:ones, inkRowH:ones,
    makeCanvas:()=>({getContext:()=>paint}), plate:{dark:{offset:0}},
    scan:{drawImage(){},getImageData(){return {data:new Uint8ClampedArray(256).fill(level)};}},
  };
  vm.createContext(ctx);
  vm.runInContext(match[0],ctx);
  ctx.makeResponsiveInk({},0);
  assert.ok(draws>0 && cells.size>0);
  draws=clears=0;
  level=121;
  ctx.makeResponsiveInk({},1);
  assert.ok(clears<36, 'luma changes must not clear every eligible cell');
  const incremental=JSON.stringify([...cells].sort((a,b)=>a[0]-b[0]));
  ctx.makeResponsiveInk({},-1);
  assert.equal(JSON.stringify([...cells].sort((a,b)=>a[0]-b[0])), incremental,
    'incremental paint must match full reconstruction');
  level=3;
  ctx.makeResponsiveInk({},2);
  assert.notEqual(JSON.stringify([...cells].sort((a,b)=>a[0]-b[0])), incremental,
    'material change must not be skipped');
});
