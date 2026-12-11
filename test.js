"use strict";
/* ---------- 시험: 그림과 뜻을 보고 발음을 한글로 입력 ---------- */
// app.js 뒤에 불러온다. 가나 읽기와 한글 답을 같은 "소리 토큰"으로 바꿔 비교한다.
// 한글로 구분하기 어려운 차이는 너그럽게 채점한다:
//   · 가/카/까, 다/타/따, 바/파/빠, 자/차/짜 는 같은 소리로 본다
//   · 장음(おお, おう, えい, ー)과 작은 っ(받침 ㅅ·ㄱ·ㅂ 등)는 있어도 없어도 된다
//   · ん 은 받침 ㄴ·ㅇ·ㅁ 모두 인정, つ 는 츠·쓰·쯔 모두 인정

const KANA_ROWS = [
  ["", "あいうえお"], ["K", "かきくけこ"], ["K", "がぎぐげご"], ["S", "さしすせそ"], ["C", "ざじずぜぞ"],
  ["T", "たちつてと"], ["T", "だぢづでど"], ["N", "なにぬねの"], ["H", "はひふへほ"], ["P", "ばびぶべぼ"],
  ["P", "ぱぴぷぺぽ"], ["M", "まみむめも"], ["R", "らりるれろ"],
];
const KANA_TOKEN = {};
for (const [c, row] of KANA_ROWS) [...row].forEach((k, i) => { KANA_TOKEN[k] = { c, v: "aiueo"[i] }; });
Object.assign(KANA_TOKEN, {
  ち: { c: "C", v: "i" }, ぢ: { c: "C", v: "i" }, づ: { c: "C", v: "u" },
  つ: { c: "[CS]", v: "u" },
  や: { c: "y", v: "a" }, ゆ: { c: "y", v: "u" }, よ: { c: "y", v: "o" },
  わ: { c: "w", v: "a" }, を: { c: "", v: "o" }, ん: { c: "n", v: "" },
});
const SMALL_Y = { ゃ: "a", ゅ: "u", ょ: "o" };
const SMALL_V = { ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o" };

// 장음 접기: 앞 글자의 모음이 그대로 이어지는 홀로 선 모음(おお, おう, えい 등)은 뺀다
function foldLong(tokens) {
  const out = [];
  for (const t of tokens) {
    const prev = out[out.length - 1];
    const bare = t.c === "" && t.v;
    if (bare && prev && prev.v && (prev.v === t.v || (prev.v === "o" && t.v === "u") || (prev.v === "e" && t.v === "i"))) continue;
    out.push(t);
  }
  return out;
}
const joinTokens = tokens => tokens.map(t => t.s || t.c + t.v).join("");

function kanaTokens(kana) {
  const out = [];
  const chars = [...kana].map(ch => {
    const code = ch.charCodeAt(0);
    return code >= 0x30a1 && code <= 0x30f6 ? String.fromCharCode(code - 0x60) : ch; // 가타카나 → 히라가나
  });
  chars.forEach((ch, i) => {
    const prev = out[out.length - 1];
    if (SMALL_Y[ch] && prev) {
      // きゃ → K+ya. 자·차·짜 계열은 쟈/자 를 구분하지 않는다
      out[out.length - 1] = { c: prev.c === "C" ? "C" : prev.c + "y", v: SMALL_Y[ch] };
    } else if (SMALL_V[ch] && prev) {
      const c = chars[i - 1] === "ふ" ? "[PH]" : chars[i - 1] === "う" ? "w" : prev.c; // ファ = 파, ウィ = 위
      out[out.length - 1] = { c, v: SMALL_V[ch] };
    } else if (KANA_TOKEN[ch]) out.push({ ...KANA_TOKEN[ch] });
    // っ, ー, 그 밖의 기호는 건너뛴다
  });
  // こんにちは 처럼 인사말 끝의 は 는 "와"로도 읽는다
  const last = out[out.length - 1];
  if (chars.length > 3 && chars[chars.length - 1] === "は" && last) last.s = "(?:Ha|wa)";
  return foldLong(out);
}

const HANGUL_INI = ["K", "K", "N", "T", "T", "R", "M", "P", "P", "S", "S", "", "C", "C", "C", "K", "T", "P", "H"];
const HANGUL_MED = ["a", "e", "ya", "e", "o", "e", "yo", "e", "o", "wa", "e", "e", "yo", "u", "o", "e", "wi", "yu", "u", "i", "i"];
const HANGUL_N = new Set([4, 16, 21]); // 받침 ㄴ ㅁ ㅇ → ん

function hangulTokens(text) {
  const out = [];
  for (const ch of text) {
    const idx = ch.charCodeAt(0) - 0xac00;
    if (idx < 0 || idx > 11171) continue; // 한글 음절만 본다
    const c = HANGUL_INI[Math.floor(idx / 588)];
    let med = HANGUL_MED[Math.floor((idx % 588) / 28)];
    if (c === "C" && med[0] === "y") med = med.slice(1); // 쟈 = 자
    const glide = med.length > 1 ? med[0] : "";
    out.push({ c: c + glide, v: med[med.length - 1] });
    if (HANGUL_N.has(idx % 28)) out.push({ c: "n", v: "" });
  }
  return foldLong(out);
}

function checkReading(kana, answer) {
  const got = joinTokens(hangulTokens(answer));
  return !!got && new RegExp("^" + joinTokens(kanaTokens(kana)) + "$").test(got);
}

/* ---------- 시험 화면 ---------- */
let exam = null;
let examLen = 10;

const examPool = () => allWords().filter(w => srs[w.id] && /^[ぁ-ゖァ-ヺー]+$/.test(w.kana));

function startExam() {
  const qs = shuffle(examPool()).slice(0, examLen);
  exam = { qs, i: 0, answers: [], shown: false };
  renderTest();
  scrollTo(0, 0);
}

function submitExam(text) {
  if (!exam || exam.shown) return;
  const w = exam.qs[exam.i];
  const ok = checkReading(w.kana, text);
  exam.answers[exam.i] = { text: text.trim(), ok };
  exam.shown = true;
  if (!exam.check) gradeSrs(w, ok); // 틀리면 다음 묶음의 복습 시험에 먼저 나온다 (새 단어 확인은 기록하지 않는다)
  renderChrome();
  renderTest();
  speak(w);
}

function nextExam() {
  if (!exam || !exam.shown) return;
  exam.i++;
  exam.shown = false;
  // 새 단어 확인: 한 바퀴가 끝나면 틀린 단어만 다시 묻고, 전부 맞히면 복습 시험으로 넘어간다
  if (exam.check && exam.i >= exam.qs.length) {
    const wrong = exam.qs.filter((w, i) => !exam.answers[i].ok);
    if (!wrong.length) return startReview(exam.review, exam.learned);
    exam.qs = shuffle(wrong);
    exam.i = 0;
    exam.answers = [];
    exam.pass++;
  }
  renderTest();
  scrollTo(0, 0);
}

// 방금 배운 새 단어를 전부 맞힐 때까지 확인한다
function startCheck(words, review) {
  exam = { qs: shuffle(words), i: 0, answers: [], shown: false, round: true, check: true, pass: 1, review, learned: words.length };
  render();
  scrollTo(0, 0);
}

function renderTest() {
  const main = $("#main");
  const pool = examPool();

  if (!exam) {
    const sizes = [10, 20, 30].filter((n, i) => i === 0 || pool.length >= n);
    if (!sizes.includes(examLen)) examLen = sizes[sizes.length - 1];
    main.replaceChildren(h("div", { class: "today" },
      h("h2", {}, "시험"),
      h("p", { class: "hint" }, "그림과 뜻을 보고 일본어 발음을 한글로 적어 보세요. 예: 가방 그림 → “카방”"),
      pool.length < 4
        ? h("p", { class: "hint" }, "아직 배운 단어가 부족해요. 먼저 ‘오늘 학습’에서 단어를 배우면 시험을 볼 수 있어요.")
        : [
            h("div", { class: "stats" }, h("div", { class: "stat" }, h("b", {}, String(pool.length)), h("span", {}, "출제 범위 (배운 단어)"))),
            h("div", { class: "seg" }, ...sizes.map(n =>
              h("button", { class: "chip", "aria-pressed": String(examLen === n), onclick: () => { examLen = n; renderTest(); } },
                `${Math.min(n, pool.length)}문제`))),
            h("button", { class: "btn primary big", onclick: startExam }, "시험 시작"),
          ],
      h("p", { class: "hint" },
        "가/카, 도쿄/도우쿄우, 츠/쓰처럼 한글로 구분하기 어려운 차이는 정답으로 봐요. " +
        "틀린 단어는 다음 묶음의 복습 시험에 먼저 나와요.")));
    return;
  }

  if (exam.i >= exam.qs.length) {
    const round = !!exam.round;
    const right = exam.answers.filter(a => a.ok).length;
    if (!exam.qs.length) {
      main.replaceChildren(h("div", { class: "today" },
        h("h2", {}, "묶음 완료 🎉"),
        h("p", { class: "hint" }, `새 단어 ${exam.learned}개를 배웠어요. 복습 시험은 다음 묶음부터 나와요.`),
        h("div", { class: "actions" },
          h("button", { class: "btn", onclick: () => go({}) }, "그만하기"),
          h("button", { class: "btn primary", onclick: startToday }, "다음 묶음"))));
      return;
    }
    const wrong = exam.qs.map((w, i) => [w, exam.answers[i]]).filter(([, a]) => !a.ok);
    main.replaceChildren(h("div", { class: "today" },
      h("h2", {}, round ? "묶음 완료 · 복습 시험 결과" : "시험 결과"),
      h("div", { class: "stats" },
        h("div", { class: "stat" }, h("b", {}, `${right} / ${exam.qs.length}`), h("span", {}, "맞힌 문제")),
        h("div", { class: "stat" }, h("b", {}, `${Math.round((right / exam.qs.length) * 100)}점`), h("span", {}, "점수"))),
      wrong.length
        ? h("div", { class: "wrong-list" },
            h("h3", {}, "틀린 단어"),
            ...wrong.map(([w, a]) => h("button", { class: "wrong", onclick: () => speak(w) },
              h("span", { class: "w-jp", lang: "ja" }, w.jp),
              h("span", { class: "w-kana", lang: "ja" }, w.kana !== w.jp ? w.kana : ""),
              h("span", { class: "w-ko" }, w.ko),
              h("span", { class: "w-mine" }, a.text ? `내 답: ${a.text}` : "모름"))))
        : h("p", { class: "hint" }, "전부 맞혔어요 🎉"),
      round && wrong.length ? h("p", { class: "hint" }, "틀린 단어는 다음 묶음의 복습 시험에 다시 나와요.") : null,
      h("div", { class: "actions" },
        h("button", { class: "btn", onclick: () => (round ? go({}) : (exam = null, renderTest())) }, round ? "그만하기" : "확인"),
        h("button", { class: "btn primary", onclick: round ? startToday : startExam }, round ? "다음 묶음" : "다시 시험"))));
    return;
  }

  const w = exam.qs[exam.i];
  const a = exam.answers[exam.i];
  const input = h("input", {
    class: "exam-input", type: "text", lang: "ko", autocomplete: "off", autocapitalize: "off", spellcheck: "false",
    placeholder: "한글로 발음 입력", "aria-label": "한글로 발음 입력",
  });
  const ex = typeof EXAMPLES !== "undefined" && EXAMPLES[w.jp];
  const body = exam.shown
    ? h("div", { class: "answer" },
        h("div", { class: "verdict " + (a.ok ? "ok" : "no") }, a.ok ? "정답 ⭕" : "오답 ❌"),
        h("div", { class: "kana", lang: "ja" }, w.kana),
        h("div", { class: "jp", lang: "ja" }, w.jp),
        h("div", { class: "ko" }, w.ko),
        h("div", { class: "mine" }, a.text ? `내 답: ${a.text}` : "내 답: 모름"),
        ex && h("div", { class: "example" },
          h("div", { class: "ex-jp", lang: "ja" }, ...furigana(ex[0], ex[3])),
          h("div", { class: "ex-ko" }, ex[1])))
    : h("div", { class: "answer" }, h("div", { class: "ko big" }, w.ko));
  const form = exam.shown
    ? h("div", { class: "actions" },
        h("button", { class: "btn small ghost", onclick: () => speak(w) }, "🔊 단어"),
        ex && h("button", { class: "btn small ghost", onclick: () => speakText(ex[0]) }, "🔊 예문"),
        h("button", { class: "btn primary", id: "examNext", onclick: nextExam },
          exam.i + 1 < exam.qs.length ? "다음 문제" : exam.check ? "계속" : "결과 보기"))
    : h("form", { class: "exam-form", onsubmit: e => { e.preventDefault(); submitExam(input.value); } },
        input,
        ex && h("div", { class: "actions hintrow" },
          h("button", { class: "btn small ghost", type: "button", onclick: () => speakText(ex[0]) }, "🔊 예문 듣기 (힌트)")),
        h("div", { class: "actions" },
          h("button", { class: "btn", type: "button", onclick: () => submitExam("") }, "모르겠어요"),
          h("button", { class: "btn primary", type: "submit" }, "제출")));

  main.replaceChildren(
    h("div", { class: "toolbar" },
      h("span", {}, (exam.check ? (exam.pass > 1 ? "틀린 새 단어 다시" : "새 단어 확인") : exam.round ? "복습 시험" : "시험") +
        ` · ${exam.i + 1} / ${exam.qs.length}`),
      h("button", { class: "btn small", onclick: () => (exam.round ? go({}) : (exam = null, renderTest())) }, "그만하기")),
    h("div", { class: "stage" }, h("div", { class: "flash flipped exam" }, pic(w), body), form));
  (exam.shown ? $("#examNext") : input).focus({ preventScroll: true });
}
