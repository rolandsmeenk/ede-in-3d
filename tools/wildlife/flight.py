"""Spread wings, overlapping primary and secondary feathers and jointed flight."""

from itertools import pairwise
from math import cos, pi, sin

from skin import Model, mix, ramp, skin, spline

# Half span, scale of the body, mantle, breast, head, barred flight feathers.
FLIERS = {
    "buzzard": (0.626, 0.169, 0x684930, 0xF5DFBB, 0x58402F, 0x352A23),
    "kestrel": (0.369, 0.103, 0xAD5B2C, 0xF0CFA2, 0x76838F, 0x392D29),
    "peregrine": (0.539, 0.142, 0x50627A, 0xEFE0C1, 0x283343, 0x283244),
    "nightjar": (0.287, 0.092, 0x847564, 0xAA947A, 0x6B5E4F, 0x4C403C),
    "skylark": (0.171, 0.059, 0x99764D, 0xE2C690, 0x92704C, 0x574432),
}
BLACK = 0x221E1A
WHITE = 0xF5EBDD
GOLD = 0xE5A32B


# Shoulder excursion, recovery fold, phase acceleration and body recoil.
STROKES = {
    "buzzard": (0.67, 0.57, 0.16, 0.084),
    "peregrine": (0.83, 0.69, 0.18, 0.076),
    "kestrel": (0.92, 0.64, 0.12, 0.056),
    "skylark": (1.01, 1.0, 0.24, 0.107),
    "nightjar": (0.86, 0.81, 0.22, 0.085),
}


def bird_wings(m, tip, unit):
    """Load a spread wing on the downstroke and tuck the hand on recovery."""
    m.clip = "Fly"
    amplitude, fold, bias, recoil = STROKES[m.name]
    for s, suffix in [(-1, "R"), (1, "L")]:
        root = (0, s * 0.213, 0.09)
        elbow = (-0.083, s * 0.259 * tip, 0.133)
        wrist = (0.09 * tip, s * 0.493 * tip, 0.16)
        hand = (-0.105, s * 0.72 * tip, 0.129)
        wing = m.bone("Wing" + suffix, root, elbow)
        forearm = m.bone("Elbow" + suffix, elbow, wrist, wing)
        palm = m.bone("Wrist" + suffix, wrist, hand, forearm)
        m.bone("Primaries" + suffix, hand, (-0.37, s * tip, 0.04), palm)

    def flap(t, pose):
        # A leading elbow, delayed wrist and flexible outer primaries. The
        # twist changes sign as the feathers unload near stroke reversal.
        phase = t + bias * (1 - cos(t))
        power = sin(phase)
        recover = fold * (0.5 - 0.5 * sin(phase - 0.22)) ** 2
        sweep = amplitude * cos(phase)
        pitch = 0.029 * cos(phase - 0.65)
        pose("Body", pitch, dz=-unit * recoil * cos(phase - 0.53))
        pose("Head", 0.083 - pitch, 0.007 * sin(t))
        pose("Tail", -0.084 * cos(phase - 0.94), 0.021 * sin(t))
        for s, suffix in [(-1, "R"), (1, "L")]:
            pose("Wing" + suffix, 0.064 * power, s * (0.43 * recover - 0.099 * power), s * (0.092 + sweep))
            pose(
                "Elbow" + suffix,
                0.046 * power,
                -s * (0.71 * recover + 0.058),
                s * (0.106 * power + 0.146 * recover),
            )
            pose(
                "Wrist" + suffix,
                0.117 * power - 0.103 * recover,
                s * (0.113 + 0.875 * recover - 0.079 * power),
                s * (0.205 * power - 0.83 * recover - 0.078 * cos(phase)),
            )
            pose(
                "Primaries" + suffix,
                0.097 * sin(phase - 0.58),
                s * (0.109 * recover),
                s * (0.16 * sin(phase - 0.52) - 0.122 * recover),
            )

    m.motion.append(flap)


