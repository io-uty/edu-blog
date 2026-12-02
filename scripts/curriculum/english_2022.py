"""2022 개정 영어과 교육과정(초3~중3) 공식 원문 → 시드 JSON → SQL.

원문: 교육부 고시 제2022-33호 [별책 14] 영어과 교육과정(국가교육위원회 고시 제2024-3호 일부개정 포함), NCIC 배포본.
  HWP: 문단이 그대로 남아 있어 성취기준·해설·고려사항·어휘·언어 형식 문장은 여기서 읽는다(PDF 줄바꿈의 띄어쓰기 손실 방지).
  PDF: 언어 형식 표의 '학습 시작 권장 학교급(초/중/고)' 칸 위치와 쪽 번호만 읽는다.

사용:
  python -I english_2022.py build <hwp> <pdf> <out.json>   # pip install olefile==0.47 pdfplumber==0.11.4
  python -I english_2022.py sql <in.json> > seed.sql       # 표준 라이브러리만
"""
import json
import re
import struct
import sys
import zlib
from datetime import datetime, timezone

NCIC = "https://ncic.re.kr/inv/org/download.do?orgType=ogi4"
HWP_URL = f"{NCIC}&year=2024&seq=10003996"
PDF_URL = f"{NCIC}&year=2024&seq=10004085"
ROLLOUT_URL = "https://www.law.go.kr/flDownload.do?flSeq=143731563"  # 국가교육위원회 고시 제2024-3호 부칙
BANDS = {
    "[초등학교 3∼4학년]": ("elementary", 3, 4),
    "[초등학교 5∼6학년]": ("elementary", 5, 6),
    "[중학교 1∼3학년]": ("middle", 1, 3),
}
# 부칙 1: 2025-03-01 초1~4·중1 / 2026-03-01 초5·6·중2 / 2027-03-01 중3
ROLLOUT = {("elementary", 3): "2025-03-01", ("elementary", 4): "2025-03-01", ("elementary", 5): "2026-03-01",
           ("elementary", 6): "2026-03-01", ("middle", 1): "2025-03-01", ("middle", 2): "2026-03-01", ("middle", 3): "2027-03-01"}
WORD_COUNTS = {("elementary", 3): "초등학교 3∼4학년 300단어 이내", ("elementary", 5): "초등학교 5∼6학년 300단어 이내",
               ("middle", 1): "중학교 1∼3학년 1,500단어 이내"}
CODE = re.compile(r"^\[(\d영0\d-\d\d)\]\s*(.+)$")


def hwp_paragraphs(path):
    import olefile
    o = olefile.OleFileIO(path)
    compressed = struct.unpack("<I", o.openstream("FileHeader").read()[36:40])[0] & 1
    out = []
    for s in sorted((s for s in o.listdir() if s[0] == "BodyText"), key=lambda s: int(s[1][7:])):
        data = o.openstream(s).read()
        if compressed:
            data = zlib.decompress(data, -15)
        i = 0
        while i < len(data):
            h = struct.unpack("<I", data[i:i + 4])[0]
            tag, size = h & 0x3FF, (h >> 20) & 0xFFF
            i += 4
            if size == 0xFFF:
                size = struct.unpack("<I", data[i:i + 4])[0]
                i += 4
            if tag == 67:  # HWPTAG_PARA_TEXT (UTF-16LE, 제어 문자는 건너뜀)
                raw, j, chars = data[i:i + size], 0, []
                while j < len(raw):
                    c = struct.unpack("<H", raw[j:j + 2])[0]
                    if c < 32:
                        j += 16 if c in (1, 2, 3, 4, 5, 6, 7, 8, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23) else 2
                        continue
                    chars.append(chr(c))
                    j += 2
                out.append("".join(chars))
            i += size
    return out


def squash(s):
    return re.sub(r"\s+", "", s)


