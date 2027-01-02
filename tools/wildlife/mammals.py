"""Body contours, coats, skull details and four-beat gaits for the six walkers."""

from math import cos, hypot, pi, sin

from gait import walk_cycle
from skin import Model, clamp, mix, ramp, skin, spline

# Dorsal and ventral silhouettes are independent, especially at the throat.
# Stations are (back x, back z, belly x, belly z, half width).
STAG = [
    (-0.76, 1.18, -0.76, 1.09, 0.06),
    (-0.70, 1.32, -0.71, 0.96, 0.167),
    (-0.53, 1.395, -0.55, 0.873, 0.243),
    (-0.32, 1.361, -0.31, 0.866, 0.234),
    (-0.08, 1.393, -0.06, 0.784, 0.246),
    (0.17, 1.438, 0.18, 0.765, 0.258),
    (0.347, 1.474, 0.416, 0.751, 0.235),
    (0.455, 1.544, 0.575, 0.818, 0.203),
    (0.529, 1.682, 0.658, 1.078, 0.174),
    (0.592, 1.805, 0.758, 1.356, 0.139),
    (0.69, 1.88, 0.81, 1.55, 0.112),
    (0.78, 1.895, 0.88, 1.558, 0.132),
    (0.893, 1.848, 0.947, 1.566, 0.111),
    (0.98, 1.752, 1.016, 1.535, 0.078),
    (1.095, 1.662, 1.096, 1.501, 0.073),
    (1.126, 1.627, 1.128, 1.535, 0.057),
]
ROE = [
    (-0.488, 0.703, -0.49, 0.62, 0.034),
    (-0.45, 0.805, -0.445, 0.555, 0.102),
    (-0.34, 0.864, -0.343, 0.502, 0.152),
    (-0.196, 0.843, -0.173, 0.481, 0.146),
    (-0.014, 0.831, 0.02, 0.437, 0.151),
    (0.143, 0.84, 0.187, 0.417, 0.141),
    (0.218, 0.86, 0.302, 0.47, 0.121),
    (0.266, 0.936, 0.39, 0.61, 0.094),
    (0.31, 1.052, 0.444, 0.826, 0.072),
    (0.357, 1.117, 0.47, 0.944, 0.066),
    (0.43, 1.144, 0.49, 0.958, 0.081),
    (0.497, 1.113, 0.533, 0.944, 0.072),
    (0.552, 1.046, 0.581, 0.927, 0.053),
    (0.625, 1.008, 0.629, 0.922, 0.043),
    (0.647, 0.992, 0.646, 0.936, 0.036),
]
FOX = [
    (-0.345, 0.393, -0.347, 0.32, 0.034),
    (-0.295, 0.451, -0.283, 0.275, 0.081),
    (-0.214, 0.468, -0.202, 0.258, 0.094),
    (-0.11, 0.456, -0.109, 0.25, 0.081),
    (0.024, 0.463, 0.047, 0.224, 0.091),
    (0.132, 0.469, 0.15, 0.214, 0.102),
    (0.192, 0.48, 0.208, 0.236, 0.099),
    (0.263, 0.518, 0.28, 0.32, 0.09),
    (0.318, 0.544, 0.333, 0.382, 0.078),
    (0.379, 0.568, 0.389, 0.391, 0.086),
    (0.422, 0.555, 0.434, 0.403, 0.074),
    (0.458, 0.519, 0.466, 0.406, 0.053),
    (0.51, 0.49, 0.524, 0.413, 0.039),
    (0.556, 0.465, 0.557, 0.421, 0.024),
]
WOLF = [
    (-0.53, 0.705, -0.532, 0.604, 0.052),
    (-0.462, 0.815, -0.435, 0.514, 0.144),
    (-0.329, 0.861, -0.321, 0.481, 0.17),
    (-0.166, 0.85, -0.173, 0.463, 0.14),
    (0.025, 0.864, 0.043, 0.402, 0.163),
    (0.191, 0.907, 0.237, 0.363, 0.179),
    (0.304, 0.926, 0.364, 0.416, 0.162),
    (0.414, 0.957, 0.459, 0.584, 0.172),
    (0.481, 1.016, 0.519, 0.745, 0.159),
    (0.556, 1.079, 0.596, 0.771, 0.146),
    (0.624, 1.067, 0.659, 0.789, 0.123),
    (0.69, 0.978, 0.72, 0.793, 0.085),
    (0.772, 0.947, 0.79, 0.799, 0.068),
    (0.834, 0.931, 0.832, 0.815, 0.058),
]
BOAR = [
    (-0.659, 0.702, -0.658, 0.6, 0.078),
    (-0.584, 0.823, -0.596, 0.426, 0.171),
    (-0.459, 0.884, -0.451, 0.368, 0.219),
    (-0.265, 0.937, -0.255, 0.32, 0.23),
    (-0.065, 0.992, -0.046, 0.283, 0.259),
    (0.102, 1.015, 0.113, 0.291, 0.271),
    (0.26, 0.994, 0.26, 0.278, 0.253),
    (0.366, 0.932, 0.39, 0.326, 0.208),
    (0.45, 0.871, 0.468, 0.363, 0.191),
    (0.525, 0.778, 0.554, 0.368, 0.167),
    (0.614, 0.674, 0.652, 0.356, 0.133),
    (0.727, 0.581, 0.748, 0.338, 0.11),
    (0.818, 0.528, 0.826, 0.347, 0.095),
    (0.879, 0.514, 0.873, 0.356, 0.082),
]
BADGER = [
    (-0.393, 0.262, -0.398, 0.214, 0.051),
    (-0.353, 0.353, -0.347, 0.143, 0.126),
    (-0.266, 0.405, -0.241, 0.114, 0.164),
    (-0.123, 0.421, -0.106, 0.108, 0.166),
    (0.011, 0.408, 0.027, 0.09, 0.157),
    (0.134, 0.371, 0.144, 0.082, 0.14),
    (0.21, 0.336, 0.208, 0.092, 0.111),
    (0.254, 0.315, 0.274, 0.129, 0.097),
    (0.319, 0.303, 0.329, 0.122, 0.092),
    (0.379, 0.265, 0.393, 0.117, 0.072),
    (0.442, 0.205, 0.448, 0.115, 0.045),
    (0.502, 0.169, 0.503, 0.122, 0.024),
]

