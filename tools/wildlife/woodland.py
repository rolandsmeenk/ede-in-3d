"""Anatomy and bound cycles for the red squirrel, pine marten and brown hare."""

from math import atan2, cos, hypot, sin, tanh, tau

from gait import angle
from skin import Model, mix, ramp, skin

# In metres, back and underside followed from the rump to the nose.
SQUIRREL = [
    (-0.109, 0.098, -0.106, 0.061, 0.019),
    (-0.088, 0.118, -0.085, 0.051, 0.035),
    (-0.056, 0.142, -0.052, 0.049, 0.044),
    (-0.022, 0.135, -0.018, 0.04, 0.039),
    (0.011, 0.128, 0.018, 0.046, 0.036),
    (0.038, 0.121, 0.046, 0.055, 0.034),
    (0.057, 0.136, 0.064, 0.076, 0.031),
    (0.08, 0.145, 0.088, 0.08, 0.032),
    (0.098, 0.134, 0.103, 0.086, 0.029),
    (0.119, 0.12, 0.12, 0.091, 0.019),
    (0.13, 0.109, 0.13, 0.096, 0.012),
]
HARE = [
    (-0.276, 0.19, -0.275, 0.153, 0.032),
    (-0.243, 0.26, -0.228, 0.114, 0.078),
    (-0.177, 0.299, -0.152, 0.089, 0.108),
    (-0.082, 0.302, -0.063, 0.079, 0.102),
    (0.018, 0.276, 0.052, 0.084, 0.085),
    (0.108, 0.262, 0.139, 0.109, 0.081),
    (0.157, 0.306, 0.19, 0.177, 0.067),
    (0.211, 0.332, 0.238, 0.197, 0.07),
    (0.254, 0.317, 0.263, 0.2, 0.061),
    (0.302, 0.278, 0.301, 0.193, 0.044),
    (0.321, 0.25, 0.322, 0.212, 0.027),
]
MARTEN = [
    (-0.244, 0.16, -0.237, 0.121, 0.022),
    (-0.195, 0.214, -0.18, 0.094, 0.069),
    (-0.104, 0.219, -0.105, 0.078, 0.073),
    (-0.024, 0.213, -0.014, 0.078, 0.062),
    (0.055, 0.215, 0.062, 0.074, 0.061),
    (0.118, 0.218, 0.139, 0.077, 0.064),
    (0.166, 0.238, 0.187, 0.116, 0.056),
    (0.214, 0.262, 0.229, 0.148, 0.055),
    (0.257, 0.247, 0.26, 0.159, 0.048),
    (0.299, 0.208, 0.299, 0.164, 0.028),
    (0.326, 0.198, 0.324, 0.176, 0.013),
]


