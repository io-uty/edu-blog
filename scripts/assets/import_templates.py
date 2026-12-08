"""디자인 에셋 슬라이드(PPTX 레이어 추출본)를 카드뉴스 템플릿으로 가져온다.
실행: set -a; . ./.env.local; set +a; python3 -I scripts/assets/import_templates.py <getty 폴더> [--dry-run]   (Pillow 필요)
- 원본 파일은 옮기거나 지우지 않는다. 이미지 레이어는 내용(sha256)마다 한 번만 Storage(assets/tpl/)에 올린다.
- 글자 레이어는 글 내용으로 채울 자리(title/eyebrow/sub/body)로 바꾼다. 원래 문구는 미리보기에만 쓴다.
- 글자 레이어가 12개를 넘는 슬라이드(표·인포그래픽)는 글 내용으로 채울 수 없어 제외한다.
"""
import hashlib
import io
import json
import os
import re
import sys
import urllib.parse
import urllib.request

from PIL import Image, ImageDraw, ImageFont

ROOT = next(a for a in sys.argv[1:] if not a.startswith("--"))
DRY = "--dry-run" in sys.argv
URL = os.environ["NEXT_PUBLIC_SUPABASE_URL"]
KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
BUCKET = "assets"
MAX_TEXTS = 12
PREVIEW = 360
FONT = "/System/Library/Fonts/AppleSDGothicNeo.ttc"
# 글자가 그려진 그림 레이어(sha256): 글자는 글자 레이어로만 채운다. 마이그레이션 20261208000001 과 같은 목록
TEXT_IMAGES = {
    "0a293dd2a602d41c3b94a0733169455b3b4a68d41789fd8aafd4eef9ba720b81",
    "0c136cee55e9644913c44b86ddd25e59147ab6642dfa2450eff58589a5f0b97e",
    "1a98435f31f2430d684e7e4397ac7e4e37bd6c0f96e5f2dbe62018e88ff95f3c",
    "2be9010d399ff059d517eb0b0b9102d05f92be70bb88bca6ddaf734ec4b7ddaa",
    "42ceb9a4a9ce752e239c821664ac237532a3bb1b48c4e0bb0baf6ee0de4040bd",
    "561462a24acd9cec5ce9fd65ca09bb63a4053e081f8906e958118c56f4b72f7a",
    "6b8262d65f031de6311e66eaf8eb9f9fdfacb8f843ea113c65620f9c331a342c",
    "7331c1f1be30be88b21d987c2f8741eed14f92dd7c12037ef09314ed6e8cb9d0",
    "873748d6ec9121ade3d6fb145b87567169da92ab6790c99bc9424d59cbc032ad",
    "8f7639d24ec366e19854e6b4624726250eddfd16245cffdb1dc98273b4d1146c",
    "9ca19677067d1093a81f3da751f63377b6d779c365dba709574d491ac9816f05",
    "9f582d367073ad70a5713b2b2eefbee9589f556cd1cde5ddf345ce294252dd89",
    "a0dbf00ffe231e0d2e8ad00e3ce7da4a0a67acf13187d8124f19d2f8ff8cc28e",
    "ad5a434080260673cdd9ae0e57f42fbc16dc180fe7d94a904e064763599d558a",
    "b28461d14c7d1a3974c58d1e9124df8af86b26c1dba83867d9b79f55ef19efd8",
    "65b145227610883ec043b1fb2599dbabc7d85770603a05598cd763506bfa6afe",
}
BOLD = re.compile(r"(bold|black|heavy|aggro|dangdanghae|gmarket|(^|[-_])b$|ttf-b|otf-b|eb$|xb$)", re.I)


def req(method, path, data=None, headers=None):
    h = {"Authorization": f"Bearer {KEY}", "apikey": KEY, **(headers or {})}
    r = urllib.request.Request(URL + path, data=data, method=method, headers=h)
    with urllib.request.urlopen(r, timeout=60) as res:
        return res.read()


def upload(path, data, ctype):
    if DRY:
        return
    req("POST", f"/storage/v1/object/{BUCKET}/{urllib.parse.quote(path)}", data, {"Content-Type": ctype, "x-upsert": "true"})


def public(path):
    return f"{URL}/storage/v1/object/public/{BUCKET}/{urllib.parse.quote(path)}"


def roles(texts):
    """글자 레이어 → 채울 자리. 가장 큰 글자 무리는 제목, 제목 위 작은 글은 머리말, 그 아래 가장 큰 글은 부제, 나머지는 본문(위→아래)."""
    if not texts:
        return
    top = max(t["pt"] for t in texts)
    title = sorted([t for t in texts if t["pt"] >= top * 0.8], key=lambda t: (t["box"]["y"], t["box"]["x"]))
    for i, t in enumerate(title):
        t["role"], t["idx"] = "title", i
    rest = [t for t in texts if "role" not in t]
    above = sorted([t for t in rest if t["box"]["y"] + t["box"]["h"] <= title[0]["box"]["y"] + 4], key=lambda t: -t["box"]["y"])
    if above:
        above[0]["role"], above[0]["idx"] = "eyebrow", 0
    below = [t for t in rest if "role" not in t and t["box"]["y"] >= title[-1]["box"]["y"]]
    if below:
        sub = max(below, key=lambda t: (t["pt"], -t["box"]["y"]))
        sub["role"], sub["idx"] = "sub", 0
    body = sorted([t for t in texts if "role" not in t], key=lambda t: (round(t["box"]["y"] / 20), t["box"]["x"]))
    for i, t in enumerate(body):
        t["role"], t["idx"] = "body", i


