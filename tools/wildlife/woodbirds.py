"""Tree-clinging, ground-foraging and plunge-diving birds. Profiles in metres."""

from math import cos, sin, tau

from flight import coverts, feather
from skin import Model, mix, ramp, skin

DARK = 0x1C1B22
CREAM = 0xF5E9CE
RUBY = 0xB9291A


def woodbird(kind):
    green = kind == "green-woodpecker"
    black = kind == "black-woodpecker"
    back = 0x81903F if green else 0x30313B if black else 0x69869F
    chest = 0xCECB99 if green else 0x3B3739 if black else 0xD39B68
    m = Model(kind)
    m.clip = "Forage" if green else "Hammer" if black else "Descend"
    m.bone("Body", (0, 0, -0.024), (0.005, 0, 0.043), None)
    m.bone("Neck", (0.004, 0, 0.018), (0.021, 0, 0.059))
    m.bone("Head", (0.015, 0, 0.049), (0.081, 0, 0.065), "Neck")
    m.bone("Tail", (-0.016, 0, -0.028), (-0.029, 0, -0.118))

    def plumage(p, t, u, v):
        c = mix(chest, back, ramp(v, -0.49, 0.095))
        if not (black or green):
            c = mix(c, CREAM, 0.875 * ramp(t, 0.28, 0.62) * ramp(v, 0.295, -0.085))
            c = mix(c, 0xF5EFE1, ramp(v, 0.18, -0.46) * ramp(t, 0.56, 0.73))
            stripe = ramp(abs(p[2] - 0.064 - 0.109 * (p[0] - 0.036)), 0.0058, 0.0025)
            return mix(c, 0x151820, ramp(t, 0.455, 0.702) * stripe)
        if green:
            c = mix(c, 0xCFD745, ramp(t, 0.32, 0.052) * ramp(v, -0.22, 0.84))
            mask = ramp(t, 0.595, 0.775) * ramp(v, -0.94, -0.46)
            c = mix(c, DARK, mask)
            malar = ((p[2] - 0.052 - 0.174 * (p[0] - 0.028)) / 0.0058) ** 2 + ((p[0] - 0.033) / 0.018) ** 2
            c = mix(c, DARK, ramp(malar, 2.4, 0.95))
            c = mix(c, RUBY, ramp(malar, 0.96, 0.46))
        return mix(c, RUBY, ramp(t, 0.626, 0.78) * ramp(v, 0.391, 0.685))

    def weight(p, t, u, v):
        if t < 0.24:
            return skin("Tail", "Body", ramp(t, 0, 0.191))
        if t < 0.56:
            return skin("Body", "Neck", ramp(t, 0.341, 0.544))
        return skin("Neck", "Head", ramp(t, 0.571, 0.791))

    m.profile(
        [
            (-0.037, -0.046, -0.018, -0.054, 0.009),
            (-0.039, -0.021, 0.001, -0.043, 0.02),
            (-0.037, 0.005, 0.023, -0.026, 0.028),
            (-0.031, 0.022, 0.031, -0.005, 0.031),
            (-0.022, 0.035, 0.039, 0.017, 0.031),
            (-0.013, 0.044, 0.041, 0.031, 0.024),
            (-0.007, 0.062, 0.047, 0.044, 0.022),
            (0.006, 0.076, 0.049, 0.048, 0.024),
            (0.03, 0.081, 0.052, 0.054, 0.021),
            (0.046, 0.079, 0.055, 0.057, 0.015),
            (0.053, 0.07, 0.058, 0.06, 0.008),
        ],
        plumage,
        weight,
        52,
        7,
        0.085,
    )
    beak = 0.104 if black else 0.095 if green else 0.089

    def bill(p, t, u, v):
        c = mix(0xB9AA7F if black else 0x766F61, 0x2F2A27, 0.31 * v + 0.76 * ramp(t, 0.58, 0.98))
        return mix(c, 0x141318, 0.81 * ramp(abs(v + 0.196), 0.31, 0.04))

    m.tube(
        [
            (0.045, 0, 0.065, 0.008, 0.0084),
            (0.059, 0, 0.064, 0.006, 0.0053),
            (beak - 0.004, 0, 0.0615, 0.0018, 0.0016),
            (beak, 0, 0.061, 0.00041, 0.0009),
        ],
        bill,
        "Head",
        24,
        4,
    )
    m.eye(0.036, 0.022, 0.066, 0.0047, 0xF9DA78 if black or green else 0x402A18, pupil=0.51 if black else 0.79)
    for s, suffix in ((1, "L"), (-1, "R")):
        m.oval((0.055, s * 0.0065, 0.0657), (0.0023, 0.00051, 0.00065), 0x241F20, "Head", 8, -0.157)
        wing = m.bone("Wing" + suffix, (-0.004, s * 0.019, 0.021), (-0.039, s * 0.014, -0.056))
        coverts(m, s, wing, back, 0x67696C if black else 0xB5B56C if green else 0x9EABBA)
        for i in range(9):

            def stripe(p, t, u, v, i=i):
                c = mix(back, DARK, ramp(t, 0.41, 0.88))
                if green and i < 7 and t > 0.451 and int(t * 14 + i * 0.21) % 2 and abs(u) > 0.53:
                    return mix(c, CREAM, 0.54)
                return mix(c, CREAM, (0.107 if black else 0.23) * abs(v) ** 4)

            m.tube(
                [
                    (0.007, s * 0.018, 0.021, 0.004, 0.005),
                    (-0.028 + 0.0046 * i, s * (0.024 + 0.008 * sin(0.34 * i)), 0.003, 0.0045, 0.007),
                    (-0.036 + 0.003 * i, s * (0.021 + 0.006 * sin(0.4 * i)), -0.027, 0.0033, 0.0051),
                    (-0.046 + 0.0029 * i, s * 0.011, -0.069 + 0.0025 * i, 0.00076, 0.00128),
                ],
                stripe,
                wing,
                9,
                6,
                finish="folded",
            )
        for i in range(4):
            feather(
                m,
                (-0.017, s * 0.004 * i, -0.029),
                (
                    -0.071 if green else -0.039 if not black else 0.027,
                    s * 0.005 * i,
                    -(0.083 if not black else 0.133) + 0.003 * i,
                ),
                0.006,
                back if not black else DARK,
                "Tail",
            )
        hip = (0.003, s * 0.012, -0.018)
        knee = (-0.008, s * 0.014, -0.041) if green else (0.021, s * 0.015, -0.035)
        toes = (0.003, s * 0.014, -0.064) if green else (0.05, s * 0.015, -0.027)
        foot = m.bone("Foot" + suffix, hip, toes)
        m.tube([(*hip, 0.004), (*knee, 0.0027), (*toes, 0.0021)], 0x625746, foot, 8)
        for i in range(-1, 2):
            x, y, z = toes
            reach = -0.011 if i == -1 and green else 0.014
            hook = 0.012 if i == -1 and not green else -0.006
            m.tube(
                [
                    (*toes, 0.0015),
                    (x + reach * 0.56, y + 0.005 * i, z + hook * 0.32, 0.0011),
                    (x + reach, y + 0.008 * i, z + hook, 0.00028),
                ],
                0x37302D,
                foot,
                6,
            )

    def search(t, pose):
        tap = max(0, sin(t)) ** 4
        if black:
            pose("Neck", -0.781 + 0.574 * tap)
            pose("Head", 0.357 - 0.339 * tap, 0.024 * cos(t))
        elif green:
            pose("Neck", 0.177 + 0.729 * tap, 0.194 * cos(t))
            pose("Head", 0.181 + 0.474 * tap)
        else:
            pose("Head", -0.177 + 0.192 * sin(t), 0.27 * cos(t))
            pose("Neck", -0.209 + 0.156 * cos(2 * t))
        pose("FootL", 0.197 * sin(t) if not black else 0.016 * sin(t))
        pose("FootR", -0.197 * sin(t) if not black else -0.016 * sin(t))
        pose("Tail", -0.106 * tap, 0.044 * cos(t))
        pose("WingL", roll=-0.067 * tap)
        pose("WingR", roll=0.067 * tap)

    m.motion.append(search)
    return m.scale(2.26 if black else 1.7 if green else 0.862)