def runner(kind):
    hare, squirrel = kind == "brown-hare", kind == "red-squirrel"
    m = Model(kind)
    if hare:
        rows, hip, front, h, spread, r = HARE, -0.176, 0.111, 0.211, 0.066, 0.013
        base, back, bib = 0xA97C4E, 0x563F2B, 0xF5EAD0
        eye, m.clip = (0.245, 0.065, 0.272), "Sprint"
    elif squirrel:
        rows, hip, front, h, spread, r = SQUIRREL, -0.069, 0.037, 0.091, 0.026, 0.0063
        base, back, bib = 0xAC5426, 0x733F26, 0xFFF0D1
        eye, m.clip = (0.1, 0.029, 0.116), "ClimbAndLeap"
    else:
        rows, hip, front, h, spread, r = MARTEN, -0.166, 0.109, 0.149, 0.046, 0.008
        base, back, bib = 0x6B4C39, 0x493727, 0xEEBF74
        eye, m.clip = (0.258, 0.045, 0.211), "CanopyBound"
    m.furry = True
    m.frames = 48
    m.bone("Body", (hip, 0, h), (front, 0, h), None)
    m.bone("Spine", (hip * 0.32, 0, h), (front, 0, h))
    skull = (rows[6][0], 0, eye[2] - 0.9 * r)
    m.bone("Head", skull, (rows[-1][0], 0, rows[-1][1]), "Spine")

    def jacket(p, t, u, v):
        c = mix(base, back, ramp(v, 0.08, 0.97) * 0.86)
        light = ramp(v, -0.25, -0.68)
        if not (hare or squirrel):
            light *= ramp(t, 0.36, 0.53) * ramp(t, 0.83, 0.68)
        if hare:
            light += 0.298 * ramp(t, 0.711, 0.84) * ramp(abs(v - 0.53), 0.245, 0.04)
            c = mix(c, 0x211E19, 0.37 * ramp(v, 0.61, 0.985))
        orbit = (((p[0] - eye[0]) / r) ** 2 + ((p[2] - eye[2]) / r) ** 2) ** 0.5
        c = mix(c, 0xE2CCAA, 0.68 * ramp(orbit, 2.54, 1.4))
        c = mix(c, 0x261B12, 0.74 * ramp(orbit, 1.63, 0.88))
        return mix(c, bib, light)

    def binding(p, t, u, v):
        if t < 0.52:
            return skin("Body", "Spine", ramp(t, 0.2, 0.51))
        return skin("Spine", "Head", ramp(t, 0.52, 0.73))

    m.part = "Muscle"
    m.profile(rows, jacket, binding, 44, 6, 0.145 if hare else 0.077)
    m.part = "Skin"
    m.eye(*eye, r, 0xCE883F if hare else 0x552B15, pupil=0.616 if hare else 0.863)
    nose = rows[-1]
    m.oval(
        (nose[0], 0, nose[1] - 0.65 * r),
        (0.77 * r, 1.4 * r, 0.731 * r),
        0x3A2722 if hare else 0x211B19,
        "Head",
        14,
    )
    mz = nose[1] - r * (1.97 if hare else 1.49)
    m.trace(
        [
            (nose[0] - 4 * r, mz - 0.15 * r, 0.034 * r),
            (nose[0] - 1.62 * r, mz - 0.07 * r, 0.127 * r),
            (nose[0] - 0.23 * r, mz + 0.15 * r, 0.073 * r),
        ],
        0x361F18,
    )
    limbs = []
    for s, suffix in [(-1, "R"), (1, "L")]:
        # Paired ears pivot independently. The hare has elongated black tips,
        # the squirrel carries a tuft and the marten has rounded pale rims.
        earBase = (eye[0] - 3.2 * r, s * eye[1] * 0.62, eye[2] + 2.1 * r)
        length = 0.171 if hare else 0.044 if squirrel else 0.053
        if not (hare or squirrel):
            earBase = (0.205, s * 0.033, 0.234)

        def earPoint(t, s=s, earBase=earBase, length=length):
            return (
                earBase[0] - length * t * (0.35 if hare else 0.29),
                earBase[1] + s * length * t * (0.195 if hare else 0.42),
                earBase[2] + length * t,
            )

        ear = m.bone("Ear" + suffix, earBase, earPoint(1), "Head")

        def inside(p, t, u, v):
            coat = mix(base, 0x231B1C, ramp(t, 0.64, 0.9)) if hare else base
            if not (hare or squirrel):
                coat = mix(0xE2B891, 0x532D24, ramp(abs(v), 0.32, 0.835))
            return mix(coat, 0xAC7767, ramp(v, 0.436, 0.81) * ramp(t, 0.832, 0.526))

        widths = (
            (0.93, 1.72, 1.97, 1.25, 0.245)
            if hare
            else (1.22, 1.83, 1.25, 0.573, 0.04)
            if squirrel
            else (2.14, 3.04, 3.23, 2.48, 0.63)
        )
        m.tube(
            [(*earPoint(t), w * r * 1.14, w * r * 0.508) for w, t in zip(widths, (0, 0.27, 0.561, 0.831, 1))],
            inside,
            ear,
            16,
            3,
            axis=(0.56 * s, -1, 0),
        )
        if squirrel:
            for i in range(-6, 7):
                x, y, z = earPoint(0.715)
                m.tube(
                    [
                        (x, y + i * 0.00087, z, 0.00105),
                        (
                            x - m.random.uniform(0.01, 0.017),
                            y + i * 0.0014,
                            z + m.random.uniform(0.024, 0.033) - 0.0015 * abs(i),
                            0.00008,
                        ),
                    ],
                    back,
                    ear,
                    5,
                )
        for i in range(3):
            m.tube(
                [
                    (nose[0] - r * 1.1, s * r * 1.524, nose[1] - (i + 0.1) * r * 0.49, r * 0.068),
                    (nose[0] - (i - 1) * r * 1.328, s * r * 5.25, nose[1] - (i - 1) * r * 0.826, r * 0.011),
                ],
                0xAC9071,
                "Head",
                5,
            )

        for rear in (True, False):
            tag = ("Back" if rear else "Front") + suffix
            x = hip if rear else front
            y = s * spread
            joint = (x, y, h)
            knee = (x + (0.247 if rear else -0.168) * h, y, h * (0.519 if rear else 0.546))
            heel = (x + (-0.216 if rear else 0.053) * h, y, h * 0.137)
            toe = (heel[0] + h * (0.54 if rear and hare else 0.297 if rear else 0.256), y, h * 0.047)
            upper = m.bone("Thigh" + tag, joint, knee, "Body" if rear else "Spine")
            lower = m.bone("Shin" + tag, knee, heel, upper)
            foot = m.bone("Paw" + tag, heel, toe, lower)
            m.part = "Muscle"
            m.tube(
                [
                    (x, 0.69 * y, h * 1.24, h * 0.092, h * 0.107),
                    (*joint, h * (0.235 if rear else 0.144), h * (0.36 if rear else 0.187)),
                    (
                        x + 0.14 * h if rear else x - 0.09 * h,
                        y,
                        h * 0.742,
                        h * (0.232 if rear else 0.14),
                        h * (0.335 if rear else 0.16),
                    ),
                    (*knee, h * (0.143 if rear else 0.113), h * 0.145),
                    (knee[0], y, h * 0.424, h * 0.069, h * 0.078),
                ],
                lambda p, t, u, v: mix(base, back, 0.56 * ramp(p[2] / h, 0.74, 1.35)),
                lambda p, t, u, v, upper=upper, rear=rear: skin(
                    "Body" if rear else "Spine", upper, ramp(t, 0.019, 0.51)
                ),
                14,
                4,
            )
            m.tube(
                [(*knee, h * 0.127), ((heel[0] + knee[0]) * 0.5, y, h * 0.333, h * 0.089), (*heel, h * 0.078)],
                lambda p, t, u, v: mix(base, back, 0.29 * t),
                lambda p, t, u, v, upper=upper, lower=lower, foot=foot: (
                    skin(upper, lower, ramp(t, 0, 0.39)) if t < 0.5 else skin(lower, foot, ramp(t, 0.84, 1))
                ),
                12,
                4,
            )
            m.part = "Skin"
            pad = mix(base, 0xD4B897, 0.31) if hare else mix(base, back, 0.78)
            m.tube(
                [
                    (heel[0] - h * 0.037, y, heel[2] + h * 0.044, h * 0.051),
                    (*heel, h * 0.072, h * 0.074),
                    ((heel[0] + toe[0]) * 0.5, y, h * 0.081, h * 0.063, h * 0.055),
                    (toe[0] - h * 0.058, y, h * 0.051, h * 0.085, h * 0.046),
                    (*toe, h * 0.061, h * 0.037),
                ],
                lambda p, t, u, v, pad=pad: mix(base, pad, ramp(t, 0.16, 0.87)),
                foot,
                10,
                3,
            )
            for i in (-1.5, -0.5, 0.5, 1.5) if hare or (squirrel and not rear) else (-2, -1, 0, 1, 2):
                reach = toe[0] + h * (0.088 - 0.009 * i * i)
                spread = i * h * (0.043 if hare else 0.048)
                m.tube(
                    [
                        (toe[0] - h * 0.081, y + spread * 0.63, h * 0.057, h * 0.021),
                        (toe[0] + h * 0.016, y + spread, h * 0.033, h * 0.026, h * 0.032),
                        (reach, y + spread * 1.19, h * 0.024, h * 0.017),
                        (reach + h * 0.028, y + spread * 1.21, h * 0.004, h * 0.003),
                    ],
                    lambda p, t, u, v, pad=pad: mix(pad, 0x322722, ramp(t, 0.56, 0.841)),
                    foot,
                    7,
                )
            limbs.append((rear, s, upper, lower, foot, joint, knee, heel, toe))

    m.fuse()
    if hare:
        path = [(-0.236, 0, 0.187, 0.029), (-0.284, 0, 0.166, 0.035), (-0.322, 0, 0.156, 0.003)]
    elif squirrel:
        path = [
            (-0.083, 0, 0.092, 0.014),
            (-0.133, 0, 0.114, 0.024),
            (-0.165, 0, 0.176, 0.035),
            (-0.151, 0, 0.234, 0.04),
            (-0.106, 0, 0.264, 0.032),
            (-0.052, 0, 0.263, 0.004),
        ]
    else:
        path = [
            (-0.196, 0, 0.155, 0.029),
            (-0.277, 0, 0.137, 0.037),
            (-0.367, 0, 0.109, 0.042),
            (-0.433, 0, 0.084, 0.032),
            (-0.491, 0, 0.101, 0.006),
        ]
    mid = len(path) // 2
    m.bone("Tail", path[0][:3], path[mid][:3])
    m.bone("Brush", path[mid][:3], path[-1][:3], "Tail")

    def brush(p, t, u, v):
        c = mix(back, bib if hare else base, ramp(v, 0.45, -0.515))
        if squirrel:
            c = mix(c, 0xE2AE72, 0.46 * abs(u) ** 3 + 0.25 * ramp(t, 0.72, 0.95))
        return c

    m.tube(
        path,
        brush,
        lambda p, t, u, v: skin("Tail", "Brush", ramp(t, 0.285, 0.732)),
        24,
        6,
        0.164,
        finish="brush",
    )

    def bound(t, pose):
        # Land on the forefeet, gather the hind legs, push off and extend.
        # All vertical movement is baked into the body, once per bound.
        air = ramp(cos(t - 0.55), -0.087, 1)
        gather = ramp(cos(t - 4.12), -0.13, 1)
        pitch = -0.093 * cos(t) - 0.048 * gather
        spine = 0.091 * gather - 0.011 * air
        rise = h * (-0.045 - 0.087 * gather + (0.43 if hare else 0.19) * air)
        pose("Body", pitch, dz=rise)
        pose("Spine", spine)
        pose("Head", -0.74 * (pitch + spine), 0.032 * cos(t))
        for rear, s, upper, lower, foot, joint, knee, heel, toe in limbs:
            phase = t - tau * (0.746 if rear else 0.477) + (0.089 if hare else 0.269) * s
            parent = pitch if rear else pitch + spine
            # The forelegs ride on the rotating spine, the hind legs on the pelvis.
            joint_x, joint_z = hip, h + rise
            if not rear:
                chest = hip * 0.32
                joint_x += (chest - hip) * cos(pitch) + (front - chest) * cos(parent)
                joint_z -= (chest - hip) * sin(pitch) + (front - chest) * sin(parent)
            reach = (0.493 if hare else 0.401) * h
            sweep = -reach * tanh((2.83 if hare else 1.85) * sin(phase))
            # Extend the hock and trail the long hind foot behind the hip
            # in flight, then bring it underneath for the next push.
            flex = max(0, sin(phase)) ** 2 * (0.46 if rear else 0.59)
            if rear:
                flex += (1.69 if hare else 1.26) * air
                sweep -= 0.238 * h * air
            else:
                sweep += 0.249 * h * air
            lift = h * (0.136 * ramp(1 - cos(phase), 0.089, 1.21) + 0.178 * air)
            lift = max(lift, sin(flex) * (toe[0] - heel[0] + 0.12 * h))
            dx = heel[0] + sweep - joint_x
            down = joint_z - heel[2] - lift
            a, b = hypot(knee[0] - joint[0], h - knee[2]), hypot(heel[0] - knee[0], knee[2] - heel[2])
            d, line = hypot(dx, down), atan2(dx, down)
            bend = 1 if rear else -1
            thigh = (
                atan2(knee[0] - joint[0], h - knee[2])
                - line
                - bend * angle((a * a + d * d - b * b) / (2 * a * d))
            )
            shin = (
                atan2(heel[0] - knee[0], knee[2] - heel[2])
                - line
                + bend * angle((b * b + d * d - a * a) / (2 * b * d))
            )
            pose(upper, thigh - parent)
            pose(lower, shin - thigh)
            pose(foot, flex - shin)
        pose("EarL", (-0.67 if hare else -0.08) + 0.195 * sin(t))
        pose("EarR", (-0.56 if hare else -0.03) + 0.192 * sin(t + 0.7))
        pose("Tail", 0.168 * sin(t + 0.74), 0.162 * sin(t))
        pose("Brush", 0.204 * cos(t), 0.179 * sin(t - 0.788))

    m.motion.append(bound)
    return m