def read_pdf(pdf):
    """쪽별 글자(띄어쓰기 제거, 쪽 번호 찾기용)와 [별표 4] ● 위치로 읽은 학교급 목록"""
    import pdfplumber
    with pdfplumber.open(pdf) as doc:
        pages = [(p.extract_text() or "") for p in doc.pages]
        squashed = [squash(t) for t in pages]
        start4 = next(i for i, t in enumerate(pages) if "[별표 4] 의사소통에 필요한 언어 형식" in t)
        # 언어 형식 표의 ● 위치 → 학교급(쪽 머리의 '초/중/고' 글자 x 좌표로 칸을 나눈다)
        dots = []
        for pi in range(start4, len(doc.pages)):
            chars = doc.pages[pi].chars
            heads = {c["text"]: c["x0"] for c in chars if c["text"] in "초중고" and c["top"] < 140}
            cols = sorted((x, k) for k, x in heads.items()) or [(401, "초"), (433, "중"), (464, "고")]
            # 범례 줄("※ ● 표시는 …")의 ●는 표 칸 밖(왼쪽)에 있으므로 뺀다
            marks = (c for c in chars if c["text"] == "●" and c["x0"] > cols[0][0] - 25)
            for c in sorted(marks, key=lambda c: (c["top"], c["x0"])):
                dots.append(min(cols, key=lambda col: abs(col[0] - c["x0"]))[1])
    return squashed, dots


