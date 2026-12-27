// Fixed atlas, painted once per visit. The two bottom quadrants contain
// the woven runner and a guest book with decorative, anonymous pen strokes.
function runner(c, trim) {
  const flax = "#f4d8a5", madder = "#ac4732", indigo = "#203942", ochre = "#e49f50";
  c.save();
  c.translate(0,512);
  // The runner is twice as long as it is wide in the hall.
  c.scale(1,.5);
  const diamond = (x,y,r,dye) => {
    c.fillStyle = dye;
    c.beginPath();
    c.moveTo(x-r,y);
    c.lineTo(x,y-r);
    c.lineTo(x+r,y);
    c.lineTo(x,y+r);
    c.fill();
  };
  for (const [border,dye] of [[0,indigo],[9,ochre],[15,indigo],[44,flax],[50,madder],[62,indigo],[71,trim]]) {
    c.fillStyle = dye;
    c.fillRect(border,border,512-2*border,1024-2*border);
  }
  for (let side of [28,484]) {
    for (let i=0;i<31;i++) diamond(side,32+i*32,9,flax);
    for (let i=1;i<15;i++) diamond(32+i*32,side===28?28:996,9,flax);
  }
  for (let y of [224,512,800]) {
    for (let [r,dye] of [[150,indigo],[136,ochre],[128,madder],[104,indigo]]) diamond(256,y,r,dye);
    c.save();
    c.translate(256,y);
    for (let i=0;i<8;i++) {
      diamond(0,53,28,i%2 ? ochre : flax);
      c.rotate(Math.PI/4);
    }
    diamond(0,0,20,madder);
    c.restore();
    for (let x of [100,412]) {
      diamond(x,y,25,flax);
      diamond(x,y,14,madder);
    }
  }
  for (let y of [368,656]) {
    for (let x of [150,362]) {
      diamond(x,y,62,indigo);
      diamond(x,y,51,flax);
      diamond(x,y,42,madder);
      diamond(x,y,19,ochre);
    }
  }
  c.restore();
}

function register(c) {
  c.fillStyle = "#ffefcf";
  c.fillRect(512,512,512,512);
  for (const left of [541,794]) {
    c.fillStyle = "#95472f";
    c.fillRect(left,564,194,4);
    for (let row=0; row<10; row++) {
      const y = 602+row*40;
      c.fillStyle = "#cbbd9e";
      c.fillRect(left,y+4,194,2);
      c.beginPath();
      c.moveTo(left,y);
      for (let j=0; j<16+6*Math.cos(row+left); j++) {
        const h = Math.sin(j*13.9+row*4);
        const x = left+j*8;
        c.bezierCurveTo(x+13,y-17-10*h,x-6,y+12*h,x+9,y-3);
      }
      c.lineWidth = 2;
      c.strokeStyle = row%4 ? "#455260" : "#805449";
      c.stroke();
    }
  }
}

export function signs(name, atlas, accent) {
  const panel = document.createElement("canvas");
  panel.width = panel.height = 1024;
  const c = panel.getContext("2d");
  const trim = "rgb("+accent.map(v=>Math.round(v*255)).join(",")+")";
  c.fillStyle = "#16353a";
  c.fillRect(0,0,1024,128);
  c.strokeStyle = "#ddac6d";
  c.lineWidth = 3;
  c.strokeRect(9,10,1006,108);
  c.fillStyle = "#fff0cb";
  c.textAlign = "center";
  c.font = "bold 78px Georgia, serif";
  c.fillText(name.toUpperCase(),482,90,662);
  // Double summit carved into both ends of the lintel.
  for (const x of [37,887]) {
    c.beginPath();
    c.moveTo(x,89);
    c.lineTo(x+35,35);
    c.lineTo(x+69,89);
    c.moveTo(x+55,67);
    c.lineTo(x+70,43);
    c.lineTo(x+100,89);
    c.lineWidth = 6;
    c.stroke();
  }
  c.drawImage(atlas,0,128,512,384);
  c.fillStyle = "#1c3032";
  c.fillRect(512,128,512,384);
  c.strokeStyle = "#a9b5a1";
  c.lineWidth = 2;
  c.strokeRect(527,143,482,354);
  // Keep the centre clear behind the keeper during the greeting.
  c.textAlign = "left";
  c.fillStyle = "#ffda99";
  c.font = "italic 33px Georgia, serif";
  c.fillText("À la carte",547,201);
  c.fillRect(548,216,135,2);
  c.font = "italic 23px Georgia, serif";
  c.fillStyle = "#fff6da";
  ["Menu montagnard", "Demi-pension", "Petit-déjeuner"].forEach((label, i) => c.fillText(label,547,267+47*i,158));
  c.strokeStyle = "#ffda99";
  c.lineWidth = 4;
  c.beginPath();
  c.moveTo(871,249);
  c.bezierCurveTo(875,324,971,324,975,249);
  c.closePath();
  for (const x of [897,922,947]) {
    c.moveTo(x,232);
    c.bezierCurveTo(x+14,207,x-17,211,x,183);
  }
  c.stroke();
  c.strokeStyle = "#a9b5a1";
  c.beginPath();
  c.moveTo(538,472);
  for (const [x,y] of [[615,412],[652,448],[713,399],[827,465],[908,366],[987,463]]) c.lineTo(x,y);
  c.stroke();
  runner(c,trim);
  register(c);
  return panel;
}
