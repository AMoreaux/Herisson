// Sample positions directly from the story clock, including after a seek.
const tau = Math.PI * 2;
const ease = (t, a, b) => {
  const x = Math.max(0, Math.min(1, (t-a)/(b-a)));
  return x*x*(3-2*x);
};

export const windowLevel = (t,a,b,c,d) => ease(t,a,b)-ease(t,c,d);
export const immersion = t => windowLevel(t,172,179,255,269);

export function dreamLight(t) {
  return {
    meteor: ease(t, 26, 28) * (1-ease(t, 38, 41)),
    surface: ease(t, 130, 139) * (1-ease(t, 153, 158)),
    immersion: ease(t, 148, 157) * (1-ease(t, 256, 268)),
    sky: ease(t, 160, 185),
    islands: ease(t, 178, 197) * (1-ease(t, 230, 250)),
    ember: ease(t, 226, 244) * (1-ease(t, 262, 270)),
  };
}

function randomStream(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function glow(ctx, x, y, radius, color) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  g.addColorStop(1, color.slice(0, 7) + "00");
  ctx.fillStyle = g;
  ctx.fillRect(x-radius, y-radius, 2*radius, 2*radius);
}

// A dust lane between two ragged arms, painted once, far behind the moving stars.
function galaxy() {
  const sky = document.createElement("canvas");
  const size = sky.width = sky.height = 2048;
  const c = sky.getContext("2d"), rand = randomStream(337);
  c.fillStyle = "#03081b";
  c.fillRect(0, 0, size, size);
  c.globalCompositeOperation = "lighter";
  glow(c, 1220, 1000, 880, "#272152");
  glow(c, 600, 900, 600, "#034568");
  for (let i=0; i<2700; i++) {
    const x = rand()*size, side = rand()-.5;
    const y = 1000 + Math.sin(x*.012)*21 + 18*Math.cos(x*.033) + side*390;
    const warm = Math.abs(x-1040) < 280 && side > 0;
    glow(c, x, y, 12 + rand()**2*105, warm ? "#a654360d" : "#24479810");
  }
  for (let i=0; i<86000; i++) {
    const x = rand()*size, belt = rand()<.76;
    const y = belt ? 1010+(rand()+rand()+rand()-1.5)*155 : rand()*size;
    const r = .5 + rand()**10 * 1.65;
    c.fillStyle = rand()<.18 ? "#ffddac7a" : "#c2dcff6a";
    c.fillRect(x,y,r,r);
  }
  c.globalCompositeOperation = "source-over";
  for (let i=0; i<670; i++) {
    const x = rand()*size;
    glow(c,x,1000 + Math.sin(x*.012)*23 + 18*Math.cos(x*.033) + rand()*83, 9+rand()*63, "#080d2321");
  }
  for(let i=0;i<1300;i++){
    const x=rand()*size,y=rand()*size;
    c.fillStyle="#fffcf0ab";c.fillRect(x,y,1.8,1.8);
    if(i%11===0)glow(c,x,y,10,"#6dbfff8f");
  }
  return sky;
}

// A ring of broken ridges around a high summit. The roots taper to an
// inverted spur. Each triangular face has its own normal and snow line.
export function peak(seed) {
  const rand = randomStream(seed), n = 18, vertices = [], faces = [];
  const lean=rand()*.65-.32, breadth=.8+.36*rand();
  const ridges = Array.from({length:n}, () => .64 + rand()*.5);
  for (const [radius, height] of [[.01,1.1],[.25,.78],[.51,.44],[.8,.22],[1,0],[.77,-.21],[.33,-.44],[.01,-.82]]) {
    for (let i=0; i<n; i++) {
      const angle = tau*i/n;
      const r = radius * ridges[i] * (.82 + .32*rand());
      const spur=height>0 && radius>.1 ? Math.max(0,Math.sin(angle*3+seed))**5*.42 : 0;
      vertices.push([r*Math.cos(angle)*breadth+height*lean, height+spur+radius*(rand()-.5)*.32, r*Math.sin(angle)]);
    }
  }
  for (let i=0; i<vertices.length-n; i++) {
    const j = (i+1)%n ? i+1 : i+1-n;
    faces.push([i,j,i+n], [j,j+n,i+n]);
  }
  return {vertices,faces};
}

