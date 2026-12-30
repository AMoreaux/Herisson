"""Orthographic garment bakes for the two inventory illustrations, in Blender.

Units are portrait pixels. Draft the panels in the reference pose, project the
painted folds onto the fabric, then render the shaped surface, seams, ribbing
and insulation with a grazing key light. Nothing in this scene is a map actor.
"""
import json
from pathlib import Path
import sys

import bpy
import numpy as np


# Pattern, width allowance per side, extra length, sleeve extension, trim.
# A shell's cuff follows the wrist. The looser cuts add room at the elbow.
CUTS = {
    "kiprun-trail-run-500-h": ("race", 3, 5, 6, "dcf883"),
    "kiprun-run-900-longue-distance-h": ("distance", 5, 2, -13, "eafaff"),
    "kiprun-run-100-t-shirt-h": ("tee", 7, 13, 14, "212b35"),
    "icebreaker-merino-200-oasis-ls-crew-homme-m": ("wool", 2, 6, -6, "193832"),
    "kiprun-run-900-merino-h": ("base", 4, 12, 0, "93ebed"),
    "patagonia-r1-air-crew-homme": ("grid", 8, 15, 2, "552933"),
    "quechua-mh100-zip-h": ("fleece", 10, 20, -1, "593127"),
    "quechua-mh100-demi-zip-h": ("half", 7, 9, -4, "142d4b"),
    "arcteryx-atom-hoody-homme": ("stretch", 5, 3, 0, "10334a"),
    "forclaz-mt100-synthetique-h": ("loft", 9, 14, 3, "142e35"),
    "patagonia-nano-puff-jacket-homme": ("brick", 7, 6, 0, "fbba59"),
    "patagonia-houdini-homme": ("wind", 0, -6, -5, "4c2132"),
    "arcteryx-beta-sl-jacket-homme": ("alpine", 4, 10, 4, "ffca77"),
    "kiprun-run-900-wind-h": ("aero", 2, -9, -2, "adf6ff"),
    "kiprun-coupe-vent-trail-f": ("forest", 3, 5, 1, "ffe891"),
    "kiprun-run-100-vent-h": ("light", 1, -3, -6, "f1f8e9"),
    "kiprun-run-900-pluie-h": ("storm", 6, 16, 5, "ffce9d"),
    "kiprun-run-rain-900-f": ("rain", 3, 12, 4, "ff9054"),
}
SHELLS = {"stretch", "loft", "brick", "wind", "alpine", "aero", "forest", "light", "storm", "rain"}
KNITS = {"wool", "base", "grid", "fleece", "half"}


def source(path):
    im = bpy.data.images.load(str(path))
    im.colorspace_settings.name = "Non-Color"
    im.alpha_mode = "CHANNEL_PACKED"
    pixels = np.empty(1536 * 1024 * 4, np.float32)
    im.pixels.foreach_get(pixels)
    return pixels.reshape(1536, 1024, 4)[::-1] * 255


def rgb(code):
    return np.array(list(bytes.fromhex(code.lstrip("#"))), np.float32)


def saturate(k):
    return np.clip(k, 0, 1)


def profile(axis, points):
    return np.interp(axis, *zip(*points)).astype(np.float32)


def sample(sheet, u, v):
    """Bilinear UVs keep piping sharp on a narrowed or lengthened panel."""
    u = np.clip(u, 0, 510.99)
    i, j = u.astype(int), v.astype(int)
    du, dv = (u-i)[..., None], (v-j)[..., None]
    a = sheet[j, i] * (1-du) + sheet[j, i+1] * du
    b = sheet[j+1, i] * (1-du) + sheet[j+1, i+1] * du
    return (a * (1-dv) + b * dv).astype(np.float32)


