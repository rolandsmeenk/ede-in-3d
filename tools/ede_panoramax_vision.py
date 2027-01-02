"""Facade masks, material classification and robust window spacing on selected image regions."""
import cv2
import numpy as np
import torch

from ede_panoramax_seg import device, check_model

MATERIALS = {
    "brick": ("exposed brickwork", "a brick wall with visible mortar lines"),
    "render": ("smooth plaster", "painted stucco walls"),
    "wood": ("natural wooden cladding", "timber weatherboards"),
    "panel": ("metal cladding", "corrugated iron siding"),
    "concrete": ("raw concrete", "prefabricated concrete slabs"),
    "unknown": ("dense bushes and trees", "cars parked on a road"),
}
S = 192


class FacadeModels:
    def __init__(self, work):
        from transformers import SiglipModel
        from tokenizers import Tokenizer
        from ede_facade_model import Segmenter
        check_model(work, "siglip")
        self.device = device()
        self.encoder = Segmenter(work,self.device)
        self.clip = SiglipModel.from_pretrained(
            work/"siglip", local_files_only=True, use_safetensors=True).eval().to(self.device)
        tokens = Tokenizer.from_file(str(work/"siglip"/"tokenizer.json"))
        prompts = [fmt.format(label) for labels in MATERIALS.values() for label in labels
                   for fmt in ("a photo of {}.", "the exterior wall of this house is made of {}.")]
        tokens.enable_padding(length=64, pad_id=0)
        words = tokens.encode_batch(prompts)
        with torch.inference_mode():
            inputs = torch.tensor([w.ids for w in words],device=self.device)
            features = self.clip.get_text_features(input_ids=inputs)
            self.text = torch.nn.functional.normalize(
                torch.nn.functional.normalize(features,dim=-1).reshape(len(MATERIALS),4,-1).mean(1), dim=-1)

    def inputs(self, crops, size, mean, std):
        pixels = np.stack([cv2.resize(c, (size,size), interpolation=cv2.INTER_CUBIC) for c in crops])
        pixels = pixels.astype(np.float32)/255
        pixels -= np.float32(mean)
        pixels /= np.float32(std)
        return torch.from_numpy(pixels.transpose(0,3,1,2).copy()).to(self.device)

    @torch.inference_mode()
    def __call__(self, observations):
        from ede_facade_head import features
        crops = [o["rgb"] for o in observations]
        inputs = self.inputs(crops,512,[.485,.456,.406],[.229,.224,.225])
        logits = []
        for batch in inputs.split(4):
            encoding = self.encoder.models["ade"](batch, output_hidden_states=True)
            logits.extend(self.encoder.head(features(encoding)).softmax(-1).cpu().numpy())
        selected, output = [], []
        for o, scores in zip(observations,logits):
            rgb, gate, patch = o.pop("rgb"), o.pop("gate"), o.pop("patch")
            scores = cv2.resize(scores, (S,S))
            masonry = gate & (scores[:,:,1] >= .52)
            glass = gate & (scores[:,:,2] >= .52)
            o["wall"] = round(float(masonry.mean()),3)
            if o["wall"] < .085:
                o["reject"] = "little-wall"
                continue
            o["windows"] = window_layout(glass, scores[:,:,2], o)
            color = wall_color(rgb,masonry)
            if color:
                o["color"] = color
            selected.append(patch)
            output.append(o)
        if not output:
            return
        inputs = self.inputs(selected,224,[.5]*3,[.5]*3)
        img = torch.nn.functional.normalize(self.clip.get_image_features(pixel_values=inputs),dim=-1)
        scores = (self.clip.logit_scale.exp() * (img @ self.text.T)).softmax(-1).cpu().numpy()
        for o, vec in zip(output,scores):
            o["materials"] = {m:round(float(v),4) for m,v in zip(MATERIALS,vec)}


def wall_color(rgb, masonry):
    # Reject clipped whites, deep shadow, glass and high-gradient/window boundaries.
    m = cv2.erode(masonry.astype(np.uint8), np.ones((5,5), np.uint8)) > 0
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    mask = m & (lab[:,:,0] > 51) & (lab[:,:,0] < 235)
    if mask.sum() < max(360, .43*m.sum()):
        return None
    samples = rgb[mask]
    med = np.median(samples,axis=0)
    trimmed = samples[np.abs(samples.astype(float)-med).mean(1)<36]
    if len(trimmed) < .52*len(samples):
        return None
    return np.rint(np.median(trimmed,axis=0)).astype(int).tolist()


