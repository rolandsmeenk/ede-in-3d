"""Ground and low-flight encounters on the heath."""

from math import cos, sin

from skin import Model, mix, ramp, skin, spline


def lizard():
    m = Model("sand-lizard")
    m.clip = "Scurry"
    m.bone("Body", (-0.036, 0, 0.019), (0.028, 0, 0.019), None)
    m.bone("Head", (0.029, 0, 0.02), (0.072, 0, 0.026))
    m.bone("Tail", (-0.029, 0, 0.019), (-0.081, 0, 0.014))
    m.bone("Middle", (-0.081, 0, 0.014), (-0.136, 0, 0.008), "Tail")
    m.bone("Tip", (-0.136, 0, 0.008), (-0.183, 0, 0.003), "Middle")

    def weights(p, t, u, v):
        x = p[0]
        if x > 0:
            return skin("Body", "Head", ramp(x, 0.024, 0.044))
        if x > -0.055:
            return skin("Body", "Tail", ramp(x, -0.022, -0.042))
        if x > -0.108:
            return skin("Tail", "Middle", ramp(x, -0.062, -0.095))
        return skin("Middle", "Tip", ramp(x, -0.121, -0.151))

    def scales(p, t, u, v):
        x = p[0]
        green = mix(0xEFE0A5, 0x679439, ramp(v, -0.717, -0.453))
        stripe = mix(0xE2CC86, 0x775134, ramp(v, 0.579, 0.719))
        c = mix(green, stripe, ramp(v, 0.465, 0.556))
        if -0.066 < x < 0.034:
            c = mix(c, 0x382F1C, ramp(sin(446 * x + u) * cos(8 * v), 0.325, 0.79))
            # Ocelles follow the skin around the ribs, decreasing towards the tail.
            for i in range(10):
                dx = x - 0.027 + 0.009 * i
                dv = v - (0.236 + 0.109 * sin(5 * i + 2 * u))
                spot = ((dx + 0.0012 * dv) / (0.0031 + 0.0005 * cos(i))) ** 2 + (
                    dv / (0.218 + 0.048 * sin(i))
                ) ** 2
                c = mix(c, 0x302923, ramp(spot, 1.56, 0.74))
                c = mix(c, 0xEBE1B9, ramp(spot, 0.358, 0.094))
            c = mix(c, 0x443825, ramp(sin(1101 * x + u) * cos(v * 34), 0.6, 0.89) * 0.61)
        return mix(c, 0x8B6E43, ramp(x, -0.031, -0.108) + ramp(x, 0.037, 0.052) * 0.477)

    m.profile(
        [
            (-0.183, 0.004, -0.183, 0.002, 0.0005),
            (-0.145, 0.009, -0.145, 0.002, 0.003),
            (-0.107, 0.014, -0.107, 0.003, 0.006),
            (-0.083, 0.021, -0.083, 0.004, 0.008),
            (-0.052, 0.027, -0.052, 0.006, 0.011),
            (-0.028, 0.03, -0.028, 0.007, 0.015),
            (0.001, 0.032, 0.001, 0.006, 0.017),
            (0.024, 0.033, 0.024, 0.008, 0.015),
            (0.038, 0.032, 0.038, 0.014, 0.012),
            (0.048, 0.038, 0.048, 0.015, 0.016),
            (0.059, 0.037, 0.059, 0.016, 0.014),
            (0.074, 0.029, 0.074, 0.019, 0.008),
            (0.077, 0.025, 0.077, 0.021, 0.005),
        ],
        scales,
        weights,
        70,
        12,
        0.131,
    )
    m.eye(0.056, 0.013, 0.031, 0.0027, 0xCE9E3F)
    for s in (-1, 1):
        m.tube(
            [
                (0.047, s * 0.015, 0.022, 0.0004),
                (0.062, s * 0.013, 0.022, 0.0007),
                (0.077, s * 0.004, 0.022, 0.0002),
            ],
            0x503B1D,
            "Head",
            6,
        )
        m.oval((0.068, s * 0.0095, 0.03), (0.0011, 0.00052, 0.00061), 0x352A1C, "Head", 8)
        m.oval((0.043, s * 0.0135, 0.022), (0.0023, 0.0015, 0.0022), 0x564738, "Head", 10)
        for f in (-1, 1):
            root = (0.024 * f, s * 0.009, 0.019)
            knee = (0.037 * f, s * 0.027, 0.013)
            ankle = (0.019 * f, s * 0.034, 0.004)
            label = ("Front" if f > 0 else "Hind") + ("L" if s > 0 else "R")
            upper = m.bone(label, root, knee)
            lower = m.bone("Foot" + label, knee, ankle, upper)
            m.tube(
                [(*root, 0.006), (*knee, 0.0046), (*ankle, 0.0023)],
                lambda p, t, u, v: mix(0x567639, 0xBFAA75, 0.36 + 0.25 * sin(835 * p[0] + sin(15 * u))),
                lambda p, t, u, v, upper=upper, lower=lower: skin(upper, lower, ramp(t, 0.356, 0.644)),
                10,
                4,
            )
            for i in range(-2, 3):
                m.tube(
                    [
                        (*ankle, 0.0013),
                        (0.019 * f + 0.006 + 0.002 * i, s * (0.042 - 0.002 * i), 0.002, 0.00084),
                        (0.019 * f + 0.012 + 0.002 * i, s * (0.044 - 0.004 * i), 0.001, 0.00019),
                    ],
                    0x8D9752,
                    lower,
                    6,
                )

            def step(t, pose, upper=upper, lower=lower, s=s, f=f):
                pose(upper, 0.188 * f * max(0, f * s * cos(t)), 0.48 * f * sin(t))
                pose(lower, yaw=-0.246 * f * sin(t))

            m.motion.append(step)

    def scurry(t, pose):
        pose("Body", yaw=0.123 * sin(t))
        pose("Head", yaw=-0.236 * sin(t))
        pose("Tail", yaw=-0.34 * sin(t + 0.59))
        pose("Middle", yaw=0.36 * sin(t - 0.781))
        pose("Tip", yaw=0.311 * sin(t - 1.42))

    m.motion.append(scurry)
    return m