# Hip height, rear and front joint positions, lateral hip offset, stride length,
# coat / throat / dorsal hair / distal limb, eye position and radius.
SPECIES = {
    "red-deer": (
        STAG,
        1.056,
        -0.48,
        0.404,
        0.146,
        1.32,
        0x995B37,
        0xCEAC7D,
        0x533527,
        0x593D2F,
        (0.87, 0.105, 1.777, 0.021),
    ),
    "roe-deer": (
        ROE,
        0.635,
        -0.315,
        0.232,
        0.088,
        0.76,
        0xA9693C,
        0xF5D6A4,
        0x82421C,
        0x985633,
        (0.497, 0.074, 1.061, 0.015),
    ),
    "fox": (
        FOX,
        0.348,
        -0.229,
        0.151,
        0.06,
        0.577,
        0xB25F2B,
        0xF9ECD2,
        0x643923,
        0x331F1B,
        (0.441, 0.054, 0.49, 0.0105),
    ),
    "wolf": (
        WOLF,
        0.66,
        -0.362,
        0.257,
        0.107,
        1.04,
        0xA19581,
        0xE7D7B5,
        0x443F36,
        0xCFB493,
        (0.65, 0.092, 0.949, 0.016),
    ),
    "wild-boar": (
        BOAR,
        0.607,
        -0.416,
        0.231,
        0.148,
        0.71,
        0x68513D,
        0x937861,
        0x362D26,
        0x352C25,
        (0.561, 0.151, 0.649, 0.015),
    ),
    "badger": (
        BADGER,
        0.227,
        -0.251,
        0.14,
        0.095,
        0.35,
        0x98938B,
        0xF4EEE0,
        0x534E46,
        0x231F20,
        (0.371, 0.067, 0.233, 0.0105),
    ),
}
INK = 0x211B1B


