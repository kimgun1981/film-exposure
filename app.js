// 화면 동작: 값을 바꾸면 계산(exposure.js)을 다시 돌려 결과를 표시한다.
import {
  APERTURE_SCALES, SHUTTER_SCALES, ISO_LIST, ND_LIST, EV_LIST,
  SCENES, FILMS, findScene, findFilm,
} from './data.js';
import { solve, nearest, formatThirds, formatTime, formatF, tvToSec } from './exposure.js';
import { setupTimer } from './timer.js';

const VERSION = '1.1.0'; // sw.js의 VERSION과 같이 올린다
const STORE_KEY = 'film-exposure:v1';
const DEFAULTS = {
  mode: 'shutter',
  scene: 'sunny',
  ev: 15,
  film: 'none',
  iso: 0, // ISO 100
  nd: 0,
  av: 8, // f/16
  tv: 7, // 1/125
  apScale: 'third',
  shScale: 'full',
  theme: 'dark',
  maxShutter: 13, // 카메라 최고 셔터속도 (Tv). 13 = 1/8000 = 제한 없음
};
const NO_SHUTTER_LIMIT = 13;
const THEMES = {
  dark: { name: '기본', color: '#0f0f11', scheme: 'dark' },
  sun: { name: '햇빛', color: '#f4f4f6', scheme: 'light' },
  red: { name: '야간', color: '#000000', scheme: 'dark' },
};

// 써니16 대표 장면 6종 (원터치 아이콘 칩)
const QUICK_SCENES = [
  { id: 'sunny', icon: '☀️', short: '맑음' },
  { id: 'hazy', icon: '🌤️', short: '옅은구름' },
  { id: 'cloudy', icon: '☁️', short: '흐림' },
  { id: 'shade', icon: '🌳', short: '그늘' },
  { id: 'office', icon: '💡', short: '실내' },
  { id: 'traffic', icon: '🌙', short: '야경' },
];

const SCENE_ICONS = {
  snow: '❄️', sunny: '☀️', hazy: '🌤️', cloudy: '☁️', overcast: '🌥️', shade: '🌳',
  'before-sunset': '🌇', sunset: '🌅', 'after-sunset': '🌆',
  neon: '🏮', 'bright-street': '🏙️', 'night-street': '🌃', amusement: '🎡',
  traffic: '🌙', floodlit: '🏛️', 'distant-lights': '🌉',
  stage: '🎭', office: '💡', home: '🏠',
  moon: '🌕', moonlit: '🌌', custom: '🎛️',
};

function filmBrand(film) {
  const id = film.id;
  if (id === 'none') return { code: 'STD', color: '#f5b301' };
  if (id === 'generic') return { code: 'ETC', color: '#a1a1aa' };
  if (id.startsWith('kentmere')) return { code: 'KNT', color: '#d4d4d8' };
  if (['panf50', 'fp4', 'hp5', 'delta100', 'delta400', 'delta3200', 'xp2', 'sfx', 'ortho'].includes(id)) {
    return { code: 'ILF', color: '#e4e4e7' };
  }
  if (['acros2', 'c200', 'superia400', 'fuji200', 'fuji400', 'velvia50', 'velvia100', 'provia100f'].includes(id)) {
    return { code: 'FUJ', color: '#10b981' };
  }
  return { code: 'KOD', color: '#f5b301' };
}

const $ = (id) => document.getElementById(id);

// ── 저장 (앱을 다시 열어도 마지막 설정 유지) ──────────────
function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}
function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch { /* 사생활 보호 모드 등 */ }
}
let state = load();

const apertures = () => APERTURE_SCALES[state.apScale] || APERTURE_SCALES.third;
// 셔터 목록: 설정에서 고른 "카메라 최고 셔터속도"보다 빠른 값은 뺀다
const shutterCache = {};
const shutters = () => {
  const scale = SHUTTER_SCALES[state.shScale] ? state.shScale : 'full';
  const max = Number(state.maxShutter) || NO_SHUTTER_LIMIT;
  const key = `${scale}:${max}`;
  shutterCache[key] ??= SHUTTER_SCALES[scale].filter((s) => s.value <= max + 1e-9);
  return shutterCache[key];
};
const shutterLimited = () => (Number(state.maxShutter) || NO_SHUTTER_LIMIT) < NO_SHUTTER_LIMIT;
const evList = EV_LIST.map((e) => ({ value: e.value, label: formatThirds(e.value, false) }));

