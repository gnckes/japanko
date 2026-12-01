"use strict";

/* ---------- 저장소 ---------- */
const store = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장 불가 시 무시 */ }
  },
};

const IMG_KEY = "kotoba-img-v1";
let imgCache = store.get(IMG_KEY, {});
let known = new Set(store.get("kotoba-known", []));
let custom = store.get("kotoba-custom", []);

/* ---------- 단어 ---------- */
CATEGORIES.sort((a, b) => CATEGORY_ORDER.indexOf(a.id) - CATEGORY_ORDER.indexOf(b.id));
const BUILTIN = CATEGORIES.flatMap(c =>
  c.words.map(([jp, kana, ko, wiki, emoji]) => ({ id: jp, jp, kana, ko, wiki, lang: "en", emoji, cat: c.id }))
);
const customWord = c => ({
  id: "custom:" + c.jp, jp: c.jp, kana: c.kana || c.jp, ko: c.ko,
  wiki: c.jp, lang: "ja", img: c.img || "", emoji: "📝", cat: "custom", custom: true,
});
const allWords = () => BUILTIN.concat(custom.map(customWord));

const state = { view: "browse", cat: "all", query: "", hideKo: false, onlyUnknown: false, quizMode: "pic2word" };
let flash = null;
let quiz = null;

const pool = () => allWords().filter(w => state.cat === "all" || w.cat === state.cat);
const shuffle = arr => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

/* ---------- DOM 도우미 ---------- */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "checked" || k === "disabled") el[k] = !!v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return el;
}
const $ = sel => document.querySelector(sel);

/* ---------- 이미지 (위키백과) ---------- */
// 기본 단어의 그림 주소는 images.js(IMAGE_URLS)에 미리 들어 있고, 내 단어만 위키백과에서 찾아온다
const BAKED = typeof IMAGE_URLS === "object" ? IMAGE_URLS : {};
const baked = w => w.lang === "en" && w.wiki in BAKED;
const imgUrl = w => w.img || (w.wiki && (baked(w) ? BAKED[w.wiki] : imgCache[`${w.lang}:${w.wiki}`])) || "";