class Textile:
    """Surface maps in garment coordinates. Heights drive the actual mesh."""
    def __init__(self, x, y, dye, alpha, light, z, seed):
        self.x, self.y = x, y
        self.alpha, self.z = alpha, z
        self.tint = np.broadcast_to(dye, x.shape + (3,)).copy()
        self.light = light
        self.noise = np.random.default_rng(seed).standard_normal(x.shape).astype(np.float32)

    def mix(self, coverage, dye):
        self.tint += saturate(coverage)[..., None] * (rgb(dye) - self.tint)

    def seam(self, distance, zone=True, width=1.0, thread=None):
        d = distance / width
        self.z -= zone * np.exp(-.32*d*d) * 1.8
        self.light *= 1 + zone*(.19*np.exp(-(d-1.6)**2) - .38*np.exp(-d*d))
        if thread:
            self.mix(zone * saturate(1.7-np.abs(d)), thread)

    def zipper(self, distance, start, end, trim, width=1):
        y = self.y - start
        d = np.abs(distance) / width
        area = (y >= 0) & (self.y < end)
        self.seam(d - 6, area)
        self.mix(area * saturate(6-d), "172232")
        self.mix(area * saturate(2-d) * (.55 + .3*np.cos(y*2)), "bec8c8")
        self.z += area * saturate(3-d) * 2
        pull = np.maximum(np.abs(distance-y*.14)-2.4, np.abs(y-13)-11)
        self.mix(saturate(1.6-pull), "0b121e")
        self.mix(saturate(.6-pull), trim)
        self.mix((np.abs(distance-y*.14)<1.4) & (np.abs(y-7)<3), "181e24")

    def finish(self, rim, logo, knit=False):
        x, y = self.x, self.y
        weave = np.cos(x*2.7 + np.sin(.04*y)) * np.sin(y*2.2)
        grain = self.noise*(.052 if knit else .032) + weave*(.07 if knit else .035)
        value = self.light*(1 + grain)
        color = self.tint * value[..., None] + np.maximum(value-1.0, 0)[..., None]*55
        color += rim[..., None] * np.array([202, 111, 28])
        color[logo] = [231, 236, 229]
        return self.z, np.dstack((saturate(color/255), self.alpha)).astype(np.float32)


def neckline(u, female, shell):
    if shell:
        points = ([(204,242), (212,262), (225,266), (274,264), (299,266), (310,258), (313,241)]
                  if female else [(183,222), (191,241), (214,247), (252,245), (291,246), (300,235), (301,220)])
    else:
        points = ([(208,276), (212,291), (223,305), (240,315), (260,321), (278,322),
                   (295,319), (311,311), (320,300), (324,284)]
                  if female else [(205,259), (209,271), (222,286), (238,297), (258,304),
                                  (275,307), (299,305), (316,299), (331,287), (337,269)])
    return profile(u, points)


