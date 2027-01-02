"""Waterline, wading and perching birds. Heights are relative to water or perch."""

from math import cos, sin

from flight import BLACK, GOLD, WHITE, coverts, feather
from skin import Model, mix, ramp, skin

SLATE = 0x4F6074
IVORY = 0xF5F1E8


def heron():
    m = Model("heron")
    m.clip = "Fish"
    m.bone("Body", (-0.24, 0, 0.443), (0.15, 0, 0.56), None)
    m.bone("Neck", (0.14, 0, 0.502), (0.177, 0, 0.834))
    m.bone("Nape", (0.177, 0, 0.834), (0.253, 0, 0.997), "Neck")
    m.bone("Head", (0.253, 0, 0.997), (0.51, 0, 0.985), "Nape")
    m.bone("Tail", (-0.171, 0, 0.456), (-0.389, 0, 0.369))
    m.profile(
        [
            (-0.32, 0.419, -0.32, 0.364, 0.023),
            (-0.173, 0.541, -0.169, 0.357, 0.095),
            (0.019, 0.641, 0.044, 0.369, 0.126),
            (0.116, 0.657, 0.173, 0.407, 0.115),
            (0.184, 0.641, 0.262, 0.527, 0.072),
            (0.207, 0.608, 0.268, 0.591, 0.05),
        ],
        lambda p, t, u, v: mix(IVORY, 0x8997A5, ramp(v, -0.64, 0.35)),
    )
    # An S-shaped neck with a separate upper bend and dark longitudinal streaks.
    m.tube(
        [
            (0.14, 0, 0.496, 0.098),
            (0.224, 0, 0.584, 0.071),
            (0.242, 0, 0.672, 0.057),
            (0.193, 0, 0.788, 0.045),
            (0.17, 0, 0.859, 0.044),
            (0.191, 0, 0.933, 0.045),
            (0.27, 0, 0.995, 0.05),
        ],
        lambda p, t, u, v: mix(
            IVORY, SLATE, 0.74 * ramp(v, 0.13, 0.98) + (0.72 if v < -0.64 and abs(u) < 0.38 and t < 0.69 else 0)
        ),
        lambda p, t, u, v: skin("Neck", "Nape", ramp(t, 0.424, 0.734)),
        20,
        4,
    )
    for s in (-1, 1):
        m.tube(
            [
                (0.035, s * 0.045, 0.474, 0.032),
                (-0.039, s * 0.047, 0.215, 0.013),
                (-0.051, s * 0.047, 0.168, 0.015),
                (-0.047, s * 0.047, 0.137, 0.011),
                (0.01, s * 0.055, -0.157, 0.009),
            ],
            0xA9915D,
        )
        for i in (-1, 0, 1):
            m.tube(
                [
                    (0.01, s * 0.055, -0.153, 0.008),
                    (0.09 - 0.024 * abs(i), s * 0.055 + 0.031 * i, -0.168, 0.002),
                ],
                0xA9915D,
                sides=6,
            )
        for i in range(9):
            t = i / 8
            m.tube(
                [
                    (0.123 - 0.08 * t, s * (0.064 + 0.025 * t), 0.55 + 0.061 * t, 0.021, 0.032),
                    (-0.019, s * (0.095 + 0.029 * sin(t * 3)), 0.422 + 0.17 * t, 0.027, 0.039),
                    (-0.21, s * (0.061 + 0.028 * t), 0.377 + 0.13 * t, 0.021, 0.027),
                    (-0.418 + 0.137 * t, s * 0.026, 0.331 + 0.105 * t, 0.003, 0.006),
                ],
                mix(0x2F3747, 0x98A6B4, t),
                "Body",
                8,
                3,
                finish="folded",
            )
        for i in range(14):
            # Slender, ragged pectoral plumes hang below the neck.
            y = m.random.uniform(0.014, 0.073)
            m.tube(
                [
                    (0.238, s * y, 0.619, 0.004),
                    (0.236, s * (y + 0.017), 0.51, 0.007),
                    (m.random.uniform(0.101, 0.189), s * (y + 0.03), m.random.uniform(0.312, 0.415), 0.00055),
                ],
                mix(SLATE, IVORY, m.random.uniform(0.3, 0.96)),
                sides=6,
                steps=3,
            )
        for i in range(5):
            m.tube(
                [
                    (0.231, s * (0.021 + i * 0.006), 0.608, 0.015),
                    (0.209, s * (0.037 + i * 0.009), 0.506, 0.013),
                    (0.135 - i * 0.011, s * 0.068, 0.343 + i * 0.013, 0.001),
                ],
                mix(IVORY, SLATE, i * 0.12),
                sides=6,
            )
    m.oval((0.27, 0, 0.993), (0.099, 0.053, 0.054), IVORY, "Head", 18, 0.08)
    for s in (-1, 1):
        m.tube(
            [
                (0.329, s * 0.028, 1.027, 0.007),
                (0.266, s * 0.04, 1.022, 0.019),
                (0.19, s * 0.033, 1.018, 0.021),
                (0.098, s * 0.018, 0.988, 0.009),
                (-0.016, s * 0.011, 0.951, 0.001),
            ],
            0x232737,
            "Head",
            9,
        )
    m.eye(0.316, 0.046, 1.002, 0.011, GOLD, pupil=0.42)
    m.tube(
        [(0.321, 0, 0.983, 0.024, 0.026), (0.391, 0, 0.984, 0.019, 0.016), (0.551, 0, 0.981, 0.001, 0.001)],
        lambda p, t, u, v: mix(0xDF861F, 0xF4C145, v + 0.41),
        "Head",
        16,
    )
    for s in (-1, 1):
        m.tube(
            [(0.333, s * 0.024, 0.982, 0.0016), (0.426, s * 0.015, 0.981, 0.0012), (0.55, 0, 0.981, 0.0002)],
            BLACK,
            "Head",
            6,
        )
        feather(m, (-0.133, s * 0.04, 0.428), (-0.35, s * 0.042, 0.351), 0.048, SLATE, "Tail")

    def fish(t, pose):
        dart = max(0, sin(t)) ** 14
        pose("Neck", 0.025 + 1.24 * dart, 0.137 * cos(t))
        pose("Nape", 0.432 * dart)
        pose("Head", 0.055 * sin(2 * t) - 0.36 * dart, 0.193 * cos(t))
        pose("Tail", 0.069 * sin(t))

    m.motion.append(fish)
    return m