function mountain(ctx, mesh, x, y, scale, angle) {
  const sin = Math.sin(angle), cos = Math.cos(angle);
  const points = mesh.vertices.map(([u,v,w]) => {
    const z = w*cos-u*sin, perspective = 1/(1-z*.21);
    return [(u*cos+w*sin)*perspective, (-v+.14*z)*perspective, z];
  });
  const depth = f => points[f[0]][2]+points[f[1]][2]+points[f[2]][2];
  const order = mesh.faces.slice().sort((a,b) => depth(a)-depth(b));
  ctx.save();
  ctx.translate(x,y);
  ctx.scale(scale,scale);
  ctx.lineWidth = .65/scale;
  ctx.lineJoin = "round";
  for (const [i,j,k] of order) {
    const [a,b,c] = points[i], [d,e,f] = points[j], [g,h,l] = points[k];
    const nz = (d-a)*(h-b)-(e-b)*(g-a);
    if (nz >= 0) continue;
    const nx = (e-b)*(l-c)-(f-c)*(h-b), ny = (f-c)*(g-a)-(d-a)*(l-c);
    const light = (.66*nx+.61*ny-.3*nz) / Math.hypot(nx,ny,nz);
    const height = (mesh.vertices[i][1]+mesh.vertices[j][1]+mesh.vertices[k][1])/3;
    const snow = height > .51+.23*Math.sin(i*81);
    const hue = snow ? (light>.58 ? 31 : 207) : (height<0 ? 240 : 223);
    const luminance = snow ? 67+light*31 : Math.max(6,19+light*14+height*12);
    ctx.strokeStyle = ctx.fillStyle = `hsl(${hue} 44% ${luminance}%)`;
    ctx.beginPath();
    ctx.moveTo(a,b);ctx.lineTo(d,e);ctx.lineTo(g,h);ctx.closePath();
    ctx.fill();ctx.stroke();
  }
  ctx.restore();
}

function star(ctx,x,y,r,warm) {
  glow(ctx,x,y,r*17,warm ? "#fe5f1763" : "#4cdcff52");
  glow(ctx,x,y,r*5,warm ? "#ffad36dc" : "#a8ecffdd");
  ctx.fillStyle = warm ? "#ffecab" : "#f6ffff";
  ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill();
}

