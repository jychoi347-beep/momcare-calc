/* MomCare Calc — 맘케어 계산기
   공용 스크립트: 페이지별 계산기 로직
   기준: 2026년 12월 28일, 대한민국 정부 정책 안내 + 2027년 확정 예산 */
(function () {
  'use strict';

  /* ---------------- 공통 유틸 ---------------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }
  function comma(n) { return Math.round(n).toLocaleString('ko-KR'); }
  function krw(n) {
    n = Math.round(n);
    var neg = n < 0; n = Math.abs(n);
    var eok = Math.floor(n / 100000000);
    var man = Math.floor((n % 100000000) / 10000);
    var won = n % 10000;
    var parts = [];
    if (eok) parts.push(comma(eok) + '억');
    if (man) parts.push(comma(man) + '만');
    if (won || !parts.length) parts.push(comma(won));
    return (neg ? '-' : '') + parts.join(' ') + '원';
  }
  function wonU(n) { return comma(n) + '원'; }
  function manwon(n) { return comma(n / 10000) + '만 원'; }

  function parseDate(s) {
    if (!s) return null;
    var p = String(s).split('-');
    if (p.length !== 3) return null;
    var d = new Date(+p[0], +p[1] - 1, +p[2], 12, 0, 0, 0);
    return isNaN(d.getTime()) ? null : d;
  }
  function todayMid() {
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate(), 12, 0, 0, 0);
  }
  function addDays(d, n) { var x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; }
  function diffDays(a, b) { return Math.round((b.getTime() - a.getTime()) / 86400000); }
  function fmtDate(d) { return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function fmtMD(d) { return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; }
  function fmtISO(d) {
    var m = d.getMonth() + 1, dd = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' : '') + m + '-' + (dd < 10 ? '0' : '') + dd;
  }
  function gaText(days) {
    if (days < 0) return '임신 전';
    var w = Math.floor(days / 7), d = days % 7;
    return w + '주 ' + d + '일';
  }
  function setHTML(node, html) { if (node) node.innerHTML = html; }
  function on(id, ev, fn) { var n = document.getElementById(id); if (n) n.addEventListener(ev, fn); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function short(n) {
    if (!n) return '—';
    return manwon(n);
  }

  /* ---------------- GA4 이벤트 ---------------- */
  /* gtag가 없거나 차단된 환경에서도 계산은 그대로 동작해야 하므로 전부 가드한다.
     HEAD의 인라인 스크립트가 gtag를 항상 정의하지만, gtag.js가 막히면 dataLayer에만
     쌓이고 전송되지 않는다. ?ga_debug=1 이면 콘솔에 전송 내용을 찍는다(배포 검증용). */
  var GA_DEBUG = /[?&]ga_debug=1/.test(location.search);
  function track(name, params) {
    try {
      var p = params || {};
      if (GA_DEBUG && window.console) window.console.log('[ga4]', name, p);
      if (typeof gtag === 'function') gtag('event', name, p);
    } catch (e) { /* 측정 실패는 계산에 영향 없음 */ }
  }

  /* 첫 화면의 자동 계산은 '계산 완료'로 세지 않는다(사용자가 조작한 뒤만 집계). */
  var userActed = false;
  ['pointerdown', 'keydown', 'input', 'change'].forEach(function (ev) {
    document.addEventListener(ev, function () { userActed = true; },
      { capture: true, passive: true });
  });

  var calcTimer = null, calcPending = null, lastCalcKey = '', lastCalcAt = 0;
  function trackCalc(pg, params) {
    if (!userActed) return;
    calcPending = { pg: pg, params: params || {} };
    if (calcTimer) clearTimeout(calcTimer);
    calcTimer = setTimeout(flushCalc, 1000);
  }
  function flushCalc() {
    calcTimer = null;
    var p = calcPending;
    calcPending = null;
    if (!p) return;
    var params = p.params;
    params.calculator = p.pg;
    params.page_path = location.pathname;
    /* 같은 값으로 잠시 뒤 다시 계산한 경우(입력 후 계산 버튼 누르기 등)는
       한 번의 계산으로 본다 — 계산 완료율이 부풀려지지 않게. */
    var key = p.pg + '|' + JSON.stringify(params);
    var now = Date.now();
    if (key === lastCalcKey && now - lastCalcAt < 10000) return;
    lastCalcKey = key;
    lastCalcAt = now;
    track('calc_complete', params);
  }
  /* 페이지를 떠나기 직전에 남은 계산 이벤트를 마저 보낸다. */
  window.addEventListener('pagehide', function () {
    if (calcTimer) { clearTimeout(calcTimer); flushCalc(); }
  });

  function selectLabel(sel) {
    if (!sel || sel.selectedIndex < 0 || !sel.value) return '';
    var o = sel.options[sel.selectedIndex];
    return o ? String(o.textContent || '').replace(/\s+/g, ' ').trim() : '';
  }
  /* 지원금 계산기의 지역 선택값(이름 그대로 — 코드가 아니라 보고서에서 읽기 쉽게) */
  function regionParams() {
    var p = {};
    var s = selectLabel(document.getElementById('b-sido'));
    var g = selectLabel(document.getElementById('b-sgg'));
    if (s) p.region_sido = s;
    if (g) p.region_sgg = g;
    return p;
  }

  /* 외부 링크(복지로·정부24·GitHub 등) 클릭 — 어떤 공식 사이트로 나가는지 센다. */
  document.addEventListener('click', function (ev) {
    var el = ev.target;
    while (el && el.nodeName !== 'A') el = el.parentNode;
    if (!el || !el.href) return;
    var url;
    try { url = new URL(el.href, location.href); } catch (e) { return; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
    if (url.hostname === location.hostname) return;
    track('outbound_click', {
      link_url: url.href,
      link_domain: url.hostname,
      link_text: String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100),
      page_path: location.pathname
    });
  }, true);

  /* ---------------- 1. 출산예정일 ---------------- */
  var TIMELINE = [
    { from: 6, to: 8, name: '첫 산전검사 · 임신 확인', desc: '초음파로 태낭·심박동을 확인하고 혈액·소변 검사(혈액형, 풍진, B형간염, 매독 등)를 받습니다.' },
    { from: 11, to: 13, name: '1차 기형아 선별검사 · 목덜미투명대', desc: '11주 0일~13주 6일 사이에 시행합니다. 초음파로 태아 목덜미투명대 두께를 재고 산모 혈액검사를 함께 합니다(통합선별검사 1차).' },
    { from: 15, to: 20, name: '2차 기형아 선별검사(쿼드 검사)', desc: '산모 혈액으로 다운증후군·에드워즈증후군·신경관결손 위험도를 봅니다. 통합선별검사를 받았다면 2차 혈액검사 시기입니다.' },
    { from: 20, to: 24, name: '중기 정밀초음파', desc: '태아의 장기와 구조를 자세히 확인하는 시기입니다. 태반 위치와 양수 양도 함께 봅니다.' },
    { from: 24, to: 28, name: '임신성 당뇨 · 빈혈 검사', desc: '50g 포도당 부하검사로 임신성 당뇨를 선별하고, 빈혈 수치를 확인합니다.' },
    { from: 27, to: 36, name: '백일해(Tdap) 예방접종', desc: '태아에게 항체를 전달하기 위해 임신할 때마다 27~36주에 접종합니다. 독감 백신은 주수와 관계없이 접종할 수 있습니다.' },
    { from: 28, to: 40, name: '태동 집중 관찰 · 정기 진찰', desc: '28주부터는 하루 중 태동을 세어보고, 2주 간격(36주 이후 매주)으로 진찰을 받습니다.' },
    { from: 35, to: 37, name: 'B군 연쇄상구균(GBS) 검사', desc: '분만 중 신생아 감염 예방을 위해 질·항문 검체를 채취합니다. 병원에 따라 36~37주에 시행합니다.' },
    { from: 35, to: 40, name: '출산 준비 · 분만 가방', desc: '산후조리원 예약, 신분증·건강보험증, 아기 물품을 미리 챙겨 두면 좋습니다.' }
  ];

  function initDue() {
    var form = document.getElementById('due-form');
    if (!form) return;
    var out = document.getElementById('due-result');
    var modeEl = document.getElementById('due-mode');
    var dateEl = document.getElementById('due-date');
    var hintEl = document.getElementById('due-hint');

    function updateHint() {
      if (!hintEl) return;
      hintEl.textContent = modeEl.value === 'lmp'
        ? '마지막 생리가 시작한 첫날을 선택하세요. 출산예정일은 이 날부터 280일(40주) 뒤로 계산합니다.'
        : '의사가 알려준 출산예정일을 선택하면 마지막 생리 시작일을 역산해 주수와 검사 일정을 보여 줍니다.';
    }
    modeEl.addEventListener('change', function () {
      updateHint();
      if (dateEl.value) calc();
    });
    dateEl.addEventListener('change', calc);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!dateEl.value) {
        dateEl.setAttribute('aria-invalid', 'true');
        dateEl.focus();
        return;
      }
      calc();
      var box = out.closest('.result') || out;
      out.setAttribute('tabindex', '-1');
      out.focus({ preventScroll: true });
      box.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    dateEl.addEventListener('input', function () { dateEl.removeAttribute('aria-invalid'); });

    var d = todayMid();
    dateEl.max = fmtISO(addDays(d, 400));
    updateHint();

    function calc() {
      var v = dateEl.value;
      if (!v) {
        setHTML(out, '<div class="empty">기준 날짜를 선택하면 임신 주수와 산전 검사 일정이 여기에 표시됩니다.</div>');
        return;
      }
      var lmp, edd, given = parseDate(v);
      if (!given) return;
      if (modeEl.value === 'lmp') { lmp = given; edd = addDays(lmp, 280); }
      else { edd = given; lmp = addDays(edd, -280); }

      var today = todayMid();
      var ga = diffDays(lmp, today);
      var dday = diffDays(today, edd);

      if (ga < -30) {
        setHTML(out, '<div class="empty">선택한 날짜가 오늘보다 많이 뒤에 있습니다. 마지막 생리 시작일 또는 출산예정일을 다시 확인해 주세요.</div>');
        return;
      }
      if (ga > 308) {
        setHTML(out, '<div class="empty">임신 44주(308일)를 넘는 날짜입니다. 기준 날짜와 방식을 다시 확인해 주세요.</div>');
        return;
      }

      var tri, triDesc;
      if (ga < 0) { tri = '임신 전'; triDesc = '아직 임신 기간이 시작되지 않았습니다.'; }
      else if (ga <= 97) { tri = '임신 초기 (1삼분기)'; triDesc = '0~13주 6일 · 유산 위험이 가장 높은 시기이니 무리하지 마세요.'; }
      else if (ga <= 195) { tri = '임신 중기 (2삼분기)'; triDesc = '14~27주 6일 · 입덧이 줄고 배가 눈에 띄게 나오는 시기입니다.'; }
      else { tri = '임신 후기 (3삼분기)'; triDesc = '28주 이후 · 태동과 정기 진찰이 중요해지는 시기입니다.'; }

      var pct = Math.max(0, Math.min(100, ga / 280 * 100));
      var rows = TIMELINE.map(function (t) {
        var s = addDays(lmp, t.from * 7);
        var e = addDays(lmp, t.to * 7 + 6);
        var cls = '', tag = '<span class="tag soon">예정</span>';
        if (today > e) { cls = 'is-past'; tag = '<span class="tag done">지난 일정</span>'; }
        else if (today >= s) { cls = 'is-today'; tag = '<span class="tag now">지금 시기</span>'; }
        else if (diffDays(today, s) <= 14) { tag = '<span class="tag soon">곧 시작</span>'; }
        return '<tr class="' + cls + '"><td><strong>' + t.name + '</strong><br><small style="color:#66787f">' + t.desc + '</small></td>' +
          '<td class="num">' + t.from + '~' + t.to + '주</td>' +
          '<td class="num">' + fmtMD(s) + ' ~ ' + fmtMD(e) + '</td>' +
          '<td class="num">' + tag + '</td></tr>';
      }).join('');

      var leaveStart = addDays(edd, -44);

      setHTML(out,
        '<div class="result-head"><div class="kicker">오늘 기준 임신 주수</div>' +
        '<div class="big-amount">' + (ga >= 0 ? '임신 ' + gaText(ga) : 'D-' + Math.abs(ga)) + '</div>' +
        '<div class="sub-amount">' + (ga >= 0 ? tri + ' · ' + triDesc : '선택한 마지막 생리 시작일이 아직 오지 않았습니다.') + '</div>' +
        '<div class="progress" role="img" aria-label="임신 기간 진행률 ' + Math.round(pct) + '%"><span style="width:' + pct.toFixed(1) + '%"></span></div>' +
        '<div class="sub-amount" style="margin-top:6px">임신 40주 중 ' + Math.round(pct) + '% 경과</div></div>' +
        '<div class="result-body">' +
        '<div class="stat-row">' +
        '<div class="stat"><div class="k">출산예정일</div><div class="v">' + fmtDate(edd) + '</div></div>' +
        '<div class="stat"><div class="k">출산까지</div><div class="v">' + (dday >= 0 ? 'D-' + dday : 'D+' + Math.abs(dday)) + ' <small>일</small></div></div>' +
        '<div class="stat"><div class="k">마지막 생리 시작일</div><div class="v">' + fmtDate(lmp) + '</div></div>' +
        '<div class="stat"><div class="k">출산전후휴가 가장 이른 시작일</div><div class="v">' + fmtMD(leaveStart) + ' <small>참고</small></div></div>' +
        '</div>' +
        '<div class="note" style="margin-top:18px"><strong>알아두세요.</strong> 출산예정일은 마지막 생리 시작일 + 280일로 계산한 값입니다. 초음파로 태아 크기를 재면 예정일이 며칠에서 2주 정도 조정될 수 있으니, 병원에서 받은 예정일을 기준으로 다시 계산해 보세요.</div>' +
        '<h3 style="margin-top:8px">주수별 산전 검사 일정</h3>' +
        '<div class="table-scroll"><table class="data"><thead><tr><th>검사 · 일정</th><th class="num">권장 주수</th><th class="num">예상 날짜</th><th class="num">상태</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="disclaimer" style="margin-top:0">검사 항목과 시기는 산모·태아 상태와 병원 방침에 따라 달라집니다. 실제 검사 일정은 담당 의료진과 상의하세요.</p>' +
        '</div>'
      );
      trackCalc('due', { mode: modeEl.value });
    }
    calc();
  }

  /* ---------------- 2. 지원금 ---------------- */
  var REGION_DATA = (window.MOMCARE_REGIONS || { regions: [] });
  var SIDOS = REGION_DATA.regions || [];

  var REGION_TYPE = {
    metro: { name: '수도권', child: 100000 },
    nonmetro: { name: '수도권 외', child: 105000 },
    decline: { name: '인구감소지역', child: 110000 },
    special: { name: '인구감소지역 중 특별지역', child: 120000 }
  };

  function initBenefits() {
    var form = document.getElementById('benefit-form');
    if (!form) return;
    var out = document.getElementById('benefit-result');
    var sidoSel = document.getElementById('b-sido');
    var sggSel = document.getElementById('b-sgg');
    var eraHint = document.getElementById('era-hint');
    var rankHint = document.getElementById('rank-hint');
    var typeHint = document.getElementById('regiontype-hint');
    var lblG1 = document.querySelector('label[for="g1"]');
    var lblG2 = document.querySelector('label[for="g2"]');
    var lblG3 = document.querySelector('label[for="g3"]');
    var lblG4 = document.querySelector('label[for="g4"]');

    function val(name) {
      var n = form.querySelector('input[name="' + name + '"]:checked');
      return n ? n.value : null;
    }
    function era() { return val('era') || '2027'; }  /* 기본값 2027(2026-12-17): 지금 임신 중인 대부분이 2027년 출생 */

    /* 출생 순위 표기: 다태아는 태아마다 출생 순위를 올려 나열한다. */
    function rankLabel(rank, fetus) {
      var r = parseInt(rank, 10) || 1;
      if (fetus <= 1) return r === 1 ? '첫째' : r === 2 ? '둘째' : '셋째 이상';
      var parts = [], over = 0;
      for (var i = 0; i < fetus; i++) {
        var o = r + i;
        if (o === 1) parts.push('첫째');
        else if (o === 2) parts.push('둘째');
        else over++;
      }
      if (over) parts.push(over === 1 ? '셋째 이상' : '셋째 이상 ' + over + '명');
      return parts.join(' + ');
    }

    /* 시·도 / 시·군·구 선택 */
    if (sidoSel) {
      var ph = document.createElement('option');
      ph.value = ''; ph.textContent = '시·도를 선택하세요';
      sidoSel.appendChild(ph);
      SIDOS.forEach(function (s) {
        var o = document.createElement('option');
        o.value = s.code; o.textContent = s.name;
        sidoSel.appendChild(o);
      });
    }
    function currentSido() {
      for (var i = 0; i < SIDOS.length; i++) if (SIDOS[i].code === sidoSel.value) return SIDOS[i];
      return null;
    }
    function currentDistrict() {
      var s = currentSido();
      if (!s || !sggSel.value) return null;
      for (var i = 0; i < s.districts.length; i++) if (s.districts[i].slug === sggSel.value) return s.districts[i];
      return null;
    }
    function fillSgg() {
      var s = currentSido();
      sggSel.innerHTML = '';
      var o0 = document.createElement('option');
      o0.value = ''; o0.textContent = '시·도 전체 (광역 지원만 보기)';
      sggSel.appendChild(o0);
      if (s) {
        s.districts.forEach(function (d) {
          var o = document.createElement('option');
          o.value = d.slug; o.textContent = d.name;
          sggSel.appendChild(o);
        });
      }
      sggSel.disabled = !s;
    }
    if (sidoSel && sggSel) {
      fillSgg();
      sidoSel.addEventListener('change', function () {
        fillSgg();
        var rs = regionParams();
        track('region_select', {
          level: 'sido',
          region_sido: rs.region_sido || '',
          region_sgg: rs.region_sgg || ''
        });
        calc();
      });
      sggSel.addEventListener('change', function () {
        var rp = regionParams();
        track('region_select', {
          level: 'sgg',
          region_sido: rp.region_sido || '',
          region_sgg: rp.region_sgg || ''
        });
        calc();
      });
    }

    /* 출생 시기(2026 / 2027)에 따라 지역 유형 선택지 교체 */
    function syncEra() {
      var e = era();
      if (e === '2027') {
        lblG1.textContent = '기본지역';
        lblG4.textContent = '우대지역';
        lblG2.style.display = 'none';
        lblG3.style.display = 'none';
        document.getElementById('g2').disabled = true;
        document.getElementById('g3').disabled = true;
        if (val('region') === 'nonmetro' || val('region') === 'decline') document.getElementById('g1').checked = true;
        if (eraHint) eraHint.textContent = '2027년 1월 1일 이후 출생아부터 아이맞이지원금(첫째 1,000만 원)과 아동기본수당(월 20만 원)으로 바뀝니다. 2027년 예산 확정·법 개정 후 7월 시행 예정입니다.';
        if (rankHint) rankHint.textContent = '아이맞이지원금은 첫째 1,000만, 둘째 1,200만, 셋째 이상 1,500만 원입니다.';
        if (typeHint) typeHint.textContent = '아동기본수당은 기본지역 월 20만 원, 우대지역 월 30만 원이고 아이맞이지원금은 우대지역에 500만 원이 더해집니다. 우대지역 최종 명단은 아직 고시 전이며, 지방우대지수 3·4권역(인구감소지역 92곳 포함)이 기준이 될 예정입니다. 서울·경기 대부분은 기본지역이고, 지역 목록은 아래 안내에서 확인하세요.';
        document.getElementById('b-gift').checked = false;
        document.getElementById('b-gift').disabled = true;
      } else {
        lblG1.textContent = '수도권';
        lblG4.textContent = '인구감소 특별지역';
        lblG2.style.display = '';
        lblG3.style.display = '';
        document.getElementById('g2').disabled = false;
        document.getElementById('g3').disabled = false;
        if (eraHint) eraHint.textContent = '2026년 출생아는 첫만남이용권·부모급여·아동수당이 그대로 적용됩니다.';
        if (rankHint) rankHint.textContent = '첫만남이용권은 첫째 200만 원, 둘째부터 300만 원입니다.';
        if (typeHint) typeHint.textContent = '아동수당 월액이 수도권 10만 원, 수도권 외 10만 5,000원, 인구감소지역 11만 원, 특별지역 12만 원으로 달라집니다. 인천 강화·옹진, 경기 가평·연천은 수도권이지만 인구감소지역 기준입니다.';
        document.getElementById('b-gift').disabled = false;
      }
    }

    /* 국가 공통 지원 계산 */
    function nationalCalc() {
      var e = era();
      var rank = val('rank') || '1';
      var fetus = parseInt(val('fetus') || '1', 10);
      var region = val('region') || 'metro';
      var care = val('care') || 'home';
      var fragile = !!(document.getElementById('b-fragile') && document.getElementById('b-fragile').checked);
      var gift = !!(document.getElementById('b-gift') && document.getElementById('b-gift').checked) && e === '2026' && (region === 'decline' || region === 'special');
      var voucher = 1000000 * fetus + (fragile ? 200000 : 0);

      if (e === '2026') {
        /* 다태아(쌍둥이 이상)는 태아마다 출생 순위를 올려 계산하고,
           아이마다 지급되는 부모급여·아동수당도 아이 수만큼 곱한다. */
        var firstMeet = 0;
        for (var k = 0; k < fetus; k++) {
          firstMeet += ((parseInt(rank, 10) + k) === 1) ? 2000000 : 3000000;
        }
        var parentPay = (care === 'home' ? (12 * 1000000 + 12 * 500000) : (12 * 416000)) * fetus;
        var childMonthly = REGION_TYPE[region].child + (gift ? 10000 : 0);
        var child24 = 24 * childMonthly * fetus;
        var sum24 = firstMeet + voucher + parentPay + child24;
        var sumAll = sum24 + 132 * childMonthly * fetus;
        return {
          era: '2026', rank: rank, fetus: fetus, care: care, region: region, gift: gift,
          firstMeet: firstMeet, voucher: voucher, parentPay: parentPay,
          childMonthly: childMonthly, child24: child24, sum24: sum24, sumAll: sumAll,
          month0: ((care === 'home' ? 1000000 : 416000) + childMonthly) * fetus,
          month1: ((care === 'home' ? 500000 : 0) + childMonthly) * fetus,
          monthly: childMonthly
        };
      }

      /* 2027년 1월 1일 이후 출생: 아이맞이지원금 + 아동기본수당 */
      var aid = 0;
      for (var i = 0; i < fetus; i++) {
        var ord = parseInt(rank, 10) + i;
        aid += (ord === 1 ? 10000000 : (ord === 2 ? 12000000 : 15000000));
        if (region === 'special') aid += 5000000;
      }
      var monthly = region === 'special' ? 300000 : 200000;
      var careAdd = care === 'home' ? 300000 : 0;
      var base24 = (24 * monthly + 24 * careAdd) * fetus;
      var sum24 = aid + voucher + base24;
      var sumAll = aid + voucher + (156 * monthly + 24 * careAdd) * fetus;
      return {
        era: '2027', rank: rank, fetus: fetus, care: care, region: region, gift: false,
        aid: aid, voucher: voucher, monthly: monthly, careAdd: careAdd,
        base24: base24, sum24: sum24, sumAll: sumAll,
        month0: (monthly / 2 + careAdd) * fetus,
        month1: (monthly / 2 + careAdd) * fetus
      };
    }

    function regionSums(district, rank) {
      if (!district) {
        var s = currentSido();
        var a = 0, sh = 0;
        if (s) {
          s.metro.forEach(function (m) {
            if (m.inc === false) return;
            a += (m.a[rank] || 0);
            sh += (m.a[rank] || 0); // 광역 항목은 대부분 1회성·바우처
          });
        }
        return { agg: a, short: sh };
      }
      return { agg: district.agg[rank] || 0, short: district.short[rank] || 0 };
    }

    function regionTable(district, rank, n) {
      var s = currentSido();
      var items = [];
      if (district) {
        // 2027년(기본값)에는 표와 합계를 같은 기준(2026년 조례)으로 보여 준다.
        // 표만 2026년 종료 항목을 걸러 내면 표의 합과 총액이 어긋난다.
        items = district.items.slice();
      } else if (s) {
        items = s.metro.map(function (m) {
          return { n: m.n, who: s.short, amt: m.amt, a: m.a, s: m.a, cond: m.cond, apply: m.apply, inc: m.inc !== false };
        });
      }
      if (!items.length) return '';
      var rows = items.map(function (it) {
        var amount = it.a[rank] || 0;
        var badge = it.inc
          ? '<span class="tag soon" style="background:#e6f4f0;color:#0a6c5e">합계 포함</span>'
          : '<span class="tag">조건 충족 시 별도</span>';
        return '<tr>' +
          '<td><strong>' + esc(it.n) + '</strong> <small style="color:#66787f">(' + esc(it.who) + ')</small>' +
          '<br><small style="color:#66787f">' + esc(it.amt) + '</small></td>' +
          '<td class="num">' + (amount ? wonU(amount) : '—') + '<br>' + badge + '</td>' +
          '<td><small>' + esc(it.cond || '조건은 지자체 안내 확인') + '</small></td>' +
          '<td><small>' + esc(it.apply || '주민센터·정부24') + '</small></td>' +
          '</tr>';
      }).join('');
      return '<h3 style="margin-top:22px">' + esc(n) + '</h3>' +
        '<div class="table-scroll"><table class="data region-table"><thead><tr><th>지원 항목</th><th class="num">금액</th><th>조건</th><th>신청처</th></tr></thead><tbody>' + rows + '</tbody></table></div>';
    }

    function calc() {
      var e = era();
      var rank = val('rank') || '1';
      var fetus = parseInt(val('fetus') || '1', 10);
      var care = val('care') || 'home';
      var n = nationalCalc();
      var district = currentDistrict();
      var s = currentSido();
      var rs = regionSums(district, rank);
      var total24 = n.sum24 + rs.short;
      var totalAll = n.sumAll + rs.agg;
      var where = s ? s.name + (district ? ' ' + district.name : ' (광역 지원만)') : '';
      var many = fetus > 1;
      var perChild = many ? '아이 1명당 ' : '';
      var who = rankLabel(rank, fetus);

      var nationalRows;
      if (e === '2026') {
        nationalRows =
          '<tr><td>첫만남이용권<small style="display:block;color:#66787f">카드 포인트(바우처) · 1회 · 출생일부터 2년 사용' + (many ? ' · 아이 1명당 첫째 200만·둘째 이상 300만 원' : '') + '</small></td><td class="num">' + who + '</td><td class="num">' + wonU(n.firstMeet) + '</td></tr>' +
          '<tr><td>임신·출산 진료비<small style="display:block;color:#66787f">국민행복카드 바우처 · 태아당 100만 원 · 분만취약지 ' + (n.voucher > 1000000 * fetus ? '해당 +20만 원' : '미해당') + '</small></td><td class="num">' + (fetus === 1 ? '단태아' : fetus === 2 ? '쌍둥이' : '세쌍둥이 이상') + '</td><td class="num">' + wonU(n.voucher) + '</td></tr>' +
          '<tr><td>부모급여<small style="display:block;color:#66787f">' + perChild + '0~11개월 월 100만 원 + 12~23개월 월 50만 원</small></td><td class="num">24개월</td><td class="num">' + wonU(n.parentPay) + '</td></tr>' +
          '<tr><td>아동수당<small style="display:block;color:#66787f">' + perChild + '월 ' + comma(n.childMonthly) + '원 (' + REGION_TYPE[n.region].name + (n.gift ? ' + 상품권 1만 원' : '') + ') · 2027년 10세 미만까지</small></td><td class="num">24개월</td><td class="num">' + wonU(n.child24) + '</td></tr>' +
          '<tr class="sub"><td colspan="2"><strong>국가 지원 소계(0~23개월)</strong></td><td class="num"><strong>' + wonU(n.sum24) + '</strong></td></tr>' +
          '<tr><td>아동수당 추가<small style="display:block;color:#66787f">24~155개월 · 2030년부터 13세 미만 기준</small></td><td class="num">132개월</td><td class="num">' + wonU(132 * n.childMonthly * fetus) + '</td></tr>' +
          '<tr class="total"><td colspan="2">만 13세까지 국가 지원 합계</td><td class="num">' + wonU(n.sumAll) + '</td></tr>';
      } else {
        nationalRows =
          '<tr><td>아이맞이지원금<small style="display:block;color:#66787f">현금 · 출생 후 1년간 분기 4회 · 사용처 제한 없음' + (many ? ' · 아이 1명당 첫째 1,000만·둘째 1,200만·셋째 이상 1,500만 원' : '') + '</small></td><td class="num">' + who + (n.region === 'special' ? ' + 우대지역 ' + (many ? comma(5000000 * fetus / 10000) + '만(1명당 500만)' : '500만') : '') + '</td><td class="num">' + wonU(n.aid) + '</td></tr>' +
          '<tr><td>임신·출산 진료비<small style="display:block;color:#66787f">국민행복카드 바우처 · 태아당 100만 원 · 분만취약지 ' + (n.voucher > 1000000 * fetus ? '해당 +20만 원' : '미해당') + '</small></td><td class="num">' + (fetus === 1 ? '단태아' : fetus === 2 ? '쌍둥이' : '세쌍둥이 이상') + '</td><td class="num">' + wonU(n.voucher) + '</td></tr>' +
          '<tr><td>아동기본수당<small style="display:block;color:#66787f">' + perChild + '월 ' + comma(n.monthly) + '원(현금 ' + comma(n.monthly / 2) + ' + 지역사랑상품권 ' + comma(n.monthly / 2) + ') · 13세 미만</small></td><td class="num">24개월</td><td class="num">' + wonU(24 * n.monthly * fetus) + '</td></tr>' +
          (n.careAdd ? '<tr><td>가정양육 가산금<small style="display:block;color:#66787f">' + perChild + '0~1세 어린이집 미이용 시 월 30만 원(현금)</small></td><td class="num">24개월</td><td class="num">' + wonU(24 * n.careAdd * fetus) + '</td></tr>' : '') +
          '<tr class="sub"><td colspan="2"><strong>국가 지원 소계(0~23개월)</strong></td><td class="num"><strong>' + wonU(n.sum24) + '</strong></td></tr>' +
          '<tr><td>아동기본수당 계속<small style="display:block;color:#66787f">24~155개월 · 13세 생일이 든 달의 전달까지</small></td><td class="num">132개월</td><td class="num">' + wonU(132 * n.monthly * fetus) + '</td></tr>' +
          '<tr class="total"><td colspan="2">만 13세까지 국가 지원 합계</td><td class="num">' + wonU(n.sumAll) + '</td></tr>';
      }

      var changeNote = '';
      if ((district || s) && REGION_DATA.changes2027) {
        var key = (s && district) ? s.short + ' ' + district.name : '';
        var keyMetro = s ? s.name : '';
        var changeNotes = [];
        REGION_DATA.changes2027.forEach(function (c) {
          if (c.region === key || (keyMetro && c.region === keyMetro)) {
            changeNotes.push('<div class="note warn"><strong>' + esc(c.basis || '2027년 1월 1일 출생아부터 바뀝니다.') + '</strong> ' + esc(c.change) + ' 위 계산의 지자체 금액은 2026년 기준이므로, 2027년 이후 출생아·신청분은 실제 금액·조건이 달라질 수 있습니다.</div>');
          }
        });
        changeNote = changeNotes.join('');
      }

      var manyNote = many ? ' 위 0세·1세 월 수령액은 아이 ' + fetus + '명 몫을 합한 금액입니다.' : '';
      var careNote = e === '2026'
        ? (care === 'home'
          ? '가정양육 기준입니다. 부모급여는 ' + perChild + '0세 월 100만 원, 1세 월 50만 원이 전액 현금으로 들어옵니다.' + manyNote
          : '어린이집 이용 기준입니다. 부모급여가 보육료 바우처로 먼저 쓰이고, 0세는 ' + perChild + '월 41만 6,000원만 현금으로 남습니다(1세는 차액 없음).' + manyNote)
        : (care === 'home'
          ? '가정양육 기준입니다. 아동기본수당 ' + perChild + '월 ' + comma(n.monthly) + '원에 0~1세 가정양육 가산금 30만 원이 더해집니다.' + manyNote
          : '어린이집 이용 기준입니다. 가정양육 가산금은 없고 아동기본수당만 ' + perChild + '지급됩니다. 보육료는 별도 지원됩니다.' + manyNote);

      var twinNote = fetus > 1 ? '<div class="note warn"><strong>다태아(쌍둥이) 기준입니다.</strong> 국가 지원은 태아마다 출생 순위를 올려 계산하고, 아이마다 지급되는 지원도 아이 수만큼 반영했습니다. 다만 지자체 지원금은 조례마다 다태아 산정 방식이 달라 아래 지자체 표와 합계는 ' + (rank === '1' ? '첫째' : rank === '2' ? '둘째' : '셋째 이상') + ' 순위 기준입니다. 쌍둥이 지자체 지원은 해당 지자체 조례를 확인하세요.</div>' : '';

      setHTML(out,
        '<div class="result-head"><div class="kicker">출생 후 2년(0~23개월) 통합 총액' + (where ? ' · ' + esc(where) : '') + '</div>' +
        '<div class="big-amount">' + krw(total24) + '</div>' +
        '<div class="sub-amount">국가 ' + krw(n.sum24) + ' + 지자체 2년 내 ' + krw(rs.short) + '</div>' +
        '<div class="sub-amount" style="margin-top:4px">만 13세까지 국가·지자체 전체(지급 총액 기준) ' + krw(totalAll) + '</div></div>' +
        '<div class="result-body">' +
        '<div class="stat-row">' +
        '<div class="stat"><div class="k">0세 월 수령(현금' + (many ? ' · ' + fetus + '명 합계' : '') + ')</div><div class="v">' + manwon(n.month0) + '</div></div>' +
        '<div class="stat"><div class="k">1세 월 수령(현금' + (many ? ' · ' + fetus + '명 합계' : '') + ')</div><div class="v">' + manwon(n.month1) + '</div></div>' +
        '<div class="stat"><div class="k">바우처 합계</div><div class="v">' + manwon(n.voucher + (e === '2026' ? n.firstMeet : 0)) + '</div></div>' +
        '<div class="stat"><div class="k">지자체 지원</div><div class="v">' + short(rs.agg) + '</div></div>' +
        '</div>' +
        '<h3 style="margin-top:22px">국가 공통 지원</h3>' +
        '<div class="table-scroll"><table class="data"><thead><tr><th>지원 항목</th><th class="num">기준</th><th class="num">금액</th></tr></thead><tbody>' + nationalRows + '</tbody></table></div>' +
        '<div class="note"><strong>지급 방식이 다릅니다.</strong> ' + (e === '2026'
          ? '첫만남이용권과 진료비는 국민행복카드 포인트로 들어가는 <em>바우처</em>, 부모급여·아동수당은 통장으로 들어오는 <em>현금</em>입니다. '
          : '아이맞이지원금과 진료비는 <em>현금·바우처</em>, 아동기본수당은 절반이 현금이고 절반은 <em>지역사랑상품권</em>입니다. ') + careNote + '</div>' +
        twinNote +
        (care === 'daycare' && e === '2026' ? '<div class="note warn"><strong>보육료 바우처는 별도입니다.</strong> 어린이집을 다니면 0세반 월 58만 4,000원, 1세반 월 51만 5,000원의 보육료가 함께 지원됩니다. 위 합계에는 넣지 않았습니다.</div>' : '') +
        (regionTable(district, rank, district ? where + ' 지원 내역' : (s ? s.name + ' 광역 지원 내역' : '')) || '<div class="note warn"><strong>거주 지역을 선택하면 지자체 지원이 표시됩니다.</strong> 시·도와 시·군·구를 고르면 출산축하금·산후조리비·임산부 교통비와 신청처가 함께 나옵니다.</div>') +
        changeNote +
        (e === '2027' ? '<div class="note warn"><strong>2027년 출생아에 대한 지자체 금액은 아직 확정되지 않은 곳이 많습니다.</strong> 위 지자체 금액과 조건은 2026년 조례 기준입니다. 특히 경기도 산후조리비(50만 원)는 2027년 1월 1일 출생아부터 지원이 종료되어(2026년 12월 31일 출생아까지), 경기도 시·군 금액에 포함된 50만 원은 2027년에는 받을 수 없습니다. 조례를 개정한 지자체는 2027년 1월 1일 출생아부터 새 금액이 적용됩니다. 신청 전 주민센터에서 확인하세요.</div>' : '') +
        '<div class="note warn"><strong>지자체 금액은 2026년 조례 기준입니다.</strong> 2026년 9~12월에 확인한 조례·지자체 안내를 정리한 것으로, 조례 개정·예산 소진·거주기간 요건에 따라 달라질 수 있습니다. 신청 전 거주지 행정복지센터나 정부24 ‘행복출산’, 보조금24에서 확인하세요.</div>' +
        '<p class="disclaimer" style="margin-top:0">아동수당·아동기본수당 장기 합계는 현행 법령(2030년부터 13세 미만)과 2027년 예산안 기준 예상치입니다. 제도는 매년 바뀔 수 있습니다.</p>' +
        '</div>'
      );
      var gp = regionParams();
      gp.era = e;
      gp.rank = rank;
      gp.region_type = val('region') || 'metro';
      trackCalc('benefits', gp);
    }

    form.addEventListener('change', function (ev) {
      if (ev.target && ev.target.name === 'era') syncEra();
      calc();
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); calc(); });
    var dueNoteText = '';
    try {
      var savedDue = localStorage.getItem('momcare.due');
      if (savedDue && /^\d{4}-\d{2}-\d{2}$/.test(savedDue)) {
        var is27 = savedDue >= '2027-01-01';
        var el = document.getElementById(is27 ? 'e27' : 'e26');
        if (el) el.checked = true;
        dueNoteText = '출산예정일 ' + savedDue + ' 기준으로 ' + (is27 ? '2027년 제도(아이맞이지원금·아동기본수당)' : '2026년 제도(첫만남이용권·부모급여·아동수당)') + '를 골랐습니다.';
      }
    } catch (err) { /* 저장소를 쓸 수 없는 환경 무시 */ }
    syncEra();
    if (dueNoteText && eraHint) eraHint.textContent = dueNoteText + ' ' + eraHint.textContent;
    calc();
  }

  /* ---------------- 3. 육아휴직 ---------------- */
  function initLeave() {
    var form = document.getElementById('leave-form');
    if (!form) return;
    var out = document.getElementById('leave-result');

    var CAP = { 1: 2500000, 2: 2500000, 3: 2500000, 4: 2000000, 5: 2000000, 6: 2000000, 7: 1600000 };
    var CAP66 = [2500000, 2500000, 3000000, 3500000, 4000000, 4500000];
    var FLOOR = 700000;

    function calc() {
      var wageMan = num(document.getElementById('l-wage').value);
      var wage = Math.round(wageMan * 10000);
      var months = Math.max(1, Math.min(18, Math.round(num(document.getElementById('l-months').value) || 12)));
      var scheme = (form.querySelector('input[name="scheme"]:checked') || {}).value || 'general';
      var single = (form.querySelector('input[name="single"]:checked') || {}).value === 'yes';

      if (!wage) {
        setHTML(out, '<div class="empty">월 통상임금을 입력하면 월별 육아휴직급여가 계산됩니다.</div>');
        return;
      }

      function amount(m) {
        var cap, rate;
        if (scheme === 'six' && m <= 6) { cap = CAP66[m - 1]; rate = 1; }
        else if (single && m <= 3) { cap = 3000000; rate = 1; }
        else if (m <= 3) { cap = CAP[1]; rate = 1; }
        else if (m <= 6) { cap = CAP[4]; rate = 1; }
        else { cap = CAP[7]; rate = 0.8; }
        var base = wage * rate;
        var amt = Math.min(base, cap);
        if (amt < FLOOR) amt = Math.min(FLOOR, cap);
        return { amt: Math.round(amt), cap: cap, rate: rate };
      }

      var rows = '', total = 0, generalTotal = 0;
      for (var m = 1; m <= months; m++) {
        var a = amount(m);
        total += a.amt;
        var gCap = m <= 3 ? CAP[1] : m <= 6 ? CAP[4] : CAP[7];
        var gRate = m <= 6 ? 1 : 0.8;
        var gAmt = Math.min(wage * gRate, gCap);
        if (gAmt < FLOOR) gAmt = Math.min(FLOOR, gCap);
        generalTotal += Math.round(gAmt);
        rows += '<tr><td class="num">' + m + '개월</td>' +
          '<td class="num">' + (a.rate === 1 ? '100%' : '80%') + '</td>' +
          '<td class="num">' + wonU(a.cap) + '</td>' +
          '<td class="num"><strong>' + wonU(a.amt) + '</strong></td></tr>';
      }

      var diff = scheme === 'six' ? total - generalTotal : 0;
      var capped = wage > 2500000;

      setHTML(out,
        '<div class="result-head"><div class="kicker">' + months + '개월 육아휴직급여 합계 (세전)</div>' +
        '<div class="big-amount">' + krw(total) + '</div>' +
        '<div class="sub-amount">월 평균 ' + manwon(total / months) + ' · 2025년 1월부터 사후지급금 없이 전액 지급</div></div>' +
        '<div class="result-body">' +
        '<div class="stat-row">' +
        '<div class="stat"><div class="k">첫 달</div><div class="v">' + manwon(amount(1).amt) + '</div></div>' +
        '<div class="stat"><div class="k">6개월째</div><div class="v">' + manwon(amount(6).amt) + '</div></div>' +
        '<div class="stat"><div class="k">12개월째</div><div class="v">' + manwon(amount(12).amt) + '</div></div>' +
        (scheme === 'six' ? '<div class="stat"><div class="k">일반 대비 추가</div><div class="v">+' + manwon(diff) + '</div></div>' : '') +
        '</div>' +
        '<div class="table-scroll" style="margin-top:18px"><table class="data"><thead><tr><th class="num">휴직 차월</th><th class="num">지급률</th><th class="num">월 상한</th><th class="num">받는 금액</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<div class="note"><strong>계산 방식.</strong> 통상임금의 100%(1~6개월) 또는 80%(7개월 이후)를 계산한 뒤, 월 상한(250만·200만·160만 원)과 하한(70만 원) 안에서 조정했습니다. ' + (capped ? '입력한 통상임금이 상한보다 높아 상한액으로 계산되었습니다.' : '입력한 통상임금이 상한보다 낮아 통상임금 기준으로 계산되었습니다.') + ' 2027년에도 이 상한이 유지될 전망입니다(고용노동부 2027년 예산에 상한 인상 내용 없음).</div>' +
        (scheme === 'six' ? '<div class="note warn"><strong>6+6 부모함께육아휴직제 요건.</strong> 같은 자녀에 대해 부모가 <strong>모두</strong> 육아휴직을 사용하고, 두 번째 휴직자의 휴직 개시 시점에 자녀가 생후 18개월 이내여야 합니다. 부모가 공통으로 사용한 기간만큼만 상향 상한이 적용되며, 위 표는 한 사람이 6개월을 연속 사용했을 때의 금액입니다.</div>' : '') +
        '<div class="note warn"><strong>1년 6개월까지 쓸 수 있습니다.</strong> 같은 자녀에 대해 부모가 각각 3개월 이상 육아휴직을 사용하면 부모 모두 6개월씩 추가로 휴직할 수 있습니다(2025년 2월 23일 시행). 2026년 8월 20일부터는 휴원·휴교·자녀 질병 등으로 연 1회 1~2주의 <strong>단기 육아휴직</strong>도 쓸 수 있습니다.</div>' +
        '<div class="note warn"><strong>2027년 새 제도.</strong> 2027년 예산에 고용보험에 가입되지 않은 1인 자영업자·특수고용직·프리랜서를 위한 <strong>육아수당</strong>(월 50만 원 × 3개월, 총 150만 원)이 신설됐습니다. 세부 요건은 아직 확정되지 않았습니다.</div>' +
        '<p class="disclaimer" style="margin-top:0">실제 지급액은 통상임금 산정 방식, 입사일, 피보험 단위기간(180일 이상) 등에 따라 달라집니다. 정확한 금액은 고용24 또는 관할 고용센터에서 확인하세요.</p>' +
        '</div>'
      );
      trackCalc('leave', { scheme: scheme, months: months });
    }

    ['l-wage', 'l-months'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n) n.addEventListener('input', calc);
    });
    form.addEventListener('change', calc);
    form.addEventListener('submit', function (e) { e.preventDefault(); calc(); });
    calc();
  }

  /* ---------------- 4. 취득세 ---------------- */
  function initTax() {
    var form = document.getElementById('tax-form');
    if (!form) return;
    var out = document.getElementById('tax-result');

    function rateOf(price) {
      if (price <= 600000000) return 0.01;
      if (price <= 900000000) return (price / 100000000 * 2 / 3 - 3) / 100;
      return 0.03;
    }

    function calc() {
      var eok = num(document.getElementById('t-price').value);
      if (!eok) {
        setHTML(out, '<div class="empty">주택 취득가액을 입력하면 취득세와 감면액이 계산됩니다.</div>');
        return;
      }
      var price = Math.round(eok * 100000000);
      var acq = parseDate(document.getElementById('t-date').value) || todayMid();
      var birthEl = document.getElementById('t-birth');
      var birth = birthEl ? parseDate(birthEl.value) : null;
      var oneHouse = (form.querySelector('input[name="onehouse"]:checked') || {}).value || 'yes';

      var rate = rateOf(price);
      var main = Math.floor(price * rate);
      var edu = Math.floor(price * rate * 0.1);
      var rural = rate >= 0.02 ? Math.floor(price * 0.002) : 0;

      var birthInWindow = false, birthDateOk = false, periodOk = false;
      if (birth) {
        birthDateOk = birth >= new Date(2024, 0, 1, 12) && birth <= new Date(2028, 11, 31, 12);
        var d = diffDays(birth, acq);
        periodOk = d >= -365 && d <= 1826;
        birthInWindow = true;
      }

      var priceOk = price <= 1200000000;
      var oneOk = oneHouse === 'yes';
      var eligible = priceOk && oneOk && (birth ? (birthDateOk && periodOk) : true);
      var relief = eligible ? Math.min(main, 5000000) : 0;
      var payMain = main - relief;
      var totalPay = payMain + edu + rural;

      function mark(ok, unknown) {
        if (unknown) return '<span class="tag">확인 필요</span>';
        return ok ? '<span class="tag soon" style="background:#e6f4f0;color:#0a6c5e">충족</span>' : '<span class="tag now">미충족</span>';
      }

      setHTML(out,
        '<div class="result-head"><div class="kicker">취득세 감면 적용 후 실제 납부액</div>' +
        '<div class="big-amount">' + krw(totalPay) + '</div>' +
        '<div class="sub-amount">감면 ' + krw(relief) + ' · 취득세 본세 ' + krw(payMain) + ' + 지방교육세 ' + krw(edu) + (rural ? ' + 농어촌특별세 ' + krw(rural) : '') + '</div></div>' +
        '<div class="result-body">' +
        '<div class="stat-row">' +
        '<div class="stat"><div class="k">적용 세율</div><div class="v">' + (rate * 100).toFixed(2) + '%</div></div>' +
        '<div class="stat"><div class="k">감면 전 취득세</div><div class="v">' + manwon(main) + '</div></div>' +
        '<div class="stat"><div class="k">감면액(최대 500만)</div><div class="v">' + manwon(relief) + '</div></div>' +
        '</div>' +
        '<h3 style="margin-top:22px">감면 요건 확인</h3>' +
        '<div class="table-scroll"><table class="data"><thead><tr><th>요건</th><th>내 조건</th><th class="num">판정</th></tr></thead><tbody>' +
        '<tr><td>취득 당시 가액 12억 원 이하</td><td>' + krw(price) + '</td><td class="num">' + mark(priceOk) + '</td></tr>' +
        '<tr><td>1가구 1주택(취득 후 3개월 내 충족 포함)</td><td>' + (oneOk ? '해당' : '해당하지 않음') + '</td><td class="num">' + mark(oneOk) + '</td></tr>' +
        '<tr><td>2024.1.1~2028.12.31 출산</td><td>' + (birth ? fmtDate(birth) : '출산일 미입력') + '</td><td class="num">' + mark(birthDateOk, !birth) + '</td></tr>' +
        '<tr><td>출산일 전 1년 ~ 출산일 후 5년 내 취득</td><td>취득일 ' + fmtDate(acq) + (birth ? ' · 출산일과 ' + Math.abs(diffDays(birth, acq)) + '일 차이' : '') + '</td><td class="num">' + mark(periodOk, !birth) + '</td></tr>' +
        '</tbody></table></div>' +
        '<div class="note"><strong>감면 방식.</strong> 산출세액이 500만 원 이하면 취득세를 전액 면제하고, 500만 원을 넘으면 500만 원만 깎아 줍니다. 감면은 <strong>취득세 본세에만</strong> 적용되고 지방교육세(취득세율의 10%)와 농어촌특별세(세율 2% 이상일 때 0.2%)는 그대로 냅니다.</div>' +
        '<div class="note warn"><strong>추징 주의.</strong> 감면받은 주택을 취득일부터 <strong>3년 이내에 매각·증여하거나 임대 등 다른 용도로 사용</strong>하면 감면받은 세액을 다시 내야 합니다(2026년 납세의무 성립분부터, 배우자 지분 매각·증여는 예외). 2026년 1월 1일 이후 취득분부터는 ‘3개월 내 전입’ 의무가 폐지됐고, 전세 낀 집을 사서 임대인 지위를 승계한 경우 남은 임대차기간이 1년 이내면 3년을 그 만료일부터 셉니다.</div>' +
        '<p class="disclaimer" style="margin-top:0">지방세특례제한법 제36조의5(2025.12.31 개정, 2026.1.1 시행)와 지방세법 제11조 세율을 적용한 참고 계산입니다. 감면 기한은 2028년 12월 31일 출산까지이며, 생애최초 감면 등 다른 감면과 중복 적용 여부는 관할 시·군·구 세무부서에서 확인해야 합니다.</p>' +
        '</div>'
      );
      trackCalc('tax', { onehouse: oneHouse });
    }

    ['t-price', 't-date', 't-birth'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n) n.addEventListener('input', calc);
      if (n) n.addEventListener('change', calc);
    });
    form.addEventListener('change', calc);
    form.addEventListener('submit', function (e) { e.preventDefault(); calc(); });
    var d = todayMid();
    var td = document.getElementById('t-date');
    if (td && !td.value) td.value = fmtISO(d);
    calc();
  }

  /* ---------------- 5. 예산 ---------------- */
  var BUDGET_KEY = 'momcare.budget.v1';
  var ITEMS = [
    { g: '산후조리', n: '산후조리원 2주', d: '지역·등급에 따라 200만~500만 원', v: 300 },
    { g: '산후조리', n: '산후조리 도우미(본인부담)', d: '정부지원 외 추가 이용분', v: 40 },
    { g: '출산·의료', n: '분만비 자기부담금', d: '자연분만·제왕절개, 병원에 따라 차이', v: 50 },
    { g: '출산·의료', n: '임신 중 검사·영양제', d: '비급여 검사, 철분제·엽산 등', v: 30 },
    { g: '외출·이동', n: '유모차', d: '절충형 50만~150만 원', v: 80 },
    { g: '외출·이동', n: '카시트', d: '신생아용 회전형 30만~70만 원', v: 45 },
    { g: '외출·이동', n: '아기띠', d: '신생아 인서트 포함', v: 15 },
    { g: '수면', n: '아기 침대·범퍼침대', d: '원목 침대 또는 범퍼침대', v: 40 },
    { g: '수유·이유식', n: '젖병 소독기', d: 'UV 또는 스팀', v: 15 },
    { g: '수유·이유식', n: '분유포트', d: '온도 조절형', v: 5 },
    { g: '수유·이유식', n: '유축기', d: '수동·전동', v: 20 },
    { g: '수유·이유식', n: '젖병·수유용품 세트', d: '젖병 4~6개, 빨대컵 등', v: 8 },
    { g: '수유·이유식', n: '이유식 준비용품', d: '이유식 마스터기, 식기', v: 15 },
    { g: '위생·건강', n: '기저귀·물티슈 3개월분', d: '월 10만~15만 원 수준', v: 35 },
    { g: '위생·건강', n: '아기욕조·목욕용품', d: '욕조, 수건, 세정제', v: 5 },
    { g: '위생·건강', n: '체온계', d: '비접촉식 또는 귀 체온계', v: 5 },
    { g: '의류·기타', n: '배냇저고리·속싸개 세트', d: '신생아 기본 의류', v: 12 },
    { g: '의류·기타', n: '아기옷 3~6개월분', d: '계절·성장 속도에 따라', v: 25 },
    { g: '의류·기타', n: '출산 준비 기타', d: '출산 축하·잡화 등', v: 10 }
  ];

  function initBudget() {
    var list = document.getElementById('budget-list');
    if (!list) return;
    var out = document.getElementById('budget-result');
    var saved = {};
    try { saved = JSON.parse(localStorage.getItem(BUDGET_KEY) || '{}') || {}; } catch (e) { saved = {}; }

    var groups = [];
    ITEMS.forEach(function (it) {
      if (groups.indexOf(it.g) < 0) groups.push(it.g);
    });

    var html = '';
    groups.forEach(function (g) {
      html += '<div class="budget-group-title">' + g + '</div>';
      ITEMS.forEach(function (it, i) {
        if (it.g !== g) return;
        var on = saved['on' + i] !== undefined ? saved['on' + i] : true;
        var v = saved['v' + i] !== undefined ? saved['v' + i] : it.v;
        html += '<div class="budget-item">' +
          '<input type="checkbox" id="bchk' + i + '" data-idx="' + i + '"' + (on ? ' checked' : '') + ' aria-label="' + it.n + ' 포함">' +
          '<label class="nm" for="bchk' + i + '">' + it.n + '<small>' + it.d + '</small></label>' +
          '<div class="money-input unit-man"><input type="number" inputmode="numeric" min="0" step="1" id="bamt' + i + '" data-idx="' + i + '" value="' + v + '" aria-label="' + it.n + ' 금액(만 원)"></div>' +
          '</div>';
      });
    });
    list.innerHTML = html;

    var targetEl = document.getElementById('b-target');
    if (targetEl && saved.target) targetEl.value = saved.target;

    function calc() {
      var total = 0, cat = {};
      ITEMS.forEach(function (it, i) {
        var chk = document.getElementById('bchk' + i);
        var amt = document.getElementById('bamt' + i);
        var v = chk && chk.checked ? num(amt.value) * 10000 : 0;
        total += v;
        cat[it.g] = (cat[it.g] || 0) + v;
      });
      var target = targetEl ? num(targetEl.value) * 10000 : 0;
      var left = target - total;
      var maxCat = Math.max.apply(null, groups.map(function (g) { return cat[g] || 0; }).concat([1]));

      var bars = groups.map(function (g) {
        var v = cat[g] || 0;
        return '<div class="barrow"><span class="lb">' + g + '</span><span class="tr"><span style="width:' + (v / maxCat * 100).toFixed(1) + '%"></span></span><span class="vl">' + manwon(v) + '</span></div>';
      }).join('');

      setHTML(out,
        '<div class="result-head"><div class="kicker">출산준비물 · 산후조리 예산 합계</div>' +
        '<div class="big-amount">' + krw(total) + '</div>' +
        '<div class="sub-amount">' + (target ? (left >= 0 ? '목표 예산보다 ' + krw(left) + ' 여유' : '목표 예산보다 ' + krw(-left) + ' 초과') : '목표 예산을 입력하면 남는 금액을 계산합니다.') + '</div></div>' +
        '<div class="result-body">' +
        '<div class="stat-row">' +
        '<div class="stat"><div class="k">목표 예산</div><div class="v">' + (target ? manwon(target) : '—') + '</div></div>' +
        '<div class="stat"><div class="k">합계</div><div class="v">' + manwon(total) + '</div></div>' +
        '<div class="stat"><div class="k">' + (left >= 0 ? '남는 금액' : '초과 금액') + '</div><div class="v">' + (target ? manwon(Math.abs(left)) : '—') + '</div></div>' +
        '</div>' +
        '<h3 style="margin-top:22px">항목별 비중</h3>' + bars +
        '<div class="note" style="margin-top:16px"><strong>절약 포인트.</strong> 유모차·카시트·아기 침대처럼 오래 쓰는 물건은 중고 거래와 대여 서비스를, 기저귀·물티슈처럼 바로 소모되는 물건은 정기배송 할인을 활용하면 같은 예산으로 여유가 생깁니다. 산후조리원은 출산 3~4개월 전에 예약해야 원하는 기간을 잡기 쉽습니다.</div>' +
        '<p class="disclaimer" style="margin-top:0">금액은 2026년 기준 온라인 판매가와 산후조리원 이용료를 참고한 기본값입니다. 직접 고쳐서 우리 가정의 예산으로 만들어 보세요. 입력한 값은 이 브라우저에만 저장됩니다.</p>' +
        '</div>'
      );
      try {
        var st = { target: targetEl ? targetEl.value : '' };
        ITEMS.forEach(function (it, i) {
          var chk = document.getElementById('bchk' + i), amt = document.getElementById('bamt' + i);
          st['on' + i] = chk ? chk.checked : true;
          st['v' + i] = amt ? amt.value : it.v;
        });
        localStorage.setItem(BUDGET_KEY, JSON.stringify(st));
      } catch (e) { /* 저장 불가 환경 무시 */ }
      trackCalc('budget', { target: target > 0 ? 1 : 0 });
    }

    list.addEventListener('input', calc);
    list.addEventListener('change', calc);
    if (targetEl) targetEl.addEventListener('input', calc);

    var reset = document.getElementById('b-reset');
    if (reset) reset.addEventListener('click', function () {
      try { localStorage.removeItem(BUDGET_KEY); } catch (e) {}
      location.reload();
    });
    var print = document.getElementById('b-print');
    if (print) print.addEventListener('click', function () { window.print(); });

    calc();
  }

  /* ---------------- 결과 보조(하단 결과 바 · 다음 계산기) ---------------- */
  var BAR_LABEL = { due: '현재 주수', benefits: '2년 지원금', leave: '휴직급여 합계', tax: '취득세 합계', budget: '예산 합계' };
  var NEXT_TOOL = {
    due: ['benefits.html', '우리 아이 지원금 계산하기'],
    benefits: ['leave.html', '육아휴직급여 계산하기'],
    leave: ['benefits.html', '지원금 총액 계산하기'],
    tax: ['budget.html', '출산준비 예산 계산하기'],
    budget: ['benefits.html', '지원금 총액 계산하기']
  };

  function initResultAids(pg) {
    var res = $('.result');
    if (!res || !NEXT_TOOL[pg]) return;
    var next = NEXT_TOOL[pg];

    function ensureCta() {
      var body = $('.result-body', res);
      if (!body || $('.next-cta', res)) return;
      var box = document.createElement('div');
      box.className = 'next-cta';
      var a = document.createElement('a');
      a.href = next[0];
      a.textContent = next[1] + ' →';
      if (pg === 'due') {
        a.addEventListener('click', function () {
          try {
            var d = document.getElementById('due-date');
            var m = document.getElementById('due-mode');
            var picked = d && d.value ? parseDate(d.value) : null;
            if (picked) {
              if (m && m.value === 'lmp') picked = addDays(picked, 280);
              localStorage.setItem('momcare.due', fmtISO(picked));
            }
          } catch (err) { /* 저장 불가 환경 무시 */ }
        });
      }
      box.appendChild(a);
      body.appendChild(box);
    }

    var bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'result-bar';
    bar.hidden = true;
    document.body.appendChild(bar);

    function sync() {
      ensureCta();
      var amt = $('.big-amount', res);
      var below = !!amt && res.getBoundingClientRect().top > window.innerHeight * 0.75;
      bar.hidden = !below;
      if (amt) bar.innerHTML = '<span>' + BAR_LABEL[pg] + '</span><strong>' + esc(amt.textContent) + '</strong><span>보기 ↓</span>';
    }

    bar.addEventListener('click', function () { res.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
    window.addEventListener('scroll', sync, { passive: true });
    window.addEventListener('resize', sync);
    if (window.MutationObserver) new MutationObserver(sync).observe(res, { childList: true, subtree: true });
    sync();
  }

  /* ---------------- 실행 ---------------- */
  var page = document.body ? document.body.getAttribute('data-page') : '';
  if (page === 'due') initDue();
  else if (page === 'benefits') initBenefits();
  else if (page === 'leave') initLeave();
  else if (page === 'tax') initTax();
  else if (page === 'budget') initBudget();
  initResultAids(page);
})();