def swimmer(kind):
    coot = kind == "coot"
    hen = kind == "gadwall-female"
    m = Model(kind)
    m.clip = "Paddle"
    m.bone("Body", (-0.18, 0, 0.05), (0.121, 0, 0.062), None)
    m.bone("Neck", (0.114, 0, 0.075), (0.153, 0, 0.176))
    m.bone("Head", (0.153, 0, 0.176), (0.266, 0, 0.164), "Neck")
    m.bone("Tail", (-0.132, 0, 0.052), (-0.291, 0, 0.106))
    back = 0x313236 if coot else 0x876341 if hen else 0x827B72
    mantle = 0x191B20 if coot else 0xB6976D if hen else 0x9B8369

    def flank(p, t, u, v):
        c = mix(0x383B40 if coot else 0xE2D6BA, back, ramp(v, -0.417, 0.085))
        head = mantle
        if not coot:
            c = mix(c, 0x56391F, (0.19 if hen else 0.12) * (0.5 + 0.5 * cos(p[0] * 277 + 6 * v)))
            head = mix(mantle, 0xE7CEA0, 0.56 * ramp(v, 0.18, -0.72))
            head = mix(head, 0x50371F, 0.74 * ramp(v, 0.31, 0.89))
            if hen:
                head = mix(head, 0xF9DDA9, 0.81 * ramp(abs(p[2] - 0.206), 0.015, 0.004))
                head = mix(head, 0x32281C, 0.86 * ramp(abs(p[2] - 0.192), 0.009, 0.003))
            head = mix(head, BLACK, 0.186 * ramp(sin(540 * p[0] + sin(330 * p[2])), 0.31, 1))
        return mix(mix(c, BLACK, 0.78 * ramp(t, 0.24, 0.09)), head, ramp(t, 0.479, 0.624))

    def weights(p, t, u, v):
        if t < 0.29:
            return skin("Tail", "Body", ramp(t, 0.05, 0.26))
        if t < 0.55:
            return skin("Body", "Neck", ramp(t, 0.35, 0.54))
        return skin("Neck", "Head", ramp(t, 0.55, 0.7))

    m.profile(
        [
            (-0.263, 0.113, -0.263, 0.092, 0.03),
            (-0.193, 0.123, -0.193, 0.034, 0.07),
            (-0.13, 0.14, -0.121, -0.015, 0.095),
            (-0.054, 0.155, -0.024, -0.049, 0.111),
            (0.033, 0.152, 0.067, -0.041, 0.103),
            (0.072, 0.141, 0.163, -0.016, 0.095),
            (0.097, 0.133, 0.201, 0.051, 0.077),
            (0.097, 0.172, 0.195, 0.107, 0.049),
            (0.104, 0.207, 0.197, 0.133, 0.055),
            (0.13, 0.23, 0.208, 0.142, 0.06),
            (0.165, 0.239, 0.217, 0.147, 0.056),
            (0.201, 0.218, 0.226, 0.152, 0.043),
            (0.223, 0.201, 0.232, 0.162, 0.028),
        ],
        flank,
        weights,
        48,
        7,
        0.075,
    )
    for i in range(-4, 5):
        feather(
            m,
            (-0.116, i * 0.012, 0.094),
            (-0.296 + 0.003 * i * i, i * 0.017, 0.127 - 0.001 * i * i),
            0.018,
            BLACK,
            "Tail",
        )
    for s in (-1, 1):
        for i in range(8):
            t = i / 7

            def vane(p, d, u, v, i=i):
                if coot:
                    return mix(back, 0x515359, 0.36 * u)
                if i in (3, 4) and 0.51 < d < 0.796:
                    return IVORY
                if i == 5 and not hen and 0.416 < d < 0.675:
                    return 0x99512B
                return mix(0x785333 if hen else 0x807567, 0xEDD1A2, abs(v) ** 4 * 0.79)

            m.tube(
                [
                    (0.096, s * 0.054, 0.073, 0.015, 0.013),
                    (0.021, s * (0.111 - 0.064 * t * t), 0.059 + 0.079 * t, 0.016, 0.028),
                    (-0.11, s * (0.091 - 0.047 * t * t), 0.067 + 0.075 * t, 0.013, 0.024),
                    (-0.213, s * (0.064 - 0.05 * t), 0.088 + 0.036 * t, 0.003, 0.005),
                ],
                vane,
                sides=10,
                steps=4,
                finish="folded",
            )
        # The lobes of the coot foot are separate. A gadwall has a continuous web.
        foot = m.bone("FootL" if s > 0 else "FootR", (-0.056, s * 0.046, 0.022), (-0.111, s * 0.053, -0.094))
        m.tube(
            [
                (-0.054, s * 0.046, 0.025, 0.014),
                (-0.08, s * 0.051, -0.044, 0.01),
                (-0.117, s * 0.058, -0.084, 0.008 if coot else 0.025, 0.005),
            ],
            0x939452 if coot else 0xC97822,
            foot,
        )
        for i in (-1, 0, 1):
            m.tube(
                [
                    (-0.102, s * 0.058, -0.076, 0.007),
                    (-0.132, s * 0.058 + 0.023 * i, -0.096, 0.008 if coot else 0.003),
                    (-0.155 + 0.01 * abs(i), s * 0.058 + 0.03 * i, -0.104, 0.001),
                ],
                0x888C56 if coot else 0xC47828,
                foot,
                6,
            )
    if coot:
        m.oval((0.213, 0, 0.206), (0.018, 0.026, 0.043), IVORY, "Head", 16, 0.406)
        m.tube(
            [(0.193, 0, 0.171, 0.033, 0.027), (0.234, 0, 0.167, 0.024, 0.016), (0.28, 0, 0.158, 0.004, 0.004)],
            IVORY,
            "Head",
        )
    else:
        m.tube(
            [
                (0.202, 0, 0.175, 0.03, 0.021),
                (0.235, 0, 0.164, 0.027, 0.014),
                (0.279, 0, 0.151, 0.03, 0.011),
                (0.296, 0, 0.148, 0.021, 0.008),
                (0.304, 0, 0.146, 0.008, 0.006),
            ],
            lambda p, t, u, v: mix(BLACK, GOLD, 0.89 if hen and v < 0.4 else 0.012),
            "Head",
            14,
        )
    for s in (-1, 1):
        m.oval((0.236, s * 0.016, 0.176), (0.008, 0.003, 0.002), 0x6B5543 if coot else BLACK, "Head", 8, -0.25)
        m.tube(
            [
                (0.217, s * 0.025, 0.165, 0.0018),
                (0.246, s * 0.026, 0.157, 0.0017),
                (0.277, s * (0.006 if coot else 0.029), 0.151, 0.0004),
            ],
            0x483B30,
            "Head",
            6,
        )
    m.eye(0.183, 0.056, 0.193, 0.008, 0xC82B17 if coot else 0x5C3724, pupil=0.5 if coot else 0.74)

    def paddle(t, pose):
        pose("Neck", 0.072 * sin(2 * t))
        pose("Head", 0.096 * cos(2 * t), 0.368 * sin(t))
        pose("Tail", 0.112 * sin(3 * t))
        pose("FootL", 0.49 * sin(4 * t))
        pose("FootR", -0.49 * sin(4 * t))

    m.motion.append(paddle)
    return m.scale(0.773 if coot else 0.97)