// ── 조절 다이얼/스텝퍼: ‹ 값 › (값 글자를 누르면 선택창) ────
function makeStepper(rowId, key, getList) {
  const row = $(rowId);
  const select = row.querySelector('select');
  const label = row.querySelector('.pick-label');
  const prev = row.querySelector('.prev');
  const next = row.querySelector('.next');
  let filledWith = null;

  const indexOf = (value) => getList().indexOf(nearest(getList(), value));

  function fill() {
    const list = getList();
    if (filledWith === list) return;
    select.innerHTML = '';
    list.forEach((item, i) => select.add(new Option(item.label, String(i))));
    filledWith = list;
  }
  function step(d) {
    const list = getList();
    const i = indexOf(state[key]) + d;
    if (i < 0 || i >= list.length) return;
    state[key] = list[i].value;
    onInput(key);
  }
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  select.addEventListener('change', () => {
    state[key] = getList()[Number(select.value)].value;
    onInput(key);
  });

  return {
    show(value, auto = false, text = null) {
      fill();
      const list = getList();
      const i = indexOf(value);
      select.value = String(i);
      const shown = text || list[i].short || list[i].label;
      label.textContent = shown;
      label.classList.toggle('long', shown.length > 6);
      row.classList.toggle('auto', auto);
      select.disabled = auto;
      prev.disabled = auto || i <= 0;
      next.disabled = auto || i >= list.length - 1;
    },
  };
}

const rows = {
  ev: makeStepper('row-ev', 'ev', () => evList),
  iso: makeStepper('row-iso', 'iso', () => ISO_LIST),
  nd: makeStepper('row-nd', 'nd', () => ND_LIST),
  av: makeStepper('row-aperture', 'av', apertures),
  tv: makeStepper('row-shutter', 'tv', shutters),
};

// ── 써니16 빠른 아이콘 칩 + 전체 장면·필름 선택창 ───────────
const sceneChipsBox = $('sceneChips');
const quickChipEls = QUICK_SCENES.map((q) => {
  const s = findScene(q.id);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'scene-chip';
  btn.dataset.id = q.id;
  const ico = document.createElement('span');
  ico.className = 'ico';
  ico.textContent = q.icon;
  const nm = document.createElement('span');
  nm.className = 'nm';
  nm.textContent = q.short;
  const evn = document.createElement('span');
  evn.className = 'evn';
  evn.textContent = `EV ${formatThirds(s.ev, false)}`;
  btn.append(ico, nm, evn);
  btn.addEventListener('click', () => {
    state.scene = q.id;
    if (s.ev != null) state.ev = s.ev;
    onInput('scene');
  });
  sceneChipsBox.appendChild(btn);
  return { id: q.id, ev: s.ev, el: btn };
});

function fillGrouped(select, groups) {
  for (const g of groups) {
    const og = document.createElement('optgroup');
    og.label = g.group;
    for (const item of g.items) {
      const label = item.ev == null ? item.label : `${item.label} · EV ${formatThirds(item.ev, false)}`;
      og.appendChild(new Option(label, item.id));
    }
    select.appendChild(og);
  }
}
const sceneSel = $('sceneSel');
const filmSel = $('filmSel');
fillGrouped(sceneSel, SCENES);
fillGrouped(filmSel, FILMS);

sceneSel.addEventListener('change', () => {
  state.scene = sceneSel.value;
  const s = findScene(state.scene);
  if (s.ev != null) state.ev = s.ev;
  onInput('scene');
});
filmSel.addEventListener('change', () => {
  state.film = filmSel.value;
  const f = findFilm(state.film);
  if (f.iso) state.iso = nearest(ISO_LIST, Math.log2(f.iso / 100)).value;
  onInput('film');
});

