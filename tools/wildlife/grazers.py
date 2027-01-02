"""New Forest pony and Sayaguesa cattle, in their grazing bind poses."""

from math import cos, sin

from mammals import legs
from skin import Model, mix, ramp, skin, spline

PONY = [
    (-0.911, 1.18, -0.91, 1.011, 0.092),
    (-0.823, 1.311, -0.819, 0.859, 0.232),
    (-0.633, 1.378, -0.607, 0.743, 0.299),
    (-0.433, 1.334, -0.379, 0.672, 0.279),
    (-0.183, 1.285, -0.13, 0.585, 0.324),
    (0.123, 1.319, 0.117, 0.568, 0.336),
    (0.347, 1.385, 0.32, 0.61, 0.298),
    (0.512, 1.379, 0.533, 0.626, 0.247),
    (0.716, 1.279, 0.63, 0.741, 0.207),
    (0.893, 1.065, 0.674, 0.713, 0.154),
    (1.004, 0.813, 0.742, 0.615, 0.125),
    (1.142, 0.612, 0.864, 0.488, 0.151),
    (1.214, 0.507, 0.909, 0.373, 0.149),
    (1.23, 0.36, 1.026, 0.278, 0.096),
    (1.277, 0.202, 1.092, 0.147, 0.079),
    (1.31, 0.122, 1.123, 0.072, 0.097),
    (1.254, 0.054, 1.158, 0.032, 0.069),
]
CATTLE = [
    (-1.077, 1.209, -1.05, 1.046, 0.121),
    (-0.966, 1.404, -0.958, 0.762, 0.276),
    (-0.762, 1.473, -0.697, 0.68, 0.358),
    (-0.513, 1.437, -0.456, 0.58, 0.319),
    (-0.187, 1.434, -0.167, 0.502, 0.394),
    (0.156, 1.454, 0.162, 0.477, 0.387),
    (0.39, 1.501, 0.429, 0.534, 0.348),
    (0.637, 1.478, 0.593, 0.556, 0.327),
    (0.793, 1.335, 0.702, 0.48, 0.287),
    (0.921, 1.048, 0.771, 0.509, 0.223),
    (1.079, 0.809, 0.872, 0.432, 0.172),
    (1.277, 0.693, 0.956, 0.418, 0.193),
    (1.362, 0.536, 1.032, 0.298, 0.164),
    (1.365, 0.355, 1.106, 0.215, 0.127),
    (1.355, 0.178, 1.117, 0.137, 0.116),
    (1.336, 0.106, 1.147, 0.064, 0.117),
    (1.289, 0.05, 1.188, 0.041, 0.096),
]