def paw(m, foot, y, depth, width, sock, bone, hind):
    """Taper from the pastern over the knuckles into separate grounded digits."""
    badger = m.name == "badger"
    w = width * (0.945 if hind else 1)
    pad = mix(sock, 0x21181A, 0.18)
    sole = 0x302525
    rows = [
        (-0.02, 1.33, 0.24, 0.248),
        (0.006, 0.89, 0.299, 0.281),
        (0.098, 0.56, 0.396, 0.356),
        (0.174, 0.313, 0.426, 0.409),
        (0.14, 0.108, 0.386, 0.352),
        (0.071, 0.025, 0.316, 0.274),
    ]

    def point(row, u, v):
        x, z, a, b = row
        return (foot + w * (x + v * b), y + w * a * u, z * depth)

    m.rings(
        list(spline(rows, 3)), 16, point, lambda p, t, u, v: mix(sock, sole, ramp(t, 0.56, 0.96)), bone, 0.061
    )
    for i in (-2, -1, 0, 1, 2) if badger else (-1.5, -0.5, 0.5, 1.5):
        advance = 0.886 - 0.086 * i * i if not badger else 0.756 - 0.047 * i * i
        spread = (0.195 if badger else 0.221) * i * w
        toe = foot + advance * w
        r = (0.119 if badger else 0.141) * w
        m.tube(
            [
                (foot + 0.064 * w, y + spread * 0.52, depth * 0.61, r * 0.71, depth * 0.236),
                (toe - 0.285 * w, y + spread, depth * 0.343, r, depth * 0.334),
                (toe - 0.129 * w, y + spread * 1.04, depth * 0.271, r * 0.86, depth * 0.265),
                (toe, y + spread * 1.02, depth * 0.172, r * 0.38, depth * 0.114),
            ],
            lambda p, t, u, v: mix(pad, sole, ramp(v, -0.52, -0.91)),
            bone,
            10,
            3,
            0.078,
        )
        tip = toe + w * ((0.392 if not hind else 0.209) if badger else 0.072)
        m.tube(
            [
                (toe - w * 0.089, y + spread, depth * 0.26, 0.39 * r),
                ((toe + tip) * 0.5, y + spread * 1.017, depth * 0.174, 0.29 * r),
                (tip, y + spread * 1.023, depth * 0.034, 0.043 * r),
            ],
            0xAC9071 if badger else 0x372C24,
            bone,
            6,
        )


def hoof_wall(m, x, y, depth, w, bone, pony):
    # Horizontal rings produce a flat bearing edge even on a sloping hoof wall.
    # Split the front of the cloven hoof and leave a rounder bulb at the heel.
    for side in [0] if pony else [-1, 1]:

        def point(row, u, v, side=side):
            forward, z, width, length = row
            if pony:
                lateral = width * u * (1 - 0.09 * v)
            else:
                lateral = side * (0.5 * width + 0.033 * (v + 1)) + u * width * (0.51 - 0.093 * v)
            return (x + w * (forward + v * length), y + w * lateral, depth * z)

        rows = [
            (-0.026, 1.085, 0.226, 0.268),
            (0.004, 0.832, 0.331, 0.362),
            (0.071, 0.575, 0.374, 0.414),
            (0.193, 0.117, 0.424, 0.519),
            (0.2, 0.028, 0.419, 0.521),
            (0.198, 0.0, 0.387, 0.492),
        ]

        def horn(p, t, u, v):
            wall = mix(0x302723, 0x665746, 0.38 * ramp(t, 0.18, 0.81) + 0.07 * cos(39 * u))
            return mix(wall, 0x211C19, ramp(t, 0.71, 0.995))

        m.rings(rows, 20 if pony else 14, point, horn, bone, 0.029)


