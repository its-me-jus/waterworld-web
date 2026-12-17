"""Sculpt the island's summit. Run Blender --background --factory-startup --python tools/sculpt-ridge.py.
Coordinates are in metres. Each ridge section has one crown, flared flutes, successive
fracture planes, and a buried skirt. All visible faces can also serve as walk surfaces.
"""
from math import cos, sin, pi, sqrt
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.noise import noise

bpy.ops.wm.read_factory_settings(use_empty=True)
vertices, faces = [], []


def grain(x, y, z):
    return noise(Vector((x, y, z)), noise_basis='PERLIN_NEW')


def ease(a, b, x):
    t = min(1.0, max(0.0, (x-a)/(b-a)))
    return t*t*(3-2*t)


def lobe(seed, u, v, summit, rx, ry, yaw, slope, sides):
    """Model in the plane seen from the arrival. u is screen right, v towards the cove.
    Turn to match the island's existing plug at (30,-24) and change to Blender's Z up.
    """
    c, s = sin(.5833), cos(.5833)
    def point(x, y, h):
        vertices.append((30+c*x-s*y, 24-s*x-c*y, h))
    rand = Random(seed)
    # Volcanic dykes: a narrow summit, top bevel, steep jointed cliff, resistant shelf
    # then talus splaying out into the trees. Each erosion bench sits on its own seam.
    lip = rand.uniform(.31, .41)
    high = rand.uniform(.14,.21)
    profile = [
        (.12, .006), (.21, .017), (.26, .038), (.29, .07),
        (.32, high - .028), (.38, high), (.435, high + .012),
        (.46, (high+lip)/2), (.49, lip - .017), (.62, lip),
        (.69, lip + .03), (.71, lip + .099), (.83, .57), (.88, .60),
        (1.0, .71), (1.10, .86), (1.15, 1.),
    ]
    shoulder = rand.uniform(.5,.80)
    axes = []
    for k in range(sides):
        theta = 2*pi*(k+rand.uniform(-.21,.21))/sides
        ax, ay = cos(theta), sin(theta)
        # Eroded polygon rather than a uniformly fluted column.
        rr = (abs(ax)**3.4 + abs(ay)**3.4)**(-1/3.4)
        joint = (.97 + .13*sin(3*theta+seed) + .08*sin(5*theta-seed)
                 - .11*cos(8*theta-seed*1.9) + rand.uniform(-.09,.09))
        rr *= joint
        x, y = ax*rx*rr, ay*ry*rr
        du, dv = x*cos(yaw)-y*sin(yaw), x*sin(yaw)+y*cos(yaw)
        axes.append((du, dv, theta, rand.uniform(-1,1)))
    centre = len(vertices)
    point(u, v, summit)
    last = [0.] * sides
    for j, (radius, drop) in enumerate(profile):
        start = len(vertices)
        for k, (du, dv, theta, split) in enumerate(axes):
            depth = summit - 2
            rr = radius * (1 + shoulder*(1-radius)*cos(theta+seed*2) + .12*split*(drop-.6))
            rr += (.062*sin(4*theta+drop*17+seed) + rand.uniform(-.036,.036))*min(1.,radius*4)
            rr = max(rr, last[k]+.009)
            last[k] = rr
            x, y = u+du*rr, v+dv*rr
            # Laminae have different dips across the island. Broad oblique blocks up
            # top; a broken lip over projecting fins part-way down the cliff.
            offset = (slope*du + .15*dv)*min(1.,rr*1.43) + grain(x*.14,y*.14,seed)*8
            offset += (split*3. + sin(3*theta-seed+drop*14)*5)*min(1.,radius*3.5)
            local_drop = drop + .112*sin(pi*drop)*sin(2*theta + seed)
            h = summit - depth*local_drop + offset * (1-ease(.52,1.,drop))
            point(x,y,h)
        for k in range(sides):
            i1, i2 = start+k, start+((k+1)%sides)
            if j == 0:
                faces.append((centre,i2,i1))
            elif (j+k+seed)%2:
                faces.extend(((i1-sides,i2-sides,i2), (i1-sides,i2,i1)))
            else:
                faces.extend(((i1-sides,i2-sides,i1), (i1,i2-sides,i2)))


