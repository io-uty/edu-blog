"""PPTX(그림 + 글상자로만 된 1080 정사각 카드뉴스)를 import_templates.py 가 읽는 레이어 폴더로 푼다.
실행: python3 -I scripts/assets/pptx_layers.py <pptx 폴더> <출력 폴더>
- 출력: <출력>/<덱>/deck.json, <덱>/slide-NN/layers.json + 그림 파일. 덱 이름은 파일 앞 번호(143168_수능 영어 특강.pptx → 143168).
- 원본 pptx 는 읽기만 한다. 도형(벡터)·표는 없다고 보고 건너뛴다(이 폴더의 덱은 그림·글상자뿐).
- INACTIVE: 학원 블로그와 관계없는 덱(공부 관련 에셋만 남긴 기존 결정을 따름). import 뒤 is_active=false 로 둔다.
"""
import json
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "p": "http://schemas.openxmlformats.org/presentationml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
}
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship"
SIZE = 1080

# 공부·학원 안내와 관계없는 주제(마약·반려견·성교육·산불·환경·다문화·복지 등)
INACTIVE = {
    "143665", "143666", "143667", "143668", "144176", "144177", "147908",  # 마약
    "145074", "145075", "145078", "145079", "145144", "145813", "145814",  # 산불·환경·근로자·안전 캠페인
    "146225", "146228", "146229", "146567", "146569", "146571", "147743",  # 다문화·독도·여름 놀이·업무 생산성
    "148472", "148473", "148474", "148475", "148476",  # 펫티켓
    "148895", "148896", "148897", "148898", "148899", "151352",  # 성교육·장애인 정책
}


def emu(v, scale):
    return int(v) / scale


def xfrm_box(x, tf):
    """<a:xfrm> → 1080 기준 상자. tf: 그룹 좌표 변환(ox, oy, sx, sy, cx0, cy0)"""
    off, ext = x.find("a:off", NS), x.find("a:ext", NS)
    ox, oy, sx, sy, cx0, cy0 = tf
    bx = ox + (int(off.get("x")) - cx0) * sx
    by = oy + (int(off.get("y")) - cy0) * sy
    b = {"x": bx, "y": by, "w": int(ext.get("cx")) * sx, "h": int(ext.get("cy")) * sy}
    if x.get("rot"):
        b["rot"] = round(int(x.get("rot")) / 60000, 2)
    return b


def runs_of(sp):
    out = []
    paras = sp.findall(".//a:p", NS)
    for i, p in enumerate(paras):
        for el in p:
            tag = el.tag.split("}")[1]
            if tag == "br" and out:
                out[-1]["text"] += "\n"
            if tag != "r":
                continue
            rp = el.find("a:rPr", NS)
            t = (el.findtext("a:t", "", NS) or "").replace("\t", " ")
            clr = rp.find("a:solidFill/a:srgbClr", NS) if rp is not None else None
            font = rp.find("a:latin", NS) if rp is not None else None
            out.append({
                "text": t,
                "size_pt": int(rp.get("sz", "1800")) / 100 if rp is not None else 18,
                "color": "#" + (clr.get("val") if clr is not None else "000000").lower(),
                "font": font.get("typeface") if font is not None else "",
            })
        if out and i < len(paras) - 1:
            out[-1]["text"] += "\n"
    return out


def walk(tree, tf, rels, z, out):
    for el in tree:
        tag = el.tag.split("}")[1]
        if tag == "pic":
            rid = el.find(".//a:blip", NS).get(f"{{{NS['r']}}}embed")
            out.append({"z": z[0], "type": "image", "media": rels[rid], "box": xfrm_box(el.find("p:spPr/a:xfrm", NS), tf)})
            z[0] += 1
        elif tag == "sp" and el.find("p:txBody", NS) is not None and el.find("p:spPr/a:xfrm", NS) is not None:
            runs = runs_of(el)
            if "".join(r["text"] for r in runs).strip():
                out.append({"z": z[0], "type": "text", "box": xfrm_box(el.find("p:spPr/a:xfrm", NS), tf), "text": runs})
                z[0] += 1
        elif tag == "grpSp":
            x = el.find("p:grpSpPr/a:xfrm", NS)
            o, e, co, ce = (x.find(f"a:{k}", NS) for k in ("off", "ext", "chOff", "chExt"))
            ox, oy, sx, sy, cx0, cy0 = tf
            kx = int(e.get("cx")) / max(1, int(ce.get("cx")))
            ky = int(e.get("cy")) / max(1, int(ce.get("cy")))
            child = (ox + (int(o.get("x")) - cx0) * sx, oy + (int(o.get("y")) - cy0) * sy, sx * kx, sy * ky, int(co.get("x")), int(co.get("y")))
            walk(el, child, rels, z, out)


def convert(path, dest):
    with zipfile.ZipFile(path) as zf:
        pres = ET.fromstring(zf.read("ppt/presentation.xml"))
        cx = int(pres.find("p:sldSz", NS).get("cx"))
        scale = cx / SIZE
        prel = {r.get("Id"): r.get("Target") for r in ET.fromstring(zf.read("ppt/_rels/presentation.xml.rels")).iter(REL)}
        order = [prel[s.get(f"{{{NS['r']}}}id")] for s in pres.findall("p:sldIdLst/p:sldId", NS)]
        slides = []
        for n, target in enumerate(order, 1):
            name = "ppt/" + target.lstrip("/").removeprefix("ppt/")
            rels_path = name.replace("slides/", "slides/_rels/") + ".rels"
            rels = {r.get("Id"): os.path.normpath(os.path.join(os.path.dirname(name), r.get("Target"))) for r in ET.fromstring(zf.read(rels_path)).iter(REL)}
            layers = []
            walk(ET.fromstring(zf.read(name)).find("p:cSld/p:spTree", NS), (0, 0, 1 / scale, 1 / scale, 0, 0), rels, [1], layers)
            sdir = os.path.join(dest, f"slide-{n:02d}")
            os.makedirs(sdir, exist_ok=True)
            for l in layers:
                l["box"] = {k: round(v, 1) for k, v in l["box"].items()}
                if l["type"] == "image":
                    media = l.pop("media")
                    l["file"] = f"{n:02d}_img_{l['z']}{os.path.splitext(media)[1]}"
                    with open(os.path.join(sdir, l["file"]), "wb") as f:
                        f.write(zf.read(media))
            json.dump(layers, open(os.path.join(sdir, "layers.json"), "w"), ensure_ascii=False)
            slides.append({"n": n})
        return slides


def main():
    src, out = sys.argv[1], sys.argv[2]
    for fn in sorted(os.listdir(src)):
        m = re.match(r"(\d+)_(.+)\.pptx$", fn)
        if not m:
            continue
        deck = m.group(1)
        dest = os.path.join(out, deck)
        slides = convert(os.path.join(src, fn), dest)
        json.dump({"title": m.group(2), "active": deck not in INACTIVE, "slides": slides}, open(os.path.join(dest, "deck.json"), "w"), ensure_ascii=False)
        print(f"{deck} {m.group(2)}: 슬라이드 {len(slides)}장{'' if deck not in INACTIVE else ' (비활성)'}")


if __name__ == "__main__":
    main()