def bat_wings(m, tip, wrist, root, amplitude):
    m.clip = "Fly"
    for s, suffix in [(-1, "R"), (1, "L")]:
        m.bone("Wing" + suffix, (0, s * root, 0), (0.09 * tip, s * wrist, 0))
        m.bone("Wrist" + suffix, (0.09 * tip, s * wrist, 0), (0, s * tip, 0), "Wing" + suffix)

    def flap(t, pose):
        for s, suffix in [(-1, "R"), (1, "L")]:
            pose("Wing" + suffix, roll=s * (0.052 + amplitude * sin(t)), yaw=s * 0.106 * cos(t))
            pose("Wrist" + suffix, roll=s * (0.316 * sin(t - 0.853) - 0.084), yaw=s * (0.1 + 0.155 * cos(t)))
        pose("Body", pitch=0.044 * cos(t))

    m.motion.append(flap)


def feather(m, a, b, width, col, bone, bar=0, cap=None):
    """Thin curved quill with darker tip, pale vane edge and optional barring."""

    def tint(p, t, u, v):
        c = mix(col, BLACK, 0.22 * u + 0.09 * (1 - v))
        if bar:
            c = mix(c, BLACK, 0.51 * ramp(cos(pi * (t * bar * 2 + 0.21 * u * u)), -0.17, 0.756))
        if cap:
            c = mix(c, cap, ramp(t, 0.72, 0.849))
        return mix(c, WHITE, ramp(abs(u), 0.928, 1) * 0.18)

    rows = []
    for t, w in [(0, 0.317), (0.31, 0.82), (0.69, 1), (0.94, 0.73), (1, 0.174)]:
        x, y, z = [i + (j - i) * t for i, j in zip(a, b)]
        rows.append((x, y, z + width * sin(pi * t) * 0.34, w * width, (w + 0.5) * width * 0.094))
    dx, dy = b[0] - a[0], b[1] - a[1]
    across = (0, 1, 0) if abs(b[2] - a[2]) > abs(dx) + abs(dy) else (-dy, dx, 0)
    m.tube(rows, tint, bone, 6, 3 if bar else 2, 0.059, axis=across, finish="pinion")


def coverts(m, side, bone, back, rim, *, spotted=False, king=False):
    """Two staggered rows of short feathers overlying the folded flight feathers."""
    for row in range(2):
        for i in range(8 - row):
            u = (i + row * 0.5) / 7
            scale = 0.91 if m.name in ("lesser-spotted-woodpecker", "stonechat") else 0.96
            t = sin(pi * u)
            base = mix(back, 0x211F21, 0.1 + 0.19 * (1 - u) + m.random.uniform(-0.11, 0.1))
            if king:
                start = (0.011 - row * 0.009, side * 0.016, 0.013 - 0.023 * u)
                mid = (-0.004 - 0.011 * row, side * (0.023 + 0.004 * t), 0.022 - 0.032 * u - 0.004 * row)
                tip = (-0.018 - 0.016 * row, side * (0.021 + 0.006 * t), 0.017 - 0.034 * u - 0.006 * row)
            else:
                start = (-0.009 + 0.016 * u, side * 0.017, 0.028 - 0.014 * row)
                mid = (-0.024 + 0.03 * u, side * scale * (0.024 + 0.008 * t), 0.014 - 0.016 * row)
                tip = (
                    -0.032 + 0.034 * u,
                    side * scale * (0.024 + 0.009 * t),
                    0.004 - 0.012 * u - 0.017 * row + m.random.uniform(-0.002, 0.002),
                )

            def pattern(p, a, lat, v, base=base, i=i, row=row):
                tint = mix(base, rim, 0.3 * ramp(abs(v), 0.61, 0.97) + 0.32 * ramp(a, 0.76, 0.98))
                if spotted and (row == 1 or i < 4):
                    tint = mix(tint, rim, ramp(a, 0.59, 0.79) * ramp(abs(v), 0.913, 0.53))
                return tint

            m.tube(
                [
                    (*start, 0.0018, 0.0021),
                    (*mid, 0.00192, 0.0054),
                    (*tip, 0.0012, 0.0038),
                    (tip[0] - 0.0023, tip[1], tip[2] - 0.003, 0.00023, 0.00054),
                ],
                pattern,
                bone,
                8,
                2,
                0.095,
                finish="folded",
            )