async function fetchWiki(lang, titles) {
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&format=json&origin=*&redirects=1` +
    `&prop=pageimages&piprop=thumbnail&pithumbsize=500&pilimit=50&titles=${encodeURIComponent(titles.join("|"))}`;
  const data = await (await fetch(url)).json();
  const q = data.query || {};
  const resolved = Object.fromEntries(titles.map(t => [t, t]));
  for (const step of [q.normalized, q.redirects]) {
    for (const r of step || []) {
      for (const t of titles) if (resolved[t] === r.from) resolved[t] = r.to;
    }
  }
  const byTitle = {};
  for (const p of Object.values(q.pages || {})) byTitle[p.title] = p.thumbnail ? p.thumbnail.source : "";
  for (const t of titles) imgCache[`${lang}:${t}`] = byTitle[resolved[t]] || "";
}

async function ensureImages(words) {
  const missing = { en: [], ja: [] };
  for (const w of words) {
    if (!w.img && w.wiki && !baked(w) && !(`${w.lang}:${w.wiki}` in imgCache)) missing[w.lang].push(w.wiki);
  }
  if (!missing.en.length && !missing.ja.length) return false;
  for (const lang of ["en", "ja"]) {
    for (let i = 0; i < missing[lang].length; i += 40) {
      // 한 번에 하나씩 요청 (실패하면 이모지로 대신 표시하고 다음에 다시 시도)
      try { await fetchWiki(lang, missing[lang].slice(i, i + 40)); } catch { /* 무시 */ }
    }
  }
  store.set(IMG_KEY, imgCache);
  return true;
}

const graphemes = new Intl.Segmenter("ja", { granularity: "grapheme" });
function pic(w, cls = "") {
  const box = h("div", { class: "pic " + cls });
  // 이모지 여러 개와 줄바꿈으로 이루어진 "장면"도 칸에 맞게 크기를 줄여 보여 준다
  const emoji = () => {
    const lines = String(w.emoji).split("\n");
    const width = l => [...graphemes.segment(l)].reduce((n, g) => n + (/^[ -~]$/.test(g.segment) ? 0.55 : 1), 0);
    const n = Math.max(...lines.map(width), lines.length * 1.5, 1);
    return h("span", { class: "emoji", "aria-hidden": "true", style: `--n:${n.toFixed(2)}` }, w.emoji);
  };
  const url = imgUrl(w);
  if (!url) { box.append(emoji()); return box; }
  const img = h("img", { src: url, alt: "", loading: "lazy", referrerpolicy: "no-referrer" });
  img.addEventListener("error", () => img.replaceWith(emoji()));
  box.append(img);
  return box;
}

/* ---------- 발음 ---------- */
const hasSpeech = "speechSynthesis" in window;
let voiceCfg = store.get("kotoba-voice", { name: "", rate: 1 });

// 자연스러운 음성을 먼저 고른다 (Edge의 Natural 음성 > Google 음성 > 그 외)
function voiceScore(v) {
  if (/natural/i.test(v.name)) return 3;
  if (/google/i.test(v.name)) return 2;
  if (/nanami|keita|kyoko|o-?ren/i.test(v.name)) return 1;
  return 0;
}
function jaVoices() {
  if (!hasSpeech) return [];
  return speechSynthesis.getVoices()
    .filter(v => v.lang.replace("_", "-").toLowerCase().startsWith("ja"))
    .sort((a, b) => voiceScore(b) - voiceScore(a));
}
function currentVoice() {
  const list = jaVoices();
  return list.find(v => v.name === voiceCfg.name) || list[0] || null;
}

function speakText(text) {
  if (!hasSpeech || !text) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP";
  u.rate = voiceCfg.rate || 1;
  const voice = currentVoice();
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
}
const speak = w => speakText(w.kana || w.jp);

function fillVoiceDialog() {
  const list = jaVoices();
  const sel = $("#voiceSelect");
  const cur = currentVoice();
  sel.replaceChildren(...list.map(v =>
    h("option", { value: v.name, selected: cur && v.name === cur.name ? "" : null }, v.name)));
  sel.disabled = !list.length;
  $("#voiceRate").value = String(voiceCfg.rate || 1);
  $("#voiceNote").hidden = list.length > 0;
}
function saveVoiceCfg() {
  voiceCfg = { name: $("#voiceSelect").value || "", rate: Number($("#voiceRate").value) || 1 };
  store.set("kotoba-voice", voiceCfg);
}
$("#voiceBtn").addEventListener("click", () => { fillVoiceDialog(); $("#voiceDialog").showModal(); });
$("#voiceSelect").addEventListener("change", saveVoiceCfg);
$("#voiceRate").addEventListener("change", saveVoiceCfg);
$("#voiceTest").addEventListener("click", () => speakText("こんにちは。これはいくらですか。"));
$("#voiceClose").addEventListener("click", () => $("#voiceDialog").close());
if (hasSpeech) speechSynthesis.addEventListener("voiceschanged", () => { if ($("#voiceDialog").open) fillVoiceDialog(); });

/* ---------- 복사 ---------- */
let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 1400);
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 클립보드 API를 쓸 수 없는 환경(예: 파일로 직접 열었을 때)을 위한 예비 방법
    const ta = h("textarea", { style: "position:fixed;opacity:0" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) { toast("복사하지 못했어요"); return; }
  }
  toast(`복사했어요: ${text}`);
}

/* ---------- 상단 ---------- */
function setKnown(w, isKnown) {
  if (isKnown) known.add(w.id); else known.delete(w.id);
  store.set("kotoba-known", [...known]);
}

function renderChrome() {
  const words = allWords();
  const n = words.filter(w => known.has(w.id)).length;
  $("#progress").replaceChildren(
    `외운 단어 ${n} / ${words.length}`,
    h("div", { class: "bar" }, h("i", { style: `width:${words.length ? (n / words.length) * 100 : 0}%` }))
  );

  const tabs = [["browse", "단어장"], ["flash", "플래시카드"], ["quiz", "퀴즈"]];
  $("#tabs").replaceChildren(...tabs.map(([id, label]) =>
    h("button", { role: "tab", "aria-selected": String(state.view === id), onclick: () => go({ view: id }) }, label)
  ));

  const cats = [["all", "전체"], ...CATEGORIES.map(c => [c.id, c.name]), ["custom", "내 단어"]];
  $("#chips").replaceChildren(...cats.map(([id, label]) =>
    h("button", { class: "chip", "aria-pressed": String(state.cat === id), onclick: () => go({ cat: id }) }, label)
  ));
}

/* 화면(탭)을 옮길 때마다 브라우저 기록에 남겨서 뒤로 가기로 이전 화면에 돌아올 수 있게 한다 */
const snap = () => ({ view: state.view, cat: state.cat, query: state.query, scroll: scrollY });
function leaveScreen(change) {
  history.replaceState(snap(), "");
  change();
  history.pushState({ ...snap(), scroll: 0 }, "");
}
history.scrollRestoration = "manual";
addEventListener("popstate", e => {
  const s = e.state;
  if (!s) return;
  Object.assign(state, { view: s.view, cat: s.cat, query: s.query });
  flash = null;
  quiz = null;
  if (hasSpeech) speechSynthesis.cancel();
  render();
  scrollTo(0, s.scroll || 0);
});

function go(patch) {
  const apply = () => {
    if ("cat" in patch || "view" in patch) state.query = "";
    Object.assign(state, patch);
    flash = null;
    quiz = null;
    render();
  };
  if ("view" in patch && patch.view !== state.view) leaveScreen(apply);
  else apply();
}

function render() {
  renderChrome();
  ({ browse: renderBrowse, flash: renderFlash, quiz: renderQuiz })[state.view]();
}

/* ---------- 단어장 ---------- */
function matches(w, q) {
  return w.jp.includes(q) || w.kana.includes(q) || w.ko.toLowerCase().includes(q);
}

// 카드를 누르면 onPick(단어) — 단어장에서는 그 단어의 플래시카드로 넘어간다
function wordCard(w, onPick) {
  const card = h("div", {
    class: "word", role: "button", tabindex: "0",
    onclick: () => {
      // 글자를 드래그해서 선택한 경우에는 넘어가지 않는다
      if (String(getSelection()).trim()) return;
      if (onPick) onPick(w); else { card.classList.add("revealed"); speak(w); } },
    onkeydown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); card.click(); } },
  },
    pic(w),
    known.has(w.id) && h("span", { class: "known" }, "외움"),
    w.custom && h("button", {
      class: "del", title: "삭제", "aria-label": `${w.jp} 삭제`,
      onclick: e => { e.stopPropagation(); removeCustom(w); },
    }, "✕"),
    h("div", { class: "body" },
      h("div", { class: "kana", lang: "ja" }, w.kana !== w.jp ? w.kana : ""),
      h("div", { class: w.jp.length > 6 ? "jp long" : "jp", lang: "ja" }, w.jp),
      h("div", { class: "ko" }, w.ko))
  );
  return card;
}

function renderBrowse() {
  const info = h("span", {});
  const grid = h("div", {});
  const fill = () => {
    const q = state.query.trim().toLowerCase();
    // 검색어가 있으면 카테고리와 상관없이 전체에서 찾는다
    const words = q ? allWords().filter(w => matches(w, q)) : pool();
    info.textContent = (q ? `검색 결과 ${words.length}개` : `${words.length}개 단어`) + " · 카드를 누르면 플래시카드로 열려요";
    grid.className = "grid" + (state.hideKo ? " hide-ko" : "");
    if (words.length) grid.replaceChildren(...words.map(w => wordCard(w, picked => openFlash(picked, words))));
    else { grid.className = ""; grid.replaceChildren(q ? h("p", { class: "empty" }, "찾는 단어가 없어요.") : emptyNote()); }
  };

  const toolbar = h("div", { class: "toolbar" },
    h("div", { class: "group" },
      h("input", {
        class: "search", type: "search", placeholder: "단어 검색 (일본어·뜻)", "aria-label": "단어 검색",
        value: state.query, oninput: e => { state.query = e.target.value; fill(); },
      }),
      info,
      h("label", {},
        h("input", { type: "checkbox", checked: state.hideKo, onchange: e => { state.hideKo = e.target.checked; fill(); } }),
        "뜻 가리기")
    ),
    h("button", { class: "btn small", onclick: () => $("#addDialog").showModal() }, "+ 내 단어 추가")
  );

  fill();
  $("#main").replaceChildren(toolbar, grid);
}

function emptyNote() {
  return h("p", { class: "empty" },
    state.cat === "custom" ? "아직 추가한 단어가 없어요. 단어장에서 ‘+ 내 단어 추가’를 눌러 보세요." : "단어가 없어요.");
}

function removeCustom(w) {
  if (!confirm(`‘${w.jp}’ 단어를 삭제할까요?`)) return;
  custom = custom.filter(c => c.jp !== w.jp);
  store.set("kotoba-custom", custom);
  setKnown(w, false);
  render();
}

/* ---------- 플래시카드 ---------- */
function startFlash() {
  let deck = pool();
  if (state.onlyUnknown) deck = deck.filter(w => !known.has(w.id));
  flash = { deck: shuffle(deck), i: 0, flipped: false, ok: 0 };
}

// 단어장에서 고른 단어를 정답이 보이는 상태로 열고, 같은 목록의 나머지 단어를 뒤에 잇는다
function openFlash(w, words) {
  leaveScreen(() => {
    state.view = "flash";
    state.query = "";
    quiz = null;
    flash = { deck: [w, ...words.filter(x => x !== w)], i: 0, flipped: true, ok: 0 };
    render();
  });
  speak(w);
  scrollTo(0, 0);
}

function renderFlash() {
  if (!flash) startFlash();
  const toolbar = h("div", { class: "toolbar" },
    h("label", {},
      h("input", { type: "checkbox", checked: state.onlyUnknown, onchange: e => go({ onlyUnknown: e.target.checked }) }),
      "아직 못 외운 단어만"),
    h("span", {}, "그림을 보고 일본어 단어를 떠올려 보세요")
  );
  const main = $("#main");

  if (!flash.deck.length) {
    main.replaceChildren(toolbar, h("p", { class: "empty" },
      state.onlyUnknown && pool().length ? "이 카테고리의 단어를 모두 외웠어요 🎉" : "단어가 없어요."));
    return;
  }
  if (flash.i >= flash.deck.length) {
    main.replaceChildren(toolbar, h("div", { class: "result" },
      h("div", { class: "big" }, `${flash.ok} / ${flash.deck.length}`),
      h("p", {}, "알고 있던 단어 수"),
      h("div", { class: "actions" },
        h("button", { class: "btn", onclick: () => moveFlash(-1) }, "◀ 이전 카드"),
        h("button", { class: "btn primary", onclick: () => go({}) }, "다시 하기"))));
    return;
  }

  const w = flash.deck[flash.i];
  // 예문: [일본어, 한국어 뜻, 출처(1 = Tatoeba)] — 단어·그림에 이어 세 번째 연결 고리
  const ex = typeof EXAMPLES !== "undefined" && EXAMPLES[w.jp];
  const example = ex && h("div", { class: "example" },
    h("div", { class: "ex-jp", lang: "ja" }, ...furigana(ex[0], ex[3])),
    h("div", { class: "ex-ko" }, ex[1]),
    h("div", { class: "ex-tools" },
      h("span", { class: "ex-src" }, ex[2] ? "출처: Tatoeba" : "직접 작성")));
  const answer = flash.flipped
    ? h("div", {},
        h("div", { class: "kana", lang: "ja" }, w.kana !== w.jp ? w.kana : ""),
        h("div", { class: "jp", lang: "ja" }, w.jp),
        h("div", { class: "ko" }, w.ko),
        example)
    : h("div", { class: "q" }, "일본어로 뭐라고 할까요? (눌러서 확인)");

  // 정답을 본 뒤에는 글자를 드래그해서 선택할 수 있도록 버튼이 아닌 일반 영역으로 둔다
  const card = flash.flipped
    ? h("div", { class: "flash flipped" }, pic(w), h("div", { class: "answer" }, answer))
    : h("button", { class: "flash", onclick: flipFlash }, pic(w), h("div", { class: "answer" }, answer));
  // 듣기·복사 버튼은 그림 바로 위에 둔다(휴대폰에서 버튼을 누르러 내려가면 그림이 화면 밖으로 밀리기 때문)
  const tools = flash.flipped && h("div", { class: "actions tools" },
    h("button", { class: "btn small ghost", onclick: () => speak(w) }, "🔊 단어"),
    ex && h("button", { class: "btn small ghost", onclick: () => speakText(ex[0]) }, "🔊 예문"),
    h("button", { class: "btn small ghost", onclick: () => copyText(w.jp) }, `📋 ${w.jp}`),
    w.kana !== w.jp && h("button", { class: "btn small ghost", onclick: () => copyText(w.kana) }, `📋 ${w.kana}`),
    ex && h("button", { class: "btn small ghost", onclick: () => copyText(ex[0]) }, "📋 예문"));
  const actions = flash.flipped
    ? h("div", { class: "actions" },
        h("button", { class: "btn", onclick: () => gradeFlash(false) }, "몰라요"),
        h("button", { class: "btn good", onclick: () => gradeFlash(true) }, "알아요"))
    : h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: flipFlash }, "정답 보기"));

  main.replaceChildren(toolbar, h("div", { class: "stage" },
    h("div", { class: "count nav" },
      h("button", { class: "btn small ghost", disabled: flash.i === 0, onclick: () => moveFlash(-1) }, "◀ 이전"),
      h("span", {}, `${flash.i + 1} / ${flash.deck.length}`),
      h("button", { class: "btn small ghost", onclick: () => moveFlash(1) }, "다음 ▶")),
    tools, card, actions,
    h("div", { class: "keys" }, "키보드: Space 정답 보기 · ↑ 다시 듣기 · ↓ 예문 듣기 · ← 몰라요 · → 알아요 · , 이전 · . 다음")));
}

// 예문의 한자 덩어리마다 읽는 법(공백으로 구분된 readings)을 위에 작게 붙인다
function furigana(text, readings) {
  if (!readings) return [text];
  const rs = readings.split(" ");
  const out = [];
  let last = 0, i = 0;
  for (const m of text.matchAll(/[一-龯々]+/g)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(h("ruby", {}, m[0], h("rt", {}, rs[i++] || "")));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function flipFlash() {
  if (!flash || flash.flipped || flash.i >= flash.deck.length) return;
  flash.flipped = true;
  speak(flash.deck[flash.i]);
  renderFlash();
}

function gradeFlash(isKnown) {
  if (!flash || !flash.flipped || flash.i >= flash.deck.length) return;
  setKnown(flash.deck[flash.i], isKnown);
  // 카드별로 기록해 두어, 이전 카드로 돌아가 다시 답해도 점수가 두 번 세어지지 않게 한다
  (flash.grade ||= [])[flash.i] = isKnown;
  flash.ok = flash.grade.filter(Boolean).length;
  flash.i++;
  flash.flipped = false;
  renderChrome();
  renderFlash();
}

// 이전·다음 카드로 이동한다. 이전 카드는 정답이 보이는 상태로, 다음 카드는 답하지 않고 건너뛴다.
function moveFlash(step) {
  if (!flash) return;
  const i = flash.i + step;
  if (i < 0 || i > flash.deck.length) return;
  if (step > 0 && flash.i >= flash.deck.length) return;
  flash.i = i;
  flash.flipped = step < 0;
  if (hasSpeech) speechSynthesis.cancel();
  renderFlash();
}

/* ---------- 퀴즈 ---------- */
const QUIZ_LEN = 10;

function startQuiz() {
  const qs = shuffle(pool()).slice(0, QUIZ_LEN);
  quiz = { qs, i: 0, score: 0, picked: null, choices: [] };
  if (qs.length) setChoices();
}

function setChoices() {
  const answer = quiz.qs[quiz.i];
  // 같은 카테고리에서 먼저 고르고, 모자라면 전체에서 채운다
  const usable = allWords().filter(w => w.id !== answer.id && w.jp !== answer.jp && w.ko !== answer.ko);
  const same = shuffle(usable.filter(w => w.cat === answer.cat));
  const rest = shuffle(usable.filter(w => w.cat !== answer.cat));
  const others = same.concat(rest).slice(0, 3);
  quiz.choices = shuffle([answer, ...others]);
  quiz.picked = null;
}

function renderQuiz() {
  if (!quiz) startQuiz();
  const modes = [["pic2word", "그림 → 단어"], ["word2pic", "단어 → 그림"]];
  const toolbar = h("div", { class: "toolbar" },
    h("div", { class: "group" }, modes.map(([id, label]) =>
      h("button", { class: "chip", "aria-pressed": String(state.quizMode === id), onclick: () => go({ quizMode: id }) }, label))),
    h("span", {}, quiz.qs.length ? `점수 ${quiz.score}` : "")
  );
  const main = $("#main");

  if (!quiz.qs.length) { main.replaceChildren(toolbar, emptyNote()); return; }
  if (quiz.i >= quiz.qs.length) {
    main.replaceChildren(toolbar, h("div", { class: "result" },
      h("div", { class: "big" }, `${quiz.score} / ${quiz.qs.length}`),
      h("p", {}, quiz.score === quiz.qs.length ? "완벽해요! 🎉" : "틀린 단어는 플래시카드의 ‘아직 못 외운 단어만’에서 다시 볼 수 있어요."),
      h("div", { class: "actions" }, h("button", { class: "btn primary", onclick: () => go({}) }, "한 번 더"))));
    return;
  }

  const answer = quiz.qs[quiz.i];
  const done = quiz.picked !== null;
  const toPic = state.quizMode === "word2pic";

  const prompt = toPic
    ? h("div", { class: "quiz-word" },
        h("div", { class: "kana", lang: "ja" }, answer.kana !== answer.jp ? answer.kana : ""),
        h("div", { class: "jp", lang: "ja" }, answer.jp))
    : pic(answer, "quiz-pic");

  const choices = h("div", { class: "choices" }, quiz.choices.map(w => {
    const cls = ["choice", toPic ? "img" : "",
      done && w.id === answer.id ? "right" : "",
      done && w.id === quiz.picked && w.id !== answer.id ? "wrong" : ""].join(" ");
    return h("button", { class: cls, disabled: done, "aria-label": toPic && !done ? "그림 선택지" : null, onclick: () => pickAnswer(w) },
      toPic ? pic(w) : [h("span", { lang: "ja" }, w.jp), h("small", { lang: "ja" }, w.kana !== w.jp ? w.kana : " ")]);
  }));

  const correct = done && quiz.picked === answer.id;
  const feedback = h("div", { class: "feedback " + (done ? (correct ? "ok" : "no") : "") },
    done ? `${correct ? "정답!" : "아쉬워요."}  ${answer.jp}（${answer.kana}）= ${answer.ko}` : "");

  main.replaceChildren(toolbar, h("div", { class: "stage" },
    h("div", { class: "count" }, `${quiz.i + 1} / ${quiz.qs.length}`),
    prompt, choices, feedback,
    done && h("div", { class: "actions" },
      h("button", { class: "btn primary", id: "nextBtn", onclick: nextQuestion }, quiz.i + 1 < quiz.qs.length ? "다음 문제" : "결과 보기"))));
  if (done) $("#nextBtn").focus();
}

function pickAnswer(w) {
  if (quiz.picked !== null) return;
  const answer = quiz.qs[quiz.i];
  quiz.picked = w.id;
  if (w.id === answer.id) quiz.score++;
  else setKnown(answer, false);
  speak(answer);
  renderChrome();
  renderQuiz();
}

function nextQuestion() {
  quiz.i++;
  if (quiz.i < quiz.qs.length) setChoices();
  renderQuiz();
}

/* ---------- 키보드 ---------- */
document.addEventListener("keydown", e => {
  if (state.view !== "flash" || !flash || $("#addDialog").open) return;
  if (e.target.matches("input, textarea")) return;
  if (e.key === " ") {
    if (!flash.flipped) { e.preventDefault(); flipFlash(); }
  } else if (e.key === "ArrowRight") gradeFlash(true);
  else if (e.key === "ArrowLeft") gradeFlash(false);
  else if (e.key === "," || e.key === "<") moveFlash(-1);
  else if (e.key === "." || e.key === ">") moveFlash(1);
  else if (e.key === "ArrowDown" && flash.flipped && flash.i < flash.deck.length) {
    const ex = typeof EXAMPLES !== "undefined" && EXAMPLES[flash.deck[flash.i].jp];
    if (ex) { e.preventDefault(); speakText(ex[0]); }
  }
  else if (e.key === "ArrowUp" && flash.flipped && flash.i < flash.deck.length) {
    e.preventDefault();
    speak(flash.deck[flash.i]);
  }
});

/* ---------- 내 단어 추가 ---------- */
$("#addCancel").addEventListener("click", () => $("#addDialog").close());
$("#addForm").addEventListener("submit", async e => {
  const f = new FormData(e.target);
  const jp = f.get("jp").trim();
  const ko = f.get("ko").trim();
  let img = f.get("img").trim();
  if (!/^https?:\/\//i.test(img)) img = "";
  if (!jp || !ko) return;
  custom = custom.filter(c => c.jp !== jp).concat({ jp, kana: f.get("kana").trim(), ko, img });
  store.set("kotoba-custom", custom);
  e.target.reset();
  state.cat = "custom";
  state.view = "browse";
  await ensureImages(allWords());
  go({});
});

/* ---------- 시작 ---------- */
(async () => {
  if ("speechSynthesis" in window) speechSynthesis.getVoices(); // 음성 목록 미리 불러오기
  render(); // 먼저 이모지로 보여 주고, 그림이 도착하면 다시 그린다
  if (await ensureImages(allWords())) render();
})();