function dreamRenderer(reduced = false) {
  const rand = randomStream(1912);
  const dust = Array.from({length: 550}, () => [rand(),rand(),rand()]);
  const peaks = [7,14,39,73,109].map(peak);
  let sky;
  return (ctx,t) => {
    const {meteor,surface,immersion,sky:space,islands,ember} = dreamLight(t);
    const {width:w, height:h} = ctx.canvas, unit = Math.min(w,h);
    const motion = reduced ? 0 : t;
    ctx.save();
    if (meteor) {
      const s = ease(t,27,40);
      ctx.globalAlpha = meteor;
      ctx.globalCompositeOperation = "lighter";
      const dx = w*(reduced ? .14 : .6), dy = h*(reduced ? .09 : .42);
      const x = w*.5 + dx*(s-.5), y = h*.36+dy*(s-.5);
      const trail = ctx.createLinearGradient(x-dx*.42,y-dy*.42,x,y);
      trail.addColorStop(0,"#6fb9ff00");trail.addColorStop(1,"#eaffff");
      ctx.strokeStyle=trail;ctx.lineWidth=unit*.003;
      ctx.beginPath();ctx.moveTo(x-dx*.42,y-dy*.42);ctx.lineTo(x,y);ctx.stroke();
      star(ctx,x,y,unit*.006,false);
    }
    if (surface) {
      ctx.globalAlpha = surface;
      ctx.globalCompositeOperation = "lighter";
      const u=ease(t,129,152), y=h*(.59+.14*u);
      for (const [x,v,k] of dust) {
        const d=unit*(.001+.0018*k);
        ctx.fillStyle = `rgba(152,224,255,${.2+.18*Math.sin(motion*1.6+v*310)})`;
        ctx.fillRect(x*w, h*(.53+v*.45)+4*Math.sin(motion*1.5+v*70),d*2,d);
      }
      star(ctx,w/2,y,unit*.005,false);
      for(let i=0;i<5;i++){
        const f=(i*.2+motion*.115)%1;
        ctx.strokeStyle=`rgba(135,221,255,${(1-f)*.5})`;
        ctx.lineWidth=unit*.0015;
        ctx.beginPath();ctx.ellipse(w/2,y,unit*.44*f,unit*.065*f,0,0,tau);ctx.stroke();
      }
    }
    if (immersion) {
      ctx.save();
      ctx.globalCompositeOperation="source-over";
      const line = h*(1.1-1.23*ease(t,148,157));
      ctx.beginPath();ctx.moveTo(0,h);
      for(let x=0;x<=w+10;x+=10)ctx.lineTo(x,line+h*.016*Math.sin(x*12/w+motion*1.7));
      ctx.lineTo(w,h);ctx.clip();
      ctx.globalAlpha=1-ease(t,256,268);
      sky ??= galaxy();
      const side = Math.hypot(w,h)*1.13;
      ctx.save();
      ctx.translate(w*.5,h*.5);
      ctx.rotate(-.43 + (motion-190)*.003);
      ctx.drawImage(sky,-side/2,-side/2,side,side);
      ctx.restore();
      if(space<1){
        const water=ctx.createLinearGradient(0,0,0,h);
        water.addColorStop(0,"#249eae");water.addColorStop(.38,"#074260");water.addColorStop(1,"#02091d");
        ctx.globalAlpha=1-space;ctx.fillStyle=water;ctx.fillRect(0,0,w,h);
        ctx.globalCompositeOperation="lighter";
        for(let i=0;i<16;i++){
          const x=w*(.1+.8*randRay(i)+.03*Math.sin(motion*.36+i));
          const shaft=ctx.createLinearGradient(0,0,0,h*.88);
          shaft.addColorStop(0,"#66fff522");shaft.addColorStop(1,"#46c9ff00");
          ctx.fillStyle=shaft;ctx.beginPath();
          ctx.moveTo(x,0);ctx.lineTo(x+w*.03,0);ctx.lineTo(x*1.7-w*.21,h);ctx.lineTo(x*1.7-w*.46,h);ctx.fill();
        }
      }
      ctx.globalAlpha=1-ease(t,247,261);
      ctx.globalCompositeOperation="lighter";
      for(const [x,y,k] of dust){
        const z=1-((k+motion*.017)%1);
        const px=w*(.5+(x-.5)/(.4+z)), py=h*((y+Math.sin(k*57+motion*.28)*.013+10-motion*.02*(1-space))%1);
        const r=unit*.001/(z+.17);
        if (space<.7 && k>.72) {
          ctx.strokeStyle="#b6ffff80";ctx.lineWidth=unit*.001;ctx.beginPath();ctx.arc(px,py,r*3,0,tau);ctx.stroke();
        } else {
          ctx.fillStyle=`rgba(207,239,255,${.54+.33*Math.sin(x*900+motion)})`;
          ctx.fillRect(px,py,r,r);
        }
      }
      ctx.globalCompositeOperation="source-over";
      if(islands){
        ctx.globalAlpha=islands;
        const u=reduced ? .45 : ease(t,178,250);
        // More distant peaks cross the field more slowly than the foreground.
        const flight = [
          [.74,.26,.115,-.24],[.24,.39,.14,-.34],[1.17,.54,.24,-.58],
          [.1,.75,.32,-.8],[.87,.6,.42,-.95],
        ];
        for(const [i,[x,y,r,travel]] of flight.entries()) {
          const px=w*(x+travel*u);
          const py=h*y+unit*(.039*Math.sin(i+motion*.11));
          const size=unit*r*(.84+.56*u);
          if(px+size*1.6<0 || px-size*1.6>w)continue;
          mountain(ctx,peaks[i],px,py,size,1.5*i+motion*.038);
        }
      }
      ctx.globalAlpha=ease(t,242,259)*(1-ease(t,256,268));
      ctx.fillStyle="#100b19";ctx.fillRect(0,0,w,h);
      ctx.restore();
    }
    if(ember) {
      const s=ease(t,230,263);
      ctx.globalAlpha=ember;
      const x=w*(.5+.11*(1-s)*Math.cos(motion*.26)),y=h*(.53+.07*(1-s)*Math.sin(motion*.32));
      const size=unit*(.002+.021*s**3)*(.96+.09*Math.sin(motion*5));
      star(ctx,x,y,size,true);
    }
    ctx.restore();
  };
}