def upper(sheets, x, y, dye, pattern, female):
    style, ease, length, sleeve, trim = CUTS[pattern]
    shell, long = style in SHELLS, style in KNITS
    f = int(female)
    # Back-project each shoulder and the waist independently. Sleeves grow
    # towards the elbow while keeping the cuff centred on the hand.
    cx = 269 - f
    side = np.sign(x-cx)
    dist = np.abs(x-cx)
    shoulder = 133 - 15*f + 6*shell
    # Follow the negative space between wrist and hip. A straight split
    # here would include part of the shorts in a long sleeve.
    gap = profile(y, [(410,shoulder), (473,134-17*f), (560,137-17*f),
                      (620,142-15*f), (700,161-13*f), (782,164-9*f)])
    gap += 8*saturate((y-583)/114)
    gap -= f*np.where(x<cx,2,7)*saturate((y-620)/110)
    arm = dist > gap
    spread = saturate((y-265)/85)
    if shell:
        u = x - side*spread*np.where(arm, (ease-3)*.65, (ease-2)*.74)
        # Bring the bulky sleeve back over the registered wrist.
        u -= arm*saturate((y-649)/109)*np.where(side<0, 7+f, 9-5*f)
        v = y - np.where(arm, sleeve, length)*saturate((y-465)/280)
        hem = 759 + 4*f + .00021*(u-266)**2
        cuff = np.where(x < cx, 769+19*f-(u-58)*.25, 772+17*f+(u-460)*.21)
        cap = np.where(arm, cuff, hem)
        tex = sample(sheets["shell"], u, v)
    else:
        u = x - side*spread*np.where(arm, 2.3 + ease*.45, ease*.82)
        if long:
            u += arm*saturate((y-515)/226)*side*(4+ease*.53)
        v = y - np.where(arm, sleeve*saturate((y-323)/(411 if long else 140)),
                         length*saturate((y-440)/280))
        hem = 737 - 18*f - .00092*(u-276)**2
        cuff = np.where(x < cx, 461-3*f+(u-65)*.205, 488-16*f-(u-405)*.17)
        if long:
            cuff = np.where(x < cx, 771+13*f-(u-61)*.15, 764+13*f-(u-467)*.06)
        cap = np.where(arm, cuff, hem)
        tex = sample(sheets["trail"], u, v)
        if long:
            # Only take the long sleeves of the reference. The hydration
            # vest, its watch and its straps must stay independent.
            s = saturate((dist - gap + 3)/6) * saturate((v-340)/31)
            sy = np.where(u>cx, v - 38*saturate((v-608)/117), v)
            ext = sample(sheets["vest"], u, sy)
            tex += s[..., None]*(ext-tex)
    r,g,b,a = tex.transpose(2,0,1)
    neck = neckline(u, female, shell)
    opening = (u > (204 if f else 183)) & (u < (313 if f else 301)) if shell else (u>196)&(u<342)
    # Keep the gold backlight at the left shoulder out of the neck matte.
    skin = (r > g*1.14) & (r > b*1.21) & (v < 335) & opening
    neckmask = np.where(opening, saturate(v-neck+.5), 1)
    hardware = shell & (np.abs(u-(260+13*f)) < 10)
    alpha = a/255 * saturate(cap-v+.5) * neckmask
    # Cut the cuff and the lower hem separately, even at the hip flare.
    if shell:
        outside = (u>cx) & (u < profile(v, [(651,395), (705,409), (766,418-3*f)]))
        alpha[arm & (v>650) & outside] = 0
    else:
        alpha[arm & (v>672) & (dist<gap+1)] = 0
    alpha[skin & (v < neck+9) & ~hardware] = 0
    alpha[v < (219+20*f if shell else 255+22*f)] = 0
    if shell:
        alpha[(u>314)&(v<225+19*f)] = 0
        alpha[(u>320)&(v<218+20*f+.32*(u-302))] = 0
        alpha[(u<202)&(v<225+19*f)] = 0
        alpha[(u>375)&(v<305)] = 0
        alpha[(u<178+20*f)&(v<226+22*f)] = 0
    else:
        alpha[(u>345)&(v<267+21*f)] = 0
        alpha[(u>340)&(v<257+19*f+.41*(u-335))] = 0
    light = (b/165 if shell else np.maximum(g,b)/141)
    warm = saturate((r - .66*b)/123) * (u<158) * saturate((g-48)/94)
    light = np.maximum(light, warm*.87)
    emblem = (u>303)&(u<376)&(v>341)&(v<389)&(r>160)&(g>163)&(b>166)
    # Torso barrel, deltoid, forearm and two darts on the fitted pattern.
    arm_axis = (157 - 9*f) + 47*saturate((v-420)/260)
    radius = (67-11*f+ease) - 25*saturate((v-423)/320)
    torso = 48*np.sqrt(saturate(1-(dist/(shoulder+21+ease))**2))
    sleeve_z = 37*np.sqrt(saturate(1-((dist-arm_axis)/radius)**2))
    z = np.maximum(torso, sleeve_z) + 5.2*light
    z += (9+8*f)*np.exp(-((y-424-22*f)/65)**2 - ((dist-62)/51)**2)
    cloth = Textile(x, y, dye, alpha, light, z, 701+f)
    # Saddle seam curves from the neckline to the underarm, then back in
    # to the waist. Each cut uses the seam as a different pattern piece.
    shoulder_line = shoulder - 59*np.maximum(0,(424+12*f-y)/146)**2
    seam = dist-shoulder_line
    front = (y>292+12*f)&(y<485)
    band = v - 406 - 18*f - .00125*dist**2
    if style in {"race","wool","base","forest","rain","stretch","grid","alpine"}:
        cloth.mix(saturate(seam/3)*saturate((y-281-10*f)/32),
                  {"race":"143451","rain":"192135","stretch":"1e6283","base":"232946",
                   "grid":"a52b23","wool":"396951","forest":"24473b","alpine":"ad281f"}[style])
        cloth.seam(seam, front, 1.4)
    if style in {"distance","half","loft","aero","storm"}:
        zone = np.abs(u-(260+13*f)-(v-240)*(.021 if not f else .014)) > 6 if shell else True
        cloth.mix(zone*saturate(-(band+7)/3)*saturate((y-291)/29),
                  {"distance":"15284a","half":"132e4a","loft":"214237",
                   "aero":"142642","storm":"592340"}[style])
        cloth.seam(band+7, zone, 1.7, trim if style in {"distance","aero"} else None)
    if style in {"race","grid","base","stretch","aero","rain","storm","wind"}:
        inset = np.where(arm, -1, 1) * seam + 25 - 10*np.sin((v-423)/79)
        zone = (v>463) & (v<hem-15) & (dist<shoulder+7) & ~arm
        cloth.mix(zone*saturate(inset*.5)*saturate((v-463)/30)*.48, "0d1d30")
        cloth.seam(inset, zone)
    if style in {"loft","brick","aero","light"}:
        # Stand-up storm collar without a hood, shaped from the facing.
        arc = np.abs(u-264-6*f)
        level = v-20*f
        edge = arc - profile(level, [(221,53), (240,68), (260,71), (277,74),
                                     (280,79), (290,103), (304,146), (326,195)])
        collar = level < 326
        cloth.alpha[collar] *= saturate(.5-edge[collar])
        top = 246+20*f-.0023*arc**2+.053*np.maximum(0,arc-58)**2
        cloth.alpha *= np.where(arc < 73, saturate(v-top+.5), 1)
        cloth.mix(collar*saturate((edge+11)/11)*.53, "202c37")
        cloth.seam(edge+4,collar)
        cloth.seam(v-top-3,arc<63)
    if style in {"loft","brick"}:
        # Sculpt real padded baffles with staggered brick stitching.
        pitch = 31 if style=="brick" else 54
        rows = (v-.00069*(u-cx)**2 - 313)/pitch
        zone = (v>316)&(v<cap-19)&(np.abs(u-(266+11*f))>6)
        zone &= ~((np.abs(dist-86-.2*(v-533))<12)&(v>526)&(v<681))
        roll = np.abs(np.sin(rows*np.pi))
        if style=="brick":
            col = (u+39*(np.floor(rows)%2))%78
            end = np.minimum(col,78-col)
            roll *= .5+.5*saturate(end/7)
            cloth.seam(end,zone)
        cloth.light *= 1+zone*(.32*roll-.36)
        cloth.z += zone*roll**.63*(8 if style=="brick" else 12)
        cloth.seam(roll*pitch/np.pi,zone)
    if style=="grid":
        stripe = np.sin((v+2.7*np.abs(u%20-10)/10)*.80)
        cloth.light *= 1 + .078*stripe
        cloth.z += stripe*.43
    if style in {"fleece","half"}:
        # A standing collar cut from the knit, below the chin.
        gap = neck-v
        collar_line = 276+18*f-.0028*dist**2+1.9*np.sin((x-219)/27)
        rib = (gap>-4) & (v>=collar_line) & (dist<70)
        cloth.alpha[rib] = 1
        cloth.light[rib] = (.94 - .32*(dist/62)**2)[rib]
        cloth.mix(rib*.48, trim)
        cloth.seam(v-collar_line-3,rib,1.3)
        cloth.seam(gap+2, dist<66, 1.3)
    if style in {"race", "half", "fleece"}:
        full = style=="fleece"
        cloth.zipper(x-(277-2*f), (269+18*f if style!="race" else 308+15*f),
                     hem if full else (468 if style=="half" else 438), "ffb35a", 1 if full else .83)
    if style in {"grid","forest","wind","rain","storm","alpine"}:
        px = x-(192+11*f)+(y-362)*.10
        if style in {"grid","wind","rain"}:
            panel = np.hypot(np.maximum(0,np.abs(px-20)-19),np.maximum(0,np.abs(y-411-9*f)-43))-8
            cloth.mix(saturate(-panel)*.34, trim if style=="grid" else "142038")
            cloth.seam(panel)
        cloth.zipper(px, 364+9*f, 449+9*f, "ffa45b" if style=="grid" else trim, .83)
    edge = cap-v
    cloth.mix(arm*(edge < (23 if long else 12))*.85,
              trim if style in {"race","tee","grid","wool","fleece","forest","rain"} else "12233b")
    cloth.seam(edge-(22 if long else 12), arm)
    cloth.seam(edge-3, True, 1.1)
    if style in {"race","distance","base","aero","alpine","forest","light","storm"}:
        bar = np.abs(dist-arm_axis) < (20 if style!="light" else 28)
        cloth.mix(bar & (np.abs(v-416-9*f+side*(dist-arm_axis)*.1)<3), trim)
        if shell:
            cloth.mix((dist<90)&(dist>57)&(np.abs(edge-22)<2.1), trim)
    if shell:
        # Protect the illustrated zip, drawcords and two pocket sliders.
        hard = ((u>162)&(u<359)&(v<325) | ((v>540)&(v<612)&(dist>80)&(dist<129))) & (r>g*1.35)&(g>b*1.2)
        cloth.mix(hard, "ff9839")
        cloth.light[hard] = r[hard]/244
        spine = u-(260+13*f)-(v-240)*(.021 if not f else .014)
        cloth.mix(np.abs(spine)<5.4, "161f2b")
        cloth.light[np.abs(spine)<5.4] = 1
        cloth.mix((np.abs(spine)<1.4) & (np.sin(v*1.61)>0), "74808a")
        cloth.mix(hardware & (v>263+18*f)&(v<286+18*f)&(np.abs(spine)<2.9), "ff9a39")
    return cloth.finish(warm,emblem, long)


