import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Window } from 'happy-dom';
const source=fs.readFileSync(new URL('../js/components/stretch-rail.js',import.meta.url),'utf8');

function fixture({observe=true,reduced=false}={}) {
    const window=new Window({url:'https://example.invalid/projects',innerWidth:1363,innerHeight:936});
    const document=window.document;
    document.body.innerHTML='<div id="host"><fieldset class="stretch-rail"><legend>Filter</legend><span class="stretch-rail-thumb"></span>'
        + ['All','Web','Other'].map((s,i)=>'<input type="radio" name="filter" id="p'+i+'" '+(i===0?'checked':'')+'><label for="p'+i+'"><span class="stretch-rail-label">'+s+'</span><span class="stretch-rail-count">2</span></label>').join('')
        +'</fieldset></div>';
    const host=document.querySelector('#host'), rail=host.querySelector('.stretch-rail'),thumb=rail.querySelector('.stretch-rail-thumb');
    const labels=[...rail.querySelectorAll('label')];
    const boxes=[{x:5,w:80},{x:95,w:100},{x:205,w:100}];
    let reads=0,clock=0;
    labels.forEach((label,i)=>{
        Object.defineProperty(label,'offsetLeft',{get(){reads++;return boxes[i].x}});
        Object.defineProperty(label,'offsetWidth',{get(){reads++;return boxes[i].w}});
    });
    window.matchMedia=q=>({matches:q.includes('prefers-reduced-motion')?reduced:true});
    const watchers=[];
    class Observer {
        constructor(cb){this.cb=cb;this.targets=[];watchers.push(this);}
        observe(el){this.targets.push(el);}
        disconnect(){this.closed=true;}
        resize(target){this.cb([{target}]);}
    }
    if(observe)window.ResizeObserver=Observer;
    window.Mount={register(){}};
    const harnessWindow=observe ? window : {
        matchMedia:window.matchMedia, Mount:window.Mount,
        addEventListener:window.addEventListener.bind(window),
        removeEventListener:window.removeEventListener.bind(window)
    };
    new Function('window','document','performance','ResizeObserver',source)(harnessWindow,document,{now:()=>clock},observe?Observer:undefined);
    if(!observe)window.StretchRail=harnessWindow.StretchRail;
    const state=window.StretchRail.mount(host);
    const ghost=rail.querySelector('.stretch-rail-ghost');
    function pointer(type,x){
        clock+=16;
        thumb.dispatchEvent(new window.PointerEvent(type,{bubbles:true,button:0,clientX:x,pointerId:1}));
    }
    return {window,document,host,rail,thumb,labels,boxes,state,ghost,watchers,pointer,get reads(){return reads;},reset(){reads=0;},
        close(){window.StretchRail.unmount(host,state);window.happyDOM.abort()}};
}

test('stable drag reads boundaries once, while preserving every rubber-band position',()=>{
    const f=fixture();
    try{
        f.pointer('pointerdown',100);f.reset();
        for(let i=0;i<120;i++){
            f.pointer('pointermove',100+i*4);
            const raw=5+i*4,max=225;
            const expected=raw>max?max+Math.min(24,(raw-max)*0.55):raw;
            assert.equal(f.ghost.style.transform,'translateX('+expected+'px)');
        }
        assert.equal(f.reads,4,'only first move measures the two label bounds');
        f.pointer('pointerup',576);
        assert.equal(f.rail.querySelector('input:checked').id,'p2');
    }finally{f.close();}
});
test('resize or label size changes invalidate the cached drag geometry',()=>{
    const f=fixture();
    try{
        const ro=f.watchers[0];
        assert.ok(ro.targets.includes(f.rail)&&ro.targets.includes(f.labels[2]));
        f.pointer('pointerdown',100);f.pointer('pointermove',1000);
        assert.equal(f.ghost.style.transform,'translateX(249px)');
        f.boxes[2]={x:235,w:120};ro.resize(f.labels[2]);f.reset();
        f.pointer('pointermove',1000);assert.equal(f.ghost.style.transform,'translateX(299px)');assert.equal(f.reads,4);
        f.boxes[2]={x:245,w:130};f.window.dispatchEvent(new f.window.Event('resize'));f.reset();
        f.pointer('pointermove',1000);assert.equal(f.ghost.style.transform,'translateX(319px)');assert.equal(f.reads,4);
        ro.resize(f.rail);f.reset();f.pointer('pointermove',1000);assert.equal(f.reads,4);
        f.pointer('pointerup',1000);
    }finally{f.close();}
});
test('reduced motion keeps native radios; unmount removes drag listeners and observer',()=>{
    const quiet=fixture({reduced:true});
    try{assert.equal(quiet.ghost,null);assert.ok(!quiet.rail.classList.contains('is-draggable'));}
    finally{quiet.close()}
    const f=fixture();
    f.pointer('pointerdown',100);f.pointer('pointermove',140);
    const ghost=f.ghost, transform=ghost.style.transform,ro=f.watchers[0];
    f.window.StretchRail.unmount(f.host,f.state);
    f.reset();f.pointer('pointermove',190);
    assert.equal(ghost.style.transform,transform);assert.equal(f.reads,0);assert.ok(ro.closed);
    f.window.happyDOM.abort();
});

test('no ResizeObserver fallback keeps live geometry reads during drag',()=>{
    const f=fixture({observe:false});
    try{
        f.pointer('pointerdown',100);f.reset();
        f.pointer('pointermove',1000);assert.equal(f.ghost.style.transform,'translateX(249px)');
        f.boxes[2]={x:235,w:120};
        f.pointer('pointermove',1000);assert.equal(f.ghost.style.transform,'translateX(299px)');
        assert.equal(f.reads,8);
        f.pointer('pointerup',1000);
    }finally{f.close();}
});