function randRay(i) {
  return Math.abs(Math.sin(i*67.44));
}

// Between UI clock samples interpolate at most one poll. A suspended tab,
// pause or scrub can never carry the dream into the following shot.
export function dreamOverlay(parent, story = "songe") {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  parent.prepend(canvas);
  const ctx=canvas.getContext("2d");
  const reduced=matchMedia("(prefers-reduced-motion: reduce)").matches;
  const render=story==="songe"?dreamRenderer(reduced):elements(story,reduced);
  let frame, sampled, state;
  function paint() {
    cancelAnimationFrame(frame);
    const time=state.time+(state.paused ? 0 : Math.min(.2,(performance.now()-sampled)/1000));
    canvas.hidden= story==="songe" && !(time>=26 && time<=41 || time>=122 && time<=270);
    if(canvas.hidden) return;
    const w=parent.clientWidth, h=parent.clientHeight;
    const scale=Math.min(devicePixelRatio,1920/Math.max(w,h));
    const width=Math.round(w*scale),height=Math.round(h*scale);
    if(canvas.width!==width || canvas.height!==height) {
      canvas.width=width;
      canvas.height=height;
    }
    ctx.clearRect(0,0,width,height);
    render(ctx,time);
    if(!state.paused)frame=requestAnimationFrame(paint);
  }
  return {
    sync(sample) {
      sampled=performance.now();
      state=sample;
      paint();
    },
    stop(){cancelAnimationFrame(frame);}
  };
}

// Stable gaps around the loop keep small groups together across seeks.
export const lanternOffsets = [0,.018,.104,.218,.237,.256,.41,.511,.535,.72,.846,.863,.887];

