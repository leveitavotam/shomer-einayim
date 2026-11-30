"""
ייצוא TinyCLIP (מיקרוסופט, MIT) לקובץ ONNX אחד שמוכן לתוסף.

הקלט:  תמונה RGB בטווח 0..1, בגודל 224×224 (אחרי הקטנה לפי הצד הקצר וחיתוך מרכזי – כמו ב-CLIP).
הפלט:  הסתברות אחת: "יש כאן דמות אדם" (סכום ההסתברויות של המשפטים החיוביים מתוך כל המשפטים).

המשפטים קבועים, ולכן מחושבים כאן פעם אחת ונשמרים בתוך הקובץ כקבועים:
בתוסף צריך רק את מקודד התמונה (בלי מקודד הטקסט ובלי טוקנייזר).

נוצרים שני קבצים: float32 ו-int8 (דחיסה דינמית של המשקלים), ו-sample.json לבדיקת התאמה בדפדפן.

שימוש: python tools/tinyclip/export.py --model wkcn/TinyCLIP-ViT-8M-16-Text-3M-YFCC15M --name tinyclip8m --out extension/models
"""
import argparse, json, os, sys

import numpy as np
import torch
import torch.nn as nn

# אותם משפטים כמו ב-bench (tools/benchmark/bench.py), כדי שההשוואה תהיה הוגנת
POS = ['a photo of a person', 'a drawing of a person', 'an illustration of the human body', 'an anatomy diagram of a human',
       'a silhouette of a person', 'a cartoon character', 'a pictogram of a person', 'a woman', 'a man', 'a group of people', 'a face']
NEG = ['a logo', 'an icon', 'a product package', 'food', 'a kitchen utensil', 'a map', 'a chart', 'text', 'a landscape',
       'an animal', 'a building', 'a flag', 'an electronic device', 'an abstract pattern', 'an object']


class PersonHead(nn.Module):
    def __init__(self, model, text_feats, mean, std, n_pos):
        super().__init__()
        self.vision = model.vision_model
        self.proj = model.visual_projection
        self.register_buffer('text', text_feats)                     # [N, D], מנורמל
        self.register_buffer('scale', model.logit_scale.detach().exp())
        self.register_buffer('mean', torch.tensor(mean, dtype=torch.float32).view(1, 3, 1, 1))
        self.register_buffer('std', torch.tensor(std, dtype=torch.float32).view(1, 3, 1, 1))
        self.n_pos = n_pos

    def forward(self, x):
        x = (x - self.mean) / self.std
        f = self.proj(self.vision(pixel_values=x).pooler_output)
        f = f / f.norm(dim=-1, keepdim=True)
        p = (self.scale * f @ self.text.t()).softmax(-1)
        return p[:, :self.n_pos].sum(-1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--model', required=True)
    ap.add_argument('--name', required=True)
    ap.add_argument('--out', default='extension/models')
    a = ap.parse_args()

    from transformers import CLIPModel, CLIPProcessor
    model = CLIPModel.from_pretrained(a.model).eval()
    proc = CLIPProcessor.from_pretrained(a.model)
    cs = proc.image_processor.crop_size            # dict / SizeDict / int, לפי גרסת transformers
    size = getattr(cs, 'height', None) or (cs.get('height') if hasattr(cs, 'get') else None) or (cs if isinstance(cs, int) else 224)
    size = int(size)
    with torch.no_grad():
        tok = proc.tokenizer(POS + NEG, return_tensors='pt', padding=True)
        t = model.text_projection(model.text_model(**tok).pooler_output)
        t = t / t.norm(dim=-1, keepdim=True)
    head = PersonHead(model, t, proc.image_processor.image_mean, proc.image_processor.image_std, len(POS)).eval()

    os.makedirs(a.out, exist_ok=True)
    fp32 = os.path.join(a.out, f'{a.name}_fp32.onnx')
    int8 = os.path.join(a.out, f'{a.name}_int8.onnx')
    dummy = torch.rand(1, 3, size, size)
    kw = dict(input_names=['image'], output_names=['p_person'], dynamic_axes={'image': {0: 'n'}, 'p_person': {0: 'n'}}, opset_version=17)
    try:
        torch.onnx.export(head, dummy, fp32, dynamo=False, **kw)
    except TypeError:
        torch.onnx.export(head, dummy, fp32, **kw)

    from onnxruntime.quantization import quantize_dynamic, QuantType
    quantize_dynamic(fp32, int8, weight_type=QuantType.QInt8)

    # בדיקת התאמה: אותו קלט ← אותה תוצאה ב-PyTorch, ב-ONNX ובדפדפן (tools/tinyclip/browser-bench.mjs)
    import onnxruntime as ort
    rng = np.random.default_rng(0)
    x = rng.random((1, 3, size, size), dtype=np.float32)
    with torch.no_grad():
        ref = float(head(torch.from_numpy(x))[0])
    res = {'model': a.model, 'size': size, 'torch': ref,
           'mb_fp32': round(os.path.getsize(fp32) / 1e6, 1), 'mb_int8': round(os.path.getsize(int8) / 1e6, 1)}
    for k, path in (('fp32', fp32), ('int8', int8)):
        s = ort.InferenceSession(path, providers=['CPUExecutionProvider'])
        res['onnx_' + k] = float(s.run(None, {'image': x})[0][0])
    json.dump({**res, 'input_seed': 0}, open(os.path.join(a.out, f'{a.name}_sample.json'), 'w'), indent=1)
    np.save(os.path.join(a.out, f'{a.name}_sample_input.npy'), x)
    x.tofile(os.path.join(a.out, f'{a.name}_sample_input.f32'))
    print(json.dumps(res))
    if abs(res['onnx_fp32'] - ref) > 1e-3:
        sys.exit('fp32 ONNX does not match PyTorch')


if __name__ == '__main__':
    main()
