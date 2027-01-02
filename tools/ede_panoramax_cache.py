"""Identify the same local dataset during inference and profile generation."""
import hashlib
from pathlib import Path

WORK = Path.home() / ".cache/ede-in-3d/woninggevels/panoramax"
SEG = "ade-b0-v1-384"


def image_path(work, row):
    return work / "sd" / (row["id"]+".jpg")


def mask_path(work, row):
    return work / SEG / (row["id"]+".png")


def unavailable(work):
    """Only explicit origin misses count. A timeout is still an incomplete download."""
    path = work / "fetch.log"
    if not path.exists():
        return {}
    return {entry[0]: entry[1].split(":")[1] for line in path.read_text().splitlines()
            if len(entry := line.split()) == 2 and entry[1] in ("unavailable:http-404", "unavailable:http-410")}


def revision(work):
    tools = Path(__file__).resolve().parent
    sources = [tools/"analyse-ede-panoramax.py", *sorted(tools.glob("ede_panoramax_*.py")),
               tools/"ede_facade_head.py", tools/"ede_facade_model.py", tools/"build-ede-housing-profiles.py",
               work/"cmp-base-v1.safetensors", tools.parent/"assets/ede-housing-profiles.json.gz",
               work/"inventory.json", work/"all-plans.json.gz", work.parent/"plans.json.gz",
               work.parent/"additional.json.gz"]
    digest = hashlib.sha256()
    for path in sources:
        with path.open("rb") as src:
            digest.update(hashlib.file_digest(src, "sha256").digest())
    return digest.hexdigest()[:16]


def up_to_date(work, row, measurement):
    try:
        return (image_path(work, row).stat().st_mtime_ns <= mask_path(work, row).stat().st_mtime_ns
                <= measurement.stat().st_mtime_ns)
    except FileNotFoundError:
        return False