def build(hwp, pdf, out):
    paras = [p.rstrip() for p in hwp_paragraphs(hwp)]
    squashed, dots = read_pdf(pdf)

    def page_of(text, after=0):
        key = squash(text)[:40]
        return next((i + 1 for i in range(after, len(squashed)) if key in squashed[i]), None)

    # ── 성취기준·해설·고려사항(공통 교육과정 '나. 성취기준' ~ '3. 교수⋅학습 및 평가') ──
    i0 = paras.index("나. 성취기준")
    i1 = next(i for i in range(i0, len(paras)) if paras[i].startswith("3. 교수⋅학습 및 평가"))
    i2 = next(i for i in range(i1, len(paras)) if paras[i].strip() == "선택 중심 교육과정")
    subjects, band, domain, mode = {}, None, None, None
    for p in paras[i0 + 1:i1]:
        t = p.strip().lstrip("•").strip()
        if not t:
            continue
        if t in BANDS:
            band = BANDS[t]
            subjects[band] = {"standards": [], "guides": []}
            continue
        m = re.match(r"^\((\d)\)\s*(이해|표현)$", t)
        if m:
            domain, mode = m.group(2), "standard"
            continue
        if t == "(가) 성취기준 해설":
            mode = "commentary"
            continue
        if t.startswith("(나) 성취기준 적용 시 고려"):
            mode = "consideration"
            continue
        s = subjects[band]
        m = CODE.match(t)
        if mode == "standard":
            assert m, f"성취기준 형식이 아닌 줄: {t[:60]}"
            s["standards"].append({"code": f"[{m.group(1)}]", "domain": domain, "text": m.group(2).strip(), "commentary": None})
        elif mode == "commentary":
            if m:
                std = next(x for x in s["standards"] if x["code"] == f"[{m.group(1)}]")
                std["commentary"] = m.group(2).strip()
            else:  # 해설이 여러 문단이면 이어 붙인다
                std["commentary"] += "\n" + t
        else:
            s["guides"].append({"domain": domain, "kind": "consideration", "content": t})

    # 교수⋅학습 및 평가: 학년군 공통이므로 세 학년군 모두에 붙인다
    common, kind = [], None
    for p in paras[i1 + 1:i2]:
        t = p.strip()
        if t.startswith("가. 교수"):
            kind = "teaching"
        elif t.startswith("나. 평가"):
            kind = "evaluation"
        elif re.match(r"^\([가-힣]\)\s", t):
            common.append({"domain": None, "kind": kind, "content": t})

    vocab, forms = appendix(paras, dots)

    hwp_text = "\n".join(paras)
    for key, phrase in WORD_COUNTS.items():
        assert squash(phrase) in squash(hwp_text), f"학습 어휘 수 문구 없음: {phrase}"

    result = {
        "version": {
            "code": "KR-2022", "name": "2022 개정 교육과정", "revision_year": 2022, "data_version": 1,
            "notice_no": "교육부 고시 제2022-33호 (국가교육위원회 고시 제2024-3호 일부개정 포함)",
            "source_url": PDF_URL, "collected_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        },
        "subject_source": {"title": "[별책 14] 영어과 교육과정", "hwp_url": HWP_URL, "pdf_url": PDF_URL, "rollout_url": ROLLOUT_URL},
        "subjects": [],
    }
    for (level, g0, g1), s in subjects.items():
        def keep(f):
            return f["level"] == level
        for x in s["standards"]:
            x["page"] = page_of(x["text"])
        for g in s["guides"] + common:
            g["page"] = page_of(g["content"])
        result["subjects"].append({
            "school_level": level, "grade_from": g0, "grade_to": g1, "subject_name": "영어",
            "grades": [{"grade": g, "effective_from": ROLLOUT[(level, g)]} for g in range(g0, g1 + 1)],
            "standards": s["standards"],
            "guides": s["guides"] + common,
            "word_count": WORD_COUNTS[(level, g0)],
            # 초등 권장(*) 어휘는 초등 두 학년군, 중·고 공통 권장(**)은 중학교에 붙인다(나머지는 고등 선택 과목용이라 제외)
            "vocabulary": [v for v in vocab if v["stars"] == (1 if level == "elementary" else 2)],
            "language_forms": [f for f in forms if keep(f)],
        })
    json.dump(result, open(out, "w"), ensure_ascii=False, indent=1)
    stars = {n: sum(v["stars"] == n for v in vocab) for n in (0, 1, 2)}
    print(json.dumps({
        "standards": {f"{s['school_level']}{s['grade_from']}-{s['grade_to']}": len(s["standards"]) for s in result["subjects"]},
        "commentaries": sum(1 for s in result["subjects"] for x in s["standards"] if x["commentary"]),
        "considerations": sum(1 for s in result["subjects"] for g in s["guides"] if g["kind"] == "consideration"),
        "teaching_evaluation": len(common), "vocab_total": len(vocab), "vocab_by_stars": stars,
        "language_forms": {lv: sum(f["level"] == lv for f in forms) for lv in ("elementary", "middle", "high")},
        "missing_pages": sum(1 for s in result["subjects"] for x in s["standards"] if not x["page"]),
    }, ensure_ascii=False))


def appendix(paras, dots):
    """[별표 3] 기본 어휘와 [별표 4] 언어 형식(문장은 HWP, 학교급은 PDF 의 ● 위치)."""
    # ── [별표 3] 기본 어휘 ──
    v0 = paras.index("기본 어휘 목록")
    v1 = next(i for i in range(v0, len(paras)) if paras[i].startswith("[별표 4]"))
    entries = []
    for p in paras[v0 + 1:v1]:
        t = p.strip()
        if not t or re.fullmatch(r"[A-Z]", t):
            continue
        # 파생형 괄호가 다음 문단으로 넘어간 경우("consume** (consumer," + "consumption)") 앞 항목에 붙인다
        if entries and (entries[-1].count("(") > entries[-1].count(")") or t.startswith("(")):
            entries[-1] += " " + t
        else:
            entries.append(t)
    vocab = []
    for t in entries:
        m = re.fullmatch(r"(.+?)(\*{1,2})?\s*(\((.+)\))?", t)
        word = re.sub(r"\s+", " ", m.group(1).replace("*", "")).strip()  # 'advertize** / advertise**' → 'advertize / advertise'
        vocab.append({"word": word, "stars": len(m.group(2) or ""), "derived": m.group(4)})

    # ── [별표 4] 언어 형식: 문장은 HWP, 학교급은 PDF 의 ● 위치(같은 순서) ──
    forms, category, prev = [], None, None
    lines = [p.strip() for p in paras[v1 + 1:] if p.strip()]
    for k, t in enumerate(lines):
        if re.fullmatch(r"\d+\.", t):
            category = lines[k + 1]
            continue
        if t == "●":
            forms.append({"category": category, "sentence": prev})
        prev = t
    assert len(forms) == len(dots), f"언어 형식 문장 {len(forms)}개 ≠ PDF ● {len(dots)}개"
    for f, lv in zip(forms, dots):
        f["level"] = {"초": "elementary", "중": "middle", "고": "high"}[lv]
    return vocab, forms

def q(v):
    if v is None:
        return "null"
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def sql(path):
    d = json.load(open(path))
    v, src = d["version"], d["subject_source"]
    o = ["-- 생성: scripts/curriculum/english_2022.py sql (손으로 고치지 말 것). 같은 code·data_version 이 있으면 아무것도 넣지 않는다.",
         "do $seed$", "declare ver uuid; sub uuid; un uuid; st uuid;", "begin",
         f"  if exists (select 1 from curriculum_versions where code = {q(v['code'])} and data_version = {v['data_version']}) then",
         "    raise notice '이미 적재됨: 건너뜀'; return;", "  end if;",
         "  insert into curriculum_versions (code, name, revision_year, notice_no, source_url, collected_at, data_version, status)",
         f"    values ({q(v['code'])}, {q(v['name'])}, {v['revision_year']}, {q(v['notice_no'])}, {q(v['source_url'])}, {q(v['collected_at'])}, {v['data_version']}, 'active') returning id into ver;"]
    for s in d["subjects"]:
        o.append("  insert into curriculum_subjects (curriculum_version_id, school_level, grade_from, grade_to, subject_name, source_url, source_title)")
        o.append(f"    values (ver, {q(s['school_level'])}, {s['grade_from']}, {s['grade_to']}, {q(s['subject_name'])}, {q(src['pdf_url'])}, {q(src['title'])}) returning id into sub;")
        for g in s["grades"]:
            o.append(f"  insert into curriculum_subject_grades values (sub, {g['grade']}, {q(g['effective_from'])}, null, {q(src['rollout_url'])});")
        for n, domain in enumerate(("이해", "표현")):
            o.append(f"  insert into curriculum_units (subject_id, domain, unit_name, sort) values (sub, {q(domain)}, {q(domain)}, {n}) returning id into un;")
            for k, x in enumerate(x for x in s["standards"] if x["domain"] == domain):
                o.append("  insert into achievement_standards (unit_id, standard_code, original_text, official_commentary, source_url, source_page, sort)")
                o.append(f"    values (un, {q(x['code'])}, {q(x['text'])}, {q(x['commentary'])}, {q(src['pdf_url'])}, {q(x['page'])}, {k});")
        for g in s["guides"]:
            o.append("  insert into evaluation_guides (subject_id, domain, kind, content, source_url, source_page)")
            o.append(f"    values (sub, {q(g['domain'])}, {q(g['kind'])}, {q(g['content'])}, {q(src['pdf_url'])}, {q(g['page'])});")
        o.append(f"  insert into learning_elements (subject_id, element_type, element_name, description, source_url) values (sub, 'content', '학습 어휘 수', {q(s['word_count'])}, {q(src['pdf_url'])});")
        tag = "초등학교 권장 어휘(*)" if s["school_level"] == "elementary" else "중학교·고등학교 공통과목 권장 어휘(**)"
        rows = [f"(sub, 'vocabulary', {q(w['word'])}, {q(tag + (' / 파생: ' + w['derived'] if w['derived'] else ''))}, {q(src['pdf_url'])})" for w in s["vocabulary"]]
        rows += [f"(sub, 'language_form', {q(f['sentence'])}, {q('[별표 4] ' + f['category'])}, {q(src['pdf_url'])})" for f in s["language_forms"]]
        for k in range(0, len(rows), 200):
            o.append("  insert into learning_elements (subject_id, element_type, element_name, description, source_url) values")
            o.append("    " + ",\n    ".join(rows[k:k + 200]) + ";")
    o += ["end $seed$;"]
    print("\n".join(o))


# ── 고등학교(선택 중심 교육과정) ──
# 성취기준 코드 머리 → 과목명. 공통·기본은 고1(2025-03-01), 선택과목은 학교마다 2·3학년에 편성(고2 2026, 고3 2027).
COURSES = {
    "10공영1": "공통영어1", "10공영2": "공통영어2", "10기영1": "기본영어1", "10기영2": "기본영어2",
    "12영Ⅰ": "영어Ⅰ", "12영Ⅱ": "영어Ⅱ", "12영독": "영어 독해와 작문",
    "12직영": "직무 영어", "12영발": "영어 발표와 토론", "12심영": "심화 영어", "12영문": "영미 문학 읽기", "12심독": "심화 영어 독해와 작문",
    "12실영": "실생활 영어 회화", "12미영": "미디어 영어", "12세영": "세계 문화와 영어",
}
HIGH_CODE = re.compile(r"^\[((" + "|".join(COURSES) + r")[0-9Ⅰ-Ⅻ\-]+)\]\s*(.+)$")
# [별표 3] 과목별 학습 어휘 수(원문 문구로 확인한다)
HIGH_WORDS = {
    "공통영어1": "공통영어 1, 2 1,800단어 이내", "공통영어2": "공통영어 1, 2 1,800단어 이내",
    "기본영어1": "기본영어 1, 2 1,600단어 이내", "기본영어2": "기본영어 1, 2 1,600단어 이내",
    "영어Ⅰ": "영어Ⅰ 2,000단어 이내", "영어Ⅱ": "영어Ⅱ 2,500단어 이내", "영어 독해와 작문": "영어 독해와 작문 2,200단어 이내",
    "직무 영어": "직무 영어 2,000단어 이내", "영어 발표와 토론": "영어 발표와 토론 2,500단어 이내", "심화 영어": "심화 영어 2,800단어 이내",
    "영미 문학 읽기": "영미 문학 읽기 3,000단어 이내", "심화 영어 독해와 작문": "심화 영어 독해와 작문 3,500단어 이내",
    "실생활 영어 회화": "실생활 영어 회화 1,500단어 이내", "미디어 영어": "미디어 영어 2,000단어 이내", "세계 문화와 영어": "세계 문화와 영어 2,200단어 이내",
}


def build_high(hwp, pdf, out):
    paras = [p.rstrip() for p in hwp_paragraphs(hwp)]
    squashed, dots = read_pdf(pdf)

    def page_of(text):
        key = squash(text)[:40]
        return next((i + 1 for i, s in enumerate(squashed) if key in s), None)

    start = next(i for i, p in enumerate(paras) if p.strip() == "선택 중심 교육과정")
    end = next(i for i in range(start, len(paras)) if paras[i].startswith("[별표 1]"))
    courses = {name: {"standards": [], "guides": []} for name in COURSES.values()}
    by_code, mode, domain, kind, section, last = {}, None, "전체", None, set(), None
    for p in paras[start:end]:
        t = p.strip().lstrip("•").strip()
        if not t:
            continue
        if t == "나. 성취기준":
            mode, domain = "standard", "전체"
            continue
        if t.startswith("3. 교수⋅학습 및 평가"):
            mode, kind = "teach", None
            continue
        if mode == "teach":
            if t.startswith("가. 교수"):
                kind = "teaching"
            elif t.startswith("나. 평가"):
                kind = "evaluation"
            elif re.match(r"^\([가-힣]\)\s", t) and kind:
                for c in section:  # 이 지침 앞에 나온 과목(공통영어1·2처럼 함께 묶인 과목)에 모두 붙인다
                    courses[c]["guides"].append({"domain": None, "kind": kind, "content": t})
            elif t.startswith("[") and t.endswith("]") or t.startswith("1. 성격") or t.startswith("가. 내용 체계"):
                mode, section = None, set()  # 다음 과목 설명이 시작됨
            continue
        if mode not in ("standard", "commentary", "consideration"):
            continue
        # 다음 과목 설명이 시작되면 성취기준 구간을 끝낸다
        if t in ("가. 내용 체계", "핵심 아이디어") or t.startswith("1. 성격") or re.fullmatch(r"\[[가-힣 ]+[0-9Ⅰ-Ⅻ ]*\]", t):
            mode, section = None, set()
            continue
        m = re.match(r"^\((\d+)\)\s*(.+)$", t)
        if m and mode != "commentary" and len(t) < 30:
            domain, mode = m.group(2).strip(), "standard"
            continue
        if t == "(가) 성취기준 해설":
            mode = "commentary"
            continue
        if t.startswith("(나) 성취기준 적용 시 고려"):
            mode = "consideration"
            continue
        c = HIGH_CODE.match(t)
        if mode == "standard":
            assert c, f"성취기준 형식이 아닌 줄: {t[:60]}"
            course = COURSES[c.group(2)]
            std = {"code": f"[{c.group(1)}]", "domain": domain, "text": c.group(3).strip(), "commentary": None, "page": page_of(c.group(3))}
            courses[course]["standards"].append(std)
            by_code[std["code"]] = std
            section.add(course)
            last = course
        elif mode == "commentary":
            if c:
                std = by_code[f"[{c.group(1)}]"]
                std["commentary"] = c.group(3).strip()
            else:
                std["commentary"] += "\n" + t
        else:
            courses[last]["guides"].append({"domain": domain, "kind": "consideration", "content": t})
    for s in courses.values():
        for g in s["guides"]:
            g["page"] = page_of(g["content"])

    vocab, forms = appendix(paras, dots)
    text = squash("\n".join(paras))
    for phrase in HIGH_WORDS.values():
        assert squash(phrase) in text, f"학습 어휘 수 문구 없음: {phrase}"
    subjects = []
    for name, s in courses.items():
        common = name.startswith(("공통", "기본"))
        subjects.append({
            "school_level": "high", "course_name": name, "subject_name": "영어",
            "grade_from": 1 if common else 2, "grade_to": 1 if common else 3,
            "grades": [{"grade": 1, "effective_from": "2025-03-01"}] if common else [{"grade": 2, "effective_from": "2026-03-01"}, {"grade": 3, "effective_from": "2027-03-01"}],
            "domains": list(dict.fromkeys(x["domain"] for x in s["standards"])),
            "standards": s["standards"], "guides": s["guides"], "word_count": HIGH_WORDS[name],
            # 공통영어1 에만: 중·고 공통과목 권장(**) 어휘, 그 외 과목 권장(별표 없음) 어휘, 고등 학습 시작 언어 형식
            "vocabulary": [v for v in vocab if v["stars"] in (0, 2)] if name == "공통영어1" else [],
            "language_forms": [f for f in forms if f["level"] == "high"] if name == "공통영어1" else [],
        })
    json.dump({"version_code": "KR-2022", "data_version": 1, "subject_source": {"title": "[별책 14] 영어과 교육과정", "pdf_url": PDF_URL, "rollout_url": ROLLOUT_URL}, "subjects": subjects}, open(out, "w"), ensure_ascii=False, indent=1)
    print(json.dumps({
        "courses": {s["course_name"]: len(s["standards"]) for s in subjects},
        "standards": sum(len(s["standards"]) for s in subjects),
        "commentaries": sum(1 for s in subjects for x in s["standards"] if x["commentary"]),
        "guides": {k: sum(1 for s in subjects for g in s["guides"] if g["kind"] == k) for k in ("consideration", "teaching", "evaluation")},
        "domains": {s["course_name"]: s["domains"] for s in subjects},
        "missing_pages": sum(1 for s in subjects for x in s["standards"] if not x["page"]),
    }, ensure_ascii=False))


def sql_high(path):
    d = json.load(open(path))
    src = d["subject_source"]
    o = ["-- 생성: scripts/curriculum/english_2022.py sql-high (손으로 고치지 말 것). 기존 버전에 고등 과목을 더한다. 이미 있는 과목은 건너뛴다.",
         "do $seed$", "declare ver uuid; sub uuid; un uuid;", "begin",
         f"  select id into ver from curriculum_versions where code = {q(d['version_code'])} and data_version = {d['data_version']};",
         "  if ver is null then raise exception '교육과정 버전이 없습니다. 먼저 kr2022_english.sql 을 적재하세요.'; end if;"]
    for s in d["subjects"]:
        o.append(f"  if not exists (select 1 from curriculum_subjects where curriculum_version_id = ver and school_level = 'high' and course_name = {q(s['course_name'])}) then")
        o.append("  insert into curriculum_subjects (curriculum_version_id, school_level, grade_from, grade_to, subject_name, course_name, source_url, source_title)")
        o.append(f"    values (ver, 'high', {s['grade_from']}, {s['grade_to']}, {q(s['subject_name'])}, {q(s['course_name'])}, {q(src['pdf_url'])}, {q(src['title'])}) returning id into sub;")
        for g in s["grades"]:
            o.append(f"  insert into curriculum_subject_grades values (sub, {g['grade']}, {q(g['effective_from'])}, null, {q(src['rollout_url'])});")
        for n, domain in enumerate(s["domains"]):
            o.append(f"  insert into curriculum_units (subject_id, domain, unit_name, sort) values (sub, {q(domain)}, {q(domain)}, {n}) returning id into un;")
            for k, x in enumerate(x for x in s["standards"] if x["domain"] == domain):
                o.append(f"  insert into achievement_standards (unit_id, standard_code, original_text, official_commentary, source_url, source_page, sort) values (un, {q(x['code'])}, {q(x['text'])}, {q(x['commentary'])}, {q(src['pdf_url'])}, {q(x['page'])}, {k});")
        for g in s["guides"]:
            o.append(f"  insert into evaluation_guides (subject_id, domain, kind, content, source_url, source_page) values (sub, {q(g['domain'])}, {q(g['kind'])}, {q(g['content'])}, {q(src['pdf_url'])}, {q(g['page'])});")
        o.append(f"  insert into learning_elements (subject_id, element_type, element_name, description, source_url) values (sub, 'content', '학습 어휘 수', {q(s['word_count'])}, {q(src['pdf_url'])});")
        tag = {2: "중학교·고등학교 공통과목 권장 어휘(**)", 0: "그 외 과목 권장 어휘"}
        rows = [f"(sub, 'vocabulary', {q(w['word'])}, {q(tag[w['stars']] + (' / 파생: ' + w['derived'] if w['derived'] else ''))}, {q(src['pdf_url'])})" for w in s["vocabulary"]]
        rows += [f"(sub, 'language_form', {q(f['sentence'])}, {q('[별표 4] ' + f['category'])}, {q(src['pdf_url'])})" for f in s["language_forms"]]
        for k in range(0, len(rows), 200):
            o.append("  insert into learning_elements (subject_id, element_type, element_name, description, source_url) values")
            o.append("    " + ",\n    ".join(rows[k:k + 200]) + ";")
        o.append("  end if;")
    o += ["end $seed$;"]
    print("\n".join(o))


if __name__ == "__main__":
    cmd = sys.argv[1]
    {"build": lambda: build(*sys.argv[2:5]), "sql": lambda: sql(sys.argv[2]), "build-high": lambda: build_high(*sys.argv[2:5]), "sql-high": lambda: sql_high(sys.argv[2])}[cmd]()