def main():
    uploaded, rows, skipped, inactive = {}, [], 0, []
    font_cache = {}
    for deck in sorted(os.listdir(ROOT)):
        dp = os.path.join(ROOT, deck, "deck.json")
        if not os.path.exists(dp):
            continue
        meta = json.load(open(dp))
        if meta.get("active") is False:  # pptx_layers.py 가 공부와 관계없다고 표시한 덱
            inactive.append(deck)
        for s in meta["slides"]:
            sdir = os.path.join(ROOT, deck, f"slide-{s['n']:02d}")
            lp = os.path.join(sdir, "layers.json")
            if not os.path.exists(lp):
                continue
            layers = sorted(json.load(open(lp)), key=lambda l: l["z"])
            texts = []
            for l in layers:
                if l["type"] != "text":
                    continue
                runs = l.get("text") or []
                raw = "".join(r["text"] for r in runs)
                if not raw.strip():
                    continue
                lines = max(1, raw.strip().count("\n") + 1)
                b = l["box"]
                texts.append({
                    "z": l["z"], "type": "text", "box": b, "raw": raw.strip(), "pt": max(r["size_pt"] for r in runs),
                    "px": round(b["h"] / lines * 0.78, 1), "color": runs[0]["color"], "bold": bool(BOLD.search(runs[0]["font"] or "")),
                    "align": "center" if abs(b["x"] + b["w"] / 2 - 540) < 30 else "left", "font": runs[0]["font"] or "",
                })
            if len(texts) > MAX_TEXTS or not texts:
                skipped += 1
                continue
            roles(texts)
            out_layers, prev = [], Image.new("RGBA", (1080, 1080), "white")
            for l in layers:
                if l["type"] == "image":
                    fp = os.path.join(sdir, l["file"])
                    buf = open(fp, "rb").read()
                    sha = hashlib.sha256(buf).hexdigest()
                    if sha in TEXT_IMAGES:
                        continue
                    ext = "png" if buf[:4] == b"\x89PNG" else "jpg"
                    path = f"tpl/{sha}.{ext}"
                    if sha not in uploaded:
                        upload(path, buf, "image/png" if ext == "png" else "image/jpeg")
                        uploaded[sha] = path
                    b = l["box"]
                    out_layers.append({"z": l["z"], "type": "image", "url": public(uploaded[sha]), "box": b})
                    im = Image.open(io.BytesIO(buf)).convert("RGBA").resize((max(1, round(b["w"])), max(1, round(b["h"]))))
                    prev.alpha_composite(im, (round(b["x"]), round(b["y"])))
                else:
                    t = next((t for t in texts if t["z"] == l["z"]), None)
                    if not t:
                        continue
                    out_layers.append({k: t[k] for k in ("z", "type", "box", "px", "color", "bold", "align", "role", "idx", "font", "raw")})
                    # 미리보기에는 원래 문구를 비슷한 글꼴로 그린다
                    size = max(8, int(t["px"]))
                    f = font_cache.setdefault(size, ImageFont.truetype(FONT, size, index=6 if t["bold"] else 2))
                    d = ImageDraw.Draw(prev)
                    x = t["box"]["x"] + (t["box"]["w"] / 2 if t["align"] == "center" else 0)
                    d.multiline_text((x, t["box"]["y"]), t["raw"], font=f, fill=t["color"], anchor="ma" if t["align"] == "center" else "la", spacing=4)
            tid = f"{deck}/{s['n']:02d}"
            pbuf = io.BytesIO()
            prev.convert("RGB").resize((PREVIEW, PREVIEW)).save(pbuf, "JPEG", quality=82)
            # Storage 키는 ASCII 로(덱 이름에 한글이 있을 수 있다)
            ppath = f"tpl/preview/{hashlib.sha1(deck.encode()).hexdigest()[:10]}-{s['n']:02d}.jpg"
            upload(ppath, pbuf.getvalue(), "image/jpeg")
            rows.append({"id": tid, "deck": deck, "slide_no": s["n"], "layers": out_layers, "text_count": len(texts), "preview_url": public(ppath)})
    print(f"템플릿 {len(rows)}개, 제외(글자 레이어 {MAX_TEXTS}개 초과) {skipped}개, 이미지 레이어 업로드 {len(uploaded)}개")
    if DRY:
        return
    for i in range(0, len(rows), 50):
        req("POST", "/rest/v1/card_templates?on_conflict=id", json.dumps(rows[i:i + 50]).encode(), {"Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=minimal"})
    if inactive:
        decks = ",".join(urllib.parse.quote(f'"{d}"') for d in inactive)
        req("PATCH", f"/rest/v1/card_templates?deck=in.({decks})", json.dumps({"is_active": False}).encode(), {"Content-Type": "application/json", "Prefer": "return=minimal"})
    print(f"저장 완료(비활성 덱 {len(inactive)}개)")


if __name__ == "__main__":
    main()