def flier(kind):
    span, unit, back, breast, head, quill = FLIERS[kind]
    tip = span / unit
    buzz, falcon, kestrel = kind == "buzzard", kind == "peregrine", kind == "kestrel"
    lark, jar = kind == "skylark", kind == "nightjar"
    m = Model(kind)
    m.bone("Body", (-0.75, 0, 0), (0.52, 0, 0), None)
    m.bone("Head", (0.53, 0, 0.06), (1.36, 0, 0.1))
    m.bone("Tail", (-0.52, 0, 0), (-1.83, 0, 0))

    def plumage(p, t, u, v):
        x, y, z = p
        c = mix(breast, back, ramp(v, -0.37, 0.31))
        c = mix(c, head, ramp(t, 0.59, 0.78) * ramp(v, -0.61, -0.12))
        if jar:
            c = mix(c, quill, 0.42 + 0.3 * sin(36 * x + 17 * z))
        if v < -0.31 and x < 0.55:
            stripe = sin(48 * x + 3 * sin(9 * y)) if falcon else sin(52 * y + 4 * sin(14 * x))
            c = mix(c, quill, ramp(stripe, 0.32, 0.88) * 0.64)
        if falcon:
            c = mix(c, WHITE, ramp(t, 0.54, 0.73) * ramp(v, 0.22, -0.28))
            c = mix(c, head, ramp(abs(x - 0.864 - 0.21 * z), 0.128, 0.054))
        return c

    m.profile(
        [
            (-1.05, 0.041, -1.05, -0.067, 0.106),
            (-0.78, 0.197, -0.74, -0.182, 0.232),
            (-0.414, 0.332, -0.39, -0.321, 0.346),
            (-0.035, 0.407, 0.006, -0.423, 0.411),
            (0.317, 0.382, 0.378, -0.443, 0.374),
            (0.58, 0.368, 0.638, -0.366, 0.318),
            (0.754, 0.505, 0.814, -0.233, 0.302),
            (0.958, 0.524, 0.981, -0.168, 0.339 if jar else 0.295),
            (1.128, 0.417, 1.127, -0.088, 0.237),
            (1.23, 0.264, 1.23, 0.021, 0.113),
        ],
        plumage,
        lambda p, t, u, v: skin("Body", "Head", ramp(t, 0.48, 0.75)),
        32,
        5,
        0.106,
    )
    m.eye(
        1.055,
        0.292 if jar else 0.265,
        0.236,
        0.086 if jar else 0.061,
        0x503822 if jar or lark else GOLD,
        pupil=0.87 if not buzz else 0.63,
    )
    if jar or lark:
        m.tube(
            [
                (1.133, 0, 0.117, 0.148, 0.102),
                (1.285, 0, 0.116, 0.086, 0.057),
                (1.329 if jar else 1.53, 0, 0.071, 0.009, 0.005),
            ],
            BLACK if jar else 0xA17D54,
            "Head",
        )
        if lark:
            for i in range(-2, 3):
                m.tube(
                    [(0.91, i * 0.041, 0.44, 0.061), (0.736, i * 0.045, 0.582 - 0.04 * abs(i), 0.006)],
                    back,
                    "Head",
                    6,
                )
        for s in (-1, 1):
            m.tube(
                [
                    (0.65, s * 0.199, 0.232, 0.021),
                    (0.899, s * 0.291, 0.326, 0.032),
                    (1.177, s * 0.173, 0.306, 0.009),
                ],
                breast,
                "Head",
            )
    else:
        m.tube(
            [
                (1.12, 0, 0.156, 0.121),
                (1.238, 0, 0.163, 0.126),
                (1.343, 0, 0.122, 0.079),
                (1.383, 0, 0.052, 0.044),
                (1.367, 0, -0.038, 0.006),
            ],
            lambda p, t, u, v: mix(GOLD, BLACK, ramp(t, 0.2, 0.44)),
            "Head",
            12,
        )
        for s in (-1, 1):
            m.tube(
                [
                    (0.923, s * 0.269, 0.302, 0.017),
                    (1.047, s * 0.272, 0.315, 0.036),
                    (1.186, s * 0.165, 0.274, 0.021),
                ],
                head,
                "Head",
            )
            m.oval((1.236, s * 0.116, 0.196), (0.022, 0.012, 0.014), BLACK, "Head")
    # The fan has individually tapered tips and a dark subterminal band.
    tail = 2.316 if kestrel else 1.995 if jar else 1.736
    spread = 0.851 if kestrel else 0.668 if buzz else 0.431
    for i in range(-5, 6):
        w = i / 5
        feather(
            m,
            (-0.58, w * 0.097, -0.071),
            (-tail + 0.21 * w * w, w * spread, 0.035 - 0.065 * w * w),
            spread * 0.159,
            head if kestrel else back,
            "Tail",
            0 if kestrel else 4,
            WHITE if jar and abs(i) > 3 else quill,
        )
    # Wing coverts over a fan of long primaries and rounded secondaries.
    bird_wings(m, tip, unit)
    for s, suffix in [(-1, "R"), (1, "L")]:

        def binding(p, t, u, v, suffix=suffix):
            span = abs(p[1]) / tip
            if span < 0.115:
                return skin("Body", "Wing" + suffix, ramp(span, 0.02, 0.115))
            if span < 0.377:
                return skin("Wing" + suffix, "Elbow" + suffix, ramp(span, 0.143, 0.377))
            if span < 0.615:
                return skin("Elbow" + suffix, "Wrist" + suffix, ramp(span, 0.379, 0.615))
            return skin("Wrist" + suffix, "Primaries" + suffix, ramp(span, 0.62, 0.827))

        def top(p, t, u, v):
            x, y, _ = p
            c = mix(breast, back, ramp(v, -0.32, 0.34))
            if t > 0.625:
                c = mix(c, quill, ramp(t, 0.61, 0.92))
            if jar or kestrel or lark:
                c = mix(c, quill, 0.72 * ramp(sin(23 * y + 3 * x) * cos(24 * x), 0.41, 0.93))
            if v < 0:
                band = cos(17 * x + 1.67 * sin(y * 5))
                c = mix(c, quill, 0.32 * ramp(band, -0.44, 0.438))
                if buzz:
                    c = mix(c, head, ramp(abs(y) - 0.54 * tip, 0, 0.24) * ramp(abs(y) - 0.54 * tip, 0.69, 0.32))
            return c

        outline = [
            (0, 0.47, -0.515),
            (0.147, 0.558, -0.52),
            (0.334, 0.694, -0.528),
            (0.47, 0.721, -0.452),
            (0.653, 0.575, -0.526),
            (0.813, 0.286 if buzz else 0.063, -0.493),
            (0.886 if buzz else 0.973, -0.012 if buzz else -0.456, -0.329 if buzz else -0.581),
        ]

        def surface(row, u, v, s=s):
            f, lead, end = row
            return (
                (lead + end + (lead - end) * u) / 2,
                s * f * tip,
                0.066 + 0.103 * sin(pi * f) + (0.128 - 0.11 * f) * v,
            )

        m.rings(list(spline(outline, 5)), 26, surface, top, binding, 0.086, "mantle")
        # The tips overlap the first primary. Move both sides of the
        # transition with the same skin weights across the carpal joint.
        for i in range(14):
            t = i / 13
            y = tip * (0.083 + 0.564 * t)
            phase = sin(pi * t)
            feather(
                m,
                (0.238, s * (0.133 + 0.82 * y), 0.142),
                (-0.853 - 0.149 * phase - 0.121 * t, s * y, 0.044 - 0.101 * t),
                tip * 0.035,
                mix(back, quill, 0.49 if falcon else 0.16),
                binding,
                5 if falcon else 4,
                quill,
            )
        for i in range(10):
            t = i / 9
            if buzz:
                x = 0.426 - 1.506 * t
                f = 1 - 0.39 * t * t - 0.041 * max(0, 1 - 5 * t)
            elif lark:
                x = -0.248 - 0.734 * t
                f = 1 - 0.374 * t**1.4
            else:
                x = -0.57 - 0.419 * t
                f = 1 - 0.374 * t**0.94
            feather(
                m,
                (0.464 - 0.421 * t, s * 0.476 * tip, 0.134),
                (x, s * f * tip, 0.128 - 0.182 * t),
                0.124 if buzz else 0.139,
                mix(quill, back, 0.68 if jar or lark else 0.23),
                binding,
                4,
                WHITE if jar and 2 <= i <= 5 else quill,
            )
        # Layered greater and median coverts above the elbow.
        for row in (0, 1):
            for i in range(13):
                t = (i + row * 0.52) / 13
                f = 0.099 + 0.533 * t
                z = 0.147 + 0.057 * sin(pi * f)
                c = mix(back, quill, 0.13 + 0.24 * m.random.random())
                if jar or lark or kestrel:
                    c = mix(c, breast, m.random.uniform(0.01, 0.236))
                lead = 0.247 + 0.135 * sin(pi * t)
                # Settle the trailing edges onto the camber of the wing,
                # lowering the outer feathers towards the primary shafts.
                end = -0.667 + 0.31 * row + 0.11 * t + m.random.uniform(-0.034, 0.034)
                height = (0.117 - 0.086 * t if row == 0 else 0.173 - 0.041 * t) + 0.018 * sin(pi * t)
                feather(
                    m,
                    (lead, s * f * tip, z),
                    (end, s * (f + 0.035 + 0.057 * t) * tip, height),
                    0.113,
                    c,
                    binding,
                    1 if jar else 0,
                    mix(c, breast, 0.49 if jar or lark else 0.115),
                )

    return m.scale(unit)


