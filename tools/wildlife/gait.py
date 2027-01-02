"""Bake four-beat walks with planted feet in the animal's moving frame."""

from itertools import pairwise
from math import acos, atan2, cos, hypot, pi, sin, tau

from skin import ramp

# Stance fraction, hind lead, toe clearance, pelvic rise, side shift.
# These are animation controls, not measured motion-capture data.
GAITS = {
    "red-deer": (0.61, 0.225, 0.095, 0.016, 0.013),
    "roe-deer": (0.66, 0.246, 0.097, 0.014, 0.015),
    "fox": (0.56, 0.176, 0.125, 0.018, 0.018),
    "wolf": (0.59, 0.195, 0.113, 0.018, 0.019),
    "wild-boar": (0.64, 0.23, 0.099, 0.021, 0.032),
    "badger": (0.62, 0.22, 0.14, 0.028, 0.052),
}


def angle(cosine):
    return acos(max(-1, min(1, cosine)))


def leg_solver(model, tag, hind, side):
    names = [name + tag for name in ("Upper", "Lower", "Pastern", "Foot")]
    joints = [model.bones[name][0] for name in names]
    lengths, rest = [], []
    for (x, _, z), (x1, _, z1) in pairwise(joints):
        lengths.append(hypot(x1 - x, z - z1))
        rest.append(atan2(x1 - x, z - z1))
    a, b, c = lengths
    base, _, h = joints[0]
    foot, _, depth = joints[-1]
    hip = model.bones["Body"][0][0]
    hoof = "deer" in model.name or model.name == "wild-boar"
    pivot = model.bones[names[3]][1][0] - foot
    duty, lead, clearance, _, _ = GAITS[model.name]
    offset = (lead if hind else 0) + (0.5 if side > 0 else 0)
    bend = 1 if hind else -1

    def solve(t, pose, rise, pitch, sway):
        phase = (t / tau + offset) % 1
        swing = max(0, (phase - duty) / (1 - duty))
        # The velocity of the planted toes cancels the route velocity. In
        # swing, recover one full stride with zero acceleration at both ends.
        step = model.stride * (0.5 * duty - phase + swing - sin(tau * swing) / tau)
        arch = sin(pi * swing) ** 2
        push = ramp(phase, duty - 0.09, duty) * (1 - ramp(swing, 0.1, 0.65))
        roll = (0.27 if hoof else 0.39) * push + (0.46 if hoof else 0.31) * arch * (1 - swing)
        roll -= 0.105 * arch * ramp(swing, 0.5, 0.78)
        # Pivot around the toe during breakover, then pick the foot up.
        lift = h * clearance * arch * (1.0 if hind else 1.12)
        lift += pivot * sin(roll) + depth * (cos(roll) - 1)
        reach = step + pivot * (1 - cos(roll)) + depth * sin(roll)
        # Shoulder blade slides on the rib cage. The pelvis moves less.
        slide = (0.072 if hind else 0.235) * step
        x = foot - base + reach - slide
        down = h + rise - (base - hip) * sin(pitch) - depth - lift
        # Split the leg at the hock/carpus. Set the cannon direction first,
        # limiting its flex to the reach of the two remaining links.
        d = hypot(x, down)
        limit = angle((d * d + c * c - (a + b - h * 0.003) ** 2) / (2 * d * c))
        bias = rest[2] - atan2(foot - base, h - depth)
        bias += (0.24 if hind else -0.56) * arch - 0.12 * push
        axis = atan2(x, down) + max(-limit, min(limit, bias))
        x -= c * sin(axis)
        down -= c * cos(axis)
        d = hypot(x, down)
        line = atan2(x, down)
        upper = rest[0] - line - bend * angle((a * a + d * d - b * b) / (2 * a * d))
        lower = rest[1] - line + bend * angle((b * b + d * d - a * a) / (2 * b * d))
        distal = rest[2] - axis
        # Cancel the parent's pitch in the translation as well as rotation.
        forward = slide + (base - hip) * (1 - cos(pitch))
        pose(
            names[0],
            upper - pitch,
            forward=forward * cos(pitch),
            dz=forward * sin(pitch),
            lateral=-sway + side * h * 0.024 * arch,
        )
        pose(names[1], lower - upper)
        pose(names[2], distal - lower)
        pose(names[3], roll - distal)

    return solve


def walk_cycle(model):
    duty, lead, _, bounce, shift = GAITS[model.name]
    model.stance, model.lead = duty, lead
    model.frames = 48
    (hip, _, h), (shoulder, _, _), _ = model.bones["Body"]
    legs = [
        leg_solver(model, pair + suffix, pair == "Hind", side)
        for pair in ("Hind", "Fore")
        for side, suffix in [(-1, "R"), (1, "L")]
    ]
    canine = model.name in ("fox", "wolf")
    deer = "deer" in model.name
    neck = 0.115 if canine else 0.078 if model.name == "red-deer" else 0.026 if deer else 0

    def walk(t, pose):
        # The hind and front pairs take weight at different times.
        rise = -h * (0.044 + bounce * cos(2 * (t + tau * lead - 0.27)))
        chest = -h * (0.046 + bounce * cos(2 * (t - 0.27)))
        pitch = (rise - chest) / (shoulder - hip)
        sway = -h * shift * sin(t + 0.17)
        pose("Body", pitch, dz=rise, lateral=sway)
        for solve in legs:
            solve(t, pose, rise, pitch, sway)
        nod = 0.041 * sin(2 * t - 0.56)
        pose("Neck", neck + nod - 0.58 * pitch, 0.024 * cos(t))
        pose("Head", (0.078 if canine or deer else 0) - 0.76 * nod - 0.42 * pitch, 0.022 * sin(t))
        pose("EarL", 0.047 * sin(2 * t - 0.7))
        pose("EarR", 0.039 * sin(2 * t - 1.14))
        pose("Tail", 0.035 * cos(2 * t - 0.37), -0.119 * sin(t - 0.41))
        pose("Brush", 0.046 * cos(2 * t - 1.05), -0.115 * sin(t - 1.28))

    model.motion.append(walk)