def legs(m, h, back, front, lateral, fur, sock):
    deer = "deer" in m.name
    pony = m.name == "new-forest-pony"
    grazing = pony or m.name == "sayaguesa"
    hoof = deer or m.name == "wild-boar" or grazing
    stout = m.name in ("wild-boar", "badger")
    width = lateral * (0.81 if stout else 0.68 if grazing else 0.778)
    size = width * (0.72 if stout else 0.744 if deer else 1.0 if grazing else 0.92)
    dz = size * (0.77 if hoof else 0.777)
    for hind, base in [(True, back), (False, front)]:
        knee = base + h * ((0.083 if grazing else 0.133) if hind else (-0.05 if grazing else -0.119))
        for side in (-1, 1):
            suffix = ("Hind" if hind else "Fore") + ("L" if side > 0 else "R")
            y = side * lateral
            ankle = base - h * (0.111 if hind else 0.015)
            foot = base + h * (-0.031 if hind else 0.038)
            if grazing:
                ankle = base + h * ((-0.125 if hind else 0) + side * 0.039)
                foot = base + h * ((-0.102 if hind else 0.006) + side * 0.078)
            joints = [(base, y, h), (knee, y, h * 0.64), (ankle, y, h * 0.33), (foot, y, dz)]
            toe = 0.689 if hoof else 0.907
            if m.name == "badger":
                toe = 0.92 if hind else 1.137
            joints.append((foot + size * toe, y, 0))
            names = []
            for i, label in enumerate(("Upper", "Lower", "Pastern", "Foot")):
                names.append(m.bone(label + suffix, joints[i], joints[i + 1], names[-1] if i else "Body"))

            def limb_weights(p, t, u, v, names=names):
                z = p[2] / h
                if z > 0.77:
                    return skin(names[0], "Body", ramp(z, 0.77, 1.16))
                if z > 0.48:
                    return skin(names[0], names[1], ramp(z, 0.746, 0.548))
                if z > 0.25:
                    return skin(names[1], names[2], ramp(z, 0.405, 0.262))
                return skin(names[2], names[3], ramp(p[2], dz * 1.34, dz * 0.77))

            def shade(p, t, u, v):
                z = p[2] / h
                return mix(
                    fur,
                    sock,
                    ramp(z + v * 0.03, 0.69 if stout or not hoof else 0.48, 0.31 if not hoof else 0.084),
                )

            # Broad thigh or shoulder, elbow, hock and cannon tapering to a fetlock.
            stations = [
                (base, 1.216, 0.41, 0.83),
                (base, 1.015, 1.014, 1.65 if hind else 1.17),
                ((base + knee) / 2, 0.819, 0.93, 1.56 if hind else 1.03),
                (knee, 0.656, 0.65 if hind else 0.55, 0.97 if hind else 0.59),
                (knee * 0.67 + ankle * 0.33, 0.544, 0.47, 0.66 if hind else 0.487),
                (knee * 0.27 + ankle * 0.73, 0.416, 0.297, 0.395 if hind else 0.328),
                (ankle, 0.334, 0.314, 0.453 if hind else 0.359),
                (ankle * 0.8 + foot * 0.2, 0.279, 0.259, 0.331),
                (ankle * 0.44 + foot * 0.56, 0.226, 0.215 if hoof else 0.284, 0.262 if hoof else 0.32),
                (foot - 0.12 * size, dz / h * 1.49, 0.274, 0.331),
                (foot, dz / h * 1.023, 0.251, 0.268),
                (foot + 0.047 * size, dz / h * 0.72, 0.197, 0.205),
            ]
            m.part = "Muscle"
            m.tube([(x, y, z * h, a * width, b * width) for x, z, a, b in stations], shade, limb_weights, 16, 5)
            m.part = "Skin"
            if hoof:
                hoof_wall(m, foot, y, dz, size, names[3], pony)
            else:
                paw(m, foot, y, dz, size, sock, names[3], hind)