def perched(kind):
    wood = kind == "lesser-spotted-woodpecker"
    m = Model(kind)
    m.clip = "Peck" if wood else "Look"
    m.bone("Body", (-0.015, 0, -0.031), (0.013, 0, 0.026), None)
    m.bone("Head", (0.012, 0, 0.026), (0.056, 0, 0.041))
    m.bone("Tail", (-0.012, 0, -0.016), (-0.062, 0, -0.077))
    breast = 0xF3E2C3 if wood else 0xCB7133

    def plumage(p, t, u, v):
        if t > 0.79 and wood:
            return mix(BLACK, 0xD0201D, ramp(v, 0.48, 0.831))
        c = mix(breast, BLACK, ramp(v, -0.29, 0.125))
        c = mix(c, WHITE, ramp(t, 0.44, 0.605) * ramp(abs(v), 0.646, 0.379))
        c = mix(c, BLACK, ramp(t, 0.621, 0.725))
        if wood:
            cheek = ((p[0] - 0.023) / 0.019) ** 2 + ((p[2] - 0.041) / 0.0078) ** 2
            c = mix(c, IVORY, ramp(cheek, 1.35, 0.67))
            c = mix(c, BLACK, 0.38 * ramp(cos(728 * p[1] + 13 * v), 0.34, 0.83) * ramp(t, 0.34, 0.06))
        else:
            c = mix(c, 0xECCC9F, ramp(t, 0.371, 0.038) * ramp(v, 0.22, -0.57))
        return c

    m.profile(
        [
            (-0.034, -0.025, -0.025, -0.04, 0.012),
            (-0.034, -0.004, 0.003, -0.036, 0.022),
            (-0.029, 0.014, 0.028, -0.021, 0.028),
            (-0.021, 0.026, 0.042, 0.002, 0.031),
            (-0.006, 0.036, 0.046, 0.023, 0.024),
            (0.001, 0.057, 0.048, 0.036, 0.024),
            (0.022, 0.069, 0.051, 0.041, 0.026),
            (0.038, 0.065, 0.051, 0.05, 0.016),
            (0.052, 0.054, 0.053, 0.046, 0.007),
        ],
        plumage,
        lambda p, t, u, v: skin("Body", "Head", ramp(t, 0.442, 0.645)),
        40,
        7,
    )
    for s in (-1, 1):
        wing = m.bone("WingL" if s > 0 else "WingR", (0.008, s * 0.017, 0.023), (-0.036, s * 0.014, -0.046))
        coverts(m, s, wing, BLACK, IVORY if wood else 0xA87F56, spotted=wood)
        for i in range(7):

            def folded(p, t, u, v, i=i):
                if wood and int(t * 11 + i * 0.32) % 2 and t > 0.22 and i > 1 and abs(u) > 0.45:
                    return IVORY
                if not wood and i in (1, 2) and 0.13 < t < 0.51:
                    return WHITE
                return mix(BLACK, 0xAC8A65, 0.51 * abs(u) ** 4)

            m.tube(
                [
                    (0.009, s * 0.018, 0.025, 0.006, 0.003),
                    (-0.015 + 0.003 * i, s * (0.021 + 0.0015 * i), 0.002 - 0.002 * i, 0.006, 0.009),
                    (-0.032 + 0.002 * i, s * 0.021, -0.021 - 0.002 * i, 0.004, 0.007),
                    (-0.044 + 0.002 * i, s * 0.012, -0.052, 0.001, 0.001),
                ],
                folded,
                wing,
                sides=9,
                steps=5,
                finish="folded",
            )
        ankle = (0.021, s * 0.013, -0.024) if wood else (-0.009, s * 0.012, -0.049)
        wrist = (0.044, s * 0.013, -0.028) if wood else (0.002, s * 0.011, -0.067)
        m.tube([(0.003, s * 0.012, -0.014, 0.004), (*ankle, 0.002), (*wrist, 0.0017)], 0x694F3B, sides=7)
        for i in (-1, 0, 1):
            m.tube(
                [
                    (*wrist, 0.0012),
                    (wrist[0] + 0.012, wrist[1] + 0.006 * i, wrist[2] - 0.003, 0.001),
                    (wrist[0] + 0.014, wrist[1] + 0.008 * i, wrist[2] - 0.008, 0.0003),
                ],
                BLACK,
                sides=6,
            )
    for i in range(-3, 4):
        feather(
            m,
            (-0.016, i * 0.004, -0.027),
            (-0.047 if wood else -0.071, i * 0.005, -0.098 if wood else -0.065),
            0.005,
            BLACK,
            "Tail",
        )
    m.eye(0.034, 0.024, 0.052, 0.0039, 0x8E6442)
    m.tube(
        [
            (0.044, 0, 0.049, 0.007, 0.0058),
            (0.057, 0, 0.048, 0.006, 0.004),
            (0.088 if wood else 0.071, 0, 0.046, 0.0008, 0.0006),
        ],
        0x433B36,
        "Head",
    )

    def watch(t, pose):
        tap = max(0, sin(t)) ** 5
        pose("Body", 0.114 * tap if wood else 0.036 * sin(t))
        pose("Head", 0.266 * tap if wood else 0.124 * sin(2 * t), 0.051 * cos(t) if wood else 0.612 * sin(t))
        pose("Tail", -0.118 * tap, 0.143 * sin(t))
        pose("WingL", roll=-0.067 * tap)
        pose("WingR", roll=0.067 * tap)

    m.motion.append(watch)
    return m