document.querySelectorAll('#modeSeg button').forEach((b) =>
  b.addEventListener('click', () => {
    state.mode = b.dataset.mode;
    onInput('mode');
  }),
);

// 듀얼 다이얼 상단 제목을 누르면 자동 계산 대상을 빠르게 전환
$('headAv').addEventListener('click', () => {
  state.mode = state.mode === 'aperture' ? 'shutter' : 'aperture';
  onInput('mode');
});
$('headTv').addEventListener('click', () => {
  state.mode = state.mode === 'shutter' ? 'aperture' : 'shutter';
  onInput('mode');
});

function onInput() {
  render();
  save();
}

// ── 타이머 연결 ─────────────────────────────────────────
const timer = setupTimer();
let timerSeconds = 0;
let timerContext = '';
const openCurrentTimer = () => timer.open(timerSeconds > 1 ? timerSeconds : 10, timerContext);
$('timerBtn').addEventListener('click', openCurrentTimer);
$('flowTimerBtn').addEventListener('click', openCurrentTimer);
$('topTimerBtn').addEventListener('click', openCurrentTimer);

// ── 노출계 LED 도트 생성 (−3 ~ +3, ⅓스톱마다 19개) ───────
const ledDots = [];
for (let i = 0; i <= 18; i++) {
  const dot = document.createElement('span');
  dot.className = 'led-dot' + (i % 3 === 0 ? ' major' : '') + (i === 9 ? ' center' : '');
  $('meterTicks').appendChild(dot);
  ledDots.push(dot);
}

function meterText(d) {
  if (Math.abs(d) < 1 / 6) return '● 적정 노출';
  if (Math.abs(d) <= 0.5) return `거의 적정 (${formatThirds(d)}스톱)`;
  return d > 0
    ? `▲ ${formatThirds(d)}스톱 과다 · 밝게 찍힘`
    : `▼ ${formatThirds(d)}스톱 부족 · 어둡게 찍힘`;
}

function makeFlowChip(text, isFinal = false) {
  const span = document.createElement('span');
  span.className = isFinal ? 'flow-chip final' : 'flow-chip';
  span.textContent = text;
  return span;
}
function makeFlowArrow() {
  const span = document.createElement('span');
  span.className = 'flow-arrow';
  span.textContent = '→';
  return span;
}

function reciprocityNotes(r, film, notes) {
  const rc = r.rc;
  if (!rc) return;
  const source = film.recip.source ? ` — ${film.recip.source}` : '';
  if (rc.applied) {
    if (r.mode === 'shutter') {
      // 시간 변화 단계는 상단 뷰파인더 플로우 띠에 표시되므로 보정 스톱과 출처를 안내
      notes.push(['info', `장노출 보정(상반칙불궤): ${formatThirds(rc.stops)}스톱 더 노출${source}`]);
    } else {
      notes.push(['info', `장노출 보정(상반칙불궤): 셔터 ${formatTime(r.exposureTime)}는 이 필름에 약 ${formatTime(r.effectiveTime)} 효과라 ${formatThirds(rc.stops)}스톱 손실을 반영했습니다${source}`]);
    }
    if (rc.outOfRange) {
      notes.push(['warn', `제조사 자료 범위를 넘어 추정한 값입니다. 여유 있게 노출하세요.${film.recip.limitNote ? ` ${film.recip.limitNote}` : ''}`]);
    }
    // 제조사 자료 범위 안이어도 아주 긴 노출은 보정값 오차가 커진다
    const baseTime = r.mode === 'shutter' ? r.metered : r.effectiveTime;
    if (!rc.outOfRange && baseTime > 100) {
      notes.push(['warn', '보정 전 계산이 100초를 넘는 아주 긴 노출입니다. 이런 시간대는 보정값 오차가 커서 제조사도 시험 촬영을 권장합니다. 시간을 바꿔 가며 여러 장 찍어 두세요.']);
    }
    if (film.recip.cc) notes.push(['info', film.recip.cc]);
    if (film.recip.approx) notes.push(['warn', '일반 근사값입니다. 필름 제조사 자료가 있으면 그 값을 우선하세요.']);
  } else if (rc.noData) {
    notes.push(['warn', '이 필름은 1초보다 긴 노출의 보정 자료가 앱에 없습니다. 중요한 촬영이면 테스트하거나, 필름에서 "기타 필름 · 일반 보정"을 골라 참고하세요.']);
  }
}