def antlers(m):
    m.part = "Antlers"
    for s in (-1, 1):
        crown = 0.035 if s == 1 else 0
        paths = [
            [
                (0.76, 0.064, 1.846, 0.03),
                (0.742, 0.099, 1.963, 0.033),
                (0.71, 0.165, 2.035, 0.029),
                (0.594, 0.254, 2.119, 0.025),
                (0.486, 0.323, 2.262, 0.022),
                (0.428, 0.341, 2.386, 0.018),
                (0.35, 0.329, 2.482, 0.014),
                (0.285, 0.274, 2.594, 0.002),
            ],
            [
                (0.73, 0.115, 1.976, 0.021),
                (0.832, 0.152, 2.01, 0.018),
                (0.92, 0.157, 2.089, 0.01),
                (0.952, 0.15, 2.164, 0.002),
            ],
            [(0.69, 0.188, 2.053, 0.019), (0.767, 0.232, 2.103, 0.013), (0.84, 0.24, 2.22, 0.002)],
            [(0.55, 0.278, 2.166, 0.018), (0.612, 0.337, 2.261, 0.016), (0.686, 0.35, 2.406, 0.002)],
            [(0.457, 0.335, 2.303, 0.017), (0.454, 0.405, 2.434, 0.013), (0.49, 0.414, 2.53, 0.002)],
            [(0.405, 0.341, 2.42, 0.015), (0.342, 0.416, 2.489, 0.011), (0.314, 0.43, 2.582, 0.002)],
            [(0.355, 0.33, 2.476, 0.013), (0.382, 0.332, 2.562, 0.01), (0.432, 0.31, 2.635, 0.002)],
        ]
        for path in paths:
            m.tube(
                [(x, s * y, z + crown * (z - 1.85), r) for x, y, z, r in path],
                lambda p, t, u, v: mix(0x674832, 0xDFCC9E, 0.24 * u + ramp(t, 0.44, 1)),
                "Head",
                10,
                3,
                0.11,
            )
        m.oval((0.748, s * 0.092, 1.946), (0.041, 0.039, 0.022), 0x71533A, "Head")
    m.part = "Skin"


