/* ============================================================
   SIMMONS 해외 매트리스 업계 동향 대시보드
   ============================================================ */

/* ── CSV 파일 경로 (섹션에서 재사용) ── */
const CSV = {
  market: 'market_trends.csv',
  competitor: 'competitor_analysis.csv',
  news: 'industry_news.csv',
  material: 'material_cost.csv',
};

/* ── 데이터셋 정의: 파일명 매핑 + 라벨 (전 섹션 공용) ──
   match: 업로드 파일명에 이 문자열(중 하나)이 포함되면 해당 데이터셋으로 자동 매핑. */
const DATASETS = [
  { key: 'market', file: CSV.market, match: 'market_trends', label: '해외 시장 동향' },
  { key: 'competitor', file: CSV.competitor, match: 'competitor_analysis', label: '경쟁사 분석' },
  { key: 'news', file: CSV.news, match: 'industry_news', label: '업계 주요 뉴스' },
  // 원자재: material_cost 외에도 원자재성 파일명(FRED 코드 포함)을 폭넓게 수용
  { key: 'material', file: CSV.material, label: '원자재 원가 동향',
    match: ['material_cost', 'material', 'wti', 'crude', 'oil', 'urethane', 'foam', 'steel', 'rubber', 'latex'] },
];

/* ── 공유 스토어: { rows, origin, file } (다른 섹션이 읽어감) ── */
const STORE = {};

/* ============================================================
   공통 유틸
   ============================================================ */

/**
 * parseCsvText(text, opts) — CSV 텍스트를 PapaParse로 파싱한다.
 * @returns {object[]} 객체 배열
 */
function parseCsvText(text, opts = {}) {
  let body = String(text).replace(/^﻿/, '');
  if (body.charCodeAt(0) === 0xFEFF) body = body.slice(1); // 실제 BOM(U+FEFF) 제거
  body = body.replace(/^\\xEF\\xBB\\xBF/, ''); // 리터럴 "\xEF\xBB\xBF" 텍스트로 저장된 BOM 제거
  const parsed = Papa.parse(body, {
    header: true,
    skipEmptyLines: true,
    dynamicTyping: false,
    ...(opts.papa || {}),
  });
  if (parsed.errors && parsed.errors.length) {
    console.warn('[parseCsvText] 파싱 경고:', parsed.errors);
  }
  return parsed.data;
}

/**
 * renderBadge(source) — source 값에 따라 상태 배지 HTML 문자열을 반환한다.
 * 규칙: "실데이터"=초록, "샘플"=회색, "준비중"=주황. (전 섹션 공용)
 */
function renderBadge(source) {
  const key = String(source == null ? '' : source).trim();
  const MAP = {
    '실데이터': { cls: 'badge--real', label: '실데이터' },
    '샘플': { cls: 'badge--sample', label: '샘플' },
    '준비중': { cls: 'badge--pending', label: '준비중' },
  };
  const meta = MAP[key] || { cls: 'badge--sample', label: key || '미상' };
  return `<span class="badge ${meta.cls}">${meta.label}</span>`;
}

/** 공용 빈 데이터 플레이스홀더 (준비중 배지 + 안내) */
function emptyState(msg) {
  return `<div class="empty-state">${renderBadge('준비중')}<span>${escapeHtml(msg || '데이터 준비중')}</span></div>`;
}

/** HTML 이스케이프 (미리보기 테이블 셀 안전 출력용) */
function escapeHtml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** 행 배열에서 source 값 분포를 집계한다. → [{ source, count }] (없으면 []) */
function sourceDistribution(rows) {
  if (!rows.length || !('source' in rows[0])) return null;
  const counts = new Map();
  rows.forEach((r) => {
    const s = String(r.source == null ? '' : r.source).trim() || '미상';
    counts.set(s, (counts.get(s) || 0) + 1);
  });
  return [...counts.entries()].map(([source, count]) => ({ source, count }));
}

/* ============================================================
   섹션 탭 전환
   ============================================================ */
const VIEWS = ['dashboard', 'simmons_news', 'material', 'competitor', 'domestic',
  'patent', 'fx', 'worldclock', 'exh'];

/** 화면 전환: 'dashboard'(그리드) ↔ 개별 섹션(포커스). 차트는 재렌더 없이 CSS로 리플로우 */
function setView(view) {
  if (!VIEWS.includes(view)) view = 'dashboard';
  const content = document.getElementById('content');
  if (!content) return;
  const isDash = view === 'dashboard';
  const wasMat = content.dataset.view === 'material';
  content.dataset.view = view;

  const header = document.getElementById('dashHeader');
  const back = document.getElementById('focusBack');
  if (header) header.style.display = isDash ? 'flex' : 'none';
  if (back) back.style.display = isDash ? 'none' : 'inline-flex';

  document.querySelectorAll('.dash-card').forEach((card) => {
    const sec = card.dataset.section;
    const show = isDash || sec === view;
    card.classList.toggle('is-hidden', !show);
    card.classList.toggle('is-focused', !isDash && sec === view);
  });

  document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('is-active', n.dataset.view === view));
  /* 전시회 아래 3블록은 전용 화면에서만 나온다 — 화면이 바뀔 때마다 다시 그린다.
     (함수 선언은 호이스팅되므로 아래에 정의돼 있어도 여기서 부를 수 있다) */
  /* ★ 지도·목록도 같이 다시 그린다 — 전용 화면에서 건 필터가 요약 카드로
     새지 않게 하려면(exhFilter 가 화면을 보고 판단한다) 화면이 바뀔 때
     세 곳을 모두 새로 그려야 한다. */
  if (typeof exhRenderAll === 'function') exhRenderAll();
  /* 원자재는 메뉴 화면에서만 가지치기 — 들고 날 때 다시 그린다 */
  if (wasMat !== (view === 'material')) renderMaterial();
  history.replaceState(null, '', `#${view}`);
  window.scrollTo(0, 0);
}

/** 네비게이션(사이드바 항목 + 카드 "더보기" + 뒤로가기) 라우팅 */
function initNav() {
  document.querySelectorAll('.nav-item').forEach((n) =>
    n.addEventListener('click', () => setView(n.dataset.view)));
  /* ★ 원자재 [더보기]도 카드를 미리 고르지 않는다 — '원자재 동향' 버튼부터 눌러 들어간다 */
  document.querySelectorAll('.more-link').forEach((m) =>
    m.addEventListener('click', () => setView(m.dataset.view)));
  const back = document.getElementById('focusBack');
  if (back) back.addEventListener('click', () => setView('dashboard'));

  // 딥링크: #market 등
  const initial = location.hash.replace('#', '');
  setView(VIEWS.includes(initial) ? initial : 'dashboard');
}

/* ============================================================
   1) 데이터 업로드 섹션
   ============================================================ */

/** 업로드된 파일명을 데이터셋에 매핑 (파일명 부분일치, 대소문자 무시) */
function matchDataset(filename) {
  const name = filename.toLowerCase();
  return DATASETS.find((ds) => {
    const pats = Array.isArray(ds.match) ? ds.match : [ds.match];
    return pats.some((p) => name.includes(String(p).toLowerCase()));
  }) || null;
}

/** CSV 열 이름으로 섹션 자동 인식 (파일명으로 못 정했을 때). 못 정하면 null */
function detectDatasetByColumns(keys) {
  const lc = (keys || []).map((k) => String(k).trim().toLowerCase());
  const has = (n) => lc.includes(String(n).toLowerCase());
  // UN Comtrade 무역데이터 → 해외 시장 동향(2)
  if (has('reporterISO') || has('reporterDesc') || has('primaryValue') || has('flowDesc')) return 'market';
  // 원자재 원가 동향(5): material 또는 (종가/observation_date)
  if (has('material') || has('종가') || has('observation_date')) return 'material';
  // 경쟁사 분석(3): company/revenue 류
  if (has('company') || lc.some((k) => k.startsWith('revenue') || k.includes('revenue') || k === '매출')) return 'competitor';
  // 커스텀 시장 스키마(region+iso+metric+value) → 시장
  if (has('iso') && has('metric') && has('value')) return 'market';
  // 뉴스(4): 제목+요약/헤드라인
  if ((has('title') || has('headline')) && (has('summary') || has('url'))) return 'news';
  return null;
}

/** 데이터셋 카드 하나를 렌더 */
function renderDatasetCard(ds) {
  const entry = STORE[ds.key];
  const originMeta = {
    upload: { cls: 'ds-origin--upload', label: '업로드됨' },
    default: { cls: 'ds-origin--default', label: '기본값(폴더)' },
    error: { cls: 'ds-origin--error', label: '로드 실패' },
    none: { cls: 'ds-origin--none', label: '미로드' },
  };
  const origin = entry ? entry.origin : 'none';
  const om = originMeta[origin] || originMeta.none;

  let inner;
  if (!entry || origin === 'error') {
    inner = `<div class="ds-empty">${entry && entry.message ? escapeHtml(entry.message) : '데이터 없음'}</div>`;
  } else {
    const rows = entry.rows;
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const preview = rows.slice(0, 10);

    // source 분포
    const dist = sourceDistribution(rows);
    let distHtml;
    if (dist === null) {
      distHtml = `<span class="ds-nodist">source 열 없음</span>`;
    } else {
      distHtml = dist
        .map((d) => `${renderBadge(d.source)}<span class="dist-count">×${d.count}</span>`)
        .join('');
    }

    // 미리보기 테이블
    const thead = `<tr>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>`;
    const tbody = preview
      .map((r) => `<tr>${cols.map((c) => `<td>${escapeHtml(r[c])}</td>`).join('')}</tr>`)
      .join('');

    inner = `
      <div class="ds-meta">
        <span class="ds-file">${escapeHtml(entry.file)}</span>
        <span class="ds-rows">${rows.length.toLocaleString()}행</span>
      </div>
      <div class="ds-dist">${distHtml}</div>
      <div class="ds-preview-wrap">
        <table class="ds-preview">
          <thead>${thead}</thead>
          <tbody>${tbody}</tbody>
        </table>
      </div>
      <div class="ds-note">앞 ${Math.min(10, rows.length)}행 미리보기 · 전체 ${cols.length}개 열</div>`;
  }

  return `
    <div class="ds-card">
      <div class="ds-card__head">
        <span class="ds-card__label">${ds.label}</span>
        <span class="ds-origin ${om.cls}">${om.label}</span>
      </div>
      ${inner}
    </div>`;
}

/** 전체 카드 그리드 렌더 (구 업로드 패널용 — 있으면 그림) + 사이드바 위젯 파일 목록 갱신 */
function renderUploadCards() {
  renderUploadedList();
  const grid = document.getElementById('dsGrid');
  if (!grid) return;
  grid.innerHTML = DATASETS.map(renderDatasetCard).join('');
}

/** 사이드바 업로드 위젯: 로드된 파일 목록(최근 5개) */
function renderUploadedList() {
  const el = document.getElementById('uploadList');
  if (!el) return;
  const items = DATASETS
    .filter((d) => STORE[d.key] && STORE[d.key].rows && STORE[d.key].rows.length)
    .map((d) => ({ label: d.label, file: STORE[d.key].file, rows: STORE[d.key].rows.length, origin: STORE[d.key].origin }));
  if (!items.length) { el.innerHTML = '<div class="uw-empty">아직 없음</div>'; return; }
  el.innerHTML = items.slice(0, 5).map((it) => `
    <div class="uw-file">
      <span class="uw-file__name" title="${escapeHtml(it.file)}">${escapeHtml(it.file)}</span>
      <span class="uw-file__meta">${it.rows.toLocaleString()}행 · ${escapeHtml(it.label)} · ${it.origin === 'upload' ? '업로드' : '기본'}</span>
    </div>`).join('');
}

/** 섹션 자동 배정 대기 목록 (파일명·내용으로 못 정한 파일) */
const _pendingUploads = [];

/** 파일 하나를 읽어 파싱 후 (파일명→열내용) 매핑. 못 정하면 unassigned 반환 */
function ingestFile(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      let rows;
      try { rows = parseCsvText(reader.result); }
      catch (err) { resolve({ ok: false, file: file.name, error: String(err.message || err) }); return; }

      // 1) 파일명 키워드 → 2) 열 이름 내용
      let ds = matchDataset(file.name);
      let how = 'filename';
      if (!ds) {
        const key = detectDatasetByColumns(rows.length ? Object.keys(rows[0]) : []);
        if (key) { ds = DATASETS.find((d) => d.key === key); how = 'columns'; }
      }
      if (ds) {
        STORE[ds.key] = { rows, origin: 'upload', file: file.name };
        resolve({ ok: true, file: file.name, key: ds.key, how });
      } else {
        // 3) 미결정 → 사용자가 드롭다운으로 직접 선택
        resolve({ ok: false, unassigned: true, file: file.name, rows });
      }
    };
    reader.onerror = () => resolve({ ok: false, file: file.name, error: '파일 읽기 실패' });
    reader.readAsText(file, 'utf-8');
  });
}

/** 업로드된 FileList 처리 */
async function handleFiles(fileList) {
  const files = [...fileList].filter((f) => /\.csv$/i.test(f.name));
  const results = await Promise.all(files.map(ingestFile));

  results.forEach((r) => { if (r.unassigned) _pendingUploads.push({ file: r.file, rows: r.rows }); });

  renderUploadCards();
  refreshSections();
  renderPendingUploads();

  const banner = document.getElementById('uploadStatus');
  if (banner) {
    const okCount = results.filter((r) => r.ok).length;
    const unassigned = results.filter((r) => r.unassigned).map((r) => r.file);
    const errored = results.filter((r) => !r.ok && !r.unassigned).map((r) => r.file);
    let msg = `${okCount}개 파일 매핑 완료.`;
    if (unassigned.length) msg += ` 미인식 ${unassigned.length}개 — 아래에서 섹션을 선택하세요.`;
    if (errored.length) msg += ` 읽기 실패: ${errored.join(', ')}`;
    banner.textContent = msg;
    banner.classList.add('is-visible');
  }
  updateResetState();
}

/** 미결정 업로드에 대한 섹션 선택 드롭다운 렌더 */
function renderPendingUploads() {
  const el = document.getElementById('uploadPending');
  if (!el) return;
  if (!_pendingUploads.length) { el.innerHTML = ''; return; }
  const opts = DATASETS.map((d) => `<option value="${d.key}">${escapeHtml(d.label)}</option>`).join('');
  el.innerHTML = _pendingUploads
    .map((p, i) => `
      <div class="pending-row">
        <span class="pending-file">${escapeHtml(p.file)}</span>
        <span class="pending-msg">섹션 자동 인식 실패 — 직접 선택:</span>
        <select class="pending-select" data-i="${i}">${opts}</select>
        <button class="pending-apply" data-i="${i}" type="button">적용</button>
      </div>`)
    .join('');
}

/** 폴더의 CSV를 기본값으로 로드 (업로드 안 된 데이터셋만) */
/** 상시 업로드 위젯 초기화: 정적 DOM 요소를 배선 (드롭존/파일선택/초기화/드롭다운) */
function initUpload() {
  const dz = document.getElementById('dropzone');
  const input = document.getElementById('fileInput');
  const resetBtn = document.getElementById('resetBtn');
  const pendingEl = document.getElementById('uploadPending');
  const browse = document.getElementById('uwBrowse');
  if (!dz || !input) return;

  if (resetBtn) resetBtn.addEventListener('click', resetAllData);
  if (browse) browse.addEventListener('click', () => input.click());

  // 미결정 파일의 섹션 선택 "적용" (위임)
  if (pendingEl) {
    pendingEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.pending-apply');
      if (!btn) return;
      const i = +btn.dataset.i;
      const sel = pendingEl.querySelector(`.pending-select[data-i="${i}"]`);
      const p = _pendingUploads[i];
      if (!sel || !p) return;
      STORE[sel.value] = { rows: p.rows, origin: 'upload', file: p.file };
      _pendingUploads.splice(i, 1);
      renderUploadCards();
      refreshSections();
      renderPendingUploads();
      updateResetState();
    });
  }

  dz.addEventListener('click', () => input.click());
  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); }
  });
  input.addEventListener('change', () => {
    if (input.files.length) handleFiles(input.files);
    input.value = '';
  });

  ['dragenter', 'dragover'].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('is-drag'); })
  );
  ['dragleave', 'dragend', 'drop'].forEach((ev) =>
    dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('is-drag'); })
  );
  dz.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });

  renderUploadCards(); // 초기: 미로드 카드 표시 (자동 적재 없음 — 업로드/[업데이트]로만 채움)
  updateResetState();
}

/** 초기화 버튼 활성/비활성: STORE에 데이터가 하나라도 있으면 활성 */
function updateResetState() {
  const btn = document.getElementById('resetBtn');
  if (!btn) return;
  const hasData = DATASETS.some((ds) => STORE[ds.key] && STORE[ds.key].rows && STORE[ds.key].rows.length);
  btn.disabled = !hasData;
}

/** 초기화: 브라우저 메모리(JS 상태)만 비운다. 서버/저장소·기본 CSV 재로딩 없음 */
function resetAllData() {
  if (!window.confirm('업로드한 데이터를 모두 삭제하고 초기 상태로 되돌립니다. 계속할까요?')) return;

  // 1) 메모리에 올려둔 모든 CSV 데이터(4개 슬롯) 제거
  Object.keys(STORE).forEach((k) => delete STORE[k]);

  // 2) 차트/hover 상태 캐시 비우기
  _compBars = null;
  _pieSlices = null;
  _material = null;

  // 3) 뉴스 필터 상태 초기화
  _newsState.category = '전체';
  _newsState.region = '전체';

  // 4) 파일 input 초기화 → 같은 파일 재업로드 가능
  const input = document.getElementById('fileInput');
  if (input) input.value = '';

  // 5) "N개 파일 매핑 완료" 메시지 + 미결정 대기 목록 제거
  const banner = document.getElementById('uploadStatus');
  if (banner) { banner.textContent = ''; banner.classList.remove('is-visible'); }
  _pendingUploads.length = 0;
  renderPendingUploads();

  // 6) 미리보기 카드 + 2~5번 섹션 차트/표 전부 비우기 (빈 STORE → emptyState/미로드)
  renderUploadCards();
  refreshSections();

  // 7) 버튼 비활성화 (더 이상 지울 데이터 없음). 기본 CSV는 다시 읽지 않음.
  updateResetState();
}

/* ============================================================
   2) 해외 시장 동향 섹션
   ============================================================ */

/** 숫자 파싱 (빈 문자열/미상 → null) */
function num(v) {
  if (v == null || String(v).trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** 값을 "보기 좋은" 상한값으로 올림 (1/2/5 × 10^n) */
function niceMax(v) {
  if (!(v > 0)) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / mag;
  const f = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return f * mag;
}

/* iso3 → 대략적 [경도, 위도] 중심 좌표 (버블 위치용). 없는 코드는 지도에서 생략 */
const ISO_LONLAT = {
  USA: [-98, 39], CAN: [-106, 56], MEX: [-102, 23], BRA: [-52, -10], ARG: [-64, -34], CHL: [-71, -35], COL: [-74, 4], PER: [-76, -10],
  GBR: [-1.5, 52.5], DEU: [10, 51], FRA: [2.5, 46.5], ITA: [12.5, 42], ESP: [-3.7, 40], NLD: [5.5, 52], BEL: [4.5, 50.6],
  POL: [19, 52], SWE: [16, 62], NOR: [9, 61], DNK: [10, 56], CHE: [8, 47], AUT: [14, 47.5], PRT: [-8, 39.5], IRL: [-8, 53],
  FIN: [26, 64], CZE: [15.5, 49.8], ROU: [25, 46], GRC: [22, 39], HUN: [19.5, 47], TUR: [35, 39], UKR: [31, 49], RUS: [90, 62],
  CHN: [104, 35], JPN: [138, 37], KOR: [127.8, 36.5], IND: [79, 22], IDN: [113, -1], VNM: [106, 16], THA: [101, 15],
  MYS: [102, 4], PHL: [122, 12], SGP: [103.8, 1.35], TWN: [121, 23.7], HKG: [114.1, 22.3], PAK: [70, 30], BGD: [90, 24],
  AUS: [134, -25], NZL: [172, -41], SAU: [45, 24], ARE: [54, 24], ISR: [35, 31], EGY: [30, 27], ZAF: [24, -29], NGA: [8, 10],
};

/* metric/flow 코드 → 표시명 (없으면 원문) */
const METRIC_LABEL = {
  import_value: '수입액', export_value: '수출액', market_size: '시장 규모',
  production_value: '생산액', consumption: '소비액', trade_value: '교역액',
  Import: '수입액', Export: '수출액', 'Re-export': '재수출', 'Re-import': '재수입',
};
function metricLabel(m) {
  const k = String(m).trim();
  if (METRIC_LABEL[k]) return METRIC_LABEL[k];
  const low = { import: '수입액', export: '수출액', 're-export': '재수출', 're-import': '재수입' };
  if (low[k.toLowerCase()]) return low[k.toLowerCase()];
  return k.replace(/_/g, ' ');
}

/* 금액 포맷: unit에 billion/million/trillion 있으면 $NB 형태, 아니면 값+단위 */
function fmtMoney(v, unit) {
  if (v == null) return '—';
  const u = String(unit || '').toLowerCase();
  const r2 = (x) => Math.round(x * 100) / 100;
  const n = Number(v);
  if (u.includes('trillion')) return `$${r2(n).toLocaleString()}T`;
  if (u.includes('billion')) return `$${r2(n).toLocaleString()}B`;
  if (u.includes('million')) return `$${r2(n).toLocaleString()}M`;
  return `${r2(n).toLocaleString()} ${String(unit || '').replace(/_/g, ' ')}`.trim();
}

/**
 * getMarketData() — STORE.market을 자동 인식·정규화.
 * UN Comtrade 원본(reporterDesc/reporterISO/primaryValue/flowDesc)과
 * 커스텀 스키마(region/iso/metric/value/unit) 양쪽 지원.
 * 값 없거나 0인 행은 제외. 반환: { rows:[{region,iso,value,unit,metric,yoy,source,isWorld}], isComtrade }
 */
function getMarketData() {
  const entry = STORE.market;
  if (!entry || !entry.rows.length) return null;
  const rows = entry.rows;
  const keys = Object.keys(rows[0]);
  const findKey = (cands) => {
    for (const c of cands) { const hit = keys.find((k) => k.trim().toLowerCase() === c.toLowerCase()); if (hit) return hit; }
    return null;
  };
  const isComtrade = !!(findKey(['reporterISO']) || findKey(['primaryValue']) || findKey(['flowDesc']));

  let regionK, isoK, valueK, metricK, unitK, yoyK, sourceK;
  if (isComtrade) {
    regionK = findKey(['reporterDesc', 'reporter']);
    isoK = findKey(['reporterISO', 'reporter_iso']);
    valueK = findKey(['primaryValue', 'primary_value', 'TradeValue', 'tradeValue', 'value']);
    metricK = findKey(['flowDesc', 'flow']);
    unitK = null; // primaryValue(USD) → 10억 단위 환산
    yoyK = findKey(['yoy_growth_pct', 'yoy']);
    sourceK = findKey(['source']);
  } else {
    regionK = findKey(['region', 'country', 'reporterDesc']);
    isoK = findKey(['iso', 'reporterISO', 'country_iso']);
    valueK = findKey(['value', 'primaryValue']);
    metricK = findKey(['metric', 'flowDesc', 'flow']);
    unitK = findKey(['unit']);
    yoyK = findKey(['yoy_growth_pct', 'yoy']);
    sourceK = findKey(['source']);
  }
  if (!regionK || !valueK) return null;

  const norm = rows
    .map((r) => {
      let value = num(r[valueK]);
      let unit;
      if (isComtrade) {
        value = value == null ? null : value / 1e9; // USD → 10억 단위
        unit = 'USD_billion';
      } else {
        unit = unitK ? String(r[unitK]) : 'USD_billion';
      }
      const region = String(r[regionK] == null ? '' : r[regionK]).trim();
      return {
        region,
        iso: isoK ? String(r[isoK] || '').trim().toUpperCase() : '',
        value,
        unit,
        metric: metricK ? String(r[metricK]).trim() : '(전체)',
        yoy: yoyK ? num(r[yoyK]) : null,
        source: sourceK ? String(r[sourceK]).trim() : (isComtrade ? '실데이터' : null),
        isWorld: region.toLowerCase() === 'world',
      };
    })
    .filter((r) => r.region && r.value != null && r.value !== 0); // 값 없거나 0 제외

  return { rows: norm, isComtrade };
}

/* ── 시몬스 코리아 소식 (Google News RSS) ─────────────────────────────── */
let _simmonsNews = null; // { status, items:[{title,source,date,link,image}] }

/** 매일 아침 다른 6건 — 수집기가 쌓아 둔 사진 있는 기사 풀(pool)을 한국 날짜 기준으로 6건씩 돌린다.
    풀이 7건 미만이면 수집된 최신 6건(items)을 그대로 쓴다. */
function dailySimmonsItems(sn) {
  const pool = (sn.pool || []).filter((p) => p && p.image && p.link);
  if (pool.length <= 6) return sn.items;
  const day = Math.floor((Date.now() + 9 * 3600e3) / 864e5);   // 한국 시간 기준 날짜 번호
  const start = (day * 6) % pool.length;
  const pick = [];
  for (let i = 0; i < 6; i++) pick.push(pool[(start + i) % pool.length]);
  return pick.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

/** 응답의 simmons_news 저장 후 섹션 갱신 */
function applySimmonsNewsUpdate(data) {
  const sn = data && data.sections && data.sections.simmons_news;
  if (!sn) return;
  _simmonsNews = Object.assign({}, sn, { items: dailySimmonsItems(sn) });
  if (sn.status && sn.status !== 'ok') console.warn('[update] simmons_news:', sn.reason || sn.status);
  renderSimmonsNews();
  renderSimmonsNew();   // SIMMONS NEW(공식몰 신제품) — 업데이트를 눌러야 나온다
}

/** 시몬스 코리아 소식 — 썸네일 카드 그리드 (제목 클릭 → 원문 새 탭) */
function renderSimmonsNews() {
  const el = document.getElementById('simmonsNewsGrid');
  if (!el) return;
  const items = (_simmonsNews && Array.isArray(_simmonsNews.items)) ? _simmonsNews.items : null;
  if (!items || !items.length) {
    const msg = (_simmonsNews && _simmonsNews.status && _simmonsNews.status !== 'ok')
      ? _simmonsNews.status : '데이터 없음';
    el.innerHTML = emptyState(msg);
    return;
  }
  el.innerHTML = items.map((it) => {
    const url = safeUrl(it.link);
    const img = imgUrl(it.image);
    // 썸네일: 이미지 있으면 표시(로드 실패 시 그라데이션+워드마크로 대체), 없으면 그라데이션
    const thumb = img
      ? `<div class="sk-card__thumb"><img src="${escapeHtml(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-orig="${escapeHtml(safeUrl(it.image) || img)}" onerror="skImgFallback(this)"><span class="sk-card__wm">SIMMONS</span></div>`
      : `<div class="sk-card__thumb sk-card__thumb--ph"><span class="sk-card__wm">SIMMONS</span></div>`;
    const tag = url ? 'a' : 'div';
    const attrs = url ? ` href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"` : '';
    return `<${tag} class="sk-card"${attrs}>
      ${thumb}
      <div class="sk-card__body">
        <h3 class="sk-card__title">${escapeHtml(it.title)}</h3>
        <div class="sk-card__meta">${escapeHtml(it.source || '')}${it.date ? '<span class="sk-dot"></span>' + escapeHtml(it.date) : ''}</div>
      </div>
    </${tag}>`;
  }).join('');
}



/* ── SIMMONS IG (Instagram @simmonskorea · Apify Instagram Scraper) ──────
   ★ 토큰은 화면 코드에 없다. 서버(api/instagram.py)만 APIFY_TOKEN 을 안다.
   ★ 평소에는 미리 수집해 커밋해 둔 public/data/instagram.json 을 읽는다(호출 0회).
     파일이 없을 때만 /api/instagram 으로 폴백한다 — 국내·국외 정적 JSON 과 같은 방식. */
const IG_DATA_URL = 'public/data/instagram.json';
let _igData = null;   // { status, username, items:[{id,caption,image,link,date}] }

/** 데이터 로드. 실패해도 다른 카드에 영향을 주지 않는다(국외 로더와 같은 모양). */
async function fetchInstagram() {
  try {
    const res = await fetch(IG_DATA_URL, { cache: 'no-store' });
    if (res.ok) {
      const d = await res.json();
      if (d && Array.isArray(d.items) && d.items.length) {
        _igData = Object.assign({ status: 'ok' }, d);
        renderInstagram();
        return;
      }
    } else if (res.status !== 404) {
      console.warn('[instagram] 정적 파일 HTTP', res.status, '→ /api/instagram 으로 폴백');
    }
    // 파일이 없거나 비었으면 서버리스 함수에 물어본다(로컬 개발·첫 배포 직후)
    const r2 = await fetch(API_BASE + '/api/instagram', { cache: 'no-store' });
    if (!r2.ok) throw new Error('HTTP ' + r2.status);
    _igData = await r2.json();
  } catch (e) {
    _igData = { status: 'error', items: [], reason: (e && e.message) || String(e) };
    console.warn('[instagram] 로드 실패:', e);
  }
  renderInstagram();
}

/** 상태값 → 화면에 띄울 안내 문구. 지어내지 않고 이유를 그대로 말한다. */
function igEmptyMsg(d) {
  if (!d) return '업데이트를 누르면 최신 게시물을 불러옵니다';
  if (d.status === 'no_key') return 'Instagram 연동 준비 중 (APIFY_TOKEN 필요)';
  if (d.status === 'error') return '게시물을 불러오지 못했습니다' + (d.reason ? ' — ' + d.reason : '');
  return '게시물이 없습니다';
}

/** SIMMONS IG — 이미지 + 캡션 요약 + '인스타그램에서 보기' 카드 그리드 */
function renderInstagram() {
  const el = document.getElementById('igGrid');
  if (!el) return;
  const items = (_igData && Array.isArray(_igData.items)) ? _igData.items : null;
  if (!items || !items.length) {
    el.innerHTML = emptyState(igEmptyMsg(_igData));
    return;
  }
  el.innerHTML = items.map((it) => {
    const url = safeUrl(it.link);
    const img = imgUrl(it.image);
    // 이미지가 없거나 로드에 실패하면 대체 블록(크림슨 그라데이션 + 안내 문구)을 보여준다.
    // 인스타그램 CDN 주소는 서명이 만료되면 404 가 나므로 실패는 정상 경로로 다룬다.
    const thumb = img
      ? `<div class="ig-card__thumb"><img src="${escapeHtml(img)}" alt="${escapeHtml(it.caption || 'Instagram 게시물')}"
           loading="lazy" referrerpolicy="no-referrer"
           onerror="this.closest('.ig-card').classList.add('ig-card--noimg');this.parentNode.remove()"></div>`
      : '';   // 사진이 없거나 못 불러오면 사진 칸을 없애고 글·링크 버튼만 보인다(만료된 인스타 사진 주소가 흔하다)
    const cap = String(it.caption || '').trim();
    return `<div class="ig-card${img ? '' : ' ig-card--noimg'}">
      ${thumb}
      <div class="ig-card__body">
        <p class="ig-card__cap">${cap ? escapeHtml(cap) : '<span class="ig-card__nocap">캡션 없음</span>'}</p>
        <div class="ig-card__foot">
          ${it.date ? `<span class="ig-card__date">${escapeHtml(it.date)}</span>` : ''}
          ${url ? `<a class="ig-card__link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">인스타그램에서 보기 ›</a>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}


/* ============================================================
   3) 경쟁사 분석 섹션 — 국외(Global) / 국내(Korea) 두 그룹
   국외: SEC EDGAR 최근 분기(10-Q) 매출·순이익 + 전년 동기 대비(YoY).
   국내: 준비중(추후 DART).  ※ 경쟁사 섹션은 .viz-root 밖 → 전역(:root) 색 토큰 사용
   ============================================================ */
const COMP_COLORS = ['var(--blue)', 'var(--green)', 'var(--amber)', 'var(--violet)'];

// { global:[{name,ticker,quarter,revenue,revenue_yoy,net_income,net_income_yoy,logo_url}], korea:{status} }
let _competitors = null;

/** 큰 USD 금액 포맷: $X.XXB / $XXX.XM / $숫자 */
function fmtUsd(v) {
  if (v == null || !isFinite(v)) return '—';
  const n = Number(v), a = Math.abs(n), sign = n < 0 ? '-' : '';
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(1)}M`;
  return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
}

/** 원화 금액을 조/억/만 원 단위로 읽기 좋게(반올림). 음수는 '-' 유지. */
function fmtKrwShort(v) {
  if (v == null || !isFinite(v)) return null;
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (a >= 1e12) return `${sign}${(a / 1e12).toFixed(1)}조 원`;
  if (a >= 1e8) return `${sign}${Math.round(a / 1e8).toLocaleString('ko-KR')}억 원`;
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString('ko-KR')}만 원`;
  return `${sign}${Math.round(a).toLocaleString('ko-KR')}원`;
}

/** 응답의 competitors 저장 후 섹션 갱신 */
function applyCompetitorsUpdate(data) {
  const cp = data && data.sections && data.sections.competitors;
  if (!cp) return;
  _competitorsAt = (data && data.updated_at) || null;  // 순수 추가: 수집 시각 표시용
  _competitors = cp.global ? cp : null;
  if (cp.status === 'error') console.warn('[update] competitors error:', cp.reason);
  renderCompetitor();
}

/** YoY 배지: 오르면 빨강 ▲ / 내리면 초록 ▼ (stk-chg 색상 재사용) */
function compYoy(yoy) {
  const cls = yoy == null ? 'flat' : (yoy > 0 ? 'up' : yoy < 0 ? 'down' : 'flat');
  const txt = yoy == null ? '—' : `${yoy > 0 ? '▲' : yoy < 0 ? '▼' : ''} ${Math.abs(yoy).toFixed(1)}%`;
  return `<span class="stk-chg ${cls}">${txt} <span class="gco-yoy">YoY</span></span>`;
}

/** 로고 onerror 체인: data-srcs(|구분)의 다음 후보로 교체, 다 떨어지면 제거→텍스트 노출 */
function cLogoNext(img) {
  const rest = (img.getAttribute('data-srcs') || '').split('|').filter(Boolean);
  if (rest.length) {
    img.setAttribute('data-srcs', rest.slice(1).join('|'));
    img.src = rest[0];
  } else {
    img.remove();
  }
}

/** 매출/순이익 행: USD(주) + 원화 환산(보조, 회색) + YoY 배지 */
function compMetricRow(label, usd, yoy, rate) {
  const krw = (rate != null) ? fmtKrwShort(usd == null ? null : usd * rate) : null;
  return `<div class="gco-row">
    <span class="gco-row__lbl">${escapeHtml(label)}</span>
    <span class="gco-row__main">
      <span class="gco-row__val">${fmtUsd(usd)}</span>
      ${krw ? `<span class="gco-row__krw">≈ ${escapeHtml(krw)}</span>` : ''}
    </span>
    ${compYoy(yoy)}
  </div>`;
}

/** 국외 회사 카드 (로고 + 회사명/티커 + 분기 + 매출/순이익 USD·KRW + YoY) */
function compGlobalCard(c, i, rate) {
  const color = COMP_COLORS[i % COMP_COLORS.length];
  // 로고 소스 다중 시도: logo_urls[0]→[1]→[2] 순서로 onerror 체인, 다 깨지면 티커 텍스트.
  const srcs = (Array.isArray(c.logo_urls) ? c.logo_urls : (c.logo_url ? [c.logo_url] : []))
    .map(safeUrl).filter(Boolean);
  // 로고 위에 티커 텍스트를 깔아, 이미지가 모두 실패하면 텍스트가 드러남
  const logoImg = srcs.length
    ? `<img class="gco-logo__img" src="${escapeHtml(srcs[0])}" alt="${escapeHtml(c.name)}" loading="lazy" referrerpolicy="no-referrer" data-srcs="${escapeHtml(srcs.slice(1).join('|'))}" onerror="cLogoNext(this)">`
    : '';
  const hasData = c.revenue != null || c.net_income != null;
  // 순수 추가: 비상장 기업은 실적이 없다 — 추정치를 만들지 않고 그대로 알린다.
  const emptyTxt = (c.public === false) ? '비상장 · 실적 미공시' : '데이터 준비중';
  const body = hasData
    ? compMetricRow('매출', c.revenue, c.revenue_yoy, rate)
      + compMetricRow('순이익', c.net_income, c.net_income_yoy, rate)
    : '<div class="gco-empty' + (c.public === false ? ' gco-empty--priv' : '') + '">'
      + emptyTxt + '</div>';
  return `<div class="gco-card" style="--c:${color}">
    <div class="gco-head">
      <div class="gco-logo"><span class="gco-logo__txt">${escapeHtml(c.ticker || c.name)}</span>${logoImg}</div>
      <div class="gco-id">
        <div class="gco-name">${escapeHtml(c.name)} <span class="gco-tk">(${escapeHtml(c.ticker)})</span></div>
        <div class="gco-qtr">${escapeHtml(c.quarter || '—')}${compQtrLag(c, _compLatest)}</div>
      </div>
    </div>
    <div class="gco-body">${body}</div>
  </div>`;
}

let _competitorsAt = null;   // 순수 추가: 마지막 수집 시각(카드 표기용)
let _compLatest = null;      // 순수 추가: 현재 렌더 중인 그룹의 최신 분기(지연 표기 기준)

/* ── 분기 표기 헬퍼 (순수 추가 · 표시 전용) ──────────────────────────────
   기업마다 공시 시점이 달라 표시 분기가 섞인다. 어느 시점을 보고 있는지
   한눈에 드러나게 하는 표기만 담당하며, 수집·계산에는 관여하지 않는다. */

/** "2026 Q2" → 20262 (비교용 정수). 형식이 다르면 null. */
function compQtrOrd(q) {
  const m = /^(\d{4})\s*Q([1-4])$/.exec(String(q || '').trim());
  return m ? Number(m[1]) * 10 + Number(m[2]) : null;
}

/** 정수 → "2026 Q2" */
function compQtrLabel(o) {
  return `${Math.floor(o / 10)} Q${o % 10}`;
}

/** 그룹의 분기 요약 → {label, latest, mixed}. 값이 없으면 null. */
function compQtrSummary(list) {
  const ords = (list || []).map((c) => compQtrOrd(c.quarter)).filter((v) => v != null);
  if (!ords.length) return null;
  const mn = Math.min.apply(null, ords), mx = Math.max.apply(null, ords);
  if (mn === mx) return { label: `${compQtrLabel(mx)} 기준`, latest: mx, mixed: false };
  // 같은 해면 "2026 Q1~Q2", 해를 넘으면 "2025 Q4~2026 Q1"
  const label = (Math.floor(mn / 10) === Math.floor(mx / 10))
    ? `${compQtrLabel(mn)}~Q${mx % 10} 기준`
    : `${compQtrLabel(mn)}~${compQtrLabel(mx)} 기준`;
  return { label, latest: mx, mixed: true };
}

/** 최신 분기가 아닌 기업에 붙일 작은 안내(경고 아님). 최신이면 ''. */
function compQtrLag(c, latest) {
  const o = compQtrOrd(c.quarter);
  if (o == null || latest == null || o >= latest) return '';
  const gap = (Math.floor(latest / 10) - Math.floor(o / 10)) * 4 + (latest % 10 - o % 10);
  return `<span class="gco-lag">${gap <= 1 ? '직전 분기' : `${gap}분기 전`}</span>`;
}

/** 순수 추가: 출처 캡션 뒤에 붙일 " · YYYY-MM-DD HH:MM 수집". 시각 없으면 ''. */
function compFetchedAt() {
  return _competitorsAt ? ` · ${escapeHtml(String(_competitorsAt).slice(0, 16))} 수집` : '';
}

/** 분기 매출 막대 (회사별 색). key=값 필드, fmt=포맷터, tkKey=티커/코드 필드 */
function compRevBars(companies, key, fmt, tkKey) {
  key = key || 'revenue'; fmt = fmt || fmtUsd; tkKey = tkKey || 'ticker';
  const withRev = companies.filter((c) => c[key] != null && c[key] > 0);
  if (!withRev.length) return '';
  const maxV = Math.max(...withRev.map((c) => c[key]));
  // 순수 추가: 막대마다 어느 분기 값인지 병기한다(서로 다른 분기를 나란히 비교하게 되므로).
  const sum = compQtrSummary(companies);
  const bars = companies.map((c, i) => {
    const color = COMP_COLORS[i % COMP_COLORS.length];
    const v = c[key], tk = c[tkKey] || '';
    const qtr = c.quarter
      ? `<span class="gbar__qtr">· ${escapeHtml(c.quarter)}</span>${compQtrLag(c, sum && sum.latest)}` : '';
    if (v == null) {
      return `<div class="gbar"><div class="gbar__head"><span>${escapeHtml(c.name)} ${qtr}</span><span class="gbar__val">—</span></div></div>`;
    }
    const pct = Math.max(2, (v / maxV) * 100);
    return `<div class="gbar">
      <div class="gbar__head"><span>${escapeHtml(c.name)} ${tk ? `<span class="gco-tk">(${escapeHtml(tk)})</span>` : ''} ${qtr}</span><span class="gbar__val">${escapeHtml(fmt(v))}</span></div>
      <div class="gbar__track"><div class="gbar__fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
    </div>`;
  }).join('');
  // 분기가 섞였을 때만 안내 한 줄(오류가 아니라 정상적인 공시 시차임을 알린다).
  const note = (sum && sum.mixed)
    ? '<div class="gbars__note">일부 기업은 최신 분기가 아직 공시되지 않아 직전 분기 기준입니다.</div>' : '';
  return `<h3 class="subhead">분기 매출 비교</h3>${note}<div class="gbars">${bars}</div>`;
}

/** 국내 회사 카드 (네이버 금융): 로고 + 회사명/코드 + 분기 + 매출/순이익(원화) + YoY */
function compKoreaCard(c, i) {
  const color = COMP_COLORS[i % COMP_COLORS.length];
  const srcs = (Array.isArray(c.logo_urls) ? c.logo_urls : []).map(safeUrl).filter(Boolean);
  const logoImg = srcs.length
    ? `<img class="gco-logo__img" src="${escapeHtml(srcs[0])}" alt="${escapeHtml(c.name)}" loading="lazy" referrerpolicy="no-referrer" data-srcs="${escapeHtml(srcs.slice(1).join('|'))}" onerror="cLogoNext(this)">`
    : '';
  const krwRow = (label, v, yoy) => `<div class="gco-row">
    <span class="gco-row__lbl">${label}</span>
    <span class="gco-row__main"><span class="gco-row__val">${escapeHtml(fmtKrwShort(v) || '—')}</span></span>
    ${compYoy(yoy)}
  </div>`;
  const hasData = c.revenue_krw != null || c.net_income_krw != null;
  const body = hasData
    ? krwRow('매출', c.revenue_krw, c.revenue_yoy) + krwRow('순이익', c.net_income_krw, c.net_income_yoy)
    : '<div class="gco-empty">데이터 없음</div>';
  return `<div class="gco-card" style="--c:${color}">
    <div class="gco-head">
      <div class="gco-logo"><span class="gco-logo__txt">${escapeHtml((c.name || '').slice(0, 2))}</span>${logoImg}</div>
      <div class="gco-id">
        <div class="gco-name">${escapeHtml(c.name)} <span class="gco-tk">(${escapeHtml(c.code || '')})</span></div>
        <div class="gco-qtr">${escapeHtml(c.quarter || '—')}${compQtrLag(c, _compLatest)}</div>
      </div>
    </div>
    <div class="gco-body">${body}</div>
  </div>`;
}

/* ── 국외(Global) 차트 공용 상태 ───────────────────────────────────────── */
let _gtCharts = {};         // 차트 툴팁 데이터·기하 (gtState/gtShowTip 공용)


/* 카드별 원본 페이지 — 각주의 기관·페이지 이름을 이 주소로 건다.
   ★ 미국 PPI 각주가 쓰는 gLinkify(text, links) 와 같은 형식이라 함수를 재사용한다.
     새 카드에 링크를 붙일 때도 여기 한 줄만 추가하면 된다. */
const SRC_LINKS = {
  sea: [{ text: 'Sea-Intelligence',
    url: 'https://www.sea-intelligence.com/press-room/400-global-schedule-reliability-drops-to-62-6-in-june-2026' }],
  oilCrude: [{ text: '일일국제원유가격', url: 'https://www.petronet.co.kr/v4/sub.jsp' }],
  oilProduct: [{ text: '일일국제제품가격', url: 'https://www.petronet.co.kr/v4/sub.jsp' }],
  koimaIndex: [{ text: '한국수입협회 국제원자재가격정보',
    url: 'https://www.koimaindex.com/koimaindex/koima/item/index/retrieveList.do' }],
  koimaPrice: [{ text: '한국수입협회 국제원자재가격정보',
    url: 'https://www.koimaindex.com/koimaindex/koima/price/detailView.do' }],
};

/** 카드 하단 출처 각주(.comp-caption) — 문구는 그대로 두고 이름만 링크로 만든다. */
function capSrc(text, links) {
  return '<div class="comp-caption">' + gLinkify(text, links) + '</div>';
}

/** 각주 문구 안의 특정 토막(시리즈 코드·품목 코드 등)만 원본 페이지 링크로 바꾼다.
    links: [{text, url}] — payload 가 준다. 어느 지표든 이 모양만 실어 보내면 된다.
    ★ 문자열을 순차 치환하지 않는다. 앞서 넣은 <a href="…PCU337910337910…"> 안의
      코드가 다음 치환에 다시 걸리는 사고를 구조적으로 막기 위해, 원문을 앞에서부터
      한 번만 훑으며 토막을 만나면 링크로, 아니면 한 글자씩 escape 해 쌓는다.
    ★ 정규식을 쓰지 않으므로 코드에 어떤 문자가 들어와도 이스케이프 사고가 없다. */
function gLinkify(text, links) {
  const src = String(text == null ? '' : text);
  const ls = (links || []).filter((l) => l && l.text && safeUrl(l.url))
    .slice().sort((a, b) => b.text.length - a.text.length);   // 긴 토막을 먼저 맞춘다
  if (!ls.length) return escapeHtml(src);
  let out = '', i = 0;
  while (i < src.length) {
    const hit = ls.filter((l) => src.startsWith(l.text, i))[0];
    if (hit) {
      out += '<a class="src-link" href="' + escapeHtml(safeUrl(hit.url))
        + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(hit.text) + '</a>';
      i += hit.text.length;
    } else {
      out += escapeHtml(src.charAt(i));
      i += 1;
    }
  }
  return out;
}

/* ══ 글로벌 매트리스 시장 규모 (Global Market Insights) ═══════════════════
   요약 4박스 → 시장규모 막대 / 지역별 우위 / 주요 기업 3분할 → 제품유형 인사이트
   ★ 대시보드는 수집해 둔 캐시(public/data/global-mattress-market.json)만 읽는다.
     페이지를 직접 부르지 않는다 — 갱신은 GitHub Actions(월 1회)가 한다.
   ★★ 정부 통계가 아니라 '조사기관 추정치'다. 기관마다 값이 다르다는 점은
     하단 '같은 해 다른 조사기관 추정치' 표(estimates)가 숫자로 보여 준다. */
const GMM_URL = 'public/data/global-mattress-market.json';
let _gmm = null;

async function fetchMattressMarket() {
  try {
    const res = await fetch(GMM_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _gmm = d;
  } catch (e) {
    _gmm = null;
    console.warn('[mattress-market] 로드 실패:', e);
  }
  renderCompetitor();
}

/** $45.8B → '458억 달러' (조사기관이 십억 달러 단위로 적는 값을 우리 단위로) */
function gmmEok(usdBn) {
  if (usdBn == null || !isFinite(usdBn)) return '—';
  return (Math.round(usdBn * 10) / 10 * 10).toFixed(0) + '억 달러';
}

/** 십억 달러 → '≈ 61.4조원'. 환율은 대시보드가 이미 쓰는 값을 그대로 재사용한다
 *  (krwRate('USD') — 원자재 위젯·환율 카드와 같은 출처). 환율을 못 읽으면 ''. */
function gmmKrw(usdBn) {
  const r = krwRate('USD');
  if (r == null || usdBn == null || !isFinite(usdBn)) return '';
  const w = usdBn * 1e9 * r;
  const t = (w >= 1e12) ? (w / 1e12).toFixed(1) + '조원'
    : Math.round(w / 1e8).toLocaleString('ko-KR') + '억원';
  return '≈ ' + t;
}

/** 원화를 작은 글씨로 덧붙이는 조각 */
function gmmKrwTag(usdBn, cls) {
  const t = gmmKrw(usdBn);
  return t ? '<span class="' + (cls || 'gmm-krw') + '">' + escapeHtml(t) + '</span>' : '';
}

/** 요약 4박스 — 최근년도 / 다음년도 / 목표연도 / CAGR */
function gmmSummary(d) {
  const box = (lbl, val, sub) => '<div class="sr-sum__box">'
    + '<div class="sr-sum__lbl">' + escapeHtml(lbl) + '</div>'
    + '<div class="sr-sum__val">' + val + '</div>'
    + (sub ? '<div class="sr-sum__sub">' + sub + '</div>' : '') + '</div>';
  const one = (o, lbl) => (o ? box(o.year + '년 ' + lbl,
    gmmEok(o.usdBn) + gmmKrwTag(o.usdBn, 'sr-sum__krw'),
    '$' + o.usdBn + 'B') : '');
  const c = d.cagr || {};
  return '<div class="sr-sum gmm-sum">'
    + one(d.base, '시장규모') + one(d.next, '시장규모') + one(d.target, '예상규모')
    + (c.pct != null ? box('연평균 성장률 (CAGR)', c.pct.toFixed(1) + '<span class="sr-sum__u">%</span>',
      (c.from && c.to) ? escapeHtml(c.from + '~' + c.to + '년') : '조사기관 전망') : '')
    + '</div>';
}

/** 시장규모 막대 — 세 시점(최근/다음/목표)을 비교한다 */
function gmmBars(d) {
  const pts = [d.base, d.next, d.target].filter((x) => x && x.usdBn > 0);
  if (pts.length < 2) return '';
  const max = Math.max.apply(null, pts.map((x) => x.usdBn));
  const rows = pts.map((x, i) => {
    const w = Math.max(3, (x.usdBn / max) * 100);
    const last = i === pts.length - 1;
    return '<div class="sm-hrow">'
      + '<div class="sm-hname">' + x.year + '년'
      + (last ? '<span class="gmm-tag">전망</span>' : (i === 0 ? '' : '<span class="gmm-tag">전망</span>'))
      + '</div>'
      + '<div class="sm-htrack"><div class="sm-hbar" style="width:' + w.toFixed(1)
      + '%;background:var(--blue);opacity:' + (0.5 + i * 0.25).toFixed(2) + '"></div></div>'
      + '<div class="sm-hval">' + gmmEok(x.usdBn)
      + '<span class="sm-hkrw">$' + x.usdBn + 'B · ' + escapeHtml(gmmKrw(x.usdBn)) + '</span></div>'
      + '</div>';
  }).join('');
  return '<div class="gmm-card"><div class="gmm-card__h">시장규모 동향</div>'
    + '<div class="sm-hbars sm-hbars--inv">' + rows + '</div>'
    + '<div class="gmm-card__f">' + escapeHtml(d.base ? (d.base.year + '년 실측 추정치, 이후는 전망') : '')
    + '</div>'
    + (d.source ? '<div class="fri-src"><b>출처</b> ' + (safeUrl(d.sourceUrl)
      ? '<a href="' + escapeHtml(safeUrl(d.sourceUrl)) + '" target="_blank" rel="noopener noreferrer">'
        + escapeHtml(d.source) + ' ↗</a>' : escapeHtml(d.source))
      + (d.checkedAt ? ' · 확인 ' + escapeHtml(d.checkedAt) : '') + '</div>' : '')
    + '</div>';
}

/** 지역별 우위 */
function gmmRegions(d) {
  const r = d.regions;
  if (!r) return '';
  const row = (k, v, sub) => '<div class="gmm-row"><span class="gmm-row__k">' + escapeHtml(k)
    + '</span><span class="gmm-row__v">' + escapeHtml(v)
    + (sub ? '<i>' + escapeHtml(sub) + '</i>' : '') + '</span></div>';
  return '<div class="gmm-card"><div class="gmm-card__h">지역별 우위</div>'
    + (r.largest ? row('최대 시장', r.largest,
      r.largestUsdBn != null
        ? gmmEok(r.largestUsdBn) + ' ' + gmmKrw(r.largestUsdBn)
          + (d.base ? ' (' + d.base.year + '년)' : '')
        : '') : '')
    + (r.fastest ? row('가장 빠른 성장', r.fastest,
      r.fastestPct != null ? '연 ' + r.fastestPct + '% 성장 전망' : '') : '')
    + '</div>';
}

/** 주요 기업 — 선도기업 점유율 + 상위 기업 합산 */
function gmmPlayers(d) {
  const L = d.leader, T = d.topPlayers;
  if (!L && !T) return '';
  const names = (T && Array.isArray(T.names)) ? T.names : [];
  /* 시몬스(Serta Simmons Bedding)가 목록에 있으면 눈에 띄게 둔다 */
  const chips = names.map((n) => '<span class="gmm-chip'
    + (/simmons/i.test(n) ? ' gmm-chip--mine' : '') + '">' + escapeHtml(n) + '</span>').join('');
  return '<div class="gmm-card"><div class="gmm-card__h">주요 기업</div>'
    + (L ? '<div class="gmm-lead"><span class="gmm-lead__n">' + escapeHtml(L.name) + '</span>'
      + '<span class="gmm-lead__v">' + L.sharePct + '%</span>'
      + '<span class="gmm-lead__s">' + (L.year ? L.year + '년 ' : '') + '점유율 1위</span></div>' : '')
    + (T ? '<div class="gmm-row"><span class="gmm-row__k">상위 ' + names.length + '개사 합산</span>'
      + '<span class="gmm-row__v">' + T.sharePct + '%'
      + (T.year ? '<i>' + T.year + '년 기준</i>' : '') + '</span></div>' : '')
    + (chips ? '<div class="gmm-chips">' + chips + '</div>' : '')
    + '</div>';
}

/** 슬립테크 전환 배너 — 국내 탭·국외 탭이 함께 쓰는 공용 컴포넌트.
 *
 *  순수 장식 + 섹션 제목이다. 클릭도, 데이터 연결도 없다.
 *  ★ 달라지는 것은 왼쪽 글자 세 줄뿐이라 그것만 인자로 받는다 — 같은 배너를
 *    탭마다 복사해 두면 한쪽만 고쳐져 어긋난다(예전 국외 탭의 'SOURCES'
 *    배너가 .srb-* 라는 별도 CSS 를 통째로 들고 있었다).
 *  ★ en 은 그대로 넣는 HTML 이다 — 줄바꿈을 막으려고 &nbsp; 를 쓴다.
 *  ★ 가운데 네 칸은 장식용 '예시' 수치다 — 화면에 그렇게 적어 두고
 *    스크린리더에는 읽히지 않게 한다(없는 측정값을 사실처럼 두지 않는다).
 *  ★ 오른쪽 그림은 .stb-art 안의 <svg> 하나뿐이다. 실제 사진이 생기면
 *    그 자리에 <img> 를 넣으면 된다(바깥 틀은 그대로 쓴다).
 *  ★ 아이콘은 lucide 의 path 를 그대로 옮겼다. 이 프로젝트는 리액트·번들러를
 *    쓰지 않으므로 라이브러리를 더하지 않고 인라인 SVG 로 둔다.
 */
function sleepTechBanner(en, ko, desc, aria) {
  const ico = (paths) => '<svg class="stb-m__i" viewBox="0 0 24 24" fill="none"'
    + ' stroke="currentColor" stroke-width="2" stroke-linecap="round"'
    + ' stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  // lucide: heart · wind · thermometer · droplet
  const ICON = {
    heart: ico('<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>'),
    wind: ico('<path d="M12.8 19.6A2 2 0 1 0 14 16H2"/><path d="M17.5 8a2.5 2.5 0 1 1 2 4H2"/><path d="M9.8 4.4A2 2 0 1 1 11 8H2"/>'),
    temp: ico('<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>'),
    drop: ico('<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>'),
  };
  const metric = (k, label, val, unit) => '<div class="stb-m">' + ICON[k]
    + '<div class="stb-m__b"><span class="stb-m__l">' + escapeHtml(label) + '</span>'
    + '<b class="stb-m__v">' + escapeHtml(val)
    + '<em>' + escapeHtml(unit) + '</em></b></div></div>';

  /* 수면 점수 막대 — 5칸 중 4칸(장식) */
  const bars = [1, 1, 1, 1, 0].map((on) =>
    '<i class="stb-sc__b' + (on ? ' is-on' : '') + '"></i>').join('');

  return '<section class="stb" role="separator" aria-label="' + escapeHtml(aria) + '">'
    + '<div class="stb__in">'

    // ── 좌: 제목 ──
    + '<div class="stb-t">'
    + '<div class="stb-t__en">' + en + '</div>'
    + '<div class="stb-t__ko">' + escapeHtml(ko) + '</div>'
    + '<p class="stb-t__d">' + escapeHtml(desc) + '</p>'
    + '</div>'

    // ── 중: 예시 수치 4칸 ──
    + '<div class="stb-ms" aria-hidden="true">'
    + '<span class="stb-ms__tag">예시 수치</span>'
    + '<div class="stb-ms__g">'
    + metric('heart', 'Heart Rate', '62', 'bpm')
    + metric('wind', 'Breathing', '12', 'rpm')
    + metric('temp', 'Temperature', '36.5', '℃')
    + metric('drop', 'Humidity', '48', '%')
    + '</div></div>'

    // ── 우: 그림 + 수면 점수 ──
    + '<div class="stb-r" aria-hidden="true">'
    + '<div class="stb-art">' + sleepArtSvg() + '</div>'
    + '<div class="stb-sc">'
    + '<svg class="stb-sc__moon" viewBox="0 0 24 24" fill="none" stroke="currentColor"'
    + ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>'
    + '<span class="stb-sc__l">SLEEP SCORE</span>'
    + '<b class="stb-sc__v">87<em>점</em></b>'
    + '<div class="stb-sc__bars">' + bars + '</div>'
    + '</div></div>'

    + '</div></section>';
}

/** 배너 오른쪽 그림 — 침대에서 자는 사람(실루엣) + 달·별.
 *  ★ 사진을 쓸 수 없어 SVG 로 그렸다. 실제 이미지가 생기면 이 함수 대신
 *    <img> 한 줄을 .stb-art 안에 넣으면 된다. */
function sleepArtSvg() {
  return '<svg viewBox="0 0 220 120" fill="none" role="img"'
    + ' aria-label="침대에서 자는 사람 일러스트">'
    + '<defs><linearGradient id="stbBed" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0" stop-color="#9FC0F0" stop-opacity=".55"/>'
    + '<stop offset="1" stop-color="#9FC0F0" stop-opacity=".18"/>'
    + '</linearGradient></defs>'
    // 달·별
    + '<path d="M181 24a11 11 0 0 0 16.5 16.5A13 13 0 1 1 181 24Z" fill="#FFE9A8" opacity=".9"/>'
    + '<g fill="#CFE0FF" opacity=".75">'
    + '<circle cx="152" cy="20" r="1.8"/><circle cx="167" cy="52" r="1.3"/>'
    + '<circle cx="205" cy="62" r="1.5"/><circle cx="139" cy="40" r="1.1"/>'
    + '</g>'
    // zZZ
    + '<g fill="#CFE0FF" opacity=".85" font-family="inherit" font-weight="800">'
    + '<text x="96" y="30" font-size="15">Z</text>'
    + '<text x="84" y="44" font-size="11">z</text>'
    + '<text x="75" y="54" font-size="8">z</text>'
    + '</g>'
    // 침대 머리판
    + '<rect x="10" y="40" width="9" height="56" rx="4" fill="#9FC0F0" opacity=".5"/>'
    // 매트리스
    + '<rect x="10" y="70" width="190" height="20" rx="7" fill="url(#stbBed)"/>'
    // 다리
    + '<rect x="22" y="90" width="7" height="12" rx="3" fill="#9FC0F0" opacity=".35"/>'
    + '<rect x="182" y="90" width="7" height="12" rx="3" fill="#9FC0F0" opacity=".35"/>'
    // 베개
    + '<rect x="24" y="58" width="32" height="14" rx="6" fill="#EAF1FF" opacity=".85"/>'
    // 머리
    + '<circle cx="62" cy="60" r="9" fill="#EAF1FF" opacity=".95"/>'
    // 이불 — 몸을 덮은 곡선
    + '<path d="M70 70c14-9 34-11 52-6 16 4 34 5 52 1 8-2 14 1 16 5H70Z"'
    + ' fill="#7FA8E8" opacity=".55"/>'
    + '<path d="M70 70c14-9 34-11 52-6 16 4 34 5 52 1" stroke="#CFE0FF"'
    + ' stroke-opacity=".5" stroke-width="1.5" fill="none"/>'
    + '</svg>';
}

/** 제품유형·유통 인사이트 — 무료 요약에서 확인된 것만 문장으로 */
function gmmProducts(d) {
  const ps = Array.isArray(d.products) ? d.products : [];
  if (!ps.length) return '';
  const li = ps.map((p) => {
    const bits = [];
    if (p.usdBn != null) bits.push(gmmEok(p.usdBn) + (p.year ? ' (' + p.year + '년)' : ''));
    if (p.cagrPct != null) bits.push('연 ' + p.cagrPct + '% 성장'
      + (p.to ? ' (~' + p.to + '년)' : ''));
    return '<li><b>' + escapeHtml(p.ko || p.name) + '</b> '
      + escapeHtml(bits.join(' · ')) + (p.note ? ' <i>' + escapeHtml(p.note) + '</i>' : '') + '</li>';
  }).join('');
  return '<div class="gmm-prod"><div class="gmm-card__h">제품유형·유통 인사이트</div>'
    + '<ul class="gmm-prod__ul">' + li + '</ul>'
    + '<div class="gmm-card__f">공개 요약에서 확인되는 항목만 적었습니다. '
    + '제품유형 전체 구성비는 유료 보고서에만 있어 만들지 않았습니다.</div></div>';
}

/** 조사기관별 추정치 대조 — '기관마다 다르다'를 숫자로 보여 준다 */
function gmmEstimates(d) {
  const es = Array.isArray(d.estimates) ? d.estimates : [];
  if (!es.length) return '';
  return '<div class="gmm-est"><span class="gmm-est__h">같은 해 다른 조사기관 추정치</span>'
    + es.map((e) => {
      /* '$577억' 같은 표기에서 숫자만 뽑아 십억 달러로 되돌린 뒤 원화를 붙인다 */
      const m = String(e.value || '').match(/([\d,.]+)\s*억/);
      const bn = m ? Number(m[1].replace(/,/g, '')) / 10 : null;
      return '<span class="gmm-est__i' + (e.self ? ' is-self' : '') + '">'
        + escapeHtml(e.org) + ' <b>' + escapeHtml(e.value) + '</b>'
        + (bn ? ' <span class="gmm-krw">' + escapeHtml(gmmKrw(bn)) + '</span>' : '')
        + (e.year ? ' <i>' + e.year + '</i>' : '') + '</span>';
    }).join('')
    + '</div>';
}

/** 글로벌 매트리스 시장 규모 블록 전체 */
/* ── 글로벌 매트리스 시장 규모 트리 ──────────────────────────────────
   예전에는 시장규모 동향·지역별 우위·주요 기업을 3열로 나란히 두고 그 아래
   제품유형 인사이트를 붙였다. 국내 탭과 같은 방식으로 고른 것 하나만 넓게
   보여 준다 — 3열에서는 기업 칩·지역 수치가 서로 눌려 좁았다.
   ★ 맨 위 요약 4박스(gmmSummary)는 트리에 넣지 않고 늘 보이게 둔다 —
     '올해 얼마, 10년 뒤 얼마'는 한눈에 보여야 하는 머리 숫자라 클릭 뒤로
     숨기면 카드의 구실이 사라진다(국내 탭에서 카드 머리말을 남긴 것과 같다).
   ★ 그리는 함수(gmmBars·gmmRegions·gmmPlayers·gmmProducts)는 그대로 부른다. */
const GM_TREE_KEY = 'gmTree';
let _gmTree = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(GM_TREE_KEY) || 'null');
    if (t && typeof t === 'object') return { open: t.open || null, pick: t.pick || null };
  } catch (e) { /* 기억 못 해도 화면은 그대로 뜬다 */ }
  return { open: null, pick: null };
})();
function gmTreeSave() {
  try { sessionStorage.setItem(GM_TREE_KEY, JSON.stringify(_gmTree)); } catch (e) { /* 무시 */ }
}

function gmTreeDefs() {
  const d = _gmm;
  if (!d || d.status !== 'ok') return [];
  const items = [];
  const yrs = [d.base, d.next, d.target].filter((x) => x && x.usdBn > 0).map((x) => x.year);
  if (yrs.length >= 2) {
    items.push({ id: 'bars', label: '시장규모 동향',
      sub: yrs[0] + ' \u2192 ' + yrs[yrs.length - 1], icon: 'bars',
      render: () => gmmBars(d) });
  }
  const r = d.regions;
  if (r) {
    items.push({ id: 'regions', label: '지역별 우위',
      sub: [r.largest, r.fastest].filter(Boolean).join(' · '), icon: 'peer',
      render: () => gmmRegions(d) });
  }
  if (d.leader || d.topPlayers) {
    const n = ((d.topPlayers || {}).names || []).length;
    items.push({ id: 'players', label: '주요 기업',
      sub: n ? n + '개사' : ((d.leader || {}).name || ''), icon: 'donut',
      render: () => gmmPlayers(d) });
  }
  const ps = Array.isArray(d.products) ? d.products : [];
  if (ps.length) {
    items.push({ id: 'products', label: '제품유형·유통 인사이트',
      sub: ps.length + '개 항목', icon: 'line',
      render: () => gmmProducts(d) });
  }
  if (!items.length) return [];
  return [{ g: 'gmm', label: '시장 상세', hint: '규모 추이 · 지역 · 기업 · 제품유형',
    items: items }];
}

const GM_TREE_HINT = '시장 상세를 눌러 항목을 확인하세요';
const GM_TREE_EMPTY = '위에서 보고 싶은 항목을 선택하세요.';

function gmTreeHtml() {
  const defs = gmTreeDefs();
  if (!defs.length) return '';
  return treeBlockHtml('gm', defs, _gmTree, GM_TREE_HINT, GM_TREE_EMPTY, '시장 상세 항목 선택');
}

function gmmBlock() {
  const d = _gmm;
  if (!d) return emptyState('업데이트 버튼을 누르면 표시됩니다');
  if (d.status !== 'ok') {
    return emptyState('데이터를 불러오지 못했습니다'
      + (d.reason ? ' (' + d.reason + ')' : ''));
  }
  const stale = d.last_error
    ? '<div class="g-note gmm-stale">※ 최근 자동 수집이 실패해 이전 값을 그대로 보여 주고 있습니다'
      + (d.last_attempt ? ' (마지막 시도 ' + escapeHtml(d.last_attempt) + ')' : '')
      + '. 사유: ' + escapeHtml(d.last_error) + '</div>'
    : '';
  return gmmSummary(d)
    /* ★ 3열 그리드 + 제품유형 줄을 가지치기 하나로 바꿨다(gmTreeHtml).
       요약 4박스는 위에 그대로 남는다. */
    + gmTreeHtml()
    /* 다른 조사기관 추정치·환율·출처는 위 '글로벌 매트리스 시장 규모'의 근거라 그 바로 아래에 둔다 */
    + gmmEstimates(d)
    + krwNote('USD')
    + stale
    /* 적용 환율 줄 바로 아래 — 출처를 먼저, 최종 확인일을 뒤에 적는다.
       확인일은 수집 스크립트가 기록한 실제 날짜(checkedAt)다. */
    + '<div class="sm-foot">출처: ' + (safeUrl(d.sourceUrl)
      ? '<a class="src-link" href="' + escapeHtml(safeUrl(d.sourceUrl)) + '" target="_blank"'
        + ' rel="noopener noreferrer">' + escapeHtml(d.source || '') + ' ›</a>'
      : escapeHtml(d.source || ''))
    + ' · 최종 확인일: ' + escapeHtml(d.checkedAt || d.updatedAt || '—') + '</div>'
    /* ★ 여기부터 글로벌 슬립테크 — 매트리스 시장의 근거(추정치·출처)가 끝난 뒤에 배너를 둔다.
       국내 탭과 같은 배너(sleepTechBanner)를 쓴다 — 글자만 다르다. */
    + sleepTechBanner('GLOBAL SLEEP&nbsp;TECH', '글로벌 슬립테크 산업 동향',
      '해외 수면 기술 시장의 규모와 수면 부족에 따른 경제 손실을 보여주는 섹션',
      '여기부터 글로벌 슬립테크 산업 동향');
}

/* ══ 국내 섹션 — 시몬스/경쟁사 실적·점유율 (public/data/simmons-market.json) ══
   ★ 값을 하드코딩하지 않는다. 이 파일 하나만 갱신되면 차트가 자동으로 따라간다.
   ★ 시몬스는 비상장사라 공시 API 자동 조회가 안 된다 — 수기 입력값임을 ⓘ 로 밝힌다. */
const SM_DATA_URL = 'public/data/simmons-market.json';
const SM_COL_REV = 'var(--accent)';                 // 매출 — 빨강(차트 A·B)
const SM_COL_OP = 'var(--blue)';                    // 영업이익 — 파랑
const SM_SHARE_COL = {                              // 점유율 — 브랜드 구분색, 기타는 회색
  '코웨이': '#3B82F6',
  '시몬스': 'var(--accent)',
  '에이스침대': '#F59E0B',
  '기타업체': '#9CA3AF',
};
const SM_TIP = '시몬스·에이스침대·템퍼코리아·씰리코리아·금성침대 매출은 DART 감사·사업보고서에서 자동으로 맞춥니다. '
  + '지누스는 사업보고서의 지역별 매출(국내)로 자동으로 맞추고, 코웨이는 매트리스 매출을 따로 공시하지 않아 새 연도 보도가 나오면 자동으로 반영하며, '
  + '시장 점유율은 회사별 점유율이 적힌 새 기사가 나오면 주 1회 자동으로 바뀝니다.';
let _smData = null;      // {status:'ok'|'error', ...} — 로드 결과
const SM_W = 720;        // 차트 A viewBox 가로(다른 차트와 같은 기준)

/** 데이터 로드. 실패해도 다른 카드에 영향을 주지 않는다. */
async function fetchSimmonsMarket() {
  try {
    const res = await fetch(SM_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + SM_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || !Array.isArray(d.simmonsPerformance)) throw new Error('형식이 올바르지 않습니다');
    _smData = Object.assign({ status: 'ok' }, d);
  } catch (e) {
    _smData = { status: 'error', reason: (e && e.message) || String(e) };
    console.warn('[simmons-market] 로드 실패:', e);
  }
  renderCompetitor();
}

/** 억원 정수 — 3,239 */
function smNum(v) {
  if (v == null) return '—';
  return Number(v).toLocaleString('ko-KR');
}

/** 증감률 배지. 양수 초록 ▲ / 음수 빨강 ▼ */
function smDelta(pct) {
  if (pct == null) return '';
  const up = pct > 0, flat = pct === 0;
  const cls = flat ? 'flat' : (up ? 'up' : 'down');
  const ar = flat ? '–' : (up ? '▲' : '▼');
  return '<span class="sm-delta ' + cls + '">' + ar + ' '
    + Math.abs(pct).toFixed(1) + '%</span>';
}

/** 차트 A — 시몬스 최근 실적 추이. 매출 막대 + 영업이익 라인(같은 억원 축).
 *  ★ 지금은 화면에서 쓰지 않는다 — 이 카드는 DART 감사보고서 데이터로 그리는
 *    6분할(sfPanelsHtml)로 바뀌었다. 되돌릴 여지를 두려고 남겨 둔다. */
function smPerfChart(d) {
  const rows = (d.simmonsPerformance || []).slice().sort((a, b) => a.year - b.year);
  if (!rows.length) return '';
  const H = 208, padL = 46, padR = 14, padT = 26, padB = 30;
  const plotW = SM_W - padL - padR, plotH = H - padT - padB;
  const maxV = Math.max.apply(null, rows.map((r) =>
    Math.max(r.revenue || 0, r.operatingProfit || 0)));
  const top = maxV * 1.14 || 1;
  const y = (v) => padT + plotH - (v / top) * plotH;
  const slot = plotW / rows.length;
  const bw = Math.min(52, slot * 0.42);
  const cx = (i) => padL + slot * (i + 0.5);

  let grid = '';
  for (let t = 0; t <= VIZ_Y_TICKS; t += 1) {
    const v = (top / VIZ_Y_TICKS) * t, yy = y(v);
    grid += '<line class="sm-grid" x1="' + padL + '" x2="' + (SM_W - padR)
      + '" y1="' + yy.toFixed(1) + '" y2="' + yy.toFixed(1) + '"/>'
      + '<text class="sm-ax" x="' + (padL - 6) + '" y="' + (yy + 3).toFixed(1)
      + '" text-anchor="end">' + smNum(Math.round(v)) + '</text>';
  }
  const bars = rows.map((r, i) => {
    const yy = y(r.revenue), h = Math.max(0, padT + plotH - yy);
    return '<rect class="sm-bar" x="' + (cx(i) - bw / 2).toFixed(1) + '" y="' + yy.toFixed(1)
      + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1)
      + '" rx="2" fill="' + SM_COL_REV + '"/>'
      + '<text class="sm-lab" x="' + cx(i).toFixed(1) + '" y="' + (yy - 5).toFixed(1)
      + '" text-anchor="middle" fill="' + SM_COL_REV + '">' + smNum(r.revenue) + '</text>';
  }).join('');
  const pts = rows.map((r, i) => cx(i).toFixed(1) + ',' + y(r.operatingProfit).toFixed(1));
  const line = '<polyline class="sm-line" points="' + pts.join(' ')
    + '" fill="none" stroke="' + SM_COL_OP + '"/>';
  const dots = rows.map((r, i) => '<circle class="sm-dot" cx="' + cx(i).toFixed(1)
    + '" cy="' + y(r.operatingProfit).toFixed(1) + '" r="3" fill="' + SM_COL_OP + '"/>'
    + '<text class="sm-lab" x="' + cx(i).toFixed(1) + '" y="'
    + (y(r.operatingProfit) - 7).toFixed(1) + '" text-anchor="middle" fill="' + SM_COL_OP
    + '">' + smNum(r.operatingProfit) + '</text>').join('');
  const xs = rows.map((r, i) => '<text class="sm-ax" x="' + cx(i).toFixed(1)
    + '" y="' + (H - 9) + '" text-anchor="middle">' + r.year + '</text>').join('');

  return '<svg class="sm-svg" viewBox="0 0 ' + SM_W + ' ' + H
    + '" role="img" aria-label="시몬스 최근 실적 추이">'
    + grid + bars + line + dots + xs + '</svg>'
    + '<div class="sm-legend">'
    + '<span><i style="background:' + SM_COL_REV + '"></i>매출</span>'
    + '<span><i class="sm-legend__l" style="background:' + SM_COL_OP + '"></i>영업이익</span>'
    + '</div>';
}

/** 차트 B — 지난해 매출 비교(가로 막대) + 증감률 + note 각주 */
function smRevCompare(d) {
  const c = d.competitorRevenueLastYear;
  if (!c || !Array.isArray(c.companies) || !c.companies.length) return '';
  const rows = c.companies.slice().sort((a, b) => (b.revenue || 0) - (a.revenue || 0));
  const max = Math.max.apply(null, rows.map((r) => r.revenue || 0)) || 1;
  const bars = rows.map((r) => {
    const w = Math.max(2, ((r.revenue || 0) / max) * 100);
    const mine = String(r.name).indexOf('시몬스') === 0;
    // ★ 회사마다 기준 회계연도가 다르다(2023~2025). 막대마다 밝혀 오해를 막는다.
    const yr = r.year ? '<span class="sm-hyr">(' + escapeHtml(String(r.year)) + '년)</span>' : '';
    const memo = r.memo ? '<div class="sm-hmemo">' + escapeHtml(r.memo) + '</div>' : '';
    return '<div class="sm-hrow' + (mine ? ' is-mine' : '') + '">'
      + '<div class="sm-hname" title="' + escapeHtml(r.name) + '">' + escapeHtml(r.name) + yr + '</div>'
      + '<div class="sm-htrack"><div class="sm-hbar" style="width:' + w.toFixed(1) + '%"></div></div>'
      + '<div class="sm-hval">' + smNum(r.revenue) + ' ' + smDelta(r.yoyChangePct) + '</div>'
      + memo
      + '</div>';
  }).join('');
  const notes = Array.isArray(c.notes) ? c.notes : (c.note ? [c.note] : []);
  return '<div class="sm-hbars">' + bars + '</div>'
    + notes.map((t) => '<div class="sm-foot">※ ' + escapeHtml(t) + '</div>').join('');
}

/** 차트 C — 점유율 도넛. 중앙에 제목 + 출처. */
function smShareDonut(d) {
  const m = d.marketShare2025;
  if (!m || !Array.isArray(m.data) || !m.data.length) return '';
  const rows = m.data.filter((r) => r && r.share > 0);
  const tot = rows.reduce((s, r) => s + r.share, 0) || 1;
  const S = 200, cc = S / 2, R = 78, TH = 26;
  const rr = R - TH / 2;
  const circ = 2 * Math.PI * rr;
  let acc = 0;
  const segs = rows.map((r) => {
    const frac = r.share / tot;
    const seg = '<circle class="sm-seg" cx="' + cc + '" cy="' + cc + '" r="' + rr
      + '" fill="none" stroke="' + (SM_SHARE_COL[r.name] || '#9CA3AF')
      + '" stroke-width="' + TH + '" stroke-dasharray="'
      + (circ * frac).toFixed(2) + ' ' + (circ * (1 - frac)).toFixed(2) + '"'
      + ' stroke-dashoffset="' + (-circ * acc).toFixed(2) + '">'
      + '<title>' + escapeHtml(r.name) + ' ' + r.share + '%</title></circle>';
    acc += frac;
    return seg;
  }).join('');
  const yr = String(m.year || 2025);
  const center = '<text class="sm-dc1" x="' + cc + '" y="' + (cc - 4)
    + '" text-anchor="middle">' + escapeHtml(yr) + '년 시장 점유율</text>'
    + '<text class="sm-dc2" x="' + cc + '" y="' + (cc + 12)
    + '" text-anchor="middle">' + escapeHtml(m.source || '') + '</text>';
  // '기타업체'는 어떤 회사인지 알 수 없어 hover 로 예시를 보여 준다(각주로도 밝힌다)
  const oNote = m.othersNote || '';
  const oLabel = m.othersLabel || '기타업체';
  const legend = rows.map((r) => {
    const isOther = (r.name === oLabel) && oNote;
    return '<span' + (isOther ? ' class="sm-oth" tabindex="0" role="note"' : '') + '>'
      + '<i style="background:' + (SM_SHARE_COL[r.name] || '#9CA3AF') + '"></i>'
      + escapeHtml(r.name) + ' <b>' + r.share + '%</b>'
      + (isOther ? '<span class="sm-oth__bub">' + escapeHtml(oNote) + '</span>' : '')
      + '</span>';
  }).join('');
  const foot = oNote ? '<div class="sm-othfoot">' + escapeHtml(oNote) + '</div>' : '';
  return '<div class="sm-donutwrap">'
    + '<svg class="sm-donut" viewBox="0 0 ' + S + ' ' + S + '" role="img" aria-label="'
    + escapeHtml(yr) + '년 시장 점유율">'
    + '<g transform="rotate(-90 ' + cc + ' ' + cc + ')">' + segs + '</g>'
    + center + '</svg>'
    + '<div class="sm-legend sm-legend--wrap">' + legend + '</div>' + foot + '</div>';
}


/** 기업 로고 — 각사 공식 사이트에서 받은 이미지를 그대로 쓴다.
    ★ 이미지를 왜곡하지 않는다: 높이만 고정하고 너비는 auto + object-fit:contain.
    ★ 로고를 찾지 못한 회사는 아무것도 그리지 않는다(임의 아이콘으로 때우지 않는다).
    ★ 파일이 없거나 깨지면 onerror 로 조용히 지운다 — 깨진 이미지 아이콘을 남기지 않게. */
function smStLogo(c, cls) {
  if (!c.logo) return '';
  return '<img class="sm-st__logo' + (cls ? ' ' + cls : '') + '" src="' + escapeHtml(c.logo)
    + '" alt="' + escapeHtml(c.name) + ' 로고" loading="lazy"'
    + ' onerror="this.remove()">';
}

/** 막대에 쓸 투자액. 국내는 억원(investEok), 국외는 백만 달러(investVal)로 들어온다.
    ★ 통화가 다른 값을 한 그래프에 섞지 않는다 — 섹션마다 st.investUnit 이 통화를 고정한다. */
function stInvestVal(c) {
  if (typeof c.investEok === 'number') return c.investEok;
  if (typeof c.investVal === 'number') return c.investVal;
  return null;
}

/** 백만 달러 → '약 1조 7,294억원' 문구. 환율이 없으면 null(= 달러만 남는다).
    ★ 계산: 백만 달러 × 1,000,000 × 환율 ÷ 100,000,000 = 억원
      = 백만 달러 × 환율 ÷ 100   (1,250 × 1,383.49 ÷ 100 = 17,293.6억원)
    ★ 환율은 국제유가·해외 시장 그래프가 쓰는 공용 헬퍼(krwRate)를 그대로 쓴다 —
      매일 자동 갱신되는 값이고, 이 카드가 따로 받아 오지 않는다. */
function stKrwEok(musd, rate) {
  if (rate == null || musd == null || !isFinite(musd)) return null;
  const eok = Math.round((Number(musd) * rate) / 100);   // 억원(정수)
  const n = (x) => x.toLocaleString('ko-KR');
  if (eok >= 10000) {
    const jo = Math.floor(eok / 10000), rest = eok % 10000;
    return '약 ' + n(jo) + '조' + (rest ? ' ' + n(rest) + '억원' : '원');
  }
  return '약 ' + n(eok) + '억원';
}

/** (3-b) 투자 유치액 막대그래프 — 매출이 아니라 '공개된 누적 투자액'으로 견준다.
    ★ 금액이 확인되지 않은 회사는 막대를 만들지 않고 왜 빠졌는지만 적는다.
    ★ 단위는 섹션이 정한다. st.investUnit 이 없으면 국내 기본값(억원)을 그대로 쓴다. */
function smStInvest(st) {
  const all = st.companies || [];
  const has = (c) => { const v = stInvestVal(c); return typeof v === 'number' && v > 0; };
  const bars = all.filter(has).slice().sort((a, b) => stInvestVal(b) - stInvestVal(a));
  if (!bars.length) return '';
  const max = Math.max.apply(null, bars.map(stInvestVal)) || 1;
  const out = all.filter((c) => !has(c));
  const unitLabel = st.investUnit || '억원';          // 제목 옆 (단위: …)
  const suffix = st.investUnit ? '' : '억';            // 값 뒤에 붙는 글자(국내: 180억)
  /* ★ 값이 달러일 때만 원화를 병기한다. 국내는 이미 억원이라 환산할 것이 없고,
     이 조건이 false 면 아래 출력이 예전과 한 글자도 다르지 않다. */
  const isUsd = /달러/.test(unitLabel);
  const rate = isUsd ? krwRate('USD') : null;
  const rows = bars.map((c) => {
    const v = stInvestVal(c);
    const krw = stKrwEok(v, rate);
    const w = Math.max(2, (v / max) * 100);
    return '<div class="sm-hrow">'
      + '<div class="sm-hname" title="' + escapeHtml(c.name) + '">' + smStLogo(c, 'sm-st__logo--bar')
      + escapeHtml(c.name) + '</div>'
      + '<div class="sm-htrack"><div class="sm-hbar" style="width:' + w.toFixed(1)
      + '%;background:' + escapeHtml(c.color || 'var(--slate)') + ';opacity:1"></div></div>'
      + '<div class="sm-hval">' + v.toLocaleString('ko-KR') + suffix
      + (krw ? '<span class="sm-hkrw">' + escapeHtml(krw) + '</span>' : '') + '</div>'
      + (c.investBasis ? '<div class="sm-hmemo">' + escapeHtml(c.investBasis) + '</div>' : '')
      + '</div>';
  }).join('');
  const excl = out.length
    ? '<div class="sm-foot">※ 그래프에서 제외: '
      + out.map((c) => escapeHtml(c.name) + '(' + escapeHtml(c.investExcluded || '금액 미확인') + ')').join(', ')
      + '</div>' : '';
  return '<h3 class="subhead sm-st__ih">' + escapeHtml(st.investHeading || '투자 유치액 비교')
    + ' <span class="sm-h__u">(단위: ' + escapeHtml(unitLabel) + ')</span></h3>'
    + (st.investNote ? '<div class="sm-othfoot">※ ' + escapeHtml(st.investNote) + '</div>' : '')
    + '<div class="sm-hbars sm-hbars--inv">' + rows + '</div>'
    + (rate != null ? krwNote('USD') : '') + excl;
}

/* ══ 국내 수면시장 — 좌우 2분할 ════════════════════════════════════════════
   왼쪽: 슬립테크 기술 분야 지도(측정→분석→개선 3단계 순서도)
   오른쪽: 시장 규모 막대그래프 + 설명 박스 + 출처·근거표
   ★ 예전에는 가로 전체를 쓰는 타임라인 하나였다. 발표 시점이 세 개뿐이라
     넓은 폭이 남았고, 그 자리에 기술 분류를 넣어 공간을 쓴다.
   ★★ 컨테이너·카드·제목은 기존 .sm-grid2 / .sm-card / .sm-h 를 그대로 쓴다. */

/** 왼쪽 — 슬립테크 기술 지도.
 *  위: '슬립테크 기술' 헤더 → 3분기 박스(웨어러블/니어러블/에어러블)
 *  아래: 구분선 + '어느 분야에 어느 기업이 있나' 카테고리 카드 3개
 *  ★ 내용은 전부 JSON(techMap)에서 온다 — 기업명·기능·승인 문구를 코드에 적지 않는다.
 *  ★★ 카드 배지는 '그 분야에 정리한 기업 수'만 센다. CES 수상 건수처럼
 *    확인되지 않은 숫자는 만들지 않는다(JSON badgeNote 에 그 사실을 적어 둔다). */
function smTechMap(d) {
  const t = d && d.techMap;
  if (!t) return '';
  const brs = Array.isArray(t.branches) ? t.branches : [];
  const cards = Array.isArray(t.cards) ? t.cards : [];
  if (!brs.length && !cards.length) return '';

  // 국내/해외 태그 — kr 은 파랑, 그 외는 회색
  const tag = (name, note, origin) => '<span class="stm2-tag stm2-tag--'
    + (origin === 'kr' ? 'kr' : 'gl') + '">'
    + '<span class="stm2-tag__n">' + escapeHtml(name || '') + '</span>'
    + (note ? '<span class="stm2-tag__d">' + escapeHtml(note) + '</span>' : '')
    + '</span>';

  const boxes = brs.map((b) => '<div class="stm2-box stm2-box--' + escapeHtml(b.tone || 'blue') + '">'
    + '<div class="stm2-box__h">' + escapeHtml(b.name || '')
    + (b.en ? '<span class="stm2-box__en">' + escapeHtml(b.en) + '</span>' : '') + '</div>'
    + (b.desc ? '<div class="stm2-box__d">' + escapeHtml(b.desc) + '</div>' : '')
    + '<div class="stm2-tags">'
    + (b.items || []).map((x) => tag(x.tag, x.note, x.origin)).join('')
    + '</div></div>').join('');

  const fork = brs.length
    ? '<div class="stm2-root">'
      + '<div class="stm2-root__box">' + escapeHtml(t.rootLabel || '슬립테크 기술')
      + (t.rootHint ? '<span class="stm2-root__hint">' + escapeHtml(t.rootHint) + '</span>' : '')
      + '</div><div class="stm2-stem" aria-hidden="true"></div></div>'
      + '<div class="stm2-fork">' + boxes + '</div>'
    : '';

  const legend = (Array.isArray(t.legend) && t.legend.length)
    ? '<div class="stm2-legend">' + t.legend.map((l) =>
      '<span class="stm2-lg"><i class="stm2-lg__sw stm2-lg__sw--'
      + (l.origin === 'kr' ? 'kr' : 'gl') + '"></i>' + escapeHtml(l.label || '') + '</span>').join('')
      + '</div>'
    : '';

  const unit = escapeHtml(t.badgeUnit || '곳');
  const catCards = cards.map((c) => '<div class="stm2-cat">'
    + '<div class="stm2-cat__h">'
    + '<span class="stm2-cat__n">' + escapeHtml(c.name || '')
    + (c.hint ? '<span class="stm2-cat__hint">' + escapeHtml(c.hint) + '</span>' : '') + '</span>'
    + '<span class="stm2-cat__badge">' + (c.companies || []).length + unit + '</span>'
    + '</div>'
    + '<div class="stm2-tags stm2-tags--cat">'
    + (c.companies || []).map((x) => tag(x.name, '', x.origin)).join('')
    + '</div></div>').join('');

  const mapSec = cards.length
    ? '<div class="stm2-sep"></div>'
      + '<div class="stm2-maph">'
      + '<span class="stm2-maph__t">' + escapeHtml(t.mapTitle || '어느 분야에 어느 기업이 있나') + '</span>'
      + legend + '</div>'
      + '<div class="stm2-cats">' + catCards + '</div>'
    : '';

  return '<div class="sm-card sm-techmap">'
    + '<div class="sm-h">' + escapeHtml(t.title || '슬립테크 기술 분야 및 주요 기업') + '</div>'
    + fork
    + mapSec
    + (t.badgeNote ? '<div class="sm-foot">' + escapeHtml(t.badgeNote) + '</div>' : '')
    + (t.source ? '<div class="sm-foot">' + escapeHtml(t.source) + '</div>' : '')
    + (t.foot ? '<div class="sm-foot">' + escapeHtml(t.foot) + '</div>' : '')
    + '</div>';
}

/** 오른쪽 — 시장 규모 막대그래프. 값·배수·기간은 전부 points 에서 계산한다. */
function smMarketBars(d) {
  const m = d && d.sleepMarket;
  if (!m || !Array.isArray(m.points) || m.points.length < 2) return '';
  const pts = m.points.slice().sort((a, b) => a.year - b.year)
    .map((p) => ({ year: p.year, jo: p.eok / 10000, label: p.label }));
  const vals = pts.map((p) => p.jo);
  const hi = Math.max.apply(null, vals) * 1.18;

  // 막대 — 파란 계열. 최신 시점만 진하게 둔다(지금 어디인지 바로 보이게).
  const W = VIZ_W, H = 210, padL = 44, padR = 16, padT = 24, padB = 30;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const n = pts.length;
  const slot = plotW / n;
  const bw = Math.min(76, slot * 0.52);
  const X = (i) => padL + slot * i + (slot - bw) / 2;
  const Y = (v) => padT + (1 - v / (hi || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = hi * t, y = Y(val);
    return '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (padL + plotW)
      + '" y2="' + y.toFixed(1) + '" stroke="var(--grid)" stroke-width="1"/>'
      + '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1)
      + '" text-anchor="end" font-size="' + VIZ_FS_AXIS + '" fill="var(--muted)">'
      + val.toFixed(1) + '</text>';
  }).join('');

  const bars = pts.map((p, i) => {
    const x = X(i), y = Y(p.jo), h = (padT + plotH) - y;
    const last = i === n - 1;
    return '<g>'
      + '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1)
      + '" height="' + Math.max(0, h).toFixed(1) + '" rx="3" fill="'
      + (last ? 'var(--blue)' : 'var(--blue)') + '" opacity="' + (last ? '1' : (0.45 + i * 0.2).toFixed(2)) + '"/>'
      + '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 7).toFixed(1)
      + '" text-anchor="middle" font-size="11.5" font-weight="800" paint-order="stroke"'
      + ' stroke="var(--card)" stroke-width="3.5" fill="var(--ink)">'
      + escapeHtml(p.label) + '</text>'
      + '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (padT + plotH + 16).toFixed(1)
      + '" text-anchor="middle" font-size="' + VIZ_FS_AXIS + '" fill="var(--muted)">'
      + p.year + '년</text>'
      + '</g>';
  }).join('');

  // 설명 문구 — {..} 자리에 계산값을 넣는다(문장은 JSON, 숫자는 데이터)
  const a = pts[0], b = pts[1], c = pts[n - 1];
  const n1 = (v) => (Math.round(v * 10) / 10).toFixed(1);
  const rep = {
    y0: a.year, v0: a.label, y1: b.year, v1: b.label, y2: c.year, v2: c.label,
    span1: b.year - a.year, span2: c.year - b.year,
    x1: Math.floor(b.jo / a.jo), x2: n1(c.jo / b.jo),
  };
  let note = String(m.note || '');
  Object.keys(rep).forEach((k) => { note = note.split('{' + k + '}').join(String(rep[k])); });

  const basis = (Array.isArray(m.basis) && m.basis.length)
    ? '<div class="smb-basis">'
      + '<div class="smb-basis__h">' + escapeHtml(m.basisTitle || '출처 및 근거자료') + '</div>'
      + '<table class="smb-tb"><thead><tr><th>연도</th><th>규모</th><th>근거</th></tr></thead><tbody>'
      + m.basis.map((r) => '<tr><th scope="row">' + escapeHtml(String(r.year)) + '년</th>'
        + '<td class="smb-tb__v">' + escapeHtml(r.size || '-') + '</td>'
        + '<td>' + (safeUrl(r.url)
          ? '<a href="' + escapeHtml(safeUrl(r.url)) + '" target="_blank" rel="noopener noreferrer">'
            + escapeHtml(r.by || '-') + ' ›</a>'
          : escapeHtml(r.by || '-')) + '</td></tr>').join('')
      + '</tbody></table>'
      + (m.basisNote ? '<div class="sm-foot">' + escapeHtml(m.basisNote) + '</div>' : '')
      + '</div>'
    : '';

  return '<div class="sm-card sm-mktbars">'
    + '<div class="sm-h">' + escapeHtml(m.cardTitle || '국내 수면시장 규모 추이')
    + ' <span class="sm-h__u">(단위: ' + escapeHtml(m.unit || '조원') + ')</span></div>'
    + '<svg class="sm-mktsvg" viewBox="0 0 ' + W + ' ' + H + '"'
    + ' preserveAspectRatio="xMidYMid meet" role="img" aria-label="'
    + escapeHtml(m.cardTitle || '국내 수면시장 규모 추이') + '">'
    + grid + bars
    + '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (padL + plotW)
    + '" y2="' + (padT + plotH) + '" stroke="var(--axis)" stroke-width="1"/></svg>'
    + (note ? '<div class="smb-note">' + escapeHtml(note) + '</div>' : '')
    + basis
    + stUpdatesHtml(m.updates)
    + (m.source ? '<div class="sm-foot">' + escapeHtml(m.source) + '</div>' : '')
    + '</div>';
}

/** (3) 슬립테크 주요 기업 카드 — 확인된 값만 적고, 없는 것은 그대로 '비공개/미확인'.
    ★ 국내·국외가 같은 함수를 쓴다. 넘기는 데이터 파일만 다르고 화면 구성은 똑같다. */
/* 제품 아이콘 — 실물 사진을 못 쓰는 자리에 넣는 '제품 형태' 일러스트.
   ★ 6개 기업 공식 홈페이지를 모두 확인했지만 사진은 쓸 수 없었다(코웨이는 이미지
     무단 사용 금지 명시, 에이슬립은 비즈니스 파트너 한정, 세라젬은 무단 복제 금지,
     나머지 3곳은 허락 문구 없음). 그래서 도형으로 제품 실루엣을 그린다.
   ★★ 원형 픽토그램이 아니라 제품 겉모양이 보이게 채운 실루엣 + 선으로 그린다.
   ★★★ 라이선스가 확인된 사진이 생기면 JSON 의 product.image 에 경로만 넣으면
     이 일러스트 대신 사진이 나온다(코드 수정 불필요). */
const ST_PROD_ICONS = {
  // 비접촉 센서 기기 — 본체 + 뻗어 나가는 신호
  sensor: '<rect x="4" y="30" width="22" height="12" rx="2.5" fill="currentColor" opacity=".16"/>'
    + '<rect x="4" y="30" width="22" height="12" rx="2.5"/>'
    + '<circle cx="15" cy="36" r="2.4" fill="currentColor" stroke="none"/>'
    + '<path d="M31 34.5c2.2-2.4 3.4-5.3 3.4-8.4S33.2 20 31 17.6"/>'
    + '<path d="M36.5 38c3.4-3.4 5.3-7.6 5.3-11.9S39.9 17.6 36.5 14.2"/>'
    + '<path d="M9 24.5v-3.8a6 6 0 0 1 12 0v3.8"/>',
  // 매트리스 — 두툼한 본체 실루엣 + 내부 공기셀
  mattress: '<rect x="3" y="18" width="42" height="17" rx="5" fill="currentColor" opacity=".16"/>'
    + '<rect x="3" y="18" width="42" height="17" rx="5"/>'
    + '<path d="M12 18v17M20.5 18v17M29 18v17M37.5 18v17"/>'
    + '<path d="M8 39.5h32"/><path d="M7 35v4.5M41 35v4.5"/>',
  // 베개 — 가운데가 부푼 실루엣 + 목 받침선
  pillow: '<path d="M6 20.5c0-4 4.3-6.5 18-6.5s18 2.5 18 6.5v7c0 4-4.3 6.5-18 6.5S6 31.5 6 27.5Z"'
    + ' fill="currentColor" opacity=".16"/>'
    + '<path d="M6 20.5c0-4 4.3-6.5 18-6.5s18 2.5 18 6.5v7c0 4-4.3 6.5-18 6.5S6 31.5 6 27.5Z"/>'
    + '<path d="M17 24c2.2-2 12.6-2 14 0"/>'
    + '<path d="M12 39c3.8-2.2 7.8-3.3 12-3.3s8.2 1.1 12 3.3"/>',
  // 헤드보드 — 침대 머리판 실루엣 + 내장 센서·제어 표시
  headboard: '<path d="M7 30V13a4 4 0 0 1 4-4h26a4 4 0 0 1 4 4v17" fill="currentColor" opacity=".16"/>'
    + '<path d="M7 30V13a4 4 0 0 1 4-4h26a4 4 0 0 1 4 4v17"/>'
    + '<rect x="3" y="30" width="42" height="8" rx="2.5"/>'
    + '<path d="M6 38v4M42 38v4"/>'
    + '<circle cx="18" cy="18" r="1.7" fill="currentColor" stroke="none"/>'
    + '<circle cx="24" cy="18" r="1.7" fill="currentColor" stroke="none"/>'
    + '<circle cx="30" cy="18" r="1.7" fill="currentColor" stroke="none"/>'
    + '<path d="M15 24.5h18"/>',
  // 판독 리포트 — 문서 실루엣 + 수면 파형
  report: '<path d="M11 6.5h16l9 9v24a2.5 2.5 0 0 1-2.5 2.5h-22A2.5 2.5 0 0 1 9 39.5V9a2.5 2.5 0 0 1 2.5-2.5Z"'
    + ' fill="currentColor" opacity=".16"/>'
    + '<path d="M11 6.5h16l9 9v24a2.5 2.5 0 0 1-2.5 2.5h-22A2.5 2.5 0 0 1 9 39.5V9a2.5 2.5 0 0 1 2.5-2.5Z"/>'
    + '<path d="M27 6.5v9h9"/>'
    + '<path d="M14 31.5l3.5-6 3.5 9 3.5-12 3.5 9 2-3h3.5"/>'
    + '<path d="M14 37h9"/>',
  // 앱 — 스마트폰 실루엣 + 처방 체크
  app: '<rect x="14" y="4" width="20" height="40" rx="3.5" fill="currentColor" opacity=".16"/>'
    + '<rect x="14" y="4" width="20" height="40" rx="3.5"/>'
    + '<path d="M20.5 8h7"/>'
    + '<path d="M19 25.5l3.6 3.6L30 21.5"/>'
    + '<path d="M19 34h10"/><path d="M19 38h6"/>',
};

/** 제품 아이콘 SVG. 없는 키면 첫 아이콘으로 떨어뜨리지 않고 빈 문자열을 준다. */
function stProdIcon(key) {
  const d = ST_PROD_ICONS[key];
  if (!d) return '';
  return '<svg class="stp-ico" viewBox="0 0 48 48" width="60" height="60" fill="none"'
    + ' stroke="currentColor" stroke-width="1.7" stroke-linecap="round"'
    + ' stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
}

/** 대표 제품 카드 — 배지 / 이미지(또는 아이콘) / 제품명 / 한줄설명 / 출처 */
function stProdCard(c) {
  const p = c && c.product;
  if (!p || !p.name) return '';
  const isrc = assetSrc(p.image);
  /* ★ 사진이 없을 때 아이콘을 그려 넣지 않는다 — 그림 자리를 아이콘으로 채우면
     '이게 그 제품 사진'처럼 읽힌다. 비어 있다고 밝히고 공식 링크로 보낸다.
     (icon 이 데이터에 남아 있으면 예전처럼 아이콘을 쓴다 — 국내 카드 호환) */
  const img = isrc
    ? '<img class="stp-img" src="' + escapeHtml(isrc) + '" alt="'
      + escapeHtml(p.name) + ' 제품 이미지" loading="lazy" onerror="this.remove()">'
    : (p.icon
      ? '<span class="stp-iconwrap" aria-hidden="true">' + stProdIcon(p.icon) + '</span>'
      : '<span class="stp-nofig">제품 사진 없음</span>');
  /* 사진이 있으면 '어디서 받은 이미지인지' 출처를 적는다(기존 로고가 logoSource 를
     남긴 것과 같은 방식). 사진이 없으면 예전처럼 공식 홈페이지 안내를 둔다. */
  const off = safeUrl(p.officialUrl);
  const isu = safeUrl(p.imageSourceUrl);
  let hint;
  if (isrc) {
    hint = p.imageSource
      ? '<div class="stp-official">이미지 출처: ' + escapeHtml(p.imageSource)
        + (isu ? ' <a class="src-link" href="' + escapeHtml(isu) + '" target="_blank"'
          + ' rel="noopener noreferrer">원본 ›</a>' : '') + '</div>'
      : '';
  } else {
    hint = off
      ? '<div class="stp-official">실제 제품 이미지는 공식 홈페이지에서 확인하세요'
        + ' <a class="src-link" href="' + escapeHtml(off) + '" target="_blank"'
        + ' rel="noopener noreferrer">공식 홈페이지 ›</a></div>'
      : '';
  }
  return '<div class="stp">'
    + (p.badge ? '<span class="stp-badge stp-badge--'
      + (p.badge === '국내' ? 'kr' : 'gl') + '">' + escapeHtml(p.badge) + '</span>' : '')
    + '<div class="stp-fig">' + img + '</div>'
    + '<div class="stp-name">' + escapeHtml(p.name) + '</div>'
    + (p.desc ? '<div class="stp-desc">' + escapeHtml(p.desc) + '</div>' : '')
    + (p.source ? '<div class="stp-src">' + escapeHtml(p.source) + '</div>' : '')
    + hint
    + '</div>';
}

/** 핵심 작동방식 — 가로 화살표 순서도. 단계 수는 데이터가 가진 만큼만 그린다.
 *  ★ 3단계인 회사에 억지로 4단째를 만들지 않는다. */
function stMechFlow(c) {
  const m = c && c.mechanism;
  const steps = (m && Array.isArray(m.steps)) ? m.steps.filter(Boolean) : [];
  if (!steps.length) return '';
  const arrow = '<span class="stm3-ar" aria-hidden="true">'
    + '<svg viewBox="0 0 14 24" width="9" height="15" fill="none" stroke="currentColor"'
    + ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M1 12h11"/><path d="m7.5 7 5 5-5 5"/></svg></span>';
  const cells = steps.map((s, i) => '<span class="stm3-step">'
    + '<span class="stm3-step__no">' + (i + 1) + '</span>'
    + '<span class="stm3-step__t">' + escapeHtml(s) + '</span></span>').join(arrow);
  return '<div class="stm3">'
    + '<div class="stm3__h">' + escapeHtml(m.title || '핵심 작동방식')
    + '<span class="stm3__n">' + steps.length + '단계</span>'
    /* 이 순서도가 어디서 온 요약인지 한마디로 밝힌다(예전의 긴 mechNote 대체) */
    + (m.note ? '<span class="stm3__note">' + escapeHtml(m.note) + '</span>' : '')
    + '</div>'
    + '<div class="stm3-flow">' + cells + '</div>'
    + '</div>';
}

/** 기업별 누적 수상 건수 — CES 수상 이력이 확인된 기업만 가로 스택 막대로 그린다.
 *  ★ 확인 안 된 기업은 데이터에 넣지 않는다(0건으로 그리지 않는다). 어떤 기업을
 *    왜 뺐는지는 그래프 아래 foot 문구가 밝힌다.
 *  ★★ 한 줄에 기업명+신뢰도 배지, 그 아래 스택 막대 — 이름과 배지를 붙여 두면
 *    '이 숫자를 어디까지 믿을 수 있는지'가 총 건수와 같은 눈높이에서 읽힌다.
 *  ★★★ 세그먼트 라벨은 연도가 확인된 곳만 연도를 적고, 확인되지 않은 곳은
 *    실제로 확인된 정보(기간·카테고리)를 적는다 — '미상' 같은 빈 말을 쓰지 않는다. */

/* 세그먼트 색 — 진한 파랑 계열 그라데이션. 오른쪽(최근)으로 갈수록 진해진다.
   ★ 두 끝점을 섞어 만든다. 색을 개수만큼 손으로 적어 두면 세그먼트가 하나
     늘어날 때 색이 모자라 조용히 반복된다. */
const CES_C0 = [90, 134, 216];    // 옅은 쪽(가장 이른 구간)
const CES_C1 = [22, 38, 74];      // 진한 쪽(가장 최근 구간) — var(--navy)
function cesSegColor(i, k) {
  /* 구간이 하나뿐이면 t=0 이라 가장 옅은 색이 되어 버린다. 비교 대상이 없으니
     옅을 이유도 없다 — 충분히 진한 쪽으로 고정한다. */
  const t = (k <= 1) ? 0.72 : (i / (k - 1));
  const ch = (a, b) => Math.round(a + (b - a) * t);
  return 'rgb(' + ch(CES_C0[0], CES_C1[0]) + ',' + ch(CES_C0[1], CES_C1[1])
    + ',' + ch(CES_C0[2], CES_C1[2]) + ')';
}

function stCesAwards(st) {
  const c = st && st.cesAwards;
  const items = (c && Array.isArray(c.items))
    ? c.items.filter((x) => typeof x.total === 'number' && x.total > 0) : [];
  if (!items.length) return '';
  const unit = c.unit || '건';
  const sorted = items.slice().sort((a, b) => b.total - a.total);
  const max = sorted[0].total || 1;          // 막대 길이는 최댓값 기준으로 정규화
  const cl = c.confLabels || {};

  const rows = sorted.map((x) => {
    const w = Math.max(2, (x.total / max) * 100);
    /* segs 가 없으면 총 건수 하나를 통째로 한 구간으로 둔다 — 데이터가 덜
       채워졌다고 막대가 사라지지는 않게. */
    const segs = (Array.isArray(x.segs) && x.segs.length)
      ? x.segs : [{ label: x.period || '', n: x.total }];
    const k = segs.length;
    const bar = segs.map((s, i) => {
      /* 건수가 확정되지 않은 구간(open) — '수상은 확인됐지만 몇 건인지 모른다'.
         ★ 여기에 임의의 숫자를 넣지 않는다. 넣는 순간 합계가 근거 없이 늘어난다.
           폭은 눈에 보일 만큼만 주고, 빗금으로 '세어지지 않은 칸'임을 밝힌다. */
      const open = !!s.open || typeof s.n !== 'number';
      const txt = open
        ? String(s.label || '')
        : (s.label ? s.label + ' · ' : '') + s.n + unit;
      return '<span class="ces-seg' + (open ? ' ces-seg--open' : '')
        + '" style="flex:' + (open ? '1.2' : s.n)
        + ';background:' + cesSegColor(i, k) + '" title="' + escapeHtml(txt) + '">'
        + '<i class="ces-seg__t">' + escapeHtml(txt) + '</i></span>';
    }).join('');
    const badge = x.conf
      ? '<span class="ces-conf ces-conf--' + escapeHtml(x.conf) + '">'
        + escapeHtml(cl[x.conf] || x.conf) + '</span>'
      : '';
    return '<div class="ces-item">'
      + '<div class="ces-item__h">'
      + '<span class="ces-item__nm" title="' + escapeHtml(x.name) + '">'
      + escapeHtml(x.name) + '</span>' + badge
      + '</div>'
      + '<div class="ces-item__b">'
      + '<div class="ces-track"><div class="ces-hbar" style="width:' + w.toFixed(1)
      + '%">' + bar + '</div></div>'
      + '<div class="ces-total">' + x.total.toLocaleString('ko-KR') + unit
      + escapeHtml(x.totalSuffix || '') + '</div>'
      + '</div>'
      + (x.detail ? '<div class="ces-detail">' + escapeHtml(x.detail) + '</div>' : '')
      + '</div>';
  }).join('');

  const head = escapeHtml(c.heading || '기업별 누적 수상 건수')
    + ' <span class="sm-h__u">(' + escapeHtml(c.subject || 'CES 혁신상')
    + ' · 단위: ' + escapeHtml(unit) + ')</span>';
  return '<h3 class="subhead sm-st__ih">' + head + '</h3>'
    + (c.note ? '<div class="sm-othfoot">※ ' + escapeHtml(c.note) + '</div>' : '')
    + '<div class="ces-list">' + rows + '</div>'
    + (c.foot ? '<div class="sm-foot ces-foot">' + escapeHtml(c.foot) + '</div>' : '')
    + (c.source ? '<div class="sm-foot">' + escapeHtml(c.source) + '</div>' : '');
}

/** '최근 소식' — sleeptech_news.py 가 주 1회 뉴스에서 골라 붙인 줄(최신 4건).
 *  ★ 사람이 정리한 값(투자 유치·매출 등)과 섞지 않고 따로 보여 준다.
 *    문장은 기사 제목·요약에서 숫자를 그대로 옮긴 것만 남긴다(수집기 검사). */
function stUpdatesHtml(list) {
  if (!Array.isArray(list) || !list.length) return '';
  return '<div class="st-upd"><div class="st-upd__h">최근 소식 <span>뉴스 자동 수집</span></div><ul>'
    + list.map((u) => {
      const url = safeUrl(u.url);
      return '<li><span class="st-upd__d">' + escapeHtml(u.date || '') + '</span>'
        + (u.kind ? '<b class="st-upd__k">' + escapeHtml(u.kind) + '</b>' : '')
        + '<span class="st-upd__t">' + escapeHtml(u.text || '') + '</span>'
        + (url ? ' <a class="src-link" href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer"'
          + ' title="' + escapeHtml(u.label || '') + '">기사</a>' : '')
        + '</li>';
    }).join('') + '</ul></div>';
}

function stCardsHtml(st) {
  if (!st || !Array.isArray(st.companies) || !st.companies.length) return '';
  const row = (k, v) => (v ? '<div class="sm-st__row"><span class="sm-st__k">'
    + escapeHtml(k) + '</span><span class="sm-st__v">' + escapeHtml(v) + '</span></div>' : '');
  const cards = st.companies.map((c) => {
    const src = (c.sources || []).map((x) => {
      const u = safeUrl(x.url);
      return '<li>' + (u
        ? '<a class="src-link" href="' + escapeHtml(u) + '" target="_blank" rel="noopener noreferrer">'
          + escapeHtml(x.label) + '</a>'
        : escapeHtml(x.label)) + '</li>';
    }).join('');
    return '<div class="sm-st">'
      + '<div class="sm-st__hd">' + smStLogo(c)
      + '<span class="sm-st__h">' + escapeHtml(c.name) + '</span></div>'
      // 순수 추가: 카드 상단 대표 제품 카드 + 핵심 작동방식 순서도
      + stProdCard(c)
      + stMechFlow(c)
      + (c.desc ? '<p class="sm-st__desc">' + escapeHtml(c.desc) + '</p>' : '')
      + row('설립', c.founded) + row('주요 제품·서비스', c.products)
      + row('투자 유치', c.funding) + row('매출·재무', c.revenue) + row('그 밖에', c.extra)
      + stUpdatesHtml(c.updates)
      + (src ? '<div class="sm-st__src">출처<ul>' + src + '</ul>'
        + (c.logoSource ? '<div class="sm-st__srcnote">로고: '
          + escapeHtml(c.logoSource) + '</div>' : '')
        + '</div>' : '')
      + '</div>';
  }).join('');
  return '<div class="sm-card sm-card--full"><div class="sm-h">'
    + escapeHtml(st.title || '국내 슬립테크 시장 주요 기업') + '</div>'
    + '<div class="sm-st-grid">' + cards + '</div>'
    /* smStInvest 는 국외 섹션도 쓴다 — 국내는 investEok 데이터를 지워서
       국내에서만 빈 문자열이 되고, 국외 '누적 투자 유치액 비교'는 그대로 나온다. */
    + smStInvest(st)
    + stCesAwards(st)
    + (st.note ? '<div class="sm-foot">' + escapeHtml(st.note) + '</div>' : '')
    // 순수 추가: 제품 이미지를 아이콘으로 대체한 이유 · 작동방식 출처
    + (st.productNote ? '<div class="sm-foot">' + escapeHtml(st.productNote) + '</div>' : '')
    + (st.mechNote ? '<div class="sm-foot">' + escapeHtml(st.mechNote) + '</div>' : '')
    + (st.logoNote ? '<div class="sm-foot">' + escapeHtml(st.logoNote) + '</div>' : '')
    + '</div>';
}

/** 국내 섹션에서 부르는 이름은 그대로 둔다(호출부 변경 없음). */
function smSleepTech(d) { return stCardsHtml(d.sleepTech); }

/** 국내 섹션 본문 — 차트 A 풀와이드 / 차트 B·C 2열 */
function smKoreaHtml() {
  if (!_smData) {
    return '<div class="comp-todo"><span class="comp-todo__badge">준비중</span>'
      + ' 업데이트 버튼을 누르면 표시됩니다</div>';
  }
  if (_smData.status !== 'ok') {
    return '<div class="comp-todo"><span class="comp-todo__badge">데이터 없음</span> '
      + escapeHtml(_smData.reason || '로드 실패') + '</div>';
  }
  const d = _smData;
  /* ★ 예전에 있던 badge(잠정치·수기 입력 안내)는 지웠다. 실적 추이 카드가
     DART 감사보고서로 바뀌면서 sfBadge() 가 그 자리를 맡았고, 이 값을 쓰던
     카드('업계 매출 비교'·'점유율')도 내려서 아무 데서도 쓰이지 않는다.
     SM_TIP('공시 API 자동 조회 불가') 도 이제 사실과 맞지 않는다. */
  return '<div class="sm-wrap">'
    /* ★ 이 카드만 DART 감사보고서 데이터(simmons-financials.json)로 그린다.
       아래 다른 카드들(업계 매출 비교·점유율·기술분류도·시장규모·슬립테크)은
       예전 그대로 simmons-market.json 을 본다 — 건드리지 않았다.
       ★ 배지도 바뀐다: 예전 문구는 '공시 API 조회 불가 → 기사 기준 수기 입력'
         이었는데, 이제 감사받은 개별 재무제표라 그 설명이 맞지 않는다. */
    + '<div class="sm-card sm-card--full">'
    + '<div class="sm-h">시몬스 최근 실적 추이 <span class="sm-h__u">(단위: '
    + escapeHtml((_sfData && _sfData.unit) || '억원') + ')</span>'
    + sfBadge() + '</div>' + sfPanelsHtml() + '</div>'
    /* ★ 여기 있던 두 카드('국내 침대·매트리스 업계 매출 비교', '침대 매트리스
       시장 점유율')를 뺐다. 매출 비교는 기사 기준 수기 입력값이라 위 실적 추이
       카드의 DART 동종업계 비교(감사받은 수치)와 같은 회사를 다른 숫자로 보여
       줬다(지누스 443억 vs 별도 3,876억). 점유율 도넛도 함께 내렸다.
       ★ 그리는 함수(smRevCompare·smShareDonut)와 JSON 의 해당 항목은 지우지
         않았다 — 되돌리려면 이 자리에 다시 불러 오기만 하면 된다. */
    /* ★ 섹션이 바뀌는 자리를 표시한다 — 여기 위까지는 '시몬스와 경쟁사의 실적',
       여기 아래부터는 '슬립테크 산업 전체' 다.
       ★ 국외 탭도 같은 배너를 쓴다 — 글자만 다르다(sleepTechBanner).
       ★ 배너만 더한다. 위아래 카드의 순서·내용·구조는 건드리지 않는다. */
    + sleepTechBanner('SLEEP&nbsp;TECH', '슬립테크 산업 동향',
      '수면 데이터를 기반으로 ‘더 나은 수면과 건강한 일상’을 만드는 기술 산업',
      '여기부터 슬립테크 산업 동향')
    /* ★ 기술 분류도 · 시장규모 · 주요 기업 세 덩어리를 한꺼번에 쌓던 것을
       위 실적과 같은 가지치기로 바꿨다(stTreeHtml). 그리는 함수는 그대로다. */
    + stTreeHtml()
    + '</div>';
}

/** 제목 옆 약어 배지 + hover/포커스 툴팁.
    ★ 약어를 그 자리에서 풀어 준다 — 'PPI' 만 보고 뜻을 몰라 멈추는 일이 없게.
      배지 텍스트에 이미 우리말 뜻이 들어가고, 툴팁은 원어와 정의를 덧붙인다.
    ★ 툴팁 문구는 DOM 안에 그대로 있어 스크린리더도 읽는다(title 중복 방지). */
function gcAbbr(label, tip) {
  return '<span class="gc-abbr" tabindex="0" role="note">' + escapeHtml(label)
    + '<span class="gc-abbr__bub">' + escapeHtml(tip) + '</span></span>';
}


/* ══ 시몬스 재무 6분할 — public/data/simmons-financials.json ═══════════════
   '시몬스 최근 실적 추이' 카드 하나만 이 데이터로 그린다. 같은 국내 섹션의
   다른 카드(업계 매출 비교·점유율·기술분류도·시장규모·슬립테크)는 건드리지 않는다.

   ★ 값을 코드에 적지 않는다 — dart_financials.py 가 감사보고서에서 뽑아 둔
     JSON 한 곳만 갱신되면 6개 패널이 모두 따라간다.
   ★ 시몬스는 비상장사라 사업보고서가 없다. 그래서 이 숫자는 DART 감사보고서의
     **감사받은 개별 재무제표**다(예전 카드의 '기사 기준 수기 입력'과 다르다).
   ★ 접두사는 sf- 로 통일한다 — 기존 sm-* 규칙과 섞이지 않게(프로젝트 규칙). */
const SF_DATA_URL = 'public/data/simmons-financials.json';
let _sfData = null;

/* 패널 공통 색 — 당기는 진한 네이비, 전기는 연한 스카이블루.
   ★ 이 카드 안에서만 쓰는 값이다(sf- 접두사). 다른 카드의 색은 건드리지 않는다.
   ★ 증감 배지(▲▼)는 여기 색을 쓰지 않는다 — 악화 빨강·개선 초록 그대로다
     (.sm-delta). 막대 색과 증감 색은 뜻이 달라 섞지 않는다. */
const SF_CUR = '#1A2B5C';             // 당기(최근 사업연도) — 네이비
const SF_PRE = '#A8C8E8';             // 전기 — 연한 스카이블루
/* 구성 도넛 — 큰 조각부터 진한 네이비 → 스카이블루 → 연회색.
   ★ 마지막 칸을 #D7DEE8 에서 #C6CFDB 로 낮췄다. 흰 카드 위에서 너무 옅어
     8% 짜리 재고자산 조각이 고리가 끊긴 것처럼 보였다(구멍으로 읽혔다).
     네 칸의 밝기 간격도 고르게 벌려 이웃한 조각끼리 구분되게 했다. */
const SF_TONE = ['#1A2B5C', '#4A6BA8', '#8FB4DC', '#C6CFDB'];

/** 데이터 로드. 실패해도 다른 카드에 영향을 주지 않는다(국내 섹션만 다시 그린다). */
async function fetchSimmonsFinancials() {
  try {
    const res = await fetch(SF_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + SF_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || !d.accounts) throw new Error('형식이 올바르지 않습니다');
    if (d.status && d.status !== 'ok') throw new Error(d.reason || '수집 실패');
    _sfData = Object.assign({ status: 'ok' }, d);
  } catch (e) {
    _sfData = { status: 'error', reason: (e && e.message) || String(e) };
    console.warn('[simmons-financials] 로드 실패:', e);
  }
  /* 상장 경쟁사 분기 실적(dart_quarterly.py 가 주 1회 갱신) — 없으면 그 칸만 안내문 */
  try {
    const r2 = await fetch(PQ_DATA_URL, { cache: 'no-store' });
    _pqData = r2.ok ? await r2.json() : null;
  } catch (e) { _pqData = null; }
  renderCompetitor();
}

const PQ_DATA_URL = 'public/data/peer-quarterly.json';
let _pqData = null;

/** 상장 경쟁사 분기 실적 표 — 최근 4개 분기 매출·영업이익 + 최근 분기의 전년 동기 대비.
 *  ★ 4분기는 사업보고서 연간 − 1~3분기 합(공시 값끼리 뺄셈)이라 * 로 표시한다.
 *  ★ 회사 규모가 수십 배 달라(코웨이 vs 지누스) 한 막대 축에 두지 않고 표로 보여 준다. */
function pqPanel(title) {
  const d = _pqData;
  const cs = (d && Array.isArray(d.companies)) ? d.companies.filter((c) => c.quarters && Object.keys(c.quarters).length) : [];
  if (!cs.length) return sfPanel(title, '억원', '<div class="exh-note">분기 실적 자료를 불러오지 못했습니다.</div>');
  const keys = [...new Set([].concat(...cs.map((c) => Object.keys(c.quarters))))].sort().slice(-4);
  const ql = (k) => k.slice(2, 4) + '년 ' + k.slice(5) + 'Q';
  const pct = (a, b) => (a != null && b) ? (a / b - 1) * 100 : null;
  const dl = (v, unit) => (v == null ? '' : '<span class="sm-delta ' + (v > 0 ? 'up' : v < 0 ? 'down' : 'flat') + '">'
    + (v > 0 ? '▲' : v < 0 ? '▼' : '') + Math.abs(v).toFixed(1) + unit + '</span>');
  let derived = false;
  const rows = cs.map((c) => {
    const cells = keys.map((k) => {
      const q = c.quarters[k];
      if (!q) return '<td class="pq-t__v">—</td>';
      if (q.derived) derived = true;
      const m = (q.op != null && q.rev) ? q.op / q.rev * 100 : null;
      return '<td class="pq-t__v"><b>' + sfNum(q.rev) + (q.derived ? '*' : '') + '</b>'
        + '<i>영업이익 ' + (q.op != null ? sfNum(q.op) : '—') + (m != null ? ' (' + m.toFixed(1) + '%)' : '') + '</i></td>';
    }).join('');
    const last = Object.keys(c.quarters).sort().pop();
    const prev = (Number(last.slice(0, 4)) - 1) + last.slice(4);
    const a = c.quarters[last], b = c.quarters[prev];
    /* 영업이익은 증감률 대신 이익률 차이(%p) — 0.1억 → -51.8억 같은 흑자·적자 전환에서 증감률은 뜻이 없다 */
    const mg = (q) => (q && q.op != null && q.rev) ? q.op / q.rev * 100 : null;
    const dm = (mg(a) != null && mg(b) != null) ? mg(a) - mg(b) : null;
    const yoy = b ? '<td class="pq-t__y">' + ql(last) + '<br>매출 ' + dl(pct(a.rev, b.rev), '%')
      + '<br>영업이익률 ' + dl(dm, '%p') + '</td>' : '<td class="pq-t__y">—</td>';
    return '<tr><th scope="row">' + escapeHtml(c.name) + '</th>' + cells + yoy + '</tr>';
  }).join('');
  const dart = cs.map((c) => {
    const k = Object.keys(c.quarters).sort().pop(), no = c.quarters[k].rcept;
    return no ? '<a href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + encodeURIComponent(no)
      + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(c.name + ' ' + ql(k)) + ' ↗</a>' : escapeHtml(c.name);
  }).join(' · ');
  return sfPanel(title, sfSub('상장사 · ' + (d.basis || '별도 재무제표') + ' · 최근 4개 분기', '억원'),
    '<div class="pq-wrap"><table class="pq-t"><thead><tr><th>회사</th>' + keys.map((k) => '<th>' + ql(k) + '</th>').join('')
    + '<th>전년 동기 대비</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
    + '<div class="sf-pr__foot">시몬스·템퍼코리아·씰리코리아·금성침대는 비상장사라 분기 공시가 없습니다(연간 감사보고서만). '
    + '코웨이는 매트리스만 따로 공시하지 않아 회사 전체 실적입니다.'
    + (derived ? ' * 4분기 = 사업보고서 연간 값 − 1~3분기 합.' : '')
    + ' DART 공시를 매주 자동 확인 · 최근 확인 ' + escapeHtml(d.checkedAt || '') + '</div>'
    + '<div class="fri-src"><b>출처</b> 금융감독원 전자공시(DART) · ' + dart + '</div>');
}

/** 억원 표기 — 3,238.7 은 소수점을 버리고 3,239 로(카드가 좁다) */
function sfNum(v) {
  if (v == null) return '—';
  return Math.round(Number(v)).toLocaleString('ko-KR');
}
/** 계정 값 꺼내기 */
function sfV(k, which) {
  const a = (_sfData && _sfData.accounts && _sfData.accounts[k]) || null;
  return a ? a[which] : null;
}
/** 증감률(%) — 기준이 0이거나 없으면 null */
function sfPct(cur, pre) {
  if (cur == null || pre == null || !pre) return null;
  return (cur - pre) / Math.abs(pre) * 100;
}
/** 증감 배지 */
function sfDelta(cur, pre) {
  const p = sfPct(cur, pre);
  if (p == null) return '';
  const flat = Math.abs(p) < 0.05;
  const cls = flat ? 'flat' : (p > 0 ? 'up' : 'down');
  const ar = flat ? '–' : (p > 0 ? '▲' : '▼');
  return '<span class="sm-delta ' + cls + '">' + ar + ' ' + Math.abs(p).toFixed(1) + '%</span>';
}

/** 패널 부제에 단위를 덧붙인다 — 카드 머리에 한 번 적혀 있어도, 패널마다
 *  숫자의 단위가 무엇인지(억원이냐 %냐) 그 자리에서 보이는 편이 낫다. */
/** 패널 부제 — 기간(text)과 단위(unit)를 나눠 담는다.
 *  ★ 예전엔 '2025년 말 · 억원' 한 줄로 합쳐 넘겼다. 단위만 오른쪽 끝으로
 *    보내려면 둘이 따로 있어야 한다. */
function sfSub(text, unit) {
  return { text: text || '', unit: unit || '' };
}

/** 패널 껍데기 */
function sfPanel(title, sub, body) {
  /* sub 은 sfSub 이 만든 { text, unit } 이거나, 단위만 적은 문자열이다
     (동종업계 두 패널은 '억원'·'%' 만 넘긴다). 둘 다 받는다. */
  const o = (sub && typeof sub === 'object') ? sub : { text: '', unit: sub || '' };
  return '<section class="sf-p"><div class="sf-p__h">'
    + '<span class="sf-p__t">' + escapeHtml(title) + '</span>'
    + (o.text ? '<span class="sf-p__s">' + escapeHtml(o.text) + '</span>' : '')
    + (o.unit ? '<span class="sf-p__u">단위: ' + escapeHtml(o.unit) + '</span>' : '')
    + '</div>' + body + '</section>';
}

/* ── ① · ② 구성 도넛 ─────────────────────────────────────────────────── */
function sfDonut(title, sub, parts, totalLabel, totalVal) {
  const rows = parts.filter((p) => p.v != null && p.v > 0);
  if (!rows.length) return sfPanel(title, sub, '<div class="exh-note">값이 없습니다.</div>');
  const tot = rows.reduce((s, p) => s + p.v, 0) || 1;
  const S = 190, cc = S / 2, R = 74, TH = 26, rr = R - TH / 2;
  const circ = 2 * Math.PI * rr;
  let acc = 0;
  const segs = rows.map((p) => {
    const frac = p.v / tot;
    const seg = '<circle cx="' + cc + '" cy="' + cc + '" r="' + rr + '" fill="none"'
      + ' stroke="' + p.color + '" stroke-width="' + TH + '" stroke-dasharray="'
      + (circ * frac).toFixed(2) + ' ' + (circ * (1 - frac)).toFixed(2) + '"'
      + ' stroke-dashoffset="' + (-circ * acc).toFixed(2) + '" transform="rotate(-90 '
      + cc + ' ' + cc + ')"><title>' + escapeHtml(p.name) + ' ' + sfNum(p.v)
      + '억원 (' + (frac * 100).toFixed(1) + '%)</title></circle>';
    acc += frac;
    return seg;
  }).join('');
  /* ★ 비율은 최대잉여법으로 100%를 맞춘다(그냥 반올림하면 합이 101%가 된다) */
  const raw = rows.map((p) => p.v / tot * 100);
  const fl = raw.map((v) => Math.floor(v));
  let rest = 100 - fl.reduce((a, b) => a + b, 0);
  raw.map((v, i) => ({ i: i, f: v - fl[i] })).sort((a, b) => b.f - a.f)
    .forEach((x) => { if (rest > 0) { fl[x.i] += 1; rest -= 1; } });
  const legend = rows.map((p, i) => '<li><i style="background:' + p.color + '"></i>'
    + '<span class="sf-lg__k">' + escapeHtml(p.name) + '</span>'
    + '<b class="sf-lg__v">' + sfNum(p.v) + '</b>'
    + '<em class="sf-lg__p">' + fl[i] + '%</em></li>').join('');
  const body = '<div class="sf-donut">'
    + '<div class="sf-donut__c"><svg viewBox="0 0 ' + S + ' ' + S + '" role="img"'
    + ' aria-label="' + escapeHtml(title) + '">' + segs + '</svg>'
    + '<span class="sf-donut__mid"><b>' + sfNum(totalVal) + '</b><em>'
    + escapeHtml(totalLabel) + ' (' + escapeHtml((_sfData && _sfData.unit) || '억원')
    + ')</em></span></div>'
    + '<ul class="sf-lg">' + legend + '</ul></div>';
  return sfPanel(title, sub, body);
}

/* ── ③ · ④ 전기 vs 당기 세로 막대 ────────────────────────────────────── */
function sfBars(title, sub, keys) {
  const rows = keys.map((k) => ({
    k: k, name: (_sfData.accounts[k] || {}).label || k,
    cur: sfV(k, 'current'), pre: sfV(k, 'previous'),
  })).filter((r) => r.cur != null || r.pre != null);
  if (!rows.length) return sfPanel(title, sub, '<div class="exh-note">값이 없습니다.</div>');
  const max = Math.max.apply(null, rows.map((r) => Math.max(r.cur || 0, r.pre || 0))) || 1;
  /* ★ 막대 높이는 %가 아니라 px 로 준다 — 부모가 flex 라 높이가 '확정'이 아니어서
     height:% 가 0 으로 풀린다(전시회 막대에서 실제로 겪었다). */
  const PLOT = 132;
  const grp = rows.map((r) => {
    const bar = (v, color, who) => {
      const h = v == null ? 0 : Math.max(2, v / max * PLOT);
      return '<span class="sf-bar__one">'
        + '<b class="sf-bar__v">' + sfNum(v) + '</b>'
        + '<i style="height:' + h.toFixed(1) + 'px;background:' + color + '">'
        + '<span class="sf-bar__tip">' + escapeHtml(r.name + ' ' + who + ' ' + sfNum(v) + '억원')
        + '</span></i></span>';
    };
    return '<div class="sf-bar__g">'
      + '<div class="sf-bar__pair">' + bar(r.pre, SF_PRE, '전기') + bar(r.cur, SF_CUR, '당기') + '</div>'
      + '<div class="sf-bar__k">' + escapeHtml(r.name) + '</div>'
      + '<div class="sf-bar__d">' + sfDelta(r.cur, r.pre) + '</div></div>';
  }).join('');
  return sfPanel(title, sub, '<div class="sf-bar">' + grp + '</div>' + sfLegendPP());
}

/** 전기/당기 범례 — 막대·가로막대가 함께 쓴다 */
function sfLegendPP() {
  const cy = (_sfData.current || {}).year, py = (_sfData.previous || {}).year;
  /* ★ 범례는 당기 → 전기 순으로 적는다. 막대는 왼쪽부터 전기→당기(시간순)로
     그려 추이가 읽히게 두고, 범례만 최신 연도를 앞세운다. */
  return '<div class="sf-pp"><span><i style="background:' + SF_CUR + '"></i>당기('
    + escapeHtml(String(cy)) + ')</span><span><i style="background:' + SF_PRE
    + '"></i>전기(' + escapeHtml(String(py)) + ')</span></div>';
}

/* ── ⑤ 수익성 지표 가로 막대 ──────────────────────────────────────────── */
function sfMargins(title, sub) {
  const defs = [
    { name: '매출총이익률', k: 'grossProfit' },
    { name: '영업이익률', k: 'operatingProfit' },
    { name: '순이익률', k: 'netIncome' },
  ];
  const rate = (k, w) => {
    const rev = sfV('revenue', w), v = sfV(k, w);
    return (rev && v != null) ? (v / rev * 100) : null;
  };
  const rows = defs.map((d) => ({ name: d.name, cur: rate(d.k, 'current'), pre: rate(d.k, 'previous') }))
    .filter((r) => r.cur != null || r.pre != null);
  if (!rows.length) return sfPanel(title, sub, '<div class="exh-note">값이 없습니다.</div>');
  const max = Math.max.apply(null, rows.map((r) => Math.max(r.cur || 0, r.pre || 0))) || 1;
  const line = (r) => {
    const one = (v, color, who) => '<span class="sf-hb__row">'
      + '<i style="width:' + (v == null ? 0 : Math.max(1, v / max * 100)).toFixed(1)
      + '%;background:' + color + '"><span class="sf-bar__tip">'
      + escapeHtml(r.name + ' ' + who + ' ' + (v == null ? '—' : v.toFixed(1) + '%'))
      + '</span></i><b>' + (v == null ? '—' : v.toFixed(1) + '%') + '</b></span>';
    return '<div class="sf-hb__g"><div class="sf-hb__k">' + escapeHtml(r.name) + '</div>'
      + '<div class="sf-hb__bars">' + one(r.pre, SF_PRE, '전기') + one(r.cur, SF_CUR, '당기')
      + '</div><div class="sf-hb__d">'
      + (r.cur != null && r.pre != null
        ? '<span class="sm-delta ' + (r.cur >= r.pre ? 'up' : 'down') + '">'
          + (r.cur >= r.pre ? '▲' : '▼') + ' ' + Math.abs(r.cur - r.pre).toFixed(1) + '%p</span>'
        : '') + '</div></div>';
  };
  return sfPanel(title, sub, '<div class="sf-hb">' + rows.map(line).join('') + '</div>' + sfLegendPP());
}

/* ── ⑥ 연도별 손익 추이 라인 ──────────────────────────────────────────── */
function sfTrend(title, sub) {
  const hs = (_sfData.history || []).filter((h) => h && h.revenue != null);
  if (hs.length < 2) return sfPanel(title, sub, '<div class="exh-note">추이를 그릴 연도가 모자랍니다.</div>');
  const W = 460, H = 220, padL = 46, padR = 12, padT = 16, padB = 28;
  const pw = W - padL - padR, ph = H - padT - padB;
  const series = [
    /* ★ 이 라인차트만 예전 색(빨강·파랑·초록) 그대로다. SF_CUR 를 쓰면
       막대 톤을 바꿀 때 같이 끌려가므로 여기서는 색을 직접 적는다. */
    { k: 'revenue', name: '매출액', color: 'var(--accent)' },
    { k: 'operatingProfit', name: '영업이익', color: 'var(--blue)' },
    { k: 'netIncome', name: '당기순이익', color: 'var(--green)' },
  ];
  const vals = [];
  hs.forEach((h) => series.forEach((s) => { if (h[s.k] != null) vals.push(h[s.k]); }));
  const hi = Math.max.apply(null, vals.concat([0]));
  const lo = Math.min.apply(null, vals.concat([0]));
  /* 눈금은 보기 좋은 수로 올려 잡는다 */
  const step = hi > 3000 ? 1000 : (hi > 1200 ? 500 : (hi > 600 ? 200 : 100));
  const top = Math.ceil(hi / step) * step || step;
  const bot = Math.min(0, Math.floor(lo / step) * step);
  const x = (i) => padL + (hs.length === 1 ? pw / 2 : i / (hs.length - 1) * pw);
  const y = (v) => padT + ph - (v - bot) / ((top - bot) || 1) * ph;
  const ticks = [];
  for (let v = bot; v <= top + 0.5; v += step) ticks.push(v);
  const grid = ticks.map((v) => '<g><line x1="' + padL + '" x2="' + (W - padR)
    + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" class="sf-tr__grid"/>'
    + '<text x="' + (padL - 7) + '" y="' + (y(v) + 3.5).toFixed(1)
    + '" class="sf-tr__ty" text-anchor="end">' + sfNum(v) + '</text></g>').join('');
  const lines = series.map((s) => {
    const pts = hs.map((h, i) => (h[s.k] == null ? null : x(i).toFixed(1) + ',' + y(h[s.k]).toFixed(1)))
      .filter(Boolean).join(' ');
    const dots = hs.map((h, i) => (h[s.k] == null ? '' : '<circle cx="' + x(i).toFixed(1)
      + '" cy="' + y(h[s.k]).toFixed(1) + '" r="3.2" fill="' + s.color + '"><title>'
      + h.year + ' ' + s.name + ' ' + sfNum(h[s.k]) + '억원</title></circle>')).join('');
    return '<polyline points="' + pts + '" fill="none" stroke="' + s.color
      + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' + dots;
  }).join('');
  const xlab = hs.map((h, i) => '<text x="' + x(i).toFixed(1) + '" y="' + (H - 8)
    + '" class="sf-tr__tx" text-anchor="middle">' + h.year + '</text>').join('');

  /* ── 값 보기 ──
     ★ 예전에는 점(r=3.2)에 <title> 만 달려 있었다. 그 작은 점을 정확히 맞춰야
       하고, 떠도 한 줄뿐이라 '눌러도 값이 안 나온다'는 말을 들었다.
     ★ 연도마다 칸 전체를 덮는 투명 사각형을 두고, 그 위에 오면 세 값을 한
       상자에 같이 보여 준다. 세 줄을 나란히 봐야 '매출은 늘었는데 이익은
       줄었다' 같은 게 한눈에 잡힌다.
     ★ 자바스크립트 배선 없이 CSS :hover 로만 동작한다 — 이 카드는 조회할
       때마다 다시 그려지는데, 배선을 걸면 그때마다 다시 걸어 줘야 한다.
       (모바일에서는 탭하면 :hover 가 걸린다) */
  const BW = 124, LH = 13;
  const hits = hs.map((h, i) => {
    const cx = x(i);
    const x0 = (i === 0) ? padL : (x(i - 1) + cx) / 2;
    const x1 = (i === hs.length - 1) ? (W - padR) : (cx + x(i + 1)) / 2;
    const rows = series.filter((sr) => h[sr.k] != null);
    const by = padT + 4, bh = 14 + LH * rows.length + 8;
    // 오른쪽에 자리가 모자라면 상자를 왼쪽으로 넘긴다(뷰박스 밖으로 안 나가게)
    const bx = (cx + 9 + BW > W - 4) ? (cx - 9 - BW) : (cx + 9);
    const rowsSvg = rows.map((sr, k) => {
      const ty = by + 14 + LH * (k + 1);
      return '<rect x="' + (bx + 8) + '" y="' + (ty - 6.5) + '" width="6" height="6" rx="1.5" fill="'
        + sr.color + '"/>'
        + '<text x="' + (bx + 18) + '" y="' + ty + '" class="sf-tt__n">' + escapeHtml(sr.name) + '</text>'
        + '<text x="' + (bx + BW - 8) + '" y="' + ty + '" class="sf-tt__v" text-anchor="end">'
        + sfNum(h[sr.k]) + '</text>';
    }).join('');
    const marks = rows.map((sr) => '<circle cx="' + cx.toFixed(1) + '" cy="' + y(h[sr.k]).toFixed(1)
      + '" r="4.6" fill="' + sr.color + '" stroke="var(--card)" stroke-width="1.8"/>').join('');
    return '<g class="sf-tr__hit">'
      + '<rect x="' + x0.toFixed(1) + '" y="' + padT + '" width="' + (x1 - x0).toFixed(1)
      + '" height="' + ph + '" fill="transparent"/>'
      + '<g class="sf-tr__pop">'
      + '<line x1="' + cx.toFixed(1) + '" y1="' + padT + '" x2="' + cx.toFixed(1)
      + '" y2="' + (padT + ph) + '" class="sf-tr__cross"/>' + marks
      + '<rect x="' + bx + '" y="' + by + '" width="' + BW + '" height="' + bh + '" rx="6" class="sf-tt__bg"/>'
      + '<text x="' + (bx + 8) + '" y="' + (by + 14) + '" class="sf-tt__t">' + h.year + '년 · 억원</text>'
      + rowsSvg + '</g></g>';
  }).join('');

  const legend = '<div class="sf-pp">' + series.map((s) => '<span><i style="background:'
    + s.color + '"></i>' + escapeHtml(s.name) + '</span>').join('') + '</div>';
  return sfPanel(title, sub,
    '<div class="sf-tr"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="'
    + escapeHtml(title) + '">' + grid + lines + xlab + hits + '</svg></div>' + legend);
}

/** 6분할 본문 — 3행 2열 */
/* ══ 실적 패널 가지치기(트리) ═══════════════════════════════════════════
   예전에는 패널 8개를 .sf-grid 에 한꺼번에 펼쳤다. 한 화면에 도넛 2·막대 4·
   선 1·가로막대 2가 같이 서서 무엇부터 봐야 할지 알기 어려웠다.
   이제 '시몬스 / 동종업계 비교' 두 뿌리에서 가지를 펴고, 고른 항목 하나만
   오른쪽(모바일은 아래)에 그린다.

   ★ 패널을 그리는 함수(sfDonut·sfBars·sfMargins·sfTrend·sfPeerBars)는 한 줄도
     바꾸지 않았다 — 아래 render 에서 그대로 부른다. 숫자·색·라벨·증감 표기가
     예전 화면과 같은 이유다.
   ★ 항목은 이 배열 한 곳에만 적는다. 이름을 바꾸거나 항목을 더할 때 여기만
     고치면 버튼·내용·기억 키가 함께 따라간다. */
function sfTreeDefs() {
  const cy = (_sfData.current || {}).year, py = (_sfData.previous || {}).year;
  const u = _sfData.unit || '억원';
  const vs = py + ' \u2192 ' + cy;          // 보조 문구의 연도는 데이터에서 온다
  const yrs = (_sfData.history || []).length;
  return [
    { g: 'simmons', label: '시몬스', hint: '감사받은 개별 재무제표', items: [
      { id: 'assets', label: '자산 구성', sub: cy + '년 말', icon: 'donut',
        render: () => sfDonut('자산 구성', sfSub(cy + '년 말', u), sfAssetParts(),
          '자산총계', sfV('assetsTotal', 'current')) },
      { id: 'capital', label: '부채·자본 구성', sub: cy + '년 말', icon: 'donut',
        /* 큰 쪽(자본)이 진한 네이비 — 도넛 안에서 크기 순서와 색 농도를 맞춘다 */
        render: () => sfDonut('부채·자본 구성', sfSub(cy + '년 말', u), [
          { name: '자본총계', v: sfV('equityTotal', 'current'), color: SF_TONE[0] },
          { name: '부채총계', v: sfV('liabilitiesTotal', 'current'), color: SF_TONE[2] },
        ], '자산총계', sfV('assetsTotal', 'current')) },
      { id: 'bs', label: '주요 자산·부채 항목', sub: vs, icon: 'bars',
        render: () => sfBars('주요 자산·부채 항목', sfSub(vs, u),
          ['assetsTotal', 'currentAssets', 'nonCurrentAssets', 'liabilitiesTotal', 'equityTotal']) },
      { id: 'pl', label: '손익계산서 주요 지표', sub: vs, icon: 'bars',
        render: () => sfBars('손익계산서 주요 지표', sfSub(vs, u),
          ['revenue', 'grossProfit', 'operatingProfit', 'netIncome']) },
      /* ★ 이 패널만 단위가 %다(금액이 아니라 매출 대비 비율). 증감은 %p 로 적는다. */
      { id: 'margin', label: '수익성 지표', sub: vs, icon: 'pct',
        render: () => sfMargins('수익성 지표', sfSub(vs, '%')) },
      { id: 'trend', label: '연도별 손익 추이', sub: yrs + '개 연도', icon: 'line',
        render: () => sfTrend('연도별 손익 추이', sfSub(yrs + '개 연도', u)) },
    ] },
    /* ★ 동종업계 비교 두 칸 — 시몬스 옆에 같은 항목을 나란히 놓는다.
       규모(매출액)와 수익성(영업이익률)을 따로 본다: 매출이 크다고 남는 것도
       큰 것은 아니라서, 둘을 한 막대로 합치면 어느 쪽 이야기인지 흐려진다. */
    { g: 'peers', label: '동종업계 비교', hint: 'DART 감사·정기보고서', items: [
      { id: 'peer-rev', label: '동종업계 매출액', sub: '단위 ' + u, icon: 'peer',
        render: () => sfPeerBars('동종업계 매출액', u,
          (a) => (a.revenue || {}).current, (v) => sfNum(v)) },
      { id: 'peer-opm', label: '동종업계 영업이익률', sub: '단위 %', icon: 'pct',
        render: () => sfPeerBars('동종업계 영업이익률', '%', (a) => {
          const rev = (a.revenue || {}).current, op = (a.operatingProfit || {}).current;
          return (rev && op != null) ? (op / rev * 100) : null;
        }, (v) => v.toFixed(1) + '%') },
      { id: 'peer-q', label: '상장 경쟁사 분기 실적', sub: '에이스침대·지누스·코웨이', icon: 'line',
        render: () => pqPanel('상장 경쟁사 분기 실적') },
    ] },
  ];
}

/* 펼친 뿌리 · 고른 항목. 새로고침해도 남도록 sessionStorage 에 적어 둔다.
   ★ 주소(해시)는 쓰지 않는다 — 이 사이트의 해시는 setView() 가 메뉴 이름으로
     통째로 덮어쓰는 자리라, 트리 상태를 넣으면 메뉴를 한 번만 눌러도 지워지고
     새로고침 때는 VIEWS 목록과 대조에 실패해 대시보드로 튕긴다. */
const SF_TREE_KEY = 'sfTree';
let _sfTree = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(SF_TREE_KEY) || 'null');
    if (t && typeof t === 'object') return { open: t.open || null, pick: t.pick || null };
  } catch (e) { /* 사생활 보호 모드 등 — 기억 못 해도 화면은 그대로 뜬다 */ }
  return { open: null, pick: null };
})();
function sfTreeSave() {
  try { sessionStorage.setItem(SF_TREE_KEY, JSON.stringify(_sfTree)); } catch (e) { /* 무시 */ }
}

/** 항목 아이콘 — 차트 종류를 떠올리게 하는 작은 그림. 라이브러리를 쓰지 않는다. */
function sfTreeIcon(kind) {
  /* ★ 크기를 인라인 style 로 못박는다 — width/height 속성만 두면 다른 규칙에
     눌려 190px 까지 부푸는 것을 실측했다(알약이 아이콘 하나로 가득 찼다). */
  const o = 'viewBox="0 0 16 16" aria-hidden="true" class="sf-tr__i"'
    + ' style="width:13px;height:13px;flex:0 0 auto"';
  // 'hero:이름' — 카드 배너와 같은 그림(VIZ_HERO_ICONS)을 작게 쓴다
  if (String(kind).indexOf('hero:') === 0) {
    return '<svg ' + o.replace('0 0 16 16', '0 0 24 24') + ' fill="none" stroke="currentColor"'
      + ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
      + (VIZ_HERO_ICONS[kind.slice(5)] || '') + '</svg>';
  }
  if (kind === 'donut') {
    return '<svg ' + o + '><circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="3.2" opacity=".35"/>'
      + '<path d="M8 2.4a5.6 5.6 0 0 1 5.6 5.6" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>';
  }
  if (kind === 'bars') {
    return '<svg ' + o + '><rect x="2" y="7" width="3" height="7" rx="1" fill="currentColor" opacity=".45"/>'
      + '<rect x="6.5" y="3.5" width="3" height="10.5" rx="1" fill="currentColor"/>'
      + '<rect x="11" y="9" width="3" height="5" rx="1" fill="currentColor" opacity=".45"/></svg>';
  }
  if (kind === 'line') {
    return '<svg ' + o + '><path d="M2 11.5 6 7l3 2.6 5-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
      + '<circle cx="14" cy="3.6" r="1.7" fill="currentColor"/></svg>';
  }
  if (kind === 'table') {
    return '<svg ' + o + '><rect x="2" y="3" width="12" height="10" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/>'
      + '<path d="M2 6.6h12M6.3 6.6V13" stroke="currentColor" stroke-width="1.5"/></svg>';
  }
  if (kind === 'cloud') {
    return '<svg ' + o + '><path d="M4.4 12.5a2.9 2.9 0 0 1-.3-5.8 3.6 3.6 0 0 1 6.9-1.1 2.9 2.9 0 0 1 .5 5.7z"'
      + ' fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  }
  if (kind === 'rank') {
    return '<svg ' + o + '><path d="M2.5 13.5V9h3v4.5M6.8 13.5V3.2h2.4v10.3M10.6 13.5V6.4h2.9v7.1"'
      + ' fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  }
  if (kind === 'peer') {
    return '<svg ' + o + '><rect x="2" y="3" width="11" height="3" rx="1.5" fill="currentColor"/>'
      + '<rect x="2" y="7.5" width="7.5" height="3" rx="1.5" fill="currentColor" opacity=".45"/>'
      + '<rect x="2" y="12" width="4.5" height="3" rx="1.5" fill="currentColor" opacity=".45"/></svg>';
  }
  return '<svg ' + o + '><circle cx="4.6" cy="4.6" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/>'
    + '<circle cx="11.4" cy="11.4" r="2.4" fill="none" stroke="currentColor" stroke-width="1.6"/>'
    + '<path d="M13 3 3 13" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
}

/* ── 트리 공용 부품 ─────────────────────────────────────────────────────
   같은 가지치기를 두 곳이 쓴다 — '시몬스 최근 실적 추이'(실적 8칸)와
   '슬립테크 산업 동향'(3칸). 모양·동작·기억 방식을 한 벌로 두어 한쪽만
   고쳐져 어긋나는 일을 막는다. ns 는 두 트리를 가르는 이름표다(sf · st).
   defs: [{ g, label, hint, items:[{id,label,sub,icon,render}] }] */
function treeNavHtml(ns, defs, st, hintText) {
  const roots = defs.map((r) => {
    const on = st.open === r.g;
    return '<button type="button" class="sf-tr__root' + (on ? ' is-open' : '')
      + '" data-tree-root="' + escapeHtml(r.g) + '" aria-expanded="' + on + '">'
      + '<span class="sf-tr__rl">' + escapeHtml(r.label) + '</span>'
      + '<span class="sf-tr__rh">' + escapeHtml(r.hint) + '</span>'
      + '<span class="sf-tr__cv" aria-hidden="true">' + (on ? '\u2212' : '+') + '</span></button>';
  }).join('');
  const open = defs.filter((r) => r.g === st.open)[0];
  const branch = open
    ? '<div class="sf-tr__branch">' + open.items.map((it) => {
      const on = st.pick === it.id;
      return '<button type="button" class="sf-tr__item' + (on ? ' is-on' : '')
        + '" data-tree-item="' + escapeHtml(it.id) + '" aria-pressed="' + on + '">'
        + (it.img ? '<span class="sf-tr__img" aria-hidden="true" style="background-image:url(\''
          + escapeHtml(it.img) + '\')"></span>' : '')
        + sfTreeIcon(it.icon)
        + '<span class="sf-tr__b"><span class="sf-tr__l">' + escapeHtml(it.label) + '</span>'
        + (it.sub ? '<span class="sf-tr__s">' + escapeHtml(it.sub) + '</span>' : '')
        + '</span></button>';
    }).join('') + '</div>'
    : '';
  const hint = (!open && !st.pick)
    ? '<div class="sf-tr__hint">' + escapeHtml(hintText) + '</div>' : '';
  return '<div class="sf-tr__roots">' + roots + '</div>' + branch + hint;
}

/** 고른 항목 하나만 그린다. 고른 것이 없으면 안내만. */
function treeOneHtml(defs, st, emptyText) {
  const all = defs.reduce((a, r) => a.concat(r.items), []);
  const it = all.filter((x) => x.id === st.pick)[0];
  if (!it) return '<div class="sf-one__empty">' + escapeHtml(emptyText) + '</div>';
  return it.render();
}

function treeBlockHtml(ns, defs, st, hintText, emptyText, aria) {
  return '<div class="sf-tree" data-tree="' + escapeHtml(ns) + '">'
    + '<nav class="sf-tr" data-tree-nav aria-label="' + escapeHtml(aria) + '">'
    + treeNavHtml(ns, defs, st, hintText) + '</nav>'
    + '<div class="sf-one" data-tree-one>' + treeOneHtml(defs, st, emptyText) + '</div>'
    + '</div>';
}

/** 트리 배선 — 뿌리는 펼침/접힘, 항목은 내용 교체. 트리 영역만 다시 그린다.
 *  ★ 뿌리를 다시 눌러 접어도 보던 내용은 그대로 둔다 — 화면이 비면 '방금 뭘
 *    보고 있었지'가 끊긴다. 고른 항목은 기억해 두었다가 다시 펼치면 강조된다. */
function wireTree(root, ns, getDefs, st, save, hintText, emptyText) {
  const box = root.querySelector('.sf-tree[data-tree="' + ns + '"]');
  if (!box) return;
  const nav = box.querySelector('[data-tree-nav]');
  const one = box.querySelector('[data-tree-one]');
  if (!nav) return;
  const redraw = (both) => {
    nav.innerHTML = treeNavHtml(ns, getDefs(), st, hintText);
    if (both && one) one.innerHTML = treeOneHtml(getDefs(), st, emptyText);
    save();
  };
  nav.addEventListener('click', (e) => {
    const r = e.target.closest && e.target.closest('[data-tree-root]');
    if (r) {
      const g = r.getAttribute('data-tree-root');
      st.open = (st.open === g) ? null : g;
      redraw(false);
      return;
    }
    const i = e.target.closest && e.target.closest('[data-tree-item]');
    if (i) {
      st.pick = i.getAttribute('data-tree-item');
      redraw(true);
    }
  });
}

const SF_TREE_HINT = '시몬스를 눌러 항목을 확인하세요';
const SF_TREE_EMPTY = '왼쪽에서 보고 싶은 항목을 선택하세요.';

function sfPanelsHtml() {
  if (!_sfData) {
    return '<div class="comp-todo"><span class="comp-todo__badge">준비중</span>'
      + ' 업데이트 버튼을 누르면 표시됩니다</div>';
  }
  if (_sfData.status !== 'ok') {
    return '<div class="comp-todo"><span class="comp-todo__badge">데이터 없음</span> '
      + escapeHtml(_sfData.reason || '로드 실패') + '</div>';
  }
  return treeBlockHtml('sf', sfTreeDefs(), _sfTree, SF_TREE_HINT, SF_TREE_EMPTY, '실적 항목 선택');
}

/* ── 슬립테크 산업 동향 트리 ──────────────────────────────────────────
   예전에는 기술 분류도·시장규모·주요 기업 세 덩어리를 배너 아래에 한꺼번에
   쌓았다(기업 카드만 여섯 장이라 화면이 길었다). 실적 트리와 같은 방식으로
   고른 것 하나만 보여 준다.
   ★ 그리는 함수(smTechMap·smMarketBars·smSleepTech)는 그대로 부른다 —
     내용·숫자·출처 표기가 예전과 같은 이유다.
   ★ 제목·보조 문구는 simmons-market.json 에서 읽는다(코드에 적지 않는다). */
const ST_TREE_KEY = 'stTree';
let _stTree = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(ST_TREE_KEY) || 'null');
    if (t && typeof t === 'object') return { open: t.open || null, pick: t.pick || null };
  } catch (e) { /* 기억 못 해도 화면은 그대로 뜬다 */ }
  return { open: null, pick: null };
})();
function stTreeSave() {
  try { sessionStorage.setItem(ST_TREE_KEY, JSON.stringify(_stTree)); } catch (e) { /* 무시 */ }
}

function stTreeDefs() {
  const d = _smData || {};
  const tm = d.techMap || {}, mk = d.sleepMarket || {}, stc = d.sleepTech || {};
  const pts = (mk.points || []).map((x) => x.year).sort();
  const items = [];
  if (tm.title || (tm.branches || []).length) {
    items.push({ id: 'techmap', label: tm.title || '슬립테크 기술 분야',
      sub: (tm.branches || []).length + '개 분야', icon: 'peer',
      render: () => smTechMap(d) });
  }
  if ((mk.points || []).length >= 2) {
    items.push({ id: 'market', label: mk.title || '시장 규모 추이',
      sub: pts[0] + ' → ' + pts[pts.length - 1], icon: 'bars',
      render: () => smMarketBars(d) });
  }
  if ((stc.companies || []).length) {
    items.push({ id: 'players', label: stc.title || '주요 기업',
      sub: stc.companies.length + '개 기업', icon: 'donut',
      render: () => smSleepTech(d) });
  }
  if (!items.length) return [];
  return [{ g: 'sleeptech', label: '슬립테크', hint: '기술 분야 · 시장 규모 · 주요 기업',
    items: items }];
}

const ST_TREE_HINT = '슬립테크를 눌러 항목을 확인하세요';
const ST_TREE_EMPTY = '위에서 보고 싶은 항목을 선택하세요.';

function stTreeHtml() {
  const defs = stTreeDefs();
  if (!defs.length) return '';
  return treeBlockHtml('st', defs, _stTree, ST_TREE_HINT, ST_TREE_EMPTY, '슬립테크 항목 선택');
}

/* ── 동종업계 비교 ────────────────────────────────────────────────────
   시몬스 옆에 같은 항목을 나란히 두고 견준다. 값은 모두 DART 에서 온 감사받은
   수치다(상장사는 정기보고서 별도 기준, 비상장사는 감사보고서 개별 기준).
   ★ 시몬스만 네이비로 세우고 나머지는 스카이블루로 둔다 — 이 카드의 주인공이
     누구인지 색으로 바로 보이게. */
const SF_ME = '시몬스';

/** 시몬스 + 비교 대상을 한 줄씩. 값이 없는 회사는 빼고, 큰 순으로 세운다. */
function sfPeerRows(pickFn) {
  const out = [];
  const mine = pickFn(_sfData.accounts || {});
  if (mine != null) {
    out.push({ name: SF_ME, v: mine, year: (_sfData.current || {}).year, me: true });
  }
  (_sfData.peers || []).forEach((p) => {
    if (!p || p.error || !p.accounts) return;
    const v = pickFn(p.accounts);
    if (v == null) return;
    out.push({ name: p.name, v: v, year: p.fiscalYear, basis: p.basis, me: false });
  });
  return out.sort((a, z) => z.v - a.v);
}

/** 가로 막대로 견주기. fmt 는 숫자를 글자로 바꾸는 함수. */
function sfPeerBars(title, unitLabel, pickFn, fmt) {
  const rows = sfPeerRows(pickFn);
  if (rows.length < 2) {
    return sfPanel(title, unitLabel, '<div class="exh-note">비교할 회사 자료가 없습니다.</div>');
  }
  const max = Math.max.apply(null, rows.map((r) => Math.abs(r.v))) || 1;
  const years = [...new Set(rows.map((r) => r.year))].sort();
  const body = rows.map((r) => {
    const w = Math.max(1, Math.abs(r.v) / max * 100);
    return '<div class="sf-pr__g' + (r.me ? ' is-me' : '') + '">'
      + '<div class="sf-pr__k">' + escapeHtml(r.name) + '</div>'
      + '<div class="sf-pr__bar"><i style="width:' + w.toFixed(1) + '%;background:'
      + (r.me ? SF_CUR : SF_PRE) + '"><span class="sf-bar__tip">'
      + escapeHtml(r.name + ' ' + r.year + '년 ' + fmt(r.v)) + '</span></i></div>'
      + '<b class="sf-pr__v">' + escapeHtml(fmt(r.v)) + '</b></div>';
  }).join('');
  /* 회사마다 결산 연도가 다를 수 있어 그대로 밝힌다 */
  const note = '<div class="sf-pr__foot">기준 ' + years.join('·') + '년 · '
    + '상장사는 정기보고서 <b>별도</b>, 비상장사는 감사보고서 <b>개별</b> 기준</div>';
  /* 출처 — 회사마다 어느 공시에서 왔는지. 접수번호가 있으면 DART 원문으로 바로 잇는다 */
  const dart = (no, label) => no
    ? '<a href="https://dart.fss.or.kr/dsaf001/main.do?rcpNo=' + encodeURIComponent(no)
      + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label) + ' ↗</a>'
    : escapeHtml(label);
  const srcs = [dart(_sfData.rceptNo, SF_ME + ' 감사보고서')].concat((_sfData.peers || [])
    .filter((p) => p && !p.error && p.accounts)
    .map((p) => dart(p.rceptNo, p.name + ' ' + (p.via || '공시'))));
  const src = '<div class="fri-src"><b>출처</b> 금융감독원 전자공시(DART) · ' + srcs.join(' · ') + '</div>';
  return sfPanel(title, unitLabel, '<div class="sf-pr">' + body + '</div>' + note + src);
}

/** 자산 구성 도넛의 조각.
 *  ★ 감사보고서의 자산 세부(assetBreakdown)가 있으면 큰 항목은 그대로 두고
 *    투자·무형·기타비유동처럼 작은 것들을 '기타자산' 하나로 묶어 따로 보여 준다.
 *    예전에는 유동/비유동 2조각이라 209억짜리 기타비유동자산이 비유동 덩어리
 *    안에 묻혀 보이지 않았다.
 *  ★ 세부가 없으면(수집기가 못 찾았거나 옛 JSON) 예전 그대로 유동/비유동 2조각으로
 *    되돌아간다 — 화면이 비지 않게. */
function sfAssetParts() {
  const b = (_sfData && _sfData.assetBreakdown) || null;
  const g = (k) => (b && b[k] && b[k].current != null) ? b[k].current : null;
  const quick = g('quickAssets'), inv = g('inventories'), tan = g('tangibleAssets');
  const etc = ['investmentAssets', 'intangibleAssets', 'otherNonCurrentAssets']
    .map(g).filter((v) => v != null).reduce((a, v) => a + v, 0);
  if (quick == null || inv == null || tan == null) {
    return [
      { name: '유동자산', v: sfV('currentAssets', 'current'), color: SF_TONE[0] },
      { name: '비유동자산', v: sfV('nonCurrentAssets', 'current'), color: SF_TONE[2] },
    ];
  }
  /* 큰 조각부터 진한 색을 준다 — 도넛에서 크기와 농도가 같은 방향을 보게 */
  return [
    { name: '유형자산', v: tan },
    { name: '당좌자산', v: quick },
    { name: '재고자산', v: inv },
    { name: '기타자산', v: etc || null },
  ].filter((p) => p.v != null && p.v > 0)
    .sort((a, z) => z.v - a.v)
    .map((p, i) => Object.assign({ color: SF_TONE[Math.min(i, SF_TONE.length - 1)] }, p));
}

/** 카드 머리의 출처 배지 — 예전 '기사 기준 수기 입력'과 달리 감사받은 수치다. */
function sfBadge() {
  if (!_sfData || _sfData.status !== 'ok') return '';
  const tip = (_sfData.sourceNote || '') + ' 출처: ' + (_sfData.source || 'DART')
    + (_sfData.reportName ? ' · ' + _sfData.reportName : '');
  const link = safeUrl(_sfData.sourceUrl);
  return '<div class="sm-badge">'
    + escapeHtml((_sfData.current || {}).label || '') + ' ('
    + escapeHtml(String((_sfData.current || {}).year || '')) + '년 12월 결산) · '
    + (link
      ? '<a class="src-link" href="' + escapeHtml(link) + '" target="_blank"'
        + ' rel="noopener noreferrer">' + escapeHtml(_sfData.source || 'DART') + '</a>'
      : escapeHtml(_sfData.source || 'DART'))
    + ' · 최종 업데이트 ' + escapeHtml((_sfData.lastUpdated || '—').slice(0, 10))
    + '<span class="sm-info" tabindex="0" role="note" aria-label="' + escapeHtml(tip)
    + '" title="' + escapeHtml(tip) + '">ⓘ<span class="sm-info__bub">'
    + escapeHtml(tip) + '</span></span></div>';
}


/* ══ 국외 섹션 — 해외 수면·슬립테크 시장 + 주요 기업 ═══════════════════════
   (public/data/global-sleeptech.json · 국내 simmons-market.json 과 같은 방식)
   ★ 값을 코드에 적지 않는다. JSON 한 곳만 고치면 문장·배수·그래프가 모두 따라온다.
   ★★ 두 시장 시리즈를 한 선으로 잇지 않는다 — 조사기관도(GMI vs Graphical Research)
     지역 범위도(글로벌 vs 북미) 다르다. 축만 함께 쓰고 선·색·문장은 시리즈마다 따로
     만들며, 범례에 조사기관과 범위를 그대로 적는다.
   ★★ 실측과 전망을 눈으로 가른다 — 실측은 꽉 찬 점, 전망은 속 빈 점, 그 사이는 점선.
     점선은 '해마다 이렇게 지나간다'가 아니라 '조사기관이 낸 두 값을 이었다'는 뜻이다. */
const GS_DATA_URL = 'public/data/global-sleeptech.json';
let _gsData = null;      // {status:'ok'|'error', ...} — 로드 결과

/** 데이터 로드. 실패해도 다른 카드에 영향을 주지 않는다(국내 로더와 같은 모양). */
async function fetchGlobalSleepTech() {
  try {
    const res = await fetch(GS_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + GS_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    /* ★ 예전에는 sleepMarket(2계열 라인차트)을 필수로 봤다. 그 블록을 걷어내면서
       파일에서 키가 사라져 로드가 통째로 실패했다 — 화면에서 해외 슬립테크
       블록이 전부 사라진 원인이었다. 지금 화면이 실제로 쓰는 키로 검사한다. */
    if (!d || !d.sleepTech || !(d.deviceMarket || d.sleepLoss)) {
      throw new Error('형식이 올바르지 않습니다');
    }
    _gsData = Object.assign({ status: 'ok' }, d);
  } catch (e) {
    _gsData = { status: 'error', reason: (e && e.message) || String(e) };
    console.warn('[global-sleeptech] 로드 실패:', e);
  }
  renderCompetitor();
}

/** 한글 음절의 받침 유무. 한글이 아니면 null(판단하지 않는다). */
function gsJong(ch) {
  const c = String(ch || '').charCodeAt(0);
  if (!(c >= 0xAC00 && c <= 0xD7A3)) return null;
  return ((c - 0xAC00) % 28) !== 0;
}

/** 받침에 맞는 조사를 고른다 — '시장은/952억 달러로'처럼 문장이 자연스럽게 붙도록.
    ★ 조사를 하드코딩하지 않는 이유: JSON 의 이름·단위가 바뀌어도 문장이 깨지지 않게. */
function gsJosa(word, withJong, without) {
  const s = String(word == null ? '' : word);
  return (s && gsJong(s.charAt(s.length - 1)) === true) ? withJong : without;
}
/** Y축 눈금을 '떨어지는 숫자'로 만들기 위한 상한. max 를 덮으면서, 눈금 간격이
 *  1·2·2.5·5·10 ×10ⁿ 중 하나가 되는 가장 작은 상한을 고른다.
 *  ★ max*1.18 을 그대로 쓰면 1,589 같은 상한이 나와 눈금이 533·1,067 로 읽힌다.
 *    축은 데이터가 바뀌어도 계속 깔끔해야 하므로 코드가 계산하게 둔다. */
function gsNiceTop(max, ticks) {
  const seg = Math.max(1, (ticks || 4) - 1);
  const raw = (max || 1) / seg;                       // 눈금 하나가 담을 최소 크기
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const mult = [1, 2, 2.5, 5, 10].find((k) => k * mag >= raw - 1e-9) || 10;
  return mult * mag * seg;
}

/** [왼쪽] 글로벌 슬립테크 기기 시장 규모 — 세로 막대 3개(실적 2 + 전망 1).
 *  ★ 전망 막대는 실적과 눈에 띄게 구분한다(가장 진한 색 + X축 아래 '전망' 꼬리표).
 *    같은 색 농도만 다르면 실적과 전망이 같은 무게로 읽힌다.
 *  ★★ 금액 라벨은 막대 위에 둔다 — 249 와 1,347 은 열 배 넘게 벌어져서, 짧은
 *    막대는 안쪽에 글자를 넣을 자리가 없다.
 *  ★★★ 세로 막대는 국내 시장규모 그래프(smMarketBars)와 같은 치수·폰트를 쓴다.
 *    같은 2단 칸에 들어가는 그래프끼리 크기가 달라 보이지 않게. */
function gsDeviceMarket(m) {
  const pts = (m && Array.isArray(m.points)) ? m.points.filter((p) => p.usdEok > 0) : [];
  if (pts.length < 2) return '';
  const sorted = pts.slice().sort((a, b) => a.year - b.year);
  const n = sorted.length;
  const max = Math.max.apply(null, sorted.map((p) => p.usdEok));
  const hi = gsNiceTop(max, VIZ_Y_TICKS);

  /* padT 는 막대 위 두 줄(금액 + 원화)이 들어갈 만큼, padB 는 X축 두 줄
     (연도 + '전망' 꼬리표)이 들어갈 만큼 잡는다. */
  const W = VIZ_W, H = 260, padL = 44, padR = 14, padT = 48, padB = 42;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const base = padT + plotH;
  const slot = plotW / n;
  const bw = Math.min(76, slot * 0.52);
  const X = (i) => padL + slot * i + (slot - bw) / 2;
  const Y = (v) => padT + (1 - v / (hi || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = hi * t, y = Y(val);
    return '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (padL + plotW)
      + '" y2="' + y.toFixed(1) + '" stroke="var(--grid)" stroke-width="1"/>'
      + '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1)
      + '" text-anchor="end" font-size="' + VIZ_FS_AXIS + '" fill="var(--muted)">'
      + Math.round(val).toLocaleString('ko-KR') + '</text>';
  }).join('');

  const bars = sorted.map((p, i) => {
    const x = X(i), y = Y(p.usdEok), h = Math.max(0, base - y);
    const cx = x + bw / 2;
    const fc = p.kind === 'forecast';
    const krw = gmmKrw(p.usdEok / 10);
    /* 전망만 꽉 찬 색, 실적은 이른 해부터 옅게 — 최신 실적이 전망 바로 앞에서
       가장 진하게 읽히도록 한다. */
    const op = fc ? '1' : (0.45 + i * 0.2).toFixed(2);
    return '<g>'
      + '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1)
      + '" height="' + h.toFixed(1) + '" rx="3" fill="var(--blue)" opacity="' + op + '"/>'
      /* 금액 — 막대 위. 글자 뒤에 카드색 테두리를 깔아 격자선 위에서도 읽히게 */
      + '<text x="' + cx.toFixed(1) + '" y="' + (y - 19).toFixed(1)
      + '" text-anchor="middle" font-size="11.5" font-weight="800" paint-order="stroke"'
      + ' stroke="var(--card)" stroke-width="3.5" fill="var(--ink)">'
      + escapeHtml(p.label || '') + '</text>'
      + (krw ? '<text x="' + cx.toFixed(1) + '" y="' + (y - 7).toFixed(1)
        + '" text-anchor="middle" font-size="9" font-weight="700" paint-order="stroke"'
        + ' stroke="var(--card)" stroke-width="3" fill="var(--muted)">'
        + escapeHtml(krw) + '</text>' : '')
      /* X축 — 연도, 전망은 그 아래 꼬리표를 하나 더 붙인다 */
      + '<text x="' + cx.toFixed(1) + '" y="' + (base + 16).toFixed(1)
      + '" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--text)">'
      + p.year + '년</text>'
      + (fc
        ? '<rect x="' + (cx - 15).toFixed(1) + '" y="' + (base + 22).toFixed(1)
          + '" width="30" height="13" rx="6.5" fill="var(--blue)" opacity=".14"/>'
          + '<text x="' + cx.toFixed(1) + '" y="' + (base + 31).toFixed(1)
          + '" text-anchor="middle" font-size="8.5" font-weight="800"'
          + ' fill="var(--blue-ink)">전망</text>'
        : '')
      + '</g>';
  }).join('');

  const aria = (m.title || '글로벌 슬립테크 기기 시장 규모') + ' — '
    + sorted.map((p) => p.year + '년 ' + (p.label || '')
      + (p.kind === 'forecast' ? ' 전망' : '')).join(', ');

  const basis = (Array.isArray(m.basis) && m.basis.length)
    ? '<div class="gsd-basis"><div class="gsd-basis__h">'
      + escapeHtml(m.basisTitle || '출처') + '</div>'
      + '<table class="smb-tb"><thead><tr><th>연도</th><th>규모</th><th>출처</th></tr></thead>'
      + '<tbody>' + m.basis.map((b) => '<tr><th scope="row">' + escapeHtml(String(b.year))
        + '년' + (b.note ? ' ' + escapeHtml(b.note) : '') + '</th>'
        + '<td class="smb-tb__v">' + escapeHtml(b.value || '') + '</td>'
        + '<td>' + escapeHtml(b.org || '') + '</td></tr>').join('')
      + '</tbody></table></div>'
    : '';
  return '<div class="sm-card gs-card">'
    + '<div class="sm-h">' + escapeHtml(m.title || '글로벌 슬립테크 기기 시장 규모')
    + ' <span class="sm-h__u">(단위: ' + escapeHtml(m.unit || '억 달러') + ')</span></div>'
    + (m.subtitle ? '<div class="gs-sub">' + escapeHtml(m.subtitle) + '</div>' : '')
    + '<svg class="sm-mktsvg gsd-svg" viewBox="0 0 ' + W + ' ' + H + '"'
    + ' preserveAspectRatio="xMidYMid meet" role="img" aria-label="'
    + escapeHtml(aria) + '">'
    /* Y축이 무엇을 세는지 축 위에 적는다(카드 제목의 단위와 같은 값) */
    + '<text x="4" y="' + (padT - 16) + '" font-size="' + VIZ_FS_AXIS
    + '" fill="var(--muted)">(' + escapeHtml(m.unit || '억 달러') + ')</text>'
    + grid + bars
    + '<line x1="' + padL + '" y1="' + base + '" x2="' + (padL + plotW)
    + '" y2="' + base + '" stroke="var(--axis)" stroke-width="1"/></svg>'
    + (m.summary ? '<div class="smb-note">' + escapeHtml(m.summary) + '</div>' : '')
    + basis
    + stUpdatesHtml(m.updates)
    + (m.foot ? '<div class="sm-foot">※ ' + escapeHtml(m.foot) + '</div>' : '')
    + '</div>';
}

/** [오른쪽] 수면 부족으로 인한 경제 손실 — 세계지도 위 버블.
 *  ★ 나라 위치는 이미 있는 ISO_LONLAT 을 쓴다(좌표를 여기서 새로 적지 않는다).
 *  ★★ 원 크기는 '면적'이 금액에 비례하도록 반지름을 √값으로 잡는다.
 *    반지름을 금액에 그대로 비례시키면 큰 나라가 실제보다 훨씬 커 보인다.
 *  ★★★ 지도·투영은 세계 시간 카드와 같은 것을 재사용한다
 *    (world-map.svg · 등장방형도법 x=(lon+180)/360, y=(90-lat)/180). */
function gsSleepLoss(s) {
  const items = (s && Array.isArray(s.items)) ? s.items.filter((x) => x.usdEok > 0) : [];
  if (!items.length) return '';
  const max = Math.max.apply(null, items.map((x) => x.usdEok));
  const R_MAX = 26, R_MIN = 7;
  const dots = items.map((x) => {
    const ll = ISO_LONLAT[x.iso];
    if (!ll) return '';                       // 좌표가 없으면 지도에 찍지 않는다
    const { left, top } = mapPct(ll[1], ll[0]);
    const r = Math.max(R_MIN, R_MAX * Math.sqrt(x.usdEok / max));
    return '<div class="gsl-mk gsl-mk--' + escapeHtml(x.dir || 'r') + '"'
      + ' style="left:' + left.toFixed(2) + '%;top:' + top.toFixed(2) + '%">'
      + '<span class="gsl-dot" style="width:' + (r * 2).toFixed(1) + 'px;height:'
      + (r * 2).toFixed(1) + 'px;margin:-' + r.toFixed(1) + 'px 0 0 -'
      + r.toFixed(1) + 'px"></span>'
      + '<span class="gsl-lb"><b>' + escapeHtml(x.ko) + '</b>'
      + '<i>' + escapeHtml(x.label || '') + '</i>'
      + (x.gdpPct != null ? '<u>GDP ' + x.gdpPct + '%</u>' : '') + '</span>'
      + '</div>';
  }).join('');
  /* 지도에서 겹쳐 읽기 어려운 값은 아래 표가 그대로 받아 준다 */
  /* 나라마다 출처·연도가 다를 수 있다(sleep_loss.py 가 새 연구로 나라별 교체) — 표에 그대로 밝힌다 */
  const hasSrc = items.some((x) => x.src);
  const rows = items.map((x) => {
    const u = safeUrl(x.url);
    const s = (x.src || '') + (x.year ? ' ' + x.year : '');
    return '<tr><th scope="row">' + escapeHtml(x.ko) + '</th>'
      + '<td class="gsl-t__v">' + escapeHtml(x.label || '') + '</td>'
      + '<td class="gsl-t__p">' + (x.gdpPct != null ? x.gdpPct + '%' : '—') + '</td>'
      + (hasSrc ? '<td class="gsl-t__s">' + (u ? '<a class="src-link" href="' + escapeHtml(u)
        + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(s) + '</a>' : escapeHtml(s)) + '</td>' : '')
      + '</tr>';
  }).join('');
  return '<div class="sm-card gs-card">'
    + '<div class="sm-h">' + escapeHtml(s.title || '수면 부족으로 인한 경제 손실')
    + ' <span class="sm-h__u">(단위: ' + escapeHtml(s.unit || '억 달러') + ')</span></div>'
    + (s.subtitle ? '<div class="gs-sub">' + escapeHtml(s.subtitle) + '</div>' : '')
    + '<div class="gsl-map"><img class="gsl-map__img" src="world-map.svg" alt=""'
    + ' aria-hidden="true"><div class="gsl-marks">' + dots + '</div></div>'
    + '<table class="gsl-t"><thead><tr><th>국가</th><th>손실 규모</th>'
    + '<th>GDP 대비</th>' + (hasSrc ? '<th>출처·연도</th>' : '') + '</tr></thead><tbody>' + rows + '</tbody></table>'
    + (s.legendNote ? '<div class="sm-foot">' + escapeHtml(s.legendNote) + '</div>' : '')
    + (s.source ? '<div class="sm-foot">' + escapeHtml(s.source) + '</div>' : '')
    + '</div>';
}

/** 국외 섹션에 덧붙는 두 블록(시장 규모 추이 + 주요 기업 카드).
    ★ 로드 전이거나 실패했으면 빈 문자열을 돌려, 기존 PPI 카드만 그대로 나오게 한다. */
/* ── 글로벌 슬립테크 산업 동향 트리 ─────────────────────────────────
   예전에는 기기 시장 규모·수면 부족 경제 손실을 좌우 반반으로 두고 그 아래
   기업 카드 여섯 장을 붙였다. 국내 탭·시장 규모 카드와 같은 방식으로 고른
   것 하나만 넓게 보여 준다(지도와 막대가 반 폭에서 눌려 있었다).
   ★ 그리는 함수(gsDeviceMarket·gsSleepLoss·stCardsHtml)는 그대로 부른다 —
     내용·숫자·출처 표기가 예전과 같은 이유다.
   ★ 라벨·보조 문구는 global-sleeptech.json 에서 읽는다(코드에 적지 않는다). */
const GS_TREE_KEY = 'gsTree';
let _gsTree = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(GS_TREE_KEY) || 'null');
    if (t && typeof t === 'object') return { open: t.open || null, pick: t.pick || null };
  } catch (e) { /* 기억 못 해도 화면은 그대로 뜬다 */ }
  return { open: null, pick: null };
})();
function gsTreeSave() {
  try { sessionStorage.setItem(GS_TREE_KEY, JSON.stringify(_gsTree)); } catch (e) { /* 무시 */ }
}

function gsTreeDefs() {
  if (!_gsData || _gsData.status !== 'ok') return [];
  const dm = _gsData.deviceMarket || {}, sl = _gsData.sleepLoss || {}, st = _gsData.sleepTech || {};
  const items = [];
  const yrs = (dm.points || []).filter((x) => x.usdEok > 0).map((x) => x.year).sort();
  if (yrs.length >= 2) {
    items.push({ id: 'device', label: dm.title || '슬립테크 기기 시장 규모',
      sub: yrs[0] + ' \u2192 ' + yrs[yrs.length - 1]
        + (dm.cagrPct != null ? ' · 연 ' + dm.cagrPct + '%' : ''),
      icon: 'bars', render: () => gsDeviceMarket(dm) });
  }
  const li = (sl.items || []).filter((x) => x.usdEok > 0);
  if (li.length) {
    items.push({ id: 'loss', label: sl.title || '수면 부족으로 인한 경제 손실',
      sub: li.length + '개국', icon: 'peer', render: () => gsSleepLoss(sl) });
  }
  if ((st.companies || []).length) {
    items.push({ id: 'players', label: st.title || '해외 슬립테크 주요 기업',
      sub: st.companies.length + '개 기업', icon: 'donut',
      render: () => stCardsHtml(st) });
  }
  if (!items.length) return [];
  return [{ g: 'gsleep', label: '글로벌 슬립테크', hint: '기기 시장 · 경제 손실 · 주요 기업',
    items: items }];
}

const GS_TREE_HINT = '글로벌 슬립테크를 눌러 항목을 확인하세요';
const GS_TREE_EMPTY = '위에서 보고 싶은 항목을 선택하세요.';

function gsBlocksHtml() {
  const defs = gsTreeDefs();
  if (!defs.length) return '';
  return '<div class="sm-wrap gs-wrap">'
    + treeBlockHtml('gs', defs, _gsTree, GS_TREE_HINT, GS_TREE_EMPTY, '글로벌 슬립테크 항목 선택')
    + '</div>';
}

/** 국외 섹션 — 글로벌 매트리스 시장 규모 블록 하나. 그 외에는 만들지 않는다.
    캐시(global-mattress-market.json)를 못 읽으면 null 을 돌려
    호출부가 기존 SEC 분기 실적 카드를 그대로 쓰게 한다. */
function gtGlobalHtml() {
  // 시장 규모 캐시가 없으면 예전처럼 null 을 돌려 SEC 분기 실적 카드로 되돌아간다.
  if (!_gmm) return null;
  return '<div class="gc-block"><div class="gc-h">글로벌 매트리스 시장 규모</div>'
    + gmmBlock() + '</div>'
    + gsBlocksHtml();   // 해외 슬립테크 시장 규모 + 주요 기업(없으면 빈 문자열)
}

/* 국외 섹션 소제목 — 블록이 늘어난 만큼만 문구를 늘린다.
   ★ 해외 슬립테크 데이터가 없으면(로드 실패·구버전) 예전 문구를 그대로 돌려준다. */
const GT_SUB_GMM = '글로벌 매트리스 시장 규모';

function gtSubTitle() {
  return (_gsData && _gsData.status === 'ok')
    ? GT_SUB_GMM + ' · 해외 슬립테크 시장' : GT_SUB_GMM;
}

/* ── 원화 병기 공용 헬퍼 (순수 추가) ─────────────────────────────────────
   ★ 저장된 값은 원래 통화로 유지하고, 표시할 때만 환율을 곱한다.
   ★ 환율을 못 읽으면 null 을 돌려 호출부가 외화만 표시하게 한다. */

/** 축·툴팁용 원화 축약: 3.2조 / 7,974억 / 5,200만 / 1,200원 */
function fmtKrwAxis(v) {
  if (v == null || !isFinite(v)) return null;
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  // 축약 규칙: 조는 소수 한 자리, 억·만은 정수(3.2조 / 7,974억 / 5,200만)
  const n1 = (x) => x.toLocaleString('ko-KR', { maximumFractionDigits: 1 });
  const n0 = (x) => Math.round(x).toLocaleString('ko-KR');
  if (a >= 1e12) return sign + n1(a / 1e12) + '조';
  if (a >= 1e8) return sign + n0(a / 1e8) + '억';
  if (a >= 1e4) return sign + n0(a / 1e4) + '만';
  return sign + n0(a) + '원';
}

/** 단위 문자열 → KRW 환산 배율. 원화·미지원 통화면 null.
    KOIMA 일일가격처럼 품목마다 단위가 다른 경우에 쓴다($/ton, ￠/lb, CNY/tonne …). */
function krwFactor(unit) {
  const u = String(unit || "").trim();
  const r = krwRate("USD");
  if (r == null) return null;
  if (u.charAt(0) === "$") return r;              // $/ton, $/tonne, $/mmbtu
  if (u.charAt(0) === "￠") return r / 100;      // ￠/lb — 미국 센트
  return null;                                    // CNY·원·천원 단위는 환산하지 않는다
}

/** 통화 → KRW 환율. 기존 환율 데이터만 참조하고 새로 수집하지 않는다. */
function krwRate(cur) {
  const c = String(cur || 'USD').toUpperCase();
  if (c === 'KRW') return 1;
  if (c === 'USD' && _matUsdKrw != null) return _matUsdKrw;
  try {
    const s = _fx && _fx.series;
    const arr = s && s[c];
    if (Array.isArray(arr)) {
      for (let i = arr.length - 1; i >= 0; i -= 1) if (arr[i] != null) return arr[i];
    }
  } catch (e) { /* 표기용이라 실패해도 무시 */ }
  return null;
}

/** 환율 기준일(해당 통화의 마지막 관측일). 없으면 null */
function krwAsOf(cur) {
  const c = String(cur || 'USD').toUpperCase();
  try {
    const s = _fx && _fx.series;
    if (!s || !Array.isArray(s.dates) || !Array.isArray(s[c])) return null;
    for (let i = s[c].length - 1; i >= 0; i -= 1) if (s[c][i] != null) return s.dates[i] || null;
  } catch (e) { /* 무시 */ }
  return null;
}

/** 차트 근처에 한 번만 붙이는 "적용 환율" 문구. 환율 없으면 '' */
function krwNote(cur) {
  const c = String(cur || 'USD').toUpperCase();
  const r = krwRate(c);
  if (r == null) return '';
  const d = krwAsOf(c);
  return '<div class="viz-fxnote">적용 환율 1 ' + escapeHtml(c) + ' = '
    + Math.round(r).toLocaleString('ko-KR') + '원'
    + (d ? ' <span class="viz-fxnote__d">(' + escapeHtml(d) + ' 기준)</span>' : '') + '</div>';
}

/** 원화 환산 짧은 표기 — 만원 한 자리(예: 13.8만원).
 *  fmtKrwShort 는 만원을 정수로 반올림해 13.8 이 14 로 뭉개진다.
 *  배럴·톤당 단가처럼 만원 자리에서 소수가 의미 있는 곳은 이 쪽을 쓴다. */
function krwMan(v) {
  if (v == null || !isFinite(v)) return null;
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  const n1 = (x) => x.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (a >= 1e8) return sign + n1(a / 1e8) + '억원';
  if (a >= 1e4) return sign + n1(a / 1e4) + '만원';
  return sign + Math.round(a).toLocaleString('ko-KR') + '원';
}

/** 달러 금액의 원화 환산 조각. 환율이 없으면 '' (지어내지 않는다). */
function krwOf(usd, unit) {
  const r = krwRate('USD');
  if (r == null || usd == null || !isFinite(usd)) return '';
  const t = krwMan(usd * r);
  return t ? ('≈ ' + t + (unit ? '/' + unit : '')) : '';
}

/** Y축 눈금 아래에 붙일 원화 둘째 줄. 환율 없으면 '' */
function vizKrwTick(x, y, val, rate) {
  if (rate == null || val == null || val === 0) return '';
  const t = fmtKrwAxis(val * rate);
  if (!t) return '';
  return '<text x="' + x + '" y="' + (y + 9.5).toFixed(1) + '" text-anchor="end" font-size="7"'
    + ' fill="var(--muted)" opacity=".78">' + escapeHtml(t) + '</text>';
}

/** wrap 의 차트 상태(툴팁 데이터·기하). 없으면 null */
function gtState(wrap) {
  const k = wrap && wrap.getAttribute('data-gt-chart');
  const st = k ? _gtCharts[k] : null;
  return (st && st.tip && st.tip.length && st.geom) ? st : null;
}

/** 포인터 x좌표 → 인덱스. 차트 밖이면 null */
function gtHitIndex(wrap, svg, clientX) {
  const st = gtState(wrap);
  if (!st) return null;
  const r = svg.getBoundingClientRect();
  if (!r.width) return null;
  const vb = ((clientX - r.left) / r.width) * VIZ_W;      // viewBox 좌표로 환산
  const g = st.geom;
  if (g.n < 2) return 0;
  const i = Math.round(((vb - g.padL) / g.plotW) * (g.n - 1));
  return Math.max(0, Math.min(g.n - 1, i));
}

/** 툴팁·activeDot 표시. i=null 이면 감춘다. 미국·이탈리아 차트가 같은 경로를 쓴다. */
function gtShowTip(wrap, i) {
  const tip = wrap.querySelector('.gt-tip');
  const hov = wrap.querySelector('.gt-hov');
  const st = gtState(wrap);
  if (!tip || !hov) return;
  if (!st || i == null || !st.tip[i]) {
    tip.hidden = true; hov.classList.remove('is-on');
    wrap.querySelectorAll('.gt-adot').forEach((c) => { c.setAttribute('cx', '-99'); });
    return;
  }
  const g = st.geom;
  const x = g.padL + (g.n === 1 ? g.plotW / 2 : (i / (g.n - 1)) * g.plotW);
  const line = hov.querySelector('.gt-hov__l');
  if (line) { line.setAttribute('x1', x.toFixed(1)); line.setAttribute('x2', x.toFixed(1)); }
  const rows = st.tip[i].rows;
  wrap.querySelectorAll('.gt-adot').forEach((c) => {
    const r = rows[Number(c.getAttribute('data-si'))];
    if (r) { c.setAttribute('cx', x.toFixed(1)); c.setAttribute('cy', r.y.toFixed(1)); }
    else { c.setAttribute('cx', '-99'); }
  });
  hov.classList.add('is-on');
  const body = rows.filter(Boolean).map((r) => '<div class="gt-tip__r">'
    + '<i style="background:' + r.color + (r.seg ? ';border-radius:0' : '') + '"></i>'
    + '<span class="gt-tip__n">' + escapeHtml(r.name) + '</span>'
    + '<span class="gt-tip__v">' + r.val + '</span></div>').join('');
  tip.innerHTML = '<div class="gt-tip__q">' + escapeHtml(st.tip[i].q) + '</div>' + body;
  tip.hidden = false;
  const pct = Math.max(0, Math.min(100, (x / VIZ_W) * 100));
  tip.style.left = pct.toFixed(2) + '%';
  // 오른쪽 끝에서는 툴팁을 왼쪽으로 붙여 화면을 넘지 않게 한다
  tip.style.transform = (pct > 72) ? 'translateX(-100%)' : (pct < 28 ? 'none' : 'translateX(-50%)');
}

/** 차트 툴팁 배선(위임 1회 등록). 티어 필터가 없어져 클릭 핸들러는 두지 않는다. */
function wireGtControls() {
  const el = document.getElementById('compRoot');
  if (!el || el.dataset.gtWired === '1') return;
  el.dataset.gtWired = '1';

  // hover(데스크톱) + pointerdown(모바일 탭) 모두 같은 경로로 처리한다.
  const move = (ev) => {
    const svg = ev.target.closest && ev.target.closest('.gt-chart');
    if (!svg) return;
    const wrap = svg.closest('.gt-chartwrap');
    if (wrap) gtShowTip(wrap, gtHitIndex(wrap, svg, ev.clientX));
  };
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerdown', move);
  el.addEventListener('pointerleave', () => {
    el.querySelectorAll('.gt-chartwrap').forEach((w) => gtShowTip(w, null));
  }, true);
  el.addEventListener('pointerout', (ev) => {
    const wrap = ev.target.closest && ev.target.closest('.gt-chartwrap');
    if (wrap && !wrap.contains(ev.relatedTarget)) gtShowTip(wrap, null);
  });
}

/** 경쟁사 분석 전체 렌더 (국내 + 국외) */
/* ══ 국내/국외 보기 전환 ═══════════════════════════════════════════════
   경쟁사 분기 실적의 두 배너가 탭이 되고, 아래 '신제품·브랜드 동향' 섹션의
   국내/국외 소그룹도 같은 상태를 따른다.
   ★ 다시 그릴 때마다 상태를 잃지 않게, 보기 상태는 DOM 이 아니라 이 변수가 갖는다.
   ★★ 숨김은 [hidden] 대신 .is-off 로 한다 — 숨길 대상이 CSS 에서 display 를
     지정받고 있으면 hidden 속성이 그 display 에 밀려 그대로 보인다. */
/* ★ 초기값은 null = 아직 아무 쪽도 고르지 않은 상태. 업데이트 직후 국내가
   저절로 열리면 '내가 고른 것'과 '기본값'을 구분할 수 없다 — 눌러서 고르게 한다. */
let _sideView = null;           // 분기 실적 섹션: null(미선택) · 'kr' · 'gl'
/* ★ 신제품·브랜드 섹션은 자기 상태를 따로 갖는다. 두 섹션을 한 변수로 묶었더니
   위에서 국외를 보면 아래도 강제로 국외가 되어, 아래 섹션에서 국내를 볼 수 없었다.
   두 섹션은 다루는 내용이 달라 서로를 끌고 다니지 않아야 한다. */
let _brandSide = 'kr';          // 신제품·브랜드 섹션: 'kr'(기본) · 'gl'

/** 현재 보기 상태를 화면에 반영한다. 경쟁사 섹션과 브랜드 섹션 양쪽을 함께 본다. */
function applySideView() {
  const on = _sideView;            // null 이면 어느 쪽도 고르지 않은 상태
  /* ★ 분기 실적 섹션만 본다. 셀렉터를 문서 전체로 넓히면 아래 신제품·브랜드
     섹션까지 함께 끌려가 두 섹션이 같은 쪽만 보게 된다. */
  const root = document.getElementById('compRoot');
  if (!root) return;
  root.querySelectorAll('.comp-tab').forEach((b, i) => {
    const sel = on != null && b.getAttribute('data-side') === on;
    b.setAttribute('aria-selected', sel ? 'true' : 'false');
    /* 미선택이면 첫 버튼만 탭 순서에 남긴다 — 키보드로 들어올 자리가 있어야 한다 */
    b.setAttribute('tabindex', (on == null ? (i === 0) : sel) ? '0' : '-1');
  });
  root.querySelectorAll('.comp-panel').forEach((el) => {
    el.classList.toggle('is-off', on == null || el.getAttribute('data-side') !== on);
  });
  // 미선택 안내는 아무 쪽도 안 골랐을 때만 보인다
  const ask = root.querySelector('.comp-ask');
  if (ask) ask.classList.toggle('is-off', on != null);
}

/** 신제품·브랜드 섹션의 국내/국외 적용. 분기 실적과 완전히 별개다. */
function applyBrandSide() {
  const on = _brandSide === 'gl' ? 'gl' : 'kr';
  const root = document.getElementById('domesticList');
  if (!root) return;
  root.querySelectorAll('.side-tab').forEach((b) => {
    const sel = b.getAttribute('data-side') === on;
    b.setAttribute('aria-selected', sel ? 'true' : 'false');
    b.setAttribute('tabindex', sel ? '0' : '-1');
  });
  root.querySelectorAll('.brand-side').forEach((el) => {
    el.classList.toggle('is-off', el.getAttribute('data-side') !== on);
  });
}

/** 탭 클릭·키보드 조작. innerHTML 을 다시 쓸 때마다 불러도 안전하다(위임 1개). */
function wireCompTabs() {
  const root = document.getElementById('compRoot');
  if (!root || root.dataset.tabsWired === '1') return;
  root.dataset.tabsWired = '1';
  root.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('.comp-tab');
    if (!b) return;
    const side = b.getAttribute('data-side');
    if (!side || side === _sideView) return;
    _sideView = side;
    applySideView();
  });
  // ← → 로도 옮길 수 있게(탭 위젯의 기본 조작)
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!(e.target && e.target.closest && e.target.closest('.comp-tab'))) return;
    e.preventDefault();
    _sideView = (_sideView === 'kr') ? 'gl' : (_sideView === 'gl' ? 'kr' : 'kr');
    applySideView();
    const next = root.querySelector('.comp-tab[data-side="' + _sideView + '"]');
    if (next && next.focus) next.focus();
  });
}

/** 신제품·브랜드 섹션의 국내/국외 버튼 배선. 상태는 분기 실적 탭과 공유한다. */
function wireBrandSide() {
  const root = document.getElementById('domesticList');
  if (!root || root.dataset.sideWired === '1') return;
  root.dataset.sideWired = '1';
  root.addEventListener('click', (e) => {
    const b = e.target && e.target.closest && e.target.closest('.side-tab');
    if (!b) return;
    const side = b.getAttribute('data-side');
    if (!side || side === _brandSide) return;
    _brandSide = side;
    applyBrandSide();
  });
  // ← → 로도 옮길 수 있게(탭 위젯의 기본 조작)
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    if (!(e.target && e.target.closest && e.target.closest('.side-tab'))) return;
    e.preventDefault();
    _brandSide = _brandSide === 'kr' ? 'gl' : 'kr';
    applyBrandSide();
    const next = root.querySelector('.side-tab[data-side="' + _brandSide + '"]');
    if (next && next.focus) next.focus();
  });
}

function renderCompetitor() {
  const el = document.getElementById('compRoot');
  if (!el) return;
  const g = _competitors && _competitors.global;
  const rate = _competitors && _competitors.usd_krw_rate;
  const rateNote = (rate != null)
    ? `<div class="comp-fxnote">적용 환율: 1 USD = ${Math.round(rate).toLocaleString('ko-KR')}원</div>`
    : '';
  const gSum = compQtrSummary(g || []);
  // 순수 추가: 티어 뷰(payload 에 tier_defs 가 오면). 구버전 payload 면 기존 화면 그대로.
  let globalHtml, gTier = false;
  if (g && g.length) {
    _compLatest = gSum && gSum.latest;
    const tierHtml = gtGlobalHtml();
    gTier = !!tierHtml;
    globalHtml = tierHtml
      || `<div class="gco-grid">${g.map((c, i) => compGlobalCard(c, i, rate)).join('')}</div>
       ${rateNote}
       ${compRevBars(g)}
       <div class="comp-caption">출처: SEC EDGAR${compFetchedAt()}</div>`;
  } else {
    globalHtml = emptyState('국외 경쟁사 데이터 준비중');
  }


  // 국내: 시몬스/경쟁사 실적·점유율 — public/data/simmons-market.json 단일 소스.
  // (네이버 금융 분기 수집기는 그대로 두되 이 자리에는 더 쓰지 않는다)
  const koreaHtml = smKoreaHtml();

  /* 국내/국외 구분은 배너(.viz-hero)로 세운다 — 스크롤 중에도 '여기서부터
     구분이 바뀐다'가 한눈에 보이도록, 원자재 섹션 배너와 같은 컴포넌트를 쓴다.
     ★ 이름(국내 Korea / 국외 Global)만 둔다 — 설명 문장·기업 수 배지는 뺐다.
       배경 사진(남산타워·지구본)은 CSS .viz-hero--kr / --gl 이 깐다. */
  const tab = (side, hero) => `<button class="comp-tab" type="button" role="tab"
      data-side="${side}" aria-controls="compPanel-${side}">${hero}</button>`;
  el.innerHTML = `
    <div class="comp-tabs" role="tablist" aria-label="국내/국외 보기 전환">
      ${tab('kr', vizHero('pin', '국내', '', null, 'Korea', '', 'viz-hero--tab viz-hero--kr'))}
      ${tab('gl', vizHero('globe', '국외', '', null, 'Global', '', 'viz-hero--tab viz-hero--gl'))}
    </div>
    <div class="comp-panel comp-group" data-side="kr" id="compPanel-kr" role="tabpanel">
      ${koreaHtml}
    </div>
    <div class="comp-panel comp-group" data-side="gl" id="compPanel-gl" role="tabpanel">
      ${globalHtml}
    </div>
    <div class="comp-ask">위 <b>국내</b> 또는 <b>국외</b> 탭을 선택해 주세요.</div>`;
  wireGtControls();
  wireCompTabs();
  // 순수 추가: 국내 탭 가지치기 두 벌(실적 · 슬립테크) — 같은 공용 부품을 쓴다
  wireTree(el, 'sf', sfTreeDefs, _sfTree, sfTreeSave, SF_TREE_HINT, SF_TREE_EMPTY);
  wireTree(el, 'st', stTreeDefs, _stTree, stTreeSave, ST_TREE_HINT, ST_TREE_EMPTY);
  wireTree(el, 'gm', gmTreeDefs, _gmTree, gmTreeSave, GM_TREE_HINT, GM_TREE_EMPTY);
  wireTree(el, 'gs', gsTreeDefs, _gsTree, gsTreeSave, GS_TREE_HINT, GS_TREE_EMPTY);
  applySideView();
}

/* ============================================================
   4) 업계 주요 뉴스 섹션
   ============================================================ */

const _newsState = { category: '전체', region: '전체' };

/** 날짜 표시: 2025-06-15 → 2025.06.15 */
function fmtDate(d) {
  return String(d || '').replace(/-/g, '.');
}

/** url이 안전한 http(s) 링크인지 */
function safeUrl(u) {
  const s = String(u || '').trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

/** 썸네일 로드 실패 시 한 번만 서버 프록시로 우회하고, 그래도 실패하면
 *  기존 그라데이션 플레이스홀더로 넘긴다.
 *  ★ 왜 프록시가 필요한가 — 언론사 호스트 중에 https 인증서가 만료된 곳이 있다
 *    (wsobi.com 이 그랬다). 그러면 https 는 브라우저가 거부하고, http 는 배포본이
 *    https 라 mixed content 로 막혀 어느 쪽으로도 못 받는다. 서버가 대신 받아
 *    같은 출처로 흘려 주면 그때만 보인다.
 *  ★ 평소에는 직접 불러온다 — 실패했을 때만 이 경로를 타므로 대역폭을 늘리지 않는다.
 *  ★ data-orig 는 https 로 올리기 '전' 주소다. 인증서가 깨진 호스트는 http 쪽이
 *    멀쩡한 경우가 많아, 프록시에는 원래 주소를 넘긴다. */
function skImgFallback(im) {
  if (!im) return;
  const toPh = () => {
    if (im.parentNode) im.parentNode.classList.add('sk-card__thumb--ph');
    im.remove();
  };
  if (im.dataset.proxied) { toPh(); return; }     // 프록시까지 실패 → 플레이스홀더
  const orig = im.dataset.orig || im.getAttribute('src');
  if (!orig) { toPh(); return; }
  im.dataset.proxied = '1';
  im.src = '/api/img?u=' + encodeURIComponent(orig);
}

/* ── 세계지도 공용 좌표 변환 ─────────────────────────────────────────────
   world-map.svg 는 등장방형도법(viewBox 1000x500 = 2:1)이다.
     x = (lon + 180) / 360,  y = (90 - lat) / 180
   ★ 이 값은 '지도 그림' 기준 비율이다. 따라서 지도를 담는 상자도 반드시 2:1
     이어야 마커가 실제 대륙 위에 앉는다. 2:1 이 아니면 여백이 생기고 마커만
     어긋난다(전시회 지도에서 실제로 그랬다 — 상하이가 약 57px 밀렸다).
     세 지도(.wc-map · .gsl-map · .exh-map) 모두 aspect-ratio: 2/1 을 쓴다.
   ★ 퍼센트라서 지도가 커지든 작아지든 마커가 저절로 따라간다(재계산 불필요).
   같은 식이 다섯 군데 흩어져 있던 것을 여기로 모았다. */
function mapPct(lat, lon) {
  return {
    left: (Number(lon) + 180) / 360 * 100,
    top: (90 - Number(lat)) / 180 * 100,
  };
}

/** 위 값을 바로 style 문자열로 — 'left:..%;top:..%' */
function mapPos(lat, lon) {
  const p = mapPct(lat, lon);
  return 'left:' + p.left.toFixed(2) + '%;top:' + p.top.toFixed(2) + '%';
}

/** 이미지 주소 — safeUrl 을 거친 뒤 http 를 https 로 올린다.
 *  ★★ 배포본은 https 인데 언론사 썸네일이 http 로 오는 경우가 있다. 그대로 두면
 *    브라우저가 mixed content 로 막아 이미지가 통째로 안 뜨고, onerror 가 돌아
 *    분홍 플레이스홀더만 남는다. 로컬(http)에서는 멀쩡해서 놓치기 쉬운 문제다.
 *    수집기(api/update.py _https_img)에서도 올려 주지만, 이미 커밋된 옛 데이터를
 *    위해 화면에서도 한 번 더 올린다. */
function imgUrl(u) {
  /* ★★ 수집기가 HTML 에서 뽑아 둔 주소에 &amp; 가 그대로 남아 있는 경우가 있다.
     풀지 않으면 '?auth=…&amp;width=640' 이 그대로 요청돼 쿼리 이름이 'amp;width' 가
     되고, 서명(auth)이 붙은 주소는 통째로 깨진다 — 조선일보·The National·arc-cdn
     (모두 Arc Publishing resizer/v2) 썸네일이 403 text/html 을 돌려주고 브라우저가
     ORB 로 막아(net::ERR_BLOCKED_BY_ORB) 카드에 브랜드 첫 글자만 남았다.
     수집기(api/update.py _unesc_url)에서도 고쳤지만, 이미 커밋된 dashboard.json 을
     다음 수집 때까지 기다리지 않고 지금 바로 살리려면 여기서도 풀어 줘야 한다. */
  const raw = (typeof u === 'string') ? unescapeHtml(u) : u;
  const s = safeUrl(raw);
  if (!s) return null;
  return s.startsWith('http://') ? 'https://' + s.slice(7) : s;
}

/** &amp; &lt; &#39; 같은 HTML 엔티티를 되돌린다(주소 안에 섞여 들어온 것). */
function unescapeHtml(str) {
  if (!str || str.indexOf('&') < 0) return str;
  const el = document.createElement('textarea');
  el.innerHTML = str;
  return el.value;
}

/** 브랜드 기사 사진이 실패했을 때: 한 번만 서버 프록시로 우회, 그래도 안 되면 치운다.
 *  치우면 아래 깔린 브랜드 로고 → 첫 글자가 차례로 드러난다(기존 동작).
 *  ★ 시몬스 소식(skImgFallback)·전시회(exhImgFallback)와 같은 규칙이다 —
 *    http 로만 제공되거나 인증서가 깨진 언론사 호스트를 서버가 대신 받아 준다
 *    (실제로 jayski.com 썸네일이 http 라 배포본에서 mixed content 로 막혔다). */
function brandImgFallback(im) {
  if (!im) return;
  if (im.dataset.proxied) { im.remove(); return; }
  const orig = im.dataset.orig || im.getAttribute('src');
  if (!orig) { im.remove(); return; }
  im.dataset.proxied = '1';
  im.src = '/api/img?u=' + encodeURIComponent(orig);
}

/** 기사·행사 사진이 '실패도 성공도 안 하고 멈춘' 경우를 잡는다.
 *  ★ 회사 방화벽 등이 언론사 주소를 조용히 막으면 요청이 끝나지 않아 onerror 가 오지 않는다 —
 *    그동안 사진 아래 깔린 SIMMONS 배경만 보였다(경북신문 kbsm.net). 화면에 보이기 시작한 뒤
 *    IMG_STALL_MS 안에 다 받지 못하면 그 사진의 onerror(= 서버 프록시로 우회)를 직접 부른다.
 *  ★ loading="lazy" 사진은 화면에 들어와야 받기 시작하므로, 보일 때부터 시간을 잰다. */
const IMG_STALL_MS = 5000;
(function watchStalledImages() {
  if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
  const io = new IntersectionObserver((ents) => ents.forEach((e) => {
    if (!e.isIntersecting) return;
    io.unobserve(e.target);
    const im = e.target, src = im.src;
    setTimeout(() => {
      if (im.isConnected && im.src === src && !(im.complete && im.naturalWidth) && !im.dataset.proxied && im.onerror) {
        im.onerror();
      }
    }, IMG_STALL_MS);
  }));
  const pick = (n) => {
    if (n.nodeType !== 1) return;
    const list = n.matches('img[onerror*="Fallback"]') ? [n] : n.querySelectorAll('img[onerror*="Fallback"]');
    list.forEach((im) => io.observe(im));
  };
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach(pick)))
    .observe(document.documentElement, { childList: true, subtree: true });
})();

/** 죽은 로고 소스를 걸러낸다.
 *  ★ logo.clearbit.com 은 서비스가 없어져 도메인 자체가 안 풀린다(모든 브랜드에서
 *    실패). 그대로 두면 카드마다 실패 요청이 한 번씩 나가고 콘솔이 404 로 덮인다.
 *    수집기에서도 더는 만들지 않지만(_brand_logos), 이미 커밋된 데이터에 남아 있어
 *    여기서 한 번 더 거른다. */
function logoUrl(u) {
  const s = safeUrl(u);
  if (!s || s.indexOf('logo.clearbit.com') >= 0) return null;
  return s;
}

/** 이미지 경로 — 절대 https 이거나, 저장소 안 public/... 상대경로만 허용한다.
 *  ★ safeUrl 은 http(s) 만 받으므로 public/products/... 같은 상대경로가 걸러진다.
 *    javascript: 같은 스킴이 끼어들지 못하게 허용 형태를 좁게 잡았다. */
function assetSrc(u) {
  const s = String(u || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return /^public\/[\w./-]+$/.test(s) ? s : null;
}

/** 고유값 목록 (등장 순서 유지) */
function distinct(rows, key) {
  const seen = new Set();
  const out = [];
  rows.forEach((r) => {
    const v = String(r[key] || '').trim();
    if (v && !seen.has(v)) { seen.add(v); out.push(v); }
  });
  return out;
}


/* ============================================================
   5) 원자재 원가 동향 섹션
   ============================================================ */

/* ── 차트 공통 치수 상수 ────────────────────────────────────────────────
   대시보드의 모든 선그래프(스폰지·정시성·국제유가·월간지수·일일가격·환율)가
   이 값을 공유한다. 차트 높이를 바꾸려면 VIZ_H 한 곳만 고치면 된다.
   ★ 값(데이터)·색상·시리즈 구성·툴팁에는 관여하지 않는 '치수 전용' 상수다. */
const VIZ_W = 720;            // viewBox 가로(고정) — 실제 크기는 CSS width:100% 로 결정
const VIZ_H = 158;            // viewBox 세로 ← 300 → 190 → 158 (직전의 83%). 여기만 고치면 전 차트 반영
const VIZ_PAD_T = 10;         // 위 여백(기존 16~18)
const VIZ_PAD_B = 24;         // 아래 여백(기존 30~34) — X축 라벨 자리
const VIZ_FS_AXIS = 8.5;      // 축 눈금 폰트(기존 9~10)
const VIZ_FS_LABEL = 8;       // 데이터 라벨 폰트(기존 10)
const VIZ_Y_TICKS = 4;        // Y 눈금 개수(기존 5)
const VIZ_TICK_GAP = 96;      // X 라벨 최소 간격(px) — 겹침 방지
const VIZ_LABEL_MAX_PTS = 12; // 점이 이 개수 이하일 때만 데이터 라벨 유지(그 외는 툴팁으로만)

/** Y 눈금 위치 비율 배열 (0~1). VIZ_Y_TICKS 개. */
function vizYFractions() {
  const n = Math.max(2, VIZ_Y_TICKS);
  return Array.from({ length: n }, (_, i) => i / (n - 1));
}

/** X 눈금 인덱스: 라벨 1개당 최소 gap(px) 을 확보해 겹치지 않는 개수만 고른다. */
function vizTickIdx(n, plotW, gap) {
  const g = gap || VIZ_TICK_GAP;
  // 눈금 수는 '라벨 최소 간격(g)'만으로 정한다. 예전엔 여기에 min(8, …) 상한이 있어
  // 자리가 남는데도 8개로 잘렸고, 12개월 고정 차트(정시성·스폰지 단일연도)에서
  // Feb/May/Aug/Nov 가 누락됐다. g 가 이미 겹침을 막으므로 별도 상한은 두지 않는다.
  // (recharts 의 interval={0} 에 해당 — 자리가 되면 전부, 모자라면 g 간격으로 생략)
  const maxTicks = Math.max(2, Math.floor(plotW / g));
  const t = Math.min(maxTicks, n);
  const out = [];
  for (let k = 0; k < t; k++) {
    const i = t <= 1 ? 0 : Math.round((k / (t - 1)) * (n - 1));
    if (!out.includes(i)) out.push(i);
  }
  return out;
}

/* ── 스폰지 주원료 시황 (ICIS Asia, 고정 데이터) ── */
const ICIS_DATA = {
  periods: ["2021-01","2021-02","2021-03","2021-04","2021-05","2021-06","2021-07","2021-08","2021-09","2021-10","2021-11","2021-12","2022-01","2022-02","2022-03","2022-04","2022-05","2022-06","2022-07","2022-08","2022-09","2022-10","2022-11","2022-12","2023-01","2023-02","2023-03","2023-04","2023-05","2023-06","2023-07","2023-08","2023-09","2023-10","2023-11","2023-12","2024-01","2024-02","2024-03","2024-04","2024-05","2024-06","2024-07","2024-08","2024-09","2024-10","2024-11","2024-12","2025-01","2025-02","2025-03","2025-04","2025-05","2025-06","2025-07","2025-08","2025-09","2025-10","2025-11","2025-12","2026-01","2026-02","2026-03","2026-04","2026-05","2026-06","2026-07","2026-08","2026-09"],
  PPG: [2600,2600,2650,2550,2800,2600,2300,2450,2450,2350,2550,2300,2300,1900,2000,2000,1850,1850,1825,1300,1350,1600,1750,1400,1180,1500,1600,1600,1550,1395,1450,1435,1435,1450,1350,1350,1400,1370,1350,1400,1400,1388,1350,1320,1296,1299,1295,1266,1261,1250,1250,1182,1150,1156,1160,1194,1188,1224,1186,1191,1221,1209,1776,2110,1666,1350,1392,1453,1804],
  TDI: [1900,1950,2800,2700,2500,2080,1900,2050,2150,2300,2450,2450,2450,2600,2950,3000,2900,2550,2600,2500,2550,2750,3000,2500,2600,2800,2650,2400,2450,2200,2200,2200,2050,2100,2050,1950,1950,2100,2100,2025,1960,1900,1880,1872,1800,1800,1800,1800,1850,1938,1808,1682,1680,1650,1740,1975,1825,1800,1700,1810,1825,1888,2500,2890,2563,2238,2120,2317,2430],
  MDI: [2300,2600,3300,2900,2450,2200,2400,2600,2600,3000,2700,2500,2500,2800,2800,2700,2650,2400,2200,2050,1950,1950,1850,1600,1750,1850,2000,1900,1800,1775,1850,1930,1950,1900,1750,1750,1800,2100,2100,2063,2100,2163,2200,2175,2113,2200,2200,2100,2175,2238,2150,2010,1988,1925,1832,1817,1763,1686,1650,1765,1765,1750,2300,2920,2688,2375,2165,2233,2380],
  PO: [2100,2100,2400,2350,2275,1850,1790,2070,2070,2240,2250,2070,1700,1800,1500,1450,1375,1330,1220,1050,1120,1250,1050,1050,1050,1150,1380,1165,1200,1210,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,null,965,948,920,903,915,920,904,907,910,925,955,962,994,1000,1355,1710,1713,1398,1217,1288,1515],
};
const ICIS_SERIES = [
  { key: 'PPG', color: '#3B82F6' },  // 파랑
  { key: 'TDI', color: '#12B981' },  // 초록
  { key: 'MDI', color: '#F59E0B' },  // 주황
  { key: 'PO',  color: '#8B5CF6' },  // 보라
];

// 원료 용어 설명 (그래프 색과 매칭)
const ICIS_TERMS = [
  { key: 'PPG', color: '#3B82F6', full: 'Polypropylene Glycol (폴리프로필렌글리콜, Polyether Polyol)',
    use: '폴리우레탄 폼의 주원료. 침대 매트리스·소파·자동차 시트 등에 사용' },
  { key: 'TDI', color: '#12B981', full: 'Toluene Diisocyanate (톨루엔 디이소시아네이트)',
    use: '연질(Soft) 폴리우레탄 폼 제조에 사용되는 핵심 원료' },
  { key: 'MDI', color: '#F59E0B', full: 'Methylene Diphenyl Diisocyanate (메틸렌 디페닐 디이소시아네이트)',
    use: '경질(Rigid) 폴리우레탄 폼 및 고기능 폼 제조에 사용되는 원료' },
  { key: 'PO', color: '#8B5CF6', full: 'Propylene Oxide (프로필렌 옥사이드)',
    use: 'PPG(폴리올)를 만드는 기초 원료(원료의 원료)' },
];


let _icisChart = null;

/* ── 원료 선택 · 급등 구간 ────────────────────────────────────────────────
   ★ 기준값을 코드 안에 묻지 않는다 — 이 상수 하나를 화면 문구와 계산이 함께
     쓴다(범례 옆 '배경 강조 = 전월 대비 +N% 이상 상승'). 값을 바꾸면 띠와
     문구가 같이 바뀐다. */
const II_SURGE_PCT = 8;
let _iiPick = null;      // 고른 원료 키(PPG…) · null 이면 전체 보기
let _iiTouchDocWired = false;   // 바깥 터치로 툴팁 닫기 — 한 번만 달아 둔다

/** 전월비(%) — '원자재별 변동요인' 카드(iiStat)와 같은 식·같은 기준이다.
 *  ★ 연도 칩으로 잘린 배열이 아니라 전체 ICIS_DATA 에서 바로 앞 달을 찾는다.
 *    그래야 1월의 전월비가 '전년 12월 대비'로 나온다(없으면 null → 화면엔 '—').
 *  ★ 결측 달은 0 으로 메우지 않는다 — 앞 달이 null 이면 그대로 null 이다. */
function iiMomAt(key, ym) {
  const P = ICIS_DATA.periods, V = ICIS_DATA[key] || [];
  const i = P.indexOf(ym);
  if (i <= 0) return null;
  const a = V[i - 1], b = V[i];
  if (a == null || b == null || !isFinite(a) || !isFinite(b) || !a) return null;
  return ((b - a) / Math.abs(a)) * 100;
}

/** 보이는 구간에서 전월비가 기준 이상인 달. [{i, ym, keys:[{key,color,pct}]}] */
function iiSurgeMonths(periods) {
  const out = [];
  periods.forEach((ym, i) => {
    const hit = ICIS_SERIES
      .map((x) => ({ key: x.key, color: x.color, pct: iiMomAt(x.key, ym) }))
      .filter((x) => x.pct != null && x.pct >= II_SURGE_PCT)
      .sort((a, b) => b.pct - a.pct);
    if (hit.length) out.push({ i: i, ym: ym, keys: hit });
  });
  return out;
}

/** 급등 띠 색 — 한 원료만 뛰었으면 그 색, 여럿이면 어느 색과도 겹치지 않는
 *  따뜻한 색 하나로 둔다(네 원료 색 중 하나를 쓰면 '그 원료만'으로 읽힌다). */
const II_SURGE_MULTI = '#E11D48';

/** 기간 안의 최고·최저 지점. 값이 하나뿐이면(최고=최저) 표시하지 않는다. */
function iiPeaks(values) {
  let hi = -1, lo = -1;
  values.forEach((v, i) => {
    if (v == null || !isFinite(v)) return;
    if (hi < 0 || v > values[hi]) hi = i;
    if (lo < 0 || v < values[lo]) lo = i;
  });
  return (hi < 0 || hi === lo) ? null : { hi: hi, lo: lo };
}
let _matReady = false;      // [업데이트] 누르기 전엔 빈 초기 상태
let _matYear = null;        // 선택된 연도('2021'~'2026' | 'all')
let _matUsdKrw = null;      // USD/KRW 환율(업데이트 시 확보)

// 해상 정시성(Sea-Intelligence) — 연도별 선 색상 + 상태
const SR_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
                   'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// 연도별 선 색 — 순환 팔레트.
// ★ 앞 6색은 기존 SR_YEAR_COLORS(2021~2026)의 값을 순서 그대로 옮긴 것이라
//   현재 화면의 연도별 색은 변하지 않는다. 2027부터 뒤쪽 색을 이어 쓴다.
const SR_YEAR_BASE = 2021;          // 팔레트 0번이 대응하는 연도
const SR_PALETTE = [
  '#94A3B8', // 2021 (기존)
  '#3B82F6', // 2022 (기존)
  '#12B981', // 2023 (기존)
  '#F59E0B', // 2024 (기존)
  '#8B5CF6', // 2025 (기존)
  '#C8102E', // 2026 (기존)
  '#0EA5E9', // 2027 ↓ 신규
  '#DB2777', // 2028
  '#65A30D', // 2029
  '#F97316', // 2030
];

/** 연도 → 선 색. 팔레트 10색을 순환하므로 2031년에야 2021과 색이 겹친다. */
function srYearColor(year) {
  const n = Number(year);
  if (!isFinite(n)) return 'var(--slate)';
  const len = SR_PALETTE.length;
  return SR_PALETTE[(((n - SR_YEAR_BASE) % len) + len) % len];
}
let _srData = null;   // {months, years:{...}} | {error:'reason'} | null
let _srYear = null;   // '2021'~'2026' | 'all'
let _srChart = null;

let _icisForecast = null; // 순수 추가: 다음 달 주원료 예측(백엔드 계산). null이면 예측 섹션 숨김
let _srForecast = null;   // 순수 추가: 다음 달 해상 정시성 예측(백엔드 계산). null이면 섹션 숨김

/** 응답의 usd_krw + 해상 정시성 + 국제유가 저장 + 원자재 섹션을 "업데이트됨" 상태로 전환 */
function applyMaterialUpdate(data) {
  _matReady = true;
  const uk = data && data.sections && data.sections.usd_krw;
  _matUsdKrw = (uk && uk.status === 'ok') ? uk.rate : null;

  const sr = data && data.sections && data.sections.schedule_reliability;
  if (sr && sr.status === 'ok' && sr.years && Object.keys(sr.years).length) {
    _srData = { months: (sr.months && sr.months.length) ? sr.months : SR_MONTHS, years: sr.years };
    /* 출처 링크·항로/선사 수는 수집기가 읽은 최신 보도자료 기준으로 바꾼다(고정값이면 매달 낡는다) */
    if (sr.press_url) SRC_LINKS.sea[0].url = sr.press_url;
    if (sr.lanes && sr.carriers) SR_TERMS[0].desc = SR_TERMS[0].desc.replace(/\d+개 주요 항로, [\d+]+여? ?개 선사/,
      sr.lanes + '개 주요 항로, ' + String(sr.carriers).replace('+', '') + '여 개 선사');
    // ICIS와 동일: 업데이트 직후엔 그래프를 띄우지 않고 연도 선택을 기다린다(_srYear=null → "연도를 선택하세요")
  } else {
    _srData = { error: (sr && sr.reason) || '데이터 없음' };
  }

  // 국제유가(원유) — 기준 4개(년·월·주·일)를 한 번에 받아 두고 화면에서 자른다
  const oc = data && data.sections && data.sections.oil_crude;
  if (oc && oc.status === 'ok' && oc.terms && Object.keys(oc.terms).length) {
    _ocData = oc;
    if (!_ocForm) _ocForm = ocFormFor(ocTerm('m') ? 'm' : Object.keys(oc.terms)[0]);
  } else {
    _ocData = { error: (oc && oc.reason) || '데이터 없음' };
  }
  // 국제유가(석유제품) — 원유와 같은 구조의 별도 섹션
  const op = data && data.sections && data.sections.oil_product;
  if (op && op.status === 'ok' && op.terms && Object.keys(op.terms).length) {
    _opData = op;
    if (!_opForm) _opForm = opFormFor(opTerm('d') ? 'd' : Object.keys(op.terms)[0]);
  } else {
    _opData = { error: (op && op.reason) || '데이터 없음' };
  }
  // 순수 추가: 다음 달 예측 저장(있을 때만; 없으면 예측 섹션 숨김)
  const fc = data && data.sections && data.sections.icis_forecast;
  _icisForecast = (fc && fc.status === 'ok') ? fc : null;
  const srf = data && data.sections && data.sections.sr_forecast;
  _srForecast = (srf && srf.status === 'ok') ? srf : null;  // 순수 추가: 정시성 예측
  renderMaterial();
}

/** 선택 연도에 맞춰 periods/series 슬라이스 (데이터 있는 원료만) */
function icisViewData(year) {
  const P = ICIS_DATA.periods;
  const idx = year === 'all'
    ? P.map((_, i) => i)
    : P.map((p, i) => (p.slice(0, 4) === year ? i : -1)).filter((i) => i >= 0);
  const periods = idx.map((i) => P[i]);
  const series = ICIS_SERIES
    .map((s) => ({ key: s.key, color: s.color, values: idx.map((i) => ICIS_DATA[s.key][i]) }))
    .filter((s) => s.values.some((v) => v != null));  // 값 없는 원료(예: 2024 PO)는 생략
  return { periods, series };
}

/* ══ 시황 인사이트 — 요약 배지 · 변곡점 마커 · 요인 해설 ═══════════════════
   '리포트 분석' 버튼(눌러야 보이는 팝오버)을 대신해, 차트와 늘 함께 보이는
   세 가지를 붙인다.
     ① 전월비 · 전년비 · 국면 배지   ② 차트 위 변곡점 마커   ③ 요인 해설 2단
   ★ 배지는 전부 실데이터에서 계산한다. 비교할 과거 시점이 없으면 '—' 로 둔다
     — 없는 숫자를 만들지 않는다.
   ★ 해설 문구와 변곡점은 public/data/insights.json 한 곳에서만 온다.
     코드에 문장을 적지 않으므로, 조사 내용이 바뀌면 JSON 만 고치면 된다. */
const MS_DATA_URL = 'public/data/insights.json';
let _msData = null;   // { updated, <위젯키>: {structural_factor, short_term_factor, events[]} }

/** 해설 데이터 로드. 실패해도 배지·차트는 그대로 나온다(해설만 빠진다). */
async function fetchInsights() {
  try {
    const res = await fetch(MS_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _msData = d;
  } catch (e) {
    _msData = null;
    console.warn('[insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 위젯 키로 해설 묶음을 꺼낸다. 없으면 null. */
function msFor(key) {
  const d = _msData && _msData[key];
  return (d && typeof d === 'object') ? d : null;
}

/* ── 시계열 계산 ─────────────────────────────────────────────────────────
   pts 는 [{k:'YYYY-MM' | 'YYYY-MM-DD' | 'YYYY', v:number}] 오름차순.
   월 단위로 맞춰 놓고 계산한다 — 위젯마다 일·주·월·연이 섞여 있어서다. */

/** 'YYYY-MM-DD' → 'YYYY-MM'. 연도만 있으면 'YYYY-12' 로 본다(그 해의 마지막). */
function msYm(k) {
  const s = String(k || '');
  if (/^\d{4}$/.test(s)) return s + '-12';
  return s.slice(0, 7);
}

/** 'YYYY-MM' 을 개월 수로 (비교·차감용) */
function msMonthNo(ym) {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return (!isFinite(y) || !isFinite(m)) ? null : y * 12 + (m - 1);
}

/** 월별 시계열로 접는다(같은 달은 마지막 값). [{ym, v}] */
function msMonthly(pts) {
  const map = new Map();
  pts.forEach((p) => map.set(msYm(p.k), p.v));
  return Array.from(map.keys()).sort().map((ym) => ({ ym: ym, v: map.get(ym) }));
}

/** n개월 전 대비 변화율(%). 그 시점 부근에 데이터가 없으면 null. */
function msChangeAt(m, months) {
  if (m.length < 2) return null;
  const last = m[m.length - 1];
  const lastNo = msMonthNo(last.ym);
  if (lastNo == null) return null;
  const wantNo = lastNo - months;
  // 원하는 시점 이하에서 가장 가까운 점
  let prev = null;
  for (let i = m.length - 2; i >= 0; i -= 1) {
    const no = msMonthNo(m[i].ym);
    if (no != null && no <= wantNo) { prev = m[i]; break; }
  }
  if (!prev) return null;
  // 너무 오래된 값과 비교하지 않는다(구멍 난 구간을 '전월비'라 부르지 않게)
  const gap = wantNo - msMonthNo(prev.ym);
  if (gap > (months >= 12 ? 2 : 1)) return null;
  if (!prev.v) return null;
  return { pct: ((last.v - prev.v) / Math.abs(prev.v)) * 100, from: prev, to: last };
}

/** 국면 판정 — 최근 월별 등락만 보고 규칙으로 정한다(해석을 지어내지 않는다). */
function msPhase(m) {
  if (m.length < 4) return null;
  const tail = m.slice(-7);
  const ch = [];
  for (let i = 1; i < tail.length; i += 1) {
    if (!tail[i - 1].v) return null;
    ch.push(((tail[i].v - tail[i - 1].v) / Math.abs(tail[i - 1].v)) * 100);
  }
  if (!ch.length) return null;
  const last = ch[ch.length - 1];
  const FLAT = 0.5;          // 이 정도 변화는 '움직이지 않은 것'으로 본다

  // 1) 같은 방향으로 이어진 개월 수
  let run = 0;
  if (Math.abs(last) >= FLAT) {
    const up = last > 0;
    for (let i = ch.length - 1; i >= 0; i -= 1) {
      if (Math.abs(ch[i]) < FLAT || (ch[i] > 0) !== up) break;
      run += 1;
    }
    if (run >= 2) {
      return { kind: up ? 'up' : 'down', icon: up ? '▲' : '▼',
        text: (up ? '상승' : '하락') + ' ' + run + '개월째' };
    }
  }

  // 2) 큰 등락 직후 잦아든 국면
  const recent = ch.slice(-4);
  const big = recent.reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a), 0);
  if (Math.abs(big) >= 8 && Math.abs(last) < 3) {
    return big < 0
      ? { kind: 'down', icon: '▽', text: '급락 진정중' }
      : { kind: 'up', icon: '△', text: '급등 진정중' };
  }

  // 3) 좁은 폭에 머무는 구간
  const win = m.slice(-6).map((x) => x.v).filter((v) => v != null && isFinite(v));
  if (win.length >= 4) {
    const mx = Math.max(...win), mn = Math.min(...win);
    const avg = win.reduce((a, b) => a + b, 0) / win.length;
    if (avg && ((mx - mn) / Math.abs(avg)) * 100 <= 6) {
      return { kind: 'flat', icon: '▬', text: '박스권' };
    }
  }

  // 4) 한 달만 방향이 바뀐 경우
  if (run === 1) {
    return last > 0
      ? { kind: 'up', icon: '▲', text: '반등' }
      : { kind: 'down', icon: '▼', text: '조정' };
  }
  return { kind: 'flat', icon: '▬', text: '혼조' };
}

/* ── 변곡점 마커 ─────────────────────────────────────────────────────────
   차트마다 X(i) 가 인덱스에 선형이라, 날짜를 '소수 인덱스'로 바꿔 그대로 넘긴다. */

/** 축 눈금 하나를 숫자로. 일(日)까지 있는 축이면 일 단위로 재서 위치를 정확히 잡는다. */
function msAxisNo(k, daily) {
  const s = String(k || '');
  if (daily && /^\d{4}-\d{2}-\d{2}/.test(s)) return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
  const mn = msMonthNo(msYm(s));
  return mn == null ? null : mn * 30.4375;   // 월 축도 같은 '일' 자로 환산해 섞이지 않게
}

/** 이벤트 날짜가 x축 어디쯤인지 — 축 밖이면 null(억지로 끌어다 붙이지 않는다) */
function msFracIndex(keys, date) {
  if (!keys || keys.length < 2) return null;
  const daily = keys.every((k) => /^\d{4}-\d{2}-\d{2}/.test(String(k || '')));
  const t = msAxisNo(date, daily);
  if (t == null) return null;
  const ns = keys.map((k) => msAxisNo(k, daily));
  if (t < ns[0] || t > ns[ns.length - 1]) return null;
  for (let i = 1; i < ns.length; i += 1) {
    if (t <= ns[i]) {
      const span = ns[i] - ns[i - 1];
      return span > 0 ? (i - 1) + (t - ns[i - 1]) / span : i;
    }
  }
  return keys.length - 1;
}

/** 차트 안에 넣을 변곡점 마커 SVG. 이벤트가 없거나 축 밖이면 ''. */
/* ── 히스토리 이벤트를 차트 위 마커로 ────────────────────────────────
   icis-insights.json 의 timeline 은 '2021-02' 처럼 한 달짜리도 있고
   '2023~2024'·'2021-H2'·'2026 상반기 후반' 처럼 기간짜리도 있다.
   기간은 한 점으로 찍을 수 없으니 [시작달, 끝달] 로 풀어 두고, 지금 보고 있는
   구간과 겹치는 부분의 한가운데에 찍는다 — 그래야 '2023~2024' 가 2023 칩에서도
   2024 칩에서도 보인다(한 점으로 굳히면 한쪽에서 사라진다). */
function iiEventRange(raw) {
  const t = String(raw || '').trim();
  let m;
  if ((m = t.match(/^(\d{4})-(\d{2})\s*~\s*(\d{2})$/))) return [m[1] + '-' + m[2], m[1] + '-' + m[3]];
  if ((m = t.match(/^(\d{4})-(\d{2})/))) return [m[1] + '-' + m[2], m[1] + '-' + m[2]];
  if ((m = t.match(/^(\d{4})\s*-?\s*H([12])$/i))) {
    return m[2] === '1' ? [m[1] + '-01', m[1] + '-06'] : [m[1] + '-07', m[1] + '-12'];
  }
  if ((m = t.match(/^(\d{4})\s*[~\u2013-]\s*(\d{4})$/))) return [m[1] + '-01', m[2] + '-12'];
  if ((m = t.match(/^(\d{4})\s*상반기\s*후반/))) return [m[1] + '-04', m[1] + '-06'];
  if ((m = t.match(/^(\d{4})\s*상반기/))) return [m[1] + '-01', m[1] + '-06'];
  if ((m = t.match(/^(\d{4})\s*하반기\s*후반/))) return [m[1] + '-10', m[1] + '-12'];
  if ((m = t.match(/^(\d{4})\s*하반기/))) return [m[1] + '-07', m[1] + '-12'];
  if ((m = t.match(/^(\d{4})$/))) return [m[1] + '-01', m[1] + '-12'];
  return null;
}

/** 라벨은 첫 마디만 — 차트 위는 자리가 좁다. 전체 문장은 툴팁(detail)이 맡는다. */
function iiEventLabel(text) {
  const t = String(text || '').trim();
  const head = t.split(/[,，(]/)[0].trim();
  return (head && head.length <= 18) ? head : t.slice(0, 16) + (t.length > 16 ? '…' : '');
}

/** 사건 표기를 사람이 읽는 꼴로 — 없는 날짜를 만들지 않는다.
 *  '2021-02' → '2021.02' · '2021-H2' → '2021 하반기' ·
 *  '2026-02~03' → '2026.02~03' · '2023~2024' → 그대로.
 *  ★ 원본이 '2025'처럼 달이 없으면 달을 지어내지 않고 연도만 적는다. */
function iiEventWhen(raw) {
  const t = String(raw || '').trim();
  let m;
  if ((m = t.match(/^(\d{4})-(\d{2})-\d{2}$/))) return m[1] + '.' + m[2];
  if ((m = t.match(/^(\d{4})-(\d{2})\s*~\s*(\d{2})$/))) return m[1] + '.' + m[2] + '~' + m[3];
  if ((m = t.match(/^(\d{4})-(\d{2})$/))) return m[1] + '.' + m[2];
  if ((m = t.match(/^(\d{4})\s*-?\s*H([12])$/i))) return m[1] + (m[2] === '1' ? ' 상반기' : ' 하반기');
  return t;
}

/** 지금 보이는 구간(periods)에 겹치는 '주요 이슈' 한 목록.
 *
 *  ★ 출처가 둘이다 — 시황 해설(insights.json · icis_asia_pu.events)과
 *    히스토리 타임라인(icis-insights.json · timeline). 둘을 여기서 한 번만
 *    합쳐 날짜순으로 돌려주고, 화면(iiEventsPanel)은 이것만 읽는다.
 *    예전에는 같은 목록을 차트 위 마커로만 썼다 — 마커를 걷고 아래 영역으로
 *    옮기면서 '마커용'과 '목록용'을 따로 두지 않도록 이 함수 하나로 모았다.
 *  ★ 데이터에 없는 칸(설명·출처 URL)은 비워 둔다. 지어내지 않는다. */
function iiEventList(periods) {
  if (!periods || !periods.length) return [];
  const lo = msMonthNo(periods[0].slice(0, 7));
  const hi = msMonthNo(periods[periods.length - 1].slice(0, 7));
  if (lo == null || hi == null) return [];
  const out = [];
  const push = (raw, title, desc, what, url) => {
    const t = String(title || '').trim();
    if (!t) return;
    const r = iiEventRange(raw);
    if (!r) return;
    const a = msMonthNo(r[0]), b = msMonthNo(r[1]);
    if (a == null || b == null) return;
    if (Math.max(a, lo) > Math.min(b, hi)) return;      // 보이는 구간과 안 겹친다
    out.push({ sort: r[0], from: r[0], to: r[1], when: iiEventWhen(raw), title: t,
      desc: String(desc || '').trim(), what: String(what || '').trim(),
      url: safeUrl(url) || '' });
  };
  const info = msFor('icis_asia_pu');
  ((info && Array.isArray(info.events)) ? info.events : [])
    .forEach((e) => push(e.date, e.label, e.detail, e.what, e.url || e.source));
  ((_iiData && Array.isArray(_iiData.timeline)) ? _iiData.timeline : [])
    .forEach((e) => push(e.date, e.event, e.impact, e.what, e.url || e.source));
  const seen = {};
  return out.filter((e) => (seen[e.title] ? false : (seen[e.title] = 1)))
    .sort((a, b) => a.sort.localeCompare(b.sort));
}

/** 사건 카드 묶음 — 차트 아래 가로 배치. 스폰지 주원료·해상 정시성이 함께 쓴다.
 *  한 장은 세 줄이다: 연·월 / 제목(굵게) / 한 줄 설명.
 *  ★ 비어도 영역을 감추지 않는다 — '없음'을 적어 두어야 '안 그려진 것'과
 *    '그 기간에 없는 것'을 구분할 수 있다.
 *  ★ 카드 모양을 두 카드에 따로 두지 않는다. 한쪽만 고쳐져 어긋나는 일을 막는다.
 *  list: [{ when, title, desc, what, url }] · url 이 있으면 제목이 링크가 된다. */
function evPanelHtml(title, list, emptyText) {
  const body = (list && list.length)
    ? '<div class="ii-ev__row">' + list.map((e) => {
      const t = escapeHtml(e.title);
      const head = e.url
        ? '<a class="ii-ev__t" href="' + escapeHtml(e.url) + '" target="_blank" rel="noopener noreferrer">' + t + '</a>'
        : '<b class="ii-ev__t">' + t + '</b>';
      /* 기간이 있으면 눌러서 그래프에 표시할 수 있다(ICIS) */
      const pick = e.from
        ? ' data-evfrom="' + escapeHtml(e.from) + '" data-evto="' + escapeHtml(e.to || e.from)
          + '" data-evtitle="' + escapeHtml(e.title) + '" role="button" tabindex="0"'
        : '';
      return '<div class="ii-ev__c' + (e.from ? ' is-pick' : '') + (e.on ? ' is-on' : '') + '"'
        + pick + (e.on ? ' aria-pressed="true"' : '')
        + (e.what ? ' title="' + escapeHtml(e.what) + '"' : '') + '>'
        + '<span class="ii-ev__d">' + escapeHtml(e.when) + '</span>'
        + head
        + (e.desc ? '<span class="ii-ev__s">' + escapeHtml(e.desc) + '</span>' : '')
        + '</div>';
    }).join('') + '</div>'
    : '<div class="ii-ev__empty">' + escapeHtml(emptyText) + '</div>';
  return '<div class="ii-panel ii-ev">'
    + '<h3 class="subhead ii-h">' + escapeHtml(title) + '</h3>' + body + '</div>';
}

/** 주요 이슈 한 장을 누르면 그 사건이 있던 '해'를 그래프 위에 칠한다.
 *  ★ 확대하지 않는다 — 축과 보는 기간은 그대로 두고, 그 해에 해당하는 칸만
 *    옅게 칠하고 사건이 시작된 달에 세로 점선과 제목을 단다.
 *  ★ 같은 카드를 다시 누르면 지운다. */
function iiShowEventYear(fig, card) {
  const svg = fig.querySelector('.icis-svg');
  const c = _icisChart;
  if (!svg || !c || !c.geom) return;
  const hl = svg.querySelector('.ii-evhl'), ln = svg.querySelector('.ii-evln');
  const tx = svg.querySelector('.ii-evtx');
  const was = card.classList.contains('is-on');
  fig.querySelectorAll('.ii-ev__c.is-on').forEach((x) => x.classList.remove('is-on'));
  if (was) { svg.classList.remove('is-evhl'); return; }

  const from = card.getAttribute('data-evfrom'), to = card.getAttribute('data-evto') || from;
  const y0 = from.slice(0, 4), y1 = to.slice(0, 4);
  const ps = c.periods.slice(0, c.extFrom || c.periods.length);
  const idx = [];
  ps.forEach((p, i) => { const y = p.slice(0, 4); if (y >= y0 && y <= y1) idx.push(i); });
  if (!idx.length) return;                    // 보이는 기간 밖 — 칠할 곳이 없다
  const X = c.geom.X;
  const step = ps.length > 1 ? (X(1) - X(0)) : 0;
  const a = X(idx[0]) - step / 2, b = X(idx[idx.length - 1]) + step / 2;
  const left = Math.max(c.geom.padL, a);
  hl.setAttribute('x', left.toFixed(1));
  hl.setAttribute('width', Math.max(0, b - left).toFixed(1));
  /* 사건이 시작된 달 — 그 달이 보이면 세로 점선, 아니면 칠한 칸의 왼쪽 끝 */
  let k = ps.indexOf(from.slice(0, 7));
  if (k < 0) k = idx[0];
  const lx = X(k);
  ln.setAttribute('x1', lx.toFixed(1)); ln.setAttribute('x2', lx.toFixed(1));
  const nearR = lx > c.geom.W - 160;
  tx.setAttribute('x', (nearR ? lx - 5 : lx + 5).toFixed(1));
  tx.setAttribute('text-anchor', nearR ? 'end' : 'start');
  tx.textContent = (y0 === y1 ? y0 + '년' : y0 + '~' + y1 + '년') + ' · '
    + (card.getAttribute('data-evtitle') || '');
  svg.classList.add('is-evhl');
  card.classList.add('is-on');
}

/** 스폰지 주원료 — 주요 이슈 */
function iiEventsPanel(periods) {
  return evPanelHtml('주요 이슈', iiEventList(periods), '해당 기간 주요 이슈 없음');
}

function msEventsSvg(key, keys, X, padT, plotH, W) {
  const info = msFor(key);
  return vizEventsSvg((info && Array.isArray(info.events)) ? info.events : [],
    keys, X, padT, plotH, W);
}

/** 변곡점 마커 — 이벤트 배열을 직접 받는다.
 *  ★ 부문마다 이벤트 목록이 달라지는 KOIMA 가 이 형태로 쓴다.
 *  ★ e.ref === true 면 '참고용'이라 옅은 빈 원으로 그려 눈으로도 구분되게 한다.
 *    (ref 가 없는 기존 위젯의 출력은 예전과 한 글자도 다르지 않다) */
function vizEventsSvg(evs, keys, X, padT, plotH, W) {
  if (!evs.length || !keys || keys.length < 2) return '';
  const FS = 7.5, GAP = 5, ROWS = [13, 22];   // 라벨을 얹을 줄(마커 점 기준 아래로)

  // ① 그릴 수 있는 것만 골라 x 순서로 세운다
  const items = evs.map((e) => {
    const fi = msFracIndex(keys, e.date);
    if (fi == null) return null;
    const x = X(fi);
    if (!isFinite(x)) return null;
    const label = String(e.label || '');
    const tw = vizTextW(label, FS);
    const anchor = (x < 60) ? 'start' : ((x > W - 60) ? 'end' : 'middle');
    const x0 = anchor === 'start' ? x : (anchor === 'end' ? x - tw : x - tw / 2);
    return { e: e, x: x, label: label, anchor: anchor, x0: x0, x1: x0 + tw };
  }).filter(Boolean).sort((a, b) => a.x0 - b.x0);
  if (!items.length) return '';

  // ② 줄 배정 — 앞 라벨과 겹치면 다음 줄로 내린다. 두 줄로도 안 되면 라벨만 뺀다
  //    (마커 선·점은 남겨 위치는 계속 보이게 한다).
  //    ★ 예전에는 모두 한 줄에 찍어 가까운 두 이벤트의 이름이 붙어 보였다.
  const rowEnd = ROWS.map(() => -Infinity);
  items.forEach((it) => {
    it.row = -1;
    for (let r = 0; r < ROWS.length; r += 1) {
      if (it.x0 >= rowEnd[r] + GAP) { it.row = r; rowEnd[r] = it.x1; break; }
    }
  });

  const out = items.map((it) => {
    const y0 = padT, y1 = padT + plotH;
    const label = (it.row >= 0)
      ? '<text pointer-events="none" x="' + it.x.toFixed(1) + '" y="' + (y0 + ROWS[it.row]).toFixed(1) + '"'
        + ' text-anchor="' + it.anchor + '" font-size="' + FS + '" font-weight="700"'
        + ' paint-order="stroke" stroke="var(--surface-1)" stroke-width="2.5"'
        + ' fill="var(--ink)">' + escapeHtml(it.label) + '</text>'
      : '';
    return '<g class="ms-ev" tabindex="0"'
      + ' data-label="' + escapeHtml(it.label) + '"'
      + (it.e.what ? ' data-what="' + escapeHtml(it.e.what) + '"' : '')
      + ' data-detail="' + escapeHtml(it.e.detail || '') + '"'
      + ' data-date="' + escapeHtml(it.e.date || '') + '">'
      + '<line pointer-events="none" x1="' + it.x.toFixed(1) + '" y1="' + y0 + '" x2="' + it.x.toFixed(1) + '" y2="' + y1.toFixed(1) + '"'
      + ' stroke="var(--amber)" stroke-width="1" stroke-dasharray="2 2" opacity="' + (it.e.ref ? '.3' : '.6') + '"/>'
      + (it.e.ref
        ? '<circle pointer-events="none" cx="' + it.x.toFixed(1) + '" cy="' + (y0 + 2).toFixed(1) + '" r="2.4" fill="var(--surface-1)" stroke="var(--amber)" stroke-width="1.2"/>'
        : '<circle pointer-events="none" cx="' + it.x.toFixed(1) + '" cy="' + (y0 + 2).toFixed(1) + '" r="2.6" fill="var(--amber)"/>')
      + label
      + '<rect class="ms-ev__hit" x="' + (it.x - 7).toFixed(1) + '" y="' + y0 + '" width="14" height="' + plotH.toFixed(1) + '" fill="transparent"/>'
      + '</g>';
  }).join('');
  return out ? '<g class="ms-evs">' + out + '</g>' : '';
}

/* ── 변곡점 툴팁 — 화면에 하나만 두고 돌려 쓴다 ──────────────────────────
   각 차트가 이미 쓰고 있는 .viz-tooltip 과 섞이지 않도록 별도 요소를 쓴다. */
let _msTipEl = null;

function msTip() {
  if (_msTipEl && _msTipEl.isConnected) return _msTipEl;
  const el = document.createElement('div');
  el.className = 'ms-evtip';
  el.setAttribute('role', 'tooltip');
  document.body.appendChild(el);
  _msTipEl = el;
  return el;
}

function msTipShow(g) {
  const el = msTip();
  const label = g.getAttribute('data-label') || '';
  const detail = g.getAttribute('data-detail') || '';
  const date = g.getAttribute('data-date') || '';
  /* ★ 사건 이름만으로는 무슨 말인지 모르는 것이 있다('얼라이언스 재편' 등).
     JSON 의 what 에 한 줄 풀이를 적어 두면 여기 먼저 보여 준다. */
  const what = g.getAttribute('data-what') || '';
  el.innerHTML = '<div class="ms-evtip__h">' + escapeHtml(label) + '</div>'
    + (date ? '<div class="ms-evtip__d">' + escapeHtml(date) + '</div>' : '')
    + (what ? '<div class="ms-evtip__w">' + escapeHtml(what) + '</div>' : '')
    + (detail ? '<div class="ms-evtip__b">' + escapeHtml(detail) + '</div>' : '');
  el.classList.add('is-on');
  const r = g.getBoundingClientRect();
  // 화면 밖으로 나가지 않게 좌우를 물린다
  const w = el.offsetWidth || 220;
  let left = r.left + r.width / 2 - w / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  const top = r.top - el.offsetHeight - 8;
  el.style.left = left + 'px';
  el.style.top = (top < 8 ? r.bottom + 8 : top) + 'px';
}

function msTipHide() {
  if (_msTipEl) _msTipEl.classList.remove('is-on');
}

/** 마커 후킹 — 마우스오버·포커스·탭(모바일) 모두 같은 툴팁을 쓴다.
 *  재렌더로 SVG 가 새로 그려져도 되도록 위임(delegation)으로 한 번만 건다. */
let _msWired = false;

function msWireEvents(root) {
  if (!root || _msWired) return;
  _msWired = true;
  const find = (e) => (e.target && e.target.closest ? e.target.closest('.ms-ev') : null);
  root.addEventListener('mouseover', (e) => { const g = find(e); if (g) msTipShow(g); });
  root.addEventListener('mouseout', (e) => { if (find(e)) msTipHide(); });
  root.addEventListener('focusin', (e) => { const g = find(e); if (g) msTipShow(g); });
  root.addEventListener('focusout', (e) => { if (find(e)) msTipHide(); });
  root.addEventListener('click', (e) => {
    const g = find(e);
    if (g) msTipShow(g); else msTipHide();
  });
  window.addEventListener('scroll', msTipHide, { passive: true });
}

/* ── 요인 해설 2단 ───────────────────────────────────────────────────── */

/** 단기 요인 + 갱신 캡션. 해설이 없으면 ''(빈 칸을 만들지 않는다).
 *  ★ '구조적 요인' 칸은 내렸다 — 두 칸 중 왼쪽만 쓰던 structural_factor 를
 *    더는 그리지 않는다. 남은 한 칸이 폭을 다 쓰도록 .ms-factors__cols 는
 *    1열이다.
 *  ★ JSON 의 structural_factor 값은 지우지 않았다. 되살리려면 아래 col() 을
 *    한 번 더 부르고 CSS 를 2열로 되돌리면 된다. */
function msFactorsHtml(key) {
  const d = msFor(key);
  if (!d) return '';
  const sh = String(d.short_term_factor || '').trim();
  if (!sh) return '';
  const upd = (_msData && _msData.updated) ? String(_msData.updated) : null;
  const col = (h, t) => (t ? '<div class="ms-factor"><div class="ms-factor__h">' + escapeHtml(h)
    + '</div><p class="ms-factor__b">' + escapeHtml(t) + '</p></div>' : '');
  return '<div class="ms-factors">'
    + '<div class="ms-factors__cols">' + col('단기 요인', sh) + '</div>'
    + '<div class="ms-factors__cap">시황 해설은 주기적으로 갱신됩니다'
    + (upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : '') + '</div>'
    + '</div>';
}

/* ── 위젯별 '대표 계열' — 배지는 이 계열 하나로 계산한다 ──────────────────
   ★ 여러 계열을 평균 내지 않는다. 없는 합성지수를 만드는 셈이 되기 때문이다.
     대신 어느 계열로 쟀는지 배지 옆에 그대로 적는다. */

/** 국제유가(원유·제품) — 월별 전 구간에서 고른 유종/제품 하나. */
function msPtsPetro(data, key) {
  const rows = (data && data.terms && data.terms.m && data.terms.m.rows) || [];
  return rows.map((r) => ({ k: r.period, v: r[key] })).filter((x) => x.v != null);
}

/** 해상 정시성 — 전 연도를 이어 붙인 월별 정시율. */
function msPtsSr() {
  const ys = Object.keys((_srData && _srData.years) || {}).sort();
  return srFlatten(ys).map((p) => ({ k: p.ym, v: p.v }));
}

/* ══ ICIS 시황 패널 ══════════════════════════════════════════════════════
   가격 추이 + 추세 연장(차트 · 히스토리 이벤트를 마커로 얹는다)
   ① 원자재별 변동요인   ② 시사점·의사결정 포인트   원료 용어 설명   다음 달 전망
   ★ 예전에 있던 '최신값 KPI 줄'·'단기 요인 상자'·'히스토리 이벤트 목록'·
     '단기·중기 전망'은 내렸다. 최신값은 ①이 같은 숫자를 더 자세히 보여 주고,
     히스토리는 차트 위 마커가 값의 움직임과 함께 보여 준다.
     함수는 남겨 뒀으니 되살리려면 renderIcisSection 에서 다시 부르면 된다.

   ★★ 추세 연장은 '예측 모델'이 아니다. 최근 3개월 이동평균의 기울기를 그대로
     3개월 늘려 그은 직선일 뿐이며, 화면에도 그렇게 적는다. 수요·공급이나 지정학
     변수를 넣지 않았으므로 실제 시장 전망으로 읽히면 안 된다.
   ★ 해설 문구·타임라인·시사점은 public/data/icis-insights.json 한 곳에서만 온다. */
const II_DATA_URL = 'public/data/icis-insights.json';
let _iiData = null;

const II_EXT_MONTHS = 3;   // 몇 개월을 늘려 그을지
const II_MA_WIN = 3;       // 이동평균 창(개월)
const II_SLOPE_WIN = 6;    // 기울기를 잴 이동평균 구간(개월)

/** 해설 데이터 로드. 실패해도 차트·배지는 그대로 나온다. */
async function fetchIcisInsights() {
  try {
    const res = await fetch(II_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _iiData = d;
  } catch (e) {
    _iiData = null;
    console.warn('[icis-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 'YYYY-MM' 에 n개월 더하기 */
function iiAddMonth(ym, n) {
  const y = Number(String(ym).slice(0, 4)), m = Number(String(ym).slice(5, 7));
  const t = y * 12 + (m - 1) + n;
  return String(Math.floor(t / 12)) + '-' + String((t % 12) + 1).padStart(2, '0');
}

/** 최근 II_SLOPE_WIN 개 이동평균에 최소제곱 직선을 맞춘다.
 *  { slope: 월당 변화량, sd: 그 직선에서 벗어난 정도 } · 관측치가 모자라면 null
 *  ★ sd 는 '원시 등락폭'이 아니라 '추세선이 얼마나 잘 맞았나(잔차)'다.
 *    원시 등락폭을 쓰면 2026년 급등장의 변동성이 그대로 반영돼 띠가 실측값의
 *    40% 가까이 벌어지고, 그만큼 y축이 늘어나 정작 실측 곡선이 눌려 보였다. */
/** 최근 win 개월 이동평균의 '마지막 값'.
 *  ★ 지금은 부르는 곳이 없다 — 추세 연장 설명 상자에서 쓰던 값이다. */
function iiMaLast(vals, win) {
  const v = (vals || []).filter((x) => x != null && isFinite(x));
  const w = win || II_MA_WIN;
  if (v.length < w) return null;
  let s2 = 0;
  for (let k = 0; k < w; k += 1) s2 += v[v.length - 1 - k];
  return s2 / w;
}

function iiFit(vals) {
  const v = (vals || []).filter((x) => x != null && isFinite(x));
  if (v.length < II_MA_WIN + II_SLOPE_WIN - 1) return null;
  const ma = [];
  for (let i = II_MA_WIN - 1; i < v.length; i += 1) {
    let s = 0;
    for (let k = 0; k < II_MA_WIN; k += 1) s += v[i - k];
    ma.push(s / II_MA_WIN);
  }
  const w = ma.slice(-II_SLOPE_WIN);
  if (w.length < II_SLOPE_WIN) return null;
  const n = w.length, xm = (n - 1) / 2;
  const ym = w.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  w.forEach((y, i) => { num += (i - xm) * (y - ym); den += (i - xm) * (i - xm); });
  if (!den) return null;
  const slope = num / den;
  const b = ym - slope * xm;
  let q = 0;
  w.forEach((y, i) => { const r = y - (slope * i + b); q += r * r; });
  return { slope: slope, sd: Math.sqrt(q / n) };
}

/** 추세 연장. { periods:[3개], byKey:{PPG:{values,band,base,slope}} } · 못 내면 null
 *  ★ 화면에 보이는 구간이 데이터의 마지막까지 닿아 있을 때만 낸다 — 2023년만 보는
 *    화면에 2027년을 그려 넣지 않기 위해서다. */
function iiExtend(viewPeriods) {
  const P = ICIS_DATA.periods;
  if (!P.length || !viewPeriods.length) return null;
  if (viewPeriods[viewPeriods.length - 1] !== P[P.length - 1]) return null;
  const periods = [];
  for (let k = 1; k <= II_EXT_MONTHS; k += 1) periods.push(iiAddMonth(P[P.length - 1], k));
  const byKey = {};
  ICIS_SERIES.forEach((s) => {
    const vals = ICIS_DATA[s.key] || [];
    const fit = iiFit(vals);
    const live = vals.filter((x) => x != null && isFinite(x));
    if (!fit || !live.length) return;
    const base = live[live.length - 1], slope = fit.slope;
    const sd = fit.sd || 0;
    const values = [], band = [];
    for (let k = 1; k <= II_EXT_MONTHS; k += 1) {
      const v = Math.max(0, base + slope * k);
      values.push(v);
      const w = sd * Math.sqrt(k);        // 걸음이 쌓일수록 넓어지는 띠
      band.push({ lo: Math.max(0, v - w), hi: v + w });
    }
    byKey[s.key] = { values: values, band: band, base: base, slope: slope };
  });
  return Object.keys(byKey).length ? { periods: periods, byKey: byKey } : null;
}

/** 추세 연장 기준 3개월 변화율(%) — 없으면 null */
function iiExtPct(ext, key) {
  const e = ext && ext.byKey[key];
  if (!e || !e.base) return null;
  return ((e.values[e.values.length - 1] - e.base) / Math.abs(e.base)) * 100;
}

/** 등락률 → 말로. 폭에 따라 표현만 달리한다(원인은 말하지 않는다). */
function iiWord(p) {
  if (p == null) return '판단 보류';
  const a = Math.abs(p);
  if (a < 2) return '보합권';
  if (a < 6) return p > 0 ? '완만한 상승' : '완만한 하락';
  return p > 0 ? '뚜렷한 상승' : '뚜렷한 하락';
}

/** 등락률 배지 색 — 오르면 빨강 · 내리면 파랑 (다른 카드와 같은 규칙) */
function iiCls(p) {
  if (p == null) return 'na';
  return p > 0.05 ? 'up' : (p < -0.05 ? 'down' : 'flat');
}

function iiPct(p) {
  if (p == null) return '—';
  return (p > 0.05 ? '▲ +' : (p < -0.05 ? '▼ ' : '')) + p.toFixed(1) + '%';
}

/** 원료의 최근값·전월비·전년비. 값이 없으면 null 로 둔다(지어내지 않는다). */
function iiStat(key) {
  const P = ICIS_DATA.periods, V = ICIS_DATA[key] || [];
  const idx = [];
  V.forEach((v, i) => { if (v != null && isFinite(v)) idx.push(i); });
  if (!idx.length) return null;
  const i = idx[idx.length - 1];
  const at = (back) => {
    const j = i - back;
    return (j >= 0 && V[j] != null && isFinite(V[j])) ? V[j] : null;
  };
  const chg = (prev) => (prev ? ((V[i] - prev) / Math.abs(prev)) * 100 : null);
  return { period: P[i], value: V[i], mom: chg(at(1)), yoy: chg(at(12)) };
}

/* ── ② 원자재별 변동요인 카드 4개 ──────────────────────────────────────── */
function iiMaterialCards() {
  const info = (_iiData && _iiData.materials) || {};
  const cards = ICIS_SERIES.map((s) => {
    const st = iiStat(s.key);
    if (!st) return '';
    const m = info[s.key] || {};
    const krw = (_matUsdKrw != null) ? fmtKrwShort(st.value * _matUsdKrw) + '/톤' : null;
    return `<div class="ii-mat" style="--ii-c:${s.color}" data-k="${escapeHtml(s.key)}" role="button" tabindex="0" aria-pressed="${_iiPick === s.key}">
      <div class="ii-mat__top">
        <span class="ii-mat__icon" aria-hidden="true">${escapeHtml(m.icon || '•')}</span>
        <span class="ii-mat__key">${escapeHtml(s.key)}</span>
        ${m.role ? `<span class="ii-mat__role">${escapeHtml(m.role)}</span>` : ''}
      </div>
      <div class="ii-mat__val">${Math.round(st.value).toLocaleString('en-US')}<span class="ii-mat__unit">USD/톤</span></div>
      ${krw ? `<div class="ii-mat__krw">≈ ${escapeHtml(krw)}</div>` : ''}
      <div class="ii-mat__chg">
        <span class="ii-mat__lbl">전월비</span>
        <span class="ms-badge__val ${iiCls(st.mom)}">${iiPct(st.mom)}</span>
        <span class="ii-mat__asof">${escapeHtml(st.period)}</span>
      </div>
      ${m.reason ? `<p class="ii-mat__why">${escapeHtml(m.reason)}</p>` : ''}
    </div>`;
  }).join('');
  if (!cards) return '';
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">원자재별 변동요인<span class="ii-h__sub">(시장가격 추이)</span></h3>
    <div class="ii-mats">${cards}</div>
  </div>`;
}

/* ── ③ 히스토리 이벤트 타임라인 ────────────────────────────────────────── */
function iiTimeline() {
  const list = (_iiData && Array.isArray(_iiData.timeline)) ? _iiData.timeline : [];
  if (!list.length) return '';
  const items = list.map((e) => `<li class="ii-tl__item">
      <span class="ii-tl__dot" aria-hidden="true"></span>
      <span class="ii-tl__date">${escapeHtml(e.date || '')}</span>
      <span class="ii-tl__body">
        <span class="ii-tl__event">${escapeHtml(e.event || '')}</span>
        ${e.impact ? `<span class="ii-tl__impact">${escapeHtml(e.impact)}</span>` : ''}
      </span>
    </li>`).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">③ 히스토리 이벤트</h3>
    <ol class="ii-tl">${items}</ol>
  </div>`;
}

/* ── ④ 단기·중기 전망 ──────────────────────────────────────────────────
   ★ 문장을 지어내지 않는다. 단기는 ①의 추세 연장 값을, 중기는 실측 12개월
     변화와 5년 범위 안 위치를 그대로 말로 옮긴 것이다. */
function iiSpark(key, color, ext) {
  const V = ICIS_DATA[key] || [];
  const hist = V.slice(-12).filter((v) => v != null && isFinite(v));
  const e = ext && ext.byKey[key];
  const proj = e ? e.values : [];
  const all = hist.concat(proj);
  if (all.length < 3) return '';
  const W = 132, H = 34, pad = 2;
  const mn = Math.min(...all), mx = Math.max(...all);
  const X = (i) => pad + (i / (all.length - 1)) * (W - pad * 2);
  const Y = (v) => pad + (1 - (v - mn) / ((mx - mn) || 1)) * (H - pad * 2);
  const line = (arr, from) => arr.map((v, i) =>
    `${i ? 'L' : 'M'}${X(from + i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  const solid = line(hist, 0);
  const dash = proj.length ? line([hist[hist.length - 1]].concat(proj), hist.length - 1) : '';
  return `<svg class="ii-spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img"
      aria-label="${escapeHtml(key)} 최근 12개월과 추세 연장">
    <path d="${solid}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/>
    ${dash ? `<path d="${dash}" fill="none" stroke="${color}" stroke-width="1.6"
      stroke-dasharray="3 3" opacity=".75"/>` : ''}
    ${proj.length ? `<circle cx="${X(all.length - 1).toFixed(1)}" cy="${Y(all[all.length - 1]).toFixed(1)}"
      r="2" fill="var(--surface-1)" stroke="${color}" stroke-width="1.4"/>` : ''}
  </svg>`;
}

/** 중기 = 실측 12개월 변화 + 최근 5년 범위 안에서의 위치 */
function iiMidText(key) {
  const st = iiStat(key);
  if (!st) return null;
  const V = (ICIS_DATA[key] || []).slice(-60).filter((v) => v != null && isFinite(v));
  let pos = null;
  if (V.length >= 12) {
    const mn = Math.min(...V), mx = Math.max(...V);
    if (mx > mn) pos = Math.round(((st.value - mn) / (mx - mn)) * 100);
  }
  const parts = [];
  parts.push(st.yoy == null ? '전년 자료 없음'
    : '최근 12개월 ' + (st.yoy > 0 ? '+' : '') + st.yoy.toFixed(1) + '%');
  if (pos != null) parts.push('최근 5년 범위의 ' + pos + '% 지점');
  return parts.join(' · ');
}

function iiOutlook(ext) {
  const rows = ICIS_SERIES.map((s) => {
    const st = iiStat(s.key);
    if (!st) return '';
    const p = iiExtPct(ext, s.key);
    const mid = iiMidText(s.key);
    return `<div class="ii-ol" style="--ii-c:${s.color}">
      <div class="ii-ol__head">
        <span class="ii-ol__key">${escapeHtml(s.key)}</span>
        ${iiSpark(s.key, s.color, ext)}
      </div>
      <div class="ii-ol__line"><span class="ii-ol__lbl">단기</span>
        <span class="ii-ol__txt">${p == null ? '추세를 잴 관측치가 모자랍니다'
          : `3개월 추세 연장 <b class="ms-badge__val ${iiCls(p)}">${iiPct(p)}</b> — ${escapeHtml(iiWord(p))}`}</span></div>
      <div class="ii-ol__line"><span class="ii-ol__lbl">중기</span>
        <span class="ii-ol__txt">${mid ? escapeHtml(mid) : '판단할 관측치가 모자랍니다'}</span></div>
    </div>`;
  }).join('');
  if (!rows) return '';
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">④ 단기 · 중기 전망</h3>
    <div class="ii-ols">${rows}</div>
    <div class="ii-cap">단기는 ①의 추세 연장값, 중기는 실측 12개월 변화와 최근 5년 범위 안 위치를
      그대로 옮긴 것입니다. 시장 전망이 아닙니다.</div>
  </div>`;
}

/* ── ⑥ 시사점 및 의사결정 포인트 (3열) ────────────────────────────────── */
/* ── ⑥ 카드 본문 강조 ────────────────────────────────────────────────────
   세 가지를 굵게 칠한다.
     · 원자재명(PPG·TDI·MDI·PO·폴리올 …) — 목록이 정해져 있어 자동으로 잡는다
     · 수치·비율(%, USD/톤, 만 원/톤) — 나중에 실제 수치가 들어와도 자동으로 걸린다
     · 판단 키워드 — 문장마다 다르므로 JSON 에서 **별표**로 지정한다
   ★ escapeHtml 을 먼저 걸고, 그 뒤에는 '태그 밖의 글자'만 손댄다 —
     방금 넣은 <b> 태그 안을 다시 치환해 태그가 깨지는 일이 없게. */
const II_MATS = 'PPG|TDI|MDI|PO';
const II_WORDS = ['폴리올', '이소시아네이트', '폴리우레탄 폼', '컴포트 레이어'];

function iiEmph(text) {
  const esc = escapeHtml(String(text || ''));
  // **판단 키워드** 를 기준으로 자른다. 홀수 조각이 지정된 키워드다.
  // ★ 지정 키워드 '안'은 다시 훑지 않는다 — 이미 통째로 강조돼 있어서,
  //   그 안의 숫자를 또 감싸면 <b> 가 겹친다(예: **56~59%**).
  return esc.split(/\*\*([^*]+)\*\*/).map((seg, i) => {
    if (i % 2) return '<b class="ii-k">' + seg + '</b>';
    return seg.split(/(<[^>]+>)/).map((t) => {
      if (t.charAt(0) === '<') return t;
      let s = t.replace(/([+-]?\d[\d,]*(?:\.\d+)?\s*(?:%p|%|USD\/톤|만\s*원\/톤))/g,
        '<b class="ii-k">$1</b>');
      // 영문 원자재 약어 — 앞뒤가 영문이면 잡지 않는다(단어 경계)
      s = s.replace(new RegExp('(^|[^A-Za-z])(' + II_MATS + ')(?![A-Za-z])', 'g'),
        '$1<b class="ii-k">$2</b>');
      II_WORDS.forEach((w) => { s = s.split(w).join('<b class="ii-k">' + w + '</b>'); });
      return s;
    }).join('');
  }).join('');
}

/* 카드 톤 — 주의(주황) · 검토(파랑) · 실행(녹색). 아이콘도 같은 색을 쓴다. */
const II_TONES = {
  // 단기 대응 — 빨강(브랜드 accent). 시계 아이콘으로 '시간이 촉박함'을 나타낸다.
  risk: { cls: 'risk', icon: '<circle cx="12" cy="12" r="9"/><path d="M12 7.2V12l3.4 2.1"/>' },
  warn: { cls: 'warn', icon: '<path d="M12 3 2.5 20h19L12 3Z"/><path d="M12 10v4"/><path d="M12 17.4v.2"/>' },
  info: { cls: 'info', icon: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>' },
  act: { cls: 'act', icon: '<circle cx="12" cy="12" r="9"/><path d="m8.2 12.3 2.6 2.6 5-5.2"/>' },
};

function iiImpIcon(tone) {
  const t = II_TONES[tone];
  if (!t) return '';
  return '<svg class="ii-imp__ico" viewBox="0 0 24 24" width="15" height="15" fill="none"'
    + ' stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'
    + ' aria-hidden="true">' + t.icon + '</svg>';
}

function iiImplications() {
  const im = (_iiData && _iiData.implications) || null;
  if (!im) return '';
  const col = (h, t, tone) => (t ? `<div class="ii-imp ii-imp--${tone}">
      <div class="ii-imp__h">${iiImpIcon(tone)}${escapeHtml(h)}</div>
      <p class="ii-imp__b">${iiEmph(t)}</p></div>` : '');
  const cols = col('주요 시사점', im.key_takeaway, 'warn')
    + col('검토 필요 사항', im.review_needed, 'info')
    + col('의사결정 활용 예시', im.decision_example, 'act');
  if (!cols) return '';
  const upd = (_iiData && _iiData.updated) ? String(_iiData.updated) : null;
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">② 시사점 및 의사결정 포인트</h3>
    <div class="ii-imps">${cols}</div>
    ${im.note ? `<div class="ii-cap">${escapeHtml(im.note)}</div>` : ''}
    <div class="ii-cap">시황 해설은 주기적으로 갱신됩니다${upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : ''}</div>
  </div>`;
}

/* ── 위젯 헤더 공용 요약 4박스 ────────────────────────────────────────────
   해상 정시성 위젯의 .sr-sum / sriBox() 를 그대로 재사용한다 —
   새 컴포넌트를 만들면 같은 자리에 두 가지 모양이 다시 생긴다. */

/** [{label, val, sub, cls}] → 요약 박스 줄. 빈 배열이면 ''(빈 껍데기를 남기지 않는다) */
function matSum(boxes) {
  const cells = (boxes || []).filter(Boolean)
    .map((b) => sriBox(b.label, b.val, b.cls || '', b.sub || '')).join('');
  return cells ? '<div class="sr-sum">' + cells + '</div>' : '';
}

/** 시계열 한 줄에서 최근값·전월비·전년비·12개월 평균을 뽑는다. 없으면 null */
function matStat(pts) {
  const p = (pts || []).filter((x) => x && x.v != null && isFinite(x.v));
  if (p.length < 2) return null;
  const m = msMonthly(p);
  const last = m[m.length - 1];
  const mom = msChangeAt(m, 1), yoy = msChangeAt(m, 12);
  const win = m.slice(-12).map((x) => x.v).filter((v) => v != null && isFinite(v));
  return {
    ym: last.ym, v: last.v,
    mom: mom ? mom.pct : null, yoy: yoy ? yoy.pct : null,
    avg: win.length ? win.reduce((a, b) => a + b, 0) / win.length : null,
  };
}

/** 등락률 한 조각 — 부호를 반드시 남긴다(음수가 '▼ 10.01%' 처럼 보이지 않게) */
function matPct(pct, digits) {
  if (pct == null || !isFinite(pct)) return '—';
  const icon = pct > 0.05 ? '▲ ' : (pct < -0.05 ? '▼ ' : '');
  return icon + (pct > 0 ? '+' : '') + pct.toFixed(digits == null ? 1 : digits) + '%';
}

/** 등락률 배지 — 박스의 값 칸이나 보조줄에 그대로 넣는다 */
function matBadge(pct, digits) {
  return '<span class="ms-badge__val ' + iiCls(pct) + '">' + matPct(pct, digits) + '</span>';
}

/** 등락률을 박스 보조줄에 넣을 모양으로 (해상 정시성 박스와 같은 표기) */
function matChg(label, pct) {
  return (label ? escapeHtml(label) + ' ' : '') + '<b class="ms-badge__val ' + iiCls(pct) + '">'
    + matPct(pct) + '</b>';
}

/** 값 + 작은 단위 표기 */
function matVal(v, unit, digits) {
  if (v == null || !isFinite(v)) return '—';
  const n = Number(v).toLocaleString('en-US', {
    minimumFractionDigits: digits || 0, maximumFractionDigits: digits || 0 });
  return escapeHtml(n) + (unit ? '<span class="sr-sum__u">' + escapeHtml(unit) + '</span>' : '');
}

/** 품목 여러 개를 한 박스씩 — ICIS·국제유가처럼 계열이 여럿인 위젯용 */
function matSeriesBoxes(items, unit, digits, krwUnit) {
  return matSum((items || []).map((it) => {
    const s = matStat(it.pts);
    if (!s) return null;
    // krwUnit 을 주면 값 아래에 원화 환산을 한 줄 더 붙인다(달러 표기 위젯용)
    const krw = krwUnit ? krwOf(s.v, krwUnit) : '';
    return {
      label: it.label,
      val: matVal(s.v, unit, digits)
        + (krw ? '<span class="sr-sum__krw">' + escapeHtml(krw) + '</span>' : ''),
      sub: escapeHtml(s.ym) + ' · ' + matChg('전월비', s.mom),
    };
  }));
}

/** ICIS 배너의 '업데이트 기준' — 지수의 실제 최신 데이터 월(ICIS_DATA 마지막 period) */
function icisHeroDay() {
  return ICIS_DATA.periods[ICIS_DATA.periods.length - 1] || '';
}

/** 스폰지 주원료 시황(ICIS Asia) 카드 — 연도 툴바 → 연도 선택 시 그래프 */
function renderIcisHtml() {
  // 연도 칩은 데이터(ICIS_DATA.periods)에서 뽑는다 — 하드코딩 배열이 아니라서
  // 나중에 2027 데이터가 추가되면 2027 칩이 자동으로 생긴다.
  const icisYears = Array.from(new Set(ICIS_DATA.periods.map((p) => p.slice(0, 4)))).sort();
  const years = icisYears.concat(['all']);
  // 데이터가 비면 칩을 그리지 않는다(빈 툴바가 남아 레이아웃이 뜨는 것 방지).
  const toolbar = icisYears.length
    ? `<div class="icis-years">${years.map((y) =>
      `<button class="icis-year${y === _matYear ? ' is-active' : ''}" data-year="${y}">${y === 'all' ? '전체' : y}</button>`).join('')}</div>`
    : '';

  /* 요약 4박스 — 원료마다 한 칸. 값 자체는 연도와 무관하게 전 구간에서 계산한다
     (전년비를 재려면 12개월이 필요하다). 해상 정시성 위젯과 같은 .sr-sum 을 쓴다.
     ★ 다만 '보여주는' 것은 연도 버튼을 누른 뒤다 — 섹션 공통 규칙(1차 필터를
       직접 고르기 전에는 요약박스까지 아무것도 내지 않는다). */
  /* ★ 더 이상 화면에 내보내지 않는다 — 바로 아래 '원자재별 변동요인' 카드가
     같은 네 숫자(PPG·TDI·MDI·PO)에 원화 환산과 한 줄 설명까지 얹어 보여 준다.
     되살리려면 아래 템플릿의 toolbar 앞에 ${_matYear ? icisSum : ''} 를 넣으면 된다. */
  const icisSum = matSeriesBoxes(ICIS_SERIES.map((s) => ({
    label: s.key,
    pts: ICIS_DATA.periods.map((p, i) => ({ k: p, v: ICIS_DATA[s.key][i] }))
      .filter((x) => x.v != null),
  })), 'USD/톤');

  let body;
  if (!_matYear) {
    body = '<div class="icis-prompt">연도를 선택하세요</div>';
  } else {
    const { periods, series } = icisViewData(_matYear);
    // 추세 연장은 화면이 데이터 끝까지 닿아 있을 때만 만든다(iiExtend 안에서 판단).
    const ext = iiExtend(periods);
    /* ★ '원자재별 변동요인'을 차트보다 먼저 놓는다 — 네 원료의 현재 값과
       한 줄 설명을 먼저 보고 그 다음 추이를 보는 순서가 읽기 편하다.
       (예전에는 같은 숫자를 KPI 줄로 차트 위에 한 번, 이 카드로 차트 아래에
        한 번 보여 줬다. KPI 줄을 내리고 이 카드를 그 자리로 올린 것이다.) */
    body = iiMaterialCards()
      + vizUnitCap('USD/톤', 'USD') + buildIcisChart(periods, series, ext)
      /* ★ 예전 문구는 '이동평균의 기울기를 연장', '추세선에서 벗어난 정도로 잡은
         참고 범위' 처럼 계산 절차를 그대로 옮겨 적어 읽기 어려웠다.
         무엇을 보고 있는지만 남긴다 — 자세한 방법은 코드(iiExtend)에 있다. */
      /* ★ 뺀 것들 — 화면에서 겹치거나 값을 더해 주지 않던 블록이다.
         · icisLatest()      최신값 KPI 줄. 바로 아래 '원자재별 변동요인' 카드가
                             같은 네 숫자(PPG·TDI·MDI·PO)에 원화·설명까지 얹어
                             보여 줘서 같은 값을 두 번 읽게 했다.
         · msFactorsHtml()   '단기 요인' 상자.
         · iiTimeline()      '히스토리 이벤트' 목록 → 차트 아래 '주요 이슈'
                             카드로 옮겼다(iiEventsPanel). 한때 차트 위
                             마커로 찍었는데 라벨이 선·급등 띠와 겹쳐 읽기
                             어려워 아래로 내렸다.
         · iiOutlook(ext)    '단기·중기 전망'.
         · iiImplications()  '시사점 및 의사결정 포인트' 3열.
         지우지 않고 남겨 둔 함수들이라 되살리려면 여기에 다시 부르면 된다. */
      /* ★ '다음 달 전망'(renderIcisForecastHtml)은 내렸다. 차트 오른쪽 점선이
         이미 같은 성격의 추세 연장을 보여 주고 있어 겹쳤다.
         함수와 수집기(icis_forecast.py)는 그대로 두었으니 되살리려면 여기에
         + renderIcisForecastHtml() 만 다시 붙이면 된다. */
      + iiEventsPanel(periods)
      + icisTermsTable();
  }

  // 순수 추가: KOIMA 요약 한 줄을 맨 앞에 덧붙인다(데이터 없으면 '' → 기존 출력과 동일).
  // 배너의 '업데이트 기준'은 지수의 실제 최신 데이터 월(ICIS_DATA 마지막 period)
  const icisDay = icisHeroDay();
  /* ★ 화면에서 뺀 카드 — 해상 정시성 · 글로벌 컨테이너 운임지수 · 국제유가 동향 ·
     원자재 원가 부문별 지수(KOIMA, 맨 위 한 줄 요약 포함). 그리는 함수와 수집기·
     데이터는 그대로 두었다. 되살리려면 아래 템플릿에 호출을 다시 넣으면 된다:
       renderKoimaSummaryHtml() · renderScheduleReliabilityHtml() ·
       renderXsiHtml() · renderOilPricesHtml() · renderKoimaHtml() */
  return `<div class="viz-root viz-figure icis-figure">
    ${vizHero('flask', '스폰지 주원료 시황 (ICIS Asia)',
      'PPG·TDI·MDI·PO 월별 (USD/톤) → 원료의 월별 시장가격 추이를 보여주는 자료', icisDay,
      null, null, null, '시장가격 추이')}
    ${toolbar}
    ${body}
    <div class="viz-tooltip" id="icisTooltip"></div>
    <div class="comp-caption">출처: ICIS Asia</div>
  </div>`;
}

/* ── 원자재 동향 가지치기 ─────────────────────────────────────────────
   뿌리 하나('원자재 동향') → 카드 제목 그대로의 항목 → 고른 카드 하나.
   ★ 공용 트리 부품(treeNavHtml · .sf-tr*)을 그대로 쓰고 배치만 가로로 덮는다.
   ★ 주소(해시)는 쓰지 않는다 — setView() 가 메뉴 이름으로 덮어쓰는 자리라
     sessionStorage 에 기억한다(다른 트리와 같은 방식).
   ★ 뿌리를 접으면 카드도 닫힌다. 다시 펼치면 항목 버튼만 보이고, 항목을 눌러야
     카드가 나온다(예전 선택을 되살려 카드부터 띄우지 않는다). */
const MT_TREE_KEY = 'mtTree';
const MT_TREE_ROOT = 'mt';
const MT_TREE_HINT = '원자재 동향을 눌러 항목을 확인하세요';
const MT_TREE_EMPTY = '위에서 보고 싶은 항목을 선택하세요.';
let _mtTree = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(MT_TREE_KEY) || 'null');
    if (t && typeof t === 'object') return { open: t.open || null, pick: t.pick || null };
  } catch (e) { /* 기억 못 해도 화면은 그대로 뜬다 */ }
  return { open: null, pick: null };
})();
function mtTreeSave() {
  try { sessionStorage.setItem(MT_TREE_KEY, JSON.stringify(_mtTree)); } catch (e) { /* 무시 */ }
}
/** 더보기·통합 검색에서 들어올 때 — 펼치고 그 카드를 고른 채로 연다 */
function mtTreePick(id) {
  _mtTree.open = MT_TREE_ROOT; _mtTree.pick = id; mtTreeSave();
}

/* ── 경강선(스프링 선재) 시황 참고 ───────────────────────────────────────
   경강선만의 공개 시세는 없다(제조사 단가 비공개). 가까운 공개 지표 둘을 함께 보여 준다.
     · 한국 HS 7217(철·비합금강 선) 수출·수입 단가 — 한국무역협회 K-stat (US$/톤 = 금액÷중량)
     · 미국 생산자물가지수(PPI) 강선·탄소강선·와이어 스프링 — BLS
   데이터: public/data/steel-wire.json (steel_wire.py 가 수집). 값은 받은 것에서 계산만 한다. */
const SW_DATA_URL = 'public/data/steel-wire.json';
const SW_COLORS = ['#1f5fd6', '#e0392d', '#2a9d6f'];
let _swSel = { kr: null, us: null };   // 표에서 고른 선(없으면 전부)
document.addEventListener('click', (e) => {
  const r = e.target.closest && e.target.closest('[data-sw-key]');
  if (!r) return;
  const k = r.getAttribute('data-sw-key'), i = +r.getAttribute('data-sw-i');
  _swSel[k] = (_swSel[k] === i) ? null : i;     // 같은 행을 다시 누르면 전체 보기
  renderMaterial();
});
let _swData = null;   // {bls:[{id,name,months}], kr:[{flow,name,rows}], updatedAt} | {error}

async function fetchSteelWire() {
  try {
    const res = await fetch(SW_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    _swData = await res.json();
  } catch (e) {
    _swData = { error: (e && e.message) || String(e) };
    console.warn('[steel-wire] 로드 실패:', e);
  }
  renderMaterial();
}

function swSeries() {
  const d = _swData;
  if (!d || d.error) return { kr: [], us: [] };
  return {
    kr: (d.kr || []).map((f) => ({
      name: f.name,
      map: Object.fromEntries((f.rows || []).filter((r) => r.price != null).map((r) => [r.month, r.price])),
      // 금액은 있으나 중량이 비어 단가를 못 만드는 달
      miss: Object.fromEntries((f.rows || []).filter((r) => r.price == null).map((r) => [r.month, 1])),
    })),
    us: (d.bls || []).map((s) => ({ name: s.name, map: Object.fromEntries(s.months.map((m) => [m.month, m.value])), miss: {} })),
  };
}

function swHeroDay() {
  const { kr, us } = swSeries();
  const all = kr.concat(us).flatMap((s) => Object.keys(s.map));
  return all.length ? all.sort().slice(-1)[0] : '';
}

/** 월별 선그래프(SVG). 점·칸에 마우스를 올리면 그 달의 값이 바로 뜬다(CSS 만 사용).
    값이 없는 달은 실선을 끊고 앞뒤 점을 옅은 점선으로 잇는다. */
function swChart(series, dec) {
  const months = Array.from(new Set(series.flatMap((s) => Object.keys(s.map).concat(Object.keys(s.miss || {}))))).sort();
  const n = months.length;
  if (n < 2) return '<div class="chart-empty">표시할 데이터가 없습니다.</div>';
  const vals = series.flatMap((s) => Object.values(s.map));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.12 || 1; lo -= pad; hi += pad;
  const W = 720, H = 230, L = 58, R = 14, T = 12, B = 28, pw = W - L - R, ph = H - T - B;
  const X = (i) => L + (i / (n - 1)) * pw;
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * ph;
  const fmt = (v) => v.toLocaleString('en-US', { maximumFractionDigits: dec, minimumFractionDigits: dec });
  const grid = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const v = lo + (hi - lo) * t, y = Y(v);
    return `<line x1="${L}" y1="${y.toFixed(1)}" x2="${W - R}" y2="${y.toFixed(1)}" stroke="var(--grid)"/>`
      + `<text x="${L - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="var(--muted)">${fmt(v)}</text>`;
  }).join('');
  const ticks = vizTickIdx(n, pw, 70).map((i) => {
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="${a}" font-size="11" fill="var(--muted)">${months[i]}</text>`;
  }).join('');
  const lines = series.map((s, k) => {
    const c = SW_COLORS[(s.ci != null ? s.ci : k) % SW_COLORS.length];
    let solid = '', dash = '', pen = false, last = -1;
    months.forEach((m, i) => {
      const v = s.map[m];
      if (v == null) { pen = false; return; }
      if (last >= 0 && i - last > 1) dash += `M${X(last).toFixed(1)} ${Y(s.map[months[last]]).toFixed(1)}L${X(i).toFixed(1)} ${Y(v).toFixed(1)} `;
      solid += (pen ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1) + ' ';
      pen = true; last = i;
    });
    const r = n > 40 ? 2 : 3;
    const dots = months.map((m, i) => (s.map[m] == null ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${Y(s.map[m]).toFixed(1)}" r="${r}" fill="${c}"/>`)).join('');
    return `<path d="${dash}" fill="none" stroke="${c}" stroke-width="1.5" stroke-dasharray="4 4" opacity=".45"/>`
      + `<path d="${solid}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round"/>${dots}`;
  }).join('');
  // 달마다 투명한 칸 + 그 달의 값 말풍선(마우스를 올리면 보인다)
  const cw = pw / (n - 1);
  const cols = months.map((m, i) => {
    const rows = series.map((s, k) => {
      const v = s.map[m];
      return { c: SW_COLORS[(s.ci != null ? s.ci : k) % SW_COLORS.length], t: s.name + '  ' + (v != null ? fmt(v) : (s.miss && s.miss[m] ? '단가 계산 불가(중량 자료 없음)' : '자료 없음')) };
    });
    const tw = (t) => Array.from(t).reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 11.5 : 6.6), 0);
    const bw = Math.max(tw(m), ...rows.map((r) => tw(r.t) + 16)) + 16, bh = 24 + rows.length * 18;
    let bx = X(i) + 10; if (bx + bw > W - 4) bx = X(i) - 10 - bw;
    const by = Math.max(2, T + 4);
    const txt = rows.map((r, j) => `<circle cx="${(bx + 12).toFixed(1)}" cy="${by + 36 + j * 18 - 4}" r="4" fill="${r.c}"/>`
      + `<text x="${(bx + 22).toFixed(1)}" y="${by + 36 + j * 18}" font-size="12" fill="var(--ink)">${escapeHtml(r.t)}</text>`).join('');
    const dotsHi = series.map((s, k) => (s.map[m] == null ? '' : `<circle cx="${X(i).toFixed(1)}" cy="${Y(s.map[m]).toFixed(1)}" r="5.5" fill="#fff" stroke="${SW_COLORS[(s.ci != null ? s.ci : k) % SW_COLORS.length]}" stroke-width="2.5"/>`)).join('');
    return `<g class="sw-col"><rect class="sw-hit" x="${(X(i) - cw / 2).toFixed(1)}" y="${T}" width="${cw.toFixed(1)}" height="${ph}"/>`
      + `<g class="sw-pop"><line x1="${X(i).toFixed(1)}" y1="${T}" x2="${X(i).toFixed(1)}" y2="${T + ph}" stroke="var(--muted)" stroke-dasharray="3 3"/>${dotsHi}`
      + `<rect x="${bx.toFixed(1)}" y="${by}" width="${bw.toFixed(1)}" height="${bh}" rx="6" fill="var(--card)" stroke="var(--line)"/>`
      + `<text x="${(bx + 10).toFixed(1)}" y="${by + 17}" font-size="12" font-weight="800" fill="var(--ink)">${m}</text>${txt}</g></g>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="sw-chart" role="img">${grid}${ticks}${lines}${cols}</svg>`;
}

/** 범례 겸 최근값 표 — 최근값·전월 대비·전년 동월 대비(받은 값에서 계산) */
function swTable(series, dec, key) {
  const sel = _swSel[key];
  const fmt = (v) => v.toLocaleString('en-US', { maximumFractionDigits: dec, minimumFractionDigits: dec });
  const pct = (a, b) => (b ? ((a / b - 1) * 100) : null);
  const cell = (p) => (p == null ? '<td>-</td>'
    : `<td class="${p > 0 ? 'sw-up' : (p < 0 ? 'sw-dn' : '')}">${p > 0 ? '+' : ''}${p.toFixed(1)}%</td>`);
  const prevMonth = (m, k) => { let y = +m.slice(0, 4), mm = +m.slice(5) - k; while (mm < 1) { y--; mm += 12; } return y + '-' + String(mm).padStart(2, '0'); };
  const rows = series.map((s, k) => {
    const ms = Object.keys(s.map).sort();
    if (!ms.length) return '';
    const m = ms[ms.length - 1], v = s.map[m];
    const pm = s.map[prevMonth(m, 1)], py = s.map[prevMonth(m, 12)];
    return `<tr class="sw-row${sel === k ? ' is-on' : ''}${sel != null && sel !== k ? ' is-off' : ''}" data-sw-key="${key}" data-sw-i="${k}" tabindex="0" title="누르면 이 선만 표시됩니다(다시 누르면 전체)">`
      + `<th><i style="background:${SW_COLORS[k % SW_COLORS.length]}"></i>${escapeHtml(s.name)}</th>`
      + `<td>${fmt(v)}</td><td>${m}</td>${cell(pm == null ? null : pct(v, pm))}${cell(py == null ? null : pct(v, py))}</tr>`;
  }).join('');
  return `<table class="sw-tbl"><thead><tr><th></th><th>최근 값</th><th>기준월</th><th>전월 대비</th><th>전년 동월 대비</th></tr></thead><tbody>${rows}</tbody></table>`
    + '<div class="sw-hint">이름을 누르면 그 선만 표시됩니다. 다시 누르면 전체로 돌아갑니다.</div>';
}

/** 한국 단가 출처 줄 — 한국무역협회 K-stat(관세청 통관 기준) 품목 수출입 화면. 같은 조건으로 조회하면 값이 맞는지 대조할 수 있다. */
function swKrSrc() {
  const last = ((_swData && _swData.kr && _swData.kr[0] && _swData.kr[0].rows) || []).slice(-1)[0];
  return '출처: <a href="https://stat.kita.net/stat/kts/pum/ItemImpExpList.screen" target="_blank" rel="noopener noreferrer">한국무역협회 K-stat 무역통계</a>'
    + '(관세청 통관 기준) · 품목 HS 7217 · 월별 · 단가 = 금액 ÷ 중량(kg) × 1,000'
    + ' — 대조 방법: 위 화면에서 품목 HSK·4단위·시작코드 7217, 년·월 선택, 금액 / 중량을 각각 조회'
    + (last ? ' (최근 ' + last.month + ' 수출 금액 US$ ' + last.usd.toLocaleString('en-US') + ' · 중량 ' + (last.kg != null ? last.kg.toLocaleString('en-US') + 'kg' : '-') + ')' : '');
}

function renderSteelWireHtml() {
  const head = vizHero('drum', '경강선(스프링 선재) 시황 참고',
    '시몬스가 쓰는 경강선의 직접 가격은 공개되지 않아, 가장 가까운 공개 지표 두 가지를 함께 보여줍니다', swHeroDay(),
    null, '데이터 기준');
  if (!_swData) {
    return `<div class="viz-root viz-figure sw-figure">${head}<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div></div>`;
  }
  if (_swData.error) {
    return `<div class="viz-root viz-figure sw-figure">${head}<div class="chart-empty">데이터를 불러오지 못했습니다 (${escapeHtml(_swData.error)})</div></div>`;
  }
  const { kr, us } = swSeries();
  const sec = (key, title, unit, src, ser0, dec) => { const ser = ser0.map((x, k) => Object.assign({}, x, { ci: k })); const shown = _swSel[key] != null && ser[_swSel[key]] ? [ser[_swSel[key]]] : ser; return (ser.length && ser.some((s) => Object.keys(s.map).length > 1))
    ? `<section class="sw-sec"><div class="sm-h">${title}<span class="sm-h__u">(단위: ${unit})</span></div>`
      + `<div class="sw-src">${src}</div>` + swChart(shown, dec) + swTable(ser, dec, key) + '</section>'
    : `<section class="sw-sec"><div class="sm-h">${title}</div><div class="chart-empty">이번 수집에서 데이터를 받지 못했습니다</div></section>`; };
  return `<div class="viz-root viz-figure sw-figure">${head}`
    + sec('kr', '한국 수출·수입 단가 — 철·비합금강 선(HS 7217)', 'US$/톤',
swKrSrc(), kr, 0)
    + sec('us', '미국 생산자물가지수(PPI) — 강선·탄소강선·와이어 스프링', '지수, 기준월=100 (시리즈별 상이)',
      '출처: 미국 노동통계국(BLS) · 시리즈 <a href="https://data.bls.gov/timeseries/WPU101705" target="_blank" rel="noopener noreferrer">WPU101705</a>(강선) · '
      + '<a href="https://data.bls.gov/timeseries/PCU3312223312225" target="_blank" rel="noopener noreferrer">PCU3312223312225</a>(탄소강선) · '
      + '<a href="https://data.bls.gov/timeseries/WPU108904" target="_blank" rel="noopener noreferrer">WPU108904</a>(와이어 스프링)', us, 1)
    + '</div>';
}

/* 항목 이름은 카드 제목 그대로, 기준일은 카드 배너와 같은 함수에서 읽는다 */
function mtTreeDefs() {
  const sub = (d) => (d ? d + ' 기준' : '');
  const items = [
    { id: 'icis', label: '스폰지 주원료 시황 (ICIS Asia)', icon: 'hero:flask', img: 'public/banners/sponge.png',
      sub: sub(icisHeroDay()), render: renderIcisHtml },
    { id: 'fri', label: '해상 운임 지수', icon: 'hero:ship', img: 'public/banners/sea-freight.png',
      sub: sub(friHeroDay(friSeries(_friPick))), render: renderFreightHtml },
    { id: 'oilp', label: '국제유가·석유제품 (PETRONET)', icon: 'hero:fuel', img: 'public/banners/petronet.png',
      sub: sub(opHeroDay()), render: renderOilProductHtml },
    { id: 'kp', label: (_kpIns && _kpIns.hero && _kpIns.hero.title) || '일일 국제원자재가격 (KOIMA)',
      icon: 'hero:drum', img: 'public/banners/koima.png', sub: sub(kpHeroDay()), render: renderKoimaPriceHtml },
    { id: 'wire', label: '경강선(스프링 선재) 시황 참고', icon: 'hero:drum', img: 'public/banners/wire.png',
      sub: sub(swHeroDay()), render: renderSteelWireHtml },
  ];
  return [{ g: MT_TREE_ROOT, label: '원자재 동향', hint: items.length + '개 항목', items }];
}

function mtTreeHtml() {
  const defs = mtTreeDefs();
  if (!_mtTree.open) {
    return '<div class="sf-tree sf-tree--shut" data-tree="mt">'
      + '<nav class="sf-tr" data-tree-nav aria-label="원자재 동향 항목 선택">'
      + treeNavHtml('mt', defs, { open: null, pick: null }, MT_TREE_HINT)
      + '</nav></div>';
  }
  return treeBlockHtml('mt', defs, _mtTree, MT_TREE_HINT, MT_TREE_EMPTY, '원자재 동향 항목 선택');
}

/** #materialRoot 는 통째로 다시 그려지므로 뿌리에 한 번만 건다(특허 트리와 같은 방식).
 *  다시 그린 뒤 누른 단추로 포커스를 돌려준다 — Tab·Enter 로 이어서 고를 수 있게. */
function mtTreeWire(root) {
  if (root.dataset.mtWired === '1') return;
  root.dataset.mtWired = '1';
  root.addEventListener('click', (e) => {
    const t = e.target.closest ? e.target.closest('[data-tree="mt"] [data-tree-root], [data-tree="mt"] [data-tree-item]') : null;
    if (!t) return;
    let sel;
    if (t.hasAttribute('data-tree-root')) {
      _mtTree.open = _mtTree.open ? null : MT_TREE_ROOT;
      _mtTree.pick = null;   // 펼치면 항목만 — 카드는 항목을 눌러야 나온다
      sel = '[data-tree-root]';
    } else {
      _mtTree.pick = t.getAttribute('data-tree-item');
      sel = '[data-tree-item="' + _mtTree.pick + '"]';
    }
    mtTreeSave();
    renderMaterial();
    const b = root.querySelector('[data-tree="mt"] ' + sel);
    if (b) b.focus();
  });
}

/** 섹션 5 전체 렌더: 업데이트 전 안내 → 대시보드는 카드 4장, 메뉴 화면은 가지치기 */
function renderMaterial() {
  const root = document.getElementById('materialRoot');
  if (!root) return;
  if (!_matReady) {
    root.innerHTML = emptyState('업데이트 버튼을 누르면 표시됩니다');
    return;
  }
  /* ★ 원자재 메뉴 화면에서는 가지치기 — 고른 카드 하나만 그린다.
     대시보드 메인 카드는 같은 #materialRoot 의 윗부분을 잘라 보여 주므로
     거기서는 예전처럼 네 카드를 쌓는다(메인 카드 모양이 그대로인 이유). */
  const content = document.getElementById('content');
  if (content && content.dataset.view === 'material') root.innerHTML = mtTreeHtml();
  else {
    root.innerHTML = [renderIcisHtml(), renderFreightHtml(), renderOilProductHtml(),
      renderKoimaPriceHtml()].join('\n  ');
  }
  mtTreeWire(root);


  const yearsEl = root.querySelector('.icis-years');
  if (yearsEl) yearsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.icis-year');
    if (!b) return;
    _matYear = b.dataset.year;
    renderMaterial();
  });
  if (_matYear) wireIcisChart();

  /* 화면에서 뺀 카드(해상 정시성·운임지수·국제유가 동향·KOIMA 부문별)의 배선은
     부르지 않는다 — 그 함수들은 그대로 남아 있다. */
  wireProductControls(root); // 국제유가(석유제품): 기준·기간 + [조회]
  wireFri(root);             // 해상 운임 지수(단추·갈래·기간·표·미니)
  msWireEvents(root);        // 변곡점 마커 툴팁(hover·포커스·탭)
  wireKpControls(root);      // KOIMA 일일 국제원자재가격 카드
}

/** 4개 원료 월별 선그래프 SVG (null 구간 선 끊김) */
function buildIcisChart(periods, series, ext) {
  const n0 = periods.length;
  if (!n0 || !series.length) return '<div class="chart-empty">표시할 데이터가 없습니다.</div>';
  // ★ 추세 연장 구간을 축 뒤에 이어 붙인다. ext 가 없으면 예전과 똑같이 그려진다.
  const exP = (ext && ext.periods) || [];
  const allPeriods = periods.concat(exP);
  const n = allPeriods.length;
  const singleYear = allPeriods.every((p) => p.slice(0, 4) === allPeriods[0].slice(0, 4));
  // 실측 뒤에 추정치를 이어 붙인 시리즈(툴팁도 이걸 본다)
  const fullSeries = series.map((s) => {
    const e = ext && ext.byKey[s.key];
    return Object.assign({}, s, {
      values: s.values.concat(e ? e.values : exP.map(() => null)),
      band: e ? e.band : null,
    });
  });

  const all = fullSeries.flatMap((s) => s.values).filter((v) => v != null)
    .concat(fullSeries.flatMap((s) => (s.band || []).flatMap((b) => [b.lo, b.hi])));
  let ymin = Math.min(...all), ymax = Math.max(...all);
  const yp = (ymax - ymin) * 0.08 || 100; ymin = Math.max(0, ymin - yp); ymax += yp;

  const W = VIZ_W, H = VIZ_H, padL = 46, padR = 16, padT = VIZ_PAD_T, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${Math.round(val).toLocaleString('en-US')}</text>${vizKrwTick(padL - 6, y, val, _matUsdKrw)}`;
  }).join('');

  // 단일 연도는 'MM월'(짧음)이라 간격을 좁게, 전체 보기는 'YYYY-MM'이라 넓게
  const xticks = vizTickIdx(n, plotW, singleYear ? 44 : VIZ_TICK_GAP).map((i) => {
    const p = allPeriods[i];
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(singleYear ? p.slice(5) + '월' : p)}</text>`;
  }).join('');

  /* ── 급등 구간 띠 — 전월비가 II_SURGE_PCT 이상인 달의 배경 ──
     ★ 격자 바로 위, 선·마커보다 아래에 깔아 사건 마커와 추세 점선을 가리지 않는다.
     ★ 달의 '점'이 아니라 그 달이 차지하는 폭(앞뒤 반 칸)을 칠한다. */
  const step = (n > 1) ? (X(1) - X(0)) : plotW;
  const surge = iiSurgeMonths(periods);
  /* 급등 달은 색 띠로 칠하지 않는다(툴팁만 surgeAt 으로 알려 준다). */

  // ── ① 추세 연장: 옅은 음영 띠 + 점선. 마지막 실측점에서 이어 그린다. ──
  //    ★ 원료별로 따로 담는다 — 아래에서 그 원료의 <g> 안에 넣어야 강조·흐림이
  //      선과 함께 움직인다(예전에는 한 덩어리였다).
  const extByKey = {};
  let extShapes = '';
  if (ext && exP.length) {
    fullSeries.forEach((s) => {
      const e = ext.byKey[s.key];
      const last = s.values[n0 - 1];
      if (!e || last == null) return;
      const up = [], dn = [];
      up.push(`${X(n0 - 1).toFixed(1)} ${Y(last).toFixed(1)}`);
      dn.push(`${X(n0 - 1).toFixed(1)} ${Y(last).toFixed(1)}`);
      e.band.forEach((b, k) => {
        up.push(`${X(n0 + k).toFixed(1)} ${Y(b.hi).toFixed(1)}`);
        dn.push(`${X(n0 + k).toFixed(1)} ${Y(b.lo).toFixed(1)}`);
      });
      const poly = up.concat(dn.reverse()).join(' L');
      let d = `M${X(n0 - 1).toFixed(1)} ${Y(last).toFixed(1)} `;
      e.values.forEach((v, k) => { d += `L${X(n0 + k).toFixed(1)} ${Y(v).toFixed(1)} `; });
      extByKey[s.key] = `<path d="M${poly} Z" fill="${s.color}" opacity=".10"/>`
        + `<path d="${d.trim()}" fill="none" stroke="${s.color}" stroke-width="1.8"
            stroke-dasharray="4 3" stroke-linejoin="round" opacity=".85"/>`;
    });
    // 실측과 추정을 가르는 세로선
    const bx = X(n0 - 1).toFixed(1);
    extShapes += `<line x1="${bx}" y1="${padT}" x2="${bx}" y2="${(padT + plotH).toFixed(1)}"
        stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3" opacity=".5"/>`
      + `<text x="${(X(n0 - 1) + 4).toFixed(1)}" y="${(padT + 8).toFixed(1)}" font-size="7.5"
          font-weight="700" fill="var(--muted)" paint-order="stroke" stroke="var(--surface-1)"
          stroke-width="2.5">추세 연장</text>`;
  }

  // 값 라벨 방침: 차트가 낮아진 뒤 실측하니 4개 시리즈(PPG·TDI·MDI·PO)를 겹쳐 그리는
  // 이 차트는 12개월 보기에서도 라벨이 서로 겹쳤다(2022년 6쌍, 2023년 4쌍).
  // → 시리즈가 1개일 때만 라벨을 남기고, 그 외에는 툴팁으로만 값을 보여준다.
  /* ── 원료별 묶음 — 추세 연장 + 실선 + 점 + 최고/최저 마커를 한 <g> 에 담는다.
     ★ 범례·카드를 눌러 하나만 강조할 때 이 묶음 단위로 흐려진다(CSS 가 처리하므로
       다시 그리지 않는다 — 툴팁이 살아 있는 채로 강조만 바뀐다). */
  const peakLabel = (v, ym) => (Math.round(v).toLocaleString('en-US') + ' · '
    + (singleYear ? ym.slice(5) + '월' : ym));
  const mmLayer = [];          // 최고·최저는 맨 위 층에 따로 깐다(아래 설명)
  const seriesG = series.map((s, si) => {
    // 실선은 실측 구간(0 ~ n0-1)만 긋는다
    let path = '', pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      path += `${pen ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `; pen = true;
    });
    const line = path
      ? `<path class="ii-ln" d="${path.trim()}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>` : '';
    // 각 데이터 점 표시(실측만 — 추정치에는 점을 찍지 않는다)
    const dot = s.values.map((v, i) => v == null ? '' :
      `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="2" fill="${s.color}" stroke="var(--surface-1)" stroke-width="1"/>`).join('');
    /* 최고·최저 — 마커는 늘 보이고 라벨은 평소 숨긴다(네 원료가 겹치면 읽을 수
       없다). 마커에 올리거나 그 원료를 고르면 그때 라벨이 뜬다(CSS). */
    const pk = iiPeaks(s.values);
    let mm = '';
    if (pk) {
      [['hi', '최고', -1], ['lo', '최저', 1]].forEach(([k, word, dir]) => {
        const i = pk[k], v = s.values[i];
        const x = X(i), y = Y(v);
        let ly = y + dir * 9;
        if (ly < padT + 7) ly = y + 11;
        if (ly > padT + plotH - 2) ly = y - 7;
        const anchor = (x < padL + 46) ? 'start' : ((x > padL + plotW - 46) ? 'end' : 'middle');
        mm += `<g class="ii-mm" tabindex="0">`
          + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="none" stroke="${s.color}" stroke-width="1.6"/>`
          + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.4" fill="${s.color}"/>`
          + `<text class="ii-mm__l" x="${x.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}"`
          + ` font-size="${VIZ_FS_LABEL}" font-weight="800" fill="${s.color}" paint-order="stroke"`
          + ` stroke="var(--surface-1)" stroke-width="2.8">${escapeHtml(s.key + ' ' + word + ' ' + peakLabel(v, periods[i]))}</text>`
          + `</g>`;
      });
    }
    /* ★ 최고·최저는 선 묶음에 넣지 않고 따로 모아 사건 마커보다 뒤에 그린다 —
       같은 층에 두면 사건 글자('美 텍사스 한파' 등)가 라벨을 덮어 'MDI' 처럼
       앞 글자만 보였다. 묶음 클래스(ii-s·data-k)는 그대로라 선택 강조·흐림은
       선과 똑같이 따라 움직인다. */
    /* ★ 최신값 — 그 원료를 고르면 마지막 실측 점에 큰 점과 값을 띄운다.
       평소에는 숨긴다(네 원료의 숫자가 한 자리에 겹치면 읽을 수 없다). */
    let now = '';
    for (let i = s.values.length - 1; i >= 0; i--) {
      const v = s.values[i];
      if (v == null) continue;
      const x = X(i), y = Y(v);
      const nearR = x > padL + plotW - 70;
      const ly = (y - 12 < padT + 8) ? y + 18 : y - 12;
      now = `<g class="ii-now">`
        + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="${s.color}" stroke="#fff" stroke-width="2.4"/>`
        + `<text x="${(nearR ? x - 9 : x).toFixed(1)}" y="${ly.toFixed(1)}"`
        + ` text-anchor="${nearR ? 'end' : 'middle'}" font-size="12" font-weight="800"`
        + ` fill="${s.color}" paint-order="stroke" stroke="var(--surface-1)" stroke-width="3.2">`
        + escapeHtml(s.key + ' ' + Math.round(v).toLocaleString('en-US') + ' · '
          + (singleYear ? periods[i].slice(5) + '월' : periods[i])) + '</text></g>';
      break;
    }
    if (mm || now) {
      mmLayer.push(`<g class="ii-s${_iiPick === s.key ? ' is-on' : ''}" data-k="${escapeHtml(s.key)}">${mm}${now}</g>`);
    }
    return `<g class="ii-s${_iiPick === s.key ? ' is-on' : ''}" data-k="${escapeHtml(s.key)}">`
      + `${extByKey[s.key] || ''}${line}${dot}</g>`;
  }).join('');
  const mmG = mmLayer.join('');

  const labels = (singleYear && n <= VIZ_LABEL_MAX_PTS && series.length === 1) ? series.map((s, si) => s.values.map((v, i) => {
    if (v == null) return '';
    const x = X(i), y = Y(v);
    let ly = (si % 2 === 0) ? y - 6 : y + 11;
    if (ly < padT + 7) ly = y + 11;
    if (ly > padT + plotH) ly = y - 6;
    return `<text x="${x.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="${VIZ_FS_LABEL}" font-weight="700" paint-order="stroke" stroke="var(--surface-1)" stroke-width="2.5" fill="${s.color}">${Math.round(v).toLocaleString('en-US')}</text>`;
  }).join('')).join('') : '';

  // 범례 항목만 만들고 감싸는 것은 return 에서 한 번만 한다(예전엔 여기서 감쌌다)
  const legend = series.map((s) => `<button type="button" class="viz-legend__item ii-legend-pick${_iiPick === s.key ? ' is-on' : ''}" data-k="${escapeHtml(s.key)}" aria-pressed="${_iiPick === s.key}"><span class="viz-legend__swatch" style="background:${s.color}"></span>${s.key}</button>`).join('')
    + (ext && exP.length ? `<span class="viz-legend__item ii-legend-ext"><span class="ii-legend-dash"></span>추세 연장(추정)</span>` : '')
    /* ★ 급등 구간 색 띠는 걷어냈다 — 원료 색으로 배경을 칠하니 선과 색이 겹쳐
       어느 것이 값인지 읽기 어려웠다. 급등 달은 툴팁에서만 알려 준다. */
    + '';
  // 툴팁은 늘어난 축 전체를 본다. extFrom 뒤는 추정치라고 밝힌다.
  const surgeAt = {};
  surge.forEach((m) => { surgeAt[m.i] = m.keys; });
  _icisChart = { periods: allPeriods, series: fullSeries, extFrom: n0,
    surgeAt: surgeAt, geom: { X, Y, n, W, padL } };

  return `<div class="viz-legend">${legend}</div>
    <svg class="viz-svg icis-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="스폰지 주원료 시황">
      ${grid}${xticks}${extShapes}${seriesG}${labels}
      <rect class="ii-evhl" x="0" y="${padT}" width="0" height="${plotH}"/>
      <line class="ii-evln" x1="0" y1="${padT}" x2="0" y2="${(padT + plotH).toFixed(1)}"/>
      <text class="ii-evtx" x="0" y="${(padT + 10).toFixed(1)}"></text>
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="icis-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="icis-dots"></g>
      <rect class="icis-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
      ${mmG}
    </svg>`;
}

/** 최신값 병기 (USD/톤 → ≈ 원/톤) + 적용 환율 */
/** 순수 추가: 적용 환율의 기준일(YYYY-MM-DD). _fx.series 의 마지막 유효 USD 값 날짜.
 *  usd_krw 섹션에는 날짜가 없어(rate 만 옴) 같은 값을 주는 _fx 에서 날짜만 빌려온다.
 *  ★ 환율 값·원화 환산 계산에는 관여하지 않는다(표기용). 없으면 null. */
function fxAsOfDate() {
  try {
    const s = (typeof fxSeries === 'function') ? fxSeries() : (_fx && _fx.series);
    if (!s || !Array.isArray(s.dates) || !Array.isArray(s.USD)) return null;
    for (let i = s.USD.length - 1; i >= 0; i--) {
      if (s.USD[i] != null) return s.dates[i] || null;
    }
  } catch (e) { /* 표기용이라 실패해도 무시 */ }
  return null;
}

function icisLatest() {
  const rate = _matUsdKrw;
  // ★ 선택된 연도 칩과 무관하게 '전체 데이터'의 최신값을 쓴다.
  //   예전에는 연도로 잘린 series 를 받아 2021 칩에서 2021-12 값이 나왔고,
  //   라벨('최신값')과 동작이 어긋났다. 아래 예측 섹션의 '최신 데이터' 표기와도
  //   이제 같은 기준(전체 마지막 월)을 가리킨다.
  const full = icisViewData('all');
  const periods = full.periods;
  // 값과 함께 '몇 번째 월의 값인지'(idx)도 잡아 둔다 — 기준 연월 표기용.
  const items = full.series.map((s) => {
    for (let i = s.values.length - 1; i >= 0; i--) {
      if (s.values[i] != null) return { key: s.key, color: s.color, v: s.values[i], idx: i };
    }
    return null;
  }).filter(Boolean);
  if (!items.length) return '';
  // 원료별로 마지막 값의 월이 다를 수 있어(PO 결측 구간) 가장 늦은 월을 기준으로 표기한다.
  const asOf = periods[Math.max.apply(null, items.map((it) => it.idx))] || null;
  const rows = items.map((it) => {
    const krw = (rate != null) ? ` <span class="icis-krw">≈ 약 ${escapeHtml(fmtKrwShort(it.v * rate))}/톤</span>` : '';
    return `<span class="icis-latest__item"><span class="icis-dot" style="background:${it.color}"></span><b>${it.key}</b> ${it.v.toLocaleString('en-US')} USD/톤${krw}</span>`;
  }).join('');
  // 두 기준을 한 줄에 나란히 두면 어느 게 무엇의 기준인지 안 드러난다.
  // → 헤드에는 '데이터 기준월'만, 환율 기준은 아랫줄에 작게 분리한다.
  const fxDate = fxAsOfDate();
  const fxNote = (rate != null)
    ? `<div class="icis-fxnote">원화 환산은 1 USD = ${Math.round(rate).toLocaleString('ko-KR')}원${fxDate ? ` (${escapeHtml(fxDate)})` : ''} 적용</div>` : '';
  const asOfNote = asOf ? `<span class="icis-asof">· ${escapeHtml(asOf)}</span>` : '';
  return `<div class="icis-latest">
    <div class="icis-latest__head">최신값 ${asOfNote}</div>
    <div class="icis-latest__row">${rows}</div>
    ${fxNote}
  </div>`;
}

/** 원료 용어 설명표 (색 점 매칭) */
function icisTermsTable() {
  const rows = ICIS_TERMS.map((t) =>
    `<tr><td class="icis-term__var"><span class="icis-dot" style="background:${t.color}"></span>${t.key}</td>
      <td>${escapeHtml(t.full)}</td><td>${escapeHtml(t.use)}</td></tr>`).join('');
  return `<div class="icis-terms">
    <h3 class="subhead">원료 용어 설명</h3>
    <div class="icis-term-wrap"><table class="icis-termtable">
      <thead><tr><th>변수</th><th>의미</th><th>용도</th></tr></thead><tbody>${rows}</tbody>
    </table></div>
  </div>`;
}

/** 순수 추가: 용어표 아래 '다음 달 전망'. 예측 데이터 없으면 '' 반환(섹션 숨김).
 *  숫자는 백엔드가 계산(_icisForecast), 문장(comment/summary/caution)만 AI. 기존 환율값(_matUsdKrw) 참조. */
/** 예측을 어떻게 낸 것인지 한눈에. 숫자를 만든 규칙을 그대로 옮긴 것이라
 *  icis_forecast.py 를 고치면 이 문구도 같이 손봐야 한다.
 *  ★ 값은 코드가 계산한다(AI 가 수치를 지어내지 않는다). 세 가지를 섞는다:
 *    최근 6개월 선형추세 · 최근 3개월 모멘텀 · 최근 12개월 평균으로의 회귀.
 *    먼 달일수록 추세·모멘텀 비중을 줄이고 평균회귀를 키운다(원자재는 급등 뒤
 *    되돌림이 잦다). 신뢰구간은 최근 12개월 월간 변동성(1σ)에 √단계수를 곱한 폭. */
function icisFcMethodHtml() {
  const rows = [
    ['선형추세', '최근 6개월 값을 직선으로 이어 다음 달로 연장'],
    ['모멘텀', '최근 3개월 평균 변화율을 현재 값에 적용'],
    ['평균회귀', '최근 12개월 평균 쪽으로 30% 되돌림'],
  ];
  return '<div class="icis-fc__how">'
    + '<b class="icis-fc__how-t">예측 방법</b>'
    + '<span class="icis-fc__how-b">아래 세 가지를 가중평균해 계산합니다 — '
    + rows.map((r) => '<i>' + escapeHtml(r[0]) + '</i> ' + escapeHtml(r[1])).join(' · ')
    + '. 먼 달일수록 추세·모멘텀 비중을 줄이고 평균회귀를 키웁니다'
    + '(원자재는 급등 뒤 되돌림이 잦습니다). '
    + '신뢰구간은 최근 12개월 월간 변동성(1σ)에 예측 개월수의 제곱근을 곱한 폭입니다. '
    + '숫자는 모두 코드가 계산하며 AI 가 값을 만들지 않습니다.</span></div>';
}

function renderIcisForecastHtml() {
  const fc = _icisForecast;
  if (!fc || !Array.isArray(fc.materials) || !fc.materials.some((m) => m && m.status === 'ok')) return '';
  const rate = _matUsdKrw;  // 기존 환율 값만 참조(기존 코드 미변경)
  const rcls = (r) => (r === '상방' ? 'up' : (r === '하방' ? 'down' : 'flat'));
  const num = (v) => Number(v).toLocaleString('en-US');
  const moLabel = (ym) => (ym ? `${parseInt(String(ym).slice(5, 7), 10)}월` : '');
  const cards = fc.materials.map((m) => {
    const color = m.color || 'var(--slate)';
    const head = `<div class="icis-fc__head"><span class="icis-dot" style="background:${color}"></span><b>${escapeHtml(m.code)}</b>`;
    if (m.status !== 'ok') {
      return `<div class="icis-fc__card">${head}</div>
        <div class="icis-fc__na">데이터 부족</div>
        <div class="icis-fc__reason">${escapeHtml(m.reason || '')}</div></div>`;
    }
    const krw = (rate != null) ? ` <span class="icis-krw">≈ ${escapeHtml(fmtKrwShort(m.predict * rate))}/톤</span>` : '';
    const d = m.delta, dp = m.delta_pct;
    const dcls = d > 0 ? 'up' : (d < 0 ? 'down' : 'flat');
    const arrow = d > 0 ? '▲' : (d < 0 ? '▼' : '–');
    const prevLbl = m.prev_month ? `${escapeHtml(m.prev_month)} 실측 ${num(m.prev)}` : `직전월 ${num(m.prev)}`;
    const path = (Array.isArray(m.path) && m.path.length > 1)
      ? `<div class="icis-fc__path">${m.path.map((p) => `${moLabel(p.ym)} ${num(p.value)}`).join(' → ')} (추정)</div>`
      : '';
    return `<div class="icis-fc__card">
      ${head}<span class="icis-fc__risk ${rcls(m.risk)}">${escapeHtml(m.risk)}</span></div>
      <div class="icis-fc__val">${num(m.predict)} <span class="icis-fc__unit">USD/톤</span>${krw}</div>
      <div class="icis-fc__delta ${dcls}">${arrow} ${num(Math.abs(d))} (${Math.abs(dp).toFixed(1)}%) <span class="icis-fc__prev">${prevLbl} 대비</span></div>
      ${path}
      <div class="icis-fc__ci">신뢰구간 ${num(m.ci_low)} ~ ${num(m.ci_high)}</div>
      ${m.comment ? `<div class="icis-fc__cmt">${escapeHtml(m.comment)}</div>` : ''}
    </div>`;
  }).join('');
  const gen = fc.generated_at ? `<span class="icis-fc__gen">예측 생성 ${escapeHtml(fc.generated_at)}</span>` : '';
  const sub = fc.last_data_month
    ? `<div class="icis-fc__sub">최신 데이터 ${escapeHtml(fc.last_data_month)} 기준 · ${Number(fc.months_ahead || 1)}개월 후 추정</div>`
    : '';
  const sum = fc.summary ? `<div class="icis-fc__summary">${escapeHtml(fc.summary)}</div>` : '';
  const cau = fc.caution ? `<div class="icis-fc__caution">⚠ ${escapeHtml(fc.caution)}</div>` : '';
  return `<div class="icis-fc">
    <h3 class="subhead icis-fc__title">다음 달 전망 <span class="icis-fc__month">(${escapeHtml(fc.target_month || '')} 예측)</span>${gen}</h3>
    ${sub}
    <div class="icis-fc__grid">${cards}</div>
    ${sum}${cau}
    ${icisFcMethodHtml()}
    <div class="icis-fc__disc">통계적 추세 기반 참고용 추정치이며 실제 시황과 다를 수 있습니다. 구매 의사결정의 유일한 근거로 사용하지 마세요.</div>
  </div>`;
}

/** 크로스헤어 + 툴팁 (월 · 원료별 USD/톤 및 원화 환산) */
function wireIcisChart() {
  const fig = document.querySelector('#materialRoot .icis-figure');
  const tip = document.getElementById('icisTooltip');
  if (!fig || !tip || !_icisChart) return;
  const svg = fig.querySelector('.icis-svg');
  const overlay = svg.querySelector('.icis-overlay');
  const cross = svg.querySelector('.icis-cross');
  const dots = svg.querySelector('.icis-dots');
  const c = _icisChart, g = c.geom, rate = _matUsdKrw;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  const move = (clientX, clientY) => {
    const rect = svg.getBoundingClientRect();
    const sx = (clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    const isExt = (c.extFrom != null && i >= c.extFrom);
    /* 전월비 — 실측 구간은 카드(iiStat)와 같은 기준으로 전체 데이터에서
       앞 달을 찾는다(1월이면 전년 12월). 추세 연장 구간은 그려진 추정치끼리
       비교한다. 앞 달 값이 없으면 null → 화면에 '—'(0 으로 메우지 않는다). */
    const momOf = (sr) => {
      if (!isExt) return iiMomAt(sr.key, c.periods[i]);
      const a = sr.values[i - 1], b = sr.values[i];
      return (a == null || b == null || !a) ? null : ((b - a) / Math.abs(a)) * 100;
    };
    let dh = '';
    /* 고른 원료가 있으면 그 줄을 맨 위에 올리고 굵게 — 선을 강조해 놓고
       값은 네 번째 줄에 있으면 눈으로 따라가기 어렵다. */
    const order = _iiPick
      ? c.series.filter((x) => x.key === _iiPick).concat(c.series.filter((x) => x.key !== _iiPick))
      : c.series;
    const rows = order.map((sr) => {
      const v = sr.values[i];
      if (v == null) return '';
      dh += `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3.5" fill="${sr.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
      const krw = (rate != null) ? ` (≈ ${fmtKrwShort(v * rate)}/톤)` : '';
      const m = momOf(sr);
      return `<div class="viz-tt-row${_iiPick === sr.key ? ' is-on' : ''}"><span class="viz-tt-swatch" style="background:${sr.color}"></span><span>${sr.key}</span>`
        + `<span class="viz-tt-val">${v.toLocaleString('en-US')} USD/톤${krw}`
        + `<span class="ii-tt-mom ${iiCls(m)}">${iiPct(m)}</span></span></div>`;
    }).join('');
    dots.innerHTML = dh;
    // 급등 띄가 깔린 달이면 어떤 원료가 뛰었는지 밝힌다
    const sg = (c.surgeAt && c.surgeAt[i]) || null;
    const sgRow = sg ? `<div class="ii-tt-surge">급등 +${II_SURGE_PCT}% 이상: `
      + sg.map((x) => `${escapeHtml(x.key)} ${iiPct(x.pct)}`).join(' · ') + '</div>' : '';
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.periods[i])}`
      + (isExt ? '<span class="ii-tt-ext">추세 연장 추정치</span>' : '')
      + `</div>${rows}${sgRow}`;
    const fr = fig.getBoundingClientRect();
    let left = clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  };
  overlay.addEventListener('mousemove', (evt) => move(evt.clientX, evt.clientY));
  overlay.addEventListener('mouseleave', clear);
  // 모바일: 탭·드래그에도 값이 뜨게 한다(운임지수 차트와 같은 방식)
  overlay.addEventListener('touchstart', (evt) => {
    const t = evt.touches[0]; if (t) move(t.clientX, t.clientY);
  }, { passive: true });
  overlay.addEventListener('touchmove', (evt) => {
    const t = evt.touches[0]; if (t) move(t.clientX, t.clientY);
  }, { passive: true });
  /* ★ touchend 에서 지우지 않는다 — 탭하면 손을 떼는 순간 사라져
     값을 읽을 수가 없다. 다른 곳을 다시 터치할 때 닫는다. */
  if (!_iiTouchDocWired) {
    _iiTouchDocWired = true;
    document.addEventListener('touchstart', (evt) => {
      const t = evt.target;
      if (t && t.closest && t.closest('.icis-overlay')) return;
      const fg = document.querySelector('#materialRoot .icis-figure');
      if (!fg) return;
      const tt = document.getElementById('icisTooltip');
      if (tt) tt.classList.remove('is-visible');
      const cr = fg.querySelector('.icis-cross'); if (cr) cr.style.opacity = '0';
      const dd = fg.querySelector('.icis-dots'); if (dd) dd.innerHTML = '';
    }, { passive: true });
  }

  /* ── 원료 선택 — 범례 알약 또는 위쪽 '원자재별 변동요인' 카드를 누르면
     그 원료만 진하게, 나머지는 흐리게. 같은 것을 다시 누르면 해제한다.
     ★ 다시 그리지 않고 클래스만 바꿈 — 연도 칩으로 다시 그릴 때는
       _iiPick 을 그대로 읽으므로 선택이 유지된다. */
  const applyPick = () => {
    fig.classList.toggle('is-iipick', !!_iiPick);
    fig.querySelectorAll('[data-k]').forEach((el) => {
      const on = !!_iiPick && el.getAttribute('data-k') === _iiPick;
      el.classList.toggle('is-on', on);
      if (el.hasAttribute('aria-pressed')) el.setAttribute('aria-pressed', String(on));
    });
  };
  const toggle = (el) => {
    const k = el.getAttribute('data-k');
    _iiPick = (_iiPick === k) ? null : k;
    applyPick();
  };
  fig.addEventListener('click', (e) => {
    const t = e.target.closest('.ii-legend-pick, .ii-mat[data-k]');
    if (t) { toggle(t); return; }
    if (e.target.closest('a')) return;           // 제목 링크는 원문으로 보낸다
    const ev = e.target.closest('.ii-ev__c[data-evfrom]');
    if (ev) iiShowEventYear(fig, ev);
  });
  fig.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest && e.target.closest('.ii-mat[data-k]');
    if (t) { e.preventDefault(); toggle(t); return; }
    const ev = e.target.closest && e.target.closest('.ii-ev__c[data-evfrom]');
    if (ev) { e.preventDefault(); iiShowEventYear(fig, ev); }
  });
  applyPick();
}

/** 조회 조건 조작 + [조회] + 표/차트 전환 + 내보내기 배선.
    ★ 조건을 만져도 결과는 그대로다 — [조회]를 눌러야 _ocQuery 가 바뀐다(실제 사이트와 동일).
    ★ 기준(term)을 바꾸면 고를 수 있는 연도와 기본 기간이 달라지므로 '조건 영역만'
      다시 그린다. 결과 영역은 건드리지 않는다(아직 조회한 것이 아니므로). */
function wireCrudeControls(root) {
  const fig = root.querySelector('.oil-figure');
  if (!fig || !_ocData || _ocData.error) return;
  const form = fig.querySelector('.oc-formwrap');

  if (form) {
    form.addEventListener('change', (e) => {
      const t = e.target;
      if (!t || !_ocForm) return;
      if (t.name === 'ocTerm') {
        _ocForm = ocFormFor(t.value, new Set(_ocForm.on));
        form.innerHTML = ocControlsHtml();
        return;
      }
      const k = t.getAttribute && t.getAttribute('data-oc');
      if (k) {
        _ocForm[k] = t.value;
      } else {
        const p = t.getAttribute && t.getAttribute('data-oc-prod');
        if (!p) return;
        if (t.checked) _ocForm.on.add(p); else _ocForm.on.delete(p);
      }
    });
    form.addEventListener('click', (e) => {
      const go = e.target.closest && e.target.closest('.oc-go');
      if (!go || !_ocForm) return;
      _ocQuery = { term: _ocForm.term, y0: _ocForm.y0, m0: _ocForm.m0,
        y1: _ocForm.y1, m1: _ocForm.m1, on: new Set(_ocForm.on) };
      renderMaterial();
    });
  }

  fig.addEventListener('click', (e) => {
    const v = e.target.closest && e.target.closest('[data-oc-view]');
    if (v) { _ocView = v.getAttribute('data-oc-view'); renderMaterial(); return; }
    const x = e.target.closest && e.target.closest('[data-oc-exp]');
    if (!x || !_ocQuery) return;
    const win = ocWindow(_ocQuery);
    const kind = x.getAttribute('data-oc-exp');
    if (kind === 'csv') ocExportCsv(_ocQuery, win);
    else if (kind === 'xls') ocExportXls(_ocQuery, win);
    else ocPrint(_ocQuery, win);
  });

  if (_ocQuery && _ocView === 'chart') wireOilChart();
}

/* ── 국제유가 (PETRONET 일일국제제품가격) ─────────────────────────────────
   원유 카드(oc*)와 같은 UI 패턴이다: 기준선택 → 기간 → 제품 → [조회].

   ★ 원유 카드의 함수를 재사용하지 않고 op* 로 따로 뒀다. oc* 는 _ocData/_ocQuery
     전역을 직접 읽어서, 공통화하려면 원유 카드를 고쳐야 한다. 두 카드가 서로를
     깨뜨리지 않게 이 저장소의 관례대로 '중복을 허용'한다.
     화면 스타일(.oc-*)은 그대로 함께 쓴다 — 모양은 같아야 하므로.
   ★ 제품은 기간을 '일' 단위까지 고른다(기준이 일일 때 연-월-일 드롭다운 세 쌍).
   ★ 요약행 계산 규칙은 원유에서 PETRONET 값과 대조해 확정한 것과 같다. */
const OP_COLORS = {
  gasoline95: '#C8102E', gasoline92: '#F97316', kerosene: '#F59E0B',
  diesel05: '#84CC16', diesel005: '#12B981', diesel0001: '#06B6D4',
  hsfo180: '#3B82F6', hsfo380: '#8B5CF6', naphtha: '#64748B',
};
const OP_DEFAULT_SPAN = { y: null, m: 12, w: 3, d: 1 };   // 기본 조회 폭(개월)
// 체크박스 라벨 옆 짧은 설명 — 라벨의 숫자가 '무슨 뜻인지'를 적는다(숫자를 되풀이하지 않는다).
// ★ 뜻풀이 근거는 PETRONET 조회 페이지 각주다: RON=옥탄가 · cst=동점도(센티스톡) 단위 ·
//   경유 0.5% 는 2012년 12월 1일 게시 중단(그 자리를 경유 0.001%(10ppm)이 대신한다).
// ★ 원유 카드와 같이, 조회 조건의 체크박스에만 쓴다. 표 머리·범례·CSV 는
//   payload 의 series.label 을 그대로 써야 하므로 건드리지 않는다.
const OP_ORIGIN = {
  gasoline95: '옥탄가(RON) 95 · 고옥탄 등급',
  gasoline92: '옥탄가(RON) 92 · 표준 등급',
  kerosene: '난방유 · 항공유 계열',
  diesel05: '황 함량 5,000ppm · 2012년 게시 중단',
  diesel005: '황 함량 500ppm',
  diesel0001: '황 함량 10ppm · 초저황',
  hsfo180: '선박 연료유 · cst는 점도 단위',
  hsfo380: '선박 연료유 · 180cst보다 점도 높음',
  naphtha: '석유화학 기초원료',
};

let _opData = null;     // sections.oil_product
let _opForm = null;     // 사용자가 만지는 중인 조건
let _opQuery = null;    // [조회]로 확정된 조건
let _opView = 'chart';  // 'chart' | 'table' — 차트보기가 첫째 단추이자 처음 보이는 화면
let _opChart = null;    // 차트 크로스헤어·툴팁 상태(원유와 분리)
let _opPick = null;     // '제품별 현황' 표에서 고른 제품 키 · null 이면 전체

function opTerm(t) {
  const d = _opData;
  return (d && !d.error && d.terms && d.terms[t]) || null;
}

/** 기간 비교 키 — 일 기준만 '일'까지 본다 */
function opKey(period, term) {
  const p = String(period);
  if (term === 'y') return p.slice(0, 4);
  if (term === 'd') return p.slice(0, 10);
  return p.slice(0, 7);
}

function opLabel(period, term) {
  const p = String(period);
  if (term === 'y') return p + '년';
  if (term === 'm') return p.slice(0, 4) + '년 ' + p.slice(5, 7) + '월';
  if (term === 'w') return p.slice(0, 4) + '년 ' + p.slice(5, 7) + '월 ' + p.split('W')[1] + '주';
  return p.slice(0, 4) + '년 ' + p.slice(5, 7) + '월 ' + p.slice(8, 10) + '일';
}

function opYears(term) {
  const t = opTerm(term);
  if (!t) return [];
  return Array.from(new Set(t.rows.map((r) => String(r.period).slice(0, 4)))).sort();
}

/** 기본 기간 — 마지막 데이터에서 OP_DEFAULT_SPAN 만큼 거슬러 연다 */
function opDefaultSpan(term) {
  const t = opTerm(term);
  if (!t || !t.rows.length) return null;
  const last = t.rows[t.rows.length - 1].period, first = t.rows[0].period;
  const p2 = (n) => String(n).padStart(2, '0');
  if (term === 'y') {
    return { y0: first.slice(0, 4), m0: '01', d0: '01', y1: last.slice(0, 4), m1: '12', d1: '31' };
  }
  const y1 = Number(last.slice(0, 4)), m1 = Number(last.slice(5, 7));
  const span = OP_DEFAULT_SPAN[term] || 12;
  let y0 = y1, m0 = m1 - span + 1;
  while (m0 <= 0) { y0 -= 1; m0 += 12; }
  const fy = Number(first.slice(0, 4)), fm = Number(first.slice(5, 7));
  if (y0 < fy || (y0 === fy && m0 < fm)) { y0 = fy; m0 = fm; }
  return { y0: String(y0), m0: p2(m0), d0: '01',
    y1: String(y1), m1: p2(m1), d1: (term === 'd' ? last.slice(8, 10) : '31') };
}

function opFormFor(term, keepOn) {
  const sp = opDefaultSpan(term) || { y0: '', m0: '01', d0: '01', y1: '', m1: '12', d1: '31' };
  return { term: term, y0: sp.y0, m0: sp.m0, d0: sp.d0, y1: sp.y1, m1: sp.m1, d1: sp.d1,
    on: keepOn || new Set((_opData && _opData.default_on) || []) };
}

function opWindow(q) {
  const t = opTerm(q.term);
  if (!t) return [];
  let a, b;
  if (q.term === 'y') { a = q.y0; b = q.y1; }
  else if (q.term === 'd') { a = q.y0 + '-' + q.m0 + '-' + q.d0; b = q.y1 + '-' + q.m1 + '-' + q.d1; }
  else { a = q.y0 + '-' + q.m0; b = q.y1 + '-' + q.m1; }
  const lo = a <= b ? a : b, hi = a <= b ? b : a;
  return t.rows.filter((r) => {
    const k = opKey(r.period, q.term);
    return k >= lo && k <= hi;
  });
}

function opOnSeries(q) {
  const d = _opData;
  if (!d || d.error) return [];
  return (d.series || []).filter((s) => q.on.has(s.key))
    .map((s) => ({ key: s.key, label: s.label, color: OP_COLORS[s.key] || 'var(--slate)' }));
}

/* 요약행 — 규칙은 원유 카드와 같다(PETRONET 값과 대조해 확정).
   비교 대상은 '받아둔 전 구간'에서 찾는다 — 조회 창 밖의 과거가 필요하다. */
function opShift(iso, dy, dm, dd) {
  const Y = Number(iso.slice(0, 4)), M = Number(iso.slice(5, 7)), D = Number(iso.slice(8, 10));
  let yy = Y + (dy || 0), mm = M + (dm || 0);
  yy += Math.floor((mm - 1) / 12);
  mm = ((mm - 1) % 12 + 12) % 12 + 1;
  const dim = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const t = new Date(Date.UTC(yy, mm - 1, Math.min(D, dim)));
  t.setUTCDate(t.getUTCDate() + (dd || 0));
  return t.toISOString().slice(0, 10);
}

function opAtOrBefore(rows, target) {
  let hit = null;
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].period <= target) hit = rows[i]; else break;
  }
  return hit;
}

function opSummaryRows(q, win) {
  const t = opTerm(q.term);
  if (!t || !win.length) return [];
  const all = t.rows, last = win[win.length - 1];
  const i = all.indexOf(last);
  const keys = opOnSeries(q).map((s) => s.key);
  const back = (n) => ((i - n >= 0) ? all[i - n] : null);
  const find = (p) => all.filter((r) => r.period === p)[0] || null;
  const out = [];
  const push = (label, prev) => {
    const vals = {};
    keys.forEach((k) => {
      vals[k] = (!prev || last[k] == null || prev[k] == null)
        ? null : Math.round((last[k] - prev[k]) * 100) / 100;
    });
    out.push({ label: label, vals: vals, kind: 'delta' });
  };
  const p = String(last.period);
  if (q.term === 'd') {
    push('전일비', back(1));
    push('전주비', opAtOrBefore(all, opShift(p, 0, 0, -7)));
    push('전월동일비', opAtOrBefore(all, opShift(p, 0, -1, 0)));
    push('전년동일비', opAtOrBefore(all, opShift(p, -1, 0, 0)));
  } else if (q.term === 'm') {
    push('전월비', back(1));
    push('전년동월비', find((Number(p.slice(0, 4)) - 1) + '-' + p.slice(5, 7)));
  } else if (q.term === 'w') {
    push('전주비', back(1));
    push('전월동주비', back(4));
    push('전년동주비', find((Number(p.slice(0, 4)) - 1) + '-' + p.slice(5, 7) + '-W' + p.split('W')[1]));
  } else {
    push('전년비', back(1));
  }
  const avg = {};
  keys.forEach((k) => {
    const v = win.map((r) => r[k]).filter((x) => x != null);
    avg[k] = v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
  });
  out.push({ label: '평균', vals: avg, kind: 'avg' });
  return out;
}

function opNum(v) { return (v == null) ? '-' : Number(v).toFixed(2); }

/** 배럴당 USD → 원화 보조 표기. 환율이 없으면 null(→ 달러만 보인다).
    ★ 톤당 원료가와 자릿수가 달라 fmtKrwShort 를 쓰지 않는다.
      1만 원 이상은 '14.7만'(만 단위 소수 1자리), 그 미만은 '9,853'(원 단위 전체).
    ★ 환율·기준일은 이미 있는 krwRate/krwAsOf 를 그대로 쓴다(usd_krw 섹션 = ECB 기반
      Frankfurter, 키 불필요·매일 자동 수집). 여기서 새로 수집하지 않는다. */
function opKrw(usd) {
  const rate = krwRate('USD');
  if (rate == null || usd == null || !isFinite(Number(usd))) return null;
  const w = Number(usd) * rate, sign = w < 0 ? '-' : '', a = Math.abs(w);
  return (a >= 1e4) ? (sign + (a / 1e4).toFixed(1) + '만 원')
    : (sign + Math.round(a).toLocaleString('ko-KR') + '원');
}

/** 표 셀 안쪽 — 달러 값 아래 작은 글씨로 원화. 환율이 없으면 달러만 남는다. */
function opCell(v) {
  const k = opKrw(v);
  return '<span class="op-usd">' + opNum(v) + '</span>'
    + (k ? '<span class="op-krw">≈ ' + escapeHtml(k) + '</span>' : '');
}

/** 기준선택 · 기간(연-월-일) · 제품 · [조회] */
function opControlsHtml() {
  const f = _opForm;
  if (!f) return '';
  const sel = (name, val, opts) => '<select class="oc-sel" data-op="' + name + '">'
    + opts.map((o) => '<option value="' + escapeHtml(o[0]) + '"'
      + (String(o[0]) === String(val) ? ' selected' : '') + '>' + escapeHtml(o[1]) + '</option>').join('')
    + '</select>';
  const yOpts = opYears(f.term).map((y) => [y, y + '년']);
  const two = (n) => String(n).padStart(2, '0');
  const mOpts = Array.from({ length: 12 }, (_, i) => [two(i + 1), two(i + 1) + '월']);
  const dOpts = Array.from({ length: 31 }, (_, i) => [two(i + 1), two(i + 1) + '일']);
  const showM = f.term !== 'y', showD = f.term === 'd';

  const terms = OC_TERMS.map((t) => '<label class="oc-radio">'
    + '<input type="radio" name="opTerm" value="' + t[0] + '"'
    + (f.term === t[0] ? ' checked' : '') + '>' + escapeHtml(t[1]) + '</label>').join('');
  const prods = ((_opData && _opData.series) || []).map((s) => '<label class="oc-check oc-check--origin">'
    + '<input type="checkbox" data-op-prod="' + escapeHtml(s.key) + '"'
    + (f.on.has(s.key) ? ' checked' : '') + '>'
    + '<span class="oc-swatch" style="background:' + (OP_COLORS[s.key] || 'var(--slate)') + '"></span>'
    + '<span class="oc-name">' + escapeHtml(s.label) + '</span>'
    + (OP_ORIGIN[s.key] ? '<span class="oc-note">(' + escapeHtml(OP_ORIGIN[s.key]) + ')</span>' : '')
    + '</label>').join('');

  return '<div class="oc-form">'
    + '<div class="oc-row"><span class="oc-lab">기준선택</span><div class="oc-ctl">' + terms + '</div></div>'
    + '<div class="oc-row"><span class="oc-lab">기간</span><div class="oc-ctl">'
    + sel('y0', f.y0, yOpts) + (showM ? sel('m0', f.m0, mOpts) : '') + (showD ? sel('d0', f.d0, dOpts) : '')
    + '<span class="oc-tilde">~</span>'
    + sel('y1', f.y1, yOpts) + (showM ? sel('m1', f.m1, mOpts) : '') + (showD ? sel('d1', f.d1, dOpts) : '')
    + '</div></div>'
    + '<div class="oc-row"><span class="oc-lab">제품</span><div class="oc-ctl oc-ctl--wrap">' + prods + '</div></div>'
    + '<div class="oc-row oc-row--go"><span class="oc-lab"></span>'
    + '<div class="oc-ctl"><button type="button" class="oc-go op-go">조회</button></div></div>'
    + '</div>';
}

function opSpanText(q, win) {
  if (!win.length) return '';
  return opLabel(win[0].period, q.term) + ' ~ ' + opLabel(win[win.length - 1].period, q.term);
}

function opTableHtml(q, win) {
  const ser = opOnSeries(q);
  if (!ser.length) return '<div class="chart-empty">제품을 하나 이상 선택하고 [조회]를 누르세요.</div>';
  if (!win.length) return '<div class="chart-empty">선택한 기간에 데이터가 없습니다.</div>';
  const ext = {};
  ser.forEach((s) => {
    const v = win.map((r) => r[s.key]).filter((x) => x != null);
    ext[s.key] = v.length ? { lo: Math.min.apply(null, v), hi: Math.max.apply(null, v) } : null;
  });
  const head = '<tr><th class="oc-th-p">' + escapeHtml(opTerm(q.term).label) + '</th>'
    + ser.map((s) => '<th><span class="oc-swatch" style="background:' + s.color + '"></span>'
      + escapeHtml(s.label) + '</th>').join('') + '</tr>';
  const body = win.map((r) => '<tr><td class="oc-td-p">' + escapeHtml(opLabel(r.period, q.term)) + '</td>'
    + ser.map((s) => {
      const v = r[s.key], e = ext[s.key];
      let cls = '';
      if (v != null && e && e.lo !== e.hi) cls = (v === e.lo) ? ' oc-min' : (v === e.hi ? ' oc-max' : '');
      return '<td class="oc-num' + cls + '">' + opCell(v) + '</td>';
    }).join('') + '</tr>').join('');
  const sums = opSummaryRows(q, win).map((s) => '<tr class="oc-sum oc-sum--' + s.kind + '">'
    + '<td class="oc-td-p">' + escapeHtml(s.label) + '</td>'
    + ser.map((x) => {
      const v = s.vals[x.key];
      const sign = (s.kind === 'delta' && v != null && v > 0) ? '+' : '';
      const cls = (s.kind !== 'delta' || v == null) ? '' : (v > 0 ? ' oc-up' : (v < 0 ? ' oc-down' : ''));
      if (v == null) return '<td class="oc-num' + cls + '">-</td>';
      // ★ 원화도 달러와 같은 sign 을 쓴다 — 평균 행에 '+' 가 붙지 않게.
      const kw = opKrw(v);
      return '<td class="oc-num' + cls + '"><span class="op-usd">' + sign + opNum(v) + '</span>'
        + (kw ? '<span class="op-krw">≈ ' + sign + escapeHtml(kw) + '</span>' : '')
        + '</td>';
    }).join('') + '</tr>').join('');
  return '<div class="oc-tablewrap"><table class="oc-table">'
    + '<thead>' + head + '</thead><tbody>' + body + sums + '</tbody></table></div>';
}

function opMatrix(q, win) {
  const ser = opOnSeries(q);
  const rows = [[opTerm(q.term).label].concat(ser.map((s) => s.label))];
  win.forEach((r) => rows.push([opLabel(r.period, q.term)].concat(ser.map((s) => opNum(r[s.key])))));
  opSummaryRows(q, win).forEach((s) => rows.push([s.label].concat(ser.map((x) => {
    const v = s.vals[x.key];
    return v == null ? '-' : ((s.kind === 'delta' && v > 0 ? '+' : '') + opNum(v));
  }))));
  return rows;
}

function opFileName(q, ext) {
  const a = q.y0 + (q.term === 'y' ? '' : q.m0) + (q.term === 'd' ? q.d0 : '');
  const b = q.y1 + (q.term === 'y' ? '' : q.m1) + (q.term === 'd' ? q.d1 : '');
  return '국제제품가_' + opTerm(q.term).label + '_' + a + '-' + b + '.' + ext;
}

function opExportCsv(q, win) {
  const csv = opMatrix(q, win)
    .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
  ocSave(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }), opFileName(q, 'csv'));
}

function opExportXls(q, win) {
  const rows = opMatrix(q, win);
  const tbl = '<table border="1">' + rows.map((r, i) => '<tr>'
    + r.map((c) => (i ? '<td>' : '<th>') + escapeHtml(c) + (i ? '</td>' : '</th>')).join('')
    + '</tr>').join('') + '</table>';
  const html = '<html><head><meta charset="utf-8"></head><body>'
    + '<h3>국제유가 (PETRONET 일일국제제품가격) · ' + escapeHtml(opSpanText(q, win))
    + ' · 단위 ' + escapeHtml((_opData && _opData.unit) || '$/배럴') + '</h3>'
    + tbl + '</body></html>';
  ocSave(new Blob(['﻿' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
    opFileName(q, 'xls'));
}

function opPrint(q, win) {
  const rows = opMatrix(q, win);
  const tbl = '<table>' + rows.map((r, i) => '<tr>'
    + r.map((c) => (i ? '<td>' : '<th>') + escapeHtml(c) + (i ? '</td>' : '</th>')).join('')
    + '</tr>').join('') + '</table>';
  const w = window.open('', '_blank');
  if (!w) { window.alert('팝업이 차단되어 인쇄 창을 열지 못했습니다.'); return; }
  w.document.write('<html><head><meta charset="utf-8"><title>국제제품가 (PETRONET)</title>'
    + '<style>body{font-family:sans-serif;padding:20px}h3{margin:0 0 4px}'
    + 'p{margin:0 0 12px;color:#555;font-size:12px}table{border-collapse:collapse;font-size:12px}'
    + 'th,td{border:1px solid #999;padding:4px 8px;text-align:right}'
    + 'th:first-child,td:first-child{text-align:left}</style></head><body>'
    + '<h3>국제유가 (PETRONET 일일국제제품가격)</h3><p>' + escapeHtml(opSpanText(q, win))
    + ' · 단위 ' + escapeHtml((_opData && _opData.unit) || '$/배럴')
    + ' · 출처 한국석유공사 PETRONET</p>' + tbl + '</body></html>');
  w.document.close(); w.focus(); w.print();
}

/** 제품 선그래프 — 원유 차트와 같은 모양이지만 상태(_opChart)를 따로 둔다 */
function buildProductChart(rows, onSeries, term, hOpt, bands) {
  const n = rows.length;
  if (!n) { _opChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  const series = (onSeries || []).map((s) => ({
    key: s.key, label: s.label, color: s.color || 'var(--slate)',
    values: rows.map((r) => (r[s.key] == null ? null : r[s.key])),
  }));
  const periods = rows.map((r) => opLabel(r.period, term));
  if (!series.length) { _opChart = null; return '<div class="chart-empty">제품을 하나 이상 선택하세요.</div>'; }
  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  if (!all.length) { _opChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  let ymin = Math.min.apply(null, all), ymax = Math.max.apply(null, all);
  const yp = (ymax - ymin) * 0.1 || 5; ymin = Math.max(0, ymin - yp); ymax += yp;

  // ★ 뷰박스 높이만 이 차트에서 늘린다. 공용 VIZ_H(158)를 바꾸면 대시보드의
  //   차트 전부가 같이 커진다 — 여기만 hOpt 로 받는다.
  //   SVG 는 width:100% + preserveAspectRatio 라 실제 높이가 '폭 × H/W' 로 정해진다.
  //   그래서 표(8개 제품, 약 290px)와 키를 맞추려면 이 비율을 키우는 수밖에 없다.
  const W = VIZ_W, H = (hOpt && isFinite(hOpt)) ? hOpt : VIZ_H;
  const padL = 42, padR = 16, padT = VIZ_PAD_T, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">$${Math.round(val)}</text>${vizKrwTick(padL - 6, y, val, krwRate('USD'))}`;
  }).join('');
  const xticks = vizTickIdx(n, plotW).map((i) => {
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(periods[i])}</text>`;
  }).join('');
  /* ★ 제품마다 <g> 로 묶는다 — 표에서 한 줄을 고르면 이 묶음 단위로 흐려진다
     (CSS 가 처리하므로 선 모양·좌표 계산은 그대로다). */
  const lines = series.map((s) => {
    let d = '', started = false;
    s.values.forEach((v, i) => {
      if (v == null) return;
      d += `${started ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `; started = true;
    });
    if (!d) return '';
    return `<g class="opl${_opPick === s.key ? ' is-on' : ''}" data-k="${escapeHtml(s.key)}">`
      + `<path class="opl__ln" d="${d.trim()}" fill="none" stroke="${s.color}" stroke-width="1.9"`
      + ` stroke-linejoin="round" stroke-linecap="round"/></g>`;
  }).join('');

  /* ── 고른 제품의 가격 배지 ──
     ★ 숫자는 차트에서 다시 계산하지 않고 '제품별 현황' 표와 똑같은 oilpStat() 을
       그대로 쓴다. 표는 언제나 '월별 자료'의 마지막 두 달로 전월비를 내는데,
       위 기준선택이 일/주/년이면 차트의 마지막 점은 다른 날짜일 수 있다. 그래서
       배지에 기준월을 같이 적어 어느 시점 값인지 분명히 한다(값을 맞추려고
       차트 쪽을 고쳐 쓰지 않는다 — 그러면 표와 숫자가 어긋난다).
     ★ 마커는 그 선이 실제로 끝나는 점에 찍는다. */
  let pickBadge = '';
  const ps = series.filter((x) => x.key === _opPick)[0];
  if (ps) {
    let li = -1;
    ps.values.forEach((v, i) => { if (v != null) li = i; });
    const st = oilpStat(ps.key);
    if (li >= 0 && st) {
      const px = X(li), py = Y(ps.values[li]);
      const krwT = krwOf(st.v, '배럴');
      const momT = matPct(st.mom);
      const momC = st.mom == null ? 'var(--muted)'
        : (st.mom > 0.05 ? 'var(--accent)' : (st.mom < -0.05 ? 'var(--blue)' : 'var(--slate)'));
      const lines2 = [oilUsd(st.v, 2), krwT, momT + '  전월 대비 · ' + st.ym].filter(Boolean);
      const bw = Math.max(78, Math.max.apply(null, lines2.map((t) => t.length * 4.6)) + 14);
      const bh = 15 + lines2.length * 11;
      // 오른쪽 끝에서 잘리지 않게, 위아래로도 플롯 안에 들어오게 자리를 잡는다
      let bx = px + 8;
      if (bx + bw > padL + plotW) bx = px - 8 - bw;
      bx = Math.max(padL + 1, Math.min(padL + plotW - bw - 1, bx));
      let by = py - bh / 2;
      by = Math.max(padT + 1, Math.min(padT + plotH - bh - 1, by));
      pickBadge = `<g class="opl-badge" aria-hidden="true">`
        + `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3.6" fill="${ps.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`
        + `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh}" rx="6"`
        + ` fill="var(--card)" stroke="${ps.color}" stroke-width="1.4"/>`
        + `<text x="${(bx + 7).toFixed(1)}" y="${(by + 13).toFixed(1)}" font-size="10" font-weight="900" fill="var(--ink)">${escapeHtml(lines2[0])}</text>`
        + (krwT ? `<text x="${(bx + 7).toFixed(1)}" y="${(by + 24).toFixed(1)}" font-size="7.5" font-weight="600" fill="var(--muted)">${escapeHtml(krwT)}</text>` : '')
        + `<text x="${(bx + 7).toFixed(1)}" y="${(by + bh - 4).toFixed(1)}" font-size="7.5" font-weight="800" fill="${momC}">${escapeHtml(momT)}`
        + `<tspan font-weight="600" fill="var(--muted)">  전월 대비 · ${escapeHtml(st.ym)}</tspan></text>`
        + `</g>`;
    }
  }

  const bandSvg = oilBandsSvg(bands, { X, n, padL, padT, plotW, plotH, W });
  _opChart = { periods, series, bands: bands || [], geom: { X, Y, n, W, padL } };
  const legend = '<div class="viz-legend">' + series.map((s) =>
    '<span class="viz-legend__item"><span class="viz-legend__swatch" style="background:'
    + s.color + '"></span>' + escapeHtml(s.label) + '</span>').join('') + '</div>';
  return legend + `<svg class="viz-svg oilp-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="국제제품가 추이">
      ${grid}${bandSvg}${xticks}${lines}${pickBadge}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="oilp-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="oilp-dots"></g>
      <rect class="oilp-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
      ${msEventsSvg('oil_price', rows.map((r) => r.period), X, padT, plotH, W)}
    </svg>`;
}

/** 제품 차트 크로스헤어 + 툴팁(원유 차트와 분리된 DOM·상태) */
function wireProductChart() {
  const fig = document.querySelector('#materialRoot .oilp-figure');
  const tip = document.getElementById('oilpTooltip');
  if (!fig || !tip || !_opChart) return;
  const svg = fig.querySelector('.oilp-svg');
  if (!svg) return;
  const overlay = svg.querySelector('.oilp-overlay');
  const cross = svg.querySelector('.oilp-cross');
  const dots = svg.querySelector('.oilp-dots');
  const c = _opChart, g = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  overlay.addEventListener('mousemove', (evt) => {
    const rect = svg.getBoundingClientRect();
    const sx = (evt.clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    let dh = '', rows = '';
    c.series.forEach((s) => {
      const v = s.values[i];
      if (v == null) return;
      dh += `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3" fill="${s.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
      const kw = opKrw(v);
      rows += `<div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${s.color}"></span><span>${escapeHtml(s.label)}</span><span class="viz-tt-val">$${v.toFixed(2)}${kw ? ` <span class="op-krw op-krw--tt">≈ ${escapeHtml(kw)}</span>` : ''}</span></div>`;
    });
    if (!rows) { clear(); return; }
    dots.innerHTML = dh;
    // 지금 가리키는 지점이 속한 구간을 카드·음영 양쪽에서 진하게(원유 차트와 같게)
    const band = (c.bands || []).find((b) => i >= b.a && i <= b.b);
    oilHiEra(fig, band ? String(band.idx) : null);
    const bandName = band
      ? `<span class="oil-tt-era" style="color:${band.color}">${escapeHtml(band.era.title || '')}</span>` : '';
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.periods[i])}${bandName}</div>${rows}`;
    const fr = fig.getBoundingClientRect();
    let left = evt.clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = evt.clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${evt.clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  });
  overlay.addEventListener('mouseleave', clear);
}

/** 균등 간격으로 최대 max 개만 고른다(양 끝은 항상 포함).
    ★ 원유·석유제품 차트가 X축 눈금을 솎아낼 때 쓴다. */
function orTickIdx(n, max) {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  const out = [];
  for (let k = 0; k < max; k += 1) out.push(Math.round((k * (n - 1)) / (max - 1)));
  return out.filter((v, i, a) => a.indexOf(v) === i);
}

/** 리포트 전용 그래프. 라벨은 대표 계열의 최고·최저·최근 3곳에만 단다.
    ★ 카드 본문의 buildOilChart / buildProductChart 는 건드리지 않는다. */
/** 단위에 '배럴' 이 들어 있으면 그게 얼마만큼인지 옆에 적는다.
 *  ★ 배럴은 장 볼 때 쓰는 단위가 아니라 '$/배럴' 만 봐서는 양이 가늠되지 않는다.
 *    (원유 1배럴 = 42 US 갤런 ≈ 159 L)
 *  ★ 단위 문자열을 보고 판단한다 — 단위가 바뀌는 카드(원/리터 등)에서
 *    엉뚱한 설명이 붙지 않게.
 *  ★ who 는 '원유' 처럼 무엇을 재는 배럴인지. 석유제품 카드에서는 비워 둔다 —
 *    부피는 같지만 '원유 기준' 이라고 적으면 휘발유·경유 표 위에서 어긋난다. */
function barrelNote(unit, who) {
  if (!/배럴/.test(String(unit || ''))) return '';
  return ' <span class="oc-unit">· ' + (who ? escapeHtml(who) + ' 기준으로 ' : '')
    + '1배럴 ≈ 159리터입니다</span>';
}

// 배너의 '데이터 기준'은 대표 제품의 마지막 관측월(수집 시각이 아니다)
function opHeroDay() {
  const opPts = msPtsPetro(_opData, OILP_BASE_KEY);
  return opPts.length ? opPts[opPts.length - 1].k : '';
}

function renderOilProductHtml() {
  const unit = (_opData && !_opData.error && _opData.unit) || '$/배럴';
  const opDay = opHeroDay();
  const head = vizHero('fuel', '국제유가·석유제품 (PETRONET)',
    (_oilpIns && _oilpIns.hero && _oilpIns.hero.subtitle) || '', opDay, null, '데이터 기준',
    null, '주요 석유제품의 최근 흐름과 변동 요인을 분석')
    + `<div class="viz-head"><div>
      <div class="viz-sub">일일국제제품가격 · 휘발유·등유·경유·중유·나프타 (${escapeHtml(unit)})</div>
    </div></div>`
    // ★ 대표제품 4카드 + 인사이트 카드는 [조회] 뒤에만 낸다(섹션 공통 규칙)
    + (_opQuery ? oilpLead() : '');
  const cap = capSrc('출처: 한국석유공사 PETRONET · 일일국제제품가격', SRC_LINKS.oilProduct);
  if (!_opData) {
    return `<div class="viz-root viz-figure oilp-figure">${head}`
      + '<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div>' + `${cap}</div>`;
  }
  if (_opData.error) {
    return `<div class="viz-root viz-figure oilp-figure">${head}`
      + '<div class="chart-empty">데이터를 불러오지 못했습니다 (PETRONET 접근 차단 가능)</div>'
      + `${cap}</div>`;
  }
  const controls = '<div class="oc-formwrap op-formwrap">' + opControlsHtml() + '</div>';
  let body;
  if (!_opQuery) {
    body = '<div class="icis-prompt">기준·기간·제품을 고르고 [조회]를 누르세요</div>';
  } else {
    const q = _opQuery, win = opWindow(q);
    const tools = '<div class="oc-result__head">'
      + '<div class="oc-span">' + escapeHtml(opSpanText(q, win))
      + ' <span class="oc-unit">(단위: ' + escapeHtml(unit) + ')</span>'
      + barrelNote(unit) + '</div>'
      + '<div class="oc-tools">'
      + '<button type="button" class="oc-tool' + (_opView === 'chart' ? ' is-on' : '') + '" data-op-view="chart">차트보기</button>'
      + '<button type="button" class="oc-tool' + (_opView === 'table' ? ' is-on' : '') + '" data-op-view="table">표보기</button>'
      /* ★ [csv 저장]과 [엑셀저장]을 하나로 합쳤다. 둘 다 결국 엑셀에서 열리는
         같은 표라 버튼만 둘로 보였다. 남긴 쪽은 CSV 다 — 엑셀이 '형식이
         확장자와 다릅니다' 경고 없이 바로 열고, 다른 프로그램에서도 읽힌다.
         (옛 .xls 는 표를 HTML 로 적어 확장자만 바꾼 것이었다.)
         opExportXls 함수는 남겨 뒀으니 되살리려면 버튼만 다시 붙이면 된다. */
      + '<button type="button" class="oc-tool" data-op-exp="csv" title="'
        + NOTE_EXPORT + '">엑셀 저장</button>'
      + '<button type="button" class="oc-tool" data-op-exp="print">인쇄하기</button>'
      + '</div></div>';
    // 차트 음영과 구간 카드가 같은 계산을 나눠 쓴다 — 둘이 어긋나지 않게 한 번만 구한다
    const opEras = (_oilpIns && Array.isArray(_oilpIns.eras)) ? _oilpIns.eras : [];
    const opBands = oilBandRanges(win, q.term, opEras);
    const result = (_opView === 'chart')
      ? vizUnitCap(unit, 'USD') + buildProductChart(win, opOnSeries(q), q.term, OILP_CHART_H, opBands)
        + '<div class="viz-tooltip" id="oilpTooltip"></div>'
      : opTableHtml(q, win);
    // ① 차트(좌) + 제품별 현황 표(우). 표보기일 때는 표가 이미 넓으니 나란히 두지 않는다.
    const opRow = (_opView === 'chart')
      ? `<div class="oilp-row"><div class="oilp-row__main">${result}</div>${oilpTable(q)}</div>`
      : result;
    /* ★ 뺀 것 — 주요 변동요인 분석(oilpFactors) · 향후 3개월 전망(oilpScenarios) ·
       시사점 및 대응 방안(oilpActions) · 하단 핵심 요약(oilpInsightBox).
       원유 카드에서 지운 것과 같은 성격의 서술 카드다.
       대신 원유 카드처럼 '가격 추이 및 핵심 이벤트' 구간 패널을 붙인다 —
       차트에 칠해진 음영이 무엇인지 설명하는 것이라 그림 바로 아래에 둔다.
       함수는 모두 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
    body = tools + opRow
      + oilErasPanel(opEras, opBands, '주요 석유제품 가격 추이 및 핵심 이벤트')
      + msFactorsHtml('oil_price');
  }
  const note = (_opData.note ? '<div class="g-note">' + escapeHtml(_opData.note) + '</div>' : '');
  // 적용 환율·기준일 — 이미 있는 krwNote()(usd_krw 섹션 기반)를 그대로 쓴다
  const fxnote = _opQuery ? krwNote('USD') : '';
  /* 고른 제품이 있을 때만 흐림 규칙을 켠다(CSS 가 .is-oppick 을 본다) */
  const pickCls = (_opPick && _opView === 'chart') ? ' is-oppick' : '';
  return `<div class="viz-root viz-figure oilp-figure${pickCls}">${head}${controls}${body}${fxnote}${note}${cap}</div>`;
}

/* ══ 석유제품 인사이트 대시보드 ═══════════════════════════════════════════
   상단 대표제품 4카드 + 인사이트 → ① 차트(좌) + 제품별 현황 표(우)
   → ② 변동요인 4카드 → ③ 시나리오 표 → ④ 시사점 3카드 → 하단 요약
   ★ 조회 조건(기준·기간·제품)은 건드리지 않는다.
   ★★ 시나리오 수치는 통계 모델이 아니다 — 유가(원유) 위젯과 같은 계산
     (최근 12개월 추세 + 최근 6개월 변동성)이고 화면에 '추정치'라고 적는다. */
const OILP_DATA_URL = 'public/data/oilp-insights.json';
let _oilpIns = null;

const OILP_BASE_KEY = 'gasoline95';   // 시나리오 기준 제품(대표 제품)
// 차트 뷰박스 높이 — 옆에 붙는 '제품별 현황' 표(8개 제품 + 머리글 + 각주, 약 290px)와
// 키가 비슷해지도록 잡았다. 폭 840px 기준 840×250/720 ≈ 292px.
// 공용 VIZ_H(158)로는 840×158/720 ≈ 184px 밖에 안 돼 표 아래가 크게 비었다.
const OILP_CHART_H = 250;

async function fetchOilpInsights() {
  try {
    const res = await fetch(OILP_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _oilpIns = d;
  } catch (e) {
    _oilpIns = null;
    console.warn('[oilp-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 제품 하나의 최근값·전월비·기준월. 관측이 모자라면 null */
function oilpStat(key) {
  const pts = msPtsPetro(_opData, key);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1], prev = pts[pts.length - 2];
  return {
    ym: last.k, v: last.v,
    mom: prev.v ? ((last.v - prev.v) / prev.v) * 100 : null,
  };
}

/* ══ 석유제품 9종 요약 카드 ═══════════════════════════════════════════════
   ★ 원유 4종 카드(.ocx*)와 같은 틀을 쓴다 — 같은 클래스를 달았으므로 CSS 를
     한 줄도 복사하지 않았다.
   ★ 값은 '제품별 현황' 표와 같은 oilpStat(key) 다. 기준월이 다른 제품
     (경유 0.5% 는 2012-12 에서 게시 중단)은 그 제품의 마지막 관측월을 적는다 —
     같은 달로 맞추지 않는다(표의 '기준' 열과 같다).
   ★ 카드에 data-op-key 를 달아 두면 표 행 클릭과 같은 핸들러가 받는다.
     카드 › 를 눌러도 표 행을 눌러도 _opPick 하나를 토글하므로 둘이 늘 같은
     상태를 가리킨다(강조는 차트보기일 때 보인다 — 표보기에는 차트가 없다). */
const OPX_SPAN = 12;      /* 미니 차트에 쓸 최근 개월 수 */

/* 제품 성격을 알아볼 선 아이콘 — 인라인 SVG 로 직접 그린다.
   (데이터의 icons 는 이모지라 원유 카드의 선 아이콘과 모양이 섞인다) */
const OPX_ICONS = {
  pump: '<path d="M3 13.5V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 9 4v9.5"/>'
    + '<path d="M2 13.5h8"/><path d="M4.5 5.5h3v2h-3z"/>'
    + '<path d="M9 7h2.2a1 1 0 0 1 1 1v3a1.1 1.1 0 0 0 2.2 0V6.2l-1.6-1.6"/>',
  plane: '<path d="M14 6.6 9.4 7.9l-3.1-3-1.3.4 2 3.1-2.3.7-1.4-1-.9.3 1.2 2 .6 2 .9-.3.1-1.7 2.3-.7.3 3.6 1.3-.4.5-4.3L14 8Z"/>',
  truck: '<path d="M1.5 4.5h7v6h-7z"/><path d="M8.5 6.5h2.6l2.4 2.2v1.8h-5z"/>'
    + '<circle cx="4" cy="12" r="1.2"/><circle cx="11" cy="12" r="1.2"/>',
  ship: '<path d="M2.5 9.5h11l-1.6 3.2a1 1 0 0 1-.9.55H5a1 1 0 0 1-.9-.55z"/>'
    + '<path d="M4.5 9.5V6h7v3.5"/><path d="M8 6V3.2"/><path d="M6.3 3.2h3.4"/>',
  flask: '<path d="M6.4 2.5v3.8L3.2 11.6A1.2 1.2 0 0 0 4.2 13.5h7.6a1.2 1.2 0 0 0 1-1.9L9.6 6.3V2.5"/>'
    + '<path d="M5.6 2.5h4.8"/><path d="M5 9.8h6"/>',
};
const OPX_ICON_FOR = {
  gasoline95: 'pump', gasoline92: 'pump', kerosene: 'plane',
  diesel05: 'truck', diesel005: 'truck', diesel0001: 'truck',
  hsfo180: 'ship', hsfo380: 'ship', naphtha: 'flask',
};
function opxIcon(key) {
  return '<span class="ocx__ico" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3"'
    + ' stroke-linecap="round" stroke-linejoin="round">'
    + (OPX_ICONS[OPX_ICON_FOR[key]] || '') + '</svg></span>';
}

/** 제품 카드 9장 + (기존) 인사이트 카드 */
function oilpLead() {
  if (!_opData || _opData.error) return '';
  const cards = (_opData.series || []).map((s) => {
    const st = oilpStat(s.key);
    if (!st) return '';
    const tone = OP_COLORS[s.key] || 'var(--slate)';
    const pts = msPtsPetro(_opData, s.key);
    const krw = krwOf(st.v, '배럴');
    const pick = (_opPick === s.key);
    const desc = OP_ORIGIN[s.key] || '';
    return '<div class="ocx opx" style="--xt:' + tone + '"'
      + ' data-op-key="' + escapeHtml(s.key) + '" role="button" tabindex="0"'
      + ' aria-pressed="' + pick + '"' + (pick ? ' data-opx-on="1"' : '') + '>'
      + '<div class="ocx__hd">' + opxIcon(s.key)
      + '<div class="ocx__nm">'
      + '<span class="ocx__en">' + escapeHtml(s.label) + '</span>'
      + '<span class="ocx__ko">' + escapeHtml(desc || '$/배럴') + '</span>'
      + '</div>'
      + '<span class="opx__go" aria-hidden="true">\u203A</span>'
      + '</div>'
      + '<div class="ocx__row">'
      + '<div class="ocx__left">'
      + '<div class="ocx__v">' + matVal(st.v, '$/배럴', 2) + '</div>'
      + (krw ? '<div class="ocx__krw">' + escapeHtml(krw) + '</div>' : '')
      + '</div>'
      + '<div class="ocx__right">'
      + '<div class="ocx__mom">'
      + (st.mom == null || !isFinite(st.mom)
        ? '<b class="ocx-na">—</b>'
        : '<b class="ms-badge__val ' + iiCls(st.mom) + '">' + matPct(st.mom) + '</b>')
      + '</div>'
      + '<div class="ocx__asof">' + escapeHtml(st.ym) + ' 기준 · 전월비</div>'
      + '</div></div>'
      + ocxSpark(pts, tone, OPX_SPAN)
      + '</div>';
  }).join('');
  if (!cards) return '';
  /* ★ '주요 인사이트 요약' 카드는 내렸다. 거기 적히던 세 줄(OPEC+ 감산 · 중동
     지정학 리스크 · 계절적 수요)은 oilp-insights.json 의 bullets 에 손으로 적어
     둔 문장이지, 이 화면의 데이터로 확인되는 내용이 아니었다.
     JSON 은 그대로 두었으니(수집 대상 파일이다) 되살리려면 여기서 다시 읽으면 된다. */
  return '<div class="opx-grid">' + cards + '</div>'
    + '<div class="ii-cap ocx-note">미니 차트의 세로 범위는 카드별로 다릅니다'
    + ' · 최근 ' + OPX_SPAN + '개월 월별 가격 · 카드를 누르면 아래 그래프에서 그 제품만 진해집니다</div>';
}

/** ① 우측 '제품별 현황' 표 — 8개 제품 전부. 조회한 제품은 진하게 */
function oilpTable(q) {
  if (!_opData || _opData.error) return '';
  const on = (q && q.on) ? q.on : null;
  const rows = (_opData.series || []).map((s) => {
    const st = oilpStat(s.key);
    const sel = on ? on.has(s.key) : false;
    const pick = (_opPick === s.key);
    /* 행 자체가 스위치다 — 누르면 그 제품의 선만 차트에서 진해진다.
       ★ 조회에서 빠져 차트에 선이 없는 제품은 눌러도 차트를 건드리지 않고
         이 행에만 '차트에 표시되지 않음'이라고 적는다(없는 선을 강조할 수 없다). */
    const cls = (sel ? 'is-on' : '') + (pick ? ' is-pick' : '');
    const attr = ` class="${cls.trim()}" data-op-key="${escapeHtml(s.key)}"`
      + ` role="button" tabindex="0" aria-pressed="${pick}"`;
    const off = (pick && !sel) ? '<div class="oilp-t__off">차트에 표시되지 않음</div>' : '';
    if (!st) {
      return `<tr${attr}><th scope="row">${escapeHtml(s.label)}${off}</th>
        <td class="oilp-t__v">—</td><td>—</td><td class="oilp-t__as">관측 없음</td></tr>`;
    }
    const krw = krwOf(st.v, '배럴');
    return `<tr${attr}>
      <th scope="row">${escapeHtml(s.label)}${off}</th>
      <td class="oilp-t__v">${oilUsd(st.v, 2)}${krw
        ? `<span class="oilp-t__krw">${escapeHtml(krw)}</span>` : ''}</td>
      <td>${matBadge(st.mom)}</td>
      <td class="oilp-t__as">${escapeHtml(st.ym)}</td>
    </tr>`;
  }).join('');
  return `<div class="oilp-side">
    <div class="oilp-side__h">제품별 현황 <i>월별 자료 기준</i></div>
    <div class="oilp-t-wrap"><table class="oilp-t">
      <thead><tr><th>제품</th><th>현재가</th><th>전월대비</th><th>기준</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="ii-cap">조회에 포함한 제품은 진하게 표시됩니다. 기준월이 다른 제품은
      그 제품의 마지막 관측월 값입니다(같은 달로 맞추지 않습니다).
      <b>행을 누르면</b> 왼쪽 그래프에서 그 제품만 진해집니다(다시 누르면 해제).</div>
  </div>`;
}

/** ② 변동요인 4카드 */
function oilpFactors() {
  const list = (_oilpIns && Array.isArray(_oilpIns.factors)) ? _oilpIns.factors : [];
  if (!list.length) return '';
  const cards = list.map((f) => `<div class="sr-fac sr-fac--${escapeHtml(f.level || 'mid')}">
      <div class="sr-fac__top">
        <span class="sr-fac__ico" aria-hidden="true">${escapeHtml(f.icon || '•')}</span>
        <span class="sr-fac__title">${escapeHtml(f.title || '')}</span>
      </div>
      <div class="xsii-fac__tags">
        ${f.dirLabel ? `<span class="xsii-dir xsii-dir--${escapeHtml(f.dir || 'both')}">${escapeHtml(f.dirLabel)}</span>` : ''}
      </div>
      <p class="sr-fac__desc">${escapeHtml(f.desc || '')}</p>
    </div>`).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">② 주요 변동요인 분석</h3>
    <div class="sr-facs oil-facs">${cards}</div>
  </div>`;
}

/** ③ 시나리오 표 — 유가(원유) 위젯과 같은 계산·같은 표 */
function oilpScenarios(fc, baseLabel) {
  const list = (_oilpIns && Array.isArray(_oilpIns.scenarios)) ? _oilpIns.scenarios : [];
  if (!list.length) return '';
  if (!fc) {
    return `<div class="ii-panel">
      <h3 class="subhead ii-h">③ 향후 3개월 전망 <span class="xsi-fc__tag">추정치</span></h3>
      <div class="ii-cap">추세·변동성을 잴 만큼의 월별 관측치가 없어 시나리오를 내지 않았습니다.</div>
    </div>`;
  }
  const rng = { up: fc.up, base: fc.mid, down: fc.dn };
  const rows = list.map((s) => {
    const r = rng[s.key] || [];
    return `<tr class="xsi-sc--${escapeHtml(s.tone)}">
      <th scope="row"><span class="xsi-sc__dot"></span>${escapeHtml(s.name)}
        <span class="xsi-sc__prob">확률 추정 ${Number(s.prob)}%</span></th>
      <td class="xsi-sc__val">${oilUsd(r[0], 0)}~${oilUsd(r[1], 0)}<span class="xsi-sc__u">${escapeHtml(baseLabel)} 기준</span></td>
      <td class="xsi-sc__basis">${escapeHtml(s.basis || '')}</td>
      <td>${escapeHtml(s.assumption || '')}</td>
    </tr>`;
  }).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">③ 향후 3개월 전망 <span class="xsi-fc__tag">추정치</span></h3>
    <div class="xsi-sc-wrap"><table class="xsi-sc">
      <thead><tr><th>시나리오</th><th>3개월 후 가격범위</th><th>산출 기준</th><th>주요 가정</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="ii-cap">※ 상기 확률·범위는 과거 변동성 기반 통계적 추정이며 실제 시장 전망이 아닙니다.
      최근 ${OIL_VOL_WIN}개월 월별 등락의 표준편차(3개월 지평 ±${fc.sd3.toFixed(1)}%)와
      최근 12개월(${escapeHtml(fc.from)}~${escapeHtml(fc.to)}) 추세로 계산했고,
      확률(%)은 계산값이 아니라 시나리오 구분을 위한 가정치입니다.</div>
  </div>`;
}

/** ④ 시사점 3카드 */
function oilpActions() {
  const list = (_oilpIns && Array.isArray(_oilpIns.actions)) ? _oilpIns.actions : [];
  if (!list.length) return '';
  const cols = list.map((a) => `<div class="ii-imp ii-imp--${escapeHtml(a.tone || 'info')}">
      <div class="ii-imp__h">${iiImpIcon(a.tone || 'info')}${escapeHtml(a.title || '')}</div>
      <ul class="xsi-act">${(a.items || []).map((t) => `<li>${iiEmph(t)}</li>`).join('')}</ul>
    </div>`).join('');
  const upd = (_oilpIns && _oilpIns.updated) ? String(_oilpIns.updated) : null;
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">④ 시사점 및 대응 방안</h3>
    <div class="ii-imps">${cols}</div>
    <div class="ii-cap">시황 해설은 주기적으로 갱신됩니다${upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : ''}</div>
  </div>`;
}

/** 하단 핵심 요약 (전체 폭 남색) */
function oilpInsightBox(fc) {
  const ins = (_oilpIns && _oilpIns.insight) || null;
  if (!ins) return '';
  const lead = ins[fc ? fc.dir : 'flat'] || ins.flat;
  if (!lead) return '';
  const trend = fc
    ? `<span class="xsi-ins__trend">최근 12개월 추세 연장 기준 ${(fc.chgPct > 0 ? '+' : '')
      + fc.chgPct.toFixed(1)}% <i>추정</i></span>` : '';
  return `<div class="xsi-ins">
    <div class="xsi-ins__h">핵심 요약${trend}</div>
    <p class="xsi-ins__lead">${escapeHtml(lead)}</p>
    ${ins.action ? `<p class="xsi-ins__act">→ ${escapeHtml(ins.action)}</p>` : ''}
  </div>`;
}

/** 제품 카드 조회 조건 배선 — 원유 카드와 같은 동작, 선택자만 다르다 */
function wireProductControls(root) {
  const fig = root.querySelector('.oilp-figure');
  if (!fig || !_opData || _opData.error) return;
  const form = fig.querySelector('.op-formwrap');
  if (form) {
    form.addEventListener('change', (e) => {
      const t = e.target;
      if (!t || !_opForm) return;
      if (t.name === 'opTerm') {
        _opForm = opFormFor(t.value, new Set(_opForm.on));
        form.innerHTML = opControlsHtml();
        return;
      }
      const k = t.getAttribute && t.getAttribute('data-op');
      if (k) {
        _opForm[k] = t.value;
      } else {
        const p = t.getAttribute && t.getAttribute('data-op-prod');
        if (!p) return;
        if (t.checked) _opForm.on.add(p); else _opForm.on.delete(p);
      }
    });
    form.addEventListener('click', (e) => {
      const go = e.target.closest && e.target.closest('.op-go');
      if (!go || !_opForm) return;
      _opQuery = { term: _opForm.term, y0: _opForm.y0, m0: _opForm.m0, d0: _opForm.d0,
        y1: _opForm.y1, m1: _opForm.m1, d1: _opForm.d1, on: new Set(_opForm.on) };
      renderMaterial();
    });
  }
  fig.addEventListener('click', (e) => {
    const v = e.target.closest && e.target.closest('[data-op-view]');
    if (v) { _opView = v.getAttribute('data-op-view'); renderMaterial(); return; }
    const x = e.target.closest && e.target.closest('[data-op-exp]');
    if (!x || !_opQuery) return;
    const win = opWindow(_opQuery);
    const kind = x.getAttribute('data-op-exp');
    if (kind === 'csv') opExportCsv(_opQuery, win);
    else if (kind === 'xls') opExportXls(_opQuery, win);
    else opPrint(_opQuery, win);
  });
  if (_opQuery && _opView === 'chart') wireProductChart();

  /* 제품 선택 ↔ 차트 연동 — 누르면 그 제품만 강조(다시 누르면 해제).
     ★ 받는 곳이 둘이다: 위쪽 제품 카드(.opx)와 '제품별 현황' 표 행.
       둘 다 data-op-key 를 달고 있어 핸들러 하나로 받는다 — 어느 쪽을 눌러도
       _opPick 하나를 토글하므로 선택 표시가 서로 어긋나지 않는다.
       (예전에는 .oilp-t 에만 걸려 있어 표 행만 먹혔다.)
     ★ 마우스·터치·키보드 모두 같은 길을 탄다(role="button" tabindex="0"). */
  const opFig = root.querySelector('.oilp-figure');
  if (opFig) {
    const toggle = (el) => {
      const k = el.getAttribute('data-op-key');
      if (!k) return;
      _opPick = (_opPick === k) ? null : k;
      renderMaterial();
    };
    opFig.addEventListener('click', (e) => {
      const el = e.target.closest && e.target.closest('[data-op-key]');
      if (el) toggle(el);
    });
    opFig.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = e.target.closest && e.target.closest('[data-op-key]');
      if (el) { e.preventDefault(); toggle(el); }
    });
  }
}

/* ── 해상 정시성 (Sea-Intelligence Global Schedule Reliability) ── */

/** 선택 연도에 맞춰 표시할 연도(선) 목록 구성 */
/* ── 해상 정시성 ──────────────────────────────────────────────────────────
   ★★ 없는 것을 지어내지 않는다. Sea-Intelligence 가 주는 것은 '월별 전세계 정시성
     한 줄'뿐이다 — payload 실측 결과 years={연도: 월 12개 값} 이 전부이고
     지역·항로·선사 구분이 아예 없다. 그래서 이 카드에는 요약 배지만 붙이고,
     구조적·단기 요인 해설은 넣지 않는다(조사된 문구가 없으면 비워 둔다). */

/** 연도 목록의 관측치를 시간순으로 편다. [{ym:'2026-06', v:62.6}] (결측은 뺀다) */
function srFlatten(years) {
  const out = [];
  (years || []).forEach((y) => {
    const arr = (_srData.years || {})[y] || [];
    arr.forEach((v, i) => {
      if (v != null) out.push({ ym: y + '-' + String(i + 1).padStart(2, '0'), v: Number(v) });
    });
  });
  return out.sort((a, b) => (a.ym < b.ym ? -1 : 1));
}

/* ── 위험 구간 기준 ───────────────────────────────────────────────────
   ★ 코드에 숨기지 않는다 — 이 상수를 음영과 화면 문구가 함께 쓴다.
     값은 아래 '지표 설명'의 SR_LEVELS 네 구간 중 '심각(40% 미만)'과 같은 선이다
     (두 곳이 다른 기준을 말하지 않게 맞춰 둔다). */
const SR_RISK_PCT = 40;
let _srCmp = null;      // 비교로 겹쳐 볼 연도 · null 이면 비교 끔

/** 고른 연도의 월별 값 [{m:1~12, v}] — 결측월은 아예 담지 않는다(0 으로 메우지 않는다). */
function srYearPoints(year) {
  const arr = (_srData && _srData.years && _srData.years[year]) || [];
  const out = [];
  arr.forEach((v, i) => { if (v != null && isFinite(v)) out.push({ m: i + 1, v: Number(v) }); });
  return out;
}

/** 고른 연도의 평균·최고·최저. 있는 달만으로 센다. 없으면 null. */
function srYearStat(year) {
  const pts = srYearPoints(year);
  if (!pts.length) return null;
  let hi = pts[0], lo = pts[0], sum = 0;
  pts.forEach((p2) => {
    sum += p2.v;
    if (p2.v > hi.v) hi = p2;
    if (p2.v < lo.v) lo = p2;
  });
  return { avg: sum / pts.length, hi: hi, lo: lo, n: pts.length };
}

/** 전체 보기('all')용 — 관측된 모든 달을 한 줄로 편 통계 */
function srAllStat() {
  const ys = Object.keys((_srData && _srData.years) || {}).sort();
  const pts = [];
  ys.forEach((y) => srYearPoints(y).forEach((x) => pts.push({ y: y, m: x.m, v: x.v })));
  if (!pts.length) return null;
  let hi = pts[0], lo = pts[0], sum = 0;
  pts.forEach((x) => { sum += x.v; if (x.v > hi.v) hi = x; if (x.v < lo.v) lo = x; });
  return { avg: sum / pts.length, hi: hi, lo: lo, n: pts.length };
}

function srViewData(year) {
  const yrs = Object.keys(_srData.years).sort();
  const months = _srData.months;
  const pick = (year === 'all') ? yrs : yrs.filter((y) => y === year);
  /* ★ 비교 연도는 '전체' 보기에서는 뜻이 없다(이미 다 그려져 있다).
     한 해를 볼 때만 한 줄 더 얹고, 점선으로 그려 실측 연도와 구분한다. */
  if (year !== 'all' && _srCmp && _srCmp !== year && yrs.indexOf(_srCmp) >= 0) {
    pick.push(_srCmp);
  }
  const series = pick.map((y) => ({
    key: y,
    color: srYearColor(y),
    cmp: (year !== 'all' && y === _srCmp),
    values: (_srData.years[y] || []).slice(0, months.length),
  })).filter((s) => s.values.some((v) => v != null));
  return { months, series };
}

/* ══ 해상 정시성 5단 시황 패널 ═══════════════════════════════════════════
   ① 추이 + 향후 전망   ② 핵심요약 4박스   ③ 최근 변동요인
   ④ 히스토리 이벤트    ⑥ 향후 전망·시사점
   (⑤ 항로별 비교는 원자료에 항로 구분이 없어 만들지 않는다)

   ★ 이 차트의 X축은 1~12월이고 연도마다 선이 하나씩 얹힌다. 그래서 '추세 연장'은
     축을 늘리는 게 아니라, 마지막 관측월(예: 2026-07) 다음 칸부터 그 해의 선을
     이어 그리는 방식이다.
   ★★ 추세 연장은 예측 모델이 아니다. 최근 이동평균의 기울기를 그대로 늘린 직선이며
     화면에도 그렇게 적는다.
   ★ 해설 문구는 public/data/sr-insights.json 한 곳에서만 온다. */
const SRI_DATA_URL = 'public/data/sr-insights.json';
let _sriData = null;

const SRI_EXT_MONTHS = 3;    // 몇 개월을 이어 그을지
const SRI_AVG_YEARS = ['2021', '2022', '2023', '2024'];   // 비교 기준 4개년

/** 해설 데이터 로드. 실패해도 차트는 그대로 나온다. */
async function fetchSrInsights() {
  try {
    const res = await fetch(SRI_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _sriData = d;
  } catch (e) {
    _sriData = null;
    console.warn('[sr-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 비교 기준 연도 목록(JSON 이 정하고, 없으면 기본값) */
function sriAvgYears() {
  const y = _sriData && _sriData.avgYears;
  return (Array.isArray(y) && y.length) ? y.map(String) : SRI_AVG_YEARS;
}

/** 기준 4개년 전체 평균(한 숫자). 없으면 null */
function sriAvgAll() {
  if (!_srData || !_srData.years) return null;
  const vals = sriAvgYears().flatMap((y) => (_srData.years[y] || []))
    .filter((v) => v != null && isFinite(v));
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

/** 마지막 관측 지점 {year, mi(0-based 월), v} · 없으면 null */
function sriLast() {
  const pts = msPtsSr();
  if (!pts.length) return null;
  const k = pts[pts.length - 1].k;
  return { year: k.slice(0, 4), mi: Number(k.slice(5, 7)) - 1, v: pts[pts.length - 1].v, ym: k };
}

/** 마지막 관측월에서 n개월 전 값(같은 시계열 위에서). 없으면 null */
function sriBack(n) {
  const pts = msPtsSr();
  if (pts.length <= n) return null;
  const last = pts[pts.length - 1];
  const want = msYmOfNo(msMonthNo(last.k) - n);
  const hit = pts.find((p) => p.k === want);
  return hit ? hit.v : null;
}

/** 'YYYY-MM' 로 되돌리기 (msMonthNo 의 짝) */
function msYmOfNo(no) {
  if (no == null) return null;
  return String(Math.floor(no / 12)) + '-' + String((no % 12) + 1).padStart(2, '0');
}

/** 추세 연장 — 마지막 관측월 다음 칸부터 그 해의 선을 이어 그린다.
 *  { year, from, values:[{mi,v}], band:[{mi,lo,hi}], slope } · 못 내면 null
 *  ★ 이어 그릴 칸이 12월을 넘으면 그 부분은 그리지 않는다(축이 1~12월이라서). */
function sriExtend() {
  const last = sriLast();
  if (!last) return null;
  const fit = iiFit(msPtsSr().map((p) => p.v));   // ICIS 와 같은 계산(이동평균 기울기 + 잔차)
  if (!fit) return null;
  const nMon = (_srData.months || []).length || 12;
  const values = [], band = [];
  for (let k = 1; k <= SRI_EXT_MONTHS; k += 1) {
    const mi = last.mi + k;
    if (mi >= nMon) break;                        // 해를 넘기는 칸은 이 축에 없다
    const v = Math.max(0, Math.min(100, last.v + fit.slope * k));
    const w = (fit.sd || 0) * Math.sqrt(k);
    values.push({ mi: mi, v: v });
    band.push({ mi: mi, lo: Math.max(0, v - w), hi: Math.min(100, v + w) });
  }
  if (!values.length) return null;
  return { year: last.year, from: last, values: values, band: band, slope: fit.slope };
}

/** 전망 범위(음영 띠 전체)를 'NN~NN%' 로. 없으면 null */
function sriRangeText(ext) {
  if (!ext || !ext.band.length) return null;
  const lo = Math.min(...ext.band.map((b) => b.lo));
  const hi = Math.max(...ext.band.map((b) => b.hi));
  return Math.round(lo) + '~' + Math.round(hi) + '%';
}

/* ══ KPI 카드 미니 차트 ═══════════════════════════════════════════════════
   ★ 전부 이미 불러온 _srData 로만 그린다. 값을 만들거나 하드코딩하지 않는다.
   ★ 결측월은 0 으로 메우지 않고 건너뛴다(점을 바로 잇는다).
   ★ 축은 그 카드 안에서만 맞춘다 — 그래서 내린 구간은 실제로 내려간 모양이
     나온다. 늘 우상향으로 보이는 장식용 곡선을 그리지 않는다.
   ★ 겉모양(선·면적·끝점 색)은 운임지수 카드가 쓰는 .xsi-sp* 를 그대로 쓴다.
     같은 규칙을 두 번 쓰지 않으려고 CSS 선택자에 이름만 덧붙였다. */
const SRK_W = 74, SRK_H = 30, SRK_P = 3;

/* ⓘ 설명 — 새로 지어내지 않고, 이 카드가 이미 화면·코드에서 쓰던 말만 옮겼다. */
const SRI_DEFS = {
  last: '전체 월별 시계열에서 가장 최근에 관측된 달의 정시성입니다.',
  yoy: '가장 최근 달과 12개월 전 같은 달의 차이입니다. 비율 지표라 %p 로 적습니다.',
  avg: '비교 기준 4개년(2021~2024)에 관측된 모든 달의 단순 평균입니다.',
  range: '최근 흐름의 기울기를 3개월 늘려 그은 참고 범위입니다. 예측이 아닙니다.',
  year: '고른 해에 관측된 달만의 단순 평균입니다. 결측월은 빼고 셉니다.',
  hi: '고른 기간에서 정시성이 가장 높았던 달과 그 값입니다.',
  lo: '고른 기간에서 정시성이 가장 낮았던 달과 그 값입니다.',
};

/** 값 배열 → x,y 환산기. 다섯 빌더가 같이 쓴다. */
function srkScale(vals, pad) {
  const ok = vals.filter((v) => v != null && isFinite(v));
  if (ok.length < 2) return null;
  let lo = Math.min.apply(null, ok), hi = Math.max.apply(null, ok);
  if (pad) { const g = (hi - lo) * 0.12 || 1; lo -= g; hi += g; }
  const sp = (hi - lo) || 1;
  return {
    lo: lo,
    hi: hi,
    x: (i, n) => SRK_P + (n > 1 ? (i / (n - 1)) * (SRK_W - SRK_P * 2) : (SRK_W / 2)),
    y: (v) => SRK_H - SRK_P - ((v - lo) / sp) * (SRK_H - SRK_P * 2),
  };
}

function srkWrap(tone, inner, title) {
  return '<svg class="xsi-sp srk-sp" viewBox="0 0 ' + SRK_W + ' ' + SRK_H + '"'
    + ' preserveAspectRatio="none" aria-hidden="true" focusable="false"'
    + ' style="--xt:' + tone + '">'
    + (title ? '<title>' + escapeHtml(title) + '</title>' : '') + inner + '</svg>';
}

/** 월별 값 [{k:'YYYY-MM', v}] 전체 (결측월은 애초에 담기지 않는다) */
function srkPts() { return msPtsSr(); }

/** ① 선 + 면적 + 마지막 점 — 최근 n개월 */
function srkArea(tone, n) {
  const pts = srkPts().slice(-n);
  const sc = srkScale(pts.map((p) => p.v), true);
  if (!sc) return '';
  const d = pts.map((p, i) => (i ? 'L' : 'M') + sc.x(i, pts.length).toFixed(1)
    + ' ' + sc.y(p.v).toFixed(1)).join(' ');
  const lx = sc.x(pts.length - 1, pts.length).toFixed(1), ly = sc.y(pts[pts.length - 1].v).toFixed(1);
  return srkWrap(tone,
    '<path class="xsi-sp__a" d="' + d + ' L' + lx + ' ' + SRK_H + ' L'
      + sc.x(0, pts.length).toFixed(1) + ' ' + SRK_H + ' Z"/>'
      + '<path class="xsi-sp__l" d="' + d + '"/>'
      + '<circle class="xsi-sp__d" cx="' + lx + '" cy="' + ly + '" r="2.2"/>',
    pts[0].k + ' ~ ' + pts[pts.length - 1].k + ' · '
      + pts.map((p) => p.v).reduce((a, b) => Math.min(a, b)).toFixed(1) + '~'
      + pts.map((p) => p.v).reduce((a, b) => Math.max(a, b)).toFixed(1) + '%');
}

/** ② 막대 — 최근 12개월의 전년 동월비(%p). 카드 값과 같은 기준이다. */
function srkYoyBars(tone) {
  const pts = srkPts();
  const by = {};
  pts.forEach((p) => { by[p.k] = p.v; });
  const out = [];
  pts.slice(-12).forEach((p) => {
    const prev = by[msYmOfNo(msMonthNo(p.k) - 12)];
    if (prev != null && isFinite(prev)) out.push({ k: p.k, d: p.v - prev });
  });
  if (out.length < 2) return '';
  const vals = out.map((o) => o.d).concat([0]);          /* 0 선을 축 안에 둔다 */
  const sc = srkScale(vals, false);
  if (!sc) return '';
  const zero = sc.y(0);
  const bw = Math.max(1.6, (SRK_W - SRK_P * 2) / out.length - 1.4);
  const bars = out.map((o, i) => {
    const y = sc.y(o.d), top = Math.min(y, zero), h = Math.max(1, Math.abs(y - zero));
    return '<rect class="srk-bar" x="' + (sc.x(i, out.length) - bw / 2).toFixed(1) + '"'
      + ' y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="0.6"/>';
  }).join('');
  return srkWrap(tone,
    bars + '<line class="srk-zero" x1="0" x2="' + SRK_W + '" y1="' + zero.toFixed(1)
      + '" y2="' + zero.toFixed(1) + '"/>',
    out[0].k + ' ~ ' + out[out.length - 1].k + ' 전년 동월비(%p)');
}

/** ③ 막대 — 기준 4개년의 연평균 + 4개년 전체 평균선 */
function srkAvgBars(tone) {
  const ys = sriAvgYears();
  const rows = ys.map((y) => ({ y: y, st: srYearStat(y) })).filter((r2) => r2.st);
  if (rows.length < 2) return '';
  const all = sriAvgAll();
  const vals = rows.map((r2) => r2.st.avg).concat(all == null ? [] : [all]).concat([0]);
  const sc = srkScale(vals, false);
  if (!sc) return '';
  const base = sc.y(0);
  const bw = Math.max(3, (SRK_W - SRK_P * 2) / rows.length - 3);
  const bars = rows.map((r2, i) => {
    const y = sc.y(r2.st.avg);
    return '<rect class="srk-bar" x="' + (sc.x(i, rows.length) - bw / 2).toFixed(1) + '"'
      + ' y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '"'
      + ' height="' + Math.max(1, base - y).toFixed(1) + '" rx="0.8"/>';
  }).join('');
  const avgLine = (all == null) ? ''
    : '<line class="srk-avg" x1="0" x2="' + SRK_W + '" y1="' + sc.y(all).toFixed(1)
      + '" y2="' + sc.y(all).toFixed(1) + '"/>';
  return srkWrap(tone, bars + avgLine,
    rows.map((r2) => r2.y + ' ' + r2.st.avg.toFixed(1) + '%').join(' · ')
      + (all == null ? '' : ' · 평균 ' + all.toFixed(1) + '%'));
}

/** ④ 실선(실측) + 점선·옅은 띠(추세 연장) — 예측처럼 보이지 않게 */
function srkExtBand(tone, ext) {
  const hist = srkPts().slice(-12);
  if (hist.length < 2 || !ext || !ext.values.length) return '';
  const futV = ext.values.map((e) => e.v);
  const bandLo = ext.band.map((e) => e.lo), bandHi = ext.band.map((e) => e.hi);
  const sc = srkScale(hist.map((p) => p.v).concat(futV, bandLo, bandHi), true);
  if (!sc) return '';
  const n = hist.length + futV.length;
  const hx = (i) => sc.x(i, n);
  const line = hist.map((p, i) => (i ? 'L' : 'M') + hx(i).toFixed(1) + ' ' + sc.y(p.v).toFixed(1)).join(' ');
  /* 점선은 마지막 실측점에서 이어 붙는다 */
  const joinX = hx(hist.length - 1), joinY = sc.y(hist[hist.length - 1].v);
  const dash = 'M' + joinX.toFixed(1) + ' ' + joinY.toFixed(1) + ' '
    + futV.map((v, i) => 'L' + hx(hist.length + i).toFixed(1) + ' ' + sc.y(v).toFixed(1)).join(' ');
  const up = bandHi.map((v, i) => (i ? 'L' : 'M') + hx(hist.length + i).toFixed(1) + ' ' + sc.y(v).toFixed(1));
  const dn = bandLo.map((v, i) => 'L' + hx(hist.length + i).toFixed(1) + ' ' + sc.y(v).toFixed(1)).reverse();
  const band = 'M' + joinX.toFixed(1) + ' ' + joinY.toFixed(1) + ' '
    + up.join(' ').replace(/^M/, 'L') + ' ' + dn.join(' ') + ' Z';
  return srkWrap(tone,
    '<path class="srk-band" d="' + band + '"/>'
      + '<path class="xsi-sp__l" d="' + line + '"/>'
      + '<path class="srk-dash" d="' + dash + '"/>',
    '실선 = 실측 ' + hist[0].k + '~' + hist[hist.length - 1].k
      + ' · 점선 = 추세 연장 ' + futV.length + '개월(예측 아님)');
}

/** ⑤ 그 해 월별 선 (+ 특정 달 강조) */
function srkYearLine(tone, year, mark) {
  const all = (year === 'all');
  const pts = all
    ? srkPts().map((p) => ({ m: p.k, v: p.v }))
    : srYearPoints(year).map((p) => ({ m: p.m, v: p.v }));
  if (pts.length < 2) return '';
  const sc = srkScale(pts.map((p) => p.v), true);
  if (!sc) return '';
  const d = pts.map((p, i) => (i ? 'L' : 'M') + sc.x(i, pts.length).toFixed(1)
    + ' ' + sc.y(p.v).toFixed(1)).join(' ');
  let dot = '';
  if (mark) {
    /* 최고/최저 달을 집어 그 자리에 점을 찍는다 — 값은 카드 숫자와 같다 */
    let bi = 0;
    pts.forEach((p, i) => {
      if (mark === 'hi' ? p.v > pts[bi].v : p.v < pts[bi].v) bi = i;
    });
    dot = '<circle class="srk-mk srk-mk--' + mark + '" cx="' + sc.x(bi, pts.length).toFixed(1)
      + '" cy="' + sc.y(pts[bi].v).toFixed(1) + '" r="2.6"/>';
  }
  return srkWrap(tone,
    '<path class="xsi-sp__a" d="' + d + ' L' + sc.x(pts.length - 1, pts.length).toFixed(1)
      + ' ' + SRK_H + ' L' + sc.x(0, pts.length).toFixed(1) + ' ' + SRK_H + ' Z"/>'
      + '<path class="xsi-sp__l" d="' + d + '"/>' + dot,
    (all ? '전체 기간' : year + '년') + ' 월별 ' + pts.length + '개 관측');
}

/* ── ② 핵심요약 4박스 ──────────────────────────────────────────────────
   지금까지 쓰던 전월비·전년비·국면 배지를 이 박스들로 옮긴다(정보는 그대로 둔다).
   ★ 정시성은 '비율' 지표라 등락을 %가 아니라 %p 로 적는다. */
function sriPp(v) {
  if (v == null || !isFinite(v)) return '—';
  return (v > 0.05 ? '▲ +' : (v < -0.05 ? '▼ ' : '')) + v.toFixed(1) + '%p';
}

function sriBox(label, val, cls, sub) {
  return '<div class="sr-sum__box">'
    + '<div class="sr-sum__lbl">' + escapeHtml(label) + '</div>'
    + '<div class="sr-sum__val ' + (cls || '') + '">' + val + '</div>'
    + (sub ? '<div class="sr-sum__sub">' + sub + '</div>' : '')
    + '</div>';
}

/* ★ 이 카드만 색 규칙이 뒤집힌다.
   원자재 가격 카드는 '오르면 빨강'(원가 상승이 나쁜 일)이지만, 정시성은
   높을수록 좋은 지표라 오르면 초록·내리면 빨강이다. 같은 화면에 두 규칙이
   있으면 헷갈리므로 그룹 머리에 범례 한 줄을 반드시 같이 낸다.
   기존 iiCls()/ms-badge__val 은 다른 카드가 쓰므로 건드리지 않고 따로 둔다. */
function srqDir(v) {
  if (v == null || !isFinite(v)) return 'na';
  return v > 0.05 ? 'good' : (v < -0.05 ? 'bad' : 'flat');
}

/* 카드 한 장 — 운임지수 카드와 같은 틀(.xsi-stat 계열)을 그대로 쓴다.
   아이콘은 인라인 SVG 로 직접 그린다(새 이미지 파일을 쓰지 않는다).
   ★ 포인트 색(--xt)은 장식에만 들어간다. 숫자 색은 이 카드 규칙
     (개선 초록 / 악화 빨강)을 따로 쓰므로 서로 섞이지 않는다. */
const SRK_TONES = {
  blue: '#3B82F6', red: '#E11D48', indigo: '#4F46E5',
  teal: '#0891B2', green: '#0B7F5E', amber: '#F59E0B',
};

/* 16×16 선 아이콘 — 굵기·색은 currentColor 로 받는다 */
const SRK_ICONS = {
  gauge: '<path d="M2.5 12a5.5 5.5 0 1 1 11 0"/><path d="M8 12l3-3"/>',
  trend: '<path d="M2 11.5l3.5-3.5 2.5 2.5L14 4.5"/><path d="M10.5 4.5H14V8"/>',
  avg: '<path d="M2 12.5h12"/><rect x="3" y="7" width="2.6" height="5.5"/>'
    + '<rect x="6.7" y="4.5" width="2.6" height="8"/><rect x="10.4" y="8.5" width="2.6" height="4"/>',
  range: '<path d="M2 9.5l3-3 3 2 3-4"/><path d="M11 4.5l3 3"/><path d="M2 13h12" stroke-dasharray="2 2"/>',
  cal: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
  up: '<path d="M8 13V4"/><path d="M4.5 7.5L8 4l3.5 3.5"/>',
  down: '<path d="M8 3v9"/><path d="M4.5 8.5L8 12l3.5-3.5"/>',
};
function srkIcon(k) {
  return '<span class="srk-stat__ico" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"'
    + ' stroke-linecap="round" stroke-linejoin="round">' + (SRK_ICONS[k] || '') + '</svg></span>';
}

/** @param o {icon, tone, label, en, def, val, badge, spark, cls} */
function srkCard(o) {
  const tone = SRK_TONES[o.tone] || 'var(--slate)';
  return '<div class="xsi-stat srk-stat' + (o.cls ? ' ' + o.cls : '') + '"'
    + ' style="--xt:' + tone + '">'
    + '<div class="xsi-stat__hd">' + srkIcon(o.icon)
    + '<div class="xsi-stat__lbl">'
    + '<span class="xsi-stat__ko srk-stat__ko">' + escapeHtml(o.label)
    + (o.def ? gcAbbr('ⓘ', o.def) : '') + '</span>'
    + (o.en ? '<span class="xsi-stat__en">' + escapeHtml(o.en) + '</span>' : '')
    + '</div></div>'
    + '<div class="xsi-stat__row">'
    + '<div class="xsi-stat__val srk-stat__val">' + o.val + '</div>'
    + (o.spark || '')
    + '</div>'
    + (o.badge ? '<div class="srk-stat__bd">' + o.badge + '</div>' : '')
    + '</div>';
}

/* 예전 박스 — 남겨 두면 두 모양이 섞이므로 카드로 넘긴다 */
function srqBox(label, val, sub, cls) {
  return srkCard({ label: label, val: val, badge: sub, cls: cls });
}

/* ★ 위치 막대(srqBar)는 뺐다 — 같은 자리에 최근 24개월 면적 차트가 들어가면서
   같은 이야기를 두 번 하게 됐다. 되살리려면 git 이력에서 꺼내 쓰면 된다. */
function srqLegend() {
  return '<span class="srq-lg">'
    + '<i class="srq-lg__sw srq-lg__sw--g"></i>초록 = 정시성 개선'
    + '<i class="srq-lg__sw srq-lg__sw--r"></i>빨강 = 정시성 악화</span>';
}

function sriSummary(ext) {
  const last = sriLast();
  if (!last) return '';
  const mom = sriBack(1) == null ? null : last.v - sriBack(1);
  const yoy = sriBack(12) == null ? null : last.v - sriBack(12);
  const avg = sriAvgAll();
  const ph = msPhase(msMonthly(msPtsSr()));
  const range = sriRangeText(ext);
  const yrs = sriAvgYears();
  const span = yrs.length ? yrs[0] + '~' + yrs[yrs.length - 1] : '';
  const pp = (v) => '<b class="srq-d srq-d--' + srqDir(v) + '">' + sriPp(v) + '</b>';
  const pct = (v) => (v == null || !isFinite(v))
    ? '<span class="srk-na">—</span>'
    : v.toFixed(1) + '<span class="srq__u">%</span>';

  return '<div class="srq">'
    + '<div class="srq__h"><h4 class="srq__t">현재 상황'
    + '<i>전체 기간 기준</i></h4>' + srqLegend() + '</div>'
    + '<div class="srq__g">'
    + srkCard({
      icon: 'gauge', tone: 'blue', cls: 'srk-stat--hero',
      label: '최근 정시성', en: 'Latest Reliability', def: SRI_DEFS.last,
      val: '<span class="srk-big">' + pct(last.v) + '</span>',
      badge: '<span class="srk-stat__bdg">' + escapeHtml(last.ym) + ' 기준</span>'
        + '<span class="srk-stat__mom">전월비 ' + pp(mom) + '</span>',
      spark: srkArea(SRK_TONES.blue, 24),
    })
    + srkCard({
      icon: 'trend', tone: 'red',
      label: '연간 추세', en: 'Year-on-Year Change', def: SRI_DEFS.yoy,
      val: '<span class="srq-d srq-d--' + srqDir(yoy) + '">' + sriPp(yoy) + '</span>',
      badge: '<span class="srk-stat__bdg">전년 동월 대비</span>'
        + (ph ? '<span class="srk-stat__mom">국면 ' + escapeHtml(ph.icon + ' ' + ph.text) + '</span>' : ''),
      spark: srkYoyBars(SRK_TONES.red),
    })
    + srkCard({
      icon: 'avg', tone: 'indigo',
      label: '과거 4개년 평균', en: 'Four-Year Average', def: SRI_DEFS.avg,
      val: pct(avg),
      badge: '<span class="srk-stat__bdg">' + escapeHtml(span) + ' 실측 평균</span>',
      spark: srkAvgBars(SRK_TONES.indigo),
    })
    + srkCard({
      icon: 'range', tone: 'teal', cls: 'srk-stat--est',
      label: '향후 3개월 참고 범위', en: 'Trend Extension', def: SRI_DEFS.range,
      val: range ? escapeHtml(range) : '<span class="srk-na">—</span>',
      badge: '<span class="srk-stat__bdg">추세 연장 기준 · 예측 아님</span>',
      spark: srkExtBand(SRK_TONES.teal, ext),
    })
    + '</div></div>';
}

/** 고른 연도 요약 3지표 — 연간 평균 · 최고 · 최저.
 *  ★ 전부 화면에 이미 들어온 실측값으로만 센다. 결측월은 제외하고, 달이 덜 찬
 *    해(진행 중인 해)는 'N개월 기준'이라고 적는다 — 12개월인 척하지 않는다. */
function srYearSummary(year) {
  const all = (year === 'all');
  const st = all ? srAllStat() : srYearStat(year);
  if (!st) return '';
  const when = (x) => (all ? x.y + '.' + String(x.m).padStart(2, '0') : x.m + '월');
  const nNote = all
    ? st.n + '개월 기준'
    : (st.n < 12 ? st.n + '개월 기준' : '12개월 기준');
  const pct = (v) => v.toFixed(1) + '<span class="srq__u">%</span>';
  /* 최고·최저는 '언제'가 값만큼 중요하다 — 아랫줄로 떨어뜨리지 않고 옆에 붙인다 */
  const withMonth = (v, x) => pct(v) + '<i class="srq__at">' + escapeHtml(when(x)) + '</i>';
  const bdg = (t) => '<span class="srk-stat__bdg">' + escapeHtml(t) + '</span>';
  return '<div class="srq__g srq__g--3">'
    + srkCard({
      icon: 'cal', tone: 'blue',
      label: (all ? '전체' : year) + ' 정시성', en: all ? 'All Period Average' : 'Annual Average',
      def: SRI_DEFS.year,
      val: pct(st.avg), badge: bdg('월별 수치 단순 평균 · ' + nNote),
      spark: srkYearLine(SRK_TONES.blue, year, null),
    })
    + srkCard({
      icon: 'up', tone: 'green', cls: 'srk-stat--good',
      label: '최고 정시성', en: 'Highest Month', def: SRI_DEFS.hi,
      val: withMonth(st.hi.v, st.hi), badge: bdg('기간 내 최고'),
      spark: srkYearLine(SRK_TONES.green, year, 'hi'),
    })
    + srkCard({
      icon: 'down', tone: 'amber', cls: 'srk-stat--bad',
      label: '최저 정시성', en: 'Lowest Month', def: SRI_DEFS.lo,
      val: withMonth(st.lo.v, st.lo), badge: bdg('기간 내 최저'),
      spark: srkYearLine(SRK_TONES.amber, year, 'lo'),
    })
    + '</div>';
}

/** 연도 비교 토글 — 기본은 꺼짐. 켜면 겹쳐 볼 연도를 고르는 선택창이 나온다.
 *  ★ '전체' 보기에서는 모든 해가 이미 그려져 있어 내지 않는다. */
function srCompareBar(year) {
  if (year === 'all') return '';
  const yrs = Object.keys((_srData && _srData.years) || {}).sort().filter((y) => y !== year);
  if (!yrs.length) return '';
  const on = !!(_srCmp && yrs.indexOf(_srCmp) >= 0);
  const opts = yrs.map((y) =>
    '<option value="' + escapeHtml(y) + '"' + (on && _srCmp === y ? ' selected' : '') + '>'
    + escapeHtml(y) + '</option>').join('');
  return '<div class="sr-cmp">'
    + '<label class="sr-cmp__sw"><input type="checkbox" class="sr-cmp__chk"'
    + (on ? ' checked' : '') + '><span>다른 연도와 비교</span></label>'
    + (on ? '<select class="sr-cmp__sel" aria-label="비교할 연도">' + opts + '</select>' : '')
    + '</div>';
}

/* ── ③ 최근 변동요인 ───────────────────────────────────────────────────
   방향(부정적/균형적/중립적)은 JSON 의 tone 이 정한다. 코드가 판단하지 않는다. */
function sriFactors() {
  const list = (_sriData && Array.isArray(_sriData.factors)) ? _sriData.factors : [];
  if (!list.length) return '';
  const cards = list.map((f) => `<div class="sr-fac sr-fac--${escapeHtml(f.tone || 'neu')}">
      <div class="sr-fac__top">
        <span class="sr-fac__ico" aria-hidden="true">${escapeHtml(f.icon || '•')}</span>
        <span class="sr-fac__title">${escapeHtml(f.title || '')}</span>
        ${f.toneLabel ? `<span class="sr-fac__tag">${escapeHtml(f.toneLabel)}</span>` : ''}
      </div>
      <p class="sr-fac__desc">${escapeHtml(f.desc || '')}</p>
    </div>`).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">최근 변동요인</h3>
    <div class="sr-facs">${cards}</div>
  </div>`;
}

/** 해상 정시성 — 고른 연도에 걸치는 이슈. 스폰지 카드와 같은 데이터 문법
 *  (date/event/impact/what)을 쓰므로 같은 모양으로 돌려준다.
 *  ★ year 가 'all' 이면 전부, 아니면 그 해에 걸치는 것만.
 *  ★ sr-insights.json 에는 출처 URL 칸이 없다 — 있으면 제목이 링크가 되도록
 *    읽기만 해 두고, 없으면 그냥 굵은 글씨로 둔다(지어내지 않는다). */
function sriEventList(year) {
  const list = (_sriData && Array.isArray(_sriData.timeline)) ? _sriData.timeline : [];
  if (!list.length) return [];
  const out = [];
  list.forEach((e) => {
    const r = iiEventRange(e.date);
    if (!r) return;
    const a = msMonthNo(r[0]), b = msMonthNo(r[1]);
    if (a == null || b == null) return;
    if (year && year !== 'all') {
      const y = Number(year);
      if (!isFinite(y)) return;
      if (Math.max(a, y * 12) > Math.min(b, y * 12 + 11)) return;   // 그 해와 안 겹친다
    }
    out.push({ sort: r[0], when: iiEventWhen(e.date),
      title: String(e.event || '').trim(),
      desc: String(e.impact || '').trim(),
      what: String(e.what || '').trim(),
      url: safeUrl(e.url || e.source) || '' });
  });
  return out.filter((e) => e.title).sort((x, y2) => x.sort.localeCompare(y2.sort));
}

/* ── ④ 히스토리 이벤트 (ICIS 와 같은 타임라인 문법을 그대로 쓴다) ─────── */
function sriTimeline() {
  const list = (_sriData && Array.isArray(_sriData.timeline)) ? _sriData.timeline : [];
  if (!list.length) return '';
  const items = list.map((e) => `<li class="ii-tl__item">
      <span class="ii-tl__dot" aria-hidden="true"></span>
      <span class="ii-tl__date">${escapeHtml(e.date || '')}</span>
      <span class="ii-tl__body">
        <span class="ii-tl__event">${escapeHtml(e.event || '')}</span>
        ${e.impact ? `<span class="ii-tl__impact">${escapeHtml(e.impact)}</span>` : ''}
      </span>
    </li>`).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">④ 히스토리 이벤트와 정시성 변화</h3>
    <ol class="ii-tl">${items}</ol>
  </div>`;
}

/* ── ⑥ 향후 전망 및 시사점 (ICIS ⑥ 과 같은 주황·파랑·녹색 체계) ─────────
   ★ 문장 속 {range}·{latest}·{mom}·{yoy}·{avg4} 는 실데이터로 바꿔 넣는다.
     숫자를 JSON 에 적어 두면 다음 달 수집 때 화면과 어긋나기 때문이다. */
function sriFill(text, ext) {
  const last = sriLast();
  const mom = (last && sriBack(1) != null) ? last.v - sriBack(1) : null;
  const yoy = (last && sriBack(12) != null) ? last.v - sriBack(12) : null;
  const avg = sriAvgAll();
  const map = {
    range: sriRangeText(ext) || '—',
    latest: last ? last.v.toFixed(1) + '%' : '—',
    mom: mom == null ? '—' : (mom > 0 ? '+' : '') + mom.toFixed(1) + '%p',
    yoy: yoy == null ? '—' : (yoy > 0 ? '+' : '') + yoy.toFixed(1) + '%p',
    avg4: avg == null ? '—' : avg.toFixed(1) + '%',
  };
  return String(text || '').replace(/\{(\w+)\}/g, (m, k) =>
    (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : m));
}

function sriImplications(ext) {
  const im = (_sriData && _sriData.implications) || null;
  if (!im) return '';
  const col = (h, t, tone) => (t ? `<div class="ii-imp ii-imp--${tone}">
      <div class="ii-imp__h">${iiImpIcon(tone)}${escapeHtml(h)}</div>
      <p class="ii-imp__b">${iiEmph(sriFill(t, ext))}</p></div>` : '');
  const cols = col('전망', im.outlook, 'warn')
    + col('시사점', im.takeaway, 'info')
    + col('의사결정 활용 방안', im.decision, 'act');
  if (!cols) return '';
  const upd = (_sriData && _sriData.updated) ? String(_sriData.updated) : null;
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">⑥ 향후 전망 및 시사점</h3>
    <div class="ii-imps">${cols}</div>
    ${im.note ? `<div class="ii-cap">${escapeHtml(im.note)}</div>` : ''}
    <div class="ii-cap">시황 해설은 주기적으로 갱신됩니다${upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : ''}</div>
  </div>`;
}

/** 해상 정시성 블록 HTML (ICIS와 동일 스타일: 연도 버튼 → 선그래프) */
function renderScheduleReliabilityHtml() {
  if (!_srData) return '';
  // ② 핵심요약 4박스 — 예전 전월비·전년비·국면 배지를 이 박스들로 옮겼다.
  const srExt = _srData.error ? null : sriExtend();
  // ★ 연도 버튼을 누른 뒤에만 내보낸다(섹션 공통 규칙)
  const srBoxes = (_srData.error || !_srYear) ? '' : sriSummary(srExt);
  // 배너의 '업데이트 기준'은 관측치의 마지막 달
  const srLast = _srData.error ? null : sriLast();
  const head = vizHero('compass', '해상 정시성 (Global Schedule Reliability)',
    '선사가 사전에 공표한 도착 예정일에 실제로 도착한 선박의 비율',
    srLast ? srLast.ym : '', null, null, null,
    '도착 예정일에 실제로 도착한 선박의 비율') + srBoxes;
  if (_srData.error) {
    return `<div class="viz-root viz-figure sr-figure">${head}
      <div class="chart-empty">데이터를 불러오지 못했습니다(사이트 접근 차단 가능)</div>
      ${capSrc('출처: Sea-Intelligence', SRC_LINKS.sea)}
    </div>`;
  }
  const years = Object.keys(_srData.years).sort().concat(['all']);
  const toolbar = `<div class="icis-years sr-years">${years.map((y) =>
    `<button class="icis-year sr-year${y === _srYear ? ' is-active' : ''}" data-year="${y}">${y === 'all' ? '전체' : y}</button>`).join('')}</div>`;

  // 스폰지 카드(renderMaterial의 _matYear 분기)와 동일 조건: 연도를 고르기 전에는
  // 차트와 함께 지표 설명·예측도 내보내지 않는다.
  let body, extras = '';
  if (!_srYear) {
    body = '<div class="icis-prompt">연도를 선택하세요</div>';
  } else {
    const { months, series } = srViewData(_srYear);
    body = srCompareBar(_srYear)
      + buildSrChart(months, series, srExt)
      + (srExt ? ''
        : '<div class="ii-cap ii-cap--chart">추세 연장선은 참고용 추정치이며 실제 예측이 아닙니다.</div>')
      + evPanelHtml('주요 이슈', sriEventList(_srYear), '해당 기간 주요 이슈 없음');
    /* ★ 뺀 것들
       · sriTimeline()        '히스토리 이벤트와 정시성 변화' → 차트 위 마커로
                              옮겼다(evPanelHtml). 연도 선과 같은 색으로 찍어
                              어느 해 이야기인지 알 수 있게 했다.
       · sriImplications()    '향후 전망 및 시사점' 3열.
       · renderSrForecastHtml() '다음 달 전망'. 차트의 추세 연장과 겹쳤다.
       함수는 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
    /* ★ '최근 변동요인'(sriFactors)도 내렸다 — 함수는 남겨 뒀다. */
    extras = renderSrTermsHtml();
  }
  /* ★ 연도 탭과 '연도 기준' 3지표는 같은 기준을 쓰는 한 덩어리다.
     따로 떼어 놓으면 위 4개(전체 기간 기준)와 섞여 읽힌다.
     소제목에 고른 연도를 적어 두면 어느 기준인지 매번 확인할 필요가 없다. */
  const yrGroup = !_srYear ? toolbar
    : '<div class="srq srq--yr"><div class="srq__h"><h4 class="srq__t">선택 연도 요약'
      + '<b>' + escapeHtml(_srYear === 'all' ? '전체 기간' : _srYear) + '</b></h4></div>'
      + toolbar + srYearSummary(_srYear) + '</div>';
  return `<div class="viz-root viz-figure sr-figure">${head}
    ${yrGroup}
    ${body}
    <div class="viz-tooltip" id="srTooltip"></div>
    ${capSrc('출처: Sea-Intelligence', SRC_LINKS.sea)}
    ${extras}
  </div>`;
}

/* ══ 해상 운임 지수 (NLIC · Drewry) ═════════════════════════════════════
   수집: freight_index.py → public/data/freight-index.json (주 1회)
   ★ 지수마다 산출 기관·방식·단위가 달라 값을 서로 직접 비교할 수 없다.
     그래서 한 번에 하나만 그리고, 그 사실을 화면에도 적는다.
   ★ Drewry WCI 는 과거 시계열이 기계가 읽을 수 있는 형태로 공개되지 않는다.
     매주 한 점씩 쌓이므로 처음에는 점이 적다 — 없는 과거를 지어내지 않는다.
     (차트는 Canva 디자인 임베드라 선이 그림이다. 좌표를 숫자로 되돌리면
      추정값이 되므로 쓰지 않았다.) */
const FRI_DATA_URL = 'public/data/freight-index.json';
let _friData = null;
let _friPick = '';           // 고른 지수 묶음 — 처음에는 아무것도 고르지 않는다
let _friSpan = '1y';         // 기간
let _friOff = {};            // 꺼 둔 선 { 'SCFI': true, … }
let _friTable = false;       // 표 보기
let _friWay = '';            // 갈래(comp · scfi) — 고르기 전에는 그래프를 내지 않는다
let _friMini = '';           // 미니 차트에서 설명을 펼친 항로 코드
let _friOne = '';            // 항로 갈래에서 혼자 보기로 고른 항로 코드
let _friSub = '';            // WCI 갈래 안의 하위 단추('wcicomp' · 'wciroute') — 고르기 전엔 그래프 없음

/* 선 색 — 대비를 재서 고른 값이다(흰 배경 위 3:1 이상).
   ★ 값의 뜻(오르면 빨강·내리면 파랑)은 요약 카드가 맡는다. 선 색은 구분용이다. */
const FRI_TONE = {
  SCFI: '#2563EB', CCFI: '#0B7F5E', BDI: '#B45309',
  WCI_COMPOSITE: '#16264A',
  WCI_SHANGHAI_ROTTERDAM: '#D97706', WCI_SHANGHAI_LOSANGELES: '#0891B2',
  WCI_SHANGHAI_GENOA: '#0B7F5E', WCI_SHANGHAI_NEWYORK: '#7C3AED',
};

/* 고를 수 있는 지수. keys 가 한 그래프에 같이 그려질 선들이다.
   ★ 화면에는 SCFI·CCFI 와 BDI 만 둔다. Drewry WCI 묶음은 버튼에서 뺐다 —
     수집기(freight_index.py)와 JSON 에는 그대로 쌓이므로, 되살리려면 아래
     배열에 두 줄을 다시 넣기만 하면 된다.
   ★ 출처가 한 곳뿐이라 버튼 앞의 회색 출처 칩도 두지 않는다. 출처는 카드
     맨 아래 한 줄이 기관명·원 발표 기관·원본 링크까지 모두 밝힌다. */
const FRI_GROUPS = [
  { src: '', items: [
    /* ★ 단추마다 갈래 칸이 하나 나오고, 그 칸을 눌러야 그래프가 나온다 —
       업데이트 직후에는 단추만 보인다. (예전 'WCI·SCFI' 한 단추를 둘로 나눴다) */
    /* ★ WCI 단추는 뺐다(사용자 요청). 그리는 함수(friWciRouteBody·friCompNote 등)와
       Drewry 수집은 그대로 있다 — 되살리려면 아래 한 묶음을 다시 넣으면 된다:
       { id: 'wci', label: 'WCI', keys: ['WCI_COMPOSITE'], ways: [{ id: 'comp',
         label: 'WCI(세계 컨테이너 운임지수)', en: 'World Container Index', chart: 0,
         desc: '전 세계 주요 뱃길의 운송비 흐름을 한눈에 보여주는 지표입니다.',
         em: '전 세계 주요 뱃길의 운송비 흐름을 한눈에 보여주는 지표' }] }, */
    { id: 'scfi', label: 'SCFI', keys: ['SCFI'],
      ways: [
        /* ★ SCFI 는 상하이해운거래소(SSE) 지수다. 값은 국가물류통합정보센터(NLIC)가
           옮겨 싣는 주간 종합지수(2014년~)를 쓴다 — 이미 평일마다 자동 수집 중이다.
           (예전 이 자리의 Drewry 상하이발 항로 차트는 WCI 갈래의 하위 단추로 옮겼다) */
        { id: 'route', label: 'SCFI(상하이 컨테이너 운임지수)',
          en: 'Shanghai Containerized Freight Index', chart: 1, keys: ['SCFI'],
          desc: '상하이해운거래소가 매주 금요일 발표하는, 상하이에서 출발하는 항로별 운임을 묶은'
            + ' 지수입니다. 중국에서 들여오는 물건의 운송비 흐름을 볼 때 씁니다.',
          em: '상하이에서 출발하는 항로별 운임을 묶은 지수' },
      ] },
    /* ★ KCCI — 한국해양진흥공사가 매주 월요일 발표하는 '부산 출발' 운임지수.
       데이터는 kcci_index.py → public/data/kcci-index.json(주 1회 자동 수집). */
    { id: 'kcci', label: 'KCCI', keys: [],
      ways: [
        { id: 'kcci', label: 'KCCI(한국 컨테이너 종합지수)', en: 'KOBC Container Composite Index',
          desc: '한국해양진흥공사가 매주 월요일 발표하는, 부산에서 출발하는 13개 항로의 컨테이너'
            + ' 운임을 하나로 묶은 지수입니다. 한국에서 물건을 실어 보낼 때 드는 운송비 흐름을'
            + ' 가장 직접적으로 보여 줍니다.',
          em: '부산에서 출발하는 13개 항로의 컨테이너 운임을 하나로 묶은 지수' },
      ] },
    /* ★ 해상 정시성 — Kuehne+Nagel 월간 보고서의 노선별 표(그림)를 kn_reliability.py 가
       두 번 읽어 맞을 때만 저장한다 → public/data/kn-reliability.json */
    { id: 'sr', label: '해상 정시성', keys: [],
      ways: [
        { id: 'knsr', label: '해상 정시성(Kuehne+Nagel)', en: 'seaexplorer Schedule Reliability',
          desc: 'Kuehne+Nagel이 매달 발표하는, 주요 노선에서 배가 예정 시각 ±24시간 안에 도착한'
            + ' 비율입니다. 높을수록 배가 일정대로 들어온다는 뜻입니다.',
          em: '배가 예정 시각 ±24시간 안에 도착한 비율' },
      ] },
  ] },
];

/* 원 발표 기관의 공식 페이지 — 출처 줄의 기관 이름을 누르면 열린다.
   ★ 버튼 줄에 있던 'SCFI ↗' 칩은 뺐지만 원 발표처로 가는 길은 없애지 않았다.
     지수가 늘면 여기에 '기관 이름: 주소' 한 줄만 더하면 된다. */
const FRI_ORIGIN_URL = {
  '상하이항운교역연구소(SSE)':
    'https://www.sse.net.cn/index/singleIndex?indexType=scfi',
  '발틱해운거래소(Baltic Exchange)':
    'https://www.balticexchange.com/en/data-services/market-information0/dry-services.html',
};

/** 고른 묶음에 파트가 있으면 지금 파트를, 없으면 null. */
function friGroupOf(id) {
  for (let i = 0; i < FRI_GROUPS.length; i++) {
    const it = FRI_GROUPS[i].items.filter((x) => x.id === id)[0];
    if (it) return { src: FRI_GROUPS[i].src, item: it };
  }
  return null;
}

/** 고른 묶음에서 실제로 데이터가 있는 선만. */
function friSeries(id) {
  const g = friGroupOf(id);
  const idx = (_friData && _friData.indices) || {};
  if (!g) return [];
  const way = friWayOf(id);
  const keys = (way && way.keys) || g.item.keys;
  return keys.map((k) => {
    const d = idx[k];
    if (!d || !d.series || !d.series.dates || !d.series.dates.length) return null;
    return { key: k, name: d.name, code: d.code, unit: d.unit, freq: d.freq,
      origin: d.origin, via: d.via, viaUrl: d.viaUrl, changePct: d.changePct,
      dates: d.series.dates, values: d.series.values };
  }).filter(Boolean);
}

/** 기간 자르기 — 데이터에 있는 범위 안에서만. */
const FRI_SPANS = [
  { id: '1y', label: '1년', days: 365 },
  { id: '3y', label: '3년', days: 365 * 3 },
  { id: 'all', label: '전체', days: 0 },
];
function friCut(s, span) {
  const sp = FRI_SPANS.filter((x) => x.id === span)[0];
  if (!sp || !sp.days) return s;
  const last = s.dates[s.dates.length - 1];
  const from = new Date(last + 'T00:00:00Z');
  from.setUTCDate(from.getUTCDate() - sp.days);
  const f = from.toISOString().slice(0, 10);
  const out = { dates: [], values: [] };
  for (let i = 0; i < s.dates.length; i++) {
    if (s.dates[i] >= f) { out.dates.push(s.dates[i]); out.values.push(s.values[i]); }
  }
  return Object.assign({}, s, out);
}

function friNum(v, unit) {
  if (v == null || !isFinite(v)) return '—';
  const n = (Math.abs(v) >= 1000 || v % 1 === 0)
    ? Math.round(v).toLocaleString('ko-KR')
    : v.toLocaleString('ko-KR', { maximumFractionDigits: 2 });
  return (unit === 'US$/40ft') ? ('$' + n) : n;
}

/* ── 요약 카드 ─────────────────────────────────────────────────────────
   ★ 값이 없으면 '—' 로 둔다(0 으로 바꾸지 않는다).
   ★ 오르면 빨강·내리면 파랑 — 원가 카드와 같은 규칙이다. */
function friSummary(list, brief) {
  const on = list.filter((x) => !_friOff[x.key]);
  if (!on.length) return '';
  const s = on[0];
  /* ★ 선이 여럿이면 어느 선 숫자인지 이름을 붙인다 — 안 적으면 SCFI 값을
     CCFI 값으로 읽는다. 선이 하나면 군더더기라 붙이지 않는다. */
  const who = on.length > 1 ? ' (' + (s.code === 'WCI' ? s.name : s.code) + ')' : '';
  const n = s.values.length;
  const last = s.values[n - 1], lastD = s.dates[n - 1];
  const prev = n >= 2 ? s.values[n - 2] : null;
  const prevD = n >= 2 ? s.dates[n - 2] : null;
  let hi = null, lo = null, hiD = '', loD = '';
  s.values.forEach((v, i) => {
    if (v == null) return;
    if (hi == null || v > hi) { hi = v; hiD = s.dates[i]; }
    if (lo == null || v < lo) { lo = v; loD = s.dates[i]; }
  });
  const diff = (last != null && prev != null) ? (last - prev) : null;
  const pct = (diff != null && prev) ? (diff / prev * 100) : null;
  const cls = diff == null ? 'flat' : (diff > 0 ? 'up' : (diff < 0 ? 'down' : 'flat'));
  const arrow = diff == null ? '' : (diff > 0 ? '▲ ' : (diff < 0 ? '▼ ' : ''));

  const box = (label, big, sub, extra) =>
    '<div class="fri-sum__b' + (extra || '') + '">'
    + '<div class="fri-sum__l">' + escapeHtml(label) + '</div>'
    + '<div class="fri-sum__v">' + big + '</div>'
    + '<div class="fri-sum__s">' + sub + '</div></div>';

  /* 큰 숫자에는 통화 기호를 붙이지 않는다 — 옆 칸이 이미 단위를 말한다
     (예전에는 '$4,485US$/40ft' 처럼 두 번 나왔다). */
  const plain = (v) => friNum(v, null);
  return '<div class="fri-sum' + (brief ? ' fri-sum--brief' : '') + '">'
    + box('최근값' + who, plain(last) + '<span>' + escapeHtml(s.unit) + '</span>',
      escapeHtml(lastD || '—'))
    + box((s.freq === '일간' ? '전일 대비' : '전주 대비') + who,
      '<span class="fri-d fri-d--' + cls + '">' + arrow
      + (diff == null ? '—' : plain(Math.abs(diff))) + '</span>',
      (pct == null ? '—' : '<span class="fri-d fri-d--' + cls + '">'
        + (diff > 0 ? '+' : (diff < 0 ? '-' : '')) + Math.abs(pct).toFixed(2) + '%</span>'
        + ' · ' + escapeHtml(prevD || '')))
    /* ★ 공식 차트를 함께 싣는 묶음에서는 최고·최저를 내지 않는다 — 우리 쪽에
       점이 하나뿐이라 최근값과 똑같은 숫자가 세 번 나오고, 실제 기간 범위는
       바로 아래 Drewry 차트가 보여 준다. */
    + (brief ? '' : box('기간 최고' + who, plain(hi), escapeHtml(hiD || '—'))
      + box('기간 최저' + who, plain(lo), escapeHtml(loD || '—')))
    + '</div>';
}

/* ── 그래프 ────────────────────────────────────────────────────────────
   직접 그린 SVG 다(라이브러리를 쓰지 않는다). 선이 여럿일 수 있어 축은 전체
   선의 최댓값·최솟값으로 한 번만 잡는다. */
function friChart(list) {
  const on = list.filter((s) => !_friOff[s.key]);
  if (!on.length) {
    return '<div class="chart-empty">볼 선을 하나 이상 선택하세요</div>';
  }
  /* 점이 하나뿐이면 선을 그릴 수 없다 — 그 사실을 적는다(가짜 선 금지) */
  if (on.every((s) => s.dates.length < 2)) {
    return '<div class="chart-empty">아직 점이 ' + on[0].dates.length
      + '개뿐이라 그래프를 그릴 수 없습니다 — 매주 한 점씩 쌓입니다</div>';
  }
  const W = 980, H = 300, L = 54, R = 16, T = 14, B = 30;
  const all = [];
  on.forEach((s) => s.dates.forEach((d, i) => {
    if (s.values[i] != null) all.push({ d: d, v: s.values[i] });
  }));
  const ds = Array.from(new Set(all.map((x) => x.d))).sort();
  if (ds.length < 2) return '<div class="chart-empty">그릴 점이 모자랍니다</div>';
  let mx = -Infinity, mn = Infinity;
  all.forEach((x) => { if (x.v > mx) mx = x.v; if (x.v < mn) mn = x.v; });
  const pad = (mx - mn) * 0.08 || Math.abs(mx) * 0.08 || 1;
  const y0 = Math.max(0, mn - pad), y1 = mx + pad;
  const xi = {}; ds.forEach((d, i) => { xi[d] = i; });
  const X = (d) => L + (xi[d] / (ds.length - 1)) * (W - L - R);
  const Y = (v) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);

  /* 가로 눈금 5칸 */
  let grid = '';
  for (let k = 0; k <= 4; k++) {
    const v = y0 + (y1 - y0) * k / 4, y = Y(v);
    /* 눈금 글씨는 정수로 — 폭이 넓은 축에 '755.93' 같은 소수점이 붙으면
       읽는 데 방해만 된다(값 자체는 말풍선이 소수까지 보여 준다). */
    const lab = (y1 - y0) > 50 ? Math.round(v).toLocaleString('ko-KR') : friNum(v, null);
    grid += '<line class="fri-g" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1)
      + '" y2="' + y.toFixed(1) + '"/>'
      + '<text class="fri-ty" x="' + (L - 7) + '" y="' + (y + 3.5).toFixed(1) + '">'
      + escapeHtml(lab) + '</text>';
  }
  /* 세로 날짜 — 6개만 */
  let xlab = '';
  for (let k = 0; k < 6; k++) {
    const i = Math.round((ds.length - 1) * k / 5), d = ds[i];
    /* 양 끝 글씨는 가운데 정렬하면 그림 밖으로 잘린다 — 끝에서는 안쪽으로 붙인다 */
    const anc = k === 0 ? 'start' : (k === 5 ? 'end' : 'middle');
    xlab += '<text class="fri-tx" text-anchor="' + anc + '" x="' + X(d).toFixed(1)
      + '" y="' + (H - 9) + '">' + escapeHtml(d.slice(2)) + '</text>';
  }

  let lines = '', marks = '';
  on.forEach((s) => {
    const tone = FRI_TONE[s.key] || 'var(--slate)';
    const pts = [];
    s.dates.forEach((d, i) => {
      if (s.values[i] == null || xi[d] == null) return;
      pts.push([X(d), Y(s.values[i])]);
    });
    if (!pts.length) return;
    if (pts.length === 1) {
      marks += '<circle class="fri-dot" cx="' + pts[0][0].toFixed(1) + '" cy="'
        + pts[0][1].toFixed(1) + '" r="3.5" style="--xt:' + tone + '"/>';
      return;
    }
    lines += '<path class="fri-l" style="--xt:' + tone + '" d="'
      + pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
      + '"/>';
    /* 최고·최저 지점 마커 */
    let hi = 0, lo = 0;
    s.values.forEach((v, i) => {
      if (v == null) return;
      if (s.values[hi] == null || v > s.values[hi]) hi = i;
      if (s.values[lo] == null || v < s.values[lo]) lo = i;
    });
    [[hi, 'hi'], [lo, 'lo']].forEach((p) => {
      const d = s.dates[p[0]];
      if (xi[d] == null) return;
      marks += '<circle class="fri-m fri-m--' + p[1] + '" cx="' + X(d).toFixed(1)
        + '" cy="' + Y(s.values[p[0]]).toFixed(1) + '" r="3.2" style="--xt:' + tone + '"/>';
    });
  });

  /* 마우스·터치로 값 읽는 칸 — 날짜마다 투명한 세로 띠 하나 */
  const step = (W - L - R) / (ds.length - 1);
  let hits = '';
  ds.forEach((d) => {
    const vals = on.map((s) => {
      const i = s.dates.indexOf(d);
      if (i < 0 || s.values[i] == null) return null;
      const pv = i >= 1 ? s.values[i - 1] : null;
      const df = pv == null ? null : s.values[i] - pv;
      return s.name + ' ' + friNum(s.values[i], s.unit)
        + (df == null ? '' : ' (' + (df > 0 ? '+' : '') + friNum(df, s.unit) + ')');
    }).filter(Boolean);
    if (!vals.length) return;
    hits += '<rect class="fri-hit" x="' + (X(d) - step / 2).toFixed(1) + '" y="' + T
      + '" width="' + Math.max(step, 2).toFixed(1) + '" height="' + (H - T - B)
      + '" data-tip="' + escapeHtml(d + ' · ' + vals.join(' · ')) + '"/>';
  });

  return '<div class="fri-chart"><svg viewBox="0 0 ' + W + ' ' + H
    + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="'
    + escapeHtml(on.map((s) => s.name).join(', ') + ' 추이') + '">'
    + grid + xlab + lines + marks + hits + '</svg></div>';
}

/* ── 표 보기 ───────────────────────────────────────────────────────────
   ★ 다운로드 버튼은 두지 않는다 — 값만 보여 준다. */
function friTableHtml(list) {
  const on = list.filter((s) => !_friOff[s.key]);
  if (!on.length) return '<div class="chart-empty">볼 선을 하나 이상 선택하세요</div>';
  const ds = Array.from(new Set([].concat.apply([], on.map((s) => s.dates)))).sort().reverse();
  const rows = ds.slice(0, 300).map((d) => '<tr><td>' + escapeHtml(d) + '</td>'
    + on.map((s) => {
      const i = s.dates.indexOf(d);
      return '<td class="fri-tb__n">'
        + (i < 0 ? '—' : escapeHtml(friNum(s.values[i], s.unit))) + '</td>';
    }).join('') + '</tr>').join('');
  return '<div class="fri-tb__wrap"><table class="fri-tb"><thead><tr><th>기준일</th>'
    + on.map((s) => '<th class="fri-tb__n">' + escapeHtml(s.name) + '</th>').join('')
    + '</tr></thead><tbody>' + rows + '</tbody></table>'
    + (ds.length > 300 ? '<div class="fri-tb__more">최근 300개 기준일만 표시합니다 (전체 '
      + ds.length + '개)</div>' : '') + '</div>';
}

/* ── 카드 ──────────────────────────────────────────────────────────── */
/* 기준일 — 고른 지수가 있으면 그 지수의, 없으면 WCI 종합의 마지막 날 */
function friHeroDay(list) {
  let day = list.length ? list[0].dates[list[0].dates.length - 1] : '';
  if (!day) {
    const tb = _friData && _friData.wciRoutes;
    day = (tb && tb.dates && tb.dates[tb.dates.length - 1]) || '';
  }
  return day;
}
function friHeroHtml(list) {
  const kd = (_friPick === 'kcci' && _kcciData && _kcciData.dates) ? _kcciData.dates
    : ((_friPick === 'sr' && knOk()) ? _knData.latest.months : null);
  return vizHero('ship', '해상 운임 지수',
    '전 세계 컨테이너 및 화물선의 해상 운송비 변화를 한눈에 확인할 수 있습니다.',
    kd ? kd[kd.length - 1] : friHeroDay(list), null, '데이터 기준', null, '해상 운송비 변화');
}

/** 항로별 운임 — 우리가 모은 값으로 직접 만든 한국어 표.
 *  ★ Drewry 공식 표는 Canva 그림이라 글자를 읽을 수 없다. 그래서 번역이 아니라
 *    같은 주 논평에서 정확히 읽어 온 값으로 우리 표를 만든다(운임·전주 대비
 *    모두 Drewry 가 적은 그대로다).
 *  ★ 논평에 없는 복항(로테르담→상하이 등)은 넣지 않는다 — 아래 공식 표에 있다. */
/* ── 움직임을 말로 ────────────────────────────────────────────────────
   ★ 앞날을 점치지 않는다. 가진 점들이 어떻게 움직였는지만 적는다.
   ★ 오르내림의 모양(계속 오름 · 내렸다 오름 …)은 점을 세어 판정한다. */
function friShape(vals) {
  const v = (vals || []).filter((x) => x != null);
  if (v.length < 2) return '';
  let up = 0, down = 0;
  for (let i = 1; i < v.length; i++) {
    if (v[i] > v[i - 1]) up++;
    else if (v[i] < v[i - 1]) down++;
  }
  if (up && !down) return '계속 올랐습니다';
  if (down && !up) return '계속 내렸습니다';
  if (!up && !down) return '움직임이 없었습니다';
  const last = v[v.length - 1] - v[v.length - 2];
  return last > 0 ? '내렸다 다시 올랐습니다'
    : (last < 0 ? '올랐다 다시 내렸습니다' : '오르내린 뒤 제자리입니다');
}

/** 처음 → 마지막 변화율(%). 점이 모자라면 null. */
function friSpanPct(vals) {
  const v = (vals || []).filter((x) => x != null);
  if (v.length < 2 || !v[0]) return null;
  return (v[v.length - 1] - v[0]) / v[0] * 100;
}

function friPctTag(v, suffix) {
  if (v == null) return '';
  const cls = v > 0 ? 'up' : (v < 0 ? 'down' : 'flat');
  const a = v > 0 ? '▲ ' : (v < 0 ? '▼ ' : '');
  return '<span class="fri-d fri-d--' + cls + '">' + a
    + Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0) + '%</span>'
    + (suffix ? ' ' + escapeHtml(suffix) : '');
}

/* ── 지금 어떤 상태인가 ───────────────────────────────────────────────
   종합 지수를 한 문단으로 풀어 쓴다. 숫자는 전부 수집한 값이다. */
function friRouteTable() {
  const tb = _friData && _friData.wciRoutes;
  if (!tb || !tb.rows || !tb.rows.length) return '';
  const pct = (v) => {
    if (v == null) return '<span class="fri-d fri-d--flat">—</span>';
    const cls = v > 0 ? 'up' : (v < 0 ? 'down' : 'flat');
    const a = v > 0 ? '▲ ' : (v < 0 ? '▼ ' : '');
    return '<span class="fri-d fri-d--' + cls + '">' + a
      + Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0) + '%</span>';
  };
  const head = '<tr><th>항로</th>'
    + tb.dates.map((d) => '<th class="fri-tb__n">' + escapeHtml(d) + '</th>').join('')
    + '<th class="fri-tb__n">주간</th><th class="fri-tb__n">연간</th></tr>';
  const body = tb.rows.map((r) => '<tr' + (r.code === 'WCI-COMPOSITE'
      ? ' class="fri-tb__sum"' : '') + '>'
    + '<td>' + escapeHtml(r.ko || r.name) + '</td>'
    + r.values.map((v) => '<td class="fri-tb__n">'
      + (v == null ? '—' : '$' + friNum(v, null)
        + (krwOf(v) ? '<span class="fri-krw">' + escapeHtml(krwOf(v)) + '</span>' : ''))
      + '</td>').join('')
    + '<td class="fri-tb__n">' + pct(r.weekly) + '</td>'
    + '<td class="fri-tb__n">' + pct(r.annual) + '</td></tr>').join('');
  return '<div class="fri-tb__wrap fri-tb__wrap--k"><table class="fri-tb">'
    + '<thead>' + head + '</thead><tbody>' + body + '</tbody></table></div>'
    + '<div class="fri-tb__more">단위 US$/40ft · 항로 ' + tb.rows.length + '개 ·'
    + ' 값과 변동률은 Drewry 가 공표한 항로 표에서 그대로 읽어 온 것입니다.</div>';
}

/* ── 항로별 미니 차트 ──────────────────────────────────────────────────
   ★ 직접 그린 SVG 다. 점은 Drewry 표가 주는 3주치로 시작해 매주 한 점씩
     늘어난다 — 없는 과거를 만들지 않는다.
   ★ 종합은 위 요약 카드와 큰 차트가 이미 말하므로 여기서는 뺀다. */
/* ── 항로 하나만 보기 ─────────────────────────────────────────────────
   ★ 원본 차트는 Canva 그림이라 선 하나만 남길 수 없다(범례를 눌러도 걸러지지
     않는 것을 확인했다). 그래서 고른 항로는 우리가 그린다.
   ★ 세로축은 원본과 같이 $0 부터 잡는다 — 값 범위에 맞춰 당기면 3% 움직임이
     절벽처럼 보인다(확대 금지). */
function friOneRoute(code) {
  const tb = _friData && _friData.wciRoutes;
  const row = tb && (tb.rows || []).filter((r) => r.code === code)[0];
  if (!row || !row.series || row.series.values.length < 2) return '';
  const d = row.series.dates, v = row.series.values, n = v.length;
  const tone = FRI_RT_TONE[code] || 'var(--navy)';
  const W = 900, H = 520, L = 78, R = 70, T = 26, B = 34;
  /* 원본 항로 차트의 세로 눈금 꼭대기와 같게 잡는다 — 값에 맞춰 당기면
     3% 움직임이 절벽처럼 보인다(확대 금지). */
  const vTop = FRI_ROUTE_VTOP;
  const X = (i) => L + (i / (n - 1)) * (W - L - R);
  const Y = (x) => T + (1 - x / vTop) * (H - T - B);
  let grid = '';
  for (let k = 0; k <= 6; k++) {
    const val = vTop * k / 6, y = Y(val);
    grid += '<line class="fri-g" x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1)
      + '" y2="' + y.toFixed(1) + '"/>'
      + '<text class="fri-ty" x="' + (L - 8) + '" y="' + (y + 3.5).toFixed(1) + '">$'
      + escapeHtml(Math.round(val).toLocaleString('ko-KR')) + '</text>';
  }
  const pts = v.map((x, i) => [X(i), Y(x)]);
  const line = '<path class="fri-l" style="--xt:' + tone + '" d="'
    + pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join(' ')
    + '"/>';
  let dots = '';
  /* ★ 점마다 값을 적는다(누르지 않아도 보인다). 옆 값 글자와 겹칠 만큼 붙은 점은
     건너뛰되 마지막 점은 늘 적는다. 주가 쌓여 촘촘해지면 일부만 적힌다. */
  const GAP = 170;
  const show = v.map(() => false);
  show[n - 1] = true;
  let edge = pts[n - 1][0] - GAP;
  for (let i = n - 2; i >= 0; i--) {
    if (pts[i][0] <= edge) { show[i] = true; edge = pts[i][0] - GAP; }
  }
  v.forEach((x, i) => {
    const last = i === n - 1;
    const anc = last ? 'end' : (i === 0 ? 'start' : 'middle');
    const tx = last ? pts[i][0] - 10 : (i === 0 ? pts[i][0] - 4 : pts[i][0]);
    dots += '<circle class="fri-cd' + (last ? ' fri-cd--last' : '') + '" style="--xt:'
      + tone + '" cx="' + pts[i][0].toFixed(1) + '" cy="' + pts[i][1].toFixed(1)
      + '" r="' + (last ? 6 : 4) + '"/>'
      + (show[i] ? '<text class="fri-cv' + (last ? ' fri-cv--last' : '') + '" style="text-anchor:'
        + anc + '" x="' + tx.toFixed(1) + '" y="' + (pts[i][1] - 12).toFixed(1) + '">$'
        + escapeHtml(Math.round(x).toLocaleString('ko-KR'))
        + (krwOf(x) ? ' (' + escapeHtml(krwOf(x)) + ')' : '') + '</text>' : '')
      + '<text class="fri-cx" x="' + pts[i][0].toFixed(1) + '" y="' + (H - 12) + '">'
      + escapeHtml(d[i].slice(5)) + '</text>';
  });
  return '<figure class="fri-emb fri-one"><figcaption class="fri-emb__c">'
    + escapeHtml(row.ko || row.name)
    + ' <span>세로축은 원본과 같이 $0 부터입니다 · 단위 US$/40ft</span></figcaption>'
    + '<div class="fri-chart"><svg viewBox="0 0 ' + W + ' ' + H
    + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="'
    + escapeHtml((row.ko || row.name) + ' 추이') + '">'
    + grid + line + dots + '</svg></div>'
    + '<div class="fri-emb__n">Drewry 가 공표한 값을 우리가 그린 것입니다 · 지금 '
    + n + '주치 · <a href="' + escapeHtml((_friData && _friData.drewryUrl) || '#')
    + '" target="_blank" rel="noopener noreferrer">1년 흐름은 원본 차트에서 \u2197</a></div>'
    + '</figure>';
}

/* 항로별 색 — 흰 배경에서 서로 구분되는 값으로 골랐다. */
const FRI_RT_TONE = {
  'WCI-SHA-RTM': '#D97706', 'WCI-RTM-SHA': '#B45309',
  'WCI-SHA-GOA': '#0B7F5E', 'WCI-SHA-LAX': '#0891B2',
  'WCI-LAX-SHA': '#2563EB', 'WCI-SHA-NYC': '#7C3AED',
  'WCI-NYC-RTM': '#BE185D', 'WCI-RTM-NYC': '#64748B',
};

/** 종합을 뺀 항로 줄들 — 미니 차트와 항로 단추가 함께 쓴다. */
function friRouteRows() {
  const tb = _friData && _friData.wciRoutes;
  return (tb && tb.rows ? tb.rows : []).filter(
    (r) => r.code !== 'WCI-COMPOSITE' && r.series && r.series.values.length);
}

/** 항로 고르기 단추들. */
function friRoutePicks() {
  const rows = friRouteRows().filter(
    (r) => ['WCI-SHA-RTM', 'WCI-SHA-LAX', 'WCI-SHA-GOA', 'WCI-SHA-NYC']
      .indexOf(r.code) >= 0);
  if (!rows.length) return '';
  return '<div class="fri-lines">' + rows.map((r) =>
    '<button class="fri-line' + (_friOne === r.code ? ' is-on' : '') + '" type="button"'
    + ' data-frione="' + escapeHtml(r.code) + '" aria-pressed="' + (_friOne === r.code)
    + '" style="--xt:' + (FRI_RT_TONE[r.code] || 'var(--slate)') + '">'
    + '<i aria-hidden="true"></i>' + escapeHtml(r.ko || r.name) + '</button>').join('')
    + (_friOne ? '<button class="fri-line fri-line--all" type="button"'
      + ' data-frione="">네 항로 함께 보기</button>' : '') + '</div>';
}

/** 미니 차트 한 줄 설명 — 수집한 값으로만 만든다. */
function friMiniWords(r) {
  /* ★ 한 문장으로 짧게. 검게 굵은 것은 '지금 얼마'와 '어떻게 움직였나' 둘뿐이다
     — 전부 강조하면 아무것도 강조되지 않는다. */
  const v = r.series.values, n = v.length;
  const last = v[n - 1];
  const wk = r.weekly, an = r.annual;
  const dir = (z, up, down) => (z == null ? '' : (z >= 0 ? up : down));
  return '지금 <b>$' + friNum(last, null) + '</b>, '
    + '<b>' + escapeHtml(friShape(v)) + '</b>.'
    + (wk == null ? '' : ' 전주보다 ' + friPctTag(wk) + ' '
      + dir(wk, '올랐고', '내렸고') + ',')
    + (an == null ? '' : ' 1년 전보다 ' + friPctTag(an) + ' '
      + dir(an, '높습니다', '낮습니다') + '.');
}

function friRouteMinis() {
  const tb = _friData && _friData.wciRoutes;
  if (!tb || !tb.rows) return '';
  const rows = tb.rows.filter((r) => r.code !== 'WCI-COMPOSITE' && r.series
    && r.series.values.length);
  if (!rows.length) return '';
  const card = (r) => {
    const v = r.series.values, d = r.series.dates;
    const last = v[v.length - 1];
    let hi = v[0], lo = v[0], hiI = 0, loI = 0;
    v.forEach((x, i) => {
      if (x > hi) { hi = x; hiI = i; }
      if (x < lo) { lo = x; loI = i; }
    });
    const W = 150, H = 54, P = 14;
    let svg = '';
    if (v.length >= 2) {
      const X = (i) => P + (i / (v.length - 1)) * (W - P * 2);
      const span = (hi - lo) || Math.abs(hi) || 1;
      const Y = (x) => 10 + (1 - (x - lo) / span) * (H - 20);
      const dd = v.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' '
        + Y(x).toFixed(1)).join(' ');
      svg = '<svg class="fri-mini__c" viewBox="0 0 ' + W + ' ' + H
        + '" preserveAspectRatio="none" aria-hidden="true">'
        + '<path class="fri-mini__l" d="' + dd + '"/>'
        + '<circle class="fri-mini__p" cx="' + X(v.length - 1).toFixed(1)
        + '" cy="' + Y(last).toFixed(1) + '" r="2.6"/></svg>';
    } else {
      svg = '<div class="fri-mini__wait">점 1개 — 매주 쌓입니다</div>';
    }
    const open = _friMini === r.code;
    return '<button class="fri-mini' + (open ? ' is-open' : '') + '" type="button"'
      + ' data-frimini="' + escapeHtml(r.code) + '" aria-expanded="' + open + '">'
      + '<div class="fri-mini__t">' + escapeHtml(r.ko || r.name) + '</div>'
      + svg
      /* ★ 가운데 큰 현재값·원화는 뺐다 — 최고값과 같은 숫자가 겹쳐 보였고,
         현재값은 눌렀을 때 펼쳐지는 문장('지금 $…')에 그대로 있다. */
      + '<div class="fri-mini__f"><span>최저 $' + friNum(lo, null) + '</span>'
      + '<span>최고 $' + friNum(hi, null) + '</span></div>'
      + '<div class="fri-mini__d">' + escapeHtml(d[0]) + ' ~ '
      + escapeHtml(d[d.length - 1]) + ' · ' + v.length + '주</div>'
      /* ★ 눌렀을 때만 한 줄 설명을 펜다 — 여덟 칸에 늘 글이 있으면 빡빡하다.
         앞날은 말하지 않는다. 가진 점이 어떻게 움직였는지만 적는다. */
      + (open ? '<div class="fri-mini__s">' + friMiniWords(r) + '</div>' : '')
      + '</button>';
  };
  return '<div class="fri-minis"><div class="fri-minis__h">상하이발 항로별 추이'
    + '(<mark class="hl-em">상하이 기준 각 항로 운송비 추세 설명</mark>)'
    + ' <span>WCI BY ROUTE · 단위 US$/40ft</span></div>'
    + '<div class="fri-minis__g">' + rows.map(card).join('') + '</div></div>';
}


/* ══ KCCI — 한국해양진흥공사 컨테이너선 운임지수(부산 출발) ══════════════
   ★ 값은 전부 kcci-index.json(KOBC 시계열 표를 그대로 옮긴 것)에서 읽는다.
     전주·1년 전 대비는 그 값으로 직접 계산한다(사이트 표의 전주 대비와 같다).
   ★ 종합지수(KCCI)는 포인트(pt), 항로별 지수는 $/FEU(40피트 1개) — 사이트 표기 그대로.
     항로 값에만 원화 환산을 붙인다(포인트는 돈이 아니다).
   ★ 세로축은 0 부터 — 값에 맞춰 당기면 작은 움직임이 절벽처럼 보인다(확대 금지). */
const KCCI_DATA_URL = 'public/data/kcci-index.json';
let _kcciData = null;
let _kcciMini = '';       // 설명을 펼친 항로 카드
let _kcciSpan = '1y';     // 그래프 기간
let _kcciCodes = false;   // 표 옆 '코드 한눈에 보기' 펼침
let _kcciMinisOpen = false;  // 표 옆 '부산발 항로별 추이' 펼침
let _kcciZoom = false;       // 고른 코드 카드를 한 번 더 눌렀나 — 그러면 크게
let _kcciSel = '';           // 표에서 고른 코드 — 고르면 코드 카드·항로별 추이가 그것만

/** 표 오른쪽 빈칸의 펼치기 단추 — KCCI·SCFI 가 같이 쓴다 */
function sideBtn(attr, open, label) {
  return '<button type="button" class="kc-codebtn' + (open ? ' is-on' : '') + '" ' + attr
    + ' aria-expanded="' + open + '">' + escapeHtml(label)
    + ' <span>' + (open ? '접기 ▴' : '펼치기 ▾') + '</span></button>';
}

/* 코드 풀이 — 사용자와 함께 정리한 표 그대로. mid 는 코드 가운데(항로) 글자 */
const KCCI_INFO = {
  KCCI: { ko: '종합지수', to: '13개 항로를 하나로 묶은 대표 지수', en: 'KOBC Container Composite Index', mid: 'CC', midEn: 'Container Composite' },
  KUWI: { ko: '미주서안', to: '미국 서해안 (LA·롱비치 등)', en: 'Korea US West Index', mid: 'UW', midEn: 'US West' },
  KUEI: { ko: '미주동안', to: '미국 동해안 (뉴욕 등)', en: 'Korea US East Index', mid: 'UE', midEn: 'US East' },
  KNEI: { ko: '유럽', to: '북유럽 (로테르담·함부르크 등)', en: 'Korea North Europe Index', mid: 'NE', midEn: 'North Europe' },
  KMDI: { ko: '지중해', to: '지중해', en: 'Korea MeDiterranean Index', mid: 'MD', midEn: 'MeDiterranean' },
  KMEI: { ko: '중동', to: '중동', en: 'Korea Middle East Index', mid: 'ME', midEn: 'Middle East' },
  KAUI: { ko: '호주', to: '호주', en: 'Korea AUstralia Index', mid: 'AU', midEn: 'AUstralia' },
  KLEI: { ko: '남미동안', to: '남미 동안 (브라질 등)', en: 'Korea Latin America East Index', mid: 'LE', midEn: 'Latin America East' },
  KLWI: { ko: '남미서안', to: '남미 서안 (칠레·페루 등)', en: 'Korea Latin America West Index', mid: 'LW', midEn: 'Latin America West' },
  KSAI: { ko: '남아프리카', to: '남아프리카', en: 'Korea South Africa Index', mid: 'SA', midEn: 'South Africa' },
  KWAI: { ko: '서아프리카', to: '서아프리카', en: 'Korea West Africa Index', mid: 'WA', midEn: 'West Africa' },
  KCI: { ko: '중국', to: '중국', en: 'Korea China Index', mid: 'C', midEn: 'China' },
  KJI: { ko: '일본', to: '일본', en: 'Korea Japan Index', mid: 'J', midEn: 'Japan' },
  KSEI: { ko: '동남아시아', to: '동남아시아', en: 'Korea South East Asia Index', mid: 'SE', midEn: 'South East asia' },
};
const KCCI_GROUP_KO = {
  'Index': '종합', 'Mainlane': '원양 간선 항로', 'Non-Mainlane': '원양 기타 항로', 'Intra Asia': '아시아 역내 항로',
};

function kcciOk() {
  return !!(_kcciData && _kcciData.status === 'ok' && _kcciData.dates && _kcciData.dates.length > 1);
}

/** 값 표기 — 종합은 pt, 항로는 $ (원화는 따로 붙인다) */
function kcciVal(code, v) {
  if (v == null || !isFinite(v)) return '—';
  const n = Math.round(v).toLocaleString('ko-KR');
  return code === 'KCCI' ? n + 'pt' : '$' + n;
}

/** 코드 하나의 요약 — 지금·전주·1년 전(52주 전 그 주에 가장 가까운 값)·최고·최저 */
function kcciStat(code) {
  const d = _kcciData.dates, v = _kcciData.series[code] || [];
  const n = v.length;
  const cur = v[n - 1], prev = v[n - 2];
  const last = new Date(d[n - 1] + 'T00:00:00Z');
  last.setUTCDate(last.getUTCDate() - 364);
  const ago = last.toISOString().slice(0, 10);
  let yi = -1;
  for (let i = 0; i < n; i++) { if (d[i] <= ago) yi = i; }
  let hi = 0, lo = 0;
  v.forEach((x, i) => { if (x > v[hi]) hi = i; if (x < v[lo]) lo = i; });
  const pct = (a, b) => (b ? (a / b - 1) * 100 : null);
  return { cur, prev, date: d[n - 1], prevDate: d[n - 2],
    wk: pct(cur, prev), yr: yi >= 0 ? pct(cur, v[yi]) : null,
    hi: v[hi], hiDate: d[hi], lo: v[lo], loDate: d[lo] };
}

function kcciPct(p) {
  if (p == null || !isFinite(p)) return '<span class="fri-d fri-d--flat">—</span>';
  const cls = p > 0 ? 'up' : (p < 0 ? 'down' : 'flat');
  return '<span class="fri-d fri-d--' + cls + '">' + (p > 0 ? '▲ ' : (p < 0 ? '▼ ' : ''))
    + Math.abs(p).toFixed(2) + '%</span>';
}

/** 그래프는 종합지수 하나 — 항로별 값은 아래 표·항로별 추이 카드가 보여 준다 */
function kcciPicks() {
  const btn = (c) => '<button class="fri-line is-on" type="button" aria-pressed="true"'
    + ' style="--xt:var(--navy)"><i aria-hidden="true"></i>'
    + escapeHtml(KCCI_INFO[c].ko) + ' <span class="kc-pick__c">' + c + '</span></button>';
  const spans = FRI_SPANS.map((p) => '<button class="icis-year kc-span' + (p.id === _kcciSpan ? ' is-active' : '')
    + '" type="button" data-kcspan="' + p.id + '">' + p.label + '</button>').join('');
  return '<div class="fri-lines kc-picks">' + btn('KCCI') + '</div>'
    + '<div class="icis-years kc-spans">' + spans + '</div>';
}

/** 지수 선 그래프 하나 — KCCI·SCFI 가 같이 쓴다.
 *  o = { span, tone, fmt(값→글자), tick(값→눈금 글자), krw(원화 붙임), caption(html), aria }
 *  ★ 세로축은 0 부터(확대 금지). 마지막 값·최고·최저에 값을 적는다. */
function idxLineChart(D, V, o) {
  const sp = FRI_SPANS.filter((x) => x.id === o.span)[0];
  let from = 0;
  if (sp && sp.days) {
    const f = new Date(D[D.length - 1] + 'T00:00:00Z');
    f.setUTCDate(f.getUTCDate() - sp.days);
    const fs = f.toISOString().slice(0, 10);
    while (from < D.length - 2 && D[from] < fs) from++;
  }
  const d = D.slice(from), v = V.slice(from), n = v.length;
  /* 좁은 화면은 그림 폭을 줄여 그린다 — 1000 폭을 그대로 줄이면 글자가 3px 이 된다 */
  const narrow = o.compact || window.innerWidth <= 760;   // compact: 좁은 칸에 들어갈 때
  const W = narrow ? 460 : 1000, H = narrow ? 330 : 420, L = narrow ? 52 : 72,
    R = narrow ? 70 : 120, T = 30, B = 40;
  const max = Math.max.apply(null, v);
  const raw = max * 1.15, mag = Math.pow(10, Math.floor(Math.log10(raw / 5)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).filter((x) => raw / x <= 6)[0];
  const top = Math.ceil(raw / step) * step;
  const X = (i) => L + (n === 1 ? 0 : i / (n - 1)) * (W - L - R);
  const Y = (x) => T + (1 - x / top) * (H - T - B);
  let g = '';
  for (let x = 0; x <= top + 1e-9; x += step) {
    g += '<line class="fri-g" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(x).toFixed(1) + '" y2="' + Y(x).toFixed(1) + '"/>'
      + '<text class="fri-ty" x="' + (L - 8) + '" y="' + (Y(x) + 3.5).toFixed(1) + '">' + o.tick(x) + '</text>';
  }
  const tk = Math.min(narrow ? 4 : 6, n);
  for (let k = 0; k < tk; k++) {
    const i = Math.round(k * (n - 1) / Math.max(1, tk - 1));
    g += '<text class="fri-cx" x="' + X(i).toFixed(1) + '" y="' + (H - 14) + '">' + escapeHtml(d[i].slice(0, 7)) + '</text>';
  }
  const path = '<path class="fri-l" style="--xt:' + o.tone + '" d="'
    + v.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x).toFixed(1)).join(' ') + '"/>';
  let hi = 0, lo = 0;
  v.forEach((x, i) => { if (x > v[hi]) hi = i; if (x < v[lo]) lo = i; });
  const krw = (x) => (o.krw && krwOf(x) ? ' (' + krwOf(x) + ')' : '');
  const mark = (i, label, cls, dy) => {
    const x = X(i), y = Y(v[i]);
    const anc = x > W - R - (narrow ? 90 : 140) ? 'end' : (x < L + (narrow ? 90 : 140) ? 'start' : 'middle');
    return '<circle class="fri-cd' + (cls === 'last' ? ' fri-cd--last' : '') + '" style="--xt:' + o.tone
      + '" cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (cls === 'last' ? 6 : 4) + '"/>'
      + '<text class="fri-cv' + (cls === 'last' ? ' fri-cv--last' : '') + '" style="text-anchor:' + anc
      + '" x="' + x.toFixed(1) + '" y="' + (y + dy).toFixed(1) + '">' + escapeHtml(label) + '</text>';
  };
  let marks = '';
  /* 최고·최저가 마지막 점 가까이 있으면 글자가 마지막 값과 겹친다(실측) —
     그때는 점만 찍고 글자는 쓰지 않는다. 값은 오른쪽 '지금 흐름' 상자가 말한다. */
  const nearEnd = (i) => X(n - 1) - X(i) < (narrow ? 150 : 300);
  const dotOnly = (i) => '<circle class="fri-cd" style="--xt:' + o.tone + '" cx="' + X(i).toFixed(1)
    + '" cy="' + Y(v[i]).toFixed(1) + '" r="4"/>';
  if (hi !== n - 1) marks += nearEnd(hi) ? dotOnly(hi) : mark(hi, '최고 ' + o.fmt(v[hi]) + ' · ' + d[hi], 'hi', -12);
  if (lo !== n - 1 && lo !== hi) marks += nearEnd(lo) ? dotOnly(lo) : mark(lo, '최저 ' + o.fmt(v[lo]) + ' · ' + d[lo], 'lo', 20);
  marks += mark(n - 1, o.fmt(v[n - 1]) + krw(v[n - 1]), 'last', -14);
  return '<figure class="fri-emb kc-chart"><figcaption class="fri-emb__c">' + o.caption + '</figcaption>'
    + '<div class="fri-chart"><svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img"'
    + ' aria-label="' + escapeHtml(o.aria) + '">' + g + path + marks
    /* ★ 그래프에는 늘 단위를 적는다 — 오른쪽 위 */
    + (o.unit ? '<text class="kn-ax__u" x="' + (W - R) + '" y="16" style="text-anchor:end;font-size:'
      + (narrow ? 12 : 13) + 'px">(단위: ' + escapeHtml(o.unit) + ')</text>' : '')
    + '</svg></div></figure>';
}

/** KCCI 큰 그래프 — 고른 지수 하나 */
function kcciChart() {
  const code = 'KCCI';
  const info = KCCI_INFO[code];
  return idxLineChart(_kcciData.dates, _kcciData.series[code], {
    span: _kcciSpan, tone: code === 'KCCI' ? 'var(--navy)' : '#2563EB',
    unit: code === 'KCCI' ? 'pt' : '$/FEU',
    fmt: (x) => kcciVal(code, x),
    tick: (x) => (code === 'KCCI' ? '' : '$') + Math.round(x).toLocaleString('ko-KR'),
    krw: code !== 'KCCI',
    caption: escapeHtml(info.ko) + ' (' + code + ')'
      + ' <span>' + escapeHtml(code === 'KCCI' ? '단위 pt' : '부산 → ' + info.to + ' · 단위 $/FEU(40피트 1개)')
      + ' · 세로축은 0 부터</span>',
    aria: info.ko + ' 추이',
  });
}

/** 항로별 표 — KOBC 표를 우리말로(구분·코드·항로·비중·이번 주·지난주·증감) */
function kcciTable() {
  const meta = _kcciData.meta || {};
  let lastGroup = null;
  const groups = {};
  _kcciData.codes.forEach((c) => { const gk = (meta[c] || {}).group || ''; groups[gk] = (groups[gk] || 0) + 1; });
  const rows = _kcciData.codes.map((c) => {
    const st = kcciStat(c), m = meta[c] || {}, info = KCCI_INFO[c];
    const gk = m.group || '';
    const gcell = gk !== lastGroup
      ? '<td rowspan="' + groups[gk] + '" class="kc-tb__g">' + escapeHtml(KCCI_GROUP_KO[gk] || gk) + '</td>' : '';
    lastGroup = gk;
    const diff = st.cur - st.prev;
    /* 줄을 누르면 그 코드를 고른다(다시 누르면 해제) — 오른쪽 펼침 내용이 그것만 보여 준다 */
    return '<tr class="kn-tr' + (c === 'KCCI' ? ' fri-tb__sum' : '') + (_kcciSel === c ? ' is-on' : '')
      + '" data-kcsel="' + c + '" tabindex="0" aria-pressed="' + (_kcciSel === c) + '">' + gcell
      + '<td><b class="kc-tb__c">' + c + '</b></td>'
      + '<td>' + escapeHtml(info.ko) + '</td>'
      + '<td class="fri-tb__n">' + (m.weight != null ? m.weight + '%' : '—') + '</td>'
      + '<td class="fri-tb__n"><b>' + kcciVal(c, st.cur) + '</b>'
        + (c !== 'KCCI' && krwOf(st.cur) ? '<span class="fri-krw">' + escapeHtml(krwOf(st.cur)) + '</span>' : '') + '</td>'
      + '<td class="fri-tb__n">' + kcciVal(c, st.prev) + '</td>'
      + '<td class="fri-tb__n">' + (diff > 0 ? '+' : '') + Math.round(diff).toLocaleString('ko-KR') + ' ' + kcciPct(st.wk) + '</td>'
      + '</tr>';
  }).join('');
  const st0 = kcciStat('KCCI');
  /* 표 제목 — 무엇을 보는 표인지 한 줄로(SCFI 표 제목과 같은 모양) */
  return '<div class="fri-minis__h">부산발 항로별 운임'
    + '(<mark class="hl-em">부산에서 컨테이너 한 개를 보낼 때 드는 운송비</mark>)'
    + ' <span>KCCI 항로별 · ' + escapeHtml(st0.date) + ' 발표 · 지난주와 비교</span></div>'
    + '<div class="fri-tb__wrap fri-tb__wrap--k"><table class="fri-tb kc-tb"><thead><tr>'
    + '<th>구분</th><th>코드</th><th>항로(부산 →)</th><th class="fri-tb__n">비중</th>'
    + '<th class="fri-tb__n">이번 주<br>' + escapeHtml(st0.date) + '</th>'
    + '<th class="fri-tb__n">지난주<br>' + escapeHtml(st0.prevDate) + '</th>'
    + '<th class="fri-tb__n">증감</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
    + '<div class="fri-tb__more">종합지수는 pt, 항로는 $/FEU(40피트 컨테이너 1개) · 비중은 종합지수를 계산할 때'
    + ' 그 항로가 차지하는 몫 · 값은 KOBC 발표 그대로입니다 · <b>줄을 누르면</b> 오른쪽 코드 카드·항로별 추이가'
    + ' 그것만 보여 줍니다.</div>';
}

/** 미니 카드 한 줄 설명 — 수집한 값으로만 */
function kcciMiniWords(c) {
  const st = kcciStat(c);
  const dir = (p, up, down) => (p == null ? '' : (p >= 0 ? up : down));
  return '지금 <b>' + kcciVal(c, st.cur) + '</b>'
    + (c !== 'KCCI' && krwOf(st.cur) ? '(' + escapeHtml(krwOf(st.cur).replace('≈', '약').trim()) + ')' : '')
    + '. 전주보다 ' + kcciPct(st.wk) + ' ' + dir(st.wk, '올랐고', '내렸고')
    + (st.yr == null ? '.' : ', 1년 전보다 ' + kcciPct(st.yr) + ' ' + dir(st.yr, '높습니다.', '낮습니다.'))
    + ' 발표 이래 최고 ' + kcciVal(c, st.hi) + '(' + st.hiDate + '), 최저 ' + kcciVal(c, st.lo) + '(' + st.loDate + ').';
}

/** 부산발 항로별 추이 — 13개 항로, 첫 값·최고·최저·지금을 선 위에 적는다(예시 이미지 모양) */
function kcciMinis() {
  if (_kcciSel && _kcciZoom) {
    const c = _kcciSel, info = KCCI_INFO[c], st = kcciStat(c);
    return '<div class="fri-minis"><div class="fri-minis__h">부산발 항로별 추이'
      + '(<mark class="hl-em">부산 기준 각 항로 운송비 추세 설명</mark>)'
      + ' <span>KCCI BY ROUTE · 첫 발표부터 지금까지</span></div>'
      + '<div class="kn-one"><div class="kn-one__h"><b>' + escapeHtml(info.ko) + '</b> ' + c
      + ' · 지금 <b>' + kcciVal(c, st.cur) + '</b> · 전주 ' + kcciPct(st.wk)
      + '<button type="button" class="kn-all" data-kczoom="">← 뒤로</button></div>'
      + idxLineChart(_kcciData.dates, _kcciData.series[c], {
        span: 'all', compact: true, tone: c === 'KCCI' ? 'var(--navy)' : '#2563EB',
        krw: c !== 'KCCI', fmt: (x) => kcciVal(c, x), unit: c === 'KCCI' ? 'pt' : '$/FEU',
        tick: (x) => (c === 'KCCI' ? '' : '$') + Math.round(x).toLocaleString('ko-KR'),
        caption: (c === 'KCCI' ? '종합지수' : '부산 → ' + escapeHtml(info.to)) + ' <span>'
          + escapeHtml(_kcciData.dates[0]) + ' ~ ' + escapeHtml(st.date) + ' · 세로축은 0 부터</span>',
        aria: info.ko + ' KCCI 추이',
      }) + '</div></div>';
  }
  const card = (c) => {
    const v = _kcciData.series[c], n = v.length;
    let hi = 0, lo = 0;
    v.forEach((x, i) => { if (x > v[hi]) hi = i; if (x < v[lo]) lo = i; });
    const W = 240, H = 92, P = 8, T = 16, Bm = 16;
    const span = (v[hi] - v[lo]) || 1;
    const X = (i) => P + (i / (n - 1)) * (W - P * 2);
    const Y = (x) => T + (1 - (x - v[lo]) / span) * (H - T - Bm);
    const dd = v.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x).toFixed(1)).join(' ');
    const lab = (i, dy, cls) => {
      const x = X(i), anc = x < 40 ? 'start' : (x > W - 40 ? 'end' : 'middle');
      return '<text class="kc-mini__v' + (cls ? ' ' + cls : '') + '" x="' + x.toFixed(1) + '" y="' + (Y(v[i]) + dy).toFixed(1)
        + '" style="text-anchor:' + anc + '">' + Math.round(v[i]).toLocaleString('ko-KR') + '</text>';
    };
    const done = {};
    let labels = '';
    [[0, -5], [hi, -5], [lo, 12], [n - 1, -5, 'kc-mini__v--last']].forEach((a) => {
      if (done[a[0]]) return;
      /* 마지막 값 바로 옆의 최고·최저·첫 값은 숫자가 겹친다(실측) — 마지막 값만 적는다 */
      if (a[0] !== n - 1 && X(n - 1) - X(a[0]) < 46) return;
      done[a[0]] = 1;
      labels += lab(a[0], a[1], a[2]);
    });
    const open = _kcciMini === c;
    /* 표에서 고른 코드 카드는 누르면 크게 보기로 넘어간다 */
    const pick = _kcciSel === c;
    return '<button class="fri-mini kc-mini' + (open && !pick ? ' is-open' : '') + '" type="button" '
      + (pick ? 'data-kczoom="1" aria-label="' + escapeHtml(KCCI_INFO[c].ko) + ' 크게 보기"'
        : 'data-kcmini="' + c + '" aria-expanded="' + open + '"') + '>'
      + '<div class="fri-mini__t">' + escapeHtml(KCCI_INFO[c].ko) + ' <span class="kc-mini__c">' + c + '</span></div>'
      + '<svg class="kc-mini__svg" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">'
      + '<path class="kc-mini__l" d="' + dd + '"/>'
      + '<circle class="fri-mini__p" cx="' + X(n - 1).toFixed(1) + '" cy="' + Y(v[n - 1]).toFixed(1) + '" r="2.6"/>'
      + labels + '</svg>'
      + '<div class="fri-mini__d">' + escapeHtml(_kcciData.dates[0]) + ' ~ ' + escapeHtml(_kcciData.dates[n - 1])
      + ' · 전주 ' + kcciPct(kcciStat(c).wk) + '</div>'
      + (open && !pick ? '<div class="fri-mini__s">' + kcciMiniWords(c) + '</div>' : '')
      + (pick ? '<div class="fri-mini__s">그래프를 누르면 크게 봅니다.</div>' : '')
      + '</button>';
  };
  if (_kcciSel) {
    return '<div class="fri-minis"><div class="fri-minis__h">부산발 항로별 추이'
      + '(<mark class="hl-em">부산 기준 각 항로 운송비 추세 설명</mark>)'
      + ' <span>KCCI BY ROUTE · 첫 발표부터 지금까지</span>'
      + '</div>'
      + '<div class="fri-minis__g kc-minis__g">' + card(_kcciSel) + '</div></div>';
  }
  return '<div class="fri-minis"><div class="fri-minis__h">부산발 항로별 추이'
    + '(<mark class="hl-em">부산 기준 각 항로 운송비 추세 설명</mark>)'
    + ' <span>KCCI BY ROUTE · 첫 발표부터 지금까지</span></div>'
    + '<div class="fri-minis__g kc-minis__g">'
    + _kcciData.codes.filter((c) => c !== 'KCCI').map(card).join('') + '</div></div>';
}

/** 코드 한눈에 보기 — 코드 글자가 무엇을 뜻하는지(K + 항로 + I)와 비중·지금 값 */
function kcciCodes() {
  const allBtn = _kcciSel ? '<button type="button" class="kn-all kc-codes__all" data-kcsel="">전체 코드 보기</button>' : '';
  const meta = _kcciData.meta || {};
  const order = ['Index', 'Mainlane', 'Non-Mainlane', 'Intra Asia'];
  const card = (c) => {
    const info = KCCI_INFO[c], m = meta[c] || {}, st = kcciStat(c);
    const mid = info.mid;
    const code = '<span class="kc-code__k">K</span><span class="kc-code__m">' + mid + '</span><span class="kc-code__i">I</span>';
    return '<div class="kc-card' + (c === 'KCCI' ? ' kc-card--sum' : '') + '">'
      + '<div class="kc-code" aria-label="' + c + '">' + code + '</div>'
      + '<div class="kc-rule"><b>K</b> 한국 · <b class="kc-rule__m">' + mid + '</b> ' + escapeHtml(info.midEn)
      + ' · <b>I</b> Index</div>'
      + '<div class="kc-to">' + (c === 'KCCI' ? '' : '부산 → ') + '<b>' + escapeHtml(info.to) + '</b></div>'
      + '<div class="kc-en" lang="en">' + escapeHtml(info.en) + '</div>'
      /* 막대 길이는 비중 그대로(종합 100% 기준) — 늘려 그리지 않는다 */
      + '<div class="kc-w"><span class="kc-w__bar"><i style="width:' + Math.min(100, m.weight || 0) + '%"></i></span>'
      + '<span class="kc-w__t">비중 ' + (m.weight != null ? m.weight + '%' : '—') + '</span></div>'
      + '<div class="kc-now"><b>' + kcciVal(c, st.cur) + '</b> ' + kcciPct(st.wk) + '</div>'
      + '</div>';
  };
  return '<div class="kc-codes"><div class="fri-minis__h">' + allBtn + 'KCCI 코드 한눈에 보기'
    + '(<mark class="hl-em">K + 항로 + I 로 읽습니다</mark>) <span>막대는 종합지수 계산 비중</span></div>'
    + order.map((gk) => {
      const cs = _kcciData.codes.filter((c) => (meta[c] || {}).group === gk && (!_kcciSel || c === _kcciSel));
      if (!cs.length) return '';
      /* 합계는 고른 것과 상관없이 그 구분 전체로 센다 */
      const sum = _kcciData.codes.filter((c) => (meta[c] || {}).group === gk)
        .reduce((a, c) => a + ((meta[c] || {}).weight || 0), 0);
      return '<div class="kc-grp"><div class="kc-grp__h">' + escapeHtml(KCCI_GROUP_KO[gk] || gk)
        + ' <span>' + escapeHtml(gk) + (gk === 'Index' ? '' : ' · 비중 합계 ' + sum + '%') + '</span></div>'
        + '<div class="kc-grid">' + cs.map(card).join('') + '</div></div>';
    }).join('') + '</div>';
}

/** KCCI '지금 흐름' 두 줄 — 고른 지수 하나. 숫자는 전부 수집한 값이다. */
function kcciNote() {
  const code = 'KCCI';
  const info = KCCI_INFO[code], st = kcciStat(code);
  const krw = code !== 'KCCI' && krwOf(st.cur) ? '(' + escapeHtml(krwOf(st.cur).replace('\u2248', '약').trim()) + ')' : '';
  const l1 = code === 'KCCI'
    ? '지금 부산에서 출발하는 13개 항로를 묶은 종합지수는 <b>' + kcciVal(code, st.cur) + '</b>입니다.'
    : '지금 부산 → ' + escapeHtml(info.to) + ' 운임은 40피트 컨테이너 한 개에 <b>'
      + kcciVal(code, st.cur) + '</b>' + krw + '입니다.';
  const l2 = flowL2(_kcciData.series[code], st.wk, st.yr);
  return '<aside class="fri-note" aria-label="지금 흐름">'
    + '<span class="fri-note__h">지금 흐름 · ' + escapeHtml(st.date) + '</span>'
    + '<p>' + l1 + '</p>' + (l2 ? '<p>' + l2 + '</p>' : '') + '</aside>';
}

function kcciSource() {
  const d = _kcciData;
  return '<div class="fri-src"><b>출처</b> ' + escapeHtml(d.source)
    + ' · <a href="' + escapeHtml(d.url) + '" target="_blank" rel="noopener noreferrer">원본 페이지 ↗</a>'
    + ' · 데이터 기준 ' + escapeHtml(d.dates[d.dates.length - 1])
    + ' · 갱신 주간(' + escapeHtml(d.release || '매주 월요일') + ')'
    + (d.updatedAt ? ' · 이 대시보드 수집 ' + escapeHtml(d.updatedAt) : '') + '</div>';
}

function kcciBody() {
  if (!kcciOk()) {
    return '<div class="chart-empty">KCCI 데이터를 불러오지 못했습니다'
      + (_kcciData && _kcciData.reason ? ' (' + escapeHtml(_kcciData.reason) + ')' : '') + '</div>';
  }
  /* 그래프 + 오른쪽 '지금 흐름'(점과 파란 실선으로 잇는다 — friLinkNote) */
  return kcciPicks()
    + '<div class="fri-slot fri-slot--comp fri-slot--kc">' + kcciChart()
    + '<div class="fri-side">' + kcciNote()
    + idxReview({ dates: _kcciData.dates, values: _kcciData.series.KCCI }, _kcciSpan, KCCI_REVIEW) + '</div></div>'
    + krwNote('USD')
    /* 표 + 오른쪽 빈칸에 '코드 한눈에 보기' 단추 — 누르면 그 자리에 펼친다 */
    + '<div class="kc-tblrow"><div class="kc-tbl">' + kcciTable() + '</div>'
    /* ★ 코드 카드·항로별 추이는 바로 펼치지 않는다 — 표 옆 단추를 눌러야 그 자리에 나온다 */
    + '<div class="kc-side"><div class="kc-btns">'
      + sideBtn('data-kccodes', _kcciCodes, 'KCCI 코드 한눈에 보기')
      + sideBtn('data-kcminis', _kcciMinisOpen, '부산발 항로별 추이') + '</div>'
      + (_kcciCodes ? kcciCodes() : '') + (_kcciMinisOpen ? kcciMinis() : '') + '</div></div>'
    + kcciSource();
}

/** Drewry 공식 차트 — 수집기가 그 주 페이지에서 읽어 둔 주소를 그대로 싣는다.
 *  ★ 우리가 그린 그림이 아니라 Drewry 가 공표한 그림이다. 그래서 값이 어긋날
 *    일이 없고, Drewry 가 갱신하면 여기도 같이 바뀐다.
 *  ★ 새 라이브러리를 쓰지 않는다 — iframe 하나다. */
const FRI_EMB_H = 600;   // 공식 차트의 목표 높이(px)

/* ── 원본 차트 위에 최신값 점 얹기 ────────────────────────────────────
   Drewry 차트는 Canva 그림이라 그 안에 그릴 수 없다. 대신 같은 자리에 투명한
   층을 덮고 점을 찍는다. 아래 값은 그 그림의 '그래프 영역'을 실제로 재서
   얻은 비율이다(브라우저로 열어 축 눈금 글자의 위치를 읽었다).
     · $0 눈금     세로 87.26%
     · $5,000 눈금 세로 18.82%
     · 선의 오른쪽 끝(= 최신 주) 가로 97.16%
   세로 계산을 실측으로 검산했다: $4,485 → 25.87% 로 나오고, 그림에서 잰 선의
   끝점이 25.88% 였다(어긋남 0.01%p).
   ★ 눈금 범위가 바뀌면(예: 축 최대가 $6,000) 점이 엉뚱한 자리에 찍힌다.
     그래서 최신값이 축 안에 들어올 때만 그린다. */
const FRI_PLOT = {
  comp: { y0: 0.8726, yTop: 0.1882, vTop: 5000, x: 0.9716 },
};
/* 원본 항로 차트의 세로 눈금 꼭대기($12,000) */
const FRI_ROUTE_VTOP = 12000;

function friDotOverlay(kind, code) {
  const g = FRI_PLOT[kind];
  const tb = _friData && _friData.wciRoutes;
  const row = tb && (tb.rows || []).filter((r) => r.code === code)[0];
  if (!g || !row) return '';
  const v = row.series.values[row.series.values.length - 1];
  if (v == null || v > g.vTop || v < 0) return '';   // 축 밖이면 그리지 않는다
  const y = g.y0 - (v / g.vTop) * (g.y0 - g.yTop);
  /* 점이 오른쪽 끝에 있으면 값을 왼쪽으로 뻗는다 — 그대로 두면 잘린다(실측). */
  const near = g.x > 0.85;
  return '<span class="fri-dot" style="left:' + (g.x * 100).toFixed(2)
    + '%;top:' + (y * 100).toFixed(2) + '%" aria-hidden="true"></span>'
    + '<span class="fri-dot__v' + (near ? ' fri-dot__v--left' : '')
    + '" style="left:' + (g.x * 100).toFixed(2) + '%;top:' + (y * 100).toFixed(2)
    + '%">$' + escapeHtml(Math.round(v).toLocaleString('ko-KR'))
    + (krwOf(v) ? '<small>' + escapeHtml(krwOf(v)) + '</small>' : '') + '</span>';
}

/* 공식 차트 제목을 우리말로. 원문에서 알아볼 수 있는 토막을 찾아 바꾼다.
   ★ Drewry 가 제목을 손봐도 못 찾으면 원문을 그대로 쓴다(빈칸이 되지 않게).
   ★ 숫자·단위는 손대지 않는다 — 옮기는 것은 제목뿐이다. */
const FRI_CAP_KO = [
  ['Trade Routes from Shanghai', '상하이발 주요 항로 운임 (US$/40ft)'],
  ['World Container Index', 'Drewry 세계 컨테이너 지수 (US$/40ft)'],
  ['Spot freight rates by major route', '주요 항로별 현물 운임'],
];
const FRI_SUB_KO = [
  ['eight major East-West trades', '동서 기간항로 8개 구간에 대한 Drewry 평가'],
];
function friKo(text, table) {
  const t = String(text || '');
  for (let i = 0; i < table.length; i++) {
    if (t.indexOf(table[i][0]) >= 0) return table[i][1];
  }
  return t;
}

function friOfficialChart(idx, over) {
  const cs = (_friData && _friData.drewryCharts) || [];
  const c = cs[idx];
  if (!c || !c.url) {
    return '<div class="chart-empty">공식 차트 주소를 아직 받지 못했습니다</div>';
  }
  /* ★ 비율은 oEmbed 가 준 디자인 실제 치수다(1080x1080 → 100%).
     원본 페이지의 padding-top(95%)은 Drewry 자기 칸에 맞춘 값이라 실제와 달라,
     그 차이만큼 Canva 가 검은 띠로 채웠다. 실제 비율을 쓰면 띠가 없다.
     ★ 다만 가로로 납작한 것(표)은 내용이 제 틀보다 길어 Canva 가 아래를
       흐리게 덮는다 — 실측으로 56.25% 는 마지막 항로가 가려지고 66% 는 다
       보였다. 표에만 여유를 준다(차트는 실제 비율 그대로 둔다). */
  const raw = (isFinite(c.ratio) && c.ratio > 10) ? c.ratio : 100;
  const r = raw < 70 ? raw + 10 : raw;
  return '<figure class="fri-emb">'
    + '<figcaption class="fri-emb__c">'
    + escapeHtml(friKo(c.caption, FRI_CAP_KO) || 'Drewry 공식 차트')
    + (c.sub ? ' <span>' + escapeHtml(friKo(c.sub, FRI_SUB_KO)) + '</span>' : '')
    + '</figcaption>'
    /* 비율은 원본 페이지가 적어 둔 값을 쓴다. 다만 원본은 우리보다 좁은 칸에
       넣는 전제라, 납작한 것(표)은 그대로 쓰면 마지막 줄이 잘린다 — 짧은 쪽에만
       여유를 둔다(실측: 56.25% → 마지막 항로 잘림, 66% → 전부 보임).
       ★ 비율이 고정이라 폭을 그대로 두면 세로가 1,200px 를 넘어 화면을 다 먹는다.
         목표 높이(FRI_EMB_H)에서 거꾸로 폭을 잡아 적당한 크기로 앉힌다. */
    /* ★ padding-top 의 % 는 '자기 폭'이 아니라 '부모 폭' 기준이다 — 같은 칸에
       max-width 를 걸면 폭만 줄고 높이는 그대로라 1,240px 가 나왔다(실측).
       폭을 제한하는 칸을 하나 바깥에 두어야 비율이 그 폭을 따라간다. */
    /* ★ 비율이 고정(1080x1080)이라 폭을 그대로 두면 세로가 1,300px 를 넘어
       화면을 통째로 먹는다. 목표 높이에서 거꾸로 폭을 잡아 앉힌다. */
    + '<div class="fri-emb__w" style="max-width:'
    + Math.round(FRI_EMB_H / (r / 100)) + 'px">'
    + '<div class="fri-emb__f" style="padding-top:' + r + '%">'
    + (over || '')
    + '<iframe src="' + escapeHtml(c.url) + '"'
    + ' title="' + escapeHtml(c.caption || 'Drewry World Container Index')
    + '" loading="lazy" referrerpolicy="no-referrer"'
    + ' allowfullscreen></iframe></div></div>'
    + '<div class="fri-emb__n">Drewry 가 공표한 차트를 그대로 싣습니다 ·'
    + ' <a href="' + escapeHtml((_friData && _friData.drewryUrl) || '#') + '"'
    + ' target="_blank" rel="noopener noreferrer">원본 페이지 \u2197</a></div>'
    + '</figure>';
}

/** 묶음 안의 파트 탭. 파트가 없으면 아무것도 그리지 않는다. */
/** WCI 두 갈래 버튼. 버튼 아래에 무엇을 보는 것인지 한 줄로 적는다. */
function friWays(id) {
  const g = friGroupOf(id);
  const ws = (g && g.item.ways) || [];
  if (!ws.length) return '';
  return '<div class="fri-ways">' + ws.map((w) =>
    '<div class="fri-way' + (w.id === _friWay ? ' is-on' : '') + '">'
    + '<button class="fri-way__b" type="button" data-friway="' + escapeHtml(w.id) + '"'
    + ' aria-pressed="' + (w.id === _friWay) + '">' + escapeHtml(w.label) + '</button>'
    + (w.en ? '<span class="fri-way__en" lang="en">' + escapeHtml(w.en) + '</span>' : '')
    + '<p class="fri-way__d">' + friWayDesc(w) + '</p></div>').join('') + '</div>';
}

/* 설명 한 줄 — em 구절만 노란 형광펜으로 칠한다(밝은 바탕이라 노란 글자는 읽히지 않는다).
   구절을 못 찾으면 강조 없이 그대로 쓴다. */
function friWayDesc(w) {
  const esc = escapeHtml(w.desc);
  const key = w.em ? escapeHtml(w.em) : '';
  const i = key ? esc.indexOf(key) : -1;
  if (i < 0) return esc;
  return esc.slice(0, i) + '<mark class="fri-way__em">' + key + '</mark>'
    + esc.slice(i + key.length);
}

/** WCI 그래프 오른쪽 '지금 흐름' 두 줄 — 처음 보는 사람도 읽히게.
 *  ★ 문장은 매주 들어오는 값으로 만든다(지어내지 않는다).
 *    1줄: 최신값(원화)  2줄: 지난주 대비(Drewry 표 값)·연속 주수(우리 점으로 셈)·
 *    1년 전 대비(Drewry 표 값). 값이 없는 조각은 빼고 말한다. */
function friCompNote() {
  const tb = _friData && _friData.wciRoutes;
  const row = tb && (tb.rows || []).filter((r) => r.code === 'WCI-COMPOSITE')[0];
  const v = row && row.series && row.series.values;
  if (!v || !v.length) return '';
  const cur = v[v.length - 1];
  const krw = krwOf(cur);
  const l1 = '지금 컨테이너 한 개(40ft)를 배로 보내는 데 평균 <b>$'
    + escapeHtml(Math.round(cur).toLocaleString('ko-KR')) + '</b>'
    + (krw ? '(' + escapeHtml(krw.replace('\u2248', '약').trim()) + ')' : '') + '가 듭니다.';

  const wk = isFinite(row.weekly) ? row.weekly
    : (v.length >= 2 && v[v.length - 2] ? (cur / v[v.length - 2] - 1) * 100 : null);
  const yr = isFinite(row.annual) ? row.annual : null;
  const l2 = flowL2(v, wk, yr);
  return '<aside class="fri-note" aria-label="지금 흐름">'
    + '<span class="fri-note__h">지금 흐름 · ' + escapeHtml((row.series.dates || []).slice(-1)[0] || '') + '</span>'
    + '<p>' + l1 + '</p>'
    + (l2 ? '<p>' + l2 + '</p>' : '')
    + '</aside>';
}

/** '지금 흐름' 둘째 줄 — 지난주 대비·연속 주수(가진 점으로 셈)·1년 전 대비.
 *  v: 값 배열, wk·yr: 변동률(%) 또는 null. WCI·KCCI 가 같이 쓴다. */
function flowL2(v, wk, yr) {
  /* 2줄 — 1년 비교가 뒤에 붙으면 '…고,' 로 잇고, 없으면 거기서 끝낸다 */
  const more = yr != null;
  let l2 = '';
  if (wk != null) {
    const up = wk > 0;
    let k = 0;                         // 같은 방향으로 몇 주째인지(가진 점으로만 센다)
    for (let i = v.length - 1; i > 0; i--) {
      const dlt = v[i] - v[i - 1];
      if (wk !== 0 && dlt !== 0 && (dlt > 0) === up) k += 1; else break;
    }
    const pct = '<b>' + Math.abs(wk).toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + '% ';
    if (wk === 0) l2 = more ? '지난주와 같고, ' : '지난주와 같습니다.';
    else if (k >= 2) {
      l2 = '지난주보다 ' + pct + (up ? '올라' : '내려') + '</b> ' + k + '주 연속 '
        + (up ? '오름세' : '내림세') + (more ? '이고, ' : '입니다.');
    } else {
      l2 = '지난주보다 ' + pct + (up ? (more ? '올랐고' : '올랐습니다') : (more ? '내렸고' : '내렸습니다'))
        + '</b>' + (more ? ', ' : '.');
    }
  }
  if (more) {
    l2 += yr >= 100
      ? '1년 전의 <b>약 ' + (1 + yr / 100).toFixed(1) + '배</b> 수준입니다.'
      : '1년 전보다 <b>' + Math.abs(yr).toFixed(0) + '% ' + (yr >= 0 ? '비싼' : '싼')
        + '</b> 수준입니다.';
  }
  return l2;
}

function friWayOf(id) {
  const g = friGroupOf(id);
  const ws = (g && g.item.ways) || [];
  return ws.filter((w) => w.id === _friWay)[0] || null;
}

function friPicker() {
  const btn = (it) => '<button class="icis-year fri-pick'
    + (it.id === _friPick ? ' is-active' : '') + '" type="button" data-fri="'
    + escapeHtml(it.id) + '">' + escapeHtml(it.label) + '</button>';
  return '<div class="fri-picks">' + FRI_GROUPS.map((g) =>
    '<div class="fri-picks__g">'
    + (g.src ? '<span class="fri-picks__s">' + escapeHtml(g.src) + '</span>' : '')
    + g.items.map(btn).join('') + '</div>').join('') + '</div>';
}

function friLineToggles(list) {
  if (list.length < 2) return '';
  return '<div class="fri-lines">' + list.map((s) =>
    '<button class="fri-line' + (_friOff[s.key] ? '' : ' is-on') + '" type="button"'
    + ' data-friline="' + escapeHtml(s.key) + '" aria-pressed="' + (!_friOff[s.key]) + '"'
    + ' style="--xt:' + (FRI_TONE[s.key] || 'var(--slate)') + '">'
    + '<i aria-hidden="true"></i>' + escapeHtml(s.name) + '</button>').join('') + '</div>';
}

function friSourceHtml(list) {
  if (!list.length) return '';
  const s = list[0];
  const day = s.dates[s.dates.length - 1];
  const ou = FRI_ORIGIN_URL[s.origin];
  return '<div class="fri-src">'
    + '<b>출처</b> ' + escapeHtml(s.via)
    + ' — 원 발표 기관 '
    + (ou ? '<a href="' + escapeHtml(ou) + '" target="_blank" rel="noopener noreferrer">'
      + escapeHtml(s.origin) + ' ↗</a>' : escapeHtml(s.origin))
    + ' · <a href="' + escapeHtml(s.viaUrl) + '" target="_blank" rel="noopener noreferrer">원본 페이지 ↗</a>'
    + ' · 데이터 기준 ' + escapeHtml(day)
    + ' · 갱신 ' + escapeHtml(s.freq)
    + ((_friData && _friData.updatedAt)
      ? ' · 이 대시보드 수집 ' + escapeHtml(_friData.updatedAt) : '')
    + '</div>';
}

function renderFreightHtml() {
  const head = friHeroHtml(friSeries(_friPick));
  const wrap = (inner) => '<div class="viz-root viz-figure fri-figure">' + inner + '</div>';
  if (!_friData) {
    return wrap(head + '<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div>');
  }
  if (_friData.status !== 'ok' || !_friData.indices) {
    return wrap(head + '<div class="chart-empty">데이터를 불러오지 못했습니다'
      + (_friData.reason ? ' (' + escapeHtml(_friData.reason) + ')' : '') + '</div>');
  }
  const warn = '<div class="fri-warn">지수마다 산출 기관과 방식, 단위가 달라 값을 서로'
    + ' 직접 비교할 수 없습니다.</div>';

  /* ★ 업데이트 직후 — 단추만 둔다. 고르기 전에 그래프가 떠 있으면 무엇을 보고
     있는지 모른 채 숫자를 읽게 된다(ICIS·KOIMA 카드와 같은 규칙). */
  if (!_friPick) {
    return wrap(head + friPicker()
      + '<div class="icis-prompt">항목을 선택하세요</div>');
  }
  const way = friWayOf(_friPick);
  if (!way) {
    return wrap(head + friPicker() + friWays(_friPick)
      + '<div class="icis-prompt">위에서 보고 싶은 지수를 선택하세요</div>');
  }

  /* ── 해상 정시성 ── */
  if (way.id === 'knsr') {
    return wrap(head + friPicker() + friWays(_friPick) + knBody());
  }

  /* ── KCCI — 부산 출발 운임지수 ── */
  if (way.id === 'kcci') {
    return wrap(head + friPicker() + friWays(_friPick) + kcciBody());
  }

  /* ── WCI — 하위 단추 둘: Drewry 세계 지수 / 상하이발 주요 항로 ── */
  if (way.id === 'comp') {
    const subs = friSubPicks();
    if (!_friSub) {
      return wrap(head + friPicker() + friWays(_friPick) + subs
        + '<div class="icis-prompt">위에서 보고 싶은 자료를 선택하세요</div>');
    }
    if (_friSub === 'wciroute') return wrap(head + friPicker() + friWays(_friPick) + subs + friWciRouteBody());
    const list = friSeries(_friPick);
    return wrap(head + friPicker() + friWays(_friPick) + subs
      + '<div class="fri-slot fri-slot--comp">'
      + friOfficialChart(way.chart, friDotOverlay('comp', 'WCI-COMPOSITE'))
      + friCompNote()
      + '</div>'
      + krwNote('USD')
      + warn + friSourceHtml(list.map((x) => friCut(x, 'all'))));
  }

  /* ── SCFI 갈래 — 진짜 SCFI(상하이해운거래소) 종합지수 ── */
  return wrap(head + friPicker() + friWays(_friPick) + friScfiBody());
}

/* ══ 해상 정시성 — Kuehne+Nagel seaexplorer Schedule Reliability ═══════════
   왼쪽: 최신 보고서의 노선별 표(그 보고서의 6개월) · 오른쪽: 노선별 막대(참고용 —
   지금까지 모은 보고서의 달을 이어 그린다. 빠진 달은 비워 둔다). */
const KN_DATA_URL = 'public/data/kn-reliability.json';
let _knData = null;

function knOk() {
  return !!(_knData && _knData.status === 'ok' && _knData.latest && Array.isArray(_knData.lanes));
}
function knYm(ym) { return ym.slice(2, 4) + '.' + ym.slice(5, 7); }
let _knBarsOpen = false;     // 오른쪽 '노선별 정시성 추이' 펼침
let _knLane = '';            // 표에서 고른 노선(key) — 고르면 추이에 그 노선만 크게
/* 색 기준 — 대시보드가 정한 3단계(70% 이상 양호 · 50~70% 보통 · 50% 미만 지연 많음).
   K+N 이 정한 기준은 아니다. 전 세계 평균이 50%대라 그 위아래로 나눴다. */
const KN_BANDS = [
  { min: 70, cls: 'hi', label: '70% 이상', word: '양호' },
  { min: 50, cls: 'mid', label: '50~70%', word: '보통' },
  { min: 0, cls: 'lo', label: '50% 미만', word: '지연 많음' },
];
function knBand(v) { return KN_BANDS.filter((b) => v >= b.min)[0]; }

function knTable() {
  const ms = _knData.latest.months;
  const cell = (v, last) => {
    if (v == null) return '<td class="fri-tb__n">—</td>';
    /* 칸 바탕은 값에 비례해 옅게 칠한다 — 높을수록 진한 파랑(글자 대비는 진한 남색 글자로 지킨다) */
    return '<td class="fri-tb__n kn-c kn-c--' + knBand(v).cls + (last ? ' kn-c--last' : '') + '">'
      + v.toFixed(1) + '%</td>';
  };
  /* 줄을 누르면 그 노선을 고른다(다시 누르면 해제) — 오른쪽 추이가 그 노선만 크게 보여 준다 */
  const rows = _knData.lanes.map((l) => '<tr class="kn-tr' + (_knLane === l.key ? ' is-on' : '')
    + '" data-knlane="' + escapeHtml(l.key) + '" tabindex="0" aria-pressed="' + (_knLane === l.key) + '">'
    + '<td class="kn-lane"><b>' + escapeHtml(l.ko) + '</b>'
    + '<span>' + escapeHtml(l.from + ' ↔ ' + l.to) + '</span></td>'
    + ms.map((m, i) => cell(l.values[m], i === ms.length - 1)).join('') + '</tr>').join('');
  const g = _knData.latest.global;
  return '<div class="fri-minis__h">주요 노선별 해상 평균 정시성(%)'
    + ' <span>On-Time Performance on Major Trades · ' + escapeHtml(knYm(ms[ms.length - 1])) + ' 보고서</span></div>'
    + '<div class="fri-tb__wrap fri-tb__wrap--k"><table class="fri-tb kn-tb"><thead><tr><th>노선</th>'
    + ms.map((m) => '<th class="fri-tb__n">' + escapeHtml(knYm(m)) + '</th>').join('') + '</tr></thead><tbody>'
    + rows + '</tbody></table></div>'
    + '<div class="fri-tb__more">' + (g != null ? '전 세계 평균 <b>' + g.toFixed(1) + '%</b>(' + escapeHtml(knYm(ms[ms.length - 1])) + ') · ' : '')
    + '첫 칸은 1년 전 같은 달 · 값은 보고서 표 그대로입니다 · <b>노선 줄을 누르면</b> 오른쪽 추이에 그 노선만 나옵니다.</div>';
}

/** 모은 달 전체(가장 이른 달 ~ 가장 늦은 달) — 모든 노선이 같은 가로축을 쓴다 */
function knMonths() {
  const all = {};
  _knData.lanes.forEach((l) => Object.keys(l.values).forEach((m) => { all[m] = 1; }));
  const ks = Object.keys(all).sort();
  if (!ks.length) return [];
  const months = [];
  let [y, mo] = ks[0].split('-').map(Number);
  const [ey, em] = ks[ks.length - 1].split('-').map(Number);
  while (y < ey || (y === ey && mo <= em)) {
    months.push(y + '-' + String(mo).padStart(2, '0'));
    mo += 1; if (mo > 12) { mo = 1; y += 1; }
  }
  return months;
}

/** 노선 하나의 막대 그래프 — 세로축 0~100%, 가로축 달. big 이면 크게(모든 달·값 표시). */
function knBarSvg(l, months, big) {
  const W = big ? 900 : 240, H = big ? 330 : 128;
  const L = big ? 46 : 30, R = 6, T = big ? 26 : 18, B = big ? 34 : 20;
  const n = months.length, cw = (W - L - R) / n, bw = cw * 0.7;
  const Y = (v) => T + (1 - v / 100) * (H - T - B);
  const fs = big ? 11 : 9;
  let g = '';
  (big ? [0, 25, 50, 75, 100] : [0, 50, 100]).forEach((t) => {
    g += '<line class="kn-ax__g' + (t === 50 ? ' kn-ax__g--50' : '') + '" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(t).toFixed(1)
      + '" y2="' + Y(t).toFixed(1) + '"/><text class="kn-ax__t" x="' + (L - 5) + '" y="' + (Y(t) + fs * 0.35).toFixed(1)
      + '" style="text-anchor:end;font-size:' + fs + 'px">' + t + (t === 100 ? '%' : '') + '</text>';
  });
  /* 가로축 글자 — 크게 볼 때는 모든 달, 작을 때는 처음·가운데·끝 */
  const xs = big ? months.map((m, i) => i) : [0, Math.floor((n - 1) / 2), n - 1];
  xs.forEach((i) => {
    g += '<text class="kn-ax__t" x="' + (L + i * cw + cw / 2).toFixed(1) + '" y="' + (H - B + fs + 4)
      + '" style="text-anchor:middle;font-size:' + (big ? 10 : fs) + 'px">' + escapeHtml(knYm(months[i])) + '</text>';
  });
  /* 최신 달 막대 — 빨간 테두리 + 위에 빨간 '최신 값'. 막대 바탕색은 기준 색 그대로 둔다
     (빨간 바탕은 이미 '50% 미만 지연 많음' 뜻이라 섞이면 헷갈린다). */
  let li = -1;
  months.forEach((m, i) => { if (l.values[m] != null) li = i; });
  const bars = months.map((m, i) => {
    const v = l.values[m];
    if (v == null) return '';
    const x = L + i * cw + (cw - bw) / 2, y = Y(v);
    const lat = i === li;
    return '<rect class="kn-b--' + knBand(v).cls + (lat ? ' kn-b--latest' : '') + '" x="' + x.toFixed(1) + '" y="' + y.toFixed(1)
      + '" width="' + bw.toFixed(1) + '" height="' + (H - B - y).toFixed(1) + '" data-knv="'
      + escapeHtml((lat ? '최신 · ' : '') + l.ko + ' · ' + m.replace('-', '년 ') + '월 · ' + v.toFixed(1) + '%') + '"></rect>'
      + (big || lat ? '<text class="kn-ax__v' + (lat ? ' kn-ax__v--latest' : '') + '" x="' + (x + bw / 2).toFixed(1)
        + '" y="' + (y - 4).toFixed(1) + '" style="text-anchor:' + (lat && !big ? 'end' : 'middle') + '">'
        + (lat ? '최신 ' : '') + v.toFixed(1) + '</text>' : '');
  }).join('');
  return '<svg class="kn-svg' + (big ? ' kn-svg--big' : '') + '" viewBox="0 0 ' + W + ' ' + H
    + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + escapeHtml(l.ko + ' 정시성 추이') + '">'
    /* ★ 그래프에는 늘 단위를 적는다 — 오른쪽 위 */
    + '<text class="kn-ax__u" x="' + (W - R) + '" y="' + (big ? 12 : 10) + '" style="text-anchor:end;font-size:'
    + (big ? 12 : 9) + 'px">(단위: %)</text>'
    + g + bars + '</svg>';
}

function knBars() {
  const months = knMonths();
  if (!months.length) return '';
  const n = months.length;
  const lastOf = (l) => months.map((m) => l.values[m]).filter((v) => v != null).slice(-1)[0];
  const one = _knLane ? _knData.lanes.filter((l) => l.key === _knLane)[0] : null;
  const head = '<div class="fri-minis__h kn-bars__h">노선별 정시성 추이 <span>참고용 · '
    + escapeHtml(knYm(months[0])) + '~' + escapeHtml(knYm(months[n - 1]))
    + ' · 세로축 0~100% · 막대에 마우스를 올리면 값 · 빈 달은 보고서에 없는 달</span></div>';
  if (one) {
    const last = lastOf(one);
    return head + '<div class="kn-one"><div class="kn-one__h"><b>' + escapeHtml(one.ko) + '</b> '
      + escapeHtml(one.from + ' ↔ ' + one.to) + ' · 최신 <b>' + (last != null ? last.toFixed(1) + '%' : '—') + '</b>'
      + '<button type="button" class="kn-all" data-knlane="">전체 노선 보기</button></div>'
      + knBarSvg(one, months, true) + '</div>';
  }
  return head + '<div class="kn-bars">' + _knData.lanes.map((l) => {
    const last = lastOf(l);
    return '<div class="kn-bar"><div class="kn-bar__t">' + escapeHtml(l.ko) + ' <b>'
      + (last != null ? last.toFixed(1) + '%' : '—') + '</b></div>' + knBarSvg(l, months, false) + '</div>';
  }).join('') + '</div>';
}

function knBody() {
  if (!knOk()) {
    return '<div class="chart-empty">해상 정시성 데이터를 불러오지 못했습니다'
      + (_knData && _knData.reason ? ' (' + escapeHtml(_knData.reason) + ')' : '') + '</div>';
  }
  const L = _knData.latest;
  const ms = L.months, g = L.global;
  /* 표 옆 설명 — 화살표가 표를 가리킨다. 숫자·색·열이 무엇인지 */
  const guide = '<div class="kn-guide">'
    + '<div class="kn-guide__i"><span class="kn-guide__a" aria-hidden="true">◀</span><div><b>칸의 숫자</b>'
      + ' 그 달에 배가 예정 시각 <mark class="hl-em">±24시간 안에 도착한 비율(%)</mark>입니다.'
      + ' <mark class="hl-em">높을수록 일정대로 들어옵니다.</mark></div></div>'
    + '<div class="kn-guide__i"><span class="kn-guide__a" aria-hidden="true">◀</span><div><b>칸의 색</b> '
      + KN_BANDS.map((b) => '<span class="kn-chip kn-c--' + b.cls + '">' + b.label + ' ' + b.word + '</span>').join(' ')
      + '<br><small>대시보드가 정한 기준입니다'
      + (g != null ? ' · 이번 달 전 세계 평균 ' + g.toFixed(1) + '%' : '') + '</small></div></div>'
    + '<div class="kn-guide__i"><span class="kn-guide__a" aria-hidden="true">◀</span><div><b>맨 오른쪽 굵은 열</b> 최신 달('
      + escapeHtml(knYm(ms[ms.length - 1])) + ') · <b>첫 열</b> 1년 전 같은 달(' + escapeHtml(knYm(ms[0])) + ') — 1년 전과 견줄 때 봅니다.</div></div>'
    + '<div class="kn-guide__i"><span class="kn-guide__a" aria-hidden="true">◀</span><div><b>노선 이름의 ↔</b>'
      + ' 두 지역 사이를 오가는 노선입니다(예: 아시아 ↔ 북유럽).</div></div>'
    + '</div>';
  return '<div class="kn-row"><div class="kn-left">' + knTable() + '</div>'
    + '<div class="kn-right">' + guide
    + '<div class="kc-btns kn-btns">' + sideBtn('data-knbars', _knBarsOpen, '노선별 정시성 추이') + '</div>'
    + (_knBarsOpen ? knBars() : '') + '</div></div>'
    + '<div class="fri-src"><b>출처</b> Kuehne+Nagel seaexplorer Schedule Reliability Report · '
    + '<a href="' + escapeHtml(L.url) + '" target="_blank" rel="noopener noreferrer">원본 보고서 ↗</a>'
    + (L.published ? ' · 발표 ' + escapeHtml(L.published) : '') + ' · 갱신 월 1회(매달 중순)'
    + ' · 표는 보고서의 그림을 두 번 읽어 일치한 값만 싣습니다'
    + (_knData.updatedAt ? ' · 이 대시보드 수집 ' + escapeHtml(_knData.updatedAt) : '') + '</div>';
}

/** WCI 하위 단추 — Drewry 세계 지수 / 상하이발 주요 항로 */
function friSubPicks() {
  const b = (id, label) => '<button class="icis-year fri-sub' + (_friSub === id ? ' is-active' : '')
    + '" type="button" data-frisub="' + id + '" aria-pressed="' + (_friSub === id) + '">'
    + escapeHtml(label) + '</button>';
  return '<div class="icis-years fri-subs">'
    + b('wcicomp', 'Drewry 세계 컨테이너 지수 (US$/40ft)')
    + b('wciroute', '상하이발 주요 항로 운임 (US$/40ft)') + '</div>';
}

/** WCI › 상하이발 주요 항로 — 예전 그대로(Drewry 원본 4개 항로 차트 · 항로 표 · 항로별 추이).
 *  항로 단추를 누르면 그 항로만(세로축 $0~$12,000, 확대하지 않는다). */
function friWciRouteBody() {
  return '<div class="fri-slot fri-slot--left"><div>'
    + friRoutePicks()
    + (_friOne ? friOneRoute(_friOne) : friOfficialChart(1))
    + '</div></div>'
    + krwNote('USD')
    + '<div class="fri-tbls">'
    + '<div class="fri-tbls__k">' + friRouteTable() + '</div>'
    + '<div class="fri-tbls__o">' + friRouteMinis() + '</div>'
    + '</div>'
    + friSourceDrewry();
}

const SCFI_DATA_URL = 'public/data/scfi-routes.json';
let _scfiData = null;     // RackingHub 가 정리한 SSE 항로별 값(scfi_routes.py)
let _scfiMini = '';
let _scfiMinisOpen = false;  // 표 옆 '상하이발 SCFI 항로별 추이' 펼침
let _scfiZoom = false;       // 고른 항로 카드를 한 번 더 눌렀나 — 그러면 크게
let _scfiLane = '';          // 표에서 고른 항로 — 고르면 항로별 추이에 그 항로만 크게

function scfiLanes() {
  return (_scfiData && _scfiData.status === 'ok' && Array.isArray(_scfiData.lanes)) ? _scfiData.lanes : [];
}
function scfiFmt(l, x) {
  if (x == null || !isFinite(x)) return '—';
  return l.unit === 'pt'
    ? x.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + 'pt'
    : '$' + Math.round(x).toLocaleString('ko-KR');
}
/** 전주 대비 — 페이지 카드 값이 있으면 그대로, 없으면 마지막 두 점으로 계산 */
function scfiWow(l) {
  if (l.wow != null) return l.wow;
  const v = l.values, n = v.length;
  return n >= 2 && v[n - 2] ? (v[n - 1] / v[n - 2] - 1) * 100 : null;
}

/** 항로 표 — 이번 주 값·단위·전주 대비 */
function scfiTable(lanes) {
  const rows = lanes.map((l) => {
    const v = l.values[l.values.length - 1];
    /* 줄을 누르면 그 항로를 고른다(다시 누르면 해제) — 항로별 추이가 그 항로만 보여 준다 */
    return '<tr class="kn-tr' + (l.id === 'composite' ? ' fri-tb__sum' : '') + (_scfiLane === l.id ? ' is-on' : '')
      + '" data-sclane="' + escapeHtml(l.id) + '" tabindex="0" aria-pressed="' + (_scfiLane === l.id) + '">'
      + '<td>' + escapeHtml(l.ko) + ' <span class="kc-pick__c">' + escapeHtml(l.en) + '</span></td>'
      + '<td class="fri-tb__n">' + (l.unit === 'pt' ? 'pt' : '$/' + escapeHtml(l.unit)) + '</td>'
      + '<td class="fri-tb__n"><b>' + scfiFmt(l, v) + '</b>'
        + (l.unit !== 'pt' && krwOf(v) ? '<span class="fri-krw">' + escapeHtml(krwOf(v)) + '</span>' : '') + '</td>'
      + '<td class="fri-tb__n">' + kcciPct(scfiWow(l)) + '</td></tr>';
  }).join('');
  const day = lanes[0].dates[lanes[0].dates.length - 1];
  /* 표 제목 — 무엇을 보는 표인지 한 줄로(해상 정시성 표 제목과 같은 모양) */
  return '<div class="fri-minis__h">상하이발 항로별 운임'
    + '(<mark class="hl-em">상하이에서 컨테이너 한 개를 보낼 때 드는 운송비</mark>)'
    + ' <span>SCFI 항로별 · ' + escapeHtml(day) + ' 발표 · 지난주와 비교</span></div>'
    + '<div class="fri-tb__wrap fri-tb__wrap--k"><table class="fri-tb"><thead><tr>'
    + '<th>항로(상하이 →)</th><th class="fri-tb__n">단위</th><th class="fri-tb__n">이번 주<br>' + escapeHtml(day)
    + '</th><th class="fri-tb__n">전주 대비</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
    + '<div class="fri-tb__more">TEU = 20피트, FEU = 40피트 컨테이너 1개 · 해상운임과 할증료 포함 · '
    + 'SSE 발표치를 RackingHub 가 정리한 값 그대로입니다 · <b>항로 줄을 누르면</b> 항로별 추이에 그 항로만 나옵니다.</div>';
}

/** 상하이발 SCFI 항로별 추이 — 첫 값·최고·최저·지금을 선 위에 적는다(KCCI 와 같은 모양) */
function scfiMinis(lanes) {
  const one = _scfiLane ? lanes.filter((l) => l.id === _scfiLane)[0] : null;
  if (one && _scfiZoom) {
    const v = one.values;
    return '<div class="fri-minis"><div class="fri-minis__h">상하이발 SCFI 항로별 추이'
      + '(<mark class="hl-em">상하이 기준 각 항로 운송비 추세 설명</mark>)'
      + ' <span>SCFI BY ROUTE · 유럽·미주는 2023년부터 주 1회 · 나머지는 2025년부터(2025년은 월 1회)</span></div>'
      + '<div class="kn-one"><div class="kn-one__h"><b>' + escapeHtml(one.ko) + '</b> ' + escapeHtml(one.en)
      + ' · 지금 <b>' + scfiFmt(one, v[v.length - 1]) + '</b> · 전주 ' + kcciPct(scfiWow(one))
      + '<button type="button" class="kn-all" data-sczoom="">← 뒤로</button></div>'
      + idxLineChart(one.dates, one.values, {
        span: 'all', compact: true, tone: one.id === 'composite' ? 'var(--navy)' : '#2563EB',
        krw: one.unit !== 'pt', fmt: (x) => scfiFmt(one, x),
        unit: one.unit === 'pt' ? 'pt' : '$/' + one.unit,
        tick: (x) => (one.unit === 'pt' ? '' : '$') + Math.round(x).toLocaleString('ko-KR'),
        caption: '상하이 → ' + escapeHtml(one.en) + ' <span>' + escapeHtml(one.dates[0]) + ' ~ '
          + escapeHtml(one.dates[one.dates.length - 1]) + ' · 세로축은 0 부터</span>',
        aria: one.ko + ' SCFI 추이',
      }) + '</div></div>';
  }
  const card = (l) => {
    const v = l.values, n = v.length;
    let hi = 0, lo = 0;
    v.forEach((x, i) => { if (x > v[hi]) hi = i; if (x < v[lo]) lo = i; });
    const W = 240, H = 92, P = 8, T = 16, Bm = 16;
    const span = (v[hi] - v[lo]) || 1;
    /* ★ 가로는 날짜 간격대로 — 2025년이 월 1회인 항로는 점 순서대로 펴면 최근 몇 달이
       카드 절반을 차지해 최근 흐름이 실제보다 길어 보였다 */
    const t = l.dates.map((d) => Date.parse(d)), tw = (t[n - 1] - t[0]) || 1;
    const X = (i) => P + ((t[i] - t[0]) / tw) * (W - P * 2);
    const Y = (x) => T + (1 - (x - v[lo]) / span) * (H - T - Bm);
    const dd = v.map((x, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(x).toFixed(1)).join(' ');
    const done = {};
    let labels = '';
    [[0, -5], [hi, -5], [lo, 12], [n - 1, -5, 'kc-mini__v--last']].forEach((a) => {
      if (done[a[0]]) return;
      /* 마지막 값 바로 옆의 최고·최저·첫 값은 숫자가 겹친다(실측) — 마지막 값만 적는다 */
      if (a[0] !== n - 1 && X(n - 1) - X(a[0]) < 46) return;
      done[a[0]] = 1;
      const x = X(a[0]), anc = x < 40 ? 'start' : (x > W - 40 ? 'end' : 'middle');
      labels += '<text class="kc-mini__v' + (a[2] ? ' ' + a[2] : '') + '" x="' + x.toFixed(1) + '" y="'
        + (Y(v[a[0]]) + a[1]).toFixed(1) + '" style="text-anchor:' + anc + '">'
        + Math.round(v[a[0]]).toLocaleString('ko-KR') + '</text>';
    });
    const open = _scfiMini === l.id;
    const words = '지금 <b>' + scfiFmt(l, v[n - 1]) + '</b>'
      + (l.unit !== 'pt' ? ' (' + escapeHtml(l.unit) + ' 1개)' : '') + '. 전주보다 ' + kcciPct(scfiWow(l))
      + '. ' + escapeHtml(l.dates[0].slice(0, 7)) + ' 이후 최고 ' + scfiFmt(l, v[hi]) + '(' + l.dates[hi] + '), 최저 ' + scfiFmt(l, v[lo])
      + '(' + l.dates[lo] + ').';
    /* 표에서 고른 항로 카드는 누르면 크게 보기로 넘어간다 */
    const pick = one && one.id === l.id;
    return '<button class="fri-mini kc-mini' + (open && !pick ? ' is-open' : '') + '" type="button" '
      + (pick ? 'data-sczoom="1" aria-label="' + escapeHtml(l.ko) + ' 크게 보기"'
        : 'data-scmini="' + escapeHtml(l.id) + '" aria-expanded="' + open + '"') + '>'
      + '<div class="fri-mini__t">' + escapeHtml(l.ko) + ' <span class="kc-mini__c">' + escapeHtml(l.en) + '</span></div>'
      + '<svg class="kc-mini__svg" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true">'
      + '<path class="kc-mini__l" d="' + dd + '"/>'
      + '<circle class="fri-mini__p" cx="' + X(n - 1).toFixed(1) + '" cy="' + Y(v[n - 1]).toFixed(1) + '" r="2.6"/>'
      + labels + '</svg>'
      + '<div class="fri-mini__d">' + escapeHtml(l.dates[0]) + ' ~ ' + escapeHtml(l.dates[n - 1])
      + ' · 전주 ' + kcciPct(scfiWow(l)) + '</div>'
      + (open && !pick ? '<div class="fri-mini__s">' + words + '</div>' : '')
      + (pick ? '<div class="fri-mini__s">그래프를 누르면 크게 봅니다.</div>' : '')
      + '</button>';
  };
  if (one) {
    return '<div class="fri-minis"><div class="fri-minis__h">상하이발 SCFI 항로별 추이'
      + '(<mark class="hl-em">상하이 기준 각 항로 운송비 추세 설명</mark>)'
      + ' <span>SCFI BY ROUTE · 유럽·미주는 2023년부터 주 1회 · 나머지는 2025년부터(2025년은 월 1회)</span>'
      + '</div>'
      + '<div class="fri-minis__g kc-minis__g">' + card(one) + '</div></div>';
  }
  return '<div class="fri-minis"><div class="fri-minis__h">상하이발 SCFI 항로별 추이'
    + '(<mark class="hl-em">상하이 기준 각 항로 운송비 추세 설명</mark>)'
    + ' <span>SCFI BY ROUTE · 유럽·미주는 2023년부터 주 1회 · 나머지는 2025년부터(2025년은 월 1회)</span></div>'
    + '<div class="fri-minis__g kc-minis__g">'
    + lanes.filter((l) => l.id !== 'composite').map(card).join('') + '</div></div>';
}

/** SCFI — 종합지수 그래프(NLIC, 2014년~) · 항로 고르기 · 항로 표 · 항로별 추이 */
/** 1년 전(52주 전 그 날짜에 가장 가까운 앞선 점) 대비 % — 없으면 null */
function yoyPct(D, V) {
  const n = V.length;
  const f = new Date(D[n - 1] + 'T00:00:00Z');
  f.setUTCDate(f.getUTCDate() - 364);
  const ago = f.toISOString().slice(0, 10);
  let k = -1;
  for (let i = 0; i < n; i++) { if (D[i] <= ago) k = i; }
  return (k >= 0 && V[k]) ? (V[n - 1] / V[k] - 1) * 100 : null;
}

/** SCFI '지금 흐름' 두 줄 — 종합지수(NLIC). 숫자는 수집한 값 그대로. */
function scfiNote(s0) {
  const D = s0.dates, V = s0.values, n = V.length;
  const cur = V[n - 1];
  const wk = n >= 2 && V[n - 2] ? (cur / V[n - 2] - 1) * 100 : null;
  const l1 = '지금 상하이에서 출발하는 항로를 묶은 SCFI 종합지수는 <b>'
    + cur.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + 'pt</b>입니다.';
  const l2 = flowL2(V, wk, yoyPct(D, V));
  return '<aside class="fri-note" aria-label="지금 흐름">'
    + '<span class="fri-note__h">지금 흐름 · ' + escapeHtml(D[n - 1]) + '</span>'
    + '<p>' + l1 + '</p>' + (l2 ? '<p>' + l2 + '</p>' : '') + '</aside>';
}

/** 종합지수 Review(SCFI·KCCI) — 고른 기간(1년·3년·전체) 안에서 숫자로만 짚는다.
 *  ★ 모든 숫자는 수집한 종합지수에서 계산한다. 원인(전쟁·수요 등)은 데이터에
 *    없으니 쓰지 않는다 — 대신 '지수가 높으면 운송비가 비싸다'는 뜻만 풀어 준다.
 *  o = { idx: 'SCFI', from: '상하이', use: '중국에서 원자재·부품을 들여올 때' } */
const SCFI_REVIEW = { idx: 'SCFI', from: '상하이', use: '중국에서 원자재·부품을 들여올 때' };
const KCCI_REVIEW = { idx: 'KCCI', from: '부산', use: '부산에서 해외로 제품을 보낼 때' };
function idxReview(s0, span, o) {
  const c = friCut(s0, span), D = c.dates, V = c.values, n = V.length;
  if (n < 5) return '';
  const pt = (x) => '약 ' + Math.round(x).toLocaleString('ko-KR') + 'pt';
  const em = (t) => '<mark class="hl-em">' + t + '</mark>';
  let hi = 0, lo = 0, sum = 0;
  V.forEach((x, i) => { if (x > V[hi]) hi = i; if (x < V[lo]) lo = i; sum += x; });
  const avg = sum / n, cur = V[n - 1], first = V[0];
  const r = cur / first;
  const move = r >= 1.5 ? '약 ' + r.toFixed(1) + '배로 올랐습니다'
    : r <= 1 / 1.5 ? '약 ' + Math.round((1 - r) * 100) + '% 내렸습니다(' + (1 / r).toFixed(1) + '분의 1 수준)'
      : (r >= 1 ? '약 ' + Math.round((r - 1) * 100) + '% 올랐습니다' : '약 ' + Math.round((1 - r) * 100) + '% 내렸습니다');
  const name = { '1y': '최근 1년', '3y': '최근 3년', all: '전체 기간' }[span] || '이 기간';
  const pos = V[hi] === V[lo] ? 0.5 : (cur - V[lo]) / (V[hi] - V[lo]);
  const where = pos >= 0.8 ? '이 기간 ' + em('최고치에 가까운 높은 수준')
    : pos <= 0.2 ? '이 기간 ' + em('바닥에 가까운 낮은 수준') : '이 기간 최고·최저의 ' + em('중간쯤');
  const vsAvg = (cur / avg - 1) * 100;
  const k = Math.max(0, n - 5);                       // 4주 전 점
  const m4 = (cur / V[k] - 1) * 100;
  const m4t = Math.abs(m4) < 2 ? '거의 제자리(' + (m4 >= 0 ? '+' : '') + m4.toFixed(1) + '%)'
    : (m4 > 0 ? '+' + m4.toFixed(1) + '% 올라 오름세' : m4.toFixed(1) + '% 내려 내림세');
  const meaning = vsAvg >= 10
    ? '지금은 이 기간 평균보다 운송비가 ' + em('비싼 편') + '이라, ' + o.use + ' ' + em('물류비 부담이 커질 수 있는 구간') + '입니다.'
    : vsAvg <= -10
      ? '지금은 이 기간 평균보다 운송비가 ' + em('싼 편') + '이라, ' + o.use + ' ' + em('물류비 부담이 덜한 구간') + '입니다.'
      : '지금은 이 기간 ' + em('평균과 비슷한 수준') + '이라, 물류비가 크게 튀지 않은 구간입니다.';
  return '<div class="fri-review"><div class="fri-review__h">Review <span>' + name + ' · '
    + escapeHtml(D[0]) + ' ~ ' + escapeHtml(D[n - 1]) + '</span></div>'
    + '<p class="fri-review__lead">' + name + ' 사이 ' + o.idx + ' 종합지수는 ' + pt(first) + ' → ' + pt(cur) + ', '
    + em(move) + '</p><ul>'
    + '<li><b>가장 낮았던 때</b> ' + escapeHtml(D[lo]) + ' ' + pt(V[lo]) + ' → <b>가장 높았던 때</b> '
    + escapeHtml(D[hi]) + ' ' + pt(V[hi]) + '</li>'
    + '<li><b>지금 위치</b> ' + where + ' · 이 기간 평균(' + pt(avg) + ')보다 '
    + em(Math.abs(vsAvg).toFixed(0) + '% ' + (vsAvg >= 0 ? '높음' : '낮음')) + '</li>'
    + '<li><b>최근 4주</b> ' + escapeHtml(D[k]) + ' 대비 ' + m4t + '</li>'
    + '<li><b>쉽게 말하면</b> ' + o.idx + ' 가 높을수록 ' + o.from + '에서 컨테이너를 보내는 운송비가 비쌉니다. ' + meaning + '</li>'
    + '</ul></div>';
}

function friScfiBody() {
  const s0 = friSeries(_friPick)[0];
  if (!s0 || s0.values.length < 2) return '<div class="chart-empty">SCFI 데이터가 없습니다</div>';
  const lanes = scfiLanes();
  /* 그래프는 종합지수 하나 — 항로별 값은 아래 표·항로별 추이 카드가 보여 준다 */
  const picks = '<div class="fri-lines kc-picks"><button class="fri-line is-on" type="button" aria-pressed="true"'
    + ' style="--xt:var(--navy)"><i aria-hidden="true"></i>종합지수</button></div>';
  const spans = FRI_SPANS.map((p) => '<button class="icis-year kc-span' + (p.id === _friSpan ? ' is-active' : '')
    + '" type="button" data-frispan="' + p.id + '">' + p.label + '</button>').join('');
  const chart = idxLineChart(s0.dates, s0.values, {
    span: _friSpan, tone: 'var(--navy)', krw: false, unit: 'pt',
    fmt: (x) => x.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + 'pt',
    tick: (x) => Math.round(x).toLocaleString('ko-KR'),
    caption: 'SCFI 종합지수 <span>단위 포인트(pt) · 2014년부터 주 1회 · 세로축은 0 부터</span>',
    aria: 'SCFI 종합지수 추이',
  });
  const src = '<div class="fri-src"><b>출처</b> 종합지수 — 국가물류통합정보센터 · 항로별 — '
    + (_scfiData && _scfiData.url ? '<a href="' + escapeHtml(_scfiData.url) + '" target="_blank" rel="noopener noreferrer">RackingHub Ocean Freight Trends ↗</a>' : 'RackingHub')
    + (_scfiData && _scfiData.url2 ? ' · 유럽·미주 2023~2024년 — <a href="' + escapeHtml(_scfiData.url2)
      + '" target="_blank" rel="noopener noreferrer">한국해운협회 해상운임지수 ↗</a>' : '')
    + ' · 원 발표 기관 <a href="https://www.sse.net.cn/index/singleIndex?indexType=scfi" target="_blank" rel="noopener noreferrer">상하이항운교역연구소(SSE) ↗</a>'
    + ' · 데이터 기준 ' + escapeHtml(s0.dates[s0.dates.length - 1])
    + (_scfiData && _scfiData.updatedAt ? ' · 항로별 수집 ' + escapeHtml(_scfiData.updatedAt) : '') + '</div>';
  return picks + '<div class="icis-years kc-spans">' + spans + '</div>'
    /* 그래프 + 오른쪽 '지금 흐름'(마지막 점과 파란 실선으로 잇는다 — friLinkNote) */
    + '<div class="fri-slot fri-slot--comp fri-slot--kc">' + chart
    + '<div class="fri-side">' + scfiNote(s0) + idxReview(s0, _friSpan, SCFI_REVIEW) + '</div></div>'
    + (lanes.length
      ? krwNote('USD') + '<div class="kc-tblrow"><div class="kc-tbl">' + scfiTable(lanes) + '</div>'
        + '<div class="kc-side"><div class="kc-btns">'
        + sideBtn('data-scminis', _scfiMinisOpen, '상하이발 SCFI 항로별 추이') + '</div>'
        + (_scfiMinisOpen ? scfiMinis(lanes) : '') + '</div></div>'
      : '<div class="chart-empty">항로별 SCFI 를 불러오지 못했습니다</div>')
    + src;
}


/** 값이 없는 묶음(항로별 운임 표)용 출처 줄. */
function friSourceDrewry() {
  const u = (_friData && _friData.drewryUrl) || '#';
  return '<div class="fri-src">'
    + '<b>출처</b> Drewry — 원 발표 기관 Drewry Shipping Consultants'
    + ' · <a href="' + escapeHtml(u) + '" target="_blank" rel="noopener noreferrer">'
    + '원본 페이지 \u2197</a> · 갱신 주간(목요일)'
    + ((_friData && _friData.updatedAt)
      ? ' · 이 대시보드 수집 ' + escapeHtml(_friData.updatedAt) : '')
    + '</div>';
}

/** 데이터 읽기 — 다른 카드와 같은 방식(파일 하나만 읽는다). */
function loadFreightIndex() {
  const get = (u) => fetch(u + '?t=' + Date.now())
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
  return Promise.all([
    get(FRI_DATA_URL).then((d) => { _friData = d; })
      .catch((e) => { _friData = { status: 'error', reason: (e && e.message) || String(e) }; }),
    /* KCCI 는 따로 실패할 수 있다 — 운임 카드 전체가 죽지 않게 각자 잡는다 */
    get(KCCI_DATA_URL).then((d) => { _kcciData = d; })
      .catch((e) => { _kcciData = { status: 'error', reason: (e && e.message) || String(e) }; }),
    get(SCFI_DATA_URL).then((d) => { _scfiData = d; })
      .catch((e) => { _scfiData = { status: 'error', reason: (e && e.message) || String(e) }; }),
    get(KN_DATA_URL).then((d) => { _knData = d; })
      .catch((e) => { _knData = { status: 'error', reason: (e && e.message) || String(e) }; }),
  ]);
}

/** 최신값 점과 '지금 흐름' 상자를 가로 실선으로 잇는다.
 *  ★ 점 높이는 값마다 달라진다 — 그래서 상자를 점 높이로 내리고(화살촉이 점과
 *    같은 높이), 그 사이를 선으로 채운다. 화면 크기가 바뀌면 다시 잰다.
 *  ★ 좁은 화면에서는 상자가 그래프 아래로 내려가므로 선을 숨긴다. */
function friLinkNote(fig) {
  const slot = fig && fig.querySelector('.fri-slot--comp');
  const note = slot && slot.querySelector('.fri-note');
  const dot = slot && slot.querySelector('.fri-dot, .fri-cd--last');
  if (!note || !dot) return;
  let ln = slot.querySelector('.fri-link');
  if (!ln) {
    ln = document.createElement('span');
    ln.className = 'fri-link';
    ln.setAttribute('aria-hidden', 'true');
    slot.appendChild(ln);
  }
  note.style.marginTop = '';
  const host = note.parentElement.classList.contains('fri-side') ? note.parentElement : note;
  if (getComputedStyle(host).gridColumnStart !== '2') { ln.style.display = 'none'; return; }
  const sr = slot.getBoundingClientRect(), dr = dot.getBoundingClientRect();
  const cy = dr.top + dr.height / 2 - sr.top;
  note.style.marginTop = Math.max(0, cy - 29) + 'px';     // 화살촉 가운데가 위에서 29px
  const nr = note.getBoundingClientRect();
  const x0 = dr.right - sr.left + 1, x1 = nr.left - sr.left - 11;   // 화살촉 끝
  ln.style.display = x1 > x0 ? 'block' : 'none';
  ln.style.left = x0.toFixed(1) + 'px';
  ln.style.top = (cy - 1.5).toFixed(1) + 'px';
  ln.style.width = Math.max(0, x1 - x0).toFixed(1) + 'px';
}
let _friLinkResize = false;

function wireFri(root) {
  const fig = root.querySelector('.fri-figure');
  if (!fig) return;
  requestAnimationFrame(() => friLinkNote(fig));
  if (!_friLinkResize) {
    _friLinkResize = true;
    window.addEventListener('resize', () =>
      friLinkNote(document.querySelector('#materialRoot .fri-figure')));
  }
  fig.addEventListener('click', (e) => {
    const p = e.target.closest ? e.target.closest('[data-fri]') : null;
    if (p) {
      _friPick = p.getAttribute('data-fri');
      _friOff = {}; _friWay = ''; _friMini = ''; _friOne = ''; _friSub = '';
      renderMaterial();
      return;
    }
    const sb = e.target.closest ? e.target.closest('[data-frisub]') : null;
    if (sb) {
      _friSub = sb.getAttribute('data-frisub');
      _friMini = ''; _friOne = '';
      renderMaterial();
      return;
    }
    const wy = e.target.closest ? e.target.closest('[data-friway]') : null;
    if (wy) {
      _friWay = wy.getAttribute('data-friway');
      _friMini = ''; _friOne = ''; _friSub = '';
      renderMaterial();
      return;
    }
    const one = e.target.closest ? e.target.closest('[data-frione]') : null;
    if (one) {
      const k = one.getAttribute('data-frione');
      _friOne = (_friOne === k) ? '' : k;   // 같은 것을 다시 누르면 전체로
      renderMaterial();
      return;
    }
    const kc = e.target.closest ? e.target.closest('[data-kcmini], [data-kcspan], [data-kccodes], [data-kcminis], [data-scminis], [data-scmini], [data-knbars], [data-knlane], [data-sclane], [data-kcsel], [data-sczoom], [data-kczoom]') : null;
    if (kc) {
      if (kc.hasAttribute('data-kcsel')) {
        const k = kc.getAttribute('data-kcsel');
        _kcciSel = (!k || _kcciSel === k) ? '' : k;
        _kcciZoom = false;
        if (_kcciSel) _kcciMinisOpen = true;
      } else if (kc.hasAttribute('data-kczoom')) {
        _kcciZoom = kc.getAttribute('data-kczoom') === '1';
      } else if (kc.hasAttribute('data-sclane')) {
        const k = kc.getAttribute('data-sclane');
        _scfiLane = (!k || _scfiLane === k) ? '' : k;
        _scfiZoom = false;
        if (_scfiLane) _scfiMinisOpen = true;
      } else if (kc.hasAttribute('data-sczoom')) {
        _scfiZoom = kc.getAttribute('data-sczoom') === '1';
      } else if (kc.hasAttribute('data-knlane')) {
        const k = kc.getAttribute('data-knlane');
        _knLane = (!k || _knLane === k) ? '' : k;
      } else if (kc.hasAttribute('data-knbars')) {
        _knBarsOpen = !_knBarsOpen;
      } else if (kc.hasAttribute('data-kccodes')) {
        _kcciCodes = !_kcciCodes;
      } else if (kc.hasAttribute('data-kcminis')) {
        _kcciMinisOpen = !_kcciMinisOpen;
      } else if (kc.hasAttribute('data-scminis')) {
        _scfiMinisOpen = !_scfiMinisOpen;
      } else if (kc.hasAttribute('data-scmini')) {
        const k = kc.getAttribute('data-scmini');
        _scfiMini = (_scfiMini === k) ? '' : k;
      } else if (kc.hasAttribute('data-kcmini')) {
        const k = kc.getAttribute('data-kcmini');
        _kcciMini = (_kcciMini === k) ? '' : k;
      } else {
        _kcciSpan = kc.getAttribute('data-kcspan');
      }
      renderMaterial();
      return;
    }
    const mn = e.target.closest ? e.target.closest('[data-frimini]') : null;
    if (mn) {
      const k = mn.getAttribute('data-frimini');
      _friMini = (_friMini === k) ? '' : k;   // 같은 것을 다시 누르면 접는다
      renderMaterial();
      return;
    }
    const sp = e.target.closest ? e.target.closest('[data-frispan]') : null;
    if (sp) { _friSpan = sp.getAttribute('data-frispan'); renderMaterial(); return; }
    const tb = e.target.closest ? e.target.closest('[data-fritable]') : null;
    if (tb) { _friTable = !_friTable; renderMaterial(); return; }
    const ln = e.target.closest ? e.target.closest('[data-friline]') : null;
    if (ln) {
      const k = ln.getAttribute('data-friline');
      /* 선을 켜고 끈다(SCFI·CCFI). 마지막 한 줄은 지킨다 — 빈 그래프 방지. */
      const keys = friSeries(_friPick).map((x) => x.key);
      const onNow = keys.filter((x) => !_friOff[x]);
      if (!_friOff[k] && onNow.length <= 1) return;
      _friOff[k] = !_friOff[k];
      renderMaterial();
    }
  });
  /* 값 말풍선 — 특허 카드가 쓰는 것과 같은 부품(ptTip*) 을 그대로 쓴다 */
  wirePtTips(fig);
  /* 해상 정시성 막대 — 올리면(누르면) 달·값 */
  const knTip = (e) => {
    const r = e.target && e.target.closest ? e.target.closest('[data-knv]') : null;
    let tip = document.getElementById('knTip');
    if (!r) { if (tip) tip.hidden = true; return; }
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'knTip'; tip.className = 'kn-tip'; tip.setAttribute('role', 'tooltip');
      document.body.appendChild(tip);
    }
    tip.textContent = r.getAttribute('data-knv');
    tip.hidden = false;
    const b = r.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(window.innerWidth - tip.offsetWidth - 8,
      b.left + b.width / 2 - tip.offsetWidth / 2)) + 'px';
    tip.style.top = (window.scrollY + b.top - tip.offsetHeight - 6) + 'px';
  };
  fig.addEventListener('mouseover', knTip);
  fig.addEventListener('keydown', (e) => {
    const tr = (e.key === 'Enter' || e.key === ' ') && e.target.closest
      ? e.target.closest('tr[data-knlane], tr[data-sclane], tr[data-kcsel]') : null;
    if (tr) { e.preventDefault(); tr.click(); }
  });
  fig.addEventListener('click', knTip);
  fig.addEventListener('mouseleave', () => { const t = document.getElementById('knTip'); if (t) t.hidden = true; });
}

/* ══ 글로벌 컨테이너 운임지수 — Xeneta Shipping Index by Compass (XSI-C) ══
   항로 8개를 탭으로 고르고, 그 항로의 공표 통계 9개 + 전 구간 라인차트를 보여준다.
   수집: xsi_freight.py → public/data/xsi-freight-index.json (하루 1회)

   ★★ 기간 버튼(1Y/3Y/5Y/전체)은 '차트만' 자른다. 통계는 다시 계산하지 않는다.
     원본 사이트(compassft.js)도 같은 방식이라 그대로 맞췄고, 화면에도 '전체 기간
     기준 공표값'이라고 적는다 — 기간을 바꿨는데 통계가 그대로인 이유를 감추지 않는다.
   ★ 그래프 데이터를 못 받은 항로는 통계 카드만 나온다(위젯이 죽지 않는다). */
const XSI_DATA_URL = 'public/data/xsi-freight-index.json';
let _xsiData = null;
let _xsiRoute = null;      // 고른 항로 key
let _xsiRange = null;      // 차트 기간: null(미선택) | '1' | '3' | '5' | 'all'
                           // ★ null 이면 차트를 내지 않는다 — KOIMA 부문→기간과 같은 2단
let _xsiChart = null;      // 툴팁이 쓸 좌표·값

const XSI_RANGES = [
  { key: '1', label: '1년' }, { key: '3', label: '3년' },
  { key: '5', label: '5년' }, { key: 'all', label: '전체' },
];

/** 헤더 배너 — 진한 남색. 아래 카드들과 구분되는 '대시보드 머리' 역할. */
function xsiHero() {
  const sub = (_xsiiData && _xsiiData.hero && _xsiiData.hero.subtitle) || '';
  // '업데이트 기준'은 수집 시각이 아니라 지수의 최신 데이터 날짜를 쓴다.
  const day = (_xsiData && _xsiData.routes || []).reduce((a, r) => {
    const d = r.stats && r.stats.date;
    return (d && (!a || d > a)) ? d : a;
  }, null);
  return vizHero('ship', '글로벌 컨테이너 운임지수', sub, day,
    '(Xeneta Shipping Index by Compass)', null, null, '해상운송 비용');
}

/* ── 위젯 제목 배너 (진한 남색) ────────────────────────────────────────────
   운임지수·ICIS·해상 정시성이 같은 컴포넌트를 쓴다. 아이콘 path 만 다르다.
   dateLabel 은 각 위젯의 '실제 최신 데이터 날짜'를 넣는다(수집 시각이 아니다). */
const VIZ_HERO_ICONS = {
  /* 문서 — 특허 공보. 모서리를 접은 종이에 글줄 세 개. */
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/>'
    + '<path d="M14 3v5h5"/><path d="M8.5 13h7M8.5 16.5h7M8.5 9.5h2"/>',
  ship: '<path d="M3 17c1.2 1 2.3 1.4 3.5 1.4S9 18 10.2 17c1.2 1 2.3 1.4 3.5 1.4S16.3 18 17.5 17c1.2 1 2.3 1.4 3.5 1.4"/>'
    + '<path d="M4.5 14 6 9.2l6-1.9 6 1.9L19.5 14"/><path d="M12 7.3V4.6M9.6 4.6h4.8"/>',
  // 화학 원료 — 삼각 플라스크
  flask: '<path d="M9.5 3h5"/><path d="M10.5 3v5.2L5.2 17.4A2 2 0 0 0 6.9 20.5h10.2a2 2 0 0 0 1.7-3.1L13.5 8.2V3"/>'
    + '<path d="M7.6 14.5h8.8"/>',
  // 항해 — 나침반
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.2 8.8-1.9 4.5-4.5 1.9 1.9-4.5z"/>',
  // 석유제품 — 주유기
  fuel: '<path d="M4.5 20.5V5.4A1.9 1.9 0 0 1 6.4 3.5h4.7a1.9 1.9 0 0 1 1.9 1.9v15.1"/>'
    + '<path d="M3 20.5h11.5"/><path d="M6.6 7.2h4.3v3.4H6.6z"/>'
    + '<path d="M12.9 8.6h3.4a1.8 1.8 0 0 1 1.8 1.8v5.1a1.6 1.6 0 0 0 3.2 0V9.1l-2.1-2.6"/>',
  // 원료통 — 드럼통(원자재 실물)
  drum: '<path d="M5 6.2c0-1.2 3.1-2.2 7-2.2s7 1 7 2.2v11.6c0 1.2-3.1 2.2-7 2.2s-7-1-7-2.2Z"/>'
    + '<path d="M5 6.2c0 1.2 3.1 2.2 7 2.2s7-1 7-2.2"/>'
    + '<path d="M5 10.4c0 1.2 3.1 2.2 7 2.2s7-1 7-2.2"/>'
    + '<path d="M5 14.6c0 1.2 3.1 2.2 7 2.2s7-1 7-2.2"/>',
  // 원자재·광물 — 광석 더미(야적장) + 곡괭이
  mine: '<path d="M2.5 20.5h19"/><path d="m5.5 20.5 4.2-6.6 4.2 6.6"/>'
    + '<path d="m12.6 20.5 3.3-5 3.3 5"/><path d="M8.2 15.4h3"/>'
    + '<path d="M14.4 8.6 19 4"/><path d="M12.6 3.5c1.9-.6 3.9-.1 5.3 1.3s1.9 3.4 1.3 5.3"/>',
  // 국내 구분 — 지도 핀
  pin: '<path d="M12 21.5s7-5.6 7-11.1A7 7 0 0 0 5 10.4c0 5.5 7 11.1 7 11.1Z"/>'
    + '<circle cx="12" cy="10.2" r="2.6"/>',
  // 국외 구분 — 지구(경위선)
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3.2 9.5h17.6M3.2 14.5h17.6"/>'
    + '<path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18Z"/>',
  // 원유 — 유정 탑(데릭) + 기름방울
  oil: '<path d="M4 20h16"/><path d="m7 20 3.2-11M13.4 20 10.2 9"/><path d="M7.6 14.2h5.2"/>'
    + '<path d="M10.2 9V4.8h5.6"/><path d="M18 12.4c1 1.2 1.6 2.1 1.6 2.9a1.6 1.6 0 1 1-3.2 0c0-.8.6-1.7 1.6-2.9Z"/>',
};

/** 배너 한 줄 설명 — em 으로 준 구절만 <strong> 으로 감싼다.
 *  ★ 문구는 한 글자도 바꾸지 않는다. escape 한 뒤 같은 방식으로 escape 한
 *    구절을 찾아 태그만 씌운다(원문에 <>& 가 있어도 어긋나지 않게).
 *  ★ 구절을 못 찾으면 그냥 평범한 한 줄로 돌려준다 — 문구가 바뀌어도
 *    화면이 깨지지 않는다(강조만 사라진다). */
function vizHeroSub(sub, em) {
  const esc = escapeHtml(sub);
  if (!em) return esc;
  const key = escapeHtml(em);
  const i = esc.indexOf(key);
  if (i < 0) return esc;
  return esc.slice(0, i) + '<strong class="viz-hero__em">' + key + '</strong>'
    + esc.slice(i + key.length);
}

function vizHero(icon, title, sub, dateLabel, note, badgePrefix, cls, em) {
  const d = VIZ_HERO_ICONS[icon] || VIZ_HERO_ICONS.ship;
  /* ★ cls 로 변형을 받는다 — 기본 .viz-hero 는 .viz-figure 의 padding(11px)을
     음수 마진으로 상쇄하는 전제라, padding 이 없는 자리(예: 경쟁사 섹션)에
     그대로 쓰면 좌우가 밖으로 삐져나온다. 그런 자리는 --plain 을 준다. */
  return `<div class="viz-hero${cls ? ' ' + cls : ''}">
    <span class="viz-hero__ico" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor"
           stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>
    </span>
    <div class="viz-hero__body">
      <div class="viz-hero__title">${escapeHtml(title)}${note
        ? ` <i>${escapeHtml(note)}</i>` : ''}</div>
      ${sub ? `<p class="viz-hero__sub${em && sub.indexOf(em) >= 0
        ? ' viz-hero__sub--dim' : ''}">${vizHeroSub(sub, em)}</p>` : ''}
    </div>
    ${dateLabel ? `<span class="viz-hero__badge">${escapeHtml(
      /* ★ '' 를 넘기면 접두어 없이 배지 본문만 쓴다. 예전엔 `||` 라서 빈 문자열이
         기본값('업데이트 기준')으로 되살아났다 — 날짜가 아닌 요약 배지에는 맞지 않는다. */
      badgePrefix == null ? '업데이트 기준 ' + dateLabel : (badgePrefix ? badgePrefix + ' ' + dateLabel : dateLabel)
    )}</span>` : ''}
  </div>`;
}

/** 통화 축 캡션 — 단위 + 적용 환율. 차트 위에 둔다(축 눈금과 자리를 다투지 않게). */
function vizUnitCap(unit, cur) {
  // cur === false → 통화가 없는 지표(지수 등). 원화 환산 문구를 붙이지 않는다.
  if (cur === false) return '<div class="viz-unit">단위: ' + escapeHtml(unit) + '</div>';
  const r = krwRate(cur || 'USD');
  const d = krwAsOf(cur || 'USD');
  return '<div class="viz-unit">단위: ' + escapeHtml(unit)
    + (r != null ? ' <span class="viz-unit__fx">· 원화 환산 적용 환율 1 '
      + escapeHtml(String(cur || 'USD').toUpperCase()) + ' = '
      + Math.round(r).toLocaleString('ko-KR') + '원'
      + (d ? ' (' + escapeHtml(d) + ' 기준)' : '') + '</span>' : '')
    + '</div>';
}

/** 지수 단위 — 수집 데이터의 Currency 를 그대로 쓴다(코드에 적지 않는다). */
function xsiUnit() {
  const cur = _xsiData && _xsiData.currency;
  return cur ? cur + ' / 40ft 컨테이너' : '지수';
}

/** 최근값이 무엇인지 — Compass 정의 문장을 우리말로 옮긴 것. */
function xsiValueTip() {
  const cur = (_xsiData && _xsiData.currency) || 'USD';
  /* ★ 원문 정의를 그대로 옮기면 '40피트 FAK 스팟' 처럼 아는 사람만 아는 말이
     된다. 무엇을 세는 값인지부터 풀어 쓴다. */
  return '이 항로에서 큰 컨테이너 한 개를 보내는 값입니다. '
    + '컨테이너는 길이 12m 짜리 40피트형(가정집 이삿짐 한두 채 분량)이고, '
    + '미리 장기 계약을 맺지 않고 그때그때 자리를 사서 싣는 단기 운임입니다. '
    + '무엇을 담았든 같은 값을 매깁니다(FAK). 단위는 ' + cur
    + ' 이며, Compass 가 영업일마다 계산해 유럽 중부시간 18시에 발표합니다.';
}


/** 통계 카드에 쓸 항목 — 라벨·설명은 원본 표기를 따른다. */
/* ── 통계 카드 7개 ────────────────────────────────────────────────────────
   ★ 값은 우리가 계산하지 않는다 — xsi_freight.py 가 Compass 공표표를 그대로
     긁어온 r.stats 를 쓴다(데이터의 statsNote 참고). 여기서 더하는 것은
     '어떻게 보여 줄지'(색 · 배지 문구 · 미니차트 구간)뿐이다.

   badge — 정의와 맞는 말만 쓴다. 두 개는 흔히 틀리게 적힌다.
     · annReturn 은 '전년 대비'가 아니다. 8개 항로 모두
       (1+산출이래누적)^(1/경과연수)-1 과 소수 둘째 자리까지 일치한다 →'연환산'.
     · inception 의 '기준일'은 최종 관측일로도 읽혀 모호하다 → '산출 개시일 대비'.
     · annVol 은 방향이 없으므로 평가하는 말('안정적' 등)을 붙이지 않는다.

   span — 미니차트가 그릴 구간. 카드가 말하는 기간과 같은 구간을 쓴다.
   tone — 장식(아이콘 배경 · 카드 바탕 · 미니차트)에만 쓰는 포인트 색.
     숫자 색(▲빨강/▼파랑)과는 별개다 — 섞이면 뜻이 반대로 읽힌다. */
const XSI_STATS = [
  { key: 'annReturn', label: '연간 수익률', tip: 'Annualised Return', icon: '📈',
    tone: 'red', badge: '산출 이래 연환산', span: 'y1',
    // ★ 산술로 확인했다 — 8개 항로 모두 '산출 이래 누적 수익률의 연환산'과 일치한다.
    def: '산출을 시작한 날 이후의 누적 등락률을 1년 단위로 환산한 값입니다.' },
  // 변동성은 '얼마나 흔들렸나'를 재는 크기 지표라 부호가 없다.
  // 수익률과 같은 ▲빨강/▼파랑을 붙이면 '올랐다'는 뜻으로 잘못 읽힌다.
  { key: 'annVol', icon: '〰️', label: '연간 변동성', tip: 'Annualised Volatility', plain: true,
    tone: 'indigo', badge: '연환산 기준', span: 'y1',
    // ★ 창(1년·3년·전체)을 바꿔 맞춰 봤으나 8개 항로에서 일관되게 재현되지 않았다.
    //   그래서 '무엇을 재는 값인지'만 적고 산출식은 단정하지 않는다.
    def: '운임이 얼마나 크게 출렁였는지를 1년 단위로 환산한 값입니다. 숫자가 클수록 '
      + '등락이 심했다는 뜻이며, 오르거나 내린 방향과는 관계가 없습니다. '
      + '산출 구간과 방식은 Compass 공표 기준을 그대로 따릅니다.' },
  { key: 'd1', icon: '🕐', label: '1일 수익률', tip: '1 Day Return',
    tone: 'green', badge: '전일 대비', span: 'd30',
    def: '직전 영업일 대비 등락률입니다.' },
  { key: 'mtd', icon: '📅', label: '월초 이후 수익률', tip: 'MTD Return',
    tone: 'amber', badge: '월초 대비', span: 'mtd',
    def: '이번 달 첫 영업일 대비 등락률입니다.' },
  { key: 'qtd', icon: '🗓️', label: '분기초 이후 수익률', tip: 'QTD Return',
    tone: 'violet', badge: '분기초 대비', span: 'qtd',
    def: '이번 분기 첫 영업일 대비 등락률입니다.' },
  { key: 'ytd', icon: '📊', label: '연초 이후 수익률', tip: 'YTD Return',
    tone: 'teal', badge: '연초 대비', span: 'ytd',
    def: '올해 첫 영업일 대비 등락률입니다.' },
  { key: 'inception', icon: '🏁', label: '산출 이래 수익률', tip: 'Since Inception',
    tone: 'blue', badge: '산출 개시일 대비', span: 'all',
    def: '산출을 시작한 날 이후의 누적 등락률입니다(연 단위로 환산하지 않은 값).' },
];

/* 카드 포인트 색 — 장식 전용. 값의 방향과는 아무 상관이 없다. */
const XSI_TONES = {
  red: '#E11D48', indigo: '#4F46E5', green: '#12B981', amber: '#F59E0B',
  violet: '#8B5CF6', teal: '#0891B2', blue: '#3B82F6',
};

/** 카드가 말하는 기간만큼 시계열을 자른다.
 *  ★ 전부 이미 불러온 r.series 에서 떼어 낸다 — 값을 만들지 않는다.
 *    해당 구간이 2점 미만이면 null 을 돌려 미니차트를 아예 접는다. */
function xsiSpan(series, span) {
  if (!series || !Array.isArray(series.dates) || series.dates.length < 2) return null;
  const D = series.dates, V = series.values;
  const last = D[D.length - 1];
  let from = 0;
  if (span === 'd30') {
    from = Math.max(0, D.length - 30);
  } else if (span === 'all') {
    from = 0;
  } else {
    /* 월초·분기초·연초·최근 12개월 — 날짜 문자열 비교로 자른다(YYYY-MM-DD) */
    const y = last.slice(0, 4), m = Number(last.slice(5, 7));
    const cut = span === 'mtd' ? y + '-' + String(m).padStart(2, '0') + '-01'
      : span === 'qtd' ? y + '-' + String(Math.floor((m - 1) / 3) * 3 + 1).padStart(2, '0') + '-01'
        : span === 'ytd' ? y + '-01-01'
          : String(Number(y) - 1) + last.slice(4);     // y1 = 최근 12개월
    while (from < D.length && D[from] < cut) from += 1;
  }
  if (D.length - from < 2) return null;
  return { dates: D.slice(from), values: V.slice(from) };
}

/** 스파크라인 — 직접 그린 SVG. 라이브러리를 쓰지 않는다.
 *  ★ Y축은 그 카드 안에서만 맞춘다(구간 최저~최고). 그래서 내린 항로는
 *    실제로 내려간 모양이 나온다 — 늘 우상향으로 보이지 않는다. */
function xsiSpark(series, span, tone, maxPts) {
  const sl = xsiSpan(series, span);
  if (!sl) return '';
  const V = sl.values, D = sl.dates;
  /* 점이 너무 많으면(전 구간은 3천 개) 고르게 솎는다 — 모양은 그대로다 */
  const cap = maxPts || 72;
  const idx = [];
  if (V.length <= cap) { for (let i = 0; i < V.length; i++) idx.push(i); } else {
    for (let i = 0; i < cap; i++) idx.push(Math.round((i * (V.length - 1)) / (cap - 1)));
  }
  const pts = idx.map((i) => ({ x: i, v: V[i] })).filter((p) => p.v != null && isFinite(p.v));
  if (pts.length < 2) return '';
  const W = 64, H = 26, PAD = 3;
  let lo = Infinity, hi = -Infinity;
  pts.forEach((p) => { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; });
  const sp = (hi - lo) || 1;
  const X = (i) => PAD + (i / (pts.length - 1)) * (W - PAD * 2);
  const Y = (v) => H - PAD - ((v - lo) / sp) * (H - PAD * 2);
  const d = pts.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join(' ');
  const area = d + ' L' + X(pts.length - 1).toFixed(1) + ' ' + H + ' L' + X(0).toFixed(1) + ' ' + H + ' Z';
  const lx = X(pts.length - 1).toFixed(1), ly = Y(pts[pts.length - 1].v).toFixed(1);
  const n = (v) => Math.round(v).toLocaleString('en-US');
  /* 스파크라인마다 호버를 배선하면 7카드 × 8항로라 비용이 크다.
     브라우저 기본 말풍선(<title>)으로 구간과 값 범위만 알린다. */
  const title = D[0] + ' ~ ' + D[D.length - 1] + ' · ' + n(lo) + '~' + n(hi);
  return '<svg class="xsi-sp" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"'
    + ' aria-hidden="true" focusable="false" style="--xt:' + tone + '">'
    + '<title>' + escapeHtml(title) + '</title>'
    + '<path class="xsi-sp__a" d="' + area + '"/>'
    + '<path class="xsi-sp__l" d="' + d + '"/>'
    + '<circle class="xsi-sp__d" cx="' + lx + '" cy="' + ly + '" r="2"/>'
    + '</svg>';
}

/** 최근값 카드 배경에 까는 전 구간 면적 차트 + 마지막 점 */
function xsiLeadChart(series) {
  const sl = xsiSpan(series, 'all');
  if (!sl) return '';
  const V = sl.values;
  const cap = 120, idx = [];
  if (V.length <= cap) { for (let i = 0; i < V.length; i++) idx.push(i); } else {
    for (let i = 0; i < cap; i++) idx.push(Math.round((i * (V.length - 1)) / (cap - 1)));
  }
  const pts = idx.map((i) => V[i]).filter((v) => v != null && isFinite(v));
  if (pts.length < 2) return '';
  const W = 300, H = 110;
  let lo = Infinity, hi = -Infinity;
  pts.forEach((v) => { if (v < lo) lo = v; if (v > hi) hi = v; });
  const sp = (hi - lo) || 1;
  const X = (i) => (i / (pts.length - 1)) * W;
  const Y = (v) => H - 6 - ((v - lo) / sp) * (H - 18);
  const d = pts.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
  return '<svg class="xsi-lead__bg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"'
    + ' aria-hidden="true" focusable="false">'
    + '<path class="xsi-lead__bgA" d="' + d + ' L' + W + ' ' + H + ' L0 ' + H + ' Z"/>'
    + '<path class="xsi-lead__bgL" d="' + d + '"/>'
    + '<circle class="xsi-lead__bgD" cx="' + X(pts.length - 1).toFixed(1) + '"'
    + ' cy="' + Y(pts[pts.length - 1]).toFixed(1) + '" r="3.5"/>'
    + '</svg>';
}

/** 장식용 컨테이너선 — 인라인 SVG 로 직접 그린다(외부 이미지를 쓰지 않는다). */
function xsiShipSvg() {
  return '<svg class="xsi-lead__ship" viewBox="0 0 120 56" aria-hidden="true" focusable="false">'
    + '<g fill="currentColor">'
    /* 컨테이너 더미 */
    + '<rect x="30" y="20" width="13" height="8" rx="1"/>'
    + '<rect x="45" y="20" width="13" height="8" rx="1" opacity=".75"/>'
    + '<rect x="60" y="20" width="13" height="8" rx="1"/>'
    + '<rect x="37" y="11" width="13" height="8" rx="1" opacity=".75"/>'
    + '<rect x="52" y="11" width="13" height="8" rx="1"/>'
    + '<rect x="45" y="2" width="13" height="8" rx="1" opacity=".6"/>'
    /* 선교 */
    + '<rect x="78" y="14" width="11" height="14" rx="1.5"/>'
    /* 선체 */
    + '<path d="M18 29h78l-7 13H25z"/>'
    /* 물결 */
    + '<path d="M4 47c6 0 6 4 12 4s6-4 12-4 6 4 12 4 6-4 12-4 6 4 12 4 6-4 12-4 6 4 12 4 6-4 12-4"'
    + ' fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity=".55"/>'
    + '</g></svg>';
}

/** 데이터 로드. 실패해도 다른 카드에 영향을 주지 않는다. */
async function fetchXsi() {
  try {
    const res = await fetch(XSI_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + XSI_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || !Array.isArray(d.routes) || !d.routes.length) throw new Error('형식이 올바르지 않습니다');
    _xsiData = d;
    // ★ 항로를 대신 골라 주지 않는다. 사용자가 직접 눌러야 수치가 나온다.
    //   (예전에는 여기서 d.routes[0] 을 집어넣어 화면이 열리자마자 값이 떠 있었다)
    //   다만 이전에 고른 항로가 이번 데이터에 없으면 선택을 비운다.
    if (_xsiRoute && !d.routes.some((r) => r.key === _xsiRoute)) _xsiRoute = null;
  } catch (e) {
    _xsiData = { status: 'error', routes: [], reason: (e && e.message) || String(e) };
    console.warn('[xsi] 로드 실패:', e);
  }
  renderMaterial();
}

/** 지금 고른 항로 객체. 없으면 null */
function xsiRoute() {
  if (!_xsiRoute) return null;      // 안 골랐으면 안 고른 것이다(첫 항로로 넘어가지 않는다)
  const rs = (_xsiData && _xsiData.routes) || [];
  return rs.find((r) => r.key === _xsiRoute) || null;
}

/** 기간에 맞춰 시계열을 자른다. 원본 사이트와 같은 규칙(오늘로부터 N년). */
function xsiSlice(series, range) {
  if (!series || !series.dates || !series.dates.length) return null;
  if (range === 'all') return series;
  const yrs = Number(range);
  if (!isFinite(yrs) || yrs <= 0) return series;
  const last = series.dates[series.dates.length - 1];
  const cut = String(Number(last.slice(0, 4)) - yrs) + last.slice(4);
  let i = 0;
  while (i < series.dates.length && series.dates[i] < cut) i += 1;
  if (i >= series.dates.length - 1) return series;   // 너무 짧으면 전 구간을 그대로
  return { dates: series.dates.slice(i), values: series.values.slice(i) };
}

/** 보이는 구간이 몇 개월인가 — 첫 날짜와 끝 날짜의 달 수 차이(+1). 표기용. */
function xsiSpanMonths(slice) {
  if (!slice || !slice.dates || !slice.dates.length) return 0;
  const a = slice.dates[0], b = slice.dates[slice.dates.length - 1];
  const n = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12
    + (Number(b.slice(5, 7)) - Number(a.slice(5, 7))) + 1;
  return Math.max(1, n);
}

/** 고른 기간보다 자료가 짧은가 — 그러면 xsiSlice 가 전 구간을 그대로 돌려준다. */
function xsiShort(series, range) {
  if (!series || !series.dates || !series.dates.length || !range || range === 'all') return false;
  const yrs = Number(range);
  if (!isFinite(yrs) || yrs <= 0) return false;
  const a = series.dates[0], b = series.dates[series.dates.length - 1];
  const months = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12
    + (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
  return months < yrs * 12;
}

/** 수익률 표기 — 오르면 빨강 ▲ / 내리면 파랑 ▼ (다른 카드와 같은 규칙) */
function xsiPct(v, plain) {
  if (v == null || !isFinite(v)) return '<span class="ms-badge__val na">—</span>';
  if (plain) return '<span class="ms-badge__val flat">' + v.toFixed(2) + '%</span>';
  const cls = v > 0.005 ? 'up' : (v < -0.005 ? 'down' : 'flat');
  const icon = v > 0.005 ? '▲ +' : (v < -0.005 ? '▼ ' : '');
  return '<span class="ms-badge__val ' + cls + '">' + icon + v.toFixed(2) + '%</span>';
}

/* ── SCFI 바로가기 ───────────────────────────────────────────────────────
   항로 버튼 줄 끝에 붙는 아홉 번째 칸이지만 '항로'가 아니라 바깥으로 나가는
   링크다. 그래서 <button data-route> 가 아니라 <a> 로 두고, 점선 테두리와 ↗ 로
   생김새를 나눈다(선택 상태가 되지 않는다 — wireXsi 의 클릭 처리는
   [data-route] 만 보므로 이 칸은 그냥 링크로 열린다).

   ★★ 값·지수 수준·증감·그래프·표를 절대 싣지 않는다. iframe 으로 끼워 넣지도
     않는다. 상하이항운교역연구소의 지수 저작권 성명이 '서면 授权 없는 직접·간접
     발행, 복제·발췌·전재'를 금지하는데, 이 대시보드는 공개 배포되기 때문이다.
     이 칸이 하는 일은 공식 페이지로 보내 주는 것뿐이다.
   ★ 적는 사실은 조사에서 확인한 것만 — 기관명, 발표 요일·시각, 그리고 실제로
     접속을 확인한 주소. */
const SCFI_URL = 'https://www.sse.net.cn/index/singleIndex?indexType=scfi';
const SCFI_TIP = '상하이항운교역연구소 발표 · 매주 금요일 15:00(베이징) · 공식 페이지로 이동';

function xsiScfiLink() {
  return '<a class="icis-year xsi-route xsi-route--ext" href="' + SCFI_URL + '"'
    + ' target="_blank" rel="noopener noreferrer" title="' + escapeHtml(SCFI_TIP) + '">'
    + 'SCFI <span aria-hidden="true">\u2197</span></a>';
}

/** 지수값 라인차트. 다른 차트와 같은 VIZ_* 규격을 쓴다. */
function buildXsiChart(slice, color, fc) {
  const n = slice ? slice.dates.length : 0;
  if (!n) { _xsiChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  const vals = slice.values;
  /* ★ 전망을 오른쪽에 이어 그리려고 축을 XSI_FC_DAYS 만큼 늘린다.
     fc 가 없으면(항로 자료 부족) 예전과 똑같이 그려진다 — nx === n. */
  const ext = fc ? XSI_FC_DAYS : 0;
  const nx = n + ext;
  let ymin = Math.min(...vals), ymax = Math.max(...vals);
  if (fc) {                                  // 전망 띠가 잘리지 않게 축을 넓힌다
    ymin = Math.min(ymin, fc.dn);
    ymax = Math.max(ymax, fc.up);
  }
  const yp = (ymax - ymin) * 0.1 || 10; ymin = Math.max(0, ymin - yp); ymax += yp;

  const W = VIZ_W, H = VIZ_H, padL = 46, padR = 16, padT = VIZ_PAD_T, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (nx === 1 ? padL + plotW / 2 : padL + (i / (nx - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  /* 가로 보조선만 아주 옅게 — 선이 주인공이라 격자가 눈에 걸리지 않게 한다
     (세로 격자는 원래 없다). */
  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1" opacity=".55"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${Math.round(val).toLocaleString('en-US')}</text>${vizKrwTick(padL - 6, y, val, krwRate('USD'))}`;
  }).join('');

  /* ★ 전망 점선이 '언제까지'인지 축에서 바로 읽히게 끝점에도 연·월을 적는다.
     예전에 이 눈금을 뺐던 이유는 전체 보기에서 3개월이 축의 2%(약 14단위)뿐이라
     마지막 실측 눈금과 글자가 겹쳐 둘 다 못 읽었기 때문이다. 이제는 눈금을 빼는
     대신, 전망 눈금 자리와 겹치는 실측 눈금만 건너뛴다 — 1년·3년 보기처럼 자리가
     넉넉하면 둘 다 그대로 남는다. 전망 눈금은 점선과 같은 청록이라 실측 날짜와
     구분된다. */
  const fcX = fc ? X(nx - 1) : null;
  const XT_W = 52;                         // 'YYYY-MM' 한 칸이 차지하는 폭(폰트 8.5)
  const xticks = vizTickIdx(n, plotW, VIZ_TICK_GAP)
    .filter((i) => fcX == null || X(i) < fcX - XT_W)
    .map((i) => {
      const d = slice.dates[i];
      const a = i === 0 ? 'start' : ((!fc && i === n - 1) ? 'end' : 'middle');
      return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(d.slice(0, 7))}</text>`;
    }).join('')
    + (fc ? `<text x="${fcX.toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" font-weight="700" fill="var(--cyan)">${escapeHtml(xsiFcTargetYm(slice.dates[n - 1]))}</text>` : '');


  /* 점이 2천 개를 넘을 수 있어 선만 긋는다(점을 찍으면 뭉개진다 — 값은 툴팁으로).
     ★ 곡선 보간(스무딩)은 쓰지 않는다 — 일간 2~3천 점에 곡선을 먹이면 실제
       고점·저점이 깎여 '그날 얼마였나'가 그림과 달라진다. 선을 굵게 하고
       이음새를 둥글게 하는 것으로만 매끄럽게 보이게 한다. */
  let path = '';
  vals.forEach((v, i) => { path += `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `; });
  const area = `${path}L${X(n - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L${X(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  /* 면적은 단색 반투명 대신 세로 그라데이션 — 아래로 갈수록 사라져 선이 떠 보인다.
     id 가 한 화면에 겹치지 않게 항로 색에서 만든다(차트는 한 번에 하나뿐이지만
     다시 그릴 때 옛 defs 가 남는 일을 막는다). */
  const gid = 'xsiFill' + String(color).replace(/[^A-Za-z0-9]/g, '');
  const defs = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${color}" stop-opacity=".26"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </linearGradient></defs>`;

  /* ── 기간 안의 최고·최저 ── 값·날짜 라벨을 함께 적는다(다른 카드와 같은 .ii-mm) */
  let hi = 0, lo = 0;
  vals.forEach((v, i) => { if (v > vals[hi]) hi = i; if (v < vals[lo]) lo = i; });
  let peaks = '';
  if (hi !== lo) {
    [[hi, '최고', -1], [lo, '최저', 1]].forEach(([i, word, dir]) => {
      const v = vals[i], x = X(i), y = Y(v);
      let ly = y + dir * 9;
      if (ly < padT + 8) ly = y + 11;
      if (ly > padT + plotH - 2) ly = y - 7;
      const anchor = (x < padL + 60) ? 'start' : ((x > padL + plotW - 60) ? 'end' : 'middle');
      peaks += `<g class="ii-mm" tabindex="0">`
        + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="none" stroke="${color}" stroke-width="1.6"/>`
        + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.4" fill="${color}"/>`
        + `<text class="ii-mm__l is-on" x="${x.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}"`
        + ` font-size="${VIZ_FS_LABEL}" font-weight="800" fill="${color}" paint-order="stroke"`
        + ` stroke="var(--surface-1)" stroke-width="2.8">`
        + escapeHtml(word + ' ' + Math.round(v).toLocaleString('en-US') + ' · ' + slice.dates[i])
        + `</text></g>`;
    });
  }

  /* ★ 변곡점(±10% 이상 움직인 날) 점 표시는 뺐다 — 전체 보기에서 항로에 따라
     100개 가까이 찍혀 선 자체를 가렸다. 그날의 변동률은 툴팁에 그대로 나온다. */

  /* ── 최신 운임 배지 ── 오른쪽 끝(실측 마지막 점) */
  const lastV = vals[n - 1], lx = X(n - 1), ly2 = Y(lastV);
  const badgeTxt = Math.round(lastV).toLocaleString('en-US');
  const bw = Math.max(36, badgeTxt.length * 5.2 + 12);
  const bx = Math.min(padL + plotW - bw, Math.max(padL, lx - bw / 2));
  const by = Math.max(padT + 1, Math.min(padT + plotH - 24, ly2 - 25));
  const badge = `<g class="xsi-now" aria-hidden="true">`
    + `<circle cx="${lx.toFixed(1)}" cy="${ly2.toFixed(1)}" r="3.2" fill="${color}" stroke="var(--surface-1)" stroke-width="1.4"/>`
    + `<rect x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bw.toFixed(1)}" height="22" rx="6" fill="${color}"/>`
    + `<text x="${(bx + bw / 2).toFixed(1)}" y="${(by + 9.5).toFixed(1)}" text-anchor="middle"`
    + ` font-size="9" font-weight="900" fill="#fff">${escapeHtml(badgeTxt)}</text>`
    + `<text x="${(bx + bw / 2).toFixed(1)}" y="${(by + 18).toFixed(1)}" text-anchor="middle"`
    + ` font-size="6.5" font-weight="700" fill="#fff" opacity=".85">${escapeHtml(slice.dates[n - 1])}</text>`
    + `</g>`;

  /* ── 추세 연장 ── 마지막 실측점에서 중앙값까지 점선, 상·하단 사이는 옅은 띠.
     색은 청록으로 고정한다 — 실측선(항로 색)과 섞이지 않게(해상 정시성과 같은 규칙). */
  let fcShapes = '';
  if (fc) {
    const x0 = X(n - 1), x1 = X(nx - 1), y0 = Y(fc.base);
    const c = 'var(--cyan)';
    /* ★ 계산(xsiForecast)은 그대로다 — 보이는 방식만 손봤다.
       추세 구간 전체에 옅은 바탕을 깔아 '여기부터는 실측이 아니다'를
       한눈에 알 수 있게 한다. */
    fcShapes = '<rect x="' + x0.toFixed(1) + '" y="' + padT + '" width="'
      + Math.max(0, x1 - x0).toFixed(1) + '" height="' + plotH.toFixed(1)
      + '" fill="' + c + '" opacity=".05"/>'
      + '<path d="M' + x0.toFixed(1) + ' ' + y0.toFixed(1)
      + ' L' + x1.toFixed(1) + ' ' + Y(fc.up).toFixed(1)
      + ' L' + x1.toFixed(1) + ' ' + Y(fc.dn).toFixed(1) + ' Z" fill="' + c + '" opacity=".10"/>'
      + '<path d="M' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' L' + x1.toFixed(1) + ' '
      + Y(fc.med).toFixed(1) + '" fill="none" stroke="' + c + '" stroke-width="1.8"'
      + ' stroke-dasharray="4 3" stroke-linecap="round"/>'
      + '<line x1="' + x0.toFixed(1) + '" y1="' + padT + '" x2="' + x0.toFixed(1)
      + '" y2="' + (padT + plotH).toFixed(1) + '" stroke="var(--muted)" stroke-width="1"'
      + ' stroke-dasharray="2 3" opacity=".5"/>'
      + '<text x="' + (x0 + 4).toFixed(1) + '" y="' + (padT + 8).toFixed(1) + '" font-size="7.5"'
      + ' font-weight="700" fill="var(--muted)" paint-order="stroke" stroke="var(--surface-1)"'
      + ' stroke-width="2.5">참고 추세선</text>'
      + '<text x="' + (x1 - 2).toFixed(1) + '" y="' + (Y(fc.med) - 5).toFixed(1) + '"'
      + ' text-anchor="end" font-size="8.5" font-weight="800" fill="' + c + '"'
      + ' paint-order="stroke" stroke="var(--surface-1)" stroke-width="2.5">'
      + Math.round(fc.med).toLocaleString('en-US') + '</text>';
  }

  _xsiChart = { dates: slice.dates, values: vals, color: color, geom: { X, Y, n, W, padL } };

  // 구간 음영은 격자 바로 뒤에 깐다 — 데이터 선이 그 위에 얹히도록.
  const bands = xsiiBandsSvg(slice, X, padT, plotH);

  return `<svg class="viz-svg xsi-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="컨테이너 운임지수 추이">
      ${defs}${grid}${bands}${xticks}
      <path d="${area}" fill="url(#${gid})"/>
      <path d="${path.trim()}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      ${fcShapes}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="xsi-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="xsi-dots"></g>
      ${''/* ★ 마우스 영역은 실측 구간까지만 — 전망 칸까지 덮으면 크로스헤어가
             데이터 없는 자리를 가리킨다. */}
      <rect class="xsi-overlay" x="${padL}" y="${padT}" width="${(X(n - 1) - padL).toFixed(1)}" height="${plotH}" fill="transparent"/>
      ${''/* 최고최저·최신 배지는 오버레이보다 뒤(= 위)에 둔다 — 앞에 두면
             투명 오버레이가 마우스를 다 먹어 hover 가 안 걸린다. */}
      ${peaks}${badge}
    </svg>`;
}

/* ══ 운임지수 4단 패널 ═══════════════════════════════════════════════════
   ① 구간 설명(장기 흐름)  ② 주요 변동요인  ③ 향후 전망  ④ 시사점·대응 전략
   문구는 public/data/xsi-insights.json 한 곳에서만 온다.

   ★★ ① 구간 설명은 '극동→북유럽' 항로를 보고 조사한 서술이다. 다른 항로를
     고르면 그 항로의 실제 곡선과 어긋날 수 있으므로, 차트 위 음영을 빼고
     '어느 항로 기준인지'를 눈에 띄게 적는다 — 숨기지 않고 밝힌다. */
const XSII_DATA_URL = 'public/data/xsi-insights.json';
let _xsiiData = null;

/** 구간 성격 → 색. 급등=빨강 · 하락=파랑 (다른 카드의 등락 표기와 같은 규칙) */
const XSII_TONE = {
  calm: 'var(--slate)', surge: 'var(--accent)',
  drop: 'var(--blue)', recover: 'var(--green)',
};

/* 국제유가 구간 색 — 다섯 구간이 서로 다른 색을 갖도록 별도로 둔다.
   ★ 카드(.xsii-era)와 차트 음영이 반드시 같은 값을 써야 둘이 이어져 보인다.
     그래서 색을 두 곳에 적지 않고 이 표 하나만 본다. */
const OIL_TONE = {
  low: 'var(--violet)', turn: 'var(--green)', surge: 'var(--accent)',
  adjust: 'var(--blue)', rebound: 'var(--teal)',
};

/** SVG 글자 폭 어림값(px). 겹침을 피하려고 '그릴지 말지' 판단할 때만 쓴다.
 *  ★ 정확한 측정은 렌더 전에는 알 수 없으므로 넉넉하게 잡는다 —
 *    좁으면 라벨을 빼는 쪽이 겹쳐 보이는 것보다 낫다. */
function vizTextW(txt, fs) {
  let w = 0;
  for (const c of String(txt || '')) w += (/[가-힣ㄱ-ㅎ]/.test(c) ? 1.0 : 0.56) * fs;
  return w;
}

/** 구간 색 — 유가 표에 없으면 운임지수 표로 떨어진다 */
function oilToneOf(e) {
  return (e && (OIL_TONE[e.tone] || XSII_TONE[e.tone])) || 'var(--slate)';
}

/** 행 하나를 '날짜'로 — 구간(from~to)과 비교하기 위한 키.
 *  연도 기준(term='y')은 구간이 월 단위라 대응이 안 되므로 null 을 돌려
 *  음영을 아예 그리지 않는다(억지로 칠하지 않는다). */
function oilRowDay(period, term) {
  const p = String(period || '');
  if (term === 'y') return null;
  if (term === 'd') return p.slice(0, 10);
  return p.slice(0, 7) + '-15';   // 월·주 기준은 그 달의 가운데로 본다
}

/** 구간별로 차트에서 차지하는 인덱스 범위 [a,b]. 없으면 제외 */
function oilBandRanges(rows, term, erasOpt) {
  /* ★ erasOpt 를 주면 그 구간표를 쓴다 — 석유제품 카드가 자기 구간표를
     넘기기 위해서다. 안 주면 예전처럼 원유 구간표를 본다. */
  const eras = erasOpt || ((_oilIns && Array.isArray(_oilIns.eras)) ? _oilIns.eras : []);
  if (!eras.length || !rows.length) return [];
  const days = rows.map((r) => oilRowDay(r.period, term));
  if (days.some((d) => d == null)) return [];     // 연도 기준이면 그리지 않는다
  return eras.map((e, idx) => {
    let a = -1, b = -1;
    days.forEach((d, i) => {
      if (d >= e.from && d <= e.to) { if (a < 0) a = i; b = i; }
    });
    return (a < 0) ? null : { idx: idx, a: a, b: b, era: e, color: oilToneOf(e) };
  }).filter(Boolean);
}

/** 전망 방향 → 아이콘·색 */
const XSII_DIR = {
  up: { icon: '▲', cls: 'up' },
  flat: { icon: '▬', cls: 'flat' },
  unsure: { icon: '?', cls: 'na' },
};

/** 해설 데이터 로드. 실패해도 차트·통계는 그대로 나온다. */
async function fetchXsiInsights() {
  try {
    const res = await fetch(XSII_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _xsiiData = d;
  } catch (e) {
    _xsiiData = null;
    console.warn('[xsi-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 지금 고른 항로가 구간 설명의 기준 항로인가 */
function xsiiOnBase() {
  const d = _xsiiData;
  return !!(d && d.baseRoute && _xsiRoute === d.baseRoute);
}

/** 날짜를 차트의 소수 인덱스로. 축 밖이면 null */
function xsiiIdx(dates, day) {
  if (!dates || dates.length < 2 || !day) return null;
  if (day <= dates[0]) return 0;
  if (day >= dates[dates.length - 1]) return dates.length - 1;
  let lo = 0, hi = dates.length - 1;
  while (lo < hi) {                       // 날짜가 오름차순이라 이분 탐색이면 충분하다
    const mid = (lo + hi) >> 1;
    if (dates[mid] < day) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** ① 차트 안 구간 음영 + 라벨. 기준 항로일 때만 그린다. */
function xsiiBandsSvg(slice, X, padT, plotH) {
  // ★ 항로를 가리지 않고 그린다. 구간은 '언제였나'를 가리키는 시간 눈금이므로
  //   어느 항로에서 봐도 같은 자리다. 다만 구간에 붙은 '설명'은 극동→북유럽을
  //   보고 쓴 것이라, 그 사실은 아래 안내 문구로 계속 알린다.
  const eras = (_xsiiData && Array.isArray(_xsiiData.eras)) ? _xsiiData.eras : [];
  if (!eras.length || !slice) return '';
  const first = slice.dates[0], last = slice.dates[slice.dates.length - 1];
  return eras.map((e) => {
    if (e.to < first || e.from > last) return '';     // 화면 밖 구간은 그리지 않는다
    const a = xsiiIdx(slice.dates, e.from < first ? first : e.from);
    const b = xsiiIdx(slice.dates, e.to > last ? last : e.to);
    if (a == null || b == null || b <= a) return '';
    const x0 = X(a), x1 = X(b), w = x1 - x0;
    if (w < 6) return '';                             // 너무 좁으면 라벨이 겹친다
    const c = XSII_TONE[e.tone] || 'var(--slate)';
    return `<g class="xsii-band">
      <rect x="${x0.toFixed(1)}" y="${padT}" width="${w.toFixed(1)}" height="${plotH.toFixed(1)}"
        fill="${c}" opacity=".06"/>
      <line x1="${x1.toFixed(1)}" y1="${padT}" x2="${x1.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}"
        stroke="${c}" stroke-width="1" stroke-dasharray="2 3" opacity=".45"/>
      ${w > 44 ? `<text x="${(x0 + w / 2).toFixed(1)}" y="${(padT + 8).toFixed(1)}" text-anchor="middle"
        font-size="7.5" font-weight="700" fill="${c}" paint-order="stroke"
        stroke="var(--surface-1)" stroke-width="2.5">${escapeHtml(e.span)}</text>` : ''}
    </g>`;
  }).join('');
}

/** ① 구간 설명 말풍선 4개 (차트 아래). 화면 밖 구간은 흐리게 둔다. */
function xsiiEras(slice) {
  const eras = (_xsiiData && Array.isArray(_xsiiData.eras)) ? _xsiiData.eras : [];
  if (!eras.length) return '';
  const first = slice ? slice.dates[0] : null;
  const last = slice ? slice.dates[slice.dates.length - 1] : null;
  const onBase = xsiiOnBase();
  const cards = eras.map((e) => {
    // 화면에 걸치는 구간만 진하게 — 항로와는 무관하고 '고른 기간'으로만 판단한다
    const shown = first && !(e.to < first || e.from > last);
    return `<div class="xsii-era${shown ? '' : ' is-off'}" style="--xe:${XSII_TONE[e.tone] || 'var(--slate)'}">
      <div class="xsii-era__span">${escapeHtml(e.span)}</div>
      <div class="xsii-era__title">${escapeHtml(e.title || '')}</div>
      <p class="xsii-era__detail">${escapeHtml(e.detail || '')}</p>
    </div>`;
  }).join('');
  // ★ 기준 항로가 아닐 때는 오해가 없도록 먼저 밝힌다.
  const base = (_xsiiData && _xsiiData.baseRouteName) || '극동→북유럽';
  // 구간 자체는 모든 항로에 그리되, 설명이 어느 항로를 보고 쓴 것인지는 계속 밝힌다.
  const warn = onBase
    ? `<div class="ii-cap">구간 설명은 ${escapeHtml(base)} 항로를 기준으로 조사한 참고용 서술입니다.</div>`
    : `<div class="xsii-note">이 구간 설명은 <b>${escapeHtml(base)}</b> 항로 기준 참고용이며,
        지금 보고 있는 항로의 실제 흐름과 다를 수 있습니다.</div>`;
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">운임지수 추이 — 구간별 흐름</h3>
    ${warn}
    <div class="xsii-eras">${cards}</div>
  </div>`;
}

/** ② 주요 변동요인 4장 — 해상 정시성의 .sr-fac 문법을 그대로 쓴다 */
function xsiiFactors() {
  const list = (_xsiiData && Array.isArray(_xsiiData.factors)) ? _xsiiData.factors : [];
  if (!list.length) return '';
  const cards = list.map((f) => `<div class="sr-fac sr-fac--${escapeHtml(f.level || 'mid')}">
      <div class="sr-fac__top">
        <span class="sr-fac__ico" aria-hidden="true">${escapeHtml(f.icon || '•')}</span>
        <span class="sr-fac__title">${escapeHtml(f.title || '')}</span>
      </div>
      <div class="xsii-fac__tags">
        ${f.dirLabel ? `<span class="xsii-dir xsii-dir--${escapeHtml(f.dir || 'both')}">${escapeHtml(f.dirLabel)}</span>` : ''}
        ${f.impact ? `<span class="sr-fac__tag">영향도 ${escapeHtml(f.impact)}</span>` : ''}
      </div>
      <p class="sr-fac__desc">${escapeHtml(f.desc || '')}</p>
    </div>`).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">② 주요 변동요인</h3>
    <div class="sr-facs xsii-facs">${cards}</div>
  </div>`;
}

/** ③ 향후 전망 — 단기·중기·장기 */
function xsiiOutlook() {
  const list = (_xsiiData && Array.isArray(_xsiiData.outlook)) ? _xsiiData.outlook : [];
  if (!list.length) return '';
  const rows = list.map((o) => {
    const t = XSII_DIR[o.tone] || XSII_DIR.flat;
    return `<div class="xsii-ol xsii-ol--${escapeHtml(o.tone || 'flat')}">
      <div class="xsii-ol__term">${escapeHtml(o.term || '')}</div>
      <div class="xsii-ol__dir"><span class="ms-badge__val ${t.cls}">${escapeHtml(t.icon)} ${escapeHtml(o.dir || '')}</span></div>
      <p class="xsii-ol__detail">${escapeHtml(o.detail || '')}</p>
    </div>`;
  }).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">향후 전망 (정성)</h3>
    <div class="xsii-ols">${rows}</div>
    <div class="ii-cap">참고용 정성적 전망입니다. 데이터로 계산한 수치 예측이 아니며 확정된 예측도 아닙니다.</div>
  </div>`;
}

/* ══ 3개월 전망 엔진 ══════════════════════════════════════════════════════
   ★★ 통계 모델이 아니다. 최근 12개월 값에 직선 하나를 맞춰 3개월 늘리고,
     같은 기간 일간 등락의 표준편차로 위아래 폭을 잡은 것이 전부다.
     화면 어디에도 '예측'이라 적지 않고 '추정치·참고용'이라고만 적는다.
   ★ 확률(30/50/20)은 계산한 값이 아니라 시나리오 구분을 위한 가정치다 —
     표 아래에 그렇게 밝힌다. */
const XSI_FC_DAYS = 63;      // 3개월 ≈ 거래일 63일
const XSI_FC_MONTHS = 12;    // 추세·변동성을 재는 창

/** 최근 XSI_FC_MONTHS 개월 구간만 잘라낸다. 관측이 모자라면 null */
function xsiRecent(series) {
  if (!series || !series.dates || series.dates.length < 60) return null;
  const dts = series.dates, last = dts[dts.length - 1];
  const cut = String(Number(last.slice(0, 4)) - 1) + last.slice(4);
  let i = 0;
  while (i < dts.length && dts[i] < cut) i += 1;
  const v = series.values.slice(i);
  return (v.length >= 60) ? { dates: dts.slice(i), values: v } : null;
}

/** 전망 점선이 닿는 달(YYYY-MM). 마지막 실측일에서 XSI_FC_DAYS 거래일 뒤인데,
 *  거래일은 주말·휴일을 뺀 날이라 달력으로는 대략 1.4배로 잡는다(표기용). */
function xsiFcTargetYm(lastDate) {
  const d = new Date(String(lastDate) + 'T00:00:00Z');
  if (isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + Math.round(XSI_FC_DAYS * 1.4));
  return d.toISOString().slice(0, 7);
}

/** 3개월 전망. { base, med, up, dn, sd3, slope, chgPct, dir } · 못 내면 null */
function xsiForecast(series) {
  const w = xsiRecent(series);
  if (!w) return null;
  const v = w.values, n = v.length;
  // ① 추세 — 최근 12개월에 최소제곱 직선
  const xm = (n - 1) / 2, ym = v.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  v.forEach((y, i) => { num += (i - xm) * (y - ym); den += (i - xm) * (i - xm); });
  if (!den) return null;
  const slope = num / den;
  const base = v[n - 1];
  const med = Math.max(0, base + slope * XSI_FC_DAYS);
  // ② 변동폭 — 같은 기간 일간 등락(로그)의 표준편차를 3개월 지평으로 늘린다
  const r = [];
  for (let i = 1; i < n; i += 1) if (v[i - 1] > 0 && v[i] > 0) r.push(Math.log(v[i] / v[i - 1]));
  if (r.length < 30) return null;
  const rm = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - rm) * (b - rm), 0) / (r.length - 1));
  const sd3 = sd * Math.sqrt(XSI_FC_DAYS);
  const chgPct = base ? ((med - base) / base) * 100 : 0;
  return {
    base: base, med: med,
    up: base * Math.exp(sd3), dn: base * Math.exp(-sd3),
    sd3: sd3 * 100, slope: slope, chgPct: chgPct,
    dir: (chgPct > 3 ? 'up' : (chgPct < -3 ? 'down' : 'flat')),
    from: w.dates[0], to: w.dates[w.dates.length - 1],
  };
}

/** 지수값 표기(정수 + 천단위) */
function xsiNum(v) {
  return (v == null || !isFinite(v)) ? '—' : Math.round(v).toLocaleString('en-US');
}

/** 3개월 뒤가 몇 월인지 — 'YYYY-MM' */
function xsiPlus3(day) {
  const y = Number(String(day).slice(0, 4)), m = Number(String(day).slice(5, 7));
  const t = y * 12 + (m - 1) + 3;
  return String(Math.floor(t / 12)) + '-' + String((t % 12) + 1).padStart(2, '0');
}

/* ── ① 우측 '향후 3개월 전망' 미니 차트 ────────────────────────────────── */
function xsiFcMini(fc) {
  if (!fc) return '';
  const W = 240, H = 92, padL = 8, padR = 44, padT = 12, padB = 16;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const lo = Math.min(fc.dn, fc.base, fc.med), hi = Math.max(fc.up, fc.base, fc.med);
  const pad = (hi - lo) * 0.15 || 1;
  const y0 = lo - pad, y1 = hi + pad;
  const Y = (v) => padT + (1 - (v - y0) / ((y1 - y0) || 1)) * plotH;
  const xA = padL + 6, xB = padL + plotW;
  return `<svg class="xsi-fc__svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet"
      role="img" aria-label="향후 3개월 추정 범위">
    <path d="M${xA} ${Y(fc.base).toFixed(1)} L${xB} ${Y(fc.up).toFixed(1)}
      L${xB} ${Y(fc.dn).toFixed(1)} Z" fill="var(--blue)" opacity=".13"/>
    <line x1="${xA}" y1="${Y(fc.base).toFixed(1)}" x2="${xB}" y2="${Y(fc.med).toFixed(1)}"
      stroke="var(--blue)" stroke-width="1.8" stroke-dasharray="4 3"/>
    <circle cx="${xA}" cy="${Y(fc.base).toFixed(1)}" r="3" fill="var(--ink)"/>
    <text x="${xA - 2}" y="${(Y(fc.base) - 6).toFixed(1)}" font-size="8.5" font-weight="700"
      fill="var(--ink)">현재</text>
    <text x="${xB + 4}" y="${(Y(fc.up) + 3).toFixed(1)}" font-size="8.5" font-weight="700"
      fill="var(--accent)">${escapeHtml(xsiNum(fc.up))}</text>
    <text x="${xB + 4}" y="${(Y(fc.med) + 3).toFixed(1)}" font-size="8.5" font-weight="800"
      fill="var(--blue)">${escapeHtml(xsiNum(fc.med))}</text>
    <text x="${xB + 4}" y="${(Y(fc.dn) + 3).toFixed(1)}" font-size="8.5" font-weight="700"
      fill="var(--blue)">${escapeHtml(xsiNum(fc.dn))}</text>
  </svg>`;
}

/** ① 우측 전망 박스 */
function xsiFcBox(fc, st) {
  if (!fc) {
    return `<div class="xsi-fc">
      <div class="xsi-fc__h">향후 3개월 전망 <span class="xsi-fc__tag">추정치</span></div>
      <div class="ii-cap">추세를 잴 만큼의 최근 관측치가 없어 전망을 내지 않았습니다.</div>
    </div>`;
  }
  const upTo = xsiPlus3(st.date || fc.to);
  return `<div class="xsi-fc">
    <div class="xsi-fc__h">향후 3개월 전망 <span class="xsi-fc__tag">추정치</span></div>
    <div class="xsi-fc__sub">${escapeHtml(st.date || '')} → ${escapeHtml(upTo)} · 최근 12개월 기준</div>
    ${xsiFcMini(fc)}
    <div class="xsi-fc__rows">
      <div class="xsi-fc__row"><span>상단</span><b class="ms-badge__val up">${escapeHtml(xsiNum(fc.up))}</b></div>
      <div class="xsi-fc__row"><span>중앙값<i>추세 연장</i></span><b>${escapeHtml(xsiNum(fc.med))}</b></div>
      <div class="xsi-fc__row"><span>하단</span><b class="ms-badge__val down">${escapeHtml(xsiNum(fc.dn))}</b></div>
    </div>
    <div class="ii-cap">※ 상기 전망치는 과거 데이터 기반의 통계적 추정이며 실제 시장 예측이 아닙니다</div>
  </div>`;
}

/* ── ③ 시나리오별 전망 표 ──────────────────────────────────────────────── */
function xsiScenarios(fc, st) {
  const list = (_xsiiData && Array.isArray(_xsiiData.scenarios)) ? _xsiiData.scenarios : [];
  if (!list.length) return '';
  if (!fc) {
    return `<div class="ii-panel">
      <h3 class="subhead ii-h">③ 향후 시나리오별 전망 <span class="xsi-fc__tag">추정치</span></h3>
      <div class="ii-cap">추세를 잴 만큼의 최근 관측치가 없어 시나리오를 내지 않았습니다.</div>
    </div>`;
  }
  const val = { up: fc.up, base: fc.med, down: fc.dn };
  const unit = xsiUnit();
  const rows = list.map((s) => {
    const v = val[s.key];
    const chg = fc.base ? ((v - fc.base) / fc.base) * 100 : null;
    return `<tr class="xsi-sc--${escapeHtml(s.tone)}">
      <th scope="row"><span class="xsi-sc__dot"></span>${escapeHtml(s.name)}
        <span class="xsi-sc__prob">약 ${Number(s.prob)}%</span></th>
      <td class="xsi-sc__val">${escapeHtml(xsiNum(v))}<span class="xsi-sc__u">${escapeHtml(unit)}</span></td>
      <td class="xsi-sc__chg">${xsiPct(chg)}</td>
      <td class="xsi-sc__basis">${escapeHtml(s.basis || '')}</td>
      <td><ul class="xsi-sc__as">${(s.assumptions || []).map((a) =>
        `<li>${escapeHtml(a)}</li>`).join('')}</ul></td>
    </tr>`;
  }).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">③ 향후 시나리오별 전망 <span class="xsi-fc__tag">추정치</span></h3>
    <div class="xsi-sc-wrap"><table class="xsi-sc">
      <thead><tr><th>시나리오</th><th>3개월 후 수준</th><th>최근값 대비</th><th>산출 기준</th><th>주요 가정</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="ii-cap">※ 확률(%)과 시나리오 구분은 통계 모델로 계산한 값이 아니라 참고용 가정치입니다.
      수준 값은 최근 ${XSI_FC_MONTHS}개월(${escapeHtml(fc.from)}~${escapeHtml(fc.to)})의 추세와
      일간 등락 표준편차(3개월 지평 ±${fc.sd3.toFixed(1)}%)로 계산한 통계적 추정이며 실제 시장 예측이 아닙니다.</div>
  </div>`;
}

/* ── ④ 시사점 및 의사결정 활용 방안 (시간대별) ─────────────────────────── */
function xsiActions() {
  const list = (_xsiiData && Array.isArray(_xsiiData.actions)) ? _xsiiData.actions : [];
  if (!list.length) return '';
  const cols = list.map((a) => `<div class="ii-imp ii-imp--${escapeHtml(a.tone || 'info')}">
      <div class="ii-imp__h">${iiImpIcon(a.tone || 'info')}${escapeHtml(a.title || '')}</div>
      <ul class="xsi-act">${(a.items || []).map((t) => `<li>${iiEmph(t)}</li>`).join('')}</ul>
    </div>`).join('');
  const upd = (_xsiiData && _xsiiData.updated) ? String(_xsiiData.updated) : null;
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">④ 시사점 및 의사결정 활용 방안</h3>
    <div class="ii-imps">${cols}</div>
    <div class="ii-cap">시황 해설은 주기적으로 갱신됩니다${upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : ''}</div>
  </div>`;
}

/* ── 하단 핵심 인사이트 ────────────────────────────────────────────────
   ★ 항로마다 최근 흐름이 다르므로, 3개월 추세 방향(상승·보합·하락)에 맞는
     문장을 고른다. 문장 자체는 JSON 에 있고 코드가 지어내지 않는다. */
function xsiInsightBox(fc) {
  const ins = (_xsiiData && _xsiiData.insight) || null;
  if (!ins) return '';
  const key = fc ? fc.dir : 'flat';
  const lead = ins[key] || ins.flat;
  if (!lead) return '';
  const trend = fc
    ? `<span class="xsi-ins__trend">최근 12개월 추세 연장 기준 ${(fc.chgPct > 0 ? '+' : '')
      + fc.chgPct.toFixed(1)}% <i>추정</i></span>` : '';
  return `<div class="xsi-ins">
    <div class="xsi-ins__h">핵심 인사이트${trend}</div>
    <p class="xsi-ins__lead">${escapeHtml(lead)}</p>
    ${ins.action ? `<p class="xsi-ins__act">→ ${escapeHtml(ins.action)}</p>` : ''}
  </div>`;
}

/* ── 지표 설명 ────────────────────────────────────────────────────────────
   해상 정시성 위젯의 .sr-terms / .sr-termtable 을 그대로 쓴다 —
   두 위젯이 같은 표로 읽히도록 새 클래스를 만들지 않는다.
   ★ 문장은 public/data/xsi-insights.json 의 terms 에만 있고, 코드는 그 안의
     {route}·{last}·{krw} 같은 자리표시를 실데이터로 바꿔 넣는 일만 한다. */

/** 현재값이 산출 이래 범위에서 몇 % 지점인지. 관측이 모자라면 null */
function xsiPercentile(series, v) {
  const vals = (series && series.values) || [];
  if (vals.length < 20 || v == null) return null;
  const mn = Math.min(...vals), mx = Math.max(...vals);
  if (!(mx > mn)) return null;
  return Math.round(((v - mn) / (mx - mn)) * 100);
}

/** 백분위 → 수준 키 */
function xsiLevelKey(pct) {
  if (pct == null) return null;
  return pct < 34 ? 'low' : (pct < 67 ? 'mid' : 'high');
}

/** 자리표시 치환 — 없는 키는 그대로 남겨 눈에 띄게 한다. */
function xsiFill(text, map) {
  return String(text || '').replace(/\{(\w+)\}/g, (m, k) =>
    (Object.prototype.hasOwnProperty.call(map, k) ? map[k] : m));
}

/** 추세 해석 줄 — 세 국면을 모두 보여 주고 지금 국면만 진하게 강조한다. */
function xsiTrendRow(t, dir, st, fc) {
  /* ★ 예전에는 🔴상승세 🟢하락세 🔵횡보 처럼 색 점을 썼다. 그런데 이 차트의
     운임 선이 파랑(var(--blue))이고 추세 연장이 청록이라, 파란 점이 '횡보'를
     뜻하는지 '저 파란 선'을 뜻하는지 알 수 없었다. 빨강·초록도 그래프에는
     없는 색이라 무엇을 가리키는지 헷갈렸다.
     방향은 색이 아니라 화살표로 말한다 — 대시보드의 증감 표기(▲▼)와 같은 규칙.
     글자색은 오를수록 비용이 늘어 나쁜 쪽이라 빨강, 내리면 초록이다. */
  const items = [
    { key: 'up', mark: '▲', cls: 'up', label: '상승세' },
    { key: 'down', mark: '▼', cls: 'down', label: '하락세' },
    { key: 'flat', mark: '–', cls: 'flat', label: '횡보' },
  ];
  const cells = items.map((it) => {
    const on = (it.key === dir);
    return '<span class="xsi-tr' + (on ? ' is-on' : '') + '">'
      + '<b class="xsi-tr__m ' + it.cls + '">' + it.mark + '</b> '
      + escapeHtml(it.label) + ' → '
      + escapeHtml((t.trend && t.trend[it.key]) || '') + '</span>';
  }).join('');
  // 무엇을 근거로 지금 국면을 골랐는지 밝힌다(숫자를 지어내지 않는다)
  const basis = [];
  if (fc) basis.push('최근 12개월 추세 ' + (fc.chgPct > 0 ? '+' : '') + fc.chgPct.toFixed(1) + '%');
  if (st && st.d1 != null) basis.push('1일 ' + (st.d1 > 0 ? '+' : '') + st.d1.toFixed(2) + '%');
  if (st && st.annReturn != null) basis.push('연간 수익률 ' + (st.annReturn > 0 ? '+' : '') + st.annReturn.toFixed(2) + '%');
  return '<div class="xsi-trs">' + cells + '</div>'
    + (basis.length ? '<div class="xsi-tr__basis">판단 근거: ' + escapeHtml(basis.join(' · ')) + '</div>' : '');
}

/** 지표 설명 표. 항로를 고르지 않았거나 문구가 없으면 ''(빈 표를 만들지 않는다) */
function xsiTermsHtml(r, fc) {
  const t = (_xsiiData && _xsiiData.terms) || null;
  if (!t || !r) return '';
  const st = r.stats || {};
  const rate = krwRate('USD');
  const pct = xsiPercentile(r.series, st.last);
  const lvl = xsiLevelKey(pct);
  const dir = fc ? fc.dir : 'flat';
  const map = {
    route: r.name || '',
    last: st.last == null ? '—' : Math.round(st.last).toLocaleString('en-US'),
    lastPlain: st.last == null ? '—' : Math.round(st.last).toLocaleString('en-US'),
    krw: (st.last != null && rate != null) ? ('약 ' + (fmtKrwShort(st.last * rate) || '')) : '원화 환산 불가',
  };
  // '현재 판단' — 과거 대비 수준 + 최근 방향성. 두 조각 모두 JSON 문구를 쓴다.
  const judge = [
    '현재 운임은',
    (lvl && t.level) ? t.level[lvl] : '과거 대비 수준을 판단할 관측치가 모자라',
    (t.move && t.move[dir]) || '',
  ].filter(Boolean).join(' ');
  const pctNote = (pct != null)
    ? '<div class="xsi-tr__basis">산출 이래 최저~최고 범위에서 ' + pct + '% 지점 (기간 '
      + escapeHtml(r.series.dates[0]) + '~' + escapeHtml(r.series.dates[r.series.dates.length - 1]) + ')</div>'
    : '';

  const rows = [
    ['운임이란?', escapeHtml(xsiFill(t.what, map))],
    ['수치 읽는 법', escapeHtml(xsiFill(t.read, map))],
    ['추세 해석', xsiTrendRow(t, dir, st, fc)],
    ['왜 중요한가?', escapeHtml(t.why || '')],
    ['주요 변동 요인', escapeHtml(t.drivers || '')],
    ['현재 판단', escapeHtml(judge) + pctNote],
  ].map(([k, v]) => '<tr><td class="sr-term__item">' + escapeHtml(k) + '</td><td>' + v + '</td></tr>').join('');

  return `<div class="sr-terms">
    <h3 class="subhead">지표 설명</h3>
    <div class="sr-term-wrap"><table class="sr-termtable">
      <thead><tr><th>항목</th><th>설명</th></tr></thead><tbody>${rows}</tbody>
    </table></div>
    <div class="sr-terms__ref">항로를 바꾸면 '수치 읽는 법'·'추세 해석'·'현재 판단'의 값과 표현이
      그 항로의 실제 데이터에 맞춰 다시 계산됩니다.</div>
  </div>`;
}

/** 위젯 전체 HTML. 데이터가 없으면 안내만 내고 레이아웃을 흔들지 않는다. */
function renderXsiHtml() {
  const head = xsiHero() + `<div class="viz-head"><div>
      <div class="viz-sub">주요 8개 항로 · 컨테이너 한 개를 보내는 값 · 날마다 갱신</div>
    </div></div>`;
  /* ★ 링크로 바꿀 토막은 반드시 각주 문구 안에 실제로 들어 있는 말이어야 한다.
     예전에는 'XSI-C 지수 목록' 을 넘겼는데 그 말은 각주에 없어(gLinkify 는 문구 안에서
     그 토막을 찾아 <a> 로 바꿀 뿐이다) 아무 것도 링크가 되지 않았다 — 다른 원자재
     항목은 출처를 누르면 홈페이지가 뜨는데 이 카드만 글자로만 남은 이유다.
     기관명을 그대로 링크한다(Sea-Intelligence 각주와 같은 방식). */
  const cap = capSrc('출처: Compass Financial Technologies (Xeneta Shipping Index)',
    [{ text: 'Compass Financial Technologies',
      url: (_xsiData && _xsiData.sourceUrl) || 'https://www.compassft.com/indices/?family=xsi' }]);

  if (!_xsiData) {
    return `<div class="viz-root viz-figure xsi-figure">${head}`
      + '<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div>' + `${cap}</div>`;
  }
  if (_xsiData.status === 'error' || !(_xsiData.routes || []).length) {
    return `<div class="viz-root viz-figure xsi-figure">${head}`
      + `<div class="chart-empty">데이터를 불러오지 못했습니다${_xsiData.reason ? ' (' + escapeHtml(_xsiData.reason) + ')' : ''}</div>`
      + `${cap}</div>`;
  }

  const r = xsiRoute();
  const tabs = `<div class="icis-years xsi-routes">${_xsiData.routes.map((x) =>
    `<button class="icis-year xsi-route${x.key === _xsiRoute ? ' is-active' : ''}" data-route="${escapeHtml(x.key)}">${escapeHtml(x.short || x.name)}</button>`).join('')}${xsiScfiLink()}</div>`;
  if (!r) {
    // 항로를 고르기 전 — 버튼만 두고 값은 하나도 내지 않는다(ICIS 연도 칩과 같은 규칙)
    _xsiChart = null;
    return `<div class="viz-root viz-figure xsi-figure">${head}
      ${tabs}
      <div class="icis-prompt">항로를 선택하세요</div>
      ${cap}
    </div>`;
  }

  const st = r.stats || {};
  const color = 'var(--blue)';
  /* 카드 한 장 — 아이콘 · 제목(한글 크게 + 영문 보조 + ⓘ) · 큰 숫자 + 기준 배지 ·
     오른쪽 스파크라인. 포인트 색(--xt)은 장식에만 들어가고 숫자 색은 손대지 않는다. */
  const statCard = (f) => {
    const tone = XSI_TONES[f.tone] || 'var(--slate)';
    const sp = r.series ? xsiSpark(r.series, f.span, tone) : '';
    const has = st[f.key] != null && isFinite(st[f.key]);
    return '<div class="xsi-stat" style="--xt:' + tone + '">'
      + '<div class="xsi-stat__hd">'
      + '<span class="xsi-stat__ico" aria-hidden="true">' + escapeHtml(f.icon || '•') + '</span>'
      + '<div class="xsi-stat__lbl">'
      + '<span class="xsi-stat__ko">' + escapeHtml(f.label)
      + (f.def ? gcAbbr('ⓘ', f.tip + ' — ' + f.def) : '') + '</span>'
      + '<span class="xsi-stat__en">' + escapeHtml(f.tip) + '</span>'
      + '</div></div>'
      + '<div class="xsi-stat__row">'
      + '<div class="xsi-stat__val">' + xsiPct(st[f.key], f.plain)
      /* 값이 없으면 기준 배지도 달지 않는다 — 비교할 것이 없다 */
      + (has && f.badge ? '<span class="xsi-stat__bdg">' + escapeHtml(f.badge) + '</span>' : '')
      + '</div>'
      + sp
      + '</div></div>';
  };
  const top = XSI_STATS.slice(0, 3).map(statCard).join('');
  const bottom = XSI_STATS.slice(3).map(statCard).join('');
  const cards = '<div class="xsi-stats__r xsi-stats__r--3">' + top + '</div>'
    + '<div class="xsi-stats__r xsi-stats__r--4">' + bottom + '</div>';

  const lead = `<div class="xsi-lead">
    <div class="xsi-lead__box">
      ${r.series ? xsiLeadChart(r.series) : ''}${xsiShipSvg()}
      <div class="xsi-lead__lbl">최근값${gcAbbr('ⓘ', xsiValueTip())}</div>
      <div class="xsi-lead__val">${st.last == null ? '—' : Math.round(st.last).toLocaleString('en-US')}</div>
      <div class="xsi-lead__unit">${escapeHtml(xsiUnit())}</div>
      ${(st.last != null && krwRate('USD') != null)
        ? `<div class="xsi-lead__krw">≈ ${escapeHtml(fmtKrwShort(st.last * krwRate('USD')) || '')}</div>` : ''}
      ${''/* ★ '2026-10-20 기준 · 지수 이름 XSICFENE · 2015-01-05부터 집계' 줄은
             내렸다. 기준일은 배너의 '업데이트 기준' 배지가 이미 말해 주고,
             지수 이름과 집계 시작일은 숫자를 읽는 데 쓰이지 않는 메타 정보라
             카드에서 가장 긴 줄을 차지하며 배경 그림까지 가렸다.
             되살리려면 git 이력에서 꺼내 쓰면 된다. */}
    </div>
    <div class="xsi-lead__name">${escapeHtml(r.name || '')}
      <a class="src-link" href="${escapeHtml(safeUrl(r.url) || '#')}" target="_blank" rel="noopener noreferrer">원본 페이지 ›</a></div>
  </div>`;

  const hasSeries = r.series && r.series.dates && r.series.dates.length;
  const chips = hasSeries ? `<div class="icis-years xsi-ranges">${XSI_RANGES.map((x) =>
    `<button class="icis-year xsi-range${x.key === _xsiRange ? ' is-active' : ''}" data-xrange="${x.key}">${x.label}</button>`).join('')}</div>` : '';
  const slice = (hasSeries && _xsiRange) ? xsiSlice(r.series, _xsiRange) : null;
  // ★ 단위는 차트 위 캡션으로 뺀다. SVG 안 Y축 옆에 두면 맨 위 눈금 숫자와
  //   같은 줄을 써서 겹쳤고(8개 항로 전부), 오른쪽 정렬 탓에 뷰박스 왼쪽 밖으로도 나갔다.
  /* 차트 — 기간 칩을 직접 누른 뒤에만 그린다(섹션 공통 규칙).
     항로만 고른 상태에서는 안내 문구만 두고, 통계·전망·②③④는 그대로 낸다
     (그 값들은 기간과 무관한 항로 단위 수치다). */
  let chart;
  // 3개월 전망 — 차트의 추세 연장선이 쓰는 값이다.
  // ★ 차트보다 먼저 구한다 — buildXsiChart 가 이 값으로 점선을 그린다.
  const fc = hasSeries ? xsiForecast(r.series) : null;

  if (!hasSeries) {
    chart = '<div class="ii-cap">이 항로는 그래프 데이터를 받지 못해 통계만 표시합니다.</div>';
  } else if (!slice) {
    _xsiChart = null;
    chart = '<div class="icis-prompt">기간을 선택하세요</div>';
  } else {
    chart = vizUnitCap(xsiUnit(), (_xsiData && _xsiData.currency) || 'USD')
      + buildXsiChart(slice, color, fc) + '<div class="viz-tooltip" id="xsiTooltip"></div>'
      + `<div class="ii-cap">그래프 구간 ${escapeHtml(slice.dates[0])} ~ ${escapeHtml(slice.dates[slice.dates.length - 1])}`
        + ` · 데이터 ${xsiSpanMonths(slice)}개월 기준 (${slice.dates.length.toLocaleString('ko-KR')}일)`
        + `${xsiShort(r.series, _xsiRange) ? ' · 고른 기간보다 자료가 짧아 있는 만큼만 표시합니다' : ''}</div>`
        + (fc ? '<div class="ii-cap">청록 점선은 최근 흐름을 연장한 참고선이며 예측값이 아닙니다</div>' : '');
  }

  const note = _xsiData.statsNote
    ? `<div class="ii-cap">${escapeHtml(_xsiData.statsNote)}${_xsiData.updatedAt ? ' · 수집 ' + escapeHtml(_xsiData.updatedAt) : ''}</div>` : '';

  // ① 차트(좌) + 향후 3개월 전망(우)
  /* ★ 기간 칩을 직접 누른 뒤에만 아래 전부를 낸다(섹션 공통 규칙).
       항로만 고른 상태에서 보이는 것은 배너 · 요약박스(최근값 + 통계 8박스) ·
       기간 칩과 '기간을 선택하세요' 안내까지다.
     ★★ 3개월 전망 박스 · ②변동요인 · 정성 전망 · ③시나리오 · ④시사점 ·
       핵심 인사이트 · 지표 설명은 전부 기간 선택 뒤로 보낸다. 이 값들은
       항로 단위로도 계산되지만, 기간을 고르지 않았는데 해설이 먼저 떠 있는
       것을 없애는 것이 이 규칙의 목적이다. */
  /* ★ 오른쪽 '향후 3개월 전망' 박스(xsiFcBox)를 뺐다. 같은 값을 차트 위에
     점선으로 이어 그리는 편이(ICIS·해상정시성과 같은 방식) 값의 흐름과 함께
     읽힌다 — 표로 따로 두면 '지금 얼마에서 얼마로'가 눈으로 이어지지 않는다. */
  const chartRow = `${chips}${chart}`;

  /* ★ 뺀 것들 — ②주요 변동요인 · 정성 전망 · ③시나리오별 전망 · ④시사점 ·
     하단 핵심 인사이트. 모두 서술 카드라 차트가 말하는 것 위에 문장을 덧대던
     자리다. 구간별 흐름(xsiiEras)만 남긴다 — 차트의 색 구간이 무엇인지
     설명하는 것이라 그림과 붙어 있어야 한다.
     함수는 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
  const panels = slice ? xsiiEras(slice) : '';

  return `<div class="viz-root viz-figure xsi-figure">${head}
    ${tabs}
    <div class="xsi-top">
      ${lead}
      <div class="xsi-stats">${cards}</div>
    </div>
    ${chartRow}
    ${note}
    ${panels}
    ${cap}
    ${slice ? xsiTermsHtml(r, fc) : ''}
  </div>`;
}

/** 항로 탭 · 기간 칩 · 차트 툴팁 배선 */
function wireXsi(root) {
  const fig = root.querySelector('.xsi-figure');
  if (!fig) return;
  fig.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-route]');
    if (t) {
      // 항로를 바꾸면 기간 선택도 초기화한다 — 새 항로에서 기간을 다시 골라야
      // 차트가 나온다(KOIMA 부문 전환과 같은 규칙).
      _xsiRoute = t.getAttribute('data-route');
      _xsiRange = null; _xsiChart = null;
      renderMaterial();
      return;
    }
    const g = e.target.closest && e.target.closest('[data-xrange]');
    if (g) { _xsiRange = g.getAttribute('data-xrange'); renderMaterial(); }
  });

  const tip = document.getElementById('xsiTooltip');
  const svg = fig.querySelector('.xsi-svg');
  if (!tip || !svg || !_xsiChart) return;
  const overlay = svg.querySelector('.xsi-overlay');
  const cross = svg.querySelector('.xsi-cross');
  const dots = svg.querySelector('.xsi-dots');
  const c = _xsiChart, gm = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  const move = (clientX, clientY) => {
    const rect = svg.getBoundingClientRect();
    const sx = (clientX - rect.left) * (gm.W / rect.width);
    let i = gm.n === 1 ? 0 : Math.round(((sx - gm.padL) / ((gm.X(gm.n - 1) - gm.padL) || 1)) * (gm.n - 1));
    i = Math.max(0, Math.min(gm.n - 1, i));
    const cx = gm.X(i), v = c.values[i];
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    dots.innerHTML = `<circle cx="${cx.toFixed(1)}" cy="${gm.Y(v).toFixed(1)}" r="3.5" fill="${c.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
    const rate = krwRate('USD');
    const krw = (rate != null) ? ` <span class="op-krw op-krw--tt">≈ ${escapeHtml(fmtKrwShort(v * rate) || '')}</span>` : '';
    /* 직전 '관측값' 대비 — 달력 하루 전이 아니라 바로 앞 데이터 점이다(주말·휴일은
       애초에 데이터에 없다). 앞 점이 없거나 값이 비면 '—'(0 으로 메우지 않는다). */
    const pv = (i > 0) ? c.values[i - 1] : null;
    const pc = (pv == null || !isFinite(pv) || !pv) ? null : ((v - pv) / Math.abs(pv)) * 100;
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.dates[i])}</div>`
      + `<div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${c.color}"></span><span>운임</span>`
      + `<span class="viz-tt-val">${v.toLocaleString('en-US')} USD/FEU${krw}`
      + `<span class="xsi-tt-d">직전 관측 대비 <b class="${iiCls(pc)}">${pc == null ? '—' : iiPct(pc)}</b></span>`
      + `</span></div>`;
    const fr = fig.getBoundingClientRect();
    let left = clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  };
  overlay.addEventListener('mousemove', (evt) => move(evt.clientX, evt.clientY));
  overlay.addEventListener('mouseleave', clear);
  // 모바일: 탭·드래그에도 값이 뜨게 한다(다른 차트와 같은 방식)
  overlay.addEventListener('touchstart', (evt) => {
    const t = evt.touches[0]; if (t) move(t.clientX, t.clientY);
  }, { passive: true });
  overlay.addEventListener('touchmove', (evt) => {
    const t = evt.touches[0]; if (t) move(t.clientX, t.clientY);
  }, { passive: true });
  overlay.addEventListener('touchend', clear, { passive: true });

}

/* 순수 추가: 정시성 '지표 설명' 정적 텍스트 (데이터 수집·API 없음).
   ★ 스폰지 카드의 ICIS_TERMS/icisTermsTable과 표기 패턴만 맞추고 공통화하지 않음. */
const SR_TERMS = [
  { item: '정시성이란',
    desc: '선사가 사전에 공표한 도착 예정일에 실제로 도착한 선박의 비율. '
        + 'Sea-Intelligence가 전 세계 34개 주요 항로, 60여 개 선사를 대상으로 매월 집계해 발표한다.' },
  { item: '수치 읽는 법',
    desc: '60%는 열 척 중 여섯 척만 예정일에 도착했다는 뜻이다. '
        + '나머지 네 척은 지연되었으며, 통상 수일에서 2주 이상 늦어진다.' },
  { item: '왜 중요한가',
    desc: '정시성이 낮아지면 원자재 입고가 늦어져 생산 계획에 차질이 생기고, 안전재고를 늘려야 해 재고 비용이 증가한다. '
        + '또한 지연이 길어질수록 운임과 체선료 부담도 함께 커진다.' },
  { item: '주요 변동 요인',
    desc: '항만 혼잡, 기상 악화, 선사 파업, 지정학적 항로 차단(수에즈·파나마 등), 물동량 급증에 따른 병목.' },
];

// '수준별 해석' 행에만 색 점 사용 (원활=초록 / 보통=파랑 / 지연=주황 / 심각=빨강)
const SR_LEVELS = [
  { range: '70% 이상', name: '원활', note: '팬데믹 이전 평시 수준', color: '#12B981', from: 70, to: 100 },
  { range: '55~70%',   name: '보통', note: '최근 몇 년간의 일반적 범위', color: '#3B82F6', from: 55, to: 70 },
  { range: '40~55%',   name: '지연', note: '공급망 차질이 체감되는 구간', color: '#F59E0B', from: 40, to: 55 },
  { range: '40% 미만', name: '심각', note: '2021~2022년 물류 대란 수준', color: '#C8102E', from: 0, to: 40 },
];

/** 순수 추가: 출처 아래 '지표 설명' 표(2열: 항목/설명). 정적 텍스트라 항상 표시. */
function renderSrTermsHtml() {
  const levels = SR_LEVELS.map((l) =>
    `<div class="sr-lv"><span class="icis-dot" style="background:${l.color}"></span>
      <b class="sr-lv__range">${escapeHtml(l.range)}</b>
      <span class="sr-lv__name">${escapeHtml(l.name)}</span>
      <span class="sr-lv__note">— ${escapeHtml(l.note)}</span></div>`).join('');
  const rows = SR_TERMS.map((t) =>
    `<tr><td class="sr-term__item">${escapeHtml(t.item)}</td><td>${escapeHtml(t.desc)}</td></tr>`);
  // '수준별 해석'은 '수치 읽는 법' 바로 다음(2번째)에 배치
  rows.splice(2, 0, `<tr><td class="sr-term__item">수준별 해석</td><td><div class="sr-lvs">${levels}</div></td></tr>`);
  return `<div class="sr-terms">
    <h3 class="subhead">지표 설명</h3>
    <div class="sr-term-wrap"><table class="sr-termtable">
      <thead><tr><th>항목</th><th>설명</th></tr></thead><tbody>${rows.join('')}</tbody>
    </table></div>
    <div class="sr-terms__ref">함께 보면 좋은 지표: 글로벌 컨테이너 운임지수(FBX) — 운임이 급등하는 국면에서는 정시성도 함께 악화되는 경향이 있다.</div>
  </div>`;
}

/** 순수 추가: 출처 아래 '다음 달 전망'(정시성). 예측 없으면 '' 반환(섹션 숨김).
 *  숫자는 백엔드 계산(_srForecast), 문장(summary/seasonal/yoy/caution)만 AI. */
function renderSrForecastHtml() {
  const fc = _srForecast;
  if (!fc) return '';
  const gen = fc.generated_at ? `<span class="sr-fc__gen">예측 생성 ${escapeHtml(fc.generated_at)}</span>` : '';
  const title = `<h3 class="subhead sr-fc__title">다음 달 전망 <span class="sr-fc__month">(${escapeHtml(fc.target_month || '')} 예측)</span>${gen}</h3>`;
  const dist = (fc.last_data_month && fc.months_ahead != null)
    ? `<div class="sr-fc__dist">최신 데이터 ${escapeHtml(fc.last_data_month)} 기준 · ${fc.months_ahead}개월 후 추정</div>` : '';
  const monthsTxt = (fc.months_ahead != null) ? (fc.months_ahead + '개월') : '수개월';
  const disc = `<div class="sr-fc__disc">최신 데이터로부터 ${monthsTxt} 후를 추정한 값으로, 과거 계절 패턴에 주로 의존합니다. 예측 거리가 멀수록 오차가 커지며, 기상·파업·항만 혼잡·지정학적 요인 등 외부 변수는 반영되지 않았습니다.</div>`;
  if (fc.forecast_status === 'insufficient') {
    return `<div class="sr-fc">${title}${dist}
      <div class="sr-fc__na">데이터 부족 <span class="sr-fc__reason">(${escapeHtml(fc.reason || '')})</span></div>
      ${disc}</div>`;
  }
  const rcls = fc.risk === '상방' ? 'up' : (fc.risk === '하방' ? 'down' : 'flat');
  const dcls = (v) => (v == null ? 'flat' : (v > 0 ? 'up' : (v < 0 ? 'down' : 'flat')));
  const pp = (v) => (v == null ? '— ' : `${v > 0 ? '▲' : (v < 0 ? '▼' : '–')} ${Math.abs(v).toFixed(1)}%p`);
  const deltaLabel = escapeHtml(fc.delta_label || '직전 실측 대비');
  const path = (Array.isArray(fc.path) && fc.path.length)
    ? `<div class="sr-fc__path">${fc.path.map((p) => `${escapeHtml(p.label)} ${Number(p.v).toFixed(1)}`).join(' → ')} <span class="sr-fc__path-tag">(추정)</span></div>` : '';
  const ai = [
    fc.summary ? `<div class="sr-fc__ai">${escapeHtml(fc.summary)}</div>` : '',
    fc.seasonal_txt ? `<div class="sr-fc__ai"><b>계절 패턴</b> ${escapeHtml(fc.seasonal_txt)}</div>` : '',
    fc.yoy_txt ? `<div class="sr-fc__ai"><b>전년 대비</b> ${escapeHtml(fc.yoy_txt)}</div>` : '',
  ].join('');
  return `<div class="sr-fc">${title}${dist}
    <div class="sr-fc__row">
      <div class="sr-fc__big">${Number(fc.predict).toFixed(1)}<span class="sr-fc__pct">%</span>
        <span class="sr-fc__risk ${rcls}">${escapeHtml(fc.risk)}</span></div>
      <div class="sr-fc__cmps">
        <span class="sr-fc__cmp ${dcls(fc.delta_pp)}">${deltaLabel} ${pp(fc.delta_pp)}</span>
        <span class="sr-fc__cmp ${dcls(fc.yoy_pp)}">전년 동월 대비 ${pp(fc.yoy_pp)}</span>
        <span class="sr-fc__ci">신뢰구간 ${Number(fc.ci_low).toFixed(1)}% ~ ${Number(fc.ci_high).toFixed(1)}%</span>
      </div>
    </div>
    ${path}
    ${ai}
    ${fc.caution ? `<div class="sr-fc__caution">⚠ ${escapeHtml(fc.caution)}</div>` : ''}
    ${disc}
  </div>`;
}

/** 연도별 정시성(%) 선그래프 SVG (null 구간 선 끊김, 단일 연도 시 값 라벨) */
/** 수준별 해석(원활·보통·지연·심각)을 차트 배경에 옅은 가로 띠로 깐다.
 *  ★ 왜 필요한가: 아래 '지표 설명'의 수준 색이 연도 선 색과 값까지 똑같았다
 *    (원활 #12B981 = 2023 선, 보통 #3B82F6 = 2022 선, 지연 #F59E0B = 2024 선,
 *     심각 #C8102E = 2026 선). 같은 초록이 표에서는 '원활', 그래프에서는
 *    '2023년' 을 뜻하니 볼 때마다 헷갈렸다.
 *    색을 바꾸는 대신 그 색이 무엇인지 그래프에서 바로 보이게 한다 — 띠는
 *    y축 구간이고 선은 연도다. 아주 옅게 깔아 선을 가리지 않는다. */
function srBandsSvg(Y, padL, plotW, ymin, ymax) {
  const out = SR_LEVELS.map((z) => {
    const a = Math.max(z.from, ymin), b = Math.min(z.to, ymax);
    if (!(b > a)) return '';                       // 지금 y축 범위 밖
    const y1 = Y(b), y2 = Y(a);
    return '<rect x="' + padL + '" y="' + y1.toFixed(1) + '" width="' + plotW.toFixed(1)
      + '" height="' + Math.max(0, y2 - y1).toFixed(1) + '" fill="' + z.color
      + '" opacity=".055"/>';
  }).join('');
  return out ? '<g class="sr-bands" aria-hidden="true">' + out + '</g>' : '';
}

/* ★ '2021~2024 월평균' 점선은 뺐다 — 연도 비교 토글로 다른 해를 직접 겹쳐
     볼 수 있게 되면서 평균선이 하는 말이 겹쳤고, 선이 셋(해당 연도·비교 연도·
     평균)이 되면 회색 점선 둘(평균·추세 연장)이 서로 헷갈렸다.
     ※ 상단 '과거 4개년 평균' 요약 박스는 별개다(sriAvgAll). 그대로 둔다. */
function buildSrChart(months, series, ext) {
  const n = months.length;
  if (!n || !series.length) return '<div class="chart-empty">표시할 데이터가 없습니다.</div>';
  const single = series.length === 1;
  // 추세 연장은 그 해의 선이 화면에 있을 때만 그린다(2023년만 보는 화면에 2026년을 얹지 않는다)
  const extOn = (ext && series.some((s) => s.key === ext.year)) ? ext : null;
  const extColor = extOn ? (series.find((s) => s.key === extOn.year) || {}).color : null;

  const all = series.flatMap((s) => s.values).filter((v) => v != null)
    .concat(extOn ? extOn.band.flatMap((b) => [b.lo, b.hi]) : []);
  let ymin = Math.min(...all), ymax = Math.max(...all);
  const yp = (ymax - ymin) * 0.12 || 5; ymin = Math.max(0, ymin - yp); ymax = Math.min(100, ymax + yp);

  const W = VIZ_W, H = VIZ_H, padL = 40, padR = 16, padT = VIZ_PAD_T, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${Math.round(val)}%</text>`;
  }).join('');

  // 월 이름(Jan…)은 짧아 12개를 모두 넣어도 겹치지 않는다(간격 40px 기준)
  const xticks = vizTickIdx(n, plotW, 40).map((i) =>
    `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="middle" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(months[i])}</text>`).join('');

  const lines = series.map((s) => {
    let path = '', pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      const x = X(i), y = Y(v);
      path += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `; pen = true;
    });
    if (!path) return '';
    /* 비교로 얹은 해는 점선 + 가늘게 — 지금 고른 해가 무엇인지 헷갈리지 않게 */
    return `<path d="${path.trim()}" fill="none" stroke="${s.color}"
      stroke-width="${s.cmp ? 1.6 : 2.2}"${s.cmp ? ' stroke-dasharray="4 3" opacity=".8"' : ''}
      stroke-linejoin="round" stroke-linecap="round"/>`;
  }).join('');

  /* ── 위험 구간 음영 — 값이 SR_RISK_PCT 미만인 '달'을 세로 띠로 칠한다.
     ★ 배경의 가로 등급 띠(srBandsSvg)는 'y축 어느 높이가 위험인가'를,
       이 세로 띠는 '어느 달이 거기 들어갔나'를 말한다. 역할이 다르다.
     ★ 기준 연도(비교로 얹은 해 말고) 하나만 본다 — 두 해를 같이 칠하면
       어느 해 이야기인지 알 수 없다.
     ★★ '전체' 보기에서는 아예 칠하지 않는다. x축이 여러 해가 겹친 1~12월이라
       '이 달이 위험했다'가 어느 해 이야기인지 가리킬 수 없기 때문이다
       (그 화면에서는 배경의 가로 등급 띠가 같은 말을 대신한다). */
  const baseS = series.filter((x) => !x.cmp)[0] || series[0];
  const riskOn = series.filter((x) => !x.cmp).length === 1;
  const riskMonths = [];
  if (baseS && riskOn) {
    baseS.values.forEach((v, i) => {
      if (v != null && isFinite(v) && v < SR_RISK_PCT) riskMonths.push(i);
    });
  }
  const step = (n > 1) ? (X(1) - X(0)) : plotW;
  const riskBands = riskMonths.map((i) => {
    const x0 = Math.max(padL, X(i) - step / 2);
    const x1 = Math.min(padL + plotW, X(i) + step / 2);
    return `<rect class="sr-risk" x="${x0.toFixed(1)}" y="${padT}" width="${Math.max(0, x1 - x0).toFixed(1)}"
      height="${plotH}" fill="#C8102E" opacity=".10"/>`;
  }).join('');

  // ── ① 추세 연장: 마지막 관측월 다음 칸부터 그 해의 선을 이어 그린다 ──
  let extShapes = '';
  if (extOn) {
    /* ★ 연도 선 색(extColor)을 쓰지 않는다. 월평균이 회색 점선이라 2021 회색
       선을 늘릴 때 둘이 똑같아 보였고, 범례도 회색 점선 둘이라 구분이 안 됐다.
       추세 연장은 '실측이 아닌 선'이므로 어느 해든 같은 색(청록)으로 통일한다. */
    const c = 'var(--cyan)';
    const x0 = X(extOn.from.mi), y0 = Y(extOn.from.v);
    const up = [`${x0.toFixed(1)} ${y0.toFixed(1)}`], dn = [`${x0.toFixed(1)} ${y0.toFixed(1)}`];
    extOn.band.forEach((b) => {
      up.push(`${X(b.mi).toFixed(1)} ${Y(b.hi).toFixed(1)}`);
      dn.push(`${X(b.mi).toFixed(1)} ${Y(b.lo).toFixed(1)}`);
    });
    let d = `M${x0.toFixed(1)} ${y0.toFixed(1)} `;
    extOn.values.forEach((p) => { d += `L${X(p.mi).toFixed(1)} ${Y(p.v).toFixed(1)} `; });
    extShapes = `<path d="M${up.concat(dn.reverse()).join(' L')} Z" fill="${c}" opacity=".10"/>`
      + `<path d="${d.trim()}" fill="none" stroke="${c}" stroke-width="1.8"
          stroke-dasharray="4 3" stroke-linejoin="round" opacity=".85"/>`
      + `<line x1="${x0.toFixed(1)}" y1="${padT}" x2="${x0.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}"
          stroke="var(--muted)" stroke-width="1" stroke-dasharray="2 3" opacity=".5"/>`
      + `<text x="${(x0 + 4).toFixed(1)}" y="${(padT + 8).toFixed(1)}" font-size="7.5" font-weight="700"
          fill="var(--muted)" paint-order="stroke" stroke="var(--surface-1)" stroke-width="2.5">추세 연장</text>`;
  }

  const dots = series.map((s) => s.values.map((v, i) => v == null ? '' :
    `<circle cx="${X(i).toFixed(1)}" cy="${Y(v).toFixed(1)}" r="2" fill="${s.color}" stroke="var(--surface-1)" stroke-width="1"/>`).join('')).join('');

  /* 최고·최저 — 기준 연도만. 라벨은 평소 숨기고 마커에 올렸을 때만 보인다
     (스폰지 주원료 차트와 같은 규칙·같은 클래스). */
  let peaks = '';
  if (baseS) {
    const pk = iiPeaks(baseS.values);
    if (pk) {
      [['hi', '최고', -1], ['lo', '최저', 1]].forEach(([k, word, dir]) => {
        const i = pk[k], v = baseS.values[i];
        const x = X(i), y = Y(v);
        let ly = y + dir * 9;
        if (ly < padT + 7) ly = y + 11;
        if (ly > padT + plotH - 2) ly = y - 7;
        const anchor = (x < padL + 46) ? 'start' : ((x > padL + plotW - 46) ? 'end' : 'middle');
        const when = single ? (months[i] || (i + 1) + '월') : (baseS.key + ' ' + (months[i] || ''));
        peaks += `<g class="ii-mm" tabindex="0">`
          + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2" fill="none" stroke="${baseS.color}" stroke-width="1.6"/>`
          + `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.4" fill="${baseS.color}"/>`
          + `<text class="ii-mm__l" x="${x.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}"`
          + ` font-size="${VIZ_FS_LABEL}" font-weight="800" fill="${baseS.color}" paint-order="stroke"`
          + ` stroke="var(--surface-1)" stroke-width="2.8">${escapeHtml(word + ' ' + v.toFixed(1) + '% · ' + when)}</text>`
          + `</g>`;
      });
    }
  }

  // 값 라벨: 점이 VIZ_LABEL_MAX_PTS 이하인 단일 연도 보기(12개월)에서만 표시.
  // 여러 연도를 겹쳐 보는 경우는 라벨 없이 툴팁으로만 값을 보여준다.
  const labels = (single && n <= VIZ_LABEL_MAX_PTS) ? series[0].values.map((v, i) => {
    if (v == null) return '';
    const x = X(i), y = Y(v) - 6;
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-size="${VIZ_FS_LABEL}" font-weight="700" paint-order="stroke" stroke="var(--surface-1)" stroke-width="2.5" fill="${series[0].color}">${v.toFixed(1)}%</text>`;
  }).join('') : '';

  const legend = `<div class="viz-legend">${series.map((s) => `<span class="viz-legend__item"><span class="viz-legend__swatch" style="background:${s.color}"></span>${s.key}${s.cmp ? ' (비교)' : ''}</span>`).join('')}`
    + (extShapes ? `<span class="viz-legend__item sr-legend-ext"><span class="sr-legend-dash sr-legend-dash--ext"></span>추세 연장(추정)</span>` : '')
    /* ★ 기준을 코드에 숨기지 않는다 — 음영이 그려진 화면에는 그 기준을 같이 적는다 */
    + (riskBands ? `<span class="viz-legend__item sr-legend-risk"><span class="sr-legend-risk__sw"></span>빨간 음영 = 정시성 ${SR_RISK_PCT}% 미만</span>` : '')
    + `</div>`;
  _srChart = { months, series, base: baseS ? baseS.key : null,
    risk: riskMonths, geom: { X, Y, n, W, padL } };

  return `${legend}
    <svg class="viz-svg sr-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="해상 정시성">
      ${srBandsSvg(Y, padL, plotW, ymin, ymax)}${riskBands}
      ${grid}${xticks}${extShapes}${lines}${dots}${labels}${peaks}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="sr-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="sr-dots"></g>
      <rect class="sr-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
    </svg>`;
}

/** 크로스헤어 + 툴팁 (월 · 연도별 정시성 %) */
function wireSrChart() {
  const fig = document.querySelector('#materialRoot .sr-figure');
  const tip = document.getElementById('srTooltip');
  if (!fig || !tip || !_srChart) return;
  const svg = fig.querySelector('.sr-svg');
  if (!svg) return;
  const overlay = svg.querySelector('.sr-overlay');
  const cross = svg.querySelector('.sr-cross');
  const dots = svg.querySelector('.sr-dots');
  const c = _srChart, g = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  const move = (clientX, clientY) => {
    const rect = svg.getBoundingClientRect();
    const sx = (clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    let dh = '', rows = '';
    c.series.forEach((sr) => {
      const v = sr.values[i];
      if (v == null) return;
      dh += `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3.5" fill="${sr.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
      /* 전월비·전년동월비는 %p(퍼센트포인트) 차이다 — 둘 다 비율이라 나누지 않고 뺀다.
         1월의 전월은 전년 12월에서 찾는다. 해당 값이 없으면 '—'(지어내지 않는다). */
      const mom = srAt(sr.key, i - 1);
      const yoy = srAt(String(Number(sr.key) - 1), i);
      rows += `<div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${sr.color}"></span>`
        + `<span>${sr.key}${sr.cmp ? ' (비교)' : ''}</span>`
        + `<span class="viz-tt-val">${v.toFixed(1)}%`
        + `<span class="sr-tt-d">전월 <b class="${iiCls(mom == null ? null : v - mom)}">${sriPp(mom == null ? null : v - mom)}</b></span>`
        + `<span class="sr-tt-d">전년동월 <b class="${iiCls(yoy == null ? null : v - yoy)}">${sriPp(yoy == null ? null : v - yoy)}</b></span>`
        + `</span></div>`;
    });
    if (!rows) { clear(); return; }
    dots.innerHTML = dh;
    const risky = (c.risk || []).indexOf(i) >= 0;
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.months[i])}`
      + (risky ? `<span class="sr-tt-risk">${SR_RISK_PCT}% 미만</span>` : '') + `</div>${rows}`;
    const fr = fig.getBoundingClientRect();
    let left = clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  };
  overlay.addEventListener('mousemove', (evt) => move(evt.clientX, evt.clientY));
  overlay.addEventListener('mouseleave', clear);
  // 모바일: 탭·드래그로도 값이 뜨고, 손을 떼도 남는다(다른 곳을 터치하면 닫힌다)
  overlay.addEventListener('touchstart', (evt) => {
    const t = evt.touches[0]; if (t) move(t.clientX, t.clientY);
  }, { passive: true });
  overlay.addEventListener('touchmove', (evt) => {
    const t = evt.touches[0]; if (t) move(t.clientX, t.clientY);
  }, { passive: true });

  // 연도 비교 토글 — 체크하면 선택창이 생기고, 고르면 그 해를 점선으로 얹는다
  fig.addEventListener('change', (e) => {
    const t = e.target;
    if (t.classList && t.classList.contains('sr-cmp__chk')) {
      const yrs = Object.keys((_srData && _srData.years) || {}).sort().filter((y) => y !== _srYear);
      _srCmp = t.checked ? (yrs[yrs.length - 1] || null) : null;
      renderMaterial();
    } else if (t.classList && t.classList.contains('sr-cmp__sel')) {
      _srCmp = t.value;
      renderMaterial();
    }
  });
}

/** 연·월 칸의 값 — 1월의 '전월'(i=-1)은 전년 12월에서 찾는다. 없으면 null. */
function srAt(year, mi) {
  let y = Number(year), i = mi;
  if (!isFinite(y)) return null;
  if (i < 0) { y -= 1; i += 12; }
  if (i > 11) { y += 1; i -= 12; }
  const arr = (_srData && _srData.years && _srData.years[String(y)]) || null;
  if (!arr) return null;
  const v = arr[i];
  return (v == null || !isFinite(v)) ? null : Number(v);
}

/* ── 국제유가 (PETRONET 일일국제원유가격) ─────────────────────────────────
   실제 조회 페이지와 같은 순서로 조작한다: 기준선택 → 기간 → 제품 → [조회].

   ★ [조회]를 누르기 전에는 결과가 바뀌지 않는다. 조건은 _ocForm 에 쌓이고,
     [조회]가 그것을 _ocQuery 로 확정할 때만 표·그래프를 다시 그린다(실제 사이트와 동일).
   ★ 서버를 다시 부르지 않는다. 기준별 전 구간을 미리 받아 두고(oil_crude.py)
     여기서 자른다 — PETRONET 은 브라우저에서 직접 부를 수 없다(CORS).
   ★ 요약행(전일비·전주비·전월동일비·전년동일비)은 '보이는 구간'이 아니라
     '받아둔 전 구간'에서 찾아 계산한다. 전년동일비는 1년 전 값을 봐야 해서다.
     계산 규칙은 PETRONET 이 스스로 계산해 준 값과 대조해 확정했다(oil_crude.py 주석). */
const OC_COLORS = { dubai: '#C8102E', brent: '#3B82F6', wti: '#F59E0B', oman: '#12B981' };
const OC_TERMS = [['y', '년'], ['m', '월'], ['w', '주'], ['d', '일']];
// 체크박스 라벨 옆에 붙일 짧은 설명 — 어느 지역 기준 유종인지 그 자리에서 읽히게.
// ★ 조회 조건의 체크박스에만 쓴다. 표 머리·범례·CSV 는 payload 의 series.label
//   (Dubai / Brent(ICE) …)을 그대로 써야 하므로 그쪽은 건드리지 않는다.
const OC_ORIGIN = {
  dubai: '두바이유 · 중동 기준',
  brent: '브렌트유 · 유럽/국제유가 기준',
  wti: '서부텍사스유 · 미국 기준',
  oman: '오만유 · 중동 기준',
};
// 기준별 기본 조회 폭(개월). 표가 한눈에 들어오는 크기로 연다.
const OC_DEFAULT_SPAN = { y: null, m: 12, w: 3, d: 1 };

let _ocData = null;     // sections.oil_crude — {series, terms:{y,m,w,d}, unit, ...}
let _ocForm = null;     // 사용자가 만지는 중인 조건 {term, y0,m0,y1,m1, on:Set}
let _ocQuery = null;    // [조회]로 확정된 조건 — 결과는 이것만 본다
let _ocView = 'table';  // 'table' | 'chart'
let _oilChart = null;   // 차트 크로스헤어·툴팁 상태

/** 기준(term) 블록. 없으면 null */
function ocTerm(t) {
  const d = _ocData;
  return (d && !d.error && d.terms && d.terms[t]) || null;
}

/** period → 'YYYY'(년) 또는 'YYYY-MM'(그 외). 기간 필터의 비교 키다. */
function ocYm(period, term) {
  return term === 'y' ? String(period).slice(0, 4) : String(period).slice(0, 7);
}

/** period → 표에 찍을 라벨 */
function ocLabel(period, term) {
  const p = String(period);
  if (term === 'y') return p + '년';
  if (term === 'm') return p.slice(0, 4) + '년 ' + p.slice(5, 7) + '월';
  if (term === 'w') return p.slice(0, 4) + '년 ' + p.slice(5, 7) + '월 ' + p.split('W')[1] + '주';
  return p.slice(0, 4) + '년 ' + p.slice(5, 7) + '월 ' + p.slice(8, 10) + '일';
}

/** 기준의 rows 에 등장하는 연도 목록(오름차순) */
function ocYears(term) {
  const t = ocTerm(term);
  if (!t) return [];
  const s = new Set(t.rows.map((r) => String(r.period).slice(0, 4)));
  return Array.from(s).sort();
}

/** 그 기준의 기본 기간 — 마지막 데이터에서 OC_DEFAULT_SPAN 만큼 거슬러 연다. */
function ocDefaultSpan(term) {
  const t = ocTerm(term);
  if (!t || !t.rows.length) return null;
  const last = t.rows[t.rows.length - 1].period, first = t.rows[0].period;
  if (term === 'y') return { y0: first.slice(0, 4), m0: '01', y1: last.slice(0, 4), m1: '12' };
  const y1 = Number(last.slice(0, 4)), m1 = Number(last.slice(5, 7));
  const span = OC_DEFAULT_SPAN[term] || 12;
  let y0 = y1, m0 = m1 - span + 1;
  while (m0 <= 0) { y0 -= 1; m0 += 12; }
  const fy = Number(first.slice(0, 4)), fm = Number(first.slice(5, 7));
  if (y0 < fy || (y0 === fy && m0 < fm)) { y0 = fy; m0 = fm; }
  const p2 = (n) => String(n).padStart(2, '0');
  return { y0: String(y0), m0: p2(m0), y1: String(y1), m1: p2(m1) };
}

/** 최초/기준변경 시의 조회 조건 */
function ocFormFor(term, keepOn) {
  const sp = ocDefaultSpan(term) || { y0: '', m0: '01', y1: '', m1: '12' };
  const on = keepOn || new Set((_ocData && _ocData.default_on) || []);
  return { term: term, y0: sp.y0, m0: sp.m0, y1: sp.y1, m1: sp.m1, on: on };
}

/** 조건에 맞는 행만 자른다(기간). 유종은 표·차트에서 고른다. */
function ocWindow(q) {
  const t = ocTerm(q.term);
  if (!t) return [];
  const a = q.term === 'y' ? q.y0 : q.y0 + '-' + q.m0;
  const b = q.term === 'y' ? q.y1 : q.y1 + '-' + q.m1;
  const lo = a <= b ? a : b, hi = a <= b ? b : a;   // 거꾸로 골라도 동작하게
  return t.rows.filter((r) => {
    const k = ocYm(r.period, q.term);
    return k >= lo && k <= hi;
  });
}

/** 켜진 유종 목록 [{key,label,color}] (payload 순서 유지) */
function ocOnSeries(q) {
  const d = _ocData;
  if (!d || d.error) return [];
  return (d.series || []).filter((s) => q.on.has(s.key))
    .map((s) => ({ key: s.key, label: s.label, color: OC_COLORS[s.key] || 'var(--slate)' }));
}

/* ── 요약행 계산 ───────────────────────────────────────────────────────────
   ★ 비교 대상은 '받아둔 전 구간(all)'에서 찾는다 — 조회 창 밖의 과거를 봐야 한다.
   ★ 규칙은 PETRONET 이 계산해 준 값과 대조해 확정했다(14개 중 13개 정확히 일치.
     남은 1개는 일별 초장기 구간의 '평균'인데, 월별 표로 교차검증한 결과
     PETRONET 쪽이 틀렸다 — oil_crude.py 주석 참고).
       일 : 전일비=직전 행 · 전주비=7일 전 · 전월동일비=1개월 전 · 전년동일비=1년 전
            (휴장일이면 그 이전 영업일로 내려 잡는다)
       월 : 전월비=직전 행 · 전년동월비=1년 전 같은 달
       주 : 전주비=직전 행 · 전월동주비=4주 전 · 전년동주비=1년 전 같은 월·같은 주차
       년 : 전년비=직전 행
       평균: 조회 구간 전체 평균 */

/** 'YYYY-MM-DD' 를 y년 m개월 d일 만큼 옮긴다(월말 보정 포함) */
function ocShift(iso, dy, dm, dd) {
  const Y = Number(iso.slice(0, 4)), M = Number(iso.slice(5, 7)), D = Number(iso.slice(8, 10));
  let yy = Y + (dy || 0), mm = M + (dm || 0);
  yy += Math.floor((mm - 1) / 12);
  mm = ((mm - 1) % 12 + 12) % 12 + 1;
  const dim = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const t = new Date(Date.UTC(yy, mm - 1, Math.min(D, dim)));
  t.setUTCDate(t.getUTCDate() + (dd || 0));
  return t.toISOString().slice(0, 10);
}

/** period <= target 인 마지막 행(휴장일이면 그 이전 영업일). 없으면 null */
function ocAtOrBefore(rows, target) {
  let hit = null;
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].period <= target) hit = rows[i]; else break;
  }
  return hit;
}

/** 표 아래에 붙일 요약행 [{label, vals:{key:값}, kind}] */
function ocSummaryRows(q, win) {
  const t = ocTerm(q.term);
  if (!t || !win.length) return [];
  const all = t.rows, last = win[win.length - 1];
  const i = all.indexOf(last);
  const keys = ocOnSeries(q).map((s) => s.key);
  const back = (n) => ((i - n >= 0) ? all[i - n] : null);
  const find = (p) => all.filter((r) => r.period === p)[0] || null;
  const out = [];
  const push = (label, prev) => {
    const vals = {};
    keys.forEach((k) => {
      vals[k] = (!prev || last[k] == null || prev[k] == null)
        ? null : Math.round((last[k] - prev[k]) * 100) / 100;
    });
    out.push({ label: label, vals: vals, kind: 'delta' });
  };
  const p = String(last.period);
  if (q.term === 'd') {
    push('전일비', back(1));
    push('전주비', ocAtOrBefore(all, ocShift(p, 0, 0, -7)));
    push('전월동일비', ocAtOrBefore(all, ocShift(p, 0, -1, 0)));
    push('전년동일비', ocAtOrBefore(all, ocShift(p, -1, 0, 0)));
  } else if (q.term === 'm') {
    push('전월비', back(1));
    push('전년동월비', find((Number(p.slice(0, 4)) - 1) + '-' + p.slice(5, 7)));
  } else if (q.term === 'w') {
    push('전주비', back(1));
    push('전월동주비', back(4));
    push('전년동주비', find((Number(p.slice(0, 4)) - 1) + '-' + p.slice(5, 7) + '-W' + p.split('W')[1]));
  } else {
    push('전년비', back(1));
  }
  const avg = {};
  keys.forEach((k) => {
    const v = win.map((r) => r[k]).filter((x) => x != null);
    avg[k] = v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : null;
  });
  out.push({ label: '평균', vals: avg, kind: 'avg' });
  return out;
}

/* ── 조회 조건 UI ─────────────────────────────────────────────────────── */

function ocNum(v) {
  return (v == null) ? '-' : Number(v).toFixed(2);
}

/** 기준선택 · 기간 · 제품 · [조회] */
function ocControlsHtml() {
  const f = _ocForm;
  if (!f) return '';
  const years = ocYears(f.term);
  const sel = (name, val, opts) => '<select class="oc-sel" data-oc="' + name + '">'
    + opts.map((o) => '<option value="' + escapeHtml(o[0]) + '"'
      + (String(o[0]) === String(val) ? ' selected' : '') + '>' + escapeHtml(o[1]) + '</option>').join('')
    + '</select>';
  const yOpts = years.map((y) => [y, y + '년']);
  const mOpts = Array.from({ length: 12 }, (_, i) => {
    const v = String(i + 1).padStart(2, '0');
    return [v, v + '월'];
  });
  const showM = f.term !== 'y';   // 년 기준은 월을 고르지 않는다

  const terms = OC_TERMS.map((t) => '<label class="oc-radio">'
    + '<input type="radio" name="ocTerm" value="' + t[0] + '"'
    + (f.term === t[0] ? ' checked' : '') + '>' + escapeHtml(t[1]) + '</label>').join('');

  const prods = ((_ocData && _ocData.series) || []).map((s) => '<label class="oc-check oc-check--origin">'
    + '<input type="checkbox" data-oc-prod="' + escapeHtml(s.key) + '"'
    + (f.on.has(s.key) ? ' checked' : '') + '>'
    + '<span class="oc-swatch" style="background:' + (OC_COLORS[s.key] || 'var(--slate)') + '"></span>'
    + '<span class="oc-name">' + escapeHtml(s.label) + '</span>'
    + (OC_ORIGIN[s.key] ? '<span class="oc-note">(' + escapeHtml(OC_ORIGIN[s.key]) + ')</span>' : '')
    + '</label>').join('');

  return '<div class="oc-form">'
    + '<div class="oc-row"><span class="oc-lab">기준선택</span>'
    + '<div class="oc-ctl">' + terms + '</div></div>'
    + '<div class="oc-row"><span class="oc-lab">기간</span><div class="oc-ctl">'
    + sel('y0', f.y0, yOpts) + (showM ? sel('m0', f.m0, mOpts) : '')
    + '<span class="oc-tilde">~</span>'
    + sel('y1', f.y1, yOpts) + (showM ? sel('m1', f.m1, mOpts) : '')
    + '</div></div>'
    + '<div class="oc-row"><span class="oc-lab">제품</span>'
    + '<div class="oc-ctl">' + prods + '</div></div>'
    + '<div class="oc-row oc-row--go"><span class="oc-lab"></span>'
    + '<div class="oc-ctl"><button type="button" class="oc-go">조회</button></div></div>'
    + '</div>';
}

/* ── 결과: 표 ─────────────────────────────────────────────────────────── */

/** 조회 구간 표시 — '2026년 08월 17일 ~ 2026년 08월 24일' */
function ocSpanText(q, win) {
  if (!win.length) return '';
  return ocLabel(win[0].period, q.term) + ' ~ ' + ocLabel(win[win.length - 1].period, q.term);
}

function ocTableHtml(q, win) {
  const ser = ocOnSeries(q);
  if (!ser.length) return '<div class="chart-empty">제품을 하나 이상 선택하고 [조회]를 누르세요.</div>';
  if (!win.length) return '<div class="chart-empty">선택한 기간에 데이터가 없습니다.</div>';
  // 열별 최소·최대(데이터 행만) — 요약행은 하이라이트 대상이 아니다
  const ext = {};
  ser.forEach((s) => {
    const v = win.map((r) => r[s.key]).filter((x) => x != null);
    ext[s.key] = v.length ? { lo: Math.min.apply(null, v), hi: Math.max.apply(null, v) } : null;
  });
  const head = '<tr><th class="oc-th-p">' + escapeHtml(ocTerm(q.term).label) + '</th>'
    + ser.map((s) => '<th><span class="oc-swatch" style="background:' + s.color + '"></span>'
      + escapeHtml(s.label) + '</th>').join('') + '</tr>';
  const body = win.map((r) => '<tr><td class="oc-td-p">' + escapeHtml(ocLabel(r.period, q.term)) + '</td>'
    + ser.map((s) => {
      const v = r[s.key], e = ext[s.key];
      let cls = '';
      if (v != null && e) {
        if (v === e.lo && e.lo !== e.hi) cls = ' oc-min';
        else if (v === e.hi && e.lo !== e.hi) cls = ' oc-max';
      }
      return '<td class="oc-num' + cls + '">' + ocNum(v) + '</td>';
    }).join('') + '</tr>').join('');
  const sums = ocSummaryRows(q, win).map((s) => '<tr class="oc-sum oc-sum--' + s.kind + '">'
    + '<td class="oc-td-p">' + escapeHtml(s.label) + '</td>'
    + ser.map((x) => {
      const v = s.vals[x.key];
      const sign = (s.kind === 'delta' && v != null && v > 0) ? '+' : '';
      const cls = (s.kind !== 'delta' || v == null) ? '' : (v > 0 ? ' oc-up' : (v < 0 ? ' oc-down' : ''));
      return '<td class="oc-num' + cls + '">' + (v == null ? '-' : sign + ocNum(v)) + '</td>';
    }).join('') + '</tr>').join('');
  return '<div class="oc-tablewrap"><table class="oc-table">'
    + '<thead>' + head + '</thead><tbody>' + body + sums + '</tbody></table></div>';
}

/* ── 결과: 내보내기 ───────────────────────────────────────────────────── */

/** 표를 [[셀,...],...] 로 — csv·엑셀·인쇄가 같은 원본을 쓴다 */
function ocMatrix(q, win) {
  const ser = ocOnSeries(q);
  const rows = [[ocTerm(q.term).label].concat(ser.map((s) => s.label))];
  win.forEach((r) => rows.push([ocLabel(r.period, q.term)].concat(ser.map((s) => ocNum(r[s.key])))));
  ocSummaryRows(q, win).forEach((s) => rows.push([s.label].concat(ser.map((x) => {
    const v = s.vals[x.key];
    return v == null ? '-' : ((s.kind === 'delta' && v > 0 ? '+' : '') + ocNum(v));
  }))));
  return rows;
}

/** Blob 을 파일로 내려받기 */
function ocSave(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ocFileName(q, ext) {
  return '국제유가_' + ocTerm(q.term).label + '_' + String(q.y0) + (q.term === 'y' ? '' : q.m0)
    + '-' + String(q.y1) + (q.term === 'y' ? '' : q.m1) + '.' + ext;
}

/** 저장 버튼 툴팁 — 받는 파일이 무엇인지 미리 알려 준다. */
const NOTE_EXPORT = 'CSV 파일로 내려받습니다 — 엑셀에서 바로 열립니다';

function ocExportCsv(q, win) {
  const csv = ocMatrix(q, win)
    .map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(',')).join('\r\n');
  // BOM 을 붙여야 엑셀에서 한글이 깨지지 않는다
  ocSave(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' }), ocFileName(q, 'csv'));
}

function ocExportXls(q, win) {
  const rows = ocMatrix(q, win);
  const tbl = '<table border="1">' + rows.map((r, i) => '<tr>'
    + r.map((c) => (i ? '<td>' : '<th>') + escapeHtml(c) + (i ? '</td>' : '</th>')).join('')
    + '</tr>').join('') + '</table>';
  const html = '<html><head><meta charset="utf-8"></head><body>'
    + '<h3>국제유가 (PETRONET 일일국제원유가격) · ' + escapeHtml(ocSpanText(q, win))
    + ' · 단위 ' + escapeHtml((_ocData && _ocData.unit) || '$/배럴') + '</h3>'
    + tbl + '</body></html>';
  ocSave(new Blob(['﻿' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
    ocFileName(q, 'xls'));
}

function ocPrint(q, win) {
  const rows = ocMatrix(q, win);
  const tbl = '<table>' + rows.map((r, i) => '<tr>'
    + r.map((c) => (i ? '<td>' : '<th>') + escapeHtml(c) + (i ? '</td>' : '</th>')).join('')
    + '</tr>').join('') + '</table>';
  const w = window.open('', '_blank');
  if (!w) { window.alert('팝업이 차단되어 인쇄 창을 열지 못했습니다.'); return; }
  w.document.write('<html><head><meta charset="utf-8"><title>국제유가 (PETRONET)</title>'
    + '<style>body{font-family:sans-serif;padding:20px}h3{margin:0 0 4px}'
    + 'p{margin:0 0 12px;color:#555;font-size:12px}'
    + 'table{border-collapse:collapse;font-size:12px}'
    + 'th,td{border:1px solid #999;padding:4px 8px;text-align:right}'
    + 'th:first-child,td:first-child{text-align:left}</style></head><body>'
    + '<h3>국제유가 (PETRONET 일일국제원유가격)</h3>'
    + '<p>' + escapeHtml(ocSpanText(q, win)) + ' · 단위 '
    + escapeHtml((_ocData && _ocData.unit) || '$/배럴') + ' · 출처 한국석유공사 PETRONET</p>'
    + tbl + '</body></html>');
  w.document.close();
  w.focus();
  w.print();
}

/* ══ 국제유가 인사이트 대시보드 ═══════════════════════════════════════════
   상단 요약 3분할 → ① 구간 설명 → ② 변동요인 4카드 → ③ 시나리오 표
   → ④ 시사점 3카드 → 하단 인사이트
   ★ 조회 조건(기준·기간·제품)은 건드리지 않는다. 다만 ①의 구간 강조와
     하단 인사이트는 '지금 조회된 창'에 맞춰 다시 계산된다.
   ★★ 시나리오 수치는 통계 모델이 아니다. 최근 변동성으로 잡은 범위이며
     화면에 '추정치'라고 적는다. */
const OIL_DATA_URL = 'public/data/oil-insights.json';
let _oilIns = null;

const OIL_FC_MONTHS = 3;     // 전망 지평(개월)
const OIL_VOL_WIN = 6;       // 변동성을 재는 창(개월)
const OIL_BASE_KEY = 'dubai';  // 기간별 상승률·시나리오의 기준 유종

async function fetchOilInsights() {
  try {
    const res = await fetch(OIL_DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _oilIns = d;
  } catch (e) {
    _oilIns = null;
    console.warn('[oil-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 월별 [{k:'YYYY-MM', v}] — 유종 하나. 없으면 [] */
function oilMonthly(key) {
  const rows = (_ocData && _ocData.terms && _ocData.terms.m && _ocData.terms.m.rows) || [];
  return rows.map((r) => ({ k: r.period, v: r[key] })).filter((x) => x.v != null && isFinite(x.v));
}

/** n개월 전 대비 변화율(%). 관측이 모자라면 null */
function oilBack(pts, n) {
  if (pts.length <= n) return null;
  const last = pts[pts.length - 1].v, prev = pts[pts.length - 1 - n].v;
  return prev ? ((last - prev) / prev) * 100 : null;
}

/** 연초(1월) 대비 변화율(%). 없으면 null */
function oilYtd(pts) {
  if (!pts.length) return null;
  const y = pts[pts.length - 1].k.slice(0, 4);
  const jan = pts.find((p) => p.k === y + '-01');
  if (!jan || !jan.v) return null;
  return ((pts[pts.length - 1].v - jan.v) / jan.v) * 100;
}

/** 3개월 전망 — 최근 12개월 추세 + 최근 OIL_VOL_WIN 개월 변동성. 못 내면 null */
function oilForecast(pts) {
  if (pts.length < 8) return null;
  const xs = pts.slice(-12).map((p) => p.v), n = xs.length;
  const xm = (n - 1) / 2, ym = xs.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  xs.forEach((y, i) => { num += (i - xm) * (y - ym); den += (i - xm) * (i - xm); });
  if (!den) return null;
  const slope = num / den, base = xs[n - 1];
  const w = pts.slice(-(OIL_VOL_WIN + 1)).map((p) => p.v);
  const r = [];
  for (let i = 1; i < w.length; i += 1) if (w[i - 1] > 0 && w[i] > 0) r.push(Math.log(w[i] / w[i - 1]));
  if (r.length < 3) return null;
  const rm = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - rm) * (b - rm), 0) / (r.length - 1));
  const sd3 = sd * Math.sqrt(OIL_FC_MONTHS);
  const med = Math.max(0, base + slope * OIL_FC_MONTHS);
  const chg = base ? ((med - base) / base) * 100 : 0;
  return {
    base: base, med: med, sd3: sd3 * 100,
    up: [base * Math.exp(sd3 * 0.5), base * Math.exp(sd3)],
    mid: [Math.min(base, med) * Math.exp(-sd3 * 0.35), Math.max(base, med) * Math.exp(sd3 * 0.35)],
    dn: [base * Math.exp(-sd3), base * Math.exp(-sd3 * 0.5)],
    chgPct: chg, dir: (chg > 3 ? 'up' : (chg < -3 ? 'down' : 'flat')),
    from: pts[Math.max(0, pts.length - 12)].k, to: pts[pts.length - 1].k,
  };
}

function oilUsd(v, digits) {
  return (v == null || !isFinite(v)) ? '—'
    : '$' + Number(v).toLocaleString('en-US', { minimumFractionDigits: digits == null ? 1 : digits,
      maximumFractionDigits: digits == null ? 1 : digits });
}

/* ── 상단 요약 3분할 ────────────────────────────────────────────────────── */
function oilSummary3() {
  if (!_ocData || _ocData.error) return '';
  // 표기 순서는 Brent → Dubai → WTI 로 고정한다(자료의 배열 순서와 무관하게)
  const OIL_SUM_ORDER = ['brent', 'dubai', 'wti'];
  const series = OIL_SUM_ORDER.map((k) => (_ocData.series || []).find((x) => x.key === k)).filter(Boolean);
  const basePts = oilMonthly(OIL_BASE_KEY);
  if (!series.length || !basePts.length) return '';
  const asOf = basePts[basePts.length - 1].k;

  // ① 최근가 — 유종별 최근 월값 + 전월비
  const prices = series.map((s) => {
    const p = oilMonthly(s.key);
    if (!p.length) return '';
    const mom = oilBack(p, 1);
    const v = p[p.length - 1].v;
    const krw = krwOf(v, '배럴');
    return `<div class="oil-s__row"><span class="oil-s__k">${escapeHtml(s.label)}</span>
      <span class="oil-s__v">${oilUsd(v, 2)}${krw
        ? `<span class="oil-s__krw">${escapeHtml(krw)}</span>` : ''}</span>
      <span class="oil-s__d">${matBadge(mom)}</span></div>`;
  }).join('');

  // ② 기간별 상승률 — 기준 유종 하나로
  const baseLabel = ((_ocData.series || []).find((s) => s.key === OIL_BASE_KEY) || {}).label || 'Dubai';
  const rets = [['3개월', oilBack(basePts, 3)], ['6개월', oilBack(basePts, 6)], ['연초 대비', oilYtd(basePts)]]
    .map(([k, v]) => `<div class="oil-s__row"><span class="oil-s__k">${escapeHtml(k)}</span>
      <span class="oil-s__d">${matBadge(v)}</span></div>`).join('');

  // ③ 인사이트 — 첫 줄은 실데이터에서 만들고, 나머지는 JSON 문구를 쓴다
  const auto = oilAutoBullet(basePts);
  const more = ((_oilIns && _oilIns.bullets) || []).map((b) =>
    `<li>${escapeHtml(b)}</li>`).join('');
  const bullets = (auto ? `<li>${escapeHtml(auto)}</li>` : '') + more;

  return `<div class="oil-s3">
    <div class="oil-s"><div class="oil-s__h">최근가 <i>${escapeHtml(asOf)} 기준</i></div>${prices}</div>
    <div class="oil-s"><div class="oil-s__h">기간별 상승률 <i>${escapeHtml(baseLabel)} 기준</i></div>${rets}</div>
    <div class="oil-s"><div class="oil-s__h">주요 인사이트</div>
      <ul class="oil-s__ul">${bullets}</ul></div>
  </div>`;
}

/** 최근 흐름 한 줄 — 최고점·저점·현재 방향을 실제 월에서 뽑아 문장으로 만든다.
 *  ★ 원인은 말하지 않는다. 언제 오르고 언제 내렸는지만 적는다. */
function oilAutoBullet(pts) {
  const w = pts.slice(-14);
  if (w.length < 6) return null;
  let hi = 0, lo = 0;
  w.forEach((p, i) => { if (p.v > w[hi].v) hi = i; });
  for (let i = hi; i < w.length; i += 1) if (w[i].v < w[lo].v || lo < hi) { if (w[i].v <= w[lo < hi ? i : lo].v || lo < hi) lo = i; }
  // hi 이후 최저점을 다시 정확히 찾는다
  lo = hi;
  for (let i = hi; i < w.length; i += 1) if (w[i].v < w[lo].v) lo = i;
  const mo = (k) => String(Number(k.slice(5, 7))) + '월';
  const last = w[w.length - 1], dir = last.v > w[lo].v * 1.02 ? '재상승' : (last.v < w[lo].v * 0.98 ? '추가 하락' : '보합');
  const parts = [mo(w[hi].k) + ' 고점 ' + oilUsd(w[hi].v, 0)];
  if (lo > hi) parts.push(mo(w[lo].k) + '까지 조정 ' + oilUsd(w[lo].v, 0));
  if (lo < w.length - 1) parts.push(mo(last.k) + ' ' + dir + ' ' + oilUsd(last.v, 0));
  return parts.join(' → ') + ' 흐름';
}

/* ── ① 구간 설명 (조회 창에 맞춰 강조/흐림) ────────────────────────────── */
/** 구간 카드 패널. 원유·석유제품 두 카드가 같은 모양을 쓴다.
 *  eras: 구간표 · bands: 지금 차트에 실제로 그려진 구간 · title: 소제목 */
function oilErasPanel(eras, bands, title) {
  if (!eras || !eras.length) return '';
  // 차트에 음영이 그려진 구간이 곧 '지금 보이는 구간'이다 — 같은 계산을 다시 하지 않는다.
  const drawn = new Set((bands || []).map((b) => b.idx));
  const cards = eras.map((e, i) => {
    // 음영을 그릴 수 있으면 그 결과를 그대로 따르고(둘이 어긋나지 않게),
    // 그릴 수 없으면(연도 기준) 어느 구간이 걸리는지 가릴 근거가 없으므로 흐리게 하지 않는다.
    const shown = drawn.size ? drawn.has(i) : true;
    return `<div class="xsii-era${shown ? '' : ' is-off'}" data-era="${i}"
        style="--xe:${oilToneOf(e)}">
      <div class="xsii-era__span">${escapeHtml(e.span)}</div>
      <div class="xsii-era__title">${escapeHtml(e.title || '')}</div>
      <p class="xsii-era__detail">${escapeHtml(e.detail || '')}</p>
    </div>`;
  }).join('');
  const note = (bands && bands.length)
    ? '차트의 같은 색 음영이 이 구간입니다. 카드에 마우스를 올리면 차트에서 그 구간이 진해집니다.'
    : '연도 기준으로 보면 구간(월 단위)을 차트에 표시할 수 없어 음영을 그리지 않습니다.';
  return `<div class="ii-panel">
    ${''/* ★ 번호(①)를 뗀다 — ②③④(변동요인·전망·시사점)가 없어졌다. */}
    <h3 class="subhead ii-h">${escapeHtml(title)}</h3>
    <div class="ii-cap">${escapeHtml(note)} 구간 구분과 설명은 참고용입니다.</div>
    <div class="xsii-eras oil-eras">${cards}</div>
  </div>`;
}

/** 원유 카드용 — 예전 호출부를 그대로 두기 위한 얇은 껍데기 */
function oilEras(bands) {
  const eras = (_oilIns && Array.isArray(_oilIns.eras)) ? _oilIns.eras : [];
  return oilErasPanel(eras, bands, '주요 원유 가격 추이 및 핵심 이벤트');
}

/* ── ② 변동요인 4카드 ──────────────────────────────────────────────────── */
function oilFactors() {
  const list = (_oilIns && Array.isArray(_oilIns.factors)) ? _oilIns.factors : [];
  if (!list.length) return '';
  const cards = list.map((f) => `<div class="sr-fac sr-fac--${escapeHtml(f.level || 'mid')}">
      <div class="sr-fac__top">
        <span class="sr-fac__ico" aria-hidden="true">${escapeHtml(f.icon || '•')}</span>
        <span class="sr-fac__title">${escapeHtml(f.title || '')}</span>
      </div>
      <div class="xsii-fac__tags">
        ${f.dirLabel ? `<span class="xsii-dir xsii-dir--${escapeHtml(f.dir || 'both')}">${escapeHtml(f.dirLabel)}</span>` : ''}
      </div>
      <p class="sr-fac__desc">${escapeHtml(f.desc || '')}</p>
    </div>`).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">② 최근 가격 변동요인 분석</h3>
    <div class="sr-facs oil-facs">${cards}</div>
  </div>`;
}

/* ── ③ 시나리오 표 ─────────────────────────────────────────────────────── */
function oilScenarios(fc, baseLabel) {
  const list = (_oilIns && Array.isArray(_oilIns.scenarios)) ? _oilIns.scenarios : [];
  if (!list.length) return '';
  if (!fc) {
    return `<div class="ii-panel">
      <h3 class="subhead ii-h">③ 향후 3개월 전망 <span class="xsi-fc__tag">추정치</span></h3>
      <div class="ii-cap">추세·변동성을 잴 만큼의 월별 관측치가 없어 시나리오를 내지 않았습니다.</div>
    </div>`;
  }
  const rng = { up: fc.up, base: fc.mid, down: fc.dn };
  const rows = list.map((s) => {
    const r = rng[s.key] || [];
    return `<tr class="xsi-sc--${escapeHtml(s.tone)}">
      <th scope="row"><span class="xsi-sc__dot"></span>${escapeHtml(s.name)}
        <span class="xsi-sc__prob">확률 추정 ${Number(s.prob)}%</span></th>
      <td class="xsi-sc__val">${oilUsd(r[0], 0)}~${oilUsd(r[1], 0)}<span class="xsi-sc__u">${escapeHtml(baseLabel)} 기준</span></td>
      <td class="xsi-sc__basis">${escapeHtml(s.basis || '')}</td>
      <td>${escapeHtml(s.assumption || '')}</td>
    </tr>`;
  }).join('');
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">③ 향후 3개월 전망 <span class="xsi-fc__tag">추정치</span></h3>
    <div class="xsi-sc-wrap"><table class="xsi-sc">
      <thead><tr><th>시나리오</th><th>3개월 후 가격범위</th><th>산출 기준</th><th>주요 가정</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
    <div class="ii-cap">※ 상기 확률·범위는 과거 변동성 기반 통계적 추정이며 실제 시장 전망이 아닙니다.
      최근 ${OIL_VOL_WIN}개월 월별 등락의 표준편차(3개월 지평 ±${fc.sd3.toFixed(1)}%)와
      최근 12개월(${escapeHtml(fc.from)}~${escapeHtml(fc.to)}) 추세로 계산했고,
      확률(%)은 계산값이 아니라 시나리오 구분을 위한 가정치입니다.</div>
  </div>`;
}

/* ── ④ 시사점 3카드 ────────────────────────────────────────────────────── */
function oilActions() {
  const list = (_oilIns && Array.isArray(_oilIns.actions)) ? _oilIns.actions : [];
  if (!list.length) return '';
  const cols = list.map((a) => `<div class="ii-imp ii-imp--${escapeHtml(a.tone || 'info')}">
      <div class="ii-imp__h">${iiImpIcon(a.tone || 'info')}${escapeHtml(a.title || '')}</div>
      <ul class="xsi-act">${(a.items || []).map((t) => `<li>${iiEmph(t)}</li>`).join('')}</ul>
    </div>`).join('');
  const upd = (_oilIns && _oilIns.updated) ? String(_oilIns.updated) : null;
  return `<div class="ii-panel">
    <h3 class="subhead ii-h">④ 시사점 및 대응 방안</h3>
    <div class="ii-imps">${cols}</div>
    <div class="ii-cap">시황 해설은 주기적으로 갱신됩니다${upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : ''}</div>
  </div>`;
}

/* ── 하단 핵심 인사이트 ────────────────────────────────────────────────── */
function oilInsightBox(fc) {
  const ins = (_oilIns && _oilIns.insight) || null;
  if (!ins) return '';
  const lead = ins[fc ? fc.dir : 'flat'] || ins.flat;
  if (!lead) return '';
  const trend = fc
    ? `<span class="xsi-ins__trend">최근 12개월 추세 연장 기준 ${(fc.chgPct > 0 ? '+' : '')
      + fc.chgPct.toFixed(1)}% <i>추정</i></span>` : '';
  return `<div class="xsi-ins">
    <div class="xsi-ins__h">핵심 인사이트${trend}</div>
    <p class="xsi-ins__lead">${escapeHtml(lead)}</p>
    ${ins.action ? `<p class="xsi-ins__act">→ ${escapeHtml(ins.action)}</p>` : ''}
  </div>`;
}

/* ── 카드 전체 ───────────────────────────────────────────────────────── */

/* ══ 원유 4종 요약 카드 ═══════════════════════════════════════════════════
   값·단위·원화 환산·변동률 계산은 전부 기존 함수 그대로다. 여기서 더하는 것은
   배치와 미니 차트뿐이다.

   ★ 지역 배지는 OC_ORIGIN 에 이미 적혀 있는 말을 그대로 쓴다. 조회 조건의
     체크박스가 같은 문구를 보여 주므로, 여기서만 다른 분류를 쓰면 한 화면에
     두 말이 생긴다(시안은 Dubai 를 '아시아'로 적었지만 코드는 '중동'이다).
   ★ 현물/선물 표기는 코드·데이터 어디에도 없어 넣지 않는다 — 지어내지 않는다.
   ★ 포인트 색은 장식이다. 숫자와 ▲▼ 는 대시보드 공통 규칙(iiCls: 상승 빨강 ·
     하락 파랑)을 그대로 따른다. 둘을 섞으면 초록 카드의 하락이 '좋아졌다'로
     읽힌다. */
const OCX_TONES = { dubai: '#3B82F6', brent: '#E11D48', wti: '#12B981', oman: '#EAB308' };
const OCX_SPAN = 17;          /* 미니 차트에 쓸 최근 개월 수 */

/** 원유통 아이콘 — 인라인 SVG. 새 이미지 파일을 쓰지 않는다. */
function ocxBarrel() {
  return '<span class="ocx__ico" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"'
    + ' stroke-linecap="round" stroke-linejoin="round">'
    /* 통 몸통(옆이 불룩) + 윗면 타원 + 테 두 줄 — 네모에 줄만 그으면
       창문처럼 보여서 통 모양이 드러나게 고쳤다 */
    + '<path d="M4.7 3.4h6.6c.7 3 .7 6.2 0 9.2H4.7c-.7-3-.7-6.2 0-9.2Z"/>'
    + '<ellipse cx="8" cy="3.4" rx="3.3" ry="1.1"/>'
    + '<path d="M3.9 6.6h8.2M3.9 9.4h8.2"/>'
    + '</svg></span>';
}

/** 미니 면적 차트 + X축 날짜 3~4개.
 *  ★ 이미 불러온 월별 시계열만 쓴다. 축은 이 카드 안에서만 맞춰서, 내린 구간은
 *    실제로 내려간 모양이 나온다(카드마다 세로 범위가 다르다는 안내를 영역
 *    아래에 한 줄 둔다). */
function ocxSpark(pts, tone, span) {
  const w = pts.slice(-(span || OCX_SPAN));
  if (w.length < 2) return '';                 /* 2개 미만이면 차트를 접는다 */
  const W = 240, H = 54, P = 4;
  let lo = Infinity, hi = -Infinity;
  w.forEach((p) => { if (p.v < lo) lo = p.v; if (p.v > hi) hi = p.v; });
  const gap = (hi - lo) * 0.12 || 1;
  lo -= gap; hi += gap;
  const sp = (hi - lo) || 1;
  const X = (i) => P + (i / (w.length - 1)) * (W - P * 2);
  const Y = (v) => H - P - ((v - lo) / sp) * (H - P * 2);
  const d = w.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join(' ');
  const lx = X(w.length - 1).toFixed(1), ly = Y(w[w.length - 1].v).toFixed(1);
  /* 축 라벨 — 처음·끝을 포함해 고르게 4개(짧으면 있는 만큼) */
  const want = Math.min(4, w.length);
  const ticks = [];
  for (let i = 0; i < want; i += 1) ticks.push(w[Math.round((i * (w.length - 1)) / (want - 1))].k);
  return '<div class="ocx-chart">'
    + '<svg class="ocx-sp" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"'
    + ' aria-hidden="true" focusable="false" style="--xt:' + tone + '">'
    + '<title>' + escapeHtml(w[0].k + ' ~ ' + w[w.length - 1].k) + '</title>'
    + '<path class="xsi-sp__a" d="' + d + ' L' + lx + ' ' + H + ' L' + X(0).toFixed(1) + ' ' + H + ' Z"/>'
    + '<path class="xsi-sp__l" d="' + d + '"/>'
    + '<circle class="ocx-sp__d" cx="' + lx + '" cy="' + ly + '" r="3.2"/>'
    + '</svg>'
    + '<div class="ocx-ax">' + ticks.map((k) => '<span>' + escapeHtml(k) + '</span>').join('') + '</div>'
    + '</div>';
}

/** 변동률 한 칸 — 값이 없으면 0 으로 바꾸지 않고 '—' 로 둔다 */
function ocxCmp(label, pct) {
  const has = pct != null && isFinite(pct);
  return '<div class="ocx__cmp"><span>' + escapeHtml(label) + '</span>'
    + (has ? '<b class="ms-badge__val ' + iiCls(pct) + '">' + matPct(pct) + '</b>'
      : '<b class="ocx-na">—</b>') + '</div>';
}

/** 원유 4종 카드 — matSeriesBoxes 를 대신한다(그 함수는 ICIS 가 계속 쓴다). */
function ocxCards() {
  const cards = (_ocData.series || []).slice(0, 4).map((srs) => {
    const pts = oilMonthly(srs.key);
    if (!pts.length) return '';
    const last = pts[pts.length - 1];
    const mom = oilBack(pts, 1), yoy = oilBack(pts, 12), ytd = oilYtd(pts);
    const tone = OCX_TONES[srs.key] || 'var(--slate)';
    /* '두바이유 · 중동 기준' → 한글 이름 / 지역 배지로 가른다 */
    const org = String(OC_ORIGIN[srs.key] || '').split(' · ');
    const ko = org[0] || '', region = org[1] || '';
    const krw = krwOf(last.v, '배럴');
    return '<div class="ocx" style="--xt:' + tone + '">'
      + '<div class="ocx__hd">' + ocxBarrel()
      + '<div class="ocx__nm">'
      + '<span class="ocx__en">' + escapeHtml(srs.label) + '</span>'
      + (ko ? '<span class="ocx__ko">' + escapeHtml(ko) + '</span>' : '')
      + '</div>'
      + (region ? '<span class="ocx__rg">' + escapeHtml(region) + '</span>' : '')
      + '</div>'
      + '<div class="ocx__row">'
      + '<div class="ocx__left">'
      + '<div class="ocx__v">' + matVal(last.v, '$/배럴', 2) + '</div>'
      + (krw ? '<div class="ocx__krw">' + escapeHtml(krw) + '</div>' : '')
      + '</div>'
      + '<div class="ocx__right">'
      + '<div class="ocx__mom">'
      + (mom == null || !isFinite(mom)
        ? '<b class="ocx-na">—</b>'
        : '<b class="ms-badge__val ' + iiCls(mom) + '">' + matPct(mom) + '</b>')
      + '</div>'
      + '<div class="ocx__asof">' + escapeHtml(last.k) + ' · 전월비</div>'
      + '</div></div>'
      + ocxSpark(pts, tone)
      + '<div class="ocx__cmps">'
      + ocxCmp('전월 대비', mom) + ocxCmp('전년 동월 대비', yoy) + ocxCmp('연초 대비', ytd)
      + '</div></div>';
  }).join('');
  if (!cards) return '';
  return '<div class="ocx-grid">' + cards + '</div>'
    /* 축이 카드마다 다르다는 것을 적어 둔다 — 네 그림의 기울기를 그대로
       견주면 안 된다(가격대가 유종마다 달라 축을 공유하면 선이 뭉친다). */
    + '<div class="ii-cap ocx-note">미니 차트의 세로 범위는 카드별로 다릅니다'
    + ' · 최근 ' + OCX_SPAN + '개월 월별 가격</div>';
}

function renderOilPricesHtml() {
  const unit = (_ocData && !_ocData.error && _ocData.unit) || '$/배럴';
  // 배너의 '업데이트 기준'은 월별 자료의 마지막 달(수집 시각이 아니다)
  const ocPts = oilMonthly(OIL_BASE_KEY);
  const ocDay = ocPts.length ? ocPts[ocPts.length - 1].k : '';
  const head = vizHero('oil', '국제유가 동향 (PETRONET)',
    (_oilIns && _oilIns.hero && _oilIns.hero.subtitle) || '', ocDay)
    + `<div class="viz-head"><div>
      <div class="viz-sub">일일국제원유가격 · Dubai/Brent(ICE)/WTI(NYMEX)/Oman (${escapeHtml(unit)})</div>
      <div class="viz-sub2">지역별 대표 원유(유종)의 가격을 비교하는 그래프</div>
    </div></div>`
    /* ★ 뺀 것 — 최근가·기간별 상승률·주요 인사이트 3박스(oilSummary3).
       최근가는 바로 아래 유종별 요약 4박스와 같은 값이고, 기간별 상승률·인사이트는
       차트가 보여 주는 흐름을 글로 다시 적던 자리였다.
       함수는 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
    + '';
  const cap = capSrc('출처: 한국석유공사 PETRONET · 일일국제원유가격', SRC_LINKS.oilCrude);
  // 요약 4박스 — 유종마다 한 칸(월별 전 구간 기준). 헤더 바로 아래에 둔다.
  // ★ [조회]를 누르기 전에는 내지 않는다(섹션 공통 규칙).
  const ocSum = (_ocData && !_ocData.error && _ocQuery) ? ocxCards() : '';

  if (!_ocData) {
    return `<div class="viz-root viz-figure oil-figure">${head}`
      + '<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div>' + `${cap}</div>`;
  }
  if (_ocData.error) {
    return `<div class="viz-root viz-figure oil-figure">${head}`
      + '<div class="chart-empty">데이터를 불러오지 못했습니다 (PETRONET 접근 차단 가능)</div>'
      + `${cap}</div>`;
  }

  const controls = '<div class="oc-formwrap">' + ocControlsHtml() + '</div>';
  let body;
  if (!_ocQuery) {
    body = '<div class="icis-prompt">기준·기간·제품을 고르고 [조회]를 누르세요</div>';
  } else {
    const q = _ocQuery, win = ocWindow(q);
    // 차트 음영과 카드가 같은 계산을 나눠 쓴다 — 둘이 어긋나지 않게 한 번만 구한다
    const ocBands = oilBandRanges(win, q.term);
    const tools = '<div class="oc-result__head">'
      + '<div class="oc-span">' + escapeHtml(ocSpanText(q, win))
      + ' <span class="oc-unit">(단위: ' + escapeHtml(unit) + ')</span>'
      + barrelNote(unit, '원유') + '</div>'
      + '<div class="oc-tools">'
      + '<button type="button" class="oc-tool' + (_ocView === 'table' ? ' is-on' : '') + '" data-oc-view="table">표보기</button>'
      + '<button type="button" class="oc-tool' + (_ocView === 'chart' ? ' is-on' : '') + '" data-oc-view="chart">차트보기</button>'
      /* ★ 두 버튼을 하나로 — 석유제품 카드와 같은 이유(위 주석 참고). */
      + '<button type="button" class="oc-tool" data-oc-exp="csv" title="'
        + NOTE_EXPORT + '">엑셀 저장</button>'
      + '<button type="button" class="oc-tool" data-oc-exp="print">인쇄하기</button>'
      + '</div></div>';
    const result = (_ocView === 'chart')
      ? vizUnitCap(unit, 'USD') + buildOilChart(win, ocOnSeries(q), q.term, ocBands) + '<div class="viz-tooltip" id="oilTooltip"></div>'
      : ocTableHtml(q, win);
    /* ★ 뺀 것 — 단기 요인(msFactorsHtml) · 최근 가격 변동요인 분석(oilFactors) ·
       향후 3개월 전망(oilScenarios) · 시사점 및 대응 방안(oilActions) ·
       하단 핵심 인사이트(oilInsightBox). 모두 서술 카드라 차트가 말하는 것 위에
       문장을 덧대던 자리다. 구간별 흐름(oilEras)만 남긴다 — 차트에 그려진 음영
       구간이 무엇인지 설명하는 것이라 그림과 붙어 있어야 한다.
       함수는 모두 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다.
       (석유제품 동향의 msFactorsHtml('oil_price') 은 그대로 둔다 — 다른 카드다.) */
    body = tools + result + oilEras(ocBands);
  }
  const note = (_ocData.note ? '<div class="g-note">' + escapeHtml(_ocData.note) + '</div>' : '');
  return `<div class="viz-root viz-figure oil-figure">${head}${ocSum}${controls}${body}${note}${cap}</div>`;
}


/** 구간 배경 음영 + 경계 점선 + 구간명.
 *  ★ 원유 차트에 있던 코드를 그대로 빼냈다 — 석유제품 차트도 같은 모양으로
 *    그려야 두 카드가 같은 그림으로 읽힌다. 색은 카드(.xsii-era)와 같은
 *    b.color 를 쓴다(둘이 이어져 보이게).
 *  g: { X, n, padL, padT, plotW, plotH, W } — 차트마다 다른 좌표 계산만 받는다. */
function oilBandsSvg(bands, g) {
  const { X, n, padL, padT, plotW, plotH, W } = g;
  // 칸의 '가운데'가 아니라 이웃 칸과의 중간까지 칠해야 카드가 말하는 기간과 맞는다.
  const edgeL = (i) => (i <= 0 ? padL : (X(i - 1) + X(i)) / 2);
  const edgeR = (i) => (i >= n - 1 ? padL + plotW : (X(i) + X(i + 1)) / 2);
  // ★ 구간명은 '그래프 영역 위 가장자리'(y≈7.5)에 얹는다. 예전엔 padT+8 이라
  //   이벤트 마커 글자(padT+13)와 세로로 겹쳤다 — 실측 7쌍.
  //   이제 구간명 상자 y[2.1~7.5], 이벤트 상자 y[17.6~23.0] 으로 10px 떨어진다.
  // ★ 구간이 글자보다 좁으면 라벨을 아예 빼서 옆 구간 이름과 겹치지 않게 한다.
  const LB_FS = 7.5;
  const bandLabel = (b, x0, w) => {
    const t = String(b.era.title || '');
    if (!t) return '';
    const tw = vizTextW(t, LB_FS);
    if (w < tw + 8) return '';
    let cx = x0 + w / 2;
    cx = Math.max(tw / 2 + 2, Math.min(cx, W - tw / 2 - 2));   // 뷰박스 밖으로 나가지 않게
    return `<text x="${cx.toFixed(1)}" y="${(padT - 2.5).toFixed(1)}" text-anchor="middle"
      font-size="${LB_FS}" font-weight="700" fill="${b.color}" paint-order="stroke"
      stroke="var(--surface-1)" stroke-width="2.5">${escapeHtml(t)}</text>`;
  };
  return (bands || []).map((b) => {
    const x0 = edgeL(b.a), x1 = edgeR(b.b), w = x1 - x0;
    if (!(w > 0)) return '';
    const last = (b.b >= n - 1);
    return `<g class="oil-band" data-era="${b.idx}">
      <rect x="${x0.toFixed(1)}" y="${padT}" width="${w.toFixed(1)}" height="${plotH.toFixed(1)}"
        fill="${b.color}" opacity=".12"/>
      ${last ? '' : `<line x1="${x1.toFixed(1)}" y1="${padT}" x2="${x1.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}"
        stroke="${b.color}" stroke-width="1" stroke-dasharray="3 3" opacity=".55"/>`}
      ${bandLabel(b, x0, w)}
    </g>`;
  }).join('');
}

/** 선택한 유종만 선그래프 (connectNulls: 결측은 건너뛰고 이어 그림, dot 없음).
    ★ 계열을 인자로 받는다 — 전역 상태를 읽지 않으므로 어느 기준(년·월·주·일)이든 그대로 쓴다. */
function buildOilChart(rows, onSeries, term, bands) {
  const n = rows.length;
  if (!n) { _oilChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  const series = (onSeries || []).map((s) => ({
    key: s.key, label: s.label, color: s.color || 'var(--slate)',
    values: rows.map((r) => (r[s.key] == null ? null : r[s.key])),
  }));
  const periods = rows.map((r) => ocLabel(r.period, term));
  if (!series.length) { _oilChart = null; return '<div class="chart-empty">제품을 하나 이상 선택하세요.</div>'; }

  const all = series.flatMap((s) => s.values).filter((v) => v != null);
  if (!all.length) { _oilChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  let ymin = Math.min(...all), ymax = Math.max(...all);
  const yp = (ymax - ymin) * 0.1 || 5; ymin = Math.max(0, ymin - yp); ymax += yp;

  const W = VIZ_W, H = VIZ_H, padL = 42, padR = 16, padT = VIZ_PAD_T, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">$${Math.round(val)}</text>${vizKrwTick(padL - 6, y, val, _matUsdKrw)}`;
  }).join('');

  // ── 구간 배경 음영 + 경계 점선 ── (석유제품 차트와 같은 함수를 쓴다)
  const bandSvg = oilBandsSvg(bands, { X, n, padL, padT, plotW, plotH, W });

  const xticks = vizTickIdx(n, plotW).map((i) => {
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(periods[i])}</text>`;
  }).join('');

  // connectNulls: 결측(null)은 건너뛰되 선은 끊지 않고 다음 값과 이어 그림
  const lines = series.map((s) => {
    let d = '', started = false;
    s.values.forEach((v, i) => {
      if (v == null) return;
      const x = X(i), y = Y(v);
      d += `${started ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `; started = true;
    });
    return d ? `<path d="${d.trim()}" fill="none" stroke="${s.color}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  }).join('');

  _oilChart = { periods, series, bands: bands || [], geom: { X, Y, n, W, padL } };

  return `<svg class="viz-svg oil-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="국제유가 월별">
      ${grid}${bandSvg}${xticks}${lines}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="oil-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="oil-dots"></g>
      <rect class="oil-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
      ${msEventsSvg('oil_price', rows.map((r) => r.period), X, padT, plotH, W)}
    </svg>`;
}

/** 크로스헤어 + 툴팁 (연-월 · 유종 · $값) */
/** 구간 하이라이트 — 차트 음영과 카드가 같은 data-era 를 공유한다.
 *  ★ 차트 쪽은 오버레이(.oil-overlay)가 위를 덮고 있어 음영이 직접 hover 를 받지
 *    못한다. 그래서 툴팁이 이미 계산하는 '지금 가리키는 인덱스'로 구간을 찾아 쓴다
 *    — 추가 히트 영역을 만들지 않아 툴팁 동작을 방해하지 않는다. */
function oilHiEra(fig, idx) {
  if (!fig || fig._oilHi === idx) return;
  fig._oilHi = idx;
  fig.querySelectorAll('[data-era]').forEach((el) => {
    el.classList.toggle('is-hi', idx != null && String(idx) === el.getAttribute('data-era'));
  });
}

/** 카드에 마우스를 올리면 차트의 그 구간이 진해진다(반대 방향은 툴팁이 담당) */
function wireOilEraHover(root) {
  // ★ 석유제품 카드(.oilp-figure)도 같은 구간 패널을 쓰므로 함께 건다.
  ['.oil-figure', '.oilp-figure'].forEach((sel) => {
    const fig = root.querySelector(sel);
    if (!fig || fig._oilEraWired) return;
    fig._oilEraWired = true;   // root 는 재렌더에도 살아남으므로 한 번만 건다
    fig.addEventListener('mouseover', (e) => {
      const card = e.target.closest && e.target.closest('.xsii-era[data-era]');
      if (card) oilHiEra(fig, card.getAttribute('data-era'));
    });
    fig.addEventListener('mouseleave', () => oilHiEra(fig, null));
  });
}

function wireOilChart() {
  const fig = document.querySelector('#materialRoot .oil-figure');
  const tip = document.getElementById('oilTooltip');
  if (!fig || !tip || !_oilChart) return;
  const svg = fig.querySelector('.oil-svg');
  if (!svg) return;
  const overlay = svg.querySelector('.oil-overlay');
  const cross = svg.querySelector('.oil-cross');
  const dots = svg.querySelector('.oil-dots');
  const c = _oilChart, g = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  overlay.addEventListener('mousemove', (evt) => {
    const rect = svg.getBoundingClientRect();
    const sx = (evt.clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    let dh = '', rows = '';
    c.series.forEach((s) => {
      const v = s.values[i];
      if (v == null) return;
      dh += `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3" fill="${s.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
      rows += `<div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${s.color}"></span><span>${escapeHtml(s.label)}</span><span class="viz-tt-val">$${v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span></div>`;
    });
    if (!rows) { clear(); return; }
    dots.innerHTML = dh;
    // 지금 가리키는 지점이 속한 구간을 카드·음영 양쪽에서 진하게
    const band = (c.bands || []).find((b) => i >= b.a && i <= b.b);
    oilHiEra(fig, band ? String(band.idx) : null);
    const bandName = band
      ? `<span class="oil-tt-era" style="color:${band.color}">${escapeHtml(band.era.title || '')}</span>` : '';
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.periods[i])}${bandName}</div>${rows}`;
    const fr = fig.getBoundingClientRect();
    let left = evt.clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = evt.clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${evt.clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  });
  overlay.addEventListener('mouseleave', clear);
}

/* ── 월간 부문별 지수 (KOIMA) — 순수 추가 카드 ─────────────────────────────
   백엔드 koima_index.py 가 8개 부문 전 구간(1995-12~)을 한 번에 실어 보내므로
   탭·연월·기간 조작은 전부 로컬 필터링이다(재요청 없음 → '검색' 버튼도 없음).
   ★ 스폰지/정시성/유가 카드와 공통화하지 않고 별도 작성(중복 허용). */

// 탭 순서: 매트리스 원가와 직결되는 유화원료(폼 원료)·철강재(스프링)를 앞에 두고,
// 나머지는 KOIMA 원본 탭 순서(농산품→광산품→유무기원료→섬유원료→비철금속→희소금속).
const KOIMA_TAB_ORDER = ['petchem', 'steel', 'agri', 'mining', 'inorg', 'textile', 'nonferrous', 'rare'];
// 1단계(데이터 없음)에서도 탭 이름은 보여주고 비활성만 시킨다. 데이터가 오면 응답의 label을 쓴다.
const KOIMA_TAB_LABELS = {
  petchem: '유화원료', steel: '철강재', agri: '농산품', mining: '광산품',
  inorg: '유무기원료', textile: '섬유원료', nonferrous: '비철금속', rare: '희소금속',
};
const KOIMA_COLORS = {
  petchem: '#C8102E', steel: '#3B82F6', agri: '#12B981', mining: '#F59E0B',
  inorg: '#8B5CF6', textile: '#0EA5E9', nonferrous: '#64748B', rare: '#DB2777',
};
const KOIMA_RANGES = [
  { key: '1y', label: '1년', months: 12 }, { key: '3y', label: '3년', months: 36 },
  { key: '5y', label: '5년', months: 60 }, { key: 'all', label: '전체', months: null },
];
// 위젯은 부문을 기본 선택하지 않는다(직접 눌러야 나온다). 이 상수는
// 메인 그리드의 한 줄 요약(renderKoimaSummaryHtml)에서 무슨 부문을 보여줄지에만 쓴다.
const KOIMA_DEFAULT_CAT = 'petchem';   // 한 줄 요약에 띄우는 부문: 유화원료

let _koimaData = null;   // {source,baseline,latestPeriod,categories:[...]} | {error} | null
let _koimaCat = null;    // 선택 부문 key
let _koimaEnd = null;    // 구간 끝점 'YYYY-MM'
let _koimaRange = null;  // 선택 기간(null=미선택 → "기간을 선택하세요")
let _koimaChart = null;

/** 응답의 koima_index 저장. 다른 카드 상태는 건드리지 않는다.
 *  ★ renderMaterial()은 _matReady 게이트가 있으므로 applyMaterialUpdate 다음에 호출해야 한다. */
function applyKoimaUpdate(data) {
  const k = data && data.sections && data.sections.koima_index;
  if (k && k.status === 'ok' && Array.isArray(k.categories) && k.categories.length) {
    _koimaData = {
      source: k.source, baseline: k.baseline,
      latestPeriod: k.latestPeriod, categories: k.categories,
    };
    /* ★ 부문을 기본 선택하지 않는다 — 운임지수 위젯의 항로와 같은 규칙이다.
         예전에는 여기서 유화원료를 자동으로 골라, 버튼을 누르지도 않았는데
         전체 대시보드가 떠 있었다. 끝점·기간도 부문을 고르는 시점에 잡는다. */
    _koimaCat = null; _koimaEnd = null; _koimaRange = null; _koimaChart = null;
    console.log('[koima] 부문 %d개 · 최신월 %s · 부문 미선택 상태로 대기',
      k.categories.length, k.latestPeriod);
  } else {
    _koimaData = { error: (k && k.reason) || '데이터 없음' };
  }
  renderMaterial();
}

/** key로 부문 찾기 */
function koimaCatOf(key) {
  if (!_koimaData || _koimaData.error) return null;
  return _koimaData.categories.find((c) => c.key === key) || null;
}

/** 탭 표시 순서대로 정렬된 부문 목록 (KOIMA_TAB_ORDER에 없는 부문은 뒤에 붙임) */
function koimaCatsOrdered() {
  if (!_koimaData || _koimaData.error) return [];
  const cats = _koimaData.categories;
  const known = KOIMA_TAB_ORDER.map((k) => cats.find((c) => c.key === k)).filter(Boolean);
  const rest = cats.filter((c) => !KOIMA_TAB_ORDER.includes(c.key));
  return known.concat(rest);
}

/** 'YYYY-MM' → 정수 월 인덱스(정렬·차이 계산용) */
function koimaMonthIdx(p) {
  const y = Number(p.slice(0, 4)), m = Number(p.slice(5, 7));
  return y * 12 + (m - 1);
}

/** 선택 부문의 연도 목록(오름차순) */
function koimaYears(cat) {
  const set = new Set((cat.rows || []).map((r) => r.period.slice(0, 4)));
  return Array.from(set).sort();
}

/** 선택 부문 + 연도의 월 목록(오름차순, 2자리) */
function koimaMonths(cat, year) {
  return (cat.rows || []).filter((r) => r.period.slice(0, 4) === year)
    .map((r) => r.period.slice(5, 7)).sort();
}

/** 끝점이 선택 부문에 없으면 가장 가까운(≤) 기간으로, 없으면 첫 기간으로 보정.
 *  희소금속(2010-01~)처럼 구간이 짧은 부문으로 탭을 옮길 때 필요하다. */
function koimaClampEnd(cat, end) {
  const rows = cat.rows || [];
  if (!rows.length) return null;
  if (!end) return rows[rows.length - 1].period;
  if (rows.some((r) => r.period === end)) return end;
  const le = rows.filter((r) => r.period <= end);
  return le.length ? le[le.length - 1].period : rows[0].period;
}

/** 끝점 + 기간칩 → 표시할 rows. 기간은 끝점에서 N개월 소급(끝점 포함). */
function koimaSliceRows() {
  const cat = koimaCatOf(_koimaCat);
  if (!cat || !_koimaRange) return [];
  const end = koimaClampEnd(cat, _koimaEnd);
  if (!end) return [];
  const rng = KOIMA_RANGES.find((r) => r.key === _koimaRange);
  const months = rng ? rng.months : null;
  const endIdx = koimaMonthIdx(end);
  return (cat.rows || []).filter((r) => {
    const i = koimaMonthIdx(r.period);
    if (i > endIdx) return false;                       // 끝점 이후는 제외
    return months == null ? true : i > endIdx - months; // N개월 소급(끝점 포함 = N개)
  });
}

/** 증감 표기: "0.04 (▲0.14%)" — ▲빨강 / ▼파랑 */
function koimaDelta(val, pct) {
  if (val == null && pct == null) return '<span class="koima-chg flat">–</span>';
  const v = val == null ? (pct || 0) : val;
  const cls = v > 0 ? 'up' : (v < 0 ? 'down' : 'flat');
  const arrow = v > 0 ? '▲' : (v < 0 ? '▼' : '–');
  const av = val == null ? '-' : Math.abs(val).toFixed(2);
  const ap = pct == null ? '-' : Math.abs(pct).toFixed(2);
  return `<span class="koima-chg ${cls}">${av} (${arrow}${ap}%)</span>`;
}

/* ══ KOIMA 부문별 지수 인사이트 대시보드 ═══════════════════════════════════
   배너 → 요약 4박스 → ① 추이+기간별 변동률 → ② 변동요인 5카드
   → ③ 최근 12개월 표 → ④ 향후 전망(그래프) → 시사점 3카드 → 하단 요약
   ★ 기존 조작부(부문 8버튼 · 기준 년월 · 기간칩)는 건드리지 않는다.
   ★★ 화면의 숫자는 전부 그 부문의 실제 rows 에서 계산한다.
     JSON(koima-insights.json)에는 해설 문장만 있고 수치는 없다 —
     그래야 부문을 바꿔도 문구와 그래프가 어긋나지 않는다. */
const KOIMA_INS_URL = 'public/data/koima-insights.json';
let _koimaIns = null;

// ① 차트 뷰박스 높이 — 옆에 붙는 '기간별 변동률' 패널(5행, 약 290px)과 키를 맞춘다.
// 공용 VIZ_H(158)로는 너무 납작해 오른쪽 패널 아래가 크게 빈다.
const KOIMA_CHART_H = 250;
// 기간별 변동률을 그래프 위에 구간 자로 겹쳐 볼지 (범례 줄의 [구간 변동률] 버튼)
let _koimaSpans = true;
const KOIMA_FC_H = 168;        // ④ 전망 미니차트 높이
const KOIMA_FC_MONTHS = 6;     // 전망 지평(개월) — 3개월·6개월 두 지점을 읽는다
const KOIMA_TREND_WIN = 12;    // 추세를 재는 창(개월)
const KOIMA_VOL_WIN = 12;      // 변동성을 재는 창(개월)
const KOIMA_EV_WIN = 6;        // 이벤트 영향도를 재는 창(개월)

async function fetchKoimaInsights() {
  try {
    const res = await fetch(KOIMA_INS_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _koimaIns = d;
  } catch (e) {
    _koimaIns = null;
    console.warn('[koima-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 지금 고른 부문의 해설 묶음. 없으면 null */
function koimaInsOf(key) {
  const cs = _koimaIns && _koimaIns.cats;
  return (cs && cs[key]) || null;
}

/** 'YYYY-MM' + n개월 */
function koimaAddMonth(p, n) {
  const t = koimaMonthIdx(p) + n;
  return String(Math.floor(t / 12)) + '-' + String((t % 12) + 1).padStart(2, '0');
}

/** 부문 전체 통계 — 요약·변동률·전망·요약문이 모두 이 값을 쓴다.
 *  ★ '기준 년월'까지만 잘라서 계산한다. 기준월을 과거로 옮기면 요약도 그 시점 기준이 된다. */
function koimaStatFull(cat) {
  const all = ((cat && cat.rows) || []).filter((r) => r.index != null && isFinite(r.index));
  if (all.length < 2) return null;
  const end = koimaClampEnd(cat, _koimaEnd);
  const upto = end ? all.filter((r) => r.period <= end) : all;
  const rs = upto.length >= 2 ? upto : all;
  const last = rs[rs.length - 1];
  const at = (back) => {
    const t = koimaMonthIdx(last.period) - back;
    return rs.find((r) => koimaMonthIdx(r.period) === t) || null;
  };
  const chg = (back) => {
    const r = at(back);
    return (r && r.index) ? ((last.index - r.index) / r.index) * 100 : null;
  };
  const w = rs.slice(-12).map((r) => r.index);
  const mx = rs.reduce((a, b) => (b.index > a.index ? b : a), rs[0]);
  const mn = rs.reduce((a, b) => (b.index < a.index ? b : a), rs[0]);
  return {
    ym: last.period, v: last.index, mom: last.momPct, yoy: last.yoyPct,
    momAt: at(1), yoyAt: at(12),
    avg12: w.reduce((a, b) => a + b, 0) / w.length,
    avgFrom: rs[Math.max(0, rs.length - 12)].period, avgTo: last.period, avgN: w.length,
    c3: chg(3), c6: chg(6), c12: chg(12),
    at3: at(3), at6: at(6), at12: at(12),
    max: { v: mx.index, ym: mx.period }, min: { v: mn.index, ym: mn.period },
    n: rs.length, from: rs[0].period, to: last.period, rows: rs,
  };
}

/** ④ 전망 — 최근 12개월 추세 + 최근 12개월 변동성. 통계적 추정이고 예측모델이 아니다. */
function koimaForecast(rows) {
  const v = (rows || []).map((r) => r.index).filter((x) => x != null && isFinite(x));
  if (v.length < 8) return null;
  const xs = v.slice(-KOIMA_TREND_WIN), n = xs.length;
  const xm = (n - 1) / 2, ym = xs.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  xs.forEach((y, i) => { num += (i - xm) * (y - ym); den += (i - xm) * (i - xm); });
  if (!den) return null;
  const slope = num / den, base = v[v.length - 1];
  const w = v.slice(-(KOIMA_VOL_WIN + 1)), r = [];
  for (let i = 1; i < w.length; i += 1) if (w[i - 1] > 0 && w[i] > 0) r.push(Math.log(w[i] / w[i - 1]));
  if (r.length < 3) return null;
  const rm = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - rm) * (b - rm), 0) / (r.length - 1));
  const baseYm = rows[rows.length - 1].period;
  const path = [];
  for (let m = 1; m <= KOIMA_FC_MONTHS; m += 1) {
    const med = Math.max(0, base + slope * m), band = sd * Math.sqrt(m);
    path.push({
      m: m, ym: koimaAddMonth(baseYm, m), med: med,
      lo: med * Math.exp(-band), hi: med * Math.exp(band),
    });
  }
  const pc = (p) => (base ? ((p.med - base) / base) * 100 : 0);
  const p3 = path[2], p6 = path[KOIMA_FC_MONTHS - 1];
  return {
    base: base, baseYm: baseYm, path: path, m3: p3, m6: p6,
    sd: sd * 100, sd3: sd * Math.sqrt(3) * 100, sd6: sd * Math.sqrt(6) * 100,
    chg3: pc(p3), chg6: pc(p6),
    dir: (pc(p6) > 3 ? 'up' : (pc(p6) < -3 ? 'down' : 'flat')),
    from: rows[Math.max(0, rows.length - KOIMA_TREND_WIN)].period, to: baseYm,
  };
}

/** 부문 공통 이벤트 목록을 '이 부문 데이터'로 검증해 마커용으로 만든다.
 *  ★ 수집 범위를 벗어난 이벤트는 아예 빼고(희소금속의 1998·2008),
 *    이벤트 후 KOIMA_EV_WIN 개월 최대변동이 기준치 미만이면 ref(참고용)로 표시한다.
 *    → "부문별로 실제 흐름과 맞지 않는 이벤트"를 눈속임 없이 가려낸다. */
function koimaEventItems(cat) {
  const evs = (_koimaIns && Array.isArray(_koimaIns.events)) ? _koimaIns.events : [];
  const rows = ((cat && cat.rows) || []).filter((r) => r.index != null && isFinite(r.index));
  if (!evs.length || rows.length < 2) return [];
  const refPct = (_koimaIns && isFinite(_koimaIns.eventRefPct)) ? _koimaIns.eventRefPct : 12;
  const by = {};
  rows.forEach((r) => { by[r.period] = r.index; });
  const out = [];
  evs.forEach((e) => {
    const b = by[e.date];
    if (b == null || !b) return;                       // 수집 범위 밖 → 표시하지 않는다
    const t0 = koimaMonthIdx(e.date);
    let ext = b;
    rows.forEach((r) => {
      const dm = koimaMonthIdx(r.period) - t0;
      if (dm >= 0 && dm <= KOIMA_EV_WIN && Math.abs(r.index - b) > Math.abs(ext - b)) ext = r.index;
    });
    const imp = ((ext - b) / b) * 100;
    const ref = Math.abs(imp) < refPct;
    out.push({
      date: e.date, ref: ref,
      label: String(e.label || '') + (ref ? ' *' : ''),
      detail: String(e.detail || '') + ' 이 부문에서는 이후 ' + KOIMA_EV_WIN + '개월간 최대 '
        + (imp > 0 ? '+' : '') + imp.toFixed(1) + '% 움직였습니다.'
        + (ref ? ' 변동이 뚜렷하지 않아 참고용으로만 표시합니다.' : ''),
    });
  });
  return out;
}

/** 요약 4박스 — 앞 3칸은 수치, 4칸은 부문 실데이터로 자동 요약한 3줄 */
/* ══ KOIMA 요약 3카드 ═════════════════════════════════════════════════════
   ★ 값·라벨·보조 문구는 바뀌지 않았다. 담는 그릇만 박스에서 카드로 바꾸고
     미니 차트를 더한 것이다(숫자는 koimaStatFull 이 내주던 그대로).
   ★ 포인트 색(--xt)은 장식이다. 숫자와 ▲▼ 는 대시보드 공통 규칙
     (.ms-badge__val — 상승 빨강 · 하락 파랑)을 그대로 쓴다. 3번 카드는 방향이
     없는 값이라 네이비(중립)로 둔다 — 초록 카드라고 '좋음'으로 읽히면 안 된다. */
const KMX_TONES = { now: '#3B82F6', yoy: '#E11D48', avg: '#0B7F5E' };
const KMX_W = 104, KMX_H = 44, KMX_P = 4;

function kmxIcon(kind, tone) {
  return '<span class="ocx__ico" style="--xt:' + tone + '" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"'
    + ' stroke-linecap="round" stroke-linejoin="round">' + (SRK_ICONS[kind] || '') + '</svg></span>';
}

/** 미니 면적 차트. opts.mark = 첫 점(비교 기준)에 점선+동그라미, opts.avg = 평균 점선.
 *  ★ 전부 이미 불러온 rows 로만 그린다. 축은 이 카드 안에서만 맞춰서,
 *    내린 구간은 실제로 내려간 모양이 나온다. */
function kmxSpark(rows, tone, n, opts) {
  const w = (rows || []).filter((r) => r.index != null && isFinite(r.index)).slice(-n);
  if (w.length < 2) return '';            /* 2개 미만이면 차트를 접는다 */
  const o = opts || {};
  const vals = w.map((r) => r.index).concat(o.avg != null ? [o.avg] : []);
  const sc = srkScale(vals, true);
  if (!sc) return '';
  const X = (i) => KMX_P + (i / (w.length - 1)) * (KMX_W - KMX_P * 2);
  const Y = (v) => {
    const t = sc.y(v);                     /* srkScale 은 30px 높이 기준이라 늘린다 */
    return KMX_P + ((t - 3) / (30 - 6)) * (KMX_H - KMX_P * 2);
  };
  const d = w.map((r, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(r.index).toFixed(1)).join(' ');
  const lx = X(w.length - 1).toFixed(1), ly = Y(w[w.length - 1].index).toFixed(1);
  const dash = (y, cls) => '<line class="' + cls + '" x1="0" x2="' + KMX_W + '"'
    + ' y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/>';
  let extra = '';
  if (o.mark) {
    /* 비교 기준(12개월 전) 자리 — 어디서 어디로 움직였는지 보이게 */
    extra += dash(Y(w[0].index), 'kmx-ref')
      + '<circle class="kmx-refd" cx="' + X(0).toFixed(1) + '" cy="' + Y(w[0].index).toFixed(1) + '" r="2.6"/>';
  }
  if (o.avg != null) extra += dash(Y(o.avg), 'kmx-avg');
  return '<div class="kmx-chart"><svg class="ocx-sp kmx-sp" viewBox="0 0 ' + KMX_W + ' ' + KMX_H + '"'
    + ' preserveAspectRatio="none" aria-hidden="true" focusable="false" style="--xt:' + tone + '">'
    + '<title>' + escapeHtml(w[0].period + ' ~ ' + w[w.length - 1].period) + '</title>'
    + '<path class="xsi-sp__a" d="' + d + ' L' + lx + ' ' + KMX_H + ' L' + X(0).toFixed(1) + ' ' + KMX_H + ' Z"/>'
    + '<path class="xsi-sp__l" d="' + d + '"/>' + extra
    + '<circle class="ocx-sp__d" cx="' + lx + '" cy="' + ly + '" r="2.8"/>'
    + '</svg></div>';
}

/** 카드 한 장 */
function kmxCard(o) {
  return '<div class="ocx kmx" style="--xt:' + o.tone + '">'
    + '<div class="ocx__hd">' + kmxIcon(o.icon, o.tone)
    + '<div class="ocx__nm">'
    + '<span class="ocx__en">' + escapeHtml(o.label)
    + (o.def ? gcAbbr('ⓘ', o.def) : '') + '</span>'
    + '<span class="ocx__ko">' + escapeHtml(o.desc) + '</span>'
    + '</div></div>'
    + '<div class="ocx__row">'
    + '<div class="ocx__left">'
    + '<div class="ocx__v kmx__v' + (o.cls ? ' ' + o.cls : '') + '">' + o.val + '</div>'
    + '<div class="ocx__asof">' + o.sub + '</div>'
    + '</div>'
    + (o.spark || '')
    + '</div></div>';
}

function koimaSum4(cat, st, fc) {
  if (!cat || !st) return '';
  const n2 = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2));
  /* ⓘ 설명 — 화면·코드에 이미 있던 말만 옮긴다(새로 지어내지 않는다) */
  const unitCap = (_koimaIns && _koimaIns.unitCaption)
    || '이 지수는 2010년 12월을 100으로 기준 삼아, 해당 부문 원자재 가격이 기준시점 대비 '
      + '얼마나 올랐거나 내렸는지를 보여주는 지수입니다.';
  const cards = kmxCard({
    tone: KMX_TONES.now, icon: 'avg', label: cat.label + ' 지수',
    desc: '현재 지수 값', def: unitCap,
    val: matVal(st.v, '', 2),
    sub: escapeHtml(st.ym) + ' 기준 · 전월비 ' + matBadge(st.mom, 2),
    spark: kmxSpark(st.rows, KMX_TONES.now, 24),
    cls: 'kmx__v--big',
  }) + kmxCard({
    tone: KMX_TONES.yoy, icon: 'trend', label: '전년 동월 대비',
    desc: '전년 같은 달 대비 변동률', def: '마지막 관측월과 12개월 전 같은 달의 변동률입니다.',
    val: matBadge(st.yoy, 2),
    sub: st.yoyAt ? escapeHtml(st.yoyAt.period) + ' ' + n2(st.yoyAt.index) + ' 대비' : '자료 제공값',
    spark: kmxSpark(st.rows, KMX_TONES.yoy, 13, { mark: true }),
  }) + kmxCard({
    tone: KMX_TONES.avg, icon: 'cal', label: '최근 12개월 평균',
    desc: '최근 12개월 지수의 평균', def: '마지막 관측월을 포함한 최근 12개월 값의 단순 평균입니다. '
      + '관측이 모자라면 있는 달만 세고 그 개수를 적습니다.',
    val: matVal(st.avg12, '', 1),
    sub: escapeHtml(st.avgFrom) + '~' + escapeHtml(st.avgTo) + ' ' + st.avgN + '개월 실측',
    spark: kmxSpark(st.rows, KMX_TONES.avg, 12, { avg: st.avg12 }),
    cls: 'kmx__v--neu',
  });
  /* ★ 뺀 것 — 4번째 칸 '주요 인사이트 요약'(koimaAutoBullets 3줄).
     앞 세 칸의 수치(지수·전년 동월 대비·12개월 평균)와 오른쪽 '기간별 변동률'
     표가 이미 말하는 것을 문장으로 다시 적던 자리다. 앞 세 칸은 그대로 둔다.
     koimaAutoBullets 는 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
  return '<div class="kmx-wrap">'
    + '<div class="kmx__h"><h4 class="kmx__t">' + escapeHtml(cat.label)
    + '<b>' + escapeHtml(st.ym) + ' 기준</b></h4></div>'
    + '<div class="kmx-grid">' + cards + '</div>'
    + '<div class="ii-cap ocx-note">미니 차트의 세로 범위는 카드별로 다릅니다</div>'
    + '</div>';
}

/** 요약 3줄 — 전부 그 부문 실측값에서 만든다(부문마다 문장이 달라진다) */
function koimaAutoBullets(cat, st, fc) {
  if (!cat || !st) return [];
  const n2 = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2));
  const pc = (v, d) => (v == null || !isFinite(v) ? '—'
    : (v > 0 ? '+' : '') + v.toFixed(d == null ? 1 : d) + '%');
  const dirWord = (v) => (v == null || !isFinite(v) ? '보합'
    : (v > 3 ? '상승' : (v < -3 ? '하락' : '보합')));
  const out = [];
  out.push(cat.label + ' 지수는 ' + st.ym + ' 기준 **' + n2(st.v) + '**로 전월대비 '
    + pc(st.mom, 2) + ', 전년동월대비 ' + pc(st.yoy, 2) + '입니다.');
  const vsAvg = st.avg12 ? ((st.v - st.avg12) / st.avg12) * 100 : null;
  out.push('최근 6개월 ' + pc(st.c6) + ' · 12개월 ' + pc(st.c12) + '로 '
    + dirWord(st.c6) + ' 흐름이며, 최근 12개월 평균(' + n2(st.avg12) + ') 대비 '
    + pc(vsAvg) + ' 수준입니다.');
  const fromMax = st.max.v ? ((st.v - st.max.v) / st.max.v) * 100 : null;
  const fromMin = st.min.v ? ((st.v - st.min.v) / st.min.v) * 100 : null;
  out.push('수집 구간(' + st.from + '~' + st.to + ') 최고 ' + n2(st.max.v) + '(' + st.max.ym
    + ') 대비 ' + pc(fromMax) + ', 최저 ' + n2(st.min.v) + '(' + st.min.ym + ') 대비 '
    + pc(fromMin) + ' 위치입니다.');
  if (fc) {
    out.push('추세를 그대로 연장하면 3개월 후 ' + pc(fc.chg3) + ' 부근이나, 이는 통계적 추정입니다.');
  }
  return out.slice(0, 3);
}

/** ① 우측 '기간별 변동률' 패널 */
function koimaChangePanel(cat, st) {
  if (!cat || !st) return '';
  const n2 = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2));
  const row = (lbl, pct, ref) => '<tr><th scope="row">' + escapeHtml(lbl) + '</th>'
    + '<td class="koima-chgt__v">' + matBadge(pct, 2) + '</td>'
    + '<td class="koima-chgt__b">' + (ref ? escapeHtml(ref.period) + ' ' + n2(ref.index) : '—') + '</td></tr>';
  return '<div class="koima-side">'
    + '<div class="koima-side__h">기간별 변동률 <i>' + escapeHtml(st.ym) + ' 기준</i></div>'
    + '<div class="koima-chgt-wrap"><table class="koima-chgt">'
    + '<thead><tr><th>구간</th><th>변동률</th><th>비교 시점</th></tr></thead><tbody>'
    + row('전월 대비', st.mom, st.momAt)
    + row('전년 동월 대비', st.yoy, st.yoyAt)
    + row('최근 3개월', st.c3, st.at3)
    + row('최근 6개월', st.c6, st.at6)
    + row('최근 12개월', st.c12, st.at12)
    + '</tbody></table></div>'
    + '<div class="ii-cap">전월·전년 대비는 자료 제공값, 3·6·12개월은 기준월과 해당 시점 '
    + '지수로 직접 계산한 값입니다. 비교 시점에 자료가 없으면 &mdash;로 둡니다.</div>'
    + '</div>';
}

/** ② 주요 변동요인 5카드 — 부문마다 다른 목록을 JSON 에서 가져온다 */
function koimaFactors(cat) {
  const ins = koimaInsOf(cat && cat.key);
  const list = (ins && Array.isArray(ins.factors)) ? ins.factors : [];
  if (!list.length) return '';
  const tone = { up: 'hi', down: 'bal', both: 'neu' };
  const cards = list.map((f) => '<div class="sr-fac sr-fac--' + escapeHtml(tone[f.dir] || 'neu') + '">'
    + '<div class="sr-fac__top">'
    + '<span class="sr-fac__ico" aria-hidden="true">' + escapeHtml(f.icon || '•') + '</span>'
    + '<span class="sr-fac__title">' + escapeHtml(f.title || '') + '</span>'
    + '</div>'
    + '<div class="xsii-fac__tags">'
    + (f.dirLabel ? '<span class="xsii-dir xsii-dir--' + escapeHtml(f.dir || 'both') + '">'
      + escapeHtml(f.dirLabel) + '</span>' : '')
    + '</div>'
    + '<p class="sr-fac__desc">' + escapeHtml(f.desc || '') + '</p>'
    + '</div>').join('');
  return '<div class="ii-panel"><h3 class="subhead ii-h">② 주요 변동요인 분석 '
    + '<span class="koima-h__cat">' + escapeHtml(cat.label) + '</span></h3>'
    + '<div class="sr-facs koima-facs">' + cards + '</div>'
    + '<div class="ii-cap">판정 배지는 해당 요인이 지수를 끌어올리는 쪽(상승요인)인지 '
    + '끌어내리는 쪽(하락요인)인지에 대한 정성 판단이며, 계산값이 아닙니다.</div></div>';
}

/** ④ 향후 전망 미니차트 — 실측 12개월 + 추정 6개월(중앙선 점선 + 음영대) */
function koimaFcChart(cat, st, fc) {
  if (!cat || !st || !fc) return '';
  const color = KOIMA_COLORS[cat.key] || 'var(--accent)';
  const hist = st.rows.slice(-12);
  const pts = hist.map((r) => ({ ym: r.period, v: r.index }));
  const n = pts.length + fc.path.length;
  const W = VIZ_W, H = KOIMA_FC_H;
  const padL = 44, padR = 54, padT = VIZ_PAD_T + 4, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const lo = Math.min(...pts.map((p) => p.v), ...fc.path.map((p) => p.lo));
  const hi = Math.max(...pts.map((p) => p.v), ...fc.path.map((p) => p.hi));
  const pad = (hi - lo) * 0.1 || Math.max(1, hi * 0.05);
  const ymin = lo - pad, ymax = hi + pad;
  const X = (i) => padL + (i / (n - 1)) * plotW;
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (padL + plotW)
      + '" y2="' + y.toFixed(1) + '" stroke="var(--grid)" stroke-width="1"/>'
      + '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" font-size="'
      + VIZ_FS_AXIS + '" fill="var(--muted)">' + val.toFixed(val >= 100 ? 0 : 1) + '</text>';
  }).join('');

  let dh = '';
  pts.forEach((p, i) => { dh += (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.v).toFixed(1) + ' '; });
  const iBase = pts.length - 1;
  let df = 'M' + X(iBase).toFixed(1) + ' ' + Y(fc.base).toFixed(1) + ' ';
  fc.path.forEach((p, j) => { df += 'L' + X(iBase + 1 + j).toFixed(1) + ' ' + Y(p.med).toFixed(1) + ' '; });
  let up = 'M' + X(iBase).toFixed(1) + ' ' + Y(fc.base).toFixed(1) + ' ';
  fc.path.forEach((p, j) => { up += 'L' + X(iBase + 1 + j).toFixed(1) + ' ' + Y(p.hi).toFixed(1) + ' '; });
  for (let j = fc.path.length - 1; j >= 0; j -= 1) {
    up += 'L' + X(iBase + 1 + j).toFixed(1) + ' ' + Y(fc.path[j].lo).toFixed(1) + ' ';
  }
  up += 'Z';

  // x축 라벨 — 실측 첫 달, 기준월, 3개월 후, 6개월 후만 찍어 겹칠 일이 없게 한다
  const marks = [[0, pts[0].ym, 'start'], [iBase, fc.baseYm, 'middle'],
    [iBase + 3, fc.m3.ym, 'middle'], [n - 1, fc.m6.ym, 'end']];
  const xlab = marks.map(([i, t, a]) => '<text x="' + X(i).toFixed(1) + '" y="'
    + (padT + plotH + 15).toFixed(1) + '" text-anchor="' + a + '" font-size="' + VIZ_FS_AXIS
    + '" fill="var(--muted)">' + escapeHtml(t) + '</text>').join('');

  const n1 = (v) => v.toFixed(1);
  const tag = (i, p, lbl) => '<g><circle cx="' + X(i).toFixed(1) + '" cy="' + Y(p.med).toFixed(1)
    + '" r="2.6" fill="' + color + '" stroke="var(--surface-1)" stroke-width="1.4"/>'
    + '<text x="' + (X(i) + 5).toFixed(1) + '" y="' + (Y(p.med) - 4).toFixed(1)
    + '" text-anchor="start" font-size="7.5" font-weight="700" paint-order="stroke"'
    + ' stroke="var(--surface-1)" stroke-width="2.5" fill="var(--ink)">' + escapeHtml(lbl)
    + ' ' + n1(p.med) + '</text></g>';

  return '<svg class="viz-svg koima-fc-svg" viewBox="0 0 ' + W + ' ' + H + '"'
    + ' preserveAspectRatio="xMidYMid meet" role="img" aria-label="'
    + escapeHtml(cat.label) + ' 향후 ' + KOIMA_FC_MONTHS + '개월 지수 추정 범위">'
    + grid
    + '<text x="2" y="7.5" font-size="7.5" fill="var(--muted)">지수 (2010.12=100 기준)</text>'
    + '<path d="' + up + '" fill="' + color + '" opacity=".14"/>'
    + '<path d="' + dh.trim() + '" fill="none" stroke="' + color + '" stroke-width="1.9"'
    + ' stroke-linejoin="round" stroke-linecap="round"/>'
    + '<path d="' + df.trim() + '" fill="none" stroke="' + color + '" stroke-width="1.7"'
    + ' stroke-dasharray="4 3" stroke-linecap="round"/>'
    + '<line x1="' + X(iBase).toFixed(1) + '" y1="' + padT + '" x2="' + X(iBase).toFixed(1)
    + '" y2="' + (padT + plotH).toFixed(1) + '" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3"/>'
    + '<text x="' + (X(iBase) - 3).toFixed(1) + '" y="' + (padT + 8).toFixed(1)
    + '" text-anchor="end" font-size="7.5" font-weight="700" fill="var(--muted)">실측</text>'
    + '<text x="' + (X(iBase) + 3).toFixed(1) + '" y="' + (padT + 8).toFixed(1)
    + '" text-anchor="start" font-size="7.5" font-weight="700" fill="var(--muted)">추정</text>'
    + tag(iBase + 3, fc.m3, '3개월')
    + tag(n - 1, fc.m6, '6개월')
    + xlab
    + '<line x1="' + padL + '" y1="' + (padT + plotH) + '" x2="' + (padL + plotW)
    + '" y2="' + (padT + plotH) + '" stroke="var(--axis)" stroke-width="1"/>'
    + '</svg>';
}

/** ④ 향후 전망 패널 */
function koimaOutlook(cat, st, fc) {
  if (!cat || !st) return '';
  if (!fc) {
    return '<div class="ii-panel"><h3 class="subhead ii-h">④ 향후 전망 '
      + '<span class="xsi-fc__tag">추정치</span></h3>'
      + '<div class="ii-cap">추세와 변동성을 잴 만큼의 월별 관측치가 없어 전망을 내지 않았습니다.</div></div>';
  }
  const n1 = (v) => v.toFixed(1);
  const pc = (v) => (v > 0 ? '+' : '') + v.toFixed(1) + '%';
  const cell = (lbl, p, ch, sd) => '<div class="koima-fc__box">'
    + '<div class="koima-fc__lbl">' + escapeHtml(lbl) + ' <i>' + escapeHtml(p.ym) + '</i></div>'
    + '<div class="koima-fc__val">' + n1(p.med) + '<span class="koima-fc__pc '
    + iiCls(ch) + '">' + pc(ch) + '</span></div>'
    + '<div class="koima-fc__rng">추정 범위 ' + n1(p.lo) + ' ~ ' + n1(p.hi)
    + ' <span class="koima-fc__sd">±' + sd.toFixed(1) + '%</span></div></div>';
  return '<div class="ii-panel"><h3 class="subhead ii-h">④ 향후 전망 '
    + '<span class="xsi-fc__tag">추정치</span></h3>'
    + '<div class="koima-fc">'
    + '<div class="koima-fc__boxes">'
    + '<div class="koima-fc__box koima-fc__box--now">'
    + '<div class="koima-fc__lbl">현재 지수 <i>' + escapeHtml(fc.baseYm) + '</i></div>'
    + '<div class="koima-fc__val">' + n1(fc.base) + '</div>'
    + '<div class="koima-fc__rng">실측값</div></div>'
    + cell('3개월 후', fc.m3, fc.chg3, fc.sd3)
    + cell('6개월 후', fc.m6, fc.chg6, fc.sd6)
    + '</div>'
    + koimaFcChart(cat, st, fc)
    + '</div>'
    + '<div class="ii-cap">※ 참고용 추정치이며 실제 예측이 아닙니다. 최근 '
    + KOIMA_TREND_WIN + '개월(' + escapeHtml(fc.from) + '~' + escapeHtml(fc.to)
    + ') 지수의 １차 추세를 그대로 연장한 중앙선에, 최근 ' + KOIMA_VOL_WIN
    + '개월 월별 등락의 표준편차(월 ±' + fc.sd.toFixed(1) + '%)를 기간의 제곱근으로 넓힌 '
    + '범위를 음영으로 얹은 것입니다. 시장 전망이나 공급사 제시가와는 무관합니다.</div></div>';
}

/** 시사점 및 대응 방안 3카드 — 단기(빨강)·중장기(파랑)·추가고려(녹색) */
function koimaActions(cat) {
  const ins = koimaInsOf(cat && cat.key);
  const list = (ins && Array.isArray(ins.actions)) ? ins.actions : [];
  if (!list.length) return '';
  const cols = list.map((a) => '<div class="ii-imp ii-imp--' + escapeHtml(a.tone || 'info') + '">'
    + '<div class="ii-imp__h">' + iiImpIcon(a.tone || 'info') + escapeHtml(a.title || '') + '</div>'
    + '<ul class="xsi-act">' + (a.items || []).map((t) => '<li>' + iiEmph(t) + '</li>').join('')
    + '</ul></div>').join('');
  const upd = (_koimaIns && _koimaIns.updated) ? String(_koimaIns.updated) : null;
  return '<div class="ii-panel"><h3 class="subhead ii-h">시사점 및 대응 방안 '
    + '<span class="koima-h__cat">' + escapeHtml(cat.label) + '</span></h3>'
    + '<div class="ii-imps">' + cols + '</div>'
    + '<div class="ii-cap">시황 해설은 주기적으로 갱신됩니다'
    + (upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : '') + '</div></div>';
}

/** 하단 핵심 인사이트 박스 (전체 폭 남색) — 부문 실데이터 방향에 맞는 문구를 고른다 */
function koimaInsightBox(cat, st, fc) {
  const ins = koimaInsOf(cat && cat.key);
  const box = (ins && ins.insight) || null;
  if (!box || !st) return '';
  const dir = fc ? fc.dir : ((st.c6 != null && st.c6 > 3) ? 'up'
    : ((st.c6 != null && st.c6 < -3) ? 'down' : 'flat'));
  const lead = box[dir] || box.flat;
  if (!lead) return '';
  const trend = fc
    ? '<span class="xsi-ins__trend">최근 ' + KOIMA_TREND_WIN + '개월 추세 연장 기준 3개월 후 '
      + (fc.chg3 > 0 ? '+' : '') + fc.chg3.toFixed(1) + '% <i>추정</i></span>'
    : '';
  return '<div class="xsi-ins">'
    + '<div class="xsi-ins__h">핵심 인사이트' + trend + '</div>'
    + '<p class="xsi-ins__lead">' + escapeHtml(lead) + '</p>'
    + (box.action ? '<p class="xsi-ins__act">→ ' + escapeHtml(box.action) + '</p>' : '')
    + '</div>';
}

/** KOIMA 카드 HTML — 유가 카드와 동일한 3단계 빈 상태 */
function renderKoimaHtml() {
  const cap = capSrc('출처: 한국수입협회 국제원자재가격정보', SRC_LINKS.koimaIndex);
  const ok = _koimaData && !_koimaData.error && _koimaData.categories.length;
  const cat = ok ? koimaCatOf(_koimaCat) : null;
  const dis = ok ? '' : ' disabled';

  /* 남색 배너 — 다른 위젯(ICIS·해상정시성·유가·운임지수)과 같은 vizHero 를 그대로 쓴다.
     우측 배지는 '데이터 기준 {지금 고른 부문의 최신 년월}' 이다.
     ★ 제목은 부문과 무관하게 항상 고정이다. vizHero 의 note 인자(제목 뒤 <i>)에
       부문명을 넣었더니 "원자재 원가 부문별 지수 (KOIMA) 유화원료"처럼 붙어 나왔다 —
       부문명은 요약박스·범례·패널 제목 같은 콘텐츠 안에서만 보여 준다. */
  const kHero = (_koimaIns && _koimaIns.hero) || {};
  const kSt0 = (ok && cat) ? koimaStatFull(cat) : null;
  const head = vizHero('mine', kHero.title || '원자재 원가 부문별 지수 (KOIMA)',
    kHero.subtitle || '주요 원자재의 장기 추이와 변동 요인을 분석하여, 향후 방향성을 예측하고 '
      + '구매 의사결정에 활용할 수 있는 인사이트를 제공합니다.',
    kSt0 ? kSt0.ym : (_koimaData && _koimaData.latestPeriod) || '',
    null, kHero.badgePrefix || '데이터 기준', null, '원자재의 장기 추이와 변동 요인을 분석');

  // 1) 부문 탭 8개 — 데이터 없으면 비활성
  const tabList = ok ? koimaCatsOrdered()
    : KOIMA_TAB_ORDER.map((k) => ({ key: k, label: KOIMA_TAB_LABELS[k] || k }));
  const tabs = `<div class="icis-years koima-tabs">${tabList.map((c) =>
    `<button class="icis-year koima-tab${c.key === _koimaCat ? ' is-active' : ''}${ok ? '' : ' is-disabled'}" data-cat="${escapeHtml(c.key)}"${dis}>${escapeHtml(c.label || KOIMA_TAB_LABELS[c.key] || c.key)}</button>`).join('')}</div>`;

  // 2) 연도 + 월 드롭다운 — 로드된 데이터의 실제 범위로 동적 생성(하드코딩 없음)
  let selects;
  if (ok && cat) {
    const end = koimaClampEnd(cat, _koimaEnd) || '';
    const ey = end.slice(0, 4), em = end.slice(5, 7);
    const yOpts = koimaYears(cat).map((y) =>
      `<option value="${y}"${y === ey ? ' selected' : ''}>${y}년</option>`).join('');
    const mOpts = koimaMonths(cat, ey).map((m) =>
      `<option value="${m}"${m === em ? ' selected' : ''}>${Number(m)}월</option>`).join('');
    selects = `<label class="koima-sel"><span>기준</span>
        <select class="koima-year">${yOpts}</select>
        <select class="koima-month">${mOpts}</select></label>
      <span class="koima-avail">수집 범위 ${escapeHtml(cat.rows.length ? cat.rows[0].period : '-')} ~ ${escapeHtml(cat.rows.length ? cat.rows[cat.rows.length - 1].period : '-')}</span>`;
  } else {
    selects = `<label class="koima-sel"><span>기준</span>
      <select class="koima-year" disabled></select>
      <select class="koima-month" disabled></select></label>`;
  }
  const controls = `<div class="koima-controls">${selects}</div>`;

  // 3) 기간 칩
  const chips = `<div class="icis-years koima-ranges">${KOIMA_RANGES.map((r) =>
    `<button class="icis-year koima-range${r.key === _koimaRange ? ' is-active' : ''}${ok ? '' : ' is-disabled'}" data-range="${r.key}"${dis}>${r.label}</button>`).join('')}</div>`;

  /* ★ 부문을 고르기 전 — 버튼만 두고 값은 하나도 내지 않는다.
       (운임지수의 '항로를 선택하세요'와 같은 .icis-prompt 플레이스홀더)
       기준 년월·기간 칩은 고른 부문의 수집 범위로 만들어지므로 함께 감춘다. */
  if (ok && !cat) {
    _koimaChart = null;
    return `<div class="viz-root viz-figure koima-figure">${head}
      ${tabs}
      <div class="icis-prompt">부문을 선택하세요</div>
      ${cap}
    </div>`;
  }

  /* ★ 8개 부문 모두 같은 틀로 나온다. 수치는 부문의 실제 rows 에서 계산하고,
       해설만 koima-insights.json 의 해당 부문 항목에서 가져온다. */
  const st = kSt0;
  const fc = st ? koimaForecast(st.rows) : null;
  const unitLbl = (_koimaIns && _koimaIns.unitLabel) || '지수 (2010.12=100 기준)';
  const unitCap = (_koimaIns && _koimaIns.unitCaption)
    || '이 지수는 2010년 12월을 100으로 기준 삼아, 해당 부문 원자재 가격이 기준시점 대비 '
      + '얼마나 올랐거나 내렸는지를 보여주는 지수입니다.';

  let body;
  if (!_koimaData) {                                   // 1) 데이터 없음
    body = '<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div>';
  } else if (_koimaData.error) {
    body = `<div class="chart-empty">데이터를 불러오지 못했습니다 (${escapeHtml(_koimaData.error)})</div>`;
  } else {
    /* ① 추이 — 기간 버튼을 직접 누르기 전에는 그래프도, 우측 '기간별 변동률'
         표도 내지 않는다. 부문 버튼만으로는 ①이 열리지 않는다.
       ★ 두 요소를 한 덩어리로 묶어 두는 이유: 변동률 표만 남으면 '기간을
         선택하세요' 안내와 수치가 같은 줄에 함께 떠 선택 전인지 후인지
         헷갈린다. ①은 기간을 고른 뒤에만 채운다. */
    const rows = _koimaRange ? koimaSliceRows() : [];
    let trendBody;
    if (!_koimaRange) {
      _koimaChart = null;
      trendBody = '<div class="icis-prompt">기간을 선택하세요</div>';
    } else {
      const evItems = koimaEventItems(cat);
      const refN = evItems.filter((e) => e.ref).length;
      const chartCell = vizUnitCap(unitLbl, false)
        + buildKoimaChart(rows, cat, KOIMA_CHART_H, evItems, st)
        + '<div class="viz-tooltip" id="koimaTooltip"></div>'
        + '<div class="ii-cap ii-cap--chart">' + escapeHtml(unitCap)
          + ' 표시 구간은 위 기간 버튼과 기준 년월을 따릅니다.'
          + (evItems.length ? ' 주요 사건 마커는 이 부문 데이터로 검증한 것이며'
            + (refN ? ', * 표시 ' + refN + '건은 이 부문에서 변동이 뚜렷하지 않아 참고용입니다'
              : '') + '.' : '')
          /* ★ 보이는 기간 밖의 비교 시점은 괄호를 그릴 자리가 없어 빠진다.
             그림에 없다고 값이 없는 게 아니라는 것을 한 줄로 밝힌다. */
          + (_koimaSpans
            ? ' 오른쪽 표의 구간 변동률을 그래프 위에 겹쳐 그립니다 — '
              + '비교 시점이 보이는 기간 밖이면 표에만 남습니다.'
            : '')
        + '</div>';
      trendBody = '<div class="koima-row"><div class="koima-row__main">' + chartCell + '</div>'
        + koimaChangePanel(cat, st) + '</div>';
    }
    // 제목 뒤에는 '지금 그려진 구간'을 적는다 — 수집 전 구간과 헷갈리지 않게,
    // 기간 버튼을 안 골랐을 때만 수집 범위를 보여준다.
    const allRows = ((cat && cat.rows) || []).filter((r) => r.index != null);
    const span = (_koimaRange && rows.length)
      ? '표시 ' + rows[0].period + '~' + rows[rows.length - 1].period
        + ' (' + rows.length + '개월)'
      : (allRows.length ? '수집 ' + allRows[0].period + '~'
        + allRows[allRows.length - 1].period : '');
    const trend = '<div class="ii-panel koima-panel--first">'
      /* ★ 번호(①)를 뗀다 — ②④ 가 없어져 번호가 ①③ 으로 건너뛰었다. */
      + '<h3 class="subhead ii-h">지수 추이'
      + (cat ? ' <span class="koima-h__cat">' + escapeHtml(cat.label)
        + (span ? ' · ' + escapeHtml(span) : '') + '</span>' : '') + '</h3>'
      + trendBody + '</div>';
    /* ★ 뺀 것 — 주요 변동요인 분석(koimaFactors) · 향후 전망(koimaOutlook,
         KPI 3박스 + 추정 그래프) · 시사점 및 대응 방안(koimaActions) ·
         하단 핵심 인사이트(koimaInsightBox). 모두 서술 카드라 그래프가
         말하는 것 위에 문장을 덧대던 자리다.
       ★ 남긴 것 — 지수 추이 그래프와 최근 12개월 표. 둘 다 실측값이다.
       ★ 남은 것도 기간을 고른 뒤에만 낸다. 부문 버튼만으로 열리는 것은
         배너·상단 요약박스·조작부(기준 년월·기간 칩)와 안내 문구까지다
         — 섹션 공통 규칙과 같다.
       함수는 모두 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
    body = trend + (_koimaRange ? koimaRecentPanel(cat, st) : '');
  }
  const koimaSum = (ok && cat && st) ? koimaSum4(cat, st, fc) : '';
  return `<div class="viz-root viz-figure koima-figure">${head}${koimaSum}${tabs}${controls}${chips}${body}${cap}</div>`;
}

/** ③ 최근 12개월 지수 현황 — 기존 2열 표를 그대로 쓰고 패널로만 감싼다.
 *  ★ 기간칩과 무관하게 '기준 년월에서 12개월'을 보여준다(표 제목에 구간을 적는다). */
function koimaRecentPanel(cat, st) {
  if (!cat || !st) return '';
  const rows = st.rows.slice(-12);
  if (!rows.length) return '';
  /* ★ 번호(③)를 뗀다 — 위와 같은 이유. */
  return '<div class="ii-panel"><h3 class="subhead ii-h">최근 12개월 지수 현황</h3>'
    + '<div class="koima-recent">' + koimaRecentTable(rows, cat) + '</div></div>';
}

/** 기간별 변동률을 차트 위에 '구간 자'로 얹는다(표의 다섯 줄과 같은 값).
 *
 *  ★ 왜 이 모양인가: 다섯 구간은 모두 같은 기준월에서 끝난다. 시작점만 다르고
 *    끝이 같으니, 오른쪽 끝을 공유하는 중첩 괄호가 가장 정직한 그림이다.
 *    화살표를 다섯 개 그으면 서로 엉켜 어느 선이 어느 구간인지 알 수 없다.
 *  ★ 보이는 구간 안에 비교 시점이 있는 것만 그린다 — '1년' 으로 보는데
 *    12개월 전 점이 화면 밖이면 괄호를 그릴 자리가 없다.
 *  ★ 비교 시점이 같은 구간끼리는 한 줄로 합친다. 기준월이 6월이면
 *    '전년 동월 대비' 와 '최근 12개월' 이 같은 점을 가리킨다.
 */
function koimaSpansSvg(st, periods, values, X, Y, padL, padT, plotW, plotH) {
  if (!st) return '';
  const iEnd = periods.lastIndexOf(st.ym);
  if (iEnd < 1) return '';
  const defs = [
    { s: '전월', pct: st.mom, at: st.momAt },
    { s: '전년 동월', pct: st.yoy, at: st.yoyAt },
    { s: '3개월', pct: st.c3, at: st.at3 },
    { s: '6개월', pct: st.c6, at: st.at6 },
    { s: '12개월', pct: st.c12, at: st.at12 },
  ];
  const byRef = new Map();
  defs.forEach((d) => {
    if (d.pct == null || !isFinite(d.pct) || !d.at) return;
    const i = periods.indexOf(d.at.period);
    if (i < 0 || i >= iEnd) return;
    const cur = byRef.get(d.at.period);
    if (cur) { cur.names.push(d.s); return; }
    byRef.set(d.at.period, { i: i, pct: d.pct, names: [d.s], at: d.at });
  });
  const items = [...byRef.values()].sort((a, b) => b.i - a.i);   // 짧은 구간부터
  if (!items.length) return '';

  /* 괄호를 놓을 밴드 — 괄호가 걸치는 구간의 선이 위쪽에 있으면 아래에 둔다.
     ★ 위쪽 padT+13 / +22 줄은 주요 사건 마커 라벨이 쓰고 있다. 위에 둘 때는
       그 아래(+32)부터 시작해 겹치지 않게 한다. */
  const iFrom = items[items.length - 1].i;
  const seg = values.slice(iFrom, iEnd + 1).filter((v) => v != null);
  const yTopOfLine = seg.length ? Y(Math.max.apply(null, seg)) : padT + plotH;
  const ROW = 12, FS = 7.5;
  const useTop = (yTopOfLine > padT + plotH * 0.45);   // 선이 아래쪽에 모여 있다
  const y0 = useTop ? (padT + 32) : (padT + plotH - 8);
  const rowY = (k) => (useTop ? y0 + k * ROW : y0 - k * ROW);

  /* 양 끝 동그라미 — 올리면 그 시점의 년월·지수를 낸다.
     ★ 괄호만 보면 '이 점이 언제 얼마였나' 가 빠진다. 오른쪽 표의 '비교 시점'
       칸을 눈으로 옮기지 않아도 되게 점 위에서 바로 알려 준다.
     ★ 자바스크립트 배선 없이 CSS :hover 로만 — 이 차트는 부문·기간·기준월을
       건드릴 때마다 통째로 다시 그려져서, 배선을 걸면 매번 다시 걸어야 한다. */
  const n2 = (v) => (v == null || !isFinite(v) ? '\u2014' : v.toFixed(2));
  const dot = (cx, cy, c, label) => {
    const FS2 = 7.5, bh = 13;
    const bw = vizTextW(label, FS2) + 12;
    const bx = Math.max(padL, Math.min(cx - bw / 2, padL + plotW - bw));
    const above = (cy - bh - 5) > padT;
    const by = above ? (cy - bh - 5) : (cy + 5);
    return '<g class="koima-sp__pt">'
      + '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="1.9" fill="' + c + '"/>'
      + '<circle class="koima-sp__hit" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1)
      + '" r="7" fill="transparent"/>'
      + '<g class="koima-sp__tip">'
      + '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + bw.toFixed(1)
      + '" height="' + bh + '" rx="4"/>'
      + '<text x="' + (bx + bw / 2).toFixed(1) + '" y="' + (by + 9).toFixed(1)
      + '" text-anchor="middle" font-size="' + FS2 + '">' + escapeHtml(label) + '</text>'
      + '</g></g>';
  };

  const out = items.map((it, k) => {
    const up = it.pct >= 0;
    const c = up ? 'var(--accent)' : 'var(--blue)';
    const x0 = X(it.i), x1 = X(iEnd), y = rowY(k);
    const txt = it.names.join('·') + '  ' + (up ? '▲ +' : '▼ ')
      + it.pct.toFixed(2) + '%';
    const tw = vizTextW(txt, FS);
    // 괄호가 글자보다 좁으면 라벨을 괄호 왼쪽 바깥에 붙인다(뷰박스 안으로 당긴다)
    const fits = (x1 - x0) > tw + 10;
    const lx = fits ? (x0 + x1) / 2 : Math.max(padL + tw / 2, x0 - 5 - tw / 2);
    const stub = 3.5, dir = useTop ? 1 : -1;          // 괄호 끝을 선 쪽으로 꺾는다
    /* ★ 점은 괄호 줄이 아니라 '곡선 위 그 값 자리'에 찍는다.
       예전에는 괄호 줄에 같이 붙여 놨더니, 전년 동월 57.93 인데 점은 y축
       30 근처에 있어 그 시점의 값처럼 잘못 읽혔다. 괄호 줄은 구간 길이를
       보여 주는 자일 뿐이므로, 값은 곡선 위에 찍고 둘을 점선으로 잇는다. */
    const v0 = (values[it.i] != null) ? values[it.i] : it.at.index;
    const yv = Y(v0);
    return '<g class="koima-span">'
      + '<path d="M' + x0.toFixed(1) + ' ' + (y + stub * dir).toFixed(1)
      + ' L' + x0.toFixed(1) + ' ' + y.toFixed(1)
      + ' L' + x1.toFixed(1) + ' ' + y.toFixed(1)
      + ' L' + x1.toFixed(1) + ' ' + (y + stub * dir).toFixed(1) + '"'
      + ' fill="none" stroke="' + c + '" stroke-width="1.1" opacity=".85"/>'
      /* ★ 구간 이름표를 점보다 먼저 그린다. 뒤에 그리면 흰 테두리를 두른
         이 글자가 말풍선 위에 얹혀 두 글자가 겹쳐 읽혔다. */
      + '<text x="' + lx.toFixed(1) + '" y="' + (y - 3).toFixed(1) + '" text-anchor="middle"'
      + ' font-size="' + FS + '" font-weight="800" fill="' + c + '"'
      + ' paint-order="stroke" stroke="var(--card)" stroke-width="2.6">'
      + escapeHtml(txt) + '</text>'
      // 괄호 줄 ↔ 곡선 위 실제 값 — 가는 점선으로 잇는다
      + '<line x1="' + x0.toFixed(1) + '" y1="' + y.toFixed(1)
      + '" x2="' + x0.toFixed(1) + '" y2="' + yv.toFixed(1) + '" stroke="' + c
      + '" stroke-width="0.9" stroke-dasharray="2 2" opacity=".45"/>'
      + dot(x0, yv, c, '비교 ' + it.at.period + ' \u00b7 ' + n2(v0))
      + '</g>';
  }).join('');

  /* 기준월 점은 하나만 찍는다 — 네 구간이 모두 같은 점에서 끝난다.
     세로 점선은 곡선 위 값부터 가장 먼 괄호 줄까지 한 번에 긋는다. */
  const vEnd = (values[iEnd] != null) ? values[iEnd] : st.v;
  const yEnd = Y(vEnd);
  const ys = items.map((it, k) => rowY(k)).concat([yEnd]);
  const base = '<g class="koima-span">'
    + '<line x1="' + X(iEnd).toFixed(1) + '" y1="' + Math.min.apply(null, ys).toFixed(1)
    + '" x2="' + X(iEnd).toFixed(1) + '" y2="' + Math.max.apply(null, ys).toFixed(1)
    + '" stroke="var(--slate)" stroke-width="0.9" stroke-dasharray="2 2" opacity=".45"/>'
    + dot(X(iEnd), yEnd, 'var(--ink)', '기준 ' + st.ym + ' \u00b7 ' + n2(vEnd))
    + '</g>';

  return '<g class="koima-spans" aria-hidden="true">' + out + base + '</g>';
}

/** 단일 시리즈 월별 선그래프 (dot 없음, Y축 auto — 0에서 시작하지 않음) */
function buildKoimaChart(rows, cat, hOpt, evItems, st) {
  const n = rows.length;
  if (!n || !cat) { _koimaChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  const color = KOIMA_COLORS[cat.key] || 'var(--accent)';
  const periods = rows.map((r) => r.period);
  const values = rows.map((r) => (r.index == null ? null : r.index));
  const all = values.filter((v) => v != null);
  if (!all.length) { _koimaChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }

  // domain ['auto','auto'] 대응: 0으로 내리지 않고 데이터 범위 ±8% 여백만 둔다
  let ymin = Math.min(...all), ymax = Math.max(...all);
  const yp = (ymax - ymin) * 0.08 || Math.max(1, ymax * 0.05);
  ymin -= yp; ymax += yp;

  // ★ 뷰박스 높이만 이 차트에서 늘린다(공용 VIZ_H 를 바꾸면 대시보드 차트가 전부 커진다).
  //   padT 는 Y축 단위 라벨 한 줄을 얹을 만큼만 더 띄운다 — 눈금값과 겹치지 않게.
  const W = VIZ_W, H = (hOpt && isFinite(hOpt)) ? hOpt : VIZ_H;
  const padL = 42, padR = 16, padT = VIZ_PAD_T + 9, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${val.toFixed(val >= 100 ? 0 : 1)}</text>`;
  }).join('');

  const xticks = vizTickIdx(n, plotW).map((i) => {
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(periods[i])}</text>`;
  }).join('');

  let d = '', started = false;
  values.forEach((v, i) => {
    if (v == null) return;
    d += `${started ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `; started = true;
  });
  const line = d ? `<path d="${d.trim()}" fill="none" stroke="${color}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"/>` : '';

  _koimaChart = { periods, values, label: cat.label, color, geom: { X, Y, n, W, padL } };
  console.log('[koima] 차트 · %s · %s~%s · %d개 점', cat.label, periods[0], periods[n - 1], n);

  /* ★ 구간 자는 켜고 끌 수 있게 둔다 — 값이 다섯 줄이라 짧은 기간으로 보면
       선 위가 빽빽해진다. 기본값은 켜 둔다(오른쪽 표와 같은 값을 그림에서
       바로 짚을 수 있는 게 이 카드의 요점이라서). */
  return `<div class="viz-legend koima-legend"><span class="viz-legend__item">
      <span class="viz-legend__swatch" style="background:${color}"></span>${escapeHtml(cat.label)} 지수</span>
      <button type="button" class="koima-spanbtn${_koimaSpans ? ' is-on' : ''}" data-koima-spans
        title="오른쪽 '기간별 변동률' 다섯 줄을 그래프 위에 구간으로 표시합니다">구간 변동률</button></div>
    <svg class="viz-svg koima-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(cat.label)} 월간 지수">
      <text x="2" y="7.5" font-size="7.5" fill="var(--muted)">${escapeHtml((_koimaIns && _koimaIns.unitLabel) || '지수 (2010.12=100 기준)')}</text>
      ${grid}${xticks}${line}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="koima-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="koima-dots"></g>
      <rect class="koima-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
      ${vizEventsSvg(evItems || [], rows.map((r) => r.period), X, padT, plotH, W)}
      ${_koimaSpans ? koimaSpansSvg(st, periods, values, X, Y, padL, padT, plotW, plotH) : ''}
    </svg>`;
}

/** 차트 아래 최근 12개월 표 — 원본처럼 2열(6행씩) 배치, 최신월이 왼쪽 위 */
function koimaRecentTable(rows, cat) {
  if (!rows.length || !cat) return '';
  const recent = rows.slice(-12).reverse();        // 최신 → 과거
  const half = Math.ceil(recent.length / 2);
  const left = recent.slice(0, half), right = recent.slice(half);
  const cells = (r) => (r
    ? `<td class="koima-t__p">${escapeHtml(r.period)}</td>
       <td class="koima-t__v">${r.index == null ? '-' : r.index.toFixed(2)}</td>
       <td>${koimaDelta(r.momValue, r.momPct)}</td>
       <td>${koimaDelta(r.yoyValue, r.yoyPct)}</td>`
    : '<td colspan="4" class="koima-t__blank"></td>');
  const body = left.map((r, i) => `<tr>${cells(r)}${cells(right[i])}</tr>`).join('');
  const hg = '<th>기간</th><th>부문별 지수</th><th>전월비(%)</th><th>전년비(%)</th>';
  return `<h3 class="subhead koima-t__head">${escapeHtml(cat.label)} 최근 ${recent.length}개월</h3>
    <div class="koima-t__wrap"><table class="koima-t">
      <thead><tr>${hg}${hg}</tr></thead><tbody>${body}</tbody>
    </table></div>`;
}

/** 크로스헤어 + 툴팁 (연-월 · 부문 · 지수) */
function wireKoimaChart() {
  const fig = document.querySelector('#materialRoot .koima-figure');
  const tip = document.getElementById('koimaTooltip');
  if (!fig || !tip || !_koimaChart) return;
  const svg = fig.querySelector('.koima-svg');
  if (!svg) return;
  const overlay = svg.querySelector('.koima-overlay');
  const cross = svg.querySelector('.koima-cross');
  const dots = svg.querySelector('.koima-dots');
  const c = _koimaChart, g = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  overlay.addEventListener('mousemove', (evt) => {
    const rect = svg.getBoundingClientRect();
    const sx = (evt.clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const v = c.values[i];
    if (v == null) { clear(); return; }
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    dots.innerHTML = `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3" fill="${c.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.periods[i])}</div>
      <div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${c.color}"></span><span>${escapeHtml(c.label)}</span><span class="viz-tt-val">${v.toFixed(2)}</span></div>`;
    const fr = fig.getBoundingClientRect();
    let left = evt.clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = evt.clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${evt.clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  });
  overlay.addEventListener('mouseleave', clear);
}

/** 탭·드롭다운·칩 이벤트 (검색 버튼 없음 — 바꾸면 즉시 다시 그린다) */
function wireKoimaControls(root) {
  const fig = root.querySelector('.koima-figure');
  if (!fig) return;
  const tabsEl = fig.querySelector('.koima-tabs');
  if (tabsEl) tabsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.koima-tab');
    if (!b || b.disabled) return;
    // 부문을 바꾸면 이전 부문 값은 전부 버리고 새 부문으로 다시 계산한다
    _koimaCat = b.dataset.cat;
    _koimaChart = null;
    const cat = koimaCatOf(_koimaCat);
    // 끝점 보정 — 희소금속(2010-01~)처럼 구간이 짧은 부문으로 옮길 때 필요하다.
    // 아직 끝점이 없으면(첫 선택) 그 부문의 마지막 관측월로 잡힌다.
    if (cat) _koimaEnd = koimaClampEnd(cat, _koimaEnd);
    // ★ 기간도 함께 비운다 — 부문을 바꾸면 새 부문에서 기간을 다시 골라야
    //   그래프가 나온다. (부문 버튼만으로 ①이 열리지 않게 하는 규칙)
    _koimaRange = null;
    renderMaterial();
  });
  const chipsEl = fig.querySelector('.koima-ranges');
  if (chipsEl) chipsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.koima-range');
    if (!b || b.disabled) return;
    _koimaRange = b.dataset.range;
    renderMaterial();
  });
  fig.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-koima-spans]');
    if (!b) return;
    _koimaSpans = !_koimaSpans;
    renderMaterial();
  });
  const yEl = fig.querySelector('.koima-year');
  const mEl = fig.querySelector('.koima-month');
  if (yEl) yEl.addEventListener('change', () => {
    const cat = koimaCatOf(_koimaCat);
    if (!cat) return;
    const ms = koimaMonths(cat, yEl.value);
    // 연도를 바꾸면 그 연도에 있는 월로 맞춘다(현재 월이 없으면 마지막 월)
    const want = mEl && ms.includes(mEl.value) ? mEl.value : ms[ms.length - 1];
    if (want) _koimaEnd = `${yEl.value}-${want}`;
    renderMaterial();
  });
  if (mEl) mEl.addEventListener('change', () => {
    if (yEl) _koimaEnd = `${yEl.value}-${mEl.value}`;
    renderMaterial();
  });
  if (_koimaRange && _koimaData && !_koimaData.error) wireKoimaChart();
}

/** 대시보드 메인 요약용 한 줄: 유화원료 최신 지수 + 전월비.
 *  ★ 메인 그리드에서는 .panel-body가 150px로 잘리므로 materialRoot 맨 위에 둔다.
 *    포커스(원자재 섹션) 화면에서는 CSS로 숨겨 기존 카드 배치를 바꾸지 않는다. */
function renderKoimaSummaryHtml() {
  const cat = koimaCatOf(KOIMA_DEFAULT_CAT);
  if (!cat || !cat.rows || !cat.rows.length) return '';
  const r = cat.rows[cat.rows.length - 1];
  const color = KOIMA_COLORS[cat.key] || 'var(--accent)';
  return `<div class="koima-oneline">
    <span class="koima-oneline__dot" style="background:${color}"></span>
    <span class="koima-oneline__lbl">KOIMA ${escapeHtml(cat.label)}</span>
    <b class="koima-oneline__val">${r.index == null ? '-' : r.index.toFixed(2)}</b>
    <span class="koima-oneline__meta">${escapeHtml(r.period)} · 전월비 ${koimaDelta(r.momValue, r.momPct)}</span>
  </div>`;
}


/* ── 일일 국제원자재가격 (KOIMA) — 순수 추가 카드 ───────────────────────────
   ★ 월간 부문별 지수 카드와 데이터 모양이 다르다(일별 · 품목 2단 구조 ·
     전일/전주/전월 3종 증감 · 전주평균/전월평균). 코드를 복사하지 않고 새로 작성했다.
   ★ 데이터는 미리 수집해 둔 정적 JSON(public/data/koima-price.json)을 읽는다.
     60개 품목 수집에 약 167초가 걸려 요청 시점에 수집하면 업데이트 버튼이 그만큼 멈추고
     Vercel 함수 한도(최대 60초)도 넘긴다. 파일로 두면 어디서나 즉시 로드된다.
     데이터 갱신은 `python koima_price.py` 를 돌려 이 파일을 다시 만드는 방식.
   저장 구조: categories[{no,key,label,items:[{no,name,unit,market,spotFutures,
              weekAvg,monthAvg,rows:[{date,price,domValue,domPct,wowValue,wowPct,
              momValue,momPct}]}]}]  */

// 정적 데이터 파일(상대경로). Flask(static_folder='.')·정적 서버·Vercel 모두 동일 경로로 서빙된다.
const KP_DATA_URL = 'public/data/koima-price.json';
// 부문 색(품목 단일 시리즈에 부문 색을 쓴다)
const KP_COLORS = {
  petchem: '#C8102E', textile: '#0EA5E9', steel: '#3B82F6',
  nonferrous: '#64748B', rare: '#DB2777',
};
// 1단계(데이터 없음)에서도 탭 이름을 보여주기 위한 폴백 라벨 + 표시 순서
const KP_TABS = [
  { key: 'petchem', label: '유화원료' }, { key: 'textile', label: '섬유원료' },
  { key: 'steel', label: '철강재' }, { key: 'nonferrous', label: '비철금속' },
  { key: 'rare', label: '희소금속' },
];
const KP_RANGES = [
  { key: '1m', label: '1개월', days: 30 }, { key: '6m', label: '6개월', days: 182 },
  { key: '1y', label: '1년', days: 365 }, { key: 'all', label: '전체', days: null },
];

let _kpData = null;    // {baseDate,categories:[...]} | {error} | null
let _kpCat = null;     // 선택 부문 key
let _kpItem = null;    // 선택 품목 no (숫자)
let _kpRange = null;   // 선택 기간(null=미선택 → "품목과 기간을 선택하세요")
let _kpDate = null;    // 기준일(YYYY-MM-DD) — null 이면 품목의 마지막 관측일
let _kpChart = null;
let _kpBusy = false;   // 수집 진행 중(업데이트 버튼이 켠다)

/** 부문 찾기 */
function kpCatOf(key) {
  if (!_kpData || _kpData.error) return null;
  return _kpData.categories.find((c) => c.key === key) || null;
}

/** 표시 순서대로 정렬된 부문 목록 */
function kpCatsOrdered() {
  if (!_kpData || _kpData.error) return [];
  const cs = _kpData.categories;
  const known = KP_TABS.map((t) => cs.find((c) => c.key === t.key)).filter(Boolean);
  return known.concat(cs.filter((c) => !KP_TABS.some((t) => t.key === c.key)));
}

/** 선택 부문의 품목 찾기 */
function kpItemOf(cat, no) {
  if (!cat || !cat.items.length) return null;
  return cat.items.find((i) => String(i.no) === String(no)) || null;
}

/** 부문의 첫 품목 no (부문 변경 시 리셋용) */
function kpFirstItemNo(cat) {
  return (cat && cat.items.length) ? cat.items[0].no : null;
}

/** 기간 칩 → 표시할 rows. 마지막 날짜에서 N일 소급. */
/** 기준일 — 고른 날짜를 이 품목이 실제로 가진 관측일로 맞춘다.
 *  ★ 품목마다 수집 구간이 다르고 주말·휴일은 값이 없다. 고른 날에 값이 없으면
 *    그 이전의 가장 가까운 관측일을 쓴다(원본 화면도 그렇게 동작한다).
 *  ★ 고른 날이 수집 구간보다 앞이면 첫 관측일로 붙인다. */
function kpEndRow(item) {
  const rs = (item && item.rows) || [];
  if (!rs.length) return null;
  if (!_kpDate) return rs[rs.length - 1];
  let hit = null;
  for (let i = 0; i < rs.length; i += 1) {
    if (rs[i].date <= _kpDate) hit = rs[i]; else break;
  }
  return hit || rs[0];
}

function kpSliceRows(item) {
  if (!item || !item.rows.length || !_kpRange) return [];
  // ★ 끝점을 기준일로 잡는다 — 날짜를 고치면 그래프도 같이 그 날까지만 그린다
  const endRow = kpEndRow(item);
  const upto = endRow ? item.rows.filter((r) => r.date <= endRow.date) : item.rows;
  const rng = KP_RANGES.find((r) => r.key === _kpRange);
  if (!rng || rng.days == null) return upto;
  if (!upto.length) return upto;
  const end = new Date(upto[upto.length - 1].date + 'T00:00:00');
  const from = new Date(end.getTime() - rng.days * 86400000);
  const fromStr = from.toISOString().slice(0, 10);
  return upto.filter((r) => r.date >= fromStr);
}

/** 숫자 표기(가격) — 소수 2자리 + 천단위 구분 */
function kpPrice(v) {
  return v == null ? '-' : Number(v).toLocaleString('en-US',
    { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** 응답 저장. 다른 카드 상태는 건드리지 않는다. */
function applyKoimaPriceUpdate(data) {
  if (data && data.status === 'ok' && Array.isArray(data.categories) && data.categories.length) {
    _kpData = { baseDate: data.baseDate, days: data.days, categories: data.categories,
      failures: data.failures || [] };
    /* ★ 부문·품목을 기본 선택하지 않는다 — 섹션 공통 규칙(1차 필터를 직접
         누르기 전에는 요약박스까지 아무것도 내지 않는다). 예전에는 여기서
         유화원료를 자동으로 골라 버튼을 누르지 않아도 숫자가 떠 있었다. */
    _kpCat = null; _kpItem = null; _kpRange = null; _kpChart = null;
    const counts = data.categories.map((c) => `${c.label} ${c.items.length}개`).join(' · ');
    console.log('[koima-price] 기준일 %s · 부문별 품목 수: %s', data.baseDate, counts);
    if (_kpData.failures.length) {
      console.warn('[koima-price] 실패 %d건:', _kpData.failures.length, _kpData.failures);
    }
  } else {
    _kpData = { error: (data && data.reason) || '데이터 없음' };
  }
  renderMaterial();
}

/** 업데이트 버튼이 호출: 미리 수집해 둔 정적 JSON을 읽는다(즉시 완료).
 *  파일이 없으면(404) 수집 스크립트를 돌리라는 안내를 카드에 표시한다. */
async function fetchKoimaPrice() {
  _kpBusy = true;
  renderMaterial();
  try {
    const res = await fetch(KP_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 — python koima_price.py 를 실행해 생성하세요');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    _kpBusy = false;
    applyKoimaPriceUpdate(data);
  } catch (e) {
    _kpBusy = false;
    _kpData = { error: (e && e.message) || String(e) };
    console.warn('[koima-price] 로드 실패:', e, '(경로:', KP_DATA_URL, ')');
    renderMaterial();
  }
}

/* ── KOIMA (월간 부문별 지수 · 일일 국제원자재가격) ─────────────────────────
   ★ 이 두 카드는 부문·품목·기간을 바꿀 때마다 renderMaterial() 이 다시 도므로
     요약 배지가 늘 현재 선택을 따라간다(유가 카드처럼 [조회] 단계가 없다).
   ★ 전월비·전년비는 KOIMA 가 직접 계산해 준 momPct/yoyPct 를 그대로 쓴다 —
     일별 자료를 월말끼리 비교하는 것보다 정확하다(msBadgesHtml 의 given 인자). */

/* ── 1) 월간 부문별 지수 ─────────────────────────────────────────────── */

/* ── 2) 일일 국제원자재가격 ──────────────────────────────────────────── */

/** 카드 HTML — 3단계 빈 상태 */
/* ══ 일일 국제원자재가격 인사이트 대시보드 ═════════════════════════════════
   배너 → 요약 5박스 → ① 추이+이벤트 → ② 변동요인 5카드 → ③ 최근 12개월 표
   → ④ 시나리오 3단 → ⑤ 시사점 3카드 → 하단 핵심요약
   ★ 조작부(부문 5버튼 · 품목 드롭다운 · 기간 4버튼)는 건드리지 않는다.
   ★★ 기간 버튼을 누르기 전에는 위 전부를 내지 않는다(섹션 공통 규칙).
   ★★★ 화면의 숫자는 전부 그 품목의 실제 rows 에서 계산한다. 60개 품목의
     개별 사건까지 확인할 수는 없으므로 ① 마커는 '구간의 방향과 실제 변동폭'만
     데이터에서 뽑고, 원인은 일반화된 문구로 둔다(단정하지 않는다). */
const KP_INS_URL = 'public/data/kp-insights.json';
let _kpIns = null;

const KP_CHART_H = 250;      // ① 차트 뷰박스 높이 — 옆 패널과 키를 맞춘다
// 기간별 변동률을 그래프 위에 구간 자로 겹쳐 볼지 (범례 줄의 [구간 변동률] 버튼)
let _kpSpans = true;        // (쓰지 않는다 — 구간 변동률을 걷어냈다)
/* 카드를 누르면 그래프에 표시한다 — 둘은 따로 켜고 끈다.
   현재가격 카드 → 현재값 점 · 전월대비 카드 → 전월 대비 점선 구간 */
let _kpNow = false;
let _kpMom = false;
/* 주요 이슈 — 아래 카드에서 고른 사건 하나만 그래프에 찍는다('날짜|제목', '' 이면 없음) */
let _kpEv = '';
const KP_FC_MONTHS = 3;      // ④ 전망 지평(개월)
const KP_TREND_WIN = 12;     // 추세를 재는 창(개월)
const KP_VOL_WIN = 12;       // 변동성을 재는 창(개월)
const KP_DAY_ROWS = 12;      // 일별 시세 표에 싣는 줄 수(원본처럼 2열 × 6줄)
const KP_EV_MAX = 4;         // ① 마커 최대 개수(지금은 쓰지 않는다 — 사건 수가 적다)
const KP_EV_MIN_PCT = 4;     // (예전 자동 구간 탐지용 — 지금은 쓰지 않는다)
const KP_EV_WIN = 60;        // 사건 뒤 영향을 재는 기간(거래일, 약 3개월)
const KP_EV_REF_PCT = 5;     // 이만큼도 안 움직였으면 * 참고용으로 표시

async function fetchKpInsights() {
  try {
    const res = await fetch(KP_INS_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _kpIns = d;
  } catch (e) {
    _kpIns = null;
    console.warn('[kp-insights] 로드 실패:', e);
  }
  renderMaterial();
}

/** 품목 해설 — 품목 개별 해설이 있으면 그것, 없으면 부문 기본값 */
function kpiInsOf(cat, item) {
  if (!_kpIns) return null;
  const byItem = _kpIns.items && item ? _kpIns.items[String(item.no)] : null;
  if (byItem) return byItem;
  return (_kpIns.cats && cat) ? (_kpIns.cats[cat.key] || null) : null;
}

/** 일별 rows → 기간 평균 묶음. gran='m'(월) | 'w'(주) */
function kpiAgg(rows, gran) {
  const g = [];
  const idx = {};
  (rows || []).forEach((r) => {
    if (r.price == null || !isFinite(r.price)) return;
    let k;
    if (gran === 'w') {
      // 주 단위 — 관측일을 7일씩 묶는다(요일 계산 없이 안정적으로)
      const t = Math.floor(new Date(r.date + 'T00:00:00').getTime() / 86400000);
      k = String(Math.floor(t / 7));
    } else {
      k = r.date.slice(0, 7);
    }
    if (idx[k] == null) { idx[k] = g.length; g.push({ k: k, date: r.date, sum: 0, n: 0 }); }
    const b = g[idx[k]];
    b.sum += r.price; b.n += 1; b.date = r.date;
  });
  return g.map((b) => ({ k: b.k, date: b.date, v: b.sum / b.n }));
}

/** 품목 통계 — 요약박스·시나리오·요약문이 모두 이 값을 쓴다 */
function kpiStat(item) {
  // ★ 기준일까지만 본다 — 요약·기간별 변동률이 고른 날짜를 따라간다
  const endRow = kpEndRow(item);
  const rows = ((item && item.rows) || [])
    .filter((r) => r.price != null && isFinite(r.price)
      && (!endRow || r.date <= endRow.date));
  if (rows.length < 2) return null;
  const last = rows[rows.length - 1];
  const m = kpiAgg(rows, 'm');
  const back = (n) => (m.length > n ? m[m.length - 1 - n] : null);
  const pc = (a, b) => ((a != null && b != null && b) ? ((a - b) / b) * 100 : null);
  const cur = m.length ? m[m.length - 1].v : null;
  const w12 = m.slice(-12).map((x) => x.v);
  const mx = rows.reduce((a, b) => (b.price > a.price ? b : a), rows[0]);
  const mn = rows.reduce((a, b) => (b.price < a.price ? b : a), rows[0]);
  return {
    date: last.date, price: last.price,
    dom: last.domPct, wow: last.wowPct, mom: last.momPct,
    monthly: m, curMonth: cur,
    avg12: w12.length ? w12.reduce((a, b) => a + b, 0) / w12.length : null,
    avgFrom: m.length ? m[Math.max(0, m.length - 12)].k : '', avgTo: m.length ? m[m.length - 1].k : '',
    avgN: w12.length,
    c3: pc(cur, (back(3) || {}).v), c6: pc(cur, (back(6) || {}).v),
    c12: pc(cur, (back(12) || {}).v),
    at3: back(3), at6: back(6), at12: back(12),
    max: { v: mx.price, date: mx.date }, min: { v: mn.price, date: mn.date },
    n: rows.length, from: rows[0].date, to: last.date,
  };
}

/** ④ 전망 — 월별 평균의 추세 + 변동성. 통계적 추정이고 예측모델이 아니다. */
function kpiForecast(monthly) {
  const v = (monthly || []).map((x) => x.v).filter((x) => x != null && isFinite(x));
  if (v.length < 8) return null;
  const xs = v.slice(-KP_TREND_WIN), n = xs.length;
  const xm = (n - 1) / 2, ym = xs.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  xs.forEach((y, i) => { num += (i - xm) * (y - ym); den += (i - xm) * (i - xm); });
  if (!den) return null;
  const slope = num / den, base = v[v.length - 1];
  const w = v.slice(-(KP_VOL_WIN + 1)), r = [];
  for (let i = 1; i < w.length; i += 1) if (w[i - 1] > 0 && w[i] > 0) r.push(Math.log(w[i] / w[i - 1]));
  if (r.length < 3) return null;
  const rm = r.reduce((a, b) => a + b, 0) / r.length;
  const sd = Math.sqrt(r.reduce((a, b) => a + (b - rm) * (b - rm), 0) / (r.length - 1));
  const sdH = sd * Math.sqrt(KP_FC_MONTHS);
  const med = Math.max(0, base + slope * KP_FC_MONTHS);
  const chg = base ? ((med - base) / base) * 100 : 0;
  return {
    base: base, med: med, sd: sd * 100, sdH: sdH * 100,
    up: [base * Math.exp(sdH * 0.5), base * Math.exp(sdH)],
    mid: [Math.min(base, med) * Math.exp(-sdH * 0.35), Math.max(base, med) * Math.exp(sdH * 0.35)],
    dn: [base * Math.exp(-sdH), base * Math.exp(-sdH * 0.5)],
    chgPct: chg, dir: (chg > 3 ? 'up' : (chg < -3 ? 'down' : 'flat')),
    from: monthly[Math.max(0, monthly.length - KP_TREND_WIN)].k,
    to: monthly[monthly.length - 1].k,
  };
}

/** ① 이벤트 마커 — 표시 구간에서 '연속 상승/하락 구간'을 찾아 변동폭 큰 것만.
 *  ★ 개별 사건을 단정하지 않는다. 방향과 실제 변동폭은 데이터에서 계산하고
 *    원인은 일반화된 문구(JSON eventText)로 둔다. */
function kpiEvents(rows, cat, item) {
  const evs = (_kpIns && Array.isArray(_kpIns.events)) ? _kpIns.events : [];
  const rs = (rows || []).filter((r) => r.price != null && isFinite(r.price));
  if (!evs.length || rs.length < 2) return [];
  const ck = (cat && cat.key) || '';
  const nm = String((item && item.name) || '');
  const out = [];
  evs.forEach((e) => {
    // 이 부문/품목의 사건인가
    if (Array.isArray(e.cats) && e.cats.length && e.cats.indexOf(ck) < 0) return;
    if (Array.isArray(e.nameHas) && e.nameHas.length
      && !e.nameHas.some((t) => nm.indexOf(t) >= 0)) return;
    // 지금 보고 있는 구간 안에 있는 사건만 — 밖이면 찍을 자리가 없다
    if (!e.date || e.date < rs[0].date || e.date > rs[rs.length - 1].date) return;
    const i0 = rs.findIndex((r) => r.date >= e.date);
    if (i0 < 0) return;
    const b = rs[i0].price;
    if (!b) return;
    /* ★ 사건 뒤에 이 품목이 실제로 얼마나 움직였는지는 자료로 직접 잰다.
       해설이 주장하는 폭을 옮겨 적지 않는다 — 품목마다 다르게 움직인다. */
    const win = (e.winDays && isFinite(e.winDays)) ? e.winDays : KP_EV_WIN;
    let ext = b, extAt = rs[i0].date, k = 0;
    for (let x = i0; x < rs.length && k <= win; x += 1, k += 1) {
      if (Math.abs(rs[x].price - b) > Math.abs(ext - b)) { ext = rs[x].price; extAt = rs[x].date; }
    }
    const imp = ((ext - b) / b) * 100;
    const ref = Math.abs(imp) < KP_EV_REF_PCT;
    out.push({
      date: e.date, ref: ref,
      label: String(e.label || '') + (ref ? ' *' : ''),
      detail: String(e.detail || '')
        + ' | 이 품목은 사건 뒤 ' + win + '거래일 안에 ' + kpPrice(b) + ' \u2192 '
        + kpPrice(ext) + ' (' + (imp > 0 ? '+' : '') + imp.toFixed(1) + '%, ' + extAt
        + ') 움직였습니다 — 이 값은 화면의 자료로 직접 잰 것입니다.'
        + (ref ? ' 변동이 뚜렷하지 않아 참고용으로만 표시합니다.' : '')
        + (e.source ? ' | 출처: ' + e.source : ''),
    });
  });
  return out;
}
/** 기간별 변동률 — 부문별 지수 카드(koimaChangePanel)와 같은 표를 품목 가격으로.
 *
 *  ★ 값은 원래부터 다 있었다(kpiStat). 없던 것은 표뿐이었다.
 *  ★ 어디서 온 값인지를 줄마다 밝힌다 — 섞어 두면 어느 것이 제공값이고 어느
 *    것이 우리가 계산한 값인지 구분할 수 없다.
 *      전일·전주·전월 대비 → KOIMA 가 그대로 주는 값(비교 시점을 밝히지 않는다)
 *      3·6·12개월       → 월 평균끼리 직접 계산, 비교 시점을 같이 적는다
 *  ★ 3·6·12개월은 '일별 가격' 이 아니라 '월 평균' 끼리의 비교다. 이번 달은
 *    아직 끝나지 않아 지금까지의 평균이라는 점도 적는다. */
function kpiChangePanel(item, st) {
  if (!item || !st) return '';
  const row = (lbl, pct, ref) => '<tr><th scope="row">' + escapeHtml(lbl) + '</th>'
    + '<td class="koima-chgt__v">' + matBadge(pct, 2) + '</td>'
    + '<td class="koima-chgt__b">' + (ref ? escapeHtml(ref.k) + ' 평균 ' + kpPrice(ref.v)
      : '자료 제공값') + '</td></tr>';
  return '<div class="koima-side">'
    + '<div class="koima-side__h">기간별 변동률 <i>' + escapeHtml(st.date) + ' 기준</i></div>'
    + '<div class="koima-chgt-wrap"><table class="koima-chgt">'
    + '<thead><tr><th>구간</th><th>변동률</th><th>비교 시점</th></tr></thead><tbody>'
    + row('전일 대비', st.dom, null)
    + row('전주 대비', st.wow, null)
    + row('전월 대비', st.mom, null)
    + row('최근 3개월', st.c3, st.at3)
    + row('최근 6개월', st.c6, st.at6)
    + row('최근 12개월', st.c12, st.at12)
    + '</tbody></table></div>'
    /* ★ 표 아래 설명 문단을 뺐다. 표가 이미 줄마다 '자료 제공값' 인지
       '2026-06 평균 714.64' 인지 적고 있어, 같은 말을 문단으로 한 번 더
       늘어놓던 자리였다. */
    + '</div>';
}

/** 기간별 변동률을 차트 위에 구간 자로 얹는다(오른쪽 표의 3·6·12개월 줄).
 *
 *  ★ 부문별 지수 카드(koimaSpansSvg)와 같은 모양이지만 끝점 표시가 다르다.
 *    여기 비교 대상은 '월 평균' 이라 일별 가격 곡선 위의 점이 아니다. 동그라미로
 *    찍으면 '그날 그 가격이었다' 로 읽히므로, 그 달 평균값 높이에 짧은 가로
 *    막대로 찍는다 — 점이 아니라 '수준' 이라는 뜻이다.
 *  ★ 전일·전주·전월 대비는 그리지 않는다. KOIMA 가 변동률만 주고 어느 시점과
 *    견준 것인지는 주지 않아, 시작점을 지어내지 않으면 그릴 수가 없다.
 *    (값은 오른쪽 표에 그대로 있다.)
 *  ★ 비교 시점이 보이는 기간 밖이면 그리지 않는다.
 */
function kpiSpansSvg(st, dates, X, Y, padL, padT, plotW, plotH) {
  if (!st || !st.monthly || !st.monthly.length) return '';
  const cur = st.monthly[st.monthly.length - 1];
  const iEnd = dates.lastIndexOf(cur.date);
  if (iEnd < 1) return '';
  const defs = [
    { s: '3개월', pct: st.c3, at: st.at3 },
    { s: '6개월', pct: st.c6, at: st.at6 },
    { s: '12개월', pct: st.c12, at: st.at12 },
  ];
  const items = [];
  defs.forEach((d) => {
    if (d.pct == null || !isFinite(d.pct) || !d.at) return;
    const i = dates.indexOf(d.at.date);
    if (i < 0 || i >= iEnd) return;
    items.push({ i: i, pct: d.pct, name: d.s, at: d.at });
  });
  if (!items.length) return '';
  items.sort((a, b) => b.i - a.i);            // 짧은 구간부터

  const seg = items.map((it) => Y(it.at.v)).concat([Y(cur.v)]);
  const ROW = 12, FS = 7.5;
  const useTop = (Math.min.apply(null, seg) > padT + plotH * 0.45);
  const y0 = useTop ? (padT + 32) : (padT + plotH - 8);
  const rowY = (k) => (useTop ? y0 + k * ROW : y0 - k * ROW);

  /* 끝점 — 그 달 평균값 '높이'에 짧은 가로 막대 + 올리면 값이 뜬다 */
  const BARW = 9;
  const mark = (cx, cy, c, label) => {
    const FS2 = 7.5, bh = 13;
    const bw = vizTextW(label, FS2) + 12;
    const bx = Math.max(padL, Math.min(cx - bw / 2, padL + plotW - bw));
    const above = (cy - bh - 5) > padT;
    const by = above ? (cy - bh - 5) : (cy + 5);
    return '<g class="koima-sp__pt">'
      + '<line x1="' + (cx - BARW / 2).toFixed(1) + '" y1="' + cy.toFixed(1)
      + '" x2="' + (cx + BARW / 2).toFixed(1) + '" y2="' + cy.toFixed(1)
      + '" stroke="' + c + '" stroke-width="2.2" stroke-linecap="round"/>'
      + '<circle class="koima-sp__hit" cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1)
      + '" r="7" fill="transparent"/>'
      + '<g class="koima-sp__tip">'
      + '<rect x="' + bx.toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + bw.toFixed(1)
      + '" height="' + bh + '" rx="4"/>'
      + '<text x="' + (bx + bw / 2).toFixed(1) + '" y="' + (by + 9).toFixed(1)
      + '" text-anchor="middle" font-size="' + FS2 + '">' + escapeHtml(label) + '</text>'
      + '</g></g>';
  };

  const out = items.map((it, k) => {
    const up = it.pct >= 0;
    const c = up ? 'var(--accent)' : 'var(--blue)';
    const x0 = X(it.i), x1 = X(iEnd), y = rowY(k);
    const txt = it.name + '  ' + (up ? '▲ +' : '▼ ') + it.pct.toFixed(2) + '%';
    const tw = vizTextW(txt, FS);
    const fits = (x1 - x0) > tw + 10;
    const lx = fits ? (x0 + x1) / 2 : Math.max(padL + tw / 2, x0 - 5 - tw / 2);
    const stub = 3.5, dir = useTop ? 1 : -1;
    const yv = Y(it.at.v);
    return '<g class="koima-span">'
      + '<path d="M' + x0.toFixed(1) + ' ' + (y + stub * dir).toFixed(1)
      + ' L' + x0.toFixed(1) + ' ' + y.toFixed(1)
      + ' L' + x1.toFixed(1) + ' ' + y.toFixed(1)
      + ' L' + x1.toFixed(1) + ' ' + (y + stub * dir).toFixed(1) + '"'
      + ' fill="none" stroke="' + c + '" stroke-width="1.1" opacity=".85"/>'
      + '<text x="' + lx.toFixed(1) + '" y="' + (y - 3).toFixed(1) + '" text-anchor="middle"'
      + ' font-size="' + FS + '" font-weight="800" fill="' + c + '"'
      + ' paint-order="stroke" stroke="var(--card)" stroke-width="2.6">'
      + escapeHtml(txt) + '</text>'
      + '<line x1="' + x0.toFixed(1) + '" y1="' + y.toFixed(1)
      + '" x2="' + x0.toFixed(1) + '" y2="' + yv.toFixed(1) + '" stroke="' + c
      + '" stroke-width="0.9" stroke-dasharray="2 2" opacity=".45"/>'
      + mark(x0, yv, c, '비교 ' + it.at.k + ' 월평균 ' + kpPrice(it.at.v))
      + '</g>';
  }).join('');

  const yEnd = Y(cur.v);
  const ys = items.map((it, k) => rowY(k)).concat([yEnd]);
  const base = '<g class="koima-span">'
    + '<line x1="' + X(iEnd).toFixed(1) + '" y1="' + Math.min.apply(null, ys).toFixed(1)
    + '" x2="' + X(iEnd).toFixed(1) + '" y2="' + Math.max.apply(null, ys).toFixed(1)
    + '" stroke="var(--slate)" stroke-width="0.9" stroke-dasharray="2 2" opacity=".45"/>'
    + mark(X(iEnd), yEnd, 'var(--ink)', '기준 ' + cur.k + ' 월평균 ' + kpPrice(cur.v))
    + '</g>';

  return '<g class="koima-spans" aria-hidden="true">' + out + base + '</g>';
}

/** 원본 자료가 한 값으로만 채워진 품목 안내.
 *  ★ 예: 몰리브덴(3M Official)은 KOIMA 원본이 780일 전부 1.00 이다. 위젯이
 *    고장난 것처럼 보이지 않도록 자료 쪽 한계임을 화면에 적는다. */
function kpiFlatNote(item) {
  const ps = ((item && item.rows) || []).map((r) => r.price)
    .filter((v) => v != null && isFinite(v));
  if (ps.length < 5) return '';
  let mn = ps[0], mx = ps[0];
  ps.forEach((v) => { if (v < mn) mn = v; if (v > mx) mx = v; });
  if (mx - mn > 0.0001) return '';
  return '<div class="ii-cap ii-cap--chart">이 품목은 원본 자료(KOIMA)가 수집 구간 '
    + ps.length + '일 전부 같은 값(' + kpPrice(mn) + ')으로 제공되어 추이·변동률·시나리오가 '
    + '모두 같은 값으로 나옵니다. 위젯 계산 문제가 아니라 자료 쪽 한계입니다.</div>';
}

/** 일별 시세 표 — KOIMA 원본 화면(price/detailView.do)의 아래쪽 표와 같은 모양.
 *
 *  기간 | 품목별 가격 | 전일비(%) | 전주비(%) | 전월비(%)  · 2열로 나눠 싣는다.
 *  ★ 값은 KOIMA 가 그대로 주는 것이다(domValue/domPct · wowValue/wowPct ·
 *    momValue/momPct). 우리가 계산하거나 고쳐 쓰지 않는다.
 *  ★ 예전의 '최근 12개월 가격 현황' 에 있던 '주요이슈' 칸은 없앴다.
 *    '급등 / 상승 전환 / 보합권' 은 우리가 변동폭을 보고 붙인 말이지 사건이
 *    아니었다 — 사건은 그래프 위 마커가 출처와 함께 보여 준다.
 */
function kpiDayTable(item, st) {
  const endRow = kpEndRow(item);
  const rs = ((item && item.rows) || [])
    .filter((r) => r.price != null && isFinite(r.price)
      && (!endRow || r.date <= endRow.date));
  if (!rs.length) return '';
  const recent = rs.slice(-KP_DAY_ROWS).reverse();          // 최신 → 과거
  const half = Math.ceil(recent.length / 2);
  const left = recent.slice(0, half), right = recent.slice(half);
  /* 값과 퍼센트를 함께 — 원본이 '141.00 (▲16.93%)' 로 싣는 그대로 */
  const cell = (v, p) => '<td class="kpi-dt__c">'
    + (v == null ? '-' : '<span class="kpi-dt__d">' + kpPrice(v) + '</span>')
    + ' ' + matBadge(p, 2) + '</td>';
  const tr = (r) => '<tr><th scope="row">' + escapeHtml(r.date) + '</th>'
    + '<td class="kpi-dt__v">' + kpPrice(r.price) + '</td>'
    + cell(r.domValue, r.domPct) + cell(r.wowValue, r.wowPct) + cell(r.momValue, r.momPct)
    + '</tr>';
  const head = '<thead><tr><th>기간</th><th>품목별 가격</th><th>전일비</th>'
    + '<th>전주비</th><th>전월비</th></tr></thead>';
  const tbl = (list) => (list.length
    ? '<table class="kpi-dt">' + head + '<tbody>' + list.map(tr).join('') + '</tbody></table>'
    : '');
  return '<div class="ii-panel"><h3 class="subhead ii-h">일별 시세 '
    + '<span class="koima-h__cat">' + escapeHtml(item.unit || '')
    + (endRow ? ' · ' + escapeHtml(endRow.date) + ' 기준 최근 ' + recent.length + '일' : '')
    + '</span></h3>'
    + '<div class="kpi-dt-grid">' + tbl(left) + tbl(right) + '</div>'
    + '<div class="ii-cap">전일비·전주비·전월비는 KOIMA 가 주는 값을 그대로 옮긴 것입니다'
    + '(왼쪽 숫자는 가격 차이, 괄호 안은 %). 값이 없는 날(주말·휴일)은 표에 없습니다. '
    + '위 <b>기준일</b>을 바꾸면 그 날까지로 표와 그래프가 함께 맞춰집니다.</div>'
    + '</div>';
}
/** 전주 평균 · 전월 평균 — 기준일 기준으로 직접 계산한다.
 *
 *  정의는 KOIMA 와 같다: 전주 = 지난주(월~일), 전월 = 지난달. 그 구간의
 *  일별값을 단순 평균한다.
 *  ★ item.weekAvg / item.monthAvg 를 그대로 쓰지 않는 이유: 그 값은 수집
 *    시점 하나로 고정돼 있어 기준일을 바꿔도 따라오지 않는다. 같은 정의로
 *    직접 계산하면 기준일이 어디든 뜻이 같다(수집 시점에서는 60개 품목 전부
 *    KOIMA 제공값과 소수 둘째 자리까지 일치한다 — 확인함).
 */
function kpiPrevAvgs(item, endDate) {
  const rs = ((item && item.rows) || []).filter((r) => r.price != null && isFinite(r.price));
  const out = { week: null, month: null, weekFrom: '', weekTo: '', monthKey: '' };
  if (!rs.length || !endDate) return out;
  const avg = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
  // 지난주(월~일)
  const e = new Date(endDate + 'T00:00:00Z');
  if (!isNaN(e.getTime())) {
    const dow = (e.getUTCDay() + 6) % 7;                       // 월=0 … 일=6
    const mon = e.getTime() - dow * 86400000;                  // 이번 주 월요일
    out.weekFrom = new Date(mon - 7 * 86400000).toISOString().slice(0, 10);
    out.weekTo = new Date(mon - 86400000).toISOString().slice(0, 10);
    out.week = avg(rs.filter((r) => r.date >= out.weekFrom && r.date <= out.weekTo)
      .map((r) => r.price));
  }
  // 지난달
  const y = Number(endDate.slice(0, 4)), m = Number(endDate.slice(5, 7));
  if (isFinite(y) && isFinite(m)) {
    out.monthKey = (m === 1) ? ((y - 1) + '-12')
      : (y + '-' + String(m - 1).padStart(2, '0'));
    out.month = avg(rs.filter((r) => r.date.slice(0, 7) === out.monthKey).map((r) => r.price));
  }
  return out;
}

/** 요약 칸 — 전주 평균 · 전월 평균(원본 화면 요약줄의 그 값) */
function kpiAvgBox(item, st) {
  if (!item || !st) return '';
  const a = kpiPrevAvgs(item, st.date);
  if (a.week == null && a.month == null) return '';
  const row = (k, v, sub2) => '<tr><th scope="row">' + escapeHtml(k) + '</th>'
    + '<td class="kpi-rt__v">' + (v == null ? '—' : kpPrice(v)) + '</td></tr>'
    + (sub2 ? '<tr class="kpi-avg__s"><td colspan="2">' + escapeHtml(sub2) + '</td></tr>' : '');
  return '<div class="sr-sum__box kpi-regbox kpi-avgbox">'
    + '<div class="sr-sum__lbl">전주·전월 평균</div>'
    + '<table class="kpi-rt"><tbody>'
    + row('전주 평균', a.week, a.weekFrom ? a.weekFrom + ' ~ ' + a.weekTo : '')
    + row('전월 평균', a.month, a.monthKey ? a.monthKey + ' 한 달' : '')
    + '</tbody></table>'
    + '<div class="kpi-regbox__cap">지난주(월~일)·지난달 일별값의 단순 평균 · '
    + escapeHtml(st.date) + ' 기준</div></div>';
}

/** 요약박스 4번째 칸 — 같은 기반 품목명의 지역 변형이 있으면 지역별 현재가,
 *  없으면 거래시장 정보로 대체한다(없는 지역가를 만들어내지 않는다). */
function kpiRegional(cat, item) {
  if (!cat || !item) return '';
  const base = String(item.name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
  const sibs = (cat.items || []).filter((x) => {
    const b = String(x.name || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    return b === base && (x.rows || []).length;
  });
  if (sibs.length > 1) {
    const rows = sibs.map((x) => {
      const r = x.rows[x.rows.length - 1];
      const m = String(x.name || '').match(/\(([^)]*)\)\s*$/);
      const reg = m ? m[1] : x.name;
      const on = String(x.no) === String(item.no);
      return '<tr' + (on ? ' class="is-on"' : '') + '><th scope="row">' + escapeHtml(reg) + '</th>'
        + '<td class="kpi-rt__v">' + kpPrice(r.price) + '</td>'
        + '<td>' + matBadge(r.momPct, 2) + '</td></tr>';
    }).join('');
    return '<div class="sr-sum__box kpi-regbox">'
      + '<div class="sr-sum__lbl">주요 지역가격 <i>' + escapeHtml(base) + '</i></div>'
      + '<table class="kpi-rt"><tbody>' + rows + '</tbody></table>'
      + '<div class="kpi-regbox__cap">전월대비 · 조회 품목은 진하게<br>'
      + escapeHtml(item.market || '-') + ' · ' + escapeHtml(item.spotFutures || '-')
      + '</div></div>';
  }
  /* ★ 지역 변형이 없는 품목에 내던 '거래 시장 정보' 대체 상자를 뺐다.
     ('이 품목은 지역별 자료가 없어 시장 정보로 대체' 라고 스스로 밝히던
      빈칸 메우기였다. 거래시장·현물/선물은 품목마다 고정값이고, 전주·전월
      평균은 앞 칸의 현재가·12개월 평균과 겹친다.)
     ★ 지역 변형이 있는 품목의 '주요 지역가격' 표는 그대로 둔다 — 같은
       원자재를 지역별로 견주는 실측값이라 다른 데서는 볼 수 없다. */
  return '';
}

/** 핵심 인사이트 4줄 — 전부 그 품목 실측값에서 만든다 */
function kpiBullets(item, st, fc) {
  if (!item || !st) return [];
  const u = item.unit || '';
  const pc = (v, d) => (v == null || !isFinite(v) ? '—'
    : (v > 0 ? '+' : '') + v.toFixed(d == null ? 1 : d) + '%');
  const dirWord = (v) => (v == null || !isFinite(v) ? '보합'
    : (v > 3 ? '상승' : (v < -3 ? '하락' : '보합')));
  const out = [];
  out.push(item.name + ' 현재가는 **' + kpPrice(st.price) + ' ' + u + '**('
    + st.date + ' 기준)로 전일대비 ' + pc(st.dom, 2) + ', 전월대비 ' + pc(st.mom, 2) + '입니다.');
  const vsAvg = st.avg12 ? ((st.curMonth - st.avg12) / st.avg12) * 100 : null;
  out.push('최근 3개월 ' + pc(st.c3) + ' · 12개월 ' + pc(st.c12) + '로 ' + dirWord(st.c3)
    + ' 흐름이며, 최근 12개월 평균(' + kpPrice(st.avg12) + ') 대비 ' + pc(vsAvg) + ' 수준입니다.');
  const fromMax = st.max.v ? ((st.price - st.max.v) / st.max.v) * 100 : null;
  const fromMin = st.min.v ? ((st.price - st.min.v) / st.min.v) * 100 : null;
  out.push('수집 구간 최고 ' + kpPrice(st.max.v) + '(' + st.max.date + ') 대비 ' + pc(fromMax)
    + ', 최저 ' + kpPrice(st.min.v) + '(' + st.min.date + ') 대비 ' + pc(fromMin) + ' 위치입니다.');
  out.push(fc
    ? '월별 변동성은 ±' + fc.sd.toFixed(1) + '%/월 수준이며, 추세를 연장하면 '
      + KP_FC_MONTHS + '개월 후 ' + pc(fc.chgPct) + ' 부근이나 이는 통계적 추정입니다.'
    : '추세와 변동성을 잴 만큼의 월별 관측치가 모이지 않아 전망은 내지 않았습니다.');
  return out;
}

/** 요약 5박스 */
/* ══ KOIMA 일일가격 요약 4카드 ════════════════════════════════════════════
   ★ 값은 바뀌지 않았다 — 담는 그릇만 박스에서 카드로 바꾸고 미니 차트를 더했다.
   ★ 포인트 색(--xt)은 장식이다. 숫자와 ▲▼ 는 대시보드 공통 규칙
     (.ms-badge__val — 상승 빨강 · 하락 파랑)을 그대로 쓰고, 방향이 없는 값
     (가격 · 평균)은 중립 네이비로 둔다. 초록 카드라고 '좋음'으로 읽히면 안 된다. */
const KPX_TONES = { now: '#3B82F6', mom: '#E11D48', avg: '#0B7F5E', prev: '#8B5CF6' };
const KPX_W = 210, KPX_H = 46, KPX_P = 4;

/* 원자재 드럼통 아이콘 — 인라인 SVG(새 이미지 파일을 쓰지 않는다) */
const KPX_ICONS = {
  drum: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4"/>'
    + '<path d="M3 8c0 1.1 2.2 2 5 2s5-.9 5-2"/>',
};
function kpxIcon(kind, tone) {
  return '<span class="ocx__ico" style="--xt:' + tone + '" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"'
    + ' stroke-linecap="round" stroke-linejoin="round">'
    + (KPX_ICONS[kind] || SRK_ICONS[kind] || '') + '</svg></span>';
}

/** 미니 면적 차트 + X축 날짜 3~4개.
 *  rows 는 일별이라 점이 많다 — 고르게 솎아 그린다(모양은 그대로).
 *  opts.backDays 를 주면 그만큼 전 지점에 비교 기준 점선·동그라미를 찍는다. */
function kpxSpark(rows, tone, days, opts) {
  const all = (rows || []).filter((r) => r.price != null && isFinite(r.price));
  if (all.length < 2) return '';
  const end = all[all.length - 1].date;
  const cutD = new Date(end + 'T00:00:00Z');
  cutD.setUTCDate(cutD.getUTCDate() - days);
  const cut = cutD.toISOString().slice(0, 10);
  const w = all.filter((r) => r.date >= cut);
  if (w.length < 2) return '';            /* 2개 미만이면 차트를 접는다 */
  const o = opts || {};
  const cap = 90, idx = [];
  if (w.length <= cap) { for (let i = 0; i < w.length; i += 1) idx.push(i); } else {
    for (let i = 0; i < cap; i += 1) idx.push(Math.round((i * (w.length - 1)) / (cap - 1)));
  }
  const pts = idx.map((i) => w[i]);
  let lo = Infinity, hi = -Infinity;
  pts.forEach((r) => { if (r.price < lo) lo = r.price; if (r.price > hi) hi = r.price; });
  /* 비교 기준선도 축 안에 들어오게 */
  let ref = null;
  if (o.backDays) {
    const bD = new Date(end + 'T00:00:00Z');
    bD.setUTCDate(bD.getUTCDate() - o.backDays);
    const bk = bD.toISOString().slice(0, 10);
    const hit = all.filter((r) => r.date <= bk);
    ref = hit.length ? hit[hit.length - 1] : null;
    if (ref) { lo = Math.min(lo, ref.price); hi = Math.max(hi, ref.price); }
  }
  const gap = (hi - lo) * 0.12 || 1;
  lo -= gap; hi += gap;
  const sp = (hi - lo) || 1;
  const X = (i) => KPX_P + (i / (pts.length - 1)) * (KPX_W - KPX_P * 2);
  const Y = (v) => KPX_H - KPX_P - ((v - lo) / sp) * (KPX_H - KPX_P * 2);
  const d = pts.map((r, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(r.price).toFixed(1)).join(' ');
  const lx = X(pts.length - 1).toFixed(1), ly = Y(pts[pts.length - 1].price).toFixed(1);
  let extra = '';
  if (ref) {
    /* 기준 시점을 가로 점선으로 — 어디서 어디로 움직였는지 보이게 */
    const ry = Y(ref.price).toFixed(1);
    let ri = 0;
    pts.forEach((r, i) => { if (r.date <= ref.date) ri = i; });
    extra = '<line class="kmx-ref" x1="0" x2="' + KPX_W + '" y1="' + ry + '" y2="' + ry + '"/>'
      + '<circle class="kmx-refd" cx="' + X(ri).toFixed(1) + '" cy="' + ry + '" r="2.8"/>';
  }
  const want = Math.min(4, pts.length);
  const ticks = [];
  for (let i = 0; i < want; i += 1) ticks.push(pts[Math.round((i * (pts.length - 1)) / (want - 1))].date);
  return '<div class="ocx-chart kpx-chart">'
    + '<svg class="ocx-sp kpx-sp" viewBox="0 0 ' + KPX_W + ' ' + KPX_H + '" preserveAspectRatio="none"'
    + ' aria-hidden="true" focusable="false" style="--xt:' + tone + '">'
    + '<title>' + escapeHtml(w[0].date + ' ~ ' + w[w.length - 1].date) + '</title>'
    + '<path class="xsi-sp__a" d="' + d + ' L' + lx + ' ' + KPX_H + ' L' + X(0).toFixed(1) + ' ' + KPX_H + ' Z"/>'
    + '<path class="xsi-sp__l" d="' + d + '"/>' + extra
    + '<circle class="ocx-sp__d" cx="' + lx + '" cy="' + ly + '" r="3"/>'
    + '</svg>'
    + '<div class="ocx-ax">' + ticks.map((k) => '<span>' + escapeHtml(k) + '</span>').join('') + '</div>'
    + '</div>';
}

function kpxCard(o) {
  const on = o.pick === 'now' ? _kpNow : (o.pick === 'mom' ? _kpMom : false);
  const pick = o.pick
    ? ' data-kp' + o.pick + ' role="button" tabindex="0" aria-pressed="' + on + '"'
    : '';
  return '<div class="ocx kpx' + (o.cls ? ' ' + o.cls : '')
    + (o.pick ? ' kpx--pick' + (on ? ' is-on' : '') : '') + '"'
    + pick + ' style="--xt:' + o.tone + '">'
    + '<div class="ocx__hd">' + kpxIcon(o.icon, o.tone)
    + '<div class="ocx__nm">'
    + '<span class="ocx__en">' + escapeHtml(o.label)
    + (o.def ? gcAbbr('ⓘ', o.def) : '') + '</span>'
    + '<span class="ocx__ko">' + escapeHtml(o.desc) + '</span>'
    + '</div></div>'
    + (o.val ? '<div class="kpx__v' + (o.vcls ? ' ' + o.vcls : '') + '">' + o.val + '</div>' : '')
    + (o.sub ? '<div class="ocx__asof">' + o.sub + '</div>' : '')
    + (o.body || '')
    + (o.spark || '')
    + (o.cap ? '<div class="kpx__cap">' + escapeHtml(o.cap) + '</div>' : '')
    + '</div>';
}

function kpiSum5(cat, item, st, fc) {
  if (!cat || !item || !st) return '';
  const u = item.unit || '';
  const rows = item.rows || [];
  const na = '<span class="ocx-na">—</span>';
  const price = (v) => (v == null || !isFinite(v) ? na : kpPrice(v));
  /* ⓘ 설명 — 화면·코드에 이미 있던 말만 옮긴다(새로 지어내지 않는다) */
  const cards = kpxCard({
    tone: KPX_TONES.now, icon: 'drum', label: '현재가격', pick: 'now',
    desc: '선택 품목의 최근 가격 (' + u + ')',
    def: '고른 품목의 마지막 관측일 가격입니다. 단위는 품목마다 다릅니다(' + u + ').',
    val: price(st.price) + '<span class="kpx__u">' + escapeHtml(u) + '</span>',
    vcls: 'kpx__v--neu',
    sub: escapeHtml(st.date) + ' 기준 · 전일대비 ' + matBadge(st.dom, 2),
    spark: kpxSpark(rows, KPX_TONES.now, 182),
  }) + kpxCard({
    tone: KPX_TONES.mom, icon: 'trend', label: '전월대비', desc: '전월 대비 변동률', pick: 'mom',
    /* ★ KOIMA 가 발표한 값을 수집기가 그대로 옮긴 것이다(koima_price.py 의
       dayPer/weekPer/monthPer). 우리가 계산한 값이 아니라고 밝혀 둔다. */
    def: 'KOIMA 가 함께 발표하는 변동률을 그대로 가져온 값입니다. 전일·전주·전월 '
      + '모두 원본이 계산해 제공합니다.',
    val: (st.mom == null || !isFinite(st.mom)) ? na : matBadge(st.mom, 2),
    sub: '원본 제공값 · 전주대비 ' + matBadge(st.wow, 2),
    spark: kpxSpark(rows, KPX_TONES.mom, 182, { backDays: 30 }),
  }) + kpxCard({
    tone: KPX_TONES.avg, icon: 'cal', label: '최근 12개월 평균', desc: '최근 12개월 평균 가격',
    def: '일별값을 달마다 평균 낸 뒤, 마지막 관측월까지 최근 12개 달의 평균을 다시 낸 값입니다. '
      + '관측이 모자라면 있는 달만 세고 그 개수를 적습니다.',
    val: price(st.avg12), vcls: 'kpx__v--neu',
    sub: escapeHtml(st.avgFrom) + '~' + escapeHtml(st.avgTo) + ' ' + st.avgN + '개월 실측',
    spark: kpxSpark(rows, KPX_TONES.avg, 365),
  }) + kpxAvgCard(item, st);
  /* ★ 뺀 것 — 5번째 칸 '핵심 인사이트'(kpiBullets 4줄). 앞 세 칸의 수치와
     아래 표가 이미 말하는 것을 문장으로 다시 적던 자리다.
     kpiBullets 는 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
  /* 주요 지역가격 — 지역 변형이 있는 품목에서만 나온다. 그대로 둔다. */
  const reg = kpiRegional(cat, item);
  return '<div class="kpx-wrap">'
    + '<div class="kpx__h"><h4 class="kpx__t">' + escapeHtml(item.name)
    + '<b>' + escapeHtml(st.date) + ' 기준</b></h4></div>'
    + '<div class="kpx-grid">' + cards + '</div>'
    + '<div class="ii-cap ocx-note">미니 차트의 세로 범위는 카드별로 다릅니다</div>'
    + (reg ? '<div class="sr-sum kpx-reg">' + reg + '</div>' : '')
    + '</div>';
}

/** 카드 4 — 전주·전월 평균 2줄 표(미니 차트 없음) */
function kpxAvgCard(item, st) {
  const a = kpiPrevAvgs(item, st.date);
  const cell = (v) => (v == null || !isFinite(v)
    ? '<span class="ocx-na">—</span>' : kpPrice(v));
  const row = (k, v, when) => '<tr><th scope="row">' + escapeHtml(k) + '</th>'
    + '<td class="kpi-rt__v">' + cell(v) + '</td></tr>'
    + (when ? '<tr class="kpi-avg__s"><td colspan="2">' + escapeHtml(when) + '</td></tr>' : '');
  return kpxCard({
    tone: KPX_TONES.prev, icon: 'avg', label: '전주·전월 평균', desc: '과거 평균 가격 비교',
    def: '지난주(월~일)와 지난달의 일별값을 각각 단순 평균한 값입니다.',
    body: '<table class="kpi-rt kpx-rt"><tbody>'
      + row('전주 평균', a.week, a.weekFrom ? a.weekFrom + ' ~ ' + a.weekTo : '')
      + row('전월 평균', a.month, a.monthKey ? a.monthKey + ' 한 달' : '')
      + '</tbody></table>',
    cap: '지난주(월~일)·지난달 일별값의 단순 평균 · ' + st.date + ' 기준',
    cls: 'kpx--wide',
  });
}

/** ② 주요 변동요인 5카드 */
function kpiFactors(cat, item) {
  const ins = kpiInsOf(cat, item);
  const list = (ins && Array.isArray(ins.factors)) ? ins.factors : [];
  if (!list.length) return '';
  const tone = { up: 'hi', down: 'bal', both: 'neu' };
  const cards = list.map((f) => '<div class="sr-fac sr-fac--' + escapeHtml(tone[f.dir] || 'neu') + '">'
    + '<div class="sr-fac__top">'
    + '<span class="sr-fac__ico" aria-hidden="true">' + escapeHtml(f.icon || '•') + '</span>'
    + '<span class="sr-fac__title">' + escapeHtml(f.title || '') + '</span></div>'
    + '<div class="xsii-fac__tags">'
    + (f.dirLabel ? '<span class="xsii-dir xsii-dir--' + escapeHtml(f.dir || 'both') + '">'
      + escapeHtml(f.dirLabel) + '</span>' : '')
    + '</div>'
    + '<p class="sr-fac__desc">' + escapeHtml(f.desc || '') + '</p></div>').join('');
  const own = !!(_kpIns && _kpIns.items && _kpIns.items[String(item.no)]);
  return '<div class="ii-panel"><h3 class="subhead ii-h">② 주요 변동요인 분석 '
    + '<span class="koima-h__cat">' + escapeHtml(item.name) + '</span></h3>'
    + '<div class="sr-facs koima-facs">' + cards + '</div>'
    + '<div class="ii-cap">판정 배지는 해당 요인이 가격을 끌어올리는 쪽(상승요인)인지 '
    + '끌어내리는 쪽(하락요인)인지에 대한 정성 판단이며, 계산값이 아닙니다. '
    + (own ? '이 품목에 맞춘 해설입니다.'
      : escapeHtml(cat.label) + ' 부문 공통 해설입니다.') + '</div></div>';
}

/** ④ 향후 시나리오별 전망 */
function kpiScenarios(item, fc) {
  const list = (_kpIns && Array.isArray(_kpIns.scenarios)) ? _kpIns.scenarios : [];
  if (!list.length) return '';
  if (!fc) {
    return '<div class="ii-panel"><h3 class="subhead ii-h">④ 향후 ' + KP_FC_MONTHS
      + '개월 시나리오별 전망 <span class="xsi-fc__tag">추정치</span></h3>'
      + '<div class="ii-cap">추세와 변동성을 잴 만큼의 월별 관측치가 없어 시나리오를 내지 않았습니다.</div></div>';
  }
  const rng = { up: fc.up, base: fc.mid, down: fc.dn };
  const u = item.unit || '';
  const rows = list.map((s) => {
    const r = rng[s.key] || [];
    return '<tr class="xsi-sc--' + escapeHtml(s.tone) + '">'
      + '<th scope="row"><span class="xsi-sc__dot"></span>' + escapeHtml(s.name)
      + '<span class="xsi-sc__prob">확률 추정 ' + Number(s.prob) + '%</span></th>'
      + '<td class="xsi-sc__val">' + kpPrice(r[0]) + '~' + kpPrice(r[1])
      + '<span class="xsi-sc__u">' + escapeHtml(u) + '</span></td>'
      + '<td class="xsi-sc__basis">' + escapeHtml(s.basis || '') + '</td>'
      + '<td>' + escapeHtml(s.assumption || '') + '</td></tr>';
  }).join('');
  return '<div class="ii-panel"><h3 class="subhead ii-h">④ 향후 ' + KP_FC_MONTHS
    + '개월 시나리오별 전망 <span class="xsi-fc__tag">추정치</span></h3>'
    + '<div class="xsi-sc-wrap"><table class="xsi-sc">'
    + '<thead><tr><th>시나리오</th><th>' + KP_FC_MONTHS + '개월 후 가격범위</th>'
    + '<th>산출 기준</th><th>주요 가정</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
    + '<div class="ii-cap">※ 상기 확률·범위는 과거 변동성 기반 통계적 추정이며 실제 시장 전망이 아닙니다. '
    + '최근 ' + KP_VOL_WIN + '개월 월평균 등락의 표준편차(' + KP_FC_MONTHS + '개월 지평 ±'
    + fc.sdH.toFixed(1) + '%)와 최근 ' + KP_TREND_WIN + '개월(' + escapeHtml(fc.from) + '~'
    + escapeHtml(fc.to) + ') 추세로 계산했고, 확률(%)은 계산값이 아니라 시나리오 구분을 위한 '
    + '가정치입니다.</div></div>';
}

/** ⑤ 시사점 및 대응 방안 3카드 */
function kpiActions(cat, item) {
  const ins = kpiInsOf(cat, item);
  const list = (ins && Array.isArray(ins.actions)) ? ins.actions : [];
  if (!list.length) return '';
  const cols = list.map((a) => '<div class="ii-imp ii-imp--' + escapeHtml(a.tone || 'info') + '">'
    + '<div class="ii-imp__h">' + iiImpIcon(a.tone || 'info') + escapeHtml(a.title || '') + '</div>'
    + '<ul class="xsi-act">' + (a.items || []).map((t) => '<li>' + iiEmph(t) + '</li>').join('')
    + '</ul></div>').join('');
  const upd = (_kpIns && _kpIns.updated) ? String(_kpIns.updated) : null;
  return '<div class="ii-panel"><h3 class="subhead ii-h">⑤ 시사점 및 대응 방안</h3>'
    + '<div class="ii-imps">' + cols + '</div>'
    + '<div class="ii-cap">시황 해설은 주기적으로 갱신됩니다'
    + (upd ? ' (최종 갱신: ' + escapeHtml(upd) + ')' : '') + '</div></div>';
}

/** 하단 핵심 요약 (전체 폭 남색) */
function kpiInsightBox(cat, item, st, fc) {
  const ins = kpiInsOf(cat, item);
  const box = (ins && ins.insight) || null;
  if (!box || !st) return '';
  const dir = fc ? fc.dir : ((st.c3 != null && st.c3 > 3) ? 'up'
    : ((st.c3 != null && st.c3 < -3) ? 'down' : 'flat'));
  const lead = box[dir] || box.flat;
  if (!lead) return '';
  const trend = fc
    ? '<span class="xsi-ins__trend">최근 ' + KP_TREND_WIN + '개월 추세 연장 기준 '
      + KP_FC_MONTHS + '개월 후 ' + (fc.chgPct > 0 ? '+' : '') + fc.chgPct.toFixed(1)
      + '% <i>추정</i></span>' : '';
  return '<div class="xsi-ins">'
    + '<div class="xsi-ins__h">핵심 요약' + trend + '</div>'
    + '<p class="xsi-ins__lead">' + escapeHtml(item.name) + ' — ' + escapeHtml(lead) + '</p>'
    + (box.action ? '<p class="xsi-ins__act">→ ' + escapeHtml(box.action) + '</p>' : '')
    + '</div>';
}

/* 배너의 '데이터 기준' — 고른 품목의 기준일, 없으면 수집 기준일 */
function kpHeroDay() {
  const ok = _kpData && !_kpData.error && _kpData.categories.length;
  const item = ok ? kpItemOf(kpCatOf(_kpCat), _kpItem) : null;
  const st = (ok && item) ? kpiStat(item) : null;
  return st ? st.date : (_kpData && _kpData.baseDate) || '';
}

function renderKoimaPriceHtml() {
  const cap = capSrc('출처: 한국수입협회 국제원자재가격정보', SRC_LINKS.koimaPrice);
  const ok = _kpData && !_kpData.error && _kpData.categories.length;
  const cat = ok ? kpCatOf(_kpCat) : null;
  const item = ok ? kpItemOf(cat, _kpItem) : null;
  const dis = ok ? '' : ' disabled';
  /* 남색 배너 — 다른 위젯과 같은 vizHero 를 그대로 쓴다.
     ★ 제목은 부문·품목과 무관하게 항상 고정이고, 품목명은 '부제'에만 들어간다
       (KOIMA 지수 위젯에서 제목 뒤에 부문명이 붙어 지적받은 것과 다른 자리다). */
  const kpHero = (_kpIns && _kpIns.hero) || {};
  const kpSt = (ok && item) ? kpiStat(item) : null;
  const kpSubT = kpHero.subtitle
    || '주요 글로벌 {item} 가격의 최근 흐름과 변동 요인을 분석하여, 향후 방향성과 '
      + '구매 의사결정에 필요한 인사이트를 제공합니다.';
  /* ★ 이 문장만 {item} 자리에 고른 품목명이 들어간다('주요 글로벌 나프타
     가격의 …'). 강조 구절도 같은 치환을 거쳐야 문장 안에서 찾아진다. */
  const kpItemName = item ? item.name : '원자재';
  const head = vizHero('drum', kpHero.title || '일일 국제원자재가격 (KOIMA)',
    kpSubT.split('{item}').join(kpItemName),
    kpHeroDay(),
    null, kpHero.badgePrefix || '데이터 기준', null,
    '글로벌 ' + kpItemName + ' 가격의 최근 흐름과 변동 요인을 분석');

  // 1) 부문 탭 5개
  const tabSrc = ok ? kpCatsOrdered() : KP_TABS;
  const tabs = `<div class="icis-years kp-tabs">${tabSrc.map((c) =>
    `<button class="icis-year kp-tab${c.key === _kpCat ? ' is-active' : ''}${ok ? '' : ' is-disabled'}" data-cat="${escapeHtml(c.key)}"${dis}>${escapeHtml(c.label)}</button>`).join('')}</div>`;

  // 2) 품목 드롭다운 — 선택된 부문의 품목만
  const opts = (ok && cat) ? cat.items.map((i) =>
    `<option value="${escapeHtml(String(i.no))}"${String(i.no) === String(_kpItem) ? ' selected' : ''}>${escapeHtml(i.name)}</option>`).join('') : '';
  /* ★ 기준일 — KOIMA 원본 화면처럼 날짜를 고르면 그 날까지로 요약·그래프·
     일별 표가 모두 맞춰진다. min/max 는 이 품목이 실제로 가진 구간이라
     수집하지 않은 날짜는 아예 고를 수 없다. */
  const endRow = (ok && item) ? kpEndRow(item) : null;
  const dFrom = (item && item.rows.length) ? item.rows[0].date : '';
  const dTo = (item && item.rows.length) ? item.rows[item.rows.length - 1].date : '';
  const controls = `<div class="kp-controls">
    <label class="kp-sel"><span>품목</span>
      <select class="kp-item"${dis}>${opts}</select></label>
    <label class="kp-sel kp-sel--date"><span>기준일</span>
      <input type="date" class="kp-date" value="${escapeHtml((endRow && endRow.date) || dTo)}"
        min="${escapeHtml(dFrom)}" max="${escapeHtml(dTo)}"${dis}></label>
    ${(_kpDate && endRow && _kpDate !== endRow.date)
      ? `<span class="kp-meta kp-meta--warn">${escapeHtml(_kpDate)} 은 값이 없는 날이라 직전 관측일(${escapeHtml(endRow.date)})로 맞췄습니다</span>` : ''}
    ${(ok && cat) ? `<span class="kp-meta">${escapeHtml(cat.label)} ${cat.items.length}개 품목${dFrom ? ` · 수집 ${escapeHtml(dFrom)}~${escapeHtml(dTo)}` : ''}</span>` : ''}
  </div>`;

  // 3) 기간 칩
  const chips = `<div class="icis-years kp-ranges">${KP_RANGES.map((r) =>
    `<button class="icis-year kp-range${r.key === _kpRange ? ' is-active' : ''}${ok ? '' : ' is-disabled'}" data-range="${r.key}"${dis}>${r.label}</button>`).join('')}</div>`;

  /* ★ 부문을 고르기 전 — 탭만 두고 값은 하나도 내지 않는다.
       품목 드롭다운·기간 칩은 고른 부문의 품목 목록으로 만들어지므로 함께 감춘다.
       (KOIMA 부문별 지수 위젯과 같은 .icis-prompt 플레이스홀더) */
  if (ok && !cat && !_kpBusy) {
    _kpChart = null;
    return `<div class="viz-root viz-figure kp-figure">${head}
      ${tabs}
      <div class="icis-prompt">부문을 선택하세요</div>
      ${cap}
    </div>`;
  }

  let body;
  if (_kpBusy) {                                    // 로드 중
    body = '<div class="icis-prompt kp-busy">국제원자재가격을 불러오는 중입니다…</div>';
  } else if (!_kpData) {                            // 1) 데이터 없음
    body = '<div class="chart-empty">업데이트 버튼을 눌러 데이터를 불러오세요</div>';
  } else if (_kpData.error) {
    body = `<div class="chart-empty">데이터를 불러오지 못했습니다 (${escapeHtml(_kpData.error)})</div>`;
  } else if (!_kpRange || !item) {                  // 2) 데이터 있음 · 미선택
    body = '<div class="icis-prompt">기간을 선택하세요</div>';
  } else {                                          // 3) 선택됨
    /* ① 추이 + 이벤트 → ② 변동요인 → ③ 최근 12개월 → ④ 시나리오
       → ⑤ 시사점 → 하단 핵심요약. 전부 기간 버튼을 누른 뒤에만 나온다.
       ★ 수치는 품목의 실제 rows 에서 계산하고, 해설만 kp-insights.json 에서 온다. */
    const rows = kpSliceRows(item);
    const st = kpSt;
    const fc = st ? kpiForecast(st.monthly) : null;
    const evs = kpiEvents(rows, cat, item);
    const unitLine = (krwFactor(item.unit) != null) ? vizUnitCap(item.unit || '', 'USD')
      : '<div class="viz-unit">단위: ' + escapeHtml(item.unit || '-') + '</div>';
    body = '<div class="ii-panel koima-panel--first kp-solo">'
      /* ★ 번호(①)를 뗀다 — ②④⑤ 가 없어져 번호가 건너뛰었다. */
      + '<h3 class="subhead ii-h">가격 추이 및 주요 이벤트'
      + (rows.length ? ' <span class="koima-h__cat">' + escapeHtml(item.name)
        + ' · 표시 ' + escapeHtml(rows[0].date) + '~'
        + escapeHtml(rows[rows.length - 1].date) + ' (' + rows.length + '일)</span>' : '')
      + '</h3>'
      + unitLine
      + '<div class="koima-row"><div class="koima-row__main">'
      + buildKpChart(rows, item, cat, KP_CHART_H, evs, st)
      + '<div class="viz-tooltip" id="kpTooltip"></div>'
      + kpiFlatNote(item)
      /* ★ 오른쪽 '기간별 변동률' 표와 그래프 위 '구간 변동률'은 걷어냈다.
         함수(kpiChangePanel · kpiSpansSvg)는 남겨 뒀다. */
      + '</div></div>'
      + '<div class="ii-cap ii-cap--chart">아래 <b>주요 이슈</b>를 누르면 그 사건을 '
        + '그래프의 해당 날짜에 표시합니다. 표시된 마커를 누르면 <b>출처</b>와 '
        + '그리고 사건 뒤 이 품목이 실제로 얼마나 움직였는지가 나옵니다 — 움직인 '
        + '폭은 이 화면의 자료로 직접 잰 값입니다. <b>*</b> 표시는 이 품목에서는 '
        + '변동이 뚜렷하지 않아(' + KP_EV_REF_PCT + '% 미만) 참고용이라는 뜻입니다.'
        + (evs.length ? '' : ' (이 부문·기간에는 확인된 사건이 없습니다. 근거를 '
          + '찾지 못한 사건은 지어내지 않습니다.)')
      + '</div>'
      + '</div>'
      /* ★ 뺀 것 — 주요 변동요인 분석(kpiFactors) · 향후 3개월 시나리오별
         전망(kpiScenarios) · 시사점 및 대응 방안(kpiActions) · 하단 핵심
         요약(kpiInsightBox). 모두 서술 카드라 그래프와 표가 말하는 것 위에
         문장을 덧대던 자리다.
       ★ 남긴 것 — 가격 추이 그래프와 최근 12개월 가격 현황 표(실측값).
         함수는 모두 남겨 뒀으니 되살리려면 여기에 다시 붙이면 된다. */
      + kpiDayTable(item, st)
      /* ★ 주요 이슈 — 스폰지 주원료(ICIS)와 같은 카드. 누르면 그래프에 표시 */
      + evPanelHtml('주요 이슈', evs.slice().sort((a, b) => a.date.localeCompare(b.date))
        .map((e) => ({ when: e.date, from: e.date, to: e.date, title: e.label,
          desc: e.detail.split(' | ')[0], on: e.date + '|' + e.label === _kpEv })),
      '이 부문·기간에는 확인된 사건이 없습니다');
  }
  const warn = (ok && _kpData.failures && _kpData.failures.length)
    ? `<div class="kp-warn">일부 품목 수집 실패 ${_kpData.failures.length}건 (해당 품목은 목록에서 제외)</div>` : '';
  // 요약 5박스 — 현재가격·전월대비·12개월평균·지역가격·핵심인사이트.
  // ★ 기간 버튼을 누르기 전에는 내지 않는다(섹션 공통 규칙).
  const kpSum5 = (ok && _kpRange && item && kpSt) ? kpiSum5(cat, item, kpSt,
    kpiForecast(kpSt.monthly)) : '';
  return `<div class="viz-root viz-figure kp-figure">${head}${kpSum5}${tabs}${controls}${chips}${body}${warn}${cap}</div>`;
}

/** 단일 품목 일별 선그래프 (dot 없음, Y축 auto) */
function buildKpChart(rows, item, cat, hOpt, evItems, st) {
  const n = rows.length;
  if (!n || !item) { _kpChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }
  const color = KP_COLORS[cat && cat.key] || 'var(--accent)';
  const dates = rows.map((r) => r.date);
  const values = rows.map((r) => (r.price == null ? null : r.price));
  const all = values.filter((v) => v != null);
  if (!all.length) { _kpChart = null; return '<div class="chart-empty">표시할 데이터가 없습니다.</div>'; }

  // domain ['auto','auto'] — 0으로 내리지 않는다
  let ymin = Math.min(...all), ymax = Math.max(...all);
  const yp = (ymax - ymin) * 0.08 || Math.max(0.5, ymax * 0.05);
  ymin -= yp; ymax += yp;

  // ★ 뷰박스 높이만 이 차트에서 늘린다(공용 VIZ_H 를 바꾸면 대시보드 차트가 전부 커진다)
  const W = VIZ_W, H = (hOpt && isFinite(hOpt)) ? hOpt : VIZ_H;
  const padL = 48, padR = 16, padT = VIZ_PAD_T + 9, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const dec = (ymax - ymin) < 20 ? 2 : 0;   // 값 폭이 좁으면 소수 표시
  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${val.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec })}</text>${vizKrwTick(padL - 6, y, val, krwFactor(item.unit))}`;
  }).join('');

  // 날짜 라벨은 'YYYY-MM-DD'(10자)로 가장 길어 간격을 더 넓게 잡는다
  const xticks = vizTickIdx(n, plotW, 108).map((i) => {
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(dates[i])}</text>`;
  }).join('');

  let d = '', started = false;
  values.forEach((v, i) => {
    if (v == null) return;
    d += `${started ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)} `; started = true;
  });
  const line = d ? `<path d="${d.trim()}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/>` : '';

  _kpChart = { dates, values, label: item.name, unit: item.unit, color, geom: { X, Y, n, W, padL } };
  console.log('[koima-price] 차트 · %s · %s~%s · %d개 점', item.name, dates[0], dates[n - 1], n);

  return `<div class="viz-legend kp-legend koima-legend"><span class="viz-legend__item">
      <span class="viz-legend__swatch" style="background:${color}"></span>${escapeHtml(item.name)}${item.unit ? ` (${escapeHtml(item.unit)})` : ''}</span></div>
    <svg class="viz-svg kp-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(item.name)} 일별 가격">
      ${grid}${xticks}${line}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="kp-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="kp-dots"></g>
      <rect class="kp-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
      ${vizEventsSvg((evItems || []).filter((e) => e.date + '|' + e.label === _kpEv),
        rows.map((r) => r.date), X, padT, plotH, W)}
      ${(_kpNow || _kpMom) ? kpNowSvg(rows, item, st, X, Y, padL, padT, plotW, plotH,
        { now: _kpNow, mom: _kpMom }) : ''}
    </svg>`;
}

/** 현재값 점 + 전월 대비 점선 구간.
 *  ★ 축은 그대로 둔다(확대하지 않는다). 점선이 축 밖으로 나가면 가장자리에 붙인다.
 *  ★ 전월 대비는 KOIMA 가 변동률(%)만 주고 어느 날과 견준 것인지는 주지 않는다.
 *    그래서 기준 '날짜'를 지어내지 않고, 기준 '수준'만 현재가 ÷ (1 + 변동률) 로
 *    역산해 가로 점선으로 긋는다 — 표의 % 와 그림이 정확히 맞는다.
 *    가로 점선은 마지막 한 달 폭에 걸쳐 둔다('한 달 전 어딘가'라는 뜻). */
function kpNowSvg(rows, item, st, X, Y, padL, padT, plotW, plotH, show) {
  let li = -1;
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].price != null) { li = i; break; }
  if (li < 0) return '';
  const cur = rows[li].price;
  const cx = X(li), cy = Y(cur);
  const clampY = (v) => Math.max(padT, Math.min(padT + plotH, Y(v)));
  const right = cx > padL + plotW - 120;
  let out = '';

  // 전월 대비 — 기준 수준(역산)과 현재를 잇는 점선 구간(전월대비 카드를 눌렀을 때만)
  const mom = st && st.mom;
  if (show.mom && mom != null && isFinite(mom) && mom > -100) {
    const base = cur / (1 + mom / 100);
    const by = clampY(base);
    /* 마지막 한 달 — 마지막 날짜에서 한 달 전 이후의 첫 칸 */
    const d = new Date(rows[li].date + 'T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth() - 1);
    const cut = d.toISOString().slice(0, 10);
    let fi = li;
    for (let i = 0; i <= li; i++) { if (rows[i].date >= cut) { fi = i; break; } }
    const fx = X(fi);
    const up = mom >= 0;
    const col = up ? '#C8102E' : '#1D4ED8';
    out += `<line x1="${fx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${by.toFixed(1)}"`
      + ` stroke="${col}" stroke-width="1.6" stroke-dasharray="5 4"/>`
      + `<line x1="${cx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${cx.toFixed(1)}" y2="${cy.toFixed(1)}"`
      + ` stroke="${col}" stroke-width="1.6" stroke-dasharray="3 3"/>`
      + `<circle cx="${fx.toFixed(1)}" cy="${by.toFixed(1)}" r="3.2" fill="#fff" stroke="${col}" stroke-width="1.6"/>`
      + `<text x="${(fx + 4).toFixed(1)}" y="${(by + (up ? 13 : -6)).toFixed(1)}" font-size="10.5"`
      + ` font-weight="700" fill="${col}" paint-order="stroke" stroke="var(--surface-1)" stroke-width="3">`
      + `전월 대비 ${up ? '▲' : '▼'} ${Math.abs(mom).toFixed(2)}%</text>`;
  }

  // 현재값 점 + 값(현재가격 카드를 눌렀을 때만)
  if (show.now) out += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="5.6" fill="var(--accent)" stroke="#fff" stroke-width="2.2"/>`
    + `<text x="${(right ? cx - 9 : cx + 9).toFixed(1)}" y="${(cy - 9).toFixed(1)}"`
    + ` text-anchor="${right ? 'end' : 'start'}" font-size="12" font-weight="800" fill="var(--ink)"`
    + ` paint-order="stroke" stroke="var(--surface-1)" stroke-width="3.2">`
    + `현재 ${escapeHtml(kpPrice(cur))} · ${escapeHtml(rows[li].date.slice(5))}</text>`;
  return `<g class="kp-now">${out}</g>`;
}

/** 크로스헤어 + 툴팁 (날짜 · 품목 · 가격) */
function wireKpChart() {
  const fig = document.querySelector('#materialRoot .kp-figure');
  const tip = document.getElementById('kpTooltip');
  if (!fig || !tip || !_kpChart) return;
  const svg = fig.querySelector('.kp-svg');
  if (!svg) return;
  const overlay = svg.querySelector('.kp-overlay');
  const cross = svg.querySelector('.kp-cross');
  const dots = svg.querySelector('.kp-dots');
  const c = _kpChart, g = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  overlay.addEventListener('mousemove', (evt) => {
    const rect = svg.getBoundingClientRect();
    const sx = (evt.clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const v = c.values[i];
    if (v == null) { clear(); return; }
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    dots.innerHTML = `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3" fill="${c.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.dates[i])}</div>
      <div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${c.color}"></span><span>${escapeHtml(c.label)}</span><span class="viz-tt-val">${kpPrice(v)}${c.unit ? ' ' + escapeHtml(c.unit) : ''}</span></div>`;
    const fr = fig.getBoundingClientRect();
    let left = evt.clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = evt.clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${evt.clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  });
  overlay.addEventListener('mouseleave', clear);
}

/** 탭·품목·기간 이벤트 (검색 버튼 없음 — 바꾸면 즉시 다시 그린다) */
function wireKpControls(root) {
  const fig = root.querySelector('.kp-figure');
  if (!fig) return;
  const tabsEl = fig.querySelector('.kp-tabs');
  if (tabsEl) tabsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.kp-tab');
    if (!b || b.disabled) return;
    // 부문을 바꾸면 품목은 첫 품목으로, 기간은 미선택으로 되돌린다 —
    // 새 부문에서 기간을 다시 골라야 그래프가 나온다(섹션 공통 규칙).
    _kpCat = b.dataset.cat;
    _kpItem = kpFirstItemNo(kpCatOf(_kpCat));
    // ★ 기준일도 비운다 — 품목마다 수집 구간이 달라 남겨 두면 엉뚱한 날이 된다
    _kpRange = null; _kpChart = null; _kpDate = null;
    renderMaterial();
  });
  const selEl = fig.querySelector('.kp-item');
  if (selEl) selEl.addEventListener('change', () => {
    _kpItem = selEl.value;
    renderMaterial();
  });
  const dateEl = fig.querySelector('.kp-date');
  if (dateEl) dateEl.addEventListener('change', () => {
    // 빈 값으로 지우면 '마지막 관측일' 로 되돌린다
    _kpDate = dateEl.value || null;
    renderMaterial();
  });
  fig.addEventListener('click', (e) => {
    const nw = e.target.closest && e.target.closest('[data-kpnow]');
    if (nw) { _kpNow = !_kpNow; renderMaterial(); return; }
    const mo = e.target.closest && e.target.closest('[data-kpmom]');
    if (mo) { _kpMom = !_kpMom; renderMaterial(); return; }
    const ev = e.target.closest && !e.target.closest('a') && e.target.closest('.ii-ev__c[data-evfrom]');
    if (ev) {
      const k = ev.getAttribute('data-evfrom') + '|' + ev.getAttribute('data-evtitle');
      _kpEv = (_kpEv === k) ? '' : k;
      renderMaterial();
      const again = Array.from(document.querySelectorAll('.kp-figure .ii-ev__c[data-evfrom]'))
        .filter((x) => x.getAttribute('data-evfrom') + '|' + x.getAttribute('data-evtitle') === k)[0];
      if (again) again.focus();
      return;
    }
    const b = e.target.closest && e.target.closest('[data-kp-spans]');
    if (!b) return;
    _kpSpans = !_kpSpans;
    renderMaterial();
  });
  /* 키보드로도 현재가격 표시를 켜고 끈다 */
  fig.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const nw = e.target.closest && e.target.closest('[data-kpnow]');
    if (nw) { e.preventDefault(); _kpNow = !_kpNow; renderMaterial(); return; }
    const mo = e.target.closest && e.target.closest('[data-kpmom]');
    if (mo) { e.preventDefault(); _kpMom = !_kpMom; renderMaterial(); return; }
    if (e.target.closest && e.target.closest('.ii-ev__c[data-evfrom]')) {
      e.preventDefault();
      e.target.click();
    }
  });
  const chipsEl = fig.querySelector('.kp-ranges');
  if (chipsEl) chipsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.kp-range');
    if (!b || b.disabled) return;
    _kpRange = b.dataset.range;
    renderMaterial();
  });
  if (_kpRange && _kpData && !_kpData.error && !_kpBusy) wireKpChart();
}


/* ── 국내외 브랜드 신제품 (Google News RSS) ── */
let _domestic = null;         // 국내 items
let _domesticFeatured = null; // 국내 대표 상품
let _globalBrands = null;     // 국외 items
let _globalFeatured = null;   // 국외 대표 상품

// 브랜드별 포인트 색 (배지 강조)
const DOM_BRAND_COLORS = {
  '에이스침대': 'var(--blue)', '씰리': 'var(--violet)', '한샘': 'var(--green)', '이케아': 'var(--amber)',
  'Sleep Number': 'var(--blue)', 'Tempur-Pedic': 'var(--green)', 'Purple': 'var(--violet)', 'Serta': 'var(--amber)',
};

/** 응답의 domestic 저장 */
/** 최신 기사(items)와 2023년부터 쌓은 후보 풀(pool)을 합친다(링크 기준 중복 제거, 최신순) */
function mergeBrandPool(items, pool) {
  const seen = new Set(), out = [];
  (items || []).concat(pool || []).forEach((it) => {
    const k = it && (it.link || it.title);
    if (!k || seen.has(k)) return;
    seen.add(k); out.push(it);
  });
  return out.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}

/** 한국 시간 기준 날짜 번호 — 매일 바뀌는 기사 선택의 기준 */
function brandDay() { return Math.floor((Date.now() + 9 * 3600e3) / 864e5); }

/** 대표 출시 상품 3칸 — 서로 다른 회사 3곳. 오늘은 브랜드 목록의 (날짜×3)번째부터, 브랜드마다 그날의 기사 한 건(사진 있는 것 우선·사진 중복 없음) */
function dailyFeatured(list, day) {
  const byB = new Map();
  list.forEach((it) => { if (it.brand) { if (!byB.has(it.brand)) byB.set(it.brand, []); byB.get(it.brand).push(it); } });
  const brands = Array.from(byB.keys()).sort();
  const out = [], imgs = new Set();
  for (let k = 0; out.length < 3 && k < brands.length; k++) {
    const arr0 = byB.get(brands[(day * 3 + k) % brands.length]);
    const arr = arr0.filter((x) => x.image).length ? arr0.filter((x) => x.image) : arr0;
    for (let j = 0; j < arr.length; j++) {
      const it = arr[(day + j) % arr.length];
      if (it.image && imgs.has(it.image)) continue;
      if (it.image) imgs.add(it.image);
      out.push(it); break;
    }
  }
  if (out.length < 3) list.forEach((it) => { if (out.length < 3 && out.indexOf(it) < 0) out.push(it); });
  return out;
}

/** 기사 목록 — 브랜드를 번갈아 섞은 뒤 날짜마다 다음 n건으로 넘어간다(끝나면 처음부터) */
function dailyList(list, day, n) {
  if (list.length <= n) return list;
  const byB = new Map();
  list.forEach((it) => { const b = it.brand || ''; if (!byB.has(b)) byB.set(b, []); byB.get(b).push(it); });
  const lanes = Array.from(byB.keys()).sort().map((b) => byB.get(b));
  const mix = [];
  for (let i = 0; mix.length < list.length; i++) lanes.forEach((l) => { if (i < l.length) mix.push(l[i]); });
  const start = (day * n) % mix.length;
  const pick = [];
  for (let i = 0; i < n; i++) pick.push(mix[(start + i) % mix.length]);
  return pick.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
}
let _brandAll = { kor: false, glo: false };   // true 면 오늘의 기사 대신 전체 목록

function applyDomesticUpdate(data) {
  const dm = data && data.sections && data.sections.domestic;
  if (!dm) return;
  if (dm.status === 'error') { _domestic = null; _domesticFeatured = null; console.warn('[update] domestic error:', dm.reason); }
  else { _domestic = mergeBrandPool(dm.items, dm.pool); _domesticFeatured = (dm.featured && dm.featured.length) ? dm.featured : _domestic.slice(0, 3); }
  renderBrands();
}

/** 응답의 global_brands 저장 */
function applyGlobalBrandsUpdate(data) {
  const gb = data && data.sections && data.sections.global_brands;
  if (!gb) return;
  if (gb.status === 'error') { _globalBrands = null; _globalFeatured = null; console.warn('[update] global_brands error:', gb.reason); }
  else { _globalBrands = mergeBrandPool(gb.items, gb.pool); _globalFeatured = (gb.featured && gb.featured.length) ? gb.featured : _globalBrands.slice(0, 3); }
  renderBrands();
}

/** 대표 출시 상품 카드 3개 HTML (사진 > Clearbit 로고 > 파비콘 > 브랜드명) */
function brandFeatureCards(featList, colors) {
  return featList.map((it) => {
    const url = safeUrl(it.link);
    const img = imgUrl(it.image);
    const logo = logoUrl(it.logo_url);
    const logo2 = logoUrl(it.logo_fallback);
    const color = colors[it.brand] || 'var(--accent)';
    const brand = String(it.brand || '');
    const name = String(it.product_name || it.title || '').trim();
    const meta = [it.source, it.date].filter(Boolean).join(' · ');
    const mkLogo = (u) => u
      ? `<img class="prod-card__logo" src="${escapeHtml(u)}" alt="${escapeHtml(brand)} 로고" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
      : '';
    const imgTag = img
      ? `<img class="prod-card__img" src="${escapeHtml(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-orig="${escapeHtml(img)}" onerror="brandImgFallback(this)">`
      : '';
    const tag = url ? 'a' : 'div';
    const attrs = url ? ` href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"` : '';
    return `<${tag} class="prod-card"${attrs}>
      <div class="prod-card__photo" style="--dom-c:${color}">
        <span class="prod-card__ph">${escapeHtml(brand)}</span>
        ${mkLogo(logo2)}${mkLogo(logo)}${imgTag}
      </div>
      <div class="prod-card__body">
        <div class="prod-card__brand" style="color:${color}">${escapeHtml(brand)}</div>
        <div class="prod-card__name">${escapeHtml(name)}</div>
        ${meta ? `<div class="prod-card__meta">${escapeHtml(meta)}</div>` : ''}
      </div>
    </${tag}>`;
  }).join('');
}

/** 기사 목록 HTML ([브랜드] 제목 + 출처·날짜) */
function brandListItems(items, colors) {
  return items.map((it) => {
    const url = safeUrl(it.link);
    const img = imgUrl(it.image);
    const color = colors[it.brand] || 'var(--accent)';
    const brand = String(it.brand || '');
    const meta = [it.source, it.date].filter(Boolean).join(' · ');
    let title = String(it.title || '');
    if (it.source && title.endsWith(' - ' + it.source)) title = title.slice(0, -(it.source.length + 3));
    if (brand) {
      const bre = new RegExp('^\\s*' + brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*[,·:\\-]?\\s*');
      const stripped = title.replace(bre, '').trim();
      if (stripped) title = stripped;
    }
    const logo = logoUrl(it.logo_url);
    const logo2 = logoUrl(it.logo_fallback);
    const initial = brand ? brand.charAt(0) : '·';
    if (brand && !logo && !logo2) console.warn('[brands] 로고 URL 없음(첫글자 폴백):', brand);
    // 썸네일 스택(뒤→앞): 첫글자 → 파비콘 → 브랜드 로고 → 기사 사진
    const mkLogo = (u) => u
      ? `<img class="dom-thumb__logo" src="${escapeHtml(u)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">`
      : '';
    const imgTag = img
      ? `<img class="dom-thumb__img" src="${escapeHtml(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" data-orig="${escapeHtml(img)}" onerror="brandImgFallback(this)">`
      : '';
    const tag = url ? 'a' : 'div';
    const attrs = url ? ` href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"` : '';
    return `<${tag} class="dom-item${url ? '' : ' dom-item--nolink'}"${attrs}>
      <div class="dom-thumb" style="--dom-c:${color}">
        <span class="dom-thumb__ini">${escapeHtml(initial)}</span>
        ${mkLogo(logo2)}${mkLogo(logo)}${imgTag}
      </div>
      <div class="dom-item__body">
        <h3 class="dom-item__title"><span class="dom-brand" style="color:${color}">[${escapeHtml(brand)}]</span> ${escapeHtml(title)}</h3>
        <div class="dom-item__meta">${escapeHtml(meta)}</div>
      </div>
    </${tag}>`;
  }).join('');
}

/* ── 국내 신제품 카테고리 분류 (규칙 기반 · AI 미사용 · 무료) ──────────────
   ★ 수집기(api/update.py)는 손대지 않는다. 이미 받아 둔 기사 제목·상품명에서
     키워드를 찾아 화면에서 분류만 한다. 외부 호출이 없으므로 비용도 없다.
   ★★ 억지로 끼워 맞추지 않는다. 어느 키워드에도 걸리지 않으면 '기타(미분류)'로
     남긴다 — 매트리스 본품 기사는 프레임도 베딩도 아니므로 여기로 간다.
     (하이엔드/프리미엄 때처럼 없는 분류를 지어내지 않는다) */

// 대분류 → 소분류. 화면 버튼도 이 표에서 만들어진다(문구를 코드 여기저기 적지 않는다).
const DOM_CATS = [
  { key: 'mattress', label: '매트리스', subs: [
    { key: 'frame', label: '프레임' },
    { key: 'bedding', label: '베딩' },
    { key: 'body', label: '매트리스 본체' },
  ] },
  { key: 'sleeptech', label: '슬립테크', subs: [
    { key: 'wearable', label: '웨어러블' },
    { key: 'stetc', label: '기타' },
  ] },
];
const DOM_OTHER = { key: 'other', label: '기타', note: '(미분류)' };

/* 슬립테크 기업. 이 브랜드 기사는 대분류를 '슬립테크'로 고정한다.
   ★★ 왜 필요한가: 이 회사들의 기사는 제품 이름이 아니라 '유통 계약·MOU·임상
     등록·플랫폼 공개'를 다룬다. 제품 종류 낱말이 없어 키워드로는 잡히지 않지만,
     슬립테크 기사인 것은 분명하다. 그래서 소분류가 애매하면 '슬립테크 > 기타'로
     받고, 대분류만은 놓치지 않는다.
   ★ 매트리스 브랜드는 넣지 않는다 — 코웨이 비렉스·Sleep Number 는 슬립테크
     카드에도 실려 있지만 본업이 매트리스라 기사도 매트리스 쪽이다. */
const DOM_SLEEPTECH_BRANDS = [
  '에이슬립', '허니냅스', '웰트', '텐마인즈', '삼분의일',            // 국내
  'Eight Sleep', 'Oura', 'ResMed', 'Whoop', 'Withings',            // 국외
];

/* 소분류별 키워드. 제목·상품명에서 찾는다. 국내(한국어)·국외(영어) 공용이다.
   ★ 붙여쓰기/띄어쓰기를 모두 적어 둔다 — 기사 제목의 표기가 제각각이라
     한쪽만 적으면 놓친다('베드프레임' vs '베드 프레임').
   ★★ 영문 키워드는 낱말 경계로 찾는다(domHasKw). 부분 일치로 두면
     'ring' 이 'spring'·'during' 에, 'band' 가 'brand' 에 걸린다.
   ★★ 정의 순서가 곧 동점일 때의 우선순위다. body(매트리스 본체)를
     맨 뒤에 둔 이유: '침대 프레임'·'mattress cover'처럼 body 키워드
     ('침대'·'mattress')를 품은 말이 많아서, 같은 수로 걸리면 더 좁은
     분류(프레임·베딩)가 이겨야 한다. */
const DOM_RULES = {
  frame: ['프레임', '베드프레임', '베드 프레임', '헤드보드', '헤드 보드',
    '침대틀', '침대 틀', '침대 프레임', '저상형', '평상형',
    '수납침대', '수납 침대', '벙커침대', '벙커 침대', '철제침대', '철제 침대',
    '붙박이', '원목침대', '원목 침대', '슬랫',
    '모션베드', '모션 베드', '전동베드', '전동 베드',
    '리클라이닝베드', '리클라이닝 베드', '리클라이너',
    // 영문
    'frame', 'frames', 'bed frame', 'bedframe', 'headboard', 'footboard',
    'slats', 'platform bed', 'bunk bed', 'adjustable base', 'adjustable bases',
    'adjustable bed', 'recliner', 'bed base'],
  bedding: ['이불', '차렵', '차렵이불', '누비이불', '패딩이불', '패딩 이불',
    '극세사이불', '극세사 이불', '구스이불', '구스 이불', '거위털', '구스다운',
    '침구', '침구류', '베개', '베갯잇', '필로우', '경추베개', '경추 베개',
    '라텍스베개', '라텍스 베개', '메모리폼베개', '메모리폼 베개',
    '토퍼', '패드', '매트리스커버', '매트리스 커버', '침대커버', '침대 커버',
    '침대시트', '침대 시트', '린넨', '리넨',
    // ★ '마이크'(웨어러블)와 겹치는 '마이크로파이버'를 여기에도 둔다 —
    //   극세사 침구 기사가 웨어러블로 새지 않게 베딩 쪽 점수를 올려 준다.
    '마이크로파이버', '마이크로화이버',
    // 영문
    'bedding', 'pillow', 'pillows', 'pillowcase', 'duvet', 'comforter',
    'sheet', 'sheets', 'blanket', 'quilt', 'linen', 'linens',
    'mattress cover', 'mattress protector', 'topper', 'mattress topper'],
  // 웨어러블 / 디지털 수면측정 — 착용형에 한정하지 않는다. 비접촉·앱·진단까지.
  wearable: ['스마트링', '스마트 링', '슬립링', '슬립 링',
    '스마트워치', '스마트 워치', '워치',
    '스마트밴드', '스마트 밴드', '밴드', '웨어러블',
    '수면추적', '수면 추적', '수면추적기', '수면 추적기',
    '수면모니터링', '수면 모니터링', '트래커', '반지형',
    '링 디바이스', '링디바이스',
    // 비접촉·소리 기반 측정(에이슬립 '숨소리만으로 수면 측정' 유형)
    '비접촉', '마이크', '호흡음', '호흡분석', '호흡 분석', '숨소리',
    '수면측정', '수면 측정', '수면분석', '수면 분석',
    // AI·데이터·진단
    'ai 수면', '수면 ai', '수면단계', '수면 단계', '코골이',
    '수면무호흡', '수면 무호흡', '무호흡',
    '수면데이터', '수면 데이터', '수면다원검사',
    '수면진단', '수면 진단', '원격진단', '원격 진단',
    // 앱·디지털 기기(처방 앱 유형)
    '앱기반', '앱 기반', '처방앱', '처방 앱',
    '디지털치료기기', '디지털 치료기기', '디지털의료기기', '디지털 의료기기',
    // 영문
    'wearable', 'wearables', 'smart ring', 'ring', 'rings',
    'smartwatch', 'smart watch', 'watch', 'band', 'strap',
    'tracker', 'trackers', 'tracking', 'sleep tracking', 'sleep score',
    'sensor', 'sensors', 'contactless', 'snoring', 'apnea', 'sleep apnea',
    'cpap', 'polysomnography', 'psg', 'sleep stage', 'sleep stages',
    'sleep data', 'monitoring', 'diagnosis', 'digital therapeutic',
    'digital therapeutics', 'dtx'],
  // ★ 맨 뒤 — 위 어느 분류에도 더 좁게 걸리지 않은 '매트리스 자체' 기사를 받는다.
  body: ['매트리스', '침대', '하이브리드', '스프링', '포켓스프링', '포켓 스프링',
    '본넬스프링', '본넬 스프링', '메모리폼', '라텍스', '폼매트리스', '폼 매트리스',
    '미디엄하드', '미디엄 하드', '미디엄펌', '경도', '양면매트리스', '양면 매트리스',
    // 영문
    'mattress', 'mattresses', 'bed', 'beds', 'hybrid', 'innerspring',
    'pocket spring', 'coil', 'coils', 'memory foam', 'foam', 'latex',
    'firmness', 'medium-firm', 'smart bed', 'smart mattress'],
};

/* 슬립테크 대분류 안에서 키워드로 고를 소분류.
   ★ 향수·약은 요청에 따라 없앴다(실데이터 0건이라 옮길 기사도 없었다).
     남은 것은 웨어러블 하나뿐이고, 여기 안 걸리면 '슬립테크 > 기타'가 받는다. */
const DOM_ST_SUBS = ['wearable'];

/* 제품이 아니라 행사·판촉을 다루는 기사인지 가늠하는 낱말(미분류 사유 설명용).
   ★ 이걸로 분류하지 않는다. 왜 안 걸렸는지 설명할 때만 쓴다. */
const DOM_EVENT_WORDS = ['캠페인', '기념', '주년', '행사', '프로모션', '이벤트',
  '특가', '할인', '세일', '팝업', '전시', '후원', '협약', '수상',
  'sale', 'campaign', 'anniversary', 'coupon', 'coupons', 'deal', 'deals',
  'discount', 'partner', 'partnership', 'award', 'awards'];

/** 소분류 key → {대분류, 소분류} 라벨 (breadcrumb·콘솔용) */
function domSubMeta(sub) {
  for (let i = 0; i < DOM_CATS.length; i += 1) {
    const hit = DOM_CATS[i].subs.filter((s) => s.key === sub)[0];
    if (hit) return { cat: DOM_CATS[i], sub: hit };
  }
  return null;
}

/** 키워드 한 개가 본문에 있는지.
    ★★ 영문·숫자가 든 키워드는 낱말 경계로 본다 — 부분 일치로 두면
      'ring' 이 'spring'·'during' 에, 'band' 가 'brand' 에, 'bed' 가
      'bedding' 에 걸려 분류가 무너진다.
    ★ 한글 키워드는 조사가 붙으므로 부분 일치로 둔다('침구를', '이불은'). */
function domHasKw(text, w) {
  const k = String(w).toLowerCase();
  if (!k) return false;
  if (/[a-z0-9]/.test(k)) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^a-z0-9])' + esc + '($|[^a-z0-9])').test(text);
  }
  return text.indexOf(k) >= 0;
}

/** 키워드를 찾을 본문. 브랜드명과 끝의 '- 언론사'는 빼고 본다.
    ★★ 브랜드명을 빼는 게 핵심이다. 국내 브랜드에 '씰리침대·에이스침대'처럼
      '침대'가 박혀 있고, 국외에도 'Sleep Number'·'Eight Sleep' 처럼 'sleep',
      'Serta Simmons Bedding' 처럼 'bedding' 이 박혀 있다. 그대로 두면
      어떤 기사든 브랜드명 때문에 걸린다(브랜드는 제품 종류를 알려 주지 않는다). */
function domSearchText(it) {
  let t = String(it.title || '');
  const src = String(it.source || '');
  if (src && t.endsWith(' - ' + src)) t = t.slice(0, -(src.length + 3));
  t = [t, it.product_name].filter(Boolean).join(' ');
  const brand = String(it.brand || '').trim();
  if (brand) {
    // 대소문자를 가리지 않고 지운다('EIGHT SLEEP'·'eight sleep' 표기 차이)
    const esc = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    t = t.replace(new RegExp(esc, 'gi'), ' ');
  }
  return t;
}

/** 이 기사가 슬립테크 기업 것인지. 브랜드 칸과 제목 어디에 있어도 잡는다.
    (제휴 기사는 브랜드가 상대 회사로 잡히기도 한다 —
     "에이슬립·텐마인즈 협력…"의 브랜드 칸은 텐마인즈였다) */
function domSleeptechBrand(it) {
  const hay = (String(it.brand || '') + ' ' + String(it.title || '')
    + ' ' + String(it.product_name || '')).toLowerCase();
  return DOM_SLEEPTECH_BRANDS.filter((b) => hay.indexOf(b.toLowerCase()) >= 0)[0] || null;
}

/** 주어진 소분류 후보들 중 걸린 키워드가 가장 많은 것. 없으면 null.
    같은 수면 DOM_RULES 에 먼저 정의된 소분류가 이긴다. */
function domPickSub(text, subs) {
  let best = null;
  subs.forEach((sub) => {
    const hits = (DOM_RULES[sub] || []).filter((w) => domHasKw(text, w));
    if (hits.length && (!best || hits.length > best.hits.length)) best = { sub: sub, hits: hits };
  });
  return best;
}

/** 항목 하나를 분류한다.
    ★ 슬립테크 기업 기사면 대분류를 슬립테크로 고정하고, 소분류는
      웨어러블·향수·약 중에서 고른다. 애매하면 '슬립테크 > 기타'.
    ★ 그 밖의 기사는 6개 소분류 전체에서 키워드가 가장 많이 걸린 것으로. */
function domClassifyItem(it) {
  const raw = domSearchText(it);
  const text = raw.toLowerCase();
  const stBrand = domSleeptechBrand(it);
  if (!text.trim() && !stBrand) {
    return { sub: null, hits: [], text: raw, why: '제목이 비어 있습니다' };
  }

  if (stBrand) {
    const best = domPickSub(text, DOM_ST_SUBS);
    if (best) return { sub: best.sub, hits: best.hits, text: raw, why: null, stBrand: stBrand };
    // 슬립테크인 것은 분명하나 세부는 애매 → 기타로 받는다(미분류로 흘리지 않는다)
    return { sub: 'stetc', hits: [], text: raw, stBrand: stBrand,
      why: null, note: '슬립테크 기업(' + stBrand + ') 기사 — 세부 분류 낱말이 없어 기타' };
  }

  const best = domPickSub(text, Object.keys(DOM_RULES));
  if (best) return { sub: best.sub, hits: best.hits, text: raw, why: null };

  /* 못 걸렸을 때 — 지어내지 않는다. 본문에 실제로 있는 낱말만 근거로 적는다.
     ★ '행사 기사라서 못 걸렸다'고 단정하지 않는다. 확실한 것은 '제품 종류를
       가리키는 낱말이 없다'는 사실 하나뿐이고, 나머지는 참고로만 덧붙인다. */
  let why = '제품 종류를 가리키는 낱말이 없습니다(브랜드·언론사 이름 제외 후 검사)';
  const pn = String(it.product_name || '').trim();
  if (pn && raw.indexOf(pn) >= 0) why += ' — 제품 라인 이름(‘' + pn + '’)만 적혀 있습니다';
  const ev = DOM_EVENT_WORDS.filter((w) => domHasKw(text, w));
  if (ev.length) why += ' · 함께 쓰인 낱말: ' + ev.join('·');
  return { sub: null, hits: [], text: raw, why: why };
}

/* 선택 상태 — 국내·국외가 서로 독립이다(한쪽을 눌러도 다른 쪽은 그대로).
   rk('region key') 는 'kor' | 'glo'. 버튼마다 data-rk 로 실어 보낸다. */
const DOM_STATE = { kor: { cat: null, sub: null }, glo: { cat: null, sub: null } };
let _domClassSig = {};   // 같은 목록을 다시 분류했을 때 콘솔이 도배되지 않게(구역별)
let _domWired = false;

function domSt(rk) { return DOM_STATE[rk] || DOM_STATE.kor; }

/** 목록 전체를 소분류별로 나눈다. 결과는 콘솔에도 한 번 찍는다. */
function domClassify(items, rk, label) {
  const list = items || [];
  const bySub = { other: [] };
  // ★ DOM_RULES 가 아니라 DOM_CATS 기준으로 칸을 만든다 —
  //   '슬립테크 > 기타'처럼 키워드 규칙이 없는 소분류도 칸이 있어야 한다.
  DOM_CATS.forEach((c) => c.subs.forEach((sb) => { bySub[sb.key] = []; }));
  const detail = [];
  list.forEach((it) => {
    const r = domClassifyItem(it);
    bySub[r.sub || 'other'].push(it);
    detail.push({ sub: r.sub, hits: r.hits, title: String(it.title || ''),
      text: r.text, why: r.why, note: r.note });
  });

  // 콘솔 출력 — 카테고리별 항목 수 + 미분류 수 + 미분류로 남은 제목·사유
  const sig = list.map((x) => x.link || x.title).join('|');
  if (_domClassSig[rk] !== sig) {
    _domClassSig[rk] = sig;
    console.log('[' + (label || rk) + ' 신제품 분류] 총 ' + list.length
      + '건 (규칙 기반 · AI 미사용)');
    DOM_CATS.forEach((c) => {
      const n = c.subs.reduce((a, s) => a + bySub[s.key].length, 0);
      console.log('  ' + c.label + ' ' + n + '건 — '
        + c.subs.map((s) => s.label + ' ' + bySub[s.key].length).join(' · '));
    });
    console.log('  ' + DOM_OTHER.label + DOM_OTHER.note + ' ' + bySub.other.length + '건');
    if (bySub.other.length) {
      console.log('  ↳ 미분류로 남긴 항목 — 억지로 끼워 맞추지 않고 사유를 남긴다:');
      detail.filter((d) => !d.sub).forEach((d) => {
        console.log('     · ' + d.title);
        console.log('       검사한 문구(브랜드·언론사 제외): "' + String(d.text || '').trim() + '"');
        console.log('       사유: ' + d.why);
      });
    }
    detail.filter((d) => d.sub).forEach((d) => {
      const m = domSubMeta(d.sub);
      console.log('  ✔ [' + (m ? m.cat.label + ' > ' + m.sub.label : d.sub) + '] '
        + d.title + (d.hits && d.hits.length ? '  ← 키워드: ' + d.hits.join(', ')
          : '  ← ' + (d.note || '')));
    });
  }
  return bySub;
}

/** 대분류/소분류 버튼 한 줄. 건수를 함께 보여 주고, 0건이어도 눌러 볼 수 있다.
    ★ 0건도 누를 수 있게 둔 이유: '없다'는 것도 확인하고 싶은 정보라서.
      대신 숫자로 미리 알려 주고, 눌렀을 때 안내 문구를 보여 준다. */
function domBtns(opts, rk) {
  return '<div class="icis-years dom-cats">' + opts.map((o) => {
    return '<button type="button" class="icis-year dom-cat'
      + (o.count === 0 ? ' is-empty' : '') + '"'
      + ' data-rk="' + escapeHtml(rk) + '"'
      + ' data-' + escapeHtml(o.kind) + '="' + escapeHtml(o.key) + '">'
      + escapeHtml(o.label)
      + (o.note ? '<span class="dom-cat__note">' + escapeHtml(o.note) + '</span>' : '')
      + '<span class="dom-cat__n">' + o.count + '</span></button>';
  }).join('') + '</div>';
}

/** breadcrumb + 뒤로 가기.
    ★★ 구역 이름(국내/국외)은 넣지 않는다 — 바로 위 .comp-group__head 가
      이미 '국내'/'국외'를 보여 주고 있어, 여기에 또 넣으면 같은 글자가
      두 번 찍힌다(그 겹침이 이번에 고친 버그다).
    ★ 아직 아무것도 고르지 않았으면 이 줄 자체를 만들지 않는다. */
function domCrumb(rk) {
  const st = domSt(rk);
  if (!st.cat && !st.sub) return '';
  const path = [];
  const cat = DOM_CATS.filter((c) => c.key === st.cat)[0];
  if (cat) path.push(cat.label);
  else if (st.cat === DOM_OTHER.key) path.push(DOM_OTHER.label + DOM_OTHER.note);
  const m = st.sub ? domSubMeta(st.sub) : null;
  if (m) path.push(m.sub.label);
  const crumbs = path.map((t, i) => (i === path.length - 1
    ? '<b>' + escapeHtml(t) + '</b>' : escapeHtml(t))).join('<i class="dom-crumb__sep" aria-label="다음 단계"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15M13 6l6 6-6 6"/></svg></i>');
  return '<div class="dom-nav"><div class="dom-crumb">' + crumbs + '</div>'
    + '<button type="button" class="dom-back" data-rk="' + escapeHtml(rk) + '">‹ 이전</button></div>';
}

/** 카테고리 선택 단계 HTML. 결과를 보여줄 차례면 null 을 돌려
    호출부가 '기존 렌더'로 넘어가게 한다(기존 이미지+기사 코드는 그대로 쓴다). */
function domCatStage(items, rk, label) {
  const st = domSt(rk);
  const bySub = domClassify(items, rk, label);
  const nOf = (c) => (c.key === DOM_OTHER.key
    ? bySub.other.length : c.subs.reduce((a, s) => a + bySub[s.key].length, 0));
  const tops = DOM_CATS.concat([Object.assign({ subs: [] }, DOM_OTHER)]);

  // 1단계 — 대분류
  if (!st.cat) {
    return domBtns(tops.map((c) => ({
      kind: 'cat', key: c.key, label: c.label, note: c.note, count: nOf(c),
    })), rk)
      + '<div class="dom-hint">분류를 골라 주세요. 숫자는 지금 받아 둔 기사 건수입니다.</div>';
  }

  // '기타'는 소분류가 없다 — 바로 결과로 간다.
  if (st.cat === DOM_OTHER.key) return null;

  const cat = DOM_CATS.filter((c) => c.key === st.cat)[0];
  if (!cat) { st.cat = null; return domCatStage(items, rk, label); }

  // 2단계 — 소분류
  if (!st.sub) {
    return domCrumb(rk)
      + domBtns(cat.subs.map((s) => ({
        kind: 'sub', key: s.key, label: s.label, count: bySub[s.key].length,
      })), rk)
      + '<div class="dom-hint">' + escapeHtml(cat.label) + ' 안에서 세부 분류를 골라 주세요.</div>';
  }
  return null;   // 3단계 — 결과는 기존 렌더가 그린다
}

/** 결과 단계에서 쓸 필터된 목록 */
function domFiltered(items, rk, label) {
  const st = domSt(rk);
  const bySub = domClassify(items, rk, label);
  if (st.cat === DOM_OTHER.key) return bySub.other;
  return bySub[st.sub] || [];
}

/** 버튼 클릭 — #domesticList 에 한 번만 붙인다(다시 그려도 중복되지 않게).
    국내·국외 버튼이 한 컨테이너에 함께 있으므로 data-rk 로 구역을 가른다. */
function wireBrandCats() {
  if (_domWired) return;
  const el = document.getElementById('domesticList');
  if (!el) return;
  _domWired = true;
  el.addEventListener('click', (e) => {
    const back = e.target.closest && e.target.closest('.dom-back');
    if (back) {
      const st = domSt(back.dataset.rk);
      if (st.sub) st.sub = null; else st.cat = null;   // 한 단계씩만 되돌린다
      renderBrands();
      return;
    }
    const allb = e.target.closest && e.target.closest('.dom-all');
    if (allb) { _brandAll[allb.dataset.rk] = !_brandAll[allb.dataset.rk]; renderBrands(); return; }
    const b = e.target.closest && e.target.closest('.dom-cat');
    if (!b) return;
    const st = domSt(b.dataset.rk);
    if (b.dataset.cat) { st.cat = b.dataset.cat; st.sub = null; }
    else if (b.dataset.sub) { st.sub = b.dataset.sub; }
    renderBrands();
  });
}

/** 한 소그룹(국내/국외) 렌더: 소제목 + 대표 상품 3개 + 기사 목록
    ★ catUi=true 일 때만 앞에 카테고리 선택 단계가 붙는다(국내 전용).
      국외는 이 인자를 넘기지 않으므로 예전 동작 그대로다.
    ★ 이미지+기사를 그리는 부분(brandFeatureCards·brandListItems)은 손대지 않았다.
      목록만 걸러서 같은 함수에 그대로 넘긴다. */
function brandGroupHtml(title, tag, items, featured, colors, emptyMsg, catUi) {
  const head = `<div class="comp-group__head">${escapeHtml(title)}${tag ? ` <span class="comp-group__tag">${escapeHtml(tag)}</span>` : ''}</div>`;
  if (!items || !items.length) return `<div class="brand-group">${head}${emptyState(emptyMsg)}</div>`;

  let list = items, feat = featured, nav = '';
  if (catUi) {
    // catUi 는 구역 키('kor'|'glo'). 국내·국외가 서로 다른 선택 상태를 갖는다.
    const stage = domCatStage(items, catUi, title);
    // 아직 고르는 중이면 여기서 끝낸다(이미지·기사는 그리지 않는다).
    if (stage !== null) return `<div class="brand-group">${head}${stage}</div>`;
    nav = domCrumb(catUi);
    list = domFiltered(items, catUi, title);
    // 대표 상품도 같은 분류로 거른다 — 남는 게 없으면 아래에서 목록 앞 3건을 쓴다.
    const keys = list.map((x) => x.link || x.title);
    feat = (featured || []).filter((x) => keys.indexOf(x.link || x.title) >= 0);
    if (!list.length) {
      return `<div class="brand-group">${head}${nav}${emptyState('이 분류에 해당하는 기사가 아직 없습니다')}</div>`;
    }
  }

  // 대표 출시 상품: 서로 다른 회사 3곳을 날마다 바꿔 보여 준다(수집기가 준 featured 는 쓰지 않는다)
  const day = brandDay();
  const featList = dailyFeatured(list, day);
  const fk = new Set(featList.map((x) => x.link || x.title));
  const rest = list.filter((x) => !fk.has(x.link || x.title));
  const DAILY_N = 12;
  const all = !!_brandAll[catUi];
  const shown = (catUi && !all) ? dailyList(rest, day, DAILY_N) : rest;
  const daily = (catUi && rest.length > DAILY_N)
    ? `<div class="dom-daily">${all ? `전체 ${rest.length}건 (2023년~)` : `오늘의 기사 ${shown.length}건 · 매일 다른 기사로 바뀝니다 (전체 ${rest.length}건, 2023년~)`}`
      + ` <button type="button" class="dom-all" data-rk="${catUi}">${all ? '오늘의 기사만 보기' : '전체 보기'}</button></div>` : '';
  // ★ ${nav} 를 head 에 바로 붙인다 — 국외는 nav 가 빈 문자열이라, 줄을 나누면
  //   빈 줄이 하나 끼어 예전 출력과 달라진다(내용은 같아도 그대로 두지 않는다).
  return `<div class="brand-group">
    ${head}${nav}
    <div class="dom-feature"><div class="dom-feature__head"><mark class="hl-em">대표 출시 상품</mark></div>
      <div class="dom-feature__grid">${brandFeatureCards(featList, colors)}</div></div>
    <div class="dom-divider"></div>
    ${daily}
    ${brandListItems(shown, colors)}
  </div>`;
}

/** 국내외 브랜드 신제품 렌더: 국내 + 국외(Global) 두 소그룹 */
function renderBrands() {
  const el = document.getElementById('domesticList');
  if (!el) return;
  const hasKor = _domestic && _domestic.length;
  const hasGlo = _globalBrands && _globalBrands.length;
  if (!hasKor && !hasGlo) { el.innerHTML = emptyState('브랜드 신제품 데이터 준비중'); return; }
  // 국내·국외 모두 카테고리 선택 단계를 앞에 둔다. 마지막 인자가 구역 키다 —
  // 서로 다른 키를 쓰므로 한쪽에서 고른 분류가 다른 쪽에 영향을 주지 않는다.
  const kor = brandGroupHtml('국내', '', _domestic, _domesticFeatured, DOM_BRAND_COLORS, '국내 브랜드 신제품 준비중', 'kor');
  const glo = brandGroupHtml('국외', 'Global', _globalBrands, _globalFeatured, DOM_BRAND_COLORS, '국외 브랜드 신제품 준비중', 'glo');
  const foot = '<div class="dom-note">뉴스 기사 기반으로, 상품명·사진이 정확하지 않을 수 있습니다.</div>'
    + '<div class="comp-caption">출처: Google News</div>';
  /* ★ 이 섹션은 자기 전환 버튼과 자기 상태(_brandSide)를 갖는다.
     분기 실적 섹션과 묶지 않는다 — 위에서 국외를 보는 중에도 여기서는 국내를
     볼 수 있어야 한다(두 섹션이 다루는 내용이 다르다). */
  const sideTab = (side, label, tag) => '<button class="side-tab" type="button" role="tab"'
    + ' data-side="' + side + '">' + escapeHtml(label)
    + (tag ? '<span class="side-tab__t">' + escapeHtml(tag) + '</span>' : '') + '</button>';
  el.innerHTML = '<div class="dom-side" role="tablist" aria-label="신제품·브랜드 국내/국외 전환">'
    + sideTab('kr', '국내', '')
    + sideTab('gl', '국외', 'Global')
    + '</div>'
    + '<div class="brand-side" data-side="kr">' + kor + '</div>'
    + '<div class="brand-side" data-side="gl">' + glo + '</div>'
    + foot;
  wireBrandCats();
  wireBrandSide();
  applyBrandSide();
}

/* ── 환율 (우리은행 스타일: USD·EUR·JPY 원화 시세표 + 기간별 추이) ── */
let _fx = null;        // { rows:[{cur,now,change,prev}], series:{dates,USD,EUR,JPY}, source }
let _fxCur = null;     // 선택 통화 배열(예 ['USD'] · ['USD','EUR']). null=미선택
let _fxMonths = null;  // 추이 기간(3/6/9/12개월). null=미선택
let _fxChart = null;   // 추이 차트 hover 캐시

const FX_META = {
  USD: { label: 'USD', name: '미국 달러', sub: '미국 달러', color: '#C8102E' }, // 빨강
  EUR: { label: 'EUR', name: '유로',      sub: '유로',      color: '#F59E0B' }, // 주황
  JPY: { label: 'JPY', name: '엔화',      sub: '100엔',     color: '#3B82F6' }, // 파랑
};
const FX_CURS = ['USD', 'EUR', 'JPY'];

/** 응답의 fx 저장 후 환율 섹션 갱신 */
function applyFxUpdate(data) {
  const fx = data && data.sections && data.sections.fx;
  if (!fx) return;
  _fx = (fx.status === 'error') ? null : fx;
  if (fx.status === 'error') console.warn('[update] fx error:', fx.reason);
  renderFx();
}

/** 지금 고른 통화 배열(항상 FX_CURS 순서). 아무것도 안 골랐으면 []. */
function fxSel() {
  if (!_fxCur) return [];
  const arr = Array.isArray(_fxCur) ? _fxCur : [_fxCur];   // 예전 문자열 값 방어
  return FX_CURS.filter((c) => arr.indexOf(c) >= 0);
}

/** 원화 시세 포맷: 천단위 콤마 + 소수 2자리 */
function fxNum(v) {
  return (v == null) ? '—' : Number(v).toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/* ── 환율 현황 카드 + AI 해석 (fx-analysis.json) ───────────────────────────
   fx_analysis.py 가 하루 1회 만들어 커밋한 정적 JSON 만 읽는다.
   ★ 브라우저는 Gemini 를 부르지 않는다 — API 키가 브라우저로 내려가는 경로를
     아예 만들지 않는다. 여기서 하는 일은 '커밋된 파일 읽기'뿐이다.
   ★★ 이 파일이 없어도 섹션이 비지 않는다. 카드는 _fxa 가 있으면 그걸 쓰고,
     없으면 기존 _fx(시세)에서 직접 만든다 — 예전에 로더가 없어진 키 하나를
     요구해서 블록 전체가 조용히 비어 버린 적이 있다. 같은 실수를 막는다. */
const FXA_DATA_URL = 'public/data/fx-analysis.json';
let _fxa = null;

async function fetchFxAnalysis() {
  try {
    const res = await fetch(FXA_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + FXA_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _fxa = d;
  } catch (e) {
    _fxa = null;
    console.warn('[fx-analysis] 로드 실패:', e);
  }
  renderFx();
}

/** 화면에 그릴 통화 카드 목록. fx-analysis.json 우선, 없으면 기존 시세에서 만든다. */
function fxaCardList() {
  if (_fxa && Array.isArray(_fxa.cards) && _fxa.cards.length) return _fxa.cards;
  if (!_fx || !Array.isArray(_fx.rows)) return [];
  const series = (_fx.series || {});
  return FX_CURS.map((cur) => {
    const r = _fx.rows.find((x) => x.cur === cur);
    if (!r || r.now == null) return null;
    const m = FX_META[cur];
    const vals = (series[cur] || []).filter((v) => v != null && isFinite(v));
    const pct = (r.prev) ? ((r.now - r.prev) / r.prev * 100) : null;
    return {
      cur: cur, name: m.name, unit: m.sub, color: m.color, status: 'ok',
      now: r.now, prev: r.prev, change: r.change,
      changePct: (pct == null) ? null : Number(pct.toFixed(2)),
      asOf: fxAsOfDate() || null,
      spark: vals.slice(-63),
      /* 배지는 계산 결과만 쓴다. 시세만 있을 때는 등락 배지 하나면 충분하다 —
         3개월 최고/최저 판정은 수집기가 같은 기준으로 이미 하고 있다. */
      badges: (pct == null) ? [] : [{
        text: (Math.abs(pct) >= 0.6) ? (pct > 0 ? '급등' : '급락')
          : (Math.abs(pct) >= 0.3) ? (pct > 0 ? '상승' : '하락') : '보합',
        tone: (Math.abs(pct) < 0.3) ? 'flat' : (pct > 0 ? 'up' : 'down'),
        why: '전일대비 ' + (pct > 0 ? '+' : '') + pct.toFixed(2) + '%',
      }],
    };
  }).filter(Boolean);
}

/** 미니 추이(스파크라인). 값이 2개 미만이면 그리지 않는다. */
function fxaSparkSvg(card) {
  const vals = (card.spark || []).filter((v) => v != null && isFinite(v));
  if (vals.length < 2) return '';
  const W = 132, H = 40, P = 4;
  const min = Math.min(...vals), max = Math.max(...vals);
  const rng = (max - min) || 1;
  const xf = (i) => P + i * (W - P * 2) / (vals.length - 1);
  const yf = (v) => P + (H - P * 2) * (1 - (v - min) / rng);
  const pts = vals.map((v, i) => xf(i).toFixed(1) + ',' + yf(v).toFixed(1)).join(' ');
  const last = vals[vals.length - 1];
  const rising = last >= vals[0];
  const col = card.color || 'var(--slate)';
  const gid = 'fxaSpark' + card.cur;
  return '<svg class="fxa-spark" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '"'
    + ' role="img" aria-label="' + escapeHtml(card.name + ' 최근 추이 ' + (rising ? '상승' : '하락')) + '">'
    + '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="' + col + '" stop-opacity=".22"/>'
    + '<stop offset="100%" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs>'
    + '<polygon fill="url(#' + gid + ')" points="' + P + ',' + (H - P) + ' ' + pts
    + ' ' + (W - P).toFixed(1) + ',' + (H - P) + '"/>'
    + '<polyline fill="none" stroke="' + col + '" stroke-width="1.6" stroke-linejoin="round"'
    + ' stroke-linecap="round" points="' + pts + '"/>'
    + '<circle cx="' + xf(vals.length - 1).toFixed(1) + '" cy="' + yf(last).toFixed(1) + '"'
    + ' r="2.4" fill="' + col + '"/></svg>';
}

/** 통화 카드 3장 */
function fxaCardsHtml() {
  const cards = fxaCardList();
  if (!cards.length) return '';
  const html = cards.map((c) => {
    const pct = c.changePct, chg = c.change;
    const tone = (pct == null || Math.abs(pct) < 0.005) ? 'fx-flat' : (pct > 0 ? 'up' : 'down');
    const arrow = (pct == null || Math.abs(pct) < 0.005) ? '' : (pct > 0 ? '▲' : '▼');
    const badges = (c.badges || []).map((b) => '<span class="fxa-badge is-' + (b.tone || 'flat') + '"'
      + (b.why ? ' title="' + escapeHtml(b.why) + '"' : '') + '>' + escapeHtml(b.text) + '</span>').join('');
    const st = c.stats;
    const range = st ? '<div class="fxa-c__rng">3개월 ' + fxNum(st.low3m) + ' ~ ' + fxNum(st.high3m) + '</div>' : '';
    /* 카드 전체가 상세 화면으로 가는 버튼이다(토스처럼 항목을 눌러 들어간다) */
    return '<div class="fxa-c is-tap" tabindex="0" role="button"'
      + ' data-fxcur="' + escapeHtml(c.cur) + '"'
      + ' title="' + escapeHtml(c.name + ' 상세 보기') + '">'
      + '<div class="fxa-c__top">'
      + '<span class="fxa-c__cur"><i style="background:' + c.color + '"></i><b>' + escapeHtml(c.cur) + '</b>'
      + '<span class="fxa-c__nm">' + escapeHtml(c.name) + '</span>'
      + ({ USD: 'us', EUR: 'eu', JPY: 'jp' }[c.cur]
        ? '<img class="fxa-c__flag" src="public/flags/' + { USD: 'us', EUR: 'eu', JPY: 'jp' }[c.cur] + '.svg" alt="'
          + escapeHtml(c.name) + ' 국기">' : '') + '</span>'
      + '<span class="fxa-c__bd">' + badges + '</span></div>'
      + '<div class="fxa-c__now">' + fxNum(c.now) + '<span class="fxa-c__u">원 / ' + escapeHtml(c.unit || '') + '</span></div>'
      + '<div class="fxa-c__chg ' + tone + '">' + arrow + ' ' + fxNum(chg == null ? null : Math.abs(chg))
      + (pct == null ? '' : ' <span class="fxa-c__pct">(' + (pct > 0 ? '+' : '') + pct.toFixed(2) + '%)</span>')
      + ' <span class="fxa-c__lbl">전일대비</span></div>'
      + fxaSparkSvg(c) + range
      + '<span class="fxa-c__go">›</span>'
      + '</div>';
  }).join('');
  return '<div class="fxa-cards">' + html + '</div>';
}

/** 요인 묶음 하나(상승 제한 / 하락 지지) */
function fxaFactorsHtml(title, sub, items, tone) {
  const list = (items || []).map((f) => {
    /* 근거 링크. title 에 출처 제목을 넣어 누르기 전에 어디로 가는지 알 수 있게 한다.
       링크가 없는 요인은 '출처 미확인'으로 표시한다 — 검증에서 떨어진 링크를
       조용히 없애면 근거가 있는 것처럼 보인다. */
    const link = f.sourceUrl
      ? ' <a class="fxa-src" href="' + escapeHtml(f.sourceUrl) + '" target="_blank" rel="noopener noreferrer"'
        + (f.sourceLabel ? ' title="' + escapeHtml(f.sourceLabel) + '"' : '') + '>근거 ↗</a>'
      : ' <span class="fxa-nosrc" title="출처 링크를 검증하지 못해 표시하지 않았습니다">출처 미확인</span>';
    return '<li><b>' + escapeHtml(f.point) + '</b><span>' + escapeHtml(f.evidence) + link + '</span></li>';
  }).join('');
  return '<div class="fxa-fac is-' + tone + '">'
    + '<div class="fxa-fac__h">' + escapeHtml(title) + '</div>'
    + '<div class="fxa-fac__s">' + escapeHtml(sub) + '</div>'
    + (list ? '<ul class="fxa-fac__l">' + list + '</ul>'
      : '<div class="fxa-fac__e">제시된 요인이 없습니다</div>')
    + '</div>';
}

/** 중단 해석 블록. 해석이 없으면 '왜 없는지'를 말한다(조용히 비우지 않는다). */
function fxaAnalysisHtml() {
  const a = _fxa && _fxa.analysis;
  if (!a || a.status !== 'ok') {
    const why = (a && a.reason) ? a.reason
      : (_fxa ? '해석 데이터가 아직 없습니다' : '해석 데이터를 불러오지 못했습니다');
    return '<div class="fxa-wrap"><div class="fxa-head">'
      + '<div class="fxa-title">환율 해석</div>'
      + '<div class="fxa-sub">공개 데이터 기반 정리</div></div>'
      + emptyState(why) + '</div>';
  }
  const dirTone = (a.outlook.direction === '상승') ? 'up'
    : (a.outlook.direction === '하락') ? 'down' : 'flat';
  const gen = _fxa.generatedAt ? String(_fxa.generatedAt).replace('T', ' ').slice(0, 16) : null;
  const stale = a.stale
    ? '<span class="fxa-stale" title="' + escapeHtml(a.staleReason || '최신 생성 실패')
      + '">이전 분석 유지</span>' : '';
  return '<div class="fxa-wrap">'
    + '<div class="fxa-head"><div>'
    + '<div class="fxa-title">환율 해석</div>'
    + '<div class="fxa-sub">AI가 공개 데이터를 바탕으로 정리한 참고 자료입니다'
    + (gen ? ' · ' + escapeHtml(gen) + ' 기준' : '') + '</div></div>' + stale + '</div>'
    + (a.current ? '<div class="fxa-cur"><div class="fxa-cur__h">현황</div>'
      + '<p>' + escapeHtml(a.current) + '</p></div>' : '')
    + '<div class="fxa-two">'
    + fxaFactorsHtml('환율 상승 제한 요인', '원/달러 상단을 누르는 재료 (원화 강세 쪽)',
      a.upsideLimiters, 'down')
    + fxaFactorsHtml('환율 하락 지지 요인', '원/달러 하단을 받치는 재료 (원화 약세 쪽)',
      a.downsideSupports, 'up')
    + '</div>'
    + '<div class="fxa-out is-' + dirTone + '">'
    + '<div class="fxa-out__h">전망 <span class="fxa-out__d">' + escapeHtml(a.outlook.direction) + '</span>'
    + '<span class="fxa-out__c">확신 ' + escapeHtml(a.outlook.confidence) + '</span></div>'
    + '<p>' + escapeHtml(a.outlook.rationale) + '</p></div>'
    + '</div>';
}

/** 하단 각주 — 신뢰성 안내는 전부 여기 작은 글씨로 모은다(본문 안내 박스 금지).
 *  ★ 화면에 맞는 것만 낸다. 주가 상세에 'Gemini 해석'·'FRED 거시지표' 각주가
 *    붙으면 그 화면에 없는 것을 설명하는 셈이다. kind: 'list'|'cur'|'stock'. */
function fxaFootnote(kind) {
  const k = kind || 'list';
  const a = _fxa && _fxa.analysis;
  const parts = [];
  if (k !== 'stock') {
    const br = (_fxa && _fxa.badgeRule) || { spikePct: 0.6, movePct: 0.3, window: 63 };
    parts.push('배지 기준: 전일대비 ±' + br.spikePct + '% 이상 급등·급락, ±' + br.movePct
      + '% 이상 상승·하락, 그 안은 보합. 최고·최저는 최근 ' + br.window + '영업일 기준.');
  }
  if (k === 'cur' && a && a.status === 'ok') {
    parts.push('‘환율 해석’의 현황·요인·전망 문장은 Google Gemini'
      + (a.model ? '(' + a.model + ')' : '') + '가 위 시세·거시지표·뉴스 헤드라인만을 '
      + '근거로 생성한 것입니다. 숫자는 모두 수집된 원자료에서 계산했고, 근거 링크는 '
      + '수집된 출처와 대조해 확인되지 않은 링크는 제거했습니다.');
    parts.push('AI가 생성한 해석이므로 사실과 다를 수 있습니다. '
      + '투자 판단의 근거로 사용하지 마십시오.');
    if (a.stale) {
      parts.push('최신 분석 생성이 실패해 이전 분석을 그대로 두었습니다'
        + (a.staleReason ? ' (' + a.staleReason + ')' : '') + '.');
    }
  }
  if (k === 'cur') {
    const macroSrc = (_fxa && _fxa.macro && _fxa.macro.items) || [];
    if (macroSrc.length) {
      const uniq = [];
      macroSrc.forEach((m) => { if (uniq.indexOf(m.source) < 0) uniq.push(m.source); });
      parts.push('거시지표 출처: ' + uniq.join(' · ') + '.');
    }
  }
  if (k !== 'stock') {
    /* ★ 기준일은 통화 상세에만 붙인다 — 목록의 '원화 환율 추이' 위젯을 걷어내며
       그 캡션(기준일 · 출처)에 있던 기준일 표기를 여기로 옮겼다. */
    const rateAsOf = (k === 'cur') ? fxAsOfDate() : null;
    parts.push('환율 출처: ' + escapeHtml((_fxa && _fxa.rateSource) || 'Frankfurter (ECB 기반)')
      + '. 매매기준율이 아니라 참고용 기준환율입니다.'
      + (rateAsOf ? ' 표시된 시세의 기준일은 ' + escapeHtml(rateAsOf) + '입니다.' : ''));
  }
  /* 주가 안내 — 목록(주가 리스트가 있음)과 주가 상세에만 낸다. */
  if (k === 'list' || k === 'stock') {
    const src = (_sq && _sq.source) || 'Yahoo Finance';
    parts.push('주가 출처: ' + escapeHtml(src) + '. 실시간이 아닌 지연 시세이며, '
      + '하루 1회 수집한 값입니다'
      + (_sq && _sq.generatedAt
        ? ' (' + escapeHtml(String(_sq.generatedAt).replace('T', ' ').slice(0, 16)) + ' 기준)' : '')
      + '. 종목·시장 구분은 stocks_taxonomy.json 설정을 따릅니다.');
    parts.push('주가와 등락률은 시장 동향 참고용입니다. '
      + '투자 판단이나 매매의 근거로 사용하지 마십시오. '
      + '정확한 시세는 거래소·증권사 공시를 확인하십시오.');
    parts.push('전일대비는 목록·상세·차트가 모두 같은 기준 — 직전 거래일 정규장 종가 대비 — 로 '
      + '계산합니다. 같은 기준을 두 경로(거래소 제공 등락률, 일봉 시계열 계산)로 따로 구해 '
      + '서로 맞는지 확인하며, 두 값이 어긋나거나 일봉을 받지 못해 확인하지 못한 종목에는 '
      + '‘검증 경고’ 표시가 붙습니다.');
    /* 비상장 안내는 목록에만 — 다른 종목 상세에서 말할 내용이 아니다. */
    if (k === 'list') parts.push('시몬스는 비상장이라 공개 시세가 없습니다.');
  }
  return '<div class="fxa-foot">' + parts.map((p) => '<p>' + p + '</p>').join('') + '</div>';
}

/** 거시지표 한 줄 요약 — 해석의 근거가 된 숫자를 눈으로 확인할 수 있게. */
function fxaMacroHtml() {
  const items = (_fxa && _fxa.macro && _fxa.macro.items) || [];
  if (!items.length) return '';
  const chips = items.map((m) => {
    const v = (typeof m.value === 'number')
      ? m.value.toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : m.value;
    /* 전년동월비는 단위에 맞는 것만 쓴다 — 금리·실업률처럼 이미 %인 값에
       변화율(%)을 붙이면 오해를 부른다(수집기가 %p 로 따로 계산해 둔다). */
    const extra = (m.yoyPct != null)
      ? ' <u title="전년 동월 대비">' + (m.yoyPct > 0 ? '+' : '') + m.yoyPct.toFixed(2) + '%</u>'
      : (m.yoyPp != null)
        ? ' <u title="전년 동월 대비 (퍼센트포인트)">' + (m.yoyPp > 0 ? '+' : '') + m.yoyPp.toFixed(2) + '%p</u>'
        : '';
    /* note 가 있으면 같이 띄운다 — 달러지수는 연준 광범위 지수와 다른 지수라
       그 설명이 숨으면 118 이 아니라 99 인 이유를 알 수 없다. */
    const tip = m.label + ' · 기준 ' + m.asOf + ' · ' + m.source
      + (m.note ? '\n' + m.note : '')
      + (m.usedFallback ? '\n※ 주 소스 실패로 보조 소스에서 받았습니다' : '');
    return '<a class="fxa-m" href="' + escapeHtml(m.url) + '" target="_blank" rel="noopener noreferrer"'
      + ' title="' + escapeHtml(tip) + '">'
      + '<span class="fxa-m__l">' + escapeHtml(m.label) + '</span>'
      + '<b>' + escapeHtml(String(v)) + escapeHtml(m.unit || '') + '</b>' + extra + '</a>';
  }).join('');
  return '<div class="fxa-macro">' + chips + '</div>';
}

/* ── 경쟁사 주가 + 2단계(목록/상세) 화면 ───────────────────────────────────
   stock_quotes.py 가 하루 1회 만들어 커밋한 정적 JSON 만 읽는다.
   ★ 브라우저는 Yahoo 를 직접 부르지 않는다.
   ★★ Yahoo 는 비공식 엔드포인트라 막힐 수 있다. 그때 화면이 조용히 비면 안
     되므로, 수집 실패/부분 실패를 '주가 조회 일시 불가' 로 명확히 띄운다.
   ★★★ 1단계(목록) ↔ 2단계(상세) 전환은 _fxStage 상태만 바꿔 다시 그린다
     (새로고침 없음, 히스토리는 건드리지 않는다 — 섹션 내부 전환이라
      사이드바 라우팅과 충돌시키지 않는다). */
const SQ_DATA_URL = 'public/data/stock-quotes.json';
let _sq = null;
let _fxStage = null;      // null=목록 · {kind:'cur'|'stock', key:'USD'|'coway'}
let _fxdRange = null;     // 상세 화면의 기간 키

async function fetchStockQuotes() {
  try {
    const res = await fetch(SQ_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + SQ_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    _sq = d;
  } catch (e) {
    _sq = null;
    console.warn('[stock-quotes] 로드 실패:', e);
  }
  renderFx();
}

/** 숫자 포맷 — 소수 자리를 대상에 맞게 고른다.
 *  주식 원화는 정수(95,400), 달러는 2자리($66.11), 환율은 2자리(1,343.80).
 *  ★ 환율을 정수로 굴리면 1,343.80 이 1,344 로 보여 카드와 어긋난다. */
function sqNum(v, cur) {
  if (v == null || !isFinite(v)) return '—';
  const dec = (cur === 'USD' || cur === 'FX') ? 2 : 0;
  return Number(v).toLocaleString('ko-KR', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
function sqPct(v) {
  return (v == null) ? '—' : (v > 0 ? '+' : '') + Number(v).toFixed(2) + '%';
}
/** 주가 표 회사 로고 — 각 회사 공식 사이트의 로고·아이콘을 public/logos 에 받아 둔 것.
 *  ★ 에넥스는 공식 몰 머리 로고 원본(빨강 ENEX), 고려제강은 공식 사이트가 '공사중'이라
 *    인터넷 아카이브의 kiswire.com(2025-06) 메인 배경에 들어 있던 로고를 잘라 썼다.
 *  ★ 표에 없는 회사는 지어내지 않고 첫 글자 배지로 둔다. */
const SQ_LOGO = {
  simmons: 'simmons-logo.png', acebed: 'stock-acebed.png', coway: 'coway.png', fursys: 'stock-fursys.png',
  zinus: 'stock-zinus.png', hanssem: 'stock-hanssem.png', livart: 'stock-livart.png', somnigroup: 'stock-somnigroup.png',
  enex: 'stock-enex.png', kiswire: 'stock-kiswire.png',
};
function sqLogo(i) {
  const f = SQ_LOGO[i.key];
  return '<span class="sq-logo" aria-hidden="true">' + (f
    ? '<img src="public/logos/' + f + '" alt="" loading="lazy" onerror="this.parentNode.textContent=\'' + escapeHtml(String(i.name || '').slice(0, 1)) + '\'">'
    : escapeHtml(String(i.name || '').slice(0, 1))) + '</span>';
}

function sqTone(pct) {
  return (pct == null || Math.abs(pct) < 0.005) ? 'fx-flat' : (pct > 0 ? 'up' : 'down');
}
function sqArrow(pct) {
  return (pct == null || Math.abs(pct) < 0.005) ? '' : (pct > 0 ? '▲' : '▼');
}
function sqItem(key) {
  return ((_sq && _sq.items) || []).find((i) => i.key === key) || null;
}

/** 1단계: 경쟁사 주가 리스트 */
function sqListHtml() {
  const head = '<div class="sq-h"><div class="sq-h__t"><mark class="hl-em">침대업계 관련</mark> 경쟁사 주가</div>'
    + '<div class="sq-h__s">'
    + (_sq && _sq.generatedAt
      ? escapeHtml(String(_sq.generatedAt).replace('T', ' ').slice(0, 16)) + ' 기준 · 지연 시세'
      : '지연 시세')
    + '</div></div>';

  if (!_sq) {
    /* ★ 조용히 비우지 않는다 — 왜 없는지 말한다. */
    return '<div class="sq-wrap">' + head
      + emptyState('주가 조회 일시 불가 — 데이터를 불러오지 못했습니다') + '</div>';
  }
  const items = _sq.items || [];
  if (!items.length) {
    return '<div class="sq-wrap">' + head + emptyState('주가 조회 일시 불가') + '</div>';
  }
  const failed = items.filter((i) => i.listed && i.status !== 'ok');
  /* 이름 뒤 로고 칸 — 이름 칸 폭을 맞춰 로고가 한 줄로 서게 한다 */
  const nm = (i, badges) => '<span class="sq-row__n"><span class="sq-nm">' + escapeHtml(i.name) + (badges || '')
    + '</span>' + sqLogo(i) + '</span>';
  const rows = items.map((i) => {
    if (i.status === 'unlisted') {
      return '<div class="sq-row is-unlisted' + (i.own ? ' is-own' : '') + '">'
        + nm(i, i.own ? '<em class="sq-own">자사</em>' : '')
        + '<span class="sq-row__m">비상장</span>'
        + '<span class="sq-row__p">—</span>'
        + '<span class="sq-row__c fx-flat">—</span></div>';
    }
    if (i.status !== 'ok') {
      return '<div class="sq-row is-err" tabindex="0" role="button" data-sqkey="' + escapeHtml(i.key) + '">'
        + nm(i)
        + '<span class="sq-row__m">' + escapeHtml(i.market || '') + '</span>'
        + '<span class="sq-row__p sq-na" title="' + escapeHtml(i.reason || '시세를 받지 못했습니다')
        + '">조회 불가</span><span class="sq-row__c fx-flat">—</span></div>';
    }
    const t = sqTone(i.changePct);
    return '<div class="sq-row" tabindex="0" role="button" data-sqkey="' + escapeHtml(i.key) + '"'
      + ' title="' + escapeHtml(i.name + ' 상세 보기') + '">'
      + nm(i, (i.own ? '<em class="sq-own">자사</em>' : '')
        + (i.quoteWarning ? '<em class="sq-warn" title="' + escapeHtml(i.quoteWarning) + '">검증 경고</em>' : ''))
      + '<span class="sq-row__m">' + escapeHtml(i.market || '') + '</span>'
      + '<span class="sq-row__p">' + sqNum(i.now, i.currency)
      + '<u>' + (i.currency === 'USD' ? '$' : '원') + '</u></span>'
      + '<span class="sq-row__c ' + t + '">' + sqArrow(i.changePct) + ' '
      + sqNum(Math.abs(i.change == null ? 0 : i.change), i.currency)
      + ' <b>' + sqPct(i.changePct) + '</b></span>'
      + '<span class="sq-row__go">›</span></div>';
  }).join('');

  const note = failed.length
    ? '<div class="sq-fail">주가 조회 일시 불가 — ' + failed.length + '개 종목('
      + failed.map((f) => escapeHtml(f.name)).join(', ') + ')의 시세를 받지 못했습니다.</div>'
    : '';
  return '<div class="sq-wrap">' + head
    + '<div class="sq-list">' + rows + '</div>' + note + '</div>';
}

/* ── 상세 화면 ─────────────────────────────────────────────────────────── */
/** 자산 종류별로 고를 수 있는 기간.
 *  ★ 통화는 장중 데이터가 없다 — Frankfurter/ECB 는 '일별 기준환율'이라
 *    1일·1주 분봉이 존재하지 않는다. 없는 기간을 버튼으로 내놓고 빈 차트를
 *    보여 주는 대신, 통화에는 일별 기간만 준다. */
const FXD_CUR_RANGES = [
  { key: '1mo', label: '1개월', days: 31 },
  { key: '3mo', label: '3개월', days: 93 },
  { key: '6mo', label: '6개월', days: 186 },
  { key: '1y', label: '1년', days: 366 },
];
function fxdRanges(kind) {
  if (kind === 'cur') return FXD_CUR_RANGES;
  return ((_sq && _sq.ranges) || []).map((r) => ({ key: r.key, label: r.label, days: r.days }));
}

/** 상세 차트에 쓸 점 배열 [{x(라벨), v}] */
function fxdPoints(stage, rangeKey) {
  if (stage.kind === 'cur') {
    const s = fxSeries();
    if (!s || !Array.isArray(s.dates)) return [];
    const cfg = FXD_CUR_RANGES.find((r) => r.key === rangeKey) || FXD_CUR_RANGES[0];
    const arr = s[stage.key] || [];
    const pts = s.dates.map((d, i) => ({ x: d, v: arr[i] })).filter((p) => p.v != null);
    if (!pts.length) return [];
    const last = new Date(pts[pts.length - 1].x + 'T00:00:00');
    const cut = new Date(last.getTime() - cfg.days * 86400000).toISOString().slice(0, 10);
    return pts.filter((p) => p.x >= cut);
  }
  const it = sqItem(stage.key);
  if (!it || !it.series) return [];
  const rdef = ((_sq && _sq.ranges) || []).find((r) => r.key === rangeKey);
  if (rdef && rdef.deriveFrom) {
    /* 1개월·3개월은 1년 일봉에서 잘라 쓴다(수집 때 저장하지 않았다) */
    const base = it.series[rdef.deriveFrom] || [];
    if (!base.length) return [];
    const last = new Date(base[base.length - 1].d + 'T00:00:00');
    const cut = new Date(last.getTime() - (rdef.days || 31) * 86400000).toISOString().slice(0, 10);
    return base.filter((r) => r.d >= cut).map((r) => ({ x: r.d, v: r.c, row: r }));
  }
  return (it.series[rangeKey] || []).map((r) => ({ x: r.d || r.t, v: r.c, row: r }));
}

/** 일별 시세 표에 쓸 점 — 차트 기간과 무관하게 항상 '일봉'이다.
 *  ★ 표는 기간 칩을 따라가지 않는다. 1일·1주를 고르면 5분/30분 봉이 들어와
 *    '일별 시세' 표에 같은 시각이 여러 줄 찍히고 등락률이 0.00%, 거래량이 0
 *    으로 나왔다(장 초반 분봉). 표는 일별로 고정하고, 칩은 차트만 바꾼다. */
function fxdDailyPoints(stage) {
  if (stage.kind === 'cur') {
    /* 통화 일별표는 Frankfurter(ECB 기준환율)를 쓴다 — 카드·AI 해석과 같은
       숫자여야 한다. 캔들만 Yahoo 다(차트 아래에 출처를 밝혀 둔다). */
    const s = fxSeries();
    if (!s || !Array.isArray(s.dates)) return [];
    const arr = s[stage.key] || [];
    return s.dates.map((d, i) => ({ x: d, v: arr[i] })).filter((p) => p.v != null);
  }
  /* 종목 일별표는 상세 파일의 일봉에서 만든다(목록 파일에는 캔들이 없다). */
  const k = stage.key;
  const det = (_sqd[k] && _sqd[k].status === 'ok') ? _sqd[k].data : null;
  if (!det) return [];
  return sqCandleRows(det, '1d').map((r) => ({ x: r.d, v: r.c, row: r }));
}

/** 큰 선차트. 세로 눈금 3개 + 첫/중간/끝 날짜 라벨 + 마지막 점 강조. */
function fxdChartSvg(pts, color, rangeKey) {
  if (!pts || pts.length < 2) {
    return '<div class="chart-empty">이 기간의 데이터가 없습니다.</div>';
  }
  const W = 980, H = 300, L = 58, R = 14, T = 16, B = 30;
  const vals = pts.map((p) => p.v);
  let min = Math.min(...vals), max = Math.max(...vals);
  const pad = (max - min) * 0.12 || (Math.abs(max) * 0.01 || 1);
  min -= pad; max += pad;
  const xf = (i) => L + i * (W - L - R) / (pts.length - 1);
  const yf = (v) => T + (H - T - B) * (1 - (v - min) / (max - min));
  const line = pts.map((p, i) => xf(i).toFixed(1) + ',' + yf(p.v).toFixed(1)).join(' ');
  const area = L + ',' + (H - B) + ' ' + line + ' ' + (W - R) + ',' + (H - B);
  const rising = vals[vals.length - 1] >= vals[0];
  const col = color || (rising ? 'var(--accent)' : 'var(--blue)');
  const grid = [0, 0.5, 1].map((f) => {
    const v = min + (max - min) * (1 - f);
    const y = T + (H - T - B) * f;
    return '<line class="fxd-grid" x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R)
      + '" y2="' + y.toFixed(1) + '"/>'
      + '<text class="fxd-ylab" x="' + (L - 8) + '" y="' + (y + 4).toFixed(1) + '">'
      + escapeHtml(Number(v).toLocaleString('ko-KR', { maximumFractionDigits: 2 })) + '</text>';
  }).join('');
  const idx = [0, Math.floor((pts.length - 1) / 2), pts.length - 1];
  const xlab = idx.map((i, k) => {
    const raw = String(pts[i].x);
    const lab = raw.length > 10 ? raw.slice(5).replace('T', ' ') : raw.slice(2);
    return '<text class="fxd-xlab" x="' + xf(i).toFixed(1) + '" y="' + (H - 10)
      + '" text-anchor="' + (k === 0 ? 'start' : k === 2 ? 'end' : 'middle') + '">'
      + escapeHtml(lab) + '</text>';
  }).join('');
  return '<div class="fxd-chart"><svg viewBox="0 0 ' + W + ' ' + H + '" class="fxd-svg"'
    + ' preserveAspectRatio="none" role="img" data-range="' + escapeHtml(rangeKey || '') + '"'
    + ' aria-label="기간 추이 ' + (rising ? '상승' : '하락') + '">'
    + '<defs><linearGradient id="fxdG" x1="0" y1="0" x2="0" y2="1">'
    + '<stop offset="0%" stop-color="' + col + '" stop-opacity=".20"/>'
    + '<stop offset="100%" stop-color="' + col + '" stop-opacity="0"/></linearGradient></defs>'
    + grid
    + '<polygon fill="url(#fxdG)" points="' + area + '"/>'
    + '<polyline fill="none" stroke="' + col + '" stroke-width="1.8" stroke-linejoin="round"'
    + ' stroke-linecap="round" points="' + line + '"/>'
    + '<circle cx="' + xf(pts.length - 1).toFixed(1) + '" cy="' + yf(vals[vals.length - 1]).toFixed(1)
    + '" r="3.4" fill="' + col + '"/>'
    + xlab + '</svg></div>';
}

/** 일별 시세 테이블 — 일자 · 종가 · 등락률 · 거래량 */
function fxdTableHtml(pts, cur, hasVol) {
  const rows = pts.slice().reverse();
  const n = (_sq && _sq.dailyTableRows) || 30;
  const show = rows.slice(0, n);
  if (!show.length) return '';
  const trs = show.map((p, i) => {
    const nxt = rows[i + 1];
    const pct = (nxt && nxt.v) ? (p.v - nxt.v) / nxt.v * 100 : null;
    const vol = p.row && p.row.v;
    return '<tr><td class="fxd-t__d">' + escapeHtml(String(p.x).replace('T', ' ')) + '</td>'
      + '<td class="fxd-t__c">' + sqNum(p.v, cur) + '</td>'
      + '<td class="' + sqTone(pct) + '">' + (pct == null ? '—' : sqArrow(pct) + ' ' + sqPct(pct)) + '</td>'
      + (hasVol ? '<td class="fxd-t__v">' + (vol == null ? '—' : Number(vol).toLocaleString('ko-KR')) + '</td>' : '')
      + '</tr>';
  }).join('');
  return '<div class="fxd-block"><div class="fxd-block__h">일별 시세'
    + '<span class="fxd-block__s">최근 ' + show.length + '건</span></div>'
    + '<div class="fxd-twrap"><table class="fxd-table"><thead><tr>'
    + '<th>일자</th><th>종가</th><th>등락률</th>' + (hasVol ? '<th>거래량</th>' : '')
    + '</tr></thead><tbody>' + trs + '</tbody></table></div></div>';
}

/** 관련 뉴스 */
function fxdNewsHtml(news) {
  if (!news || !news.length) return '';
  const li = news.map((n) => '<li><a href="' + escapeHtml(n.link) + '" target="_blank"'
    + ' rel="noopener noreferrer">' + escapeHtml(n.title) + '</a>'
    + '<span>' + escapeHtml(n.media || '') + '</span></li>').join('');
  return '<div class="fxd-block"><div class="fxd-block__h">관련 뉴스</div>'
    + '<ul class="fxd-news">' + li + '</ul></div>';
}

/* ── 상세용 데이터(캔들 + 종목정보) 지연 로드 ─────────────────────────────
   목록은 stock-quotes.json(12KB)만 읽고, 캔들·종목정보는 상세를 열 때
   public/data/stocks/<key>.json 을 그때 받는다. 한 번 받으면 캐시한다. */
const SQD_DIR = 'public/data/stocks/';
const _sqd = {};            // key -> {status:'ok'|'error', data|reason}
const _sqdBusy = {};
let _fxdTab = 'chart';      // 'chart' | 'info'
let _fxdCandle = '1d';      // 캔들 기간 키

async function fetchStockDetail(key) {
  if (_sqd[key] || _sqdBusy[key]) return;
  _sqdBusy[key] = true;
  try {
    const res = await fetch(SQD_DIR + encodeURIComponent(key) + '.json', { cache: 'no-store' });
    if (res.status === 404) throw new Error('상세 데이터 파일이 아직 없습니다');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || !d.candles) throw new Error('형식이 올바르지 않습니다');
    _sqd[key] = { status: 'ok', data: d };
  } catch (e) {
    _sqd[key] = { status: 'error', reason: String(e.message || e) };
    console.warn('[stock-detail]', key, '로드 실패:', e);
  }
  _sqdBusy[key] = false;
  if (_fxStage) renderFx();
}

/** 캔들 배열 → 객체. candleFormat(['d','o','h','l','c','v']) 순서를 따른다. */
function sqCandleRows(det, rangeKey) {
  const arr = (det.candles || {})[rangeKey] || [];
  const f = det.candleFormat || ['d', 'o', 'h', 'l', 'c', 'v'];
  const ix = {};
  f.forEach((k, i) => { ix[k] = i; });
  return arr.map((r) => ({
    d: r[ix.d], o: r[ix.o], h: r[ix.h], l: r[ix.l], c: r[ix.c], v: r[ix.v],
  })).filter((x) => x.c != null);
}

/** 이동평균. 구간이 모자란 앞부분은 null(선을 그리지 않는다). */
function sqMA(rows, n) {
  const out = new Array(rows.length).fill(null);
  let sum = 0;
  for (let i = 0; i < rows.length; i += 1) {
    sum += rows[i].c;
    if (i >= n) sum -= rows[i - n].c;
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

const SQ_MA_COLORS = { 5: '#C8102E', 20: '#F59E0B', 60: '#12B981', 120: '#8B5CF6' };

/** 캔들스틱 + 이동평균 + 거래량 패널. 전부 직접 만든 SVG다
 *  (이 프로젝트의 다른 차트 10여 개와 같은 방식 — 외부 라이브러리 0개).
 *  ★ 색은 한국식: 상승 빨강, 하락 파랑. */
function sqCandleSvg(rows, opts) {
  const o = opts || {};
  if (!rows || rows.length < 2) {
    return '<div class="chart-empty">이 기간의 캔들 데이터가 없습니다.</div>';
  }
  const W = 1000, H = o.hasVol ? 430 : 340;
  const L = 60, R = 74, T = 14;
  const PB = o.hasVol ? 250 : 290;      // 가격 패널 아래쪽
  const VT = o.hasVol ? 286 : 0;        // 거래량 패널 위쪽
  const VB = o.hasVol ? 386 : 0;
  const XL = H - 12;
  const n = rows.length;
  const lows = rows.map((r) => (r.l != null ? r.l : r.c));
  const highs = rows.map((r) => (r.h != null ? r.h : r.c));
  const mas = (o.maPeriods || []).map((p) => ({ p: p, vals: sqMA(rows, p) }));
  let min = Math.min(...lows), max = Math.max(...highs);
  mas.forEach((m) => m.vals.forEach((v) => {
    if (v != null) { if (v < min) min = v; if (v > max) max = v; }
  }));
  const pad = (max - min) * 0.08 || (Math.abs(max) * 0.01 || 1);
  min -= pad; max += pad;
  const plotW = W - L - R;
  const cw = plotW / n;
  const bw = Math.max(1, Math.min(11, cw * 0.62));
  const xf = (i) => L + cw * (i + 0.5);
  const yf = (v) => T + (PB - T) * (1 - (v - min) / (max - min));

  // 가격 눈금
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
    const v = min + (max - min) * (1 - f);
    const y = T + (PB - T) * f;
    return '<line class="sqc-grid" x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R)
      + '" y2="' + y.toFixed(1) + '"/>'
      + '<text class="sqc-ylab" x="' + (L - 7) + '" y="' + (y + 3.5).toFixed(1) + '">'
      + escapeHtml(sqNum(v, o.cur)) + '</text>';
  }).join('');

  // 캔들 — 시가<종가면 상승(빨강)
  const candles = rows.map((r, i) => {
    const up = (r.o == null) ? (i > 0 && r.c >= rows[i - 1].c) : (r.c >= r.o);
    const cls = up ? 'is-up' : 'is-down';
    const x = xf(i);
    const hi = (r.h != null) ? r.h : Math.max(r.c, r.o == null ? r.c : r.o);
    const lo = (r.l != null) ? r.l : Math.min(r.c, r.o == null ? r.c : r.o);
    const yO = yf(r.o == null ? r.c : r.o), yC = yf(r.c);
    const top = Math.min(yO, yC);
    const hgt = Math.max(0.8, Math.abs(yC - yO));
    return '<g class="sqc-c ' + cls + '">'
      + '<line x1="' + x.toFixed(1) + '" y1="' + yf(hi).toFixed(1)
      + '" x2="' + x.toFixed(1) + '" y2="' + yf(lo).toFixed(1) + '"/>'
      + '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + top.toFixed(1)
      + '" width="' + bw.toFixed(1) + '" height="' + hgt.toFixed(1) + '"/></g>';
  }).join('');

  // 이동평균선
  const maLines = mas.map((m) => {
    const pts = [];
    m.vals.forEach((v, i) => { if (v != null) pts.push(xf(i).toFixed(1) + ',' + yf(v).toFixed(1)); });
    if (pts.length < 2) return '';
    return '<polyline class="sqc-ma" fill="none" stroke="' + (SQ_MA_COLORS[m.p] || 'var(--slate)')
      + '" stroke-width="1.1" points="' + pts.join(' ') + '"/>';
  }).join('');

  // 기간 내 최고·최저 마커
  let hi = 0, lo = 0;
  highs.forEach((v, i) => { if (v > highs[hi]) hi = i; });
  lows.forEach((v, i) => { if (v < lows[lo]) lo = i; });
  const nowV = o.now != null ? o.now : rows[n - 1].c;
  const mk = (i, v, isHigh) => {
    const x = xf(i), y = yf(v);
    const pct = (v ? (nowV - v) / v * 100 : null);
    const lab = sqNum(v, o.cur) + (o.cur === 'USD' ? '' : '원')
      + (pct == null ? '' : ' (' + (pct > 0 ? '+' : '') + pct.toFixed(2) + '%, '
        + String(rows[i].d).slice(2) + ')');
    /* 라벨이 잘리지 않게 좌우 끝에서는 안쪽으로 붙인다 */
    const anchor = (x < L + 90) ? 'start' : (x > W - R - 90) ? 'end' : 'middle';
    const dy = isHigh ? -9 : 15;
    return '<g class="sqc-mk ' + (isHigh ? 'is-hi' : 'is-lo') + '">'
      + '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="2.6"/>'
      + '<text x="' + x.toFixed(1) + '" y="' + (y + dy).toFixed(1)
      + '" text-anchor="' + anchor + '">' + escapeHtml((isHigh ? '최고 ' : '최저 ') + lab)
      + '</text></g>';
  };

  // 현재가 오른쪽 축 하이라이트 박스
  const yNow = yf(nowV);
  const nowBox = '<g class="sqc-now">'
    + '<line x1="' + L + '" y1="' + yNow.toFixed(1) + '" x2="' + (W - R)
    + '" y2="' + yNow.toFixed(1) + '"/>'
    + '<rect x="' + (W - R + 2) + '" y="' + (yNow - 9).toFixed(1) + '" width="' + (R - 6)
    + '" height="18" rx="3"/>'
    + '<text x="' + (W - R + (R - 6) / 2 + 2) + '" y="' + (yNow + 4).toFixed(1)
    + '" text-anchor="middle">' + escapeHtml(sqNum(nowV, o.cur)) + '</text></g>';

  // 거래량 패널
  let vol = '';
  if (o.hasVol) {
    const vmax = Math.max(...rows.map((r) => r.v || 0)) || 1;
    const vy = (v) => VB - (VB - VT) * ((v || 0) / vmax);
    vol = '<line class="sqc-grid" x1="' + L + '" y1="' + VB + '" x2="' + (W - R) + '" y2="' + VB + '"/>'
      + '<text class="sqc-ylab" x="' + (L - 7) + '" y="' + (VT + 9) + '">'
      + escapeHtml(vmax.toLocaleString('ko-KR')) + '</text>'
      + '<text class="sqc-vlab" x="' + (L + 2) + '" y="' + (VT - 4) + '">거래량</text>'
      + rows.map((r, i) => {
        const up = (r.o == null) ? true : (r.c >= r.o);
        return '<rect class="sqc-v ' + (up ? 'is-up' : 'is-down') + '" x="'
          + (xf(i) - bw / 2).toFixed(1) + '" y="' + vy(r.v).toFixed(1)
          + '" width="' + bw.toFixed(1) + '" height="' + Math.max(0.6, VB - vy(r.v)).toFixed(1) + '"/>';
      }).join('');
  }

  // x축 라벨 (5개)
  const idx = [0, Math.floor((n - 1) * 0.25), Math.floor((n - 1) * 0.5),
    Math.floor((n - 1) * 0.75), n - 1];
  const xlab = idx.map((i, k) => '<text class="sqc-xlab" x="' + xf(i).toFixed(1) + '" y="' + XL
    + '" text-anchor="' + (k === 0 ? 'start' : k === 4 ? 'end' : 'middle') + '">'
    + escapeHtml(String(rows[i].d).slice(2)) + '</text>').join('');

  const legend = mas.filter((m) => m.vals.some((v) => v != null)).map((m) =>
    '<span class="sqc-lg"><i style="background:' + (SQ_MA_COLORS[m.p] || 'var(--slate)')
    + '"></i>MA' + m.p + '</span>').join('');

  return '<div class="sqc-wrap">'
    + (legend ? '<div class="sqc-legend">' + legend
      + '<span class="sqc-hint">캔들에 마우스를 올리면 시·고·저·종·거래량이 표시됩니다</span></div>' : '')
    + '<svg class="sqc-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img"'
    + ' aria-label="' + escapeHtml((o.label || '') + ' 캔들 차트') + '">'
    + grid + vol + candles + maLines + mk(hi, highs[hi], true) + mk(lo, lows[lo], false)
    + nowBox + xlab
    + '<line class="sqc-cross" x1="0" y1="' + T + '" x2="0" y2="' + (o.hasVol ? VB : PB) + '" style="display:none"/>'
    + '</svg><div class="sqc-tip" hidden></div></div>';
}

/** 캔들 hover — 마우스 x 로 봉 인덱스를 구해 크로스헤어 + 툴팁 */
function wireSqCandle(el, rows, cur) {
  const wrap = el.querySelector('.sqc-wrap');
  if (!wrap || !rows || !rows.length) return;
  const svg = wrap.querySelector('.sqc-svg');
  const tip = wrap.querySelector('.sqc-tip');
  const cross = wrap.querySelector('.sqc-cross');
  const W = 1000, L = 60, R = 74;
  const move = (ev) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const vx = (ev.clientX - rect.left) / rect.width * W;
    const cw = (W - L - R) / rows.length;
    let i = Math.floor((vx - L) / cw);
    if (i < 0) i = 0; if (i > rows.length - 1) i = rows.length - 1;
    const r = rows[i];
    const cx = L + cw * (i + 0.5);
    cross.setAttribute('x1', cx.toFixed(1));
    cross.setAttribute('x2', cx.toFixed(1));
    cross.style.display = '';
    const f = (v) => (v == null ? '—' : sqNum(v, cur));
    tip.innerHTML = '<b>' + escapeHtml(r.d) + '</b>'
      + '<span>시 ' + f(r.o) + '</span><span>고 ' + f(r.h) + '</span>'
      + '<span>저 ' + f(r.l) + '</span><span>종 <b>' + f(r.c) + '</b></span>'
      + (r.v == null ? '' : '<span>량 ' + Number(r.v).toLocaleString('ko-KR') + '</span>');
    tip.hidden = false;
    const px = (cx / W) * rect.width;
    const tw = tip.offsetWidth || 150;
    tip.style.left = Math.max(2, Math.min(rect.width - tw - 2, px - tw / 2)) + 'px';
  };
  svg.addEventListener('mousemove', move);
  svg.addEventListener('touchmove', (e) => { if (e.touches[0]) move(e.touches[0]); });
  const hide = () => { tip.hidden = true; cross.style.display = 'none'; };
  svg.addEventListener('mouseleave', hide);
  svg.addEventListener('touchend', hide);
}

/* ── 종목정보 탭 ───────────────────────────────────────────────────────── */
/** 값이 있는 항목만 낸다. 없는 항목은 '자리'까지 뺀다(빈 칸을 두지 않는다). */
function sqInfoRow(label, val, hint) {
  if (val == null || val === '') return '';
  return '<div class="sqi-r"><span' + (hint ? ' title="' + escapeHtml(hint) + '"' : '') + '>'
    + escapeHtml(label) + '</span><b>' + val + '</b></div>';
}

function sqBigNum(v, cur) {
  if (v == null) return null;
  const a = Math.abs(v);
  if (cur === 'USD') {
    if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
    return '$' + Number(v).toLocaleString('ko-KR');
  }
  if (a >= 1e12) return (v / 1e12).toFixed(2) + '조원';
  if (a >= 1e8) return (v / 1e8).toLocaleString('ko-KR', { maximumFractionDigits: 0 }) + '억원';
  return Number(v).toLocaleString('ko-KR') + '원';
}
function sqPctOf(v) { return (v == null) ? null : (v * 100).toFixed(2) + '%'; }
/** 금액에 통화 단위를 붙인다(원/$). 비율·배수에는 쓰지 않는다. */
function sqUnit(v, cur) {
  if (v == null) return null;
  return (cur === 'USD') ? ('$' + Number(v).toFixed(2)) : (sqNum(v, cur) + '원');
}
function sqMul(v) { return (v == null) ? null : Number(v).toFixed(2) + '배'; }

/** 저가─고가 사이에서 현재가 위치를 바로 보여 준다 */
function sqRangeBar(label, lo, hi, now, cur) {
  if (lo == null || hi == null || now == null || hi <= lo) return '';
  const p = Math.max(0, Math.min(100, (now - lo) / (hi - lo) * 100));
  return '<div class="sqi-bar"><div class="sqi-bar__h">' + escapeHtml(label) + '</div>'
    + '<div class="sqi-bar__t"><span>' + escapeHtml(sqNum(lo, cur)) + '</span>'
    + '<span>' + escapeHtml(sqNum(hi, cur)) + '</span></div>'
    + '<div class="sqi-bar__track"><i style="left:' + p.toFixed(1) + '%"></i></div></div>';
}

function sqInfoHtml(det, row) {
  const p = det.profile;
  if (!p) {
    const why = det.profileError
      ? '종목정보를 불러오지 못했습니다 — ' + det.profileError
      : '종목정보가 아직 수집되지 않았습니다';
    return '<div class="sqi">' + emptyState(why)
      + '<div class="sqi-note">차트와 시세는 정상입니다. 종목정보만 제공처에서 받지 못했습니다.</div></div>';
  }
  const cur = det.currency;
  const id = p.identity || {}, sb = p.summaryBar || {}, va = p.valuation || {}, hd = p.holding || {};
  const now = (det.quote || {}).now != null ? det.quote.now : (row && row.now);

  const head = '<div class="sqi-id">'
    + [det.name, det.market, (det.symbol || '').replace(/\..*$/, '') || det.symbol, id.exchange]
      .filter(Boolean).map(escapeHtml).join(' · ')
    + '</div>'
    + (id.longName ? '<div class="sqi-ln">' + escapeHtml(id.longName) + '</div>' : '')
    + (det.aka ? '<div class="sqi-aka">' + escapeHtml(det.aka) + '</div>' : '');

  const bars = '<div class="sqi-bars">'
    + sqRangeBar('1일 범위', sb.dayLow, sb.dayHigh, now, cur)
    + sqRangeBar('52주 범위', sb.week52Low, sb.week52High, now, cur)
    + '<div class="sqi-kv">'
    + sqInfoRow('시가총액', sqBigNum(sb.marketCap, cur))
    + sqInfoRow('거래량', sb.volume == null ? null : Number(sb.volume).toLocaleString('ko-KR'))
    + sqInfoRow('평균거래량(3개월)', sb.avgVolume == null ? null : Number(sb.avgVolume).toLocaleString('ko-KR'))
    + '</div></div>';

  const about = [
    sqInfoRow('업종', [va && null, id.industry, id.sector].filter(Boolean).map(escapeHtml).join(' · ') || null),
    sqInfoRow('본사', [id.city, id.country].filter(Boolean).map(escapeHtml).join(', ') || null),
    sqInfoRow('대표이사', id.ceo ? escapeHtml(id.ceo) : null),
    sqInfoRow('직원수', id.employees == null ? null : Number(id.employees).toLocaleString('ko-KR') + '명'),
    sqInfoRow('발행주식수', id.shares == null ? null : Number(id.shares).toLocaleString('ko-KR') + '주'),
    sqInfoRow('시세 지연', id.delayMin == null ? null : (id.delayMin === 0 ? '실시간' : id.delayMin + '분 지연')),
    id.website ? '<div class="sqi-r"><span>홈페이지</span><b><a href="' + escapeHtml(id.website)
      + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(id.website.replace(/^https?:\/\//, ''))
      + ' ↗</a></b></div>' : '',
  ].join('');
  const aboutBlock = (about || id.summary)
    ? '<div class="sqi-sec"><div class="sqi-sec__h">기업 개요</div>'
      + (id.summary ? '<p class="sqi-sum">' + escapeHtml(id.summary) + '</p>' : '')
      + (about ? '<div class="sqi-kv sqi-kv--2">' + about + '</div>' : '') + '</div>'
    : '';

  const val = [
    sqInfoRow('PER', sqMul(va.trailingPE)),
    sqInfoRow('PER(예상)', sqMul(va.forwardPE), '향후 12개월 예상 실적 기준'),
    sqInfoRow('PBR', sqMul(va.pbr)),
    sqInfoRow('EPS', va.eps == null ? null : sqUnit(va.eps, cur)),
    sqInfoRow('BPS', va.bps == null ? null : sqUnit(va.bps, cur)),
    sqInfoRow('PSR', sqMul(va.psr)),
    sqInfoRow('배당수익률', sqPctOf(va.dividendYield)),
    sqInfoRow('주당 배당금', va.dividendRate == null ? null : sqUnit(va.dividendRate, cur)),
    sqInfoRow('배당성향', sqPctOf(va.payoutRatio)),
    sqInfoRow('베타', va.beta == null ? null : Number(va.beta).toFixed(2), '시장 대비 변동성(1이면 시장과 동일)'),
    sqInfoRow('ROE', sqPctOf(va.roe)),
    sqInfoRow('영업이익률', sqPctOf(va.operatingMargin)),
    sqInfoRow('매출액', sqBigNum(va.revenue, cur)),
    sqInfoRow('매출성장률', sqPctOf(va.revenueGrowth)),
    sqInfoRow('52주 변동률', sqPctOf(va.change52w)),
    sqInfoRow('50일 평균가', va.ma50 == null ? null : sqUnit(va.ma50, cur)),
  ].join('');
  const valBlock = val
    ? '<div class="sqi-sec"><div class="sqi-sec__h">밸류에이션 · 재무</div>'
      + '<div class="sqi-kv sqi-kv--3">' + val + '</div>'
      + '<div class="sqi-note">일부 지표는 데이터 제공처 사정으로 종목별로 제공 여부가 다릅니다.</div>'
      + '</div>'
    : '';

  const hold = [
    sqInfoRow('기관 보유비중', sqPctOf(hd.heldInstitutions), '보유 지분 비율입니다. 순매수 흐름이 아닙니다.'),
    sqInfoRow('내부자 보유비중', sqPctOf(hd.heldInsiders), '보유 지분 비율입니다. 순매수 흐름이 아닙니다.'),
  ].join('');
  const holdBlock = hold
    ? '<div class="sqi-sec"><div class="sqi-sec__h">지분 보유비중'
      + '<span class="sqi-sec__s">순매수 흐름이 아니라 보유 지분 비율입니다</span></div>'
      + '<div class="sqi-kv sqi-kv--2">' + hold + '</div></div>'
    : '';

  return '<div class="sqi">' + head + bars + aboutBlock + valBlock + holdBlock + '</div>';
}

/** 상세 화면 전체 */
function fxDetailHtml() {
  const st = _fxStage;
  /* 상세 데이터 파일 키: 종목은 그대로, 통화는 cur-USD 꼴 */
  const detKey = (st.kind === 'cur') ? ('cur-' + st.key) : st.key;
  if (!_sqd[detKey] && !_sqdBusy[detKey]) fetchStockDetail(detKey);   // 지연 로드
  const det = (_sqd[detKey] && _sqd[detKey].status === 'ok') ? _sqd[detKey].data : null;
  const detErr = (_sqd[detKey] && _sqd[detKey].status === 'error') ? _sqd[detKey].reason : null;
  const back = '<button type="button" class="fxd-back" data-fxback="1">‹ 목록으로 돌아가기</button>';

  let title, sub, now, chg, pct, cur, extra = '', body = '', color = null, hasVol = false, news = null;
  if (st.kind === 'cur') {
    const card = fxaCardList().find((c) => c.cur === st.key);
    if (!card) {
      return '<div class="fxd">' + back + emptyState('통화 정보를 불러오지 못했습니다') + '</div>';
    }
    title = card.name + ' (' + card.cur + ')';
    sub = '원 / ' + (card.unit || '') + ' · ' + escapeHtml((_fxa && _fxa.rateSource) || 'Frankfurter (ECB 기반)');
    now = card.now; chg = card.change; pct = card.changePct; cur = 'FX'; color = card.color;
    const s = card.stats;
    if (s) {
      extra = '<div class="fxd-sum">'
        + '<div><span>3개월 최고</span><b>' + fxNum(s.high3m) + '</b></div>'
        + '<div><span>3개월 최저</span><b>' + fxNum(s.low3m) + '</b></div>'
        + '<div><span>3개월 평균</span><b>' + fxNum(s.avg3m) + '</b></div>'
        + '<div><span>12개월 범위</span><b>' + fxNum(s.low12m) + ' ~ ' + fxNum(s.high12m) + '</b></div>'
        + '</div>';
    }
  } else {
    const it = sqItem(st.key);
    if (!it) {
      return '<div class="fxd">' + back + emptyState('종목 정보를 불러오지 못했습니다') + '</div>';
    }
    title = it.name + (it.symbol ? ' (' + it.symbol + ')' : '');
    sub = [it.market, it.longName, it.note].filter(Boolean).map(escapeHtml).join(' · ');
    if (it.status === 'unlisted') {
      return '<div class="fxd">' + back
        + '<div class="fxd-head"><div class="fxd-title">' + escapeHtml(title) + '</div>'
        + '<div class="fxd-sub">' + sub + '</div></div>'
        + emptyState('비상장 회사여서 공개 시세가 없습니다') + '</div>';
    }
    if (it.status !== 'ok') {
      return '<div class="fxd">' + back
        + '<div class="fxd-head"><div class="fxd-title">' + escapeHtml(title) + '</div>'
        + '<div class="fxd-sub">' + sub + '</div></div>'
        + emptyState('주가 조회 일시 불가 — ' + (it.reason || '시세를 받지 못했습니다')) + '</div>';
    }
    now = it.now; chg = it.change; pct = it.changePct; cur = it.currency; hasVol = true;
    news = det && det.news;   // 뉴스는 상세 파일에 있다(목록 행에는 없다)
    /* 당일 고/저·거래량은 상세 파일의 종목정보에 있다. 없으면 그 칸을 빼고
       52주 범위·기준시각만 낸다 — 빈 칸으로 자리를 차지하게 두지 않는다. */
    const sb = (det && det.profile && det.profile.summaryBar) || {};
    const cells = [
      ['52주 최고', it.week52High == null ? null : sqNum(it.week52High, cur)],
      ['52주 최저', it.week52Low == null ? null : sqNum(it.week52Low, cur)],
      ['당일 고가', sb.dayHigh == null ? null : sqNum(sb.dayHigh, cur)],
      ['당일 저가', sb.dayLow == null ? null : sqNum(sb.dayLow, cur)],
      ['거래량', sb.volume == null ? null : Number(sb.volume).toLocaleString('ko-KR')],
      ['기준', it.asOf || null],
    ].filter((c) => c[1] != null);
    extra = cells.length
      ? '<div class="fxd-sum">' + cells.map((c) => '<div><span>' + escapeHtml(c[0])
        + '</span><b>' + escapeHtml(String(c[1])) + '</b></div>').join('') + '</div>'
      : '';
    if (it.aka) extra += '<div class="fxd-aka">' + escapeHtml(it.aka) + '</div>';
    if (it.quoteWarning) {
      extra += '<div class="fxd-warn">' + escapeHtml(it.quoteWarning)
        + ' — 이 종목의 등락률은 확인이 필요합니다.</div>';
    }
  }

  /* ── 탭: 차트 / 종목정보 ─────────────────────────────────────────────
     ★ 종목정보는 quoteSummary(crumb 필요)에서 온다. 그게 막히면 profile 이
       없으므로 탭 자체를 내지 않는다 — 눌러 봤더니 빈 화면인 탭을 두지 않는다.
       차트는 무인증 엔드포인트라 그대로 동작한다. */
  const hasInfo = !!(det && det.profile);
  if (_fxdTab === 'info' && !hasInfo) _fxdTab = 'chart';
  const tabs = hasInfo
    ? '<div class="fxd-tabs">'
      + ['chart', 'info'].map((t) => '<button type="button" class="fxd-tab'
        + (_fxdTab === t ? ' is-on' : '') + '" data-fxdtab="' + t + '">'
        + (t === 'chart' ? '차트' : '종목정보') + '</button>').join('')
      + '</div>'
    : '';

  let main = '';
  if (_fxdTab === 'info') {
    main = sqInfoHtml(det, st.kind === 'stock' ? sqItem(st.key) : null);
  } else if (det) {
    const cRanges = det.ranges || [];
    if (!cRanges.some((r) => r.key === _fxdCandle)) _fxdCandle = (cRanges[0] || {}).key || '1d';
    const rdef = cRanges.find((r) => r.key === _fxdCandle) || {};
    const rows = sqCandleRows(det, _fxdCandle);
    const chips = '<div class="icis-years fxd-ranges">' + cRanges.map((r) =>
      '<button class="icis-year fxd-range' + (r.key === _fxdCandle ? ' is-active' : '') + '"'
      + ' data-fxdcandle="' + escapeHtml(r.key) + '">' + escapeHtml(r.label) + '</button>').join('')
      + '<span class="fx-curhint">' + escapeHtml(rdef.sub || '') + '</span></div>';
    /* 환율은 거래량이 없다(FX 는 거래량 개념이 없어 전부 0) — 패널을 만들지 않는다 */
    const hasVolPanel = (st.kind === 'stock') && rows.some((r) => r.v);
    main = chips + sqCandleSvg(rows, {
      cur: cur, now: now, hasVol: hasVolPanel, maPeriods: det.maPeriods, label: title,
    })
      + (det.sourceNote ? '<div class="sqc-src">' + escapeHtml(det.sourceNote) + '</div>' : '');
  } else if (detErr) {
    main = emptyState('차트를 불러오지 못했습니다 — ' + detErr);
  } else {
    main = '<div class="sqc-load">차트를 불러오는 중…</div>';
  }

  const tone = sqTone(pct);
  body = '<div class="fxd-head">'
    + '<div><div class="fxd-title">' + escapeHtml(title) + '</div>'
    + '<div class="fxd-sub">' + sub + '</div></div></div>'
    + '<div class="fxd-price">'
    + '<span class="fxd-now">' + (st.kind === 'cur' ? fxNum(now) : sqNum(now, cur))
    + '<u>' + (st.kind === 'cur' ? '원' : (cur === 'USD' ? '$' : '원')) + '</u></span>'
    + '<span class="fxd-chg ' + tone + '">' + sqArrow(pct) + ' '
    + (st.kind === 'cur' ? fxNum(chg == null ? null : Math.abs(chg)) : sqNum(Math.abs(chg == null ? 0 : chg), cur))
    + ' <b>' + sqPct(pct) + '</b> <em>전일대비</em></span></div>'
    + extra + tabs + main
    + (_fxdTab === 'chart'
      ? fxdTableHtml(fxdDailyPoints(st), cur, hasVol)
        + (news ? fxdNewsHtml(news) : '')
        + (st.kind === 'cur' ? fxaMacroHtml() + fxaAnalysisHtml() : '')
      : '');

  return '<div class="fxd">' + back + body + fxaFootnote(st.kind) + '</div>';
}

/** 목록/상세 어디서든 쓰는 클릭 위임 */
function wireFxStage(el) {
  el.addEventListener('click', (e) => {
    const back = e.target.closest('[data-fxback]');
    if (back) { _fxStage = null; _fxdRange = null; _fxdTab = 'chart'; renderFx(); return; }
    const rg = e.target.closest('[data-fxdrange]');
    if (rg) { _fxdRange = rg.dataset.fxdrange; renderFx(); return; }
    const ck = e.target.closest('[data-fxdcandle]');
    if (ck) { _fxdCandle = ck.dataset.fxdcandle; renderFx(); return; }
    const tb = e.target.closest('[data-fxdtab]');
    if (tb) { _fxdTab = tb.dataset.fxdtab; renderFx(); return; }
    const card = e.target.closest('[data-fxcur]');
    if (card) { _fxStage = { kind: 'cur', key: card.dataset.fxcur }; _fxdRange = null; _fxdTab = 'chart'; renderFx(); return; }
    const row = e.target.closest('[data-sqkey]');
    if (row) { _fxStage = { kind: 'stock', key: row.dataset.sqkey }; _fxdRange = null; _fxdTab = 'chart'; renderFx(); }
  });
  /* 키보드 접근성 — 카드·행이 role=button 이므로 Enter/Space 도 받는다 */
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest('[data-fxcur],[data-sqkey],[data-fxback],[data-fxdrange],'
      + '[data-fxdcandle],[data-fxdtab]');
    if (!t) return;
    e.preventDefault();
    t.click();
  });
}

/** 환율 섹션 렌더: 1단계(목록) 또는 2단계(상세) */
function renderFx() {
  const elx = document.getElementById('body-fx');
  if (elx && _fxStage) {
    elx.innerHTML = fxDetailHtml();
    wireFxStage(elx);
    /* 캔들 hover(시·고·저·종·거래량 툴팁) — 그려진 뒤에 붙인다 */
    const dk = (_fxStage.kind === 'cur') ? ('cur-' + _fxStage.key) : _fxStage.key;
    const d = (_sqd[dk] && _sqd[dk].status === 'ok') ? _sqd[dk].data : null;
    if (d && _fxdTab === 'chart') {
      const it = (_fxStage.kind === 'stock') ? sqItem(_fxStage.key) : null;
      wireSqCandle(elx, sqCandleRows(d, _fxdCandle), it ? it.currency : d.currency);
    }
    return;
  }
  renderFxList();
}

/** 1단계 목록: 통화 카드 + 경쟁사 주가 리스트 + 각주 */
function renderFxList() {
  const el = document.getElementById('body-fx');
  if (!el) return;
  const note = '<div class="fx-note">원/달러·원/유로·원/엔 시세. 수입 원자재·설비 결제 시 원가 부담을 가늠할 수 있습니다.</div>';
  /* ★ 카드는 _fxa(커밋된 JSON) 또는 _fx(실시간) 중 있는 쪽으로 만든다.
     둘 다 없을 때만 비운다 — 한 소스가 없다고 섹션 전체가 조용히 비면 안 된다. */
  const cardsHtml = fxaCardsHtml();
  if (!cardsHtml && !fxSeries()) {
    el.innerHTML = emptyState('환율 데이터 준비중') + note;
    return;
  }

  // 1) 상단: 주요 통화 현황 카드 (현재가 · 전일대비 · 스파크라인 · 배지)
  const table = cardsHtml;

  /* 1단계(목록) 흐름: 통화 카드 3장 → 경쟁사 주가 리스트 → 하단 각주.
     ★ AI 해석과 거시지표는 통화 상세(2단계)로 옮겼다 — 목록은 훑어보는
       화면이라 긴 해설이 올라오면 리스트가 묻힌다.
     ★★ '원화 환율 추이' 비교 차트(통화 칩·기간 칩·리포트 분석 버튼)는
       걷어냈다. 통화 상세(2단계)에서 캔들 차트로 같은 추이를 보므로 중복이었고,
       목록은 카드 3장의 스파크라인만으로 충분하다. 캡션에 있던 기준일·환율
       출처는 통화 상세 하단 각주(fxaFootnote('cur'))로 옮겼다.
       ※ Frankfurter 시계열 수집·fxSeries()는 상세 화면이 계속 쓰므로 그대로 둔다. */
  _fxChart = null;   // 목록에 추이 차트가 없으니 hover 캐시도 비워 둔다

  el.innerHTML = `
    ${table}
    ${note}
    ${sqListHtml()}
    ${fxaFootnote('list')}`;

  wireFxStage(el);   // 통화 카드·주가 행 클릭 → 2단계 상세로
}

/* ── 환율 · 리포트 분석 ───────────────────────────────────────────────────
   ★ AI/LLM 을 쓰지 않는다. 문장은 템플릿이고 숫자는 전부 받아둔 시세에서 계산한다.
     외부 호출이 없으므로 비용도 없다.
   ★★ 원인은 지어내지 않는다. '연준 금리', '무역수지' 같은 해설은 이 데이터에
     없다. 서술하는 것은 오직 숫자 자체의 변화뿐이다 — 전일 대비 · 기간 등락 ·
     최고/최저 · 평균 · 통화 간 변동폭 비교.
   ★ 고정값이 없다. 지금 고른 통화(_fxCur)와 기간(_fxMonths)에서 매번 계산한다. */
let _fxReport = false;      // 리포트 펼침 상태

const FXR_DEF = '환율이란 자국 통화와 외국 통화 간의 교환 비율을 뜻하며, '
  + '원/달러 환율이 오르면 원화 가치가 하락(달러 대비 원화 약세)했다는 의미입니다.';

/* |변동률|을 말로 옮기는 유일한 근거표. 사람 감각으로 '소폭'을 쓰지 않는다.
   경계값을 코드에 적어 두어 나중에 왜 그렇게 썼는지 확인할 수 있게 한다. */
const FXR_BANDS = [
  { lim: 0.3, word: '소폭 ' },
  { lim: 1.0, word: '' },
  { lim: Infinity, word: '큰 폭으로 ' },
];
function fxrMag(pct) {
  const a = Math.abs(pct == null ? 0 : pct);
  return FXR_BANDS.filter((b) => a < b.lim)[0].word;
}

function fxrWon(v) { return (v == null) ? '—' : fxNum(v) + '원'; }
function fxrSigned(v) {
  if (v == null) return '—';
  return (v > 0 ? '+' : v < 0 ? '-' : '') + fxNum(Math.abs(v)) + '원';
}
function fxrPct(v) { return (v == null) ? '—' : (v > 0 ? '+' : '') + v.toFixed(2) + '%'; }
function fxrDay(cur) {
  return ((_fx && _fx.rows) || []).filter((x) => x.cur === cur)[0] || null;
}
/** 전일 대비 변동률(%) — prev 가 없으면 null */
function fxrDayPct(r) {
  if (!r || r.change == null || !r.prev) return null;
  return Math.round((r.change / r.prev) * 10000) / 100;
}

/** 조회 창 안의 통화별 지표. 값이 하나도 없으면 n=0 으로 남긴다. */
function fxrStats(cur, sl) {
  const m = FX_META[cur];
  const pts = [];
  (sl.dates || []).forEach((d, i) => {
    const v = sl[cur] ? sl[cur][i] : null;
    if (v != null) pts.push({ d: d, v: v });
  });
  const base = { cur: cur, label: m.label, name: m.name, color: m.color, n: pts.length };
  if (!pts.length) return base;
  const vals = pts.map((x) => x.v);
  const mx = Math.max.apply(null, vals), mn = Math.min.apply(null, vals);
  const first = pts[0], last = pts[pts.length - 1];
  return Object.assign(base, {
    pts: pts, first: first, last: last,
    hi: pts.filter((x) => x.v === mx)[0],
    lo: pts.filter((x) => x.v === mn)[0],
    avg: Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 100) / 100,
    chg: Math.round((last.v - first.v) * 100) / 100,
    pct: first.v ? Math.round(((last.v - first.v) / first.v) * 10000) / 100 : null,
  });
}

/** 리포트가 쓸 값 묶음. 통화·기간이 안 골라졌거나 값이 없으면 null */
function fxrCtx() {
  if (!_fx || !fxSel().length || !_fxMonths) return null;
  const sl = fxSlice(_fxMonths);
  if (!sl.dates || !sl.dates.length) return null;
  /* ★★ 지금 화면에서 고른 통화만 다룬다.
     예전에는 FX_CURS(3통화)를 통째로 계산해, USD 하나만 골라도 리포트에
     EUR·JPY 비교가 섞여 나왔다. 고른 것과 읽는 것이 어긋나던 원인이다. */
  const drawCurs = fxSel();
  const st = drawCurs.map((c) => fxrStats(c, sl));
  const live = st.filter((x) => x.n);
  if (!live.length) return null;
  const headCur = drawCurs[0];          // 단일이면 그 통화, '전체'면 첫 번째(USD)
  return {
    sl: sl, st: st, live: live, headCur: headCur, drawCurs: drawCurs,
    months: _fxMonths, isAll: drawCurs.length === FX_CURS.length,
    multi: drawCurs.length > 1,         // 통화가 둘 이상일 때만 '비교'를 말한다
    span: sl.dates[0] + ' ~ ' + sl.dates[sl.dates.length - 1],
    days: sl.dates.length,
    head: st.filter((x) => x.cur === headCur)[0],
  };
}

/** 통화별 지표 표 — '고른 통화'만 담는다(고른 게 하나면 한 줄). */
function fxrTable(c) {
  const row = (x) => {
    // 표에 들어오는 것 자체가 고른 통화뿐이라 굵게/보통을 나눌 이유가 없다.
    const nameCell = '<td class="oc-td-p"><span class="oc-swatch" style="background:'
      + x.color + '"></span><b>' + escapeHtml(x.label) + ' '
      + escapeHtml(x.name) + '</b></td>';
    if (!x.n) return '<tr>' + nameCell + '<td class="oc-num" colspan="6">이 기간 값 없음</td></tr>';
    const d = fxrDay(x.cur), dp = fxrDayPct(d);
    const dCls = (d && d.change != null) ? (d.change > 0 ? ' oc-up' : (d.change < 0 ? ' oc-down' : '')) : '';
    const pCls = x.pct == null ? '' : (x.pct > 0 ? ' oc-up' : (x.pct < 0 ? ' oc-down' : ''));
    return '<tr>' + nameCell
      + '<td class="oc-num">' + fxrWon(x.last.v) + '</td>'
      + '<td class="oc-num' + pCls + '">' + fxrSigned(x.chg)
      + '<span class="or-when">' + escapeHtml(fxrPct(x.pct)) + '</span></td>'
      + '<td class="oc-num"><span class="or-hi">' + fxrWon(x.hi.v) + '</span>'
      + '<span class="or-when">' + escapeHtml(x.hi.d) + '</span></td>'
      + '<td class="oc-num"><span class="or-lo">' + fxrWon(x.lo.v) + '</span>'
      + '<span class="or-when">' + escapeHtml(x.lo.d) + '</span></td>'
      + '<td class="oc-num">' + fxrWon(x.avg) + '</td>'
      + '<td class="oc-num' + dCls + '">' + (d ? fxrSigned(d.change) : '—')
      + '<span class="or-when">' + escapeHtml(fxrPct(dp)) + '</span></td></tr>';
  };
  return '<div class="oc-tablewrap"><table class="oc-table or-tbl"><thead><tr>'
    + '<th class="oc-th-p">통화</th><th>최근값</th><th>기간 등락</th>'
    + '<th>최고</th><th>최저</th><th>평균</th><th>참고 · 전일 대비</th>'
    + '</tr></thead><tbody>' + c.st.map(row).join('') + '</tbody></table></div>';
}

/** 변동폭 순위 — 기간 등락률 절댓값 기준. 값 없는 통화는 순위에서 뺀다. */
function fxrRankHtml(c) {
  const rank = c.live.filter((x) => x.pct != null)
    .slice().sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  if (!rank.length) return '';
  return '<div class="srr-stats">' + rank.map((x, i) => {
    const cls = x.pct > 0 ? ' srr-up' : (x.pct < 0 ? ' srr-down' : ' srr-flat');
    return '<div class="srr-stat"><span class="gs-k">' + (i + 1) + '위 '
      + escapeHtml(x.label) + '</span>'
      + '<span class="gs-v' + cls + '">' + escapeHtml(fxrPct(x.pct)) + '</span>'
      + '<span class="srr-sub">' + escapeHtml(fxrSigned(x.chg)) + '</span></div>';
  }).join('') + '</div>';
}

/** 보조 설명 문장. 근거 없는 문장은 아예 넣지 않는다. */
function fxrSubs(c) {
  const h = c.head, out = [];
  const unit = (h.cur === 'JPY') ? ' (100엔 기준)' : '';
  if (h.n) {
    out.push('조회 기간(' + c.months + '개월 · ' + c.span + ') 안에서 '
      + h.label + unit + '는 최고 ' + fxrWon(h.hi.v) + '(' + h.hi.d + '), '
      + '최저 ' + fxrWon(h.lo.v) + '(' + h.lo.d + ')입니다.');
    out.push('같은 기간 평균은 ' + fxrWon(h.avg) + '이고, 값이 있는 날은 '
      + h.n + '일입니다.');
    const diff = Math.round((h.last.v - h.avg) * 100) / 100;
    out.push('최근값은 기간 평균보다 ' + fxrSigned(diff) + ' '
      + (diff > 0 ? '높은' : (diff < 0 ? '낮은' : '같은')) + ' 수준입니다.');
  }
  /* ★ 통화 비교는 '둘 이상 골랐을 때'만 말한다.
     하나만 골랐는데 다른 통화를 끌어오면, 고른 조건과 읽는 내용이 어긋난다. */
  if (c.multi) {
    const rank = c.live.filter((x) => x.pct != null)
      .slice().sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    if (rank.length >= 2) {
      const top = rank[0], bot = rank[rank.length - 1];
      out.push('고른 ' + c.drawCurs.length + '개 통화 가운데 이번 기간 원화 대비 '
        + '변동폭이 가장 큰 통화는 ' + top.label + '(' + fxrPct(top.pct) + '), '
        + '가장 작은 통화는 ' + bot.label + '(' + fxrPct(bot.pct) + ')입니다.');
    }
  }
  /* ★ 전일 대비는 시간 기준이 달라 헷갈리기 쉽다. 문장 앞에 '참고'를 붙여
     기간 기준 문장들과 확실히 갈라 놓는다. */
  const d = fxrDay(h.cur), dp = fxrDayPct(d);
  if (d && d.change != null) {
    const w = d.change > 0 ? '상승' : (d.change < 0 ? '하락' : '보합');
    out.push('참고 · 전일 대비(하루 기준)로는 ' + h.label + '가 '
      + fxrSigned(d.change) + '(' + fxrPct(dp) + ') ' + w + '했습니다. '
      + '위 문장들은 모두 조회 기간(' + c.months + '개월) 기준입니다.');
  }
  return out;
}

/** 총 내용 정리 — 맨 앞이 한줄평이다. 모두 계산값으로만 만든다. */
function fxrSummary(c) {
  const out = [];
  /* ① 한줄평 — '조회 기간' 기준으로 말한다.
     ★★ 예전에는 전일 대비(하루)로 한줄평을 쓰고 바로 다음 문장은 3개월을 말해
       시간 기준이 섞였다. 헤드라인·한줄평·보조 문장을 모두 조회 기간으로 맞춘다.
     ★★ 그리고 고른 통화만 센다 — 예전에는 FX_CURS(3통화)를 통째로 셌다. */
  const per = c.live.filter((x) => x.pct != null);
  if (per.length) {
    const up = per.filter((x) => x.chg > 0).length;
    const dn = per.filter((x) => x.chg < 0).length;
    const fl = per.length - up - dn;
    const mv = per.slice().sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))[0];
    const mag = fxrMag(mv.pct);          // 가장 큰 변동폭의 등급
    /* ★ '소폭'을 어디에 붙이느냐가 뜻을 바꾼다.
       고른 통화가 모두 같은 방향이면 '가장 큰 변동폭이 소폭' = '모두 소폭'
       이므로 방향 동사에 붙여도 참이다. 방향이 섞였을 때는 그렇게 말할 수 없으니
       가장 많이 움직인 통화 쪽에만 붙인다. */
    const base = '조회 기간(' + c.months + '개월) 동안 ';
    let dir, magOnMover = true;
    if (!c.multi) {                       // 통화 하나 — 비교하지 않고 그 통화만 말한다
      const w = mv.chg > 0 ? '상승' : (mv.chg < 0 ? '하락' : '보합');
      out.push(mv.label + '는 ' + base + fxrSigned(mv.chg) + '('
        + fxrPct(mv.pct) + ') ' + mag + w + '했습니다.');
    } else {
      if (dn === per.length) { dir = '고른 ' + per.length + '개 통화 모두 ' + base + mag + '하락했으며'; magOnMover = false; }
      else if (up === per.length) { dir = '고른 ' + per.length + '개 통화 모두 ' + base + mag + '상승했으며'; magOnMover = false; }
      else if (fl === per.length) { dir = '고른 ' + per.length + '개 통화 모두 ' + base + '거의 움직이지 않았으며'; magOnMover = false; }
      else {
        const parts = [];
        if (up) parts.push(up + '개 통화가 상승');
        if (dn) parts.push(dn + '개가 하락');
        if (fl) parts.push(fl + '개가 보합');
        dir = base + parts.join('하고 ') + '했으며';
      }
      const tail = '변동폭이 가장 큰 통화는 ' + mv.label
        + '(' + fxrSigned(mv.chg) + ', ' + fxrPct(mv.pct) + ')';
      out.push('최근 환율은 ' + dir + ', ' + tail
        + (magOnMover ? '로 ' + mag + '움직였습니다.' : '입니다.'));
    }
  }
  // ② 기간 관점 — 헤드라인 통화의 경로
  const h = c.head;
  if (h.n && h.pct != null) {
    const w = h.chg > 0 ? '올랐고' : (h.chg < 0 ? '내렸고' : '보합이었고');
    const lastWon = fxrWon(h.last.v);   // '…원' 은 받침이 있어 '으로'가 맞다
    out.push(h.label + '는 조회한 ' + c.months + '개월 동안 '
      + fxrWon(h.first.v) + '에서 ' + lastWon + gsJosa(lastWon, '으로', '로') + ' '
      + fxrSigned(h.chg) + '(' + fxrPct(h.pct) + ') ' + w
      + ' 최고 ' + fxrWon(h.hi.v) + '과 최저 ' + fxrWon(h.lo.v) + ' 사이에서 움직였습니다.');
  }
  // ③ 원인은 쓰지 않는다 — 이 데이터로 알 수 없다는 사실만 남긴다.
  out.push('환율이 왜 그렇게 움직였는지는 이 시세 데이터만으로 알 수 없어 적지 않았습니다. '
    + '위 문장은 모두 조회 기간(' + c.months + '개월) 기준이며, 수치는 같은 원본 시세에서 '
    + '계산한 값입니다.');
  return out;
}

/** 추이 그래프 — 핵심 지점만 라벨. 단일 통화는 최고·최저·최근값,
    '전체'는 선이 셋이라 각 통화의 최근값만 찍는다(최고·최저는 위 표에 있다). */
function fxrChart(c) {
  const dates = c.sl.dates, n = dates.length;
  const draw = c.st.filter((x) => x.n && c.drawCurs.indexOf(x.cur) >= 0);
  if (n < 2 || !draw.length) return '<div class="chart-empty">추이를 그릴 값이 부족합니다.</div>';
  const all = [];
  draw.forEach((x) => x.pts.forEach((p) => all.push(p.v)));
  let ymin = Math.min.apply(null, all), ymax = Math.max.apply(null, all);
  const pad = (ymax - ymin) * 0.22 || 5;
  ymin -= pad; ymax += pad;

  const W = VIZ_W, H = 200, padL = 58, padR = 30, padT = 26, padB = 32;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / ((ymax - ymin) || 1)) * plotH;
  const idxOf = {};
  dates.forEach((d, i) => { idxOf[d] = i; });

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>`
      + `<text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${fxNum(val)}</text>`;
  }).join('');

  const xlab = orTickIdx(n, 6).map((i) => {
    const anchor = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 18).toFixed(1)}" text-anchor="${anchor}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(dates[i].slice(2).replace(/-/g, '.'))}</text>`;
  }).join('');

  const lines = draw.map((x) => {
    const pts = x.pts.map((p) => X(idxOf[p.d]).toFixed(1) + ',' + Y(p.v).toFixed(1)).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${x.color}" stroke-width="1.8" stroke-linejoin="round"/>`;
  }).join('');

  // 라벨 — 값 위/아래로 나눠 겹침을 피한다(최고는 위, 최저는 아래).
  const mark = (p, color, txt, up) => {
    const x = X(idxOf[p.d]), y = Y(p.v);
    const anchor = x > padL + plotW - 60 ? 'end' : (x < padL + 60 ? 'start' : 'middle');
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.4" fill="${color}" stroke="var(--card)" stroke-width="1.6"/>`
      + `<text x="${x.toFixed(1)}" y="${(y + (up ? -9 : 15)).toFixed(1)}" text-anchor="${anchor}" font-size="10" font-weight="800"`
      + ` paint-order="stroke" stroke="var(--card)" stroke-width="3" fill="var(--ink)">${escapeHtml(txt)}</text>`;
  };
  let marks = '';
  if (c.drawCurs.length === 1) {
    const x = draw[0];
    marks += mark(x.hi, x.color, '최고 ' + fxNum(x.hi.v), true);
    marks += mark(x.lo, x.color, '최저 ' + fxNum(x.lo.v), false);
    marks += mark(x.last, x.color, '최근 ' + fxNum(x.last.v), true);
  } else {
    draw.forEach((x) => { marks += mark(x.last, x.color, x.label + ' ' + fxNum(x.last.v), true); });
  }

  const legend = (c.drawCurs.length > 1)
    ? '<div class="srr-legend">' + draw.map((x) => '<span class="srr-lg">'
      + '<i style="background:' + x.color + '"></i>' + escapeHtml(x.label) + '</span>').join('')
      + '</div>' : '';

  return `<svg class="srr-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img"`
    + ' aria-label="환율 추이">' + grid + xlab + lines + marks
    + `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/></svg>`
    + legend;
}

/** 리포트 본문. 버튼을 누르기 전에는 호출되지 않는다. */
function fxrReportHtml() {
  const c = fxrCtx();
  if (!c) return '<div class="srr"><div class="chart-empty">리포트를 만들 시세가 없습니다.</div></div>';
  const h = c.head;
  const d = fxrDay(h.cur), dp = fxrDayPct(d);
  /* ★★ 헤드라인은 '조회 기간' 변화다(전일 대비 아님).
     한 리포트 안에서 시간 기준이 섞이지 않도록, 전일 대비는 아래 줄에
     '참고'라고 못 박아 따로 뺀다. */
  const dir = (h.chg == null) ? 'flat' : (h.chg > 0 ? 'up' : (h.chg < 0 ? 'down' : 'flat'));
  const arrow = dir === 'up' ? '▲' : (dir === 'down' ? '▼' : '—');
  /* 조회 조건에 쓸 통화 이름 — 고른 것을 모두 적는다.
     셋 다면 '전체', 하나면 이름까지, 둘이면 코드로 나열한다. */
  const curLabel = c.isAll
    ? '전체(' + c.drawCurs.join('·') + ')'
    : (c.multi ? c.drawCurs.map((x) => FX_META[x].label).join(' · ')
      : h.name + '(' + h.label + ')');
  const dDir = (!d || d.change == null) ? 'flat' : (d.change > 0 ? 'up' : (d.change < 0 ? 'down' : 'flat'));
  const dArrow = dDir === 'up' ? '▲' : (dDir === 'down' ? '▼' : '—');

  const hero = '<div class="srr-hero">'
    + '<div class="srr-hero__when">' + escapeHtml(h.name + '(' + h.label + ')')
    + (h.cur === 'JPY' ? ' · 100엔 기준' : '')
    + (c.multi ? ' · 고른 ' + c.drawCurs.length + '개 통화 중 기준 통화' : '')
    + (fxAsOfDate() ? ' · 기준일 ' + escapeHtml(fxAsOfDate()) : '') + '</div>'
    + '<div class="srr-hero__row">'
    + '<span class="srr-hero__v">' + escapeHtml(fxNum(h.last.v)) + '</span>'
    + '<span class="srr-hero__unit">원</span>'
    + '<span class="srr-hero__d srr-' + dir + '">' + arrow + ' '
    + escapeHtml(h.chg == null ? '—' : fxNum(Math.abs(h.chg)) + '원')
    + (h.pct != null ? ' (' + escapeHtml(fxrPct(h.pct)) + ')' : '')
    + '<span class="srr-hero__vs">조회 기간(' + c.months + '개월) 대비</span></span>'
    + '</div>'
    + '<div class="fxr-daily">참고 · 전일 대비 <b class="srr-' + dDir + '">' + dArrow + ' '
    + escapeHtml(d && d.change != null ? fxNum(Math.abs(d.change)) + '원' : '—')
    + (dp != null ? ' (' + escapeHtml(fxrPct(dp)) + ')' : '') + '</b>'
    + ' <span class="fxr-daily__s">— 하루 기준이라 위 수치와 기간이 다릅니다</span></div>'
    + '</div>';

  const subs = fxrSubs(c).map((t) => '<p class="srr-p">' + escapeHtml(t) + '</p>').join('');

  return '<div class="srr">'
    + '<div class="srr-head">리포트 분석 <span class="srr-scope">'
    + escapeHtml(curLabel + ' · ' + c.months + '개월 · ' + c.days + '일 관측') + '</span></div>'
    + '<p class="srr-cond"><b>현재 조회 조건</b> · 통화 ' + escapeHtml(curLabel)
    + ' · 기간 최근 ' + c.months + '개월(' + escapeHtml(c.span) + ')'
    + ' · 서술 기준 조회 기간</p>'
    + '<p class="srr-def">' + escapeHtml(FXR_DEF) + '</p>'
    + hero + subs
    + '<h4 class="srr-h">' + (c.multi
      ? '통화별 지표 (' + escapeHtml(c.drawCurs.join(' · ')) + ' 비교)'
      : escapeHtml(h.label) + ' 지표') + '</h4>'
    + fxrTable(c)
    // 순위는 견줄 대상이 둘 이상일 때만 낸다
    + (c.multi ? '<h4 class="srr-h">기간 변동폭 순위 (원화 대비)</h4>' + fxrRankHtml(c) : '')
    + '<h4 class="srr-h">추이</h4><div class="srr-chart">' + fxrChart(c) + '</div>'
    + '<div class="srr-sum"><div class="srr-sum__h">총 내용 정리</div>'
    + fxrSummary(c).map((t) => '<p class="srr-sum__p">' + escapeHtml(t) + '</p>').join('')
    + '</div></div>';
}

/** series를 최근 N개월로 슬라이스 */
/** 추이 시계열. 실시간 수집(_fx)이 먼저고, 없으면 커밋된 fx-analysis.json 을 쓴다.
 *  ★ 한쪽이 없다고 차트가 비지 않게 한다 — 두 소스 모두 같은 모양(dates + 통화별 배열)이다. */
function fxSeries() {
  const a = _fx && _fx.series;
  if (a && Array.isArray(a.dates) && a.dates.length) return a;
  const b = _fxa && _fxa.series;
  if (b && Array.isArray(b.dates) && b.dates.length) return b;
  return null;
}

function fxSlice(months) {
  const empty = { dates: [], USD: [], EUR: [], JPY: [] };
  const s = fxSeries();
  if (!s || !Array.isArray(s.dates) || !s.dates.length) return empty;
  const dates = s.dates;
  const last = new Date(dates[dates.length - 1] + 'T00:00:00');
  const cutoff = new Date(last); cutoff.setMonth(cutoff.getMonth() - months);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const idx = dates.map((d, i) => (d >= cutoffStr ? i : -1)).filter((i) => i >= 0);
  const pick = (arr) => (Array.isArray(arr) ? idx.map((i) => arr[i]) : idx.map(() => null));
  return { dates: idx.map((i) => dates[i]), USD: pick(s.USD), EUR: pick(s.EUR), JPY: pick(s.JPY) };
}

/** 원화 추이 선그래프 — cur='all'이면 세 통화 동시(범례 O), 아니면 단일(라벨).
 *  Y축은 표시 통화들의 min/max에 여유를 준 auto 범위(0부터 시작 안 함). */
function buildFxChart(slice, cur) {
  const dates = slice.dates, n = dates.length;
  if (!n) { _fxChart = null; return '<div class="chart-empty">추이 데이터가 없습니다.</div>'; }
  // cur 은 통화 배열(예 ['USD','EUR']). 'all'/단일 문자열도 그대로 받는다.
  const curList = Array.isArray(cur) ? cur : (cur === 'all' ? FX_CURS : [cur]);
  const isAll = curList.length > 1;      // 둘 이상이면 범례를 붙인다
  const series = curList.map((c) => ({ key: c, color: FX_META[c].color, values: slice[c] || [] }))
    .filter((sr) => sr.values.some((v) => v != null));
  if (!series.length) { _fxChart = null; return '<div class="chart-empty">추이 데이터가 없습니다.</div>'; }

  // Y축: 통화별 자릿수가 달라 고정 금지 → 데이터 min/max 기준 + 여유(변동이 평평해지지 않게)
  const all = series.flatMap((sr) => sr.values).filter((v) => v != null);
  let ymin = Math.min(...all), ymax = Math.max(...all);
  if (ymin === ymax) { const d = Math.abs(ymin) * 0.05 || 1; ymin -= d; ymax += d; }
  const yp = (ymax - ymin) * 0.14 || 10; ymin -= yp; ymax += yp;

  const W = VIZ_W, H = VIZ_H, padL = 46, padR = 16, padT = VIZ_PAD_T, padB = VIZ_PAD_B;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => (n === 1 ? padL + plotW / 2 : padL + (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - ymin) / (ymax - ymin || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = ymin + (ymax - ymin) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>
      <text x="${padL - 6}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${Math.round(val).toLocaleString('ko-KR')}</text>`;
  }).join('');

  const xticks = vizTickIdx(n, plotW).map((i) => {
    const a = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 15).toFixed(1)}" text-anchor="${a}" font-size="${VIZ_FS_AXIS}" fill="var(--muted)">${escapeHtml(dates[i].slice(0, 7))}</text>`;
  }).join('');

  const lines = series.map((sr) => {
    let path = '', pen = false;
    sr.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      const x = X(i), y = Y(v);
      path += `${pen ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)} `; pen = true;
    });
    return path ? `<path d="${path.trim()}" fill="none" stroke="${sr.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>` : '';
  }).join('');

  // 헤더: 전체=범례(3개), 단일=통화 라벨
  let header, aria;
  if (isAll) {
    header = `<div class="viz-legend">${series.map((sr) => `<span class="viz-legend__item"><span class="viz-legend__swatch" style="background:${sr.color}"></span>${escapeHtml(FX_META[sr.key].name)}(${sr.key})</span>`).join('')}</div>`;
    aria = '원화 환율 추이 (USD·EUR·JPY)';
  } else {
    const m = FX_META[cur] || { color: 'var(--slate)', name: cur, label: cur };
    header = `<div class="fx-series-label"><span class="viz-legend__swatch" style="background:${m.color}"></span>${escapeHtml(m.name)}(${escapeHtml(m.label)})<span class="fx-series-unit"> · 원${cur === 'JPY' ? ' (100엔)' : ''}</span></div>`;
    aria = `${m.name} 원화 추이`;
  }
  _fxChart = { dates, series, geom: { X, Y, n, W, padL }, cur };

  return `${header}
    <svg class="viz-svg fx-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${escapeHtml(aria)}">
      ${grid}${xticks}${lines}
      <line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>
      <line class="fx-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>
      <g class="fx-dots"></g>
      <rect class="fx-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>
    </svg>`;
}

/** 추이 차트 크로스헤어 + 툴팁 (날짜 · 통화 · 값) */
function wireFxInteraction() {
  const fig = document.querySelector('#body-fx .fx-figure');
  const tip = document.getElementById('fxTooltip');
  if (!fig || !tip || !_fxChart) return;
  const svg = fig.querySelector('.fx-svg');
  if (!svg) return;
  const overlay = svg.querySelector('.fx-overlay');
  const cross = svg.querySelector('.fx-cross');
  const dots = svg.querySelector('.fx-dots');
  const c = _fxChart, g = c.geom;
  const clear = () => { tip.classList.remove('is-visible'); cross.style.opacity = '0'; dots.innerHTML = ''; };
  overlay.addEventListener('mousemove', (evt) => {
    const rect = svg.getBoundingClientRect();
    const sx = (evt.clientX - rect.left) * (g.W / rect.width);
    let i = g.n === 1 ? 0 : Math.round(((sx - g.padL) / ((g.X(g.n - 1) - g.padL) || 1)) * (g.n - 1));
    i = Math.max(0, Math.min(g.n - 1, i));
    const cx = g.X(i);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.style.opacity = '1';
    let dh = '', rows = '';
    c.series.forEach((s) => {
      const v = s.values[i];
      if (v == null) return;
      dh += `<circle cx="${cx.toFixed(1)}" cy="${g.Y(v).toFixed(1)}" r="3.5" fill="${s.color}" stroke="var(--surface-1)" stroke-width="1.5"/>`;
      const unit = s.key === 'JPY' ? ' 원 (100엔)' : ' 원';
      const nm = FX_META[s.key] ? `${FX_META[s.key].name}(${s.key})` : s.key;
      rows += `<div class="viz-tt-row"><span class="viz-tt-swatch" style="background:${s.color}"></span><span>${escapeHtml(nm)}</span><span class="viz-tt-val">${fxNum(v)}${unit}</span></div>`;
    });
    if (!rows) { clear(); return; }
    dots.innerHTML = dh;
    tip.innerHTML = `<div class="viz-tooltip__date">${escapeHtml(c.dates[i])}</div>${rows}`;
    const fr = fig.getBoundingClientRect();
    let left = evt.clientX - fr.left + 14;
    if (left + tip.offsetWidth > fr.width) left = evt.clientX - fr.left - tip.offsetWidth - 14;
    tip.style.left = `${Math.max(4, left)}px`;
    tip.style.top = `${evt.clientY - fr.top + 14}px`;
    tip.classList.add('is-visible');
  });
  overlay.addEventListener('mouseleave', clear);
}

/* ── 세계 시간 (World Clock) — 외부 API 없이 Intl.DateTimeFormat로 계산 ── */
// 등장방형도법: lat/lon → x=(lon+180)/360, y=(90-lat)/180 (남위도 그대로 정확: 예 -33.87→68.8%)
// dir=도시명 라벨 방향(근접 도시 겹침 분산). 상세(시각·날씨·시차)는 hover/탭 툴팁 + 하단 표.
/* ★ en·flag 는 화면 표기용으로만 더했다 — 좌표(lat/lon)와 시간대(tz)는 한 글자도
     바꾸지 않았다. 시차는 지금처럼 tz 이름으로 계산한다(서머타임 자동 반영). */
const WORLD_CITIES = [
  { ko: '서울', en: 'Seoul', flag: '\uD83C\uDDF0\uD83C\uDDF7', tz: 'Asia/Seoul', lat: 37.57, lon: 126.98, dir: 'n' },
  { ko: '도쿄', en: 'Tokyo', flag: '\uD83C\uDDEF\uD83C\uDDF5', tz: 'Asia/Tokyo', lat: 35.68, lon: 139.69, dir: 'ne' },
  { ko: '상하이', en: 'Shanghai', flag: '\uD83C\uDDE8\uD83C\uDDF3', tz: 'Asia/Shanghai', lat: 31.23, lon: 121.47, dir: 'sw' },
  { ko: '싱가포르', en: 'Singapore', flag: '\uD83C\uDDF8\uD83C\uDDEC', tz: 'Asia/Singapore', lat: 1.35, lon: 103.82, dir: 's' },
  { ko: '두바이', en: 'Dubai', flag: '\uD83C\uDDE6\uD83C\uDDEA', tz: 'Asia/Dubai', lat: 25.20, lon: 55.27, dir: 's' },
  { ko: '런던', en: 'London', flag: '\uD83C\uDDEC\uD83C\uDDE7', tz: 'Europe/London', lat: 51.51, lon: -0.13, dir: 'w' },
  { ko: '파리', en: 'Paris', flag: '\uD83C\uDDEB\uD83C\uDDF7', tz: 'Europe/Paris', lat: 48.86, lon: 2.35, dir: 'sw' },
  { ko: '프랑크푸르트', en: 'Frankfurt', flag: '\uD83C\uDDE9\uD83C\uDDEA', tz: 'Europe/Berlin', lat: 50.11, lon: 8.68, dir: 'n' },
  { ko: '밀라노', en: 'Milan', flag: '\uD83C\uDDEE\uD83C\uDDF9', tz: 'Europe/Rome', lat: 45.46, lon: 9.19, dir: 'se' },
  { ko: '모스크바', en: 'Moscow', flag: '\uD83C\uDDF7\uD83C\uDDFA', tz: 'Europe/Moscow', lat: 55.76, lon: 37.62, dir: 'n' },
  { ko: '카이로', en: 'Cairo', flag: '\uD83C\uDDEA\uD83C\uDDEC', tz: 'Africa/Cairo', lat: 30.04, lon: 31.24, dir: 'se' },
  { ko: '요하네스버그', en: 'Johannesburg', flag: '\uD83C\uDDFF\uD83C\uDDE6', tz: 'Africa/Johannesburg', lat: -26.20, lon: 28.05, dir: 's' },
  { ko: '뉴욕', en: 'New York', flag: '\uD83C\uDDFA\uD83C\uDDF8', tz: 'America/New_York', lat: 40.71, lon: -74.01, dir: 'e' },
  { ko: '시카고', en: 'Chicago', flag: '\uD83C\uDDFA\uD83C\uDDF8', tz: 'America/Chicago', lat: 41.88, lon: -87.63, dir: 'w' },
  { ko: '로스앤젤레스', en: 'Los Angeles', flag: '\uD83C\uDDFA\uD83C\uDDF8', tz: 'America/Los_Angeles', lat: 34.05, lon: -118.24, dir: 's' },
  // 브라질리아 타임존은 America/Sao_Paulo(=Brasilia 아님), 부에노스아이레스는 슬래시 2개
  { ko: '브라질리아', en: 'Brasília', flag: '\uD83C\uDDE7\uD83C\uDDF7', tz: 'America/Sao_Paulo', lat: -15.79, lon: -47.88, dir: 'ne' },
  { ko: '부에노스아이레스', en: 'Buenos Aires', flag: '\uD83C\uDDE6\uD83C\uDDF7', tz: 'America/Argentina/Buenos_Aires', lat: -34.61, lon: -58.38, dir: 'sw' },
  { ko: '시드니', en: 'Sydney', flag: '\uD83C\uDDE6\uD83C\uDDFA', tz: 'Australia/Sydney', lat: -33.87, lon: 151.21, dir: 'se' },
];

/* ── 경로 보기 ───────────────────────────────────────────────────────────
   ★ 항공편 번호·항공사·운항 상태 같은 '실제 운항 정보'는 만들지 않는다.
     가진 것은 좌표와 시간대뿐이라, 거리는 대권거리로 재고 시간은 아래 평균
     속도로 나눈 '추정값'이며 화면에도 그렇게 적는다.
   ★ 이 숫자 하나를 계산과 안내 문구가 함께 쓴다(코드에 숨기지 않는다). */
const WC_SPEED_KMH = 880;
const WC_EARTH_KM = 6371;

let _wcRoute = false;     // '비행 경로 보기' 토글 — 꺼져 있으면 예전 동작 그대로
let _wcFrom = 0;          // 출발지 index (기본 서울)
let _wcTo = null;         // 도착지 index · null 이면 아직 고르지 않음
let _wcZoom = { k: 1, x: 0, y: 0 };

/** 두 도시 대권거리(km) — Haversine */
function wcDistKm(a, b) {
  const R = Math.PI / 180;
  const la1 = a.lat * R, la2 = b.lat * R;
  const dla = (b.lat - a.lat) * R, dlo = (b.lon - a.lon) * R;
  const h = Math.sin(dla / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dlo / 2) ** 2;
  return 2 * WC_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 비행시간(분) 추정 — 거리 ÷ 평균 속도. 실제 스케줄이 아니다. */
function wcFlightMin(km) { return Math.round((km / WC_SPEED_KMH) * 60); }

/** 'N시간 M분' */
function wcHm(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return (h ? h + '시간 ' : '') + m + '분';
}

/** tz 기준 날짜·시각 표기 {hhmm, ymd} — ymd 에 요일을 포함한다.
 *  ★ 날짜 경계(출발지와 도착지의 날짜가 다른 경우)는 Intl 이 tz 별로 따로
 *    포맷하므로 저절로 맞는다. 날짜를 손으로 더하지 않는다. */
function wcStamp(tz, date) {
  const t = new Intl.DateTimeFormat('ko-KR', {
    timeZone: tz, hour12: false, hour: '2-digit', minute: '2-digit',
  }).format(date).replace(/^24:/, '00:');
  const d = new Intl.DateTimeFormat('ko-KR', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  }).format(date).replace(/\s+$/, '');
  return { hhmm: t.trim(), ymd: d.trim() };
}

/** 받침에 맞는 조사 — '서울이' / '도쿄가' 처럼 자연스럽게 붙인다.
 *  한글 음절은 (코드 - 0xAC00) % 28 이 0 이 아니면 받침이 있다. */
function wcJosa(word, withBatchim, without) {
  const ch = String(word || '').slice(-1).charCodeAt(0);
  const han = ch >= 0xAC00 && ch <= 0xD7A3;
  return (han && (ch - 0xAC00) % 28 !== 0) ? withBatchim : without;
}

/** '서울이 모스크바보다 +6시간 빠름' 같은 한 문장 */
function wcDiffText(from, to, now) {
  const of = wcOffsetMin(wcParts(from.tz, now), now);
  const ot = wcOffsetMin(wcParts(to.tz, now), now);
  const d = (of - ot) / 60;
  if (Math.abs(d) < 0.01) {
    return from.ko + wcJosa(from.ko, '과', '와') + ' ' + to.ko + '의 시차는 없습니다';
  }
  const a = Math.abs(d), n = Number.isInteger(a) ? a : a.toFixed(1);
  return from.ko + wcJosa(from.ko, '이', '가') + ' ' + to.ko + '보다 '
    + (d > 0 ? '+' : '−') + n + '시간 ' + (d > 0 ? '빠름' : '느림');
}
let _wcTimer = null;
let _wcShown = false;    // 마커 표시 여부(업데이트 후 true, 초기화 시 false)
let _wcWeather = null;   // 도시별 {temp,code} 배열 | null(요청 실패 → 기온 —)
let _wcOpen = null;      // 툴팁 열린 도시 index(핀 고정) | null

/** tz 현재 시각 구성요소 {year,month,day,minute,h(0~23)} — 24시간제 */
function wcParts(tz, date) {
  const out = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(date).forEach((p) => { if (p.type !== 'literal') out[p.type] = p.value; });
  let hh = parseInt(out.hour, 10); if (hh === 24) hh = 0;  // 자정 '24' 방어
  out.h = hh;
  return out;
}

/** tz UTC 오프셋(분) — 서머타임 자동 반영(하드코딩 없음) */
function wcOffsetMin(parts, date) {
  const asUTC = Date.UTC(+parts.year, +parts.month - 1, +parts.day, parts.h, +parts.minute, 0);
  return Math.round((asUTC - date.getTime()) / 60000);
}

/** 서울 기준 시차 배지(예 '+0h', '-1h', '-16h') */
function wcOffsetLabel(diffMin) {
  const h = diffMin / 60, a = Math.abs(h);
  return `${h < 0 ? '-' : '+'}${Number.isInteger(a) ? a : a.toFixed(1)}h`;
}

/** WMO weather_code → 아이콘 */
function wmoIcon(code) {
  if (code == null) return '·';
  if (code === 0) return '☀';
  if ([1, 2, 3].includes(code)) return '⛅';
  if ([45, 48].includes(code)) return '🌫';
  if ((code >= 51 && code <= 57) || (code >= 61 && code <= 67)) return '🌧';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '❄';
  if (code >= 80 && code <= 82) return '🌦';
  if ([95, 96, 99].includes(code)) return '⛈';
  return '🌡';
}

/** 도시 i의 현재 상태 {timeStr,dateStr,h,diffMin} 계산 */
function wcState(i, now, seoulOff) {
  const p = wcParts(WORLD_CITIES[i].tz, now);
  return {
    timeStr: `${String(p.h).padStart(2, '0')}:${p.minute}`,
    dateStr: `${p.month}/${p.day}`,
    h: p.h,
    diffMin: wcOffsetMin(p, now) - seoulOff,
  };
}

/* ── 경로 · 패널 ────────────────────────────────────────────────────── */

/** 지도 좌표(viewBox 1000×500) — mapPct 와 같은 등장방형 변환을 쓴다 */
function wcXY(c) {
  const q = mapPct(c.lat, c.lon);
  return { x: q.left * 10, y: q.top * 5 };
}

/** 두 도시를 잇는 점선 곡선 + 비행기. 날짜변경선을 넘으면 짧은 쪽으로 돌린다.
 *  ★ 대권 항로를 '흉내 낸' 곡선이다 — 실제 운항 경로가 아니다. */
function wcRouteSvg(a, b) {
  const p1 = wcXY(a);
  let p2 = wcXY(b);
  /* 경도 차가 180도를 넘으면 지도 반대쪽으로 도는 편이 짧다. 넘어간 끝점은
     지도 밖에 두고, 같은 곡선을 반대편으로 한 번 더 그려 이어 보이게 한다. */
  let dLon = b.lon - a.lon;
  let wrap = 0;
  if (dLon > 180) { wrap = -1000; } else if (dLon < -180) { wrap = 1000; }
  if (wrap) p2 = { x: p2.x + wrap, y: p2.y };
  const arc = (sx, sy, ex, ey) => {
    const mx = (sx + ex) / 2, my = (sy + ey) / 2;
    const lift = Math.min(150, Math.abs(ex - sx) * 0.22 + 20);
    // 북반구가 많아 위로 볼록하게 — 남반구끼리면 아래로
    const up = (a.lat + b.lat) / 2 >= 0 ? -1 : 1;
    return 'M' + sx.toFixed(1) + ' ' + sy.toFixed(1)
      + ' Q' + mx.toFixed(1) + ' ' + (my + up * lift).toFixed(1)
      + ' ' + ex.toFixed(1) + ' ' + ey.toFixed(1);
  };
  const d1 = arc(p1.x, p1.y, p2.x, p2.y);
  const d2 = wrap ? arc(p1.x - wrap, p1.y, p2.x - wrap, p2.y) : '';
  const line = (d) => '<path class="wc-rt__ln" d="' + d + '"/>';
  /* 비행기는 경로 위를 천천히 오가는 장식이다(운항 상태가 아니다).
     offset-path 를 지원하지 않는 브라우저에서는 가운데에 그냥 멈춰 있는다. */
  const plane = (d) => '<g class="wc-rt__pl" style="offset-path:path(\'' + d + '\')">'
    + '<path d="M0 -5 L13 0 L0 5 L3 0 Z" fill="var(--blue)"/></g>';
  return '<svg class="wc-rt" viewBox="0 0 1000 500" preserveAspectRatio="xMidYMid meet"'
    + ' aria-hidden="true">' + line(d1) + (d2 ? line(d2) : '') + plane(d1) + '</svg>';
}

/* ══ 해상 경로 ════════════════════════════════════════════════════════════
   ★ 외부 항로 API 를 부르지 않는다. public/data/sea-routes.json 에 손으로 엮어
     둔 항구·해협·간선 그래프를 다익스트라로 푼다(라이브러리 없이 직접 구현).
   ★ 간선은 '바다로 이어지는 쌍'에만 둔다 — 없는 길은 알고리즘이 만들어 낼 수
     없으므로 경로가 육지를 가로지르지 않는다. 간선 하나하나가 짧은 바다 구간
     이라 직선으로 그려도 뭍을 밟지 않는다.
   ★ 선사·선박·항차·실제 일정은 담지 않는다. 거리는 대권거리 합, 시간은 아래
     평균 속도로 나눈 개략 추정값이고 화면에도 그렇게 적는다. */
const WC_SHIP_KN = 18;              // 컨테이너선 감속 운항 기준(16~20노트의 중간)
const WC_NM_KM = 1.852;

let _wcSea = false;                 // '해상 경로 보기' 토글
let _wcSeaData = null;              // sea-routes.json
let _wcSeaBusy = false;
let _wcVia = 'suez';                // 'suez' | 'cape'

/** 항로망을 한 번만 받아 온다(토글을 켤 때). 실패해도 다른 기능은 그대로. */
async function wcLoadSea() {
  if (_wcSeaData || _wcSeaBusy) return;
  _wcSeaBusy = true;
  try {
    const res = await fetch('public/data/sea-routes.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || !Array.isArray(d.nodes) || !Array.isArray(d.edges)) throw new Error('형식 오류');
    d._byId = {};
    d.nodes.forEach((n) => { d._byId[n.id] = n; });
    d._adj = {};
    d.edges.forEach((e) => {
      const a = d._byId[e[0]], b = d._byId[e[1]];
      if (!a || !b) return;
      const w = wcDistKm(a, b);
      (d._adj[e[0]] = d._adj[e[0]] || []).push([e[1], w]);
      (d._adj[e[1]] = d._adj[e[1]] || []).push([e[0], w]);
    });
    if (d.defaultVia === 'cape' || d.defaultVia === 'suez') _wcVia = d.defaultVia;
    _wcSeaData = d;
  } catch (err) {
    console.warn('[sea-routes] 로드 실패:', err);
    _wcSeaData = { error: String((err && err.message) || err) };
  }
  _wcSeaBusy = false;
  renderWorldClock();
}

/** 도시 → 대표 항구 노드. 매핑이 없으면 null(해상 경로를 내지 않는다). */
function wcPortOf(city) {
  const d = _wcSeaData;
  if (!d || d.error) return null;
  const m = d.cityPorts[city.ko];
  return m ? { node: d._byId[m.port], why: m.why, inland: !!m.inland } : null;
}

/** 다익스트라 — block 에 든 노드는 지나지 않는다(희망봉 경유를 만들 때 쓴다).
 *  ★ 우선순위 큐를 라이브러리 없이 배열로 둔다. 노드가 70여 개라 충분하다. */
function wcSeaPath(fromId, toId, block) {
  const d = _wcSeaData;
  if (!d || d.error || !d._adj[fromId] || !d._adj[toId]) return null;
  const dist = Object.create(null), prev = Object.create(null), done = Object.create(null);
  dist[fromId] = 0;
  for (;;) {
    let u = null, best = Infinity;
    Object.keys(dist).forEach((k) => {
      if (!done[k] && dist[k] < best) { best = dist[k]; u = k; }
    });
    if (u == null) break;
    if (u === toId) break;
    done[u] = 1;
    (d._adj[u] || []).forEach((e) => {
      const v = e[0];
      if (block && block.indexOf(v) >= 0) return;
      const nd = dist[u] + e[1];
      if (nd < (dist[v] == null ? Infinity : dist[v])) { dist[v] = nd; prev[v] = u; }
    });
  }
  if (dist[toId] == null) return null;
  const path = [toId];
  while (path[path.length - 1] !== fromId) path.push(prev[path[path.length - 1]]);
  path.reverse();
  const segs = [];
  for (let i = 0; i < path.length - 1; i += 1) {
    segs.push({ a: d._byId[path[i]], b: d._byId[path[i + 1]],
      km: wcDistKm(d._byId[path[i]], d._byId[path[i + 1]]) });
  }
  const km = segs.reduce((t, x) => t + x.km, 0);
  return { ids: path, nodes: path.map((k) => d._byId[k]), segs: segs, km: km };
}

/** 고른 두 도시의 해상 경로 — 경유 선택(수에즈/희망봉)까지 함께 돌려준다. */
function wcSeaRoute(A, B) {
  const pa = wcPortOf(A), pb = wcPortOf(B);
  if (!pa || !pb || !pa.node || !pb.node) return null;
  if (pa.node.id === pb.node.id) return { same: true, from: pa, to: pb };
  const viaSuez = wcSeaPath(pa.node.id, pb.node.id, null);
  if (!viaSuez) return null;
  const usesSuez = viaSuez.ids.indexOf('suez') >= 0;
  /* 수에즈를 지나는 경로일 때만 '희망봉으로 돌아가면' 을 같이 구해 비교한다.
     ★ 수에즈만 막으면 파나마로 도는 길이 더 짧게 나오는 조합이 있다
       (부산→런던이 그랬다). 버튼에 '희망봉 경유'라고 적어 놓고 파나마로
       보내면 말과 그림이 어긋나므로, 두 운하를 모두 막아 실제로 아프리카
       남단을 도는 길만 남긴다. */
  const viaCape = usesSuez ? wcSeaPath(pa.node.id, pb.node.id, ['suez', 'panama']) : null;
  const pick = (usesSuez && _wcVia === 'cape' && viaCape) ? viaCape : viaSuez;
  return {
    from: pa, to: pb, route: pick, suez: viaSuez, cape: viaCape,
    choosable: !!(usesSuez && viaCape),
    via: (usesSuez && _wcVia === 'cape' && viaCape) ? 'cape' : 'suez',
  };
}

/** 항해시간(시간) — 거리 ÷ 평균 속도. 실제 스케줄이 아니다. */
function wcSailHours(km) { return km / (WC_SHIP_KN * WC_NM_KM); }

/** '약 N.N일' */
function wcDays(km) { return '약 ' + (wcSailHours(km) / 24).toFixed(1) + '일'; }

/** 해상 경로 SVG — 구간마다 날짜변경선을 넘는지 보고, 넘는 구간만 반대편에도
 *  한 번 더 그린다(비행 경로와 같은 방식). */
function wcSeaSvg(sea, A, B) {
  if (!sea || sea.same || !sea.route) return '';
  const segs = sea.route.segs;
  /* 경로를 하나의 이어진 선으로 — 경도가 ±180 을 넘으면 x 를 계속 더해 간다 */
  const pts = [];
  let off = 0;
  sea.route.nodes.forEach((n, i) => {
    if (i > 0) {
      const d = n.lon - sea.route.nodes[i - 1].lon;
      if (d > 180) off -= 1000; else if (d < -180) off += 1000;
    }
    const q = wcXY(n);
    pts.push({ x: q.x + off, y: q.y, n: n });
  });
  const line = (shift) => 'M' + pts.map((p) => (p.x + shift).toFixed(1) + ' ' + p.y.toFixed(1)).join(' L');
  /* 지도 밖으로 나간 쪽이 있으면 반대편에도 한 벌 더 그린다 */
  const minX = Math.min.apply(null, pts.map((p) => p.x));
  const maxX = Math.max.apply(null, pts.map((p) => p.x));
  const copies = [0];
  if (maxX > 1000) copies.push(-1000);
  if (minX < 0) copies.push(1000);
  const paths = copies.map((c) => '<path class="wc-sea__ln" d="' + line(c) + '"/>').join('');
  /* 해협·운하·곶에만 작은 점과 이름 — 중간 바다 노드는 이름을 적지 않는다 */
  const marks = pts.filter((p, i) => i > 0 && i < pts.length - 1
    && (p.n.kind === 'strait' || p.n.kind === 'canal' || p.n.kind === 'cape'))
    .map((p) => '<g class="wc-sea__w" transform="translate(' + p.x.toFixed(1) + ' ' + p.y.toFixed(1) + ')">'
      + '<circle r="3"/><text y="-6">' + escapeHtml(p.n.ko) + '</text></g>').join('');
  /* 도시 ↔ 항구 연결(도시와 항구가 다를 때) — 옅은 점선 + 항구 이름 */
  const link = (city, port) => {
    if (!port || !port.node) return '';
    if (Math.abs(city.lat - port.node.lat) < 0.35 && Math.abs(city.lon - port.node.lon) < 0.35) return '';
    const c = wcXY(city), p = wcXY(port.node);
    return '<line class="wc-sea__link" x1="' + c.x.toFixed(1) + '" y1="' + c.y.toFixed(1)
      + '" x2="' + p.x.toFixed(1) + '" y2="' + p.y.toFixed(1) + '"/>'
      + '<g class="wc-sea__p" transform="translate(' + p.x.toFixed(1) + ' ' + p.y.toFixed(1) + ')">'
      + '<circle r="3.2"/><text y="11">' + escapeHtml(port.node.ko) + '</text></g>';
  };
  /* 배는 경로 위를 천천히 오가는 장식이다(운항 상태가 아니다) */
  const ship = '<g class="wc-sea__sh" style="offset-path:path(\'' + line(0) + '\')">'
    + '<path d="M-6 2 L6 2 L4 5 L-4 5 Z M-1 2 L-1 -3 L4 -1 L-1 0" fill="var(--cyan, #0891B2)"/></g>';
  return '<svg class="wc-sea" viewBox="0 0 1000 500" preserveAspectRatio="xMidYMid meet"'
    + ' aria-hidden="true">' + paths + marks
    + link(A, sea.from) + link(B, sea.to) + ship + '</svg>';
}

/** 패널의 '해상 경로' 섹션 */
function wcSeaPanelHtml(A, B) {
  if (!_wcSea) return '';
  const d = _wcSeaData;
  if (!d) return '<div class="wc-sea-sec"><div class="wc-sea-sec__h">해상 경로</div>'
    + '<div class="wc-sea-sec__none">항로망을 불러오는 중…</div></div>';
  if (d.error) return '<div class="wc-sea-sec"><div class="wc-sea-sec__h">해상 경로</div>'
    + '<div class="wc-sea-sec__none">항로망을 불러오지 못했습니다</div></div>';
  const sea = wcSeaRoute(A, B);
  const head = '<div class="wc-sea-sec__h">해상 경로</div>';
  if (!sea || sea.same) {
    return '<div class="wc-sea-sec">' + head
      + '<div class="wc-sea-sec__none">'
      + (sea && sea.same ? '두 도시가 같은 항구를 씁니다' : '해상 경로를 지원하지 않는 도시입니다')
      + '</div></div>';
  }
  const r = sea.route;
  const ways = r.nodes.slice(1, -1)
    .filter((n) => n.kind === 'strait' || n.kind === 'canal' || n.kind === 'cape')
    .map((n) => n.ko);
  const row = (k, v) => '<div class="wc-row"><span>' + escapeHtml(k) + '</span><b>' + v + '</b></div>';
  const other = sea.choosable
    ? (sea.via === 'suez' ? sea.cape : sea.suez) : null;
  const diff = other ? (other.km - r.km) : 0;
  return '<div class="wc-sea-sec">' + head
    + row('항구', escapeHtml(sea.from.node.ko) + ' → ' + escapeHtml(sea.to.node.ko))
    + row('해상 거리', '{:km}'.replace('{:km}', Math.round(r.km).toLocaleString('ko-KR')) + ' km'
      + '<i>' + Math.round(r.km / WC_NM_KM).toLocaleString('ko-KR') + ' 해리</i>')
    + row('예상 항해시간', escapeHtml(wcDays(r.km))
      + '<i>평균 ' + WC_SHIP_KN + '노트 기준 · 개략 추정</i>')
    + (ways.length ? row('주요 경유 지점', escapeHtml(ways.join(' · '))) : '')
    + (other ? '<div class="wc-sea-sec__alt">'
      + (sea.via === 'suez' ? '희망봉' : '수에즈') + ' 경유 시 '
      + (diff > 0 ? '+' : '') + Math.round(diff).toLocaleString('ko-KR') + ' km ('
      + (diff > 0 ? '+' : '') + ((wcSailHours(other.km) - wcSailHours(r.km)) / 24).toFixed(1) + '일)'
      + '</div>' : '')
    + ((sea.from.inland || sea.to.inland)
      ? '<div class="wc-sea-sec__alt">내륙 도시는 대표 항구까지의 육상 구간이 거리에 들어 있지 않습니다</div>' : '')
    + '</div>';
}

/** 지도 위 경유 방식 선택 — 수에즈를 지나는 조합에서만 낸다 */
function wcViaBarHtml(A, B) {
  if (!_wcSea || !_wcSeaData || _wcSeaData.error || !A || !B) return '';
  const sea = wcSeaRoute(A, B);
  if (!sea || sea.same || !sea.choosable) return '';
  const b = (k, t) => '<button type="button" class="wc-via__b' + (sea.via === k ? ' is-on' : '')
    + '" data-wcvia="' + k + '" aria-pressed="' + (sea.via === k) + '">' + escapeHtml(t) + '</button>';
  return '<div class="wc-via">' + b('suez', '수에즈 경유') + b('cape', '희망봉 경유') + '</div>';
}

/** 오른쪽 정보 패널 — 두 도시를 고른 뒤에만 */
/** 국기 이미지 — 국기 이모지는 Windows 에 글리프가 없어 'CN' 같은 글자로 나온다.
 *  이모지(지역 표시 문자 두 개)를 나라 코드로 바꿔 public/flags/xx.svg 를 쓴다. */
function wcFlagImg(c, cls) {
  const cc = Array.from(c.flag || '').map((ch) => String.fromCharCode(ch.codePointAt(0) - 0x1F1E6 + 97)).join('');
  return /^[a-z]{2}$/.test(cc)
    ? '<img class="' + cls + '" src="public/flags/' + cc + '.svg" alt="' + escapeHtml(c.ko) + ' 국기">' : '';
}

function wcPanelHtml() {
  if ((!_wcRoute && !_wcSea) || _wcTo == null || _wcFrom === _wcTo) return '';
  const A = WORLD_CITIES[_wcFrom], B = WORLD_CITIES[_wcTo];
  const now = new Date();
  const sa = wcStamp(A.tz, now), sb = wcStamp(B.tz, now);
  const km = wcDistKm(A, B);
  const min = wcFlightMin(km);
  const eta = wcStamp(B.tz, new Date(now.getTime() + min * 60000));
  const w = _wcWeather && _wcWeather[_wcTo];
  const wx = w ? wmoIcon(w.code) + ' ' + (w.temp != null ? Math.round(w.temp) + '°C' : '—') : '—';
  const card = (c, role) => '<div class="wc-pc">'
    + '<div class="wc-pc__art">' + wcFlagImg(c, 'wc-pc__flag') + '</div>'
    + '<div class="wc-pc__ko">' + escapeHtml(c.ko) + '</div>'
    + '<div class="wc-pc__en">(' + escapeHtml(c.en) + ')</div>'
    + '<div class="wc-pc__role">' + escapeHtml(role) + '</div></div>';
  const clock = (lbl, st, c) => '<div class="wc-clk">'
    + '<div class="wc-clk__l">' + escapeHtml(lbl) + '</div>'
    + '<div class="wc-clk__t">' + escapeHtml(st.hhmm) + wcFlagImg(c, 'wc-clk__flag') + '</div>'
    + '<div class="wc-clk__d">' + escapeHtml(st.ymd) + '</div></div>';
  const row = (k, v) => '<div class="wc-row"><span>' + escapeHtml(k) + '</span><b>' + v + '</b></div>';
  return '<aside class="wc-panel" id="wcPanel">'
    + '<div class="wc-panel__h"><span class="wc-panel__t">' + escapeHtml(A.ko)
    + ' \u2192 ' + escapeHtml(B.ko) + '</span>'
    + '<button type="button" class="wc-panel__x" data-wc="close" aria-label="닫기">\u2715</button></div>'
    + '<div class="wc-pcs">' + card(A, '출발') + '<span class="wc-pcs__ar" aria-hidden="true">\u2708</span>'
    + card(B, '도착') + '</div>'
    + '<div class="wc-clks">' + clock('현재 시간 (출발지)', sa, A)
    + clock('현지 시간 (도착지)', sb, B) + '</div>'
    + row('시차', escapeHtml(wcDiffText(A, B, now)))
    + row('비행 거리', '약 ' + Math.round(km).toLocaleString('ko-KR') + ' km')
    + row('예상 비행시간', '약 ' + escapeHtml(wcHm(min)))
    + row('지금 출발한다고 가정하면', escapeHtml(eta.hhmm) + ' <i>' + escapeHtml(eta.ymd)
      + ' · ' + escapeHtml(B.ko) + ' 현지</i>')
    + row('도착지 현재 날씨', escapeHtml(wx))
    + wcSeaPanelHtml(A, B)
    + '<div class="wc-panel__note">대권거리와 평균 속도(약 ' + WC_SPEED_KMH
    + ' km/h)로 계산한 추정값이며 실제 항공 스케줄과 다를 수 있습니다.'
    + (_wcSea ? ' 해상 경로는 대표 항로 기준의 개략 추정값이며, 실제 선사 항로·속도·'
      + '기항지·운하 통항 상황에 따라 크게 달라질 수 있습니다.' : '')
    + '</div>'
    + '</aside>';
}

/** 상단 바 — 제목 · 경로 토글 · 도시 검색 */
function wcBarHtml() {
  const opts = WORLD_CITIES.map((c, i) =>
    '<option value="' + i + '"' + (i === _wcFrom ? ' selected' : '') + '>'
    + escapeHtml(c.ko + ' (' + c.en + ')') + '</option>').join('');
  return '<div class="wc-bar">'
    + '<div class="wc-bar__t"><b>세계 시간</b>'
    + '<span><mark class="hl-em">주요 도시의 현재 시간과 도시 간 이동 경로를 확인할 수 있습니다.</mark></span></div>'
    + '<div class="wc-bar__c">'
    + '<label class="wc-sw' + (_wcRoute ? ' is-on' : '') + '">'
    + '<input type="checkbox" data-wc="route"' + (_wcRoute ? ' checked' : '') + '>'
    + '<span class="wc-sw__i" aria-hidden="true">\u2708</span>'
    + '<span class="wc-sw__l">비행 경로 보기</span><span class="wc-sw__k"></span></label>'
    /* ★ 비행 경로와 따로 켜고 끈다 — 둘 다 켜면 두 경로가 같이 보인다. */
    + '<label class="wc-sw wc-sw--sea' + (_wcSea ? ' is-on' : '') + '">'
    + '<input type="checkbox" data-wc="sea"' + (_wcSea ? ' checked' : '') + '>'
    + '<span class="wc-sw__i" aria-hidden="true">\u2693</span>'
    + '<span class="wc-sw__l">해상 경로 보기</span><span class="wc-sw__k"></span></label>'
    + '<select class="wc-sel" data-wc="from" aria-label="출발 도시 선택">' + opts + '</select>'
    + '</div></div>';
}

/** 지도 + 마커(점+도시명) + 하단 표 렌더. 초기(미표시)엔 회색 지도 + 안내 */
function renderWorldClock() {
  const root = document.getElementById('worldclockRoot');
  if (!root) return;
  _wcOpen = null;
  if (!_wcShown) {
    root.innerHTML = `<div class="wc-map">
        <img class="wc-map__img" src="world-map.svg" alt="" aria-hidden="true">
        <div class="wc-empty">업데이트 버튼을 눌러 불러오세요</div>
      </div>
      <div class="comp-caption">출처: Open-Meteo</div>`;
    return;
  }
  const dots = WORLD_CITIES.map((c, i) => {
    const { left: x, top: y } = mapPct(c.lat, c.lon);
    // 서울만 상세 화면이 있어 표시를 조금 더 준다.
    // ★ 두 값은 서울이 아니면 빈 문자열이라, 나머지 마커의 HTML 은 예전과 한 글자도 다르지 않다.
    const krCls = (c.ko === '서울') ? ' wc-mk--kr' : '';
    const krHint = (c.ko === '서울') ? ' title="눌러서 국내 주요 도시 날씨 보기"' : '';
    /* 경로 보기에서 고른 두 도시는 강조 링 + 한/영 큰 라벨 */
    const on = _wcRoute || _wcSea;
    const pick = on && (i === _wcFrom ? ' is-from' : (i === _wcTo ? ' is-to' : ''));
    const big = (on && (i === _wcFrom || i === _wcTo))
      ? `<span class="wc-big">${escapeHtml(c.ko)}<i>(${escapeHtml(c.en)})</i></span>` : '';
    return `<button class="wc-mk wc-${c.dir}${krCls}${pick || ''}" data-i="${i}" type="button"
        style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%" aria-label="${escapeHtml(c.ko)}"${krHint}>
        <span class="wc-dot"></span><span class="wc-name">${escapeHtml(c.ko)}</span>${big}
      </button>`;
  }).join('');
  const both = _wcRoute || _wcSea;
  const pair = (_wcTo != null && _wcTo !== _wcFrom);
  const A = WORLD_CITIES[_wcFrom], B = pair ? WORLD_CITIES[_wcTo] : null;
  const route = (_wcRoute && pair) ? wcRouteSvg(A, B) : '';
  /* 해상 경로 — 비행 경로와 따로 그린다(둘 다 켜면 겹쳐 보인다) */
  const seaSvg = (_wcSea && pair && _wcSeaData && !_wcSeaData.error)
    ? wcSeaSvg(wcSeaRoute(A, B), A, B) : '';
  const viaBar = (_wcSea && pair) ? wcViaBarHtml(A, B) : '';
  const hint = (both && !pair)
    ? '<div class="wc-hint">출발할 도시와 도착할 도시를 클릭해 보세요</div>' : '';
  root.innerHTML = wcBarHtml()
    + `<div class="wc-wrap${both && pair ? ' has-panel' : ''}">
    <div class="wc-map">
      <div class="wc-zoomwrap" id="wcZoom">
        <img class="wc-map__img" src="world-map.svg" alt="" aria-hidden="true">
        ${seaSvg}
        ${route}
        <div class="wc-markers">${dots}</div>
      </div>
      <div class="wc-tip" id="wcTip" hidden></div>
      ${hint}
      ${viaBar}
      <div class="wc-legend"><span><i class="wc-lg wc-lg--day"></i>주간</span><span><i class="wc-lg wc-lg--night"></i>야간</span></div>
      <div class="wc-zc">
        <button type="button" data-wc="in" aria-label="확대">+</button>
        <button type="button" data-wc="out" aria-label="축소">\u2212</button>
        <button type="button" data-wc="reset" aria-label="위치 초기화">\u25CE</button>
      </div>
    </div>
    ${wcPanelHtml()}
    </div>
    <div class="comp-caption">출처: Open-Meteo</div>`;
  wcApplyZoom();
  wcWire();
  wcTick();
}

/** 매 틱(30초): 마커 주야 구분 + 열린 툴팁 갱신 */
function wcTick() {
  const root = document.getElementById('worldclockRoot');
  if (!root || !_wcShown || _krOn) return;   // 한국 상세 화면이 열려 있으면 건드리지 않는다
  const now = new Date();
  const seoulOff = wcOffsetMin(wcParts('Asia/Seoul', now), now);
  root.querySelectorAll('.wc-mk').forEach((mk) => {
    const st = wcState(+mk.dataset.i, now, seoulOff);
    const night = (st.h >= 19 || st.h < 6);
    mk.classList.toggle('is-night', night);
    mk.classList.toggle('is-day', !night);
  });
  if (_wcOpen != null) wcShowTip(_wcOpen, true);  // 열린 툴팁 내용 갱신
  wcPanelTick();                                   // 패널 시계(분 단위) 갱신
}

/** 툴팁 내용 + 지도 안쪽으로 위치 지정 */
function wcShowTip(i, keepOpen) {
  const root = document.getElementById('worldclockRoot');
  const tip = root && root.querySelector('#wcTip');
  const mk = root && root.querySelector(`.wc-mk[data-i="${i}"]`);
  if (!tip || !mk) return;
  const c = WORLD_CITIES[i];
  const now = new Date();
  const seoulOff = wcOffsetMin(wcParts('Asia/Seoul', now), now);
  const st = wcState(i, now, seoulOff);
  const w = _wcWeather && _wcWeather[i];
  const wx = w ? `${wmoIcon(w.code)} ${w.temp != null ? Math.round(w.temp) + '°' : '—'}` : '—';
  const { left: x, top: y } = mapPct(c.lat, c.lon);
  tip.innerHTML = `<div class="wc-tip__city">${escapeHtml(c.ko)}</div>
    <div class="wc-tip__time">${st.timeStr}<span class="wc-tip__date"> · ${st.dateStr}</span></div>
    <div class="wc-tip__row"><span>서울 대비</span><b>${wcOffsetLabel(st.diffMin)}</b></div>
    <div class="wc-tip__row"><span>날씨</span><b>${wx}</b></div>`;
  // 지도 안쪽으로 열기: 오른쪽 도시는 왼쪽으로, 아래 도시는 위로
  tip.style.left = tip.style.right = tip.style.top = tip.style.bottom = 'auto';
  if (x <= 50) tip.style.left = `calc(${x}% + 12px)`; else tip.style.right = `calc(${(100 - x).toFixed(2)}% + 12px)`;
  if (y <= 55) tip.style.top = `calc(${y}% - 6px)`; else tip.style.bottom = `calc(${(100 - y).toFixed(2)}% - 6px)`;
  tip.hidden = false;
  if (!keepOpen) mk.classList.add('is-hi');
}

/** 툴팁 숨김 */
function wcHideTip() {
  const root = document.getElementById('worldclockRoot');
  const tip = root && root.querySelector('#wcTip');
  if (tip) tip.hidden = true;
  if (root) root.querySelectorAll('.wc-mk.is-hi').forEach((m) => m.classList.remove('is-hi'));
}

/** 현재 확대·이동 값을 지도에 반영 */
function wcApplyZoom() {
  const el = document.getElementById('wcZoom');
  if (!el) return;
  const z = _wcZoom;
  el.style.transform = 'translate(' + z.x + '%, ' + z.y + '%) scale(' + z.k + ')';
}

/** 확대 배율을 바꾼다(가운데 기준). 1배로 돌아오면 이동도 0 으로. */
function wcZoomBy(f) {
  const k = Math.min(6, Math.max(1, _wcZoom.k * f));
  _wcZoom.k = k;
  if (k === 1) { _wcZoom.x = 0; _wcZoom.y = 0; }
  const lim = (1 - 1 / k) * 50;          // 확대할수록 밀 수 있는 폭이 는다
  _wcZoom.x = Math.max(-lim, Math.min(lim, _wcZoom.x));
  _wcZoom.y = Math.max(-lim, Math.min(lim, _wcZoom.y));
  wcApplyZoom();
}

/** 도시를 골랐을 때 — 비행·해상 경로 토글 중 하나라도 켜져 있을 때 동작한다.
 *  ★ 첫 클릭은 출발지, 그다음은 도착지. 같은 도시를 다시 누르면 도착지 해제. */
function wcPickCity(i) {
  if (i === _wcFrom) { _wcTo = null; }
  else if (_wcTo === i) { _wcTo = null; }
  else { _wcTo = i; }
  renderWorldClock();
}

/** 패널의 시계만 1분마다 다시 그린다(지도·확대 상태는 건드리지 않는다) */
function wcPanelTick() {
  const root = document.getElementById('worldclockRoot');
  const old = root && root.querySelector('#wcPanel');
  if (!old) return;
  const box = document.createElement('div');
  box.innerHTML = wcPanelHtml();
  const next = box.firstElementChild;
  if (next) old.replaceWith(next);
}

/** 마커 hover/탭 + 표 행 hover 연동 배선 */
function wcWire() {
  const root = document.getElementById('worldclockRoot');
  if (!root) return;

  /* ── 상단 바 ── 경로 토글 · 출발 도시 선택 */
  const bar = root.querySelector('.wc-bar');
  if (bar) {
    bar.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset && t.dataset.wc === 'route') {
        _wcRoute = !!t.checked;
        if (!_wcRoute && !_wcSea) _wcTo = null;   // 둘 다 꺼야 경로를 감춘다
        renderWorldClock();
      } else if (t.dataset && t.dataset.wc === 'sea') {
        _wcSea = !!t.checked;
        if (!_wcRoute && !_wcSea) _wcTo = null;
        /* 항로망은 토글을 켤 때 한 번만 받는다(평소 로딩에 영향이 없게) */
        if (_wcSea && !_wcSeaData) { wcLoadSea(); return; }
        renderWorldClock();
      } else if (t.dataset && t.dataset.wc === 'from') {
        _wcFrom = Number(t.value);
        if (_wcTo === _wcFrom) _wcTo = null;
        /* 도시를 고르면 경로 보기를 켠다 — 해상만 켜 둔 상태는 건드리지 않는다 */
        if (!_wcRoute && !_wcSea) _wcRoute = true;
        renderWorldClock();
      }
    });
  }

  /* ── 경유 방식(수에즈/희망봉) ── 수에즈를 지나는 조합에서만 나온다 */
  const via = root.querySelector('.wc-via');
  if (via) {
    via.addEventListener('click', (e) => {
      const b = e.target.closest('[data-wcvia]');
      if (!b) return;
      _wcVia = b.getAttribute('data-wcvia');
      renderWorldClock();
    });
  }

  /* ── 확대·축소 ── 버튼 · 휠 · 두 손가락 */
  const map = root.querySelector('.wc-map');
  const zc = root.querySelector('.wc-zc');
  if (zc) {
    zc.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      const k = b.dataset.wc;
      if (k === 'in') wcZoomBy(1.4);
      else if (k === 'out') wcZoomBy(1 / 1.4);
      else { _wcZoom = { k: 1, x: 0, y: 0 }; wcApplyZoom(); }
    });
  }
  if (map) {
    map.addEventListener('wheel', (e) => {
      e.preventDefault();
      wcZoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });
    /* 두 손가락 오므리기 — 손가락 사이 거리 변화만 본다(라이브러리 없이) */
    let pinch = 0;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    map.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) pinch = dist(e.touches);
    }, { passive: true });
    map.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !pinch) return;
      const d = dist(e.touches);
      if (Math.abs(d - pinch) > 6) { wcZoomBy(d / pinch); pinch = d; }
    }, { passive: true });
    map.addEventListener('touchend', () => { pinch = 0; }, { passive: true });
  }

  /* ── 패널 닫기 ── */
  const panel = root.querySelector('#wcPanel');
  if (panel) {
    panel.addEventListener('click', (e) => {
      if (e.target.closest('[data-wc="close"]')) { _wcTo = null; renderWorldClock(); }
    });
  }

  const markers = root.querySelector('.wc-markers');
  if (!markers) return;
  markers.addEventListener('mouseover', (e) => {
    const mk = e.target.closest('.wc-mk'); if (!mk || _wcOpen != null) return;
    wcShowTip(+mk.dataset.i, false);
  });
  markers.addEventListener('mouseout', (e) => {
    const mk = e.target.closest('.wc-mk'); if (!mk || _wcOpen != null) return;
    wcHideTip();
  });
  // 탭/클릭: 핀 고정 토글(모바일 대응)
  // ★ 서울만 예외 — 한국 상세 화면으로 들어간다. 다른 도시는 예전 그대로 툴팁 토글.
  markers.addEventListener('click', (e) => {
    const mk = e.target.closest('.wc-mk'); if (!mk) return;
    const i = +mk.dataset.i;
    /* ★ 경로 보기가 켜져 있으면 '도시 고르기'가 먼저다 — 서울의 국내 상세 화면도
       이때는 열지 않는다(토글을 끄면 예전 동작 그대로 돌아간다).
       ★ 비행·해상 중 어느 쪽이든 켜져 있으면 고를 수 있어야 한다. 예전에는
         _wcRoute 만 봐서, 해상 경로만 켜면 도착지를 고를 수 없었다. */
    if (_wcRoute || _wcSea) { e.stopPropagation(); wcPickCity(i); return; }
    if (WORLD_CITIES[i] && WORLD_CITIES[i].ko === '서울') {
      e.stopPropagation();
      krOpen();
      return;
    }
    if (_wcOpen === i) { _wcOpen = null; wcHideTip(); }
    else { _wcOpen = i; wcShowTip(i, true); }
    e.stopPropagation();
  });
  // 바깥 탭/클릭 → 닫기
  document.addEventListener('click', wcOutside);
}

/** 지도 바깥 클릭 시 핀 툴팁 닫기 */
function wcOutside(e) {
  const root = document.getElementById('worldclockRoot');
  if (!root || _wcOpen == null) return;
  if (e.target.closest('.wc-mk') || e.target.closest('#wcTip')) return;
  _wcOpen = null; wcHideTip();
}

/* ── 한국 상세 화면 (세계 시간 카드 안) ─────────────────────────────────────
   ★ 기존 세계지도(WORLD_CITIES·renderWorldClock)는 건드리지 않는다.
     서울 마커를 눌렀을 때만 이 화면으로 바꿔 끼우고, [세계 시간으로 돌아가기]
     를 누르면 원래 렌더 함수를 그대로 다시 부른다.
   ★ 날씨: Open-Meteo (키 불필요·무료). 응답 값을 그대로 쓰고 임의 보정하지 않는다.
   ★ 뉴스: 서버의 /api/weather-news → 구글 뉴스 RSS. 제목·링크·언론사·날짜만.
     없으면 '없음'을 정직하게 띄운다(지어내지 않는다).
   ★ 지도: public/maps/korea.svg — 아래 KR_PROJ 와 '같은 식'으로 만들었다.
     그래서 lat/lon 을 그대로 넣으면 핀이 정확히 그 자리에 찍힌다. */

// korea.svg 를 만들 때 쓴 투영 상수(등장방형 · 표준위도 36°). 바꾸면 지도도 다시 만들어야 한다.
const KR_PROJ = { lon0: 124.50, lat1: 38.70, k: Math.cos(36 * Math.PI / 180), s: 120, w: 631.0, h: 684.0 };

/* 주요 도시 — 위도/경도는 각 시청 기준 공개 좌표.
   ★ 15개 전부 지도 폴리곤 안에 들어가는지 좌표로 검증했다(점-내부 판정). */
const KR_CITIES = [
  { ko: '서울', lat: 37.5665, lon: 126.9780 },
  { ko: '인천', lat: 37.4563, lon: 126.7052 },
  { ko: '수원', lat: 37.2636, lon: 127.0286 },
  { ko: '이천', lat: 37.2792, lon: 127.4425 },
  { ko: '강릉', lat: 37.7519, lon: 128.8761 },
  { ko: '세종', lat: 36.4800, lon: 127.2890 },
  { ko: '대전', lat: 36.3504, lon: 127.3845 },
  { ko: '포항', lat: 36.0190, lon: 129.3435 },
  { ko: '대구', lat: 35.8714, lon: 128.6014 },
  { ko: '울산', lat: 35.5384, lon: 129.3114 },
  { ko: '부산', lat: 35.1796, lon: 129.0756 },
  { ko: '광주', lat: 35.1595, lon: 126.8526 },
  { ko: '거제', lat: 34.8806, lon: 128.6211 },
  { ko: '통영', lat: 34.8544, lon: 128.4331 },
  { ko: '목포', lat: 34.8118, lon: 126.3922 },
  { ko: '제주', lat: 33.4996, lon: 126.5312 },
];

const KR_WX_TTL = 30 * 60 * 1000;   // 날씨 캐시 30분(요청 '1시간 이내' 요건보다 짧게)
const KR_FORECAST_NOTE = '예보는 기상 모델 예측값으로, 실제와 다를 수 있습니다. '
  + '먼 날짜일수록 정확도가 낮습니다.';
const KR_MAP_SRC = '지도: southkorea-maps (POPONG, CC BY 4.0) · 원자료 통계청 2013';

let _krOn = false;      // 한국 상세 화면이 열렸는지
let _krCity = 0;        // 고른 도시 index (기본 서울)
let _krWx = {};         // { 도시명: {ts, cur, days} }
let _krNews = {};       // { 도시명: {ts, status, items} }
let _krBusy = {};       // { 도시명: true } — 요청 중
let _krWired = false;   // root 는 재렌더에도 살아 있어 리스너가 쌓인다 → 한 번만 붙인다

/** lat/lon → korea.svg 안의 백분율 좌표(지도 생성식과 동일) */
function krXY(lat, lon) {
  const p = KR_PROJ;
  return {
    x: ((lon - p.lon0) * p.k * p.s) / p.w * 100,
    y: ((p.lat1 - lat) * p.s) / p.h * 100,
  };
}

/** WMO 코드 → 한국어 날씨 이름 (아이콘은 기존 wmoIcon 재사용) */
function krWmoText(code) {
  if (code == null) return '—';
  if (code === 0) return '맑음';
  if (code === 1) return '대체로 맑음';
  if (code === 2) return '구름 조금';
  if (code === 3) return '흐림';
  if (code === 45 || code === 48) return '안개';
  if (code >= 51 && code <= 57) return '이슬비';
  if (code >= 61 && code <= 67) return '비';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return '눈';
  if (code >= 80 && code <= 82) return '소나기';
  if (code === 95) return '천둥번개';
  if (code === 96 || code === 99) return '천둥번개·우박';
  return '—';
}

function krNum(v, digits) {
  if (v == null || !isFinite(v)) return '—';
  const d = digits == null ? 0 : digits;
  return Number(v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** 시간 배열에서 특정 날짜의 오전(06~11시)·오후(12~17시) 평균을 낸다.
    ★ Open-Meteo 는 일별로 최고/최저만 주므로, 오전·오후를 나누려면 시간별을 모아야 한다.
      값을 만들어 내는 게 아니라 응답에 있는 시간값을 평균만 낸다. */
function krAmPm(hourly, day, key) {
  const t = hourly && hourly.time, arr = hourly && hourly[key];
  if (!Array.isArray(t) || !Array.isArray(arr)) return { am: null, pm: null };
  let as = 0, an = 0, ps = 0, pn = 0;
  for (let i = 0; i < t.length; i += 1) {
    const s = String(t[i]);
    if (s.slice(0, 10) !== day) continue;
    const h = parseInt(s.slice(11, 13), 10);
    const v = arr[i];
    if (v == null) continue;
    if (h >= 6 && h <= 11) { as += v; an += 1; }
    else if (h >= 12 && h <= 17) { ps += v; pn += 1; }
  }
  return { am: an ? as / an : null, pm: pn ? ps / pn : null };
}

/** Open-Meteo 로 현재 날씨 + 3일 예보. 실패하면 error 를 담아 돌려준다. */
async function krFetchWeather(city) {
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${city.lat}&longitude=${city.lon}`
    + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,precipitation'
    + '&hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation_probability'
    + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max'
    + '&timezone=Asia%2FSeoul&forecast_days=3';
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 9000) : null;
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const days = (d.daily && d.daily.time ? d.daily.time : []).map((day, i) => ({
      day: day,
      code: d.daily.weather_code ? d.daily.weather_code[i] : null,
      tmax: d.daily.temperature_2m_max ? d.daily.temperature_2m_max[i] : null,
      tmin: d.daily.temperature_2m_min ? d.daily.temperature_2m_min[i] : null,
      pop: d.daily.precipitation_probability_max ? d.daily.precipitation_probability_max[i] : null,
      t: krAmPm(d.hourly, day, 'temperature_2m'),
      rh: krAmPm(d.hourly, day, 'relative_humidity_2m'),
      ws: krAmPm(d.hourly, day, 'wind_speed_10m'),
      pp: krAmPm(d.hourly, day, 'precipitation_probability'),
    }));
    return { ts: Date.now(), cur: d.current || null, units: d.current_units || null, days: days };
  } catch (e) {
    console.warn('[korea] weather fail:', city.ko, e);
    return { ts: Date.now(), error: (e && e.message) || String(e), cur: null, days: [] };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 서버 경유로 지역 날씨 이슈 뉴스. 실패해도 화면은 뜬다. */
async function krFetchNews(city) {
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 15000) : null;
  try {
    const res = await fetch('/api/weather-news?region=' + encodeURIComponent(city.ko),
      { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    return { ts: Date.now(), status: d.status || 'ok', items: d.items || [], reason: d.reason };
  } catch (e) {
    console.warn('[korea] news fail:', city.ko, e);
    return { ts: Date.now(), status: 'error', items: [], reason: (e && e.message) || String(e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 고른 도시의 날씨·뉴스를 필요할 때만 새로 받는다(캐시 TTL 지났을 때만). */
async function krLoad(i, force) {
  const city = KR_CITIES[i];
  if (!city || _krBusy[city.ko]) return;
  const stale = (c) => !c || (Date.now() - c.ts) > KR_WX_TTL;
  if (!force && !stale(_krWx[city.ko]) && !stale(_krNews[city.ko])) return;
  _krBusy[city.ko] = true;
  renderKorea();
  const [wx, news] = await Promise.all([
    (force || stale(_krWx[city.ko])) ? krFetchWeather(city) : Promise.resolve(_krWx[city.ko]),
    (force || stale(_krNews[city.ko])) ? krFetchNews(city) : Promise.resolve(_krNews[city.ko]),
  ]);
  _krWx[city.ko] = wx;
  _krNews[city.ko] = news;
  _krBusy[city.ko] = false;
  if (_krOn) renderKorea();
}

/** 오늘/내일/모레 라벨 */
function krDayLabel(day, i) {
  const names = ['오늘', '내일', '모레'];
  const md = day ? day.slice(5).replace('-', '/') : '';
  return (names[i] || md) + (md ? ' (' + md + ')' : '');
}

/** 현재 날씨 4칸 */
function krNowHtml(city, wx) {
  if (!wx || wx.error || !wx.cur) {
    return '<div class="kr-now kr-now--empty">' + escapeHtml(
      wx && wx.error ? '날씨를 불러오지 못했습니다 (' + wx.error + ')' : '날씨를 불러오는 중…') + '</div>';
  }
  const c = wx.cur;
  const cell = (k, v, u) => '<div class="kr-cell"><span class="kr-cell__k">' + escapeHtml(k)
    + '</span><span class="kr-cell__v">' + escapeHtml(v)
    + (u ? '<i>' + escapeHtml(u) + '</i>' : '') + '</span></div>';
  return '<div class="kr-nowwrap">'
    + '<div class="kr-nowhead"><span class="kr-nowicon">' + wmoIcon(c.weather_code) + '</span>'
    + '<span class="kr-nowtemp">' + krNum(c.temperature_2m, 1) + '<i>℃</i></span>'
    + '<span class="kr-nowtext">' + escapeHtml(krWmoText(c.weather_code)) + '</span></div>'
    + '<div class="kr-cells">'
    + cell('바람', krNum(c.wind_speed_10m, 1), 'km/h')
    + cell('습도', krNum(c.relative_humidity_2m), '%')
    + cell('1시간 강수량', krNum(c.precipitation, 1), 'mm')
    + cell('기온', krNum(c.temperature_2m, 1), '℃')
    + '</div></div>';
}

/** 3일 예보 표 — 오전/오후로 나눠 기온·습도·평균풍속·강수확률 */
function krForecastHtml(wx) {
  if (!wx || wx.error || !wx.days || !wx.days.length) {
    return '<div class="kr-fc__empty">예보를 불러오지 못했습니다.</div>';
  }
  const half = (d, k, key, digits, unit) => '<td class="kr-fc__v">'
    + escapeHtml(krNum(d[key][k], digits)) + (unit ? '<i>' + escapeHtml(unit) + '</i>' : '') + '</td>';
  const rows = wx.days.map((d, i) => ['am', 'pm'].map((k) =>
    '<tr>'
    + (k === 'am' ? '<td class="kr-fc__d" rowspan="2"><b>' + escapeHtml(krDayLabel(d.day, i))
      + '</b><span class="kr-fc__ic">' + wmoIcon(d.code) + ' '
      + escapeHtml(krWmoText(d.code)) + '</span>'
      + '<span class="kr-fc__mm">' + escapeHtml(krNum(d.tmin, 0)) + '° / '
      + escapeHtml(krNum(d.tmax, 0)) + '°</span></td>' : '')
    + '<td class="kr-fc__h">' + (k === 'am' ? '오전' : '오후') + '</td>'
    + half(d, k, 't', 1, '℃') + half(d, k, 'rh', 0, '%')
    + half(d, k, 'ws', 1, 'km/h') + half(d, k, 'pp', 0, '%')
    + '</tr>').join('')).join('');
  return '<div class="kr-fc__wrap"><table class="kr-fc">'
    + '<thead><tr><th>날짜</th><th></th><th>기온</th><th>습도</th><th>평균풍속</th><th>강수확률</th></tr></thead>'
    + '<tbody>' + rows + '</tbody></table></div>'
    + '<div class="kr-note">※ ' + escapeHtml(KR_FORECAST_NOTE) + '</div>';
}

/** 지역 날씨 이슈 뉴스 — 제목·링크·언론사·날짜만 */
function krNewsHtml(city, nw) {
  if (!nw) return '<div class="kr-nw__empty">뉴스를 불러오는 중…</div>';
  if (nw.status !== 'ok') {
    return '<div class="kr-nw__empty">뉴스를 불러오지 못했습니다'
      + (nw.reason ? ' (' + escapeHtml(nw.reason) + ')' : '') + '</div>';
  }
  if (!nw.items.length) {
    return '<div class="kr-nw__empty">최근 관련 뉴스가 없습니다.</div>';
  }
  return '<ul class="kr-nw">' + nw.items.map((it) => {
    const u = safeUrl(it.link);
    const meta = [it.source, it.date].filter(Boolean).join(' · ');
    return '<li class="kr-nw__i">'
      + (u ? '<a class="kr-nw__t" href="' + escapeHtml(u) + '" target="_blank" rel="noopener noreferrer">'
        + escapeHtml(it.title) + '</a>' : '<span class="kr-nw__t">' + escapeHtml(it.title) + '</span>')
      + (meta ? '<span class="kr-nw__m">' + escapeHtml(meta) + '</span>' : '') + '</li>';
  }).join('') + '</ul>';
}

/* ── 한국 도시 상세 · 과거 추이 그래프 4종 ────────────────────────────────
   ★ 값은 Open-Meteo Historical Weather API(archive) 응답을 그대로 쓴다.
     임의 보정하지 않는다. 단위 변환만 한다(일조시간 초 → 시간).
   ★★ 특보는 기상청 기상특보 조회서비스(공공데이터포털)에서 받는다. 인증키가
     없으면 서버가 status='no_key' 를 주고, 그래프에는 특보 관련 표시를 아무것도
     하지 않는다(안내 배지·각주 없음). 4개 그래프는 그대로 다 그려진다.
     ★ 받아 오는 구조는 그대로 살려 뒀다 — 키가 생기면 bands 가 채워지고
       음영·특보 보조축·종류 안내가 자동으로 나타난다(kwCard 의 아래 분기들). */

const KW_RANGES = [{ key: 30, label: '1개월' }, { key: 60, label: '2개월' }];
const KW_TTL = 60 * 60 * 1000;      // 과거값은 자주 바뀌지 않는다 — 1시간 캐시

let _kwRange = 30;
let _kwHist = {};      // { '도시|일수': {ts, days:[…]} }
let _kwAlert = {};     // { '도시|일수': {ts, status, bands:[…]} }
let _kwBusy = {};
let _kwGeom = {};       // 그래프별 좌표·값 (툴팁이 쓴다)
let _kwTipSeq = 0;      // 그래프마다 붙이는 일련번호

/* 특보 종류별 음영 색. 어느 그래프가 어떤 특보를 받는지는 서버의 KIND_GROUP 과 같다. */
const KW_ALERT_COLORS = {
  폭염: '#EF4444', 한파: '#3B82F6', 태풍: '#7C3AED', 강풍: '#8B5CF6',
  풍랑: '#6366F1', 건조: '#F59E0B', 호우: '#0EA5E9', 대설: '#64748B',
};

/** 캐시 키 */
function kwKey(city) { return city.ko + '|' + _kwRange; }

/** Open-Meteo archive → 일별 배열. 실패하면 error 를 담아 돌려준다. */
async function kwFetchHist(city, days) {
  const end = new Date();
  const start = new Date(end.getTime() - (days - 1) * 86400000);
  const iso = (d) => d.toISOString().slice(0, 10);
  const daily = ['temperature_2m_max', 'temperature_2m_mean', 'temperature_2m_min',
    'wind_speed_10m_mean', 'wind_speed_10m_max',
    'relative_humidity_2m_mean', 'relative_humidity_2m_min',
    'precipitation_sum', 'sunshine_duration'].join(',');
  const url = 'https://archive-api.open-meteo.com/v1/archive'
    + `?latitude=${city.lat}&longitude=${city.lon}`
    + `&start_date=${iso(start)}&end_date=${iso(end)}`
    + `&daily=${daily}&timezone=Asia%2FSeoul`;
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
  try {
    const res = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    const t = (d.daily && d.daily.time) || [];
    const g = (k, i) => (d.daily && d.daily[k] ? d.daily[k][i] : null);
    const rows = t.map((day, i) => ({
      day: day,
      tmax: g('temperature_2m_max', i), tmean: g('temperature_2m_mean', i),
      tmin: g('temperature_2m_min', i),
      wmean: g('wind_speed_10m_mean', i), wmax: g('wind_speed_10m_max', i),
      hmean: g('relative_humidity_2m_mean', i), hmin: g('relative_humidity_2m_min', i),
      rain: g('precipitation_sum', i),
      // 응답은 초 단위다. 보기 위해 시간으로만 바꾼다(값을 손대는 게 아니다).
      sun: g('sunshine_duration', i) == null ? null
        : Math.round((g('sunshine_duration', i) / 3600) * 100) / 100,
    }));
    return { ts: Date.now(), days: rows, units: d.daily_units || null };
  } catch (e) {
    console.warn('[korea] history fail:', city.ko, e);
    return { ts: Date.now(), error: (e && e.message) || String(e), days: [] };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 서버 경유 기상특보. 키가 없으면 status='no_key' 가 온다(정상 흐름). */
async function kwFetchAlert(city, days) {
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
  try {
    const res = await fetch('/api/kma-alert?region=' + encodeURIComponent(city.ko)
      + '&days=' + days, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    return { ts: Date.now(), status: d.status || 'error', bands: d.bands || [],
      reason: d.reason, stnExact: d.stn_exact, stnId: d.stnId };
  } catch (e) {
    console.warn('[korea] alert fail:', city.ko, e);
    return { ts: Date.now(), status: 'error', bands: [], reason: (e && e.message) || String(e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 그래프용 데이터 확보 (TTL 지났을 때만 새로 받는다) */
async function kwLoad(city, force) {
  const k = kwKey(city);
  if (!city || _kwBusy[k]) return;
  const stale = (c) => !c || (Date.now() - c.ts) > KW_TTL;
  if (!force && !stale(_kwHist[k]) && !stale(_kwAlert[k])) return;
  _kwBusy[k] = true;
  if (_krOn) renderKorea();
  const [h, a] = await Promise.all([
    (force || stale(_kwHist[k])) ? kwFetchHist(city, _kwRange) : Promise.resolve(_kwHist[k]),
    (force || stale(_kwAlert[k])) ? kwFetchAlert(city, _kwRange) : Promise.resolve(_kwAlert[k]),
  ]);
  _kwHist[k] = h;
  _kwAlert[k] = a;
  _kwBusy[k] = false;
  if (_krOn) renderKorea();
}

/** 이 그래프가 받을 특보만 골라 낸다(group 이 같은 것) */
function kwBandsFor(alert, group) {
  if (!alert || alert.status !== 'ok') return [];
  return (alert.bands || []).filter((b) => b.group === group);
}

/** 그래프 하나. cfg = {days, series, unit, group, alert, right, bars} */
function kwChart(cfg) {
  const rows = cfg.days || [];
  const n = rows.length;
  if (n < 2) return '<div class="kw-empty">추이를 그릴 값이 부족합니다.</div>';

  const vals = [];
  cfg.series.forEach((s) => rows.forEach((r) => { if (r[s.key] != null) vals.push(r[s.key]); }));
  if (!vals.length) return '<div class="kw-empty">값이 없습니다.</div>';
  let lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
  if (cfg.zeroBase) lo = Math.min(0, lo);
  const pad = (hi - lo) * 0.18 || 1;
  lo -= pad; hi += pad;

  const hasRight = !!cfg.right;
  const W = 360, H = 178, padL = 34, padR = hasRight ? 30 : 10, padT = 12, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const X = (i) => padL + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
  const Y = (v) => padT + (1 - (v - lo) / ((hi - lo) || 1)) * plotH;

  // 오른쪽 축 스케일 (일조시간 또는 특보 0/1)
  let RY = null, rLo = 0, rHi = 1;
  if (hasRight) {
    if (cfg.right.key) {
      const rv = rows.map((r) => r[cfg.right.key]).filter((v) => v != null);
      rLo = 0; rHi = rv.length ? Math.max.apply(null, rv) * 1.15 || 1 : 1;
    }
    RY = (v) => padT + (1 - (v - rLo) / ((rHi - rLo) || 1)) * plotH;
  }

  const grid = vizYFractions().map((t) => {
    const val = lo + (hi - lo) * t, y = Y(val);
    return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + plotW}" y2="${y.toFixed(1)}" stroke="var(--grid)" stroke-width="1"/>`
      + `<text x="${padL - 4}" y="${(y + 2.6).toFixed(1)}" text-anchor="end" font-size="7.5" fill="var(--muted)">${krNum(val, (hi - lo) < 6 ? 1 : 0)}</text>`;
  }).join('');

  const rAxis = hasRight ? vizYFractions().map((t) => {
    const val = rLo + (rHi - rLo) * t;
    const y = RY(val);
    const txt = cfg.right.key ? krNum(val, rHi < 6 ? 1 : 0) : (val >= 0.5 ? '있음' : '없음');
    return `<text x="${padL + plotW + 4}" y="${(y + 2.6).toFixed(1)}" text-anchor="start" font-size="7.5" fill="${escapeHtml(cfg.right.color || 'var(--muted)')}">${escapeHtml(txt)}</text>`;
  }).join('') : '';

  // 특보 음영 — 날짜가 이 창 안에 있을 때만
  const idxOf = {};
  rows.forEach((r, i) => { idxOf[r.day] = i; });
  const bw = plotW / Math.max(1, n - 1);
  const bands = (cfg.bands || []).map((b) => {
    const i = idxOf[b.from];
    if (i == null) return '';
    const c = KW_ALERT_COLORS[b.kind] || 'var(--slate)';
    const x = X(i) - bw / 2;
    return `<rect x="${Math.max(padL, x).toFixed(1)}" y="${padT}" width="${bw.toFixed(1)}" height="${plotH}"`
      + ` fill="${c}" opacity="${b.level === '경보' ? '.22' : '.12'}"/>`;
  }).join('');

  // 막대(강수) → 선보다 먼저 그린다
  const barsHtml = (cfg.bars || []).map((s) => rows.map((r, i) => {
    const v = r[s.key];
    if (v == null || v <= 0) return '';
    const y = Y(v), y0 = Y(Math.max(lo, 0));
    const w = Math.max(1.2, bw * 0.62);
    return `<rect x="${(X(i) - w / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}"`
      + ` height="${Math.max(0.6, y0 - y).toFixed(1)}" fill="${s.color}" opacity=".85"/>`;
  }).join('')).join('');

  const lines = cfg.series.filter((s) => !s.bar).map((s) => {
    const pts = rows.map((r, i) => (r[s.key] == null ? null : X(i).toFixed(1) + ',' + Y(r[s.key]).toFixed(1)))
      .filter(Boolean).join(' ');
    if (!pts) return '';
    return `<polyline points="${pts}" fill="none" stroke="${s.color}" stroke-width="${s.w || 1.4}"`
      + (s.dash ? ` stroke-dasharray="${s.dash}"` : '') + ' stroke-linejoin="round"/>';
  }).join('');

  // 오른쪽 축 계열(일조시간)
  const rLine = (hasRight && cfg.right.key) ? (() => {
    const pts = rows.map((r, i) => (r[cfg.right.key] == null ? null
      : X(i).toFixed(1) + ',' + RY(r[cfg.right.key]).toFixed(1))).filter(Boolean).join(' ');
    return pts ? `<polyline points="${pts}" fill="none" stroke="${cfg.right.color}" stroke-width="1.2" stroke-dasharray="3 2"/>` : '';
  })() : '';

  // 특보 유무 계단선(오른쪽 축이 특보일 때)
  const aStep = (hasRight && !cfg.right.key) ? (() => {
    const on = {};
    (cfg.bands || []).forEach((b) => { on[b.from] = true; });
    const pts = rows.map((r, i) => X(i).toFixed(1) + ',' + RY(on[r.day] ? 1 : 0).toFixed(1)).join(' ');
    return `<polyline points="${pts}" fill="none" stroke="${cfg.right.color}" stroke-width="1.1" opacity=".8"/>`;
  })() : '';

  const xlab = orTickIdx(n, 4).map((i) => {
    const anchor = i === 0 ? 'start' : (i === n - 1 ? 'end' : 'middle');
    return `<text x="${X(i).toFixed(1)}" y="${(padT + plotH + 14).toFixed(1)}" text-anchor="${anchor}" font-size="7.5" fill="var(--muted)">${escapeHtml(rows[i].day.slice(5).replace('-', '/'))}</text>`;
  }).join('');

  /* ── 툴팁 재료 ────────────────────────────────────────────────────────
     날짜별로 '무엇을 몇으로 보여줄지'를 지금 미리 만들어 둔다. 마우스가 움직일
     때마다 다시 계산하지 않게 하고, 값의 출처를 이 자리 하나로 모으기 위해서다.
     ★ 겹쳐 그린 선은 같은 날짜의 값을 한 번에 모아 보여 준다(기온 최고·평균·최저).
     ★ 오른쪽 축 계열(일조시간)도 같은 줄에 함께 넣는다. */
  const tipSeries = cfg.series.concat(
    (hasRight && cfg.right.key) ? [Object.assign({}, cfg.right, { isRight: true })] : []);
  const tipRows = rows.map((r, i) => ({
    day: r.day,
    x: X(i),
    vals: tipSeries.map((s) => ({
      label: s.label, color: s.color,
      txt: (r[s.key] == null) ? '—'
        : krNum(r[s.key], s.digits == null ? 1 : s.digits) + (s.unit ? ' ' + s.unit : ''),
      y: (r[s.key] == null) ? null : (s.isRight ? RY(r[s.key]) : Y(r[s.key])),
    })),
  }));
  const id = 'kw' + (_kwTipSeq += 1);
  _kwGeom[id] = { W: W, padL: padL, plotW: plotW, padT: padT, plotH: plotH,
    n: n, rows: tipRows };

  return `<svg class="kw-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img"`
    + ' data-kw-id="' + id + '"'
    + ' aria-label="' + escapeHtml(cfg.title || '추이') + '">'
    + bands + grid + rAxis + xlab + barsHtml + rLine + aStep + lines
    + `<line x1="${padL}" y1="${padT + plotH}" x2="${padL + plotW}" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1"/>`
    // 아래 셋은 덧그리기 전용 — 위 그림에는 손대지 않는다
    + `<line class="kw-cross" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="var(--axis)" stroke-width="1" stroke-dasharray="3 3" style="opacity:0"/>`
    + '<g class="kw-hi"></g>'
    + `<rect class="kw-overlay" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent"/>`
    + '</svg>';
}

/** 그래프 한 칸(제목 + 범례 + 그래프 + 특보 안내) */
function kwCard(cfg, alert) {
  const bands = kwBandsFor(alert, cfg.group);
  /* ★ 특보 보조축(오른쪽 '있음/없음')은 특보 데이터가 실제로 있을 때만 그린다.
     키가 없어 데이터가 없는데 축과 계단선을 그리면, 바닥에 붙은 평평한 선이
     마치 관측값인 것처럼 보인다 — 없는 걸 있는 것처럼 보이게 하지 않는다.
     (일조시간처럼 key 가 있는 보조축은 실제 값이므로 그대로 둔다) */
  if (cfg.right && !cfg.right.key && (!alert || alert.status !== 'ok')) {
    cfg = Object.assign({}, cfg);
    delete cfg.right;
  }
  const lg = cfg.series.concat(cfg.right && cfg.right.key
    ? [{ label: cfg.right.label + ' (우축)', color: cfg.right.color, dash: '3 2' }] : [])
    .map((s) => '<span class="kw-lg"><i style="background:' + escapeHtml(s.color) + '"></i>'
      + escapeHtml(s.label) + '</span>').join('');
  // 특보 안내 — 키가 없으면 그 사실을, 있으면 이 기간에 몇 건인지
  /* ★ 인증키가 없거나(no_key) 아직 받아 오는 중이면 아무 표시도 하지 않는다.
     (특보를 받아 오는 구조 자체는 그대로다 — 키가 생기면 아래 분기들이 살아난다) */
  let aNote = '';
  if (!alert || alert.status === 'no_key') {
    aNote = '';
  } else if (alert.status !== 'ok') {
    aNote = '<span class="kw-alertnote">특보 정보를 불러오지 못했습니다</span>';
  } else if (!bands.length) {
    aNote = '<span class="kw-alertnote">이 기간 해당 특보 없음</span>';
  } else {
    const kinds = bands.filter((b, i, a) => a.findIndex((x) => x.kind === b.kind) === i);
    aNote = '<span class="kw-alertnote">' + kinds.map((b) =>
      '<i class="kw-abox" style="background:' + (KW_ALERT_COLORS[b.kind] || 'var(--slate)') + '"></i>'
      + escapeHtml(b.kind)).join(' ') + ' ' + bands.length + '건' + '</span>';
  }
  return '<div class="kw-card"><div class="kw-h">' + escapeHtml(cfg.title)
    + ' <span class="kw-h__u">(' + escapeHtml(cfg.unit) + ')</span></div>'
    + '<div class="kw-lgs">' + lg + aNote + '</div>'
    // .kw-figure 는 툴팁을 이 그래프 안쪽에 띄우기 위한 기준 상자다
    + '<div class="kw-figure">' + kwChart(Object.assign({}, cfg, { bands: bands }))
    + '<div class="viz-tooltip kw-tip"></div></div>'
    + '</div>';
}

/** 과거 추이 4종 전체 */
function kwSectionHtml(city) {
  const k = kwKey(city);
  const h = _kwHist[k], a = _kwAlert[k];
  const chips = '<div class="icis-years kw-ranges">' + KW_RANGES.map((r) =>
    '<button type="button" class="icis-year kw-range' + (r.key === _kwRange ? ' is-active' : '')
    + '" data-kw-range="' + r.key + '">' + escapeHtml(r.label) + '</button>').join('') + '</div>';

  let body;
  if (_kwBusy[k] && !h) body = '<div class="kw-empty">추이를 불러오는 중…</div>';
  else if (!h) body = '<div class="kw-empty">추이를 불러오는 중…</div>';
  else if (h.error) body = '<div class="kw-empty">추이를 불러오지 못했습니다 (' + escapeHtml(h.error) + ')</div>';
  else {
    const D = h.days;
    body = '<div class="kw-grid">'
      + kwCard({
        title: '기온', unit: '℃', group: 'temp', days: D,
        series: [
          { key: 'tmax', label: '최고', color: '#EF4444', unit: '℃', digits: 1 },
          { key: 'tmean', label: '평균', color: '#111827', w: 1.7, unit: '℃', digits: 1 },
          { key: 'tmin', label: '최저', color: '#3B82F6', unit: '℃', digits: 1 },
        ],
        right: { label: '특보', color: '#9CA3AF' },   // key 없음 → 특보 0/1 보조축
      }, a)
      + kwCard({
        title: '풍속', unit: 'km/h', group: 'wind', days: D, zeroBase: true,
        series: [{ key: 'wmean', label: '평균풍속', color: '#7C3AED', w: 1.7, unit: 'km/h', digits: 1 }],
        right: { label: '특보', color: '#9CA3AF' },
      }, a)
      + kwCard({
        title: '습도', unit: '%', group: 'humid', days: D,
        series: [
          { key: 'hmean', label: '평균습도', color: '#0EA5E9', w: 1.7, unit: '%', digits: 0 },
          { key: 'hmin', label: '최저습도', color: '#F59E0B', unit: '%', digits: 0 },
        ],
        right: { label: '특보', color: '#9CA3AF' },
      }, a)
      + kwCard({
        title: '강수 · 일조', unit: 'mm · 시간', group: 'rain', days: D, zeroBase: true,
        series: [{ key: 'rain', label: '강수량', color: '#0284C7', bar: true, unit: 'mm', digits: 1 }],
        bars: [{ key: 'rain', color: '#0284C7' }],
        right: { key: 'sun', label: '일조시간', color: '#F59E0B', unit: '시간', digits: 1 },
      }, a)
      + '</div>';
  }

  const span = (h && h.days && h.days.length)
    ? h.days[0].day + ' ~ ' + h.days[h.days.length - 1].day : '';
  // 키가 없을 때(no_key)는 각주도 남기지 않는다. 그 밖의 상태 안내는 그대로 둔다.
  let aFoot = '';
  if (a && a.status === 'ok' && a.stnExact === false) {
    aFoot = '※ 이 도시의 특보구역 코드가 아직 등록되지 않아 전국(지점 '
      + (a.stnId || '108') + ') 기준으로 조회했습니다.';
  } else if (a && a.status === 'error') {
    aFoot = '※ 특보 조회 실패' + (a.reason ? ' (' + a.reason + ')' : '') + '.';
  }

  return '<div class="kw-wrap"><h4 class="kr-h">과거 추이 '
    + '<span class="kr-h__s">' + escapeHtml(span ? '최근 ' + _kwRange + '일 · ' + span : '') + '</span>'
    + '</h4>' + chips + body
    + '<div class="kr-note">과거값 출처: Open-Meteo Historical Weather API (응답 값 그대로 · '
    + '일조시간만 초→시간 변환) · 특보: 기상청 기상특보 조회서비스(공공데이터포털)</div>'
    + (aFoot ? '<div class="kr-note">' + escapeHtml(aFoot) + '</div>' : '')
    + '</div>';
}

/* ── 그래프 툴팁 ──────────────────────────────────────────────────────────
   ★ 차트 라이브러리가 없다(SVG 를 직접 그린다). 그래서 KOIMA 일일가격·환율
     카드가 쓰는 방식을 그대로 가져왔다 — 투명 overlay 위에서 x 좌표를 날짜
     번호로 바꾸고, 그 날짜의 값을 한 상자에 모아 보여 준다.
   ★ 마우스(hover)와 손가락(탭) 모두 같은 함수를 탄다. */
function kwTipAt(fig, clientX) {
  const svg = fig.querySelector('.kw-svg');
  const tip = fig.querySelector('.kw-tip');
  const g = svg && _kwGeom[svg.dataset.kwId];
  if (!svg || !tip || !g) return;
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return;
  // 화면 픽셀 → viewBox 좌표 → 가장 가까운 날짜 번호
  const sx = (clientX - rect.left) * (g.W / rect.width);
  let i = (g.n === 1) ? 0
    : Math.round(((sx - g.padL) / (g.plotW || 1)) * (g.n - 1));
  i = Math.max(0, Math.min(g.n - 1, i));
  const row = g.rows[i];
  if (!row) return;

  const cross = svg.querySelector('.kw-cross');
  const hi = svg.querySelector('.kw-hi');
  if (cross) {
    cross.setAttribute('x1', row.x.toFixed(1));
    cross.setAttribute('x2', row.x.toFixed(1));
    cross.style.opacity = '1';
  }
  if (hi) {
    hi.innerHTML = row.vals.filter((v) => v.y != null).map((v) =>
      '<circle cx="' + row.x.toFixed(1) + '" cy="' + v.y.toFixed(1)
      + '" r="3" fill="' + v.color + '" stroke="var(--card)" stroke-width="1.5"/>').join('');
  }
  tip.innerHTML = '<div class="viz-tooltip__date">' + escapeHtml(row.day) + '</div>'
    + row.vals.map((v) => '<div class="viz-tt-row">'
      + '<span class="viz-tt-swatch" style="background:' + v.color + '"></span>'
      + '<span>' + escapeHtml(v.label) + '</span>'
      + '<span class="viz-tt-val">' + escapeHtml(v.txt) + '</span></div>').join('');

  // 그래프 안쪽에 띄운다 — 오른쪽 끝에서는 왼쪽으로 붙인다
  const fr = fig.getBoundingClientRect();
  let left = (row.x / g.W) * rect.width + (rect.left - fr.left) + 12;
  if (left + tip.offsetWidth > fr.width) left = left - tip.offsetWidth - 24;
  tip.style.left = Math.max(2, left).toFixed(0) + 'px';
  tip.style.top = '6px';
  tip.classList.add('is-visible');
}

/** 툴팁 감추기 */
function kwTipHide(fig) {
  const tip = fig.querySelector('.kw-tip');
  const svg = fig.querySelector('.kw-svg');
  if (tip) tip.classList.remove('is-visible');
  if (svg) {
    const cross = svg.querySelector('.kw-cross');
    const hi = svg.querySelector('.kw-hi');
    if (cross) cross.style.opacity = '0';
    if (hi) hi.innerHTML = '';
  }
}

/** 한국 상세 화면 전체 */
function renderKorea() {
  const root = document.getElementById('worldclockRoot');
  if (!root) return;
  const city = KR_CITIES[_krCity] || KR_CITIES[0];
  const wx = _krWx[city.ko], nw = _krNews[city.ko];
  const busy = !!_krBusy[city.ko];
  const now = new Date();
  const p = wcParts('Asia/Seoul', now);
  const stamp = `${p.year}-${p.month}-${p.day} ${String(p.h).padStart(2, '0')}:${p.minute}`;

  const pins = KR_CITIES.map((c, i) => {
    const q = krXY(c.lat, c.lon);
    return `<button type="button" class="kr-pin${i === _krCity ? ' is-on' : ''}" data-kr-city="${i}"
        style="left:${q.x.toFixed(2)}%;top:${q.y.toFixed(2)}%" aria-label="${escapeHtml(c.ko)}"
        aria-pressed="${i === _krCity ? 'true' : 'false'}">
        <span class="kr-pin__d"></span><span class="kr-pin__n">${escapeHtml(c.ko)}</span></button>`;
  }).join('');

  // 상세 패널 왼쪽의 '작은 지도' — 같은 지도를 쓰고 고른 도시에만 핀을 찍는다
  const mini = krXY(city.lat, city.lon);
  const miniMap = `<div class="kr-mini">
      <img class="kr-mini__img" src="public/maps/korea.svg" alt="" aria-hidden="true">
      <span class="kr-mini__pin" style="left:${mini.x.toFixed(2)}%;top:${mini.y.toFixed(2)}%"></span>
    </div>`;

  root.innerHTML = `
    <div class="kr-bar">
      <button type="button" class="kr-back" data-kr-back="1">‹ 세계 시간으로 돌아가기</button>
      <span class="kr-bar__t">대한민국 주요 도시 날씨</span>
      <button type="button" class="oc-tool kr-refresh" data-kr-refresh="1"${busy ? ' disabled' : ''}>${busy ? '불러오는 중…' : '↻ 새로 고침'}</button>
    </div>
    <div class="kr-wrap">
      <div class="kr-mapbox">
        <img class="kr-map__img" src="public/maps/korea.svg" alt="대한민국 지도" >
        <div class="kr-pins">${pins}</div>
      </div>
      <div class="kr-panel">
        <div class="kr-phead">
          <span class="kr-phead__c">${escapeHtml(city.ko)}</span>
          <span class="kr-phead__t">${escapeHtml(stamp)} 발표 기준</span>
        </div>
        <div class="kr-pbody">
          ${miniMap}
          <div class="kr-pinfo">${krNowHtml(city, wx)}</div>
        </div>
        <h4 class="kr-h">오늘 · 내일 · 모레 예보</h4>
        ${krForecastHtml(wx)}
        ${kwSectionHtml(city)}
        <h4 class="kr-h">주요 날씨 이슈 <span class="kr-h__s">(${escapeHtml(city.ko)} 관련 최근 기사)</span></h4>
        ${krNewsHtml(city, nw)}
      </div>
    </div>
    <div class="comp-caption">날씨: Open-Meteo · 뉴스: Google 뉴스 검색 · ${escapeHtml(KR_MAP_SRC)}</div>`;
  krWire();
}

/** 한국 화면 배선 — 도시 핀 / 돌아가기 / 새로 고침 */
function krWire() {
  if (_krWired) return;
  const root = document.getElementById('worldclockRoot');
  if (!root) return;
  _krWired = true;
  /* 그래프 툴팁 — root 에 한 번만 건다(다시 그려도 overlay 가 새로 생기므로
     각 그래프에 직접 걸면 리스너가 쌓인다).
     ★ 손가락도 같은 함수를 탄다. touchmove 에서 preventDefault 를 하지 않아
       페이지 스크롤은 그대로 된다. */
  const figOf = (e) => e.target.closest && e.target.closest('.kw-figure');
  root.addEventListener('mousemove', (e) => {
    const fig = figOf(e); if (fig) kwTipAt(fig, e.clientX);
  });
  root.addEventListener('mouseleave', (e) => {
    const fig = figOf(e); if (fig) kwTipHide(fig);
  }, true);
  root.addEventListener('mouseout', (e) => {
    const fig = figOf(e);
    if (fig && !fig.contains(e.relatedTarget)) kwTipHide(fig);
  });
  root.addEventListener('touchstart', (e) => {
    const fig = figOf(e);
    if (fig && e.touches && e.touches[0]) kwTipAt(fig, e.touches[0].clientX);
  }, { passive: true });
  root.addEventListener('touchmove', (e) => {
    const fig = figOf(e);
    if (fig && e.touches && e.touches[0]) kwTipAt(fig, e.touches[0].clientX);
  }, { passive: true });
  root.addEventListener('click', (e) => {
    const fig = figOf(e); if (fig) kwTipAt(fig, e.clientX);   // 클릭으로도 뜬다
    const back = e.target.closest && e.target.closest('[data-kr-back]');
    if (back) { krClose(); return; }
    const rf = e.target.closest && e.target.closest('[data-kr-refresh]');
    if (rf) { krLoad(_krCity, true); kwLoad(KR_CITIES[_krCity], true); return; }
    const rg = e.target.closest && e.target.closest('[data-kw-range]');
    if (rg) {                                  // 기간 버튼 — 추이만 다시 받는다
      _kwRange = +rg.dataset.kwRange;
      renderKorea();
      kwLoad(KR_CITIES[_krCity], false);
      return;
    }
    const pin = e.target.closest && e.target.closest('[data-kr-city]');
    if (!pin) return;
    _krCity = +pin.dataset.krCity;
    renderKorea();
    krLoad(_krCity, false);   // 도시를 고를 때마다 최신인지 확인하고 필요하면 새로 받는다
    kwLoad(KR_CITIES[_krCity], false);
  });
}

/** 서울 마커에서 진입 */
function krOpen() {
  _krOn = true;
  _krCity = 0;
  wcHideTip();
  _wcOpen = null;
  renderKorea();
  krLoad(_krCity, false);
  kwLoad(KR_CITIES[_krCity], false);
}

/** 세계 시간으로 복귀 — 기존 렌더 함수를 그대로 부른다(세계지도 로직 미변경) */
function krClose() {
  _krOn = false;
  renderWorldClock();
}

/** [업데이트]에 연결: Open-Meteo로 18개 도시 날씨 1회 요청 → 마커 표시.
 *  실패해도 마커·시계는 뜨고 기온만 '—'. */
async function updateWorldWeather() {
  // 먼저 마커부터 표시(시계 동작 보장). 날씨는 도착하면 채우고, 실패/지연이면 '—' 유지
  _wcShown = true;
  _wcWeather = null;
  if (!_krOn) renderWorldClock();   // 한국 상세 화면을 보고 있으면 그대로 둔다
  const ctrl = ('AbortController' in window) ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 8000) : null;  // 지연 방어(무한 대기 방지)
  try {
    const lat = WORLD_CITIES.map((c) => c.lat).join(',');
    const lon = WORLD_CITIES.map((c) => c.lon).join(',');
    const url = 'https://api.open-meteo.com/v1/forecast'
      + `?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`;  // 15개 1회 요청
    const res = await fetch(url, { cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    const arr = Array.isArray(data) ? data : [data];  // 다중 좌표 → 배열(도시 순서와 매칭)
    _wcWeather = WORLD_CITIES.map((c, i) => {
      const cur = arr[i] && arr[i].current;
      return cur ? { temp: cur.temperature_2m, code: cur.weather_code } : null;
    });
  } catch (e) {  // 날씨 실패해도 시계는 동작(기온 '—')
    console.warn('[worldclock] weather fail:', e);
    _wcWeather = null;
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!_krOn) renderWorldClock();  // 날씨 반영해 재렌더(실패 시 '—'). 한국 화면 중이면 유지
}

/** [초기화]: 마커 제거하고 회색 지도 + 안내 상태로 */
function resetWorldClock() {
  _krOn = false;        // 한국 상세 화면도 닫는다
  _wcShown = false;
  _wcWeather = null;
  _wcOpen = null;
  _wcRoute = false; _wcSea = false; _wcFrom = 0; _wcTo = null; _wcZoom = { k: 1, x: 0, y: 0 };
  document.removeEventListener('click', wcOutside);
  renderWorldClock();
}

/** 세계 시간 초기화: 지도 렌더 + 30초 인터벌(중복 방지 위해 기존 타이머 정리 후 재설정) */
function initWorldClock() {
  renderWorldClock();
  if (_wcTimer) clearInterval(_wcTimer);  // useEffect 정리(cleanup) 대응 — 중복 인터벌 방지
  _wcTimer = setInterval(wcTick, 30000);  // 30초마다 시각 갱신(분 단위만 표시)
}

/** 데이터 변경 시 데이터 의존 섹션 재렌더 */
function refreshSections() {
  renderSimmonsNews();
  renderInstagram();      // 순수 추가: SIMMONS IG (소식 카드 바로 아래)
  renderCompetitor();
  renderBrands();
  renderPatent();         // ★ 빠져 있었다 — 초기화해도 특허 카드가 그대로 남았다
  renderMaterial();
  renderFx();
  renderExhMap();       // 전시회: 데이터 없으면 '준비중' 빈 상태
  renderExhList();
  renderExhExtra();     // 전용 화면(#exh) 아래 3블록
  updateDashHeader();
  buildSearchIndex();   // 섹션 데이터가 바뀌면 검색 인덱스도 같이 갱신한다
}

/** 대시보드 헤더의 "마지막 업데이트" 표시.
 *  자동 날짜를 넣지 않는다 — [업데이트] 전에는 항상 미갱신("—") 상태로 둔다. */
function updateDashHeader() {
  /* no-op: 업데이트 시각은 [업데이트] 버튼 핸들러에서만 설정한다 */
}

/* ============================================================
   초기화
   ============================================================ */
document.addEventListener('DOMContentLoaded', () => {
  initNav();
  initUpload();
  initSearch();       // 통합 검색 (헤더 우측)
  initUpdate();
  // 로드 시 항상 "초기 상태(데이터 없음)"로 시작한다.
  // 저장된 값/기본 CSV를 자동으로 불러오지 않는다 — 데이터는 오직 [업데이트]로만 채운다.
  refreshSections(); // 빈 STORE → 모든 섹션 "준비중" 빈 상태
  initWorldClock();  // 세계 시간: 업데이트와 무관하게 로드 즉시 실시간 표시
  initHeroDate();    // 히어로 배너 우측 상단 '오늘 날짜'
  buildSearchIndex();  // 페이지 로드 시 통합 검색 인덱스 1차 생성
});

/** 히어로 배너의 현재 날짜.
 *  ★ '마지막 업데이트'(#dashUpdated)와는 다른 값이다 — 저쪽은 수집 시각,
 *    이쪽은 보는 사람의 오늘이다. 둘을 같은 칸에 섞지 않는다.
 *  ★ 서버가 아니라 브라우저 로컬 시간 기준이다(표기용이라 데이터에 관여하지 않는다). */
function initHeroDate() {
  const el = document.getElementById('heroDate');
  if (!el) return;
  const d = new Date();
  const wk = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
  el.textContent = d.getFullYear() + '. '
    + String(d.getMonth() + 1).padStart(2, '0') + '. '
    + String(d.getDate()).padStart(2, '0') + ' (' + wk + ')';
}

/* 헤더의 [보고서 다운로드] 버튼은 통합 검색창으로 교체했다(initReport 제거).
   인쇄용 스타일(@media print)은 그대로 살아 있으므로 브라우저 인쇄(Ctrl+P)로
   여전히 보고서를 뽑을 수 있다. 버튼을 다른 자리에 두고 싶으면
   window.print() 를 부르는 버튼 하나만 다시 붙이면 된다. */

/* ============================================================
   실시간 업데이트 — 백엔드 /api/update
   서버(python dashboard_server.py) 실행 중일 때만 동작.
   ============================================================ */



/** API 기본 경로 — 상대경로('/api/update')로 호출한다.
 *  같은 출처에서 서빙되므로(로컬: dashboard_server.py, 배포: Vercel) 절대주소가 필요 없다. */
const API_BASE = '';

/** [초기화] 버튼: 서버 호출 없이 화면 상태만 처음(준비중)으로 되돌린다 */
function resetDashboard() {
  if (!window.confirm('초기화할까요?')) return;
  // 업데이트/기본값으로 채워졌던 모든 섹션 데이터 제거 → 각 섹션 "준비중" 빈 상태
  Object.keys(STORE).forEach((k) => delete STORE[k]);
  _simmonsNews = null;  // 시몬스 코리아 소식 비우기
  clearSimmonsNew();    // SIMMONS NEW(공식몰 신제품) 비우기 + 2초 넘김 멈춤
  _igData = null;       // SIMMONS IG 비우기
  _matReady = false; _matYear = null; _matUsdKrw = null; // 원자재: 업데이트 전 초기 상태
  _mtTree = { open: null, pick: null }; mtTreeSave();   // 원자재 가지치기: 뿌리만
  _msData = null;       // 시황 해설(배지·변곡점·요인) 비우기
  _iiData = null;       // ICIS 6단 패널(변동요인·타임라인·시사점) 비우기
  _sriData = null;      // 해상 정시성 5단 패널 비우기
  _xsiData = null; _xsiRoute = null; _xsiRange = null; _xsiChart = null;  // 운임지수 비우기
  _xsiiData = null;     // 운임지수 4단 해설 비우기
  _oilIns = null;       // 국제유가 인사이트 비우기
  _oilpIns = null;      // 석유제품 인사이트 비우기
  _icisForecast = null; // 순수 추가: 예측 초기화(섹션 숨김)
  _srData = null; _srYear = null; _srChart = null; // 해상 정시성 비우기
  _srForecast = null; // 순수 추가: 정시성 예측 초기화(섹션 숨김)
  _ocData = null; _ocForm = null; _ocQuery = null; _ocView = 'table'; _oilChart = null; // 국제유가(원유) 비우기
  _opData = null; _opForm = null; _opQuery = null; _opView = 'chart'; _opChart = null; // 국제유가(제품) 비우기
  // 순수 추가: KOIMA 부문별 지수 → 1단계(데이터 없음)로 복귀
  _koimaData = null; _koimaCat = null; _koimaEnd = null; _koimaRange = null; _koimaChart = null;
  // 순수 추가: KOIMA 일일 국제원자재가격 → 1단계로 복귀
  _swData = null; _kpData = null; _kpCat = null; _kpItem = null; _kpRange = null; _kpChart = null;
  _kpDate = null; _kpBusy = false; _kpEv = '';
  _domestic = null; _domesticFeatured = null;       // 국내 브랜드 비우기
  _globalBrands = null; _globalFeatured = null;     // 국외 브랜드 비우기
  _competitors = null;      // 경쟁사(국외 SEC) 데이터 비우기
  /* ★ 여기까지만 비우면 화면에 데이터가 남는다 — 국내 실적·해외 슬립테크·
     글로벌 매트리스·특허는 정적 JSON 에서 온 별도 상태라 STORE 를 지워도
     그대로 남아 있었다. 초기화는 '화면이 비는 것'까지가 초기화다. */
  _smData = null;           // 국내 시몬스·경쟁사 실적·점유율 비우기
  _gsData = null;           // 해외 슬립테크 시장·기업 비우기
  _gmm = null;              // 글로벌 매트리스 시장 규모 비우기
  _ptData = null;           // KIPRIS 특허 비우기
  _sideView = null;         // 분기 실적 탭 미선택으로
  _brandSide = 'kr';        // 신제품·브랜드는 기본(국내)으로
  _fx = null;           // 환율 비우기
  _fxa = null;          // 환율 현황 카드·AI 해석 비우기(카드가 남아 있으면 초기화가 아니다)
  _sq = null;           // 경쟁사 주가 비우기
  Object.keys(_sqd).forEach((k) => delete _sqd[k]);   // 상세(캔들·종목정보) 캐시도 비운다
  _fxStage = null;      // 2단계 상세에서 보고 있었다면 목록으로 되돌린다
  _fxdRange = null; _fxdTab = 'chart'; _fxdCandle = '1d';
  _fxChart = null;      // 환율 추이 차트 캐시 비우기
  _exh = null; _exhErr = null; _exhCal = true; _exhYear = null; _exhMon = null;   // 글로벌 매트리스 산업 관련 전시·컨퍼런스 비우기('준비중'으로 되돌린다)
  _fxCur = null;        // 선택 통화(배열) 미선택으로 리셋
  _fxMonths = null;     // 환율 추이 기간 미선택 상태로 리셋
  _fxReport = false;    // 환율 리포트 접기
  // "마지막 업데이트" 텍스트 되돌리기
  const lbl = document.getElementById('lastUpdated');
  if (lbl) lbl.textContent = '아직 업데이트하지 않았습니다';
  const dashUpd = document.getElementById('dashUpdated');
  if (dashUpd) dashUpd.textContent = '—';
  resetWorldClock();  // 세계 시간: 마커 제거 → 회색 지도 + 안내
  // 원자재·시장·경쟁사·뉴스 재렌더(빈 STORE → emptyState/데이터 부족)
  refreshSections();
}

/* ── 데이터 로드: 사전 수집 JSON 우선, 실패 시 실시간 수집으로 폴백 ──────────
   GitHub Actions 가 매일 새벽 public/data/dashboard.json 을 만들어 커밋한다.
   그 파일을 읽으면 즉시 완료된다(콜드 수집은 약 30초).
   파일이 없거나 못 읽으면 종전처럼 /api/update 가 직접 수집한다(로컬 개발 등). */
const DASH_DATA_URL = 'public/data/dashboard.json';

/** {data, source:'static'|'live'} 반환. 둘 다 실패하면 throw. */
async function fetchDashboardData() {
  try {
    const r = await fetch(DASH_DATA_URL, { cache: 'no-store' });
    if (r.ok) {
      const d = await r.json();
      if (d && d.sections && Object.keys(d.sections).length) {
        console.log('[update] 사전 수집 데이터 사용:', d.updated_at);
        return { data: d, source: 'static' };
      }
      console.warn('[update] 사전 수집 파일이 비어 있음 → 실시간 수집으로 폴백');
    } else if (r.status !== 404) {
      console.warn('[update] 사전 수집 파일 HTTP', r.status, '→ 실시간 수집으로 폴백');
    }
  } catch (e) {
    console.warn('[update] 사전 수집 파일 읽기 실패 → 실시간 수집으로 폴백:', e);
  }
  const res = await fetch(API_BASE + '/api/update', { method: 'GET', cache: 'no-store' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return { data: await res.json(), source: 'live' };
}

/** 순수 추가: /api/update 응답에서 '건너뜀(캐시)'·'실패' 섹션을 요약한 문구.
 *  사용자가 "안 돈 것"과 "이미 최신이라 건너뛴 것"을 구분할 수 있게 한다. */
function updateStatusNote(data) {
  const secs = (data && data.sections) || {};
  const skipped = [], failed = [];
  Object.keys(secs).forEach((k) => {
    const v = secs[k];
    if (!v || typeof v !== 'object') return;
    if (v.cached) skipped.push(SECTION_LABELS[k] || k);
    else if (v.status && v.status !== 'ok') failed.push(SECTION_LABELS[k] || k);
  });
  if (skipped.length) console.log('[update] 건너뜀(캐시 재사용):', skipped.join(', '));
  if (failed.length) console.warn('[update] 수집 실패:', failed.join(', '));
  let s = '';
  if (skipped.length) s += ` · 건너뜀 ${skipped.length}건(${skipped.join(', ')})`;
  if (failed.length) s += ` · 실패 ${failed.length}건(${failed.join(', ')})`;
  return s;
}

/** 섹션 키 → 사람이 읽는 이름(위 문구 전용) */
const SECTION_LABELS = {
  simmons_news: '시몬스 소식', usd_krw: '환율(USD)', schedule_reliability: '해상 정시성',
  oil_crude: '국제유가(원유)', oil_product: '국제유가(제품)', domestic: '국내 브랜드', global_brands: '국외 브랜드',
  competitors: '경쟁사 실적', fx: '환율', icis_forecast: '주원료 예측',
  sr_forecast: '정시성 예측', koima_index: 'KOIMA 월간지수',
  us_ppi: '미국 매트리스 PPI',
};

/** [업데이트] 버튼: /api/update 호출 → 마지막 업데이트 시각 + 원자재 섹션 갱신 */
function initUpdate() {
  const btn = document.getElementById('updateBtn');
  const lbl = document.getElementById('lastUpdated');
  const clearBtn = document.getElementById('clearBtn');
  if (clearBtn) clearBtn.addEventListener('click', resetDashboard);
  if (!btn) return;

  btn.addEventListener('click', async () => {
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = '불러오는 중…';
    /* ★ 업데이트 직후에는 탭만 보이고 콘텐츠는 비운다 — 어느 쪽을 볼지는
       사용자가 고른다(자동 선택하지 않는다). */
    _sideView = null;
    updateWorldWeather();  // 세계 시간: Open-Meteo 날씨(서버 /api/update와 독립) → 마커 표시
    // 순수 추가: KOIMA 일일가격 — 미리 수집해 둔 정적 JSON 로드(즉시 완료).
    // await 하지 않는다 — 다른 카드가 이 로드를 기다리지 않게 한다.
    fetchKoimaPrice();
    fetchSteelWire();
    // 순수 추가: 국내 실적·점유율 정적 JSON. await 하지 않는다 —
    // 다른 카드가 이 로드를 기다리지 않게 하고, 끝나면 스스로 다시 그린다.
    fetchSimmonsMarket();
    // 순수 추가: 시몬스 재무제표(DART 감사보고서) — '최근 실적 추이' 카드 전용.
    // 위와 같은 이유로 await 하지 않는다. 실패해도 그 카드에만 사유가 뜨고
    // 같은 섹션의 다른 카드는 영향을 받지 않는다.
    fetchSimmonsFinancials();
    // 순수 추가: 국외 해외 슬립테크 시장·기업 정적 JSON (위와 같은 이유로 await 안 한다)
    fetchGlobalSleepTech();
    // 순수 추가: 글로벌 매트리스 시장 규모 — 월 1회 수집해 둔 캐시를 읽는다.
    fetchMattressMarket();
    // 순수 추가: KIPRIS 특허 — 하루 1회 수집해 둔 정적 JSON (위와 같은 이유로 await 안 한다)
    /* ★ 특허 트리도 처음으로 — 항목 버튼만 보이고, 항목을 눌러야 내용이 나온다 */
    _ptTree = { open: PT_TREE_ROOT, pick: null }; ptTreeSave();
    fetchPatents();
    // 순수 추가: 환율 현황 카드 + AI 해석 — 하루 1회 수집해 둔 정적 JSON.
    // await 하지 않는다(다른 카드가 기다리지 않게). 실패하면 카드는 실시간
    // 시세로 그려지고 해석 자리만 이유를 띄운다 — 섹션이 비지는 않는다.
    fetchFxAnalysis();
    // 순수 추가: 경쟁사 주가 — 하루 1회 수집해 둔 정적 JSON.
    // await 하지 않는다. 실패하면 목록에 '주가 조회 일시 불가'가 뜨고
    // 환율 카드·차트는 그대로 동작한다.
    fetchStockQuotes();
    // 순수 추가: 글로벌 매트리스 산업 관련 전시·컨퍼런스 — 커밋된 정적 JSON.
    // ★ 예전에는 페이지 로드 때 바로 불렀는데, 그러면 [업데이트] 를 누르기도 전에
    //   이 카드만 내용이 차 있어 다른 섹션과 어긋났다. 다른 카드와 같은 시점에 채운다.
    fetchExhibitions();
    // 순수 추가: SIMMONS IG — 커밋된 instagram.json 을 읽는다(Apify 호출 없음).
    // await 하지 않는다 — 다른 카드가 이 로드를 기다리지 않게 한다.
    fetchInstagram();
    // 순수 추가: 시황 해설(구조적·단기 요인 + 변곡점). 위와 같은 이유로 await 안 한다.
    fetchInsights();
    // 순수 추가: ICIS 6단 패널(변동요인·타임라인·시사점). 위와 같은 이유로 await 안 한다.
    fetchIcisInsights();
    // 순수 추가: 해상 정시성 5단 패널. 위와 같은 이유로 await 안 한다.
    fetchSrInsights();
    // 순수 추가: 컨테이너 운임지수(XSI-C). 미리 수집해 둔 정적 JSON 이라 즉시 끝난다.
    // ★ 갱신 뒤에도 항로는 다시 고르게 한다 — 새로 받은 값이 '고르지도 않았는데'
    //   떠 있는 일이 없도록 선택을 비우고 시작한다.
    _xsiRoute = null; _xsiRange = null; _xsiChart = null;
    fetchXsi();
    // 순수 추가: 해상 운임 지수(NLIC·Drewry). 미리 수집해 둔 정적 JSON 이라 즉시 끝난다.
    /* ★ 업데이트하면 고른 것을 비운다 — 단추만 보이는 처음 상태로 */
    _friPick = ''; _friWay = ''; _friMini = ''; _friOne = ''; _friSub = '';
    _kcciMini = ''; _kcciSpan = '1y'; _kcciCodes = false; _kcciMinisOpen = false;
    _scfiMini = ''; _scfiMinisOpen = false; _knBarsOpen = false; _knLane = ''; _scfiLane = ''; _scfiZoom = false; _kcciSel = ''; _kcciZoom = false;
    /* ★ 원자재 가지치기도 처음으로 — '원자재 동향' 버튼만 보이고, 눌러야 항목이,
       항목을 눌러야 카드가 나온다 */
    _mtTree = { open: null, pick: null }; mtTreeSave();
    loadFreightIndex().then(renderMaterial);
    // ★ KOIMA 부문별 지수도 같은 규칙 — 갱신 뒤에도 부문을 다시 고르게 한다.
    //   (applyKoimaUpdate 에서도 비우지만, 응답이 늦거나 실패해도 이전 선택이
    //    남아 데이터가 떠 있지 않도록 누른 시점에 먼저 비운다)
    _koimaCat = null; _koimaEnd = null; _koimaRange = null; _koimaChart = null;
    // 순수 추가: 운임지수 4단 해설(구간·요인·전망·전략). 위와 같은 이유로 await 안 한다.
    fetchXsiInsights();
    // 순수 추가: 국제유가 인사이트(구간·요인·시나리오·시사점). 위와 같은 이유로 await 안 한다.
    fetchOilInsights();
    // 순수 추가: 석유제품 인사이트. 위와 같은 이유로 await 안 한다.
    fetchOilpInsights();
    // 순수 추가: KOIMA 부문별 지수 해설(부문별 변동요인·시사점). 위와 같은 이유로 await 안 한다.
    fetchKoimaInsights();
    // 순수 추가: 일일 국제원자재가격 해설(품목별 변동요인·시사점). 위와 같은 이유로 await 안 한다.
    fetchKpInsights();
    try {
      const { data, source } = await fetchDashboardData();
      // 순수 추가: 데이터 출처(사전 수집/실시간) + 캐시로 '건너뛴'·'실패한' 수집기를
      // 기존 라벨 뒤에 덧붙인다. (레이아웃은 그대로 — 문구만 늘린다)
      if (lbl && data.updated_at) lbl.textContent = '마지막 업데이트: ' + data.updated_at
        + updateStatusNote(data);
      const dashUpd = document.getElementById('dashUpdated');
      if (dashUpd && data.updated_at) dashUpd.textContent = data.updated_at;
      const askAsOf = document.getElementById('askAsOf');   // AI 어시스턴트 머리글 '데이터 기준'
      if (askAsOf && data.updated_at) askAsOf.textContent = data.updated_at;
      applyFxUpdate(data);
      applyMaterialUpdate(data);
      applyKoimaUpdate(data);  // 순수 추가: KOIMA 부문별 지수(반드시 applyMaterialUpdate 뒤)
      applySimmonsNewsUpdate(data);
      applyDomesticUpdate(data);
      applyGlobalBrandsUpdate(data);
      applyCompetitorsUpdate(data);
    } catch (e) {
      if (lbl) lbl.textContent = '업데이트 실패 — 서버 실행을 확인하세요 (' + (e.message || e) + ')';
      console.warn('[update] 실패:', e);
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  });
}


/* ══ 특허 · 신소재 동향 (KIPRIS) ═════════════════════════════════════════
   public/data/kipris-patents.json — kipris_patent.py 가 하루 1회 수집한다.
   ★ 화면에서 KIPRIS API 를 직접 부르지 않는다(무료 티어 월 1,000회).
   ★★ 집계는 여기 한 곳에서만 한다. 기간 필터가 화면에 있으므로 수집기에
     같은 집계를 두면 두 곳이 어긋난다 — 수집기는 '행'만 준다.
   ★★★ 실패를 조용히 넘기지 않는다. 수집기가 남긴 resultCode/resultMsg 를
     화면에 그대로 띄워 '왜 비었는지'를 말한다. */
const PT_DATA_URL = 'public/data/kipris-patents.json';
let _ptData = null;          // {status:'ok'|'error', rows:[…], …}
let _ptFrom = '';           // 기간 필터(YYYY-MM-DD). 빈 값이면 기본 기간
let _ptTo = '';
/* ── 교차 필터 ────────────────────────────────────────────────────────────
   ★ 차트는 '고르는 곳', 아래 목록은 '결과를 보는 곳'으로 나눈다.
     차트까지 필터를 반영하면 등록을 고른 순간 도넛이 등록 100% 가 되어
     다른 유형을 다시 고를 수 없다 — 차트는 기간 안 전체를 계속 보여 준다.
   ★★ 네 축을 동시에 걸 수 있다(예: 2023년 + 등록). 서로 다른 성질이라
     한 번에 하나만 허용할 이유가 없다. */
let _ptCo = '';           // 출원인
let _ptKind = '';         // 출원 유형(등록·공개…)
let _ptYear = '';         // 연도
let _ptCat = '';          // 기술 분야(catLabel)
/* 키워드(워드클라우드에서 고른 말). 행마다 words 배열에 어떤 키워드가 걸렸는지
   이미 들어 있어서(수집기가 kipris_taxonomy.json 사전으로 표시해 둔다) 따로
   찾아볼 것 없이 그대로 거를 수 있다 — 워드클라우드의 건수도 같은 배열을 센 값이다. */
let _ptKw = '';           // 키워드
let _ptPage = 1;          // 목록 페이지(1부터)
const PT_PAGE_SIZE = 20;  // 한 페이지에 보여 줄 건수

/** 지금 걸린 필터 목록 — 안내줄과 해제 버튼이 이것을 읽는다. */
function ptActiveFilters() {
  const out = [];
  if (_ptYear) out.push({ k: 'year', v: _ptYear, label: _ptYear + '년' });
  if (_ptKind) out.push({ k: 'kind', v: _ptKind, label: _ptKind });
  if (_ptCat) out.push({ k: 'cat', v: _ptCat, label: _ptCat });
  if (_ptCo) out.push({ k: 'co', v: _ptCo, label: _ptCo });
  if (_ptKw) out.push({ k: 'kw', v: _ptKw, label: '키워드 ' + _ptKw });
  return out;
}

/** 걸린 필터를 모두 통과한 행만 남긴다. skip='co' 면 출원인 필터만 빼고 거른다. */
function ptApplyFilters(rows, skip) {
  return rows.filter((r) => {
    if (_ptYear && String(r.date || '').slice(0, 4) !== _ptYear) return false;
    if (_ptKind && (r.kind || '미표기') !== _ptKind) return false;
    if (_ptCat && (r.catLabel || '기타/미분류') !== _ptCat) return false;
    if (_ptCo && skip !== 'co' && (r.company || '미표기') !== _ptCo) return false;
    if (_ptKw && (r.words || []).indexOf(_ptKw) < 0) return false;
    return true;
  });
}

/** 필터 하나를 켜고 끈다(같은 값을 다시 누르면 해제). */
function ptToggleFilter(kind, value) {
  const v = String(value || '');
  if (kind === 'year') _ptYear = (_ptYear === v) ? '' : v;
  else if (kind === 'kind') _ptKind = (_ptKind === v) ? '' : v;
  else if (kind === 'cat') _ptCat = (_ptCat === v) ? '' : v;
  else if (kind === 'co') _ptCo = (_ptCo === v) ? '' : v;
  else if (kind === 'kw') _ptKw = (_ptKw === v) ? '' : v;
  _ptPage = 1;              // 조건이 바뀌면 첫 페이지부터
  ptTreeShowResult();
  renderPatent();
}

function ptClearFilters() {
  _ptCo = ''; _ptKind = ''; _ptYear = ''; _ptCat = ''; _ptKw = '';
  _ptPage = 1;
  renderPatent();
}

/** 2자리 국가코드 → ISO_LONLAT 이 쓰는 3자리 코드.
 *  ★ EP(유럽특허청)·WO(WIPO)는 나라가 아니라 지도에 찍지 않는다 — 아래 목록으로 뺀다. */
const PT_ISO2 = {
  KR: 'KOR', US: 'USA', JP: 'JPN', CN: 'CHN', DE: 'DEU', GB: 'GBR', FR: 'FRA',
  CA: 'CAN', AU: 'AUS', IN: 'IND', TW: 'TWN', RU: 'RUS', BR: 'BRA', IT: 'ITA',
  ES: 'ESP', NL: 'NLD', SE: 'SWE', CH: 'CHE', AT: 'AUT', BE: 'BEL', DK: 'DNK',
  FI: 'FIN', NO: 'NOR', PL: 'POL', MX: 'MEX', ID: 'IDN', VN: 'VNM', TH: 'THA',
  SG: 'SGP', MY: 'MYS', PH: 'PHL', TR: 'TUR', IL: 'ISR', ZA: 'ZAF', NZ: 'NZL',
};
const PT_NONCOUNTRY = { EP: '유럽특허청(EPO)', WO: 'WIPO 국제출원', EA: '유라시아특허청' };

async function fetchPatents() {
  try {
    const res = await fetch(PT_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + PT_DATA_URL + ') — python kipris_patent.py 를 먼저 실행하세요');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || typeof d !== 'object') throw new Error('형식이 올바르지 않습니다');
    /* ★ status:'error' 도 정상 응답이다 — 수집기가 남긴 이유를 화면이 보여줘야 하니
       여기서 예외로 바꾸지 않고 그대로 넘긴다. */
    _ptData = d;
  } catch (e) {
    _ptData = { status: 'error', reason: (e && e.message) || String(e), _loadFailed: true };
    console.warn('[kipris] 로드 실패:', e);
  }
  renderPatent();
}

/* ── 집계 헬퍼 ─────────────────────────────────────────────────────────── */

/** 수집 기간 안에서 필터가 고른 구간. 필터가 비면 수집 기간 그대로. */
/** 데이터가 실제로 존재하는 범위. 수집 설정(period)이 아니라 행에서 센다.
 *  ★ period 는 '오늘로부터 20년'이라는 계산값이어서, 데이터가 없는 구간까지
 *    기본값으로 잡혔다(2006-09-09 같은 임의의 날짜). 있는 것만 보여 준다. */
function ptDataSpan() {
  const rows = (_ptData && Array.isArray(_ptData.rows)) ? _ptData.rows : [];
  const ds = rows.map((r) => r.date).filter(Boolean).sort();
  return ds.length ? { from: ds[0], to: ds[ds.length - 1] } : { from: '', to: '' };
}

/** 오늘 날짜(YYYY-MM-DD). 현지 시각 기준으로 만든다.
 *  ★ toISOString() 은 UTC 라 한국에서 오전에 열면 어제가 나온다. */
function ptToday() {
  const d = new Date();
  const p2 = (v) => (v < 10 ? '0' + v : String(v));
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}

/** 처음 열었을 때의 조회 기간 — 2020-01-01 ~ 오늘.
 *  ★ 전체 데이터(2007년~)를 기본으로 두면 20년 치가 한 화면에 눌려 최근 흐름이
 *    안 보인다. 최근 몇 해를 기본으로 하고, 더 과거는 달력에서 시작일을
 *    직접 당겨 고른다(min 이 데이터 최초 출원일이다).
 *  ★★ 오늘 날짜는 실행 시점에 만든다(하드코딩하지 않는다).
 *  ★★★ 데이터가 2020년 이후에만 있으면 시작일을 데이터 시작으로 당긴다 —
 *    데이터가 없는 구간을 기본값으로 들고 있을 이유가 없다. */
const PT_DEFAULT_FROM = '2020-01-01';
function ptDefaultRange() {
  const sp = ptDataSpan();
  const today = ptToday();
  const from = (sp.from && sp.from > PT_DEFAULT_FROM) ? sp.from : PT_DEFAULT_FROM;
  return { from: from, to: today };
}

function ptRange() {
  const def = ptDefaultRange();
  return { from: _ptFrom || def.from, to: _ptTo || def.to };
}

/** 구간과 '같은 길이의 직전 1년' 구간(전년 동기 비교용). */
function ptPrevRange(r) {
  const shift = (s) => {
    if (!s) return '';
    const y = Number(s.slice(0, 4));
    return isFinite(y) ? (y - 1) + s.slice(4) : '';
  };
  return { from: shift(r.from), to: shift(r.to) };
}

function ptRows(range) {
  const rows = (_ptData && Array.isArray(_ptData.rows)) ? _ptData.rows : [];
  if (!range || !range.from || !range.to) return rows;
  return rows.filter((r) => r.date >= range.from && r.date <= range.to);
}

function ptCount(rows, fn) { return rows.filter(fn).length; }

/* ── 공개 지연 ──────────────────────────────────────────────────────────
   특허는 출원 뒤 약 1년 6개월이 지나 공개된다. 그래서 최근 연도는 아직 덜
   잡히고, 그 낮은 수치를 '출원이 줄었다'로 읽으면 안 된다.
   ★ 판정: 그 해 12-31 에 18개월을 더한 날이 데이터 기준일보다 앞서면 '마무리'.
     (예전에는 '올해 − 2년' 이라는 어림이었다. 기준일이 상반기일 때 어긋난다 —
      2027-01 이면 어림은 2025 를 마무리로 쳤지만, 실제로는 2027-06-30 이
      지나야 마무리다.)
   ★ 기준일은 화면의 '데이터 기준'과 같은 값(ptToday)을 쓴다. */
const PT_PUB_LAG_MONTHS = 18;
/* 두 평균의 차이가 이 안이면 '비슷합니다'로 쓴다(없는 차이를 만들지 않는다) */
const PT_SIMILAR_PCT = 10;

/** 공개가 마무리된 마지막 연도. */
function ptSettledMaxYear(asOf) {
  const base = asOf || ptToday();
  let y = Number(base.slice(0, 4));
  /* y 년 12-31 에 18개월 — 없는 날(6-31)은 그 달 말일로 당긴다.
     Date.UTC(y, 12+LAG, 0) 이 '11+LAG 월의 말일'이라 그대로 맞는다
     (setUTCMonth 로 더하면 6-31 이 7-01 로 넘어가 하루가 어긋난다). */
  while (y > 1900) {
    const d = new Date(Date.UTC(y, 12 + PT_PUB_LAG_MONTHS, 0));
    if (d.toISOString().slice(0, 10) <= base) return y;
    y -= 1;
  }
  return Number(base.slice(0, 4));
}

/** 증감 배지 — 기준이 0이면 비율을 만들지 않는다.
 *  ★ 비교 건수를 같이 적는다. 모수가 작으면 비율이 부풀어 보인다
 *    (신소재 1건 → 0건이 ▼100% 로 읽히던 자리다). 괄호 안 건수로 바로 확인된다.
 *  ★ 변동이 없으면 '– 0.0%' 대신 '변동 없음'이라고 쓴다.
 *  ★ vs 로 비교 대상 이름을 받는다 — '최근 3년 출원'은 전년 동기가 아니라
 *    직전 3년과 견주므로(ptKpiCards 의 prior3) 라벨도 그렇게 적는다. */
function ptDelta(now, before, isPct, vs) {
  const label = vs || '전년 동기';
  const cnt = (n) => n.toLocaleString('ko-KR') + '건';
  if (before == null) {
    return '<span class="pt-kpi__d pt-kpi__d--na">—<i>' + escapeHtml(label) + ' 비교 불가</i></span>';
  }
  if (!isPct && !before) {
    return '<span class="pt-kpi__d pt-kpi__d--flat">' + escapeHtml(label) + ' 0건'
      + (now ? '<i>(0건 \u2192 ' + cnt(now) + ')</i>' : '') + '</span>';
  }
  const v = isPct ? (now - before) : ((now - before) / before * 100);
  const up = v > 0, flat = Math.abs(v) < 0.05;
  const cls = flat ? 'flat' : (up ? 'up' : 'down');
  const head = flat ? '변동 없음'
    : (up ? '▲ ' : '▼ ') + Math.abs(v).toFixed(1) + (isPct ? '%p' : '%');
  return '<span class="pt-kpi__d pt-kpi__d--' + cls + '">' + head
    + '<i>' + escapeHtml(label)
    + (isPct ? '' : ' (' + cnt(before) + ' \u2192 ' + cnt(now) + ')') + '</i></span>';
}

/* ── KPI 카드 꾸밈 ──────────────────────────────────────────────────────
   ★ 포인트 색은 장식이다. 숫자와 ▲▼ 는 대시보드 공통 규칙(상승 빨강 ·
     하락 파랑)을 그대로 쓴다.
   ★ 아이콘은 인라인 SVG 로 직접 그린다(새 이미지 파일을 쓰지 않는다). */
/* ★ 아이콘이 같은 색 옅은 바탕 위에 놓이므로 비텍스트 대비 3:1 을 넘겨야 한다.
   차트 선 색(#3B82F6·#F59E0B …)을 그대로 쓰면 주황이 1.95:1 까지 떨어진다 —
   한 단계 진한 값으로 내렸다. */
const PTK_TONES = { all: '#2563EB', ours: '#7C3AED', rivals: '#0B7F5E',
  mat: '#B45309', last3: '#BE185D' };
const PTK_ICONS = {
  all: '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3"/>',
  ours: '<path d="M2.5 13.5V5l4.5-2.5V13.5"/><path d="M7 7l6.5 2v4.5"/><path d="M1.5 13.5h13"/>'
    + '<path d="M4 7h1M4 9.5h1M9.5 10h1"/>',
  rivals: '<circle cx="5.5" cy="5.5" r="2"/><circle cx="11" cy="6.5" r="1.6"/>'
    + '<path d="M2 13c0-2 1.6-3.2 3.5-3.2S9 11 9 13"/><path d="M9.5 13c0-1.5 1-2.4 2.3-2.4S14 11.5 14 13"/>',
  mat: '<path d="M6.4 2.5v3.8L3.2 11.6A1.2 1.2 0 0 0 4.2 13.5h7.6a1.2 1.2 0 0 0 1-1.9L9.6 6.3V2.5"/>'
    + '<path d="M5.6 2.5h4.8"/><path d="M5 9.8h6"/>',
  last3: '<circle cx="8" cy="8.5" r="5.5"/><path d="M8 5.5v3.2l2.2 1.3"/><path d="M8 1.5v1.6"/>',
};
function ptkIcon(kind, tone) {
  return '<span class="ptk__ico" style="--xt:' + tone + '" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"'
    + ' stroke-linecap="round" stroke-linejoin="round">' + (PTK_ICONS[kind] || '') + '</svg></span>';
}

/** 연도별 건수 — 고른 기간의 행에서 그때그때 센다(값을 만들지 않는다). */
function ptYearCounts(rows, fn) {
  const yc = {};
  rows.forEach((r) => {
    const y = (r.date || '').slice(0, 4);
    if (!y) return;
    if (fn && !fn(r)) return;
    yc[y] = (yc[y] || 0) + 1;
  });
  return Object.keys(yc).sort().map((y) => ({ y: Number(y), n: yc[y] }));
}

/** 카드 배경 미니 면적 차트.
 *  ★ 공개가 덜 끝난 연도(ptSettledMaxYear 이후)는 점선·옅은 색으로 갈라 그린다
 *    — 그 구간이 낮은 것은 출원이 준 게 아니라 아직 안 잡힌 것이다.
 *  ★ 연도가 2개 미만이거나 전부 0이면 아예 그리지 않는다. */
function ptkSpark(pts, tone) {
  if (!pts || pts.length < 2) return '';
  const maxN = pts.reduce((m, p) => Math.max(m, p.n), 0);
  if (!maxN) return '';
  const W = 150, H = 54, P = 3;
  const X = (i) => P + (i / (pts.length - 1)) * (W - P * 2);
  const Y = (n) => H - P - (n / maxN) * (H - P * 2 - 10);
  const cut = ptSettledMaxYear();
  const d = pts.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.n).toFixed(1)).join(' ');
  /* 덜 잡힌 구간은 마지막 '마무리된 해'부터 점선으로 잇는다 */
  let si = -1;
  pts.forEach((p, i) => { if (p.y <= cut) si = i; });
  const dash = (si >= 0 && si < pts.length - 1)
    ? pts.slice(si).map((p, i) => (i ? 'L' : 'M')
      + X(si + i).toFixed(1) + ' ' + Y(p.n).toFixed(1)).join(' ') : '';
  const solidEnd = (si >= 0 ? si : pts.length - 1);
  const solid = pts.slice(0, solidEnd + 1).map((p, i) => (i ? 'L' : 'M')
    + X(i).toFixed(1) + ' ' + Y(p.n).toFixed(1)).join(' ');
  const area = solid + ' L' + X(solidEnd).toFixed(1) + ' ' + H + ' L' + X(0).toFixed(1) + ' ' + H + ' Z';
  return '<svg class="ptk-sp" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"'
    + ' aria-hidden="true" focusable="false" style="--xt:' + tone + '">'
    + '<title>' + escapeHtml(pts[0].y + '~' + pts[pts.length - 1].y + '년 연도별 건수') + '</title>'
    + (solidEnd > 0 ? '<path class="ptk-sp__a" d="' + area + '"/>' : '')
    + (solidEnd > 0 ? '<path class="ptk-sp__l" d="' + solid + '"/>' : '')
    + (dash ? '<path class="ptk-sp__d" d="' + dash + '"/>' : '')
    + '</svg>';
}

/* ── 1) KPI 5장 ────────────────────────────────────────────────────────── */
function ptKpiCards(cur, prev) {
  /* ★ '해외 출원 비율'을 뺐다 — 해외특허 API 권한이 없어 늘 0% 여서, 측정한
     값처럼 보이면서 아무것도 말해 주지 않았다.
     대신 '최근 3년 출원'을 둔다. 고른 기간의 끝에서 3년을 세고 그 앞 3년과
     비교하므로, 기간 필터를 움직이면 함께 따라오고 추세를 바로 읽을 수 있다. */
  const yEnd = (rowsIn) => {
    const ds = rowsIn.map((r) => r.date).filter(Boolean).sort();
    return ds.length ? Number(ds[ds.length - 1].slice(0, 4)) : null;
  };
  const last3 = (rowsIn, endY) => (endY == null ? 0
    : ptCount(rowsIn, (r) => Number((r.date || '0').slice(0, 4)) > endY - 3));
  const prior3 = (rowsIn, endY) => (endY == null ? 0
    : ptCount(rowsIn, (r) => {
      const y = Number((r.date || '0').slice(0, 4));
      return y > endY - 6 && y <= endY - 3;
    }));
  const eY = yEnd(cur);
  /* ★ 라벨·숫자·계산식은 그대로다. 아이콘·포인트 색·미니차트만 더한다.
     ★ '최근 3년 출원'은 날짜가 아니라 출원연도 단위로 센다(위 last3/prior3).
       비교 대상도 전년 동기가 아니라 '직전 3년'이라 라벨을 그렇게 적는다. */
  const defs = [
    ['전체 특허 출원', cur.length, prev.length, '건', false, 'all', null, null],
    ['시몬스 출원', ptCount(cur, (r) => r.isOurs), ptCount(prev, (r) => r.isOurs),
      '건', false, 'ours', (r) => r.isOurs, null],
    ['경쟁사 출원(합계)', ptCount(cur, (r) => !r.isOurs), ptCount(prev, (r) => !r.isOurs),
      '건', false, 'rivals', (r) => !r.isOurs, null],
    ['신소재 관련', ptCount(cur, (r) => r.newMaterial), ptCount(prev, (r) => r.newMaterial),
      '건', false, 'mat', (r) => r.newMaterial, null],
    ['최근 3년 출원', last3(cur, eY), prior3(cur, eY), '건', false, 'last3', null,
      (eY == null ? null : '출원연도 ' + (eY - 2) + '~' + eY + '년')],
  ];
  return '<div class="pt-kpis">' + defs.map(
    ([label, now, before, unit, isPct, kind, pick, note]) => {
      const shown = isPct ? now.toFixed(1) : now.toLocaleString('ko-KR');
      const tone = PTK_TONES[kind] || 'var(--slate)';
      const vs = (kind === 'last3') ? '직전 3년' : null;
      return '<div class="pt-kpi ptk" style="--xt:' + tone + '">'
        + ptkSpark(ptYearCounts(cur, pick), tone)
        + '<div class="ptk__hd">' + ptkIcon(kind, tone)
        + '<div class="ptk__lw">'
        + '<div class="pt-kpi__l ptk__l">' + escapeHtml(label) + '</div>'
        + (note ? '<div class="ptk__sub">' + escapeHtml(note) + '</div>' : '')
        + '</div></div>'
        + '<div class="pt-kpi__v ptk__v">' + shown + '<span>' + unit + '</span></div>'
        + ptDelta(now, before, isPct, vs)
        + '</div>';
    }).join('') + '</div>';
}

/* ── 2) 연도별 추이 — 회사별 누적 막대 ──────────────────────────────────
   ★ 월 단위로 20년을 그리면 240칸이 되어 선이 톱니처럼 튀고 추세가 안 보인다.
     연 단위로 묶는다.
   ★★ '경쟁사'를 회색 한 덩어리로 묶지 않는다 — 그러면 그 회색이 누구 것인지
     알 수 없다. 회사별로 색을 나눠 쌓아, 막대 높이는 그 해 전체가 되고 안에서
     구성까지 읽히게 한다.
   ★★★ 색은 '회사'에 붙인다(그 해 순위가 아니다). 기간을 좁혀 어떤 회사가
     빠져도 남은 회사의 색이 바뀌지 않는다.
   ★★★★ 팔레트는 검증기(dataviz validate_palette)를 통과한 조합이다 —
     명도대·채도 하한·색약 분리(ΔE 8.9)·정상시야 분리(ΔE 23.8) 전부 PASS.
     대비 WARN 은 범례의 회사명과 툴팁 수치로 해소한다(색만으로 식별하지 않는다).
   ★★★★★ 높이를 넉넉히 준다 — 1~2건짜리 세그먼트에도 숫자가 들어가야
     마우스 없이 값이 읽힌다. 그래도 안 들어가는 칸은 막대 오른쪽에 붙인다. */
const PT_CO_COLORS = {
  simmons: '#C8102E',       // 자사 — 브랜드 크림슨
  tempur: '#3B82F6',
  ace: '#F59E0B',
  sealy: '#12B981',
  fursys: '#8B5CF6',
  coway: '#06B6D4',
  tempursealy: '#EC4899',
};
const PT_CO_FALLBACK = ['#3B82F6', '#F59E0B', '#12B981', '#8B5CF6', '#06B6D4', '#EC4899'];
// 세그먼트 안에 숫자를 넣을 최소 높이(viewBox 단위). 이보다 낮으면 막대 밖에 적는다.
const PT_SEG_MIN_H = 9;

/** 배경색 위에 얹을 글자색 — 밝은 채움에는 어두운 글자, 진한 채움에는 흰 글자.
 *  ★ 색마다 손으로 정하지 않는다. 팔레트를 바꾸면 그 표가 조용히 틀어진다.
 *    상대휘도를 재서 고른다(WCAG 계산식). */
function ptInkOn(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return '#fff';
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  });
  const L = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  // 흰 글자와 검은 글자의 대비를 견줘 더 잘 보이는 쪽을 쓴다
  return (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.05) ? '#fff' : '#0B1220';
}

/** 막대에 쌓을 회사 목록 — 설정 순서를 그대로 쓴다(색이 순위에 흔들리지 않게).
 *  자사를 맨 아래에 두어 해마다 같은 자리에서 비교된다. */
function ptStackOrder(rows) {
  const cfg = (_ptData && _ptData.companies) || [];
  const out = [];
  const seen = {};
  cfg.filter((c) => c.isOurs).concat(cfg.filter((c) => !c.isOurs)).forEach((c, i) => {
    seen[c.label] = 1;
    out.push({
      key: c.key, label: c.label, isOurs: !!c.isOurs,
      color: PT_CO_COLORS[c.key] || PT_CO_FALLBACK[i % PT_CO_FALLBACK.length],
    });
  });
  // 설정에 없는 이름이 데이터에 있으면 뒤에 붙인다(조용히 빠뜨리지 않는다)
  rows.forEach((r) => {
    const k = r.company || '미표기';
    if (!seen[k]) {
      seen[k] = 1;
      out.push({ key: 'x' + out.length, label: k, isOurs: false,
        color: PT_CO_FALLBACK[out.length % PT_CO_FALLBACK.length] });
    }
  });
  return out;
}

function ptYearly(rows) {
  const cos = ptStackOrder(rows);
  const by = {};
  rows.forEach((r) => {
    const y = (r.date || '').slice(0, 4);
    if (!y) return;
    if (!by[y]) by[y] = { y: y, total: 0, per: {} };
    by[y].total += 1;
    const k = r.company || '미표기';
    by[y].per[k] = (by[y].per[k] || 0) + 1;
  });
  const years = Object.keys(by).sort();
  /* ★ 한 해만 남아도 그린다 — 그 해의 회사 구성은 여전히 볼 것이 있다.
     '2년 이상 필요'로 카드를 비우면 기간을 좁힌 순간 화면이 사라진다. */
  if (!years.length) {
    return '<div class="sm-card"><div class="sm-h">특허 출원 동향 (연도별)</div>'
      + emptyState('이 기간에 해당하는 출원이 없습니다') + '</div>';
  }
  /* 빈 해도 축에 남긴다 — 건너뛰면 '그 해에 출원이 없었다'는 사실이 사라진다 */
  const y0 = Number(years[0]), y1 = Number(years[years.length - 1]);
  const pts = [];
  for (let y = y0; y <= y1; y += 1) {
    pts.push(by[String(y)] || { y: String(y), total: 0, per: {} });
  }
  /* ★ 가로는 연도 수에 맞춰 늘린다 — 20년을 720 폭에 넣으면 라벨을 격년으로
     솎아 낼 수밖에 없다. 한 해에 최소 44px 를 주고, 라벨은 45도 눕혀 전부 적는다.
     ★★ 세로는 예전(268)의 1.5배 — 1~2건 세그먼트에도 숫자가 들어가게. */
  const n = pts.length;
  const W = Math.max(VIZ_W, 96 + n * 44);
  const H = 400, padL = 44, padR = 26, padT = 34, padB = 62;
  const plotW = W - padL - padR, plotH = H - padT - padB, base = padT + plotH;
  const hi = gsNiceTop(Math.max.apply(null, pts.map((p) => p.total)) || 1, VIZ_Y_TICKS);
  const slot = plotW / n, bw = Math.min(34, slot * 0.6);
  const X = (i2) => padL + slot * i2 + slot / 2;
  const Y = (v) => padT + (1 - v / (hi || 1)) * plotH;

  const grid = vizYFractions().map((t) => {
    const val = hi * t, y = Y(val);
    return '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (padL + plotW)
      + '" y2="' + y.toFixed(1) + '" stroke="var(--grid)" stroke-width="1"/>'
      + '<text x="' + (padL - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end"'
      + ' font-size="' + VIZ_FS_AXIS + '" fill="var(--muted)">'
      + Math.round(val).toLocaleString('ko-KR') + '</text>';
  }).join('');
  // Y축이 무엇을 세는지 축 머리에 적는다
  const yUnit = '<text x="' + (padL - 6) + '" y="' + (padT - 12) + '" text-anchor="end"'
    + ' font-size="' + VIZ_FS_AXIS + '" fill="var(--muted)">(건)</text>';

  const bars = pts.map((p, i2) => {
    const x = X(i2) - bw / 2;
    // 툴팁 — 그 해에 실제로 낸 회사만, 많은 순으로. 0건은 적지 않는다(줄만 길어진다).
    const parts = cos.filter((c) => p.per[c.label])
      .map((c) => ({ label: c.label, n: p.per[c.label] }))
      .sort((a, b) => b.n - a.n)
      .map((c) => c.label + ' ' + c.n);
    const tip = p.y + '년 · 총 ' + p.total + '건'
      + (parts.length ? ' — ' + parts.join(' / ') : ' (출원 없음)');
    if (!p.total) {
      const t0 = tip;
      return '<rect class="pt-pick' + (_ptYear === p.y ? ' is-on' : '') + '" x="'
        + x.toFixed(1) + '" y="' + (base - 3).toFixed(1) + '" width="'
        + bw.toFixed(1) + '" height="3" fill="var(--line)" data-tip="'
        + escapeHtml(t0) + '" tabindex="0" role="button" data-ptyear="'
        + escapeHtml(p.y) + '"><title>' + escapeHtml(t0) + '</title></rect>';
    }
    /* 아래에서 위로 쌓는다. 세그먼트 사이 2px 는 카드 배경을 드러내 경계가 된다
       (마크 규격: 채움 사이 2px 여백).
       ★ 세그먼트마다 연도+회사를 달아 둔다 — 누르면 그 조건으로 목록이 걸러진다. */
    let acc = 0;
    const segs = [];
    const outside = [];     // 안에 못 들어간 숫자 — 막대 오른쪽에 붙인다
    cos.forEach((c) => {
      const v = p.per[c.label] || 0;
      if (!v) return;
      const yTop = Y(acc + v), yBot = Y(acc);
      const h = Math.max(1, yBot - yTop - 2);
      const segTip = p.y + '년 · ' + c.label + ' ' + v + '건 — 눌러서 목록 보기';
      const on = _ptYear === p.y && _ptCo === c.label;
      segs.push('<rect class="pt-pick' + (on ? ' is-on' : '') + '" x="' + x.toFixed(1)
        + '" y="' + yTop.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="'
        + h.toFixed(1) + '" rx="1.5" fill="' + c.color + '" tabindex="0" role="button"'
        + ' data-ptyear="' + escapeHtml(p.y) + '" data-ptco="' + escapeHtml(c.label)
        + '" data-tip="' + escapeHtml(segTip) + '">'
        + '<title>' + escapeHtml(segTip) + '</title></rect>');
      if (h >= PT_SEG_MIN_H) {
        segs.push('<text x="' + (x + bw / 2).toFixed(1) + '" y="'
          + (yTop + h / 2 + 3.2).toFixed(1) + '" text-anchor="middle" font-size="9"'
          + ' font-weight="800" fill="' + ptInkOn(c.color) + '" pointer-events="none">'
          + v + '</text>');
      } else {
        outside.push({ y: yTop + h / 2, v: v, color: c.color });
      }
      acc += v;
    });
    /* 막대 밖 숫자 — 서로 겹치지 않게 위에서 아래로 최소 간격을 벌린다 */
    outside.sort((a, b) => a.y - b.y);
    let lastY = -99;
    outside.forEach((o) => {
      const yy = Math.max(o.y, lastY + 8.5);
      lastY = yy;
      segs.push('<text x="' + (x + bw + 3).toFixed(1) + '" y="' + (yy + 3).toFixed(1)
        + '" text-anchor="start" font-size="8" font-weight="800" fill="' + o.color
        + '" pointer-events="none">' + o.v + '</text>');
    });
    return '<g class="pt-bar">' + segs.join('') + '</g>';
  }).join('');

  /* ★ X축 — 모든 해를 적는다. 겹치지 않게 45도 눕힌다(솎아 내면 막대는 있는데
     라벨이 없는 해가 생겨, 어느 막대가 몇 년인지 셈해야 한다). */
  const xlab = pts.map((p, i2) => '<text x="' + X(i2).toFixed(1) + '" y="' + (base + 12)
    + '" text-anchor="end" font-size="9" fill="var(--muted)"'
    + ' transform="rotate(-45 ' + X(i2).toFixed(1) + ' ' + (base + 12) + ')">'
    + escapeHtml(p.y) + '</text>').join('');

  // 범례 — 모든 회사를 적는다. 이 기간에 0건인 회사는 흐리게 두고 0건임을 밝힌다.
  const tot = {};
  rows.forEach((r) => { const k = r.company || '미표기'; tot[k] = (tot[k] || 0) + 1; });
  const legend = cos.map((c) => {
    const n2 = tot[c.label] || 0;
    return '<span class="pt-lg__i' + (n2 ? '' : ' is-zero') + '" tabindex="0" data-tip="'
      + escapeHtml(c.label + (c.isOurs ? '(자사)' : '') + ' · 이 기간 ' + n2 + '건') + '">'
      + '<i style="background:' + c.color + '"></i>'
      + escapeHtml(c.label) + (c.isOurs ? '(자사)' : '')
      + (n2 ? '' : ' <u>0건</u>') + '</span>';
  }).join('');

  return '<div class="sm-card"><div class="sm-h">특허 출원 동향 (연도별)'
    + ' <span class="sm-h__u">(단위: 건 · 막대 높이 = 그 해 전체)</span></div>'
    + '<div class="pt-lg pt-lg--co">' + legend + '</div>'
    + '<div class="pt-chartwrap"><svg class="pt-ysvg" viewBox="0 0 ' + W + ' ' + H + '"'
    + ' preserveAspectRatio="xMinYMid meet" role="img"'
    + ' aria-label="연도별 회사별 특허 출원 추이">'
    + grid + yUnit + bars
    + '<line x1="' + padL + '" y1="' + base + '" x2="' + (padL + plotW) + '" y2="' + base
    + '" stroke="var(--axis)" stroke-width="1"/>' + xlab + '</svg></div>'
    + '<div class="sm-foot">막대를 누르면 ‘최근 침대업계 주요 특허 출원’ 목록이 그 해·그 기업으로 걸러집니다.</div>'
    + '</div>';
}

/* ── 3) 출원 유형별 — 도넛 ─────────────────────────────────────────────── */
/** 도넛 조각 하나를 '진짜 도형'으로 그린다 — 채워진 부채꼴(고리 조각).
 *  ★ 예전에는 <circle> 에 stroke-dasharray 로 조각을 만들었다. 눈에는 조각으로
 *    보이지만 도형 자체는 '원 전체'다. 브라우저가 점선 stroke 를 히트테스트할 때
 *    칠해진 구간만 잡아 주지 않으면, DOM 에서 가장 나중에 그려진 조각이 고리
 *    전체의 클릭을 가로챈다 — 어느 조각을 눌러도 같은 곳이 눌리거나 아무 일도
 *    일어나지 않는다. 조각마다 닫힌 path 를 만들면 클릭 영역이 보이는 그대로다.
 *  ★★ fill 로 칠하고 stroke 는 쓰지 않는다(히트 영역이 면이 된다). */
function ptArcPath(cx, cy, rOut, rIn, a0, a1) {
  const pt = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const big = (a1 - a0) > Math.PI ? 1 : 0;
  const o0 = pt(rOut, a0), o1 = pt(rOut, a1);
  const i1 = pt(rIn, a1), i0 = pt(rIn, a0);
  const f = (v) => v.toFixed(2);
  return 'M' + f(o0[0]) + ' ' + f(o0[1])
    + ' A' + rOut + ' ' + rOut + ' 0 ' + big + ' 1 ' + f(o1[0]) + ' ' + f(o1[1])
    + ' L' + f(i1[0]) + ' ' + f(i1[1])
    + ' A' + rIn + ' ' + rIn + ' 0 ' + big + ' 0 ' + f(i0[0]) + ' ' + f(i0[1]) + ' Z';
}

function ptTypes(rows) {
  const c = {};
  rows.forEach((r) => { const k = r.kind || '미표기'; c[k] = (c[k] || 0) + 1; });
  const items = Object.keys(c).map((k) => ({ label: k, n: c[k] }))
    .sort((a, b) => b.n - a.n).slice(0, 6);
  const total = items.reduce((s, x) => s + x.n, 0);
  if (!total) {
    return '<div class="sm-card"><div class="sm-h">출원 유형별 현황</div>'
      + emptyState('유형 정보가 없습니다') + '</div>';
  }
  const COLORS = ['var(--blue)', 'var(--green)', 'var(--amber)', 'var(--violet)',
    'var(--slate)', 'var(--navy-2)'];
  const CX = 70, CY = 70, R_OUT = 64, R_IN = 44;
  const GAP = 0.014;                 // 조각 사이 틈(라디안) — 경계가 보이게
  let a = -Math.PI / 2;              // 12시부터 시계방향
  const segs = items.map((x, i) => {
    const frac = x.n / total;
    const span = frac * Math.PI * 2;
    const a0 = a + (span > GAP * 2 ? GAP : 0);
    const a1 = a + span - (span > GAP * 2 ? GAP : 0);
    a += span;
    const on = _ptKind === x.label;
    const tip = x.label + ' · ' + x.n + '건 (' + (frac * 100).toFixed(1) + '%)'
      + ' — 눌러서 목록 보기';
    /* 고른 조각은 살짝 두껍게(안쪽으로 더 파고들게) 해서 눈에 띈다 */
    const d = ptArcPath(CX, CY, on ? R_OUT + 3 : R_OUT, on ? R_IN - 3 : R_IN, a0, a1);
    return '<path class="pt-slice' + (on ? ' is-on' : '') + '" d="' + d + '"'
      + ' fill="' + COLORS[i % COLORS.length] + '" stroke="none"'
      + ' tabindex="0" role="button" data-ptkind="' + escapeHtml(x.label) + '"'
      + ' data-tip="' + escapeHtml(tip) + '">'
      + '<title>' + escapeHtml(tip) + '</title></path>';
  }).join('');
  const legend = items.map((x, i) => '<div class="pt-dn__r pt-pick'
    + (_ptKind === x.label ? ' is-on' : '') + '" tabindex="0" role="button"'
    + ' data-ptkind="' + escapeHtml(x.label) + '" data-tip="'
    + escapeHtml(x.label + ' · ' + x.n + '건 (' + (x.n / total * 100).toFixed(1)
      + '%) — 눌러서 목록 보기') + '">'
    + '<i style="background:' + COLORS[i % COLORS.length] + '"></i>'
    + '<span class="pt-dn__l">' + escapeHtml(x.label) + '</span>'
    + '<b>' + x.n.toLocaleString('ko-KR') + '건</b>'
    + '<u>' + (x.n / total * 100).toFixed(1) + '%</u></div>').join('');
  return '<div class="sm-card"><div class="sm-h">출원 유형별 현황'
    + ' <span class="sm-h__u">(KIPRIS 구분값 기준)</span></div>'
    + '<div class="pt-dn">'
    /* 가운데는 비운다 — 합계는 오른쪽 범례가 이미 다 말한다 */
    + '<svg class="pt-dnsvg" viewBox="0 0 140 140" width="146" height="146" role="img"'
    + ' aria-label="출원 유형별 비중">' + segs + '</svg>'
    + '<div class="pt-dn__lg">' + legend + '</div></div>'
    + '<div class="sm-foot">조각이나 항목을 누르면 ‘최근 침대업계 주요 특허 출원’ 목록이 그 유형으로 걸러집니다.</div>'
    + '</div>';
}

/* ── 4) 주요 기술 분야 TOP5 ────────────────────────────────────────────── */
function ptTech(rows) {
  const c = {};
  rows.forEach((r) => {
    const k = r.catLabel || '기타/미분류';
    c[k] = (c[k] || 0) + 1;
  });
  const items = Object.keys(c).map((k) => ({ label: k, n: c[k] }))
    .sort((a, b) => b.n - a.n).slice(0, 5);
  const max = items.length ? items[0].n : 1;
  const total = rows.length || 1;
  if (!items.length) {
    return '<div class="sm-card"><div class="sm-h">주요 기술 분야 TOP5</div>'
      + emptyState('분류할 특허가 없습니다') + '</div>';
  }
  return '<div class="sm-card"><div class="sm-h">주요 기술 분야 TOP5 (특허)</div>'
    + '<table class="pt-tb"><thead><tr><th>순위</th><th>기술 분야</th>'
    + '<th class="pt-tb__n">건수</th><th class="pt-tb__n">비중</th><th>분포</th></tr></thead>'
    + '<tbody>' + items.map((x, i) => '<tr class="pt-pick'
      + (_ptCat === x.label ? ' is-on' : '') + '" tabindex="0" role="button"'
      + ' data-ptcat="' + escapeHtml(x.label) + '" data-tip="'
      + escapeHtml(x.label + ' · ' + x.n + '건 (' + (x.n / total * 100).toFixed(1)
        + '%) — 눌러서 목록 보기')
      + '"><th scope="row">' + (i + 1) + '</th>'
      + '<td>' + escapeHtml(x.label) + '</td>'
      + '<td class="pt-tb__n"><b>' + x.n.toLocaleString('ko-KR') + '</b></td>'
      + '<td class="pt-tb__n">' + (x.n / total * 100).toFixed(1) + '%</td>'
      + '<td><span class="pt-tb__bar" style="width:' + (x.n / max * 100).toFixed(1)
      + '%"></span></td></tr>').join('')
    + '</tbody></table>'
    + '<div class="sm-foot">행을 누르면 ‘최근 침대업계 주요 특허 출원’ 목록이 그 분야로 걸러집니다.</div></div>';
}

/* ── 5) 주요 출원인 비교 ───────────────────────────────────────────────── */
function ptApplicants(rows) {
  const c = {};
  /* ★ 설정에 있는 기업은 0건이어도 자리를 남긴다 — '특허를 내지 않았다'는 것도
     경쟁사 정보다. 결과에서 빠지면 조회가 안 된 것과 구분할 수 없다. */
  ((_ptData && _ptData.companies) || []).forEach((co) => {
    c[co.label] = { label: co.label, n: 0, ours: !!co.isOurs };
  });
  rows.forEach((r) => {
    const k = r.company || '미표기';
    if (!c[k]) c[k] = { label: k, n: 0, ours: !!r.isOurs };
    c[k].n += 1;
  });
  const items = Object.keys(c).map((k) => c[k]).sort((a, b) => b.n - a.n);
  if (!items.length) {
    return '<div class="sm-card"><div class="sm-h">주요 출원인 비교</div>'
      + emptyState('출원인 정보가 없습니다') + '</div>';
  }
  const max = items[0].n || 1;
  const totalN = items.reduce((a, b) => a + b.n, 0) || 1;
  return '<div class="sm-card"><div class="sm-h">주요 출원인(기업) 비교'
    + ' <span class="sm-h__u">(단위: 건)</span></div>'
    /* ★ 색이 무슨 뜻인지 범례로 먼저 밝힌다 — 강조색만 두면 왜 빨간지 알 수 없다 */
    + '<div class="pt-lg"><span class="pt-lg__i"><i style="background:var(--accent)"></i>'
    + '시몬스(자사)</span><span class="pt-lg__i">'
    + '<i style="background:var(--slate);opacity:.5"></i>경쟁사</span></div>'
    + '<div class="sm-hbars sm-hbars--inv">' + items.map((x) => '<div class="sm-hrow'
      + (x.ours ? ' is-mine' : '') + (x.n ? ' pt-pick' : '')
      + (_ptCo === x.label ? ' is-on' : '') + '" tabindex="0"'
      + (x.n ? ' role="button" data-ptco="' + escapeHtml(x.label) + '"' : '')
      + ' data-tip="'
      + escapeHtml(x.label + (x.ours ? '(자사)' : '') + ' · ' + x.n + '건 ('
        + (x.n / totalN * 100).toFixed(1) + '%)'
        + (x.n ? ' — 눌러서 목록 보기' : '')) + '">'
      + '<div class="sm-hname">' + escapeHtml(x.label)
      + (x.ours ? '<span class="pt-own">자사</span>' : '') + '</div>'
      + '<div class="sm-htrack">' + (x.n
        ? '<div class="sm-hbar" style="width:' + Math.max(2, x.n / max * 100).toFixed(1) + '%"></div>'
        : '') + '</div>'
      + '<div class="sm-hval' + (x.n ? '' : ' pt-zero') + '">'
      + x.n.toLocaleString('ko-KR') + '건</div>'
      + '</div>').join('') + '</div>'
    + '<div class="sm-foot">0건은 해당 기간에 이 분야(IPC A47C) 출원이 확인되지 않은'
    + ' 기업입니다 — 조회가 안 된 것이 아닙니다.'
    + ' 막대를 누르면 ‘최근 침대업계 주요 특허 출원’ 목록이 그 기업으로 걸러집니다.</div></div>';
}

/* ── 6) 국가별 출원 — 세계지도 ───────────────────────────────────────────
   ★ 지금은 화면에서 부르지 않는다(renderPatent 에서 주석 처리). 해외특허 API
     권한이 열려 country 가 KR 이외로 채워지면 그 줄만 되살리면 된다.
     지우지 않고 두는 이유 — 좌표 매핑(PT_ISO2)과 지역 특허청 처리(PT_NONCOUNTRY)를
     다시 만들 필요가 없게. */
function ptCountries(rows) {
  const c = {};
  rows.forEach((r) => { const k = (r.country || '').toUpperCase() || '미표기'; c[k] = (c[k] || 0) + 1; });
  const keys = Object.keys(c);
  if (!keys.length) {
    return '<div class="sm-card"><div class="sm-h">국가별 출원 현황</div>'
      + emptyState('국가 정보가 없습니다') + '</div>';
  }
  const max = Math.max.apply(null, keys.map((k) => c[k])) || 1;
  const R_MAX = 22, R_MIN = 6;
  const dots = keys.map((k) => {
    const iso3 = PT_ISO2[k];
    const ll = iso3 && ISO_LONLAT[iso3];
    if (!ll) return '';                     // 좌표 없거나 나라가 아니면 지도에 찍지 않는다
    const { left, top } = mapPct(ll[1], ll[0]);
    const r = Math.max(R_MIN, R_MAX * Math.sqrt(c[k] / max));
    return '<div class="gsl-mk gsl-mk--r" tabindex="0" data-tip="'
      + escapeHtml(k + (PT_NONCOUNTRY[k] ? ' · ' + PT_NONCOUNTRY[k] : '') + ' · ' + c[k] + '건')
      + '" style="left:' + left.toFixed(2) + '%;top:' + top.toFixed(2) + '%">'
      + '<span class="gsl-dot" style="width:' + (r * 2).toFixed(1) + 'px;height:'
      + (r * 2).toFixed(1) + 'px;margin:-' + r.toFixed(1) + 'px 0 0 -' + r.toFixed(1) + 'px"></span>'
      + '<span class="gsl-lb"><b>' + escapeHtml(k) + '</b><i>' + c[k] + '건</i></span></div>';
  }).join('');
  /* 지도에 찍을 수 없는 코드(지역 특허청·국제출원·미표기)는 표로 따로 밝힌다.
     ★ EP·WO 를 억지로 한 나라 위에 올리면 그 나라 실적처럼 읽힌다. */
  const off = keys.filter((k) => !(PT_ISO2[k] && ISO_LONLAT[PT_ISO2[k]]))
    .sort((a, b) => c[b] - c[a]);
  const rowsHtml = keys.slice().sort((a, b) => c[b] - c[a]).map((k) => '<tr tabindex="0"'
    + ' data-tip="' + escapeHtml(k + ' · ' + c[k] + '건') + '">'
    + '<th scope="row">' + escapeHtml(PT_NONCOUNTRY[k] ? k + ' · ' + PT_NONCOUNTRY[k] : k) + '</th>'
    + '<td class="pt-tb__n"><b>' + c[k].toLocaleString('ko-KR') + '</b>건</td></tr>').join('');
  return '<div class="sm-card"><div class="sm-h">국가별 출원 현황'
    + ' <span class="sm-h__u">(단위: 건)</span></div>'
    + '<div class="gsl-map"><img class="gsl-map__img" src="world-map.svg" alt=""'
    + ' aria-hidden="true"><div class="gsl-marks">' + dots + '</div></div>'
    + '<table class="pt-tb pt-tb--ctry"><thead><tr><th>국가·청</th>'
    + '<th class="pt-tb__n">건수</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>'
    + (off.length ? '<div class="sm-foot">' + escapeHtml(off.join(', '))
      + ' 은 특정 국가 좌표가 없어 지도에 표시하지 않고 표에만 넣었습니다.</div>' : '')
    + '</div>';
}

/* ── 7) 신소재 키워드 TOP10 — 워드클라우드 ─────────────────────────────── */
function ptWords(rows) {
  const c = {};
  rows.forEach((r) => (r.words || []).forEach((w) => { c[w] = (c[w] || 0) + 1; }));
  const items = Object.keys(c).map((k) => ({ w: k, n: c[k] }))
    .sort((a, b) => b.n - a.n).slice(0, 10);
  if (!items.length) {
    return '<div class="sm-card"><div class="sm-h">신소재 관련 특허 키워드 TOP10</div>'
      + emptyState('사전에 걸린 키워드가 없습니다') + '</div>';
  }
  const max = items[0].n, min = items[items.length - 1].n;
  const size = (n) => (max === min ? 20 : 13 + (n - min) / (max - min) * 17);
  const shade = (n) => (max === min ? 0.85 : 0.5 + (n - min) / (max - min) * 0.5);
  /* ★ 누르면 아래 '최근 침대업계 주요 특허 출원' 표가 그 키워드가 걸린 출원만 남긴다.
     다른 축(연도·유형·분야·출원인)과 같은 규칙이다 — 다시 누르면 해제되고,
     필터 바의 [해제 ✕]·[전체 보기]로도 풀린다.
     ★ span 이 아니라 button 이다: 키보드 Tab·Enter 가 저절로 되고, 화면 낭독기가
       '누를 수 있는 것'으로 읽어 준다(예전에는 tabindex 만 있어 눌러도 반응이 없었다). */
  return '<div class="sm-card"><div class="sm-h">신소재 관련 특허 키워드 TOP10</div>'
    + '<div class="pt-cloud">' + items.map((x) => {
      const on = _ptKw === x.w;
      const tip = x.w + ' · ' + x.n + '건' + (on ? ' · 다시 누르면 해제' : ' · 눌러서 이 키워드만 보기');
      return '<button type="button" class="pt-cloud__w' + (on ? ' is-on' : '') + '"'
        + ' style="font-size:' + size(x.n).toFixed(1) + 'px'
        + (on ? '' : ';opacity:' + shade(x.n).toFixed(2)) + '"'
        + ' data-ptkw="' + escapeHtml(x.w) + '"'
        + ' aria-pressed="' + (on ? 'true' : 'false') + '"'
        + ' data-tip="' + escapeHtml(tip) + '" title="' + escapeHtml(tip) + '">'
        + escapeHtml(x.w) + '<i>' + x.n + '</i></button>';
    }).join('') + '</div>'
    + '<div class="sm-foot">키워드를 누르면 ‘최근 침대업계 주요 특허 출원’ 목록이 그 키워드가 걸린 출원만 남습니다. '
    + '형태소 분석 없이 설정 파일(kipris_taxonomy.json)의 키워드'
    + ' 사전과 맞춰 센 결과입니다.</div></div>';
}

/** 출원번호 셀 — 눌러서 상세를 펼친다(KIPRIS 링크가 아니다).
 *  ★ KIPRIS 검색 화면은 전부 method="post" 인 SPA 라 ?query= 로는 검색이
 *    실행되지 않는다 — 링크를 누르면 빈 초기 화면만 뜬다(실측).
 *    그래서 이미 받아 둔 데이터로 우리가 상세를 보여 주고, KIPRIS 로 가야 할
 *    때는 번호를 복사해 붙여넣게 한다. */
function ptNoButton(appNo) {
  const no = String(appNo || '').trim();
  if (!no) return '—';
  return '<button class="pt-nobtn" type="button" data-appno="' + escapeHtml(no) + '"'
    + ' data-tip="눌러서 이 출원의 상세를 봅니다">' + escapeHtml(no) + '</button>';
}

/* ── 출원 상세 — 이미 받아 둔 데이터를 그 자리에서 펼친다 ──────────────────
   ★ KIPRIS 로 링크를 걸 수 없다. 검색 화면이 전부 method="post" 인 SPA 라
     ?query= 로는 검색이 실행되지 않고 초기 화면만 뜬다(실측).
   ★★ 그래서 상세는 우리가 보여 준다 — 수집 때 제목·초록·IPC·출원인·분류를
     이미 받아 뒀으므로 API 를 다시 부르지 않는다.
   ★★★ KIPRIS 로 가야 할 때를 위해 '번호 복사'를 둔다. 붙여넣어 검색하는 것이
     열리지 않는 링크보다 확실하다. */
function ptRowByNo(appNo) {
  const rows = (_ptData && Array.isArray(_ptData.rows)) ? _ptData.rows : [];
  return rows.find((r) => String(r.appNo) === String(appNo)) || null;
}

function ptDetailHtml(r) {
  const row = (k, v, cls) => (v
    ? '<div class="ptd__r"><span class="ptd__k">' + escapeHtml(k) + '</span>'
      + '<span class="ptd__v' + (cls ? ' ' + cls : '') + '">' + v + '</span></div>'
    : '');
  /* IPC 는 '|' 로 붙어 오므로 조각으로 끊어 보여 준다 */
  const ipc = String(r.ipc || '').split('|').map((x) => x.trim()).filter(Boolean);
  const ipcHtml = ipc.length
    ? ipc.map((x) => '<code class="ptd__ipc">' + escapeHtml(x) + '</code>').join(' ')
    : '';
  const words = (r.words || []).length
    ? r.words.map((x) => '<span class="ptd__w">' + escapeHtml(x) + '</span>').join('')
    : '';
  return '<div class="ptd" role="dialog" aria-modal="true" aria-labelledby="ptdTitle">'
    + '<div class="ptd__hd">'
    + '<div><div class="ptd__no">' + escapeHtml(r.appNo || '—')
    + (r.isOurs ? ' <span class="pt-own">자사</span>' : '') + '</div>'
    + '<h4 class="ptd__t" id="ptdTitle">' + escapeHtml(r.title || '(제목 없음)') + '</h4></div>'
    + '<button class="ptd__x" type="button" id="ptdClose" aria-label="닫기">✕</button>'
    + '</div>'
    + '<div class="ptd__bd">'
    + row('출원인', escapeHtml(r.applicantRaw || r.company || '—'))
    + row('출원일', escapeHtml(r.date || '—'))
    + row('상태', escapeHtml(r.kind || '—'))
    + row('국가', escapeHtml(r.country || '—'))
    + row('기술 분야', escapeHtml(r.catLabel || '—')
        + (r.newMaterial ? ' <span class="ptd__tag">신소재 관련</span>' : ''))
    + row('IPC', ipcHtml)
    + row('키워드', words)
    + row('요약', escapeHtml(r.summary || '(초록 없음)'), 'ptd__abs')
    + '</div>'
    + '<div class="ptd__ft">'
    + '<button class="ptd__btn ptd__btn--go" type="button" id="ptdCopy"'
    + ' data-no="' + escapeHtml(r.appNo || '') + '">출원번호 복사</button>'
    + '<a class="ptd__btn" href="https://www.kipris.or.kr/khome/search/searchResult.do?tab=patent"'
    + ' target="_blank" rel="noopener noreferrer">KIPRIS 열기</a>'
    + '<span class="ptd__hint">KIPRIS 검색은 주소로 바로 실행되지 않습니다 —'
    + ' 번호를 복사해 검색창에 붙여넣어 주세요.</span>'
    + '</div></div>';
}

function ptOpenDetail(appNo) {
  const r = ptRowByNo(appNo);
  if (!r) return;
  let wrap = document.getElementById('ptModal');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'ptModal';
    wrap.className = 'ptd-back';
    document.body.appendChild(wrap);
    // 배경 클릭으로 닫기(패널 안쪽 클릭은 통과시키지 않는다)
    wrap.addEventListener('click', (e) => { if (e.target === wrap) ptCloseDetail(); });
  }
  wrap.innerHTML = ptDetailHtml(r);
  wrap.classList.add('is-on');
  ptCloseDetail._last = document.activeElement;
  const x = document.getElementById('ptdClose');
  if (x && x.focus) x.focus();
  wrap.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target.closest('#ptdClose, #ptdCopy') : null;
    if (!t) return;
    if (t.id === 'ptdClose') { ptCloseDetail(); return; }
    const no = t.getAttribute('data-no') || '';
    const done = () => { t.textContent = '복사했습니다'; setTimeout(() => {
      t.textContent = '출원번호 복사'; }, 1400); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(no).then(done, () => { /* 권한 거부 시 조용히 */ });
    } else {
      /* 구형 브라우저 — 임시 입력칸을 만들어 복사한다 */
      const ta = document.createElement('textarea');
      ta.value = no; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (err) { /* 무시 */ }
      ta.remove();
    }
  });
  document.addEventListener('keydown', ptDetailKey);
}

function ptCloseDetail() {
  const wrap = document.getElementById('ptModal');
  if (wrap) { wrap.classList.remove('is-on'); wrap.innerHTML = ''; }
  document.removeEventListener('keydown', ptDetailKey);
  const back = ptCloseDetail._last;
  if (back && back.focus) back.focus();
}

function ptDetailKey(e) {
  if (e.key === 'Escape') ptCloseDetail();
}

/* ── 8) 최근 주요 출원 목록 ────────────────────────────────────────────── */
function ptRecent(rows) {
  /* ★ 최신순 20건만 보여 주면 최근에 몰아 낸 회사(코웨이)로 목록이 다 차고,
     에이스침대(최신 2019년)처럼 예전에 낸 회사는 화면에서 사라진다 —
     '데이터가 없다'로 잘못 읽힌다. 회사를 골라 볼 수 있게 한다. */
  const cos = ptStackOrder(rows);
  const cnt = {};
  rows.forEach((r) => { const k = r.company || '미표기'; cnt[k] = (cnt[k] || 0) + 1; });
  /* ★ 연도·유형·분야·키워드 조건이 걸리면 '조건에 맞는 건수 / 전체 건수'로 쓴다.
     예전에는 전체(코웨이 48)만 써서, 2025년 코웨이 18건을 골라 놓고도
     버튼에는 48이 떠 목록 18건과 헷갈렸다. 출원인 조건은 빼고 센다(버튼 자체가 출원인을 고른다). */
  const narrowed = !!(_ptYear || _ptKind || _ptCat || _ptKw);
  const sel = {};
  if (narrowed) ptApplyFilters(rows, 'co').forEach((r) => { const k = r.company || '미표기'; sel[k] = (sel[k] || 0) + 1; });
  /* ★ '전체 N' 칩은 두지 않는다 — 합계는 카드 제목과 KPI 가 이미 말하고,
     해제는 필터가 걸릴 때만 나오는 [전체 보기] 버튼이 맡는다. */
  const chips = '<div class="pt-chips" role="group" aria-label="출원인 골라 보기">'
    + cos.filter((c) => cnt[c.label]).map((c) => {
      const s = sel[c.label] || 0;
      return '<button class="pt-chip' + (_ptCo === c.label ? ' is-on' : '')
        + (narrowed && !s ? ' is-zero' : '') + '" type="button" data-ptco="'
        + escapeHtml(c.label) + '"' + (narrowed ? ' title="선택한 조건 ' + s + '건 / 전체 ' + cnt[c.label] + '건"' : '')
        + '><i style="background:' + c.color + '"></i>'
        + escapeHtml(c.label) + ' <b>' + (narrowed ? s + '<small>/' + cnt[c.label] + '</small>' : cnt[c.label]) + '</b></button>';
    }).join('')
    + '</div>'
    + (narrowed ? '<div class="pt-chips__n">숫자 = 선택한 조건에 맞는 건수 / 전체 건수</div>' : '');

  const picked = ptApplyFilters(rows);
  const act = ptActiveFilters();
  /* ★ 고른 결과를 전부 볼 수 있어야 한다. 예전에는 필터가 걸리면 전 건을 싣고
     표에 460px 세로 스크롤을 줬는데, 페이지 안에 또 스크롤 영역이 생겨
     '95건이라는데 12건만 보인다'로 읽혔다 — 스크롤이 있다는 걸 알아채기 어렵다.
     페이지로 나눈다: 몇 건 중 어디를 보고 있는지 숫자로 드러나고,
     페이지 안에서는 페이지 자체만 스크롤하면 된다. */
  const total = picked.length;
  const pages = Math.max(1, Math.ceil(total / PT_PAGE_SIZE));
  const page = Math.min(Math.max(1, _ptPage), pages);   // 조건이 좁아져 범위를 넘으면 당긴다
  const from = (page - 1) * PT_PAGE_SIZE;
  const items = picked.slice(from, from + PT_PAGE_SIZE);
  const bar = act.length
    ? '<div class="pt-fbar">'
      + '<span class="pt-fbar__t">'
      + act.map((f) => '<b>' + escapeHtml(f.label) + '</b>').join(' + ')
      + '(으)로 필터링됨 · <b>' + picked.length + '건</b></span>'
      + act.map((f) => '<button class="pt-fbar__x" type="button" data-ptclear="'
        + escapeHtml(f.k) + '">' + escapeHtml(f.label) + ' 해제 ✕</button>').join('')
      + '<button class="pt-fbar__all" type="button" data-ptclear="all">전체 보기</button>'
      + '</div>'
    : '';
  if (!items.length) {
    return '<div class="sm-card sm-card--full"><div class="sm-h">최근 침대업계 주요 특허 출원</div>'
      + bar + chips + emptyState('이 조건에 해당하는 출원이 없습니다') + '</div>';
  }
  /* 페이지 번호 — 많아지면 현재 쪽 주변만 남기고 양 끝을 … 로 줄인다 */
  const nums = [];
  if (pages <= 9) {
    for (let k = 1; k <= pages; k += 1) nums.push(k);
  } else {
    /* 현재 쪽 앞뒤 2쪽 + 양 끝을 남긴다 — 1쪽에서 가운데로 건너뛸 길이 있어야 한다 */
    const near = [1, 2, page - 2, page - 1, page, page + 1, page + 2, pages - 1, pages]
      .filter((k) => k >= 1 && k <= pages);
    const uniq = Array.from(new Set(near)).sort((a, b) => a - b);
    uniq.forEach((k, idx) => {
      if (idx && k - uniq[idx - 1] > 1) nums.push(0);   // 0 = 생략 표시
      nums.push(k);
    });
  }
  const pager = (pages > 1)
    ? '<div class="pt-pager" role="group" aria-label="목록 페이지">'
      + '<button class="pt-pg" type="button" data-ptpage="' + (page - 1) + '"'
      + (page <= 1 ? ' disabled' : '') + ' aria-label="이전 페이지">‹</button>'
      + nums.map((k) => (k === 0
        ? '<span class="pt-pg__gap">…</span>'
        : '<button class="pt-pg' + (k === page ? ' is-on' : '') + '" type="button"'
          + ' data-ptpage="' + k + '"' + (k === page ? ' aria-current="page"' : '')
          + '>' + k + '</button>')).join('')
      + '<button class="pt-pg" type="button" data-ptpage="' + (page + 1) + '"'
      + (page >= pages ? ' disabled' : '') + ' aria-label="다음 페이지">›</button>'
      + '</div>'
    : '';
  const rangeNote = '<div class="pt-range">' + total.toLocaleString('ko-KR') + '건 중 '
    + (from + 1).toLocaleString('ko-KR') + '~' + (from + items.length).toLocaleString('ko-KR')
    + '건 표시' + (pages > 1 ? ' · ' + page + '/' + pages + ' 페이지' : '') + '</div>';

  return '<div class="sm-card sm-card--full"><div class="sm-h">최근 침대업계 주요 특허 출원'
    + ' <span class="sm-h__u">(최신순 · 전체 ' + total.toLocaleString('ko-KR')
    + '건)</span></div>'
    + bar + chips
    + '<div class="pt-scroll"><table class="pt-tb pt-tb--list"><thead><tr>'
    + '<th>번호</th><th>출원번호</th><th>출원일</th><th>출원인</th><th>국가</th>'
    + '<th>기술명</th><th>분류</th><th>요약</th></tr></thead><tbody>'
    + items.map((r, i) => '<tr>'
      + '<th scope="row">' + (from + i + 1) + '</th>'
      + '<td class="pt-tb__mono">' + ptNoButton(r.appNo) + '</td>'
      + '<td class="pt-tb__mono">' + escapeHtml(r.date || '—') + '</td>'
      + '<td>' + escapeHtml(r.company || '—')
      + (r.isOurs ? ' <span class="pt-own">자사</span>' : '') + '</td>'
      + '<td>' + escapeHtml(r.country || '—') + '</td>'
      + '<td class="pt-tb__t">' + escapeHtml(r.title || '—') + '</td>'
      + '<td>' + escapeHtml(r.catLabel || '—') + '</td>'
      + '<td class="pt-tb__s">' + escapeHtml(r.summary || '—') + '</td>'
      + '</tr>').join('') + '</tbody></table></div>'
    + rangeNote + pager + '</div>';
}

/* ── 머리 배너 ────────────────────────────────────────────────────────
   원자재 카드들과 같은 공용 부품(vizHero)을 그대로 쓴다 — 새 스타일을 만들지
   않는다. 남색 그라데이션·아이콘 상자·흰 제목·연한 부제·오른쪽 배지가 한 벌로
   따라온다.
   ★ --plain 변형: 기본 .viz-hero 는 .viz-figure 의 padding(11px)을 음수 마진으로
     상쇄하는 전제인데, #patentRoot 에는 그 padding 이 없어 좌우가 삐져나온다.
   ★ 배지의 날짜는 데이터에서 읽는다 — 수집 시각이 아니라 '가장 최근 출원일'
     (ptDataSpan().to)이다. 다른 카드의 '데이터 기준'도 수집 시각이 아니라
     마지막 관측 시점을 가리킨다. 값이 없으면 배지를 만들지 않는다.
   ★ 노란 강조는 vizHero 의 8번째 인자에 구절을 넘기기만 하면 된다 —
     색(--hero-em)과 클래스(.viz-hero__em)는 원자재 헤더 6곳이 쓰는 그대로다. */
const PT_HERO_SUB = '주요 특허 및 신소재 분야의 출원 동향을 분석하여,'
  + ' 기술 트렌드와 산업 동향을 파악할 수 있는 인사이트를 제공합니다.';
const PT_HERO_EM = '주요 특허 및 신소재 분야의 출원 동향을 분석';

function ptHero() {
  const to = ptDataSpan().to;
  return vizHero('doc', '특허\u00B7신소재 동향 (KIPRIS)', PT_HERO_SUB,
    to, null, '데이터 기준', 'viz-hero--plain', PT_HERO_EM);
}

/* ══ 특허 가지치기(트리) ═══════════════════════════════════════════════
   예전에는 차트 5개와 표를 한 페이지에 길게 쌓았다(연도 막대 → 도넛·표 2열
   → 가로막대·키워드 2열 → 20행 표). 무엇부터 봐야 할지 알기 어렵고,
   2열에 눌린 도넛·키워드는 글자가 작았다.
   이제 뿌리 하나에서 가지를 펴고 고른 항목 하나만 넓게 그린다.

   ★ 그리는 함수(ptYearly·ptTypes·ptTech·ptApplicants·ptWords·ptRecent)는 한
     줄도 바꾸지 않았다 — 아래 render 에서 그대로 부른다. 숫자·색·범례·필터·
     페이지 이동·툴팁이 예전과 같은 이유다.
   ★ 항목은 이 배열 한 곳에만 적는다. 이름을 바꾸거나 항목을 더할 때 여기만
     고치면 버튼·보조 문구·내용이 함께 따라간다.
   ★ 이름은 각 카드의 제목(.sm-h)을 그대로 쓴다 — 트리에서 부르는 이름과
     펼쳤을 때 보이는 제목이 다르면 같은 것인지 알 수 없다.
   ★ 보조 문구는 지금 고른 기간의 행에서 그때그때 센다(코드에 적지 않는다). */

/* 필터를 켰을 때 결과를 보여 줄 항목(ptTreeShowResult). 가장 자주 찾는 것을 앞에 둔다.
   ★ 처음 열거나 [업데이트] 뒤에는 아무것도 고르지 않는다 — 항목을 눌러야 내용이 나온다. */
const PT_TREE_FIRST = 'recent';
const PT_TREE_ROOT = 'patent';
const PT_TREE_KEY = 'ptTree';
const PT_TREE_HINT = '특허 분석을 눌러 항목을 확인하세요';
/* 항목이 데스크톱에선 왼쪽, 모바일에선 위에 있어 방향은 적지 않는다 */
const PT_TREE_EMPTY = '보고 싶은 항목을 선택하세요.';

/* ★ 주소(해시)는 쓰지 않는다 — 이 사이트의 해시는 setView() 가 메뉴 이름으로
     통째로 덮어쓰는 자리라, 트리 상태를 넣으면 메뉴를 한 번만 눌러도 지워지고
     새로고침 때는 VIEWS 대조에 실패해 대시보드로 튕긴다. sessionStorage 라
     새로고침은 그대로 버틴다(다른 트리 네 벌과 같은 방식이다). */
let _ptTree = (() => {
  try {
    const t = JSON.parse(sessionStorage.getItem(PT_TREE_KEY) || 'null');
    if (t && typeof t === 'object') return { open: t.open || null, pick: t.pick || null };
  } catch (e) { /* 사생활 보호 모드 등 — 기억 못 해도 화면은 그대로 뜬다 */ }
  return { open: PT_TREE_ROOT, pick: null };
})();
function ptTreeSave() {
  try { sessionStorage.setItem(PT_TREE_KEY, JSON.stringify(_ptTree)); } catch (e) { /* 무시 */ }
}

/** 고른 기간의 행에서 보조 문구에 쓸 개수를 센다. */
function ptUniq(rows, fn) {
  const seen = {};
  rows.forEach((r) => {
    const v = fn(r);
    (Array.isArray(v) ? v : [v]).forEach((k) => { if (k) seen[k] = 1; });
  });
  return Object.keys(seen).length;
}

function ptTreeDefs(cur) {
  const ys = cur.map((r) => (r.date || '').slice(0, 4)).filter(Boolean).sort();
  const span = ys.length
    ? (ys[0] === ys[ys.length - 1] ? ys[0] + '년' : ys[0] + '~' + ys[ys.length - 1] + '년')
    : '해당 기간 없음';
  const n = (v, unit) => (v ? v + unit : '해당 기간 없음');
  /* ★ TOP5·TOP10 은 그리는 쪽에서 잘라 내므로 보조 문구도 같은 수로 맞춘다 —
     '12개 분야'라고 적어 놓고 5줄만 보이면 빠진 줄을 찾게 된다. */
  const cap = (v, m) => Math.min(v, m);
  return [{
    g: PT_TREE_ROOT, label: '특허 분석',
    hint: '출원 목록 · 연도 · 유형 · 기술분야 · 출원인 · 키워드',
    items: [
      { id: 'yearly', label: '특허 출원 동향 (연도별)', icon: 'bars',
        sub: span, render: () => ptYearly(cur) },
      { id: 'recent', label: '최근 침대업계 주요 특허 출원', icon: 'table',
        sub: n(cur.length, '건'), render: () => ptRecent(cur) },
      { id: 'types', label: '출원 유형별 현황', icon: 'donut',
        sub: n(cap(ptUniq(cur, (r) => r.kind || '미표기'), 6), '개 유형'),
        render: () => ptTypes(cur) },
      { id: 'tech', label: '주요 기술 분야 TOP5 (특허)', icon: 'rank',
        sub: n(cap(ptUniq(cur, (r) => r.catLabel || '기타/미분류'), 5), '개 분야'),
        render: () => ptTech(cur) },
      { id: 'applicants', label: '주요 출원인(기업) 비교', icon: 'peer',
        /* ★ 0건인 설정 기업도 막대에 자리를 남기므로(ptApplicants) 그 수를 함께 센다 */
        sub: n(ptUniq(cur.concat(((_ptData && _ptData.companies) || [])
          .map((c) => ({ company: c.label }))), (r) => r.company || '미표기'), '개 기업'),
        render: () => ptApplicants(cur) },
      { id: 'words', label: '신소재 관련 특허 키워드 TOP10', icon: 'cloud',
        sub: n(cap(ptUniq(cur, (r) => r.words || []), 10), '개 키워드'),
        render: () => ptWords(cur) },
    ],
  }];
}

/** 차트에서 필터를 켰을 때 결과가 보이는 항목으로 옮긴다.
 *  ★ 한 번에 한 항목만 보이므로, 키워드를 눌러 놓고 키워드 구름을 계속 보고
 *    있으면 '눌렀는데 아무 일도 안 일어난' 것처럼 보인다 — 거른 결과가 나오는
 *    '최근 침대업계 주요 특허 출원'으로 옮겨 준다(필터 바와 [해제 ✕]도 그 안에 있다).
 *  ★ 필터를 끈 경우에는 옮기지 않는다 — 보던 차트에 그대로 머문다. */
function ptTreeShowResult() {
  if (!ptActiveFilters().length) return;
  if (_ptTree.pick === PT_TREE_FIRST && _ptTree.open === PT_TREE_ROOT) return;
  _ptTree.open = PT_TREE_ROOT;
  _ptTree.pick = PT_TREE_FIRST;
  ptTreeSave();
}

function ptTreeHtml(cur) {
  /* ★ 닫으면 내용 영역도 같이 닫는다. 공용 부품은 접어도 보던 것을 남기지만
     (다른 트리 네 벌은 그대로 둔다), 여기서는 '접으면 닫힌다'가 맞다 —
     카드 하나가 화면 한 장을 다 차서, 접었는데 그대로 있으면 접힐 이유가 없다.
     ★ 고른 항목은 _ptTree.pick 에 그대로 남아 다시 펼치면 그 자리다. */
  const defs = ptTreeDefs(cur);
  if (!_ptTree.open) {
    /* 닫힌 모습은 짧게 — 누르라는 말 한 줄이면 된다.
       빈 틀까지 두면 같은 말을 두 번 하고 220px 를 더 차지한다. */
    return '<div class="sf-tree sf-tree--shut" data-tree="pt">'
      + '<nav class="sf-tr" data-tree-nav aria-label="특허 분석 항목 선택">'
      + treeNavHtml('pt', defs, { open: null, pick: null }, PT_TREE_HINT)
      + '</nav></div>';
  }
  return treeBlockHtml('pt', defs, _ptTree,
    PT_TREE_HINT, PT_TREE_EMPTY, '특허 분석 항목 선택');
}

/* ── 9) 기간 필터 ──────────────────────────────────────────────────────── */
function ptRangeUi() {
  const sp = ptDataSpan();
  const today = ptToday();
  const r = ptRange();
  /* ★ min 은 데이터의 가장 오래된 출원일, max 는 오늘 — 미래 날짜와 데이터가
     없는 과거는 달력에서 아예 못 고르게 한다. */
  const inp = (id, val) => '<input class="pt-date" type="date" id="' + id
    + '" value="' + escapeHtml(val || '') + '"'
    + (sp.from ? ' min="' + escapeHtml(sp.from) + '"' : '')
    + ' max="' + escapeHtml(today) + '">';
  return '<div class="pt-filter">'
    + '<span class="pt-filter__l">조회 기간</span>'
    + inp('ptFrom', r.from)
    + '<span class="pt-filter__t">~</span>'
    + inp('ptTo', r.to)
    /* ★ 날짜를 고를 때마다 다시 그리지 않는다 — 입력칸이 새로 만들어져 포커스가
       튀고, 시작일만 고른 중간 상태로 화면이 한 번 바뀐다. [조회]로 확정한다. */
    + '<button class="pt-btn pt-btn--go" type="button" id="ptApply">조회</button>'
    /* ★ 별도의 '전체 범위' 버튼은 두지 않는다 — 달력의 min 이 데이터 최초
       출원일이라, 과거까지 보고 싶으면 시작일을 직접 당겨 고르면 된다.
       안내에 고를 수 있는 범위를 적어 두는 것으로 갈음한다. */
    + (sp.from ? '<span class="pt-filter__h">' + escapeHtml(sp.from) + ' ~ '
      + escapeHtml(today) + ' 사이에서 고를 수 있습니다 (기본 '
      + escapeHtml(PT_DEFAULT_FROM) + '부터)</span>' : '')
    + '</div>';
}

/* ── 값 툴팁 ───────────────────────────────────────────────────────────────
   ★ SVG <title> 만 쓰면 브라우저 기본 툴팁에 맡기게 되어 늦게 뜨고, 모바일에서는
     아예 뜨지 않는다. data-tip 을 읽어 우리가 직접 띄운다.
   ★★ mouseover 뿐 아니라 click(탭)·focus 에도 반응한다 — 손가락으로도 값을 본다. */
function ptTipEl() {
  let t = document.getElementById('ptTip');
  if (!t) {
    t = document.createElement('div');
    t.id = 'ptTip';
    t.className = 'pt-tip';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  return t;
}

function ptTipShow(target, x, y) {
  const msg = target.getAttribute('data-tip');
  if (!msg) return;
  const t = ptTipEl();
  t.textContent = msg;          // 한 줄 문구 — ' · ' 로 항목을 가른다
  t.classList.add('is-on');
  /* 화면 밖으로 나가지 않게 가둔다 — 오른쪽 끝 막대는 왼쪽으로 눕는다 */
  const w = t.offsetWidth, h = t.offsetHeight, pad = 10;
  let left = x + 14, top = y - h - 12;
  if (left + w + pad > window.innerWidth) left = x - w - 14;
  if (left < pad) left = pad;
  if (top < pad) top = y + 18;
  t.style.left = left + 'px';
  t.style.top = top + 'px';
}

function ptTipHide() {
  const t = document.getElementById('ptTip');
  if (t) t.classList.remove('is-on');
}

/** 카드 안의 [data-tip] 요소에 툴팁을 붙인다. 다시 그려도 한 번만 배선된다. */
function wirePtTips(root) {
  if (!root || root.dataset.tipWired === '1') return;
  root.dataset.tipWired = '1';
  const near = (e) => (e.target && e.target.closest ? e.target.closest('[data-tip]') : null);
  root.addEventListener('mousemove', (e) => {
    const t = near(e);
    if (t) ptTipShow(t, e.clientX, e.clientY); else ptTipHide();
  });
  root.addEventListener('mouseleave', ptTipHide);
  // 탭(모바일)·클릭: 같은 것을 다시 누르면 닫는다
  root.addEventListener('click', (e) => {
    const t = near(e);
    if (!t) { ptTipHide(); return; }
    const tip = document.getElementById('ptTip');
    if (tip && tip.classList.contains('is-on') && tip.dataset.for === t.getAttribute('data-tip')) {
      ptTipHide(); return;
    }
    const r = t.getBoundingClientRect();
    ptTipShow(t, r.left + r.width / 2, r.top + r.height / 2);
    ptTipEl().dataset.for = t.getAttribute('data-tip');
  });
  root.addEventListener('focusin', (e) => {
    const t = near(e);
    if (!t) return;
    const r = t.getBoundingClientRect();
    ptTipShow(t, r.left + r.width / 2, r.top);
  });
  root.addEventListener('focusout', ptTipHide);
  window.addEventListener('scroll', ptTipHide, { passive: true });
}

/* ── 추세 안내 — 데이터가 말하게 한다 ─────────────────────────────────────
   ★ '2015년 이후 급감' 같은 문장을 코드에 박지 않는다. 수집 결과가 바뀌면
     그 문장이 거짓이 된다. 정점·최근 합계를 세어 그때그때 만든다.
   ★★ 최근 1~2년이 적은 것을 '급감'이라고만 쓰지 않는다 — 특허는 출원 뒤
     약 1년 6개월이 지나 공개되므로, 최근 연도는 아직 덜 잡힌다. 그 사실을
     같이 적지 않으면 없는 추세를 만들어 보여 주는 셈이 된다. */
function ptTrendNote(rows) {
  const yc = {};
  rows.forEach((r) => {
    const y = (r.date || '').slice(0, 4);
    if (y) yc[y] = (yc[y] || 0) + 1;
  });
  const years = Object.keys(yc).sort();
  if (years.length < 3) return '';
  let peak = years[0];
  years.forEach((y) => { if (yc[y] > yc[peak]) peak = y; });
  /* 동률이면 모두 적는다 — 하나만 고르면 없는 1등을 만드는 셈이다 */
  const peaks = years.filter((y) => yc[y] === yc[peak]);

  /* ★ 공개가 마무리된 해 — 12-31 + 18개월이 데이터 기준일 이전인 해까지. */
  const cut = ptSettledMaxYear();
  const settled = years.filter((y) => Number(y) <= cut);
  const pending = years.filter((y) => Number(y) > cut);
  const avg = (ys) => (ys.length ? (ys.reduce((s2, y) => s2 + yc[y], 0) / ys.length) : 0);
  const last3 = settled.slice(-3);
  const early = settled.slice(0, Math.max(0, settled.length - 3));

  const li = [];
  li.push('<li>가장 많았던 해는 <b>' + peaks.map((y) => y + '년').join('·') + ' '
    + yc[peak] + '건</b>입니다.</li>');

  /* ★ '그 이전'이 1년도 안 되면 비교하지 않는다(한 해를 평균이라 부를 수 없다).
     ★ 추세 판정('늘어나는/줄어드는')은 쓰지 않는다 — 두 평균을 견준 사실만 쓴다. */
  if (last3.length >= 1 && early.length >= 1) {
    const a = avg(last3), b = avg(early);
    const diff = b ? Math.abs(a - b) / b * 100 : (a ? 100 : 0);
    const word = (diff <= PT_SIMILAR_PCT) ? '비슷합니다'
      : (a > b ? '많습니다' : '적습니다');
    li.push('<li>공개가 마무리된 최근 ' + last3.length + '년(' + last3.join('·')
      + ')은 연평균 <b>' + a.toFixed(1) + '건</b>으로, 그 이전 평균('
      + b.toFixed(1) + '건)보다 ' + word + '.</li>');
  }

  if (pending.length) {
    li.push('<li><b>' + escapeHtml(pending.map((y) => y + '년 ' + yc[y] + '건').join(' · '))
      + '</b>은 아직 집계가 덜 된 구간입니다 — '
      + '특허는 출원 뒤 약 1년 6개월이 지나 공개되므로, 최근 연도의 낮은 수치를 '
      + '출원 감소로 읽으면 안 됩니다.</li>');
  }
  if (!li.length) return '';
  return '<div class="pt-trend">'
    + '<div class="pt-trend__h">'
    + '<span class="pt-trend__ico" aria-hidden="true">'
    + '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"'
    + ' stroke-linecap="round" stroke-linejoin="round">'
    + '<rect x="3" y="2.5" width="10" height="11" rx="1.5"/>'
    + '<path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3"/></svg></span>'
    + '특허 출원 흐름 — 있는 그대로</div>'
    + '<ul class="pt-trend__l">' + li.join('') + '</ul></div>';
}

/* ── 오류 화면 ─────────────────────────────────────────────────────────── */
function ptErrorBox() {
  const d = _ptData || {};
  const probe = (d.probe && Array.isArray(d.probe.tries)) ? d.probe.tries : [];
  return '<div class="pt-err">'
    + '<div class="pt-err__h">특허 데이터를 불러오지 못했습니다</div>'
    + '<div class="pt-err__m">' + escapeHtml(d.reason || '알 수 없는 오류') + '</div>'
    + (probe.length ? '<div class="pt-err__d"><b>API 응답</b><ul>'
      + probe.map((t) => '<li><code>' + escapeHtml((t.keyParam || '') + ' · '
        + (t.path || '')) + '</code> — ' + escapeHtml(t.error || 'OK') + '</li>').join('')
      + '</ul></div>' : '')
    + ((d.errors && d.errors.length) ? '<div class="pt-err__d"><b>검색 오류</b><ul>'
      + d.errors.slice(0, 6).map((e) => '<li>' + escapeHtml((e.company || '') + ' / '
        + (e.variant || '') + ' (' + (e.scope || '') + '): ' + (e.error || '')) + '</li>').join('')
      + '</ul></div>' : '')
    + '<div class="pt-err__f">해결 순서 — ① .env 에 <code>KIPRIS_API_KEY</code> 설정'
    + ' ② <code>python kipris_patent.py --probe</code> 로 인증 확인'
    + ' ③ <code>python kipris_patent.py</code> 로 수집</div>'
    + '</div>';
}

/* ── 렌더 ──────────────────────────────────────────────────────────────── */
function renderPatent() {
  const el = document.getElementById('patentRoot');
  if (!el) return;
  let body;
  if (!_ptData) {
    body = '<div class="comp-todo"><span class="comp-todo__badge">준비중</span>'
      + ' [업데이트]를 눌러 데이터를 불러오세요</div>';
  } else if (_ptData.status !== 'ok') {
    body = ptErrorBox();
  } else {
    const r = ptRange();
    const cur = ptRows(r);
    const prev = ptRows(ptPrevRange(r));
    const ipcf = _ptData.ipcFilter || {};
    /* 집계 범위는 위쪽 안내 박스가 아니라 맨 아래 각주에서 한 줄로 밝힌다 */
    const scope = ipcf.enabled
      ? ' · 집계 범위: ' + (ipcf.label || ipcf.codes.join(', ')) + ' 분야'
      : '';
    body = ptHero()
      + ptRangeUi()
      + ptKpiCards(cur, prev)
      + ptTrendNote(cur)
      /* ★ 차트 5개와 표를 세로로 쌓던 자리를 가지치기 하나로 바꿨다.
         그리는 함수는 ptTreeDefs 의 render 에서 그대로 부른다.
         ★ 국가별 지도·표는 잠시 뺀 그대로다 — 해외특허 API 권한이 열리기
           전에는 국내(KR) 하나만 찍혀 지도가 아무것도 말해 주지 않는다.
           ptCountries() 는 지우지 않았고, 트리에 항목 한 줄을 더하면 된다. */
      + '<div class="sm-wrap">' + ptTreeHtml(cur) + '</div>'
      /* ★ 주황 안내 박스를 걷어냈다.
         - 해외특허 대기 안내: 해외 위젯(지도·비율 KPI)을 다 뺐으니 화면에서
           설명할 대상이 없다. 수집기의 foreignNote 는 그대로 두어 로그·JSON 에는
           남는다(왜 해외가 비었는지는 데이터 쪽에서 추적할 수 있어야 한다).
         - 자동 분류 정확도 안내: 내용은 유효하므로 지우지 않고 맨 아래 각주로
           옮긴다(경고 박스만큼 크게 말할 일은 아니다). */
      + ((_ptData.filteredOut && Object.keys(_ptData.filteredOut).length)
        ? '<div class="sm-foot">출원인 검색이 부분일치라 다른 기업이 섞여 옵니다 — '
          + escapeHtml(Object.keys(_ptData.filteredOut)
            .map((k) => k + ' ' + _ptData.filteredOut[k] + '건').join(', '))
          + ' 을 실제 출원인명 검증으로 제외했습니다.</div>'
        : '')
      + (_ptData.truncated ? '<div class="sm-foot">호출 상한에 걸려 일부 기업만 수집됐습니다'
        + ' — kipris_patent.py --max-calls 로 조정하세요.</div>' : '')
      + '<div class="comp-caption">데이터 출처: KIPRIS (특허정보검색서비스)' + scope
      + ' ※ 기간 및 항목은 설정에 따라 변경 가능합니다.'
      + (_ptData.lastUpdated ? ' · 수집 ' + escapeHtml(_ptData.lastUpdated) : '') + '</div>'
      + '<div class="comp-caption pt-fine">' + escapeHtml(_ptData.techNote
        || '기술분야 분류와 키워드 추출은 자동 키워드 매칭 기준이며, 완전히 정확하지 않을 수 있습니다.')
      + '</div>';
  }
  el.innerHTML = body;
  wirePatent();
  wirePtTips(el);
}

function wirePatent() {
  const root = document.getElementById('patentRoot');
  if (!root || root.dataset.wired === '1') return;
  root.dataset.wired = '1';
  root.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'ptApply') { applyDates(); return; }
    /* ── 가지치기 ──────────────────────────────────────────────────────
       다른 트리 네 벌은 wireTree() 로 트리 영역만 부분 갱신하지만, 특허는
       renderPatent() 가 #patentRoot 를 통째로 다시 그리는 구조라 여기에
       얹는다(핸들러는 dataset.wired 로 한 번만 붙으므로 살아남는다).
       ★ 뿌리를 접어도 고른 항목은 기억해 둔다 — 다시 펼치면 그 자리다. */
    const tr = e.target.closest ? e.target.closest('[data-tree-root]') : null;
    if (tr && tr.closest('[data-tree="pt"]')) {
      const g = tr.getAttribute('data-tree-root');
      _ptTree.open = (_ptTree.open === g) ? null : g;
      ptTreeSave();
      renderPatent();
      return;
    }
    const ti = e.target.closest ? e.target.closest('[data-tree-item]') : null;
    if (ti && ti.closest('[data-tree="pt"]')) {
      _ptTree.pick = ti.getAttribute('data-tree-item');
      ptTreeSave();
      renderPatent();
      return;
    }
    const pg = e.target && e.target.closest ? e.target.closest('.pt-pg') : null;
    if (pg && !pg.disabled) {
      const k = parseInt(pg.getAttribute('data-ptpage'), 10);
      if (k >= 1) { _ptPage = k; renderPatent(); }
      return;
    }
    const kw = e.target && e.target.closest ? e.target.closest('[data-ptkw]') : null;
    if (kw) {
      ptToggleFilter('kw', kw.getAttribute('data-ptkw'));
      return;
    }
    const chip = e.target && e.target.closest ? e.target.closest('.pt-chip') : null;
    if (chip) {
      _ptCo = chip.getAttribute('data-ptco') || '';
      _ptPage = 1;
      renderPatent();
      return;
    }
    // 필터 해제 버튼
    const clr = e.target && e.target.closest ? e.target.closest('[data-ptclear]') : null;
    if (clr) {
      const k = clr.getAttribute('data-ptclear');
      _ptPage = 1;
      if (k === 'all') ptClearFilters();
      else if (k === 'year') { _ptYear = ''; renderPatent(); }
      else if (k === 'kind') { _ptKind = ''; renderPatent(); }
      else if (k === 'cat') { _ptCat = ''; renderPatent(); }
      else if (k === 'co') { _ptCo = ''; renderPatent(); }
      else if (k === 'kw') { _ptKw = ''; renderPatent(); }
      return;
    }
    // 차트에서 고르기 — 도넛 조각·범례 / 연도 막대 / 기술분야 행 / 출원인 막대
    const pick = e.target && e.target.closest
      ? e.target.closest('[data-ptkind],[data-ptyear],[data-ptcat],[data-ptco]') : null;
    if (pick) {
      const py = pick.getAttribute('data-ptyear');
      const pc = pick.getAttribute('data-ptco');
      /* ★ 막대 세그먼트는 '그 해 · 그 기업' 한 칸이므로 두 축을 함께 켠다.
         같은 칸을 다시 누르면 둘 다 끈다(반쪽만 남으면 무엇을 보고 있는지 흐려진다). */
      if (py != null && pc != null) {
        if (_ptYear === py && _ptCo === pc) { _ptYear = ''; _ptCo = ''; }
        else { _ptYear = py; _ptCo = pc; }
        _ptPage = 1;
        ptTreeShowResult();
        renderPatent();
        return;
      }
      if (pick.hasAttribute('data-ptkind')) ptToggleFilter('kind', pick.getAttribute('data-ptkind'));
      else if (py != null) ptToggleFilter('year', py);
      else if (pick.hasAttribute('data-ptcat')) ptToggleFilter('cat', pick.getAttribute('data-ptcat'));
      else ptToggleFilter('co', pc);
      return;
    }
    const nob = e.target && e.target.closest ? e.target.closest('.pt-nobtn') : null;
    if (nob) ptOpenDetail(nob.getAttribute('data-appno'));
  });
  /* ★ [조회]를 눌러야 적용한다. 입력칸 값은 DOM 이 들고 있고, 누를 때 읽는다 —
     초안 상태를 자바스크립트에 따로 두면 둘이 어긋날 자리가 생긴다. */
  const applyDates = () => {
    const f = document.getElementById('ptFrom');
    const t = document.getElementById('ptTo');
    let a = (f && f.value) || '';
    let b = (t && t.value) || '';
    if (a && b && a > b) { const x = a; a = b; b = x; }   // 뒤집혀 들어오면 바로잡는다
    /* min/max 는 달력에서만 막힌다 — 값이 프로그램으로 들어오거나 직접 타이핑되면
       범위를 넘을 수 있으므로 여기서 한 번 더 가둔다. */
    const spc = ptDataSpan();
    const tdy = ptToday();
    if (b && b > tdy) b = tdy;
    if (a && spc.from && a < spc.from) a = spc.from;
    /* 기본값과 같은 날짜면 빈 값으로 둔다 — 빈 값 = '기본 기간'이라는 한 가지
       뜻만 갖게 해서, 나중에 기본값을 바꿔도 저장된 값이 어긋나지 않는다. */
    const def = ptDefaultRange();
    _ptFrom = (a && a !== def.from) ? a : '';
    _ptTo = (b && b !== def.to) ? b : '';
    _ptPage = 1;
    renderPatent();
  };
  root.addEventListener('keydown', (e) => {
    // 날짜칸에서 엔터 = 조회
    if (e.key === 'Enter' && e.target && (e.target.id === 'ptFrom' || e.target.id === 'ptTo')) {
      e.preventDefault(); applyDates(); return;
    }
    /* 차트에서 고르는 요소는 role="button" + tabindex 라 키보드로도 눌려야 한다 */
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target && e.target.closest
      ? e.target.closest('[data-ptkind],[data-ptyear],[data-ptcat],[data-ptco]') : null;
    if (!t) return;
    e.preventDefault();
    t.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/* ============================================================
   통합 검색 (헤더 우측)
   ★ 새로 수집하지 않는다. 각 섹션이 '이미 화면에 그리고 있는' 전역 데이터만
     모아 { type, title, snippet, sectionId } 배열로 만든다.
   ★ 데이터는 [업데이트] 이후에 비동기로 채워지므로, 로드 시 한 번 만들고
     refreshSections() 와 검색어 입력 때마다 다시 만든다(항목 수백 개라 값이 싸다).
   ============================================================ */
let _searchIdx = [];

/** 섹션 id → 화면에 보일 이름. dash-card 의 data-section 과 같은 키를 쓴다. */
/* label = 결과에 붙는 태그, view = setView() 에 넘길 실제 뷰 이름.
   ★ 뷰 이름은 VIEWS 배열에 있는 값이어야 한다('material'·'patent'…).
   ★ 전용 화면이 없는 카드(전시회)는 view 를 'dashboard' 로 둔다 —
     대시보드로 돌아간 뒤 그 카드로 스크롤·강조만 한다. */
const SEARCH_SECTIONS = {
  simmons_news: { label: '시몬스 코리아 소식', view: 'simmons_news' },
  material: { label: '원자재 · 원가 동향', view: 'material' },
  competitor: { label: '국내외 경쟁사 분기 실적', view: 'competitor' },
  domestic: { label: '신제품 · 브랜드 동향', view: 'domestic' },
  patent: { label: '특허 · 신소재 동향', view: 'patent' },
  fx: { label: '환율 (원화 시세)', view: 'fx' },
  exh: { label: '글로벌 매트리스 산업 관련 전시·컨퍼런스', view: 'exh' },
};

/** 문자열 정리 — 없으면 빈 문자열(인덱스에 'null' 이 들어가지 않게) */
function sIdxStr(v) { return (v == null) ? '' : String(v).trim(); }

/** 통합 검색 인덱스 생성. 전역 배열 _searchIdx 에 담고 그대로 돌려준다. */
function buildSearchIndex() {
  const idx = [];
  const push = (sectionId, title, snippet) => {
    const t = sIdxStr(title);
    if (!t) return;                       // 제목이 없으면 검색 결과로 쓸 수 없다
    const sec = SEARCH_SECTIONS[sectionId] || { label: sectionId, view: 'dashboard' };
    idx.push({
      type: sec.label, title: t, snippet: sIdxStr(snippet),
      sectionId: sectionId, viewId: sec.view,
    });
  };

  /* 1) 시몬스 코리아 소식 */
  ((_simmonsNews && _simmonsNews.items) || []).forEach((n) => {
    push('simmons_news', n.title, [n.source, n.date].filter(Boolean).join(' · '));
  });

  /* 2) 원자재 · 원가 동향 — 원료 용어(업데이트 전에도 항상 있는 값) */
  ICIS_TERMS.forEach((t) => {
    push('material', t.key + ' — ' + t.full, t.use);
  });

  /* 3) 국내외 경쟁사 분기 실적 — 국외 상장사 카드 */
  ((_competitors && _competitors.global) || []).forEach((c) => {
    const bits = [];
    if (c.ticker) bits.push(c.ticker);
    if (c.quarter) bits.push(c.quarter);
    if (c.revenue != null) bits.push('매출 ' + fmtUsd(c.revenue));
    push('competitor', c.name, bits.join(' · '));
  });

  /* 4) 신제품 · 브랜드 동향 */
  (_domestic || []).forEach((it) => {
    push('domestic', it.title, [it.brand, it.product_name, it.source].filter(Boolean).join(' · '));
  });

  /* 5) 특허 · 신소재 동향 (KIPRIS)
     ★ 요약(summary)까지 넣는다 — 제목이 '매트리스 조립체'처럼 짧고 비슷해서
       제목만으로는 검색어가 거의 걸리지 않는다. */
  ((_ptData && _ptData.rows) || []).forEach((r) => {
    /* words 는 이 특허에 걸린 분류 키워드다(화면의 키워드 칩과 같은 값).
       '라텍스'처럼 분류표에는 있지만 제목·요약에 안 나오는 말이 여기서 걸린다. */
    const kw = Array.isArray(r.words) ? r.words.join(' ') : '';
    push('patent', r.title,
      [r.company, r.date, r.catLabel, kw, r.summary].filter(Boolean).join(' · '));
  });

  /* 5-1) 환율 — 통화 카드(USD·EUR·JPY). 'USD' 같은 통화 코드가 여기서 걸린다. */
  ((_fxa && _fxa.cards) || []).forEach((c) => {
    push('fx', [c.name, c.cur].filter(Boolean).join(' '),
      ['원 / ' + sIdxStr(c.unit), (c.now != null ? fxNum(c.now) + '원' : '')]
        .filter(Boolean).join(' · '));
  });

  /* 6) 글로벌 매트리스 산업 관련 전시·컨퍼런스 — 이 카드의 개최지(국가·도시)가 인덱스에서
     유일하게 나라 이름을 가진 자료다('미국' 같은 검색어가 여기서 걸린다). */
  ((_exh && _exh.items) || []).forEach((x) => {
    push('exh', x.name,
      [x.city, x.country, exhRange(x)].filter(Boolean).join(' · '));
  });

  _searchIdx = idx;
  return idx;
}

/** 정규식 특수문자 이스케이프 — 사용자가 친 글자를 그대로 찾게 한다 */
function srEscRe(v) { return String(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** 일치 부분만 <mark> 로 감싼다.
 *  ★ HTML 이스케이프를 먼저 하고 그 다음에 <mark> 를 넣는다 — 순서를 바꾸면
 *    <mark> 태그까지 escapeHtml 에 먹혀 화면에 태그가 글자로 보인다. */
function srMark(text, q) {
  const safe = escapeHtml(String(text));
  const key = escapeHtml(String(q || ''));
  if (!key) return safe;
  return safe.replace(new RegExp('(' + srEscRe(key) + ')', 'gi'), '<mark>$1</mark>');
}

/** 검색어로 인덱스를 거른다. 제목에서 걸린 것 먼저, 그 다음 부가정보. 최대 20개. */
function searchQuery(q) {
  const key = String(q || '').trim().toLowerCase();
  if (!key) return [];
  const hitT = [], hitS = [];
  /* ★ 섹션 이름(type)도 훑는다 — '원자재'·'특허'처럼 섹션을 가리키는 말로
     찾는 경우가 많은데, 그 말이 개별 항목 제목에는 안 들어 있다. */
  buildSearchIndex().forEach((r) => {
    if (r.title.toLowerCase().indexOf(key) >= 0) hitT.push(r);
    else if (r.snippet.toLowerCase().indexOf(key) >= 0
      || r.type.toLowerCase().indexOf(key) >= 0) hitS.push(r);
  });
  return hitT.concat(hitS).slice(0, 20);
}

/** 결과 드롭다운 그리기. 검색어가 비면 숨긴다. */
function renderSearchResults(q) {
  const box = document.getElementById('searchResults');
  const input = document.getElementById('globalSearch');
  if (!box || !input) return;
  const key = String(q || '').trim();
  if (!key) {
    box.hidden = true; box.innerHTML = '';
    input.setAttribute('aria-expanded', 'false');
    return;
  }
  const rows = searchQuery(key);
  box.innerHTML = rows.length
    ? '<div class="hdr-drop__cnt">' + rows.length + '건'
      + (rows.length === 20 ? ' (상위 20건)' : '') + '</div>'
      + rows.map((r, i) => '<button type="button" class="sr-item" role="option"'
        + ' aria-selected="false" data-sr="' + i + '" data-sec="' + escapeHtml(r.sectionId) + '"'
        + ' data-view="' + escapeHtml(r.viewId) + '" data-title="' + escapeHtml(r.title) + '">'
        + '<span class="sr-item__t">' + srMark(r.title, key) + '</span>'
        + '<span class="sr-item__m"><span class="sr-tag">' + escapeHtml(r.type) + '</span>'
        + (r.snippet ? '<span class="sr-item__s">' + srMark(r.snippet, key) + '</span>' : '')
        + '</span></button>').join('')
    : '<div class="hdr-drop__empty">‘' + escapeHtml(key) + '’에 대한 결과가 없습니다</div>';
  box.hidden = false;
  input.setAttribute('aria-expanded', 'true');
}

/** 2초만 테두리로 짚어 준다 */
function searchFlash(elm) {
  if (!elm) return;
  elm.scrollIntoView({ behavior: 'smooth', block: 'center' });
  elm.classList.add('is-found');
  setTimeout(() => elm.classList.remove('is-found'), 2000);
}

/** 전환된 화면 안에서 제목과 맞는 '가장 작은' 요소를 찾는다.
 *  ★ 가장 안쪽(자식이 더 안 걸리는) 것을 고른다 — 안 그러면 섹션 전체가
 *    잡혀서 카드를 통째로 강조하게 된다. 못 찾으면 null. */
function searchFindItem(scope, title) {
  const raw = String(title || '').trim();
  if (!scope || !raw) return null;
  const SEL = 'tr, li, .sk-card, .ig-card, .dom-item, .gco-card, .ds-card, .mk-card,'
    + ' .mt-card, .news-card, .fxa-c, .sq-row, .exh-li, .exh-rep__i, .viz-figure';
  /* ★ .viz-figure(도표 한 덩이)도 후보에 넣는다 — 원자재 화면에는 원료 용어
     표가 렌더되지 않아(tr 0개), 'PPG'를 품은 가장 작은 요소가 그 도표다.
     빼 버리면 섹션 카드를 통째로 강조하게 된다. */
  const nodes = [].slice.call(scope.querySelectorAll(SEL)).filter((e) =>
    e.offsetParent !== null || getComputedStyle(e).position === 'fixed');

  /* ★ 제목을 그대로 못 찾는 경우가 있다 — 인덱스 제목은 우리가 이어 붙인
     문자열이라(예: 'PPG — Polypropylene Glycol (…)') 화면의 표 한 줄에는
     그 구분자(' — ')가 없다. 그래서 전체 → 앞토막 → 앞 8글자 순으로 좁혀 본다. */
  const keys = [];
  const add = (v) => {
    const k = String(v || '').trim().toLowerCase();
    if (k && keys.indexOf(k) < 0) keys.push(k);
  };
  add(raw);
  add(raw.split(' — ')[0]);
  add(raw.split(' (')[0]);
  add(raw.slice(0, 8));

  for (let i = 0; i < keys.length; i++) {
    let best = null;
    nodes.forEach((e) => {
      const t = (e.textContent || '').trim().toLowerCase();
      if (!t || t.indexOf(keys[i]) < 0) return;
      /* 가장 안쪽(글자 수가 가장 적은) 것을 고른다 — 아니면 섹션이 통째로 잡힌다 */
      if (!best || t.length < best.len) best = { el: e, len: t.length };
    });
    if (best) return best.el;
  }
  return null;
}

/** 결과 클릭 → 그 항목이 사는 '전용 화면'으로 전환한 뒤, 항목까지 스크롤 + 강조.
 *  ★ setView() 가 window.scrollTo(0,0) 을 부르므로 스크롤은 그 다음 프레임에
 *    해야 한다. 같은 프레임에서 부르면 맨 위로 되감겨 아무 데도 못 간다.
 *  ★ 화면을 바꾸면 그 섹션이 다시 그려지는 경우가 있어, 항목을 못 찾으면
 *    한 번 더 늦게 찾아본다(그래도 없으면 섹션 카드를 강조한다). */
function searchGoto(viewId, sectionId, title) {
  const view = (VIEWS.indexOf(viewId) >= 0) ? viewId : 'dashboard';
  // 원자재 검색 결과는 원료 용어(ICIS)뿐이다 — ICIS 카드를 고른 채로 연다
  if (view === 'material') mtTreePick('icis');
  setView(view);
  const card = () => document.querySelector('.dash-card[data-section="' + sectionId + '"]');
  const tryFlash = (retry) => {
    const c = card();
    if (!c) return;
    const item = searchFindItem(c, title);
    if (item && item !== c) { searchFlash(item); return; }
    if (retry > 0) { setTimeout(() => tryFlash(retry - 1), 260); return; }
    searchFlash(c);                       // 항목을 못 찾으면 카드째 강조
  };
  requestAnimationFrame(() => tryFlash(2));
}

function initSearch() {
  const input = document.getElementById('globalSearch');
  const box = document.getElementById('searchResults');
  const clear = document.getElementById('searchClear');
  if (!input || !box) return;

  const close = () => { box.hidden = true; input.setAttribute('aria-expanded', 'false'); };
  const sync = () => {
    if (clear) clear.hidden = !input.value;
    renderSearchResults(input.value);
  };

  input.addEventListener('input', sync);
  input.addEventListener('focus', sync);

  if (clear) clear.addEventListener('click', () => { input.value = ''; sync(); input.focus(); });

  box.addEventListener('click', (e) => {
    const b = e.target.closest('.sr-item');
    if (!b) return;
    close();
    searchGoto(b.dataset.view, b.dataset.sec, b.dataset.title);
  });

  /* 키보드: ↑↓ 이동 · Enter 선택 · Esc 닫기 */
  input.addEventListener('keydown', (e) => {
    const items = [].slice.call(box.querySelectorAll('.sr-item'));
    const cur = items.findIndex((x) => x.classList.contains('is-on'));
    if (e.key === 'Escape') { close(); input.blur(); return; }
    if (!items.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (e.key === 'ArrowDown')
        ? (cur + 1) % items.length
        : (cur <= 0 ? items.length - 1 : cur - 1);
      items.forEach((x) => { x.classList.remove('is-on'); x.setAttribute('aria-selected', 'false'); });
      items[next].classList.add('is-on');
      items[next].setAttribute('aria-selected', 'true');
      items[next].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const pick = items[cur >= 0 ? cur : 0];
      if (pick) { close(); searchGoto(pick.dataset.view, pick.dataset.sec, pick.dataset.title); }
    }
  });

  /* 바깥을 누르면 닫는다 */
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.hdr-search')) close();
  });
}

/* ============================================================
   글로벌 매트리스 산업 관련 전시·컨퍼런스 (대시보드 전용 카드)
   ★ public/data/exhibitions.json 하나만 읽는다(외부 호출 없음).
   ★ 지금 들어 있는 일정은 임시값이다 — JSON 의 provisional 이 true 인 동안
     화면 아래에 '잠정치' 각주가 나간다. 실데이터로 갈아 끼우면 false 로 바꾼다.
   ============================================================ */
const EXH_DATA_URL = 'public/data/exhibitions.json';
let _exh = null;        // 로드 결과 (실패하면 null)
let _exhErr = null;     // 실패 이유 — 조용히 비우지 않고 화면에 그대로 보여 준다

/** 국가 → 국기 그림(public/flags/xx.svg). 이모지는 Windows 에서 'CN' 같은 글자로 나와 그림을 쓴다.
 *  표에 없는 나라는 국기 없이 글자만 나간다(모양이 깨지지 않게). */
const EXH_FLAG = {
  '중국': 'cn', '미국': 'us', '독일': 'de', '이탈리아': 'it', '프랑스': 'fr', '일본': 'jp',
  '영국': 'gb', '싱가포르': 'sg', '한국': 'kr', '콜롬비아': 'co', 'UAE': 'ae',
};
function exhFlagImg(country) {
  const cc = EXH_FLAG[sIdxStr(country)];
  return cc ? '<img class="exh-flag" src="public/flags/' + cc + '.svg" alt="' + escapeHtml(sIdxStr(country)) + ' 국기">' : '';
}

async function fetchExhibitions() {
  try {
    const res = await fetch(EXH_DATA_URL, { cache: 'no-store' });
    if (res.status === 404) throw new Error('데이터 파일 없음 (' + EXH_DATA_URL + ')');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const d = await res.json();
    if (!d || !Array.isArray(d.items)) throw new Error('형식이 올바르지 않습니다');
    _exh = d; _exhErr = null;
  } catch (e) {
    _exh = null; _exhErr = (e && e.message) ? e.message : String(e);
    console.warn('[exhibitions] 로드 실패:', e);
  }
  renderExhMap();
  renderExhList();
  renderExhExtra();
}

/** 오늘 0시(로컬) — D-day 계산 기준. 시분초가 섞이면 하루씩 어긋난다. */
function exhToday() {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

/** 'YYYY-MM-DD' → Date(로컬 0시). 형식이 아니면 null. */
function exhDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
}

/** 시작일까지 남은 일수. 음수면 이미 시작한(또는 끝난) 행사. */
function exhDday(item) {
  const d = exhDate(item.start);
  return d ? Math.round((d - exhToday()) / 86400000) : null;
}

/** 기간 표기: 'YYYY. M월 D일 ~ D일' (달이 다르면 뒤에도 월을 붙인다) */
function exhRange(item) {
  const a = exhDate(item.start), b = exhDate(item.end);
  if (!a) return '';
  const f = (x) => (x.getMonth() + 1) + '월 ' + x.getDate() + '일';
  if (!b || +a === +b) return a.getFullYear() + '. ' + f(a);
  const tail = (a.getMonth() === b.getMonth()) ? (b.getDate() + '일') : f(b);
  return a.getFullYear() + '. ' + f(a) + ' ~ ' + tail;
}

/* 분류 5가지 — 도넛(분야별 비중)과 '다가오는 행사' 카드의 분야 배지가 본다.
   ★ 지도 마커·목록 점은 더 이상 이 표를 보지 않는다(아래 국가 색표로 옮겼다).
   JSON 의 category 가 이 표에 없으면 '기타'로 떨어진다(색이 비지 않게). */
const EXH_CATS = [
  { key: '가구·인테리어', cls: 'furn' },
  { key: '수면·매트리스', cls: 'sleep' },
  { key: '소재·기술', cls: 'mat' },
  { key: '가전·테크', cls: 'tech' },
  { key: '수면건강', cls: 'health' },
  { key: 'AI', cls: 'ai' },
];
function exhCatCls(v) {
  const hit = EXH_CATS.filter((c) => c.key === sIdxStr(v))[0];
  return hit ? hit.cls : 'etc';
}

/* ── 국가 색 — 지도 마커 · 목록 점 · 지도 아래 범례가 모두 이 표를 본다 ──
   ★ 왜 분야가 아니라 국가인가: 지도는 '어디서 열리나'를 보는 그림이라,
     점 색이 나라를 가리켜야 지도의 점과 오른쪽 목록의 행을 눈으로 이을 수 있다.
     분야는 색에서 빠지는 대신 목록 소제목('도시 · 분야')과 도넛이 계속 알려 준다.
   ★ 색을 클래스(.exh-dot--*)가 아니라 인라인 style 로 넣는다 — 나라는 데이터에서
     오는 값이라 CSS 에 미리 적어 둘 수 없다. 도넛 범례도 같은 방식이다.
   ★ 표에 없는 나라가 JSON 에 들어와도 점이 회색으로 뭉치지 않게, 여분 색을
     items 에 나온 순서대로 하나씩 내어 준다(같은 나라는 언제나 같은 색). */
const EXH_COUNTRY_COLORS = {
  '미국': 'var(--blue)',
  '독일': 'var(--amber)',
  '중국': 'var(--violet)',
  '콜롬비아': 'var(--cyan)',
  '이탈리아': 'var(--green)',
  'UAE': 'var(--accent)',
  '한국': '#DB2777',
};
const EXH_COUNTRY_SPARE = ['#DB2777', '#4F46E5', '#B45309', '#65A30D', '#0F766E', '#9333EA'];
let _exhCcSrc = null, _exhCc = null;
function exhCountryMap() {
  if (_exhCc && _exhCcSrc === _exh) return _exhCc;   /* 데이터가 그대로면 다시 만들지 않는다 */
  const m = {};
  Object.keys(EXH_COUNTRY_COLORS).forEach((k) => { m[k] = EXH_COUNTRY_COLORS[k]; });
  let spare = 0;
  ((_exh && _exh.items) || []).forEach((x) => {
    const k = sIdxStr(x && x.country);
    if (!k || m[k]) return;
    m[k] = EXH_COUNTRY_SPARE[spare % EXH_COUNTRY_SPARE.length];
    spare += 1;
  });
  _exhCcSrc = _exh;
  _exhCc = m;
  return m;
}
function exhCountryColor(v) { return exhCountryMap()[sIdxStr(v)] || 'var(--slate)'; }
function exhDotHtml(country) {
  return '<i class="exh-dot" style="background:' + exhCountryColor(country) + '"></i>';
}

/* ── 차트 클릭 필터 ───────────────────────────────────────────────────
   도넛 조각을 누르면 그 분야만, 막대를 누르면 그 나라만 지도·목록에 남긴다.
   ★ 한 번에 하나만 건다 — 분야와 나라를 겹쳐 걸 수 있게 하면 '0건'이 나오는
     조합이 대부분이라(예: 가전·테크 ∩ 독일) 화면이 자주 비어 버린다.
     다른 축을 누르면 앞의 필터는 버리고 새로 건다.
   ★ 차트(도넛·막대)는 언제나 items 전체로 그린다. 필터가 걸렸다고 차트까지
     줄이면 '미국'을 고른 뒤 막대에 미국 하나만 남아 되돌아올 길이 없어진다.
     줄어드는 것은 지도와 목록뿐이고, 차트는 지금 무엇이 선택됐는지만 표시한다. */
let _exhFilter = null;          // { kind: 'cat' | 'country', key } · 없으면 null

function exhOnFocus() {
  const c = document.getElementById('content');
  return !!(c && c.dataset.view === 'exh');
}
/* ★ 요약 카드(대시보드)에는 도넛·막대가 없다 — 거기서는 필터를 걸 수도, 풀 수도
   없으므로 아예 적용하지 않는다. 그러지 않으면 전용 화면에서 건 필터 때문에
   대시보드 카드가 이유 없이 몇 건만 보여 준다. */
function exhFilter() { return exhOnFocus() ? _exhFilter : null; }

function exhHit(x, f) {
  if (!f) return true;
  return sIdxStr(f.kind === 'cat' ? (x && x.category) : (x && x.country)) === f.key;
}
/** 필터까지 적용된 목록(날짜순) */
function exhVisible() {
  const f = exhFilter();
  return exhSorted().filter((x) => exhHit(x, f));
}
/** 필터 라벨·색 — 칩과 안내문이 함께 쓴다 */
function exhFilterLabel(f) { return f.key + (f.kind === 'cat' ? ' 분야' : ' 지역'); }
function exhFilterColor(f) {
  return f.kind === 'cat' ? exhCatColor(f.key) : exhCountryColor(f.key);
}

/** 같은 것을 다시 누르면 해제, 다른 것을 누르면 그것으로 갈아 끼운다 */
function exhSetFilter(kind, key) {
  const k = sIdxStr(key);
  if (!k) return;
  const same = _exhFilter && _exhFilter.kind === kind && _exhFilter.key === k;
  _exhFilter = same ? null : { kind: kind, key: k };
  exhRenderAll();
}
function exhClearFilter() { _exhFilter = null; exhRenderAll(); }
function exhRenderAll() { renderExhMap(); renderExhList(); renderExhExtra(); }

/** 도넛 조각·막대·칩 ✕ 클릭을 한 곳에서 받는다(다시 그려도 살아 있게 위임) */
function exhWireFilter(root) {
  if (!root || root.dataset.filterWired) return;
  root.dataset.filterWired = '1';
  root.addEventListener('click', (e) => {
    const t = e.target;
    if (t.closest('[data-exhclear]')) { exhClearFilter(); return; }
    const cat = t.closest('[data-exhcat]');
    if (cat) { exhSetFilter('cat', cat.getAttribute('data-exhcat')); return; }
    const cty = t.closest('[data-exhcountry]');
    if (cty) { exhSetFilter('country', cty.getAttribute('data-exhcountry')); }
  });
  /* SVG 조각은 button 이 아니라 path 라 Enter/Space 가 저절로 먹지 않는다 */
  root.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const cat = e.target.closest && e.target.closest('[data-exhcat]');
    if (cat && cat.tagName.toLowerCase() === 'path') {
      e.preventDefault();
      exhSetFilter('cat', cat.getAttribute('data-exhcat'));
    }
  });
}

/** D-day 라벨. 지난 행사는 '종료'. */
function exhDlabel(d) {
  if (d == null) return '';
  return (d < 0) ? '종료' : (d === 0 ? 'D-DAY' : 'D-' + d);
}

/** 'YYYY.MM.DD ~ MM.DD' — 숫자 정렬이 되는 짧은 기간 표기 */
function exhShort(item) {
  const a = exhDate(item.start), b = exhDate(item.end);
  if (!a) return '';
  const p2 = (n) => String(n).padStart(2, '0');
  const head = a.getFullYear() + '.' + p2(a.getMonth() + 1) + '.' + p2(a.getDate());
  if (!b || +a === +b) return head;
  return head + ' ~ ' + p2(b.getMonth() + 1) + '.' + p2(b.getDate());
}

/** 시작일 순으로 정렬된 행사 목록 */
function exhSorted() {
  return (_exh && Array.isArray(_exh.items) ? _exh.items.slice() : [])
    .sort((a, b) => String(a.start).localeCompare(String(b.start)));
}

/* ── 지도 칸 (미니 세계지도) ─────────────────────────────────────────────
   ★ 카드가 세계시간과 같은 크기(본문 150px)로 줄면서, 예전 전체 폭 판에서
     쓰던 '나라 라벨 4장'은 넣지 않는다 — 라벨 한 장이 45px 라 150px 안에
     네 장이 물리적으로 안 들어가고, 넣으면 지도를 다 덮는다.
     대신 도시마다 점을 찍고 hover 툴팁(도시 · 행사명)으로 상세를 준다. */
/** 지도에서 포개지는 점을 최소 간격만큼 밀어 떼어 놓는다(지도학의 displacement).
 *
 *  ★ 왜 필요한가: 프랑크푸르트와 쾰른은 세계지도(649px 폭) 위에서 중심이
 *    4px 밖에 안 떨어져 점이 사실상 완전히 포개졌다. 위에 그려진 쾰른이 클릭을
 *    전부 가져가는 바람에 프랑크푸르트 말풍선은 아예 열 수가 없었다
 *    (프랑크푸르트 점 한가운데를 눌러도 쾰른이 열렸다).
 *    도시마다 점을 따로 찍기로 한 이상, 포개진 점은 떼어 놔야 그 결정이 뜻을 갖는다.
 *
 *  ★ 계산은 '지도 폭에 대한 %' 한 가지 단위로 한다. 지도가 2:1 이라 세로 1% 는
 *    가로 0.5% 와 같은 길이다 — 그래서 top 을 반으로 접어(v) 거리를 잰다.
 *    이렇게 하지 않으면 세로로 겹친 점을 실제보다 멀다고 판단한다.
 *
 *  ★ 미는 거리는 지도 폭의 1.2% 안쪽이고(649px 지도에서 8px 남짓), 어느 도시인지는
 *    말풍선 제목('국가 · 도시')이 밝혀 준다. 좌표 자체는 건드리지 않는다 —
 *    그리는 자리만 옮긴다.
 */
function exhSpread(pcts, minPct) {
  const MIN = minPct;
  const pts = pcts.map((p) => ({ u: p.left, v: p.top / 2 }));
  /* 한 번에 안 풀리는 뭉치(유럽처럼 셋이 몰린 곳)가 있어 몇 번 되풀이한다 */
  for (let pass = 0; pass < 12; pass++) {
    let moved = false;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        let du = pts[j].u - pts[i].u;
        let dv = pts[j].v - pts[i].v;
        let d = Math.sqrt(du * du + dv * dv);
        if (d >= MIN) continue;
        if (d < 1e-6) { du = 1e-3; dv = 1e-3; d = Math.sqrt(2) * 1e-3; }   /* 완전히 같은 자리 */
        const push = (MIN - d) / 2 / d;
        pts[i].u -= du * push; pts[i].v -= dv * push;
        pts[j].u += du * push; pts[j].v += dv * push;
        moved = true;
      }
    }
    if (!moved) break;
  }
  /* 밀다가 지도 밖으로 나가지 않게 가장자리에서 멈춘다 */
  return pts.map((p) => ({
    left: Math.min(97.5, Math.max(2.5, p.u)),
    top: Math.min(96, Math.max(4, p.v * 2)),
  }));
}

function renderExhMap() {
  const el = document.getElementById('exhMapRoot');
  if (!el) return;
  if (!_exh) {
    el.innerHTML = emptyState(_exhErr
      ? '전시회 일정을 불러오지 못했습니다 — ' + _exhErr : '전시회 일정 준비중');
    return;
  }
  const items = exhSorted();
  const f = exhFilter();

  /* 같은 도시의 행사는 점 하나에 모은다 — 겹쳐 찍으면 무엇인지 알 수 없다.
     ★ 필터가 걸려도 도시를 빼지 않고 전부 찍는다. 걸리지 않는 도시는 흐리게
       두는 편이 '어디가 빠졌는지'까지 보여 준다 — 점을 지우면 지도가 휑해져서
       무엇이 걸러진 결과인지 알 수 없다. hit 이 그 도시의 '걸린 행사'다. */
  const byCity = {};
  items.forEach((x) => {
    if (x.lat == null || x.lon == null) return;
    const k = sIdxStr(x.city);
    if (!byCity[k]) byCity[k] = { city: k, country: sIdxStr(x.country), lat: +x.lat, lon: +x.lon, evs: [], hit: [] };
    byCity[k].evs.push(x);
    if (exhHit(x, f)) byCity[k].hit.push(x);
  });
  const cities = Object.keys(byCity).map((k) => byCity[k]);
  const onCities = cities.filter((c) => c.hit.length);
  const onEvents = onCities.reduce((a, c) => a + c.hit.length, 0);

  /* ★ 점의 최종 자리는 '그린 뒤에' 잡는다(exhPlaceMarkers) — 떼어 놓을 거리는
     픽셀로 정해야 하는데(점 크기가 15px 고정) 지도 폭은 지금 알 수 없기 때문이다.
     여기서는 제 좌표에 놓고 lat/lon 을 실어 보낸다. */
  const dots = cities.map((c, i) => {
    /* 오른쪽 끝 도시는 말풍선을 왼쪽으로 펼친다(지도 밖으로 나가지 않게) */
    const side = (mapPct(c.lat, c.lon).left > 62) ? ' exh-mk--l' : '';
    /* ★ 클래스명을 is-off 로 쓰면 안 된다 — 전역 `.is-off{display:none!important}`
       (탭 숨김용)이 있어서 흐려지는 대신 통째로 사라진다. sq-row 에서 같은 일을
       겪고 남긴 경고가 styles.css 에 있다. 여기서는 is-dim 을 쓴다. */
    const off = c.hit.length ? '' : ' is-dim';    /* 필터에 걸리지 않은 도시 */
    const shown = c.hit.length ? c.hit : c.evs;   /* 말풍선·개수는 걸린 것만 */
    const rows = shown.slice()
      .sort((x, y) => String(x.start).localeCompare(String(y.start)))
      .map((e) => '<span class="exh-pop__r">'
        + exhDotHtml(c.country)
        + '<b>' + escapeHtml(sIdxStr(e.name).split(' (')[0]) + '</b>'
        + '<u>' + escapeHtml(exhShort(e)) + '</u></span>').join('');
    return '<span class="exh-mk' + side + off + '"'
      + ' data-lat="' + c.lat + '" data-lon="' + c.lon + '"'
      + ' data-city="' + escapeHtml(c.city) + '"'
      + ' style="' + mapPos(c.lat, c.lon) + '">'
      + '<button type="button" class="exh-mk__b" data-exhcity="' + i + '"'
      + ' aria-expanded="false" aria-label="'
      + escapeHtml([c.country, c.city].filter(Boolean).join(' ')) + ' 행사 보기">'
      /* ★ 점은 도시마다 하나만 찍는다. 색이 나라 기준이 된 뒤로는 한 도시의
         행사 수만큼 점을 찍으면 똑같은 색 점이 나란히 붙어 오류처럼 보였다
         (광저우 2건 · 쾰른 2건). 대신 2건 이상이면 옆에 숫자를 붙인다. */
      + exhDotHtml(c.country)
      + (shown.length > 1 ? '<i class="exh-mk__n">' + shown.length + '</i>' : '')
      + '</button>'
      + '<span class="exh-pop">'
      /* ★ 말풍선 제목은 언제나 '국가 · 도시' 다. 점은 도시(좌표)마다 찍히므로
         같은 나라라도 프랑크푸르트와 쾰른은 서로 다른 점이다 — 제목에 나라만
         있으면 두 점이 똑같아 보여 어느 도시를 연 건지 알 수 없다.
         도시를 모르는 자료(city 가 빈 값)면 나라만 내보낸다 — 없는 도시를
         지어내지 않는다. */
      + '<span class="exh-pop__h"><b>' + escapeHtml(c.country) + '</b>'
      /* ★ 가운뎃점 양옆 공백을 CSS 여백이 아니라 글자(&#160;)로 넣는다 —
         여백으로 띄우면 눈에는 '독일 · 쾰른' 인데 실제 글자는 '독일· 쾰른' 이라
         복사하거나 화면 낭독기로 읽을 때 붙어 나온다. */
      + (c.city ? '<em>&#160;·&#160;' + escapeHtml(c.city) + '</em>' : '') + '</span>'
      + rows + '</span></span>';
  }).join('');

  /* ★ 라벨을 항상 띄우지 않는다 — 지도를 덮어 대륙이 안 보였다.
     점을 누르면 그 도시 것만 펼친다(한 번에 하나). 지도 바깥을 누르면 닫힌다.
     라벨은 점 안에 같이 넣어 두고 CSS 로 감춰 둔다 — 위치 계산이 따로 필요 없다. */
  /* ★ 범례는 items 에 실제로 나온 나라만, 많은 순으로 낸다(아래 막대그래프와 같은 순서).
     나라 목록을 코드에 적어 두면 데이터를 갈아 끼웠을 때 범례만 옛말이 된다. */
  const legend = exhByCountry(items).map((c) => {
    /* 나라 필터가 걸리면 범례도 지도와 같이 흐려진다 — 색표와 지도가 따로 놀지 않게 */
    const off = (f && f.kind === 'country' && f.key !== c.key) ? ' is-dim' : '';
    return '<span class="exh-lg' + off + '">' + exhDotHtml(c.key) + escapeHtml(c.key) + '</span>';
  }).join('');

  /* ★ 상자가 2:1 이라(.exh-map) 지도 그림과 상자가 정확히 겹친다 —
     세계시간(.wc-map)·슬립테크(.gsl-map) 지도와 같은 구조다(안쪽 래퍼 없음). */
  exhWireMap(el);
  exhWireMapResize();
  el.innerHTML = '<div class="exh-map">'
    + '<img class="exh-map__img" src="world-map.svg" alt="" />' + dots + '</div>'
    + '<div class="exh-lgs">' + legend + '</div>'
    /* ★ 각주는 두 줄 안에 끝내야 한다 — 카드 본문이 150px 라 세 줄이 되면
       마지막 줄이 페이드에 잘린다. 출처 문구는 '잠정치'와 내용이 겹쳐 뺐다. */
    + '<div class="exh-note exh-note--tight">'
    /* 한 줄로 끝낸다 — 두 줄이 되면 요약 카드 본문(225px)을 넘어 잘린다 */
    + onCities.length + '개 도시 · ' + onEvents + '개 행사'
    + (f ? ' · ' + escapeHtml(exhFilterLabel(f)) + '만 보는 중' : ' · 점을 누르면 상세')
    + (_exh.provisional ? ' · 일정은 <b>잠정치</b>' : '')
    + '</div>'
    /* 지도 각주 아래 — 전용 화면에서만 채워진다(exhPanelHtml 이 판단) */
    + '<div id="exhPanelRoot">' + exhPanelHtml() + '</div>';
  exhPlaceMarkers(el);
  exhSyncPick();
}

/* ── 행사 상세 패널 (지도 아래) ─────────────────────────────────────────
   지도 점이나 오른쪽 목록 행을 누르면 지도 아래에 그 행사 하나를 펼친다.
   ★ 전용 화면(#exh)에서만 낸다 — 대시보드 요약 카드는 본문 높이가 정해져 있어
     패널을 넣으면 아래가 잘린다(exhOnFocus 로 가른다).
   ★ 보여 주는 것은 exhibitions.json 에 실제로 있는 값뿐이다. 주최사·입장료·
     참가 기업 수 같은 칸은 데이터에 없으므로 만들지 않는다.
   ★ 이미지는 '다가오는 주요 행사' 카드가 쓰는 items[].image 를 그대로 쓴다 —
     새로 받아 오지 않는다. 없으면 분야 색 그라데이션에 행사명을 얹는다. */
let _exhPick = null;        // 고른 행사의 name · null 이면 안내만

/** 같은 도시의 행사들(필터에 걸린 것 기준) */
function exhCityEvents(city) {
  const f = exhFilter();
  const all = exhSorted().filter((x) => sIdxStr(x.city) === sIdxStr(city));
  const hit = all.filter((x) => exhHit(x, f));
  return hit.length ? hit : all;
}

/** 날짜가 가장 가까운 예정 행사(없으면 가장 최근에 끝난 것) */
function exhNearest(list) {
  const up = list.filter((x) => { const d = exhDday(x); return d != null && d >= 0; });
  if (up.length) return up[0];
  return list[list.length - 1] || null;
}

/** 기간 표기 — 요일까지. 'YYYY. M월 D일(수) ~ D일(토)' */
function exhRangeLong(x) {
  /* ko-KR 의 weekday:'short' 는 '2027년 1월 5일 화'처럼 붙여 준다.
     우리말 표기는 괄호를 쓰므로 날짜와 요일을 따로 받아 붙인다. */
  const fd = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' });
  const fw = new Intl.DateTimeFormat('ko-KR', { weekday: 'short' });
  const fmt = (v) => {
    const d = exhDate(v);
    return d ? fd.format(d) + '(' + fw.format(d) + ')' : '';
  };
  const a = fmt(x.start), b = fmt(x.end);
  if (!a) return '';
  return (!b || b === a) ? a : a + ' ~ ' + b;
}

/** 행사 상세 패널 HTML */
function exhPanelHtml() {
  if (!exhOnFocus()) return '';
  const all = exhSorted();
  const ev = _exhPick ? all.filter((x) => sIdxStr(x.name) === _exhPick)[0] : null;
  if (!ev) {
    return '<div class="exh-pan exh-pan--empty">'
      + '지도의 점이나 오른쪽 목록을 눌러 행사 상세를 확인하세요</div>';
  }
  const sib = exhCityEvents(ev.city);
  /* 한 점에 여러 행사가 겹친 도시는 위에 작은 탭을 먼저 보여 준다 */
  const tabs = (sib.length > 1)
    ? '<div class="exh-pan__tabs">' + sib.map((x) => {
      const on = sIdxStr(x.name) === sIdxStr(ev.name);
      return '<button type="button" class="exh-pan__tab' + (on ? ' is-on' : '') + '"'
        + ' data-exhpick="' + escapeHtml(sIdxStr(x.name)) + '" aria-pressed="' + on + '">'
        + escapeHtml(sIdxStr(x.name).split(' (')[0]) + '</button>';
    }).join('') + '</div>'
    : '';
  const d = exhDday(ev);
  const col = exhCatColor(ev.category);
  const photo = assetSrc(imgUrl(ev.image) || ev.image);
  const art = photo
    ? '<img class="exh-pan__img" src="' + escapeHtml(photo) + '" alt="" loading="lazy"'
      + ' referrerpolicy="no-referrer" data-orig="' + escapeHtml(sIdxStr(ev.image))
      + '" onerror="exhImgFallback(this)">'
    : '';
  const link = safeUrl(ev.link);
  const title = escapeHtml(sIdxStr(ev.name));
  const head = link
    ? '<a class="exh-pan__n" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">'
      + title + ' <span aria-hidden="true">\u2197</span></a>'
    : '<span class="exh-pan__n">' + title + '</span>';
  const place = [sIdxStr(ev.country), sIdxStr(ev.city)].filter(Boolean).join(' · ');
  const row = (k, v) => v ? '<div class="exh-pan__r"><span>' + escapeHtml(k) + '</span><b>'
    + v + '</b></div>' : '';
  return '<div class="exh-pan">'
    + '<div class="exh-pan__h">'
    + (ev.category ? '<span class="exh-pan__cat" style="--xc:' + col + '">'
      + '<i class="exh-dot exh-dot--' + exhCatCls(ev.category) + '"></i>'
      + escapeHtml(sIdxStr(ev.category)) + '</span>' : '')
    + (d == null ? '' : '<span class="exh-li__d' + (d < 0 ? ' is-past' : (d <= 30 ? ' is-soon' : ''))
      + '">' + exhDlabel(d) + '</span>')
    + '<button type="button" class="exh-pan__x" data-exhclose="1" aria-label="닫기">\u2715</button>'
    + '</div>'
    + tabs
    + '<div class="exh-pan__b">'
    + '<div class="exh-pan__art" style="--xc:' + col + '">' + art
    + '<span class="exh-pan__ini">' + escapeHtml(sIdxStr(ev.name).split(' (')[0]) + '</span></div>'
    + '<div class="exh-pan__i">' + head
    + row('개최 기간', escapeHtml(exhRangeLong(ev)) + ' <i>현지시간 기준</i>')
    + row('장소', escapeHtml(place) + exhFlagImg(ev.country))
    + (ev.category ? '<div class="exh-pan__tags"><span class="exh-pan__tag">#'
      + escapeHtml(sIdxStr(ev.category)) + '</span></div>' : '')
    /* ★ '행사 소개 / 주요 내용'은 데이터에 그런 칸이 생기면 그때 나온다.
       지금 exhibitions.json 에는 소개 문구 필드가 없어 영역을 내지 않는다
       — 없는 문장을 지어내지 않는다. */
    + (sIdxStr(ev.desc) ? '<div class="exh-pan__d"><b>행사 소개</b><p>'
      + escapeHtml(sIdxStr(ev.desc)) + '</p></div>' : '')
    + (sIdxStr(ev.linkNote) ? '<div class="exh-pan__note">'
      + escapeHtml(sIdxStr(ev.linkNote)) + '</div>' : '')
    + '</div></div></div>';
}

/** 패널만 다시 그린다(지도는 건드리지 않는다) */
function exhRenderPanel() {
  const box = document.getElementById('exhPanelRoot');
  if (box) box.innerHTML = exhPanelHtml();
  exhSyncPick();
}

/** 고른 행사를 지도 점·목록 행에 표시 */
function exhSyncPick() {
  const city = _exhPick
    ? sIdxStr((exhSorted().filter((x) => sIdxStr(x.name) === _exhPick)[0] || {}).city) : '';
  document.querySelectorAll('.exh-mk').forEach((m) => {
    m.classList.toggle('is-pick', !!city && m.dataset.city === city);
  });
  document.querySelectorAll('.exh-li').forEach((li) => {
    li.classList.toggle('is-pick', !!_exhPick && li.dataset.exhname === _exhPick);
  });
}

/** 그려 놓은 점들의 자리를 지도 실제 폭에 맞춰 다시 잡는다.
 *  ★ 떼어 놓을 거리는 픽셀이어야 한다 — 점은 어디서나 15px 인데 지도는
 *    전용 화면 649px, 요약 카드 422px, 좁은 화면 299px 로 달라진다.
 *    %로 고정하면 지도가 작아질수록 간격도 같이 줄어 다시 포개진다(실제로 그랬다). */
function exhPlaceMarkers(root) {
  if (!root) return;
  const map = root.querySelector('.exh-map');
  if (!map) return;
  const mks = [].slice.call(root.querySelectorAll('.exh-mk'));
  if (!mks.length) return;
  const w = map.getBoundingClientRect().width;
  if (!w) return;                       /* 아직 화면에 없다(숨은 카드) — 다음 그릴 때 잡힌다 */
  /* 17px 떨어뜨리면 점(15px)의 한가운데가 서로의 바깥에 놓여 둘 다 누를 수 있다.
     다만 지도가 아주 좁을 때 17px 을 고집하면 대륙을 벗어날 만큼 밀리므로 4.5% 에서 멈춘다
     (299px 지도에서 13.5px — 이 정도면 여전히 각자 눌린다). */
  const minPct = Math.min(4.5, Math.max(2.2, 17 / w * 100));
  const at = exhSpread(mks.map((m) => mapPct(m.dataset.lat, m.dataset.lon)), minPct);
  mks.forEach((m, i) => {
    m.style.left = at[i].left.toFixed(2) + '%';
    m.style.top = at[i].top.toFixed(2) + '%';
    /* 말풍선이 펼쳐질 방향도 옮겨진 자리로 다시 판단한다 */
    m.classList.toggle('exh-mk--l', at[i].left > 62);
  });
}

/** 창 크기가 바뀌면 점 간격을 다시 잡는다(한 번만 건다) */
let _exhResizeWired = false, _exhResizeT = null;
function exhWireMapResize() {
  if (_exhResizeWired) return;
  _exhResizeWired = true;
  window.addEventListener('resize', () => {
    clearTimeout(_exhResizeT);
    _exhResizeT = setTimeout(() => {
      exhPlaceMarkers(document.getElementById('exhMapRoot'));
    }, 120);
  });
}

/** 지도 점 클릭 → 그 도시 말풍선만 펼친다. 한 번만 건다(매번 다시 그리므로 위임). */
function exhWireMap(root) {
  if (!root || root.dataset.mapWired) return;
  root.dataset.mapWired = '1';
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-exhcity]');
    const opened = root.querySelectorAll('.exh-mk.is-on');
    [].forEach.call(opened, (m) => {
      if (!btn || m !== btn.parentNode) {
        m.classList.remove('is-on');
        const b = m.querySelector('.exh-mk__b');
        if (b) b.setAttribute('aria-expanded', 'false');
      }
    });
    /* 패널 닫기 · 도시 안 행사 탭 */
    const x = e.target.closest('[data-exhclose]');
    if (x) { _exhPick = null; exhRenderPanel(); return; }
    const t = e.target.closest('[data-exhpick]');
    if (t) { _exhPick = t.getAttribute('data-exhpick'); exhRenderPanel(); return; }
    if (!btn) return;
    const mk = btn.parentNode;
    const on = mk.classList.toggle('is-on');
    btn.setAttribute('aria-expanded', on ? 'true' : 'false');
    /* ★ 기존 말풍선은 그대로 둔다(도시 안 행사 목록을 빨리 훑는 자리다).
       거기에 더해, 전용 화면에서는 지도 아래 패널에 상세를 펼친다.
       기본 선택은 그 도시에서 날짜가 가장 가까운 예정 행사다. */
    if (on && exhOnFocus()) {
      const ev = exhNearest(exhCityEvents(mk.dataset.city));
      if (ev) { _exhPick = sIdxStr(ev.name); exhRenderPanel(); }
    }
  });
  /* 지도 바깥을 누르면 닫는다 */
  document.addEventListener('click', (e) => {
    if (e.target.closest('.exh-map')) return;
    [].forEach.call(document.querySelectorAll('.exh-mk.is-on'), (m) => {
      m.classList.remove('is-on');
      const b = m.querySelector('.exh-mk__b');
      if (b) b.setAttribute('aria-expanded', 'false');
    });
  });
}

/* ── 02 주요 전시회 · 컨퍼런스 목록 ────────────────────────────────────── */
function renderExhList() {
  const el = document.getElementById('exhListRoot');
  if (!el) return;
  const split = document.querySelector('.exh-split');
  /* ★ 데이터가 없을 때 안내문은 한 번만 낸다. 왼쪽·오른쪽이 각자 emptyState 를
     그리면 같은 문장이 나란히 두 번 뜬다(실제로 그렇게 보였다).
     안내문은 왼쪽이 맡고, 오른쪽 칸과 구분선은 접는다. */
  if (!_exh) {
    el.innerHTML = '';
    if (split) split.classList.add('is-empty');
    return;
  }
  if (split) split.classList.remove('is-empty');
  exhWireFilter(el);                /* 칩의 ✕ 를 받는다 */
  const items = exhVisible();
  /* ★ 개수를 자르지 않는다 — 예전에는 slice(0,5) 로 5건만 그려서, 지도 각주가
     '12개 행사'라고 알리는데 목록에서는 5건밖에 닿을 수 없었다.
     전부 그리고 카드 안에서 스크롤로 보게 한다(.exh-list 가 overflow-y:auto).
   ★ 순서: 다가오는 것을 가까운 날짜순으로 먼저, 이미 끝난 것은 최근 순으로 뒤에.
     그냥 날짜순으로 두면 지난 행사가 맨 위를 차지해 '다음에 뭐가 있나'를 못 본다.
     지난 행사에는 D-day 자리에 '종료' 배지가 붙는다. */
  const upcoming = items.filter((x) => { const d = exhDday(x); return d != null && d >= 0; });
  const past = items.filter((x) => { const d = exhDday(x); return d == null || d < 0; }).reverse();
  const rows = upcoming.concat(past);

  /* 지금 걸린 필터를 목록 맨 위에 알린다 — 목록이 짧아진 이유가 보이지 않으면
     데이터가 빠진 것으로 오해한다. ✕ 를 누르면 전체로 돌아온다. */
  const f = exhFilter();
  const chip = f
    ? '<div class="exh-fbar"><span class="exh-chip">'
      + '<i class="exh-dot" style="background:' + exhFilterColor(f) + '"></i>'
      + '<span class="exh-chip__t">' + escapeHtml(exhFilterLabel(f)) + '만 보기</span>'
      + '<button type="button" class="exh-chip__x" data-exhclear="1"'
      + ' aria-label="' + escapeHtml(exhFilterLabel(f)) + ' 필터 해제">&#10005;</button>'
      + '</span><span class="exh-fbar__n">' + rows.length + '건</span></div>'
    : '';

  if (!rows.length) {
    el.innerHTML = chip
      + '<div class="exh-list exh-list--none"><div class="exh-none">'
      + '해당 조건의 행사가 없습니다.'
      + '<button type="button" class="exh-none__b" data-exhclear="1">전체 보기</button>'
      + '</div></div>';
    return;
  }

  exhWireCal(el);
  if (_exhCal) {
    el.innerHTML = chip + exhCalHtml(rows.slice().sort((a, b) => String(a.start).localeCompare(String(b.start))));
    exhWireListPick(el);
    exhSyncPick();
    return;
  }
  el.innerHTML = chip + '<div class="exh-list">' + exhCalBack() + rows.map(exhRowHtml).join('') + '</div>';
  exhWireListPick(el);
  exhSyncPick();
}

/** 목록 한 줄 — 전체 목록과 캘린더의 '그달 행사'가 같이 쓴다 */
function exhRowHtml(x) {
    const d = exhDday(x);
    const link = sIdxStr(x.link);
    const inner = '<span class="exh-li__l">'
      + exhDotHtml(x.country)
      + '<span class="exh-li__dt">' + escapeHtml(exhShort(x)) + '</span></span>'
      + '<span class="exh-li__r">'
      + '<span class="exh-li__n">' + escapeHtml(sIdxStr(x.name).split(' (')[0]) + '</span>'
      + '<span class="exh-li__s">' + escapeHtml(sIdxStr(x.city))
      + (x.category ? ' · ' + escapeHtml(sIdxStr(x.category)) : '') + '</span></span>'
      + (d == null ? '' : '<span class="exh-li__d'
        + (d < 0 ? ' is-past' : (d <= 30 ? ' is-soon' : '')) + '">' + exhDlabel(d) + '</span>');
    /* ★ 전용 화면에서는 행을 눌러 아래 패널을 연다 — 링크로 새 탭을 여는 것은
       패널 안의 제목(↗)이 맡는다. 요약 카드에서는 예전처럼 바로 링크다. */
    const nm = escapeHtml(sIdxStr(x.name));
    if (exhOnFocus()) {
      return '<button type="button" class="exh-li" data-exhname="' + nm + '">'
        + inner + '</button>';
    }
    return link
      ? '<a class="exh-li" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">'
        + inner + '</a>'
      : '<div class="exh-li">' + inner + '</div>';
}

/* ── 연간 행사 캘린더 ─────────────────────────────────────────────────
   목록 자리의 기본 화면. 월 칸마다 그달에 '시작하는' 행사 수만큼 점(나라 색)을 찍고,
   월을 누르면 아래에 그달 행사를 목록 행 그대로 펼친다.
   ★ 점은 exhibitions.json 의 items 를 세어 찍는다 — 행사가 없는 달은 비어 있다. */
let _exhCal = true;     // true: 캘린더 · false: 전체 목록
let _exhYear = null;    // 보고 있는 연도(null 이면 다음 행사가 있는 해)
let _exhMon = null;     // 펼친 월(1~12) · null 이면 접힘

function exhCalBack() {
  return '<button type="button" class="exh-cal__sw exh-cal__sw--back" data-exhview="cal">← 캘린더로 보기</button>';
}

function exhCalHtml(items) {
  const years = Array.from(new Set(items.map((x) => String(x.start).slice(0, 4))
    .filter((y) => /^\d{4}$/.test(y)))).sort();
  const now = exhToday();
  const next = items.filter((x) => { const d = exhDday(x); return d != null && d >= 0; })[0];
  if (!_exhYear || years.indexOf(_exhYear) < 0) {
    _exhYear = next ? String(next.start).slice(0, 4) : (years.indexOf(String(now.getFullYear())) >= 0
      ? String(now.getFullYear()) : years[years.length - 1]);
  }
  const ym = (x) => String(x.start).slice(0, 7);
  const nextYm = next ? ym(next) : '';
  const nowYm = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const cells = [];
  for (let m = 1; m <= 12; m++) {
    const k = _exhYear + '-' + String(m).padStart(2, '0');
    const evs = items.filter((x) => ym(x) === k);
    const cls = (k === nowYm || k === nextYm ? ' is-hl' : '') + (_exhMon === m ? ' is-sel' : '');
    cells.push('<button type="button" class="exh-cal__c' + cls + '" data-exhmon="' + m + '"'
      + ' aria-pressed="' + (_exhMon === m) + '" aria-label="' + m + '월 행사 ' + evs.length + '건">'
      + '<b>' + m + '월</b><span class="exh-cal__ds">'
      + evs.map((x) => { const d = exhDday(x); return '<i class="exh-dot' + (d != null && d < 0 ? ' is-past' : '')
        + '" style="background:' + exhCountryColor(x.country) + '"></i>'; }).join('')
      /* 그달 행사가 열리는 나라 국기 — 같은 나라는 한 번만 */
      + (evs.length ? '<span class="exh-cal__fl">'
        + Array.from(new Set(evs.map((x) => sIdxStr(x.country)))).map(exhFlagImg).join('') + '</span>' : '')
      + '</span></button>');
  }
  let mon = '';
  if (_exhMon) {
    const k = _exhYear + '-' + String(_exhMon).padStart(2, '0');
    const evs = items.filter((x) => ym(x) === k);
    mon = '<div class="exh-cal__mon"><div class="exh-cal__monh">' + _exhYear + '년 ' + _exhMon + '월 행사 · '
      + evs.length + '건</div>'
      + (evs.length ? evs.map(exhRowHtml).join('') : '<div class="exh-cal__none">이 달에는 행사가 없습니다.</div>')
      + '</div>';
  }
  return '<div class="exh-cal">'
    + '<div class="exh-cal__h"><span class="exh-cal__t">'
    + '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"'
    + ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/>'
    + '<path d="M16 3v4M8 3v4M3 10h18"/></svg>연간 행사 캘린더'
    + '<em>월을 누르면 그달 행사</em></span>'
    + '<select class="exh-cal__y" data-exhyear aria-label="연도 선택">'
    + years.map((y) => '<option value="' + y + '"' + (y === _exhYear ? ' selected' : '') + '>' + y + '년</option>').join('')
    + '</select></div>'
    + '<div class="exh-cal__g">' + cells.join('') + '</div>'
    + mon
    + '<button type="button" class="exh-cal__sw" data-exhview="list">전체 행사 목록 보기 →</button>'
    + '</div>';
}

function exhWireCal(root) {
  if (!root || root.dataset.calWired) return;
  root.dataset.calWired = '1';
  root.addEventListener('click', (e) => {
    const v = e.target.closest('[data-exhview]');
    if (v) { _exhCal = v.getAttribute('data-exhview') === 'cal'; renderExhList(); return; }
    const c = e.target.closest('[data-exhmon]');
    if (!c) return;
    const m = +c.getAttribute('data-exhmon');
    _exhMon = (_exhMon === m) ? null : m;
    renderExhList();
    const box = root.querySelector('.exh-cal__mon');
    if (box) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  root.addEventListener('change', (e) => {
    if (!e.target.matches('[data-exhyear]')) return;
    _exhYear = e.target.value; _exhMon = null;
    renderExhList();
  });
}

/** 목록 행 클릭 → 지도 아래 패널. 한 번만 건다(매번 다시 그리므로 위임). */
function exhWireListPick(root) {
  if (!root || root.dataset.pickWired) return;
  root.dataset.pickWired = '1';
  root.addEventListener('click', (e) => {
    const li = e.target.closest('.exh-li[data-exhname]');
    if (!li) return;
    const nm = li.getAttribute('data-exhname');
    _exhPick = (_exhPick === nm) ? null : nm;
    exhRenderPanel();
    const box = document.getElementById('exhPanelRoot');
    if (box && _exhPick) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
}

/* ============================================================
   전용 화면(#exh)에서만 나오는 아래 3블록
   ① 다가오는 주요 행사 (카드 4장) ② 분야별 비중(도넛) ③ 지역별 행사 수(막대)
   ★ 대시보드 요약 카드에는 나오지 않는다 — 요약은 지도+목록으로 충분하고,
     이 블록들은 전용 화면의 빈 아래쪽을 채우는 용도다.
   ★ ②③ 은 exhibitions.json 의 items 를 그때그때 세어 그린다(exhCountBy).
     집계 숫자를 코드에도 파일에도 따로 적지 않는다 — items 만 바꾸면 전부 따라 바뀐다.
   ============================================================ */

/** 분야 색 — 도넛·막대·점이 모두 같은 표를 본다 */
function exhCatColor(key) {
  /* ★ 분야 색은 일부러 차분한 흙빛 계열로 둔다 — 나라 색(지도·지역별 막대)이 파랑·빨강·초록·
     보라 같은 원색이라, 분야까지 같은 색을 쓰면 '미국'과 '가구·인테리어'가 같은 파랑이 되어 헷갈렸다.
     styles.css 의 .exh-dot--* 와 같은 값이다. */
  const M = { furn: '#8B5E3C', sleep: '#1E3A5F', mat: '#6B7F3A',
    tech: '#52525B', health: '#C9A27E', ai: '#A1A1AA', etc: '#D4D4D8' };
  return M[exhCatCls(key)] || 'var(--slate)';
}

/* ★★ 통계는 반드시 items 에서 센다 — 집계 숫자를 어딘가에 따로 적어 두면
   items 를 바꿔도 차트가 옛 숫자를 그대로 보여 준다(예전에 stats 블록을 두었다가
   행사를 12건으로 갈아 끼웠는데 도넛·막대는 '총 56개'를 계속 그렸다).
   아래 한 함수만 쓰고, 총 건수도 items.length 로만 구한다. */
function exhCountBy(items, field) {
  const map = {};
  (items || []).forEach((x) => {
    const k = sIdxStr(x && x[field]) || '기타';
    map[k] = (map[k] || 0) + 1;
  });
  return Object.keys(map).map((k) => ({ key: k, n: map[k] }));
}

/** 분야별 — 범례 색 순서(EXH_CATS)를 따르고, 목록에 없는 값은 '기타'로 뒤에 붙인다 */
function exhByCategory(items) {
  const counted = exhCountBy(items, 'category');
  const order = EXH_CATS.map((c) => c.key);
  const known = order
    .map((k) => counted.filter((c) => c.key === k)[0])
    .filter(Boolean);
  const rest = counted.filter((c) => order.indexOf(c.key) < 0);
  const etc = rest.reduce((a, b) => a + b.n, 0);
  return etc ? known.concat([{ key: '기타', n: etc }]) : known;
}

/** 지역별 — 많은 순. '기타'가 있으면 항상 끝으로 */
function exhByCountry(items) {
  return exhCountBy(items, 'country').sort((a, b) => {
    if (a.key === '기타') return 1;
    if (b.key === '기타') return -1;
    return b.n - a.n || a.key.localeCompare(b.key);
  });
}

/** ① 다가오는 주요 행사 — 사진 자리는 분야 색 배너로 채운다.
 *  ★ 행사장 사진을 갖고 있지 않아 임의 이미지를 끌어다 쓰지 않았다.
 *    나중에 사진이 생기면 items[].image 를 읽어 <img> 로 바꾸면 된다. */
function exhUpcomingHtml(items) {
  const up = items.filter((x) => { const d = exhDday(x); return d != null && d >= 0; }).slice(0, 4);
  if (!up.length) return '<div class="exh-note">예정된 행사가 없습니다.</div>';
  return '<div class="exu">' + up.map((x) => {
    const d = exhDday(x);
    const link = sIdxStr(x.link);
    const name = sIdxStr(x.name).split(' (')[0];
    /* ★ 실제 행사 사진은 exhibitions.json 의 items[].image 에 넣으면 그대로 뜬다.
       (public/exhibitions/ces-2027.jpg 처럼 저장소 안 상대경로나 https 절대주소)
       아직 없으면 지금처럼 분야 색 배너 + 이니셜로 대신한다 — 남의 사진을
       임의로 끌어다 쓰지 않는다. 로드에 실패해도 배너로 되돌아간다. */
    /* 사진은 행사 공식 사이트의 대표 이미지(og:image)다 — 시몬스 소식이 기사
       썸네일을 쓰는 것과 같은 방식이고, scripts/fill_exhibition_images.py 가 채운다.
       ★ 뉴스 썸네일과 같은 사다리를 탄다: https 로 올려 보고 → 실패하면 서버
         프록시로 한 번 우회 → 그래도 안 되면 분야 색 배너로 돌아간다. */
    const photo = assetSrc(imgUrl(x.image) || x.image);
    const inner = '<span class="exu__ph" style="--exu-c:' + exhCatColor(x.category) + '">'
      + (photo
        ? '<img class="exu__img" src="' + escapeHtml(photo) + '" alt="" loading="lazy"'
          + ' referrerpolicy="no-referrer" data-orig="' + escapeHtml(sIdxStr(x.image))
          + '" onerror="exhImgFallback(this)">' : '')
      + '<span class="exu__d">' + exhDlabel(d) + '</span>'
      + '<span class="exu__ini">' + escapeHtml(name.slice(0, 4)) + '</span></span>'
      + '<span class="exu__b">'
      + '<span class="exu__n">' + escapeHtml(name) + '</span>'
      + '<span class="exu__dt">' + escapeHtml(exhShort(x)) + '</span>'
      + '<span class="exu__loc">'
      + escapeHtml([sIdxStr(x.country), sIdxStr(x.city)].filter(Boolean).join(' · ')) + '</span>'
      + (x.category
        ? '<span class="exu__tags"><i class="exh-dot exh-dot--' + exhCatCls(x.category) + '"></i>'
          + escapeHtml(sIdxStr(x.category)) + '</span>' : '')
      + '</span>';
    return link
      ? '<a class="exu__c" href="' + escapeHtml(link) + '" target="_blank" rel="noopener noreferrer">'
        + inner + '</a>'
      : '<div class="exu__c">' + inner + '</div>';
  }).join('') + '</div>';
}

/** 행사 사진 로드 실패 → 한 번만 서버 프록시로 우회, 그래도 실패하면 배너로.
 *  (뉴스 썸네일의 skImgFallback 과 같은 규칙 — 인증서가 깨진 호스트 대비) */
function exhImgFallback(im) {
  if (!im) return;
  if (im.dataset.proxied) { im.remove(); return; }   // 배너가 뒤에 깔려 있다
  const orig = im.dataset.orig || im.getAttribute('src');
  if (!orig) { im.remove(); return; }
  im.dataset.proxied = '1';
  im.src = '/api/img?u=' + encodeURIComponent(orig);
}

/* 도넛 기하 — viewBox 100 기준. 12시에서 시계방향으로 센다(conic-gradient 와
   같은 방향이라 예전 그림과 조각 위치가 그대로다).
   ★ 안쪽 29 는 가운데 글자판(.exd__hole, 124px 상자에 inset:26px → 반지름 36px
     = 29단위)과 정확히 맞춘 값이다. 이보다 작게 잡으면 흰 글자판이 색 띠를
     덮어 도넛이 얇아 보이고, 크게 잡으면 띠와 글자판 사이에 틈이 생긴다.
   ★ 바깥 48 은 튀어나온 조각(+3.5)까지 더해도 상자를 거의 넘지 않는 값이다
     (넘더라도 .exd__svg 가 overflow:visible 이라 잘리지는 않는다). */
const EXD_C = 50, EXD_R = 48, EXD_RI = 29, EXD_POP = 3.5;

function exhPolar(r, deg) {
  const a = (deg - 90) * Math.PI / 180;
  return (EXD_C + r * Math.cos(a)).toFixed(2) + ' ' + (EXD_C + r * Math.sin(a)).toFixed(2);
}
/** 도넛 한 조각(고리꼴)의 path. 바깥 호 → 안쪽으로 → 안쪽 호를 거꾸로 → 닫기 */
function exhArc(a0, a1) {
  const big = (a1 - a0) > 180 ? 1 : 0;
  return 'M' + exhPolar(EXD_R, a0)
    + 'A' + EXD_R + ' ' + EXD_R + ' 0 ' + big + ' 1 ' + exhPolar(EXD_R, a1)
    + 'L' + exhPolar(EXD_RI, a1)
    + 'A' + EXD_RI + ' ' + EXD_RI + ' 0 ' + big + ' 0 ' + exhPolar(EXD_RI, a0) + 'Z';
}

/** ② 분야별 비중 도넛.
 *  ★ conic-gradient 에서 SVG 조각으로 바꿨다 — 그라데이션은 그림 한 장이라
 *    '조각을 눌렀다'를 알 수 없고(각도를 직접 계산해야 한다) 조각만 밀어내
 *    선택을 보여 줄 수도 없다. path 로 나누면 둘 다 공짜로 된다.
 *  ★ 언제나 items 전체로 그린다 — 필터가 걸려도 분포는 그대로 두고 선택만 표시한다. */
function exhDonutHtml(items) {
  const rows = exhByCategory(items).filter((x) => x && x.n > 0);
  const total = (items || []).length;
  if (!total || !rows.length) return '<div class="exh-note">집계가 없습니다.</div>';
  const f = exhFilter();
  const sel = (f && f.kind === 'cat') ? f.key : null;

  /* ★ 그냥 반올림하면 합이 100%가 안 된다(34+27+20+13+7 = 101%).
     최대잉여법: 내림으로 깔고, 남은 %는 소수부가 큰 항목부터 1씩 나눠 준다. */
  const pct = rows.map((r) => r.n / total * 100);
  const floor = pct.map((v) => Math.floor(v));
  let rest = 100 - floor.reduce((a, b) => a + b, 0);
  pct.map((v, i) => ({ i: i, frac: v - floor[i] }))
    .sort((a, b) => b.frac - a.frac)
    .forEach((x) => { if (rest > 0) { floor[x.i] += 1; rest -= 1; } });

  let acc = 0;
  const slices = rows.map((r) => {
    const a0 = acc / total * 360;
    acc += r.n;
    const a1 = acc / total * 360;
    const on = sel === r.key;
    const mid = (a0 + a1) / 2;
    /* 선택한 조각은 제 각도 방향으로 살짝 밀어낸다(튀어나온 것처럼) */
    const dx = on ? (EXD_POP * Math.cos((mid - 90) * Math.PI / 180)).toFixed(2) : 0;
    const dy = on ? (EXD_POP * Math.sin((mid - 90) * Math.PI / 180)).toFixed(2) : 0;
    /* 분야가 하나뿐이면 360도라 호의 시작·끝이 겹쳐 아무것도 안 그려진다 —
       그때는 조각 대신 고리(두꺼운 원) 하나로 그린다. */
    const shape = (a1 - a0 >= 359.99)
      ? '<circle cx="' + EXD_C + '" cy="' + EXD_C + '" r="' + ((EXD_R + EXD_RI) / 2) + '"'
        + ' fill="none" stroke-width="' + (EXD_R - EXD_RI) + '"'
        + ' stroke="' + exhCatColor(r.key) + '"'
      : '<path d="' + exhArc(a0, a1) + '" fill="' + exhCatColor(r.key) + '"';
    return '<g transform="translate(' + dx + ' ' + dy + ')">' + shape
      + ' class="exd__sl' + (on ? ' is-on' : '') + '"'
      + ' data-exhcat="' + escapeHtml(r.key) + '" tabindex="0" role="button"'
      + ' aria-pressed="' + (on ? 'true' : 'false') + '"'
      + ' aria-label="' + escapeHtml(r.key) + ' ' + r.n + '건, 눌러서 이 분야만 보기">'
      + '<title>' + escapeHtml(r.key) + ' ' + r.n + '건</title>'
      + (shape.indexOf('<circle') === 0 ? '</circle>' : '</path>') + '</g>';
  }).join('');

  const legend = rows.map((r, i) => {
    const on = sel === r.key;
    return '<li class="exd__li">'
      + '<button type="button" class="exd__b' + (on ? ' is-on' : '') + '"'
      + ' data-exhcat="' + escapeHtml(r.key) + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
      + '<i class="exh-dot" style="background:' + exhCatColor(r.key) + '"></i>'
      + '<span class="exd__k">' + escapeHtml(r.key) + '</span>'
      + '<b class="exd__v">' + floor[i] + '%</b></button></li>';
  }).join('');

  return '<div class="exd' + (sel ? ' is-filtered' : '') + '">'
    + '<div class="exd__ring">'
    + '<svg class="exd__svg" viewBox="0 0 100 100" role="img"'
    + ' aria-label="분야별 비중 — 조각을 누르면 그 분야만 봅니다">' + slices + '</svg>'
    + '<span class="exd__hole"><b>총 ' + total + '개</b><em>행사</em></span></div>'
    + '<ul class="exd__lg">' + legend + '</ul></div>';
}

/** ③ 지역별 행사 수 — 세로 막대. 값은 items 에서 세고, 높이는 최대값 기준 비율. */
/* ★ 막대 색은 지도·목록·범례와 같은 국가 색표(exhCountryColor)를 쓴다.
   예전에는 '앞에서부터 순서대로' 색을 나눠 주는 별도 팔레트였는데, 그러면
   (a) 바로 위 범례가 '콜롬비아=청록'이라고 알리는데 막대는 주황으로 나오고,
   (b) 건수가 바뀌어 순위가 뒤집히면 같은 나라의 막대 색까지 따라 바뀌었다.
   나라 색은 한 곳에서만 정한다. */

function exhBarsHtml(items) {
  const rows = exhByCountry(items).filter((x) => x && x.n != null);
  if (!rows.length) return '<div class="exh-note">집계가 없습니다.</div>';
  const max = Math.max.apply(null, rows.map((x) => x.n)) || 1;
  /* y축 눈금은 5의 배수로 올려 잡는다 — 18이면 20까지, 눈금 5칸 */
  const step = (max <= 10) ? 2 : (max <= 25 ? 5 : 10);
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = top; v >= 0; v -= step) ticks.push(v);

  const axis = '<div class="exb__ax">'
    + ticks.map((v) => '<span class="exb__tick"><u>' + v + '</u></span>').join('')
    + '</div>';
  const grid = '<div class="exb__grid" aria-hidden="true">'
    + ticks.map(() => '<span></span>').join('') + '</div>';

  /* ★ 막대 높이는 %가 아니라 px 로 준다. 부모가 flex 라 높이가 '확정'이 아니어서
     height:% 가 0 으로 풀렸고, min-height 4px 짜리 실선만 남았다(실제로 그랬다). */
  const PLOT_H = 118;                       // 눈금 영역(152px)에서 값·이름 줄을 뺀 높이
  /* 막대는 button 이다 — 누르면 그 나라만 지도·목록에 남긴다.
     선택한 것은 진하게, 나머지는 흐리게(is-off) 해서 지금 무엇을 고른 건지 보인다. */
  const f = exhFilter();
  const sel = (f && f.kind === 'country') ? f.key : null;
  const bars = rows.map((r) => {
    const isEtc = sIdxStr(r.key) === '기타';
    const color = isEtc ? 'var(--slate)' : exhCountryColor(r.key);
    const h = Math.max(3, r.n / top * PLOT_H);
    const on = sel === r.key;
    const cls = 'exb__c' + (on ? ' is-on' : (sel ? ' is-dim' : ''));
    return '<button type="button" class="' + cls + '"'
      + ' data-exhcountry="' + escapeHtml(r.key) + '" aria-pressed="' + (on ? 'true' : 'false') + '"'
      + ' aria-label="' + escapeHtml(r.key) + ' ' + r.n + '건, 눌러서 이 지역만 보기">'
      + '<b class="exb__v">' + r.n + '</b>'
      + '<span class="exb__bar" style="height:' + h.toFixed(1)
      + 'px;background:' + color + (isEtc ? ';opacity:.55' : '') + '"></span>'
      + '<span class="exb__k">' + escapeHtml(r.key) + '</span></button>';
  }).join('');

  return '<div class="exb' + (sel ? ' is-filtered' : '') + '">'
    + '<div class="exb__unit">단위: 건</div>'
    + '<div class="exb__wrap">' + axis
    + '<div class="exb__plotwrap">' + grid
    + '<div class="exb__plot">' + bars + '</div></div></div></div>';
}

/** 전용 화면 아래 3블록. 대시보드에서는 비워 둔다. */
function renderExhExtra() {
  const el = document.getElementById('exhExtraRoot');
  if (!el) return;
  const content = document.getElementById('content');
  const onFocus = content && content.dataset.view === 'exh';
  if (!onFocus || !_exh) { el.innerHTML = ''; return; }

  exhWireFilter(el);                /* 도넛 조각·막대 클릭을 받는다 */
  /* ★ 차트는 언제나 items 전체를 본다 — 필터는 지도·목록만 줄인다.
     차트까지 줄이면 한 나라만 남아 다른 나라로 옮겨갈 수가 없다. */
  const items = exhSorted();
  /* ★ 부제도 하드코딩하지 않는다 — 등록된 건수를 그대로 쓴다 */
  const sub = '등록 ' + items.length + '건';
  /* ★ 2·3번(분야별 비중·지역별 행사 수) 제목은 노란 형광펜으로 강조한다 */
  const head = (no, title, sub) => '<div class="exs__h">'
    + '<span class="exs__t">' + (no >= 2 ? '<mark class="hl-em">' + escapeHtml(title) + '</mark>'
      : escapeHtml(title)) + '</span>'
    + (sub ? '<span class="exs__s">' + escapeHtml(sub) + '</span>' : '') + '</div>';

  el.innerHTML = '<div class="exs">'
    + '<section class="exs__box exs__box--wide">'
    + head(1, '다가오는 주요 행사', '') + exhUpcomingHtml(items) + '</section>'
    + '<section class="exs__box">'
    + head(2, '주요 행사 분야별 비중', sub)
    + exhDonutHtml(items) + '</section>'
    + '<section class="exs__box">'
    + head(3, '관심 지역별 행사 수', sub)
    + exhBarsHtml(items) + '</section>'
    + '</div>'
    + '<div class="exh-note exs__foot">'
    + (_exh.provisional ? '※ 표시된 일정은 <b>잠정치</b>입니다. 주최측 공식 공지로 확인한 뒤 사용하십시오. ' : '')
    + '분야별·지역별 건수는 위 목록 ' + items.length + '건을 그대로 센 값입니다. '
    + '출처: ' + escapeHtml(sIdxStr(_exh.source) || '각 행사 공식 사이트')
    + (_exh.updatedAt ? ' · 기준 ' + escapeHtml(sIdxStr(_exh.updatedAt)) : '')
    + '</div>';
}


/* ============================================================
   AI에게 물어보기(베타) — 사이드바 버튼 + 오른쪽 질문 패널
   ★ 숫자는 서버(ask_core.py)가 원자재 원가 동향 데이터로 계산한다. AI 는 문장만.
   ★ 그래프는 기존 idxLineChart(선)를 그대로 쓰고, 순위는 같은 꼴의 가로 막대로 그린다.
   ★ 대화는 최근 3개만 이 브라우저(localStorage)에 남긴다. 서버에는 저장하지 않는다. '지우기'로 모두 지운다.
   ★ 핵심 숫자 카드(kpi)·후속 질문(follow)도 서버가 코드로 만든 값 그대로 보여 준다.
   ============================================================ */
/* 첫 화면: 인사 → 항목 고르기 → 그 항목의 예시 질문 */
const ASK_GROUPS = [
  ['원자재', 'PPG·TDI·유가 등 원가', ['PPG 가격이 최근에 얼마나 올랐어?', '이번 달 가장 많이 오른 원자재는?', '이번 달 가장 많이 내린 원자재는?']],
  ['물류·환율', '해상 운임·정시성·환율', ['해상 정시성 가장 낮은 노선은?', '아시아 북미 동안 정시성 추이', '달러 환율 한 달 새 얼마나 변했어?']],
  ['경쟁사', '실적·주가·슬립테크·특허', ['시몬스 영업이익률은 경쟁사 중 몇 위야?', '에이스침대 주가 최근 변화는?', '세라젬 어떤 회사야?', 'CES 혁신상 많이 받은 기업은?', '최근 특허 출원 많은 회사는?']],
  ['일정·뉴스', '전시회·세계 시간·소식', ['다가오는 전시회 알려줘', '지금 뉴욕은 몇 시야?', '최근 시몬스 소식 알려줘']],
];

function askHiHtml() {
  return '<div class="ask-hi"><div class="ask-hi__b"><span class="ask-hi__ico" aria-hidden="true">AI</span><div>'
    + '<b>안녕하세요, 시몬스 비서입니다. 무엇을 도와드릴까요?</b></div></div></div>';
}

/* '항목 보여줘'·'메뉴'·'뭘 물어볼 수 있어?' 같은 말 — 서버에 보내지 않고 바로 항목 카드로 답한다 */
const ASK_MENU_RE = /^(항목|메뉴|목록|카테고리|분야|도움말|도움|help)\s*(좀\s*)?(보여\s*(줘|주세요|줄래)|알려\s*(줘|주세요)|뭐\s*있어)?\s*[?？.!~]*$|(뭘|뭐|무엇을|어떤\s*걸|어떤\s*것을?)\s*(물어|질문|할\s*수|도와)|어떤\s*(항목|질문|메뉴)/i;

function askMenuHtml() {
  return '<div class="ask-a ask-menu"><p>원하시는 항목을 골라 물어보세요.</p>'
    + '<div class="ask-cats" role="group" aria-label="질문 항목">' + ASK_GROUPS.map(([g, d], i) =>
      '<button type="button" class="ask-cat" data-askcat="' + i + '" aria-expanded="false"><b>' + escapeHtml(g)
      + '</b><span>' + escapeHtml(d) + '</span></button>').join('') + '</div>'
    + '<div class="ask-catq" hidden></div>'
    + '<div class="ask-hi__s">대시보드 데이터(원자재·해상 운임·정시성·환율·주가·경쟁사 실적·슬립테크 기업·특허·전시 일정·세계 시간·뉴스)로만 답합니다.</div></div>';
}
const ASK_Q_MAX = 200;
const ASK_KEEP = 3;          // 이 창에 남기는 질문 수
const ASK_STORE = 'askHist'; // 이 브라우저에만 저장(서버에는 저장하지 않는다)
let _askPrev = [];      // 직전 답의 항목 ID — "그럼 TDI는?" 같은 이어 묻기에 쓴다
let _askBusy = false;
let _askHist = [];      // [{q, r}] — 새로고침해도 유지(localStorage)

function askSave() {
  try { localStorage.setItem(ASK_STORE, JSON.stringify({ h: _askHist, prev: _askPrev })); } catch (e) { /* 저장 못 해도 동작 */ }
}

function askPanel() {
  let p = document.getElementById('askPanel');
  if (p) return p;
  p = document.createElement('aside');
  p.id = 'askPanel';
  p.className = 'ask-panel';
  p.setAttribute('role', 'dialog');
  p.setAttribute('aria-label', 'SIMMONS 인사이트 어시스턴트');
  p.innerHTML = '<div class="ask-h"><span class="ask-logo" aria-hidden="true">AI</span>'
    + '<div class="ask-h__t"><b>SIMMONS 인사이트 어시스턴트</b>'
    + '<span class="ask-h__s"><i class="ask-dot" aria-hidden="true"></i>데이터 기준 <span id="askAsOf">업데이트 전</span></span></div>'
    + '<span class="ask-beta">베타</span>'
    + '<button type="button" class="ask-x" data-askclose aria-label="닫기">✕</button></div>'
    + '<div class="ask-log" id="askLog" aria-live="polite">' + askHiHtml() + '</div>'
    + '<form class="ask-f" id="askForm"><textarea id="askQ" rows="2" maxlength="' + ASK_Q_MAX
    + '" placeholder="질문을 입력하세요 · 예: 항목 보여줘 / PPG 가격 최근 변화는?"></textarea>'
    + '<div class="ask-f__b"><span class="ask-n" id="askN">0/' + ASK_Q_MAX + '</span>'
    + '<span class="ask-f__acts"><button type="button" class="ask-mic" id="askMic" title="음성으로 질문 (누르고 말하세요)" aria-label="음성으로 질문" hidden>'
    + '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg></button>'
    + '<button type="button" class="ask-clear" data-askclear title="질문·답을 모두 지우고 새로 시작">지우기</button>'
    + '<button type="submit" class="ask-send">보내기</button></span></div></form>'
    + '<div class="ask-warn">사내 기밀 정보는 입력하지 마세요. 입력한 내용은 외부 AI 서비스로 전송됩니다. · 대화는 이 브라우저에만 저장됩니다 · 단축키 / 또는 Ctrl+K</div>';
  document.body.appendChild(p);
  p.addEventListener('click', (e) => {
    if (e.target.closest('[data-askclose]')) { askToggle(false); return; }
    /* 지우기 — 질문·답, 입력 중인 글, 이어 묻기 기억, 브라우저 저장분을 모두 비운다 */
    if (e.target.closest('[data-askclear]')) {
      if (_askBusy) return;
      p.querySelector('#askLog').innerHTML = askHiHtml();
      _askPrev = []; _askHist = [];
      try { localStorage.removeItem(ASK_STORE); } catch (err) { /* 무시 */ }
      const t = p.querySelector('#askQ');
      t.value = ''; p.querySelector('#askN').textContent = '0/' + ASK_Q_MAX;
      t.focus();
      return;
    }
    const cat = e.target.closest('[data-askcat]');
    if (cat) {   // 항목을 누르면 그 항목의 예시 질문만 펼친다(다시 누르면 접는다)
      const menu = cat.closest('.ask-menu');
      const box = menu.querySelector('.ask-catq');
      const on = cat.getAttribute('aria-expanded') !== 'true';
      menu.querySelectorAll('[data-askcat]').forEach((b) => { b.setAttribute('aria-expanded', 'false'); b.classList.remove('is-on'); });
      box.hidden = !on;
      if (on) {
        const g = ASK_GROUPS[+cat.getAttribute('data-askcat')];
        cat.setAttribute('aria-expanded', 'true'); cat.classList.add('is-on');
        box.innerHTML = '<em>' + escapeHtml(g[0]) + ' 예시 질문</em>' + g[2].map((q) =>
          '<button type="button" class="ask-chip" data-askq="' + escapeHtml(q) + '">' + escapeHtml(q) + '</button>').join('');
      }
      return;
    }
    const cp = e.target.closest('[data-askcopy]');
    if (cp) { askCopy(cp); return; }
    const ci = e.target.closest('[data-askcite]');
    if (ci) {   // 본문 [n] → 아래 출처 줄로 이동·잠깐 강조
      e.preventDefault();
      const row = ci.closest('.ask-a').querySelector('[data-asksrc="' + ci.getAttribute('data-askcite') + '"]');
      if (row) {
        row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        row.classList.remove('is-hl'); void row.offsetWidth; row.classList.add('is-hl');
      }
      return;
    }
    const c = e.target.closest('[data-askq]');
    if (c) { askAsk(c.getAttribute('data-askq')); return; }
    const g = e.target.closest('[data-askgo]');
    if (g) askGo(g.getAttribute('data-askgo'));
  });
  const ta = p.querySelector('#askQ');
  ta.addEventListener('input', () => { p.querySelector('#askN').textContent = ta.value.length + '/' + ASK_Q_MAX; });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); askAsk(ta.value); }
  });
  p.querySelector('#askForm').addEventListener('submit', (e) => { e.preventDefault(); askAsk(ta.value); });
  /* 음성 질문 — 브라우저 내장 음성 인식(Web Speech). 말이 끝나면 글로 채우고 그대로 질문을 보낸다.
     지원하지 않는 브라우저(예: 일부 Firefox)에서는 버튼이 보이지 않는다. */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const mic = p.querySelector('#askMic');
  if (SR && mic) {
    mic.hidden = false;
    let rec = null;
    const stop = () => { if (rec) { try { rec.stop(); } catch (e) { /* 이미 멈춤 */ } } };
    mic.addEventListener('click', () => {
      if (rec) { stop(); return; }
      if (_askBusy) return;
      rec = new SR();
      rec.lang = 'ko-KR'; rec.interimResults = true; rec.continuous = false;
      let text = '';
      const base = ta.value ? ta.value.replace(/\s+$/, '') + ' ' : '';
      rec.onstart = () => { mic.classList.add('is-rec'); ta.placeholder = '듣고 있어요… 말씀하세요'; };
      rec.onresult = (e) => {
        text = Array.from(e.results).map((r) => r[0].transcript).join('');
        ta.value = (base + text).slice(0, ASK_Q_MAX);
        p.querySelector('#askN').textContent = ta.value.length + '/' + ASK_Q_MAX;
      };
      rec.onerror = (e) => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') ta.placeholder = '마이크 사용이 차단됐어요. 주소창 왼쪽 자물쇠에서 허용해 주세요';
        else if (e.error === 'no-speech') ta.placeholder = '말소리가 들리지 않았어요. 다시 눌러 주세요';
      };
      rec.onend = () => {
        rec = null; mic.classList.remove('is-rec');
        if (text.trim()) { ta.placeholder = '질문을 입력하세요 · 예: 항목 보여줘 / PPG 가격 최근 변화는?'; askAsk(ta.value); }
      };
      try { rec.start(); } catch (e) { rec = null; }
    });
  }
  /* 지난 대화 되살리기 */
  try {
    const s = JSON.parse(localStorage.getItem(ASK_STORE) || 'null');
    if (s && Array.isArray(s.h)) {
      _askHist = s.h.slice(-ASK_KEEP);
      _askPrev = Array.isArray(s.prev) ? s.prev : [];
      _askHist.forEach((t) => askTurn(t.q, t.r));
    }
  } catch (e) { _askHist = []; }
  return p;
}

function askToggle(open) {
  const p = askPanel();
  p.classList.toggle('is-open', open);
  document.body.classList.toggle('ask-on', open);
  const b = document.getElementById('askOpen');
  if (b) b.setAttribute('aria-expanded', String(open));
  if (open) askBubbleOff();
  const u = document.getElementById('dashUpdated');
  if (open && u && u.textContent.trim() !== '—') p.querySelector('#askAsOf').textContent = u.textContent.trim();
  /* 넓은 화면에서는 패널 폭만큼 본문이 줄어든다 — 그래프가 새 폭에 맞게 다시 그려지게 알린다 */
  setTimeout(() => window.dispatchEvent(new Event('resize')), 230);
  if (open) setTimeout(() => { const t = p.querySelector('#askQ'); if (t) t.focus(); }, 50);
}

/** '해당 카드 보기' — 원자재 메뉴에서 그 카드를 골라 연다 */
function askGo(view) {
  if (['icis', 'oilp', 'kp', 'fri:kcci', 'fri:sr'].indexOf(view) < 0) {
    setView(view);
    if (window.innerWidth <= 720) askToggle(false);
    return;
  }
  const kc = view === 'fri:kcci', sr = view === 'fri:sr';
  mtTreePick(kc || sr ? 'fri' : view);
  setView('material');
  renderMaterial();
  if (kc) {
    const a = document.querySelector('[data-fri="kcci"]'); if (a) a.click();
    const b = document.querySelector('[data-friway="kcci"]'); if (b) b.click();
  }
  if (sr) {   // 해상 정시성(K+N)
    const a = document.querySelector('[data-fri="sr"]'); if (a) a.click();
    const b = document.querySelector('[data-friway="knsr"]'); if (b) b.click();
  }
  if (window.innerWidth <= 720) askToggle(false);
}

function askBarVal(ch, v) {
  const u = ch.unit || '';
  const signed = u === '%' && !!ch.signed;
  return u === '%' ? ((signed && v >= 0) ? '+' : '') + v.toFixed(1) + '%'
    : v.toLocaleString('ko-KR', { maximumFractionDigits: 1 }) + (u ? ' ' + u : '');
}

function askBars(ch) {
  const max = Math.max.apply(null, ch.rows.map((r) => Math.abs(r.v))) || 1;
  const u = ch.unit || '';
  /* 변화율(signed)만 오름 빨강·내림 파랑. 점유율·매출·건수는 한 색 */
  const signed = u === '%' && !!ch.signed;
  const tone = (v) => (signed ? (v >= 0 ? 'is-up' : 'is-down') : 'is-flat');
  return '<div class="ask-bars"><div class="ask-bars__u">(단위: ' + escapeHtml(u || '—') + ')</div>' + ch.rows.map((r) =>
    '<div class="ask-bar"><span class="ask-bar__k">' + escapeHtml(r.name) + '</span>'
    + '<span class="ask-bar__t"><i class="' + tone(r.v) + '" style="width:'
    + Math.max(2, Math.abs(r.v) / max * 100).toFixed(1) + '%"></i></span>'
    + '<b class="' + tone(r.v) + '">' + askBarVal(ch, r.v) + '</b></div>').join('')
    + '</div>';
}

function askChart(ch) {
  if (!ch) return '';
  if (ch.type === 'bar' && ch.rows && ch.rows.length) return askBars(ch);
  if (ch.type !== 'line' || !ch.series) return '';
  return ch.series.filter((s) => s.values && s.values.length > 1).map((s) => {
    const f = (x) => x.toLocaleString('ko-KR', { maximumFractionDigits: x >= 1000 ? 0 : 2 });
    return '<div class="ask-chart">' + idxLineChart(s.dates, s.values, {
      span: 'all', compact: true, tone: '#2563EB', krw: false, unit: s.unit,
      fmt: (x) => f(x) + ' ' + s.unit, tick: f,
      caption: escapeHtml(s.name) + ' <span>' + escapeHtml(s.dates[0]) + ' ~ ' + escapeHtml(s.dates[s.dates.length - 1])
        + ' · 세로축은 0 부터</span>',
      aria: s.name + ' 추이',
    }) + '</div>';
  }).join('');
}

/** 핵심 숫자 카드 — 서버(코드)가 계산한 값만 보여 준다 */
function askKpi(k) {
  if (!k || !k.value) return '';
  const arrow = k.dir === 'up' ? '▲ ' : k.dir === 'down' ? '▼ ' : '';
  return '<div class="ask-kpi"><span class="ask-kpi__l">' + escapeHtml(k.label) + (k.date ? ' · ' + escapeHtml(k.date) : '') + '</span>'
    + '<b class="ask-kpi__v">' + escapeHtml(k.value) + '</b>'
    + (k.delta ? '<span class="ask-kpi__d is-' + escapeHtml(k.dir || 'flat') + '">' + arrow + escapeHtml(k.delta)
      + ' <em>' + escapeHtml(k.deltaLabel || '') + '</em></span>'
      : (k.deltaLabel ? '<span class="ask-kpi__d"><em>' + escapeHtml(k.deltaLabel) + '</em></span>' : ''))
    + '</div>';
}

function askAnswerHtml(r, q) {
  const srcs = r.sources || [];
  const cites = srcs.map((s, i) => '<sup><a href="#" class="ask-cite" data-askcite="' + (i + 1) + '" title="'
    + escapeHtml(s.card) + '">[' + (i + 1) + ']</a></sup>').join('');
  const ev = (r.events || []).length
    ? '<div class="ask-ev"><b>' + escapeHtml(r.linksTitle || '같은 시기 주요 이슈') + '</b>'
      + (r.linksTitle ? '' : ' (인과관계를 뜻하지 않습니다)') + '<ul>' + r.events.map((e) =>
      '<li>' + (e.date ? escapeHtml(e.date) + ' · ' : '') + (e.url
        ? '<a href="' + escapeHtml(e.url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(e.label) + ' ↗</a>'
        : escapeHtml(e.label)) + (e.source ? ' <span>' + escapeHtml(e.source) + '</span>' : '') + '</li>').join('')
      + '</ul></div>' : '';
  const facts = (r.facts || []).length
    ? '<details class="ask-facts"><summary>계산 근거 보기</summary><ul>'
      + r.facts.map((x) => '<li>' + escapeHtml(x) + '</li>').join('') + '</ul></details>' : '';
  const src = srcs.length ? '<div class="ask-srcs"><b>출처</b>' + srcs.map((s, i) => '<div class="ask-src" data-asksrc="' + (i + 1)
    + '"><span><i>[' + (i + 1) + ']</i> ' + escapeHtml(s.card) + ' · 기준 ' + escapeHtml(s.asOf || '') + '</span>'
    + (s.view ? '<button type="button" class="ask-go" data-askgo="' + escapeHtml(s.view) + '">해당 카드 보기 ›</button>' : '')
    + '</div>').join('') + '</div>' : '';
  const badge = r.by === 'ai'
    ? '<span class="ask-badge is-ok">✓ 숫자 검증 통과</span> 숫자는 코드가 계산, 문장은 AI가 작성'
    : '<span class="ask-badge">계산 결과</span> 숫자·문장 모두 코드가 작성';
  const fu = (r.follow || []).filter((x) => x !== q);
  return '<div class="ask-a">' + askKpi(r.kpi)
    + '<p>' + escapeHtml(r.text || '') + cites + '</p>'
    + askChart(r.chart) + ev + facts + src
    + '<div class="ask-meta"><span class="ask-by">' + badge + (r.note ? ' · ' + escapeHtml(r.note) : '') + '</span>'
    + '<button type="button" class="ask-copy" data-askcopy title="답·계산 근거·출처를 복사">복사</button></div>'
    + (fu.length ? '<div class="ask-fu"><span>이어서 물어보기</span>' + fu.map((x) =>
      '<button type="button" class="ask-chip" data-askq="' + escapeHtml(x) + '">' + escapeHtml(x) + ' →</button>').join('') + '</div>' : '')
    + '</div>';
}

function askInfoHtml(r) {
  return '<div class="ask-a is-info">' + escapeHtml(r.text || '답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.') + '</div>';
}

/** 복사 — 메일·보고서에 바로 붙일 수 있게 글 + 표(탭 구분) */
function askCopy(btn) {
  const t = btn.closest('.ask-turn');
  const r = t && t._askR;
  if (!r) return;
  const L = ['Q. ' + t._askQ, '', r.text || ''];
  if (r.kpi && r.kpi.value) L.push('', [r.kpi.label, r.kpi.value, r.kpi.date, r.kpi.delta ? r.kpi.delta + ' (' + r.kpi.deltaLabel + ')' : ''].filter(Boolean).join('\t'));
  if (r.chart && r.chart.type === 'bar' && r.chart.rows) {
    L.push('', '항목\t값(' + (r.chart.unit || '') + ')');
    r.chart.rows.forEach((x) => L.push(x.name + '\t' + askBarVal(r.chart, x.v)));
  }
  if ((r.facts || []).length) L.push('', '[계산 근거]', ...r.facts);
  if ((r.events || []).length) L.push('', '[' + (r.linksTitle || '같은 시기 주요 이슈') + ']', ...r.events.map((e) => [e.date, e.label, e.url].filter(Boolean).join(' · ')));
  if ((r.sources || []).length) L.push('', '[출처]', ...r.sources.map((s, i) => '[' + (i + 1) + '] ' + s.card + ' · 기준 ' + (s.asOf || '')));
  const txt = L.join('\n');
  const done = () => { btn.textContent = '복사됨 ✓'; setTimeout(() => { btn.textContent = '복사'; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, () => askCopyOld(txt, done));
  else askCopyOld(txt, done);
}
function askCopyOld(txt, done) {
  const ta = document.createElement('textarea');
  ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { /* 복사 불가 브라우저 */ }
  ta.remove();
}

/** 질문 한 개(질문 말풍선 + 답)를 대화창에 붙인다. r 이 없으면 '기다리는 중' */
function askTurn(q, r) {
  const log = askPanel().querySelector('#askLog');
  while (log.querySelectorAll('.ask-turn').length >= ASK_KEEP) log.removeChild(log.querySelector('.ask-turn'));
  const turn = document.createElement('div');
  turn.className = 'ask-turn';
  turn._askQ = q;
  turn.innerHTML = '<div class="ask-q">' + escapeHtml(q) + '</div>' + (r ? askResultHtml(turn, r)
    : '<div class="ask-a is-wait"><ol class="ask-steps"><li class="is-on">데이터 찾는 중</li><li>숫자 계산 중</li><li>문장 작성·검증 중</li></ol></div>');
  log.appendChild(turn);
  return turn;
}
function askResultHtml(turn, r) {
  if (r.ok && r.kind === 'menu') return askMenuHtml();
  if (r.ok && r.kind === 'answer') { turn._askR = r; return askAnswerHtml(r, turn._askQ); }
  return askInfoHtml(r);
}

async function askAsk(raw) {
  const p = askPanel();
  const q = String(raw || '').trim();
  if (!q || _askBusy) return;
  if (ASK_MENU_RE.test(q)) {   // 항목 안내는 화면에서 바로
    const t = askTurn(q, { ok: true, kind: 'menu' });
    const ta0 = p.querySelector('#askQ');
    ta0.value = ''; p.querySelector('#askN').textContent = '0/' + ASK_Q_MAX;
    _askHist = _askHist.concat([{ q, r: { ok: true, kind: 'menu' } }]).slice(-ASK_KEEP); askSave();
    t.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return;
  }
  const turn = askTurn(q, null);
  turn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const ta = p.querySelector('#askQ');
  ta.value = ''; p.querySelector('#askN').textContent = '0/' + ASK_Q_MAX;
  _askBusy = true;
  /* 단계 표시 — 서버는 찾기 → 계산 → 문장·검증 순서로 일한다(시간은 대략) */
  const steps = turn.querySelectorAll('.ask-steps li');
  const stepT = [700, 1600].map((ms, i) => setTimeout(() => {
    steps[i].classList.remove('is-on'); steps[i].classList.add('is-done'); steps[i + 1].classList.add('is-on');
  }, ms));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 30000);
  let r;
  try {
    const res = await fetch(API_BASE + '/api/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl.signal,
      body: JSON.stringify({ q: q.slice(0, ASK_Q_MAX), prev: _askPrev }),
    });
    r = await res.json().catch(() => ({}));
    if (r.ok && r.kind === 'answer') _askPrev = r.ids || [];
  } catch (e) {
    r = { ok: false, text: e && e.name === 'AbortError'
      ? '응답이 늦어지고 있습니다. 잠시 후 다시 시도해 주세요.' : '연결에 실패했습니다. 잠시 후 다시 시도해 주세요.' };
  } finally {
    clearTimeout(timer);
    stepT.forEach(clearTimeout);
    _askBusy = false;
  }
  turn.querySelector('.ask-a').outerHTML = askResultHtml(turn, r);
  if (r.ok) { _askHist = _askHist.concat([{ q, r }]).slice(-ASK_KEEP); askSave(); }
  turn.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

/* 화면 오른쪽 아래 떠 있는 로봇 버튼 + 인사 말풍선(예전 왼쪽 메뉴의 'AI에게 물어보기' 버튼 대체).
   말풍선은 한 번 닫거나 비서를 열면 이 브라우저에서는 다시 띄우지 않는다. */
const ASK_BUBBLE_KEY = 'askBubbleOff';
function askFab() {
  const b = document.createElement('button');
  b.id = 'askOpen';
  b.type = 'button';
  b.className = 'ask-fab';
  b.setAttribute('aria-expanded', 'false');
  b.setAttribute('aria-controls', 'askPanel');
  b.setAttribute('aria-label', 'AI 비서에게 물어보기');
  b.innerHTML = '<svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true">'
    + '<path d="M16 5.5v3.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="4.6" r="1.9" fill="#fff"/>'
    + '<rect x="6.5" y="9" width="19" height="15" rx="5" fill="#fff"/>'
    + '<rect x="3.4" y="13.4" width="2.6" height="6.2" rx="1.3" fill="#fff"/><rect x="26" y="13.4" width="2.6" height="6.2" rx="1.3" fill="#fff"/>'
    + '<circle cx="12.4" cy="15.8" r="2" fill="#15803D"/><circle cx="19.6" cy="15.8" r="2" fill="#15803D"/>'
    + '<path d="M13 20.2h6" stroke="#15803D" stroke-width="1.8" stroke-linecap="round"/></svg>';
  document.body.appendChild(b);
  let off = false;
  try { off = localStorage.getItem(ASK_BUBBLE_KEY) === '1'; } catch (e) { /* 저장 못 해도 동작 */ }
  if (!off) {
    const t = document.createElement('div');
    t.className = 'ask-bubble';
    t.id = 'askBubble';
    t.innerHTML = '<button type="button" class="ask-bubble__go">안녕하세요, 시몬스 비서입니다.<br>버튼을 눌러 AI 비서에게 물어보세요.</button>'
      + '<button type="button" class="ask-bubble__x" aria-label="안내 닫기">✕</button>';
    document.body.appendChild(t);
    t.querySelector('.ask-bubble__go').addEventListener('click', () => askToggle(true));
    t.querySelector('.ask-bubble__x').addEventListener('click', () => askBubbleOff());
  }
  return b;
}
function askBubbleOff() {
  const t = document.getElementById('askBubble');
  if (t) t.remove();
  try { localStorage.setItem(ASK_BUBBLE_KEY, '1'); } catch (e) { /* 무시 */ }
}

(function askWire() {
  const b = document.getElementById('askOpen') || askFab();
  if (!b) return;
  b.title = '단축키: / 또는 Ctrl+K';
  const isOpen = () => { const p = document.getElementById('askPanel'); return !!(p && p.classList.contains('is-open')); };
  b.addEventListener('click', () => askToggle(!isOpen()));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) { askToggle(false); return; }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); askToggle(!isOpen()); return; }
    const t = e.target;
    const typing = t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); askToggle(true); }
  });
})();


/* ============================================================
   대시보드 머리 배너 슬라이드 — 시몬스 공식몰(simmons.co.kr) 메인 배너
   ★ 배너 목록은 scripts/simmons_banners.js 가 매일 공식몰 화면에서 읽어 둔 파일만 쓴다.
   ★ 이미지는 공식몰 CDN 주소 그대로, 누르면 그 배너의 공식몰 페이지가 새 탭으로 열린다.
   ★ 파일이 없거나 비면 예전 머리 배너(제품 사진) 그대로 둔다.
   ============================================================ */
(function heroSlides() {
  const host = document.getElementById('dashHeader');
  if (!host) return;
  fetch('public/data/simmons-banners.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const list = (d && Array.isArray(d.slides) ? d.slides : [])
        .filter((s) => /^https:\/\//.test(s.image) && safeUrl(s.link));
      if (!list.length) return;
      const box = document.createElement('div');
      box.className = 'hero__slides';
      box.innerHTML = list.map((s, i) => '<a class="hero-sl' + (i ? '' : ' is-on') + '" href="' + escapeHtml(safeUrl(s.link))
        + '" target="_blank" rel="noopener noreferrer" title="' + escapeHtml((s.title || '시몬스 공식몰 배너') + ' — 공식몰에서 보기 ↗')
        + '" aria-label="' + escapeHtml((s.title || '시몬스 공식몰 배너') + ' — 공식몰에서 보기')
        + '"' + (i ? ' tabindex="-1" aria-hidden="true"' : '') + '>'
        /* 배경: 같은 사진을 흐리게 크게 깔아 머리 배너 전체를 그 사진 색으로 채운다(사진은 자르지 않는다) */
        + '<span class="hero-sl__bg" style="background-image:url(\'' + escapeHtml(s.image.replace(/'/g, '%27').replace(/ /g, '%20')) + '\')"></span>'
        + '<span class="hero-sl__pic"><img src="' + escapeHtml(s.image) + '" alt="" loading="' + (i ? 'lazy' : 'eager')
        + '" onerror="this.closest(\'.hero-sl\').remove()">'
        + '</span></a>').join('')
        + '<div class="hero-dots" role="tablist" aria-label="배너 선택">' + list.map((s, i) => '<button type="button" class="hero-dot'
          + (i ? '' : ' is-on') + '" data-herodot="' + i + '" aria-label="' + (i + 1) + '번째 배너"></button>').join('') + '</div>';
      host.insertBefore(box, host.firstChild);
      host.insertAdjacentHTML('beforeend', '<button type="button" class="hero-nav hero-nav--prev" data-herostep="-1" aria-label="이전 배너">‹</button>'
        + '<button type="button" class="hero-nav hero-nav--next" data-herostep="1" aria-label="다음 배너">›</button>');
      host.classList.add('hero--slides');
      let cur = 0, timer = null;
      const show = (n) => {
        const els = box.querySelectorAll('.hero-sl');
        if (!els.length) return;
        cur = (n + els.length) % els.length;
        els.forEach((el, i) => {
          el.classList.toggle('is-on', i === cur);
          el.tabIndex = i === cur ? 0 : -1;
          el.setAttribute('aria-hidden', String(i !== cur));
        });
        box.querySelectorAll('.hero-dot').forEach((b, i) => b.classList.toggle('is-on', i === cur));
      };
      /* 자동 넘김 — 2초(사용자 요청). 마우스를 올리거나 '동작 줄이기' 설정이면 멈춘다 */
      const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const play = () => { if (!still && list.length > 1) { clearInterval(timer); timer = setInterval(() => show(cur + 1), 2000); } };
      host.addEventListener('click', (e) => {
        const st = e.target.closest('[data-herostep]');
        const dt = e.target.closest('[data-herodot]');
        if (st) { show(cur + Number(st.getAttribute('data-herostep'))); play(); }
        if (dt) { show(Number(dt.getAttribute('data-herodot'))); play(); }
      });
      host.addEventListener('mouseenter', () => clearInterval(timer));
      host.addEventListener('mouseleave', play);
      play();
    })
    .catch(() => { /* 배너가 없어도 머리 배너는 그대로 */ });
})();


/* ============================================================
   SIMMONS NEW — 시몬스 공식몰 메인 'NEW' 신제품(시몬스 코리아 소식 카드, IG 위)
   ★ scripts/simmons_banners.js 가 매일 공식몰 화면에서 읽어 둔 public/data/simmons-new.json 만 쓴다.
   ★ 2초마다 한 칸씩 옆으로 넘어가고(끝나면 처음으로), 마우스를 올리면 멈춘다. 누르면 상세 페이지(새 탭).
   ★ 다른 카드와 같이 '업데이트'를 눌러야 나온다(applySimmonsNewsUpdate 가 부른다). '초기화'는 지운다.
   ============================================================ */
let _snTimer = null;
function clearSimmonsNew() {
  clearInterval(_snTimer);
  const old = document.querySelector('#body-simmons_news .sn-block');
  if (old) old.remove();
}
function renderSimmonsNew() {
  clearSimmonsNew();
  const body = document.getElementById('body-simmons_news');
  const ig = body && body.querySelector('.ig-block');
  if (!ig) return;
  fetch('public/data/simmons-new.json', { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => {
      const list = (d && Array.isArray(d.items) ? d.items : [])
        .filter((p) => p.name && /^https:\/\//.test(p.image) && safeUrl(p.link));
      if (!list.length) return;
      const card = (p) => '<a class="sn-card" href="' + escapeHtml(safeUrl(p.link)) + '" target="_blank" rel="noopener noreferrer"'
        + ' title="' + escapeHtml(p.name + ' — 공식몰에서 보기') + '">'
        + '<span class="sn-card__img"><img src="' + escapeHtml(p.image) + '" alt="' + escapeHtml(p.name) + '" loading="lazy"></span>'
        + (p.isNew ? '<span class="sn-badge">NEW</span>' : '')
        + '<b class="sn-card__nm">' + escapeHtml(p.name) + '</b>'
        + (p.original ? '<s class="sn-card__org">' + escapeHtml(p.original) + '</s>' : '')
        + '<span class="sn-card__pr">' + (p.discount ? '<em>' + escapeHtml(p.discount) + '</em> ' : '') + escapeHtml(p.price || '') + '</span>'
        + '</a>';
      const box = document.createElement('div');
      box.className = 'sn-block';
      /* 끝에서 처음으로 이어 보이게 앞쪽 3장을 뒤에 한 번 더 붙인다(넘김이 끊기지 않게) */
      box.innerHTML = '<div class="sk-subhead"><span class="sn-sub"><img class="sn-wm" src="public/logos/simmons-wordmark.png" alt="SIMMONS">'
        + '<span class="sn-new">NEW</span><span class="ig-sub__hint"><mark class="hl-em">공식몰 신제품</mark></span></span>'
        + '<span class="comp-caption sk-src">출처: 시몬스 공식몰</span></div>'
        + '<div class="sn-view"><div class="sn-track">' + list.concat(list.slice(0, 3)).map(card).join('') + '</div></div>';
      ig.parentNode.insertBefore(box, ig);
      const track = box.querySelector('.sn-track');
      let i = 0;
      const step = () => {
        const c = track.children[0];
        const w = c.getBoundingClientRect().width + parseFloat(getComputedStyle(track).columnGap || '0');
        if (!w) return;
        i += 1;
        track.style.transition = 'transform .5s ease';
        track.style.transform = 'translateX(' + (-i * w) + 'px)';
        if (i >= list.length) {          // 붙여 둔 복제본까지 왔으면 소리 없이 처음으로
          setTimeout(() => { track.style.transition = 'none'; i = 0; track.style.transform = 'translateX(0)'; }, 520);
        }
      };
      const still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const play = () => { if (!still && list.length > 3) { clearInterval(_snTimer); _snTimer = setInterval(step, 2000); } };
      box.addEventListener('mouseenter', () => clearInterval(_snTimer));
      box.addEventListener('mouseleave', play);
      play();
    })
    .catch(() => { /* 없으면 이 칸만 안 보인다 */ });
}