def window_layout(mask, probability, observation):
    # An opening must be fully contained, with a second instance for a rhythm.
    _, _, stats, centers = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=8)
    hits = []
    ppX = observation["pxm"]
    ppY = observation["pym"]
    for i, (x,y,w,h,area) in enumerate(stats[1:], 1):
        if min(x,y,S-x-w,S-y-h) <= 2 or min(w,h)<5 or area<.42*w*h:
            continue
        if not (.35 < w/ppX < 4.1 and .45 < h/ppY < 3.1):
            continue
        if probability[y:y+h,x:x+w].max() < .72:
            continue
        hits.append((centers[i,0],centers[i,1],w,h))
    widths, heights, gaps = [], [], []
    for x,y,w,h in hits:
        right = [(xx-x,ww,hh) for xx,yy,ww,hh in hits if xx>x and abs(yy-y) < .34*max(h,hh)
                 and .52<h/hh<1.92 and .45<w/ww<2.2]
        if right:
            dx,ww,hh = min(right)
            if 1.15 < dx/ppX < 5.2 and .17 < (w+ww)/2/dx < .94:
                gaps.append(dx/ppX)
                widths.append((w+ww)/2/dx)
                heights.append((h+hh)/2/ppY)
    if not gaps:
        return None
    return dict(count=len(hits), pairs=len(gaps), spacing=round(float(np.median(gaps)),2),
                fraction=round(float(np.median(widths)),2), height=round(float(np.median(heights)),2))


def extract(mask, img, projection, aspect):
    projected = projection.pop("mask")
    label, certainty = mask[:,:,0], mask[:,:,1]
    wall = np.isin(label, [1,25,48]) & (certainty>95)
    structure = wall | (np.isin(label,[0,8,14,147]) & (certainty>80))
    support = projected & structure
    count = int((projected & wall).sum())
    if count < 52 or count < .12 * projected.sum():
        return None
    # Crop close to the connected facade. Keep the mask intersection so a
    # neighbour in the same frame cannot tint this wall.
    ys,xs = np.where(support)
    x0,x1 = int(xs.min()), int(xs.max()+1)
    y0,y1 = int(ys.min()), int(ys.max()+1)
    w,h = x1-x0,y1-y0
    if w<7 or h<7 or support.sum()<.20*w*h:
        return None
    factor = img.shape[0] / len(mask)
    box = np.rint(np.array([x0,y0,x1,y1])*factor).astype(int)
    a,b,c,d = box
    roi = cv2.resize(img[b:d,a:c],(S,S), interpolation=cv2.INTER_LINEAR)
    gate = cv2.resize(support[y0:y1,x0:x1].astype(np.uint8),(S,S),interpolation=cv2.INTER_NEAREST)>0
    # In a pinhole view, horizontal scale also includes the local off-axis
    # magnification. Correct for foreshortening by the incidence cosine.
    ppm = projection.pop("ppm")
    t = ((x0+x1)/len(mask)-1) * projection.pop("tangent")
    projection["pxm"] = round(ppm * np.hypot(1,t).item() * projection["incidence"] / aspect * S/w,3)
    projection["pym"] = round(ppm * S/h,3)
    # A perspective crop of an entire block can be very wide. Sample the
    # square with the largest coverage of visible building pixels. Retain the
    # original pixel proportions for material inference, including mortar lines.
    facade = (wall & projected)[y0:y1,x0:x1].astype(np.float32)
    side = max(6,round(min(facade.shape)*.78))
    density = cv2.boxFilter(facade,-1,(side,side),borderType=cv2.BORDER_CONSTANT)
    ry,rx = np.unravel_index(density.argmax(),density.shape)
    left = a + int(np.clip(rx-side//2,0,w-side)*factor)
    top = b + int(np.clip(ry-side//2,0,h-side)*factor)
    length = int(side*factor)
    patch = img[top:top+length,left:left+length]
    return dict(**projection, box=[x0,y0,x1,y1], support=round(float(support.sum()/projected.sum()),3),
                rgb=cv2.cvtColor(roi, cv2.COLOR_BGR2RGB), gate=gate, patch=cv2.cvtColor(patch,cv2.COLOR_BGR2RGB))