def newt():
    m = Model("alpine-newt")
    m.clip = "Swim"
    m.bone("Body", (-0.014, 0, 0), (0.017, 0, 0), None)
    m.bone("Head", (0.017, 0, 0), (0.033, 0, 0.001))
    m.bone("Tail", (-0.012, 0, 0), (-0.032, 0, 0))
    m.bone("Fin", (-0.032, 0, 0), (-0.048, 0, 0), "Tail")
    m.bone("Tip", (-0.048, 0, 0), (-0.069, 0, 0.001), "Fin")

    def weight(p, t, u, v):
        x = p[0]
        if x > 0:
            return skin("Body", "Head", ramp(x, 0.013, 0.024))
        if x > -0.023:
            return skin("Body", "Tail", ramp(x, -0.009, -0.017))
        if x > -0.04:
            return skin("Tail", "Fin", ramp(x, -0.027, -0.037))
        return skin("Fin", "Tip", ramp(x, -0.043, -0.055))

    def pattern(p, t, u, v):
        x = p[0]
        c = mix(0x243656, 0x5384AC, 0.44 + 0.369 * sin(482 * x + 9 * v) * cos(34 * v))
        speckle = sin(1679 * x + 1.3 * sin(32 * v)) * cos(23 * v + 0.446 * sin(154 * x))
        dots = mix(0xC6C9A6, 0x0B181F, ramp(speckle, 0.095, 0.486))
        c = mix(c, dots, ramp(abs(v + 0.062), 0.245, 0.121))
        c = mix(c, 0x1699BC, ramp(abs(v + 0.334), 0.163, 0.044))
        return mix(c, 0xF87A14, ramp(v, -0.439, -0.618) * ramp(x, -0.051, -0.017))

    m.profile(
        [
            (-0.071, 0.001, -0.071, 0.0001, 0.00023),
            (-0.057, 0.005, -0.057, -0.004, 0.00091),
            (-0.043, 0.007, -0.043, -0.006, 0.0016),
            (-0.028, 0.007, -0.028, -0.005, 0.0028),
            (-0.014, 0.006, -0.014, -0.005, 0.005),
            (0.002, 0.007, 0.002, -0.006, 0.0068),
            (0.014, 0.006, 0.014, -0.004, 0.0056),
            (0.021, 0.006, 0.021, -0.004, 0.0064),
            (0.026, 0.007, 0.026, -0.003, 0.0071),
            (0.033, 0.003, 0.033, -0.002, 0.004),
            (0.035, 0.001, 0.035, -0.001, 0.002),
        ],
        pattern,
        weight,
        56,
        14,
        0.074,
    )
    m.eye(0.027, 0.0059, 0.0038, 0.00153, 0xCA9247)
    m.trace([(0.024, 0.0001, 0.000045), (0.03, 0.0004, 0.00012), (0.034, 0.0003, 0.00004)], 0x292124)
    m.tube(
        [
            (-0.049, 0, 0.005, 0.00035, 0.00027),
            (-0.035, 0, 0.0068, 0.00038, 0.00129),
            (-0.014, 0, 0.0061, 0.00051, 0.00121),
            (0.002, 0, 0.0068, 0.0004, 0.00124),
            (0.016, 0, 0.0057, 0.00029, 0.00048),
        ],
        lambda p, t, u, v: mix(0x142027, 0xD7BF86, ramp(sin(158 * t + 2 * v), -0.03, 0.689)),
        weight,
        8,
        22,
    )
    for s, suffix in ((1, "L"), (-1, "R")):
        for f, part in ((-1, "Rear"), (1, "Front")):
            start = (0.013 * f, s * 0.004, 0)
            mid = (0.012 * f - 0.002, s * 0.011, -0.001)
            end = (0.011 * f - 0.009, s * 0.014, -0.003)
            leg = m.bone(part + suffix, start, end)
            m.tube([(*start, 0.0024), (*mid, 0.0017), (*end, 0.0012)], 0x596C7D, leg, 9)
            for i in range(4 if f > 0 else 5):
                m.tube(
                    [(*end, 0.00056), (end[0] - 0.004, s * (0.012 + 0.0014 * i), -0.003, 0.00024)],
                    0xD39B4D,
                    leg,
                    5,
                )

    def swim(t, pose):
        pose("Body", yaw=0.148 * sin(t), roll=0.133 * cos(t))
        pose("Head", yaw=-0.169 * sin(t))
        for i, name in enumerate(("Tail", "Fin", "Tip")):
            pose(name, yaw=(0.342 + 0.124 * i) * sin(t - i * 0.885))
        for s, suffix in ((1, "L"), (-1, "R")):
            pose("Front" + suffix, yaw=0.46 * cos(t))
            pose("Rear" + suffix, yaw=-0.48 * cos(t))

    m.motion.append(swim)
    return m


