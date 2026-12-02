"""가상 예시 시험지(실제 학교 시험 아님) — 시험지 분석 기능 검증용. 문항 형식·영역 정답표를 함께 둔다.
실행: python3 -I tests/fixtures/make_sample_exam.py tests/fixtures/sample_exam_fictional.pdf   (Pillow 필요)
"""
import json
import sys

from PIL import Image, ImageDraw, ImageFont

FONT = "/System/Library/Fonts/AppleSDGothicNeo.ttc"
W, H, M = 1240, 1754, 90  # A4 150dpi

# (번호, 형식, 영역, 문항) — 모두 새로 지어낸 문항
QUESTIONS = [
    (1, "multiple_choice", ["vocabulary"], "다음 중 단어와 뜻이 바르게 짝지어진 것은?\n① borrow - 빌려주다  ② journey - 여행  ③ protect - 공격하다  ④ huge - 작은  ⑤ invite - 거절하다"),
    (2, "multiple_choice", ["vocabulary"], "빈칸에 알맞은 말은?  Minsu was so ______ that he fell asleep on the bus.\n① tired  ② excited  ③ hungry  ④ angry  ⑤ brave"),
    (3, "multiple_choice", ["grammar"], "어법상 올바른 문장은?\n① I have visited Jeju last year.  ② She has lived here since 2020.  ③ They have finish the work.\n④ He has went to school.  ⑤ We has seen the movie."),
    (4, "multiple_choice", ["grammar"], "빈칸에 들어갈 말로 알맞은 것은?  I want ______ a good doctor in the future.\n① be  ② being  ③ to be  ④ been  ⑤ is"),
    (5, "multiple_choice", ["grammar"], "다음 중 비교급 표현이 잘못된 것은?\n① bigger  ② more beautiful  ③ better  ④ more fast  ⑤ hotter"),
    (6, "multiple_choice", ["dialogue"], "대화의 빈칸에 알맞은 말은?\nA: How about going to the library after school?   B: ______ I have to finish my report.\n① That sounds great.  ② Sure, why not?  ③ Sorry, I can't.  ④ Me, too.  ⑤ You're welcome."),
    (7, "multiple_choice", ["reading"], "[7-8] 다음 글을 읽고 물음에 답하시오.\nMina started a small garden on the roof of her school. Every morning she waters the plants\nbefore class. Last month, her friends joined her, and now they grow tomatoes and lettuce together.\n\n7. 글의 주제로 가장 알맞은 것은?\n① 학교 급식 메뉴  ② 옥상 텃밭 가꾸기  ③ 시험 공부 방법  ④ 친구와의 다툼  ⑤ 날씨 변화"),
    (8, "multiple_choice", ["reading"], "8. 글의 내용과 일치하지 않는 것은?\n① 미나는 수업 전에 식물에 물을 준다.  ② 친구들이 지난달에 함께하기 시작했다.\n③ 토마토와 상추를 기른다.  ④ 텃밭은 학교 운동장에 있다.  ⑤ 텃밭은 학교 옥상에 있다."),
    (9, "multiple_choice", ["reading"], "다음 문장들을 글의 흐름에 맞게 배열한 것은?\n(A) Then she bought some seeds.  (B) First, Mina asked her teacher for permission.  (C) Finally, she planted them.\n① (A)-(B)-(C)  ② (B)-(A)-(C)  ③ (C)-(A)-(B)  ④ (B)-(C)-(A)  ⑤ (A)-(C)-(B)"),
    (10, "short_answer", ["grammar", "writing"], "[서술형 1] 괄호 안의 동사를 알맞은 형태로 쓰시오.  I have (know) him for five years.  → ________"),
    (11, "written", ["grammar", "writing"], "[서술형 2] 우리말과 같도록 주어진 단어를 배열하여 문장을 쓰시오.\n나는 영어를 공부하기 위해 도서관에 간다. (to / I / study / go / English / the library / to)"),
    (12, "written", ["writing"], "[서술형 3] 주말에 한 일을 현재완료 또는 과거시제를 사용해 두 문장으로 쓰시오."),
]


def main(out):
    font = ImageFont.truetype(FONT, 26)
    small = ImageFont.truetype(FONT, 22)
    title = ImageFont.truetype(FONT, 40)
    pages, y, page = [], 0, None

    def new_page():
        nonlocal page, y
        page = Image.new("RGB", (W, H), "white")
        d = ImageDraw.Draw(page)
        d.rectangle([M - 20, 40, W - M + 20, 120], outline="black", width=2)
        d.text((M, 55), "가상 예시 시험지 — 실제 학교 시험이 아닙니다 (뚝딱 분석 기능 테스트용)", font=small, fill="black")
        d.text((M, 85), "가상중학교 2학년 영어 2학기 기말고사 (가상)   객관식 1~9번 / 서술형 1~3번", font=small, fill="black")
        pages.append(page)
        y = 150

    new_page()
    ImageDraw.Draw(page).text((M, y), "2학년 영어 (가상)", font=title, fill="black")
    y += 70
    for n, _fmt, _cat, text in QUESTIONS:
        lines = text.split("\n")
        need = 40 * len(lines) + 30
        if y + need > H - M:
            new_page()
        d = ImageDraw.Draw(page)
        prefix = "" if text.startswith("[") or text.startswith(f"{n}.") else f"{n}. "
        for i, line in enumerate(lines):
            d.text((M, y), (prefix if i == 0 else "   ") + line, font=font, fill="black")
            y += 40
        y += 30
    pages[0].save(out, save_all=True, append_images=pages[1:], resolution=150)
    key = {"questions": len(QUESTIONS), "multiple_choice": sum(q[1] == "multiple_choice" for q in QUESTIONS), "written_or_short": sum(q[1] != "multiple_choice" for q in QUESTIONS),
           "grammar": sum("grammar" in q[2] for q in QUESTIONS), "vocabulary": sum("vocabulary" in q[2] for q in QUESTIONS), "reading": sum("reading" in q[2] for q in QUESTIONS),
           "per_question": {q[0]: {"format": q[1], "categories": q[2]} for q in QUESTIONS}}
    json.dump(key, open(out.replace(".pdf", ".key.json"), "w"), ensure_ascii=False, indent=1)
    print(len(pages), "pages", key["questions"], "questions")


if __name__ == "__main__":
    main(sys.argv[1])