// ── 결과 그리기 ─────────────────────────────────────────
function render() {
  const film = findFilm(state.film);
  const scene = findScene(state.scene);
  const brand = filmBrand(film);
  document.body.style.setProperty('--brand-tag', brand.color);

  // 눈금 단위를 바꿨을 수 있으므로 현재 눈금의 가장 가까운 값으로 맞춘다
  state.av = nearest(apertures(), state.av).value;
  state.tv = nearest(shutters(), state.tv).value;
  const r = solve({
    mode: state.mode,
    ev: state.ev,
    iso: state.iso,
    nd: state.nd,
    av: state.av,
    tv: state.tv,
    recip: film.recip,
    apertures: apertures(),
    shutters: shutters(),
  });
  // 자동으로 계산된 값은 저장해 둔다 → 모드를 바꿔도 그 값에서 이어진다
  state.av = r.av;
  state.tv = r.tv;

  // 모드 스위치
  document.querySelectorAll('#modeSeg button').forEach((b) =>
    b.classList.toggle('on', b.dataset.mode === state.mode),
  );

  const isoItem = nearest(ISO_LIST, state.iso);
  const ndItem = nearest(ND_LIST, state.nd);
  const avPick = nearest(apertures(), r.av);
  const tvPick = nearest(shutters(), r.tv);

  // 장면·필름·다이얼 값 표시
  sceneSel.value = scene.id;
  filmSel.value = film.id;
  rows.ev.show(state.ev);
  rows.iso.show(state.iso);
  rows.nd.show(state.nd, false, ndItem.name);
  rows.av.show(r.av, state.mode === 'aperture');
  rows.tv.show(
    r.tv,
    state.mode === 'shutter',
    state.mode === 'shutter' && r.bulb ? `B · ${formatTime(r.time)}` : null,
  );

  // 써니16 퀵 칩 활성 표시
  const evDiff = scene.ev == null ? 0 : state.ev - scene.ev;
  for (const chip of quickChipEls) {
    chip.el.classList.toggle('active', scene.id === chip.id && Math.abs(evDiff) < 1e-6);
  }

  const sceneHint = $('sceneHint');
  sceneHint.hidden = Math.abs(evDiff) < 1e-6;
  sceneHint.textContent = `장면 기준 EV ${formatThirds(scene.ev ?? 0, false)}에서 ${formatThirds(evDiff)}스톱 조정됨`;

  // 필름 배지 및 증감·ND 보조 정보
  $('canisterCode').textContent = brand.code;
  $('canisterIso').textContent = isoItem.label;
  $('filmMetaTag').textContent = film.slide ? '슬라이드(리버설)' : film.id === 'none' ? '' : '장노출 보정 지원';

  const filmHint = $('filmHint');
  filmHint.hidden = film.id === 'none';
  if (film.recip.type !== 'none') {
    const boxIso = film.iso ? `박스 감도 ISO ${film.iso}` : '감도는 직접 맞추세요';
    filmHint.textContent = `${boxIso} · 장노출 보정: ${film.recip.source}`;
  }

  const boxIsoVal = film.iso ? Math.log2(film.iso / 100) : null;
  const isoDiff = boxIsoVal == null ? 0 : state.iso - boxIsoVal;
  $('isoPushNote').textContent = Math.abs(isoDiff) >= 1 / 6
    ? `${formatThirds(isoDiff)}스톱 ${isoDiff > 0 ? '증감' : '감감'}`
    : '';
  $('ndStopsNote').textContent = state.nd > 0 ? `−${state.nd}스톱` : '0스톱';

  // 듀얼 다이얼 배지 글자
  $('badgeAv').textContent = state.mode === 'aperture' ? '자동 계산' : state.mode === 'manual' ? '수동' : '고정';
  $('badgeTv').textContent = state.mode === 'shutter' ? '자동 계산' : state.mode === 'manual' ? '수동' : '고정';

  // 상단 뷰파인더 메타 & 조리개·셔터 쌍 표시
  const icon = SCENE_ICONS[scene.id] || '☀️';
  const sceneShort = scene.id === 'custom' ? '직접 입력' : scene.label.split(' · ')[0].split(' (')[0];
  $('vfScene').textContent = `${icon} ${sceneShort} · EV ${formatThirds(state.ev, false)}`;
  $('vfFilm').textContent = film.id === 'none'
    ? `ISO ${isoItem.label}`
    : `${film.label.replace(/^(Ilford|Kodak|Fujifilm|Fujicolor|Fujichrome|Kentmere)\s+/i, '')} · ISO ${isoItem.label}`;

  const vfAvText = avPick.label;
  const vfTvText = state.mode === 'shutter' && r.bulb ? formatTime(r.time) : tvPick.label;
  $('vfAv').textContent = vfAvText;
  $('vfTv').textContent = vfTvText;
  $('vfAv').classList.toggle('long', vfAvText.length > 6);
  $('vfTv').classList.toggle('long', vfTvText.length > 6);
  $('vfSlotAv').classList.toggle('is-auto', state.mode === 'aperture');
  $('vfSlotTv').classList.toggle('is-auto', state.mode === 'shutter');
  $('vfAutoAv').hidden = state.mode !== 'aperture';
  $('vfAutoTv').hidden = state.mode !== 'shutter';

  // 부제 및 안내 문구 계산
  const notes = [];
  let subText = '';

  if (state.mode === 'shutter') {
    if (r.bulb) {
      const d = r.pickDeviation;
      subText = Math.abs(d) < 1 / 6
        ? `B(벌브) 촬영 · 카메라 눈금 ${tvPick.label}과 같음`
        : `B(벌브) 촬영 · 가까운 눈금 ${tvPick.label} (${formatThirds(d)}스톱)`;
      notes.push(['info', '1초보다 길면 셔터를 B(벌브)에 놓고 타이머로 시간을 재세요. 카메라에 같은 눈금이 있으면 그대로 써도 됩니다.']);
    } else {
      subText = `계산값 ${formatTime(r.time)}`;
      if (Math.abs(r.deviation) >= 1 / 6) subText += ` · 눈금 차이 ${formatThirds(r.deviation)}스톱`;
    }
    if (r.range === 'bright') {
      const limit = shutterLimited() ? `이 카메라의 최고 셔터속도 ${shutters()[0].label}` : shutters()[0].label;
      notes.push(['bad', `너무 밝습니다. ${limit}보다 빠른 셔터가 필요해요. 조리개를 조이거나, ND 필터를 추가하거나, 감도가 낮은 필름을 쓰세요.`]);
    } else if (r.range === 'long') {
      notes.push(['warn', '1시간이 넘는 아주 긴 노출입니다. 조리개를 열거나 감도를 높이는 것도 고려하세요.']);
    }
    if (!shutterLimited() && !r.bulb && r.tv > 10 + 1e-6 && !r.range) {
      notes.push(['warn', '옛 기계식 카메라는 최고 셔터속도가 1/500~1/1000인 경우가 많습니다. 설정에서 "카메라 최고 셔터속도"를 맞춰 두면 그 범위 안에서 계산합니다.']);
    }
  } else if (state.mode === 'aperture') {
    subText = `계산값 ${formatF(r.exactAv)}`;
    if (Math.abs(r.deviation) >= 1 / 6) subText += ` · 눈금 차이 ${formatThirds(r.deviation)}스톱`;
    if (r.range === 'dark') {
      notes.push(['bad', `너무 어둡습니다. ${apertures()[0].label}보다 더 열어야 해요. 셔터를 느리게 하거나 감도를 높이거나 ND를 빼세요.`]);
    } else if (r.range === 'bright') {
      notes.push(['bad', `너무 밝습니다. ${apertures().at(-1).label}보다 더 조여야 해요. 셔터를 빠르게 하거나 ND 필터를 추가하세요.`]);
    }
  } else {
    subText = `적정 참고: 셔터 ${r.suggestShutter.label} 또는 조리개 ${r.suggestAperture.label}`;
    if (film.slide) {
      if (Math.abs(r.deviation) >= 1 / 6) notes.push(['warn', '슬라이드 필름은 ⅓스톱 차이에도 결과가 달라집니다. 적정 노출에 맞추세요.']);
    } else if (r.deviation >= 1 / 6 && r.deviation < 2.5) {
      notes.push(['info', '네거티브 필름은 1~2스톱 과다까지는 대체로 괜찮습니다. 슬라이드 필름은 맞추는 것이 좋습니다.']);
    }
  }

  reciprocityNotes(r, film, notes);

  const timeForTimer = state.mode === 'shutter' ? r.time : tvToSec(state.tv);
  if (timeForTimer > 1 + 1e-9) {
    if (film.recip.type === 'none') notes.push(['info', '필름을 고르면 장노출 보정(상반칙불궤)도 함께 계산합니다.']);
    if (state.mode !== 'shutter') notes.push(['info', '1초보다 길면 셔터를 B(벌브)에 놓고 타이머로 시간을 재세요.']);
  }

  $('resultSub').textContent = subText;

  // 세그먼트 LED 노출계 점등
  const clamped = Math.max(-3, Math.min(3, r.deviation));
  const activeIdx = Math.round(9 + clamped * 3);
  const absDev = Math.abs(r.deviation);
  const tone = absDev < 1 / 6 ? 'good' : absDev <= 1 + 1e-6 ? 'warn' : 'bad';
  ledDots.forEach((dot, idx) => {
    dot.classList.remove('lit-good', 'lit-warn', 'lit-bad');
    const between = idx >= Math.min(9, activeIdx) && idx <= Math.max(9, activeIdx);
    if (idx === activeIdx || (absDev >= 0.3 && between && idx % 3 === 0)) {
      dot.classList.add(`lit-${tone}`);
    }
  });
  const mText = $('meterText');
  mText.textContent = meterText(r.deviation);
  mText.className = `meter-text ${tone}`;

  // ND + 상반칙불궤 계산 단계 플로우 띠
  const flowStrip = $('flowStrip');
  const flowSteps = $('flowSteps');
  const flowTimerBtn = $('flowTimerBtn');
  flowSteps.innerHTML = '';
  const hasShutterSteps = state.mode === 'shutter' && (state.nd > 0 || r.rc?.applied);
  const isLongExposure = timeForTimer > 1 + 1e-9;

  if (hasShutterSteps) {
    if (state.nd > 0) {
      flowSteps.append(
        makeFlowChip(`기본 ${formatTime(r.noNdTime)}`),
        makeFlowArrow(),
        makeFlowChip(`${ndItem.name} ${formatTime(r.metered)}`, !r.rc?.applied),
      );
      if (r.rc?.applied) {
        flowSteps.append(makeFlowArrow(), makeFlowChip(`보정 ${formatTime(r.time)}`, true));
      }
    } else if (r.rc?.applied) {
      flowSteps.append(
        makeFlowChip(`측정 ${formatTime(r.metered)}`),
        makeFlowArrow(),
        makeFlowChip(`보정 ${formatTime(r.time)}`, true),
      );
    }
  } else if (isLongExposure) {
    flowSteps.append(makeFlowChip(`장노출 ${formatTime(timeForTimer)} · B(벌브)`, true));
  }
  flowTimerBtn.hidden = !isLongExposure;
  flowStrip.hidden = !hasShutterSteps && !isLongExposure;

  // 참고 사항 카드 + 하단 타이머 큰 버튼
  const list = $('notes');
  list.innerHTML = '';
  for (const [kind, text] of notes) {
    const li = document.createElement('li');
    li.className = kind;
    li.textContent = text;
    list.appendChild(li);
  }
  const timerBtn = $('timerBtn');
  timerSeconds = timeForTimer;
  timerContext = film.id === 'none'
    ? (state.nd > 0 ? `${ndItem.name} 적용 장노출` : 'B(벌브) 촬영 카운트다운')
    : `${film.label} · ${r.rc?.applied ? '상반칙불궤 보정 반영' : '장노출 타이머'}`;
  timerBtn.hidden = !isLongExposure;
  timerBtn.textContent = `장노출 타이머 열기 · ${formatTime(timeForTimer)}`;
  $('notesCard').hidden = notes.length === 0 && timerBtn.hidden;

  $('maxShutterSel').value = String(Number(state.maxShutter) || NO_SHUTTER_LIMIT);
  applyTheme();
}