def kingfisher():
    m = Model("kingfisher")
    # Six seconds in Ede. Sample the short, quick return strokes densely.
    m.frames = 288
    m.clip = "PlungeDive"
    m.bone("Body", (-0.029, 0, 0), (0.021, 0, 0.015), None)
    m.bone("Head", (0.013, 0, 0.018), (0.096, 0, 0.034))
    m.bone("Tail", (-0.029, 0, -0.005), (-0.078, 0, -0.021))
    teal, blue, fire = 0x086975, 0x126387, 0xD77926

    def plumage(p, t, u, v):
        c = mix(fire, blue, ramp(v, -0.26, 0.092))
        c = mix(c, 0x16D7E8, ramp(v, 0.55, 0.951))
        c = mix(c, teal, ramp(t, 0.47, 0.69))
        cheek = ramp(t, 0.519, 0.695) * ramp(t, 0.984, 0.825) * ramp(v, 0.136, -0.126)
        c = mix(c, fire, cheek)
        c = mix(c, CREAM, ramp(t, 0.51, 0.64) * ramp(v, -0.552, -0.715))
        c = mix(c, CREAM, ramp(abs(t - 0.602), 0.065, 0.017) * ramp(abs(v + 0.128), 0.411, 0.063))
        if t > 0.5 and v > 0.271:
            spots = sin(113 * t + 11 * v) * cos(32 * v + 6 * t)
            c = mix(c, 0x0E3844, 0.48)
            c = mix(c, 0x47CCDC, ramp(spots, -0.03, 0.59))
        return c

    m.profile(
        [
            (-0.052, -0.007, -0.048, -0.018, 0.009),
            (-0.036, 0.01, -0.023, -0.027, 0.02),
            (-0.007, 0.024, 0.004, -0.027, 0.025),
            (0.002, 0.047, 0.027, -0.019, 0.025),
            (0.009, 0.055, 0.045, 0.009, 0.024),
            (0.026, 0.057, 0.05, 0.018, 0.023),
            (0.044, 0.052, 0.055, 0.022, 0.018),
            (0.055, 0.041, 0.061, 0.027, 0.009),
        ],
        plumage,
        lambda p, t, u, v: skin("Body", "Head", ramp(t, 0.37, 0.659)),
        52,
        10,
        0.107,
    )
    m.tube(
        [(0.048, 0, 0.034, 0.009, 0.008), (0.068, 0, 0.033, 0.0057, 0.0053), (0.11, 0, 0.033, 0.0005, 0.0006)],
        lambda p, t, u, v: mix(DARK, 0x9F4820, 0.66 * ramp(v, -0.15, -0.635)),
        "Head",
        12,
        4,
    )
    m.eye(0.043, 0.019, 0.036, 0.0043, 0x413021)
    for i in range(-3, 4):
        feather(m, (-0.022, i * 0.004, 0), (-0.077, i * 0.005, -0.017), 0.006, blue, "Tail")
    for s, suffix in ((-1, "R"), (1, "L")):
        wing = m.bone("Wing" + suffix, (0.012, s * 0.017, 0.013), (-0.044, s * 0.02, 0.008))
        wrist = m.bone("Wrist" + suffix, (-0.032, s * 0.021, 0.008), (-0.073, s * 0.02, -0.023), wing)
        coverts(m, s, wing, blue, 0x57DBD9, spotted=True, king=True)
        for i in range(10):
            a = i / 9

            def vane(p, t, u, v):
                c = mix(blue, 0x102F48, ramp(t, 0.53, 0.98))
                return mix(c, 0x4FD6D8, 0.69 * ramp(sin(29 * t), 0.56, 0.946) * ramp(t, 0.747, 0.391))

            m.tube(
                [
                    (0.018, s * 0.014, 0.014, 0.006, 0.006),
                    (-0.008, s * 0.026, -0.011 + 0.033 * a, 0.005, 0.008),
                    (-0.037, s * 0.02, -0.021 + 0.025 * a, 0.004, 0.006),
                    (-0.06 - 0.013 * a, s * 0.014, -0.024 + 0.021 * a, 0.001, 0.001),
                ],
                vane,
                lambda p, t, u, v, wing=wing, wrist=wrist: skin(wing, wrist, ramp(t, 0.413, 0.823)),
                9,
                6,
                finish="folded",
            )
        ankle = (-0.002, s * 0.01, -0.033)
        foot = m.bone("Foot" + suffix, (-0.004, s * 0.009, -0.016), ankle)
        m.tube([(-0.004, s * 0.009, -0.016, 0.0024), (*ankle, 0.0019)], 0xC6431E, foot)
        # Three forward toes share a base, the hind toe curls behind the twig.
        for reach, spread in ((0.013, -0.004), (0.016, 0), (0.014, 0.004), (-0.009, -0.002)):
            m.tube(
                [
                    (*ankle, 0.0013),
                    (ankle[0] + reach * 0.6, ankle[1] + spread * 0.38, -0.034, 0.0011),
                    (ankle[0] + reach, ankle[1] + spread, -0.037, 0.0007),
                    (ankle[0] + reach * 0.97, ankle[1] + spread, -0.041, 0.0001),
                ],
                lambda p, t, u, v: mix(0xE65420, DARK, ramp(t, 0.63, 0.84)),
                foot,
                7,
            )

    def dive(t, pose):
        # The flight path and water contact are sampled at the same normalised time in Ede.
        u = t / tau
        launch = ramp(u, 0.32, 0.39) * ramp(u, 0.495, 0.443)
        return_flight = ramp(u, 0.555, 0.603) * ramp(u, 0.856, 0.801)
        open_wing = launch + return_flight
        pose(
            "Head", 0.646 * ramp(u, 0.095, 0.284) * ramp(u, 0.427, 0.317), 0.19 * sin(t) * ramp(u, 0.337, 0.215)
        )
        beat = 57 * t + 0.93 * sin(3 * t)
        recovery = (0.5 - 0.5 * sin(beat)) ** 2
        pose("Body", dz=-0.0032 * cos(beat - 0.48) * open_wing)
        pose("Tail", 0.287 * sin(2 * t) + 0.078 * sin(beat - 0.61) * open_wing)
        for s, suffix in ((-1, "R"), (1, "L")):
            # The folded primaries point aft. Flatten the fan and drive the
            # upstroke before sweeping it out to either side of the chest.
            pose("Foot" + suffix, 1.13 * open_wing)
            pose(
                "Wing" + suffix,
                (0.12 + 0.91 * cos(beat)) * open_wing,
                yaw=-s * (1.32 - 0.21 * recovery) * open_wing,
                roll=s * (1.31 + 0.17 * sin(beat)) * open_wing,
            )
            pose(
                "Wrist" + suffix,
                (0.23 * sin(beat) - 0.39 * recovery) * open_wing,
                yaw=s * (0.46 * recovery - 0.234) * open_wing,
            )

    m.motion.append(dive)
    return m