def lower(sheets, x, y, dye, pattern, female):
    double = pattern == "short-double"
    insulated = pattern == "short-thermique"
    f = int(female)
    # Map the outside seams to each hip. The compression liner extends
    # along the thigh independently of the slit of the outer leg.
    off = x-268
    d = np.abs(off)
    u = x - np.sign(off) * (4*double-2*insulated)*saturate(d/125)
    v = y - (9*insulated+5*double)*saturate((y-744)/148)
    tex = sample(sheets["trail"],u,v)
    r,g,b,a = tex.transpose(2,0,1)
    waist = 690 - 50*f + (23 if f else 18)*(1-(d/124)**2)
    ankle = 928-34*f - .00092*(d-25)**2
    seam = 136-19*saturate((v-732)/65) + 32*saturate((v-764)/160)
    side = profile(v, [(625,99),(644,109),(676,119),(702,129),(736,142),(788,151),(856,159),(921,159)])
    slit = 2+np.maximum(0,(v-846))*.149
    inside = (v>=846)&(d<slit)
    body = (d<side)&~inside
    # A higher waistband is visible with the cropped base top.
    high = v < 740-19*f-.00092*(u-276)**2
    light = np.where(high, .82-.34*(d/150)**2+.035*np.cos(.74*u), r/174)
    alpha = saturate(v-waist)*saturate(ankle-v)*np.where(high,1,a/255)*body
    z = 29*np.sqrt(saturate(1-((d-84)/84)**2)) + light*4
    text = Textile(x,y,dye,alpha,light,z,209+f)
    band = (v<waist+39)
    text.mix(band*.83,"111d31")
    text.seam(v-waist-6,True)
    text.seam(v-waist-35,True)
    text.seam(v-ankle+12)
    text.seam(v-ankle+4)
    if insulated or double:
        under = (d<profile(y, [(866,155),(925,151),(969,145)])) & (d>np.maximum(12, 14+(y-891)*.205))
        bottom = 978 - 46*f - .13*(d-45)
        liner = under & (v>ankle-6)&(y<bottom)
        text.alpha[liner] = 1
        text.mix(liner, "18253a" if double else "25354d")
        text.light[liner] = (.41+.8*np.exp(-((d-116)/42)**2)+.052*np.cos(u*1.52))[liner]
        text.seam(y-bottom+6,liner)
        text.z -= 3*liner
    if insulated:
        text.mix((d>seam-22)*.82, "111e34")
        text.seam(d-seam+22)
        panel = (d<seam-22)&(v>753)&(v<ankle-11)
        stitch = ((v-.0009*d**2)%35)
        text.z += panel * (np.sin(stitch*np.pi/35)*4)
        text.seam(stitch,panel)
    elif double:
        text.mix((d>seam-15)*.76, "093547")
        text.seam(d-seam+15)
        text.seam(d-seam+6, (v>754)&(v<ankle-25), 1.6,"c2f3e7")
        text.zipper(d-102+.28*(y-760),751-11*f,803-11*f,"ff873f",.7)
    else:
        text.mix((d>seam-7)*.36,"122132")
        text.seam(d-seam+7, (v>729)&(v<ankle-18), 1.2,"c1e9da")
        text.mix((d<136)&(d>111)&(np.abs(v-ankle+21)<2),"e2e8de")
    rim = saturate((g-93)/118)*(off<-105)*(~high)
    return text.finish(rim,(g>173)&(b>150)&(r>160)&~high)


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 8
    scene.cycles.max_bounces = 0
    scene.cycles.use_denoising = False
    scene.cycles.use_adaptive_sampling = False
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_percentage = 100
    scene.render.resolution_x, scene.render.resolution_y = 512, 1536
    scene.render.use_border = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    camera = bpy.data.cameras.new("Portrait")
    camera.type = 'ORTHO'
    camera.ortho_scale = 1536
    camera.clip_end = 3000
    scene.camera = bpy.data.objects.new("Camera", camera)
    scene.collection.objects.link(scene.camera)
    scene.camera.location = (256, -768, 1000)
    sun = bpy.data.lights.new("Soft key", 'SUN')
    sun.energy, sun.angle = 1.65, .21
    key = bpy.data.objects.new("Col", sun)
    key.rotation_euler = (-.94,-.48,0)
    scene.collection.objects.link(key)
    return scene