// ── 화면 모드 ───────────────────────────────────────────
function applyTheme() {
  const t = THEMES[state.theme] || THEMES.dark;
  document.body.dataset.theme = state.theme;
  document.querySelector('meta[name="theme-color"]').content = t.color;
  document.querySelector('meta[name="color-scheme"]').content = t.scheme;
  $('themeBtn').textContent = `화면: ${t.name}`;
  markSeg('themeSeg', state.theme);
}
$('themeBtn').addEventListener('click', () => {
  const keys = Object.keys(THEMES);
  state.theme = keys[(keys.indexOf(state.theme) + 1) % keys.length];
  onInput('theme');
});

// ── 설정 창 ─────────────────────────────────────────────
function markSeg(id, value) {
  document.querySelectorAll(`#${id} button`).forEach((b) => b.classList.toggle('on', b.dataset.value === value));
}
function bindSeg(id, key) {
  document.querySelectorAll(`#${id} button`).forEach((b) =>
    b.addEventListener('click', () => {
      state[key] = b.dataset.value;
      markSeg(id, state[key]);
      onInput(key);
    }),
  );
  markSeg(id, state[key]);
}
bindSeg('apScaleSeg', 'apScale');
bindSeg('shScaleSeg', 'shScale');
bindSeg('themeSeg', 'theme');
$('maxShutterSel').addEventListener('change', (e) => {
  state.maxShutter = Number(e.target.value);
  onInput('maxShutter');
});