# Across the rim from left to right. Peak dimensions refer to the buried skirt.
# Fracture trains are deliberately offset down the face, not a row of upright cones.
lobe(25, -94, -16, 139, 41, 46,  .94,  .95, 20)
lobe(44, -79, -14, 192, 26, 38,  .31,  .95, 22)
lobe(33, -62, -11, 221, 31, 56,  .51,  .39, 28)
lobe(16, -53,   4, 183, 20, 55,  .35, -.30, 18)
lobe(17, -24, -12, 202, 43, 42, -.14,  .69, 28)
lobe(12,   3,  -4, 244, 58, 56,  .30, -.22, 38)
lobe(72,   9,  -3, 268, 52, 47,  .80,  .55, 36)
lobe(48,  25,  -8, 264, 20, 38,  .13, -.62, 22)
lobe(21,  37, -10, 204, 31, 44,  .28, -.25, 22)
lobe(84,  56,  -6, 180, 43, 49, -.42, -.93, 26)
lobe(65,  87, -11, 126, 54, 38,  .03,-1.08, 24)

# Massive, leaning buttresses projecting out of the main headwall.
lobe( 4, -41, 25, 193, 24, 38, .87,  .80, 20)
lobe(39, -18, 29, 224, 35, 58, .34,  .86, 24)
lobe(76, -12, 49, 171, 21, 60, .36,  .85, 18)
lobe(88,   6, 31, 203, 27, 64, .13, -.95, 20)
lobe(19,  22, 24, 196, 25, 41,-.38, -.49, 21)
lobe(47,  61, 19, 145, 43, 49,-.73, -.66, 18)


mesh = bpy.data.meshes.new("Eroded basalt")
mesh.from_pydata(vertices, [], faces)
mesh.update()
for p in mesh.polygons:
    assert p.normal.z > 0, p.index
    p.use_smooth = True
tree = BVHTree.FromPolygons(vertices, faces, all_triangles=True)
rock = bpy.data.objects.new("West_caldera",mesh)
bpy.context.collection.objects.link(rock)

# Bake sky occlusion and the tint of the rock into the model. In the game the
# island's own terrain shader supplies strata, close grain, cloud shade and haze.
colours = mesh.color_attributes.new(name="Weathering",type='BYTE_COLOR',domain='POINT')
mesh.color_attributes.active_color = colours

rays = []
for i in range(40):
    z = (i+.5)/40
    r = sqrt(1-z*z)
    rays.append(Vector((cos(i*2.4)*r,sin(i*2.4)*r,z)))

for vert in mesh.vertices:
    x,y,h = vert.co
    n = vert.normal
    origin = vert.co + n * .35
    available = blocked = 0.
    for ray in rays:
        d = n.dot(ray)
        if d <= 0:
            continue
        available += d
        distance = tree.ray_cast(origin, ray, 56.)[3]
        if distance is not None:
            blocked += d * (1 - .6*distance/56)
    shade = 1 - blocked/max(.01, available)
    # Pale sun-weathered edges, darker wet spots in the cuts. Warm exposed
    # strata contrast with the cool dark inland lava beneath.
    seam = grain(x*.08,y*.08,h*.023)
    slate = grain(x*.018,y*.018,h*.03)
    wet = grain(x*.19, y*.19, h*.012)
    iron = .5 + .5*grain(x*.034, y*.034, h*.096)
    exposed = ease(-.34,.77, (.46*slate+.40*seam+.31*wet+.36*n.z))
    shade = .40 + .60*shade
    value = (.06 + .195*exposed) * shade*shade
    basalt = Vector((1.+.22*iron, .99+.04*iron, 1.-.20*iron))*value
    # Plants thrive on the ledges and run in streaks down rain channels.
    cover = ease(.13,.55,n.z + .25*wet + .22*slate - .16*ease(220,275,h))
    green = Vector((.086,.184,.046)) * (.75 + .55*seam + .3*n.z) * shade
    shaded = basalt.lerp(green,cover*.97)
    colours.data[vert.index].color = (*shaded, 1.)