def butterfly():
    m = Model("butterfly")
    m.clip = "Flutter"
    m.bone("Body", (-0.013, 0, 0), (0.008, 0, 0), None)
    m.bone("Head", (0.006, 0, 0), (0.013, 0, 0))
    cocoa = 0x43332A
    m.tube(
        [
            (-0.017, 0, 0, 0.00063),
            (-0.011, 0, 0, 0.00161),
            (0.001, 0, 0, 0.00146),
            (0.005, 0, 0, 0.00252),
            (0.01, 0, 0, 0.0015),
        ],
        cocoa,
    )
    m.oval((0.01, 0, 0), (0.0024, 0.0023, 0.002), 0x6B5542, "Head")
    m.eye(0.011, 0.00177, 0.00064, 0.001, 0x574636)
    for s, suffix in [(-1, "R"), (1, "L")]:
        m.tube(
            [
                (0.01, s * 0.001, 0, 0.00031),
                (0.016, s * 0.004, 0.003, 0.00019),
                (0.021, s * 0.007, 0.005, 0.00047),
                (0.022, s * 0.0076, 0.005, 0.00021),
            ],
            cocoa,
            "Head",
            6,
        )
        for i in range(3):
            m.tube(
                [
                    (0.006 - 0.003 * i, s * 0.001, 0, 0.00036),
                    (0.01 - 0.005 * i, s * 0.003, -0.002, 0.00022),
                    (0.014 - 0.008 * i, s * 0.005, -0.006, 0.00009),
                ],
                cocoa,
                sides=5,
            )
        for fore in (True, False):
            label = ("Fore" if fore else "Hind") + suffix
            m.bone(label, (0, s * 0.001, 0), (0.012 if fore else -0.011, s * 0.027, 0))
            # Leading and trailing contours in millimetres.
            shape = (
                [(0.7, 7, -4), (6, 11, -6), (13, 15, -5), (22, 18, -2), (28, 17, 3), (31, 13, 7), (31.6, 11, 10)]
                if fore
                else [
                    (0.9, 2, -11),
                    (5, 3, -17),
                    (11, 4, -21),
                    (16, 4, -20),
                    (21, 3, -17),
                    (24, 1, -11),
                    (24.5, -4, -7),
                ]
            )

            def surface(row, u, v, s=s, fore=fore):
                y, b, a = row
                x = (b + a + (b - a) * u) * 0.5
                return (x * 0.001, s * y * 0.001, (0.117 * v + 0.037 * y + (0.3 if fore else -0.176)) * 0.001)

            def pattern(p, t, u, v, fore=fore):
                x, y = p[0] * 1000, abs(p[1]) * 1000
                border = max(t * 1.14, abs(u))
                c = mix(0xD49344, cocoa, ramp(border, 0.756, 0.876) + ramp(y, 14, 5))
                vein = abs(sin(18 * (x - (4 if fore else -2)) / (y + 3) + 0.32 * sin(y * 0.31)))
                c = mix(c, cocoa, ramp(vein, 0.248, 0.096) * 0.89)
                c = mix(c, 0x7B5536, 0.3 * ramp(sin(0.74 * y + 0.081 * x * x), 0.33, 0.81))
                return mix(c, 0xF5D79C, 0.795 * ramp(border, 0.961, 0.996))

            m.rings(list(spline(shape, 8)), 56, surface, pattern, label, 0.115, "membrane")
            for vein in range(7):
                path = []
                for j, station in enumerate(shape[1:-1]):
                    u = (vein - 3) * (0.18 + 0.023 * j)
                    pt = surface(station, u, 1.0)
                    path.append((*pt, 0.000096 - j * 0.000012))
                m.tube(path, 0x604129, label, 5, 3, axis=(1, 0, 0))
            for x, y, r in [(11, 23, 2.25), (3, 18, 1.32)] if fore else [(-14, 12, 1.44)]:
                z = (0.037 * y + (0.3 if fore else -0.176)) * 0.001
                for ratio, c in [(1.26, 0xF5BC61), (1, 0x251D1F), (0.27, 0xFFFCDA)]:
                    a = 0.001 * r * ratio
                    m.oval((x * 0.001, s * y * 0.001, z), (a, a, 0.000331 - 0.00011 * ratio), c, label, 14)

    def flutter(t, pose):
        for s, suffix in [(-1, "R"), (1, "L")]:
            pose("Fore" + suffix, roll=s * (0.466 + 0.905 * sin(t)))
            pose("Hind" + suffix, roll=s * (0.467 + 0.881 * sin(t - 0.258)))
        pose("Head", 0.117 * cos(t))

    m.motion.append(flutter)
    return m