def bat(kind):
    long = kind == "long-eared-bat"
    m = Model(kind)
    m.bone("Body", (-0.8, 0, 0), (0.55, 0, 0), None)
    m.bone("Head", (0.36, 0, 0), (1.013, 0, 0.188))
    m.bone("Tail", (-0.377, 0, 0), (-1.628, 0, 0))
    back = 0x725742 if long else 0x5E4E40
    m.profile(
        [
            (-1, 0.053, -1, -0.037, 0.091),
            (-0.51, 0.347, -0.53, -0.351, 0.313),
            (0.087, 0.411, 0.159, -0.411, 0.392),
            (0.49, 0.328, 0.48, -0.258, 0.308),
            (0.721, 0.445, 0.736, -0.19, 0.314),
            (0.98, 0.286, 0.991, -0.129, 0.216),
            (1.125, 0.135, 1.127, -0.058, 0.114),
        ],
        lambda p, t, u, v: mix(0xBEA88A, back, ramp(v, -0.642, 0.17)),
        lambda p, t, u, v: skin("Body", "Head", ramp(t, 0.54, 0.761)),
    )
    m.eye(0.902, 0.253, 0.194, 0.054, 0x4B3121)
    m.oval((1.1, 0, 0.105), (0.109, 0.13, 0.071), 0x39231E, "Head")
    span = 3.65
    bat_wings(m, span, 1.72, 0.197, 0.897)
    for s, suffix in [(-1, "R"), (1, "L")]:

        def binding(p, t, u, v, suffix=suffix):
            return skin("Wing" + suffix, "Wrist" + suffix, ramp(abs(p[1]), 1.381, 2.1))

        ear = m.bone(
            "Ear" + suffix, (0.674, s * 0.154, 0.31), (0.49, s * 0.465, 1.561 if long else 0.734), "Head"
        )
        m.tube(
            [
                (0.678, s * 0.154, 0.296, 0.14, 0.083),
                (0.59, s * 0.287, 0.56, 0.206, 0.078),
                (0.459, s * 0.465, 1.26 if long else 0.79, 0.204 if long else 0.09, 0.061),
                (0.437, s * 0.523, 1.59 if long else 0.876, 0.016, 0.013),
            ],
            lambda p, t, u, v: mix(0x3E2A25, 0xAD7863, ramp(v, 0.21, 0.9)),
            ear,
            16,
            3,
            axis=(0, -1, 0),
        )
        # Interior ear folds, tragus, and the rim of the pinna.
        reach = 1.48 if long else 0.808
        m.tube(
            [
                (0.714, s * 0.195, 0.319, 0.021),
                (0.726, s * 0.262, 0.54, 0.028),
                (0.57, s * 0.433, reach * 0.82, 0.023),
                (0.49, s * 0.489, reach, 0.002),
            ],
            0xA97D69,
            ear,
            7,
            3,
        )
        m.tube(
            [
                (0.758, s * 0.195, 0.31, 0.043),
                (0.758, s * 0.279, 0.465, 0.038),
                (0.723, s * 0.283, 0.817 if long else 0.593, 0.006),
            ],
            0x946959,
            ear,
            9,
            3,
        )
        m.oval((1.184, s * 0.062, 0.119), (0.019, 0.032, 0.026), 0x241413, "Head", 8)
        # The membrane stretches from the wrist to a scalloped trailing edge.
        wrist = (1.09, s * 1.72, 0.312)
        edge = [
            (0.07, 0.945),
            (0.271, 0.131),
            (-0.716, 0.121),
            (-1.394, 0.488),
            (-1.005, 1.87),
            (-0.526, 2.77),
            (0.416, span),
            (1.03, 1.731),
        ]
        for i, (start, end) in enumerate(pairwise(edge)):

            def panel(t, u, v, start=start, end=end, wrist=wrist, s=s, i=i):
                (ax, ay), (bx, by) = start, end
                f = 0.5 + 0.5 * u
                x = ax + (bx - ax) * f + (0.213 if 2 <= i <= 5 else 0) * sin(pi * f)
                y = s * (ay + (by - ay) * f)
                return (
                    wrist[0] + (x - wrist[0]) * t,
                    wrist[1] + (y - wrist[1]) * t,
                    wrist[2] * (1 - t)
                    + (0.068 * sin(pi * t) + 0.009 * v + 0.011 * sin(22 * f + 1.6 * t)) * sin(pi * f)
                    + 0.008 * v,
                )

            m.rings(
                [0.007, 0.089, 0.161, 0.234, 0.337, 0.457, 0.577, 0.681, 0.764, 0.838, 0.914, 1],
                26,
                panel,
                lambda p, t, u, v: mix(
                    0x402D2A, 0x966B55, (0.58 + 0.22 * v) * ramp(abs(u), 1, 0.756) + 0.091 * sin(17 * u + 3 * t)
                ),
                binding,
                0.076,
                "membrane",
            )
            if i >= 2:
                for seam in (0.33, 0.749):
                    path = [
                        panel(t, 2 * (seam + 0.024 * sin(t * 9)) - 1, 0.998)
                        for t in (0.26, 0.474, 0.63, 0.81, 0.94)
                    ]
                    m.tube([(*p, 0.009 - 0.00165 * j) for j, p in enumerate(path)], 0x56352E, binding, 5)
            m.tube([(*wrist, 0.051 if i < 3 else 0.028), (end[0], s * end[1], 0, 0.009)], 0x422C28, binding, 7)
        m.tube(
            [
                (0.28, s * 0.148, 0, 0.107),
                (0.071, s * 0.945, 0.015, 0.061),
                (*wrist, 0.049),
                (1.239, s * 1.791, 0.412, 0.012),
            ],
            back,
            binding,
            9,
        )
        m.tube([(-0.64, s * 0.196, 0, 0.086), (-1.37, s * 0.48, 0, 0.023)], back, "Tail", 7)
        m.rings(
            [0, 0.31, 0.59, 0.83, 1],
            10,
            lambda t, u, v, s=s: (
                -0.625 - t * (0.969 - 0.235 * abs(u)),
                s * (0.017 + 0.469 * t) * (0.5 + 0.5 * u),
                0.023 * v,
            ),
            0x594237,
            "Tail",
        )

    def ears(t, pose):
        pose("EarL", 0.12 * sin(t))
        pose("EarR", 0.12 * sin(t + 0.87))
        pose("Tail", 0.22 * cos(t))
        pose("Head", -0.046 * cos(t))

    m.motion.append(ears)
    return m.scale(0.039 if long else 0.034)
