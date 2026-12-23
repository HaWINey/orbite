"""Lister un zip (liste <fichier>) ou en écrire un sur la sortie (ecrire, lignes JSON [chemin réel, nom] à l'entrée)."""
import json
import sys
import zipfile

if sys.argv[1] == "liste":
    with zipfile.ZipFile(sys.argv[2]) as z:
        infos = z.infolist()
        print(json.dumps({"n": len(infos), "entrees": [{"nom": i.filename, "taille": i.file_size} for i in infos[:2000]]}))
else:
    # Sans compression : photos, vidéos et PDF le sont déjà, et le serveur reste libre.
    with zipfile.ZipFile(sys.stdout.buffer, "w", zipfile.ZIP_STORED, strict_timestamps=False) as z:
        for ligne in sys.stdin:
            reel, nom = json.loads(ligne)
            try:
                z.write(reel, nom)
            except (FileNotFoundError, PermissionError):
                pass