def material(pixels):
    h,w,_ = pixels.shape
    image = bpy.data.images.new("Dye", w,h,alpha=True,float_buffer=True)
    image.alpha_mode = "CHANNEL_PACKED"
    # sRGB pigment to linear. Blender's alpha socket cuts the neck, cuffs,
    # open hems and arm holes, including the antialiased edge of the source.
    pixels[:,:,:3] = np.where(pixels[:,:,:3] <= .04045, pixels[:,:,:3]/12.92,
                              ((pixels[:,:,:3]+.055)/1.055)**2.4)
    image.pixels.foreach_set(pixels[::-1].ravel())
    mat = bpy.data.materials.new("Woven")
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    diffuse = nt.nodes.new("ShaderNodeBsdfDiffuse")
    fill = nt.nodes.new("ShaderNodeEmission")
    fill.inputs["Strength"].default_value = .73
    nt.links.new(tex.outputs["Color"],fill.inputs["Color"])
    nt.links.new(tex.outputs["Color"],diffuse.inputs["Color"])
    add = nt.nodes.new("ShaderNodeAddShader")
    nt.links.new(fill.outputs[0],add.inputs[0])
    nt.links.new(diffuse.outputs[0],add.inputs[1])
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(tex.outputs["Alpha"],mix.inputs[0])
    nt.links.new(nt.nodes.new("ShaderNodeBsdfTransparent").outputs[0],mix.inputs[1])
    nt.links.new(add.outputs[0],mix.inputs[2])
    nt.links.new(mix.outputs[0],nt.nodes["Material Output"].inputs[0])
    return mat, image


