// The same film-time renderer runs on the live transparent canvas and the
// encoder's canvas. All positions are sampled directly, including after seek.
const tau = Math.PI * 2;
const ease = (t, a, b) => {
  const x = Math.max(0, Math.min(1, (t-a)/(b-a)));
  return x*x*(3-2*x);
};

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

export function dreamRenderer(reduced = false) {
  const rand = randomStream(1912);
  const dust = Array.from({length: 550}, () => [rand(),rand(),rand()]);
  const peaks = [7,14,39,73,109].map(peak);
  let sky;
  return (ctx,t, yaw = 0, tilt = 0, zoom = 0) => {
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
          const px=w*(x+travel*u)+unit*r*Math.sin(yaw*Math.PI/180)*1.6;
          const py=h*y+unit*(r*tilt*.021+.039*Math.sin(i+motion*.11));
          const size=unit*r*(.84+.56*u)*Math.exp(-zoom*.4);
          if(px+size*1.6<0 || px-size*1.6>w)continue;
          mountain(ctx,peaks[i],px,py,size,1.5*i+motion*.038+yaw*.016);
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
export function dreamOverlay(parent) {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none";
  parent.prepend(canvas);
  const ctx=canvas.getContext("2d");
  const render=dreamRenderer(matchMedia("(prefers-reduced-motion: reduce)").matches);
  let frame, sampled, state, yaw=0, tilt=0, zoom=0;
  function paint() {
    cancelAnimationFrame(frame);
    const time=state.time+(state.paused ? 0 : Math.min(.2,(performance.now()-sampled)/1000));
    canvas.hidden= !(time>=26 && time<=41 || time>=122 && time<=270);
    if(canvas.hidden) return;
    const w=parent.clientWidth, h=parent.clientHeight;
    const scale=Math.min(devicePixelRatio,1920/Math.max(w,h));
    const width=Math.round(w*scale),height=Math.round(h*scale);
    if(canvas.width!==width || canvas.height!==height) {
      canvas.width=width;
      canvas.height=height;
    }
    ctx.clearRect(0,0,width,height);
    render(ctx,time,yaw,tilt,zoom);
    if(!state.paused)frame=requestAnimationFrame(paint);
  }
  return {
    sync(sample) {
      sampled=performance.now();
      state=sample;
      paint();
    },
    move(command, amount) {
      if(command==="reset" || command==="seek")yaw=tilt=zoom=0;
      else if(command==="orbit")yaw=(yaw+amount)%360;
      else if(command==="tilt")tilt=Math.max(-60,Math.min(60,tilt+amount));
      else if(command==="zoom")zoom=Math.max(-1,Math.min(2,zoom+amount));
      else return;
      if(state?.paused)paint();
    },
    stop(){cancelAnimationFrame(frame);}
  };
}
