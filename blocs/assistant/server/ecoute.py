"""La dictée d'Orbite, sur ce serveur (rien ne sort). Une demande JSON par ligne : {"id", "son", "mots"} -> {"id", "texte"}.

Whisper traite toujours 30 s de son, même pour une phrase. On lui donne une fenêtre plus courte (10 s au moins :
en dessous, il se répète), ce qui rend une phrase environ trois fois plus vite.
"""
import json
import subprocess
import sys
import zlib

import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.tokenizer import Tokenizer
from faster_whisper.transcribe import get_ctranslate2_storage
from faster_whisper.vad import get_speech_timestamps

HZ = 16000
modele = WhisperModel(sys.argv[1], device="cpu", compute_type="int8", cpu_threads=6, local_files_only=True)
jetons = Tokenizer(modele.hf_tokenizer, True, task="transcribe", language="fr")


def lire(chemin):
    r = subprocess.run(["ffmpeg", "-v", "error", "-nostdin", "-i", chemin, "-t", "300", "-ac", "1", "-ar", str(HZ), "-f", "f32le", "-"], capture_output=True, timeout=60)
    if r.returncode:
        raise ValueError("son illisible")
    return np.frombuffer(r.stdout, np.float32)


def vite(son, mots):
    fenetre = max(10.0, len(son) / HZ + 1.5)
    plein = np.concatenate([son, np.zeros(max(0, int(fenetre * HZ) - len(son)), np.float32)])
    f = modele.feature_extractor(plein)[:, : int(fenetre * 100) // 2 * 2]
    code = modele.model.encode(get_ctranslate2_storage(f[None]))
    demande = modele.get_prompt(jetons, jetons.encode(" " + mots) if mots else [], without_timestamps=True)
    r = modele.model.generate(code, [demande], beam_size=1, max_length=440)[0]
    return jetons.decode(r.sequences_ids[0]).strip()


def repete(t):
    b = t.encode()
    return len(b) > 60 and len(b) / len(zlib.compress(b)) > 2.4


def texte(chemin, mots):
    son = lire(chemin)
    dits = get_speech_timestamps(son)
    if not dits:
        return ""
    son = son[max(0, dits[0]["start"] - HZ // 4) : dits[-1]["end"] + HZ // 4]
    if len(son) <= 26 * HZ:
        t = vite(son, mots)
        if not repete(t):
            return t
    s, _ = modele.transcribe(son, language="fr", beam_size=1, vad_filter=True, initial_prompt=mots or None, condition_on_previous_text=False)
    return " ".join(x.text.strip() for x in s).strip()


def dire(x):
    sys.stdout.write(json.dumps(x, ensure_ascii=False) + "\n")
    sys.stdout.flush()


dire({"pret": True})
for ligne in sys.stdin:
    d = json.loads(ligne)
    try:
        dire({"id": d["id"], "texte": texte(d["son"], d.get("mots", ""))})
    except Exception as e:  # une dictée ratée n'arrête pas les suivantes
        dire({"id": d["id"], "erreur": type(e).__name__ + " : " + str(e)[:200]})