def mammal(kind):
    m = Model(kind)
    m.clip = "Walk"
    m.furry = True
    rows, h, back, front, lateral, stride, fur, cream, dark, sock, eye = SPECIES[kind]
    m.stride = stride
    deer = "deer" in kind
    rex = kind == "red-deer"
    pig, badger, fox = kind == "wild-boar", kind == "badger", kind == "fox"
    canine = fox or kind == "wolf"
    ex, ey, ez, r = eye
    mx, mz, _, _, mw = rows[-1]
    skull = (ex - 4 * r, 0, ez - 1.9 * r)
    m.bone("Body", (back, 0, h), (front, 0, h), None)
    m.bone("Neck", (front, 0, h), skull)
    m.bone("Head", skull, (mx, 0, mz), "Neck")

    def body_weights(p, t, u, v):
        if t < 0.65:
            return skin("Body", "Neck", ramp(t, 0.38, 0.641))
        return skin("Neck", "Head", ramp(t, 0.65, 0.76))

    def coat(p, t, u, v):
        x = p[0]
        chin = ramp(v, -0.22, -0.79)
        # Diffuse light eye surrounds and preorbital markings.
        orbit = hypot((x - ex) / r, (p[2] - ez) / (0.82 * r))
        socket = ramp(orbit, 2.4, 1.06)
        ring = ramp(orbit, 3.8, 1.9) * (1 - socket)
        brow = ramp(v, 0.17, 0.97)
        if badger:
            stripe = ramp(abs(v - 0.42 + (x - 0.36) * 2.1), 0.456, 0.272)
            mask = mix(cream, INK, stripe)
            grey = mix(fur, sock, clamp(chin + 0.25 * brow))
            return mix(grey, mask, ramp(t, 0.5, 0.715))
        if pig:
            c = mix(fur, dark, brow + 0.32 * chin)
            return mix(c, cream, 0.49 * ramp(t, 0.57, 0.99) * (1 - abs(v)))
        if deer:
            c = mix(
                fur, dark, 0.31 * brow + (0.88 if rex else 0.15) * ramp(t, 0.337, 0.57) * ramp(t, 0.79, 0.64)
            )
            c = mix(c, cream, chin * (0.63 if t < 0.46 else 0.16) + 0.92 * ramp(t, 0.7, 0.84) * chin)
            c = mix(c, cream, 0.46 * ring + 0.44 * ramp(t, 0.824, 0.98) * chin)
            c = mix(c, INK, 0.65 * socket + 0.38 * ramp(t, 0.654, 0.81) * ramp(v, 0.22, 0.85))
            return mix(
                c,
                0xE4C18A if rex else 0xFFF3DC,
                ramp(x, back - 0.126 * h, back - 0.237 * h) * ramp(v, 0.92, 0.16),
            )
        c = mix(fur, dark, ramp(v, -0.05, 0.84) * (0.37 if fox else 1))
        bib = ramp(t, 0.261, 0.47) * ramp(v, 0.025, -0.553)
        cheek = ramp(t, 0.56, 0.74) * ramp(v, 0.28, -0.175)
        c = mix(c, cream, max(0.83 * chin, bib, cheek))
        mask = ramp(t, 0.63, 0.78) * ramp(t, 1, 0.86)
        bridge = ramp(v, 0.31, 0.89) * mask
        cheekline = ramp(abs(p[2] - ez + 0.38 * (x - ex) + 0.9 * r), 1.55 * r, 0.14 * r)
        c = mix(c, dark, 0.58 * bridge + 0.66 * socket + mask * cheekline * 0.63)
        c = mix(c, cream, ring * (0.24 if fox else 0.58) * ramp(p[2], ez - r, ez + 0.9 * r))
        if not fox:
            saddle = ramp(t, 0.13, 0.43) * ramp(t, 0.61, 0.48)
            c = mix(c, dark, 0.31 * saddle * ramp(v, -0.33, 0.16))
            c = mix(c, cream, 0.35 * ramp(v, 0.57, 0.31) * ramp(t, 0.74, 0.92))
        return c

    m.part = "Muscle"
    m.profile(rows, coat, body_weights, 52, 7, 0.094 if pig or badger else 0.066)
    m.part = "Skin"
    m.eye(*eye, 0xDEA440 if canine else 0x865933, pupil=0.6 if canine else 0.73)
    # A lip curves over the canines and towards the underside of the nose.
    mouth = {
        "red-deer": [
            (0.939, 1.596, 0.0015),
            (1.024, 1.573, 0.004),
            (1.097, 1.552, 0.004),
            (1.121, 1.558, 0.002),
        ],
        "roe-deer": [
            (0.538, 0.968, 0.0009),
            (0.59, 0.955, 0.0024),
            (0.628, 0.949, 0.0028),
            (0.644, 0.951, 0.001),
        ],
        "wild-boar": [(0.55, 0.418, 0.001), (0.673, 0.396, 0.006), (0.774, 0.385, 0.007), (0.853, 0.388, 0.004)],
        "wolf": [
            (0.645, 0.852, 0.001),
            (0.686, 0.846, 0.004),
            (0.75, 0.837, 0.005),
            (0.795, 0.837, 0.004),
            (0.827, 0.84, 0.002),
        ],
        "fox": [(0.433, 0.442, 0.0008), (0.471, 0.437, 0.0019), (0.518, 0.433, 0.0021), (0.554, 0.433, 0.001)],
        "badger": [(0.374, 0.15, 0.001), (0.436, 0.137, 0.0026), (0.497, 0.136, 0.0012)],
    }
    m.trace(mouth[kind], 0x211917, inset=0.18)
    if not badger:
        m.trace(
            [
                (ex + a * r, ez + b * r, c * r)
                for a, b, c in [
                    (-2.01, 0.57, 0.03),
                    (-0.58, 0.914, 0.21),
                    (0.28, 0.92, 0.17),
                    (1.73, 0.27, 0.02),
                ]
            ],
            mix(fur, cream, 0.12 if pig else 0.61),
            inset=0.32,
        )
    if canine or badger:
        for s in (-1, 1):
            for i in range(7):
                x = mx - r * (1.66 + 0.39 * i)
                z = mz - r * (1.15 + 0.24 * (i % 3))
                if badger:
                    z = 0.15
                point = m.face.ray_cast((1, -x, z), (-1, 0, 0))[0]
                if not point:
                    continue
                y = point.x
                m.oval((x, s * y, z), (0.11 * r, 0.092 * r, 0.097 * r), 0x504136, "Head", 7)
                m.tube(
                    [
                        (x, s * y, z, 0.027 * r),
                        (x - 0.45 * r, s * (y + 1.84 * r), z + (0.48 - 0.17 * i) * r, 0.018 * r),
                        (x - r * (1.85 + i * 0.35), s * (y + 4.4 * r), z + r * (0.79 - 0.38 * i), 0.004 * r),
                    ],
                    0xAC9B81,
                    "Head",
                    5,
                    2,
                )
    for s in (-1, 1):
        if pig:
            m.tube(
                [
                    (0.702, s * 0.089, 0.403, 0.016),
                    (0.72, s * 0.118, 0.443, 0.013),
                    (0.713, s * 0.13, 0.481, 0.009),
                    (0.688, s * 0.134, 0.512, 0.001),
                ],
                0xF6DBA3,
                "Head",
            )
    if pig:
        # Flat, forward-facing nasal disc continuous with the rooting snout.
        m.profile(
            [
                (0.834, 0.524, 0.832, 0.359, 0.088),
                (0.872, 0.534, 0.87, 0.358, 0.092),
                (0.895, 0.527, 0.894, 0.362, 0.089),
                (0.904, 0.513, 0.903, 0.38, 0.077),
            ],
            lambda p, t, u, v: mix(0x392C29, 0x806057, 0.57 * t + 0.23 * v),
            "Head",
            32,
            3,
        )
        for s in (-1, 1):
            m.oval((0.902, 0.038 * s, 0.453), (0.007, 0.018, 0.026), 0x171312, "Head", 12, 0.18)
    else:
        size = 1.44 if canine else 1.12
        m.oval(
            (mx, 0, mz - 1.11 * r),
            (size * r, mw * 1.069, r * (1.59 if canine else 1.43)),
            0x272222,
            "Head",
            18,
            -0.21,
        )
        for s in (-1, 1):
            m.oval(
                (mx + 0.861 * size * r, s * mw * 0.49, mz - 1.08 * r),
                (r * 0.247, mw * 0.285, r * 0.395),
                0x0C0D0E,
                "Head",
                12,
                0.174,
            )
    if rex:
        antlers(m)

    for s in (-1, 1):
        # Cupped pinnae. The light edge and dark ear cavity follow the same bone.
        root = (ex - (7 if pig else 6.35) * r, s * ey * 0.72, ez + (7.6 if pig else 7 if badger else 3.5) * r)
        if canine:
            root = (ex - 5.67 * r, s * ey * 0.79, ez + 4.04 * r)
        if pig:
            root = (0.408, s * 0.138, 0.781)
        if badger:
            root = (0.288, s * 0.058, 0.281)
        length = r * (11.4 if pig else 4 if badger else 10.65 if fox else 9.18 if canine else 10.87)
        tip = (
            root[0] - (0.14 if fox else 0.236 if canine else -0.21 if pig else 0.33) * length,
            root[1] + s * (0.432 if canine else 0.564 if pig else 0.742) * length,
            root[2] + (0.69 if deer else 0.96) * length,
        )
        ear = m.bone("EarL" if s > 0 else "EarR", root, tip, "Head")

        def pinna(p, t, u, v):
            inner = mix(0x3A271F, 0xCB9670, 0.55 * t) if not deer else 0x786357
            outer = INK if fox or badger else dark
            edge = mix(outer, cream, ramp(v, -0.05, 0.22))
            return mix(edge, inner, ramp(v, 0.27, 0.54) * ramp(t, 0.961, 0.76))

        widths = (0.239, 0.366, 0.243, 0.104, 0.012) if canine else (0.164, 0.289, 0.264, 0.14, 0.012)
        if badger:
            widths = (0.49, 0.74, 0.709, 0.58, 0.21)
        path = []
        for t, w in zip((0, 0.29, 0.63, 0.876, 1), widths):
            p = [a + (b - a) * t for a, b in zip(root, tip)]
            path.append((*p, length * w, length * w * 0.45))
        m.tube(path, pinna, ear, 16, 3, axis=(0.231 * s, -1, 0.05))
    if pig:
        for i in range(141):
            x = m.random.uniform(-0.41, 0.349)
            z = 1.005 - 0.46 * (x - 0.095) ** 2
            y = m.random.uniform(-0.048, 0.048)
            m.tube(
                [
                    (x, y, z - 0.063, 0.008),
                    (x - 0.039, y, z + 0.004, 0.004),
                    (x - m.random.uniform(0.065, 0.098), y, z + m.random.uniform(0.001, 0.036), 0.0002),
                ],
                dark,
                sides=5,
                steps=1,
            )

    start = rows[1][0], 0, rows[1][1] - 0.14 * h
    if pig:
        start = (-0.635, 0, 0.726)
    length = {
        "fox": 0.49,
        "wolf": 0.517,
        "badger": 0.154,
        "wild-boar": 0.254,
        "red-deer": 0.19,
        "roe-deer": 0.043,
    }[kind]
    radius = {
        "fox": 0.084,
        "wolf": 0.092,
        "badger": 0.051,
        "wild-boar": 0.022,
        "red-deer": 0.065,
        "roe-deer": 0.027,
    }[kind]

    def tail_point(t):
        return (
            start[0] - length * (t * (0.86 if canine else 0.47) + 0.08 * sin(pi * t)),
            0,
            start[2] - length * t * (0.46 if fox else 0.735),
        )

    m.bone("Tail", start, tail_point(0.5))
    m.bone("Brush", tail_point(0.5), tail_point(1), "Tail")

    def tail_color(p, t, u, v):
        base = mix(fur, dark, 0.22 + 0.38 * v)
        if kind == "roe-deer":
            return cream
        return mix(
            base, 0xFFF9E6 if fox else dark, ramp(t + 0.038 * u, 0.57 if fox else 0.68, 0.744 if fox else 0.87)
        )

    m.tube(
        [
            (*tail_point(t), w * radius)
            for t, w in [(0, 0.62), (0.21, 0.875), (0.52, 1), (0.78, 0.68), (1, 0.072)]
        ],
        tail_color,
        lambda p, t, u, v: skin("Tail", "Brush", ramp(t, 0.24, 0.745)),
        18,
        4,
        0.081,
        finish="brush" if canine or badger else None,
    )
    legs(m, h, back, front, lateral, fur, sock)
    m.fuse()

    walk_cycle(m)
    return m