mat = bpy.data.materials.new("Weathered basalt and hanging forest")
shader = mat.node_tree.nodes.get('Principled BSDF')
shader.inputs['Roughness'].default_value = .97
vc = mat.node_tree.nodes.new('ShaderNodeVertexColor')
vc.layer_name = colours.name
mat.node_tree.links.new(vc.outputs['Color'],shader.inputs['Base Color'])
mesh.materials.append(mat)

# Wind-pruned brush growing in exposed cracks. One extra primitive in the file
# lets the collision sampler and the low-power renderer skip all these crowns.
brush_points, brush_faces, brush_colours = [], [], []
rand = Random(502)
def scrub(x, y, h, size):
    start = len(brush_points)
    tone = Vector((.049, .13, .034)).lerp(Vector((.107, .21, .043)),rand.random())
    tone *= rand.uniform(.68, 1.05)
    turn = rand.uniform(0, 2*pi)
    brush_points.append((x+.17*size,y,h+size*rand.uniform(.60,.85)))
    brush_colours.append((*tone, 1.))
    brush_points.append((x,y,h-size*.35))
    brush_colours.append((.01,.024,.012,1.))
    for k in range(6):
        angle = turn + (k+rand.uniform(-.17,.17))*pi/3
        length = size*rand.uniform(.75,1.3)
        brush_points.append((x+cos(angle)*length,y+sin(angle)*length*.93,h+size*rand.uniform(-.07,.56)))
        brush_colours.append((*(tone*rand.uniform(.24,.79)),1.))
        a, b = start+k+2, start+(k+1)%6+2
        brush_faces.extend(((start,a,b), (start+1,b,a)))

for vert in mesh.vertices:
    x,y,h = vert.co
    if h<96 or vert.normal.z<.28 or rand.random()>.35:
        continue
    if grain(x*.041, y*.041, h*.016)<-.035:
        continue
    # Use smaller clumps on the summit. Require a real, exposed planting spot.
    pt = tree.ray_cast((x,y,375), (0.,0.,-1.))[0]
    if not pt or abs(pt.z-h)>.5:
        continue
    size = rand.uniform(1.7,3.7)*(1-.30*ease(160,270,h))
    scrub(x,y,h,size)
    for i in range(rand.randint(2,4)):
        a = rand.uniform(0,2*pi)
        ox,oy = x+size*cos(a)*1.1,y+size*sin(a)*1.1
        hit = tree.ray_cast((ox,oy,375),(0.,0.,-1.))[0]
        if hit and abs(hit.z-h)<size*1.1:
            scrub(ox,oy,hit.z,size*rand.uniform(.52,.94))

hedge = bpy.data.meshes.new("Cliff_brush")
hedge.from_pydata(brush_points, [], brush_faces)
hedge.update()
for p in hedge.polygons:
    p.use_smooth = True
tints = hedge.color_attributes.new(name="Weathering",type='BYTE_COLOR',domain='POINT')
hedge.color_attributes.active_color = tints
for i, tint in enumerate(brush_colours):
    tints.data[i].color = tint
hedge.materials.append(mat)
bpy.context.collection.objects.link(bpy.data.objects.new("Cliff_brush",hedge))
print(f"Brush: {len(hedge.vertices)} verts, {len(hedge.polygons)} triangles")

path = Path(__file__).resolve().parents[1]/"src/assets/ridge.glb"
bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB', export_yup=True,
                         export_texcoords=False, export_vertex_color='ACTIVE')
print(f"Caldera: {len(mesh.vertices)} verts, {len(mesh.polygons)} triangles, {path.stat().st_size:,} bytes")
