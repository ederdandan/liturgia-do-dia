"""
Gera data/catecismo-citacoes.json: para cada capítulo bíblico, os parágrafos do
Catecismo da Igreja Católica que o citam e os versículos citados (sem o texto).

Fonte: catechism_by_chapter.json do projeto catechism-cross-reference. O texto dos
parágrafos não fica aqui: é lido em tempo de execução do Conversando com o Catecismo.

Uso, a partir da raiz do projeto (só biblioteca padrão do Python):
    python tools/build_catecismo.py

Saída: { "Lc/1": [[parágrafo, [versículos], "Lc 1, 37-38"], ...], ... }
       versículos vazios = capítulo citado inteiro. Chaves com a abreviatura da CNBB.
"""

import json
import re
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
SAIDA = RAIZ / "data" / "catecismo-citacoes.json"
URL = ("https://raw.githubusercontent.com/ederdandan/catechism-cross-reference/"
       "main/etl/output/catechism_by_chapter.json")

# Abreviaturas do Catecismo (Portugal) que diferem das da CNBB, usadas pela Liturgia API
PARA_CNBB = {"Heb": "Hb", "Act": "At", "Job": "Jó", "Sir": "Eclo", "2 Mac": "2Mc",
             "1 Pe": "1Pd", "2 Pe": "2Pd"}


def cnbb(abrev):
    return PARA_CNBB.get(abrev) or re.sub(r"^(\d)\s+", r"\1", abrev)  # "1 Cor" → "1Cor"


def main():
    with urllib.request.urlopen(URL) as r:
        capitulos = json.load(r)
    saida = {}
    for c in capitulos:
        saida[f"{cnbb(c['abbreviation'])}/{c['chapter']}"] = [
            [p["paragraph"], p["verses"], p["ref"]] for p in c["catechism_paragraphs"]
        ]
    SAIDA.write_text(json.dumps(saida, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    total = sum(len(v) for v in saida.values())
    print(f"{SAIDA.relative_to(RAIZ)}: {len(saida)} capítulos, {total} citações, "
          f"{SAIDA.stat().st_size // 1024} KB")


if __name__ == "__main__":
    main()
