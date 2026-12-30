"""Train only a small pixel classifier on frozen ADE20K features from CMP base, never on Ede."""

import argparse
from pathlib import Path
from zipfile import ZipFile

import cv2
import numpy as np
import torch
from PIL import Image
from torch import nn
from torch.nn.functional import interpolate

# Native indexed PNG, checked against <labelname> in BOTH archives. Do not use
# the order of the legend on the public landing page as training labels.
BASE = "5cff59b2156dad44e00777ee43960357b44c1522bd2f8701e52bc6026305a29a"
CLASSES = ("background", "wall", "window", "door", "balcony", "blind", "shop")
LABELS = np.array([0, 0, 1, 2, 3, 1, 1, 4, 5, 1, 1, 1, 6], np.int64)
WEIGHTS = "cmp-base-v1.safetensors"


def features(outputs):
    # Per-stage normalisation makes features from all four scales comparable.
    stages = []
    for state in outputs.hidden_states:
        scaled = torch.nn.functional.normalize(state, dim=1) * state.shape[1] ** 0.5
        stages.append(interpolate(scaled, (128, 128), mode="bilinear", align_corners=False))
    return torch.cat(stages, dim=1).permute(0, 2, 3, 1).contiguous()


def head():
    return nn.Sequential(nn.Linear(512, 128), nn.ReLU(), nn.Linear(128, len(CLASSES)))


def train(model, archive, out):
    import ede_facade_model as facade
    from safetensors.torch import save_file

    if facade.digest(archive) != BASE or out.resolve().is_relative_to(Path(__file__).resolve().parents[1]):
        raise ValueError("Expected unmodified CMP base archive and a private model folder")
    torch.manual_seed(228)
    torch.set_num_threads(1)
    rng = np.random.default_rng(228)
    n = 1536
    with ZipFile(archive) as zipfile, torch.no_grad():
        names = sorted(name for name in zipfile.namelist() if name.endswith(".jpg"))
        samples = torch.empty((len(names), n, 512), dtype=torch.float16)
        labels = torch.empty((len(names), n), dtype=torch.long)
        for i, name in enumerate(names):
            rgb = np.asarray(Image.open(zipfile.open(name)).convert("RGB"))
            indexed = np.array(Image.open(zipfile.open(name[:-4] + ".png")))
            points = rng.choice(128**2, size=n, replace=False)
            labels[i] = torch.from_numpy(
                LABELS[cv2.resize(indexed, (128, 128), interpolation=cv2.INTER_NEAREST_EXACT).ravel()[points]]
            )
            tensor = facade.preprocess(rgb).to(model.device)
            encoding = model.models["ade"](tensor, output_hidden_states=True)
            samples[i] = features(encoding).view(-1, 512)[torch.from_numpy(points).to(model.device)].cpu()
            if i % 50 == 0:
                print(i, "encoded", flush=True)
    samples, labels = samples.flatten(0, 1), labels.flatten()
    classifier = head()
    optim = torch.optim.AdamW(classifier.parameters(), lr=0.002)
    loss = nn.CrossEntropyLoss(weight=torch.tensor([0.7, 0.6, 1.3, 4.0, 1.7, 2.0, 1.6]))
    for epoch in range(10):
        for batch in torch.randperm(len(labels)).split(2048):
            optim.zero_grad()
            error = loss(classifier(samples[batch].float()), labels[batch])
            error.backward()
            optim.step()
        print(epoch, round(error.item(), 4), flush=True)
    save_file(classifier.state_dict(), out / WEIGHTS)
    print(facade.digest(out / WEIGHTS))


if __name__ == "__main__":
    from ede_facade_model import Segmenter

    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("models", type=Path)
    cli.add_argument("base", type=Path)
    cli.add_argument("--device", choices=["cpu", "mps", "auto"], default="auto")
    args = cli.parse_args()
    train(Segmenter(args.models, args.device, encoder_only=True), args.base, args.models)