// Particles in camera space. The world, ridge silhouettes, bodies and
// celestial alignment stay in the viewer's depth-tested scene.
function elements(story,reduced) {
  const rand=randomStream(642);
  const motes=Array.from({length:380},()=>[rand(),rand(),rand(),rand()]);
  let sky;
  return (ctx,t)=>{
    const {width:w,height:h}=ctx.canvas, unit=Math.min(w,h);
    const m=reduced?0:t;
    const windowAt=(a,b,c,d)=>windowLevel(t,a,b,c,d);
    ctx.save();
    if(story==="aube") {
      const dawn=windowAt(15,35,181,218);
      const sun=windowAt(72,102,132,161);
      ctx.globalCompositeOperation="lighter";
      ctx.globalAlpha=.42*sun;
      glow(ctx,w*.54,h*.42,unit*.85,"#ff883d");
      // A bead of dawn unwinds into a tail of gold dust.
      for(const [x,y,z] of motes) {
        const u=m-x*6;
        const px=w*(.5+.23*Math.sin(u*.073)+x*z*.12);
        const py=h*(.51+.16*Math.cos(u*.114)-x*y*.18);
        ctx.globalAlpha=dawn*(1-x)*.82;
        glow(ctx,px,py,unit*(.003+.015*z*z),"#ffb553");
      }
    }
    if(story==="lac") {
      const reverse=windowAt(48,81,152,196);
      if(reverse>0) {
        sky??=galaxy();
        ctx.save();
        ctx.globalAlpha=reverse*windowAt(73,104,126,160)*.78;
        ctx.translate(w/2,h/2);
        ctx.rotate(Math.PI*ease(m,79,132));
        const size=Math.hypot(w,h);
        ctx.drawImage(sky,-size/2,-size/2,size,size);
        ctx.restore();
        ctx.globalCompositeOperation="lighter";
        for(const [x,y,z,a] of motes) {
          const py=h*(1-(y+m*(.07+.15*z))%1);
          ctx.globalAlpha=reverse*(.25+.65*a);
          ctx.fillStyle="#a5eaff";
          ctx.beginPath();
          ctx.ellipse(w*x,py,unit*(.001+.002*z),unit*(.003+.022*z*z),.07,0,tau);
          ctx.fill();
        }
      }
    }
    if(story==="retour") {
      const trail=windowAt(13,42,247,286);
      const pulse=Math.exp(-(m%6)*1.3);
      ctx.globalCompositeOperation="lighter";
      for(const [i,offset] of lanternOffsets.entries()) {
        const [x,y,z]=motes[i];
        const d=(offset+m*.024)%1;
        const px=w*(.5+(.21+.26*d)*Math.sin(8*d+m*.071)+.08*(x-.5));
        const py=h*(.25+.61*d+.16*(y-.5)+.095*Math.sin(10*d-m*.16));
        const r=unit*(.002+.014*d*d)*(.5+z);
        ctx.globalAlpha=trail*Math.sin(Math.PI*d)*(.68+.32*pulse);
        glow(ctx,px,py,r*(3.3+2*pulse),"#fa6823");
        ctx.fillStyle="#ffe197";
        ctx.beginPath();
        ctx.ellipse(px,py,r*.58,r*.75,0,0,tau);
        ctx.fill();
      }
    }
    if(story==="braise") {
      const space=windowAt(49,72,101,123);
      if(space>0) {
        sky??=galaxy();
        ctx.save();
        ctx.globalAlpha=space;
        ctx.translate(w*.5,h*.5);
        ctx.rotate(-.63+.005*m);
        const size=Math.hypot(w,h)*(1.12+.32*ease(m,62,110));
        ctx.drawImage(sky,-size*.5,-size*.5,size,size);
        ctx.restore();
      }
      ctx.globalCompositeOperation="lighter";
      const scatter=windowAt(10,48,103,127);
      for(const [x,y,z,a] of motes) {
        const depth=1-((m*.069+z)%1);
        const motion=(.17+.77*scatter)/(depth+.09);
        const angle=x*tau+Math.sin(m*.23+z)*.34;
        const px=w*.5+unit*(y*Math.cos(angle)*motion);
        const py=h*.52+unit*(y*Math.sin(angle)*motion);
        const r=unit*(.0011+.0017*a)/(depth+.25);
        ctx.globalAlpha=(.28+.67*scatter)*Math.sin(depth*Math.PI)*(1-windowAt(105,126,161,175));
        ctx.fillStyle=space>.6 && a>.26 && t<83+20*y?"#b8e4ff":"#ff8b38";
        ctx.fillRect(px,py,r,r*(2-space));
        if(a>.89)glow(ctx,px,py,6*r,"#ff6c2549");
      }
      // Each distant star warms up before the camera tips back to Earth.
      if(space>0) for(const [x,y,z,a] of motes) {
        const heat=windowAt(76+17*y,96+9*y,106,121);
        ctx.globalAlpha=heat*(.45+.4*a);
        if(heat>0) glow(ctx,x*w,y*h,unit*(.003+.013*z),"#ff9b37");
      }
      ctx.globalAlpha=windowAt(1,9,169,177);
      star(ctx,w*.5+unit*.064*Math.sin(m*.62),h*.55+unit*.038*Math.cos(m*.73),unit*(.005+.004*(1-space)),true);
    }
    if(story==="goutte") {
      const water=immersion(t), torrent=windowAt(30,40,124,145), fall=windowAt(137,160,174,181);
      // At the end the rain reverses, returning to the cloud it came from.
      const mist=windowAt(0,3,14,32)+windowAt(269,281,296,300);
      if(mist>0) {
        const rise=t>260;
        ctx.globalCompositeOperation="lighter";
        for(const [x,y,z,a] of motes) {
          const u=(y+m*(.11+.53*z))%1;
          const px=w*(x+.035*Math.sin(m*.47+a*32)), py=h*(rise?1-u:u);
          ctx.globalAlpha=mist*Math.sin(u*Math.PI)*(.16+.51*a);
          ctx.fillStyle=rise?"#ffd9a1":"#a8eaff";
          const r=unit*(.0006+.002*z*z);
          ctx.beginPath();ctx.ellipse(px,py,r,r*(rise?1.1:5),.09,0,tau);ctx.fill();
        }
      }
      if(torrent+fall>0) {
        ctx.globalAlpha=.38*torrent+.84*fall;
        const foam=ctx.createLinearGradient(0,h*.36,0,h);
        foam.addColorStop(0,"#39d8ff00");foam.addColorStop(1,"#69deff");
        ctx.fillStyle=foam;ctx.fillRect(0,h*.36,w,h*.64);
        ctx.globalCompositeOperation="lighter";
        for(const [x,y,z,a] of motes) {
          const u=(m*(.52+a*.63)+z)%1;
          const px=w*(.5+(x-.5)*(.21+u*1.55)), py=h*(.5+.56*u-.27*y-.45*fall);
          ctx.strokeStyle="#c8f5ff9f";ctx.lineWidth=unit*(.0007+.003*a);
          ctx.beginPath();ctx.moveTo(px,py);
          ctx.lineTo(px+unit*(x-.5)*.09,py+unit*(.03+.09*fall)*a);ctx.stroke();
        }
      }
      if(water>0) {
        ctx.globalCompositeOperation="source-over";
        const line=h*(1.12-1.26*water);
        ctx.beginPath();ctx.moveTo(0,h);
        for(let x=0;x<=w+7;x+=7) ctx.lineTo(x,line+h*.016*Math.sin(x*11/w+m*2.7));
        ctx.lineTo(w,h);ctx.clip();
        const depth=windowAt(174,209,221,263);
        const sea=ctx.createLinearGradient(0,0,0,h);
        sea.addColorStop(0,"#4cbac4");sea.addColorStop(.42,"#09526d");sea.addColorStop(1,"#021125");
        ctx.globalAlpha=1;ctx.fillStyle=sea;ctx.fillRect(0,0,w,h);
        ctx.fillStyle="rgba(1,10,35,"+depth*.58+")";ctx.fillRect(0,0,w,h);
        ctx.globalCompositeOperation="lighter";
        for(let i=0;i<19;i++) {
          const x=w*(randRay(i)+.025*Math.cos(i+m*.36));
          const shaft=ctx.createLinearGradient(0,0,0,h*.82);
          shaft.addColorStop(0,"#90fff42a");shaft.addColorStop(1,"#53ffff00");
          ctx.fillStyle=shaft;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x+.033*w,0);
          ctx.lineTo(x*1.6-.23*w,h);ctx.lineTo(x*1.6-.48*w,h);ctx.fill();
        }
        for(const [x,y,z,a] of motes) {
          const px=(x+.027*Math.sin(m*.72+z*70))*w;
          const py=h*(1-(y+m*(.014+.05*a))%1);
          const r=unit*(.001+.006*z**5);
          ctx.strokeStyle="#b9fbff85";ctx.lineWidth=.8;
          ctx.beginPath();ctx.arc(px,py,r,0,tau);ctx.stroke();
        }
        ctx.globalCompositeOperation="source-over";
        for(let i=0;i<17;i++) {
          const dir=i<11?1:-1;
          const u=(randRay(i+9)+m*.045)%1;
          ctx.save();ctx.translate(w*(dir===1?u:1-u),h*(.27+.29*randRay(i)+.23*Number(dir<0)+.017*Math.sin(m+i)));
          const scale=unit*(.012+.033*randRay(i+123));
          ctx.scale(dir*scale,scale);ctx.fillStyle="#031f30b8";
          const sweep=.17*Math.sin(6*m+i);
          ctx.beginPath();ctx.moveTo(1,-.03);
          ctx.quadraticCurveTo(.67,-.39,.06,-.27);
          ctx.lineTo(-.29,-.46);ctx.lineTo(-.22,-.23);
          ctx.lineTo(-.86,sweep-.07);ctx.lineTo(-1.28,sweep-.32);
          ctx.lineTo(-1.15,sweep);ctx.lineTo(-1.28,sweep+.32);
          ctx.lineTo(-.86,sweep+.07);ctx.lineTo(-.24,.19);
          ctx.quadraticCurveTo(.58,.42,1,-.03);ctx.fill();
          ctx.fillStyle="#82c7d280";
          ctx.beginPath();ctx.arc(.68,-.08,.044,0,tau);ctx.fill();
          ctx.restore();
        }
      }
    }
    if(story==="souffle" || story==="automnes") {
      const leaves=story==="automnes"?windowAt(81,96,124,140):windowAt(15,35,67,86);
      const snow=story==="souffle"?windowAt(147,171,205,225):windowAt(141,157,184,207);
      if(leaves+snow>0) for(const [x,y,z,a] of motes) {
        if(leaves && a<.81)continue;
        const size=unit*(.003+.013*a)*(.3+z);
        const px=w*((x+m*(.11+.58*z))%1),py=h*((y+m*.078+.07*Math.sin(m*.73+z*60)+1)%1);
        ctx.globalAlpha=(leaves+.57*snow)*Math.sin(Math.PI*px/w);
        ctx.fillStyle=snow?"#edfaff":a>.9?"#db6c25":"#ffc159";
        ctx.beginPath();ctx.ellipse(px,py,size,size*(snow?.1:.41),snow?-.17:m*3+z*91,0,tau);ctx.fill();
      }
    }
    if(story==="loup") {
      const frost=windowAt(110,131,145,163);
      if(frost>0) for(const [x,y,z,a] of motes) {
        const u=(y+m*(.09+.13*z))%1;
        ctx.globalAlpha=.6*frost*Math.sin(Math.PI*u);
        ctx.fillStyle="#d1e5ff";
        ctx.beginPath();ctx.arc(w*(x+.05*Math.sin(m+a*43)),h*u,unit*(.0006+.002*z*z),0,tau);ctx.fill();
      }
    }
    if(story==="gypaete") {
      const cloud=windowAt(44,59,64,78)+windowAt(115,128,131,146);
      if(cloud>0) {
        ctx.globalAlpha=.67*cloud;
        for(let i=0;i<12;i++){
          const [x,y,z]=motes[i];
          glow(ctx,w*(x+.14*Math.sin(m*.35+i)),h*y,unit*(.38+.44*z),"#fff5dc88");
        }
      }
      const spread=windowAt(0,5,21,34)+windowAt(68,86,121,136)+windowAt(204,215,221,231);
      for(const sign of [-1,1]) {
        ctx.save();ctx.translate(sign<0?0:w,h*(1.16-.37*spread+.031*Math.sin(m*2.61)));
        ctx.scale(sign*unit,unit);ctx.rotate(-.22+.085*Math.cos(m*.31));
        for(let j=0;j<8;j++) {
          ctx.save();
          ctx.translate(-.085,.024*j);
          ctx.rotate(-.31+j*.125);
          const tip=.24+.046*Math.sin(.53*j);
          ctx.fillStyle=j%2?"#262430":"#332c34";
          ctx.beginPath();ctx.moveTo(0,0);
          ctx.quadraticCurveTo(.14,-.024,tip,-.012);
          ctx.quadraticCurveTo(.16,.047,0,.074);ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  };
}
