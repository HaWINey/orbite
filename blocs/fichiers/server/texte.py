"""Le texte d'un document Word, Excel, PowerPoint, OpenDocument ou texte simple, sur la sortie (400 000 caractères au plus)."""
import html
import re
import sys
import zipfile

MAX = 400_000
UTILE = re.compile(r"^(word/(document|header\d*|footer\d*|footnotes)|xl/(sharedStrings|worksheets/sheet\d+)|ppt/slides/slide\d+|content)\.xml$")


def main(path):
    if re.search(r"\.(txt|md|csv)$", path, re.I):
        with open(path, "rb") as f:
            brut = f.read(MAX * 2)
        try:
            return brut.decode("utf-8", "strict" if len(brut) < MAX * 2 else "ignore")[:MAX]
        except UnicodeDecodeError:
            return brut.decode("latin-1")[:MAX]
    morceaux, n = [], 0
    with zipfile.ZipFile(path) as z:
        for i in z.infolist():
            if n >= MAX or not UTILE.match(i.filename):
                continue
            with z.open(i) as f:
                x = f.read(20_000_000).decode("utf-8", "ignore")
            if "/worksheets/" in i.filename:  # le reste d'une feuille est dans sharedStrings
                t = " ".join(re.findall(r"<(?:v|t)[^>]*>([^<]*)<", x))
            else:
                t = re.sub(r"<[^>]+>", "", re.sub(r"</(?:w:p|a:p|si|text:p|text:h|table:table-cell)>|<w:(?:tab|br)/>", " ", x))
            t = re.sub(r"\s+", " ", html.unescape(t))[: MAX - n]
            n += len(t)
            morceaux.append(t)
    return "\n".join(morceaux)


sys.stdout.buffer.write(main(sys.argv[1]).encode("utf-8", "ignore"))
