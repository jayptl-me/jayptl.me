// The surface of the lake as real shallow water: a current (x, y), its height (z) and how stirred it is (w).
// A hand pushes the current, the current piles the water up, the water runs away as waves and leaves small whirlpools behind.
// The grid lies flat on the lake, so everything is as squashed by distance as the photo is.
const FLAT = v => 2.6 * v + 2.7 * v * v, TOP = FLAT(.5), CELL = .0062;
const FLOW = `precision highp sampler2D;uniform sampler2D s,mk;uniform vec2 N;uniform vec4 F,A,V;uniform vec3 D;uniform float dt;
vec4 at(vec2 c){return texture(s,c/N);}
void main(){vec2 c=gl_FragCoord.xy;float X=${CELL.toFixed(4)};vec4 o0=at(c);vec4 q=at(c-o0.xy*dt/X);vec4 l=at(c-vec2(1.,0.)),r=at(c+vec2(1.,0.)),b=at(c-vec2(0.,1.)),t=at(c+vec2(0.,1.));vec4 m=(l+r+b+t)*.25;
 vec2 v=mix(q.xy,m.xy,.035);float h=mix(q.z,m.z,.060);float C=.0165;v-=dt*C*vec2(r.z-l.z,t.z-b.z)/(2.*X);h-=dt*((r.x-l.x)+(t.y-b.y))/(2.*X);
 // keep the small whirls alive for a while
 float w0=(r.y-l.y-t.x+b.x);vec2 e=vec2(abs(at(c+vec2(0.,2.)).x-at(c).x)-abs(at(c-vec2(0.,2.)).x-at(c).x),abs(at(c+vec2(2.,0.)).y-at(c).y)-abs(at(c-vec2(2.,0.)).y-at(c).y));e/=length(e)+1e-4;v+=dt*1.10*w0*vec2(e.x,-e.y);
 // the hand, as a short stroke from A.xy to A.zw moving at V.xy
 vec2 p=c*X,d=A.zw-A.xy;float k=clamp(dot(p-A.xy,d)/max(dot(d,d),1e-7),0.,1.),g=exp(-dot(p-A.xy-d*k,p-A.xy-d*k)/(V.z*V.z))*V.w;v=mix(v,V.xy*.8,g*.42);float st=q.w;st=max(st,g*min(1.,length(V.xy)*2.));
 // something dropped in
 if(D.z>0.){float y=length(p-D.xy);h+=D.z*(exp(-y*y/.0009)*-1.+exp(-pow((y-.045)/.016,2.))*.42);}
 v*=exp(-dt*.42);h*=exp(-dt*.50);st*=exp(-dt*.60);
 float Y=c.y*X,vv=(-2.6+sqrt(6.76+10.8*Y))/5.4;float wet=smoothstep(.02,.5,texture(mk,vec2(F.x+c.x/N.x*F.z,vv)).g);v*=mix(.82,1.,wet);h*=mix(.80,1.,wet);v=clamp(v,-1.1,1.1);o=vec4(v,clamp(h,-3.,3.),st);}`;
export function water(gl) {
  const P = prog(gl, FLOW, 'water'); let t = [], f = [], w = 0, h = 0, awake = 0, hand = null, was = null, drop = null, F0 = null;
  const size = F => { const W = Math.max(40, Math.round(F[2] * 1.505 / CELL)), H = Math.round(TOP / CELL); if (W === w && H === h) return; w = W; h = H; t.forEach(x => gl.deleteTexture(x)); f.forEach(x => gl.deleteFramebuffer(x)); t = []; f = []; for (let i = 0; i < 2; i++) { const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h); for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR); for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); const b = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, b); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, x, 0); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); t.push(x); f.push(b); } was = null; };
  const on = (u, v) => [(u - F0[0]) * 1.505, FLAT(Math.max(0, v))];
  return {
    TOP, get tex() { return t[0]; }, get size() { return [w, h]; }, get awake() { return awake > 0; },
    glide(u, v) { hand = [u, v]; awake = 7; }, lift() { hand = was = null; }, fall(u, v, z) { drop = [u, v, z]; awake = 7; },
    step(F, mk, k) {
      F0 = F; size(F); if (awake <= 0) return; awake -= k; gl.disable(gl.BLEND); gl.useProgram(P.p); gl.viewport(0, 0, w, h); gl.uniform2f(P.u('N'), w, h); gl.uniform4f(P.u('F'), ...F); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, mk); gl.uniform1i(P.u('mk'), 1); gl.uniform1i(P.u('s'), 0);
      const n = 3, d = Math.min(k, .034) / n, a = hand && on(...hand), b = was || a; let V = [0, 0, .013, 0]; if (a) { let x = (a[0] - b[0]) / Math.max(k, .004), y = (a[1] - b[1]) / Math.max(k, .004); const l = Math.hypot(x, y), m = Math.min(1, .85 / Math.max(l, 1e-4)); if (l > .01) V = [x * m, y * m, .017 + .012 * Math.min(1, l), Math.min(1, l * 4)]; } gl.uniform1f(P.u('dt'), d);
      for (let i = 0; i < n; i++) { if (a) gl.uniform4f(P.u('A'), b[0] + (a[0] - b[0]) * i / n, b[1] + (a[1] - b[1]) * i / n, b[0] + (a[0] - b[0]) * (i + 1) / n, b[1] + (a[1] - b[1]) * (i + 1) / n); gl.uniform4f(P.u('V'), ...V); if (drop && !i) { const q = on(drop[0], drop[1]); gl.uniform3f(P.u('D'), q[0], q[1], drop[2]); } else gl.uniform3f(P.u('D'), 0, 0, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, f[1]); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t[0]); gl.drawArrays(gl.TRIANGLES, 0, 3); t.reverse(); f.reverse(); }
      drop = null; was = a; hand = null; if (a === null) was = null;
    }
  };
}
