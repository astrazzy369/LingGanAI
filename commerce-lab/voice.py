"""Offline synthesis. Invoked only with a per-project job manifest."""
import json, os, sys, wave
from pathlib import Path
import numpy as np
import sherpa_onnx as sn

manifest = json.loads(Path(sys.argv[1]).read_text(encoding='utf8'))
os.chdir(manifest['model'])
vits = sn.OfflineTtsVitsModelConfig(
    model=manifest['file'], tokens='tokens.txt', lexicon='lexicon.txt',
    dict_dir='dict' if Path('dict').exists() else '')
cfg = sn.OfflineTtsConfig(
    model=sn.OfflineTtsModelConfig(vits=vits, num_threads=2),
    rule_fsts=','.join(f for f in ['phone.fst','date.fst','number.fst'] if Path(f).exists()))
engine = sn.OfflineTts(cfg)
for item in manifest['items']:
    audio = engine.generate(item['text'], sid=0, speed=1.0)
    data = np.asarray(audio.samples)
    if not len(data) or np.max(np.abs(data)) < .001:
        raise ValueError('Empty speech')
    data = data * (.78 / np.max(np.abs(data)))
    indices = np.where(np.abs(data) > .006)[0]
    data = data[max(0, indices[0]-1500):indices[-1]+2800]
    dest = Path(item['path'])
    tmp = dest.with_suffix('.part')
    with wave.open(str(tmp), 'wb') as w:
        w.setparams((1, 2, audio.sample_rate, 0, 'NONE', 'not compressed'))
        w.writeframes((data*32767).astype('<i2').tobytes())
    tmp.replace(dest)
