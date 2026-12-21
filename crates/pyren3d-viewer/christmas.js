// Each arrival is measured from the film clock so seeking restores the gifts.
const arrivals = [42, 94, 162, 216];
function ease(x) {
  const u = Math.min(1, Math.max(0, x));
  return u*u*(3-2*u);
}
export function delivery(t) {
  const index = arrivals.findIndex(at => Math.abs(t-at) < 14);
  const local = t - (arrivals[index] ?? t);
  return { index, local, camp: index === 1 || index === 3,
    presence: index < 0 ? 0 : ease((14-Math.abs(local))/6) };
}

// A moving paper theatre against the actual 3D night sky.
export function christmas(c, t, reduced) {
  const {width:w, height:h} = c.canvas;
  const {presence, camp, index, local} = delivery(t);
  const m = reduced ? 0 : t;
  const unit = Math.min(w/810, h/660);
  const snow = "#ebf5ff", amber = "#ffcc66", ink = "#131830", red = "#b92539";
  function oval(x,y,a,b,color) {
    c.fillStyle=color;
    c.beginPath(); c.ellipse(x,y,a,b,0,0,Math.PI*2); c.fill();
  }
  function line(color, width, ...points) {
    c.beginPath(); c.moveTo(points[0],points[1]);
    for(let i=2;i<points.length;i+=2)c.lineTo(points[i],points[i+1]);
    if(width) { c.strokeStyle=color; c.lineWidth=width; c.stroke(); }
    else { c.fillStyle=color; c.fill(); }
  }
  function halo(x,y,r,color) {
    const light=c.createRadialGradient(x,y,0,x,y,r);
    light.addColorStop(0,color); light.addColorStop(1,color.slice(0,7)+"00");
    oval(x,y,r,r,light);
  }
  function parcel(x,y,color) {
    c.fillStyle=color; c.fillRect(x-13,y-22,26,22);
    line(amber,4,x-14,y-20,x+14,y-20);
    line(amber,3,x,y-22,x,y);
    for(const d of [-1,1])line(amber,2,x,y-22,x+7*d,y-28,x+8*d,y-23,x,y-22);
  }
  function deer(x,y,phase) {
    c.save(); c.translate(x,y+3*Math.sin(phase));
    for(const d of [-1,1]) {
      const knee=10*Math.sin(phase)*d;
      for(const leg of [-1,1]){
        const root=leg*17;
        line(d<0?"#56343b":"#946048",5,root,0,root+knee,14,root+knee*2-6,26+4*d*Math.cos(phase));
      }
    }
    oval(0,0,27,12,"#995e40"); oval(-24,-4,6,4,"#ffe3bd");
    line("#b47147",14,16,-2,26,-22);
    line("#f6d2a7",6,22,-4,31,-21);
    for(const d of [-1,1]) {
      const tip=22+d*9;
      line("#ffe1a0",2.5,26,-26,tip,-42,tip-6,-51);
      line("#ffe1a0",2,tip,-42,tip+6,-48);
    }
    oval(29,-24,12,8,"#a76a42"); oval(37,-22,7,5,"#f7d8ac");
    oval(30,-26,2,2,ink); oval(43,-23,3,3,"#ff4e31"); halo(43,-23,11,"#ff56289c");
    line(red,4,15,-18,30,-12); oval(30,-10,3,3,amber);
    c.restore();
  }
  function sleigh() {
    line(amber,4,-78,18,57,18,73,11,77,2);
    for(const x of [-43,37])line(amber,4,x,4,x,17);
    oval(-44,-26,29,30,"#8c4832");
    parcel(-54,-44,"#1b7063"); parcel(-28,-37,red);
    oval(7,-35,26,33,red);
    oval(9,-67,17,18,"#f8bc88");
    line(red,0,-10,-72,23,-75,10,-97,-23,-93,-31,-80,0,-86);
    oval(-30,-80,6,6,snow); line(snow,7,-9,-76,23,-78);
    oval(16,-51,16,15,snow); oval(26,-61,6,4,"#ffac80"); oval(17,-69,2,2,ink);
    line(red,12,4,-37,32,-27,46,-37); oval(46,-37,7,7,ink);
    line("#8b1933",0,-83,-38,-53,-20,42,-20,74,-32,55,7,-62,7);
    line(amber,3,-83,-38,-53,-20,42,-20,74,-32);
    oval(0,-7,7,7,amber);
    line("#ffc476",1.5,45,-36,117,-14,310,-22);
    for(let i=0;i<3;i++)deer(122+94*i,-6-i*5,7*m+2*i);
  }
  c.save();
  c.lineCap=c.lineJoin="round";
  // A low drift masks the edge of the stage in portrait and landscape.
  if(presence>0) {
    c.save(); c.globalAlpha=presence;
    c.translate(w/2,h*.67); c.scale(unit,unit);
    const span=w/unit;
    line("#273654",0,-span,-90,-260,-12,120,-53,span,-100,span,h/unit,-span,h/unit);
    line("#465c7a",0,-span,-80,0,6,span,-68,span,h/unit,-span,h/unit);
    // The trees frame the fire, leaving the ridgeline visible through the pass.
    for(const d of [-1,1]) {
      for(let i=0;i<8;i++) {
        const px=d*(278+62*i), py=4+24*Math.sin(i*18+d);
        const size=80+93*(1+Math.cos(i*12.7+d*2+index));
        oval(px,py,65,8,"#1b243e99");
        for(let j=0;j<3;j++) {
          const a=size*(.28-.045*j), b=py-j*size*.21;
          line(j===1?"#16253a":"#1c2f46",0,px-a,b,px,b-size*.55,px+a,b);
          line("#92b5d3",0,px-a,b,px,b-size*.55,px-a*.4,b-size*.13);
        }
      }
    }
    for(let i=0;i<4;i++) {
      const px=(i%2?1:-1)*span*.38, py=110+i*55;
      oval(px,py,span*.38,22,"#accfff12");
    }
    if(camp) {
      for(const x of [-217,213]) {
        line(index===1?"#c56b37":"#337f89",0,x-91,0,x,-118,x+89,0);
        line("#492e38",0,x-41,0,x,-118,x+46,0);
        line(snow,5,x-90,0,x,-118,x+88,0);
      }
      for(let i=0;i<17;i++) {
        const u=(m*.56+i*.618)%1;
        oval(18*Math.sin(i+3*u),-26-u*88,1.8*(1-u),3*(1-u),amber);
      }
      halo(0,18,223,"#ffa23ac9");
      for(const d of [-1,1]) {
        line("#5e3328",10,-31,21+7*d,31,21-7*d);
        line("#ff952e",0,-23,15,d*13,-55+9*Math.sin(6*m),25,15);
        line("#ffe984",0,-10,17,d*6,-27+6*Math.cos(8*m),13,17);
        c.save(); c.translate(d*138,60); c.scale(d,1);
        oval(4,4,82,12,ink); oval(-46,-13,28,23,ink);
        oval(-50,-13,19,15,"#efab77"); line(ink,2,-59,-15,-54,-13,-49,-15);
        oval(17,-11,62,20+Math.sin(m*1.6+d),d===1?"#266362":"#663d55");
        line("#fbd4a8",4,-32,-23,-35,-5); c.restore();
      }
    } else {
      const roof=index===0? -184:-138;
      const chimney=index===0?-123:106;
      for(let i=0;i<6;i++) {
        const u=(m*.16+i/6)%1;
        oval(chimney+u*48,roof-10-u*70,9+u*19,7+u*14,"#d1e4ff18");
      }
      line("#3a3042",22,chimney,-90,chimney,roof-15);
      line(snow,6,chimney-12,roof-16,chimney+12,roof-16);
      oval(0,16,213,17,"#17203c80");
      line("#584653",0,-198,17,-198,-98,0,roof,198,-98,198,17);
      line("#222339",19,-218,-94,0,roof,218,-94);
      line(snow,9,-219,-100,0,roof-6,219,-100);
      c.fillStyle=ink;c.fillRect(-28,-68,56,85);
      for(const x of [-144,-83,83,144]){
        halo(x,-51,77,"#ffad4890");
        c.fillStyle=amber;c.fillRect(x-17,-73,34,41);
        line("#543336",4,x,-74,x,-32);line("#543336",4,x-18,-53,x+18,-53);
      }
      oval(17,-21,3,3,amber);
    }
    c.restore();
  }
  const x=w*(.46+.21*Math.sin(m*.089))*(1-presence)+w*.5*presence;
  const y=h*(.34+.085*Math.cos(m*.13))*(1-presence)+h*.235*presence;
  c.save(); c.translate(x,y);
  const scale=Math.min(unit*(1+.35*Math.cos(m*.15)-.23*presence), (w-x)/239, x/232);
  c.scale(scale,scale); c.rotate(.1*Math.sin(m*.24)); c.translate(-132,0);
  halo(0,-20,137,"#ff9b453d");
  for(let i=0;i<48;i++) {
    const u=(i*.618+m*.29)%1;
    const px=-87-295*u, py=11+u*(31*Math.sin(i*37)+28*Math.sin(u*6+m));
    const r=(1-u)*(i%7===0?5:1.9);
    oval(px,py,r,r,"#fff4bf");
    if(i%7===0) {
      halo(px,py,r*5,"#ffca7099");
      line(snow,1,px,py-r*2,px,py+r*2);
      line(snow,1,px-r*2,py,px+r*2,py);
    }
  }
  sleigh();
  c.restore();
  if(presence) {
    c.globalAlpha=presence;
    for(const d of [-1,1]) {
      const u=ease((local+6-d*1.6)/7);
      const px=x-175*scale+(w/2+d*(camp?86:44)*unit-x+175*scale)*u;
      const py=y+(h*.67+(camp?84:28)*unit-y)*u;
      c.save();c.translate(px,py);c.scale(unit,unit);
      halo(0,-9,41,"#ffdb7899");
      parcel(0,0,d===1?red:"#228570");c.restore();
    }
  }
  c.restore();
}