def bake(scene, filename, top, z, pixels):
    h,w = z.shape
    # Two-pixel grid. Keep the final crease at the edge in the projection.
    y,x = np.mgrid[0:h+1:2,0:w+1:2]
    depth = z[np.minimum(y,h-1),np.minimum(x,w-1)]
    points = np.column_stack((x.ravel(),-y.ravel()-top, depth.ravel()))
    n = x.shape[1]
    a = np.arange(x.size).reshape(x.shape)[:-1,:-1].ravel()
    faces = np.column_stack((a,a+n,a+n+1,a+1))
    mesh = bpy.data.meshes.new(filename.stem)
    mesh.from_pydata(points.tolist(), [], faces.tolist())
    mesh.polygons.foreach_set("use_smooth",np.ones(len(faces),bool))
    uv = mesh.uv_layers.new().data
    coords = np.column_stack((x.ravel()/w,1-y.ravel()/h))
    uv.foreach_set("uv",coords[faces.ravel()].astype(np.float32).ravel())
    mat, image = material(pixels)
    mesh.materials.append(mat)
    obj = bpy.data.objects.new(filename.stem,mesh)
    scene.collection.objects.link(obj)
    scene.render.border_min_y = 1-(top+h)/1536
    scene.render.border_max_y = 1-top/1536
    scene.render.filepath = str(filename)
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(obj,do_unlink=True)
    bpy.data.meshes.remove(mesh)
    bpy.data.materials.remove(mat)
    bpy.data.images.remove(image)


def render(out, catalogue, only):
    scene = setup()
    root = Path(__file__).resolve().parents[1] / "crates/pyren3d-viewer/assets"
    art = {name:source(root/f"runner-{name}.webp") for name in ("trail","shell","vest")}
    for row in catalogue:
        kind,code = row["kind"],row["id"]
        if kind=="shoes" or only and code not in only:
            continue
        shorts = kind=="shorts"
        first,last = (612,1004) if shorts else (200,824)
        y,x = np.mgrid[first:last,0:512].astype(np.float32)
        for f,sex in enumerate(("m","f")):
            pose = {name:sheet[:,512*f:512*(f+1)] for name,sheet in art.items()}
            surface = lower if shorts else upper
            z, pixels = surface(pose,x,y,rgb(row["color"]),code,bool(f))
            bake(scene,out/f"{code}-{sex}.png",first,z,pixels)
    if not only or "shoes" in only:
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        from runner_shoes import render_shoes
        render_shoes(out)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--")+1:]
    render(Path(args[0]),json.loads(Path(args[1]).read_text()),args[2:])
