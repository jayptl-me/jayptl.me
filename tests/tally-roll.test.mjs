import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source = fs.readFileSync(new URL('../js/components/tally-roll.js', import.meta.url), 'utf8');

function harness({ reduced = false, observe = true } = {}) {
    let now = 0, serial = 0, reg;
    const queue = new Map(), watchers = [];
    class Observer {
        constructor(cb) { this.cb = cb; watchers.push(this); }
        observe(el) { this.el = el; }
        disconnect() { this.disconnected = true; }
        show(n = 1) { this.cb(Array.from({length:n}, () => ({isIntersecting:true, target:this.el}))); }
    }
    const window = {matchMedia: () => ({matches:reduced}), Mount:{register: (_name, entry) => {reg=entry;}}};
    if (observe) window.IntersectionObserver = Observer;
    new Function('window','performance','requestAnimationFrame','cancelAnimationFrame','IntersectionObserver',source)(
        window,{now:()=>now},
        fn=>{const id=++serial;queue.set(id,fn);return id;}, id=>queue.delete(id), observe?Observer:undefined
    );
    function element(target, options={}) {
        const attrs = {'data-tally':String(target)};
        if (options.decimals !== undefined) attrs['data-tally-decimals']=String(options.decimals);
        if (options.suffix !== undefined) attrs['data-tally-suffix']=options.suffix;
        let text = String(target), writes=0;
        return { classList:{add(){}}, getAttribute:n=>attrs[n]??null, setAttribute:(n,v)=>{attrs[n]=String(v);},
            get textContent(){return text;}, set textContent(v){writes++;text=String(v);}, get writes(){return writes;},
            clearWrites(){writes=0;} };
    }
    function tick(ms) {
        now += ms; const due=[...queue.values()];queue.clear();due.forEach(fn=>fn(now));
    }
    return {window,reg,watchers,queue,element,tick};
}

test('unchanged digits do not cause duplicate DOM writes; animation shape and final accessible label stay exact', () => {
    const h=harness();
    const options=[{target:31},{target:3},{target:4},{target:35,suffix:'+'},{target:3.5,decimals:1}];
    const rows=options.map(s=>h.element(s.target,s));
    const states=rows.map(e=>h.reg.mount(e));
    const previous=rows.map(e=>e.textContent);
    const changes=rows.map(()=>0);
    h.watchers.forEach(w=>w.show()); rows.forEach(e=>e.clearWrites());
    for(let elapsed=0;elapsed<=800;elapsed+=16){
        h.tick(elapsed===0?0:16);
        rows.forEach((e,i)=>{
            const s=options[i];
            const expected=h.window.TallyRoll.format(s.target*h.window.SnapEase(elapsed/800),e);
            assert.equal(e.textContent,expected,'frame '+elapsed+' row '+i);
            if(expected!==previous[i])changes[i]++;
            previous[i]=expected;
        });
    }
    rows.forEach((e,i)=>{
        assert.equal(e.writes,changes[i],'no identical text rewrites for row '+i);
        assert.equal(e.getAttribute('aria-label'),h.window.TallyRoll.format(options[i].target,e));
        h.reg.unmount(e,states[i]);
    });
    assert.equal(h.queue.size,0);
});

test('unmount cancels an active tally and queued observer callbacks cannot restart it', () => {
    const h=harness();
    const el=h.element(35),state=h.reg.mount(el),watch=h.watchers[0];
    watch.show(); h.tick(16); h.reg.unmount(el,state);
    el.clearWrites(); h.tick(16); watch.show();
    for(let i=0;i<60;i++)h.tick(16);
    assert.equal(el.writes,0);
    assert.equal(h.queue.size,0);
    assert.ok(watch.disconnected);
});

test('one animation per mount; remount can run independently', () => {
    const h=harness();
    const el=h.element(4),state=h.reg.mount(el);
    h.watchers[0].show(2);
    assert.equal(h.queue.size,1);
    h.tick(16);h.reg.unmount(el,state);
    assert.equal(h.queue.size,0);
    const next=h.reg.mount(el);h.watchers[1].show();
    h.tick(800);assert.equal(el.textContent,'4');
    h.reg.unmount(el,next);
});

test('reduced motion and missing IntersectionObserver still show final values without scheduling frames', () => {
    for(const config of [{reduced:true},{observe:false}]){
        const h=harness(config),el=h.element(3.5,{decimals:1,suffix:'+'});
        assert.equal(h.reg.mount(el),null);assert.equal(el.textContent,'3.5+');
        assert.equal(el.getAttribute('aria-label'),'3.5+');assert.equal(h.queue.size,0);
    }
});