const settings = $('settings');
$('settingsBtn').addEventListener('click', () => settings.showModal());
$('settingsClose').addEventListener('click', () => settings.close());
settings.addEventListener('click', (e) => { if (e.target === settings) settings.close(); });
$('resetBtn').addEventListener('click', () => {
  if (!confirm('모든 설정을 처음 상태로 되돌릴까요?')) return;
  state = { ...DEFAULTS };
  ['apScaleSeg', 'shScaleSeg', 'themeSeg'].forEach((id, i) => markSeg(id, [state.apScale, state.shScale, state.theme][i]));
  onInput('reset');
  settings.close();
});
$('versionText').textContent = `버전 ${VERSION}`;

render();

// ── 화면 확대 막기 ──────────────────────────────────────
// 아이폰 사파리는 확대 금지 설정(viewport)을 무시하므로 두 손가락 확대 동작을 직접 막는다.
// 한 손가락 스크롤·탭은 그대로 동작한다.
['gesturestart', 'gesturechange', 'gestureend'].forEach((type) =>
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false }),
);
document.addEventListener('touchmove', (e) => {
  if (e.touches.length > 1) e.preventDefault();
}, { passive: false });

// ── 오프라인 설치 (서비스 워커) + 새 버전 알림 ────────────
// 앱을 쓰는 중에 새 버전이 받아지면 아래쪽에 "적용하기" 띠를 띄운다.
// 타이머 도중 갑자기 새로고침되지 않도록 자동으로 바꾸지 않고 직접 누르게 한다.
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller; // 처음 설치할 때는 띄우지 않음
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    $('updateBar').hidden = false;
    document.body.classList.add('has-update'); // 띠가 맨 아래 셔터 줄을 가리지 않게 여백 추가
  });
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    // 홈 화면 앱은 다시 열어도 페이지를 새로 읽지 않을 때가 있어서, 화면에 돌아올 때마다 새 버전을 확인한다
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }).catch(() => {});
}
$('updateBtn').addEventListener('click', () => location.reload());