def grazer(kind):
    m = Model(kind)
    pony = kind == "new-forest-pony"
    m.furry = True
    m.clip = "Graze" if pony else "GrazeAndRuminate"
    m.frames = 96
    rows = PONY if pony else CATTLE
    base, dark, light = (0xA25830, 0x302725, 0xE7D1A4) if pony else (0x544035, 0x1C1B18, 0xCEAC76)
    hip, front, h, side = (-0.606, 0.454, 1.024, 0.176) if pony else (-0.701, 0.545, 1.058, 0.214)
    m.bone("Body", (hip, 0, h), (front, 0, h), None)
    m.bone("Neck", (front + 0.06, 0, 1.176), (1.026, 0, 0.596))
    m.bone("Head", (1.026, 0, 0.596), (1.193, 0, 0.127), "Neck")
    m.bone("Jaw", (1.033, 0, 0.412), (1.122, 0, 0.113), "Head")

    def muscles(p, t, u, v):
        if t < 0.58:
            return skin("Body", "Neck", ramp(t, 0.355, 0.574))
        if t < 0.785:
            return skin("Neck", "Head", ramp(t, 0.579, 0.716))
        return skin("Head", "Jaw", ramp(t, 0.791, 0.957) * ramp(v, -0.124, -0.714))

    def coat(p, t, u, v):
        c = mix(base, dark, 0.239 * ramp(v, 0.129, 0.943) + 0.531 * ramp(t, 0.389, 0.672))
        c = mix(c, light, 0.218 * ramp(v, -0.224, -0.772))
        if pony:
            c = mix(c, 0xF2E0C7, ramp(t, 0.671, 0.712) * ramp(v + 0.008 * sin(125 * t), 0.967, 0.996))
            c = mix(c, base, 0.43 * ramp(t, 0.61, 0.787))
            c = mix(c, dark, 0.31 * ramp(t, 0.41, 0.53) * ramp(t, 0.721, 0.62) * ramp(v, 0.34, 0.82))
        else:
            c = mix(c, 0xB67A49, ramp(v, 0.962, 0.998) * ramp(t, 0.623, 0.367))
        c = mix(c, 0x65534B if pony else 0xD4C1A3, ramp(t, 0.811, 0.92))
        if 0.664 < t < 0.87:
            dx = p[0] - (1.143 if pony else 1.253)
            dz = p[2] - (0.475 if pony else 0.49)
            d = (dx**2 + dz**2) ** 0.5
            c = mix(c, light, 0.245 * ramp(d, 0.142, 0.042))
            c = mix(c, dark, 0.77 * ramp(d, 0.067, 0.027))
        return mix(c, 0x332D2C, ramp(t, 0.916, 0.978))

    m.part = "Muscle"
    m.profile(rows, coat, muscles, 56, 7, 0.057)
    m.part = "Skin"
    legs(m, h, hip, front, side, base, dark)
    m.fuse()
    m.eye(*((1.143, 0.119, 0.475, 0.022) if pony else (1.253, 0.149, 0.49, 0.022)), 0x724222)
    for s, suffix in [(-1, "R"), (1, "L")]:
        earRoot = (1.086, s * 0.076, 0.616) if pony else (1.089, s * 0.136, 0.566)
        end = (1.29, s * 0.143, 0.673) if pony else (1.098, s * 0.37, 0.527)
        ear = m.bone("Ear" + suffix, earRoot, end, "Head")
        mid = [(a + b) / 2 for a, b in zip(earRoot, end)]
        m.tube(
            [(*earRoot, 0.031, 0.023), (*mid, 0.049 if pony else 0.079, 0.028), (*end, 0.004, 0.006)],
            lambda p, t, u, v: mix(
                mix(base, dark, ramp(t, 0.45, 0.95)), 0x957362, ramp(v, 0.26, 0.81) * ramp(t, 0.95, 0.71)
            ),
            ear,
            16,
            5,
            axis=(0, -1, 0.29),
        )
        x, y = (1.249, 0.063) if pony else (1.304, 0.089)
        m.oval((x, s * y, 0.128), (0.031, 0.021, 0.037), 0x241F21, "Head", 12, 0.491)
        if not pony:
            m.tube(
                [
                    (1.184, s * 0.108, 0.61, 0.062),
                    (1.219, s * 0.284, 0.684, 0.052),
                    (1.355, s * 0.428, 0.74, 0.039),
                    (1.512, s * 0.47, 0.822, 0.024),
                    (1.619, s * 0.413, 0.936, 0.004),
                ],
                lambda p, t, u, v: mix(0xE0CB99, 0x362D24, ramp(t, 0.571, 0.918)),
                "Head",
                16,
                5,
                0.051,
            )
    m.trace(
        [(1.125, 0.129, 0.001), (1.159, 0.088, 0.004), (1.215, 0.065, 0.005), (1.269, 0.069, 0.002)]
        if pony
        else [(1.168, 0.147, 0.002), (1.187, 0.105, 0.004), (1.245, 0.071, 0.006), (1.305, 0.074, 0.002)],
        0x241B18,
        "Jaw",
    )
    if pony:
        # Many tapered locks drape over the crest and follow its skin weights.
        crest = list(spline(rows, 16))
        for i in range(94):
            j = 116 + i * 56 // 94
            x, z, _, _, w = crest[j]
            nx, nz = crest[j - 1][1] - crest[j + 1][1], crest[j + 1][0] - crest[j - 1][0]
            norm = (nx * nx + nz * nz) ** 0.5
            nx, nz = nx / norm, nz / norm
            fall = m.random.uniform(0.137, 0.26) * (0.32 + 0.68 * ramp(j, 116, 131))
            side = 0.53 if i % 7 == 0 else -1
            r = m.random.uniform(0.007, 0.018)
            y = (w + 0.029) * side
            sweep = m.random.uniform(0.047, 0.128) * (0.61 + 0.39 * ramp(j, 116, 131))

            def lock(reach, height, lag, width, x=x, z=z, nx=nx, nz=nz, r=r, y=y):
                return (x + nx * height - nz * lag, y * reach, z + nz * height + nx * lag, r * width)

            m.tube(
                [
                    lock(0, -0.055, 0, 1.3),
                    lock(0.16, 0.034, 0, 1.05),
                    lock(0.6, -0.005, sweep * 0.27, 0.91),
                    lock(0.96, -0.09, 0.62 * sweep, 0.56),
                    lock(1.09, -fall, sweep, 0.037),
                ],
                mix(0x291D19, 0x92745C, m.random.random() ** 2 * 0.57),
                muscles(None, j / (len(crest) - 1), 0, 1),
                5,
                2,
                0.128,
            )
        for i in range(16):
            y = m.random.uniform(-0.067, 0.067)
            m.tube(
                [
                    (1.066, y, 0.637, 0.018),
                    (1.174, y, 0.596, 0.018),
                    (1.22, y, 0.517, 0.011),
                    (1.239, y + 0.013, m.random.uniform(0.426, 0.498), 0.001),
                ],
                mix(dark, 0x836549, m.random.uniform(0.01, 0.35)),
                "Head",
                6,
            )
    anchor = rows[1][0], 0, rows[1][1] - 0.083
    m.bone("Tail", anchor, (anchor[0] - 0.152, 0, 0.717))
    m.bone("Switch", (anchor[0] - 0.152, 0, 0.717), (anchor[0] - 0.223, 0, 0.239), "Tail")
    for i in range(27 if pony else 1):
        x = anchor[0] - 0.032 * m.random.random()
        y = (i - 13) * 0.0065 if pony else 0
        m.tube(
            [
                (*anchor, 0.038),
                (x - 0.102, y, 1.141, 0.053 if pony else 0.035),
                (x - 0.164, 1.14 * y, 0.756, 0.04 if pony else 0.021),
                (x - m.random.uniform(0.21, 0.286), 1.13 * y, 0.465, 0.023 if pony else 0.053),
                (x - m.random.uniform(0.186, 0.326), 1.32 * y, 0.126 + m.random.random() * 0.157, 0.001),
            ],
            lambda p, t, u, v: mix(base, dark, ramp(t, 0.09 if pony else 0.39, 0.27 if pony else 0.7)),
            lambda p, t, u, v: skin("Tail", "Switch", ramp(t, 0.361, 0.687)),
            8,
            3,
        )

    def graze(t, pose):
        # Raise, chew with a lateral jaw stroke, return to the sward.
        raise_head = ramp(cos(t), -0.37, 0.82)
        pose("Neck", -(1.446 if pony else 1.099) * raise_head + 0.014 * sin(3 * t), 0.084 * sin(t))
        pose("Head", (0.934 if pony else 0.354) * raise_head + 0.033 * cos(4 * t), 0.067 * cos(t))
        pose("Jaw", 0.046 * sin(5 * t), 0.019 * cos(5 * t) if pony else 0.052 * cos(5 * t))
        pose("Tail", 0.046 * sin(t), 0.295 * sin(t))
        pose("Switch", roll=0.39 * sin(2 * t))
        pose("EarL", 0.32 * max(0, sin(3 * t)) ** 9)
        pose("EarR", -0.285 * max(0, cos(2 * t)) ** 7)

    m.motion.append(graze)
    return m
