"""Set up the optional local MeloTTS runtime in the isolated worktree only."""
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen
import subprocess
import sys
import venv

root = Path(__file__).resolve().parent / ".state" / "sound-lab"
runtime = root / "venv"
model = root / "melo-int8"
revision = "a0d5c6a264c0ef92d70d8661d8cc502d79627cd6"
base = f"https://huggingface.co/csukuangfj/vits-melo-tts-zh_en/resolve/{revision}/"
expected = "f085f5079e05f039b800aeb542f5253c26a303211b0c6465d0d9387977855a63"
python = runtime / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
files = [
    "LICENSE", "README.md", "date.fst", "lexicon.txt", "number.fst", "phone.fst",
    "tokens.txt", "dict/README.md", "dict/hmm_model.utf8", "dict/idf.utf8",
    "dict/jieba.dict.utf8", "dict/pos_dict/char_state_tab.utf8",
    "dict/pos_dict/prob_emit.utf8", "dict/pos_dict/prob_start.utf8",
    "dict/pos_dict/prob_trans.utf8", "dict/stop_words.utf8", "dict/user.dict.utf8",
    "model.int8.onnx"
]

if not python.exists():
    venv.create(runtime, with_pip=True)
subprocess.run([str(python), "-m", "pip", "install", "--disable-pip-version-check",
                "sherpa-onnx==2.0.4", "numpy==2.5.5"], check=True)
for name in files:
    target = model / name
    target.parent.mkdir(exist_ok=True, parents=True)
    is_model = name.endswith(".onnx")
    if target.exists() and (not is_model or sha256(target.read_bytes()).hexdigest() == expected):
        continue
    print("Downloading", name, flush=True)
    with urlopen(base + name, timeout=180) as response:
        data = response.read()
    if not data or (is_model and sha256(data).hexdigest() != expected):
        raise ValueError(f"Unexpected file: {name}")
    temp = target.with_suffix(".download")
    temp.write_bytes(data)
    temp.replace(target)
print("Local voice ready")
